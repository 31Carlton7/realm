/**
 * Live check and captures for the prompter's one-row layouts beside Classic.
 *
 *   pnpm build && node apps/desktop/scripts/prompter-one-row-live.mjs
 *
 * The built app, hidden, on a scratch home with the scripted agent standing in for Claude. One session
 * with a finished turn, so the card sits at the pane's foot. For each face (light, dark), each pane
 * width (wide, and LIVE_NARROW px, 420 by default) and each layout (Classic, One row with its second row
 * in the card, One row with it under the card), the prompter is shot empty, with three lines typed, with
 * a file attached and while a turn runs. The context meter is given a reading and the session runs on
 * this Mac, so every control of the second row is drawn.
 *
 * The rows measured: Classic has no one-row parts; the first row is one control tall when empty, with the
 * "+", the words' line and send on one centre line; with three lines the "+" and send sit on the last line;
 * the second row runs model, access, computer, then the meter at the far right edge, ending where send
 * ends; and nothing on the second row is cut at any width.
 *
 * LIVE_PARTS: "light", "dark", "wide", "narrow" narrow what runs (default all).
 */
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { launchLiveApp, sleep, until } from "./lib/live-app.mjs";
import { daemonToken, tokenProtocols } from "./lib/daemon-token.mjs";
import { setupLiveSpace } from "./lib/onboarding.mjs";

const OUT = process.env.LIVE_OUT_DIR ?? path.join(os.tmpdir(), "realm-prompter-one-row-live");
const PARTS = (process.env.LIVE_PARTS ?? "light,dark,wide,narrow").split(",").map((p) => p.trim()).filter(Boolean);
const NARROW = Number(process.env.LIVE_NARROW ?? 420);
const MODES = ["light", "dark"].filter((m) => PARTS.includes(m));
const WIDTHS = ["wide", "narrow"].filter((w) => PARTS.includes(w));
const LAYOUTS = ["classic", "one-row", "one-row-below"];
const STATES = ["empty", "lines", "file", "running"];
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

const fakeHome = fs.mkdtempSync(path.join(os.tmpdir(), "realm-one-row-home-"));
const W = 1440, H = 900;
const app = await launchLiveApp({
  name: "prompter-one-row", inspect: true, timeoutMs: 60_000,
  args: ["--disable-renderer-backgrounding", "--disable-background-timer-throttling", "--disable-backgrounding-occluded-windows"],
  env: { HOME: fakeHome, REALM_FAKE_STANDS_IN: "claude,codex", REALM_HTML_MENUS: "1" },
});
console.log("PORTS", JSON.stringify(app.ports));
const { page, main } = app;
const ev = (expr) => page.eval(expr);
const js = (v) => JSON.stringify(v);

const STORE = `(() => { const el = document.querySelector('.app'); const k = Object.keys(el).find((x) => x.startsWith('__reactFiber$'));
  for (let f = el[k]; f; f = f.return) { const v = f.memoizedProps?.value; if (v && typeof v.getState === 'function') return v; } return null; })()`;

const stub = () => ev(`(() => { const w = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
  for (let n; (n = w.nextNode());) n.nodeValue = n.nodeValue.replace(/[\\w.+-]+@[\\w-]+(?:\\.[\\w-]+)+/g, "ada@example.com").replace(/^[^\\n]*?[\\u2019']s (.*?Mac(?:Book)?(?: Pro| Air)?)/, "MacBook Pro")
    .replace(/\\/Users\\/[^/\\s]+/g, "/Users/ada").replace(/\\/home\\/[^/\\s]+/g, "/Users/ada");
  return true; })()`);

let api;
let sessionId;
async function face(mode) {
  await api.call("settings.set", { key: "ui.theme", value: mode });
  await until(() => ev(`document.documentElement.dataset.mode === ${js(mode)}`), 10_000, mode);
  await sleep(800);
}

async function narrow(px) {
  await ev(`(() => { document.getElementById("narrow")?.remove(); return true; })()`);
  if (px) await ev(`(() => { const s = document.createElement("style"); s.id = "narrow"; s.textContent = ".session-pane{width:${px}px !important;max-width:${px}px !important;flex:none !important}"; document.head.append(s); return true; })()`);
  await sleep(600);
}

