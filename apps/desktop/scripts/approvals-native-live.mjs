/**
 * Live check: a browser view gives up the corner to the approval popups (3.0 F16, slice 3)
 * (run with: pnpm build && node apps/desktop/scripts/approvals-native-live.mjs)
 *
 * The BUILT app on a scratch home. The scripted agent shows a browser page, the sidebar folds and the
 * session steps aside, so the page fills the window and `placeToastStack` has no clear spot along the
 * foot. Then a scripted session in another space asks for a command. The browser's native view must
 * end above the stack while the request waits, and take its full height back once it is answered.
 *
 * A page capture renders the DOM only and a window capture misses the native view, so each picture
 * is the two put together: the view's own capture drawn at the bounds main reports for it, over the
 * page's. In light and dark. Bills nothing: the scripted agent stands in for every engine.
 */
import { createServer } from "node:http";
import fs from "node:fs";
import path from "node:path";
import { daemonToken, tokenProtocols } from "./lib/daemon-token.mjs";
import { launchLiveApp, sleep, until } from "./lib/live-app.mjs";
import { setupLiveSpace } from "./lib/onboarding.mjs";

const js = (v) => JSON.stringify(v);
const shots = process.env.LIVE_OUT ?? path.resolve(path.dirname(new URL(import.meta.url).pathname), "../.verify/approvals-native-live");
const check = (name, cond, detail) => {
  if (!cond) process.exitCode = 1;
  console.log(`${cond ? "PASS" : "FAIL"} ${name}${detail !== undefined ? ` ${js(detail)}` : ""}`);
};

function rpc(port, token) {
  const ws = new WebSocket(`ws://127.0.0.1:${port}`, tokenProtocols(token));
  let id = 0;
  const pending = new Map();
  const ready = new Promise((res) => ws.addEventListener("open", res));
  ws.addEventListener("message", (m) => { const msg = JSON.parse(m.data); if (msg.id !== undefined) pending.get(msg.id)?.(msg); });
  return {
    ready,
    call: (method, params) => new Promise((res, rej) => {
      const i = String(++id);
      pending.set(i, (msg) => (msg.ok ? res(msg.result) : rej(new Error(`${method}: ${msg.error?.message}`))));
      ws.send(js({ id: i, method, params }));
    }),
    close: () => ws.close(),
  };
}

// A page that fills its view with one flat colour, so the composite shows exactly where the view ends.
const site = createServer((_req, res) => {
  res.setHeader("content-type", "text/html");
  res.end(`<title>Launch page</title><body style="margin:0;height:100vh;background:#3d8bfd;color:#fff;font:600 28px system-ui;display:grid;place-items:center">Launch page</body>`);
});
await new Promise((r) => site.listen(0, "127.0.0.1", r));
const pageUrl = `http://127.0.0.1:${site.address().port}/launch`;

