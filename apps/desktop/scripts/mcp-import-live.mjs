/**
 * Live check for Connections ▸ Add connection ▸ From your other tools
 * (run: node apps/desktop/scripts/mcp-import-live.mjs, after `pnpm build`).
 *
 * The built app boots quietly on a scratch REALM_HOME with HOME pointed at a fixture home that holds
 * Claude Code's, Claude Desktop's, Codex's, Cursor's, Gemini CLI's, Antigravity's, VS Code's and
 * Windsurf's MCP configs, each in its own format, and a project folder with a `.mcp.json`. Every key
 * in them is a stand-in. Nothing is dialled: imported servers are switched off before any session
 * could start them.
 *
 *   import-sheet       the preview: one line per server in groups, catalog ones as their connector.
 *   import-details     the same, with the details of the probe and the long-variable server open.
 *   import-after       Connections with the imported servers, Linear waiting on its sign-in.
 *   import-again       the preview opened again: what was added reads as Added.
 *
 * Every capture is taken dark and light, into LIVE_OUT.
 */
import { execFileSync, spawn } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { daemonToken, tokenProtocols } from "./lib/daemon-token.mjs";
import { desktopRoot, freePort, launchLiveApp, sleep, until } from "./lib/live-app.mjs";
import { setupLiveSpace } from "./lib/onboarding.mjs";

const OUT = process.env.LIVE_OUT ?? path.join(os.tmpdir(), "realm-mcp-import-live");
fs.mkdirSync(OUT, { recursive: true });
const js = (v) => JSON.stringify(v);
const check = (name, ok, detail) => {
  if (!ok) process.exitCode = 1;
  console.log(`${ok ? "PASS" : "FAIL"} ${name}${detail !== undefined ? ` ${js(detail)}` : ""}`);
};

/* ── The fixture home ─────────────────────────────────────────────────────────────────────── */
const KEY = "stand-in-key-0123456789";
/** Stand-ins shaped like the keys people leave on command lines and in addresses. None may be drawn. */
const FAKES = ["Pw9xQ2fake", "ghp_Fake0a1B2c3D4e5F6g7H8i9J0", "sk-Fake9x2Lq7Rt4Vw1Zp8", "AbCdEfGhIjKlMnOpQrStUvWx", "abc123def456", "sk-default-Secret42",
  // Round 4: values with a `$NAME` or `${NAME:default}` inside, secret flags and an AWS-shaped key.
  "xK9!$QW7RT2M", "ab-$ZZTOPSECRET9", "sk_live_abc123", "correct-horse-staple", "482913", "AKIAIOSFODNN7EXAMPLE",
  // Round 5: a padded base64 key, which ends in `=` like an assignment.
  "c3RhbmRJbkJhc2U2NEtleQ=="];
const [PG, GHP, SK, MIXED, SHORT, DEFAULT, DOLLAR_PW, DOLLAR_HEADER, LIVE, PHRASE, PIN, AKIA, PADDED] = FAKES;
/** Fragments a note quoting `$NAME` out of those values would draw. */
const FRAGMENTS = ["QW7RT2M", "ZZTOPSECRET9", "c3RhbmRJbkJhc2U2NEtleQ"];
const scratch = fs.mkdtempSync(path.join(os.tmpdir(), "realm-mcp-import-"));
const home = path.join(scratch, "home");
const project = path.join(home, "Projects", "atlas");
const write = (rel, text) => { const p = path.join(home, rel); fs.mkdirSync(path.dirname(p), { recursive: true }); fs.writeFileSync(p, text); };
const json = (v) => JSON.stringify(v, null, 2);
write(".claude.json", json({ mcpServers: {
  playwright: { type: "stdio", command: "npx", args: ["@playwright/mcp@latest"], env: {} },
  exa: { type: "http", url: "https://mcp.exa.ai/mcp", headers: { "x-api-key": KEY, "X-Extra": DOLLAR_HEADER } },
  linear: { type: "stdio", command: "npx", args: ["-y", "mcp-remote", "https://mcp.linear.app/sse"] },
} }));
write("Library/Application Support/Claude/claude_desktop_config.json", json({ mcpServers: {
  playwright: { command: "npx", args: ["@playwright/mcp@latest"] },
  filesystem: { command: "npx", args: ["-y", "@modelcontextprotocol/server-filesystem", "/Users/me/Documents"] },
  "secrets-probe": { command: "npx", env: { K: `\${API_KEY:-${DEFAULT}}`, DB_PASSWORD: DOLLAR_PW, OTHER: `\${API_KEY:${LIVE}}` }, args: [
    DOLLAR_PW, `\${API_KEY:${LIVE}}`, "--passphrase", PHRASE, "--pin", PIN, "-e", AKIA, PADDED,
    "-y", "probe-mcp", `postgres://u:${PG}@localhost/db`, "-e", `GITHUB_PERSONAL_ACCESS_TOKEN=${GHP}`, `API_KEY=${SK}`,
    "--pat", GHP, "--config", `{"apiKey":"${SK}"}`, "--access-token", `-${SHORT}`, `https://h.example.com/u/${MIXED}/mcp?api_key=${SK}`,
    `https://h.example.com/k/${SHORT}/mcp`,
  ] },
} }));
write(".codex/config.toml", [
  "[mcp_servers.browserbase]", "command = \"npx\"", "args = [\"@browserbasehq/mcp\"]",
  "[mcp_servers.browserbase.env]", `BROWSERBASE_API_KEY = "${KEY}"`, `BROWSERBASE_PROJECT_ID = "stand-in"`,
  "[mcp_servers.notion]", "url = \"https://mcp.notion.com/mcp\"",
].join("\n"));
/** A server with a long list of variables, switched off where it is: its row counts them, and its
 *  details list the names. */
