/**
 * Counts failed attempts per key in a sliding window. In memory, which matches the single
 * backend instance this project runs; several instances would need a shared store.
 */
export function createAttemptLimiter({ maxFailures, windowMs, now = Date.now }) {
  const failures = new Map();

  function recent(key) {
    const cutoff = now() - windowMs;
    const kept = (failures.get(key) ?? []).filter((time) => time > cutoff);
    if (kept.length > 0) failures.set(key, kept);
    else failures.delete(key);
    return kept;
  }

  return {
    isBlocked: (key) => recent(key).length >= maxFailures,
    recordFailure(key) {
      failures.set(key, [...recent(key), now()]);
    },
    reset: (key) => failures.delete(key),
  };
}
