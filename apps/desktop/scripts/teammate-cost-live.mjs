/**
 * Live check and captures for what each teammate costs: the meter on a teammate's computer and the
 * ranking on a space's Team page.
 *
 *   pnpm build && node apps/desktop/scripts/teammate-cost-live.mjs
 *
 * Boots the built app quietly on a scratch home with the scripted agent, makes four teammates under stub
 * names, and writes a day of their usage into the scratch realm.db, since a scripted turn costs a fixed
 * tenth of a cent. Then, in light and dark, it reads the Team page's ranking and the first teammate's
 * meter off the screen, each wide and narrow, checks that every figure ends on one edge, and opens the
 * turn that took in most of the day.
 *
 * Rows go to results.json beside the PNGs, in LIVE_OUT_DIR / LIVE_OUT.
 */
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { launchLiveApp, sleep, until } from "./lib/live-app.mjs";
import { daemonToken, tokenProtocols } from "./lib/daemon-token.mjs";
import { setupLiveSpace } from "./lib/onboarding.mjs";

const OUT = process.env.LIVE_OUT_DIR ?? process.env.LIVE_OUT ?? path.join(os.tmpdir(), "realm-teammate-cost-live");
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

const app = await launchLiveApp({
  name: "teammate-cost", inspect: true, timeoutMs: 60_000,
  args: ["--disable-renderer-backgrounding", "--disable-background-timer-throttling", "--disable-backgrounding-occluded-windows"],
});
const { page, main } = app;
const ev = (expr) => page.eval(expr);

const VISIBLE = (sel) => `[...document.querySelectorAll(${JSON.stringify(sel)})].find((e) => e.checkVisibility({ opacityProperty: true, visibilityProperty: true }) && e.getBoundingClientRect().width > 0)`;
const rectOf = (expr) => ev(`(() => { const e = ${expr}; if (!e) return null; const r = e.getBoundingClientRect(); return { x: r.x, y: r.y, width: r.width, height: r.height }; })()`);
const STORE = `(() => { const el = document.querySelector('.app'); const k = Object.keys(el).find((x) => x.startsWith('__reactFiber$'));
  for (let f = el[k]; f; f = f.return) { const v = f.memoizedProps?.value; if (v && typeof v.getState === 'function') return v; } return null; })()`;
const PANE = VISIBLE(".space-page-pane");

const COMPUTER = VISIBLE(".tm-computer");

const size = async (width, height) => {
  await main.eval(`require("electron").BrowserWindow.getAllWindows()[0].setSize(${width}, ${height})`);
  await page.send("Emulation.setDeviceMetricsOverride", { width, height, deviceScaleFactor: 2, mobile: false });
  await sleep(600);
};
/** Each figure's label and value inside a root, and the right edges the values end on. */
const figuresIn = (root) => ev(`(() => { const vs = [...(${root})?.querySelectorAll(".tm-cost-value") ?? []];
  return { values: vs.map((v) => v.textContent), edges: [...new Set(vs.map((v) => Math.round(v.getBoundingClientRect().right * 2) / 2))],
    overflow: (${root}) ? (${root}).scrollWidth - (${root}).clientWidth : null }; })()`);

