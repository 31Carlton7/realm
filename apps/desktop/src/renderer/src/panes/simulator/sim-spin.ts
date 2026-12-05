import { useCallback, useEffect, useRef, type RefObject } from "react";
import { prefersReducedMotion } from "../../reduced-motion";

/**
 * The iPhone Duo, picked up and spun: a drag on its body turns it, a fling keeps it turning, and it
 * comes to rest facing front again.
 *
 * serve-sim renders the Duo from one fixed camera (it takes a hinge and a roll, never a view angle), so
 * the turn is the pane's: a CSS 3D transform on the chassis round the picture serve-sim sent. Past a
 * quarter turn the picture's silhouette is filled one dark grey, which reads as the device's back, and
 * a drop shadow offset to the receding side stands in for its edge.
 *
 * A press on the screen is still a touch. Only a press on the body, the hinge or the space round the
 * device picks it up — and any press while it is turned, because the screen's map (`duoTouchPoint`)
 * is of the device facing front. Nothing follows the pointer: the device moves only while held, or
 * while it is coasting from a fling.
 *
 * It costs nothing at rest. `data-spin` and the transform exist only while the device is held or
 * moving, and the frame loop stops once it has settled.
 */

/** Degrees the device turns per pixel of drag. */
export const DEG_PER_PX = 0.5;
/** How far it tips forward or back, at most: a phone held up and looked over, never flipped end over end. */
const MAX_PITCH = 28;
/** Below this speed, in degrees a second, a fling stops coasting and the device swings back to front. */
const COAST_MIN = 90;
/** How quickly a fling slows, per second. */
const FRICTION = 2.4;
/** The swing back to front: a spring a little under critical damping, so it lands with one small
 *  overshoot rather than creeping in. */
const STIFFNESS = 140;
const DAMPING = 2 * Math.sqrt(STIFFNESS) * 0.78;

export type SpinState = { yaw: number; pitch: number; vYaw: number; vPitch: number };

/** The front the device settles to: the nearest whole turn, so a device spun twice round is not wound
 *  back twice. */
export const frontOf = (yaw: number): number => Math.round(yaw / 360) * 360;

/** One step of the device let go of, `dt` seconds long. */
export function step(s: SpinState, dt: number): SpinState {
  const spring = (x: number, v: number, target: number) => v + (-STIFFNESS * (x - target) - DAMPING * v) * dt;
  const vYaw = Math.abs(s.vYaw) > COAST_MIN ? s.vYaw * Math.exp(-FRICTION * dt) : spring(s.yaw, s.vYaw, frontOf(s.yaw));
  const vPitch = spring(s.pitch, s.vPitch, 0);
  return { yaw: s.yaw + vYaw * dt, pitch: s.pitch + vPitch * dt, vYaw, vPitch };
}

/** Whether a let-go device has come to rest facing front. */
export function settled(s: SpinState): boolean {
  return Math.abs(s.yaw - frontOf(s.yaw)) < 0.05 && Math.abs(s.pitch) < 0.05 && Math.abs(s.vYaw) < 1 && Math.abs(s.vPitch) < 1;
}

/** How the device looks at a turn: `facing` is 1 square on and -1 from behind, and `edge` is how far,
 *  in px of the picture, its side shows on the receding edge. */
export function lookOf(s: Pick<SpinState, "yaw" | "pitch">, thickness: number): { facing: number; edge: number } {
  const r = Math.PI / 180;
  return { facing: Math.cos(s.yaw * r) * Math.cos(s.pitch * r), edge: Math.sin(s.yaw * r) * thickness };
}

/** Realm's own reasons for holding still: Reduce motion (the Mac's or Realm's), Realm's Low power and
 *  macOS Low Power Mode. Still, the device still turns under the hand; it just goes straight back. */
function stillWanted(): boolean {
  const root = document.documentElement;
  return prefersReducedMotion() || root.getAttribute("data-quiet") === "always" || root.hasAttribute("data-low-power-mode");
}

export type Spin = {
  /** Whether the device is held or still moving, when every press is the spin's. */
  turned: () => boolean;
  grab: (e: { clientX: number; clientY: number }) => void;
  move: (e: { clientX: number; clientY: number }) => void;
  release: () => void;
};

