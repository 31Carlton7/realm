/**
 * Live check: the three picker surfaces that once measured under their contrast floor over a
 * picture, read on screen in light and dark, with no picture and over three of the gallery's.
 *
 *   pnpm build && node apps/desktop/scripts/picker-contrast-live.mjs
 *
 * Boots the built app quietly on a scratch home with the scripted agent standing in for Codex, so
 * nothing is billed and no CLI login runs. Per face and picture it opens the model picker and reads
 * the effort level in force, then starts Add account with the renderer's `addAccount` answered by a
 * stub sign-in held at its code step, and reads the code field's placeholder; then it types `/` and
 * reads the command menu's descriptions and its lit row's name.
 *
 * Each ground is read off a composited capture of a few pixels beside the words (no glyph there) and
 * held against the colour the cascade gives the words: placeholder, descriptions and effort level at
 * 3:1, the lit row's name at 4.5:1. Rows go to results.json and captures beside it, in LIVE_OUT_DIR /
 * LIVE_OUT.
 */
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { inflateSync } from "node:zlib";
import { daemonToken, tokenProtocols } from "./lib/daemon-token.mjs";
import { launchLiveApp, sleep, until } from "./lib/live-app.mjs";
import { advanceSetup, waitForSetup } from "./lib/onboarding.mjs";

const OUT = process.env.LIVE_OUT_DIR ?? process.env.LIVE_OUT ?? path.join(os.tmpdir(), "realm-picker-contrast-live");
fs.mkdirSync(OUT, { recursive: true });

const W = 1440, H = 900;
const TITLE = "Search migration";
const PICTURES = ["off", "brownell", "arcade", "cross"];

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

/** RGBA or RGB, 8 bits a channel: what Page.captureScreenshot writes. */
function decodePng(buf) {
  let p = 8, w = 0, h = 0, bpp = 0;
  const idat = [];
  while (p < buf.length) {
    const len = buf.readUInt32BE(p), type = buf.toString("ascii", p + 4, p + 8), d = buf.subarray(p + 8, p + 8 + len);
    if (type === "IHDR") {
      w = d.readUInt32BE(0); h = d.readUInt32BE(4);
      if (d[8] !== 8 || d[12] !== 0) throw new Error(`unexpected PNG: depth ${d[8]}, interlace ${d[12]}`);
      bpp = { 2: 3, 6: 4 }[d[9]];
      if (!bpp) throw new Error(`unexpected PNG colour type ${d[9]}`);
    } else if (type === "IDAT") idat.push(d);
    else if (type === "IEND") break;
    p += 12 + len;
  }
  const raw = inflateSync(Buffer.concat(idat)), stride = w * bpp, px = Buffer.alloc(h * stride);
  for (let y = 0; y < h; y++) {
    const f = raw[y * (stride + 1)], src = y * (stride + 1) + 1, o = y * stride;
    for (let x = 0; x < stride; x++) {
      const a = x >= bpp ? px[o + x - bpp] : 0, b = y ? px[o - stride + x] : 0, c = x >= bpp && y ? px[o - stride + x - bpp] : 0;
      const pa = Math.abs(b - c), pb = Math.abs(a - c), pc = Math.abs(a + b - 2 * c);
      const pred = [0, a, b, (a + b) >> 1, pa <= pb && pa <= pc ? a : pb <= pc ? b : c][f];
      px[o + x] = (raw[src + x] + pred) & 255;
    }
  }
  return { w, h, bpp, px };
}

const lin = (c) => { c /= 255; return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4; };
const lum = ([r, g, b]) => 0.2126 * lin(r) + 0.7152 * lin(g) + 0.0722 * lin(b);
const ratio = (a, b) => { const [x, y] = [lum(a), lum(b)]; return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05); };

