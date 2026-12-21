/**
 * Live check and captures for a pull request's own tab beside the session that shipped it.
 *
 *   pnpm build && node apps/desktop/scripts/pr-tab-live.mjs
 *
 * pr-status-live.mjs's rig: the built app on a scratch home with the scripted agent and a FAKE gh
 * (`REALM_GH_BIN` → apps/server/scripts/fixtures/fake-gh.mjs), a space folder whose "origin" is a bare
 * repository addressed as https://github.com/acme/demo.git, and Commit, push & PR opening
 * acme/demo#1072. The Changes pane's row is clicked, which opens the Pull request tab in the session's
 * side panel, and the fixture walks the request through:
 *
 *   0. three checks queued;
 *   1. one passed, two running;
 *   2. one failed, one running, one passed;
 *   3. merged.
 *
 * The tab is shot at each step in One light, Rosé Pine and Catppuccin dark, with its ⋯ menu (drawn in
 * the app, REALM_HTML_MENUS), the strip's tab, the foot after a failed read, the merge's toast and the
 * empty states gh can be made to give (missing, signed out, offline, not found). It asserts that a
 * running check's time grows over two seconds, the rows read failed, running, passed, the toast comes
 * on the merge and the server wrote a `pr_merged` notification. LIVE_FILM=1 films the click through
 * the merge (frames under LIVE_OUT_DIR/frames).
 *
 * LIVE_TAG=before runs the same walk on a build without the tab, where the click lands on Code review.
 */
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { launchLiveApp, repoRoot, sleep, until } from "./lib/live-app.mjs";
import { daemonToken, tokenProtocols } from "./lib/daemon-token.mjs";
import { setupLiveSpace } from "./lib/onboarding.mjs";

