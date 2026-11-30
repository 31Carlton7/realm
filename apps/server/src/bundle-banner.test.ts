import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

/** Every source file under `dir`, tests aside. */
function sources(dir: string): string[] {
  if (!existsSync(dir)) return [];
  return readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
    const p = join(dir, e.name);
    if (e.isDirectory()) return e.name === "node_modules" ? [] : sources(p);
    return /\.tsx?$/.test(e.name) && !/\.test\.tsx?$/.test(e.name) ? [p] : [];
  });
}

describe("the server bundle's banner", () => {
  it("is the only top-level createRequire: a second one is a SyntaxError that stops the server at boot", () => {
    // tsup.config.ts opens the bundle with `import { createRequire } from "node:module"`. A module
    // that imports it too is inlined beside it, and the built server fails to parse, though every
    // test and the build pass. `process.getBuiltinModule("node:module")` is the way in (preview.ts).
    const banner = readFileSync(join(__dirname, "../tsup.config.ts"), "utf8");
    expect(banner).toContain('import { createRequire } from "node:module"');
    const root = join(__dirname, "../../..");
    // The server's own source and the workspace packages it depends on, which the bundle inlines.
    const deps = JSON.parse(readFileSync(join(__dirname, "../package.json"), "utf8")).dependencies as Record<string, string>;
    const inlined = readdirSync(join(root, "packages")).filter((p) => {
      const pkg = join(root, "packages", p, "package.json");
      return existsSync(pkg) && JSON.parse(readFileSync(pkg, "utf8")).name in deps;
    });
    expect(inlined).toContain("contracts");
    const offenders = [...sources(join(root, "apps/server/src")), ...inlined.flatMap((p) => sources(join(root, "packages", p, "src")))]
      .filter((f) => /^import[^;]*\bcreateRequire\b[^;]*from\s+["']node:module["']/m.test(readFileSync(f, "utf8")));
    expect(offenders.map((f) => f.slice(root.length + 1))).toEqual([]);
  });
});
