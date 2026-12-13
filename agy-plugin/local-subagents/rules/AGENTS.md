# Local Subagents Delegation Rules

- You have access to the `local-subagents` MCP server running locally at `http://127.0.0.1:3845/mcp` (Web UI: `http://127.0.0.1:3845/`).
- When the user asks to offload work to local models (such as `heteroclifford`, `heteroclifford-worker`, `qwen38-27b`, `coder`, or `reviewer`) or fan out parallel exploration/coding/review tasks, prefer `delegate_task` or `delegate_parallel`.
- Always pass the active workspace root as `workingDir`.
- Omit `maxSteps` on `delegate_task` / `delegate_parallel` so local thinking models get their full configured step budget (60+ steps).
- When fanning out related parallel tasks with `delegate_parallel`, pass shared background in `sharedContext` to maximize GPU KV prefix cache hits.
- For read-only research/reviews, prefer read-only agents (`reviewer`) so identical queries benefit from the transparent result cache.
- If a local subagent appears stuck, use `list_active_tasks` to inspect its current step and `cancel_task` if needed.
