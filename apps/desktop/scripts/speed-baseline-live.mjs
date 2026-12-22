/**
 * Speed baseline: input → presented frame for the things a person does all day, on a copy of a real
 * home, for any build. One script, run unchanged against every build it compares.
 *
 *   node speed-baseline-live.mjs prepare --work <dir>
 *       VACUUM INTO a copy of ~/Realm/realm.db (read-only open) as <dir>/base.db, make it safe to boot
 *       (every session on the fake agent and idle, schedules off, goals paused, cloud and remote rows
 *       gone) and write <dir>/picks.json: the two spaces and every session's event count, by id only.
 *   node speed-baseline-live.mjs run --build <worktree> --work <dir> --out <dir> [--label x]
 *       [--phases switch,type,files,space] [--spaces big,small] [--stream-many] [--limit-min 20]
 *       Boots <worktree>'s BUILT app quietly (its own scripts/lib/live-app.mjs) on a fresh APFS clone of
 *       base.db, measures, stops everything it started and deletes the clone, on success, failure or TERM.
 *   node speed-baseline-live.mjs cleanup --work <dir>      deletes base.db and every clone left in <dir>.
 *
 * What a number means. Every measurement starts at a real input dispatched over CDP (a mouse press
 * on a sidebar row, rail tile or Documents tab, or a key), timed by that event's own `timeStamp` in
 * the page. The page then checks every animation frame for the result (the target's transcript
 * drawn, the space's sidebar and transcript drawn, the file's viewer drawn, the typed character in
 * the prompter). In the first frame it holds, it adds a one-character marker with `elementtiming`,
 * and the marker's Element Timing `renderTime` is when that frame was presented. `ms` is renderTime −
 * input timeStamp. `raf` (the rAF time of that frame − input) is kept beside it. A file's FIRST open
 * has no click target the same across builds, so it starts at the store's openDocumentPath call.
 *
 * Every row carries the 1-minute load and swap at the time it was taken. Output: <out>/<label>.json
 * (raw rows) and a summary table printed at the end. Session titles and space names never leave the
 * page: rows name sessions by id and event count.
 *
 * Nothing can bill: the copy's sessions all run the fake agent (REALM_ENABLE_FAKE_AGENT), and the run
 * checks the server's process tree for any agent CLI after boot and at the end and fails if one is there.
 */
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const argv = process.argv.slice(2);
const cmd = argv[0];
const opt = (name, dflt = null) => { const i = argv.indexOf(`--${name}`); return i < 0 ? dflt : argv[i + 1]; };
const flag = (name) => argv.includes(`--${name}`);
const WORK = path.resolve(opt("work") ?? path.join(os.homedir(), "realm-scratch/speed/work"));
const BASE = path.join(WORK, "base.db");
const PICKS = path.join(WORK, "picks.json");
const FIXTURES = path.resolve(opt("fixtures") ?? path.join(os.homedir(), "realm-scratch/speed/harness/fixtures"));
const SPACES = { big: opt("big", "01M1DTDHHCR3B7N1JBZA0DAXE7"), small: opt("small", "01M8E0Z85A5SD53H96SD33VX5P") };
const REAL_DB = path.join(os.homedir(), "Realm/realm.db");

const log = (...a) => console.log(new Date().toISOString().slice(11, 19), ...a);
const machine = () => {
  const swap = execFileSync("sysctl", ["-n", "vm.swapusage"], { encoding: "utf8" }).match(/used = ([\d.]+)M/)?.[1];
  return { load1: +os.loadavg()[0].toFixed(1), swapMB: Math.round(Number(swap)) };
};
const sqlq = (db, stmt) => execFileSync("sqlite3", [db, stmt], { encoding: "utf8", maxBuffer: 256 << 20 });
const q = (v) => `'${String(v).replace(/'/g, "''")}'`;

/* ── prepare ─────────────────────────────────────────────────────────────────────────────── */

function prepare() {
  fs.mkdirSync(WORK, { recursive: true });
  if (fs.existsSync(BASE)) throw new Error(`${BASE} exists; run cleanup first`);
  log("VACUUM INTO (read-only open of the real home)");
  execFileSync("sqlite3", [`file:${REAL_DB}?mode=ro`, `VACUUM INTO ${q(BASE)}`]);
  // Tables a later schema may lack are dropped from the statement list one by one.
  const tables = new Set(sqlq(BASE, "select name from sqlite_master where type='table'").trim().split("\n"));
  const stmts = [
    "UPDATE sessions SET status='idle' WHERE status<>'idle'",
    "UPDATE sessions SET agent_kind='fake', provider_session_id=NULL, host='local'",
    tables.has("schedules") && "UPDATE schedules SET enabled=0",
    tables.has("session_goals") && "UPDATE session_goals SET status='paused' WHERE status='active'",
    ...["cloud_hosts", "host_sessions", "remote_devices", "machines", "simulators", "lab_devices", "team_act_tickets", "delegation_follow_ups", "mcp_servers"]
      .filter((t) => tables.has(t)).map((t) => `DELETE FROM ${t}`),
    tables.has("agent_accounts") && "DELETE FROM agent_accounts WHERE config_dir IS NOT NULL",
    "DELETE FROM items WHERE kind IN ('simulator','machine','computer')",
    "DELETE FROM settings WHERE key LIKE 'notifications.relay%' OR key LIKE 'import.%' OR key LIKE 'cloud%' OR key LIKE 'aws%' OR key LIKE 'gcp%' OR key LIKE 'blaxel%' OR key='ui.quickChat'",
  ].filter(Boolean);
  sqlq(BASE, `PRAGMA foreign_keys=ON; ${stmts.join(";\n")};`);
  const left = sqlq(BASE, "select (select count(*) from sessions where agent_kind<>'fake') || ' ' || (select count(*) from sessions where status<>'idle')").trim();
  if (left !== "0 0") throw new Error(`neutralize left sessions not fake/idle: ${left}`);
  const rows = sqlq(BASE, `select s.id, s.space_id, coalesce(e.n,0), s.teammate_home, s.teammate_id is not null, s.dispatched_by_session_id is not null,
    coalesce((select max(archived) from items i where i.ref_id=s.id), 0)
    from sessions s left join (select session_id, count(*) n from session_events group by session_id) e on e.session_id=s.id
    where s.space_id in (${q(SPACES.big)}, ${q(SPACES.small)})`).trim().split("\n").map((l) => l.split("|"));
  const picks = { at: new Date().toISOString(), spaces: SPACES, sessions: {} };
  for (const [id, space, n, home, mate, sub, archived] of rows) picks.sessions[id] = { space: space === SPACES.big ? "big" : "small", events: +n, home: home === "1", mate: mate === "1", sub: sub === "1", archived: archived === "1" };
  fs.writeFileSync(PICKS, JSON.stringify(picks));
  log("prepared", BASE, `${(fs.statSync(BASE).size / 1e9).toFixed(2)} GB`, rows.length, "sessions in the two spaces");
}

