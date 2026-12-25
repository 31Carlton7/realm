/**
 * Live check: a Markdown file in the Documents pane's rich view reads as a centred column, its
 * front-matter as properties, and a file from outside the space says so in the document's own bar
 * (run with: node apps/desktop/scripts/markdown-viewer-live.mjs, after `pnpm build`)
 *
 * Writes one sample document — front-matter with a long value, a nested map and a list; a table; code;
 * a task list; a quote; a picture — inside the space's folder and outside it, makes both this session's
 * files, opens each from the side Documents pane, focuses the pane so it fills the window, and measures
 * and shoots it in the dark face and the light one. A build without these changes still runs, so the
 * same script takes the before shots (LIVE_TAG=before).
 *
 * Ports: LIVE_SERVER_PORT (8847), LIVE_CDP_PORT (9287); refuses to run on a port somebody holds. HOME
 * and REALM_HOME are both scratch. Shots go to LIVE_SHOTS, else LIVE_OUT (the CI artifact).
 */
import { execFileSync } from "node:child_process";
import { connect } from "node:net";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import zlib from "node:zlib";
import { fileURLToPath } from "node:url";
import { daemonToken, stopDaemons, tokenProtocols } from "./lib/daemon-token.mjs";
import { openSideTool } from "./lib/side-tools.mjs";
import { spawnLiveElectron, reapPort } from "./lib/live-app.mjs";
import { setupLiveSpace } from "./lib/onboarding.mjs";
import { MOD_KEY } from "./lib/mod-key.mjs";

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../..");
const UNTHROTTLED = ["--disable-backgrounding-occluded-windows", "--disable-renderer-backgrounding", "--disable-background-timer-throttling"];
const CDP_PORT = Number(process.env.LIVE_CDP_PORT ?? 9287), SERVER_PORT = Number(process.env.LIVE_SERVER_PORT ?? 8847);
const SHOTS = process.env.LIVE_SHOTS ?? process.env.LIVE_OUT ?? path.join(os.tmpdir(), "realm-markdown-viewer-shots");
const TAG = process.env.LIVE_TAG ?? "after";
const scratch = fs.mkdtempSync(path.join(os.tmpdir(), "realm-markdown-viewer-"));
const home = path.join(scratch, "home");
const user = path.join(scratch, "user");
const outside = path.join(user, "notes", "field-trip");
let electron = null;
let ownsPorts = false;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const portFree = (port) => new Promise((resolve) => {
  const s = connect({ port, host: "127.0.0.1" });
  s.once("connect", () => { s.destroy(); resolve(false); });
  s.once("error", () => resolve(true));
});

async function until(fn, ms, tag) {
  const t0 = Date.now();
  for (;;) {
    const v = await fn();
    if (v) return v;
    if (Date.now() - t0 > ms) throw new Error(`timeout:${tag}`);
    await sleep(150);
  }
}

function socket(url, protocols) {
  const ws = new WebSocket(url, protocols);
  let id = 0;
  const pending = new Map();
  const ready = new Promise((res) => ws.addEventListener("open", res));
  ws.addEventListener("message", (m) => {
    const msg = JSON.parse(m.data);
    if (msg.id !== undefined) pending.get(msg.id)?.(msg);
  });
  return { ws, ready, pending, next: () => ++id };
}

function cdp(wsUrl) {
  const s = socket(wsUrl);
  return {
    ready: s.ready,
    send: (method, params) => new Promise((res, rej) => {
      const i = s.next();
      s.pending.set(i, (msg) => (msg.error ? rej(new Error(msg.error.message)) : res(msg.result)));
      s.ws.send(JSON.stringify({ id: i, method, params }));
    }),
  };
}

function rpc(port, token) {
  const s = socket(`ws://127.0.0.1:${port}`, tokenProtocols(token));
  return {
    ready: s.ready,
    call: (method, params) => new Promise((res, rej) => {
      const i = String(s.next());
      s.pending.set(i, (msg) => (msg.ok ? res(msg.result) : rej(new Error(`${method}: ${msg.error?.message}`))));
      s.ws.send(JSON.stringify({ id: i, method, params }));
    }),
  };
}

