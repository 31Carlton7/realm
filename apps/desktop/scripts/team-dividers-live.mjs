/**
 * Live check and captures for the sidebar Team list's Show dividers and a teammate's Move to group.
 *
 *   pnpm build && node apps/desktop/scripts/team-dividers-live.mjs
 *
 * Boots the built app quietly on a scratch home with the scripted agent and eight stub teammates, none
 * in a group. It checks the list is as before and Show dividers is off, then builds a Lead plus
 * Engineering, Design, Product and Marketing from Move to group alone, turns Show dividers on and
 * reloads. In default light, default dark, and the owner's dark and light (Atomize and One, Sky Canyon,
 * panes at 0), at 280 px and at the 200 px minimum, it shoots the list with the lines off, on, with
 * Engineering folded while Runner needs you, and with a grouped teammate made the Lead; it measures the
 * hairline on the screen against the ground either side (and again with the line removed, the mutant),
 * and where it starts and ends.
 *
 * Rows go to results.json beside the PNGs, in LIVE_OUT_DIR / LIVE_OUT.
 */
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { launchLiveApp, sleep, until } from "./lib/live-app.mjs";
import { daemonToken, tokenProtocols } from "./lib/daemon-token.mjs";
import { setupLiveSpace } from "./lib/onboarding.mjs";

const OUT = process.env.LIVE_OUT_DIR ?? process.env.LIVE_OUT ?? path.join(os.tmpdir(), "realm-team-dividers-live");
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

const work = fs.mkdtempSync(path.join(os.tmpdir(), "realm-team-dividers-"));
const scriptFile = path.join(work, "fake-script.json");
fs.writeFileSync(scriptFile, JSON.stringify([
  { on: "RUNNER needs you", emit: [{ kind: "tool", name: "Bash", needsPermission: true, input: { command: "make deploy" }, result: "deployed" }] },
]));

const W = 1440, H = 900;
const app = await launchLiveApp({
  name: "team-dividers", inspect: true, timeoutMs: 60_000, env: { REALM_FAKE_SCRIPT: scriptFile },
  args: ["--disable-renderer-backgrounding", "--disable-background-timer-throttling", "--disable-backgrounding-occluded-windows"],
});
const { page, main } = app;
const ev = (expr) => page.eval(expr);
const STORE = `(() => { const el = document.querySelector('.app'); const k = Object.keys(el).find((x) => x.startsWith('__reactFiber$'));
  for (let f = el[k]; f; f = f.return) { const v = f.memoizedProps?.value; if (v && typeof v.getState === 'function') return v; } return null; })()`;
const TEAM = `document.querySelector('.sb-team')`;

const dress = async () => {
  await page.send("Emulation.setFocusEmulationEnabled", { enabled: true });
  await page.send("Emulation.setDeviceMetricsOverride", { width: W, height: H, deviceScaleFactor: 2, mobile: false });
  await ev(`(() => { const r = document.documentElement; r.removeAttribute("data-window-inactive");
    new MutationObserver(() => r.hasAttribute("data-window-inactive") && r.removeAttribute("data-window-inactive")).observe(r, { attributes: true }); return true; })()`);
};

/** The Team list's titles in order, its groups, and whether the lines are on. */
const list = () => ev(`(() => { const t = ${TEAM}; return {
  titles: [...t.querySelectorAll('.item-title')].map((x) => x.textContent),
  top: [...t.querySelectorAll('.sb-team-top .item-title')].map((x) => x.textContent),
  groups: [...t.querySelectorAll('.sb-team-group .item-title')].map((x) => x.textContent),
  dividers: t.hasAttribute('data-dividers') }; })()`);

const menuRow = (menu, text) => `[...document.querySelectorAll('[role="menu"][aria-label="${menu}"] [role^="menuitem"]')]
  .find((r) => r.querySelector('.menu-label')?.textContent === ${JSON.stringify(text)})`;
const click = (expr) => ev(`(() => { const el = ${expr}; if (!el) return false; el.click(); return true; })()`);
const pickIn = async (menu, text) => {
  await until(() => ev(`!!(${menuRow(menu, text)})`), 5_000, `"${text}" in the ${menu} menu`);
  await click(menuRow(menu, text));
};
const menusClosed = () => until(() => ev(`document.querySelectorAll('[role="menu"]').length === 0`), 5_000, "the menus closed");

