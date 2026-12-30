import { randomUUID } from "node:crypto";
import { closeSync, constants, createReadStream, createWriteStream, fstatSync, mkdirSync, openSync, readFileSync, readSync, realpathSync, renameSync, rmSync, type ReadStream } from "node:fs";
import { finished } from "node:stream/promises";
import { basename, extname, isAbsolute, join, relative, resolve, sep } from "node:path";
import { ZipFile } from "yazl";
import { isSecretPath, type LatexExportPaper, type LatexLeftOut } from "@realm/contracts";
import { relInRoot } from "../documents/paths";
import { INPUTS_FILE } from "./compile";
import { MainFileSearch } from "./main-file";
import { paperFiles, type TexFactsCache } from "./paper-files";

/**
 * A paper as a ZIP that compiles somewhere else: what its last good compile read, as Tectonic listed
 * it (`--makefile-rules`, compile.ts), and what its sources name (paper-files.ts), with the paper's
 * folders kept. Never the folder swept: a paper can sit among private files.
 *
 * Both lists are untrusted, since the document decides what is on them. Each name is taken only when
 * it is, symlinks followed, a plain file inside the paper's folder and the space's folders, and not a
 * file that holds secrets; it is opened without waiting and checked to be a file on the descriptor,
 * as paper-files.ts reads. What the paper names and fails that goes back in `left`.
 */

/** What `\usepackage`, `\documentclass` and `\bibliographystyle` may load from the paper's folder. */
const STYLE = /\\(usepackage|RequirePackage|documentclass|LoadClass|bibliographystyle)[ \t]{0,20}(?:\[[^\]]{0,1000}\])?[ \t]{0,20}\{([^{}]*)\}/g;
const STYLE_EXT: Record<string, string> = { usepackage: ".sty", RequirePackage: ".sty", documentclass: ".cls", LoadClass: ".cls", bibliographystyle: ".bst" };
/** Pictures and PDFs are compressed already; deflating them again costs time for nothing. */
const STORED = new Set([".png", ".jpg", ".jpeg", ".pdf", ".gif", ".zip", ".gz"]);
const STYLE_BYTES = 512 * 1024;

/**
 * The files a run read, from Tectonic's Makefile rules: one per line after the target's `:`. Tectonic
 * names each file it found on disk by its name joined to the output folder (so "pic.png" comes out as
 * "<run folder>/pic.png"), all but the main file. Make's escapes (`\ `, `\#`, `$$`) are undone.
 */
export function ruleInputs(text: string): string[] {
  const names: string[] = [];
  let inDeps = false;
  for (const raw of text.split(/\r?\n/)) {
    let line = raw;
    if (!inDeps) {
      const colon = line.indexOf(" : ");
      if (colon < 0) continue;
      line = line.slice(colon + 3);
      inDeps = true;
    }
    const more = /(^|[^\\])\\$/.test(line);
    if (more) line = line.slice(0, -1);
    const name = unescapeMake(line.trim());
    if (name) names.push(name);
    if (!more) inDeps = false;
  }
  return names;
}

