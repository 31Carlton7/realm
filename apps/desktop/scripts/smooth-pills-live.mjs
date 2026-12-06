/**
 * Live check and captures for the smooth pills: a segmented control from each family with its chosen
 * segment, a Settings filter chip that is on, and a switch on and off, in light and dark.
 *
 *   pnpm build && node apps/desktop/scripts/smooth-pills-live.mjs
 *
 * Boots the built app quietly on a scratch home (Plain controls, the default) with the scripted agent.
 * Each control is captured whole with room round it. Its computed box-shadow, border and outline are
 * recorded, and a column of pixels down the middle of each chosen pill is read with its label hidden:
 * the pill must stand off its track, with no rim over it, no lit top or foot inside it and no fall
 * under it. A switch's knob keeps its own soft fall, so only a ring or a lit top fails it, and the fall
 * is reported. Rows go to results.json and the PNGs beside it, in LIVE_OUT_DIR / LIVE_OUT.
 */
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { daemonToken, tokenProtocols } from "./lib/daemon-token.mjs";
import { launchLiveApp, sleep, until } from "./lib/live-app.mjs";
import { setupLiveSpace } from "./lib/onboarding.mjs";

const OUT = process.env.LIVE_OUT_DIR ?? process.env.LIVE_OUT ?? path.join(os.tmpdir(), "realm-smooth-pills-live");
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
  name: "smooth-pills",
  args: ["--disable-backgrounding-occluded-windows", "--disable-renderer-backgrounding", "--disable-background-timer-throttling"],
});
const page = app.page;

const VISIBLE = (sel) => `[...document.querySelectorAll(${JSON.stringify(sel)})].find((e) => e.checkVisibility({ opacityProperty: true, visibilityProperty: true }) && e.getBoundingClientRect().width > 0)`;
const rectOf = (expr) => page.eval(`(() => { const e = ${expr}; if (!e) return null; const r = e.getBoundingClientRect(); return { x: r.x, y: r.y, width: r.width, height: r.height }; })()`);
const around = (r, left, top, right = left, bottom = top) => {
  const x = Math.max(0, r.x - left), y = Math.max(0, r.y - top);
  return { x, y, width: Math.min(1440 - x, r.x + r.width + right - x), height: Math.min(900 - y, r.y + r.height + bottom - y) };
};

/** Stills are posted: any address reads as the stub's, and a Mac's owner comes off its name. */
const stub = () => page.eval(`(() => { const w = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
  for (let n; (n = w.nextNode());) n.nodeValue = n.nodeValue.replace(/[\\w.+-]+@[\\w-]+(?:\\.[\\w-]+)+/g, "ada@example.com").replace(/^[^\\n]*?[\\u2019']s (.*?Mac(?:Book)?(?: Pro| Air)?)/, "MacBook Pro");
  return true; })()`);

/** The window's material is not in the DOM, so the root is painted with a plain ground for the capture. */
const GROUND = `(() => { const r = document.documentElement; r.style.background = r.dataset.mode === "light" ? "#e9e9ec" : "#17181b"; return true; })()`;
const UNGROUND = `(() => { document.documentElement.style.background = ""; return true; })()`;
async function shot(file, clip) {
  await stub();
  await page.eval(GROUND);
  await app.screenshot(path.join(OUT, file), clip);
  await page.eval(UNGROUND);
  console.log(`SHOT ${file}`);
}

/** The edge a control's own style states, and its fill. */
const look = (expr, pseudo = null) => page.eval(`(() => { const e = ${expr}; if (!e) return null; const s = getComputedStyle(e${pseudo ? `, ${JSON.stringify(pseudo)}` : ""});
  return { background: s.backgroundImage !== "none" ? s.backgroundImage.slice(0, 40) + " / " + s.getPropertyValue("--sq-fill").trim() : s.backgroundColor,
    boxShadow: s.boxShadow, border: s.borderTopWidth + " " + s.borderTopStyle,
    outline: s.outlineStyle === "none" ? "none" : s.outlineStyle + " " + s.outlineWidth,
    ring: s.getPropertyValue("--sq-ring").trim() || null, light: s.getPropertyValue("--sq-light").trim() || null }; })()`);
