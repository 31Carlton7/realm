/**
 * Live check for first run's Pick your agent: one button adds an agent, signs it in and goes on.
 *
 *   pnpm build && node apps/desktop/scripts/agent-step-live.mjs
 *
 * Boots the built app quietly on a scratch home with stub CLIs only: a `claude` reached through
 * REALM_CLAUDE_BIN that is signed out and whose login asks for the page's code, and no `codex` until a
 * stub `npm` (first on PATH through a stub login shell) writes one, signed out, where REALM_CODEX_BIN
 * points. The stub npm prints a percent the way OpenAI's own download does, fails while `npm-fail`
 * exists, and holds the install open until the check has its picture; the stub codex's login fails while
 * `login-fail` exists and otherwise waits on a browser that never comes. No real CLI, install, sign-in,
 * browser page or home is touched.
 *
 * Walks: both cards' plain states → Set up Codex with the install failing → again, installing at 40% →
 * the sign-in failing → again, waiting for the browser → Cancel → Set up Claude Code, the page asking for
 * a code → the code in → setup goes on to Space by itself → Back shows Claude Ready. Each state is
 * pictured in One light and Atomize dark. Rows and pictures go in LIVE_OUT.
 */
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { launchLiveApp, sleep, until } from "./lib/live-app.mjs";
import { daemonToken, tokenProtocols } from "./lib/daemon-token.mjs";
import { advanceSetup, waitForSetup } from "./lib/onboarding.mjs";

const OUT = process.env.LIVE_OUT_DIR ?? process.env.LIVE_OUT ?? path.join(os.tmpdir(), "realm-agent-step-live");
fs.mkdirSync(OUT, { recursive: true });
const js = JSON.stringify;
const rows = [];
const row = (name, pass, observed) => {
  rows.push({ name, pass, observed });
  if (!pass) process.exitCode = 1;
  console.log(`${pass ? "PASS" : "FAIL"} ${name} ${js(observed)}`);
  fs.writeFileSync(path.join(OUT, "results.json"), js(rows, null, 2));
};

const stubs = fs.mkdtempSync(path.join(os.tmpdir(), "realm-agent-step-stubs-"));
const at = (name) => path.join(stubs, name);
const stub = (name, body) => {
  fs.writeFileSync(at(name), `#!/bin/bash\nM="${stubs}/${name}-signed-in"\n${body}\n`);
  fs.chmodSync(at(name), 0o755);
  return at(name);
};
const CODE = "LIVE-CODE-1234";
const claudeBin = stub("claude", `case "$1 $2" in
  "--version "*) echo "2.1.999 (Claude Code)";;
  "auth status") if [ -f "$M" ]; then echo '{"loggedIn":true,"authMethod":"claude.ai","email":"sam@example.com"}'; else echo '{"loggedIn":false}'; exit 1; fi;;
  "auth login") echo "Opening browser to sign in..."; echo "Browser didn't open? Use the url below to sign in:"; echo ""
    echo "https://claude.ai/oauth/authorize?code=true&client_id=stub-live&response_type=code&redirect_uri=https%3A%2F%2Fconsole.anthropic.com%2Foauth%2Fcode%2Fcallback&state=live"
    echo ""; printf "Paste code here if prompted > "; read -r code
    if [ "$code" = "${CODE}" ]; then touch "$M"; echo "Login successful."; exit 0; else echo "Invalid code: $code"; exit 1; fi;;
  *) echo "stub claude: $*"; exit 0;;
esac`);
const codexBin = at("codex");
const pendingCodex = stub("pending-codex", `case "$1 $2" in
  "--version "*) echo "codex-cli 0.0.1";;
  "login status") if [ -f "$M" ]; then echo "Logged in using ChatGPT"; else echo "Not logged in"; exit 1; fi;;
  "login ") [ -f "${stubs}/login-fail" ] && { echo "Error: stub login refused"; exit 1; }
    echo "Starting local login server on http://localhost:1455."; echo "If your browser did not open, navigate to this URL to authenticate:"; echo ""
    echo "https://auth.openai.com/oauth/authorize?response_type=code&client_id=stub-live&redirect_uri=http%3A%2F%2Flocalhost%3A1455%2Fauth%2Fcallback&state=live"
    for i in $(seq 1 1200); do sleep 0.1; done; exit 1;;
  *) echo "stub codex: $*"; exit 1;;
esac`);
fs.mkdirSync(at("bin"));
stub("bin/npm", `[ "$*" = "install -g @openai/codex" ] || { echo "stub npm: $*"; exit 1; }
echo run >> "${stubs}/npm-runs"
[ -f "${stubs}/npm-fail" ] && { echo "npm error code ECONNRESET"; exit 1; }
echo "Downloading Codex, 10%"; echo "Downloading Codex, 40%"
for i in $(seq 1 600); do [ -f "${stubs}/npm-go" ] && break; sleep 0.1; done
cp "${pendingCodex}" "${codexBin}"; sed -i.bak 's/pending-codex-signed-in/codex-signed-in/' "${codexBin}"
echo "added 1 package in 3s"`);
const shell = stub("bin/login-shell", `cmd="\${@: -1}"
export PATH="${stubs}/bin:$PATH"
exec /bin/bash --noprofile --norc -c "$cmd"`);
const npmRuns = () => (fs.existsSync(at("npm-runs")) ? fs.readFileSync(at("npm-runs"), "utf8").split("\n").filter(Boolean).length : 0);