/* ── per-boot home: an APFS clone of base.db, its folders moved into the scratch home ─────── */

/**
 * The sessions each space's list shows first: 3 ordinary (100–399 events, nearest 250) and 2 long
 * (1,500–5,000, nearest 2,800), the space's own and not archived. A space with too few own ordinary sessions borrows
 * ones a teammate or another session started (they then show as its own, top level). Their activity is set to now so they are the
 * five rows the list shows. Ids only.
 */
export function choose(picks, k) {
  const all = Object.entries(picks.sessions).filter(([, s]) => s.space === k && !s.sub && !s.home && !s.archived);
  const near = (t) => (a, b) => Math.abs(a[1].events - t) - Math.abs(b[1].events - t);
  const ord = Object.entries(picks.sessions).filter(([, s]) => s.space === k && !s.home && !s.archived && s.events >= 100 && s.events < 400);
  const rank = ([, s]) => (s.sub ? 2 : 0) + (s.mate ? 1 : 0);
  const ordinary = ord.sort((a, b) => rank(a) - rank(b) || near(250)(a, b)).slice(0, 3).map(([id]) => id);
  const long = all.filter(([, s]) => !s.mate && s.events >= 1500 && s.events <= 5000).sort(near(2800)).slice(0, 2).map(([id]) => id);
  return { ordinary, long };
}

function makeHome(dir, picks) {
  const home = path.join(dir, "home"), user = path.join(dir, "user"), userData = path.join(dir, "userData");
  for (const d of [home, user, userData]) fs.mkdirSync(d, { recursive: true });
  const db = path.join(home, "realm.db");
  execFileSync("cp", ["-c", BASE, db]);
  const R = path.join(os.homedir(), "Realm") + "/", U = os.homedir() + "/";
  // Space, environment, project and terminal paths point at real projects; move them under the scratch
  // home so nothing the app does can write there. (Their file trees are not represented: see PLAN.md.)
  const move = (col) => `CASE WHEN ${col} LIKE ${q(R + "%")} THEN ${q(home + "/r/")} || substr(${col}, ${R.length + 1}) WHEN ${col} LIKE ${q(U + "%")} THEN ${q(home + "/u/")} || substr(${col}, ${U.length + 1}) ELSE ${col} END`;
  const tables = new Set(sqlq(db, "select name from sqlite_master where type='table'").trim().split("\n"));
  const folded = JSON.parse(sqlq(db, "select value_json from settings where key='ui.sidebarFoldedLists'").trim() || "[]").filter((k) => !Object.values(SPACES).some((s) => k.startsWith(s)));
  const collapsed = JSON.parse(sqlq(db, "select value_json from settings where key='ui.sidebarCollapsedSpaces'").trim() || "[]").filter((k) => !Object.values(SPACES).includes(k));
  sqlq(db, [
    `UPDATE spaces SET folder_path = ${move("folder_path")}`,
    tables.has("environments") && `UPDATE environments SET path = ${move("path")}`,
    tables.has("projects") && `UPDATE projects SET root_path = ${move("root_path")}`,
    tables.has("terminals") && `UPDATE terminals SET cwd = ${move("cwd")}`,
    `INSERT INTO settings(key,value_json) VALUES('ui.sidebarFoldedLists', ${q(JSON.stringify(folded))}) ON CONFLICT(key) DO UPDATE SET value_json=excluded.value_json`,
    ...Object.keys(SPACES).flatMap((k) => { const c = choose(picks, k); const ids = [...c.long, ...c.ordinary]; const now = Date.now();
      return ids.map((id, i) => `UPDATE sessions SET teammate_id=NULL, dispatched_by_kind=NULL, dispatched_by_session_id=NULL, activity_at=${now - i * 1000}, updated_at=${now - i * 1000} WHERE id=${q(id)}`); }),
    `INSERT INTO settings(key,value_json) VALUES('ui.sidebarCollapsedSpaces', ${q(JSON.stringify(collapsed))}) ON CONFLICT(key) DO UPDATE SET value_json=excluded.value_json`,
  ].filter(Boolean).join(";\n") + ";");
  const leftover = sqlq(db, `select count(*) from spaces where folder_path like ${q(U + "%")} and folder_path not like ${q(home + "%")}`).trim();
  if (leftover !== "0") throw new Error(`${leftover} space folders still point outside the scratch home`);
  for (const p of sqlq(db, "select folder_path from spaces").trim().split("\n").filter(Boolean)) fs.mkdirSync(p, { recursive: true });
  const roots = {};
  for (const [k, id] of Object.entries(SPACES)) {
    roots[k] = sqlq(db, `select folder_path from spaces where id=${q(id)}`).trim();
    for (const f of fs.readdirSync(FIXTURES)) fs.copyFileSync(path.join(FIXTURES, f), path.join(roots[k], `speed-${f}`));
  }
  // The space shown at launch: the small one, so the big one's first visit is a measured switch.
  fs.writeFileSync(path.join(userData, "windows.json"), JSON.stringify({ windows: [{ profileId: null, spaceId: SPACES.small, showing: SPACES.small }] }));
  return { home, user, userData, db, roots };
}

