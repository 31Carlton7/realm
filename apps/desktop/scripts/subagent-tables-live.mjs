/**
 * Live check and captures: rendered tables in a transcript, in Expand's sheet and in a document, and
 * the sub-agent viewer's "Nothing left to show" view with its "Back to sub-agents" button.
 *
 *   pnpm build && node apps/desktop/scripts/subagent-tables-live.mjs
 *
 * Boots the built app quietly on a scratch home with the scripted agent standing in for Claude. The
 * empty view is for a launching call the transcript no longer holds, which a short run never reaches,
 * so the check puts that state into the window's store: the launching call is moved out of the held
 * turns and kept only in the list of earlier agents. Rows
 * go to results.json and the PNGs beside it, in LIVE_OUT_DIR / LIVE_OUT.
 */
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { daemonToken, tokenProtocols } from "./lib/daemon-token.mjs";
import { launchLiveApp, sleep, until } from "./lib/live-app.mjs";
import { setupLiveSpace } from "./lib/onboarding.mjs";
import { openSideTool } from "./lib/side-tools.mjs";

const OUT = process.env.LIVE_OUT_DIR ?? process.env.LIVE_OUT ?? path.join(os.tmpdir(), "realm-subagent-tables-live");
fs.mkdirSync(OUT, { recursive: true });
const TABLES = "Sync options";
const AGENTS = "Policy audit";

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

const table = (head, body) => [head, head.map(() => "---"), ...body].map((cells) => `| ${cells.join(" | ")} |`).join("\n");
const SMALL = table(["Option", "Setup", "Offline", "Monthly cost"], [
  ["Local SQLite", "Minutes", "Yes", "$0"],
  ["Hosted Postgres", "An hour", "No", "$25"],
  ["Object storage", "An hour", "Partly", "$5"],
  ["Peer to peer", "A day", "Yes", "$0"],
  ["Managed search", "An afternoon", "No", "$40"],
]);
const REGIONS = ["Oregon", "Virginia", "Ireland", "Frankfurt", "Tokyo", "Sydney"];
const WIDE = table(["Run", "Region", "Started", "Duration", "Rows copied", "Rows skipped", "Slowest table", "Peak memory", "Retries", "Outcome"],
  Array.from({ length: 24 }, (_, i) => [`Run ${i + 1}`, REGIONS[i % REGIONS.length], `${String(8 + (i % 12)).padStart(2, "0")}:15 UTC`, `${3 + (i % 7)} min`,
    `${12_000 + i * 731}`, `${i % 5}`, "session events", `${210 + i * 3} MB`, `${i % 3}`, "Completed"]));

const scratch = fs.mkdtempSync(path.join(os.tmpdir(), "realm-subagent-tables-script-"));
const script = path.join(scratch, "script.json");
fs.writeFileSync(script, JSON.stringify([
  { on: "Compare the sync options", emit: [{ kind: "text", text: `Here are the options side by side.\n\n${SMALL}\n\nAnd every trial run so far.\n\n${WIDE}\n\nLocal SQLite is the one I would start with.` }] },
  { on: "Audit the policies page", emit: [
    { kind: "tool", name: "Task", input: { description: "Check the policies page", prompt: "Read what the policies page left on disk.", subagent_type: "Explore" }, result: "The page renders; two rules are unsaved." },
    { kind: "text", text: "The page renders, and two rules are unsaved." },
  ] },
]));

const app = await launchLiveApp({
  name: "subagent-tables",
  env: { REALM_FAKE_STANDS_IN: "claude,codex", REALM_FAKE_SCRIPT: script, REALM_HTML_MENUS: "1" },
  args: ["--disable-backgrounding-occluded-windows", "--disable-renderer-backgrounding", "--disable-background-timer-throttling"],
});
const page = app.page;

