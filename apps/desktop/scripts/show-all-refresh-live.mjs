/**
 * Live check for the Documents home's Show all through a refresh: a list paged past its first page keeps
 * its rows when the session touches a file, and under a name sort a page coming in never moves a row
 * already shown.
 *
 *   pnpm build && LIVE_TAG=after LIVE_OUT_DIR=<dir> LIVE_SHOTS_DIR=<dir> node apps/desktop/scripts/show-all-refresh-live.mjs
 *
 * Boots the built app quietly on a scratch home with the scripted agent (nothing bills) and seeds, with
 * stub names only, a session of 450 files: more than two pages on either side (This session pages by
 * 100, the Library by 60). It opens Show all on the session, pages it in to its third page, then fires a
 * burst of beats, each a file the session writes (an index row and the Write tool call that made it),
 * one of them in the same task as a page being asked for. A probe in the page reads every frame: the
 * row count never drops below what was loaded, every row loaded stays, no row is listed twice, and the
 * row in the middle of the view moves by no more than one row (new files join at the top, so scrollTop
 * itself moves as the browser keeps the view anchored). Then, on the Library side sorted by name, it
 * pages in and checks that no row already shown moved down. Last, one shot per theme (One light, Rosé Pine dark) at the end
 * of the refreshed list.
 *
 * Writes `<tag>.tsv` (the build's head sha, then one row per check) to LIVE_OUT_DIR and its shots to
 * LIVE_SHOTS_DIR. LIVE_TAG=before records what it saw without failing.
 */
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { launchLiveApp, repoRoot, sleep, until } from "./lib/live-app.mjs";
import { daemonToken, tokenProtocols } from "./lib/daemon-token.mjs";
import { setupLiveSpace } from "./lib/onboarding.mjs";

const TAG = process.env.LIVE_TAG ?? "after";
const BEFORE = TAG.startsWith("before");
const OUT = process.env.LIVE_OUT_DIR ?? path.join(os.tmpdir(), "realm-show-all-refresh-live");
const SHOTS = process.env.LIVE_SHOTS_DIR ?? OUT;
fs.mkdirSync(OUT, { recursive: true });
fs.mkdirSync(SHOTS, { recursive: true });
const HEAD = execFileSync("git", ["-C", repoRoot, "rev-parse", "HEAD"], { encoding: "utf8" }).trim();

