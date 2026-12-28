/**
 * Live check for first run in plain words: Get started's short path, and each agent card's state with
 * its details one fold down.
 *
 *   pnpm build && node apps/desktop/scripts/onboarding-plain-live.mjs
 *
 * Boots the built app quietly on a scratch home with a stub `claude` (signed in) reached through
 * REALM_CLAUDE_BIN, and no `codex` until Install runs a stub `npm` that writes one (signed out) where
 * REALM_CODEX_BIN points. The stub npm is first on PATH through a stub login shell, and holds the
 * install open until the check has its pictures. No real CLI, sign-in, package or home is touched.
 * It runs without the scripted agent, because under it Realm never asks the CLI's own account who is
 * signed in; CLAUDE_CONFIG_DIR and CODEX_HOME point into the scratch folder, so that account is a stub's.
 * Captures each step in Rosé Pine dark and One light. Rows and pictures go in LIVE_OUT.
 */
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { launchLiveApp, sleep, until } from "./lib/live-app.mjs";
import { advanceSetup, waitForSetup } from "./lib/onboarding.mjs";

const OUT = process.env.LIVE_OUT_DIR ?? process.env.LIVE_OUT ?? path.join(os.tmpdir(), "realm-onboarding-plain-live");
fs.mkdirSync(OUT, { recursive: true });
const js = JSON.stringify;
const rows = [];
const row = (name, pass, observed) => {
  rows.push({ name, pass, observed });
  if (!pass) process.exitCode = 1;
  console.log(`${pass ? "PASS" : "FAIL"} ${name} ${js(observed)}`);
  fs.writeFileSync(path.join(OUT, "results.json"), js(rows, null, 2));
};

const stubs = fs.mkdtempSync(path.join(os.tmpdir(), "realm-onboarding-plain-stubs-"));
const stub = (name, body) => {
  const file = path.join(stubs, name);
  fs.writeFileSync(file, `#!/bin/bash\nM="${stubs}/${name}-signed-in"\n${body}\n`);
  fs.chmodSync(file, 0o755);
  return file;
};
fs.writeFileSync(path.join(stubs, "claude-signed-in"), "");
const claudeBin = stub("claude", `case "$1 $2" in
  "--version "*) echo "2.1.999 (Claude Code)";;
  "auth status") if [ -f "$M" ]; then echo '{"loggedIn":true,"authMethod":"claude.ai","email":"sam@example.com"}'; else echo '{"loggedIn":false}'; exit 1; fi;;
  *) echo "stub claude: $*"; exit 0;;
esac`);
const codexBin = path.join(stubs, "codex");
const pendingCodex = stub("pending-codex", `case "$1 $2" in
  "--version "*) echo "codex-cli 0.0.1";;
  "login status") if [ -f "$M" ]; then echo "Logged in using ChatGPT"; else echo "Not logged in"; exit 1; fi;;
  "login ") echo "Starting local login server on http://localhost:1455."; echo "If your browser did not open, navigate to this URL to authenticate:"; echo ""
    echo "https://auth.openai.com/oauth/authorize?response_type=code&client_id=stub-live&redirect_uri=http%3A%2F%2Flocalhost%3A1455%2Fauth%2Fcallback&state=live"
    for i in $(seq 1 600); do [ -f "${stubs}/login-go" ] && break; sleep 0.1; done; touch "$M"
    echo '{"tokens":{"id_token":"eyJhbGciOiJub25lIn0.eyJlbWFpbCI6InJpbGV5QGV4YW1wbGUuY29tIiwiaHR0cHM6Ly9hcGkub3BlbmFpLmNvbS9hdXRoIjp7ImNoYXRncHRfcGxhbl90eXBlIjoicGx1cyJ9fQ.stub"}}' > "$CODEX_HOME/auth.json"; echo "Successfully logged in"; exit 0;;
  *) echo "stub codex: $*"; exit 1;;
esac`);
fs.mkdirSync(path.join(stubs, "bin"));
const go = path.join(stubs, "npm-go");
stub("bin/npm", `[ "$*" = "install -g @openai/codex" ] || { echo "stub npm: $*"; exit 1; }
touch "${stubs}/npm-ran"
echo "npm warn deprecated stub-dependency@1.0.0: kept for the picture"
for i in $(seq 1 600); do [ -f "${go}" ] && break; sleep 0.1; done
cp "${pendingCodex}" "${codexBin}"; sed -i.bak 's/pending-codex-signed-in/codex-signed-in/' "${codexBin}"
echo ""; echo "added 1 package in 3s"`);
/* main asks the login shell for PATH and puts its answer first, so the stub npm goes in through it. */
const shell = stub("bin/login-shell", `cmd="\${@: -1}"
export PATH="${stubs}/bin:$PATH"
exec /bin/bash --noprofile --norc -c "$cmd"`);

