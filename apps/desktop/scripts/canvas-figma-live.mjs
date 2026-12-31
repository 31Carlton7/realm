/**
 * Live check: bringing a Figma file onto a board (Boards K4c) in the built app, on a scratch home,
 * against a fake Figma on this machine with a made-up file. No real Figma, token or Keychain: the
 * server takes the fake through `REALM_FAKE_FIGMA`, which only a harness server honours.
 *
 *   pnpm build && node apps/desktop/scripts/canvas-figma-live.mjs
 *
 * Rows:
 *   connect   a token the fake refuses says so in a status row; the right one connects, as the fake's handle
 *   paste     a figma.com link pasted onto the board opens the sheet with the link in it and the file's picks
 *   working   the job's step and count show in the sheet; closed, the Library's row shows them and opens it again
 *   waiting   when Figma asks Realm to wait, the sheet says until when
 *   done      Done selects the new screen and brings it into view; one ⌘Z takes it back off
 *   kept      a component changed here comes back as "Kept as you changed it"; Take Figma's writes Figma's over it
 *   picture   a component that does not look like Figma's picture of it is under "Came in as Figma's picture", with why
 *   done list a second made-up file: a missing font used by three components is one row, the one that does not
 *             match says how many variants and which differed most, a hidden layer is said once, and every part
 *             is named by Figma's name without emoji or version, in the list and on the Library's tiles
 *   library   the library says Figma beside its name, with the file in its title text
 *   again     a component kept because it was changed here is offered again; with Figma's taken, nothing has changed
 *   alone     Get the latest for one card keeps its button linked to the library's component
 *   fills     the screen fills its card edge to edge, with nothing to scroll
 *   refused   a prototype link is refused in a status row
 *   token     the token reached the fake only in its header, and is in no file the board or the library holds
 *   errors    no renderer errors
 * Pictures of each state, an error and the panel, in One light and Atomize, wide and narrow, go to
 * LIVE_OUT_DIR / LIVE_OUT with results.json.
 */
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { daemonToken, tokenProtocols } from "./lib/daemon-token.mjs";
import { cdp, launchLiveApp, sleep, until } from "./lib/live-app.mjs";
import { setupLiveSpace } from "./lib/onboarding.mjs";

const outs = [...new Set([process.env.LIVE_OUT_DIR, process.env.LIVE_OUT].filter(Boolean))];
if (outs.length === 0) outs.push(path.join(os.tmpdir(), "realm-canvas-figma-live"));
for (const dir of outs) fs.mkdirSync(dir, { recursive: true });
const js = (v) => JSON.stringify(v);
const rows = [];
const write = () => { for (const dir of outs) fs.writeFileSync(path.join(dir, "results.json"), JSON.stringify(rows, null, 2)); };
const row = (name, pass, observed) => {
  rows.push({ name, pass, observed });
  if (!pass) process.exitCode = 1;
  console.log(`${pass ? "PASS" : "FAIL"} ${name} ${js(observed)}`);
  write();
};

function rpc(port, token) {
  const ws = new WebSocket(`ws://127.0.0.1:${port}`, tokenProtocols(token));
  let id = 0;
  const pending = new Map();
  const ready = new Promise((res) => ws.addEventListener("open", res));
  ws.addEventListener("message", (m) => { const msg = JSON.parse(m.data); if (msg.id !== undefined) pending.get(String(msg.id))?.(msg); });
  return {
    ready,
    call: (method, params) => new Promise((res, rej) => {
      const i = String(++id);
      pending.set(i, (msg) => (msg.ok ? res(msg.result) : rej(new Error(`${method}: ${msg.error?.message}`))));
      ws.send(JSON.stringify({ id: i, method, params }));
    }),
    close: () => ws.close(),
  };
}

/* ── The fake Figma: a made-up kit of a button set, a chip and one screen ──────────────────────── */

const TOKEN = "figd_live-check-made-up-0123456789";
const KEY = "LiveCheckFileKey0123";
const LINK = `https://www.figma.com/design/${KEY}/Habit-Kit?node-id=3-1`;
/** A 2×2 PNG, so a fill fetched is a real picture. */
const PNG = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAIAAAACCAIAAAD91JpzAAAAFklEQVR4nGNk+M/AwMDAxMDAwMDAAAAU9QEDmgsGyQAAAABJRU5ErkJggg==", "base64");
const SVG = '<svg xmlns="http://www.w3.org/2000/svg" width="16" height="16"><path d="M0 0h16v16z" fill="#fff"/></svg>';
const box = (x, y, width, height) => ({ x, y, width, height });
const solid = (r, g, b) => ({ type: "SOLID", color: { r, g, b, a: 1 } });
const frame = (id, name, b, extra = {}) => ({ id, name, type: "FRAME", absoluteBoundingBox: b, fills: [], strokes: [], effects: [], ...extra });
const text = (id, name, chars, b, size, weight, fill) => ({ id, name, type: "TEXT", characters: chars, absoluteBoundingBox: b, fills: [fill],
  style: { fontFamily: "Inter", fontWeight: weight, fontSize: size, lineHeightPx: Math.round(size * 1.3), textAutoResize: "WIDTH_AND_HEIGHT" } });
const variant = (id, name, x, fill) => frame(id, name, box(x, 0, 120, 40), {
  type: "COMPONENT", fills: [fill], cornerRadius: 10,
  children: [{ ...text(`${id}1`, "Label", "Start", box(x + 36, 10, 48, 20), 15, 600, solid(1, 1, 1)), componentPropertyReferences: { characters: "Label#1:0" } }],
});
const SET = { id: "1:1", name: "Push Button", type: "COMPONENT_SET", absoluteBoundingBox: box(0, 0, 400, 40),
  componentPropertyDefinitions: { State: { type: "VARIANT", variantOptions: ["Rest", "Pressed"] }, "Label#1:0": { type: "TEXT", defaultValue: "Start" } },
  children: [variant("1:2", "State=Rest", 0, solid(0.04, 0.52, 1)), variant("1:3", "State=Pressed", 200, solid(0.02, 0.36, 0.8))] };
