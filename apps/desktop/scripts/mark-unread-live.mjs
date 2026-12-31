/**
 * Live check: "Mark as unread" on a session (run with: node apps/desktop/scripts/mark-unread-live.mjs
 * after `pnpm build`, or through live-check.yml).
 *
 * A session on screen reads itself as events arrive. Marked unread from its sidebar row's menu, it
 * must show its dot at once, keep it while the scripted agent writes more into the pane the person is
 * looking at, and clear it only once they go to another session and come back. The server's mark is
 * read alongside: one event behind the log, then caught up. The row's menu says "Mark as read" while
 * the dot is up.
 *
 * Pictures of the sidebar row with its dot, in One light and in Atomize dark, go to LIVE_OUT_DIR /
 * LIVE_OUT as unread-one-light.png and unread-atomize-dark.png. Scripted agent only, on a scratch home.
 */
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { launchLiveApp, sleep, until } from "./lib/live-app.mjs";
import { daemonToken, tokenProtocols } from "./lib/daemon-token.mjs";
import { openFakeSession, setupLiveSpace } from "./lib/onboarding.mjs";

const OUT = process.env.LIVE_OUT_DIR ?? process.env.LIVE_OUT ?? path.join(os.tmpdir(), "realm-mark-unread-live");
fs.mkdirSync(OUT, { recursive: true });