const LOOKS = [{ name: "rosepine-dark", mode: "dark", theme: "rosepine" }, { name: "one-light", mode: "light", theme: "one" }];
const STORE = `(() => { const el = document.querySelector('.onboarding-shell, .app'); const k = Object.keys(el).find((x) => x.startsWith('__reactFiber$'));
  for (let f = el[k]; f; f = f.return) { const v = f.memoizedProps?.value; if (v && typeof v.getState === 'function') return v; } return null; })()`;

fs.mkdirSync(path.join(stubs, "claude-config"));
fs.mkdirSync(path.join(stubs, "codex-home"));
const app = await launchLiveApp({
  name: "onboarding-plain", timeoutMs: 60_000, fakeAgent: false,
  env: { REALM_ENABLE_FAKE_AGENT: "", CLAUDE_CONFIG_DIR: path.join(stubs, "claude-config"), CODEX_HOME: path.join(stubs, "codex-home"), REALM_CLAUDE_BIN: claudeBin, REALM_CODEX_BIN: codexBin, REALM_NO_LAYA_AUTO_INSTALL: "1",
    SHELL: shell, PATH: `${path.join(stubs, "bin")}:${process.env.PATH}` },
  args: ["--disable-renderer-backgrounding", "--disable-background-timer-throttling", "--disable-backgrounding-occluded-windows"],
});
const { page } = app;
const ev = (expr) => page.eval(expr);

async function setLook(look) {
  await ev(`(async () => { const s = ${STORE}.getState(); await s.setThemeName(${js(look.mode)}, ${js(look.theme)}); await s.setThemePref(${js(look.mode)}); return true; })()`);
  await until(() => ev(`document.documentElement.dataset.mode === ${js(look.mode)} && document.documentElement.dataset.theme === ${js(look.theme)}`), 10_000, look.name);
  await sleep(700);
}

/** The window's material is not in the DOM, so a capture is laid over the theme's page colour. */
async function shoot(name) {
  const { r, g, b } = await ev(`(() => {
    const probe = document.createElement("div"); probe.style.background = "var(--page)"; document.body.append(probe);
    const colour = getComputedStyle(probe).backgroundColor; probe.remove();
    const ctx = Object.assign(document.createElement("canvas"), { width: 1, height: 1 }).getContext("2d");
    ctx.fillStyle = document.documentElement.dataset.mode === "light" ? "rgb(246 246 246)" : "rgb(30 30 30)"; ctx.fillRect(0, 0, 1, 1);
    ctx.fillStyle = colour; ctx.fillRect(0, 0, 1, 1);
    const [r, g, b] = ctx.getImageData(0, 0, 1, 1).data; return { r, g, b };
  })()`);
  await page.send("Emulation.setDefaultBackgroundColorOverride", { color: { r, g, b, a: 1 } });
  console.log(`SCREENSHOT ${await app.screenshot(path.join(OUT, `${name}.png`))}`);
}

const card = (name) => `[...document.querySelectorAll('.agent-card')].find((c) => c.querySelector('.row-copy strong')?.textContent === ${js(name)})`;
const cardText = (name) => ev(`(${card(name)})?.textContent ?? null`);

