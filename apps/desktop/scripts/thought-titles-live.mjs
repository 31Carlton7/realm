/**
 * Live check and captures for a thought drawn as the title of the work it led to.
 *
 *   pnpm build && node apps/desktop/scripts/thought-titles-live.mjs
 *
 * The built app, hidden, on a scratch home with the scripted agent, in the owner's look: Atomize by
 * night and One by day, over Ridges. Each turn is staged from the script below, nothing is billed, and
 * every turn is shot in both faces as the transcript round it:
 *
 *   rest      a thought and the three commands it led to, shut
 *   open      the same, opened with one click
 *   working   a thought whose run is still going
 *   failed    a run that ended the turn on a failure
 *   one       a thought and the one call it made
 *   long      a thought cut at three lines, with a list under its first paragraph
 *   codex     Codex's bold heading as the thought
 *   none      a run with no thought before it, which must look as it does today
 *
 * The rows: the title is the thought's own words; the bulb and the words share the tool rows' x; the
 * title's top does not move when its run arrives, finishes or is opened, and the element is the one
 * first drawn; one click shows the calls, whose glyphs start where the words do; a run with no thought
 * is the run's own row; and under Reduce motion the block opens with nothing animating.
 *
 * On a branch without the design there is no thought block, so its rows fail and its pictures are the
 * before. LIVE_PARTS: "rows", "shots" narrow what runs (default both). "thumbs" checks the
 * deduplicated strip in a folded thought and the individual previews after opening in both looks.
 */
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { launchLiveApp, repoRoot, sleep, until } from "./lib/live-app.mjs";
import { daemonToken, tokenProtocols } from "./lib/daemon-token.mjs";
import { setupLiveSpace } from "./lib/onboarding.mjs";

const OUT = process.env.LIVE_OUT_DIR ?? process.env.LIVE_OUT ?? path.join(os.tmpdir(), "realm-thought-titles-live");
const PARTS = (process.env.LIVE_PARTS ?? "rows,shots").split(",").map((p) => p.trim()).filter(Boolean);
fs.mkdirSync(OUT, { recursive: true });
const head = execFileSync("git", ["-C", repoRoot, "rev-parse", "HEAD"], { encoding: "utf8" }).trim();

