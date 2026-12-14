import path from "node:path";
import { loadConfig, resolveModel } from "./config.js";
import { discoverAgents } from "./agents.js";
import { executeWorkspaceTool, getEnabledToolSchemas, getToolWorkspaceDir } from "./tools.js";
import { callLocalChatCompletion } from "./llm.js";
import { createSessionId, loadSession, saveSession } from "./sessions.js";
import { finishTask, registerTask, updateTask } from "./registry.js";
import { acquireModelSlot } from "./limiter.js";
import {
  buildCacheKey,
  computeWorkspaceFingerprint,
  lookupCachedResult,
  recordCacheMiss,
  storeCachedResult,
} from "./cache.js";
import type {
  ChatMessage,
  DelegateOptions,
  DelegateResult,
  SubagentSession,
  TokenUsage,
  ToolCall,
  ToolCallTrace,
  ToolName,
} from "./types.js";

const DOOM_LOOP_WARN_STREAK = 3;
const DOOM_LOOP_STOP_STREAK = 4;

function parseToolArgs(raw: string): Record<string, unknown> {
  if (!raw || !raw.trim()) return {};
  try {
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === "object"
      ? (parsed as Record<string, unknown>)
      : {};
  } catch {
    return {};
  }
}

function toolCallsSignature(toolCalls: ToolCall[]): string {
  return toolCalls
    .map((tc) => `${tc.function.name}:${tc.function.arguments.trim()}`)
    .sort()
    .join("|");
}

function estimateMessageTokens(msg: ChatMessage): number {
  const contentLen = msg.content ? msg.content.length : 0;
  const toolLen = msg.tool_calls ? JSON.stringify(msg.tool_calls).length : 0;
  return Math.ceil((contentLen + toolLen) / 4) + 8;
}

function estimateTotalTokens(messages: ChatMessage[]): number {
  return messages.reduce((sum, m) => sum + estimateMessageTokens(m), 0);
}

/**
 * Stage 1 (zero LLM cost): Shrinks bulky old `tool` outputs outside the
 * protected recent `keep.tokens` tail into compact 1-line stubs while keeping
 * assistant reasoning and recent tool outputs intact.
 */
export function pruneOldToolOutputs(
  messages: ChatMessage[],
  keepTokens: number,
  minCharsToPrune = 600,
): { messages: ChatMessage[]; prunedCount: number } {
  if (messages.length <= 6) return { messages, prunedCount: 0 };

  const keepBudget = Math.max(2048, keepTokens);
  let tailTokens = 0;
  let protectedStart = messages.length - 1;
  for (let i = messages.length - 1; i >= 2; i--) {
    const t = estimateMessageTokens(messages[i]);
    if (messages.length - i > 4 && tailTokens + t > keepBudget) {
      protectedStart = i + 1;
      break;
    }
    tailTokens += t;
    protectedStart = i;
  }

  let prunedCount = 0;
  const next = messages.map((msg, idx) => {
    if (
      idx >= 2 &&
      idx < protectedStart &&
      msg.role === "tool" &&
      msg.content &&
      msg.content.length > minCharsToPrune &&
      !msg.content.startsWith("[pruned old ")
    ) {
      prunedCount++;
      const lines = msg.content.split(/\r?\n/);
      const firstLine = (lines[0] || "").trim().slice(0, 120);
      return {
        ...msg,
        content: `[pruned old ${msg.name || "tool"} output: ${lines.length} lines, ${msg.content.length} chars — ${firstLine}]`,
      };
    }
    return msg;
  });

  return { messages: next, prunedCount };
}

/**
 * Splits messages into [head (system + initial user), middle (to compact), tail (protected recent)].
 */
function splitForCompaction(
  messages: ChatMessage[],
  keepTokens: number,
): { head: ChatMessage[]; middle: ChatMessage[]; tail: ChatMessage[] } {
  const head = messages.slice(0, 2);
  const tail: ChatMessage[] = [];
  let keptTokens = 0;
  const keepBudget = Math.max(2048, keepTokens);

  for (let i = messages.length - 1; i >= 2; i--) {
    const tokens = estimateMessageTokens(messages[i]);
    if (tail.length > 0 && keptTokens + tokens > keepBudget) break;
    tail.unshift(messages[i]);
    keptTokens += tokens;
  }

  // Never start the kept tail with an orphaned "tool" message
  while (tail.length > 0 && tail[0].role === "tool") {
    tail.shift();
  }

  const middleEnd = Math.max(head.length, messages.length - tail.length);
  const middle = messages.slice(head.length, middleEnd);
  return { head, middle, tail };
}