/** A teammate's day: its chat's turns, oldest first, each the message that woke it and what it added. */
function seed(db, spaceId, team) {
  const now = Date.now();
  const start = new Date(now); start.setHours(0, 0, 0, 0);
  // Spread over the part of today that has passed, so a run just after midnight still lands on today.
  const at = (share) => Math.round(start.getTime() + (now - start.getTime()) * share);
  const event = db.prepare("INSERT INTO session_events (session_id, ts, type, payload_json) VALUES (?, ?, ?, ?)");
  const usage = (session, ts, costUsd, inputTokens, cacheWriteTokens) =>
    event.run(session, ts, "usage", JSON.stringify({ costUsd, inputTokens, outputTokens: 800, numTurns: 1, cacheReadTokens: 200_000, cacheWriteTokens }));
  const env = db.prepare("SELECT environment_id AS id FROM sessions WHERE id = ?").get(team.planner.homeSessionId).id;
  const task = (id, teammate, agentKind, title, cost) => {
    db.prepare(`INSERT INTO sessions (id, space_id, agent_kind, permission_mode, status, title, last_event_seq, created_at, updated_at, teammate_id, teammate_home, dispatched_by_session_id, environment_id)
      VALUES (?, ?, ?, 'default', 'idle', ?, 0, ?, ?, ?, 0, ?, ?)`).run(id, spaceId, agentKind, title, now, now, teammate.id, teammate.homeSessionId, env);
    event.run(id, at(0.5), "user_message", JSON.stringify({ text: title, attachments: [] }));
    if (cost !== null) usage(id, at(0.55), cost, 20_000, 90_000);
    db.prepare("UPDATE sessions SET last_event_seq = (SELECT MAX(seq) FROM session_events WHERE session_id = ?), activity_at = ? WHERE id = ?").run(id, now, id);
  };
  const mate = { from: { sessionId: team.reviewer.homeSessionId, title: "@reviewer", teammateId: team.reviewer.id } };
  const turns = [
    ["Plan the week from the open issues", {}, 0.42, 18_000, 60_000],
    ["From @reviewer: the search change is ready to look at", mate, 0.18, 4_000, 21_000],
    ["Read every open pull request and sort them by risk", {}, 3.1, 120_000, 840_000],
    ["From @reviewer: two comments left on the import change", mate, 0.2, 3_000, 18_000],
    ["Check the inbox and hand out what is new", { scheduled: { scheduleId: "s", title: "Check in" } }, 0.31, 9_000, 44_000],
  ];
  let heavy = 0;
  turns.forEach(([text, extra, cost, input, write], i) => {
    const seq = Number(event.run(team.planner.homeSessionId, at(0.1 + i * 0.15), "user_message", JSON.stringify({ text, attachments: [], ...extra })).lastInsertRowid);
    usage(team.planner.homeSessionId, at(0.12 + i * 0.15), cost, input, write);
    if (cost === 3.1) heavy = seq;
  });
  task("01LIVETASK0000000000000001", team.planner, "fake", "planner - triage the import bugs", 1.84);
  task("01LIVETASK0000000000000002", team.planner, "fake", "planner - write the release notes", 0.66);
  event.run(team.reviewer.homeSessionId, at(0.3), "user_message", JSON.stringify({ text: "Review the search change", attachments: [] }));
  usage(team.reviewer.homeSessionId, at(0.32), 0.94, 12_000, 70_000);
  // An engine that reports no usage: its cost is unknown, and never drawn as nothing.
  task("01LIVETASK0000000000000003", team.builder, "acp:cursor", "builder - tidy the settings page", null);
  return heavy;
}

const TODAY = { planner: "$6.71", reviewer: "$0.94", builder: "not reported", scout: "$0.00" };
const METER = ["$6.71", "$4.21", "$2.50", "5 times", "1.1M tokens"];

