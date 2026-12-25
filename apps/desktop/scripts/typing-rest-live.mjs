/**
 * Live check (temporary): keystroke to painted frame in an ordinary chat at rest, in a big space and a
 * small one, on made-up data. Two steps, each its own run of this script; the workflow alternates builds.
 *
 *   node apps/desktop/scripts/typing-rest-live.mjs seed <dir>     boots this tree's build on a scratch home,
 *       makes the spaces, sessions, teammates and chats below through the app's own RPC and the scripted
 *       agent, stops it and keeps the home in <dir> (home/, userData/, seed.json).
 *   node apps/desktop/scripts/typing-rest-live.mjs run <dir>      boots this tree's build on a fresh copy of
 *       <dir>'s home, visits each space's chats once, then types into its ordinary chat; rows to LIVE_OUT_DIR.
 *   node apps/desktop/scripts/typing-rest-live.mjs --table <dir>  the table over every launch in <dir>.
 *
 * One seed serves every build: it is made by the oldest build, and a newer one migrates its copy at boot
 * (before anything is timed). Nothing in it is anyone's: names, titles and chat text are generated here.
 *
 * The data (LIVE_SIZES="bigSessions=300;bigTalked=40;bigMates=10;smallSessions=8;smallMates=3;otherSpaces=6;otherSessions=20"):
 *   big:   bigSessions sessions, bigTalked of them with one short turn, 2 ordinary chats (8 turns each,
 *          a few hundred events), 2 long chats (one turn of 150 parts), bigMates teammates.
 *   small: smallSessions sessions, 2 ordinary chats, 2 long chats, smallMates teammates.
 *   otherSpaces more spaces of otherSessions sessions each, so the home is not just the two.
 *
 * What a number is (speed-baseline-slim.mjs's probe): the keydown's own timeStamp in the page, to the
 * Element Timing renderTime of a one-character marker added in the first animation frame whose composer
 * holds the new character, so the frame that showed it. `raf` is that frame's rAF time. No reply runs:
 * every session is idle (checked over RPC before each space's keys).
 *
 * Settings (LIVE_CONFIG="keys=40;passes=2"): keys per space per pass; passes alternate the space order.
 */
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const js = JSON.stringify;
const [cmd, dirArg] = process.argv.slice(2);
if (cmd === "--table") { table(dirArg); process.exit(0); }
if (!["seed", "run"].includes(cmd) || !dirArg) { console.error("usage: typing-rest-live.mjs seed|run <dir> | --table <dir>"); process.exit(2); }

const { daemonToken, tokenProtocols, stopDaemons } = await import("./lib/daemon-token.mjs");
const { launchLiveApp, sleep, until } = await import("./lib/live-app.mjs");
const { setupLiveSpace } = await import("./lib/onboarding.mjs");

const DIR = path.resolve(dirArg);
const CONFIG = Object.fromEntries((process.env.LIVE_CONFIG ?? "").split(";").filter(Boolean).map((kv) => kv.split("=")));
const SIZES = { bigSessions: 300, bigTalked: 40, bigMates: 10, smallSessions: 8, smallMates: 3, otherSpaces: 6, otherSessions: 20,
  ...Object.fromEntries((process.env.LIVE_SIZES ?? "").split(";").filter(Boolean).map((kv) => { const [k, v] = kv.split("="); return [k, Number(v)]; })) };
const KEYS = Number(CONFIG.keys ?? 40), PASSES = Number(CONFIG.passes ?? 2);
const t0 = Date.now();
const log = (...a) => console.log(`${((Date.now() - t0) / 1000).toFixed(1)}s`, ...a);
const STORE = `(() => { const el = document.querySelector('.app'); const k = Object.keys(el).find((x) => x.startsWith('__reactFiber$'));
  for (let f = el[k]; f; f = f.return) { const v = f.memoizedProps?.value; if (v && typeof v.getState === 'function' && 'selectSpace' in v.getState()) return v; } return null; })()`;
const machine = () => {
  let swapMB = null;
  try { if (process.platform === "darwin") swapMB = Math.round(Number(execFileSync("sysctl", ["-n", "vm.swapusage"], { encoding: "utf8" }).match(/used = ([\d.]+)M/)?.[1])); } catch {}
  return { load1: +os.loadavg()[0].toFixed(2), swapMB, freeMB: Math.round(os.freemem() / 1e6) };
};

