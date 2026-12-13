import path from "node:path";
import { loadConfig, resolveModel } from "./config.js";
import { discoverAgents } from "./agents.js";
import { executeWorkspaceTool, getEnabledToolSchemas } from "./tools.js";
import { callLocalChatCompletion } from "./llm.js";
import { createSessionId, loadSession, saveSession } from "./sessions.js";
import type {
  ChatMessage,
  DelegateOptions,
  DelegateResult,
  SubagentSession,
  TokenUsage,
  ToolCallTrace,
  ToolName,
} from "./types.js";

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

export async function runLocalSubagent(
  options: DelegateOptions,
  sessionsDir?: string,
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
  const maxSteps = Math.max(
    1,
    options.maxStepsOverride ?? agent.maxSteps ?? config.defaultMaxSteps,
  );
  const timeoutMs =
    options.timeoutMs ?? resolvedModel.timeoutMs ?? config.defaultTimeoutMs;
  const temperature = options.temperatureOverride ?? agent.temperature;
  const enabledTools = resolvedModel.supportsTools
    ? getEnabledToolSchemas(agent.tools)
    : [];

  let session: SubagentSession;
  if (options.sessionId) {
    const existing = loadSession(options.sessionId, sessionsDir);
    if (!existing) {
      throw new Error(`Session "${options.sessionId}" not found.`);
    }
    session = existing;
    session.messages.push({ role: "user", content: options.prompt });
  } else {
    const systemPrompt = [
      agent.systemPrompt,
      `\nWorkspace directory: ${workingDir}`,
    ].join("\n");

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
      usage: { promptTokens: 0, completionTokens: 0, totalTokens: 0 },
    };
  }

  const runTraces: ToolCallTrace[] = [];
  const runUsage: TokenUsage = {
    promptTokens: 0,
    completionTokens: 0,
    totalTokens: 0,
  };

  let finalOutput = "";
  let stepsUsed = 0;
  let hitMaxSteps = false;

  for (let step = 1; step <= maxSteps; step++) {
    stepsUsed = step;

    const completion = await callLocalChatCompletion({
      model: resolvedModel,
      messages: session.messages,
      tools: enabledTools,
      temperature,
      maxTokens: agent.maxTokens,
      timeoutMs,
    });

    runUsage.promptTokens += completion.usage.promptTokens;
    runUsage.completionTokens += completion.usage.completionTokens;
    runUsage.totalTokens += completion.usage.totalTokens;

    const assistantMessage: ChatMessage = {
      role: "assistant",
      content: completion.message.content,
      ...(completion.message.tool_calls?.length
        ? { tool_calls: completion.message.tool_calls }
        : {}),
    };
    session.messages.push(assistantMessage);

    const toolCalls = completion.message.tool_calls;
    if (!toolCalls || toolCalls.length === 0) {
      finalOutput = completion.message.content?.trim() || "(no response)";
      break;
    }

    // Execute requested tool calls
    for (const tc of toolCalls) {
      const toolName = tc.function.name as ToolName;
      const toolArgs = parseToolArgs(tc.function.arguments);
      const t0 = Date.now();

      let result: { output: string; isError: boolean };
      if (!agent.tools[toolName]) {
        result = {
          output: `Tool "${toolName}" is not permitted for agent "${agent.name}".`,
          isError: true,
        };
      } else {
        result = await executeWorkspaceTool(toolName, toolArgs, workingDir);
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

    if (step === maxSteps) {
      hitMaxSteps = true;
      // Request one final summary without tools so the parent agent gets a clean answer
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
        maxTokens: agent.maxTokens,
        timeoutMs,
      });
      runUsage.promptTokens += summary.usage.promptTokens;
      runUsage.completionTokens += summary.usage.completionTokens;
      runUsage.totalTokens += summary.usage.totalTokens;
      finalOutput = summary.message.content?.trim() || "(max steps reached)";
      session.messages.push({ role: "assistant", content: finalOutput });
    }
  }

  session.usage.promptTokens += runUsage.promptTokens;
  session.usage.completionTokens += runUsage.completionTokens;
  session.usage.totalTokens += runUsage.totalTokens;
  session.updatedAt = new Date().toISOString();
  saveSession(session, sessionsDir);

  return {
    sessionId: session.id,
    agentName: agent.name,
    model: resolvedModel.modelId,
    provider: resolvedModel.providerName,
    workingDir,
    output: finalOutput,
    stepsUsed,
    hitMaxSteps,
    toolCalls: runTraces,
    usage: runUsage,
    durationMs: Date.now() - startedAt,
  };
}
