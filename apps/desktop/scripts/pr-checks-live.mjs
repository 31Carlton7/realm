/**
 * Live check and captures for a pull request's checks in Code review (P2): the list walks a fake gh's
 * request from queued checks to running, one failed and all passed, and each step is shot in One
 * light, Rose Pine dark and Catppuccin dark under the owner's look.
 *
 *   pnpm build && LIVE_TAG=after LIVE_OUT_DIR=<dir> node apps/desktop/scripts/pr-checks-live.mjs
 *
 * The same script shoots the "before" build: rows it cannot find there are logged, not failed.
 */
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { launchLiveApp, sleep, until } from "./lib/live-app.mjs";
import { daemonToken, tokenProtocols } from "./lib/daemon-token.mjs";
import { setupLiveSpace } from "./lib/onboarding.mjs";
import { buildFixture } from "../../server/scripts/fixtures/code-review-fixture.mjs";

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../..");
const TAG = process.env.LIVE_TAG ?? "after";
const AFTER = TAG !== "before";
const OUT = process.env.LIVE_OUT_DIR ?? path.join(os.tmpdir(), "realm-pr-checks-live");
const FRAMES = path.join(OUT, `${TAG}-frames`);
fs.mkdirSync(FRAMES, { recursive: true });

const rows = [];
const row = (name, pass, observed) => {
  rows.push({ name, pass, observed });
  if (!pass && AFTER) process.exitCode = 1;
  console.log(`${pass ? "PASS" : "FAIL"} ${name} ${JSON.stringify(observed)}`);
  fs.writeFileSync(path.join(OUT, `${TAG}-results.json`), JSON.stringify(rows, null, 2));
};

/* The fake gh: the page's fixture with its owner's name stubbed, and request #42's checks scripted. */
const scratch = fs.mkdtempSync(path.join(os.tmpdir(), "realm-pr-checks-gh-"));
const fixturePath = path.join(scratch, "fixture.json");
const stepPath = path.join(scratch, "step");
const ghBin = path.join(scratch, "gh");
fs.writeFileSync(ghBin, `#!/bin/sh\nFAKE_GH_FIXTURE='${fixturePath}' FAKE_GH_STEP='${stepPath}' exec '${process.execPath}' '${path.join(repoRoot, "apps/server/scripts/fixtures/fake-gh.mjs")}' "$@"\n`);
fs.chmodSync(ghBin, 0o755);
const BASE = JSON.parse(JSON.stringify(buildFixture()).replaceAll("Carlton", "Ada").replaceAll("carlton", "ada"));

const iso = (ms) => new Date(ms).toISOString();
const run = (name, status, extra = {}) => ({ __typename: "CheckRun", name, workflowName: "CI", status, detailsUrl: `https://github.com/acme/widgets/actions/runs/${name}`, ...extra });
const queued = (name) => run(name, "QUEUED");
const running = (name, t) => run(name, "IN_PROGRESS", { startedAt: iso(t) });
const done = (name, conclusion, t, secs) => run(name, "COMPLETED", { conclusion, startedAt: iso(t), completedAt: iso(t + secs * 1000) });
const coverage = (state, t) => ({ __typename: "StatusContext", context: "coverage", state, createdAt: iso(t), targetUrl: "https://codecov.example/acme/widgets/42" });
/** The rollup at each step, timed from the moment the step is written. */
function rollup(step, now) {
  const ago = (s) => now - s * 1000;
  if (step === 0) return [queued("test"), queued("lint"), queued("build"), queued("typecheck"), queued("e2e"), queued("docs")];
  if (step === 1) return [running("test", ago(30)), queued("lint"), running("build", ago(72)), queued("typecheck"), queued("e2e"), queued("docs"), coverage("PENDING", ago(12))];
  if (step === 2) return [done("test", "SUCCESS", ago(200), 96), done("lint", "FAILURE", ago(200), 41), running("build", ago(190)), done("typecheck", "SUCCESS", ago(200), 58),
    queued("e2e"), done("docs", "SKIPPED", ago(200), 0), coverage("PENDING", ago(150))];
  return [done("test", "SUCCESS", ago(400), 96), done("lint", "SUCCESS", ago(150), 38), done("build", "SUCCESS", ago(390), 254), done("typecheck", "SUCCESS", ago(400), 58),
    done("e2e", "SUCCESS", ago(300), 187), done("docs", "SKIPPED", ago(400), 0), coverage("SUCCESS", ago(350))];
}
const KEY = "acme/widgets#42";
function writeStep(step) {
  const f = structuredClone(BASE);
  f.prs[KEY].view.statusCheckRollup = rollup(step, Date.now());
  f.prs[KEY].required = ["test", "build"];
  fs.writeFileSync(fixturePath, JSON.stringify(f));
  fs.writeFileSync(stepPath, String(step));
}
writeStep(0);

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
const fakeHome = fs.mkdtempSync(path.join(os.tmpdir(), "realm-pr-checks-home-"));
const app = await launchLiveApp({
  name: "pr-checks", inspect: true, timeoutMs: 60_000,
  args: ["--disable-renderer-backgrounding", "--disable-background-timer-throttling", "--disable-backgrounding-occluded-windows"],
  env: { HOME: fakeHome, REALM_FAKE_STANDS_IN: "claude,codex", REALM_GH_BIN: ghBin },
});
console.log("PORTS", JSON.stringify(app.ports));
const { page, main } = app;
const ev = (expr) => page.eval(expr);
const js = (v) => JSON.stringify(v);

