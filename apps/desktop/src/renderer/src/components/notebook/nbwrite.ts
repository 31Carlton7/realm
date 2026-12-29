import type { NotebookOutput } from "@realm/contracts";

/**
 * Changes to an `.ipynb` written the way Jupyter writes it (`nbformat.writes`: `json.dumps` with
 * `indent=1`, `sort_keys=True`, `ensure_ascii=False`, multiline strings as arrays of lines), so a
 * file Jupyter saved and Realm then ran diffs by its outputs alone.
 *
 * Only the values that change are rewritten, in place in the file's own text: every other cell, the
 * notebook's metadata and the rest of a changed cell stay byte for byte as they were, whatever wrote
 * them.
 */

/** What to change in one cell, by the id the page knows it by. */
export type CellEdit = {
  source?: string;
  /** A finished run: the count and the outputs it leaves in a code cell. */
  run?: { count: number | null; outputs: readonly NotebookOutput[] };
};

/** Python's `str.splitlines(keepends=True)`, which nbformat splits multiline strings with. */
const LINE = /[^\n\r\v\f\x1c-\x1e\x85\u2028\u2029]*(?:\r\n|[\n\r\v\f\x1c-\x1e\x85\u2028\u2029])|[^\n\r\v\f\x1c-\x1e\x85\u2028\u2029]+$/g;
export const splitLines = (text: string): string[] => text.match(LINE) ?? [];

/** The data nbformat keeps as lines besides `text/*` (`_non_text_split_mimes`). */
const SPLIT_MIMES = new Set(["application/javascript", "image/svg+xml"]);

const joined = (v: unknown): unknown => (Array.isArray(v) && v.every((s) => typeof s === "string") ? v.join("") : v);
const asLines = (v: unknown): unknown => {
  const text = joined(v);
  return typeof text === "string" ? splitLines(text) : v;
};

/**
 * A run's outputs as a Jupyter frontend saves them: a stream written in many pieces is one output, as
 * long as nothing else came between, and every multiline string is its lines.
 */
export function savedOutputs(outputs: readonly NotebookOutput[]): Record<string, unknown>[] {
  const merged: Record<string, unknown>[] = [];
  for (const output of outputs) {
    const last = merged.at(-1);
    if (output.output_type === "stream" && last?.output_type === "stream" && last.name === output.name) {
      last.text = `${joined(last.text) as string}${joined(output.text) as string}`;
    } else merged.push({ ...output });
  }
  return merged.map((o) => {
    if (o.output_type === "stream") return { ...o, text: asLines(o.text) };
    if ((o.output_type === "display_data" || o.output_type === "execute_result") && o.data && typeof o.data === "object") {
      const data = Object.fromEntries(Object.entries(o.data as Record<string, unknown>)
        .map(([mime, v]) => [mime, mime.startsWith("text/") || SPLIT_MIMES.has(mime) ? asLines(v) : v]));
      return { ...o, data };
    }
    return o;
  });
}

/** `json.dumps(value, sort_keys=True, indent=…, ensure_ascii=False)` for a value whose first line
 *  sits `level` indents in. No indent is a file written compact, and its values stay compact. */
export function jupyterJson(value: unknown, indent: string | null, level = 0): string {
  if (indent === null) return JSON.stringify(sorted(value));
  const pad = (n: number) => indent.repeat(n);
  const write = (v: unknown, depth: number): string => {
    if (Array.isArray(v)) {
      if (v.length === 0) return "[]";
      return `[\n${v.map((item) => pad(depth + 1) + write(item, depth + 1)).join(",\n")}\n${pad(depth)}]`;
    }
    if (v !== null && typeof v === "object") {
      const keys = Object.keys(v).filter((k) => (v as Record<string, unknown>)[k] !== undefined).sort();
      if (keys.length === 0) return "{}";
      return `{\n${keys.map((k) => `${pad(depth + 1)}${JSON.stringify(k)}: ${write((v as Record<string, unknown>)[k], depth + 1)}`).join(",\n")}\n${pad(depth)}}`;
    }
    return JSON.stringify(v ?? null);
  };
  return write(value, level);
}

function sorted(v: unknown): unknown {
  if (Array.isArray(v)) return v.map(sorted);
  if (v === null || typeof v !== "object") return v;
  return Object.fromEntries(Object.keys(v).sort().map((k) => [k, sorted((v as Record<string, unknown>)[k])]));
}

/* ── Where things are in the file's text ─────────────────────────────────── */

type Span = { start: number; end: number };
type Entry = { key: string; value: Span };

/** Reads the file's structure as offsets into it, without building its values: a notebook can be
 *  tens of megabytes of base64, and only the cells' own keys are wanted. */
class Scan {
  i = 0;
  constructor(readonly text: string) {}

