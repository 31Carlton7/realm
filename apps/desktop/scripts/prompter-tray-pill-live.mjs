/**
 * Live check and captures for the compact prompter tray pill alongside Review,
 * opening into the existing sheet emerging from behind the prompter.
 *
 *   pnpm build && node apps/desktop/scripts/prompter-tray-pill-live.mjs
 *
 * Boots the built app in quiet mode on a scratch home with One Light and Atomize dark
 * (over Sky Canyon, pane alpha 0), seeds Review changes, queued/FYI prompts, and sub-agents,
 * and checks:
 * - Closed with Review + tray pill (FYI and combined queued + sub-agents): pill matches Review
 *   height (28px), sits side by side on the same centered row with var(--sp-2) gap, and the thick
 *   collapsed bar behind the prompter is absent.
 * - Closed with Review absent: tray pill sits centered above the prompter on its own.
 * - Narrow widths (420px, 340px, and 320px): zero horizontal overflow, clean wrap/truncation, Review
 *   button never crushed.
 * - Open from behind the prompter (with Review present and absent): no duplicate collapsed pill,
 *   Review stays above the expanded sheet, rows and actions remain intact.
 * - Combined prototype: attached media respecting + gutter + multi-line draft + tray pill beside Review.
 * - Layouts: one-row-below, one-row, and classic.
 * - Keyboard: Enter/Space open, Tab reaches tabs/actions, Escape from inside closes and returns
 *   focus to the compact pill.
 * - Opening and manual closing pass through intermediate heights; reduced motion cuts the travel.
 *
 * Set LIVE_TAG=before on the base branch to capture baseline screenshots without failing.
 */
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import zlib from "node:zlib";
import { launchLiveApp, sleep, until } from "./lib/live-app.mjs";
import { daemonToken, tokenProtocols } from "./lib/daemon-token.mjs";
import { setupLiveSpace } from "./lib/onboarding.mjs";

const OUT = process.env.LIVE_OUT_DIR ?? path.join(os.tmpdir(), "realm-prompter-tray-pill-live");
const TAG = process.env.LIVE_TAG ?? "after";
const BEFORE = TAG === "before";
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

function writeSamplePng(filePath, bg, accent, bar) {
  const w = 128, h = 128;
  const raw = Buffer.alloc((w * 4 + 1) * h);
  for (let y = 0; y < h; y++) {
    const off = y * (w * 4 + 1);
    raw[off] = 0;
    for (let x = 0; x < w; x++) {
      let c = bg;
      if (y >= 16 && y < 34 && x >= 14 && x < 114) c = bar;
      else if (y >= 46 && y < 74 && x >= 14 && x < 92) c = accent;
      else if (y >= 84 && y < 108 && x >= 14 && x < 114) c = bar;
      const p = off + 1 + x * 4;
      raw[p] = c[0]; raw[p + 1] = c[1]; raw[p + 2] = c[2]; raw[p + 3] = 255;
    }
  }
  const crcTable = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = (c & 1) ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    crcTable[n] = c >>> 0;
  }
  const crc32 = (buf) => {
    let c = 0xffffffff;
    for (let i = 0; i < buf.length; i++) c = crcTable[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
    return (c ^ 0xffffffff) >>> 0;
  };
  const chunk = (type, data) => {
    const t = Buffer.from(type);
    const len = Buffer.alloc(4);
    len.writeUInt32BE(data.length, 0);
    const crcBuf = Buffer.alloc(4);
    crcBuf.writeUInt32BE(crc32(Buffer.concat([t, data])), 0);
    return Buffer.concat([len, t, data, crcBuf]);
  };
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(w, 0); ihdr.writeUInt32BE(h, 4); ihdr[8] = 8; ihdr[9] = 6;
  const png = Buffer.concat([
    Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
    chunk("IHDR", ihdr),
    chunk("IDAT", zlib.deflateSync(raw)),
    chunk("IEND", Buffer.alloc(0)),
  ]);
  fs.writeFileSync(filePath, png);
}

const ATOMIZE = {
  id: "atomize-color-theme", label: "Atomize", mode: "dark",
  seed: {
    bg: "#282c34", ink: "#abb2bf", accent: "#6494ed", green: "#43d08a", orange: "#e0c285", red: "#ff6347",
    syntax: { comment: "#5c6370", keyword: "#c678dd", string: "#98c379", number: "#d19a66", title: "#61afef", type: "#e5c07b", attr: "#e06c75" },
  },
  source: { file: "Atomize-color-theme.json", derived: [] },
};

