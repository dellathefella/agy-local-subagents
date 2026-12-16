import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import type {
  LocalSubagentsConfig,
  ModelConfig,
  ProviderConfig,
} from "./types.js";

interface RawOpenCodeProvider {
  name?: string;
  baseURL?: string;
  apiKey?: string;
  settings?: {
    baseURL?: string;
    apiKey?: string;
    headers?: Record<string, string>;
    headerTimeout?: number;
    chunkTimeout?: number;
    timeout?: number | false;
  };
  options?: {
    baseURL?: string;
    apiKey?: string;
    headers?: Record<string, string>;
    timeout?: number | false;
  };
  models?: Record<string, ModelConfig>;
}

interface RawOpenCodeAgent {
  description?: string;
  mode?: "subagent" | "primary" | "all";
  model?: string;
  steps?: number;
  maxSteps?: number;
  temperature?: number;
  prompt?: string;
  disable?: boolean;
  tools?: Record<string, boolean>;
}

interface RawOpenCodeConfig {
  model?: string;
  small_model?: string;
  compaction?: {
    auto?: boolean;
    keep?: { tokens?: number };
    buffer?: number;
  };
  providers?: Record<string, RawOpenCodeProvider>;
  provider?: Record<string, RawOpenCodeProvider>;
  agents?: Record<string, RawOpenCodeAgent>;
  agent?: Record<string, RawOpenCodeAgent>;
}

/**
 * Strips // line comments, /* block comments * /, and trailing commas so
 * JSONC files like ~/.config/opencode/opencode.jsonc parse cleanly with JSON.parse.
 */
export function stripJsonComments(input: string): string {
  let out = "";
  let inString = false;
  let escape = false;
  let i = 0;

  while (i < input.length) {
    const ch = input[i];
    const next = input[i + 1];

    if (inString) {
      out += ch;
      if (escape) {
        escape = false;
      } else if (ch === "\\") {
        escape = true;
      } else if (ch === '"') {
        inString = false;
      }
      i++;
      continue;
    }

    if (ch === '"') {
      inString = true;
      out += ch;
      i++;
      continue;
    }

    if (ch === "/" && next === "/") {
      i += 2;
      while (i < input.length && input[i] !== "\n") i++;
      continue;
    }

    if (ch === "/" && next === "*") {
      i += 2;
      while (i < input.length && !(input[i] === "*" && input[i + 1] === "/")) {
        i++;
      }
      i += 2;
      continue;
    }

    out += ch;
    i++;
  }

  // Strip trailing commas before } or ]
  return out.replace(/,\s*([}\]])/g, "$1");
}

function readOpenCodeFile(filePath: string): RawOpenCodeConfig | null {
  try {
    if (!fs.existsSync(filePath)) return null;
    const raw = fs.readFileSync(filePath, "utf8");
    const parsed = JSON.parse(stripJsonComments(raw));
    return parsed && typeof parsed === "object"
      ? (parsed as RawOpenCodeConfig)
      : null;
  } catch {
    return null;
  }
}

export function getOpenCodeConfigPaths(workingDir?: string): string[] {
  const paths: string[] = [];

  if (process.env.OPENCODE_CONFIG_PATH) {
    paths.push(process.env.OPENCODE_CONFIG_PATH);
  }

  const configDir =
    process.env.OPENCODE_CONFIG_DIR ||
    path.join(os.homedir(), ".config", "opencode");

  // Load jsonc first, then json so json overrides/merges cleanly (matching OpenCode behavior)
  paths.push(path.join(configDir, "opencode.jsonc"));
  paths.push(path.join(configDir, "opencode.json"));

  if (workingDir) {
    paths.push(path.join(workingDir, "opencode.jsonc"));
    paths.push(path.join(workingDir, "opencode.json"));
  }

  // Deduplicate while preserving order
  return Array.from(new Set(paths));
}

