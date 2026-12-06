import { useEffect, useSyncExternalStore } from "react";
import { findPanel, tabOwner } from "@realm/contracts";
import { browserHostIfAny } from "../panes/browser/browser-client";
import { useApp } from "../state/store";

export type PageSound = { audible: boolean; muted: boolean };

/**
 * What is making sound in this window: each browser page, as main reports it on the state channel,
 * and each video a session is playing with its sound on. A tab's speaker reads its page; a sidebar
 * row's reads every video of its session and every page among the session's tabs.
 *
 * Kept outside the store and heard from the first row that asks, so a strip mounted after a page
 * started playing still knows it is: main tells the window only when the sound changes.
 */
const pages = new Map<string, PageSound>();
/** A video with its sound reaching the speakers, under the session it plays in. */
const videos = new Map<symbol, string>();
const listeners = new Set<() => void>();
let version = 0;
/** The bridge heard from; a window has one, and a test that swaps it starts from silence. */
let heard: object | null = null;

function changed(): void {
  version++;
  for (const listener of listeners) listener();
}

function subscribe(listener: () => void): () => void {
  const host = browserHostIfAny();
  if (host && heard !== host) {
    heard = host;
    pages.clear();
    host.onState((s) => {
      const was = pages.get(s.id);
      if (was && was.audible === s.audible && was.muted === s.muted) return;
      pages.set(s.id, { audible: s.audible, muted: s.muted });
      changed();
    });
  }
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}

/** The sound of each browser page, by its browser id; a page main has not spoken of is absent. */
export function usePageSounds(): ReadonlyMap<string, PageSound> {
  useSyncExternalStore(subscribe, () => version);
  return pages;
}

/** A video player says, while it is `audible`, that its session is making sound. */
export function useVideoSound(sessionId: string | null, audible: boolean): void {
  useEffect(() => {
    if (!sessionId || !audible) return;
    const key = Symbol(sessionId);
    videos.set(key, sessionId);
    changed();
    return () => { videos.delete(key); changed(); };
  }, [sessionId, audible]);
}

/**
 * Whether a session is making sound you can hear: a video in its transcript playing unmuted, or a
 * page among its tabs, on screen in the side panel or put away with the session, playing in a tab
 * that is not muted.
 */
export function useSessionAudible(sessionId: string | null): boolean {
  const browsers = useApp((s) => {
    const item = sessionId ? s.items.find((i) => i.kind === "session" && i.refId === sessionId) : undefined;
    if (!item) return "";
    const panel = s.layout ? findPanel(s.layout) : null;
    const tabs = [
      ...(panel?.tabs ?? []).filter((t) => tabOwner(panel!, t) === item.id),
      ...(s.view?.sidePanes[item.id]?.tabs ?? []),
    ];
    return s.items.filter((i) => i.kind === "browser" && tabs.includes(i.id)).map((i) => i.refId).join(" ");
  });
  useSyncExternalStore(subscribe, () => version);
  if (sessionId && [...videos.values()].includes(sessionId)) return true;
  return browsers !== "" && browsers.split(" ").some((id) => {
    const sound = pages.get(id);
    return !!sound && sound.audible && !sound.muted;
  });
}
