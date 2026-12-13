#!/usr/bin/env node
import { loadConfig } from "./config.js";
import { discoverAgents } from "./agents.js";
import { probeLocalModels } from "./llm.js";
import { runLocalSubagent } from "./runner.js";
import { startHttpServer, startStdioServer } from "./server.js";

function printHelp(): void {
  console.error(`agy-local-subagents — OpenCode-style local model subagent delegation for Antigravity (agy)

Usage:
  agy-local-subagents serve [--http] [--host 127.0.0.1] [--port 3845]
                                                     Start MCP server (stdio by default, or Streamable HTTP with --http)
  agy-local-subagents agents [--dir <path>]          List discovered local subagents
  agy-local-subagents models [--dir <path>]          Probe configured local model servers
  agy-local-subagents run <agent> "<prompt>" [opts]  Run a local subagent directly from the CLI

Options for 'run':
  --dir <path>       Workspace directory (default: cwd)
  --model <spec>     Override model (e.g. heteroclifford-o1/heteroclifford-27b-o1-fast)
  --session <id>     Resume an existing session
  --max-steps <n>    Override max tool-use steps
`);
}

function getFlag(args: string[], name: string): string | undefined {
  const idx = args.indexOf(name);
  if (idx >= 0 && idx + 1 < args.length) return args[idx + 1];
  return undefined;
}

async function main(): Promise<void> {
  const [, , cmd = "serve", ...rest] = process.argv;

  if (cmd === "serve") {
    const useHttp = rest.includes("--http") || process.env.MCP_TRANSPORT === "http";
    if (useHttp) {
      const host = getFlag(rest, "--host") || process.env.MCP_HOST || "127.0.0.1";
      const port = Number(getFlag(rest, "--port") || process.env.MCP_PORT || 3845);
      await startHttpServer(host, port);
    } else {
      await startStdioServer();
    }
    return;
  }

  if (cmd === "-h" || cmd === "--help" || cmd === "help") {
    printHelp();
    return;
  }

  if (cmd === "agents") {
    const dir = getFlag(rest, "--dir") || process.cwd();
    const config = loadConfig(dir);
    const agents = Array.from(discoverAgents(config, dir).values());
    for (const a of agents) {
      const enabled = Object.entries(a.tools)
        .filter(([, v]) => v)
        .map(([k]) => k)
        .join(", ");
      console.log(
        `${a.name.padEnd(14)} [${a.source}] model=${a.model} tools=[${enabled}]\n  ${a.description}`,
      );
    }
    return;
  }

  if (cmd === "models") {
    const dir = getFlag(rest, "--dir") || process.cwd();
    const config = loadConfig(dir);
    const results = await Promise.all(
      Object.entries(config.providers).map(([name, cfg]) =>
        probeLocalModels(name, cfg.baseURL, cfg.apiKey),
      ),
    );
    for (const r of results) {
      const status = r.reachable
        ? `OK (${r.models.length} models: ${r.models.join(", ") || "none"})`
        : `UNREACHABLE (${r.error})`;
      console.log(`${r.provider.padEnd(10)} ${r.baseURL.padEnd(32)} ${status}`);
    }
    return;
  }

  if (cmd === "run") {
    const agentName = rest[0];
    const prompt = rest[1];
    if (!agentName || !prompt) {
      printHelp();
      process.exit(1);
    }
    const dir = getFlag(rest, "--dir") || process.cwd();
    const model = getFlag(rest, "--model");
    const sessionId = getFlag(rest, "--session");
    const maxStepsRaw = getFlag(rest, "--max-steps");

    const res = await runLocalSubagent({
      agentName,
      prompt,
      workingDir: dir,
      modelOverride: model,
      sessionId,
      maxStepsOverride: maxStepsRaw ? Number(maxStepsRaw) : undefined,
    });

    console.log(res.output);
    console.error(
      `\n[session=${res.sessionId} agent=${res.agentName} model=${res.provider}/${res.model} steps=${res.stepsUsed} tools=${res.toolCalls.length} tokens=${res.usage.totalTokens} duration=${res.durationMs}ms]`,
    );
    return;
  }

  console.error(`Unknown command: ${cmd}`);
  printHelp();
  process.exit(1);
}

main().catch((err) => {
  console.error(err instanceof Error ? err.message : String(err));
  process.exit(1);
});