/* ── in-page probe ───────────────────────────────────────────────────────────────────────── */

const PROBE = `(() => {
  if (window.__sb) return true;
  const sb = window.__sb = { el: new Map(), input: null, seq: 0 };
  new PerformanceObserver((l) => { for (const e of l.getEntries()) sb.el.set(e.identifier, e.renderTime || e.loadTime); }).observe({ type: "element" });
  for (const t of ["pointerdown", "keydown"]) addEventListener(t, (e) => { if (sb.armed && !sb.input) sb.input = { type: t, ts: e.timeStamp }; }, true);
  // Arm: from the next input (or now, for a call), check every frame for cond; in the first frame it
  // holds, add a marker whose Element Timing renderTime is that frame's presentation.
  sb.arm = (condSrc, { fromNow = false, ms = 15000 } = {}) => {
    const cond = new Function("return (" + condSrc + ")()");
    sb.input = fromNow ? { type: "call", ts: performance.now() } : null; sb.armed = true;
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
          const wait = (n) => { if (sb.el.has(id) || n > 60) { m.remove(); const r = sb.el.get(id); resolve({ ms: r ? +(r - input.ts).toFixed(1) : null, raf: +(t - input.ts).toFixed(1), input: input.type, drawn: sb.drawn() }); } else requestAnimationFrame(() => wait(n + 1)); };
          requestAnimationFrame(() => wait(0));
        } else if (t - t0 > ms) { sb.armed = false; resolve({ ms: null, raf: null, timeout: true, input: sb.input?.type ?? null }); }
        else requestAnimationFrame(tick);
      };
      requestAnimationFrame(tick);
    });
    return id;
  };
  // What the focused session pane shows: block count and the tail of its last block.
  sb.pane = () => { const p = document.querySelector(".session-pane[data-focused]") ?? document.querySelector(".pane-slot:not([hidden]) .session-pane");
    const c = p?.querySelector(".transcript-col"); const last = c?.lastElementChild; return c && c.childElementCount > 0 ? c.childElementCount + ":" + (last?.textContent ?? "").slice(-64) : ""; };
  sb.drawn = () => { const p = document.querySelector(".session-pane[data-focused]") ?? document.querySelector(".pane-slot:not([hidden]) .session-pane");
    return { rows: p?.querySelector(".transcript-col")?.childElementCount ?? null, nodes: p ? p.getElementsByTagName("*").length : null }; };
  sb.composer = () => document.querySelector(".session-pane[data-focused] .composer-input") ?? document.querySelector(".pane-slot:not([hidden]) .session-pane .composer-input");
  sb.text = () => { const i = sb.composer(); return i ? ("value" in i ? i.value : i.textContent) : null; };
  return true;
})()`;

/** Find the zustand store through React's fiber and park it on window.__S. */
const GRAB_STORE = `(() => {
  if (window.__S) return true;
  const roots = [document.querySelector('.app'), document.querySelector('#root > *'), ...document.querySelectorAll('#root *')].filter(Boolean).slice(0, 400);
  for (const el of roots) { const key = Object.keys(el).find((k) => k.startsWith('__reactFiber$')); if (!key) continue;
    for (let f = el[key]; f; f = f.return) { const v = f.memoizedProps?.value;
      if (v && typeof v.getState === 'function' && 'selectSpace' in v.getState()) { window.__S = v; return true; } } }
  return false; })()`;

/* ── run ─────────────────────────────────────────────────────────────────────────────────── */