const stub = () => ev(`(() => { const w = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
  for (let n; (n = w.nextNode());) n.nodeValue = n.nodeValue.replace(/[\\w.+-]+@[\\w-]+(?:\\.[\\w-]+)+/g, "ada@example.com").replace(/^[^\\n]*?[\\u2019']s (.*?Mac(?:Book)?(?: Pro| Air)?)/, "MacBook Pro")
    .replace(/\\/Users\\/[^/\\s]+/g, "/Users/ada").replace(/\\/home\\/[^/\\s]+/g, "/Users/ada");
  for (const em of document.querySelectorAll(".hero-greeting em")) em.textContent = "Ada";
  return true; })()`);

const paint = () => ev(`(() => { const r = document.documentElement; r.style.background = r.dataset.mode === "light" ? "#e9e9ec" : "#17181b"; return true; })()`);
const unpaint = () => ev(`(() => { document.documentElement.style.background = ""; return true; })()`);
async function shot(file, clip) {
  await paint();
  await stub();
  await app.screenshot(path.join(OUT, file), clip);
  await unpaint();
  console.log(`SHOT ${file}`);
}
/** The facts column, a little past its edges. */
const factsClip = () => ev(`(() => { const r = document.querySelector(".cr-facts").getBoundingClientRect(); const p = 24;
  return { x: Math.max(0, r.x - p), y: Math.max(0, r.y - p), width: r.width + 2 * p, height: Math.min(${H} - Math.max(0, r.y - p), r.height + 2 * p) }; })()`);

async function emulate() {
  await page.send("Emulation.setFocusEmulationEnabled", { enabled: true });
  await page.send("Emulation.setDeviceMetricsOverride", { width: W, height: H, deviceScaleFactor: 1, mobile: false });
  await page.send("Emulation.setEmulatedMedia", { features: [{ name: "prefers-reduced-transparency", value: "no-preference" }] });
  await ev(`(() => { const r = document.documentElement; const hold = () => r.removeAttribute('data-window-inactive');
    hold(); new MutationObserver(hold).observe(r, { attributes: true, attributeFilter: ['data-window-inactive'] }); return true; })()`);
}

const LOOK = { "ui.themeName.light": "one", "ui.themeName.dark": "rosepine", "ui.background": "rain-boulevard", "ui.groundAlpha": 55, "ui.paneAlpha": 0,
  "ui.backgroundOriginal": false, "ui.lowPower": false, "ui.fonts": { ui: "system", uiWeight: "medium", code: "bundled" }, "ui.sidebarWidth": 280,
  "ui.caret": { shape: "line", animation: "expand", glide: true, colour: "accent" } };
const THEMES = [["light", "one"], ["dark", "rosepine"], ["dark", "catppuccin"]];
let api;
async function theme(mode, name) {
  if (mode === "dark") await api.call("settings.set", { key: "ui.themeName.dark", value: name });
  await api.call("settings.set", { key: "ui.theme", value: mode });
  await until(() => ev(`document.documentElement.dataset.mode === ${js(mode)}`), 10_000, `${mode} mode`);
  await sleep(1000);
}

