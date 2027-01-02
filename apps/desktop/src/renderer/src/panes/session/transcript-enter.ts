/** Keep the mark through streaming updates, but retire it when a row leaves the
 *  window. A returning key is still seen, so a fresh DOM node gets no entrance. */
export type EnterTracker = { observe: (keys: readonly string[], quiet?: readonly string[]) => ReadonlySet<string> };

export function createEnterTracker(): EnterTracker {
  const seen = new Set<string>();
  let entering = new Set<string>();
  let seeded = false;
  return {
    /** `quiet` are keys that are new to this tracker without being new to the reader — history a
     *  long transcript has just drawn further back (Transcript's window). They are seen, not entered. */
    observe(keys, quiet = []) {
      const next = new Set<string>();
      for (const k of quiet) seen.add(k);
      for (const k of keys) {
        if (entering.has(k) || (seeded && !seen.has(k))) next.add(k);
        seen.add(k);
      }
      seeded = true;
      entering = next;
      return entering;
    },
  };
}
