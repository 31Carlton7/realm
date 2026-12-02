import { ADDITIONAL_EGG_RUN_LABELS, ADDITIONAL_RUN_LABELS } from "./run-label-copy";

/**
 * What a run is called while it works, and what it says once it is done.
 *
 * "Working…" was the same three syllables for every prompt of every session, which made the one
 * moving thing on screen the least interesting thing on it. Two rules keep the replacement from
 * being noise:
 *
 *  - one word per RUN, held for that run's whole life. A label that changed every few seconds would
 *    read as progress the session is not making;
 *  - the settled line reuses the SAME word in the past tense, so the reader watches "Cooking…"
 *    become "Cooked for 2m 14s" instead of meeting a stranger at the end of the wait.
 */
export type RunLabel = { present: string; past: string };

export const RUN_LABELS: readonly RunLabel[] = [
  { present: "Cooking", past: "Cooked" },
  { present: "Constructing", past: "Constructed" },
  { present: "Making things shake", past: "Made things shake" },
  { present: "Making magic happen", past: "Made magic happen" },
  { present: "Conjuring", past: "Conjured" },
  { present: "Tinkering", past: "Tinkered" },
  { present: "Noodling", past: "Noodled" },
  { present: "Percolating", past: "Percolated" },
  { present: "Wrangling", past: "Wrangled" },
  { present: "Brewing", past: "Brewed" },
  { present: "Assembling", past: "Assembled" },
  { present: "Spelunking", past: "Spelunked" },
  { present: "Finagling", past: "Finagled" },
  { present: "Whittling", past: "Whittled" },
  { present: "Untangling", past: "Untangled" },
  { present: "Sculpting", past: "Sculpted" },
  { present: "Summoning", past: "Summoned" },
  { present: "Herding cats", past: "Herded cats" },
  { present: "Riffing", past: "Riffed" },
  { present: "Marinating", past: "Marinated" },
  { present: "Plotting", past: "Plotted" },
  { present: "Simmering", past: "Simmered" },
];

/**
 * What the easter-egg switch gives someone who has not unlocked a friend pack.
 *
 * A separate list rather than more entries in `RUN_LABELS`, because the two are picked differently:
 * merging them into the pool above would change the roll for every run when the switch moved.
 * These are drawn on a second roll that leaves the first one's answer alone.
 *
 * NO NAMES HERE, and that is the rule rather than an accident. The lines that name real people live
 * in the sealed packs (`egg-pack.ts`) and arrive at runtime from a group that typed its own word —
 * Realm is open source, and somebody's friends' nicknames are not Realm's to publish. What is left
 * in the clear is what anyone would find funny without knowing anyone.
 *
 * NOR ANYONE ELSE AT WORK. A line under a finished turn is read as what happened in it, so a joke may
 * not claim a party the turn never had: "Got a second opinion" read as a second model having
 * reviewed the work, and "Consulted the group chat" as the work having been shown to people.
 */
export const EGG_RUN_LABELS: readonly RunLabel[] = [
  { present: "Scheming", past: "Schemed" },
  { present: "Plotting", past: "Plotted" },
  { present: "Conspiring", past: "Conspired" },
  { present: "Overthinking", past: "Overthought" },
  { present: "Doodling in the margins", past: "Doodled in the margins" },
];

// Keep each version's entries and order. The event log stores the version, and the index is hashed.
const RUN_LABEL_POOLS: Readonly<Partial<Record<number, { regular: readonly RunLabel[]; eggs: readonly RunLabel[] }>>> = {
  1: { regular: RUN_LABELS, eggs: EGG_RUN_LABELS },
  2: {
    regular: [...RUN_LABELS, ...ADDITIONAL_RUN_LABELS],
    eggs: [...EGG_RUN_LABELS, ...ADDITIONAL_EGG_RUN_LABELS],
  },
};

/**
 * What a run is called when the session is PLANNING.
 *
 * Plan mode looked exactly like every other run: a playful verb, then prose arriving in the
 * transcript. Nothing on the screen said the agent was working out what it would do rather than
 * doing it — which is the whole distinction the mode exists to draw, and the reason a plan lands as
 * a proposal to approve rather than as work already done. One fixed word, not one of the sixteen:
 * the labels above are colour, and this one is information.
 */
export const PLAN_RUN_LABEL: RunLabel = { present: "Planning", past: "Planned" };

/**
 * The label for a run, keyed on the millisecond it started.
 *
 * Deterministic, not random. A `Math.random()` here would re-roll on every re-render — and a
 * streaming run re-renders a dozen times a second — and the settled line, which is rebuilt from the
 * persisted event log on every reload, would name a different verb than the one the user actually
 * watched. Hashing the start time gives both for free: stable within a run, spread across runs.
 */
export function runLabelFor(
  startedAt: number, mode?: string, eggs = false, packLabels: readonly RunLabel[] = [], runLabelPool = 1,
): RunLabel {
  if (mode === "plan") return PLAN_RUN_LABEL;
  // xorshift-multiply (splittable-hash shape): ms timestamps one prompt apart differ only in their
  // low bits, and taking those modulo the list length directly would walk the list in order.
  let h = Math.trunc(startedAt) >>> 0;
  h = Math.imul(h ^ (h >>> 16), 0x45d9f3b) >>> 0;
  h = Math.imul(h ^ (h >>> 16), 0x45d9f3b) >>> 0;
  const spread = (h ^ (h >>> 16)) >>> 0;
  /* An unlocked pack takes the whole vocabulary, rather than a share of it. The names were the
     reason to unlock anything, and a group that typed its word and then watched three runs in four
     say "Percolating" got the generic app with a rare surprise in it instead of their app. The
     house verbs are what the pack replaces, so they step aside until the pack is forgotten —
     including the nameless egg lines, which were the switch's stand-in for names nobody had. */
  if (eggs && packLabels.length) return packLabels[spread % packLabels.length]!;
  // A third round rather than a slice of the second: the bits `spread` already spent on choosing the
  // verb are not independent of it, and reusing them would tie which runs get an egg to which
  // verb they would otherwise have had.
  const egg = Math.imul(spread ^ (spread >>> 16), 0x45d9f3b) >>> 0;
  /* With no pack unlocked there is nothing to name, so these stay one run in four: a joke that
     arrives every single time is the way the app talks, not an egg. */
  const pool = RUN_LABEL_POOLS[runLabelPool] ?? RUN_LABEL_POOLS[1]!;
  if (eggs && egg % 4 === 0) return pool.eggs[(egg >>> 2) % pool.eggs.length]!;
  return pool.regular[spread % pool.regular.length]!;
}
