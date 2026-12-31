/**
 * Live check and captures: the session header title, the teammate head, the prompter with a typed
 * draft, and the model chip at rest, under the pointer, at Max and at Ultra, with the picker open.
 *
 *   pnpm build && node apps/desktop/scripts/header-prompter-live.mjs
 *
 * Boots the built app quietly on a scratch home with the scripted agent standing in for Claude. The
 * level is set on the picker's own track. At Max and Ultra the chip is captured twice about 300 ms
 * apart, and the pixels of the dot and of the effort word are compared over six more frames. Rows go to results.json and the PNGs beside it, in LIVE_OUT_DIR / LIVE_OUT.
 */
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { daemonToken, tokenProtocols } from "./lib/daemon-token.mjs";
import { launchLiveApp, sleep, until } from "./lib/live-app.mjs";
import { setupLiveSpace } from "./lib/onboarding.mjs";

const OUT = process.env.LIVE_OUT_DIR ?? process.env.LIVE_OUT ?? path.join(os.tmpdir(), "realm-header-prompter-live");
fs.mkdirSync(OUT, { recursive: true });
const TITLE = "Search migration";
const BRIEF = "You own the architecture, the data and performance.";
const DRAFT = "Add an index for the title column first.";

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

const scratch = fs.mkdtempSync(path.join(os.tmpdir(), "realm-header-prompter-script-"));
const script = path.join(scratch, "script.json");
fs.writeFileSync(script, JSON.stringify([
  { on: "Plan the search migration", emit: [{ kind: "text", text: "Three steps: copy the rows into SQLite, run both stores side by side, then switch reads over." }] },
  { on: "Can we move search", emit: [{ kind: "text", text: "Yes. I would move titles first and keep the old index until the counts match." }] },
]));

const app = await launchLiveApp({
  name: "header-prompter",
  env: { REALM_FAKE_STANDS_IN: "claude,codex", REALM_FAKE_SCRIPT: script },
  args: ["--disable-backgrounding-occluded-windows", "--disable-renderer-backgrounding", "--disable-background-timer-throttling"],
});
const page = app.page;

const mouse = async (type, x, y, extra = {}) => page.send("Input.dispatchMouseEvent", { type, x, y, ...extra });
const park = async () => { await mouse("mouseMoved", 720, 330); await sleep(500); };
const clickAt = async (r) => {
  const x = r.x + r.width / 2, y = r.y + r.height / 2;
  await mouse("mouseMoved", x, y);
  await mouse("mousePressed", x, y, { button: "left", clickCount: 1 });
  await mouse("mouseReleased", x, y, { button: "left", clickCount: 1 });
};
const hoverOn = async (r) => { await mouse("mouseMoved", r.x + r.width / 2, r.y + r.height / 2); await sleep(600); };

/** An expression for the session pane's panel: the teammate's chat, or the pane with the plain title. */
const PANEL = (which) => which === "teammate"
  ? `[...document.querySelectorAll('.panehost .panel')].find((p) => p.querySelector(':scope > .panel-bar .tm-head'))`
  : `[...document.querySelectorAll('.panehost .panel')].find((p) => p.querySelector(':scope > .panel-bar .panel-title')?.textContent === ${JSON.stringify(TITLE)})`;
const rectOf = (expr) => page.eval(`(() => { const e = ${expr}; if (!e) return null; const r = e.getBoundingClientRect(); return { x: r.x, y: r.y, width: r.width, height: r.height }; })()`);
/** Panes switched away from stay mounted and hidden, so only what is drawn counts. */
const inPanel = (which, sel) => `[...(${PANEL(which)}?.querySelectorAll(${JSON.stringify(sel)}) ?? [])].find((e) => e.checkVisibility({ opacityProperty: true, visibilityProperty: true }) && e.getBoundingClientRect().width > 0)`;
const CHIP = inPanel("session", '.composer-dock button[aria-label="Model"]');

