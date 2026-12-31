import { Fragment, Schema, type Mark, type Node as PMNode } from "@tiptap/pm/model";

/**
 * The draft as a rich document, and the exact markdown it came from.
 *
 * The rich prompter edits this document, and the agent is sent its markdown, which has to be the
 * string the person typed: `serializeDraft(parseDraft(text)) === text` for every string. So the schema
 * is small and our own. A line of text, a quote and a fenced code block are blocks; inline code, bold
 * and italic are marks. Lists, headings, tables and links are not nodes at all: they stay the
 * characters as typed. Every marker a node hides (a fence line, a quote's `> `, a mark's backticks or
 * asterisks) is kept on the node or mark as an attribute, so nothing is ever re-spelled.
 *
 * A chip (a mention, a skill, a command, a picked element, a file, a link) is one inline atom that
 * carries the exact characters it stands for. The draft does not know what is a chip: the prompter
 * says so, as ranges of the markdown (`ChipRange`), read off the same runs its paint comes from.
 *
 * The prompter talks in offsets into that markdown (its `@` and `/` lists, chips, dictation), so the
 * walk that writes the markdown also records where each piece of it sits in the document, and
 * `DraftMap` reads offsets both ways off that one record.
 */
export const draftSchema = new Schema({
  nodes: {
    doc: { content: "block+" },
    line: {
      group: "block", content: "inline*",
      parseDOM: [{ tag: "p" }],
      toDOM: () => ["p", { class: "cr-line" }, 0],
    },
    /** `prefixes` holds the literal marker opening each line the quote spans (`> `, `>`, ` > `), in
     *  order. A line added inside the quote has none and is written with `> `. */
    quote: {
      group: "block", content: "block+", defining: true,
      attrs: { prefixes: { default: [] } },
      parseDOM: [{ tag: "blockquote" }],
      toDOM: () => ["blockquote", { class: "cr-quote" }, 0],
    },
    /** `open` is the whole opening fence line, `close` the whole closing one, or null for a fence never
     *  closed. `bare` tells "```\n```" (no line inside) from "```\n\n```" (one empty line). */
    code_block: {
      group: "block", content: "text*", marks: "", code: true, defining: true,
      attrs: { open: { default: "```" }, close: { default: "```" }, bare: { default: false } },
      parseDOM: [{ tag: "pre", preserveWhitespace: "full" }],
      toDOM: () => ["pre", { class: "cr-code-body" }, ["code", 0]],
    },
    /** `text` is the token as typed (`@review`, `@[Thread 10:42]`, a URL), `kind` the run it is. One
     *  place in the document, however long its markdown. */
    chip: {
      group: "inline", inline: true, atom: true, selectable: true, draggable: false,
      attrs: { text: { default: "" }, kind: { default: "element" } },
      parseDOM: [{ tag: "span[data-chip-text]", getAttrs: (el) => ({ text: el.getAttribute("data-chip-text"), kind: el.getAttribute("data-chip-kind") ?? "element" }) }],
      toDOM: (node) => ["span", { "data-chip-text": node.attrs.text, "data-chip-kind": node.attrs.kind }, node.attrs.text],
      leafText: (node) => node.attrs.text as string,
    },
    text: { group: "inline" },
  },
  /* Schema order is nesting order when two marks open together: code is always the innermost.
     `seam` is never written out. Two spans of one kind can meet with only hidden markers between them
     (`**a****b**`, or "`a`**`b`**"), and text nodes with equal marks merge; a different seam on each
     keeps them two spans, so each is written back with its own markers. Not inclusive: typing past a
     closing marker is plain text, as it is in the markdown. */
  marks: {
    bold: {
      attrs: { delim: { default: "**" }, seam: { default: 0 } }, inclusive: false,
      parseDOM: [{ tag: "strong" }, { tag: "b" }],
      toDOM: () => ["strong", 0],
    },
    italic: {
      attrs: { delim: { default: "*" }, seam: { default: 0 } }, inclusive: false,
      parseDOM: [{ tag: "em" }, { tag: "i" }],
      toDOM: () => ["em", 0],
    },
    code: {
      attrs: { ticks: { default: "`" }, seam: { default: 0 } }, inclusive: false, code: true,
      parseDOM: [{ tag: "code" }],
      toDOM: () => ["code", { class: "cr-inline-code" }, 0],
    },
  },
});

const { line: LINE, quote: QUOTE, code_block: CODE_BLOCK, chip: CHIP } = draftSchema.nodes;

