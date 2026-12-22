import { sessionEvent } from "@realm/contracts";
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { EGG_RUN_LABELS, PLAN_RUN_LABEL, RUN_LABELS, runLabelFor } from "./run-label";
import { ADDITIONAL_EGG_RUN_LABELS, ADDITIONAL_RUN_LABELS } from "./run-label-copy";
import { stampLabel } from "./timestamps";
import { Transcript } from "./Transcript";
import { reduceAll, type Block, type Transcript as TranscriptModel } from "./transcript-model";

afterEach(cleanup);

describe("the word a run wears", () => {
  it("is the same word every time it is asked for the same run", () => {
    // The whole point of seeding on the start time: the live label re-renders on every streaming
    // delta, and the settled line is rebuilt from the event log on every reload. A Math.random()
    // here would pass a snapshot test and still show the reader three different verbs per run.
    const seed = 1_756_900_000_123;
    const first = runLabelFor(seed);
    for (let i = 0; i < 50; i++) expect(runLabelFor(seed)).toEqual(first);
  });

  it("spreads across the list for starts a few milliseconds apart", () => {
    // Runs start whenever the user hits send, so consecutive seeds differ only in their low bits.
    // `seed % length` would walk the list in lockstep and every prompt of a session would step to
    // the next verb in order — recognisably a counter, not a surprise.
    const words = new Set(Array.from({ length: 40 }, (_, i) => runLabelFor(1_756_900_000_000 + i).present));
    expect(words.size).toBeGreaterThan(8);
  });

  it("does not walk the list in a fixed stride as prompts go by", () => {
    // The bar `seed % RUN_LABELS.length` clears the test above and still fails the user: prompts a
    // constant interval apart step a constant distance down the list, so a session's verbs arrive in
    // a visible marching order. Hashing first is what makes the sequence read as a shuffle.
    const at = (i: number) => RUN_LABELS.indexOf(runLabelFor(1_756_900_000_000 + i * 1_000));
    const deltas = Array.from({ length: 30 }, (_, i) => (at(i + 1) - at(i) + RUN_LABELS.length) % RUN_LABELS.length);
    expect(new Set(deltas).size).toBeGreaterThan(1);
  });

  it("pairs a present tense with the past tense of the SAME phrase", () => {
    // "Cooking…" must settle into "Cooked for 2m", not into some unrelated verb: the line is only
    // legible as the resolution of the shimmer the reader was already watching.
    expect(RUN_LABELS.length).toBeGreaterThan(0);
    for (const l of RUN_LABELS) {
      expect(l.present).not.toBe(l.past);
      // Multi-word labels ("Making things shake" → "Made things shake") keep their tail intact.
      expect(l.present.split(" ").slice(1)).toEqual(l.past.split(" ").slice(1));
    }
  });
});

describe("what an unlocked friend pack takes over", () => {
  const PACK = [
    { present: "Asking Alice", past: "Asked Alice" },
    { present: "Blaming Bob", past: "Blamed Bob" },
  ];

  it("takes the vocabulary over, so the house verbs stop showing up entirely", () => {
    /* THE mutant is the arrangement this replaced: the pack's lines joining the pool on a one-in-four
       roll, which spent three runs in four saying "Percolating" to a group that unlocked a pack to
       stop reading that. A single house verb in two thousand runs fails this. */
    for (let i = 0; i < 2_000; i++) {
      const label = runLabelFor(1_756_900_000_000 + i, undefined, true, PACK);
      expect(PACK, `seed +${i}`).toContain(label);
    }
  });

  it("uses every line in the pack rather than whichever one the roll favours", () => {
    const seen = new Set(Array.from({ length: 500 }, (_, i) => runLabelFor(1_756_900_000_000 + i, undefined, true, PACK).present));
    expect(seen).toEqual(new Set(PACK.map((l) => l.present)));
  });

  it("holds one line for the whole of a run, the way the house list does", () => {
    // Same reason as the house verbs: the shimmer re-renders on every delta and the settled line is
    // recomputed from the event log, so a name that re-rolled would resolve into a different friend.
    const seed = 1_756_900_000_123;
    const first = runLabelFor(seed, undefined, true, PACK);
    for (let i = 0; i < 50; i++) expect(runLabelFor(seed, undefined, true, PACK)).toEqual(first);
  });

  it("adds nothing at all with the eggs off", () => {
    // The switch is still the consent boundary. An unlocked pack is not a second way to turn the
    // feature on.
    for (let i = 0; i < 400; i++) {
      const label = runLabelFor(1_756_900_000_000 + i * 7, undefined, false, PACK);
      expect(PACK).not.toContain(label);
      expect(RUN_LABELS).toContain(label);
    }
  });

  it("hands the verbs back, unchanged, to a group that forgets the pack", () => {
    // Forgetting a pack is a thing Settings offers, so the state it returns to has to be the state
    // the switch alone gives — not a third arrangement that only exists after an unlock.
    for (let i = 0; i < 500; i++) {
      const seed = 1_756_900_000_000 + i * 37;
      expect(runLabelFor(seed, undefined, true, [])).toBe(runLabelFor(seed, undefined, true));
    }
  });

  it("does not put a name on a plan either, pack or no pack", () => {
    expect(runLabelFor(NAMED_SEED, "plan", true, PACK)).toBe(PLAN_RUN_LABEL);
  });

  it("ships no names of its own, which is what the packs are for", () => {
    /* Realm is open source; somebody's friends' nicknames are not Realm's to publish. THE mutant is
       a name typed back into this list "just as a default" — which would put it in the repository,
       in the app, and in every screenshot anyone takes. */
    for (const l of [...EGG_RUN_LABELS, ...RUN_LABELS]) {
      // The leading verb is capitalised on every label; a NAME shows up after it, which is where
      // "Summoning Mustafa" put one before the packs existed.
      const tail = l.present.split(" ").slice(1);
      expect(tail.filter((w) => /^[A-Z][a-z]{2,}$/.test(w)), l.present).toEqual([]);
    }
  });
});

