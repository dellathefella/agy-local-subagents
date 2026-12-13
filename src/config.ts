import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { loadOpenCodeOverlay } from "./opencode.js";
import type {
  LocalSubagentsConfig,
  ModelConfig,
  ProviderConfig,
  ResolvedModel,
} from "./types.js";

export const GLOBAL_CONFIG_DIR = path.join(
  os.homedir(),
  ".config",
  "agy-local-subagents",
);
export const GLOBAL_CONFIG_FILE = path.join(GLOBAL_CONFIG_DIR, "config.json");
export const SESSIONS_DIR = path.join(GLOBAL_CONFIG_DIR, "sessions");

export const DEFAULT_PROVIDERS: Record<string, ProviderConfig> = {
  ollama: {
    baseURL: process.env.OLLAMA_HOST
      ? normalizeOpenAIBaseURL(process.env.OLLAMA_HOST)
      : "http://localhost:11434/v1",
    defaultModel: "qwen2.5-coder:14b",
  },
  lmstudio: {
    baseURL: process.env.LMSTUDIO_HOST
      ? normalizeOpenAIBaseURL(process.env.LMSTUDIO_HOST)
      : "http://localhost:1234/v1",
    defaultModel: "local-model",
  },
  vllm: {
    baseURL: process.env.VLLM_HOST
      ? normalizeOpenAIBaseURL(process.env.VLLM_HOST)
      : "http://localhost:8000/v1",
    defaultModel: "local-model",
  },
  llamacpp: {
    baseURL: process.env.LLAMACPP_HOST
      ? normalizeOpenAIBaseURL(process.env.LLAMACPP_HOST)
      : "http://localhost:8080/v1",
    defaultModel: "local-model",
  },
};

export function normalizeOpenAIBaseURL(raw: string): string {
  const trimmed = raw.replace(/\/+$/, "");
  if (trimmed.endsWith("/v1")) return trimmed;
  return `${trimmed}/v1`;
}

export function getDefaultConfig(): LocalSubagentsConfig {
  return {
    defaultProvider: "ollama",
    defaultModel: "ollama/qwen2.5-coder:14b",
    defaultMaxSteps: Number(process.env.AGY_LOCAL_MAX_STEPS || 15),
    syncTimeoutSeconds: Number(process.env.AGY_LOCAL_SYNC_TIMEOUT_S || 120),
    defaultTimeoutMs: Number(process.env.AGY_LOCAL_TIMEOUT_MS || 300_000),
    compaction: {
      auto: true,
      keep: { tokens: 25_000 },
      buffer: 30_000,
    },
    concurrency: {
      queuePolicy: "queue",
      perModel: {},
      perProvider: {},
    },
    cache: {
      enabled: true,
      ttlMs: 30 * 60 * 1000,
    },
    providers: structuredClone(DEFAULT_PROVIDERS),
    agents: {},
    loadedOpenCodeConfigs: [],
  };
}

function readJsonIfExists(
  filePath: string,
): Partial<LocalSubagentsConfig> | null {
  try {
    if (!fs.existsSync(filePath)) return null;
    const content = fs.readFileSync(filePath, "utf8");
    return JSON.parse(content) as Partial<LocalSubagentsConfig>;
  } catch {
    return null;
  }
}

function mergeProviders(
  base: Record<string, ProviderConfig>,
  override?: Record<string, ProviderConfig>,
): Record<string, ProviderConfig> {
  if (!override) return base;
  const merged: Record<string, ProviderConfig> = { ...base };
  for (const [k, v] of Object.entries(override)) {
    merged[k] = {
      ...(merged[k] ?? {}),
      ...v,
      models: {
        ...(merged[k]?.models ?? {}),
        ...(v.models ?? {}),
      },
    };
  }
  return merged;
}