async function run() {
  const BUILD = path.resolve(opt("build") ?? "");
  const OUT = path.resolve(opt("out") ?? path.join(WORK, "out"));
  const LABEL = opt("label") ?? `${path.basename(BUILD)}-${new Date().toISOString().replace(/[:.]/g, "-")}`;
  const PHASES = new Set((opt("phases") ?? "switch,type,files,space").split(","));
  const ORDER = (opt("spaces") ?? "big,small").split(",");
  const STREAM_MANY = flag("stream-many");
  const SMOKE = flag("smoke");
  const RETURNS = Number(opt("returns", SMOKE ? 2 : 6));
  const KEYS = Number(opt("keys", SMOKE ? 6 : 30));
  const LIMIT_MIN = Number(opt("limit-min", 20));
  const MAX_LOAD = Number(opt("max-load", 10));
  if (!fs.existsSync(path.join(BUILD, "apps/desktop/out/main")) || !fs.existsSync(path.join(BUILD, "apps/server/dist/main.js"))) throw new Error(`${BUILD} is not built: run pnpm build there`);
  if (!fs.existsSync(BASE) || !fs.existsSync(PICKS)) throw new Error(`no prepared copy in ${WORK}; run prepare first`);
  const picks = JSON.parse(fs.readFileSync(PICKS, "utf8"));
  const live = await import(path.join(BUILD, "apps/desktop/scripts/lib/live-app.mjs"));
  const tok = await import(path.join(BUILD, "apps/desktop/scripts/lib/daemon-token.mjs"));
  const { sleep, until } = live;
  fs.mkdirSync(OUT, { recursive: true });
  const sha = execFileSync("git", ["-C", BUILD, "rev-parse", "--short", "HEAD"], { encoding: "utf8" }).trim();
  const out = { label: LABEL, build: BUILD, sha, smoke: SMOKE, startedAt: new Date().toISOString(), start: machine(), rows: [], checks: {}, notes: [] };
  const save = () => fs.writeFileSync(path.join(OUT, `${LABEL}.json`), JSON.stringify(out, null, 2));
  const row = (r) => { const m = machine(); out.rows.push({ ...r, ...m }); log(r.what, r.space ?? "", r.ms ?? "null", r.raf ?? "", r.events != null ? `events=${r.events}` : "", `load=${m.load1}`); };
  if (out.start.load1 > MAX_LOAD && !SMOKE) throw new Error(`1-minute load ${out.start.load1} is above ${MAX_LOAD}; not measuring (pass --smoke for a labelled smoke run)`);

  const dir = fs.mkdtempSync(path.join(WORK, `run-${path.basename(BUILD)}-`));
  let app = null, ws = null, cleaned = false;
  const cleanup = async (why) => {
    if (cleaned) return; cleaned = true;
    log("cleanup:", why);
    try { ws?.close(); } catch {}
    try { await app?.stop(); } catch (e) { log("stop failed", e.message); }
    try { await tok.stopDaemons(path.join(dir, "home")); } catch {}
    fs.rmSync(dir, { recursive: true, force: true });
    out.end = machine(); out.endedAt = new Date().toISOString(); out.endedBy = why; save();
  };
  const limit = setTimeout(() => { out.notes.push(`time limit ${LIMIT_MIN} min reached`); void cleanup("time limit").then(() => process.exit(3)); }, LIMIT_MIN * 60_000);
  for (const sig of ["SIGTERM", "SIGINT", "SIGHUP"]) process.on(sig, () => { void cleanup(sig).then(() => process.exit(143)); });

  try {
    const where = makeHome(dir, picks);
    out.chosen = Object.fromEntries(Object.keys(SPACES).map((k) => { const c = choose(picks, k); return [k, { ordinary: c.ordinary.map((id) => picks.sessions[id].events), long: c.long.map((id) => picks.sessions[id].events) }]; }));
    const fakeScript = path.join(dir, "fake-script.json");
    const words = (n) => Array.from({ length: n }, (_, i) => ["streaming", "a", "reply", "word", "by", "word", "into", "the", "session", "now"][i % 10]).join(" ");
    fs.writeFileSync(fakeScript, JSON.stringify([{ on: "SPEEDSTREAM", emit: [
      { kind: "text", text: words(160), paceMs: 50 },
      ...Array.from({ length: 6 }, (_, i) => ({ kind: "tool", name: "Bash", input: { command: `echo ${i}` }, result: `out ${i}`, holdMs: 250 })),
      { kind: "text", text: words(160), paceMs: 50 },
    ] }]));
    const t0 = Date.now();
    app = await live.launchLiveApp({
      name: "speed-baseline", inspect: true, timeoutMs: 240_000,
      args: ["--disable-backgrounding-occluded-windows", "--disable-renderer-backgrounding", "--disable-background-timer-throttling"],
      // A bare PATH and a scratch HOME: no agent CLI (~/.local/bin, nvm, Homebrew) can be found, let alone run.
      env: { PATH: "/usr/bin:/bin:/usr/sbin:/sbin", SHELL: "/bin/bash", REALM_HOME: where.home, HOME: where.user, LIVE_USER_DATA: where.userData, REALM_FAKE_SCRIPT: fakeScript, REALM_FAKE_STANDS_IN: "claude,codex,cursor,gemini,antigravity" },
    });
    out.ports = app.ports;
    const { page } = app;
    const P = (e) => page.eval(e);
    await page.send("Emulation.setFocusEmulationEnabled", { enabled: true });
    await P(`(() => { const h = () => document.documentElement.removeAttribute("data-window-inactive"); h(); new MutationObserver(h).observe(document.documentElement, { attributes: true, attributeFilter: ["data-window-inactive"] }); return true; })()`);
    await until(() => P(`document.querySelectorAll(".rail-space").length > 0 && document.querySelectorAll(".sb-row").length > 0`), 240_000, "sidebar");
    out.bootMs = Date.now() - t0;
    log("booted", sha, `${out.bootMs} ms`, JSON.stringify(machine()));
    await sleep(4000);
    for (let i = 0; i < 3; i++) { await P(`(() => { const b = [...document.querySelectorAll("[role=dialog] button")].find((b) => /^(Done|Close|Continue|Not now)$/.test(b.textContent.trim())); b?.click(); return !!b; })()`); await sleep(500); }
    await P(PROBE);
    await P(`(window.__sb.spaceOf = ${JSON.stringify(Object.fromEntries(Object.entries(picks.sessions).map(([id, s]) => [id, s.space])))}, true)`);
    await until(() => P(GRAB_STORE), 30_000, "store");

    // Nothing may reach a real agent: every session in the copy is fake, and no agent CLI runs under us.
    const agentProcs = () => {
      const rows = execFileSync("ps", ["-axo", "pid=,ppid=,comm="], { encoding: "utf8" }).trim().split("\n").map((l) => l.trim().match(/^(\d+)\s+(\d+)\s+(.*)$/)).filter(Boolean).map((m) => ({ pid: +m[1], ppid: +m[2], comm: m[3] }));
      const tree = new Set([app.electron.pid]); let grew = true;
      while (grew) { grew = false; for (const r of rows) if (!tree.has(r.pid) && tree.has(r.ppid)) { tree.add(r.pid); grew = true; } }
      const server = serverPid(); if (server) { tree.add(server); grew = true; while (grew) { grew = false; for (const r of rows) if (!tree.has(r.pid) && tree.has(r.ppid)) { tree.add(r.pid); grew = true; } } }
      return rows.filter((r) => tree.has(r.pid) && /(^|\/)(claude|codex|cursor-agent|gemini|agy|antigravity)(\s|$)/i.test(r.comm)).map((r) => path.basename(r.comm));
    };
    const serverPid = () => { try { return +execFileSync("lsof", ["-nP", `-iTCP:${app.ports.server}`, "-sTCP:LISTEN", "-t"], { encoding: "utf8" }).trim().split("\n")[0] || null; } catch { return null; } };
    const fakeCheck = () => ({ notFake: +sqlq(`file:${where.db}?mode=ro`, "select count(*) from sessions where agent_kind<>'fake'").trim(), agentProcs: agentProcs() });
    out.checks.boot = fakeCheck();
    if (out.checks.boot.notFake || out.checks.boot.agentProcs.length) throw new Error(`not all fake: ${JSON.stringify(out.checks.boot)}`);
    out.checks.schema = sqlq(`file:${where.db}?mode=ro`, "select max(version) from schema_version").trim();

    const spaceName = Object.fromEntries(Object.entries(SPACES).map(([k, id]) => [k, sqlq(`file:${where.db}?mode=ro`, `select name from spaces where id=${q(id)}`).trim()]));
    const eventsOf = (id) => picks.sessions[id]?.events ?? null;
    const classOf = (id) => { const s = picks.sessions[id]; if (!s) return null; if (s.events >= 1500) return "long"; if (s.events >= 100 && s.events < 400) return "ordinary"; return null; };

    // A real click: move onto the element, rest 120 ms as a hand does (hover prefetch included), press.
    const click = async (sel) => {
      const pt = await P(`(() => { const e = ${sel}; if (!e) return null; e.scrollIntoView({ block: "nearest" }); const r = e.getBoundingClientRect(); return r.width ? { x: r.x + r.width / 2, y: r.y + r.height / 2 } : null; })()`);
      if (!pt) return false;
      await page.send("Input.dispatchMouseEvent", { type: "mouseMoved", x: pt.x, y: pt.y });
      await sleep(120);
      await page.send("Input.dispatchMouseEvent", { type: "mousePressed", x: pt.x, y: pt.y, button: "left", clickCount: 1 });
      await page.send("Input.dispatchMouseEvent", { type: "mouseReleased", x: pt.x, y: pt.y, button: "left", clickCount: 1 });
      return true;
    };
    const measureClick = async (sel, cond, opts = {}) => {
      await P(`(window.__sb.arm(${JSON.stringify(cond)}, ${JSON.stringify(opts)}), true)`);
      if (!(await click(sel))) { await P(`(window.__sb.armed = false, true)`); return { ms: null, error: "no target" }; }
      return P(`window.__sb.pending`);
    };
    const quiet = () => sleep(SMOKE ? 600 : 900);
    const rowSel = (id) => `document.querySelector('.sb-row[data-session="${id}"] > .item-row')`;
    const openedCond = (id) => `() => !!document.querySelector('.sb-row[data-session="${id}"][data-active]') && window.__sb.pane() !== "" && window.__sb.pane() !== window.__sb.before`;
    const switchTo = async (id) => { await P(`(window.__sb.before = window.__sb.pane(), true)`); return measureClick(rowSel(id), openedCond(id)); };
    const visible = (kind, space) => P(`[...document.querySelectorAll('.sb-row${kind === "mate" ? ".sb-teammate" : ":not(.sb-teammate)"}[data-session]')].filter((e) => e.offsetParent).map((e) => e.dataset.session)`)
      .then((ids) => ids.filter((id) => picks.sessions[id]?.space === space && (kind !== "mate" || picks.sessions[id].events >= 20)));
    // A space counts as shown when its rail tile is pressed, its rows are in the sidebar, and the main
    // pane has left the previous space's transcript (for another transcript, or for none: main since
    // 3.0.9 opens a space without one; drawn.rows says which).
    const selectSpace = async (k, what) => {
      const name = spaceName[k];
      const sel = `[...document.querySelectorAll('.rail-space')].find((b) => (b.getAttribute('aria-label') ?? '').startsWith(${JSON.stringify(name)}))`;
      if (await P(`${sel}?.getAttribute('aria-pressed') === 'true'`)) return null;
      await P(`(window.__sb.before = window.__sb.pane(), true)`);
      const cond = `() => ${sel}?.getAttribute('aria-pressed') === 'true' && document.querySelectorAll('.sb-row[data-session]').length > 0 && [...document.querySelectorAll('.sb-row[data-session]')].some((e) => window.__sb.spaceOf[e.dataset.session] === ${JSON.stringify(k)}) && (window.__sb.pane() !== window.__sb.before || window.__sb.pane() === "")`;
      const r = await measureClick(sel, cond);
      // A miss says which part of "content presented" never came.
      if (r.ms == null) r.miss = await P(`({ pressed: ${sel}?.getAttribute('aria-pressed') ?? null, rows: [...document.querySelectorAll('.sb-row[data-session]')].filter((e) => window.__sb.spaceOf[e.dataset.session] === ${JSON.stringify(k)}).length, paneChanged: window.__sb.pane() !== window.__sb.before, pane: window.__sb.pane() !== "" })`);
      if (what) row({ what, space: k, ...r });
      await quiet();
      return r;
    };

    // Rest at least 2 s, and while the load is above the bar, up to 60 s more (noted on the row).
    const settle = async () => { await sleep(2000); for (let i = 0; i < 12 && os.loadavg()[0] > MAX_LOAD && !SMOKE; i++) await sleep(5000); };

    if (PHASES.has("space")) {
      await settle();
      // The window opens on the small space: the first switch to the big one is a first visit.
      await selectSpace("big", "space-switch first visit to big");
      for (let i = 0; i < RETURNS; i++) { await selectSpace("small", "space-switch to small"); await selectSpace("big", "space-switch to big"); }
      save();
    }

    for (const k of ORDER) {
      await selectSpace(k, null);
      await sleep(1500);
      await settle();
      if (PHASES.has("switch")) {
        const ids = await visible("session", k);
        const byClass = { ordinary: ids.filter((id) => classOf(id) === "ordinary"), long: ids.filter((id) => classOf(id) === "long") };
        out.notes.push(`${k}: ${ids.length} session rows visible; ordinary ${byClass.ordinary.length}, long ${byClass.long.length}`);
        for (const cls of ["ordinary", "long"]) {
          for (const id of byClass[cls].slice(0, 4)) {
            const r = await switchTo(id); row({ what: `switch ${cls} first visit`, space: k, events: eventsOf(id), session: id, ...r }); await quiet();
          }
          const pair = byClass[cls].slice(0, 2);
          if (pair.length === 2) for (let i = 0; i < RETURNS; i++) for (const id of pair) {
            const r = await switchTo(id); row({ what: `switch ${cls} return`, space: k, events: eventsOf(id), session: id, ...r }); await quiet();
          }
        }
        const mates = await visible("mate", k);
        out.notes.push(`${k}: ${mates.length} teammate rows visible`);
        for (const id of mates.slice(0, 4)) { const r = await switchTo(id); row({ what: "switch teammate first visit", space: k, events: eventsOf(id), session: id, ...r }); await quiet(); }
        const mp = mates.slice(0, 2);
        if (mp.length === 2) for (let i = 0; i < RETURNS; i++) for (const id of mp) { const r = await switchTo(id); row({ what: "switch teammate return", space: k, events: eventsOf(id), session: id, ...r }); await quiet(); }
        save();
      }

      if (PHASES.has("type")) {
        const ids = await visible("session", k);
        const targets = [["ordinary", ids.find((id) => classOf(id) === "ordinary")], ["long", ids.find((id) => classOf(id) === "long")]];
        for (const [cls, id] of targets) {
          if (!id) { out.notes.push(`${k}: no ${cls} session row for typing`); continue; }
          await switchTo(id); await sleep(1500);
          for (const streaming of [false, true]) {
            let sentAt = 0;
            if (streaming) {
              ws ??= await rpcSocket(app.ports.server, where.home, tok);
              ws.call("sessions.send", { id, text: "SPEEDSTREAM go", attachments: [], mentions: [] }).catch((e) => out.notes.push(`send failed: ${e.message}`));
              sentAt = Date.now();
              await sleep(1500);
            } else await settle();
            await P(`(() => { const i = window.__sb.composer(); i?.focus(); return !!i; })()`);
            for (let n = 0; n < KEYS; n++) {
              const ch = "abcdefghijklmnopqrstuvwxyz"[n % 26];
              await P(`(window.__sb.len = (window.__sb.text() ?? "").length, true)`);
              await P(`(window.__sb.arm(${JSON.stringify("() => (window.__sb.text() ?? '').length > window.__sb.len")}, { ms: 3000 }), true)`);
              await page.send("Input.dispatchKeyEvent", { type: "keyDown", key: ch, code: `Key${ch.toUpperCase()}`, text: ch, unmodifiedText: ch, windowsVirtualKeyCode: ch.toUpperCase().charCodeAt(0) });
              await page.send("Input.dispatchKeyEvent", { type: "keyUp", key: ch, code: `Key${ch.toUpperCase()}`, windowsVirtualKeyCode: ch.toUpperCase().charCodeAt(0) });
              const r = await P(`window.__sb.pending`);
              row({ what: `type ${cls} ${streaming ? "streaming" : "at rest"}`, space: k, events: eventsOf(id), session: id, ...r });
              await sleep(80 + Math.random() * 60);
            }
            // Clear the draft so it is not sent or kept.
            await P(`(() => { const i = window.__sb.composer(); if (!i) return false; i.focus(); if ("value" in i) { const set = Object.getOwnPropertyDescriptor(Object.getPrototypeOf(i), "value").set; set.call(i, ""); } else i.textContent = ""; i.dispatchEvent(new Event("input", { bubbles: true })); return true; })()`);
            if (streaming) { const left = 26_000 - (Date.now() - sentAt); if (left > 0) await sleep(left); }
          }
          save();
        }
      }

      if (PHASES.has("files")) {
        await settle();
        const root = where.roots[k];
        const kinds = [["md", "notes.md", "MARKERMD"], ["html", "page.html", "iframe"], ["pdf", "doc.pdf", "canvas"], ["image", "pic.png", "img"]];
        // A file's viewer drawn in a visible Documents slot.
        const shown = (f, marker) => marker === "MARKERMD"
          ? `() => [...document.querySelectorAll('.documents-body')].some((b) => b.offsetParent && b.innerText.includes('MARKERMD'))`
          : `() => [...document.querySelectorAll('.documents-body ${marker}')].some((x) => x.offsetParent && x.getBoundingClientRect().height > 50 && (${JSON.stringify(marker)} !== 'img' || ((x.currentSrc || x.src || '').includes(${JSON.stringify(f)}) && x.complete && x.naturalWidth > 0)) && !(${JSON.stringify(marker)} === 'iframe' && [...document.querySelectorAll('.documents-body')].some((b) => b.offsetParent && b.innerText.includes('MARKERMD'))))`;
        for (const [kind, f, marker] of kinds) {
          const p = path.join(root, `speed-${f}`);
          await P(`(window.__sb.arm(${JSON.stringify(shown(`speed-${f}`, marker))}, { fromNow: true, ms: 15000 }), true)`);
          await P(`(__S.getState().openDocumentPath(${JSON.stringify(p)}, null, null, { beside: true }).catch((e) => (window.__sb.openErr = String(e))), true)`);
          const r = await P(`window.__sb.pending`);
          const err = await P(`window.__sb.openErr ?? null`);
          row({ what: `file ${kind} first open`, space: k, ...r, ...(err ? { error: err } : {}) });
          await sleep(1200);
        }
        for (let i = 0; i < Math.max(2, Math.ceil(RETURNS / 2)); i++) for (const [kind, f, marker] of kinds) {
          const tab = `[...document.querySelectorAll('.documents-tab-label')].find((b) => ((b.getAttribute('title') ?? '') + ' ' + b.textContent).includes(${JSON.stringify(`speed-${f}`)}))`;
          const r = await measureClick(tab, shown(`speed-${f}`, marker));
          row({ what: `file ${kind} return`, space: k, ...r });
          await sleep(500);
        }
        if (k === ORDER[0]) await app.screenshot(path.join(OUT, `${LABEL}-files-${k}.png`)).catch(() => {});
        save();
      }
    }

    if (STREAM_MANY) {
      // About ten sessions of the big space answering at once on the fake agent, kept going, while
      // the server's CPU is read and teammate switches and typing are timed.
      await selectSpace("big", null); await sleep(1500);
      const N = Number(opt("stream-n", 10));
      const pool = Object.entries(picks.sessions).filter(([, s]) => s.space === "big" && !s.sub && !s.mate && !s.home && s.events >= 100 && s.events < 400).map(([id]) => id);
      const visibleNow = new Set(await visible("session", "big"));
      const streamIds = pool.filter((id) => !visibleNow.has(id)).slice(0, N);
      ws ??= await rpcSocket(app.ports.server, where.home, tok);
      let on = true;
      const loops = streamIds.map(async (id, i) => { await sleep(i * 250); while (on) { ws.call("sessions.send", { id, text: "SPEEDSTREAM go", attachments: [], mentions: [] }).catch(() => {}); await sleep(26_000); } });
      await sleep(4000);
      const sp = serverPid();
      const ro = `file:${where.db}?mode=ro`, inStream = streamIds.map(q).join(",");
      const seq0 = +sqlq(ro, "select coalesce(max(seq),0) from session_events").trim();
      const cpu0 = cpuSeconds(sp), w0 = Date.now();
      const mates = await visible("mate", "big");
      const mp = mates.slice(0, 2);
      if (mp.length === 2) for (let i = 0; i < RETURNS; i++) for (const id of mp) { const r = await switchTo(id); row({ what: "streaming x10: switch teammate return", space: "big", events: eventsOf(id), session: id, ...r }); await quiet(); }
      const own = (await visible("session", "big")).filter((id) => classOf(id) === "ordinary" && !streamIds.includes(id));
      if (own[0]) {
        await switchTo(own[0]); await sleep(1000);
        await P(`(() => { const i = window.__sb.composer(); i?.focus(); return !!i; })()`);
        for (let n = 0; n < KEYS; n++) {
          const ch = "abcdefghijklmnopqrstuvwxyz"[n % 26];
          await P(`(window.__sb.len = (window.__sb.text() ?? "").length, true)`);
          await P(`(window.__sb.arm(${JSON.stringify("() => (window.__sb.text() ?? '').length > window.__sb.len")}, { ms: 3000 }), true)`);
          await page.send("Input.dispatchKeyEvent", { type: "keyDown", key: ch, code: `Key${ch.toUpperCase()}`, text: ch, unmodifiedText: ch, windowsVirtualKeyCode: ch.toUpperCase().charCodeAt(0) });
          await page.send("Input.dispatchKeyEvent", { type: "keyUp", key: ch, code: `Key${ch.toUpperCase()}`, windowsVirtualKeyCode: ch.toUpperCase().charCodeAt(0) });
          row({ what: "streaming x10: type ordinary", space: "big", events: eventsOf(own[0]), ...(await P(`window.__sb.pending`)) });
          await sleep(80 + Math.random() * 60);
        }
      }
      await sleep(Math.max(0, 20_000 - (Date.now() - w0)));
      const cpu1 = cpuSeconds(sp), wall = (Date.now() - w0) / 1000;
      const streamed = +sqlq(ro, `select count(*) from session_events where seq > ${seq0} and session_id in (${inStream})`).trim();
      on = false;
      const streamingNow = +sqlq(`file:${where.db}?mode=ro`, `select count(*) from sessions where status<>'idle' and id in (${streamIds.map(q).join(",")})`).trim();
      out.streamMany = { sessions: streamIds.length, events: streamIds.map(eventsOf), runningAtEnd: streamingNow, wallS: +wall.toFixed(1), eventsPerSec: +(streamed / wall).toFixed(1), serverCpuPctOfCore: cpu0 != null && cpu1 != null ? +((cpu1 - cpu0) / wall * 100).toFixed(1) : null, ...machine() };
      log("stream x10", JSON.stringify(out.streamMany));
      await Promise.race([Promise.allSettled(loops), sleep(30_000)]);
      save();
    }

    out.checks.end = fakeCheck();
    if (out.checks.end.notFake || out.checks.end.agentProcs.length) out.notes.push(`NOT ALL FAKE at end: ${JSON.stringify(out.checks.end)}`);
    out.summary = summarize(out.rows);
    printSummary(out);
    await cleanup("done");
  } catch (e) {
    out.error = String(e?.stack ?? e);
    log("FAIL", e?.message ?? e);
    process.exitCode = 1;
    await cleanup("error");
  } finally {
    clearTimeout(limit);
  }
}

