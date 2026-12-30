/**
 * Live check for Bring your work with you, on the built app and scratch homes only.
 *
 *   pnpm build && node apps/desktop/scripts/setup-import-live.mjs
 *
 * Every run points HOME, CLAUDE_CONFIG_DIR and CODEX_HOME into a fake home of its own, and the first row
 * of each proves the import read those folders and nothing else. Four runs:
 *   1. Claude Code, Codex and Cursor found: the cards' counts against the files on disk, untick Codex,
 *      Continue, the sidebar's row from "Bringing over" to its tick, and the database holding only the
 *      ticked sources' sessions. Pictured looking, found, one unticked, under way and done.
 *   2. Claude Code alone: one card, pictured.
 *   3. A session the database refuses: the row says so in plain words, pictured.
 *   4. Start fresh brings nothing.
 *
 * Pictures are in One light and Atomize dark at 1400x900 and 900x600. Rows and pictures go in LIVE_OUT.
 */
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { launchLiveApp, sleep, until } from "./lib/live-app.mjs";
import { daemonToken, tokenProtocols } from "./lib/daemon-token.mjs";
import { waitForSetup } from "./lib/onboarding.mjs";

const OUT = process.env.LIVE_OUT_DIR ?? process.env.LIVE_OUT ?? path.join(os.tmpdir(), "realm-setup-import-live");
fs.mkdirSync(OUT, { recursive: true });
const js = JSON.stringify;
const rows = [];
const row = (name, pass, observed) => {
  rows.push({ name, pass, observed });
  if (!pass) process.exitCode = 1;
  console.log(`${pass ? "PASS" : "FAIL"} ${name} ${js(observed)}`);
  fs.writeFileSync(path.join(OUT, "results.json"), js(rows, null, 2));
};
const FAILED = "Some past sessions could not be brought over. Try again from Settings ▸ Import.";

function rpc(port, token) {
  const ws = new WebSocket(`ws://127.0.0.1:${port}`, tokenProtocols(token));
  let id = 0;
  const pending = new Map();
  ws.addEventListener("message", (m) => {
    const msg = JSON.parse(m.data);
    if (msg.id !== undefined) pending.get(String(msg.id))?.(msg);
  });
  return {
    ready: new Promise((res) => ws.addEventListener("open", res)),
    call: (method, params) => new Promise((res, rej) => {
      const i = String(++id);
      pending.set(i, (msg) => (msg.ok ? res(msg.result) : rej(new Error(`${method}: ${msg.error?.message}`))));
      ws.send(JSON.stringify({ id: i, method, params }));
    }),
    close: () => ws.close(),
  };
}

/* ── The fake homes ───────────────────────────────────────────────────────────────────────────── */

/** A home for one run, under the user's home rather than the temp folder: the importer counts
 *  anything under the temp folder as scratch. */
function fakeHome(name) {
  const root = path.join(os.homedir(), ".realm-live-setup-import", name);
  fs.rmSync(root, { recursive: true, force: true });
  const HOME = path.join(root, "home");
  const work = path.join(HOME, "Documents", "Atlas");
  fs.mkdirSync(path.join(work, ".git"), { recursive: true });
  return { root, HOME, CLAUDE: path.join(HOME, ".claude"), CODEX: path.join(HOME, ".codex"), CURSOR: path.join(HOME, ".cursor"), work };
}
const env = (h) => ({ HOME: h.HOME, CLAUDE_CONFIG_DIR: h.CLAUDE, CODEX_HOME: h.CODEX });

let serial = 0;
const id = (prefix) => `${prefix}-0000-4000-8000-${String(++serial).padStart(12, "0")}`;
const jsonl = (lines) => lines.map((l) => JSON.stringify(l)).join("\n") + "\n";

/** A Claude Code transcript of `turns` exchanges. */
function claudeSession(h, prompt, reply = "Done.", turns = 1) {
  const sid = id("00000000");
  const base = { sessionId: sid, cwd: h.work, isSidechain: false };
  const dir = path.join(h.CLAUDE, "projects", h.work.replace(/[^a-zA-Z0-9]/g, "-"));
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, `${sid}.jsonl`), jsonl(Array.from({ length: turns }, (_, t) => [
    { ...base, type: "user", timestamp: "2026-11-02T10:00:00.000Z", message: { role: "user", content: [{ type: "text", text: t ? `${prompt}, again` : prompt }] } },
    { ...base, type: "assistant", timestamp: "2026-11-02T10:00:05.000Z", message: { id: `m${serial}-${t}`, model: "claude-opus-5", content: [{ type: "text", text: reply }] } },
  ]).flat()));
}