/** A teammate's ··· ▸ Move to group ▸ `group`, read back from the server. */
const moveTo = async (api, t, group) => {
  await click(`document.querySelector('button[aria-label="More for ${t.name}"]')`);
  await pickIn(t.name, "Move to group");
  await pickIn("Move to group", group);
  await menusClosed();
  await until(async () => (await api.call("teammates.get", { id: t.id })).group === group, 10_000, `${t.name} in ${group}`);
};
const headMenu = async () => {
  await click(`${TEAM}.querySelector('button[aria-label="Team options"]')`);
  await until(() => ev(`!!(${menuRow("Team", "Show dividers")})`), 5_000, "the Team menu");
  return ev(`(() => { const r = ${menuRow("Team", "Show dividers")}; return { role: r.getAttribute('role'), checked: r.getAttribute('aria-checked') }; })()`);
};

const shot = async (name) => {
  await ev(`(() => { const r = document.documentElement; r.style.background = r.dataset.mode === "light" ? "#e9e9ec" : "#17181b"; return true; })()`);
  await sleep(300);
  const clip = await ev(`(() => { const s = document.querySelector('.sidebar').getBoundingClientRect(); const t = ${TEAM}.getBoundingClientRect();
    return { x: 0, y: Math.max(0, Math.floor(t.top) - 48), width: Math.ceil(s.right) + 8, height: Math.ceil(t.height) + 120 }; })()`);
  await app.screenshot(path.join(OUT, `${name}.png`), clip);
};

/** Luma of every device pixel in a clip, row by row, decoded in the page from a capture. */
const luma = async (clip) => {
  const { data } = await page.send("Page.captureScreenshot", { format: "png", captureBeyondViewport: false, clip: { ...clip, scale: 1 } });
  return ev(`(async () => { const img = new Image(); img.src = "data:image/png;base64,${data}"; await img.decode();
    const cv = document.createElement("canvas"); cv.width = img.width; cv.height = img.height; const ctx = cv.getContext("2d"); ctx.drawImage(img, 0, 0);
    const px = ctx.getImageData(0, 0, cv.width, cv.height).data; const out = [];
    for (let y = 0; y < cv.height; y++) { const r = []; for (let x = 0; x < cv.width; x++) { const i = (y * cv.width + x) * 4; r.push(0.299 * px[i] + 0.587 * px[i + 1] + 0.114 * px[i + 2]); } out.push(r); }
    return out; })()`);
};

/**
 * The hairline above the first group, read off the screen: the step between its row and the rows four
 * device pixels either side (the mean across its middle), the same with the line removed, and where it
 * starts and ends against the group's own box.
 */
const hairline = async () => {
  const box = await ev(`(() => { const r = ${TEAM}.querySelector('.sb-team-group').getBoundingClientRect(); return { x: r.left, y: r.top, w: r.width }; })()`);
  const clip = { x: Math.round(box.x), y: Math.round(box.y) - 10, width: Math.round(box.w), height: 8 };
  const read = (m, at) => {
    const mid = (r) => { const s = r.slice(40, r.length - 40); return s.reduce((a, b) => a + b, 0) / s.length; };
    const means = m.map(mid);
    const ground = (means[0] + means.at(-1)) / 2;
    let l = at ?? 4;
    if (at === undefined) for (let i = 4; i < means.length - 4; i++) if (Math.abs(means[i] - ground) > Math.abs(means[l] - ground)) l = i;
    const step = Math.min(Math.abs(means[l] - means[l - 4]), Math.abs(means[l] - means[l + 4]));
    return { l, step: +step.toFixed(2), means: means.map((v) => +v.toFixed(1)) };
  };
  const on = await luma(clip);
  const seen = read(on);
  const lit = on[seen.l].map((v, x) => Math.abs(v - (on[seen.l - 4][x] + on[seen.l + 4][x]) / 2) > seen.step / 2);
  const first = lit.indexOf(true), last = lit.lastIndexOf(true);
  const scale = on[0].length / clip.width;
  const inset = { left: +(first / scale + clip.x - box.x).toFixed(1), right: +(box.x + box.w - (clip.x + (last + 1) / scale)).toFixed(1) };
  await ev(`(() => { const st = document.createElement('style'); st.id = 'mutant-line'; st.textContent = '.sb-team-group::after { display: none !important; }'; document.head.appendChild(st); return true; })()`);
  await sleep(250);
  const off = read(await luma(clip), seen.l);
  await ev(`(() => { document.getElementById('mutant-line').remove(); return true; })()`);
  await sleep(200);
  const tokens = await ev(`(() => { const s = getComputedStyle(${TEAM}.querySelector('.sb-team-group'), '::after'); return { bg: s.backgroundColor, height: s.height, left: s.left, right: s.right }; })()`);
  return { on: seen.step, off: off.step, inset, tokens, rows: seen.means };
};