const LOOK = {
  "ui.themeName.light": "one",
  "ui.themeName.dark": "atomize-color-theme",
  "ui.background": "sky-canyon",
  "ui.paneAlpha": 0,
  "ui.groundAlpha": 55,
  "ui.backgroundOriginal": false,
  "ui.lowPower": false,
  "ui.sidebarWidth": 280,
};

const MULTILINE_DRAFT = [
  "Continue with the prompter design polish;",
  "replace the thick collapsed tray bar with a compact pill",
  "seated cleanly alongside Review, while still opening",
  "the expanded sheet upward from behind the prompter.",
].join("\n");

const fakeHome = fs.mkdtempSync(path.join(os.tmpdir(), "realm-tray-pill-home-"));
const SHOT_ASSET = path.join(fakeHome, "preview-card.png");
writeSamplePng(SHOT_ASSET, [42, 46, 56], [79, 140, 245], [58, 64, 78]);

const W = 1440, H = 900;
const app = await launchLiveApp({
  name: "prompter-tray-pill",
  inspect: true,
  timeoutMs: 60_000,
  args: ["--disable-renderer-backgrounding", "--disable-background-timer-throttling", "--disable-backgrounding-occluded-windows"],
  env: { HOME: fakeHome, REALM_FAKE_STANDS_IN: "claude,codex", REALM_HTML_MENUS: "1" },
});
const { page, main } = app;
const ev = (expr) => page.eval(expr);
const js = (v) => JSON.stringify(v);

const STORE = `(() => { const el = document.querySelector('.app'); const k = Object.keys(el).find((x) => x.startsWith('__reactFiber$'));
  for (let f = el[k]; f; f = f.return) { const v = f.memoizedProps?.value; if (v && typeof v.getState === 'function') return v; } return null; })()`;

const stub = () => ev(`(() => { const w = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
  for (let n; (n = w.nextNode());) n.nodeValue = n.nodeValue
    .replace(/[\\w.+-]+@[\\w-]+(?:\\.[\\w-]+)+/g, "ada@example.com")
    .replace(/^[^\\n]*?[\\u2019']s (.*?Mac(?:Book)?(?: Pro| Air)?)/, "MacBook Pro")
    .replace(/\\/Users\\/[^/\\s]+/g, "/Users/ada")
    .replace(/\\/home\\/[^/\\s]+/g, "/Users/ada");
  return true; })()`);

let api;
let sessionId;
let sessionCwd;

async function face(mode) {
  await api.call("settings.set", { key: "ui.theme", value: mode });
  await until(() => ev(`document.documentElement.dataset.mode === ${js(mode)}`), 10_000, mode);
  await sleep(600);
}

async function narrow(px) {
  await ev(`(() => { document.getElementById("narrow")?.remove(); return true; })()`);
  if (px) await ev(`(() => { const s = document.createElement("style"); s.id = "narrow"; s.textContent = ".session-pane{width:${px}px !important;max-width:${px}px !important;flex:none !important}"; document.head.append(s); return true; })()`);
  await sleep(500);
}

const layout = (v) => ev(`(() => { ${STORE}.setState({ prompterLayout: ${js(v)} }); return true; })()`);
const draft = (text) => ev(`(() => { ${STORE}.getState().setDraft(${js(sessionId)}, ${js(text)}); return true; })()`);

async function setReview(fileCount) {
  await ev(`(() => {
    const st = ${STORE};
    const s = st.getState();
    const cwd = ${js(sessionCwd)};
    const diff = ${fileCount} > 0 ? {
      root: cwd, branch: "polish/prompter-tray-pill", totalFiles: ${fileCount}, truncated: false,
      files: Array.from({ length: Math.min(${fileCount}, 22) }, (_, i) => ({
        path: "apps/desktop/src/file-" + (i + 1) + ".ts", oldPath: null, status: "modified",
        staged: false, unstaged: true, binary: false, additions: 4, deletions: 1,
      })),
    } : null;
    st.setState({ diffs: { ...s.diffs, [cwd]: diff } });
    return true;
  })()`);
  await sleep(300);
}

const NAMES = ["Lint the theme tokens", "Check narrow truncation", "Verify light contrast"];
const STEPS = [
  { text: "pnpm vitest run styles.test.ts", icon: "terminal", description: "Run the style guards" },
  { text: "Allow Bash: git push origin polish/prompter-tray-pill", icon: "lock" },
  { text: "Reading the contrast floor.", icon: "bot" },
];

