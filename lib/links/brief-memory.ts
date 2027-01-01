/** Makes each key's value once per `ms`, in this server only. Holds `max` keys: the oldest goes first. */
export function createBriefMemory<T>(ms: number, max: number, now: () => number = Date.now): (key: string, make: () => T) => T {
  const kept = new Map<string, { value: T; until: number }>();
  return (key, make) => {
    const known = kept.get(key);
    if (known && now() < known.until) return known.value;
    kept.delete(key);
    if (kept.size >= max) kept.delete(kept.keys().next().value!);
    const value = make();
    kept.set(key, { value, until: now() + ms });
    return value;
  };
}
