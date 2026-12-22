/**
 * Nested corners, measured in the built app (run with: node apps/desktop/scripts/concentric-live.mjs).
 *
 * design.md, "Nested radii must be concentric": a rounded shape seated in another's corner keeps one
 * gap round the whole corner. This walks the app's surfaces in One light and Rosé Pine dark, and for
 * every visible element with a corner finds the nearest ancestor that paints a rounded edge (a fill,
 * a shadow, a border or the squircle painter). Where the element is seated in that ancestor's corner
 * (both insets 12px or less and inside the ancestor's curve, both corners 4px or more) it traces both
 * corners as they are drawn (the painter's curve, a `corner-shape` superellipse or a circle, each
 * clamped as the box clamps it) and measures the gap from the inner arc to the outer outline along
 * the whole arc.
 *
 * A pair is flagged when its insets differ by more than 1px, when the inner corner is more than 1px
 * off the one the gap asks for, or when the two corners are different curves. Every pair goes to
 * <tag>-pairs.json, flagged ones get a 2x zoom crop. The run exits non-zero on a flagged pair that
 * is not in ALLOWED: the pairs recorded and left, each with its reason.
 */
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { launchLiveApp, sleep, until } from "./lib/live-app.mjs";
import { daemonToken, tokenProtocols } from "./lib/daemon-token.mjs";
import { setupLiveSpace } from "./lib/onboarding.mjs";
import { judge } from "./lib/concentric-geometry.mjs";

const OUT = process.env.LIVE_OUT_DIR ?? process.env.LIVE_OUT ?? path.join(os.tmpdir(), "realm-concentric-live");
const TAG = process.env.LIVE_TAG ?? "run";
const CROPS = process.env.LIVE_CROPS !== "0";
/** Pairs to crop whether flagged or not (a child selector pattern), for before and after pairs. */
const FOCUS = process.env.LIVE_FOCUS ? new RegExp(process.env.LIVE_FOCUS) : null;
const focused = new Set();
fs.mkdirSync(path.join(OUT, "crops"), { recursive: true });

/** Flagged pairs recorded and left, as [child, ancestor] patterns on the selector paths, with why, and
 *  when only some of a pair's reasons are left, which. */
const ALLOWED = [
  // Seated at equal insets (10/10), but a 28px box clamps its corner short of the 18 the gap asks for.
  [/composer-attach$/, /div\.composer$/, "a 28px control cannot follow the 28 rung", ["radius"]],
  [/composer-attach$/, /onboarding-first-session > div\.composer-dock > div\.composer$/, "the first-run prompter's bar is onboarding.css's own"],
  // Send is a capsule by design.md's ladder.
  [/composer-send/, /composer$|subagents-compose$/, "send is a capsule (--r-pill)"],
  // Pills and keycaps are round by the ladder, never squircles.
  [/kbd/, /./, "a keycap is --r-xs, a plain round corner"],
  [/avatar/, /rail-profile$/, "an avatar is a capsule"],
  [/span\.radio$/, /sp-mode$/, "a radio is a circle"],
  [/span\.dots > b$/, /span\.sw$/, "a theme swatch's dots, not a control"],
  // A small control in a tall or large corner cannot be concentric without a wide gap.
  [/space-folder-choose$/, /space-folder-control$/, "a 26px button centred in a 48px field"],
  [/toast-close$/, /div\.toast$/, "hover-only; seated 10px in, it would make a one-line toast taller"],
  [/media-viewer-tools > button\.icon-btn$|media-viewer-versions$/, /media-viewer-tools$/, "0.62px: a 28px icon button clamps --sq-sm"],
  // Segments sit 2px inside tracks whose corners the box clamps; up to 1.35px, and the fix is the shared --seg-pad.
  [/fieldset\.(seg|sp-seg|sf-seg|settings-tabs)[\w.-]* > label[\w.-]*$/, /fieldset\.(seg|sp-seg|sf-seg|settings-tabs)[\w.-]*$/, "segment in its track, up to 1.35px"],
  // Held by other work.
  [/space-tile-mark$|onboarding-space-tile$/, /rail-space$|onboarding-rail-space$/, "the rail (Rail.tsx), 0.93px"],
  [/ap-btn/, /ap-card$/, "approvals.css, 0.88px"],
];
const allowed = (rec) => ALLOWED.some(([child, ancestor, , only]) => child.test(rec.child) && ancestor.test(rec.ancestor)
  && (!only || rec.reasons.every((r) => only.includes(r))));