async function seedStack({ fyi = 0, queued = 0, agents = [] }) {
  await ev(`(() => {
    const st = ${STORE};
    const s = st.getState();
    const lead = ${js(sessionId)};
    const row = s.sessions[lead];
    const now = Date.now();
    const q = [];
    for (let i = 0; i < ${queued}; i++) {
      q.push({ id: "q" + i, text: i === 0 ? "Once the tests pass, capture the side-by-side shots." : "Check narrow widths at 420px and 340px.", attachments: [], ts: now - (3 - i) * 1000, held: false });
    }
    for (let i = 0; i < ${fyi}; i++) {
      q.push({
        id: "fyi" + i,
        text: "From @review: PR #1790 looks clean on One Light and Atomize.",
        attachments: [], ts: now, held: false, fyi: true,
        from: { sessionId: "01JTRAYHOME000000000000000", title: "@review", teammateId: "01JTRAYTEAM000000000000000" },
      });
    }
    const ag = ${js(agents)};
    const ids = ag.map((_, i) => "01JTRAYCH1LD0000000000000" + "ABCDEF"[i]);
    const outcome = { waiting: null, running: null, done: "done", failed: "failed" };
    const members = ag.map((state, i) => ({
      sessionId: ids[i], title: "polish - " + ${js(NAMES)}[i % 3], outcome: outcome[state],
      summary: state === "done" ? "Done. Checks passed." : null,
    }));
    const children = ag.map((state, i) => ({
      session: { ...row, id: ids[i], title: members[i].title, parentSessionId: lead },
      goal: ${js(NAMES)}[i % 3],
      startedAt: now - (4 - i) * 62_000, settledAt: outcome[state] ? now - 15_000 : null,
      outcome: outcome[state], report: members[i].summary, activity: null,
    }));
    const status = { ...s.sessionStatus };
    const activity = { ...s.sessionActivity };
    ag.forEach((state, i) => {
      status[ids[i]] = state === "waiting" ? "waiting_permission" : state === "running" ? "running" : "idle";
      activity[ids[i]] = state === "waiting" ? { ...${js(STEPS)}[1], ts: now } : { ...${js(STEPS)}[i % 3], ts: now };
    });
    const groups = ag.length ? [{ id: "01JTRAYGR0UP0000000000000A", status: "waiting", startedAt: now - 4 * 62_000, completedAt: null, elapsedMs: 0, members }] : [];
    st.setState({
      sessionQueues: { ...s.sessionQueues, [lead]: q },
      delegationGroups: { ...s.delegationGroups, [lead]: groups },
      subagents: { ...s.subagents, [lead]: children },
      sessionStatus: status,
      sessionActivity: activity,
      delegatedRuns: { ...s.delegatedRuns, [lead]: ids.map((id, i) => ({ sessionId: id, startedAt: children[i].startedAt, detached: false, owned: true })) },
    });
    return true;
  })()`);
  await sleep(500);
}

async function attachList(paths) {
  await ev(`(() => { const s = ${STORE}; s.setState({ pendingAttachments: { ...s.getState().pendingAttachments, ${js(sessionId)}: [] } }); return true; })()`);
  await sleep(150);
  if (paths.length === 0) return;
  await ev(`(async () => { await ${STORE}.getState().attachPaths(${js(sessionId)}, ${js(paths)}); return true; })()`);
  await until(() => ev(`document.querySelectorAll('.session-pane .composer-files > .composer-attach-item').length === ${paths.length}`), 10_000, "attachments attached");
  await sleep(700);
}

async function clickPointer(selector, side = "center") {
  const pt = await ev(`(() => {
    const el = [...document.querySelectorAll(${js(selector)})].find((e) => e.getBoundingClientRect().width > 0);
    if (!el) return null;
    const r = el.getBoundingClientRect();
    const x = ${js(side)} === "right" ? Math.round(r.right - 16) : Math.round(r.left + r.width / 2);
    return { x, y: Math.round(r.top + r.height / 2) };
  })()`);
  if (!pt) return false;
  await page.send("Input.dispatchMouseEvent", { type: "mouseMoved", x: pt.x, y: pt.y });
  await page.send("Input.dispatchMouseEvent", { type: "mousePressed", x: pt.x, y: pt.y, button: "left", clickCount: 1 });
  await page.send("Input.dispatchMouseEvent", { type: "mouseReleased", x: pt.x, y: pt.y, button: "left", clickCount: 1 });
  await page.send("Input.dispatchMouseEvent", { type: "mouseMoved", x: 5, y: 5 });
  await sleep(450);
  return true;
}

