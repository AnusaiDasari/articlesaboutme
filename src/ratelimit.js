/**
 * In-memory fixed-window rate limiter. Enough for one server process;
 * returns true while `key` is under `max` hits in the current window.
 */
export function makeRateLimiter({ windowMs, max }) {
  const hits = new Map();

  return function allow(key) {
    const now = Date.now();
    let entry = hits.get(key);
    if (!entry || entry.resetAt <= now) {
      entry = { count: 0, resetAt: now + windowMs };
      hits.set(key, entry);
    }
    entry.count += 1;

    if (hits.size > 10_000) {
      for (const [k, v] of hits) if (v.resetAt <= now) hits.delete(k);
    }
    return entry.count <= max;
  };
}
