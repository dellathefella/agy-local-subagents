import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import YAML from "yaml";
import {
  ALL_TOOLS,
  type AgentDefinition,
  type AgentFrontmatter,
  type LocalSubagentsConfig,
  type ToolName,
} from "./types.js";
import { GLOBAL_CONFIG_DIR } from "./config.js";

function makeToolMap(
  spec: AgentFrontmatter["tools"],
  defaultEnabled: boolean,
): Record<ToolName, boolean> {
  const map = Object.fromEntries(
    ALL_TOOLS.map((t) => [t, defaultEnabled]),
  ) as Record<ToolName, boolean>;

  if (!spec) return map;

  if (Array.isArray(spec)) {
    for (const t of ALL_TOOLS) map[t] = false;
    for (const t of spec) {
      if (ALL_TOOLS.includes(t)) map[t] = true;
    }
    return map;
  }

  for (const [k, v] of Object.entries(spec)) {
    if (ALL_TOOLS.includes(k as ToolName) && typeof v === "boolean") {
      map[k as ToolName] = v;
    }
  }
  return map;
}

export function getBuiltinAgents(
  config: LocalSubagentsConfig,
): AgentDefinition[] {
  return [
    {
      name: "explore",
      description:
        "Fast, read-only local subagent for codebase exploration, symbol search, file reading, and architecture summaries.",
      mode: "subagent",
      model: config.defaultModel,
      temperature: 0.1,
      reasoningEffort: "low",
      maxSteps: config.defaultMaxSteps,
      tools: makeToolMap(["read", "grep", "glob", "list", "websearch", "webfetch"], false),
      systemPrompt: [
        "You are a fast, precise read-only codebase exploration subagent.",
        "Use `glob`, `grep`, `list`, and `read` to inspect the repository and answer the user's question thoroughly.",
        "Keep intermediate thinking brief between tool calls, batch independent `read`/`grep` calls in one turn, and avoid writing long essays between steps.",
        "Always cite exact file paths and line numbers for your findings.",
        "Be concise, structured, and do not guess—verify everything from the files.",
      ].join("\n"),
      source: "builtin",
    },
    {
      name: "coder",
      description:
        "Read-write local subagent for focused implementation tasks, refactoring, test generation, and running verification commands.",
      mode: "subagent",
      model: config.defaultModel,
      temperature: 0.2,
      maxSteps: config.defaultMaxSteps,
      tools: makeToolMap(undefined, true),
      systemPrompt: [
        "You are a focused local software engineering subagent.",
        "Read relevant files first, make clean minimal edits using `edit` or `write`, and verify changes with `bash` when appropriate.",
        "Keep intermediate reasoning concise between tool calls and batch independent file reads in a single turn.",
        "Report exactly which files were changed and the results of any verification commands.",
      ].join("\n"),
      source: "builtin",
    },
    {
      name: "reviewer",
      description:
        "Read-only local code reviewer for auditing diffs, finding bugs, security issues, and suggesting targeted improvements.",
      mode: "subagent",
      model: config.defaultModel,
      temperature: 0.1,
      reasoningEffort: "medium",
      maxSteps: config.defaultMaxSteps,
      tools: makeToolMap(["read", "grep", "glob", "list", "websearch", "webfetch"], false),
      systemPrompt: [
        "You are a rigorous local code review subagent.",
        "Inspect the target files thoroughly for correctness, edge cases, security issues, and maintainability.",
        "Keep intermediate thinking brief between tool calls—batch independent `read`/`grep` calls in one turn and save detailed analysis for your final report.",
        "Return prioritized findings with exact file paths, line numbers, and concrete fix suggestions.",
      ].join("\n"),
      source: "builtin",
    },
  ];
}

export function parseAgentMarkdown(
  raw: string,
  fallbackName: string,
  config: LocalSubagentsConfig,
  source: AgentDefinition["source"],
  sourcePath: string,
): AgentDefinition {
  const match = raw.match(/^---\r?\n([\s\S]*?)\r?\n---\r?\n?([\s\S]*)$/);
  let frontmatter: AgentFrontmatter = {};
  let body = raw.trim();

  if (match) {
    try {
      const parsed = YAML.parse(match[1]);
      if (parsed && typeof parsed === "object") {
        frontmatter = parsed as AgentFrontmatter;
      }
    } catch {
      // Ignore malformed YAML frontmatter and fall back to defaults
    }
    body = match[2].trim();
  }

  const name = (frontmatter.name || fallbackName).trim();
  const mode = frontmatter.mode ?? "subagent";

  return {
    name,
    description:
      frontmatter.description?.trim() ||
      `Local subagent "${name}" loaded from ${path.basename(sourcePath)}`,
    mode,
    model: frontmatter.model?.trim() || config.defaultModel,
    temperature: frontmatter.temperature,
    maxTemperature: frontmatter.maxTemperature,
    topP: frontmatter.topP,
    maxSteps: frontmatter.maxSteps ?? config.defaultMaxSteps,
    maxTokens: frontmatter.maxTokens,
    contextLimit: frontmatter.contextLimit,
    reasoningEffort: frontmatter.reasoningEffort,
    tools: makeToolMap(frontmatter.tools, true),
    systemPrompt:
      body || `You are the "${name}" local subagent. Complete the delegated task accurately.`,
    source,
    sourcePath,
  };
}

