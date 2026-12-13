---
name: local-subagents
description: Delegate coding, research, and review subtasks to local LLM subagents (OpenCode providers such as mlx, heteroclifford-o1, arcflash-b60, plus Ollama, LM Studio, vLLM, llama.cpp) via the agy-local-subagents MCP server, similar to OpenCode subagents. Use when the user asks to offload work to a local model, run a local subagent, configure local model limits, or conserve cloud quota with local models.
---

# Local Subagents (OpenCode-style Delegation)

When the `local-subagents` MCP server is connected, you can delegate focused subtasks to local models configured in `~/.config/opencode/opencode.jsonc` (or Ollama/LM Studio/vLLM/llama.cpp). Each subagent runs its own isolated multi-step tool-use loop in the workspace with OpenCode-style context compaction and per-model concurrency caps.

## Available MCP Tools

1. **`list_local_agents`** — Discover available local subagents (loaded from `opencode.jsonc`, `.opencode/agents/`, `.agents/local-agents/`, and built-ins).
2. **`list_local_models`** — Probe configured local model servers to see which providers are reachable and which models are live.
3. **`delegate_task`** — Delegate a self-contained task to a named local subagent.
   - Pass `workingDir` as the active workspace root.
   - Optionally override `model`, `maxSteps` (up to 200), `temperature`, `topP`, `maxTokens`, `contextLimit`, `reasoningEffort`, `sharedContext`, or `noCache`.
   - Pass `sessionId` from a prior result to resume that subagent's conversation with its full context.
4. **`delegate_parallel`** — Fan out up to 64 independent subtasks to local subagents concurrently (pass `sharedContext` to maximize GPU KV prefix cache hits).
5. **`get_local_config` / `update_local_config`** — Inspect or persist global/workspace config settings (`defaultModel`, `maxTemperature`, `defaultTemperature`, `defaultContextLimit`, `defaultMaxOutputTokens`, `defaultReasoningEffort`, `compaction`, `concurrency`).
6. **`list_active_tasks` / `cancel_task`** — Monitor in-flight local subagents (current step, last tool call, elapsed time, tokens, doom-loop status, hardware slot occupancy) or cancel a stuck run mid-flight.
7. **`get_local_metrics`** — Inspect historical token usage, KV cache hit ratio, and transparent MCP result cache savings.
8. **`list_local_sessions` / `get_local_session`** — Inspect past subagent sessions, thinking traces, and tool-call traces.
