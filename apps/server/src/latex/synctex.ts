// Reads a compile's .synctex.gz and answers both ways between source lines and places on the PDF's pages.
import { realpathSync, statSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { isAbsolute, join } from "node:path";
import { promisify } from "node:util";
import { gunzip } from "node:zlib";
import { relInRoot } from "../documents/paths";

const inflate = promisify(gunzip);

/** The most a .synctex.gz may inflate to. A 300-page paper's is about 20 MB; past this the file is
 *  not one Tectonic wrote, and no jump is answered. */
export const SYNCTEX_INFLATED_LIMIT = 128 * 1024 * 1024;
/** How many builds' parsed files are kept. One per paper open in a pane is the usual. */
const CACHE_SIZE = 4;
/** Taller than any line of text, in points: a box this tall is a page or a float. */
const TALL = 120;
/** A gap down the page wider than this, in points, is not between two lines of one paragraph. */
const GAP = 24;

/** A box on a page, in PDF points from the page's top left corner, as TeX laid it out (before any
 *  /Rotate on the page). `page` counts from 0. */
export type SyncBox = { page: number; x: number; y: number; w: number; h: number };

const HBOX = 0, VBOX = 1, VOID = 2, POINT = 3, KERN = 4;
/** Fields per record in `Parsed.records`. */
const F = 10;
// page, input tag, line, x, y (baseline), width, height, depth, kind, parent record (-1 for none)

type Parsed = {
  /** Input tag to the file's real path, for the paper's own files only: a package's tag is missing. */
  inputs: Map<number, string>;
  records: Float64Array;
  count: number;
};

/** One build's SyncTeX, parsed. Records are kept flat so a long paper is one array, not a million objects. */
export class SyncTex {
  constructor(private readonly p: Parsed) {}

  /** The place on the PDF that `file` (real path) line `line` made, or the nearest line in that file
   *  that made one. Null when the file made nothing in this build. */
  toPdf(file: string, line: number): (SyncBox & { line: number }) | null {
    const tags = [...this.p.inputs].filter(([, path]) => path === file).map(([tag]) => tag);
    if (tags.length === 0) return null;
    const r = this.p.records;
    let best = -1;
    for (let i = 0; i < this.p.count; i++) {
      const o = i * F;
      if (!tags.includes(r[o + 1]!) || this.lineOf(i) < 0) continue;
      const d = Math.abs(r[o + 2]! - line);
      if (best < 0 || d < Math.abs(best - line) || (d === Math.abs(best - line) && r[o + 2]! < best)) best = r[o + 2]!;
      if (d === 0) break;
    }
    if (best < 0) return null;
    // The first page that line reaches, and the line of text round every mark it left there: TeX credits
    // a paragraph's boxes to the line it was reading when it set them, often the blank line after, and
    // only the marks between the words to the line they were typed on.
    let page = -1;
    const boxes: SyncBox[] = [];
    for (let i = 0; i < this.p.count; i++) {
      const o = i * F;
      if (!tags.includes(r[o + 1]!) || r[o + 2] !== best) continue;
      const text = this.lineOf(i);
      if (text < 0) continue;
      if (page < 0) page = r[o]!;
      if (r[o] === page) boxes.push(this.tight(text));
    }
    // A box too tall for a line is a figure or a table: its top is where the reader is sent.
    const u = around(body(boxes.filter((b) => b.h <= TALL))) ?? { ...boxes[0]!, h: 12 };
    return { ...u, line: best };
  }

  /** The source line that made what is at `x`, `y` (points from the top left) on `page`. */
  toSource(page: number, x: number, y: number): { file: string; line: number } | null {
    const r = this.p.records;
    // The smallest line box round the point; failing that, the line box nearest it.
    let hit = -1, hitArea = Infinity, near = -1, nearD = Infinity;
    for (let i = 0; i < this.p.count; i++) {
      const o = i * F;
      if (r[o] !== page || r[o + 8] !== HBOX || !this.p.inputs.has(r[o + 1]!)) continue;
      const left = r[o + 3]!, right = left + r[o + 5]!, top = r[o + 4]! - r[o + 6]!, bottom = r[o + 4]! + r[o + 7]!;
      const dx = x < left ? left - x : x > right ? x - right : 0;
      const dy = y < top ? top - y : y > bottom ? y - bottom : 0;
      if (dx === 0 && dy === 0) {
        const area = (right - left) * (bottom - top);
        if (area < hitArea) { hit = i; hitArea = area; }
      } else {
        const d = dy * 4 + dx;
        if (d < nearD) { near = i; nearD = d; }
      }
    }
    const box = hit >= 0 ? hit : near;
    if (box < 0) return null;
    // Inside the line, the mark nearest before the point says which source line the words came from, and
    // for the first word the mark after it: the box itself may be credited to the blank line below.
    let at = -1, atX = -Infinity, next = box, nextX = Infinity;
    for (let i = box + 1; i < this.p.count; i++) {
      const o = i * F;
      if (!this.inside(i, box)) break;
      if (r[o + 8] === VBOX || !this.p.inputs.has(r[o + 1]!)) continue;
      const cx = r[o + 3]!;
      if (cx <= x && cx >= atX) { at = i; atX = cx; }
      if (cx > x && cx < nextX) { next = i; nextX = cx; }
    }
    const o = (at >= 0 ? at : next) * F;
    return { file: this.p.inputs.get(r[o + 1]!)!, line: r[o + 2]! };
  }

  private inside(i: number, box: number): boolean {
    for (let p = this.p.records[i * F + 9]!; p >= 0; p = this.p.records[p * F + 9]!) if (p === box) return true;
    return false;
  }

  /** The line of text a mark belongs to: itself when it is one, or the box it sits in. -1 for a mark
   *  between lines, and for an empty box such as the one that opens every page. */
  private lineOf(i: number): number {
    const r = this.p.records;
    const at = r[i * F + 8] === HBOX && this.tall(i) ? i : r[i * F + 9]!;
    return at >= 0 && r[at * F + 8] === HBOX && this.tall(at) ? at : -1;
  }

  private tall(i: number): boolean {
    return this.p.records[i * F + 6]! + this.p.records[i * F + 7]! > 0;
  }

  /** A line's box without the space at either end: TeX's box is the full measure, and a centred line
   *  or a paragraph's last one is narrower. A kern's x is where it ends. */
  private tight(i: number): SyncBox {
    const r = this.p.records, o = i * F;
    let left = r[o + 3]!, right = left + r[o + 5]!;
    const kerns: number[] = [];
    for (let j = i + 1; j < this.p.count && this.inside(j, i); j++) if (r[j * F + 9] === i && r[j * F + 8] === KERN) kerns.push(j * F);
    const near = (a: number, b: number) => Math.abs(a - b) < 0.01;
    for (const k of kerns) if (near(r[k + 3]! - r[k + 5]!, left)) left = r[k + 3]!;
    for (const k of kerns.reverse()) if (near(r[k + 3]!, right)) right = r[k + 3]! - r[k + 5]!;
    if (right <= left) { left = r[o + 3]!; right = left + r[o + 5]!; }
    return { page: r[o]!, x: left, y: r[o + 4]! - r[o + 6]!, w: right - left, h: r[o + 6]! + r[o + 7]! };
  }
}

/** The run of boxes that is the line's own text. TeX credits a page's head and foot to the line it was
 *  reading when the page broke, so a paragraph that runs over a page also has a box at the top and the
 *  bottom of it: boxes are split where a gap down the page is wider than two lines, and the run with
 *  the most boxes is kept. A line of text comes once for every mark in it, so it outweighs a page number. */
function body(boxes: SyncBox[]): SyncBox[] {
  const runs: SyncBox[][] = [];
  let bottom = -Infinity;
  for (const b of [...boxes].sort((p, q) => p.y - q.y)) {
    if (b.y > bottom + GAP || runs.length === 0) runs.push([]);
    runs[runs.length - 1]!.push(b);
    bottom = Math.max(bottom, b.y + b.h);
  }
  return runs.reduce((best, run) => (run.length > best.length ? run : best), [] as SyncBox[]);
}

function around(boxes: SyncBox[]): SyncBox | null {
  if (boxes.length === 0) return null;
  const x = Math.min(...boxes.map((b) => b.x)), y = Math.min(...boxes.map((b) => b.y));
  return { page: boxes[0]!.page, x, y, w: Math.max(...boxes.map((b) => b.x + b.w)) - x, h: Math.max(...boxes.map((b) => b.y + b.h)) - y };
}

const RECORD = /^([[(vhxkg$r])(-?\d+),(-?\d+):(-?\d+),(-?\d+)(?::(-?\d+)(?:,(-?\d+),(-?\d+))?)?/;

/**
 * Parses SyncTeX text. `project` is the paper's folder, real path: an input outside it (a package in
 * the bundle has an empty name) is never answered with. Lines that are not records are skipped, so a
 * truncated or garbled file answers with what it has. Null when it is not SyncTeX at all.
 */
export function parseSynctex(text: string, project: string, realpath: (p: string) => string | null = realOrNull): SyncTex | null {
  if (!text.startsWith("SyncTeX Version:")) return null;
  const inputs = new Map<number, string>();
  let unit = 1, mag = 1000, xOff = 0, yOff = 0;
  let records = new Float64Array(F * 4096);
  let count = 0;
  let page = -1;
  const open: number[] = [];
  const toPt = (sp: number) => (sp * unit * (mag / 1000)) / 65536 * (72 / 72.27);
  let at = 0;
  while (at < text.length) {
    let end = text.indexOf("\n", at);
    if (end < 0) end = text.length;
    const line = text.slice(at, end);
    at = end + 1;
    const c = line[0];
    if (c === "I" && line.startsWith("Input:")) {
      const colon = line.indexOf(":", 6);
      const tag = Number(line.slice(6, colon));
      const name = line.slice(colon + 1);
      // Tectonic writes the paper's files as it was handed them: absolute, or relative to the folder it ran in.
      const real = name ? realpath(isAbsolute(name) ? name : join(project, name)) : null;
      if (Number.isInteger(tag) && real && relInRoot(project, real) !== null) inputs.set(tag, real);
      continue;
    }
    if (page < 0 && c !== "{") {
      const [k, v] = [line.slice(0, line.indexOf(":")), Number(line.slice(line.indexOf(":") + 1))];
      if (Number.isFinite(v)) {
        if (k === "Unit" && v > 0) unit = v;
        else if (k === "Magnification" && v > 0) mag = v;
        else if (k === "X Offset") xOff = v;
        else if (k === "Y Offset") yOff = v;
      }
      continue;
    }
    if (c === "{") { const n = Number(line.slice(1)); page = Number.isInteger(n) && n > 0 ? n - 1 : page + 1; open.length = 0; continue; }
    if (c === "}") { open.length = 0; continue; }
    if (c === ")" || c === "]") { open.pop(); continue; }
    const m = RECORD.exec(line);
    if (!m) continue;
    const kind = c === "(" ? HBOX : c === "[" ? VBOX : c === "v" || c === "h" || c === "r" ? VOID : c === "k" ? KERN : POINT;
    if (count * F + F > records.length) {
      const grown = new Float64Array(records.length * 2);
      grown.set(records);
      records = grown;
    }
    const o = count * F;
    records[o] = page;
    records[o + 1] = Number(m[2]);
    records[o + 2] = Number(m[3]);
    records[o + 3] = toPt(Number(m[4]) + xOff);
    records[o + 4] = toPt(Number(m[5]) + yOff);
    records[o + 5] = m[6] ? Math.abs(toPt(Number(m[6]))) : 0;
    records[o + 6] = m[7] ? toPt(Number(m[7])) : 0;
    records[o + 7] = m[8] ? toPt(Number(m[8])) : 0;
    records[o + 8] = kind;
    records[o + 9] = open.length ? open[open.length - 1]! : -1;
    if (kind === HBOX || kind === VBOX) open.push(count);
    count++;
  }
  return new SyncTex({ inputs, records, count });
}

function realOrNull(path: string): string | null {
  try {
    return realpathSync(path);
  } catch {
    return null;
  }
}

/** Parsed builds, by the file's identity on disk, so a new compile is read afresh and an old one is
 *  not read twice. Reads only when a jump is asked for. */
export class SyncTexCache {
  private readonly parsed = new Map<string, Promise<SyncTex | null>>();

  constructor(private readonly limit = SYNCTEX_INFLATED_LIMIT) {}

  get(path: string, project: string): Promise<SyncTex | null> {
    let id: string;
    try {
      const st = statSync(path);
      if (!st.isFile()) return Promise.resolve(null);
      id = `${path}\0${project}\0${st.ino}\0${st.size}\0${st.mtimeMs}`;
    } catch {
      return Promise.resolve(null);
    }
    const hit = this.parsed.get(id);
    if (hit) {
      this.parsed.delete(id);
      this.parsed.set(id, hit);
      return hit;
    }
    const job = readSynctex(path, project, this.limit);
    this.parsed.set(id, job);
    while (this.parsed.size > CACHE_SIZE) this.parsed.delete(this.parsed.keys().next().value!);
    return job;
  }
}

async function readSynctex(path: string, project: string, limit: number): Promise<SyncTex | null> {
  try {
    const zipped = await readFile(path);
    const text = (await inflate(zipped, { maxOutputLength: limit })).toString("utf8");
    return parseSynctex(text, project);
  } catch {
    // Truncated, not gzip, or past the limit.
    return null;
  }
}
