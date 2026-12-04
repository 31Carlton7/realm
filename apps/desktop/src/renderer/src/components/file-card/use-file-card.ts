import { useCallback, useEffect, useState, useSyncExternalStore } from "react";
import type { CardState } from "./DeliverableCard";

/* Files opened from a card in this window. The card tints itself while its file is open beside the
   session; main has no event for a pane closing, so a card that opened a file keeps the tint until
   the window reloads. */
const opened = new Set<string>();
const listeners = new Set<() => void>();
let version = 0;
const subscribe = (fn: () => void) => { listeners.add(fn); return () => { listeners.delete(fn); }; };

export function useOpenedFiles(): ReadonlySet<string> {
  useSyncExternalStore(subscribe, () => version);
  return opened;
}

export function noteOpened(path: string): void {
  if (opened.has(path)) return;
  opened.add(path);
  version++;
  for (const fn of listeners) fn();
}

const POLL_MS = 1500;

/**
 * What the disk says about each path: a file (ready), not there (missing), or not there YET while the
 * turn is still working (writing), which is asked again until it lands. Looks through main's
 * `files.stat`, the same lookup the inline file links use.
 */
export function useCardStates(paths: readonly string[], working: boolean): { state: (path: string) => CardState; size: (path: string) => number | undefined } {
  const [found, setFound] = useState<ReadonlyMap<string, number | null>>(new Map());
  const key = paths.join("\n");
  useEffect(() => {
    let live = true;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const ask = async () => {
      const answers = await Promise.all(paths.map(async (p) =>
        [p, (await (window.realm?.files?.stat?.(p) ?? Promise.resolve(null)).catch(() => null))?.size ?? null] as const));
      if (!live) return;
      setFound(new Map(answers));
      if (working && answers.some(([, size]) => size === null)) timer = setTimeout(ask, POLL_MS);
    };
    void ask();
    return () => { live = false; clearTimeout(timer); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, working]);
  const state = useCallback((path: string): CardState => {
    const size = found.get(path);
    // Nothing answered yet: draw it as a file, so a settled turn's cards do not flash "missing".
    return size === undefined || size !== null ? "ready" : working ? "writing" : "missing";
  }, [found, working]);
  const size = useCallback((path: string) => found.get(path) ?? undefined, [found]);
  return { state, size };
}
