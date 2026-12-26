/**
 * Temporary: reduce one Chromium trace of a window drag to a small summary.
 *
 *   import { reduceTrace } from "./resize-trace-reduce.mjs"
 *   reduceTrace(traceFile, { mainLog, ticks, markPerfNow, mainHrAtMark, keepTo })
 *
 * mainLog: [kind, hrtimeNs string, W, H] from the window's will-resize/resize events in main.
 * ticks: [performance.now ms, innerWidth, innerHeight] from a rAF loop in the page.
 * markPerfNow: performance.now() of performance.mark("rzsync") in the page; mainHrAtMark: main's hrtime (ns
 * string) read right after it. The mark's trace event ties the page clock to the trace clock; main's clock is
 * taken as the trace clock (both are mach_absolute_time on macOS) when they agree within 300 ms, and offset
 * by the mark otherwise.
 * keepTo: if set, a gzipped copy of the trace cut to the drag (plus metadata) is written there.
 */
import fs from "node:fs";
import zlib from "node:zlib";

/** Stream the objects of the top-level traceEvents array, without holding the file as one string. */
function* events(file) {
  const fd = fs.openSync(file, "r");
  const buf = Buffer.alloc(1 << 22);
  let depth = 0, inStr = false, esc = false, start = -1, carry = "", arrayOpen = false, done = false;
  while (!done) {
    const n = fs.readSync(fd, buf, 0, buf.length, null);
    if (!n) break;
    const s = carry + buf.toString("utf8", 0, n);
    carry = "";
    let from = 0;
    for (let i = 0; i < s.length; i++) {
      const c = s[i];
      if (inStr) { if (esc) esc = false; else if (c === "\\") esc = true; else if (c === '"') inStr = false; continue; }
      if (c === '"') { inStr = true; continue; }
      if (!arrayOpen) { if (c === "[") arrayOpen = true; continue; }
      if (c === "{") { if (depth === 0) start = i; depth++; }
      else if (c === "}") { depth--; if (depth === 0 && start >= 0) { yield JSON.parse(s.slice(start, i + 1)); start = -1; from = i + 1; } }
      else if (c === "]" && depth === 0) { done = true; break; }
    }
    if (done) break;
    if (start >= 0) { carry = s.slice(start); start = -1; } else carry = "";
    // keep the string state consistent: the carried text is re-scanned from an object start
    if (carry) { depth = 0; inStr = false; esc = false; }
  }
  fs.closeSync(fd);
}

const median = (xs) => { if (!xs.length) return null; const s = [...xs].sort((a, b) => a - b); return s[Math.floor(s.length / 2)]; };
const pct = (xs, p) => { if (!xs.length) return null; const s = [...xs].sort((a, b) => a - b); return s[Math.min(s.length - 1, Math.floor(p * s.length))]; };
const r1 = (x) => (x == null ? null : Math.round(x * 10) / 10);

