/**
 * Live check for the rich prompter behind Settings ▸ General ▸ Format as you type
 * (run with: pnpm build && node apps/desktop/scripts/prompter-rich-live.mjs)
 *
 * Boots the BUILT app on a scratch home with the scripted agent, turns the setting on and types into
 * the session's prompter with real key events through CDP:
 *
 *   1. Each rule as typed (inline code, bold, italic, a quote, a fence) and the ⌘Z after each, which
 *      gives the typed characters back. The draft's markdown is read from the store every time.
 *   2. A pasted quote holding a list arrives formatted, and ⌘Z takes the paste back whole.
 *   3. A fence then Enter opens the block, Enter in it makes lines and sends nothing, ⌘↵ sends.
 *   4. The three keys (⌘E, ⌥⌘C, ⇧⌘B) on a selection. ⌘E is find's "Use Selection" elsewhere: with
 *      text selected in the transcript it opens find, and in the box it makes code and opens nothing.
 *   5. The @ list and the / list open from the rich box; a teammate picked from @ is sent as its token.
 *   6. An input method composing: Japanese through Input.imeSetComposition, committed once.
 *   7. The app's caret over the rich box: an empty box, an empty line, inline code and a code block.
 *   8. A plain one-line draft is the textarea's, pixel for pixel, at three widths in each layout.
 *   9. The same draft in the old box, the new box and as the sent message, in One (light) and
 *      Atomize (dark): prompter-rich-<theme>-{old,new,sent}.png.
 *  10. Chips: a teammate picked from @ and ⌘Z after it, a command from /, a typed and a pasted URL and
 *      ⌘Z after each, ← over a chip in one press, ⇧← taking it whole, ⌘C giving its markdown, ⌫
 *      taking it whole and ⌘Z bringing it back, the hovered chip's ×, and the agent sent the markdown.
 *      A draft with a teammate, the Lead, a skill, a file, an element, a GitHub link and a plain link
 *      in both boxes and sent (a command is pictured on its own: sending one runs it), in both themes (prompter-chips-<theme>-{old,new,sent}.png),
 *      and one selected mention at 3x (prompter-chips-<theme>-selected.png).
 *
 * What the agent was sent is the session's user_message, printed whole. Ports: LIVE_SERVER_PORT
 * (8931), LIVE_CDP_PORT (9371). Pictures go to LIVE_OUT_DIR. Kills only what it started.
 */
import { connect } from "node:net";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { daemonToken, stopDaemons, tokenProtocols } from "./lib/daemon-token.mjs";
import { spawnLiveElectron } from "./lib/live-app.mjs";
import { openFakeSession, setupLiveSpace } from "./lib/onboarding.mjs";

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../..");
const CDP_PORT = Number(process.env.LIVE_CDP_PORT ?? 9371), SERVER_PORT = Number(process.env.LIVE_SERVER_PORT ?? 8931);
const OUT_DIR = process.env.LIVE_OUT_DIR ?? os.tmpdir();
fs.mkdirSync(OUT_DIR, { recursive: true });
const scratch = fs.mkdtempSync(path.join(os.tmpdir(), "realm-prompter-rich-live-"));
const home = path.join(scratch, "home");
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let electron = null;
let api = null;

const ATOMIZE = {
  id: "atomize-color-theme", label: "Atomize", mode: "dark",
  seed: { bg: "#282c34", ink: "#abb2bf", accent: "#6494ed", green: "#43d08a", orange: "#e0c285", red: "#ff6347",
    syntax: { comment: "#5c6370", keyword: "#c678dd", string: "#98c379", number: "#d19a66", title: "#61afef", type: "#e5c07b", attr: "#e06c75" } },
  source: { file: "Atomize-color-theme.json", derived: [] },
};
/** ⌘ on the Mac, Ctrl elsewhere, as CDP's modifier bits. */
const MOD = process.platform === "darwin" ? 4 : 2;
const ALT = 1, SHIFT = 8;