const check = (name, cond, detail) => {
  if (!cond) process.exitCode = 1;
  console.log(`${cond ? "PASS" : "FAIL"} ${name}${detail !== undefined ? " " + JSON.stringify(detail) : ""}`);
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

const LOOK = { "ui.themeName.light": "one", "ui.themeName.dark": "atomize-color-theme", "ui.background": "sky-canyon", "ui.paneAlpha": 0, "ui.groundAlpha": 55 };
const ATOMIZE = {
  id: "atomize-color-theme", label: "Atomize", mode: "dark",
  seed: { bg: "#282c34", ink: "#abb2bf", accent: "#6494ed", green: "#43d08a", orange: "#e0c285", red: "#ff6347",
    syntax: { comment: "#5c6370", keyword: "#c678dd", string: "#98c379", number: "#d19a66", title: "#61afef", type: "#e5c07b", attr: "#e06c75" } },
  source: { file: "Atomize-color-theme.json", derived: [] },
};

const app = await launchLiveApp({
  name: "mark-unread", inspect: true, timeoutMs: 60_000, env: { REALM_HTML_MENUS: "1" },
  args: ["--disable-renderer-backgrounding", "--disable-background-timer-throttling", "--disable-backgrounding-occluded-windows"],
});
const { page } = app;
const ev = (expr) => page.eval(expr);
const js = (v) => JSON.stringify(v);
const STORE = `(() => { const el = document.querySelector('.app'); const k = Object.keys(el).find((x) => x.startsWith('__reactFiber$'));
  for (let f = el[k]; f; f = f.return) { const v = f.memoizedProps?.value; if (v && typeof v.getState === 'function') return v; } return null; })()`;
const rowOf = (id) => `document.querySelector('.sb-row[data-session=${js(id)}]')`;
const unreadOnRow = (id) => ev(`${rowOf(id)}?.dataset.unread === 'true'`);

try {
  await page.send("Emulation.setFocusEmulationEnabled", { enabled: true });
  await setupLiveSpace(page, "Realm");
  const api = rpc(app.ports.server, await daemonToken(app.home));
  await api.ready;
  fs.mkdirSync(path.join(app.home, "themes"), { recursive: true });
  fs.writeFileSync(path.join(app.home, "themes", "atomize-color-theme.json"), JSON.stringify(ATOMIZE, null, 2));
  for (const [key, value] of Object.entries(LOOK)) await api.call("settings.set", { key, value });
  await api.call("settings.set", { key: "ui.theme", value: "light" });

  const alpha = await openFakeSession(page, api.call, "Alpha");
  const space = (await api.call("spaces.list", {}))[0];
  const other = await api.call("sessions.create", { spaceId: space.id, agentKind: "fake", title: "Beta" });
  await api.call("sessions.send", { id: other.session.id, text: "Say something", attachments: [], mentions: [] });
  const settled = (id, atLeast) => until(async () => { const s = await api.call("sessions.get", { id }); return s.status === "idle" && s.lastEventSeq >= atLeast ? s : null; }, 20_000, `${id} settles`);
  const say = async (id, text, atLeast) => { await api.call("sessions.send", { id, text, attachments: [], mentions: [] }); return settled(id, atLeast); };
  const first = await say(alpha.id, "Say something", 2);
  await settled(other.session.id, 2);
  await sleep(600);
  const alphaItem = await ev(`${STORE}.getState().items.find((i) => i.refId === ${js(alpha.id)}).id`);
  const betaItem = await ev(`${STORE}.getState().items.find((i) => i.refId === ${js(other.session.id)}).id`);
  await until(() => ev(`!!${rowOf(alpha.id)}`), 15_000, "Alpha's sidebar row");

  const serverSeen = async (id) => { const s = await api.call("sessions.get", { id }); return { seen: s.seenSeq, last: s.lastEventSeq }; };
  check("on screen, the session reads itself: the dot is out and the server's mark is at the end", !(await unreadOnRow(alpha.id)) && (await serverSeen(alpha.id)).seen === first.lastEventSeq, await serverSeen(alpha.id));

  // The menu reads the window's own copy of the row, which can trail the server on a slow runner.
  await until(() => ev(`(() => { const s = ${STORE}.getState().sessions[${js(alpha.id)}]; return s.seenSeq >= s.lastEventSeq; })()`), 15_000, "the window's row to read as seen");
  const menuLabels = () => ev(`[...document.querySelectorAll('[role="menuitem"]')].map((e) => e.textContent.trim())`);
  const openRowMenu = async (id) => {
    await ev(`(() => { const r = ${rowOf(id)}.getBoundingClientRect(); ${rowOf(id)}.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: r.left + 20, clientY: r.top + r.height / 2 })); return true; })()`);
    await until(async () => (await menuLabels()).length > 0, 5_000, "the row's menu");
  };
  const choose = async (label) => {
    const done = await ev(`(() => { const e = [...document.querySelectorAll('[role="menuitem"]')].find((x) => x.textContent.trim().startsWith(${js(label)})); if (!e) return false; e.click(); return true; })()`);
    if (!done) throw new Error(`no menu row "${label}"`);
  };

  // ── Mark it from the row's menu ──
  await openRowMenu(alpha.id);
  const offered = await menuLabels();
  check("the row's menu offers Mark as unread", offered.some((l) => l.startsWith("Mark as unread")), offered);
  await choose("Mark as unread");
  await until(() => unreadOnRow(alpha.id), 2_000, "the dot at once");
  check("the dot shows at once", true);
  const marked = await until(async () => { const s = await serverSeen(alpha.id); return s.seen === s.last - 1 ? s : null; }, 5_000, "the server's mark");
  check("the server's mark is one event behind the log", marked.seen === marked.last - 1, marked);

  // ── The agent writes into the pane on screen ──
  await say(alpha.id, "Say something more", marked.last + 2);
  await sleep(1200);
  const while_ = await serverSeen(alpha.id);
  check("agent output arriving in the pane on screen leaves the dot up", await unreadOnRow(alpha.id), while_);
  check("…and the server's mark has not moved on", while_.seen === marked.seen, { marked, while_ });
  await openRowMenu(alpha.id);
  const read = await menuLabels();
  check("while the dot is up, the row's menu reads Mark as read", read.some((l) => l.startsWith("Mark as read")) && !read.some((l) => l.startsWith("Mark as unread")), read);
  await ev(`document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))`);
  await sleep(300);

  // ── Pictures, with the dot up ──
  const shoot = async (file) => {
    const box = await ev(`(() => { const r = ${rowOf(alpha.id)}.closest('.sb-section')?.getBoundingClientRect() ?? ${rowOf(alpha.id)}.getBoundingClientRect(); return { x: Math.max(0, r.left - 8), y: Math.max(0, r.top - 8), width: r.width + 16, height: r.height + 16 }; })()`);
    const { data } = await page.send("Page.captureScreenshot", { format: "png", clip: { ...box, scale: 2 } });
    fs.writeFileSync(path.join(OUT, file), Buffer.from(data, "base64"));
    const full = await page.send("Page.captureScreenshot", { format: "png" });
    fs.writeFileSync(path.join(OUT, file.replace(/\.png$/, "-window.png")), Buffer.from(full.data, "base64"));
  };
  for (const [mode, file] of [["light", "unread-one-light.png"], ["dark", "unread-atomize-dark.png"]]) {
    await api.call("settings.set", { key: "ui.theme", value: mode });
    await until(() => ev(`document.documentElement.dataset.mode === ${js(mode)}`), 10_000, `${mode} mode`);
    await sleep(700);
    check(`the dot is still up in ${mode}`, await unreadOnRow(alpha.id));
    await shoot(file);
  }

  // ── Leave and come back ──
  await ev(`(async () => { await ${STORE}.getState().openItem(${js(betaItem)}); return true; })()`);
  await sleep(800);
  check("going to another session keeps the dot", await unreadOnRow(alpha.id));
  await ev(`(async () => { await ${STORE}.getState().openItem(${js(alphaItem)}); return true; })()`);
  await until(async () => !(await unreadOnRow(alpha.id)), 5_000, "the dot clearing on return");
  const back = await until(async () => { const s = await serverSeen(alpha.id); return s.seen === s.last ? s : null; }, 5_000, "the server's mark caught up");
  check("coming back clears the dot and catches the server's mark up", !(await unreadOnRow(alpha.id)) && back.seen === back.last, back);
  api.close();
} catch (e) {
  console.log("FAIL", e.message);
  process.exitCode = 1;
} finally {
  await app.stop();
  console.log("pictures in", OUT);
}