/** A run of the markdown the prompter draws as a chip: `start` and `end` are offsets into it. */
export type ChipRange = { start: number; end: number; kind: string };
const MARK = draftSchema.marks;
const RANK = new Map(Object.values(MARK).map((type, i) => [type, i]));

/** An opening fence: up to three spaces, three or more backticks or tildes, and an info string that,
 *  after backticks, holds no backtick. */
const FENCE_RE = /^( {0,3})(`{3,}|~{3,})(.*)$/;
const CLOSE_RE = /^ {0,3}(`{3,}|~{3,})[ \t\r]*$/;
/** A quote's marker: up to three spaces, `>`, then one space or tab, or nothing more when the line
 *  ends or another `>` follows. `>word` stays literal text. */
const QUOTE_RE = /^ {0,3}>(?:[ \t]|(?=>)|(?=\r?$))/;

export function fenceOf(line: string): string | null {
  const m = FENCE_RE.exec(line);
  if (!m || (m[2]![0] === "`" && m[3]!.includes("`"))) return null;
  return m[2]!;
}

export function closesFence(line: string, fence: string): boolean {
  const m = CLOSE_RE.exec(line);
  return !!m && m[1]![0] === fence[0] && m[1]!.length >= fence.length;
}

/** The language a fence names: the first word of its info string. */
export function fenceLanguage(open: string): string {
  const m = FENCE_RE.exec(open);
  return m ? (m[3]!.trim().split(/\s+/)[0] ?? "") : "";
}

/** Quotes this deep are drawn; a marker further in stays the characters it is. Each level is a call
 *  inside the last, and a pasted line can hold thousands of `>`. */
const QUOTE_DEPTH = 16;

/** The draft as a document, with each of `chips` that lies whole in a line's text (never in code, nor
 *  across a marker) as one chip. */
export function parseDraft(text: string, chips: readonly ChipRange[] = []): PMNode {
  const lines: Line[] = [];
  let at = 0;
  for (const line of text.split("\n")) { lines.push({ text: line, at }); at += line.length + 1; }
  return draftSchema.nodes.doc!.create(null, parseBlocks(lines, 0, chips));
}

/** A line of the markdown and where its first character sits in it. */
type Line = { text: string; at: number };

function parseBlocks(all: Line[], depth: number, chips: readonly ChipRange[]): PMNode[] {
  const out: PMNode[] = [];
  const lines = all.map((l) => l.text);
  for (let i = 0; i < lines.length;) {
    const line = lines[i]!;
    const fence = fenceOf(line);
    if (fence) {
      let j = i + 1;
      while (j < lines.length && !closesFence(lines[j]!, fence)) j++;
      const body = lines.slice(i + 1, j);
      const text = body.join("\n");
      const close = j < lines.length ? lines[j]! : null;
      out.push(CODE_BLOCK!.create({ open: line, close, bare: body.length === 0 }, text ? draftSchema.text(text) : null));
      i = close === null ? j : j + 1;
      continue;
    }
    if (depth < QUOTE_DEPTH && QUOTE_RE.test(line)) {
      const prefixes: string[] = [];
      const inner: Line[] = [];
      for (let m: RegExpExecArray | null; i < lines.length && (m = QUOTE_RE.exec(lines[i]!)); i++) {
        prefixes.push(m[0]);
        inner.push({ text: lines[i]!.slice(m[0].length), at: all[i]!.at + m[0].length });
      }
      out.push(QUOTE!.create({ prefixes }, parseBlocks(inner, depth + 1, chips)));
      continue;
    }
    const at = all[i]!.at;
    const own = chips.filter((c) => c.start >= at && c.end <= at + line.length && c.end > c.start)
      .map((c) => ({ ...c, start: c.start - at, end: c.end - at }));
    out.push(LINE!.create(null, parseInline(line, own)));
    i++;
  }
  return out;
}

type Span = { from: number; to: number; open: number; close: number; mark: Mark };

/**
 * A line's text as marked text nodes. Code spans are found first, CommonMark's way: a run of
 * backticks pairs with the next run of exactly its length. Bold and italic are then found over the
 * line with every code span masked, so their markers never fall inside code but their content may
 * hold it. A span whose content is exactly one inner span keeps that inner one as literal text:
 * `**_a_**` and `_**a**_` would be the same document, and the markdown has to come back as typed.
 */
