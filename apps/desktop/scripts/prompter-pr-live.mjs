/**
 * Live check and captures for the session's pull request words at the end of the prompter's under-strip.
 *
 *   pnpm build && node apps/desktop/scripts/prompter-pr-live.mjs
 *
 * pr-tab-live.mjs's rig: the built app on a scratch home with the scripted agent and a FAKE gh, a
 * worktree whose branch already has acme/demo#1072 (`branches` in the fixture). The fixture walks the
 * request through queued, running, failing, passed and merged; the line is read at each step, its box
 * and its neighbours' measured before and after (nothing may move), shot in One light and Rosé Pine,
 * then at a narrow pane (where, at 340 and 300px, a Tab from the checkout chip skips a number with
 * nothing drawn and lands on the meter), then on a checkout with no request. LIVE_TAG=before runs it on a build
 * without the words.
 */
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { launchLiveApp, repoRoot, sleep, until } from "./lib/live-app.mjs";
import { daemonToken, tokenProtocols } from "./lib/daemon-token.mjs";
import { setupLiveSpace } from "./lib/onboarding.mjs";

const OUT = process.env.LIVE_OUT_DIR ?? process.env.LIVE_OUT ?? path.join(os.tmpdir(), "realm-prompter-pr-live");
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
const work = fs.mkdtempSync(path.join(os.tmpdir(), "realm-prompter-pr-work-"));
const fakeHome = fs.mkdtempSync(path.join(os.tmpdir(), "realm-prompter-pr-home-"));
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
  branches: {},
  prs: { "acme/demo#1072": { node: {}, view: view(branch), files: [], steps: STEPS } },
})));
writeFixture("none");

const git = (cwd, ...args) => execFileSync("git", args, { cwd, encoding: "utf8", env: { ...process.env, HOME: fakeHome, GIT_CONFIG_NOSYSTEM: "1" } }).trim();

