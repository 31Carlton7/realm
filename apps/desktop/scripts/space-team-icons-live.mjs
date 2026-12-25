/**
 * Live check and captures for the teammate marks on a space's Team page (3.0.3).
 *
 *   pnpm build && node apps/desktop/scripts/space-team-icons-live.mjs
 *
 * Boots the built app quietly on a scratch home with the scripted agent and makes a Lead and a second
 * teammate in the space under stub names. Then, in light and dark, it opens the space's Team page and
 * compares each row's mark with the one the sidebar's Team list draws for the same teammate: the same
 * shape, the same colour, and the Lead's star only on the Lead. Captures the page and the window.
 *
 * Rows go to results.json beside the PNGs, in LIVE_OUT_DIR / LIVE_OUT. A run on a branch without the
 * fix is expected to fail the marks row.
 */
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { launchLiveApp, sleep, until } from "./lib/live-app.mjs";
import { daemonToken, tokenProtocols } from "./lib/daemon-token.mjs";
import { setupLiveSpace } from "./lib/onboarding.mjs";

const OUT = process.env.LIVE_OUT_DIR ?? process.env.LIVE_OUT ?? path.join(os.tmpdir(), "realm-space-team-icons-live");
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

const W = 1440, H = 900;
const app = await launchLiveApp({
  name: "space-team-icons", inspect: true, timeoutMs: 60_000,
  args: ["--disable-renderer-backgrounding", "--disable-background-timer-throttling", "--disable-backgrounding-occluded-windows"],
});
const { page, main } = app;
const ev = (expr) => page.eval(expr);

const VISIBLE = (sel) => `[...document.querySelectorAll(${JSON.stringify(sel)})].find((e) => e.checkVisibility({ opacityProperty: true, visibilityProperty: true }) && e.getBoundingClientRect().width > 0)`;
const rectOf = (expr) => ev(`(() => { const e = ${expr}; if (!e) return null; const r = e.getBoundingClientRect(); return { x: r.x, y: r.y, width: r.width, height: r.height }; })()`);
const STORE = `(() => { const el = document.querySelector('.app'); const k = Object.keys(el).find((x) => x.startsWith('__reactFiber$'));
  for (let f = el[k]; f; f = f.return) { const v = f.memoizedProps?.value; if (v && typeof v.getState === 'function') return v; } return null; })()`;
const PANE = VISIBLE(".space-page-pane");

/** The marks inside a root, as "shape/color/star" strings: the star is the Lead's mask. */
const marksIn = (root) => `[...(${root})?.querySelectorAll("svg[data-shape]") ?? []].map((s) => s.dataset.shape + "/" + s.dataset.color + (s.querySelector("mask") ? "/star" : "")).sort()`;

try {
  await page.send("Emulation.setFocusEmulationEnabled", { enabled: true });
  await main.eval(`require("electron").BrowserWindow.getAllWindows()[0].setSize(${W}, ${H})`);
  await setupLiveSpace(page, "Atlas");
  await page.send("Page.reload");
  await sleep(1000);
  await until(() => ev(`!!document.querySelector("textarea") && !document.querySelector(".onboarding")`), 30_000, "the window after a reload");
  await page.send("Emulation.setDeviceMetricsOverride", { width: W, height: H, deviceScaleFactor: 1, mobile: false });

  const api = rpc(app.ports.server, await daemonToken(app.home));
  await api.ready;
  const space = (await api.call("spaces.list", {}))[0];
  const make = (input) => api.call("teammates.create", { spaceId: space.id, agentKind: "fake", brief: "", ...input });
  await make({ name: "Planner", handle: "planner", lead: true, icon: { shape: "circle", color: "orange" }, brief: "Keeps the plan and hands out the work." });
  await make({ name: "Reviewer", handle: "reviewer", icon: { shape: "hexagon", color: "green" }, brief: "Reads every diff before it ships." });
  await ev(`(async () => { await ${STORE}.getState().refreshTeammates(); return true; })()`);

  for (const mode of ["light", "dark"]) {
    await api.call("settings.set", { key: "ui.theme", value: mode });
    await until(() => ev(`document.documentElement.dataset.mode === ${JSON.stringify(mode)}`), 10_000, `${mode} mode`);
    await ev(`(() => { const s = ${STORE}.getState(); s.openSpacePage(s.activeSpaceId, "team"); return true; })()`);
    await until(() => ev(`!!${VISIBLE('.space-page-pane [aria-label="Open Planner"]')}`), 20_000, "the Team page");
    await sleep(800);

    // The first card is the Team list; the Cost card under it draws the same marks again.
    const page_ = await ev(marksIn(`${PANE}?.querySelector(".sf-card")`));
    const side = await ev(marksIn(`document.querySelector(".sidebar")`));
    const letters = await ev(`[...${PANE}.querySelectorAll(".sf-tm-mark")].length`);
    row(`${mode}: the Team page draws each teammate's mark as the sidebar does, the star on the Lead only`,
      page_.join() === "circle/orange/star,hexagon/green" && side.join() === page_.join() && letters === 0, { page: page_, sidebar: side, letters });
    const pane = await rectOf(PANE);
    await app.screenshot(path.join(OUT, `${mode}-team-page.png`), pane);
    await app.screenshot(path.join(OUT, `${mode}-window.png`));
  }
  api.close();
} catch (err) {
  row("the check ran to the end", false, String(err?.stack ?? err));
  await app.screenshot(path.join(OUT, "failure.png")).catch(() => {});
} finally {
  await app.stop();
}