function parseInline(line: string, chipRanges: readonly ChipRange[] = []): PMNode[] {
  if (!line) return [];
  const spans: Span[] = [];
  const masked = line.split("");
  const code = codeSpans(line);
  for (const c of code) {
    spans.push({ from: c.from, to: c.to, open: c.ticks, close: c.ticks, mark: MARK.code!.create({ ticks: "`".repeat(c.ticks) }) });
    masked.fill("\u0001", c.from, c.to);
  }
  /* A chip never forms in code, and no marker inside one is read: its characters are one word. */
  const chips = chipRanges.filter((c) => !code.some((s) => c.start < s.to && c.end > s.from)).sort((a, b) => a.start - b.start)
    .filter((c, i, all) => i === 0 || c.start >= all[i - 1]!.end);
  for (const c of chips) masked.fill("\u0002", c.start, c.end);
  emphasis(masked.join(""), 0, line.length, ["bold", "italic"], spans);
  if (!spans.length && !chips.length) return [draftSchema.text(line)];
  spans.sort((a, b) => a.from - b.from);
  const seams = { bold: 0, italic: 0, code: 0 } as Record<string, number>;
  for (const s of spans) {
    const name = s.mark.type.name;
    s.mark = s.mark.type.create({ ...s.mark.attrs, seam: seams[name]! % 2 });
    seams[name]!++;
  }
  const hidden = new Uint8Array(line.length);
  const cover: Mark[][] = Array.from({ length: line.length }, () => []);
  for (const s of spans) {
    hidden.fill(1, s.from, s.from + s.open);
    hidden.fill(1, s.to - s.close, s.to);
    for (let k = s.from + s.open; k < s.to - s.close; k++) cover[k]!.push(s.mark);
  }
  const nodes: PMNode[] = [];
  let run = "";
  let runMarks: readonly Mark[] = [];
  let runKey = "";
  const chipAt = new Map(chips.map((c) => [c.start, c]));
  for (let k = 0; k < line.length; k++) {
    if (hidden[k]) continue;
    const chip = chipAt.get(k);
    if (chip) {
      if (run) { nodes.push(draftSchema.text(run, runMarks)); run = ""; }
      nodes.push(CHIP!.create({ text: line.slice(chip.start, chip.end), kind: chip.kind }, null, cover[k]!));
      k = chip.end - 1;
      continue;
    }
    const key = cover[k]!.map((m) => `${m.type.name}${m.attrs.seam}`).join();
    if (run && key !== runKey) { nodes.push(draftSchema.text(run, runMarks)); run = ""; }
    if (!run) { runKey = key; runMarks = cover[k]!; }
    run += line[k];
  }
  if (run) nodes.push(draftSchema.text(run, runMarks));
  return nodes;
}

function codeSpans(line: string): { from: number; to: number; ticks: number }[] {
  const runs: { at: number; len: number }[] = [];
  for (let i = 0; i < line.length;) {
    if (line[i] !== "`") { i++; continue; }
    let j = i;
    while (line[j] === "`") j++;
    runs.push({ at: i, len: j - i });
    i = j;
  }
  const out: { from: number; to: number; ticks: number }[] = [];
  for (let r = 0; r < runs.length;) {
    const open = runs[r]!;
    let c = r + 1;
    while (c < runs.length && runs[c]!.len !== open.len) c++;
    if (c < runs.length) { out.push({ from: open.at, to: runs[c]!.at + open.len, ticks: open.len }); r = c + 1; } else r++;
  }
  return out;
}

const SPACE = /\s/;
const WORD = /\w/;

function emphasis(m: string, from: number, to: number, kinds: ("bold" | "italic")[], spans: Span[]): void {
  const unclosed = new Set<string>();
  for (let i = from; i < to;) {
    let found: Span | null = null;
    for (const kind of kinds) if ((found = emphasisAt(m, i, from, to, kind, unclosed))) break;
    if (!found) { i++; continue; }
    const inner: Span[] = [];
    emphasis(m, found.from + found.open, found.to - found.close, kinds.filter((k) => k !== found!.mark.type.name), inner);
    spans.push(found, ...inner.filter((s) => s.from !== found!.from + found!.open || s.to !== found!.to - found!.close));
    i = found.to;
  }
}

/** `unclosed` holds the markers with no closer left in the range: one opener's search to the end
 *  answers for every later one, so a long line of openers is read once, not once each. */
function emphasisAt(m: string, i: number, from: number, to: number, kind: "bold" | "italic", unclosed: Set<string>): Span | null {
  const c = m[i];
  if (c !== "*" && c !== "_") return null;
  const n = kind === "bold" ? 2 : 1;
  const delim = c.repeat(n);
  if (unclosed.has(delim) || !m.startsWith(delim, i) || (i > from && m[i - 1] === c)) return null;
  const first = m[i + n];
  if (i + n >= to || first === undefined || first === c || SPACE.test(first)) return null;
  if (c === "_" && i > 0 && WORD.test(m[i - 1]!)) return null;
  for (let j = i + n + 1; j + n <= to; j++) {
    if (!m.startsWith(delim, j)) continue;
    const before = m[j - 1]!;
    if (SPACE.test(before) || before === c) continue;
    if (j + n < to && m[j + n] === c) continue;
    if (c === "_" && j + n < m.length && WORD.test(m[j + n]!)) continue;
    return { from: i, to: j + n, open: n, close: n, mark: MARK[kind]!.create({ delim }) };
  }
  unclosed.add(delim);
  return null;
}

