/**
 * Live check and captures for Paper beside Figma in the connector market.
 *
 *   pnpm build && node apps/desktop/scripts/paper-connect-live.mjs
 *
 * The built app, hidden, on a scratch home with the scripted agent. The stub MCP server
 * (`apps/server/src/mcp/fixtures/stub-server.ts`) stands in for Paper Desktop on its own port, 29979,
 * served over Streamable HTTP by a small rig run under tsx. Add a connection must show both Paper
 * tiles right after Figma's, each in Paper's mark; a click on Paper desktop adds the row with no
 * sign-in and no browser, the hub lists the stub's tool through it, and the row reads as connected
 * with nothing to press. The market and the row are shot in the default look and the owner's, each
 * in dark and light. Nothing here reaches Paper or Figma.
 */
import { spawn } from "node:child_process";
import { createRequire } from "node:module";
import { createInterface } from "node:readline";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { claimPorts, launchLiveApp, reapPort, sleep, until } from "./lib/live-app.mjs";
import { daemonToken, tokenProtocols } from "./lib/daemon-token.mjs";
import { setupLiveSpace } from "./lib/onboarding.mjs";

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../..");
const OUT = process.env.LIVE_OUT_DIR ?? path.join(os.tmpdir(), "realm-paper-connect-live");
fs.mkdirSync(OUT, { recursive: true });
const PAPER_PORT = 29979;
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

/**
 * The stub server on Paper Desktop's port. Stateless Streamable HTTP: each POST gets a fresh transport
 * on the stub's one `Server`, one request at a time, and GET (a stream for server notifications) is
 * declined with 405, which the spec allows. It prints `listening`, then `rpc <method>` per message.
 */
async function startPaperStub(scratch) {
  if (!claimPorts([PAPER_PORT]).length) throw new Error(`port ${PAPER_PORT} is already in use: refusing to stand in for Paper Desktop`);
  // The SDK's ESM build, found from the server package, where the stub's own imports resolve too.
  const sdk = createRequire(path.join(repoRoot, "apps/server/package.json"))
    .resolve("@modelcontextprotocol/sdk/server/streamableHttp.js").replace(`${path.sep}dist${path.sep}cjs${path.sep}`, `${path.sep}dist${path.sep}esm${path.sep}`);
  const file = path.join(scratch, "paper-stub.mts");
  fs.writeFileSync(file, `import { createServer } from "node:http";
import { makeStubServer } from ${JSON.stringify(path.join(repoRoot, "apps/server/src/mcp/fixtures/stub-server.ts"))};
import { StreamableHTTPServerTransport } from ${JSON.stringify(sdk)};
const stub = makeStubServer({ tools: [{ name: "get_basic_info", description: "The file Paper Desktop has open.", inputSchema: { type: "object" } }] });
let queue: Promise<void> = Promise.resolve();
const serve = async (req: import("node:http").IncomingMessage, res: import("node:http").ServerResponse) => {
  const done = new Promise<void>((resolve) => res.on("close", () => resolve()));
  try {
    await stub.server.close().catch(() => {});
    const transport = new StreamableHTTPServerTransport({ sessionIdGenerator: undefined, enableJsonResponse: true });
    await stub.server.connect(transport);
    const seen = transport.onmessage;
    transport.onmessage = (message, extra) => { if ("method" in message) console.log("rpc " + message.method); seen?.(message, extra); };
    await transport.handleRequest(req, res);
  } catch (e) {
    console.log("error " + (e as Error).message);
    if (!res.headersSent) res.writeHead(500);
    res.end();
  }
  await done;
};
createServer((req, res) => {
  if (!req.url?.startsWith("/mcp")) { res.writeHead(404).end(); return; }
  if (req.method !== "POST") { res.writeHead(405, { Allow: "POST" }).end(); return; }
  queue = queue.then(() => serve(req, res));
}).listen(${PAPER_PORT}, "127.0.0.1", () => console.log("listening"));
`);
  const tsx = path.join(repoRoot, "apps/server/node_modules/.bin/tsx");
  const child = spawn(tsx, [file], { cwd: path.join(repoRoot, "apps/server"), stdio: ["ignore", "pipe", "pipe"] });
  const lines = [];
  createInterface({ input: child.stdout }).on("line", (line) => lines.push(line));
  child.stderr.on("data", (d) => process.stderr.write(`    [paper stub] ${d}`));
  await until(async () => lines.includes("listening"), 30_000, "the Paper stub to listen");
  return { child, lines };
}