describe("what a settled line may claim", () => {
  it("never says someone else took part in the turn", () => {
    /* The settled line is read as a record of the turn. THE mutant is "Got a second opinion", which
       read as a second model having reviewed the work, beside a run that consulted nobody. */
    const party = /\b(second opinion|review|consult|ask(ed|ing)? (a|an|the|someone)|group chat|team|colleague|friend|expert|human)/i;
    for (const l of [...RUN_LABELS, ...EGG_RUN_LABELS, PLAN_RUN_LABEL]) {
      expect(l.present, l.present).not.toMatch(party);
      expect(l.past, l.past).not.toMatch(party);
    }
  });
});

/** A start time the second roll lands a friend's name on. */
const NAMED_SEED = 1_756_900_000_000;

describe("the friends the switch lets in", () => {

  it("leaves the verb of every run it does NOT rename exactly where it was", () => {
    // THE longer-pool mutant: append the friends to RUN_LABELS instead of rolling a second time.
    // Every seed lands on a different entry the moment the pool grows — and the settled line is
    // recomputed from the event log rather than stored, so the whole transcript would take new
    // verbs as the switch moved, retelling turns that happened weeks ago.
    for (let i = 0; i < 500; i++) {
      const seed = 1_756_900_000_000 + i * 37;
      const on = runLabelFor(seed, undefined, true);
      if (EGG_RUN_LABELS.includes(on)) continue;
      expect(on).toBe(runLabelFor(seed));
    }
  });

  it("names someone about one run in four, which is what keeps it a surprise", () => {
    const runs = Array.from({ length: 2_000 }, (_, i) => runLabelFor(1_756_900_000_000 + i * 1_000, undefined, true));
    const named = runs.filter((l) => EGG_RUN_LABELS.includes(l)).length;
    expect(named / runs.length).toBeGreaterThan(0.15);
    expect(named / runs.length).toBeLessThan(0.35);
  });

  it("uses all five names rather than whichever one the roll happens to favour", () => {
    const seen = new Set(Array.from({ length: 2_000 }, (_, i) => runLabelFor(1_756_900_000_000 + i, undefined, true))
      .filter((l) => EGG_RUN_LABELS.includes(l)));
    expect(seen.size).toBe(EGG_RUN_LABELS.length);
  });

  it("pairs its tenses the way the house list does", () => {
    for (const l of EGG_RUN_LABELS) {
      expect(l.present).not.toBe(l.past);
      expect(l.present.split(" ").slice(1)).toEqual(l.past.split(" ").slice(1));
    }
  });

});

const model = (blocks: Block[], run: TranscriptModel["run"] = null): TranscriptModel =>
  ({ blocks, run, pendingPermissions: [], usage: { costUsd: 0, inputTokens: 0, outputTokens: 0, numTurns: 0 }, init: null, feedback: {}, summary: null, promptHint: null });

