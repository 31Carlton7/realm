/**
 * Live check for first run in plain words: Get started's short path, and each agent card's state with
 * its details one fold down.
 *
 *   pnpm build && node apps/desktop/scripts/onboarding-plain-live.mjs
 *
 * Boots the built app quietly on a scratch home with stub `claude` (signed in) and `codex` (signed out)
 * binaries reached through REALM_CLAUDE_BIN / REALM_CODEX_BIN, so no real CLI, sign-in or home is
 * touched. Captures each step in Rosé Pine dark and One light. Rows and pictures go in LIVE_OUT.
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
const codexBin = stub("codex", `case "$1 $2" in
  "--version "*) echo "codex-cli 0.0.1";;
  "login status") if [ -f "$M" ]; then echo "Logged in using ChatGPT"; else echo "Not logged in"; exit 1; fi;;
  *) echo "stub codex: $*"; exit 1;;
esac`);

const LOOKS = [{ name: "rosepine-dark", mode: "dark", theme: "rosepine" }, { name: "one-light", mode: "light", theme: "one" }];
const STORE = `(() => { const el = document.querySelector('.onboarding-shell, .app'); const k = Object.keys(el).find((x) => x.startsWith('__reactFiber$'));
  for (let f = el[k]; f; f = f.return) { const v = f.memoizedProps?.value; if (v && typeof v.getState === 'function') return v; } return null; })()`;

const app = await launchLiveApp({
  name: "onboarding-plain", timeoutMs: 60_000,
  env: { REALM_CLAUDE_BIN: claudeBin, REALM_CODEX_BIN: codexBin, REALM_NO_LAYA_AUTO_INSTALL: "1" },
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
  for (const look of LOOKS) { await setLook(look); await shoot(`welcome-${look.name}`); }

  await advanceSetup(page, "welcome");
  await waitForSetup(page, "agent");
  const states = await until(async () => {
    const claude = await cardText("Claude Code"), codex = await cardText("Codex");
    return claude && codex && !claude.includes("Checking") && !codex.includes("Checking") ? { claude, codex } : null;
  }, 40_000, "both cards answered");
  row("Claude reads as signed in and Codex as installed but not signed in, in words",
    states.claude.includes("Signed in") && states.codex.includes("Installed, not signed in"), states);
  await ev(`(${card("Codex")}).querySelector('.agent-card-more').click()`);
  const details = await until(() => ev(`(${card("Codex")}).querySelector('dl')?.innerText ?? null`), 5_000, "Codex details");
  row("Codex's fold names its version, where it was found and its sign-in command",
    details.includes("codex-cli 0.0.1") && details.includes("codex login"), details);
  for (const look of LOOKS) { await setLook(look); await shoot(`agent-${look.name}`); }

  await advanceSetup(page, "agent");
  await waitForSetup(page, "space");
  for (const look of LOOKS) { await setLook(look); await shoot(`space-${look.name}`); }
  await advanceSetup(page, "space");
  const landed = await until(() => ev(`!!document.querySelector('[data-onboarding-ready] textarea')`), 30_000, "first composer").catch(() => false);
  row("Get started goes from Space straight into the new space", landed === true, landed);
  row("the stubs, not the real CLIs, were asked", !fs.existsSync(path.join(stubs, "codex-signed-in")), fs.readdirSync(stubs));
} catch (err) {
  row("ran to the end", false, String(err?.stack ?? err));
} finally {
  await app.stop();
  fs.rmSync(stubs, { recursive: true, force: true });
}
