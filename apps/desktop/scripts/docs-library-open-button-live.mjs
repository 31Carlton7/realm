/**
 * Live check and captures for #1091: in the documents pane's Library, as a list, with a filter on, the
 * "Open the Library" button was drawn in the first row's icon column ("Open" above the first
 * thumbnail, a stray "y" under it) rather than beside the Library head (run with: pnpm build && node
 * apps/desktop/scripts/docs-library-open-button-live.mjs).
 *
 * The documents pane is one of its own (serving no session, so the Library's head is the first and
 * names the columns), about 740 px wide; the Library holds a few files with two of them starred, and
 * the view is List. In light and dark, the button is read with no filter and with Filter ▸ Starred on: it has
 * to sit on the head's own line, right of "Library N", at its full width (squeezed into the icon
 * column it measured 54 px).
 *
 * Quiet window, scratch REALM_HOME and HOME, nothing billed. Shots and results.json go to LIVE_OUT_DIR
 * (LIVE_TAG prefixes the shot names, so a run on the old build can sit beside this one).
 */
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { daemonToken, tokenProtocols } from "./lib/daemon-token.mjs";
import { launchLiveApp, sleep, until } from "./lib/live-app.mjs";
import { setupLiveSpace } from "./lib/onboarding.mjs";

const OUT = process.env.LIVE_OUT_DIR ?? path.join(os.tmpdir(), "realm-docs-library-open-button-live");
const TAG = process.env.LIVE_TAG ?? "after";
fs.mkdirSync(OUT, { recursive: true });
const UNTHROTTLED = ["--disable-backgrounding-occluded-windows", "--disable-renderer-backgrounding", "--disable-background-timer-throttling"];
const PANE = `[...document.querySelectorAll('.documents-pane')].find((p) => p.getBoundingClientRect().width > 0)`;
const WIDTH = Number(process.env.LIVE_WIDTH ?? 1060);

/* The app's store, found from the React tree, to open the pane as a sidebar item would. */
const HELPERS = `globalThis.__live = {
  store() {
    const el = document.querySelector('.panehost') ?? document.querySelector('#root > *'); if (!el) return null;
    const key = Object.keys(el).find((k) => k.startsWith('__reactFiber$'));
    for (let f = key ? el[key] : null; f; f = f.return) { const v = f.memoizedProps?.value;
      if (v && typeof v.getState === 'function' && typeof v.subscribe === 'function' && 'activeProfileId' in (v.getState() ?? {})) return v; }
    return null;
  },
  st() { return __live.store()?.getState(); },
};`;

const rows = [];
const row = (name, pass, observed) => {
  rows.push({ name, pass, observed });
  if (!pass) process.exitCode = 1;
  console.log(`${pass ? "PASS" : "FAIL"} ${name} ${JSON.stringify(observed)}`);
  fs.writeFileSync(path.join(OUT, `${TAG}-results.json`), JSON.stringify(rows, null, 2));
};

