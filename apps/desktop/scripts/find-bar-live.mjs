/**
 * Live check for ⌘F in a session (run with: node apps/desktop/scripts/find-bar-live.mjs [outDir];
 * `pnpm build` first). The BUILT app on a scratch home, quiet, with the scripted agent.
 *
 * jsdom has no layout and no CSS Custom Highlight API, so the suite proves the bar's counting and
 * routing and nothing about what is painted. Here ⌘F goes in as a real key event, the matches are
 * read off `CSS.highlights`, a step is checked to move the transcript, and the bar is captured in
 * both faces. Escape is the way out: the bar goes, its highlight with it, and the keyboard goes back.
 * Widened to All sessions, the space's other sessions are listed from the server's index, and a pick
 * opens that session with its own bar finding the same words.
 */
import fs from "node:fs";
import path from "node:path";
import { daemonToken, tokenProtocols } from "./lib/daemon-token.mjs";
import { launchLiveApp, sleep, until } from "./lib/live-app.mjs";
import { setupLiveSpace } from "./lib/onboarding.mjs";

const js = (v) => JSON.stringify(v);
const outDir = path.resolve(process.argv[2] ?? path.join(process.env.TMPDIR ?? "/tmp", "realm-find-bar"));
const REPLY = (n) => `Turn ${n}. The retry budget is spent per request, not per session, so a slow upstream `
  + `cannot starve the queue. Raising the retry budget past three only hides the timeout; fix the timeout first.`;

function rpc(port, token) {
  const ws = new WebSocket(`ws://127.0.0.1:${port}`, tokenProtocols(token));
  let id = 0;
  const pending = new Map();
  const ready = new Promise((res) => ws.addEventListener("open", res));
  ws.addEventListener("message", (m) => {
    const msg = JSON.parse(m.data);
    if (msg.id !== undefined) pending.get(msg.id)?.(msg);
  });
  return {
    ready,
    call: (method, params) => new Promise((res, rej) => {
      const i = String(++id);
      pending.set(i, (msg) => (msg.ok ? res(msg.result) : rej(new Error(`${method}: ${msg.error?.message}`))));
      ws.send(JSON.stringify({ id: i, method, params }));
    }),
    close: () => ws.close(),
  };
}

/** A capture laid over the theme's page colour: the panes are translucent, and a capture keeps their
 *  alpha with none of the window material that sits under them on screen. */
async function shot(app, file) {
  const { data } = await app.page.send("Page.captureScreenshot", { format: "png" });
  const flat = await app.page.eval(`(async () => {
    const img = new Image(); img.src = "data:image/png;base64,${data}"; await img.decode();
    const c = document.createElement("canvas"); c.width = img.width; c.height = img.height;
    const g = c.getContext("2d");
    g.fillStyle = getComputedStyle(document.documentElement).getPropertyValue("--page").trim(); g.fillRect(0, 0, c.width, c.height);
    g.drawImage(img, 0, 0);
    return c.toDataURL("image/png").slice(22);
  })()`);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, Buffer.from(flat, "base64"));
}

const check = (name, cond, detail) => {
  if (!cond) process.exitCode = 1;
  console.log(`${cond ? "PASS" : "FAIL"} ${name}${detail !== undefined ? ` ${js(detail)}` : ""}`);
};

const scratchScript = fs.mkdtempSync(path.join(process.env.TMPDIR ?? "/tmp", "realm-find-bar-"));
const scriptFile = path.join(scratchScript, "fake-script.json");
// One reply per turn number, so every turn says the phrase and names itself.
fs.writeFileSync(scriptFile, js(Array.from({ length: 12 }, (_, i) => ({ on: `turn ${i + 1}:`, emit: [{ kind: "text", text: REPLY(i + 1) }] }))));
const app = await launchLiveApp({ name: "find-bar", env: { REALM_FAKE_SCRIPT: scriptFile, REALM_NO_LAYA_AUTO_INSTALL: "1" },
  args: ["--disable-renderer-backgrounding", "--disable-background-timer-throttling", "--disable-backgrounding-occluded-windows"] });
