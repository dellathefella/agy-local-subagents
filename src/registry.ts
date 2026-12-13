import type { DelegateResult, TokenUsage } from "./types.js";

export type TaskStatus = "queued" | "running" | "completed" | "cancelled" | "failed";

export interface ActiveTaskSnapshot {
  sessionId: string;
  agentName: string;
  model: string;
  provider: string;
  workingDir: string;
  status: TaskStatus;
  startedAt: string;
  updatedAt: string;
  elapsedMs: number;
  idleMs: number;
  healthy: boolean;
  currentStep: number;
  maxSteps: number;
  lastAction: string;
  toolCallCount: number;
  usage: TokenUsage;
  lastTokensPerSec: number;
  avgTokensPerSec: number;
  llmDurationMs: number;
  doomLoopDetected: boolean;
  error?: string;
}

interface InternalTaskRecord {
  snapshot: ActiveTaskSnapshot;
  startedAtMs: number;
  lastProgressAtMs: number;
  controller: AbortController;
  waiters: Array<() => void>;
}

interface FinishedTaskRecord {
  snapshot: ActiveTaskSnapshot;
  result?: DelegateResult;
}

const MAX_RECENT_FINISHED = 30;
const activeTasks = new Map<string, InternalTaskRecord>();
const recentFinished: FinishedTaskRecord[] = [];

export function registerTask(params: {
  sessionId: string;
  agentName: string;
  model: string;
  provider: string;
  workingDir: string;
  maxSteps: number;
}): AbortController {
  const controller = new AbortController();
  const nowMs = Date.now();
  const now = new Date(nowMs).toISOString();
  const record: InternalTaskRecord = {
    startedAtMs: nowMs,
    lastProgressAtMs: nowMs,
    controller,
    waiters: [],
    snapshot: {
      sessionId: params.sessionId,
      agentName: params.agentName,
      model: params.model,
      provider: params.provider,
      workingDir: params.workingDir,
      status: "running",
      startedAt: now,
      updatedAt: now,
      elapsedMs: 0,
      idleMs: 0,
      healthy: true,
      currentStep: 0,
      maxSteps: params.maxSteps,
      lastAction: "initializing",
      toolCallCount: 0,
      usage: { promptTokens: 0, completionTokens: 0, totalTokens: 0, cachedTokens: 0 },
      lastTokensPerSec: 0,
      avgTokensPerSec: 0,
      llmDurationMs: 0,
      doomLoopDetected: false,
    },
  };
  activeTasks.set(params.sessionId, record);
  return controller;
}

export function updateTask(
  sessionId: string,
  patch: Partial<
    Pick<
      ActiveTaskSnapshot,
      | "status"
      | "currentStep"
      | "lastAction"
      | "toolCallCount"
      | "usage"
      | "lastTokensPerSec"
      | "avgTokensPerSec"
      | "llmDurationMs"
      | "doomLoopDetected"
    >
  >,
): void {
  const record = activeTasks.get(sessionId);
  if (!record) return;
  if (patch.status !== undefined) record.snapshot.status = patch.status;
  if (patch.currentStep !== undefined) record.snapshot.currentStep = patch.currentStep;
  if (patch.lastAction !== undefined) record.snapshot.lastAction = patch.lastAction;
  if (patch.toolCallCount !== undefined) record.snapshot.toolCallCount = patch.toolCallCount;
  if (patch.usage !== undefined) record.snapshot.usage = { ...patch.usage };
  if (patch.lastTokensPerSec !== undefined) record.snapshot.lastTokensPerSec = patch.lastTokensPerSec;
  if (patch.avgTokensPerSec !== undefined) record.snapshot.avgTokensPerSec = patch.avgTokensPerSec;
  if (patch.llmDurationMs !== undefined) record.snapshot.llmDurationMs = patch.llmDurationMs;
  if (patch.doomLoopDetected !== undefined) {
    record.snapshot.doomLoopDetected = patch.doomLoopDetected;
  }
  const nowMs = Date.now();
  record.lastProgressAtMs = nowMs;
  record.snapshot.updatedAt = new Date(nowMs).toISOString();
  record.snapshot.elapsedMs = nowMs - record.startedAtMs;
  record.snapshot.idleMs = 0;
  record.snapshot.healthy = !record.snapshot.doomLoopDetected;
}

export function finishTask(
  sessionId: string,
  status: Exclude<TaskStatus, "running" | "queued">,
  error?: string,
  result?: DelegateResult,
): void {
  const record = activeTasks.get(sessionId);
  if (!record) return;
  record.snapshot.status = status;
  record.snapshot.updatedAt = new Date().toISOString();
  record.snapshot.elapsedMs = Date.now() - record.startedAtMs;
  if (error) record.snapshot.error = error;
  activeTasks.delete(sessionId);

  recentFinished.unshift({ snapshot: { ...record.snapshot }, result });
  if (recentFinished.length > MAX_RECENT_FINISHED) {
    recentFinished.length = MAX_RECENT_FINISHED;
  }

  for (const wake of record.waiters) wake();
  record.waiters.length = 0;
}

