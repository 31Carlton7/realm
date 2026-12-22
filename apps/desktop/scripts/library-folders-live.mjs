/**
/**
 * Live check and captures for a folder drawn as one line with its mark alone (64-A).
 *
 *   pnpm build && LIVE_TAG=after LIVE_OUT_DIR=<dir> node apps/desktop/scripts/library-folders-live.mjs
 *
 * Boots the built app quietly on a scratch home with the scripted agent, and seeds with stub names
 * only: four folders in the space's folder with files in each, a session with three files, and a
 * folder row in the Library's index. It checks that a folder on the Documents home is one line with
 * no tile in rows and in cards, at the field rung, two to a row in cards and never the 56-tall card;
 * that the Library page's folder row wears the same mark with no fill; and that the chevron shows
 * under the pointer with nothing moving, and that the column labels sit on the first head over files,
 * never on the Folders head. Then it shoots rows and cards (the second folder hovered),
 * wide and at the side panel's 420px, and the Library page's list, in One light and Rosé Pine dark.
 *
 * Run with LIVE_TAG=before on a build of main: only the shots are taken and nothing is checked.
 * Results go to results-<tag>.json with the build's head sha.
 */
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { launchLiveApp, repoRoot, sleep, until } from "./lib/live-app.mjs";
import { daemonToken, tokenProtocols } from "./lib/daemon-token.mjs";
import { setupLiveSpace } from "./lib/onboarding.mjs";
import { textPdf } from "./pdf-fixtures.mjs";

const TAG = process.env.LIVE_TAG ?? "after";
const BEFORE = TAG === "before";
const OUT = process.env.LIVE_OUT_DIR ?? process.env.LIVE_OUT ?? path.join(os.tmpdir(), "realm-library-folders-live");
fs.mkdirSync(OUT, { recursive: true });
const HEAD = execFileSync("git", ["-C", repoRoot, "rev-parse", "HEAD"], { encoding: "utf8" }).trim();

