import { useEffect, useRef, useState } from "react";
import { useApp, useModalLayer } from "../state/store";
import { readPalette } from "../panes/session/hero-backdrop";
import { drawOpeningWall } from "./opening-wall";
import { lineAt, settleMask } from "./settle";
import type { OpeningBridge as Bridge, OpeningPalette } from "./types";
import "./opening.css";

/** The line the opening settles on. */
export const OPENING_LINE = "Ask for anything.";
/** The clip's switch: the line follows `window.__openingAt` rather than the clock. */
const MANUAL_CLOCK_KEY = "realm.openingClock";
/** Set in the window's session once Get started is pressed. */
const OPENING_DONE_KEY = "realm.openingDone";
/** How many grains still drift while Get started waits. */
const DRIFTING = 24;

const reducedMotion = () => window.matchMedia?.("(prefers-reduced-motion: reduce)").matches ?? false;

/**
 * The window's part of the opening: the wall the layer burst into, drawn full size through the same
 * function (opening-wall.ts), then the line settling out of the grain and Get started. On a first launch
 * it stands over setup, which opens at its Welcome step when Get started is pressed. Played again from
 * Help, it is drawn unseen over the window as it is, shown only once the layer hands over, and leaves
 * the window as it found it.
 *
 * VoiceOver hears the line and the button, not the show: the canvases are hidden from it, and focus
 * lands on the button when it appears.
 */
