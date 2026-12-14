# agy-local-subagents

OpenCode-style local model subagent delegation for **Google Antigravity (`agy`)** via the Model Context Protocol (MCP).

Delegate focused codebase exploration, code review, refactoring, and parallel subtasks from `agy` (or any MCP client) to local OpenAI-compatible LLM servers (**Ollama**, **LM Studio**, **vLLM**, **llama.cpp**, **mlx-serve**, etc.)—each running its own isolated multi-step tool-use loop, 2-stage compaction, hardware concurrency caps, and persistent session.

![agy-local-subagents Web UI Dashboard](docs/screenshots/dashboard-live.png)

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

## Native OpenCode Config Integration

`agy-local-subagents` automatically loads your existing OpenCode configuration in this order:
1. `~/.config/opencode/opencode.jsonc` & `~/.config/opencode/opencode.json` (or `OPENCODE_CONFIG_DIR`)
2. Workspace `opencode.jsonc` / `opencode.json`
3. `~/.config/agy-local-subagents/config.json` and workspace `.agy-local-agents.json`

It inherits OpenCode's `providers` (`baseURL`, `apiKey`, `timeout`, per-model `modelID` aliases, `limit.output`, `capabilities.tools`, and `body` parameters like `chat_template_kwargs`), default `model` / `small_model`, and `agents` (including `steps` and `disable`).

## Running with Podman (WSL / Linux)

Deploy as a persistent Streamable HTTP MCP server in WSL using Podman:

```bash
chmod +x deploy/podman-deploy.sh
./deploy/podman-deploy.sh
```

Or with `podman compose`:

```bash
podman compose up -d --build
```

Then point Antigravity (`~/.gemini/config/mcp_config.json`) at the deployed Streamable HTTP endpoint:

```json
{
  "mcpServers": {
    "local-subagents": {
      "url": "http://127.0.0.1:3845/mcp"
    }
  }
}
```

You can also run it ephemerally over stdio via Podman:

```bash
podman run --rm -i --network=host \
  -v ~/.config/opencode:/root/.config/opencode:ro \
  -v ~/.config/agy-local-subagents:/root/.config/agy-local-subagents:rw \
  -v "$HOME:$HOME:rw" \
  localhost/agy-local-subagents:latest serve
```

## Antigravity Plugin & Live CLI Status Line

Install the bundled `agy` plugin (`plugin.json`, `mcp_config.json`, `rules/AGENTS.md`, `skills/local-subagents/SKILL.md`) and live status-line monitor:

```bash
./deploy/install-agy-plugin.sh
```

Then add the `statusLine` block to `~/.gemini/antigravity-cli/settings.json` (or configure via `/statusline` in `agy`) to display a live, multi-line breakdown of active/queued local subagents directly inside the `agy` CLI:

```json
{
  "statusLine": {
    "type": "command",
    "command": "node ~/.config/agy-local-subagents/statusline.mjs",
    "stack_with_default": true,
    "enabled": true
  }
}
```

## Pre-built Container Image (GHCR) & Docker Compose

Multi-arch (`linux/amd64`, `linux/arm64`) images are automatically published to GitHub Container Registry on every push to `main`:

```bash
docker compose up -d
# or with Podman:
podman compose up -d
```

Or pull & run directly:

```bash
podman pull ghcr.io/dellathefella/agy-local-subagents:latest
```

Run directly with Podman or Docker:

```bash
podman run -d --name agy-local-subagents --network=host --restart=unless-stopped \
  -v "$HOME/.config/opencode:/root/.config/opencode:ro" \
  -v "$HOME/.config/agy-local-subagents:/root/.config/agy-local-subagents:rw" \
  -v "$HOME:$HOME:rw" \
  ghcr.io/dellathefella/agy-local-subagents:latest
```

## License

MIT — see [LICENSE](./LICENSE).