fs.mkdirSync(shots, { recursive: true });
const scriptDir = fs.mkdtempSync(path.join(process.env.TMPDIR ?? "/tmp", "realm-approvals-native-"));
const scriptFile = path.join(scriptDir, "fake-script.json");
fs.writeFileSync(scriptFile, js([
  { on: "Show the pane", emit: [{ kind: "call", tool: "realm-workspace__pane_show", input: {}, argsFromMessage: true }, { kind: "text", text: "Shown." }] },
  { on: "AP migrate", emit: [{ kind: "tool", name: "Bash", needsPermission: true, asksInFullAccess: true, input: { command: "pnpm db:migrate --env staging" }, result: "ok" }] },
]));
const app = await launchLiveApp({
  name: "approvals-native", inspect: true,
  args: ["--disable-backgrounding-occluded-windows", "--disable-renderer-backgrounding", "--disable-background-timer-throttling"],
  env: { REALM_LIVE_SCRATCH: "1", REALM_FAKE_STANDS_IN: "claude,codex", REALM_FAKE_SCRIPT: scriptFile },
});
let api = null;
try {
  const ev = (expr) => app.page.eval(expr);
  /** Run `body` against this window's store, found from the DOM up; `s` is the store. */
  const withStore = (body) => ev(`(async () => {
    const el = document.querySelector('.app') ?? document.querySelector('#root > *');
    const key = Object.keys(el).find((k) => k.startsWith('__reactFiber$'));
    for (let f = el[key]; f; f = f.return) { const s = f.memoizedProps?.value;
      if (s && typeof s.getState === 'function' && 'toastReserve' in s.getState()) return (${body})(s); }
    throw new Error('no store'); })()`);
  const viewBounds = () => app.main.eval(`(() => { const w = require("electron").BrowserWindow.getAllWindows().find((w) => w.isResizable());
    const v = w.contentView.children.find((v) => v.webContents?.getURL() === ${js(pageUrl)});
    return v ? { ...v.getBounds(), visible: v.getVisible() } : null; })()`);
  const stackRect = () => ev(`(() => { const s = document.querySelector('section.ap'); if (!s) return null;
    const r = s.getBoundingClientRect(); return { x: r.x, y: r.y, width: r.width, height: r.height }; })()`);

  /** The page's capture with the view's own drawn over it at its bounds. */
  async function composite(name) {
    await sleep(600);
    const { data: pagePng } = await app.page.send("Page.captureScreenshot", { format: "png" });
    const view = await app.main.eval(`(async () => { const w = require("electron").BrowserWindow.getAllWindows().find((w) => w.isResizable());
      const v = w.contentView.children.find((v) => v.webContents?.getURL() === ${js(pageUrl)});
      const b = v.getBounds(); const img = await v.webContents.capturePage();
      return { bounds: b, png: img.toPNG().toString("base64") }; })()`);
    const out = await ev(`(async () => {
      const load = (b64) => new Promise((res) => { const i = new Image(); i.onload = () => res(i); i.src = "data:image/png;base64," + b64; });
      const page = await load(${js(pagePng)}), view = await load(${js(view.png)});
      const scale = page.width / window.innerWidth, b = ${js(view.bounds)};
      const c = document.createElement("canvas"); c.width = page.width; c.height = page.height;
      const g = c.getContext("2d"); g.drawImage(page, 0, 0);
      g.drawImage(view, b.x * scale, b.y * scale, b.width * scale, b.height * scale);
      return c.toDataURL("image/png").slice("data:image/png;base64,".length); })()`);
    const file = path.join(shots, `${name}.png`);
    fs.writeFileSync(file, Buffer.from(out, "base64"));
    console.log(`shot ${file}`);
  }

  await setupLiveSpace(app.page, "Acme API");
  await until(() => ev(`!!document.querySelector('.composer')`), 30_000, "composer");
  api = rpc(app.ports.server, await daemonToken(app.home));
  await api.ready;

  const [lead] = await until(async () => { const all = await api.call("sessions.listAllFull", {}); return all.length ? all : null; }, 15_000, "onboarding session");
  const acme = (await api.call("spaces.list", {})).find((s) => s.id === lead.spaceId);
  const mobile = await api.call("spaces.create", { profileId: acme.profileId, name: "Mobile", icon: "cube", color: "#2fae6a" });
  const { browserId } = await api.call("browsers.create", { spaceId: acme.id, url: pageUrl });
  await api.call("sessions.send", { id: lead.id, text: `Show the pane ${js({ browserId })}`, attachments: [], mentions: [] });
  await until(viewBounds, 30_000, "the browser view");

  for (const mode of ["dark", "light"]) {
    await api.call("settings.set", { key: "ui.theme", value: mode });
    await until(async () => (await ev(`document.documentElement.dataset.mode`)) === mode, 10_000, `${mode} mode`);
    // The page fills the window: no sidebar, and the session stepped aside.
    await withStore(`async (s) => { if (!s.getState().sidebarCollapsed) await s.getState().toggleSidebar();
      if (!s.getState().sessionHidden) await s.getState().toggleSessionPane(); return true; }`);
    await sleep(800);
    const win = await ev(`({ width: window.innerWidth, height: window.innerHeight })`);
    const full = await until(async () => { const b = await viewBounds(); return b?.visible && b.y + b.height >= win.height - 24 ? b : null; }, 10_000, "the page fills the window");
    check(`${mode}: with nothing waiting, the page runs to the window's foot`, full.x < 80 && full.y + full.height >= win.height - 24, { full, win });
    await composite(`approvals-native-before-${mode}`);

    const { session } = await api.call("sessions.create", { spaceId: mobile.id, agentKind: "fake", permissionMode: "default", title: "Run the staging migration" });
    await api.call("sessions.send", { id: session.id, text: "AP migrate" });
    const request = await until(async () => {
      const events = await api.call("sessions.events", { id: session.id, afterSeq: 0, limit: 2_000 });
      return events.find((e) => e.event.type === "permission_request")?.event.payload;
    }, 30_000, "the migration asks");
    const card = await until(stackRect, 15_000, "the stack");
    const yielded = await until(async () => { const b = await viewBounds(); return b && b.y + b.height <= card.y ? b : null; }, 10_000, "the view gives up the corner").catch(() => null);
    check(`${mode}: the page ends above the stack while the request waits`, yielded !== null, { card, view: await viewBounds() });
    const reserve = await withStore(`(s) => s.getState().toastReserve`);
    check(`${mode}: the reserve runs to the window's bottom-right corner`, reserve && Math.round(reserve.x + reserve.width) === win.width && Math.round(reserve.y + reserve.height) === win.height, reserve);
    await composite(`approvals-native-waiting-${mode}`);

    await api.call("sessions.respondPermission", { id: session.id, requestId: request.requestId, decision: "deny" });
    await until(async () => (await stackRect()) === null, 10_000, "the stack empties");
    const back = await until(async () => { const b = await viewBounds(); return b && b.y + b.height >= win.height - 24 ? b : null; }, 10_000, "the page takes the corner back").catch(() => null);
    check(`${mode}: answered, the page takes its full height back`, back !== null, await viewBounds());
    check(`${mode}: and the reserve is gone`, (await withStore(`(s) => s.getState().toastReserve`)) === null);
  }
} catch (err) {
  process.exitCode = 1;
  console.error(err);
  console.error(`scratch: ${app.scratch}`);
} finally {
  api?.close();
  site.close();
  await app.stop();
  fs.rmSync(scriptDir, { recursive: true, force: true });
}