/* ── Writing the markdown back, and where each piece of it sits ───────────────────────────── */

/**
 * One piece of the markdown. `pos >= 0` is visible text starting at that document position (a piece
 * of length 0 is a place the caret can be with nothing beside it); `pos < 0` is a hidden marker.
 * `marks` counts the marks over visible text, so a caret between two marked runs can tell the outside
 * of a marker from the inside.
 */
type Piece = { md: number; len: number; pos: number; marks: number; atom?: true };

/** How many document positions a visible piece spans: a chip is one, whatever its markdown. */
const span = (p: Piece) => (p.atom ? 1 : p.len);

type Walked = { text: string; pieces: Piece[] };

class Writer {
  text = "";
  pieces: Piece[] = [];
  started = false;
  visible(s: string, pos: number, marks: number) { this.pieces.push({ md: this.text.length, len: s.length, pos, marks }); this.text += s; }
  atom(s: string, pos: number, marks: number) { this.pieces.push({ md: this.text.length, len: s.length, pos, marks, atom: true }); this.text += s; }
  hidden(s: string) { if (s) { this.pieces.push({ md: this.text.length, len: s.length, pos: -1, marks: 0 }); this.text += s; } }
  /** A physical line begins: the newline before it, then each quote marker it sits inside. */
  line(prefix: (empty: boolean) => void, empty: boolean) {
    if (this.started) this.hidden("\n");
    this.started = true;
    prefix(empty);
  }
}

/** The block's own fence lines, or longer ones when a line of its code would close them early: code
 *  pasted into a block can hold a fence of its own. */
function fencesAround(node: PMNode): { open: string; close: string | null } {
  const { open, close } = node.attrs as { open: string; close: string | null };
  const fence = fenceOf(open)!;
  let longest = 0;
  for (const line of node.textContent.split("\n")) if (closesFence(line, fence)) longest = Math.max(longest, line.trim().length);
  if (!longest) return { open, close };
  const more = fence[0]!.repeat(longest + 1 - fence.length);
  const longer = (line: string) => line.replace(fence[0]!, fence[0]! + more);
  return { open: longer(open), close: close === null ? null : fence[0]!.repeat(longest + 1) };
}

type Prefix = (empty: boolean) => void;
const NO_PREFIX: Prefix = () => {};

function writeBlock(node: PMNode, pos: number, w: Writer, prefix: Prefix): void {
  if (node.type === LINE) {
    w.line(prefix, node.content.size === 0);
    writeInline(node, pos + 1, w);
  } else if (node.type === CODE_BLOCK) {
    const { bare } = node.attrs as { bare: boolean };
    const { open, close } = fencesAround(node);
    w.line(prefix, false);
    w.hidden(open);
    w.visible("", pos + 1, 0);
    const text = node.textContent;
    if (text || !bare) {
      let at = pos + 1;
      for (const body of text.split("\n")) {
        w.line(prefix, body === "");
        w.visible(body, at, 0);
        at += body.length + 1;
      }
    }
    if (close !== null) {
      w.line(prefix, close === "");
      w.hidden(close);
    }
  } else if (node.type === QUOTE) {
    const prefixes = node.attrs.prefixes as string[];
    let at = 0;
    const inner: Prefix = (empty) => {
      prefix(false);
      w.hidden(prefixes[at] ?? (empty ? ">" : "> "));
      at++;
    };
    node.forEach((child, offset) => writeBlock(child, pos + 1 + offset, w, inner));
  }
}

function delimOf(mark: Mark): string {
  return (mark.type === MARK.code ? mark.attrs.ticks : mark.attrs.delim) as string;
}

