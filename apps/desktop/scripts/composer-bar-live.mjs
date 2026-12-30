/**
 * Live check for the prompter's control row across pane widths
 * (run with: node apps/desktop/scripts/composer-bar-live.mjs)
 *
 * The row's width depends on content nobody controls, and the pane it sits in can be a quarter of the
 * window. Whether that row degrades or simply gets cut in half is a question about BOXES, so it is
 * asked here rather than in jsdom, where every rect is zero and a chip sliced down the middle measures
 * exactly like one that fits.
 *
 * The session is put on a scratch repo with a long branch, real +/- counts and changed files: the
 * over-strip's "what changed" pill has something to say, and the branch — which the strip no longer
 * carries — is long enough that it would be noticed if it came back.
 *
 * Ports: env-overridable. Touches only a scratch dir; kills only the process it started.
 */
import { execFileSync } from "node:child_process";
import { connect } from "node:net";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { daemonToken, stopDaemons, tokenProtocols } from "./lib/daemon-token.mjs";
import { spawnLiveElectron } from "./lib/live-app.mjs";
import { openFakeSession, setupLiveSpace } from "./lib/onboarding.mjs";

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../..");
const CDP_PORT = Number(process.env.LIVE_CDP_PORT ?? 9345), SERVER_PORT = Number(process.env.LIVE_SERVER_PORT ?? 8912);
const scratch = fs.mkdtempSync(path.join(os.tmpdir(), "realm-bar-live-"));
/** Long, but not absurd — this is a branch name of the kind this repo's own worktrees carry. */
const BRANCH = "feature/prompter-composer-bar-responsive-overflow";
/** Window widths to sweep. The session pane is what the row answers to (and what its container
 *  queries measure), so these are a proxy for it: each one is reported with the pane width it
 *  produced, which is the same range a split reaches on a window that stays at its 900px minimum. */
const WIDTHS = (process.env.LIVE_WIDTHS ?? "1280,1040,900,780,700,620,560,500,440,400,360").split(",").map(Number);
/**
 * The narrowest pane this row is claimed to work at.
 *
 * Below it the row is over-subscribed by its FIXED controls alone — the "+", the mode chip, the model
 * chip and the send button come to ~220px before anything else is on it — so nothing the strip above
 * the card does can rescue it. That is a different repair (the mode chip needs the same fold into the
 * model menu the permission chip already has), and pretending otherwise here would hide it. Those
 * widths are still swept and printed, just not asserted on.
 */
const MIN_PANE = 320;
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
    await sleep(150);
  }
}

