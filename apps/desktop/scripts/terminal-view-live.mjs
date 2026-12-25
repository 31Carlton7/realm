/**
 * Live check for Terminal view (run with: node apps/desktop/scripts/terminal-view-live.mjs [outDir];
 * `pnpm build` first). The BUILT app on a scratch home, quiet, with the REAL `claude` binary talking
 * to a stand-in for the Anthropic API on 127.0.0.1 — no account, no bill — from a scratch
 * CLAUDE_CONFIG_DIR, so nothing under ~/.claude is read or written.
 *
 * One turn runs on Realm's engine, the ••• menu switches the session to Terminal view, and the TUI
 * must come up on that same conversation. A turn typed into the TUI must then reach the stand-in in
 * the history of the next turn Realm's engine sends after switching back: that is the session
 * continuing rather than forking. Menus are drawn in HTML (REALM_HTML_MENUS) so a capture can see
 * them; the native menu shows the same rows.
 */
import fs from "node:fs";
import http from "node:http";
import path from "node:path";
import { daemonToken, tokenProtocols } from "./lib/daemon-token.mjs";
import { freePort, launchLiveApp, sleep, until } from "./lib/live-app.mjs";
import { setupLiveSpace } from "./lib/onboarding.mjs";
import { MOD_KEY } from "./lib/mod-key.mjs";

const js = (v) => JSON.stringify(v);
const outDir = path.resolve(process.argv[2] ?? path.join(process.env.TMPDIR ?? "/tmp", "realm-terminal-view"));
const KEY = "sk-ant-api03-terminal-view-live-check-000000000000";
const REPLY = "The retry test was flaky because it slept a fixed 50 ms before reading the queue. I replaced the sleep with a wait on the server's ready event, and it passed 200 runs in a row.";

/* The stand-in for api.anthropic.com: one streamed reply per request, and a log of what was asked. */
const asked = [];
const api = http.createServer((req, res) => {
  let body = "";
  req.on("data", (c) => (body += c));
  req.on("end", () => {
    if (!req.url.startsWith("/v1/messages") || req.url.includes("count_tokens")) {
      res.writeHead(200, { "content-type": "application/json" }); res.end(js({ input_tokens: 10 })); return;
    }
    const msg = JSON.parse(body || "{}");
    asked.push(body);
    const text = msg.max_tokens && msg.max_tokens < 600 ? "Fix the flaky retry test" : REPLY;
    const usage = { input_tokens: 5, output_tokens: 1, cache_read_input_tokens: 0, cache_creation_input_tokens: 0 };
    const message = { id: "msg_live", type: "message", role: "assistant", model: msg.model, content: [], stop_reason: null, stop_sequence: null, usage };
    if (!msg.stream) { res.writeHead(200, { "content-type": "application/json" }); res.end(js({ ...message, content: [{ type: "text", text }], stop_reason: "end_turn" })); return; }
    const sse = (type, data) => res.write(`event: ${type}\ndata: ${js({ type, ...data })}\n\n`);
    res.writeHead(200, { "content-type": "text/event-stream" });
    sse("message_start", { message });
    sse("content_block_start", { index: 0, content_block: { type: "text", text: "" } });
    sse("content_block_delta", { index: 0, delta: { type: "text_delta", text } });
    sse("content_block_stop", { index: 0 });
    sse("message_delta", { delta: { stop_reason: "end_turn", stop_sequence: null }, usage: { output_tokens: 40 } });
    sse("message_stop", {});
    res.end();
  });
});
const apiPort = await freePort();
await new Promise((r) => api.listen(apiPort, "127.0.0.1", r));

const configDir = fs.mkdtempSync(path.join(process.env.TMPDIR ?? "/tmp", "realm-terminal-view-claude-"));
/** Claude's own first-run questions answered, the stand-in's key approved and `cwd` trusted. Its
 *  theme is left at the default: Realm picks the one that draws in its colours per launch. */
const seedClaude = (cwd) => fs.writeFileSync(path.join(configDir, ".claude.json"), js({
  hasCompletedOnboarding: true, lastOnboardingVersion: "2.1.333", theme: "dark",
  customApiKeyResponses: { approved: [KEY.slice(-20)], rejected: [] },
  projects: { [cwd]: { hasTrustDialogAccepted: true, hasCompletedProjectOnboarding: true } },
}));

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

/** A capture laid over the theme's page colour: the panes are translucent, and a capture keeps their
 *  alpha with none of the window material that sits under them on screen. */
