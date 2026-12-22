/**
 * Live check and captures for the approval card that ran off its own edge (the owner, 12-21):
 * Antigravity asked to run a long command, and the card printed it twice — as its title and again on
 * the tool line, which ran straight out of the card's right edge.
 *
 *   pnpm build && LIVE_TAG=after LIVE_OUT_DIR=<dir> node apps/desktop/scripts/approval-card-overflow-live.mjs
 *
 * Boots the BUILT app quietly on a scratch home and HOME with the scripted agent (nothing is billed)
 * and has scripted sessions ask, the way an ACP agent asks — the request named by the call's title,
 * which is the command, and the call's kind `execute` — for his exact command, a one-word path of 300
 * characters and a 30-line script. A Claude Bash request and a Codex request (both on the scripted
 * agent standing in) show those cards unchanged. In Rosé Pine dark and One light, at the full width
 * and with the session pane about 420px wide, it captures each card in the transcript, the Needs you
 * row answered in place, the corner popup, and his command in Terminal view, and measures that
 * nothing drawn inside a card reaches past its edge.
 */
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { launchLiveApp, sleep, until } from "./lib/live-app.mjs";
import { daemonToken, tokenProtocols } from "./lib/daemon-token.mjs";
import { setupLiveSpace } from "./lib/onboarding.mjs";

const TAG = process.env.LIVE_TAG ?? "after";
const OUT = process.env.LIVE_OUT_DIR ?? process.env.LIVE_OUT ?? path.join(os.tmpdir(), "realm-approval-card-overflow-live");
fs.mkdirSync(OUT, { recursive: true });

