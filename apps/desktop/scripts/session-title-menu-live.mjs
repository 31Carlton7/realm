/**
 * The session title's menu, in the owner's dark and light (Atomize and One, Sky Canyon, panes at 0).
 *
 *   pnpm live session-title-menu
 *
 * Boots the built app quietly on a scratch home with the scripted agent standing in for Claude, and plays
 * a long chat into one session: a picture, headings, a table, code, tool calls and a sub-agent. Then:
 *
 *   - the title's words sit where they sat before the chevron (against the crumb, by the bar's tokens), the
 *     bar still drags the window round the button, and the button is the menu's (`aria-haspopup`);
 *   - the menu opens on a press and on Down, and lists its rows in the reference's order. Rows of slices
 *     not on this branch yet (Mark as unread, Move to section, Open in new window) are skipped by name;
 *   - P pins and R starts the rename, by their letters; A archives, last, since it takes the pane;
 *   - each submenu opens, and each Copy row puts what it says on the clipboard;
 *   - Share makes `<title>.pdf` in this Realm's share folder with the share sheet stubbed (quiet mode),
 *     a real PDF on Letter with the chat's words in it, light on white from Atomize too. Its pages
 *     are drawn to share-pdf-<n>.png (lib/pdf-pages.swift).
 *
 * Pictures of the title at rest, hovered, the menu open and each submenu open go to LIVE_OUT_DIR with
 * results.json.
 */
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import zlib from "node:zlib";
import { launchLiveApp, sleep, until } from "./lib/live-app.mjs";
import { daemonToken, tokenProtocols } from "./lib/daemon-token.mjs";
import { setupLiveSpace } from "./lib/onboarding.mjs";

const OUT = process.env.LIVE_OUT_DIR ?? process.env.LIVE_OUT ?? path.join(os.tmpdir(), "realm-session-title-menu-live");
fs.mkdirSync(OUT, { recursive: true });
const TITLE = "Ship the streaming tokenizer";
/** The reference's rows, in its order. The ones a later slice adds are skipped by name until they land. */
const ROWS = ["Pin", "Rename", "Share", "Copy", "Mark as unread", "Move to project", "Move to section", "Fork", "Open in new window", "Archive", "Delete"];
const LATER = new Set(["Mark as unread", "Move to section", "Open in new window"]);
const SUBMENUS = ["Copy", "Move to project", "Move to section"];
/** `LIVE_PARTS=share` runs Share alone. */
const PARTS = new Set((process.env.LIVE_PARTS || "title,looks,letters,copy,share,archive").split(",").map((p) => p.trim()));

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

/** A gradient PNG written by hand, so the check needs nothing installed to make a picture. */
function gradientPng(w, h) {
  const lines = [];
  for (let y = 0; y < h; y++) {
    const line = Buffer.alloc(1 + w * 3);
    for (let x = 0; x < w; x++) line.set([Math.round((x * 255) / w), Math.round((y * 255) / h), 160], 1 + x * 3);
    lines.push(line);
  }
  const table = Array.from({ length: 256 }, (_, n) => { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; return c >>> 0; });
  const crc = (buf) => { let c = 0xffffffff; for (const b of buf) c = table[(c ^ b) & 0xff] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; };
  const chunk = (type, data) => {
    const body = Buffer.concat([Buffer.from(type), data]);
    const len = Buffer.alloc(4); len.writeUInt32BE(data.length);
    const sum = Buffer.alloc(4); sum.writeUInt32BE(crc(body));
    return Buffer.concat([len, body, sum]);
  };
  const ihdr = Buffer.alloc(13); ihdr.writeUInt32BE(w, 0); ihdr.writeUInt32BE(h, 4); ihdr.set([8, 2, 0, 0, 0], 8);
  return Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk("IHDR", ihdr),
    chunk("IDAT", zlib.deflateSync(Buffer.concat(lines))), chunk("IEND", Buffer.alloc(0))]);
}

/* A long chat in every shape the PDF has to keep whole: prose under headings, a table, code, tool calls
   and a sub-agent's line, over three turns. */
