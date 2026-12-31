import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { launchLiveApp, sleep, until } from "./lib/live-app.mjs";
import { daemonToken, tokenProtocols } from "./lib/daemon-token.mjs";
import { openFakeSession, setupLiveSpace } from "./lib/onboarding.mjs";

const OUT = process.env.LIVE_QUEUE_OUT ?? process.env.LIVE_OUT_DIR ?? path.join(os.tmpdir(), "realm-prompter-stack-live");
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

const fakeHome = fs.mkdtempSync(path.join(os.tmpdir(), "realm-prompter-stack-home-"));
const W = 1440, H = 900;
const app = await launchLiveApp({
  name: "prompter-stack", inspect: true, timeoutMs: 60_000,
  args: ["--disable-renderer-backgrounding", "--disable-background-timer-throttling", "--disable-backgrounding-occluded-windows"],
  env: { HOME: fakeHome, REALM_FAKE_STANDS_IN: "claude,codex", REALM_HTML_MENUS: "1" },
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

async function emulate() {
  await page.send("Emulation.setFocusEmulationEnabled", { enabled: true });
  await page.send("Emulation.setDeviceMetricsOverride", { width: W, height: H, deviceScaleFactor: 1, mobile: false });
  await page.send("Emulation.setEmulatedMedia", { features: [{ name: "prefers-reduced-transparency", value: "no-preference" }] });
  await ev(`(() => { const r = document.documentElement; r.removeAttribute("data-window-inactive");
    new MutationObserver(() => r.removeAttribute("data-window-inactive")).observe(r, { attributes: true, attributeFilter: ["data-window-inactive"] }); return true; })()`);
}

const ATOMIZE = {
  id: "atomize-color-theme", label: "Atomize", mode: "dark",
  seed: { bg: "#282c34", ink: "#abb2bf", accent: "#6494ed", green: "#43d08a", orange: "#e0c285", red: "#ff6347",
    syntax: { comment: "#5c6370", keyword: "#c678dd", string: "#98c379", number: "#d19a66", title: "#61afef", type: "#e5c07b", attr: "#e06c75" } },
  source: { file: "Atomize-color-theme.json", derived: [] },
};

const THEMES = { light: ["light", "one"], atomize: ["dark", ATOMIZE.id] };
let api;
async function theme(which) {
  const [mode, name] = THEMES[which];
  await api.call("settings.set", { key: `ui.themeName.${mode}`, value: name });
  await api.call("settings.set", { key: "ui.theme", value: mode });
  await until(() => ev(`document.documentElement.dataset.mode === ${js(mode)} && document.documentElement.dataset.theme === ${js(name)}`), 10_000, which);
  await sleep(800);
}

/* The prompter and what stacks over it, cropped to the dock with room above for an open sheet. */
async function crop(name) {
  await paintGround(); await stub();
  const b = await ev(`(() => { const d = [...document.querySelectorAll(".composer-dock")].find((e) => e.getBoundingClientRect().width > 0); const r = d?.getBoundingClientRect();
    if (!r) return null; const top = Math.max(0, r.top - 24); return { x: Math.max(0, r.left - 12), y: top, width: Math.min(${W}, r.width + 24), height: r.bottom + 12 - top }; })()`);
  const file = path.join(OUT, `${TAG}-${name}.png`);
  if (b) await app.screenshot(file, b);
  await ev(`(() => { document.documentElement.style.background = ""; return true; })()`);
  console.log(`SHOT ${path.basename(file)}`);
}

/* ── Seeding: the queue and the wait, written into the store the way the server's events leave them ── */
let lead;
const NAMES = ["Lint the theme tokens", "Port the folded line", "Check the light contrast", "Write the release note", "Shoot the narrow pane",
  "Audit the hover states", "Trim the motion tokens", "Measure the sheet height"];
const STEPS = [
  { text: "pnpm vitest run styles.test.ts", icon: "terminal", description: "Run the style guards" },
  { text: "apps/desktop/src/renderer/src/styles/prompter.css", icon: "artifact", fileAction: "Editing" },
  { text: "Reading the contrast floor before changing the yellow.", icon: "bot" },
];
const QUEUED = ["Once the tests pass, open the PR against main and wait for CI.", "Then shoot the folded line in One light and Rosé Pine.",
  "Check the narrow pane at 420px, nothing may clip mid-glyph.", "Write the Not covered section last.", "Ping me when the shots are up."];

const THEIRS = [["@cto", "The build is green on main. The icon change can go in whenever you are ready."], ["@design", "The second colour is in the file, violet on graphite."],
  ["@ops", "Nightly backup finished, nothing to do."], ["@cto", "Two reviews are waiting on you, neither is urgent."],
  ["@research", "The notes on the three competitors are in the folder."], ["@design", "I moved the empty state up by one step."]];

/** `restored`: how many of the queued were there before a restart. `others`: how many messages from other agents wait behind the person's. `agents`: a state per row ("waiting", "running", "done", "failed"). */
async function seed({ queued = 0, restored = 0, others = 0, agents = [] }, id = lead) {
  await ev(`(() => { const st = ${STORE}; const s = st.getState(); const lead = ${js(id)}; const now = Date.now();
    const row = s.sessions[lead];
    const agents = ${js(agents)};
    const ids = agents.map((_, i) => "01JSTACKCH1LD000000000000" + "ABCDEFGHJK"[i]);
    const queue = Array.from({ length: ${queued} }, (_, i) => ({ id: "q" + i, text: ${js(QUEUED)}[i], attachments: [], ts: now - (5 - i) * 1000, held: false, ...(i < ${restored} ? { restored: true } : {}) }))
      .concat(${js(THEIRS)}.slice(0, ${others}).map(([title, words], i) => ({ id: "o" + i, text: "From " + title + ": " + words, attachments: [], ts: now, held: false,
        fyi: true, from: { sessionId: "01JSTACKHOME00000000000000", title, teammateId: "01JSTACKTEAM00000000000000" } })));
    const outcome = { waiting: null, running: null, done: "done", failed: "failed" };
    const members = agents.map((state, i) => ({ sessionId: ids[i], title: "atlas - " + ${js(NAMES)}[i], outcome: outcome[state],
      summary: state === "done" ? "Done. The guard passes and the shots are in the folder." : state === "failed" ? "The build ran out of memory." : null }));
    const children = agents.map((state, i) => ({ session: { ...row, id: ids[i], title: members[i].title, parentSessionId: lead }, goal: ${js(NAMES)}[i],
      startedAt: now - (9 - i) * 61_000, settledAt: outcome[state] ? now - 20_000 : null, outcome: outcome[state], report: members[i].summary, activity: null }));
    const status = { ...s.sessionStatus }; const activity = { ...s.sessionActivity };
    agents.forEach((state, i) => { status[ids[i]] = state === "waiting" ? "waiting_permission" : state === "running" ? "running" : "idle";
      activity[ids[i]] = state === "waiting" ? { text: "Allow Bash: git push origin realm/stack", icon: "lock", ts: now } : { ...${js(STEPS)}[i % 3], ts: now }; });
    const groups = agents.length ? [{ id: "01JSTACKGR0UP000000000000A", status: "waiting", startedAt: now - 9 * 61_000, completedAt: null, elapsedMs: 0, members }] : [];
    st.setState({ sessionQueues: { ...s.sessionQueues, [lead]: queue }, delegationGroups: { ...s.delegationGroups, [lead]: groups },
      subagents: { ...s.subagents, [lead]: children }, sessionStatus: status, sessionActivity: activity,
      delegatedRuns: { ...s.delegatedRuns, [lead]: ids.map((id, i) => ({ sessionId: id, startedAt: children[i].startedAt, detached: false, owned: true })) } });
    return true; })()`);
  await sleep(700);
}


const fixtureDiff = (enabled) => ev(`(() => {
  const store = ${STORE};
  const state = store.getState();
  const cwd = state.sessions[${js(lead)}].cwd;
  if (!cwd) throw Error("Missing checkout");
  store.setState({ diffs: { ...state.diffs, [cwd]: ${js(enabled ? { totalFiles: 3, files: [{ path: "src/index.ts" }, { path: "src/styles.css" }, { path: "README.md" }] } : null)} } });
  return true;
})()`);
const pill = BEFORE ? ".prompter-stack-line" : ".prompter-queue-pill";
const key = async (name, code) => {
  await page.send("Input.dispatchKeyEvent", { type: "keyDown", key: name, code: name, windowsVirtualKeyCode: code, ...(name === "Enter" ? { text: "\r" } : {}) });
  await page.send("Input.dispatchKeyEvent", { type: "keyUp", key: name, code: name, windowsVirtualKeyCode: code });
};
const focus = (selector) => ev(`(() => { document.querySelector(${js(selector)}).focus(); return true; })()`);
const pointer = async (selector) => {
  const { x, y } = await ev(`(() => {
    const r = document.querySelector(${js(selector)}).getBoundingClientRect();
    return { x: r.left + r.width / 2, y: r.top + r.height / 2 };
  })()`);
  await page.send("Input.dispatchMouseEvent", { type: "mouseMoved", x, y });
  for (const type of ["mousePressed", "mouseReleased"]) {
    await page.send("Input.dispatchMouseEvent", { type, x, y, button: "left", clickCount: 1 });
  }
};
const trayVisible = () => ev(`(() => {
  const tray = document.querySelector(".prompter-stack[data-open]");
  return !!tray?.checkVisibility() && tray.querySelector(".prompter-stack-body").clientHeight > 0;
})()`);
try {
  await main.eval(`require("electron").BrowserWindow.getAllWindows()[0].setSize(${W}, ${H})`);
  await emulate();
  await setupLiveSpace(page, "Atlas");
  api = rpc(app.ports.server, await daemonToken(app.home));
  await api.ready;
  const session = await openFakeSession(page, api.call, "Queue and review");
  lead = session.id;
  fs.mkdirSync(path.join(app.home, "themes"), { recursive: true });
  fs.writeFileSync(path.join(app.home, "themes", `${ATOMIZE.id}.json`), JSON.stringify(ATOMIZE));
  await ev(`(async () => { await ${STORE}.getState().refreshCustomThemes(); return true; })()`);
  await api.call("sessions.send", { id: lead, text: "Prepare the release notes.", attachments: [], mentions: [] });
  await sleep(2000);
  for (const t of ["light", "atomize"]) {
    await theme(t);
    await seed({});
    await seed({ queued: 2, others: 1, agents: ["running", "done"] });
    await fixtureDiff(true);
    await until(() => ev(`!!document.querySelector(".what-changed")`), 5000, "Review");
    await crop(t + "-collapsed");
    if (!BEFORE) row(t + " Review and queue share a row and height", await ev(`(() => {
      const review = document.querySelector(".what-changed").getBoundingClientRect();
      const queue = document.querySelector(".prompter-queue-pill").getBoundingClientRect();
      return review.height === queue.height && review.top === queue.top && review.right < queue.left;
    })()`));
    const frames = [];
    const record = t === "atomize" && !BEFORE;
    if (record) {
      page.on("Page.screencastFrame", (frame) => {
        frames.push(frame);
        page.send("Page.screencastFrameAck", { sessionId: frame.sessionId }).catch(() => {});
      });
      await page.send("Page.startScreencast", { format: "jpeg", quality: 85, everyNthFrame: 1 });
      await sleep(150);
    }
    await focus(pill);
    await key("Enter", 13);
    await sleep(450);
    const openedByKey = await trayVisible();
    row(t + " Enter opens the tray", openedByKey);
    if (openedByKey) await crop(t + "-expanded");
    if (BEFORE) await focus(pill);
    else {
      await key("Tab", 9);
      row(t + " Tab reaches the close control", await ev(`document.activeElement.matches(".prompter-stack-line")`));
    }
    await key("Enter", 13);
    await sleep(450);
    if (record) {
      await page.send("Page.stopScreencast");
      const dir = path.join(OUT, "opening-and-closing");
      fs.mkdirSync(dir, { recursive: true });
      for (const [index, frame] of frames.entries()) {
        fs.writeFileSync(path.join(dir, `frame-${String(index).padStart(3, "0")}.jpg`), Buffer.from(frame.data, "base64"));
      }
      row("Atomize transition recorded", frames.length >= 4, frames.length);
    }
    row(t + " folds and returns focus", await ev(`document.activeElement.matches(${js(pill)}) && !document.querySelector(".prompter-stack[data-open]")`));
    if (await trayVisible()) await pointer(BEFORE ? pill : ".prompter-stack-end");
    await pointer(pill);
    await sleep(500);
    const openedByPointer = await trayVisible();
    row(t + " pointer opens a visible tray", openedByPointer);
    if (openedByPointer) {
      await crop(t + "-pointer-open");
      if (!openedByKey) await crop(t + "-expanded");
      await pointer(".prompter-stack-end");
      await sleep(350);
    }
    await ev(`(() => { const pane = document.querySelector(".session-pane"); pane.style.setProperty("width", "320px", "important"); pane.style.setProperty("max-width", "320px", "important"); return true; })()`);
    await sleep(300);
    await crop(t + "-narrow");
    row(t + " narrow controls fit", await ev(`[...document.querySelectorAll(".composer-overstrip")].every(e => e.scrollWidth <= e.clientWidth + 1)`));
    await fixtureDiff(false);
    await crop(t + "-without-review");
    if (!BEFORE) {
      await seed({ others: 1 });
      row(t + " keeps the FYI-only label", await ev(`document.querySelector(".prompter-queue-pill").textContent === "1 FYI"`));
      await crop(t + "-fyi-only");
    }
    await ev(`(() => { const pane = document.querySelector(".session-pane"); pane.style.removeProperty("width"); pane.style.removeProperty("max-width"); return true; })()`);
  }
} finally {
  api?.close();
  await app.stop();
  fs.rmSync(fakeHome, { recursive: true, force: true });
}