async function foldIfOpen() {
  const open = await ev(`!!document.querySelector(".session-pane .prompter-stack[data-open]")`);
  if (!open) return;
  await clickPointer(".session-pane .prompter-stack[data-open] .prompter-stack-line", "right");
}

async function openTray() {
  if (!(await clickPointer(".session-pane .prompter-stack-pill"))) {
    await clickPointer(".session-pane .prompter-stack-line");
  }
}

const measure = () => ev(`(() => {
  const dock = [...document.querySelectorAll(".session-pane .composer-dock")].find((e) => e.getBoundingClientRect().width > 0);
  if (!dock) return null;
  const r = (n) => {
    if (!n) return null;
    const b = n.getBoundingClientRect();
    return { l: Math.round(b.left * 10) / 10, r: Math.round(b.right * 10) / 10, t: Math.round(b.top * 10) / 10, b: Math.round(b.bottom * 10) / 10, w: Math.round(b.width * 10) / 10, h: Math.round(b.height * 10) / 10 };
  };
  const card = dock.querySelector(":scope > .composer");
  const over = dock.querySelector(":scope > .composer-overstrip");
  const review = over?.querySelector(".what-changed");
  const reviewBtn = review?.querySelector(".composer-review");
  const pill = dock.querySelector(".prompter-stack-pill");
  const pillChevron = pill?.querySelector(".prompter-stack-chevron");
  const stack = dock.querySelector(":scope > .prompter-stack");
  const files = card?.querySelector(".composer-files");
  const ta = card?.querySelector(".composer-input");
  const plus = card?.querySelector(".composer-opts .composer-attach");
  const taBox = r(ta);
  const textStart = taBox && ta ? Math.round((taBox.l + parseFloat(getComputedStyle(ta).paddingLeft)) * 10) / 10 : null;
  const firstTile = files?.querySelector(".composer-attach-item:not([data-overflow]) > .attach-tile");
  const dockBox = r(dock);
  const overBox = r(over);
  const reviewBox = r(review);
  const pillBox = r(pill);
  const stackBox = r(stack);
  const cardBox = r(card);
  const you = dock.querySelector(".prompter-stack-pill .prompter-stack-you");
  return {
    prompter: dock.dataset.prompter ?? "classic",
    pane: Math.round(dock.closest(".session-pane").getBoundingClientRect().width),
    dock: dockBox,
    card: cardBox,
    over: overBox ? { ...overBox, overflowX: over.scrollWidth > over.clientWidth + 1 } : null,
    review: reviewBox ? { ...reviewBox, overflowX: review.scrollWidth > review.clientWidth + 1, btn: r(reviewBtn) } : null,
    pill: pillBox ? {
      ...pillBox,
      inOverstrip: !!over?.contains(pill),
      overflowX: pill.scrollWidth > pill.clientWidth + 1,
      chevron: r(pillChevron),
      text: pill.textContent,
      expanded: pill.getAttribute("aria-expanded"),
      controls: pill.getAttribute("aria-controls"),
      youColor: you ? getComputedStyle(you).color : null,
    } : null,
    stack: stackBox ? {
      ...stackBox,
      open: stack.hasAttribute("data-open"),
      visibleHeight: stackBox.h,
      rows: stack.querySelectorAll(".composer-queue-item, .stack-agent").length,
      tabs: [...stack.querySelectorAll('[role="tab"]')].map((t) => t.textContent),
      hasSendNow: !!stack.querySelector(".queue-send"),
      hasEdit: !!stack.querySelector(".queue-edit-btn"),
      hasDrop: !!stack.querySelector(".queue-drop"),
      hasOpenAgent: !!stack.querySelector(".stack-agent-open"),
    } : null,
    firstTileLeft: r(firstTile)?.l ?? null,
    textStart,
    plusRight: r(plus)?.r ?? null,
  };
})()`);

