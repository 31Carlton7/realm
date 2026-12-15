/**
 * Live check and captures for filing imported sessions by project (#1110).
 *
 *   pnpm build && node apps/desktop/scripts/import-groups-live.mjs
 *
 * Writes synthetic Claude and Codex transcripts in their real on-disk formats, with the path shapes
 * that went wrong on a real machine: a repo's sessions in its root, in a live and a deleted
 * `.claude/worktrees/*`, in a deleted subfolder and in repos nested inside it; a repo that already
 * has a space; one-off plain folders; the home folder; a folder of repos; and a scratch folder.
 *
 * The fixture is a fake home under `~/.realm-live-import` (HOME, CLAUDE_CONFIG_DIR and CODEX_HOME
 * point into it), not the temp folder: anything under the temp folder is scratch to the importer.
 * The app runs on `REALM_HOME=~/realm-dev-import`, wiped first. Then, in light and dark:
 *
 *   1. Settings › Import groups the sessions: the existing space, the projects, the catch-all.
 *   2. Infragrid (a repo with several sessions) defaults to a new space; the one-off folders don't.
 *   3. The nested repos are named on Infragrid's card.
 *
 * and once, after pressing Import:
 *
 *   4. The space "Infragrid" exists, working in its folder, holding every Infragrid session.
 *   5. The worktree sessions reached the existing InfoSavvy_Compass_Fullstack space.
 *   6. An archive whose folder is gone is placed at its project's nearest surviving folder, and its
 *      transcript opens with an `init` event carrying the original path.
 *   7. The rest are in Imported.
 *
 * Captures of the preview, each space's Sessions page and its sidebar for each mode go beside results.json in LIVE_OUT_DIR.
 */
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { launchLiveApp, sleep, until } from "./lib/live-app.mjs";
import { daemonToken, stopDaemons, tokenProtocols } from "./lib/daemon-token.mjs";
import { setupLiveSpace } from "./lib/onboarding.mjs";

const OUT = process.env.LIVE_OUT_DIR ?? process.env.LIVE_OUT ?? path.join(os.tmpdir(), "realm-import-groups-live");
const FIXTURE = path.join(os.homedir(), ".realm-live-import");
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

/* ── The fixture ─────────────────────────────────────────────────────────────────────────── */

fs.rmSync(FIXTURE, { recursive: true, force: true });
fs.rmSync(REALM_HOME, { recursive: true, force: true });
const HOME = path.join(FIXTURE, "home");
const at = (...p) => path.join(HOME, ...p);
const mkdir = (p) => fs.mkdirSync(p, { recursive: true });
const repo = (p) => { mkdir(path.join(p, ".git")); return p; };

const INFRAGRID = repo(at("Documents", "Infragrid"));
repo(path.join(INFRAGRID, "code-data", "unified_synth_pipeline"));
repo(path.join(INFRAGRID, "infragrid-product"));
// A live linked worktree: its `.git` file points into the main repo's `.git/worktrees`.
const LIVE_WT = path.join(INFRAGRID, ".claude", "worktrees", "eval-harness");
mkdir(LIVE_WT);
mkdir(path.join(INFRAGRID, ".git", "worktrees", "eval-harness"));
fs.writeFileSync(path.join(LIVE_WT, ".git"), `gitdir: ${path.join(INFRAGRID, ".git", "worktrees", "eval-harness")}\n`);
fs.writeFileSync(path.join(INFRAGRID, ".git", "worktrees", "eval-harness", "commondir"), "../..\n");
const COMPASS = repo(at("Documents", "GitHub", "InfoSavvy_Compass_Fullstack"));
const ROBINHOOD = repo(at("Documents", "GitHub", "Robinhood Agentic Trading"));
mkdir(at("Documents", "Browserbase"));
mkdir(at("Documents", "Notion take-home"));
mkdir(at("Documents", "Codex", "2026-11-02"));