const flatStyle = (s) => s.boxShadow === "none" && s.border.startsWith("0px") && s.outline === "none"
  && (!s.ring || s.ring === "transparent" || s.ring === "rgba(0, 0, 0, 0)") && (!s.light || s.light === "transparent" || s.light === "rgba(0, 0, 0, 0)");

/** Luminance down a box's vertical middle, five device pixels wide, `pad` CSS pixels past its top and
 *  foot. The label is hidden for the read, so the column is the pill's fill and edges alone. */
async function profileDown(expr, pad, pseudo = null) {
  await page.eval(`(() => { const e = ${expr}; e.setAttribute("data-pill-probe", ""); return true; })()`);
  await page.eval(`(() => { const st = document.createElement("style"); st.id = "pill-probe"; st.textContent = "[data-pill-probe] { color: transparent !important; } [data-pill-probe] * { visibility: hidden !important; }"; document.head.append(st); return true; })()`);
  await sleep(150);
  let r = await rectOf(expr);
  if (pseudo) {
    // A switch's knob is its ::after, 16 x 16, 2px in from the track's left, thrown 12 when on.
    const on = await page.eval(`(${expr}).checked`);
    r = { x: r.x + 2 + (on ? 12 : 0), y: r.y + 2, width: 16, height: 16 };
  }
  const clip = { x: Math.floor(r.x), y: Math.floor(r.y) - pad, width: Math.ceil(r.width), height: Math.ceil(r.height) + 2 * pad };
  await page.eval(GROUND);
  const { data } = await page.send("Page.captureScreenshot", { format: "png", clip: { ...clip, scale: 1 } });
  await page.eval(UNGROUND);
  await page.eval(`(() => { document.getElementById("pill-probe")?.remove(); document.querySelectorAll("[data-pill-probe]").forEach((e) => e.removeAttribute("data-pill-probe")); return true; })()`);
  const read = await page.eval(`(async () => {
    const img = new Image(); img.src = "data:image/png;base64,${data}"; await img.decode();
    const cv = document.createElement("canvas"); cv.width = img.width; cv.height = img.height;
    const ctx = cv.getContext("2d"); ctx.drawImage(img, 0, 0);
    const mid = Math.floor(${(r.x + r.width / 2 - clip.x)} * img.width / ${clip.width}), d = ctx.getImageData(mid - 2, 0, 5, img.height).data, out = [];
    for (let y = 0; y < img.height; y++) { let l = 0; for (let x = 0; x < 5; x++) { const i = (y * 5 + x) * 4; l += 0.2126 * d[i] + 0.7152 * d[i + 1] + 0.0722 * d[i + 2]; } out.push(l / 5); }
    return { rows: out, height: img.height };
  })()`);
  const dpr = read.height / clip.height;
  return { rows: read.rows, top: (r.y - clip.y) * dpr, bottom: (r.y + r.height - clip.y) * dpr, dpr };
}

/** Ground over the pill, its fill, ground under it. A rim is a row just over the top edge off the
 *  ground; a lit top or foot a row just inside an edge off the fill; a fall a row just under the foot
 *  off the ground. Rows an edge only partly covers are skipped. */
