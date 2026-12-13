import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { GLOBAL_CONFIG_DIR } from "./config.js";
import type { DelegateResult } from "./types.js";

export const CACHE_DIR = path.join(GLOBAL_CONFIG_DIR, "cache");
const STATS_FILE = path.join(CACHE_DIR, "_stats.json");
const DEFAULT_TTL_MS = 30 * 60 * 1000; // 30 minutes

export interface CacheEntry {
  key: string;
  createdAt: number;
  expiresAt: number;
  workspaceFingerprint: string;
  result: DelegateResult;
}

export interface ResultCacheStats {
  enabled: boolean;
  hits: number;
  misses: number;
  hitRatio: number;
  tokensSaved: number;
  entries: number;
}

function readStats(dir = CACHE_DIR): {
  hits: number;
  misses: number;
  tokensSaved: number;
} {
  const file = path.join(dir, "_stats.json");
  try {
    if (!fs.existsSync(file)) return { hits: 0, misses: 0, tokensSaved: 0 };
    const raw = JSON.parse(fs.readFileSync(file, "utf8")) as Partial<{
      hits: number;
      misses: number;
      tokensSaved: number;
    }>;
    return {
      hits: raw.hits ?? 0,
      misses: raw.misses ?? 0,
      tokensSaved: raw.tokensSaved ?? 0,
    };
  } catch {
    return { hits: 0, misses: 0, tokensSaved: 0 };
  }
}

function writeStats(
  stats: { hits: number; misses: number; tokensSaved: number },
  dir = CACHE_DIR,
): void {
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(
    path.join(dir, "_stats.json"),
    JSON.stringify(stats, null, 2),
    "utf8",
  );
}

/**
 * Computes a fast fingerprint of the workspace state so cached read-only
 * subagent answers automatically invalidate whenever files change.
 */
export function computeWorkspaceFingerprint(workingDir: string): string {
  try {
    const head = execFileSync("git", ["rev-parse", "HEAD"], {
      cwd: workingDir,
      encoding: "utf8",
      stdio: ["ignore", "pipe", "ignore"],
      timeout: 2000,
    }).trim();
    const status = execFileSync("git", ["status", "--porcelain"], {
      cwd: workingDir,
      encoding: "utf8",
      stdio: ["ignore", "pipe", "ignore"],
      timeout: 2000,
    });
    // Include mtime of dirty/untracked files so edits to already-modified files invalidate cache
    const dirtyLines = status
      .split(/\r?\n/)
      .filter(Boolean)
      .map((line) => {
        const rel = line.slice(3).trim();
        try {
          const st = fs.statSync(path.join(workingDir, rel));
          return `${line}:${st.mtimeMs}:${st.size}`;
        } catch {
          return line;
        }
      });
    return crypto
      .createHash("sha256")
      .update(`git:${head}\n${dirtyLines.join("\n")}`)
      .digest("hex")
      .slice(0, 24);
  } catch {
    // Non-git directory: hash top-level file names + mtime + size
    try {
      const entries = fs
        .readdirSync(workingDir, { withFileTypes: true })
        .sort((a, b) => a.name.localeCompare(b.name))
        .slice(0, 200)
        .map((e) => {
          try {
            const st = fs.statSync(path.join(workingDir, e.name));
            return `${e.name}:${st.mtimeMs}:${st.size}`;
          } catch {
            return e.name;
          }
        });
      return crypto
        .createHash("sha256")
        .update(`fs:${entries.join("\n")}`)
        .digest("hex")
        .slice(0, 24);
    } catch {
      return `unknown-${Date.now()}`;
    }
  }
}

export function buildCacheKey(params: {
  agentName: string;
  providerName: string;
  modelId: string;
  workingDir: string;
  workspaceFingerprint: string;
  prompt: string;
  sharedContext?: string;
  temperature?: number;
  maxSteps: number;
}): string {
  return crypto
    .createHash("sha256")
    .update(
      JSON.stringify({
        a: params.agentName,
        p: params.providerName,
        m: params.modelId,
        w: params.workingDir,
        f: params.workspaceFingerprint,
        q: params.prompt,
        sc: params.sharedContext ?? "",
        t: params.temperature ?? null,
        ms: params.maxSteps,
      }),
    )
    .digest("hex");
}

export function lookupCachedResult(
  key: string,
  dir = CACHE_DIR,
): DelegateResult | null {
  const filePath = path.join(dir, `${key}.json`);
  if (!fs.existsSync(filePath)) return null;
  try {
    const entry = JSON.parse(fs.readFileSync(filePath, "utf8")) as CacheEntry;
    if (Date.now() > entry.expiresAt) {
      fs.rmSync(filePath, { force: true });
      return null;
    }
    const stats = readStats(dir);
    stats.hits += 1;
    stats.tokensSaved += entry.result.usage?.totalTokens ?? 0;
    writeStats(stats, dir);
    return {
      ...entry.result,
      cached: true,
      durationMs: 1,
    };
  } catch {
    return null;
  }
}

export function recordCacheMiss(dir = CACHE_DIR): void {
  const stats = readStats(dir);
  stats.misses += 1;
  writeStats(stats, dir);
}

export function storeCachedResult(
  key: string,
  workspaceFingerprint: string,
  result: DelegateResult,
  ttlMs = DEFAULT_TTL_MS,
  dir = CACHE_DIR,
): void {
  fs.mkdirSync(dir, { recursive: true });
  const now = Date.now();
  const entry: CacheEntry = {
    key,
    createdAt: now,
    expiresAt: now + ttlMs,
    workspaceFingerprint,
    result,
  };
  fs.writeFileSync(
    path.join(dir, `${key}.json`),
    JSON.stringify(entry, null, 2),
    "utf8",
  );
}

export function getCacheStats(
  enabled = true,
  dir = CACHE_DIR,
): ResultCacheStats {
  const stats = readStats(dir);
  let entries = 0;
  if (fs.existsSync(dir)) {
    const now = Date.now();
    for (const f of fs.readdirSync(dir)) {
      if (!f.endsWith(".json") || f === "_stats.json") continue;
      try {
        const parsed = JSON.parse(
          fs.readFileSync(path.join(dir, f), "utf8"),
        ) as CacheEntry;
        if (parsed.expiresAt > now) entries++;
        else fs.rmSync(path.join(dir, f), { force: true });
      } catch {
        // ignore
      }
    }
  }
  const total = stats.hits + stats.misses;
  return {
    enabled,
    hits: stats.hits,
    misses: stats.misses,
    hitRatio: total > 0 ? Number((stats.hits / total).toFixed(4)) : 0,
    tokensSaved: stats.tokensSaved,
    entries,
  };
}

export function clearCache(dir = CACHE_DIR): { clearedEntries: number } {
  let clearedEntries = 0;
  if (fs.existsSync(dir)) {
    for (const f of fs.readdirSync(dir)) {
      if (f.endsWith(".json") && f !== "_stats.json") {
        fs.rmSync(path.join(dir, f), { force: true });
        clearedEntries++;
      }
    }
  }
  writeStats({ hits: 0, misses: 0, tokensSaved: 0 }, dir);
  return { clearedEntries };
}

export { STATS_FILE };