export function loadOpenCodeOverlay(workingDir?: string): {
  overlay: Partial<LocalSubagentsConfig>;
  loadedPaths: string[];
} {
  const loadedPaths: string[] = [];
  const providers: Record<string, ProviderConfig> = {};
  const agents: NonNullable<LocalSubagentsConfig["agents"]> = {};
  let defaultModel: string | undefined;
  let smallModel: string | undefined;
  let compaction: LocalSubagentsConfig["compaction"] | undefined;

  for (const filePath of getOpenCodeConfigPaths(workingDir)) {
    const raw = readOpenCodeFile(filePath);
    if (!raw) continue;
    loadedPaths.push(filePath);

    if (raw.model) defaultModel = raw.model;
    if (raw.small_model) smallModel = raw.small_model;
    if (raw.compaction) {
      compaction = {
        auto: raw.compaction.auto ?? compaction?.auto ?? true,
        keep: {
          tokens: raw.compaction.keep?.tokens ?? compaction?.keep.tokens ?? 25_000,
        },
        buffer: raw.compaction.buffer ?? compaction?.buffer ?? 30_000,
      };
    }

    const rawProviders = {
      ...(raw.provider ?? {}),
      ...(raw.providers ?? {}),
    };

    for (const [providerName, p] of Object.entries(rawProviders)) {
      const settings = p.settings ?? p.options;
      const baseURL = settings?.baseURL ?? p.baseURL;
      if (!baseURL) continue;

      const modelKeys = p.models ? Object.keys(p.models) : [];
      const existing = providers[providerName];

      let timeoutMs: number | undefined = existing?.timeoutMs;
      if (typeof settings?.timeout === "number" && settings.timeout > 0) {
        timeoutMs = settings.timeout;
      } else if (settings?.timeout === false) {
        // OpenCode uses `timeout: false` for long-running local reasoning engines
        timeoutMs = 1_800_000;
      } else if (
        "headerTimeout" in (settings ?? {}) &&
        typeof (settings as { headerTimeout?: number }).headerTimeout === "number"
      ) {
        timeoutMs = Math.min(
          (settings as { headerTimeout: number }).headerTimeout,
          1_800_000,
        );
      }

      providers[providerName] = {
        name: p.name ?? existing?.name,
        baseURL,
        apiKey: settings?.apiKey ?? p.apiKey ?? existing?.apiKey,
        headers: {
          ...(existing?.headers ?? {}),
          ...(settings?.headers ?? {}),
        },
        timeoutMs,
        defaultModel: modelKeys[0] ?? existing?.defaultModel,
        models: {
          ...(existing?.models ?? {}),
          ...(p.models ?? {}),
        },
      };
    }

    const rawAgents = {
      ...(raw.agents ?? {}),
      ...(raw.agent ?? {}),
    };

    for (const [agentName, a] of Object.entries(rawAgents)) {
      const existing = agents[agentName] ?? {};
      agents[agentName] = {
        ...existing,
        ...(a.description !== undefined ? { description: a.description } : {}),
        ...(a.mode !== undefined ? { mode: a.mode } : {}),
        ...(a.model !== undefined ? { model: a.model } : {}),
        ...(a.temperature !== undefined ? { temperature: a.temperature } : {}),
        ...(a.steps !== undefined ? { maxSteps: a.steps } : {}),
        ...(a.maxSteps !== undefined ? { maxSteps: a.maxSteps } : {}),
        ...(a.prompt !== undefined ? { prompt: a.prompt } : {}),
        ...(a.disable !== undefined ? { disable: a.disable } : {}),
      };
    }
  }

  let defaultProvider: string | undefined;
  if (defaultModel) {
    const slash = defaultModel.indexOf("/");
    if (slash > 0) {
      const candidate = defaultModel.slice(0, slash);
      if (providers[candidate]) defaultProvider = candidate;
    }
  }
  if (!defaultProvider) {
    const firstProvider = Object.keys(providers)[0];
    if (firstProvider) defaultProvider = firstProvider;
  }

  return {
    loadedPaths,
    overlay: {
      ...(defaultProvider ? { defaultProvider } : {}),
      ...(defaultModel ? { defaultModel } : {}),
      ...(smallModel ? { smallModel } : {}),
      ...(compaction ? { compaction } : {}),
      ...(Object.keys(providers).length > 0 ? { providers } : {}),
      ...(Object.keys(agents).length > 0 ? { agents } : {}),
    },
  };
}
