import { closeSync, constants, fstatSync, openSync, readSync, statSync, type Stats } from "node:fs";
import { dirname, extname, relative, resolve, sep } from "node:path";
import { texFacts, type LatexPaperFiles, type TexFacts, type TexOutlineItem } from "@realm/contracts";
import { MainFileSearch } from "./main-file";

/**
 * A paper's files and what each says, for the files and outline column: the main file, every file it
 * pulls in, the pictures and bibliographies they name, in the order the paper first names them. Read
 * as they are on disk, inside the space's folders only, symlinks followed, as `main-file.ts` reads.
 *
 * Caps: each file is read to FILE_BYTES, at most MAX_TEX `.tex` files and MAX_OTHER pictures and
 * bibliographies are listed, and \input is followed MAX_DEPTH deep. Past any of them `more` is set
 * and the column says some files are not listed.
 */

const FILE_BYTES = 512 * 1024;
const MAX_TEX = 200;
const MAX_OTHER = 200;
const MAX_DEPTH = 8;
const MAX_KEPT = 2 * MAX_TEX;
/** What `\includegraphics{name}` tries when the name has no extension, in the order pdfTeX does. */
const PICTURE_EXTS = [".pdf", ".png", ".jpg", ".jpeg", ".eps"];

/** What each file said, kept from one listing to the next while the file is unchanged: the column
 *  asks again on every save of one of the paper's files, and the rest are as they were. */
export class TexFactsCache {
  private readonly kept = new Map<string, { stamp: string; facts: TexFacts }>();

  of(file: string): TexFacts | null {
    let fd: number | null = null;
    try {
      const kept = this.kept.get(file);
      if (kept && kept.stamp === stampOf(statSync(file))) return kept.facts;
      // Opened without waiting: a named pipe would hold the server's thread until something wrote to it.
      fd = openSync(file, constants.O_RDONLY | (constants.O_NONBLOCK ?? 0));
      // Taken before the read, so a write that lands during it is read again next time.
      const stat = fstatSync(fd);
      if (!stat.isFile()) return null;
      const buf = Buffer.alloc(Math.min(stat.size, FILE_BYTES));
      const facts = texFacts(buf.subarray(0, readSync(fd, buf, 0, buf.length, 0)).toString("utf8"));
      this.kept.delete(file);
      if (this.kept.size >= MAX_KEPT) this.kept.delete(this.kept.keys().next().value!);
      this.kept.set(file, { stamp: stampOf(stat), facts });
      return facts;
    } catch {
      return null;
    } finally {
      if (fd !== null) closeSync(fd);
    }
  }
}

function stampOf(s: Stats): string {
  return `${s.ino} ${s.size} ${s.mtimeMs} ${s.ctimeMs}`;
}

/** `roots`: the space's folders, symlinks followed. `main`: the paper's main file, real and inside them. */
export function paperFiles(roots: string[], main: string, cache: TexFactsCache): LatexPaperFiles {
  const project = dirname(main);
  const search = new MainFileSearch(roots);
  const rel = (file: string) => relative(project, file).split(sep).join("/");
  const files: LatexPaperFiles["files"] = [];
  const outline: LatexPaperFiles["outline"] = {};
  const cites: LatexPaperFiles["cites"] = {};
  const seen = new Set<string>();
  let tex = 0;
  let other = 0;
  let more = false;

  const listOther = (file: string | null, kind: "bib" | "image") => {
    if (file === null || seen.has(file)) return;
    // Outside the paper's folder it is not one of its files, though TeX may read it.
    if (rel(file).startsWith("../")) return;
    if (other >= MAX_OTHER) { more = true; return; }
    other++;
    seen.add(file);
    files.push({ path: rel(file), kind });
  };

  const visit = (file: string, base: string, depth: number) => {
    if (seen.has(file)) return;
    if (tex >= MAX_TEX || depth > MAX_DEPTH) { more = true; return; }
    tex++;
    seen.add(file);
    const inside = !rel(file).startsWith("../");
    if (inside) files.push({ path: rel(file), kind: "tex" });
    const facts = cache.of(file);
    if (!facts) return;
    const children: { line: number; go: () => void }[] = [];
    const items: TexOutlineItem[] = facts.items.map((item) => {
      if (item.kind !== "include") return item;
      const hit = search.resolveRef(item.ref, file, base);
      if (hit) children.push({ line: item.line, go: () => visit(hit.file, hit.base, depth + 1) });
      return { ...item, file: hit && !rel(hit.file).startsWith("../") ? rel(hit.file) : null };
    });
    if (inside) {
      outline[rel(file)] = items;
      cites[rel(file)] = facts.cites;
    }
    for (const g of facts.graphics) children.push({ line: g.line, go: () => listOther(picture(search, project, g.name), "image") });
    for (const b of facts.bibs) children.push({ line: b.line, go: () => listOther(search.allowed(resolve(project, /\.bib$/i.test(b.name) ? b.name : `${b.name}.bib`)), "bib") });
    // The order the paper names them in, which a stable sort keeps within a line.
    for (const child of children.sort((a, b) => a.line - b.line)) child.go();
  };

  visit(main, project, 0);
  return { project, main: rel(main), files, outline, cites, more };
}

/** `\includegraphics` names are read against the main file's folder, as TeX runs there. */
function picture(search: MainFileSearch, project: string, name: string): string | null {
  const path = resolve(project, name);
  const tries = extname(name) ? [path] : PICTURE_EXTS.map((ext) => path + ext);
  for (const t of tries) {
    const file = search.allowed(t);
    if (file !== null) return file;
  }
  return null;
}
