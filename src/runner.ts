import path from "node:path";
import { loadConfig, resolveModel } from "./config.js";
import { discoverAgents } from "./agents.js";
import { executeWorkspaceTool, getEnabledToolSchemas } from "./tools.js";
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

/**
 * OpenCode-style context compaction: if estimated context exceeds
 * (contextLimit - compaction.buffer), preserves the system prompt, the initial
 * user prompt, and the newest messages fitting within `compaction.keep.tokens`,
 * pruning older middle turns so the local model never overflows.
 */
export function compactMessagesIfNeeded(
  messages: ChatMessage[],
  contextLimit: number | undefined,
  compaction: { auto: boolean; keep: { tokens: number }; buffer: number },
): ChatMessage[] {
  if (!compaction.auto || !contextLimit || contextLimit <= 0) return messages;
  const threshold = Math.max(4096, contextLimit - compaction.buffer);
  const totalEst = messages.reduce((sum, m) => sum + estimateMessageTokens(m), 0);
  if (totalEst <= threshold || messages.length <= 4) return messages;

  const head = messages.slice(0, 2); // system + original user prompt
  const tail: ChatMessage[] = [];
  let keptTokens = 0;
  const keepBudget = Math.max(2048, compaction.keep.tokens);

  for (let i = messages.length - 1; i >= 2; i--) {
    const tokens = estimateMessageTokens(messages[i]);
    if (tail.length > 0 && keptTokens + tokens > keepBudget) break;
    tail.unshift(messages[i]);
    keptTokens += tokens;
  }

  // Ensure we don't start the kept tail with an orphaned "tool" message
  while (tail.length > 0 && tail[0].role === "tool") {
    tail.shift();
  }

  const droppedCount = messages.length - head.length - tail.length;
  if (droppedCount <= 0) return messages;

  return [
    ...head,
    {
      role: "user",
      content: `[Context compacted: ${droppedCount} earlier intermediate messages/tool outputs were pruned to stay within the ${contextLimit}-token context limit. Continue from the remaining recent context.]`,
    },
    ...tail,
  ];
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
    if (options.sharedContext?.trim()) {
      systemParts.push(`Shared Context:\n${options.sharedContext.trim()}`);
    }
    const systemPrompt = systemParts.join("\n\n");

    const now = new Date().toISOString();
    session = {
      id: createSessionId(agent.name),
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
      session.messages = compactMessagesIfNeeded(
        session.messages,
        contextLimit,
        config.compaction,
      );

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

    finishTask(session.id, cancelled ? "cancelled" : "completed");
  } catch (err: unknown) {
    flushSession();
    if (signal.aborted) {
      cancelled = true;
      finishTask(session.id, "cancelled", "Cancelled by user");
      return {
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
        toolCalls: runTraces,
        usage: runUsage,
        durationMs: Date.now() - startedAt,
      };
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

  if (
    cacheEnabled &&
    cacheKey &&
    workspaceFingerprint &&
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