/* ── The page side: every element seated in a painted ancestor's corner. ── */

const COLLECT = `(() => {
  const probe = document.createElement("div"); probe.style.cssText = "position:absolute;visibility:hidden;width:0"; document.body.append(probe);
  const len = (v) => { v = String(v || "").trim(); if (!v) return 0; probe.style.width = "0"; probe.style.width = v; const n = parseFloat(getComputedStyle(probe).width); return Number.isFinite(n) ? n : 0; };
  const C = [["tl", "TopLeft", 0, 0], ["tr", "TopRight", 1, 0], ["br", "BottomRight", 1, 1], ["bl", "BottomLeft", 0, 1]];
  const clear = (c) => !c || c === "transparent" || /rgba?\\([^)]*[,/]\\s*0(\\.0+)?\\s*\\)$/.test(c);
  const painter = (cs) => cs.backgroundImage.includes("paint(rl-squircle)");
  const paints = (el, cs) => {
    if (/^(IMG|VIDEO|CANVAS)$/.test(el.tagName)) return true;
    if (painter(cs) && (!clear(cs.getPropertyValue("--sq-fill").trim()) || (len(cs.getPropertyValue("--sq-ring-w")) > 0 && !clear(cs.getPropertyValue("--sq-ring").trim())))) return true;
    return !clear(cs.backgroundColor) || (cs.backgroundImage !== "none" && !painter(cs)) || cs.boxShadow !== "none" || parseFloat(cs.borderTopWidth) > 0;
  };
  const k = (cs) => { const m = /superellipse\\(([-\\d.]+)\\)/.exec(cs.cornerShape || ""); if (m) return +m[1]; if (/squircle/.test(cs.cornerShape || "")) return 2; return 1; };
  const shape = (el, cs, r, corner) => {
    if (painter(cs)) {
      const top = len(cs.getPropertyValue("--sq-radius-top")), bottom = len(cs.getPropertyValue("--sq-radius-bottom"));
      if (top + bottom <= 0) return null;
      const scale = Math.min(1, r.height / (top + bottom), r.width / (2 * Math.max(top, bottom)));
      const isTop = corner[0] === "t", rad = isTop ? top : bottom;
      const budget = Math.min(r.width / 2, r.height * rad / (top + bottom));
      if (rad * scale <= 0) return null;
      return { kind: "painter", r: rad * scale, budget, k: 0 };
    }
    const v = {}; for (const [c, N] of C) v[c] = parseFloat(cs["border" + N + "Radius"]) || 0;
    const f = Math.min(1, r.width / ((v.tl + v.tr) || 1e-9), r.width / ((v.bl + v.br) || 1e-9), r.height / ((v.tl + v.bl) || 1e-9), r.height / ((v.tr + v.br) || 1e-9));
    const rad = v[corner] * f; if (rad <= 0) return null;
    return { kind: "css", r: rad, k: k(cs) };
  };
  const name = (e) => e.tagName.toLowerCase() + [...e.classList].filter((c) => !/^(cc-|_)/.test(c)).slice(0, 3).map((c) => "." + c).join("");
  const path = (e) => { const out = [name(e)]; let p = e.parentElement; while (p && out.length < 3) { if (p.classList.length) out.unshift(name(p)); p = p.parentElement; } return out.join(" > "); };
  const interactive = (e) => e.matches("button, a[href], input, select, textarea, summary, [role=button], [role=tab], [role=menuitem], [role=menuitemradio], [role=option], [role=switch], [tabindex]");
  const seen = new Map(); let id = 0;
  for (const el of document.querySelectorAll("body *")) {
    if (el === probe) continue;
    const r = el.getBoundingClientRect();
    if (r.width < 8 || r.height < 8 || r.bottom < 0 || r.right < 0 || r.top > innerHeight || r.left > innerWidth) continue;
    if (!el.checkVisibility({ opacityProperty: true, visibilityProperty: true })) continue;
    const cs = getComputedStyle(el);
    for (const [corner, , right, bottom] of C) {
      const inner = shape(el, cs, r, corner); if (!inner) continue;
      for (let p = el.parentElement; p && p !== document.documentElement; p = p.parentElement) {
        const pcs = getComputedStyle(p);
        if (!paints(p, pcs)) continue;
        const pr = p.getBoundingClientRect();
        const outer = shape(p, pcs, pr, corner);
        if (!outer) break;
        const ix = right ? pr.right - r.right : r.left - pr.left, iy = bottom ? pr.bottom - r.bottom : r.top - pr.top;
        // Seated: the inner corner lies inside the outer one's curve and within a narrow gap of it, and
        // both corners are big enough to read as curves. A control centred in a tall row is not seated.
        const extent = outer.kind === "painter" ? Math.min(outer.r * 1.6, outer.budget) : outer.r;
        const seated = Math.max(ix, iy) <= 12 && Math.max(ix, iy) < extent && inner.r >= 4 && outer.r >= 6;
        if (seated && ix > -0.5 && iy > -0.5) {
          if (!el.dataset.ccId) el.dataset.ccId = String(++id);
          const key = [path(el), path(p), corner].join("|");
          if (!seen.has(key)) seen.set(key, { child: path(el), ancestor: path(p), corner, ix: +ix.toFixed(2), iy: +iy.toFixed(2), inner, outer,
            rest: paints(el, cs), interactive: interactive(el), ccId: el.dataset.ccId,
            box: { x: Math.min(r.x, pr.x), y: Math.min(r.y, pr.y), right: right ? pr.right : r.right, bottom: bottom ? pr.bottom : r.bottom, px: right ? pr.right : pr.left, py: bottom ? pr.bottom : pr.top } });
        }
        break;
      }
    }
  }
  probe.remove();
  return [...seen.values()];
})()`;

