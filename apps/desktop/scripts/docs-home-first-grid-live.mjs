/**
 * Live check and captures for the report that the Library opened on its grid drew something closer to
 * a list, and only came right after flipping to List and back (run with: pnpm build && node
 * apps/desktop/scripts/docs-home-first-grid-live.mjs).
 *
 * The Library home in the documents pane, with Grid chosen before it opens: the scroller is drawn only
 * once the lists arrive, after the loading mark, and its columns are counted from the scroller's width.
 * In light and dark, the pane is opened from the session's "+" and then restored by a reload, and each
 * time the Library section's columns are read as drawn, then again after List and back to Grid, which
 * is the layout the user ends up with. The first must already match it, and be more than one.
 *
 * Quiet window, scratch REALM_HOME and HOME, scripted agent, nothing billed. Shots and results.json go
 * to LIVE_OUT_DIR / LIVE_OUT.
 */
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { daemonToken, tokenProtocols } from "./lib/daemon-token.mjs";
import { openSideTool } from "./lib/side-tools.mjs";
import { launchLiveApp, sleep, until } from "./lib/live-app.mjs";
import { setupLiveSpace } from "./lib/onboarding.mjs";

const OUT = process.env.LIVE_OUT_DIR ?? process.env.LIVE_OUT ?? path.join(os.tmpdir(), "realm-docs-home-first-grid-live");
fs.mkdirSync(OUT, { recursive: true });
const UNTHROTTLED = ["--disable-backgrounding-occluded-windows", "--disable-renderer-backgrounding", "--disable-background-timer-throttling"];
const PANE = `[...document.querySelectorAll('.documents-pane')].find((p) => p.getBoundingClientRect().width > 0)`;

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

const scratchHome = fs.mkdtempSync(path.join(os.tmpdir(), "realm-docs-home-first-grid-"));
const app = await launchLiveApp({ name: "docs-home-first-grid", inspect: true, args: UNTHROTTLED, env: { REALM_HTML_MENUS: "1", HOME: scratchHome } });
const page = app.page;
const ev = (expr) => page.eval(expr);
const settle = async () => {
  await page.send("Emulation.setFocusEmulationEnabled", { enabled: true });
  await page.send("Emulation.setDeviceMetricsOverride", { width: 1440, height: 900, deviceScaleFactor: 2, mobile: false });
  await page.send("Emulation.setEmulatedMedia", { features: [{ name: "prefers-reduced-motion", value: "no-preference" }] });
};
/** The Library section's grid as drawn: its columns, the --cols the home set, and how many cards. */
const layout = () => ev(`(() => { const pane = ${PANE}; const s = pane?.querySelector('.docs-home-scroll');
  const grid = pane?.querySelector('section[aria-label=Library] .lib-grid'); if (!s || !grid) return null;
  const cards = [...grid.querySelectorAll('[data-entry]')];
  return { cols: s.style.getPropertyValue('--cols'), columns: getComputedStyle(grid).gridTemplateColumns.split(' ').length,
    rowsOfCards: new Set(cards.map((c) => Math.round(c.getBoundingClientRect().top))).size, cards: cards.length,
    scrollerWidth: s.clientWidth, cardWidth: cards[0] ? Math.round(cards[0].getBoundingClientRect().width) : 0 }; })()`);
const setView = (v) => ev(`(() => { const b = ${PANE}?.querySelector('.library-view button[aria-label=${JSON.stringify(v === "grid" ? "Grid" : "List")}]'); b?.click(); return !!b; })()`);
const shoot = async (name) => {
  const box = await ev(`(() => { const r = ${PANE}?.querySelector('.docs-home')?.getBoundingClientRect(); return r ? { x: r.left, y: r.top, width: r.width, height: r.height } : null; })()`);
  await app.screenshot(path.join(OUT, name), box ?? undefined);
  console.log("SHOT", name);
};

try {
  await settle();
  await setupLiveSpace(page, "notes");
  await ev(`window.realm.motion.set("off")`);
  const api = rpc(app.ports.server, await daemonToken(app.home));
  await api.ready;
  const session = (await api.call("sessions.listAllFull", {}))[0];
  await api.call("sessions.setAgent", { id: session.id, agentKind: "fake" }).catch(() => {});

  const added = path.join(scratchHome, "added");
  fs.mkdirSync(added);
  const names = ["brief", "notes", "plan", "report", "ideas", "draft", "outline", "summary"];
  const picked = names.map((n) => { const p = path.join(added, `${n}.md`); fs.writeFileSync(p, `# ${n}\n\nA short note.\n`); return p; });
  const profile = (await api.call("profiles.list", {}))[0];
  await api.call("library.add", { profileId: profile.id, paths: picked });
  // Grid chosen before the home is ever drawn, as a person who picked it last time opens Realm.
  await api.call("settings.set", { key: "ui.documentsView", value: "grid" });

  const firstAndToggled = async (mode, how) => {
    await until(() => layout().then((l) => l && l.cards > 0), 20_000, `${mode} ${how}: the Library's cards`);
    await sleep(800);
    const first = await layout();
    await shoot(`${mode}-${how}-first.png`);
    await setView("list");
    await sleep(400);
    await setView("grid");
    await until(() => layout().then((l) => l && l.cards > 0), 5_000, `${mode} ${how}: the cards again`);
    await sleep(800);
    const toggled = await layout();
    await shoot(`${mode}-${how}-after-toggle.png`);
    row(`${mode}, ${how}: the grid as first drawn is the grid List → Grid gives`,
      !!first && first.columns === toggled.columns && first.columns > 1 && first.rowsOfCards === toggled.rowsOfCards, { first, toggled });
  };

  for (const mode of ["light", "dark"]) {
    await api.call("settings.set", { key: "ui.theme", value: mode });
    await page.send("Page.reload");
    await sleep(1000);
    await until(() => ev(`!!document.querySelector("textarea") && !document.querySelector(".onboarding")`), 30_000, "the window after a reload");
    await settle();
    await until(() => ev(`document.documentElement.dataset.mode === ${JSON.stringify(mode)}`), 10_000, `${mode} mode`);
    // Opened: from the session's "+" when it is not already restored.
    if (!(await ev(`!!${PANE}`))) await openSideTool(page, null, "Documents");
    await firstAndToggled(mode, "opened");

    // Restored: the pane is drawn again at launch with the home on it, nothing clicked.
    await page.send("Page.reload");
    await sleep(1000);
    await until(() => ev(`!!document.querySelector("textarea") && !document.querySelector(".onboarding")`), 30_000, "the window after a reload");
    await settle();
    await until(() => ev(`!!${PANE}`), 20_000, "the documents pane restored");
    await firstAndToggled(mode, "restored");
  }
  api.close();
} catch (err) {
  row("the check ran to the end", false, String(err?.stack ?? err));
  await app.screenshot(path.join(OUT, "failure.png")).catch(() => {});
} finally {
  await app.stop();
  fs.rmSync(scratchHome, { recursive: true, force: true });
}