const W = 1440, H = 900;
const app = await launchLiveApp({
  name: "prompter-pr", inspect: true, timeoutMs: 60_000,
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


const line = () => ev(`(() => { const u = [...document.querySelectorAll(".composer-understrip")].find((e) => e.getBoundingClientRect().width > 0); if (!u) return null;
  const r = (el) => { const b = el?.getBoundingClientRect(); return b ? { x: Math.round(b.x * 10) / 10, y: Math.round(b.y * 10) / 10, w: Math.round(b.width * 10) / 10, h: Math.round(b.height * 10) / 10 } : null; };
  const pr = u.querySelector(".understrip-pr");
  return { text: pr?.textContent ?? null, box: r(u), workspace: r(u.querySelector('[aria-label="Workspace"]')), usage: r(u.querySelector(".understrip-end")), pr: r(pr),
    num: r(u.querySelector(".understrip-pr-number")), words: r(u.querySelector(".understrip-pr-words")),
    prClipped: pr ? pr.scrollWidth > pr.clientWidth : null, wordsClipped: (() => { const w = u.querySelector(".understrip-pr-words"); return w ? w.scrollWidth > w.clientWidth : null; })() }; })()`);
const SAY = ["PR #1072 · checks queued", "PR #1072 · checks running", "PR #1072 · checks failing", "PR #1072 · merged"].map((t) => "· " + t);
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
async function step(n) {
  fs.writeFileSync(stepFile, String(n));
  await api.call("codeReview.watch", { ref: REF, holder: `live:${n}:${Date.now()}` }).then(() => {}, () => {});
  if (!BEFORE) await until(async () => (await line())?.text === SAY[n], 15_000, `step ${n}`).catch(() => {});
  await sleep(500);
}
async function shotsIn(themes, name) {
  for (const t of themes) {
    await theme(t);
    await shot(`${THEMES[t][0]}-${THEMES[t][1]}-${name}`);
  }
}
/** The prompter and its line, cropped. */
async function crop(themes, name) {
  for (const t of themes) {
    await theme(t);
    await paintGround(); await stub();
    const b = await ev(`(() => { const d = [...document.querySelectorAll(".composer-dock")].find((e) => e.getBoundingClientRect().width > 0); const r = d?.getBoundingClientRect(); return r ? { x: Math.max(0, r.left - 12), y: Math.max(0, r.top - 12), width: Math.min(${W}, r.width + 24), height: r.height + 24 } : null; })()`);
    if (b) await app.screenshot(path.join(OUT, `${TAG}-${THEMES[t][0]}-${THEMES[t][1]}-${name}.png`), b);
    await ev(`(() => { document.documentElement.style.background = ""; return true; })()`);
  }
}
const ALL = ["light", "rosepine"];
async function narrowShots(none) {
  /* The words' own floor must hold the longest first word of any phrase plus the ellipsis. */
  const floor = await ev(`(() => { const u = [...document.querySelectorAll(".composer-understrip")].find((e) => e.getBoundingClientRect().width > 0); const w = u.querySelector(".understrip-pr-words");
    const c = document.createElement("canvas").getContext("2d"); c.font = getComputedStyle(w).font;
    const need = Math.max(...["draft", "merged", "closed", "checks failing", "checks running", "checks queued", "checks passed"].map((p) => c.measureText("· " + p.split(" ")[0] + "…").width));
    return { min: parseFloat(getComputedStyle(w).minWidth), need }; })()`);
  row(`the words' floor (${floor.min}px) holds the longest first word and ellipsis (${floor.need.toFixed?.(1)}px)`, floor.min >= floor.need, floor);
  for (const w of [640, 520, 420, 400, 380, 360, 340, 300]) {
  await ev(`(() => { const s = document.createElement("style"); s.id = "narrow"; s.textContent = ".session-pane{width:${w}px !important;max-width:${w}px !important}"; document.head.append(s); return true; })()`);
  await sleep(600);
  const n = await line();
  const within = (b, o) => b && b.x >= o.x - 0.01 && b.x + b.w <= o.x + o.w + 0.01 && b.y >= o.y - 0.01 && b.y + b.h <= o.y + o.h + 0.01;
  /* Drawn means the number's box lies inside the button's; otherwise it has wrapped to the hidden line. */
  const drawn = n.pr !== null && within(n.num, n.pr);
  const hiddenWhole = n.pr === null || drawn || (n.num.y >= n.pr.y + n.pr.h - 0.01 && (!n.words || n.words.y >= n.pr.y + n.pr.h - 0.01));
  const tail = drawn ? (n.words && within(n.words, n.pr) ? n.words : n.num) : null;
  const gap = tail ? Math.round((n.usage.x - (tail.x + tail.w)) * 10) / 10 : null;
  const inside = n.pr === null || (n.pr.x + n.pr.w <= n.usage.x + 0.5 && n.workspace.x + n.workspace.w <= n.pr.x + 0.5);
  row(`narrow ${w}px: nothing overlaps and the checkout and meter stay in`, inside && n.workspace.w >= none.workspace.w - 0.01 && n.usage.w >= none.usage.w - 0.01 && n.workspace.x + n.workspace.w <= n.box.x + n.box.w && n.usage.x + n.usage.w <= n.box.x + n.box.w + 1, n);
  row(`narrow ${w}px: "· PR #N" is whole or not drawn (number drawn: ${drawn}, gap to the meter: ${gap}px, checkout ${n.workspace.w} vs ${none.workspace.w}, meter ${n.usage.w} vs ${none.usage.w})`, hiddenWhole && (!drawn || gap >= 2 - 0.01), { drawn, gap, num: n.num, pr: n.pr, words: n.words });
  /* The phrase shows a whole first word or leaves whole: count the characters drawn before the ellipsis. */
  const wordsDrawn = !!n.words && within(n.words, n.pr ?? n.words) && drawn;
  const shown = wordsDrawn ? await ev(`(() => { const u = [...document.querySelectorAll(".composer-understrip")].find((e) => e.getBoundingClientRect().width > 0); const w = u.querySelector(".understrip-pr-words"); const t = w.textContent;
    const c = document.createElement("canvas").getContext("2d"); c.font = getComputedStyle(w).font;
    const room = w.clientWidth; if (w.scrollWidth <= room) return { chars: t.length, whole: true, first: t.length };
    let k = 0; while (k < t.length && c.measureText(t.slice(0, k + 1) + "…").width <= room) k++;
    const first = t.indexOf(" ", 2) < 0 ? t.length : t.indexOf(" ", 2);
    return { chars: k, whole: false, first, text: t.slice(0, k) + "…" }; })()`) : null;
  console.log(`narrow ${w}px: words drawn ${wordsDrawn}`, shown ? JSON.stringify(shown) : "");
  row(`narrow ${w}px: the phrase shows one whole word at least, or leaves (${shown ? shown.text ?? "whole" : "not drawn"})`, !wordsDrawn || shown.whole || shown.chars >= shown.first, shown);
  if (w <= 340) {
    /* Tab from the checkout chip: to the drawn number, or straight past a button with nothing drawn to the meter. */
    const U = `[...document.querySelectorAll(".composer-understrip")].find((e) => e.getBoundingClientRect().width > 0)`;
    await ev(`(() => { ${U}.querySelector('[aria-label="Workspace"]').focus(); return true; })()`);
    for (const type of ["keyDown", "keyUp"]) await page.send("Input.dispatchKeyEvent", { type, key: "Tab", code: "Tab", windowsVirtualKeyCode: 9 });
    await sleep(300);
    const tab = await ev(`(() => { const u = ${U}; const a = document.activeElement;
      return { inMeter: !!u.querySelector(".understrip-end")?.contains(a), onPr: !!a?.closest(".understrip-pr"), label: a?.getAttribute("aria-label") ?? a?.className ?? null }; })()`);
    row(`narrow ${w}px: Tab from the checkout chip lands on ${drawn ? "the drawn number" : "the meter"} (${tab.label})`, drawn ? tab.onPr : tab.inMeter && !tab.onPr, tab);
    /* A click on the strip where the button's box was must not open the tab. */
    await ev(`${STORE}.setState({ items: ${STORE}.getState().items.filter((i) => i.kind !== "pull-request") })`);
    const spot = await ev(`(() => { const u = [...document.querySelectorAll(".composer-understrip")].find((e) => e.getBoundingClientRect().width > 0); const b = u.querySelector(".understrip-pr").getBoundingClientRect(); return { x: b.right - 2, y: b.y + 12, w: b.width, h: b.height, atBtn: document.elementFromPoint(b.right - 2, b.y + 12)?.closest(".understrip-pr") !== null }; })()`);
    for (const type of ["mousePressed", "mouseReleased"]) await page.send("Input.dispatchMouseEvent", { type, x: spot.x, y: spot.y, button: "left", clickCount: 1 });
    await sleep(500);
    const opened = await ev(`${STORE}.getState().items.some((i) => i.kind === "pull-request")`);
    row(`narrow ${w}px: a click on the blank strip does not open the Pull request tab (button box ${spot.w}x${spot.h}, hit the button: ${spot.atBtn})`, !opened && !spot.atBtn, spot);
  }
  if (drawn && w >= 380) {
    /* The drawn text is still a target: a real click on the number opens the tab, and the hover lightens it. */
    await ev(`${STORE}.setState({ items: ${STORE}.getState().items.filter((i) => i.kind !== "pull-request") })`);
    const c = { x: n.num.x + n.num.w / 2, y: n.num.y + n.num.h / 2 };
    for (let i = 0; i < 8 && !(await ev(`document.querySelector(".understrip-pr").matches(":hover")`)); i++) {
      await page.send("Input.dispatchMouseEvent", { type: "mouseMoved", x: c.x + (i % 2), y: c.y });
      await sleep(250);
    }
    await sleep(700);
    const inkOver = await ev(`getComputedStyle(document.querySelector(".understrip-pr")).color`);
    await page.send("Input.dispatchMouseEvent", { type: "mouseMoved", x: 5, y: 5 }); await sleep(700);
    const inkOff = await ev(`getComputedStyle(document.querySelector(".understrip-pr")).color`);
    for (const type of ["mousePressed", "mouseReleased"]) await page.send("Input.dispatchMouseEvent", { type, x: c.x, y: c.y, button: "left", clickCount: 1 });
    await sleep(500);
    const opened = await ev(`${STORE}.getState().items.some((i) => i.kind === "pull-request")`);
    row(`narrow ${w}px: a click on the drawn number opens the tab and hover lightens it (${inkOff} to ${inkOver})`, opened && inkOver !== inkOff, { inkOver, inkOff });
    await page.send("Input.dispatchMouseEvent", { type: "mouseMoved", x: 5, y: 5 });
  }
  await crop(["rosepine", "light"], `narrow${w}`);
  await ev(`(() => { document.getElementById("narrow")?.remove(); return true; })()`);
}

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

  await api.call("agents.probe", { force: false });
  const open = async (title, environmentId) => {
    const { session } = await api.call("sessions.create", { spaceId: space.id, agentKind: "claude", model: "claude-opus-5-5", environmentId, title, permissionMode: "default" });
    await until(() => ev(`[...document.querySelectorAll('.item-list .item-row')].some((b) => b.textContent.includes(${js(title)}))`), 20_000, "the session's row");
    await ev(`(() => { [...document.querySelectorAll('.item-list .item-row')].find((b) => b.textContent.includes(${js(title)})).click(); return true; })()`);
    await sleep(800);
    await api.call("sessions.send", { id: session.id, text: "Make light mode light.", attachments: [], mentions: [] });
    await until(() => ev(`[...document.querySelectorAll(".composer-understrip")].some((e) => e.getBoundingClientRect().width > 0)`), 20_000, "the line");
    await sleep(1500);
    return session;
  };

  /* The session's checkout has no request yet: nothing is drawn. The meter is given a reading so the
     line has its far end. The request then arrives the way a ship's does (the store's ship result). */
  const session = await open("Light mode", env.id);
  const giveUsage = () => ev(`(() => { const st = ${STORE}; const id = ${js(session.id)}; const e = st.getState().transcripts[id];
    st.setState({ transcripts: { ...st.getState().transcripts, [id]: { ...e, t: { ...e.t, usage: { ...e.t.usage, contextTokens: 52000, contextWindow: 200000 } } } } }); return true; })()`);
  await giveUsage();
  await sleep(800);
  const none = await line();
  row("no request: nothing is drawn", none !== null && none.text === null && none.usage.w > 0, none);
  await crop(ALL, "none");
  if (BEFORE) {
    await ev(`(() => { ${STORE}.setState({ shipResults: { [${js(env.path)}]: { commit: { state: "skipped", sha: null, subject: null, reason: null }, push: { state: "skipped", remote: null, branch: null, reason: null }, pr: { state: "existing", url: ${js(URL_)}, reason: null } } } }); return true; })()`);
    await sleep(1500);
    const b = await line();
    row("before: the line carries no request", b !== null && b.text === null, b);
    await crop(ALL, "step0"); await step(1); await crop(ALL, "step1"); await step(2); await crop(ALL, "step2"); await step(3); await crop(ALL, "step3");
    await step(1);
    await narrowShots(none);
    throw null;
  }
  await ev(`(() => { ${STORE}.setState({ shipResults: { [${js(env.path)}]: { commit: { state: "skipped", sha: null, subject: null, reason: null }, push: { state: "skipped", remote: null, branch: null, reason: null }, pr: { state: "existing", url: ${js(URL_)}, reason: null } } } }); return true; })()`);
  await until(async () => (await line())?.text === SAY[0], 20_000, "the first reading").catch(() => {});
  let prev = await line();
  row("step 0: the line ends with PR #1072 · checks queued", prev?.text === SAY[0], prev);
  // The words' arrival must not have moved the workspace chip or the meter: compare against the no-request line.
  row("the reading arrives without moving the checkout or the meter", same(none.workspace, prev.workspace) && same(none.usage, prev.usage) && same(none.box, prev.box), { none, prev });
  await crop(ALL, "step0");
  for (const n of [1, 2, 3]) {
    await step(n);
    const now = await line();
    row(`step ${n}: the line ends with ${SAY[n].slice(2)}`, now?.text === SAY[n], now);
    row(`step ${n}: the line's box, the checkout and the meter stay put`, same(prev.box, now.box) && same(prev.workspace, now.workspace) && same(prev.usage, now.usage) && prev.pr.x === now.pr.x && prev.pr.y === now.pr.y, { prev, now });
    prev = now;
    await crop(ALL, `step${n}`);
  }

  /* Pressable: the click opens the request's own tab. */
  await ev(`(() => { [...document.querySelectorAll(".understrip-pr")].find((e) => e.getBoundingClientRect().width > 0).click(); return true; })()`);
  await until(() => ev(`${STORE}.getState().items.some((i) => i.kind === "pull-request")`), 10_000, "the tab").catch(() => {});
  row("a click opens the Pull request tab", await ev(`${STORE}.getState().items.filter((i) => i.kind === "pull-request").length === 1`), null);

  /* Narrow: pane width drives the strip's container query. */
  await step(1);
  await theme("rosepine");
  await narrowShots(none);
  /* The pane closing lets go of the watch. */
  const before = fs.existsSync(ghLog) ? fs.readFileSync(ghLog, "utf8").split("\n").filter(Boolean).length : 0;
  row("the server watches while the line is open", before > 0, { calls: before });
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