const LOOK = {
  "ui.themeName.light": "one", "ui.themeName.dark": "atomize-color-theme", "ui.background": "sky-canyon",
  "ui.paneAlpha": 0, "ui.groundAlpha": 55, "ui.backgroundOriginal": false,
};
const ATOMIZE = {
  id: "atomize-color-theme", label: "Atomize", mode: "dark",
  seed: { bg: "#282c34", ink: "#abb2bf", accent: "#6494ed", green: "#43d08a", orange: "#e0c285", red: "#ff6347",
    syntax: { comment: "#5c6370", keyword: "#c678dd", string: "#98c379", number: "#d19a66", title: "#61afef", type: "#e5c07b", attr: "#e06c75" } },
  source: { file: "Atomize-color-theme.json", derived: [] },
};

const fakeHome = fs.mkdtempSync(path.join(os.tmpdir(), "realm-paper-connect-home-"));
const W = 1440, H = 900;
const app = await launchLiveApp({
  name: "paper-connect", inspect: true, timeoutMs: 60_000,
  args: ["--disable-renderer-backgrounding", "--disable-background-timer-throttling", "--disable-backgrounding-occluded-windows"],
  env: { HOME: fakeHome, REALM_FAKE_STANDS_IN: "claude,codex" },
});
const { page, main } = app;
const ev = (expr) => page.eval(expr);
const js = (v) => JSON.stringify(v);
const SHEET = `.sheet[role=dialog]`;
const PAPER_ROW = `.cxr[aria-label="Paper (desktop app)"]`;

let api;
let stub;

async function emulate() {
  await page.send("Emulation.setFocusEmulationEnabled", { enabled: true });
  await page.send("Emulation.setDeviceMetricsOverride", { width: W, height: H, deviceScaleFactor: 2, mobile: false });
  await ev(`(() => { const r = document.documentElement; r.removeAttribute("data-window-inactive");
    new MutationObserver(() => r.removeAttribute("data-window-inactive")).observe(r, { attributes: true, attributeFilter: ["data-window-inactive"] });
    document.getElementById("live-scratch-banner")?.remove(); return true; })()`);
}
async function face(mode) {
  await api.call("settings.set", { key: "ui.theme", value: mode });
  await until(() => ev(`document.documentElement.dataset.mode === ${js(mode)}`), 10_000, mode);
  await sleep(800);
}
async function openConnections() {
  if (await ev(`!!document.querySelector(".cx-head")`)) return;
  await until(() => ev(`(() => { const b = [...document.querySelectorAll("button")].find((x) => x.getAttribute("aria-label") === "Connections" || x.title?.startsWith("Connections"));
    if (!b) return false; b.click(); return true; })()`), 15_000, "the Connections button");
  await until(() => ev(`!!document.querySelector(".cx-head")`), 15_000, "the Connections page");
  await sleep(600);
}
async function openMarket() {
  await ev(`(() => { [...document.querySelectorAll(".cx-head button")].find((b) => b.textContent.trim() === "Add connection").click(); return true; })()`);
  await until(() => ev(`!!document.querySelector(".cx-sheet .tilec")`), 10_000, "Add a connection");
  await sleep(700);
}
async function closeSheet() {
  await page.send("Input.dispatchKeyEvent", { type: "keyDown", key: "Escape", code: "Escape", windowsVirtualKeyCode: 27 });
  await until(() => ev(`!document.querySelector(${js(SHEET)})`), 5000, "the sheet to close");
  await sleep(400);
}
async function shoot(name, selector, pad = 16) {
  const box = await ev(`(() => { const el = [...document.querySelectorAll(${js(selector)})].at(-1); if (!el) return null;
    el.scrollIntoView({ block: "center" }); const r = el.getBoundingClientRect();
    return { x: Math.max(0, r.left - ${pad}), y: Math.max(0, r.top - ${pad}), width: r.width + ${pad * 2}, height: r.height + ${pad * 2} }; })()`);
  if (!box) throw new Error(`nothing to shoot for ${selector}`);
  await sleep(250);
  return app.screenshot(path.join(OUT, `${name}.png`), box);
}