const CODE = ["```ts", ...Array.from({ length: 18 }, (_, i) => `export const step${i} = (chunk: string): number => chunk.length * ${i + 1};`), "```"].join("\n");
const PROSE = (n) => Array.from({ length: n }, (_, i) => `Paragraph ${i + 1}: the tokenizer reads one chunk at a time and hands each token on as soon as it is whole, so a slow source never holds the parser up.`).join("\n\n");
const SCRIPT = [
  { on: "TM one", emit: [
    { kind: "tool", name: "Read", input: { file_path: "src/tokenizer.ts" }, result: "export function tokenize(src: string) { return src.split(' '); }" },
    { kind: "tool", name: "Bash", input: { command: "pnpm vitest run tokenizer" }, result: "Tests  4 passed (4)" },
    { kind: "text", text: `## The plan\n\n${PROSE(3)}\n\n| File | Lines | Change |\n| --- | ---: | --- |\n| tokenizer.ts | 42 | streams |\n| parser.ts | 118 | reads tokens |\n| index.ts | 9 | exports |\n\n${CODE}\n\nTokenizerWordsMarker is the word this check looks for in the PDF.` },
  ] },
  { on: "TM two", emit: [
    { kind: "tool", name: "Task", input: { description: "Check the parser tests", prompt: "Run the parser tests and say what fails.", subagent_type: "Explore" }, result: "All parser tests pass." },
    { kind: "tool", name: "Edit", input: { file_path: "src/tokenizer.ts", old_string: "return src.split(' ');", new_string: "return stream(src);" }, result: "ok" },
    { kind: "text", text: `## What changed\n\n${PROSE(6)}\n\n${CODE}\n\n### Next\n\n${PROSE(4)}` },
  ] },
  { on: "TM three", emit: [{ kind: "text", text: `## Done\n\n${PROSE(8)}\n\nThe last reply ends here.` }] },
];

const ATOMIZE = { id: "atomize-color-theme", label: "Atomize", mode: "dark", seed: { bg: "#282c34", ink: "#abb2bf", accent: "#6494ed", green: "#43d08a", orange: "#e0c285", red: "#ff6347",
  syntax: { comment: "#5c6370", keyword: "#c678dd", string: "#98c379", number: "#d19a66", title: "#61afef", type: "#e5c07b", attr: "#e06c75" } }, source: { file: "Atomize-color-theme.json", derived: [] } };
const HIS = { "ui.themeName.dark": ATOMIZE.id, "ui.themeName.light": "one", "ui.background": "sky-canyon", "ui.paneAlpha": 0 };
const LOOKS = [["dark", { ...HIS, "ui.theme": "dark" }], ["light", { ...HIS, "ui.theme": "light" }]];

/* Run in main. Times each step of a print (the page written and loaded, then printed) and keeps a copy of
   the page, so a hang says where it is and the page can be printed again by parts. */
function timeSteps(require, pageCopy) {
  const fs = require("fs");
  const { BrowserWindow } = require("electron");
  const steps = (globalThis.__shareSteps = []);
  const log = (step, extra = {}) => steps.push({ step, at: Date.now(), ...extra });
  const loadFile = BrowserWindow.prototype.loadFile;
  BrowserWindow.prototype.loadFile = function (file, ...rest) {
    if (!String(file).includes("realm-pdf-")) return loadFile.call(this, file, ...rest);
    if (!fs.existsSync(pageCopy)) fs.copyFileSync(file, pageCopy);
    log("loadFile", { bytes: fs.statSync(file).size, lazy: fs.readFileSync(file, "utf8").split('loading="lazy"').length - 1 });
    return loadFile.call(this, file, ...rest).then((v) => { log("loaded"); return v; }, (e) => { log("load failed", { e: String(e) }); throw e; });
  };
  const proto = Object.getPrototypeOf(BrowserWindow.getAllWindows()[0].webContents);
  const printToPDF = proto.printToPDF;
  proto.printToPDF = function (o) {
    log("printToPDF", { tagged: o?.generateTaggedPDF, outline: o?.generateDocumentOutline });
    return printToPDF.call(this, o).then((b) => { log("printed", { bytes: b.length }); return b; }, (e) => { log("print failed", { e: String(e) }); throw e; });
  };
  return true;
}

/* Run in main. Prints the kept page again with one thing taken out at a time, in the same shut window,
   each step capped at 30 s. */
