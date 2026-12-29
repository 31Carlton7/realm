/**
 * Live check and captures for side chats, Fork and merge back (coordination spec §2.4).
 *
 *   pnpm build && node apps/desktop/scripts/side-chat-live.mjs
 *
 * Boots the built app on a scratch home with the scripted agent standing in for Claude and Codex, in a
 * space that is a git repository, and has one turn in its session. A fork of that session (made over
 * the RPC, as the session_fork tool makes one) brings a note back with `sessions.mergeBack`. Then, in
 * his Atomize dark and One light, each look on its own fresh app and home, it fails on:
 *
 *   - the session's ⋯ menu, before any side chat exists, without Side chat and Fork
 *   - Side chat not opening a tab of the side panel whose head says "Side chat of <the session's title>"
 *   - Add to chat not putting the side chat into the session's prompter as a chip
 *   - the merged note not drawn as one line, "From fork Theme try 2: <first line>", that unfolds
 *
 * Captures, each taken once what its action draws is on screen: the merged line folded and unfolded, the
 * menu open, the side chat in the side panel with Add to chat not yet pressed, and Add to chat pressed. Two captures that
 * are the same file fail the run. Rows go to results.json beside the PNGs, in LIVE_OUT_DIR / LIVE_OUT.
 */
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createHash } from "node:crypto";
import { execFileSync } from "node:child_process";
import { launchLiveApp, until } from "./lib/live-app.mjs";
import { setupLiveSpace } from "./lib/onboarding.mjs";
import { daemonToken, tokenProtocols } from "./lib/daemon-token.mjs";

const OUT = process.env.LIVE_OUT_DIR ?? process.env.LIVE_OUT ?? path.join(os.tmpdir(), "realm-side-chat-live");
fs.mkdirSync(OUT, { recursive: true });

const rows = [];
const row = (name, pass, observed) => {
  rows.push({ name, pass, observed });
  if (pass === false) process.exitCode = 1;
  console.log(`${pass ? "PASS" : "FAIL"} ${name} ${JSON.stringify(observed)}`);
  fs.writeFileSync(path.join(OUT, "results.json"), JSON.stringify(rows, null, 2));
};

const W = 1440, H = 900;
const scratch = fs.mkdtempSync(path.join(os.tmpdir(), "realm-side-chat-script-"));
const script = path.join(scratch, "script.json");
fs.writeFileSync(script, JSON.stringify([
  { on: "Which theme", emit: [{ kind: "text", text: "The dark theme reads best on the transcript. The light one needs a stronger divider between panes." }] },
  { on: "result a fork brought back", emit: [{ kind: "text", text: "I will pull realm/theme-try-2 and make the divider a step heavier in light." }] },
  { on: "slowest", emit: [{ kind: "text", text: "The documents pane: it reads every file's head on open. I would start there." }] },
]));

function rpc(port, token) {
  const ws = new WebSocket(`ws://127.0.0.1:${port}`, tokenProtocols(token));
  let id = 0;
  const pending = new Map();
  const ready = new Promise((res, rej) => { ws.addEventListener("open", res); ws.addEventListener("error", rej); });
  ws.addEventListener("message", (m) => {
    const msg = JSON.parse(m.data);
    if (msg.id !== undefined) pending.get(msg.id)?.(msg);
  });
  return {
    ready,
    call: (method, params) => new Promise((res, rej) => {
      const i = String(++id);
      pending.set(i, (msg) => (msg.error ? rej(new Error(`${method}: ${msg.error.message}`)) : res(msg.result)));
      ws.send(JSON.stringify({ id: i, method, params }));
    }),
    close: () => ws.close(),
  };
}

/** Atomize, which the owner imported: not one of the vendored palettes, so it is written into the home's themes. */
const ATOMIZE = {
  id: "atomize-color-theme", label: "Atomize", mode: "dark",
  seed: { bg: "#282c34", ink: "#abb2bf", accent: "#6494ed", green: "#43d08a", orange: "#e0c285", red: "#ff6347",
    syntax: { comment: "#5c6370", keyword: "#c678dd", string: "#98c379", number: "#d19a66", title: "#61afef", type: "#e5c07b", attr: "#e06c75" } },
  source: { file: "Atomize-color-theme.json", derived: [] },
};

