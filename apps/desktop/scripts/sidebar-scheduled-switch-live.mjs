/**
 * Live check and captures for the sidebar's Sessions | Scheduled switch.
 *
 *   pnpm build && node apps/desktop/scripts/sidebar-scheduled-switch-live.mjs
 *
 * The built app, hidden, on a scratch home with the scripted agent. Its runs are real: three
 * scheduled tasks on the scripted agent, run now from the server, so every run's session is
 * dispatched by its run (`dispatchedBy.kind` "run") exactly as a clock would start it.
 *
 * The rows:
 *   1. A space with six chats and six runs opens on Sessions, chats only, with "Show all 6". Scheduled
 *      lists the runs only. After a reload the space is still on Scheduled.
 *   2. A second space still opens on Sessions.
 *   3. With every run read and Sessions showing, a run that lands puts the unread dot on Scheduled;
 *      opening that run clears it.
 *   4. With every run archived the switch goes, the caption reads Sessions again, and the stored
 *      choice is kept.
 *   5. Group by Where it runs: one switch over the computer's group. Group by Teammate: the switch
 *      in the place of "Your sessions".
 * With three teammates in the Team list, the head sits at least 8px under the last row.
 * At 280px and at the 200px minimum the switch and the "+" fit the head, side by side.
 *
 * Captures of the column in default dark and light, and in the owner's look (Atomize by night, One by
 * day, the Sky Canyon picture and the pane at 0), at both widths, under LIVE_OUT_DIR.
 */
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { launchLiveApp, sleep, until } from "./lib/live-app.mjs";
import { daemonToken, tokenProtocols } from "./lib/daemon-token.mjs";
import { setupLiveSpace } from "./lib/onboarding.mjs";

const OUT = process.env.LIVE_OUT_DIR ?? path.join(os.tmpdir(), "realm-sidebar-scheduled-switch-live");
fs.mkdirSync(OUT, { recursive: true });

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

/** The owner's look, and the one theme in it that is his own import rather than one Realm ships. */
const LOOK = { "ui.themeName.light": "one", "ui.themeName.dark": "atomize-color-theme", "ui.background": "sky-canyon", "ui.paneAlpha": 0 };
const ATOMIZE = {
  id: "atomize-color-theme", label: "Atomize", mode: "dark",
  seed: { bg: "#282c34", ink: "#abb2bf", accent: "#6494ed", green: "#43d08a", orange: "#e0c285", red: "#ff6347",
    syntax: { comment: "#5c6370", keyword: "#c678dd", string: "#98c379", number: "#d19a66", title: "#61afef", type: "#e5c07b", attr: "#e06c75" } },
  source: { file: "Atomize-color-theme.json", derived: [] },
};

const fakeHome = fs.mkdtempSync(path.join(os.tmpdir(), "realm-side-switch-home-"));
const W = 1280, H = 860;
const app = await launchLiveApp({
  name: "sidebar-scheduled-switch", inspect: true, timeoutMs: 60_000,
  args: ["--disable-renderer-backgrounding", "--disable-background-timer-throttling", "--disable-backgrounding-occluded-windows"],
  env: { HOME: fakeHome, REALM_HTML_MENUS: "1" },
});
const { page, main } = app;
const ev = (expr) => page.eval(expr);
const js = (v) => JSON.stringify(v);

const STORE = `(() => { const el = document.querySelector('.app'); const k = Object.keys(el).find((x) => x.startsWith('__reactFiber$'));
  for (let f = el[k]; f; f = f.return) { const v = f.memoizedProps?.value; if (v && typeof v.getState === 'function') return v; } return null; })()`;

let api;

