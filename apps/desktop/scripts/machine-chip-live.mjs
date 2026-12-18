/**
 * Live check: the machine chip under the prompter and its menu
 * (run with: pnpm build && node apps/desktop/scripts/machine-chip-live.mjs)
 *
 * The BUILT app on a scratch home, with the owner's name dropped from the Mac's name in the stills. Captures the
 * chip closed and open in light and dark: first with this Mac alone, then with cloud hosts recorded in
 * a hand-made `cloud_hosts` table (the cloud provider work's), and the Add a computer sheet. Measures
 * that every menu row is two lines and that the cloud rows are greyed.
 *
 * CHIP_ONLY=1 measures where the Apple stands against "This Mac" instead (#1143's follow-up) and
 * stops before the menu's cloud hosts and the Add a computer sheet: under the owner's look, in One
 * light, Rosé Pine and Catppuccin, in a docked and a hero session and in a pane narrow enough to hide
 * the label, it logs the mark's foot against the label's baseline (a 0x0 inline-block probe in the
 * label) and shoots 2x and 6x crops of the chip. LIVE_TAG prefixes those shots.
 *
 * Bills nothing; touches only its scratch directory and a scratch HOME.
 */
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { daemonToken, tokenProtocols } from "./lib/daemon-token.mjs";
import { launchLiveApp, sleep, until } from "./lib/live-app.mjs";

const js = (v) => JSON.stringify(v);
const shots = process.env.LIVE_OUT ?? path.join(os.tmpdir(), "machine-chip-live");
const check = (name, cond, detail) => {
  if (!cond) process.exitCode = 1;
  console.log(`${cond ? "PASS" : "FAIL"} ${name}${detail !== undefined ? ` ${js(detail)}` : ""}`);
};

function rpc(port, token) {
  const ws = new WebSocket(`ws://127.0.0.1:${port}`, tokenProtocols(token));
  let id = 0;
  const pending = new Map();
  const ready = new Promise((res) => ws.addEventListener("open", res));
  ws.addEventListener("message", (m) => { const msg = JSON.parse(m.data); if (msg.id !== undefined) pending.get(msg.id)?.(msg); });
  return {
    ready,
    call: (method, params) => new Promise((res, rej) => {
      const i = String(++id);
      pending.set(i, (msg) => (msg.ok ? res(msg.result) : rej(new Error(`${method}: ${msg.error?.message}`))));
      ws.send(js({ id: i, method, params }));
    }),
    close: () => ws.close(),
  };
}

fs.mkdirSync(shots, { recursive: true });
const CHIP_ONLY = process.env.CHIP_ONLY === "1";
const TAG = process.env.LIVE_TAG ?? "run";
const fakeHome = fs.mkdtempSync(path.join(os.tmpdir(), "realm-machine-chip-home-"));

