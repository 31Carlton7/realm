/**
 * Live check and captures for sorting sessions already in "Imported" (#1110).
 *
 *   pnpm build && node apps/desktop/scripts/import-refile-live.mjs
 *
 * Seeds `REALM_HOME=~/realm-dev-import` (wiped first) as an earlier import left a real one: the fixture
 * of `lib/import-fixture.mjs` imported with every session sent to the catch-all, then, with the app
 * stopped, made to look like an import from before this change. No transcript opens with an `init`
 * event, an archive sits on the catch-all's own folder, so where it ran is only in its transcript on
 * disk, and the catch-all has been renamed "Imported/Misc". Then, on a second launch, in light and dark:
 *
 *   1. Before: the catch-all holds all 20 sessions.
 *   2. Settings › Import › Sort sessions in Imported groups them: the existing space, Infragrid as a new
 *      space, the one-off folders kept, and finds where each ran from its checkout or its transcript.
 *
 * and once, after pressing Move:
 *
 *   3. Infragrid is a space working in its folder, with its 10 sessions; the existing space got its 3;
 *      the other 7 stayed in Imported.
 *   4. Every session kept its id and every one of its events.
 *   5. An archive whose folder is gone has a checkout at its project's nearest surviving folder.
 *
 * Captures go beside results.json in LIVE_OUT_DIR.
 */
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { launchLiveApp, sleep, until } from "./lib/live-app.mjs";
import { daemonToken, stopDaemons, tokenProtocols } from "./lib/daemon-token.mjs";
import { setupLiveSpace } from "./lib/onboarding.mjs";
import { writeImportFixture } from "./lib/import-fixture.mjs";

const OUT = process.env.LIVE_OUT_DIR ?? process.env.LIVE_OUT ?? path.join(os.tmpdir(), "realm-import-refile-live");
const REALM_HOME = path.join(os.homedir(), "realm-dev-import");
fs.rmSync(OUT, { recursive: true, force: true });
fs.mkdirSync(OUT, { recursive: true });

const rows = [];
const row = (name, pass, observed) => {
  rows.push({ name, pass, observed });
  if (!pass) process.exitCode = 1;
  console.log(`${pass ? "PASS" : "FAIL"} ${name} ${JSON.stringify(observed)}`);
  fs.writeFileSync(path.join(OUT, "results.json"), JSON.stringify(rows, null, 2));
};

fs.rmSync(REALM_HOME, { recursive: true, force: true });
const { HOME, CLAUDE, CODEX, INFRAGRID, COMPASS } = writeImportFixture();
/** The catch-all as a person renames it: sorting must not depend on its name. */
const CATCH_ALL = "Imported/Misc";
const env = { REALM_HOME, HOME, CLAUDE_CONFIG_DIR: CLAUDE, CODEX_HOME: CODEX };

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

const W = 1440, H = 1000;
const launch = () => launchLiveApp({
  name: "import-refile", inspect: true, timeoutMs: 60_000, env,
  args: ["--disable-renderer-backgrounding", "--disable-background-timer-throttling", "--disable-backgrounding-occluded-windows"],
});
const STORE = `(() => { const el = document.querySelector('.app'); const k = Object.keys(el).find((x) => x.startsWith('__reactFiber$'));
  for (let f = el[k]; f; f = f.return) { const v = f.memoizedProps?.value; if (v && typeof v.getState === 'function') return v; } return null; })()`;

/* ── First launch: an import that sends everything to the catch-all ───────────────────────── */

{
  const app = await launch();
  let api = null;
  try {
    await setupLiveSpace(app.page, "InfoSavvy");
    api = rpc(app.ports.server, await daemonToken(REALM_HOME));
    await api.ready;
    const [profile] = await api.call("profiles.list", {});
    const compass = await api.call("spaces.create", { profileId: profile.id, name: "InfoSavvy_Compass_Fullstack" });
    await api.call("projects.open", { path: COMPASS, spaceId: compass.id });
    const scan = await api.call("import.scan", {});
    const keep = scan.sessions.filter((s) => !s.scratch && !s.fromRealm && !s.imported && !s.duplicate);
    const r = await api.call("import.apply", { sessions: keep.map((s) => ({ key: s.key, spaceId: null, profileId: profile.id })) });
    row("seed: 20 sessions imported into the catch-all", r.sessions.filter((s) => s.state === "imported").length === 20, r.sessions.length);
  } finally {
    api?.close();
    await app.stop();
    await stopDaemons(REALM_HOME);
  }
}