function readPill({ rows, top, bottom, dpr }, tol = 3) {
  const med = (a) => { const s = [...a].sort((x, y) => x - y); return s[Math.floor(s.length / 2)]; };
  const at = (from, to) => rows.slice(Math.max(0, Math.round(from)), Math.min(rows.length, Math.round(to)));
  const t0 = Math.ceil(top) + 1, t1 = Math.floor(top), b0 = Math.floor(bottom) - 1, b1 = Math.ceil(bottom);
  const above = med(at(0, t1)), below = med(at(b1, rows.length));
  const fill = med(at(t0 + 2 * dpr, b0 - 2 * dpr));
  const off = (band, ref) => band.map((v) => Math.round(v - ref)).filter((d) => Math.abs(d) > tol);
  const rim = off(at(t1 - dpr, t1), above);
  const lit = off(at(t0, t0 + dpr), fill);
  const foot = off(at(b0 - dpr, b0), fill);
  // The track or the page under the pill is the ground over it too, and the band under the foot is
  // most of what the read holds below, so the fall is measured against the ground over the top.
  const fall = off(at(b1, b1 + 1.5 * dpr), above);
  return { ground: Math.round(above), groundBelow: Math.round(below), fill: Math.round(fill), step: Math.round(fill - above), rim, lit, foot, fall,
    column: rows.map((v) => Math.round(v)) };
}

async function surface(name, fn) {
  try { await fn(); } catch (err) {
    row(name, false, String(err?.stack ?? err));
    await shot(`failure-${name.replace(/\W+/g, "-")}.png`).catch(() => {});
  }
}

/** One chosen pill: its control captured whole, its style, and its pixels. `pad` is the track's
 *  padding (or room round a free-standing chip), so the read stays on the ground the pill stands on. */
async function pill(mode, slug, label, control, chosen, pad) {
  await sleep(300);
  const r = await rectOf(control);
  if (!r) throw new Error(`${label} is not on screen`);
  await page.eval(`(${control}).scrollIntoView({ block: "center" }), true`);
  await sleep(400);
  await shot(`${mode}-${slug}.png`, around(await rectOf(control), 24, 16));
  const s = await look(chosen);
  row(`${mode}: ${label}'s chosen pill has no box-shadow, border, outline, painted ring or lit top`, flatStyle(s), s);
  const p = readPill(await profileDown(chosen, pad));
  const { column, ...shown } = p;
  row(`${mode}: ${label}'s chosen pill reads flat down its middle (no rim, lit top or fall) and stands off its track`,
    !p.rim.length && !p.lit.length && !p.foot.length && !p.fall.length && Math.abs(p.step) >= 4, { ...shown, column });
}

const store = (expr) => `window.__pillStore.getState().${expr}`;