const CHIP = frame("2:1", "Streak Chip", box(0, 100, 96, 28), { type: "COMPONENT", fills: [solid(0.9, 0.95, 1)], cornerRadius: 14,
  children: [text("2:2", "Days", "12 days", box(14, 105, 68, 18), 13, 500, solid(0.04, 0.4, 0.9))] });
const HOME = frame("3:1", "Today", box(1000, 0, 390, 844), { fills: [solid(0.95, 0.95, 0.97)], children: [
  text("3:2", "Title", "Today", box(1020, 96, 200, 40), 34, 700, solid(0.11, 0.11, 0.12)),
  frame("3:3", "Start", box(1020, 160, 120, 40), { type: "INSTANCE", componentId: "1:2", componentProperties: { State: { type: "VARIANT", value: "Rest" }, "Label#1:0": { type: "TEXT", value: "Start" } } }),
  frame("3:4", "Photo", box(1020, 230, 350, 200), { fills: [{ type: "IMAGE", imageRef: "abcdef0123456789", scaleMode: "FILL" }], cornerRadius: 16 }),
] });
const META = {
  components: { "1:2": { key: "k-rest", name: "State=Rest", componentSetId: "1:1" }, "1:3": { key: "k-pressed", name: "State=Pressed", componentSetId: "1:1" }, "2:1": { key: "k-chip", name: "Streak Chip" } },
  componentSets: { "1:1": { key: "k-button", name: "Push Button" } },
};
const NODES = { "1:1": { document: SET, ...META }, "2:1": { document: CHIP, ...META }, "3:1": { document: HOME, ...META } };
const FILE = { name: "Habit Kit", version: "42", lastModified: "2026-12-30T00:00:00Z", ...META, document: { children: [
  { id: "0:1", name: "Components", type: "CANVAS", children: [{ id: "1:1", name: "Push Button", type: "COMPONENT_SET", absoluteBoundingBox: box(0, 0, 400, 40) }, { id: "2:1", name: "Streak Chip", type: "COMPONENT", absoluteBoundingBox: box(0, 100, 96, 28) }] },
  { id: "0:2", name: "Screens", type: "CANVAS", children: [{ id: "3:1", name: "Today", type: "FRAME", absoluteBoundingBox: box(1000, 0, 390, 844) }] },
] } };

/*
 * A second made-up file for the Done list: three components whose icon is set in a font no computer has,
 * one of them with a layer hidden in Figma that a property turns on, and one Figma has since redrawn.
 * Their names carry the emoji, paths, dots and version numbers a real kit's do.
 */
const KEY2 = "LiveCheckDoneKey01234";
const LINK2 = `https://www.figma.com/design/${KEY2}/Made-Up-Kit`;
const glyph = (id, x, y) => ({ id, name: "Icon", type: "TEXT", characters: "!", absoluteBoundingBox: box(x, y, 16, 16), fills: [solid(1, 1, 1)],
  style: { fontFamily: "Glyph Icons", fontWeight: 400, fontSize: 14, lineHeightPx: 16, textAutoResize: "WIDTH_AND_HEIGHT" } });
const ALERT_D = frame("11:1", "🖥 Desktop / 1.0 Alert", box(0, 0, 160, 40), { type: "COMPONENT", fills: [solid(0.95, 0.45, 0.2)], children: [glyph("11:2", 12, 12)] });
const ALERT_M = frame("12:1", "📱 Mobile / 1.0 Alert", box(0, 100, 160, 40), { type: "COMPONENT", fills: [solid(0.2, 0.55, 0.95)], children: [glyph("12:2", 12, 112)] });
const TAB = frame("13:1", ".Ghost / _tab_item", box(0, 200, 120, 32), {
  type: "COMPONENT", fills: [solid(0.3, 0.3, 0.35)],
  componentPropertyDefinitions: { "Show dot#1:1": { type: "BOOLEAN", defaultValue: false } },
  children: [glyph("13:2", 8, 208), frame("13:3", "Dot", box(96, 208, 16, 16), { visible: false, componentPropertyReferences: { visible: "Show dot#1:1" }, children: [glyph("13:4", 96, 208)] })],
});
const BADGE = frame("14:1", "1.2 Badge", box(0, 300, 80, 24), { type: "COMPONENT", fills: [solid(0.1, 0.7, 0.4)] });
/** Figma draws no picture of a hidden layer. */
const HIDDEN = new Set(["13:3", "13:4"]);
const META2 = { components: { "11:1": { key: "k-alert-d", name: ALERT_D.name }, "12:1": { key: "k-alert-m", name: ALERT_M.name }, "13:1": { key: "k-tab", name: TAB.name }, "14:1": { key: "k-badge", name: BADGE.name } }, componentSets: {} };
const NODES2 = Object.fromEntries([ALERT_D, ALERT_M, TAB, BADGE].map((n) => [n.id, { document: n, ...META2 }]));
const FILE2 = { name: "Made Up Kit", version: "7", lastModified: "2026-12-30T00:00:00Z", ...META2, document: { children: [
  { id: "0:9", name: "Components", type: "CANVAS", children: [ALERT_D, ALERT_M, TAB, BADGE].map((n) => ({ id: n.id, name: n.name, type: "COMPONENT", absoluteBoundingBox: n.absoluteBoundingBox })) },
] } };
const FILES = { [KEY]: { file: FILE, nodes: NODES }, [KEY2]: { file: FILE2, nodes: NODES2 } };

/** Figma's PNGs of the components at scale 2, by node id, drawn once the app is up. */
const PNGS = new Map();
const labelled = (w, h, r, bg, left, top, line, size, weight, ink, words) =>
  `<div data-rc-styles="web" style="position:relative;width:${w}px;height:${h}px;border-radius:${r}px;background:${bg}"><span style="position:absolute;left:${left}px;top:${top}px;font:${weight} ${size}px/${line}px Inter;color:${ink};white-space:pre">${words}</span></div>`;