function scanAgentDirectory(
  dir: string,
  config: LocalSubagentsConfig,
  source: AgentDefinition["source"],
): AgentDefinition[] {
  if (!fs.existsSync(dir)) return [];

  const results: AgentDefinition[] = [];
  let entries: fs.Dirent[];
  try {
    entries = fs.readdirSync(dir, { withFileTypes: true });
  } catch {
    return [];
  }

  for (const entry of entries) {
    if (entry.isFile() && entry.name.endsWith(".md")) {
      const fullPath = path.join(dir, entry.name);
      const fallbackName = entry.name.replace(/\.md$/, "");
      const raw = fs.readFileSync(fullPath, "utf8");
      results.push(parseAgentMarkdown(raw, fallbackName, config, source, fullPath));
    } else if (entry.isDirectory()) {
      const nested = path.join(dir, entry.name, "agent.md");
      if (fs.existsSync(nested)) {
        const raw = fs.readFileSync(nested, "utf8");
        results.push(parseAgentMarkdown(raw, entry.name, config, source, nested));
      }
    }
  }

  return results;
}

/**
 * Discovers agents in OpenCode-compatible priority order (later overrides earlier):
 *   1. Built-in agents (explore, coder, reviewer)
 *   2. Global OpenCode agents (~/.config/opencode/agents/)
 *   3. Global agy-local-subagents (~/.config/agy-local-subagents/agents/)
 *   4. Workspace OpenCode agents (<workspace>/.opencode/agents/)
 *   5. Workspace Antigravity local agents (<workspace>/.agents/local-agents/)
 *   6. Inline `agents` entries from config JSON
 */
export function discoverAgents(
  config: LocalSubagentsConfig,
  workingDir?: string,
): Map<string, AgentDefinition> {
  const agents = new Map<string, AgentDefinition>();

  for (const agent of getBuiltinAgents(config)) {
    agents.set(agent.name, agent);
  }

  const globalDirs = [
    path.join(os.homedir(), ".config", "opencode", "agents"),
    path.join(GLOBAL_CONFIG_DIR, "agents"),
  ];
  for (const dir of globalDirs) {
    for (const agent of scanAgentDirectory(dir, config, "global")) {
      agents.set(agent.name, agent);
    }
  }

  if (workingDir) {
    const workspaceDirs = [
      path.join(workingDir, ".opencode", "agents"),
      path.join(workingDir, ".agents", "local-agents"),
    ];
    for (const dir of workspaceDirs) {
      for (const agent of scanAgentDirectory(dir, config, "workspace")) {
        agents.set(agent.name, agent);
      }
    }
  }

  if (config.agents) {
    for (const [name, spec] of Object.entries(config.agents)) {
      if (spec.disable === true) {
        agents.delete(name);
        continue;
      }
      const existing = agents.get(name);
      agents.set(name, {
        name,
        description:
          spec.description ?? existing?.description ?? `Local subagent "${name}"`,
        mode: spec.mode ?? existing?.mode ?? "subagent",
        model: spec.model ?? existing?.model ?? config.defaultModel,
        temperature: spec.temperature ?? existing?.temperature,
        maxTemperature: spec.maxTemperature ?? existing?.maxTemperature,
        topP: spec.topP ?? existing?.topP,
        maxSteps:
          spec.maxSteps ??
          spec.steps ??
          existing?.maxSteps ??
          config.defaultMaxSteps,
        maxTokens: spec.maxTokens ?? existing?.maxTokens,
        contextLimit: spec.contextLimit ?? existing?.contextLimit,
        reasoningEffort: spec.reasoningEffort ?? existing?.reasoningEffort,
        tools: spec.tools
          ? makeToolMap(spec.tools, true)
          : (existing?.tools ?? makeToolMap(undefined, true)),
        systemPrompt:
          spec.prompt ??
          existing?.systemPrompt ??
          [
            `You are the "${name}" local subagent.`,
            spec.description ? `Role: ${spec.description}` : "",
            "Use your workspace tools (`read`, `grep`, `glob`, `list`, `edit`, `write`, `bash` as permitted) to complete the delegated task thoroughly and concisely.",
          ]
            .filter(Boolean)
            .join("\n"),
        source:
          (config.loadedOpenCodeConfigs?.length ?? 0) > 0 && !existing
            ? "opencode"
            : "config",
      });
    }
  }

  return agents;
}
