/**
 * Live check and captures for hover: every surface the hover audit changed, at rest and under the
 * pointer, in light and dark.
 *
 *   pnpm build && node apps/desktop/scripts/hover-audit-live.mjs
 *
 * Boots the built app quietly on a scratch home with the scripted agent standing in for Claude. Hover
 * is forced through CDP (CSS.forcePseudoState) on the element itself and cleared on the same node, so
 * no real pointer is needed and nothing else lights. The model picker's rows are lit by the pointer
 * itself (the row under it is marked by script, not by :hover), so that one is a real mouse move.
 * Each hovered surface is measured: its fill must change, and it must take no shadow, outline or new
 * border. Rows go to results.json and the PNGs beside it, in LIVE_OUT_DIR / LIVE_OUT.
 */
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { daemonToken, tokenProtocols } from "./lib/daemon-token.mjs";
import { launchLiveApp, sleep, until } from "./lib/live-app.mjs";
import { setupLiveSpace } from "./lib/onboarding.mjs";

const OUT = process.env.LIVE_OUT_DIR ?? process.env.LIVE_OUT ?? path.join(os.tmpdir(), "realm-hover-audit-live");
fs.mkdirSync(OUT, { recursive: true });
const TITLE = "Search migration";

const rows = [];
const row = (name, pass, observed) => {
  rows.push({ name, pass, observed });
  if (!pass) process.exitCode = 1;
  console.log(`${pass ? "PASS" : "FAIL"} ${name} ${JSON.stringify(observed)}`);
  fs.writeFileSync(path.join(OUT, "results.json"), JSON.stringify(rows, null, 2));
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

const scratch = fs.mkdtempSync(path.join(os.tmpdir(), "realm-hover-audit-script-"));
const script = path.join(scratch, "script.json");
fs.writeFileSync(script, JSON.stringify([
  { on: "Plan the search migration", emit: [{ kind: "text", text: "Three steps: copy the rows into SQLite, run both stores side by side, then switch reads over." }] },
]));
const files = path.join(scratch, "files");
fs.mkdirSync(files);
fs.writeFileSync(path.join(files, "migration-notes.md"), "# Migration notes\n\nCopy titles first, then bodies.\n");
fs.writeFileSync(path.join(files, "row-counts.csv"), "table,rows\ntitles,1200\nbodies,1180\n");

const app = await launchLiveApp({
  name: "hover-audit",
  env: { REALM_FAKE_STANDS_IN: "claude,codex", REALM_FAKE_SCRIPT: script },
  args: ["--disable-backgrounding-occluded-windows", "--disable-renderer-backgrounding", "--disable-background-timer-throttling"],
});
const page = app.page;

const mouse = async (type, x, y, extra = {}) => page.send("Input.dispatchMouseEvent", { type, x, y, ...extra });
let parkAt = [720, 330];
const park = async () => { await mouse("mouseMoved", ...parkAt); await sleep(400); };
const clickAt = async (r) => {
  const x = r.x + r.width / 2, y = r.y + r.height / 2;
  await mouse("mouseMoved", x, y);
  await mouse("mousePressed", x, y, { button: "left", clickCount: 1 });
  await mouse("mouseReleased", x, y, { button: "left", clickCount: 1 });
};

/** Only what is drawn counts: panes switched away from stay mounted and hidden. */
const VISIBLE = (sel) => `[...document.querySelectorAll(${JSON.stringify(sel)})].find((e) => e.checkVisibility({ opacityProperty: true, visibilityProperty: true }) && e.getBoundingClientRect().width > 0)`;
const rectOf = (expr) => page.eval(`(() => { const e = ${expr}; if (!e) return null; const r = e.getBoundingClientRect(); return { x: r.x, y: r.y, width: r.width, height: r.height }; })()`);
const around = (r, left, top, right = left, bottom = top) => {
  const x = Math.max(0, r.x - left), y = Math.max(0, r.y - top);
  return { x, y, width: Math.min(1440 - x, r.x + r.width + right - x), height: Math.min(900 - y, r.y + r.height + bottom - y) };
};

/** The window's material is not in the DOM, so the root is painted with a plain ground for the capture. */
async function shot(file, clip) {
  await page.eval(`(() => { const r = document.documentElement; r.style.background = r.dataset.mode === "light" ? "#e9e9ec" : "#17181b"; return true; })()`);
  await app.screenshot(path.join(OUT, file), clip);
  await page.eval(`(() => { document.documentElement.style.background = ""; return true; })()`);
  console.log(`SHOT ${file}`);
}

/** Forces :hover on each element the expressions name, through the DOM node ids CDP hands back. The
 *  returned function clears it on those same nodes, before any other document read renumbers them. */
let probe = 0;
async function forceHover(...exprs) {
  const tags = [];
  for (const expr of exprs) {
    const tag = `p${++probe}`;
    const ok = await page.eval(`(() => { const e = ${expr}; if (!e) return false; e.setAttribute("data-hover-probe", ${JSON.stringify(tag)}); return true; })()`);
    if (!ok) throw new Error(`nothing to hover for ${expr}`);
    tags.push(tag);
  }
  const { root } = await page.send("DOM.getDocument", { depth: 0 });
  const ids = [];
  for (const tag of tags) {
    const { nodeId } = await page.send("DOM.querySelector", { nodeId: root.nodeId, selector: `[data-hover-probe="${tag}"]` });
    await page.send("CSS.forcePseudoState", { nodeId, forcedPseudoClasses: ["hover"] });
    ids.push(nodeId);
  }
  await sleep(350);
  return async () => {
    for (const nodeId of ids) await page.send("CSS.forcePseudoState", { nodeId, forcedPseudoClasses: [] });
    await page.eval(`(() => { document.querySelectorAll("[data-hover-probe]").forEach((e) => e.removeAttribute("data-hover-probe")); return true; })()`);
    await sleep(350);
  };
}

/** What a hover may and may not change: the fill (its own, or a layer's), never an edge. */
const look = (expr, pseudo = null) => page.eval(`(() => { const e = ${expr}; if (!e) return null; const s = getComputedStyle(e), p = ${pseudo ? `getComputedStyle(e, ${JSON.stringify(pseudo)})` : "null"};
  return { background: s.backgroundColor, fill: s.getPropertyValue("--fill").trim(), boxShadow: s.boxShadow, outline: s.outlineStyle === "none" ? "none" : s.outlineStyle + " " + s.outlineWidth,
    border: s.borderTopWidth + " " + s.borderTopStyle, transform: s.transform,
    layer: p ? { background: p.backgroundColor, opacity: p.opacity } : null }; })()`);

function judge(name, rest, hovered) {
  const lit = rest.background !== hovered.background || rest.fill !== hovered.fill || (hovered.layer && hovered.layer.opacity !== rest.layer?.opacity);
  const flat = hovered.boxShadow === "none" && hovered.outline === "none" && hovered.border === rest.border && hovered.transform === rest.transform;
  row(name, Boolean(lit && flat), { rest, hovered });
}

/** One surface at rest and hovered: two captures and a row. */
async function hoverPair(mode, slug, label, expr, { pad = [40, 14], pseudo = null, also = [] } = {}) {
  await park();
  // What only shows while its row is pointed at (a row's ⋯) is measured, and shown at rest, inside a hovered row.
  const clearAlso = also.length ? await forceHover(...also) : null;
  const r = await rectOf(expr);
  if (!r || r.width === 0) throw new Error(`${label} is not on screen`);
  const clip = around(r, pad[0], pad[1]);
  const rest = await look(expr, pseudo);
  await shot(`${mode}-${slug}-rest.png`, clip);
  await clearAlso?.();
  const clear = await forceHover(...also, expr);
  const hovered = await look(expr, pseudo);
  await shot(`${mode}-${slug}-hover.png`, clip);
  await clear();
  judge(`${mode}: ${label} lightens under the pointer with no shadow, outline or border`, rest, hovered);
}

async function surface(name, fn) {
  try { await fn(); } catch (err) {
    row(name, false, String(err?.stack ?? err));
    await shot(`failure-${name.replace(/\W+/g, "-")}.png`).catch(() => {});
  }
}

const store = (expr) => `window.__hoverStore.getState().${expr}`;
const PANEL = `[...document.querySelectorAll('.panehost .panel')].find((p) => p.querySelector(':scope > .panel-bar .panel-title')?.textContent === ${JSON.stringify(TITLE)})`;
const inSession = (sel) => `[...(${PANEL}?.querySelectorAll(${JSON.stringify(sel)}) ?? [])].find((e) => e.checkVisibility({ opacityProperty: true, visibilityProperty: true }) && e.getBoundingClientRect().width > 0)`;
const CHIP = inSession('.composer button[aria-label="Model"]');

try {
  await setupLiveSpace(page, "Realm");
  // The first-run sidebar stays until the window is drawn again.
  await page.eval("location.reload()").catch(() => {});
  await until(() => page.eval(`!!document.querySelector(".sb-list") && !document.querySelector(".onboarding")`).catch(() => false), 20_000, "the ordinary sidebar");
  await page.send("Emulation.setDeviceMetricsOverride", { width: 1440, height: 900, deviceScaleFactor: 2, mobile: false });
  await page.send("Emulation.setFocusEmulationEnabled", { enabled: true });
  await page.send("Emulation.setEmulatedMedia", { features: [{ name: "prefers-reduced-transparency", value: "no-preference" }] });
  await page.send("DOM.enable");
  await page.send("CSS.enable");
  await page.eval(`(() => { const r = document.documentElement; r.removeAttribute("data-window-inactive");
    new MutationObserver(() => r.hasAttribute("data-window-inactive") && r.removeAttribute("data-window-inactive")).observe(r, { attributes: true, attributeFilter: ["data-window-inactive"] }); return true; })()`);
  // The renderer's store: the value of the provider at React's root.
  const found = await page.eval(`(() => { const root = document.getElementById('root'); const key = Object.keys(root).find((k) => k.startsWith('__reactContainer$'));
    const stack = [root[key]]; while (stack.length) { const f = stack.pop(); if (!f) continue; const v = f.memoizedProps?.value;
      if (v && typeof v.getState === 'function' && typeof v.getState().openDocuments === 'function') { window.__hoverStore = v; return true; }
      if (f.child) stack.push(f.child); if (f.sibling) stack.push(f.sibling); } return false; })()`);
  if (!found) throw new Error("no store under React's root");

  const api = rpc(app.ports.server, await daemonToken(app.home));
  await api.ready;
  const [space] = await api.call("spaces.list", {});
  const [profile] = await api.call("profiles.list", {});
  await api.call("agents.probe", { force: false });
  await api.call("library.add", { profileId: profile.id, paths: [path.join(files, "migration-notes.md"), path.join(files, "row-counts.csv")] });

  const { session } = await api.call("sessions.create", { spaceId: space.id, agentKind: "claude", model: "claude-opus-5-5", title: TITLE, permissionMode: "default" });
  const openRow = async () => {
    await until(() => page.eval(`(() => { const r = [...document.querySelectorAll('.item-list .item-row')].find((b) => b.textContent.includes(${JSON.stringify(TITLE)})); if (!r) return false; r.click(); return true; })()`), 20_000, "the session row");
    await until(() => page.eval(`!!(${CHIP})`), 20_000, "the session's prompter");
    await sleep(800);
  };
  await openRow();
  await api.call("sessions.send", { id: session.id, text: "Plan the search migration.", attachments: [], mentions: [] });
  await until(() => page.eval(`/switch reads over/.test(document.body.textContent)`), 30_000, "the reply");

  // A side pane holding two tabs, the documents and a terminal, so its strip has a tab and its ×.
  const env = await page.eval(store(`sessions[${JSON.stringify(session.id)}]?.environmentId ?? null`));
  await page.eval(`(${store(`openDocuments(${JSON.stringify(env)}, null, { sessionId: ${JSON.stringify(session.id)} })`)}, true)`);
  const sideLeaf = await until(() => page.eval(`(() => { const walk = (n) => n.type === 'leaf' ? (n.tabs ? n.id : null) : n.children.map(walk).find(Boolean) ?? null; return walk(${store("layout")}); })()`), 10_000, "the side pane");
  await page.eval(`(${store(`newTerminal(${JSON.stringify(sideLeaf)})`)}, true)`);
  await until(() => page.eval(`document.querySelectorAll('[data-leaf-id="${sideLeaf}"] .pane-tab').length >= 2`), 10_000, "two tabs in the side pane").catch(() => null);
  await sleep(800);
  const SIDE = (sel) => VISIBLE(`[data-leaf-id="${sideLeaf}"] ${sel}`);

  for (const mode of ["light", "dark"]) {
    await api.call("settings.set", { key: "ui.theme", value: mode });
    await until(() => page.eval(`document.documentElement.dataset.mode === ${JSON.stringify(mode)}`), 10_000, `${mode} mode`);
    await sleep(500);

    await surface(`${mode} top strip icon button`, () => hoverPair(mode, "top-strip-button", "the top strip's icon button", SIDE(".panel-bar .panel-actions .icon-btn"), { pad: [60, 12] }));
    await surface(`${mode} tab close`, () => hoverPair(mode, "tab-close", "a tab's ×", SIDE(".pane-tab[data-active] .pane-tab-close"), { pad: [120, 12, 20], pseudo: "::before" }));
    await surface(`${mode} device chip`, () => hoverPair(mode, "device-chip", "the device chip", inSession(".composer-understrip .strip-machine"), { pad: [24, 12, 120] }));
    await surface(`${mode} prompter add`, () => hoverPair(mode, "prompter-add", "the prompter's +", inSession('.composer .composer-attach[aria-label="Add"]'), { pad: [24, 14, 160] }));
    await surface(`${mode} prompter mic`, () => hoverPair(mode, "prompter-mic", "the prompter's mic", inSession(".composer .composer-dictate"), { pad: [160, 14, 60] }));
    await surface(`${mode} model chip`, () => hoverPair(mode, "model-chip", "the model chip", CHIP, { pad: [120, 14, 60] }));

    await surface(`${mode} model picker row`, async () => {
      await clickAt(await rectOf(CHIP));
      await until(() => page.eval(`(() => { const p = document.querySelector('.model-picker'); return !!p && getComputedStyle(p).visibility === 'visible'; })()`), 8_000, "the picker");
      await mouse("mouseMoved", 1400, 60);
      await sleep(600);
      // The row's description tooltip would cover the rows beneath it.
      await page.eval(`(() => { const st = document.createElement("style"); st.id = "hover-no-tooltip"; st.textContent = ".tooltip { display: none !important; }"; document.head.append(st); return true; })()`);
      const ROW = `[...document.querySelectorAll('.model-picker .mp-row')].filter((r) => r.getAttribute('aria-selected') !== 'true')[1]`;
      const clip = around(await rectOf(`document.querySelector('.model-picker')`), 16, 16);
      const rest = await look(ROW);
      await shot(`${mode}-picker-row-rest.png`, clip);
      const r = await rectOf(ROW);
      await mouse("mouseMoved", r.x + 40, r.y + r.height / 2);
      await sleep(500);
      const hovered = await look(ROW);
      const ways = await page.eval(`(() => { const w = (${ROW}).querySelector('.mp-way[aria-pressed="true"]'); if (!w) return null; const s = getComputedStyle(w); return { background: s.backgroundColor, boxShadow: s.boxShadow }; })()`);
      await shot(`${mode}-picker-row-hover.png`, clip);
      judge(`${mode}: a picker row lightens under the pointer with no shadow, outline or border`, rest, hovered);
      await page.eval(`(document.getElementById("hover-no-tooltip")?.remove(), true)`);
      if (ways) row(`${mode}: the hovered row's lit route is a plain fill`, ways.boxShadow === "none", ways);
      await page.send("Input.dispatchKeyEvent", { type: "rawKeyDown", key: "Escape", code: "Escape", windowsVirtualKeyCode: 27 });
      await page.send("Input.dispatchKeyEvent", { type: "keyUp", key: "Escape", code: "Escape", windowsVirtualKeyCode: 27 });
      await until(() => page.eval(`!document.querySelector('.model-picker')`), 5_000, "the picker closed");
      await page.eval(`(document.activeElement?.blur(), true)`);
    });

    await surface(`${mode} library`, async () => {
      await page.eval(`(document.querySelector('.app-rail .rail-btn[aria-label^="Library"]')?.click(), true)`);
      await until(() => page.eval(`!!document.querySelector('.libpage [data-entry]')`), 15_000, "the Library's files");
      await page.eval(`(document.querySelector('.library-view .v-list')?.click(), true)`);
      await until(() => page.eval(`!!document.querySelector('.libpage .li[data-entry]')`), 10_000, "the Library's rows");
      parkAt = [1300, 820];
      await sleep(800);
      const ITEM = `document.querySelector('.libpage .li[data-entry]')`;
      await hoverPair(mode, "library-item", "a Library item", ITEM, { pad: [12, 12] });
      await hoverPair(mode, "library-more", "a Library item's ⋯", `(${ITEM})?.querySelector('.library-row-more:not(.attach)')`, { pad: [160, 14, 24], also: [ITEM] });
      parkAt = [720, 330];
      await park();
      await page.send("Input.dispatchKeyEvent", { type: "rawKeyDown", key: "Escape", code: "Escape", windowsVirtualKeyCode: 27 });
      await page.send("Input.dispatchKeyEvent", { type: "keyUp", key: "Escape", code: "Escape", windowsVirtualKeyCode: 27 });
      await until(() => page.eval(`!document.querySelector('.libpage')`), 5_000, "the Library put away");
      await openRow();
    });
  }
  api.close();
} catch (err) {
  row("the check ran to its end", false, String(err?.stack ?? err));
  await shot("failure.png").catch(() => {});
} finally {
  await app.stop();
  fs.rmSync(scratch, { recursive: true, force: true });
}
