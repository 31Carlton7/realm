import { useEffect, type RefObject } from "react";
import { prefersReducedMotion } from "../../reduced-motion";

/**
 * The framed device turns a little to face the pointer while the pointer is beside it, and lies flat
 * again the moment the pointer is on its screen or anything is pressed.
 *
 * Flat under every touch is the whole design: a press maps to the device by the picture's box
 * (`normalizedPoint`), and a tilted picture's box is the bounding box of a skewed quad, so a tap on a
 * tilted phone would land beside where it was aimed. Rather than invert the transform, the tilt is
 * never there when a touch could be.
 *
 * It costs nothing at rest. The turn is a CSS transform on the chassis, set only while the device is
 * turned (`data-tilt`) and gone once it has settled flat, so a still pane has no 3D layer at all. A
 * pointer move schedules at most one write per frame and nothing loops while the pointer is still.
 */

/** How far the device turns at most, in degrees, with the pointer at the stage's edge. */
export const MAX_TILT = 8;

type Box = { left: number; top: number; width: number; height: number };

/** The turn that faces a pointer at `p`: positive `y` turns the face right, positive `x` up. The
 *  reach is how far from the device's centre a pointer turns it all the way. */
export function tiltToward(device: Box, reach: { width: number; height: number }, p: { clientX: number; clientY: number }): { x: number; y: number } {
  if (reach.width <= 0 || reach.height <= 0) return { x: 0, y: 0 };
  const clamp = (v: number) => Math.max(-1, Math.min(1, v));
  const dx = clamp((p.clientX - (device.left + device.width / 2)) / (reach.width / 2));
  const dy = clamp((p.clientY - (device.top + device.height / 2)) / (reach.height / 2));
  return { x: -dy * MAX_TILT, y: dx * MAX_TILT };
}

/** Realm's own reasons for holding still: Reduce motion (the Mac's or Realm's), Realm's Low power and
 *  macOS Low Power Mode. */
function stillWanted(): boolean {
  const root = document.documentElement;
  return prefersReducedMotion() || root.getAttribute("data-quiet") === "always" || root.hasAttribute("data-low-power-mode");
}

/** Turns `chassis` toward pointers over `stage` while `on`. */
export function useTilt(stage: RefObject<HTMLElement | null>, chassis: RefObject<HTMLElement | null>, on: boolean): void {
  useEffect(() => {
    const s = stage.current, c = chassis.current;
    if (!on || !s || !c) return;
    let pending: PointerEvent | null = null;
    let frame = 0;
    let pressed = false;
    /* Where the screen is with the device flat, read while it is flat. Whether the pointer is on the
       glass is asked of this box, never of the turned glass: turning moves the glass's edge under a
       pointer resting beside it, Chromium reports a move, the device lies flat, the edge moves away
       again, and the phone flickers at its own rim. */
    let glass: DOMRect | null = null;

    const flat = (now: boolean) => {
      if (frame) { cancelAnimationFrame(frame); frame = 0; }
      pending = null;
      if (!c.hasAttribute("data-tilt")) return;
      if (now || prefersReducedMotion()) { c.removeAttribute("data-tilt"); return; }
      c.setAttribute("data-tilt", "settle");
      c.style.setProperty("--tilt-x", "0deg");
      c.style.setProperty("--tilt-y", "0deg");
      c.style.setProperty("--tilt-amount", "0");
    };
    const turn = () => {
      frame = 0;
      const p = pending;
      pending = null;
      if (!p || pressed) return;
      const t = tiltToward(c.getBoundingClientRect(), s.getBoundingClientRect(), p);
      c.setAttribute("data-tilt", "follow");
      c.style.setProperty("--tilt-x", `${t.x.toFixed(2)}deg`);
      c.style.setProperty("--tilt-y", `${t.y.toFixed(2)}deg`);
      c.style.setProperty("--tilt-amount", (Math.hypot(t.x, t.y) / MAX_TILT).toFixed(3));
      // The light is on the side the device turned toward: a gradient from there, fading away.
      c.style.setProperty("--tilt-light", `${Math.round((Math.atan2(-t.y, -t.x) * 180) / Math.PI)}deg`);
    };
    const onMove = (e: PointerEvent) => {
      if (pressed) return;
      if (!c.hasAttribute("data-tilt")) glass = c.querySelector(".sim-glass")?.getBoundingClientRect() ?? null;
      const onGlass = !!glass && e.clientX >= glass.left && e.clientX <= glass.right && e.clientY >= glass.top && e.clientY <= glass.bottom;
      if (stillWanted() || onGlass) { flat(false); return; }
      pending = e;
      if (!frame) frame = requestAnimationFrame(turn);
    };
    const onLeave = () => { if (!pressed) flat(false); };
    // Flat before the screen's handler (React's, delegated at the root) reads the picture's box.
    const onDown = () => { pressed = true; flat(true); };
    const onUp = () => { pressed = false; };
    const onSettled = (e: TransitionEvent) => {
      if (e.target === c && e.propertyName === "transform" && c.getAttribute("data-tilt") === "settle") c.removeAttribute("data-tilt");
    };

    s.addEventListener("pointermove", onMove);
    s.addEventListener("pointerleave", onLeave);
    s.addEventListener("pointerdown", onDown, true);
    window.addEventListener("pointerup", onUp, true);
    window.addEventListener("pointercancel", onUp, true);
    c.addEventListener("transitionend", onSettled);
    return () => {
      s.removeEventListener("pointermove", onMove);
      s.removeEventListener("pointerleave", onLeave);
      s.removeEventListener("pointerdown", onDown, true);
      window.removeEventListener("pointerup", onUp, true);
      window.removeEventListener("pointercancel", onUp, true);
      c.removeEventListener("transitionend", onSettled);
      flat(true);
    };
  }, [stage, chassis, on]);
}
