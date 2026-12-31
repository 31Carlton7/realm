/**
 * Live check of sub-agents that start their own (run with: node apps/desktop/scripts/subagents-nest-live.mjs;
 * `pnpm build` first). The BUILT app on a scratch home, quiet, with the scripted agent standing in for
 * Claude and Codex, so nothing signs in and nothing is billed.
 *
 *   1. A lead hands out four checks; two of them start sub-agents of their own, and one of those
 *      starts two more: eleven working, three levels deep. The lead's Agents tab nests each under the
 *      one that started it, says how far down the deeper ones are, and warns that the tree is large,
 *      with Stop all on the warning. Stop all is not pressed: what it sends is held by the unit tests.
 *   2. Settings ▸ General ▸ Sub-agents has the switch, on, and it writes the setting the server reads.
 *
 * Captures of the Agents tab and of the Settings row, in One light and Atomize dark, go to LIVE_OUT_DIR.
 */
import { spawn } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { daemonToken, tokenProtocols } from "./lib/daemon-token.mjs";
import { desktopRoot, freePort, launchLiveApp, sleep, until } from "./lib/live-app.mjs";
import { MOD_KEY } from "./lib/mod-key.mjs";
import { setupLiveSpace } from "./lib/onboarding.mjs";
import { openSideTool } from "./lib/side-tools.mjs";

const js = (v) => JSON.stringify(v);
const OUT = process.env.LIVE_OUT_DIR ?? fs.mkdtempSync(path.join(os.tmpdir(), "realm-subagents-nest-"));
fs.mkdirSync(OUT, { recursive: true });
const TITLE = "Release checks";

/** Atomize, which the owner imported: not one of the vendored palettes, so it is written into the home's themes. */
const ATOMIZE = {
  id: "atomize-color-theme", label: "Atomize", mode: "dark",
  seed: { bg: "#282c34", ink: "#abb2bf", accent: "#6494ed", green: "#43d08a", orange: "#e0c285", red: "#ff6347",
    syntax: { comment: "#5c6370", keyword: "#c678dd", string: "#98c379", number: "#d19a66", title: "#61afef", type: "#e5c07b", attr: "#e06c75" } },
  source: { file: "Atomize-color-theme.json", derived: [] },
};

