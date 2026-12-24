const CHECK_TIMEOUT_MS = 2000;

async function runCheck(name, check, log) {
  let timer;
  const timeout = new Promise((_, reject) => {
    timer = setTimeout(() => reject(new Error('Health check timed out')), CHECK_TIMEOUT_MS);
  });
  try {
    await Promise.race([check(), timeout]);
    return [name, 'up'];
  } catch (err) {
    // The cause is logged, never returned: it can contain hostnames or credentials.
    log.warn({ err, check: name }, 'Readiness check failed');
    return [name, 'down'];
  } finally {
    clearTimeout(timer);
  }
}

/** @param {Record<string, () => Promise<unknown>>} checks dependency probes that reject when down */
export function createHealthService(checks) {
  return {
    async readiness(log) {
      const results = Object.fromEntries(
        await Promise.all(Object.entries(checks).map(([name, check]) => runCheck(name, check, log))),
      );
      const ready = Object.values(results).every((state) => state === 'up');
      return { ready, checks: results };
    },
  };
}
