import http from "node:http";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { StreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/streamableHttp.js";
import { z } from "zod";
import { loadConfig, redactConfig, resolveModel, saveConfigPatch } from "./config.js";
import { discoverAgents } from "./agents.js";
import { probeLocalModels, probeVllmMetrics } from "./llm.js";
import { runLocalSubagent } from "./runner.js";
import {
  createSessionId,
  getHistoricalMetrics,
  listSessions,
  loadSession,
} from "./sessions.js";
import {
  cancelTask,
  getActiveTaskCount,
  listActiveTasks,
  waitForTask,
} from "./registry.js";
import { getModelSlotStats, getSlotInfoForModel } from "./limiter.js";
import { clearCache, getCacheStats } from "./cache.js";
import { renderDashboardHtml } from "./ui.js";
import type { DelegateResult } from "./types.js";

function formatDelegateResult(res: DelegateResult): string {
  const flags = [
    res.cached ? "CACHE HIT" : "",
    res.hitMaxSteps ? "hitMaxSteps" : "",
    res.doomLoopDetected ? "doomLoopDetected" : "",
    res.cancelled ? "cancelled" : "",
  ].filter(Boolean);
  const flagSuffix = flags.length ? ` (${flags.join(", ")})` : "";
  const cached = res.usage.cachedTokens ?? 0;
  const cachePct =
    res.usage.promptTokens > 0
      ? ` (${Math.round((cached / res.usage.promptTokens) * 100)}% cached)`
      : "";
  const lines = [
    res.output,
    "",
    "---",
    `session_id: ${res.sessionId}`,
    `agent: ${res.agentName} | model: ${res.provider}/${res.model} | steps: ${res.stepsUsed}${flagSuffix} | tools: ${res.toolCalls.length} | tokens: ${res.usage.totalTokens}${cachePct} | duration: ${res.durationMs}ms`,
  ];
  return lines.join("\n");
}

export function createMcpServer(): McpServer {
  const server = new McpServer({
    name: "agy-local-subagents",
    version: "0.1.0",
  });

  server.tool(
    "list_local_agents",
    "List all discovered OpenCode-style local subagents (built-in, opencode.jsonc, global, and workspace), including their descriptions, configured local models, and permitted tools.",
    {
      workingDir: z
        .string()
        .optional()
        .describe(
          "Workspace directory to scan for project-local agents (defaults to cwd).",
        ),
    },
    async ({ workingDir }) => {
      const cwd = workingDir || process.cwd();
      const config = loadConfig(cwd);
      const agents = Array.from(discoverAgents(config, cwd).values()).map(
        (a) => {
          let slots = null;
          try {
            const rm = resolveModel(a.model, config);
            slots = getSlotInfoForModel(
              rm.providerName,
              rm.modelKey,
              rm.modelId,
              config.concurrency,
            );
          } catch {
            slots = null;
          }
          return {
            name: a.name,
            description: a.description,
            mode: a.mode,
            model: a.model,
            maxSteps: a.maxSteps,
            slots,
            tools: Object.entries(a.tools)
              .filter(([, enabled]) => enabled)
              .map(([name]) => name),
            source: a.source,
            sourcePath: a.sourcePath,
          };
        },
      );

      return {
        content: [
          {
            type: "text",
            text: JSON.stringify(
              {
                defaultProvider: config.defaultProvider,
                defaultModel: config.defaultModel,
                smallModel: config.smallModel,
                loadedOpenCodeConfigs: config.loadedOpenCodeConfigs ?? [],
                slots: getModelSlotStats(config.concurrency),
                agents,
              },
              null,
              2,
            ),
          },
        ],
      };
    },
  );

  server.tool(
    "list_local_models",
    "Probe configured local OpenAI-compatible model servers (from opencode.jsonc plus Ollama, LM Studio, vLLM, llama.cpp) and return which servers are reachable and which models are available.",
    {
      workingDir: z
        .string()
        .optional()
        .describe(
          "Optional workspace directory to load custom provider config from.",
        ),
      provider: z
        .string()
        .optional()
        .describe(
          "Optional specific provider name to probe (e.g., 'mlx', 'heteroclifford-o1', 'ollama').",
        ),
    },
    async ({ workingDir, provider }) => {
      const config = loadConfig(workingDir || process.cwd());
      const entries = Object.entries(config.providers).filter(
        ([name]) => !provider || name === provider,
      );

      const results = await Promise.all(
        entries.map(async ([name, cfg]) => {
          const probe = await probeLocalModels(name, cfg.baseURL, cfg.apiKey);
          const modelList = Array.from(
            new Set([
              ...probe.models,
              ...(cfg.models ? Object.keys(cfg.models) : []),
            ]),
          );
          const modelSlots = Object.fromEntries(
            modelList.map((m) => {
              const id = cfg.models?.[m]?.modelID || m;
              return [m, getSlotInfoForModel(name, m, id, config.concurrency)];
            }),
          );
          return {
            ...probe,
            configuredModels: cfg.models ? Object.keys(cfg.models) : [],
            modelSlots,
          };
        }),
      );

      return {
        content: [
          {
            type: "text",
            text: JSON.stringify(results, null, 2),
          },
        ],
      };
    },
  );

  server.tool(
    "delegate_task",
    "Delegate a focused subtask to a local LLM subagent (OpenCode-style). The subagent runs its own multi-step tool-use loop in the workspace and returns a distilled result plus a session_id you can pass back to continue the conversation.",
    {
      agent: z
        .string()
        .default("general")
        .describe(
          "Name of the local subagent (e.g. 'general', 'heteroclifford-worker', 'heteroclifford-qwen4-worker', 'qwen38-27b', 'coder', 'reviewer', or a custom agent).",
        ),
      prompt: z
        .string()
        .describe("Clear, self-contained task description for the local subagent."),
      workingDir: z
        .string()
        .optional()
        .describe(
          "Absolute path to the workspace directory the subagent operates in.",
        ),
      model: z
        .string()
        .optional()
        .describe(
          "Optional OpenCode-style model override, e.g. 'heteroclifford-o1/heteroclifford-27b-o1-fast' or 'mlx/mlx-community/gemma-4-26b-a4b-it-8bit'.",
        ),
      sessionId: z
        .string()
        .optional()
        .describe(
          "Optional session_id from a previous delegate_task call to resume that subagent's conversation.",
        ),
      maxSteps: z
        .number()
        .int()
        .min(1)
        .max(200)
        .optional()
        .describe("Optional. Omit to use the agent's configured step budget (default 60). Only set if you need more steps (up to 200)."),
      temperature: z
        .number()
        .min(0)
        .max(2)
        .optional()
        .describe("Override sampling temperature (clamped to maxTemperature if configured)."),
      topP: z
        .number()
        .min(0)
        .max(1)
        .optional()
        .describe("Override nucleus sampling top_p."),
      maxTokens: z
        .number()
        .int()
        .min(64)
        .optional()
        .describe("Override maximum output tokens for this run."),
      contextLimit: z
        .number()
        .int()
        .min(4096)
        .optional()
        .describe("Override context window limit (triggers OpenCode-style auto-compaction)."),
      reasoningEffort: z
        .enum(["minimal", "low", "medium", "high", "xhigh"])
        .optional()
        .describe("Override reasoning_effort for thinking-capable local models."),
      sharedContext: z
        .string()
        .optional()
        .describe("Optional shared context prefix placed in the system prompt to maximize GPU KV prefix cache hits across related calls."),
      noCache: z
        .boolean()
        .optional()
        .describe("Set true to bypass the transparent read-only result cache and force a fresh run."),
      background: z
        .boolean()
        .optional()
        .describe("Set true for broad/deep tasks (>12 steps) to launch asynchronously and return sessionId immediately; then poll with wait_for_task so MCP never hits the 3-minute client timeout."),
    },
    async ({
      agent,
      prompt,
      workingDir,
      model,
      sessionId,
      maxSteps,
      temperature,
      topP,
      maxTokens,
      contextLimit,
      reasoningEffort,
      sharedContext,
      noCache,
      background,
    }) => {
      try {
        const cwd = workingDir || process.cwd();
        const preId = sessionId || createSessionId(agent);
        const runPromise = runLocalSubagent({
          agentName: agent,
          prompt,
          workingDir: cwd,
          modelOverride: model,
          sessionId,
          preallocatedSessionId: sessionId ? undefined : preId,
          maxStepsOverride: maxSteps,
          temperatureOverride: temperature,
          topPOverride: topP,
          maxTokensOverride: maxTokens,
          contextLimitOverride: contextLimit,
          reasoningEffortOverride: reasoningEffort,
          sharedContext,
          noCache,
        });

        if (background) {
          void runPromise.catch(() => {});
          return {
            content: [
              {
                type: "text",
                text: JSON.stringify(
                  {
                    status: "started",
                    sessionId: preId,
                    agent,
                    hint: "Call wait_for_task with this sessionId (timeoutSeconds=90) to retrieve the completed result without hitting MCP timeouts.",
                  },
                  null,
                  2,
                ),
              },
            ],
          };
        }

        const cfg = loadConfig(cwd);
        const syncTimeoutMs = Math.max(
          1000,
          (cfg.syncTimeoutSeconds ?? 120) * 1000,
        );
        let detached = false;
        let timer: NodeJS.Timeout | undefined;
        const raced = await Promise.race([
          runPromise.then((res) => ({ kind: "done" as const, res })),
          new Promise<{ kind: "timeout" }>((resolve) => {
            timer = setTimeout(() => {
              detached = true;
              resolve({ kind: "timeout" });
            }, syncTimeoutMs);
          }),
        ]);
        if (timer) clearTimeout(timer);

        if (raced.kind === "done") {
          return {
            content: [{ type: "text", text: formatDelegateResult(raced.res) }],
          };
        }

        // Prevent unhandled rejection if the detached task later fails
        if (detached) {
          void runPromise.catch(() => {});
        }
        const snap = listActiveTasks(false).active.find(
          (t) => t.sessionId === preId,
        );
        return {
          content: [
            {
              type: "text",
              text: JSON.stringify(
                {
                  status: "running_in_background",
                  sessionId: preId,
                  agent,
                  snapshot: snap ?? null,
                  hint: "Task auto-detached before MCP client timeout and is still running cleanly in the background. Call wait_for_task(sessionId, timeoutSeconds=90) or get_local_session(sessionId) to collect the result.",
                },
                null,
                2,
              ),
            },
          ],
        };
      } catch (err: unknown) {
        return {
          isError: true,
          content: [
            {
              type: "text",
              text: `Local subagent delegation failed: ${err instanceof Error ? err.message : String(err)}`,
            },
          ],
        };
      }
    },
  );

  server.tool(
    "delegate_parallel",
    "Fan out multiple independent subtasks to local subagents in parallel (up to 64 concurrent tasks) and return all results.",
    {
      workingDir: z
        .string()
        .optional()
        .describe(
          "Default workspace directory for all tasks unless overridden per task.",
        ),
      sharedContext: z
        .string()
        .optional()
        .describe(
          "Optional shared context injected identically into every parallel worker's system prompt to maximize GPU KV prefix cache hits.",
        ),
      background: z
        .boolean()
        .optional()
        .describe(
          "Set true to launch all parallel subtasks in the background and return their sessionIds immediately; then use wait_for_task to collect results without hitting MCP client timeouts.",
        ),
      tasks: z
        .array(
          z.object({
            label: z.string().optional().describe("Short label for this subtask."),
            agent: z.string().default("general"),
            prompt: z.string(),
            model: z.string().optional(),
            workingDir: z.string().optional(),
            maxSteps: z
              .number()
              .int()
              .min(1)
              .max(200)
              .optional()
              .describe("Optional. Omit to use the agent's configured step budget (default 60)."),
            reasoningEffort: z
              .enum(["minimal", "low", "medium", "high", "xhigh"])
              .optional()
              .describe(
                "Override reasoning_effort for thinking-capable models (use 'low' or 'medium' on DeepSeek reviews/audits to avoid runaway thinking tokens).",
              ),
            noCache: z.boolean().optional(),
          }),
        )
        .min(1)
        .max(64)
        .describe("List of independent subtasks to run concurrently."),
    },
    async ({ workingDir, sharedContext, background, tasks }) => {
      const defaultCwd = workingDir || process.cwd();
      const launched = tasks.map((t, idx) => {
        const preId = createSessionId(t.agent);
        const promise = runLocalSubagent({
          agentName: t.agent,
          prompt: t.prompt,
          workingDir: t.workingDir || defaultCwd,
          modelOverride: t.model,
          preallocatedSessionId: preId,
          maxStepsOverride: t.maxSteps,
          reasoningEffortOverride: t.reasoningEffort,
          sharedContext,
          noCache: t.noCache,
        });
        return {
          label: t.label || `Task ${idx + 1} (${t.agent})`,
          agent: t.agent,
          sessionId: preId,
          promise,
        };
      });

      if (background) {
        for (const item of launched) void item.promise.catch(() => {});
        return {
          content: [
            {
              type: "text",
              text: JSON.stringify(
                {
                  status: "started",
                  tasks: launched.map(({ label, agent, sessionId }) => ({
                    label,
                    agent,
                    sessionId,
                  })),
                  hint: "Call wait_for_task with sessionIds to collect results cleanly under MCP client timeouts.",
                },
                null,
                2,
              ),
            },
          ],
        };
      }

      const cfg = loadConfig(defaultCwd);
      const syncTimeoutMs = Math.max(
        1000,
        (cfg.syncTimeoutSeconds ?? 120) * 1000,
      );
      const allSettledPromise = Promise.allSettled(
        launched.map((l) => l.promise),
      );
      let timer: NodeJS.Timeout | undefined;
      const raced = await Promise.race([
        allSettledPromise.then((settled) => ({ kind: "done" as const, settled })),
        new Promise<{ kind: "timeout" }>((resolve) => {
          timer = setTimeout(() => resolve({ kind: "timeout" }), syncTimeoutMs);
        }),
      ]);
      if (timer) clearTimeout(timer);

      if (raced.kind === "done") {
        const sections = raced.settled.map((outcome, idx) => {
          const label = launched[idx].label;
          if (outcome.status === "fulfilled") {
            return `## ${label}\n${formatDelegateResult(outcome.value)}`;
          }
          return `## ${label}\nERROR: ${outcome.reason instanceof Error ? outcome.reason.message : String(outcome.reason)}`;
        });
        return {
          content: [{ type: "text", text: sections.join("\n\n") }],
        };
      }

      // Auto-detach remaining running tasks cleanly before MCP client timeout
      for (const item of launched) void item.promise.catch(() => {});
      const { active, recent } = listActiveTasks(true);
      const summary = launched.map((item) => {
        const act = active.find((a) => a.sessionId === item.sessionId);
        if (act) {
          return {
            label: item.label,
            sessionId: item.sessionId,
            done: false,
            status: act.status,
            step: `${act.currentStep}/${act.maxSteps}`,
            lastAction: act.lastAction,
          };
        }
        const rec = recent.find((r) => r.sessionId === item.sessionId);
        return {
          label: item.label,
          sessionId: item.sessionId,
          done: true,
          status: rec?.status ?? "completed",
        };
      });

      return {
        content: [
          {
            type: "text",
            text: JSON.stringify(
              {
                status: "running_in_background",
                tasks: summary,
                hint: "One or more parallel tasks exceeded syncTimeoutSeconds and auto-detached to avoid MCP client timeout. Call wait_for_task(sessionIds=[...], timeoutSeconds=90) to collect all results.",
              },
              null,
              2,
            ),
          },
        ],
      };
    },
  );

  server.tool(
    "list_local_sessions",
    "List recent local subagent sessions so you can inspect or resume them.",
    {
      limit: z.number().int().min(1).max(100).optional().default(20),
    },
    async ({ limit }) => {
      return {
        content: [
          {
            type: "text",
            text: JSON.stringify(listSessions(limit), null, 2),
          },
        ],
      };
    },
  );

  server.tool(
    "get_local_session",
    "Inspect the full tool-call trace and messages of a previous local subagent session.",
    {
      sessionId: z.string().describe("The session_id returned by delegate_task."),
    },
    async ({ sessionId }) => {
      const session = loadSession(sessionId);
      if (!session) {
        return {
          isError: true,
          content: [{ type: "text", text: `Session "${sessionId}" not found.` }],
        };
      }
      return {
        content: [{ type: "text", text: JSON.stringify(session, null, 2) }],
      };
    },
  );

  server.tool(
    "get_local_config",
    "Inspect the resolved local subagent configuration (merged from opencode.jsonc, global config, and workspace config), including maxTemperature, context limits, compaction, providers, and models (API keys redacted).",
    {
      workingDir: z
        .string()
        .optional()
        .describe("Optional workspace directory to include workspace overrides."),
    },
    async ({ workingDir }) => {
      const cfg = redactConfig(loadConfig(workingDir || process.cwd()));
      return {
        content: [{ type: "text", text: JSON.stringify(cfg, null, 2) }],
      };
    },
  );

  server.tool(
    "update_local_config",
    "Update global (~/.config/agy-local-subagents/config.json) or workspace (.agy-local-agents.json) configuration settings such as defaultModel, maxTemperature, defaultTemperature, defaultTopP, defaultContextLimit, defaultMaxOutputTokens, defaultReasoningEffort, defaultMaxSteps, or OpenCode-style compaction.",
    {
      scope: z
        .enum(["global", "workspace"])
        .default("global")
        .describe("Whether to persist the update globally or in the workspace."),
      workingDir: z
        .string()
        .optional()
        .describe("Workspace directory (required when scope='workspace')."),
      defaultModel: z.string().optional(),
      defaultProvider: z.string().optional(),
      defaultMaxSteps: z.number().int().min(1).max(200).optional(),
      minMaxSteps: z.number().int().min(0).max(200).optional(),
      syncTimeoutSeconds: z.number().int().min(5).max(170).optional(),
      defaultTimeoutMs: z.number().int().min(5000).optional(),
      defaultTemperature: z.number().min(0).max(2).optional(),
      maxTemperature: z.number().min(0).max(2).optional(),
      defaultTopP: z.number().min(0).max(1).optional(),
      defaultContextLimit: z.number().int().min(4096).optional(),
      defaultMaxOutputTokens: z.number().int().min(64).optional(),
      defaultReasoningEffort: z
        .enum(["minimal", "low", "medium", "high", "xhigh"])
        .optional(),
      compaction: z
        .object({
          auto: z.boolean().optional(),
          keepTokens: z.number().int().min(1024).optional(),
          buffer: z.number().int().min(1024).optional(),
        })
        .optional(),
      concurrency: z
        .object({
          defaultPerModel: z.number().int().min(0).optional(),
          queuePolicy: z.enum(["queue", "reject"]).optional(),
          perModel: z.record(z.number().int().min(1)).optional(),
          perProvider: z.record(z.number().int().min(1)).optional(),
        })
        .optional()
        .describe(
          "Per-model and per-provider concurrent session caps (e.g. perModel: { 'mlx/ddalcu/DeepSeek-...': 6, 'heteroclifford-o1/heteroclifford-27b-o1': 16 }).",
        ),
    },
    async (args) => {
      const patch: Record<string, unknown> = {};
      if (args.defaultModel !== undefined) patch.defaultModel = args.defaultModel;
      if (args.defaultProvider !== undefined)
        patch.defaultProvider = args.defaultProvider;
      if (args.defaultMaxSteps !== undefined)
        patch.defaultMaxSteps = args.defaultMaxSteps;
      if (args.minMaxSteps !== undefined)
        patch.minMaxSteps = args.minMaxSteps;
      if (args.syncTimeoutSeconds !== undefined)
        patch.syncTimeoutSeconds = args.syncTimeoutSeconds;
      if (args.defaultTimeoutMs !== undefined)
        patch.defaultTimeoutMs = args.defaultTimeoutMs;
      if (args.defaultTemperature !== undefined)
        patch.defaultTemperature = args.defaultTemperature;
      if (args.maxTemperature !== undefined)
        patch.maxTemperature = args.maxTemperature;
      if (args.defaultTopP !== undefined) patch.defaultTopP = args.defaultTopP;
      if (args.defaultContextLimit !== undefined)
        patch.defaultContextLimit = args.defaultContextLimit;
      if (args.defaultMaxOutputTokens !== undefined)
        patch.defaultMaxOutputTokens = args.defaultMaxOutputTokens;
      if (args.defaultReasoningEffort !== undefined)
        patch.defaultReasoningEffort = args.defaultReasoningEffort;
      if (args.compaction) {
        patch.compaction = {
          ...(args.compaction.auto !== undefined
            ? { auto: args.compaction.auto }
            : {}),
          ...(args.compaction.keepTokens !== undefined
            ? { keep: { tokens: args.compaction.keepTokens } }
            : {}),
          ...(args.compaction.buffer !== undefined
            ? { buffer: args.compaction.buffer }
            : {}),
        };
      }
      if (args.concurrency) {
        patch.concurrency = args.concurrency;
      }

      const saved = saveConfigPatch(
        patch,
        args.scope,
        args.workingDir || process.cwd(),
      );
      return {
        content: [
          {
            type: "text",
            text: JSON.stringify(
              {
                savedTo: saved.path,
                effectiveConfig: redactConfig(saved.config),
              },
              null,
              2,
            ),
          },
        ],
      };
    },
  );

  server.tool(
    "list_active_tasks",
    "List currently running and recently finished local subagent tasks, including current step, last action (LLM or tool name), elapsed time, token usage, and doom-loop status.",
    {
      includeRecent: z
        .boolean()
        .optional()
        .default(true)
        .describe("Include recently completed/cancelled/failed tasks (default: true)."),
    },
    async ({ includeRecent }) => {
      const cfg = loadConfig(process.cwd());
      return {
        content: [
          {
            type: "text",
            text: JSON.stringify(
              {
                ...listActiveTasks(includeRecent),
                slots: getModelSlotStats(cfg.concurrency),
              },
              null,
              2,
            ),
          },
        ],
      };
    },
  );

  server.tool(
    "cancel_task",
    "Cancel a genuinely stalled (idle > 10 min with zero progress) or doom-looping local subagent task by sessionId. Actively progressing healthy tasks are protected from impatient cancellation (deep local thinking runs can legitimately take 40+ minutes) unless force=true is explicitly passed (use force=true ONLY if the user asked to abort).",
    {
      sessionId: z
        .string()
        .describe("The sessionId of the active task to cancel (from list_active_tasks or GET /tasks)."),
      force: z
        .boolean()
        .optional()
        .default(false)
        .describe("Override active-progress protection. Set true ONLY if the user explicitly requested cancellation."),
    },
    async ({ sessionId, force }) => {
      const result = cancelTask(sessionId, { force });
      return {
        isError: !result.found || Boolean(result.refused),
        content: [{ type: "text", text: JSON.stringify(result, null, 2) }],
      };
    },
  );

  server.tool(
    "get_local_metrics",
    "Get historical token usage (prompt, completion, total, cached tokens) and KV cache hit ratio aggregated across all saved local subagent sessions, broken down by model and chronological session history.",
    {
      limit: z.number().int().min(1).max(200).optional().default(60),
    },
    async ({ limit }) => {
      const cfg = loadConfig(process.cwd());
      const metrics = getHistoricalMetrics(limit);
      const vllmEngines = (
        await Promise.all(
          Object.entries(cfg.providers).map(([name, p]) =>
            probeVllmMetrics(name, p.baseURL, p.apiKey),
          ),
        )
      ).filter((x): x is NonNullable<typeof x> => x !== null);

      // Enrich byModel rows that lack per-turn cached_tokens with live vLLM prefix-cache ratio
      for (const m of metrics.byModel) {
        if (m.cacheHitRatio === null) {
          const prov = m.model.split("/")[0];
          const eng = vllmEngines.find((e) => e.provider === prov);
          if (eng && eng.prefixCacheHitRatio !== null) {
            m.cacheHitRatio = eng.prefixCacheHitRatio;
            m.cachedTokens = eng.prefixCacheHits;
          }
        }
      }

      return {
        content: [
          {
            type: "text",
            text: JSON.stringify(
              {
                ...metrics,
                vllmEngines,
                resultCache: getCacheStats(cfg.cache?.enabled !== false),
              },
              null,
              2,
            ),
          },
        ],
      };
    },
  );

  server.tool(
    "wait_for_task",
    "Long-poll one or more background local subagent tasks (launched with background=true) for up to 120 seconds (default 90s, safely under MCP client timeouts). Returns completed outputs or live progress snapshots so you can poll again until done.",
    {
      sessionId: z
        .string()
        .optional()
        .describe("Single sessionId to wait on."),
      sessionIds: z
        .array(z.string())
        .optional()
        .describe("Multiple sessionIds to wait on concurrently."),
      timeoutSeconds: z
        .number()
        .int()
        .min(1)
        .max(120)
        .optional()
        .default(90)
        .describe("Max seconds to wait before returning current progress (default: 90, max: 120)."),
    },
    async ({ sessionId, sessionIds, timeoutSeconds }) => {
      const ids = [
        ...(sessionId ? [sessionId] : []),
        ...(sessionIds ?? []),
      ];
      if (ids.length === 0) {
        return {
          isError: true,
          content: [
            { type: "text", text: "Provide sessionId or sessionIds to wait on." },
          ],
        };
      }
      const timeoutMs = (timeoutSeconds ?? 90) * 1000;
      const results = await Promise.all(
        ids.map(async (id) => {
          const outcome = await waitForTask(id, timeoutMs);
          if (outcome.done && outcome.result) {
            return {
              sessionId: id,
              done: true,
              status: outcome.snapshot?.status ?? "completed",
              formatted: formatDelegateResult(outcome.result),
            };
          }
          if (outcome.found) {
            return {
              sessionId: id,
              done: outcome.done,
              status: outcome.snapshot?.status ?? "running",
              healthy: outcome.snapshot?.healthy ?? true,
              snapshot: outcome.snapshot,
              hint:
                outcome.snapshot?.healthy !== false
                  ? "Task is healthy and actively making progress. Do NOT cancel — call wait_for_task again with timeoutSeconds=120."
                  : "Task may be stalled or in a doom loop; inspect snapshot before deciding whether to cancel.",
            };
          }
          // Fallback: check on-disk session in case it finished earlier or before restart
          const diskSession = loadSession(id);
          if (diskSession) {
            const lastAssistant = [...diskSession.messages]
              .reverse()
              .find((m) => m.role === "assistant" && m.content);
            return {
              sessionId: id,
              done: true,
              status: "completed",
              output: lastAssistant?.content ?? "(session found on disk)",
            };
          }
          return {
            sessionId: id,
            done: false,
            status: "not_found",
          };
        }),
      );

      if (ids.length === 1 && results[0].done && "formatted" in results[0] && results[0].formatted) {
        return {
          content: [{ type: "text", text: results[0].formatted }],
        };
      }
      return {
        content: [{ type: "text", text: JSON.stringify(results, null, 2) }],
      };
    },
  );

  return server;
}

export async function startStdioServer(): Promise<void> {
  const server = createMcpServer();
  const transport = new StdioServerTransport();
  await server.connect(transport);
}

export async function startHttpServer(
  host = "127.0.0.1",
  port = 3845,
): Promise<http.Server> {
  const httpServer = http.createServer(async (req, res) => {
    const url = new URL(req.url || "/", `http://${req.headers.host || host}`);

    if (
      (url.pathname === "/" || url.pathname === "/index.html") &&
      (req.method === "GET" || req.method === "HEAD")
    ) {
      res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
      res.end(req.method === "HEAD" ? undefined : renderDashboardHtml());
      return;
    }

    if (url.pathname === "/api/metrics" && req.method === "GET") {
      const limit = Math.min(
        200,
        Math.max(1, Number(url.searchParams.get("limit") || 60)),
      );
      const cfg = loadConfig(process.cwd());
      const metrics = getHistoricalMetrics(limit);
      const vllmEngines = (
        await Promise.all(
          Object.entries(cfg.providers).map(([name, p]) =>
            probeVllmMetrics(name, p.baseURL, p.apiKey),
          ),
        )
      ).filter((x): x is NonNullable<typeof x> => x !== null);

      for (const m of metrics.byModel) {
        if (m.cacheHitRatio === null) {
          const prov = m.model.split("/")[0];
          const eng = vllmEngines.find((e) => e.provider === prov);
          if (eng && eng.prefixCacheHitRatio !== null) {
            m.cacheHitRatio = eng.prefixCacheHitRatio;
            m.cachedTokens = eng.prefixCacheHits;
          }
        }
      }

      res.writeHead(200, { "Content-Type": "application/json" });
      res.end(
        JSON.stringify({
          ...metrics,
          vllmEngines,
          resultCache: getCacheStats(cfg.cache?.enabled !== false),
        }),
      );
      return;
    }

    if (url.pathname === "/api/cache/clear" && req.method === "POST") {
      const cleared = clearCache();
      res.writeHead(200, { "Content-Type": "application/json" });
      res.end(JSON.stringify(cleared));
      return;
    }

    if (url.pathname === "/api/agents" && req.method === "GET") {
      const cwd = url.searchParams.get("dir") || process.cwd();
      const config = loadConfig(cwd);
      const agents = Array.from(discoverAgents(config, cwd).values()).map((a) => ({
        name: a.name,
        description: a.description,
        mode: a.mode,
        model: a.model,
        maxSteps: a.maxSteps,
        tools: Object.entries(a.tools)
          .filter(([, enabled]) => enabled)
          .map(([name]) => name),
        source: a.source,
      }));
      res.writeHead(200, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ defaultModel: config.defaultModel, agents }));
      return;
    }

    if (url.pathname === "/api/models" && req.method === "GET") {
      const config = loadConfig(process.cwd());
      const results = await Promise.all(
        Object.entries(config.providers).map(async ([name, cfg]) => ({
          ...(await probeLocalModels(name, cfg.baseURL, cfg.apiKey)),
          configuredModels: cfg.models ? Object.keys(cfg.models) : [],
        })),
      );
      res.writeHead(200, { "Content-Type": "application/json" });
      res.end(JSON.stringify(results));
      return;
    }

    if (url.pathname === "/api/sessions" && req.method === "GET") {
      res.writeHead(200, { "Content-Type": "application/json" });
      res.end(JSON.stringify(listSessions(30)));
      return;
    }

    const sessionMatch = url.pathname.match(/^\/api\/sessions\/([^/]+)$/);
    if (sessionMatch && req.method === "GET") {
      const session = loadSession(decodeURIComponent(sessionMatch[1]));
      if (!session) {
        res.writeHead(404, { "Content-Type": "application/json" });
        res.end(JSON.stringify({ error: "Session not found" }));
        return;
      }
      res.writeHead(200, { "Content-Type": "application/json" });
      res.end(JSON.stringify(session));
      return;
    }

    if (url.pathname === "/api/config" && req.method === "GET") {
      res.writeHead(200, { "Content-Type": "application/json" });
      res.end(JSON.stringify(redactConfig(loadConfig(process.cwd()))));
      return;
    }

    if (url.pathname === "/api/config" && req.method === "POST") {
      const chunks: Buffer[] = [];
      for await (const chunk of req) chunks.push(Buffer.from(chunk));
      try {
        const patch = JSON.parse(Buffer.concat(chunks).toString("utf8"));
        const saved = saveConfigPatch(patch, "global", process.cwd());
        res.writeHead(200, { "Content-Type": "application/json" });
        res.end(JSON.stringify({ savedTo: saved.path, config: redactConfig(saved.config) }));
      } catch (err: unknown) {
        res.writeHead(400, { "Content-Type": "application/json" });
        res.end(JSON.stringify({ error: err instanceof Error ? err.message : String(err) }));
      }
      return;
    }

    if (url.pathname === "/api/run" && req.method === "POST") {
      const chunks: Buffer[] = [];
      for await (const chunk of req) chunks.push(Buffer.from(chunk));
      try {
        const body = JSON.parse(Buffer.concat(chunks).toString("utf8")) as {
          agent?: string;
          prompt?: string;
          workingDir?: string;
          model?: string;
          maxSteps?: number;
        };
        if (!body.prompt) {
          res.writeHead(400, { "Content-Type": "application/json" });
          res.end(JSON.stringify({ error: "prompt is required" }));
          return;
        }
        // Fire asynchronously so the Web UI can monitor and cancel it live
        void runLocalSubagent({
          agentName: body.agent || "general",
          prompt: body.prompt,
          workingDir: body.workingDir || process.cwd(),
          modelOverride: body.model,
          maxStepsOverride: body.maxSteps,
        }).catch(() => {});
        res.writeHead(202, { "Content-Type": "application/json" });
        res.end(JSON.stringify({ accepted: true }));
      } catch (err: unknown) {
        res.writeHead(400, { "Content-Type": "application/json" });
        res.end(JSON.stringify({ error: err instanceof Error ? err.message : String(err) }));
      }
      return;
    }

    if (url.pathname === "/health" && req.method === "GET") {
      const config = loadConfig(process.cwd());
      const agents = Array.from(discoverAgents(config, process.cwd()).keys());
      res.writeHead(200, { "Content-Type": "application/json" });
      res.end(
        JSON.stringify({
          status: "ok",
          name: "agy-local-subagents",
          version: "0.1.0",
          activeTasksCount: getActiveTaskCount(),
          defaultModel: config.defaultModel,
          loadedOpenCodeConfigs: config.loadedOpenCodeConfigs ?? [],
          providers: Object.keys(config.providers),
          agents,
        }),
      );
      return;
    }

    if (url.pathname === "/tasks" && req.method === "GET") {
      const includeRecent = url.searchParams.get("recent") !== "false";
      const cfg = loadConfig(process.cwd());
      res.writeHead(200, { "Content-Type": "application/json" });
      res.end(
        JSON.stringify(
          {
            ...listActiveTasks(includeRecent),
            slots: getModelSlotStats(cfg.concurrency),
          },
          null,
          2,
        ),
      );
      return;
    }

    const cancelMatch = url.pathname.match(/^\/tasks\/([^/]+)\/cancel$/);
    if (cancelMatch && req.method === "POST") {
      const sessionId = decodeURIComponent(cancelMatch[1]);
      // Human-initiated Web UI / CLI cancel always forces cancellation immediately
      const result = cancelTask(sessionId, { force: true });
      res.writeHead(result.found ? 200 : 404, {
        "Content-Type": "application/json",
      });
      res.end(JSON.stringify(result, null, 2));
      return;
    }

    if (url.pathname === "/mcp") {
      if (req.method !== "POST") {
        res.writeHead(405, { "Content-Type": "application/json" });
        res.end(
          JSON.stringify({
            jsonrpc: "2.0",
            error: { code: -32000, message: "Method not allowed. Use POST /mcp." },
            id: null,
          }),
        );
        return;
      }

      const chunks: Buffer[] = [];
      for await (const chunk of req) chunks.push(Buffer.from(chunk));
      let parsedBody: unknown;
      try {
        parsedBody = JSON.parse(Buffer.concat(chunks).toString("utf8"));
      } catch {
        res.writeHead(400, { "Content-Type": "application/json" });
        res.end(
          JSON.stringify({
            jsonrpc: "2.0",
            error: { code: -32700, message: "Parse error: invalid JSON" },
            id: null,
          }),
        );
        return;
      }

      const mcpServer = createMcpServer();
      const transport = new StreamableHTTPServerTransport({
        sessionIdGenerator: undefined,
      });

      res.on("close", () => {
        void transport.close();
        void mcpServer.close();
      });

      try {
        await mcpServer.connect(transport);
        await transport.handleRequest(req, res, parsedBody);
      } catch (err: unknown) {
        if (!res.headersSent) {
          res.writeHead(500, { "Content-Type": "application/json" });
          res.end(
            JSON.stringify({
              jsonrpc: "2.0",
              error: {
                code: -32603,
                message: err instanceof Error ? err.message : String(err),
              },
              id: null,
            }),
          );
        }
      }
      return;
    }

    res.writeHead(404, { "Content-Type": "application/json" });
    res.end(JSON.stringify({ error: "Not found. Use POST /mcp or GET /health." }));
  });

  // Harden Node HTTP timeouts for concurrent & long-running MCP Streamable HTTP clients
  httpServer.requestTimeout = 0;
  httpServer.headersTimeout = 65_000;
  httpServer.keepAliveTimeout = 65_000;

  await new Promise<void>((resolve) => {
    httpServer.listen(port, host, () => {
      console.error(
        `agy-local-subagents MCP Streamable HTTP server listening on http://${host}:${port}/mcp (health: http://${host}:${port}/health)`,
      );
      resolve();
    });
  });

  return httpServer;
}
