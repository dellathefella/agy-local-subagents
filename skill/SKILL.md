---
name: local-subagents
description: Delegate coding, research, and review subtasks to local LLM subagents (Ollama, LM Studio, vLLM, llama.cpp) via the agy-local-subagents MCP server, similar to OpenCode subagents. Use when the user asks to offload work to a local model, run a local subagent, or conserve cloud quota with local models.
---

# Local Subagents (OpenCode-style Delegation)

When the `local-subagents` MCP server is connected, you can delegate focused subtasks to local models (Ollama, LM Studio, vLLM, llama.cpp) that run their own isolated tool-use loops in the workspace.

## Available MCP Tools

1. **`list_local_agents`** — Discover available local subagents (`explore`, `coder`, `reviewer`, plus any custom agents in `.opencode/agents/` or `.agents/local-agents/`).
2. **`list_local_models`** — Probe configured local model servers to see which providers are running and which models are loaded.
3. **`delegate_task`** — Delegate a self-contained task to a named local subagent.
   - Pass `workingDir` as the active workspace root.
   - Optionally pass `model` (e.g., `ollama/qwen2.5-coder:14b`) to override the agent's default model.
   - Pass `sessionId` from a prior result to continue that subagent's conversation with its full context.
4. **`delegate_parallel`** — Fan out multiple independent subtasks to local subagents concurrently.
5. **`list_local_sessions` / `get_local_session`** — Inspect past subagent sessions and tool-call traces.

## Delegation Best Practices

- **Check models first** if unsure what is loaded locally (`list_local_models`).
- **Keep prompts self-contained**: local subagents start with a fresh context window, so include exact file paths, constraints, and what to return.
- **Pick the right agent**:
  - `explore` for read-only codebase research and summaries.
  - `reviewer` for read-only code/diff audits.
  - `coder` for scoped edits and running tests.
- **Verify critical edits**: after a local `coder` subagent edits files, review the diff or run tests before reporting done.
