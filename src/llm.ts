import http from "node:http";
import https from "node:https";
import type {
  ChatMessage,
  ResolvedModel,
  TokenUsage,
  ToolCall,
} from "./types.js";
import type { OpenAIToolSchema } from "./tools.js";

interface HttpJsonResponse {
  status: number;
  ok: boolean;
  body: string;
}

/**
 * Performs an HTTP(S) POST using Node's native http/https modules instead of
 * undici's fetch(), avoiding undici's hardcoded 300s `UND_ERR_HEADERS_TIMEOUT`
 * when local reasoning models take >5 minutes to finish a non-streaming step.
 */
function postJsonNoHeadersTimeout(
  urlStr: string,
  headers: Record<string, string>,
  payload: string,
  timeoutMs: number,
  signal?: AbortSignal,
): Promise<HttpJsonResponse> {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) {
      reject(new Error("Task cancelled"));
      return;
    }

    const parsed = new URL(urlStr);
    const transport = parsed.protocol === "https:" ? https : http;
    const payloadBuf = Buffer.from(payload, "utf8");

    let settled = false;
    const done = (fn: () => void) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      if (signal) signal.removeEventListener("abort", onAbort);
      fn();
    };

    const req = transport.request(
      parsed,
      {
        method: "POST",
        agent: false, // Force fresh socket (Connection: close) to avoid uvicorn keep-alive resets
        headers: {
          ...headers,
          "Content-Length": String(payloadBuf.byteLength),
        },
      },
      (res) => {
        const chunks: Buffer[] = [];
        res.on("data", (chunk: Buffer) => chunks.push(chunk));
        res.on("end", () => {
          const status = res.statusCode ?? 0;
          const body = Buffer.concat(chunks).toString("utf8");
          done(() => resolve({ status, ok: status >= 200 && status < 300, body }));
        });
        res.on("error", (err) => done(() => reject(err)));
      },
    );

    const onAbort = () => {
      req.destroy(new Error("Task cancelled"));
      done(() => reject(new Error("Task cancelled")));
    };
    if (signal) signal.addEventListener("abort", onAbort, { once: true });

    const timer = setTimeout(() => {
      const err = new Error(`Request timed out after ${timeoutMs}ms`);
      req.destroy(err);
      done(() => reject(err));
    }, timeoutMs);

    req.on("error", (err) => done(() => reject(err)));
    req.write(payloadBuf);
    req.end();
  });
}

export interface ChatCompletionResponse {
  message: {
    role: "assistant";
    content: string | null;
    reasoning?: string;
    tool_calls?: ToolCall[];
  };
  usage: TokenUsage;
  finishReason: string | null;
  durationMs: number;
  tokensPerSec: number;
}

/**
 * Extracts <think>...</think> blocks if a model embeds thinking inline in content.
 */
export function splitThinkTags(rawContent: string | null): {
  content: string | null;
  inlineReasoning?: string;
} {
  if (!rawContent) return { content: rawContent };
  const matches: string[] = [];
  const stripped = rawContent
    .replace(/<think>([\s\S]*?)<\/think>/gi, (_m, inner: string) => {
      const trimmed = inner.trim();
      if (trimmed) matches.push(trimmed);
      return "";
    })
    .trim();
  if (matches.length === 0) {
    return { content: rawContent };
  }
  return {
    content: stripped || null,
    inlineReasoning: matches.join("\n\n"),
  };
}

