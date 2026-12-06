import { describe, expect, it } from "vitest";
import { execFileSync } from "node:child_process";
import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";

/** The Electron binary the packaged server runs under, or null where it was never downloaded. */
function electronBinary(): string | null {
  try {
    return createRequire(join(import.meta.dirname, "../../desktop/package.json"))("electron") as string;
  } catch {
    return null;
  }
}

/** A one-file asar archive: a size pickle, a header pickle holding the JSON index, then the bytes. */
function writeAsar(path: string, name: string, body: string): void {
  const json = Buffer.from(JSON.stringify({ files: { [name]: { size: Buffer.byteLength(body), offset: "0" } } }));
  const padded = Math.ceil(json.length / 4) * 4;
  const header = Buffer.alloc(8 + padded);
  header.writeUInt32LE(4 + padded, 0);
  header.writeUInt32LE(json.length, 4);
  json.copy(header, 8);
  const size = Buffer.alloc(8);
  size.writeUInt32LE(4, 0);
  size.writeUInt32LE(header.length, 4);
  writeFileSync(path, Buffer.concat([size, header, Buffer.from(body)]));
}

const electron = electronBinary();

describe("the server's fs under Electron", () => {
  it("main.ts loads plain-fs before any other module", () => {
    const main = readFileSync(join(import.meta.dirname, "main.ts"), "utf8");
    expect(main.match(/^import .*$/m)?.[0]).toBe('import "./plain-fs";');
  });

  it.skipIf(!electron)("sees another Realm.app's app.asar as a file, and does not hold it open", () => {
    const dir = mkdtempSync(join(tmpdir(), "realm-plain-fs-"));
    try {
      const resources = join(dir, "Realm.app", "Contents", "Resources");
      mkdirSync(resources, { recursive: true });
      const archive = join(resources, "app.asar");
      writeAsar(archive, "main.js", "hi");
      const script = join(dir, "probe.mjs");
      writeFileSync(script, [
        `await import(${JSON.stringify(join(import.meta.dirname, "plain-fs.ts"))});`,
        `const fs = await import("node:fs");`,
        `const archive = ${JSON.stringify(archive)};`,
        `const isDirectory = fs.statSync(archive).isDirectory();`,
        `const bytes = fs.readFileSync(archive).length;`,
        `console.log(JSON.stringify({ isDirectory, bytes }));`,
      ].join("\n"));
      const out = execFileSync(electron!, [script], { env: { ...process.env, ELECTRON_RUN_AS_NODE: "1" }, encoding: "utf8" });
      // Under Electron's asar-aware fs the stat answers as the archive's root directory, the read fails
      // with ENOENT, and the archive stays open for the life of the process.
      expect(JSON.parse(out.trim().split("\n").at(-1)!)).toEqual({ isDirectory: false, bytes: readFileSync(archive).length });
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
