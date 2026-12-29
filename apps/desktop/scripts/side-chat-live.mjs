/**
 * Live check and captures for side chats, Fork and merge back (coordination spec §2.4).
 *
 *   pnpm build && node apps/desktop/scripts/side-chat-live.mjs
 *
 * Boots the built app on a scratch home with the scripted agent standing in for Claude and Codex, in a
 * space that is a git repository, and has one turn in its session. A fork of that session (made over
 * the RPC, as the session_fork tool makes one) brings a note back with `sessions.mergeBack`. Then, in
 * Rosé Pine dark and One light, it fails on:
 *
 *   - the session's ⋯ menu without Side chat and Fork
 *   - Side chat not opening a tab of the side panel whose head says "Side chat of <the session's title>"
 *   - Add to chat not putting the side chat into the session's prompter as a chip
 *   - the merged note not drawn as one line, "From fork Theme try 2: <first line>", that unfolds
 *
 * Captures: the menu open, the side chat in the side panel, the chip after Add to chat, and the
 * merged line folded and unfolded. Rows go to results.json beside the PNGs, in LIVE_OUT_DIR / LIVE_OUT.
 */
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { launchLiveApp, sleep, until } from "./lib/live-app.mjs";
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

const app = await launchLiveApp({
  name: "side-chat", inspect: true, timeoutMs: 60_000,
  env: { REALM_HTML_MENUS: "1", REALM_FAKE_STANDS_IN: "claude,codex", REALM_FAKE_SCRIPT: script },
  args: ["--disable-renderer-backgrounding", "--disable-background-timer-throttling", "--disable-backgrounding-occluded-windows"],
});
const { page, main } = app;
let server = null;
const ev = (expr) => page.eval(expr);
const js = (v) => JSON.stringify(v);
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
  await sleep(300);
};

