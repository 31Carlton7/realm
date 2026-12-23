/**
 * Live check and captures for a plain button's fill ladder (run with: pnpm build && node apps/desktop/scripts/plain-button-live.mjs)
 *
 * Boots the built app quietly on a scratch home with the scripted agent, sets a row of plain `.btn`s
 * (one enabled, one disabled) on the window's own ground, and in dark and light drives the enabled one
 * with a real pointer: at rest, under the pointer, and held down. Each state is captured and its
 * painted fill read: a plain button rests on --fill-2, hovers on --fill-3 and presses on the rung past
 * that, --line-strong; the disabled one stays the quieter, unpainted one on --fill-1. The PNGs go to
 * LIVE_OUT_DIR / LIVE_OUT.
 */
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { daemonToken, tokenProtocols } from "./lib/daemon-token.mjs";
import { launchLiveApp, sleep, until } from "./lib/live-app.mjs";
import { setupLiveSpace } from "./lib/onboarding.mjs";

const OUT = process.env.LIVE_OUT_DIR ?? process.env.LIVE_OUT ?? path.join(os.tmpdir(), "realm-plain-button-live");
fs.mkdirSync(OUT, { recursive: true });
const W = 1440, H = 900;

const row = (name, pass, observed) => {
  if (!pass) process.exitCode = 1;
  console.log(`${pass ? "PASS" : "FAIL"} ${name} ${JSON.stringify(observed)}`);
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
  name: "plain-button", timeoutMs: 60_000,
  env: { REALM_FAKE_STANDS_IN: "claude,codex" },
  args: ["--disable-renderer-backgrounding", "--disable-background-timer-throttling", "--disable-backgrounding-occluded-windows"],
});
const { page } = app;
const ev = (expr) => page.eval(expr);
const move = (x, y) => page.send("Input.dispatchMouseEvent", { type: "mouseMoved", x, y });
const mouse = (type, x, y) => page.send("Input.dispatchMouseEvent", { type, x, y, button: "left", clickCount: 1 });

/* Two real `.btn`s in the main pane, on the pane's own ground, so every rule that reaches a plain
   button there (the painter's included) is the one that draws them. */
const ROW = `(() => {
  document.querySelector('.plain-button-row')?.remove();
  const row = document.createElement('div');
  row.className = 'plain-button-row';
  row.style.cssText = 'position: fixed; left: 520px; top: 240px; z-index: 50; display: flex; gap: 16px; padding: 28px; background: var(--canvas);';
  row.innerHTML = '<button type="button" class="btn" data-probe="plain">Save changes</button><button type="button" class="btn" data-probe="disabled" disabled>Nothing to save</button>';
  document.querySelector('.app').appendChild(row);
  return true;
})()`;
const rectOf = (sel) => ev(`(() => { const r = document.querySelector(${JSON.stringify(sel)}).getBoundingClientRect(); return { x: r.x, y: r.y, width: r.width, height: r.height }; })()`);
/** What a state paints: the fill the painter reads, and the box's own, with the tokens it should be,
 *  read beside the buttons, since a theme can write the fills on a scope inside the body. */
const fills = () => ev(`(() => {
  const read = (sel) => { const s = getComputedStyle(document.querySelector(sel)); return { painted: s.backgroundImage.includes('paint('), sqFill: s.getPropertyValue('--sq-fill').trim(), fill: s.getPropertyValue('--fill').trim(), bg: s.backgroundColor }; };
  const probe = document.createElement('i'); document.querySelector('.plain-button-row').appendChild(probe);
  const token = (name) => { probe.style.color = 'var(' + name + ')'; return getComputedStyle(probe).color; };
  const t = { fill1: token('--fill-1'), fill2: token('--fill-2'), fill3: token('--fill-3'), lineStrong: token('--line-strong') };
  probe.remove();
  return { plain: read('[data-probe="plain"]'), disabled: read('[data-probe="disabled"]'), tokens: t };
})()`);
/** --sq-fill computes in the colour's own syntax; normalise both sides through the same probe. */
const asColour = (v) => ev(`(() => { const p = document.createElement('i'); p.style.color = ${JSON.stringify(v)}; document.querySelector('.plain-button-row').appendChild(p); const c = getComputedStyle(p).color; p.remove(); return c; })()`);

async function shot(file, clip) {
  const { data } = await page.send("Page.captureScreenshot", { format: "png", clip: { ...clip, scale: 2 } });
  fs.writeFileSync(path.join(OUT, file), Buffer.from(data, "base64"));
  console.log(`SHOT ${file}`);
}

try {
  await page.send("Emulation.setFocusEmulationEnabled", { enabled: true });
  await page.send("Emulation.setDeviceMetricsOverride", { width: W, height: H, deviceScaleFactor: 2, mobile: false });
  await setupLiveSpace(page, "Sandbox");
  const api = rpc(app.ports.server, await daemonToken(app.home));
  await api.ready;

  for (const mode of ["dark", "light"]) {
    await api.call("settings.set", { key: "ui.theme", value: mode });
    await until(() => ev(`document.documentElement.dataset.mode === ${JSON.stringify(mode)}`), 10_000, `${mode} mode`);
    await sleep(600);
    await ev(ROW);
    await move(8, H - 8);
    await sleep(500);
    const clip = await rectOf(".plain-button-row");
    const b = await rectOf('[data-probe="plain"]');
    const at = { x: b.x + b.width / 2, y: b.y + b.height / 2 };

    const rest = await fills();
    await shot(`${mode}-01-rest.png`, clip);
    await move(at.x, at.y);
    await sleep(500); // the hover eases in
    const hover = await fills();
    await shot(`${mode}-02-hover.png`, clip);
    await mouse("mousePressed", at.x, at.y);
    await sleep(150);
    const press = await fills();
    await shot(`${mode}-03-pressed.png`, clip);
    // Let go off the button, so the press is dropped and nothing is clicked.
    await move(8, H - 8);
    await mouse("mouseReleased", 8, H - 8);
    await sleep(500);

    const t = rest.tokens;
    const [r, h, p] = [await asColour(rest.plain.sqFill), await asColour(hover.plain.sqFill), await asColour(press.plain.sqFill)];
    row(`${mode}: at rest a plain button is painted on --fill-2`, rest.plain.painted && r === t.fill2, { sqFill: r, fill2: t.fill2 });
    row(`${mode}: under the pointer it lightens a rung, to --fill-3`, hover.plain.painted && h === t.fill3, { sqFill: h, fill3: t.fill3 });
    row(`${mode}: held down it is a rung past hover, --line-strong`, press.plain.painted && p === t.lineStrong && p !== h, { sqFill: p, lineStrong: t.lineStrong });
    row(`${mode}: a disabled plain button stays the quieter, unpainted one on --fill-1`, !rest.disabled.painted && rest.disabled.bg === t.fill1, rest.disabled);
    await ev(`(document.querySelector('.plain-button-row')?.remove(), true)`);
  }
  api.close();
} catch (err) {
  row("harness", false, String(err?.stack ?? err));
} finally {
  await app.stop();
}
process.exit(process.exitCode ?? 0);