/** What the space's list shows, read off the column. */
const column = () => ev(`(() => {
  const sec = document.querySelector('.sb-section');
  if (!sec) return null;
  const lists = [...sec.querySelectorAll(':scope > .sb-sessions')];
  const seg = sec.querySelector('.sb-side-seg');
  const head = seg?.closest('.sb-section-head');
  const add = head?.querySelector(':scope > .icon-btn');
  const box = (n) => { if (!n) return null; const b = n.getBoundingClientRect(); return { l: Math.round(b.left), r: Math.round(b.right), t: Math.round(b.top), b: Math.round(b.bottom) }; };
  const radio = (v) => seg?.querySelector('input[value=' + v + ']');
  return {
    space: sec.getAttribute('aria-label'),
    lists: lists.map((l) => ({ name: l.getAttribute('aria-label'), caption: l.querySelector(':scope > .sb-section-head > .group-label')?.textContent ?? null,
      titles: [...l.querySelectorAll(':scope > .item-list .item-title')].map((t) => t.textContent),
      runs: [...l.querySelectorAll(':scope > .item-list .sb-row > .item-row')].filter((b) => (b.getAttribute('aria-label') ?? '').includes(', from a schedule')).length,
      more: l.querySelector(':scope > .sb-more')?.textContent ?? null })),
    switcher: !!seg,
    headMarked: !!head?.hasAttribute('data-side-switch'),
    side: radio('scheduled')?.checked ? 'scheduled' : radio('sessions')?.checked ? 'sessions' : null,
    names: seg ? [...seg.querySelectorAll('input')].map((i) => i.getAttribute('aria-label')) : [],
    dots: seg ? [...seg.querySelectorAll('.seg-opt')].map((o) => !!o.querySelector('.status-dot[data-status=unseen]')) : [],
    add: add ? { label: add.getAttribute('aria-label'), ...box(add) } : null,
    seg: box(seg), head: box(head),
    segOver: seg ? seg.scrollWidth > seg.clientWidth + 1 || [...seg.querySelectorAll('.seg-opt')].some((o) => o.scrollWidth > o.clientWidth + 1) : null,
    sidebar: Math.round(document.querySelector('#app-sidebar')?.getBoundingClientRect().width ?? 0),
  };
})()`);

const pick = async (side) => {
  await ev(`(() => { document.querySelector('.sb-side-seg input[value=${side}]').click(); return true; })()`);
  await until(() => ev(`!!document.querySelector('.sb-side-seg input[value=${side}]')?.checked`), 5_000, `${side} picked`);
  await sleep(300);
};
const state = (expr) => ev(`(() => { const s = ${STORE}.getState(); return ${expr}; })()`);
/** The space's runs as the server holds them: the window's own rows can trail a turn's last event. */
const runsIn = async (spaceId) => (await api.call("sessions.list", { spaceId })).filter((x) => x.dispatchedBy?.kind === "run");

/** Run a task now and wait for its run's session to finish its turn. */
async function runNow(schedule, spaceId) {
  const before = (await runsIn(spaceId)).length;
  await api.call("schedules.runNow", { id: schedule.id });
  await until(async () => {
    const runs = await runsIn(spaceId);
    return runs.length > before && runs.every((r) => r.status !== "running" && r.lastEventSeq > 0);
  }, 40_000, `a run of ${schedule.title}`);
  await sleep(200);
}

async function prepare() {
  await page.send("Emulation.setFocusEmulationEnabled", { enabled: true });
  await page.send("Emulation.setDeviceMetricsOverride", { width: W, height: H, deviceScaleFactor: 2, mobile: false });
  await ev(`(() => { const r = document.documentElement; r.removeAttribute("data-window-inactive");
    new MutationObserver(() => r.removeAttribute("data-window-inactive")).observe(r, { attributes: true, attributeFilter: ["data-window-inactive"] }); return true; })()`);
  await ev(`window.realm.motion.set("on")`).catch(() => {});
}
async function reload() {
  await page.send("Page.reload", {});
  await until(() => ev(`!!document.querySelector('.app') && !!document.querySelector('.sb-section')`), 30_000, "the app after the reload");
  await prepare();
  await sleep(1200);
}

async function shoot(file) {
  const b = await ev(`(() => { const r = document.querySelector('#app-sidebar').getBoundingClientRect(); return { x: r.x, y: r.y, width: r.width, height: Math.min(r.height, 640) }; })()`);
  await app.screenshot(path.join(OUT, file), b);
  console.log(`SHOT ${file}`);
}

