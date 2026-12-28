/**
 * Live check and captures for the home under a fresh prompter (4.0): Needs your OK, Working on it,
 * Ready for you.
 *
 *   pnpm build && node apps/desktop/scripts/home-plain-words-live.mjs
 *
 * The built app, hidden, on a scratch home with the scripted agent. It drives sessions into every state
 * the home reads, across two spaces of the profile and one of another profile:
 *
 *   - a Codex-shaped permission whose title is the agent's reason and whose input is the command;
 *   - a Codex-shaped file change whose request names no file, so it may not offer Allow;
 *   - a question, and a turn that failed;
 *   - a turn still running;
 *   - four sessions that finished after they were last read (unread), and one that was read;
 *   - a lead's sub-agent waiting on a permission, which must never be a row;
 *   - a waiting session in another profile, which must not be either.
 *
 * Then a fresh session is opened and its home read row by row, and shot in the owner's look (system
 * face, Atomize dark, One light, Sky Canyon, panes at 0) at 1440 wide in both faces, again as a narrow
 * pane of a split, and once more under Settings' "Just the ask box", which must be the landing alone.
 * Every session runs the scripted agent; no engine is billed.
 */
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { launchLiveApp, sleep, until } from "./lib/live-app.mjs";
import { daemonToken, tokenProtocols } from "./lib/daemon-token.mjs";
import { setupLiveSpace } from "./lib/onboarding.mjs";

const OUT = process.env.LIVE_OUT_DIR ?? path.join(os.tmpdir(), "realm-home-plain-words-live");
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

const REASON = "I need to run the test suite to check the fix";
const ask = (question) => ({ kind: "tool", name: "AskUserQuestion", needsPermission: true, result: "Answered",
  input: { questions: [{ question, header: "Pick", multiSelect: false, options: [{ label: "This one" }, { label: "That one" }] }] } });
const SCRIPT = [
  // Codex's command request: the title is the agent's reason, the command is in the input.
  { on: "HP runs a command", emit: [{ kind: "tool", name: "exec_command", needsPermission: true, input: { command: "pnpm test --filter web", cwd: "/tmp" }, title: REASON, result: "ok" }] },
  // Codex's file change: the request names an item, never a file.
  { on: "HP patches", emit: [{ kind: "tool", name: "apply_patch", needsPermission: true, input: { itemId: "item-7", grantRoot: null }, title: "Apply these edits?", result: "ok" }] },
  { on: "HP asks", emit: [ask("Which database should the cache use?")] },
  { on: "HP fails", emit: [{ kind: "fail", message: "The deploy script exited with 1" }] },
  { on: "HP works", emit: [{ kind: "text", paceMs: 2_000, text: Array.from({ length: 400 }, (_, i) => `word${i}`).join(" ") }] },
  { on: "HP finishes", emit: [{ kind: "text", text: "Done. The draft is in notes.md." }] },
  { on: "HP leads", emit: [
    { kind: "call", tool: "realm-agent__agent_start", input: { title: "HP child", goal: "HP child waits", constraints: { agentKind: "fake" } } },
    { kind: "text", text: "Started a sub-agent." },
  ] },
  { on: "HP child waits", emit: [{ kind: "tool", name: "Bash", needsPermission: true, input: { command: "make deploy" }, result: "deployed" }] },
];

const LOOK = {
  "ui.themeName.light": "one", "ui.themeName.dark": "atomize-color-theme", "ui.background": "sky-canyon",
  "ui.paneAlpha": 0, "ui.backgroundOriginal": false, "ui.lowPower": false, "ui.sidebarWidth": 280,
  // The approval popups would stand over the home's lower right in every shot; the home is the subject.
  "notifications.approvalPopups": false,
};
/** The owner's dark theme, as his ~/Realm/themes/atomize-color-theme.json holds it. */
const ATOMIZE = {
  id: "atomize-color-theme", label: "Atomize", mode: "dark",
  seed: { bg: "#282c34", ink: "#abb2bf", accent: "#6494ed", green: "#43d08a", orange: "#e0c285", red: "#ff6347",
    syntax: { comment: "#5c6370", keyword: "#c678dd", string: "#98c379", number: "#d19a66", title: "#61afef", type: "#e5c07b", attr: "#e06c75" } },
  source: { file: "Atomize-color-theme.json", derived: [] },
};