async function shot(app, file) {
  // The Mac's own name, as the server reports it, is replaced on screen with a stock one.
  const { machineName } = await client.call("system.info", {});
  if (machineName && machineName !== "MacBook Pro") await app.page.eval(`(() => {
    const walk = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
    for (let n = walk.nextNode(); n; n = walk.nextNode()) if (n.nodeValue.includes(${js(machineName)})) n.nodeValue = n.nodeValue.split(${js(machineName)}).join("MacBook Pro");
  })()`);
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
  console.log(`shot ${file}`);
}

const check = (name, cond, detail) => {
  if (!cond) process.exitCode = 1;
  console.log(`${cond ? "PASS" : "FAIL"} ${name}${detail !== undefined ? ` ${js(detail)}` : ""}`);
};

const app = await launchLiveApp({
  name: "terminal-view",
  env: {
    CLAUDE_CONFIG_DIR: configDir, ANTHROPIC_API_KEY: KEY, ANTHROPIC_BASE_URL: `http://127.0.0.1:${apiPort}`,
    CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC: "1", REALM_HTML_MENUS: "1", REALM_NO_LAYA_AUTO_INSTALL: "1",
  },
  args: ["--disable-renderer-backgrounding", "--disable-background-timer-throttling", "--disable-backgrounding-occluded-windows"],
});
await app.page.send("Emulation.setFocusEmulationEnabled", { enabled: true });
let client = null;
try {
  const ev = (expr) => app.page.eval(expr);
  const click = (selector) => ev(`(() => { const el = document.querySelector(${js(selector)}); if (!el) return false; el.click(); return true; })()`);
  const clickText = (selector, text) => ev(`(() => { const el = [...document.querySelectorAll(${js(selector)})].find((n) => n.textContent.trim().startsWith(${js(text)})); if (!el) return false; el.click(); return true; })()`);
  const terminalText = () => ev(`[...document.querySelectorAll('.session-tui .xterm-rows > div')].map((r) => r.textContent).join('\\n')`);
  const typeInTerminal = async (text) => {
    await ev(`document.querySelector('.session-tui .xterm-helper-textarea')?.focus()`);
    await app.page.send("Input.insertText", { text });
    await sleep(300);
    await app.page.send("Input.dispatchKeyEvent", { type: "rawKeyDown", key: "Enter", code: "Enter", windowsVirtualKeyCode: 13 });
    await app.page.send("Input.dispatchKeyEvent", { type: "char", key: "Enter", text: "\r" });
    await app.page.send("Input.dispatchKeyEvent", { type: "keyUp", key: "Enter", code: "Enter", windowsVirtualKeyCode: 13 });
  };

  await setupLiveSpace(app.page, "Billing");
  client = rpc(app.ports.server, await daemonToken(app.home));
  await client.ready;
  const [first] = await until(async () => { const all = await client.call("sessions.listAllFull", {}); return all.length ? all : null; }, 15_000, "onboarding session");
  // The session the first run leaves open, which is a Claude session.
  const session = first;
  check("the session on screen runs Claude", session.agentKind === "claude", session.agentKind);
  const cwd = fs.realpathSync(session.cwd);
  seedClaude(cwd);

  // One turn on Realm's engine: the real Claude Code, answering from the stand-in.
  await client.call("sessions.send", { id: session.id, text: "Why is the retry test flaky?" });
  const replied = async () => (await client.call("sessions.events", { id: session.id, afterSeq: 0, limit: 200 })).some((e) => e.event.type === "assistant_text" && e.event.payload.text.includes("200 runs"));
  await until(replied, 60_000, "Realm's turn").catch(async (e) => {
    console.log(js((await client.call("sessions.events", { id: session.id, afterSeq: 0, limit: 200 })).map((x) => [x.event.type, JSON.stringify(x.event.payload).slice(0, 300)])));
    throw e;
  });
  await until(() => ev(`[...document.querySelectorAll('.msg-assistant')].some((m) => m.textContent.includes("200 runs"))`), 15_000, "the turn on screen");
  const title = await until(() => ev(`[...document.querySelectorAll('button[aria-label^="Pane menu for"]')].map((b) => b.getAttribute("aria-label").slice("Pane menu for ".length))[0] ?? null`), 10_000, "the pane's title");
  const resumed = (await client.call("sessions.get", { id: session.id })).providerSessionId;
  check("Realm's engine ran the turn and holds a Claude session id", typeof resumed === "string", resumed);

  const openMenu = async () => {
    await click(`button[aria-label^="Pane menu for"]`);
    await until(() => ev(`[...document.querySelectorAll('[role="menuitemcheckbox"]')].some((n) => n.textContent.includes("Terminal view"))`), 5_000, "the ••• menu");
    await sleep(300);
  };
  const pickTerminalView = () => clickText('[role="menuitemcheckbox"]', "Terminal view");

  for (const theme of ["dark", "light"]) {
    await client.call("settings.set", { key: "ui.theme", value: theme });
    await until(() => ev(`document.documentElement.dataset.mode === ${js(theme)}`), 10_000, `${theme} mode`);
    await sleep(1200);
    await shot(app, path.join(outDir, `${theme}-1-chat-view.png`));

    await openMenu();
    check(`${theme}: the ••• menu offers Terminal view, unticked`, await ev(`document.querySelector('[role="menuitemcheckbox"][aria-checked="false"]')?.textContent.includes("Terminal view") ?? false`));
    await shot(app, path.join(outDir, `${theme}-2-menu.png`));
    await pickTerminalView();

    await until(() => ev(`!!document.querySelector('.session-tui .xterm-rows')`), 15_000, "the terminal");
    await until(async () => (await terminalText()).includes("200 runs"), 30_000, "the TUI showing the resumed conversation");
    await sleep(1500);
    check(`${theme}: the TUI resumed the conversation Realm's engine had`, (await terminalText()).includes("Why is the retry test flaky?"));
    check(`${theme}: Realm's prompter is gone while the TUI drives`, await ev(`!document.querySelector('.composer')`));
    await shot(app, path.join(outDir, `${theme}-3-terminal-view.png`));

    if (theme === "dark") {
      // A turn in the TUI, which Realm's engine must carry on from.
      await typeInTerminal("Remember the word pineapple.");
      await until(async () => asked.some((b) => b.includes("Remember the word pineapple.")), 30_000, "the TUI's own turn");
      await sleep(2500);
      await shot(app, path.join(outDir, `${theme}-4-terminal-view-turn.png`));
    }

    await openMenu();
    check(`${theme}: the menu ticks Terminal view while it is on`, await ev(`document.querySelector('[role="menuitemcheckbox"][aria-checked="true"]')?.textContent.includes("Terminal view") ?? false`));
    await shot(app, path.join(outDir, `${theme}-5-menu-ticked.png`));
    await pickTerminalView();
    await until(() => ev(`!!document.querySelector('.composer') && !document.querySelector('.session-tui')`), 10_000, "back to the transcript");
    await sleep(1000);

    if (theme === "dark") {
      const before = asked.length;
      await client.call("sessions.send", { id: session.id, text: "What word did I ask you to remember?" });
      await until(async () => asked.length > before && asked.slice(before).some((b) => b.includes("What word did I ask you to remember?")), 30_000, "Realm's next turn");
      const next = asked.slice(before).find((b) => b.includes("What word did I ask you to remember?"));
      check("back in Chat view, Realm's engine resumed the conversation the TUI continued", next.includes("Remember the word pineapple.") && next.includes("Why is the retry test flaky?"));
      await until(() => ev(`[...document.querySelectorAll('.msg-assistant')].length >= 2`), 30_000, "the reply");
      await sleep(1500);
    }
    await shot(app, path.join(outDir, `${theme}-6-back-to-chat.png`));

    // Settings ▸ Appearance ▸ Session view.
    await ev(`document.dispatchEvent(new KeyboardEvent("keydown", { key: ",", code: "Comma", ${MOD_KEY}: true, bubbles: true }))`);
    await until(() => ev(`!!document.querySelector('[role="radio"][aria-label="Appearance"], input[type="radio"][value="appearance"]') || [...document.querySelectorAll('label, button')].some((n) => n.textContent.trim() === "Appearance")`), 10_000, "Settings");
    await clickText('label, button, [role="radio"]', "Appearance");
    await until(() => ev(`!!document.querySelector('[data-setting="session-view"]')`), 10_000, "Session view row");
    await ev(`document.querySelector('[data-setting="session-view"]').scrollIntoView({ block: "center" })`);
    await sleep(800);
    check(`${theme}: Settings offers Chat view and Terminal view`, await ev(`[...document.querySelectorAll('[data-setting="session-view"] label')].map((l) => l.textContent.trim()).join("|") === "Chat view|Terminal view"`));
    await shot(app, path.join(outDir, `${theme}-7-settings-appearance.png`));
    await ev(`document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", code: "Escape", bubbles: true }))`);
    await until(() => clickText('.sidebar button, .sidebar [role="button"], .sidebar a, .sidebar [role="treeitem"], .sidebar li', title), 10_000, "the session in the sidebar");
    await sleep(800);
  }
} catch (e) {
  await shot(app, path.join(outDir, "failure.png")).catch(() => {});
  throw e;
} finally {
  client?.close();
  await app.stop();
  api.close();
  fs.rmSync(configDir, { recursive: true, force: true });
}