const KEYS = { End: 35, ArrowLeft: 37, Escape: 27 };
async function press(key) {
  for (const type of ["rawKeyDown", "keyUp"]) await page.send("Input.dispatchKeyEvent", { type, key, code: key, windowsVirtualKeyCode: KEYS[key], nativeVirtualKeyCode: KEYS[key] });
  await sleep(250);
}
const TRACK = `document.querySelector('.model-picker .mp-run [role=slider]')`;
const trackText = () => page.eval(`${TRACK}?.getAttribute('aria-valuetext') ?? null`);
async function openPicker() {
  await clickAt(await rectOf(CHIP));
  await until(() => page.eval(`(() => { const p = document.querySelector('.model-picker'); return !!p && getComputedStyle(p).visibility === 'visible'; })()`), 8_000, "the picker");
  await sleep(400);
}
/** Focus goes back to the chip as the picker closes; dropping it keeps a focus ring out of the shots. */
async function closePicker() {
  await press("Escape");
  await until(() => page.eval(`!document.querySelector('.model-picker')`), 5_000, "the picker closed");
  await page.eval(`(document.activeElement?.blur(), true)`);
}
/** The level, set the way a person sets it: End on the picker's track, then ArrowLeft down to it. */
async function setEffort(word) {
  await openPicker();
  await until(() => page.eval(`${TRACK}?.getAttribute('aria-valuemax') === "5"`), 15_000, "six levels on the track");
  await page.eval(`(${TRACK}.focus(), true)`);
  await press("End");
  for (let i = 0; i < 5 && (await trackText()) !== word; i++) await press("ArrowLeft");
  const shown = await trackText();
  await closePicker();
  if (shown !== word) throw new Error(`the track stopped at ${shown}, not ${word}`);
  await until(() => page.eval(`(${CHIP})?.querySelector('.chip-effort')?.textContent === ${JSON.stringify(word)}`), 15_000, `the chip at ${word}`);
}

const around = (r, left, top, right = left, bottom = top) => {
  const x = Math.max(0, r.x - left), y = Math.max(0, r.y - top);
  return { x, y, width: Math.min(1440 - x, r.x + r.width + right - x), height: Math.min(900 - y, r.y + r.height + bottom - y) };
};

/** The window's material is not in the DOM, so the root is painted with a plain ground for the capture. */
async function shot(file, clip) {
  await page.eval(`(() => { const r = document.documentElement; r.style.background = r.dataset.mode === "light" ? "#e9e9ec" : "#17181b"; return true; })()`);
  await app.screenshot(path.join(OUT, file), clip);
  await page.eval(`(() => { document.documentElement.style.background = ""; return true; })()`);
  console.log(`SHOT ${file}`);
}

async function typeDraft(which, text) {
  await page.eval(`(() => { const ta = ${inPanel(which, ".composer textarea")}; ta.focus();
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value").set.call(ta, ${JSON.stringify(text)});
    ta.dispatchEvent(new Event("input", { bubbles: true })); ta.blur(); return true; })()`);
  await sleep(500);
}

const understrip = (which) => page.eval(`(() => { const dock = (${inPanel(which, ".composer textarea")}).closest('.composer-dock');
  return { draft: (${inPanel(which, ".composer textarea")}).value, understrip: dock.querySelector('.composer-understrip')?.textContent ?? null, target: !!dock.querySelector('.composer-target'), saysSendingTo: /Sending to/.test(document.body.innerText) }; })()`);

const prompterClip = async (which) => {
  const dock = await rectOf(`(${inPanel(which, ".composer")})?.closest('.composer-dock')`);
  return around(dock, 8, 8);
};

const changedPixels = (a, b) => page.eval(`(async () => {
  const read = async (b64) => { const bytes = Uint8Array.from(atob(b64), (ch) => ch.charCodeAt(0));
    const bmp = await createImageBitmap(new Blob([bytes], { type: "image/png" }));
    const g = new OffscreenCanvas(bmp.width, bmp.height).getContext("2d"); g.drawImage(bmp, 0, 0); return g.getImageData(0, 0, bmp.width, bmp.height).data; };
  const [p, q] = [await read(${JSON.stringify(a)}), await read(${JSON.stringify(b)})];
  let n = 0;
  for (let i = 0; i < p.length; i += 4) if (Math.abs(p[i] - q[i]) + Math.abs(p[i + 1] - q[i + 1]) + Math.abs(p[i + 2] - q[i + 2]) > 12) n++;
  return n;
})()`);