try {
  await page.send("Emulation.setFocusEmulationEnabled", { enabled: true });
  await main.eval(`(() => { const { BrowserWindow } = require("electron"); BrowserWindow.getAllWindows()[0].setContentSize(${W}, ${H}); return true; })()`);
  await setupLiveSpace(page, "Realm");
  await page.send("Page.reload");
  await sleep(1000);
  await until(() => ev(`!!document.querySelector("textarea") && !document.querySelector(".onboarding")`), 30_000, "the window after a reload");
  await page.send("Emulation.setEmulatedMedia", { features: [{ name: "prefers-reduced-transparency", value: "no-preference" }] });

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
  server = rpc(app.ports.server, await daemonToken(app.home));
  await server.ready;
  const fork = await server.call("sessions.forkNow", { id: source, title: "Theme try 2" });
  row("a fork is made of the session as it stands, in a new worktree", fork.session.dispatchedBy?.kind === "fork" && fork.environment.kind === "worktree",
    { dispatchedBy: fork.session.dispatchedBy, environment: fork.environment.kind });
  await server.call("sessions.mergeBack", { id: fork.session.id, summary: "The dark theme works on every pane, the light one too once the divider is a step heavier.\n\nBranch: realm/theme-try-2. Pull it when you are ready." });
  await until(() => ev(`!!document.querySelector(".msg-merge-line")`), 20_000, "the merged note in the source");
  await idle(source);
  await sleep(800);
  const title = await ev(`${S}.sessions[${js(source)}].title`);

  const LOOKS = [
    { name: "dark", mode: "dark", theme: "rosepine" },
    { name: "light", mode: "light", theme: "one" },
  ];
  let side = null;
  for (const l of LOOKS) {
    await ev(`(async () => { const s = ${S}; await s.setThemeName(${js(l.mode)}, ${js(l.theme)}); await s.setThemePref(${js(l.mode)}); await s.setBackground("off"); return true; })()`);
    await until(() => ev(`document.documentElement.dataset.mode === ${js(l.mode)}`), 10_000, l.name);
    await sleep(900);

    // The merged note: one line, then unfolded.
    const line = await ev(`(() => { const b = document.querySelector(".msg-merge-line"); return b ? { text: b.textContent, expanded: b.getAttribute("aria-expanded") } : null; })()`);
    row(`${l.name}: the merged note is one line naming the fork and its first line`,
      !!line && line.expanded === "false" && line.text.startsWith("From fork Theme try 2: The dark theme works on every pane"), line);
    await ev(`document.querySelector(".msg-merge-line").scrollIntoView({ block: "center" }) ?? true`);
    await sleep(400);
    await shoot(`${l.name}-merged-line.png`);
    await ev(`(() => { document.querySelector(".msg-merge-line").click(); return true; })()`);
    await sleep(500);
    const unfolded = await ev(`document.querySelector(".msg-merge-line + .msg-goal-prompt")?.textContent ?? null`);
    row(`${l.name}: the line unfolds to the whole note`, !!unfolded && unfolded.includes("Branch: realm/theme-try-2"), { unfolded });
    await shoot(`${l.name}-merged-note.png`);
    await ev(`(() => { document.querySelector(".msg-merge-line").click(); return true; })()`);

    // The session's ⋯ menu.
    if (side) { await ev(`(async () => { await ${S}.openSession(${js(source)}); return true; })()`); await sleep(600); }
    await ev(`(() => { document.querySelector('.panehost [aria-label=${js(`Pane menu for ${title}`)}]').click(); return true; })()`);
    await until(() => ev(`!!document.querySelector('[role="menu"]')`), 5_000, "the session's menu");
    await sleep(400);
    const labels = await ev(`[...document.querySelectorAll('[role="menu"] .menu-label')].map((e) => e.textContent)`);
    row(`${l.name}: the session's menu offers Side chat and Fork`, labels.includes("Side chat") && labels.includes("Fork"), labels);
    await shoot(`${l.name}-menu.png`);

    if (!side) {
      await ev(`(() => { const r = [...document.querySelectorAll('[role="menu"] [role^="menuitem"]')].find((e) => e.querySelector(".menu-label")?.textContent === "Side chat"); r.click(); return true; })()`);
      side = await until(() => ev(`Object.values(${S}.sessions).find((s) => s.dispatchedBy?.kind === "side_chat")?.id ?? null`), 15_000, "the side chat");
      await until(() => ev(`!!document.querySelector(".side-chat-head")`), 15_000, "the side chat's head");
      await ev(`(async () => { await ${S}.sendMessage(${js(side)}, "Which pane is slowest to open?"); return true; })()`);
      await idle(side);
      await sleep(800);
    } else {
      await escape();
      await ev(`(async () => { const s = ${S}; const it = s.items.find((i) => i.refId === ${js(side)}); await s.openItem(it.id); return true; })()`);
      await sleep(800);
    }
    const head = await ev(`(() => { const h = document.querySelector(".side-chat-head"); if (!h) return null;
      const panel = document.querySelector(".panehost")?.dataset.panel ?? null;
      return { text: h.textContent, panel, inPanel: !!h.closest("[data-tabbed], .side-panel, .panel[data-side]") }; })()`);
    row(`${l.name}: Side chat opens a tab of the side panel headed "Side chat of <title>"`, !!head && head.text.includes(`Side chat of ${title}`) && head.panel === "beside", { ...head, title });
    await shoot(`${l.name}-side-chat.png`);

    // Add to chat: the side chat as a chip in the session's prompter.
    await ev(`(() => { ${S}.removeSessionRef(${js(source)}, ${js(side)}); return true; })()`);
    await sleep(300);
    await ev(`(() => { [...document.querySelectorAll(".side-chat-head button")].find((b) => b.textContent === "Add to chat").click(); return true; })()`);
    await sleep(500);
    const refs = await ev(`${S}.draftSessionRefs[${js(source)}] ?? []`);
    const button = await ev(`document.querySelector(".side-chat-head button")?.textContent ?? null`);
    row(`${l.name}: Add to chat puts the side chat in the session's prompter`, refs.some((r) => r.sessionId === side) && button === "Added", { refs, button });
    await shoot(`${l.name}-added-to-chat.png`);
  }
} catch (err) {
  row("the check ran to the end", false, String(err?.stack ?? err));
  await page.send("Page.captureScreenshot", { format: "png" }).then(({ data }) => fs.writeFileSync(path.join(OUT, "failure.png"), Buffer.from(data, "base64"))).catch(() => {});
} finally {
  console.log(`${rows.filter((r) => r.pass).length}/${rows.length} passed`);
  server?.close();
  await app.stop().catch(() => {});
  fs.rmSync(scratch, { recursive: true, force: true });
  // Nothing of the run may keep the process alive past its last capture.
  process.exit(process.exitCode ?? 0);
}