/** A Codex thread, and optionally the shorter copy Codex leaves when the thread is resumed. */
function codexSession(h, prompt, { resumed = false } = {}) {
  const sid = id("019a0000");
  const dir = path.join(h.CODEX, "sessions", "2026", "11", "03");
  fs.mkdirSync(dir, { recursive: true });
  const lines = [
    { timestamp: "2026-11-03T12:00:00.000Z", type: "session_meta", payload: { id: sid, cwd: h.work, originator: "codex_cli_rs" } },
    { timestamp: "2026-11-03T12:00:00.000Z", type: "event_msg", payload: { type: "user_message", message: prompt } },
    { timestamp: "2026-11-03T12:00:08.000Z", type: "event_msg", payload: { type: "agent_message", message: "Here is what I found." } },
  ];
  fs.writeFileSync(path.join(dir, `rollout-2026-11-03T12-00-00-${sid}.jsonl`), jsonl(lines));
  if (resumed) fs.writeFileSync(path.join(dir, `rollout-2026-11-03T11-00-00-${sid}.jsonl`), jsonl(lines.slice(0, 2)));
}

/** A Cursor chat store, laid out as Cursor lays one out: a hex meta row, a root blob listing the chain
 *  and one blob per message. */
function cursorSession(h, prompt) {
  const agentId = id("c0000000");
  const dir = path.join(h.CURSOR, "acp-sessions", agentId);
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, "meta.json"), js({ schemaVersion: 1, cwd: h.work }));
  const db = new DatabaseSync(path.join(dir, "store.db"));
  db.exec("CREATE TABLE blobs (id TEXT PRIMARY KEY, data BLOB); CREATE TABLE meta (key TEXT PRIMARY KEY, value TEXT)");
  const insert = db.prepare("INSERT INTO blobs (id, data) VALUES (?, ?)");
  const ids = [{ role: "user", content: [{ type: "text", text: prompt }] }, { role: "assistant", content: [{ type: "text", text: "Sure." }] }]
    .map((m, i) => { const blob = Buffer.alloc(32, i + 1); insert.run(blob.toString("hex"), Buffer.from(js(m))); return blob; });
  const rootId = Buffer.alloc(32, 0xee).toString("hex");
  insert.run(rootId, Buffer.concat(ids.flatMap((blob) => [Buffer.from([0x0a, 32]), blob])));
  db.prepare("INSERT INTO meta (key, value) VALUES ('0', ?)")
    .run(Buffer.from(js({ agentId, latestRootBlobId: rootId, name: prompt, createdAt: 1_780_000_000_000 })).toString("hex"));
  db.close();
}

/** What is on disk, counted the way a person would: one per conversation, a resumed copy not twice. */
function onDisk(h) {
  const walk = (dir, keep) => fs.existsSync(dir) ? fs.readdirSync(dir, { recursive: true }).filter((f) => keep(String(f))) : [];
  const codexDir = path.join(h.CODEX, "sessions");
  const codexIds = new Set(walk(codexDir, (f) => f.endsWith(".jsonl"))
    .map((f) => JSON.parse(fs.readFileSync(path.join(codexDir, String(f)), "utf8").split("\n")[0]).payload.id));
  return {
    claude: walk(path.join(h.CLAUDE, "projects"), (f) => f.endsWith(".jsonl")).length,
    codex: codexIds.size,
    cursor: walk(path.join(h.CURSOR, "acp-sessions"), (f) => f.endsWith("store.db")).length,
  };
}

/* ── The app ──────────────────────────────────────────────────────────────────────────────────── */

const ATOMIZE = {
  id: "atomize-color-theme", label: "Atomize", mode: "dark",
  seed: { bg: "#282c34", ink: "#abb2bf", accent: "#6494ed", green: "#43d08a", orange: "#e0c285", red: "#ff6347",
    syntax: { comment: "#5c6370", keyword: "#c678dd", string: "#98c379", number: "#d19a66", title: "#61afef", type: "#e5c07b", attr: "#e06c75" } },
  source: { file: "Atomize-color-theme.json", derived: [] },
};
const SIZES = [[1400, 900], [900, 600]];
const ARGS = ["--disable-renderer-backgrounding", "--disable-background-timer-throttling", "--disable-backgrounding-occluded-windows"];
const ENV = { REALM_FAKE_STANDS_IN: "claude,codex", REALM_NO_LAYA_AUTO_INSTALL: "1" };

