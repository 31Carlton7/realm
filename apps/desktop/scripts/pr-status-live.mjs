/**
 * Live check and captures for the pull request row in the Changes pane.
 *
 *   pnpm build && node apps/desktop/scripts/pr-status-live.mjs
 *
 * Boots the built app quietly on a scratch home with the scripted agent and a FAKE gh (`REALM_GH_BIN`
 * → apps/server/scripts/fixtures/fake-gh.mjs), so nothing here reaches GitHub. The space's folder is
 * a git repository whose "origin" is a bare repository on disk, addressed as
 * https://github.com/acme/demo.git and rewritten to the bare one by `url.<bare>.insteadOf`. On a
 * worktree with one edited file it stages, types a message and presses Commit, push & PR, which
 * opens acme/demo#1072. The fixture then walks the request from queued checks to merged:
 *
 *   0. right after the ship: three checks queued;
 *   1. running;
 *   2. one failed;
 *   3. merged.
 *
 * and the Changes pane is shot at each, in Rosé Pine and Catppuccin dark, with steps 0 and 3 in One
 * light, plus the row under the pointer, its ⋯ menu (drawn in the app, REALM_HTML_MENUS) and a narrow
 * pane, where the checks' trailing clause must drop before the title is cut. With LIVE_FILM=1 the
 * ship and the four steps are also filmed (frames under LIVE_OUT_DIR/frames).
 *
 * LIVE_TAG=before runs the same walk on a build without the row and only shoots it.
 */
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { launchLiveApp, repoRoot, sleep, until } from "./lib/live-app.mjs";
import { daemonToken, tokenProtocols } from "./lib/daemon-token.mjs";
import { setupLiveSpace } from "./lib/onboarding.mjs";

const OUT = process.env.LIVE_OUT_DIR ?? process.env.LIVE_OUT ?? path.join(os.tmpdir(), "realm-pr-status-live");
const TAG = process.env.LIVE_TAG ?? "after";
const BEFORE = TAG === "before";
const FILM = process.env.LIVE_FILM === "1";
fs.mkdirSync(OUT, { recursive: true });

