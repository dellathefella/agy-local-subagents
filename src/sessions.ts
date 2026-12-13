import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import { SESSIONS_DIR } from "./config.js";
import type { SubagentSession } from "./types.js";

function ensureSessionsDir(dir = SESSIONS_DIR): void {
  fs.mkdirSync(dir, { recursive: true });
}

export function createSessionId(agentName: string): string {
  const short = crypto.randomBytes(4).toString("hex");
  return `${agentName}-${short}`;
}

export function saveSession(session: SubagentSession, dir = SESSIONS_DIR): void {
  ensureSessionsDir(dir);
  const filePath = path.join(dir, `${session.id}.json`);
  fs.writeFileSync(filePath, JSON.stringify(session, null, 2), "utf8");
}

export function loadSession(
  sessionId: string,
  dir = SESSIONS_DIR,
): SubagentSession | null {
  const safeId = path.basename(sessionId);
  const filePath = path.join(dir, `${safeId}.json`);
  if (!fs.existsSync(filePath)) return null;
  try {
    return JSON.parse(fs.readFileSync(filePath, "utf8")) as SubagentSession;
  } catch {
    return null;
  }
}

export function listSessions(
  limit = 20,
  dir = SESSIONS_DIR,
): Array<{
  id: string;
  agentName: string;
  model: string;
  workingDir: string;
  updatedAt: string;
  messageCount: number;
  toolCallCount: number;
  totalTokens: number;
}> {
  if (!fs.existsSync(dir)) return [];
  const files = fs
    .readdirSync(dir)
    .filter((f) => f.endsWith(".json"))
    .map((f) => path.join(dir, f));

  const sessions: SubagentSession[] = [];
  for (const file of files) {
    try {
      sessions.push(JSON.parse(fs.readFileSync(file, "utf8")) as SubagentSession);
    } catch {
      // ignore corrupted session files
    }
  }

  return sessions
    .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))
    .slice(0, limit)
    .map((s) => ({
      id: s.id,
      agentName: s.agentName,
      model: s.model,
      workingDir: s.workingDir,
      updatedAt: s.updatedAt,
      messageCount: s.messages.length,
      toolCallCount: s.traces.length,
      totalTokens: s.usage.totalTokens,
      cachedTokens: s.usage.cachedTokens ?? 0,
      cacheHitRatio:
        s.usage.promptTokens > 0
          ? Number(((s.usage.cachedTokens ?? 0) / s.usage.promptTokens).toFixed(4))
          : 0,
    }));
}

export interface HistoricalMetrics {
  totals: {
    sessions: number;
    promptTokens: number;
    reportedPromptTokens: number;
    completionTokens: number;
    totalTokens: number;
    cachedTokens: number;
    cacheHitRatio: number | null;
    toolCalls: number;
  };
  byModel: Array<{
    model: string;
    sessions: number;
    promptTokens: number;
    reportedPromptTokens: number;
    completionTokens: number;
    totalTokens: number;
    cachedTokens: number;
    cacheHitRatio: number | null;
  }>;
  history: Array<{
    sessionId: string;
    timestamp: string;
    agentName: string;
    model: string;
    promptTokens: number;
    completionTokens: number;
    totalTokens: number;
    cachedTokens: number;
    cacheHitRatio: number | null;
  }>;
}

export function getHistoricalMetrics(
  limit = 60,
  dir = SESSIONS_DIR,
): HistoricalMetrics {
  const empty: HistoricalMetrics = {
    totals: {
      sessions: 0,
      promptTokens: 0,
      reportedPromptTokens: 0,
      completionTokens: 0,
      totalTokens: 0,
      cachedTokens: 0,
      cacheHitRatio: null,
      toolCalls: 0,
    },
    byModel: [],
    history: [],
  };

  if (!fs.existsSync(dir)) return empty;
  const files = fs
    .readdirSync(dir)
    .filter((f) => f.endsWith(".json"))
    .map((f) => path.join(dir, f));

  const sessions: SubagentSession[] = [];
  for (const file of files) {
    try {
      sessions.push(JSON.parse(fs.readFileSync(file, "utf8")) as SubagentSession);
    } catch {
      // ignore corrupted session files
    }
  }

  sessions.sort((a, b) => a.updatedAt.localeCompare(b.updatedAt));

  const modelMap = new Map<
    string,
    {
      model: string;
      sessions: number;
      promptTokens: number;
      reportedPromptTokens: number;
      completionTokens: number;
      totalTokens: number;
      cachedTokens: number;
    }
  >();

  let totalPrompt = 0;
  let totalReportedPrompt = 0;
  let totalCompletion = 0;
  let totalTokens = 0;
  let totalCached = 0;
  let totalToolCalls = 0;

  for (const s of sessions) {
    const prompt = s.usage?.promptTokens ?? 0;
    const completion = s.usage?.completionTokens ?? 0;
    const total = s.usage?.totalTokens ?? prompt + completion;
    const cached = s.usage?.cachedTokens ?? 0;
    const reported = Boolean(s.usage?.cacheReported) || cached > 0;

    totalPrompt += prompt;
    if (reported) totalReportedPrompt += prompt;
    totalCompletion += completion;
    totalTokens += total;
    totalCached += cached;
    totalToolCalls += s.traces?.length ?? 0;

    const existing = modelMap.get(s.model) ?? {
      model: s.model,
      sessions: 0,
      promptTokens: 0,
      reportedPromptTokens: 0,
      completionTokens: 0,
      totalTokens: 0,
      cachedTokens: 0,
    };
    existing.sessions += 1;
    existing.promptTokens += prompt;
    if (reported) existing.reportedPromptTokens += prompt;
    existing.completionTokens += completion;
    existing.totalTokens += total;
    existing.cachedTokens += cached;
    modelMap.set(s.model, existing);
  }

  const byModel = Array.from(modelMap.values())
    .sort((a, b) => b.totalTokens - a.totalTokens)
    .map((m) => ({
      ...m,
      cacheHitRatio:
        m.reportedPromptTokens > 0
          ? Number((m.cachedTokens / m.reportedPromptTokens).toFixed(4))
          : null,
    }));

  const history = sessions.slice(-limit).map((s) => {
    const prompt = s.usage?.promptTokens ?? 0;
    const completion = s.usage?.completionTokens ?? 0;
    const total = s.usage?.totalTokens ?? prompt + completion;
    const cached = s.usage?.cachedTokens ?? 0;
    const reported = Boolean(s.usage?.cacheReported) || cached > 0;
    return {
      sessionId: s.id,
      timestamp: s.updatedAt,
      agentName: s.agentName,
      model: s.model,
      promptTokens: prompt,
      completionTokens: completion,
      totalTokens: total,
      cachedTokens: cached,
      cacheHitRatio:
        reported && prompt > 0 ? Number((cached / prompt).toFixed(4)) : null,
    };
  });

  return {
    totals: {
      sessions: sessions.length,
      promptTokens: totalPrompt,
      reportedPromptTokens: totalReportedPrompt,
      completionTokens: totalCompletion,
      totalTokens,
      cachedTokens: totalCached,
      cacheHitRatio:
        totalReportedPrompt > 0
          ? Number((totalCached / totalReportedPrompt).toFixed(4))
          : null,
      toolCalls: totalToolCalls,
    },
    byModel,
    history,
  };
}
