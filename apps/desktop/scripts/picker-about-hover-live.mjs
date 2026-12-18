/**
 * Live check: hovering a model-picker row that needs setup leaves the picker where it is, in light and
 * dark.
 *
 *   pnpm build && node apps/desktop/scripts/picker-about-hover-live.mjs
 *
 * Boots the built app quietly on a scratch home and HOME with the scripted agent standing in for Codex
 * and Claude, so nothing is billed. Hermes is pinned to a stub whose ACP server exits before it
 * answers, the one state that needs setup; Cursor is pinned to a path that does not exist. It opens
 * the picker and picks nothing, so no height is held, then brings into view the Hermes row and the row
 * above it. A real pointer goes plain, setup, plain, and after each move the box's top and height,
 * both rows' tops, the highlight and the setup strip are read every frame for 500ms: the strip is
 * empty at rest and on the plain row, and says the setup step and its command on Hermes. Then the
 * pointer leaves and ↓ ↑ walk across the same edge, where only the box has to hold. Rows go to
 * results.json and crops of the picker beside it, in LIVE_OUT_DIR / LIVE_OUT.
 */
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { daemonToken, tokenProtocols } from "./lib/daemon-token.mjs";
import { launchLiveApp, sleep, until } from "./lib/live-app.mjs";
import { setupLiveSpace } from "./lib/onboarding.mjs";

const OUT = process.env.LIVE_OUT_DIR ?? process.env.LIVE_OUT ?? path.join(os.tmpdir(), "realm-picker-about-hover-live");
fs.mkdirSync(OUT, { recursive: true });

// Tall, so the card is not at its cap and a box that grows has the room to.
const W = 1440, H = 1400;
const TITLE = "Search migration";
const STRIP = 67;

