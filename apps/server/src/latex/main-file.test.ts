import { execFileSync, spawn } from "node:child_process";
import { mkdirSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { beforeEach, describe, expect, it } from "vitest";
import { tempDir } from "@realm/test-utils";
import { TexSources } from "./main-file";
import { LatexService } from "./service";

let root: string;
let space: string;
let other: string;
let latex: LatexService;
beforeEach(() => {
  root = realpathSync(tempDir("realm-latex-main-"));
  space = join(root, "spaces", "paper");
  other = join(root, "spaces", "other");
  mkdirSync(space, { recursive: true });
  mkdirSync(other, { recursive: true });
  latex = new LatexService({
    home: join(root, "realm-home"), userHome: root, platform: "darwin", arch: "arm64",
    sandboxAvailable: () => true,
    spaceFolders: (id) => {
      if (id === "s1") return [space];
      // Asked after the path is resolved: the file goes in between, as a save that renames it would.
      if (id === "vanish") { rmSync(join(space, "gone.tex")); return [space]; }
      throw new Error(`no such space: ${id}`);
    },
    publishStatus: () => {}, publishCompiled: () => {},
  });
});

const PAPER = "\\documentclass{article}\n\\begin{document}\n";
function put(files: Record<string, string>, at = space): void {
  for (const [name, text] of Object.entries(files)) {
    mkdirSync(dirname(join(at, name)), { recursive: true });
    writeFileSync(join(at, name), text);
  }
}
const find = (path: string, at = space) => latex.mainFile({ spaceId: "s1", path: join(at, path) });
const paperOf = (path: string) => {
  const found = find(path);
  return found && join(found.project, found.main).slice(space.length + 1);
};

describe("LatexService.mainFile", () => {
  it("answers the file itself when it has a \\documentclass", () => {
    put({ "main.tex": `${PAPER}\\input{sections/intro}\n`, "sections/intro.tex": "Intro.\n" });
    expect(find("main.tex")).toEqual({ project: space, main: "main.tex", files: [join(space, "main.tex"), join(space, "sections/intro.tex")] });
  });

  it("finds the main file that pulls a section in, with or without .tex", () => {
    put({ "main.tex": `${PAPER}\\input{sections/intro}\n\\input{sections/model.tex}\n\\include{sections/end}\n\\input sections/bare\n`,
      "sections/intro.tex": "", "sections/model.tex": "", "sections/end.tex": "", "sections/bare.tex": "" });
    for (const s of ["intro", "model", "end", "bare"]) expect(paperOf(`sections/${s}.tex`), s).toBe("main.tex");
    expect(find("sections/model.tex")).toMatchObject({ project: space, main: "main.tex" });
  });

  it("follows nested sections, resolving each \\input against the main file's folder", () => {
    put({ "main.tex": `${PAPER}\\input{sections/model}\n`,
      // Written from the main file's folder, as LaTeX reads it, not from sections/.
      "sections/model.tex": "\\input{sections/eq}\n\\input{fig}\n",
      "sections/eq.tex": "", "sections/fig.tex": "" });
    expect(paperOf("sections/eq.tex")).toBe("main.tex");
    // sections/fig.tex is named relative to the section, which LaTeX would not find.
    expect(find("sections/fig.tex")).toBeNull();
  });

  it("follows \\subfile from the file that names it and \\subimport into its own folder", () => {
    put({ "main.tex": `${PAPER}\\subimport{chapters/}{one}\n\\subfile{parts/two}\n`,
      "chapters/one.tex": "\\input{fig}\n", "chapters/fig.tex": "", "parts/two.tex": "" });
    expect(paperOf("chapters/fig.tex")).toBe("main.tex");
    expect(paperOf("parts/two.tex")).toBe("main.tex");
  });

  it("takes a % !TEX root line near the top, and ignores one pointing outside the space", () => {
    put({ "main.tex": PAPER, "notes/x.tex": "% !TEX root = ../main.tex\nText.\n" });
    expect(paperOf("notes/x.tex")).toBe("main.tex");
    put({ "main.tex": PAPER }, other);
    put({ "notes/y.tex": "% !TeX root = ../../other/main.tex\n" });
    expect(find("notes/y.tex")).toBeNull();
  });

  it("does not count a commented-out \\documentclass or \\input, and does count one after an escaped \\%", () => {
    put({ "main.tex": `${PAPER}% \\input{sections/old}\n50\\% done \\input{sections/new}\n`,
      "sections/old.tex": "", "sections/new.tex": "", "sections/draft.tex": "% \\documentclass{article}\n" });
    expect(find("sections/old.tex")).toBeNull();
    expect(paperOf("sections/new.tex")).toBe("main.tex");
    expect(find("sections/draft.tex")).toBeNull();
  });

  it("survives files that \\input each other", () => {
    put({ "main.tex": `${PAPER}\\input{a}\n`, "a.tex": "\\input{b}\n", "b.tex": "\\input{a}\n\\input{main}\n" });
    expect(paperOf("b.tex")).toBe("main.tex");
  });

  it("prefers the nearest folder's main file, then the first by name", () => {
    put({ "main.tex": `${PAPER}\\input{sections/s}\n`,
      "sections/b-paper.tex": `${PAPER}\\input{s}\n`, "sections/a-paper.tex": `${PAPER}\\input{s}\n`, "sections/s.tex": "" });
    expect(paperOf("sections/s.tex")).toBe("sections/a-paper.tex");
  });

  it("answers null when nothing pulls the file in", () => {
    put({ "main.tex": PAPER, "sections/lost.tex": "Text.\n" });
    expect(find("sections/lost.tex")).toBeNull();
  });

  it("never leaves the space: a path outside, a symlink out, an \\input out", () => {
    put({ "main.tex": PAPER, "sec.tex": "" }, other);
    expect(latex.mainFile({ spaceId: "s1", path: join(other, "sec.tex") })).toBeNull();
    symlinkSync(join(other, "main.tex"), join(space, "link.tex"));
    expect(find("link.tex")).toBeNull();
    // A main file outside, reached by a symlink in the folder, is not this folder's.
    put({ "far.tex": `${PAPER}\\input{${join(space, "sec")}}\n` }, other);
    symlinkSync(join(other, "far.tex"), join(space, "far-link.tex"));
    put({ "sec.tex": "" });
    expect(find("sec.tex")).toBeNull();
    put({ "main.tex": `${PAPER}\\input{../other/sec}\n\\input{link}\n` });
    expect(find("main.tex")?.files).toEqual([join(space, "main.tex")]);
  });

  it("answers null at once for a .tex that is not a regular file", () => {
    mkdirSync(join(space, "folder.tex"));
    expect(find("folder.tex")).toBeNull();
    execFileSync("mkfifo", [join(space, "pipe.tex")]);
    // Opening a pipe to read waits for a writer: this one comes after 2 s, so a read shows as the wait.
    spawn("sh", ["-c", 'sleep 2; exec 3<>"$0"', join(space, "pipe.tex")], { stdio: "ignore" }).unref();
    const start = Date.now();
    expect(find("pipe.tex")).toBeNull();
    expect(Date.now() - start).toBeLessThan(1000);
  });

  it("answers null for a .tex removed after its path was resolved", () => {
    put({ "gone.tex": PAPER });
    expect(latex.mainFile({ spaceId: "vanish", path: join(space, "gone.tex") })).toBeNull();
  });

  it("never reads a secret path", () => {
    put({ "main.tex": `${PAPER}\\input{.ssh/sec}\n`, ".ssh/sec.tex": "" });
    expect(find(".ssh/sec.tex")).toBeNull();
    expect(find("main.tex")?.files).toEqual([join(space, "main.tex")]);
  });

  it("stops at its caps: depth, file size, and a hostile line", () => {
    const chain: Record<string, string> = { "main.tex": `${PAPER}\\input{c1}\n` };
    for (let i = 1; i <= 12; i++) chain[`c${i}.tex`] = `\\input{c${i + 1}}\n`;
    put(chain);
    expect(paperOf("c3.tex")).toBe("main.tex");
    expect(find("c12.tex")).toBeNull();

    put({ "big/main.tex": `${PAPER}${"x".repeat(600 * 1024)}\n\\input{late}\n`, "big/late.tex": "" });
    expect(find("big/late.tex")).toBeNull();

    const hostile = `${"\\import{a}".repeat(10_000)}${"\\input{".repeat(20_000)}${"%\\".repeat(20_000)}\n`;
    put({ "h/main.tex": `${PAPER}${hostile}`, "h/s.tex": hostile });
    const started = Date.now();
    expect(find("h/s.tex")).toBeNull();
    expect(Date.now() - started).toBeLessThan(2_000);
  });

  it("sees every change made since the last lookup", () => {
    put({ "main.tex": `${PAPER}\\input{aa}\n`, "aa.tex": "", "bb.tex": "" });
    expect(paperOf("aa.tex")).toBe("main.tex");
    expect(find("bb.tex")).toBeNull();
    // The same length, so only the time of the write tells them apart.
    put({ "main.tex": `${PAPER}\\input{bb}\n` });
    expect(find("aa.tex")).toBeNull();
    expect(paperOf("bb.tex")).toBe("main.tex");
    // A main file that was not there before, then the first one gone.
    put({ "all.tex": `${PAPER}\\input{aa}\n` });
    expect(paperOf("aa.tex")).toBe("all.tex");
    rmSync(join(space, "main.tex"));
    expect(find("bb.tex")).toBeNull();
  });
});

describe("TexSources", () => {
  it("reads a file again only once it has changed", () => {
    put({ "main.tex": `${PAPER}\\input{aa}\n` });
    const sources = new TexSources();
    const file = join(space, "main.tex");
    const first = sources.of(file);
    expect(first?.refs).toEqual([{ kind: "input", name: "aa" }]);
    expect(sources.of(file)).toBe(first);
    put({ "main.tex": `${PAPER}\\input{bb}\n` });
    expect(sources.of(file)?.refs).toEqual([{ kind: "input", name: "bb" }]);
    rmSync(file);
    expect(sources.of(file)).toBeNull();
  });

  it("refuses a named pipe without waiting on it, whatever was checked before", () => {
    const pipe = join(space, "pipe.tex");
    execFileSync("mkfifo", [pipe]);
    // A writer after 2 s, as above, so a read that waits ends and fails the test instead of hanging it.
    spawn("sh", ["-c", 'sleep 2; [ -p "$0" ] && exec 3<>"$0"', pipe], { stdio: "ignore" }).unref();
    const start = Date.now();
    expect(new TexSources().of(pipe)).toBeNull();
    expect(Date.now() - start).toBeLessThan(1000);
  });
});