const TITLE = "Stream the tokenizer instead of buffering its input";
const openRequest = async (title) => {
  await ev(`(() => { [...document.querySelectorAll('.cr-row')].find((r) => r.querySelector('.cr-row-title')?.textContent === ${js(title)}).click(); return true; })()`);
  await until(() => ev(`document.querySelector('.cr-title')?.textContent === ${js(title)}`), 15_000, `request ${title}`);
  await sleep(400);
};
const openChecks = () => ev(`(() => { const t = document.querySelector('.cr-fact-toggle'); if (t && t.getAttribute('aria-expanded') !== 'true') t.click(); return !!t; })()`);
const summary = () => ev(`[...document.querySelectorAll('.cr-fact')].find((s) => s.textContent.startsWith('Checks'))?.querySelector('.cr-fact-line')?.textContent ?? null`);
const listed = () => ev(`[...document.querySelectorAll('.cr-check')].filter((li) => !li.closest('[inert]')).map((li) => (li.querySelector('.cr-check-name') ?? li).textContent + ' | ' + (li.querySelector('.cr-check-time')?.textContent ?? ''))`);

/** What the page shows for step `step` once the server has read it. The before build only reads a
 *  request again once its detail's 30 s hold is over and it is chosen anew. */
const EXPECT = ["0 of 6 checks passed · 6 running", "0 of 7 checks passed · 7 running", "1 failed · 3 running", "6 of 7 checks passed · 1 skipped"];
async function reach(step) {
  writeStep(step);
  if (AFTER) {
    await until(async () => (await summary()) === EXPECT[step], 30_000, `step ${step} live`).catch(() => {});
  } else {
    await sleep(31_000);
    await openRequest("Add a --json flag to the CLI").catch(() => {});
    await openRequest(TITLE);
  }
  await openChecks();
  await sleep(600);
  const seen = { summary: await summary(), rows: await listed() };
  row(`step ${step}: the page shows the step`, AFTER ? seen.summary === EXPECT[step] : true, seen);
  return seen;
}