/* ── With the app stopped: make it an import from before `init` was recorded ──────────────── */

{
  const db = new DatabaseSync(path.join(REALM_HOME, "realm.db"));
  const space = db.prepare("SELECT id, folder_path FROM spaces WHERE name = 'Imported'").get();
  let primary = db.prepare("SELECT id FROM environments WHERE space_id = ? AND kind = 'primary'").get(space.id)?.id;
  if (!primary) {
    primary = crypto.randomUUID().replace(/-/g, "").slice(0, 26).toUpperCase();
    db.prepare("INSERT INTO environments (id, space_id, path, branch, kind, port_block_start, created_at, updated_at) VALUES (?, ?, ?, NULL, 'primary', NULL, ?, ?)")
      .run(primary, space.id, space.folder_path, Date.now(), Date.now());
  }
  const inits = db.prepare("DELETE FROM session_events WHERE type = 'init' AND session_id IN (SELECT id FROM sessions WHERE space_id = ?)").run(space.id).changes;
  // An archive, which has no provider id, was put on the catch-all's own checkout.
  const archives = db.prepare("UPDATE sessions SET environment_id = ? WHERE space_id = ? AND provider_session_id IS NULL").run(primary, space.id).changes;
  db.prepare("UPDATE spaces SET name = ? WHERE id = ?").run(CATCH_ALL, space.id);
  db.close();
  row("seed: an import from before init, archives on the catch-all's folder", inits === 20 && archives === 5, { inits, archives });
}

/* ── Second launch: sort them ──────────────────────────────────────────────────────────────── */

const app = await launch();
const { page, main } = app;
const ev = (expr) => page.eval(expr);
const stub = () => ev(`(() => { const w = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
  for (let n; (n = w.nextNode());) n.nodeValue = n.nodeValue.replace(/\\/Users\\/[^/\\s]+\\/\\.realm-live-import\\/home/g, "/Users/ada").replace(/\\/Users\\/[^/\\s]+/g, "/Users/ada");
  return true; })()`);
async function shot(file) {
  await ev(`(() => { const r = document.documentElement; r.style.background = r.dataset.mode === "light" ? "#e9e9ec" : "#17181b"; return true; })()`);
  await stub();
  await app.screenshot(path.join(OUT, file));
  await ev(`(() => { document.documentElement.style.background = ""; return true; })()`);
  console.log(`SHOT ${file}`);
}
const refileGroups = () => ev(`(() => { const h = [...document.querySelectorAll(".sm-import .sp-sec")].find((e) => e.textContent.startsWith(${JSON.stringify(`In ${CATCH_ALL}`)}));
  const out = []; for (let n = h?.nextElementSibling; n && n.matches(".sm-group"); n = n.nextElementSibling) out.push({
    name: n.querySelector(".sm-group-name")?.textContent, count: n.querySelector(".sm-count")?.textContent,
    choice: n.querySelector("select.sm-target")?.selectedOptions[0]?.textContent }); return out; })()`);