const mouse = async (type, x, y, extra = {}) => page.send("Input.dispatchMouseEvent", { type, x, y, ...extra });
const park = async () => { await mouse("mouseMoved", 720, 860); await sleep(500); };
const clickAt = async (r) => {
  const x = r.x + r.width / 2, y = r.y + r.height / 2;
  await mouse("mouseMoved", x, y);
  await mouse("mousePressed", x, y, { button: "left", clickCount: 1 });
  await mouse("mouseReleased", x, y, { button: "left", clickCount: 1 });
};
const rectOf = (expr) => page.eval(`(() => { const e = ${expr}; if (!e) return null; const r = e.getBoundingClientRect(); return { x: r.x, y: r.y, width: r.width, height: r.height }; })()`);
let height = 900;
const resize = async (to) => { height = to; await page.send("Emulation.setDeviceMetricsOverride", { width: 1440, height: to, deviceScaleFactor: 2, mobile: false }); await sleep(500); };
const around = (r, margin) => {
  const x = Math.max(0, r.x - margin), y = Math.max(0, r.y - margin);
  return { x, y, width: Math.min(1440 - x, r.x + r.width + margin - x), height: Math.min(height - y, r.y + r.height + margin - y) };
};
const pressEscape = async () => {
  for (const type of ["rawKeyDown", "keyUp"]) await page.send("Input.dispatchKeyEvent", { type, key: "Escape", code: "Escape", windowsVirtualKeyCode: 27, nativeVirtualKeyCode: 27 });
};

/** The window's material is not in the DOM, so the root is painted with a plain ground for the capture. */
async function shot(file, clip) {
  await page.eval(`(() => { const r = document.documentElement; r.style.background = r.dataset.mode === "light" ? "#e9e9ec" : "#17181b"; return true; })()`);
  await app.screenshot(path.join(OUT, file), clip);
  await page.eval(`(() => { document.documentElement.style.background = ""; return true; })()`);
  console.log(`SHOT ${file}`);
}

/** The app's store, found through React's fiber on the root. */
const STORE = `(() => {
  const el = document.querySelector('#root > *') ?? document.querySelector('#root');
  const key = Object.keys(el).find((k) => k.startsWith('__reactFiber$'));
  for (let f = key ? el[key] : null; f; f = f.return) {
    const v = f.memoizedProps?.value;
    if (v && typeof v.getState === 'function' && typeof v.subscribe === 'function' && 'activeProfileId' in v.getState()) return v;
  }
  return null; })()`;

const openRow = async (title) => {
  await until(() => page.eval(`(() => { const r = [...document.querySelectorAll('.item-list .item-row')].find((b) => b.textContent.includes(${JSON.stringify(title)})); if (!r) return false; r.click(); return true; })()`), 20_000, `the ${title} row`);
  await until(() => page.eval(`[...document.querySelectorAll('.panel-bar .panel-title')].some((t) => t.textContent === ${JSON.stringify(title)})`), 20_000, `the ${title} pane`);
  await sleep(800);
};

/** The nth table frame under `scope`, brought to the middle of its scroller. */
const FRAME = (scope, n) => `document.querySelectorAll(${JSON.stringify(`${scope} .md-table-frame`)})[${n}]`;
const bring = async (scope, n) => { await page.eval(`(() => { ${FRAME(scope, n)}.scrollIntoView({ block: "center" }); return true; })()`); await sleep(700); };

const tableLook = (scope, n) => page.eval(`(() => { const f = ${FRAME(scope, n)}; const tools = f.querySelector('.md-table-tools'), card = f.querySelector('.md-table');
  const body = [...card.querySelectorAll('tr')].filter((tr) => tr.querySelector(':scope > td'));
  const bg = (e) => getComputedStyle(e).backgroundColor;
  return { toolsBottom: Math.round(tools.getBoundingClientRect().bottom), cardTop: Math.round(card.getBoundingClientRect().top), toolsOpacity: getComputedStyle(tools).opacity,
    toolsInCard: !!card.querySelector('.md-table-tools'), row1: bg(body[0].querySelector('td')), row2: bg(body[1].querySelector('td')), cardFace: bg(card) }; })()`);

/** One table at rest and under the pointer, with its toolbar over the card. */
async function tableShots(mode, scope, where) {
  await bring(scope, 0);
  await park();
  await shot(`${mode}-table-${where}-rest.png`, around(await rectOf(FRAME(scope, 0)), 16));
  const card = await rectOf(`${FRAME(scope, 0)}.querySelector('.md-table')`);
  await mouse("mouseMoved", card.x + card.width / 2, card.y + card.height / 2);
  await sleep(700);
  const look = await tableLook(scope, 0);
  row(`${mode} ${where}: the toolbar shows in a row over the card, outside it`, look.toolsOpacity === "1" && !look.toolsInCard && look.toolsBottom <= look.cardTop, look);
  row(`${mode} ${where}: every other body row carries a stripe`, look.row1 !== look.row2, { row1: look.row1, row2: look.row2 });
  await shot(`${mode}-table-${where}-hover.png`, around(await rectOf(FRAME(scope, 0)), 16));
}