const moving = (page) => page.send("Emulation.setEmulatedMedia", { features: [{ name: "prefers-reduced-motion", value: "no-preference" }] });
const size = (page, width, height) => page.send("Emulation.setDeviceMetricsOverride", { width, height, deviceScaleFactor: 2, mobile: false });

async function open(name, h) {
  const app = await launchLiveApp({ name, env: { ...ENV, ...env(h) }, args: ARGS, keep: true, timeoutMs: 60_000 });
  const { page } = app;
  await page.send("Emulation.setFocusEmulationEnabled", { enabled: true });
  await moving(page);
  await size(page, 1400, 900);
  const api = rpc(app.ports.server, await until(() => daemonToken(app.home), 30_000, "daemon token"));
  await api.ready;
  fs.mkdirSync(path.join(app.home, "themes"), { recursive: true });
  fs.writeFileSync(path.join(app.home, "themes", "atomize-color-theme.json"), js(ATOMIZE));
  await api.call("settings.set", { key: "ui.themeName.light", value: "one" });
  await api.call("settings.set", { key: "ui.themeName.dark", value: "atomize-color-theme" });
  return { app, page, api, h, ev: (expr) => page.eval(expr) };
}
async function close(s) {
  s.api.close();
  await s.app.stop().catch(() => {});
  fs.rmSync(s.app.scratch, { recursive: true, force: true });
  fs.rmSync(s.h.root, { recursive: true, force: true });
}

const step = (ev) => ev(`document.querySelector('.onboarding')?.dataset.step ?? null`);
const reach = (ev, id) => until(async () => (await step(ev)) === id, 20_000, `step ${id}`);
const cards = (ev) => ev(`[...document.querySelectorAll('.import-found .import-card')].map((c) => ({
  name: c.querySelector('strong').textContent, words: c.querySelector('small').textContent, ticked: c.querySelector('input').checked }))`);
const importRow = (ev) => ev(`document.querySelectorAll('.onboarding-progress li')[1]?.textContent.trim() ?? null`);
const button = (label) => `[...document.querySelectorAll('.onboarding button')].find((b) => b.textContent.trim().startsWith(${js(label)}))`;

async function click(page, find, what) {
  const box = await until(() => page.eval(`(() => { const el = ${find}; if (!el) return null;
    el.scrollIntoView({ block: "nearest" }); const r = el.getBoundingClientRect();
    return r.width ? { x: r.left + r.width / 2, y: r.top + r.height / 2 } : null; })()`), 15_000, what);
  for (const type of ["mouseMoved", "mousePressed", "mouseReleased"]) {
    await page.send("Input.dispatchMouseEvent", { type, x: box.x, y: box.y, button: "left", clickCount: 1 });
  }
}

/** One state in both faces and both sizes, for the contact sheets. At 900x600 the buttons must still
 *  be in the window. */
async function picture(s, name) {
  for (const mode of ["light", "dark"]) {
    await s.api.call("settings.set", { key: "ui.theme", value: mode });
    await until(() => s.ev(`document.documentElement.dataset.mode === ${js(mode)}`), 10_000, mode);
    for (const [w, h] of SIZES) {
      await size(s.page, w, h);
      await sleep(500);
      if (w === 900) {
        const inside = await s.ev(`[...document.querySelectorAll('.ob-controls button')].every((b) => { const r = b.getBoundingClientRect(); return r.bottom <= innerHeight && r.right <= innerWidth; })`);
        if (!inside) row(`${name}: the buttons stay in a 900x600 window (${mode})`, false, false);
      }
      await s.app.screenshot(path.join(OUT, "import", `${name}-${mode === "light" ? "one" : "atomize"}-${w}x${h}.png`));
    }
  }
  await size(s.page, 1400, 900);
}

/** The import read this run's fake home and nothing else. */
async function provesRoots(s) {
  const scan = await s.api.call("import.scan", {});
  const roots = scan.sources.map((r) => r.root);
  row("The import reads this run's own folders", roots.length === 3 && roots.every((r) => r.startsWith(s.h.HOME)), roots);
  return scan;
}
const engines = (s) => {
  const db = new DatabaseSync(path.join(s.app.home, "realm.db"), { readOnly: true });
  try { return Object.fromEntries(db.prepare("SELECT agent_kind AS kind, COUNT(*) AS n FROM sessions GROUP BY agent_kind").all().map((r) => [r.kind, r.n])); }
  finally { db.close(); }
};