const rows = [];
const row = (name, pass, observed) => {
  rows.push({ name, pass, observed });
  if (!pass && !BEFORE) process.exitCode = 1;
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

/* ── The fake gh: acme/demo#1072, opened by the ship and walked through four readings ── */
const work = fs.mkdtempSync(path.join(os.tmpdir(), "realm-pr-status-work-"));
const fakeHome = fs.mkdtempSync(path.join(os.tmpdir(), "realm-pr-status-home-"));
const BRANCH_TITLE = "Make light mode light, so the window follows the theme and shows less of the desktop";
const REF = { owner: "acme", repo: "demo", number: 1072 };
const URL_ = "https://github.com/acme/demo/pull/1072";
const REMOTE = "https://github.com/acme/demo.git";
const iso = (msAgo) => new Date(Date.now() - msAgo).toISOString();
const run = (name, status, conclusion, startedAgo, doneAgo) => ({ __typename: "CheckRun", name, workflowName: "CI", status, conclusion,
  startedAt: startedAgo === null ? null : iso(startedAgo), completedAt: doneAgo === null ? null : iso(doneAgo), detailsUrl: `https://github.com/acme/demo/actions/runs/${name}` });
const view = (branch) => ({
  number: REF.number, title: BRANCH_TITLE, body: "", url: URL_, state: "OPEN", isDraft: false, author: { login: "ada", name: "Ada" },
  createdAt: iso(60_000), updatedAt: iso(30_000), baseRefName: "main", headRefName: branch, headRefOid: "a".repeat(40),
  headRepositoryOwner: { login: "acme" }, additions: 1, deletions: 1, changedFiles: 1, mergeable: "MERGEABLE", mergeStateStatus: "BLOCKED",
  reviewDecision: "REVIEW_REQUIRED", reviewRequests: [], latestReviews: [], comments: [], mergedAt: null, mergedBy: null, autoMergeRequest: null,
  statusCheckRollup: [],
});
const STEPS = [
  { statusCheckRollup: [run("test", "QUEUED", "", null, null), run("lint", "QUEUED", "", null, null), run("build", "QUEUED", "", null, null)] },
  { statusCheckRollup: [run("lint", "COMPLETED", "SUCCESS", 70_000, 40_000), run("test", "IN_PROGRESS", "", 72_000, null), run("build", "IN_PROGRESS", "", 60_000, null)] },
  { statusCheckRollup: [run("lint", "COMPLETED", "SUCCESS", 70_000, 40_000), run("test", "COMPLETED", "FAILURE", 72_000, 10_000), run("build", "COMPLETED", "SUCCESS", 60_000, 5_000)] },
  { state: "MERGED", mergedAt: iso(120_000), mergedBy: { login: "octo" }, mergeStateStatus: "CLEAN", reviewDecision: "APPROVED",
    statusCheckRollup: [run("lint", "COMPLETED", "SUCCESS", 70_000, 40_000), run("test", "COMPLETED", "SUCCESS", 72_000, 10_000), run("build", "COMPLETED", "SUCCESS", 60_000, 5_000)] },
];
const ghDir = path.join(work, "gh");
fs.mkdirSync(ghDir, { recursive: true });
const fixturePath = path.join(ghDir, "fixture.json");
const ghLog = path.join(ghDir, "calls.jsonl");
const stepFile = path.join(ghDir, "step");
fs.writeFileSync(stepFile, "0");
const ghBin = path.join(ghDir, "gh");
fs.writeFileSync(ghBin, `#!/bin/sh\nFAKE_GH_FIXTURE='${fixturePath}' FAKE_GH_LOG='${ghLog}' FAKE_GH_STEP='${stepFile}' exec '${process.execPath}' '${path.join(repoRoot, "apps/server/scripts/fixtures/fake-gh.mjs")}' "$@"\n`);
fs.chmodSync(ghBin, 0o755);
const writeFixture = (branch) => fs.writeFileSync(fixturePath, JSON.stringify({
  auth: "ready", user: { login: "ada" }, sections: {}, opens: { [branch]: URL_ },
  prs: { "acme/demo#1072": { node: {}, view: view(branch), files: [], steps: STEPS } },
}));
writeFixture("none");

const git = (cwd, ...args) => execFileSync("git", args, { cwd, encoding: "utf8", env: { ...process.env, HOME: fakeHome, GIT_CONFIG_NOSYSTEM: "1" } }).trim();

const W = 1440, H = 900;
const app = await launchLiveApp({
  name: "pr-status", inspect: true, timeoutMs: 60_000,
  args: ["--disable-renderer-backgrounding", "--disable-background-timer-throttling", "--disable-backgrounding-occluded-windows"],
  env: { HOME: fakeHome, REALM_FAKE_STANDS_IN: "claude,codex", REALM_HTML_MENUS: "1", REALM_GH_BIN: ghBin },
});
console.log("PORTS", JSON.stringify(app.ports));
const { page, main } = app;
const ev = (expr) => page.eval(expr);
const js = (v) => JSON.stringify(v);

const STORE = `(() => { const el = document.querySelector('.app'); const k = Object.keys(el).find((x) => x.startsWith('__reactFiber$'));
  for (let f = el[k]; f; f = f.return) { const v = f.memoizedProps?.value; if (v && typeof v.getState === 'function') return v; } return null; })()`;

const stub = () => ev(`(() => { const w = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
  for (let n; (n = w.nextNode());) n.nodeValue = n.nodeValue.replace(/[\\w.+-]+@[\\w-]+(?:\\.[\\w-]+)+/g, "ada@example.com").replace(/^[^\\n]*?[\\u2019']s (.*?Mac(?:Book)?(?: Pro| Air)?)/, "MacBook Pro")
    .replace(/\\/Users\\/[^/\\s]+/g, "/Users/ada").replace(/\\/home\\/[^/\\s]+/g, "/Users/ada");
  const g = document.querySelector(".hero-greeting em"); if (g) g.textContent = "Ada";
  return true; })()`);

const paintGround = () => ev(`(() => { const r = document.documentElement; r.style.background = r.dataset.mode === "light" ? "#e9e9ec" : "#17181b"; return true; })()`);
async function shot(name) {
  await paintGround();
  await stub();
  const file = path.join(OUT, `${TAG}-${name}.png`);
  await app.screenshot(file);
  await ev(`(() => { document.documentElement.style.background = ""; return true; })()`);
  console.log(`SHOT ${path.basename(file)}`);
}

async function emulate() {
  await page.send("Emulation.setFocusEmulationEnabled", { enabled: true });
  await page.send("Emulation.setDeviceMetricsOverride", { width: W, height: H, deviceScaleFactor: 1, mobile: false });
  await page.send("Emulation.setEmulatedMedia", { features: [{ name: "prefers-reduced-transparency", value: "no-preference" }] });
  await ev(`(() => { const r = document.documentElement; r.removeAttribute("data-window-inactive");
    new MutationObserver(() => r.removeAttribute("data-window-inactive")).observe(r, { attributes: true, attributeFilter: ["data-window-inactive"] }); return true; })()`);
}

const THEMES = { light: ["light", "one"], rosepine: ["dark", "rosepine"], catppuccin: ["dark", "catppuccin"] };
let api;
async function theme(which) {
  const [mode, name] = THEMES[which];
  await api.call("settings.set", { key: `ui.themeName.${mode}`, value: name });
  await api.call("settings.set", { key: "ui.theme", value: mode });
  await until(() => ev(`document.documentElement.dataset.mode === ${js(mode)} && document.documentElement.dataset.theme === ${js(name)}`), 10_000, `${which}`);
  await sleep(1000);
}

const PHRASE = ["0 of 3 checks passed · 3 running", "1 of 3 checks passed · 2 running", "1 of 3 checks failed", "Merged by @octo · 2m ago"];
const rowState = () => ev(`(() => { const r = document.querySelector(".diff-pane .pr-row"); const open = r?.querySelector(".pr-row-open");
  const report = document.querySelector(".diff-pane .ship-report")?.textContent ?? null;
  return { row: !!r, label: open?.getAttribute("aria-label") ?? null, text: open?.textContent ?? null, report }; })()`);

/** Puts the fixture on `n` and has the server read it now: a new holder is read at once. */
async function step(n) {
  fs.writeFileSync(stepFile, String(n));
  await api.call("codeReview.watch", { ref: REF, holder: `live:${n}:${Date.now()}` }).then(() => {}, () => {});
  if (!BEFORE) await until(async () => ((await rowState()).label ?? "").endsWith(PHRASE[n]), 15_000, `step ${n}`).catch(() => {});
  await sleep(600);
}

let frames = null;
async function filmStart() {
  frames = [];
  page.on?.("Page.screencastFrame", (f) => { frames?.push(f); page.send("Page.screencastFrameAck", { sessionId: f.sessionId }).catch(() => {}); });
  await paintGround();
  await stub();
  await page.send("Page.startScreencast", { format: "jpeg", quality: 85, everyNthFrame: 2 });
}
async function filmStop() {
  await page.send("Page.stopScreencast");
  const dir = path.join(OUT, "frames");
  fs.mkdirSync(dir, { recursive: true });
  const t0 = frames[0]?.metadata.timestamp ?? 0;
  frames.forEach((f, i) => fs.writeFileSync(path.join(dir, `${TAG}-f${String(i).padStart(4, "0")}.jpg`), Buffer.from(f.data, "base64")));
  fs.writeFileSync(path.join(dir, `${TAG}-times.json`), JSON.stringify(frames.map((f) => f.metadata.timestamp - t0)));
  console.log(`FILM ${frames.length} frames`);
  frames = null;
}

try {
  await page.send("Emulation.setFocusEmulationEnabled", { enabled: true });
  await main.eval(`require("electron").BrowserWindow.getAllWindows()[0].setSize(${W}, ${H})`);
  await setupLiveSpace(page, "Atlas");
  api = rpc(app.ports.server, await daemonToken(app.home));
  await api.ready;

  const LOOK = { "ui.themeName.light": "one", "ui.themeName.dark": "rosepine", "ui.background": "rain-boulevard", "ui.groundAlpha": 55, "ui.paneAlpha": 0,
    "ui.backgroundOriginal": false, "ui.lowPower": false, "ui.fonts": { ui: "system", uiWeight: "medium", code: "bundled" }, "ui.sidebarWidth": 280,
    "ui.caret": { shape: "line", animation: "expand", glide: true, colour: "accent" } };
  for (const [key, value] of Object.entries(LOOK)) await api.call("settings.set", { key, value });
  await page.send("Page.reload", {});
  await until(() => ev(`!!document.querySelector('.app')`), 30_000, "the app after the reload");
  await emulate();
  await ev(`window.realm.motion.set("off")`);
  await until(() => ev(`!matchMedia("(prefers-reduced-motion: reduce)").matches`), 10_000, "motion on");

  /* The space's folder as a repository with an origin on GitHub's address, pushed to a bare one. */
  const [space] = await api.call("spaces.list", {});
  const repo = space.folderPath;
  const bare = path.join(work, "origin.git");
  execFileSync("git", ["init", "--bare", "-b", "main", bare]);
  git(repo, "init", "-b", "main");
  git(repo, "config", "user.email", "ada@example.com");
  git(repo, "config", "user.name", "Ada");
  git(repo, "config", "commit.gpgsign", "false");
  git(repo, "config", `url.${bare}.insteadOf`, REMOTE);
  fs.writeFileSync(path.join(repo, "theme.ts"), "export const light = { ground: \"#e9e9ec\" };\n");
  git(repo, "add", ".");
  git(repo, "commit", "-m", "init");
  git(repo, "remote", "add", "origin", REMOTE);
  git(repo, "push", "-u", "origin", "main");

  const env = await api.call("environments.createWorktree", { spaceId: space.id, title: "light mode" });
  const branch = git(env.path, "rev-parse", "--abbrev-ref", "HEAD");
  git(env.path, "push", "-u", "origin", branch);
  writeFixture(branch);
  fs.writeFileSync(path.join(env.path, "theme.ts"), "export const light = { ground: \"#ffffff\", follows: \"theme\" };\n");
  row("the worktree pushes to the bare origin through GitHub's address", git(env.path, "config", "remote.origin.url") === REMOTE, { branch });

  /* A begun session on that worktree, for the wall, and its Changes pane beside it. */
  await api.call("agents.probe", { force: false });
  const TITLE = "Light mode";
  const { session } = await api.call("sessions.create", { spaceId: space.id, agentKind: "claude", model: "claude-opus-5-5", environmentId: env.id, title: TITLE, permissionMode: "default" });
  await until(() => ev(`[...document.querySelectorAll('.item-list .item-row')].some((b) => b.textContent.includes(${js(TITLE)}))`), 20_000, "the session's row");
  await ev(`(() => { [...document.querySelectorAll('.item-list .item-row')].find((b) => b.textContent.includes(${js(TITLE)})).click(); return true; })()`);
  await sleep(800);
  await api.call("sessions.send", { id: session.id, text: "Make light mode light.", attachments: [], mentions: [] });
  await until(() => ev(`!!document.querySelector('canvas.hero-backdrop[data-wall][data-drawn]:not([hidden])')`), 20_000, "the wall").catch(() => {});
  await ev(`(async () => { await ${STORE}.getState().openDiff(${js(env.id)}); return true; })()`);
  await until(() => ev(`!!document.querySelector('.diff-pane .commit-message')`), 15_000, "the Changes pane");
  await until(() => ev(`[...document.querySelectorAll('.diff-pane button')].some((b) => b.textContent.trim() === "Stage all")`), 15_000, "Stage all");
  await sleep(500);
  row("no row before the branch has a request", !(await rowState()).row, await rowState());

  await theme("rosepine");
  await ev(`(() => { [...document.querySelectorAll('.diff-pane button')].find((b) => b.textContent.trim() === "Stage all").click(); return true; })()`);
  await until(() => ev(`!!document.querySelector('.diff-pane .btn.primary') && document.querySelector('.diff-pane .diff-staged-count').textContent.includes("1 staged")`), 10_000, "staged");
  await ev(`(() => { const t = document.querySelector('.diff-pane .commit-message');
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value").set.call(t, ${js(BRANCH_TITLE)});
    t.dispatchEvent(new Event("input", { bubbles: true })); return true; })()`);
  await sleep(300);

  /* The ship, filmed through to merged in Rosé Pine. */
  if (FILM) await filmStart();
  await ev(`(() => { document.querySelector('.diff-pane .btn.primary').click(); return true; })()`);
  await until(async () => (await rowState()).report !== null, 20_000, "the ship's report");
  if (!BEFORE) await until(async () => (await rowState()).row, 15_000, "the row").catch(() => {});
  await sleep(1500);
  const shipped = await rowState();
  const created = fs.readFileSync(ghLog, "utf8").includes('"create"');
  row("the ship opened the request through gh pr create", created, { report: shipped.report });
  row("after the ship, the row stands where the URL was", shipped.row && !/https?:/.test(shipped.report ?? "") && !/Opened/.test(shipped.report ?? ""), shipped);
  row("the row names the request by number and title", (shipped.text ?? "").includes("#1072") && (shipped.text ?? "").includes("Make light mode light"), shipped.text);
  if (FILM) {
    for (const n of [1, 2, 3]) { await step(n); await sleep(1200); }
    await filmStop();
  }

  /* Stills at each step: every step in both darks, the first and last in light. */
  for (const n of [0, 1, 2, 3]) {
    await step(n);
    const s = await rowState();
    if (!BEFORE) row(`step ${n}: the checks say "${PHRASE[n]}"`, (s.label ?? "").endsWith(PHRASE[n]), s.label);
    const passes = n === 0 || n === 3 ? ["light", "rosepine", "catppuccin"] : ["rosepine", "catppuccin"];
    for (const t of passes) {
      await theme(t);
      await shot(`${THEMES[t][0]}-${THEMES[t][1]}-changes-step${n}`);
    }
    if (!BEFORE && n === 3) {
      const merged = await ev(`(() => { const m = document.querySelector(".diff-pane .pr-row-mark"); return { state: m?.dataset.state, colour: m ? getComputedStyle(m).color : null,
        green: getComputedStyle(document.documentElement).getPropertyValue("--green").trim() }; })()`);
      row("merged wears the done green", merged.state === "merged", merged);
    }
  }
  if (BEFORE) throw null;

  /* Under the pointer, in light and dark, at step 1. */
  await step(1);
  for (const t of ["light", "rosepine"]) {
    await theme(t);
    const at = await ev(`(() => { const b = document.querySelector(".diff-pane .pr-row-open").getBoundingClientRect(); return { x: b.left + b.width / 3, y: b.top + b.height / 2 }; })()`);
    await page.send("Input.dispatchMouseEvent", { type: "mouseMoved", x: at.x, y: at.y });
    await sleep(400);
    const lit = await ev(`getComputedStyle(document.querySelector(".diff-pane .pr-row-open")).backgroundColor`);
    row(`${t}: the row lightens under the pointer`, lit !== "rgba(0, 0, 0, 0)", lit);
    await shot(`${THEMES[t][0]}-${THEMES[t][1]}-changes-hover`);
    await page.send("Input.dispatchMouseEvent", { type: "mouseMoved", x: 5, y: 5 });
  }

  /* The ⋯ menu, drawn in the app for the capture. */
  await theme("rosepine");
  await ev(`(() => { document.querySelector('.diff-pane [aria-label="More for #1072"]').click(); return true; })()`);
  await until(() => ev(`document.querySelectorAll('[role="menuitem"]').length >= 3`), 5_000, "the menu");
  const items = await ev(`[...document.querySelectorAll('[role="menuitem"]')].map((e) => e.textContent.trim())`);
  row("the menu offers Open on GitHub, Copy link and Open in Code review", JSON.stringify(items) === JSON.stringify(["Open on GitHub", "Copy link", "Open in Code review"]), items);
  await shot("dark-rosepine-changes-menu");
  await page.send("Input.dispatchKeyEvent", { type: "keyDown", key: "Escape", code: "Escape", windowsVirtualKeyCode: 27 });
  await sleep(400);

  /* Narrow: the clause after "·" goes whole before the title loses a letter. A wide window first, so
     the sweep starts where the whole row fits. */
  await page.send("Emulation.setDeviceMetricsOverride", { width: 3200, height: H, deviceScaleFactor: 1, mobile: false });
  await sleep(600);
  const sweep = await ev(`(async () => { const pane = document.querySelector(".diff-pane"); const out = [];
    for (let w = 1500; w >= 300; w -= 10) { pane.style.maxWidth = w + "px"; await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
      const t = pane.querySelector(".pr-row-title"), tail = pane.querySelector(".pr-row-tail"), tailText = tail?.firstElementChild;
      const tailShown = !!tail && tailText.getBoundingClientRect().top === tail.getBoundingClientRect().top && tail.getBoundingClientRect().width >= tailText.getBoundingClientRect().width - 0.5;
      out.push({ w, cut: t.scrollWidth > t.clientWidth, tail: tailShown }); }
    return out; })()`);
  const bad = sweep.filter((s) => s.cut && s.tail);
  const firstCut = sweep.find((s) => s.cut);
  const tailGone = sweep.find((s) => !s.tail);
  row("narrow: the whole row fits at the widest", sweep[0].tail && !sweep[0].cut, sweep[0]);
  row("narrow: the title is never cut while the trailing clause still shows", bad.length === 0 && !!firstCut, { tailGone, firstCut, bad: bad.slice(0, 3) });
  const paneBox = await ev(`(() => { const b = document.querySelector(".diff-pane").getBoundingClientRect(); return { x: b.left, y: b.top }; })()`);
  for (const w of [tailGone.w + 10, tailGone.w, 380]) {
    await ev(`(() => { document.querySelector(".diff-pane").style.maxWidth = "${w}px"; return true; })()`);
    await sleep(300);
    await paintGround();
    await stub();
    await app.screenshot(path.join(OUT, `${TAG}-dark-rosepine-changes-narrow-${w}.png`), { x: paneBox.x, y: 0, width: Math.max(w, 400), height: 200 });
    console.log(`SHOT narrow-${w}`);
  }
  await ev(`(() => { document.querySelector(".diff-pane").style.maxWidth = ""; return true; })()`);
  await page.send("Emulation.setDeviceMetricsOverride", { width: W, height: H, deviceScaleFactor: 1, mobile: false });
  await sleep(400);

  /* The click opens Code review on the request. */
  await ev(`(() => { document.querySelector(".diff-pane .pr-row-open").click(); return true; })()`);
  await sleep(800);
  const opened = await ev(`(() => { const s = ${STORE}.getState(); return { page: s.pageOverlay?.kind ?? null }; })()`);
  row("a click opens Code review", opened.page === "code-review-page", opened);
  await shot("dark-rosepine-code-review-from-row");
} catch (err) {
  if (err !== null) {
    row("the check ran to the end", false, String(err?.stack ?? err));
    await app.screenshot(path.join(OUT, `${TAG}-failure.png`)).catch(() => {});
  }
} finally {
  api?.close();
  await app.stop();
  fs.rmSync(work, { recursive: true, force: true });
  fs.rmSync(fakeHome, { recursive: true, force: true });
}