const fakeHome = fs.mkdtempSync(path.join(os.tmpdir(), "realm-home-plain-home-"));
const scriptFile = path.join(fakeHome, "fake-script.json");
fs.writeFileSync(scriptFile, JSON.stringify(SCRIPT));
const W = 1440, H = 900;
const app = await launchLiveApp({
  name: "home-plain-words", inspect: true, timeoutMs: 60_000,
  args: ["--disable-renderer-backgrounding", "--disable-background-timer-throttling", "--disable-backgrounding-occluded-windows"],
  env: { HOME: fakeHome, REALM_FAKE_SCRIPT: scriptFile, REALM_HTML_MENUS: "1" },
});
console.log("PORTS", JSON.stringify(app.ports));
const { page, main } = app;
const ev = (expr) => page.eval(expr);
const js = (v) => JSON.stringify(v);
const STORE = `(() => { const el = document.querySelector('.app'); const k = Object.keys(el).find((x) => x.startsWith('__reactFiber$'));
  for (let f = el[k]; f; f = f.return) { const v = f.memoizedProps?.value; if (v && typeof v.getState === 'function') return v; } return null; })()`;

let api;

async function emulate() {
  await page.send("Emulation.setFocusEmulationEnabled", { enabled: true });
  await page.send("Emulation.setDeviceMetricsOverride", { width: W, height: H, deviceScaleFactor: 2, mobile: false });
  await ev(`(() => { const r = document.documentElement; r.removeAttribute("data-window-inactive");
    new MutationObserver(() => r.removeAttribute("data-window-inactive")).observe(r, { attributes: true, attributeFilter: ["data-window-inactive"] }); return true; })()`);
}
async function face(mode) {
  await api.call("settings.set", { key: "ui.theme", value: mode });
  await until(() => ev(`document.documentElement.dataset.mode === ${js(mode)}`), 10_000, mode);
  await sleep(1500);
}
const shot = async (name) => { await sleep(600); await app.screenshot(path.join(OUT, `${name}.png`)); };

/** Until the session's last message has taken its turn to `status`. */
const reach = (id, status, tag) => until(async () => {
  const log = await api.call("sessions.events", { id, afterSeq: 0, limit: 2_000, types: ["user_message", "status"] });
  const sent = log.findLastIndex((e) => e.event.type === "user_message");
  const after = sent < 0 ? null : log.slice(sent + 1).filter((e) => e.event.type === "status").at(-1);
  return after?.event.payload.status === status && (await api.call("sessions.get", { id })).status === status;
}, 45_000, `${tag} ${status}`);
async function drive(title, spaceId, text, status) {
  const { session, itemId } = await api.call("sessions.create", { spaceId, agentKind: "fake", permissionMode: "default", title });
  if (session.agentKind !== "fake") throw new Error(`${title} is not on the scripted agent`);
  await api.call("sessions.send", { id: session.id, text, attachments: [], mentions: [] });
  await reach(session.id, status, title);
  await sleep(300);
  return { id: session.id, itemId, title };
}
/** Read once, then sent again: finished after it was last read, which is what unread means. */
async function finishUnread(title, spaceId) {
  const s = await drive(title, spaceId, "HP finishes", "idle");
  await api.call("sessions.markSeen", { id: s.id, seq: (await api.call("sessions.get", { id: s.id })).lastEventSeq });
  await api.call("sessions.send", { id: s.id, text: "HP finishes", attachments: [], mentions: [] });
  await reach(s.id, "idle", title);
  return s;
}

/** The home as its rows say it: each group's name and its rows' accessible names. */
const readHome = () => ev(`[...document.querySelectorAll('.session-pane[data-composer="hero"] .home-groups')].map((h) =>
  [...h.querySelectorAll('section.home-group')].map((g) => ({ name: g.getAttribute('aria-label'),
    rows: [...g.querySelectorAll('.home-row')].map((b) => b.getAttribute('aria-label')),
    more: g.querySelector('.home-more')?.textContent ?? null,
    answers: [...g.querySelectorAll('.home-row-answer')].map((b) => b.getAttribute('aria-label')),
    subjects: [...g.querySelectorAll('.home-row-subject')].map((c) => c.textContent) })))`);

