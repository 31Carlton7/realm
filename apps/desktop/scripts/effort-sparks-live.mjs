/**
 * Live check and captures for the 3.0.2 report: at Ultra, with the knob at the far end of the effort
 * track, the sparks and particles drew about 50 px past the model picker's right edge.
 *
 *   pnpm build && node apps/desktop/scripts/effort-sparks-live.mjs
 *
 * Boots the built app quietly on a scratch home, with the scripted agent standing in for Codex, whose
 * catalog runs GPT-6 Luna up to Max and GPT-6 Astra up to Ultra. Nothing is billed. In light and dark
 * it opens the picker on Luna at Max and on Astra at Ultra, both with the knob at the end, and reads:
 *
 *   1. the geometry: the sparks are pixels on one canvas (`canvas.fxc`), not elements, so the canvas's
 *      box is cut by the nearest clipping ancestor (its box grown by `overflow-clip-margin`), and what
 *      is left must sit inside the picker's box;
 *   2. the pixels: six frames of the picker with its margin, against one with the effect layers
 *      hidden. Outside the picker's box (and away from the model chip, whose word animates) no pixel
 *      may change;
 *   3. the edge light: the level's fill wears the sheen along its top that gives Max its depth, Ultra
 *      as well as Max.
 *
 * Shots ({mode}-max.png, {mode}-ultra.png, and a close-up of the track in {mode}-max-track.png and
 * {mode}-ultra-track.png) and results.json go to LIVE_OUT_DIR / LIVE_OUT.
 */
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { inflateSync } from "node:zlib";
import { daemonToken, tokenProtocols } from "./lib/daemon-token.mjs";
import { launchLiveApp, sleep, until } from "./lib/live-app.mjs";
import { advanceSetup, waitForSetup } from "./lib/onboarding.mjs";

const OUT = process.env.LIVE_OUT_DIR ?? process.env.LIVE_OUT ?? path.join(os.tmpdir(), "realm-effort-sparks-live");
fs.mkdirSync(OUT, { recursive: true });

const W = 1440, H = 900;
const MARGIN = 60;
const SESSIONS = [{ title: "Luna at Max", model: "gpt-6-luna", level: "Max", file: "max" }, { title: "Astra at Ultra", model: "gpt-6-astra", level: "Ultra", file: "ultra" }];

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

const app = await launchLiveApp({
  name: "effort-sparks", inspect: true, timeoutMs: 60_000,
  env: { REALM_FAKE_STANDS_IN: "claude,codex", REALM_HTML_MENUS: "1" },
  args: ["--disable-renderer-backgrounding", "--disable-background-timer-throttling", "--disable-backgrounding-occluded-windows"],
});
const { page, main } = app;
const ev = (expr) => page.eval(expr);

const rectOf = (expr) => ev(`(() => { const e = ${expr}; if (!e) return null; const r = e.getBoundingClientRect(); return { x: r.x, y: r.y, width: r.width, height: r.height }; })()`);
const around = (r, pad) => {
  const x = Math.max(0, Math.floor(r.x - pad)), y = Math.max(0, Math.floor(r.y - pad));
  return { x, y, width: Math.min(W - x, Math.ceil(r.x + r.width + pad) - x), height: Math.min(H - y, Math.ceil(r.y + r.height + pad) - y) };
};
const union = (a, b) => {
  const x = Math.min(a.x, b.x), y = Math.min(a.y, b.y);
  return { x, y, width: Math.max(a.x + a.width, b.x + b.width) - x, height: Math.max(a.y + a.height, b.y + b.height) - y };
};
const inside = (r, x, y, pad = 0) => x >= r.x - pad && x <= r.x + r.width + pad && y >= r.y - pad && y <= r.y + r.height + pad;

/** Stills are posted: any address reads as the stub's. */
const stub = () => ev(`(() => { const w = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
  for (let n; (n = w.nextNode());) n.nodeValue = n.nodeValue.replace(/[\\w.+-]+@[\\w-]+(?:\\.[\\w-]+)+/g, "ada@example.com");
  return true; })()`);

const capture = async (clip, scale = 1) => (await page.send("Page.captureScreenshot", { format: "png", clip: { scale, ...clip } })).data;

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
};