try {
  await page.send("Emulation.setFocusEmulationEnabled", { enabled: true });
  await main.eval(`require("electron").BrowserWindow.getAllWindows()[0].setSize(${W}, ${H})`);
  await setupLiveSpace(page, "Atlas");
  api = rpc(app.ports.server, await daemonToken(app.home));
  await api.ready;
  for (const [key, value] of Object.entries({ "ui.lowPower": false, "ui.sidebarWidth": 280 })) await api.call("settings.set", { key, value });
  fs.mkdirSync(path.join(app.home, "themes"), { recursive: true });
  fs.writeFileSync(path.join(app.home, "themes", "atomize-color-theme.json"), JSON.stringify(ATOMIZE, null, 2));
  await page.send("Page.reload", {});
  await until(() => ev(`!!document.querySelector('.app')`), 30_000, "the app after the reload");
  await emulate();
  const [space] = await api.call("spaces.list", {});
  // Onboarding's session would be a real engine: it goes on the fake before anything else.
  for (const s of await api.call("sessions.list", { spaceId: space.id })) await api.call("sessions.setAgent", { id: s.id, agentKind: "fake" });
  stub = await startPaperStub(app.scratch);
  // A sign-in page must not really open: record where it would have gone.
  const trapOpen = () => ev(`(() => { window.__opened = []; window.open = (u) => { window.__opened.push(u); return null; }; return true; })()`);
  await trapOpen();

  for (const look of ["default", "his"]) {
    if (look === "his") {
      for (const [key, value] of Object.entries(LOOK)) await api.call("settings.set", { key, value });
      await page.send("Page.reload", {});
      await until(() => ev(`!!document.querySelector('.app')`), 30_000, "the app after the look's reload");
      await emulate();
      await trapOpen();
    }
    await openConnections();
    await openMarket();
    if (look === "default") {
      const names = await ev(`[...document.querySelectorAll(".cx-sheet .tilec")].map((t) => t.getAttribute("aria-label"))`);
      const at = names.indexOf("Figma (desktop app)");
      row("the market lists Paper and Paper desktop right after Figma's two tiles", at > 0 && names[at - 1] === "Figma" && names[at + 1] === "Paper" && names[at + 2] === "Paper (desktop app)", names);
      const marks = await ev(`["Paper", "Paper (desktop app)"].map((n) => { const t = document.querySelector('.cx-sheet .tilec[aria-label="' + n + '"]');
        const b = t?.querySelector(".brand"); return { n, plain: !b || b.classList.contains("brand-plain"), d: b?.querySelector("path")?.getAttribute("d") ?? null, bg: b ? getComputedStyle(b).backgroundColor : null }; })`);
      row("both Paper tiles wear Paper's own mark on its blue", marks.every((m) => !m.plain && m.d === "M39 24H24V6H6V24H24V39H0V6H6V0H39V24Z" && m.bg === "rgb(129, 173, 236)"), marks);
      const lines = await ev(`[...document.querySelectorAll(".cx-sheet .tilec")].filter((t) => /^Paper/.test(t.getAttribute("aria-label"))).map((t) => t.textContent)`);
      row("the Paper tiles read Designs and Desktop app", js(lines) === js(["PaperDesigns", "Paper desktopDesktop app"]), lines);
    }
    for (const mode of ["dark", "light"]) {
      await face(mode);
      await shoot(`${look}-${mode}-market`, SHEET);
    }

    if (look === "default") {
      await ev(`(() => { document.querySelector('.cx-sheet .tilec[aria-label="Paper (desktop app)"]').click(); return true; })()`);
      const servers = async () => (await api.call("mcp.list", { spaceId: space.id })).servers;
      const added = await until(async () => (await servers()).find((s) => s.name === "realm-paper-desktop") ?? null, 10_000, "the Paper desktop row");
      row("Paper desktop adds its loopback server with no sign-in", added.url === `http://127.0.0.1:${PAPER_PORT}/mcp` && added.transport === "http" && added.authKind === "none",
        { url: added.url, transport: added.transport, authKind: added.authKind, oauthStatus: added.oauthStatus });
      row("…and opens no browser", (await ev(`window.__opened.length`)) === 0, await ev(`window.__opened`));
      if (await ev(`!!document.querySelector(${js(SHEET)})`)) await closeSheet();
      const tools = await api.call("mcp.tools.list", { id: added.id });
      row("the hub lists the stub's tool through Paper Desktop's port", tools.tools?.some((t) => t.name === "get_basic_info"), tools);
      row("…and the stub saw the hub's initialize and tools/list", stub.lines.includes("rpc initialize") && stub.lines.includes("rpc tools/list"), stub.lines.filter((l) => l.startsWith("rpc ")));
      await until(() => ev(`(document.querySelector(${js(PAPER_ROW)})?.textContent ?? "").includes("1 tool") || null`), 15_000, "the row's tool count");
      const rowState = await ev(`(() => { const r = document.querySelector(${js(PAPER_ROW)}); return { text: r.textContent, buttons: r.querySelectorAll("button").length, dot: r.querySelector(".sdot")?.dataset.dot ?? null }; })()`);
      row("the Paper desktop row reads 1 tool, with nothing to press", rowState.text.includes("1 tool") && rowState.buttons === 0 && rowState.dot === "g", rowState);
    } else {
      await closeSheet();
      await until(() => ev(`!!document.querySelector(${js(PAPER_ROW)})`), 10_000, "the Paper desktop row");
    }
    for (const mode of ["dark", "light"]) {
      await face(mode);
      await shoot(`${look}-${mode}-row`, PAPER_ROW, 24);
    }
  }
} catch (err) {
  row("the check ran to the end", false, String(err?.stack ?? err));
  await app.screenshot(path.join(OUT, "failure.png")).catch(() => {});
} finally {
  api?.close();
  stub?.child.kill("SIGKILL");
  reapPort(PAPER_PORT);
  await app.stop();
  fs.rmSync(fakeHome, { recursive: true, force: true });
}
