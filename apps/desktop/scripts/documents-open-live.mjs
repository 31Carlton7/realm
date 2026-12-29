/**
 * Live check: a file clicked in a session's realm-file block shows in the Documents pane at once, even
 * when the pane holds many saved tabs, and the Documents home never shows in its place (#1058).
 *
 *   pnpm build && node apps/desktop/scripts/documents-open-live.mjs
 *
 * Boots the built app quietly on a scratch home. Writes thirty large notes into the space's folder and
 * saves them as the pane's tabs, then seeds a session whose reply ends in a realm-file block naming one
 * more note. With no Documents pane on screen, the card is clicked as a reader clicks it, and every
 * frame after is sampled for the note's text and for the home. Passes when the text is on screen
 * within 500 ms of the click and the home was in no frame and never in the DOM before it. Rows go to
 * results.json in LIVE_OUT_DIR / LIVE_OUT, with the opened note captured light and dark.
 *
 * LIVE_PARTS=code-blocks writes the note and the reply as Markdown with fenced code (json, ts, python, sh,
 * a language with no logo, a long typescript fence and one with no language) and inline code long enough
 * to wrap, then reads both renderers with the note open beside the chat, in Atomize and One, and a
 * notebook's cell after them: the language's logo and name, Copy's box at rest, hovered, held and once
 * it says Copied, its gap to the block's top and right, the block's corner in each place, the head held
 * at the top while the long block scrolls under it, and the inline code's pieces. Every block is captured
 * whole with its four corners, the json one in each state, and its top right corner at 4x. On a build
 * without the head row the rows read FAIL and the captures are the before pictures.
 */
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { daemonToken, tokenProtocols } from "./lib/daemon-token.mjs";
import { launchLiveApp, sleep, until } from "./lib/live-app.mjs";
import { setupLiveSpace } from "./lib/onboarding.mjs";

const OUT = process.env.LIVE_OUT_DIR ?? process.env.LIVE_OUT ?? path.join(os.tmpdir(), "realm-documents-open-live");
fs.mkdirSync(OUT, { recursive: true });

const SAVED_TABS = 30;
const WITHIN_MS = 500;
const MARK = "Field survey, week two";
const TITLE = "Survey notes";
const PARTS = (process.env.LIVE_PARTS ?? "").split(",").map((p) => p.trim());
const CODE_BLOCKS = PARTS.includes("code-blocks");

/* ── code-blocks: the fenced code head and inline code, in chat and in the document ──────────── */

const ATOMIZE = { id: "atomize-color-theme", label: "Atomize", mode: "dark", seed: { bg: "#282c34", ink: "#abb2bf", accent: "#6494ed", green: "#43d08a", orange: "#e0c285", red: "#ff6347",
  syntax: { comment: "#5c6370", keyword: "#c678dd", string: "#98c379", number: "#d19a66", title: "#61afef", type: "#e5c07b", attr: "#e06c75" } }, source: { file: "Atomize-color-theme.json", derived: [] } };
const SURFACES = {
  chat: { pane: ".session-pane", root: ".session-pane .transcript-col", scroller: ".session-pane .transcript" },
  doc: { pane: ".documents-pane", root: ".documents-pane .documents-rich-surface", scroller: ".documents-pane .documents-rich-scroll" },
  nb: { pane: ".documents-pane", root: ".documents-pane" },
};
const PICK = `const pick = (sel) => [...document.querySelectorAll(sel)].find((e) => e.getBoundingClientRect().width > 0) ?? null;
  const langOf = (b) => /language-(\\S+)/.exec(b.querySelector("pre code")?.className ?? "")?.[1] ?? "";`;
// A notebook's cell names no language until it is highlighted, so it is found as the first cell.
const block = (surface, lang) => surface === "nb" ? `pick(".documents-pane .nb-source")` : `[...pick(${JSON.stringify(SURFACES[surface].root)}).querySelectorAll(".md-code")].find((b) => langOf(b) === ${JSON.stringify(lang)})`;