function rpc(port, token) {
  const ws = new WebSocket(`ws://127.0.0.1:${port}`, tokenProtocols(token));
  let id = 0;
  const pending = new Map();
  const ready = new Promise((res, rej) => { ws.addEventListener("open", res); ws.addEventListener("error", rej); });
  ws.addEventListener("message", (m) => { const msg = JSON.parse(m.data); if (msg.id !== undefined) pending.get(msg.id)?.(msg); });
  return {
    ready,
    call: (method, params = {}) => new Promise((res, rej) => {
      const i = String(++id);
      pending.set(i, (msg) => (msg.ok === false || msg.error ? rej(new Error(`${method}: ${msg.error?.message ?? "error"}`)) : res(msg.result)));
      ws.send(js({ id: i, method, params }));
    }),
    close: () => ws.close(),
  };
}

/* ── Made-up content ─────────────────────────────────────────────────────────────────────────── */
const W = "the a build test fix loader cache index sync search page panel query worker queue retry token parse render layout scroll column store event stream batch".split(" ");
const words = (n, seed) => Array.from({ length: n }, (_, i) => W[(i * 7 + seed * 13) % W.length]).join(" ");
const title = (i) => `${W[(i * 5) % W.length]} ${W[(i * 11 + 3) % W.length]} ${i}`.replace(/^./, (c) => c.toUpperCase());
const CODE = Array.from({ length: 10 }, (_, i) => `  const v${i} = await step(items[${i}], { retries: ${i % 3} });`).join("\n");
const turn = (seed, tools) => [
  { kind: "text", text: `## ${title(seed)}\n\n${words(70, seed)}.\n\n\`\`\`ts\nexport async function run${seed}() {\n${CODE}\n}\n\`\`\`` },
  ...Array.from({ length: tools }, (_, k) => k % 2
    ? { kind: "tool", name: "Read", input: { file_path: `/work/app/src/${W[(seed + k) % W.length]}-${k}.ts` }, result: CODE }
    : { kind: "tool", name: "Bash", input: { command: `pnpm vitest run src/${W[(seed + k) % W.length]}.test.ts` }, result: Array.from({ length: 6 }, (_, j) => ` ✓ case ${seed}.${k}.${j} (${j * 3} ms)`).join("\n") }),
  { kind: "text", text: `${words(40, seed + 1)}.` },
];
const FAKE = [
  { on: "SHORTTURN", emit: turn(1, 2) },
  { on: "ORDTURN", emit: turn(2, 12) },
  { on: "LONGTURN", emit: Array.from({ length: 150 }, (_, i) => turn(i, 2)).flat() },
];

