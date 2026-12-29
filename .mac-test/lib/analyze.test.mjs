import assert from "node:assert/strict";
import { test } from "node:test";
import { at, changes, legStats, signTest, verdict } from "./analyze.mjs";

test("at finds the last entry at or before t", () => {
  const s = [[10, 1, 1], [20, 2, 2], [30, 3, 3]];
  assert.equal(at(s, 5), null);
  assert.deepEqual(at(s, 20), [20, 2, 2]);
  assert.deepEqual(at(s, 29), [20, 2, 2]);
  assert.deepEqual(at(s, 99), [30, 3, 3]);
});

test("changes keeps only size changes", () => {
  assert.deepEqual(changes([[1, 5, 5], [2, 5, 5], [3, 6, 5], [4, 6, 5]]), [[1, 5, 5], [3, 6, 5]]);
});

// The window grows 100 px a step every 10 ms from t=100 to t=150; the page follows `lag` ms later.
const grow = (lag, everyN = 1) => {
  const bounds = [[0, 1000, 600]], frames = [];
  for (let t = 0; t <= 400; t += 5) frames.push([t, 1000, 600]);
  for (let i = 1; i <= 5; i++) bounds.push([100 + i * 10, 1000 + i * 100, 600]);
  for (let i = everyN; i <= 5; i += everyN) frames.push([100 + i * 10 + lag, 1000 + i * 100, 600]);
  if (5 % everyN) frames.push([150 + lag + 30, 1500, 600]);
  frames.sort((a, b) => a[0] - b[0]);
  // A frame repeats the latest size drawn.
  let cur = [1000, 600];
  const filled = frames.map(([t, w, h]) => { if (w !== 1000 || t === 0) cur = [w, h]; return [t, ...cur]; });
  return { bounds, frames: filled, leg: { kind: "grow", start: 100, end: 150, hold: 100 } };
};

test("a page that keeps up leaves no strip and no catch-up", () => {
  const s = legStats(grow(0));
  assert.equal(s.stripMean, 0);
  assert.equal(s.catchUpMs, 0);
  assert.equal(s.windowSteps, 5);
  assert.equal(s.sizesDrawn, 5);
});

test("a page that lags leaves a strip, more when it lags more", () => {
  const a = legStats(grow(5)), b = legStats(grow(9));
  assert.ok(a.stripMean > 0);
  assert.ok(b.stripMean > a.stripMean);
  assert.equal(a.stripMax, 100);
});

test("a page that skips sizes draws fewer and holds longer", () => {
  const all = legStats(grow(2)), some = legStats(grow(2, 2));
  assert.ok(some.sizesDrawn < all.sizesDrawn);
  assert.ok(some.longestHeldMs > all.longestHeldMs);
  assert.ok(some.stripMean > all.stripMean);
});

test("the sign test", () => {
  assert.equal(signTest(6, 6), 1 / 64);
  assert.equal(signTest(0, 6), 1);
  assert.equal(signTest(5, 6), 7 / 64);
});

test("verdict pairs adjacent launches and calls a clear win", () => {
  const S = (launch, build, later) => ({ launch, build, laterGrowStrip: later, firstGrowStrip: 0 });
  const order = ["before", "after", "after", "before", "before", "after", "after", "before", "before", "after", "after", "before"];
  const clear = verdict(order.map((b, i) => S(i, b, b === "after" ? 40 : 100)));
  assert.equal(clear.n, 6);
  assert.equal(clear.wins, 6);
  assert.match(clear.call, /CLEARLY SMALLER/);
  const flip = verdict(order.map((b, i) => S(i, b, (i % 4 < 2) === (b === "after") ? 40 : 100)));
  assert.match(flip.call, /NOT smaller/);
  assert.match(verdict(order.slice(0, 4).map((b, i) => S(i, b, 50))).call, /not enough/);
});