function rpc(port, token) {
  const ws = new WebSocket(`ws://127.0.0.1:${port}`, tokenProtocols(token));
  let id = 0;
  const pending = new Map();
  ws.addEventListener("message", (m) => { const msg = JSON.parse(m.data); if (msg.id !== undefined) pending.get(msg.id)?.(msg); });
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

const scratchHome = fs.mkdtempSync(path.join(os.tmpdir(), "realm-docs-library-open-button-"));
const app = await launchLiveApp({ name: "docs-library-open-button", inspect: true, args: UNTHROTTLED, env: { REALM_HTML_MENUS: "1", HOME: scratchHome } });
const page = app.page;
const ev = (expr) => page.eval(expr);
const settle = async () => {
  await page.send("Emulation.setFocusEmulationEnabled", { enabled: true });
  await page.send("Emulation.setDeviceMetricsOverride", { width: WIDTH, height: 900, deviceScaleFactor: 2, mobile: false });
};
/** Where the button sits against the Library head and its first row. */
const measure = () => ev(`(() => { const pane = ${PANE}; if (!pane) return null;
  const b = [...pane.querySelectorAll('button')].find((x) => x.textContent === 'Open the Library'); if (!b) return null;
  const head = b.closest('.lib-h');
  const r = b.getBoundingClientRect(); const h = head.getBoundingClientRect();
  const first = pane.querySelector('section[aria-label=Library] [data-entry]')?.getBoundingClientRect();
  return { pane: Math.round(pane.getBoundingClientRect().width), chips: !!pane.querySelector('[aria-label="Remove Starred"]'),
    cols: head.classList.contains('cols'), button: { left: Math.round(r.left), top: Math.round(r.top), width: Math.round(r.width), height: Math.round(r.height) },
    headTop: Math.round(h.top), headBottom: Math.round(h.bottom),
    firstRowTop: first ? Math.round(first.top) : null }; })()`);
const shoot = async (name) => {
  const box = await ev(`(() => { const r = ${PANE}?.getBoundingClientRect(); return r ? { x: r.left, y: r.top, width: r.width, height: Math.min(r.height, 420) } : null; })()`);
  await app.screenshot(path.join(OUT, `${TAG}-${name}`), box ?? undefined);
  console.log("SHOT", `${TAG}-${name}`);
};
const clickByText = (sel, text) => ev(`(() => { const el = [...document.querySelectorAll(${JSON.stringify(sel)})].find((x) => x.getAttribute('aria-label') === ${JSON.stringify(text)} || x.textContent.trim().startsWith(${JSON.stringify(text)})); el?.click(); return !!el; })()`);

try {
  await settle();
  await setupLiveSpace(page, "notes");
  await ev(`window.realm.motion.set("off")`);
  const api = rpc(app.ports.server, await daemonToken(app.home));
  await api.ready;

  const added = path.join(scratchHome, "added");
  fs.mkdirSync(added);
  const names = ["brief", "notes", "plan", "report", "ideas"];
  const picked = names.map((n) => { const p = path.join(added, `${n}.md`); fs.writeFileSync(p, `# ${n}\n\nA short note.\n`); return p; });
  const profile = (await api.call("profiles.list", {}))[0];
  const { added: kept } = await api.call("library.add", { profileId: profile.id, paths: picked });
  for (const e of kept.slice(0, 2)) await api.call("library.star", { profileId: profile.id, path: e.path, starred: true });
  const space = (await api.call("spaces.list", {}))[0];
  const docs = await api.call("documents.create", { spaceId: space.id });
  await api.call("settings.set", { key: "ui.documentsView", value: "list" });

  for (const mode of ["light", "dark"]) {
    await api.call("settings.set", { key: "ui.theme", value: mode });
    await page.send("Page.reload");
    await sleep(1000);
    await until(() => ev(`!!document.querySelector(".panehost .panel") && !document.querySelector(".onboarding")`), 30_000, "the window after a reload");
    await settle();
    await ev(HELPERS);
    await until(() => ev(`document.documentElement.dataset.mode === ${JSON.stringify(mode)}`), 10_000, `${mode} mode`);
    await until(() => ev(`(async () => { const s = __live.st(); if (!s?.items.some((i) => i.id === ${JSON.stringify(docs.itemId)})) return false; await s.openItem(${JSON.stringify(docs.itemId)}); return true; })()`), 10_000, "the documents pane of its own");
    await until(() => measure(), 20_000, `${mode}: the Library head`);
    await sleep(600);

    const check = async (state) => {
      const m = await measure();
      await shoot(`${mode}-${state}.png`);
      const onHeadLine = !!m && m.button.top >= m.headTop - 2 && m.button.top + m.button.height <= m.headBottom + 2;
      const aboveRows = !!m && (m.firstRowTop === null || m.button.top + m.button.height <= m.firstRowTop);
      row(`${mode}, ${state}: Open the Library is whole, on the Library head, above the rows`, onHeadLine && aboveRows && m.button.width > 80, m);
    };
    await check("no-filter");

    await clickByText("button", "Filter");
    await until(() => ev(`!!document.querySelector('[role=menuitemcheckbox]')`), 5_000, "the Filter menu");
    await clickByText("[role=menuitemcheckbox]", "Starred");
    await page.send("Input.dispatchKeyEvent", { type: "keyDown", key: "Escape", code: "Escape", windowsVirtualKeyCode: 27 });
    await page.send("Input.dispatchKeyEvent", { type: "keyUp", key: "Escape", code: "Escape", windowsVirtualKeyCode: 27 });
    await until(() => measure().then((m) => m?.chips), 5_000, `${mode}: the Starred chip`);
    await sleep(600);
    await check("starred");

    await clickByText("button", "Remove Starred");
    await sleep(300);
  }
  api.close();
} catch (err) {
  row("the check ran to the end", false, String(err?.stack ?? err));
  await app.screenshot(path.join(OUT, `${TAG}-failure.png`)).catch(() => {});
} finally {
  await app.stop();
  fs.rmSync(scratchHome, { recursive: true, force: true });
}
