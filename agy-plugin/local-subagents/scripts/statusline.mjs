#!/usr/bin/env node
/**
 * Antigravity CLI (agy) custom statusLine script for agy-local-subagents.
 * Queries http://127.0.0.1:3845/tasks with a tight timeout and renders a live,
 * ANSI-colored multi-line breakdown of active/queued local subagents right
 * inside the agy TUI.
 *
 * Always exits 0 so agy never disables the statusLine if the container is down.
 */

const BASE_URL = (process.env.AGY_LOCAL_URL || "http://127.0.0.1:3845").replace(/\/+$/, "");
const MAX_LINES = Number(process.env.AGY_LOCAL_STATUS_MAX || 6);

const c = {
  reset: "\x1b[0m",
  dim: "\x1b[2m",
  bold: "\x1b[1m",
  cyan: "\x1b[36m",
  green: "\x1b[32m",
  yellow: "\x1b[33m",
  red: "\x1b[31m",
  magenta: "\x1b[35m",
};

function fmtMs(ms) {
  if (!ms || ms < 1000) return `${ms || 0}ms`;
  const s = Math.round(ms / 1000);
  if (s < 60) return `${s}s`;
  return `${Math.floor(s / 60)}m${s % 60}s`;
}

function fmtTok(n) {
  if (!n) return "0";
  if (n >= 1000) return `${(n / 1000).toFixed(1)}k`;
  return String(n);
}

async function main() {
  // Drain stdin (agy pipes session JSON) without blocking
  if (!process.stdin.isTTY) {
    process.stdin.resume();
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 700);

  let data;
  try {
    const res = await fetch(`${BASE_URL}/tasks?recent=false`, {
      signal: controller.signal,
    });
    if (!res.ok) return;
    data = await res.json();
  } catch {
    // Container offline: show subtle muted indicator
    console.log(`${c.dim}⚡ local-subagents: offline (${BASE_URL})${c.reset}`);
    return;
  } finally {
    clearTimeout(timer);
  }

  const active = data.active || [];
  const slots = data.slots || [];

  if (active.length === 0) {
    console.log(`${c.dim}⚡ local-subagents: idle · UI ${BASE_URL}/${c.reset}`);
    return;
  }

  const queued = active.filter((t) => t.status === "queued").length;
  const running = active.length - queued;

  const slotSummary = slots
    .map((s) => {
      const shortModel = s.key.split("/").pop();
      const color = s.active >= s.limit ? c.yellow : c.cyan;
      return `${color}${shortModel} ${s.active}/${s.limit}${s.queued ? `+${s.queued}q` : ""}${c.reset}`;
    })
    .join(`${c.dim} · ${c.reset}`);

  const aggTps = Number(data.aggregateTokensPerSec || 0);
  const headerParts = [
    `${c.cyan}${c.bold}⚡ local-subagents${c.reset}: ${c.green}${running} running${c.reset}`,
  ];
  if (queued > 0) headerParts.push(`${c.yellow}${queued} queued${c.reset}`);
  if (aggTps > 0) headerParts.push(`${c.cyan}${aggTps.toFixed(1)} tok/s${c.reset}`);
  if (slotSummary) headerParts.push(slotSummary);

  const lines = [headerParts.join(`${c.dim} | ${c.reset}`)];

  const shown = active.slice(0, MAX_LINES);
  shown.forEach((t, idx) => {
    const isLast = idx === shown.length - 1 && active.length <= MAX_LINES;
    const branch = isLast ? "└─" : "├─";
    const statusColor = t.status === "queued" ? c.yellow : t.doomLoopDetected ? c.red : c.green;
    const stepStr = `[${t.currentStep}/${t.maxSteps}]`;
    const action = (t.lastAction || "running").slice(0, 28);
    const tps = t.lastTokensPerSec || t.avgTokensPerSec || 0;
    const tpsPart = tps > 0 ? `${tps.toFixed(1)} tok/s · ` : "";
    const meta = `${tpsPart}${t.toolCallCount}t · ${fmtTok(t.usage?.totalTokens)} tok · ${fmtMs(t.elapsedMs)}`;
    lines.push(
      `  ${c.dim}${branch}${c.reset} ${statusColor}${t.sessionId}${c.reset} ${c.bold}${stepStr}${c.reset} ${c.magenta}${action}${c.reset} ${c.dim}(${meta})${c.reset}`,
    );
  });

  if (active.length > MAX_LINES) {
    lines.push(`  ${c.dim}└─ +${active.length - MAX_LINES} more (see ${BASE_URL}/)${c.reset}`);
  }

  console.log(lines.join("\n"));
}

main().catch(() => {});
