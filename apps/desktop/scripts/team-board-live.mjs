/**
 * Live check and captures for the team board on a space's Team page.
 *
 *   pnpm build && node apps/desktop/scripts/team-board-live.mjs
 *
 * Boots the built app quietly on a scratch home with the scripted agent and a FAKE gh (`REALM_GH_BIN` →
 * apps/server/scripts/fixtures/fake-gh.mjs), makes three teammates under stub names, shoots the empty
 * board, and has one of them open a request, which must show with nothing pressed. The rest of the
 * board is written into the scratch realm.db, since a row's age cannot be waited for.
 * Then, in light and dark, wide and narrow, it reads the groups and rows off the screen and checks that
 * no state wraps and nothing overflows. Last: the fold, a request whose checks fail while the page is
 * open, and Return on a row, which opens the request's tab.
 *
 * Rows go to results.json beside the PNGs, in LIVE_OUT_DIR / LIVE_OUT.
 */
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { launchLiveApp, repoRoot, sleep, until } from "./lib/live-app.mjs";
import { daemonToken, tokenProtocols } from "./lib/daemon-token.mjs";
import { setupLiveSpace } from "./lib/onboarding.mjs";

const OUT = process.env.LIVE_OUT_DIR ?? process.env.LIVE_OUT ?? path.join(os.tmpdir(), "realm-team-board-live");
fs.mkdirSync(OUT, { recursive: true });

const rows = [];
const row = (name, pass, observed) => {
  rows.push({ name, pass, observed });
  if (!pass) process.exitCode = 1;
  console.log(`${pass ? "PASS" : "FAIL"} ${name} ${JSON.stringify(observed)}`);
  fs.writeFileSync(path.join(OUT, "results.json"), JSON.stringify(rows, null, 2));
};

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

/* The fake gh: acme/atlas#212, whose one check runs at step 0 and has failed at step 1. */
const work = fs.mkdtempSync(path.join(os.tmpdir(), "realm-team-board-"));
const file = (name) => path.join(work, name);
const REF = { owner: "acme", repo: "atlas", number: 212 };
const HEAD = "c".repeat(40);
const TITLE = "Keep the reading place when a long session is opened again";
const check = (status, conclusion) => ({ __typename: "CheckRun", name: "unit tests", workflowName: "CI", status, conclusion,
  startedAt: "2026-12-06T10:00:00Z", completedAt: conclusion ? "2026-12-06T10:05:00Z" : null, detailsUrl: "https://github.com/acme/atlas/actions/runs/1" });
fs.writeFileSync(file("step"), "0");
fs.writeFileSync(file("fixture.json"), JSON.stringify({ auth: "ready", user: { login: "ada" }, sections: {}, prs: { "acme/atlas#212": { node: {}, files: [],
  view: { number: 212, title: TITLE, body: "", url: "https://github.com/acme/atlas/pull/212", state: "OPEN", isDraft: false, author: { login: "ada", name: "Ada" },
    createdAt: "2026-12-06T09:00:00Z", updatedAt: "2026-12-06T10:00:00Z", baseRefName: "main", headRefName: "reading-place", headRefOid: HEAD, headRepositoryOwner: { login: "acme" },
    additions: 120, deletions: 14, changedFiles: 6, mergeable: "MERGEABLE", mergeStateStatus: "BLOCKED", reviewDecision: "", reviewRequests: [], latestReviews: [], comments: [],
    mergedAt: null, mergedBy: null, autoMergeRequest: null },
  steps: [{ statusCheckRollup: [check("IN_PROGRESS", "")] }, { statusCheckRollup: [check("COMPLETED", "FAILURE")] }] } } }));
fs.writeFileSync(file("gh"), `#!/bin/sh\nFAKE_GH_FIXTURE='${file("fixture.json")}' FAKE_GH_LOG='${file("calls.jsonl")}' FAKE_GH_STEP='${file("step")}' exec '${process.execPath}' '${path.join(repoRoot, "apps/server/scripts/fixtures/fake-gh.mjs")}' "$@"\n`);
fs.chmodSync(file("gh"), 0o755);

