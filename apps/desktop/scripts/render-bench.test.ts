/**
 * What streaming an answer costs the renderer, per frame (PR C of the performance work).
 *
 *   RENDER_BENCH=1 pnpm --filter @realm/desktop exec vitest run --maxWorkers=1 scripts/render-bench.test.ts
 *
 * Streams a 24 KB or (RENDER_BENCH_KB=64) a 64 KB answer (`stream-corpus.ts`) in 60-character frames through the
 * transcript's Markdown renderer, the way the store's frame flush delivers it, and prints the mean
 * and the last frame's cost: a full render of the whole text every frame (what a build without
 * stream-blocks.ts does) against the block-by-block render. RENDER_BENCH_OUT writes the numbers as
 * JSON. Skipped unless RENDER_BENCH is set, so it never slows the test run.
 */
import fs from "node:fs";
import { describe, expect, it } from "vitest";
import { renderMarkdown } from "../src/renderer/src/panes/session/Markdown";
import { renderStreaming, type StreamCheckpoint } from "../src/renderer/src/panes/session/stream-blocks";
import { streamCorpus } from "../src/renderer/src/panes/session/stream-corpus";

const FRAME = 60;

/** A full render of a 64 KB answer every frame is over a thousand parses of up to 64 KB, more than
 *  jsdom's heap holds; that side times every SAMPLE-th frame, which spans the same lengths. */
const SAMPLE = 20;

function stream(text: string, split: boolean): { meanMs: number; lastMs: number; frames: number; html: string } {
  let checkpoint: StreamCheckpoint | null = null;
  let total = 0, last = 0, frames = 0, html = "";
  for (let end = FRAME, i = 0; end < text.length + FRAME; end += FRAME, i++) {
    const shown = text.slice(0, Math.min(end, text.length));
    if (!split && i % SAMPLE !== 0 && shown.length < text.length) continue;
    const t0 = performance.now();
    if (split) {
      const out = renderStreaming(shown, (s) => renderMarkdown(s), "bench", checkpoint);
      checkpoint = out.checkpoint;
      html = out.html;
    } else html = renderMarkdown(shown);
    last = performance.now() - t0;
    total += last;
    frames++;
  }
  return { meanMs: total / frames, lastMs: last, frames, html };
}

describe.runIf(process.env.RENDER_BENCH)("render bench", () => {
  it("streams 24 KB and 64 KB answers", () => {
    const results: Record<string, unknown> = {};
    // One size per run (RENDER_BENCH_KB, default 24): jsdom keeps every parsed document alive long
    // enough that both sizes in one process exhaust its heap.
    for (const kb of [Number(process.env.RENDER_BENCH_KB ?? 24)]) {
      const text = streamCorpus(kb * 1024);
      renderMarkdown(text); // warm the highlighter and the sanitizer
      const whole = stream(text, false);
      const split = stream(text, true);
      expect(split.html).toBe(whole.html);
      results[`${kb}KB`] = {
        frames: split.frames,
        full: { meanMs: +whole.meanMs.toFixed(2), lastMs: +whole.lastMs.toFixed(2), totalMs: Math.round(whole.meanMs * split.frames) },
        byBlock: { meanMs: +split.meanMs.toFixed(2), lastMs: +split.lastMs.toFixed(2), totalMs: Math.round(split.meanMs * split.frames) },
      };
    }
    console.log(`RESULT ${JSON.stringify(results)}`);
    if (process.env.RENDER_BENCH_OUT) fs.writeFileSync(process.env.RENDER_BENCH_OUT, JSON.stringify(results, null, 2));
  }, 600_000);
});