function cdp(wsUrl) {
  const ws = new WebSocket(wsUrl);
  let id = 0;
  const pending = new Map();
  const events = [];
  const ready = new Promise((res) => ws.addEventListener("open", res));
  ws.addEventListener("message", (m) => {
    const msg = JSON.parse(m.data);
    if (msg.id !== undefined) pending.get(msg.id)?.(msg);
    else if (msg.method === "Runtime.consoleAPICalled" && msg.params.type === "error") {
      events.push(msg.params.args.map((a) => a.value ?? a.description ?? "").join(" "));
    }
  });
  return {
    ready, events,
    send: (method, params) => new Promise((res, rej) => {
      const i = ++id;
      pending.set(i, (msg) => (msg.error ? rej(new Error(msg.error.message)) : res(msg.result)));
      ws.send(JSON.stringify({ id: i, method, params }));
    }),
    close: () => ws.close(),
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
    const proto = el instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
    const set = Object.getOwnPropertyDescriptor(proto, "value").set;
    set.call(el, value); el.dispatchEvent(new Event("input", { bubbles: true }));
  },
  box: (n) => { const b = n.getBoundingClientRect(); return { l: Math.round(b.left), r: Math.round(b.right), w: Math.round(b.width) }; },
  // Everything the row's fitness depends on, in one read: what each control got, what it wanted,
  // and whether it ends inside the box that is allowed to draw it.
  row() {
    const bar = document.querySelector(".composer-bar");
    const opts = document.querySelector(".composer-opts");
    const strip = document.querySelector(".composer-understrip");
    const over = document.querySelector(".composer-overstrip");
    const acts = document.querySelector(".composer-actions");
    if (!bar || !opts) return null;
    const optsBox = __live.box(opts);
    const stripBox = strip ? __live.box(strip) : optsBox;
    const overBox = over ? __live.box(over) : optsBox;
    /* The argument is the group whose overflow would do the amputating: the control row for the
       chips on it, the OVER-strip for the "what changed" pill, which has a tab of its own above the
       card. */
    const chip = (within) => (n) => {
      const label = n.querySelector(".chip-label");
      return {
        cls: n.className.replace("ghost-chip", "").trim() || n.className,
        ...__live.box(n),
        // A label whose text is wider than its box is ellipsized; one whose right edge is past the
        // group's is amputated by overflow:hidden, which looks nothing like truncation.
        cut: Math.round(__live.box(n).r) > within.r + 1,
        ellipsis: !!label && label.scrollWidth > label.clientWidth + 1,
        text: (n.textContent || "").trim().slice(0, 40),
      };
    };
    const pill = document.querySelector(".composer-overstrip .what-changed");
    return {
      pane: __live.box(document.querySelector(".session-pane")).w,
      bar: __live.box(bar).w,
      opts: { ...optsBox, need: Math.round(opts.scrollWidth), have: Math.round(opts.clientWidth) },
      strip: strip ? { ...stripBox, h: Math.round(strip.getBoundingClientRect().height) } : null,
      over: over ? { ...overBox, h: Math.round(over.getBoundingClientRect().height) } : null,
      acts: acts ? __live.box(acts) : null,
      // The control row's chips, plus the pill itself from the strip above it: a pill squeezed below
      // its content spills its words out through the strip's clip, which reads identically to the
      // button being sliced and is invisible if only the outer box is measured.
      items: [...[...opts.children].map(chip(optsBox)), ...(pill ? [chip(overBox)(pill)] : [])],
      // The two controls that must survive every width: you can always send, and you can always
      // see which model you are sending to.
      send: !!document.querySelector(".composer-send") && __live.box(document.querySelector(".composer-send")).r <= __live.box(bar).r + 1,
      model: document.querySelector(".model-chip") ? __live.box(document.querySelector(".model-chip")) : null,
      // The permission mode is the one chip that says how much the session may do unasked, so it is
      // shown at every width, inside the pane, its word whole (long or short) — never folded. It sits
      // on the settings row under the card, or on the card's own row in the classic layout.
      perm: (() => { const p = document.querySelector('.composer-settings [aria-label="Permission mode"], .composer-opts [aria-label="Permission mode"]'); if (!p) return null;
        const pane = document.querySelector(".session-pane").getBoundingClientRect();
        const words = [...p.querySelectorAll(".perm-long, .perm-short, .chip-label")].filter((n) => n.getClientRects().length > 0 && !n.querySelector(".perm-long"));
        return { ...__live.box(p), inPane: __live.box(p).l >= Math.round(pane.left) && __live.box(p).r <= Math.round(pane.right), shown: words.map((n) => n.textContent).join(""), whole: words.every((n) => n.scrollWidth <= n.clientWidth + 1 || n.clientWidth === 0) }; })(),
      pill: pill ? { ...__live.box(pill), text: pill.textContent.trim(), label: pill.querySelector(".composer-status-label")?.textContent.trim() ?? null, first: over?.firstElementChild === pill } : null,
      pillTitle: pill?.title ?? null,
      overText: over ? over.textContent.trim() : null,
      // The context meter pins to the strip's far end; measured so anything growing into it is a
      // failing assertion rather than something a screenshot has to be squinted at.
      usage: document.querySelector(".session-usage") ? __live.box(document.querySelector(".session-usage")) : null,
    };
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

/** A repo the pill has something to say about: long branch, real diff counts, changed files. */
function seedRepo(dir) {
  const git = (...args) => execFileSync("git", args, { cwd: dir, stdio: "pipe" });
  fs.mkdirSync(dir, { recursive: true });
  git("init", "-q", "-b", BRANCH);
  git("config", "user.email", "live@example.com");
  git("config", "user.name", "Live");
  fs.writeFileSync(path.join(dir, "a.txt"), Array.from({ length: 40 }, (_, i) => `line ${i}`).join("\n") + "\n");
  fs.writeFileSync(path.join(dir, "b.txt"), "kept\n");
  git("add", "-A");
  git("commit", "-q", "-m", "seed");
  fs.writeFileSync(path.join(dir, "a.txt"), Array.from({ length: 60 }, (_, i) => `changed ${i}`).join("\n") + "\n");
  fs.writeFileSync(path.join(dir, "c.txt"), "new\n");
}

async function main() {
  for (const p of [CDP_PORT, SERVER_PORT]) {
    if (!(await portFree(p))) throw new Error(`port ${p} is in use — refusing to run`);
  }

  const wrapper = path.join(scratch, "wrapper.mjs");
  fs.writeFileSync(wrapper, [
    'import { app } from "electron";',
    'app.setPath("userData", process.env.LIVE_USER_DATA);',
    "await import(process.env.LIVE_MAIN);",
  ].join("\n"));
  electron = spawnLiveElectron([wrapper, "--disable-backgrounding-occluded-windows", "--disable-renderer-backgrounding", "--disable-background-timer-throttling"], {
    env: {
      ...process.env,
      REALM_HOME: path.join(scratch, "home"),
      REALM_PORT: String(SERVER_PORT),
      REALM_DEVTOOLS_PORT: String(CDP_PORT),
      REALM_SERVER_ENTRY: path.join(repoRoot, "apps/server/dist/main.js"),
      REALM_ENABLE_FAKE_AGENT: "1",
      LIVE_USER_DATA: path.join(scratch, "userData"),
      LIVE_MAIN: path.join(repoRoot, "apps/desktop/out/main/index.js"),
    },
    stdio: ["ignore", "pipe", "pipe"],
  });
  electron.stderr.on("data", () => {}); electron.stdout.on("data", () => {});

  const targets = () => fetch(`http://127.0.0.1:${CDP_PORT}/json/list`).then((r) => r.json()).catch(() => []);
  const rendererTarget = await until(async () => (await targets()).find((t) => t.type === "page" && t.url.startsWith("file://")), 30000, "renderer target");
  const c = cdp(rendererTarget.webSocketDebuggerUrl);
  await c.ready;
  await c.send("Runtime.enable");
  await c.send("Emulation.setFocusEmulationEnabled", { enabled: true });
  await c.send("Page.enable");
  // Read as a key window: an occluded, unkeyed one greys its chrome and reads as broken.
  await evalIn(c, `(() => { const root = document.documentElement;
    const clear = () => { root.removeAttribute("data-window-inactive"); root.removeAttribute("data-quiet"); };
    clear(); new MutationObserver(clear).observe(root, { attributes: true, attributeFilter: ["data-window-inactive", "data-quiet"] }); return true; })()`);

  await setupLiveSpace({ eval: (e) => evalIn(c, e) }, "Live");
  api = rpc(SERVER_PORT, await daemonToken(path.join(scratch, "home")));
  await api.ready;
  await openFakeSession({ eval: (e) => evalIn(c, e) }, api.call);

  const sessions = await until(async () => {
    const all = await api.call("sessions.listAllFull", {});
    return all.length ? all : null;
  }, 15000, "a session to drive");
  const session = sessions[0];
  // `fake` keeps the send from needing a login; the send itself is only here to make the store
  // re-read git for this session's cwd, which is event-driven.
  await api.call("sessions.setAgent", { id: session.id, agentKind: "fake" });
  seedRepo(session.cwd);
  // The pill can only be as good as what the server reads; separating the two makes a failure here
  // say which half broke. Polled because opening the session already asked once, before the repo
  // existed, and GitInfoService holds that `null` for its 3s TTL.
  const serverGit = await until(async () => {
    const g = await api.call("workspace.gitInfo", { cwd: session.cwd });
    return g?.branch === BRANCH ? g : null;
  }, 20000, "the server to see the scratch repo");
  check("the server reads the scratch repo the session sits in",
    serverGit.branch === BRANCH && serverGit.dirty > 0, { cwd: session.cwd, serverGit });
  // A finished turn is what makes the store re-read git for this cwd (the refresh is event-driven).
  await api.call("sessions.send", { id: session.id, text: "hello", attachments: [], mentions: [] });

  const pillReady = await until(async () => {
    const r = await evalIn(c, `__live.row()`);
    return r?.pill ? r : null;
  }, 25000, "the what-changed pill");
  // a.txt edited and c.txt new: two documents, one of them not new, so "Changed".
  check("the pill says what the checkout changed, in plain words", pillReady.pill.label === "Changed 2 documents",
    { label: pillReady.pill.label, text: pillReady.pill.text, title: pillReady.pillTitle });

  const sweep = [];
  for (const width of WIDTHS) {
    await c.send("Emulation.setDeviceMetricsOverride", { width, height: 860, deviceScaleFactor: 2, mobile: false });
    // Two frames: the ResizeObserver that decides the collapse runs after layout, and the row it
    // then re-renders has to be laid out again before it can be measured.
    await sleep(400);
    const row = await evalIn(c, `__live.row()`);
    sweep.push({ width, ...row });
    const cutItems = row.items.filter((i) => i.cut).map((i) => i.cls);
    console.log(`WIDTH ${String(width).padStart(4)} pane=${String(row.pane).padStart(4)} opts need=${String(row.opts.need).padStart(4)} have=${String(row.opts.have).padStart(4)} perm=${row.perm ? JSON.stringify(row.perm.shown) : "-"} cut=[${cutItems.join(" ")}] pill=${row.pill ? row.pill.w : "-"} model=${row.model ? row.model.w : "-"}`);
  }
  fs.writeFileSync(path.join(os.tmpdir(), "realm-composer-bar.json"), JSON.stringify(sweep, null, 2));

  // ── What the row must be true of at every width it is claimed at ─────────
  const room = sweep.filter((s) => s.pane >= MIN_PANE);
  for (const s of sweep.filter((s) => s.pane < MIN_PANE)) {
    console.log(`INFO pane=${s.pane} is below the claimed floor (${MIN_PANE}px) — fixed controls alone do not fit`);
  }
  const amputated = room.filter((s) => s.items.some((i) => i.cut));
  check("no control is ever sliced by the group's overflow — a chip either fits or is not on the row",
    amputated.length === 0, amputated.map((s) => ({ width: s.width, cut: s.items.filter((i) => i.cut).map((i) => i.cls) })));

  const modeless = room.filter((s) => !s.perm || !s.perm.inPane || !s.perm.shown);
  check("the permission chip is shown, inside the pane, with its word at every width", modeless.length === 0,
    modeless.map((s) => ({ width: s.width, perm: s.perm })));

  const pillless = room.filter((s) => !s.pill);
  check("the pill is present at every width it is offered at", pillless.length === 0, pillless.map((s) => s.width));

  // It rides a strip of its own above the card, as its first child. Not the control row, which holds
  // only what changes the next send, and not the row of workspace chips below, where a count that
  // moves on every file the agent writes sat among labels that never move.
  const offStrip = room.filter((s) => s.pill && !s.pill.first);
  check("the pill leads the over-strip, above the card", offStrip.length === 0, offStrip.map((s) => s.width));

  // Centred, at every width — the one thing about this strip a stylesheet cannot be asked about,
  // since `justify-content` centres the flex line and what has to be centred is the drawn pill.
  // 2px of slack for the odd-pixel case, and no more: 3 would pass a pill that is visibly off.
  const offCentre = room.filter((s) => s.pill && s.over && Math.abs((s.pill.l + s.pill.r) - (s.over.l + s.over.r)) > 4);
  check("the pill sits on the strip's centre line at every width", offCentre.length === 0,
    offCentre.map((s) => ({ width: s.width, pill: [s.pill.l, s.pill.r], strip: [s.over.l, s.over.r] })));

  // The strip is a tab attached to the card, so it takes the card's own inset. A strip that reaches
  // wider than the prompter is a band across the pane, which is a different object entirely.
  const wide = room.filter((s) => s.over && s.over.w > s.bar);
  check("the over-strip stays narrower than the card it is attached to", wide.length === 0,
    wide.map((s) => ({ width: s.width, over: s.over.w, bar: s.bar })));

  // A few words, short enough to fit every supported pane whole: an ellipsis here would be the pill
  // losing the one thing it says.
  const squeezed = room.filter((s) => s.items.some((i) => i.cls.includes("what-changed") && (i.ellipsis || i.cut)));
  check("the pill's words are whole at every width", squeezed.length === 0, squeezed.map((s) => s.pane));

  // The branch and the line counts moved inside the review; the strip names neither at any width.
  const branchy = room.filter((s) => s.overText && (s.overText.includes("prompter-composer") || /[+−]\d/.test(s.overText)));
  check("the strip carries no branch and no line counts", branchy.length === 0, branchy.map((s) => ({ width: s.width, text: s.overText })));
  check("the kinds are one hover away", pillReady.pillTitle === "Review what changed: 2 documents", pillReady.pillTitle);

  const sendLost = room.filter((s) => !s.send);
  check("the send button is inside the card at every width", sendLost.length === 0, sendLost.map((s) => s.width));

  const modelLost = room.filter((s) => !s.model || s.model.w < 40);
  check("the model chip keeps a usable width at every pane size", modelLost.length === 0, modelLost.map((s) => ({ width: s.width, model: s.model })));

  // Narrow but supported: the width the row used to be cut in half at.
  await c.send("Emulation.setDeviceMetricsOverride", { width: 700, height: 860, deviceScaleFactor: 2, mobile: false });
  await sleep(400);
  const shot = await c.send("Page.captureScreenshot", { format: "png" });
  const out = path.join(process.env.LIVE_OUT ?? os.tmpdir(), "realm-composer-bar.png");
  fs.writeFileSync(out, Buffer.from(shot.data, "base64"));
  console.log(`SCREENSHOT ${out}`);
  console.log(`SWEEP ${path.join(os.tmpdir(), "realm-composer-bar.json")}`);

  // ── A message typed the way a person types one ──────────────────────────
  // A teammate picked from the @ list, then words with inline code, sent with Return. What reaches
  // the session is printed whole, so a run of this branch and one of main can be compared byte for
  // byte: the prompter may be rebuilt under the words, never change them.
  await api.call("teammates.create", { spaceId: session.spaceId, agentKind: "fake", name: "Ground", handle: "ground", brief: "" });
  await evalIn(c, `document.querySelector(".session-pane .composer-input").focus()`);
  await c.send("Input.insertText", { text: "@gro" });
  const picked = await until(() => evalIn(c, `(() => {
    const row = [...document.querySelectorAll("#mention-list [role=option]")].find((r) => r.textContent.includes("ground"));
    if (!row) return false;
    row.click();
    return true; })()`), 15000, "the teammate in the @ list");
  check("the teammate is in the @ list", picked);
  await c.send("Input.insertText", { text: "ship `x` now" });
  const before = await evalIn(c, `document.querySelector(".session-pane .composer-input").value`);
  await c.send("Input.dispatchKeyEvent", { type: "rawKeyDown", key: "Enter", code: "Enter", windowsVirtualKeyCode: 13 });
  await c.send("Input.dispatchKeyEvent", { type: "keyUp", key: "Enter", code: "Enter", windowsVirtualKeyCode: 13 });
  const userMessages = async () => (await api.call("sessions.events", { id: session.id, afterSeq: 0, limit: 500 }))
    .map((e) => e.event).filter((e) => e.type === "user_message").map((e) => e.payload.text);
  const sent = await until(async () => (await userMessages()).find((t) => t.includes("ship `x` now")) ?? null, 20000, "the typed message");
  fs.writeFileSync(path.join(process.env.LIVE_OUT ?? os.tmpdir(), "realm-composer-bar-sent.txt"), sent);
  console.log(`TYPED ${JSON.stringify(before)}`);
  console.log(`SENT ${JSON.stringify(sent)}`);
  check("the typed message is sent with the teammate named and the inline code as typed",
    /^@\S*ground\S* ship `x` now$/.test(sent.trim()), sent);
  check("the box is empty once it has sent", await evalIn(c, `document.querySelector(".session-pane .composer-input").value === ""`));

  const errs = c.events.filter((e) => !e.includes("Autofill"));
  check("no renderer console errors", errs.length === 0, errs.slice(0, 5));
  c.close();
}

main()
  .catch((e) => { console.error("ERROR", e.message); process.exitCode = 1; })
  .finally(async () => {
    // realm-server outlives Electron: ask it to stop, then make sure of it.
    try { await api?.call("daemon.stop", {}); } catch { /* already going */ }
    api?.close();
    electron?.kill("SIGTERM");
    await sleep(1200);
    electron?.kill("SIGKILL");
    await stopDaemons(path.join(scratch, "home"));
    fs.rmSync(scratch, { recursive: true, force: true });
    process.exit(process.exitCode ?? 0);
  });
