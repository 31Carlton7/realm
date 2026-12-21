import { useCallback, useEffect, useState, useSyncExternalStore } from "react";
import { prKey, type PrLive, type PrRef } from "@realm/contracts";
import { RpcError } from "../../rpc/client";
import { codeReview } from "./code-review-api";

/**
 * Pull requests the server is keeping live (`codeReview.watch`), as last read: one reading per
 * request, shared by every surface showing it, and replaced as `codeReview.prChanged` lands. The
 * server's watcher is the one clock; nothing here polls.
 */

const readings = new Map<string, PrLive>();
const listeners = new Set<() => void>();
let unlisten: (() => void) | null = null;

function subscribe(fn: () => void): () => void {
  listeners.add(fn);
  unlisten ??= codeReview.onPrChanged((p) => hold(p.key, p.live));
  return () => {
    listeners.delete(fn);
    if (listeners.size === 0) { unlisten?.(); unlisten = null; }
  };
}

function hold(key: string, live: PrLive): void {
  readings.set(key, live);
  for (const fn of listeners) fn();
}

/** Why there is no reading: gh's own code (`GH_MISSING`, `GH_SIGNED_OUT`, `PR_NOT_FOUND`, …) and words. */
export type PrLiveError = { code: string; message: string };

/**
 * A pull request's reading while the calling surface is mounted. `holder` names the surface to the
 * server (`tab:<itemId>`, `changes:<environmentId>`): the request is read at once and kept live until
 * every holder has let go. `retry` asks again after a failure.
 */
export function usePrLive(ref: PrRef | null, holder: string): { live: PrLive | null; error: PrLiveError | null; retry: () => void } {
  const key = ref ? prKey(ref) : null;
  const live = useSyncExternalStore(subscribe, () => (key ? readings.get(key) ?? null : null));
  const [error, setError] = useState<PrLiveError | null>(null);
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    if (!ref || !key) return;
    let gone = false;
    setError(null);
    codeReview.watch(ref, holder).then(
      (reading) => { if (!gone) hold(key, reading); },
      (e: unknown) => { if (!gone) setError({ code: e instanceof RpcError ? e.code : "GH_FAILED", message: e instanceof Error ? e.message : String(e) }); },
    );
    return () => {
      gone = true;
      void codeReview.unwatch(ref, holder).catch(() => {});
    };
    // `ref` is read through `key`: a new object for the same request is the same watch.
  }, [key, holder, attempt]);

  const retry = useCallback(() => setAttempt((n) => n + 1), []);
  return { live, error, retry };
}

/** Every reading, forgotten — what each test starts from. */
export function forgetReadings(): void {
  readings.clear();
  for (const fn of listeners) fn();
}
