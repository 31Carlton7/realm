/**
 * Captures for the team board laid out as columns, a concept to choose between: by stage, and by who
 * acts next, beside today's list.
 *
 *   pnpm build && node apps/desktop/scripts/team-board-columns-live.mjs
 *
 * Boots the built app quietly on a scratch home with the scripted agent and a fake gh that knows no
 * request, so every row stays as it is written into the scratch realm.db. Four teammates under stub
 * names; one column holds ten cards and one holds none. Then in light, dark, and the owner's look
 * (Atomize, Sky Canyon, panes at 0), wide and narrow, it shoots List, By stage and By who's next, and
 * reads off the screen that column tops line up, counts match their cards, no card runs over and no
 * title passes two lines.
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

const OUT = process.env.LIVE_OUT_DIR ?? process.env.LIVE_OUT ?? path.join(os.tmpdir(), "realm-team-board-columns-live");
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

const work = fs.mkdtempSync(path.join(os.tmpdir(), "realm-team-board-columns-"));
const file = (name) => path.join(work, name);
fs.writeFileSync(file("step"), "0");
fs.writeFileSync(file("fixture.json"), JSON.stringify({ auth: "ready", user: { login: "ada" }, sections: {}, prs: {} }));
fs.writeFileSync(file("gh"), `#!/bin/sh\nFAKE_GH_FIXTURE='${file("fixture.json")}' FAKE_GH_LOG='${file("calls.jsonl")}' FAKE_GH_STEP='${file("step")}' exec '${process.execPath}' '${path.join(repoRoot, "apps/server/scripts/fixtures/fake-gh.mjs")}' "$@"\n`);
fs.chmodSync(file("gh"), 0o755);

const app = await launchLiveApp({
  name: "team-board-columns", inspect: true, timeoutMs: 60_000, env: { REALM_GH_BIN: file("gh") },
  args: ["--disable-renderer-backgrounding", "--disable-background-timer-throttling", "--disable-backgrounding-occluded-windows"],
});
const { page, main } = app;
const ev = (expr) => page.eval(expr);
const STORE = `(() => { const el = document.querySelector('.app'); const k = Object.keys(el).find((x) => x.startsWith('__reactFiber$'));
  for (let f = el[k]; f; f = f.return) { const v = f.memoizedProps?.value; if (v && typeof v.getState === 'function') return v; } return null; })()`;
const BOARD = `document.querySelector(".tm-board")`;
const HEIGHT = 1500;

const size = async (width) => {
  await main.eval(`require("electron").BrowserWindow.getAllWindows()[0].setSize(${width}, ${HEIGHT})`);
  await page.send("Emulation.setDeviceMetricsOverride", { width, height: HEIGHT, deviceScaleFactor: 2, mobile: false });
  await sleep(500);
};
const shot = async (name) => {
  await ev(`(() => { const r = document.documentElement; r.style.background = r.dataset.mode === "light" ? "#e9e9ec" : "#17181b"; return true; })()`);
  await ev(`(${BOARD}.scrollIntoView({ block: "start" }), true)`);
  await sleep(300);
  await app.screenshot(path.join(OUT, `${name}.png`));
};
/** Picks a segment by its words. */
const pick = (words) => ev(`(() => { const l = [...${BOARD}.querySelectorAll(".tm-board-views > label")].find((x) => x.textContent === ${JSON.stringify(words)});
  if (!l) return false; l.querySelector("input").click(); return true; })()`);

/** What the columns show, and what their boxes measure. */
const columns = () => ev(`(() => { const b = ${BOARD}; const strip = b.querySelector(".tm-cols"); if (!strip) return null;
  const s = strip.getBoundingClientRect();
  const cols = [...strip.querySelectorAll(".tm-col")].map((c) => { const cards = [...c.querySelectorAll(".tm-col-card")];
    const tops = cards.map((x) => x.getBoundingClientRect());
    return { label: c.querySelector(".tm-col-head .t").textContent, count: Number(c.querySelector(".tm-col-head .n").textContent), cards: cards.length,
      top: Math.round(c.querySelector(".tm-col-head").getBoundingClientRect().top), left: Math.round(c.getBoundingClientRect().left - s.left),
      empty: c.querySelector(".tm-col-empty")?.textContent ?? null, yours: c.querySelectorAll(".tm-col-yours").length,
      gaps: [...new Set(tops.slice(1).map((r, i) => Math.round(r.top - tops[i].bottom)))],
      over: Math.max(0, ...cards.map((x) => x.scrollWidth - x.clientWidth)),
      titleLines: Math.max(0, ...cards.map((x) => { const l = x.querySelector(".tm-col-title .lbl"); return Math.round(l.getBoundingClientRect().height / parseFloat(getComputedStyle(l).lineHeight)); })) }; });
  return { cols, stripWidth: Math.round(s.width), scrollWidth: strip.scrollWidth, scrollLeft: strip.scrollLeft,
    pageOver: document.querySelector(".page-content").scrollWidth - document.querySelector(".page-content").clientWidth }; })()`);
