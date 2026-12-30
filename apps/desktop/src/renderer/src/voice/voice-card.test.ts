import { describe, expect, it } from "vitest";
import { STARTING } from "./VoiceView";
import { cardState, formatElapsed, nextCaptions, shownCaptions } from "./voice-card";
import type { VoiceSnapshot } from "./voice-session";

const at = (over: Partial<VoiceSnapshot>): VoiceSnapshot => ({ ...STARTING, ...over });
const free = { handsFree: true, waiting: null };

describe("cardState", () => {
  it("names each phase of the call in a word", () => {
    expect(cardState(at({}), free)).toEqual({ kind: "connecting", label: "Connecting" });
    expect(cardState(at({ phase: "listening" }), free)).toEqual({ kind: "listening", label: "Listening" });
    expect(cardState(at({ phase: "hearing" }), free)).toEqual({ kind: "listening", label: "Listening" });
    expect(cardState(at({ phase: "working" }), free)).toEqual({ kind: "thinking", label: "Thinking" });
    expect(cardState(at({ phase: "speaking" }), free)).toEqual({ kind: "speaking", label: "Speaking" });
  });

  it("says Muted only while nobody talks, since Realm still speaks with the mic off", () => {
    expect(cardState(at({ phase: "listening", muted: true }), free).kind).toBe("muted");
    // THE MUTANT: muted checked first. A reply being read reads "Muted".
    expect(cardState(at({ phase: "speaking", muted: true }), free).kind).toBe("speaking");
  });

  it("asks for a press when it does not listen on its own", () => {
    expect(cardState(at({ phase: "listening" }), { handsFree: false, waiting: null }).label).toBe("Hold Space to talk");
  });

  it("counts the speech model in while it downloads", () => {
    expect(cardState(at({ downloading: { progress: 0.42 } }), free).label).toBe("Getting the speech model 42%");
    expect(cardState(at({ downloading: { progress: null } }), free).label).toBe("Getting the speech model");
  });

  it("waits for the computer a spoken message is held for, rather than Thinking", () => {
    const waiting = { name: "Studio Mac", hostId: "h1", stopped: false };
    // THE MUTANT: working wins. The person waits on a Thinking that is really a computer that is off.
    expect(cardState(at({ phase: "working" }), { handsFree: true, waiting })).toEqual({ kind: "waiting", label: "Waiting for Studio Mac" });
    expect(cardState(at({ phase: "hearing" }), { handsFree: true, waiting }).kind).toBe("listening");
  });

  it("is an error with its reason once the call cannot go on", () => {
    expect(cardState(at({ phase: "unavailable", problem: "No microphone." }), free)).toEqual({ kind: "error", label: "Error", reason: "No microphone." });
    expect(cardState(at({ phase: "unavailable" }), free)).toMatchObject({ kind: "error", reason: "Voice mode stopped." });
  });
});

describe("formatElapsed", () => {
  it("is mm:ss under an hour and h:mm:ss past it", () => {
    expect(formatElapsed(0)).toBe("00:00");
    expect(formatElapsed(28_900)).toBe("00:28");
    expect(formatElapsed(61_000)).toBe("01:01");
    expect(formatElapsed(3_600_000 + 65_000)).toBe("1:01:05");
    expect(formatElapsed(-5)).toBe("00:00");
  });
});

describe("the caption lines", () => {
  const empty = { lines: [], heard: null, said: null };

  it("takes what was heard and each sentence said once, in order, keeping the last three", () => {
    let c = nextCaptions(empty, at({ phase: "working", heard: "What changed?" }));
    c = nextCaptions(c, at({ phase: "speaking", heard: "What changed?", said: "Two things." }));
    // THE MUTANT: no check against the last seen text. Every tick of the clock adds the line again.
    expect(nextCaptions(c, at({ phase: "speaking", heard: "What changed?", said: "Two things." }))).toBe(c);
    c = nextCaptions(c, at({ phase: "speaking", heard: "What changed?", said: "Search is faster." }));
    c = nextCaptions(c, at({ phase: "speaking", heard: "What changed?", said: "And the rebuild." }));
    expect(c.lines).toEqual([
      { who: "voice", text: "Two things." }, { who: "voice", text: "Search is faster." }, { who: "voice", text: "And the rebuild." },
    ]);
  });

  it("holds its place when the sentence clears between two", () => {
    const c = nextCaptions(empty, at({ phase: "speaking", said: "Two things." }));
    const quiet = nextCaptions(c, at({ phase: "listening", said: null }));
    expect(quiet).toBe(c);
  });

  it("ends on the words being heard, live, and ages the rest back from it", () => {
    const shown = shownCaptions([{ who: "you", text: "Hi" }, { who: "voice", text: "Hello." }], at({ phase: "hearing", partial: "what is" }));
    expect(shown.map((l) => [l.who, l.age, l.live])).toEqual([["you", 2, false], ["voice", 1, false], ["you", 0, true]]);
  });

  it("marks Realm's sentence live only while it is the one being said", () => {
    const lines = [{ who: "voice" as const, text: "Two things." }];
    expect(shownCaptions(lines, at({ phase: "speaking", said: "Two things." }))[0]!.live).toBe(true);
    expect(shownCaptions(lines, at({ phase: "listening" }))[0]!.live).toBe(false);
  });
});
