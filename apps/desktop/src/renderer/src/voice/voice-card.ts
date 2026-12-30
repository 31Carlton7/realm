import type { VoiceSnapshot } from "./voice-session";

/** A session on another computer whose spoken message is held there, not yet delivered. */
export type WaitingOn = { name: string; hostId: string; stopped: boolean };

export type CardState =
  | { kind: "connecting"; label: string }
  | { kind: "listening"; label: string }
  | { kind: "muted"; label: string }
  | { kind: "thinking"; label: string }
  | { kind: "speaking"; label: string }
  | { kind: "waiting"; label: string }
  | { kind: "error"; label: string; reason: string };

/** What the line under the name says, from the conversation's phase and where its words are. */
export function cardState(s: VoiceSnapshot, opts: { handsFree: boolean; waiting: WaitingOn | null }): CardState {
  if (s.phase === "unavailable") return { kind: "error", label: "Error", reason: s.problem ?? "Voice mode stopped." };
  if (s.phase === "starting") {
    if (!s.downloading) return { kind: "connecting", label: "Connecting" };
    const pct = s.downloading.progress === null ? "" : ` ${Math.round(s.downloading.progress * 100)}%`;
    return { kind: "connecting", label: `Getting the speech model${pct}` };
  }
  if (s.phase === "speaking") return { kind: "speaking", label: "Speaking" };
  if (s.phase === "hearing") return { kind: "listening", label: "Listening" };
  if (opts.waiting) return { kind: "waiting", label: `Waiting for ${opts.waiting.name}` };
  if (s.phase === "working") return { kind: "thinking", label: "Thinking" };
  if (s.muted) return { kind: "muted", label: "Muted" };
  return { kind: "listening", label: opts.handsFree ? "Listening" : "Hold Space to talk" };
}

/** The call's clock: m:ss under an hour, h:mm:ss past it, minutes always two digits. */
export function formatElapsed(ms: number): string {
  const total = Math.max(0, Math.floor(ms / 1000));
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const sec = String(total % 60).padStart(2, "0");
  return h > 0 ? `${h}:${String(m).padStart(2, "0")}:${sec}` : `${String(m).padStart(2, "0")}:${sec}`;
}

export type CaptionLine = { who: "you" | "voice"; text: string };

/** How many lines the card keeps, the newest last. */
export const CAPTION_LINES = 3;

/**
 * The conversation so far as the card shows it: each finished thing the person said, and each
 * sentence Realm said, in the order they happened. `heard` and `said` are the last of each already
 * taken, since a snapshot repeats them until they change.
 */
export function nextCaptions(
  prev: { lines: CaptionLine[]; heard: string | null; said: string | null },
  s: VoiceSnapshot,
): { lines: CaptionLine[]; heard: string | null; said: string | null } {
  let lines = prev.lines;
  if (s.heard && s.heard !== prev.heard) lines = [...lines, { who: "you", text: s.heard }];
  if (s.said && s.said !== prev.said) lines = [...lines, { who: "voice", text: s.said }];
  if (lines === prev.lines) return prev;
  return { lines: lines.slice(-CAPTION_LINES), heard: s.heard ?? prev.heard, said: s.said ?? prev.said };
}

/**
 * The lines on the card: the history, then the words being heard as they arrive. The line being
 * said or heard now is `live`; older ones count their age back from it, for the fade.
 */
export function shownCaptions(lines: CaptionLine[], s: VoiceSnapshot): (CaptionLine & { live: boolean; age: number })[] {
  const all: (CaptionLine & { live: boolean })[] = lines.map((l, i) => ({
    ...l, live: s.phase === "speaking" && l.who === "voice" && i === lines.length - 1 && l.text === s.said,
  }));
  if (s.phase === "hearing" && s.partial) all.push({ who: "you", text: s.partial, live: true });
  const kept = all.slice(-CAPTION_LINES);
  return kept.map((l, i) => ({ ...l, age: kept.length - 1 - i }));
}