async function evalIn(c, expr) {
  const r = await c.send("Runtime.evaluate", { expression: expr, awaitPromise: true, returnByValue: true });
  if (r.exceptionDetails) throw new Error(`page exception: ${r.exceptionDetails.exception?.description ?? r.exceptionDetails.text}`);
  return r.result.value;
}

const check = (name, cond, detail) => {
  if (!cond) process.exitCode = 1;
  console.log(`${cond ? "PASS" : "FAIL"} ${name}${detail !== undefined ? " " + JSON.stringify(detail) : ""}`);
};

function gradientPng(w, h) {
  const rows = [];
  for (let y = 0; y < h; y++) {
    const row = Buffer.alloc(1 + w * 3);
    for (let x = 0; x < w; x++) row.set([40 + Math.round((x * 60) / w), 90 + Math.round((y * 80) / h), 200], 1 + x * 3);
    rows.push(row);
  }
  const crcTable = Array.from({ length: 256 }, (_, n) => { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; return c >>> 0; });
  const crc = (buf) => { let c = 0xffffffff; for (const b of buf) c = crcTable[(c ^ b) & 0xff] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; };
  const chunk = (type, data) => {
    const body = Buffer.concat([Buffer.from(type), data]);
    const len = Buffer.alloc(4); len.writeUInt32BE(data.length);
    const sum = Buffer.alloc(4); sum.writeUInt32BE(crc(body));
    return Buffer.concat([len, body, sum]);
  };
  const ihdr = Buffer.alloc(13); ihdr.writeUInt32BE(w, 0); ihdr.writeUInt32BE(h, 4); ihdr.set([8, 2, 0, 0, 0], 8);
  return Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk("IHDR", ihdr),
    chunk("IDAT", zlib.deflateSync(Buffer.concat(rows))), chunk("IEND", Buffer.alloc(0))]);
}

const SAMPLE = `---
title: Field trip planning
description: "Everything the group needs before the trip: who is driving, what to pack, and the timetable we agreed on at the last meeting, kept in one place so nobody has to scroll back through the chat."
tags: [planning, trips, shared]
owner: Ada Park
due: 2026-12-12
shared: true
route: https://example.com/route
metadata:
  type: reference
  id: f1542ba6-6e1a-41e8-8736-726173cb93c6
  modified: 2026-12-05T18:23:17.878Z
---

# Field trip planning

The trip leaves **Saturday at 8:00**. Bring the signed form and a packed lunch; the bus will not wait. The shared folder is at \`~/Shared/trips/2026-field-trip/forms\`, and the [route map](https://example.com/route) has the stops.

## Who is driving

| Driver | Seats | Leaves from | Notes |
| --- | ---: | --- | --- |
| Ada Park | 4 | North gate | Has the first-aid kit |
| Ben Ortiz | 6 | Library | Can take the cooler and the folding chairs |
| Chen Wu | 3 | Station | Back by 17:00 |

## Packing

- Water bottle and a hat
- A warm layer, because the ridge is windy even in summer
  - Gloves if you get cold easily
- Notebook for the survey

### Before Friday

- [x] Book the bus
- [ ] Collect the signed forms
- [ ] Print the route map

> Leave the site as you found it. Take every piece of litter home with you, including the small ones.

### The timetable script

\`\`\`ts
export const stops = ["North gate", "Library", "Station"];
export function departure(stop: string): string {
  return \`\${stop} at \${8 + stops.indexOf(stop)}:00\`;
}
\`\`\`

![The ridge at noon](ridge.png)

---

Questions go to the group thread.
`;