async function printProbes(require, pageCopy) {
  const fs = require("fs"), os = require("os"), path = require("path");
  const { BrowserWindow } = require("electron");
  const full = fs.readFileSync(pageCopy, "utf8");
  const variants = {
    full: full,
    "no lazy": full.replaceAll(' loading="lazy"', "").replaceAll(' decoding="async"', ""),
    "no pictures": full.replace(/<figure class="pic">[\s\S]*?<\/figure>/g, "").replace(/<img [^>]*>/g, ""),
    "no faces": full.replace(/@font-face\s*\{[^}]*\}/g, ""),
    "no folds": full.replace(/<(\/?)(details|summary)\b/g, "<$1div"),
    "short text": full.replace(/<body[\s\S]*$/, (body) => body.replace(/>([^<]{80})[^<]+</g, ">$1<")),
    "untagged": full,
    "shown": full,
  };
  const out = [];
  for (const [name, html] of Object.entries(variants)) {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "realm-pdf-"));
    const file = path.join(dir, "page.html");
    fs.writeFileSync(file, html);
    const win = new BrowserWindow({ show: false, width: 816, height: 1056, webPreferences: { sandbox: true, javascript: false, contextIsolation: true,
      nodeIntegration: false, spellcheck: false, offscreen: name !== "shown", partition: "realm-print" } });
    const race = (p) => Promise.race([p.then(() => "ok", (e) => `failed: ${e}`), new Promise((r) => setTimeout(() => r("timed out"), 30_000))]);
    const t0 = Date.now();
    const load = await race(win.loadFile(file));
    const t1 = Date.now();
    const print = load === "ok" ? await race(win.webContents.printToPDF({ pageSize: "Letter", printBackground: true, displayHeaderFooter: true,
      headerTemplate: "<span></span>", footerTemplate: "<span></span>", generateTaggedPDF: name !== "untagged", generateDocumentOutline: name !== "untagged" })) : "skipped";
    const t2 = Date.now();
    out.push({ name, bytes: html.length, load, loadMs: t1 - t0, print, printMs: t2 - t1 });
    win.destroy();
    fs.rmSync(dir, { recursive: true, force: true });
  }
  return out;
}

const scratch = fs.mkdtempSync(path.join(os.tmpdir(), "realm-title-menu-"));
const scriptFile = path.join(scratch, "fake-script.json");
fs.writeFileSync(scriptFile, JSON.stringify(SCRIPT));
const fakeHome = path.join(scratch, "home");
fs.mkdirSync(fakeHome);

const W = 1440, H = 900;
const app = await launchLiveApp({
  name: "session-title-menu", inspect: true, timeoutMs: 60_000,
  args: ["--disable-renderer-backgrounding", "--disable-background-timer-throttling", "--disable-backgrounding-occluded-windows"],
  env: { HOME: fakeHome, REALM_FAKE_STANDS_IN: "claude,codex", REALM_FAKE_SCRIPT: scriptFile },
});
const { page, main } = app;
const ev = (expr) => page.eval(expr);
const STORE = `(() => { const el = document.querySelector('.app'); const k = Object.keys(el).find((x) => x.startsWith('__reactFiber$'));
  for (let f = el[k]; f; f = f.return) { const v = f.memoizedProps?.value; if (v && typeof v.getState === 'function') return v; } return null; })()`;

const centre = (selector) => ev(`(() => { const el = document.querySelector(${JSON.stringify(selector)}); if (!el) return null;
  const r = el.getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 }; })()`);