async function shoot(file) {
  await stub();
  const clip = await ev(`(() => {
    const dock = [...document.querySelectorAll(".session-pane .composer-dock")].find((e) => e.getBoundingClientRect().width > 0);
    const r = dock?.getBoundingClientRect();
    if (!r) return null;
    const padX = 24, padTop = 28, padBot = 20;
    return {
      x: Math.max(0, Math.round(r.left - padX)),
      y: Math.max(0, Math.round(r.top - padTop)),
      width: Math.round(r.width + padX * 2),
      height: Math.round(r.height + padTop + padBot),
    };
  })()`);
  if (clip) await app.screenshot(path.join(OUT, file), clip);
  console.log(`SHOT ${file}`);
}

async function key(k, code, vk, text) {
  await page.send("Input.dispatchKeyEvent", { type: "keyDown", key: k, code, windowsVirtualKeyCode: vk, ...(text ? { text } : {}) });
  await page.send("Input.dispatchKeyEvent", { type: "keyUp", key: k, code, windowsVirtualKeyCode: vk });
  await sleep(450);
}

const trayFrames = (trigger) => ev(`new Promise((resolve) => {
  const tray = document.querySelector(".session-pane .prompter-stack");
  const button = document.querySelector(${js(trigger)});
  const frames = [];
  const sample = () => {
    const style = getComputedStyle(tray);
    frames.push({ height: Math.round(tray.getBoundingClientRect().height), translate: style.translate });
  };
  sample();
  button.click();
  const started = performance.now();
  function frame(now) {
    sample();
    if (now - started < 460) requestAnimationFrame(frame);
    else resolve(frames);
  }
  requestAnimationFrame(frame);
})`);

async function checkTrayMotion() {
  const pill = ".session-pane .prompter-stack-pill";
  const head = ".session-pane .prompter-stack-line";
  const opening = await trayFrames(pill);
  const closing = await trayFrames(head);
  for (const [name, frames] of [["opens", opening], ["closes", closing]]) {
    const first = frames[0].height;
    const last = frames.at(-1).height;
    const heights = [...new Set(frames.map(({ height }) => height))];
    const middle = heights.filter((height) => height > Math.min(first, last) + 1 && height < Math.max(first, last) - 1);
    row(`the tray ${name} through intermediate heights`, (name === "opens" ? first === 0 && last > 36 : first > 36 && last === 0) && middle.length >= 2, heights);
  }

  await ev(`window.realm.motion.set("on")`);
  await until(() => ev(`matchMedia("(prefers-reduced-motion: reduce)").matches`), 5000, "Reduce motion on");
  const reduced = [...await trayFrames(pill), ...await trayFrames(head)];
  row("Reduce motion opens and closes without travel",
    reduced.every(({ translate }) => translate === "none") && new Set(reduced.map(({ height }) => height)).size <= 3,
    [...new Set(reduced.map(({ height, translate }) => `${height}px, ${translate}`))]);
}

const near = (a, b, tol = 1) => a !== null && b !== null && a !== undefined && b !== undefined && Math.abs(a - b) <= tol;