const set = (patch) => ev(`(() => { ${STORE}.setState(${patch}); return true; })()`);
const layout = (v) => set(`{ prompterLayout: ${js(v)} }`);
const draft = (text) => ev(`(() => { ${STORE}.getState().setDraft(${js(sessionId)}, ${js(text)}); return true; })()`);
const status = (v) => ev(`(() => { const st = ${STORE}; const s = st.getState(); st.setState({ sessionStatus: { ...s.sessionStatus, [${js(sessionId)}]: ${js(v)} } }); return true; })()`);
/** A reading for the meter: the fake agent reports no context, and a row without its far end is not the row. */
const meter = () => ev(`(() => { const st = ${STORE}; const s = st.getState(); const e = s.transcripts[${js(sessionId)}]; if (!e) return false;
  st.setState({ transcripts: { ...s.transcripts, [${js(sessionId)}]: { ...e, t: { ...e.t, usage: { ...e.t.usage, contextTokens: 61000, contextWindow: 200000 } } } } }); return true; })()`);
const NOTE = path.join(fakeHome, "release-notes.md");
fs.writeFileSync(NOTE, "# Release notes\n\nThe prompter in one row.\n");
async function attach(on) {
  await ev(`(() => { const s = ${STORE}; s.setState({ pendingAttachments: { ...s.getState().pendingAttachments, ${js(sessionId)}: [] } }); return true; })()`);
  if (!on) { await sleep(300); return; }
  await ev(`(async () => { await ${STORE}.getState().attachPaths(${js(sessionId)}, ${js([NOTE])}); return true; })()`);
  await until(() => ev(`document.querySelectorAll('.session-pane .composer-attach-item').length === 1`), 10_000, "the attachment");
  await sleep(1200);
}

async function enter(state) {
  await draft(state === "lines" ? "Port the prompter to one row.\nKeep the model, access and computer under it.\nThe meter stays at the far right." : "");
  await attach(state === "file");
  await status(state === "running" ? "running" : "idle");
  await meter();
  await page.send("Input.dispatchMouseEvent", { type: "mouseMoved", x: 5, y: 5 });
  await sleep(500);
}

/** Everything the rows judge, read off the boxes in one pass. */
const measure = () => ev(`(() => {
  const dock = [...document.querySelectorAll(".session-pane .composer-dock")].find((e) => e.getBoundingClientRect().width > 0);
  if (!dock) return null;
  const box = (n) => { if (!n) return null; const b = n.getBoundingClientRect(); if (b.width === 0) return null;
    return { l: Math.round(b.left * 10) / 10, r: Math.round(b.right * 10) / 10, t: Math.round(b.top * 10) / 10, b: Math.round(b.bottom * 10) / 10, cy: Math.round((b.top + b.bottom) * 5) / 10, h: Math.round(b.height * 10) / 10 }; };
  const card = dock.querySelector(":scope > .composer");
  const line = card?.querySelector(":scope > .composer-line");
  const settings = dock.querySelector(".composer-settings");
  const ta = card?.querySelector(".composer-input");
  const lh = ta ? parseFloat(getComputedStyle(ta).lineHeight) : 0;
  const pt = ta ? parseFloat(getComputedStyle(ta).paddingTop) : 0;
  const pb = ta ? parseFloat(getComputedStyle(ta).paddingBottom) : 0;
  const taBox = box(ta);
  const order = settings ? [...settings.querySelectorAll(".model-chip, [aria-label='Permission mode'], .strip-machine, .session-usage")]
    .filter((n) => n.getBoundingClientRect().width > 0)
    .map((n) => ({ what: n.matches(".model-chip") ? "model" : n.matches(".strip-machine") ? "computer" : n.matches(".session-usage") ? "context" : "access", ...box(n) })) : [];
  const cut = settings ? [...settings.querySelectorAll(".ghost-chip")].filter((n) => n.getBoundingClientRect().width > 0 && n.getBoundingClientRect().right > settings.getBoundingClientRect().right + 1).map((n) => n.textContent.trim()) : [];
  const sp = settings ? parseFloat(getComputedStyle(settings).paddingRight) : 0;
  return {
    prompter: dock.dataset.prompter ?? "classic",
    pane: Math.round(document.querySelector(".session-pane").getBoundingClientRect().width),
    card: box(card), line: box(line), classicBar: !!card?.querySelector(":scope > .composer-bar:not(.composer-line)"),
    understrip: !!dock.querySelector(":scope > .composer-understrip:not(.composer-settings)"),
    settings: settings ? { ...box(settings), inCard: !!settings.closest(".composer"), padR: sp, over: settings.scrollWidth > settings.clientWidth + 1 } : null,
    plus: box(card?.querySelector(".composer-opts .composer-attach")), send: box(card?.querySelector(".composer-send")), mic: box(card?.querySelector(".composer-dictate")),
    text: taBox ? { ...taBox, lh, firstCy: Math.round((taBox.t + pt + lh / 2) * 10) / 10, lastCy: Math.round((taBox.b - pb - lh / 2) * 10) / 10 } : null,
    order, cut,
  };
})()`);

