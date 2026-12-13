import type {
  ChatMessage,
  ResolvedModel,
  TokenUsage,
  ToolCall,
} from "./types.js";
import type { OpenAIToolSchema } from "./tools.js";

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
  let response: Response | undefined;
  let lastError: Error | undefined;
  let attemptStartedAt = Date.now();

  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    if (signal?.aborted) {
      throw new Error("Task cancelled");
    }
    attemptStartedAt = Date.now();

    const timeoutController = new AbortController();
    const timer = setTimeout(() => timeoutController.abort(), timeoutMs);
    const combinedSignal = signal
      ? AbortSignal.any([timeoutController.signal, signal])
      : timeoutController.signal;

    try {
      response = await fetch(url, {
        method: "POST",
        headers,
        body: serializedBody,
        signal: combinedSignal,
      });
    } catch (err: unknown) {
      clearTimeout(timer);
      if (signal?.aborted) {
        throw new Error("Task cancelled");
      }
      const e = err as Error & { cause?: { code?: string; message?: string } };
      const causeDetail = e.cause
        ? ` (${[e.cause.code, e.cause.message].filter(Boolean).join(": ")})`
        : "";
      const msg = `${e instanceof Error ? e.message : String(err)}${causeDetail}`;
      lastError = new Error(
        `Failed to reach local model server "${model.providerName}" at ${url}: ${msg}`,
      );
      if (attempt < maxAttempts) {
        await new Promise((r) => setTimeout(r, 400 * attempt));
        continue;
      }
      throw lastError;
    } finally {
      clearTimeout(timer);
    }

    if (
      !response.ok &&
      (response.status === 429 ||
        response.status === 502 ||
        response.status === 503 ||
        response.status === 504) &&
      attempt < maxAttempts
    ) {
      await response.text().catch(() => "");
      await new Promise((r) => setTimeout(r, 500 * attempt));
      continue;
    }

    break;
  }

  if (!response) {
    throw lastError ?? new Error(`No response from ${url}`);
  }

  if (!response.ok) {
    const text = await response.text().catch(() => "");
    throw new Error(
      `Local model server "${model.providerName}" (${model.modelId}) returned HTTP ${response.status}: ${text.slice(0, 500)}`,
    );
  }

  const json = (await response.json()) as {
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