const CLAUDE = at(".claude"), CODEX = at(".codex");
let n = 0;
const day = (d) => `2026-11-${String(d).padStart(2, "0")}`;
/** A Claude Code transcript: `<claude>/projects/<encoded cwd>/<id>.jsonl`. */
function claude(cwd, title, prompt, d) {
  const id = `00000000-0000-4000-8000-${String(++n).padStart(12, "0")}`;
  const base = { sessionId: id, cwd, isSidechain: false };
  const lines = [
    { type: "ai-title", aiTitle: title, sessionId: id },
    { ...base, type: "user", timestamp: `${day(d)}T10:00:00.000Z`, message: { role: "user", content: [{ type: "text", text: prompt }] } },
    { ...base, type: "assistant", timestamp: `${day(d)}T10:00:05.000Z`, message: { id: `m${n}`, model: "claude-opus-5", content: [{ type: "text", text: "On it." }] } },
    { ...base, type: "user", timestamp: `${day(d)}T10:01:00.000Z`, message: { role: "user", content: [{ type: "text", text: "Thanks, ship it." }] } },
    { ...base, type: "assistant", timestamp: `${day(d)}T10:01:09.000Z`, message: { id: `m${n}b`, model: "claude-opus-5", content: [{ type: "text", text: "Done." }] } },
  ];
  const dir = path.join(CLAUDE, "projects", cwd.replace(/[^a-zA-Z0-9]/g, "-"));
  mkdir(dir);
  fs.writeFileSync(path.join(dir, `${id}.jsonl`), lines.map((l) => JSON.stringify(l)).join("\n") + "\n");
}
/** A Codex rollout: `<codex>/sessions/YYYY/MM/DD/rollout-<ts>-<id>.jsonl`. */
function codex(cwd, prompt, d) {
  const id = `019a0000-0000-7000-8000-${String(++n).padStart(12, "0")}`;
  const ts = `${day(d)}T12:00:00.000Z`;
  const lines = [
    { timestamp: ts, type: "session_meta", payload: { id, cwd, originator: "codex_cli_rs", timestamp: ts } },
    { timestamp: ts, type: "turn_context", payload: { cwd, model: "gpt-5.5-codex" } },
    { timestamp: ts, type: "event_msg", payload: { type: "user_message", message: prompt } },
    { timestamp: `${day(d)}T12:00:08.000Z`, type: "event_msg", payload: { type: "agent_message", message: "Here is what I found." } },
  ];
  const dir = path.join(CODEX, "sessions", "2026", "11", String(d).padStart(2, "0"));
  mkdir(dir);
  fs.writeFileSync(path.join(dir, `rollout-${day(d)}T12-00-00-${id}.jsonl`), lines.map((l) => JSON.stringify(l)).join("\n") + "\n");
}

claude(INFRAGRID, "Plan the Q1 data pipeline", "Plan the Q1 data pipeline", 2);
claude(INFRAGRID, "Fix the flaky ingest test", "Fix the flaky ingest test", 3);
claude(INFRAGRID, "Write the onboarding doc", "Write the onboarding doc", 4);
claude(LIVE_WT, "Build the eval harness", "Build the eval harness", 5);
claude(path.join(INFRAGRID, ".claude", "worktrees", "old-branch"), "Refactor the scheduler", "Refactor the scheduler", 6);
claude(path.join(INFRAGRID, ".claude", "worktrees", "old-branch"), "Review the scheduler PR", "Review the scheduler PR", 7);
codex(path.join(INFRAGRID, "research", "run-4"), "Summarise run 4's loss curves", 8);
codex(path.join(INFRAGRID, "code-data", "unified_synth_pipeline"), "Speed up the synth pipeline", 9);
codex(path.join(INFRAGRID, "code-data", "unified_synth_pipeline"), "Add a dedupe step to the synth pipeline", 10);
claude(path.join(INFRAGRID, "infragrid-product"), "Sketch the product landing page", "Sketch the product landing page", 11);
claude(COMPASS, "Add a login page", "Add a login page", 12);
claude(path.join(COMPASS, ".claude", "worktrees", "fix-auth"), "Fix the auth redirect", "Fix the auth redirect", 13);
claude(path.join(COMPASS, ".claude", "worktrees", "fix-auth"), "Test the auth redirect", "Test the auth redirect", 14);
claude(ROBINHOOD, "Backtest the momentum agent", "Backtest the momentum agent", 15);
claude(at("Documents", "Browserbase"), "Try the Browserbase SDK", "Try the Browserbase SDK", 16);
codex(at("Documents", "Browserbase"), "Scrape a page with Browserbase", 17);
claude(at("Documents", "Notion take-home"), "Notion take-home exercise", "Notion take-home exercise", 18);
codex(at("Documents", "Codex", "2026-11-02"), "Quick question about regex", 19);
claude(HOME, "What's taking up disk space?", "What's taking up disk space?", 20);
claude(at("Documents", "GitHub"), "Which of these repos are stale?", "Which of these repos are stale?", 21);
claude("/private/tmp/claude-501/scratch-a1", "Scratch experiment", "Scratch experiment", 22);