/** The dock and room above it for the card to grow into, at one size per pane width so a sheet's cells line up. */
async function shoot(file) {
  await ev(`(() => { const r = document.documentElement; r.style.background = r.dataset.mode === "light" ? "#e9e9ec" : "#17181b"; return true; })()`);
  await stub();
  const b = await ev(`(() => { const d = [...document.querySelectorAll(".session-pane .composer-dock")].find((e) => e.getBoundingClientRect().width > 0); const r = d?.getBoundingClientRect();
    if (!r) return null; return { x: Math.max(0, Math.round(r.left - 16)), y: Math.round(r.bottom + 12 - 236), width: Math.round(r.width + 32), height: 236 }; })()`);
  const png = b && await Promise.race([
    main.eval(`(async (require) => { const w = require("electron").BrowserWindow.getAllWindows().find((w) => w.isResizable());
      return (await w.webContents.capturePage(${js(b)})).toPNG().toString("base64"); })(require)`),
    sleep(5000).then(() => null),
  ]).catch(() => null);
  if (png) fs.writeFileSync(path.join(OUT, file), Buffer.from(png, "base64"));
  else if (b) await app.screenshot(path.join(OUT, file), b);
  await ev(`(() => { document.documentElement.style.background = ""; return true; })()`);
  console.log(`SHOT ${file}`);
}

const near = (a, b, tol = 1) => a !== null && b !== null && a !== undefined && b !== undefined && Math.abs(a - b) <= tol;

function judge(tag, lay, state, m) {
  if (!m) { row(`${tag}: the prompter is on screen`, false, null); return; }
  if (lay === "classic") {
    if (state === "empty") row(`${tag}: Classic draws its own bar and strip and none of the one-row parts`,
      m.prompter === "classic" && m.classicBar && m.understrip && !m.line && !m.settings, { prompter: m.prompter, bar: m.classicBar, strip: m.understrip, line: !!m.line, settings: !!m.settings });
    return;
  }
  const inCard = lay === "one-row";
  if (state === "empty") {
    row(`${tag}: the first row is one control tall when empty`, m.line && m.text && near(m.text.h, 32) && near(m.line.h, 48),
      { line: m.line?.h, text: m.text?.h });
    row(`${tag}: the "+", the words' line and send share one centre line`, m.plus && m.send && m.text && near(m.plus.cy, m.text.firstCy) && near(m.send.cy, m.text.firstCy),
      { plus: m.plus?.cy, line: m.text?.firstCy, send: m.send?.cy });
    row(`${tag}: the second row is ${inCard ? "inside" : "under"} the card`, !!m.settings && m.settings.inCard === inCard && (inCard || m.settings.t >= m.card.b),
      { settings: m.settings, card: m.card });
    const names = m.order.map((o) => o.what);
    const sorted = [...m.order].sort((a, b) => a.l - b.l).map((o) => o.what);
    const want = ["model", "access", "computer", "context"].filter((w) => names.includes(w));
    row(`${tag}: the second row runs model, access, computer, then context`, names.includes("model") && names.includes("access") && names.includes("context") && js(sorted) === js(want),
      { order: sorted });
    const ctx = m.order.find((o) => o.what === "context");
    row(`${tag}: the context meter ends at the row's far right edge, under send's end`, !!ctx && near(ctx.r, m.settings.r - m.settings.padR, 1.5) && near(ctx.r, m.send.r, 1.5),
      { context: ctx?.r, rowEnd: m.settings ? m.settings.r - m.settings.padR : null, send: m.send?.r });
    row(`${tag}: nothing on the second row is cut`, m.cut.length === 0 && !m.settings.over, { cut: m.cut, over: m.settings.over });
  }
  if (state === "lines") {
    row(`${tag}: three lines grow the card upward and hold the "+" and send on the last line`,
      m.text && m.text.h > 70 && near(m.plus?.cy, m.text.lastCy) && near(m.send?.cy, m.text.lastCy), { text: m.text, plus: m.plus?.cy, send: m.send?.cy });
  }
}

