import type { LatexError } from "@realm/contracts";

/** The text TeX had read on `line` when it stopped: what follows `l.N` after the first error in the
 *  log. Null when the log does not show it (cut, or an error TeX gives no line for). */
export function texNear(log: string, line: number): string | null {
  const start = log.search(/^! /m);
  if (start < 0) return null;
  const m = new RegExp(`^l\\.${line} ?(.*)$`, "m").exec(log.slice(start));
  return m?.[1] || null;
}

/** One run of the log as the drawer draws it: TeX's error lines in red, the `l.N` line of the error
 *  marked, everything else plain. Plain lines are joined into one run, so a long log is a handful of
 *  text nodes rather than one element a line. */
export type LogRun = { kind: "plain" | "error" | "at"; text: string };

export function logRuns(log: string): LogRun[] {
  const runs: LogRun[] = [];
  for (const line of log.split("\n")) {
    const kind = line.startsWith("! ") ? "error" : /^l\.\d+/.test(line) ? "at" : "plain";
    const last = runs.at(-1);
    if (kind === "plain" && last?.kind === "plain") last.text += `${line}\n`;
    else runs.push({ kind, text: `${line}\n` });
  }
  return runs;
}

/** What the agent is asked, with TeX's own words set apart as quoted text so they read as the log's,
 *  never as the request. */
export function askToFix(error: LatexError | null, file: string): string {
  const where = error?.line ? `${error.file ?? file}, line ${error.line}` : error?.file ?? file;
  const lines = [`The LaTeX in ${where} does not compile. Please fix it.`];
  if (error) {
    lines.push("", error.plainMessage);
    if (error.texMessage && error.texMessage !== error.plainMessage) lines.push("", "TeX said:", ...error.texMessage.split("\n").map((l) => `> ${l}`));
  }
  return lines.join("\n");
}