function unescapeMake(name: string): string {
  return name.replace(/\\([ #])|\$\$/g, (m, c: string | undefined) => c ?? "$");
}

/**
 * A listed name as a path: one under a run folder in `build` (`<build>/run-<id>/…`) is that path in
 * `project`, where the compile ran; any other relative name is too. Left unnormalised until then, so
 * "<run>/../x" stays outside the project rather than landing in the build folder.
 */
export function mapInput(name: string, build: string, project: string): string {
  const runs = `${build}${sep}run-`;
  if (name.startsWith(runs)) {
    const slash = name.indexOf(sep, runs.length);
    return slash < 0 ? project : resolve(project, name.slice(slash + 1));
  }
  return resolve(project, name);
}

/** The local styles, classes and bibliography styles a source names, as file names to try. */
export function styleNames(text: string): string[] {
  const names: string[] = [];
  for (const line of text.split("\n")) {
    const code = line.replace(/(^|[^\\])%.*$/, "$1");
    if (!code.includes("\\")) continue;
    for (const m of code.matchAll(STYLE)) {
      for (const name of m[2]!.split(",").map((s) => s.trim()).filter(Boolean)) {
        names.push(extname(name) ? name : `${name}${STYLE_EXT[m[1]!]}`);
      }
    }
  }
  return names;
}

/** The ZIP's name: the main file's, or the folder's when the main file is only "main". */
export function zipName(project: string, main: string): string {
  const stem = basename(main, extname(main));
  const name = stem.toLowerCase() === "main" ? basename(project) || stem : stem;
  return `${name}.zip`;
}

export interface ExportedPaper {
  project: string;
  main: string;
  /** The space's folders, symlinks followed. */
  roots: string[];
  /** The paper's build folder (compile.ts), where the last good build sits in `current`. */
  build: string;
  facts: TexFactsCache;
}

/** `name`: where the paper names the file, so a link inside the paper keeps its name; `real`: what it leads to. */
interface Taken { name: string; real: string; fd: number; mtime: Date }

/** Writes the ZIP into `<build>/export`, under a temporary name first, and answers with it. */
export async function exportPaper(p: ExportedPaper): Promise<LatexExportPaper> {
  const { taken, left } = collect(p);
  const dir = join(p.build, "export");
  mkdirSync(dir, { recursive: true });
  const path = join(dir, zipName(p.project, p.main));
  const part = join(dir, `.${randomUUID()}.part`);
  const zip = new ZipFile();
  const out = createWriteStream(part);
  const streams: ReadStream[] = [];
  try {
    for (const t of taken) {
      // The stream owns the descriptor from here and closes it when it ends or is destroyed.
      const stream = createReadStream("", { fd: t.fd });
      streams.push(stream);
      zip.addReadStream(stream, t.name, { mtime: t.mtime, compress: !STORED.has(extname(t.name).toLowerCase()) });
    }
    zip.end();
    await finished(zip.outputStream.pipe(out));
    renameSync(part, path);
  } catch (e) {
    out.destroy();
    for (const stream of streams) stream.destroy();
    for (const t of taken.slice(streams.length)) closeQuietly(t.fd);
    rmSync(part, { force: true });
    throw e;
  }
  return { path, files: taken.map((t) => t.name), left };
}

/** Every file the paper needs, opened, and what it names that is not taken, each once. */
function collect(p: ExportedPaper): { taken: Taken[]; left: LatexLeftOut[] } {
  const search = new MainFileSearch(p.roots);
  const taken: Taken[] = [];
  const left: LatexLeftOut[] = [];
  const seen = new Set<string>();
  const shown = (abs: string) => {
    const rel = relative(p.project, abs);
    return rel && !rel.startsWith(`..${sep}`) && rel !== ".." && !isAbsolute(rel) ? rel.split(sep).join("/") : abs;
  };
  const leave = (name: string, why: LatexLeftOut["why"]) => {
    if (seen.has(`left:${name}`)) return;
    seen.add(`left:${name}`);
    left.push({ name, why });
  };
  /** `abs`: where the paper names the file. Taken when it passes every check, else said why not. */
  const take = (abs: string, quietIfMissing = false) => {
    const real = realOrNull(abs);
    if (real === null) { if (!quietIfMissing) leave(shown(abs), "missing"); return; }
    const rel = relInRoot(p.project, real);
    if (rel === null || rel === "") { leave(shown(abs), "outside"); return; }
    const name = (relInRoot(p.project, abs) || rel).split(sep).join("/");
    if (seen.has(name)) return;
    if (isSecretPath(real)) { leave(shown(abs), "private"); return; }
    const fd = openFile(real);
    if (fd === null) { leave(shown(abs), "missing"); return; }
    if (search.allowed(real) === null) { closeQuietly(fd.fd); leave(shown(abs), "outside"); return; }
    seen.add(name);
    taken.push({ name, real, fd: fd.fd, mtime: fd.mtime });
  };

  try {
    take(p.main);
    const rules = readQuietly(join(p.build, "current", INPUTS_FILE));
    // Tectonic names what it made in the run folder (main.aux, main.bbl) as it names the paper's own
    // files, so a listed name with no file in the paper's folder is passed over, not called missing.
    if (rules !== null) for (const name of ruleInputs(rules)) take(mapInput(name, p.build, p.project), true);

    const named = paperFiles(p.roots, p.main, p.facts);
    // Names in the sources are read against the main file's folder, where TeX runs (paper-files.ts).
    const at = named.project;
    for (const f of named.files) take(join(at, ...f.path.split("/")));
    // What the sources name that the lists above lack: each is taken, or said why not.
    for (const t of taken.slice()) {
      if (extname(t.name).toLowerCase() !== ".tex") continue;
      const file = t.real;
      for (const item of named.outline[relative(at, file).split(sep).join("/")] ?? []) {
        if (item.kind === "include" && item.file === null) take(resolve(at, extname(item.ref.name) ? item.ref.name : `${item.ref.name}.tex`));
      }
      const facts = p.facts.of(file);
      for (const g of facts?.graphics ?? []) take(picture(g.name, at));
      for (const b of facts?.bibs ?? []) take(resolve(at, /\.bib$/i.test(b.name) ? b.name : `${b.name}.bib`));
      const text = readStyleSource(file);
      // A style TeX finds in its bundle is not the paper's to carry, so a name with no local file is no loss.
      for (const name of text === null ? [] : styleNames(text)) take(resolve(at, name), true);
    }
    return { taken, left };
  } catch (e) {
    for (const t of taken) closeQuietly(t.fd);
    throw e;
  }
}

/** What `\includegraphics{name}` tries when the name has no extension, in the order pdfTeX does. */
const PICTURE_EXTS = [".pdf", ".png", ".jpg", ".jpeg", ".eps"];

/** The file a picture's name finds, or the name itself when none is there. A name with a space in
 *  it is often quoted, `{"figures/second view"}`, and TeX reads it without the quotes. */
function picture(quoted: string, project: string): string {
  const name = quoted.replace(/^"(.*)"$/, "$1");
  const path = resolve(project, name);
  if (extname(name)) return path;
  return PICTURE_EXTS.map((ext) => path + ext).find((t) => realOrNull(t) !== null) ?? path;
}

/** Opened without waiting, so a named pipe never holds the server, and taken only as a plain file. */
function openFile(path: string): { fd: number; mtime: Date } | null {
  let fd: number | null = null;
  try {
    fd = openSync(path, constants.O_RDONLY | (constants.O_NONBLOCK ?? 0) | (constants.O_NOFOLLOW ?? 0));
    const stat = fstatSync(fd);
    if (!stat.isFile()) { closeSync(fd); return null; }
    return { fd, mtime: stat.mtime };
  } catch {
    if (fd !== null) closeQuietly(fd);
    return null;
  }
}

function readStyleSource(path: string): string | null {
  const opened = openFile(path);
  if (!opened) return null;
  try {
    const buf = Buffer.alloc(STYLE_BYTES);
    return buf.subarray(0, readSync(opened.fd, buf, 0, buf.length, 0)).toString("utf8");
  } catch {
    return null;
  } finally {
    closeQuietly(opened.fd);
  }
}

function readQuietly(path: string): string | null {
  try {
    return readFileSync(path, "utf8");
  } catch {
    return null;
  }
}

function closeQuietly(fd: number): void {
  try {
    closeSync(fd);
  } catch {
    // Already closed by its stream.
  }
}

function realOrNull(path: string): string | null {
  try {
    return realpathSync(path);
  } catch {
    return null;
  }
}