export async function callLocalChatCompletion(params: {
  model: ResolvedModel;
  messages: ChatMessage[];
  tools: OpenAIToolSchema[];
  temperature?: number;
  maxTemperature?: number;
  topP?: number;
  maxTokens?: number;
  reasoningEffort?: string;
  timeoutMs: number;
  signal?: AbortSignal;
}): Promise<ChatCompletionResponse> {
  const {
    model,
    messages,
    tools,
    temperature,
    maxTemperature,
    topP,
    maxTokens,
    reasoningEffort,
    timeoutMs,
    signal,
  } = params;
  const url = `${model.baseURL.replace(/\/+$/, "")}/chat/completions`;

  const headers: Record<string, string> = {
    "Content-Type": "application/json",
    Connection: "close",
    ...(model.headers ?? {}),
  };
  if (model.apiKey) {
    headers["Authorization"] = `Bearer ${model.apiKey}`;
  }

  // Strip client-only `reasoning` field before sending back to OpenAI-compatible APIs
  const wireMessages = messages.map(({ reasoning: _r, ...rest }) => rest);

  const body: Record<string, unknown> = {
    ...(model.extraBody ?? {}),
    model: model.modelId,
    messages: wireMessages,
    stream: false,
  };
  if (tools.length > 0 && model.supportsTools) {
    body.tools = tools;
    body.tool_choice = "auto";
  }

  // Resolve effective temperature and clamp to maxTemperature ceiling if configured
  const rawTemp =
    temperature !== undefined
      ? temperature
      : typeof body.temperature === "number"
        ? body.temperature
        : undefined;
  if (rawTemp !== undefined) {
    body.temperature =
      maxTemperature !== undefined ? Math.min(rawTemp, maxTemperature) : rawTemp;
  }

  if (topP !== undefined) {
    body.top_p = topP;
  }

  if (reasoningEffort !== undefined) {
    const existingKwargs =
      body.chat_template_kwargs && typeof body.chat_template_kwargs === "object"
        ? (body.chat_template_kwargs as Record<string, unknown>)
        : {};
    body.chat_template_kwargs = {
      ...existingKwargs,
      reasoning_effort: reasoningEffort,
    };
  }

  if (maxTokens !== undefined) {
    body.max_tokens = maxTokens;
  } else if (model.maxOutputTokens !== undefined && body.max_tokens === undefined) {
    body.max_tokens = model.maxOutputTokens;
  }

  const maxAttempts = 3;
  const serializedBody = JSON.stringify(body);
  let response: HttpJsonResponse | undefined;
  let lastError: Error | undefined;
  let attemptStartedAt = Date.now();

  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    if (signal?.aborted) {
      throw new Error("Task cancelled");
    }
    attemptStartedAt = Date.now();

    try {
      response = await postJsonNoHeadersTimeout(
        url,
        headers,
        serializedBody,
        timeoutMs,
        signal,
      );
    } catch (err: unknown) {
      if (signal?.aborted) {
        throw new Error("Task cancelled");
      }
      const e = err as Error & { code?: string; cause?: { code?: string; message?: string } };
      const codeDetail = e.code ? ` (${e.code})` : "";
      const causeDetail = e.cause
        ? ` (${[e.cause.code, e.cause.message].filter(Boolean).join(": ")})`
        : "";
      const msg = `${e instanceof Error ? e.message : String(err)}${codeDetail}${causeDetail}`;
      lastError = new Error(
        `Failed to reach local model server "${model.providerName}" at ${url}: ${msg}`,
      );
      if (attempt < maxAttempts) {
        await new Promise((r) => setTimeout(r, 400 * attempt));
        continue;
      }
      throw lastError;
    }

    if (
      !response.ok &&
      (response.status === 429 ||
        response.status === 502 ||
        response.status === 503 ||
        response.status === 504) &&
      attempt < maxAttempts
    ) {
      await new Promise((r) => setTimeout(r, 500 * attempt));
      continue;
    }

    break;
  }

  if (!response) {
    throw lastError ?? new Error(`No response from ${url}`);
  }

  if (!response.ok) {
    throw new Error(
      `Local model server "${model.providerName}" (${model.modelId}) returned HTTP ${response.status}: ${response.body.slice(0, 500)}`,
    );
  }

  const json = JSON.parse(response.body) as {
    choices?: Array<{
      message?: {
        role?: string;
        content?: string | null;
        reasoning_content?: string | null;
        reasoning?: string | null;
        tool_calls?: ToolCall[];
      };
      finish_reason?: string | null;
    }>;
    usage?: {
      prompt_tokens?: number;
      completion_tokens?: number;
      total_tokens?: number;
      cached_tokens?: number;
      cache_read_input_tokens?: number;
      prompt_tokens_details?: {
        cached_tokens?: number;
      };
    };
    timings?: {
      predicted_per_second?: number;
    };
  };

  const durationMs = Math.max(1, Date.now() - attemptStartedAt);
  const choice = json.choices?.[0];
  if (!choice?.message) {
    throw new Error(
      `Local model server returned an empty response (no choices[0].message).`,
    );
  }

  const { content: cleanedContent, inlineReasoning } = splitThinkTags(
    choice.message.content ?? null,
  );
  const reasoningParts = [
    choice.message.reasoning_content?.trim(),
    choice.message.reasoning?.trim(),
    inlineReasoning,
  ].filter((p): p is string => Boolean(p));
  const reasoning = reasoningParts.length > 0 ? reasoningParts.join("\n\n") : undefined;

  const content =
    cleanedContent ??
    (choice.message.tool_calls?.length ? null : (reasoning ?? null));

  const promptTokens = json.usage?.prompt_tokens ?? 0;
  const completionTokens = json.usage?.completion_tokens ?? 0;
  const totalTokens = json.usage?.total_tokens ?? promptTokens + completionTokens;
  const rawCached =
    json.usage?.prompt_tokens_details?.cached_tokens ??
    json.usage?.cached_tokens ??
    json.usage?.cache_read_input_tokens;
  const cacheReported = typeof rawCached === "number";
  const cachedTokens = cacheReported ? rawCached : 0;

  const predictedTps = json.timings?.predicted_per_second;
  const tokensPerSec =
    typeof predictedTps === "number" && predictedTps > 0
      ? Number(predictedTps.toFixed(1))
      : completionTokens > 0
        ? Number((completionTokens / (durationMs / 1000)).toFixed(1))
        : 0;

  return {
    message: {
      role: "assistant",
      content,
      ...(reasoning ? { reasoning } : {}),
      tool_calls: choice.message.tool_calls,
    },
    usage: {
      promptTokens,
      completionTokens,
      totalTokens,
      cachedTokens,
      cacheReported,
    },
    finishReason: choice.finish_reason ?? null,
    durationMs,
    tokensPerSec,
  };
}