try {
  await main.eval(`require("electron").BrowserWindow.getAllWindows()[0].setSize(${W}, ${H})`);
  await setupLiveSpace(page, "Atlas");
  api = rpc(app.ports.server, await daemonToken(app.home));
  await api.ready;
  for (const [key, value] of Object.entries(LOOK)) await api.call("settings.set", { key, value });
  await page.send("Page.reload", {});
  await sleep(3000);
  await emulate();
  await ev(`window.realm.motion.set("off")`);

  // A begun session, so pages wear the wall.
  const [space] = await api.call("spaces.list", {});
  const { session } = await api.call("sessions.create", { spaceId: space.id, agentKind: "claude", model: "claude-opus-5-5", title: "Tokenizer", permissionMode: "default" });
  await until(() => ev(`[...document.querySelectorAll('.item-list .item-row')].some((b) => b.textContent.includes("Tokenizer"))`), 20_000, "the session's row");
  await ev(`(() => { [...document.querySelectorAll('.item-list .item-row')].find((b) => b.textContent.includes("Tokenizer")).click(); return true; })()`);
  await api.call("sessions.send", { id: session.id, text: "Read the tokenizer.", attachments: [], mentions: [] });
  await sleep(1500);

  await ev(`(() => { const b = document.querySelector('.app-rail [aria-label="Changes"]'); if (b.getAttribute('aria-pressed') !== 'true') b.click(); return true; })()`);
  await until(() => ev(`document.querySelectorAll('.cr-row').length > 0`), 20_000, "the request list");
  await openRequest(TITLE);
  row("the window is not quiet", !(await ev(`document.documentElement.hasAttribute("data-quiet")`)), {});

  const names = ["queued", "running", "failed", "passed"];
  for (const step of [0, 1, 2, 3]) {
    await reach(step);
    if (step === 1 && AFTER) {
      // Two reads 2 s apart: a running check's time grows.
      const a = await listed(); await sleep(2000); const b = await listed();
      const t = (l) => l.find((x) => x.startsWith("build"))?.split(" | ")[1];
      const secs = (s) => { const m = /(?:(\d+)m )?(\d+)s/.exec(s ?? ""); return m ? Number(m[1] ?? 0) * 60 + Number(m[2]) : NaN; };
      row("a running check's time grows between two reads 2 s apart", secs(t(b)) - secs(t(a)) >= 2, { first: t(a), second: t(b) });
      fs.writeFileSync(path.join(OUT, `${TAG}-two-reads.json`), JSON.stringify({ first: a, second: b }, null, 2));
    }
    if (step === 2 && AFTER) {
      const order = (await listed()).map((l) => l.split(" | ")[0].split(" · ")[0]);
      row("failed, then running, then queued, then passed, then skipped", JSON.stringify(order) === JSON.stringify(["lint", "build", "coverage", "e2e", "test", "typecheck", "docs"]), order);
    }
    for (const [mode, name] of THEMES) {
      await theme(mode, name);
      await shot(`${TAG}-${mode}-${name}-${names[step]}.png`, await factsClip());
      if (step === 2 && name === "rosepine") await shot(`${TAG}-${mode}-${name}-page-${names[step]}.png`);
      if (step === 2) {
        // One row under the pointer: Log shows.
        const at = await ev(`(() => { const li = [...document.querySelectorAll('.cr-check')][0]; if (!li) return null; const r = li.getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2 }; })()`);
        if (at) {
          await page.send("Input.dispatchMouseEvent", { type: "mouseMoved", x: at.x, y: at.y });
          await sleep(400);
          const log = await ev(`(() => { const b = document.querySelector('.cr-check .cr-check-log'); return b ? getComputedStyle(b).opacity : null; })()`);
          if (AFTER) row(`${name}: Log shows on the hovered row`, log === "1", { opacity: log });
          await shot(`${TAG}-${mode}-${name}-hover.png`, await factsClip());
          await page.send("Input.dispatchMouseEvent", { type: "mouseMoved", x: 5, y: 5 });
        }
      }
      if (step === 3) {
        const more = await ev(`(() => { const b = [...document.querySelectorAll('.cr-facts button')].find((x) => /^Show all/.test(x.textContent)); if (!b) return null; const t = b.textContent; b.click(); return t; })()`);
        if (AFTER) row(`${name}: passed rows fold behind Show all`, more === "Show all 7", { more });
        if (more) {
          await sleep(500);
          await shot(`${TAG}-${mode}-${name}-showall.png`, await factsClip());
          await ev(`(() => { const b = [...document.querySelectorAll('.cr-facts button')].find((x) => x.textContent === "Show fewer"); b?.click(); return true; })()`);
          await sleep(400);
        }
      }
    }
  }

  // The list advancing through the fixture's steps, a frame each half second, in Rose Pine dark.
  if (AFTER) {
    await theme("dark", "rosepine");
    writeStep(0);
    await until(async () => (await summary()) === EXPECT[0], 75_000, "back to queued").catch(() => {});
    await openChecks();
    let frame = 0;
    const film = async (ms) => {
      const end = Date.now() + ms;
      while (Date.now() < end) {
        // A person watching moves the pointer now and then, so the window never goes idle (data-quiet).
        await page.send("Input.dispatchMouseEvent", { type: "mouseMoved", x: 900 + (frame % 2), y: 600 });
        await paint(); await stub();
        await app.screenshot(path.join(FRAMES, `f${String(frame++).padStart(3, "0")}.png`), await factsClip());
        await unpaint();
        await sleep(450);
      }
    };
    await film(2000);
    for (const step of [1, 2, 3]) {
      writeStep(step);
      const t0 = Date.now();
      while (Date.now() - t0 < 30_000 && (await summary()) !== EXPECT[step]) await film(1000);
      await openChecks();
      await film(3000);
    }
    row("filmed the steps", frame > 10, { frames: frame });
  }
  api.close();
} catch (err) {
  row("the check ran to the end", false, String(err?.stack ?? err));
  await app.screenshot(path.join(OUT, `${TAG}-failure.png`)).catch(() => {});
  if (!AFTER) process.exitCode = 1;
} finally {
  await app.stop();
  fs.rmSync(fakeHome, { recursive: true, force: true });
  fs.rmSync(scratch, { recursive: true, force: true });
}