const app = await launchLiveApp({
  name: "machine-chip", inspect: CHIP_ONLY,
  args: ["--disable-backgrounding-occluded-windows", "--disable-renderer-backgrounding", "--disable-background-timer-throttling"],
  env: { HOME: fakeHome, REALM_NO_LAYA_AUTO_INSTALL: "1", ...(process.env.REALM_PORT ? { REALM_PORT: process.env.REALM_PORT } : {}),
    ...(process.env.REALM_DEVTOOLS_PORT ? { REALM_DEVTOOLS_PORT: process.env.REALM_DEVTOOLS_PORT } : {}) },
});
let api = null;
try {
  const ev = (expr) => app.page.eval(expr);
  await app.page.send("Emulation.setFocusEmulationEnabled", { enabled: true });
  // The Apple's foot is measured where #1143 measured it: 1440x900 at DSF 1.
  await app.page.send("Emulation.setDeviceMetricsOverride", CHIP_ONLY ? { width: 1440, height: 900, deviceScaleFactor: 1, mobile: false } : { width: 1280, height: 800, deviceScaleFactor: 2, mobile: false });
  // The space is made over RPC rather than through the setup wizard, which is not what is checked.
  api = rpc(app.ports.server, await daemonToken(app.home));
  await api.ready;
  const profile = (await api.call("profiles.list", {}))[0] ?? await api.call("profiles.create", { name: "Me" });
  const space = await api.call("spaces.create", { profileId: profile.id, name: "Acme API", icon: "cube" });
  await api.call("settings.set", { key: "ui.onboardingPending", value: false });
  const title = "Train the ranking model on the new set";
  const { session } = await api.call("sessions.create", { spaceId: space.id, agentKind: "fake", title });
  check("a new session runs on this Mac", session.host === "local", session.host);
  await api.call("sessions.send", { id: session.id, text: "Train the ranking model on the new set." });
  await ev(`location.reload()`);

  const open = async () => {
    await until(() => ev(`!!document.querySelector('[data-session="${session.id}"]')`), 20_000, "session row");
    const { x, y } = await ev(`(() => { const r = document.querySelector('[data-session="${session.id}"]').getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2 }; })()`);
    for (const type of ["mousePressed", "mouseReleased"]) await app.page.send("Input.dispatchMouseEvent", { type, x, y, button: "left", clickCount: 1, buttons: type === "mousePressed" ? 1 : 0 });
    await until(() => ev(`!!document.querySelector('.strip-machine')`), 20_000, "machine chip");
    await sleep(400);
  };
  const shoot = async (name) => {
    // The Mac's name is its real ComputerName ("Name's MacBook Pro"); stills are posted, so drop the owner.
    await ev(`(() => { const w = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
      for (let n; (n = w.nextNode());) n.nodeValue = n.nodeValue.replace(/^[^\\n]*?[\\u2019']s (.*?Mac)/, "$1"); return true; })()`);
    const file = path.join(shots, `${name}.png`);
    await app.screenshot(file);
    console.log(`shot ${file}`);
  };
  const menuRows = () => ev(`[...document.querySelectorAll('.machine-menu .list-row')].map((r) => ({
    name: r.querySelector('.menu-label')?.textContent, detail: r.querySelector('.menu-detail')?.textContent ?? null,
    disabled: r.disabled, checked: r.getAttribute('aria-checked'), height: Math.round(r.getBoundingClientRect().height),
    detailBelow: (() => { const l = r.querySelector('.menu-label'), d = r.querySelector('.menu-detail'); return d ? d.getBoundingClientRect().top >= l.getBoundingClientRect().bottom - 1 : null; })() }))`);

  const round = async (variant) => {
    for (const mode of ["light", "dark"]) {
      await api.call("settings.set", { key: "ui.theme", value: mode });
      await until(async () => (await ev(`document.documentElement.dataset.mode`)) === mode, 10_000, `${mode} mode`);
      await sleep(300);
      check(`${variant} ${mode}: the chip names this Mac`, (await ev(`document.querySelector('.strip-machine').textContent`)) === "This Mac");
      await shoot(`machine-chip-${variant}-closed-${mode}`);
      await ev(`document.querySelector('.strip-machine').click()`);
      await until(() => ev(`!!document.querySelector('.machine-menu')`), 5_000, "menu");
      await sleep(250);
      const rows = await menuRows();
      check(`${variant} ${mode}: every computer is two lines, the detail under the name`, rows.filter((r) => r.detail !== null).every((r) => r.detailBelow), rows);
      check(`${variant} ${mode}: this Mac is checked`, rows[0]?.name === "This Mac" && rows[0]?.checked === "true" && /Mac.* · M\d/.test(rows[0]?.detail ?? ""), rows[0]);
      check(`${variant} ${mode}: Add a computer is the last row`, rows.at(-1)?.name === "Add a computer…");
      if (variant === "cloud") check(`${mode}: cloud hosts are greyed`, rows.slice(1, -1).every((r) => r.disabled), rows.slice(1, -1));
      await shoot(`machine-chip-${variant}-open-${mode}`);
      await app.page.send("Input.dispatchKeyEvent", { type: "keyDown", key: "Escape", code: "Escape", windowsVirtualKeyCode: 27 });
      await until(() => ev(`!document.querySelector('.machine-menu')`), 5_000, "menu closed");
    }
  };

  /* Where the Apple stands against "This Mac": the mark's bottom against the label's baseline, read
     off a 0x0 inline-block probe at the end of the label (its top IS the baseline). */
  // Warm panes stay mounted, so every query is scoped to the pane on show.
  const geometry = () => ev(`(() => { const chip = [...document.querySelectorAll('.session-pane[data-visible] .strip-machine')].find((e) => e.checkVisibility());
    if (!chip) return null; const svg = chip.querySelector('svg[data-brand]'), label = chip.querySelector('.chip-label');
    const probe = document.createElement('span'); probe.style.cssText = 'display:inline-block;width:0;height:0'; label.appendChild(probe);
    const s = svg.getBoundingClientRect(), p = probe.getBoundingClientRect(), c = chip.getBoundingClientRect(); probe.remove();
    const paneEl = chip.closest('.session-pane'), pane = paneEl.getBoundingClientRect();
    return { w: s.width, h: s.height, chipH: c.height, top: +(s.top - c.top).toFixed(2), footBelow: getComputedStyle(label).display === 'none' ? null : +(s.bottom - p.top).toFixed(2),
      translate: getComputedStyle(svg).translate, label: getComputedStyle(label).display, pane: Math.round(pane.width),
      composer: paneEl.dataset.composer, picture: !!paneEl.querySelector(':scope > .hero-backdrop') }; })()`);
  const crops = async (name) => {
    await ev(`(() => { const r = document.documentElement; r.style.background = r.dataset.mode === "light" ? "#e9e9ec" : "#17181b";
      const w = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT); for (let n; (n = w.nextNode());) n.nodeValue = n.nodeValue.replace(/^[^\\n]*?[\\u2019']s (.*?Mac)/, "$1"); return true; })()`);
    const r = await ev(`(() => { const c = [...document.querySelectorAll('.session-pane[data-visible] .strip-machine')].find((e) => e.checkVisibility()).getBoundingClientRect();
      const u = [...document.querySelectorAll('.session-pane[data-visible] .composer-understrip')].find((e) => e.checkVisibility()).getBoundingClientRect();
      return { chip: { x: c.x, y: c.y, width: c.width, height: c.height }, strip: { x: u.x, y: u.y, width: u.width, height: u.height } }; })()`);
    await app.screenshot(path.join(shots, `7f-${name}-${TAG}.png`), { x: r.strip.x - 16, y: r.strip.y - 16, width: r.strip.width + 32, height: r.strip.height + 32, scale: 2 });
    await app.screenshot(path.join(shots, `7f-${name}-zoom-${TAG}.png`), { x: r.chip.x - 4, y: r.chip.y - 4, width: r.chip.width + 8, height: r.chip.height + 8, scale: 6 });
    await ev(`(() => { document.documentElement.style.background = ""; return true; })()`);
    console.log(`shot 7f-${name}-${TAG}`);
  };
  const emulate = async (width = 1440) => {
    await app.page.send("Emulation.setFocusEmulationEnabled", { enabled: true });
    await app.page.send("Emulation.setDeviceMetricsOverride", { width, height: 900, deviceScaleFactor: 1, mobile: false });
    await app.page.send("Emulation.setEmulatedMedia", { features: [{ name: "prefers-reduced-transparency", value: "no-preference" }] });
    await ev(`(() => { const r = document.documentElement; r.removeAttribute("data-window-inactive"); if (!window.__liveInactive) {
      window.__liveInactive = new MutationObserver(() => r.removeAttribute("data-window-inactive")); window.__liveInactive.observe(r, { attributes: true, attributeFilter: ["data-window-inactive"] }); } return true; })()`);
  };
  const apple = async () => {
    const LOOK = { "ui.themeName.light": "one", "ui.themeName.dark": "rosepine", "ui.background": "rain-boulevard", "ui.groundAlpha": 55, "ui.paneAlpha": 0,
      "ui.backgroundOriginal": false, "ui.lowPower": false, "ui.fonts": { ui: "system", uiWeight: "medium", code: "bundled" }, "ui.sidebarWidth": 280 };
    for (const [key, value] of Object.entries(LOOK)) await api.call("settings.set", { key, value });
    await app.main.eval(`require("electron").BrowserWindow.getAllWindows()[0].setSize(1440, 900)`);
    await app.page.send("Page.reload", {});
    await sleep(1500);
    await emulate();
    const spaceId = (await api.call("spaces.list", {}))[0].id;
    const { session: hero } = await api.call("sessions.create", { spaceId, agentKind: "fake", title: "Sketch the onboarding flow" });
    await open();
    for (const [mode, theme, label] of [["light", "one", "light-one"], ["dark", "rosepine", "dark-rosepine"], ["dark", "catppuccin", "dark-catppuccin"]]) {
      await api.call("settings.set", { key: `ui.themeName.${mode}`, value: theme });
      await api.call("settings.set", { key: "ui.theme", value: mode });
      await until(() => ev(`document.documentElement.dataset.mode === ${js(mode)} && document.documentElement.dataset.theme === ${js(theme)}`), 10_000, label);
      await sleep(800);
      for (const [where, title] of [["docked", "Train the ranking model on the new set"], ["hero", "Sketch the onboarding flow"]]) {
        await until(() => ev(`(() => { const r = [...document.querySelectorAll(".item-list .item-row")].find((b) => b.textContent.includes(${js(title)})); if (!r) return false; r.click(); return true; })()`), 15_000, `${where} row`);
        await until(() => ev(`[...document.querySelectorAll('.session-pane[data-visible] .strip-machine')].some((e) => e.checkVisibility())`), 15_000, `${where} chip`);
        if (where === "hero") await until(() => ev(`(() => { const p = document.querySelector('.session-pane[data-visible]'); return p?.dataset.composer === "hero" && !!p.querySelector(':scope > .hero-backdrop'); })()`), 15_000, "the hero pane");
        await sleep(where === "hero" ? 1500 : 600);
        const g = await geometry();
        // The lift leaves the foot exactly on the 0.5 px boundary, so the bound is inclusive.
        const ok = g.w === 12 && g.h === 12 && g.chipH === 24 && g.footBelow <= 0.5 + 1 / 64 && g.top === 5 && /-1px/.test(g.translate)
          && g.composer === (where === "hero" ? "hero" : "docked") && (where !== "hero" || g.picture);
        if (TAG !== "before" && !ok) process.exitCode = 1;
        console.log(`${ok ? "PASS" : "FAIL"} 7f ${label} ${where} ${js(g)}`);
        await crops(`${label}-${where}`);
        if (where === "docked") {
          await ev(`document.querySelector('.session-pane[data-visible] .strip-machine').click()`);
          await until(() => ev(`!!document.querySelector('.machine-menu')`), 5_000, "menu");
          await sleep(300);
          const m = await ev(`(() => { const s = document.querySelector('.machine-menu svg[data-brand="apple"]'); if (!s) return null; const r = s.getBoundingClientRect();
            return { w: r.width, h: r.height, translate: getComputedStyle(s).translate }; })()`);
          console.log(`${m && m.w === 20 && m.translate === "none" ? "PASS" : "FAIL"} 7f ${label} the menu's Apple is untouched ${js(m)}`);
          await app.page.send("Input.dispatchKeyEvent", { type: "keyDown", key: "Escape", code: "Escape", windowsVirtualKeyCode: 27 });
          await until(() => ev(`!document.querySelector('.machine-menu')`), 5_000, "menu closed");
        }
      }
      // Narrow: a session pane 421-520 wide, where the label hides and the mark stands alone.
      await ev(`[...document.querySelectorAll(".item-list .item-row")].find((b) => b.textContent.includes("Train the ranking model")).click()`);
      let narrow = null;
      for (let w = 900; w >= 640 && !narrow; w -= 10) {
        await emulate(w);
        await sleep(250);
        const g = await geometry();
        if (g && g.label === "none" && g.pane > 420 && g.pane <= 520) narrow = { width: w, ...g };
      }
      // The label is hidden here, so only the mark's top in the chip says where it stands: 6 before, 5 after.
      const narrowOk = !!narrow && narrow.top === 5;
      if (TAG !== "before" && !narrowOk) process.exitCode = 1;
      console.log(`${narrowOk ? "PASS" : "FAIL"} 7f ${label} narrow ${js(narrow)}`);
      if (narrow) await crops(`${label}-narrow`);
      await emulate();
      await sleep(400);
    }
  };

  await open();
  if (CHIP_ONLY) {
    await apple();
  } else {
  await round("local");

  // The cloud provider work's table, written by hand with three hosts, then the session reopened so
  // the pane reads the list again.
  execFileSync("sqlite3", [path.join(app.home, "realm.db"), `
    CREATE TABLE IF NOT EXISTS cloud_hosts (id TEXT PRIMARY KEY, provider TEXT NOT NULL, space_id TEXT, name TEXT NOT NULL, region TEXT NOT NULL,
      spec_json TEXT NOT NULL, provider_ref TEXT, endpoint_json TEXT, realm_version TEXT, last_state TEXT NOT NULL DEFAULT 'unknown',
      last_state_at INTEGER, created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL);
    INSERT INTO cloud_hosts (id, provider, name, region, spec_json, last_state, created_at, updated_at) VALUES
      ('h1', 'gcp', 'acme-gpu-1', 'us-central1', '{}', 'running', 1, 1),
      ('h2', 'aws', 'build-box', 'us-east-1', '{}', 'paused', 2, 2),
      ('h3', 'blaxel', 'sandbox-7', 'us-pdx-1', '{}', 'paused', 3, 3);`]);
  const hosts = (await api.call("hosts.list", {})).hosts;
  check("hosts.list reads the recorded cloud hosts after this Mac", js(hosts.map((h) => h.id)) === js(["local", "h1", "h2", "h3"]), hosts);
  await ev(`location.reload()`);
  await sleep(1500);
  await open();
  await round("cloud");

  await ev(`document.querySelector('.strip-machine').click()`);
  await until(() => ev(`!!document.querySelector('.machine-menu')`), 5_000, "menu");
  await ev(`[...document.querySelectorAll('.machine-menu .list-row')].find((r) => r.textContent.includes('Add a computer')).click()`);
  await until(() => ev(`!!document.querySelector('.add-computer-kinds')`), 5_000, "sheet");
  await sleep(300);
  await shoot("add-computer-dark");
  }
} finally {
  api?.close();
  await app.stop();
  fs.rmSync(fakeHome, { recursive: true, force: true });
}