const app = await launchLiveApp({
  name: "picker-contrast", inspect: true, timeoutMs: 60_000,
  env: { REALM_FAKE_STANDS_IN: "claude,codex", REALM_HTML_MENUS: "1" },
  args: ["--disable-renderer-backgrounding", "--disable-background-timer-throttling", "--disable-backgrounding-occluded-windows"],
});
const { page, main } = app;
const ev = (expr) => page.eval(expr);

const STORE = `(() => { const el = document.querySelector('.panehost') ?? document.querySelector('#root > *'); const k = Object.keys(el).find((x) => x.startsWith('__reactFiber$'));
  for (let f = el[k]; f; f = f.return) { const v = f.memoizedProps?.value; if (v && typeof v.getState === 'function' && 'activeProfileId' in v.getState()) return v; } return null; })()`;
const VISIBLE = (sel) => `[...document.querySelectorAll(${JSON.stringify(sel)})].find((e) => e.checkVisibility({ opacityProperty: true, visibilityProperty: true }) && e.getBoundingClientRect().width > 0)`;
const rectOf = (expr) => ev(`(() => { const e = ${expr}; if (!e) return null; const r = e.getBoundingClientRect(); return { x: r.x, y: r.y, width: r.width, height: r.height }; })()`);
const around = (r, pad) => {
  const x = Math.max(0, Math.floor(r.x - pad)), y = Math.max(0, Math.floor(r.y - pad));
  return { x, y, width: Math.min(W - x, Math.ceil(r.x + r.width + pad) - x), height: Math.min(H - y, Math.ceil(r.y + r.height + pad) - y) };
};
const union = (a, b) => {
  const x = Math.min(a.x, b.x), y = Math.min(a.y, b.y);
  return { x, y, width: Math.max(a.x + a.width, b.x + b.width) - x, height: Math.max(a.y + a.height, b.y + b.height) - y };
};

/** Stills are posted: any address reads as the stub's. */
const stub = () => ev(`(() => { const w = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
  for (let n; (n = w.nextNode());) n.nodeValue = n.nodeValue.replace(/[\\w.+-]+@[\\w-]+(?:\\.[\\w-]+)+/g, "ada@example.com");
  return true; })()`);
async function shot(file, clip) {
  await stub();
  await app.screenshot(path.join(OUT, file), clip);
  console.log(`SHOT ${file}`);
}

/** The mean colour of a few CSS pixels of the composited window. */
async function groundAt(x, y, w = 4, h = 4) {
  const { data } = await page.send("Page.captureScreenshot", { format: "png", clip: { x, y, width: w, height: h, scale: 1 } });
  const { px, bpp } = decodePng(Buffer.from(data, "base64"));
  const sum = [0, 0, 0];
  for (let i = 0; i < px.length; i += bpp) for (let c = 0; c < 3; c++) sum[c] += px[i + c];
  return sum.map((s) => Math.round(s / (px.length / bpp)));
}

/** The colour the cascade gives `expr`'s words (or its placeholder), as sRGB 0–255 over the ground. */
const inkOf = (expr, pseudo = null) => ev(`(() => { const e = ${expr}; if (!e) return null;
  const c = getComputedStyle(e, ${JSON.stringify(pseudo)}).color, cv = document.createElement("canvas"); cv.width = cv.height = 1;
  const g = cv.getContext("2d", { colorSpace: "srgb" }); g.fillStyle = c; g.fillRect(0, 0, 1, 1); const d = g.getImageData(0, 0, 1, 1).data;
  return { css: c, rgba: [d[0], d[1], d[2], d[3]] }; })()`);

/** Words against the ground `dx` CSS px to their left, at their middle. */
async function judge(label, expr, floor, { pseudo = null, dx = -6, inside = false } = {}) {
  const r = await rectOf(expr);
  const ink = await inkOf(expr, pseudo);
  if (!r || !ink) { row(`${label}: on screen`, false, { rect: r, ink }); return null; }
  const x = Math.round(inside ? r.x + 2 : r.x + dx), y = Math.round(r.y + r.height / 2 - 2);
  const ground = await groundAt(x, y);
  // The words may carry an alpha of their own: laid on the ground they read as that blend.
  const a = ink.rgba[3] / 255, seen = ink.rgba.slice(0, 3).map((v, i) => v * a + ground[i] * (1 - a));
  const value = Number(ratio(seen, ground).toFixed(2));
  row(`${label}: at least ${floor}:1`, value >= floor, { ratio: value, ink: ink.css, ground, at: { x, y } });
  return value;
}