const mouse = async (type, at) => page.send("Input.dispatchMouseEvent", { type, x: at.x, y: at.y, button: type === "mouseMoved" ? "none" : "left", clickCount: type === "mouseMoved" ? 0 : 1 });
/** A real press in the middle of what `selector` finds. */
const press = async (selector) => {
  const at = await centre(selector);
  if (!at) return false;
  for (const type of ["mouseMoved", "mousePressed", "mouseReleased"]) await mouse(type, at);
  return true;
};
const KEYS = { Escape: ["Escape", 27], Enter: ["Enter", 13], ArrowDown: ["ArrowDown", 40] };
const key = async (k) => {
  const [code, vk] = KEYS[k] ?? [`Key${k.toUpperCase()}`, k.toUpperCase().charCodeAt(0)];
  const text = k === "Enter" ? "\r" : KEYS[k] ? null : k;
  await page.send("Input.dispatchKeyEvent", { type: text ? "keyDown" : "rawKeyDown", key: k, code, windowsVirtualKeyCode: vk, ...(text ? { text } : {}) });
  await page.send("Input.dispatchKeyEvent", { type: "keyUp", key: k, code, windowsVirtualKeyCode: vk });
};
const TITLE_BTN = ".panel-title-menu";
/* A dismissed menu stays a moment as it fades (`.leave`); it is not open, and a press on the title then puts it away. */
const MENU = `[role="menu"][aria-label="Actions for ${TITLE}"]:not(.leave)`;
const menuOpen = (label = null) => ev(`!!document.querySelector(${JSON.stringify(label ? `[role="menu"][aria-label="${label}"]:not(.leave)` : MENU)})`);
const listed = (label = null) => ev(`[...(document.querySelector(${JSON.stringify(label ? `[role="menu"][aria-label="${label}"]` : MENU)})?.querySelectorAll('[role^="menuitem"]') ?? [])]
  .map((r) => ({ name: r.querySelector(".menu-label")?.textContent ?? r.textContent, key: r.querySelector(".menu-kbd")?.textContent ?? null, off: r.disabled, title: r.title || null }))`);
/** A real press on a row of the open menu (or of the submenu named `label`). */
const pickRow = async (name, label = null) => {
  const ok = await ev(`(() => { document.querySelectorAll("[data-live-pick]").forEach((x) => x.removeAttribute("data-live-pick"));
    const m = document.querySelector(${JSON.stringify(label ? `[role="menu"][aria-label="${label}"]` : MENU)});
    const r = [...(m?.querySelectorAll('[role^="menuitem"]') ?? [])].find((x) => (x.querySelector(".menu-label")?.textContent ?? x.textContent) === ${JSON.stringify(name)});
    r?.setAttribute("data-live-pick", ""); return !!r; })()`);
  return ok && press("[data-live-pick]");
};
const openTitleMenu = async () => {
  if (await menuOpen()) return true;
  await until(() => ev(`!document.querySelector('[role="menu"]')`), 5_000, "the last menu to fade");
  await press(TITLE_BTN);
  return until(() => menuOpen(), 5_000, "the title menu");
};
const closeMenus = async () => {
  for (let i = 0; i < 3 && (await ev(`!!document.querySelector('[role="menu"]:not(.leave)')`)); i++) { await key("Escape"); await sleep(250); }
  await until(() => ev(`!document.querySelector('[role="menu"]')`), 5_000, "the menus to fade").catch(() => null);
};
/** The bar and the menus round it, at the window's own scale. */
const shot = async (name) => {
  await page.send("Input.dispatchMouseEvent", { type: "mouseMoved", x: 1, y: 1, button: "none" }).catch(() => {});
  const clip = await ev(`(() => { const bar = document.querySelector(${JSON.stringify(TITLE_BTN)})?.closest(".panel-bar")?.getBoundingClientRect();
    const menus = [...document.querySelectorAll('[role="menu"]')].map((m) => m.getBoundingClientRect());
    if (!bar) return null; const left = Math.max(0, bar.left - 16), top = Math.max(0, bar.top - 8);
    const right = Math.max(bar.left + 720, ...menus.map((m) => m.right + 24)), bottom = Math.max(bar.bottom + 120, ...menus.map((m) => m.bottom + 24));
    return { x: left, y: top, width: Math.min(right, innerWidth) - left, height: Math.min(bottom, innerHeight) - top, scale: 1 }; })()`);
  const { data } = await page.send("Page.captureScreenshot", { format: "png", ...(clip ? { clip } : {}) });
  fs.writeFileSync(path.join(OUT, `${name}.png`), Buffer.from(data, "base64"));
};
const clipboard = () => main.eval(`require("electron").clipboard.readText()`);
const shareFolder = () => main.eval(`(() => { const { app } = require("electron"); return require("path").join(require("os").tmpdir(),
  "realm-share-" + require("crypto").createHash("sha256").update(app.getPath("userData")).digest("hex").slice(0, 10)); })()`);