describe("the pool of 180 labels the second version adds", () => {
  it("ships the approved counts and a few exact pairs", () => {
    // run-labels-draft.md: 156 regular and 24 Easter egg rows. A dropped, merged or retyped row fails here.
    expect(ADDITIONAL_RUN_LABELS).toHaveLength(156);
    expect(ADDITIONAL_EGG_RUN_LABELS).toHaveLength(24);
    expect(ADDITIONAL_RUN_LABELS[0]).toEqual({ present: "Turning the knobs", past: "Turned the knobs" });
    expect(ADDITIONAL_RUN_LABELS).toContainEqual({ present: "Getting a grip", past: "Got a grip" });
    expect(ADDITIONAL_RUN_LABELS).toContainEqual({ present: "Letting it steep", past: "Let it steep" });
    expect(ADDITIONAL_RUN_LABELS.at(-1)).toEqual({ present: "Puzzling it out", past: "Puzzled it out" });
    expect(ADDITIONAL_EGG_RUN_LABELS.at(-1)).toEqual({ present: "Wringing out a cloud", past: "Wrung out a cloud" });
  });

  it("gives every label a past tense that keeps the tail of its present", () => {
    for (const l of [...ADDITIONAL_RUN_LABELS, ...ADDITIONAL_EGG_RUN_LABELS]) {
      expect(l.past, l.present).not.toBe(l.present);
      expect(l.past.split(" ").slice(1), l.present).toEqual(l.present.split(" ").slice(1));
    }
  });

  it("draws a new run from the new pool, and a pool-1 run from the old one", () => {
    const fresh = runLabelFor(NAMED_SEED, undefined, false, [], 2);
    const old = runLabelFor(NAMED_SEED, undefined, false, [], 1);
    expect(old).toEqual({ present: "Herding cats", past: "Herded cats" });
    expect([...RUN_LABELS, ...ADDITIONAL_RUN_LABELS]).toContainEqual(fresh);
    // Across a spread of starts the new pool reaches the added labels, and pool 1 never does.
    const starts = Array.from({ length: 200 }, (_, i) => NAMED_SEED + i * 7_919);
    expect(starts.some((t) => ADDITIONAL_RUN_LABELS.includes(runLabelFor(t, undefined, false, [], 2)))).toBe(true);
    expect(starts.some((t) => ADDITIONAL_RUN_LABELS.includes(runLabelFor(t, undefined, false, [], 1)))).toBe(false);
  });

  it("falls back to the first pool for a version this build does not know", () => {
    expect(runLabelFor(NAMED_SEED, undefined, false, [], 99)).toEqual(runLabelFor(NAMED_SEED, undefined, false, [], 1));
  });
});

