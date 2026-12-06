/**
 * Live check and captures for flat controls (12-05): no field, button, chip, tab or segment blurs what
 * is behind it, lights its own top edge or casts a fall.
 *
 *   pnpm build && node apps/desktop/scripts/flat-controls-live.mjs
 *
 * Boots the built app quietly on a scratch home with the scripted agent standing in for Claude, and in
 * light and dark captures each surface that carries controls: first run's agent step, the prompter, the
 * model picker, the side pane's tab strip, a reply's file cards, the Documents tab with its row of
 * open files, the browser's new tab, the Library's search and a grid tile's button, Connections,
 * What's new and the terminal view. Beside each capture a row reads the computed style of the
 * controls on it: a control passes when its box-shadow has no inset light and no fall and it has no
 * backdrop filter. The Documents strip and its row are also read for an opaque ground. Rows go to results.json and the PNGs beside
 * it, in LIVE_OUT_DIR / LIVE_OUT.
 */
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { daemonToken, tokenProtocols } from "./lib/daemon-token.mjs";
import { launchLiveApp, sleep, until } from "./lib/live-app.mjs";
import { advanceSetup, setupLiveSpace, waitForSetup } from "./lib/onboarding.mjs";
import { openSideTool } from "./lib/side-tools.mjs";

const OUT = process.env.LIVE_OUT_DIR ?? process.env.LIVE_OUT ?? path.join(os.tmpdir(), "realm-flat-controls-live");
fs.mkdirSync(OUT, { recursive: true });

const SPACE = "Sandbox";
const TITLE = "Search migration";
const W = 1440, H = 900;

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