  ws(): void {
    while (this.i < this.text.length && " \t\n\r".includes(this.text[this.i]!)) this.i++;
  }

  string(): Span {
    const start = this.i;
    if (this.text[start] !== '"') throw new Error("string expected");
    let j = start + 1;
    for (;;) {
      const quote = this.text.indexOf('"', j);
      if (quote < 0) throw new Error("unterminated string");
      let slashes = 0;
      for (let k = quote - 1; this.text[k] === "\\"; k--) slashes++;
      j = quote + 1;
      if (slashes % 2 === 0) break;
    }
    this.i = j;
    return { start, end: j };
  }

  value(): Span {
    this.ws();
    const start = this.i;
    const c = this.text[start];
    if (c === '"') return this.string();
    if (c === "{" || c === "[") {
      let depth = 0;
      while (this.i < this.text.length) {
        const ch = this.text[this.i]!;
        if (ch === '"') { this.string(); continue; }
        if (ch === "{" || ch === "[") depth++;
        else if (ch === "}" || ch === "]") depth--;
        this.i++;
        if (depth === 0) return { start, end: this.i };
      }
      throw new Error("unterminated value");
    }
    while (this.i < this.text.length && !",}] \t\n\r".includes(this.text[this.i]!)) this.i++;
    if (this.i === start) throw new Error("value expected");
    return { start, end: this.i };
  }

  object(at: Span): Entry[] {
    this.i = at.start + 1;
    const entries: Entry[] = [];
    for (;;) {
      this.ws();
      if (this.text[this.i] === "}") return entries;
      const key = JSON.parse(this.text.slice(this.string().start, this.i)) as string;
      this.ws();
      this.i++; // :
      entries.push({ key, value: this.value() });
      this.ws();
      if (this.text[this.i] === ",") this.i++;
    }
  }

  array(at: Span): Span[] {
    this.i = at.start + 1;
    const items: Span[] = [];
    for (;;) {
      this.ws();
      if (this.text[this.i] === "]") return items;
      items.push(this.value());
      this.ws();
      if (this.text[this.i] === ",") this.i++;
    }
  }
}

/**
 * The notebook's text with `edits` made, or null when it is not a notebook Realm writes: anything but
 * nbformat 4, or not JSON. A cell is found by its `id`, or `cell-<index>` where it has none, as the
 * page reads it; an edit for a cell the file no longer has changes nothing.
 */
export function editCells(text: string, edits: ReadonlyMap<string, CellEdit>): string | null {
  try {
    return edited(text, edits);
  } catch {
    return null;
  }
}

function edited(text: string, edits: ReadonlyMap<string, CellEdit>): string | null {
  const scan = new Scan(text);
  const root = scan.value();
  if (text[root.start] !== "{") return null;
  const top = scan.object(root);
  const nbformat = top.find((e) => e.key === "nbformat");
  const cellsAt = top.find((e) => e.key === "cells");
  if (!nbformat || text.slice(nbformat.value.start, nbformat.value.end) !== "4" || !cellsAt || text[cellsAt.value.start] !== "[") return null;
  // The file's own indent, read off its first key; none at all is a file written on one line.
  const head = text.slice(root.start + 1, top[0]?.value.start ?? root.start + 1);
  const indent = head.includes("\n") ? /\n([ \t]*)"/.exec(head)?.[1] ?? null : null;

  const changes: { span: Span; text: string }[] = [];
  scan.array(cellsAt.value).forEach((cellAt, index) => {
    if (text[cellAt.start] !== "{") return;
    const entries = scan.object(cellAt);
    const field = (key: string) => entries.find((e) => e.key === key);
    const read = (key: string): unknown => { const e = field(key); return e && JSON.parse(text.slice(e.value.start, e.value.end)); };
    const id = read("id");
    const edit = edits.get(typeof id === "string" && id ? id : `cell-${index}`);
    if (!edit) return;
    const values: Record<string, unknown> = {};
    if (edit.source !== undefined) values.source = splitLines(edit.source);
    if (edit.run && read("cell_type") === "code") {
      values.execution_count = edit.run.count;
      values.outputs = savedOutputs(edit.run.outputs);
    }
    const keys = Object.keys(values);
    if (keys.every((k) => field(k))) {
      // A cell's own keys sit three levels in: the notebook, its cells, the cell.
      for (const k of keys) changes.push({ span: field(k)!.value, text: jupyterJson(values[k], indent, 3) });
    } else {
      const cell = { ...(JSON.parse(text.slice(cellAt.start, cellAt.end)) as Record<string, unknown>), ...values };
      changes.push({ span: cellAt, text: jupyterJson(cell, indent, 2) });
    }
  });
  let out = text;
  for (const { span, text: value } of changes.sort((a, b) => b.span.start - a.span.start)) {
    out = out.slice(0, span.start) + value + out.slice(span.end);
  }
  return out;
}