try {
  await page.send("Emulation.setFocusEmulationEnabled", { enabled: true });
  await main.eval(`require("electron").BrowserWindow.getAllWindows()[0].setSize(${W}, ${H})`);
  await setupLiveSpace(page, "Atlas");
  api = rpc(app.ports.server, await daemonToken(app.home));
  await api.ready;
  fs.mkdirSync(path.join(app.home, "themes"), { recursive: true });
  fs.writeFileSync(path.join(app.home, "themes", "atomize-color-theme.json"), JSON.stringify(ATOMIZE, null, 2));
  for (const [key, value] of Object.entries(LOOK)) await api.call("settings.set", { key, value });
  await api.call("settings.set", { key: "ui.lastAgentKind", value: "fake" });

  const profiles = await api.call("profiles.list", {});
  const atlas = (await api.call("spaces.list", {})).find((sp) => sp.profileId === profiles[0].id);
  const errands = await api.call("spaces.create", { profileId: atlas.profileId, name: "Errands" });
  const school = await api.call("profiles.create", { name: "School" });
  const lectures = await api.call("spaces.create", { profileId: school.id, name: "Lectures" });

  await drive("Fix the login redirect", atlas.id, "HP runs a command", "waiting_permission");
  await drive("Tidy the README", errands.id, "HP patches", "waiting_permission");
  await drive("Pick a cache store", atlas.id, "HP asks", "waiting_permission");
  await drive("Deploy the preview", errands.id, "HP fails", "error");
  await drive("Away in another profile", lectures.id, "HP asks", "waiting_permission");
  const lead = await drive("Split the migration", atlas.id, "HP leads", "idle");
  const child = await until(async () => (await api.call("sessions.listAllFull", { profileId: null })).find((s) => s.dispatchedBy?.sessionId === lead.id), 30_000, "the sub-agent");
  await reach(child.id, "waiting_permission", "the sub-agent");
  for (const [t, sp] of [["Draft the launch post", atlas.id], ["Summarise the PR reviews", errands.id], ["Rename the env vars", atlas.id], ["Sort the inbox labels", errands.id]]) {
    await finishUnread(t, sp);
  }
  const read = await drive("Already read", atlas.id, "HP finishes", "idle");
  await api.call("sessions.markSeen", { id: read.id, seq: (await api.call("sessions.get", { id: read.id })).lastEventSeq });
  // Last, so it is still running through every shot.
  const working = await api.call("sessions.create", { spaceId: atlas.id, agentKind: "fake", permissionMode: "default", title: "Write the billing tests" });
  await api.call("sessions.send", { id: working.session.id, text: "HP works", attachments: [], mentions: [] });
  await reach(working.session.id, "running", "the running turn");

  const fresh = await api.call("sessions.create", { spaceId: atlas.id, agentKind: "fake", permissionMode: "default", title: "Fresh" });
  await page.send("Page.reload", {});
  await until(() => ev(`!!document.querySelector('.app')`), 30_000, "the app after the reload");
  await emulate();
  await until(() => ev(`(async () => { const s = ${STORE}.getState(); if (!s.items.some((i) => i.id === ${js(fresh.itemId)})) return false; await s.openItem(${js(fresh.itemId)}); return true; })()`), 20_000, "the fresh session");
  await until(() => ev(`!!document.querySelector('.session-pane[data-composer="hero"] .home-groups')`), 20_000, "the home's groups");
  // The waiting rows read their requests from transcripts the home opens for them.
  await until(async () => JSON.stringify(await readHome()).includes("pnpm test"), 45_000, "the command on its row");
  await sleep(1200);

  const [home] = await readHome();
  console.log("HOME", js(home));
  const named = (n) => home.find((g) => g.name === n);
  row("the groups stand in order: Needs your OK, Working on it, Ready for you", js(home.map((g) => g.name)) === js(["Needs your OK", "Working on it", "Ready for you"]), home.map((g) => g.name));
  const needs = named("Needs your OK");
  row("Needs your OK shows the command, the file change and the question first, and nothing from another profile",
    needs?.rows.length === 3 && needs.rows[0].startsWith("Fix the login redirect")
      && needs.rows[1].startsWith("Tidy the README") && needs.rows[2].startsWith("Pick a cache store") && needs.rows[2].includes("has a question")
      && !JSON.stringify(needs).includes("Away"), needs);
  row("a group of four shows three and Show all 4", needs?.more === "Show all 4", needs?.more);
  row("the Codex command row shows the command, not the agent's reason, and answers in place",
    needs?.subjects.includes("pnpm test --filter web") && !JSON.stringify(needs).includes(REASON)
      && needs.answers.includes("Answer Fix the login redirect here"), { subjects: needs?.subjects, answers: needs?.answers });
  row("Working on it holds the running turn", js(named("Working on it")?.rows.map((r) => r.split(" — ")[0])) === js(["Write the billing tests in Atlas"]), named("Working on it")?.rows);
  const ready = named("Ready for you");
  row("Ready for you holds the four unread and not the one read, newest first, with Show all 4",
    ready?.rows.length === 3 && ready.rows[0].startsWith("Sort the inbox labels") && !ready.rows.some((r) => r.startsWith("Already read")) && ready.more === "Show all 4", ready);
  row("no sub-agent has a row", !JSON.stringify(home).includes("HP child"), null);
  const rowLine = await ev(`[...document.querySelectorAll('.home-row-line')].map((n) => n.textContent)`);
  row("no engineering words on the screen", !rowLine.some((l) => /\b(session|turn|permission|worktree|agent_run)\b/i.test(l)), rowLine);

  // Show all opens the rest in place.
  await ev(`(() => { [...document.querySelectorAll('section.home-group')].find((g) => g.getAttribute('aria-label') === "Needs your OK").querySelector('.home-more').click(); return true; })()`);
  await sleep(500);
  const opened = (await readHome())[0].find((g) => g.name === "Needs your OK");
  row("Show all 4 opens the fourth row, the failure, in place", opened.rows.length === 4 && opened.more === "Show fewer"
    && opened.rows[3].startsWith("Deploy the preview") && opened.rows[3].includes("stopped, something went wrong"), opened);
  // The row without a file to name offers no Allow.
  row("the file change that names no file offers no Allow", !opened.answers.some((a) => a.includes("Tidy the README")), opened.answers);
  await ev(`(() => { document.querySelector('.home-more[aria-expanded="true"]').click(); return true; })()`);

  // Under the group names, the picture was lowered until they read; the card did not move.
  const geometry = await ev(`(() => { const home = document.querySelector('.home-groups'); const groups = home.getBoundingClientRect();
    const card = home.closest('.composer-dock').querySelector('.composer').getBoundingClientRect(); const pane = home.closest('.session-pane').getBoundingClientRect();
    const well = home.querySelector('.home-well').getBoundingClientRect();
    return { wellL: well.left, wellR: well.right, bar: home.offsetWidth - home.clientWidth, cardL: card.left, cardR: card.right, groupsL: groups.left, groupsR: groups.right, groupsTop: groups.top, cardBottom: card.bottom, paneBottom: pane.bottom, groupsBottom: groups.bottom }; })()`);
  row("the groups stand edge for edge with the card, under it, inside the pane",
    Math.abs(geometry.cardL - geometry.wellL) < 1 && Math.abs(geometry.cardR - geometry.wellR) < 1 && geometry.groupsTop > geometry.cardBottom && geometry.groupsBottom <= geometry.paneBottom + 0.5, geometry);

  for (const mode of ["light", "dark"]) {
    await face(mode);
    await shot(`home-1440-${mode}`);
  }
  // The fade-in: the home taken away and put back, its opacity sampled on every frame as it arrives.
  await ev(`window.realm?.motion?.set?.("off")`).catch(() => {});
  await page.send("Emulation.setEmulatedMedia", { features: [{ name: "prefers-reduced-motion", value: "no-preference" }] });
  await until(() => ev(`!matchMedia("(prefers-reduced-motion: reduce)").matches`), 10_000, "motion on");
  await ev(`(() => { const s = ${STORE}; s.setState({ home: "greeting" }); return true; })()`);
  await sleep(400);
  const fade = await ev(`new Promise((done) => { ${STORE}.setState({ home: "plain" }); const seen = []; const t0 = performance.now();
    const tick = () => { const el = document.querySelector('.home-groups'); if (el) seen.push(Number(getComputedStyle(el).opacity));
      if (performance.now() - t0 < 600) requestAnimationFrame(tick); else done({ min: Math.min(...seen), last: seen.at(-1), frames: seen.length,
        animation: el && getComputedStyle(el).animationName }); };
    requestAnimationFrame(tick); })`);
  row("the home fades in", fade.min < 1 && fade.last === 1, fade);

  // Just the ask box: the landing alone.
  await ev(`(async () => { await ${STORE}.getState().setHome("greeting"); return true; })()`);
  await sleep(800);
  const old = await ev(`({ groups: document.querySelectorAll('.home-groups').length, greeting: !!document.querySelector('.session-pane[data-composer="hero"] .hero-greeting') })`);
  row("Just the ask box draws the greeting and the ask box, and no group", old.groups === 0 && old.greeting, old);
  const saved = await api.call("settings.get", { key: "ui.home" });
  row("the choice is kept as ui.home", saved.value === "greeting", saved);
  for (const mode of ["light", "dark"]) {
    await face(mode);
    await shot(`greeting-1440-${mode}`);
  }
  await ev(`(async () => { await ${STORE}.getState().setHome("plain"); return true; })()`);

  // A narrow pane: the fresh session split with another.
  await ev(`(async () => { await ${STORE}.getState().splitNewSession("row"); return true; })()`);
  await until(() => ev(`document.querySelectorAll('.session-pane').length >= 2 && document.querySelectorAll('.home-groups').length >= 1`), 20_000, "the split");
  await sleep(1500);
  const widths = await ev(`[...document.querySelectorAll('.session-pane[data-composer="hero"]')].map((p) => Math.round(p.getBoundingClientRect().width)).filter((w) => w > 0)`);
  const split = await readHome();
  row("each pane of the split draws the home at its narrower width", split.length === widths.length && split.every((h) => h.length === 3), { widths, groups: split.map((h) => h.length) });
  for (const mode of ["light", "dark"]) {
    await face(mode);
    await shot(`home-split-${mode}`);
  }
} catch (err) {
  row("the check ran to the end", false, String(err?.stack ?? err));
  await app.screenshot(path.join(OUT, "failure.png")).catch(() => {});
} finally {
  api?.close();
  await app.stop();
  fs.rmSync(fakeHome, { recursive: true, force: true });
}