const rows = [];
const row = (name, pass, observed) => {
  rows.push({ name, pass, observed });
  if (!pass) process.exitCode = 1;
  console.log(`${pass ? "PASS" : "FAIL"} ${name} ${JSON.stringify(observed)}`);
  fs.writeFileSync(path.join(OUT, "results.json"), JSON.stringify({ head, rows }, null, 2));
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

const T_REST = "It only jumps on the first switch, so the list is probably measured before its icons have loaded. I'll look at how the sidebar sets its height, then time one switch.";
const T_LIVE = "The height is set twice: once from the saved value, and again a frame after the list draws. That second one is the jump, so the saved value should win until the list has settled.";
const T_LONG = "The list measures itself in a layout effect, but its icons are images that arrive later, so the first measure is short by the height of every row whose icon had not decoded yet. The saved height is right all along, and the measured one is only ever right once the images are in, which on a cold start is a frame or two after the list first draws. I'll keep the saved value until the measure settles, then hand over to it.\n\n- `setHeight` from the saved value\n- `setHeight` again from `measure()`";
const bash = (command, result = "ok", extra = {}) => ({ kind: "tool", name: "Bash", input: { command }, result, ...extra });
const scratch = fs.mkdtempSync(path.join(os.tmpdir(), "realm-thought-titles-"));
const pictures = ["Panorama.png", "Detail.png"];
const readPicture = (name) => ({ kind: "tool", name: "Read", input: { file_path: path.join(scratch, name) }, result: "Read image" });
const SCRIPT = {
  rest: [{ kind: "thinking", text: T_REST }, bash("rg -n 'setHeight' src/sidebar"), bash("sed -n 40,96p src/sidebar/List.tsx"), bash("node scripts/time-switch.mjs --spaces 3"),
    { kind: "text", text: "Found it. The sidebar sets its height twice, and the second one lands a frame late." }],
  one: [{ kind: "thinking", text: "Check which version of the list is on this branch before changing it." }, bash("git log -1 --format=%h src/sidebar/List.tsx", "a1b2c3d"),
    { kind: "text", text: "It is the current one." }],
  failed: [{ kind: "thinking", text: "Run the sidebar's tests to see whether the change holds." }, bash("pnpm vitest run src/sidebar"),
    bash("pnpm vitest run src/sidebar/List.test.tsx", "FAIL src/sidebar/List.test.tsx > keeps the saved height\nexpected 412 to be 380", { isError: true })],
  long: [{ kind: "thinking", text: T_LONG }, bash("rg -n 'measure\\(' src/sidebar"), bash("sed -n 1,40p src/sidebar/measure.ts"),
    { kind: "text", text: "The measure runs before the icons decode." }],
  codex: [{ kind: "thinking", text: "**Inspecting the sidebar's height**" }, bash("rg -n 'height' src/sidebar/List.tsx"), bash("sed -n 60,80p src/sidebar/List.tsx"),
    { kind: "text", text: "The height comes from two places." }],
  none: [bash("ls src/sidebar"), bash("wc -l src/sidebar/List.tsx"), { kind: "text", text: "Two files, one list." }],
  live: [{ kind: "thinking", text: T_LIVE, holdMs: 2500 }, bash("rg -n 'useLayoutEffect' src/sidebar", "ok", { holdMs: 2500 }),
    bash("node scripts/time-switch.mjs --spaces 3", "ok", { holdMs: 3500 }), { kind: "text", text: "The saved value wins now." }],
  thumbs: [{ kind: "thinking", text: "Check the wide and narrow crops before choosing the cover." },
    readPicture(pictures[0]), readPicture(pictures[1]), readPicture(pictures[0]), bash("ls artwork"),
    { kind: "text", text: "Use the panorama for the cover." }],
};
const ASK = Object.fromEntries(Object.keys(SCRIPT).map((k) => [k, `Show the ${k} step`]));
const scriptFile = path.join(scratch, "fake-script.json");
fs.writeFileSync(scriptFile, JSON.stringify(Object.entries(SCRIPT).map(([k, emit]) => ({ on: ASK[k], emit }))));

const LOOK = {
  "ui.themeName.light": "one", "ui.themeName.dark": "atomize-color-theme", "ui.background": "ridges",
  "ui.paneAlpha": 0, "ui.groundAlpha": 55, "ui.backgroundOriginal": false,
};
const ATOMIZE = {
  id: "atomize-color-theme", label: "Atomize", mode: "dark",
  seed: { bg: "#282c34", ink: "#abb2bf", accent: "#6494ed", green: "#43d08a", orange: "#e0c285", red: "#ff6347",
    syntax: { comment: "#5c6370", keyword: "#c678dd", string: "#98c379", number: "#d19a66", title: "#61afef", type: "#e5c07b", attr: "#e06c75" } },
  source: { file: "Atomize-color-theme.json", derived: [] },
};

const W = 1280, H = 900;
const app = await launchLiveApp({
  name: "thought-titles", inspect: true, timeoutMs: 60_000, env: { REALM_FAKE_SCRIPT: scriptFile },
  args: ["--disable-renderer-backgrounding", "--disable-background-timer-throttling", "--disable-backgrounding-occluded-windows"],
});
const { page, main } = app;
console.log("PORTS", JSON.stringify(app.ports));
const ev = (expr) => page.eval(expr);
const js = (v) => JSON.stringify(v);

const prep = async () => {
  await page.send("Emulation.setFocusEmulationEnabled", { enabled: true });
  await page.send("Emulation.setDeviceMetricsOverride", { width: W, height: H, deviceScaleFactor: 2, mobile: false });
  await page.send("Emulation.setEmulatedMedia", { features: [{ name: "prefers-reduced-transparency", value: "no-preference" }] });
  await ev(`(() => { const r = document.documentElement; const awake = () => { r.removeAttribute("data-window-inactive"); r.removeAttribute("data-quiet"); };
    awake(); new MutationObserver(awake).observe(r, { attributes: true, attributeFilter: ["data-window-inactive", "data-quiet"] }); return true; })()`);
};
const stub = () => ev(`(() => { const w = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
  for (let n; (n = w.nextNode());) n.nodeValue = n.nodeValue.replace(/[\\w.+-]+@[\\w-]+(?:\\.[\\w-]+)+/g, "ada@example.com")
    .replace(/\\/Users\\/[^/\\s]+/g, "/Users/ada").replace(/\\/home\\/[^/\\s]+/g, "/Users/ada");
  return true; })()`);

/** The rows of one staged turn: its prompt's row and everything up to the next prompt. */
const TURN = (k) => `(() => { const all = [...document.querySelectorAll(".transcript-col > .msg-user-row")];
  const u = all.filter((r) => r.textContent.includes(${js(ASK[k])})).pop(); if (!u) return null;
  const next = all[all.indexOf(u) + 1] ?? null; const items = []; for (let n = u.nextElementSibling; n && n !== next; n = n.nextElementSibling) items.push(n);
  return { u, items, has: (sel) => items.flatMap((i) => [...(i.matches(sel) ? [i] : []), ...i.querySelectorAll(sel)]) }; })()`;
const THOUGHT = (k) => `((${TURN(k)})?.has(".thought")[0] ?? null)`;

let api, session;
const send = (k) => api.call("sessions.send", { id: session.id, text: ASK[k], attachments: [], mentions: [] });
const idle = () => until(async () => (await api.call("sessions.get", { id: session.id })).status === "idle" || null, 40_000, "the turn to settle");
const motion = async (pref) => {
  await api.call("settings.set", { key: "ui.reduceMotion", value: pref });
  await ev(`window.realm.motion.set(${js(pref)})`);
};
async function face(mode) {
  await api.call("settings.set", { key: "ui.theme", value: mode });
  await until(() => ev(`document.documentElement.dataset.mode === ${js(mode)}`), 10_000, mode);
  await sleep(800);
}

/** The turn as the reader sees it: from just above its prompt to just under its last row. */
async function shoot(name, k) {
  await stub();
  const clip = await ev(`(() => { const t = ${TURN(k)}; if (!t) return null; const col = document.querySelector(".transcript-col");
    t.u.scrollIntoView({ block: "start" }); const scroller = t.u.closest(".transcript"); if (scroller) scroller.scrollTop -= 24;
    const last = t.items.filter((i) => i.getBoundingClientRect().height > 0).pop() ?? t.u;
    const top = t.u.getBoundingClientRect().top, bottom = last.getBoundingClientRect().bottom, c = col.getBoundingClientRect();
    return { x: Math.max(0, Math.round(c.left - 24)), y: Math.max(0, Math.round(top - 20)), width: Math.round(c.width + 48), height: Math.round(Math.min(bottom - top + 40, ${H} - top)) }; })()`);
  if (!clip) { row(`${name}: the turn is on screen to shoot`, false, null); return; }
  await sleep(350);
  await app.screenshot(path.join(OUT, `${name}.png`), clip);
  console.log(`SHOT ${name}`);
}

/** Open a turn's thought with one click on it; where there is none (the before), open its chip and its run. */
const openTurn = (k) => ev(`(() => { const t = ${TURN(k)}; const th = t?.has(".thought")[0];
  if (th) { th.querySelector(".thought-head .thought-title")?.click(); return "thought"; }
  for (const b of t?.has(".thinking-toggle, .tool-group-row") ?? []) b.click(); return "before"; })()`);

const box = (sel) => `(() => { const n = ${sel}; if (!n) return null; const r = n.getBoundingClientRect(); return { x: r.left, y: r.top, w: r.width, h: r.height }; })()`;
/** Where a block's words start: the first glyph of its title's text, not its box. */
const textX = (el) => `(() => { const e = ${el}; if (!e) return null; const w = document.createTreeWalker(e, NodeFilter.SHOW_TEXT);
  const n = w.nextNode(); if (!n) return null; const range = document.createRange(); range.setStart(n, 0); range.setEnd(n, 1); return range.getBoundingClientRect().left; })()`;

async function measureRows() {
  // A thought whose run arrives, works and finishes while it is on screen.
  await send("live");
  let first = null;
  // Measured once its entrance has played: the rise it arrives with is not the title moving.
  await until(async () => (first = await ev(`(() => { const th = ${THOUGHT("live")}; if (!th || th.getAnimations({ subtree: true }).some((a) => a.playState === "running")) return null;
    th.__first = true;
    const t = th.querySelector(".thought-title"), c = document.querySelector(".transcript-col");
    return { top: t.getBoundingClientRect().top - c.getBoundingClientRect().top, sub: !!th.querySelector(".thought-sub") }; })()`)), 15_000, "the live thought").catch(() => null);
  const at = async () => ev(`(() => { const th = ${THOUGHT("live")}; if (!th) return null; const t = th.querySelector(".thought-title"), c = document.querySelector(".transcript-col");
    return { top: t.getBoundingClientRect().top - c.getBoundingClientRect().top, same: th.__first === true, sub: th.querySelector(".thought-sub")?.textContent ?? null,
      open: th.querySelector(".thought-toggle")?.getAttribute("aria-expanded") ?? null }; })()`);
  let arrived = null;
  await until(async () => { arrived = await at(); return arrived?.sub ? arrived : null; }, 10_000, "the run under the thought").catch(() => null);
  await idle();
  await sleep(600);
  const finished = await at();
  await ev(`(() => { ${THOUGHT("live")}?.querySelector(".thought-toggle")?.click(); return true; })()`);
  await sleep(500);
  const opened = await at();
  const tops = [first, arrived, finished, opened].map((s) => s?.top ?? null);
  row("the title's top does not move when its run arrives, finishes or is opened",
    tops.every((t) => t !== null && Math.abs(t - tops[0]) <= 0.5) && [arrived, finished, opened].every((s) => s?.same), { first, arrived, finished, opened });
  row("a click on the chevron opens the run it settled into", finished?.open === "false" && opened?.open === "true", { finished, opened });

  for (const k of ["rest", "none", "one", "long"]) { await send(k); await idle(); }
  await sleep(500);
  const title = await ev(`${THOUGHT("rest")}?.querySelector(".thought-title")?.textContent.replace(/\\s+/g, " ").trim() ?? null`);
  row("the title is the thought's own words", title === T_REST, { title });

  // The line under a title stands 3px below its last line, whether the title is whole or cut.
  const gap = (k) => `(() => { const th = ${THOUGHT(k)}; if (!th) return null;
    return th.querySelector(".thought-sub").getBoundingClientRect().top - th.querySelector(".thought-title").getBoundingClientRect().bottom; })()`;
  const gaps = { whole: await ev(gap("rest")), cut: await ev(gap("long")) };
  row("the line under a title stands 3px below it, whole or cut", gaps.whole !== null && Math.abs(gaps.whole - 3) <= 0.5 && Math.abs(gaps.cut - 3) <= 0.5, gaps);

  const ref = await ev(`(() => { const r = (${TURN("none")})?.has(".tool-group-row")[0]; if (!r) return null;
    return { mark: r.querySelector(".tool-ledger-mark").getBoundingClientRect().left, text: ${textX('r.querySelector(".tool-group-label")')}, h: r.getBoundingClientRect().height,
      inThought: !!r.closest(".thought"), label: r.querySelector(".tool-group-label").textContent }; })()`);
  const own = await ev(`(() => { const th = ${THOUGHT("rest")}; if (!th) return null;
    return { mark: th.querySelector(".thought-mark").getBoundingClientRect().left, text: ${textX('th.querySelector(".thought-title")')} }; })()`);
  row("the bulb and the words share the tool rows' x, to half a pixel",
    !!ref && !!own && Math.abs(own.mark - ref.mark) <= 0.5 && Math.abs(own.text - ref.text) <= 0.5, { ref, own });
  row("a run with no thought before it is the run's own row, as today",
    !!ref && !ref.inThought && Math.abs(ref.h - 34) <= 0.5 && ref.label === "Ran 2 commands", ref);

  await ev(`(() => { ${THOUGHT("rest")}?.querySelector(".thought-title")?.click(); return true; })()`);
  await sleep(500);
  const opened3 = await ev(`(() => { const th = ${THOUGHT("rest")}; if (!th) return null; const steps = [...th.querySelectorAll(".thought-steps .tool-row")];
    return { expanded: th.querySelector(".thought-toggle").getAttribute("aria-expanded"), steps: steps.length,
      stepGlyph: steps[0] ? steps[0].querySelector(".tool-status").getBoundingClientRect().left : null, text: ${textX('th.querySelector(".thought-title")')} }; })()`);
  row("one click shows the calls, and their glyphs start where the thought's words do",
    !!opened3 && opened3.expanded === "true" && opened3.steps === 3 && Math.abs(opened3.stepGlyph - opened3.text) <= 0.5, opened3);

  const one = await ev(`(() => { const th = ${THOUGHT("one")}; if (!th) return null; th.querySelector(".thought-title").click();
    const face = (sel) => { const el = document.querySelector(sel); return el && getComputedStyle(el).fontFamily; };
    return { sub: th.querySelector(".thought-sub")?.textContent ?? null, face: face(".thought-sub .tool-summary"), rowFace: face(".tool-row .tool-summary[data-form=code]") }; })()`);
  row("one call: its command is in the code face, as a tool row's is", !!one?.rowFace && one.face === one.rowFace, one);
  await sleep(500);
  const oneOpen = await ev(`(() => { const th = ${THOUGHT("one")}; return th ? { body: !!th.querySelector(".thought-call .tool-body"), rows: th.querySelectorAll(".tool-row").length } : null; })()`);
  row("one call: its line under the title, and one click opens its details with no second row", !!one && /^Ran/.test(one.sub ?? "") && oneOpen?.body && oneOpen.rows === 0, { one, oneOpen });

  await motion("on");
  await until(() => ev(`matchMedia("(prefers-reduced-motion: reduce)").matches`), 5_000, "Reduce motion");
  await ev(`(() => { ${THOUGHT("rest")}?.querySelector(".thought-toggle")?.click(); return true; })()`);
  await sleep(60);
  const reduced = await ev(`(() => { const th = ${THOUGHT("rest")}; if (!th) return null;
    return { expanded: th.querySelector(".thought-toggle").getAttribute("aria-expanded"),
      running: th.getAnimations({ subtree: true }).filter((a) => a.playState === "running" && (a.effect?.getComputedTiming().duration ?? 0) > 1).length }; })()`);
  row("under Reduce motion the block toggles with nothing travelling", !!reduced && reduced.expanded === "false" && reduced.running === 0, reduced);
  await motion("off");
}

async function shootFace(mode) {
  await face(mode);
  await page.send("Page.reload", {});
  await until(() => ev(`!!document.querySelector(".composer")`), 30_000, "the app after a reload");
  await prep();
  await sleep(1200);
  const look = `${mode === "dark" ? "atomize" : "one"}`;
  // Working: a run still going under its thought.
  await send("live");
  await until(() => ev(`(() => { const t = ${TURN("live")}; return !!t && t.has(".tool-card[data-state=running], .thought[data-working], .tool-group[data-working]").length > 0; })()`), 15_000, "the working run").catch(() => null);
  await sleep(2600);
  await shoot(`${look}-working`, "live");
  await idle();
  for (const k of ["rest", "failed", "one", "long", "codex", "none"]) await shoot(`${look}-${k === "rest" ? "rest" : k}`, k);
  await openTurn("rest");
  await sleep(500);
  const ground = await ev(`(() => { const h = ${THOUGHT("rest")}?.querySelector(".thought-head"); return h ? getComputedStyle(h).backgroundColor : null; })()`);
  row(`${look}: an opened thought's ground lets no dot of the wallpaper through`, !!ground && !/\/|rgba|transparent/.test(ground), { ground });
  await shoot(`${look}-open`, "rest");
}

async function checkThumbnails() {
  const art = path.join(repoRoot, "apps/desktop/src/renderer/src/assets/onboarding/welcome.jpg");
  await main.eval(`(() => {
    const img = require("electron").nativeImage.createFromPath(${js(art)});
    const { width, height } = img.getSize();
    const fs = require("fs");
    const crops = [
      { x: 0, y: Math.floor(height / 4), width, height: Math.floor(height / 2) },
      { x: Math.floor(width / 3), y: 0, width: Math.floor(width / 3), height },
    ];
    for (const [i, file] of ${js(pictures.map((name) => path.join(scratch, name)))}.entries())
      fs.writeFileSync(file, img.crop(crops[i]).toPNG());
  })()`);
  await api.call("settings.set", { key: "sessions.toolThumbnails", value: true });
  await send("thumbs");
  await idle();
  const thought = THOUGHT("thumbs");
  const toggle = () => ev(`${thought}?.querySelector(".thought-toggle")?.click()`);
  const expanded = () => ev(`${thought}?.querySelector(".thought-toggle")?.getAttribute("aria-expanded") === "true"`);
  const seen = () => ev(`(() => {
    const th = ${thought};
    if (!th) return null;
    const names = (root) => [...(root?.querySelectorAll(".fc-pic") ?? [])].flatMap((b) => {
      const img = b.querySelector("img");
      return img?.complete && img.naturalWidth ? [b.getAttribute("aria-label")] : [];
    });
    return { label: th.querySelector(".thought-sub-run")?.textContent,
      expanded: th.querySelector(".thought-toggle").getAttribute("aria-expanded") === "true",
      strip: names(th.querySelector(":scope > .tool-thumbs:not([hidden])")),
      cards: [...th.querySelectorAll(".thought-steps .tool-card")].filter((c) => !c.closest("[inert]")).map((c) => ({
        file: c.querySelector(".tool-file-name")?.textContent ?? null,
        photos: names(c.querySelector(":scope > .tool-thumbs:not([hidden])")),
      })),
    };
  })()`);
  const ready = async (state) => {
    await ev(`${thought}?.scrollIntoView({ block: "center", behavior: "instant" })`);
    try {
      return await until(async () => {
        const r = await seen();
        return r?.expanded === state && (state ? r.cards.filter((c) => c.photos.length).length === 3 : r.strip.length === 2) ? r : null;
      }, 10_000, "the thought's previews");
    } catch {
      return await seen();
    }
  };
  for (const [mode, look] of [["light", "one-light"], ["dark", "atomize-dark"]]) {
    await face(mode);
    if (await expanded()) await toggle();
    const folded = await ready(false);
    row(`${look}: the folded thought counts two images and shows each once`,
      folded?.label === "Viewed 2 images, ran 1 command" && !folded.expanded && folded.cards.length === 0
        && js(folded.strip) === js(pictures), folded);
    await shoot(`${look}-thought-thumbnails-folded`, "thumbs");
    await toggle();
    const opened = await ready(true);
    const cardPictures = opened?.cards.filter((c) => c.photos.length) ?? [];
    row(`${look}: opening hands each image to the read that produced it`,
      opened?.expanded && opened.strip.length === 0 && opened.cards.length === 4
        && js(cardPictures) === js([...pictures, pictures[0]].map((file) => ({ file, photos: [file] }))), opened);
    await shoot(`${look}-thought-thumbnails-open`, "thumbs");
  }
}

try {
  await prep();
  await main.eval(`require("electron").BrowserWindow.getAllWindows()[0].setSize(${W}, ${H})`);
  await setupLiveSpace(page, "Atlas");
  await prep();
  api = rpc(app.ports.server, await daemonToken(app.home));
  await api.ready;
  [session] = await until(async () => { const all = await api.call("sessions.listAllFull", {}); return all.length ? all : null; }, 15_000, "onboarding session");
  await api.call("sessions.setAgent", { id: session.id, agentKind: "fake" });
  await api.call("sessions.setOptions", { id: session.id, permissionMode: "bypassPermissions" });
  await api.call("settings.set", { key: "ui.lowPower", value: false });
  fs.mkdirSync(path.join(app.home, "themes"), { recursive: true });
  fs.writeFileSync(path.join(app.home, "themes", "atomize-color-theme.json"), JSON.stringify(ATOMIZE, null, 2));
  for (const [key, value] of Object.entries(LOOK)) await api.call("settings.set", { key, value });
  await page.send("Page.reload", {});
  await until(() => ev(`!!document.querySelector(".composer")`), 30_000, "the session pane");
  await prep();
  await motion("off");
  await until(() => ev(`!matchMedia("(prefers-reduced-motion: reduce)").matches`), 5_000, "motion on");
  await face("dark");

  if (PARTS.includes("rows")) await measureRows();
  if (PARTS.includes("thumbs")) await checkThumbnails();
  if (PARTS.includes("shots")) {
    for (const k of ["failed", "codex"]) { await send(k); await idle(); }
    if (!PARTS.includes("rows")) for (const k of ["rest", "none", "one", "long"]) { await send(k); await idle(); }
    await shootFace("dark");
    await shootFace("light");
  }
} catch (err) {
  row("the check ran to the end", false, String(err?.stack ?? err));
  await app.screenshot(path.join(OUT, "failure.png")).catch(() => {});
} finally {
  api?.close();
  await app.stop();
  fs.rmSync(path.dirname(scriptFile), { recursive: true, force: true });
}
