import { AGENT_META, LOCAL_HOST } from "@realm/contracts";
import { Icon, TeammateIcon } from "@realm/ui";
import { modelLabel } from "@realm/view";
import { useEffect, useRef, useState, type KeyboardEvent, type ReactNode, type Ref } from "react";
import { createPortal } from "react-dom";
import type { StoreApi } from "zustand";
import { prefersReducedMotion } from "../reduced-motion";
import { useApp, useAppStore, type AppState } from "../state/store";
import { WebConversationAudio, type ConversationAudio } from "./audio-io";
import { desktopSpeechHelper } from "./protocol";
import { useVoiceAnchor } from "./voice-anchor";
import { cardState, formatElapsed, nextCaptions, shownCaptions, type CaptionLine, type CardState, type WaitingOn } from "./voice-card";
import { VoiceSession, type VoiceSessionPort, type VoiceSnapshot } from "./voice-session";

/** A spoken message held for a computer that has not taken it yet. */
const heldSpoken = (s: AppState, id: string) => {
  const session = s.sessions[id];
  if (!session || (session.host ?? LOCAL_HOST) === LOCAL_HOST) return null;
  const held = s.sessionHeld[id];
  return held && held.sends.some((m) => m.spoken) ? held : null;
};

/** The session voice mode talks to, read from the store as it changes. */
function sessionPort(store: StoreApi<AppState>, id: string): VoiceSessionPort {
  const get = () => store.getState();
  return {
    transcript: () => get().transcripts[id]?.t ?? null,
    // A spoken message held for a computer is a turn still to come: listening again would answer
    // over it.
    busy: () => {
      const status = get().sessionStatus[id] ?? get().sessions[id]?.status;
      return status === "running" || status === "waiting_permission" || !!heldSpoken(get(), id);
    },
    subscribe: (cb) => {
      let last = get().transcripts[id];
      return store.subscribe((s) => { if (s.transcripts[id] !== last) { last = s.transcripts[id]; cb(); } });
    },
    send: (text) => get().sendSpoken(id, text),
    interrupt: () => get().interruptSession(id),
    decide: (requestId, decision) => get().respondPermission(id, requestId, decision),
  };
}

export const STARTING: VoiceSnapshot = { phase: "starting", partial: "", heard: null, said: null, muted: false, held: false, problem: null, microphoneDenied: false, downloading: null };

/**
 * Voice mode: a call with one session (a teammate's chat is its session), on a card in the top
 * right of that session's pane, over the transcript and clear of the prompter. Its words go into the
 * session as the person's own messages, marked as spoken, and its replies are read back; the
 * transcript under it keeps all of it, and the card shows the last few lines as they are said.
 *
 * The call lives here, at the window's level, so a pane rebuilt under it (a space switch) moves the
 * card rather than ending the call. Try again starts a fresh one.
 */
export function VoiceView() {
  const voice = useApp((s) => s.voice);
  const [attempt, setAttempt] = useState(0);
  if (!voice) return null;
  return <VoiceCall key={`${voice.sessionId}:${attempt}`} sessionId={voice.sessionId} held={voice.held && attempt === 0} onRetry={() => setAttempt((n) => n + 1)} />;
}

