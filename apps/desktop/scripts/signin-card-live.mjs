/**
 * Live check and captures: the card that stands in for the prompter while the session's agent is
 * signed out, and what Settings and the transcript say about the same state.
 *
 *   pnpm build && LIVE_TAG=after LIVE_OUT_DIR=… node apps/desktop/scripts/signin-card-live.mjs
 *
 * Boots the BUILT app quietly on a scratch home AND a scratch HOME, with stub `claude` and `codex`
 * binaries in place of the real ones (REALM_CLAUDE_BIN / REALM_CODEX_BIN, as onboarding-signin-live.mjs
 * does), so the signed-out state is the stubs' and no real account is read, signed in or out. The
 * stubs open no browser, nothing presses "Open again", and the fake engine stays on with Claude and
 * Codex NOT standing in for it (that would make them ready). Nothing is billed.
 *
 * Under the owner's look (One light, Rosé Pine dark and a Catppuccin dark pass; rain-boulevard,
 * ground 55, pane 0, system/medium type) it shoots, for whichever build it is pointed at:
 *   - the Ready screen of first run, a hero session and a docked session, with the card idle;
 *   - a frame just after Check again;
 *   - Settings › Engines › Claude, and the transcript's sign-in error under the card;
 * and where the build has the in-place sign-in: checking, starting, browser, code, failed, done (the
 * card leaves and the prompter is back), missing, installing, plus a screencast of the whole path from
 * idle to signed in in light and in dark. The card's box is measured against the prompter's.
 *
 * LIVE_BUNDLED=1 runs with no stub and no `claude` on the app's PATH, so the copy of Claude Realm
 * carries answers; that run only probes it (Settings and the transcript), and never signs in.
 */
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { launchLiveApp, sleep, until } from "./lib/live-app.mjs";
import { daemonToken, tokenProtocols } from "./lib/daemon-token.mjs";
import { setupLiveSpace } from "./lib/onboarding.mjs";

const TAG = process.env.LIVE_TAG ?? "run";
const BUNDLED = process.env.LIVE_BUNDLED === "1";
/** Only the recordings (and what they need): for re-shooting them alone. */
const FILM_ONLY = process.env.LIVE_FILM_ONLY === "1";
const OUT = process.env.LIVE_OUT_DIR ?? process.env.LIVE_OUT ?? path.join(os.tmpdir(), "realm-signin-card-live");
const FRAMES = path.join(OUT, `frames-${TAG}`);
fs.mkdirSync(OUT, { recursive: true });

