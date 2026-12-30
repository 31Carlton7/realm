import { useCallback, useSyncExternalStore } from "react";
import { figmaLink, type DesignFrame, type DesignFrameRef } from "@realm/contracts";

/** A frame linked to a page. `id` tells two links to the same node apart from two nodes. */
export type LinkedFrame = DesignFrame & { id: string };
export type PageFrames = { frames: LinkedFrame[]; current: string | null };

const EMPTY: PageFrames = { frames: [], current: null };
const pages = new Map<string, PageFrames>();
const listeners = new Set<() => void>();
const changed = () => { for (const l of listeners) l(); };

/** Frames are kept per page URL in the session the Design tab serves, for as long as the app runs. */
export const framesKey = (sessionId: string, url: string): string => `${sessionId}\n${url}`;

export const framesOf = (key: string): PageFrames => pages.get(key) ?? EMPTY;

const idOf = (f: DesignFrame): string => (f.nodeId ? `node:${f.nodeId}` : `link:${f.link ?? f.name}`);

/** Links a frame to the page and makes it the current one. The same node linked again replaces its row. */
export function linkFrame(key: string, frame: DesignFrame): LinkedFrame {
  const linked = { ...frame, id: idOf(frame) };
  const { frames } = framesOf(key);
  pages.set(key, { frames: frames.some((f) => f.id === linked.id) ? frames.map((f) => (f.id === linked.id ? linked : f)) : [...frames, linked], current: linked.id });
  changed();
  return linked;
}

export function chooseFrame(key: string, id: string): void {
  const page = framesOf(key);
  if (!page.frames.some((f) => f.id === id) || page.current === id) return;
  pages.set(key, { ...page, current: id });
  changed();
}

/** Takes a frame off the page; the current one hands its place to the frame linked last. */
export function unlinkFrame(key: string, id: string): void {
  const page = framesOf(key);
  const frames = page.frames.filter((f) => f.id !== id);
  pages.set(key, { frames, current: page.current === id ? frames.at(-1)?.id ?? null : page.current });
  changed();
}

/**
 * A pasted link Realm cannot read: the agent's own connector is the only route to Figma. The row is
 * named from the link and has no picture, and the ask hands the agent the link alone.
 */
export function linkOnlyFrame(link: string): DesignFrame | null {
  const f = figmaLink(link);
  if (!f) return null;
  const name = f.file ?? "Figma frame";
  return { link: f.url, name: f.nodeId ? `${name} · ${f.nodeId}` : name, file: f.file, nodeId: f.nodeId, image: null, thumbnail: null, context: null };
}

/** What an ask carries of a frame: everything but the row's thumbnail. */
export const frameRef = ({ link, name, file, nodeId, image, context, width }: LinkedFrame): DesignFrameRef => ({ link, name, file, nodeId, image, context, width });

/** Forgets every page's frames. Tests only. */
export function resetFrames(): void { pages.clear(); changed(); }

export function useDesignFrames(key: string): PageFrames {
  const subscribe = useCallback((cb: () => void) => { listeners.add(cb); return () => { listeners.delete(cb); }; }, []);
  return useSyncExternalStore(subscribe, () => framesOf(key));
}