const OUT = process.env.LIVE_OUT_DIR ?? process.env.LIVE_OUT ?? path.join(os.tmpdir(), "realm-pr-tab-live");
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
const work = fs.mkdtempSync(path.join(os.tmpdir(), "realm-pr-tab-work-"));
const fakeHome = fs.mkdtempSync(path.join(os.tmpdir(), "realm-pr-tab-home-"));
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
  headRepositoryOwner: { login: "acme" }, additions: 412, deletions: 98, changedFiles: 12, mergeable: "MERGEABLE", mergeStateStatus: "BLOCKED",
  reviewDecision: "REVIEW_REQUIRED", reviewRequests: [{ __typename: "User", login: "grace" }], latestReviews: [{ author: { login: "octo" }, state: "APPROVED" }],
  comments: [{ author: { login: "octo" }, body: "Light mode reads right in One light now.", createdAt: iso(20_000), url: null }], mergedAt: null, mergedBy: null, autoMergeRequest: null,
  statusCheckRollup: [],
});
const STEPS = [
  { statusCheckRollup: [run("test", "QUEUED", "", null, null), run("lint", "QUEUED", "", null, null), run("build", "QUEUED", "", null, null)] },
  { statusCheckRollup: [run("lint", "COMPLETED", "SUCCESS", 70_000, 40_000), run("test", "IN_PROGRESS", "", 72_000, null), run("build", "IN_PROGRESS", "", 60_000, null)] },
  { statusCheckRollup: [run("lint", "COMPLETED", "SUCCESS", 70_000, 40_000), run("test", "COMPLETED", "FAILURE", 72_000, 10_000), run("build", "IN_PROGRESS", "", 60_000, null)] },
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
const missingFlag = path.join(ghDir, "missing");
fs.writeFileSync(ghBin, `#!/bin/sh\n[ -f '${missingFlag}' ] && exit 127\nFAKE_GH_FIXTURE='${fixturePath}' FAKE_GH_LOG='${ghLog}' FAKE_GH_STEP='${stepFile}' exec '${process.execPath}' '${path.join(repoRoot, "apps/server/scripts/fixtures/fake-gh.mjs")}' "$@"\n`);
fs.chmodSync(ghBin, 0o755);
let auth = "ready";
let branchName = "none";
const writeFixture = (branch = branchName) => (branchName = branch, fs.writeFileSync(fixturePath, JSON.stringify({
  auth, user: { login: "ada" }, sections: {}, opens: { [branch]: URL_ },
  prs: { "acme/demo#1072": { node: {}, view: view(branch), files: [], steps: STEPS } },
})));
writeFixture("none");

const git = (cwd, ...args) => execFileSync("git", args, { cwd, encoding: "utf8", env: { ...process.env, HOME: fakeHome, GIT_CONFIG_NOSYSTEM: "1" } }).trim();

const W = 1440, H = 900;
const app = await launchLiveApp({
  name: "pr-tab", inspect: true, timeoutMs: 60_000,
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

const tab = () => ev(`(() => { const t = document.querySelector(".prt"); const strip = [...document.querySelectorAll(".pane-tab-label")].find((b) => b.textContent.includes("#1072"));
  return { open: !!t?.querySelector(".prt-head"), pill: t?.querySelector(".prt-head .cr-pill")?.dataset.state ?? null,
    summary: t?.querySelector(".prt-section .cr-fact-line")?.textContent ?? null, tab: strip?.textContent ?? null, tip: strip?.getAttribute("title") ?? null,
    foot: t?.querySelector(".prt-foot")?.textContent ?? null,
    rows: [...(t?.querySelectorAll(".cr-check") ?? [])].map((r) => ({ name: r.querySelector(".cr-check-name")?.firstChild?.textContent, rank: r.dataset.rank, time: r.querySelector(".cr-check-time")?.textContent })),
    toasts: [...document.querySelectorAll(".toast")].map((x) => x.textContent.trim()) }; })()`);

const SUMMARY = ["0 of 3 checks passed · 3 queued", "1 of 3 checks passed · 2 running", "1 failed · 1 running", "Merged into main by @octo"];
/** Puts the fixture on `n` and has the server read it now: a new holder is read at once. */
async function step(n) {
  fs.writeFileSync(stepFile, String(n));
  await api.call("codeReview.watch", { ref: REF, holder: `live:${n}:${Date.now()}` }).then(() => {}, () => {});
  if (!BEFORE) await until(async () => (await tab()).summary === SUMMARY[n], 15_000, `step ${n}`).catch(() => {});
  await sleep(400);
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
/** The side panel's box, for a crop of the tab alone. */
const panelBox = () => ev(`(() => { const b = document.querySelector(".prt")?.closest(".pane, .panel, [data-leaf]")?.getBoundingClientRect() ?? document.querySelector(".prt")?.getBoundingClientRect();
  return b ? { x: Math.max(0, b.left - 1), y: 0, width: Math.min(${W}, b.width + 2), height: ${H} } : null; })()`);
async function shotsIn(themes, name) {
  for (const t of themes) {
    await theme(t);
    await shot(`${THEMES[t][0]}-${THEMES[t][1]}-${name}`);
  }
}
const ALL = ["light", "rosepine", "catppuccin"];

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

  await api.call("agents.probe", { force: false });
  const TITLE = "Light mode";
  const { session } = await api.call("sessions.create", { spaceId: space.id, agentKind: "claude", model: "claude-opus-5-5", environmentId: env.id, title: TITLE, permissionMode: "default" });
  await until(() => ev(`[...document.querySelectorAll('.item-list .item-row')].some((b) => b.textContent.includes(${js(TITLE)}))`), 20_000, "the session's row");
  await ev(`(() => { [...document.querySelectorAll('.item-list .item-row')].find((b) => b.textContent.includes(${js(TITLE)})).click(); return true; })()`);
  await sleep(800);
  await api.call("sessions.send", { id: session.id, text: "Make light mode light.", attachments: [], mentions: [] });
  await until(() => ev(`!!document.querySelector('canvas.hero-backdrop[data-wall][data-drawn]:not([hidden])')`), 20_000, "the wall").catch(() => {});
  // The Changes pane as a tab of the session's side panel, where the row's click is "beside the owner".
  await ev(`(async () => { await ${STORE}.getState().openDiff(${js(env.id)}); return true; })()`);
  await until(() => ev(`!!document.querySelector('.diff-pane .commit-message')`), 15_000, "the Changes pane");
  await until(() => ev(`[...document.querySelectorAll('.diff-pane button')].some((b) => b.textContent.trim() === "Stage all")`), 15_000, "Stage all");
  await theme("rosepine");
  await ev(`(() => { [...document.querySelectorAll('.diff-pane button')].find((b) => b.textContent.trim() === "Stage all").click(); return true; })()`);
  await until(() => ev(`!!document.querySelector('.diff-pane .btn.primary') && document.querySelector('.diff-pane .diff-staged-count').textContent.includes("1 staged")`), 10_000, "staged");
  await ev(`(() => { const t = document.querySelector('.diff-pane .commit-message');
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value").set.call(t, ${js(BRANCH_TITLE)});
    t.dispatchEvent(new Event("input", { bubbles: true })); return true; })()`);
  await sleep(300);
  await ev(`(() => { document.querySelector('.diff-pane .btn.primary').click(); return true; })()`);
  await until(() => ev(`!!document.querySelector(".diff-pane .pr-row-open")`), 20_000, "the row");
  await sleep(800);
  await shot("dark-rosepine-row-before-click");

  /* The click. */
  if (FILM) await filmStart();
  await ev(`(() => { document.querySelector(".diff-pane .pr-row-open").click(); return true; })()`);
  await sleep(1200);
  if (BEFORE) {
    const opened = await ev(`(() => ({ page: ${STORE}.getState().pageOverlay?.kind ?? null }))()`);
    row("before: the click lands on Code review", opened.page === "code-review-page", opened);
    if (FILM) await filmStop();
    await shotsIn(ALL, "row-click");
    throw null;
  }
  await until(async () => (await tab()).open, 15_000, "the tab").catch(() => {});
  const first = await tab();
  const layout = await ev(`(() => { const s = ${STORE}.getState(); const items = s.items.filter((i) => i.kind === "pull-request");
    return { items: items.map((i) => i.title), page: s.pageOverlay?.kind ?? null }; })()`);
  row("the click opens the request's own tab, not Code review", first.open && layout.page === null && layout.items.length === 1, { first, layout });
  row("the strip names the tab by its number, its title the tooltip", (first.tab ?? "").trim() === "#1072" && first.tip === BRANCH_TITLE, { tab: first.tab, tip: first.tip });
  row("step 0: three queued", first.summary === SUMMARY[0] && first.rows.every((r) => r.time === "Queued"), first);
  if (FILM) {
    for (const n of [1, 2, 3]) { await step(n); await sleep(n === 3 ? 2500 : 1500); }
    await filmStop();
    // Back to the start for the stills: a fresh request reading from step 0.
    fs.writeFileSync(stepFile, "0");
  }
  // The tab took the panel's front, so the Changes tab comes back first, as a person would click it.
  await ev(`(() => { [...document.querySelectorAll(".pane-tab-label")].find((b) => b.textContent.includes("Changes")).click(); return true; })()`);
  await until(() => ev(`!!document.querySelector(".diff-pane .pr-row-open")`), 15_000, "the row again");
  await ev(`(() => { document.querySelector(".diff-pane .pr-row-open").click(); return true; })()`);
  await until(async () => (await tab()).open, 15_000, "the tab again").catch(() => {});
  await sleep(600);
  const again = await ev(`${STORE}.getState().items.filter((i) => i.kind === "pull-request").length`);
  const shown = (await tab()).open;
  row("a second click shows the same tab rather than a second", again === 1 && shown, { items: again, shown });

  for (const n of [0, 1, 2]) {
    await step(n);
    const s = await tab();
    row(`step ${n}: the summary says "${SUMMARY[n]}"`, s.summary === SUMMARY[n], s.summary);
    if (n === 1) {
      const t0 = s.rows.find((r) => r.rank === "1")?.time;
      await sleep(2000);
      const t1 = (await tab()).rows.find((r) => r.rank === "1")?.time;
      const secs = (t) => { const m = /(?:(\d+)m )?(\d+)s/.exec(t ?? ""); return m ? Number(m[1] ?? 0) * 60 + Number(m[2]) : NaN; };
      row("a running check's time grows over two seconds", secs(t1) - secs(t0) >= 1, { t0, t1 });
    }
    if (n === 2) row("the rows read failed, then running, then passed", JSON.stringify(s.rows.map((r) => r.rank)) === JSON.stringify(["0", "1", "3"]), s.rows);
    await shotsIn(ALL, `tab-step${n}`);
  }

  /* The head's ⋯ menu, drawn in the app. */
  await theme("rosepine");
  await ev(`(() => { document.querySelector('.prt [aria-label="More for #1072"]').click(); return true; })()`);
  await until(() => ev(`document.querySelectorAll('[role="menuitem"]').length >= 3`), 5_000, "the menu");
  const items = await ev(`[...document.querySelectorAll('[role="menuitem"]')].map((e) => e.textContent.trim())`);
  row("the ⋯ menu offers Copy link, Open in Code review and Stop watching", JSON.stringify(items) === JSON.stringify(["Copy link", "Open in Code review", "Stop watching"]), items);
  await shotsIn(["rosepine", "light"], "tab-menu");
  await page.send("Input.dispatchKeyEvent", { type: "keyDown", key: "Escape", code: "Escape", windowsVirtualKeyCode: 27 });
  await sleep(300);

  /* GitHub stops answering after a reading: the last one stays, and the foot says so. */
  auth = "offline"; writeFixture();
  await api.call("codeReview.watch", { ref: REF, holder: `live:offline:${Date.now()}` }).catch(() => {});
  await until(async () => /didn't answer/.test((await tab()).foot ?? ""), 15_000, "the foot").catch(() => {});
  const off = await tab();
  row("offline after a reading: the reading stays and the foot says GitHub didn't answer · Retry", /GitHub didn't answer/.test(off.foot ?? "") && /Retry/.test(off.foot ?? "") && off.summary === SUMMARY[2], off);
  await shotsIn(ALL, "tab-foot-error");
  auth = "ready"; writeFixture();
  await ev(`(() => { document.querySelector(".prt-retry").click(); return true; })()`);
  await until(async () => (await tab()).foot === "Checked just now", 15_000, "the foot back").catch(() => {});
  row("Retry reads again, and the foot says Checked just now", (await tab()).foot === "Checked just now", (await tab()).foot);

  /* The merge: the pill, the summary, the toast and the notification. */
  await step(3);
  await until(async () => (await tab()).toasts.some((t) => t.includes("#1072 merged into main")), 10_000, "the toast").catch(() => {});
  const merged = await tab();
  row("merged: the pill turns, the summary says where it went and who took it", merged.pill === "merged" && merged.summary === SUMMARY[3], merged);
  row("merged: a toast says #1072 merged into main", merged.toasts.filter((t) => t.includes("#1072 merged into main")).length === 1, merged.toasts);
  await shot("dark-rosepine-tab-merged-toast");
  const notes = await api.call("notifications.list", {}).catch((e) => ({ error: String(e) }));
  const list = notes.items ?? notes.notifications ?? notes.rows ?? notes;
  const prMerged = Array.isArray(list) ? list.filter((x) => x.category === "pr_merged") : [];
  row("a pr_merged notification was written", prMerged.length === 1, prMerged.map((x) => ({ title: x.title, refId: x.refId })));
  await sleep(6000);
  await shotsIn(ALL, "tab-step3");
  // The strip at the window's top right, the tab's glyph and number.
  for (const t of ["light", "rosepine"]) {
    await theme(t);
    await paintGround(); await stub();
    const strip = await ev(`(() => { const b = [...document.querySelectorAll(".pane-tab")].find((x) => x.textContent.includes("#1072"))?.closest(".pane-tabs")?.getBoundingClientRect(); return b ? { x: b.left, y: 0, width: b.width, height: b.bottom + 8 } : null; })()`);
    if (strip) await app.screenshot(path.join(OUT, `${TAG}-${THEMES[t][0]}-${THEMES[t][1]}-strip.png`), strip);
  }

  /* The empty states, each a tab of its own on a request with no reading yet. */
  const fresh = async (number, name, expectTitle) => {
    await ev(`(async () => { const s = ${STORE}.getState(); await s.openPullRequest({ owner: "acme", repo: "demo", number: ${number} }, { sessionId: ${js(session.id)} }); return true; })()`);
    await until(() => ev(`[...document.querySelectorAll(".prt .empty-state-title")].some((h) => h.textContent === ${js(expectTitle)})`), 15_000, name).catch(() => {});
    const got = await ev(`document.querySelector(".prt .empty-state-title")?.textContent ?? null`);
    row(`empty state: ${name} says "${expectTitle}"`, got === expectTitle, got);
    await shotsIn(["light", "rosepine"], `tab-empty-${name}`);
  };
  await fresh(2001, "not-found", "Pull request not found");
  auth = "signed-out"; writeFixture();
  await fresh(2002, "signed-out", "gh isn't signed in");
  auth = "offline"; writeFixture();
  await fresh(2003, "offline", "GitHub didn't answer");
  auth = "ready"; writeFixture();
  fs.writeFileSync(missingFlag, "");
  await fresh(2004, "missing", "gh isn't installed");
  fs.rmSync(missingFlag);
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