export interface VllmEngineMetrics {
  provider: string;
  metricsUrl: string;
  modelName?: string;
  prefixCacheHits: number;
  prefixCacheQueries: number;
  prefixCacheHitRatio: number | null;
  kvCacheUsagePerc: number | null;
  requestsRunning: number | null;
  requestsWaiting: number | null;
}

export function parseVllmPrometheusMetrics(
  provider: string,
  metricsUrl: string,
  text: string,
): VllmEngineMetrics | null {
  let hits = 0;
  let queries = 0;
  let hasPrefixMetrics = false;
  let kvUsage: number | null = null;
  let reqRunning: number | null = null;
  let reqWaiting: number | null = null;
  let modelName: string | undefined;

  for (const rawLine of text.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith("#")) continue;
    const match = line.match(
      /^([a-zA-Z_:][a-zA-Z0-9_:]*)(\{[^}]*\})?\s+([+-]?(?:\d+\.?\d*|\.\d+)(?:[eE][+-]?\d+)?)/,
    );
    if (!match) continue;
    const [, name, labels = "", valStr] = match;
    const val = Number(valStr);
    if (!Number.isFinite(val)) continue;

    if (!modelName && labels) {
      const mLabel = labels.match(/model_name="([^"]+)"/);
      if (mLabel) modelName = mLabel[1];
    }

    if (
      name === "vllm:prefix_cache_hits_total" ||
      name === "vllm:gpu_prefix_cache_hits_total" ||
      name === "vllm:prefix_cache_hits"
    ) {
      hits += val;
      hasPrefixMetrics = true;
    } else if (
      name === "vllm:prefix_cache_queries_total" ||
      name === "vllm:gpu_prefix_cache_queries_total" ||
      name === "vllm:prefix_cache_queries"
    ) {
      queries += val;
      hasPrefixMetrics = true;
    } else if (
      name === "vllm:kv_cache_usage_perc" ||
      name === "vllm:gpu_cache_usage_perc"
    ) {
      kvUsage = val;
    } else if (name === "vllm:num_requests_running") {
      reqRunning = (reqRunning ?? 0) + val;
    } else if (name === "vllm:num_requests_waiting") {
      reqWaiting = (reqWaiting ?? 0) + val;
    }
  }

  if (!hasPrefixMetrics && kvUsage === null && reqRunning === null) {
    return null;
  }

  return {
    provider,
    metricsUrl,
    modelName,
    prefixCacheHits: Math.round(hits),
    prefixCacheQueries: Math.round(queries),
    prefixCacheHitRatio:
      queries > 0 ? Number((hits / queries).toFixed(4)) : null,
    kvCacheUsagePerc: kvUsage !== null ? Number(kvUsage.toFixed(4)) : null,
    requestsRunning: reqRunning,
    requestsWaiting: reqWaiting,
  };
}

export async function probeVllmMetrics(
  providerName: string,
  baseURL: string,
  apiKey?: string,
  timeoutMs = 1500,
): Promise<VllmEngineMetrics | null> {
  const root = baseURL.replace(/\/+$/, "").replace(/\/v1$/, "");
  const metricsUrl = `${root}/metrics`;
  const headers: Record<string, string> = {};
  if (apiKey) headers["Authorization"] = `Bearer ${apiKey}`;

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(metricsUrl, { headers, signal: controller.signal });
    if (!res.ok) return null;
    const text = await res.text();
    if (!text.includes("vllm:")) return null;
    return parseVllmPrometheusMetrics(providerName, metricsUrl, text);
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

export async function probeLocalModels(
  providerName: string,
  baseURL: string,
  apiKey?: string,
  timeoutMs = 5000,
): Promise<{
  provider: string;
  baseURL: string;
  reachable: boolean;
  models: string[];
  error?: string;
}> {
  const url = `${baseURL.replace(/\/+$/, "")}/models`;
  const headers: Record<string, string> = {};
  if (apiKey) headers["Authorization"] = `Bearer ${apiKey}`;

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);

  try {
    const res = await fetch(url, { headers, signal: controller.signal });
    if (!res.ok) {
      return {
        provider: providerName,
        baseURL,
        reachable: false,
        models: [],
        error: `HTTP ${res.status}`,
      };
    }
    const data = (await res.json()) as { data?: Array<{ id?: string }> };
    const models = (data.data ?? [])
      .map((m) => m.id)
      .filter((id): id is string => Boolean(id));
    return { provider: providerName, baseURL, reachable: true, models };
  } catch (err: unknown) {
    return {
      provider: providerName,
      baseURL,
      reachable: false,
      models: [],
      error: err instanceof Error ? err.message : String(err),
    };
  } finally {
    clearTimeout(timer);
  }
}
