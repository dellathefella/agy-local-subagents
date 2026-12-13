---
name: local-subagents
description: Delegate coding, research, and review subtasks to local LLM subagents (OpenCode providers such as mlx, heteroclifford-o1, arcflash-b60, plus Ollama, LM Studio, vLLM, llama.cpp) via the agy-local-subagents MCP server, similar to OpenCode subagents. Use when the user asks to offload work to a local model, run a local subagent, configure local model limits, or conserve cloud quota with local models.
---

# Local Subagents (OpenCode-style Delegation)

When the `local-subagents` MCP server is connected, you can delegate focused subtasks to local models configured in `~/.config/opencode/opencode.jsonc` (or Ollama/LM Studio/vLLM/llama.cpp). Each subagent runs its own isolated multi-step tool-use loop in the workspace with OpenCode-style context compaction.

## Available MCP Tools

1. **`list_local_agents`** — Discover available local subagents (loaded from `opencode.jsonc`, `.opencode/agents/`, `.agents/local-agents/`, and built-ins).
2. **`list_local_models`** — Probe configured local model servers to see which providers are reachable and which models are live.
3. **`delegate_task`** — Delegate a self-contained task to a named local subagent.
   - Pass `workingDir` as the active workspace root.
   - Optionally override `model`, `maxSteps`, `temperature`, `topP`, `maxTokens`, `contextLimit`, or `reasoningEffort`.
   - Pass `sessionId` from a prior result to resume that subagent's conversation with its full context.
4. **`delegate_parallel`** — Fan out up to 64 independent subtasks to local subagents concurrently.
5. **`get_local_config` / `update_local_config`** — Inspect or persist global/workspace config settings (`defaultModel`, `maxTemperature`, `defaultTemperature`, `defaultContextLimit`, `defaultMaxOutputTokens`, `defaultReasoningEffort`, and OpenCode `compaction`).
6. **`list_active_tasks` / `cancel_task`** — Monitor in-flight local subagents (current step, last tool call, elapsed time, tokens, doom-loop status) or cancel a stuck run mid-flight (partial session state is saved incrementally after every step).
7. **`list_local_sessions` / `get_local_session`** — Inspect past subagent sessions and tool-call traces.

## Delegation Best Practices

- **Check models first** if unsure which local inference servers are currently up (`list_local_models`).
- **Keep prompts self-contained**: local subagents start with a fresh context window, so include exact file paths, constraints, and what to return.
- **Match the worker to the task**: use high-concurrency workers (e.g., `heteroclifford-worker` / `general`) for parallel research or batch edits, and read-only `reviewer` for audits.
- **Verify critical edits**: after a local subagent edits files, review the diff or run tests before reporting done.