const key = async (k, code, vk) => {
  await page.send("Input.dispatchKeyEvent", { type: "rawKeyDown", key: k, code, windowsVirtualKeyCode: vk, nativeVirtualKeyCode: vk });
  await page.send("Input.dispatchKeyEvent", { type: "keyUp", key: k, code, windowsVirtualKeyCode: vk, nativeVirtualKeyCode: vk });
};

const theme = async (api, mode) => {
  await api.call("settings.set", { key: "ui.theme", value: mode });
  await until(() => ev(`document.documentElement.dataset.mode === ${JSON.stringify(mode)}`), 10_000, `${mode} mode`);
  await sleep(600);
};

const emulate = async () => {
  await page.send("Emulation.setFocusEmulationEnabled", { enabled: true });
  await page.send("Emulation.setDeviceMetricsOverride", { width: W, height: H, deviceScaleFactor: 2, mobile: false });
  // CI's runners have Reduce Transparency on; these are of a Mac with it off.
  await page.send("Emulation.setEmulatedMedia", { features: [{ name: "prefers-reduced-transparency", value: "no-preference" }] });
};

try {
  await main.eval(`require("electron").BrowserWindow.getAllWindows()[0].setSize(${W}, ${H})`);
  await emulate();
  const api = rpc(app.ports.server, await daemonToken(app.home));
  await api.ready;

  await advanceSetup(page, "welcome");
  await waitForSetup(page, "agent");
  await advanceSetup(page, "agent");
  await waitForSetup(page, "space");
  await ev(`(() => { const input = document.querySelector('.onboarding #onboarding-space-name');
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value").set.call(input, "Sandbox");
    input.dispatchEvent(new Event("input", { bubbles: true })); return true; })()`);
  for (const step of ["space", "appearance", "extras"]) await advanceSetup(page, step);
  await until(() => ev(`!!document.querySelector('[data-onboarding-ready] textarea')`), 30_000, "first composer");
  await page.send("Page.reload");
  await sleep(1000);
  await until(() => ev(`!!document.querySelector("textarea") && !document.querySelector(".onboarding")`), 30_000, "the window after a reload");
  await emulate();

  const [space] = await api.call("spaces.list", {});
  await until(async () => (await api.call("agents.probe", { force: false })).find((p) => p.kind === "codex" && p.models?.length), 30_000, "the stand-in's probe");
  const { session } = await api.call("sessions.create", { spaceId: space.id, agentKind: "codex", model: "gpt-6-luna", title: TITLE, permissionMode: "default" });
  await api.call("sessions.setOptions", { id: session.id, effort: "high" });

  const PANEL = `[...document.querySelectorAll('.panehost .panel')].find((p) => p.querySelector(':scope > .panel-bar .panel-title')?.textContent === ${JSON.stringify(TITLE)})`;
  const inSession = (sel) => `[...(${PANEL}?.querySelectorAll(${JSON.stringify(sel)}) ?? [])].find((e) => e.checkVisibility() && e.getBoundingClientRect().width > 0)`;
  const CHIP = inSession('.composer button[aria-label="Model"]');
  const INPUT = inSession(".composer textarea");
  await until(() => ev(`(() => { const r = [...document.querySelectorAll('.item-list .item-row')].find((b) => b.textContent.includes(${JSON.stringify(TITLE)})); if (!r) return false; r.click(); return true; })()`), 20_000, "the session row");
  await until(() => ev(`!!(${CHIP})`), 20_000, "the session's prompter");
  await sleep(800);

  // Add account, answered here: a sign-in held at the CLI's prompt for a code. Nothing is started.
  await ev(`(() => { const store = ${STORE};
    store.setState({ addAccount: async (kind) => { store.getState().applyAgentSignIn({ id: "live-signin", kind, accountId: "live-account", state: "code", url: null, detail: null }); return "live-account"; } });
    return true; })()`);

  for (const mode of ["light", "dark"]) {
    await theme(api, mode);
    for (const picture of PICTURES) {
      const look = `${mode}-${picture === "off" ? "no-picture" : picture}`;
      try {
        await ev(`(async () => { const s = ${STORE}.getState(); await s.setBackground(${JSON.stringify(picture)}); await s.setBackgroundMotion(false); return true; })()`);
        await sleep(1500);
        const pictured = await ev(`!!(${PANEL})?.querySelector(":scope .hero-backdrop")`);
        row(`${look}: control: the session pane ${picture === "off" ? "has no" : "has a"} picture under it`, pictured === (picture !== "off"), { picture, pictured });

        // ── The model picker: the effort level, then the sign-in at its code step ──
        await ev(`(${CHIP}).click(), true`);
        await until(() => ev(`!!document.querySelector(".model-picker")`), 5_000, "the model picker");
        await sleep(500);
        const level = await ev(`document.querySelector(".model-picker .eff-head .v")?.textContent ?? null`);
        await judge(`${look}: model picker effort level "${level}"`, `document.querySelector(".model-picker .eff-head .v")`, 3);
        await ev(`(document.querySelector(".model-picker .mp-account-head")).click(), true`);
        await until(() => ev(`!!document.querySelector(".model-picker .mp-account-add")`), 5_000, "the account list");
        await ev(`(document.querySelector(".model-picker .mp-account-add")).click(), true`);
        await until(() => ev(`!!document.querySelector(".model-picker .account-signin-code")`), 5_000, "the code field");
        await sleep(400);
        await judge(`${look}: sign-in code placeholder`, `document.querySelector(".model-picker .account-signin-code")`, 3, { pseudo: "::placeholder", inside: true });
        await shot(`${look}-model-picker.png`, around(union(await rectOf(`document.querySelector(".model-picker")`), await rectOf(CHIP)), 32));
        await key("Escape", "Escape", 27);
        await until(() => ev(`!document.querySelector(".model-picker")`), 5_000, "the picker closed");

        // ── The / menu: its descriptions, and the lit row's name ──
        await ev(`(${INPUT}).focus(), true`);
        await page.send("Input.insertText", { text: "/" });
        await until(() => ev(`!!${VISIBLE(".popover.slash-picker")}`), 5_000, "the / menu");
        await sleep(300);
        await judge(`${look}: / menu description`, `${VISIBLE(".slash-picker .slash-row:not([data-active]) .mention-row-desc")}`, 3);
        await judge(`${look}: / menu lit row description`, `${VISIBLE(".slash-picker .slash-row[data-active] .mention-row-desc")}`, 3);
        await judge(`${look}: / menu lit row name`, `${VISIBLE(".slash-picker .slash-row[data-active] .mention-row-id")}`, 4.5, { dx: -4 });
        await shot(`${look}-slash-menu.png`, around(union(await rectOf(VISIBLE(".popover.slash-picker")), await rectOf(INPUT)), 32));
        await key("Escape", "Escape", 27);
        await key("Backspace", "Backspace", 8);
        await until(() => ev(`!${VISIBLE(".popover.slash-picker")}`), 5_000, "the / menu closed").catch(() => null);
      } catch (err) {
        row(`${look}: ran`, false, String(err?.stack ?? err));
        await shot(`failure-${look}.png`).catch(() => {});
        await key("Escape", "Escape", 27).catch(() => {});
      }
    }
  }
  api.close();
} catch (err) {
  row("the check ran to the end", false, String(err?.stack ?? err));
  await shot("failure.png").catch(() => {});
} finally {
  await app.stop();
}
