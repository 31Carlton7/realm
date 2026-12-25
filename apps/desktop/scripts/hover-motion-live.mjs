/**
 * Hover motion audit: for every control the pointer can light, whether each change it makes eases in
 * AND out, measured with a real pointer in the built app.
 *
 *   pnpm build && LIVE_PARTS=session node apps/desktop/scripts/hover-motion-live.mjs
 *
 * Parts (LIVE_PARTS, comma separated; blank runs all, which takes longer than one CI check may):
 *   session   the session window: sidebar, top strip, transcript, prompter, side pane, and the tooltip;
 *             plus the calibration rows
 *   settings  every Settings page this OS draws
 *   space     the space page's and the profile page's tabs
 *   pages     the rail's destinations and the Library's, Connections', Schedules', You and Code review pages
 *   sheets    every sheet that opens without a server-side precondition
 *   panes     the other pane kinds: diff, agents, terminal, documents with a file, browser chrome, simulator,
 *             machine, viewer, outputs, checkpoints
 *   menus     the model picker, the prompter's add menu, a sidebar row's context menu, the pane's menu,
 *             the space menu and the command palette
 *   reduce    the session window again under prefers-reduced-motion: reduce
 *   transcript  a longer stub conversation (a plan, an edit, a held permission, path tokens, a footnote)
 *   extra     the tooltip, the space's ⋯ menu, a message's menu and the viewer pane
 *   mac       the Settings pages only a Mac draws (Dictation, Permissions, Computer use) and the tooltip
 *
 * How one control is measured. The pointer is parked off the page, so nothing is hovered. The control's
 * subtree, its next sibling and whatever an inventory rule would light from it (hover-motion-inventory.mjs,
 * asked with each :hover turned into an attribute on the control and its ancestors) are tracked: about
 * twenty computed properties on each, and on its ::before and ::after. Then the pointer is moved onto the
 * control with Input.dispatchMouseEvent while a sampler in the page reads every tracked value on every
 * animation frame for SAMPLE_MS and lists the running transitions and animations (getAnimations). The
 * pointer is parked again under a second sampler. A change eases in when a frame shows a value between
 * rest and hovered, or a transition of that property ran; the same for the way out. While the pointer is
 * on the control, every inventory selector is asked through querySelectorAll with :hover itself, so each
 * row is tied to the rules that really matched.
 *
 * Before anything is trusted, two controls the script adds itself, one with a 160ms background
 * transition and one without, are measured the same way (rows "calibration").
 *
 * Writes results.json (one record per control measured, per view), inventory.json and views.json to
 * LIVE_OUT_DIR / LIVE_OUT. Stub data only.
 */
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { daemonToken, tokenProtocols } from "./lib/daemon-token.mjs";
import { launchLiveApp, sleep, until } from "./lib/live-app.mjs";
import { setupLiveSpace } from "./lib/onboarding.mjs";
import { inventory } from "./hover-motion-inventory.mjs";

const OUT = process.env.LIVE_OUT_DIR ?? process.env.LIVE_OUT ?? path.join(os.tmpdir(), "realm-hover-motion-live");
fs.mkdirSync(OUT, { recursive: true });
const PARTS = (process.env.LIVE_PARTS || "session,menus,settings,space,pages,sheets,panes,reduce").split(",").map((s) => s.trim()).filter(Boolean);
const SAMPLE_MS = 380;
const BUDGET_MS = Number(process.env.HOVER_BUDGET_MS ?? 10.5 * 60_000);
const started = Date.now();
const TITLE = "Search migration";

const inv = inventory();
fs.writeFileSync(path.join(OUT, "inventory.json"), JSON.stringify(inv, null, 1));

