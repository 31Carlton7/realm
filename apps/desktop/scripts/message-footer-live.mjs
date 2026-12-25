/**
 * Live check for the row under an assistant message (pnpm build, then:
 * node apps/desktop/scripts/message-footer-live.mjs; pictures land in LIVE_SHOT_DIR).
 *
 * A scratch home, the scripted agent only, so no turn here is billed. Four sessions each end on one
 * shape of turn: a plain answer, one with the session's closing line under it, one whose sub-agent is
 * still working (an open deferred wait), and one that edited a file in the checkout (the edit card and
 * the footer bar). Each is pointed at, the way a reader brings its actions and its time up, and then
 * measured: the message, the actions, the time, the closing line and the wait line are each a real box,
 * and no two of them overlap. jsdom lays every box out at zero, so only a window can say this.
 *
 * Captured dark and light, plus the thumbs-up under the pointer. Ports: LIVE_CDP_PORT / LIVE_SERVER_PORT
 * (9223 / 8788). Kills only what it started, writes only into a scratch dir.
 */
import { execFileSync } from "node:child_process";
import { connect } from "node:net";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { daemonToken, stopDaemons, tokenProtocols } from "./lib/daemon-token.mjs";
import { spawnLiveElectron } from "./lib/live-app.mjs";
import { MOD_KEY } from "./lib/mod-key.mjs";

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../..");
const CDP_PORT = Number(process.env.LIVE_CDP_PORT ?? 9223), SERVER_PORT = Number(process.env.LIVE_SERVER_PORT ?? 8788);
const shots = process.env.LIVE_SHOT_DIR ?? path.join(os.tmpdir(), "realm-message-footer");
const scratch = fs.mkdtempSync(path.join(os.tmpdir(), "realm-message-footer-live-"));
const home = path.join(scratch, "home");
const WINDOW = { width: 1180, height: 820 };
let electron = null;
let api = null;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function portFree(port) {
  return new Promise((resolve) => {
    const s = connect({ port, host: "127.0.0.1" });
    s.once("connect", () => { s.destroy(); resolve(false); });
    s.once("error", () => resolve(true));
  });
}

async function until(fn, ms, tag) {
  const t0 = Date.now();
  for (;;) {
    const v = await fn();
    if (v) return v;
    if (Date.now() - t0 > ms) throw new Error(`timeout:${tag}`);
    await sleep(100);
  }
}

function cdp(wsUrl) {
  const ws = new WebSocket(wsUrl);
  let id = 0;
  const pending = new Map();
  const errors = [];
  const ready = new Promise((res) => ws.addEventListener("open", res));
  ws.addEventListener("message", (m) => {
    const msg = JSON.parse(m.data);
    if (msg.id !== undefined) pending.get(msg.id)?.(msg);
    else if (msg.method === "Runtime.consoleAPICalled" && msg.params.type === "error") {
      errors.push(msg.params.args.map((a) => a.value ?? a.description ?? "").join(" ").slice(0, 300));
    }
  });
  return {
    ready, errors,
    send: (method, params) => new Promise((res, rej) => {
      const i = ++id;
      pending.set(i, (msg) => (msg.error ? rej(new Error(msg.error.message)) : res(msg.result)));
      ws.send(JSON.stringify({ id: i, method, params }));
    }),
  };
}

function rpc(port, token) {
  const ws = new WebSocket(`ws://127.0.0.1:${port}`, tokenProtocols(token));
  let id = 0;
  const pending = new Map();
  const ready = new Promise((res) => ws.addEventListener("open", res));
  ws.addEventListener("message", (m) => {
    const msg = JSON.parse(m.data);
    if (msg.id !== undefined) pending.get(msg.id)?.(msg);
  });
  return {
    ready,
    call: (method, params) => new Promise((res, rej) => {
      const i = String(++id);
      pending.set(i, (msg) => (msg.ok ? res(msg.result) : rej(new Error(`${method}: ${msg.error?.message}`))));
      ws.send(JSON.stringify({ id: i, method, params }));
    }),
    close: () => ws.close(),
  };
}

