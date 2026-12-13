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
    }));
}
