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
    tool_calls?: ToolCall[];
  };
  usage: TokenUsage;
  finishReason: string | null;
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
    ...(model.headers ?? {}),
  };
  if (model.apiKey) {
    headers["Authorization"] = `Bearer ${model.apiKey}`;
  }

  const body: Record<string, unknown> = {
    ...(model.extraBody ?? {}),
    model: model.modelId,
    messages,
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

  const timeoutController = new AbortController();
  const timer = setTimeout(() => timeoutController.abort(), timeoutMs);
  const combinedSignal = signal
    ? AbortSignal.any([timeoutController.signal, signal])
    : timeoutController.signal;

  let response: Response;
  try {
    response = await fetch(url, {
      method: "POST",
      headers,
      body: JSON.stringify(body),
      signal: combinedSignal,
    });
  } catch (err: unknown) {
    clearTimeout(timer);
    if (signal?.aborted) {
      throw new Error("Task cancelled");
    }
    const msg = err instanceof Error ? err.message : String(err);
    throw new Error(
      `Failed to reach local model server "${model.providerName}" at ${url}: ${msg}`,
    );
  } finally {
    clearTimeout(timer);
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
  };

  const choice = json.choices?.[0];
  if (!choice?.message) {
    throw new Error(
      `Local model server returned an empty response (no choices[0].message).`,
    );
  }

  const content =
    choice.message.content ??
    (choice.message.tool_calls?.length
      ? null
      : (choice.message.reasoning_content ?? null));

  const promptTokens = json.usage?.prompt_tokens ?? 0;
  const completionTokens = json.usage?.completion_tokens ?? 0;
  const totalTokens = json.usage?.total_tokens ?? promptTokens + completionTokens;
  const cachedTokens =
    json.usage?.prompt_tokens_details?.cached_tokens ??
    json.usage?.cached_tokens ??
    json.usage?.cache_read_input_tokens ??
    0;

  return {
    message: {
      role: "assistant",
      content,
      tool_calls: choice.message.tool_calls,
    },
    usage: {
      promptTokens,
      completionTokens,
      totalTokens,
      cachedTokens,
    },
    finishReason: choice.finish_reason ?? null,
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