const HELPERS = `
window.__live = window.__live ?? {
  setInput(el, value) {
    const set = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value").set;
    set.call(el, value); el.dispatchEvent(new Event("input", { bubbles: true }));
  },
  /** The pane of the session under test: its first prompt is one of this script's, never a sub-agent's brief. */
  pane() { return [...document.querySelectorAll(".session-pane")].find((p) => p.getBoundingClientRect().width > 0
    && [...p.querySelectorAll(".msg-user")].some((u) => /^FT (plain|summary|wait|edit)$/.test(u.textContent.trim()))); },
  rect(el) {
    if (!el) return null;
    const b = el.getBoundingClientRect();
    if (b.width === 0 || b.height === 0) return null;
    let shown = true;
    for (let e = el; e && e !== document.body; e = e.parentElement) if (getComputedStyle(e).opacity === "0") shown = false;
    return { x: Math.round(b.x), y: Math.round(b.y), w: Math.round(b.width), h: Math.round(b.height), bottom: Math.round(b.bottom), right: Math.round(b.right), shown };
  },
  /** The boxes at the foot of the last answer: the prose, its actions, its time, the closing line and a wait. */
  foot() {
    const col = __live.pane()?.querySelector(".transcript-col");
    if (!col) return null;
    const row = [...col.querySelectorAll(".msg-assistant-row")].pop();
    const body = row ? [...row.querySelectorAll(".msg-assistant > *")].filter((e) => e.getBoundingClientRect().height > 0).pop() : null;
    const actions = col.querySelector(".msg-actions");
    const time = col.querySelector(".msg-footer-timing") ?? [...col.querySelectorAll(":scope > .msg-run")].pop();
    const summary = col.querySelector(".msg-transcript-summary");
    const wait = col.querySelector(".delegation-wait-inline, .delegation-wait-tray, [class*=delegation-wait]");
    const buttons = actions ? [...actions.querySelectorAll(".msg-action")].map((b) => ({ label: b.getAttribute("aria-label"), ...__live.rect(b) })) : [];
    // The actions are the buttons themselves: the time shares their row's box by design.
    const shown = buttons.filter((b) => b.shown && b.w);
    const union = shown.length ? { x: Math.min(...shown.map((b) => b.x)), y: Math.min(...shown.map((b) => b.y)), right: Math.max(...shown.map((b) => b.right)),
      bottom: Math.max(...shown.map((b) => b.bottom)), shown: true } : null;
    if (union) Object.assign(union, { w: union.right - union.x, h: union.bottom - union.y });
    return { body: __live.rect(body), actions: union, time: __live.rect(time), summary: __live.rect(summary), wait: __live.rect(wait),
      buttons, timeText: time?.textContent?.trim() ?? null };
  },
  centre(sel) {
    const e = __live.pane()?.querySelector(sel);
    if (!e) return null;
    const b = e.getBoundingClientRect();
    return { x: Math.round(b.x + b.width / 2), y: Math.round(b.y + b.height / 2) };
  },
  thumb() {
    const b = __live.pane()?.querySelector('.msg-action[aria-label="Good response"]');
    if (!b) return null;
    const s = getComputedStyle(b);
    return { background: s.backgroundColor, shadow: s.boxShadow, outline: s.outlineStyle + " " + s.outlineWidth, radius: s.borderRadius };
  },
};
void 0`;

async function evalIn(c, expr) {
  const r = await c.send("Runtime.evaluate", { expression: HELPERS + ";\n" + expr, awaitPromise: true, returnByValue: true });
  if (r.exceptionDetails) throw new Error(`page exception: ${r.exceptionDetails.exception?.description ?? r.exceptionDetails.text}`);
  return r.result.value;
}

const check = (name, cond, detail) => {
  if (!cond) process.exitCode = 1;
  console.log(`${cond ? "PASS" : "FAIL"} ${name}${detail !== undefined ? " " + JSON.stringify(detail) : ""}`);
};

const moveTo = (c, { x, y }) => c.send("Input.dispatchMouseEvent", { type: "mouseMoved", x, y });

/** The window's material is not in the DOM, so the root gets a stand-in ground for the capture alone. */
async function shot(c, name, clip) {
  await evalIn(c, `(() => { const r = document.documentElement; r.style.background = r.dataset.mode === "light" ? "#e9e9ec" : "#17181b"; return true; })()`);
  try {
    const { data } = await c.send("Page.captureScreenshot", { format: "png", ...(clip ? { clip: { ...clip, scale: 1 } } : {}) });
    const file = path.join(shots, `${name}.png`);
    fs.writeFileSync(file, Buffer.from(data, "base64"));
    console.log(`SHOT ${file}`);
  } finally {
    await evalIn(c, `(() => { document.documentElement.style.background = ""; return true; })()`);
  }
}