/* ── seed ────────────────────────────────────────────────────────────────────────────────────── */
async function seed() {
  if (fs.existsSync(path.join(DIR, "seed.json"))) throw new Error(`${DIR} already holds a seed`);
  fs.mkdirSync(DIR, { recursive: true });
  const scriptFile = path.join(DIR, "fake-script.json");
  fs.writeFileSync(scriptFile, js(FAKE));
  const app = await launchLiveApp({ name: "typing-seed", inspect: false, keep: true, timeoutMs: 120_000,
    env: { REALM_FAKE_SCRIPT: scriptFile, REALM_FAKE_STANDS_IN: "claude,codex,cursor,gemini,antigravity" } });
  const { page } = app;
  const P = (e) => page.eval(e);
  let api = null;
  const out = { sizes: SIZES, spaces: {}, made: {} };
  try {
    await setupLiveSpace(page, "Atlas");
    api = rpc(app.ports.server, await daemonToken(app.home));
    await api.ready;
    const first = (await api.call("spaces.list", {}))[0];
    for (const s of await api.call("sessions.list", { spaceId: first.id })) if (s.agentKind !== "fake") await api.call("sessions.delete", { id: s.id });
    await until(() => P(`!!${STORE}`), 30_000, "the store");
    const profileId = await P(`${STORE}.getState().activeProfileId`);
    const idle = (id) => until(async () => (await api.call("sessions.get", { id })).status === "idle", 300_000, `session ${id} idle`);
    const session = async (spaceId, t) => (await api.call("sessions.create", { spaceId, agentKind: "fake", permissionMode: "bypassPermissions", title: t }));
    const mate = async (spaceId, i, lead) => {
      const input = { spaceId, name: `Mate ${i}`, handle: `mate${i}`, brief: words(12, i), lead };
      try { return await api.call("teammates.create", { ...input, agentKind: "fake" }); } catch { return api.call("teammates.create", { ...input, agentKind: "claude" }); }
    };
    let n = 0;
    const fill = async (spaceId, count, talked) => {
      const ids = [];
      for (let i = 0; i < count; i++) { const m = await session(spaceId, title(n++)); ids.push(m.session.id); }
      for (const id of ids.slice(0, talked)) await api.call("sessions.send", { id, text: "SHORTTURN" });
      for (const id of ids.slice(0, talked)) await idle(id);
      return ids.length;
    };
    const chats = async (spaceId) => {
      const ordinary = [], long = [];
      for (let i = 0; i < 2; i++) { const m = await session(spaceId, `Ordinary ${title(n++)}`); ordinary.push({ id: m.session.id, itemId: m.itemId }); }
      for (let i = 0; i < 2; i++) { const m = await session(spaceId, `Long ${title(n++)}`); long.push({ id: m.session.id, itemId: m.itemId }); }
      for (let t = 0; t < 8; t++) { for (const c of ordinary) await api.call("sessions.send", { id: c.id, text: "ORDTURN" }); for (const c of ordinary) await idle(c.id); }
      for (const c of long) await api.call("sessions.send", { id: c.id, text: "LONGTURN" });
      for (const c of long) await idle(c.id);
      const count = async (c) => { let after = 0, total = 0;
        for (;;) { const r = await api.call("sessions.events", { id: c.id, afterSeq: after, limit: 2000 }); const evs = Array.isArray(r) ? r : (r.events ?? []); total += evs.length; if (evs.length < 2000) break; after = evs.at(-1).seq; }
        return { ...c, events: total }; };
      return { ordinary: await Promise.all(ordinary.map(count)), long: await Promise.all(long.map(count)) };
    };
    for (const [k, name, sessions, talked, mates] of [["big", "Northwind", SIZES.bigSessions, SIZES.bigTalked, SIZES.bigMates], ["small", "Kestrel", SIZES.smallSessions, 0, SIZES.smallMates]]) {
      const sp = await api.call("spaces.create", { profileId, name });
      const c = await chats(sp.id);
      const filler = await fill(sp.id, sessions, talked);
      for (let i = 0; i < mates; i++) await mate(sp.id, n++, i === 0);
      out.spaces[k] = { id: sp.id, name, ...c, filler, mates };
      log(`space ${k}: ${filler} sessions, ${mates} teammates, ordinary events ${c.ordinary.map((x) => x.events)}, long ${c.long.map((x) => x.events)}`);
    }
    for (let s = 0; s < SIZES.otherSpaces; s++) {
      const sp = await api.call("spaces.create", { profileId, name: `Space ${s + 1}` });
      await fill(sp.id, SIZES.otherSessions, 2);
    }
    out.made.sessions = (await api.call("sessions.listAll", {}).catch(() => [])).length ?? null;
    out.made.spaces = (await api.call("spaces.list", {})).length;
    for (const s of await api.call("sessions.listAll", {}).catch(() => [])) if (s.status && s.status !== "idle") throw new Error(`session ${s.id} is ${s.status} at the end of the seed`);
    log("seeded", js(out.made));
  } finally {
    api?.close();
    await app.stop();
  }
  fs.cpSync(app.home, path.join(DIR, "home"), { recursive: true });
  fs.cpSync(path.join(app.scratch, "userData"), path.join(DIR, "userData"), { recursive: true });
  fs.rmSync(app.scratch, { recursive: true, force: true });
  for (const f of ["daemon.json", "live-app-token"]) fs.rmSync(path.join(DIR, "home", f), { force: true });
  out.at = new Date().toISOString();
  out.build = process.env.LIVE_BUILD ?? null;
  fs.writeFileSync(path.join(DIR, "seed.json"), js(out));
}