describe("what the transcript says about the run", () => {

  it("shows a run recorded under the first pool the label and tense it always had", () => {
    const transcript = reduceAll([
      sessionEvent("status", { status: "running", runLabelPool: 1 }, NAMED_SEED),
      sessionEvent("status", { status: "idle" }, NAMED_SEED + 4_000),
    ]);
    render(<Transcript transcript={transcript} sessionStatus="idle" onDecide={() => {}} />);
    expect(screen.getByText("Herded cats for 4s")).toBeTruthy();
  });

  it("shows a run recorded under the second pool its new label while working and its past tense when done", () => {
    const start = sessionEvent("status", { status: "running", runLabelPool: 2 }, NAMED_SEED);
    const label = runLabelFor(NAMED_SEED, undefined, false, [], 2);
    const { rerender } = render(<Transcript transcript={reduceAll([start])} sessionStatus="running" onDecide={() => {}} />);
    expect(screen.getByText(`${label.present}…`)).toBeTruthy();
    rerender(<Transcript transcript={reduceAll([start, sessionEvent("status", { status: "idle" }, NAMED_SEED + 4_000)])} sessionStatus="idle" onDecide={() => {}} />);
    expect(screen.getByText(`${label.past} for 4s`)).toBeTruthy();
  });

  it.each([[false, "Herded cats for 4s"], [true, "Plotted for 4s"]] as const)(
    "keeps the exact settled label in a log without a pool version (eggs %s)",
    (eggs, settled) => {
      const transcript = reduceAll([
        sessionEvent("status", { status: "running" }, NAMED_SEED),
        sessionEvent("status", { status: "idle" }, NAMED_SEED + 4_000),
      ]);
      render(<Transcript transcript={transcript} eggs={eggs} sessionStatus="idle" onDecide={() => {}} />);
      expect(screen.getByText(settled)).toBeTruthy();
    },
  );

  it("settles into the same verb, past tense, with how long it took", () => {
    const startedAt = 1_756_900_000_123;
    render(<Transcript transcript={model([{ kind: "run", ms: 125_000, startedAt, ts: startedAt + 125_000 }])} sessionStatus="idle" onDecide={() => {}} />);
    // The pairing is the assertion: a settled line naming a different verb than the one that was on
    // screen a second ago reads as a message from somewhere else entirely.
    expect(screen.getByText(`${runLabelFor(startedAt).past} for 2m 5s`)).toBeTruthy();
    expect(document.querySelector(".msg-working")).toBeNull();
  });

  it("carries the switch to the line a run settles into, not only to the shimmer", () => {
    // THE dropped-argument mutant: pass the flag where the shimmer is and leave the settled call
    // reading the default. "Scheming…" would resolve into some other verb entirely a second later,
    // which reads as a line about a different run.
    const named = runLabelFor(NAMED_SEED, undefined, true);
    expect(EGG_RUN_LABELS).toContain(named);
    const { rerender } = render(<Transcript eggs sessionStatus="running" onDecide={() => {}}
      transcript={model([], { startedAt: NAMED_SEED, waitedMs: 0, waitingSince: null })} />);
    expect(document.querySelector(".msg-working")!.textContent).toBe(`${named.present}…`);
    rerender(<Transcript eggs sessionStatus="idle" onDecide={() => {}}
      transcript={model([{ kind: "run", ms: 4_000, startedAt: NAMED_SEED, ts: NAMED_SEED + 4_000 }])} />);
    expect(screen.getByText(`${named.past} for 4s`)).toBeTruthy();
  });

  it("says what it always said with the switch off", () => {
    render(<Transcript sessionStatus="idle" onDecide={() => {}}
      transcript={model([{ kind: "run", ms: 4_000, startedAt: NAMED_SEED, ts: NAMED_SEED + 4_000 }])} />);
    expect(screen.getByText(`${runLabelFor(NAMED_SEED).past} for 4s`)).toBeTruthy();
    expect(RUN_LABELS).toContain(runLabelFor(NAMED_SEED));
  });

  it("a thinking block says Thinking… only while it is the live end of a running turn, and Thought after", () => {
    const a = 1_756_900_000_000, b = 1_756_900_500_000;
    const think = (ts: number) => ({ kind: "thinking" as const, messageId: `t${ts}`, text: "hmm", ts });
    // An interrupted turn's open thinking block, between two finished runs. THE mutant: the fixed
    // "Thinking…", an ellipsis promising more from a turn that stopped long ago.
    const { rerender } = render(<Transcript sessionStatus="idle" onDecide={() => {}} transcript={model([
      { kind: "run", ms: 4_000, startedAt: a, ts: a + 4_000 }, think(a + 5_000),
      { kind: "run", ms: 9_000, startedAt: b, ts: b + 9_000 },
    ])} />);
    expect([...document.querySelectorAll(".thinking-toggle")].map((el) => el.textContent)).toEqual(["Thought"]);
    // While the turn runs and the block is its last word, it is still being written.
    rerender(<Transcript sessionStatus="running" onDecide={() => {}}
      transcript={model([think(b)], { startedAt: b, waitedMs: 0, waitingSince: null })} />);
    expect([...document.querySelectorAll(".thinking-toggle")].map((el) => el.textContent)).toEqual(["Thinking…"]);
  });

  it("keeps every run's line, so a scrolled-back turn still says what it cost", () => {
    const a = 1_756_900_000_000, b = 1_756_900_500_000;
    render(<Transcript sessionStatus="idle" onDecide={() => {}} transcript={model([
      { kind: "run", ms: 4_000, startedAt: a, ts: a + 4_000 },
      { kind: "run", ms: 9_000, startedAt: b, ts: b + 9_000 },
    ])} />);
    // The duration only — the finish time rides a span of its own beside it, which `textContent`
    // would otherwise fold into this string.
    expect([...document.querySelectorAll(".msg-run > span:first-child")].map((el) => el.textContent))
      .toEqual([`${runLabelFor(a).past} for 4s`, `${runLabelFor(b).past} for 9s`]);
    // And each line says WHEN it ended: a duration alone reads the same whether the run finished a
    // minute ago or last Tuesday.
    expect([...document.querySelectorAll(".msg-run-at")].map((el) => el.textContent))
      .toEqual([stampLabel(a + 4_000, Date.now()), stampLabel(b + 9_000, Date.now())]);
  });
});
