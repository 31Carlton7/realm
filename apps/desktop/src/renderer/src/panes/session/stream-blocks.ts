import { marked } from "marked";

/**
 * Renders a streaming message one top-level block at a time, so a frame re-parses only the block
 * still being written.
 *
 * A finished block's html is the same whether it is rendered alone or inside the whole message, as
 * long as nothing in the message ties blocks together. Footnotes, link reference definitions, display
 * math and raw HTML blocks can, so a message holding any of them is rendered whole every frame. The
 * caller renders the finished message whole once more, so what stays on screen is always a full
 * parse; this only decides what the frames before it cost.
 */
export type StreamCheckpoint = {
  /** The finished blocks' source, a prefix of every later text of the same message. */
  readonly prefix: string;
  /** Their rendered html. */
  readonly html: string;
  /** What the html was rendered with; a different renderer starts over. */
  readonly key: unknown;
};

const DOCUMENT_WIDE = /\[\^|^ {0,3}\[(?:\\[\s\S]|[^[\]\\])+\]:|^ {0,3}(?:\$\$|\\\[|\\begin\{)|^ {0,3}<[A-Za-z!?/]|\r/m;
// After a blank line these still belong to the block before it: indented content, another item of
// the same list, or a setext underline. A number with nothing after it yet may still become the next
// item of an ordered list.
const CONTINUES = /^(?:[ \t]|\n| {0,3}(?:[-*+]|\d{1,9}[.)])(?:[ \t]|$)| {0,3}\d{1,9}$| {0,3}(?:=+|-+)[ \t]*(?:\n|$))/;

/** Where the finished blocks at the start of `source` end: after the last blank line that is
 *  followed by a block nothing later can join back to it. 0 when no block has finished. */
export function finishedEnd(source: string): number {
  // marked-footnote puts a token of its own first, whose raw is not in the source.
  const tokens = marked.lexer(source).filter((t) => t.type !== "footnotes");
  let at = 0;
  let cut = 0;
  for (let i = 0; i < tokens.length; i++) {
    const t = tokens[i]!;
    at += t.raw.length;
    if (t.type !== "space" || i === tokens.length - 1) continue;
    if (!CONTINUES.test(source.slice(at, at + 16))) cut = at;
  }
  // The lexer's tokens must spell the source exactly for an offset into them to be one into it.
  return at === source.length ? cut : 0;
}

/** The html of `text`, re-rendering only what follows the checkpoint's finished blocks, and the
 *  checkpoint to pass with the next, longer text of the same message. */
export function renderStreaming(
  text: string, render: (source: string) => string, key: unknown, from: StreamCheckpoint | null,
): { html: string; checkpoint: StreamCheckpoint | null } {
  const start = from && from.key === key && text.startsWith(from.prefix) ? from : { prefix: "", html: "", key };
  const rest = text.slice(start.prefix.length);
  if (DOCUMENT_WIDE.test(rest)) return { html: render(text), checkpoint: null };
  const cut = finishedEnd(rest);
  const next = cut === 0 ? start : { prefix: start.prefix + rest.slice(0, cut), html: start.html + render(rest.slice(0, cut)), key };
  return { html: next.html + render(text.slice(next.prefix.length)), checkpoint: next };
}