const rows = [];
const row = (name, pass, observed) => {
  rows.push({ name, pass, observed });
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

/* ── Stub CLIs ── */
const fakeHome = fs.mkdtempSync(path.join(os.tmpdir(), "realm-signin-card-home-"));
const STUB_DIR = path.join(fakeHome, "stubs");
fs.mkdirSync(STUB_DIR, { recursive: true });
const CODE = "LIVE-CODE-1234";
const SLOW = path.join(STUB_DIR, "slow");
const writeStub = (name, body) => {
  const p = path.join(STUB_DIR, name);
  fs.writeFileSync(p, `#!/bin/bash\nM="${STUB_DIR}/${name}-signed-in"\n${body}\n`);
  fs.chmodSync(p, 0o755);
  return p;
};
/* LIVE_SLOW_STATUS: while the `slow` marker exists, `auth status` takes three seconds, which is what
   holds the Checking frame long enough to see. */
const claudeBin = writeStub("claude", `case "$1 $2" in
  "--version "*) echo "2.1.999 (Claude Code)";;
  "auth status") [ -f "${SLOW}" ] && sleep 3; if [ -f "$M" ]; then echo '{"loggedIn":true,"authMethod":"claude.ai"}'; else echo '{"loggedIn":false}'; exit 1; fi;;
  "auth login") echo "Opening browser to sign in..."; echo "Browser didn't open? Use the url below to sign in:"; echo ""
    echo "https://claude.ai/oauth/authorize?code=true&client_id=stub-live&response_type=code&state=live"
    echo ""; printf "Paste code here if prompted > "; read -r code
    if [ "$code" = "${CODE}" ]; then touch "$M"; echo "Login successful."; exit 0; else echo "Invalid code: $code"; exit 1; fi;;
  *) echo "stub claude: $*"; exit 0;;
esac`);
const codexBin = writeStub("codex", `case "$1 $2" in
  "--version "*) echo "codex-cli 0.0.1";;
  "login status") if [ -f "$M" ]; then echo "Logged in using ChatGPT"; else echo "Not logged in"; exit 1; fi;;
  "login ") echo "If your browser did not open, navigate to this URL to authenticate:"; echo ""
    echo "https://auth.openai.com/oauth/authorize?response_type=code&client_id=stub-live&state=live"
    sleep 3; touch "$M"; echo "Successfully logged in"; exit 0;;
  *) echo "stub codex: $*"; exit 1;;
esac`);
const signedIn = path.join(STUB_DIR, "claude-signed-in");
const signOutStub = () => fs.rmSync(signedIn, { force: true });

const W = 1440, H = 900;
const app = await launchLiveApp({
  name: "signin-card", inspect: true, timeoutMs: 60_000,
  args: ["--disable-renderer-backgrounding", "--disable-background-timer-throttling", "--disable-backgrounding-occluded-windows"],
  env: BUNDLED
    ? { HOME: fakeHome, SHELL: "/usr/bin/false", PATH: "/usr/bin:/bin:/usr/sbin:/sbin", REALM_NO_LAYA_AUTO_INSTALL: "1" }
    : { HOME: fakeHome, REALM_CLAUDE_BIN: claudeBin, REALM_CODEX_BIN: codexBin, REALM_NO_LAYA_AUTO_INSTALL: "1" },
});
console.log("PORTS", JSON.stringify(app.ports));
const { page, main } = app;
const ev = (expr) => page.eval(expr);

const STORE = `(() => { const el = document.querySelector('.app'); const k = Object.keys(el).find((x) => x.startsWith('__reactFiber$'));
  for (let f = el[k]; f; f = f.return) { const v = f.memoizedProps?.value; if (v && typeof v.getState === 'function') return v; } return null; })()`;

const stub = () => ev(`(() => { const w = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
  for (let n; (n = w.nextNode());) n.nodeValue = n.nodeValue.replace(/[\\w.+-]+@[\\w-]+(?:\\.[\\w-]+)+/g, "ada@example.com").replace(/^[^\\n]*?[\\u2019']s (.*?Mac(?:Book)?(?: Pro| Air)?)/, "MacBook Pro")
    .replace(/\\/Users\\/[^/\\s]+/g, "/Users/ada").replace(/\\/home\\/[^/\\s]+/g, "/Users/ada").replace(/\\/var\\/folders\\/[^\\s"]+/g, "/Users/ada/.local/bin/claude");
  // The hero greeting can name the person (the Mac account's first name).
  for (const em of document.querySelectorAll(".hero-greeting em")) em.textContent = "Ada";
  return true; })()`);

const paintGround = () => ev(`(() => { const r = document.documentElement; r.style.background = r.dataset.mode === "light" ? "#e9e9ec" : "#17181b"; return true; })()`);
async function shot(name, clip) {
  await paintGround();
  await stub();
  const file = path.join(OUT, `${TAG}-${name}.png`);
  await app.screenshot(file, clip);
  await ev(`(() => { document.documentElement.style.background = ""; return true; })()`);
  console.log(`SHOT ${file}`);
}
/** The window, and a 2x crop of what stands in for the prompter. */
async function shoot(name, sel = ".install-card, .onboarding-signin, .composer") {
  await sleep(500);
  await shot(name);
  const r = await ev(`(() => { const e = [...document.querySelectorAll(${JSON.stringify(sel)})].find((x) => x.checkVisibility() && x.getBoundingClientRect().width > 0);
    if (!e) return null; const b = e.getBoundingClientRect(); return { x: b.x, y: b.y, width: b.width, height: b.height }; })()`);
  if (r) {
    const pad = 40;
    await shot(`${name}-crop`, { x: Math.max(0, r.x - pad), y: Math.max(0, r.y - pad), width: r.width + 2 * pad, height: r.height + 2 * pad, scale: 2 });
  }
}

const emulate = async () => {
  await page.send("Emulation.setFocusEmulationEnabled", { enabled: true });
  await page.send("Emulation.setDeviceMetricsOverride", { width: W, height: H, deviceScaleFactor: 1, mobile: false });
  await page.send("Emulation.setEmulatedMedia", { features: [{ name: "prefers-reduced-transparency", value: "no-preference" }] });
  await ev(`(() => { if (window.__liveInactive) return true; const r = document.documentElement; r.removeAttribute("data-window-inactive");
    window.__liveInactive = new MutationObserver(() => r.removeAttribute("data-window-inactive")); window.__liveInactive.observe(r, { attributes: true, attributeFilter: ["data-window-inactive"] }); return true; })()`);
};

const LOOKS = [
  { mode: "light", theme: "one", label: "light-one" },
  { mode: "dark", theme: "rosepine", label: "dark-rosepine" },
  { mode: "dark", theme: "catppuccin", label: "dark-catppuccin" },
];
const LOOK = { "ui.themeName.light": "one", "ui.themeName.dark": "rosepine", "ui.background": "rain-boulevard", "ui.groundAlpha": 55, "ui.paneAlpha": 0,
  "ui.backgroundOriginal": false, "ui.lowPower": false, "ui.fonts": { ui: "system", uiWeight: "medium", code: "bundled" }, "ui.sidebarWidth": 280,
  "ui.caret": { shape: "line", animation: "expand", glide: true, colour: "accent" } };

let api;
async function look({ mode, theme }) {
  await api.call("settings.set", { key: `ui.themeName.${mode}`, value: theme });
  await api.call("settings.set", { key: "ui.theme", value: mode });
  await until(() => ev(`document.documentElement.dataset.mode === ${JSON.stringify(mode)} && document.documentElement.dataset.theme === ${JSON.stringify(theme)}`), 10_000, `${mode} ${theme}`);
  await sleep(1000);
}

const press = (label, scope = "document") => ev(`(() => { const b = [...${scope}.querySelectorAll("button")].find((x) => x.textContent.trim() === ${JSON.stringify(label)} && x.checkVisibility());
  if (!b) return false; b.click(); return true; })()`);
const buttons = () => ev(`[...document.querySelectorAll(".install-card button, .onboarding-signin button")].filter((b) => b.checkVisibility()).map((b) => b.textContent.trim() + (b.disabled ? " (disabled)" : ""))`);
const cardText = () => ev(`(() => { const c = document.querySelector(".install-card, .onboarding-signin"); return c ? c.textContent.replace(/\\s+/g, " ").trim() : null; })()`);
const hasNew = () => ev(`!!document.querySelector(".composer-dock[data-layout='lifted'] > .install-card") || !!document.querySelector(".onboarding-signin")`);

/** The card's box beside the prompter's: left, width, bottom and corner, for the box that comes back. */
const box = (sel) => ev(`(() => { const e = [...document.querySelectorAll(${JSON.stringify(sel)})].find((x) => x.checkVisibility() && x.getBoundingClientRect().width > 0);
  if (!e) return null; const b = e.getBoundingClientRect(), cs = getComputedStyle(e);
  return { left: +b.left.toFixed(1), width: +b.width.toFixed(1), top: +b.top.toFixed(1), bottom: +b.bottom.toFixed(1), radius: cs.borderTopLeftRadius,
    background: cs.backgroundImage !== "none" ? cs.backgroundImage.slice(0, 60) : cs.backgroundColor, shadow: cs.boxShadow.slice(0, 40), blur: cs.backdropFilter }; })()`);

const titles = {};
async function openSession(id) {
  const title = titles[id];
  await until(() => ev(`(() => { const r = [...document.querySelectorAll(".item-list .item-row")].find((b) => b.textContent.includes(${JSON.stringify(title)})); if (!r) return false; r.click(); return true; })()`), 20_000, `session row ${title}`);
  await until(() => ev(`[...document.querySelectorAll(".panel-title")].some((t) => t.textContent === ${JSON.stringify(title)} && t.checkVisibility())`), 10_000, `the pane of ${title}`).catch(() => {});
  await sleep(1200);
}

/**
 * The transcript's sign-in error, as the server writes it: `{ message, failure, fix }`. The default is
 * what `authFix("claude", "signed_out")` returned before the login command followed the CLI Realm runs; LIVE_AUTH_ERROR gives the
 * build's own, so an after shot shows what its server writes.
 */
const AUTH_ERROR = process.env.LIVE_AUTH_ERROR ? JSON.parse(process.env.LIVE_AUTH_ERROR) : {
  message: "Claude is not signed in. Uses your `claude` login — run `claude auth login` if sessions fail to authenticate.", failure: "auth",
  fix: { title: "Claude is not signed in", hint: "Uses your `claude` login — run `claude auth login` if sessions fail to authenticate.", command: "claude auth login" },
};

/** A short exchange, applied as the server would send it, so the session is docked without a turn. */
async function seedTranscript(id, withAuthError) {
  const now = Date.now();
  const events = [
    { type: "user_message", ts: now - 60_000, payload: { text: "Summarise the README in two lines.", attachments: [] } },
    { type: "assistant_text", ts: now - 55_000, payload: { messageId: "m1", text: "Realm is a local-first Mac workspace for running coding agents. Spaces hold sessions, files and connections side by side." } },
    ...(withAuthError ? [
      { type: "user_message", ts: now - 20_000, payload: { text: "Now list the open issues.", attachments: [] } },
      { type: "error", ts: now - 18_000, payload: AUTH_ERROR },
    ] : []),
  ];
  await ev(`(() => { const s = ${STORE}.getState(); ${JSON.stringify(events)}.forEach((event, i) => s.applySessionEvent({ sessionId: ${JSON.stringify(id)}, seq: i + 1, event })); return true; })()`);
  await sleep(600);
}

/** Back to signed out: the stub's marker off, and the card re-asked. */
async function reset() {
  signOutStub();
  await ev(`(() => { const s = ${STORE}.getState(); s.probeAgent("claude"); return true; })()`);
  await until(() => ev(`!!document.querySelector(".install-card, .onboarding-signin")`), 15_000, "the card back");
  await sleep(500);
}

async function film(label, act) {
  fs.mkdirSync(FRAMES, { recursive: true });
  fs.rmSync(path.join(FRAMES, label), { recursive: true, force: true });
  const frames = [];
  page.on("Page.screencastFrame", (f) => { frames.push(f); page.send("Page.screencastFrameAck", { sessionId: f.sessionId }).catch(() => {}); });
  await paintGround();
  await stub();
  await page.send("Page.startScreencast", { format: "jpeg", quality: 85, everyNthFrame: 1, maxWidth: W, maxHeight: H });
  await act();
  await sleep(1200);
  await page.send("Page.stopScreencast");
  await ev(`(() => { document.documentElement.style.background = ""; return true; })()`);
  const dir = path.join(FRAMES, label);
  fs.mkdirSync(dir, { recursive: true });
  const t0 = frames[0]?.metadata.timestamp ?? 0;
  frames.forEach((f, i) => fs.writeFileSync(path.join(dir, `f${String(i).padStart(4, "0")}.jpg`), Buffer.from(f.data, "base64")));
  fs.writeFileSync(path.join(dir, "times.json"), JSON.stringify(frames.map((f) => +(f.metadata.timestamp - t0).toFixed(3))));
  console.log(`FILM ${dir} ${frames.length} frames`);
}

const typeCode = (code) => ev(`(() => { const i = document.querySelector(".session-pane[data-visible] .account-signin-code"); if (!i) return false; i.focus();
  Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value").set.call(i, ${JSON.stringify(code)});
  i.dispatchEvent(new Event("input", { bubbles: true })); i.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true })); return true; })()`);
const signInState = () => ev(`${STORE}.getState().agentSignIns.claude?.state ?? null`);

try {
  await page.send("Emulation.setFocusEmulationEnabled", { enabled: true });
  await main.eval(`require("electron").BrowserWindow.getAllWindows()[0].setSize(${W}, ${H})`);
  await emulate();
  api = rpc(app.ports.server, await daemonToken(app.home));
  await api.ready;
  for (const [key, value] of Object.entries(LOOK)) await api.call("settings.set", { key, value });

  await setupLiveSpace(page, "Sandbox");
  await emulate();
  await ev(`window.realm?.motion?.set?.("off"), true`);
  const s = `${STORE}.getState()`;
  await ev(`(async () => { const s = ${s}; await s.setBackground("rain-boulevard"); await s.setGroundAlpha(55); await s.setPaneAlpha(0);
    await s.setFonts({ ui: "system", uiWeight: "medium", code: "bundled" }); await s.setBackgroundOriginal(false); await s.setLowPower(false); return true; })()`);
  const probe = await until(async () => (await api.call("agents.probe", { force: false })).find((p) => p.kind === "claude"), 30_000, "claude's probe");
  row("claude reads as installed and signed out", probe.available && probe.loggedIn === false, { reason: probe.reason, version: probe.version });

  /* ── First run's Ready screen ── */
  if (!BUNDLED && !FILM_ONLY) {
    const onReady = await until(() => ev(`!!document.querySelector("[data-onboarding-ready]")`), 20_000, "the ready screen").catch(() => false);
    row("setup with a signed-out Claude reaches the ready screen", onReady, {});
    if (onReady) {
      for (const l of LOOKS) {
        await look(l);
        const nested = await ev(`(() => { const d = document.querySelector(".onboarding-ready .composer-dock"); if (!d) return null; const t = getComputedStyle(d).transform; const b = d.getBoundingClientRect();
          return { transform: t, top: +b.top.toFixed(1), height: +b.height.toFixed(1) }; })()`);
        const greet = await box(".onboarding-ready > p");
        const card = await box(".onboarding-ready .install-card, .onboarding-signin");
        row(`${l.label} ready: what stands under the greeting`, card !== null, { nestedDock: nested, greeting: greet, card, text: await cardText(), buttons: await buttons() });
        await shoot(`${l.label}-ready-idle`, ".onboarding-ready");
      }
    }
    await api.call("settings.set", { key: "ui.onboardingPending", value: false }).catch(() => {});
  }
  // The Ready screen lasts until a reload; the rest is the ordinary window.
  await page.send("Page.reload", {});
  await sleep(1500);
  await until(() => ev(`!!document.querySelector(".app") && !document.querySelector("[data-onboarding-ready], .onboarding")`), 30_000, "the window after a reload");
  await emulate();

  /* ── Sessions: one hero (empty), one docked (a short exchange) ── */
  const [space] = await api.call("spaces.list", {});
  const mk = async (title) => { const { session } = await api.call("sessions.create", { spaceId: space.id, agentKind: "claude", model: "claude-opus-5-5", title, permissionMode: "default" });
    titles[session.id] = title; return session; };
  const hero = await mk("Plan the release notes");
  const docked = await mk("Read the README");
  await openSession(docked.id);
  await seedTranscript(docked.id, false);

  for (const l of FILM_ONLY ? [] : LOOKS) {
    await look(l);
    if (BUNDLED) break;
    /* Docked */
    await openSession(docked.id);
    await until(() => ev(`!!document.querySelector(".session-pane[data-composer='docked'] .install-card")`), 15_000, "the docked card");
    row(`${l.label} docked: the card`, true, { card: await box(".install-card"), dock: await box(".session-pane[data-composer='docked'] .install-card"), text: await cardText(), buttons: await buttons() });
    await shoot(`${l.label}-docked-idle`);
    /* Hero */
    await openSession(hero.id);
    await until(() => ev(`!!document.querySelector(".session-pane[data-composer='hero'] .install-card")`), 15_000, "the hero card");
    const heroCard = await box(".install-card");
    row(`${l.label} hero: the card`, true, { card: heroCard, text: await cardText(), buttons: await buttons() });
    await shoot(`${l.label}-hero-idle`);
    /* Check again: what the first frames after the press show. */
    fs.writeFileSync(SLOW, "");
    await press("Check again");
    await sleep(350);
    row(`${l.label} hero: right after Check again`, true, { buttons: await buttons() });
    await shoot(`${l.label}-hero-checking`);
    await until(async () => !(await buttons()).some((b) => b.startsWith("Checking")), 15_000, "the check done").catch(() => {});
    fs.rmSync(SLOW, { force: true });
    await sleep(600);
  }

  /* ── After only: every state of the in-place sign-in ── */
  if (!BUNDLED && await hasNew()) {
    for (const l of FILM_ONLY ? [] : LOOKS) {
      await look(l);
      await openSession(hero.id);
      await until(() => ev(`!!document.querySelector(".install-card")`), 15_000, "the card");
      const heroCard = await box(".install-card");
      // starting: held by applying the state, as the server's first broadcast does.
      await ev(`${s}.applyAgentSignIn({ id: "live-starting", kind: "claude", state: "starting", url: null, detail: null }), true`);
      row(`${l.label} starting`, (await cardText())?.includes("Opening the sign-in page"), { text: await cardText() });
      await shoot(`${l.label}-hero-starting`);
      await ev(`${s}.applyAgentSignIn({ id: "live-starting", kind: "claude", state: "browser", url: "https://claude.ai/oauth/authorize", detail: null }), true`);
      row(`${l.label} browser`, (await cardText())?.includes("in your browser"), { text: await cardText(), buttons: await buttons() });
      await shoot(`${l.label}-hero-browser`);
      await ev(`${s}.applyAgentSignIn({ id: "live-starting", kind: "claude", state: "cancelled", url: null, detail: null }), true`);
      await sleep(300);
      row(`${l.label} cancelled goes back to idle`, (await buttons()).includes("Sign in with Claude"), { buttons: await buttons() });
      // code: the real stub's login, through agentSignIn.start.
      await press("Sign in with Claude");
      await until(async () => (await signInState()) === "code", 20_000, "the code step");
      await sleep(300);
      row(`${l.label} code`, !!(await ev(`!!document.querySelector(".install-card .account-signin-code")`)), { text: await cardText(), buttons: await buttons() });
      await shoot(`${l.label}-hero-code`);
      // failed: a wrong code.
      await typeCode("WRONG-0000");
      await until(async () => (await signInState()) === "failed", 20_000, "failed");
      await sleep(300);
      const failedButtons = await buttons();
      row(`${l.label} failed: Try again and Use a terminal`, failedButtons.includes("Try again") && failedButtons.includes("Use a terminal"),
        { text: await cardText(), buttons: failedButtons, title: await ev(`document.querySelector(".install-failed")?.title ?? null`) });
      await shoot(`${l.label}-hero-failed`);
      // done: Try again, the right code, Checking…, then the prompter.
      await press("Try again");
      await until(async () => (await signInState()) === "code", 20_000, "the code step again");
      fs.writeFileSync(SLOW, "");
      await typeCode(CODE);
      await until(async () => (await signInState()) === "done", 20_000, "done");
      await sleep(250);
      row(`${l.label} done: Checking…`, (await buttons()).some((b) => b.startsWith("Checking")), { text: await cardText(), buttons: await buttons() });
      await shoot(`${l.label}-hero-done-checking`);
      fs.rmSync(SLOW, { force: true });
      await until(() => ev(`!document.querySelector(".install-card") && !!document.querySelector(".composer")`), 20_000, "the prompter back");
      await sleep(900);
      const prompter = await box(".composer");
      const pDock = await box(".session-pane > .composer-position > .composer-dock, .session-pane .composer-dock[data-layout='lifted']");
      row(`${l.label} hero: the prompter comes back where the card was`, Math.abs(prompter.left - heroCard.left) <= 1 && Math.abs(prompter.width - heroCard.width) <= 1,
        { card: heroCard, prompter, dock: pDock, dBottom: +(prompter.bottom - heroCard.bottom).toFixed(1) });
      await shoot(`${l.label}-hero-signed-in`, ".composer");
      // docked, signed in: the prompter's box there.
      await openSession(docked.id);
      await sleep(600);
      const dockedPrompter = await box(".composer");
      await reset();
      const dockedCard = await box(".install-card");
      row(`${l.label} docked: card vs prompter`, Math.abs(dockedPrompter.left - dockedCard.left) <= 1 && Math.abs(dockedPrompter.width - dockedCard.width) <= 1,
        { card: dockedCard, prompter: dockedPrompter, dBottom: +(dockedPrompter.bottom - dockedCard.bottom).toFixed(1) });
      // checking, on a slow stub.
      await openSession(hero.id);
      fs.writeFileSync(SLOW, "");
      await press("Check again");
      await sleep(400);
      const b = await buttons();
      row(`${l.label} checking: spinner, Checking…, disabled`, b.includes("Checking… (disabled)") && !!(await ev(`!!document.querySelector(".install-card .spinner, .install-card svg[class*=spin]")`)), { buttons: b });
      await shoot(`${l.label}-hero-checking-after`);
      await until(async () => !(await buttons()).some((x) => x.startsWith("Checking")), 15_000, "the check done");
      fs.rmSync(SLOW, { force: true });
      // missing: the stub gone from its path, one agent re-probed.
      fs.renameSync(claudeBin, `${claudeBin}.off`);
      await press("Check again");
      await until(async () => (await cardText())?.includes("isn’t installed"), 15_000, "missing");
      row(`${l.label} missing`, true, { text: await cardText(), buttons: await buttons() });
      await shoot(`${l.label}-hero-missing`);
      // installing: the job panel as the store holds it while an install runs.
      await ev(`(() => { const st = ${STORE}; st.setState({ cliStatus: st.getState().cliStatus.map((r) => r.kind === "claude" ? { ...r, action: "install", command: "npm install -g @anthropic-ai/claude-code" } : r),
        cliJobs: { ...st.getState().cliJobs, claude: { id: "live-job", kind: "claude", action: "install", command: "npm install -g @anthropic-ai/claude-code", state: "running", output: "added 12 packages in 3s\\n", error: null } } }); return true; })()`);
      await sleep(400);
      row(`${l.label} installing`, true, { text: await cardText(), buttons: await buttons() });
      await shoot(`${l.label}-hero-installing`);
      await ev(`(() => { const st = ${STORE}; const { claude: _, ...jobs } = st.getState().cliJobs; st.setState({ cliJobs: jobs }); return true; })()`);
      fs.renameSync(`${claudeBin}.off`, claudeBin);
      await ev(`${s}.refreshCliStatus(true).then(() => true)`);
      await reset();
    }

    /* ── The whole path, filmed: idle → Sign in → code → Continue → Checking… → the prompter ── */
    for (const l of [LOOKS[0], LOOKS[1]]) {
      await look(l);
      await openSession(hero.id);
      await reset();
      await film(`${l.label}`, async () => {
        await sleep(900);
        await press("Sign in with Claude");
        await until(async () => (await signInState()) === "code", 20_000, "code");
        await sleep(1200);
        for (let i = 1; i <= CODE.length; i++) {
          await ev(`(() => { const el = document.querySelector(".session-pane[data-visible] .account-signin-code"); el.focus(); Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value").set.call(el, ${JSON.stringify(CODE)}.slice(0, ${i}));
            el.dispatchEvent(new Event("input", { bubbles: true })); return true; })()`);
          await sleep(45);
        }
        await sleep(400);
        console.log("FILM typed", await ev(`document.querySelector(".session-pane[data-visible] .account-signin-code")?.value ?? null`), await signInState());
        await press("Continue");
        await until(async () => ["done", "failed"].includes(await signInState()), 10_000, "the CLI's answer")
          .catch(async () => console.log("FILM stuck", JSON.stringify(await ev(`${STORE}.getState().agentSignIns.claude`))));
        console.log("FILM after code", JSON.stringify(await ev(`${STORE}.getState().agentSignIns.claude`)));
        await until(() => ev(`!document.querySelector(".install-card") && !!document.querySelector(".composer")`), 20_000, "the prompter back");
        fs.rmSync(SLOW, { force: true });
      });
      await reset();
    }
  }

  /* ── 13b: Settings › Engines › Claude, and the transcript's sign-in error under the card ── */
  for (const l of FILM_ONLY ? [] : LOOKS) {
    await look(l);
    await openSession(docked.id);
    await seedTranscript(docked.id, true);
    await until(() => ev(`!!document.querySelector(".msg-error")`), 10_000, "the auth error").catch(() => {});
    const err = await ev(`(() => { const e = [...document.querySelectorAll(".msg-error")].at(-1); return e ? { text: e.textContent.replace(/\\s+/g, " ").trim(), command: !!e.querySelector(".install-cmd, code") } : null; })()`);
    row(`${l.label} transcript: the auth error`, err !== null, { error: err, card: await cardText() });
    await shoot(`${BUNDLED ? "bundled-" : ""}${l.label}-transcript-auth-error`, ".session-pane");
    await ev(`(() => { ${STORE}.getState().openSettingsPage("engines"); return true; })()`);
    await sleep(900);
    const opened = await ev(`(() => { const t = document.querySelector('.sp-engine[aria-label^="Claude:"]'); if (!t) return false; (t.querySelector("button") ?? t).click(); return true; })()`);
    await sleep(900);
    const sheet = await ev(`(() => { const sh = document.querySelector(".sheet, [role=dialog]"); return sh ? { text: sh.textContent.replace(/\\s+/g, " ").trim().slice(0, 900), commands: [...sh.querySelectorAll(".install-cmd code")].map((c) => c.textContent) } : null; })()`);
    row(`${l.label} Settings › Engines › Claude`, opened && sheet !== null, sheet);
    await shoot(`${BUNDLED ? "bundled-" : ""}${l.label}-engines-claude`, ".sheet, [role=dialog]");
    await page.send("Input.dispatchKeyEvent", { type: "keyDown", key: "Escape", code: "Escape", windowsVirtualKeyCode: 27 });
    await sleep(400);
    await ev(`(() => { ${STORE}.getState().closePageOverlay?.(); return true; })()`);
    await sleep(500);
  }
  row("only the stubs' marker files changed", BUNDLED || !fs.existsSync(path.join(os.homedir(), ".claude", "stub-live")), {});
} catch (err) {
  row("the check ran to the end", false, String(err?.stack ?? err));
  await app.screenshot(path.join(OUT, `${TAG}-failure.png`)).catch(() => {});
} finally {
  api?.close();
  await app.stop();
  fs.rmSync(fakeHome, { recursive: true, force: true });
}