/** Where the energy canvas can paint: its box cut by the nearest ancestor that clips, grown by that
 *  ancestor's clip margin, against the picker's own box. */
const GEOMETRY = `(() => {
  const picker = document.querySelector(".model-picker"), canvas = picker?.querySelector(".mp-run canvas.fxc");
  if (!picker || !canvas) return null;
  const box = (r) => ({ left: r.left, top: r.top, right: r.right, bottom: r.bottom });
  const card = box(picker.getBoundingClientRect()), drawn = box(canvas.getBoundingClientRect());
  let clip = null, by = null;
  for (let e = canvas.parentElement; e && e !== picker.parentElement; e = e.parentElement) {
    const s = getComputedStyle(e);
    if (s.overflowX === "visible" && s.overflowY === "visible") continue;
    const m = s.overflowX === "clip" ? Number(/(-?[\\d.]+)px/.exec(s.overflowClipMargin)?.[1] ?? 0) : 0, r = e.getBoundingClientRect();
    clip = { left: r.left - m, top: r.top - m, right: r.right + m, bottom: r.bottom + m };
    by = { el: e.className.toString(), overflow: s.overflowX + " " + s.overflowY, clipMargin: s.overflowClipMargin, borderRadius: s.borderRadius };
    break;
  }
  const seen = clip ? { left: Math.max(drawn.left, clip.left), top: Math.max(drawn.top, clip.top), right: Math.min(drawn.right, clip.right), bottom: Math.min(drawn.bottom, clip.bottom) } : drawn;
  const past = { left: card.left - seen.left, top: card.top - seen.top, right: seen.right - card.right, bottom: seen.bottom - card.bottom };
  return { card, canvas: drawn, clippedBy: by, clip, visible: seen, pastCard: past };
})()`;