/* ── The app ─────────────────────────────────────────────────────────────────────────────── */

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
const app = await launchLiveApp({
  name: "import-groups", inspect: true, timeoutMs: 60_000,
  env: { REALM_HOME, HOME, CLAUDE_CONFIG_DIR: CLAUDE, CODEX_HOME: CODEX },
  args: ["--disable-renderer-backgrounding", "--disable-background-timer-throttling", "--disable-backgrounding-occluded-windows"],
});
const { page, main } = app;
const ev = (expr) => page.eval(expr);

const STORE = `(() => { const el = document.querySelector('.app'); const k = Object.keys(el).find((x) => x.startsWith('__reactFiber$'));
  for (let f = el[k]; f; f = f.return) { const v = f.memoizedProps?.value; if (v && typeof v.getState === 'function') return v; } return null; })()`;

/** Stills are posted: a real home folder's owner reads as the stub's. */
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

const groupsSeen = () => ev(`[...document.querySelectorAll(".sm-group")].map((g) => ({
  name: g.querySelector(".sm-group-name")?.textContent, count: g.querySelector(".sm-count")?.textContent,
  choice: g.querySelector("select.sm-target")?.selectedOptions[0]?.textContent, nested: g.querySelector(".sm-nested")?.textContent ?? null }))`);