fs.writeFileSync(file("script.json"), JSON.stringify([{ on: "open the request", emit: [
  { kind: "tool", name: "Bash", input: { command: "gh pr create --fill" }, result: "https://github.com/acme/atlas/pull/212" }] }]));

const app = await launchLiveApp({
  name: "team-board", inspect: true, timeoutMs: 60_000, env: { REALM_GH_BIN: file("gh"), REALM_FAKE_SCRIPT: file("script.json") },
  args: ["--disable-renderer-backgrounding", "--disable-background-timer-throttling", "--disable-backgrounding-occluded-windows"],
});
const { page, main } = app;
const ev = (expr) => page.eval(expr);
const STORE = `(() => { const el = document.querySelector('.app'); const k = Object.keys(el).find((x) => x.startsWith('__reactFiber$'));
  for (let f = el[k]; f; f = f.return) { const v = f.memoizedProps?.value; if (v && typeof v.getState === 'function') return v; } return null; })()`;
const BOARD = `document.querySelector(".tm-board")`;

const size = async (width, height) => {
  await main.eval(`require("electron").BrowserWindow.getAllWindows()[0].setSize(${width}, ${height})`);
  await page.send("Emulation.setDeviceMetricsOverride", { width, height, deviceScaleFactor: 2, mobile: false });
  await sleep(500);
};
/** What the board shows, and what its rows measure. */
const board = () => ev(`(() => { const b = ${BOARD}; if (!b) return null;
  const rowsOf = (el) => [...el.querySelectorAll(".tm-board-row")].map((r) => ({ title: r.querySelector("b").textContent, state: r.querySelector(".tm-board-state").textContent, age: r.querySelector(".time").textContent, under: r.querySelector(".cap")?.textContent ?? null }));
  const all = [...b.querySelectorAll('[role="group"] .tm-board-row')];
  return { groups: [...b.querySelectorAll('[role="group"]')].map((g) => [g.getAttribute("aria-label"), rowsOf(g)]),
    closed: [...b.querySelectorAll(".tm-board-closed .tm-board-row")].length,
    oneLine: all.every((r) => [r.querySelector("b"), r.querySelector(".tm-board-state")].every((e) => e.getBoundingClientRect().height <= 24)),
    titleRoom: Math.min(...all.map((r) => Math.round(r.querySelector("b").getBoundingClientRect().width))),
    edges: new Set(all.map((r) => Math.round(r.querySelector(".time").getBoundingClientRect().right))).size, overflow: Math.max(...all.map((r) => r.scrollWidth - r.clientWidth)) }; })()`);
const shot = async (name) => {
  await ev(`(() => { const r = document.documentElement; r.style.background = r.dataset.mode === "light" ? "#e9e9ec" : "#17181b"; return true; })()`);
  await app.screenshot(path.join(OUT, `${name}.png`));
};
const key = async (k, code, vk) => { for (const type of ["keyDown", "keyUp"]) await page.send("Input.dispatchKeyEvent", { type, key: k, code, windowsVirtualKeyCode: vk, ...(type === "keyDown" && k === "Enter" ? { text: "\r" } : {}) }); };

