import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import type { LocalSubagentsConfig, ProviderConfig, ResolvedModel } from "./types.js";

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
    defaultProvider: process.env.AGY_LOCAL_PROVIDER || "ollama",
    defaultModel:
      process.env.AGY_LOCAL_MODEL || "ollama/qwen2.5-coder:14b",
    defaultMaxSteps: Number(process.env.AGY_LOCAL_MAX_STEPS || 15),
    defaultTimeoutMs: Number(process.env.AGY_LOCAL_TIMEOUT_MS || 120_000),
    providers: structuredClone(DEFAULT_PROVIDERS),
    agents: {},
  };
}

function readJsonIfExists(filePath: string): Partial<LocalSubagentsConfig> | null {
  try {
    if (!fs.existsSync(filePath)) return null;
    const content = fs.readFileSync(filePath, "utf8");
    return JSON.parse(content) as Partial<LocalSubagentsConfig>;
  } catch {
    return null;
  }
}

function mergeConfig(
  base: LocalSubagentsConfig,
  override: Partial<LocalSubagentsConfig> | null,
): LocalSubagentsConfig {
  if (!override) return base;
  return {
    defaultProvider: override.defaultProvider ?? base.defaultProvider,
    defaultModel: override.defaultModel ?? base.defaultModel,
    defaultMaxSteps: override.defaultMaxSteps ?? base.defaultMaxSteps,
    defaultTimeoutMs: override.defaultTimeoutMs ?? base.defaultTimeoutMs,
    providers: {
      ...base.providers,
      ...(override.providers ?? {}),
    },
    agents: {
      ...(base.agents ?? {}),
      ...(override.agents ?? {}),
    },
  };
}

/**
 * Loads configuration with precedence:
 *   defaults < global (~/.config/agy-local-subagents/config.json)
 *   < workspace (.agy-local-agents.json or .agents/local-agents.json)
 */
export function loadConfig(workingDir?: string): LocalSubagentsConfig {
  let config = getDefaultConfig();

  // Global config
  config = mergeConfig(config, readJsonIfExists(GLOBAL_CONFIG_FILE));

  // Workspace config (check workingDir)
  if (workingDir) {
    const candidates = [
      path.join(workingDir, ".agy-local-agents.json"),
      path.join(workingDir, ".agents", "local-agents.json"),
    ];
    for (const candidate of candidates) {
      config = mergeConfig(config, readJsonIfExists(candidate));
    }
  }

  return config;
}

/**
 * Resolves an OpenCode-style model string such as:
 *   - "ollama/qwen2.5-coder:14b"
 *   - "lmstudio/gemma-4-26b"
 *   - "qwen2.5-coder:14b" (uses config.defaultProvider)
 */
export function resolveModel(
  modelSpec: string,
  config: LocalSubagentsConfig,
): ResolvedModel {
  const trimmed = modelSpec.trim();
  const slashIdx = trimmed.indexOf("/");

  let providerName = config.defaultProvider;
  let modelId = trimmed;

  if (slashIdx > 0) {
    const maybeProvider = trimmed.slice(0, slashIdx);
    if (config.providers[maybeProvider]) {
      providerName = maybeProvider;
      modelId = trimmed.slice(slashIdx + 1);
    }
  }

  const provider = config.providers[providerName];
  if (!provider) {
    const available = Object.keys(config.providers).join(", ");
    throw new Error(
      `Unknown local model provider "${providerName}". Configured providers: ${available}`,
    );
  }

  return {
    providerName,
    modelId: modelId || provider.defaultModel || "local-model",
    baseURL: normalizeOpenAIBaseURL(provider.baseURL),
    apiKey: provider.apiKey,
    headers: provider.headers,
  };
}
