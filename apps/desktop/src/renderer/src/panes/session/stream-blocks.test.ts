import { describe, expect, it } from "vitest";
import { renderMarkdown, renderMarkdownWithPaths } from "./Markdown";
import { renderStreaming, type StreamCheckpoint } from "./stream-blocks";
import { streamCorpus } from "./stream-corpus";

/** Streams `text` in `step`-character frames and checks every frame against a full render of the
 *  same text: the split may only change what a frame costs, never what it draws. */
function streamAndCompare(text: string, step: number, render: (s: string) => string): { frames: number; cached: number } {
  let checkpoint: StreamCheckpoint | null = null;
  let checked = 0;
  for (let end = step; end < text.length + step; end += step) {
    const shown = text.slice(0, Math.min(end, text.length));
    const out = renderStreaming(shown, render, "k", checkpoint);
    checkpoint = out.checkpoint;
    expect(out.html, `frame ending at ${shown.length}`).toBe(render(shown));
    checked++;
  }
  return { frames: checked, cached: checkpoint?.prefix.length ?? 0 };
}

describe("streaming Markdown by block", () => {
  it("draws every frame of a long answer exactly as a full render would", () => {
    const run = streamAndCompare(streamCorpus(6_000), 37, (s) => renderMarkdown(s));
    expect(run.frames).toBeGreaterThan(100);
    // Most of it was finished blocks by the end, rendered once: the split did happen.
    expect(run.cached).toBeGreaterThan(5_000);
  }, 30_000);

  it("does the same with file paths marked", () => {
    streamAndCompare(streamCorpus(3_000), 53, (s) => renderMarkdownWithPaths(s));
  }, 30_000);

  it("renders whole a message whose footnotes or reference links tie blocks together", () => {
    const text = "Para one.\n\nA note.[^1] and [a ref][r]\n\nLast\n\n[^1]: the note\n\n[r]: https://example.com";
    streamAndCompare(text, 7, (s) => renderMarkdown(s));
  });

  it("keeps a list that resumes after a blank line, and indented code, in one block", () => {
    streamAndCompare("- one\n\n- two\n\n    code\n\n    more code\n\ndone\n\n- three", 3, (s) => renderMarkdown(s));
  });

  it("keeps a loose ordered list whole while the next item's number arrives a digit at a time", () => {
    streamAndCompare("1. one\n\n2. two\n\n10. ten\n\nafter", 1, (s) => renderMarkdown(s));
  });

  it("keeps a bare display environment with a blank line inside it whole", () => {
    streamAndCompare("Then\n\n\\begin{align}\na = b\n\nc = d\n\\end{align}\n\nafter", 3, (s) => renderMarkdown(s));
  });

  it("starts over when the text no longer extends what it rendered", () => {
    const render = (s: string) => renderMarkdown(s);
    const first = renderStreaming("Hello\n\nworld", render, "k", null);
    expect(renderStreaming("Other\n\ntext", render, "k", first.checkpoint).html).toBe(render("Other\n\ntext"));
  });
});
