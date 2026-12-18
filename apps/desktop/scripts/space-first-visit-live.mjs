/**
 * Live check and captures for going to a space the window has never been in (#513, and the report
 * that a click on a new space opened its Space settings, whose Back went to another space): the space
 * opens on its own view — its sidebar list beside an empty pane — not on its newest session and not on
 * its settings, and Back from its settings stays in it.
 *
 *   pnpm build && node apps/desktop/scripts/space-first-visit-live.mjs
 *
 * Boots the built app quietly on a scratch home with the scripted agent and names the first space
 * Atlas. Over RPC, per mode, it makes one space holding two stub sessions and one with only a folder
 * as its first project and nothing else, as an agent's `space_create` leaves it. Then, in light and
 * dark, from Atlas's session, it clicks each space's rail tile and checks:
 *
 *   1. The clicked space is current, with no page up and none of its sessions opened into a pane.
 *   2. For the empty one, its title opens its settings, and Back there leaves it current.
 *
 * Captures of the window go beside results.json in LIVE_OUT_DIR / LIVE_OUT.
 */
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { launchLiveApp, sleep, until } from "./lib/live-app.mjs";
import { daemonToken, tokenProtocols } from "./lib/daemon-token.mjs";
import { setupLiveSpace } from "./lib/onboarding.mjs";

const OUT = process.env.LIVE_OUT_DIR ?? process.env.LIVE_OUT ?? path.join(os.tmpdir(), "realm-space-first-visit-live");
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

const W = 1440, H = 900;
const app = await launchLiveApp({
  name: "space-first-visit", inspect: true, timeoutMs: 60_000,
  args: ["--disable-renderer-backgrounding", "--disable-background-timer-throttling", "--disable-backgrounding-occluded-windows"],
});
const { page, main } = app;
const ev = (expr) => page.eval(expr);

const STORE = `(() => { const el = document.querySelector('.app'); const k = Object.keys(el).find((x) => x.startsWith('__reactFiber$'));
  for (let f = el[k]; f; f = f.return) { const v = f.memoizedProps?.value; if (v && typeof v.getState === 'function') return v; } return null; })()`;

/** Stills are posted: any address reads as the stub's, and a Mac's owner comes off its name. */
const stub = () => ev(`(() => { const w = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
  for (let n; (n = w.nextNode());) n.nodeValue = n.nodeValue.replace(/[\\w.+-]+@[\\w-]+(?:\\.[\\w-]+)+/g, "ada@example.com").replace(/^[^\\n]*?[\\u2019']s (.*?Mac(?:Book)?(?: Pro| Air)?)/, "MacBook Pro")
    .replace(/\\/Users\\/[^/\\s]+/g, "/Users/ada").replace(/\\/home\\/[^/\\s]+/g, "/Users/ada").replace(/\\/(?:private\\/)?var\\/folders\\/\\S+/g, "/Users/ada/Projects");
  return true; })()`);

/** The window's material is not in the DOM, so the root is painted a plain ground for the capture. */
async function shot(file) {
  await ev(`(() => { const r = document.documentElement; r.style.background = r.dataset.mode === "light" ? "#e9e9ec" : "#17181b"; return true; })()`);
  await stub();
  await app.screenshot(path.join(OUT, file));
  await ev(`(() => { document.documentElement.style.background = ""; return true; })()`);
  console.log(`SHOT ${file}`);
}

/** A click on the element the expression finds, as the person's would land. */
const click = async (find, what) => {
  const ok = await ev(`(() => { const el = ${find}; if (!el) return false; el.click(); return true; })()`);
  if (!ok) throw new Error(`nothing to click: ${what} ${await ev(`JSON.stringify({ rail: [...document.querySelectorAll(".rail-space")].map((b) => b.getAttribute("aria-label")), spaces: ${STORE}.getState().spaces.map((x) => [x.name, x.profileId]), profile: ${STORE}.getState().activeProfileId })`)}`);
  await sleep(900);
};
const railTile = (name) => `[...document.querySelectorAll(".rail-space")].find((b) => (b.getAttribute("aria-label") ?? "").startsWith(${JSON.stringify(name)}))`;
const backButton = `[...document.querySelectorAll("#app-sidebar button")].find((b) => b.getAttribute("aria-label") === "Back" || b.textContent.trim() === "Back")`;

/** What the window shows: the current space, the page up, the panes' items, and whose name heads the sidebar. */
const seen = () => ev(`(() => { const s = ${STORE}.getState();
  const shown = []; const walk = (n) => { if (!n) return; if (n.type === "leaf") { if (n.itemId) shown.push(n.itemId); (n.tabs ?? []).forEach((t) => shown.push(t)); } (n.children ?? []).forEach(walk); };
  walk(s.layout);
  const vis = (sel) => [...document.querySelectorAll(sel)].some((e) => e.checkVisibility() && e.getBoundingClientRect().width > 0);
  return { activeSpaceId: s.activeSpaceId, pageOverlay: s.pageOverlay, shown,
    sidebarHead: document.querySelector("#app-sidebar .sb-space-head")?.getAttribute("aria-label") ?? null,
    spacePageVisible: vis(".space-page-pane"), emptyPaneVisible: vis(".view-main .panel .empty-state, .pane-placeholder") }; })()`);