const LOOKS = [
  { name: "dark", mode: "dark", theme: ATOMIZE.id, label: "Atomize" },
  { name: "light", mode: "light", theme: "one", label: "One" },
];

const js = (v) => JSON.stringify(v);
let page = null;
const ev = (expr) => page.eval(expr);
const STORE = `(() => { const el = document.querySelector('.app'); const k = Object.keys(el).find((x) => x.startsWith('__reactFiber$'));
  for (let f = el[k]; f; f = f.return) { const v = f.memoizedProps?.value; if (v && typeof v.getState === 'function') return v; } return null; })()`;
const S = `${STORE}.getState()`;

async function shoot(file) {
  const { data } = await page.send("Page.captureScreenshot", { format: "png", clip: { x: 0, y: 0, width: W, height: H, scale: 1 } });
  fs.writeFileSync(path.join(OUT, file), Buffer.from(data, "base64"));
}

const git = (cwd, ...args) => execFileSync("git", ["-c", "user.email=live@example.com", "-c", "user.name=Live", "-c", "commit.gpgsign=false", ...args], { cwd, encoding: "utf8" });

const idle = (id) => until(() => ev(`(${S}.sessionStatus[${js(id)}] ?? "idle") === "idle" && (${S}.transcripts[${js(id)}]?.lastSeq ?? 0) > 0`), 30_000, `session ${id} idle`);
const escape = async () => {
  for (const type of ["keyDown", "keyUp"]) await page.send("Input.dispatchKeyEvent", { type, key: "Escape", code: "Escape", windowsVirtualKeyCode: 27 });
  await until(() => ev(`!document.querySelector('[role="menu"]')`), 5_000, "the menu closed");
};

/**
 * One look, from a fresh app on a fresh home: the source session, its fork and the merged note, then the menu
 * before any side chat exists, the side chat, Add to chat before and after it is pressed. Every capture waits on
 * what its action draws.
 */