const REPL_ENV = Object.fromEntries(Array.from({ length: 24 }, (_, i) => [`REPL_SETTING_${String(i + 1).padStart(2, "0")}`, "stand-in"]));
write(".cursor/mcp.json", json({ mcpServers: {
  memory: { command: "npx", args: ["-y", "@modelcontextprotocol/server-memory"], disabled: true },
  node_repl: { command: "npx", args: ["-y", "node-repl-mcp"], env: REPL_ENV, disabled: true },
} }));
write(".gemini/settings.json", json({ mcpServers: { deepwiki: { httpUrl: "https://mcp.deepwiki.com/mcp" } } }));
write("Library/Application Support/Code/User/mcp.json", `{
  // VS Code asks for the token when it starts the server.
  "inputs": [{ "type": "promptString", "id": "tavily-key", "password": true }],
  "servers": { "tavily": { "type": "http", "url": "https://mcp.tavily.com/mcp", "headers": { "Authorization": "Bearer \${input:tavily-key}" } } },
}`);
write(".codeium/windsurf/mcp_config.json", json({ mcpServers: { granola: { serverUrl: "https://mcp.granola.ai/mcp" } } }));
write("Projects/atlas/.mcp.json", json({ mcpServers: { "atlas-db": { type: "stdio", command: "./scripts/db-mcp", env: { DATABASE_URL: `postgres://${KEY}@localhost/atlas` } } } }));

/* ── The app ──────────────────────────────────────────────────────────────────────────────── */
function rpc(port, token) {
  const ws = new WebSocket(`ws://127.0.0.1:${port}`, tokenProtocols(token));
  let id = 0;
  const pending = new Map();
  ws.addEventListener("message", (m) => { const msg = JSON.parse(m.data); if (msg.id !== undefined) pending.get(String(msg.id))?.(msg); });
  return {
    ready: new Promise((res) => ws.addEventListener("open", res)),
    call: (method, params) => new Promise((res, rej) => {
      const i = String(++id);
      pending.set(i, (msg) => (msg.ok ? res(msg.result) : rej(new Error(`${method}: ${msg.error?.message}`))));
      ws.send(js({ id: i, method, params }));
    }),
    close: () => ws.close(),
  };
}

const httpPort = await freePort();
const web = spawn("python3", ["-m", "http.server", String(httpPort), "--bind", "127.0.0.1"], { cwd: path.join(desktopRoot, "out/renderer"), stdio: "ignore" });
const rendererUrl = `http://127.0.0.1:${httpPort}/index.html`;
let app = null, api = null;

async function teardown() {
  api?.close();
  await app?.stop().catch(() => {});
  web.kill();
  fs.rmSync(scratch, { recursive: true, force: true });
}

const evalIn = (expr) => app.page.eval(expr);
const button = (scope, label) => `[...(${scope}).querySelectorAll('button')].find((b) => b.textContent.trim() === ${js(label)})`;
const DIALOG = `document.querySelector('.sheet[role="dialog"]')`;
const sql = (query) => execFileSync("/usr/bin/sqlite3", [path.join(app.home, "realm.db"), query], { encoding: "utf8" }).trim();