/** A folded group's caption, caret and amber dot: their boxes, and whether the words are cut. */
const folded = (name) => ev(`(() => { const g = [...${TEAM}.querySelectorAll('.sb-team-group')].find((x) => x.querySelector('.item-title')?.textContent === ${JSON.stringify(name)});
  if (!g) return null; const b = (el) => { if (!el) return null; const r = el.getBoundingClientRect(); return { l: Math.round(r.left), r: Math.round(r.right), w: Math.round(r.width) }; };
  const title = g.querySelector('.item-title'), caret = g.querySelector('.sb-caret'), dot = g.querySelector('.status-dot[data-status="waiting_permission"]');
  return { group: b(g), title: b(title), caret: b(caret), dot: b(dot), cut: title.scrollWidth > title.clientWidth,
    caretShown: caret ? getComputedStyle(caret).opacity === "1" : false, line: getComputedStyle(g, '::after').content !== "none" && getComputedStyle(g, '::after').content !== "normal",
    members: g.nextElementSibling?.classList.contains('sb-team-members') ?? false }; })()`);

const ATOMIZE = { id: "atomize-color-theme", label: "Atomize", mode: "dark", seed: { bg: "#282c34", ink: "#abb2bf", accent: "#6494ed", green: "#43d08a", orange: "#e0c285", red: "#ff6347",
  syntax: { comment: "#5c6370", keyword: "#c678dd", string: "#98c379", number: "#d19a66", title: "#61afef", type: "#e5c07b", attr: "#e06c75" } }, source: { file: "Atomize-color-theme.json", derived: [] } };
const HIS = { "ui.themeName.dark": ATOMIZE.id, "ui.themeName.light": "one", "ui.background": "sky-canyon", "ui.paneAlpha": 0 };
/** What a fresh home boots with (DEFAULT_SELECTION, DEFAULT_BACKGROUND, DEFAULT_PANE_ALPHA), put back for the default looks. */
const DEFAULTS = { "ui.themeName.dark": "realm", "ui.themeName.light": "codex", "ui.background": "wave", "ui.paneAlpha": 0 };
const LOOKS = [
  ["default-light", { "ui.theme": "light" }],
  ["default-dark", { "ui.theme": "dark" }],
  ["his-dark", { ...HIS, "ui.theme": "dark" }],
  ["his-light", { ...HIS, "ui.theme": "light" }],
];
const WIDTHS = [280, 200];