const keyWindow = (c) => evalIn(c, `(() => { const root = document.documentElement;
  const clear = () => { root.removeAttribute("data-window-inactive"); root.removeAttribute("data-quiet"); };
  clear(); new MutationObserver(clear).observe(root, { attributes: true, attributeFilter: ["data-window-inactive", "data-quiet"] }); return true; })()`);

async function setTheme(c, face) {
  await evalIn(c, `(() => { if (!document.querySelector(".palette input")) window.dispatchEvent(new KeyboardEvent("keydown", { key: "k", ${MOD_KEY}: true, bubbles: true })); return true; })()`);
  await until(() => evalIn(c, `!!document.querySelector(".palette input")`), 5000, "the palette");
  const label = `Theme: ${face[0].toUpperCase()}${face.slice(1)}`;
  await evalIn(c, `__live.setInput(document.querySelector(".palette input"), ${JSON.stringify(label)}); true`);
  await until(() => evalIn(c, `(() => { const hit = [...document.querySelectorAll(".palette-list [role=option]")].find((o) => o.querySelector(".palette-label")?.textContent.trim() === ${JSON.stringify(label)});
    if (!hit) return null; hit.click(); return true; })()`), 4000, label);
  await until(() => evalIn(c, `document.documentElement.dataset.mode === "${face}"`), 5000, `the ${face} face`);
  await sleep(800);
}

async function openSession(c, id, title) {
  const row = `.sb-row[data-session="${id}"] button.item-row`;
  await until(() => evalIn(c, `!!document.querySelector(${JSON.stringify(row)})`), 20_000, `row ${title}`);
  await evalIn(c, `document.querySelector(${JSON.stringify(row)}).click(); true`);
  await until(() => evalIn(c, `!!document.querySelector(${JSON.stringify(row)}).closest(".sb-row").dataset.active && !!__live.foot()?.body`), 10_000, `the transcript of ${title}`);
  await sleep(600);
}

const git = (cwd, ...args) => execFileSync("git", ["-c", "user.email=live@example.com", "-c", "user.name=Live", "-c", "commit.gpgsign=false", ...args], { cwd, encoding: "utf8" });

const ANSWER = [
  "These are CI hours, not calendar time saved. Agents work in parallel, so the per-PR figure is the one you'll feel.",
  "It matters most for stacked slices, where each PR waits on the one below it, so a burst of three or more pushes at once can still queue briefly. I'll check that against the PR's real timings.",
].join("\n\n");

const CASES = [
  { title: "Plain answer", prompt: "FT plain", note: "a turn without a closing line" },
  { title: "Closing line", prompt: "FT summary", note: "a turn with the session's closing line" },
  { title: "Open wait", prompt: "FT wait", note: "a turn whose sub-agent is still working" },
  { title: "Edited turn", prompt: "FT edit", note: "a turn that edited a file" },
];

const overlap = (a, b) => a && b && a.x < b.right && b.x < a.right && a.y < b.bottom && b.y < a.bottom;

async function measure(c, label) {
  // Pointed at, the way a reader brings the actions and the time up.
  const at = await evalIn(c, `(() => { const b = __live.foot().body; return { x: b.x + 40, y: b.y + Math.round(b.h / 2) }; })()`);
  await moveTo(c, at);
  await sleep(500);
  const foot = await evalIn(c, `__live.foot()`);
  const boxes = Object.entries({ body: foot.body, actions: foot.actions, time: foot.time, summary: foot.summary, wait: foot.wait }).filter(([, b]) => b);
  const clashes = [];
  for (let i = 0; i < boxes.length; i++) for (let j = i + 1; j < boxes.length; j++) {
    const [an, a] = boxes[i], [bn, b] = boxes[j];
    if (a.shown && b.shown && overlap(a, b)) clashes.push(`${an}×${bn}`);
  }
  check(`${label}: no two of message, actions, time, closing line and wait overlap`, clashes.length === 0, { clashes, ...Object.fromEntries(boxes) });
  return foot;
}