const results = { head: HEAD, tag: TAG, rows: [] };
const row = (name, pass, observed) => {
  results.rows.push({ name, pass, observed });
  if (!pass && !BEFORE) process.exitCode = 1;
  console.log(`${pass ? "PASS" : "FAIL"} ${name} ${JSON.stringify(observed)}`);
  fs.writeFileSync(path.join(OUT, `results-${TAG}.json`), JSON.stringify(results, null, 2));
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

/** The owner's look (ui.* keys as his realm.db holds them), applied once and followed by one reload. */
const LOOK = {
  "ui.themeName.light": "one", "ui.themeName.dark": "rosepine", "ui.background": "rain-boulevard", "ui.groundAlpha": 55, "ui.paneAlpha": 0,
  "ui.backgroundOriginal": false, "ui.lowPower": false, "ui.fonts": { ui: "system", uiWeight: "medium", code: "bundled" }, "ui.sidebarWidth": 280,
  "ui.caret": { shape: "line", animation: "expand", glide: true, colour: "accent" }, "ui.documentsView": "list",
};

const fakeHome = fs.mkdtempSync(path.join(os.tmpdir(), "realm-library-folders-home-"));
const app = await launchLiveApp({
  name: "library-folders", inspect: true, timeoutMs: 60_000,
  args: ["--disable-renderer-backgrounding", "--disable-background-timer-throttling", "--disable-backgrounding-occluded-windows"],
  env: { HOME: fakeHome, REALM_FAKE_STANDS_IN: "claude,codex" },
});
console.log("PORTS", JSON.stringify(app.ports));
const { page } = app;
const ev = (expr) => page.eval(expr);

const STORE = `(() => { const el = document.querySelector('.app'); const k = Object.keys(el).find((x) => x.startsWith('__reactFiber$'));
  for (let f = el[k]; f; f = f.return) { const v = f.memoizedProps?.value; if (v && typeof v.getState === 'function') return v; } return null; })()`;
const stub = () => ev(`(() => { const w = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
  for (let n; (n = w.nextNode());) n.nodeValue = n.nodeValue.replace(/[\\w.+-]+@[\\w-]+(?:\\.[\\w-]+)+/g, "ada@example.com").replace(/\\/Users\\/[^/\\s]+/g, "/Users/ada");
  document.querySelectorAll(".hero-greeting em").forEach((e) => { e.textContent = "Ada"; });
  return true; })()`);
const settle = async () => {
  await page.send("Emulation.setFocusEmulationEnabled", { enabled: true });
  await page.send("Emulation.setDeviceMetricsOverride", { width: 1440, height: 900, deviceScaleFactor: 2, mobile: false });
  await page.send("Emulation.setEmulatedMedia", { features: [{ name: "prefers-reduced-transparency", value: "no-preference" }] });
  await ev(`(() => { const h = document.documentElement; h.removeAttribute('data-window-inactive');
    new MutationObserver(() => h.hasAttribute('data-window-inactive') && h.removeAttribute('data-window-inactive')).observe(h, { attributes: true }); return true; })()`);
};

/** The Documents pane on screen, and the home in it. */
const PANE = `[...document.querySelectorAll('.documents-pane')].find((p) => p.getBoundingClientRect().width > 0)`;
const HOME = `${PANE}?.querySelector('.docs-home')`;
const FOLDERS = [["Research", 24], ["Design", 12], ["Notes", 7], ["Exports", 31]];

try {
  await settle();
  await setupLiveSpace(page, "Atlas");
  const api = rpc(app.ports.server, await daemonToken(app.home));
  await api.ready;
  for (const [key, value] of Object.entries(LOOK)) await api.call("settings.set", { key, value });
  await page.send("Page.reload", {});
  await until(() => ev(`!!document.querySelector('.app')`), 30_000, "the app after reload");
  await settle();
  await ev(`window.realm.motion.set("off")`);
  await until(() => ev(`!matchMedia("(prefers-reduced-motion: reduce)").matches`), 5000, "motion on");

  const [space] = await api.call("spaces.list", {});
  const launch = await api.call("sessions.create", { spaceId: space.id, agentKind: "claude", model: "claude-opus-5-5", title: "Launch prep", permissionMode: "default" });
  const root = space.folderPath;
  console.log("SPACE ROOT", root.replace(fakeHome, "~"));

  // The space's folders, each holding as many stub files as its count says.
  for (const [name, n] of FOLDERS) {
    fs.mkdirSync(path.join(root, name), { recursive: true });
    for (let i = 1; i <= n; i++) fs.writeFileSync(path.join(root, name, `note ${String(i).padStart(2, "0")}.md`), `# ${name} ${i}\n`);
  }
  // Files this session made, real on disk so pictures draw thumbnails.
  const work = path.join(fakeHome, "work");
  fs.mkdirSync(work, { recursive: true });
  execFileSync("ffmpeg", ["-v", "error", "-f", "lavfi", "-i", "gradients=s=640x400:c0=0x1e1b4b:c1=0x6366f1:x0=0:y0=0:x1=640:y1=400", "-frames:v", "1", "-y", path.join(work, "launch-shot.png")]);
  fs.writeFileSync(path.join(work, "Q3 plan.md"), "# Q3 plan\n");
  fs.writeFileSync(path.join(work, "spec.pdf"), textPdf(2, 1));
  const now = Date.now();
  const esc = (s) => s.replaceAll("'", "''");
  const insert = (id, sessionId, seq, p, name, ext, ts) => `INSERT INTO artifacts (id, session_id, seq, kind, path, name, ext, ts) VALUES ('${esc(id)}', '${sessionId}', ${seq}, 'output', '${esc(p)}', '${esc(name)}', '${ext}', ${ts});`;
  const sql = ["launch-shot.png", "Q3 plan.md", "spec.pdf"].map((f, i) => insert(`${launch.session.id}:${i + 1}`, launch.session.id, i + 1, path.join(work, f), f, f.split(".").pop(), now - (i + 2) * 60_000));
  // A folder in the Library's index: a row whose path ends in a slash.
  const shared = path.join(fakeHome, "shared", "Field photos");
  fs.mkdirSync(shared, { recursive: true });
  sql.push(insert(`${launch.session.id}:9`, launch.session.id, 9, `${shared}/`, "Field photos", "", now - 60_000));
  execFileSync("sqlite3", [path.join(app.home, "realm.db"), `BEGIN; ${sql.join(" ")} COMMIT;`]);

  const openBeside = async () => {
    await ev(`(async () => { const st = ${STORE}.getState(); await st.openItem(${JSON.stringify(launch.itemId)});
      await st.openDocuments(${JSON.stringify(launch.session.environmentId)}, null, { sessionId: ${JSON.stringify(launch.session.id)} }); return true; })()`);
    await until(() => ev(`!!${HOME}?.querySelector('.lib-bar')`), 20_000, "the Documents home");
    await until(() => ev(`!${HOME}?.querySelector('.loading-mark') && !!${HOME}?.querySelector('section, .docs-home-note')`), 20_000, "the home's lists");
    await sleep(700);
  };
  const pickLibrary = () => ev(`(() => { const o = [...(${HOME}?.querySelectorAll('.docs-home-switch .seg-opt') ?? [])].find((x) => x.textContent.startsWith("Library")); if (!o) return false; o.querySelector('input').click(); return true; })()`);
  const view = async (v) => { await ev(`${STORE}.getState().setDocumentsView(${JSON.stringify(v)}).then(() => true)`); await sleep(700); };
  const FOLDER_ROWS = `[...(${HOME}?.querySelectorAll('section[aria-label=Folders] [role=listitem]') ?? [])]`;
  /** What each folder line is, measured in the window. */
  const lines = () => ev(`${FOLDER_ROWS}.map((el) => { const r = el.getBoundingClientRect(); const cs = getComputedStyle(el);
    const box = (q) => { const x = el.querySelector(q); if (!x) return null; const b = x.getBoundingClientRect(); return [b.x, b.y, b.width, b.height].map(Math.round); };
    return { name: el.querySelector('.nm')?.textContent ?? null, cls: el.className, x: Math.round(r.x), y: Math.round(r.y), w: Math.round(r.width), h: Math.round(r.height),
      tile: !!el.querySelector('.ft, .gf'), mark: el.querySelector('.file-mark')?.dataset.mark ?? null, bg: cs.backgroundColor,
      n: [...(el.querySelector('.n')?.childNodes ?? [])].filter((c) => c.nodeType === 3).map((c) => c.textContent).join('') || null,
      nName: el.querySelector('.n .visually-hidden')?.textContent ?? null, nBox: box('.n'), nameBox: box('.nm'), chev: el.querySelector('.chev') ? getComputedStyle(el.querySelector('.chev')).visibility : null }; })`);
  const hdMd = () => ev(`parseFloat(getComputedStyle(document.documentElement).getPropertyValue('--h-md'))`);
  const hover = (i) => ev(`(() => { ${FOLDER_ROWS}.forEach((el, j) => el.classList.toggle('hover', j === ${i})); return true; })()`);

  const shots = [];
  const theme = async (mode) => {
    await api.call("settings.set", { key: "ui.theme", value: mode });
    await until(() => ev(`document.documentElement.dataset.mode === ${JSON.stringify(mode)}`), 5000, `mode ${mode}`);
    await sleep(900);
  };
  const capture = async (surface, el, widths) => {
    for (const [mode, face] of [["light", "one"], ["dark", "rosepine"]]) {
      await theme(mode);
      for (const width of widths) {
        await ev(`(() => { const h = ${el}; h.style.maxWidth = ${JSON.stringify(width === "420" ? "420px" : "")}; return true; })()`);
        await sleep(500);
        const clip = await ev(`(() => { const r = ${el}.getBoundingClientRect(); return { x: r.left, y: r.top, width: r.width, height: Math.min(r.height, 640) }; })()`);
        await ev(`(() => { const r = document.documentElement; r.style.background = r.dataset.mode === "light" ? "#e9e9ec" : "#17181b"; return true; })()`);
        await stub();
        const file = path.join(OUT, `${TAG}-${mode}-${face}-${surface}-${width}.png`);
        await app.screenshot(file, clip);
        await ev(`(() => { document.documentElement.style.background = ""; const h = ${el}; h.style.maxWidth = ""; return true; })()`);
        shots.push(path.basename(file));
        console.log("SHOT", path.basename(file));
      }
    }
    await theme("dark");
  };
  await theme("dark");

  // 1. Rows: the Library side of the home, folders on top.
  await openBeside();
  await pickLibrary();
  await view("list");
  await until(() => ev(`${FOLDER_ROWS}.length === ${FOLDERS.length}`), 15_000, "the four folders");
  let ls = await lines();
  const rung = await hdMd();
  if (!BEFORE) {
    row("rows: every folder is a line with the folder mark and no tile", ls.every((l) => !l.tile && l.mark === "folder" && l.cls === "li folder"), ls.map((l) => ({ name: l.name, tile: l.tile, mark: l.mark })));
    row("rows: each line is the h-md rung tall", ls.every((l) => l.h === rung), { rung, heights: ls.map((l) => l.h) });
    row("rows: no fill at rest", ls.every((l) => l.bg === "rgba(0, 0, 0, 0)"), ls.map((l) => l.bg));
    row("rows: the count is the folder's file count", JSON.stringify(ls.map((l) => [l.name, Number(l.n)]).sort()) === JSON.stringify([...FOLDERS].sort()), ls.map((l) => [l.name, l.n]));
    row("rows: the count's accessible name says what it counts", JSON.stringify(ls.map((l) => [l.name, l.nName?.trim()]).sort()) === JSON.stringify(FOLDERS.map(([name, n]) => [name, n === 1 ? "item" : "items"]).sort()), ls.map((l) => [l.name, l.n, l.nName]));
    const rest = ls[1];
    await hover(1);
    await sleep(400);
    const lit = (await lines())[1];
    row("hover shows the chevron, which is hidden at rest", rest.chev === "hidden" && lit.chev === "visible", { rest: rest.chev, hover: lit.chev });
    row("hover moves nothing: the name and count keep their boxes", JSON.stringify([rest.nBox, rest.nameBox, rest.h]) === JSON.stringify([lit.nBox, lit.nameBox, lit.h]), { rest: [rest.nBox, rest.nameBox], hover: [lit.nBox, lit.nameBox] });
    row("hover lightens the line with a tint", lit.bg !== "rgba(0, 0, 0, 0)", lit.bg);
  } else console.log("LINES before rows", JSON.stringify(ls));
  await ev(`(() => { ${HOME}.querySelector('.docs-home-scroll')?.scrollTo(0, 0); return true; })()`);
  await hover(1);
  await capture("rows", HOME, ["wide", "420"]);
  await hover(-1);

  // 1b. The column labels name the files' columns, so they sit on the first head over files and never
  // on the Folders head, whose counts would read as Modified values under them. Checked at the top of
  // the Library side, in a folder holding a folder (Research, given Drafts here, after the rows above
  // counted it), and in one holding none (Notes), wide and at 420px.
  fs.mkdirSync(path.join(root, "Research", "Drafts"), { recursive: true });
  fs.writeFileSync(path.join(root, "Research", "Drafts", "draft 01.md"), "# Draft 1\n");
  const heads = () => ev(`[...(${HOME}?.querySelectorAll('section') ?? [])].filter((s) => s.querySelector(':scope > .lib-h'))
    .map((s) => ({ section: s.getAttribute('aria-label'), cols: s.querySelector(':scope > .lib-h').classList.contains('cols'),
      labels: [...s.querySelectorAll(':scope > .lib-h > .c')].map((c) => c.textContent) }))`);
  const into = async (name) => {
    await ev(`(() => { ${HOME}.querySelector('section[aria-label=Folders] .library-open[aria-label=${JSON.stringify(name)}]').click(); return true; })()`);
    await until(() => ev(`!!${HOME}?.querySelector('section[aria-label=Files]')`), 15_000, `the files of ${name}`);
    await sleep(500);
  };
  const up = async () => {
    await ev(`(() => { [...${HOME}.querySelectorAll('.lib-crumb button')].find((b) => b.textContent === "Library").click(); return true; })()`);
    await until(() => ev(`${FOLDER_ROWS}.length === ${FOLDERS.length}`), 15_000, "the top of the Library side");
  };
  const labelled = (hs, folders) => {
    const first = hs.find((h) => h.section !== "Folders");
    return hs.every((h) => h.section !== "Folders" || !h.cols) && (!first || (first.cols && first.labels.join() === "Made by,Modified"))
      && hs.filter((h) => h.cols).length <= 1 && hs.some((h) => h.section === "Folders") === folders;
  };
  for (const width of ["wide", "420"]) {
    await ev(`(() => { const h = ${HOME}; h.style.maxWidth = ${JSON.stringify(width === "420" ? "420px" : "")}; return true; })()`);
    await sleep(400);
    const top = await heads();
    if (!BEFORE) row(`rows ${width}: on the Library side the Folders head has no column labels, and the first head over files has them`, labelled(top, true), top);
    else console.log(`HEADS before top ${width}`, JSON.stringify(top));
    await into("Research");
    const withFolders = await heads();
    if (!BEFORE) row(`rows ${width}: in a folder holding a folder, the labels sit on Files and not on Folders`, labelled(withFolders, true) && withFolders.find((h) => h.section === "Files")?.cols === true, withFolders);
    else console.log(`HEADS before Research ${width}`, JSON.stringify(withFolders));
    await up();
    await into("Notes");
    const noFolders = await heads();
    if (!BEFORE) row(`rows ${width}: in a folder holding no folder, the labels sit on Files as on main`, labelled(noFolders, false) && noFolders[0]?.section === "Files" && noFolders[0].cols, noFolders);
    else console.log(`HEADS before Notes ${width}`, JSON.stringify(noFolders));
    await up();
  }
  await ev(`(() => { const h = ${HOME}; if (h) h.style.maxWidth = ""; return true; })()`);

  // 2. Cards: the same lines, two to a row.
  await view("grid");
  await until(() => ev(`${FOLDER_ROWS}.length === ${FOLDERS.length}`), 15_000, "the folders in cards");
  await hover(-1);
  ls = await lines();
  if (!BEFORE) {
    row("cards: every folder is a line with the folder mark and no tile", ls.every((l) => !l.tile && l.mark === "folder" && l.cls === "li folder"), ls.map((l) => ({ name: l.name, tile: l.tile, mark: l.mark })));
    row("cards: each line is the h-md rung tall, never the 56-tall card", ls.every((l) => l.h === rung), ls.map((l) => l.h));
    const tops = [...new Set(ls.map((l) => l.y))];
    const lefts = [...new Set(ls.map((l) => l.x))];
    row("cards: two to a row", tops.length === 2 && lefts.length === 2 && ls[0].y === ls[1].y && ls[0].x < ls[1].x, { tops, lefts });
    await ev(`(() => { const h = ${HOME}; h.style.maxWidth = "420px"; return true; })()`);
    await sleep(500);
    const narrow = await lines();
    await ev(`(() => { const h = ${HOME}; h.style.maxWidth = ""; return true; })()`);
    row("cards at the side panel's 420px: still two to a row", new Set(narrow.map((l) => l.x)).size === 2 && narrow.every((l) => l.h === rung), narrow.map((l) => [l.x, l.y, l.w, l.h]));
  } else console.log("LINES before cards", JSON.stringify(ls));
  await hover(1);
  await capture("cards", HOME, ["wide", "420"]);
  await view("list");

  // 3. The Library page: its folder row takes the same mark, with no tile under it.
  await ev(`(() => { ${STORE}.getState().setLibraryView("list"); ${STORE}.getState().openDestinationPage("library-page"); return true; })()`);
  const LIBPAGE = `document.querySelector('.libpage')`;
  await until(() => ev(`!!${LIBPAGE}?.querySelector('[data-entry]')`), 20_000, "the Library page's files");
  await sleep(800);
  const lib = await ev(`(() => { const row = [...${LIBPAGE}.querySelectorAll('.li[data-entry]')].find((r) => r.querySelector('.nm')?.textContent === 'Field photos');
    if (!row) return null; const ft = row.querySelector('.ft'); return { kind: ft?.dataset.kind ?? null, mark: ft?.querySelector('.file-mark')?.dataset.mark ?? null, glyph: !!ft?.querySelector(':scope > svg'), bg: ft ? getComputedStyle(ft).backgroundColor : null }; })()`);
  if (!BEFORE) row("Library page: the folder row wears the folder mark with no tile", lib?.kind === "folder" && lib.mark === "folder" && !lib.glyph && lib.bg === "rgba(0, 0, 0, 0)", lib);
  else console.log("LIBRARY before", JSON.stringify(lib));
  await capture("library-page", `(${LIBPAGE}.querySelector('.lib-scroll') ?? ${LIBPAGE})`, ["wide"]);

  results.shots = shots;
  fs.writeFileSync(path.join(OUT, `results-${TAG}.json`), JSON.stringify(results, null, 2));
  api.close();
} catch (e) {
  console.error("FAIL", e.stack ?? e.message);
  process.exitCode = 1;
  await app.screenshot(path.join(OUT, `${TAG}-failure.png`)).catch(() => {});
} finally {
  await app.stop();
  fs.rmSync(fakeHome, { recursive: true, force: true });
}