try {
  await setupLiveSpace(page, "Realm");
  await page.eval("location.reload()").catch(() => {});
  await until(() => page.eval(`!!document.querySelector(".sb-list") && !document.querySelector(".onboarding")`).catch(() => false), 20_000, "the ordinary sidebar");
  await page.send("Emulation.setDeviceMetricsOverride", { width: 1440, height: 900, deviceScaleFactor: 2, mobile: false });
  await page.send("Emulation.setFocusEmulationEnabled", { enabled: true });
  await page.send("Emulation.setEmulatedMedia", { features: [{ name: "prefers-reduced-transparency", value: "no-preference" }] });
  await page.eval(`(() => { const r = document.documentElement; r.removeAttribute("data-window-inactive");
    new MutationObserver(() => r.hasAttribute("data-window-inactive") && r.removeAttribute("data-window-inactive")).observe(r, { attributes: true, attributeFilter: ["data-window-inactive"] }); return true; })()`);
  const found = await page.eval(`(() => { const root = document.getElementById('root'); const key = Object.keys(root).find((k) => k.startsWith('__reactContainer$'));
    const stack = [root[key]]; while (stack.length) { const f = stack.pop(); if (!f) continue; const v = f.memoizedProps?.value;
      if (v && typeof v.getState === 'function' && typeof v.getState().openSettingsPage === 'function') { window.__pillStore = v; return true; }
      if (f.child) stack.push(f.child); if (f.sibling) stack.push(f.sibling); } return false; })()`);
  if (!found) throw new Error("no store under React's root");

  const api = rpc(app.ports.server, await daemonToken(app.home));
  await api.ready;
  const [space] = await api.call("spaces.list", {});
  // A memory repo of the space's own, so its Memory tab lists memories under the type chips.
  await api.call("memory.repo.create", { scope: "space", ownerId: space.id });
  // Plain is the only control look: no attribute on the root asks for glass.
  const rootAttrs = await page.eval(`[...document.documentElement.attributes].map((a) => a.name + "=" + a.value).join(" ")`);
  row("the controls are Plain (no glass on the root)", !/glass/i.test(rootAttrs), { rootAttrs });

  for (const mode of ["light", "dark"]) {
    await api.call("settings.set", { key: "ui.theme", value: mode });
    await until(() => page.eval(`document.documentElement.dataset.mode === ${JSON.stringify(mode)}`), 10_000, `${mode} mode`);
    await sleep(500);

    await surface(`${mode} settings tabs`, async () => {
      await page.eval(`(${store(`openSettingsPage("general")`)}, true)`);
      const TRACK = VISIBLE('.settings-tabs[aria-label="Open links in"]');
      await until(() => page.eval(`!!(${TRACK})`), 10_000, "General's Open links in");
      const pad = await page.eval(`parseFloat(getComputedStyle(${TRACK}).paddingTop)`);
      await pill(mode, "settings-tabs", "Settings' segmented control (Open links in)", TRACK, `(${TRACK}).querySelector(".settings-tab[data-selected]")`, pad);
    });

    await surface(`${mode} switches`, async () => {
      for (const [slug, which, sel] of [["switch-on", "on", ".settings-page-pane .switch:checked"], ["switch-off", "off", ".settings-page-pane .switch:not(:checked)"]]) {
        const SW = VISIBLE(sel);
        await until(() => page.eval(`!!(${SW})`), 10_000, `a switch that is ${which}`);
        await page.eval(`(${SW}).scrollIntoView({ block: "center" }), true`);
        await sleep(400);
        const name = await page.eval(`(${SW}).getAttribute("aria-label")`);
        await shot(`${mode}-${slug}.png`, around(await rectOf(SW), 20, 14));
        const track = await look(SW);
        const knob = await look(SW, "::after");
        const plainKnob = knob.border.startsWith("0px") && knob.outline === "none" && !/inset/.test(knob.boxShadow) && knob.boxShadow.split(/\),/).length === 1;
        row(`${mode}: the ${which} switch (${name}) has no ring on its track and a knob with no ring or lit top, only its own soft fall`,
          flatStyle(track) && plainKnob, { track, knob });
        const p = readPill(await profileDown(SW, 2, "::after"));
        const { column, ...shown } = p;
        // The knob is white on its track: it must stand off it, with no ring over its top and no lit top.
        row(`${mode}: the ${which} switch's knob stands off its track with no rim or lit top down its middle (fall reported)`,
          !p.rim.length && !p.lit.length && Math.abs(p.step) >= 4, { ...shown, column });
      }
    });

    await surface(`${mode} appearance segmented control`, async () => {
      await page.eval(`(${store(`openSettingsPage("appearance")`)}, true)`);
      const TRACK = VISIBLE(".settings-page-pane .sp-seg");
      await until(() => page.eval(`!!(${TRACK})`), 10_000, "an Appearance segmented control");
      const name = await page.eval(`(${TRACK}).getAttribute("aria-label")`);
      const pad = await page.eval(`parseFloat(getComputedStyle(${TRACK}).paddingTop)`);
      await pill(mode, "sp-seg", `Appearance's segmented control (${name})`, TRACK, `(${TRACK}).querySelector("label[data-on]")`, pad);
    });

    await surface(`${mode} filter chip`, async () => {
      await page.eval(`(${store(`openSpacePage(${JSON.stringify(space.id)}, "memory")`)}, true)`);
      const CHIPS = VISIBLE(".sp-chips");
      await until(() => page.eval(`!!(${CHIPS})`), 15_000, "the Memory tab's type chips");
      await pill(mode, "sp-chip-on", "the Memory type filter chips", CHIPS, `(${CHIPS}).querySelector(".sp-chip.on")`, 3);
    });
  }
  api.close();
} catch (err) {
  row("the check ran to its end", false, String(err?.stack ?? err));
  await shot("failure.png").catch(() => {});
} finally {
  await app.stop();
}
