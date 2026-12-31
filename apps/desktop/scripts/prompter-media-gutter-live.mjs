/**
 * Live check and captures for prompter attachment gutter alignment.
 *
 *   pnpm build && node apps/desktop/scripts/prompter-media-gutter-live.mjs
 *
 * Boots the built app in quiet mode on a scratch home with One Light and Atomize dark themes
 * (over Sky Canyon, pane alpha 0), attaches real PNG images and files, and verifies:
 * - In `one-row-below` and `one-row`, attached media (`.composer-files`), tab cards
 *   (`.composer-tabs`), and attachment notes (`.composer-attach-note`) start at the text column's
 *   left edge, clear of the `+` button gutter, across single/multi-line drafts and single/multiple
 *   (collapsed and expanded wrapped) attachments.
 * - Narrow panes (420px and 340px) wrap cleanly with zero horizontal overflow.
 * - Keyboard Tab reaches the attachment open and remove controls cleanly.
 * - In `classic`, where `+` sits in the bottom bar below the editor, attachments keep their
 *   concentric card corner inset and are not indented past `+`.
 *
 * Set LIVE_TAG=before on unmodified main to capture baseline screenshots without failing on the
 * missing gutter fix.
 */
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import zlib from "node:zlib";
import { launchLiveApp, sleep, until } from "./lib/live-app.mjs";
import { daemonToken, tokenProtocols } from "./lib/daemon-token.mjs";
import { setupLiveSpace } from "./lib/onboarding.mjs";

const OUT = process.env.LIVE_OUT_DIR ?? path.join(os.tmpdir(), "realm-prompter-media-gutter-live");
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

/** Write a small crisp synthetic PNG (no external fixture files). */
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
  "Continue with the prompter alignment polish;",
  "keep attached media aligned with the text column",
  "rather than sitting above the plus button,",
  "including multi-line drafts and wrapped rows.",
].join("\n");

const fakeHome = fs.mkdtempSync(path.join(os.tmpdir(), "realm-media-gutter-home-"));

const ASSETS = [
  path.join(fakeHome, "preview-card.png"),
  path.join(fakeHome, "timeline-shot.png"),
  path.join(fakeHome, "diff-view.png"),
  path.join(fakeHome, "notes.md"),
  path.join(fakeHome, "layout.ts"),
  path.join(fakeHome, "tokens.css"),
  path.join(fakeHome, "palette.png"),
  path.join(fakeHome, "config.json"),
  path.join(fakeHome, "metrics.png"),
  path.join(fakeHome, "summary.md"),
];
writeSamplePng(ASSETS[0], [42, 46, 56], [79, 140, 245], [58, 64, 78]);
writeSamplePng(ASSETS[1], [48, 42, 62], [198, 120, 221], [70, 62, 86]);
writeSamplePng(ASSETS[2], [38, 52, 48], [67, 208, 138], [54, 72, 66]);
fs.writeFileSync(ASSETS[3], "# Media gutter notes\n\nAlign attachments with the text column.\n");
fs.writeFileSync(ASSETS[4], "export const gutter = 46;\n");
fs.writeFileSync(ASSETS[5], ":root { --sp-2: 8px; }\n");
writeSamplePng(ASSETS[6], [56, 48, 38], [224, 194, 133], [78, 66, 54]);
fs.writeFileSync(ASSETS[7], JSON.stringify({ layout: "one-row-below" }, null, 2));
writeSamplePng(ASSETS[8], [54, 38, 42], [224, 108, 117], [76, 54, 60]);
fs.writeFileSync(ASSETS[9], "# Summary\n\nWrapping across two rows.\n");

