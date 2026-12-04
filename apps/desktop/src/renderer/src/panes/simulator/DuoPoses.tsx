import { hingeFrame, poseFrame } from "@realm/contracts";
import { useCallback, useEffect, useRef, useState } from "react";
import { useApp } from "../../state/store";
import { Slider } from "../settings/SettingsShared";
import { DUO_POSES, duoPanelOf, parseDuoMessage, poseAt, type DuoPose, type DuoProjection } from "./sim-duo";

/** What the pane knows about an iPhone Duo, from serve-sim's socket. */
export type Duo = {
  /** Which of its screens is live, or null on every other device. */
  panel: "cover" | "inner" | null;
  /** The live screen's size as serve-sim last said it: it changes with the fold, the pane's state does not. */
  screen: { width: number; height: number } | null;
  /** The hinge serve-sim reports, or null until it knows one. Its 3D render waits for it. */
  hinge: number | null;
  projection: DuoProjection | null;
  /** The pose a click asked for, until serve-sim answers: the choice shows at once, as a segment's does. */
  asked: DuoPose | null;
  onMessage: (data: ArrayBuffer) => void;
  ask: (pose: DuoPose) => void;
  setHinge: (degrees: number) => void;
};

/**
 * The Duo's state, and the two ways the pane moves its hinge.
 *
 * serve-sim renders nothing until it knows the hinge, and on this Xcode it learns it only from a pose
 * set through it. So once the socket is up, a Duo whose hinge is unknown is set to the pose its live
 * screen already says it is in — Closed on the cover, Open on the inner screen — which moves nothing
 * that was not already there in the common case, and starts the render.
 *
 * serve-sim takes one pose at a time and answers each when the guest has it, so the slider never queues
 * a request per pixel of a drag: while one angle is on its way, the newest one waits, and goes when the
 * answer comes. The fold itself is serve-sim's — it eases the hinge and renders every frame of it — so
 * nothing here animates.
 */
export function useDuo(send: (frame: Uint8Array) => boolean, screen: { width: number; height: number } | null, connected: boolean): Duo {
  const toast = useApp((s) => s.toast);
  const [panel, setPanel] = useState(() => duoPanelOf(screen));
  const [liveScreen, setLiveScreen] = useState<{ width: number; height: number } | null>(null);
  const [hinge, setHingeState] = useState<number | null>(null);
  const [projection, setProjection] = useState<DuoProjection | null>(null);
  const [asked, setAsked] = useState<DuoPose | null>(null);
  const waiting = useRef(false);
  const next = useRef<number | null>(null);

  const sendHinge = useCallback((degrees: number) => {
    if (waiting.current) { next.current = degrees; return; }
    if (send(hingeFrame(degrees))) waiting.current = true;
  }, [send]);

  const onMessage = useCallback((data: ArrayBuffer) => {
    const m = parseDuoMessage(data);
    if (!m) return;
    if (m.kind === "config") {
      if (m.screen) { setPanel(duoPanelOf(m.screen)); setLiveScreen(m.screen); }
      if (m.hinge !== null) setHingeState(m.hinge);
      return;
    }
    if (m.kind === "projection") { setProjection(m.projection); return; }
    waiting.current = false;
    setAsked(null);
    if (!m.ok) toast({ tone: "warning", text: "The Duo did not take that pose. Its hinge is where it was." });
    const queued = next.current;
    next.current = null;
    if (queued !== null) sendHinge(queued);
  }, [toast, sendHinge]);

  const ask = useCallback((pose: DuoPose) => {
    next.current = null;
    if (!send(poseFrame(pose))) return;
    waiting.current = true;
    setAsked(pose);
  }, [send]);

  const seeded = useRef(false);
  useEffect(() => {
    if (!connected || panel === null || hinge !== null || seeded.current) return;
    seeded.current = true;
    ask(panel === "inner" ? "open" : "closed");
  }, [connected, panel, hinge, ask]);

  return { panel, screen: liveScreen, hinge, projection, asked, onMessage, ask, setHinge: sendHinge };
}

/** Whether Option is held, which shows the hinge slider. Let go of with the window, too: a key released
 *  over another app never reaches this one. */
function useOptionHeld(): boolean {
  const [held, setHeld] = useState(false);
  useEffect(() => {
    const on = (e: KeyboardEvent) => { if (e.key === "Alt") setHeld(e.type === "keydown"); };
    const off = () => setHeld(false);
    window.addEventListener("keydown", on);
    window.addEventListener("keyup", on);
    window.addEventListener("blur", off);
    return () => {
      window.removeEventListener("keydown", on);
      window.removeEventListener("keyup", on);
      window.removeEventListener("blur", off);
    };
  }, []);
  return held;
}

/**
 * Closed, Book and Open, under the device's toolbar: serve-sim's three poses, by its names, which are
 * Device Hub's too. Holding Option adds a slider for any angle between, as serve-sim's own preview does.
 */
export function DuoPoses({ duo, connected }: { duo: Duo; connected: boolean }) {
  const option = useOptionHeld();
  const [sliding, setSliding] = useState<number | null>(null);
  const chosen = duo.asked ?? poseAt(duo.hinge);
  const angle = Math.round(sliding ?? duo.hinge ?? 0);
  return (
    <div className="sim-toolbar sim-duo" role="group" aria-label="Fold" title="Hold Option to set any angle">
      {DUO_POSES.map((p) => (
        <button key={p.id} type="button" className="sim-duo-pose" aria-pressed={chosen === p.id}
          disabled={!connected} onClick={() => duo.ask(p.id)}>
          {p.label}
        </button>
      ))}
      {(option || sliding !== null) && (<>
        <span className="sim-toolbar-rule" aria-hidden="true" />
        <span className="slider-row sim-duo-hinge">
          <Slider min={0} max={180} step={1} value={angle} aria-label="Hinge angle" disabled={!connected}
            onChange={(e) => { const v = Number(e.currentTarget.value); setSliding(v); duo.setHinge(v); }}
            onPointerUp={() => setSliding(null)} onBlur={() => setSliding(null)} />
          <span className="sim-duo-degrees">{angle}°</span>
        </span>
      </>)}
    </div>
  );
}