/** Spins `chassis` under a drag while `on`. */
export function useSpin(chassis: RefObject<HTMLElement | null>, on: boolean): Spin {
  const state = useRef<SpinState>({ yaw: 0, pitch: 0, vYaw: 0, vPitch: 0 });
  const held = useRef<{ x: number; y: number; t: number } | null>(null);
  const frame = useRef(0);
  const last = useRef(0);

  const paint = useCallback(() => {
    const c = chassis.current;
    if (!c) return;
    const s = state.current;
    const look = lookOf(s, Math.max(2, c.offsetWidth * 0.012));
    c.setAttribute("data-spin", held.current ? "held" : "free");
    c.style.setProperty("--spin-yaw", `${s.yaw.toFixed(2)}deg`);
    c.style.setProperty("--spin-pitch", `${s.pitch.toFixed(2)}deg`);
    c.style.setProperty("--spin-facing", look.facing.toFixed(3));
    c.style.setProperty("--spin-edge", `${look.edge.toFixed(2)}px`);
    if (look.facing < 0) c.setAttribute("data-spin-side", "back");
    else c.removeAttribute("data-spin-side");
  }, [chassis]);

  const rest = useCallback(() => {
    if (frame.current) { cancelAnimationFrame(frame.current); frame.current = 0; }
    held.current = null;
    state.current = { yaw: 0, pitch: 0, vYaw: 0, vPitch: 0 };
    const c = chassis.current;
    if (!c) return;
    c.removeAttribute("data-spin");
    c.removeAttribute("data-spin-side");
    for (const p of ["--spin-yaw", "--spin-pitch", "--spin-facing", "--spin-edge"]) c.style.removeProperty(p);
  }, [chassis]);

  const tick = useCallback((now: number) => {
    // A frame late by more than a few is a window that was hidden: one ordinary step, not a leap.
    const dt = Math.min(1 / 30, Math.max(0, (now - last.current) / 1000));
    last.current = now;
    state.current = step(state.current, dt);
    if (settled(state.current)) { rest(); return; }
    paint();
    frame.current = requestAnimationFrame(tick);
  }, [paint, rest]);

  useEffect(() => { if (!on) rest(); return rest; }, [on, rest]);

  return {
    turned: useCallback(() => held.current !== null || chassis.current?.hasAttribute("data-spin") === true, [chassis]),
    grab: useCallback((e) => {
      if (frame.current) { cancelAnimationFrame(frame.current); frame.current = 0; }
      state.current = { ...state.current, vYaw: 0, vPitch: 0 };
      held.current = { x: e.clientX, y: e.clientY, t: performance.now() };
      paint();
    }, [paint]),
    move: useCallback((e) => {
      const h = held.current;
      if (!h) return;
      const now = performance.now();
      const dYaw = (e.clientX - h.x) * DEG_PER_PX;
      const pitch = Math.max(-MAX_PITCH, Math.min(MAX_PITCH, state.current.pitch - (e.clientY - h.y) * DEG_PER_PX));
      const dt = Math.max(1, now - h.t) / 1000;
      // The speed it is let go at, smoothed over the last few moves so one jittery sample is not a fling.
      const s = state.current;
      state.current = {
        yaw: s.yaw + dYaw, pitch,
        vYaw: s.vYaw * 0.4 + (dYaw / dt) * 0.6, vPitch: s.vPitch * 0.4 + ((pitch - s.pitch) / dt) * 0.6,
      };
      held.current = { x: e.clientX, y: e.clientY, t: now };
      paint();
    }, [paint]),
    release: useCallback(() => {
      const h = held.current;
      if (!h) return;
      held.current = null;
      // A hand that stopped before it let go throws nothing.
      if (performance.now() - h.t > 80) state.current = { ...state.current, vYaw: 0, vPitch: 0 };
      if (stillWanted() || settled(state.current)) { rest(); return; }
      paint();
      last.current = performance.now();
      frame.current = requestAnimationFrame(tick);
    }, [paint, rest, tick]),
  };
}