async function pass(l) {
  const app = await launchLiveApp({
    name: `side-chat-${l.name}`, inspect: true, timeoutMs: 60_000,
    env: { REALM_HTML_MENUS: "1", REALM_FAKE_STANDS_IN: "claude,codex", REALM_FAKE_SCRIPT: script },
    args: ["--disable-renderer-backgrounding", "--disable-background-timer-throttling", "--disable-backgrounding-occluded-windows"],
  });
  page = app.page;
  let server = null;
  try {
    await page.send("Emulation.setFocusEmulationEnabled", { enabled: true });
    await app.main.eval(`(() => { const { BrowserWindow } = require("electron"); BrowserWindow.getAllWindows()[0].setContentSize(${W}, ${H}); return true; })()`);
    await setupLiveSpace(page, "Realm");

    // His themes: One by day, Atomize by night. The window reads the imported one from the home as it loads.
    server = rpc(app.ports.server, await daemonToken(app.home));
    await server.ready;
    fs.mkdirSync(path.join(app.home, "themes"), { recursive: true });
    fs.writeFileSync(path.join(app.home, "themes", `${ATOMIZE.id}.json`), JSON.stringify(ATOMIZE, null, 2));
    for (const [key, value] of [["ui.themeName.light", "one"], ["ui.themeName.dark", ATOMIZE.id], ["ui.theme", l.mode]]) await server.call("settings.set", { key, value });
    await page.send("Page.reload");
    await until(() => ev(`!!document.querySelector("textarea") && !document.querySelector(".onboarding")`), 30_000, "the window after a reload");
    await page.send("Emulation.setFocusEmulationEnabled", { enabled: true });
    // The runner's screen is shorter than the window asked for: the page is laid out at the size it is shot at.
    await page.send("Emulation.setDeviceMetricsOverride", { width: W, height: H, deviceScaleFactor: 1, mobile: false });
    await page.send("Emulation.setEmulatedMedia", { features: [{ name: "prefers-reduced-transparency", value: "no-preference" }] });
    await ev(`(async () => { await ${S}.setBackground("off"); return true; })()`);
    await until(() => ev(`document.documentElement.dataset.mode === ${js(l.mode)}`), 10_000, l.name);
    // The page as OKLCH lightness: Atomize's #282c34 is 0.29, One's paper is above 0.9.
    const pageColour = await until(() => ev(`getComputedStyle(document.documentElement).getPropertyValue("--page").trim() || null`), 10_000, "the theme's page colour");
    const lightness = Number(/oklch\(([\d.]+)/.exec(pageColour)?.[1]);
    row(`${l.name}: the look is ${l.label}'s page`, l.mode === "dark" ? Math.abs(lightness - 0.293) < 0.01 : lightness > 0.9, pageColour);

    // The space's folder as a repository with one commit, so the session can be forked.
    const folder = await ev(`${S}.spaces.find((s) => s.id === ${S}.activeSpaceId).folderPath`);
    git(folder, "init", "-q", "-b", "main");
    fs.writeFileSync(path.join(folder, "theme.css"), ":root { --ground: #191724; }\n");
    git(folder, "add", "."); git(folder, "commit", "-qm", "Theme");

    const source = await ev(`${S}.items.find((i) => i.kind === "session" && ${S}.layout && JSON.stringify(${S}.layout).includes(i.id)).refId`);
    await ev(`(async () => { await ${S}.sendMessage(${js(source)}, "Which theme reads best on the transcript?"); return true; })()`);
    await idle(source);
    await until(() => ev(`document.querySelectorAll(".msg-assistant").length > 0`), 20_000, "the first answer");

    // A fork of it as it stands, and its note brought back, as the session_fork and session_merge_back tools do.
    const fork = await server.call("sessions.forkNow", { id: source, title: "Theme try 2" });
    row(`${l.name}: a fork is made of the session as it stands, in a new worktree`, fork.session.dispatchedBy?.kind === "fork" && fork.environment.kind === "worktree",
      { dispatchedBy: fork.session.dispatchedBy, environment: fork.environment.kind });
    await server.call("sessions.mergeBack", { id: fork.session.id, summary: "The dark theme works on every pane, the light one too once the divider is a step heavier.\n\nBranch: realm/theme-try-2. Pull it when you are ready." });
    await until(() => ev(`!!document.querySelector(".msg-merge-line")`), 20_000, "the merged note in the source");
    await idle(source);
    const title = await ev(`${S}.sessions[${js(source)}].title`);

    // The merged note: one line, then unfolded.
    const inView = `(() => { const r = document.querySelector(".msg-merge-line")?.getBoundingClientRect(); return !!r && r.top >= 0 && r.bottom <= ${H}; })()`;
    await ev(`document.querySelector(".msg-merge-line").scrollIntoView({ block: "center" }) ?? true`);
    await until(() => ev(inView), 5_000, "the merged line in view");
    const line = await ev(`(() => { const b = document.querySelector(".msg-merge-line"); return b ? { text: b.textContent, expanded: b.getAttribute("aria-expanded") } : null; })()`);
    row(`${l.name}: the merged note is one line naming the fork and its first line`,
      !!line && line.expanded === "false" && line.text.startsWith("From fork Theme try 2: The dark theme works on every pane"), line);
    await shoot(`${l.name}-merged-line.png`);
    await ev(`(() => { document.querySelector(".msg-merge-line").click(); return true; })()`);
    const unfolded = await until(() => ev(`document.querySelector(".msg-merge-line + .msg-goal-prompt")?.textContent ?? null`), 5_000, "the merged note unfolded");
    row(`${l.name}: the line unfolds to the whole note`, unfolded.includes("Branch: realm/theme-try-2"), { unfolded });
    await ev(`document.querySelector(".msg-merge-line + .msg-goal-prompt").scrollIntoView({ block: "center" }) ?? true`);
    await shoot(`${l.name}-merged-note.png`);
    await ev(`(() => { document.querySelector(".msg-merge-line").click(); return true; })()`);
    await until(() => ev(`document.querySelector(".msg-merge-line")?.getAttribute("aria-expanded") === "false"`), 5_000, "the merged note folded");

    // The session's ⋯ menu, before a side chat exists.
    const noSide = await ev(`!Object.values(${S}.sessions).some((s) => s.dispatchedBy?.kind === "side_chat")`);
    await ev(`(() => { document.querySelector('.panehost [aria-label=${js(`Pane menu for ${title}`)}]').click(); return true; })()`);
    const labels = await until(() => ev(`(() => { const l = [...document.querySelectorAll('[role="menu"] .menu-label')].map((e) => e.textContent); return l.includes("Side chat") ? l : null; })()`), 5_000, "the session's menu");
    row(`${l.name}: the session's menu offers Side chat and Fork, before any side chat exists`, noSide && labels.includes("Fork"), { labels, noSide });
    await shoot(`${l.name}-menu.png`);

    await ev(`(() => { const r = [...document.querySelectorAll('[role="menu"] [role^="menuitem"]')].find((e) => e.querySelector(".menu-label")?.textContent === "Side chat"); r.click(); return true; })()`);
    const side = await until(() => ev(`Object.values(${S}.sessions).find((s) => s.dispatchedBy?.kind === "side_chat")?.id ?? null`), 15_000, "the side chat");
    await until(() => ev(`!!document.querySelector(".side-chat-head")`), 15_000, "the side chat's head");
    await ev(`(async () => { await ${S}.sendMessage(${js(side)}, "Which pane is slowest to open?"); return true; })()`);
    await idle(side);
    await until(() => ev(`document.querySelector(".panehost")?.textContent.includes("The documents pane: it reads every file")`), 15_000, "the side chat's answer");
    const head = await ev(`(() => { const h = document.querySelector(".side-chat-head"); if (!h) return null;
      const panel = document.querySelector(".panehost")?.dataset.panel ?? null;
      return { text: h.textContent, panel }; })()`);
    row(`${l.name}: Side chat opens a tab of the side panel headed "Side chat of <title>"`, !!head && head.text.includes(`Side chat of ${title}`) && head.panel === "beside", { ...head, title });
    // Add to chat: the side chat as a chip in the session's prompter. The capture of the side chat is also
    // Add to chat before it is pressed, so it is taken here, once the button reads so.
    await ev(`(() => { ${S}.removeSessionRef(${js(source)}, ${js(side)}); return true; })()`);
    const buttonText = () => ev(`[...document.querySelectorAll(".side-chat-head button")].map((b) => b.textContent).find((t) => t === "Add to chat" || t === "Added") ?? null`);
    await until(async () => (await buttonText()) === "Add to chat", 5_000, "Add to chat before it is pressed");
    await shoot(`${l.name}-side-chat.png`);
    const before = await ev(`${S}.draftSessionRefs[${js(source)}] ?? []`);
    row(`${l.name}: before it is pressed, Add to chat has put nothing in the prompter`, !before.some((r) => r.sessionId === side), { before });
    await ev(`(() => { [...document.querySelectorAll(".side-chat-head button")].find((b) => b.textContent === "Add to chat").click(); return true; })()`);
    await until(async () => (await buttonText()) === "Added", 5_000, "Added after the press");
    const refs = await ev(`${S}.draftSessionRefs[${js(source)}] ?? []`);
    row(`${l.name}: Add to chat puts the side chat in the session's prompter`, refs.some((r) => r.sessionId === side), { refs });
    await shoot(`${l.name}-added-to-chat.png`);
  } finally {
    server?.close();
    await app.stop().catch(() => {});
  }
}

try {
  for (const l of LOOKS) await pass(l);
  // Two captures that are the same file show the same thing: the run fails, whatever the rows say.
  const byHash = new Map();
  for (const file of fs.readdirSync(OUT).filter((f) => f.endsWith(".png") && f !== "failure.png")) {
    const hash = createHash("md5").update(fs.readFileSync(path.join(OUT, file))).digest("hex");
    byHash.set(hash, [...(byHash.get(hash) ?? []), file]);
  }
  const same = [...byHash.values()].filter((files) => files.length > 1);
  row("no two captures are the same file", same.length === 0, { captures: [...byHash.values()].flat().length, same });
} catch (err) {
  row("the check ran to the end", false, String(err?.stack ?? err));
  await page?.send("Page.captureScreenshot", { format: "png" }).then(({ data }) => fs.writeFileSync(path.join(OUT, "failure.png"), Buffer.from(data, "base64"))).catch(() => {});
} finally {
  console.log(`${rows.filter((r) => r.pass).length}/${rows.length} passed`);
  fs.rmSync(scratch, { recursive: true, force: true });
  // Nothing of the run may keep the process alive past its last capture.
  process.exit(process.exitCode ?? 0);
}