function mergeConfig(
  base: LocalSubagentsConfig,
  override: Partial<LocalSubagentsConfig> | null,
): LocalSubagentsConfig {
  if (!override) return base;
  return {
    defaultProvider: override.defaultProvider ?? base.defaultProvider,
    defaultModel: override.defaultModel ?? base.defaultModel,
    smallModel: override.smallModel ?? base.smallModel,
    defaultMaxSteps: override.defaultMaxSteps ?? base.defaultMaxSteps,
    minMaxSteps: override.minMaxSteps ?? base.minMaxSteps,
    syncTimeoutSeconds:
      override.syncTimeoutSeconds ?? base.syncTimeoutSeconds,
    defaultTimeoutMs: override.defaultTimeoutMs ?? base.defaultTimeoutMs,
    defaultTemperature: override.defaultTemperature ?? base.defaultTemperature,
    maxTemperature: override.maxTemperature ?? base.maxTemperature,
    defaultTopP: override.defaultTopP ?? base.defaultTopP,
    defaultContextLimit:
      override.defaultContextLimit ?? base.defaultContextLimit,
    defaultMaxOutputTokens:
      override.defaultMaxOutputTokens ?? base.defaultMaxOutputTokens,
    defaultReasoningEffort:
      override.defaultReasoningEffort ?? base.defaultReasoningEffort,
    compaction: {
      auto: override.compaction?.auto ?? base.compaction.auto,
      keep: {
        tokens:
          override.compaction?.keep?.tokens ?? base.compaction.keep.tokens,
      },
      buffer: override.compaction?.buffer ?? base.compaction.buffer,
    },
    concurrency: {
      defaultPerModel:
        override.concurrency?.defaultPerModel ?? base.concurrency?.defaultPerModel,
      queuePolicy:
        override.concurrency?.queuePolicy ??
        base.concurrency?.queuePolicy ??
        "queue",
      perModel: {
        ...(base.concurrency?.perModel ?? {}),
        ...(override.concurrency?.perModel ?? {}),
      },
      perProvider: {
        ...(base.concurrency?.perProvider ?? {}),
        ...(override.concurrency?.perProvider ?? {}),
      },
    },
    cache: {
      enabled: override.cache?.enabled ?? base.cache?.enabled ?? true,
      ttlMs: override.cache?.ttlMs ?? base.cache?.ttlMs ?? 30 * 60 * 1000,
    },
    webSearch: override.webSearch ?? base.webSearch,
    providers: mergeProviders(base.providers, override.providers),
    agents: {
      ...(base.agents ?? {}),
      ...(override.agents ?? {}),
    },
    loadedOpenCodeConfigs:
      override.loadedOpenCodeConfigs ?? base.loadedOpenCodeConfigs,
  };
}

/**
 * Loads configuration with precedence:
 *   1. Built-in defaults (ollama, lmstudio, vllm, llamacpp)
 *   2. OpenCode config (~/.config/opencode/opencode.jsonc & .json + workspace)
 *   3. Global agy-local-subagents config (~/.config/agy-local-subagents/config.json)
 *   4. Workspace config (.agy-local-agents.json or .agents/local-agents.json)
 *   5. Explicit environment variable overrides (AGY_LOCAL_PROVIDER, AGY_LOCAL_MODEL)
 */
export function loadConfig(workingDir?: string): LocalSubagentsConfig {
  let config = getDefaultConfig();

  // OpenCode config as basis
  const { overlay: openCodeOverlay, loadedPaths } =
    loadOpenCodeOverlay(workingDir);
  config = mergeConfig(config, openCodeOverlay);
  config.loadedOpenCodeConfigs = loadedPaths;

  // Global agy-local-subagents config
  config = mergeConfig(config, readJsonIfExists(GLOBAL_CONFIG_FILE));

  // Workspace config
  if (workingDir) {
    const candidates = [
      path.join(workingDir, ".agy-local-agents.json"),
      path.join(workingDir, ".agents", "local-agents.json"),
    ];
    for (const candidate of candidates) {
      config = mergeConfig(config, readJsonIfExists(candidate));
    }
  }

  // Env overrides (highest priority if explicitly set)
  if (process.env.AGY_LOCAL_PROVIDER) {
    config.defaultProvider = process.env.AGY_LOCAL_PROVIDER;
  }
  if (process.env.AGY_LOCAL_MODEL) {
    config.defaultModel = process.env.AGY_LOCAL_MODEL;
  }
  if (process.env.AGY_LOCAL_MAX_TEMPERATURE) {
    config.maxTemperature = Number(process.env.AGY_LOCAL_MAX_TEMPERATURE);
  }
  if (process.env.AGY_LOCAL_CONTEXT_LIMIT) {
    config.defaultContextLimit = Number(process.env.AGY_LOCAL_CONTEXT_LIMIT);
  }

  return config;
}

/**
 * Persists a partial configuration update to either the global config
 * (~/.config/agy-local-subagents/config.json) or workspace (.agy-local-agents.json).
 */
