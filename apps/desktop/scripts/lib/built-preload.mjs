/**
 * What is wrong with a built preload folder (apps/desktop/out/preload) for a sandboxed window: a
 * sandboxed preload can require only electron and a few Node built-ins, and cannot load a second
 * file of its own, so the build must be index.cjs alone, requiring nothing but electron.
 */
import fs from "node:fs";
import path from "node:path";

export function builtPreloadProblems(dir) {
  if (!fs.existsSync(dir)) return [`no folder at ${dir}`];
  const problems = [];
  const files = fs.readdirSync(dir, { recursive: true }).map(String).filter((f) => fs.statSync(path.join(dir, f)).isFile());
  for (const f of files) if (f !== "index.cjs") problems.push(`a file besides index.cjs: ${f}`);
  if (!files.includes("index.cjs")) return [...problems, "no index.cjs"];
  const text = fs.readFileSync(path.join(dir, "index.cjs"), "utf8");
  for (const m of text.matchAll(/\brequire\(\s*["'`]([^"'`]+)["'`]\s*\)/g)) if (m[1] !== "electron") problems.push(`requires ${m[1]}`);
  for (const m of text.matchAll(/\bimport\(\s*["'`]([^"'`]+)["'`]\s*\)|^\s*import\s[^(]*?from\s*["'`]([^"'`]+)["'`]/gm)) problems.push(`imports ${m[1] ?? m[2]}`);
  return problems;
}