const READ = `(() => {
  const pane = [...document.querySelectorAll('.documents-pane')].find((p) => p.getBoundingClientRect().width > 0);
  const scroller = pane?.querySelector('.documents-rich-scroll');
  const surface = pane?.querySelector('.documents-rich-surface');
  if (!pane || !surface) return null;
  const s = scroller.getBoundingClientRect();
  const h = surface.querySelector(':scope > h2').getBoundingClientRect();
  const p = [...surface.querySelectorAll(':scope > p')].sort((a, b) => b.textContent.length - a.textContent.length)[0];
  const pr = p.getBoundingClientRect();
  const ctx = document.createElement('canvas').getContext('2d');
  const cs = getComputedStyle(p);
  ctx.font = cs.fontWeight + ' ' + cs.fontSize + ' ' + cs.fontFamily;
  const avg = ctx.measureText(p.textContent).width / p.textContent.length;
  const props = surface.querySelector('.documents-props, pre.documents-raw, .md-code');
  const table = surface.querySelector('.md-table');
  const bodyRows = [...(table?.querySelectorAll('tr') ?? [])].map((tr) => [...tr.querySelectorAll(':scope > td')].map((td) => getComputedStyle(td))).filter((cells) => cells.length);
  return {
    paneWidth: Math.round(s.width),
    textLeft: Math.round(pr.left - s.left), textRight: Math.round(s.left + scroller.clientWidth - pr.right), textWidth: Math.round(pr.width),
    charsPerLine: Math.round(pr.width / avg), headingLeft: Math.round(h.left - s.left),
    first: props ? { cls: props.className, scrolls: props.scrollWidth > props.clientWidth + 1,
      keys: [...surface.querySelectorAll('.documents-props dt')].map((d) => d.textContent) } : null,
    table: table ? { left: Math.round(table.getBoundingClientRect().left - s.left), width: Math.round(table.getBoundingClientRect().width),
      headHeights: [...table.querySelectorAll('th > p')].map((el) => Math.round(el.getBoundingClientRect().height)),
      fills: bodyRows.map((cells) => cells[0].backgroundColor),
      rules: bodyRows.flat().filter((td) => td.borderTopWidth !== '0px' || td.borderBottomWidth !== '0px' || td.backgroundImage !== 'none').length } : null,
    checkboxes: surface.querySelectorAll('li [role=checkbox]').length,
    head: { rows: pane.querySelectorAll('.documents-outside').length + 1, text: pane.querySelector('.documents-head')?.innerText.replace(/\\s+/g, ' ') ?? null,
      height: Math.round(pane.querySelector('.documents-head')?.getBoundingClientRect().height ?? 0) },
  };
})()`;

