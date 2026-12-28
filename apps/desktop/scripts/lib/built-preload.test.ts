import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { builtPreloadProblems } from "./built-preload.mjs";

function folder(files: Record<string, string>): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "built-preload-"));
  for (const [name, text] of Object.entries(files)) {
    fs.mkdirSync(path.dirname(path.join(dir, name)), { recursive: true });
    fs.writeFileSync(path.join(dir, name), text);
  }
  return dir;
}

const GOOD = `"use strict";\nconst electron = require("electron");\nelectron.contextBridge.exposeInMainWorld("realm", {});\n`;

describe("builtPreloadProblems", () => {
  it("passes index.cjs alone, requiring only electron", () => {
    expect(builtPreloadProblems(folder({ "index.cjs": GOOD }))).toEqual([]);
  });

  it("fails on a second chunk", () => {
    expect(builtPreloadProblems(folder({ "index.cjs": GOOD, "chunks/contracts-a1b2.cjs": "module.exports = {};" })))
      .toEqual([`a file besides index.cjs: ${path.join("chunks", "contracts-a1b2.cjs")}`]);
  });

  it("fails on a require of a node: module or a file", () => {
    expect(builtPreloadProblems(folder({ "index.cjs": `${GOOD}const fs = require("node:fs");\nconst c = require('./chunk.cjs');\n` })))
      .toEqual(["requires node:fs", "requires ./chunk.cjs"]);
  });

  it("fails on an ESM build", () => {
    expect(builtPreloadProblems(folder({ "index.mjs": `import { contextBridge } from "electron";\n` })))
      .toEqual(["a file besides index.cjs: index.mjs", "no index.cjs"]);
  });

  it("fails on a dynamic import", () => {
    expect(builtPreloadProblems(folder({ "index.cjs": `${GOOD}import("./later.js");\n` }))).toEqual(["imports ./later.js"]);
  });
});
