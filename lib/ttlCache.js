/**
 * Tiny in-process TTL cache for public read-mostly API payloads (serverless warm instances).
 */

const buckets = new Map();

export function getCached(key, ttlMs, loader) {
  const now = Date.now();
  const hit = buckets.get(key);
  if (hit && (now - hit.at) < ttlMs) return hit.value;
  return null;
}

export function setCached(key, value) {
  buckets.set(key, { value, at: Date.now() });
  return value;
}

export async function cachedAsync(key, ttlMs, loader) {
  const existing = getCached(key, ttlMs, loader);
  if (existing != null) return existing;
  const value = await loader();
  return setCached(key, value);
}