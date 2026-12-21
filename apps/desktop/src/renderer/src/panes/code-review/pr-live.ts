import { useCallback, useEffect, useState, useSyncExternalStore } from "react";
import { prKey, type PrLive, type PrRef } from "@realm/contracts";
import { RpcError } from "../../rpc/client";
import { useApp } from "../../state/store";
import { codeReview } from "./code-review-api";

/**
 * Pull requests the server is keeping live (`codeReview.watch`), as last read: one reading per
 * request, shared by every surface showing it, and replaced as `codeReview.prChanged` lands. The
 * server's watcher is the one clock; nothing here polls.
 */

const readings = new Map<string, PrLive>();
const listeners = new Set<() => void>();
let unlisten: (() => void) | null = null;
/** Bumped on every reading, for the surfaces that read more than one request. */
let version = 0;
type Toaster = (input: { tone: "success"; icon: "merged"; text: string }) => unknown;
/** The surfaces in this window showing each request, each by its window's toast: a merge is told
 *  only while one is, and once whatever the number. */
const showing = new Map<string, Toaster[]>();
/** Each mount's own hold: two surfaces of one window under the same holder each let go of theirs. */
let mounts = 0;
/** The server's holder field is 128 characters; the mount's mark is kept whole at the end. */
const HOLDER_MAX = 128;

function subscribe(fn: () => void): () => void {
  listeners.add(fn);
  unlisten ??= codeReview.onPrChanged((p) => hold(p.key, p.live));
  return () => {
    listeners.delete(fn);
    if (listeners.size === 0) { unlisten?.(); unlisten = null; }
  };
}

function hold(key: string, live: PrLive): void {
  const prev = readings.get(key);
  readings.set(key, live);
  version++;
  for (const fn of listeners) fn();
  // The moment it merges, once, for whoever is looking: never for a request first read merged.
  const toast = showing.get(key)?.[0];
  if (prev?.state === "open" && live.state === "merged" && toast) toast({ tone: "success", icon: "merged", text: `#${live.ref.number} merged into ${live.base}` });
}

/** Why there is no reading: gh's own code (`GH_MISSING`, `GH_SIGNED_OUT`, `PR_NOT_FOUND`, …) and words. */
export type PrLiveError = { code: string; message: string };

/**
 * A pull request's reading while the calling surface is mounted. `holder` names the surface to the
 * server (`tab:<itemId>`, `changes:<environmentId>`), marked as this mount's own, so a second surface
 * under the same name, here or in another window, keeps its hold when this one lets go. The request is
 * read at once and kept live until every holder has let go. `retry` asks again after a failure. A
 * reading that turns from open to merged while any surface shows it says so in a toast.
 */
export function usePrLive(ref: PrRef | null, holder: string): { live: PrLive | null; error: PrLiveError | null; retry: () => void } {
  const key = ref ? prKey(ref) : null;
  const live = useSyncExternalStore(subscribe, () => (key ? readings.get(key) ?? null : null));
  const [error, setError] = useState<PrLiveError | null>(null);
  const [attempt, setAttempt] = useState(0);
  const [mount] = useState(() => `~${++mounts}`);
  const mine = holder.slice(0, HOLDER_MAX - mount.length) + mount;

  const toast = useApp((s) => s.toast);

  useEffect(() => {
    if (!key) return;
    const mineToast: Toaster = (input) => toast(input);
    showing.set(key, [...(showing.get(key) ?? []), mineToast]);
    return () => {
      const left = (showing.get(key) ?? []).filter((t) => t !== mineToast);
      if (left.length > 0) showing.set(key, left); else showing.delete(key);
    };
  }, [key, toast]);

  useEffect(() => {
    if (!ref || !key) return;
    let gone = false;
    setError(null);
    codeReview.watch(ref, mine).then(
      (reading) => { if (!gone) hold(key, reading); },
      (e: unknown) => { if (!gone) setError({ code: e instanceof RpcError ? e.code : "GH_FAILED", message: e instanceof Error ? e.message : String(e) }); },
    );
    return () => {
      gone = true;
      void codeReview.unwatch(ref, mine).catch(() => {});
    };
    // `ref` is read through `key`: a new object for the same request is the same watch.
  }, [key, mine, attempt]);

  const retry = useCallback(() => setAttempt((n) => n + 1), []);
  return { live, error, retry };
}

/** The last reading of any request this window holds, kept current: for a strip of tabs, each its
 *  own request. */
export function usePrReadings(): (key: string) => PrLive | null {
  useSyncExternalStore(subscribe, () => version);
  return (key) => readings.get(key) ?? null;
}

/** Every reading, forgotten — what each test starts from. */
export function forgetReadings(): void {
  readings.clear();
  version++;
  for (const fn of listeners) fn();
}
