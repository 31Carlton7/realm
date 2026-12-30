/**
 * Live check for ⌘F in folded transcript text (run with: node apps/desktop/scripts/find-folded-live.mjs
 * [outDir]; `pnpm build` first). The BUILT app on a scratch home, quiet, with the scripted agent.
 *
 * A turn runs two calls, which settle into one shut "Ran 2 commands" row; the word is only in the
 * second call's output. ⌘F has to count it with the row shut, open the row and the call when it lands
 * there, and leave the match on screen. Then the same in the terminal face, where the word is in the
 * lines a long output folds away.
 */
import fs from "node:fs";
import path from "node:path";
import { daemonToken, tokenProtocols } from "./lib/daemon-token.mjs";
import { launchLiveApp, sleep, until } from "./lib/live-app.mjs";
import { setupLiveSpace } from "./lib/onboarding.mjs";

const js = (v) => JSON.stringify(v);
const outDir = path.resolve(process.argv[2] ?? path.join(process.env.TMPDIR ?? "/tmp", "realm-find-folded"));
const LISTING = Array.from({ length: 40 }, (_, i) => (i === 20 ? "  quota: the needle sits here" : `  line ${i + 1}`)).join("\n");

function rpc(port, token) {
  const ws = new WebSocket(`ws://127.0.0.1:${port}`, tokenProtocols(token));
  let id = 0;
  const pending = new Map();
  const ready = new Promise((res) => ws.addEventListener("open", res));
  ws.addEventListener("message", (m) => {
    const msg = JSON.parse(m.data);
    if (msg.id !== undefined) pending.get(msg.id)?.(msg);
  });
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

/** A capture laid over the theme's page colour: the panes are translucent, and a capture keeps their
 *  alpha with none of the window material that sits under them on screen. */
async function shot(app, file) {
  const { data } = await app.page.send("Page.captureScreenshot", { format: "png" });
  const flat = await app.page.eval(`(async () => {
    const img = new Image(); img.src = "data:image/png;base64,${data}"; await img.decode();
    const c = document.createElement("canvas"); c.width = img.width; c.height = img.height;
    const g = c.getContext("2d");
    g.fillStyle = getComputedStyle(document.documentElement).getPropertyValue("--page").trim(); g.fillRect(0, 0, c.width, c.height);
    g.drawImage(img, 0, 0);
    return c.toDataURL("image/png").slice(22);
  })()`);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, Buffer.from(flat, "base64"));
}

const check = (name, cond, detail) => {
  if (!cond) process.exitCode = 1;
  console.log(`${cond ? "PASS" : "FAIL"} ${name}${detail !== undefined ? ` ${js(detail)}` : ""}`);
};

const scratchScript = fs.mkdtempSync(path.join(process.env.TMPDIR ?? "/tmp", "realm-find-folded-"));
const scriptFile = path.join(scratchScript, "fake-script.json");
fs.writeFileSync(scriptFile, js([{ on: "check the quota", emit: [
  { kind: "text", text: "Looking at the config." },
  { kind: "tool", name: "Bash", input: { command: "ls config" }, result: "limits.yaml\nroutes.yaml" },
  { kind: "tool", name: "Bash", input: { command: "cat config/limits.yaml" }, result: LISTING },
  { kind: "text", text: "The limit is set once, in limits.yaml." },
] }]));
const app = await launchLiveApp({ name: "find-folded", env: { REALM_FAKE_SCRIPT: scriptFile, REALM_NO_LAYA_AUTO_INSTALL: "1" },
  args: ["--disable-renderer-backgrounding", "--disable-background-timer-throttling", "--disable-backgrounding-occluded-windows"] });