const grab = async (clip) => (await page.send("Page.captureScreenshot", { format: "png", clip: { ...clip, scale: 1 } })).data;

/** The chip over time: the dot's box and the word's box, each compared with its own first frame. */
async function chipOverTime(mode, level) {
  await park();
  // The chip stands on the session's picture in One row, under, and a moving picture would change the
  // dot's pixels under it, so the picture is hidden for the reading.
  await page.eval(`(() => { document.getElementById("still-picture")?.remove(); const s = document.createElement("style"); s.id = "still-picture";
    s.textContent = ".session-pane > .hero-backdrop { visibility: hidden !important; }"; document.head.append(s); return true; })()`);
  await sleep(2000);
  const boxes = await page.eval(`(() => { const e = (${CHIP}).querySelector('.chip-effort'), w = e.firstElementChild;
    const a = e.getBoundingClientRect(), b = w?.getBoundingClientRect();
    return b ? { dot: { x: a.x, y: b.y, width: b.x - a.x - 1, height: b.height }, word: { x: b.x, y: b.y, width: b.width, height: b.height },
      wordClass: w.className, dotAnimation: getComputedStyle(e, "::before").animationName, wordAnimation: getComputedStyle(w).animationName,
      chipClass: (${CHIP}).className, canvases: (${CHIP}).querySelectorAll("canvas").length } : null; })()`);
  if (!boxes) { row(`${mode} ${level}: the level's word has its own element`, false, boxes); return; }
  const dot = [], word = [];
  const frame = around(await rectOf(CHIP), 24, 10);
  await shot(`${mode}-chip-${level}-frame1.png`, frame);
  await sleep(300);
  await shot(`${mode}-chip-${level}-frame2.png`, frame);
  for (let i = 0; i < 6; i++) {
    dot.push(await grab(boxes.dot));
    word.push(await grab(boxes.word));
    await sleep(370);
  }
  let dotChanged = 0, wordChanged = 0;
  for (let i = 1; i < 6; i++) {
    dotChanged = Math.max(dotChanged, await changedPixels(dot[0], dot[i]));
    wordChanged = Math.max(wordChanged, await changedPixels(word[0], word[i]));
  }
  await page.eval(`(() => { document.getElementById("still-picture")?.remove(); return true; })()`);
  row(`${mode} ${level}: over six frames the effort word changes and the dot does not`, wordChanged > 0 && dotChanged === 0,
    { wordChanged, dotChanged, wordClass: boxes.wordClass, wordAnimation: boxes.wordAnimation, dotAnimation: boxes.dotAnimation, chipClass: boxes.chipClass, canvases: boxes.canvases });
}

/** One surface that fails is a failing row, and the rest are still captured. */
async function surface(name, fn) {
  try { await fn(); } catch (err) {
    row(name, false, String(err?.stack ?? err));
    await shot(`failure-${name.replace(/\W+/g, "-")}.png`).catch(() => {});
  }
}

