/**
 * Captures for the team board laid out as columns by stage, beside the list it can still be switched to.
 *
 *   pnpm build && node apps/desktop/scripts/team-board-columns-live.mjs
 *
 * Boots the built app quietly on a scratch home with the scripted agent and a fake gh that knows no
 * request, so every row stays as it is written into the scratch realm.db. Four teammates under stub
 * names; Working holds ten cards and Ready to merge none. Then in default light, default dark, and the
 * owner's dark and light (Atomize and One, Sky Canyon, panes at 0), wide and narrow, it shoots the board
 * with Working folded at five, Working opened, the empty column, the Team list under the board, and the
 * list, and reads off the screen that the board is the default, columns line up, a column folds at five
 * with the count of the rest, only the person's cards say Waiting on you, no card runs over, and the
 * Team list stands on the board's edges.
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
const shot = async (name, at = `${BOARD}`, block = "start") => {
  await ev(`(() => { const r = document.documentElement; r.style.background = r.dataset.mode === "light" ? "#e9e9ec" : "#17181b"; return true; })()`);
  await ev(`(${at}.scrollIntoView({ block: ${JSON.stringify(block)} }), true)`);
  await sleep(300);
  await app.screenshot(path.join(OUT, `${name}.png`));
};
/** Picks a segment by its words. */
const pick = (words) => ev(`(() => { const l = [...${BOARD}.querySelectorAll(".tm-board-views > label")].find((x) => x.textContent === ${JSON.stringify(words)});
  if (!l) return false; l.querySelector("input").click(); return true; })()`);

/** Presses the button in a column whose words start with `words`. */
const press = (label, words) => ev(`(() => { const c = [...${BOARD}.querySelectorAll(".tm-col")].find((x) => x.getAttribute("aria-label") === ${JSON.stringify(label)});
  const b = c && [...c.querySelectorAll(".tm-more")].find((x) => x.textContent.startsWith(${JSON.stringify(words)})); if (!b) return false; b.click(); return true; })()`);
/** Scrolls the strip so the column is in view, as a person scrolling sideways would. */
const reveal = (label) => ev(`(() => { const strip = ${BOARD}.querySelector(".tm-cols"); const c = [...strip.querySelectorAll(".tm-col")].find((x) => x.getAttribute("aria-label") === ${JSON.stringify(label)});
  strip.scrollLeft += c.getBoundingClientRect().left - strip.getBoundingClientRect().left; return true; })()`);
/** Where the board, the Team list and the cost stand across the page. */
const edges = () => ev(`(() => { const page = document.querySelector(".space-team"); const box = (el) => { const r = el.getBoundingClientRect(); return [Math.round(r.left), Math.round(r.right)]; };
  const board = page.querySelector(".tm-cols") ?? page.querySelector(".tm-board .sf-card"); const team = page.querySelector(":scope > .sf-card.group"); const cost = page.querySelector(".tm-cost-rank");
  return { board: box(board), team: box(team), cost: box(cost), pageWide: page.hasAttribute("data-board") }; })()`);
/** What the columns show, and what their boxes measure. */
const columns = () => ev(`(() => { const b = ${BOARD}; const strip = b.querySelector(".tm-cols"); if (!strip) return null;
  const s = strip.getBoundingClientRect();
  const cols = [...strip.querySelectorAll(".tm-col")].map((c) => { const cards = [...c.querySelectorAll(".tm-col-card")];
    const tops = cards.map((x) => x.getBoundingClientRect());
    return { label: c.querySelector(".tm-col-head .t").textContent, count: Number(c.querySelector(".tm-col-head .n").textContent), cards: cards.length,
      top: Math.round(c.querySelector(".tm-col-head").getBoundingClientRect().top), left: Math.round(c.getBoundingClientRect().left - s.left),
      empty: c.querySelector(".tm-col-empty")?.textContent ?? null, yours: c.querySelectorAll(".tm-col-yours").length,
      more: c.querySelector(".tm-more")?.textContent ?? null,
      gaps: [...new Set(tops.slice(1).map((r, i) => Math.round(r.top - tops[i].bottom)))],
      over: Math.max(0, ...cards.map((x) => x.scrollWidth - x.clientWidth)),
      titleLines: Math.max(0, ...cards.map((x) => { const l = x.querySelector(".tm-col-title .lbl"); return Math.round(l.getBoundingClientRect().height / parseFloat(getComputedStyle(l).lineHeight)); })) }; });
  return { cols, stripWidth: Math.round(s.width), scrollWidth: strip.scrollWidth, scrollLeft: strip.scrollLeft,
    pageOver: document.querySelector(".page-content").scrollWidth - document.querySelector(".page-content").clientWidth }; })()`);
const view = () => ev(`[...${BOARD}.querySelectorAll(".tm-board-views > label")].find((l) => l.querySelector("input").checked)?.textContent ?? null`);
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
  put(null, "Pick a name for the new export format", planner, 4, { next: "person" });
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