const check = (name, pass, observed) => {
  if (!pass) process.exitCode = 1;
  console.log(`${pass ? "PASS" : "FAIL"} ${name}${observed !== undefined ? ` ${js(observed)}` : ""}`);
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

// Over http, so the paint worklet draws the squircles the captures show.
const httpPort = await freePort();
const web = spawn("python3", ["-m", "http.server", String(httpPort), "--bind", "127.0.0.1"], { cwd: path.join(desktopRoot, "out/renderer"), stdio: "ignore" });
process.on("exit", () => web.kill());
const rendererUrl = `http://127.0.0.1:${httpPort}/index.html`;
await until(() => fetch(rendererUrl).then((r) => r.ok).catch(() => false), 10_000, "the renderer over http");

const app = await launchLiveApp({ name: "subagents-nest", rendererUrl, timeoutMs: 60_000,
  env: { REALM_FAKE_STANDS_IN: "claude,codex", REALM_LIVE_SCRATCH: "1" },
  args: ["--disable-backgrounding-occluded-windows", "--disable-renderer-backgrounding", "--disable-background-timer-throttling"] });
const page = app.page;
const ev = (expr) => page.eval(expr);
let api = null;

/** Each face in the theme the owner reads it in: One light, and Atomize dark. */
async function face(mode) {
  await api.call("settings.set", { key: "ui.theme", value: mode });
  await until(() => ev(`document.documentElement.dataset.mode === ${js(mode)}`), 10_000, mode);
  await sleep(600);
  // The window's ground is the Mac's material, which a DOM capture does not hold: the theme's page stands in.
  const page_ = await ev(`getComputedStyle(document.documentElement).getPropertyValue("--page").trim()`);
  // The page as OKLCH lightness: Atomize's #282c34 is 0.29, One's paper is above 0.9.
  const lightness = Number(/oklch\(([\d.]+)/.exec(page_)?.[1]);
  check(`the ${mode} face is ${mode === "dark" ? "Atomize" : "One"}'s page`, mode === "dark" ? Math.abs(lightness - 0.293) < 0.01 : lightness > 0.9, page_);
  await ev(`(() => { const r = document.documentElement; r.style.background = getComputedStyle(r).getPropertyValue("--page").trim(); return true; })()`);
}

/** A PNG of the box `selector` draws, with a margin. */
async function capture(file, selector, margin = 0) {
  const b = await ev(`(() => { const r = document.querySelector(${js(selector)}).getBoundingClientRect(); return { x: r.x, y: r.y, width: r.width, height: r.height }; })()`);
  const clip = { x: Math.max(0, Math.floor(b.x) - margin), y: Math.max(0, Math.floor(b.y) - margin), width: Math.ceil(b.width) + 2 * margin, height: Math.ceil(b.height) + 2 * margin };
  const out = await app.screenshot(path.join(OUT, file), clip);
  console.log(`SCREENSHOT ${out}`);
}

try {
  await page.send("Emulation.setDeviceMetricsOverride", { width: 1560, height: 980, deviceScaleFactor: 2, mobile: false });
  await page.send("Emulation.setFocusEmulationEnabled", { enabled: true });
  await setupLiveSpace(page, "Realm");
  // The first-run sidebar stays until the window is drawn again.
  await ev("location.reload()").catch(() => {});
  await until(() => ev(`!!document.querySelector(".sb-list") && !document.querySelector(".onboarding")`).catch(() => false), 20_000, "the ordinary sidebar");
  await page.send("Emulation.setFocusEmulationEnabled", { enabled: true });
  await ev(`(() => { const r = document.documentElement; const hold = () => r.removeAttribute('data-window-inactive'); hold();
    new MutationObserver(hold).observe(r, { attributes: true, attributeFilter: ['data-window-inactive'] });
    const banner = () => document.getElementById('live-scratch-banner')?.remove(); banner(); new MutationObserver(banner).observe(document.body, { childList: true }); return true; })()`);

  api = rpc(app.ports.server, await daemonToken(app.home));
  await api.ready;
  fs.mkdirSync(path.join(app.home, "themes"), { recursive: true });
  fs.writeFileSync(path.join(app.home, "themes", `${ATOMIZE.id}.json`), JSON.stringify(ATOMIZE, null, 2));
  for (const [key, value] of [["ui.themeName.light", "one"], ["ui.themeName.dark", ATOMIZE.id]]) await api.call("settings.set", { key, value });
  check("the themes are One by day and Atomize by night, read back",
    (await api.call("settings.get", { key: "ui.themeName.light" })).value === "one" && (await api.call("settings.get", { key: "ui.themeName.dark" })).value === ATOMIZE.id);
  // The window reads the imported theme from the home once, as it loads.
  await page.send("Page.reload");
  await until(() => ev(`!!document.querySelector(".sb-list") && !document.querySelector(".onboarding")`).catch(() => false), 30_000, "the window after the theme's reload");
  await page.send("Emulation.setFocusEmulationEnabled", { enabled: true });
  await page.send("Emulation.setDeviceMetricsOverride", { width: 1560, height: 980, deviceScaleFactor: 2, mobile: false });
  // Every one of the eleven at work at once, so the middle ones start their own rather than wait.
  await api.call("resources.setPolicy", { key: "agents.atOnce", value: 16 });
  const [space] = await api.call("spaces.list", {});
  await api.call("agents.probe", { force: false });
  const { session } = await api.call("sessions.create", { spaceId: space.id, agentKind: "claude", model: "claude-opus-5-5", title: TITLE, permissionMode: "default" });
  const lead = session.id;
  await until(() => ev(`(() => { const r = [...document.querySelectorAll('.item-list .item-row')].find((b) => b.textContent.includes(${js(TITLE)})); if (!r) return false; r.click(); return true; })()`), 20_000, "the lead's row");
  await until(() => ev(`[...document.querySelectorAll('.panel-bar')].some((b) => b.textContent.includes(${js(TITLE)}))`), 15_000, "the lead's pane");

  // ── 1. The tree ─────────────────────────────────────────────────────────────────────────────
  await api.call("sessions.send", { id: lead, text: "Run the release checks as a tree.", attachments: [], mentions: [] });
  const count = (cs) => cs.reduce((n, c) => n + 1 + count(c.children ?? []), 0);
  const tree = await until(async () => {
    const { children } = await api.call("delegation.children", { sessionId: lead, limit: null });
    return count(children) >= 11 ? children : null;
  }, 60_000, "eleven sub-agents in the tree");
  const titles = (cs, depth = 1) => cs.flatMap((c) => [[c.session.title, depth], ...titles(c.children ?? [], depth + 1)]);
  const listed = titles(tree);
  check("delegation.children nests each sub-agent under the one that started it, three levels down",
    listed.some(([t, d]) => t === "Bundle the styles" && d === 3) && listed.some(([t, d]) => t === "Run the server suite" && d === 2) && listed.length === 11, listed);
  const strain = await until(async () => {
    const { strain: s } = await api.call("delegation.running", { sessionId: lead });
    return s?.treeRunning >= 11 ? s : null;
  }, 30_000, "the tree's strain");
  check("delegation.running says the tree's strain, more than ten running", strain.treeRunning >= 11 && !!strain.words, strain);

  await openSideTool({ send: (m, p) => page.send(m, p) }, null, "Agents");
  await until(() => ev(`document.querySelectorAll('#side-panel .subagent-card[data-nested]').length >= 7`), 20_000, "the nested cards");
  await until(() => ev(`!!document.querySelector('#side-panel .subagents-strain')`), 20_000, "the warning line");
  const tab = await ev(`(() => {
    const card = (title) => [...document.querySelectorAll('#side-panel .subagent-card')].find((li) => li.querySelector(':scope > .subagent-summary .subagent-task')?.textContent === title);
    const parentOf = (title) => card(title)?.parentElement?.closest('.subagent-card')?.querySelector(':scope > .subagent-summary .subagent-task')?.textContent ?? null;
    const line = document.querySelector('#side-panel .subagents-strain');
    return {
      styles: { parent: parentOf("Bundle the styles"), model: card("Bundle the styles")?.querySelector('.subagent-model')?.textContent },
      renderer: { parent: parentOf("Build the renderer"), model: card("Build the renderer")?.querySelector('.subagent-model')?.textContent },
      desktop: { parent: parentOf("Check the desktop build"), model: card("Check the desktop build")?.querySelector('.subagent-model')?.textContent },
      warning: line.textContent, stop: [...line.querySelectorAll('button')].map((b) => b.textContent),
      headStop: [...document.querySelectorAll('#side-panel .subagents-head-actions button')].map((b) => b.textContent),
    };
  })()`);
  check("a grandchild's own sub-agent sits under it, and says it is three levels down",
    tab.styles.parent === "Build the renderer" && /3 levels down$/.test(tab.styles.model ?? ""), tab.styles);
  check("a grandchild sits under its parent, two levels down", tab.renderer.parent === "Check the desktop build" && /2 levels down$/.test(tab.renderer.model ?? ""), tab.renderer);
  check("the lead's own sub-agent sits at the top and says nothing of levels", tab.desktop.parent === null && !/levels down/.test(tab.desktop.model ?? ""), tab.desktop);
  const head = await ev(`document.querySelector('#side-panel .subagents-head h2').textContent`);
  check("the head counts the same tree as the warning", new RegExp(`(^|\\D)${strain.treeRunning} running`).test(head) && tab.warning.includes(`${strain.treeRunning} sub-agents`), { head, strain: strain.treeRunning });
  const doing = await ev(`[...document.querySelectorAll('#side-panel .subagent-card')].map((li) => li.querySelector(':scope > .subagent-summary')?.textContent ?? "")`);
  check("no card shows a raw agent tool id", !doing.some((t) => /agent_(wait|start|run|status|send|stop)|mcp__/.test(t)), doing.filter((t) => /agent_|mcp__/.test(t)));
  check("the warning line says the strain, with Stop all on it and none in the head", /sub-agents are running in this tree|Memory is/.test(tab.warning) && js(tab.stop) === js(["Stop all"]) && tab.headStop.length === 0, tab);

  for (const mode of ["light", "dark"]) {
    await face(mode);
    await ev(`document.querySelector('#side-panel .subagents-scroll')?.scrollTo(0, 0)`);
    await capture(`agents-tab-${mode}.png`, "#side-panel");
  }

  // ── 2. The setting ──────────────────────────────────────────────────────────────────────────
  await ev(`(async () => {
    window.dispatchEvent(new KeyboardEvent("keydown", { key: "k", ${MOD_KEY}: true, bubbles: true }));
    for (let i = 0; i < 40 && !document.querySelector(".palette input"); i++) await new Promise((r) => setTimeout(r, 25));
    const input = document.querySelector(".palette input");
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value").set.call(input, "settings");
    input.dispatchEvent(new Event("input", { bubbles: true }));
    for (let i = 0; i < 40; i++) {
      const hit = [...document.querySelectorAll(".palette-list [role=option], .palette-list button")].find((b) => /open settings/i.test(b.textContent));
      if (hit) { hit.click(); break; }
      await new Promise((r) => setTimeout(r, 25));
    }
    return true;
  })()`);
  await until(() => ev(`!!document.querySelector(".settings-page-pane")`), 10_000, "settings");
  await ev(`(() => { const t = [...document.querySelectorAll(".settings-tab")].find((l) => l.textContent.trim() === "General"); (t?.querySelector("input") ?? t)?.click(); return true; })()`);
  const sw = `document.querySelector('[data-setting="subagents-nest"] input[role=switch]')`;
  await until(() => ev(`!!${sw}`), 10_000, "the switch");
  await sleep(400);
  check("the switch is on in a home that never chose", await ev(`${sw}.checked`) === true);
  await ev(`${sw}.click()`);
  await until(async () => (await api.call("settings.get", { key: "agents.subagentsNest" })).value === false, 5_000, "the setting off");
  check("switching it off writes the setting the server reads", true, await ev(`document.querySelector('[data-setting="subagents-nest"] .settings-row-detail').textContent`));
  await ev(`${sw}.click()`);
  await until(async () => (await api.call("settings.get", { key: "agents.subagentsNest" })).value === true, 5_000, "the setting on");
  await ev(`(() => { const r = document.querySelector('[data-setting="subagents-nest"]').closest('.settings-list'); r.scrollIntoView({ block: "center" });
    r.previousElementSibling.dataset.liveCapture = ""; r.dataset.liveCapture = ""; r.nextElementSibling.dataset.liveCaptureEnd = ""; return true; })()`);
  check("one Sub-agents section holds both rows", await ev(`[...document.querySelectorAll('.settings-head')].filter((h) => h.textContent.trim() === 'Sub-agents').length === 1
    && !!document.querySelector('[data-setting="leads-answer"]') && document.querySelector('[data-setting="leads-answer"]').closest('.settings-list') === document.querySelector('.settings-list[data-live-capture-end]')`));
  await ev(`(() => { const head = document.querySelector('.settings-head[data-live-capture]'), list = document.querySelector('.settings-list[data-live-capture-end]');
    const box = document.createElement('div'); box.id = 'live-capture-box'; const a = head.getBoundingClientRect(), b = list.getBoundingClientRect();
    Object.assign(box.style, { position: 'fixed', left: (b.left - 16) + 'px', top: (a.top - 16) + 'px', width: (b.width + 32) + 'px', height: (b.bottom - a.top + 32) + 'px', pointerEvents: 'none' });
    document.body.append(box); return true; })()`);
  for (const mode of ["light", "dark"]) {
    await face(mode);
    await capture(`settings-subagents-${mode}.png`, "#live-capture-box");
  }
  console.log(`     captures: ${OUT}`);
} finally {
  api?.close();
  await app.stop();
  web.kill();
}
process.exit(process.exitCode ?? 0);