const rgb = ({ color: { r, g, b } }) => `rgb(${[r, g, b].map((v) => Math.round(v * 255)).join(" ")})`;
const button = (bg) => labelled(120, 40, 10, bg, 36, 10, 20, 15, 600, "#fff", "Start");
/** What Figma would draw of each, written by hand; the last is Pressed as somebody redrew it in Figma since. */
const DRAWN = [
  ["1:2", 120, 40, button(rgb(SET.children[0].fills[0]))],
  ["1:3", 120, 40, button(rgb(SET.children[1].fills[0]))],
  ["2:1", 96, 28, labelled(96, 28, 14, rgb(CHIP.fills[0]), 14, 5, 17, 13, 500, rgb(CHIP.children[0].fills[0]), "12 days")],
  ["redrawn", 120, 40, button("linear-gradient(90deg, #7a2be2, #ff7a00)")],
  ["2:1 later", 96, 28, labelled(96, 28, 14, rgb(CHIP.fills[0]), 14, 5, 17, 13, 500, rgb(CHIP.children[0].fills[0]), "14 days")],
  ...[[ALERT_D, 12, 12], [ALERT_M, 12, 12], [TAB, 8, 8]].map(([n, left, top]) => [n.id, n.absoluteBoundingBox.width, n.absoluteBoundingBox.height,
    `<div style="position:relative;width:${n.absoluteBoundingBox.width}px;height:${n.absoluteBoundingBox.height}px;background:${rgb(n.fills[0])}">${SVG.replace("<svg ", `<svg style="position:absolute;left:${left}px;top:${top}px" `)}</div>`]),
  // The badge as Figma draws it since somebody recoloured it there.
  ["14:1", 80, 24, `<div style="width:80px;height:24px;background:#c2185b"></div>`],
];

const fake = { seen: [], gate: null, waitOnce: false };
const figma = http.createServer(async (req, res) => {
  const url = new URL(req.url, "http://127.0.0.1");
  const token = req.headers["x-figma-token"];
  fake.seen.push({ path: url.pathname, token, query: url.search });
  const json = (status, body, headers = {}) => { res.writeHead(status, { "content-type": "application/json", ...headers }); res.end(JSON.stringify(body)); };
  const p = url.pathname;
  if (p.startsWith("/pictures/")) {
    if (fake.gate) await fake.gate.promise;
    res.writeHead(200); res.end(p.endsWith(".svg") ? SVG : PNGS.get(decodeURIComponent(p.slice("/pictures/".length, -".png".length))) ?? PNG); return;
  }
  if (token !== TOKEN) return json(403, { status: 403, err: "Invalid token" });
  const picture = (rel) => `http://127.0.0.1:${figma.address().port}${rel}`;
  if (p === "/v1/me") return json(200, { handle: "habit-maker", email: "maker@example.com" });
  const m = /^\/v1\/(files|images)\/([^/]+)(\/[a-z_]+)?$/.exec(p);
  if (!m || !FILES[m[2]]) return json(404, { status: 404, err: "Not found" });
  const [, kind, key, tail] = m;
  const { file: FILE, nodes: NODES } = FILES[key];
  if (kind === "files" && !tail) return json(200, FILE);
  if (tail === "/nodes") {
    if (fake.waitOnce) { fake.waitOnce = false; return json(429, { status: 429, err: "Rate limit exceeded" }, { "retry-after": "6" }); }
    const ids = url.searchParams.get("ids").split(",");
    return json(200, { name: FILE.name, nodes: Object.fromEntries(ids.map((id) => [id, NODES[id] ?? null])) });
  }
  if (tail === "/images") return json(200, { error: false, status: 200, meta: { images: { abcdef0123456789: picture("/pictures/fill.png") } } });
  if (kind === "images") {
    const ids = url.searchParams.get("ids").split(",");
    const ext = url.searchParams.get("format") === "svg" ? "svg" : "png";
    return json(200, { err: null, images: Object.fromEntries(ids.map((id) => [id, HIDDEN.has(id) ? null : picture(`/pictures/${encodeURIComponent(id)}.${ext}`)])) });
  }
  json(404, { status: 404, err: "Not found" });
});
await new Promise((r) => figma.listen(0, "127.0.0.1", r));
const gate = () => { let open; const promise = new Promise((r) => { open = r; }); fake.gate = { promise, open }; };
const ungate = () => { fake.gate?.open(); fake.gate = null; };

const ATOMIZE = {
  id: "atomize-color-theme", label: "Atomize", mode: "dark",
  seed: { bg: "#282c34", ink: "#abb2bf", accent: "#6494ed", green: "#43d08a", orange: "#e0c285", red: "#ff6347",
    syntax: { comment: "#5c6370", keyword: "#c678dd", string: "#98c379", number: "#d19a66", title: "#61afef", type: "#e5c07b", attr: "#e06c75" } },
  source: { file: "Atomize-color-theme.json", derived: [] },
};
const STORE = `(() => { const el = document.querySelector('.app'); const k = Object.keys(el).find((x) => x.startsWith('__reactFiber$'));
  for (let f = el[k]; f; f = f.return) { const v = f.memoizedProps?.value; if (v && typeof v.getState === 'function') return v; } return null; })()`;

/* ── Driving the app ───────────────────────────────────────────────────────────────────────────── */

let step = "launch";
const at = (name) => { step = name; console.log(`STEP ${name}`); };
const limit = (p, ms, what) => Promise.race([p, sleep(ms).then(() => { throw new Error(`no answer in ${ms} ms at "${step}" (${what})`); })]);
setTimeout(() => { row("the check ran to the end", false, `still at "${step}" after 10 minutes`); process.exit(1); }, 600_000).unref();

let app = null;
let api = null;
const errors = [];
const ev = (expr) => limit(app.page.eval(expr), 30_000, `page: ${expr.slice(0, 80)}`);
const send = (method, params) => limit(app.page.send(method, params), 10_000, method);
const MOD = 4;
async function key(k, code, vk, modifiers = 0) {
  await send("Input.dispatchKeyEvent", { type: "keyDown", key: k, code, windowsVirtualKeyCode: vk, modifiers, ...(modifiers || k.length > 1 ? {} : { text: k }), ...(k === "Enter" ? { text: "\r" } : {}) });
  await send("Input.dispatchKeyEvent", { type: "keyUp", key: k, code, windowsVirtualKeyCode: vk, modifiers });
}
const press = (label, scope) => ev(`(() => {
  const b = [...document.querySelectorAll(${js(scope)} + ' button, [role=menuitem]')].find((x) => (x.getAttribute('aria-label') ?? x.textContent.trim()) === ${js(label)} || x.textContent.trim().startsWith(${js(label)}));
  if (!b) return false; b.click(); return true; })()`);
