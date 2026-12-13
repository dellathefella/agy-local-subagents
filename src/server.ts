import http from "node:http";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { StreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/streamableHttp.js";
import { z } from "zod";
import { loadConfig } from "./config.js";
import { discoverAgents } from "./agents.js";
import { probeLocalModels } from "./llm.js";
import { runLocalSubagent } from "./runner.js";
import { listSessions, loadSession } from "./sessions.js";
import type { DelegateResult } from "./types.js";

function formatDelegateResult(res: DelegateResult): string {
  const lines = [
    res.output,
    "",
    "---",
    `session_id: ${res.sessionId}`,
    `agent: ${res.agentName} | model: ${res.provider}/${res.model} | steps: ${res.stepsUsed}${res.hitMaxSteps ? " (hit maxSteps)" : ""} | tools: ${res.toolCalls.length} | tokens: ${res.usage.totalTokens} | duration: ${res.durationMs}ms`,
  ];
  return lines.join("\n");
}

export function createMcpServer(): McpServer {
  const server = new McpServer({
    name: "agy-local-subagents",
    version: "0.2.0",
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
        (a) => ({
          name: a.name,
          description: a.description,
          mode: a.mode,
          model: a.model,
          maxSteps: a.maxSteps,
          tools: Object.entries(a.tools)
            .filter(([, enabled]) => enabled)
            .map(([name]) => name),
          source: a.source,
          sourcePath: a.sourcePath,
        }),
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
          return {
            ...probe,
            configuredModels: cfg.models ? Object.keys(cfg.models) : [],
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
          "Optional OpenCode-style model override, e.g. 'heteroclifford-o1/heteroclifford-27b-o1-fast' or 'mlx/ddalcu/Qwen3.6-35B-A3B-MLX-Serve-4bit'.",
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
        .max(50)
        .optional()
        .describe("Override the maximum number of tool-use reasoning steps."),
    },
    async ({ agent, prompt, workingDir, model, sessionId, maxSteps }) => {
      try {
        const res = await runLocalSubagent({
          agentName: agent,
          prompt,
          workingDir: workingDir || process.cwd(),
          modelOverride: model,
          sessionId,
          maxStepsOverride: maxSteps,
        });
        return {
          content: [{ type: "text", text: formatDelegateResult(res) }],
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
      tasks: z
        .array(
          z.object({
            label: z.string().optional().describe("Short label for this subtask."),
            agent: z.string().default("general"),
            prompt: z.string(),
            model: z.string().optional(),
            workingDir: z.string().optional(),
            maxSteps: z.number().int().min(1).max(50).optional(),
          }),
        )
        .min(1)
        .max(64)
        .describe("List of independent subtasks to run concurrently."),
    },
    async ({ workingDir, tasks }) => {
      const settled = await Promise.allSettled(
        tasks.map((t) =>
          runLocalSubagent({
            agentName: t.agent,
            prompt: t.prompt,
            workingDir: t.workingDir || workingDir || process.cwd(),
            modelOverride: t.model,
            maxStepsOverride: t.maxSteps,
          }),
        ),
      );

      const sections = settled.map((outcome, idx) => {
        const label = tasks[idx].label || `Task ${idx + 1} (${tasks[idx].agent})`;
        if (outcome.status === "fulfilled") {
          return `## ${label}\n${formatDelegateResult(outcome.value)}`;
        }
        return `## ${label}\nERROR: ${outcome.reason instanceof Error ? outcome.reason.message : String(outcome.reason)}`;
      });

      return {
        content: [{ type: "text", text: sections.join("\n\n") }],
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

    if (url.pathname === "/health" && req.method === "GET") {
      const config = loadConfig(process.cwd());
      const agents = Array.from(discoverAgents(config, process.cwd()).keys());
      res.writeHead(200, { "Content-Type": "application/json" });
      res.end(
        JSON.stringify({
          status: "ok",
          name: "agy-local-subagents",
          version: "0.2.0",
          defaultModel: config.defaultModel,
          loadedOpenCodeConfigs: config.loadedOpenCodeConfigs ?? [],
          providers: Object.keys(config.providers),
          agents,
        }),
      );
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