await app.page.send("Emulation.setFocusEmulationEnabled", { enabled: true });
let api = null;
try {
  const ev = (expr) => app.page.eval(expr);
  const press = async (key, { shift = false } = {}) => {
    const modifiers = 4 | (shift ? 8 : 0);
    const code = `Key${key.toUpperCase()}`;
    const vk = key.toUpperCase().charCodeAt(0);
    await app.page.send("Input.dispatchKeyEvent", { type: "rawKeyDown", key: shift ? key.toUpperCase() : key, code, modifiers, windowsVirtualKeyCode: vk });
    await app.page.send("Input.dispatchKeyEvent", { type: "keyUp", key, code, modifiers, windowsVirtualKeyCode: vk });
  };
  const type = async (text) => { await app.page.send("Input.insertText", { text }); };
  const state = () => ev(`(() => {
    const bar = document.querySelector('.find-bar');
    const all = CSS.highlights.get('realm-find'), cur = CSS.highlights.get('realm-find-current');
    const t = document.querySelector('.transcript');
    const r = cur && [...cur][0]?.getBoundingClientRect();
    return { bar: !!bar, count: bar?.querySelector('.find-count')?.textContent ?? null,
      focused: document.activeElement?.getAttribute('aria-label') ?? null,
      painted: (all ? all.size : 0) + (cur ? cur.size : 0), current: cur ? [...cur][0].toString() : null,
      scrollTop: Math.round(t?.scrollTop ?? 0), currentTop: r ? Math.round(r.top) : null,
      view: t ? { top: Math.round(t.getBoundingClientRect().top), bottom: Math.round(t.getBoundingClientRect().bottom) } : null };
  })()`);

  await setupLiveSpace(app.page, "Billing");
  api = rpc(app.ports.server, await daemonToken(app.home));
  await api.ready;
  const [first] = await until(async () => { const all = await api.call("sessions.listAllFull", {}); return all.length ? all : null; }, 15_000, "onboarding session");
  await api.call("sessions.setAgent", { id: first.id, agentKind: "fake" });
  for (let n = 1; n <= 12; n++) {
    await api.call("sessions.send", { id: first.id, text: `turn ${n}: what should the retry budget be for the ${["ingest", "export", "billing", "search"][n % 4]} queue?` });
    await until(() => ev(`[...document.querySelectorAll('.msg-assistant')].some((m) => m.textContent.includes(${js(`Turn ${n}.`)}))`), 20_000, `turn ${n}`);
  }
  // A second session in the space that says the phrase too, and one in another space that must not
  // be listed.
  const { session: other } = await api.call("sessions.create", { spaceId: first.spaceId, agentKind: "fake", title: "Queue tuning" });
  await api.call("sessions.send", { id: other.id, text: "turn 3: and the retry budget for the nightly export?" });
  const space = (await api.call("spaces.list", {})).find((x) => x.id === first.spaceId);
  const elsewhere = await api.call("spaces.create", { profileId: space.profileId, name: "Elsewhere", icon: "folder" });
  const { session: outside } = await api.call("sessions.create", { spaceId: elsewhere.id, agentKind: "fake", title: "Somewhere else" });
  await api.call("sessions.send", { id: outside.id, text: "turn 4: the retry budget over there" });
  await until(async () => (await api.call("sessions.events", { id: outside.id, afterSeq: 0, limit: 100 })).length > 2 || null, 20_000, "the other space's turn");
  await sleep(800);

  for (const theme of ["dark", "light"]) {
    await api.call("settings.set", { key: "ui.theme", value: theme });
    await until(() => ev(`document.documentElement.dataset.mode === ${js(theme)}`), 10_000, `${theme} mode`);
    await sleep(1200);
    // Focus the prompter, as a person reading the session would have it.
    await ev(`(() => { document.querySelector('.composer textarea, .composer [contenteditable]')?.focus(); return true; })()`);
    await press("f");
    await until(async () => (await state()).focused === "Find in session" || null, 5_000, "the find field takes the keyboard");
    await ev(`(() => { const f = document.querySelector('.find-bar input'); f.select(); return true; })()`);
    await type("retry budget");
    await sleep(400);
    const found = await state();
    check(`${theme}: ⌘F from the prompter opens the bar and finds in the transcript`, found.bar && found.painted > 2 && /^\d+ of \d+\+?$/.test(found.count), found);
    check(`${theme}: the current match is the phrase`, found.current?.toLowerCase() === "retry budget", found.current);
    await shot(app, path.join(outDir, `find-session-${theme}.png`));

    // Step back three: the transcript moves to keep the match in view.
    const before = await state();
    for (let i = 0; i < 3; i++) await press("g", { shift: true });
    await sleep(500);
    const stepped = await state();
    check(`${theme}: ⇧⌘G steps back and keeps the match on screen`, stepped.count !== before.count
      && stepped.currentTop >= stepped.view.top && stepped.currentTop <= stepped.view.bottom, { before: before.count, after: stepped.count, top: stepped.currentTop, view: stepped.view });
    await shot(app, path.join(outDir, `find-session-stepped-${theme}.png`));

    // One click widens it to every session in the space.
    await ev(`(() => { [...document.querySelectorAll('.find-scope label')].find((l) => l.textContent === 'All sessions').click(); return true; })()`);
    const listed = await until(() => ev(`(() => { const rows = [...document.querySelectorAll('.find-hit')]; return rows.length ? rows.map((r) => r.querySelector('.find-hit-name').textContent) : null; })()`), 10_000, "the space's hits");
    const widened = await state();
    check(`${theme}: All sessions lists this space's sessions and no other space's`, listed.length === 2 && listed.includes("Queue tuning") && !listed.includes("Somewhere else"), listed);
    check(`${theme}: widened, the transcript's highlight is put away`, widened.painted === 0 && widened.count === "2 sessions", widened);
    await shot(app, path.join(outDir, `find-all-sessions-${theme}.png`));
    // Back to this session for the next steps.
    await ev(`(() => { [...document.querySelectorAll('.find-scope label')].find((l) => l.textContent === 'This session').click(); return true; })()`);

    await ev(`(() => { document.querySelector('.find-bar input').dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })); return true; })()`);
    await sleep(300);
    const closed = await state();
    check(`${theme}: Escape closes the bar, clears the highlight and hands the prompter back the keyboard`,
      !closed.bar && closed.painted === 0 && closed.focused !== "Find in session", closed);
  }

  // A pick opens the other session, its own bar already finding the words.
  await ev(`(() => { document.querySelector('.composer textarea')?.focus(); return true; })()`);
  await press("f");
  await until(async () => (await state()).focused === "Find in session" || null, 5_000, "the bar again");
  await ev(`(() => { [...document.querySelectorAll('.find-scope label')].find((l) => l.textContent === 'All sessions').click(); return true; })()`);
  await until(() => ev(`document.querySelectorAll('.find-hit').length === 2`), 10_000, "the hits again");
  await ev(`(() => { [...document.querySelectorAll('.find-hit')].find((r) => r.textContent.includes('Queue tuning')).click(); return true; })()`);
  const opened = await until(async () => {
    const s = await ev(`(() => ({ crumb: document.querySelector('.session-pane[data-focused] .find-bar') ? document.title : null,
      query: document.querySelector('.session-pane[data-focused] .find-bar input')?.value ?? null,
      count: document.querySelector('.session-pane[data-focused] .find-count')?.textContent ?? null,
      text: document.querySelector('.session-pane[data-focused] .transcript-col')?.textContent ?? '' }))()`);
    return s.query && s.text.includes("nightly export") ? s : null;
  }, 10_000, "the picked session with its bar").catch(() => null);
  check("a pick opens that session finding the same words", opened?.query === "retry budget" && /^1 of 3$/.test(opened?.count ?? ""), opened && { query: opened.query, count: opened.count });
  await shot(app, path.join(outDir, "find-picked-session-light.png"));
  console.log(`captures in ${outDir}`);
} finally {
  api?.close();
  await app.stop();
  fs.rmSync(scratchScript, { recursive: true, force: true });
}