export function OpeningSheet({ api, replay, onClose }: { api: Bridge; replay: boolean; onClose: () => void }) {
  const booted = useApp((s) => s.booted);
  const soundCues = useApp((s) => s.soundCues);
  const soundVolume = useApp((s) => s.soundVolume);
  const fill = useRef<HTMLCanvasElement>(null);
  const drift = useRef<HTMLCanvasElement>(null);
  const button = useRef<HTMLButtonElement>(null);
  const [held, setHeld] = useState(replay);
  const [handedAt, setHandedAt] = useState<number | null>(null);
  const [skipped, setSkipped] = useState(false);
  const [step, setStep] = useState(() => lineAt(0));
  const [keys, setKeys] = useState(false);
  const still = reducedMotion();
  useModalLayer();

  // The wall, once the theme is the window's own: then main hands the layer these same colours.
  useEffect(() => {
    if (!booted || !fill.current) return;
    const canvas = fill.current;
    const palette: OpeningPalette = readPalette(document.documentElement);
    const root = document.documentElement;
    let gone = false;
    void drawOpeningWall(canvas, window.innerWidth, window.innerHeight, Math.min(window.devicePixelRatio || 1, 2), palette).then(() => {
      if (gone) return;
      api.drawn(palette, { theme: root.dataset.theme ?? "realm", mode: palette.dark ? "dark" : "light", volume: soundCues ? soundVolume : 0, reduced: reducedMotion() });
    });
    return () => { gone = true; };
    // Drawn once for the show: a later theme or sound change is not what the layer was told.
  }, [booted]);

  useEffect(() => api.onHanded((h) => {
    setHeld(false);
    setSkipped(h.skipped);
    setHandedAt(performance.now());
    // Shown once the window has painted the wall; then the layer can go.
    requestAnimationFrame(() => requestAnimationFrame(() => api.shown()));
  }), [api]);

  // The line's settle, stepped by the clock; a skip or Reduce Motion is its last frame at once.
  useEffect(() => {
    if (handedAt === null) return;
    if (skipped || still) { setStep(lineAt(Infinity)); return; }
    let raf = 0;
    // The clip steps the line by hand, a frame at a time (first-launch-clip.mjs).
    const manual = localStorage.getItem(MANUAL_CLOCK_KEY) === "1";
    const tick = () => {
      const next = lineAt(manual ? (window as { __openingAt?: number }).__openingAt ?? 0 : performance.now() - handedAt);
      setStep((s) => (s.level === next.level && s.rise === next.rise && s.button === next.button ? s : next));
      if (!next.button) raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [handedAt, skipped, still]);

  // Any key or click jumps to the button; once it is up, keys are the button's.
  useEffect(() => {
    if (handedAt === null || step.button) return;
    const jump = (e: Event) => { e.preventDefault(); setSkipped(true); };
    window.addEventListener("keydown", jump, true);
    window.addEventListener("pointerdown", jump, true);
    return () => { window.removeEventListener("keydown", jump, true); window.removeEventListener("pointerdown", jump, true); };
  }, [handedAt, step.button]);

  // The button takes the keyboard, and gives it back to what had it: setup's heading, or the prompter
  // on a replay.
  useEffect(() => {
    if (!step.button) return;
    const before = document.activeElement as HTMLElement | null;
    button.current?.focus();
    return () => before?.focus();
  }, [step.button]);
  // Focus was put there for the keyboard, so its ring waits for a key; Return presses it either way.
  // It is the sheet's one control, so Tab stays on it rather than reaching the window underneath.
  useEffect(() => {
    if (!step.button) return;
    const onKey = (e: KeyboardEvent) => {
      setKeys(true);
      if (e.key !== "Tab") return;
      e.preventDefault();
      button.current?.focus();
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [step.button]);

  // A few grains still drift while it waits, in the accent, and stop under Reduce Motion and when
  // the window goes quiet (design.md: a frame loop answers to both itself).
  useEffect(() => {
    const canvas = drift.current;
    if (!step.button || !canvas || still) return;
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const w = window.innerWidth, h = window.innerHeight;
    canvas.width = Math.round(w * dpr);
    canvas.height = Math.round(h * dpr);
    const g = canvas.getContext("2d");
    if (!g) return;
    const [r, gg, b] = readPalette(document.documentElement).accent.map((v) => Math.round(v * 255));
    const grains = Array.from({ length: DRIFTING }, (_, i) => ({ x: ((i * 0.618) % 1) * w, y: h * (0.2 + ((i * 0.37) % 0.8)), v: 6 + (i % 5) * 3, p: i }));
    let raf = 0, last = performance.now();
    const root = document.documentElement;
    const tick = (now: number) => {
      if (root.hasAttribute("data-quiet") || document.hidden) { raf = 0; return; }
      const dt = Math.min(0.1, (now - last) / 1000);
      last = now;
      g.clearRect(0, 0, canvas.width, canvas.height);
      for (const q of grains) {
        q.y -= q.v * dt;
        if (q.y < 0) q.y += h;
        const a = 0.5 + 0.5 * Math.sin(now / 900 + q.p);
        g.fillStyle = `rgb(${r} ${gg} ${b} / ${a.toFixed(3)})`;
        g.fillRect(Math.round(q.x * dpr), Math.round(q.y * dpr), Math.round(dpr), Math.round(dpr));
      }
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    const wake = new MutationObserver(() => { if (!raf && !root.hasAttribute("data-quiet")) { last = performance.now(); raf = requestAnimationFrame(tick); } });
    wake.observe(root, { attributes: true, attributeFilter: ["data-quiet"] });
    return () => { cancelAnimationFrame(raf); wake.disconnect(); };
  }, [step.button, still]);

  const start = () => {
    api.done();
    // A reload of this window (one unloaded while nobody looked) does not play its part again.
    sessionStorage.setItem(OPENING_DONE_KEY, "1");
    onClose();
  };
  const mask = settleMask(step.level);
  return (
    <div className="opening-sheet" role="dialog" aria-modal="true" aria-labelledby="opening-line"
      data-held={held ? "" : undefined} data-still={still && handedAt !== null ? "" : undefined} data-keys={keys ? "" : undefined}
      onMouseDown={(e) => { if (e.target !== button.current) e.preventDefault(); }}>
      <canvas ref={fill} className="opening-fill" aria-hidden="true" />
      <canvas ref={drift} className="opening-drift" aria-hidden="true" />
      <div className="opening-copy">
        <h1 id="opening-line" className="opening-line"
          style={{ maskImage: mask, WebkitMaskImage: mask, transform: step.rise ? `translateY(${step.rise}px)` : undefined }}>
          {OPENING_LINE}
        </h1>
        <button ref={button} type="button" className="btn primary opening-start" data-waiting={step.button ? undefined : ""}
          tabIndex={step.button ? 0 : -1} onClick={start}>Get started</button>
      </div>
    </div>
  );
}

/** Mounts the opening's sheet in a window main held for it, or when Help ▸ Play the Intro asks. */
export function OpeningBridge() {
  const api = window.realm?.opening;
  const [shown, setShown] = useState<{ replay: boolean } | null>(() =>
    (api?.mode && !sessionStorage.getItem(OPENING_DONE_KEY) ? { replay: false } : null));
  useEffect(() => api?.onReplay(() => setShown((s) => s ?? { replay: true })), [api]);
  if (!api || !shown) return null;
  return <OpeningSheet api={api} replay={shown.replay} onClose={() => setShown(null)} />;
}