const results = [];
const views = [];
const save = () => {
  fs.writeFileSync(path.join(OUT, "results.json"), JSON.stringify(results));
  fs.writeFileSync(path.join(OUT, "views.json"), JSON.stringify(views, null, 1));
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

const scratch = fs.mkdtempSync(path.join(os.tmpdir(), "realm-hover-motion-"));
const script = path.join(scratch, "script.json");
const TABLE = "| Store | Reads | Writes |\n| --- | --- | --- |\n| SQLite | fast | fast |\n| Files | slow | fast |";
fs.writeFileSync(script, JSON.stringify([
  { on: "Plan the search migration", emit: [
    { kind: "tool", name: "Read", input: { file_path: "notes/migration.md" }, result: "# Migration\nCopy titles first." },
    { kind: "tool", name: "Bash", input: { command: "ls notes", description: "List the notes" }, result: "migration.md\nrow-counts.csv" },
    { kind: "tool", name: "Task", input: { description: "Check the row counts", prompt: "Count the rows in each table.", subagent_type: "Explore" }, result: "Titles 1200, bodies 1180." },
    { kind: "text", text: `Three steps: copy the rows into SQLite, run both stores side by side, then switch reads over.\n\n${TABLE}\n\n\`\`\`sh\npnpm migrate --dry-run\n\`\`\`\n\nSee [the notes](https://example.com/notes) for the order.` },
  ] },
  { on: "Write the first step", emit: [
    { kind: "plan", planId: "p1", text: "Migration", steps: [{ text: "Copy titles", status: "completed" }, { text: "Copy bodies", status: "in_progress" }, { text: "Switch reads", status: "pending" }] },
    { kind: "tool", name: "Edit", input: { file_path: "notes/migration.md", old_string: "Copy titles first.", new_string: "Copy titles first, then bodies." }, result: "ok" },
    { kind: "text", text: "Edited \`notes/migration.md\` and \`src/store/search.ts\`. Next: the bodies.[^1]\n\n[^1]: Bodies are larger.\n\n- [ ] run the dry run\n- [x] copy titles" },
  ] },
  { on: "Run the dry run", emit: [
    { kind: "tool", name: "Bash", input: { command: "pnpm migrate --dry-run", description: "Run the dry run" }, needsPermission: true, asksInFullAccess: true, result: "ok", holdMs: 600000 },
  ] },
]));
const files = path.join(scratch, "files");
fs.mkdirSync(files);
fs.writeFileSync(path.join(files, "migration-notes.md"), "# Migration notes\n\nCopy titles first, then bodies.\n\n- one\n- two\n");
fs.writeFileSync(path.join(files, "row-counts.csv"), "table,rows\ntitles,1200\nbodies,1180\n");

const home = fs.mkdtempSync(path.join(os.tmpdir(), "realm-hover-motion-home-"));
const app = await launchLiveApp({
  name: "hover-motion",
  env: { HOME: home, REALM_FAKE_STANDS_IN: "claude,codex", REALM_FAKE_SCRIPT: script, REALM_HTML_MENUS: "1" },
  args: ["--disable-backgrounding-occluded-windows", "--disable-renderer-backgrounding", "--disable-background-timer-throttling"],
});
const page = app.page;
// A page that stops answering (a JS dialog, a hung handler) must cost one step, not the whole run.
const rawEval = page.eval.bind(page);
page.eval = (expr, extra) => Promise.race([rawEval(expr, extra), sleep(25_000).then(() => { throw new Error(`eval timed out: ${String(expr).slice(0, 80)}`); })]);
await page.send("Page.enable").catch(() => {});
page.on?.("Page.javascriptDialogOpening", () => { console.log("DIALOG dismissed"); page.send("Page.handleJavaScriptDialog", { accept: false }).catch(() => {}); });
const log = (m) => console.log(`${Math.round((Date.now() - started) / 1000)}s ${m}`);
const W = 1440, H = 900;
const mouse = (type, x, y, extra = {}) => page.send("Input.dispatchMouseEvent", { type, x, y, ...extra });
const key = async (k, code = k, vk = 27) => {
  await page.send("Input.dispatchKeyEvent", { type: "rawKeyDown", key: k, code, windowsVirtualKeyCode: vk });
  await page.send("Input.dispatchKeyEvent", { type: "keyUp", key: k, code, windowsVirtualKeyCode: vk });
};
const store = (expr) => `window.__hmStore.getState().${expr}`;
const act = (expr) => page.eval(`(async () => { await (${store(expr)}); return true; })()`).catch((e) => { console.log(`ACT ${expr}: ${e.message}`); return false; });

/** The page half: tracking, sampling and matching, installed once. */
const HELPER = `(() => {
  if (window.__hm) return true;
  const INV = ${JSON.stringify(inv.entries.map((e) => ({ id: e.id, live: e.live, probe: e.probe, host: e.host })))};
  for (const e of INV) { try { document.querySelector(e.live); e.ok = true; } catch { e.ok = false; } try { document.querySelector(e.probe); e.pok = true; } catch { e.pok = false; } }
  const PROPS = ["background-color","background-image","background-size","background-position","color","opacity","border-top-color","border-bottom-color","border-left-color","border-right-color","border-top-width","box-shadow","outline-color","outline-style","outline-width","text-decoration-color","text-decoration-line","transform","scale","translate","rotate","filter","visibility","display","fill","stroke","pointer-events"];
  const INTERACTIVE = 'button, a[href], [role=button], [role=menuitem], [role=menuitemradio], [role=menuitemcheckbox], [role=option], [role=tab], [role=treeitem], [role=row], [role=switch], [role=checkbox], [role=radio], [role=link], input:not([type=hidden]), select, textarea, summary, label, [tabindex]:not([tabindex="-1"]), [title], [data-tip]';
  const visible = (e) => { const r = e.getBoundingClientRect(); if (r.width < 2 || r.height < 2 || r.right < 0 || r.bottom < 0 || r.left > innerWidth || r.top > innerHeight) return false;
    return e.checkVisibility({ visibilityProperty: true }); };
  const hitPoint = (e) => { const r = e.getBoundingClientRect();
    const pts = [[0.5, 0.5], [0.25, 0.5], [0.75, 0.5], [0.5, 0.25], [0.5, 0.75], [0.1, 0.5], [0.9, 0.5]];
    for (const [fx, fy] of pts) { const x = Math.min(innerWidth - 1, Math.max(0, r.left + r.width * fx)), y = Math.min(innerHeight - 1, Math.max(0, r.top + r.height * fy));
      const at = document.elementFromPoint(x, y); if (at && (at === e || e.contains(at))) return { x, y, at }; }
    return null; };
  const sig = (e) => e.tagName.toLowerCase() + "." + [...e.classList].filter((c) => !/^(is-|has-)/.test(c)).sort().join(".") + "|" + (e.getAttribute("role") || "") + "|" + (e.parentElement ? [...e.parentElement.classList].sort().join(".") : "");
  const label = (e) => { const t = (e.getAttribute("aria-label") || e.getAttribute("title") || e.textContent || "").replace(/\\s+/g, " ").trim().slice(0, 48);
    const cls = [...e.classList].slice(0, 3).join("."); return e.tagName.toLowerCase() + (cls ? "." + cls : "") + (t ? ' "' + t + '"' : ""); };
  const path = (e) => { const out = []; for (let n = e; n && n !== document.body && out.length < 4; n = n.parentElement) out.unshift(n.tagName.toLowerCase() + (n.classList[0] ? "." + n.classList[0] : "")); return out.join(" > "); };
  const hm = window.__hm = { INV, candidates: [], nodes: [], seen: new Set() };
  hm.hovered = () => [...document.querySelectorAll(":hover")].filter((e) => e !== document.documentElement && e !== document.body && e.id !== "root").length;
  /** The controls on screen that may light: inventory hosts and interactive elements, one per signature. */
  hm.collect = (skip, scope) => {
    const root = scope ? document.querySelector(scope) || document : document;
    const set = new Set();
    for (const e of INV) { if (!e.ok) continue; for (const sel of [e.host, e.live.replace(/:hover(?![\\w-])/g, "")]) { if (!sel || sel === "*") continue; try { root.querySelectorAll(sel).forEach((n) => set.add(n)); } catch {} } }
    root.querySelectorAll(INTERACTIVE).forEach((n) => set.add(n));
    const out = []; const sigs = new Set(skip); const later = []; const lsigs = new Set();
    for (const n of set) {
      if (!n.isConnected || !visible(n)) continue;
      const s = sig(n); if (sigs.has(s)) continue;
      const p = hitPoint(n);
      if (!p) {
        // Not under the pointer yet (pointer-events: none until its row is hovered): its nearest
        // ancestor that is, for the second pass.
        let a = n.parentElement; while (a && a !== document.body && !hitPoint(a)) a = a.parentElement;
        if (a && a !== document.body && !lsigs.has(s)) { lsigs.add(s); later.push({ n, s, a }); }
        continue;
      }
      sigs.add(s); out.push({ n, s, p });
    }
    hm.candidates = out; hm.later = later;
    return { now: out.map((c, i) => ({ i, sig: c.s, label: label(c.n), path: path(c.n), x: c.p.x, y: c.p.y })),
      later: later.filter((l) => !sigs.has(l.s)).map((l) => ({ j: later.indexOf(l), sig: l.s, label: label(l.n), path: path(l.n) })) };
  };
  /** With its ancestor hovered (the pointer on the ancestor, away from it): is the control under the pointer now? */
  hm.homeOf = (j) => { const l = hm.later[j]; const r = l.a.getBoundingClientRect(); const own = l.n.getBoundingClientRect();
    const pts = [[r.left + 6, r.top + r.height / 2], [r.left + r.width * 0.25, r.top + r.height / 2], [r.left + r.width / 2, r.top + 4], [r.left + r.width / 2, r.bottom - 4]];
    for (const [x, y] of pts) { const at = document.elementFromPoint(x, y); if (at && l.a.contains(at) && !l.n.contains(at) && !(x >= own.left && x <= own.right && y >= own.top && y <= own.bottom)) return { x, y }; }
    return null; };
  hm.promote = (j) => { const l = hm.later[j]; const p = hitPoint(l.n); if (!p) return null; hm.candidates.push({ n: l.n, s: l.s, p }); return { i: hm.candidates.length - 1, x: p.x, y: p.y };
  };
  const readAll = (list) => list.map(({ n, pseudo }) => { const cs = getComputedStyle(n, pseudo); return PROPS.map((p) => cs.getPropertyValue(p)); });
  const rectOf = (n) => { const r = n.getBoundingClientRect(); return [Math.round(r.width * 2) / 2, Math.round(r.height * 2) / 2, Math.round(r.x * 2) / 2, Math.round(r.y * 2) / 2]; };
  /** Picks the nodes to watch for candidate i: its subtree, its next sibling, and what a rule would light. */
  hm.prepare = (i) => {
    const c = hm.candidates[i]; if (!c || !c.n.isConnected) return null;
    const p = hitPoint(c.n); if (!p) return null; c.p = p;
    const nodes = new Set([c.n]);
    const walker = document.createTreeWalker(c.n, NodeFilter.SHOW_ELEMENT);
    while (walker.nextNode() && nodes.size < 120) nodes.add(walker.currentNode);
    if (c.n.nextElementSibling) nodes.add(c.n.nextElementSibling);
    const chain = []; for (let n = p.at; n; n = n.parentElement) chain.push(n);
    chain.forEach((n) => n.setAttribute("data-hv", ""));
    let extra = 0;
    for (const e of INV) { if (!e.pok) continue; try { for (const m of document.querySelectorAll(e.probe)) { if (!nodes.has(m) && extra < 60) { nodes.add(m); extra++; } } } catch {} }
    chain.forEach((n) => n.removeAttribute("data-hv"));
    const list = [];
    for (const n of nodes) { list.push({ n, pseudo: null }); for (const ps of ["::before", "::after"]) { const cs = getComputedStyle(n, ps); if (cs.content !== "none" && cs.content !== "normal") list.push({ n, pseudo: ps }); } }
    hm.list = list; hm.nodeIndex = new Map([...nodes].map((n, k) => [n, k])); hm.nodesArr = [...nodes];
    hm.rest = readAll(list); hm.restRects = hm.nodesArr.map(rectOf);
    return { x: p.x, y: p.y, tracked: list.length };
  };
  /** Reads every tracked value each frame for ms; keeps the distinct values in order, and the animations. */
  hm.sample = (ms, phase) => new Promise((done) => {
    const list = hm.list; const seq = list.map(() => PROPS.map(() => []));
    const anims = new Map(); const t0 = performance.now();
    const roots = [hm.candidates[hm.cur].n, ...hm.nodesArr.filter((n) => !hm.candidates[hm.cur].n.contains(n))];
    const tick = () => {
      const vals = readAll(list);
      vals.forEach((row, a) => row.forEach((v, b) => { const s = seq[a][b]; if (s[s.length - 1] !== v) s.push(v); }));
      for (const r of roots) for (const an of r.getAnimations({ subtree: r === roots[0] })) {
        const t = an.effect?.target; const k = hm.nodeIndex.get(t); if (k === undefined) continue;
        const prop = an.transitionProperty ?? ("@" + (an.animationName ?? "anim"));
        const tm = an.effect.getTiming();
        anims.set(k + "|" + (an.effect.pseudoElement ?? "") + "|" + prop, { node: k, pseudo: an.effect.pseudoElement ?? null, prop, duration: tm.duration, delay: tm.delay, easing: tm.easing });
      }
      if (performance.now() - t0 < ms) requestAnimationFrame(tick); else { hm[phase] = { seq, anims: [...anims.values()] }; done(true); }
    };
    requestAnimationFrame(tick);
  });
  /** What matched under the real pointer: inventory ids and the tracked nodes they landed on. */
  hm.matched = () => { const out = [];
    for (const e of INV) { if (!e.ok) continue; let ms; try { ms = document.querySelectorAll(e.live); } catch { continue; }
      const on = []; let off = 0; for (const m of ms) { const k = hm.nodeIndex.get(m); if (k === undefined) off++; else on.push(k); }
      if (on.length || off) out.push({ id: e.id, on: on.slice(0, 8), off }); }
    return out; };
  hm.finish = (matched) => { const inS = hm.pin, outS = hm.pout;
    const list = hm.list; const changes = [];
    list.forEach((t, a) => PROPS.forEach((p, b) => {
      const rest = hm.rest[a][b]; const si = inS.seq[a][b]; const so = outS.seq[a][b];
      const hov = si.length ? si[si.length - 1] : rest; const end = so.length ? so[so.length - 1] : hov;
      if (hov === rest && !si.some((v) => v !== rest)) return;
      const k = hm.nodeIndex.get(t.n);
      const tin = inS.anims.find((x) => x.node === k && (x.pseudo ?? null) === t.pseudo && (x.prop === p || x.prop === "all"));
      const tout = outS.anims.find((x) => x.node === k && (x.pseudo ?? null) === t.pseudo && (x.prop === p || x.prop === "all"));
      changes.push({ node: k, pseudo: t.pseudo, prop: p, rest: rest.slice(0, 80), hov: hov.slice(0, 80), end: end.slice(0, 80),
        midIn: si.filter((v) => v !== rest && v !== hov).length, midOut: so.filter((v) => v !== hov && v !== end).length,
        tin: tin ? { d: tin.duration, delay: tin.delay, e: tin.easing } : null, tout: tout ? { d: tout.duration, delay: tout.delay, e: tout.easing } : null,
        backToRest: end === rest });
    }));
    const hovRects = hm.nodesArr.map(rectOf);
    const size = []; hm.nodesArr.forEach((n, k) => { const a = hm.restRects[k], b = hovRects[k]; if (Math.abs(a[0] - b[0]) > 0.5 || Math.abs(a[1] - b[1]) > 0.5) size.push({ node: k, rest: a, hov: b }); });
    const anim = [...inS.anims, ...outS.anims].filter((x) => x.prop.startsWith("@"));
    const nodes = {}; for (const ch of changes) nodes[ch.node] ??= { label: label(hm.nodesArr[ch.node]), path: path(hm.nodesArr[ch.node]) };
    for (const m of matched) for (const k of m.on) nodes[k] ??= { label: label(hm.nodesArr[k]), path: path(hm.nodesArr[k]) };
    return { changes, size, anim, nodes };
  };
  return true;
})()`;

const BLOCK_TIP = `(() => { if (!document.getElementById("hm-no-tip")) { const st = document.createElement("style"); st.id = "hm-no-tip"; st.textContent = ".tooltip { display: none !important; }"; document.head.append(st); } return true; })()`;
const ALLOW_TIP = `(document.getElementById("hm-no-tip")?.remove(), true)`;

let parkAt = [-40, -40];
async function park() {
  await mouse("mouseMoved", ...parkAt);
  await sleep(30);
  if (await page.eval("window.__hm.hovered()") === 0) return true;
  for (const pt of [[-40, -40], [W - 2, H - 2], [W / 2, H - 2], [2, H - 2], [W - 2, 2]]) {
    await mouse("mouseMoved", ...pt); await sleep(30);
    if (await page.eval("window.__hm.hovered()") === 0) { parkAt = pt; return true; }
  }
  return false;
}

const measured = new Set();
let viewCount = 0;
const outOfTime = () => Date.now() - started > BUDGET_MS;

/** Measures every not-yet-measured control on screen; `scope` keeps it to one surface (an open menu). */
async function measureView(view, { scope = null, limit = 260 } = {}) {
  if (outOfTime()) { views.push({ view, skipped: "time" }); save(); return; }
  await page.eval(HELPER);
  await page.eval(BLOCK_TIP);
  const parked = await park();
  const { now: list, later } = await page.eval(`window.__hm.collect(${JSON.stringify([...measured])}, ${JSON.stringify(scope)})`);
  const v = { view, n: ++viewCount, candidates: list.length, measured: 0, parked, park: parkAt, at: Date.now() - started };
  views.push(v);
  log(`VIEW ${view}: ${list.length} controls, ${later.length} behind a hover`);
  v.later = later.length; v.laterMeasured = 0;
  for (const [k, c] of list.slice(0, limit).entries()) {
    if (k && k % 40 === 0) log(`  ${view}: ${k} done`);
    if (outOfTime()) { v.cut = "time"; break; }
    measured.add(c.sig);
    if (await measureOne(view, c, null)) v.measured++;
  }
  // Second pass: what only takes the pointer once its row is hovered, measured from the row.
  for (const l of limit ? later : []) {
    if (outOfTime()) { v.cut = "time"; break; }
    if (measured.has(l.sig)) continue;
    try {
      await park();
      const home = await page.eval(`window.__hm.homeOf(${l.j})`);
      if (!home) continue;
      await mouse("mouseMoved", home.x, home.y); await sleep(350);
      const c = await page.eval(`window.__hm.promote(${l.j})`);
      if (!c) continue;
      measured.add(l.sig);
      if (await measureOne(view, { ...l, i: c.i, x: c.x, y: c.y, from: "its row hovered" }, [home.x, home.y])) v.laterMeasured++;
    } catch (err) { results.push({ view, ...l, error: String(err?.message ?? err).slice(0, 300) }); }
  }
  save();
}

/** One control: pointer on, sampled; pointer off, sampled. `home` is where the pointer rests between
 *  (off the page, or on the row that reveals the control). */
async function measureOne(view, c, home) {
  const rest = async () => { if (home) { await mouse("mouseMoved", ...home); await sleep(300); } else await park(); };
  const away = home ?? parkAt;
  {
    try {
      await rest();
      const prep = await page.eval(`(window.__hm.cur = ${c.i}, window.__hm.prepare(${c.i}))`);
      if (!prep) return false;
      let pIn = page.eval(`window.__hm.sample(${SAMPLE_MS}, "pin")`);
      await mouse("mouseMoved", prep.x, prep.y);
      await pIn;
      // A hover that had not landed by the end of the window: once more, after a park.
      if (!(await page.eval(`window.__hm.candidates[window.__hm.cur].n.matches(":hover")`))) {
        await rest();
        pIn = page.eval(`window.__hm.sample(${SAMPLE_MS}, "pin")`);
        await mouse("mouseMoved", prep.x + 0.5, prep.y + 0.5);
        await pIn;
        c.retried = true;
        c.hovered = await page.eval(`window.__hm.candidates[window.__hm.cur].n.matches(":hover")`);
      }
      const matched = await page.eval(`window.__hm.matched()`);
      const pOut = page.eval(`window.__hm.sample(${SAMPLE_MS}, "pout")`);
      await mouse("mouseMoved", ...away);
      await pOut;
      const fin = await page.eval(`window.__hm.finish(${JSON.stringify(matched)})`);
      results.push({ view, ...c, t: Date.now() - started, tracked: prep.tracked, matched, ...fin });
      return true;
    } catch (err) {
      results.push({ view, ...c, error: String(err?.message ?? err).slice(0, 300) });
      return false;
    }
  }
}

/** The tooltip: shown after its wait, and what it does on the way in and out. Read by polling from
 *  here (every ~25ms), with the tooltip's running transitions and animations listed at each read. */
async function measureTooltip(view, n = 3) {
  log(`TOOLTIP ${view}`);
  await page.eval(HELPER);
  await page.eval(ALLOW_TIP);
  const targets = await page.eval(`(() => [...document.querySelectorAll('button[title], [data-tip]')].filter((e) => { const r = e.getBoundingClientRect(); return r.width > 4 && r.top > 0 && r.bottom < innerHeight && e.checkVisibility(); })
    .slice(0, ${n}).map((e) => { const r = e.getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2, label: (e.getAttribute("title") || e.getAttribute("aria-label") || "").slice(0, 40) }; }))()`);
  const READ = `(() => { const tip = [...document.querySelectorAll('.tooltip')].find((t) => t.isConnected); if (!tip) return { v: "none", an: [] };
    const cs = getComputedStyle(tip); return { v: [cs.opacity, cs.transform, cs.visibility, cs.display].join(" "),
      an: tip.getAnimations().map((a) => (a.transitionProperty ?? "@" + a.animationName) + " " + a.effect.getTiming().duration) }; })()`;
  const poll = async (ms) => { const seen = []; const anims = new Set(); const t0 = Date.now();
    while (Date.now() - t0 < ms) { const r = await page.eval(READ); r.an.forEach((a) => anims.add(a)); if (seen[seen.length - 1]?.v !== r.v) seen.push({ t: Date.now() - t0, v: r.v }); await sleep(25); }
    return { seen, anims: [...anims] }; };
  for (const t of targets) {
    await park(); await sleep(900);
    await mouse("mouseMoved", t.x, t.y);
    const inS = await poll(1100);
    await mouse("mouseMoved", ...parkAt);
    const outS = await poll(500);
    results.push({ view, tooltip: true, label: `tooltip of "${t.label}"`, inS, outS });
  }
  await page.eval(BLOCK_TIP);
  save();
}

/** Two controls whose answer is known, measured the same way, so the method is proved in this window. */
async function calibrate() {
  await page.eval(`(() => { const st = document.createElement("style"); st.id = "hm-cal";
    st.textContent = "#hm-cal-ease, #hm-cal-jump { position: fixed; z-index: 2147483647; top: 300px; width: 120px; height: 40px; border: 0; background: rgb(40, 40, 40); }"
      + "#hm-cal-ease { left: 600px; transition: background-color 160ms ease-out; } #hm-cal-jump { left: 760px; }"
      + "#hm-cal-ease:hover, #hm-cal-jump:hover { background: rgb(200, 200, 200); }"
      + "#hm-cal-half { position: fixed; z-index: 2147483647; top: 360px; left: 600px; width: 120px; height: 40px; border: 0; background: rgb(40, 40, 40); }"
      + "#hm-cal-half:hover { background: rgb(200, 200, 200); transition: background-color 160ms ease-out; }";
    document.head.append(st);
    for (const id of ["hm-cal-ease", "hm-cal-jump", "hm-cal-half"]) { const b = document.createElement("button"); b.id = id; b.className = id; document.body.append(b); }
    return true; })()`);
  await measureView("calibration", { scope: null, limit: 0 });
  await page.eval(HELPER);
  const list = await page.eval(`(() => { const hm = window.__hm; hm.candidates = ["hm-cal-ease", "hm-cal-jump", "hm-cal-half"].map((id) => { const n = document.getElementById(id); const r = n.getBoundingClientRect(); return { n, s: id, p: { x: r.x + 60, y: r.y + 20, at: n } }; });
    return hm.candidates.map((c, i) => ({ i, sig: c.s, label: c.s, path: c.s, x: c.p.x, y: c.p.y })); })()`);
  for (const c of list) {
    await park();
    const prep = await page.eval(`(window.__hm.cur = ${c.i}, window.__hm.prepare(${c.i}))`);
    const pIn = page.eval(`window.__hm.sample(${SAMPLE_MS}, "pin")`);
    await mouse("mouseMoved", prep.x, prep.y);
    await pIn;
    const pOut = page.eval(`window.__hm.sample(${SAMPLE_MS}, "pout")`);
    await mouse("mouseMoved", ...parkAt);
    await pOut;
    const fin = await page.eval(`window.__hm.finish([])`);
    results.push({ view: "calibration", calibration: true, ...c, ...fin });
  }
  await page.eval(`(document.getElementById("hm-cal").remove(), ["hm-cal-ease", "hm-cal-jump", "hm-cal-half"].forEach((id) => document.getElementById(id).remove()), true)`);
  save();
}

async function closeAll() {
  await key("Escape"); await sleep(120); await key("Escape"); await sleep(120);
  await page.eval(`(() => { const s = window.__hmStore.getState(); try { s.closeSheet(); } catch {} try { s.setPaletteOpen(false); } catch {} return true; })()`).catch(() => {});
  await sleep(300);
}

const clickAt = async (x, y, button = "left") => {
  await mouse("mouseMoved", x, y);
  await mouse("mousePressed", x, y, { button, clickCount: 1 });
  await mouse("mouseReleased", x, y, { button, clickCount: 1 });
};
const rectOf = (sel) => page.eval(`(() => { const e = [...document.querySelectorAll(${JSON.stringify(sel)})].find((e) => e.checkVisibility() && e.getBoundingClientRect().width > 0); if (!e) return null; const r = e.getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2 }; })()`);
async function openMenu(view, triggerSel, { button = "left", scope = null } = {}) {
  log(`MENU ${view}`);
  const r = await rectOf(triggerSel);
  if (!r) { views.push({ view, skipped: `no trigger ${triggerSel}` }); return; }
  await clickAt(r.x, r.y, button);
  await sleep(700);
  await measureView(view, { scope });
  await closeAll();
}

/** Clicks each tab of the page on screen in turn ([role=tab] in main), measuring after each. */
async function eachTab(view, scope = "main, .panehost") {
  const tabs = await page.eval(`(() => [...document.querySelectorAll(${JSON.stringify(scope)})].flatMap((m) => [...m.querySelectorAll('[role=tab]')]).filter((t) => t.checkVisibility() && !t.closest('.pane-tabs, .pane-tab-strip')).slice(0, 8).map((t) => (t.textContent || t.getAttribute("aria-label") || "").trim().slice(0, 30)))()`);
  for (const [k, name] of tabs.entries()) {
    if (k === 0) continue;
    await page.eval(`(() => { const t = [...document.querySelectorAll(${JSON.stringify(scope)})].flatMap((m) => [...m.querySelectorAll('[role=tab]')]).filter((t) => t.checkVisibility() && !t.closest('.pane-tabs, .pane-tab-strip'))[${k}]; t?.click(); return !!t; })()`);
    await sleep(900);
    await measureView(`${view} / ${name}`);
  }
}

try {
  await setupLiveSpace(page, "Realm");
  await page.eval("location.reload()").catch(() => {});
  await until(() => page.eval(`!!document.querySelector(".sb-list") && !document.querySelector(".onboarding")`).catch(() => false), 20_000, "the ordinary sidebar");
  await page.send("Emulation.setDeviceMetricsOverride", { width: W, height: H, deviceScaleFactor: 1, mobile: false });
  await page.send("Emulation.setFocusEmulationEnabled", { enabled: true });
  await page.eval(`(() => { const r = document.documentElement; r.removeAttribute("data-window-inactive");
    new MutationObserver(() => r.hasAttribute("data-window-inactive") && r.removeAttribute("data-window-inactive")).observe(r, { attributes: true, attributeFilter: ["data-window-inactive"] }); return true; })()`);
  const found = await page.eval(`(() => { const root = document.getElementById('root'); const key = Object.keys(root).find((k) => k.startsWith('__reactContainer$'));
    const stack = [root[key]]; while (stack.length) { const f = stack.pop(); if (!f) continue; const v = f.memoizedProps?.value;
      if (v && typeof v.getState === 'function' && typeof v.getState().openDocuments === 'function') { window.__hmStore = v; return true; }
      if (f.child) stack.push(f.child); if (f.sibling) stack.push(f.sibling); } return false; })()`);
  if (!found) throw new Error("no store under React's root");

  const api = rpc(app.ports.server, await daemonToken(app.home));
  await api.ready;
  const [space] = await api.call("spaces.list", {});
  const [profile] = await api.call("profiles.list", {});
  await api.call("agents.probe", { force: false });
  await api.call("library.add", { profileId: profile.id, paths: [path.join(files, "migration-notes.md"), path.join(files, "row-counts.csv")] }).catch(() => {});
  const { session } = await api.call("sessions.create", { spaceId: space.id, agentKind: "claude", model: "claude-opus-5-5", title: TITLE, permissionMode: "default" });
  await api.call("sessions.create", { spaceId: space.id, agentKind: "codex", title: "Second stub session", permissionMode: "default" }).catch(() => {});
  const CHIP = '.panehost .composer button[aria-label="Model"]';
  const openRow = async () => {
    await until(() => page.eval(`(() => { const r = [...document.querySelectorAll('.item-list .item-row')].find((b) => b.textContent.includes(${JSON.stringify(TITLE)})); if (!r) return false; r.click(); return true; })()`), 20_000, "the session row");
    await until(() => page.eval(`!!document.querySelector(${JSON.stringify(CHIP)})`), 20_000, "the session's prompter");
    await sleep(800);
  };
  await openRow();
  await api.call("sessions.send", { id: session.id, text: "Plan the search migration.", attachments: [], mentions: [] });
  await until(() => page.eval(`/switch reads over/.test(document.body.textContent)`), 30_000, "the reply");
  const env = await page.eval(store(`sessions[${JSON.stringify(session.id)}]?.environmentId ?? null`));
  const showSession = async () => { await closeAll(); await openRow(); };

  for (const part of PARTS) {
    log(`PART ${part}`);
    if (part === "session" || part === "reduce") {
      if (part === "reduce") await page.send("Emulation.setEmulatedMedia", { features: [{ name: "prefers-reduced-motion", value: "reduce" }] });
      const tag = part === "reduce" ? "reduce: " : "";
      if (part === "session") await calibrate();
      if (part === "reduce") { measured.clear(); }
      await act(`openDocuments(${JSON.stringify(env)}, null, { sessionId: ${JSON.stringify(session.id)} })`);
      await sleep(800);
      const sideLeaf = await page.eval(`(() => { const walk = (n) => n.type === 'leaf' ? (n.tabs ? n.id : null) : n.children.map(walk).find(Boolean) ?? null; return walk(${store("layout")}); })()`).catch(() => null);
      if (sideLeaf) await act(`newTerminal(${JSON.stringify(sideLeaf)})`);
      await sleep(1000);
      await measureView(`${tag}session window`);
      if (part === "reduce") continue;
      await measureTooltip("session window", 3);
    }
    if (part === "menus") {
      await openMenu("model picker", CHIP);
      await openMenu("prompter add menu", '.panehost .composer .composer-attach[aria-label="Add"]');
      await openMenu("session row context menu", ".item-list .item-row", { button: "right" });
      await openMenu("session pane actions menu", '.panehost .panel-bar [aria-haspopup]');
      await openMenu("sidebar space menu", '.sb-head [aria-haspopup], .space-switcher, .sb-space');
      await page.eval(`(${store("setPaletteOpen(true)")}, true)`); await sleep(700);
      await measureView("command palette"); await closeAll();
      // A transcript row's own menu, if any is offered
      await openMenu("transcript message menu", ".panehost .transcript [aria-haspopup]");
      await showSession();
    }
    if (part === "transcript") {
      measured.clear();
      for (const text of ["Write the first step.", "Run the dry run."]) {
        await api.call("sessions.send", { id: session.id, text, attachments: [], mentions: [] }).catch((e) => log(`send: ${e.message}`));
        await sleep(4000);
      }
      await until(() => page.eval(`!!document.querySelector('.permission-option, .permission-card, [data-permission]')`), 20_000, "the permission card").catch(() => log("no permission card"));
      await measureView("transcript, longer", { scope: ".panehost" });
      await page.eval(`(() => { const t = document.querySelector('.panehost .transcript-wrap, .panehost .transcript'); if (t) t.scrollTop = 0; return true; })()`);
      await sleep(600);
      await measureView("transcript, scrolled up", { scope: ".panehost" });
    }
    if (part === "extra" || part === "mac") {
      if (part === "mac") for (const tab of ["dictation", "permissions", "computer-use"]) {
        await act(`openSettingsPage(${JSON.stringify(tab)})`); await sleep(1200);
        await measureView(`Settings / ${tab}`);
      }
      await showSession();
      await measureTooltip("session window", 4);
      if (part === "extra") {
        await openMenu("space more menu", ".sb-space-more");
        await openMenu("message actions menu", '.panehost .msg-actions [aria-haspopup], .panehost .msg-actions button[aria-label^="More"]');
        await page.eval(`(async () => { const s = window.__hmStore.getState(); const it = Object.values(s.items ?? {}).find((i) => i.kind === "session"); if (it) await s.openFromNewTab(it.id, "viewer"); return true; })()`).catch(() => {});
        await sleep(1500);
        await measureView("pane / viewer");
      }
    }
    if (part === "settings") {
      for (const tab of ["general", "appearance", "keys", "notifications", "devices", "dictation", "engines", "usage", "ram", "signins", "permissions", "computer-use", "import", "archived", "storage"]) {
        await act(`openSettingsPage(${JSON.stringify(tab)})`); await sleep(1200);
        await measureView(`Settings / ${tab}`);
      }
      await showSession();
    }
    if (part === "space") {
      for (const tab of ["general", "team", "memory", "skills", "connections", "scripts", "sandbox", "sessions", "worktrees", "tasks", "history"]) {
        await act(`openSpacePage(${JSON.stringify(space.id)}, ${JSON.stringify(tab)})`); await sleep(1200);
        await measureView(`Space page / ${tab}`);
      }
      for (const tab of ["general", "skills", "connections", "memory"]) {
        await act(`openProfilePage(${JSON.stringify(tab)})`); await sleep(1200);
        await measureView(`Profile page / ${tab}`);
      }
      await showSession();
    }
    if (part === "pages") {
      for (const kind of ["library-page", "connections-page", "schedules-page", "you-page", "code-review-page"]) {
        await act(`openDestinationPage(${JSON.stringify(kind)})`); await sleep(1400);
        await measureView(`page / ${kind}`);
        if (kind === "library-page") {
          for (const tab of ["saved", "skills", "memory"]) { await act(`setLibraryTab(${JSON.stringify(space.id)}, ${JSON.stringify(tab)})`); await sleep(1000); await measureView(`page / library-page / ${tab}`); }
          await act(`setLibraryTab(${JSON.stringify(space.id)}, "files")`);
        } else await eachTab(`page / ${kind}`);
      }
      const rail = await page.eval(`[...document.querySelectorAll('.app-rail .rail-btn, .rail .rail-btn')].map((b) => b.getAttribute('aria-label') || '').filter(Boolean)`);
      for (const name of rail) {
        if (/record|quit/i.test(name)) continue;
        await page.eval(`([...document.querySelectorAll('.app-rail .rail-btn, .rail .rail-btn')].find((b) => b.getAttribute('aria-label') === ${JSON.stringify(name)})?.click(), true)`);
        await sleep(1200);
        await measureView(`rail / ${name.replace(/,.*$/, "")}`);
        await closeAll();
      }
      await act(`openMemoryLibrary()`); await sleep(1000); await measureView("memory library");
      await showSession();
    }
    if (part === "sheets") {
      const sheets = [
        { kind: "new-space" }, { kind: "new-profile" }, { kind: "whats-new" }, { kind: "activity" },
        { kind: "new-worktree", spaceId: space.id }, { kind: "checkpoints", environmentId: env, sessionId: session.id },
        { kind: "share-session", sessionId: session.id }, { kind: "add-computer" }, { kind: "new-lecture" }, { kind: "plynn-import" },
      ];
      for (const s of sheets) {
        await page.eval(`(${store(`openSheet(${JSON.stringify(s)})`)}, true)`).catch(() => {}); await sleep(1100);
        await measureView(`sheet / ${s.kind}`, { scope: '[role=dialog], .sheet, .modal' });
        await closeAll();
      }
      await showSession();
    }
    if (part === "panes") {
      const fileRow = path.join(files, "migration-notes.md");
      const steps = [
        ["diff", `openDiff(${JSON.stringify(env)})`],
        ["agents tab", `openAgentsTab(${JSON.stringify(session.id)})`],
        ["session outputs", `openSessionOutputs(${JSON.stringify(session.id)})`],
        ["documents with a markdown file", `openDocumentPath(${JSON.stringify(fileRow)}, ${JSON.stringify(env)})`],
        ["documents with a csv", `openDocumentPath(${JSON.stringify(path.join(files, "row-counts.csv"))}, ${JSON.stringify(env)})`],
        ["browser pane", `openLinkInBrowser("about:blank")`],
        ["terminal", `newTerminal()`],
        ["activity", `openActivity()`],
      ];
      for (const [name, expr] of steps) {
        await showSession();
        await act(expr); await sleep(1500);
        await measureView(`pane / ${name}`);
      }
      for (const tool of ["simulator", "machine", "viewer"]) {
        await showSession();
        await page.eval(`(async () => { const s = window.__hmStore.getState(); const it = Object.values(s.items ?? {}).find((i) => i.kind === "session"); if (it) await s.openFromNewTab(it.id, ${JSON.stringify(tool)}); return true; })()`).catch(() => {});
        await sleep(1500);
        await measureView(`pane / ${tool}`);
      }
      await showSession();
    }
  }
  api.close();
} catch (err) {
  results.push({ view: "run", error: String(err?.stack ?? err).slice(0, 2000) });
  console.log(`ERROR ${err?.stack ?? err}`);
  process.exitCode = 1;
} finally {
  save();
  console.log(`DONE ${results.length} records, ${views.length} views, ${Math.round((Date.now() - started) / 1000)}s`);
  await app.stop();
  fs.rmSync(scratch, { recursive: true, force: true });
  fs.rmSync(home, { recursive: true, force: true });
}