await app.page.send("Emulation.setFocusEmulationEnabled", { enabled: true });
let api = null;
try {
  const ev = (expr) => app.page.eval(expr);
  const press = async (key) => {
    const code = `Key${key.toUpperCase()}`;
    await app.page.send("Input.dispatchKeyEvent", { type: "rawKeyDown", key, code, modifiers: 4, windowsVirtualKeyCode: key.toUpperCase().charCodeAt(0) });
    await app.page.send("Input.dispatchKeyEvent", { type: "keyUp", key, code, modifiers: 4, windowsVirtualKeyCode: key.toUpperCase().charCodeAt(0) });
  };
  const state = () => ev(`(() => {
    const bar = document.querySelector('.find-bar');
    const cur = CSS.highlights.get('realm-find-current');
    const t = document.querySelector('.transcript');
    const r = cur && [...cur][0]?.getBoundingClientRect();
    const expanded = (sel) => document.querySelector(sel)?.getAttribute('aria-expanded') ?? null;
    let clipped = null;
    if (r) { clipped = false; for (let el = [...cur][0].startContainer.parentElement; el && el !== t; el = el.parentElement) {
      const o = getComputedStyle(el); if (!/auto|scroll|hidden|clip/.test(o.overflowY)) continue;
      const b = el.getBoundingClientRect(); if (r.top < b.top || r.bottom > b.bottom) clipped = true; } }
    return { count: bar?.querySelector('.find-count')?.textContent ?? null, clipped,
      current: cur ? [...cur][0].toString() : null,
      currentTop: r ? Math.round(r.top) : null, currentHeight: r ? Math.round(r.height) : null,
      view: t ? { top: Math.round(t.getBoundingClientRect().top), bottom: Math.round(t.getBoundingClientRect().bottom) } : null,
      group: expanded('.tool-group-row'), card: expanded('.tool-group .tool-card:last-child .tool-row'),
      raw: expanded('.tool-group .tool-card:last-child .tool-raw-toggle'), clip: expanded('.terminal-view .expander') };
  })()`);
  /* Inside every box that clips it, not just the transcript: a long output scrolls in a box of its own. */
  const onScreen = (s) => s.currentHeight > 0 && s.currentTop >= s.view.top && s.currentTop <= s.view.bottom && s.clipped === false;
  const find = async (words) => {
    await ev(`(() => { document.querySelector('.composer textarea, .composer [contenteditable]')?.focus(); return true; })()`);
    await press("f");
    await until(() => ev(`document.activeElement?.getAttribute('aria-label') === 'Find in session'`), 5_000, "the find field");
    await ev(`(() => { document.querySelector('.find-bar input').select(); return true; })()`);
    await app.page.send("Input.insertText", { text: words });
    await sleep(600);
  };
  const closeFind = () => ev(`(() => { document.querySelector('.find-bar input')?.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })); return true; })()`);

  await setupLiveSpace(app.page, "Billing");
  api = rpc(app.ports.server, await daemonToken(app.home));
  await api.ready;
  const [first] = await until(async () => { const all = await api.call("sessions.listAllFull", {}); return all.length ? all : null; }, 15_000, "onboarding session");
  await api.call("sessions.setAgent", { id: first.id, agentKind: "fake" });
  await api.call("sessions.send", { id: first.id, text: "check the quota" });
  await until(() => ev(`document.body.textContent.includes('set once, in limits.yaml') && !!document.querySelector('.tool-group-row')`), 20_000, "the turn");
  await sleep(800);

  for (const theme of ["light", "dark"]) {
    await api.call("settings.set", { key: "ui.theme", value: theme });
    await until(() => ev(`document.documentElement.dataset.mode === ${js(theme)}`), 10_000, `${theme} mode`);
    // Shut again for each theme: the run folds back, and the bar starts closed.
    await ev(`(() => { const row = document.querySelector('.tool-group-row'); if (row?.getAttribute('aria-expanded') === 'true') row.click(); return true; })()`);
    await sleep(600);
    const shut = await state();
    check(`${theme}: the run starts shut`, shut.group === "false", shut);
    await shot(app, path.join(outDir, `chat-shut-${theme}.png`));

    await find("needle");
    const landed = await until(async () => { const s = await state(); return s.group === "true" ? s : null; }, 5_000, "the run opens").catch(() => state());
    // The call's output, and the same output under its Show raw.
    check(`${theme}: the match in the shut run is counted, raw copy too`, landed.count === "1 of 2", landed.count);
    check(`${theme}: landing on it opens the run and the call, not the raw copy`, landed.group === "true" && landed.card === "true" && landed.raw === "false", { group: landed.group, card: landed.card, raw: landed.raw });
    check(`${theme}: the match is on screen`, landed.current === "needle" && onScreen(landed), landed);
    await shot(app, path.join(outDir, `chat-found-${theme}.png`));
    await closeFind();
    await sleep(300);
  }

  // The terminal face: the word is in the lines a long output folds away.
  await api.call("settings.set", { key: "sessions.view", value: "terminal" });
  await app.page.send("Page.reload", {});
  await until(() => ev(`!!document.querySelector('.terminal-view .expander')`), 20_000, "the terminal face");
  await sleep(800);
  for (const theme of ["dark", "light"]) {
    await api.call("settings.set", { key: "ui.theme", value: theme });
    await until(() => ev(`document.documentElement.dataset.mode === ${js(theme)}`), 10_000, `${theme} mode`);
    await ev(`(() => { const b = document.querySelector('.terminal-view .expander'); if (b?.getAttribute('aria-expanded') === 'true') b.click(); return true; })()`);
    await sleep(600);
    await shot(app, path.join(outDir, `terminal-shut-${theme}.png`));
    await find("needle");
    const s = await until(async () => { const x = await state(); return x.clip === "true" ? x : null; }, 5_000, "the output opens").catch(() => state());
    check(`${theme}: terminal face counts the folded line and opens it`, s.count === "1 of 1" && s.clip === "true" && onScreen(s), s);
    await shot(app, path.join(outDir, `terminal-found-${theme}.png`));
    await closeFind();
    await sleep(300);
  }
  console.log(`captures in ${outDir}`);
} finally {
  api?.close();
  await app.stop();
  fs.rmSync(scratchScript, { recursive: true, force: true });
}