/** The owner's dark theme, as their themes folder holds it. */
const ATOMIZE = {
  id: "atomize-color-theme", label: "Atomize", mode: "dark",
  seed: { bg: "#282c34", ink: "#abb2bf", accent: "#6494ed", green: "#43d08a", orange: "#e0c285", red: "#ff6347",
    syntax: { comment: "#5c6370", keyword: "#c678dd", string: "#98c379", number: "#d19a66", title: "#61afef", type: "#e5c07b", attr: "#e06c75" } },
  source: { file: "Atomize-color-theme.json", derived: [] },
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

const empty = fs.mkdtempSync(path.join(os.tmpdir(), "realm-agent-step-home-"));
fs.mkdirSync(path.join(empty, ".claude"));
fs.mkdirSync(path.join(empty, ".codex"));
const app = await launchLiveApp({
  name: "agent-step", timeoutMs: 60_000, fakeAgent: false,
  env: { REALM_ENABLE_FAKE_AGENT: "", HOME: empty, CLAUDE_CONFIG_DIR: path.join(empty, ".claude"), CODEX_HOME: path.join(empty, ".codex"),
    REALM_CLAUDE_BIN: claudeBin, REALM_CODEX_BIN: codexBin, REALM_NO_LAYA_AUTO_INSTALL: "1",
    SHELL: shell, PATH: `${at("bin")}:${process.env.PATH}` },
  args: ["--disable-renderer-backgrounding", "--disable-background-timer-throttling", "--disable-backgrounding-occluded-windows"],
});
const { page } = app;
const ev = (expr) => page.eval(expr);

const card = (name) => `[...document.querySelectorAll('.agent-card')].find((c) => c.querySelector('.row-copy strong')?.textContent === ${js(name)})`;
const status = (name) => ev(`(${card(name)})?.querySelector('.row-copy small')?.textContent ?? null`);
const primary = () => ev(`document.querySelector('.ob-controls button[type=submit]')?.textContent.replace("↵", "").trim() ?? null`);
const press = () => ev(`(document.querySelector('.ob-controls button[type=submit]').click(), true)`);
const pick = (name) => ev(`((${card(name)}).querySelector('input[type=radio]').click(), true)`);
const statusIs = (name, want, ms = 30_000) => until(async () => { const t = await status(name); return want.test(t ?? "") ? t : null; }, ms, `${name}: ${want}`).catch(() => null);
const signInText = () => ev(`document.querySelector('.onboarding[data-step="sign-in"]')?.innerText ?? null`);

let api = null;
async function picture(name) {
  for (const mode of ["light", "dark"]) {
    await api.call("settings.set", { key: "ui.theme", value: mode });
    await until(() => ev(`document.documentElement.dataset.mode === ${js(mode)}`), 10_000, mode);
    await sleep(700);
    console.log(`SCREENSHOT ${await app.screenshot(path.join(OUT, `${name}-${mode === "light" ? "one" : "atomize"}.png`))}`);
  }
}

try {
  await page.send("Emulation.setFocusEmulationEnabled", { enabled: true });
  await page.send("Emulation.setDeviceMetricsOverride", { width: 1400, height: 900, deviceScaleFactor: 2, mobile: false });
  api = rpc(app.ports.server, await until(() => daemonToken(app.home), 30_000, "daemon token"));
  await api.ready;
  fs.mkdirSync(path.join(app.home, "themes"), { recursive: true });
  fs.writeFileSync(path.join(app.home, "themes", "atomize-color-theme.json"), js(ATOMIZE));
  await api.call("settings.set", { key: "ui.themeName.light", value: "one" });
  await api.call("settings.set", { key: "ui.themeName.dark", value: "atomize-color-theme" });

  await advanceSetup(page, "welcome");
  await waitForSetup(page, "agent");
  const claude0 = await statusIs("Claude Code", /sign in/), codex0 = await statusIs("Codex", /add it/);
  row("Claude reads On this Mac, sign in to use it, and Codex Realm will add it for you", claude0 === "On this Mac, sign in to use it" && codex0 === "Realm will add it for you", { claude0, codex0 });
  row("neither card carries a button", !(await ev(`!!document.querySelector('.agent-card button')`)), null);
  await pick("Codex");
  const label = await until(async () => ((await primary()) === "Set up Codex" ? "Set up Codex" : null), 5_000, "Set up Codex").catch(() => primary());
  row("picking Codex makes the button say Set up Codex", label === "Set up Codex", label);
  await picture("1-missing");

  // The install fails: the plain sentence, no sign-in, and the button offers it again.
  fs.writeFileSync(at("npm-fail"), "");
  await press();
  const failed = await statusIs("Codex", /could not be added/);
  row("a failed install says Codex could not be added, in plain words", failed === "Codex could not be added. Check the internet connection and try again.", failed);
  const air = await ev(`(() => { const c = (${card("Codex")}).closest('.agent-card') ?? ${card("Codex")}, words = c.querySelector('.row-copy');
    const o = c.getBoundingClientRect(), i = words.getBoundingClientRect(); return { above: Math.round(i.top - o.top), below: Math.round(o.bottom - i.bottom), mark: !!c.querySelector('.agent-card-end .failed') }; })()`);
  row("…with room above and below its two lines, and the warning mark", air.above >= 12 && air.below >= 12 && air.mark, air);
  row("…shows nothing npm printed", !/ECONNRESET|npm/.test(await ev(`document.querySelector('.onboarding').innerText`)), null);
  row("…starts no sign-in and keeps Codex picked", !(await signInText()) && await ev(`(${card("Codex")}).querySelector('input').checked`), null);
  await picture("2-install-failed");

  // Again: installing, with the percent the install reports and nothing else.
  fs.rmSync(at("npm-fail"));
  await press();
  const adding = await statusIs("Codex", /^Adding Codex… 40%$/);
  row("the next press installs again, and the card says Adding Codex… 40%", adding === "Adding Codex… 40%", adding ?? await status("Codex"));
  const disabled = await ev(`document.querySelector('.ob-controls button[type=submit]').disabled`);
  await press();
  await sleep(500);
  row("a second press while it works does nothing", disabled && npmRuns() === 2, { disabled, runs: npmRuns() });
  await picture("3-installing");

  // Added: the same press signs in, and this sign-in fails.
  fs.writeFileSync(at("login-fail"), "");
  fs.writeFileSync(at("npm-go"), "");
  const signFailed = await statusIs("Codex", /didn’t finish/, 60_000);
  row("added, the same press runs the sign-in, which failing says The sign-in didn’t finish", signFailed === "The sign-in didn’t finish. Try again.", signFailed ?? await status("Codex"));
  row("…with nothing the CLI said on screen", !/stub login refused/.test(await ev(`document.body.innerText`)), null);
  await picture("4-signin-failed");

  // Again: Codex is not installed twice; the browser card waits.
  fs.rmSync(at("login-fail"));
  await press();
  const waiting = await until(async () => { const t = await signInText(); return t?.includes("Waiting for browser") ? t : null; }, 30_000, "waiting for the browser").catch(signInText);
  row("the next press signs in again, waiting on the browser", !!waiting && waiting.includes("Connect Codex") && waiting.includes("Waiting for browser"), waiting);
  row("…without adding Codex again", npmRuns() === 2, npmRuns());
  row("…with no field for a code until the page gives one", !(await ev(`!!document.querySelector('.agent-code')`)), null);
  await picture("5-waiting-browser");
  await ev(`([...document.querySelectorAll('.browser-actions button')].find((b) => b.textContent.trim() === "Cancel").click(), true)`);
  const back = await until(async () => ((await ev(`document.querySelector('.onboarding')?.dataset.step`)) === "agent" ? true : null), 15_000, "Cancel").catch(() => false);
  row("Cancel goes back to the cards, still on Pick your agent", back === true, await ev(`document.querySelector('.onboarding')?.dataset.step`));

  // Claude: the page asks for its code, the code goes in, and setup goes on by itself.
  await pick("Claude Code");
  await press();
  const asking = await until(async () => (await ev(`!!document.querySelector('.agent-code')`)) || null, 30_000, "the code field").catch(() => false);
  row("Set up Claude Code waits on the browser and shows a field for the code the page gives", asking === true, await signInText());
  await picture("6-code-asked");
  await ev(`(() => { const i = document.querySelector('.agent-code'); i.focus();
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value").set.call(i, ${js(CODE)});
    i.dispatchEvent(new Event("input", { bubbles: true })); i.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true })); return true; })()`);
  const onSpace = await waitForSetup(page, "space").then(() => true, () => false);
  row("when the sign-in finishes, setup goes on to Space with no second press", onSpace, await ev(`document.querySelector('.onboarding')?.dataset.step ?? null`));

  await ev(`([...document.querySelectorAll('.ob-controls button')].find((b) => b.textContent.trim() === "Back").click(), true)`);
  await waitForSetup(page, "agent");
  const ready = await statusIs("Claude Code", /^Ready$/);
  row("Back on Pick your agent, Claude reads Ready and the button says Continue", ready === "Ready" && (await primary()) === "Continue", { ready, button: await primary() });
  await picture("7-ready");
  row("only the stubs were run", fs.existsSync(at("claude-signed-in")) && npmRuns() === 2, fs.readdirSync(stubs));
} catch (err) {
  row("ran to the end", false, String(err?.stack ?? err));
} finally {
  api?.close();
  await app.stop();
  fs.rmSync(stubs, { recursive: true, force: true });
  fs.rmSync(empty, { recursive: true, force: true });
}