let api = null;
try {
  await page.send("Emulation.setFocusEmulationEnabled", { enabled: true });
  await main.eval(`require("electron").BrowserWindow.getAllWindows()[0].setSize(${W}, ${H})`);
  await setupLiveSpace(page, "InfoSavvy");
  await page.send("Emulation.setDeviceMetricsOverride", { width: W, height: H, deviceScaleFactor: 1, mobile: false });
  api = rpc(app.ports.server, await daemonToken(REALM_HOME));
  await api.ready;
  const [profile] = await api.call("profiles.list", {});
  const compass = await api.call("spaces.create", { profileId: profile.id, name: "InfoSavvy_Compass_Fullstack" });
  await api.call("projects.open", { path: COMPASS, spaceId: compass.id });
  await sleep(500);

  for (const mode of ["light", "dark"]) {
    await api.call("settings.set", { key: "ui.theme", value: mode });
    await until(() => ev(`document.documentElement.dataset.mode === ${JSON.stringify(mode)}`), 10_000, `${mode} mode`);
    await ev(`(() => { ${STORE}.getState().openSettingsPage("import"); return true; })()`);
    await until(() => ev(`document.querySelectorAll(".sm-group").length > 0`), 30_000, "the grouped preview");
    await sleep(600);
    const groups = await groupsSeen();
    const g = (name) => groups.find((x) => x.name === name);
    row(`${mode}: the existing space leads, with its worktree sessions`, groups[0]?.name === "InfoSavvy_Compass_Fullstack" && g("InfoSavvy_Compass_Fullstack")?.count === "3 sessions", groups[0]);
    row(`${mode}: Infragrid gathers its root, worktrees, deleted folder and nested repos`, g("Infragrid")?.count === "10 sessions", g("Infragrid"));
    row(`${mode}: Infragrid defaults to a new space`, g("Infragrid")?.choice === "New space “Infragrid”", g("Infragrid"));
    row(`${mode}: the nested repos are named on Infragrid's card`, /unified_synth_pipeline \(2\)/.test(g("Infragrid")?.nested ?? "") && /infragrid-product \(1\)/.test(g("Infragrid")?.nested ?? ""), g("Infragrid")?.nested);
    row(`${mode}: one-off folders default to Imported`, ["Robinhood Agentic Trading", "Browserbase", "Notion take-home", "2026-11-02"].every((x) => /Imported/.test(g(x)?.choice ?? "")),
      groups.filter((x) => x.name !== "Infragrid").map((x) => [x.name, x.choice]));
    row(`${mode}: the home folder and the folder of repos go to the catch-all`, groups.at(-1)?.count === "2 sessions" && /Imported/.test(groups.at(-1)?.name ?? ""), groups.at(-1));
    await ev(`(() => { const h = [...document.querySelectorAll(".sm-import .sp-sec")].find((e) => e.textContent.includes("Sessions")); h?.scrollIntoView({ block: "start" }); return true; })()`);
    await shot(`${mode}-preview.png`);
    await ev(`(() => { const d = [...document.querySelectorAll(".sm-group")].find((g) => g.querySelector(".sm-group-name")?.textContent === "Infragrid"); d.open = true; d.scrollIntoView({ block: "start" }); return true; })()`);
    await sleep(300);
    await shot(`${mode}-preview-infragrid.png`);
    await ev(`(() => { ${STORE}.getState().closePageOverlay(); return true; })()`);
    await sleep(300);
  }

  // Import with the defaults, through the panel's own button.
  await ev(`(() => { ${STORE}.getState().openSettingsPage("import"); return true; })()`);
  await until(() => ev(`document.querySelectorAll(".sm-group").length > 0`), 30_000, "the grouped preview");
  const label = await ev(`document.querySelector(".sm-actions .btn.primary").textContent`);
  row("the import button counts what is selected", label === "Import 20 sessions", label);
  await ev(`document.querySelector(".sm-actions .btn.primary").click()`);
  await until(() => ev(`!!document.querySelector(".sm-result")`), 60_000, "the import result");
  const result = await ev(`document.querySelector(".sm-result").textContent`);
  row("the import reports the new space", /20 sessions imported/.test(result) && /Created the space Infragrid/.test(result), result);

  const spaces = await api.call("spaces.list", {});
  const byName = Object.fromEntries(spaces.map((s) => [s.name, s]));
  const count = async (name) => byName[name] ? (await api.call("sessions.list", { spaceId: byName[name].id })).length : 0;
  const infragrid = byName.Infragrid;
  const projects = infragrid ? await api.call("projects.list", { spaceId: infragrid.id }).catch(() => []) : [];
  row("Infragrid is a space working in its folder", projects.some((p) => p.rootPath === INFRAGRID), projects.map((p) => p.rootPath.replace(HOME, "~")));
  row("Infragrid holds its 10 sessions", (await count("Infragrid")) === 10, await count("Infragrid"));
  row("InfoSavvy_Compass_Fullstack got its 3, worktrees included", (await count("InfoSavvy_Compass_Fullstack")) === 3, await count("InfoSavvy_Compass_Fullstack"));
  row("the other 7 are in Imported", (await count("Imported")) === 7, await count("Imported"));

  const sessions = await api.call("sessions.list", { spaceId: infragrid.id });
  const run4 = sessions.find((s) => /run 4/.test(s.title));
  const envs = await api.call("environments.list", { spaceId: infragrid.id });
  const env = envs.find((e) => e.id === run4?.environmentId);
  row("an archive whose folder is gone sits at its project's nearest folder", env?.path === INFRAGRID, env?.path?.replace(HOME, "~"));
  const evs = await api.call("sessions.events", { id: run4.id, afterSeq: 0, limit: 1 }).catch((e) => String(e));
  const first = Array.isArray(evs) ? evs[0]?.event : null;
  row("its transcript opens with init carrying the original path", first?.type === "init" && first?.payload?.cwd === path.join(INFRAGRID, "research", "run-4"),
    first ? { type: first.type, cwd: first.payload?.cwd?.replace(HOME, "~") } : evs);

  await ev(`(() => { ${STORE}.getState().closePageOverlay(); return true; })()`);
  for (const mode of ["light", "dark"]) {
    await api.call("settings.set", { key: "ui.theme", value: mode });
    await until(() => ev(`document.documentElement.dataset.mode === ${JSON.stringify(mode)}`), 10_000, `${mode} mode`);
    for (const name of ["Infragrid", "Imported"]) {
      const id = JSON.stringify(byName[name].id);
      await ev(`${STORE}.getState().selectSpace(${id})`);
      await ev(`(() => { ${STORE}.getState().openSpacePage(${id}, "sessions"); return true; })()`);
      await sleep(900);
      await shot(`${mode}-${name.toLowerCase()}-sessions.png`);
      // An imported session open, so the sidebar lists the space's sessions beside it.
      await ev(`(async () => { const s = ${STORE}.getState(); const item = s.items.filter((i) => i.spaceId === ${id} && i.kind === "session")
        .find((i) => /run 4|Speed up|What's taking/.test(i.title)) ?? s.items.find((i) => i.spaceId === ${id} && i.kind === "session");
        await s.openItem(item.id); s.closePageOverlay(); return true; })()`);
      await sleep(1200);
      await shot(`${mode}-${name.toLowerCase()}-sidebar.png`);
    }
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