let api;
try {
  await page.send("Emulation.setFocusEmulationEnabled", { enabled: true });
  await main.eval(`require("electron").BrowserWindow.getAllWindows()[0].setSize(${W}, ${H})`);
  await setupLiveSpace(page, "Atlas");
  fs.mkdirSync(path.join(app.home, "themes"), { recursive: true });
  fs.writeFileSync(path.join(app.home, "themes", `${ATOMIZE.id}.json`), JSON.stringify(ATOMIZE, null, 2));
  api = rpc(app.ports.server, await daemonToken(app.home));
  await api.ready;
  const [space] = await api.call("spaces.list", {});

  const make = (name, color, extra = {}) => api.call("teammates.create", { spaceId: space.id, agentKind: "fake", name, handle: name.toLowerCase(), brief: "", icon: { shape: "circle", color }, ...extra });
  const team = {};
  for (const [name, color, extra] of [["Planner", "orange", { lead: true }], ["Builder", "blue"], ["Runner", "teal"], ["Checker", "violet"],
    ["Painter", "pink"], ["Sketcher", "green"], ["Scout", "graphite"], ["Writer", "red"]]) team[name] = await make(name, color, extra);
  await api.call("teammates.message", { id: team.Runner.id, text: "RUNNER needs you" });
  await until(async () => (await api.call("teammates.get", { id: team.Runner.id })).state === "needs-you", 30_000, "Runner waiting on a permission");

  await page.send("Page.reload", {});
  await until(() => ev(`!!document.querySelector('.sb-teammate') && !document.querySelector('.onboarding')`), 30_000, "the team after a reload");
  await dress();
  await ev(`(() => { window.realm?.motion?.set?.("off"); return true; })()`);
  await sleep(1000);

  // 1. No groups: the list as before, and Show dividers off.
  const before = await list();
  const head = await headMenu();
  row("with no groups the list is one run under the Lead, with no captions or lines",
    before.groups.length === 0 && before.titles[0] === "Planner" && before.titles.length === 8 && !before.dividers, before);
  row("Show dividers is an unticked checkbox row in the Team menu", head.role === "menuitemcheckbox" && head.checked === "false", head);
  await ev(`(() => { document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true })); return true; })()`);
  await menusClosed();

  // 2. The groups from Move to group alone, then the lines on, then a reload.
  for (const [name, group] of [["Builder", "Engineering"], ["Runner", "Engineering"], ["Checker", "Engineering"], ["Painter", "Design"], ["Sketcher", "Design"],
    ["Scout", "Product"], ["Writer", "Marketing"]]) await moveTo(api, team[name], group);
  await sleep(500);
  const grouped = await list();
  row("Move to group alone builds the Lead and four groups, each teammate last in its group",
    JSON.stringify(grouped.titles) === JSON.stringify(["Planner", "Engineering", "Builder", "Runner", "Checker", "Design", "Painter", "Sketcher", "Product", "Scout", "Marketing", "Writer"]), grouped);
  const shootAll = async (phase, measure) => {
    for (const [look, settings] of LOOKS) {
      for (const [key, value] of Object.entries({ ...(look.startsWith("his") ? HIS : DEFAULTS), ...settings })) await api.call("settings.set", { key, value });
      await until(() => ev(`document.documentElement.dataset.mode === ${JSON.stringify(settings["ui.theme"])}`), 10_000, `${look} mode`);
      await sleep(800);
      for (const width of WIDTHS) {
        await ev(`(async () => { await ${STORE}.getState().setSidebarWidth(${width}); return true; })()`);
        await sleep(400);
        await measure?.(`${look} ${width}px`);
        await shot(`${look}-${width}-${phase}`);
        await ev(`(() => { document.documentElement.style.background = ""; return true; })()`);
      }
    }
  };
  await shootAll("off");

  const offRow = await headMenu();
  await pickIn("Team", "Show dividers");
  await menusClosed();
  await until(() => ev(`${TEAM}.hasAttribute('data-dividers')`), 5_000, "the lines on");
  await page.send("Page.reload", {});
  await until(() => ev(`!!document.querySelector('.sb-teammate')`), 30_000, "the team after a reload");
  await dress();
  await sleep(1000);
  const kept = await api.call("settings.get", { key: "ui.sidebarTeamDividers" }).then((r) => r?.value, (e) => String(e));
  const onRow = await headMenu();
  await ev(`(() => { document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true })); return true; })()`);
  await menusClosed();
  row("Show dividers turns the lines on and they are still on after a reload",
    offRow.checked === "false" && onRow.checked === "true" && kept === true && (await list()).dividers, { offRow, onRow, kept });

  // 5. The hairline on the screen, in every look and width.
  await shootAll("on", async (at) => {
    const line = await hairline();
    row(`${at}: the hairline reads against the ground either side, and removing it takes the step away`, line.on >= 1.5 && line.off < 0.5, line);
    row(`${at}: the hairline is inset 10 px at both ends`, Math.abs(line.inset.left - 10) <= 1 && Math.abs(line.inset.right - 10) <= 1, line.inset);
  });

  // 3. Engineering folded while Runner needs it: line, caption, caret and amber dot.
  await click(`[...${TEAM}.querySelectorAll('.sb-team-group .sb-caption')].find((b) => b.querySelector('.item-title').textContent === "Engineering")`);
  await until(() => ev(`![...${TEAM}.querySelectorAll('.item-title')].some((x) => x.textContent === "Builder")`), 5_000, "Engineering folded");
  await shootAll("folded", async (at) => {
    const f = await folded("Engineering");
    row(`${at}: a folded group keeps its line, caption, caret and amber dot, all inside the row`,
      !!f && f.line && f.caretShown && !!f.dot && !f.members && !f.cut && f.title.r <= f.caret.l && f.caret.r <= f.dot.l && f.dot.r <= f.group.r - 8, f);
  });
  await click(`[...${TEAM}.querySelectorAll('.sb-team-group .sb-caption')].find((b) => b.querySelector('.item-title').textContent === "Engineering")`);
  await until(() => ev(`[...${TEAM}.querySelectorAll('.item-title')].some((x) => x.textContent === "Builder")`), 5_000, "Engineering open");

  // 4. A grouped teammate made the Lead goes to the top, above the first line.
  await click(`document.querySelector('button[aria-label="More for Builder"]')`);
  await pickIn("Builder", "Make Lead");
  await menusClosed();
  await until(async () => (await list()).titles[0] === "Builder", 10_000, "Builder on top");
  const lead = await list();
  const above = await ev(`(() => { const top = ${TEAM}.querySelector('.sb-team-top').getBoundingClientRect(); const g = ${TEAM}.querySelector('.sb-team-group').getBoundingClientRect();
    return { topBottom: Math.round(top.bottom), lineAt: Math.round(g.top - 6) }; })()`);
  row("a grouped teammate made the Lead stands first, above the first line, and keeps its group",
    lead.top[0] === "Builder" && above.topBottom <= above.lineAt && (await api.call("teammates.get", { id: team.Builder.id })).group === "Engineering", { lead, above });
  await shootAll("lead");
} catch (err) {
  row("the check ran to the end", false, String(err?.stack ?? err));
  await app.screenshot(path.join(OUT, "failure.png")).catch(() => {});
} finally {
  api?.close();
  await app.stop();
  fs.rmSync(work, { recursive: true, force: true });
}