let api = null;
try {
  await page.send("Emulation.setFocusEmulationEnabled", { enabled: true });
  await main.eval(`require("electron").BrowserWindow.getAllWindows()[0].setSize(${W}, ${H})`);
  await page.send("Emulation.setDeviceMetricsOverride", { width: W, height: H, deviceScaleFactor: 1, mobile: false });
  await until(() => ev(`!!${STORE}?.getState().spaces.length`), 30_000, "the spaces");
  await sleep(1500);
  await ev(`(() => { document.querySelector(".wn-button[data-action=close]")?.click(); return true; })()`);
  api = rpc(app.ports.server, await daemonToken(REALM_HOME));
  await api.ready;

  const before = await api.call("spaces.list", {});
  const imported = before.find((s) => s.name === CATCH_ALL);
  const beforeSessions = await api.call("sessions.list", { spaceId: imported.id });
  const eventCounts = new Map();
  for (const s of beforeSessions) eventCounts.set(s.id, (await api.call("sessions.events", { id: s.id, afterSeq: 0, limit: 5000 })).length);
  row("before: the catch-all holds all 20", beforeSessions.length === 20, beforeSessions.length);

  const scan = await api.call("import.refile.scan", { spaceId: imported.id });
  const found = scan.sessions.reduce((m, s) => ({ ...m, [s.found ?? "none"]: (m[s.found ?? "none"] ?? 0) + 1 }), {});
  row("where each ran is found from its checkout (15) or, for the 5 archives, its transcript", found.checkout === 15 && found.transcript === 5, found);

  for (const mode of ["light", "dark"]) {
    await api.call("settings.set", { key: "ui.theme", value: mode });
    await until(() => ev(`document.documentElement.dataset.mode === ${JSON.stringify(mode)}`), 10_000, `${mode} mode`);
    await ev(`(() => { ${STORE}.getState().openSpacePage(${JSON.stringify(imported.id)}, "sessions"); return true; })()`);
    await sleep(900);
    await shot(`${mode}-before-imported-sessions.png`);

    await ev(`(() => { ${STORE}.getState().openSettingsPage("import"); return true; })()`);
    await until(() => ev(`[...document.querySelectorAll(".sm-import button")].some((b) => b.textContent === "Sort sessions in Imported")`), 30_000, "the Sort button");
    await ev(`[...document.querySelectorAll(".sm-import button")].find((b) => b.textContent === "Sort sessions in Imported").click()`);
    await until(async () => (await refileGroups()).length > 0, 30_000, "the sorted groups");
    await sleep(500);
    const groups = await refileGroups();
    const g = (name) => groups.find((x) => x.name === name);
    row(`${mode}: the existing space gets its worktree sessions`, g("InfoSavvy_Compass_Fullstack")?.count === "3 sessions" && g("InfoSavvy_Compass_Fullstack")?.choice === "InfoSavvy_Compass_Fullstack", g("InfoSavvy_Compass_Fullstack"));
    row(`${mode}: Infragrid gathers its 10 and defaults to a new space`, g("Infragrid")?.count === "10 sessions" && g("Infragrid")?.choice === "New space “Infragrid”", g("Infragrid"));
    row(`${mode}: one-off folders and the catch-all stay in ${CATCH_ALL}`, groups.filter((x) => !["Infragrid", "InfoSavvy_Compass_Fullstack"].includes(x.name)).every((x) => x.choice === `Keep in ${CATCH_ALL}`),
      groups.map((x) => [x.name, x.count, x.choice]));
    const label = await ev(`[...document.querySelectorAll(".sm-import .btn.primary")].map((b) => b.textContent).find((t) => t.startsWith("Move")) ?? null`);
    row(`${mode}: the button moves the 13 that leave`, label === "Move 13 sessions", label);
    await ev(`(() => { const h = [...document.querySelectorAll(".sm-import .sp-sec")].find((e) => e.textContent.startsWith("Sort sessions")); h.scrollIntoView({ block: "start" }); return true; })()`);
    await sleep(300);
    await shot(`${mode}-sort-preview.png`);
    await ev(`(() => { const d = [...document.querySelectorAll(".sm-group")].find((g) => g.querySelector(".sm-group-name")?.textContent === "Infragrid"); d.open = true; d.scrollIntoView({ block: "start" }); return true; })()`);
    await sleep(300);
    await shot(`${mode}-sort-preview-infragrid.png`);
    await ev(`(() => { ${STORE}.getState().closePageOverlay(); return true; })()`);
    await sleep(300);
  }

  // Move, through the panel's button.
  await ev(`(() => { ${STORE}.getState().openSettingsPage("import"); return true; })()`);
  await until(() => ev(`[...document.querySelectorAll(".sm-import button")].some((b) => b.textContent === "Sort sessions in Imported")`), 30_000, "the Sort button");
  await ev(`[...document.querySelectorAll(".sm-import button")].find((b) => b.textContent === "Sort sessions in Imported").click()`);
  await until(() => ev(`[...document.querySelectorAll(".sm-import .btn.primary")].some((b) => b.textContent === "Move 13 sessions")`), 30_000, "the Move button");
  await ev(`[...document.querySelectorAll(".sm-import .btn.primary")].find((b) => b.textContent === "Move 13 sessions").click()`);
  await until(() => ev(`[...document.querySelectorAll(".sm-result li")].some((l) => /moved/.test(l.textContent))`), 60_000, "the move result");
  const result = await ev(`[...document.querySelectorAll(".sm-result")].map((r) => r.textContent).join(" | ")`);
  row("the panel reports 13 moved and the new space", /13 sessions moved/.test(result) && /Created the space Infragrid/.test(result), result);
  await ev(`(() => { const h = [...document.querySelectorAll(".sm-import .sp-sec")].find((e) => e.textContent.startsWith("Sort sessions")); h.scrollIntoView({ block: "start" }); return true; })()`);
  await sleep(300);
  await shot(`dark-sort-result.png`);

  const spaces = await api.call("spaces.list", {});
  const byName = Object.fromEntries(spaces.map((s) => [s.name, s]));
  const listed = async (name) => byName[name] ? api.call("sessions.list", { spaceId: byName[name].id }) : [];
  const infragrid = await listed("Infragrid"), compass = await listed("InfoSavvy_Compass_Fullstack"), still = await listed(CATCH_ALL);
  const projects = byName.Infragrid ? await api.call("projects.list", { spaceId: byName.Infragrid.id }) : [];
  row("Infragrid is a space working in its folder", projects.some((p) => p.rootPath === INFRAGRID), projects.map((p) => p.rootPath.replace(HOME, "~")));
  row(`Infragrid holds its 10, the existing space its 3, ${CATCH_ALL} the other 7`, infragrid.length === 10 && compass.length === 3 && still.length === 7,
    { infragrid: infragrid.length, compass: compass.length, imported: still.length });
  const after = [...infragrid, ...compass, ...still];
  row("every session kept its id", after.length === 20 && after.every((s) => eventCounts.has(s.id)), after.length);
  const lost = [];
  for (const s of after) { const n = (await api.call("sessions.events", { id: s.id, afterSeq: 0, limit: 5000 })).length; if (n !== eventCounts.get(s.id)) lost.push([s.title, eventCounts.get(s.id), n]); }
  row("every session kept every event", lost.length === 0, lost);
  const items = byName.Infragrid ? await api.call("items.list", { spaceId: byName.Infragrid.id }) : [];
  row("their sidebar items moved with them", items.filter((i) => i.kind === "session").length === 10, items.filter((i) => i.kind === "session").length);
  const archive = infragrid.find((s) => /scheduler PR/.test(s.title));
  row("an archive from a deleted worktree sits at its repo, not the catch-all's folder", archive?.cwd === INFRAGRID, archive?.cwd?.replace(HOME, "~"));
  const resumable = compass.find((s) => /login page/.test(s.title));
  row("a session whose folder is there keeps it", resumable?.cwd === COMPASS, resumable?.cwd?.replace(HOME, "~"));

  for (const mode of ["light", "dark"]) {
    await api.call("settings.set", { key: "ui.theme", value: mode });
    await until(() => ev(`document.documentElement.dataset.mode === ${JSON.stringify(mode)}`), 10_000, `${mode} mode`);
    for (const name of ["Infragrid", CATCH_ALL]) {
      const id = JSON.stringify(byName[name].id);
      await ev(`${STORE}.getState().selectSpace(${id})`);
      await ev(`(() => { ${STORE}.getState().openSpacePage(${id}, "sessions"); return true; })()`);
      await sleep(900);
      await shot(`${mode}-after-${name === CATCH_ALL ? "imported" : "infragrid"}-sessions.png`);
    }
    const id = JSON.stringify(byName.Infragrid.id);
    await ev(`(async () => { const s = ${STORE}.getState(); const item = s.items.find((i) => i.spaceId === ${id} && i.kind === "session" && /scheduler PR/.test(i.title));
      await s.openItem(item.id); s.closePageOverlay(); return true; })()`);
    await sleep(1200);
    await shot(`${mode}-after-infragrid-sidebar.png`);
  }
} catch (err) {
  row("the check ran to the end", false, String(err?.stack ?? err));
  await app.screenshot(path.join(OUT, "failure.png")).catch(() => {});
} finally {
  api?.close();
  await app.stop();
  await stopDaemons(REALM_HOME);
  console.log(`OUT ${OUT}`);
}
