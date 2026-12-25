import { spawnSync } from "node:child_process";
import { copyFileSync, mkdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { tempDir } from "@realm/test-utils";

const here = dirname(fileURLToPath(import.meta.url));

/** A scratch repo holding copies of the guard, at version 1.2.3, with the hashes folder as `hashes` writes it. */
function scratch(hashes?: (dir: string) => void) {
  const root = tempDir("realm-check-hashes-");
  mkdirSync(join(root, "scripts"), { recursive: true });
  for (const file of ["check-server-hashes.mjs", "release-server.mjs"]) copyFileSync(join(here, file), join(root, "scripts", file));
  mkdirSync(join(root, "apps", "desktop", "release", "server"), { recursive: true });
  writeFileSync(join(root, "apps", "desktop", "package.json"), JSON.stringify({ version: "1.2.3" }));
  hashes?.(join(root, "apps", "desktop", "release", "server"));
  return root;
}

function run(root: string, env: Record<string, string> = {}) {
  const { REALM_DIST_WITHOUT_SERVER_HASHES: _, ...rest } = process.env;
  return spawnSync(process.execPath, [join(root, "scripts", "check-server-hashes.mjs")], { encoding: "utf8", env: { ...rest, ...env } });
}

describe("check-server-hashes.mjs", () => {
  it("exits 1 with a [dist] message when the folder has no hashes", () => {
    const r = run(scratch());
    expect(r.status).toBe(1);
    expect(r.stderr).toMatch(/^\[dist\] .*SHA256SUMS is missing/);
  });

  it("exits 0 for this version's hashes", () => {
    const root = scratch((dir) => {
      writeFileSync(join(dir, "SHA256SUMS"), ["x64", "arm64"].map((arch) => `${"a".repeat(64)}  realm-server-1.2.3-linux-${arch}.tar.gz`).join("\n") + "\n");
      writeFileSync(join(dir, "claude.json"), JSON.stringify({ "linux-x64": { version: "1" }, "linux-arm64": { version: "1" } }));
    });
    expect(run(root).status).toBe(0);
  });

  it("exits 0 without hashes only under the override", () => {
    expect(run(scratch(), { REALM_DIST_WITHOUT_SERVER_HASHES: "1" }).status).toBe(0);
  });
});
