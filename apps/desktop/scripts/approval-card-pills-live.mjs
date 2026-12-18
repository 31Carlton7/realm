/**
 * Live check and captures for the approval card's header tile and its Allow always scope row.
 *
 *   pnpm build && LIVE_TAG=after LIVE_OUT_DIR=<dir> node apps/desktop/scripts/approval-card-pills-live.mjs
 *
 * Boots the built app quietly on a scratch home with the scripted agent standing in for Claude, so the
 * card wears Claude's mark and nothing is billed. Sessions in the space "Atlas" (and "Orbit", which
 * wears LIVE_PICTURE when it is set) ask to run shell commands: a long working folder, a long chain,
 * a long program path, `pnpm test`, and `bash -c` (no prefix since #1192, so a two-pill track), then
 * a file write (Allow always answers at once). Each card is shown at 380px and 280px, the stack's two
 * widths, with its scope row on each answer and the prefix hovered. In One light, Rosé Pine dark and
 * Catppuccin dark it measures from the page each pill's line count and overflow, the track's inset
 * against the gap between pills, the card's fill, and the space tile against the Claude mark, the
 * name's x-height and a file card's space tile (`.spc`) built from the same stylesheet.
 */
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { launchLiveApp, sleep, until } from "./lib/live-app.mjs";
import { daemonToken, tokenProtocols } from "./lib/daemon-token.mjs";
import { setupLiveSpace } from "./lib/onboarding.mjs";

const OUT = process.env.LIVE_OUT_DIR ?? process.env.LIVE_OUT ?? path.join(os.tmpdir(), "realm-approval-card-pills-live");
const TAG = process.env.LIVE_TAG ?? "after";
const STRICT = TAG !== "before";
fs.mkdirSync(OUT, { recursive: true });

const LONG = "cd /Users/ada/Realm/work/a-rather-long-project-folder-name/packages/server && pnpm db:migrate";
// His second case, with the home part stubbed.
const STRESS = "W=~/Desktop/Home/Work/Projects; L=$W/realm-worktrees/.verify/dec18/ledger-3.0.8; cd $L && git fetch origin && git merge-tree --write-tree v3.0.7 HEAD && SHELL=/bin/bash pnpm vitest run --maxWorkers=2 apps/desktop/src/renderer/src/components";
const PICTURE = process.env.LIVE_PICTURE;
const run = (command) => ({ kind: "tool", name: "Bash", needsPermission: true, asksInFullAccess: true, input: { command }, result: "ok" });
const SCRIPT = [
  { on: "AC notes", emit: [{ kind: "text", text: "The migration is written. It adds the `invites` table and backfills it from the old column." }] },
  { on: "AC long", emit: [run(LONG)] },
  { on: "AC short", emit: [run("pnpm test")] },
  { on: "AC none", emit: [run('bash -c "pnpm test --filter server"')] },
  { on: "AC stress", emit: [run(STRESS)] },
  { on: "AC bin", emit: [run("/Users/ada/Realm/work/a-rather-long-project-folder-name/node_modules/.bin/vitest run --project server")] },
  { on: "AC write", emit: [{ kind: "tool", name: "Write", needsPermission: true, asksInFullAccess: true, input: { file_path: "/Users/ada/Realm/work/atlas/NOTES.md", content: "Notes" }, result: "ok" }] },
];

