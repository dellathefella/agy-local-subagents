import type { TokenUsage } from "./types.js";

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
  currentStep: number;
  maxSteps: number;
  lastAction: string;
  toolCallCount: number;
  usage: TokenUsage;
  doomLoopDetected: boolean;
  error?: string;
}

interface InternalTaskRecord {
  snapshot: ActiveTaskSnapshot;
  startedAtMs: number;
  controller: AbortController;
}

const MAX_RECENT_FINISHED = 30;
const activeTasks = new Map<string, InternalTaskRecord>();
const recentFinished: ActiveTaskSnapshot[] = [];

export function registerTask(params: {
  sessionId: string;
  agentName: string;
  model: string;
  provider: string;
  workingDir: string;
  maxSteps: number;
}): AbortController {
  const controller = new AbortController();
  const now = new Date().toISOString();
  const record: InternalTaskRecord = {
    startedAtMs: Date.now(),
    controller,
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
      currentStep: 0,
      maxSteps: params.maxSteps,
      lastAction: "initializing",
      toolCallCount: 0,
      usage: { promptTokens: 0, completionTokens: 0, totalTokens: 0, cachedTokens: 0 },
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
      "status" | "currentStep" | "lastAction" | "toolCallCount" | "usage" | "doomLoopDetected"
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
  if (patch.doomLoopDetected !== undefined) {
    record.snapshot.doomLoopDetected = patch.doomLoopDetected;
  }
  record.snapshot.updatedAt = new Date().toISOString();
  record.snapshot.elapsedMs = Date.now() - record.startedAtMs;
}

export function finishTask(
  sessionId: string,
  status: Exclude<TaskStatus, "running" | "queued">,
  error?: string,
): void {
  const record = activeTasks.get(sessionId);
  if (!record) return;
  record.snapshot.status = status;
  record.snapshot.updatedAt = new Date().toISOString();
  record.snapshot.elapsedMs = Date.now() - record.startedAtMs;
  if (error) record.snapshot.error = error;
  activeTasks.delete(sessionId);

  recentFinished.unshift({ ...record.snapshot });
  if (recentFinished.length > MAX_RECENT_FINISHED) {
    recentFinished.length = MAX_RECENT_FINISHED;
  }
}

export function cancelTask(sessionId: string): {
  found: boolean;
  cancelled: boolean;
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
  record.snapshot.lastAction = "cancelling";
  record.snapshot.updatedAt = new Date().toISOString();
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
} {
  const now = Date.now();
  const active = Array.from(activeTasks.values()).map((r) => ({
    ...r.snapshot,
    elapsedMs: now - r.startedAtMs,
  }));
  return {
    active,
    recent: includeRecent ? [...recentFinished] : [],
  };
}

export function getActiveTaskCount(): number {
  return activeTasks.size;
}
