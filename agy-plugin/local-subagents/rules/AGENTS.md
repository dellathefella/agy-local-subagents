# Local Subagents Delegation Rules

- You have access to the `local-subagents` MCP server running locally at `http://127.0.0.1:3845/mcp` (Web UI: `http://127.0.0.1:3845/`).
- When the user asks to offload work to local models (such as `heteroclifford`, `heteroclifford-worker`, `qwen38-27b`, `coder`, or `reviewer`) or fan out parallel exploration/coding/review tasks, prefer `delegate_task` or `delegate_parallel`.
- Always pass the active workspace root as `workingDir`.
- Omit `maxSteps` on `delegate_task` / `delegate_parallel` so local thinking models get their full configured step budget (60+ steps).
- For multiple concurrent subtasks, prefer a single `delegate_parallel` call rather than firing separate simultaneous `delegate_task` calls.
- For broad or deep subtasks (>12 steps, or when the local server is busy), pass `background: true` on `delegate_task` / `delegate_parallel` and collect results with `wait_for_task` (`timeoutSeconds: 90`) so long runs never hit the 3-minute MCP client timeout.
- Check `slots` (`active`, `limit`, `available`, `queued`) from `list_local_agents` or `list_active_tasks` to load-balance across available hardware slots (e.g., prefer `heteroclifford-worker` when DeepSeek slots are full).
- When fanning out related parallel tasks with `delegate_parallel`, pass shared background in `sharedContext` to maximize GPU KV prefix cache hits.
- For read-only research/reviews, prefer read-only agents (`reviewer`) so identical queries benefit from the transparent result cache.
- When delegating to DeepSeek (`reviewer`, `coder`, `explore`), pass `reasoningEffort: "low"` or `"medium"` (and tight file/line scope) for routine audits or exploration to prevent runaway thinking verbosity; reserve `"high"` for hard debugging or architecture tasks.
- Be patient with local thinking models (`heteroclifford`, `qwen38-27b`, `DeepSeek`): deep tasks legitimately take 5–45+ minutes. NEVER call `cancel_task` while a task is actively advancing (`healthy: true`); keep polling with `wait_for_task(timeoutSeconds: 120)` unless `doomLoopDetected` is true, `idleMs > 600000` (10+ min with zero progress), or the user explicitly asks to abort.