/* ── The app ── */

function rpc(port, token) {
  const ws = new WebSocket(`ws://127.0.0.1:${port}`, tokenProtocols(token));
  let id = 0;
  const pending = new Map();
  ws.addEventListener("message", (m) => { const msg = JSON.parse(m.data); if (msg.id !== undefined) pending.get(String(msg.id))?.(msg); });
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

const PROSE = ["Here is the plan.", "", "| Step | Owner | State |", "|---|---|---|", "| Schema | Ada | Done |", "| Backfill | Ada | Next |", "",
  "```ts", "export const invites = table(\"invites\");", "```", "", "Run `pnpm test` after."].join("\n");
const SCRIPT = [
  { on: "CC prose", emit: [{ kind: "tool", name: "Read", input: { file_path: "src/db/invites.ts" }, result: "export const invites = …" },
    { kind: "tool", name: "Bash", input: { command: "pnpm vitest run invites" }, result: "Tests  4 passed (4)" }, { kind: "text", text: PROSE }] },
  { on: "CC long", emit: [{ kind: "text", paceMs: 4000, text: `Working through it. ${Array.from({ length: 200 }, (_, i) => `step${i}`).join(" ")}` }] },
  { on: "CC ask", emit: [{ kind: "tool", name: "Bash", needsPermission: true, input: { command: "pnpm vitest run --project server" }, result: "ok" }] },
];

const scratchDir = fs.mkdtempSync(path.join(os.tmpdir(), "realm-concentric-script-"));
const scriptFile = path.join(scratchDir, "fake-script.json");
fs.writeFileSync(scriptFile, JSON.stringify(SCRIPT));
const pngFile = path.join(scratchDir, "board.png");
// A 2x2 PNG, enough for the viewer to open on.
fs.writeFileSync(pngFile, Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAIAAAACCAIAAAD91JpzAAAAFklEQVR4nGNgYGD4z8DAwMDAxMDAAAAWAAPtq3dSAAAAAElFTkSuQmCC", "base64"));
const fakeHome = fs.mkdtempSync(path.join(os.tmpdir(), "realm-concentric-home-"));

const W = 1440, H = 900;
const LOOK = { "ui.themeName.light": "one", "ui.themeName.dark": "rosepine", "ui.background": "rain-boulevard", "ui.groundAlpha": 55, "ui.paneAlpha": 0,
  "ui.backgroundOriginal": false, "ui.lowPower": false, "ui.fonts": { ui: "system", uiWeight: "medium", code: "bundled" }, "ui.sidebarWidth": 280 };

const app = await launchLiveApp({
  name: "concentric", inspect: true, timeoutMs: 60_000,
  args: ["--disable-renderer-backgrounding", "--disable-background-timer-throttling", "--disable-backgrounding-occluded-windows"],
  env: { HOME: fakeHome, REALM_FAKE_STANDS_IN: "claude,codex", REALM_FAKE_SCRIPT: scriptFile, REALM_HTML_MENUS: "1" },
});
console.log("PORTS", JSON.stringify(app.ports));
const { page, main } = app;
const ev = (expr) => page.eval(expr);
const STORE = `(() => { const el = document.querySelector('.app'); const k = Object.keys(el).find((x) => x.startsWith('__reactFiber$'));
  for (let f = el[k]; f; f = f.return) { const v = f.memoizedProps?.value; if (v && typeof v.getState === 'function') return v; } return null; })()`;
const store = (call) => ev(`(async () => { const s = ${STORE}.getState(); await s.${call}; return true; })()`);

const stub = () => ev(`(() => { const w = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
  for (let n; (n = w.nextNode());) n.nodeValue = n.nodeValue.replace(/[\\w.+-]+@[\\w-]+(?:\\.[\\w-]+)+/g, "ada@example.com").replace(/^[^\\n]*?[\\u2019']s (.*?Mac(?:Book)?(?: Pro| Air)?)/, "MacBook Pro")
    .replace(/\\/Users\\/[^/\\s]+/g, "/Users/ada").replace(/\\/home\\/[^/\\s]+/g, "/Users/ada");
  for (const em of document.querySelectorAll(".hero-greeting em")) em.textContent = "Ada";
  return true; })()`);

async function emulate() {
  await page.send("DOM.enable", {});
  await page.send("CSS.enable", {});
  await page.send("Emulation.setFocusEmulationEnabled", { enabled: true });
  await page.send("Emulation.setDeviceMetricsOverride", { width: W, height: H, deviceScaleFactor: 1, mobile: false });
  await page.send("Emulation.setEmulatedMedia", { features: [{ name: "prefers-reduced-transparency", value: "no-preference" }] });
  await ev(`(() => { const r = document.documentElement; r.removeAttribute("data-window-inactive");
    new MutationObserver(() => r.hasAttribute("data-window-inactive") && r.removeAttribute("data-window-inactive")).observe(r, { attributes: true }); return true; })()`);
}

const pairs = [];
const flagged = [];
let mode = "light";

async function crop(row, file, hover) {
  let nodeId = null;
  if (hover) {
    const { root } = await page.send("DOM.getDocument", { depth: 0 });
    ({ nodeId } = await page.send("DOM.querySelector", { nodeId: root.nodeId, selector: `[data-cc-id="${row.ccId}"]` }));
    if (nodeId) await page.send("CSS.forcePseudoState", { nodeId, forcedPseudoClasses: ["hover"] });
    // A menu row lights on `data-active`, not `:hover`.
    await ev(`document.querySelector('[data-cc-id="${row.ccId}"]')?.toggleAttribute("data-active", true)`);
    await sleep(250);
  }
  const b = row.box;
  const size = Math.max(36, Math.min(96, row.outer.r * 1.7 + 18));
  const x = row.corner.includes("r") ? b.px - size : b.px, y = row.corner.includes("b") ? b.py - size : b.py;
  await ev(`(() => { const r = document.documentElement; r.style.background = r.dataset.mode === "light" ? "#e9e9ec" : "#17181b"; return true; })()`);
  await stub();
  const { data } = await page.send("Page.captureScreenshot", { format: "png", clip: { x: Math.max(0, x - 6), y: Math.max(0, y - 6), width: size + 12, height: size + 12, scale: 4 } });
  fs.writeFileSync(file, Buffer.from(data, "base64"));
  await ev(`(() => { document.documentElement.style.background = ""; return true; })()`);
  if (nodeId) await page.send("CSS.forcePseudoState", { nodeId, forcedPseudoClasses: [] });
  if (hover) await ev(`document.querySelector('[data-cc-id="${row.ccId}"]')?.removeAttribute("data-active")`);
}

async function measure(surface) {
  await sleep(500);
  let rows;
  try { rows = await ev(COLLECT); } catch (err) { console.log("MEASURE-FAILED", surface, String(err)); return; }
  let n = 0;
  for (const row of rows) {
    const j = judge(row);
    const rec = { mode, surface, ...row, ...j, state: row.rest ? "rest" : row.interactive ? "hover" : "unpainted" };
    if (rec.state === "unpainted") continue;
    pairs.push(rec);
    const pairId = `${mode}|${rec.child}|${rec.ancestor}|${rec.corner}`;
    if (CROPS && FOCUS?.test(rec.child) && !focused.has(pairId)) {
      focused.add(pairId);
      const file = `${TAG}-${mode}-${surface}-focus-${focused.size}.png`.replace(/[^\w.-]+/g, "_");
      await crop(rec, path.join(OUT, "crops", file), rec.state === "hover").catch((e) => console.log("CROP-FAILED", file, String(e)));
      rec.focusCrop = `crops/${file}`;
    }
    if (!j.flagged) continue;
    const id = `${rec.child}|${rec.ancestor}|${rec.corner}`;
    rec.allowed = allowed(rec);
    const file = `${TAG}-${mode}-${surface}-${flagged.length}.png`.replace(/[^\w.-]+/g, "_");
    if (CROPS && !flagged.some((f) => f.mode === mode && `${f.child}|${f.ancestor}|${f.corner}` === id)) {
      await crop(rec, path.join(OUT, "crops", file), rec.state === "hover").catch((e) => console.log("CROP-FAILED", file, String(e)));
      rec.crop = `crops/${file}`;
    }
    flagged.push(rec);
    n++;
  }
  console.log(`MEASURED ${mode} ${surface}: ${rows.length} pairs, ${n} flagged`);
  fs.writeFileSync(path.join(OUT, `${TAG}-pairs.json`), JSON.stringify({ pairs, flagged }, null, 1));
}

async function shoot(file) {
  await ev(`(() => { const r = document.documentElement; r.style.background = r.dataset.mode === "light" ? "#e9e9ec" : "#17181b"; return true; })()`);
  await stub();
  await app.screenshot(path.join(OUT, file));
  await ev(`(() => { document.documentElement.style.background = ""; return true; })()`);
}

const escape = async () => { for (let i = 0; i < 2; i++) { await page.send("Input.dispatchKeyEvent", { type: "keyDown", key: "Escape", code: "Escape", windowsVirtualKeyCode: 27 });
  await page.send("Input.dispatchKeyEvent", { type: "keyUp", key: "Escape", code: "Escape", windowsVirtualKeyCode: 27 }); await sleep(150); } };
const click = (sel) => ev(`(() => { const e = document.querySelector(${JSON.stringify(sel)}); if (!e) return false; e.click(); return true; })()`);

/** Both modes see the session surfaces before any side pane opens: a pane left open narrows the
 *  session past its prompter. */
async function surfaces(api, ids, part) {
  const run = async (name, setup, teardown) => {
    try { if ((await setup()) === false) { console.log("SKIP", name); return; } await measure(name); }
    catch (err) { console.log("SURFACE-FAILED", name, String(err).slice(0, 200)); }
    finally { try { await teardown?.(); } catch { /* next surface resets */ } }
  };
  const openSession = async (id) => { await store(`openSession(${JSON.stringify(id)})`); await sleep(700); };

  if (part !== "panes") {
    await run("session-transcript", () => openSession(ids.prose));
    await run("session-wide", async () => { await shoot(`${TAG}-${mode}-session.png`); });
    // The prompter's own menus, drawn in the app: each popup control under the card, one at a time.
    const popups = await ev(`[...document.querySelectorAll('.composer-dock [aria-haspopup]')].filter((e) => e.checkVisibility()).length`);
    for (let i = 0; i < popups; i++) {
      await run(`prompter-menu-${i}`, () => ev(`(() => { const e = [...document.querySelectorAll('.composer-dock [aria-haspopup]')].filter((e) => e.checkVisibility())[${i}]; e?.click(); return !!e; })()`), escape);
    }
    await run("queue", async () => {
      await openSession(ids.long);
      await api.call("sessions.send", { id: ids.long, text: "CC long", attachments: [], mentions: [] });
      await sleep(800);
      await api.call("sessions.send", { id: ids.long, text: "And then tidy the migration notes.", attachments: [], mentions: [], delivery: "queue" });
      await until(() => ev(`!!document.querySelector('.composer-queue-item')`), 8000, "queued row");
    });
    await run("approval", async () => {
      await openSession(ids.ask);
      await api.call("sessions.send", { id: ids.ask, text: "CC ask", attachments: [], mentions: [] });
      await until(async () => (await api.call("sessions.get", { id: ids.ask })).status === "waiting_permission", 20_000, "approval");
      await sleep(800);
    });
    await run("palette", () => store("setPaletteOpen(true)"), () => store("setPaletteOpen(false)"));
    await run("whats-new", () => store(`openSheet({ kind: "whats-new" })`), escape);
    await run("new-space-sheet", () => store(`openSheet({ kind: "new-space" })`), escape);
    await run("toast", () => store(`toast({ text: "Removed notes.md.", action: { label: "Undo", run: () => {} } })`));
    await run("viewer", () => store(`openViewer({ files: [{ path: ${JSON.stringify(pngFile)}, mime: "image/png", name: "board.png" }], index: 0 })`), () => store("closeViewer()"));
  }
  if (part === "session") return;
  await run("side-documents", async () => { await openSession(ids.prose); await store("openDocuments()"); await sleep(900); });
  await run("side-terminal", async () => { await store("newTerminal()"); await sleep(1200); });
  await run("side-browser", async () => { await store("newBrowser()"); await sleep(1200); });
  await run("side-agents", async () => { await store(`openAgentsTab(${JSON.stringify(ids.prose)})`); await sleep(900); });
  if (ids.env) await run("diff", async () => { await store(`openDiff(${JSON.stringify(ids.env)})`); await sleep(1200); });
  for (const tab of ["general", "appearance", "keys", "notifications", "dictation", "devices", "engines", "usage", "ram", "signins", "permissions", "computer-use", "import", "archived", "storage"]) {
    await run(`settings-${tab}`, async () => { await store(`openSettingsPage(${JSON.stringify(tab)})`); await sleep(600); });
  }
  await store("closePageOverlay()").catch(() => {});
  for (const kind of ["library-page", "connections-page", "schedules-page", "you-page", "profile-page"]) {
    await run(kind, async () => { await store(`openDestinationPage(${JSON.stringify(kind)})`); await sleep(900); }, () => store("closePageOverlay()"));
  }
  for (const tab of ["general", "team", "memory", "skills", "connections", "sessions", "worktrees", "tasks"]) {
    await run(`space-${tab}`, async () => { await store(`openSpacePage(${JSON.stringify(ids.space)}, ${JSON.stringify(tab)})`); await sleep(700); }, () => store("closePageOverlay()"));
  }
}

try {
  await emulate();
  await main.eval(`require("electron").BrowserWindow.getAllWindows()[0].setSize(${W}, ${H})`);
  await setupLiveSpace(page, "Atlas");
  await emulate();
  await measure("ready");
  const api = rpc(app.ports.server, await daemonToken(app.home));
  await api.ready;
  for (const [key, value] of Object.entries(LOOK)) await api.call("settings.set", { key, value });
  await ev(`window.realm.motion.set("off")`).catch(() => {});
  const spaces = await api.call("spaces.list", {});
  const space = spaces.find((s) => s.name === "Atlas") ?? spaces[0];
  const make = async (title) => (await api.call("sessions.create", { spaceId: space.id, agentKind: "claude", model: "claude-opus-5-5", permissionMode: "default", title })).session;
  const prose = await make("Write the invites migration");
  await api.call("sessions.send", { id: prose.id, text: "CC prose", attachments: [], mentions: [] });
  await until(async () => (await api.call("sessions.get", { id: prose.id })).status === "idle", 30_000, "prose reply");
  const long = await make("Refactor the queue");
  const ask = await make("Run the server tests");
  await page.send("Page.reload", {});
  await until(() => ev(`!!document.querySelector('.app')`), 30_000, "app after reload");
  await emulate();
  const ids = { space: space.id, prose: prose.id, long: long.id, ask: ask.id, env: prose.environmentId ?? null };

  const PARTS = (process.env.LIVE_PARTS ?? "session,panes").split(",");
  for (const [part, m] of [["session", "light"], ["session", "dark"], ["panes", "light"], ["panes", "dark"]].filter(([p]) => PARTS.includes(p))) {
    mode = m;
    await api.call("settings.set", { key: "ui.theme", value: m });
    await until(() => ev(`document.documentElement.dataset.mode === ${JSON.stringify(m)}`), 10_000, `${m} mode`);
    await sleep(800);
    await surfaces(api, ids, part);
    // The long turn and the approval are spent: fresh sessions for the dark pass.
    if (part === "session" && m === "light") {
      await api.call("sessions.respondPermission", { id: ids.ask, requestId: (await api.call("sessions.events", { id: ids.ask, afterSeq: 0, limit: 2000 }))
        .find((e) => e.event.type === "permission_request")?.event.payload.requestId, decision: "deny" }).catch(() => {});
      ids.long = (await make("Refactor the queue again")).id;
      ids.ask = (await make("Run the server tests again")).id;
      await sleep(1000);
    }
  }
  api.close();
  const open = flagged.filter((f) => !f.allowed);
  console.log(`DONE ${pairs.length} pairs, ${flagged.length} flagged, ${open.length} not allowed`);
  if (open.length) process.exitCode = 1;
} catch (err) {
  console.log("FAILED", String(err?.stack ?? err));
  await app.screenshot(path.join(OUT, `${TAG}-failure.png`)).catch(() => {});
  process.exitCode = 2;
} finally {
  await app.stop();
  fs.rmSync(fakeHome, { recursive: true, force: true });
  fs.rmSync(scratchDir, { recursive: true, force: true });
}