try {
  await page.send("Emulation.setFocusEmulationEnabled", { enabled: true });
  await main.eval(`require("electron").BrowserWindow.getAllWindows()[0].setSize(${W}, ${H})`);
  await setupLiveSpace(page, "Atlas");
  api = rpc(app.ports.server, await daemonToken(app.home));
  await api.ready;
  fs.mkdirSync(path.join(app.home, "themes"), { recursive: true });
  fs.writeFileSync(path.join(app.home, "themes", "atomize-color-theme.json"), JSON.stringify(ATOMIZE, null, 2));
  for (const [keyName, value] of Object.entries(LOOK)) await api.call("settings.set", { key: keyName, value });
  await ev(`(async () => {
    const s = ${STORE}.getState();
    await s.setThemeName("light", "one");
    await s.setThemeName("dark", "atomize-color-theme");
    await s.setBackground("sky-canyon");
    await s.setPaneAlpha(0);
    await s.setLowPower(false);
    return true;
  })()`);
  await page.send("Emulation.setDeviceMetricsOverride", { width: W, height: H, deviceScaleFactor: 2, mobile: false });
  await ev(`(() => { const r = document.documentElement; r.removeAttribute("data-window-inactive");
    new MutationObserver(() => r.removeAttribute("data-window-inactive")).observe(r, { attributes: true, attributeFilter: ["data-window-inactive"] }); return true; })()`);
  await ev(`window.realm.motion.set("off")`);
  await until(() => ev(`!matchMedia("(prefers-reduced-motion: reduce)").matches`), 5000, "motion on");

  const [space] = await api.call("spaces.list", {});
  await api.call("agents.probe", { force: false });
  const { session, itemId } = await api.call("sessions.create", { spaceId: space.id, agentKind: "claude", model: "claude-opus-5-5", title: "Tray pill", permissionMode: "default" });
  sessionId = session.id;
  sessionCwd = session.cwd;
  await ev(`(async () => { const s = ${STORE}.getState(); await s.refreshSessions(${js(space.id)}); await s.refreshItems(${js(space.id)}); await s.openItem(${js(itemId)}); return true; })()`);
  await until(() => ev(`!!document.querySelector('.session-pane .composer-dock[data-layout="lifted"]')`), 20_000, "the lifted prompter");
  await sleep(500);
  await api.call("sessions.send", { id: sessionId, text: "Inspect the prompter tray pill.", attachments: [], mentions: [] });
  await sleep(1000);
  await until(() => ev(`${STORE}.getState().sessionStatus[${js(sessionId)}] !== "running"`), 30_000, "first turn to finish");
  await sleep(600);
  await ev(`(() => { const st = ${STORE}; const s = st.getState(); const e = s.transcripts[${js(sessionId)}]; if (!e) return false;
    st.setState({ transcripts: { ...s.transcripts, [${js(sessionId)}]: { ...e, t: { ...e.t, usage: { ...e.t.usage, contextTokens: 32000, contextWindow: 200000 } } } } }); return true; })()`);

  for (const mode of ["dark", "light"]) {
    await face(mode);
    await narrow(0);
    await layout("one-row-below");
    await attachList([]);
    await draft("continue");

    // 1. Closed with Review + compact tray pill (FYI state matching reference)
    await setReview(22);
    await seedStack({ fyi: 1 });
    await foldIfOpen();
    await page.send("Input.dispatchMouseEvent", { type: "mouseMoved", x: 5, y: 5 });
    await sleep(300);
    const closedFyi = await measure();
    row(`${mode} closed Review + FYI pill: height parity (28px), side-by-side gap 8px, no thick bar`,
      !!closedFyi?.pill && closedFyi.pill.inOverstrip && near(closedFyi.pill.h, closedFyi.review.h, 0.5)
        && near(closedFyi.pill.h, 28, 0.5) && near(closedFyi.pill.t, closedFyi.review.t, 1)
        && near(closedFyi.pill.l - closedFyi.review.r, 8, 1) && (closedFyi.stack?.visibleHeight ?? 0) === 0,
      { review: closedFyi?.review, pill: closedFyi?.pill, stackH: closedFyi?.stack?.visibleHeight });
    await shoot(`${TAG}-${mode}-closed-review-fyi.png`);

    // 2. Closed with Review + compact tray pill (queued + sub-agents with needs you)
    await seedStack({ queued: 2, agents: ["running", "waiting", "done"] });
    await foldIfOpen();
    const closedBoth = await measure();
    row(`${mode} closed Review + queued/sub-agents pill: 28px height, yellow needs-you, zero overflow`,
      !!closedBoth?.pill && closedBoth.pill.inOverstrip && near(closedBoth.pill.h, 28, 0.5)
        && !closedBoth.pill.overflowX && !closedBoth.over.overflowX && !!closedBoth.pill.youColor
        && (closedBoth.stack?.visibleHeight ?? 0) === 0,
      { review: closedBoth?.review, pill: closedBoth?.pill, stackH: closedBoth?.stack?.visibleHeight });
    await shoot(`${TAG}-${mode}-closed-review-both.png`);

    // 3. Closed with Review absent (tray pill alone, centered)
    await setReview(0);
    await seedStack({ fyi: 1 });
    await foldIfOpen();
    const noReview = await measure();
    const pillMid = noReview?.pill ? (noReview.pill.l + noReview.pill.r) / 2 : null;
    const dockMid = noReview?.dock ? (noReview.dock.l + noReview.dock.r) / 2 : null;
    row(`${mode} closed Review absent: tray pill centered alone above prompter`,
      !!noReview?.pill && !noReview.review && near(pillMid, dockMid, 2) && (noReview.stack?.visibleHeight ?? 0) === 0,
      { pillMid, dockMid, pill: noReview?.pill, stackH: noReview?.stack?.visibleHeight });
    await shoot(`${TAG}-${mode}-closed-no-review.png`);

    // 4. Open from behind the prompter — Review absent
    await openTray();
    const openNoRev = await measure();
    const noPointerRing = await ev(`!document.querySelector(".session-pane .prompter-stack-line:focus-visible")`);
    row(`${mode} open Review absent: sheet emerges behind prompter, no duplicate pill, no stray focus ring, actions intact`,
      !!openNoRev?.stack?.open && openNoRev.stack.visibleHeight > 60 && !openNoRev.pill && noPointerRing
        && !openNoRev.over && openNoRev.stack.hasSendNow && openNoRev.stack.hasEdit && openNoRev.stack.hasDrop,
      { pill: openNoRev?.pill, over: openNoRev?.over, noPointerRing, stack: openNoRev?.stack });
    await shoot(`${TAG}-${mode}-open-no-review.png`);

    // 5. Open from behind the prompter — Review present (both queued + sub-agents)
    await setReview(22);
    await seedStack({ queued: 2, agents: ["running", "waiting", "done"] });
    await foldIfOpen();
    await openTray();
    const openWithRev = await measure();
    row(`${mode} open Review present: Review stays above sheet, no duplicate pill, tabs & actions intact`,
      !!openWithRev?.stack?.open && !openWithRev.pill && !!openWithRev.review
        && openWithRev.review.b <= openWithRev.stack.t + 1 && openWithRev.stack.tabs.length === 2
        && openWithRev.stack.hasOpenAgent,
      { review: openWithRev?.review, pill: openWithRev?.pill, stack: openWithRev?.stack });
    await shoot(`${TAG}-${mode}-open-with-review.png`);
    await foldIfOpen();

    // 6. Narrow widths with Review + tray pill
    await setReview(22);
    await seedStack({ fyi: 1 });
    await foldIfOpen();
    for (const px of [420, 340, 320]) {
      await narrow(px);
      const nar = await measure();
      const reviewBtnOk = !!nar?.review?.btn && nar.review.btn.w >= 48 && near(nar.review.btn.h, 22, 0.5);
      const pillInside = !!nar?.pill && nar.pill.l >= nar.dock.l - 1 && nar.pill.r <= nar.dock.r + 1;
      const reviewInside = !!nar?.review && nar.review.l >= nar.dock.l - 1 && nar.review.r <= nar.dock.r + 1;
      const chevronInside = !!nar?.pill?.chevron && nar.pill.chevron.r <= nar.pill.r + 1;
      row(`${mode} narrow ${px}px (Review + 1 FYI): zero overflow, Review button uncrushed, chevron inside`,
        !!nar?.pill && !nar.over.overflowX && !nar.pill.overflowX && !nar.review.overflowX
          && reviewBtnOk && pillInside && reviewInside && chevronInside,
        { pane: nar?.pane, dock: nar?.dock, review: nar?.review, pill: nar?.pill });
      await shoot(`${TAG}-${mode}-narrow-${px}.png`);

      // Also verify narrow with long combined queued + sub-agents
      await seedStack({ queued: 2, agents: ["running", "waiting", "done"] });
      await foldIfOpen();
      const narBoth = await measure();
      const bothInside = !!narBoth?.pill && narBoth.pill.l >= narBoth.dock.l - 1 && narBoth.pill.r <= narBoth.dock.r + 1;
      const bothChev = !!narBoth?.pill?.chevron && narBoth.pill.chevron.r <= narBoth.pill.r + 1;
      row(`${mode} narrow ${px}px (Review + queued/sub-agents): zero overflow, chevron inside`,
        !!narBoth?.pill && !narBoth.over.overflowX && !narBoth.pill.overflowX && bothInside && bothChev,
        { pane: narBoth?.pane, pill: narBoth?.pill, review: narBoth?.review });
      await seedStack({ fyi: 1 });
      await foldIfOpen();
    }
    await narrow(0);

    // 7. Combined prototype: media respecting + gutter + multi-line draft + compact tray pill beside Review
    await draft(MULTILINE_DRAFT);
    await attachList([SHOT_ASSET]);
    await setReview(22);
    await seedStack({ fyi: 1 });
    await foldIfOpen();
    const combined = await measure();
    row(`${mode} combined prototype: media aligned with text past + gutter AND compact tray pill beside Review`,
      !!combined?.pill && near(combined.pill.h, combined.review.h, 0.5) && near(combined.pill.t, combined.review.t, 1)
        && near(combined.firstTileLeft, combined.textStart, 1) && combined.firstTileLeft > combined.plusRight
        && (combined.stack?.visibleHeight ?? 0) === 0,
      { review: combined?.review, pill: combined?.pill, firstTileLeft: combined?.firstTileLeft, textStart: combined?.textStart, plusRight: combined?.plusRight });
    await shoot(`${TAG}-${mode}-combined-prototype.png`);
  }

  // 8. Verify across one-row-below, one-row, and classic layouts (dark)
  await face("dark");
  await attachList([]);
  await draft("continue");
  await setReview(22);
  await seedStack({ queued: 1 });
  await foldIfOpen();
  for (const l of ["one-row-below", "one-row", "classic"]) {
    await layout(l);
    await sleep(300);
    const m = await measure();
    row(`layout ${l}: compact tray pill beside Review at 28px height, zero overflow`,
      !!m?.pill && m.pill.inOverstrip && near(m.pill.h, m.review.h, 0.5) && !m.over.overflowX
        && (m.stack?.visibleHeight ?? 0) === 0,
      { prompter: m?.prompter, review: m?.review, pill: m?.pill, stackH: m?.stack?.visibleHeight });
  }
  await layout("one-row-below");

  // 9. Keyboard traversal: Enter/Space open, Tab inside, Escape closes and returns focus to compact pill
  await seedStack({ queued: 2, agents: ["running", "done"] });
  await foldIfOpen();
  const focusPill = await ev(`(() => { const p = document.querySelector(".session-pane .prompter-stack-pill"); p?.focus(); return document.activeElement === p; })()`);
  await key("Enter", "Enter", 13, "\r");
  const afterEnter = await ev(`(() => {
    const s = document.querySelector(".session-pane .prompter-stack");
    const line = s?.querySelector(".prompter-stack-line");
    const pill = document.querySelector(".session-pane .prompter-stack-pill");
    return { open: !!s?.hasAttribute("data-open"), pillGone: !pill, focusOnHead: document.activeElement === line, expanded: line?.getAttribute("aria-expanded") };
  })()`);
  // Tab inside the open panel should reach tabs / row actions
  await key("Tab", "Tab", 9);
  const afterTab = await ev(`(() => {
    const s = document.querySelector(".session-pane .prompter-stack");
    const a = document.activeElement;
    return { insideStack: !!s?.contains(a), tag: a?.tagName, role: a?.getAttribute("role"), text: a?.textContent?.trim() };
  })()`);
  // Escape from inside open panel closes and returns focus to compact pill
  await key("Escape", "Escape", 27);
  const afterEsc = await ev(`(() => {
    const s = document.querySelector(".session-pane .prompter-stack");
    const p = document.querySelector(".session-pane .prompter-stack-pill");
    return { open: !!s?.hasAttribute("data-open"), pillBack: !!p, focusOnPill: document.activeElement === p, expanded: p?.getAttribute("aria-expanded") };
  })()`);
  // Space reopens, Space on head closes back to pill
  await key(" ", "Space", 32, " ");
  const afterSpaceOpen = await ev(`(() => {
    const s = document.querySelector(".session-pane .prompter-stack");
    const line = s?.querySelector(".prompter-stack-line");
    return { open: !!s?.hasAttribute("data-open"), focusOnHead: document.activeElement === line };
  })()`);
  await key(" ", "Space", 32, " ");
  const afterSpaceClose = await ev(`(() => {
    const s = document.querySelector(".session-pane .prompter-stack");
    const p = document.querySelector(".session-pane .prompter-stack-pill");
    return { open: !!s?.hasAttribute("data-open"), focusOnPill: document.activeElement === p };
  })()`);
  row("keyboard: Enter/Space open, Tab reaches panel controls, Escape/Space close and return focus to pill",
    focusPill && afterEnter.open && afterEnter.pillGone && afterEnter.focusOnHead && afterEnter.expanded === "true"
      && afterTab.insideStack && !afterEsc.open && afterEsc.pillBack && afterEsc.focusOnPill && afterEsc.expanded === "false"
      && afterSpaceOpen.open && afterSpaceOpen.focusOnHead && !afterSpaceClose.open && afterSpaceClose.focusOnPill,
    { focusPill, afterEnter, afterTab, afterEsc, afterSpaceOpen, afterSpaceClose });
  if (!BEFORE) await checkTrayMotion();
} catch (err) {
  row("the check ran to the end", false, String(err?.stack ?? err));
  await app.screenshot(path.join(OUT, `${TAG}-failure.png`)).catch(() => {});
} finally {
  api?.close();
  await app.stop();
  fs.rmSync(fakeHome, { recursive: true, force: true });
}