function VoiceCall({ sessionId, held, onRetry }: { sessionId: string; held: boolean; onRetry: () => void }) {
  const store = useAppStore();
  const session = useApp((s) => s.sessions[sessionId]);
  const teammate = useApp((s) => (session ? s.teammates[session.spaceId]?.find((t) => t.homeSessionId === sessionId) ?? null : null));
  const model = useApp((s) => (session ? modelLabel(session.agentKind, session.model ?? null, s.agentProbe ?? []) : ""));
  const handsFree = useApp((s) => s.voicePrefs.handsFree);
  const closeVoice = useApp((s) => s.closeVoice);
  const powerComputer = useApp((s) => s.powerComputer);
  const waitingHeld = useApp((s) => heldSpoken(s, sessionId));
  const hostName = useApp((s) => (waitingHeld ? s.hosts.find((h) => h.id === waitingHeld.hostId)?.name ?? "the computer" : ""));
  const waiting: WaitingOn | null = waitingHeld ? { name: hostName, hostId: waitingHeld.hostId, stopped: waitingHeld.stopped } : null;
  const agentName = teammate?.name ?? (session ? AGENT_META[session.agentKind].label : "The agent");
  const title = teammate?.name ?? (session?.title.trim() || agentName);
  const [snap, setSnap] = useState<VoiceSnapshot>(STARTING);
  const [captions, setCaptions] = useState<{ lines: CaptionLine[]; heard: string | null; said: string | null }>({ lines: [], heard: null, said: null });
  const ctl = useRef<VoiceSession | null>(null);
  const audio = useRef<ConversationAudio | null>(null);
  const card = useRef<HTMLDivElement>(null);
  /* The press on the prompter's button is still down, and its release ends the turn. */
  const stillHeld = useRef(held);
  const startedAt = useRef(Date.now());

  useEffect(() => {
    const helper = desktopSpeechHelper();
    if (!helper) {
      setSnap({ ...STARTING, phase: "unavailable", problem: "Voice mode runs in Realm's Mac app." });
      return;
    }
    // Read from the moment voice mode opens: a session not yet loaded is loaded now, and what it held
    // before is not read aloud.
    if (!store.getState().transcripts[sessionId]) void store.getState().run(() => store.getState().openSession(sessionId));
    const io = new WebConversationAudio(store.getState().voicePrefs.microphone);
    const talk = new VoiceSession({ helper, audio: io, session: sessionPort(store, sessionId), agentName, prefs: () => store.getState().voicePrefs });
    audio.current = io;
    ctl.current = talk;
    const off = talk.subscribe(() => {
      setSnap(talk.state);
      setCaptions((c) => nextCaptions(c, talk.state));
    });
    void talk.start().then(() => { if (stillHeld.current) talk.press(); });
    return () => { off(); talk.stop(); ctl.current = null; audio.current = null; };
    // The call is this session's for as long as it is up: a teammate renamed under it does not
    // restart the microphone.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [store, sessionId]);

  useEffect(() => {
    if (!held) return;
    const up = () => { stillHeld.current = false; ctl.current?.release(); };
    window.addEventListener("pointerup", up, { once: true });
    return () => window.removeEventListener("pointerup", up);
  }, [held]);

  // A key let go in another app never reports its keyup here.
  useEffect(() => {
    const letGo = () => { stillHeld.current = false; ctl.current?.release(); };
    window.addEventListener("blur", letGo);
    return () => window.removeEventListener("blur", letGo);
  }, []);

  // The keyboard goes to the card as it opens, so Space talks and M mutes, and back where it was
  // when the call ends.
  useEffect(() => {
    const back = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    card.current?.focus();
    return () => { if (back?.isConnected) back.focus(); };
  }, []);

  /* The keys work while the keyboard is in the card, never over the prompter or the transcript.
     Escape stops Realm talking or the agent working and never ends the call: hanging up is the red
     button alone. */
  const onKey = (e: KeyboardEvent) => {
    const vs = ctl.current;
    if (e.key === "Escape") {
      if (e.type === "keyup") return;
      const status = store.getState().sessionStatus[sessionId];
      if (vs && (vs.speaking() || status === "running" || status === "waiting_permission")) {
        e.preventDefault();
        e.stopPropagation();
        void vs.interrupt();
      }
      return;
    }
    if (e.key === " " && !e.metaKey && !e.ctrlKey && !e.altKey) {
      // Tabbed to, a button is what Space presses. Talk is held, by either.
      if (e.target instanceof HTMLButtonElement && !e.target.matches("[data-hold]")) return;
      e.preventDefault();
      if (e.type === "keydown" && !e.repeat) vs?.press();
      else if (e.type === "keyup") { stillHeld.current = false; vs?.release(); }
      return;
    }
    if (e.type === "keydown" && e.key.toLowerCase() === "m" && !e.metaKey && !e.ctrlKey && !e.altKey) {
      e.preventDefault();
      if (!e.repeat) vs?.setMuted(!vs.state.muted);
    }
  };

  const anchor = useVoiceAnchor(sessionId);
  const state = cardState(snap, { handsFree, waiting });
  const vs = ctl.current;
  const mark = teammate
    ? <TeammateIcon icon={teammate.icon} size={20} lead={teammate.lead} />
    : session ? <Icon name={AGENT_META[session.agentKind].icon} size={20} colored /> : <Icon name="bot" size={20} />;
  // What the card says in place of the captions, with its one action: why the call stopped, or that
  // the computer the words wait for is stopped.
  const note: { reason: string; action: ReactNode } | null = state.kind === "error"
    ? { reason: state.reason, action: snap.microphoneDenied
      ? <button type="button" className="btn" onClick={() => void window.realm?.permissions?.openSettings("microphone")}>Open settings</button>
      : <button type="button" className="btn" onClick={onRetry}>Try again</button> }
    : state.kind === "waiting" && waiting?.stopped
      ? { reason: `${waiting.name} is stopped.`, action: <button type="button" className="btn" onClick={() => void store.getState().run(() => powerComputer(waiting.hostId, "start"))}>Start</button> }
      : null;
  return createPortal(
    <VoiceCard ref={card} name={teammate?.name ?? (model || agentName)} title={title} mark={mark} state={state} snap={snap}
      lines={shownCaptions(captions.lines, snap)} startedAt={startedAt.current} audio={audio} handsFree={handsFree}
      floating={!anchor} note={note} ready={!!vs}
      onKey={onKey} onMute={() => vs?.setMuted(!snap.muted)} onStop={() => void vs?.interrupt()}
      onPress={() => vs?.press()} onRelease={() => { stillHeld.current = false; vs?.release(); }} onEnd={closeVoice} />,
    anchor ?? document.body,
  );
}

type CardProps = {
  ref?: Ref<HTMLDivElement>;
  name: string; title: string; mark: ReactNode; state: CardState; snap: VoiceSnapshot;
  lines: ReturnType<typeof shownCaptions>; startedAt: number; audio: { current: ConversationAudio | null };
  handsFree: boolean; floating: boolean; note: { reason: string; action: ReactNode } | null; ready: boolean;
  onKey: (e: KeyboardEvent) => void;
  onMute: () => void; onStop: () => void; onPress: () => void; onRelease: () => void; onEnd: () => void;
};

/**
 * The call card: who it is with and how it stands, the call's clock, the voice as a dithered wave,
 * the last few lines of the conversation, and the controls. A region, not a dialog: the session
 * under it stays usable.
 */
export function VoiceCard({ ref, name, title, mark, state, snap, lines, startedAt, audio, handsFree, floating, note, ready, onKey, onMute, onStop, onPress, onRelease, onEnd }: CardProps) {
  const side = snap.phase === "speaking" ? "realm" : "mine";
  const live = ready && (snap.phase === "speaking" || snap.phase === "hearing" || (snap.phase === "listening" && !snap.muted));
  const off = !ready || state.kind === "error";
  const canStop = snap.phase === "speaking" || snap.phase === "working";
  return (
    <div ref={ref} className="voice-card" role="region" aria-label={`Voice with ${title}`} tabIndex={-1} data-state={state.kind} data-phase={snap.phase}
      data-floating={floating || undefined} onKeyDown={onKey} onKeyUp={onKey}>
      <div className="voice-card-head">
        <span className="voice-card-mark" aria-hidden="true">{mark}</span>
        <span className="voice-card-who">
          <span className="voice-card-name">{name}</span>
          <span className="voice-card-state" role={state.kind === "error" ? "alert" : "status"}>
            <span className="voice-card-dot" aria-hidden="true" />{state.label}
          </span>
        </span>
        <Clock startedAt={startedAt} />
      </div>
      <Wave audio={audio} side={side} live={live} />
      {note ? (
        <div className="voice-card-note">
          <p className="voice-card-reason">{note.reason}</p>
          {note.action}
        </div>
      ) : (
        <Captions lines={lines} />
      )}
      {/* A click leaves the focus where it was, so Space goes on being Talk. */}
      <div className="voice-card-foot" onMouseDown={(e) => e.preventDefault()}>
        <button type="button" className="voice-card-key" aria-pressed={snap.muted} aria-label="Mute" disabled={off}
          title={snap.muted ? "Unmute (M)" : "Mute (M)"} onClick={onMute}>
          <Icon name={snap.muted ? "micOff" : "mic"} size={18} />
        </button>
        {canStop ? (
          <button type="button" className="voice-card-key" title="Stop (Esc)" aria-label="Stop" onClick={onStop}>
            <Icon name="stop" size={18} />
          </button>
        ) : !handsFree && (
          <button type="button" className="voice-card-key" data-hold data-held={snap.held || undefined} disabled={off}
            aria-label="Talk" title="Hold to talk (hold Space)"
            onPointerDown={(e) => { e.currentTarget.setPointerCapture(e.pointerId); onPress(); }}
            onPointerUp={onRelease} onPointerCancel={onRelease}
            onKeyDown={(e) => { if (e.key === "Enter") onPress(); }} onKeyUp={(e) => { if (e.key === "Enter") onRelease(); }}>
            <Icon name="voiceWave" size={18} />
          </button>
        )}
        <button type="button" className="voice-card-key" data-key="end" aria-label="Hang up" title="Hang up" onClick={onEnd}>
          <Icon name="callEnd" size={18} />
        </button>
      </div>
    </div>
  );
}

/** The call's clock, from the moment the card opened. */
function Clock({ startedAt }: { startedAt: number }) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const t = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(t);
  }, []);
  return <span className="voice-card-clock" aria-hidden="true">{formatElapsed(now - startedAt)}</span>;
}

