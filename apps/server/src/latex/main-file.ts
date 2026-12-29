import { closeSync, constants, fstatSync, openSync, readSync, readdirSync, realpathSync, statSync, type Stats } from "node:fs";
import { basename, dirname, extname, isAbsolute, join, relative, resolve } from "node:path";
import { isSecretPath } from "@realm/contracts";
import { relInRoot } from "../documents/paths";

/**
 * Finds the paper a `.tex` file belongs to, so a section opened on its own compiles as the paper
 * that pulls it in. Every file read here is untrusted: each is cut at FILE_BYTES, the whole search
 * reads at most MAX_FILES files, follows \input at most MAX_DEPTH deep, and never leaves `roots`.
 */

const FILE_BYTES = 512 * 1024;
const MAX_FILES = 200;
const MAX_DEPTH = 8;
/** `% !TEX root` is honoured only this near the top, as TeXShop and VS Code's LaTeX Workshop read it. */
const ROOT_LINES = 20;
const MAX_TEX_PER_FOLDER = 50;

const MAX_KEPT = 2 * MAX_FILES;

export type Paper = { project: string; main: string; files: string[] };

/** What the search needs to know of one file's text. */
type Source = { documentclass: boolean; root: string | null; refs: Ref[] };

/** Files already read, kept from one search to the next: a paper is looked up on every save, and all
 *  but the saved file are as they were. Only what a file says is kept, never which files there are. */
export class TexSources {
  private readonly kept = new Map<string, { stamp: string; source: Source }>();

