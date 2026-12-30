import { execFileSync } from "node:child_process";
import { mkdirSync, readFileSync, readdirSync, realpathSync, symlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { inflateRawSync } from "node:zlib";
import { beforeEach, describe, expect, it } from "vitest";
import { tempDir } from "@realm/test-utils";
import { LatexService } from "./service";
import { mapInput, ruleInputs, styleNames, zipName } from "./export";
import { tectonicBinary } from "./engine";

/** The names and bytes in a ZIP, read from its central directory. */
function unzip(path: string): Map<string, Buffer> {
  const zip = readFileSync(path);
  const end = zip.lastIndexOf(Buffer.from([0x50, 0x4b, 0x05, 0x06]));
  const count = zip.readUInt16LE(end + 10);
  let at = zip.readUInt32LE(end + 16);
  const files = new Map<string, Buffer>();
  for (let i = 0; i < count; i++) {
    const method = zip.readUInt16LE(at + 10);
    const size = zip.readUInt32LE(at + 20);
    const nameLen = zip.readUInt16LE(at + 28);
    const skip = nameLen + zip.readUInt16LE(at + 30) + zip.readUInt16LE(at + 32);
    const local = zip.readUInt32LE(at + 42);
    const name = zip.subarray(at + 46, at + 46 + nameLen).toString("utf8");
    const data = local + 30 + zip.readUInt16LE(local + 26) + zip.readUInt16LE(local + 28);
    const raw = zip.subarray(data, data + size);
    files.set(name, method === 8 ? inflateRawSync(raw) : Buffer.from(raw));
    at += 46 + skip;
  }
  return files;
}

describe("ruleInputs", () => {
  it("lists one file per line after the target, as Tectonic writes them", () => {
    const rules = "/b/run-1/main.pdf /b/run-1/main.log : main.tex \\\n  /b/run-1/pic.png \\\n  /b/run-1/my pic.png \\\n  /b/run-1/sections/one.tex\n";
    expect(ruleInputs(rules)).toEqual(["main.tex", "/b/run-1/pic.png", "/b/run-1/my pic.png", "/b/run-1/sections/one.tex"]);
  });

  it("undoes Make's escapes for spaces, # and $", () => {
    expect(ruleInputs("out.pdf : a\\ b.png \\\n  c\\#1.png \\\n  d$$2.png\n")).toEqual(["a b.png", "c#1.png", "d$2.png"]);
  });

  it("reads nothing from text with no rule", () => {
    expect(ruleInputs("")).toEqual([]);
    expect(ruleInputs("no rule here\n")).toEqual([]);
  });
});

describe("mapInput", () => {
  it("maps a name under a run folder back into the project", () => {
    expect(mapInput("/h/builds/k/run-abc/sections/one.tex", "/h/builds/k", "/p")).toBe("/p/sections/one.tex");
    expect(mapInput("main.tex", "/h/builds/k", "/p")).toBe("/p/main.tex");
  });

  it("keeps a name that climbs out of the run folder outside the project", () => {
    expect(mapInput("/h/builds/k/run-abc/../secret.txt", "/h/builds/k", "/p")).toBe("/secret.txt");
    expect(mapInput("/etc/passwd", "/h/builds/k", "/p")).toBe("/etc/passwd");
  });
});

describe("styleNames", () => {
  it("names the local styles, classes and bibliography styles a source loads", () => {
    const text = "\\documentclass[11pt]{thesis}\n\\usepackage{amsmath, mystyle}\n% \\usepackage{commented}\n\\bibliographystyle{abbrv}\n";
    expect(styleNames(text)).toEqual(["thesis.cls", "amsmath.sty", "mystyle.sty", "abbrv.bst"]);
  });
});

describe("zipName", () => {
  it("takes the folder's name for a main file called main, else the file's", () => {
    expect(zipName("/p/coffee-cooling", "/p/coffee-cooling/main.tex")).toBe("coffee-cooling.zip");
    expect(zipName("/p/coffee-cooling", "/p/coffee-cooling/paper.tex")).toBe("paper.zip");
  });
});

describe("LatexService.exportPaper", () => {
  let root: string;
  let home: string;
  let space: string;
  let paper: string;
  beforeEach(() => {
    root = realpathSync(tempDir("realm-latex-export-"));
    home = join(root, "realm-home");
    space = join(root, "space");
    paper = join(space, "coffee");
    mkdirSync(join(paper, "sections"), { recursive: true });
    mkdirSync(join(home, "latex", "tectonic-0.17.0"), { recursive: true });
    writeFileSync(tectonicBinary(home, "darwin"), "#!/bin/sh\n");
    writeFileSync(join(paper, "main.tex"), [
      "\\documentclass{article}",
      "\\usepackage{mystyle}",
      "\\begin{document}",
      "\\input{sections/one}",
      "\\includegraphics{pic}",
      "\\includegraphics{gone.png}",
      "\\includegraphics{\"figures/second view\"}",
      "\\bibliography{refs}",
      "\\end{document}",
    ].join("\n"));
    writeFileSync(join(paper, "sections", "one.tex"), "Hello.\n");
    writeFileSync(join(paper, "pic.png"), Buffer.from([0x89, 0x50, 0x4e, 0x47, 1, 2, 3]));
    mkdirSync(join(paper, "figures"));
    writeFileSync(join(paper, "figures", "second view.png"), Buffer.from([0x89, 0x50, 0x4e, 0x47, 4]));
    writeFileSync(join(paper, "refs.bib"), "@book{a, title={A}}\n");
    writeFileSync(join(paper, "mystyle.sty"), "\\relax\n");
    writeFileSync(join(paper, "diary.txt"), "private\n");
  });

  const service = (folders: Record<string, string[]> = { s1: [space] }) => new LatexService({
    home, platform: "darwin", arch: "arm64", sandboxAvailable: () => true,
    spaceFolders: (id) => { const f = folders[id]; if (!f) throw new Error(`no such space: ${id}`); return f; },
    publishStatus: () => {}, publishCompiled: () => {},
  });

  /** What a compile leaves in the paper's build folder: Tectonic's list of what it read. */
  const built = (latex: LatexService, lines: string[]) => {
    const build = latex.compiler.buildOf("s1", paper, "main.tex");
    mkdirSync(join(build, "current"), { recursive: true });
    const run = join(build, "run-1234");
    writeFileSync(join(build, "current", "inputs.mk"), `${run}/main.pdf : main.tex${lines.map((l) => ` \\\n  ${l.replace("RUN", run)}`).join("")}\n`);
  };

  it("before any compile, zips what the sources name and nothing else, and says what is missing", async () => {
    const latex = service();
    const out = await latex.exportPaper({ spaceId: "s1", project: paper, main: "main.tex" });
    expect(out.path.endsWith("/export/coffee.zip")).toBe(true);
    expect(out.path.startsWith(join(home, "latex", "builds"))).toBe(true);
    const files = unzip(out.path);
    expect([...files.keys()].sort()).toEqual(["figures/second view.png", "main.tex", "mystyle.sty", "pic.png", "refs.bib", "sections/one.tex"]);
    expect(files.get("pic.png")).toEqual(readFileSync(join(paper, "pic.png")));
    expect(files.get("sections/one.tex")!.toString()).toBe("Hello.\n");
    expect(out.left).toEqual([{ name: "gone.png", why: "missing" }]);
    // Only the finished ZIP is left in the folder.
    expect(readdirSync(join(out.path, ".."))).toEqual(["coffee.zip"]);
  });

  it("adds what the last compile read, mapped back from its run folder, with folders kept", async () => {
    const latex = service();
    writeFileSync(join(paper, "sections", "fig data.csv"), "1,2\n");
    built(latex, ["RUN/pic.png", "RUN/sections/fig data.csv", "RUN/mystyle.sty"]);
    const out = await latex.exportPaper({ spaceId: "s1", project: paper, main: "main.tex" });
    expect(out.files).toContain("sections/fig data.csv");
    expect(unzip(out.path).get("sections/fig data.csv")!.toString()).toBe("1,2\n");
    expect(out.files).not.toContain("diary.txt");
  });

  it("passes over what the run made itself, which Tectonic lists as it lists the paper's files", async () => {
    const latex = service();
    built(latex, ["RUN/main.aux", "RUN/main.bbl", "RUN/pic.png"]);
    const out = await latex.exportPaper({ spaceId: "s1", project: paper, main: "main.tex" });
    expect(out.left).toEqual([{ name: "gone.png", why: "missing" }]);
  });

  it("leaves out a listed file outside the folder, behind a symlink out of it, a named pipe and a secret", async () => {
    const latex = service();
    writeFileSync(join(space, "outside.txt"), "nope\n");
    writeFileSync(join(root, "far.txt"), "nope\n");
    symlinkSync(join(root, "far.txt"), join(paper, "link.txt"));
    writeFileSync(join(paper, ".env"), "TOKEN=1\n");
    if (process.platform !== "win32") execFileSync("mkfifo", [join(paper, "pipe.tex")]);
    built(latex, ["RUN/../outside.txt", "RUN/link.txt", "RUN/.env", ...(process.platform !== "win32" ? ["RUN/pipe.tex"] : [])]);
    const out = await latex.exportPaper({ spaceId: "s1", project: paper, main: "main.tex" });
    expect(out.files.sort()).toEqual(["figures/second view.png", "main.tex", "mystyle.sty", "pic.png", "refs.bib", "sections/one.tex"]);
    expect(out.left).toEqual(expect.arrayContaining([
      { name: join(space, "outside.txt"), why: "outside" },
      { name: "link.txt", why: "outside" },
      { name: ".env", why: "private" },
      ...(process.platform !== "win32" ? [{ name: "pipe.tex", why: "missing" }] : []),
    ]));
  });

  it.skipIf(process.platform === "win32")("keeps a link's own name in the ZIP when it leads to a file inside the paper", async () => {
    const latex = service();
    symlinkSync("pic.png", join(paper, "cover.png"));
    built(latex, ["RUN/cover.png"]);
    const out = await latex.exportPaper({ spaceId: "s1", project: paper, main: "main.tex" });
    expect(out.files).toEqual(expect.arrayContaining(["cover.png", "pic.png"]));
    expect(unzip(out.path).get("cover.png")).toEqual(readFileSync(join(paper, "pic.png")));
  });

  it("refuses a paper outside the space's folders, as a compile does", async () => {
    const latex = service({ s1: [space], s2: [join(root, "elsewhere")] });
    mkdirSync(join(root, "elsewhere"));
    await expect(latex.exportPaper({ spaceId: "s2", project: paper, main: "main.tex" })).rejects.toThrow(/not in this space's folders/);
  });

  it("writes each space's export into that space's own build folder", async () => {
    const latex = service({ s1: [space], s3: [space] });
    const a = await latex.exportPaper({ spaceId: "s1", project: paper, main: "main.tex" });
    const b = await latex.exportPaper({ spaceId: "s3", project: paper, main: "main.tex" });
    expect(a.path).not.toBe(b.path);
  });

  it("names the ZIP after the folder when the main file is main", async () => {
    const latex = service();
    const out = await latex.exportPaper({ spaceId: "s1", project: paper, main: "main.tex" });
    expect(out.path.split("/").at(-1)).toBe("coffee.zip");
  });
});