function writeInline(node: PMNode, start: number, w: Writer): void {
  w.visible("", start, 0);
  const kids: { node: PMNode; pos: number }[] = [];
  node.forEach((child, offset) => kids.push({ node: child, pos: start + offset }));
  const stack: Mark[] = [];
  kids.forEach(({ node: child, pos }, i) => {
    let keep = 0;
    while (keep < stack.length && stack[keep]!.isInSet(child.marks)) keep++;
    const closing = stack.length > keep;
    for (let j = stack.length - 1; j >= keep; j--) w.hidden(delimOf(stack[j]!));
    stack.length = keep;
    const opening = child.marks.filter((m) => !m.isInSet(stack));
    if (closing || opening.length) w.visible("", pos, keep);
    /* The mark that runs furthest opens first, so marks nest as they were written. */
    const reach = (m: Mark) => { let k = i; while (k < kids.length && m.isInSet(kids[k]!.node.marks)) k++; return k; };
    opening.sort((a, b) => reach(b) - reach(a) || RANK.get(a.type)! - RANK.get(b.type)!);
    for (const m of opening) { w.hidden(delimOf(m)); stack.push(m); }
    if (child.type === CHIP) w.atom(child.attrs.text as string, pos, stack.length);
    else w.visible(child.text ?? "", pos, stack.length);
  });
  for (let j = stack.length - 1; j >= 0; j--) w.hidden(delimOf(stack[j]!));
  w.visible("", start + node.content.size, 0);
}

/* A top-level block is written once and kept until the document replaces it: typing a letter
   rewrites only the block it lands in, whatever the draft's length. */
const written = new WeakMap<PMNode, Walked>();

function writeTop(node: PMNode): Walked {
  let done = written.get(node);
  if (!done) {
    const w = new Writer();
    writeBlock(node, 0, w, NO_PREFIX);
    done = { text: w.text, pieces: w.pieces };
    written.set(node, done);
  }
  return done;
}

export function serializeDraft(doc: PMNode | Fragment): string {
  const content = doc instanceof Fragment ? doc : doc.content;
  const parts: string[] = [];
  content.forEach((child) => parts.push(writeTop(child).text));
  return parts.join("\n");
}

/** The document and its markdown, with offsets read both ways. */
export class DraftMap {
  readonly text: string;
  private readonly pieces: Piece[] = [];
  /** Visible pieces only, in markdown order, for the reverse lookup. */
  private readonly places: Piece[];

  constructor(readonly doc: PMNode) {
    const parts: string[] = [];
    let md = 0;
    doc.forEach((child, offset) => {
      if (parts.length) { this.pieces.push({ md, len: 1, pos: -1, marks: 0 }); md += 1; }
      const done = writeTop(child);
      for (const p of done.pieces) this.pieces.push({ ...p, md: md + p.md, pos: p.pos < 0 ? -1 : p.pos + offset });
      parts.push(done.text);
      md += done.text.length;
    });
    this.text = parts.join("\n");
    this.places = this.pieces.filter((p) => p.pos >= 0);
  }

  /** The document position for a markdown offset. An offset inside a hidden marker or a chip goes to
   *  the nearer of the two places a caret can be on either side of it. */
  posAt(offset: number): number {
    const k = Math.max(0, Math.min(offset, this.text.length));
    const places = this.places;
    let lo = 0, hi = places.length - 1, after = places.length;
    while (lo <= hi) {
      const mid = (lo + hi) >> 1;
      if (places[mid]!.md + places[mid]!.len >= k) { after = mid; hi = mid - 1; } else lo = mid + 1;
    }
    const next = places[after];
    if (next && next.md <= k) {
      if (!next.atom) return next.pos + (k - next.md);
      return k - next.md <= next.md + next.len - k && k < next.md + next.len ? next.pos : next.pos + 1;
    }
    const prev = places[after - 1];
    if (!prev) return next ? next.pos : 1;
    if (!next) return prev.pos + span(prev);
    const end = prev.md + prev.len;
    return k - end <= next.md - k ? prev.pos + span(prev) : next.pos;
  }

  /** The markdown offset for a document position. Where markers sit between two runs of text, the
   *  caret is on the side with fewer marks: past a closing marker, before an opening one, which is
   *  where a letter typed there is written. */
  offsetAt(pos: number): number {
    let best: { md: number; marks: number } | null = null;
    let near: { md: number; dist: number } | null = null;
    for (const p of this.places) {
      if (p.pos <= pos && pos <= p.pos + span(p)) {
        const md = p.md + (p.atom ? (pos > p.pos ? p.len : 0) : pos - p.pos);
        if (!best || p.marks < best.marks || (p.marks === best.marks && md > best.md)) best = { md, marks: p.marks };
      } else if (!best) {
        const dist = pos < p.pos ? p.pos - pos : pos - (p.pos + span(p));
        if (!near || dist < near.dist) near = { md: pos < p.pos ? p.md : p.md + p.len, dist };
      }
    }
    return best?.md ?? near?.md ?? 0;
  }
}