const rows = [];
const row = (name, pass, observed) => {
  rows.push({ name, pass, observed });
  // The before build is expected to fail the containment rows; it reports them without failing.
  if (!pass && TAG !== "before") process.exitCode = 1;
  console.log(`${pass ? "PASS" : "FAIL"} ${name} ${JSON.stringify(observed)}`);
  fs.writeFileSync(path.join(OUT, `${TAG}-results.json`), JSON.stringify(rows, null, 2));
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

/* The owner's command, character for character. */
const HIS = `ls -la && find . -maxdepth 3 \\( -name "Cargo.toml" -o -name "*.rs" -o -name "Package.swift" -o -name "package.json" \\) -not -path "*/node_modules/*" -not -path "*/.git/*"`;
/* One word of 300 characters: a path made of stub segments, nothing real. */
const LONG = ("/" + Array.from({ length: 40 }, (_, i) => `stub-segment-${String(i).padStart(2, "0")}`).join("/")).slice(0, 300);
const SCRIPT30 = ["set -euo pipefail", ...Array.from({ length: 28 }, (_, i) => `echo "step ${i + 1}: building stub-module-${String(i + 1).padStart(2, "0")} into dist/stub-module-${String(i + 1).padStart(2, "0")}"`), "echo done"].join("\n");

/* As his screenshot shows Antigravity's: the row above the card reads "Run <command>", so the call's
   input carries the command, and the request is named by the call's title, which is the command. */
const acp = (command) => ({ kind: "tool", name: command, title: command, toolKind: "execute", input: { command }, needsPermission: true, asksInFullAccess: true, result: "ok" });
const SCRIPT = [
  { on: "ACO notes", emit: [{ kind: "text", text: "The release notes are drafted. Three sessions are waiting on a command each." }] },
  { on: "ACO his", emit: [acp(HIS)] },
  { on: "ACO path", emit: [acp(LONG)] },
  { on: "ACO script", emit: [acp(SCRIPT30)] },
  { on: "ACO prose", emit: [{ kind: "tool", name: "Run step 1", title: "Run step 1", toolKind: "execute", input: { command: "echo 1", description: "Print the first step" }, needsPermission: true, asksInFullAccess: true, result: "ok" }] },
  { on: "ACO bash", emit: [{ kind: "tool", name: "Bash", input: { command: "pnpm test --filter onboarding", description: "Run the onboarding tests" }, needsPermission: true, asksInFullAccess: true, result: "ok" }] },
  { on: "ACO codex", emit: [{ kind: "tool", name: "exec_command", title: "Run this command?", input: { command: "cargo build --release", cwd: "/Users/ada/atlas" }, needsPermission: true, asksInFullAccess: true, result: "ok" }] },
];

const fakeHome = fs.mkdtempSync(path.join(os.tmpdir(), "realm-approval-card-overflow-home-"));
const scriptFile = path.join(fakeHome, "fake-script.json");
fs.writeFileSync(scriptFile, JSON.stringify(SCRIPT));

const LOOK = { "ui.themeName.light": "one", "ui.themeName.dark": "rosepine", "ui.background": "rain-boulevard", "ui.groundAlpha": 55, "ui.paneAlpha": 0, "ui.backgroundOriginal": false, "ui.lowPower": false,
  "ui.fonts": { ui: "system", uiWeight: "medium", code: "bundled" }, "ui.sidebarWidth": 280, "ui.caret": { shape: "line", animation: "expand", glide: true, colour: "accent" } };

const H = 900;
const WIDE = 1440;
/* The window width at which the session pane is about 420px wide beside the 280px sidebar. */
const NARROW = 720;
const app = await launchLiveApp({
  name: "approval-card-overflow", inspect: true, timeoutMs: 60_000,
  args: ["--disable-renderer-backgrounding", "--disable-background-timer-throttling", "--disable-backgrounding-occluded-windows"],
  env: { HOME: fakeHome, REALM_FAKE_STANDS_IN: "claude,codex", REALM_FAKE_SCRIPT: scriptFile },
});
console.log("PORTS", JSON.stringify(app.ports));
const { page, main } = app;
const ev = (expr) => page.eval(expr);

const stub = () => ev(`(() => { const w = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
  for (let n; (n = w.nextNode());) n.nodeValue = n.nodeValue.replace(/[\\w.+-]+@[\\w-]+(?:\\.[\\w-]+)+/g, "ada@example.com").replace(/^[^\\n]*?[\\u2019']s (.*?Mac(?:Book)?(?: Pro| Air)?)/, "MacBook Pro")
    .replace(/\\/Users\\/[^/\\s]+/g, "/Users/ada").replace(/\\/home\\/[^/\\s]+/g, "/Users/ada");
  for (const em of document.querySelectorAll(".hero-greeting em")) em.textContent = "Ada";
  return true; })()`);

async function shot(file, clip) {
  await ev(`(() => { const r = document.documentElement; r.style.background = r.dataset.mode === "light" ? "#e9e9ec" : "#17181b"; return true; })()`);
  await stub();
  await sleep(250);
  await app.screenshot(path.join(OUT, file), clip);
  await ev(`(() => { document.documentElement.style.background = ""; return true; })()`);
  console.log(`SHOT ${file}`);
}

let width = WIDE;
async function emulate() {
  await page.send("Emulation.setFocusEmulationEnabled", { enabled: true });
  await page.send("Emulation.setDeviceMetricsOverride", { width, height: H, deviceScaleFactor: 1, mobile: false });
  await page.send("Emulation.setEmulatedMedia", { features: [{ name: "prefers-reduced-transparency", value: "no-preference" }] });
  await ev(`(() => { const root = document.documentElement; root.removeAttribute("data-window-inactive");
    new MutationObserver(() => root.hasAttribute("data-window-inactive") && root.removeAttribute("data-window-inactive")).observe(root, { attributes: true }); return true; })()`);
}
async function reload() {
  await page.send("Page.reload", {});
  await sleep(1500);
  await until(() => ev(`!!document.querySelector(".app")`), 30_000, "the app after a reload");
  await emulate();
  await sleep(1500);
}

/** What leaves `sel`'s box: every descendant whose right edge is past the box's, by how far. Also the
 *  card's own width, and how often `text` is printed in it. */
const overflow = (sel, text) => ev(`(() => { const card = [...document.querySelectorAll(${JSON.stringify(sel)})].find((e) => e.checkVisibility());
  if (!card) return null; const box = card.getBoundingClientRect();
  const out = [...card.querySelectorAll("*")].filter((e) => e.checkVisibility()).map((e) => ({ cls: e.className?.baseVal ?? e.className, past: Math.round(e.getBoundingClientRect().right - box.right) }))
    .filter((e) => e.past > 1).sort((a, b) => b.past - a.past).slice(0, 3);
  const t = ${JSON.stringify(text ?? "")};
  const prints = t ? [...card.querySelectorAll("*")].filter((e) => e.children.length === 0 && e.checkVisibility() && e.textContent.includes(t.slice(0, 60))).length : null;
  return { width: Math.round(box.width), out, prints, head: card.querySelector(".permission-head")?.textContent ?? null }; })()`);

async function openSession(title) {
  const ok = await ev(`(() => { const row = [...document.querySelectorAll(".item-row")].find((b) => b.querySelector(".item-title")?.textContent === ${JSON.stringify(title)}); row?.click(); return !!row; })()`);
  if (!ok) throw new Error(`no sidebar row for ${title}`);
  await sleep(1200);
}

try {
  await main.eval(`require("electron").BrowserWindow.getAllWindows()[0].setSize(${WIDE}, ${H})`);
  await page.send("Emulation.setFocusEmulationEnabled", { enabled: true });
  await setupLiveSpace(page, "Atlas");
  const api = rpc(app.ports.server, await daemonToken(app.home));
  await api.ready;
  await ev(`window.realm.motion.set("off")`).catch(() => {});
  for (const [key, value] of Object.entries(LOOK)) await api.call("settings.set", { key, value });
  await reload();

  const space = (await api.call("spaces.list", {}))[0];
  const sessions = {};
  async function start(key, title, agentKind, model, text, waits = true) {
    const { session } = await api.call("sessions.create", { spaceId: space.id, agentKind, ...(model ? { model } : {}), permissionMode: "default", title });
    await api.call("sessions.send", { id: session.id, text, attachments: [], mentions: [] });
    await until(async () => (await api.call("sessions.get", { id: session.id })).status === (waits ? "waiting_permission" : "idle"), 30_000, `${title} ${waits ? "waits" : "replies"}`);
    sessions[key] = { id: session.id, title };
  }
  await start("notes", "Draft the release notes", "fake", null, "ACO notes", false);
  await start("prose", "Run the first step", "fake", null, "ACO prose");
  await start("bash", "Run the onboarding tests", "claude", "claude-opus-5-5", "ACO bash");
  await start("codex", "Build the release binary", "codex", "gpt-6-luna", "ACO codex");
  await start("script", "Build every stub module", "fake", null, "ACO script");
  await start("path", "List a deep path", "fake", null, "ACO path");
  await start("his", "Find the project files", "fake", null, "ACO his");
  row("every session is waiting on its request", true, Object.keys(sessions));

  const CASES = [
    ["his", "acp-his-command", HIS], ["path", "acp-300-char-path", LONG], ["script", "acp-30-line-script", SCRIPT30.split("\n")[0]],
    ["prose", "acp-prose-title", "echo 1"], ["bash", "claude-bash", "pnpm test --filter onboarding"], ["codex", "codex", "cargo build --release"],
  ];
  for (const [mode, theme] of [["dark", "rosepine"], ["light", "one"]]) {
    await api.call("settings.set", { key: "ui.theme", value: mode });
    await until(() => ev(`document.documentElement.dataset.mode === ${JSON.stringify(mode)}`), 10_000, `${mode} mode`);
    await sleep(1000);
    for (const w of [WIDE, NARROW]) {
      width = w;
      await emulate();
      const size = w === WIDE ? "wide" : "narrow";
      for (const [key, name, text] of CASES) {
        await openSession(sessions[key].title);
        // The corner popup shows the other sessions' requests over the card's right edge; it has its own shot.
        await ev(`(() => { const s = document.querySelector("section.ap"); if (s) s.style.visibility = "hidden"; return true; })()`);
        await until(() => ev(`[...document.querySelectorAll(".permission-card")].some((e) => e.checkVisibility())`), 15_000, `${name} card`);
        await ev(`(() => { const c = [...document.querySelectorAll(".permission-card")].find((e) => e.checkVisibility()); c.scrollIntoView({ block: "end" }); return true; })()`);
        await sleep(400);
        const seen = await overflow(".permission-card", text);
        row(`${mode} ${size} ${name}: nothing leaves the card`, seen && seen.out.length === 0, seen);
        if (key === "prose") row(`${mode} ${size} ${name}: the agent's own title and description stay`, seen?.head === "Run step 1" && seen?.prints === 1 && await ev(`document.querySelector(".permission-card .cmd-meta")?.textContent.includes("Print the first step") ?? false`), seen);
        if (key === "his" || key === "codex") row(`${mode} ${size} ${name}: the title is "Run this command?"`, seen?.head?.endsWith("Run this command?"), seen);
        if (key === "his" || key === "path") row(`${mode} ${size} ${name}: the command is printed once`, seen?.prints === 1, seen);
        await shot(`${TAG}-${mode}-${theme}-${name}-${size}.png`);
      }
    }
    width = WIDE;
    await emulate();

    // Needs you: the notes in front, his request answered in place under its row, and the corner popup.
    await openSession(sessions.notes.title);
    await ev(`(() => { const s = document.querySelector("section.ap"); if (s) s.style.visibility = ""; return true; })()`);
    const unfolded = await ev(`(() => { const b = document.querySelector(${JSON.stringify(`button[aria-label="Answer ${sessions.his.title} here"]`)}); b?.click(); return !!b; })()`);
    await sleep(900);
    const need = await overflow(".sb-need-answer .permission-card", HIS);
    row(`${mode} Needs you: the card answered in place keeps the command inside`, unfolded && need && need.out.length === 0, { unfolded, need });
    const side = await ev(`(() => { const s = document.querySelector(".sb-need-answer")?.closest("aside, nav, .sidebar") ?? document.querySelector(".sb-need-answer"); const r = s?.getBoundingClientRect(); return r ? { x: 0, y: 0, width: Math.ceil(r.right) + 8, height: ${H} } : null; })()`);
    await shot(`${TAG}-${mode}-${theme}-needs-you.png`, side ?? undefined);
    await ev(`(() => { document.querySelector(${JSON.stringify(`button[aria-label="Answer ${sessions.his.title} here"]`)})?.click(); return true; })()`);
    await sleep(900);
    const popup = await ev(`(() => { const s = document.querySelector("section.ap"); if (!s) return null; const card = s.querySelector(".ap-front > .ap-card:not(.behind):not([data-leaving])"); const box = card.getBoundingClientRect();
      const out = [...card.querySelectorAll("*")].filter((e) => e.getBoundingClientRect().right - box.right > 1).map((e) => e.className);
      return { what: card.querySelector(".ap-what")?.textContent, well: card.querySelector(".ap-well")?.textContent, out, rect: { x: Math.floor(box.x) - 24, y: Math.floor(box.y) - 24, width: Math.ceil(box.width) + 48, height: Math.ceil(box.height) + 48 } }; })()`);
    row(`${mode} corner popup: the command once, in the well`, popup && popup.out.length === 0 && popup.what !== HIS, popup && { what: popup.what, well: popup.well, out: popup.out });
    await shot(`${TAG}-${mode}-${theme}-corner-popup.png`, popup?.rect);

    // Terminal view, his command as a terminal prints it.
    await api.call("settings.set", { key: "sessions.view", value: "terminal" });
    await reload();
    await openSession(sessions.his.title);
    await until(() => ev(`!!document.querySelector(".t-permission")`), 15_000, "terminal permission");
    const term = await overflow(".t-permission", HIS);
    row(`${mode} Terminal view: his command wraps inside the pane`, term && term.out.length === 0, term);
    await shot(`${TAG}-${mode}-${theme}-terminal-view.png`);
    width = NARROW;
    await emulate();
    await sleep(500);
    const termNarrow = await overflow(".t-permission", HIS);
    row(`${mode} narrow Terminal view: his command wraps inside the pane`, termNarrow && termNarrow.out.length === 0, termNarrow);
    await shot(`${TAG}-${mode}-${theme}-terminal-view-narrow.png`);
    width = WIDE;
    await api.call("settings.set", { key: "sessions.view", value: "chat" });
    await reload();
  }
  api.close();
} catch (err) {
  row("the check ran to the end", false, String(err?.stack ?? err));
  if (TAG === "before") process.exitCode = 1;
  await app.screenshot(path.join(OUT, `${TAG}-failure.png`)).catch(() => {});
} finally {
  await app.stop();
  fs.rmSync(fakeHome, { recursive: true, force: true });
}