try {
  await page.send("Emulation.setFocusEmulationEnabled", { enabled: true });
  await setupLiveSpace(page, "Atlas");
  await page.send("Page.reload");
  await sleep(1000);
  await until(() => ev(`!!document.querySelector(".sidebar") && !document.querySelector(".onboarding")`), 30_000, "the window after a reload");

  const api = rpc(app.ports.server, await daemonToken(app.home));
  await api.ready;
  const space = (await api.call("spaces.list", {}))[0];
  const make = async (name, icon, brief, extra = {}) => {
    const t = await api.call("teammates.create", { spaceId: space.id, agentKind: "fake", name, handle: name.toLowerCase(), icon, brief, ...extra });
    return { ...t, homeSessionId: (await api.call("teammates.home", { id: t.id })).sessionId };
  };
  const team = {
    planner: await make("Planner", { shape: "circle", color: "orange" }, "Keeps the plan and hands out the work.", { lead: true }),
    reviewer: await make("Reviewer", { shape: "hexagon", color: "green" }, "Reads every diff before it ships."),
    builder: await make("Builder", { shape: "circle", color: "blue" }, "Builds what the plan asks for."),
    scout: await make("Scout", { shape: "hexagon", color: "violet" }, "Looks things up before anyone builds them."),
  };
  const db = new DatabaseSync(path.join(app.home, "realm.db"), { timeout: 10_000 });
  const heavySeq = seed(db, space.id, team);
  db.close();
  await ev(`(async () => { await ${STORE}.getState().refreshTeammates(); return true; })()`);

  for (const mode of ["light", "dark"]) {
    await api.call("settings.set", { key: "ui.theme", value: mode });
    await until(() => ev(`document.documentElement.dataset.mode === ${JSON.stringify(mode)}`), 10_000, `${mode} mode`);

    for (const [width, w] of [["wide", 1440], ["narrow", 900]]) {
      await size(w, 1100);
      await ev(`(() => { const s = ${STORE}.getState(); s.openSpacePage(s.activeSpaceId, "team"); return true; })()`);
      const RANK = VISIBLE(".tm-cost-rank");
      await until(() => ev(`!!${RANK} && ${RANK}.getAttribute("aria-busy") !== "true"`), 20_000, "the ranking");
      await sleep(600);
      const names = await ev(`[...${RANK}.querySelectorAll("b")].map((b) => b.textContent)`);
      const seen = await figuresIn(RANK);
      row(`${mode} ${width}: the Team page ranks teammates by cost, one that reported nothing never shown as $0.00`,
        names.join() === "Planner,Reviewer,Builder,Scout" && seen.values.join() === Object.values(TODAY).join() && seen.edges.length === 1 && seen.overflow <= 0, { names, ...seen });
      await ev(`(${RANK}.scrollIntoView({ block: "end" }), true)`);
      await app.screenshot(path.join(OUT, `${mode}-${width}-team-page.png`));
    }

    for (const [width, w] of [["narrow", 1280], ["wide", 2300]]) {
      await size(w, 1100);
      await ev(`(async () => { await ${STORE}.getState().openTeammate(${JSON.stringify(team.planner.id)}); return true; })()`);
      await until(() => ev(`!!${COMPUTER}?.querySelector('.tm-cost:not([aria-busy="true"])')`), 20_000, "the meter");
      await sleep(800);
      const seen = await figuresIn(COMPUTER);
      const isWide = await ev(`${COMPUTER}.hasAttribute("data-wide")`);
      const text = await ev(`${COMPUTER}.querySelector('[aria-label="Cost"]').innerText`);
      row(`${mode} ${width}: the meter on a teammate's computer says what it cost, who woke it and the turn that dwarfed the day`,
        seen.values.join() === METER.join() && seen.edges.length === 1 && seen.overflow <= 0 && isWide === (width === "wide")
          && /2 by you, 2 by teammates, 1 by its clock/.test(text) && /One turn took in 960K of today's 1\.1M tokens/.test(text), { ...seen, isWide, text });
      await ev(`(${COMPUTER}.querySelector('[aria-label="Cost"]').scrollIntoView({ block: "center" }), true)`);
      await app.screenshot(path.join(OUT, `${mode}-${width}-meter.png`));
    }
  }

  await size(1440, 900);
  const heavyRow = await rectOf(`${COMPUTER}.querySelector(".tm-cost-heavy")`);
  await page.send("Input.dispatchMouseEvent", { type: "mouseMoved", x: heavyRow.x + heavyRow.width / 2, y: heavyRow.y + heavyRow.height / 2 });
  await sleep(400);
  await app.screenshot(path.join(OUT, "heavy-turn-hover.png"));
  await ev(`(${COMPUTER}.querySelector(".tm-cost-heavy").click(), true)`);
  const landed = await until(() => ev(`[...document.querySelectorAll(".msg-user")].some((e) => e.textContent.includes("Read every open pull request") && e.getBoundingClientRect().height > 0)`), 15_000, "the turn in the chat").then(() => true, () => false);
  row("the turn that dwarfed the day opens the chat at its message", landed, { heavySeq });
  await app.screenshot(path.join(OUT, "heavy-turn-opened.png"));

  await ev(`(async () => { await ${STORE}.getState().openTeammate(${JSON.stringify(team.scout.id)}); return true; })()`);
  const nothing = await until(() => ev(`${COMPUTER}?.innerText.includes("Scout did nothing today, so it cost nothing.")`), 15_000, "the empty meter").then(() => true, () => false);
  row("a teammate that did nothing is said to have cost nothing", nothing, { nothing });
  await app.screenshot(path.join(OUT, "did-nothing.png"));
  api.close();
} catch (err) {
  row("the check ran to the end", false, String(err?.stack ?? err));
  await app.screenshot(path.join(OUT, "failure.png")).catch(() => {});
} finally {
  await app.stop();
}
