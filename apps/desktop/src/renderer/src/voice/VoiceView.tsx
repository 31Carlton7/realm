import { AGENT_META } from "@realm/contracts";
import { Icon, TeammateIcon } from "@realm/ui";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import type { StoreApi } from "zustand";
import { SpaceTile } from "../components/SpaceIcon";
import { prefersReducedMotion } from "../reduced-motion";
import { useApp, useAppStore, type AppState } from "../state/store";
import { WebConversationAudio, type ConversationAudio } from "./audio-io";
import { desktopSpeechHelper } from "./protocol";
import { VoiceSession, type VoiceSessionPort, type VoiceSnapshot } from "./voice-session";

/** The session voice mode talks to, read from the store as it changes. */
function sessionPort(store: StoreApi<AppState>, id: string): VoiceSessionPort {
  const get = () => store.getState();
  return {
    transcript: () => get().transcripts[id]?.t ?? null,
    busy: () => {
      const status = get().sessionStatus[id] ?? get().sessions[id]?.status;
      return status === "running" || status === "waiting_permission";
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

/** What the line under the bars says, by phase. */
function stateLine(s: VoiceSnapshot, handsFree: boolean, name: string): string {
  switch (s.phase) {
    case "starting":
      if (!s.downloading) return "Starting…";
      return `Getting this Mac's speech model…${s.downloading.progress === null ? "" : ` ${Math.round(s.downloading.progress * 100)}%`}`;
    case "hearing": return "Listening";
    case "listening": return s.muted ? "Muted. Hold Space to talk" : handsFree ? "Listening" : "Hold Space to talk";
    case "speaking": return `${name} is speaking`;
    case "working": return `${name} is working`;
    case "unavailable": return "Voice mode is off";
  }
}

/**
 * Voice mode: a conversation with one session (a teammate's chat is its session) over the whole
 * window. Its words go into the session as the person's own messages, marked as spoken, and its
 * replies are read back; the transcript under it keeps all of it.
 *
 * It replaces what it covers rather than sitting on it (design.md): the browser views step aside and
 * the window's chords stand down. Escape stops Realm talking or the agent working, and leaves only
 * when there is nothing to stop.
 */
export function VoiceView() {
  const voice = useApp((s) => s.voice);
  if (!voice) return null;
  return <VoiceWindow key={voice.sessionId} sessionId={voice.sessionId} held={voice.held} />;
}

/** Once the view has faded in over it, the window under it stops painting. */
const hideWindow = () => { document.body.dataset["voiceMode"] = ""; };

function VoiceWindow({ sessionId, held }: { sessionId: string; held: boolean }) {
  const store = useAppStore();
  const session = useApp((s) => s.sessions[sessionId]);
  const teammate = useApp((s) => (session ? s.teammates[session.spaceId]?.find((t) => t.homeSessionId === sessionId) ?? null : null));
  const space = useApp((s) => (session ? s.spaces.find((sp) => sp.id === session.spaceId) : undefined));
  const handsFree = useApp((s) => s.voicePrefs.handsFree);
  const closeVoice = useApp((s) => s.closeVoice);
  // Who answers, in the line under the bars, and what the conversation is, in the head: a teammate is
  // both; a session is its title, answered by its agent.
  const name = teammate?.name ?? (session ? AGENT_META[session.agentKind].label : "The agent");
  const title = teammate?.name ?? (session?.title.trim() || name);
  const [snap, setSnap] = useState<VoiceSnapshot>(STARTING);
  const ctl = useRef<VoiceSession | null>(null);
  const audio = useRef<ConversationAudio | null>(null);
  const root = useRef<HTMLDivElement>(null);
  /* The press on the prompter's button is still down, and its release ends the turn. */
  const stillHeld = useRef(held);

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
    const talk = new VoiceSession({ helper, audio: io, session: sessionPort(store, sessionId), agentName: name, prefs: () => store.getState().voicePrefs });
    audio.current = io;
    ctl.current = talk;
    const off = talk.subscribe(() => setSnap(talk.state));
    void talk.start().then(() => { if (stillHeld.current) talk.press(); });
    return () => { off(); talk.stop(); ctl.current = null; audio.current = null; };
    // The conversation is this session's for as long as the view is up: a teammate renamed under it
    // does not restart the microphone.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [store, sessionId]);

  useEffect(() => {
    if (!held) return;
    const up = () => { stillHeld.current = false; ctl.current?.release(); };
    window.addEventListener("pointerup", up, { once: true });
    return () => window.removeEventListener("pointerup", up);
  }, [held]);

  useEffect(() => {
    const back = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    root.current?.focus();
    for (const v of Array.from(document.querySelectorAll<HTMLVideoElement>(".app video"))) v.pause();
    return () => {
      // The window under it is hidden, and takes no focus, until the mark goes.
      delete document.body.dataset["voiceMode"];
      if (back?.isConnected) back.focus();
    };
  }, []);
  useEffect(() => { if (prefersReducedMotion()) hideWindow(); }, []);

  /* A surface opened over the window (⌘K, a sheet, a page) would open under this one, unseen. It is
     the newer thing asked for, so voice mode ends, as the media viewer does. */
  const others = useApp((s) => [s.paletteOpen, s.spacesOpen, s.sheet?.kind ?? "", s.pageOverlay?.kind ?? "", s.quickChat?.sessionId ?? "", s.viewer?.look ?? ""].join("|"));
  const opened = useRef(others);
  useEffect(() => { if (others !== opened.current) closeVoice(); }, [others, closeVoice]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const vs = ctl.current;
      if (e.key === "Escape") {
        e.preventDefault();
        e.stopPropagation();
        // One press is one step: its keyup must not close what its keydown stopped.
        if (e.type === "keyup") return;
        if (vs && (vs.speaking() || store.getState().sessionStatus[sessionId] === "running" || store.getState().sessionStatus[sessionId] === "waiting_permission")) void vs.interrupt();
        else closeVoice();
        return;
      }
      if (e.key === " " && !e.metaKey && !e.ctrlKey && !e.altKey) {
        // Tabbed to, a button is what Space presses. Talk is held, by either.
        if (e.target instanceof HTMLButtonElement && !e.target.matches("[data-hold]")) return;
        e.preventDefault();
        e.stopPropagation();
        if (e.type === "keydown" && !e.repeat) vs?.press();
        else if (e.type === "keyup") { stillHeld.current = false; vs?.release(); }
        return;
      }
      if (e.type === "keydown" && e.key.toLowerCase() === "m" && !e.metaKey && !e.ctrlKey && !e.altKey) {
        e.preventDefault();
        if (!e.repeat) vs?.setMuted(!vs.state.muted);
      }
    };
    window.addEventListener("keydown", onKey, true);
    window.addEventListener("keyup", onKey, true);
    // A key let go in another app never reports its keyup here.
    const letGo = () => { stillHeld.current = false; ctl.current?.release(); };
    window.addEventListener("blur", letGo);
    return () => {
      window.removeEventListener("keydown", onKey, true);
      window.removeEventListener("keyup", onKey, true);
      window.removeEventListener("blur", letGo);
    };
  }, [store, sessionId, closeVoice]);

  const vs = ctl.current;
  // Whose voice the bars follow: Realm's while it talks, the person's the rest of the time.
  const side = snap.phase === "speaking" ? "realm" : "mine";
  const caption = captionOf(snap);
  return createPortal(
    <div ref={root} className="voice-view" role="dialog" aria-modal="true" aria-label={`Voice with ${title}`} tabIndex={-1} data-phase={snap.phase}
      onAnimationEnd={(e) => { if (e.target === e.currentTarget) hideWindow(); }}>
      <div className="voice-head">
        {teammate ? (
          <span className="voice-who"><TeammateIcon icon={teammate.icon} size={20} lead={teammate.lead} /><span className="voice-name">{title}</span></span>
        ) : (
          <span className="voice-who">
            {space && (
              <>
                <SpaceTile icon={space.icon} color={space.color} size={18} glyph={12} />
                <span className="voice-space-name">{space.name}</span>
                <Icon name="chevronRight" size={14} className="voice-crumb-sep" />
              </>
            )}
            <span className="voice-name">{title}</span>
          </span>
        )}
      </div>
      <div className="voice-stage">
        <Bars audio={audio} side={side} live={snap.phase !== "starting" && snap.phase !== "unavailable" && !(side === "mine" && snap.muted && !snap.held)} />
        <Caption text={caption.text} tone={caption.tone} fromEnd={snap.phase === "hearing"} />
        <p className="voice-state" role={snap.problem ? "alert" : "status"}>
          {snap.problem ?? stateLine(snap, handsFree, name)}
        </p>
        {snap.microphoneDenied && (
          <button type="button" className="btn" onClick={() => void window.realm?.permissions?.openSettings("microphone")}>Open Microphone settings</button>
        )}
      </div>
      <VoiceControls snap={snap} ready={!!vs} onMute={() => vs?.setMuted(!snap.muted)} onStop={() => void vs?.interrupt()}
        onPress={() => vs?.press()} onRelease={() => vs?.release()} onEnd={closeVoice} />
    </div>,
    document.body,
  );
}

/**
 * The foot: Mute, Talk (Stop while Realm speaks or works) and End, each a disc with its word under
 * it. Mute's glyph is the microphone's state now: a mic while it hears, a struck mic on a filled disc
 * while it does not. End is the one disc in the danger fill, as a call's way out is.
 */
export function VoiceControls({ snap, ready, onMute, onStop, onPress, onRelease, onEnd }: {
  snap: VoiceSnapshot; ready: boolean;
  onMute: () => void; onStop: () => void; onPress: () => void; onRelease: () => void; onEnd: () => void;
}) {
  const off = !ready || snap.phase === "unavailable";
  const canStop = snap.phase === "speaking" || snap.phase === "working";
  return (
    // A click leaves the focus where it was, so Space goes on being Talk.
    <div className="voice-controls" onMouseDown={(e) => e.preventDefault()}>
      <button type="button" className="voice-key" data-on={snap.muted || undefined} disabled={off}
        title={snap.muted ? "Unmute (M)" : "Mute (M)"} onClick={onMute}>
        <span className="voice-disc"><Icon name={snap.muted ? "micOff" : "mic"} size={20} /></span>
        <span className="voice-key-label">{snap.muted ? "Unmute" : "Mute"}</span>
      </button>
      {canStop ? (
        <button type="button" className="voice-key" data-key="talk" title="Stop (Esc)" onClick={onStop}>
          {/* off-ladder: sized by its 64px disc. */}
          <span className="voice-disc"><Icon name="stop" size={24} /></span>
          <span className="voice-key-label">Stop</span>
        </button>
      ) : (
        <button type="button" className="voice-key" data-key="talk" data-hold data-held={snap.held || undefined} disabled={off}
          title="Hold to talk (hold Space)"
          onPointerDown={(e) => { e.currentTarget.setPointerCapture(e.pointerId); onPress(); }}
          onPointerUp={onRelease} onPointerCancel={onRelease}
          onKeyDown={(e) => { if (e.key === "Enter") onPress(); }} onKeyUp={(e) => { if (e.key === "Enter") onRelease(); }}>
          {/* off-ladder: sized by its 64px disc. */}
          <span className="voice-disc"><Icon name="voiceWave" size={24} /></span>
          <span className="voice-key-label">Talk</span>
        </button>
      )}
      <button type="button" className="voice-key" data-key="end" aria-label="End voice mode" title="End voice mode" onClick={onEnd}>
        <span className="voice-disc"><Icon name="callEnd" size={20} /></span>
        <span className="voice-key-label">End</span>
      </button>
    </div>
  );
}

/** The words under the bars: what is being heard as it is heard, what was asked while the agent works
 *  on it, then the sentence Realm is saying as the speakers say it. Nothing while it only listens. */
export function captionOf(s: VoiceSnapshot): { text: string; tone: "live" | "quiet" } {
  if (s.phase === "hearing") return { text: s.partial, tone: "live" };
  if (s.phase === "speaking" && s.said) return { text: s.said, tone: "live" };
  if (s.phase === "working" || s.phase === "speaking") return { text: s.heard ?? "", tone: "quiet" };
  return { text: "", tone: "quiet" };
}

/**
 * The caption, held to three lines. Words being heard keep their newest line in view and lose the
 * oldest off the top; a sentence being said keeps its start and runs off the foot. Either way the
 * clipped edge dissolves rather than cutting a line in half, and only when something is clipped.
 */
function Caption({ text, tone, fromEnd }: { text: string; tone: "live" | "quiet"; fromEnd: boolean }) {
  const box = useRef<HTMLParagraphElement>(null);
  useLayoutEffect(() => {
    const el = box.current;
    if (el) el.toggleAttribute("data-clipped", el.scrollHeight > el.clientHeight + 1);
  }, [text, fromEnd]);
  return (
    <p ref={box} className="voice-caption" data-selectable data-tone={tone} data-from-end={fromEnd || undefined} hidden={!text} aria-live="polite">
      <span>{text}</span>
    </p>
  );
}

/** How many bars, and how far a bar's height follows a new reading each frame (the rest is the last
 *  frame's): enough to move with each syllable without flickering. */
const BAR_COUNT = 5;
const FOLLOW = 0.35;
const ROOM = 0.3;

/**
 * The voice that is talking, as a few bars across the speech range: the person's in ink while Realm
 * listens, Realm's in the accent while it talks. A frame loop is outside the stylesheet's motion
 * rules, so it re-applies them itself: under Reduce motion, Low power or an unfocused window it stops
 * and holds the bars at rest, and the line under it still says everything the motion did. It keeps
 * drawing in a window idle for input, because in voice mode the microphone is the input.
 */
function Bars({ audio, side, live }: { audio: { current: ConversationAudio | null }; side: "mine" | "realm"; live: boolean }) {
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const bars = Array.from(box.current?.children ?? []) as HTMLElement[];
    const levels = new Float32Array(BAR_COUNT);
    const shown = new Float32Array(BAR_COUNT);
    let frame = 0;
    const still = () => prefersReducedMotion() || ["always", "unfocused"].includes(document.documentElement.getAttribute("data-quiet") ?? "");
    const draw = () => {
      const have = live && !still() && !!audio.current?.bands(side, levels);
      for (let i = 0; i < BAR_COUNT; i++) {
        // The middle bars carry the voice's body; the outer ones its edges. Order the bands from the
        // centre out so the shape stays a voice's rather than a spectrum's slope.
        const band = [2, 1, 0, 3, 4][i]!;
        // The analyser's quietest third is the room; a bar starts to rise above it.
        const target = have ? Math.max(0, Math.min(1, (levels[band]! - ROOM) / (1 - ROOM))) : 0;
        shown[i] = shown[i]! + (target - shown[i]!) * FOLLOW;
        bars[i]?.style.setProperty("--level", shown[i]!.toFixed(3));
      }
      if (!still()) frame = requestAnimationFrame(draw);
    };
    draw();
    const resume = () => { cancelAnimationFrame(frame); draw(); };
    const quiet = new MutationObserver(resume);
    quiet.observe(document.documentElement, { attributes: true, attributeFilter: ["data-quiet"] });
    return () => { cancelAnimationFrame(frame); quiet.disconnect(); };
  }, [audio, side, live]);
  return (
    <div ref={box} className="voice-bars" data-side={side} aria-hidden="true">
      {Array.from({ length: BAR_COUNT }, (_, i) => <span key={i} />)}
    </div>
  );
}