const rows = [];
const row = (name, pass, observed) => {
  rows.push({ name, pass, observed });
  if (!pass && STRICT) process.exitCode = 1;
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

const scratchDir = fs.mkdtempSync(path.join(os.tmpdir(), "realm-apcard-script-"));
const scriptFile = path.join(scratchDir, "fake-script.json");
fs.writeFileSync(scriptFile, JSON.stringify(SCRIPT));
const fakeHome = fs.mkdtempSync(path.join(os.tmpdir(), "realm-apcard-home-"));

const W = 1440, H = 900;
const app = await launchLiveApp({
  name: "apcard", inspect: true, timeoutMs: 60_000,
  args: ["--disable-renderer-backgrounding", "--disable-background-timer-throttling", "--disable-backgrounding-occluded-windows"],
  env: { HOME: fakeHome, REALM_FAKE_STANDS_IN: "claude,codex", REALM_FAKE_SCRIPT: scriptFile },
});
console.log("PORTS", JSON.stringify(app.ports));
const { page, main } = app;
const ev = (expr) => page.eval(expr);

const STORE = `(() => { const el = document.querySelector('.app'); const k = Object.keys(el).find((x) => x.startsWith('__reactFiber$'));
  for (let f = el[k]; f; f = f.return) { const v = f.memoizedProps?.value; if (v && typeof v.getState === 'function') return v; } return null; })()`;

const stub = () => ev(`(() => { const w = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
  for (let n; (n = w.nextNode());) n.nodeValue = n.nodeValue.replace(/[\\w.+-]+@[\\w-]+(?:\\.[\\w-]+)+/g, "ada@example.com").replace(/^[^\\n]*?[\\u2019']s (.*?Mac(?:Book)?(?: Pro| Air)?)/, "MacBook Pro")
    .replace(/\\/Users\\/[^/\\s]+/g, "/Users/ada").replace(/\\/home\\/[^/\\s]+/g, "/Users/ada");
  for (const em of document.querySelectorAll(".hero-greeting em")) em.textContent = "Ada";
  return true; })()`);

const ground = () => ev(`(() => { const r = document.documentElement; r.style.background = r.dataset.mode === "light" ? "#e9e9ec" : "#17181b"; return true; })()`);
const unground = () => ev(`(() => { document.documentElement.style.background = ""; return true; })()`);

async function shot(name, clip, scale = 1) {
  await ground();
  await stub();
  const file = path.join(OUT, `${TAG}-${name}.png`);
  const { data } = await page.send("Page.captureScreenshot", { format: "png", ...(clip ? { clip: { ...clip, scale } } : {}) });
  fs.writeFileSync(file, Buffer.from(data, "base64"));
  await unground();
  console.log(`SHOT ${file}`);
}

const FRONT = `document.querySelector("section.ap .ap-a > .ap-card:not(.behind):not(.mini)")`;
const rectOf = (sel, pad = 0) => ev(`(() => { const e = ${sel}; if (!e) return null; const r = e.getBoundingClientRect();
  return { x: Math.max(0, r.x - ${pad}), y: Math.max(0, r.y - ${pad}), width: r.width + 2 * ${pad}, height: r.height + 2 * ${pad} }; })()`);

/** Everything the brief asks to be measured, read off the page. */
const measure = () => ev(`(() => {
  const card = ${FRONT}; if (!card) return null;
  const px = (v) => Math.round(parseFloat(v) * 100) / 100;
  const rr = (r) => ({ top: px(r.top), left: px(r.left), width: px(r.width), height: px(r.height), cy: px(r.top + r.height / 2) });
  const lines = (el) => { const rg = document.createRange(); rg.selectNodeContents(el); const tops = new Set([...rg.getClientRects()].filter((r) => r.width > 0).map((r) => Math.round(r.top))); return tops.size; };
  const reach = (el) => { const rg = document.createRange(); rg.selectNodeContents(el); return Math.max(...[...rg.getClientRects()].map((r) => r.right)); };
  const out = { cardWidth: px(card.getBoundingClientRect().width) };
  const head = card.querySelector(".ap-head");
  const tile = head.querySelector(".space-tile");
  const mark = head.querySelector(".mark svg");
  if (tile) {
    const cs = getComputedStyle(tile);
    const glyph = tile.querySelector("svg, img, span");
    let name = tile.nextSibling; while (name && name.nodeType !== 3) name = name.nextSibling;
    const rg = document.createRange(); rg.selectNodeContents(name); const nr = rg.getBoundingClientRect();
    const hs = getComputedStyle(head);
    const ctx = document.createElement("canvas").getContext("2d"); ctx.font = hs.fontWeight + " " + hs.fontSize + " " + hs.fontFamily;
    const m = ctx.measureText("x");
    const baseline = nr.top + m.fontBoundingBoxAscent + (nr.height - m.fontBoundingBoxAscent - m.fontBoundingBoxDescent) / 2;
    out.tile = { ...rr(tile.getBoundingClientRect()), radius: cs.borderRadius, cornerShape: cs.cornerShape ?? cs.getPropertyValue("corner-shape"), background: cs.backgroundColor, backgroundImage: cs.backgroundImage, color: cs.color,
      glyph: glyph ? rr(glyph.getBoundingClientRect()) : null, glyphFill: glyph ? getComputedStyle(glyph).color : null };
    out.markCy = mark ? rr(mark.getBoundingClientRect()).cy : null;
    out.nameXHeightCy = px(baseline - m.actualBoundingBoxAscent / 2);
    out.nameLineCy = px(nr.top + nr.height / 2);
    // A file card's space tile (SpaceLabel), built from the same stylesheet beside the head, for comparison.
    const spc = document.createElement("span"); spc.className = "spc"; spc.style.cssText = "position:fixed;left:0;top:0";
    const t2 = document.createElement("span"); t2.className = "space-tile"; t2.style.backgroundColor = tile.style.background || cs.backgroundColor;
    if (glyph) t2.append(glyph.cloneNode(true)); spc.append(t2, document.createTextNode("Atlas")); document.body.append(spc);
    const c2 = getComputedStyle(t2);
    out.spcTile = { ...rr(t2.getBoundingClientRect()), radius: c2.borderRadius, cornerShape: c2.cornerShape ?? c2.getPropertyValue("corner-shape"), background: c2.backgroundColor, backgroundImage: c2.backgroundImage, color: c2.color };
    spc.remove();
  }
  const track = card.querySelector(".ap-seg");
  if (track) {
    const t = track.getBoundingClientRect();
    const bs = [...track.children];
    const br = bs.map((b) => b.getBoundingClientRect());
    // Pills grouped into the rows they are laid on (a narrow card gives the prefix a row of its own).
    const rows = [...new Set(br.map((r) => Math.round(r.top)))].sort((a, b) => a - b).map((top) => br.filter((r) => Math.round(r.top) === top).sort((a, b) => a.left - b.left));
    out.track = { ...rr(t), padding: getComputedStyle(track).padding, gap: getComputedStyle(track).columnGap, rows: rows.length,
      insetTop: px(rows[0][0].top - t.top), insetBottom: px(t.bottom - rows.at(-1)[0].bottom),
      insetLeft: px(Math.max(...rows.map((r) => r[0].left - t.left))), insetRight: px(Math.max(...rows.map((r) => t.right - r.at(-1).right))),
      between: [...rows.flatMap((r) => r.slice(1).map((x, i) => px(x.left - r[i].right))), ...rows.slice(1).map((r, i) => px(r[0].top - rows[i][0].bottom))] };
    out.pills = bs.map((b, i) => {
      const code = b.querySelector("code");
      const text = code ?? b;
      const cs = getComputedStyle(text);
      return { text: b.textContent, on: b.getAttribute("aria-checked") === "true", width: px(br[i].width), height: px(br[i].height),
        lines: lines(text), overflows: text.scrollWidth > text.clientWidth || b.scrollWidth > b.clientWidth,
        // A rule cut short is clipped by its own box, so the box is what has to stay in the pill.
        runsPastPill: (code ? code.getBoundingClientRect().right : reach(text)) > br[i].right + 0.5,
        textAlign: cs.textAlign, justify: getComputedStyle(b).justifyContent, font: cs.fontFamily.split(",")[0], whiteSpace: cs.whiteSpace, textOverflow: cs.textOverflow,
        codeLeft: code ? px(code.getBoundingClientRect().left - br[i].left) : null,
        tip: b.getAttribute("data-tip"), title: b.getAttribute("title"), tipText: b.querySelector("[data-tip-text]")?.textContent ?? null };
    });
  }
  return out;
})()`);

/** Re-applied after every reload, per the capture recipe. */
async function emulate() {
  await page.send("Emulation.setFocusEmulationEnabled", { enabled: true });
  await page.send("Emulation.setDeviceMetricsOverride", { width: W, height: H, deviceScaleFactor: 1, mobile: false });
  await page.send("Emulation.setEmulatedMedia", { features: [{ name: "prefers-reduced-transparency", value: "no-preference" }] });
  await ev(`(() => { const root = document.documentElement; root.removeAttribute("data-window-inactive");
    new MutationObserver(() => root.hasAttribute("data-window-inactive") && root.removeAttribute("data-window-inactive")).observe(root, { attributes: true }); return true; })()`);
}

try {
  await page.send("Emulation.setFocusEmulationEnabled", { enabled: true });
  await main.eval(`require("electron").BrowserWindow.getAllWindows()[0].setSize(${W}, ${H})`);
  await setupLiveSpace(page, "Atlas");
  const api = rpc(app.ports.server, await daemonToken(app.home));
  await api.ready;

  const LOOK = { "ui.themeName.light": "one", "ui.themeName.dark": "rosepine", "ui.background": "rain-boulevard", "ui.groundAlpha": 55, "ui.paneAlpha": 0,
    "ui.backgroundOriginal": false, "ui.lowPower": false, "ui.fonts": { ui: "system", uiWeight: "medium", code: "bundled" }, "ui.sidebarWidth": 280,
    "ui.caret": { shape: "line", animation: "expand", glide: true, colour: "accent" } };
  for (const [key, value] of Object.entries(LOOK)) await api.call("settings.set", { key, value });

  const atlas = (await api.call("spaces.list", {}))[0];
  await api.call("spaces.update", { id: atlas.id, color: "#1a9fe0" });
  // A second space wearing an uploaded picture, a light tile with a dark round mark, as his "Realm" one does.
  const orbit = await api.call("spaces.create", { profileId: atlas.profileId, name: "Orbit", icon: "cube", color: "#e9a23b" });
  if (PICTURE) {
    const asset = await api.call("iconAssets.upload", { profileId: atlas.profileId, path: PICTURE });
    await api.call("spaces.update", { id: orbit.id, icon: `asset:${asset.id}` });
  }
  console.log("SPACES", JSON.stringify({ atlas: { icon: atlas.icon, color: "#1a9fe0" }, orbit: (await api.call("spaces.list", {})).find((s) => s.id === orbit.id)?.icon }));

  // The session in front: a finished reply, so the wall is drawn and the prompter docks at the foot.
  const { session: notes } = await api.call("sessions.create", { spaceId: atlas.id, agentKind: "claude", model: "claude-opus-5-5", permissionMode: "default", title: "Write the invites migration" });
  await api.call("sessions.send", { id: notes.id, text: "AC notes", attachments: [], mentions: [] });
  await until(async () => (await api.call("sessions.get", { id: notes.id })).status === "idle", 30_000, "notes reply");

  await page.send("Page.reload", {});
  await until(() => ev(`!!document.querySelector('.app')`), 30_000, "app after reload");
  await emulate();
  await ev(`window.realm?.motion?.set?.("off")`).catch(() => {});
  await ev(`(() => { const s = ${STORE}.getState(); s.refreshIconAssets?.(${JSON.stringify(atlas.profileId)}); s.openSession(${JSON.stringify(notes.id)}); return true; })()`).catch(() => {});
  await until(() => ev(`!!document.querySelector('.composer-dock') && document.body.innerText.includes('invites')`), 20_000, "notes in front");
  await until(() => ev(`!!document.querySelector('canvas.hero-backdrop[data-wall][data-drawn]:not([hidden])')`), 20_000, "the wall").catch(() => row("the wall is drawn", false, {}));

  async function ask(title, text, spaceId = atlas.id) {
    const { session } = await api.call("sessions.create", { spaceId, agentKind: "claude", model: "claude-opus-5-5", permissionMode: "default", title });
    await api.call("sessions.send", { id: session.id, text, attachments: [], mentions: [] });
    const request = await until(async () => {
      const events = await api.call("sessions.events", { id: session.id, afterSeq: 0, limit: 2_000 });
      return events.find((e) => e.event.type === "permission_request")?.event.payload;
    }, 30_000, `${title} asks`);
    await until(async () => (await api.call("sessions.get", { id: session.id })).status === "waiting_permission", 30_000, `${title} waits`);
    await until(() => ev(`!!${FRONT}`), 15_000, `${title} on the card`);
    // The stack opens an unopened session's transcript to read its request; keep the notes in front.
    await ev(`(() => { ${STORE}.getState().openSession(${JSON.stringify(notes.id)}); return true; })()`);
    await sleep(800);
    return { id: session.id, requestId: request.requestId };
  }
  const deny = async (r) => { await api.call("sessions.respondPermission", { id: r.id, requestId: r.requestId, decision: "deny" });
    await until(() => ev(`!${FRONT}`), 10_000, "card gone"); };
  const click = (text) => ev(`(() => { const b = [...${FRONT}.querySelectorAll("button")].find((x) => x.textContent.trim() === ${JSON.stringify(text)}); b?.click(); return !!b; })()`);
  const pick = (i) => ev(`(() => { const b = ${FRONT}.querySelectorAll(".ap-seg > button")[${i}]; b?.click(); return !!b; })()`);
  const cardClip = () => rectOf(FRONT, 20);
  /** The card at a width the stack really gives it: 380 (WIDTH), or 280 (MIN_WIDTH) beside a browser view. */
  const widthTo = (w) => ev(`(() => { const s = document.querySelector("section.ap"); s.style.width = "${w}px"; return s.getBoundingClientRect().width; })()`);
  const evenGap = (t) => { const e = [t.insetTop, t.insetBottom, t.insetLeft, t.insetRight, ...t.between]; return Math.max(...e) - Math.min(...e) < 0.6; };
  /** The card's own fill, read from its pixels: captured over a transparent page with nothing painted under it. */
  async function alphaShot(name) {
    await stub();
    await page.send("Emulation.setDefaultBackgroundColorOverride", { color: { r: 0, g: 0, b: 0, a: 0 } });
    const hide = `[...document.querySelectorAll("body > *")].filter((e) => !e.matches("section.ap"))`;
    await ev(`(() => { for (const e of ${hide}) e.style.visibility = "hidden"; document.documentElement.style.background = "transparent"; document.body.style.background = "transparent"; return true; })()`);
    const r = await rectOf(`${FRONT}.querySelector(".ap-scope") ?? ${FRONT}`);
    const { data } = await page.send("Page.captureScreenshot", { format: "png", clip: { ...r, scale: 1 } });
    fs.writeFileSync(path.join(OUT, `${TAG}-${name}.png`), Buffer.from(data, "base64"));
    await ev(`(() => { for (const e of ${hide}) e.style.visibility = ""; document.documentElement.style.background = ""; document.body.style.background = ""; return true; })()`);
    await page.send("Emulation.setDefaultBackgroundColorOverride", {});
    console.log(`ALPHA ${path.join(OUT, `${TAG}-${name}.png`)}`);
  }

  const CASES = [
    { key: "long", text: "AC long", space: () => atlas.id, title: "Migrate the server database" },
    { key: "stress", text: "AC stress", space: () => orbit.id, title: "Prove the ledger" },
    { key: "bin", text: "AC bin", space: () => atlas.id, title: "Run the server tests" },
  ];
  const PASSES = [["light", "one"], ["dark", "rosepine"], ["dark", "catppuccin"]];
  for (const [mode, theme] of PASSES) {
    if (mode === "dark") await api.call("settings.set", { key: "ui.themeName.dark", value: theme });
    await api.call("settings.set", { key: "ui.theme", value: mode });
    await until(() => ev(`document.documentElement.dataset.mode === ${JSON.stringify(mode)}`), 10_000, `${mode} mode`);
    if (mode === "dark") await until(() => ev(`document.documentElement.dataset.theme === ${JSON.stringify(theme)}`), 10_000, theme).catch(() => {});
    await sleep(1000);
    const L = `${mode}-${theme}`;

    for (const c of CASES) {
      const req = await ask(c.title, c.text, c.space());
      if (c.key !== "bin") {
        await shot(`${L}-${c.key}-closed`, await cardClip());
        await shot(`${L}-${c.key}-head-3x`, await rectOf(`${FRONT}.querySelector(".ap-head")`, 4), 3);
        row(`${L} ${c.key}: the head`, true, await measure());
      }
      await click("Allow always");
      await until(() => ev(`!!${FRONT}.querySelector(".ap-seg")`), 5_000, "scope row");
      for (const w of [380, 280]) {
        const got = await widthTo(w);
        await sleep(250);
        const segs = ["command", "prefix", "any"];
        for (const [i, s] of segs.entries()) {
          await pick(i);
          await sleep(150);
          const m = await measure();
          const card = await rectOf(FRONT);
          row(`${L} ${c.key} @${w}, ${s}: every pill on one line, inside the track and the card`,
            m.pills.every((p) => p.lines === 1 && !p.runsPastPill) && m.track.left + m.track.width <= card.x + card.width + 0.5 && m.pills.length === 3, { width: got, track: m.track, pills: m.pills });
          const code = m.pills.find((p) => p.text.endsWith(":*"));
          row(`${L} ${c.key} @${w}, ${s}: the command in mono on one line, cut with an ellipsis, from its left`,
            !!code && code.font.toLowerCase().includes("mono") && code.whiteSpace === "nowrap" && code.textOverflow === "ellipsis" && code.textAlign === "left", code);
          row(`${L} ${c.key} @${w}, ${s}: the track's inset equals the gap between pills`, evenGap(m.track), m.track);
          if (c.key !== "bin" || i === 1) await shot(`${L}-${c.key}-${w}-${s}`, await cardClip());
          if (i === 0 && c.key !== "bin") await shot(`${L}-${c.key}-${w}-scope-3x`, await rectOf(`${FRONT}.querySelector(".ap-scope")`, 4), 3);
        }
        if (c.key === "long" && w === 380) {
          const a = await ev(`getComputedStyle(${FRONT}).backgroundColor`);
          row(`${L}: the card's computed fill`, true, { background: a, image: await ev(`getComputedStyle(${FRONT}).backgroundImage`) });
          await alphaShot(`${L}-alpha-scope`);
        }
        // Hover the command segment: the app's tooltip shows the whole rule.
        await pick(0);
        const seg = await rectOf(`${FRONT}.querySelectorAll(".ap-seg > button")[1]`);
        let tip = "";
        for (let tries = 0; tries < 6 && !tip; tries++) {
          await page.send("Input.dispatchMouseEvent", { type: "mouseMoved", x: seg.x + 6, y: seg.y + seg.height / 2 });
          await page.send("Input.dispatchMouseEvent", { type: "mouseMoved", x: seg.x + 12, y: seg.y + seg.height / 2 });
          await sleep(700);
          tip = await ev(`(() => { const t = document.querySelector(".tooltip"); return t && t.checkVisibility() && getComputedStyle(t).opacity !== "0" ? t.textContent : ""; })()`);
        }
        // Only a rule cut short has a tooltip: a whole one already shows every word.
        const code = await ev(`(() => { const c = ${FRONT}.querySelector(".ap-seg code"); return { text: c.textContent, clipped: c.scrollWidth > c.clientWidth }; })()`);
        row(`${L} ${c.key} @${w}: hovering the command shows it whole`, code.clipped ? tip === code.text : !tip, { tip, code });
        if (tip) {
          const cr = await cardClip();
          const tr = await rectOf(`document.querySelector(".tooltip")`, 8);
          const x = Math.min(cr.x, tr.x), y = Math.min(cr.y, tr.y);
          await shot(`${L}-${c.key}-${w}-hover`, { x, y, width: Math.max(cr.x + cr.width, tr.x + tr.width) - x, height: Math.max(cr.y + cr.height, tr.y + tr.height) - y });
        }
        await page.send("Input.dispatchMouseEvent", { type: "mouseMoved", x: 400, y: 300 });
        await sleep(300);
      }
      await widthTo(380);
      await click("Cancel");
      await deny(req);
    }

    // A short command, and the two-segment track a shell command with no safe prefix gets (#1192:
    // `sh -c` offers none; before it, the build under test offers "bash -c:*").
    for (const [key, text, title] of [["short", "AC short", "Run the tests"], ["two", "AC none", "Run the server tests in a shell"]]) {
      const req = await ask(title, text);
      await click("Allow always");
      await until(() => ev(`!!${FRONT}.querySelector(".ap-seg")`), 5_000, "scope row");
      for (const w of [380, 280]) {
        await widthTo(w);
        await sleep(250);
        const m = await measure();
        const t = m.track;
        const natural = t.insetLeft + t.insetRight + t.between.reduce((a, b) => a + b, 0) + m.pills.reduce((a, p) => a + p.width, 0);
        row(`${L} ${key} @${w}: every pill on one line, the track's inset equal to the gap between pills`,
          m.pills.every((p) => p.lines === 1 && !p.overflows) && evenGap(t), { natural, track: t, pills: m.pills });
        if (key === "two") row(`${L} two @${w}: two pills at their natural width, the track as wide as they are`,
          m.pills.length === 2 && Math.abs(natural - t.width) < 0.6, { natural, track: t.width, pills: m.pills.map((p) => p.width) });
        await shot(`${L}-${key}-${w}`, await cardClip());
        if (w === 380) await shot(`${L}-${key}-380-scope-3x`, await rectOf(`${FRONT}.querySelector(".ap-scope")`, 4), 3);
      }
      await widthTo(380);
      await click("Cancel");
      await deny(req);
    }

    const write = await ask("Write the notes", "AC write");
    await shot(`${L}-write`, await cardClip());
    const hasAlways = await click("Allow always");
    await sleep(500);
    const after = await ev(`(() => { const c = ${FRONT}; return { card: !!c, scope: !!c?.querySelector(".ap-scope") }; })()`);
    row(`${L} write: Allow always answers at once, with no scope row`, hasAlways && !after.scope, { hasAlways, ...after });
    if (after.card) await deny(write).catch(() => {});
  }
  api.close();
} catch (err) {
  row("the check ran to the end", false, String(err?.stack ?? err));
  await app.screenshot(path.join(OUT, `${TAG}-failure.png`)).catch(() => {});
} finally {
  await app.stop();
  fs.rmSync(fakeHome, { recursive: true, force: true });
  fs.rmSync(scratchDir, { recursive: true, force: true });
}