try {
  await page.send("Emulation.setFocusEmulationEnabled", { enabled: true });
  await main.eval(`require("electron").BrowserWindow.getAllWindows()[0].setSize(${W}, ${H})`);
  await setupLiveSpace(page, "Atlas");
  fs.mkdirSync(path.join(app.home, "themes"), { recursive: true });
  fs.writeFileSync(path.join(app.home, "themes", `${ATOMIZE.id}.json`), JSON.stringify(ATOMIZE, null, 2));
  const api = rpc(app.ports.server, await daemonToken(app.home));
  await api.ready;
  const [atlas] = await api.call("spaces.list", {});
  await api.call("spaces.create", { profileId: atlas.profileId, name: "Errands" }).catch((e) => console.log(`spaces.create: ${e.message}`));

  const { session } = await api.call("sessions.create", { spaceId: atlas.id, agentKind: "claude", model: "claude-opus-5-5", permissionMode: "default", title: TITLE });
  const cwd = (await api.call("sessions.get", { id: session.id })).cwd;
  /* Two projects, one at the session's own folder, so Move to project has one to tick and one to pick. */
  const other = path.join(scratch, "parser");
  fs.mkdirSync(other, { recursive: true });
  await api.call("projects.create", { spaceId: atlas.id, name: "Tokenizer", rootPath: cwd }).catch((e) => console.log(`projects.create: ${e.message}`));
  await api.call("projects.create", { spaceId: atlas.id, name: "Parser", rootPath: other }).catch((e) => console.log(`projects.create: ${e.message}`));
  const picture = path.join(cwd, "trace.png");
  fs.writeFileSync(picture, gradientPng(640, 360));
  for (const [i, prompt] of ["TM one", "TM two", "TM three"].entries()) {
    const attachments = i === 0 ? [{ path: picture, mime: "image/png" }] : [];
    await api.call("sessions.send", { id: session.id, text: prompt, attachments, mentions: [] });
    await until(async () => (await api.call("sessions.get", { id: session.id })).status === "idle" && (await api.call("sessions.get", { id: session.id })).lastEventSeq > 0, 30_000, `${prompt} reply`);
    await sleep(300);
  }

  await page.send("Page.reload", {});
  await until(() => ev(`!!document.querySelector('.app') && !document.querySelector(".onboarding")`), 30_000, "the app after a reload");
  await page.send("Emulation.setDeviceMetricsOverride", { width: W, height: H, deviceScaleFactor: 2, mobile: false });
  await until(() => ev(`(() => { const r = [...document.querySelectorAll(".item-list .item-row")].find((x) => x.textContent.includes(${JSON.stringify(TITLE)}));
    r?.click(); return !!r; })()`), 15_000, "the session's row");
  await until(() => ev(`!!document.querySelector(${JSON.stringify(TITLE_BTN)})`), 15_000, "the title's button").catch(() => null);

  /* ── The title itself ─────────────────────────────────────────────────────────────────────── */
  if (PARTS.has("title")) {
  const geo = await ev(`(() => { const b = document.querySelector(${JSON.stringify(TITLE_BTN)}); if (!b) return null;
    const t = b.querySelector(".panel-title-text"), sep = b.closest(".panel-bar").querySelector(".panel-crumb-sep"), crumb = b.closest(".panel-bar").querySelector(".panel-crumb-name");
    const px = (v) => parseFloat(getComputedStyle(document.documentElement).getPropertyValue(v));
    const tr = t.getBoundingClientRect(), sr = sep.getBoundingClientRect(), cr = crumb.getBoundingClientRect();
    return { offset: Math.round((tr.left - sr.right) * 10) / 10, expected: parseFloat(getComputedStyle(b.closest(".panel-bar")).columnGap) + px("--sp-1-5") - px("--sp-0-5"),
      dy: Math.round(((tr.top + tr.bottom) / 2 - (cr.top + cr.bottom) / 2) * 10) / 10,
      popup: b.getAttribute("aria-haspopup"), chevron: !!b.querySelector(".panel-title-chevron") }; })()`);
  row("the title is the menu's button, with its chevron", geo?.popup === "menu" && geo.chevron, geo);
  /* On main the title's words sit a bar gap, plus the button's padding less its margin after the separator, past the crumb. */
  row("the title's words sit where main put them: by the crumb, at its height", !!geo && Math.abs(geo.offset - geo.expected) <= 0.5 && Math.abs(geo.dy) <= 1, geo);
  const drag = await ev(`(() => { const b = document.querySelector(${JSON.stringify(TITLE_BTN)}); const bar = b.closest(".panel-bar");
    const region = (el) => getComputedStyle(el).getPropertyValue("-webkit-app-region") || getComputedStyle(el).getPropertyValue("app-region");
    const br = b.getBoundingClientRect(), actions = bar.querySelector(".panel-actions").getBoundingClientRect();
    const x = Math.round((br.right + actions.left) / 2), y = Math.round(br.top + br.height / 2);
    const hit = document.elementFromPoint(x, y); return { bar: region(bar), button: region(b), gap: Math.round(actions.left - br.right),
      hitDrags: !!hit && !hit.closest("button, input, [role='button']") && region(hit.closest(".panel-bar") ?? hit) === "drag" }; })()`);
  row("the bar still drags the window round the title", drag.bar === "drag" && drag.button === "no-drag" && drag.gap > 40 && drag.hitDrags, drag);
  }

  for (const [look, settings] of PARTS.has("looks") ? LOOKS : []) {
    for (const [k, value] of Object.entries(settings)) await api.call("settings.set", { key: k, value });
    await until(() => ev(`document.documentElement.dataset.mode === ${JSON.stringify(settings["ui.theme"])}`), 10_000, `${look} mode`);
    await sleep(800);
    await closeMenus();
    await shot(`${look}-title-rest`);
    const at = await centre(TITLE_BTN);
    if (at) { await mouse("mouseMoved", at); await sleep(350); }
    const { data } = await page.send("Page.captureScreenshot", { format: "png", clip: await ev(`(() => { const r = document.querySelector(${JSON.stringify(TITLE_BTN)}).closest(".panel-bar").getBoundingClientRect();
      return { x: Math.max(0, r.left - 16), y: Math.max(0, r.top - 8), width: 736, height: r.height + 128, scale: 1 }; })()`) });
    fs.writeFileSync(path.join(OUT, `${look}-title-hover.png`), Buffer.from(data, "base64"));

    await press(TITLE_BTN);
    await until(() => menuOpen(), 5_000, `${look} menu by press`).catch(() => null);
    const seen = await listed();
    const names = seen.map((r) => r.name);
    const expect = ROWS.filter((r) => !LATER.has(r) || names.includes(r));
    row(`${look}: a press opens the menu, lit, with its rows in the reference's order`, JSON.stringify(names) === JSON.stringify(expect)
      && await ev(`document.querySelector(${JSON.stringify(TITLE_BTN)}).getAttribute("aria-expanded") === "true"`), { names, skipped: ROWS.filter((r) => !names.includes(r)) });
    row(`${look}: P, R, A and the later rows' U and W are drawn as keys; Delete has none`,
      seen.find((r) => r.name === "Pin")?.key === "P" && seen.find((r) => r.name === "Rename")?.key === "R" && seen.find((r) => r.name === "Archive")?.key === "A"
      && seen.find((r) => r.name === "Delete")?.key === null
      && (!names.includes("Mark as unread") || seen.find((r) => r.name === "Mark as unread")?.key === "U")
      && (!names.includes("Open in new window") || seen.find((r) => r.name === "Open in new window")?.key === "W"), seen.map((r) => [r.name, r.key]));
    await shot(`${look}-menu-open`);
    for (const sub of SUBMENUS) {
      if (!names.includes(sub)) { console.log(`SKIP ${look}: ${sub} is not on this branch yet`); continue; }
      await openTitleMenu();
      await pickRow(sub);
      const opened = await until(() => menuOpen(sub), 5_000, `${look} ${sub}`).catch(() => false);
      const inside = await listed(sub);
      row(`${look}: ${sub} opens beside the menu`, !!opened && inside.length > 0, inside);
      await shot(`${look}-${sub.toLowerCase().replaceAll(" ", "-")}-open`);
      if (sub === "Move to project") {
        row(`${look}: Move to project lists the space's projects with the current one ticked, then the other spaces`,
          await ev(`(() => { const m = document.querySelector('[role="menu"][aria-label="Move to project"]'); return !!m.querySelector('[aria-checked="true"]') && !!m.querySelector('[role="group"][aria-label="Spaces"]'); })()`), inside);
      }
      await closeMenus();
    }
    await closeMenus();

    /* Opened from the keyboard: focus on the title, then Down. */
    await ev(`(() => { document.querySelector(${JSON.stringify(TITLE_BTN)}).focus(); return true; })()`);
    await key("ArrowDown");
    const byKey = await until(() => menuOpen(), 5_000, `${look} menu by Down`).catch(() => false);
    const firstLit = await ev(`document.activeElement?.closest('[role="menu"]')?.getAttribute("aria-label") ?? null`);
    row(`${look}: Down on the title opens the menu with the keyboard in it`, !!byKey && firstLit === `Actions for ${TITLE}`, { byKey, firstLit });
    await closeMenus();
    await ev(`(() => { document.querySelector(${JSON.stringify(TITLE_BTN)}).focus(); return true; })()`);
    await key("Enter");
    row(`${look}: Return on the title opens it too`, await until(() => menuOpen(), 5_000, `${look} menu by Return`).then(() => true, () => false), null);
    await closeMenus();
  }

  /* ── Letters ─────────────────────────────────────────────────────────────────────────────── */
  const itemOf = async () => (await api.call("items.list", { spaceId: atlas.id })).find((i) => i.refId === session.id);
  if (PARTS.has("letters")) {
  await openTitleMenu();
  await key("p");
  row("P pins the session by its letter", await until(async () => (await itemOf())?.pinned === true, 5_000, "pinned").then(() => true, () => false), await itemOf());
  await openTitleMenu();
  await key("p");
  await until(async () => (await itemOf())?.pinned === false, 5_000, "unpinned").catch(() => null);
  await openTitleMenu();
  await key("r");
  const renaming = await until(() => ev(`!!document.querySelector('.panel-rename input')`), 5_000, "rename field").then(() => true, () => false);
  row("R starts the inline rename by its letter", renaming, null);
  await key("Escape");
  await sleep(300);
  }

  /* ── Copy ────────────────────────────────────────────────────────────────────────────────── */
  if (PARTS.has("copy")) {
  const copied = {};
  for (const name of ["Conversation as Markdown", "Last reply", "Session link", "Folder path"]) {
    await main.eval(`require("electron").clipboard.writeText("")`);
    await openTitleMenu();
    await pickRow("Copy");
    await until(() => menuOpen("Copy"), 5_000, "Copy submenu");
    await pickRow(name, "Copy");
    copied[name] = await until(async () => (await clipboard()) || null, 5_000, `${name} on the clipboard`).catch(() => "");
    await closeMenus();
  }
  row("Copy ▸ Conversation as Markdown is the export's text", copied["Conversation as Markdown"]?.startsWith(`# ${TITLE}`) && copied["Conversation as Markdown"].includes("TokenizerWordsMarker"), copied["Conversation as Markdown"]?.slice(0, 120));
  row("Copy ▸ Last reply is the newest answer", copied["Last reply"]?.startsWith("## Done") && copied["Last reply"].endsWith("The last reply ends here."), copied["Last reply"]?.slice(0, 80));
  row("Copy ▸ Session link is Realm's own link to it", copied["Session link"] === `realm://session/${session.id}`, copied["Session link"]);
  row("Copy ▸ Folder path is where it works", copied["Folder path"] === cwd, { copied: copied["Folder path"], cwd });
  }

  /* ── Share ───────────────────────────────────────────────────────────────────────────────── */
  const folder = await shareFolder();
  const pdf = path.join(folder, `${TITLE}.pdf`);
  const pageCopy = path.join(OUT, "share-page.html");
  if (PARTS.has("share")) await main.eval(`(${timeSteps})(require, ${JSON.stringify(pageCopy)})`);
  for (const [look, settings] of PARTS.has("share") ? LOOKS : []) {
    for (const [k, value] of Object.entries(settings)) await api.call("settings.set", { key: k, value });
    await sleep(600);
    await main.eval(`globalThis.__shareSteps.length = 0`);
    fs.rmSync(pageCopy, { force: true });
    fs.rmSync(pdf, { force: true });
    await openTitleMenu();
    await pickRow("Share");
    const pressed = Date.now();
    const made = await until(() => fs.existsSync(pdf) && fs.statSync(pdf).size > 0, 60_000, `${look} PDF`).then(() => true, () => false);
    const head = made ? fs.readFileSync(pdf).subarray(0, 5).toString("latin1") : "";
    const why = made ? null : {
      toasts: await ev(`[...document.querySelectorAll(".toast")].map((t) => t.textContent)`),
      row: await ev(`[...document.querySelectorAll('[role="menuitem"]')].map((r) => r.textContent).filter((t) => /PDF|Share/.test(t))`),
      folder: fs.existsSync(folder) ? fs.readdirSync(folder) : "missing",
      windows: await main.eval(`require("electron").BrowserWindow.getAllWindows().map((w) => ({ shown: w.isVisible(), url: w.webContents.getURL().slice(0, 120), loading: w.webContents.isLoading() }))`),
      gather: await ev(`(async () => { const t = performance.now(); const g = await Promise.race([${STORE}.getState().gatherShare(${JSON.stringify(session.id)}), new Promise((r) => setTimeout(() => r("timed out"), 30000))]);
        return { ms: Math.round(performance.now() - t), got: g === "timed out" ? g : g ? Object.keys(g) : null }; })()`),
      probe: await ev(`window.realm.shareSessionPdf("Probe", "<!doctype html><html><head></head><body><p>probe</p></body></html>").then((r) => r, (e) => ({ threw: String(e) }))`),
    };
    const steps = (await main.eval(`globalThis.__shareSteps`)).map(({ step, at, ...rest }) => ({ step, ms: at - pressed, ...rest }));
    console.log(`TIME ${look}: share steps after the press ${JSON.stringify(steps)}`);
    row(`${look}: Share writes <title>.pdf in this Realm's share folder, a real PDF, with the sheet stubbed`, made && head === "%PDF-", { pdf, head, folder, steps, why });
    if (look === "dark" && fs.existsSync(pageCopy)) {
      const probes = await main.eval(`(${printProbes})(require, ${JSON.stringify(pageCopy)})`);
      for (const p of probes) console.log(`PROBE ${look}: ${JSON.stringify(p)}`);
    }
    if (!made) { await closeMenus(); continue; }
    const pages = JSON.parse(execFileSync("swift", [path.join(import.meta.dirname, "lib/pdf-pages.swift"), pdf, path.join(OUT, look === "dark" ? "share-pdf" : "share-pdf-light")], { encoding: "utf8", maxBuffer: 64 << 20 }));
    row(`${look}: the PDF is on Letter, several pages long, with the chat's words in it`,
      pages.pages > 1 && pages.sizes.every(([w, h]) => Math.round(w) === 612 && Math.round(h) === 792) && pages.text.includes("TokenizerWordsMarker") && pages.text.includes(TITLE),
      { pages: pages.pages, sizes: pages.sizes.slice(0, 2), words: pages.text.includes("TokenizerWordsMarker") });
    row(`${look}: no script or control drew into it`, !/Appearance: auto|Copy\s*$/m.test(pages.text), null);
    const corner = await main.eval(`(() => { const img = require("electron").nativeImage.createFromPath(${JSON.stringify(path.join(OUT, `${look === "dark" ? "share-pdf" : "share-pdf-light"}-1.png`))});
      const { width } = img.getSize(); const px = img.crop({ x: width - 40, y: 20, width: 20, height: 20 }).toBitmap(); let sum = 0; for (let i = 0; i < px.length; i += 4) sum += px[i] + px[i + 1] + px[i + 2];
      return Math.round(sum / (px.length / 4) / 3); })()`);
    row(`${look}: the page is light on white`, corner >= 250, { corner });
    await closeMenus();
  }

  /* ── Archive, last: it takes the pane ───────────────────────────────────────────────────── */
  if (PARTS.has("archive")) {
  await openTitleMenu();
  await key("a");
  row("A archives the session by its letter", await until(async () => (await itemOf())?.archived === true, 5_000, "archived").then(() => true, () => false), await itemOf());
  }
  api.close();
} catch (err) {
  row("the check ran to the end", false, String(err?.stack ?? err));
  await app.screenshot(path.join(OUT, "failure.png")).catch(() => {});
} finally {
  await app.stop();
  fs.rmSync(scratch, { recursive: true, force: true });
}