export function saveConfigPatch(
  patch: Partial<LocalSubagentsConfig>,
  scope: "global" | "workspace" = "global",
  workingDir?: string,
): { path: string; config: LocalSubagentsConfig } {
  const targetPath =
    scope === "workspace" && workingDir
      ? path.join(workingDir, ".agy-local-agents.json")
      : GLOBAL_CONFIG_FILE;

  fs.mkdirSync(path.dirname(targetPath), { recursive: true });
  const existing = readJsonIfExists(targetPath) ?? {};
  const nextRaw: Partial<LocalSubagentsConfig> = {
    ...existing,
    ...patch,
    ...(existing.compaction || patch.compaction
      ? {
          compaction: {
            auto: patch.compaction?.auto ?? existing.compaction?.auto ?? true,
            keep: {
              tokens:
                patch.compaction?.keep?.tokens ??
                existing.compaction?.keep?.tokens ??
                25_000,
            },
            buffer:
              patch.compaction?.buffer ?? existing.compaction?.buffer ?? 30_000,
          },
        }
      : {}),
    ...(existing.concurrency || patch.concurrency
      ? {
          concurrency: {
            defaultPerModel:
              patch.concurrency?.defaultPerModel ??
              existing.concurrency?.defaultPerModel,
            queuePolicy:
              patch.concurrency?.queuePolicy ??
              existing.concurrency?.queuePolicy ??
              "queue",
            perModel:
              patch.concurrency?.perModel !== undefined
                ? patch.concurrency.perModel
                : (existing.concurrency?.perModel ?? {}),
            perProvider:
              patch.concurrency?.perProvider !== undefined
                ? patch.concurrency.perProvider
                : (existing.concurrency?.perProvider ?? {}),
          },
        }
      : {}),
    ...(existing.providers || patch.providers
      ? { providers: mergeProviders(existing.providers ?? {}, patch.providers) }
      : {}),
    ...(existing.agents || patch.agents
      ? { agents: { ...(existing.agents ?? {}), ...(patch.agents ?? {}) } }
      : {}),
  };

  fs.writeFileSync(targetPath, JSON.stringify(nextRaw, null, 2) + "\n", "utf8");
  return { path: targetPath, config: loadConfig(workingDir) };
}

/**
 * Returns a copy of the resolved config with provider API keys redacted.
 */
export function redactConfig(
  config: LocalSubagentsConfig,
): LocalSubagentsConfig {
  const copy = structuredClone(config);
  for (const provider of Object.values(copy.providers)) {
    if (provider.apiKey) {
      provider.apiKey = "***redacted***";
    }
  }
  if (copy.webSearch?.apiKey) {
    copy.webSearch.apiKey = "***redacted***";
  }
  return copy;
}

/**
 * Resolves an OpenCode-style model string such as:
 *   - "mlx/ddalcu/DeepSeek-V4.1-Flash-1017-MLX-Serve-iQ-MLX-3.0bpw"
 *   - "heteroclifford-o1/heteroclifford-27b-o1-fast" (resolves alias -> modelID + body)
 *   - "arcflash-b60/qwen3.8-27b"
 *   - "ollama/qwen2.5-coder:14b"
 */
export function resolveModel(
  modelSpec: string,
  config: LocalSubagentsConfig,
): ResolvedModel {
  const trimmed = modelSpec.trim();
  const slashIdx = trimmed.indexOf("/");

  let providerName = config.defaultProvider;
  let modelKey = trimmed;

  if (slashIdx > 0) {
    const maybeProvider = trimmed.slice(0, slashIdx);
    if (config.providers[maybeProvider]) {
      providerName = maybeProvider;
      modelKey = trimmed.slice(slashIdx + 1);
    }
  }

  const provider = config.providers[providerName];
  if (!provider) {
    const available = Object.keys(config.providers).join(", ");
    throw new Error(
      `Unknown local model provider "${providerName}". Configured providers: ${available}`,
    );
  }

  const resolvedKey = modelKey || provider.defaultModel || "local-model";
  const modelMeta: ModelConfig | undefined = provider.models?.[resolvedKey];
  const modelId = modelMeta?.modelID || resolvedKey;

  return {
    providerName,
    modelKey: resolvedKey,
    modelId,
    baseURL: normalizeOpenAIBaseURL(provider.baseURL),
    apiKey: provider.apiKey,
    headers: provider.headers,
    timeoutMs: provider.timeoutMs,
    supportsTools: modelMeta?.capabilities?.tools !== false,
    supportsReasoning: modelMeta?.capabilities?.reasoning?.supported === true,
    contextLimit: modelMeta?.limit?.context ?? config.defaultContextLimit,
    maxOutputTokens:
      modelMeta?.limit?.output ?? config.defaultMaxOutputTokens,
    extraBody: modelMeta?.body,
  };
}