async function main() {
  fs.mkdirSync(SHOTS, { recursive: true });
  for (const p of [CDP_PORT, SERVER_PORT]) if (!(await portFree(p))) throw new Error(`port ${p} is in use — refusing to run`);
  ownsPorts = true;
  fs.mkdirSync(user, { recursive: true });
  const wrapper = path.join(scratch, "wrapper.mjs");
  fs.writeFileSync(wrapper, ['import { app } from "electron";', 'app.setPath("userData", process.env.LIVE_USER_DATA);',
    "await import(process.env.LIVE_MAIN);"].join("\n"));
  electron = spawnLiveElectron([wrapper, ...UNTHROTTLED], {
    env: { ...process.env, HOME: user, REALM_HOME: home, REALM_ENABLE_FAKE_AGENT: "1", REALM_HTML_MENUS: "1", REALM_PORT: String(SERVER_PORT), REALM_DEVTOOLS_PORT: String(CDP_PORT),
      REALM_SERVER_ENTRY: path.join(repoRoot, "apps/server/dist/main.js"), LIVE_USER_DATA: path.join(scratch, "userData"),
      LIVE_MAIN: path.join(repoRoot, "apps/desktop/out/main/index.js") },
    stdio: ["ignore", "pipe", "pipe"],
  });
  electron.stderr.on("data", () => {}); electron.stdout.on("data", () => {});

  const targets = () => fetch(`http://127.0.0.1:${CDP_PORT}/json/list`).then((r) => r.json()).catch(() => []);
  const target = await until(async () => (await targets()).find((t) => t.type === "page" && t.url.startsWith("file://")), 30000, "renderer target");
  const c = cdp(target.webSocketDebuggerUrl);
  await c.ready;
  await c.send("Runtime.enable");
  await c.send("Emulation.setFocusEmulationEnabled", { enabled: true });
  await setupLiveSpace({ eval: (expr) => evalIn(c, expr) }, "realm");
  await c.send("Emulation.setDeviceMetricsOverride", { width: 1440, height: 900, deviceScaleFactor: 2, mobile: false });
  await evalIn(c, `(() => { const h = document.documentElement; h.removeAttribute('data-window-inactive');
    new MutationObserver(() => h.hasAttribute('data-window-inactive') && h.removeAttribute('data-window-inactive')).observe(h, { attributes: true }); return true; })()`);

  const api = rpc(SERVER_PORT, await daemonToken(home));
  await api.ready;
  const space = (await api.call("spaces.list", {}))[0];
  const session = (await api.call("sessions.listAllFull", {}))[0];
  // Never a billed turn: the onboarding session is moved to the fake agent, and nothing is sent to it.
  await api.call("sessions.setAgent", { id: session.id, agentKind: "fake" }).catch(() => {});

  fs.mkdirSync(outside, { recursive: true });
  const files = { inside: path.join(space.folderPath, "field-trip.md"), outside: path.join(outside, "field-trip.md") };
  for (const abs of Object.values(files)) {
    fs.writeFileSync(abs, SAMPLE);
    fs.writeFileSync(path.join(path.dirname(abs), "ridge.png"), gradientPng(960, 360));
  }
  const q = (s) => `'${s.replace(/'/g, "''")}'`;
  const now = Date.now();
  execFileSync("sqlite3", [path.join(home, "realm.db")], { input: Object.values(files).map((abs, i) =>
    `INSERT INTO artifacts (id, session_id, seq, kind, path, name, ext, ts) VALUES (${q(`${session.id}:${i + 1}`)}, ${q(session.id)}, ${i + 1}, 'output', ${q(abs)}, 'field-trip.md', 'md', ${now - i * 1000});`).join("\n") });

  await openSideTool(c, null, "Documents");
  await until(() => evalIn(c, `document.querySelectorAll('section[aria-label="This session"] [data-entry]').length >= 2`), 20000, "the session's rows");

  const shoot = async (file) => {
    const shot = await c.send("Page.captureScreenshot", { format: "png" });
    fs.writeFileSync(path.join(SHOTS, `${TAG}-${file}.png`), Buffer.from(shot.data, "base64"));
  };
  const setFace = async (face) => {
    await evalIn(c, `(() => { if (!document.querySelector(".palette input")) window.dispatchEvent(new KeyboardEvent("keydown", { key: "k", ${MOD_KEY}: true, bubbles: true })); return true; })()`);
    await until(() => evalIn(c, `!!document.querySelector(".palette input")`), 5000, "the palette");
    const label = `Theme: ${face[0].toUpperCase()}${face.slice(1)}`;
    await evalIn(c, `(() => { const input = document.querySelector(".palette input");
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value").set.call(input, ${JSON.stringify(label)});
      input.dispatchEvent(new Event("input", { bubbles: true })); return true; })()`);
    await until(() => evalIn(c, `(() => { const hit = [...document.querySelectorAll(".palette-list [role=option]")].find((o) => o.querySelector(".palette-label")?.textContent.trim() === ${JSON.stringify(label)});
      if (!hit) return null; hit.click(); return true; })()`), 3000, `palette row ${label}`);
    await sleep(600);
  };
  const open = async (where) => {
    await evalIn(c, `(() => { document.querySelector('.documents-home-tab .documents-tab-label')?.click(); return true; })()`);
    await until(() => evalIn(c, `!!document.querySelector('section[aria-label="This session"] [data-entry]')`), 8000, "home");
    const opened = await evalIn(c, `(() => {
      const rows = [...document.querySelectorAll('section[aria-label="This session"] [data-entry]')];
      const row = rows.find((r) => r.dataset.entry.endsWith(${JSON.stringify(where === "outside" ? ":2" : ":1")}));
      if (!row) return false; row.querySelector(':scope > .library-open').click(); return true; })()`);
    if (!opened) throw new Error(`no row for the ${where} file`);
    await until(() => evalIn(c, `!!document.querySelector('.documents-editor .ProseMirror h1')`), 10000, `${where} drawn`);
    await sleep(800);
  };
  // ⌘⇧F from inside the pane: the side panel's focus is the full view, taking the main panes' place.
  const paneWidth = () => evalIn(c, `Math.round([...document.querySelectorAll('.documents-pane')].find((p) => p.getBoundingClientRect().width > 0)?.getBoundingClientRect().width ?? 0)`);
  const focusPane = async (on) => {
    const before = await paneWidth();
    await evalIn(c, `(() => { const pane = [...document.querySelectorAll('.documents-pane')].find((p) => p.getBoundingClientRect().width > 0);
      pane?.querySelector('.documents-rich-scroll')?.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true })); return true; })()`);
    for (const type of ["keyDown", "keyUp"]) {
      await c.send("Input.dispatchKeyEvent", { type, modifiers: 4 | 8, key: "F", code: "KeyF", windowsVirtualKeyCode: 70, nativeVirtualKeyCode: 70 });
    }
    return until(async () => { const w = await paneWidth(); return on ? w > before + 200 : w < before - 200; }, 4000, on ? "full view" : "back to the split").catch(() => false);
  };

  for (const face of ["dark", "light"]) {
    await setFace(face);
    for (const where of ["outside", "inside"]) {
      await open(where);
      const focused = await focusPane(true);
      await sleep(700);
      const m = await evalIn(c, READ);
      console.log(`INFO ${face} ${where} focused=${focused} ${JSON.stringify(m)}`);
      await shoot(`${face}-${where}`);
      await focusPane(false);
      await sleep(500);
      if (where === "outside") await shoot(`${face}-${where}-split`);
      if (TAG === "before" || !m) continue;
      check(`${face} ${where}: the column is centred, headings on its edge`, Math.abs(m.textLeft - m.textRight) <= 2 && m.headingLeft === m.textLeft, m);
      check(`${face} ${where}: the measure reads at 60-90 characters`, m.charsPerLine >= 60 && m.charsPerLine <= 90, m.charsPerLine);
      check(`${face} ${where}: front-matter is properties, with no sideways scroll`, m.first?.cls === "documents-props" && !m.first.scrolls && m.first.keys.includes("modified"), m.first);
      check(`${face} ${where}: every other body row carries a stripe, with no rule between rows`, m.table?.fills.length === 3 && m.table.fills[1] !== m.table.fills[2] && m.table.rules === 0, m.table);
      check(`${face} ${where}: the table runs past the measure to keep its head on one line`, m.table?.width > m.textWidth && new Set(m.table.headHeights).size === 1 && m.table.headHeights[0] < 24, { textWidth: m.textWidth, ...m.table });
      check(`${face} ${where}: the task list draws its boxes`, m.checkboxes === 3, m.checkboxes);
      check(`${face} ${where}: one bar over the document`, m.head.rows === 1, m.head);
      if (where === "outside") check(`${face} outside: the bar says Read-only and where`, /Read-only/.test(m.head.text) && /notes\/field-trip/.test(m.head.text), m.head.text);
    }
  }
}

main()
  .catch((e) => { console.error("FAIL", e.message); process.exitCode = 1; })
  .finally(async () => {
    await stopDaemons(home).catch(() => {});
    if (electron && electron.exitCode === null) { electron.kill("SIGTERM"); await sleep(1500); if (electron.exitCode === null) electron.kill("SIGKILL"); }
    if (ownsPorts) for (const port of [SERVER_PORT, CDP_PORT]) reapPort(port);
    fs.rmSync(scratch, { recursive: true, force: true });
    process.exit();
  });
