import { useEffect, useRef, useState } from "react";
import { cleanDictation } from "@realm/contracts";
import { WebVoiceAudio } from "./audio-io";
import { Dictation, type DictationEvents } from "./dictation";
import { desktopSpeechHelper } from "./protocol";
import { placeDictation, restoreRaw, type CleanedRecord } from "./dictation-draft";

export type DictationControl = { start(): Promise<void>; stop(): void; cancel(): void };

/** What the prompter needs to dictate: a way to listen. The tests hand in a fake. */
export type DictationPort = { open(events: DictationEvents): DictationControl };

/** Words being dictated: where they go, what has been heard so far, and how much of it is final.
 *  `fetching` while this Mac's speech model is still being downloaded, before anything is heard. */
type LiveDictation = { at: number; words: string; settled: number; fetching?: { progress: number | null } };

/** Words that have just landed, `start`–`end` in `draft`, the first `from` of them already in the
 *  typed ink. The prompter eases the rest into it. */
type LandedDictation = { draft: string; start: number; end: number; from: number };

export type DictationNote =
  | { kind: "cleaned" }
  | { kind: "problem"; text: string };

/**
 * Dictation in the prompter. The words being heard are not in the draft until dictation stops; the
 * prompter draws them at the caret meanwhile. Then the words land at the caret with their fillers
 * and stutters taken out (`cleanDictation`), and that clean-up can be taken back to exactly what
 * was heard for as long as the draft is the one it landed in: typing or sending ends that, and the
 * note with it.
 */
export function useDictation({ port, draft, onDraftChange, caret, select, level }: {
  port: DictationPort | null;
  draft: string;
  onDraftChange(text: string): void;
  /** Where the words go: the caret, never inside a chip. */
  caret(): number;
  /** Put the caret here once the draft has been painted. */
  select(at: number): void;
  /** The microphone's level each frame, 0–1 RMS. */
  level?(rms: number): void;
}) {
  const [live, setLive] = useState<LiveDictation | null>(null);
  const [cleaned, setCleaned] = useState<CleanedRecord | null>(null);
  const [note, setNote] = useState<DictationNote | null>(null);
  const [landed, setLanded] = useState<LandedDictation | null>(null);
  const settledNow = useRef(0);
  const levelNow = useRef(level);
  levelNow.current = level;
  const control = useRef<DictationControl | null>(null);
  const draftNow = useRef(draft);
  draftNow.current = draft;
  /** The draft the note was written about. */
  const noted = useRef<string | null>(null);

  useEffect(() => () => control.current?.cancel(), []);
  useEffect(() => {
    if (noted.current !== null && draft !== noted.current) { noted.current = null; setNote(null); setCleaned(null); }
    setLanded((l) => (l && l.draft !== draft ? null : l));
  }, [draft]);

  const show = (next: DictationNote, about: string) => { noted.current = about; setNote(next); };
  const dismiss = () => { noted.current = null; setNote(null); setCleaned(null); };

  /** Put `words` in the draft at `at`, the first `from` of them already final. */
  const land = (at: number, words: string, from: number) => {
    const placed = placeDictation(draftNow.current, at, words);
    setLive(null);
    setLanded({ draft: placed.text, start: placed.start, end: placed.end, from });
    onDraftChange(placed.text);
    select(placed.end);
    return placed;
  };

  const finish = (at: number, raw: string) => {
    control.current = null;
    const words = cleanDictation(raw);
    if (!words) { setLive(null); return; }
    // Cleaned words are new words: all of them settle. Unchanged ones keep what was already final.
    const placed = land(at, words, words === raw ? Math.min(settledNow.current, raw.length) : 0);
    if (words !== raw) {
      setCleaned({ draft: placed.text, start: placed.start, cleaned: words, raw });
      show({ kind: "cleaned" }, placed.text);
    }
  };

  const start = () => {
    if (!port || control.current) return;
    const at = caret();
    dismiss();
    setLanded(null);
    settledNow.current = 0;
    setLive({ at, words: "", settled: 0 });
    const c = port.open({
      partial: (words, settled) => {
        settledNow.current = settled;
        setLive((l) => (l ? { at: l.at, words, settled } : l));
      },
      fetching: (progress) => setLive((l) => (l ? { ...l, fetching: { progress } } : l)),
      level: (rms) => levelNow.current?.(rms),
      done: (raw) => finish(at, raw),
      problem: (message, heard) => {
        control.current = null;
        setLive(null);
        // What was heard lands as it was heard: a dictation that broke is not one to clean up.
        const about = heard ? land(at, heard, Math.min(settledNow.current, heard.length)).text : draftNow.current;
        show({ kind: "problem", text: message }, about);
      },
    });
    control.current = c;
    void c.start();
  };

  const stop = () => control.current?.stop();

  /** Swap the cleaned words back for what was heard. False when there is nothing to take back. */
  const undo = (): boolean => {
    if (!cleaned) return false;
    const back = restoreRaw(cleaned);
    dismiss();
    onDraftChange(back.text);
    select(back.end);
    return true;
  };

  return { live, landed, note, start, stop, undo, dismiss };
}

/** Dictation through this Mac's own recogniser, where this build has it. */
export function desktopDictation(microphone: () => string | null): DictationPort | null {
  const helper = desktopSpeechHelper();
  if (!helper) return null;
  return { open: (events) => new Dictation({ helper, audio: new WebVoiceAudio(microphone()), events }) };
}

/** The RMS a voice close to the microphone reaches: the mic's ring is at its full size here. */
const FULL_RMS = 0.2;

/**
 * The mic ring's size for this frame, 0–1, from the last one and the microphone's RMS: up at once
 * when the voice rises, down over a few frames when it falls, so the ring follows syllables without
 * flickering between them. The square root spreads a speaking voice's range across the ring.
 */
export function nextMicLevel(shown: number, rms: number): number {
  const target = Math.min(1, Math.sqrt(Math.max(0, rms) / FULL_RMS));
  return target >= shown ? target : shown + (target - shown) * 0.25;
}