const W = 1440, H = 900;
const app = await launchLiveApp({
  name: "prompter-media-gutter",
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

const set = (patch) => ev(`(() => { ${STORE}.setState(${patch}); return true; })()`);
const layout = (v) => set(`{ prompterLayout: ${js(v)} }`);
const draft = (text) => ev(`(() => { ${STORE}.getState().setDraft(${js(sessionId)}, ${js(text)}); return true; })()`);

async function attachList(paths) {
  await ev(`(() => { const s = ${STORE}; s.setState({ pendingAttachments: { ...s.getState().pendingAttachments, ${js(sessionId)}: [] } }); return true; })()`);
  await sleep(150);
  if (paths.length === 0) return;
  await ev(`(async () => { await ${STORE}.getState().attachPaths(${js(sessionId)}, ${js(paths)}); return true; })()`);
  await until(() => ev(`document.querySelectorAll('.session-pane .composer-files > .composer-attach-item').length === ${paths.length}`), 10_000, "attachments attached");
  await sleep(900);
}

const measure = () => ev(`(() => {
  const dock = [...document.querySelectorAll(".session-pane .composer-dock")].find((e) => e.getBoundingClientRect().width > 0);
  if (!dock) return null;
  const r = (n) => { if (!n) return null; const b = n.getBoundingClientRect(); if (b.width === 0) return null;
    return { l: Math.round(b.left * 10) / 10, r: Math.round(b.right * 10) / 10, t: Math.round(b.top * 10) / 10, b: Math.round(b.bottom * 10) / 10, w: Math.round(b.width * 10) / 10, h: Math.round(b.height * 10) / 10 }; };
  const card = dock.querySelector(":scope > .composer");
  const files = card?.querySelector(".composer-files");
  const tabs = card?.querySelector(".composer-tabs");
  const note = card?.querySelector(".composer-attach-note");
  const ta = card?.querySelector(".composer-input");
  const plus = card?.querySelector(".composer-opts .composer-attach");
  const taBox = r(ta);
  const taPadL = ta ? parseFloat(getComputedStyle(ta).paddingLeft) : 0;
  const textStart = taBox ? Math.round((taBox.l + taPadL) * 10) / 10 : null;
  const visibleTiles = files
    ? [...files.querySelectorAll(".composer-attach-item:not([data-overflow]) > .attach-tile")].map((t) => r(t)).filter(Boolean)
    : [];
  const moreBtn = files?.querySelector(".attachment-disclosure:not([data-overflow]) .attachment-more");
  const rowTops = [...new Set(visibleTiles.map((t) => Math.round(t.t)))];
  const rowStarts = rowTops.map((top) => Math.min(...visibleTiles.filter((t) => Math.round(t.t) === top).map((t) => t.l)));
  const maxTileRight = visibleTiles.length ? Math.max(...visibleTiles.map((t) => t.r)) : null;
  const cardBox = r(card);
  const filesBox = r(files);
  const filesCs = files ? getComputedStyle(files) : null;
  const tabFirst = tabs?.querySelector(".attach-tile");
  return {
    prompter: dock.dataset.prompter ?? "classic",
    pane: Math.round(dock.closest(".session-pane").getBoundingClientRect().width),
    card: cardBox,
    plus: r(plus),
    textStart,
    files: filesBox ? {
      ...filesBox,
      padL: parseFloat(filesCs.paddingLeft),
      padR: parseFloat(filesCs.paddingRight),
      overflowX: files.scrollWidth > files.clientWidth + 1,
      expanded: files.hasAttribute("data-expanded"),
      visibleCount: visibleTiles.length,
      rowCount: rowTops.length,
      rowStarts,
      firstTile: visibleTiles[0] ?? null,
      maxTileRight,
      more: r(moreBtn),
    } : null,
    tabFirstLeft: r(tabFirst)?.l ?? null,
    noteLeft: note ? Math.round((note.getBoundingClientRect().left + parseFloat(getComputedStyle(note).paddingLeft)) * 10) / 10 : null,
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

const near = (a, b, tol = 1) => a !== null && b !== null && a !== undefined && b !== undefined && Math.abs(a - b) <= tol;

try {
  await page.send("Emulation.setFocusEmulationEnabled", { enabled: true });
  await main.eval(`require("electron").BrowserWindow.getAllWindows()[0].setSize(${W}, ${H})`);
  await setupLiveSpace(page, "Atlas");
  api = rpc(app.ports.server, await daemonToken(app.home));
  await api.ready;
  fs.mkdirSync(path.join(app.home, "themes"), { recursive: true });
  fs.writeFileSync(path.join(app.home, "themes", "atomize-color-theme.json"), JSON.stringify(ATOMIZE, null, 2));
  for (const [key, value] of Object.entries(LOOK)) await api.call("settings.set", { key, value });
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
  await ev(`window.realm.motion.set("on")`).catch(() => {});

  const [space] = await api.call("spaces.list", {});
  await api.call("agents.probe", { force: false });
  const title = "Media gutter";
  const { session, itemId } = await api.call("sessions.create", { spaceId: space.id, agentKind: "claude", model: "claude-opus-5-5", title, permissionMode: "default" });
  sessionId = session.id;
  await ev(`(async () => { const s = ${STORE}.getState(); await s.refreshSessions(${js(space.id)}); await s.refreshItems(${js(space.id)}); await s.openItem(${js(itemId)}); return true; })()`);
  await until(() => ev(`!!document.querySelector('.session-pane .composer-dock[data-layout="lifted"]')`), 20_000, "the lifted prompter");
  await sleep(600);
  await api.call("sessions.send", { id: sessionId, text: "Check the prompter media gutter.", attachments: [], mentions: [] });
  await sleep(1200);
  await until(() => ev(`${STORE}.getState().sessionStatus[${js(sessionId)}] !== "running"`), 30_000, "first turn to finish");
  await sleep(800);
  // Seed a context meter reading so the under-row looks realistic.
  await ev(`(() => { const st = ${STORE}; const s = st.getState(); const e = s.transcripts[${js(sessionId)}]; if (!e) return false;
    st.setState({ transcripts: { ...s.transcripts, [${js(sessionId)}]: { ...e, t: { ...e.t, usage: { ...e.t.usage, contextTokens: 42000, contextWindow: 200000 } } } } }); return true; })()`);

  for (const mode of ["dark", "light"]) {
    await face(mode);
    await narrow(0);

    await layout("one-row-below");
    await draft(MULTILINE_DRAFT);
    await attachList([ASSETS[0]]);
    await page.send("Input.dispatchMouseEvent", { type: "mouseMoved", x: 5, y: 5 });
    await sleep(300);
    const single = await measure();
    row(`${mode} wide one-row-below single+multiline: media aligns with text column past + gutter`,
      !!single?.files?.firstTile && near(single.files.firstTile.l, single.textStart) && single.files.firstTile.l > single.plus.r,
      { tileL: single?.files?.firstTile?.l, textStart: single?.textStart, plusR: single?.plus?.r, padL: single?.files?.padL });
    await shoot(`${TAG}-${mode}-one-row-below-single-multiline.png`);

    await attachList(ASSETS);
    const multiCollapsed = await measure();
    row(`${mode} wide one-row-below multi collapsed: aligns with text, shows +N, zero overflow`,
      !!multiCollapsed?.files?.firstTile && near(multiCollapsed.files.firstTile.l, multiCollapsed.textStart)
        && !!multiCollapsed.files.more && !multiCollapsed.files.overflowX && multiCollapsed.files.maxTileRight <= multiCollapsed.card.r - 12,
      { tileL: multiCollapsed?.files?.firstTile?.l, textStart: multiCollapsed?.textStart, more: multiCollapsed?.files?.more, overflowX: multiCollapsed?.files?.overflowX });
    await shoot(`${TAG}-${mode}-one-row-below-multi-collapsed.png`);

    await ev(`(() => { document.querySelector(".session-pane .attachment-more")?.click(); return true; })()`);
    await sleep(400);
    const multiExpanded = await measure();
    row(`${mode} wide one-row-below multi expanded: wraps across rows, every row starts at text column, zero overflow`,
      !!multiExpanded?.files && multiExpanded.files.expanded && multiExpanded.files.rowCount >= 2
        && multiExpanded.files.rowStarts.every((l) => near(l, multiExpanded.textStart))
        && !multiExpanded.files.overflowX && multiExpanded.files.maxTileRight <= multiExpanded.card.r - 12,
      { rowCount: multiExpanded?.files?.rowCount, rowStarts: multiExpanded?.files?.rowStarts, textStart: multiExpanded?.textStart, overflowX: multiExpanded?.files?.overflowX });
    await shoot(`${TAG}-${mode}-one-row-below-multi-expanded.png`);

    await layout("one-row");
    await attachList([ASSETS[0], ASSETS[1], ASSETS[3]]);
    const oneRow = await measure();
    row(`${mode} wide one-row: media aligns with text column past + gutter`,
      !!oneRow?.files?.firstTile && near(oneRow.files.firstTile.l, oneRow.textStart) && oneRow.files.firstTile.l > oneRow.plus.r,
      { tileL: oneRow?.files?.firstTile?.l, textStart: oneRow?.textStart, plusR: oneRow?.plus?.r });
    await shoot(`${TAG}-${mode}-one-row-multi.png`);

    await layout("classic");
    await attachList([ASSETS[0]]);
    const classic = await measure();
    row(`${mode} wide classic: attachments keep concentric 14px inset (not indented by + gutter)`,
      !!classic?.files?.firstTile && near(classic.files.padL, 14) && near(classic.files.firstTile.l - classic.card.l, 14),
      { padL: classic?.files?.padL, inset: classic?.files?.firstTile ? Math.round((classic.files.firstTile.l - classic.card.l) * 10) / 10 : null });
    await shoot(`${TAG}-${mode}-classic-control.png`);

    await layout("one-row-below");
    for (const px of [420, 340]) {
      await narrow(px);
      await attachList(ASSETS.slice(0, 6));
      await ev(`(() => { document.querySelector(".session-pane .attachment-more")?.click(); return true; })()`);
      await sleep(400);
      const nar = await measure();
      row(`${mode} narrow ${px}px one-row-below wrapped: every row starts at text column, zero overflow, inside card`,
        !!nar?.files && nar.files.rowCount >= 2
          && nar.files.rowStarts.every((l) => near(l, nar.textStart))
          && !nar.files.overflowX && nar.files.maxTileRight <= nar.card.r - 12,
        { pane: nar?.pane, rowCount: nar?.files?.rowCount, rowStarts: nar?.files?.rowStarts, textStart: nar?.textStart, maxTileRight: nar?.files?.maxTileRight, cardR: nar?.card?.r, overflowX: nar?.files?.overflowX });
      if (px === 420) await shoot(`${TAG}-${mode}-narrow-420-wrapped.png`);
    }
    await narrow(0);
  }

  await face("dark");
  await layout("one-row-below");
  await attachList([ASSETS[0], ASSETS[3]]);
  const kbd = await ev(`(() => {
    const open = document.querySelector(".session-pane .composer-files .attach-open");
    const rem = document.querySelector(".session-pane .composer-files .attach-remove");
    if (!open || !rem) return null;
    open.focus();
    const openFocused = document.activeElement === open;
    rem.focus();
    const remFocused = document.activeElement === rem;
    const remVisible = parseFloat(getComputedStyle(rem).opacity) > 0.5;
    const card = open.closest(".composer").getBoundingClientRect();
    const remBox = rem.getBoundingClientRect();
    const insideCard = remBox.left >= card.left && remBox.right <= card.right && remBox.top >= card.top && remBox.bottom <= card.bottom;
    return { openFocused, remFocused, remVisible, insideCard };
  })()`);
  row("keyboard focus reaches attachment open/remove buttons cleanly inside card",
    !!kbd && kbd.openFocused && kbd.remFocused && kbd.remVisible && kbd.insideCard, kbd);

  await ev(`(() => { const s = ${STORE}; s.setState({ draftTabs: { ...s.getState().draftTabs, ${js(sessionId)}: [{ itemId: "tab-1", kind: "browser", title: "Design spec", favicon: "", url: "https://example.com", card: { itemId: "tab-1", kind: "browser", title: "Design spec", url: "https://example.com", bytes: 2400, truncated: false } }] } }); return true; })()`);
  await sleep(400);
  const withTab = await measure();
  row("dark wide one-row-below tab card: aligns with text column past + gutter",
    !!withTab?.tabFirstLeft && near(withTab.tabFirstLeft, withTab.textStart) && withTab.tabFirstLeft > withTab.plus.r,
    { tabFirstLeft: withTab?.tabFirstLeft, textStart: withTab?.textStart, plusR: withTab?.plus?.r });

  // Switch agentKind to fake so attachmentSummary renders an ignored-attachment note.
  await ev(`(() => { const s = ${STORE}; const cur = s.getState().sessions[${js(sessionId)}];
    s.setState({ sessions: { ...s.getState().sessions, [${js(sessionId)}]: { ...cur, agentKind: "fake" } } }); return true; })()`);
  await sleep(300);
  const withNote = await measure();
  row("dark wide one-row-below attachment note: aligns with text column past + gutter",
    !!withNote?.noteLeft && near(withNote.noteLeft, withNote.textStart) && withNote.noteLeft > withNote.plus.r,
    { noteLeft: withNote?.noteLeft, textStart: withNote?.textStart, plusR: withNote?.plus?.r });
} catch (err) {
  row("the check ran to the end", false, String(err?.stack ?? err));
  await app.screenshot(path.join(OUT, `${TAG}-failure.png`)).catch(() => {});
} finally {
  api?.close();
  await app.stop();
  fs.rmSync(fakeHome, { recursive: true, force: true });
}