const check = (name, cond, detail) => {
  if (!cond) process.exitCode = 1;
  console.log(`${cond ? "PASS" : "FAIL"} ${name}${detail !== undefined ? " " + JSON.stringify(detail) : ""}`);
};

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
    await sleep(120);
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
    else if (msg.method === "Runtime.consoleAPICalled" && msg.params.type === "error") events.push(msg.params.args.map((a) => a.value ?? a.description).join(" "));
    else if (msg.method === "Runtime.exceptionThrown") events.push(msg.params.exceptionDetails?.exception?.description ?? "exception");
  });
  return {
    ready, events,
    send: (method, params) => new Promise((res, rej) => {
      const i = ++id;
      pending.set(i, (msg) => (msg.error ? rej(new Error(`${method}: ${msg.error.message}`)) : res(msg.result)));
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
    if (msg.id !== undefined) pending.get(String(msg.id))?.(msg);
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
window.__rich = window.__rich ?? {
  store() { const el = document.querySelector('.app'); const k = Object.keys(el).find((x) => x.startsWith('__reactFiber$'));
    for (let f = el[k]; f; f = f.return) { const v = f.memoizedProps?.value; if (v && typeof v.getState === 'function') return v; } return null; },
  box: () => document.querySelector('.session-pane .composer-input'),
  rect(el) { const r = el.getBoundingClientRect(); return { x: r.x, y: r.y, w: r.width, h: r.height }; },
  /** Where the selection's caret is on screen: the collapsed range, or the block it sits in when empty. */
  selRect() {
    const sel = getSelection(); if (!sel.rangeCount) return null;
    const range = sel.getRangeAt(0).cloneRange(); range.collapse(true);
    const r = range.getClientRects()[0] ?? range.getBoundingClientRect();
    if (r && (r.height > 0)) return { x: r.left, y: r.top, h: r.height };
    const el = (range.startContainer.nodeType === 1 ? range.startContainer : range.startContainer.parentElement);
    const b = el.getBoundingClientRect(); const cs = getComputedStyle(el);
    return { x: b.left + parseFloat(cs.paddingLeft || "0"), y: b.top + parseFloat(cs.paddingTop || "0"), h: parseFloat(cs.lineHeight) || b.height };
  },
  caret() { const c = document.querySelector('.caret-layer .caret'); if (!c) return null; const r = c.getBoundingClientRect();
    return r.width || r.height ? { x: r.left, y: r.top, w: r.width, h: r.height, shown: getComputedStyle(c).visibility !== 'hidden' && getComputedStyle(c.closest('.caret-layer')).display !== 'none' } : null; },
};
void 0`;

async function main() {
  for (const p of [CDP_PORT, SERVER_PORT]) if (!(await portFree(p))) throw new Error(`port ${p} is in use — refusing to run`);
  fs.mkdirSync(path.join(home, "themes"), { recursive: true });
  fs.writeFileSync(path.join(home, "themes", "atomize-color-theme.json"), JSON.stringify(ATOMIZE, null, 2));
  fs.mkdirSync(path.join(home, "skills", "release-check"), { recursive: true });
  fs.writeFileSync(path.join(home, "skills", "release-check", "SKILL.md"), "---\nname: release-check\ndescription: A made-up skill for the live check.\n---\n\n# release-check\n");

  const wrapper = path.join(scratch, "wrapper.mjs");
  fs.writeFileSync(wrapper, ['import { app } from "electron";', 'app.setPath("userData", process.env.LIVE_USER_DATA);', "await import(process.env.LIVE_MAIN);"].join("\n"));
  electron = spawnLiveElectron([wrapper, "--disable-backgrounding-occluded-windows", "--disable-renderer-backgrounding", "--disable-background-timer-throttling"], {
    env: {
      ...process.env,
      REALM_HOME: home, REALM_PORT: String(SERVER_PORT), REALM_DEVTOOLS_PORT: String(CDP_PORT),
      REALM_SERVER_ENTRY: path.join(repoRoot, "apps/server/dist/main.js"), REALM_ENABLE_FAKE_AGENT: "1",
      // The chips part shows its session as Claude's, and a signed-out Claude's card would take the prompter's place.
      REALM_FAKE_STANDS_IN: "claude,codex",
      LIVE_USER_DATA: path.join(scratch, "userData"), LIVE_MAIN: path.join(repoRoot, "apps/desktop/out/main/index.js"),
    },
    stdio: ["ignore", "pipe", "pipe"],
  });
  electron.stderr.on("data", () => {}); electron.stdout.on("data", () => {});

  const targets = () => fetch(`http://127.0.0.1:${CDP_PORT}/json/list`).then((r) => r.json()).catch(() => []);
  const target = await until(async () => (await targets()).find((t) => t.type === "page" && t.url.startsWith("file://")), 30000, "renderer target");
  const c = cdp(target.webSocketDebuggerUrl);
  await c.ready;
  await c.send("Runtime.enable");
  await c.send("Page.enable");
  await c.send("Emulation.setFocusEmulationEnabled", { enabled: true });
  const ev = async (expr) => {
    const r = await c.send("Runtime.evaluate", { expression: HELPERS + ";\n" + expr, awaitPromise: true, returnByValue: true });
    if (r.exceptionDetails) throw new Error(`page exception: ${r.exceptionDetails.exception?.description ?? r.exceptionDetails.text}`);
    return r.result.value;
  };
  await ev(`(() => { const root = document.documentElement;
    const clear = () => { root.removeAttribute("data-window-inactive"); root.removeAttribute("data-quiet"); };
    clear(); new MutationObserver(clear).observe(root, { attributes: true, attributeFilter: ["data-window-inactive", "data-quiet"] }); return true; })()`);

  await setupLiveSpace({ eval: ev }, "Live");
  api = rpc(SERVER_PORT, await daemonToken(home));
  await api.ready;
  await openFakeSession({ eval: ev }, api.call);
  const session = (await api.call("sessions.listAllFull", {}))[0];
  const sid = JSON.stringify(session.id);
  await api.call("teammates.create", { spaceId: session.spaceId, agentKind: "fake", name: "Ground", handle: "ground", brief: "" });
  const lead = await api.call("teammates.create", { spaceId: session.spaceId, agentKind: "fake", name: "Harbor", handle: "harbor", brief: "" });
  await api.call("teammates.setLead", { spaceId: session.spaceId, id: lead.id });
  fs.writeFileSync(path.join(session.cwd, "release-notes.md"), "# Release notes\n");
  const skillList = (await api.call("skills.list", { spaceId: session.spaceId })).skills;
  console.log(`SKILLS ${JSON.stringify(skillList.map((x) => [x.id, x.enabled]))}`);
  const madeSkill = skillList.find((x) => x.id.endsWith("release-check"));
  if (madeSkill) await api.call("skills.setEnabled", { spaceId: session.spaceId, id: madeSkill.id, enabled: true });
  for (const [key, value] of Object.entries({ "ui.themeName.light": "one", "ui.themeName.dark": "atomize-color-theme", "ui.theme": "light" })) {
    await api.call("settings.set", { key, value });
  }
  await c.send("Emulation.setDeviceMetricsOverride", { width: 1280, height: 860, deviceScaleFactor: 2, mobile: false });

  const md = () => ev(`__rich.store().getState().drafts[${sid}] ?? ""`);
  const setRich = async (on) => {
    await api.call("settings.set", { key: "ui.formatAsYouType", value: on });
    await until(() => ev(`!!__rich.box() && __rich.box().isContentEditable === ${on}`), 5000, `the ${on ? "rich" : "plain"} box`);
  };
  const focus = () => ev(`(__rich.box().focus(), true)`);
  const key = async (k, { code, modifiers = 0, text, vk } = {}) => {
    const base = { key: k, code: code ?? k, modifiers, windowsVirtualKeyCode: vk ?? (k.length === 1 ? k.toUpperCase().charCodeAt(0) : 0) };
    await c.send("Input.dispatchKeyEvent", { type: text ? "keyDown" : "rawKeyDown", ...base, ...(text ? { text, unmodifiedText: text } : {}) });
    await c.send("Input.dispatchKeyEvent", { type: "keyUp", ...base });
  };
  const CODES = { " ": "Space", "`": "Backquote", "*": "Digit8", ">": "Period", "@": "Digit2", "/": "Slash", ".": "Period", "-": "Minus" };
  /* A character's own code is a different key's virtual key code for these (46 is Delete, 45 Insert). */
  const VKS = { ".": 190, "-": 189, "/": 191 };
  const type = async (s) => {
    for (const ch of s) await key(ch, { code: CODES[ch] ?? (/[a-z]/i.test(ch) ? `Key${ch.toUpperCase()}` : /\d/.test(ch) ? `Digit${ch}` : ch), text: ch, vk: VKS[ch] });
    await sleep(60);
  };
  const enter = (modifiers = 0) => key("Enter", { code: "Enter", modifiers, vk: 13, text: modifiers ? undefined : "\r" });
  const undo = () => key("z", { code: "KeyZ", modifiers: MOD, vk: 90 });
  const clear = async () => {
    await focus();
    await key("a", { code: "KeyA", modifiers: MOD, vk: 65 });
    await key("Backspace", { code: "Backspace", vk: 8 });
    await until(async () => (await md()) === "", 3000, "an empty draft");
  };
  const has = (sel) => ev(`!!__rich.box().querySelector(${JSON.stringify(sel)})`);
  const shown = () => ev(`__rich.box().textContent`);
  const userMessages = async () => (await api.call("sessions.events", { id: session.id, afterSeq: 0, limit: 500 }))
    .map((e) => e.event).filter((e) => e.type === "user_message").map((e) => e.payload.text);

  /* ── 1. The rules, and ⌘Z after each ─────────────────────────────────────────────────────── */
  check("the prompter is the textarea until the setting is turned on", await ev(`__rich.box() instanceof HTMLTextAreaElement`));
  await setRich(true);
  const rules = [
    { name: "inline code", typed: "run `x`", sel: ".cr-inline-code", back: "run `x`" },
    { name: "bold", typed: "**hi**", sel: "strong", back: "**hi**" },
    { name: "italic", typed: "*hi*", sel: "em", back: "*hi*" },
    { name: "a quote", typed: "> ", sel: ".cr-quote", back: "> " },
    { name: "a fence", typed: "```ts ", sel: ".cr-code", back: "```ts ", written: false },
  ];
  for (const r of rules) {
    await clear();
    await type(r.typed);
    const made = { md: await md(), on: await has(r.sel) };
    await undo();
    await sleep(80);
    const back = { md: await md(), on: await has(r.sel), shown: await shown() };
    check(`${r.name}: typed, it formats and the markdown is as typed; ⌘Z gives the characters back`,
      made.on && (r.written === false || made.md === r.typed) && !back.on && back.md === r.back && back.shown.includes(r.back.trim()), { made, back });
  }

  /* ── 2. A pasted quote with a list ───────────────────────────────────────────────────────── */
  await clear();
  const pasted = "> **Ship it** when:\n> - tests pass\n> - review is done";
  await ev(`(() => { const dt = new DataTransfer(); dt.setData('text/plain', ${JSON.stringify(pasted)});
    __rich.box().dispatchEvent(new ClipboardEvent('paste', { clipboardData: dt, bubbles: true, cancelable: true })); return true; })()`);
  await sleep(100);
  const afterPaste = { md: await md(), quote: await has(".cr-quote"), bold: await has(".cr-quote strong") };
  await undo();
  await sleep(80);
  check("a pasted quote with a list arrives formatted, as the markdown pasted, and ⌘Z takes it back whole",
    afterPaste.md === pasted && afterPaste.quote && afterPaste.bold && (await md()) === "", afterPaste);

  /* ── 3. Enter in a code block ────────────────────────────────────────────────────────────── */
  await clear();
  const sentBefore = (await userMessages()).length;
  await type("```ts");
  await enter();
  await type("const a = 1;");
  await enter();
  await type("const b = 2;");
  await sleep(150);
  const inBlock = { md: await md(), block: await has(".cr-code"), sent: (await userMessages()).length - sentBefore };
  check("a fence then Enter opens the block, and Enter in it makes a line and sends nothing",
    inBlock.block && inBlock.sent === 0 && inBlock.md.startsWith("```ts\nconst a = 1;\nconst b = 2;"), inBlock);
  await enter(MOD);
  const fenceSent = await until(async () => (await userMessages()).slice(sentBefore)[0] ?? null, 15000, "the fence sent");
  console.log(`SENT ${JSON.stringify(fenceSent)}`);
  check("⌘↵ sends from inside the block, the fence as typed", fenceSent.startsWith("```ts\nconst a = 1;\nconst b = 2;"), fenceSent);

  /* ── 4. The three keys, and ⌘E against find ──────────────────────────────────────────────── */
  const selectText = (needle) => ev(`(() => { const box = __rich.box(); const walk = document.createTreeWalker(box, NodeFilter.SHOW_TEXT);
    for (let n = walk.nextNode(); n; n = walk.nextNode()) { const i = n.data.indexOf(${JSON.stringify(needle)}); if (i >= 0) {
      const r = document.createRange(); r.setStart(n, i); r.setEnd(n, i + ${needle.length}); const s = getSelection(); s.removeAllRanges(); s.addRange(r); return true; } } return false; })()`);
  await clear();
  await type("make this code");
  await selectText("this");
  await sleep(80);
  await key("e", { code: "KeyE", modifiers: MOD, vk: 69 });
  await sleep(150);
  const cmdE = { md: await md(), find: await ev(`!!document.querySelector('.find-bar')`) };
  check("⌘E in the rich box makes inline code and leaves find shut", cmdE.md === "make `this` code" && !cmdE.find, cmdE);
  await clear();
  await type("const a = 1;");
  await key("c", { code: "KeyC", modifiers: MOD | ALT, vk: 67 });
  await sleep(120);
  check("⌥⌘C makes a code block of the line", (await md()) === "```\nconst a = 1;\n```" && await has(".cr-code"), await md());
  await clear();
  await type("said so");
  await key("b", { code: "KeyB", modifiers: MOD | SHIFT, vk: 66 });
  await sleep(120);
  check("⇧⌘B makes a quote of the line", (await md()) === "> said so" && await has(".cr-quote"), await md());
  // Elsewhere ⌘E is still find's: text selected in the transcript, the keyboard out of the box.
  await clear();
  await ev(`(() => { document.activeElement?.blur?.(); const msg = [...document.querySelectorAll('.msg-user')].pop(); const r = document.createRange();
    r.selectNodeContents(msg.querySelector('code') ?? msg); const s = getSelection(); s.removeAllRanges(); s.addRange(r); return true; })()`);
  await key("e", { code: "KeyE", modifiers: MOD, vk: 69 });
  const findOpened = await until(() => ev(`!!document.querySelector('.find-bar')`), 3000, "find").catch(() => false);
  check("⌘E with the transcript's text selected still opens find (Use Selection for Find)", findOpened);
  await key("Escape", { code: "Escape", vk: 27 });

  /* ── 5. The @ and / lists ────────────────────────────────────────────────────────────────── */
  await clear();
  await type("/");
  const slash = await until(() => ev(`document.querySelectorAll('#slash-list [role=option]').length`), 5000, "the / list").catch(() => 0);
  check("/ opens the command list from the rich box, under it", slash > 0, { rows: slash });
  await key("Escape", { code: "Escape", vk: 27 });
  await clear();
  await type("ask @gro");
  const picked = await until(() => ev(`(() => { const row = [...document.querySelectorAll('#mention-list [role=option]')].find((r) => r.textContent.includes('ground'));
    if (!row) return false; row.click(); return true; })()`), 10000, "the teammate in the @ list").catch(() => false);
  check("@ opens the list from the rich box and picks the teammate into the draft", picked && /@\S*ground/i.test(await md()), await md());

  /* ── 6. An input method ──────────────────────────────────────────────────────────────────── */
  await clear();
  await type("ok ");
  await c.send("Input.imeSetComposition", { text: "かな", selectionStart: 2, selectionEnd: 2 });
  await sleep(120);
  await c.send("Input.insertText", { text: "かな" });
  await sleep(200);
  check("an input method's text lands once, as composed", (await md()) === "ok かな", await md());

  /* ── 7. The app's caret over the rich box ────────────────────────────────────────────────── */
  // A solid pill is a shape only the app draws, so what is measured is Realm's caret, never the engine's.
  await ev(`(async () => { await __rich.store().getState().setCaret({ shape: "pill", animation: "solid", glide: false, colour: "accent" }); return true; })()`);
  const caretAt = async (tag) => {
    await sleep(250);
    const r = await ev(`({ sel: __rich.selRect(), caret: __rich.caret() })`);
    const ok = !!r.sel && !!r.caret && r.caret.shown && Math.abs(r.caret.x - r.sel.x) <= 3 && r.caret.y < r.sel.y + r.sel.h && r.caret.y + r.caret.h > r.sel.y;
    check(`the app's caret stands where the selection is: ${tag}`, ok, r);
  };
  await clear();
  await caretAt("an empty box");
  await type("one");
  await key("Enter", { code: "Enter", modifiers: SHIFT, vk: 13 });
  await caretAt("an empty line");
  await clear();
  await type("a `code");
  await type("`");
  await key("ArrowLeft", { code: "ArrowLeft", vk: 37 });
  await key("ArrowLeft", { code: "ArrowLeft", vk: 37 });
  await caretAt("inside inline code");
  await clear();
  await type("```");
  await enter();
  await type("let x");
  await caretAt("in a code block");
  await ev(`(async () => { await __rich.store().getState().setCaret({ shape: "line", animation: "blink", glide: false, colour: "accent" }); return true; })()`);

  /* ── 8. A plain line is the textarea's, pixel for pixel ──────────────────────────────────── */
  const clipOf = `(() => { const r = document.querySelector('.session-pane .composer-editor').getBoundingClientRect(); return { x: Math.floor(r.x), y: Math.floor(r.y), width: Math.ceil(r.width), height: Math.ceil(r.height), scale: 1 }; })()`;
  const still = async () => { await ev(`(document.activeElement?.blur?.(), getSelection().removeAllRanges(), true)`); await sleep(300); };
  const diffs = [];
  for (const layout of ["classic", "one-row", "one-row-below"]) {
    await api.call("settings.set", { key: "ui.prompterLayout", value: layout }).catch(() => {});
    for (const width of [1280, 900, 640]) {
      await c.send("Emulation.setDeviceMetricsOverride", { width, height: 860, deviceScaleFactor: 2, mobile: false });
      const shots = [];
      for (const on of [false, true]) {
        await setRich(on);
        await ev(`(__rich.store().getState().setDraft(${sid}, "Ship the release notes today"), true)`);
        await still();
        shots.push((await c.send("Page.captureScreenshot", { format: "png", clip: await ev(clipOf) })).data);
      }
      if (shots[0] !== shots[1]) {
        diffs.push({ layout, width });
        fs.writeFileSync(path.join(OUT_DIR, `prompter-rich-line-${layout}-${width}-old.png`), Buffer.from(shots[0], "base64"));
        fs.writeFileSync(path.join(OUT_DIR, `prompter-rich-line-${layout}-${width}-new.png`), Buffer.from(shots[1], "base64"));
      }
    }
  }
  check("a plain one-line draft is the textarea's pixel for pixel, at every width and layout", diffs.length === 0, diffs);
  await api.call("settings.set", { key: "ui.prompterLayout", value: "classic" }).catch(() => {});
  await c.send("Emulation.setDeviceMetricsOverride", { width: 1280, height: 860, deviceScaleFactor: 2, mobile: false });

  /* ── 9. One draft, three ways, in his two themes ─────────────────────────────────────────── */
  const DRAFT = "> **Ship it** when:\n> - tests pass\n> - review is done\n\nI'll take the rest, see `make release`.\n\n```typescript\nconst ok: boolean = true;\n```\n";
  const compose = async () => {
    await setRich(true);
    await ev(`(__rich.store().getState().setDraft(${sid}, ${JSON.stringify(DRAFT)}), true)`);
    await focus();
    await ev(`(() => { const s = getSelection(); s.selectAllChildren(__rich.box()); s.collapseToEnd(); return true; })()`);
    await type("@gro");
    await until(() => ev(`(() => { const row = [...document.querySelectorAll('#mention-list [role=option]')].find((r) => r.textContent.includes('ground'));
      if (!row) return false; row.click(); return true; })()`), 10000, "the teammate");
    await type("please check.");
  };
  const shoot = async (name, clipExpr) => {
    await sleep(300);
    const clip = await ev(clipExpr);
    const shot = await c.send("Page.captureScreenshot", { format: "png", clip });
    const file = path.join(OUT_DIR, name.startsWith("chips-") ? `prompter-${name}.png` : `prompter-rich-${name}.png`);
    fs.writeFileSync(file, Buffer.from(shot.data, "base64"));
    console.log(`SCREENSHOT ${file}`);
  };
  const cardClip = `(() => { const r = document.querySelector('.session-pane .composer').getBoundingClientRect(); return { x: Math.floor(r.x) - 8, y: Math.floor(r.y) - 8, width: Math.ceil(r.width) + 16, height: Math.ceil(r.height) + 16, scale: 1 }; })()`;
  const bubbleClip = `(() => { const m = [...document.querySelectorAll('.msg-user')].pop(); m.scrollIntoView({ block: 'center' }); const r = m.getBoundingClientRect();
    return { x: Math.floor(r.x) - 16, y: Math.floor(r.y) - 16, width: Math.ceil(r.width) + 32, height: Math.ceil(r.height) + 32, scale: 1 }; })()`;
  /* The draft is taller than the prompter's 186px cap, which would scroll its top out of the picture:
     the cap comes off for the box pictures alone, in both boxes alike. */
  const uncap = (on) => ev(`(() => { document.getElementById('prompter-rich-uncap')?.remove(); if (${on}) {
    const s = document.createElement('style'); s.id = 'prompter-rich-uncap';
    s.textContent = '.session-pane .composer-input { max-height: none !important; }'; document.head.append(s); } return true; })()`);
  let expected = null;
  for (const [theme, mode] of [["one", "light"], ["atomize", "dark"]]) {
    await api.call("settings.set", { key: "ui.theme", value: mode });
    await sleep(500);
    await clear();
    await compose();
    const typed = await md();
    expected ??= typed;
    await uncap(true);
    await still();
    await shoot(`${theme}-new`, cardClip);
    await setRich(false);
    check(`${theme}: turning the setting off keeps the draft`, (await md()) === typed, await md());
    await still();
    await shoot(`${theme}-old`, cardClip);
    await uncap(false);
    await setRich(true);
    await focus();
    const before = (await userMessages()).length;
    await ev(`(() => { const s = getSelection(); s.selectAllChildren(__rich.box()); s.collapseToEnd(); return true; })()`);
    await enter();
    const sent = await until(async () => (await userMessages()).slice(before)[0] ?? null, 15000, "the draft sent");
    console.log(`TYPED ${JSON.stringify(typed)}`);
    console.log(`SENT ${JSON.stringify(sent)}`);
    check(`${theme}: Enter sends, and the agent is sent the markdown as typed`, sent === typed.trim() || sent === typed, { typed, sent });
    await ev(`(document.activeElement?.blur?.(), true)`);
    await shoot(`${theme}-sent`, bubbleClip);
  }
  fs.writeFileSync(path.join(OUT_DIR, "prompter-rich-sent.txt"), expected ?? "");

  /* ── 10. Chips ───────────────────────────────────────────────────────────────────────────── */
  await api.call("settings.set", { key: "ui.theme", value: "light" });
  await setRich(true);
  const chipsShown = () => ev(`[...__rich.box().querySelectorAll('.cr-chip')].map((c) => c.className.split(' ')[0])`);
  /** Types `query`, then clicks the first row `sel` finds in the list it opened. */
  const pick = async (query, sel, tag) => {
    await type(query);
    return until(() => ev(`(() => { const row = document.querySelector(${JSON.stringify(sel)}); if (!row) return false;
      (row.closest('[role=option]') ?? row).click(); return true; })()`), 10000, tag).then(() => sleep(150)).then(() => true, () => false);
  };
  const atEnd = () => ev(`(() => { const s = getSelection(); s.selectAllChildren(__rich.box()); s.collapseToEnd(); return true; })()`);
  const left = (modifiers = 0) => key("ArrowLeft", { code: "ArrowLeft", modifiers, vk: 37 });
  const putDraft = async (text) => { await ev(`(__rich.store().getState().setDraft(${sid}, ${JSON.stringify(text)}), true)`); await focus(); await atEnd(); await sleep(150); };
  const pasteText = (text) => ev(`(() => { const dt = new DataTransfer(); dt.setData('text/plain', ${JSON.stringify(text)});
    __rich.box().dispatchEvent(new ClipboardEvent('paste', { clipboardData: dt, bubbles: true, cancelable: true })); return true; })()`);

  await clear();
  const pickedMate = await pick("ask @gro", "#mention-list [data-kind=role]", "a teammate in the @ list");
  const mate = { md: await md(), chips: await chipsShown() };
  await undo();
  await sleep(120);
  check("a teammate picked from @ is one chip carrying its token, and ⌘Z gives back what was typed before the pick",
    pickedMate && /^ask @\[ground\]\s?$/.test(mate.md) && mate.chips.join() === "ch-element" && (await md()) === "ask @gro" && (await chipsShown()).length === 0,
    { mate, after: await md() });

  /* A command picked from / runs (or arms its argument), so a command chip is one typed at the start. */
  await clear();
  await type("/plan ");
  await key("Escape", { code: "Escape", vk: 27 });
  await type("look at it");
  const command = { md: await md(), chips: await chipsShown() };
  check("a command typed at the draft's start is one chip once a space follows it", command.md === "/plan look at it" && command.chips.join() === "ch-slash", command);
  await still();
  await shoot("chips-command", cardClip);

  await clear();
  await type("see https://example.com/a ");
  const typedUrl = { md: await md(), chips: await chipsShown() };
  await undo();
  await sleep(120);
  check("a typed URL becomes a chip once a space follows it, and ⌘Z keeps its characters as characters",
    typedUrl.md === "see https://example.com/a " && typedUrl.chips.join() === "ch-link" && (await md()) === typedUrl.md && (await chipsShown()).length === 0,
    { typedUrl, after: await md(), chips: await chipsShown() });

  await clear();
  await pasteText("https://github.com/acme/realm/pull/42");
  await sleep(200);
  const pastedUrl = { md: await md(), chips: await chipsShown() };
  await undo();
  await sleep(120);
  check("a pasted URL is a chip at once, and ⌘Z takes the paste back whole",
    pastedUrl.chips.length === 1 && /github\.com\/acme\/realm\/pull\/42|@\[/.test(pastedUrl.md) && (await md()) === "", { pastedUrl, after: await md() });

  await clear();
  await putDraft("a @[ground] b");
  await left(); await left(); await left();
  await type("X");
  check("← steps over a chip in one press", (await md()) === "a X@[ground] b", await md());

  await clear();
  await putDraft("a @[ground] b");
  await left(); await left();
  await left(SHIFT);
  await sleep(120);
  const selected = await ev(`!!__rich.box().querySelector('.cr-chip[data-selected]')`);
  await ev(`(document.addEventListener('copy', (e) => { window.__copiedText = e.clipboardData.getData('text/plain'); }, { once: true }), true)`);
  await c.send("Input.dispatchKeyEvent", { type: "rawKeyDown", key: "c", code: "KeyC", modifiers: MOD, windowsVirtualKeyCode: 67, commands: ["copy"] });
  await c.send("Input.dispatchKeyEvent", { type: "keyUp", key: "c", code: "KeyC", modifiers: MOD, windowsVirtualKeyCode: 67 });
  await sleep(150);
  const copied = await ev(`window.__copiedText ?? null`);
  check("⇧← takes the chip whole, drawn selected, and ⌘C gives its markdown", selected && copied === "@[ground]", { selected, copied });
  await key("ArrowRight", { code: "ArrowRight", vk: 39 });
  await key("Backspace", { code: "Backspace", vk: 8 });
  await sleep(120);
  const backspacedAfterCopy = await md();
  await undo();
  await sleep(120);
  console.log(`AFTER-COPY ${JSON.stringify({ backspaced: backspacedAfterCopy, undone: await md() })}`);

  await clear();
  await putDraft("a @[ground] b");
  await sleep(600);
  await left(); await left();
  await key("Backspace", { code: "Backspace", vk: 8 });
  await sleep(120);
  const backspaced = await md();
  await undo();
  await sleep(120);
  check("⌫ after a chip takes it whole, and ⌘Z brings it back as a chip",
    backspaced === "a  b" && (await md()) === "a @[ground] b" && (await chipsShown()).join() === "ch-element", { backspaced, after: await md() });

  await clear();
  await putDraft("a @[ground] b");
  const mark = await ev(`(() => { const m = __rich.box().querySelector('.cr-chip .chip-mark'); if (!m) return null; const r = m.getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2 }; })()`);
  let removed = false;
  if (mark) {
    await c.send("Input.dispatchMouseEvent", { type: "mouseMoved", x: mark.x, y: mark.y });
    const x = await until(() => ev(`(() => { const b = document.querySelector('.session-pane .chip-remove'); if (!b) return null; const r = b.getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2 }; })()`), 3000, "the ×").catch(() => null);
    if (x) {
      await c.send("Input.dispatchMouseEvent", { type: "mouseMoved", x: x.x, y: x.y });
      await c.send("Input.dispatchMouseEvent", { type: "mousePressed", x: x.x, y: x.y, button: "left", clickCount: 1 });
      await c.send("Input.dispatchMouseEvent", { type: "mouseReleased", x: x.x, y: x.y, button: "left", clickCount: 1 });
      await sleep(150);
      removed = !(await md()).includes("@[ground]");
    }
  }
  check("the hovered chip's × takes it out of the draft", removed, { mark, md: await md() });
  await c.send("Input.dispatchMouseEvent", { type: "mouseMoved", x: 4, y: 4 });

  /** The fake agent takes no skills, so the @ list offers none: the window alone is told it is another. */
  const agentShownAs = (kind) => ev(`(__rich.store().setState((s) => ({ sessions: { ...s.sessions, [${sid}]: { ...s.sessions[${sid}], agentKind: ${JSON.stringify(kind)} } } })), true)`);

  /** Every kind of chip, each formed the way a person forms it. */
  const composeChips = async () => {
    await clear();
    const got = {};
    await type("ask ");
    got.teammate = await pick("@gro", "#mention-list [data-kind=role]", "a teammate");
    await type("and ");
    got.lead = await pick("@harb", "#mention-list [data-kind=role]", "the Lead");
    await type("with ");
    got.skill = await pick("@release-ch", "#mention-list [data-kind=skill]", "a skill");
    await type("on ");
    got.file = await pick("@release-no", "#mention-list [data-kind=file]", "a file");
    await type("and @[Design review] about ");
    await pasteText("https://github.com/acme/realm/pull/42");
    await sleep(150);
    await type("and https://example.com/notes please.");
    return got;
  };
  for (const [theme, mode] of [["one", "light"], ["atomize", "dark"]]) {
    await api.call("settings.set", { key: "ui.theme", value: mode });
    await sleep(500);
    await setRich(true);
    await agentShownAs("claude");
    const got = await composeChips();
    const typed = await md();
    const kinds = await chipsShown();
    check(`${theme}: every kind of chip formed in the rich box`, Object.values(got).every(Boolean) && kinds.length >= 7 && kinds.includes("ch-mention"), { got, kinds, typed });
    await still();
    await shoot(`chips-${theme}-new`, cardClip);
    await focus();
    await ev(`(() => { const c = __rich.box().querySelectorAll('.cr-chip')[1]; if (!c) return false; const s = getSelection(); s.removeAllRanges();
      const r = document.createRange(); r.setStartAfter(c); r.collapse(true); s.addRange(r); return true; })()`);
    await left(SHIFT);
    await sleep(250);
    const sel = await ev(`(() => { const c = __rich.box().querySelector('.cr-chip[data-selected]'); if (!c) return null; const r = c.getBoundingClientRect();
      return { x: Math.floor(r.x) - 12, y: Math.floor(r.y) - 8, width: Math.ceil(r.width) + 24, height: Math.ceil(r.height) + 16, scale: 1.5 }; })()`);
    check(`${theme}: ⇧← over a mention draws it selected`, !!sel, sel);
    if (sel) {
      const file = path.join(OUT_DIR, `prompter-chips-${theme}-selected.png`);
      fs.writeFileSync(file, Buffer.from((await c.send("Page.captureScreenshot", { format: "png", clip: sel })).data, "base64"));
      console.log(`SCREENSHOT ${file}`);
    }
    await uncap(true);
    await setRich(false);
    await still();
    await shoot(`chips-${theme}-old`, cardClip);
    await uncap(false);
    await setRich(true);
    await focus();
    await atEnd();
    const before = (await userMessages()).length;
    await enter();
    const sent = await until(async () => (await userMessages()).slice(before)[0] ?? null, 15000, "the chips sent").catch(() => null);
    console.log(`TYPED ${JSON.stringify(typed)}`);
    console.log(`SENT ${JSON.stringify(sent)}`);
    check(`${theme}: the agent is sent the chips' markdown, byte for byte`, sent !== null && [typed, typed.replace("@[acme/realm#42]", "[acme/realm#42](https://github.com/acme/realm/pull/42)")].some((t) => sent === t || sent === t.trim()), { typed, sent });
    await ev(`(document.activeElement?.blur?.(), true)`);
    await shoot(`chips-${theme}-sent`, bubbleClip);
    await agentShownAs("fake");
  }

  const errs = c.events.filter((e) => !/Autofill/.test(e));
  check("no renderer console errors", errs.length === 0, errs.slice(0, 5));
  c.close();
}

main()
  .catch((e) => { console.error("ERROR", e.message); process.exitCode = 1; })
  .finally(async () => {
    try { await api?.call("daemon.stop", {}); } catch { /* already going */ }
    api?.close();
    electron?.kill("SIGTERM");
    await sleep(1200);
    electron?.kill("SIGKILL");
    await stopDaemons(home);
    fs.rmSync(scratch, { recursive: true, force: true });
    process.exit(process.exitCode ?? 0);
  });