const scratch = fs.mkdtempSync(path.join(os.tmpdir(), "realm-flat-controls-script-"));
const files = path.join(scratch, "files");
fs.mkdirSync(files);
fs.writeFileSync(path.join(files, "migration-notes.md"), "# Migration notes\n\nCopy titles first, then bodies.\n");
fs.writeFileSync(path.join(files, "row-counts.csv"), "table,rows\ntitles,1200\nbodies,1180\n");
// One blue pixel, so a card has a picture thumbnail to draw (the lit edge was on the thumbnail).
fs.writeFileSync(path.join(files, "schema-sketch.png"), Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==", "base64"));
const script = path.join(scratch, "script.json");
const cards = ["row-counts.csv", "schema-sketch.png"].map((f) => path.join(files, f)).join("\n");
fs.writeFileSync(script, JSON.stringify([
  { on: "Plan the search migration", emit: [{ kind: "text", text: `Three steps: copy the rows into SQLite, run both stores side by side, then switch reads over.\n\n\`\`\`realm-file\n${cards}\n\`\`\`\n` }] },
]));

const app = await launchLiveApp({
  name: "flat-controls", inspect: true, timeoutMs: 60_000,
  env: { REALM_FAKE_STANDS_IN: "claude,codex", REALM_FAKE_SCRIPT: script, REALM_HTML_MENUS: "1" },
  args: ["--disable-renderer-backgrounding", "--disable-background-timer-throttling", "--disable-backgrounding-occluded-windows"],
});
const { page, main } = app;
const ev = (expr) => page.eval(expr);

const VISIBLE = (sel) => `[...document.querySelectorAll(${JSON.stringify(sel)})].find((e) => e.checkVisibility({ opacityProperty: true, visibilityProperty: true }) && e.getBoundingClientRect().width > 0)`;
const rectOf = (expr) => ev(`(() => { const e = ${expr}; if (!e) return null; const r = e.getBoundingClientRect(); return { x: r.x, y: r.y, width: r.width, height: r.height }; })()`);
const around = (r, pad) => {
  const x = Math.max(0, Math.floor(r.x - pad)), y = Math.max(0, Math.floor(r.y - pad));
  return { x, y, width: Math.min(W - x, Math.ceil(r.x + r.width + pad) - x), height: Math.min(H - y, Math.ceil(r.y + r.height + pad) - y) };
};
const STORE = `(() => { const el = document.querySelector('.app'); const k = Object.keys(el).find((x) => x.startsWith('__reactFiber$'));
  for (let f = el[k]; f; f = f.return) { const v = f.memoizedProps?.value; if (v && typeof v.getState === 'function') return v; } return null; })()`;

/** Stills are posted: any address reads as the stub's, and a Mac's owner comes off its name. */
const stub = () => ev(`(() => { const w = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
  for (let n; (n = w.nextNode());) n.nodeValue = n.nodeValue.replace(/[\\w.+-]+@[\\w-]+(?:\\.[\\w-]+)+/g, "ada@example.com").replace(/^[^\\n]*?[\\u2019']s (?:MacBook(?: Pro| Air)?|Mac(?: mini| Studio| Pro)?)$/, "MacBook Pro");
  return true; })()`);

/** The window's material is not in the DOM, so the root is painted with a plain ground for the capture. */
async function shot(file, clip) {
  await stub();
  await ev(`(() => { const r = document.documentElement; r.style.background = r.dataset.mode === "light" ? "#e9e9ec" : "#17181b"; return true; })()`);
  await app.screenshot(path.join(OUT, file), clip);
  await ev(`(() => { document.documentElement.style.background = ""; return true; })()`);
  console.log(`SHOT ${file}`);
}

/** Forces :hover on one element through the node id CDP hands back, and clears it on the same node. */
async function forceHover(expr) {
  const ok = await ev(`(() => { const e = ${expr}; if (!e) return false; e.setAttribute("data-flat-probe", ""); return true; })()`);
  if (!ok) throw new Error(`nothing to hover for ${expr}`);
  const { root } = await page.send("DOM.getDocument", { depth: 0 });
  const { nodeId } = await page.send("DOM.querySelector", { nodeId: root.nodeId, selector: "[data-flat-probe]" });
  await page.send("CSS.forcePseudoState", { nodeId, forcedPseudoClasses: ["hover"] });
  await sleep(300);
  return async () => {
    await page.send("CSS.forcePseudoState", { nodeId, forcedPseudoClasses: [] });
    await ev(`(() => { document.querySelectorAll("[data-flat-probe]").forEach((e) => e.removeAttribute("data-flat-probe")); return true; })()`);
  };
}

/** Each visible control under `scope` matching `sel`: its shadow and backdrop filter, and whether that
 *  is flat. A shadow layer is glass when it is inset and light, and raised when it falls (offset down
 *  or blurred) outside the box; a zero ring such as a focus ring is neither. */
const controlsIn = (scope, sel) => ev(`(() => {
  const root = ${scope}; if (!root) return null;
  const layers = (s) => s === "none" ? [] : s.split(/,(?![^(]*\\))/).map((l) => l.trim());
  const light = (l) => { const m = /rgba?\\(([\\d.]+),\\s*([\\d.]+),\\s*([\\d.]+)(?:,\\s*([\\d.]+))?\\)/.exec(l); return !!m && +m[1] > 200 && +m[2] > 200 && +m[3] > 200 && (m[4] === undefined || +m[4] > 0); };
  const falls = (l) => { if (/inset/.test(l)) return false; const n = l.replace(/rgba?\\([^)]*\\)/g, "").match(/-?[\\d.]+/g)?.map(Number) ?? []; return (n[1] ?? 0) !== 0 || (n[2] ?? 0) !== 0; };
  return [...root.querySelectorAll(${JSON.stringify(sel)})].filter((e) => e.checkVisibility({ opacityProperty: true, visibilityProperty: true }) && e.getBoundingClientRect().width > 0).slice(0, 12).map((e) => {
    const s = getComputedStyle(e), shadow = s.boxShadow, blur = s.backdropFilter || "none";
    const glassy = layers(shadow).filter((l) => (/inset/.test(l) && light(l)) || falls(l));
    return { control: (e.getAttribute("aria-label") || e.textContent.trim().slice(0, 24) || e.className.toString().slice(0, 40)), cls: e.className.toString().slice(0, 60), boxShadow: shadow.slice(0, 160), backdropFilter: blur, flat: glassy.length === 0 && blur === "none" };
  });
})()`);

/** The alpha of the ground an element computes: 1 is a surface the window cannot show through. */
const groundAlpha = (expr) => ev(`(() => { const e = ${expr}; if (!e) return null; const c = getComputedStyle(e).backgroundColor;
  const m = /\\/\\s*([\\d.]+)(%?)\\s*\\)$/.exec(c) ?? /^rgba\\([^,]+,[^,]+,[^,]+,\\s*([\\d.]+)()\\)$/.exec(c);
  return { backgroundColor: c, alpha: c === "transparent" ? 0 : m ? Number(m[1]) / (m[2] ? 100 : 1) : 1 }; })()`);

async function judge(mode, label, scope, sel) {
  const found = await controlsIn(scope, sel);
  row(`${mode}: ${label}: every control is flat (no inset light, no fall, no backdrop filter)`, Array.isArray(found) && found.length > 0 && found.every((c) => c.flat), found);
}

async function surface(name, fn) {
  try { await fn(); } catch (err) {
    row(name, false, String(err?.stack ?? err));
    await shot(`failure-${name.replace(/\W+/g, "-")}.png`).catch(() => {});
  }
}

const theme = async (api, mode) => {
  await api.call("settings.set", { key: "ui.theme", value: mode });
  await until(() => ev(`document.documentElement.dataset.mode === ${JSON.stringify(mode)}`), 10_000, `${mode} mode`);
  await sleep(500);
};

try {
  await page.send("Emulation.setFocusEmulationEnabled", { enabled: true });
  await main.eval(`require("electron").BrowserWindow.getAllWindows()[0].setSize(${W}, ${H})`);
  await page.send("Emulation.setDeviceMetricsOverride", { width: W, height: H, deviceScaleFactor: 2, mobile: false });
  // CI's runners have Reduce Transparency on, which takes every blur away; these are of a Mac with it off.
  await page.send("Emulation.setEmulatedMedia", { features: [{ name: "prefers-reduced-transparency", value: "no-preference" }] });
  await page.send("DOM.enable");
  await page.send("CSS.enable");

  const api = rpc(app.ports.server, await daemonToken(app.home));
  await api.ready;

  // ── First run: the agent step, with its cards and buttons ──
  await advanceSetup(page, "welcome");
  await waitForSetup(page, "agent");
  for (const mode of ["light", "dark"]) {
    await surface(`${mode} onboarding`, async () => {
      await theme(api, mode);
      await shot(`${mode}-onboarding.png`);
      await judge(mode, "first run's agent step", `document.querySelector(".onboarding")`, "button, .ob-btn, input:not([type=radio]):not([type=checkbox])");
    });
  }
  await advanceSetup(page, "agent");
  await waitForSetup(page, "space");
  await ev(`(() => { const input = document.querySelector('.onboarding #onboarding-space-name');
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value").set.call(input, ${JSON.stringify(SPACE)});
    input.dispatchEvent(new Event("input", { bubbles: true })); return true; })()`);
  for (const step of ["space", "appearance", "extras"]) await advanceSetup(page, step);
  await until(() => ev(`!!document.querySelector('[data-onboarding-ready] textarea')`), 30_000, "first composer");
  await page.send("Page.reload");
  await sleep(1000);
  await until(() => ev(`!!document.querySelector("textarea") && !document.querySelector(".onboarding")`), 30_000, "the window after a reload");
  await page.send("Emulation.setDeviceMetricsOverride", { width: W, height: H, deviceScaleFactor: 2, mobile: false });
  await page.send("Emulation.setFocusEmulationEnabled", { enabled: true });
  await page.send("Emulation.setEmulatedMedia", { features: [{ name: "prefers-reduced-transparency", value: "no-preference" }] });

  // ── A session with a turn, and a side pane holding the documents and a terminal ──
  const [space] = await api.call("spaces.list", {});
  const [profile] = await api.call("profiles.list", {});
  await api.call("agents.probe", { force: false });
  await api.call("library.add", { profileId: profile.id, paths: [path.join(files, "migration-notes.md"), path.join(files, "row-counts.csv")] });
  const { session } = await api.call("sessions.create", { spaceId: space.id, agentKind: "claude", model: "claude-opus-5-5", title: TITLE, permissionMode: "default" });
  const PANEL = `[...document.querySelectorAll('.panehost .panel')].find((p) => p.querySelector(':scope > .panel-bar .panel-title')?.textContent === ${JSON.stringify(TITLE)})`;
  const inSession = (sel) => `[...(${PANEL}?.querySelectorAll(${JSON.stringify(sel)}) ?? [])].find((e) => e.checkVisibility({ opacityProperty: true, visibilityProperty: true }) && e.getBoundingClientRect().width > 0)`;
  const CHIP = inSession('.composer button[aria-label="Model"]');
  const openSession = async () => {
    await until(() => ev(`(() => { const r = [...document.querySelectorAll('.item-list .item-row')].find((b) => b.textContent.includes(${JSON.stringify(TITLE)})); if (!r) return false; r.click(); return true; })()`), 20_000, "the session row");
    await until(() => ev(`!!(${CHIP})`), 20_000, "the session's prompter");
    await sleep(800);
  };
  await openSession();
  await api.call("sessions.send", { id: session.id, text: "Plan the search migration.", attachments: [], mentions: [] });
  await until(() => ev(`!!${PANEL}?.textContent.includes("Three steps")`), 20_000, "the scripted reply").catch(() => null);
  const env = await ev(`${STORE}.getState().sessions[${JSON.stringify(session.id)}]?.environmentId ?? null`);
  await ev(`(${STORE}.getState().openDocuments(${JSON.stringify(env)}, null, { sessionId: ${JSON.stringify(session.id)} }), true)`);
  const sideLeaf = await until(() => ev(`(() => { const walk = (n) => n.type === 'leaf' ? (n.tabs ? n.id : null) : n.children.map(walk).find(Boolean) ?? null; return walk(${STORE}.getState().layout); })()`), 10_000, "the side pane");
  await ev(`(${STORE}.getState().newTerminal(${JSON.stringify(sideLeaf)}), true)`);
  await sleep(1000);
  const SIDE = `document.querySelector('[data-leaf-id="${sideLeaf}"]')`;

  for (const mode of ["light", "dark"]) {
    await theme(api, mode);

    await surface(`${mode} prompter`, async () => {
      const dock = await rectOf(inSession(".composer-dock"));
      await shot(`${mode}-prompter.png`, around(dock, 16));
      await judge(mode, "the prompter's controls", inSession(".composer-dock"), "button");
    });

    await surface(`${mode} pane tabs`, async () => {
      const strip = await rectOf(`${SIDE}?.querySelector(".pane-tabs")`);
      if (!strip) throw new Error("no tab strip in the side pane");
      await shot(`${mode}-pane-tabs.png`, around(strip, 10));
      await judge(mode, "the side pane's tabs and buttons", `${SIDE}?.querySelector(".pane-tabs")`, ".pane-tab, button");
    });

    await surface(`${mode} model picker`, async () => {
      await ev(`(${CHIP}).click(), true`);
      await until(() => ev(`!!document.querySelector(".model-picker")`), 5_000, "the model picker");
      await sleep(400);
      const picker = await rectOf(`document.querySelector(".model-picker")`);
      const chip = await rectOf(CHIP);
      const x = Math.min(picker.x, chip.x), y = Math.min(picker.y, chip.y);
      await shot(`${mode}-model-picker.png`, around({ x, y, width: Math.max(picker.x + picker.width, chip.x + chip.width) - x, height: Math.max(picker.y + picker.height, chip.y + chip.height) - y }, 16));
      await judge(mode, "the model picker's search and buttons", `document.querySelector(".model-picker")`, "button, input");
      await page.send("Input.dispatchKeyEvent", { type: "keyDown", key: "Escape", code: "Escape", windowsVirtualKeyCode: 27 });
      await page.send("Input.dispatchKeyEvent", { type: "keyUp", key: "Escape", code: "Escape", windowsVirtualKeyCode: 27 });
      await until(() => ev(`!document.querySelector(".model-picker")`), 5_000, "the picker closed");
    });
  }

  // ── A reply's file cards, and the Documents tab they open into, with its row of open files ──
  const CARDS = inSession(".fcs");
  const DOCS = `${SIDE}?.querySelector(".pane-slot:not([hidden]) .documents-pane")`;
  const docsUp = await (async () => {
    await until(() => ev(`!!(${CARDS})?.querySelector(".fc")`), 20_000, "the reply's file cards");
    await ev(`(() => { [...(${CARDS}).querySelectorAll(".fc")].find((c) => c.textContent.includes("row-counts"))?.click(); return true; })()`);
    await until(() => ev(`!!${DOCS}?.querySelector(".documents-tab:not(.documents-home-tab)")`), 20_000, "the file open in the Documents tab");
    await sleep(800);
    return true;
  })().catch(async (err) => { row("a reply's file card opens its file in the Documents tab", false, String(err?.stack ?? err)); await shot("failure-documents.png").catch(() => {}); return false; });
  for (const mode of docsUp ? ["light", "dark"] : []) {
    await theme(api, mode);

    await surface(`${mode} file cards`, async () => {
      const box = await rectOf(CARDS);
      await shot(`${mode}-file-cards.png`, around(box, 12));
      const thumb = await ev(`!!(${CARDS}).querySelector(".ft.thumb")`);
      row(`${mode}: a reply's picture card draws its thumbnail`, thumb, { thumb });
      await judge(mode, "a reply's file cards and their thumbnails", CARDS, ".fc, .fc .ft");
      const clear = await forceHover(`(${CARDS}).querySelector(".fc")`);
      await shot(`${mode}-file-cards-hover.png`, around(box, 12));
      await judge(mode, "a file card under the pointer", CARDS, ".fc, .fc .ft");
      await clear();
    });

    await surface(`${mode} documents tabs`, async () => {
      const bar = await rectOf(`${SIDE}?.querySelector(":scope > .panel-bar")`);
      const tabs = await rectOf(`${DOCS}?.querySelector(".documents-tabs")`);
      await shot(`${mode}-documents-tabs.png`, around({ x: bar.x, y: bar.y, width: bar.width, height: tabs.y + tabs.height - bar.y }, 0));
      for (const [label, expr] of [["the strip over the Documents tab", `${SIDE}?.querySelector(":scope > .panel-bar")`], ["the row of open files", `${DOCS}?.querySelector(".documents-tabs")`]]) {
        const ground = await groundAlpha(expr);
        row(`${mode}: ${label} stands on an opaque ground`, ground?.alpha === 1, ground);
      }
      await judge(mode, "the Documents strip's tabs and buttons", `${SIDE}?.querySelector(":scope > .panel-bar")`, ".pane-tab, button");
      await judge(mode, "the row of open files", `${DOCS}?.querySelector(".documents-tabs")`, ".documents-tab, button");
      const clear = await forceHover(`${DOCS}?.querySelector(".documents-tab:not([data-active])")`);
      await shot(`${mode}-documents-tabs-hover.png`, around({ x: bar.x, y: bar.y, width: bar.width, height: tabs.y + tabs.height - bar.y }, 0));
      await judge(mode, "a file's tab under the pointer", `${DOCS}?.querySelector(".documents-tabs")`, ".documents-tab");
      await clear();
    });
  }

  // ── The browser's new tab, in the side pane ──
  await openSideTool(page, TITLE, "New tab");
  await until(() => ev(`!!${VISIBLE(".new-tab")}`), 20_000, "the new tab page");
  await sleep(800);
  for (const mode of ["light", "dark"]) {
    await theme(api, mode);
    await surface(`${mode} browser`, async () => {
      const pane = await rectOf(`${VISIBLE(".new-tab")}.closest(".panel")`);
      await shot(`${mode}-browser.png`, around({ ...pane, height: Math.min(pane.height, 360) }, 0));
      await judge(mode, "the browser bar", `${VISIBLE(".new-tab")}.closest(".panel")`, ".browser-chrome button, .browser-chrome input, .pane-tab, .new-tab button");
    });
  }
  // ── Terminal view, raised and compact ──
  for (const style of ["raised", "compact"]) {
    await ev(`(async () => { const s = ${STORE}.getState(); await s.setSessionViewDefault("terminal"); await s.setTerminalPrompter(${JSON.stringify(style)}); return true; })()`);
    await until(() => ev(`!!${PANEL}?.querySelector(".terminal-prompter")`), 10_000, "the terminal view").catch(() => row(`the terminal view (${style}) came up`, false, null));
    await sleep(800);
    for (const mode of ["light", "dark"]) {
      await theme(api, mode);
      await surface(`${mode} terminal view ${style}`, async () => {
        const pane = await rectOf(PANEL);
        await shot(`${mode}-terminal-view-${style}.png`, around(pane, 0));
        await judge(mode, `the terminal view (${style} prompter)`, PANEL, "button, .pane-tab");
      });
    }
  }
  await ev(`(async () => { await ${STORE}.getState().setSessionViewDefault("chat"); return true; })()`);

  // ── The Library: its search and view switch, and a grid tile's button ──
  await ev(`(() => { document.querySelector('.app-rail .rail-btn[aria-label^="Library"]')?.click(); return true; })()`);
  await until(() => ev(`!!${VISIBLE(".libpage .desktop-search")}`), 15_000, "the Library");
  await ev(`(() => { document.querySelector('.libpage .library-view button[aria-label="Grid"]')?.click(); return true; })()`);
  await until(() => ev(`!!${VISIBLE(".library-items .gi")}`), 10_000, "the grid").catch(() => null);
  await sleep(600);
  for (const mode of ["light", "dark"]) {
    await theme(api, mode);
    await surface(`${mode} library`, async () => {
      const head = await rectOf(VISIBLE(".libpage .lp-head"));
      const tools = await rectOf(VISIBLE(".libpage .lp-tools"));
      await shot(`${mode}-library-search.png`, around({ x: head.x, y: head.y, width: Math.max(head.width, tools.width), height: tools.y + tools.height - head.y }, 8));
      await judge(mode, "the Library's search and buttons", VISIBLE(".libpage"), ".search-glass, .search-action, .library-add, .library-view button");
      // A tile under the pointer shows its ⋯; the ⋯ itself is then hovered.
      await ev(`(() => { ${VISIBLE(".library-items .gi")}.classList.add("hover"); return true; })()`);
      await sleep(200);
      const tile = await rectOf(VISIBLE(".library-items .gi"));
      await shot(`${mode}-library-tile.png`, around(tile, 12));
      await judge(mode, "a grid tile's button", VISIBLE(".library-items .gi"), ".glass-more");
      const clear = await forceHover(VISIBLE(".library-items .gi .glass-more"));
      await shot(`${mode}-library-tile-button-hover.png`, around(tile, 12));
      await judge(mode, "a grid tile's button under the pointer", VISIBLE(".library-items .gi"), ".glass-more");
      await clear();
      await ev(`(() => { document.querySelectorAll(".library-items .gi.hover").forEach((e) => e.classList.remove("hover")); return true; })()`);
    });
  }

  // ── Connections: the header's buttons and the search (a fresh home has no connection cards) ──
  await ev(`(() => { document.querySelector('.app-rail .rail-btn[aria-label^="Connections"]')?.click(); return true; })()`);
  await until(() => ev(`!!${VISIBLE(".cx-head .cx-btn")}`), 15_000, "Connections").catch(() => null);
  await sleep(600);
  for (const mode of ["light", "dark"]) {
    await theme(api, mode);
    await surface(`${mode} connections`, async () => {
      const head = await rectOf(`${VISIBLE(".cx-head .cx-btn")}?.closest(".cx-head")`);
      const tools = await rectOf(`document.querySelector(".cx .cx-tools")`);
      if (!head || !tools) throw new Error("no header or search on Connections");
      await shot(`${mode}-connections.png`, around({ x: head.x, y: head.y, width: head.width, height: tools.y + tools.height - head.y }, 16));
      await judge(mode, "Connections' buttons", `document.body`, ".cx-btn");
      await judge(mode, "Connections' search", `document.body`, ".cx-field");
    });
  }

  // ── What's new: the sheet and its buttons ──
  for (const mode of ["light", "dark"]) {
    await theme(api, mode);
    await surface(`${mode} whats new`, async () => {
      await ev(`(${STORE}.getState().openSheet({ kind: "whats-new" }), true)`);
      await until(() => ev(`!!document.querySelector(".wn")`), 5_000, "What's new");
      await sleep(800);
      const sheet = await rectOf(`document.querySelector(".wn")`);
      await shot(`${mode}-whats-new.png`, around(sheet, 16));
      await judge(mode, "What's new's buttons", `document.querySelector(".wn")`, "button");
      await ev(`(${STORE}.getState().closeSheet?.() ?? ${STORE}.getState().openSheet(null), true)`);
      await until(() => ev(`!document.querySelector(".wn")`), 5_000, "What's new closed").catch(() => null);
    });
  }
  api.close();
} catch (err) {
  row("the check ran to the end", false, String(err?.stack ?? err));
  await shot("failure.png").catch(() => {});
} finally {
  await app.stop();
}