export async function waitForTask(
  sessionId: string,
  timeoutMs = 90_000,
): Promise<{
  found: boolean;
  done: boolean;
  snapshot?: ActiveTaskSnapshot;
  result?: DelegateResult;
}> {
  const doneRec = recentFinished.find((r) => r.snapshot.sessionId === sessionId);
  if (doneRec) {
    return {
      found: true,
      done: true,
      snapshot: doneRec.snapshot,
      result: doneRec.result,
    };
  }

  const activeRec = activeTasks.get(sessionId);
  if (!activeRec) {
    return { found: false, done: false };
  }

  const clampedMs = Math.min(120_000, Math.max(100, timeoutMs));
  await new Promise<void>((resolve) => {
    const timer = setTimeout(() => {
      const idx = activeRec.waiters.indexOf(onDone);
      if (idx >= 0) activeRec.waiters.splice(idx, 1);
      resolve();
    }, clampedMs);
    const onDone = () => {
      clearTimeout(timer);
      resolve();
    };
    activeRec.waiters.push(onDone);
  });

  const finishedNow = recentFinished.find(
    (r) => r.snapshot.sessionId === sessionId,
  );
  if (finishedNow) {
    return {
      found: true,
      done: true,
      snapshot: finishedNow.snapshot,
      result: finishedNow.result,
    };
  }

  const stillActive = activeTasks.get(sessionId);
  if (stillActive) {
    return {
      found: true,
      done: false,
      snapshot: {
        ...stillActive.snapshot,
        elapsedMs: Date.now() - stillActive.startedAtMs,
      },
    };
  }

  return { found: false, done: false };
}

const STALL_THRESHOLD_MS = 600_000; // 10 minutes without any step/tool progress

export function cancelTask(
  sessionId: string,
  options?: { force?: boolean; minIdleMs?: number },
): {
  found: boolean;
  cancelled: boolean;
  refused?: boolean;
  message: string;
} {
  const record = activeTasks.get(sessionId);
  if (!record) {
    return {
      found: false,
      cancelled: false,
      message: `No active task found with sessionId "${sessionId}".`,
    };
  }

  const nowMs = Date.now();
  const idleMs = nowMs - record.lastProgressAtMs;
  const minIdleMs = options?.minIdleMs ?? STALL_THRESHOLD_MS;
  const isHealthyRunning =
    record.snapshot.status === "running" &&
    !record.snapshot.doomLoopDetected &&
    idleMs < minIdleMs;

  if (!options?.force && isHealthyRunning) {
    const idleSec = Math.round(idleMs / 1000);
    const tps =
      record.snapshot.lastTokensPerSec || record.snapshot.avgTokensPerSec || 0;
    return {
      found: true,
      cancelled: false,
      refused: true,
      message: `Refused: task "${sessionId}" (${record.snapshot.agentName}) is healthy and actively making progress (step ${record.snapshot.currentStep}/${record.snapshot.maxSteps}, lastAction: ${record.snapshot.lastAction}, last progress ${idleSec}s ago${tps > 0 ? `, ${tps} tok/s` : ""}). Deep local thinking tasks legitimately take 5–45+ minutes. Do NOT cancel — call wait_for_task(sessionId="${sessionId}", timeoutSeconds=120) instead. Pass force=true only if the user explicitly asked to abort.`,
    };
  }

  record.snapshot.lastAction = "cancelling";
  record.snapshot.updatedAt = new Date(nowMs).toISOString();
  record.controller.abort(new Error(`Task "${sessionId}" cancelled by user`));
  return {
    found: true,
    cancelled: true,
    message: `Cancellation signal sent to task "${sessionId}" (${record.snapshot.agentName} on step ${record.snapshot.currentStep}/${record.snapshot.maxSteps}).`,
  };
}

export function listActiveTasks(includeRecent = true): {
  active: ActiveTaskSnapshot[];
  recent: ActiveTaskSnapshot[];
  aggregateTokensPerSec: number;
} {
  const now = Date.now();
  const active = Array.from(activeTasks.values()).map((r) => {
    const idleMs = now - r.lastProgressAtMs;
    return {
      ...r.snapshot,
      elapsedMs: now - r.startedAtMs,
      idleMs,
      healthy: !r.snapshot.doomLoopDetected && idleMs < STALL_THRESHOLD_MS,
    };
  });
  const aggregateTokensPerSec = Number(
    active
      .filter((t) => t.status === "running")
      .reduce((sum, t) => sum + (t.lastTokensPerSec || t.avgTokensPerSec || 0), 0)
      .toFixed(1),
  );
  return {
    active,
    recent: includeRecent ? recentFinished.map((r) => ({ ...r.snapshot })) : [],
    aggregateTokensPerSec,
  };
}

export function getActiveTaskCount(): number {
  return activeTasks.size;
}
