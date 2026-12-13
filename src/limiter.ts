import type { ConcurrencyConfig } from "./types.js";

export interface ModelSlotStats {
  key: string;
  active: number;
  limit: number | null;
  queued: number;
  available: number | null;
}

interface Waiter {
  sessionId: string;
  resolve: () => void;
  reject: (err: Error) => void;
  signal?: AbortSignal;
  onAbort?: () => void;
}

interface Bucket {
  active: number;
  limit: number;
  queue: Waiter[];
}

const buckets = new Map<string, Bucket>();

function matchesPattern(value: string, pattern: string): boolean {
  if (pattern === value) return true;
  if (!pattern.includes("*")) return false;
  const escaped = pattern
    .replace(/[.+^${}()|[\]\\]/g, "\\$&")
    .replace(/\*/g, ".*");
  return new RegExp(`^${escaped}$`, "i").test(value);
}

/**
 * Resolves the effective concurrency limit for a given provider + model.
 * Precedence:
 *   1. Exact match in concurrency.perModel (provider/modelKey or provider/modelId or modelId)
 *   2. Wildcard match in concurrency.perModel (e.g. "*DeepSeek*")
 *   3. Exact match in concurrency.perProvider (providerName)
 *   4. concurrency.defaultPerModel (if > 0)
 *   5. undefined (unlimited)
 */
export function resolveConcurrencyLimit(
  providerName: string,
  modelKey: string,
  modelId: string,
  concurrency?: ConcurrencyConfig,
): { bucketKey: string; limit: number | undefined } {
  const canonicalKey = `${providerName}/${modelId}`;
  const aliasKey = `${providerName}/${modelKey}`;

  if (!concurrency) {
    return { bucketKey: canonicalKey, limit: undefined };
  }

  const perModel = concurrency.perModel ?? {};
  // 1. Exact matches
  for (const candidate of [aliasKey, canonicalKey, modelKey, modelId]) {
    const val = perModel[candidate];
    if (typeof val === "number" && val > 0) {
      return { bucketKey: canonicalKey, limit: val };
    }
  }

  // 2. Wildcard matches
  for (const [pattern, val] of Object.entries(perModel)) {
    if (typeof val !== "number" || val <= 0) continue;
    if (
      matchesPattern(aliasKey, pattern) ||
      matchesPattern(canonicalKey, pattern) ||
      matchesPattern(modelId, pattern)
    ) {
      return { bucketKey: canonicalKey, limit: val };
    }
  }

  // 3. Provider-level limit
  const providerLimit = concurrency.perProvider?.[providerName];
  if (typeof providerLimit === "number" && providerLimit > 0) {
    return { bucketKey: `provider:${providerName}`, limit: providerLimit };
  }

  // 4. Default per-model limit
  if (
    typeof concurrency.defaultPerModel === "number" &&
    concurrency.defaultPerModel > 0
  ) {
    return { bucketKey: canonicalKey, limit: concurrency.defaultPerModel };
  }

  return { bucketKey: canonicalKey, limit: undefined };
}

export async function acquireModelSlot(params: {
  sessionId: string;
  providerName: string;
  modelKey: string;
  modelId: string;
  concurrency?: ConcurrencyConfig;
  signal?: AbortSignal;
  onQueued?: (position: number, limit: number, bucketKey: string) => void;
}): Promise<() => void> {
  const { bucketKey, limit } = resolveConcurrencyLimit(
    params.providerName,
    params.modelKey,
    params.modelId,
    params.concurrency,
  );

  // Unlimited
  if (!limit) {
    return () => {};
  }

  let bucket = buckets.get(bucketKey);
  if (!bucket) {
    bucket = { active: 0, limit, queue: [] };
    buckets.set(bucketKey, bucket);
  } else {
    bucket.limit = limit;
  }

  const release = () => {
    const b = buckets.get(bucketKey);
    if (!b) return;
    b.active = Math.max(0, b.active - 1);

    // Wake the next waiting task if under limit
    while (b.active < b.limit && b.queue.length > 0) {
      const next = b.queue.shift()!;
      if (next.signal && next.onAbort) {
        next.signal.removeEventListener("abort", next.onAbort);
      }
      if (next.signal?.aborted) {
        next.reject(new Error("Task cancelled while queued"));
        continue;
      }
      b.active++;
      next.resolve();
    }

    if (b.active === 0 && b.queue.length === 0) {
      buckets.delete(bucketKey);
    }
  };

  if (bucket.active < bucket.limit) {
    bucket.active++;
    return release;
  }

  const policy = params.concurrency?.queuePolicy ?? "queue";
  if (policy === "reject") {
    throw new Error(
      `Concurrency limit reached for "${bucketKey}" (${bucket.active}/${bucket.limit} active sessions). Try again later or adjust concurrency settings.`,
    );
  }

  if (params.signal?.aborted) {
    throw new Error("Task cancelled while queued");
  }

  await new Promise<void>((resolve, reject) => {
    const waiter: Waiter = {
      sessionId: params.sessionId,
      resolve,
      reject,
      signal: params.signal,
    };

    if (params.signal) {
      waiter.onAbort = () => {
        const idx = bucket!.queue.indexOf(waiter);
        if (idx >= 0) bucket!.queue.splice(idx, 1);
        reject(new Error("Task cancelled while queued"));
      };
      params.signal.addEventListener("abort", waiter.onAbort, { once: true });
    }

    bucket!.queue.push(waiter);
    params.onQueued?.(bucket!.queue.length, bucket!.limit, bucketKey);
  });

  return release;
}

export function getSlotInfoForModel(
  providerName: string,
  modelKey: string,
  modelId: string,
  concurrency?: ConcurrencyConfig,
): ModelSlotStats {
  const { bucketKey, limit } = resolveConcurrencyLimit(
    providerName,
    modelKey,
    modelId,
    concurrency,
  );
  const bucket = buckets.get(bucketKey);
  const active = bucket?.active ?? 0;
  const queued = bucket?.queue.length ?? 0;
  return {
    key: bucketKey,
    active,
    limit: limit ?? null,
    queued,
    available: limit !== undefined ? Math.max(0, limit - active) : null,
  };
}

export function getModelSlotStats(
  concurrency?: ConcurrencyConfig,
): ModelSlotStats[] {
  const map = new Map<string, ModelSlotStats>();

  // Include active/queued runtime buckets first
  for (const [key, b] of buckets.entries()) {
    map.set(key, {
      key,
      active: b.active,
      limit: b.limit,
      queued: b.queue.length,
      available: Math.max(0, b.limit - b.active),
    });
  }

  // Also surface configured per-model / per-provider caps when idle so agents know capacity up front
  if (concurrency?.perModel) {
    for (const [pattern, lim] of Object.entries(concurrency.perModel)) {
      if (typeof lim !== "number" || lim <= 0) continue;
      // Avoid duplicating if a concrete active bucket already matches this pattern
      const alreadyMatched = Array.from(map.keys()).some((k) =>
        matchesPattern(k, pattern),
      );
      if (!alreadyMatched && !map.has(pattern)) {
        map.set(pattern, {
          key: pattern,
          active: 0,
          limit: lim,
          queued: 0,
          available: lim,
        });
      }
    }
  }

  return Array.from(map.values()).sort(
    (a, b) => b.active - a.active || b.queued - a.queued || a.key.localeCompare(b.key),
  );
}