try {
  await page.send("Emulation.setFocusEmulationEnabled", { enabled: true });
  await main.eval(`require("electron").BrowserWindow.getAllWindows()[0].setSize(${W}, ${H})`);
  await setupLiveSpace(page, "Atlas");
  api = rpc(app.ports.server, await daemonToken(app.home));
  await api.ready;
  for (const [key, value] of Object.entries({ "ui.lowPower": false, "ui.sidebarWidth": 280 })) await api.call("settings.set", { key, value });
  await page.send("Page.reload", {});
  await until(() => ev(`!!document.querySelector('.app')`), 30_000, "the app after the reload");
  await page.send("Emulation.setFocusEmulationEnabled", { enabled: true });
  await page.send("Emulation.setDeviceMetricsOverride", { width: W, height: H, deviceScaleFactor: 2, mobile: false });
  await ev(`(() => { const r = document.documentElement; r.removeAttribute("data-window-inactive");
    new MutationObserver(() => r.removeAttribute("data-window-inactive")).observe(r, { attributes: true, attributeFilter: ["data-window-inactive"] }); return true; })()`);
  // Reduce motion on, so every shot is a settled frame rather than a send morph or a square arriving.
  await ev(`window.realm.motion.set("on")`).catch(() => {});

  const [space] = await api.call("spaces.list", {});
  await api.call("agents.probe", { force: false });
  const title = "One row";
  const { session } = await api.call("sessions.create", { spaceId: space.id, agentKind: "claude", model: "claude-opus-5-5", title, permissionMode: "default" });
  sessionId = session.id;
  await until(() => ev(`[...document.querySelectorAll('.item-list .item-row')].some((b) => b.textContent.includes(${js(title)}))`), 20_000, "the session's row");
  await ev(`(() => { [...document.querySelectorAll('.item-list .item-row')].find((b) => b.textContent.includes(${js(title)})).click(); return true; })()`);
  await sleep(800);
  await api.call("sessions.send", { id: sessionId, text: "Show me the prompter in one row.", attachments: [], mentions: [] });
  await sleep(1500);
  await until(() => ev(`${STORE}.getState().sessionStatus[${js(sessionId)}] !== "running"`), 30_000, "the first turn to end");
  await sleep(1500);
  const hosts = await ev(`${STORE}.getState().hosts.length`);
  console.log(`HOSTS ${hosts}`);

  for (const mode of MODES) {
    await face(mode);
    for (const width of WIDTHS) {
      await narrow(width === "wide" ? 0 : NARROW);
      for (const lay of LAYOUTS) {
        await layout(lay);
        await sleep(400);
        for (const state of STATES) {
          await enter(state);
          const tag = `${mode} ${width} ${lay} ${state}`;
          const m = await measure();
          console.log(`MEASURE ${tag} ${js(m)}`);
          judge(tag, lay, state, m);
          await shoot(`${mode}-${width}-${lay}-${state}.png`);
        }
      }
      await enter("empty");
    }
    await narrow(0);
  }
  // The yielding order, swept on one layout: what each step leaves on the second row.
  if (MODES.length) {
    await face(MODES.at(-1));
    for (const lay of ["one-row", "one-row-below"]) {
      await layout(lay);
      for (const px of [640, 560, 500, 460, 420, 380, 340]) {
        await narrow(px);
        await enter("empty");
        const m = await measure();
        const shown = await ev(`(() => { const s = document.querySelector(".composer-settings"); if (!s) return null;
          return [...s.querySelectorAll(".ghost-chip, .understrip-pr")].filter((n) => n.getBoundingClientRect().width > 0).map((n) => n.textContent.trim() || n.getAttribute("aria-label")); })()`);
        console.log(`YIELD ${lay} ${px} ${js(shown)}`);
        row(`${lay} at a ${px}px pane: nothing on the second row is cut`, !!m?.settings && m.cut.length === 0 && !m.settings.over, { shown, cut: m?.cut });
        await shoot(`yield-${MODES.at(-1)}-${lay}-${px}.png`);
      }
    }
    await narrow(0);
  }
  await layout("classic");
} catch (err) {
  row("the check ran to the end", false, String(err?.stack ?? err));
  await app.screenshot(path.join(OUT, "failure.png")).catch(() => {});
} finally {
  api?.close();
  await app.stop();
  fs.rmSync(fakeHome, { recursive: true, force: true });
}
