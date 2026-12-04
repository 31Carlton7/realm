import { useRef, type KeyboardEvent, type PointerEvent, type RefObject } from "react";
import { clampDockSize, type DockSide } from "./devtools-dock";

const STEP = 16, FINE_STEP = 1;

/**
 * The edge between a page and its DevTools, as a control: the sidebar resizer's window-splitter
 * pattern (`SidebarResizer`), turned to whichever side DevTools are docked on.
 *
 * It is a gutter of the pane's own ground rather than a hairline with an overhang, because both
 * neighbours are native views, which take every press in their rectangles: an overhang laid over
 * either one is never pressed. The drag follows the pointer through `--devtools-size` on the stage
 * and is saved once, on release, so a drag re-renders nothing; the variable is left at the size it
 * saved, which is the value the next render writes there anyway.
 */
export function DevToolsSplit({ side, size, stage, onResize }: {
  side: DockSide;
  size: number;
  stage: RefObject<HTMLDivElement | null>;
  onResize: (size: number) => void;
}) {
  const at = useRef<number | null>(null);
  const measure = () => {
    const r = stage.current?.getBoundingClientRect();
    return r ? (side === "bottom" ? r.height : r.width) : 0;
  };
  const place = (px: number) => {
    const next = clampDockSize(px, measure());
    at.current = next;
    stage.current?.style.setProperty("--devtools-size", `${next}px`);
  };

  const onPointerDown = (e: PointerEvent<HTMLDivElement>) => {
    if (e.button !== 0) return;
    at.current = size;
    e.currentTarget.setPointerCapture(e.pointerId);
    e.preventDefault();
  };
  const onPointerMove = (e: PointerEvent<HTMLDivElement>) => {
    if (at.current === null) return;
    const r = stage.current?.getBoundingClientRect();
    if (r) place(side === "bottom" ? r.bottom - e.clientY : r.right - e.clientX);
  };
  const end = (e: PointerEvent<HTMLDivElement>) => {
    if (at.current === null) return;
    if (e.currentTarget.hasPointerCapture(e.pointerId)) e.currentTarget.releasePointerCapture(e.pointerId);
    const next = at.current;
    at.current = null;
    onResize(next);
  };
  const onKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    const step = e.shiftKey ? FINE_STEP : STEP;
    // DevTools grow toward the page: up when docked at the foot, left when docked on the right.
    const grow = side === "bottom" ? "ArrowUp" : "ArrowLeft", shrink = side === "bottom" ? "ArrowDown" : "ArrowRight";
    const to = e.key === grow ? size + step : e.key === shrink ? size - step : null;
    if (to === null) return;
    e.preventDefault();
    onResize(clampDockSize(to, measure()));
  };

  return (
    <div className="browser-devtools-split" role="separator" tabIndex={0} aria-label="DevTools size"
      aria-orientation={side === "bottom" ? "horizontal" : "vertical"} aria-valuenow={size}
      onPointerDown={onPointerDown} onPointerMove={onPointerMove} onPointerUp={end} onPointerCancel={end} onKeyDown={onKeyDown} />
  );
}
