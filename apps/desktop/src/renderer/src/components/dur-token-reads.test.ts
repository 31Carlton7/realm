import { readFileSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { rendererDir as findRendererDir } from "../test-utils/read-styles";

/* The built stylesheet writes `320ms` as `.32s`, so `parseFloat` on a `--dur-*` token reads 0.32 and a
   moment drawn in script is over before it is seen. Reads go through `ms` (edge-blur.ts), or handle the
   unit themselves. */

const rendererDir = findRendererDir();
const sources = (dir: string): string[] => readdirSync(dir).flatMap((name) => {
  const path = join(dir, name);
  if (statSync(path).isDirectory()) return sources(path);
  return /\.tsx?$/.test(name) && !/\.test\.tsx?$/.test(name) ? [path] : [];
});

/** Each `parseFloat(…)` or `Number(…)` call in `text` whose argument names a `--dur-` token. */
function bareDurationReads(text: string): string[] {
  const found: string[] = [];
  for (const call of text.matchAll(/\b(?:parseFloat|Number)\(/g)) {
    const start = call.index! + call[0].length;
    let depth = 1, end = start;
    while (end < text.length && depth > 0) {
      if (text[end] === "(") depth++;
      else if (text[end] === ")") depth--;
      end++;
    }
    const argument = text.slice(start, end - 1);
    if (/["'`]--dur-/.test(argument)) found.push(`${call[0]}${argument})`);
  }
  return found;
}

describe("duration tokens are read in milliseconds", () => {
  it("catches a bare read and passes one wrapped in ms", () => {
    expect(bareDurationReads(`const d = parseFloat(root.getPropertyValue("--dur-move")) || 0;`)).toHaveLength(1);
    expect(bareDurationReads(`const d = Number(style.getPropertyValue('--dur-fast').trim());`)).toHaveLength(1);
    expect(bareDurationReads(`const d = ms(root.getPropertyValue("--dur-move"));`)).toEqual([]);
    expect(bareDurationReads(`const w = parseFloat(style.getPropertyValue("--edge-blur"));`)).toEqual([]);
  });

  it("no renderer source reads a --dur- token with parseFloat or Number", () => {
    const offenders = sources(rendererDir).flatMap((file) =>
      bareDurationReads(readFileSync(file, "utf8")).map((call) => `${file.slice(rendererDir.length + 1)}: ${call}`));
    expect(offenders).toEqual([]);
  });
});