/* ── 1. Three sources, Codex unticked ─────────────────────────────────────────────────────────── */
{
  const h = fakeHome("three");
  // Enough Claude Code history that the look and the import take a moment, as a real one does.
  for (let i = 0; i < 2500; i++) claudeSession(h, `Fix the build, take ${i}`);
  // And some long ones, so the look and the import last long enough to be seen.
  for (let i = 0; i < 100; i++) claudeSession(h, `Port the scheduler, part ${i}`, "Ported.", 4000);
  codexSession(h, "Read the notes", { resumed: true });
  for (let i = 0; i < 12; i++) cursorSession(h, `Tidy the styles, pass ${i}`);
  const disk = onDisk(h);
  const s = await open("setup-import-three", h);
  try {
    await waitForSetup(s.page, "welcome");
    const pressed = Date.now();
    await click(s.page, button("Continue"), "Continue");
    await reach(s.ev, "import");
    const waited = Date.now() - pressed;
    const looking = await s.ev(`document.querySelector('.import-found[aria-busy="true"]')?.textContent ?? null`);
    // Catching the look on screen proves Continue did not wait for it. A machine that finishes the
    // look before the step opens is judged by the wait alone, loosely, as shared runners are slow.
    row("Continue is not held up by the look, and until it ends the card says so",
      looking === "Looking for past sessions" || (looking === null && waited < 6000), { waited, looking });
    if (looking) await picture(s, "1-looking");
    await until(() => s.ev(`!!document.querySelector('fieldset.import-found')`), 120_000, "what was found");
    await provesRoots(s);
    const found = await cards(s.ev);
    const words = (n) => `${n.toLocaleString("en-US")} past ${n === 1 ? "session" : "sessions"}`;
    row("Each card counts what is on disk, in plain words, every one ticked", js(found) === js([
      { name: "Claude Code", words: words(disk.claude), ticked: true },
      { name: "Codex", words: words(disk.codex), ticked: true },
      { name: "Cursor", words: words(disk.cursor), ticked: true },
    ]), { found, disk });
    const digits = await s.ev(`getComputedStyle(document.querySelector('.import-card small')).fontVariantNumeric`);
    row("The counts are tabular", /tabular-nums/.test(digits), digits);
    const group = await s.ev(`(() => { const g = document.querySelector('fieldset.import-found'); return { label: g.getAttribute('aria-label'), boxes: g.querySelectorAll('input[type=checkbox]').length }; })()`);
    row("Real checkboxes in a labelled group", group.label === "Past sessions to bring" && group.boxes === 3, group);
    await picture(s, "2-three-found");

    await click(s.page, `[...document.querySelectorAll('.import-card')].find((c) => c.textContent.startsWith('Codex'))`, "Codex card");
    const ticks = (await cards(s.ev)).map((c) => c.ticked);
    row("A click anywhere on a card unticks it", js(ticks) === js([true, false, true]), ticks);
    await picture(s, "3-one-unticked");

    await click(s.page, button("Continue"), "Continue");
    await reach(s.ev, "agent");
    const focus = await s.ev(`document.activeElement?.id ?? document.activeElement?.tagName`);
    const under = await until(async () => { const t = await importRow(s.ev); return t?.startsWith("Bringing over") ? t : null; }, 20_000, "under way");
    row("After Continue the row says what is coming over, and setup goes on", under.startsWith("Bringing over") && focus === "onboarding-title", { under, focus });
    await picture(s, "4-under-way");
    await click(s.page, button("Back"), "Back");
    await reach(s.ev, "import");
    const held = await s.ev(`({ disabled: document.querySelector('fieldset.import-found').disabled, words: [...document.querySelectorAll('.import-card small')].map((e) => e.textContent) })`);
    row("Once started the cards show it under way and can't be changed", held.disabled && held.words[0] !== words(disk.claude), held);
    await picture(s, "4-under-way-cards");
    await click(s.page, button("Continue"), "Continue");
    await reach(s.ev, "agent");

    const done = await until(async () => { const t = await importRow(s.ev); return t?.endsWith("brought over") ? t : null; }, 240_000, "the tick");
    const brought = (disk.claude + disk.cursor).toLocaleString("en-US");
    row("The row ticks when it is done", done === `${brought} sessions brought over`, done);
    row("The database holds only the ticked sources' sessions", js(engines(s)) === js({ "acp:cursor": disk.cursor, claude: disk.claude }), engines(s));
    await picture(s, "5-done");

    for (const id of ["agent", "space", "appearance"]) {
      await reach(s.ev, id);
      await click(s.page, button("Continue"), "Continue");
    }
    await until(() => s.ev(`!!document.querySelector('[data-onboarding-ready] textarea')`), 30_000, "first session");
    await sleep(1000);
    const beside = await s.ev(`[...document.querySelectorAll('.onboarding-progress li')].map((li) => li.textContent.trim())`);
    row("The first session's screen says it too", beside.includes(`${brought} sessions brought over`), beside);
    await picture(s, "6-first-session");
  } finally { await close(s); }
}