export function reduceTrace(file, { mainLog, ticks, markPerfNow, mainHrAtMark, keepTo }) {
  const pname = new Map(), tname = new Map();
  const all = [];
  let mark = null;
  const open = new Map(); // B/E stacks per thread
  for (const e of events(file)) {
    if (e.ph === "M") {
      if (e.name === "process_name") pname.set(e.pid, e.args?.name);
      if (e.name === "thread_name") tname.set(`${e.pid}:${e.tid}`, e.args?.name);
      all.push(e);
      continue;
    }
    if (e.name === "rzsync" && !mark) mark = e;
    // only the fields used, to keep memory down; profile chunks keep their args
    const slim = (x, ph = x.ph, dur = x.dur) => ({ name: x.name, ph, ts: x.ts, dur, pid: x.pid, tid: x.tid });
    if (e.ph === "B") { const k = `${e.pid}:${e.tid}`; (open.get(k) ?? open.set(k, []).get(k)).push(slim(e)); continue; }
    if (e.ph === "E") { const st = open.get(`${e.pid}:${e.tid}`); const b = st?.pop(); if (b) all.push({ ...b, ph: "X", dur: e.ts - b.ts }); continue; }
    if (e.name === "ProfileChunk" || e.name === "Profile") all.push(e);
    else if (e.ph === "X") all.push(slim(e));
  }
  if (!mark) return { error: "no rzsync mark in the trace (blink.user_timing missing?)", events: all.length };
  const ourPid = mark.pid;
  // clocks, all to trace µs
  const pageToTrace = (ms) => mark.ts + (ms - markPerfNow) * 1000;
  const hrUs = Number(BigInt(mainHrAtMark) / 1000n);
  const sameClock = Math.abs(hrUs - mark.ts) < 300_000;
  const mainOffset = sameClock ? 0 : mark.ts - hrUs;
  const mainToTrace = (ns) => Number(BigInt(ns) / 1000n) + mainOffset;

  const sizes = mainLog.filter((x) => x[0] === "resize").map(([, ns, W, H]) => ({ t: mainToTrace(ns), W, H }));
  const tk = ticks.map(([ms, w, h]) => ({ t: pageToTrace(ms), w, h }));
  if (!sizes.length) return { error: "no window resize events in main", sameClock };
  const t0 = sizes[0].t - 300_000, t1 = sizes.at(-1).t + 1_000_000;

  // threads
  const label = (pid, tid) => {
    const p = pname.get(pid) ?? String(pid), t = tname.get(`${pid}:${tid}`) ?? String(tid);
    const ours = pid === ourPid ? " (our page)" : "";
    return `${p}${ours} / ${t}`;
  };
  const byThread = new Map();
  for (const e of all) if (e.ph === "X" && e.dur != null && e.ts + e.dur >= t0 && e.ts <= t1) {
    const k = `${e.pid}:${e.tid}`; (byThread.get(k) ?? byThread.set(k, []).get(k)).push(e);
  }
  for (const evs of byThread.values()) evs.sort((a, b) => a.ts - b.ts || b.dur - a.dur);

  /** Busy time (top-level union) and self time by event name, inside [a, b]. */
  const threadCost = (evs, a, b) => {
    const self = new Map(); const stack = []; let busy = 0; let longest = null;
    for (const e of evs) {
      if (e.ts + e.dur < a || e.ts > b) continue;
      const s = Math.max(e.ts, a), en = Math.min(e.ts + e.dur, b), d = en - s;
      while (stack.length && stack.at(-1).end <= s) stack.pop();
      if (stack.length) { const p = stack.at(-1); self.set(p.name, (self.get(p.name) ?? 0) - Math.min(d, p.end - s)); } else busy += d;
      self.set(e.name, (self.get(e.name) ?? 0) + d);
      stack.push({ name: e.name, end: en });
      if (!longest || e.dur > longest.dur) longest = e;
    }
    return { busyMs: r1(busy / 1000), top: [...self].sort((x, y) => y[1] - x[1]).slice(0, 10).map(([n, v]) => [n, r1(v / 1000)]),
      longest: longest ? [longest.name, r1(longest.dur / 1000), r1((longest.ts - a) / 1000)] : null };
  };
  const keyThreads = [...byThread.keys()].filter((k) => {
    const [pid, tid] = k.split(":").map(Number); const l = label(pid, tid);
    return /CrBrowserMain|CrGpuMain|VizCompositor|Compositor|CrRendererMain|TileWorker|RasterWorker|ThreadPoolForeground/.test(l) && (pid === ourPid || !/Renderer/.test(pname.get(pid) ?? ""));
  });
  const costIn = (a, b) => Object.fromEntries(keyThreads.map((k) => { const [pid, tid] = k.split(":").map(Number); return [label(pid, tid), threadCost(byThread.get(k), a, b)]; })
    .filter(([, c]) => c.busyMs > 0.5).sort((x, y) => y[1].busyMs - x[1].busyMs));

  // draws: viz DrawAndSwap (or a GPU swap) times
  const drawNames = /^(Display::DrawAndSwap|DirectRenderer::DrawFrame|SkiaOutputSurfaceImplOnGpu::SwapBuffers|ImageTransportSurfaceOverlayMac::Present)$/;
  const draws = {};
  for (const e of all) if (e.ph === "X" && drawNames.test(e.name) && e.ts >= t0 && e.ts <= t1) (draws[e.name] ??= []).push(e.ts + e.dur);
  const drawName = ["Display::DrawAndSwap", "DirectRenderer::DrawFrame", "SkiaOutputSurfaceImplOnGpu::SwapBuffers"].find((n) => draws[n]?.length) ?? Object.keys(draws)[0];
  const drawT = (draws[drawName] ?? []).sort((a, b) => a - b);
  const nextDraw = (t) => { for (const d of drawT) if (d >= t) return d; return null; };
  for (const k of tk) k.shown = nextDraw(k.t);

  // grow legs from main's sizes
  const legs = [];
  let cur = null;
  for (let i = 1; i < sizes.length; i++) {
    const grow = sizes[i].W > sizes[i - 1].W;
    if (grow && (!cur || sizes[i].t - cur.end > 200_000)) { cur = { start: sizes[i - 1].t, end: sizes[i].t, fromW: sizes[i - 1].W, toW: sizes[i].W, n: 1 }; legs.push(cur); }
    else if (grow) { cur.end = sizes[i].t; cur.toW = sizes[i].W; cur.n++; }
  }
  const W = (t) => { let w = sizes[0].W; for (const s of sizes) { if (s.t <= t) w = s.W; else break; } return w; };
  const presented = (t) => { let w = null; for (const k of tk) { if (k.shown != null && k.shown <= t) w = k.w; } return w; };
  const legOut = legs.filter((l) => l.toW - l.fromW > 100).map((l) => {
    const a = l.start, b = l.end + 300_000;
    const lt = tk.filter((k) => k.t >= a && k.t <= b);
    const newSizes = new Set(lt.filter((k) => k.w > l.fromW).map((k) => k.w));
    const strip = [];
    for (let t = a; t <= l.end; t += 16_667) { const p = presented(t); if (p != null) strip.push(Math.max(0, W(t) - p)); }
    // per new window size: to the page's first frame at it, and from there to the next draw
    const toPage = [], toShown = [];
    for (const s of sizes.filter((s) => s.t >= a && s.t <= l.end)) {
      const k = tk.find((k) => k.t >= s.t && k.w === s.W);
      if (k) { toPage.push((k.t - s.t) / 1000); if (k.shown != null) toShown.push((k.shown - k.t) / 1000); }
    }
    // the page's frames inside the leg, and their gaps
    const gaps = lt.slice(1).map((k, i) => (k.t - lt[i].t) / 1000);
    return {
      fromW: l.fromW, toW: l.toW, windowSizes: l.n, ms: r1((l.end - l.start) / 1000),
      pageFrames: lt.length, pageNewSizes: newSizes.size, drewNoNewSize: newSizes.size === 0,
      longestPageFrameGapMs: gaps.length ? r1(Math.max(...gaps)) : null,
      draws: drawT.filter((d) => d >= a && d <= l.end).length,
      stripPx: { median: median(strip), p95: pct(strip, 0.95), max: strip.length ? Math.max(...strip) : null, mean: strip.length ? r1(strip.reduce((x, y) => x + y, 0) / strip.length) : null },
      sizeToPageFrameMs: { median: r1(median(toPage)), p95: r1(pct(toPage, 0.95)), n: toPage.length, of: l.n },
      pageFrameToDrawMs: { median: r1(median(toShown)), p95: r1(pct(toShown, 0.95)) },
      threads: costIn(a, l.end),
    };
  });

  // JS by function on our page's main thread, from the CPU profile, over the grow legs
  const js = new Map();
  const nodes = new Map();
  const lastBy = new Map(); let profilePid = null;
  for (const e of all) if (e.name === "Profile" && e.pid === ourPid && e.args?.data?.startTime != null) lastBy.set(e.id, e.args.data.startTime);
  for (const e of all) if (e.name === "ProfileChunk" && e.pid === ourPid) {
    let lastT = lastBy.get(e.id) ?? null;
    const cp = e.args?.data?.cpuProfile; const deltas = e.args?.data?.timeDeltas ?? [];
    for (const n of cp?.nodes ?? []) nodes.set(`${e.id}:${n.id}`, n.callFrame);
    let t = lastT ?? e.ts;
    (cp?.samples ?? []).forEach((id, i) => {
      t += deltas[i] ?? 0;
      if (legOut.length && legs.some((l) => t >= l.start && t <= l.end)) {
        const f = nodes.get(`${e.id}:${id}`); const k = f ? `${f.functionName || "(anon)"} ${String(f.url ?? "").split("/").pop()}:${(f.lineNumber ?? 0) + 1}` : "?";
        js.set(k, (js.get(k) ?? 0) + 1);
      }
    });
    lastBy.set(e.id, t); profilePid = e.pid;
  }
  const jsTop = [...js].sort((a, b) => b[1] - a[1]).slice(0, 15);

  if (keepTo) {
    const kept = all.filter((e) => e.ph === "M" || e.name === "ProfileChunk" || e.name === "Profile" || (e.ts + (e.dur ?? 0) >= t0 && e.ts <= t1));
    fs.writeFileSync(keepTo, zlib.gzipSync(JSON.stringify({ traceEvents: kept, meta: { t0, t1, ourPid, sizes, ticks: tk } })));
  }
  return {
    sameClock, mainOffsetMs: r1(mainOffset / 1000), ourPid, drawEvent: drawName, drawCounts: Object.fromEntries(Object.entries(draws).map(([k, v]) => [k, v.length])),
    events: all.length, windowSizeEvents: sizes.length, pageTicks: tk.length,
    firstPageNewSizeAfterFirstResizeMs: (() => { const k = tk.find((k) => k.t >= sizes[0].t && k.w !== sizes[0].W); return k ? r1((k.t - sizes[0].t) / 1000) : null; })(),
    legs: legOut, wholeDrag: costIn(sizes[0].t, sizes.at(-1).t), jsSamplesInGrows: jsTop, profileFound: profilePid != null,
  };
}

if (process.argv[1]?.endsWith("resize-trace-reduce.mjs") && process.argv[2]) {
  console.log(JSON.stringify(reduceTrace(process.argv[2], JSON.parse(fs.readFileSync(process.argv[3], "utf8"))), null, 1));
}