const sheetOpen = () => ev(`!!document.querySelector('[role=dialog][aria-label="Bring in from Figma"]')`);
const view = () => ev(`document.querySelector('.figma-sheet')?.dataset.view ?? null`);
const alertText = () => ev(`document.querySelector('.figma-status')?.textContent ?? null`);
const rowText = () => ev(`document.querySelector('.board-figma-row')?.textContent ?? null`);
/** Typed as a person types it, into the field with the keyboard. */
async function typeInto(selector, words) {
  await ev(`(() => { const f = document.querySelector(${js(selector)}); f.focus(); f.select?.(); return true; })()`);
  await send("Input.insertText", { text: words });
}
async function shot(name) {
  await sleep(500);
  const r = await send("Page.captureScreenshot", { format: "png" });
  for (const dir of outs) fs.writeFileSync(path.join(dir, `${name}.png`), Buffer.from(r.data, "base64"));
  console.log(`SCREENSHOT ${name}`);
}
let look = null;
const both = async (name) => { await look("light"); await shot(`${name}-one-light`); await look("dark"); await shot(`${name}-atomize`); await look("light"); };
const width = async (w, h) => { await send("Emulation.setDeviceMetricsOverride", { width: w, height: h, deviceScaleFactor: 2, mobile: false }); await sleep(600); };