/* ── 2. One source ────────────────────────────────────────────────────────────────────────────── */
{
  const h = fakeHome("one");
  for (let i = 0; i < 3; i++) claudeSession(h, `Plan the launch, part ${i}`);
  const s = await open("setup-import-one", h);
  try {
    await waitForSetup(s.page, "welcome");
    await until(() => s.ev(`document.querySelectorAll('.onboarding-progress li').length === 6`), 30_000, "the look");
    await click(s.page, button("Continue"), "Continue");
    await reach(s.ev, "import");
    await until(() => s.ev(`!!document.querySelector('fieldset.import-found')`), 30_000, "what was found");
    await provesRoots(s);
    const found = await cards(s.ev);
    row("One source found is one card", js(found) === js([{ name: "Claude Code", words: "3 past sessions", ticked: true }]), found);
    await picture(s, "7-one-source");
  } finally { await close(s); }
}

/* ── 3. A session the database refuses ────────────────────────────────────────────────────────── */
{
  const h = fakeHome("failed");
  claudeSession(h, "Write the notes", "Kept.");
  claudeSession(h, "Write the summary", "Refused by the live check.");
  const s = await open("setup-import-failed", h);
  try {
    await waitForSetup(s.page, "welcome");
    await until(() => s.ev(`document.querySelectorAll('.onboarding-progress li').length === 6`), 30_000, "the look");
    await provesRoots(s);
    // A scratch database, so the trigger is the check's own: one transcript's reply cannot be written.
    const db = new DatabaseSync(path.join(s.app.home, "realm.db"));
    db.exec(`CREATE TRIGGER live_check_refuse BEFORE INSERT ON session_events
      WHEN NEW.payload_json LIKE '%Refused by the live check%' BEGIN SELECT RAISE(ABORT, 'refused'); END`);
    db.close();
    await click(s.page, button("Continue"), "Continue");
    await reach(s.ev, "import");
    await until(() => s.ev(`!!document.querySelector('fieldset.import-found')`), 30_000, "what was found");
    await click(s.page, button("Continue"), "Continue");
    await reach(s.ev, "agent");
    const said = await until(async () => { const t = await importRow(s.ev); return t === FAILED ? t : null; }, 60_000, "the failure").catch(() => importRow(s.ev));
    row("A failed import's row says so in plain words", said === FAILED, said);
    const raw = await s.ev(`/refused|ABORT|Error|realm\\.db|\\.jsonl/.test(document.body.innerText)`);
    row("No error text, path or log on screen", !raw, raw);
    await picture(s, "8-failed");
  } finally { await close(s); }
}

/* ── 4. Start fresh ───────────────────────────────────────────────────────────────────────────── */
{
  const h = fakeHome("fresh");
  claudeSession(h, "Sketch the landing page");
  codexSession(h, "Check the logs");
  const s = await open("setup-import-fresh", h);
  try {
    await waitForSetup(s.page, "welcome");
    await until(() => s.ev(`document.querySelectorAll('.onboarding-progress li').length === 6`), 30_000, "the look");
    await click(s.page, button("Continue"), "Continue");
    await reach(s.ev, "import");
    await until(() => s.ev(`!!document.querySelector('fieldset.import-found')`), 30_000, "what was found");
    await provesRoots(s);
    await click(s.page, button("Start fresh"), "Start fresh");
    await reach(s.ev, "agent");
    await sleep(3000);
    const job = await s.api.call("import.sessions.status", {});
    row("Start fresh brings none", !job && js(engines(s)) === "{}", { job, sessions: engines(s) });
  } finally { await close(s); }
}

const failed = rows.filter((r) => !r.pass).length;
console.log(`${rows.length - failed} PASS, ${failed} FAIL`);
