import { useEffect, useRef, useState } from "react";
import type { DesignCompare, DesignCompareMode } from "@realm/contracts";
import { getBrowserBridges } from "../browser-client";
import { readTheme } from "./use-design-mode";
import type { LinkedFrame } from "./design-frames";

/** Where Swipe's line starts, as a share of the frame's width. */
const SWIPE_START = 0.5;

/**
 * Design mode's Compare for one pane. Overlay and Swipe are drawn in the page by main; Side by side is
 * the pane's own column, so here it only says which. Compare goes back to Off when there is no picture
 * to compare, when design mode ends, when the page goes, and when Escape takes it off the page.
 */
export function useDesignCompare(browserId: string, { on, frame, selector }: {
  /** Design mode is on in this pane. */
  on: boolean;
  /** The current frame; only one with a picture can be compared. */
  frame: LinkedFrame | null;
  /** The selected element the frame is laid on, if any. */
  selector: string | null;
}) {
  const [chosen, setMode] = useState<DesignCompareMode>("off");
  const [opacity, setOpacity] = useState(0.5);
  const image = frame?.thumbnail ?? null;
  const mode: DesignCompareMode = on && image ? chosen : "off";
  useEffect(() => { if (!on || !image) setMode("off"); }, [on, image]);

  const inPage = mode === "overlay" || mode === "swipe";
  const drawn = useRef<string | null>(null);
  const label = frame?.name ?? "";
  const width = frame?.width ?? 0;
  useEffect(() => {
    const { host } = getBrowserBridges();
    if (!inPage || !image) {
      if (drawn.current !== null) { drawn.current = null; void host.setDesignCompare(browserId, null).catch(() => {}); }
      return;
    }
    const compare: DesignCompare = { mode, selector, width, opacity, at: SWIPE_START, label, theme: readTheme() };
    // The picture crosses to the page once; a new opacity or mode redraws with the one it has.
    if (drawn.current !== image) compare.image = image;
    drawn.current = image;
    void host.setDesignCompare(browserId, compare).catch(() => {});
  }, [browserId, inPage, mode, image, selector, width, opacity, label]);

  // Escape in the page, or the page going, takes it away; this pane's Off follows.
  useEffect(() => {
    if (!inPage) return;
    let stale = false;
    void getBrowserBridges().host.waitDesignCompare(browserId).then(() => {
      if (stale) return;
      drawn.current = null;
      setMode("off");
    }).catch(() => {});
    return () => { stale = true; };
  }, [browserId, inPage, mode]);

  useEffect(() => () => {
    if (drawn.current !== null) void getBrowserBridges().host.setDesignCompare(browserId, null).catch(() => {});
  }, [browserId]);

  return { mode, opacity, setMode, setOpacity, comparable: on && image !== null };
}