async function setTheme(theme) {
  await api.call("settings.set", { key: "ui.theme", value: theme });
  await until(() => evalIn(`document.documentElement.dataset.mode === ${js(theme)}`), 5_000, theme);
  await sleep(600);
}

/** The page is clear over the window's material, which a CDP capture does not hold, so each capture
 *  is laid over the theme's page colour, made solid over a ground like the material's. */
async function flatten() {
  const { r, g, b } = await evalIn(`(() => {
    const probe = document.createElement("div");
    probe.style.background = "var(--page)";
    document.body.append(probe);
    const colour = getComputedStyle(probe).backgroundColor;
    probe.remove();
    const base = document.documentElement.dataset.mode === "light" ? "rgb(246 246 246)" : "rgb(30 30 30)";
    const ctx = Object.assign(document.createElement("canvas"), { width: 1, height: 1 }).getContext("2d");
    ctx.fillStyle = base; ctx.fillRect(0, 0, 1, 1);
    ctx.fillStyle = colour; ctx.fillRect(0, 0, 1, 1);
    const [r, g, b] = ctx.getImageData(0, 0, 1, 1).data;
    return { r, g, b };
  })()`);
  await app.page.send("Emulation.setDefaultBackgroundColorOverride", { color: { r, g, b, a: 1 } });
}

const rect = (sel) => `(() => { const n = ${sel}; if (!n) return null; const b = n.getBoundingClientRect(); return { x: b.x, y: b.y, width: b.width, height: b.height }; })()`;
async function shoot(name, box) {
  await flatten();
  // The pointer is parked off every row, so no capture holds a hover.
  await app.page.send("Input.dispatchMouseEvent", { type: "mouseMoved", x: 0, y: 0 });
  let r = await evalIn(box);
  for (let i = 0; i < 20; i++) { await sleep(150); const again = await evalIn(box); if (js(again) === js(r)) break; r = again; }
  if (!r) throw new Error(`nothing to capture for ${name}`);
  const pad = 20;
  const file = path.join(OUT, `${name}.png`);
  await app.screenshot(file, { x: Math.max(0, r.x - pad), y: Math.max(0, r.y - pad), width: r.width + pad * 2, height: r.height + pad * 2 });
  console.log(`SCREENSHOT ${file}`);
}

async function openImport() {
  await evalIn(`${button("document", "Add connection")}.click()`);
  await until(() => evalIn(`!!document.querySelector('.cx-sheet')`), 5_000, "the add sheet");
  await evalIn(`${button("document.querySelector('.cx-sheet')", "Review")}.click()`);
  await until(() => evalIn(`!!document.querySelector('.cx-import') || !!${DIALOG}?.querySelector('.empty-state')`), 10_000, "the import list");
}
const closeSheet = () => evalIn(`${button(DIALOG, "Cancel")}.click()`).then(() => until(() => evalIn(`!${DIALOG}`), 5_000, "the sheet to close"));

