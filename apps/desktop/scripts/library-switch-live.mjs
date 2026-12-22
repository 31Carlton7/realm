/**
 * Live check and captures for the Documents home's one switch, This session / Library (63-C), and its
 * honest totals.
 *
 *   pnpm build && LIVE_TAG=after LIVE_OUT_DIR=<dir> node apps/desktop/scripts/library-switch-live.mjs
 *
 * Boots the built app quietly on a scratch home with the scripted agent and seeds, with stub names
 * only: a session with eight files (pictures, a PDF, code, data), a session with more files than the
 * home loads in one page, a session with none, and a Library of added files longer than its page. It
 * checks which side the home opens on, that the pick survives closing and reopening the pane, that
 * every count is the server's `total`, that Show all is there only when a list is shorter than its
 * total, that a search names its matches on the side not shown and one click shows them, that the
 * switch does not move when the side changes, and that Reduce motion leaves only a fade. Then it shoots
 * each state in the owner's One light and Rosé Pine dark, wide and at the side panel's 420px.
 *
 * It also clicks Show all on a session with more files than one page and under a search, and checks
 * that the switch's label, the head's count and the link a search shows agree on the Library's number.
 *
 * Run with LIVE_TAG=before on a build of main: there is no switch there, so only the states that exist
 * are shot and nothing is checked. A tag starting "before-" runs every check on an older build of the
 * switch and records what it saw without failing. Results go to results-<tag>.json with the build's
 * head sha.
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
const OLD = TAG.startsWith("before");
const OUT = process.env.LIVE_OUT_DIR ?? process.env.LIVE_OUT ?? path.join(os.tmpdir(), "realm-library-switch-live");
fs.mkdirSync(OUT, { recursive: true });
const HEAD = execFileSync("git", ["-C", repoRoot, "rev-parse", "HEAD"], { encoding: "utf8" }).trim();

const results = { head: HEAD, tag: TAG, rows: [] };
const row = (name, pass, observed) => {
  results.rows.push({ name, pass, observed });
  if (!pass && !OLD) process.exitCode = 1;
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

const fakeHome = fs.mkdtempSync(path.join(os.tmpdir(), "realm-library-switch-home-"));
const app = await launchLiveApp({
  name: "library-switch", inspect: true, timeoutMs: 60_000,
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
  const profile = (await api.call("profiles.list", {}))[0];
  const made = async (title) => (await api.call("sessions.create", { spaceId: space.id, agentKind: "claude", model: "claude-opus-5-5", title, permissionMode: "default" }));
  const withFiles = await made("Launch prep");
  const many = await made("Bulk import");
  const none = await made("Fresh start");

  // Real files on disk, so pictures draw their thumbnails and a PDF its page.
  const work = path.join(fakeHome, "work");
  fs.mkdirSync(work, { recursive: true });
  const picture = (name, spec) => execFileSync("ffmpeg", ["-v", "error", "-f", "lavfi", "-i", spec, "-frames:v", "1", "-y", path.join(work, name)]);
  picture("atlas-launch-shot.png", "gradients=s=640x400:c0=0x1e1b4b:c1=0x6366f1:x0=0:y0=0:x1=640:y1=400");
  picture("usage-chart.png", "gradients=s=640x400:c0=0xf8fafc:c1=0x93c5fd:x0=0:y0=400:x1=0:y1=0");
  picture("hero-dusk.png", "gradients=s=640x400:c0=0xf59e0b:c1=0x312e81:x0=0:y0=0:x1=0:y1=400");
  fs.writeFileSync(path.join(work, "atlas-spec.pdf"), textPdf(3, 2));
  fs.writeFileSync(path.join(work, "Atlas Q3 plan.md"), "# Q3 plan\n\nShip the launch.\n");
  fs.writeFileSync(path.join(work, "pricing.csv"), "plan,price\nfree,0\npro,20\n");
  fs.writeFileSync(path.join(work, "onboard.ts"), "export const steps = [\"welcome\", \"space\"];\n");
  fs.writeFileSync(path.join(work, "metrics.json"), "{\"weekly\": 1200}\n");
  const sessionFiles = ["atlas-launch-shot.png", "Atlas Q3 plan.md", "atlas-spec.pdf", "usage-chart.png", "pricing.csv", "onboard.ts", "hero-dusk.png", "metrics.json"];
  const bulk = path.join(work, "import");
  fs.mkdirSync(bulk);
  const bulkFiles = Array.from({ length: 130 }, (_, i) => `row ${String(i + 1).padStart(3, "0")}.md`);
  for (const f of bulkFiles) fs.writeFileSync(path.join(bulk, f), `# ${f}\n`);

  // The index rows a session's Write would leave, written straight into the scratch home's realm.db.
  const now = Date.now();
  const sql = [];
  const esc = (s) => s.replaceAll("'", "''");
  const index = (sessionId, files, dir, start) => files.forEach((f, i) => {
    const p = path.join(dir, f);
    const ext = f.split(".").pop().toLowerCase();
    sql.push(`INSERT INTO artifacts (id, session_id, seq, kind, path, name, ext, ts) VALUES ('${esc(`${sessionId}:${start + i}:${p}`)}', '${sessionId}', ${start + i}, 'output', '${esc(p)}', '${esc(f)}', '${ext}', ${now - (start + i) * 60_000});`);
  });
  index(withFiles.session.id, sessionFiles, work, 1);
  index(many.session.id, bulkFiles, bulk, 100);
  execFileSync("sqlite3", [path.join(app.home, "realm.db"), `BEGIN; ${sql.join(" ")} COMMIT;`]);

  // A Library of added files, longer than the home's page of 60; two of them say "budget".
  const added = path.join(fakeHome, "added");
  fs.mkdirSync(added);
  const addedNames = ["budget 2027.csv", "budget review.md", ...Array.from({ length: 73 }, (_, i) => `reading ${String(i + 1).padStart(2, "0")}.md`)];
  const addedPaths = addedNames.map((n) => { fs.writeFileSync(path.join(added, n), `# ${n}\n`); return path.join(added, n); });
  await api.call("library.add", { profileId: profile.id, paths: addedPaths });

  // In the space's own folder, a folder and a file that also say "budget", so a search finds them there.
  const root = await ev(`(() => { const st = ${STORE}.getState(); return Object.values(st.environments).flat().find((e) => e.id === ${JSON.stringify(withFiles.session.environmentId)})?.path ?? null; })()`);
  if (root) {
    fs.mkdirSync(path.join(root, "budget-notes"), { recursive: true });
    fs.writeFileSync(path.join(root, "budget-notes", "march.md"), "# March\n");
    fs.writeFileSync(path.join(root, "budget-plan.md"), "# Budget plan\n");
  }
  console.log("ROOT seeded", !!root);

  const truth = async (scope, query = "") => (await api.call("library.artifacts", { ...scope, perFile: true, query, limit: scope.sessionId ? 100 : 60 })).total;
  const libraryTotal = await truth({ profileId: profile.id });
  const withFilesTotal = await truth({ sessionId: withFiles.session.id });
  const manyTotal = await truth({ sessionId: many.session.id });
  console.log("TOTALS", JSON.stringify({ libraryTotal, withFilesTotal, manyTotal }));

  /** Show a session and its side pane's Documents, as ⌘⇧D does. */
  const openBeside = async (s) => {
    await ev(`(async () => { const st = ${STORE}.getState(); await st.openItem(${JSON.stringify(s.itemId)});
      await st.openDocuments(${JSON.stringify(s.session.environmentId)}, null, { sessionId: ${JSON.stringify(s.session.id)} }); return true; })()`);
    await until(() => ev(`!!${HOME}?.querySelector('.lib-bar')`), 20_000, "the Documents home");
    await until(() => ev(`!${HOME}?.querySelector('.loading-mark') && !!${HOME}?.querySelector('section, .docs-home-note')`), 20_000, "the home's lists");
    await sleep(700);
  };
  const docsItem = () => ev(`(() => { const st = ${STORE}.getState(); return st.items.find((i) => i.kind === 'documents')?.id ?? null; })()`);
  const closeDocs = async () => {
    const id = await docsItem();
    await ev(`${STORE}.getState().closeFromLayout(${JSON.stringify(id)}).then(() => true)`);
    await until(() => ev(`!${PANE}`), 10_000, "the pane closed");
  };
  const state = () => ev(`(() => { const h = ${HOME}; if (!h) return null;
    const sw = h.querySelector('.docs-home-switch');
    const opts = sw ? [...sw.querySelectorAll('.seg-opt')].map((o) => ({ label: o.textContent.replace(/[\\d,]+$/, '').trim(), n: o.querySelector('.n')?.textContent ?? null, on: o.querySelector('input').checked })) : null;
    const box = sw?.getBoundingClientRect();
    return { switch: opts, side: opts?.find((o) => o.on)?.label ?? null, box: box ? [box.x, box.y, box.width, box.height].map(Math.round) : null,
      sections: [...h.querySelectorAll('section[aria-label]')].map((s) => s.getAttribute('aria-label')),
      showAll: [...h.querySelectorAll('.docs-home-more')].map((b) => b.textContent.trim()),
      elsewhere: h.querySelector('.docs-home-elsewhere')?.textContent.trim() ?? null,
      head: [...h.querySelectorAll('.lib-h')].map((x) => x.textContent.trim()),
      rows: h.querySelectorAll('.lib-rows [role=listitem], .lib-grid [role=listitem]').length,
      meta: [...h.querySelectorAll('.meta')].map((m) => m.textContent.trim()).find((t) => /^[\\d,]+ items?|^Empty/.test(t)) ?? null,
      query: h.querySelector('.desktop-search input')?.value ?? null }; })()`);
  /** Where the switch, the rows and the words under them start and end, in CSS px. */
  const align = () => ev(`(() => { const h = ${HOME}; const r = (el) => { if (!el) return null; const b = el.getBoundingClientRect(); return [Math.round(b.left), Math.round(b.right)]; };
    const ink = (el) => { if (!el) return null; const range = document.createRange(); range.selectNodeContents(el); const b = range.getBoundingClientRect(); return Math.round(b.left); };
    const li = h.querySelector('.docs-home-side .li');
    return { switch: r(h.querySelector('.docs-home-switch')), row: r(li), mark: r(li?.querySelector('.ft')), rowName: ink(li?.querySelector('.nm')), more: ink(h.querySelector('.docs-home-more')),
      elsewhere: ink(h.querySelector('.docs-home-elsewhere')), none: ink(h.querySelector('.docs-home-none')), note: ink(h.querySelector('.docs-home-note:not(.docs-home-none)')) }; })()`);
  const pick = (label) => ev(`(() => { const o = [...(${HOME}?.querySelectorAll('.docs-home-switch .seg-opt') ?? [])].find((x) => x.textContent.startsWith(${JSON.stringify(label)})); if (!o) return false; o.querySelector('input').click(); return true; })()`);
  const search = async (word) => {
    await ev(`(() => { const input = ${HOME}.querySelector('.desktop-search input');
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value").set.call(input, ${JSON.stringify(word)});
      input.dispatchEvent(new Event("input", { bubbles: true })); return true; })()`);
    await sleep(1200);
  };
  const numberOf = (s) => (s === null || s === undefined ? null : Number(String(s).replace(/,/g, "")));

  const shots = [];
  const theme = async (mode) => {
    await api.call("settings.set", { key: "ui.theme", value: mode });
    await until(() => ev(`document.documentElement.dataset.mode === ${JSON.stringify(mode)}`), 5000, `mode ${mode}`);
    await sleep(900);
  };
  /** The home at the pane's own width ("wide") and held to the side panel's 420px, each look. */
  const shoot = async (surface) => {
    for (const [mode, face] of [["light", "one"], ["dark", "rosepine"]]) {
      await theme(mode);
      for (const width of ["wide", "420"]) {
        await ev(`(() => { const h = ${HOME}; h.style.maxWidth = ${JSON.stringify(width === "wide" ? "" : "420px")}; h.querySelector('.docs-home-scroll')?.scrollTo(0, 0); return true; })()`);
        await sleep(500);
        const clip = await ev(`(() => { const r = ${HOME}.getBoundingClientRect(); return { x: r.left, y: r.top, width: r.width, height: Math.min(r.height, 760) }; })()`);
        await ev(`(() => { const r = document.documentElement; r.style.background = r.dataset.mode === "light" ? "#e9e9ec" : "#17181b"; return true; })()`);
        await stub();
        const file = path.join(OUT, `${TAG}-${mode}-${face}-${surface}-${width}.png`);
        await app.screenshot(file, clip);
        await ev(`(() => { document.documentElement.style.background = ""; return true; })()`);
        shots.push(path.basename(file));
        console.log("SHOT", path.basename(file));
      }
    }
    await ev(`(() => { const h = ${HOME}; h.style.maxWidth = ""; return true; })()`);
    await theme("dark");
  };
  await theme("dark");

  // 1. A session with files opens on This session.
  await openBeside(withFiles);
  let s = await state();
  if (!BEFORE) {
    row("a session with files opens on This session", s.side === "This session", s.side);
    row("This session's count is the server's total", numberOf(s.switch?.[0]?.n) === withFilesTotal, { shown: s.switch?.[0]?.n, total: withFilesTotal });
    // The Library side also lists the space's one folder, and its label counts what the side lists.
    const spaceFolders = root ? 1 : 0;
    row("Library's count is the server's total (plus the space's folder), not the page of 60", numberOf(s.switch?.[1]?.n) === libraryTotal + spaceFolders && libraryTotal > 60, { shown: s.switch?.[1]?.n, total: libraryTotal, folders: spaceFolders });
    row("a list as long as its total has no Show all", s.showAll.length === 0 && s.rows === withFilesTotal, { showAll: s.showAll, rows: s.rows });
  } else console.log("STATE before session", JSON.stringify(s));
  await shoot("session");

  // 2. The Library side: shorter than its total, so it ends in Show all N.
  if (!BEFORE) {
    const before = s.box;
    await pick("Library");
    await sleep(600);
    s = await state();
    row("picking Library shows the Library side", s.side === "Library" && s.sections.includes("Library") && !s.sections.includes("This session"), { side: s.side, sections: s.sections });
    row("the Library ends in Show all N with N the server's total", s.showAll.includes(`Show all ${libraryTotal.toLocaleString("en-US")}`), { showAll: s.showAll, total: libraryTotal });
    row("the switch's box is the same on either side", JSON.stringify(before) === JSON.stringify(s.box), { session: before, library: s.box });
  } else {
    await ev(`(() => { ${HOME}.querySelector('section[aria-label=Library]')?.scrollIntoView(); return true; })()`);
  }
  await shoot("library");

  // 3. The pick survives closing the pane and opening it again.
  if (!BEFORE) {
    await closeDocs();
    await openBeside(withFiles);
    s = await state();
    row("the pick is remembered after closing and reopening the pane", s.side === "Library", s.side);
    await pick("This session");
    await sleep(500);
  }

  // 4. A search with its matches on the side not shown.
  await search("budget");
  s = await state();
  if (!BEFORE) {
    const inLibrary = await truth({ profileId: profile.id }, "budget");
    // The Library's matches, plus the folder and the file the space's own folder holds.
    const said = numberOf(s.elsewhere?.split(" ")[0]);
    row("a search with matches only in the Library says so on This session", s.side === "This session" && / in Library$/.test(s.elsewhere ?? "") && said >= inLibrary, { side: s.side, elsewhere: s.elsewhere, indexTotal: inLibrary });
    results.align = { search: await align() };
  } else console.log("STATE before search", JSON.stringify(s));
  await shoot("search");
  if (!BEFORE) {
    await ev(`(() => { ${HOME}.querySelector('.docs-home-elsewhere').click(); return true; })()`);
    await sleep(600);
    s = await state();
    row("clicking N in Library switches to the Library", s.side === "Library" && s.rows >= 2, { side: s.side, rows: s.rows });
    const link = numberOf(results.rows.at(-2).observed.elsewhere?.split(" ")[0]);
    const label = numberOf(s.switch?.[1]?.n);
    const meta = numberOf(s.meta?.split(" ")[0]);
    row("during a search the link, the switch's Library label and the head's count are one number", link !== null && link === label && label === meta, { link, label, meta, rows: s.rows });
    await shoot("search-library");
    await search("atlas");
    s = await state();
    const inSession = await truth({ sessionId: withFiles.session.id }, "atlas");
    row("on the Library side a search names what this session holds", s.elsewhere === `${inSession} in this session`, { elsewhere: s.elsewhere, total: inSession });
    await ev(`(() => { ${HOME}.querySelector('.docs-home-elsewhere').click(); return true; })()`);
    await sleep(600);
    s = await state();
    row("clicking N in this session switches back", s.side === "This session" && s.rows === inSession, { side: s.side, rows: s.rows });
  }
  await search("");

  // 5. Reduce motion: the list still fades, and nothing moves.
  if (!BEFORE) {
    await ev(`window.realm.motion.set("on")`);
    await until(() => ev(`matchMedia("(prefers-reduced-motion: reduce)").matches`), 5000, "reduce motion");
    await pick("Library");
    const motion = await ev(`(() => { const side = ${HOME}.querySelector('.docs-home-side');
      const anims = side.getAnimations().map((a) => ({ name: a.animationName, props: [...new Set(a.effect.getKeyframes().flatMap((k) => Object.keys(k).filter((p) => !['offset', 'easing', 'composite', 'computedOffset'].includes(p))))] }));
      const moved = [side, ...side.querySelectorAll('*')].filter((el) => getComputedStyle(el).transform !== 'none').length;
      return { anims, transformed: moved }; })()`);
    row("with Reduce motion the list only fades: opacity, no transform", motion.anims.length > 0 && motion.anims.every((a) => a.props.every((p) => p === "opacity")) && motion.transformed === 0, motion);
    await ev(`window.realm.motion.set("off")`);
    await until(() => ev(`!matchMedia("(prefers-reduced-motion: reduce)").matches`), 5000, "motion on");
  }

  // 6. A session with more files than one page: its count is the total and it ends in Show all.
  if (!BEFORE) {
    await openBeside(many);
    s = await state();
    row("a session with more files than a page counts them all", numberOf(s.switch?.[0]?.n) === manyTotal && manyTotal > 100, { shown: s.switch?.[0]?.n, total: manyTotal });
    row("and ends in Show all N", s.side === "This session" && s.showAll.includes(`Show all ${manyTotal}`), { side: s.side, showAll: s.showAll });
    results.align = { ...results.align, session: await align() };
    const { search: sa, session: ss } = results.align;
    row("the switch spans the rows, and the words under the list start where the note's and the rows' marks do",
      JSON.stringify(ss.switch) === JSON.stringify(ss.row) && sa.elsewhere === sa.none && ss.more === ss.mark?.[0],
      { switch: ss.switch, row: ss.row, elsewhere: sa.elsewhere, noMatches: sa.none, showAll: ss.more, mark: ss.mark?.[0] });
  }

  // 7. A session with no files opens on the Library.
  if (!BEFORE) {
    await openBeside(none);
    s = await state();
    row("a session with no files opens on the Library", s.side === "Library" && numberOf(s.switch?.[0]?.n) === 0, { side: s.side, n: s.switch?.[0]?.n });
  }

  // 8. A Documents pane of its own serves no session: no switch, the Library under its plain head.
  await closeDocs();
  await ev(`(async () => { const st = ${STORE}.getState(); const sid = st.items.find((i) => i.kind === 'session')?.spaceId; await st.openDocuments(null, null, false, sid); return true; })()`);
  await until(() => ev(`!!${HOME}?.querySelector('.lib-bar')`), 20_000, "the session-less home");
  await until(() => ev(`!!${HOME}?.querySelector('section[aria-label=Library]')`), 20_000, "its Library");
  await sleep(700);
  s = await state();
  if (!BEFORE) row("a pane with no session has no switch and the Library under its head", s.switch === null && s.head.some((h) => h.startsWith("Library")) && s.sections.includes("Library"), { switch: s.switch, head: s.head });
  else console.log("STATE before no-session", JSON.stringify(s));
  await shoot("no-session");

  // 9. Show all on a session with more files than one page, and under a search: what the click shows.
  if (!BEFORE) {
    await closeDocs();
    await openBeside(many);
    await pick("This session");
    await sleep(400);
    await shoot("showall-pre");
    await ev(`(() => { [...${HOME}.querySelectorAll('.docs-home-more')].find((b) => b.textContent.startsWith('Show all'))?.click(); return true; })()`);
    await sleep(500);
    await until(async () => !(await ev(`!!${HOME}`)) || (await state()).rows >= manyTotal, 10_000, "the session's files").catch(() => {});
    const after = await ev(`!!${HOME} && ${PANE}.getBoundingClientRect().width > 0`) ? await state() : null;
    const page = await ev(`document.querySelector('.library-page, [data-destination=library-page]') ? 'library page' : null`).catch(() => null);
    const names = after ? await ev(`[...${HOME}.querySelectorAll('.docs-home-side .nm')].map((n) => n.textContent)`) : [];
    row("Show all on This session shows that session's every file in place", after !== null && after.side === "This session" && after.rows === manyTotal && names.every((n) => n.startsWith("row ")),
      { rows: after?.rows ?? null, total: manyTotal, side: after?.side ?? null, foreign: names.filter((n) => !n.startsWith("row ")).length, page });
    await sleep(300);
    if (after) {
      await ev(`(() => { const sc = ${HOME}.querySelector('.docs-home-scroll'); sc.scrollTo(0, sc.scrollHeight); return true; })()`);
      await sleep(400);
      await shoot("showall");
    } else {
      for (const [mode, face] of [["light", "one"], ["dark", "rosepine"]]) {
        await theme(mode);
        await stub();
        const file = path.join(OUT, `${TAG}-${mode}-${face}-showall-window.png`);
        await app.screenshot(file);
        shots.push(path.basename(file));
      }
    }
    if (after) {
      await pick("Library");
      await sleep(400);
      await search("reading");
      const inReading = await truth({ profileId: profile.id }, "reading");
      await ev(`(() => { [...${HOME}.querySelectorAll('.docs-home-more')].find((b) => b.textContent.startsWith('Show all'))?.click(); return true; })()`);
      await until(async () => (await state()).rows >= inReading, 10_000, "the search's matches").catch(() => {});
      s = await state();
      const shownNames = await ev(`[...${HOME}.querySelectorAll('.docs-home-side .nm')].map((n) => n.textContent)`);
      row("Show all under a search shows every match in place, the search still on", s.rows === inReading && inReading > 60 && s.query === "reading" && shownNames.every((n) => n.startsWith("reading")),
        { rows: s.rows, total: inReading, query: s.query });
    }
  }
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