const listShown = () => ev(`(() => { const b = ${BOARD}; return [...b.querySelectorAll('[role="group"]')].map((g) => [g.getAttribute("aria-label"), g.querySelectorAll(".tm-board-row").length]); })()`);

const HEAD = "c".repeat(40);
/** A board with a tall column and an empty one. */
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
  put(208, "Import a space from another Mac", builder, 190, { next: "person", checks: "passed", note: "Try it on your own files before it merges" });
  put(null, "Pick a name for the new export format", planner, 1500, { next: "person" });
  put(205, "Show what each connection was last used for", builder, 47, { next: reviewer.id, checks: "passed", verdict: "needs fixes", verdictHead: "a".repeat(40), note: "Pushed again since" });
  put(214, "Keep the reading place when a long session is opened again", builder, 12, { next: reviewer.id, checks: "running" });
  put(210, "Sort the library by when a file was last opened, not when it was added, and keep the sort for each folder", builder, 75, { next: builder.id, checks: "passed", verdict: "needs fixes", verdictHead: HEAD, note: "The empty folder loses its name" });
  put(212, "Retry a sign-in that timed out", builder, 9, { checks: "failed" });
  put(211, "Read calendars in the background", planner, 22, { checks: "passed", conflicts: true });
  put(213, "Try a shorter first run", planner, 320, { draft: true });
  put(215, "Draw the usage chart by week", builder, 280, { draft: true });
  put(216, "Name the window after its space", builder, 64, { checks: "running" });
  put(217, "Fold long tool output after twenty lines", planner, 240, { draft: true });
  put(218, "Show which agent wrote each line of a diff", builder, 33, { checks: "running" });
  put(219, "Let a schedule skip weekends", planner, 200, { draft: true });
  put(220, "Move the cost table under the chart", builder, 100, {});
  put(221, "Count tokens per teammate per day", planner, 18, { checks: "running" });
  put(201, "Remember the last window size", builder, 2000, { state: "merged", checks: "passed" });
  put(199, "Animate the sidebar", builder, 5000, { state: "closed" });
  put(null, "Write the December notes", planner, 3000, { state: "done" });
}

const WANT = {
  stage: [["Working", 10], ["In review", 2], ["Needs fixes", 3], ["Ready to merge", 0], ["Done this week", 3]],
  next: [["You", 2], ["Planner", 1], ["Builder", 2], ["Reviewer", 2], ["Writer", 0], ["Nobody next", 8], ["Done this week", 3]],
};
const ATOMIZE = { id: "atomize-color-theme", label: "Atomize", mode: "dark", seed: { bg: "#282c34", ink: "#abb2bf", accent: "#6494ed", green: "#43d08a", orange: "#e0c285", red: "#ff6347",
  syntax: { comment: "#5c6370", keyword: "#c678dd", string: "#98c379", number: "#d19a66", title: "#61afef", type: "#e5c07b", attr: "#e06c75" } }, source: { file: "Atomize-color-theme.json", derived: [] } };
const LOOKS = [
  ["light", { "ui.theme": "light" }],
  ["dark", { "ui.theme": "dark" }],
  ["his", { "ui.theme": "dark", "ui.themeName.dark": ATOMIZE.id, "ui.background": "sky-canyon", "ui.paneAlpha": 0 }],
];