function cpuSeconds(pid) {
  if (!pid) return null;
  try { const t = execFileSync("ps", ["-o", "time=", "-p", String(pid)], { encoding: "utf8" }).trim(); const p = t.split(":").map(Number); return p.length === 3 ? p[0] * 3600 + p[1] * 60 + p[2] : p[0] * 60 + p[1]; } catch { return null; }
}

async function rpcSocket(port, home, tok) {
  const ws = new WebSocket(`ws://127.0.0.1:${port}`, tok.tokenProtocols(await tok.daemonToken(home)));
  await new Promise((res, rej) => { ws.addEventListener("open", res); ws.addEventListener("error", rej); });
  let id = 0; const pending = new Map();
  ws.addEventListener("message", (m) => { const msg = JSON.parse(m.data); if (msg.id !== undefined) pending.get(msg.id)?.(msg); });
  return {
    call: (method, params = {}) => new Promise((res, rej) => { const i = String(++id); pending.set(i, (msg) => (msg.ok === false || msg.error ? rej(new Error(`${method}: ${msg.error?.message ?? "error"}`)) : res(msg.result))); ws.send(JSON.stringify({ id: i, method, params })); }),
    close: () => ws.close(),
  };
}

function stats(xs) {
  const s = xs.filter((x) => typeof x === "number" && Number.isFinite(x)).sort((a, b) => a - b);
  if (!s.length) return { n: 0 };
  const at = (p) => s[Math.min(s.length - 1, Math.floor(p * s.length))];
  return { n: s.length, p50: +at(0.5).toFixed(1), p95: +at(0.95).toFixed(1), worst: +s.at(-1).toFixed(1) };
}
function summarize(rows) {
  const groups = new Map();
  for (const r of rows) { const k = `${r.space ?? "-"} | ${r.what}`; if (!groups.has(k)) groups.set(k, []); groups.get(k).push(r); }
  return [...groups].map(([k, rs]) => ({ key: k, ...stats(rs.map((r) => r.ms)), missing: rs.filter((r) => r.ms == null).length, rafP50: stats(rs.map((r) => r.raf)).p50 ?? null, drawnRows: stats(rs.map((r) => r.drawn?.rows)),
    events: [...new Set(rs.map((r) => r.events).filter((e) => e != null))].sort((a, b) => a - b), load: stats(rs.map((r) => r.load1)) }));
}
function printSummary(out) {
  console.log(`\n${out.label} (${out.sha})${out.smoke ? " SMOKE: not results" : ""}`);
  console.log("space | what | n | p50 | p95 | worst | missing | load p50/max | drawn rows p50 | events");
  for (const s of out.summary) console.log(`${s.key} | ${s.n} | ${s.p50 ?? "-"} | ${s.p95 ?? "-"} | ${s.worst ?? "-"} | ${s.missing} | ${s.load.p50 ?? "-"}/${s.load.worst ?? "-"} | ${s.drawnRows.p50 ?? "-"} | ${s.events.join(",")}`);
  if (out.streamMany) console.log("stream x10:", JSON.stringify(out.streamMany));
  for (const n of out.notes) console.log("note:", n);
}

function cleanupAll() {
  for (const f of fs.readdirSync(WORK)) if (f === "base.db" || f.startsWith("run-")) { fs.rmSync(path.join(WORK, f), { recursive: true, force: true }); log("deleted", f); }
}

if (cmd === "prepare") prepare();
else if (cmd === "run") await run();
else if (cmd === "cleanup") cleanupAll();
else { console.error("usage: speed-baseline-live.mjs prepare|run|cleanup --work <dir> [--build <worktree> --out <dir>]"); process.exit(2); }
