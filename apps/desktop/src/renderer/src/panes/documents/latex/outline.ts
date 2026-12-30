import type { LatexPaperFiles, TexFacts, TexOutlineItem } from "@realm/contracts";

/** One row of the outline: a heading of the paper, or a figure or table under one. `file` is relative
 *  to the paper's folder. `at` is the line of the open file the row comes from, or from inside, when it
 *  is the open file's or one it pulls in; null elsewhere. */
export type OutlineRow = {
  key: string;
  number: string | null;
  title: string;
  depth: 0 | 1;
  heading: boolean;
  file: string;
  line: number;
  at: number | null;
  /** How many works the paper cites, on References. */
  count?: number;
};

/** Past this many rows the outline says how many more there are rather than listing them. */
export const OUTLINE_ROWS = 400;
const MAX_DEPTH = 8;

/**
 * The paper's outline in reading order, numbered as TeX numbers it: the server's reading of each file
 * as on disk, with the open file's own items as typed (`open`) in its place. A `\input` typed since the
 * last save is followed once the server has seen it; until then it is passed over.
 */
export function paperOutline(paper: LatexPaperFiles, open: { file: string; facts: TexFacts } | null, cap = OUTLINE_ROWS): Outline {
  const itemsOf = (file: string): TexOutlineItem[] => {
    const disk = paper.outline[file] ?? [];
    if (file !== open?.file) return disk;
    const known = new Map(disk.flatMap((i) => (i.kind === "include" ? [[JSON.stringify(i.ref), i.file ?? null] as const] : [])));
    return open.facts.items.map((i) => (i.kind === "include" ? { ...i, file: known.get(JSON.stringify(i.ref)) ?? null } : i));
  };

  type Placed = { item: TexOutlineItem; file: string; at: number | null } | "open";
  const placed: Placed[] = [];
  const cites = new Set<string>();
  const seen = new Set<string>();
  const walk = (file: string, depth: number, at: number | null) => {
    if (seen.has(file) || depth > MAX_DEPTH) return;
    seen.add(file);
    if (file === open?.file) placed.push("open");
    for (const key of file === open?.file ? open.facts.cites : paper.cites[file] ?? []) cites.add(key);
    for (const item of itemsOf(file)) {
      const here = file === open?.file ? item.line : at;
      if (item.kind === "include") {
        if (item.file) walk(item.file, depth + 1, here);
      } else placed.push({ item, file, at: here });
    }
  };
  walk(paper.main, 0, null);

  // The highest level the paper uses is its first rank, and the one under it its second.
  const top = Math.min(5, ...placed.map((p) => (p !== "open" && p.item.kind === "section" ? p.item.level : 5)));
  const counters = [0, 0, 0, 0, 0];
  const floats = { figure: 0, table: 0 };
  let appendix = false;
  const all: OutlineRow[] = [];
  let openAt: number | null = null;
  for (const p of placed) {
    if (p === "open") { openAt = all.length; continue; }
    const { item, file, at } = p;
    const base = { key: `${file}:${item.line}:${all.length}`, file, line: item.line, at };
    if (item.kind === "section") {
      let number: string | null = null;
      if (item.numbered) {
        counters[item.level]!++;
        for (let l = item.level + 1; l < counters.length; l++) counters[l] = 0;
        // A chapter's sections count on from it; an article's sections stand alone.
        const parts: (number | string)[] = counters.slice(Math.max(top, 1), item.level + 1);
        if (appendix && parts.length > 0) parts[0] = letter(parts[0]!);
        number = parts.join(".") || null;
      }
      if (item.level <= top + 1) all.push({ ...base, number, title: item.title, depth: item.level === top ? 0 : 1, heading: true });
    } else if (item.kind === "float") {
      const n = ++floats[item.float];
      const name = item.float === "figure" ? "Figure" : "Table";
      all.push({ ...base, number: null, title: item.title ? `${name} ${n}: ${item.title}` : `${name} ${n}`, depth: 1, heading: false });
    } else if (item.kind === "abstract") {
      all.push({ ...base, number: null, title: "Abstract", depth: 0, heading: true });
    } else if (item.kind === "references") {
      all.push({ ...base, number: null, title: "References", depth: 0, heading: true, count: cites.size });
    } else if (item.kind === "appendix") {
      appendix = true;
      counters[Math.max(top, 1)] = 0;
    }
  }
  // References counts every citation in the paper, including those after it.
  for (const row of all) if (row.count !== undefined) row.count = cites.size;
  return { rows: all.slice(0, cap), more: Math.max(0, all.length - cap), openAt };
}

/** `openAt`: the index of the first row at or after the place the open file comes in the paper, null
 *  when the paper does not reach it. */
export type Outline = { rows: OutlineRow[]; more: number; openAt: number | null };

const letter = (n: number | string) => String.fromCharCode(64 + Number(n));

/**
 * The heading the caret is under: the last one before it in the paper's reading order, counting the
 * files the open one pulls in at the line that pulls them in. Null when the paper does not reach the
 * open file or no heading comes before the caret.
 */
export function caretHeading(outline: Outline, caretLine: number): string | null {
  const { rows, openAt } = outline;
  if (openAt === null) return null;
  let found: string | null = null;
  for (let i = 0; i < rows.length; i++) {
    const r = rows[i]!;
    if (i >= openAt && (r.at === null || r.at > caretLine)) break;
    if (r.heading) found = r.key;
  }
  return found;
}

/** A folder of the paper's files, or one file, with how deep it sits. Folders come where the paper
 *  first names a file in them, so the list reads in the order the paper does. */
export type FileRow = { kind: "folder"; path: string; name: string; depth: number } | { kind: "file"; path: string; name: string; depth: number; type: "tex" | "bib" | "image"; main: boolean };

export function fileRows(paper: LatexPaperFiles, closed: ReadonlySet<string>): FileRow[] {
  type Node = { folders: Map<string, Node>; order: ({ folder: string } | { file: LatexPaperFiles["files"][number] })[] };
  const root: Node = { folders: new Map(), order: [] };
  for (const f of paper.files) {
    const parts = f.path.split("/");
    let node = root;
    for (const part of parts.slice(0, -1)) {
      let next = node.folders.get(part);
      if (!next) {
        next = { folders: new Map(), order: [] };
        node.folders.set(part, next);
        node.order.push({ folder: part });
      }
      node = next;
    }
    node.order.push({ file: f });
  }
  const rows: FileRow[] = [];
  const emit = (node: Node, prefix: string, depth: number) => {
    for (const entry of node.order) {
      if ("folder" in entry) {
        const path = prefix + entry.folder;
        rows.push({ kind: "folder", path, name: entry.folder, depth });
        if (!closed.has(path)) emit(node.folders.get(entry.folder)!, `${path}/`, depth + 1);
      } else {
        rows.push({ kind: "file", path: entry.file.path, name: entry.file.path.slice(prefix.length), depth, type: entry.file.kind, main: entry.file.path === paper.main });
      }
    }
  };
  emit(root, "", 0);
  return rows;
}