/**
 * The last few lines, the newest at the foot: the person's in the secondary ink, Realm's in the
 * accent, older ones fading back. The line being said now leads with a small speaking mark, and the
 * last word being heard stays quiet until the recogniser settles it.
 */
function Captions({ lines }: { lines: ReturnType<typeof shownCaptions> }) {
  return (
    <div className="voice-card-captions" data-selectable aria-live="off">
      {lines.map((l, i) => {
        const heardNow = l.live && l.who === "you";
        const cut = heardNow ? l.text.lastIndexOf(" ") + 1 : l.text.length;
        return (
          <p key={`${i}:${l.who}:${l.text.slice(0, 24)}`} className="voice-card-line" data-who={l.who} data-age={l.age} data-live={l.live || undefined}>
            {l.live && <span className="voice-card-speaking" aria-hidden="true"><i /><i /><i /></span>}
            <span>{l.text.slice(0, cut)}{cut < l.text.length && <span className="voice-card-settling">{l.text.slice(cut)}</span>}</span>
          </p>
        );
      })}
    </div>
  );
}

const BAND_COUNT = 5;
/** How far a band follows a new reading each frame (the rest is the last frame's). */
const FOLLOW = 0.3;
/** The analyser's quietest third is the room; the wave starts to rise above it. */
const ROOM = 0.3;
/** One dot every CELL css px, each DOT across, ordered by a 4×4 Bayer matrix. */
const CELL = 3;
const DOT = 2;
const BAYER = [0, 8, 2, 10, 12, 4, 14, 6, 3, 11, 1, 9, 15, 7, 13, 5].map((v) => (v + 0.5) / 16);
/** The wave's resting height, as a share of the half-height: a thin line, so a quiet call still reads as one. */
const REST = 0.08;