const TSV = path.join(OUT, `${TAG}.tsv`);
fs.writeFileSync(TSV, `head\t${HEAD}\n`);
const row = (name, pass, observed) => {
  if (!pass && !BEFORE) process.exitCode = 1;
  const line = `${pass ? "PASS" : "FAIL"}\t${name}\t${JSON.stringify(observed)}`;
  fs.appendFileSync(TSV, `${line}\n`);
  console.log(line);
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

/** The owner's look, as library-switch-live.mjs applies it: once, then one reload. */
const LOOK = {
  "ui.themeName.light": "one", "ui.themeName.dark": "rosepine", "ui.background": "rain-boulevard", "ui.groundAlpha": 55, "ui.paneAlpha": 0,
  "ui.backgroundOriginal": false, "ui.lowPower": false, "ui.fonts": { ui: "system", uiWeight: "medium", code: "bundled" }, "ui.sidebarWidth": 280,
  "ui.caret": { shape: "line", animation: "expand", glide: true, colour: "accent" }, "ui.documentsView": "list",
};

const fakeHome = fs.mkdtempSync(path.join(os.tmpdir(), "realm-show-all-refresh-home-"));
const app = await launchLiveApp({
  name: "show-all-refresh", inspect: true, timeoutMs: 60_000,
  args: ["--disable-renderer-backgrounding", "--disable-background-timer-throttling", "--disable-backgrounding-occluded-windows"],
  env: { HOME: fakeHome, REALM_FAKE_STANDS_IN: "claude,codex" },
});
console.log("PORTS", JSON.stringify(app.ports));
const { page } = app;
const ev = (expr) => page.eval(expr);
const js = (v) => JSON.stringify(v);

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

const PANE = `[...document.querySelectorAll('.documents-pane')].find((p) => p.getBoundingClientRect().width > 0)`;
const HOME = `${PANE}?.querySelector('.docs-home')`;
const SCROLL = `${HOME}?.querySelector('.docs-home-scroll')`;
/** The ids of the rows the side on screen lists, in order. */
const IDS = `[...(${HOME}?.querySelectorAll('.docs-home-side [data-entry]') ?? [])].map((r) => r.dataset.entry)`;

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

  const [space] = await api.call("spaces.list", {});
  const profile = (await api.call("profiles.list", {}))[0];
  const bulk = await api.call("sessions.create", { spaceId: space.id, agentKind: "claude", model: "claude-opus-5-5", title: "Bulk import", permissionMode: "default" });
  const sessionId = bulk.session.id;

  /* 450 files, newest first by number. Their names do not sort in time order ("entry 1", "entry 10",
     "entry 100"), so a page of later numbers sorts in among the earlier ones under a name sort. */
  const dir = path.join(fakeHome, "work", "import");
  fs.mkdirSync(dir, { recursive: true });
  const db = path.join(app.home, "realm.db");
  const esc = (s) => s.replaceAll("'", "''");
  let seq = 0;
  const indexRow = (name, ts) => {
    const p = path.join(dir, name);
    fs.writeFileSync(p, `# ${name}\n`);
    seq++;
    return `INSERT INTO artifacts (id, session_id, seq, kind, path, name, ext, ts) VALUES ('${esc(`${sessionId}:${seq}:${p}`)}', '${sessionId}', ${seq}, 'output', '${esc(p)}', '${esc(name)}', 'md', ${ts});`;
  };
  const now = Date.now();
  const seed = Array.from({ length: 450 }, (_, i) => indexRow(`entry ${i + 1}.md`, now - (i + 1) * 60_000));
  execFileSync("sqlite3", [db, `BEGIN; ${seed.join(" ")} COMMIT;`]);
  const total = async (scope) => (await api.call("library.artifacts", { ...scope, perFile: true, limit: 1 })).total;
  console.log("TOTALS", js({ session: await total({ sessionId }), library: await total({ profileId: profile.id }) }));

  /** A file the session writes: its index row, then the Write tool call that touched it, which is the beat. */
  let beats = 0;
  const beat = (extra = "") => {
    beats++;
    const name = `fresh ${beats}.md`;
    execFileSync("sqlite3", [db, indexRow(name, Date.now())]);
    return ev(`(() => { ${extra} const st = ${STORE}.getState();
      st.applySessionEvent({ sessionId: ${js(sessionId)}, seq: ${10_000 + beats}, ephemeral: false,
        event: { type: "tool_call", ts: Date.now(), payload: { toolUseId: ${js(`w${beats}`)}, name: "Write", input: { file_path: ${js(path.join(dir, name))} }, parentToolUseId: null } } });
      return true; })()`);
  };

  await ev(`(async () => { const st = ${STORE}.getState(); await st.openItem(${js(bulk.itemId)});
    await st.openDocuments(${js(bulk.session.environmentId)}, null, { sessionId: ${js(sessionId)} }); return true; })()`);
  await until(() => ev(`!!${HOME}?.querySelector('.docs-home-switch')`), 20_000, "the Documents home");
  await sleep(700);
  const pick = (label) => ev(`(() => { const o = [...(${HOME}?.querySelectorAll('.docs-home-switch .seg-opt') ?? [])].find((x) => x.textContent.startsWith(${js(label)})); o?.querySelector('input').click(); return !!o; })()`);
  const showAll = () => ev(`(() => { const b = [...${HOME}.querySelectorAll('.docs-home-more')].find((x) => x.textContent.startsWith('Show all')); b?.click(); return !!b; })()`);
  const count = () => ev(`${IDS}.length`);
  /** Scroll to the end until the list holds at least `rows`, then back off the end so it stops paging. */
  const pageTo = async (rows) => {
    for (let tries = 0; tries < 20 && (await count()) < rows; tries++) {
      const had = await count();
      await ev(`(() => { const sc = ${SCROLL}; sc.scrollTo(0, sc.scrollHeight); return true; })()`);
      await until(async () => (await count()) > had, 5000, "a page").catch(() => {});
      await ev(`(() => { const sc = ${SCROLL}; sc.scrollTo(0, sc.scrollHeight / 2); return true; })()`);
      await sleep(300);
    }
    return count();
  };

  // 1. This session, Show all, paged in to its third page, scrolled into it.
  await pick("This session");
  await showAll();
  const held = await pageTo(201);
  await ev(`(() => { const sc = ${SCROLL}; const rows = sc.querySelectorAll('.docs-home-side [data-entry]'); rows[Math.min(rows.length - 1, 230)].scrollIntoView({ block: "center" }); return true; })()`);
  await sleep(500);
  row("Show all paged this session past its second page", held > 200, { rows: held });

  /* The probe: every frame, the rows on screen against what was loaded before the burst. */
  const startProbe = () => ev(`(() => {
    const sc = ${SCROLL}; const first = ${IDS}; const h = sc.querySelector('.docs-home-side .li').getBoundingClientRect().height;
    const mid = sc.getBoundingClientRect().top + sc.clientHeight / 2;
    const at = (id) => sc.querySelector('.docs-home-side [data-entry="' + CSS.escape(id) + '"]');
    const anchor = [...sc.querySelectorAll('.docs-home-side [data-entry]')].find((r) => r.getBoundingClientRect().bottom >= mid)?.dataset.entry;
    const anchorTop = at(anchor).getBoundingClientRect().top;
    const p = window.__refreshProbe = { held: first.length, minRows: first.length, missing: [], twice: [], top: sc.scrollTop, maxScroll: 0, maxShift: 0, anchorGone: false, rowHeight: h, frames: 0, on: true };
    const look = () => {
      const ids = ${IDS}; const seen = new Set(ids);
      p.frames++; p.minRows = Math.min(p.minRows, ids.length);
      for (const id of first) if (!seen.has(id) && !p.missing.includes(id)) p.missing.push(id);
      if (seen.size !== ids.length) for (const id of ids.filter((x, i) => ids.indexOf(x) !== i)) if (!p.twice.includes(id)) p.twice.push(id);
      p.maxScroll = Math.max(p.maxScroll, Math.abs(sc.scrollTop - p.top));
      const r = at(anchor);
      if (r) p.maxShift = Math.max(p.maxShift, Math.abs(r.getBoundingClientRect().top - anchorTop)); else p.anchorGone = true;
      if (p.on) requestAnimationFrame(look);
    };
    requestAnimationFrame(look); return true; })()`);
  const stopProbe = () => ev(`(() => { const p = window.__refreshProbe; p.on = false; return { ...p, missing: p.missing.slice(0, 10), twice: p.twice.slice(0, 10) }; })()`);

  // 2. A burst of beats with the list still.
  await startProbe();
  for (let i = 0; i < 5; i++) { await beat(); await sleep(250); }
  await sleep(1500);
  const still = await stopProbe();
  row("through a burst of beats the row count never drops below what was loaded", still.minRows >= still.held, { held: still.held, minRows: still.minRows, frames: still.frames });
  row("every row loaded stays listed", still.missing.length === 0, { missing: still.missing });
  row("no row is listed twice", still.twice.length === 0, { twice: still.twice });
  row("the row in the middle of the view moves by no more than one row", !still.anchorGone && still.maxShift <= still.rowHeight + 1, { anchorGone: still.anchorGone, maxShift: Math.round(still.maxShift), rowHeight: Math.round(still.rowHeight), scrollTopMoved: Math.round(still.maxScroll) });

  // 3. A beat fired in the same task as a page being asked for: the end scrolled into view, then the beat.
  await startProbe();
  await beat(`const sc = ${SCROLL}; sc.scrollTo(0, sc.scrollHeight);`);
  for (let i = 0; i < 2; i++) { await sleep(150); await beat(); }
  await sleep(2000);
  const crossed = await stopProbe();
  const afterPage = await count();
  row("a beat during a page: the row count never drops below what was loaded", crossed.minRows >= crossed.held, { held: crossed.held, minRows: crossed.minRows, now: afterPage });
  row("a beat during a page: every row loaded stays listed", crossed.missing.length === 0, { missing: crossed.missing });
  row("a beat during a page: no row is listed twice", crossed.twice.length === 0, { twice: crossed.twice });
  row("a beat during a page: the page still came in", afterPage > crossed.held + 3, { held: crossed.held, now: afterPage });

  // 4. One shot per theme at the end of the refreshed, paged list.
  for (const [mode, face] of [["light", "one"], ["dark", "rosepine"]]) {
    await api.call("settings.set", { key: "ui.theme", value: mode });
    await until(() => ev(`document.documentElement.dataset.mode === ${js(mode)}`), 5000, `mode ${mode}`);
    await sleep(900);
    await ev(`(() => { const sc = ${SCROLL}; const rows = sc.querySelectorAll('.docs-home-side [data-entry]'); rows[rows.length - 1].scrollIntoView({ block: "end" }); return true; })()`);
    await sleep(500);
    const clip = await ev(`(() => { const r = ${HOME}.getBoundingClientRect(); return { x: r.left, y: r.top, width: r.width, height: Math.min(r.height, 760) }; })()`);
    await stub();
    const file = path.join(SHOTS, `${TAG}-${mode}-${face}-showall-refreshed.png`);
    await app.screenshot(file, clip);
    console.log("SHOT", path.basename(file));
  }

  // 5. The Library side, sorted by name: a page coming in moves no row already shown.
  await pick("Library");
  await sleep(500);
  await ev(`(() => { ${HOME}.querySelector('button[aria-label="Sort"]').click(); return true; })()`);
  await until(() => ev(`!!document.querySelector('.lib-sort')`), 5000, "the sort menu");
  await ev(`(() => { const m = [...document.querySelectorAll('.lib-sort [role^=menuitem]')].find((x) => x.textContent.trim().startsWith('Name')); m.click(); return true; })()`);
  await ev(`(() => { document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })); return true; })()`);
  await sleep(500);
  await showAll();
  await sleep(800);
  await ev(`(() => { ${SCROLL}.scrollTo(0, 0); return true; })()`);
  await sleep(300);
  const shown = await ev(IDS);
  const named = await pageTo(shown.length + 1);
  const later = await ev(IDS);
  const moved = shown.filter((id, i) => later.indexOf(id) !== i);
  row("with a name sort, the Library paged in past what was shown", named > shown.length, { before: shown.length, after: named });
  row("with a name sort, no row already shown moves when a page comes in", moved.length === 0, { moved: moved.length, first: moved.slice(0, 5) });

  api.close();
} catch (e) {
  console.error("FAIL", e.stack ?? e.message);
  fs.appendFileSync(TSV, `FAIL\tscript\t${JSON.stringify(e.message)}\n`);
  process.exitCode = 1;
  await app.screenshot(path.join(SHOTS, `${TAG}-failure.png`)).catch(() => {});
} finally {
  await app.stop();
  fs.rmSync(fakeHome, { recursive: true, force: true });
}
