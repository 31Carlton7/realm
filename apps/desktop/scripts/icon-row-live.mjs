/**
 * Live check for the "Icon and colour" row on a space's settings page and on its profile's page: the
 * label, every colour dot and the icon button share one middle.
 *
 *   pnpm build && node apps/desktop/scripts/icon-row-live.mjs
 *
 * Boots the built app quietly on a scratch home with the scripted agent and names the space Atlas.
 * Then, in Rosé Pine dark and One light, it opens the space's General page and the profile's General
 * page, reads the centre y of the row's label, of each dot and of the icon button, and shoots a crop of
 * the row. Each centre must be within 1 px of the label's. Rows and captures go in LIVE_OUT_DIR / LIVE_OUT.
 */
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { launchLiveApp, sleep, until } from "./lib/live-app.mjs";
import { daemonToken, tokenProtocols } from "./lib/daemon-token.mjs";
import { setupLiveSpace } from "./lib/onboarding.mjs";

const OUT = process.env.LIVE_OUT_DIR ?? process.env.LIVE_OUT ?? path.join(os.tmpdir(), "realm-icon-row-live");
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
  name: "icon-row", inspect: true, timeoutMs: 60_000,
  args: ["--disable-renderer-backgrounding", "--disable-background-timer-throttling", "--disable-backgrounding-occluded-windows"],
});
const { page, main } = app;
const ev = (expr) => page.eval(expr);
const STORE = `(() => { const el = document.querySelector('.app'); const k = Object.keys(el).find((x) => x.startsWith('__reactFiber$'));
  for (let f = el[k]; f; f = f.return) { const v = f.memoizedProps?.value; if (v && typeof v.getState === 'function') return v; } return null; })()`;
const ROW = (pane) => `[...document.querySelectorAll(${JSON.stringify(`${pane} .sf-set`)})].find((r) => r.querySelector(".lbl")?.textContent.trim() === "Icon and colour" && r.getBoundingClientRect().width > 0)`;

/** The window's material is not in the DOM, so the root is painted a plain ground for the capture. */
async function shot(file, clip) {
  await ev(`(() => { const r = document.documentElement; r.style.background = r.dataset.mode === "light" ? "#e9e9ec" : "#17181b"; return true; })()`);
  await app.screenshot(path.join(OUT, file), clip);
  await ev(`(() => { document.documentElement.style.background = ""; return true; })()`);
  console.log(`SHOT ${file}`);
}

const PAGES = [
  { name: "space", pane: ".space-page-pane", open: `s.openSpacePage(s.activeSpaceId, "general")` },
  { name: "profile", pane: ".profile-page-pane", open: `s.openProfilePage("general")` },
];
const LOOKS = [{ name: "rosepine-dark", mode: "dark", theme: "rosepine" }, { name: "one-light", mode: "light", theme: "one" }];

try {
  await page.send("Emulation.setFocusEmulationEnabled", { enabled: true });
  await main.eval(`require("electron").BrowserWindow.getAllWindows()[0].setSize(${W}, ${H})`);
  await setupLiveSpace(page, "Atlas");
  await page.send("Page.reload");
  await sleep(1000);
  await until(() => ev(`!!document.querySelector("textarea") && !document.querySelector(".onboarding")`), 30_000, "the window after a reload");
  await page.send("Emulation.setDeviceMetricsOverride", { width: W, height: H, deviceScaleFactor: 2, mobile: false });

  const api = rpc(app.ports.server, await daemonToken(app.home));
  await api.ready;

  for (const look of LOOKS) {
    await api.call("settings.set", { key: `ui.themeName.${look.mode}`, value: look.theme });
    await api.call("settings.set", { key: "ui.theme", value: look.mode });
    await until(() => ev(`document.documentElement.dataset.mode === ${JSON.stringify(look.mode)}`), 10_000, `${look.name}`);

    for (const p of PAGES) {
      await ev(`(() => { const s = ${STORE}.getState(); ${p.open}; return true; })()`);
      await until(() => ev(`!!${ROW(p.pane)}`), 20_000, `the ${p.name} page's Icon and colour row`);
      await sleep(1000);
      await ev(`(() => { document.activeElement?.blur?.(); return true; })()`);

      const m = await ev(`(() => { const r = ${ROW(p.pane)}; const mid = (e) => { const b = e.getBoundingClientRect(); return Math.round((b.y + b.height / 2) * 10) / 10; };
        const box = (e) => { const b = e.getBoundingClientRect(); return { y: Math.round(b.y * 10) / 10, h: Math.round(b.height * 10) / 10 }; };
        const lbl = r.querySelector(".lbl"), btn = r.querySelector(".icon-picker-trigger"), dots = [...r.querySelectorAll(".sf-sw")];
        const cs = getComputedStyle(btn);
        return { label: mid(lbl), dots: dots.map(mid), button: mid(btn), row: box(r), labelBox: box(lbl), buttonBox: box(btn),
          buttonAlignSelf: cs.alignSelf, buttonDisplay: cs.display }; })()`);
      const off = [...m.dots, m.button].map((y) => Math.abs(y - m.label));
      row(`${look.name} ${p.name}: the label, ${m.dots.length} dots and the icon button share one middle (within 1 px)`,
        m.dots.length > 0 && off.every((d) => d <= 1), { ...m, maxOff: Math.max(...off) });

      const r = await ev(`(() => { const b = ${ROW(p.pane)}.getBoundingClientRect(); return { x: b.x - 8, y: b.y - 8, width: b.width + 16, height: b.height + 16 }; })()`);
      await shot(`${look.name}-${p.name}-row.png`, r);
    }
  }
  api.close();
} catch (err) {
  row("the check ran to the end", false, String(err?.stack ?? err));
  await app.screenshot(path.join(OUT, "failure.png")).catch(() => {});
} finally {
  await app.stop();
}