try {
  await page.send("Emulation.setFocusEmulationEnabled", { enabled: true });
  await page.send("Emulation.setDeviceMetricsOverride", { width: 1280, height: 820, deviceScaleFactor: 2, mobile: false });
  await waitForSetup(page, "welcome");
  const steps = await ev(`[...document.querySelectorAll('.onboarding-progress li')].map((li) => li.textContent)`);
  row("Get started lists only the steps it walks", js(steps) === js(["Welcome", "Agent", "Space", "Ready"]), steps);
  const ways = await ev(`[...document.querySelectorAll('.ob-controls button')].map((b) => b.textContent.trim())`);
  row("Welcome offers Set up myself beside Get started", ways.includes("Set up myself") && ways.some((w) => w.startsWith("Get started")), ways);
  for (const look of LOOKS) {
    await setLook(look);
    const page = await ev(`[document.documentElement.style.getPropertyValue("--page"), getComputedStyle(document.querySelector(".onboarding-shell")).getPropertyValue("--page")]`);
    row(`setup draws in the chosen theme (${look.name})`, !!page[0] && page[0].trim() === page[1].trim(), page);
    await shoot(`welcome-${look.name}`);
  }

  await advanceSetup(page, "welcome");
  await waitForSetup(page, "agent");
  const missing = await until(async () => {
    const claude = await cardText("Claude Code"), codex = await cardText("Codex");
    return claude && codex && !claude.includes("Checking") && !codex.includes("Checking") ? { claude, codex } : null;
  }, 40_000, "both cards answered");
  row("Claude reads as signed in and Codex as not on this Mac, with Install", missing.claude.includes("Signed in") && missing.codex.includes("Install Codex"), missing);
  const who = await until(async () => { const t = await cardText("Claude Code"); return t?.includes("Signed in as") ? t : null; }, 20_000, "Claude's account").catch(() => null);
  row("Claude's card names the account it is signed in with", !!who && who.includes("sam@example.com"), who ?? await cardText("Claude Code"));
  for (const look of LOOKS) { await setLook(look); await shoot(`agent-missing-${look.name}`); }

  await ev(`[...(${card("Codex")}).querySelectorAll('button')].find((b) => b.textContent.trim() === "Install Codex").click()`);
  await ev(`(${card("Codex")}).querySelector('.agent-card-more').click()`);
  const log = await until(() => ev(`(() => { const t = (${card("Codex")}).querySelector('.cli-job-output')?.textContent ?? ""; return t.includes("deprecated") ? t : null; })()`), 30_000, "npm's first line in the fold").catch(() => null);
  row("Install runs, and what npm prints is in the fold as it arrives", !!log && (await cardText("Codex")).includes("Installing Codex"), { log, ran: fs.existsSync(path.join(stubs, "npm-ran")) });
  const tail = await ev(`(${card("Codex")}).querySelector('.agent-card-tail')?.textContent ?? null`);
  row("with the log open, its line is not repeated above it", tail === null, tail);
  for (const look of LOOKS) { await setLook(look); await shoot(`agent-installing-${look.name}`); }
  fs.writeFileSync(go, "");

  const installed = await until(async () => { const t = await cardText("Codex"); return t?.includes("Installed, not signed in") ? t : null; }, 40_000, "Codex installed").catch(() => null);
  row("after the install, Codex reads as installed but not signed in", !!installed, installed ?? await cardText("Codex"));
  const details = await until(() => ev(`(${card("Codex")}).querySelector('.agent-card-details')?.innerText ?? null`), 5_000, "Codex details");
  row("Codex's fold names its version, its sign-in command and the install's log",
    details.includes("codex-cli 0.0.1") && details.includes("codex login") && details.includes("added 1 package"), details);
  for (const look of LOOKS) { await setLook(look); await shoot(`agent-installed-${look.name}`); }

  await ev(`(${card("Codex")}).querySelector('button[aria-label="Sign in with ChatGPT"]').click()`);
  const waiting = await until(() => ev(`document.querySelector('.onboarding[data-step="sign-in"]')?.innerText ?? null`), 20_000, "the sign-in step").catch(() => null);
  row("Sign in with ChatGPT runs Codex's login from inside Realm and waits on the browser", !!waiting && waiting.includes("Connect Codex"), waiting);
  for (const look of LOOKS) { await setLook(look); await shoot(`signin-waiting-${look.name}`); }
  fs.writeFileSync(path.join(stubs, "login-go"), "");
  const signedIn = await until(async () => { const t = await cardText("Codex"); return t?.includes("Signed in") ? t : null; }, 30_000, "Codex signed in").catch(() => null);
  row("when the login finishes, Codex's card says Signed in", !!signedIn, signedIn ?? await cardText("Codex"));
  const named = await until(async () => { const t = await cardText("Codex"); return t?.includes("Signed in as riley@example.com") ? t : null; }, 8_000, "Codex's account").catch(() => null);
  row("Codex names its account right after the sign-in, not after the old answer expires", !!named, named ?? await cardText("Codex"));
  await ev(`(() => { const c = ${card("Codex")}; const m = c.querySelector('.agent-card-more'); if (m.getAttribute('aria-expanded') === 'true') m.click(); return true; })()`);
  for (const look of LOOKS) { await setLook(look); await shoot(`agent-signed-in-${look.name}`); }

  await advanceSetup(page, "agent");
  await waitForSetup(page, "space");
  const plain = await ev(`({ swatches: !!document.querySelector('.ob-swatches'), fold: document.querySelector('.more-looks')?.getAttribute('aria-expanded') ?? null, hint: document.querySelector('.space-fields .ob-hint')?.textContent ?? null })`);
  row("Get started's space is a folder and a name, icon and colour one fold down", !plain.swatches && plain.fold === "false" && !!plain.hint, plain);
  for (const look of LOOKS) { await setLook(look); await shoot(`space-${look.name}`); }
  await ev(`document.querySelector('.more-looks').click()`);
  const open = await until(() => ev(`!!document.querySelector('.ob-swatches') && !!document.querySelector('.identity button')`), 5_000, "icon and colour").catch(() => false);
  row("the fold opens onto the icon and colour pickers", open === true, open);
  for (const look of LOOKS) { await setLook(look); await shoot(`space-looks-${look.name}`); }
  await advanceSetup(page, "space");
  const landed = await until(() => ev(`!!document.querySelector('[data-onboarding-ready] textarea')`), 30_000, "first composer").catch(() => false);
  row("Get started goes from Space straight into the new space", landed === true, landed);
  const asks = await ev(`[...document.querySelectorAll('[role=group][aria-label="First asks"] button')].map((b) => b.textContent)`);
  row("Ready offers three first asks under the prompter", asks.length === 3, asks);
  const steps2 = await ev(`[...document.querySelectorAll('.onboarding-progress li')].map((li) => li.textContent)`);
  row("Ready's sidebar lists only the steps Get started walked", js(steps2) === js(["Welcome", "Agent", "Space", "Ready"]), steps2);
  await ev(`document.querySelectorAll('[role=group][aria-label="First asks"] button')[2].click()`);
  const draft = await ev(`document.querySelector('[data-onboarding-ready] textarea').value`);
  row("an ask fills the prompter and sends nothing", draft === asks[2] && !(await ev(`!!document.querySelector('.msg-user')`)), draft);
  for (const look of LOOKS) { await setLook(look); await shoot(`ready-${look.name}`); }
  row("the stub npm did the install and the stub codex the sign-in", fs.existsSync(path.join(stubs, "npm-ran")) && fs.existsSync(path.join(stubs, "codex-signed-in")), fs.readdirSync(stubs));
} catch (err) {
  row("ran to the end", false, String(err?.stack ?? err));
} finally {
  await app.stop();
  fs.rmSync(stubs, { recursive: true, force: true });
}