/* ── run ─────────────────────────────────────────────────────────────────────────────────────── */
const PROBE = `(() => {
  if (window.__sb) return true;
  const sb = window.__sb = { el: new Map(), input: null, seq: 0 };
  new PerformanceObserver((l) => { for (const e of l.getEntries()) sb.el.set(e.identifier, e.renderTime || e.loadTime); }).observe({ type: "element" });
  addEventListener("keydown", (e) => { if (sb.armed && !sb.input) sb.input = { type: "keydown", ts: e.timeStamp }; }, true);
  sb.arm = (condSrc, ms = 3000) => {
    const cond = new Function("return (" + condSrc + ")()");
    sb.input = null; sb.armed = true;
    const id = "sb" + (++sb.seq);
    sb.pending = new Promise((resolve) => {
      const t0 = performance.now();
      const tick = (t) => {
        let ok = false; try { ok = !!sb.input && cond(); } catch {}
        if (ok) {
          const m = document.createElement("span");
          m.setAttribute("elementtiming", id); m.textContent = "·";
          m.style.cssText = "position:fixed;left:2px;bottom:2px;z-index:2147483647;font:10px system-ui;color:#888;pointer-events:none";
          document.body.appendChild(m);
          const input = sb.input; sb.armed = false;
          const wait = (n) => { if (sb.el.has(id) || n > 60) { m.remove(); const r = sb.el.get(id); resolve({ ms: r ? +(r - input.ts).toFixed(1) : null, raf: +(t - input.ts).toFixed(1) }); } else requestAnimationFrame(() => wait(n + 1)); };
          requestAnimationFrame(() => wait(0));
        } else if (t - t0 > ms) { sb.armed = false; resolve({ ms: null, raf: null, timeout: true }); }
        else requestAnimationFrame(tick);
      };
      requestAnimationFrame(tick);
    });
    return id;
  };
  sb.composer = () => document.querySelector(".session-pane[data-focused] .composer-input") ?? document.querySelector(".pane-slot:not([hidden]) .session-pane .composer-input");
  sb.text = () => { const i = sb.composer(); return i ? ("value" in i ? i.value : i.textContent) : null; };
  return true;
})()`;