/** Each column: its label, the count in its head, and the cards drawn while it is folded. */
const WANT = [["Working", 10, 5], ["In review", 2, 2], ["Needs fixes", 3, 3], ["Ready to merge", 0, 0], ["Done this week", 3, 3]];
const ATOMIZE = { id: "atomize-color-theme", label: "Atomize", mode: "dark", seed: { bg: "#282c34", ink: "#abb2bf", accent: "#6494ed", green: "#43d08a", orange: "#e0c285", red: "#ff6347",
  syntax: { comment: "#5c6370", keyword: "#c678dd", string: "#98c379", number: "#d19a66", title: "#61afef", type: "#e5c07b", attr: "#e06c75" } }, source: { file: "Atomize-color-theme.json", derived: [] } };
/** The defaults first, on the home as it boots, then the owner's look in each face. */
const HIS = { "ui.themeName.dark": ATOMIZE.id, "ui.themeName.light": "one", "ui.background": "sky-canyon", "ui.paneAlpha": 0 };
const LOOKS = [
  ["default-light", { "ui.theme": "light" }],
  ["default-dark", { "ui.theme": "dark" }],
  ["his-dark", { ...HIS, "ui.theme": "dark" }],
  ["his-light", { ...HIS, "ui.theme": "light" }],
];
const near = (a, b) => Math.abs(a[0] - b[0]) <= 1 && Math.abs(a[1] - b[1]) <= 1;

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
  await until(() => ev(`!!document.querySelector(".tm-board .tm-col-card")`), 15_000, "the board");
  await ev(`(async () => { await ${STORE}.getState().loadTeamBoard(${JSON.stringify(space.id)}); return true; })()`);
  await sleep(500);

  row("the board is the default view", await view() === "Board" && !!(await columns()), { view: await view() });
  for (const [look, settings] of LOOKS) {
    for (const [key, value] of Object.entries(settings)) await api.call("settings.set", { key, value });
    await until(() => ev(`document.documentElement.dataset.mode === ${JSON.stringify(settings["ui.theme"])}`), 10_000, `${look} mode`);
    await sleep(800);
    for (const [width, w] of [["wide", 1440], ["narrow", 820]]) {
      await size(w);
      await pick("Board");
      await sleep(500);
      const seen = await columns();
      const shown = seen.cols.map((c) => [c.label, c.count, c.cards]);
      const visible = seen.cols.filter((c) => c.left < seen.stripWidth);
      row(`${look} ${width}: five columns, Working folded at five`,
        JSON.stringify(shown) === JSON.stringify(WANT) && seen.cols[0].more === "Show all 10" && seen.cols.slice(1).every((c) => c.more === null)
          && new Set(visible.map((c) => c.top)).size === 1 && seen.cols.every((c) => c.over <= 0 && c.titleLines <= 2 && c.gaps.length <= 1)
          && seen.pageOver <= 0, seen);
      row(`${look} ${width}: the empty column says so`, seen.cols[3].empty === "Nothing ready yet", seen.cols[3]);
      row(`${look} ${width}: Waiting on you on the person's two cards alone`,
        JSON.stringify(seen.cols.map((c) => c.yours)) === JSON.stringify([1, 1, 0, 0, 0]), seen.cols.map((c) => [c.label, c.yours]));
      if (width === "wide") row(`${look} wide: all five columns fit without scrolling`, seen.scrollWidth <= seen.stripWidth, { scrollWidth: seen.scrollWidth, stripWidth: seen.stripWidth });
      else row(`${look} narrow: the strip scrolls sideways from its first column`, seen.scrollWidth > seen.stripWidth && seen.scrollLeft === 0, { scrollWidth: seen.scrollWidth, stripWidth: seen.stripWidth });
      const lined = await edges();
      row(`${look} ${width}: the Team list and the cost stand on the board's edges`, lined.pageWide && near(lined.board, lined.team) && near(lined.board, lined.cost), lined);
      await shot(`${look}-${width}-board`);
      await press("Working", "Show all");
      await sleep(600);
      const open = (await columns()).cols[0];
      row(`${look} ${width}: Show all opens the rest in place`, open.cards === 10 && open.more === "Show fewer", open);
      await shot(`${look}-${width}-working-open`);
      await press("Working", "Show fewer");
      await sleep(600);
      if (width === "narrow") {
        await reveal("Ready to merge");
        await sleep(500);
        await shot(`${look}-${width}-empty`);
        await reveal("Working");
      }
      await shot(`${look}-${width}-team`, `document.querySelector(".space-team > .sf-card.group")`, "center");
      await pick("List");
      await sleep(400);
      const list = await listShown();
      row(`${look} ${width}: the list is today's`, list.length === 5 && list[0][0] === "Waiting on you", list);
      await shot(`${look}-${width}-list`);
    }
  }
  await pick("Board");
  const kept = await api.call("settings.get", { key: "ui.teamBoardView" }).then((r) => r.value, (e) => String(e));
  row("the view picked is written to ui.teamBoardView", kept === "board", kept);
  api.close();
} catch (err) {
  row("the check ran to the end", false, String(err?.stack ?? err));
  await app.screenshot(path.join(OUT, "failure.png")).catch(() => {});
} finally {
  await app.stop();
  fs.rmSync(work, { recursive: true, force: true });
}