  of(file: string): Source | null {
    let fd: number | null = null;
    try {
      const kept = this.kept.get(file);
      if (kept && kept.stamp === stampOf(statSync(file))) return kept.source;
      // Opened without waiting and checked on the open file, so a named pipe swapped in after any
      // earlier check is refused here rather than holding the server's thread until a writer comes.
      fd = openSync(file, constants.O_RDONLY | (constants.O_NONBLOCK ?? 0));
      // Taken before the read, so a write that lands during it is read again next time.
      const stat = fstatSync(fd);
      if (!stat.isFile()) return null;
      const buf = Buffer.alloc(Math.min(stat.size, FILE_BYTES));
      const text = buf.subarray(0, readSync(fd, buf, 0, buf.length, 0)).toString("utf8");
      const source = { documentclass: hasDocumentclass(text), root: texRoot(text), refs: includes(text) };
      this.kept.delete(file);
      if (this.kept.size >= MAX_KEPT) this.kept.delete(this.kept.keys().next().value!);
      this.kept.set(file, { stamp: stampOf(stat), source });
      return source;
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

export class MainFileSearch {
  private reads = 0;
  private readonly cache = new Map<string, Source | null>();

  /** `roots` are the space's folders, symlinks followed. */
  constructor(private readonly roots: string[], private readonly sources = new TexSources()) {}

  /** `file` is the open file, symlinks followed and already inside one of `roots`. Null when no
   *  paper was found: the file then compiles alone, as it always did. */
  find(file: string): Paper | null {
    const opened = this.read(file);
    if (opened === null) return null;
    if (opened.documentclass) return this.paper(file);

    if (opened.root !== null) {
      const main = this.allowed(resolve(dirname(file), opened.root));
      if (main !== null && main !== file && extname(main).toLowerCase() === ".tex") return this.paper(main);
    }

    const top = this.rootOf(file);
    if (top === null) return null;
    for (let dir = dirname(file); ; dir = dirname(dir)) {
      for (const candidate of this.texFiles(dir)) {
        if (candidate === file) continue;
        const source = this.read(candidate);
        if (!source?.documentclass) continue;
        const reached = this.reach(candidate);
        if (reached.includes(file)) return { project: dirname(candidate), main: basename(candidate), files: reached };
      }
      if (dir === top || relInRoot(top, dir) === null || this.reads >= MAX_FILES) return null;
    }
  }

  private paper(main: string): Paper {
    return { project: dirname(main), main: basename(main), files: this.reach(main) };
  }

  /** The main file and every file it pulls in, directly or through other files, first seen first. */
  private reach(main: string): string[] {
    const seen = new Set<string>([main]);
    let level: { file: string; base: string }[] = [{ file: main, base: dirname(main) }];
    for (let depth = 0; depth < MAX_DEPTH && level.length > 0; depth++) {
      const next: { file: string; base: string }[] = [];
      for (const { file, base } of level) {
        for (const ref of this.read(file)?.refs ?? []) {
          const hit = this.resolveRef(ref, file, base);
          if (hit === null || seen.has(hit.file)) continue;
          seen.add(hit.file);
          next.push(hit);
        }
      }
      level = next;
    }
    return [...seen];
  }

  /**
   * TeX opens \input and \include names from where it runs, the main file's folder, and tries the
   * name with `.tex` first. \subfile is relative to the file that names it. The import package's
   * \import{dir}{file} and \subimport{dir}{file} make `dir` the base for what that file pulls in.
   */
  private resolveRef(ref: Ref, from: string, base: string): { file: string; base: string } | null {
    const names = (path: string) => extname(path).toLowerCase() === ".tex" ? [path] : ref.kind === "include" ? [`${path}.tex`] : [`${path}.tex`, path];
    const tries: { path: string; base: string }[] = [];
    if (ref.kind === "import") {
      const dir = resolve(ref.relative ? dirname(from) : base, ref.dir);
      for (const path of names(join(dir, ref.name))) tries.push({ path, base: dir });
    } else if (ref.kind === "subfile") {
      for (const at of [dirname(from), base]) for (const path of names(resolve(at, ref.name))) tries.push({ path, base });
    } else {
      for (const path of names(resolve(base, ref.name))) tries.push({ path, base });
    }
    for (const t of tries) {
      const file = this.allowed(t.path);
      if (file !== null) return { file, base: t.base };
    }
    return null;
  }

  /** The path with symlinks followed, when it is a file inside the space's folders and not a secret. */
  private allowed(path: string): string | null {
    if (path.includes("\0") || !isAbsolute(path)) return null;
    let real: string;
    try {
      real = realpathSync(path);
      if (!statSync(real).isFile()) return null;
    } catch {
      return null;
    }
    if (isSecretPath(real) || this.rootOf(real) === null) return null;
    return real;
  }

  /** The deepest of the space's folders holding `path`: a worktree inside the checkout is its own top. */
  private rootOf(path: string): string | null {
    let best: string | null = null;
    for (const root of this.roots) {
      if (relInRoot(root, path) !== null && (best === null || root.length > best.length)) best = root;
    }
    return best;
  }

  private texFiles(dir: string): string[] {
    let names: string[];
    try {
      names = readdirSync(dir).filter((n) => extname(n).toLowerCase() === ".tex").sort().slice(0, MAX_TEX_PER_FOLDER);
    } catch {
      return [];
    }
    const files: string[] = [];
    for (const name of names) {
      const file = this.allowed(join(dir, name));
      // A symlink in this folder to a file elsewhere is that file's, not this folder's.
      if (file !== null && relative(dir, file) === name) files.push(file);
    }
    return files;
  }

  private read(file: string): Source | null {
    const known = this.cache.get(file);
    if (known !== undefined) return known;
    if (this.reads >= MAX_FILES) return null;
    this.reads++;
    const source = this.sources.of(file);
    this.cache.set(file, source);
    return source;
  }
}

type Ref =
  | { kind: "input" | "include" | "subfile"; name: string }
  | { kind: "import"; dir: string; name: string; relative: boolean };

/** A line with its comment cut off: TeX's comment starts at a `%` that is not escaped as `\%`. */
function uncommented(line: string): string {
  for (let i = 0; i < line.length; i++) {
    if (line[i] === "\\") i++;
    else if (line[i] === "%") return line.slice(0, i);
  }
  return line;
}

function hasDocumentclass(text: string): boolean {
  return text.includes("\\documentclass") && text.split("\n").some((line) => /\\documentclass(?![A-Za-z])/.test(uncommented(line)));
}

function texRoot(text: string): string | null {
  for (const line of text.split("\n", ROOT_LINES)) {
    const m = /^\s*%\s*!TeX\s+root\s*=(.*)$/i.exec(line);
    const name = m?.[1]?.trim();
    if (name) return name;
  }
  return null;
}

/* Each pattern has one bounded way to match: a command name, optional spaces, then braces holding no
   brace. None can backtrack more than a line's length, whatever the file holds. */
const BRACED = /\\(input|include|subfile|import|subimport|inputfrom|includefrom|subinputfrom|subincludefrom)\*?[ \t]*\{([^{}]*)\}(?:[ \t]*\{([^{}]*)\})?/g;
const BARE = /\\input[ \t]+([^\s{}%\\]+)/g;

function includes(text: string): Ref[] {
  const refs: Ref[] = [];
  for (const raw of text.split("\n")) {
    const line = uncommented(raw);
    if (!line.includes("\\")) continue;
    for (const m of line.matchAll(BRACED)) {
      const [, command, first, second] = m as unknown as [string, string, string, string | undefined];
      if (command === "input" || command === "include" || command === "subfile") {
        if (first.trim()) refs.push({ kind: command as "input" | "include" | "subfile", name: first.trim() });
      } else if (second !== undefined && second.trim()) {
        refs.push({ kind: "import", dir: first.trim() || ".", name: second.trim(), relative: command.startsWith("sub") });
      }
    }
    for (const m of line.matchAll(BARE)) refs.push({ kind: "input", name: m[1]! });
  }
  return refs;
}