try {
  at("boot");
  const scratch = fs.mkdtempSync(path.join(os.tmpdir(), "realm-canvas-figma-live-"));
  fs.mkdirSync(path.join(scratch, "home", "themes"), { recursive: true });
  fs.writeFileSync(path.join(scratch, "home", "themes", "atomize-color-theme.json"), js(ATOMIZE));
  app = await launchLiveApp({ name: "canvas-figma", inspect: true, scratch, env: { REALM_FAKE_FIGMA: `http://127.0.0.1:${figma.address().port}` },
    args: ["--disable-backgrounding-occluded-windows", "--disable-renderer-backgrounding", "--disable-background-timer-throttling"] });
  app.page.on("Runtime.exceptionThrown", (p) => errors.push("EXC " + (p.exceptionDetails.exception?.description ?? p.exceptionDetails.text).slice(0, 300)));
  app.page.on("Runtime.consoleAPICalled", (p) => { if (p.type === "error") errors.push("ERROR " + p.args.map((a) => a.value ?? a.description ?? "").join(" ").slice(0, 300)); });
  await send("Emulation.setFocusEmulationEnabled", { enabled: true });
  await width(1680, 1000);
  await ev(`(() => { const r = document.documentElement; r.removeAttribute('data-window-inactive');
    new MutationObserver(() => r.removeAttribute('data-window-inactive')).observe(r, { attributes: true, attributeFilter: ['data-window-inactive'] }); return true; })()`);
  await setupLiveSpace(app.page, "Boards");
  await ev(`(async () => { const s = ${STORE}; s.setState({ onboardingSessionId: null }); await s.getState().setReduceMotion('off'); return true; })()`);
  api = rpc(app.ports.server, await daemonToken(app.home));
  await api.ready;
  const [space] = await api.call("spaces.list", {});
  const root = space.folderPath, boardDir = path.join(root, "boards", "habits.board");
  fs.mkdirSync(path.join(boardDir, "cards"), { recursive: true });
  fs.writeFileSync(path.join(boardDir, "board.json"), JSON.stringify({ format: "realm-board/1", title: "habits", cards: [] }, null, 2) + "\n");
  fs.writeFileSync(path.join(root, "notes.md"), "# Notes\n");
  const cardsOnDisk = () => JSON.parse(fs.readFileSync(path.join(boardDir, "board.json"), "utf8")).cards;

  look = async (mode) => {
    await until(async () => {
      if (await ev(`document.documentElement.dataset.mode === ${js(mode)}`)) return true;
      await api.call("settings.set", { key: "ui.theme", value: mode });
      return false;
    }, 10_000, `mode ${mode}`);
    await sleep(600);
  };
  for (const [k, value] of Object.entries({ "ui.themeName.light": "one", "ui.themeName.dark": "atomize-color-theme" })) await api.call("settings.set", { key: k, value });
  await look("light");
  await api.call("documents.openPath", { spaceId: space.id, path: path.join(root, "notes.md") });
  await until(async () => ev(`!!document.querySelector('.documents-pane')`), 20_000, "the documents pane");
  await ev(`(() => { document.querySelector('.documents-home-tab button')?.click(); return true; })()`);
  await until(async () => ev(`!!document.querySelector('.documents-pane section[aria-label="Folders"]')`), 15_000, "the home's folders");
  if (!(await press("habits.board", ".documents-pane [role=listitem]"))) await until(async () => press("boards", ".documents-pane [role=listitem]"), 15_000, "boards on the home");
  await until(async () => press("habits.board", ".documents-pane [role=listitem]"), 15_000, "habits.board on the home");
  await until(async () => ev(`document.querySelector('.board-name')?.textContent === "habits"`), 20_000, "the board open");

  /* The fake's own pictures of its components, by the window that draws a board's cards. */
  at("figma's pictures");
  const drawing = path.join(root, "boards", "drawing.board");
  fs.mkdirSync(path.join(drawing, "cards"), { recursive: true });
  fs.writeFileSync(path.join(drawing, "board.json"), js({ format: "realm-board/1", title: "drawing", cards: [] }) + "\n");
  for (const [i, [id, w, h, html]] of DRAWN.entries()) {
    const card = `cards/${i}.html`;
    fs.writeFileSync(path.join(drawing, card), `<style>html, body { margin: 0; }</style>${html}\n`);
    PNGS.set(id, Buffer.from((await api.call("canvas.cardPicture", { spaceId: space.id, board: "boards/drawing.board", card, w, h, urgent: true })).png, "base64"));
  }
  fs.rmSync(drawing, { recursive: true });

  /* connect: the Library's row opens the sheet on Connect */
  at("connect");
  await press("Library", ".board-bar");
  await until(async () => (await rowText()) === "Bring in from Figma", 10_000, "the Library's Figma row");
  await until(async () => ev(`!!document.querySelector('.board-library-place')`), 20_000, "the Library's kits");
  await both("k4c-panel");
  await ev(`(() => { document.querySelector('.board-figma-row').click(); return true; })()`);
  await until(async () => (await view()) === "connect", 10_000, "Connect");
  await both("k4c-connect");
  const tall = () => ev(`document.querySelector('.figma-sheet').offsetHeight`);
  const connectTall = await tall();
  await typeInto(".figma-token input", "figd_not-the-right-one");
  await key("Enter", "Enter", 13);
  const refused = await until(alertText, 10_000, "the refusal");
  row("a token the fake refuses says so in a status row, with a glyph and Realm's sentence", /Figma/.test(refused) && !refused.includes("figd_"), refused);
  const numbers = await ev(`getComputedStyle(document.querySelector('.figma-steps')).listStyleType`);
  row("Connect numbers its steps, and a refusal does not make the sheet taller", numbers === "decimal" && (await tall()) === connectTall, { numbers, connectTall, refused: await tall() });
  await both("k4c-connect-error");
  await typeInto(".figma-token input", TOKEN);
  await key("Enter", "Enter", 13);
  await until(async () => (await view()) === "pick", 10_000, "Pick after connecting");
  const account = await ev(`document.querySelector('.figma-account')?.textContent`);
  row("the right token connects, and the foot says whose it is", account?.startsWith("Connected as habit-maker"), account);
  await key("Escape", "Escape", 27);
  await until(async () => !(await sheetOpen()), 5000, "the sheet closed");

  /* paste: a link onto the board opens the sheet with it */
  at("paste");
  await ev(`(() => { const g = document.querySelector('.board-ground'); g.focus(); const dt = new DataTransfer(); dt.setData('text/plain', ${js(LINK)});
    g.dispatchEvent(new ClipboardEvent('paste', { clipboardData: dt, bubbles: true, cancelable: true })); return true; })()`);
  await until(async () => ev(`document.querySelectorAll('.figma-page .figma-row').length === 3`), 15_000, "the file's picks");
  const picked = await ev(`({ link: document.querySelector('.figma-pick input[type=url]')?.value, file: document.querySelector('.figma-file-name')?.textContent,
    rows: [...document.querySelectorAll('.figma-page .figma-row')].map((r) => [r.textContent, r.querySelector('input').checked]),
    button: [...document.querySelectorAll('.sheet-foot button')].at(-1)?.textContent })`);
  row("a pasted link opens the sheet with the link, the file's picks with their sizes, the linked screen ticked, and says what it will bring in",
    picked.link === LINK && picked.file === "Habit Kit" && js(picked.rows) === js([["Push Button400 × 40", false], ["Streak Chip96 × 28", false], ["Today390 × 844", true]]) && picked.button === "Bring in 1 screen", picked);
  await ev(`(() => { document.querySelector('.figma-all input').click(); return true; })()`);
  await both("k4c-pick");
  await width(900, 640);
  await both("k4c-pick-narrow");
  await width(1680, 1000);

  /* working: the job runs while the fake holds its pictures */
  at("working");
  gate();
  await ev(`(() => { [...document.querySelectorAll('.sheet-foot button')].at(-1).click(); return true; })()`);
  /* The first import on a Mac waits on system_profiler for the fonts it has, which can take two minutes on a GitHub Mac. */
  const state = () => ev(`({ view: document.querySelector('.figma-sheet')?.dataset.view, step: document.querySelector('.figma-step')?.textContent, status: document.querySelector('.figma-status')?.textContent, foot: document.querySelector('.sheet-foot')?.textContent })`);
  await until(async () => ev(`document.querySelector('.figma-step')?.textContent === 'Drawing pictures'`), 150_000, "Drawing pictures")
    .catch(async (e) => { throw new Error(`${e.message}: ${js(await state())}`); });
  const working = await ev(`({ step: document.querySelector('.figma-step')?.textContent, bar: !!document.querySelector('.figma-meter'), count: [...document.querySelectorAll('.figma-working .figma-quiet')].map((p) => p.textContent)[0] })`);
  row("Working says the job's step, its count and a bar where there is a total", working.bar && /^0 of \d+$/.test(working.count ?? ""), working);
  await both("k4c-working");
  await key("Escape", "Escape", 27);
  await until(async () => !(await sheetOpen()), 5000, "the sheet closed while it runs");
  const running = await rowText();
  row("closed while it runs, the Library's row shows the job", running?.startsWith("Bringing in from Figma"), running);
  await both("k4c-panel-running");
  await ev(`(() => { document.querySelector('.board-figma-row').click(); return true; })()`);
  await until(async () => (await view()) === "working", 5000, "Working again");
  row("the row opens the sheet again on the running job", true, await view());
  ungate();

  /* done: Done selects the screen and brings it into view; one ⌘Z takes it off */
  at("done");
  await until(async () => (await view()) === "done", 30_000, "Done");
  const sentence = await ev(`document.querySelector('.figma-done-line')?.textContent`);
  row("Done says what came in", sentence === "2 components and 1 screen are on your board.", sentence);
  row("a Done with nothing to add is as tall as Connect", (await tall()) === connectTall, { connectTall, done: await tall() });
  await both("k4c-done");
  await ev(`(() => { [...document.querySelectorAll('.sheet-foot button')].find((b) => b.textContent === 'Done').click(); return true; })()`);
  const placed = await until(async () => { const c = cardsOnDisk(); return c.length === 1 ? c : null; }, 10_000, "the screen on the board");
  const chosen = await until(async () => { const s = await ev(`[...document.querySelectorAll('.board-sel')].map((e) => e.dataset.sel)`); return s.length ? s : null; }, 10_000, "the screen chosen");
  const inView = await ev(`(() => { const g = document.querySelector('.board-ground').getBoundingClientRect(), s = document.querySelector('.board-sel')?.getBoundingClientRect();
    return !!s && s.left >= g.left && s.right <= g.right && s.top >= g.top && s.bottom <= g.bottom; })()`);
  row("Done selects the new screen and it is in view", js(chosen) === js([placed[0].id]) && inView, { chosen, inView });
  await ev(`(() => { document.querySelector('.board-ground').focus(); return true; })()`);
  await key("z", "KeyZ", 90, MOD);
  await until(async () => cardsOnDisk().length === 0 || null, 10_000, "the screen taken back").then(() => row("one ⌘Z takes the screen back off", true, {}),
    () => row("one ⌘Z takes the screen back off", false, cardsOnDisk()));

  /* library: the library says Figma beside its name */
  const place = await until(async () => ev(`(() => { const p = [...document.querySelectorAll('.board-library-place')].find((x) => x.textContent === 'Figma'); return p ? p.title : null; })()`), 10_000, "the library's source").catch(() => null);
  row("the library says Figma beside its name, with the file in its title text", place?.startsWith("From the Figma file Habit Kit, version 42"), place);

  /* kept: a component changed here is kept; Take Figma's writes Figma's over it */
  at("kept");
  const libDir = path.join(boardDir, "libraries", fs.readdirSync(path.join(boardDir, "libraries")).find((n) => !n.startsWith(".")));
  const library = JSON.parse(fs.readFileSync(path.join(libDir, "library.json"), "utf8"));
  const chipFile = path.join(libDir, library.components.find((c) => c.name.includes("Chip")).variants[0].file);
  const fromFigma = fs.readFileSync(chipFile, "utf8");
  fs.writeFileSync(chipFile, fromFigma.replace("</div>", "<b>mine</b></div>"));
  PNGS.set("1:3", PNGS.get("redrawn"));
  fake.waitOnce = true;
  await ev(`(() => { document.querySelector('.board-figma-row').click(); return true; })()`);
  await until(async () => (await view()) === "pick", 10_000, "Pick again");
  await until(async () => ev(`document.querySelectorAll('.figma-page .figma-row').length === 3`), 15_000, "the picks again");
  await ev(`(() => { const a = document.querySelector('.figma-all input'); if (!a.checked) a.click(); return true; })()`);
  await ev(`(() => { [...document.querySelectorAll('.sheet-foot button')].at(-1).click(); return true; })()`);
  const waiting = await until(async () => ev(`(() => { const t = document.querySelector('.figma-step')?.textContent ?? ''; return t.startsWith('Figma asked Realm to wait') ? t : null; })()`), 20_000, "the wait");
  row("while Figma asks Realm to wait, the sheet says until when", /Going on at \d/.test(waiting), waiting);
  await both("k4c-waiting");
  await until(async () => (await view()) === "done", 40_000, "Done again");
  const groups = await ev(`[...document.querySelectorAll('.figma-group h4')].map((h) => h.textContent)`);
  row("a component changed here comes back as Kept as you changed it", groups.includes("Kept as you changed it"), groups);
  const pictured = await ev(`[...document.querySelectorAll('.figma-group')].filter((g) => g.querySelector('h4').textContent === 'Came in as Figma’s picture').flatMap((g) => [...g.querySelectorAll('.figma-note-text')].map((n) => n.textContent))`);
  row("a component that no longer looks like Figma's is under Came in as Figma's picture, by Figma's name, with how many variants and which differed most",
    pictured.length === 1 && pictured[0].startsWith("Push Button1 of 2 variants do not match Figma when Realm draws them, so it came in as Figma’s picture. Pressed differs most: "), pictured);
  await both("k4c-done-notes");
  await width(900, 640);
  await both("k4c-done-narrow");
  await width(1680, 1000);
  await ev(`(() => { [...document.querySelectorAll('.figma-note button')].find((b) => b.textContent === 'Take Figma’s').click(); return true; })()`);
  await until(async () => fs.readFileSync(chipFile, "utf8") === fromFigma || null, 30_000, "Figma's chip written back").then(
    () => row("Take Figma's writes Figma's over the one changed here", true, {}),
    () => row("Take Figma's writes Figma's over the one changed here", false, fs.readFileSync(chipFile, "utf8").slice(0, 200)));
  // The first Done stays up until Take Figma's own job starts, so wait for a Done with nothing kept.
  await until(async () => ev(`document.querySelector('.figma-sheet')?.dataset.view === 'done' && !document.querySelector('.figma-note button')`), 30_000, "Done after Take Figma's");
  await ev(`(() => { [...document.querySelectorAll('.sheet-foot button')].find((b) => b.textContent === 'Done').click(); return true; })()`);

  /* latest: the file moves on in Figma; Get the latest from the library's ⋯ updates the screen's card in place */
  at("latest");
  const screenCard = () => cardsOnDisk().find((c) => c.figma?.node === "3:1");
  const before = await until(async () => screenCard() ?? null, 10_000, "the screen from Figma on the board");
  const bodyOf = (c) => fs.readFileSync(path.join(boardDir, c.file), "utf8");
  fs.writeFileSync(chipFile, fs.readFileSync(chipFile, "utf8").replace("</div>", "<b>mine</b></div>"));
  Object.assign(FILE, { version: "43", lastModified: "2026-12-30T08:00:00Z" });
  Object.assign(HOME.absoluteBoundingBox, { width: 402, height: 874 });
  HOME.children[0].characters = "This week";
  CHIP.children[0].characters = "14 days";
  PNGS.set("2:1", PNGS.get("2:1 later"));
  const openMenu = async () => {
    await until(async () => ev(`(() => { const b = document.querySelector('.board-library-more'); if (!b) return false; b.click(); return true; })()`), 10_000, "the library's ⋯");
    return until(async () => ev(`[...document.querySelectorAll('[role=menuitem]')].map((m) => m.textContent.trim()).join('|') || null`), 5000, "the library's menu");
  };
  for (const [mode, name] of [["light", "k4d-menu-one-light"], ["dark", "k4d-menu-atomize"]]) {
    await look(mode);
    const items = await openMenu();
    if (mode === "light") row("a library from Figma has ⋯ with Get the latest from Figma", items === "Get the latest from Figma", items);
    await shot(name);
    await key("Escape", "Escape", 27);
  }
  await look("light");
  const filesBefore = fake.seen.filter((s) => s.path === `/v1/files/${KEY}`).length;
  gate();
  await openMenu();
  await press("Get the latest from Figma", "body");
  await until(async () => (await view()) === "working", 20_000, "Working for the latest")
    .catch(async (e) => { throw new Error(`${e.message}: ${js(await state())}`); });
  const title = await ev(`document.querySelector('.figma-sheet')?.closest('[role=dialog]')?.getAttribute('aria-label') ?? null`);
  row("Get the latest asks Figma's version once, then runs through Working", fake.seen.filter((s) => s.path === `/v1/files/${KEY}`).length - filesBefore === 1, { title });
  await both("k4d-working");
  ungate();
  await until(async () => (await view()) === "done", 40_000, "Done for the latest");
  const latestLine = await ev(`document.querySelector('.figma-done-line')?.textContent`);
  row("Done says what was updated and what was kept", latestLine === "1 screen updated, 1 kept because you changed it here.", latestLine);
  const keptRow = await ev(`[...document.querySelectorAll('.figma-note')].filter((n) => n.querySelector('button')?.textContent === 'Take Figma’s').map((n) => n.textContent)`);
  row("the kept component has its own Take Figma's row", keptRow.length === 1 && keptRow[0].startsWith("Streak ChipChanged here"), keptRow);
  await both("k4d-done-kept");
  const after = screenCard();
  const cards = cardsOnDisk().length;
  row("the screen's card is updated in place: same id, Figma's new size and words", after?.id === before.id && after.w === 402 && after.h === 874 && bodyOf(after).includes("This week") && cardsOnDisk().filter((c) => c.figma?.node === "3:1").length === 1,
    { before: { id: before.id, w: before.w, h: before.h }, after: after && { id: after.id, w: after.w, h: after.h }, cards });
  await ev(`(() => { [...document.querySelectorAll('.sheet-foot button')].find((b) => b.textContent === 'Done').click(); return true; })()`);

  /* again: what was kept is offered again until Figma's is taken */
  at("again");
  await openMenu();
  await press("Get the latest from Figma", "body");
  await until(async () => ev(`document.querySelector('.figma-done-line')?.textContent === '1 kept because you changed it here.' && !!document.querySelector('.figma-note button')`), 40_000, "Done with the kept one again").then(
    () => row("asked again, what was kept is offered again", true, {}),
    async () => row("asked again, what was kept is offered again", false, await state()));
  await ev(`(() => { [...document.querySelectorAll('.figma-note button')].find((b) => b.textContent === 'Take Figma’s').click(); return true; })()`);
  await until(async () => ev(`document.querySelector('.figma-sheet')?.dataset.view === 'done' && !document.querySelector('.figma-note button')`), 30_000, "Done after Figma's was taken");
  await ev(`(() => { [...document.querySelectorAll('.sheet-foot button')].find((b) => b.textContent === 'Done').click(); return true; })()`);

  /* same: asked with nothing new in Figma, it says since when and brings nothing in */
  at("same");
  const seenBefore = fake.seen.length;
  await openMenu();
  await press("Get the latest from Figma", "body");
  const since = await until(async () => ev(`(() => { const t = document.querySelector('.figma-sheet')?.textContent ?? ''; const m = /Nothing has changed since [^.]+\\./.exec(t); return m ? m[0] : null; })()`), 10_000, "the since line");
  const asked = fake.seen.slice(seenBefore).map((s) => s.path);
  row("with the same version it says Nothing has changed since, after one call", /^Nothing has changed since Dec 30/.test(since) && js(asked) === js([`/v1/files/${KEY}`]), { since, asked });
  await both("k4d-same");
  await key("Escape", "Escape", 27);
  await until(async () => ev(`!document.querySelector('.figma-sheet')`), 5000, "the sheet closed");

  /* undo: one ⌘Z puts the screen back as it was, on the same card */
  at("latest undo");
  await ev(`(() => { document.querySelector('.board-ground').focus(); return true; })()`);
  await key("z", "KeyZ", 90, MOD);
  await until(async () => { const c = screenCard(); return c && c.w === before.w && !bodyOf(c).includes("This week") ? c : null; }, 10_000, "the screen as it was").then(
    (c) => row("one ⌘Z puts the screen back as it was, on the same card", c.id === before.id && c.h === before.h, { id: c.id, w: c.w, h: c.h }),
    () => { const c = screenCard(); row("one ⌘Z puts the screen back as it was, on the same card", false, c && { id: c.id, w: c.w, h: c.h }); });

  /* alone: the card's own Get the latest, with the library left as it is */
  at("latest alone");
  await api.call("canvas.figmaRefresh", { spaceId: space.id, board: "boards/habits.board", card: before.id });
  const alone = await until(async () => { const c = screenCard(); return c?.w === 402 && bodyOf(c).includes("This week") ? c : null; }, 40_000, "the card's latest");
  const link = /data-rc="[^"]*"[^>]*/.exec(bodyOf(alone))?.[0] ?? null;
  row("a card brought up to date alone keeps its button linked to the component", /\/PushButton" data-variant="State=Rest" data-prop-label="Start"/.test(link ?? ""), link);

  /* fills: the page has no margin of its own, so nothing shows round the frame or scrolls */
  at("fills");
  const fills = await until(async () => {
    const src = await ev(`document.querySelector('[data-card="${alone.id}"] iframe')?.getAttribute('src') ?? null`);
    const target = src && (await app.targets()).find((x) => x.type === "iframe" && x.url === src);
    if (!target) return null;
    const page = await cdp(target.webSocketDebuggerUrl);
    try {
      // The card's page is replaced as its new body lands, and a page that has gone answers nothing.
      const seen = await limit(page.eval(`(() => { const r = document.querySelector('[data-figma="3:1"]')?.getBoundingClientRect(), d = document.documentElement;
        return r && { x: r.x, y: r.y, w: r.width, h: r.height, page: [d.clientWidth, d.clientHeight], scrolls: d.scrollWidth > d.clientWidth || d.scrollHeight > d.clientHeight }; })()`), 3000, "the screen's page");
      return seen?.w === 402 ? seen : null;
    } finally { page.close(); }
  }, 20_000, "the screen's page");
  row("an imported screen fills its card edge to edge, with nothing to scroll", js(fills) === js({ x: 0, y: 0, w: 402, h: 874, page: [402, 874], scrolls: false }), fills);

  /* refused: a prototype link */
  at("refused");
  await ev(`(() => { document.querySelector('.board-figma-row').click(); return true; })()`);
  await until(async () => (await view()) === "pick", 10_000, "Pick for the refusal");
  await typeInto(".figma-pick input[type=url]", `https://www.figma.com/proto/${KEY}/Habit-Kit`);
  await key("Enter", "Enter", 13);
  const proto = await until(alertText, 10_000, "the link refused");
  row("a prototype link is refused in a status row", proto.startsWith("That is a prototype link."), proto);
  await both("k4c-pick-error");
  await key("Escape", "Escape", 27);

  /* done list: a second file, read as a designer reads it */
  at("done list");
  await ev(`(() => { document.querySelector('.board-figma-row').click(); return true; })()`);
  await until(async () => (await view()) === "pick", 10_000, "Pick for the second file");
  await typeInto(".figma-pick input[type=url]", LINK2);
  await key("Enter", "Enter", 13);
  await until(async () => ev(`document.querySelectorAll('.figma-page .figma-row').length === 4`), 15_000, "the second file's picks");
  await ev(`(() => { const a = document.querySelector('.figma-all input'); if (!a.checked) a.click(); return true; })()`);
  await ev(`(() => { [...document.querySelectorAll('.sheet-foot button')].at(-1).click(); return true; })()`);
  await until(async () => (await view()) === "done", 60_000, "Done for the second file")
    .catch(async (e) => { throw new Error(`${e.message}: ${js(await state())}`); });
  const list = await ev(`[...document.querySelectorAll('.figma-group')].map((g) => ({ title: g.querySelector('h4').textContent,
    rows: [...g.querySelectorAll('.figma-note-text')].map((n) => [n.querySelector('b')?.textContent ?? '', n.lastElementChild.textContent]) }))`);
  const group = (title) => list.find((g) => g.title === title)?.rows ?? [];
  const fontRows = group("Fonts this Mac does not have").concat(group("Fonts this computer does not have"));
  row("a missing font used by three components is one row, saying how many use it and what happened to its text",
    fontRows.length === 1 && fontRows[0][0] === "Glyph Icons" && fontRows[0][1].startsWith("Used by 3 components. Its text and icons came in as Figma’s pictures"), fontRows);
  const badge = group("Came in as Figma’s picture");
  row("the one component that does not match is the one picture row, named as Figma names it, saying what differed",
    badge.length === 1 && badge[0][0] === "Badge" && /, so it came in as Figma’s picture\.$/.test(badge[0][1]), badge);
  const hidden = group("Hidden in Figma");
  row("a layer hidden in Figma that a property turns on is said once, on its component", js(hidden) === js([["Tab item", "Dot is hidden in Figma, and Figma draws no picture of a hidden layer, so turned on here it is an empty box."]]), hidden);
  const text = list.flatMap((g) => g.rows.flat()).join(" ");
  row("parts are named without emoji, paths that do not tell them apart, dots or versions", /Desktop10Alert|GhostTabItem|🖥|1\.0/.test(text) === false, text.slice(0, 400));
  const rowCount = list.reduce((n, g) => n + g.rows.length, 0);
  const fits = await ev(`(() => { const b = document.querySelector('[role=dialog] .sheet-body') ?? document.querySelector('.figma-sheet').parentElement; return b.scrollHeight <= b.clientHeight + 1; })()`);
  row("the list is short enough to read without scrolling", rowCount <= 6 && fits, { rowCount, fits, groups: list.map((g) => g.title) });
  await both("k4e-done-list");
  await width(900, 640);
  await both("k4e-done-list-narrow");
  await width(1680, 1000);
  await ev(`(() => { [...document.querySelectorAll('.sheet-foot button')].find((b) => b.textContent === 'Done').click(); return true; })()`);
  const tiles = await until(async () => ev(`(() => { const g = [...document.querySelectorAll('.board-library-group')].find((x) => x.getAttribute('aria-label') === 'Made Up Kit');
    return g ? [...g.querySelectorAll('.board-library-tile-name')].map((t) => t.textContent) : null; })()`), 15_000, "the second library's tiles");
  row("the Library's tiles use the same names", js([...tiles].sort()) === js(["Badge", "Desktop / Alert", "Mobile / Alert", "Tab item"]), tiles);
  await ev(`(() => { [...document.querySelectorAll('.board-library-group')].find((x) => x.getAttribute('aria-label') === 'Made Up Kit')?.scrollIntoView(); return true; })()`);
  await both("k4e-library");

  /* token: only ever in the fake's header */
  at("token");
  const leaked = [];
  const walk = (dir) => { for (const e of fs.readdirSync(dir, { withFileTypes: true })) { const f = path.join(dir, e.name); if (e.isDirectory()) walk(f); else if (fs.readFileSync(f).includes(TOKEN)) leaked.push(f); } };
  walk(boardDir);
  const inQuery = fake.seen.filter((s) => s.query.includes(TOKEN) || s.path.includes(TOKEN)).length;
  const toPictures = fake.seen.filter((s) => s.path.startsWith("/pictures/") && s.token).length;
  row("the token reached the fake only in its header, never with a picture, and is in no file of the board", leaked.length === 0 && inQuery === 0 && toPictures === 0, { leaked, inQuery, toPictures });

  const errs = errors.filter((e) => !e.includes("Autofill"));
  row("no renderer errors", errs.length === 0, errs.slice(0, 6));
} catch (err) {
  row("the check ran to the end", false, `${step}: ${String(err?.stack ?? err)}`);
} finally {
  ungate();
  api?.close();
  await app?.stop().catch(() => {});
  figma.closeAllConnections();
  figma.close();
  write();
  process.exit(process.exitCode ?? 0);
}