/**
 * Synchronous 2-stage compaction fallback (used directly in unit tests or when
 * LLM summarization is unavailable): runs Stage 1 tool-output pruning first,
 * then falls back to hard-pruning the middle turns if still over budget.
 */
export function compactMessagesIfNeeded(
  messages: ChatMessage[],
  contextLimit: number | undefined,
  compaction: { auto: boolean; keep: { tokens: number }; buffer: number },
  observedTokens?: number,
): ChatMessage[] {
  if (!compaction.auto || !contextLimit || contextLimit <= 0) return messages;
  const threshold = Math.max(4096, contextLimit - compaction.buffer);
  const currentTokens = Math.max(
    estimateTotalTokens(messages),
    observedTokens ?? 0,
  );
  if (currentTokens <= threshold || messages.length <= 4) return messages;

  // Stage 1: prune bulky old tool outputs first (zero LLM cost)
  const { messages: afterStage1, prunedCount } = pruneOldToolOutputs(
    messages,
    compaction.keep.tokens,
  );
  if (prunedCount > 0 && estimateTotalTokens(afterStage1) <= threshold) {
    return afterStage1;
  }

  // Stage 2 fallback: drop middle turns with a compaction marker
  const { head, middle, tail } = splitForCompaction(
    afterStage1,
    compaction.keep.tokens,
  );
  if (middle.length === 0) return afterStage1;

  return [
    ...head,
    {
      role: "user",
      content: `[Context compacted: ${middle.length} earlier intermediate messages/tool outputs were pruned to stay within the ${contextLimit}-token context limit. Continue from the remaining recent context.]`,
    },
    ...tail,
  ];
}

/**
 * Full async 2-stage OpenCode-style compaction:
 *   Stage 1: Prune bulky old tool outputs (0 extra LLM calls).
 *   Stage 2: If still over (contextLimit - buffer), run one focused LLM
 *            summarization call to condense the middle turns into a structured
 *            <compaction_summary> preserving files, findings, and next steps.
 */
export async function compactMessagesSmart(params: {
  messages: ChatMessage[];
  contextLimit: number | undefined;
  compaction: { auto: boolean; keep: { tokens: number }; buffer: number };
  observedTokens?: number;
  summarize: (middleTranscript: string) => Promise<string | null>;
  onStage?: (stage: "stage1-prune" | "stage2-summarize") => void;
}): Promise<ChatMessage[]> {
  const { messages, contextLimit, compaction, observedTokens, summarize, onStage } =
    params;
  if (!compaction.auto || !contextLimit || contextLimit <= 0) return messages;
  const threshold = Math.max(4096, contextLimit - compaction.buffer);
  const currentTokens = Math.max(
    estimateTotalTokens(messages),
    observedTokens ?? 0,
  );
  if (currentTokens <= threshold || messages.length <= 4) return messages;

  // Stage 1: zero-cost old tool output pruning
  const { messages: afterStage1, prunedCount } = pruneOldToolOutputs(
    messages,
    compaction.keep.tokens,
  );
  if (prunedCount > 0) {
    onStage?.("stage1-prune");
    if (estimateTotalTokens(afterStage1) <= threshold) {
      return afterStage1;
    }
  }

  // Stage 2: structured LLM rolling summary of middle turns
  const { head, middle, tail } = splitForCompaction(
    afterStage1,
    compaction.keep.tokens,
  );
  if (middle.length === 0) return afterStage1;

  onStage?.("stage2-summarize");
  const transcript = middle
    .map((m) => {
      const tag = m.name ? `${m.role}(${m.name})` : m.role;
      const body = (m.content || "").slice(0, 2000);
      const tcs = m.tool_calls
        ? ` [called: ${m.tool_calls.map((tc) => tc.function.name).join(", ")}]`
        : "";
      return `[${tag}]${tcs}: ${body}`;
    })
    .join("\n")
    .slice(0, 48_000);

  let summaryText: string | null = null;
  try {
    summaryText = await summarize(transcript);
  } catch {
    summaryText = null;
  }

  const compactionMsg: ChatMessage = {
    role: "user",
    content: summaryText
      ? `<compaction_summary>\n${summaryText.trim()}\n</compaction_summary>\n(${middle.length} earlier messages compacted to stay within the ${contextLimit}-token context limit. Continue from this summary and the recent messages below.)`
      : `[Context compacted: ${middle.length} earlier intermediate messages/tool outputs were pruned to stay within the ${contextLimit}-token context limit. Continue from the remaining recent context.]`,
  };

  return [...head, compactionMsg, ...tail];
}

