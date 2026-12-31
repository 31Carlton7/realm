/**
 * Sub-agents waiting for the Mac, in the real app: Settings' "Working at once" is set to 2 and a lead
 * starts five, so three wait in line. (run with: pnpm build && LIVE_OUT_DIR=<dir> node
 * apps/desktop/scripts/waiting-line-live.mjs)
 *
 *   1. The tray over the prompter: two working, three "Waiting for the Mac" with their places, no spinner
 *      and no clock on those three.
 *   2. A waiting one in the Agents tab's viewer: its brief, its place, Stop, and no log.
 *   3. The Agents tab's list, the transcript's lines and the sidebar's rows beside it.
 *   4. One working is stopped: the first in line starts and the other two move up, with nobody asking.
 *   5. Settings ▸ RAM's row, on a number and on Automatic.
 *
 * Captures each in dark and light (<out>/shots). A failed row exits 1. Boots the built app quietly on a
 * scratch HOME with the scripted agent; no turn is billed.
 */
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { launchLiveApp, sleep, until } from "./lib/live-app.mjs";
import { daemonToken, tokenProtocols } from "./lib/daemon-token.mjs";
import { setupLiveSpace } from "./lib/onboarding.mjs";
import { MOD_KEY } from "./lib/mod-key.mjs";

const OUT = process.env.LIVE_OUT_DIR ?? path.join(os.tmpdir(), "realm-waiting-line-live");
fs.mkdirSync(path.join(OUT, "shots"), { recursive: true });
const check = (name, ok, seen) => {
  if (!ok) process.exitCode = 1;
  console.log(`${ok ? "PASS" : "FAIL"} ${name} ${JSON.stringify(seen)}`);
};