try {
  await until(() => fetch(rendererUrl).then((r) => r.ok), 10_000, "the renderer over http");
  app = await launchLiveApp({ name: "mcp-import", rendererUrl, keep: !!process.env.LIVE_KEEP, env: { HOME: home, SHELL: "/usr/bin/false", CLAUDE_CONFIG_DIR: "", CODEX_HOME: "" } });
  api = rpc(app.ports.server, await daemonToken(app.home));
  await api.ready;
  await setupLiveSpace(app.page, "Atlas");
  await evalIn("location.reload()").catch(() => {});
  await until(() => evalIn(`!!document.querySelector(".sb-list") && !document.querySelector(".onboarding")`).catch(() => false), 20_000, "the ordinary sidebar");
  const space = (await api.call("spaces.list", {})).find((s) => s.name === "Atlas");
  await api.call("projects.create", { spaceId: space.id, name: "atlas", rootPath: project });
  await app.page.send("Emulation.setDeviceMetricsOverride", { width: 1280, height: 1000, deviceScaleFactor: 2, mobile: false });
  // Pressed again until the page is up: under load a press can land while the rail is still settling.
  await until(() => evalIn(`!!document.querySelector('.connections-page-pane') || void document.querySelector('.app-rail .rail-btn[aria-label^="Connections"]').click()`).then((v) => v || sleep(1000).then(() => false)), 30_000, "Connections");

  // The scan itself: what crosses the wire.
  const scan = (await api.call("mcp.import.scan", { spaceId: space.id })).servers;
  check("the scan finds every tool's servers and the project's", js(scan.map((s) => s.name).sort()) === js(["atlas-db", "browserbase", "deepwiki", "exa", "filesystem", "granola", "memory", "node_repl", "playwright", "realm-linear", "realm-notion", "secrets-probe", "tavily"]), scan.map((s) => s.name));
  const SECRETS = [KEY, ...FAKES, ...FRAGMENTS];
  check("the scan carries no secret value", SECRETS.every((k) => !js(scan).includes(k)), SECRETS.filter((k) => js(scan).includes(k)));
  check("Linear behind mcp-remote and Notion from Codex map onto their connectors",
    scan.find((s) => s.name === "realm-linear")?.connectorId === "linear" && scan.find((s) => s.name === "realm-notion")?.connectorId === "notion");

  await openImport();
  const ROW = (name) => `[...document.querySelectorAll('.cx-import-item')].find((r) => r.dataset.name === ${js(name)})`;
  const rows = await evalIn(`[...document.querySelectorAll('.cx-import-item')].map((r) => ({ name: r.dataset.name, checked: r.querySelector('.cx-import-pick input').checked, height: r.querySelector('.cx-import-row').getBoundingClientRect().height }))`);
  check("the user's own servers that are on start ticked; the project's, the switched-off ones and one with a hidden key don't", rows.every((r) => r.checked === !["memory", "node_repl", "atlas-db", "secrets-probe"].includes(r.name)), rows);
  check("every row is one line", rows.every((r) => r.height <= 44), rows.map((r) => r.height));
  const groups = await evalIn(`[...${DIALOG}.querySelectorAll('.cx-import-group')].map((g) => g.querySelector('.cx-sec').textContent + ":" + [...g.querySelectorAll('.cx-import-item')].map((r) => r.dataset.name).join(","))`);
  check("servers are grouped: ready, the apps that sign in through Realm, then those to check", js(groups) === js([
    "Ready to add5:playwright,filesystem,browserbase,deepwiki,granola", "Sign in through Realm2:realm-linear,realm-notion",
    "Check before adding6:exa,secrets-probe,memory,node_repl,tavily,atlas-db",
  ]), groups);
  // A group's own checkbox clears every row in it, and ticks them all again.
  const READY = `[...${DIALOG}.querySelectorAll('section.cx-import-group')][0]`;
  const ticked = () => evalIn(`[...${READY}.querySelectorAll('.cx-import-pick input')].filter((b) => b.checked).length`);
  await evalIn(`${READY}.querySelector('.cx-import-head input').click()`);
  const cleared = await ticked();
  await evalIn(`${READY}.querySelector('.cx-import-head input').click()`);
  check("a group's checkbox clears and ticks every row in it", cleared === 0 && (await ticked()) === 5, cleared);
  check("the servers that start unticked on purpose have no select-all", await evalIn(`[...${DIALOG}.querySelectorAll('section.cx-import-group')][2].querySelector('.cx-import-head input') === null`));
  const described = await evalIn(`(() => { const b = ${ROW("secrets-probe")}.querySelector('.cx-import-pick input'); return document.getElementById(b.getAttribute('aria-describedby'))?.textContent ?? ""; })()`);
  check("a row's checkbox is described by why it starts unticked, with its details shut", described.includes("hidden here in case it holds a key"), described);
  const statuses = await evalIn(`Object.fromEntries([...document.querySelectorAll('.cx-import-item')].map((r) => [r.dataset.name, r.querySelector('.state')?.textContent ?? ""]))`);
  check("a row's status is a few words", statuses.memory === "Off in Cursor" && statuses["secrets-probe"] === "Hidden value" && statuses["atlas-db"] === "From a project" && statuses.exa === "Needs setup" && Object.values(statuses).every((t) => t.length <= 16), statuses);
  check("no row draws a command, address or variable list until its details open", !(await evalIn(`${DIALOG}.innerText`)).includes("REPL_SETTING_01") && !(await evalIn(`${DIALOG}.innerText`)).includes("npx"));
  const drawn = await evalIn(`${DIALOG}.innerText`);
  check("the sheet draws no secret value", SECRETS.every((k) => !drawn.includes(k)), SECRETS.filter((k) => drawn.includes(k)));
  for (const theme of ["dark", "light"]) { await setTheme(theme); await shoot(`import-sheet-${theme}`, rect(DIALOG)); }

  // Every row's details open: the redaction holds there too, and a long list of variables is counted.
  const opened = await evalIn(`(() => { const b = [...document.querySelectorAll('.cx-import-more')]; b.forEach((x) => x.click()); return b.length; })()`);
  await sleep(200);
  const all = await evalIn(`${DIALOG}.innerText`);
  check("with every row's details open, the sheet still draws no secret value", opened === rows.length && SECRETS.every((k) => !all.includes(k)), SECRETS.filter((k) => all.includes(k)));
  check("the long-variable server's details count its settings and keep its key", (await evalIn(`${ROW("node_repl")}.querySelector('.cx-import-detail').innerText`)).includes("24 settings")
    && (await evalIn(`${ROW("node_repl")}.querySelector('.n').textContent`)) === "Node repl");
  await evalIn(`[...document.querySelectorAll('.cx-import-more')].filter((b) => !['secrets-probe', 'node_repl'].includes(b.closest('.cx-import-item').dataset.name)).forEach((b) => b.click())`);
  await evalIn(`${ROW("secrets-probe")}.scrollIntoView({ block: "start" })`);
  for (const theme of ["dark", "light"]) { await setTheme(theme); await shoot(`import-details-${theme}`, rect(DIALOG)); }
  await evalIn(`[...document.querySelectorAll('.cx-import-more[aria-expanded="true"]')].forEach((b) => b.click())`);

  // Leave filesystem out (the probe starts unticked), take the project's server, add the rest.
  for (const name of ["filesystem", "atlas-db"]) await evalIn(`${ROW(name)}.querySelector('.cx-import-pick input').click()`);
  await evalIn(`${button(DIALOG, "Add 9 servers")}.click()`);
  await until(() => evalIn(`!${DIALOG}`), 10_000, "the import to finish");

  const listed = (await api.call("mcp.list", { spaceId: space.id })).servers;
  // Switched off at once, so no session in this run dials a vendor.
  for (const s of listed) await api.call("mcp.setEnabled", { spaceId: space.id, id: s.id, enabled: false });
  check("the nine chosen servers are in the space", js(listed.map((s) => s.name).sort()) === js(["atlas-db", "browserbase", "deepwiki", "exa", "granola", "playwright", "realm-linear", "realm-notion", "tavily"]), listed.map((s) => s.name));
  check("keys land where a typed-in server's do", sql(`SELECT secrets_json FROM mcp_servers WHERE name = 'browserbase'`).includes(KEY) && sql(`SELECT secrets_json FROM mcp_servers WHERE name = 'exa'`).includes(KEY));
  check("Linear takes Realm's own sign-in, with none of the other tool's token", sql(`SELECT url || '|' || secrets_json FROM mcp_servers WHERE name = 'realm-linear'`) === "https://mcp.linear.app/mcp|{}");
  check("the tools' own files are unchanged", fs.readFileSync(path.join(home, ".claude.json"), "utf8").includes("mcp-remote"));

  await until(() => evalIn(`!!document.querySelector('.connections-page-pane > .cx, .connections-page-pane .cx:not(.split)')`), 10_000, "the connections list");
  for (const theme of ["dark", "light"]) { await setTheme(theme); await shoot(`import-after-${theme}`, rect(`document.querySelector('.connections-page-pane > .cx, .connections-page-pane .cx:not(.split)')`)); }

  await openImport();
  const again = await evalIn(`[...document.querySelectorAll('.cx-import-item')].map((r) => ({ name: r.dataset.name, added: r.querySelector('.cx-import-row').hasAttribute('data-added') }))`);
  check("opened again, all but the four left out read as added", again.every((r) => r.added === !["filesystem", "memory", "node_repl", "secrets-probe"].includes(r.name)), again);
  // What is already here is folded away under its own head; open it for the capture.
  await evalIn(`${DIALOG}.querySelector('details.cx-import-group')?.setAttribute('open', '')`);
  for (const theme of ["dark", "light"]) { await setTheme(theme); await shoot(`import-again-${theme}`, rect(DIALOG)); }
  await closeSheet();
} catch (err) {
  process.exitCode = 1;
  console.error(err);
  await app?.screenshot(path.join(OUT, "failure.png")).catch(() => {});
} finally {
  await teardown();
}