const rows = [];
const row = (name, pass, observed, detail = "") => {
  rows.push({ name, pass, observed });
  if (!pass) process.exitCode = 1;
  console.log(`${pass ? "PASS" : "FAIL"} ${name}${detail && `: ${detail}`} ${JSON.stringify(observed)}`);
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

/* A Hermes whose ACP add-on is missing: `--version` answers, `acp` says why on stderr and exits 1, as
   Hermes 0.23.1 does. Pinned by path, so whichever Hermes the machine has is never run. */
const fakeHome = fs.mkdtempSync(path.join(os.tmpdir(), "realm-picker-about-hover-home-"));
const hermes = path.join(fakeHome, "hermes");
fs.writeFileSync(hermes, `#!/bin/sh
if [ "$1" = "--version" ]; then echo "Hermes Agent v0.23.1"; exit 0; fi
echo "The ACP server can't start: its protocol packages are missing from this install." >&2
exit 1
`, { mode: 0o755 });
const SETUP_NOTE = "Install its ACP add-on first";
const SETUP_COMMAND = "hermes pm install --extra acp";

const app = await launchLiveApp({
  name: "picker-about-hover", inspect: true, timeoutMs: 60_000,
  env: { HOME: fakeHome, REALM_FAKE_STANDS_IN: "claude,codex", REALM_HTML_MENUS: "1", REALM_HERMES_BIN: hermes,
    REALM_CURSOR_BIN: path.join(fakeHome, "no-cursor-agent") },
  args: ["--disable-renderer-backgrounding", "--disable-background-timer-throttling", "--disable-backgrounding-occluded-windows"],
});
const { page, main } = app;
const ev = (expr) => page.eval(expr);

/** Stills are posted: any address reads as the stub's. */
const stub = () => ev(`(() => { const w = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
  for (let n; (n = w.nextNode());) n.nodeValue = n.nodeValue.replace(/[\\w.+-]+@[\\w-]+(?:\\.[\\w-]+)+/g, "ada@example.com");
  return true; })()`);
async function shot(file, clip) {
  await stub();
  await app.screenshot(path.join(OUT, file), clip);
  console.log(`SHOT ${file}`);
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
  await main.eval(`require("electron").BrowserWindow.getAllWindows()[0].setSize(${W}, ${H})`);
  await page.send("Emulation.setFocusEmulationEnabled", { enabled: true });
  await page.send("Emulation.setDeviceMetricsOverride", { width: W, height: H, deviceScaleFactor: 2, mobile: false });
  // CI's runners have Reduce Transparency on; these are of a Mac with it off.
  await page.send("Emulation.setEmulatedMedia", { features: [{ name: "prefers-reduced-transparency", value: "no-preference" }] });
};

/** The two rows under test, Hermes and the one above it, scrolled into view. */
const choose = () => ev(`(() => {
  const all = [...document.querySelectorAll('.model-picker [role="option"]')];
  const setup = all.find((o) => o.getAttribute("aria-label") === "Hermes");
  const plain = all[all.indexOf(setup) - 1];
  if (!setup || !plain) return null;
  const list = document.querySelector(".model-picker .mp-list");
  const middle = (e) => { const r = e.getBoundingClientRect(); return r.top + r.height / 2; };
  list.scrollTop += (middle(plain) + middle(setup)) / 2 - middle(list);
  return { plain: { id: plain.id, label: plain.getAttribute("aria-label") }, setup: { id: setup.id, label: setup.getAttribute("aria-label") } };
})()`);

/** The box, the two rows, the highlight and the strip: null where there is no strip, "" where it is empty. */
const READ = ({ plain, setup }) => `(() => {
  const card = document.querySelector(".model-picker"), r = card.getBoundingClientRect();
  const top = (id) => document.getElementById(id).getBoundingClientRect().top;
  return { top: r.top, height: r.height, plain: top(${JSON.stringify(plain.id)}), setup: top(${JSON.stringify(setup.id)}),
    active: card.querySelector(".mp-row[data-active]")?.id ?? null, strip: card.querySelector(".mp-about")?.textContent ?? null };
})()`;

/** Every frame for 500ms. */
const frames = (pair) => ev(`new Promise((done) => { const seen = [], start = performance.now();
  const frame = () => { seen.push(${READ(pair)}); if (performance.now() - start < 500) requestAnimationFrame(frame); else done(seen); };
  requestAnimationFrame(frame); })`);

const mouse = (x, y) => page.send("Input.dispatchMouseEvent", { type: "mouseMoved", x, y });
/** Onto a row where it is now, clear of the star and the routes at its end. `nudge` moves it along
 *  the same row, since the picker lights a row only once the pointer MOVES over it. */
const pointAt = async (id, nudge = 0) => {
  const p = await ev(`(() => { const r = document.getElementById(${JSON.stringify(id)}).getBoundingClientRect(); return { x: r.x + 60, y: r.y + r.height / 2 }; })()`);
  await mouse(p.x + nudge, p.y);
};

const near = (a, b) => Math.abs(a - b) <= 1;
/** The frames against rest: the worst each value strayed, and what the strip and highlight read. */
const drift = (seen, rest) => {
  const worst = (k) => seen.reduce((w, f) => (Math.abs(f[k] - rest[k]) > Math.abs(w) ? f[k] - rest[k] : w), 0);
  return { frames: seen.length, top: worst("top"), height: worst("height"), plain: worst("plain"), setup: worst("setup"),
    active: [...new Set(seen.map((f) => f.active))], strip: [...new Set(seen.map((f) => (f.strip === null ? "none" : f.strip === "" ? "empty" : f.strip)))] };
};
const moved = (d) => `box top ${Math.round(d.top)} px, height ${Math.round(d.height)} px, rows ${Math.round(d.plain)} / ${Math.round(d.setup)} px, strip ${d.strip.map((s) => s.slice(0, 40)).join(" | ")}`;

try {
  await emulate();
  const api = rpc(app.ports.server, await daemonToken(app.home));
  await api.ready;

  await setupLiveSpace(page, "Sandbox");
  await page.send("Page.reload");
  await sleep(1000);
  await until(() => ev(`!!document.querySelector("textarea") && !document.querySelector(".onboarding")`), 30_000, "the window after a reload");
  await emulate();

  const [space] = await api.call("spaces.list", {});
  await until(async () => (await api.call("agents.probe", { force: false })).find((p) => p.kind === "codex" && p.models?.length), 30_000, "the stand-in's probe");
  const { session } = await api.call("sessions.create", { spaceId: space.id, agentKind: "codex", model: "gpt-6-luna", title: TITLE, permissionMode: "default" });
  await api.call("sessions.setOptions", { id: session.id, effort: "high" });

  const PANEL = `[...document.querySelectorAll('.panehost .panel')].find((p) => p.querySelector(':scope > .panel-bar .panel-title')?.textContent === ${JSON.stringify(TITLE)})`;
  const CHIP = `[...(${PANEL}?.querySelectorAll('.composer button[aria-label="Model"]') ?? [])].find((e) => e.checkVisibility() && e.getBoundingClientRect().width > 0)`;
  await until(() => ev(`(() => { const r = [...document.querySelectorAll('.item-list .item-row')].find((b) => b.textContent.includes(${JSON.stringify(TITLE)})); if (!r) return false; r.click(); return true; })()`), 20_000, "the session row");
  await until(() => ev(`!!(${CHIP})`), 20_000, "the session's prompter");
  await sleep(800);

  for (const mode of ["light", "dark"]) {
    await theme(api, mode);
    try {
      await emulate();
      await sleep(500);
      await mouse(5, 5);
      await ev(`(${CHIP}).click(), true`);
      await until(() => ev(`!!document.querySelector(".model-picker")`), 5_000, "the model picker");
      await sleep(600);
      const pair = await choose();
      if (!pair) throw new Error("no row under Other agents with one above it");
      await sleep(200);
      await pointAt(pair.plain.id);
      await pointAt(pair.plain.id, 4);
      await sleep(600);
      const rest = await ev(READ(pair));
      const fit = await ev(`(() => { const card = document.querySelector(".model-picker"), l = card.querySelector(".mp-list").getBoundingClientRect();
        const clear = (id) => { const r = document.getElementById(id).getBoundingClientRect(); return r.top >= l.top + 20 && r.bottom <= l.bottom - 20; };
        return { cap: parseFloat(card.style.maxHeight), held: card.hasAttribute("data-held"), clear: clear(${JSON.stringify(pair.plain.id)}) && clear(${JSON.stringify(pair.setup.id)}) }; })()`);
      row(`${mode} rest: both rows in view, room to grow, no height held, the strip's room kept and empty`,
        fit.clear && !fit.held && fit.cap >= rest.height && rest.active === pair.plain.id && rest.strip === "",
        { pair, rest, ...fit }, `${pair.plain.label} / ${pair.setup.label}`);

      // The same crop for rest and hover, with room above for a box that grows.
      const c = await ev(`(() => { const r = document.querySelector(".model-picker").getBoundingClientRect(); return { x: r.x, y: r.y, width: r.width, height: r.height }; })()`);
      const clip = { x: c.x - 24, y: c.y - STRIP - 24, width: c.width + 48, height: c.height + STRIP + 48 };
      await shot(`${mode}-rest.png`, clip);

      for (const [i, to] of ["setup", "plain", "setup"].entries()) {
        await pointAt(pair[to].id);
        const d = drift(await frames(pair), rest);
        const holds = near(d.top, 0) && near(d.height, 0) && near(d.plain, 0) && near(d.setup, 0);
        const says = d.strip.length === 1 && (to === "plain" ? d.strip[0] === "empty" : d.strip[0].includes(SETUP_NOTE) && d.strip[0].includes(SETUP_COMMAND));
        row(`${mode} hover ${i + 1} (${to}): box, rows and highlight hold, and the strip says ${to === "plain" ? "nothing" : "the setup step"}`,
          holds && says && d.active.length === 1 && d.active[0] === pair[to].id, d, moved(d));
        if (i === 0) await shot(`${mode}-hover.png`, clip);
      }

      // Twice: where the box grew, the first move puts it back and the second finds the row.
      for (let i = 0; i < 2; i++) { await pointAt(pair.plain.id); await sleep(300); }
      await mouse(5, 5);
      await sleep(300);
      for (const [i, [name, code, vk, to]] of [["ArrowDown", "ArrowDown", 40, "setup"], ["ArrowUp", "ArrowUp", 38, "plain"],
        ["ArrowDown", "ArrowDown", 40, "setup"], ["ArrowUp", "ArrowUp", 38, "plain"]].entries()) {
        await key(name, code, vk);
        const d = drift(await frames(pair), rest);
        row(`${mode} key ${i + 1} (${name === "ArrowDown" ? "↓" : "↑"} to ${to}): the box holds`, near(d.top, 0) && near(d.height, 0) && d.active.length === 1 && d.active[0] === pair[to].id, d, moved(d));
      }
    } catch (err) {
      row(`${mode}: ran`, false, String(err?.stack ?? err));
      await shot(`failure-${mode}.png`).catch(() => {});
    }
    await key("Escape", "Escape", 27);
    await until(() => ev(`!document.querySelector(".model-picker")`), 5_000, "the picker closed");
  }
  api.close();
} catch (err) {
  row("the check ran to the end", false, String(err?.stack ?? err));
  await shot("failure.png").catch(() => {});
} finally {
  await app.stop();
  fs.rmSync(fakeHome, { recursive: true, force: true });
}