try {
  await page.send("Emulation.setFocusEmulationEnabled", { enabled: true });
  await main.eval(`require("electron").BrowserWindow.getAllWindows()[0].setSize(${W}, ${H})`);
  await setupLiveSpace(page, "Atlas");
  // Past the first-run Ready screen, which draws its own column, as sending its first message would.
  await ev(`(() => { ${STORE}.setState({ onboardingSessionId: null }); return true; })()`);
  await until(() => ev(`!!document.querySelector(".rail-spaces")`), 10_000, "the rail");
  await page.send("Emulation.setDeviceMetricsOverride", { width: W, height: H, deviceScaleFactor: 1, mobile: false });
  await page.send("Emulation.setEmulatedMedia", { features: [{ name: "prefers-reduced-transparency", value: "no-preference" }] });

  const api = rpc(app.ports.server, await daemonToken(app.home));
  await api.ready;
  const atlasId = await ev(`${STORE}.getState().activeSpaceId`);
  const atlasItem = await ev(`(() => { const s = ${STORE}.getState(); return s.items.find((i) => i.spaceId === s.activeSpaceId && i.kind === "session")?.id ?? null; })()`);
  const profileId = await ev(`${STORE}.getState().activeProfileId`);
  const made = {};
  const plan = { light: { busy: "Release", empty: "Browserbase" }, dark: { busy: "Homework", empty: "Infragrid" } };
  for (const { busy, empty } of Object.values(plan)) {
    const sp = await api.call("spaces.create", { profileId, name: busy });
    made[busy] = { id: sp.id, items: [] };
    for (const title of ["Release captain", "Cut the build"]) {
      const { itemId } = await api.call("sessions.create", { spaceId: sp.id, agentKind: "fake", title });
      made[busy].items.push(itemId);
    }
    // As `space_create` leaves a space: a folder as its first project, and nothing else.
    const bare = await api.call("spaces.create", { profileId, name: empty });
    const folder = fs.mkdtempSync(path.join(os.tmpdir(), `${empty.toLowerCase()}-`));
    await api.call("projects.create", { spaceId: bare.id, name: empty.toLowerCase(), rootPath: folder });
    made[empty] = { id: bare.id, items: [] };
  }
  await until(() => ev(`${STORE}.getState().spaces.length >= 5`), 15_000, "the new spaces");

  for (const [mode, { busy, empty }] of Object.entries(plan)) {
    await api.call("settings.set", { key: "ui.theme", value: mode });
    await until(() => ev(`document.documentElement.dataset.mode === ${JSON.stringify(mode)}`), 10_000, `${mode} mode`);
    // Back in Atlas, on its session: the pane a click elsewhere used to leave in focus.
    await ev(`(async () => { const s = ${STORE}.getState(); s.closePageOverlay?.(); await s.selectSpace(${JSON.stringify(atlasId)});
      ${atlasItem ? `await ${STORE}.getState().openItem(${JSON.stringify(atlasItem)});` : ""} return true; })()`);
    await sleep(500);

    // The empty space, by its rail tile.
    const eid = made[empty].id;
    await click(railTile(empty), `${empty}'s rail tile`);
    let s = await seen();
    row(`${mode}: a click on ${empty} (no sessions) makes it current`, s.activeSpaceId === eid && s.sidebarHead === empty, s);
    row(`${mode}: ${empty} opens on its own view, not its settings`, s.pageOverlay === null && !s.spacePageVisible && s.emptyPaneVisible, s);
    await shot(`${mode}-1-empty-space-clicked.png`);

    // Its settings, from its title, and Back.
    await click(`document.querySelector("#app-sidebar .sb-space-open")`, `${empty}'s title`);
    s = await seen();
    row(`${mode}: ${empty}'s title opens its settings`, s.pageOverlay?.kind === "space-page" && s.pageOverlay?.refId === eid && s.spacePageVisible, s);
    await shot(`${mode}-2-empty-space-settings.png`);
    await click(backButton, "Back");
    s = await seen();
    row(`${mode}: Back from ${empty}'s settings stays in ${empty}`, s.pageOverlay === null && s.activeSpaceId === eid && s.sidebarHead === empty, s);
    await shot(`${mode}-3-back-from-settings.png`);

    // A space with sessions it was never shown in: still not its newest session (#513), and not its settings.
    const bid = made[busy].id;
    await click(railTile(busy), `${busy}'s rail tile`);
    s = await seen();
    row(`${mode}: a click on ${busy} makes it current on its own view`, s.activeSpaceId === bid && s.pageOverlay === null && s.sidebarHead === busy, s);
    row(`${mode}: none of ${busy}'s sessions was opened into a pane`, !made[busy].items.some((i) => s.shown.includes(i)), s);
    await shot(`${mode}-4-space-with-sessions-clicked.png`);
  }
  api.close();
} catch (err) {
  row("the check ran to the end", false, String(err?.stack ?? err));
  await app.screenshot(path.join(OUT, "failure.png")).catch(() => {});
} finally {
  await app.stop();
}