function rpc(port, token) {
  const ws = new WebSocket(`ws://127.0.0.1:${port}`, tokenProtocols(token));
  let id = 0;
  const pending = new Map();
  ws.addEventListener("message", (m) => { const msg = JSON.parse(m.data); if (msg.id !== undefined) pending.get(String(msg.id))?.(msg); });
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
const CHILDREN = ["Check the build", "Read the release notes", "Sort the test fixtures", "Tidy the changelog", "Draft the summary"];
const goalOf = (title) => `${title}.\n\nWL child: read what is there first, change only what the title names, and say what you checked.`;
const scratch = fs.mkdtempSync(path.join(os.tmpdir(), "realm-waiting-line-"));
const fakeHome = path.join(scratch, "home");
fs.mkdirSync(fakeHome);
const script = path.join(scratch, "script.json");
fs.writeFileSync(script, JSON.stringify([
  { on: "WL child", emit: [{ kind: "tool", name: "Bash", input: { command: "pnpm test", description: "Running the tests" }, result: "done", holdMs: 900_000 }] },
  { on: "Get the release ready", emit: [
    ...CHILDREN.map((title) => ({ kind: "call", tool: "realm-agent__agent_start", input: { title, goal: goalOf(title) } })),
    { kind: "call", tool: "realm-agent__agent_wait", input: { deferred: true } },
    { kind: "text", text: "Five sub-agents are on it. I'll read their reports when they finish." },
  ] },
]));

const app = await launchLiveApp({
  name: "waiting-line", inspect: true, timeoutMs: 60_000,
  args: ["--disable-renderer-backgrounding", "--disable-background-timer-throttling", "--disable-backgrounding-occluded-windows"],
  env: { HOME: fakeHome, REALM_FAKE_SCRIPT: script, REALM_FAKE_STANDS_IN: "claude,codex" },
});
const { page, main } = app;
const ev = (expr) => page.eval(expr);
const js = (v) => JSON.stringify(v);

async function emulate() {
  await page.send("Emulation.setFocusEmulationEnabled", { enabled: true });
  await page.send("Emulation.setDeviceMetricsOverride", { width: W, height: H, deviceScaleFactor: 2, mobile: false });
  await ev(`(() => { const h = document.documentElement; const wake = () => { for (const a of ['data-window-inactive', 'data-quiet']) if (h.hasAttribute(a)) h.removeAttribute(a); };
    wake(); new MutationObserver(wake).observe(h, { attributes: true, attributeFilter: ['data-window-inactive', 'data-quiet'] }); return true; })()`);
}

/** The page in both faces, whole or cut to the box of `sel`. A person's name is never in one. */
let api = null;
async function shoot(tag, sel = null) {
  for (const mode of ["dark", "light"]) {
    await api.call("settings.set", { key: "ui.theme", value: mode });
    await until(() => ev(`document.documentElement.dataset.mode === ${js(mode)}`), 10_000, `${mode} mode`);
    await sleep(900);
    await ev(`(() => { for (const em of document.querySelectorAll('.hero-greeting em')) em.textContent = 'Ada'; return true; })()`);
    const clip = sel && await ev(`(() => { const r = [...document.querySelectorAll(${js(sel)})].find((e) => e.checkVisibility()).getBoundingClientRect();
      return { x: Math.max(0, r.x - 16), y: Math.max(0, r.y - 16), width: r.width + 32, height: r.height + 32 }; })()`);
    await app.screenshot(path.join(OUT, "shots", `${tag}-${mode}.png`), clip || undefined);
  }
}

const TRAY = `[...document.querySelectorAll('.prompter-stack')].find((e) => e.closest('.session-pane')?.checkVisibility())`;
const trayRows = () => ev(`[...${TRAY}.querySelectorAll('.stack-agent')].map((r) => ({ name: r.querySelector('.stack-agent-who').textContent, state: r.dataset.state,
  step: r.querySelector('.stack-agent-step').textContent, time: r.querySelector('.stack-agent-time').textContent.trim(), spinner: !!r.querySelector('.spinner') }))`);

try {
  await emulate();
  await main.eval(`require("electron").BrowserWindow.getAllWindows()[0].setSize(${W}, ${H})`);
  await setupLiveSpace(page, "Atlas");
  api = rpc(app.ports.server, await daemonToken(app.home));
  await api.ready;
  const [first] = await api.call("sessions.listAllFull", {});
  await api.call("sessions.setAgent", { id: first.id, agentKind: "fake" }).catch(() => {});
  await api.call("sessions.send", { id: first.id, text: "hello", attachments: [], mentions: [] }).catch(() => {});
  await sleep(1000);
  await page.send("Page.reload", {});
  await until(() => ev(`!!document.querySelector(".app-rail, textarea")`), 30_000, "the window after a reload");
  await sleep(1000);
  await emulate();
  await ev(`(() => { document.querySelector('.whats-new button[aria-label^="Close"], .whats-new .btn')?.click(); return true; })()`);
  const [space] = await api.call("spaces.list", {});
  await api.call("resources.setPolicy", { key: "agents.atOnce", value: 2 });

  const { session } = await api.call("sessions.create", { spaceId: space.id, agentKind: "fake", title: "Release prep", permissionMode: "bypassPermissions" });
  await api.call("sessions.send", { id: session.id, text: "Get the release ready", attachments: [], mentions: [] });
  await until(async () => (await api.call("sessions.get", { id: session.id })).status === "idle", 40_000, "the lead settles");
  await until(() => ev(`(() => { const b = [...document.querySelectorAll('.item-list .item-row')].find((x) => x.textContent.includes('Release prep')); b?.click(); return !!b; })()`), 20_000, "the lead's row");
  await until(() => ev(`(() => { const t = ${TRAY}; if (!t) return false; if (!t.hasAttribute('data-open')) t.parentElement.querySelector('.prompter-stack-pill')?.click(); return t.querySelectorAll('.stack-agent[data-state="held"]').length === 3; })()`), 30_000, "three waiting in the tray");

  const { running } = await api.call("delegation.running", { sessionId: session.id });
  check("five accepted, two running", running.length === 5 && running.filter((r) => r.place === undefined).length === 2, running.map((r) => r.place ?? "running"));
  const rows = await trayRows();
  const held = rows.filter((r) => r.state === "held");
  check("the tray says who waits, after the ones at work", rows.map((r) => r.state).join() === "working,working,held,held,held"
    && held.map((r) => r.step).join("|") === "Waiting for the Mac · next in line|Waiting for the Mac · 2nd in line|Waiting for the Mac · 3rd in line", rows);
  check("no spinner and no clock on a waiting row", held.every((r) => !r.spinner && r.time === ""), held.map((r) => [r.spinner, r.time]));
  await shoot("1-tray", ".prompter-stack");
  await shoot("1-window");

  await ev(`(() => { [...${TRAY}.querySelectorAll('.stack-agent[data-state="held"]')][0].querySelector('.stack-agent-open').click(); return true; })()`);
  await until(() => ev(`!!document.querySelector('.subagent-view')`), 15_000, "the viewer");
  await sleep(800);
  const view = await ev(`(() => { const v = document.querySelector('.subagent-view'); return { pill: v.querySelector('.subagent-status-pill').textContent, body: v.querySelector('.subagent-view-body').textContent,
    stop: !!v.querySelector('[aria-label^="Stop "]'), spinner: !!v.querySelector('.spinner') }; })()`);
  check("the viewer shows its brief and place, with Stop and no loader", view.pill === "Waiting for the Mac · next in line" && view.body.includes("say what you checked")
    && view.body.includes("It starts by itself when its turn comes.") && view.stop && !view.spinner, view);
  await shoot("2-viewer");

  await ev(`(() => { document.querySelector('.subagent-view [aria-label="Back to sub-agents"]').click(); return true; })()`);
  await until(() => ev(`document.querySelectorAll('.subagent-card').length === 5`), 15_000, "five cards");
  const list = () => ev(`({ head: document.querySelector('.subagents-count').textContent, pills: [...document.querySelectorAll('.subagent-card')].map((c) => [c.querySelector('.subagent-task').textContent, c.querySelector('.subagent-status-pill').textContent]) })`);
  const before = await list();
  check("the list counts and orders them", before.head === "2 running · 3 waiting for the Mac" && before.pills.slice(2).every(([, p], i) => p === `Waiting for the Mac · ${["next", "2nd", "3rd"][i]} in line`), before);
  await shoot("3-list");

  const next = before.pills[2][0];
  await api.call("sessions.interrupt", { id: running.find((r) => r.place === undefined).sessionId });
  await until(async () => (await list()).head === "2 running · 2 waiting for the Mac · 1 stopped", 20_000, "the line moves up");
  const after = await list();
  check("the first in line starts and the others move up", after.pills.slice(0, 2).some(([name, p]) => name === next && p.startsWith("Running"))
    && after.pills[2][1] === "Waiting for the Mac · next in line" && after.pills[3][1] === "Waiting for the Mac · 2nd in line", after);
  await shoot("4-moved");

  await ev(`(async () => {
    const until = async (f) => { for (let i = 0; i < 100; i++) { const v = f(); if (v) return v; await new Promise((r) => setTimeout(r, 50)); } throw new Error("settings did not open"); };
    window.dispatchEvent(new KeyboardEvent("keydown", { key: "k", ${MOD_KEY}: true, bubbles: true }));
    const input = await until(() => document.querySelector(".palette input"));
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value").set.call(input, "settings");
    input.dispatchEvent(new Event("input", { bubbles: true }));
    (await until(() => [...document.querySelectorAll(".palette-list [role=option], .palette-list button")].find((b) => /open settings/i.test(b.textContent)))).click();
    (await until(() => document.querySelector('.settings-rail input[value="ram"]'))).click();
    (await until(() => document.querySelector('[data-setting="ram-agents"]'))).scrollIntoView({ block: "center" });
    return true;
  })()`);
  const setting = () => ev(`(() => { const r = document.querySelector('[data-setting="ram-agents"]'); return { words: r.querySelector('.settings-row-main').textContent, value: r.querySelector('select').value }; })()`);
  check("Settings shows the number picked", (await setting()).value === "2", await setting());
  await ev(`(() => { const s = document.querySelector('[data-setting="ram-agents"] select'); s.value = "0"; s.dispatchEvent(new Event("change", { bubbles: true })); return true; })()`);
  await until(async () => /\d+ right now/.test((await setting()).words), 10_000, "Automatic");
  check("and what Automatic comes to here", true, { ...await setting(), memoryGB: Math.round(os.totalmem() / 1024 ** 3), cpus: os.cpus().length });
  await shoot("5-settings");
  api.close();
} catch (err) {
  console.log("FAILED", String(err?.stack ?? err));
  await app.screenshot(path.join(OUT, "failure.png")).catch(() => {});
  process.exitCode = 2;
} finally {
  await app.stop();
  fs.rmSync(scratch, { recursive: true, force: true });
}
