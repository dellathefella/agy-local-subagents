# agy-local-subagents

OpenCode-style local model subagent delegation for **Google Antigravity (`agy`)** via the Model Context Protocol (MCP).

Delegate focused codebase exploration, code review, refactoring, and parallel subtasks from `agy` (or any MCP client) to local OpenAI-compatible LLM servers (**Ollama**, **LM Studio**, **vLLM**, **llama.cpp**, etc.)—each running its own isolated multi-step tool-use loop and persistent session.

## Features

- **OpenCode-compatible agent definitions**: Drop Markdown files with YAML frontmatter into `.opencode/agents/*.md`, `.agents/local-agents/*.md`, `~/.config/opencode/agents/*.md`, or `~/.config/agy-local-subagents/agents/*.md`.
- **Built-in starter subagents**:
  - `explore` — read-only (`read`, `grep`, `glob`, `list`)
  - `coder` — read-write (`read`, `write`, `edit`, `glob`, `grep`, `list`, `bash`)
  - `reviewer` — read-only code & diff auditor
- **Multi-provider `provider/model` syntax**: `ollama/qwen2.5-coder:14b`, `lmstudio/gemma-4-26b`, `vllm/...`, `llamacpp/...`, or any custom OpenAI-compatible endpoint.
- **Persistent sessions**: Every delegated task returns a `session_id` that can be passed back into `delegate_task` to resume the subagent's conversation.
- **Parallel fan-out**: Run up to 8 independent local subtasks concurrently with `delegate_parallel`.
- **Workspace-scoped safety**: All file tools enforce workspace root boundaries.

## Quick Start

```bash
npm install
npm run build
```

### Wire into Antigravity (`agy`)

Add to `~/.gemini/config/mcp_config.json`:

```json
{
  "mcpServers": {
    "local-subagents": {
      "command": "node",
      "args": ["/mnt/c/Users/jaked/Desktop/agy-local-subagents/dist/cli.js", "serve"],
      "env": {
        "AGY_LOCAL_MODEL": "ollama/qwen2.5-coder:14b"
      }
    }
  }
}
```

(Optional) Copy `skill/SKILL.md` to `~/.gemini/config/skills/local-subagents/SKILL.md` so `agy` automatically knows when and how to delegate to local subagents.

### Configure Providers & Default Model

Create `~/.config/agy-local-subagents/config.json` (global) or `.agy-local-agents.json` (per-workspace):

```json
{
  "defaultProvider": "ollama",
  "defaultModel": "ollama/qwen2.5-coder:14b",
  "defaultMaxSteps": 15,
  "providers": {
    "ollama": {
      "baseURL": "http://localhost:11434/v1",
      "defaultModel": "qwen2.5-coder:14b"
    },
    "lmstudio": {
      "baseURL": "http://localhost:1234/v1",
      "defaultModel": "local-model"
    }
  }
}
```

> **WSL Tip**: If Ollama or LM Studio runs on Windows and WSL cannot reach `localhost`, set `baseURL` to `http://<windows-host-ip>:11434/v1` (or enable WSL mirrored networking).

### Define a Custom Subagent (OpenCode Style)

Create `.opencode/agents/test-writer.md` (or `.agents/local-agents/test-writer.md`):

```markdown
---
name: test-writer
description: Writes focused unit tests for a given module using a local coding model
mode: subagent
model: ollama/qwen2.5-coder:14b
temperature: 0.2
maxSteps: 12
tools:
  read: true
  grep: true
  glob: true
  list: true
  write: true
  edit: true
  bash: true
---
You are a dedicated unit-test writer. Inspect the target module, write clean tests covering edge cases, and run the test suite via `bash` to verify they pass.
```

### Standalone CLI Usage

```bash
# List discovered agents
node dist/cli.js agents

# Probe reachable local model servers
node dist/cli.js models

# Run a local subagent directly
node dist/cli.js run explore "Summarize the architecture of src/"
```

## Testing

```bash
npm run build && npm test
```