const HIDE_FX = `(() => { const st = document.createElement("style"); st.id = "hide-fx";
  st.textContent = ".mp-run .track canvas.fxc, .mp-run .track .glow, .mp-run .track .knob { visibility: hidden !important; }";
  document.head.append(st); return true; })()`;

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
  const probe = await until(async () => {
    const all = await api.call("agents.probe", { force: false });
    return all.find((p) => p.kind === "codex" && p.models?.length) ? all : null;
  }, 30_000, "the stand-in's probe");
  const codex = probe.find((p) => p.kind === "codex");
  row("Codex is the scripted agent standing in, so nothing is billed, and its catalog runs Luna to Max and Astra to Ultra",
    codex.version === "fake" && codex.models.find((m) => m.id === "gpt-6-luna")?.efforts?.at(-1) === "max" && codex.models.find((m) => m.id === "gpt-6-astra")?.efforts?.at(-1) === "ultra",
    { version: codex.version, efforts: codex.models.map((m) => [m.id, m.efforts?.at(-1)]) });
  for (const s of SESSIONS) await api.call("sessions.create", { spaceId: space.id, agentKind: "codex", model: s.model, title: s.title, permissionMode: "default" });

  for (const mode of ["light", "dark"]) {
    await theme(api, mode);
    for (const s of SESSIONS) {
      const PANEL = `[...document.querySelectorAll('.panehost .panel')].find((p) => p.querySelector(':scope > .panel-bar .panel-title')?.textContent === ${JSON.stringify(s.title)})`;
      const CHIP = `[...(${PANEL}?.querySelectorAll('.composer button[aria-label="Model"]') ?? [])].find((e) => e.checkVisibility() && e.getBoundingClientRect().width > 0)`;
      try {
        await until(() => ev(`(() => { const r = [...document.querySelectorAll('.item-list .item-row')].find((b) => b.textContent.includes(${JSON.stringify(s.title)})); if (!r) return false; r.click(); return true; })()`), 20_000, `the ${s.title} row`);
        await until(() => ev(`!!(${CHIP})`), 20_000, `the ${s.title} prompter`);
        await sleep(600);
        await ev(`(${CHIP}).click(), true`);
        await until(() => ev(`!!document.querySelector(".model-picker .mp-run [role=slider]")`), 5_000, "the picker's effort track");
        await ev(`(document.querySelector(".model-picker .mp-run [role=slider]").focus(), true)`);
        await key("End", "End", 35);
        await until(() => ev(`document.querySelector(".mp-run-level")?.textContent === ${JSON.stringify(s.level)}`), 5_000, `the track at ${s.level}`);
        await sleep(1500); // the level's energy rising to full

        const level = await ev(`(() => { const t = document.querySelector(".mp-run [role=slider]"); return { level: document.querySelector(".mp-run-level")?.textContent, now: Number(t.getAttribute("aria-valuenow")), max: Number(t.getAttribute("aria-valuemax")), cls: t.className }; })()`);
        row(`${mode} ${s.level}: the knob is at the far end of the track`, level.level === s.level && level.now === level.max, level);

        const g = await ev(GEOMETRY);
        const worst = g ? Math.max(...Object.values(g.pastCard)) : null;
        row(`${mode} ${s.level}: what the spark canvas can paint lies inside the picker's box`, !!g && worst <= 0.5, g && { worstPx: worst, ...g });

        const sheen = await ev(`(() => { const layer = document.querySelector(".mp-run .track .l-${s.file}"), a = layer && getComputedStyle(layer, "::after");
          return a && { content: a.content, top: a.top, height: a.height, background: a.backgroundImage, layerOpacity: getComputedStyle(layer).opacity }; })()`);
        row(`${mode} ${s.level}: the fill wears the sheen along its top`,
          !!sheen && sheen.content !== "none" && sheen.top === "2px" && sheen.height === "5px" && sheen.background.includes("gradient") && sheen.layerOpacity === "1", sheen);

        const card = await rectOf(`document.querySelector(".model-picker")`), chip = await rectOf(CHIP);
        const clip = around(union(card, chip), MARGIN);
        await stub();
        const frames = [];
        for (let i = 0; i < 6; i++) { frames.push(await capture(clip)); await sleep(120); }
        fs.writeFileSync(path.join(OUT, `${mode}-${s.file}.png`), Buffer.from(frames[0], "base64"));
        console.log(`SHOT ${mode}-${s.file}.png`);
        const track = around(await rectOf(`document.querySelector(".mp-run .track")`), 16);
        fs.writeFileSync(path.join(OUT, `${mode}-${s.file}-track.png`), Buffer.from(await capture(track, 2), "base64"));
        console.log(`SHOT ${mode}-${s.file}-track.png`);
        await ev(HIDE_FX);
        await sleep(200);
        const still = decodePng(Buffer.from(await capture(clip), "base64"));
        await ev(`(document.getElementById("hide-fx").remove(), true)`);
        const k = still.w / clip.width;
        const perFrame = frames.map((f) => {
          const img = decodePng(Buffer.from(f, "base64"));
          let changed = 0, first = null;
          for (let py = 0; py < img.h; py++) for (let px = 0; px < img.w; px++) {
            const x = clip.x + px / k, y = clip.y + py / k;
            if (inside(card, x, y, 1) || inside(chip, x, y, 8)) continue;
            const o = (py * img.w + px) * img.bpp;
            let d = 0;
            for (let ch = 0; ch < 3; ch++) d = Math.max(d, Math.abs(img.px[o + ch] - still.px[o + ch]));
            if (d > 10) { changed++; first ??= { x: Math.round(x), y: Math.round(y) }; }
          }
          return { changed, first };
        });
        row(`${mode} ${s.level}: no pixel outside the picker changes with the effect on`, perFrame.every((f) => f.changed === 0),
          { frames: perFrame, region: clip, card, excludedChip: chip });

        await key("Escape", "Escape", 27);
        await until(() => ev(`!document.querySelector(".model-picker")`), 5_000, "the picker closed");
      } catch (err) {
        row(`${mode} ${s.level}: the check ran`, false, String(err?.stack ?? err));
        await app.screenshot(path.join(OUT, `failure-${mode}-${s.file}.png`)).catch(() => {});
        await key("Escape", "Escape", 27).catch(() => {});
      }
    }
  }
  api.close();
} catch (err) {
  row("the check ran to the end", false, String(err?.stack ?? err));
  await app.screenshot(path.join(OUT, "failure.png")).catch(() => {});
} finally {
  await app.stop();
}