try {
  await setupLiveSpace(page, "Realm");
  // The first-run sidebar stays until the window is drawn again.
  await page.eval("location.reload()").catch(() => {});
  await until(() => page.eval(`!!document.querySelector(".sb-list") && !document.querySelector(".onboarding")`).catch(() => false), 20_000, "the ordinary sidebar");
  await resize(900);
  await page.send("Emulation.setFocusEmulationEnabled", { enabled: true });
  await page.send("Emulation.setEmulatedMedia", { features: [{ name: "prefers-reduced-transparency", value: "no-preference" }] });
  await page.eval(`(() => { const r = document.documentElement; r.removeAttribute("data-window-inactive");
    new MutationObserver(() => r.hasAttribute("data-window-inactive") && r.removeAttribute("data-window-inactive")).observe(r, { attributes: true, attributeFilter: ["data-window-inactive"] }); return true; })()`);

  const api = rpc(app.ports.server, await daemonToken(app.home));
  await api.ready;
  const [space] = await api.call("spaces.list", {});
  await api.call("agents.probe", { force: false });
  const create = async (title) => (await api.call("sessions.create", { spaceId: space.id, agentKind: "claude", model: "claude-opus-5-5", title, permissionMode: "default" })).session.id;

  const agents = await create(AGENTS);
  await openRow(AGENTS);
  await api.call("sessions.send", { id: agents, text: "Audit the policies page.", attachments: [], mentions: [] });
  await until(() => page.eval(`/two rules are unsaved/.test(document.body.textContent)`), 30_000, "the lead's reply");

  const tables = await create(TABLES);
  await openRow(TABLES);
  await api.call("sessions.send", { id: tables, text: "Compare the sync options.", attachments: [], mentions: [] });
  await until(() => page.eval(`document.querySelectorAll('.transcript-col .md-table-frame').length >= 2`), 30_000, "two tables");

  const { root } = await api.call("documents.spaceRoot", { spaceId: space.id });
  fs.writeFileSync(path.join(root, "sync-options.md"), `# Sync options\n\n${SMALL}\n\nLocal SQLite is the one to start with.\n`);

  for (const mode of ["light", "dark"]) {
    await api.call("settings.set", { key: "ui.theme", value: mode });
    await until(() => page.eval(`document.documentElement.dataset.mode === ${JSON.stringify(mode)}`), 10_000, `${mode} mode`);
    await openRow(TABLES);

    await tableShots(mode, ".transcript-col", "transcript");
    await shot(`${mode}-transcript-window.png`);

    /* Expand's sheet. */
    await clickAt(await rectOf(`${FRAME(".transcript-col", 0)}.querySelector('[data-table-tool=expand]')`));
    await until(() => page.eval(`!!document.querySelector('.md-table-expanded')`), 8_000, "the expanded table");
    await park();
    await sleep(700);
    await shot(`${mode}-table-expanded.png`);
    await pressEscape();
    await until(() => page.eval(`!document.querySelector('.md-table-expanded')`), 5_000, "the sheet closed");

    /* Classic bars, as a Mac with a mouse draws them: under the pinned head, short of the curve. The
       window is made taller so the long table's foot stands clear of the prompter. */
    await resize(1300);
    await bring(".transcript-col", 1);
    const SCROLL = `${FRAME(".transcript-col", 1)}.querySelector('.md-scroll')`;
    const scroll = await rectOf(SCROLL);
    await mouse("mouseMoved", scroll.x + scroll.width / 2, scroll.y + scroll.height / 2);
    // Rebuilt under the pointer, so the bars are drawn in their hovered state.
    const overlay = await page.eval(`(() => { const r = document.documentElement; const was = r.hasAttribute("data-overlay-scrollbars"); r.removeAttribute("data-overlay-scrollbars");
      const s = ${SCROLL}; s.style.display = "none"; void s.offsetHeight; s.style.display = ""; s.scrollTop = 90; s.scrollLeft = 80; return was; })()`);
    await sleep(400);
    await mouse("mouseMoved", scroll.x + scroll.width / 2 + 3, scroll.y + scroll.height / 2 + 3);
    await sleep(700);
    const bars = await page.eval(`(() => { const s = ${SCROLL};
      return { barWidth: s.offsetWidth - s.clientWidth, barHeight: s.offsetHeight - s.clientHeight, scrolls: { x: s.scrollWidth > s.clientWidth, y: s.scrollHeight > s.clientHeight },
        hovered: s.matches(':hover'), thumb: getComputedStyle(s, "::-webkit-scrollbar-thumb").backgroundColor }; })()`);
    row(`${mode}: a classic bar on a long wide table is 8px both ways`, bars.barWidth === 8 && bars.barHeight === 8, { ...bars, runnerHadOverlayBars: overlay });
    const frame = await rectOf(FRAME(".transcript-col", 1));
    await shot(`${mode}-table-classic-scrollbars.png`, around(frame, 16));
    await shot(`${mode}-table-classic-scrollbars-corner.png`, { x: frame.x + frame.width - 220, y: frame.y + frame.height - 130, width: 232, height: 142 });
    if (overlay) await page.eval(`(() => { document.documentElement.setAttribute("data-overlay-scrollbars", ""); return true; })()`);
    await park();
    await resize(900);

    /* The same table in a document. */
    if (!(await page.eval(`!!document.querySelector('.documents-pane')`))) await openSideTool(page, TABLES, "Documents");
    await until(() => page.eval(`!!document.querySelector('.documents-pane')`), 15_000, "the documents pane");
    await api.call("documents.openPath", { spaceId: space.id, path: "sync-options.md" });
    await until(() => page.eval(`!!document.querySelector('.documents-rich-surface .md-table-frame')`), 20_000, "the document's table");
    await sleep(800);
    await tableShots(mode, ".documents-rich-surface", "document");
    await park();

    /* The sub-agent viewer with nothing left to draw. */
    await openRow(AGENTS);
    await page.eval(`(() => { const store = ${STORE}; const s = store.getState(); const held = s.transcripts[${JSON.stringify(agents)}];
      const launch = held.t.blocks.find((b) => b.kind === "tool" && b.name === "Task");
      if (launch) store.setState({ transcripts: { ...s.transcripts, [${JSON.stringify(agents)}]: { ...held, t: { ...held.t, blocks: held.t.blocks.filter((b) => b !== launch), earlierAgents: [launch] } } } });
      const id = (launch ?? store.getState().transcripts[${JSON.stringify(agents)}].t.earlierAgents[0]).toolUseId;
      void store.getState().openAgentsTab(${JSON.stringify(agents)}, { childId: id }); return true; })()`);
    const BACK = `[...document.querySelectorAll('.subagent-view .empty-state button')].find((b) => b.textContent === "Back to sub-agents")`;
    await until(() => page.eval(`!!(${BACK})`), 15_000, "the empty view");
    await park();
    await sleep(700);
    const back = await page.eval(`(() => { const b = ${BACK}, s = getComputedStyle(b); return { className: b.className, background: s.backgroundColor, color: s.color, heading: b.closest('.empty-state').textContent }; })()`);
    row(`${mode}: "Back to sub-agents" is the primary button`, /\bbtn\b/.test(back.className) && /\bprimary\b/.test(back.className), back);
    await shot(`${mode}-subagent-empty-window.png`);
    await shot(`${mode}-subagent-empty-view.png`, around(await rectOf(`document.querySelector('.subagent-view')`), 0));
    await clickAt(await rectOf(BACK));
    const left = await until(() => page.eval(`!document.querySelector('.subagent-view')`), 8_000, "the list").catch(() => false);
    row(`${mode}: the button goes back to the list of sub-agents`, left === true, left);
  }
  api.close();
} catch (err) {
  row("the check ran to its end", false, String(err?.stack ?? err));
  await shot("failure.png").catch(() => {});
} finally {
  await app.stop();
  fs.rmSync(scratch, { recursive: true, force: true });
}
