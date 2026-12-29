import { createHash } from "node:crypto";
import { EventEmitter } from "node:events";
import { mkdirSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { join, relative } from "node:path";
import { PassThrough } from "node:stream";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { tempDir } from "@realm/test-utils";
import type { LatexCompileResult } from "@realm/contracts";
import { DocumentPreviewServer } from "../documents/preview";
import type { CompileChild, SpawnCompile } from "./compile";
import { latexBuildsDir, tectonicBinary } from "./engine";
import { LatexService } from "./service";

// Every process here is a fake: a compile that gets past the checks "runs" by writing a PDF.

class FakeChild extends EventEmitter {
  stdout = new PassThrough();
  stderr = new PassThrough();
  pid = 4242;
}

let root: string;
let home: string;
let space: string;
let other: string;
let user: string;
beforeEach(() => {
  root = realpathSync(tempDir("realm-latex-service-"));
  home = join(root, "realm-home");
  user = join(root, "someone");
  space = join(user, "spaces", "paper");
  other = join(user, "spaces", "other");
  for (const dir of [join(space, "draft"), join(other, "draft"), join(user, ".ssh")]) mkdirSync(dir, { recursive: true });
  for (const dir of [join(space, "draft"), join(other, "draft"), join(user, ".ssh")]) writeFileSync(join(dir, "main.tex"), "\\documentclass{article}\n");
  mkdirSync(join(home, "latex", "tectonic-0.17.0"), { recursive: true });
  writeFileSync(tectonicBinary(home, "darwin"), "#!/bin/sh\n");
  // A seed already filled (compile.ts), so each compile here is one spawn.
  mkdirSync(join(home, "latex", "seed", "cache"), { recursive: true });
  writeFileSync(join(home, "latex", "seed", "ready"), "");
});

function service(o: { platform?: string; sandbox?: boolean; afterCheck?: () => void; spawnFails?: boolean } = {}) {
  const spawned: string[][] = [];
  const published: LatexCompileResult[] = [];
  const timers: number[] = [];
  const spawn: SpawnCompile = (_command, args, { cwd }) => {
    spawned.push([cwd, ...args]);
    if (o.spawnFails) throw new Error("spawn EACCES");
    const child = new FakeChild();
    const out = args[args.indexOf("--outdir") + 1]!;
    setImmediate(() => {
      writeFileSync(join(out, "main.pdf"), "%PDF-");
      child.emit("close", 0, null);
    });
    return child as unknown as CompileChild;
  };
  const latex = new LatexService({
    home, userHome: user, platform: o.platform ?? "darwin", arch: "arm64",
    sandboxAvailable: () => o.sandbox ?? true,
    spaceFolders: (id) => {
      if (id === "s1") return [space];
      if (id === "swap") { o.afterCheck?.(); return [space]; }
      if (id === "s2") return [other];
      // Another space that holds the same folder as s1.
      if (id === "s3") return [space];
      if (id === "home") return [user];
      throw new Error(`no such space: ${id}`);
    },
    publishStatus: () => {}, publishCompiled: (r) => { published.push(r); },
    compiler: {
      spawn, killGroup: () => { throw new Error("nothing to stop"); },
      setTimeout: (fn, ms) => { timers.push(ms); return setTimeout(fn, ms); },
      clearTimeout: (t) => clearTimeout(t as NodeJS.Timeout),
    },
  });
  return { latex, spawned, timers, published };
}

describe("LatexService.compile", () => {
  it("compiles a project in the space's own folder", async () => {
    const { latex, spawned } = service();
    const r = await latex.compile({ spaceId: "s1", project: join(space, "draft"), main: "main.tex" });
    expect(r).toMatchObject({ state: "ok", confined: true });
    expect(spawned).toHaveLength(1);
  });

  it("answers and publishes a compile that throws, so a compile it replaced stops waiting", async () => {
    const { latex, published } = service({ spawnFails: true });
    const r = await latex.compile({ spaceId: "s1", project: join(space, "draft"), main: "main.tex" });
    expect(r).toMatchObject({ state: "failed", errors: [{ file: null, line: null, plainMessage: "spawn EACCES" }] });
    expect(published).toEqual([r]);
  });

  it("gives the compile the caller's time limit", async () => {
    const { latex, timers } = service();
    await latex.compile({ spaceId: "s1", project: join(space, "draft"), main: "main.tex", timeoutMs: 12_345 });
    expect(timers).toContain(12_345);
  });

  it("refuses a folder in another space, a wide folder, a secret one, a symlink out and ..", async () => {
    const { latex, spawned } = service();
    symlinkSync(join(other, "draft"), join(space, "linked"));
    const refused = [
      ["s1", join(other, "draft"), /not in this space's folders/],
      ["s1", "/Users", /not in this space's folders/],
      ["s1", join(user, ".ssh"), /not in this space's folders/],
      ["s1", join(space, "linked"), /not in this space's folders/],
      ["s1", join(space, "draft", "..", "..", "other", "draft"), /not in this space's folders/],
      // A space whose folder is the home folder still cannot compile the whole of it, or its secrets.
      ["home", user, /too wide/],
      ["home", join(user, ".ssh"), /holds secrets/],
    ] as const;
    for (const [spaceId, project, reason] of refused) {
      await expect(latex.compile({ spaceId, project, main: "main.tex" }), project).rejects.toThrow(reason);
    }
    await expect(latex.compile({ spaceId: "nope", project: join(space, "draft"), main: "main.tex" })).rejects.toThrow(/no such space/);
    expect(spawned).toEqual([]);
  });

  it("compiles the folder it checked, not a symlink swapped in after the check", async () => {
    const link = join(space, "linked");
    symlinkSync(join(space, "draft"), link);
    // The space's folders are asked for after the project's real path is taken: swap the link then.
    const { latex, spawned } = service({ afterCheck: () => { rmSync(link); symlinkSync(join(other, "draft"), link); } });
    const r = await latex.compile({ spaceId: "swap", project: link, main: "main.tex" });
    expect(r).toMatchObject({ state: "ok", project: join(space, "draft"), main: join(space, "draft", "main.tex") });
    expect(spawned).toHaveLength(1);
    expect(spawned[0]!.join("\n")).not.toContain(other);
  });

  it("refuses a secret folder even inside the space", async () => {
    const { latex, spawned } = service();
    mkdirSync(join(space, ".ssh"));
    writeFileSync(join(space, ".ssh", "main.tex"), "x");
    await expect(latex.compile({ spaceId: "s1", project: join(space, ".ssh"), main: "main.tex" })).rejects.toThrow(/holds secrets/);
    expect(spawned).toEqual([]);
  });

  it("refuses to compile at all where the compile could not be sandboxed", async () => {
    for (const o of [{ platform: "linux" }, { platform: "win32" }, { platform: "darwin", sandbox: false }]) {
      const { latex, spawned } = service(o);
      expect(latex.status().state).toBe("unsupported");
      await expect(latex.compile({ spaceId: "s1", project: join(space, "draft"), main: "main.tex" })).rejects.toMatchObject({ code: "LATEX_UNCONFINED" });
      expect(spawned).toEqual([]);
    }
  });
});

describe("the compiled PDF through the preview server", () => {
  let preview: DocumentPreviewServer | null = null;
  afterEach(async () => { await preview?.close(); preview = null; });

  it("is served at its own space's address, and nothing another space can work out leads to it", async () => {
    const { latex } = service();
    const a = await latex.compile({ spaceId: "s1", project: join(space, "draft"), main: "main.tex" });
    const b = await latex.compile({ spaceId: "s2", project: join(other, "draft"), main: "main.tex" });
    const same = await latex.compile({ spaceId: "s3", project: join(space, "draft"), main: "main.tex" });
    preview = new DocumentPreviewServer({ rootOf: () => null, katexDir: null, visNetworkDir: null, latexBuilds: latexBuildsDir(home) });
    const port = await preview.listen();
    // The token is the one every previewed page carries in its own address.
    const get = (rel: string) => fetch(`http://127.0.0.1:${port}/p/${preview!.token}/_latex/${rel}`).then((r) => r.status);
    const rel = (pdf: string) => relative(latexBuildsDir(home), pdf);
    expect(await get(rel(a.pdfPath!))).toBe(200);
    expect(await get(rel(b.pdfPath!))).toBe(200);
    // A page in space B knows A's paper by its path: every key made from that path alone is a 404.
    const paper = `${join(space, "draft")}\0${join(space, "draft", "main.tex")}`;
    for (const made of [paper, `s1\0${paper}`]) {
      const hash = createHash("sha256").update(made).digest("hex");
      for (const key of [hash.slice(0, 16), hash.slice(0, 32), hash]) expect(await get(`${key}/current/main.pdf`)).toBe(404);
    }
    // Compiled in another space, the same paper is at an address of that space's own.
    expect(rel(same.pdfPath!)).not.toBe(rel(a.pdfPath!));
  });
});
