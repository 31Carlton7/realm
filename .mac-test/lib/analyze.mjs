/**
 * From what one launch logged to what the drags did to the strip, and from launches to a verdict.
 *
 * Inputs, all times in epoch ms:
 *   bounds  [[t, w, h]]  the window's content size each time main's `resize` fired (DIP)
 *   frames  [[t, w, h]]  innerWidth/innerHeight at each of the page's animation frames (CSS px)
 *   legs    [{ kind: "grow"|"shrink", start, end, hold }]  when the pointer moved, from the drag tool
 * The strip is the window's size less the page's, at each millisecond: what the window shows that the
 * page has not drawn yet.
 *
 *   node analyze.mjs <run-dir>    reads <run-dir>/launch-*.json, writes summary.json and summary.txt
 */
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

/** The value a step series holds at `t`: its last entry at or before `t`, or `before` when none is. */
export function at(series, t, before = null) {
  let lo = 0, hi = series.length - 1, found = -1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    if (series[mid][0] <= t) { found = mid; lo = mid + 1; } else hi = mid - 1;
  }
  return found === -1 ? before : series[found];
}

/** Only the entries where the size changed, the first kept. */
export function changes(series) {
  const out = [];
  for (const e of series) {
    const last = out.at(-1);
    if (!last || last[1] !== e[1] || last[2] !== e[2]) out.push(e);
  }
  return out;
}

const percentile = (xs, p) => {
  if (!xs.length) return null;
  const s = [...xs].sort((a, b) => a - b);
  return s[Math.min(s.length - 1, Math.max(0, Math.ceil(p * s.length) - 1))];
};
export const median = (xs) => {
  if (!xs.length) return null;
  const s = [...xs].sort((a, b) => a - b);
  const m = s.length >> 1;
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
};
const mean = (xs) => (xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : null);
const round = (x, d = 1) => (x === null || x === undefined ? null : Math.round(x * 10 ** d) / 10 ** d);

/**
 * One leg of a drag. The window moves between `start` and `end`; the leg is read until `end + hold`.
 * `zoom` turns the page's CSS px into the window's DIP.
 */
export function legStats({ bounds, frames, zoom = 1, leg }) {
  const from = leg.start, to = leg.end + leg.hold;
  const win = changes(bounds.filter((b) => b[0] <= to));
  const page = changes(frames.filter((f) => f[0] <= to)).map(([t, w, h]) => [t, Math.round(w * zoom), Math.round(h * zoom)]);
  const w0 = at(win, from), p0 = at(page, from);
  if (!w0 || !p0) return { kind: leg.kind, error: "no size logged before the leg" };
  const right = [], bottom = [];
  for (let t = from; t <= to; t += 1) {
    const w = at(win, t), p = at(page, t);
    const dw = w[1] - p[1], dh = w[2] - p[2];
    if (leg.kind === "grow") { right.push(Math.max(0, dw)); bottom.push(Math.max(0, dh)); }
    else { right.push(Math.max(0, -dw)); bottom.push(Math.max(0, -dh)); }
  }
  const winMoves = win.filter((b) => b[0] > from && b[0] <= to);
  const pageMoves = page.filter((f) => f[0] > from && f[0] <= to);
  const firstMove = winMoves[0]?.[0] ?? null;
  const winFinal = winMoves.at(-1) ?? null;
  const settledAt = winFinal?.[0] ?? null;
  // The page's sizes while the window was moving, and how long it held each.
  const during = pageMoves.filter((f) => firstMove !== null && f[0] >= firstMove && f[0] <= settledAt);
  const marks = firstMove === null ? [] : [firstMove, ...during.map((f) => f[0]), settledAt];
  let held = 0;
  for (let i = 1; i < marks.length; i++) held = Math.max(held, marks[i] - marks[i - 1]);
  const pageFinal = winFinal ? pageMoves.find((f) => f[0] >= settledAt && f[1] === winFinal[1] && f[2] === winFinal[2])
    ?? (at(page, settledAt)?.[1] === winFinal[1] && at(page, settledAt)?.[2] === winFinal[2] ? at(page, settledAt) : null) : null;
  const span = settledAt !== null && firstMove !== null ? settledAt - firstMove : null;
  const framesIn = frames.filter((f) => f[0] >= from && f[0] <= to).length;
  return {
    kind: leg.kind,
    windowSteps: winMoves.length,
    windowFrom: [w0[1], w0[2]], windowTo: winFinal ? [winFinal[1], winFinal[2]] : null,
    movedMs: round(span, 0),
    stripMean: round(mean(right)), stripP95: percentile(right, 0.95), stripMax: Math.max(0, ...right),
    stripBottomMean: round(mean(bottom)),
    sizesDrawn: during.length,
    sizesPerSec: span ? round(during.length / (span / 1000)) : null,
    longestHeldMs: round(held, 0),
    catchUpMs: pageFinal && settledAt !== null ? round(Math.max(0, pageFinal[0] - settledAt), 0) : null,
    framesPerSec: round(framesIn / ((to - from) / 1000)),
  };
}