try {
  await page.send("Emulation.setFocusEmulationEnabled", { enabled: true });
  await setupLiveSpace(page, "Atlas");
  fs.mkdirSync(path.join(app.home, "themes"), { recursive: true });
  fs.writeFileSync(path.join(app.home, "themes", `${ATOMIZE.id}.json`), JSON.stringify(ATOMIZE, null, 2));
  await page.send("Page.reload");
  await sleep(1000);
  await until(() => ev(`!!document.querySelector(".sidebar") && !document.querySelector(".onboarding")`), 30_000, "the window after a reload");
  const api = rpc(app.ports.server, await daemonToken(app.home));
  await api.ready;
  const space = (await api.call("spaces.list", {}))[0];
  const themes = (await api.call("themes.list", {})).themes.map((t) => t.id);
  row("the owner's theme is on the scratch home", themes.includes(ATOMIZE.id), themes);

  const make = async (name, icon, brief, extra = {}) => {
    const t = await api.call("teammates.create", { spaceId: space.id, agentKind: "fake", name, handle: name.toLowerCase(), icon, brief, ...extra });
    return { ...t, homeSessionId: (await api.call("teammates.home", { id: t.id })).sessionId };
  };
  const team = {
    planner: await make("Planner", { shape: "circle", color: "orange" }, "Keeps the plan and hands out the work.", { lead: true }),
    builder: await make("Builder", { shape: "circle", color: "blue" }, "Builds what the plan asks for."),
    reviewer: await make("Reviewer", { shape: "hexagon", color: "green" }, "Reads every diff before it ships."),
    writer: await make("Writer", { shape: "drop", color: "violet" }, "Writes the notes and the help pages."),
  };
  const db = new DatabaseSync(path.join(app.home, "realm.db"), { timeout: 10_000 });
  seed(db, space.id, team);
  db.close();

  await size(1440);
  await ev(`(() => { ${STORE}.getState().openSpacePage(${JSON.stringify(space.id)}, "team"); return true; })()`);
  await until(() => ev(`!!document.querySelector(".tm-board .tm-board-row")`), 15_000, "the board");
  await ev(`(async () => { await ${STORE}.getState().loadTeamBoard(${JSON.stringify(space.id)}); return true; })()`);
  await sleep(500);

  for (const [look, settings] of LOOKS) {
    for (const [key, value] of Object.entries(settings)) await api.call("settings.set", { key, value });
    await until(() => ev(`document.documentElement.dataset.mode === ${JSON.stringify(settings["ui.theme"])}`), 10_000, `${look} mode`);
    await sleep(800);
    for (const [width, w] of [["wide", 1440], ["narrow", 820]]) {
      await size(w);
      await pick("List");
      await sleep(300);
      const list = await listShown();
      row(`${look} ${width}: the list is today's`, list.length === 5 && list[0][0] === "Waiting on you", list);
      await shot(`${look}-${width}-list`);
      for (const [view, words] of [["stage", "By stage"], ["next", "By who’s next"]]) {
        await pick("Board");
        await sleep(200);
        await pick(words);
        await sleep(500);
        const seen = await columns();
        const shown = seen.cols.map((c) => [c.label, c.cards]);
        const visible = seen.cols.filter((c) => c.left < seen.stripWidth);
        row(`${look} ${width} ${view}: columns, counts, tops, cards`,
          JSON.stringify(shown) === JSON.stringify(WANT[view]) && seen.cols.every((c) => c.count === c.cards)
            && new Set(visible.map((c) => c.top)).size === 1 && seen.cols.every((c) => c.over <= 0 && c.titleLines <= 2 && c.gaps.length <= 1)
            && seen.pageOver <= 0 && seen.scrollLeft === 0, seen);
        if (view === "stage" && width === "wide") row(`${look} wide stage: all five columns fit without scrolling`, seen.scrollWidth <= seen.stripWidth, { scrollWidth: seen.scrollWidth, stripWidth: seen.stripWidth });
        if (view === "stage") row(`${look} ${width} stage: the person's two cards are marked, in Working and In review`,
          seen.cols.find((c) => c.label === "Working").yours === 1 && seen.cols.find((c) => c.label === "In review").yours === 1, seen.cols.map((c) => [c.label, c.yours]));
        await shot(`${look}-${width}-${view}`);
      }
    }
  }
  await pick("List");
  api.close();
} catch (err) {
  row("the check ran to the end", false, String(err?.stack ?? err));
  await app.screenshot(path.join(OUT, "failure.png")).catch(() => {});
} finally {
  await app.stop();
  fs.rmSync(work, { recursive: true, force: true });
}