/** The board as a busy afternoon leaves it. */
function seed(db, spaceId, { planner, builder, reviewer }) {
  const now = Date.now();
  const add = db.prepare(`INSERT INTO team_board (space_id, pr_key, pr_owner, pr_repo, pr_number, title, owner_id, session_id, next_id, verdict, verdict_head, verdict_by, note, state, head_sha, draft, checks, conflicts, moved_at, created_at, closed_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`);
  const put = (number, title, owner, minutes, x = {}) => {
    const at = now - minutes * 60_000;
    const state = x.state ?? "open";
    add.run(spaceId, number && `acme/atlas#${number}`, number && "acme", number && "atlas", number, title, owner.id, owner.homeSessionId, x.next ?? null, x.verdict ?? null, x.verdictHead ?? null, x.verdict ? "@reviewer" : null,
      x.note ?? null, state, number ? HEAD : null, x.draft ? 1 : 0, x.checks ?? "none", x.conflicts ? 1 : 0, at, at, state === "open" ? null : at);
  };
  put(208, "Import a space from another Mac", builder, 190, { next: "person", verdict: "ready", verdictHead: HEAD, checks: "passed", note: "Try it on your own files before it merges" });
  put(null, "Pick a name for the new export format", planner, 1500, { next: "person" });
  db.prepare("UPDATE team_board SET next_id = ?, moved_at = ? WHERE pr_number = 212").run(reviewer.id, now - 6 * 60_000);
  put(205, "Show what each connection was last used for", builder, 47, { next: reviewer.id, checks: "passed", verdict: "needs fixes", verdictHead: "a".repeat(40), note: "Pushed again since" });
  put(210, "Sort the library by when a file was last opened, not when it was added", builder, 75, { next: builder.id, checks: "passed", verdict: "needs fixes", verdictHead: HEAD, note: "The empty folder loses its name" });
  put(211, "Read calendars in the background", planner, 22, { checks: "passed", conflicts: true });
  put(213, "Try a shorter first run", planner, 320, { draft: true });
  put(201, "Remember the last window size", builder, 2000, { state: "merged", checks: "passed" });
  put(199, "Animate the sidebar", builder, 5000, { state: "closed" });
  put(null, "Write the December notes", planner, 3000, { state: "done" });
}
const WANT = [
  ["Waiting on you", ["Open", "Ready to merge"]], ["Waiting on Planner", ["Conflicts"]], ["Waiting on Builder", ["Needs fixes"]],
  ["Waiting on Reviewer", ["Checks passed", "Checks running"]], ["Nobody next", ["Draft"]],
];