const rows = [];
const row = (name, pass, observed) => {
  rows.push({ name, pass, observed });
  if (!pass) process.exitCode = 1;
  console.log(`${pass ? "PASS" : "FAIL"} ${name}`);
  console.log(`  ${JSON.stringify(observed)}`);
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

/** A note of about 400 KB: a heading and many paragraphs, the kind of file that is slow to read. */
const bigNote = (n) => `# Saved note ${n}\n\n${"The survey team walked the eastern ridge and logged every marker it passed along the way. ".repeat(12).trim()}\n\n`.repeat(350);
const PLAIN_REPORT = `# ${MARK}\n\nThe team logged forty markers on the ridge and two at the creek.\n\n## Next\n\n- Recheck the creek markers\n- File the photos by site\n`;
const FENCE = "```";
const LOADER = Array.from({ length: 24 }, (_, i) => [
  `export function loadMarker${i + 1}(site: Site, at: Date): Marker {`,
  `  return { id: "m${i + 1}", site: site.name, logged: at.toISOString(), photos: site.photos.filter((p) => p.marker === ${i + 1}) };`,
  "}",
]).flat().join("\n");
const CODE_REPORT = `# ${MARK}

The importer writes one manifest per survey, and every card names what it uses.

${FENCE}json
{ "libraries": [{ "id": "ridge", "name": "Eastern ridge, week two",
  "source": { "kind": "gps", "fileKey": "ridge-02", "version": "3" } }],
  "fonts": [{ "family": "SF Pro", "how": "system" }, { "family": "Inter", "how": "file", "file": "assets/Inter.woff2" }] }
${FENCE}

- **A marker is an element, not a copy.** In a site's page: \`<div data-rc="ridge/Marker" data-variant="Creek" data-size="Large" data-state="logged">\` stands for the marker wherever it is drawn.

The loader, in full:

${FENCE}ts
export const ridge: Site = { name: "Eastern ridge", photos: [] };
${FENCE}

${FENCE}python
def markers(site):
    return [m for m in site.markers if m.logged]
${FENCE}

${FENCE}sh
pnpm survey import --site ridge --week 2
${FENCE}

${FENCE}nix
{ survey = { site = "ridge"; week = 2; }; }
${FENCE}

The loader, in full:

${FENCE}typescript
${LOADER}
${FENCE}

And the count, with no language on its fence:

${FENCE}
markers logged: 42
${FENCE}
`;
const REPORT = CODE_BLOCKS ? CODE_REPORT : PLAIN_REPORT;
/** One code cell, for the notebook's source panel. */
const NOTEBOOK = JSON.stringify({ nbformat: 4, nbformat_minor: 5,
  metadata: { kernelspec: { name: "python3", display_name: "Python 3", language: "python" }, language_info: { name: "python" } },
  cells: [{ cell_type: "code", execution_count: 3, metadata: {}, outputs: [], source: ["import json\n", "print(json.dumps({\"markers\": 42}))"] }] });
/** The fences every renderer is read and pictured for, by the word on the fence ("" for none). */
const FENCES = ["json", "ts", "python", "sh", "nix", ""];

/** Counts, from the click on, the frames that showed the note and those that showed the home. */
const SAMPLER = `(() => {
  const pane = () => [...document.querySelectorAll(".documents-pane")].find((p) => p.getBoundingClientRect().width > 0) ?? null;
  const s = window.__openCheck = { t0: performance.now(), frames: [], homeInDom: false, fileAt: null, paneAt: null, stop: false };
  const seen = () => {
    const p = pane();
    return { pane: !!p, home: !!p?.querySelector(".docs-home"), file: !!p?.querySelector(".documents-editor")?.textContent.includes(${JSON.stringify(MARK)}) };
  };
  new MutationObserver(() => { const v = seen(); if (v.home && s.fileAt === null) s.homeInDom = true; }).observe(document.body, { childList: true, subtree: true });
  const frame = () => {
    const v = seen(), t = Math.round(performance.now() - s.t0);
    s.frames.push({ t, ...v });
    if (v.pane && s.paneAt === null) s.paneAt = t;
    if (v.file && s.fileAt === null) s.fileAt = t;
    if (!s.stop) requestAnimationFrame(frame);
  };
  requestAnimationFrame(frame);
  return true;
})()`;

const app = await launchLiveApp({ name: "documents-open", args: ["--disable-backgrounding-occluded-windows", "--disable-renderer-backgrounding", "--disable-background-timer-throttling"] });
const page = app.page;

try {
  await setupLiveSpace(page, "Survey");
  // The first-run sidebar stays until the window is drawn again, and it hides sessions made over RPC.
  await page.eval("location.reload()").catch(() => {});
  await until(() => page.eval(`!!document.querySelector(".sb-list") && !document.querySelector(".onboarding")`).catch(() => false), 20_000, "the ordinary sidebar");
  await page.send("Emulation.setDeviceMetricsOverride", { width: 1440, height: 900, deviceScaleFactor: 2, mobile: false });
  await page.send("Emulation.setFocusEmulationEnabled", { enabled: true });
  await page.eval(`(() => { const r = document.documentElement; const hold = () => r.removeAttribute("data-window-inactive");
    hold(); new MutationObserver(hold).observe(r, { attributes: true, attributeFilter: ["data-window-inactive"] }); return true; })()`);

  const api = rpc(app.ports.server, await daemonToken(app.home));
  await api.ready;
  const [space] = await api.call("spaces.list", {});
  const root = (await api.call("environments.list", { spaceId: space.id })).find((e) => e.kind === "primary").path;
  // Never a billed turn: the onboarding session goes to the fake agent, and nothing is sent to any.
  for (const s of await api.call("sessions.listAllFull", {})) await api.call("sessions.setAgent", { id: s.id, agentKind: "fake" }).catch(() => {});

  fs.mkdirSync(path.join(root, "saved"), { recursive: true });
  const saved = Array.from({ length: SAVED_TABS }, (_, i) => `saved/note-${String(i + 1).padStart(2, "0")}.md`);
  saved.forEach((rel, i) => fs.writeFileSync(path.join(root, rel), bigNote(i + 1)));
  fs.mkdirSync(path.join(root, "notes"), { recursive: true });
  const report = path.join(root, "notes", "survey.md");
  fs.writeFileSync(report, REPORT);
  const notebook = path.join(root, "notes", "cells.ipynb");
  if (CODE_BLOCKS) fs.writeFileSync(notebook, NOTEBOOK);

  const { documentsId } = await api.call("documents.create", { spaceId: space.id });
  await api.call("documents.setTabs", { documentsId, openPaths: saved, activePath: saved[0] });

  const { session } = await api.call("sessions.create", { spaceId: space.id, agentKind: "fake", title: TITLE, permissionMode: "default" });
  const at = Date.now() - 60_000;
  const q = (s) => `'${String(s).replaceAll("'", "''")}'`;
  const events = [
    [at, "user_message", { text: "Write up this week's survey.", attachments: [] }],
    [at + 1_000, "status", { status: "running" }],
    [at + 4_000, "assistant_text", { messageId: "m1", text: `${CODE_BLOCKS ? CODE_REPORT : "Wrote up the week.\n"}\n\`\`\`realm-file\n${report}${CODE_BLOCKS ? `\n${notebook}` : ""}\n\`\`\`\n` }],
    [at + 5_000, "status", { status: "idle" }],
  ];
  execFileSync("sqlite3", ["-cmd", ".timeout 5000", path.join(app.home, "realm.db"),
    `BEGIN;\n${events.map(([ts, type, payload]) => `INSERT INTO session_events (session_id, ts, type, payload_json) VALUES (${q(session.id)}, ${ts}, ${q(type)}, ${q(JSON.stringify(payload))});`).join("\n")}\nCOMMIT;`]);

  await until(() => page.eval(`[...document.querySelectorAll(".item-row")].some((r) => r.textContent.includes(${JSON.stringify(TITLE)}))`), 20_000, "the session's row");
  await page.eval(`[...document.querySelectorAll(".item-row")].find((r) => r.textContent.includes(${JSON.stringify(TITLE)})).click()`);
  const CARD = `document.querySelector('.md-filecards button[aria-label^="Open survey.md"]')`;
  await until(() => page.eval(`!!${CARD}`), 20_000, "the realm-file card");
  await sleep(800);
  const before = await page.eval(`[...document.querySelectorAll(".documents-pane")].filter((p) => p.getBoundingClientRect().width > 0).length`);

  await page.eval(SAMPLER);
  await page.eval(`${CARD}.click()`);
  await until(() => page.eval(`window.__openCheck.fileAt !== null`), 30_000, "the note on screen").catch(() => {});
  await sleep(300);
  const s = await page.eval(`(() => { const s = window.__openCheck; s.stop = true; return { fileAt: s.fileAt, paneAt: s.paneAt, homeInDom: s.homeInDom, frames: s.frames }; })()`);
  const shown = s.fileAt === null ? s.frames : s.frames.filter((f) => f.t <= s.fileAt);
  const homeFrames = shown.filter((f) => f.home).length;
  const observed = { documentsPanesBeforeClick: before, savedTabs: SAVED_TABS, fileAtMs: s.fileAt, paneAtMs: s.paneAt, framesBeforeFile: shown.length, homeFrames, homeInDom: s.homeInDom };
  row(`the clicked note shows within ${WITHIN_MS} ms of the click`, before === 0 && s.fileAt !== null && s.fileAt <= WITHIN_MS, observed);
  row("the Documents home is never shown before the note", before === 0 && s.fileAt !== null && homeFrames === 0 && !s.homeInDom, observed);

  for (const theme of ["light", "dark"]) {
    await api.call("settings.set", { key: "ui.theme", value: theme });
    await until(() => page.eval(`document.documentElement.dataset.mode === "${theme}"`), 5_000, `the ${theme} theme`);
    await sleep(600);
    await app.screenshot(path.join(OUT, `${theme}-opened.png`));
  }
  if (CODE_BLOCKS) await codeBlocks(api, space);
  api.close();
} finally {
  await app.stop();
}

async function codeBlocks(api, space) {
  const ev = (expr) => page.eval(expr);
  fs.mkdirSync(path.join(app.home, "themes"), { recursive: true });
  fs.writeFileSync(path.join(app.home, "themes", `${ATOMIZE.id}.json`), JSON.stringify(ATOMIZE, null, 2));
  await api.call("settings.set", { key: "ui.themeName.dark", value: ATOMIZE.id });
  await api.call("settings.set", { key: "ui.themeName.light", value: "one" });
  const settle = () => ev(`Promise.race([Promise.all(document.getAnimations().filter((a) => a.playState === "running" && Number.isFinite(a.effect?.getComputedTiming().endTime)).map((a) => a.finished.catch(() => null))), new Promise((r) => setTimeout(r, 1500))]).then(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)))).then(() => true)`);
  const dir = path.join(OUT, "code-blocks");
  // The whole block with a margin round it, so all four corners are in the picture, and its top right corner at 4x.
  const shotBlock = async (name, surface, lang) => {
    await settle();
    const r = await ev(`(() => { ${PICK} const r = (${block(surface, lang)}).getBoundingClientRect(); return { x: r.left, y: r.top, width: r.width, height: r.height }; })()`);
    await app.screenshot(path.join(dir, `${name}.png`), { x: r.x - 12, y: r.y - 12, width: r.width + 24, height: r.height + 24 });
    await app.screenshot(path.join(dir, `${name}-corner.png`), { x: r.x + r.width - 40, y: r.y - 4, width: 44, height: 44, scale: 4 });
  };
  const mouse = (type, x, y) => page.send("Input.dispatchMouseEvent", { type, x, y, button: type === "mouseMoved" ? "none" : "left", clickCount: type === "mouseMoved" ? 0 : 1 });
  const toTop = (surface, lang) => ev(`(() => { ${PICK} const s = pick(${JSON.stringify(SURFACES[surface].scroller)}); const b = ${block(surface, lang)};
    s.scrollTop += b.getBoundingClientRect().top - s.getBoundingClientRect().top - 160; return true; })()`);
  // Copy's box and the block's corner. A painted block's CSS radius is 0; its curve is the painter's radius,
  // which is the CSS squircle's 1.6 times smaller.
  const COPY_BOX = (surface, lang) => `(() => { ${PICK} const b = ${block(surface, lang)}, c = b.querySelector(".md-copy"), r = c.getBoundingClientRect(), p = b.getBoundingClientRect();
    const cs = getComputedStyle(c), bs = getComputedStyle(b), painted = bs.backgroundImage.includes("paint(");
    return { x: +r.left.toFixed(1), y: +r.top.toFixed(1), w: +r.width.toFixed(1), h: +r.height.toFixed(1), radius: cs.borderTopRightRadius, corner: cs.cornerShape ?? null,
      top: +(r.top - p.top).toFixed(1), right: +(p.right - r.right).toFixed(1),
      blockRadius: painted ? +(parseFloat(bs.getPropertyValue("--sq-radius-top")) * 1.6).toFixed(1) : parseFloat(bs.borderTopRightRadius), painted }; })()`;
  const same = (a, b) => ["x", "y", "w", "h", "radius"].every((k) => a[k] === b[k]);
  const corners = {};

  for (const mode of ["dark", "light"]) {
    await api.call("settings.set", { key: "ui.theme", value: mode });
    await until(() => ev(`document.documentElement.dataset.mode === "${mode}"`), 5_000, `the ${mode} face`);
    await sleep(800);
    for (const surface of ["chat", "doc"]) {
      const tag = `${mode}-${surface}`;
      await until(() => ev(`(() => { ${PICK} return !!pick(${JSON.stringify(SURFACES[surface].root)}) && !!(${block(surface, "json")}); })()`), 15_000, `the json fence in ${surface}`);
      for (const lang of FENCES) {
        await toTop(surface, lang);
        await sleep(300);
        const head = await ev(`(() => { ${PICK}
          const b = ${block(surface, lang)}, box = (el) => el.getBoundingClientRect(), mid = (el) => { const r = box(el); return +(r.top + r.height / 2).toFixed(1); };
          const walk = document.createTreeWalker(b.querySelector("pre"), NodeFilter.SHOW_TEXT, { acceptNode: (n) => (n.textContent.trim() ? 1 : 3) });
          const range = document.createRange(); const text = walk.nextNode(); range.setStart(text, 0); range.setEnd(text, 1);
          const glyph = range.getBoundingClientRect(), mark = b.querySelector(".md-code-mark"), label = b.querySelector(".md-code-lang"), copy = b.querySelector(".md-copy");
          return { mark: mark ? (mark.dataset.mark ?? (mark.tagName === "svg" ? "</>" : "?")) : null, label: label?.textContent ?? null,
            markToCode: mark ? +(box(mark).left - glyph.left).toFixed(1) : null, headAboveCode: box(copy).bottom <= glyph.top,
            centres: [mark && mid(mark), label && mid(label), mid(copy)].filter((v) => v !== null) }; })()`);
        if (mode === "dark") {
          const want = { json: ["json", "JSON"], ts: ["typescript", "TypeScript"], python: ["python", "Python"], sh: ["console", "Shell"], nix: ["</>", "nix"], "": [null, null] }[lang];
          row(`${surface}: the ${lang || "bare"} fence's head is ${want[0] ?? "no logo"} and ${want[1] ?? "no name"}, over the first line`,
            head.mark === want[0] && head.label === want[1] && head.headAboveCode, head);
          if (head.mark) row(`${surface}: the ${lang} fence's logo starts at the code's left edge`, Math.abs(head.markToCode) <= 1, head.markToCode);
          row(`${surface}: the ${lang || "bare"} fence's logo, name and Copy share one centre line`,
            Math.max(...head.centres) - Math.min(...head.centres) <= 1, head.centres);
        }
        await shotBlock(`${tag}-${lang || "bare"}-rest`, surface, lang);
      }

      await toTop(surface, "json");
      await sleep(300);
      const rest = await ev(COPY_BOX(surface, "json"));
      corners[`${tag}`] = rest.blockRadius;
      const at = { x: rest.x + rest.w / 2, y: rest.y + rest.h / 2 };
      await mouse("mouseMoved", at.x, at.y);
      await sleep(400);
      const hover = await ev(COPY_BOX(surface, "json"));
      const hoverFill = await ev(`(() => { ${PICK} return getComputedStyle((${block(surface, "json")}).querySelector(".md-copy")).backgroundColor; })()`);
      await shotBlock(`${tag}-json-hover`, surface, "json");
      await mouse("mousePressed", at.x, at.y);
      await sleep(120);
      const held = await ev(COPY_BOX(surface, "json"));
      await mouse("mouseReleased", at.x, at.y);
      await sleep(300);
      const copied = await ev(COPY_BOX(surface, "json"));
      const word = await ev(`(() => { ${PICK} const b = (${block(surface, "json")}).querySelector(".md-copy");
        const shown = [...b.querySelectorAll(".md-copy-word")].filter((w) => getComputedStyle(w).visibility === "visible").map((w) => w.textContent);
        return { copied: b.hasAttribute("data-copied"), shown, title: b.getAttribute("title") }; })()`);
      await shotBlock(`${tag}-json-pressed`, surface, "json");
      if (mode === "dark") {
        row(`${surface}: Copy fills under the pointer`, !/rgba\(0, 0, 0, 0\)|transparent/.test(hoverFill), hoverFill);
        row(`${surface}: Copy's box is the same at rest, hovered, held and once it says Copied`,
          same(rest, hover) && same(rest, held) && same(rest, copied), { rest, hover, held, copied });
        row(`${surface}: Copy stands as far from the block's top as from its right`, Math.abs(rest.top - rest.right) <= 0.5, { top: rest.top, right: rest.right });
        row(`${surface}: a press says Copied beside the check, with no tooltip to repeat it`,
          word.copied && word.shown.join() === "Copied" && word.title === null, word);
        const inline = await ev(`(() => { ${PICK} const code = [...pick(${JSON.stringify(SURFACES[surface].root)}).querySelectorAll("li code, p code")].find((c) => c.textContent.includes("data-rc"));
          if (!code) return null; const cs = getComputedStyle(code), rects = [...code.getClientRects()];
          return { pieces: rects.length, decoration: cs.boxDecorationBreak ?? cs.webkitBoxDecorationBreak, wrap: cs.overflowWrap, widths: rects.map((r) => Math.round(r.width)) }; })()`);
        row(`${surface}: wrapped inline code keeps its ends on every line and breaks only where it must`,
          !!inline && inline.pieces >= 2 && inline.decoration === "clone" && inline.wrap === "break-word", inline);
      }
      await mouse("mouseMoved", 2, 2);
      await sleep(1700);

      await toTop(surface, "typescript");
      await ev(`(() => { ${PICK} pick(${JSON.stringify(SURFACES[surface].scroller)}).scrollTop += 360; return true; })()`);
      await sleep(500);
      const pinned = await ev(`(() => { ${PICK} const scroller = pick(${JSON.stringify(SURFACES[surface].scroller)}), s = scroller.getBoundingClientRect(), b = ${block(surface, "typescript")};
        const head = b.querySelector(".md-code-head"), bar = b.querySelector(".md-code-bar") ?? head;
        return { blockTop: Math.round(b.getBoundingClientRect().top - s.top), stickAt: parseFloat(getComputedStyle(head).top) + parseFloat(getComputedStyle(scroller).paddingTop),
          barTop: Math.round(bar.getBoundingClientRect().top - s.top), copyTop: Math.round(b.querySelector(".md-copy").getBoundingClientRect().top - s.top),
          ground: getComputedStyle(bar).backgroundColor }; })()`);
      // The head stops where its rule says (under the scroller's dissolve in chat, at the edge in a document),
      // counted, as a sticky offset is, from inside the scroller's padding.
      if (mode === "dark") row(`${surface}: scrolled into the long block, its head stays at the top on the block's face`,
        pinned.blockTop < -100 && Math.abs(pinned.barTop - pinned.stickAt) <= 1 && pinned.copyTop > pinned.barTop && !/rgba\(0, 0, 0, 0\)|transparent/.test(pinned.ground), pinned);
      const clip = await ev(`(() => { ${PICK} const r = pick(${JSON.stringify(SURFACES[surface].pane)}).getBoundingClientRect(); return { x: r.left, y: r.top, width: r.width, height: r.height }; })()`);
      await settle();
      await app.screenshot(path.join(dir, `${tag}-pinned.png`), clip);
    }
  }
  row("the block's corner is the same in chat and in the document, in both faces",
    new Set(Object.values(corners)).size === 1 && Object.keys(corners).length === 4, corners);

  // A notebook's cell: the document's panel with no logo and no name, the kernel being said above it.
  await page.eval(`document.querySelector('.md-filecards button[aria-label^="Open cells.ipynb"]').click()`);
  await until(() => ev(`(() => { ${PICK} return !!pick(".documents-pane .nb-source"); })()`), 20_000, "the notebook's cell");
  for (const mode of ["dark", "light"]) {
    await api.call("settings.set", { key: "ui.theme", value: mode });
    await until(() => ev(`document.documentElement.dataset.mode === "${mode}"`), 5_000, `the ${mode} face`);
    await sleep(600);
    await shotBlock(`${mode}-nb-python-rest`, "nb", "python");
    const rest = await ev(COPY_BOX("nb", "python"));
    await mouse("mouseMoved", rest.x + rest.w / 2, rest.y + rest.h / 2);
    await sleep(400);
    const hover = await ev(COPY_BOX("nb", "python"));
    await shotBlock(`${mode}-nb-python-hover`, "nb", "python");
    await mouse("mousePressed", rest.x + rest.w / 2, rest.y + rest.h / 2);
    await mouse("mouseReleased", rest.x + rest.w / 2, rest.y + rest.h / 2);
    await sleep(300);
    const copied = await ev(COPY_BOX("nb", "python"));
    await shotBlock(`${mode}-nb-python-pressed`, "nb", "python");
    if (mode === "dark") {
      const head = await ev(`(() => { ${PICK} const b = ${block("nb", "python")}; return { mark: !!b.querySelector(".md-code-mark"), label: !!b.querySelector(".md-code-lang") }; })()`);
      row("notebook: the cell's head has no logo and no name", !head.mark && !head.label, head);
      row("notebook: Copy's box is the same hovered and once it says Copied, as far from the top as the right",
        same(hover, copied) && Math.abs(hover.top - hover.right) <= 0.5, { hover, copied });
      row("notebook: the cell's corner is the chat's", hover.blockRadius === corners["dark-chat"], { notebook: hover.blockRadius, chat: corners["dark-chat"] });
    }
    await mouse("mouseMoved", 2, 2);
    await sleep(1700);
  }
}