async function run() {
  const seedInfo = JSON.parse(fs.readFileSync(path.join(DIR, "seed.json"), "utf8"));
  const OUT = process.env.LIVE_OUT_DIR ?? path.join(os.tmpdir(), "realm-typing-rest-live");
  fs.mkdirSync(OUT, { recursive: true });
  const work = fs.mkdtempSync(path.join(os.tmpdir(), "realm-typing-run-"));
  const home = path.join(work, "home"), userData = path.join(work, "userData");
  fs.cpSync(path.join(DIR, "home"), home, { recursive: true });
  fs.cpSync(path.join(DIR, "userData"), userData, { recursive: true });
  const out = { build: process.env.LIVE_BUILD ?? null, sha: process.env.LIVE_SHA ?? null, launch: process.env.LIVE_LAUNCH ?? null, seed: { build: seedInfo.build, sizes: seedInfo.sizes, made: seedInfo.made },
    keys: KEYS, passes: PASSES, startedAt: new Date().toISOString(), start: machine(), rows: [], spaces: {}, notes: [] };
  const save = () => fs.writeFileSync(path.join(OUT, "results.json"), JSON.stringify(out, null, 2));
  let app = null, api = null;
  try {
    const tb = Date.now();
    app = await launchLiveApp({ name: "typing-run", inspect: false, timeoutMs: 180_000,
      args: ["--disable-backgrounding-occluded-windows", "--disable-renderer-backgrounding", "--disable-background-timer-throttling"],
      env: { REALM_HOME: home, LIVE_USER_DATA: userData, REALM_FAKE_SCRIPT: path.join(DIR, "fake-script.json"), REALM_FAKE_STANDS_IN: "claude,codex,cursor,gemini,antigravity" } });
    const { page } = app;
    const P = (e) => page.eval(e);
    await page.send("Emulation.setFocusEmulationEnabled", { enabled: true });
    await P(`(() => { const h = () => document.documentElement.removeAttribute("data-window-inactive"); h(); new MutationObserver(h).observe(document.documentElement, { attributes: true, attributeFilter: ["data-window-inactive"] }); return true; })()`);
    await until(() => P(`document.querySelectorAll(".rail-space").length > 0 && !!${STORE}`), 180_000, "the shell");
    out.bootMs = Date.now() - tb;
    await sleep(3000);
    for (let i = 0; i < 3; i++) { await P(`(() => { const b = [...document.querySelectorAll("[role=dialog] button")].find((b) => /^(Done|Close|Continue|Not now)$/.test(b.textContent.trim())); b?.click(); return !!b; })()`); await sleep(400); }
    await P(PROBE);
    api = rpc(app.ports.server, await daemonToken(home));
    await api.ready;
    log("booted", out.build, out.sha?.slice(0, 9), `${out.bootMs} ms`, js(machine()));

    const open = async (itemId) => { await P(`(async () => { await ${STORE}.getState().openItem(${js(itemId)}); return true; })()`); await sleep(1200); };
    const inSpace = async (k) => {
      const sp = seedInfo.spaces[k];
      await P(`(async () => { await ${STORE}.getState().selectSpace(${js(sp.id)}); return true; })()`);
      await sleep(1500);
      if (!out.spaces[k]) {
        // First time in: each of its chats once, as a person's day has them open, then its ordinary chat.
        for (const c of [...sp.long, ...sp.ordinary.slice(1)]) await open(c.itemId);
        out.spaces[k] = { visited: sp.long.length + sp.ordinary.length - 1 };
      }
      await open(sp.ordinary[0].itemId);
      await until(() => P(`!!window.__sb.composer() && document.querySelectorAll(".transcript-col > *").length > 0`), 20_000, `${k}'s ordinary chat and its composer`);
      await sleep(2000);
      const all = await api.call("sessions.listAll", {}).catch(() => null);
      const busy = all ? all.filter((s) => s.status && s.status !== "idle").length : null;
      const shown = await P(`({ sidebarRows: document.querySelectorAll(".sb-row").length, teammateRows: document.querySelectorAll(".sb-teammate").length, transcriptRows: document.querySelector(".session-pane[data-focused] .transcript-col")?.childElementCount ?? document.querySelector(".transcript-col")?.childElementCount ?? null, nodes: document.getElementsByTagName("*").length, active: ${STORE}.getState().activeSpaceId === ${js(sp.id)} })`);
      return { busy, shown };
    };
    const type = async (k, pass) => {
      const ctx = await inSpace(k);
      if (ctx.busy) out.notes.push(`${k} pass ${pass}: ${ctx.busy} sessions not idle before typing`);
      if (!ctx.shown.active) throw new Error(`${k} is not the active space`);
      await P(`(() => { const i = window.__sb.composer(); i?.focus(); return !!i; })()`);
      for (let n = 0; n < KEYS; n++) {
        const ch = "abcdefghijklmnopqrstuvwxyz"[n % 26];
        await P(`(window.__sb.len = (window.__sb.text() ?? "").length, true)`);
        await P(`(window.__sb.arm(${js("() => (window.__sb.text() ?? '').length > window.__sb.len")}), true)`);
        await page.send("Input.dispatchKeyEvent", { type: "keyDown", key: ch, code: `Key${ch.toUpperCase()}`, text: ch, unmodifiedText: ch, windowsVirtualKeyCode: ch.toUpperCase().charCodeAt(0) });
        await page.send("Input.dispatchKeyEvent", { type: "keyUp", key: ch, code: `Key${ch.toUpperCase()}`, windowsVirtualKeyCode: ch.toUpperCase().charCodeAt(0) });
        const r = await P(`window.__sb.pending`);
        out.rows.push({ space: k, pass, n, ...r, load1: +os.loadavg()[0].toFixed(2) });
        await sleep(80 + Math.random() * 60);
      }
      // The draft is cleared so it is neither sent nor kept.
      await P(`(() => { const i = window.__sb.composer(); if (!i) return false; i.focus(); if ("value" in i) { const set = Object.getOwnPropertyDescriptor(Object.getPrototypeOf(i), "value").set; set.call(i, ""); } else i.textContent = ""; i.dispatchEvent(new Event("input", { bubbles: true })); return true; })()`);
      const ms = out.rows.filter((r) => r.space === k && r.pass === pass).map((r) => r.ms);
      out.spaces[k][`pass${pass}`] = { ...ctx.shown, busy: ctx.busy, ...stats(ms), missing: ms.filter((m) => m == null).length };
      log(`${k} pass ${pass}: ${js(out.spaces[k][`pass${pass}`])}`);
      save();
    };
    for (let pass = 0; pass < PASSES; pass++) for (const k of pass % 2 ? ["small", "big"] : ["big", "small"]) await type(k, pass);
    out.summary = Object.fromEntries(["big", "small"].map((k) => [k, stats(out.rows.filter((r) => r.space === k).map((r) => r.ms))]));
    out.ok = true;
    log("summary", js(out.summary));
  } catch (e) {
    out.error = String(e?.stack ?? e);
    console.error("FAIL", e);
    process.exitCode = 1;
    await app?.screenshot(path.join(OUT, "failure.png")).catch(() => {});
  } finally {
    out.end = machine(); out.endedAt = new Date().toISOString();
    save();
    api?.close();
    await app?.stop();
    await stopDaemons(home).catch(() => {});
    fs.rmSync(work, { recursive: true, force: true });
  }
}

