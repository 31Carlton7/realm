/**
 * What one write changed in a file, as whole lines: `before` is `kept + was + rest` and `after` is
 * `kept + wrote + rest`, where `kept` ends at a line break and `rest` starts a line. One pass from each
 * end, so a 512 KB file costs one scan, however its lines fall. An agent's edit tool changes one place
 * at a time; a write of the whole file is one change from the first line that differs to the last.
 */
export type LineChange = { at: number; was: string; wrote: string };

export function lineChange(before: string, after: string): LineChange | null {
  if (before === after) return null;
  const most = Math.min(before.length, after.length);
  let p = 0;
  while (p < most && before.charCodeAt(p) === after.charCodeAt(p)) p++;
  p = before.lastIndexOf("\n", p - 1) + 1;
  let s = 0;
  while (s < most - p && before.charCodeAt(before.length - 1 - s) === after.charCodeAt(after.length - 1 - s)) s++;
  let end = after.length - s;
  if (end > p && after.charCodeAt(end - 1) !== 10) {
    const br = after.indexOf("\n", end);
    end = br < 0 ? after.length : br + 1;
  }
  const rest = after.length - end;
  return { at: p, was: before.slice(p, before.length - rest), wrote: after.slice(p, end) };
}

/** How many lines `text` holds, a last line without its break counted. */
export function linesIn(text: string): number {
  if (text === "") return 0;
  let n = 1;
  for (let i = text.indexOf("\n"); i >= 0 && i < text.length - 1; i = text.indexOf("\n", i + 1)) n++;
  return n;
}

export type AgentEditSummary = { lines: number; kind: "added" | "changed" | "removed" };

/** The pill's words for what the agent's edits since the last Undo did. Lines it wrote are counted;
 *  an edit that only took lines out counts the lines it took. */
export function summarize(hunks: readonly { was: string; wrote: string }[]): AgentEditSummary | null {
  if (hunks.length === 0) return null;
  const wrote = hunks.reduce((n, h) => n + linesIn(h.wrote), 0);
  if (wrote === 0) return { lines: hunks.reduce((n, h) => n + linesIn(h.was), 0), kind: "removed" };
  return { lines: wrote, kind: hunks.every((h) => h.was === "") ? "added" : "changed" };
}

export function summaryWords(s: AgentEditSummary): string {
  return `${s.lines} ${s.lines === 1 ? "line" : "lines"} ${s.kind} by the agent`;
}