async function main() {
  fs.mkdirSync(shots, { recursive: true });
  for (const p of [CDP_PORT, SERVER_PORT]) if (!(await portFree(p))) throw new Error(`port ${p} is in use, refusing to run`);

  const script = path.join(scratch, "script.json");
  fs.writeFileSync(script, JSON.stringify([
    { on: "FT plain", emit: [{ kind: "text", text: ANSWER }] },
    { on: "FT summary", emit: [
      { kind: "tool", name: "Read", input: { file_path: "README.md" }, result: "# Garden" },
      { kind: "tool", name: "Bash", input: { command: "ls" }, result: "README.md" },
      { kind: "text", text: ANSWER },
    ] },
    { on: "FT wait", emit: [
      { kind: "call", tool: "realm-agent__agent_start", input: { title: "Find a discount", goal: "FT child hold" } },
      { kind: "call", tool: "realm-agent__agent_wait", input: { deferred: true } },
      { kind: "text", text: ANSWER },
    ] },
    { on: "FT child hold", emit: [{ kind: "tool", name: "Bash", input: { command: "sleep 900" }, result: "done", holdMs: 900_000 }] },
    { on: "FT edit", emit: [
      { kind: "tool", name: "Edit", input: { file_path: "src/app.ts", old_string: "\"hello\"", new_string: "\"hello, gardener\"" }, result: "The file src/app.ts has been updated.", apply: true },
      { kind: "text", text: ANSWER },
    ] },
  ]));

  const wrapper = path.join(scratch, "wrapper.mjs");
  fs.writeFileSync(wrapper, ['import { app } from "electron";', 'app.setPath("userData", process.env.LIVE_USER_DATA);', "await import(process.env.LIVE_MAIN);"].join("\n"));
  const mainLog = fs.createWriteStream(path.join(scratch, "main.log"));
  electron = spawnLiveElectron([wrapper, "--disable-backgrounding-occluded-windows", "--disable-renderer-backgrounding", "--disable-background-timer-throttling"], {
    env: { ...process.env, REALM_HOME: home, REALM_ENABLE_FAKE_AGENT: "1", REALM_FAKE_SCRIPT: script, REALM_HTML_MENUS: "1",
      REALM_GH_BIN: path.join(scratch, "no-gh"), REALM_PORT: String(SERVER_PORT), REALM_DEVTOOLS_PORT: String(CDP_PORT),
      REALM_SERVER_ENTRY: path.join(repoRoot, "apps/server/dist/main.js"),
      LIVE_USER_DATA: path.join(scratch, "userData"), LIVE_MAIN: path.join(repoRoot, "apps/desktop/out/main/index.js") },
    stdio: ["ignore", "pipe", "pipe"],
  });
  electron.stderr.pipe(mainLog); electron.stdout.pipe(mainLog);

  const targets = () => fetch(`http://127.0.0.1:${CDP_PORT}/json/list`).then((r) => r.json()).catch(() => []);
  // The main window, not quick chat or another page Realm keeps.
  const mainPage = async () => {
    for (const t of (await targets()).filter((x) => x.type === "page" && x.url.startsWith("file://"))) {
      const k = cdp(t.webSocketDebuggerUrl);
      try { await k.ready; if (await evalIn(k, `window.realm ? (window.realm.surface ?? "window") : null`) === "window") return t; } catch { /* gone */ }
    }
    return null;
  };
  const target = await until(mainPage, 60_000, "renderer target");
  const c = cdp(target.webSocketDebuggerUrl);
  await c.ready;
  await c.send("Runtime.enable");
  await c.send("Emulation.setFocusEmulationEnabled", { enabled: true });
  await c.send("Page.enable");
  await keyWindow(c);
  // The first run is a few steps, each a submit, and ends on the new space's own session.
  await until(() => evalIn(c, `!!document.querySelector("form.onboarding")`), 60_000, "first run");
  for (let i = 0; i < 10 && await evalIn(c, `!!document.querySelector("form.onboarding")`); i++) {
    await evalIn(c, `(() => { document.querySelector("form.onboarding")?.requestSubmit(); return true; })()`);
    await sleep(1500);
  }
  await until(() => evalIn(c, `!document.querySelector("form.onboarding") && !!document.querySelector(".composer")`), 60_000, "composer");
  await c.send("Emulation.setDeviceMetricsOverride", { width: WINDOW.width, height: WINDOW.height, deviceScaleFactor: 2, mobile: false });

  api = rpc(SERVER_PORT, await daemonToken(home));
  await api.ready;
  const [first] = await until(async () => { const all = await api.call("sessions.listAllFull", {}); return all.length ? all : null; }, 15_000, "a session");
  await api.call("sessions.setAgent", { id: first.id, agentKind: "fake" });
  const cwd = first.cwd;
  fs.mkdirSync(path.join(cwd, "src"), { recursive: true });
  fs.writeFileSync(path.join(cwd, "README.md"), "# Garden\n");
  fs.writeFileSync(path.join(cwd, "src/app.ts"), "export const greet = () => \"hello\";\n");
  git(cwd, "init", "-q", "-b", "main");
  git(cwd, "add", "-A");
  git(cwd, "commit", "-qm", "Start");

  // The first run's own session holds the window in its "ready" view until it has a message.
  await api.call("sessions.send", { id: first.id, text: "FT plain", attachments: [], mentions: [] });
  await until(() => evalIn(c, `!!document.querySelector(".app-rail") && !document.querySelector(".onboarding-ready-shell")`), 30_000, "the main window");
  const [space] = await api.call("spaces.list", {});
  for (const k of CASES) {
    const { session } = await api.call("sessions.create", { spaceId: space.id, agentKind: "fake", title: k.title, permissionMode: "bypassPermissions" });
    k.id = session.id;
    await api.call("sessions.send", { id: session.id, text: k.prompt, attachments: [], mentions: [] });
    await until(async () => (await api.call("sessions.get", { id: session.id })).status === "idle", 30_000, `${k.title} settles`);
    await sleep(400);
  }

  for (const face of ["dark", "light"]) {
    await setTheme(c, face);
    for (const k of CASES) {
      await openSession(c, k.id, k.title);
      if (k.title === "Open wait") {
        await moveTo(c, { x: 4, y: WINDOW.height - 4 });
        await sleep(500);
        const rest = await evalIn(c, `(() => { const p = __live.pane(); return { waiting: !!p.querySelector(".transcript-wrap[data-delegation-waiting]"),
          opacity: getComputedStyle(p.querySelector(".msg-actions")).opacity }; })()`);
        check(`${face}: with the wait open the row keeps its place and stays quiet until the answer is pointed at`, rest.waiting && rest.opacity === "0", rest);
      }
      const foot = await measure(c, `${face} · ${k.note}`);
      if (face === "dark") note(`${k.title} footer`, foot);
      const top = Math.max(0, (foot.body?.y ?? 0) - 60);
      const bottom = Math.max(foot.summary?.bottom ?? 0, foot.time?.bottom ?? 0, foot.actions?.bottom ?? 0, foot.wait?.bottom ?? 0, foot.body?.bottom ?? 0) + 24;
      const x = Math.max(0, (foot.body?.x ?? 0) - 40);
      const clip = { x, y: top, width: Math.min(WINDOW.width - x, 800), height: Math.min(WINDOW.height - top, bottom - top) };
      await shot(c, `${k.title.toLowerCase().replaceAll(" ", "-")}-${face}`, clip);
      if (k.title === "Closing line") {
        const thumb = await evalIn(c, `__live.centre('.msg-action[aria-label="Good response"]')`);
        await moveTo(c, { x: thumb.x - 3, y: thumb.y });
        await moveTo(c, thumb);
        const style = await until(async () => { const t = await evalIn(c, `__live.thumb()`); return t.background !== "rgba(0, 0, 0, 0)" ? t : null; }, 3000, "the thumb's hover")
          .catch(() => evalIn(c, `__live.thumb()`));
        await sleep(300);
        note(`${face} thumbs-up under the pointer`, style);
        check(`${face}: the hovered thumb wears a fill and no edge or ring`, style.shadow === "none" && !/solid|auto/.test(style.outline) && style.background !== "rgba(0, 0, 0, 0)", style);
        await shot(c, `thumb-hover-${face}`, { x: thumb.x - 120, y: thumb.y - 50, width: 360, height: 100 });
      }
    }
  }
  check("no renderer console errors", c.errors.length === 0, c.errors.slice(0, 5));
}

const note = (name, detail) => console.log(`INFO ${name} ${JSON.stringify(detail)}`);

main()
  .catch((e) => { console.error("ERROR", e.message); process.exitCode = 1; })
  .finally(async () => {
    api?.close();
    electron?.kill("SIGTERM");
    await sleep(1500);
    electron?.kill("SIGKILL");
    await stopDaemons(home);
    fs.rmSync(scratch, { recursive: true, force: true });
    process.exit(process.exitCode ?? 0);
  });