function stats(xs) {
  const s = xs.filter((x) => typeof x === "number" && Number.isFinite(x)).sort((a, b) => a - b);
  if (!s.length) return { n: 0 };
  const at = (p) => s[Math.min(s.length - 1, Math.floor(p * s.length))];
  return { n: s.length, p50: +at(0.5).toFixed(1), p95: +at(0.95).toFixed(1), worst: +s.at(-1).toFixed(1) };
}

function table(dir) {
  const runs = fs.readdirSync(dir).filter((d) => fs.existsSync(path.join(dir, d, "results.json"))).sort((a, b) => parseInt(a) - parseInt(b))
    .map((d) => ({ d, ...JSON.parse(fs.readFileSync(path.join(dir, d, "results.json"), "utf8")) }));
  console.log("launch | build | ok | boot ms | load start/end | big p50 / p95 (n) | small p50 / p95 (n) | big sidebar rows, teammates, transcript rows, nodes | small same | notes / error");
  for (const r of runs) {
    const s = (k) => { const x = stats(r.rows.filter((w) => w.space === k).map((w) => w.ms)); return `${x.p50 ?? "-"} / ${x.p95 ?? "-"} (${x.n})`; };
    const shown = (k) => { const p = r.spaces?.[k]?.pass0; return p ? `${p.sidebarRows}, ${p.teammateRows}, ${p.transcriptRows}, ${p.nodes}` : "-"; };
    console.log(`${r.d} | ${r.build} ${r.sha?.slice(0, 9) ?? ""} | ${!!r.ok} | ${r.bootMs ?? "-"} | ${r.start?.load1}/${r.end?.load1} | ${s("big")} | ${s("small")} | ${shown("big")} | ${shown("small")} | ${[...(r.notes ?? []), r.error?.split("\n")[0] ?? ""].join("; ")}`);
  }
  console.log("\nbuild | space | launches | keys | p50 | p95 | worst | missing | per-launch p50s | rAF p50");
  const builds = [...new Set(runs.map((r) => r.build))];
  for (const b of builds) for (const k of ["big", "small"]) {
    const rs = runs.filter((r) => r.build === b);
    const rows = rs.flatMap((r) => r.rows.filter((w) => w.space === k));
    const x = stats(rows.map((w) => w.ms));
    console.log(`${b} | ${k} | ${rs.length} | ${rows.length} | ${x.p50} | ${x.p95} | ${x.worst} | ${rows.filter((w) => w.ms == null).length} | ${rs.map((r) => stats(r.rows.filter((w) => w.space === k).map((w) => w.ms)).p50).join(", ")} | ${stats(rows.map((w) => w.raf)).p50}`);
  }
  if (runs[0]?.seed) console.log("\nseed:", js(runs[0].seed));
}

if (cmd === "seed") await seed();
else await run();