/** A launch's legs, and the numbers it is judged by: the first grow alone, and the later grows together. */
export function launchSummary(launch) {
  const legs = [];
  for (const drag of launch.drags ?? []) {
    for (const leg of drag.legs) legs.push({ drag: drag.n, ...legStats({ bounds: drag.bounds, frames: drag.frames, zoom: launch.zoom ?? 1, leg }) });
  }
  const grows = legs.filter((l) => l.kind === "grow" && !l.error);
  const later = grows.slice(1);
  return {
    launch: launch.launch, build: launch.build, legs,
    firstGrowStrip: grows[0]?.stripMean ?? null,
    laterGrowStrip: round(mean(later.map((l) => l.stripMean))),
    laterSizesPerSec: round(mean(later.map((l) => l.sizesPerSec).filter((x) => x !== null))),
    laterLongestHeldMs: round(mean(later.map((l) => l.longestHeldMs))),
    laterCatchUpMs: round(median(later.map((l) => l.catchUpMs).filter((x) => x !== null)), 0),
    grows: grows.length,
  };
}

/** P(at least `k` of `n` pairs go one way) when each pair is a coin flip. */
export function signTest(k, n) {
  let c = 1, sum = 0;
  for (let i = 0; i <= n; i++) {
    if (i >= k) sum += c;
    c = (c * (n - i)) / (i + 1);
  }
  return sum / 2 ** n;
}

/**
 * Adjacent launches pair up (0 with 1, 2 with 3, ...), each pair one before and one after. The fix
 * wins a pair when its later grows left the smaller strip.
 */
export function verdict(summaries) {
  const pairs = [];
  for (let i = 0; i + 1 < summaries.length; i += 2) {
    const a = summaries[i], b = summaries[i + 1];
    const before = a.build === "before" ? a : b.build === "before" ? b : null;
    const after = a.build === "after" ? a : b.build === "after" ? b : null;
    if (!before || !after || before.laterGrowStrip === null || after.laterGrowStrip === null) continue;
    pairs.push({
      launches: [a.launch, b.launch],
      before: before.laterGrowStrip, after: after.laterGrowStrip,
      ratio: before.laterGrowStrip > 0 ? round(after.laterGrowStrip / before.laterGrowStrip, 2) : null,
      firstBefore: before.firstGrowStrip, firstAfter: after.firstGrowStrip,
      sizesBefore: before.laterSizesPerSec, sizesAfter: after.laterSizesPerSec,
      afterWins: after.laterGrowStrip < before.laterGrowStrip,
    });
  }
  const n = pairs.length, wins = pairs.filter((p) => p.afterWins).length;
  const ratio = median(pairs.map((p) => p.ratio).filter((r) => r !== null));
  const p = n ? round(signTest(wins, n), 3) : null;
  let call;
  if (n < 4) call = `not enough pairs (${n}) to call`;
  else if (wins >= n - 1 && p <= 0.11 && ratio !== null && ratio <= 0.8) call = "CLEARLY SMALLER with the fix";
  else if (wins <= n / 2 || (ratio !== null && ratio >= 0.95)) call = "NOT smaller with the fix";
  else call = "smaller, but not clearly";
  return { pairs, n, wins, medianRatio: ratio, signTestP: p, call };
}

export function report(summaries) {
  const v = verdict(summaries);
  const lines = [];
  lines.push("Per launch (strip = window edge to page edge on the right, DIP, time-averaged over the grow and its hold)");
  lines.push("launch build   first-grow  later-grows  sizes/s  longest-held  catch-up");
  for (const s of summaries) lines.push(`${String(s.launch).padStart(6)} ${s.build.padEnd(7)} ${String(s.firstGrowStrip).padStart(10)}  ${String(s.laterGrowStrip).padStart(11)}  ${String(s.laterSizesPerSec).padStart(7)}  ${String(s.laterLongestHeldMs).padStart(9)} ms  ${String(s.laterCatchUpMs).padStart(5)} ms`);
  lines.push("");
  lines.push("Pairs (adjacent launches), later grows");
  for (const p of v.pairs) lines.push(`  ${p.launches.join("+")}: before ${p.before}, after ${p.after}, ratio ${p.ratio}${p.afterWins ? "  fix wins" : ""}   (first grow ${p.firstBefore} -> ${p.firstAfter}; sizes/s ${p.sizesBefore} -> ${p.sizesAfter})`);
  lines.push("");
  lines.push(`Fix wins ${v.wins} of ${v.n} pairs; median after/before ${v.medianRatio}; sign test p = ${v.signTestP} (one-sided)`);
  lines.push(`Call: ${v.call}`);
  return { text: lines.join("\n"), verdict: v };
}

export function analyzeRun(dir) {
  const files = fs.readdirSync(dir).filter((f) => /^launch-\d+\.json$/.test(f)).sort((a, b) => parseInt(a.slice(7)) - parseInt(b.slice(7)));
  const launches = files.map((f) => JSON.parse(fs.readFileSync(path.join(dir, f), "utf8"))).filter((l) => !l.recorded);
  const summaries = launches.map(launchSummary);
  const { text, verdict: v } = report(summaries);
  fs.writeFileSync(path.join(dir, "summary.json"), JSON.stringify({ summaries, verdict: v }, null, 2));
  fs.writeFileSync(path.join(dir, "summary.txt"), `${text}\n`);
  return text;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  console.log(analyzeRun(process.argv[2]));
}
