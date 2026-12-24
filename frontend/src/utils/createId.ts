let counter = 0;

/** Unique within this page load. crypto.randomUUID is unavailable on plain-HTTP LAN addresses. */
export function createId(prefix: string) {
  counter += 1;
  return `${prefix}-${counter}`;
}
