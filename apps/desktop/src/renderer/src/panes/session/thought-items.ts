import type { Block } from "./transcript-model";
import { standsAlone, type ToolNode, type TranscriptItem } from "./tool-group";

type ThinkingBlock = Extract<Block, { kind: "thinking" }>;

/** A thought and the calls it led to, drawn as one block whose title is the thought. `steps` is empty
 *  when the thought led straight to words or to another thought. Keyed on the thought, so the calls
 *  arriving under one already on screen join it rather than remounting it. */
export type ThoughtItem = { kind: "thought"; key: string; block: ThinkingBlock; steps: readonly ToolNode[] };

/** The log's items with each thought joined to what it led to. */
export type Joined<T> = T | TranscriptItem | ThoughtItem;

const NO_STEPS: readonly ToolNode[] = [];

/** Folds each thought together with the run, or the one call, that follows it directly. A call that
 *  stands alone (a sub-agent, a teammate, a drawn view) keeps its own line, and the thought before
 *  it is a thought with nothing under it. */
export function joinThoughts<T extends { kind: string; key: string }>(items: readonly (T | TranscriptItem)[]): Joined<T>[] {
  const out: Joined<T>[] = [];
  for (let i = 0; i < items.length; i++) {
    const item = items[i]!;
    if (item.kind !== "block" || (item as TranscriptItem & { kind: "block" }).block.kind !== "thinking") { out.push(item); continue; }
    const thought = item as TranscriptItem & { kind: "block" };
    const next = items[i + 1] as TranscriptItem | undefined;
    let steps = NO_STEPS;
    if (next?.kind === "group") steps = next.steps;
    else if (next?.kind === "block" && next.block.kind === "tool" && !standsAlone(next.block)) {
      steps = [{ key: next.key, block: next.block, nested: next.nested as ToolNode[] }];
    }
    if (steps !== NO_STEPS) i++;
    out.push({ kind: "thought", key: thought.key, block: thought.block as ThinkingBlock, steps });
  }
  return out;
}

/** Where a window of the log starts, moved back so it never opens between a thought and its run:
 *  a run whose first calls fall before `at` is drawn from the thought that leads it, or not moved. */
export function withItsThought(blocks: readonly Block[], at: number): number {
  let k = at;
  while (k > 0 && blocks[k]?.kind === "tool") k--;
  return k < at && blocks[k]?.kind === "thinking" ? k : at;
}