export async function runLocalSubagent(
  options: DelegateOptions,
  sessionsDir?: string,
  cacheDir?: string,
): Promise<DelegateResult> {
  const startedAt = Date.now();
  const workingDir = path.resolve(options.workingDir || process.cwd());
  const config = loadConfig(workingDir);
  const agents = discoverAgents(config, workingDir);

  const agent = agents.get(options.agentName);
  if (!agent) {
    const available = Array.from(agents.keys()).join(", ");
    throw new Error(
      `Unknown local subagent "${options.agentName}". Available agents: ${available}`,
    );
  }

  const modelSpec = options.modelOverride || agent.model || config.defaultModel;
  const resolvedModel = resolveModel(modelSpec, config);
  const requestedSteps =
    options.maxStepsOverride ?? agent.maxSteps ?? config.defaultMaxSteps;
  const maxSteps = Math.max(1, config.minMaxSteps ?? 0, requestedSteps);
  const timeoutMs =
    options.timeoutMs ?? resolvedModel.timeoutMs ?? config.defaultTimeoutMs;
  const temperature =
    options.temperatureOverride ??
    agent.temperature ??
    config.defaultTemperature;
  const maxTemperature = agent.maxTemperature ?? config.maxTemperature;
  const topP = options.topPOverride ?? agent.topP ?? config.defaultTopP;
  const maxTokens =
    options.maxTokensOverride ??
    agent.maxTokens ??
    resolvedModel.maxOutputTokens;
  const contextLimit =
    options.contextLimitOverride ??
    agent.contextLimit ??
    resolvedModel.contextLimit;
  const reasoningEffort =
    options.reasoningEffortOverride ??
    agent.reasoningEffort ??
    config.defaultReasoningEffort;
  const enabledTools = resolvedModel.supportsTools
    ? getEnabledToolSchemas(agent.tools)
    : [];

  // Transparent read-only result caching: eligible when agent cannot mutate files/run bash
  const isReadOnlyAgent =
    !agent.tools.write && !agent.tools.edit && !agent.tools.bash;
  const cacheEnabled =
    config.cache?.enabled !== false &&
    !options.noCache &&
    !options.sessionId &&
    isReadOnlyAgent;

  let cacheKey: string | undefined;
  let workspaceFingerprint: string | undefined;
  if (cacheEnabled) {
    workspaceFingerprint = computeWorkspaceFingerprint(workingDir);
    cacheKey = buildCacheKey({
      agentName: agent.name,
      providerName: resolvedModel.providerName,
      modelId: resolvedModel.modelId,
      workingDir,
      workspaceFingerprint,
      prompt: options.prompt,
      sharedContext: options.sharedContext,
      temperature,
      maxSteps,
    });
    const cached = lookupCachedResult(cacheKey, cacheDir);
    if (cached) {
      return cached;
    }
    recordCacheMiss(cacheDir);
  }

  let session: SubagentSession;
  if (options.sessionId) {
    const existing = loadSession(options.sessionId, sessionsDir);
    if (!existing) {
      throw new Error(`Session "${options.sessionId}" not found.`);
    }
    session = existing;
    session.messages.push({ role: "user", content: options.prompt });
  } else {
    // Stable, byte-identical system prompt prefix (including optional sharedContext)
    // maximizes GPU KV prefix cache hits across turns and parallel workers.
    const systemParts = [
      agent.systemPrompt,
      `Workspace directory: ${workingDir}`,
    ];
    if (agent.tools.bash || agent.tools.write) {
      const toolWorkspace = getToolWorkspaceDir();
      systemParts.push(
        `Persistent tool workspace: ${toolWorkspace} ($AGY_TOOL_WORKSPACE; $AGY_TOOL_WORKSPACE/bin is on PATH). Put any session-installed CLIs, helper scripts, or Python virtualenvs ($AGY_TOOL_WORKSPACE/venvs/...) here instead of polluting the project repo.`,
      );
    }
    if (options.sharedContext?.trim()) {
      systemParts.push(`Shared Context:\n${options.sharedContext.trim()}`);
    }
    const systemPrompt = systemParts.join("\n\n");

    const now = new Date().toISOString();
    session = {
      id: options.preallocatedSessionId || createSessionId(agent.name),
      agentName: agent.name,
      model: `${resolvedModel.providerName}/${resolvedModel.modelId}`,
      workingDir,
      createdAt: now,
      updatedAt: now,
      messages: [
        { role: "system", content: systemPrompt },
        { role: "user", content: options.prompt },
      ],
      traces: [],
      usage: { promptTokens: 0, completionTokens: 0, totalTokens: 0, cachedTokens: 0 },
      usageHistory: [],
    };
  }
  if (!session.usageHistory) session.usageHistory = [];
  if (session.usage.cachedTokens === undefined) session.usage.cachedTokens = 0;

  // Persist initial session state immediately so it is inspectable even if aborted
  saveSession(session, sessionsDir);

  const controller = registerTask({
    sessionId: session.id,
    agentName: agent.name,
    model: resolvedModel.modelId,
    provider: resolvedModel.providerName,
    workingDir,
    maxSteps,
  });
  const signal = controller.signal;

  const runTraces: ToolCallTrace[] = [];
  const runUsage: TokenUsage = {
    promptTokens: 0,
    completionTokens: 0,
    totalTokens: 0,
    cachedTokens: 0,
  };
  let totalLlmDurationMs = 0;

  const recordUsage = (
    stepNum: number,
    u: TokenUsage,
    llmDurationMs = 0,
    stepTokensPerSec = 0,
  ) => {
    const cached = u.cachedTokens ?? 0;
    const reported = Boolean(u.cacheReported) || cached > 0;
    runUsage.promptTokens += u.promptTokens;
    runUsage.completionTokens += u.completionTokens;
    runUsage.totalTokens += u.totalTokens;
    runUsage.cachedTokens = (runUsage.cachedTokens ?? 0) + cached;
    if (reported) runUsage.cacheReported = true;

    totalLlmDurationMs += llmDurationMs;
    const avgTps =
      totalLlmDurationMs > 0 && runUsage.completionTokens > 0
        ? Number((runUsage.completionTokens / (totalLlmDurationMs / 1000)).toFixed(1))
        : stepTokensPerSec;

    updateTask(session.id, {
      usage: runUsage,
      lastTokensPerSec: stepTokensPerSec,
      avgTokensPerSec: avgTps,
      llmDurationMs: totalLlmDurationMs,
    });

    session.usage.promptTokens += u.promptTokens;
    session.usage.completionTokens += u.completionTokens;
    session.usage.totalTokens += u.totalTokens;
    session.usage.cachedTokens = (session.usage.cachedTokens ?? 0) + cached;
    if (reported) session.usage.cacheReported = true;

    session.usageHistory!.push({
      timestamp: new Date().toISOString(),
      step: stepNum,
      promptTokens: u.promptTokens,
      completionTokens: u.completionTokens,
      totalTokens: u.totalTokens,
      cachedTokens: cached,
      cacheReported: reported,
    });
  };

  let finalOutput = "";
  let stepsUsed = 0;
  let hitMaxSteps = false;
  let doomLoopDetected = false;
  let cancelled = false;
  let lastToolSig = "";
  let repeatedToolStreak = 0;

  const flushSession = () => {
    session.updatedAt = new Date().toISOString();
    saveSession(session, sessionsDir);
  };

  let releaseSlot: (() => void) | undefined;
  let lastObservedPromptTokens = 0;
  let lastObservedMsgCount = 0;

  try {
    releaseSlot = await acquireModelSlot({
      sessionId: session.id,
      providerName: resolvedModel.providerName,
      modelKey: resolvedModel.modelKey,
      modelId: resolvedModel.modelId,
      concurrency: config.concurrency,
      signal,
      onQueued: (pos, limit, bucketKey) => {
        updateTask(session.id, {
          status: "queued",
          lastAction: `queued #${pos} (${bucketKey} ${limit}/${limit} slots full)`,
        });
      },
    });
    updateTask(session.id, { status: "running", lastAction: "slot acquired" });

    for (let step = 1; step <= maxSteps; step++) {
      if (signal.aborted) {
        cancelled = true;
        finalOutput = `[Task cancelled before step ${step}. Partial session saved as ${session.id}.]`;
        break;
      }

      stepsUsed = step;

      // Real token trigger: prior actual promptTokens + estimated delta of newly added messages
      const deltaTokens =
        lastObservedPromptTokens > 0
          ? estimateTotalTokens(session.messages.slice(lastObservedMsgCount))
          : 0;
      const observedTokens =
        lastObservedPromptTokens > 0
          ? lastObservedPromptTokens + deltaTokens
          : undefined;

      session.messages = await compactMessagesSmart({
        messages: session.messages,
        contextLimit,
        compaction: config.compaction,
        observedTokens,
        onStage: (stage) => {
          updateTask(session.id, { lastAction: `compacting:${stage}` });
        },
        summarize: async (transcript) => {
          const sumModel = (() => {
            if (config.smallModel) {
              try {
                return resolveModel(config.smallModel, config);
              } catch {
                return resolvedModel;
              }
            }
            return resolvedModel;
          })();
          const res = await callLocalChatCompletion({
            model: sumModel,
            messages: [
              {
                role: "system",
                content:
                  "You are a precise technical context compactor. Condense the earlier agent trajectory into a concise, structured summary preserving: (1) Objective & constraints, (2) Files read/modified with exact paths & key symbols, (3) Commands run & test results, (4) Key findings & remaining next steps. Be factual and compact.",
              },
              { role: "user", content: transcript },
            ],
            tools: [],
            temperature: 0.2,
            maxTokens: 2048,
            timeoutMs: Math.min(timeoutMs, 90_000),
            signal,
          });
          return res.message.content;
        },
      });

      updateTask(session.id, {
        currentStep: step,
        lastAction: `llm:step ${step}`,
        toolCallCount: runTraces.length,
        usage: runUsage,
      });

      const completion = await callLocalChatCompletion({
        model: resolvedModel,
        messages: session.messages,
        tools: enabledTools,
        temperature,
        maxTemperature,
        topP,
        maxTokens,
        reasoningEffort,
        timeoutMs,
        signal,
      });

      lastObservedPromptTokens = completion.usage.promptTokens;
      lastObservedMsgCount = session.messages.length;

      recordUsage(step, completion.usage, completion.durationMs, completion.tokensPerSec);

      const assistantMessage: ChatMessage = {
        role: "assistant",
        content: completion.message.content,
        ...(completion.message.reasoning
          ? { reasoning: completion.message.reasoning }
          : {}),
        ...(completion.message.tool_calls?.length
          ? { tool_calls: completion.message.tool_calls }
          : {}),
      };
      session.messages.push(assistantMessage);

      const toolCalls = completion.message.tool_calls;
      if (!toolCalls || toolCalls.length === 0) {
        finalOutput = completion.message.content?.trim() || "(no response)";
        flushSession();
        break;
      }

      // Doom-loop detection: check if the model is repeating identical tool calls
      const sig = toolCallsSignature(toolCalls);
      if (sig === lastToolSig) {
        repeatedToolStreak++;
      } else {
        lastToolSig = sig;
        repeatedToolStreak = 1;
      }

      if (repeatedToolStreak >= DOOM_LOOP_STOP_STREAK) {
        doomLoopDetected = true;
        updateTask(session.id, {
          lastAction: "doom-loop:aborting",
          doomLoopDetected: true,
        });
        for (const tc of toolCalls) {
          session.messages.push({
            role: "tool",
            tool_call_id: tc.id,
            name: tc.function.name,
            content:
              "Aborted: identical tool call repeated too many consecutive times (doom-loop protection).",
          });
        }
        session.messages.push({
          role: "user",
          content:
            "Doom-loop detected: you repeated the exact same tool call 4 times in a row. Stop calling tools and concisely summarize what worked, what failed, and what is blocking you.",
        });
        flushSession();

        const summary = await callLocalChatCompletion({
          model: resolvedModel,
          messages: session.messages,
          tools: [],
          temperature,
          maxTemperature,
          topP,
          maxTokens,
          reasoningEffort,
          timeoutMs,
          signal,
        });
        recordUsage(step, summary.usage, summary.durationMs, summary.tokensPerSec);
        finalOutput =
          summary.message.content?.trim() ||
          "(stopped early due to repeated identical tool calls)";
        session.messages.push({ role: "assistant", content: finalOutput });
        flushSession();
        break;
      }

      // Execute requested tool calls
      for (const tc of toolCalls) {
        if (signal.aborted) {
          cancelled = true;
          break;
        }
        const toolName = tc.function.name as ToolName;
        const toolArgs = parseToolArgs(tc.function.arguments);
        const t0 = Date.now();

        updateTask(session.id, {
          lastAction: `tool:${toolName}`,
          toolCallCount: runTraces.length,
          usage: runUsage,
        });

        let result: { output: string; isError: boolean };
        if (!agent.tools[toolName]) {
          result = {
            output: `Tool "${toolName}" is not permitted for agent "${agent.name}".`,
            isError: true,
          };
        } else {
          result = await executeWorkspaceTool(
            toolName,
            toolArgs,
            workingDir,
            signal,
            config.webSearch,
          );
        }

        const trace: ToolCallTrace = {
          step,
          tool: toolName,
          args: toolArgs,
          resultPreview: result.output.slice(0, 300),
          isError: result.isError,
          durationMs: Date.now() - t0,
        };
        runTraces.push(trace);
        session.traces.push(trace);

        session.messages.push({
          role: "tool",
          tool_call_id: tc.id,
          name: toolName,
          content: result.output,
        });
      }

      if (cancelled || signal.aborted) {
        cancelled = true;
        finalOutput = `[Task cancelled during step ${step}. Partial session saved as ${session.id}.]`;
        flushSession();
        break;
      }

      // If we hit the warning streak (3 identical consecutive tool calls), inject a nudge
      if (repeatedToolStreak === DOOM_LOOP_WARN_STREAK) {
        doomLoopDetected = true;
        updateTask(session.id, { doomLoopDetected: true });
        session.messages.push({
          role: "user",
          content:
            "Warning: you have invoked the exact same tool with identical arguments 3 times in a row. Change your approach, inspect different files/args, or summarize your findings and finish.",
        });
      }

      // Incremental session save after every step
      flushSession();

      if (step === maxSteps) {
        hitMaxSteps = true;
        updateTask(session.id, { lastAction: "summarizing:maxSteps" });
        session.messages.push({
          role: "user",
          content:
            "You have reached the maximum step limit. Summarize your findings and current status concisely.",
        });
        const summary = await callLocalChatCompletion({
          model: resolvedModel,
          messages: session.messages,
          tools: [],
          temperature,
          maxTemperature,
          topP,
          maxTokens,
          reasoningEffort,
          timeoutMs,
          signal,
        });
        recordUsage(step, summary.usage, summary.durationMs, summary.tokensPerSec);
        finalOutput = summary.message.content?.trim() || "(max steps reached)";
        session.messages.push({ role: "assistant", content: finalOutput });
        flushSession();
      }
    }
  } catch (err: unknown) {
    flushSession();
    if (signal.aborted) {
      cancelled = true;
      const cancelledResult: DelegateResult = {
        sessionId: session.id,
        agentName: agent.name,
        model: resolvedModel.modelId,
        provider: resolvedModel.providerName,
        workingDir,
        output: `[Task cancelled during step ${stepsUsed}. Partial session saved as ${session.id}.]`,
        stepsUsed,
        hitMaxSteps,
        doomLoopDetected,
        cancelled: true,
        cached: false,
        toolCalls: runTraces,
        usage: runUsage,
        durationMs: Date.now() - startedAt,
      };
      finishTask(session.id, "cancelled", "Cancelled by user", cancelledResult);
      return cancelledResult;
    }
    finishTask(
      session.id,
      "failed",
      err instanceof Error ? err.message : String(err),
    );
    throw err;
  } finally {
    releaseSlot?.();
  }

  const finalResult: DelegateResult = {
    sessionId: session.id,
    agentName: agent.name,
    model: resolvedModel.modelId,
    provider: resolvedModel.providerName,
    workingDir,
    output: finalOutput,
    stepsUsed,
    hitMaxSteps,
    doomLoopDetected,
    cancelled,
    cached: false,
    toolCalls: runTraces,
    usage: runUsage,
    durationMs: Date.now() - startedAt,
  };

  finishTask(
    session.id,
    cancelled ? "cancelled" : "completed",
    undefined,
    finalResult,
  );

  const usedWebTools = runTraces.some(
    (t) => t.tool === "websearch" || t.tool === "webfetch",
  );
  if (
    cacheEnabled &&
    cacheKey &&
    workspaceFingerprint &&
    !usedWebTools &&
    !cancelled &&
    !hitMaxSteps &&
    !doomLoopDetected
  ) {
    storeCachedResult(
      cacheKey,
      workspaceFingerprint,
      finalResult,
      config.cache?.ttlMs,
      cacheDir,
    );
  }

  return finalResult;
}