/**
 * The voice that is talking, as a dithered wave in the accent: a field of dots whose height across
 * the card follows the speech bands, tapering at both ends. A frame loop is outside the stylesheet's
 * motion rules, so it re-applies them itself: under Reduce motion, Low power, an unfocused window or
 * when nobody is talking it stops on its last frame, and the state line still says everything the
 * motion did.
 */
function Wave({ audio, side, live }: { audio: { current: ConversationAudio | null }; side: "mine" | "realm"; live: boolean }) {
  const canvas = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const el = canvas.current;
    const g = el?.getContext("2d");
    if (!el || !g) return;
    const levels = new Float32Array(BAND_COUNT);
    const shown = new Float32Array(BAND_COUNT);
    let frame = 0;
    let colour = "";
    const still = () => prefersReducedMotion() || ["always", "unfocused"].includes(document.documentElement.getAttribute("data-quiet") ?? "");
    const draw = (n: number) => {
      const w = el.clientWidth, h = el.clientHeight;
      if (w === 0 || h === 0) return;
      const dpr = window.devicePixelRatio || 1;
      if (el.width !== Math.round(w * dpr)) { el.width = Math.round(w * dpr); el.height = Math.round(h * dpr); }
      if (!colour || n % 30 === 0) colour = getComputedStyle(el).color;
      const have = live && !still() && !!audio.current?.bands(side, levels);
      // Held still, the wave rests at its line rather than on whatever frame it stopped at.
      if (!live || still()) shown.fill(0);
      for (let i = 0; i < BAND_COUNT; i++) {
        const target = have ? Math.max(0, Math.min(1, (levels[i]! - ROOM) / (1 - ROOM))) : 0;
        shown[i] = shown[i]! + (target - shown[i]!) * FOLLOW;
      }
      g.setTransform(dpr, 0, 0, dpr, 0, 0);
      g.clearRect(0, 0, w, h);
      g.fillStyle = colour;
      const cols = Math.floor(w / CELL), rows = Math.floor(h / CELL);
      const mid = rows / 2;
      for (let x = 0; x < cols; x++) {
        const t = x / (cols - 1);
        // The low bands carry the voice's body, so they sit in the middle and the highs at the ends.
        const pos = Math.abs(t - 0.5) * 2 * (BAND_COUNT - 1);
        const lo = Math.floor(pos), f = pos - lo;
        const band = shown[lo]! * (1 - f) + (shown[Math.min(lo + 1, BAND_COUNT - 1)] ?? 0) * f;
        const taper = Math.sin(Math.PI * t);
        // A square root lifts quiet speech off the line, so a voice at a normal level fills the card.
        const amp = (REST + Math.sqrt(band) * (1 - REST)) * taper;
        for (let y = 0; y < rows; y++) {
          const d = Math.abs(y + 0.5 - mid) / mid;
          if (d >= amp) continue;
          if (1 - d / amp > BAYER[(y % 4) * 4 + (x % 4)]!) g.fillRect(x * CELL, y * CELL, DOT, DOT);
        }
      }
      if (!still() && live) frame = requestAnimationFrame(() => draw(n + 1));
    };
    draw(0);
    const resume = () => { cancelAnimationFrame(frame); draw(0); };
    const quiet = new MutationObserver(resume);
    quiet.observe(document.documentElement, { attributes: true, attributeFilter: ["data-quiet", "data-mode", "style"] });
    return () => { cancelAnimationFrame(frame); quiet.disconnect(); };
  }, [audio, side, live]);
  return <canvas ref={canvas} className="voice-card-wave" data-side={side} aria-hidden="true" />;
}