try {
  await setupLiveSpace(page, "Realm");
  // The first-run sidebar stays until the window is drawn again.
  await page.eval("location.reload()").catch(() => {});
  await until(() => page.eval(`!!document.querySelector(".sb-list") && !document.querySelector(".onboarding")`).catch(() => false), 20_000, "the ordinary sidebar");
  await page.send("Emulation.setDeviceMetricsOverride", { width: 1440, height: 900, deviceScaleFactor: 2, mobile: false });
  await page.send("Emulation.setFocusEmulationEnabled", { enabled: true });
  await page.send("Emulation.setEmulatedMedia", { features: [{ name: "prefers-reduced-transparency", value: "no-preference" }, { name: "prefers-reduced-motion", value: "no-preference" }] });
  await page.eval(`(() => { const r = document.documentElement; r.removeAttribute("data-window-inactive");
    new MutationObserver(() => r.hasAttribute("data-window-inactive") && r.removeAttribute("data-window-inactive")).observe(r, { attributes: true, attributeFilter: ["data-window-inactive"] }); return true; })()`);

  const api = rpc(app.ports.server, await daemonToken(app.home));
  await api.ready;
  const [space] = await api.call("spaces.list", {});
  await api.call("agents.probe", { force: false });

  const teammate = await api.call("teammates.create", { spaceId: space.id, agentKind: "claude", name: "cto", handle: "cto", model: "claude-opus-5-5", icon: { shape: "hexagon", color: "blue" }, brief: BRIEF });
  await api.call("teammates.message", { id: teammate.id, text: "Can we move search to SQLite?" });

  const { session } = await api.call("sessions.create", { spaceId: space.id, agentKind: "claude", model: "claude-opus-5-5", title: TITLE, permissionMode: "default" });
  const openRow = async () => {
    await until(() => page.eval(`(() => { const r = [...document.querySelectorAll('.item-list .item-row')].find((b) => !b.closest('.sb-teammate') && b.textContent.includes(${JSON.stringify(TITLE)})); if (!r) return false; r.click(); return true; })()`), 20_000, "the session row");
    await until(() => page.eval(`!!(${CHIP})`), 20_000, "the session's prompter");
    await sleep(800);
  };
  const openTeammate = async () => {
    await until(async () => {
      const r = await rectOf(`document.querySelector('.sb-teammate .item-row')`);
      if (!r) return false;
      await clickAt(r);
      return true;
    }, 20_000, "the teammate row");
    await until(() => page.eval(`!!(${inPanel("teammate", ".composer textarea")}) && /keep the old index/.test(document.body.textContent)`), 30_000, "the teammate's chat");
    await sleep(800);
  };
  await openRow();
  await api.call("sessions.send", { id: session.id, text: "Plan the search migration.", attachments: [], mentions: [] });
  await until(() => page.eval(`/switch reads over/.test(document.body.textContent)`), 30_000, "the reply");

  for (const mode of ["light", "dark"]) {
    await api.call("settings.set", { key: "ui.theme", value: mode });
    await until(() => page.eval(`document.documentElement.dataset.mode === ${JSON.stringify(mode)}`), 10_000, `${mode} mode`);

    await surface(`${mode} teammate`, async () => {
      /* The teammate's chat: headed by icon and name, with a draft typed and nothing under it saying
         where it goes. */
      await openTeammate();
      await typeDraft("teammate", DRAFT);
      await park();
      const head = await page.eval(`(() => { const bar = (${PANEL("teammate")}).querySelector(':scope > .panel-bar'); return { head: bar.querySelector('.tm-head').textContent, role: !!bar.querySelector('.tm-head-role'), barText: bar.textContent }; })()`);
      row(`${mode}: the teammate's head is its name, with no brief beside it`, head.head === "cto" && !head.role && !head.barText.includes("architecture"), head);
      await shot(`${mode}-teammate-window.png`);
      const tmBar = await rectOf(inPanel("teammate", ":scope > .panel-bar"));
      await shot(`${mode}-teammate-header.png`, { x: tmBar.x, y: tmBar.y, width: Math.min(520, tmBar.width), height: tmBar.height + 6 });
      const tmStrip = await understrip("teammate");
      row(`${mode}: a draft in the teammate's prompter draws no "Sending to" line`, tmStrip.draft === DRAFT && !tmStrip.target && !tmStrip.saysSendingTo, tmStrip);
      await shot(`${mode}-teammate-prompter.png`, await prompterClip("teammate"));
      await typeDraft("teammate", "");
    });

    await surface(`${mode} session header and prompter`, async () => {
      /* A plain session: the title at rest and under the pointer. */
      await openRow();
      await typeDraft("session", DRAFT);
      await park();
      const bar = await rectOf(inPanel("session", ":scope > .panel-bar"));
      const barClip = { x: bar.x, y: bar.y, width: Math.min(520, bar.width), height: bar.height + 6 };
      await shot(`${mode}-header-rest.png`, barClip);
      await hoverOn(await rectOf(inPanel("session", ":scope > .panel-bar button.panel-title")));
      const title = await page.eval(`(() => { const t = (${PANEL("session")}).querySelector(':scope > .panel-bar button.panel-title'); const s = getComputedStyle(t);
        return { hovered: t.matches(':hover'), padding: s.padding, marginLeft: s.marginLeft, background: s.backgroundColor }; })()`);
      row(`${mode}: the hovered title keeps an inset round its words`, title.hovered && parseFloat(title.padding.split(" ")[0]) > 0 && parseFloat(title.padding.split(" ").at(-1)) > 0, title);
      await shot(`${mode}-header-title-hover.png`, barClip);
      await park();
      const strip = await understrip("session");
      row(`${mode}: a typed draft draws no "Sending to" line`, strip.draft === DRAFT && !strip.target && !strip.saysSendingTo, strip);
      await shot(`${mode}-prompter-draft.png`, await prompterClip("session"));
      await shot(`${mode}-session-window.png`);
    });

    await surface(`${mode} model chip`, async () => {
      /* The model chip: plain text at rest, a step lighter under the pointer. */
      const chipLook = () => page.eval(`(() => { const b = ${CHIP}, s = getComputedStyle(b); return { text: b.textContent, hovered: b.matches(':hover'), fill: s.getPropertyValue('--fill').trim(), background: s.backgroundColor, boxShadow: s.boxShadow }; })()`);
      const chipClip = around(await rectOf(CHIP), 150, 14, 90, 14);
      await park();
      const rest = await chipLook();
      await shot(`${mode}-chip-rest.png`, chipClip);
      await hoverOn(await rectOf(CHIP));
      const hovered = await chipLook();
      await shot(`${mode}-chip-hover.png`, chipClip);
      row(`${mode}: the chip's fill is transparent at rest and changes under the pointer`, /transparent|rgba\(0, 0, 0, 0\)/.test(rest.fill || rest.background) && hovered.hovered && (hovered.fill !== rest.fill || hovered.background !== rest.background), { rest, hovered });
    });

    for (const [level, word] of [["max", "Max"], ["ultra", "Ultra"]]) {
      await surface(`${mode} chip at ${word}`, async () => {
        await setEffort(word);
        await chipOverTime(mode, level);
      });
    }

    await surface(`${mode} picker at Ultra`, async () => {
      await openPicker();
      await mouse("mouseMoved", 1400, 60);
      await sleep(1500);
      const level = await page.eval(`({ level: document.querySelector('.model-picker .mp-run-level')?.textContent ?? null, track: ${TRACK}?.getAttribute('aria-valuetext') ?? null })`);
      row(`${mode}: the picker is open with Ultra selected`, level.level === "Ultra" && level.track === "Ultra", level);
      const p = await rectOf(`document.querySelector('.model-picker')`), k = await rectOf(CHIP);
      const x = Math.min(p.x, k.x), y = Math.min(p.y, k.y);
      const clip = around({ x, y, width: Math.max(p.x + p.width, k.x + k.width) - x, height: Math.max(p.y + p.height, k.y + k.height) - y }, 20, 20);
      const trackBox = await rectOf(TRACK);
      const first = await grab(trackBox);
      await shot(`${mode}-picker-ultra.png`, clip);
      await sleep(300);
      await shot(`${mode}-picker-ultra-later.png`, clip);
      const moved = await changedPixels(first, await grab(trackBox));
      row(`${mode}: the Ultra track is in motion`, moved > 0, { changedPixels: moved });
      await closePicker();
    });

    await surface(`${mode} back to High`, () => setEffort("High"));

    await surface(`${mode} clear the draft`, async () => { await openRow(); await typeDraft("session", ""); });
  }
  api.close();
} catch (err) {
  row("the check ran to its end", false, String(err?.stack ?? err));
  await shot("failure.png").catch(() => {});
} finally {
  await app.stop();
  fs.rmSync(scratch, { recursive: true, force: true });
}
