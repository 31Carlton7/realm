// Runs on GitHub runners only (latex-engine.yml), where REALM_LATEX_LIVE is set: it downloads the pinned
// Tectonic from its GitHub release, checks it, and compiles real projects, including stopping a running
// compile and one that runs past its time. Those send real signals, so this never runs on a person's Mac.
import { cpSync, existsSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { beforeAll, describe, expect, it } from "vitest";
import { tempDir } from "@realm/test-utils";
import { LATEX_TEMPLATES, type LatexEngineStatus } from "@realm/contracts";
import { probeSandboxExec } from "../sandbox/service";
import { newLatexDocument } from "./new-document";
import { LatexService } from "./service";

const live = process.env.REALM_LATEX_LIVE === "1";
const SAMPLE = join(__dirname, "fixtures", "sample");
const SPACE = "space-1";

// Off macOS there is no sandbox for a compile, so Realm neither installs nor compiles there.
describe.skipIf(!live || process.platform === "darwin")("Tectonic where compiles cannot be sandboxed", () => {
  it("says unsupported, and refuses to install or compile", async () => {
    const home = tempDir("realm-latex-live-");
    const space = tempDir("realm-latex-space-");
    cpSync(SAMPLE, join(space, "sample"), { recursive: true });
    const latex = new LatexService({ home, sandboxAvailable: () => probeSandboxExec().available, spaceFolders: () => [space], publishStatus: () => {}, publishCompiled: () => {} });
    expect(latex.status()).toMatchObject({ state: "unsupported", confined: false });
    expect(() => latex.install()).toThrow(/only where it can sandbox the compile/);
    await expect(latex.compile({ spaceId: SPACE, project: join(space, "sample"), main: "main.tex" })).rejects.toMatchObject({ code: "LATEX_UNCONFINED" });
    expect(existsSync(join(home, "latex"))).toBe(false);
    console.log(`${process.platform}: unsupported, install and compile refused`);
  });
});

describe.skipIf(!live || process.platform !== "darwin")("Tectonic, for real", { timeout: 600_000 }, () => {
  const statuses: LatexEngineStatus[] = [];
  let home = "";
  let space = "";
  let latex: LatexService;
  let sample = "";
  const project = (name: string, change?: (dir: string) => void) => {
    const dir = join(space, name);
    cpSync(SAMPLE, dir, { recursive: true });
    change?.(dir);
    return dir;
  };
  beforeAll(() => {
    home = tempDir("realm-latex-live-");
    space = tempDir("realm-latex-space-");
    latex = new LatexService({
      home,
      sandboxAvailable: () => probeSandboxExec().available,
      spaceFolders: (id) => (id === SPACE ? [space] : []),
      publishStatus: (s) => statuses.push(s),
      publishCompiled: () => {},
    });
    sample = project("sample");
  });

  it("downloads the pinned Tectonic, checks it and installs it", async () => {
    expect(latex.status().state).toBe("missing");
    latex.install();
    const end = await new Promise<LatexEngineStatus>((resolve) => {
      const timer = setInterval(() => {
        const last = statuses.at(-1);
        if (last && last.state !== "installing") { clearInterval(timer); resolve(last); }
      }, 200);
    });
    expect(end).toMatchObject({ state: "ready", error: null, version: "0.17.0" });
    const received = statuses.filter((s) => s.state === "installing").map((s) => s.receivedBytes);
    expect(received.at(-1)).toBe(end.totalBytes);
    expect(received).toEqual([...received].sort((a, b) => a - b));
    expect(existsSync(latex.engine.binary())).toBe(true);
    console.log(`installed: ${end.totalBytes} bytes in ${received.length} progress events, confined=${end.confined}`);
  });

  it("compiles the sample, fetching its packages, with citations resolved", async () => {
    const r = await latex.compile({ spaceId: SPACE, project: sample, main: "main.tex" });
    console.log(`first compile: ${r.state} in ${r.durationMs} ms, confined=${r.confined}`);
    expect(r.state).toBe("ok");
    expect(r.errors).toEqual([]);
    expect(readFileSync(r.pdfPath!).subarray(0, 5).toString()).toBe("%PDF-");
    expect(existsSync(r.synctexPath!)).toBe(true);
    expect(r.log).not.toMatch(/Citation `[^']+' on page \d+ undefined/);
    expect(r.confined).toBe(true);

    const warm = await latex.compile({ spaceId: SPACE, project: sample, main: "main.tex" });
    console.log(`warm compile: ${warm.state} in ${warm.durationMs} ms`);
    expect(warm.state).toBe("ok");
  });

  it("compiles every New LaTeX document template with no errors and nothing undefined", async () => {
    for (const template of LATEX_TEMPLATES) {
      const main = await newLatexDocument(space, template, `template-${template}`);
      const r = await latex.compile({ spaceId: SPACE, project: join(space, main, ".."), main: "main.tex" });
      console.log(`template ${template}: ${r.state} in ${r.durationMs} ms`);
      expect(r.errors, template).toEqual([]);
      expect(r.state, template).toBe("ok");
      expect(r.log, template).not.toMatch(/undefined (?:on input line|references)|Citation `[^']+' on page \d+ undefined/);
    }
  });

  it("reports the broken delimiter in sections/model.tex line 3, keeping the last good PDF", async () => {
    const broken = project("broken");
    const good = await latex.compile({ spaceId: SPACE, project: broken, main: "main.tex" });
    expect(good.state).toBe("ok");
    const before = readFileSync(good.pdfPath!);
    const model = join(broken, "sections", "model.tex");
    writeFileSync(model, readFileSync(model, "utf8").replace("T_a\\bigr),", "T_a\\bigr,"));
    const r = await latex.compile({ spaceId: SPACE, project: broken, main: "main.tex" });
    expect(r.state).toBe("failed");
    expect(r.errors[0]).toEqual({ file: "sections/model.tex", line: 3, plainMessage: "A bracket or delimiter is missing or does not match.", texMessage: "Missing delimiter (. inserted)." });
    expect(r.pdfPath).toBe(good.pdfPath);
    expect(readFileSync(r.pdfPath!).equals(before)).toBe(true);
  });

  it("replaces a running compile with a newer one", async () => {
    const looping = project("looping", (dir) => writeFileSync(join(dir, "loop.tex"), "\\documentclass{article}\\begin{document}\\def\\x{\\x}\\x\\end{document}\n"));
    const started = Date.now();
    const a = latex.compile({ spaceId: SPACE, project: looping, main: "loop.tex", timeoutMs: 120_000 });
    await new Promise((r) => setTimeout(r, 2_000));
    const b = latex.compile({ spaceId: SPACE, project: looping, main: "loop.tex", timeoutMs: 120_000 });
    const ra = await a;
    console.log(`replaced after ${Date.now() - started} ms`);
    expect(ra.state).toBe("superseded");
    expect(Date.now() - started).toBeLessThan(10_000);
    latex.compiler.stopAll();
    expect((await b).state).toBe("superseded");
  });

  it("stops a compile that runs past its time", async () => {
    const looping = project("timeout", (dir) => writeFileSync(join(dir, "loop.tex"), "\\documentclass{article}\\begin{document}\\def\\x{\\x}\\x\\end{document}\n"));
    const started = Date.now();
    const r = await latex.compile({ spaceId: SPACE, project: looping, main: "loop.tex", timeoutMs: 3_000 });
    expect(r.state).toBe("timeout");
    expect(Date.now() - started).toBeLessThan(10_000);
  });

  it("refuses a project outside the space", async () => {
    const elsewhere = join(tempDir("realm-latex-elsewhere-"), "sample");
    cpSync(SAMPLE, elsewhere, { recursive: true });
    await expect(latex.compile({ spaceId: SPACE, project: elsewhere, main: "main.tex" })).rejects.toThrow(/not in this space's folders/);
  });

  it("on macOS, keeps a document from writing outside its output folder or reading outside the project", async () => {
    const outside = tempDir("realm-latex-outside-");
    writeFileSync(join(outside, "secret.txt"), "secret");
    const escape = project("escape", (dir) => writeFileSync(join(dir, "main.tex"), [
      "\\documentclass{article}\\begin{document}",
      `\\IfFileExists{\\detokenize{${join(outside, "secret.txt")}}}{\\errmessage{read outside the project}}{}`,
      "\\newwrite\\w\\immediate\\openout\\w=../escaped.txt\\immediate\\write\\w{x}\\immediate\\closeout\\w",
      "\\end{document}",
    ].join("\n")));
    const r = await latex.compile({ spaceId: SPACE, project: escape, main: "main.tex" });
    expect(r.log).not.toContain("read outside the project");
    expect(r.state).toBe("failed");
    // \openout is relative to the output folder, so ../ is the project's build folder under the home.
    const builds = join(home, "latex", "builds");
    expect(readdirSync(builds, { recursive: true }).map(String).filter((f) => f.endsWith("escaped.txt"))).toEqual([]);
  });
});
