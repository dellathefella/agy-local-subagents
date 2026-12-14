import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import {
  compactMessagesIfNeeded,
  compactMessagesSmart,
  pruneOldToolOutputs,
  runLocalSubagent,
} from "../runner.js";
import {
  executeWorkspaceTool,
  htmlToReadableText,
  parseDuckDuckGoHtml,
} from "../tools.js";
import { discoverAgents } from "../agents.js";
import { loadConfig, resolveModel, saveConfigPatch } from "../config.js";
import { stripJsonComments } from "../opencode.js";
import { cancelTask, listActiveTasks } from "../registry.js";
import { getHistoricalMetrics, loadSession, saveSession } from "../sessions.js";
import { acquireModelSlot, getModelSlotStats } from "../limiter.js";
import { getCacheStats } from "../cache.js";
import { parseVllmPrometheusMetrics, splitThinkTags } from "../llm.js";
import { startHttpServer } from "../server.js";

function makeTempDir(prefix: string): string {
  return fs.mkdtempSync(path.join(os.tmpdir(), prefix));
}

test("workspace tools enforce sandbox boundaries and perform read/edit/grep", async () => {
  const dir = makeTempDir("agy-local-tools-");
  try {
    const writeRes = await executeWorkspaceTool(
      "write",
      { filePath: "hello.txt", content: "alpha\nbeta\ngamma\n" },
      dir,
    );
    assert.equal(writeRes.isError, false);

    const editRes = await executeWorkspaceTool(
      "edit",
      { filePath: "hello.txt", oldString: "beta", newString: "BETA_UPDATED" },
      dir,
    );
    assert.equal(editRes.isError, false);

    const grepRes = await executeWorkspaceTool(
      "grep",
      { pattern: "BETA_UPDATED" },
      dir,
    );
    assert.equal(grepRes.isError, false);
    assert.match(grepRes.output, /hello\.txt:2: BETA_UPDATED/);

    // Attempt path traversal outside workspace
    const escapeRes = await executeWorkspaceTool(
      "read",
      { filePath: "../../etc/passwd" },
      dir,
    );
    assert.equal(escapeRes.isError, true);
    assert.match(escapeRes.output, /Access denied/);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("discovers custom OpenCode-style markdown agents from .opencode/agents/", () => {
  const dir = makeTempDir("agy-local-agents-");
  try {
    const agentsDir = path.join(dir, ".opencode", "agents");
    fs.mkdirSync(agentsDir, { recursive: true });
    fs.writeFileSync(
      path.join(agentsDir, "sql-auditor.md"),
      [
        "---",
        "name: sql-auditor",
        "description: Audits SQL queries for injection risks",
        "model: ollama/qwen2.5-coder:7b",
        "maxSteps: 6",
        "tools:",
        "  read: true",
        "  grep: true",
        "  write: false",
        "  bash: false",
        "---",
        "You audit SQL queries strictly.",
      ].join("\n"),
      "utf8",
    );

    const config = loadConfig(dir);
    const agents = discoverAgents(config, dir);
    const auditor = agents.get("sql-auditor");
    assert.ok(auditor);
    assert.equal(auditor.model, "ollama/qwen2.5-coder:7b");
    assert.equal(auditor.maxSteps, 6);
    assert.equal(auditor.tools.read, true);
    assert.equal(auditor.tools.write, false);
    assert.equal(auditor.tools.bash, false);
    assert.equal(auditor.source, "workspace");
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("end-to-end multi-step tool loop and session resume against mock OpenAI server", async () => {
  const workspace = makeTempDir("agy-local-ws-");
  const sessionsDir = makeTempDir("agy-local-sess-");
  fs.writeFileSync(
    path.join(workspace, "secret.txt"),
    "The magic number is 42.\n",
    "utf8",
  );

  let callCount = 0;
  const server = http.createServer(async (req, res) => {
    const chunks: Buffer[] = [];
    for await (const chunk of req) chunks.push(Buffer.from(chunk));
    const body = JSON.parse(Buffer.concat(chunks).toString("utf8")) as {
      messages: Array<{ role: string; content: string | null }>;
    };

    callCount++;
    res.setHeader("Content-Type", "application/json");

    if (callCount === 1) {
      // Step 1: Model asks to read secret.txt
      res.end(
        JSON.stringify({
          choices: [
            {
              finish_reason: "tool_calls",
              message: {
                role: "assistant",
                content: null,
                tool_calls: [
                  {
                    id: "call_1",
                    type: "function",
                    function: {
                      name: "read",
                      arguments: JSON.stringify({ filePath: "secret.txt" }),
                    },
                  },
                ],
              },
            },
          ],
          usage: { prompt_tokens: 50, completion_tokens: 20, total_tokens: 70 },
        }),
      );
      return;
    }

    if (callCount === 2) {
      // Step 2: Model saw tool output and answers
      const toolMsg = body.messages.find((m) => m.role === "tool");
      assert.ok(toolMsg?.content?.includes("42"));
      res.end(
        JSON.stringify({
          choices: [
            {
              finish_reason: "stop",
              message: {
                role: "assistant",
                content: "Found it: the magic number in secret.txt is 42.",
              },
            },
          ],
          usage: { prompt_tokens: 80, completion_tokens: 15, total_tokens: 95 },
        }),
      );
      return;
    }

    // Step 3: Resumed session turn
    assert.ok(
      body.messages.some(
        (m) => m.role === "assistant" && m.content?.includes("42"),
      ),
    );
    res.end(
      JSON.stringify({
        choices: [
          {
            finish_reason: "stop",
            message: {
              role: "assistant",
              content: "42 doubled is 84.",
            },
          },
        ],
        usage: { prompt_tokens: 100, completion_tokens: 10, total_tokens: 110 },
      }),
    );
  });

  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const address = server.address();
  assert.ok(address && typeof address === "object");

  const prevOpenCodeDir = process.env.OPENCODE_CONFIG_DIR;
  process.env.OPENCODE_CONFIG_DIR = workspace;

  try {
    fs.writeFileSync(
      path.join(workspace, ".agy-local-agents.json"),
      JSON.stringify({
        defaultProvider: "mock",
        defaultModel: "mock/test-model",
        providers: {
          mock: {
            baseURL: `http://127.0.0.1:${address.port}/v1`,
            defaultModel: "test-model",
          },
        },
      }),
      "utf8",
    );

    const first = await runLocalSubagent(
      {
        agentName: "explore",
        prompt: "What is the magic number in secret.txt?",
        workingDir: workspace,
      },
      sessionsDir,
    );

    assert.equal(first.stepsUsed, 2);
    assert.equal(first.toolCalls.length, 1);
    assert.equal(first.toolCalls[0].tool, "read");
    assert.match(first.output, /42/);
    assert.equal(first.usage.totalTokens, 165);

    // Resume the same session
    const second = await runLocalSubagent(
      {
        agentName: "explore",
        prompt: "Double that number.",
        workingDir: workspace,
        sessionId: first.sessionId,
      },
      sessionsDir,
    );

    assert.equal(second.sessionId, first.sessionId);
    assert.match(second.output, /84/);
  } finally {
    if (prevOpenCodeDir === undefined) delete process.env.OPENCODE_CONFIG_DIR;
    else process.env.OPENCODE_CONFIG_DIR = prevOpenCodeDir;
    server.close();
    fs.rmSync(workspace, { recursive: true, force: true });
    fs.rmSync(sessionsDir, { recursive: true, force: true });
  }
});

test("parses opencode.jsonc providers, model aliases, extra body params, and disabled agents", () => {
  const dir = makeTempDir("agy-opencode-cfg-");
  try {
    const jsonc = `{
      // OpenCode JSONC comment
      "model": "custom-vllm/my-model-fast",
      "small_model": "custom-vllm/my-model-fast",
      "providers": {
        "custom-vllm": {
          "name": "Custom vLLM",
          "settings": {
            "baseURL": "http://127.0.0.1:9999/v1",
            "apiKey": "secret-key",
            "timeout": false,
          },
          "models": {
            "my-model-fast": {
              "modelID": "my-real-model-id",
              "limit": { "output": 16384 },
              "capabilities": { "tools": true },
              "body": {
                "temperature": 0.6,
                "chat_template_kwargs": { "enable_thinking": false },
              },
            },
          },
        },
      },
      "agents": {
        "explore": { "disable": true },
        "fast-worker": {
          "description": "Fast local worker",
          "mode": "subagent",
          "steps": 25,
          "model": "custom-vllm/my-model-fast",
        },
      },
    }`;

    assert.doesNotThrow(() => JSON.parse(stripJsonComments(jsonc)));
    fs.writeFileSync(path.join(dir, "opencode.jsonc"), jsonc, "utf8");

    const prevDir = process.env.OPENCODE_CONFIG_DIR;
    process.env.OPENCODE_CONFIG_DIR = dir;
    try {
      const config = loadConfig(dir);
      const resolved = resolveModel("custom-vllm/my-model-fast", config);
      assert.equal(resolved.providerName, "custom-vllm");
      assert.equal(resolved.modelId, "my-real-model-id");
      assert.equal(resolved.baseURL, "http://127.0.0.1:9999/v1");
      assert.equal(resolved.apiKey, "secret-key");
      assert.equal(resolved.maxOutputTokens, 16384);
      assert.equal(resolved.supportsTools, true);
      assert.deepEqual(resolved.extraBody, {
        temperature: 0.6,
        chat_template_kwargs: { enable_thinking: false },
      });

      const agents = discoverAgents(config, dir);
      assert.equal(agents.has("explore"), false);
      const worker = agents.get("fast-worker");
      assert.ok(worker);
      assert.equal(worker.maxSteps, 25);
      assert.equal(worker.model, "custom-vllm/my-model-fast");
    } finally {
      if (prevDir === undefined) delete process.env.OPENCODE_CONFIG_DIR;
      else process.env.OPENCODE_CONFIG_DIR = prevDir;
    }
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("enforces OpenCode compaction and workspace config patch (maxTemperature, contextLimit)", () => {
  const dir = makeTempDir("agy-config-patch-");
  const prevDir = process.env.OPENCODE_CONFIG_DIR;
  process.env.OPENCODE_CONFIG_DIR = dir;
  try {
    const saved = saveConfigPatch(
      {
        maxTemperature: 0.5,
        defaultContextLimit: 16384,
        compaction: { auto: true, keep: { tokens: 2048 }, buffer: 4096 },
      },
      "workspace",
      dir,
    );
    assert.equal(saved.config.maxTemperature, 0.5);
    assert.equal(saved.config.defaultContextLimit, 16384);
    assert.equal(saved.config.compaction.buffer, 4096);

    // Build oversized history to trigger compaction
    const big = "x".repeat(20_000);
    const messages = [
      { role: "system" as const, content: "sys" },
      { role: "user" as const, content: "goal" },
      { role: "assistant" as const, content: big },
      { role: "user" as const, content: big },
      { role: "assistant" as const, content: big },
      { role: "user" as const, content: "latest" },
    ];
    const compacted = compactMessagesIfNeeded(
      messages,
      16384,
      saved.config.compaction,
    );
    assert.ok(compacted.length < messages.length);
    assert.equal(compacted[0].content, "sys");
    assert.equal(compacted[1].content, "goal");
    assert.match(compacted[2].content ?? "", /Context compacted/);
    assert.equal(compacted[compacted.length - 1].content, "latest");
  } finally {
    if (prevDir === undefined) delete process.env.OPENCODE_CONFIG_DIR;
    else process.env.OPENCODE_CONFIG_DIR = prevDir;
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("detects doom loops after repeated identical tool calls and stops early", async () => {
  const workspace = makeTempDir("agy-doom-ws-");
  const sessionsDir = makeTempDir("agy-doom-sess-");
  fs.writeFileSync(path.join(workspace, "a.txt"), "hello\n", "utf8");

  let calls = 0;
  let sawWarning = false;
  const server = http.createServer(async (req, res) => {
    const chunks: Buffer[] = [];
    for await (const chunk of req) chunks.push(Buffer.from(chunk));
    const body = JSON.parse(Buffer.concat(chunks).toString("utf8")) as {
      messages: Array<{ role: string; content: string | null }>;
      tools?: unknown[];
    };

    calls++;
    res.setHeader("Content-Type", "application/json");

    if (
      body.messages.some(
        (m) => m.role === "user" && (m.content ?? "").includes("3 times in a row"),
      )
    ) {
      sawWarning = true;
    }

    // Final summary call has no tools
    if (!body.tools || body.tools.length === 0) {
      res.end(
        JSON.stringify({
          choices: [
            {
              finish_reason: "stop",
              message: {
                role: "assistant",
                content: "Stopped after doom-loop detection.",
              },
            },
          ],
          usage: { prompt_tokens: 20, completion_tokens: 10, total_tokens: 30 },
        }),
      );
      return;
    }

    // Keep calling the exact same tool with identical arguments
    res.end(
      JSON.stringify({
        choices: [
          {
            finish_reason: "tool_calls",
            message: {
              role: "assistant",
              content: null,
              tool_calls: [
                {
                  id: `tc_${calls}`,
                  type: "function",
                  function: {
                    name: "read",
                    arguments: JSON.stringify({ filePath: "a.txt" }),
                  },
                },
              ],
            },
          },
        ],
        usage: { prompt_tokens: 20, completion_tokens: 10, total_tokens: 30 },
      }),
    );
  });

  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const address = server.address();
  assert.ok(address && typeof address === "object");

  const prevDir = process.env.OPENCODE_CONFIG_DIR;
  process.env.OPENCODE_CONFIG_DIR = workspace;

  try {
    fs.writeFileSync(
      path.join(workspace, ".agy-local-agents.json"),
      JSON.stringify({
        defaultProvider: "mock",
        defaultModel: "mock/loop-model",
        providers: {
          mock: {
            baseURL: `http://127.0.0.1:${address.port}/v1`,
            defaultModel: "loop-model",
          },
        },
      }),
      "utf8",
    );

    const res = await runLocalSubagent(
      {
        agentName: "explore",
        prompt: "Read a.txt",
        workingDir: workspace,
        maxStepsOverride: 10,
      },
      sessionsDir,
    );

    assert.equal(res.doomLoopDetected, true);
    assert.equal(sawWarning, true);
    assert.equal(res.stepsUsed, 4); // Stopped at step 4 instead of burning all 10
    assert.match(res.output, /doom-loop/i);
  } finally {
    if (prevDir === undefined) delete process.env.OPENCODE_CONFIG_DIR;
    else process.env.OPENCODE_CONFIG_DIR = prevDir;
    server.close();
    fs.rmSync(workspace, { recursive: true, force: true });
    fs.rmSync(sessionsDir, { recursive: true, force: true });
  }
});

test("supports live task monitoring, mid-flight cancellation, and incremental session saves", async () => {
  const workspace = makeTempDir("agy-cancel-ws-");
  const sessionsDir = makeTempDir("agy-cancel-sess-");
  fs.writeFileSync(path.join(workspace, "b.txt"), "data\n", "utf8");

  let callNum = 0;
  let resolveStep2Started!: () => void;
  const step2Started = new Promise<void>((r) => {
    resolveStep2Started = r;
  });

  const server = http.createServer(async (req, res) => {
    const chunks: Buffer[] = [];
    for await (const chunk of req) chunks.push(Buffer.from(chunk));
    callNum++;
    res.setHeader("Content-Type", "application/json");

    if (callNum === 1) {
      res.end(
        JSON.stringify({
          choices: [
            {
              finish_reason: "tool_calls",
              message: {
                role: "assistant",
                content: null,
                tool_calls: [
                  {
                    id: "c1",
                    type: "function",
                    function: {
                      name: "read",
                      arguments: JSON.stringify({ filePath: "b.txt" }),
                    },
                  },
                ],
              },
            },
          ],
          usage: { prompt_tokens: 15, completion_tokens: 10, total_tokens: 25 },
        }),
      );
      return;
    }

    // Step 2 hangs intentionally until client cancels
    resolveStep2Started();
    const timer = setTimeout(() => {
      if (!res.writableEnded) res.end("{}");
    }, 30_000);
    req.on("close", () => clearTimeout(timer));
  });

  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const address = server.address();
  assert.ok(address && typeof address === "object");

  const prevDir = process.env.OPENCODE_CONFIG_DIR;
  process.env.OPENCODE_CONFIG_DIR = workspace;

  try {
    fs.writeFileSync(
      path.join(workspace, ".agy-local-agents.json"),
      JSON.stringify({
        defaultProvider: "mock",
        defaultModel: "mock/slow-model",
        providers: {
          mock: {
            baseURL: `http://127.0.0.1:${address.port}/v1`,
            defaultModel: "slow-model",
          },
        },
      }),
      "utf8",
    );

    const runPromise = runLocalSubagent(
      {
        agentName: "explore",
        prompt: "Read b.txt and hang",
        workingDir: workspace,
        maxStepsOverride: 5,
      },
      sessionsDir,
    );

    await step2Started;
    const { active } = listActiveTasks(false);
    assert.equal(active.length, 1);
    assert.equal(active[0].currentStep, 2);
    assert.equal(active[0].toolCallCount, 1);

    // Verify step 1 was already persisted incrementally before step 2 finished
    const midSession = loadSession(active[0].sessionId, sessionsDir);
    assert.ok(midSession);
    assert.equal(midSession.traces.length, 1);

    // Non-forced cancel should be refused while the task is healthy and actively progressing
    const refusedRes = cancelTask(active[0].sessionId);
    assert.equal(refusedRes.refused, true);
    assert.equal(refusedRes.cancelled, false);

    // Forced cancel (human Web UI / explicit abort) cancels immediately
    const cancelRes = cancelTask(active[0].sessionId, { force: true });
    assert.equal(cancelRes.cancelled, true);

    const result = await runPromise;
    assert.equal(result.cancelled, true);
    assert.equal(result.toolCalls.length, 1);
    assert.match(result.output, /cancelled/i);
  } finally {
    if (prevDir === undefined) delete process.env.OPENCODE_CONFIG_DIR;
    else process.env.OPENCODE_CONFIG_DIR = prevDir;
    server.close();
    fs.rmSync(workspace, { recursive: true, force: true });
    fs.rmSync(sessionsDir, { recursive: true, force: true });
  }
});

test("serves Web UI dashboard and REST API endpoints over HTTP", async () => {
  const srv = await startHttpServer("127.0.0.1", 0);
  const addr = srv.address();
  assert.ok(addr && typeof addr === "object");
  const base = `http://127.0.0.1:${addr.port}`;
  try {
    const htmlRes = await fetch(`${base}/`);
    assert.equal(htmlRes.status, 200);
    const html = await htmlRes.text();
    assert.match(html, /agy-local-subagents/);
    assert.match(html, /Live Tasks/);

    const tasksRes = await fetch(`${base}/tasks`);
    assert.equal(tasksRes.status, 200);
    const tasksJson = (await tasksRes.json()) as { active: unknown[]; recent: unknown[] };
    assert.ok(Array.isArray(tasksJson.active));

    const cfgRes = await fetch(`${base}/api/config`);
    assert.equal(cfgRes.status, 200);
    const cfgJson = (await cfgRes.json()) as { providers: Record<string, { apiKey?: string }> };
    for (const p of Object.values(cfgJson.providers)) {
      if (p.apiKey) assert.equal(p.apiKey, "***redacted***");
    }
  } finally {
    srv.close();
  }
});

test("aggregates historical token usage and KV cache hit ratio across sessions", () => {
  const dir = makeTempDir("agy-metrics-");
  try {
    saveSession(
      {
        id: "s-1",
        agentName: "heteroclifford",
        model: "heteroclifford-o1/heteroclifford-27b-o1",
        workingDir: "/tmp",
        createdAt: "2026-12-13T10:00:00Z",
        updatedAt: "2026-12-13T10:01:00Z",
        messages: [],
        traces: [],
        usage: {
          promptTokens: 1000,
          completionTokens: 200,
          totalTokens: 1200,
          cachedTokens: 750,
        },
      },
      dir,
    );
    saveSession(
      {
        id: "s-2",
        agentName: "coder",
        model: "mlx/deepseek",
        workingDir: "/tmp",
        createdAt: "2026-12-13T10:02:00Z",
        updatedAt: "2026-12-13T10:03:00Z",
        messages: [],
        traces: [],
        usage: {
          promptTokens: 1000,
          completionTokens: 300,
          totalTokens: 1300,
          cachedTokens: 250,
          cacheReported: true,
        },
      },
      dir,
    );
    // Session from a backend that does not report cached_tokens should not dilute ratio
    saveSession(
      {
        id: "s-3",
        agentName: "heteroclifford",
        model: "unreported-model",
        workingDir: "/tmp",
        createdAt: "2026-12-13T10:04:00Z",
        updatedAt: "2026-12-13T10:05:00Z",
        messages: [],
        traces: [],
        usage: {
          promptTokens: 10000,
          completionTokens: 100,
          totalTokens: 10100,
          cachedTokens: 0,
          cacheReported: false,
        },
      },
      dir,
    );

    const metrics = getHistoricalMetrics(20, dir);
    assert.equal(metrics.totals.sessions, 3);
    assert.equal(metrics.totals.totalTokens, 12600);
    assert.equal(metrics.totals.cachedTokens, 1000);
    assert.equal(metrics.totals.cacheHitRatio, 0.5); // 1000 / 2000 reported prompt tokens
    assert.equal(metrics.byModel.length, 3);
    assert.equal(metrics.history.length, 3);
    assert.equal(metrics.history[0].cacheHitRatio, 0.75);
    assert.equal(metrics.history[2].cacheHitRatio, null);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("enforces per-model concurrency caps with FIFO queueing and reject mode", async () => {
  const concurrency = {
    perModel: {
      "*DeepSeek*": 2,
      "heteroclifford-o1/heteroclifford-27b-o1": 16,
    },
    queuePolicy: "queue" as const,
  };

  const rel1 = await acquireModelSlot({
    sessionId: "ds-1",
    providerName: "mlx",
    modelKey: "ddalcu/DeepSeek-V4.1",
    modelId: "ddalcu/DeepSeek-V4.1",
    concurrency,
  });
  const rel2 = await acquireModelSlot({
    sessionId: "ds-2",
    providerName: "mlx",
    modelKey: "ddalcu/DeepSeek-V4.1",
    modelId: "ddalcu/DeepSeek-V4.1",
    concurrency,
  });

  let queuedPos = 0;
  let thirdAcquired = false;
  const thirdPromise = acquireModelSlot({
    sessionId: "ds-3",
    providerName: "mlx",
    modelKey: "ddalcu/DeepSeek-V4.1",
    modelId: "ddalcu/DeepSeek-V4.1",
    concurrency,
    onQueued: (pos) => {
      queuedPos = pos;
    },
  }).then((rel) => {
    thirdAcquired = true;
    return rel;
  });

  // Allow microtask to register waiter
  await new Promise((r) => setTimeout(r, 10));
  assert.equal(queuedPos, 1);
  assert.equal(thirdAcquired, false);

  const stats = getModelSlotStats();
  const dsSlot = stats.find((s) => s.key === "mlx/ddalcu/DeepSeek-V4.1");
  assert.ok(dsSlot);
  assert.equal(dsSlot.active, 2);
  assert.equal(dsSlot.limit, 2);
  assert.equal(dsSlot.queued, 1);

  // Reject policy should fail immediately when full
  await assert.rejects(
    () =>
      acquireModelSlot({
        sessionId: "ds-reject",
        providerName: "mlx",
        modelKey: "ddalcu/DeepSeek-V4.1",
        modelId: "ddalcu/DeepSeek-V4.1",
        concurrency: { ...concurrency, queuePolicy: "reject" },
      }),
    /Concurrency limit reached/,
  );

  // Release one slot -> third queued waiter acquires immediately
  rel1();
  const rel3 = await thirdPromise;
  assert.equal(thirdAcquired, true);

  rel2();
  rel3();
  assert.equal(getModelSlotStats().length, 0);
});

test("transparently caches read-only subagent results and invalidates on workspace file changes", async () => {
  const workspace = makeTempDir("agy-cache-ws-");
  const sessionsDir = makeTempDir("agy-cache-sess-");
  const cacheDir = makeTempDir("agy-cache-store-");
  const targetFile = path.join(workspace, "app.ts");
  fs.writeFileSync(targetFile, "export const v = 1;\n", "utf8");

  let llmCalls = 0;
  const server = http.createServer(async (req, res) => {
    for await (const _ of req) {
      // drain
    }
    llmCalls++;
    res.setHeader("Content-Type", "application/json");
    res.end(
      JSON.stringify({
        choices: [
          {
            finish_reason: "stop",
            message: {
              role: "assistant",
              content: `Review result #${llmCalls}`,
            },
          },
        ],
        usage: { prompt_tokens: 400, completion_tokens: 100, total_tokens: 500 },
      }),
    );
  });

  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const addr = server.address();
  assert.ok(addr && typeof addr === "object");

  const prevDir = process.env.OPENCODE_CONFIG_DIR;
  process.env.OPENCODE_CONFIG_DIR = workspace;

  try {
    fs.writeFileSync(
      path.join(workspace, ".agy-local-agents.json"),
      JSON.stringify({
        defaultProvider: "mock",
        defaultModel: "mock/reviewer-model",
        providers: {
          mock: {
            baseURL: `http://127.0.0.1:${addr.port}/v1`,
            defaultModel: "reviewer-model",
          },
        },
      }),
      "utf8",
    );

    // 1st call: miss -> hits LLM
    const first = await runLocalSubagent(
      { agentName: "reviewer", prompt: "Audit app.ts", workingDir: workspace },
      sessionsDir,
      cacheDir,
    );
    assert.equal(first.cached, false);
    assert.equal(llmCalls, 1);

    // 2nd identical call: transparent cache hit -> 0 LLM calls
    const second = await runLocalSubagent(
      { agentName: "reviewer", prompt: "Audit app.ts", workingDir: workspace },
      sessionsDir,
      cacheDir,
    );
    assert.equal(second.cached, true);
    assert.equal(second.output, first.output);
    assert.equal(llmCalls, 1);

    const stats = getCacheStats(true, cacheDir);
    assert.equal(stats.hits, 1);
    assert.equal(stats.misses, 1);
    assert.equal(stats.tokensSaved, 500);

    // Modify workspace file -> fingerprint changes -> cache auto-invalidates
    fs.writeFileSync(targetFile, "export const v = 2; // changed\n", "utf8");
    const third = await runLocalSubagent(
      { agentName: "reviewer", prompt: "Audit app.ts", workingDir: workspace },
      sessionsDir,
      cacheDir,
    );
    assert.equal(third.cached, false);
    assert.equal(llmCalls, 2);
  } finally {
    if (prevDir === undefined) delete process.env.OPENCODE_CONFIG_DIR;
    else process.env.OPENCODE_CONFIG_DIR = prevDir;
    server.close();
    fs.rmSync(workspace, { recursive: true, force: true });
    fs.rmSync(sessionsDir, { recursive: true, force: true });
    fs.rmSync(cacheDir, { recursive: true, force: true });
  }
});

test("extracts <think> tags into reasoning and preserves clean assistant content", () => {
  const res = splitThinkTags(
    "<think>Let me check step 1 and step 2.</think>\nFinal answer: 42.",
  );
  assert.equal(res.inlineReasoning, "Let me check step 1 and step 2.");
  assert.equal(res.content, "Final answer: 42.");
});

test("retries transient socket resets and HTTP 503 responses automatically", async () => {
  const workspace = makeTempDir("agy-retry-ws-");
  const sessionsDir = makeTempDir("agy-retry-sess-");
  let attempts = 0;

  const server = http.createServer(async (req, res) => {
    for await (const _ of req) {
      // drain
    }
    attempts++;
    if (attempts === 1) {
      // Simulate uvicorn abrupt socket close
      req.socket.destroy();
      return;
    }
    if (attempts === 2) {
      res.writeHead(503, { "Content-Type": "text/plain" });
      res.end("Engine busy");
      return;
    }
    res.setHeader("Content-Type", "application/json");
    res.end(
      JSON.stringify({
        choices: [
          {
            finish_reason: "stop",
            message: { role: "assistant", content: "Recovered on attempt 3." },
          },
        ],
        usage: { prompt_tokens: 10, completion_tokens: 5, total_tokens: 15 },
      }),
    );
  });

  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const addr = server.address();
  assert.ok(addr && typeof addr === "object");

  const prevDir = process.env.OPENCODE_CONFIG_DIR;
  process.env.OPENCODE_CONFIG_DIR = workspace;

  try {
    fs.writeFileSync(
      path.join(workspace, ".agy-local-agents.json"),
      JSON.stringify({
        defaultProvider: "mock",
        defaultModel: "mock/flaky",
        providers: {
          mock: {
            baseURL: `http://127.0.0.1:${addr.port}/v1`,
            defaultModel: "flaky",
          },
        },
      }),
      "utf8",
    );

    const res = await runLocalSubagent(
      { agentName: "coder", prompt: "Hi", workingDir: workspace },
      sessionsDir,
    );
    assert.equal(attempts, 3);
    assert.match(res.output, /Recovered on attempt 3/);
  } finally {
    if (prevDir === undefined) delete process.env.OPENCODE_CONFIG_DIR;
    else process.env.OPENCODE_CONFIG_DIR = prevDir;
    server.close();
    fs.rmSync(workspace, { recursive: true, force: true });
    fs.rmSync(sessionsDir, { recursive: true, force: true });
  }
});

test("2-stage compaction prunes old tool outputs first and summarizes middle turns when still over budget", async () => {
  const bigToolOut = "line of output\n".repeat(400); // ~6000 chars
  const recentFiller = "recent context detail ".repeat(500); // ~11k chars (~2750 tok)
  const msgs = [
    { role: "system" as const, content: "sys" },
    { role: "user" as const, content: "goal" },
    { role: "assistant" as const, content: "reading file" },
    { role: "tool" as const, name: "read", tool_call_id: "1", content: bigToolOut },
    { role: "assistant" as const, content: "found bug in auth.ts:42" },
    { role: "user" as const, content: "keep going" },
    { role: "assistant" as const, content: recentFiller },
    { role: "user" as const, content: "checking tests" },
    { role: "assistant" as const, content: "almost done" },
    { role: "user" as const, content: "latest" },
  ];

  // Stage 1 alone should shrink the old tool output outside the protected tail
  const stage1 = pruneOldToolOutputs(msgs, 2048);
  assert.equal(stage1.prunedCount, 1);
  assert.match(stage1.messages[3].content ?? "", /^\[pruned old read output:/);
  assert.equal(stage1.messages[4].content, "found bug in auth.ts:42");

  // Stage 2: when still over budget, summarize is invoked and <compaction_summary> is inserted
  const huge = "important finding ".repeat(2000);
  const oversized = [
    { role: "system" as const, content: "sys" },
    { role: "user" as const, content: "goal" },
    { role: "assistant" as const, content: huge },
    { role: "user" as const, content: huge },
    { role: "assistant" as const, content: "recent assistant" },
    { role: "user" as const, content: "latest" },
  ];
  let summarized = false;
  const compacted = await compactMessagesSmart({
    messages: oversized,
    contextLimit: 10000,
    compaction: { auto: true, keep: { tokens: 2048 }, buffer: 2000 },
    summarize: async () => {
      summarized = true;
      return "Modified auth.ts:42, all tests pass.";
    },
  });
  assert.equal(summarized, true);
  assert.ok(
    compacted.some((m) => (m.content ?? "").includes("<compaction_summary>")),
  );
  assert.ok(
    compacted.some((m) => (m.content ?? "").includes("Modified auth.ts:42")),
  );
});

test("handles concurrent POST /mcp requests and background delegate_task + wait_for_task cleanly", async () => {
  const workspace = makeTempDir("agy-bg-ws-");
  const mockLlm = http.createServer(async (req, res) => {
    for await (const _ of req) {
      // drain
    }
    await new Promise((r) => setTimeout(r, 80));
    res.setHeader("Content-Type", "application/json");
    res.end(
      JSON.stringify({
        choices: [
          {
            finish_reason: "stop",
            message: { role: "assistant", content: "Background task done!" },
          },
        ],
        usage: { prompt_tokens: 20, completion_tokens: 10, total_tokens: 30 },
      }),
    );
  });

  await new Promise<void>((resolve) => mockLlm.listen(0, "127.0.0.1", resolve));
  const llmAddr = mockLlm.address();
  assert.ok(llmAddr && typeof llmAddr === "object");

  const mcpSrv = await startHttpServer("127.0.0.1", 0);
  const mcpAddr = mcpSrv.address();
  assert.ok(mcpAddr && typeof mcpAddr === "object");
  const mcpUrl = `http://127.0.0.1:${mcpAddr.port}/mcp`;

  const prevDir = process.env.OPENCODE_CONFIG_DIR;
  process.env.OPENCODE_CONFIG_DIR = workspace;

  const callMcp = async (id: number, name: string, args: Record<string, unknown>) => {
    const res = await fetch(mcpUrl, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Accept: "application/json, text/event-stream",
      },
      body: JSON.stringify({
        jsonrpc: "2.0",
        id,
        method: "tools/call",
        params: { name, arguments: args },
      }),
    });
    assert.equal(res.status, 200);
    const text = await res.text();
    const dataLine = text
      .split(/\r?\n/)
      .find((l) => l.startsWith("data: "));
    assert.ok(dataLine, `Expected SSE data line in: ${text}`);
    const parsed = JSON.parse(dataLine.slice(6)) as {
      result?: { content?: Array<{ text?: string }> };
    };
    return parsed.result?.content?.[0]?.text ?? "";
  };

  try {
    fs.writeFileSync(
      path.join(workspace, ".agy-local-agents.json"),
      JSON.stringify({
        defaultProvider: "mock",
        defaultModel: "mock/bg-model",
        providers: {
          mock: {
            baseURL: `http://127.0.0.1:${llmAddr.port}/v1`,
            defaultModel: "bg-model",
          },
        },
      }),
      "utf8",
    );

    // 1) Fire 4 concurrent POST /mcp requests simultaneously
    const concurrent = await Promise.all([
      callMcp(1, "list_local_agents", { workingDir: workspace }),
      callMcp(2, "list_local_agents", { workingDir: workspace }),
      callMcp(3, "delegate_task", {
        agent: "coder",
        prompt: "Task A",
        workingDir: workspace,
        background: true,
      }),
      callMcp(4, "delegate_task", {
        agent: "coder",
        prompt: "Task B",
        workingDir: workspace,
        background: true,
      }),
    ]);

    const startedA = JSON.parse(concurrent[2]) as { status: string; sessionId: string };
    const startedB = JSON.parse(concurrent[3]) as { status: string; sessionId: string };
    assert.equal(startedA.status, "started");
    assert.equal(startedB.status, "started");

    // 2) Wait for both background tasks via wait_for_task
    const waitedRaw = await callMcp(5, "wait_for_task", {
      sessionIds: [startedA.sessionId, startedB.sessionId],
      timeoutSeconds: 10,
    });
    const waited = JSON.parse(waitedRaw) as Array<{
      sessionId: string;
      done: boolean;
      formatted?: string;
    }>;
    assert.equal(waited.length, 2);
    assert.equal(waited[0].done, true);
    assert.equal(waited[1].done, true);
    assert.match(waited[0].formatted ?? "", /Background task done!/);
  } finally {
    if (prevDir === undefined) delete process.env.OPENCODE_CONFIG_DIR;
    else process.env.OPENCODE_CONFIG_DIR = prevDir;
    mcpSrv.close();
    mockLlm.close();
    fs.rmSync(workspace, { recursive: true, force: true });
  }
});

test("auto-detaches synchronous delegate_task into background when syncTimeoutSeconds is exceeded", async () => {
  const workspace = makeTempDir("agy-autodetach-ws-");
  const mockLlm = http.createServer(async (req, res) => {
    for await (const _ of req) {
      // drain
    }
    await new Promise((r) => setTimeout(r, 1500));
    res.setHeader("Content-Type", "application/json");
    res.end(
      JSON.stringify({
        choices: [
          {
            finish_reason: "stop",
            message: { role: "assistant", content: "Finished after auto-detach!" },
          },
        ],
        usage: { prompt_tokens: 20, completion_tokens: 10, total_tokens: 30 },
      }),
    );
  });

  await new Promise<void>((resolve) => mockLlm.listen(0, "127.0.0.1", resolve));
  const llmAddr = mockLlm.address();
  assert.ok(llmAddr && typeof llmAddr === "object");

  const mcpSrv = await startHttpServer("127.0.0.1", 0);
  const mcpAddr = mcpSrv.address();
  assert.ok(mcpAddr && typeof mcpAddr === "object");
  const mcpUrl = `http://127.0.0.1:${mcpAddr.port}/mcp`;

  const prevDir = process.env.OPENCODE_CONFIG_DIR;
  process.env.OPENCODE_CONFIG_DIR = workspace;

  const callMcp = async (id: number, name: string, args: Record<string, unknown>) => {
    const res = await fetch(mcpUrl, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Accept: "application/json, text/event-stream",
      },
      body: JSON.stringify({
        jsonrpc: "2.0",
        id,
        method: "tools/call",
        params: { name, arguments: args },
      }),
    });
    assert.equal(res.status, 200);
    const text = await res.text();
    const dataLine = text.split(/\r?\n/).find((l) => l.startsWith("data: "));
    assert.ok(dataLine);
    const parsed = JSON.parse(dataLine.slice(6)) as {
      result?: { content?: Array<{ text?: string }> };
    };
    return parsed.result?.content?.[0]?.text ?? "";
  };

  try {
    fs.writeFileSync(
      path.join(workspace, ".agy-local-agents.json"),
      JSON.stringify({
        defaultProvider: "mock",
        defaultModel: "mock/slow",
        syncTimeoutSeconds: 1,
        providers: {
          mock: {
            baseURL: `http://127.0.0.1:${llmAddr.port}/v1`,
            defaultModel: "slow",
          },
        },
      }),
      "utf8",
    );

    // Synchronous call exceeds 1s soft timeout -> auto-detaches cleanly!
    const detachedRaw = await callMcp(1, "delegate_task", {
      agent: "coder",
      prompt: "Slow task",
      workingDir: workspace,
    });
    const detached = JSON.parse(detachedRaw) as {
      status: string;
      sessionId: string;
    };
    assert.equal(detached.status, "running_in_background");
    assert.ok(detached.sessionId);

    // Background run completes and wait_for_task retrieves the full result
    const finalText = await callMcp(2, "wait_for_task", {
      sessionId: detached.sessionId,
      timeoutSeconds: 10,
    });
    assert.match(finalText, /Finished after auto-detach!/);
  } finally {
    if (prevDir === undefined) delete process.env.OPENCODE_CONFIG_DIR;
    else process.env.OPENCODE_CONFIG_DIR = prevDir;
    mcpSrv.close();
    mockLlm.close();
    fs.rmSync(workspace, { recursive: true, force: true });
  }
});

test("edit tool matches LF oldString against CRLF files and preserves CRLF line endings", async () => {
  const dir = makeTempDir("agy-crlf-");
  try {
    const ps1 = path.join(dir, "install.ps1");
    fs.writeFileSync(ps1, "line1\r\nline2\r\nline3\r\n", "utf8");

    const res = await executeWorkspaceTool(
      "edit",
      {
        filePath: "install.ps1",
        oldString: "line1\nline2",
        newString: "line1\nline2_updated",
      },
      dir,
    );
    assert.equal(res.isError, false);
    const updated = fs.readFileSync(ps1, "utf8");
    assert.equal(updated, "line1\r\nline2_updated\r\nline3\r\n");
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("websearch HTML parser, htmlToReadableText, and webfetch SSRF protection work cleanly", async () => {
  const sampleHtml = `
    <html><head><style>body{color:red}</style><script>alert(1)</script></head>
    <body><h1>Hello &amp; World</h1><p>Line &lt;one&gt;</p></body></html>
  `;
  const text = htmlToReadableText(sampleHtml);
  assert.match(text, /Hello & World/);
  assert.match(text, /Line <one>/);
  assert.doesNotMatch(text, /alert\(1\)/);

  const ddgHtml = `
    <div class="result">
      <a class="result__a" href="https://duckduckgo.com/l/?uddg=https%3A%2F%2Fexample.com%2Fdocs">Example Docs</a>
      <a class="result__snippet">Official &amp; fast documentation.</a>
    </div>
  `;
  const hits = parseDuckDuckGoHtml(ddgHtml, 5);
  assert.equal(hits.length, 1);
  assert.equal(hits[0].title, "Example Docs");
  assert.equal(hits[0].url, "https://example.com/docs");
  assert.equal(hits[0].snippet, "Official & fast documentation.");

  // SSRF protection must block localhost / metadata endpoints
  const blocked = await executeWorkspaceTool(
    "webfetch",
    { url: "http://127.0.0.1:3845/health" },
    process.cwd(),
  );
  assert.equal(blocked.isError, true);
  assert.match(blocked.output, /Access denied/);
});

test("parses vLLM Prometheus /metrics prefix_cache_hits_total and kv_cache_usage_perc", () => {
  const prom = `
# HELP vllm:prefix_cache_hits_total Prefix cache hits
# TYPE vllm:prefix_cache_hits_total counter
vllm:prefix_cache_hits_total{engine="0",model_name="heteroclifford-27b-o1"} 8.5e+06
vllm:prefix_cache_queries_total{engine="0",model_name="heteroclifford-27b-o1"} 1.0e+07
vllm:kv_cache_usage_perc{engine="0",model_name="heteroclifford-27b-o1"} 0.235
vllm:num_requests_running{engine="0",model_name="heteroclifford-27b-o1"} 3.0
vllm:num_requests_waiting{engine="0",model_name="heteroclifford-27b-o1"} 1.0
`;
  const parsed = parseVllmPrometheusMetrics(
    "heteroclifford-o1",
    "http://127.0.0.1:8082/metrics",
    prom,
  );
  assert.ok(parsed);
  assert.equal(parsed.modelName, "heteroclifford-27b-o1");
  assert.equal(parsed.prefixCacheHits, 8_500_000);
  assert.equal(parsed.prefixCacheQueries, 10_000_000);
  assert.equal(parsed.prefixCacheHitRatio, 0.85);
  assert.equal(parsed.kvCacheUsagePerc, 0.235);
  assert.equal(parsed.requestsRunning, 3);
  assert.equal(parsed.requestsWaiting, 1);
});

test("supports persistent AGY_TOOL_WORKSPACE for helper scripts/venvs and runs bash with /bin/bash", async () => {
  const workspace = makeTempDir("agy-ws-");
  const toolWs = makeTempDir("agy-tool-ws-");
  const prevToolWs = process.env.AGY_TOOL_WORKSPACE;
  process.env.AGY_TOOL_WORKSPACE = toolWs;

  try {
    // Write a helper script into the tool workspace via the write tool
    const scriptPath = path.join(toolWs, "bin", "hello-tool");
    const wr = await executeWorkspaceTool(
      "write",
      { filePath: scriptPath, content: "#!/usr/bin/env bash\necho \"tool-ok:$1\"\n" },
      workspace,
    );
    assert.equal(wr.isError, false, wr.output);

    // Execute it directly via PATH + verify bash builtin `source` works
    const res = await executeWorkspaceTool(
      "bash",
      {
        command: `chmod +x "$AGY_TOOL_WORKSPACE/bin/hello-tool" && source <(echo 'FOO=bar') && hello-tool "$FOO"`,
      },
      workspace,
    );
    assert.equal(res.isError, false, res.output);
    assert.match(res.output, /tool-ok:bar/);

    // Arbitrary paths outside both workspace and tool workspace must still be denied
    const outside = await executeWorkspaceTool(
      "read",
      { filePath: "/etc/hostname" },
      workspace,
    );
    assert.equal(outside.isError, true);
    assert.match(outside.output, /Access denied/);
  } finally {
    if (prevToolWs === undefined) delete process.env.AGY_TOOL_WORKSPACE;
    else process.env.AGY_TOOL_WORKSPACE = prevToolWs;
  }
});