try {
  await main.eval(`require("electron").BrowserWindow.getAllWindows()[0].setSize(${W}, ${H})`);
  await setupLiveSpace(page, "Atlas");
  api = rpc(app.ports.server, await daemonToken(app.home));
  await api.ready;
  for (const [key, value] of Object.entries({ "ui.lowPower": false, "ui.sidebarWidth": 280 })) await api.call("settings.set", { key, value });
  await reload();
  await api.call("agents.probe", { force: false });

  const spaces = await api.call("spaces.list", {});
  const atlas = spaces.find((s) => s.name === "Atlas") ?? spaces[0];
  const harbor = await api.call("spaces.create", { profileId: atlas.profileId, name: "Harbor", icon: "home", color: "#0090ff" });

  for (const title of ["Review the onboarding flow", "Sketch the pricing page", "Tidy the settings copy", "Fix the flaky upload test", "Port the upload test", "Draft the launch post"]) {
    await api.call("sessions.create", { spaceId: atlas.id, agentKind: "fake", title });
    await sleep(30);
  }
  const task = (spaceId, title) => api.call("schedules.create", {
    spaceId, title, goal: "Look over the repository and report what changed.", cron: "0 9 * * *", enabled: true,
    constraints: { agentKind: "fake" }, newSessionPerRun: true, archiveSucceeded: false, permissionMode: "bypassPermissions",
  });
  const tasks = [await task(atlas.id, "Nightly cleanup check"), await task(atlas.id, "Morning inbox triage"), await task(atlas.id, "Dependency audit")];
  for (const t of [...tasks, ...tasks]) await runNow(t, atlas.id);
  const harborTask = await task(harbor.id, "Weekly report");
  await api.call("sessions.create", { spaceId: harbor.id, agentKind: "fake", title: "Plan the 3.3 sprint" });
  await runNow(harborTask, harbor.id);
  await ev(`(async () => { await ${STORE}.getState().selectSpace(${js(atlas.id)}); return true; })()`);
  await reload();

  /* ── 1. Sessions first, Scheduled on a pick, remembered ── */
  let m = await until(async () => { const c = await column(); return c?.switcher ? c : null; }, 20_000, "the switch");
  const list = (c) => c.lists[0] ?? { titles: [], runs: 0 };
  // Six chats made here, and whatever first run left in the space.
  const chats = (await api.call("sessions.list", { spaceId: atlas.id })).filter((x) => !x.dispatchedBy).length;
  row(`1: the space opens on Sessions, chats only, with Show all ${chats}`,
    chats >= 6 && m.side === "sessions" && m.headMarked && list(m).titles.length === 5 && list(m).runs === 0 && list(m).more === `Show all ${chats}`
    && !list(m).titles.some((t) => /cleanup|triage|audit/i.test(t)), m);
  row("1: the head's + makes a session on Sessions", m.add?.label === "New session in this space", m.add);
  await shoot("atlas-sessions-default-dark-280.png");
  await pick("scheduled");
  m = await column();
  row("1: Scheduled lists the runs only, with its own Show all 6",
    m.side === "scheduled" && list(m).titles.length === 5 && list(m).runs === 5 && list(m).titles.every((t) => /cleanup|triage|audit/i.test(t)) && list(m).more === "Show all 6", m);
  row("1: the + on Scheduled is Schedule a task", m.add?.label === "Schedule a task in this space", m.add);
  const stored = await api.call("settings.get", { key: "ui.sidebarSides" });
  row("1: the pick is written for this space alone", JSON.stringify(stored.value) === js({ [atlas.id]: "scheduled" }), stored);
  await reload();
  m = await until(async () => { const c = await column(); return c?.switcher ? c : null; }, 20_000, "the switch after the reload");
  row("1: after a reload the space is still on Scheduled", m.side === "scheduled" && list(m).runs === 5, { side: m.side, titles: list(m).titles });
  // Its + opens the Schedules page's own sheet, in this space.
  await ev(`(() => { document.querySelector('.sb-section-head[data-side-switch] > .icon-btn').click(); return true; })()`);
  // The Space field is under the sheet's Advanced.
  const dialog = `document.querySelector('[role=dialog][aria-label="Schedule a task"]')`;
  await until(() => ev(`!!${dialog}`), 10_000, "the Schedule a task sheet");
  const advanced = await ev(`(() => { const b = [...${dialog}.querySelectorAll('button')].find((x) => x.textContent.trim() === 'Advanced'); b?.click(); return !!b; })()`);
  const sheet = await until(() => ev(`(() => { const v = ${dialog}?.querySelector('select[aria-label=Space]')?.value;
    return v ? { space: v, page: ${STORE}.getState().pageOverlay?.kind ?? null } : null; })()`), 5_000, "the sheet's Space field").catch(() => ({ space: null, advanced }));
  row("1: Scheduled's + opens Schedule a task in this space", sheet.space === atlas.id && sheet.page === "schedules-page", sheet);
  await app.screenshot(path.join(OUT, "schedule-a-task.png"));
  await ev(`(() => { document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })); return true; })()`);
  await sleep(400);
  await ev(`(() => { ${STORE}.getState().closePageOverlay(); return true; })()`);
  await sleep(400);

  /* ── 2. Another space keeps its own side ── */
  await ev(`(async () => { await ${STORE}.getState().selectSpace(${js(harbor.id)}); return true; })()`);
  m = await until(async () => { const c = await column(); return c?.space === "Harbor" && c.switcher ? c : null; }, 15_000, "Harbor's switch");
  row("2: a second space still opens on Sessions", m.side === "sessions" && list(m).titles.join() === "Plan the 3.3 sprint", m);
  await ev(`(async () => { await ${STORE}.getState().selectSpace(${js(atlas.id)}); return true; })()`);
  await until(async () => (await column())?.space === "Atlas", 10_000, "back on Atlas");

  /* ── 3. A run that lands marks Scheduled; opening it clears the mark ── */
  for (const r of await runsIn(atlas.id)) await api.call("sessions.markSeen", { id: r.id, seq: r.lastEventSeq });
  await pick("sessions");
  await reload();
  m = await column();
  row("3: with every run read, Scheduled wears no mark", m.side === "sessions" && m.dots.join() === "false,false" && m.names[1] === "Scheduled", { dots: m.dots, names: m.names });
  await runNow(tasks[0], atlas.id);
  m = await until(async () => { const c = await column(); return c?.dots[1] ? c : null; }, 15_000, "the mark on Scheduled");
  row("3: a run that lands while Sessions shows puts the dot on Scheduled", m.dots.join() === "false,true" && m.names[1] === "Scheduled, new runs", { dots: m.dots, names: m.names });
  await shoot("atlas-new-run-default-dark-280.png");
  const fresh = (await runsIn(atlas.id)).find((r) => r.lastEventSeq > r.seenSeq);
  await ev(`(async () => { await ${STORE}.getState().revealSession(${js(fresh.id)}, ${js(atlas.id)}); return true; })()`);
  m = await until(async () => { const c = await column(); return c && !c.dots[1] ? c : null; }, 15_000, "the mark to clear");
  row("3: opening the run clears the dot", m.dots.join() === "false,false" && m.side === "sessions", { dots: m.dots, names: m.names });

  /* ── Captures in each look, at both widths, and row 5's groupings ── */
  const looks = [
    ["default-dark", { "ui.theme": "dark" }],
    ["default-light", { "ui.theme": "light" }],
    ["his-dark", { ...LOOK, "ui.theme": "dark" }],
    ["his-light", { ...LOOK, "ui.theme": "light" }],
  ];
  // A run left unread, so the Sessions side shows the mark on Scheduled in every shot.
  await runNow(tasks[1], atlas.id);
  // Three teammates, for the gap between the Team list and the switch.
  for (const [name, shape, color] of [["Scout", "hexagon", "blue"], ["Ground", "circle", "green"], ["Relay", "squircle", "orange"]]) {
    await api.call("teammates.create", { spaceId: atlas.id, agentKind: "fake", name, handle: name.toLowerCase(), icon: { shape, color }, brief: "" });
  }
  fs.mkdirSync(path.join(app.home, "themes"), { recursive: true });
  fs.writeFileSync(path.join(app.home, "themes", "atomize-color-theme.json"), JSON.stringify(ATOMIZE, null, 2));
  for (const [look, settings] of looks) {
    for (const [key, value] of Object.entries(settings)) await api.call("settings.set", { key, value });
    for (const width of [280, 200]) {
      await api.call("settings.set", { key: "ui.sidebarWidth", value: width });
      await api.call("settings.set", { key: "ui.sidebarGroupBy", value: "project" });
      await reload();
      const names = await state(`({ theme: s.themeNames, mode: document.documentElement.dataset.mode, pane: s.paneAlpha })`);
      console.log(`LOOK ${look} ${width} ${js(names)}`);
      if (look.startsWith("his")) row(`look ${look}: ${look === "his-dark" ? "Atomize" : "One"} with the pane at 0`,
        names.theme?.[names.mode] === LOOK[`ui.themeName.${names.mode}`] && names.pane === 0, names);
      for (const side of ["sessions", "scheduled"]) {
        await pick(side);
        m = await column();
        const fits = !!m.seg && !!m.add && m.seg.r <= m.add.l && m.add.r <= m.head.r + 1 && m.seg.l >= m.head.l && !m.segOver && m.seg.t >= m.head.t - 1 && m.seg.b <= m.head.b + 1;
        row(`${look} ${width}px ${side}: the switch and the + fit the head side by side`, fits, { seg: m.seg, add: m.add, head: m.head, over: m.segOver, sidebar: m.sidebar });
        await shoot(`${look}-${width}-${side}.png`);
      }
      await pick("sessions");
      /* The Team list over the switch: the head sits a spacing step clear of the last teammate's row. */
      const gap = await until(async () => ev(`(() => {
        const team = document.querySelector('.sb-section > .sb-team');
        const rows = team ? [...team.querySelectorAll('.sb-teammate')] : [];
        const head = document.querySelector('.sb-section-head[data-side-switch]');
        const seg = head?.querySelector('.sb-side-seg');
        if (rows.length < 3 || !seg) return null;
        const last = rows[rows.length - 1].getBoundingClientRect().bottom;
        return { teammates: rows.length, head: Math.round((head.getBoundingClientRect().top - last) * 10) / 10, seg: Math.round((seg.getBoundingClientRect().top - last) * 10) / 10 };
      })()`), 10_000, "the Team list over the switch");
      row(`${look} ${width}px: the switch's head sits at least 8px under the last teammate`, gap.head >= 8, gap);
      await shoot(`${look}-${width}-team.png`);
      /* 5. Where it runs: one switch over the computer's group. Teammate: the switch in "Your sessions"'s place. */
      await ev(`(async () => { await ${STORE}.getState().setSessionGrouping("host"); return true; })()`);
      await sleep(500);
      m = await column();
      row(`5 ${look} ${width}px: under Where it runs one switch heads the computer's group`,
        m.switcher && m.headMarked && m.lists.length === 1 && m.lists[0].caption === "This Mac" && m.lists[0].runs === 0, { lists: m.lists, switcher: m.switcher });
      await shoot(`${look}-${width}-host.png`);
      await ev(`(async () => { await ${STORE}.getState().setSessionGrouping("teammate"); return true; })()`);
      await sleep(500);
      m = await column();
      row(`5 ${look} ${width}px: under Teammate the switch takes "Your sessions"'s place`,
        m.switcher && m.lists.length === 1 && m.lists[0].caption === null && m.lists[0].name === "Your sessions", { lists: m.lists });
      await shoot(`${look}-${width}-teammate.png`);
      await ev(`(async () => { await ${STORE}.getState().setSessionGrouping("project"); return true; })()`);
      await sleep(300);
    }
  }

  /* ── 4. Archive every run: the switch goes, the choice stays ── */
  for (const [key, value] of Object.entries({ "ui.theme": "dark", "ui.sidebarWidth": 280 })) await api.call("settings.set", { key, value });
  await reload();
  await pick("scheduled");
  for (let i = 0; i < 20; i++) {
    const left = await ev(`(() => { const b = document.querySelector('.sb-section > .sb-sessions .sb-row [aria-label^="Archive "]'); if (!b || !document.querySelector('.sb-side-seg')) return false; b.click(); return true; })()`);
    if (!left) break;
    await sleep(500);
  }
  m = await until(async () => { const c = await column(); return c && !c.switcher ? c : null; }, 15_000, "the switch to go");
  const kept = await state(`s.sidebarSides`);
  row("4: with every run archived the switch goes and the caption reads Sessions",
    !m.switcher && list(m).titles.length === 5 && list(m).runs === 0 && list(m).caption === "Sessions", m);
  row("4: the stored choice is kept", kept[atlas.id] === "scheduled", kept);
  await shoot("atlas-no-runs-his-dark-280.png");
} catch (err) {
  row("the check ran to the end", false, String(err?.stack ?? err));
  await app.screenshot(path.join(OUT, "failure.png")).catch(() => {});
} finally {
  api?.close();
  await app.stop();
  fs.rmSync(fakeHome, { recursive: true, force: true });
}
