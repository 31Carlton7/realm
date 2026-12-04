import { useCallback, useEffect, useState } from "react";
import { getBrowserBridges } from "./browser-client";

export type DockSide = "bottom" | "right";
export type DockLayout = { side: DockSide; bottom: number; right: number };

const KEY = "realm.browser.devtools";
export const DOCK_DEFAULT: DockLayout = { side: "bottom", bottom: 320, right: 440 };
/** The least either side keeps: a DevTools panel narrower than this shows only its tab strip, and a
 *  page shorter than this is a sliver nobody can read. */
export const DOCK_MIN = 160;

/** The dock's side and sizes, one for every pane, as Chrome keeps one for every tab. */
export function readDockLayout(raw: string | null): DockLayout {
  try {
    const v = JSON.parse(raw ?? "null") as Partial<DockLayout> | null;
    if (!v || typeof v !== "object") return DOCK_DEFAULT;
    const size = (n: unknown, d: number) => (typeof n === "number" && Number.isFinite(n) && n >= DOCK_MIN ? Math.round(n) : d);
    return { side: v.side === "right" ? "right" : "bottom", bottom: size(v.bottom, DOCK_DEFAULT.bottom), right: size(v.right, DOCK_DEFAULT.right) };
  } catch {
    return DOCK_DEFAULT;
  }
}

/** DevTools' size along the split, held so the page and DevTools both keep `DOCK_MIN`. */
export function clampDockSize(size: number, stage: number): number {
  if (stage < DOCK_MIN * 2) return Math.max(0, Math.round(stage / 2));
  return Math.round(Math.min(Math.max(size, DOCK_MIN), stage - DOCK_MIN));
}

/**
 * A pane's DevTools: whether main has them open for this browser, and where the pane docks them.
 *
 * Open state is main's (`DevToolsDock`), asked once on mount and then told, because DevTools open
 * from places this pane never hears directly: ⌥⌘I with the page holding the keyboard, Inspect
 * Element on the page's own menu, and close when the page goes.
 */
export function useDevTools(browserId: string) {
  const [open, setOpen] = useState(false);
  const [layout, setLayout] = useState<DockLayout>(() => readDockLayout(globalThis.localStorage?.getItem(KEY) ?? null));

  useEffect(() => {
    const { host } = getBrowserBridges();
    let live = true;
    void host.devtools(browserId, "state").then((v) => { if (live) setOpen(v); }).catch(() => {});
    const off = host.onDevTools((m) => { if (m.browserId === browserId) setOpen(m.open); });
    return () => { live = false; off(); };
  }, [browserId]);

  const save = useCallback((next: DockLayout) => {
    setLayout(next);
    globalThis.localStorage?.setItem(KEY, JSON.stringify(next));
  }, []);
  const act = (action: "open" | "close" | "toggle") => {
    void getBrowserBridges().host.devtools(browserId, action).then(setOpen).catch(() => {});
  };
  return {
    open,
    layout,
    toggle: () => act("toggle"),
    close: () => act("close"),
    flip: () => save({ ...layout, side: layout.side === "bottom" ? "right" : "bottom" }),
    resize: (size: number) => save({ ...layout, [layout.side]: size }),
  };
}