try {
  await page.send("Emulation.setFocusEmulationEnabled", { enabled: true });
  await setupLiveSpace(page, "Atlas");
  await page.send("Page.reload");
  await sleep(1000);
  await until(() => ev(`!!document.querySelector(".sidebar") && !document.querySelector(".onboarding")`), 30_000, "the window after a reload");
  const api = rpc(app.ports.server, await daemonToken(app.home));
  await api.ready;
  const space = (await api.call("spaces.list", {}))[0];
  const showTeam = () => ev(`(() => { ${STORE}.getState().openSpacePage(${JSON.stringify(space.id)}, "team"); return true; })()`);
  await size(1440, 1200);
  await showTeam();
  await until(() => ev(`!!document.querySelector(".space-team")`), 15_000, "the Team page");
  await sleep(500);
  row("a space with no teammates has no board", (await board()) === null, await board());

  const make = async (name, icon, brief, extra = {}) => {
    const t = await api.call("teammates.create", { spaceId: space.id, agentKind: "fake", name, handle: name.toLowerCase(), icon, brief, ...extra });
    return { ...t, homeSessionId: (await api.call("teammates.home", { id: t.id })).sessionId };
  };
  const team = {
    planner: await make("Planner", { shape: "circle", color: "orange" }, "Keeps the plan and hands out the work.", { lead: true }),
    builder: await make("Builder", { shape: "circle", color: "blue" }, "Builds what the plan asks for."),
    reviewer: await make("Reviewer", { shape: "hexagon", color: "green" }, "Reads every diff before it ships."),
  };
  const empty = await until(() => ev(`${BOARD}?.querySelector(".tm-empty")?.textContent`), 15_000, "the empty board");
  row("an empty board says what will show there", /until they are done/.test(empty), empty);
  await shot("empty");

  await api.call("sessions.send", { id: team.builder.homeSessionId, text: "open the request" });
  const added = await until(async () => { const r = (await board())?.groups[0]; return r?.[1][0]?.title === TITLE && r[1][0].state === "Checks running" ? r : null; }, 20_000, "the new row").catch(() => null);
  row("a request a teammate opens shows on the open page, with nothing pressed", added?.[0] === "Nobody next" && added[1].length === 1, added ?? await board());

  const db = new DatabaseSync(path.join(app.home, "realm.db"), { timeout: 10_000 });
  seed(db, space.id, team);
  db.close();
  await ev(`(async () => { await ${STORE}.getState().loadTeamBoard(${JSON.stringify(space.id)}); return true; })()`);

  for (const mode of ["light", "dark"]) {
    await api.call("settings.set", { key: "ui.theme", value: mode });
    await until(() => ev(`document.documentElement.dataset.mode === ${JSON.stringify(mode)}`), 10_000, `${mode} mode`);
    for (const [width, w] of [["wide", 1440], ["narrow", 900]]) {
      await size(w, 1200);
      const seen = await board();
      row(`${mode} ${width}: rows stand under whoever acts next, yours first, each on one line`,
        JSON.stringify(seen.groups.map(([g, rs]) => [g, rs.map((r) => r.state)])) === JSON.stringify(WANT) && seen.oneLine && seen.edges === 1 && seen.overflow <= 0 && seen.titleRoom >= 60, seen);
      await shot(`${mode}-${width}`);
    }
  }
  const stale = (await board()).groups.flatMap(([, rs]) => rs).find((r) => /last used for/.test(r.title));
  row("a verdict from an older commit says it is out of date", stale.under === "“Needs fixes” from @reviewer is out of date · Pushed again since", stale);

  await size(1440, 1200);
  await ev(`(${BOARD}.querySelector(".tm-more").click(), ${BOARD}.querySelector(".tm-more").scrollIntoView({ block: "center" }), true)`);
  await sleep(500);
  const fold = await ev(`(() => { const f = ${BOARD}.querySelector(".fold-rest"); return { label: ${BOARD}.querySelector(".tm-more").textContent, height: f.getBoundingClientRect().height, states: [...f.querySelectorAll(".tm-board-state")].map((e) => e.textContent) }; })()`);
  row("Done this week opens on what merged, closed and was done, the latest first", fold.label === "Done this week 3" && fold.height > 150 && fold.states.join() === "Merged,Done,Closed", fold);
  await shot("dark-done-this-week");

  const watch = (n) => api.call("codeReview.watch", { ref: REF, holder: `live:${n}` });
  await watch(0);
  fs.writeFileSync(file("step"), "1");
  await watch(1);
  const moved = await until(async () => { const b = await board(); const g = b.groups.find(([, rs]) => rs.some((r) => r.title === TITLE)); return g[0] === "Waiting on Builder" ? g[1].find((r) => r.title === TITLE) : null; }, 15_000, "the row to move").catch(() => null);
  row("checks that fail while the page is open move the row to its owner, with nothing pressed", moved?.state === "Checks failed" && moved?.age === "now", moved);

  await ev(`(${BOARD}.scrollIntoView({ block: "start" }), [...${BOARD}.querySelectorAll(".tm-board-row")].find((r) => r.textContent.includes("Import a space")).focus(), true)`);
  await key("Tab", "Tab", 9);
  let steps = 1;
  while (steps < 12 && !(await ev(`document.activeElement.textContent.includes(${JSON.stringify(TITLE)})`))) { await key("Tab", "Tab", 9); steps++; }
  await sleep(200);
  await shot("dark-keyboard-focus");
  await key("Enter", "Enter", 13);
  const opened = await until(() => ev(`(() => { const s = ${STORE}.getState(); return s.pageOverlay === null && document.querySelector(".prt-head") ? s.items.filter((i) => i.kind === "pull-request").map((i) => i.title) : null; })()`), 15_000, "the request's tab").catch(() => null);
  row("Tab reaches a row and Return opens its pull request's tab", opened?.join() === "acme/atlas#212", { opened, steps });
  await sleep(500);
  await shot("dark-opened");
  api.close();
} catch (err) {
  row("the check ran to the end", false, String(err?.stack ?? err));
  await app.screenshot(path.join(OUT, "failure.png")).catch(() => {});
} finally {
  await app.stop();
  fs.rmSync(work, { recursive: true, force: true });
}
