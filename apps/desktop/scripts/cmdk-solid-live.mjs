/**
 * Live check and captures for ⌘K reading over whatever is behind it.
 *
 *   pnpm build && node apps/desktop/scripts/cmdk-solid-live.mjs
 *
 * Boots the built app quietly on a fresh scratch home and walks setup into a space, Atlas. Text is
 * then laid under where the palette opens, in both modes, and ⌘K is opened over it. The palette's
 * painted fill must be opaque: the squircle painter lays `--sq-fill` and nothing under it, so a
 * translucent fill lets the window's text and wallpaper read through the palette's rows.
 *
 * Captures and results.json go to LIVE_OUT_DIR / LIVE_OUT.
 */
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { launchLiveApp, sleep, until } from "./lib/live-app.mjs";
import { setupLiveSpace } from "./lib/onboarding.mjs";

const OUT = process.env.LIVE_OUT_DIR ?? process.env.LIVE_OUT ?? path.join(os.tmpdir(), "realm-cmdk-solid-live");
fs.mkdirSync(OUT, { recursive: true });

const rows = [];
const row = (name, pass, observed) => {
  rows.push({ name, pass, observed });
  if (!pass) process.exitCode = 1;
  console.log(`${pass ? "PASS" : "FAIL"} ${name} ${JSON.stringify(observed)}`);
  fs.writeFileSync(path.join(OUT, "results.json"), JSON.stringify(rows, null, 2));
};

const W = 1440, H = 900;
const app = await launchLiveApp({
  name: "cmdk-solid", inspect: true, timeoutMs: 60_000,
  args: ["--disable-renderer-backgrounding", "--disable-background-timer-throttling", "--disable-backgrounding-occluded-windows"],
});
const { page, main } = app;
const ev = (expr) => page.eval(expr);

const STORE = `(() => { const el = document.querySelector('.app'); const k = Object.keys(el).find((x) => x.startsWith('__reactFiber$'));
  for (let f = el[k]; f; f = f.return) { const v = f.memoizedProps?.value; if (v && typeof v.getState === 'function') return v; } return null; })()`;

/** Big, high-contrast text where the palette opens, standing in for a transcript: through a
 *  translucent palette it is exactly what reads on the rows. */
const UNDERLAY = `(() => { const d = document.createElement("div"); d.id = "cmdk-underlay";
  d.style.cssText = "position:fixed;inset:0;z-index:1;pointer-events:none;padding:18vh 30vw 0;font:600 30px/1.5 system-ui;color:var(--ink);";
  d.textContent = "Text behind the palette. ".repeat(40); document.body.appendChild(d); return true; })()`;

/** The palette's painted fill, resolved to rgba by the engine, and how opaque it is. */
const FILL = `(() => { const p = document.querySelector(".palette"); if (!p) return null;
  const raw = getComputedStyle(p).getPropertyValue("--sq-fill").trim();
  const probe = document.createElement("div"); probe.style.color = raw; document.body.appendChild(probe);
  const rgb = getComputedStyle(probe).color; probe.remove();
  const m = rgb.match(/[\\d.]+/g)?.map(Number) ?? [];
  const alpha = rgb.startsWith("color(") ? (rgb.includes("/") ? Number(rgb.split("/")[1]) : 1) : (m.length === 4 ? m[3] : 1);
  return { raw, rgb, alpha, squircle: document.documentElement.hasAttribute("data-squircle") }; })()`;

try {
  await page.send("Emulation.setFocusEmulationEnabled", { enabled: true });
  await main.eval(`require("electron").BrowserWindow.getAllWindows()[0].setSize(${W}, ${H})`);
  await setupLiveSpace(page, "Atlas");
  await page.send("Emulation.setDeviceMetricsOverride", { width: W, height: H, deviceScaleFactor: 1, mobile: false });
  await until(() => ev(`!!document.querySelector(".onboarding-ready-shell")`), 15_000, "the ready screen");
  await ev(`(() => { ${STORE}.setState({ onboardingSessionId: null }); return true; })()`);
  await until(() => ev(`document.documentElement.hasAttribute("data-squircle")`), 10_000, "the squircle painter");
  await ev(UNDERLAY);

  for (const mode of ["dark", "light"]) {
    await ev(`(() => { document.documentElement.dataset.mode = "${mode}"; return true; })()`);
    await ev(`(() => { ${STORE}.getState().setPaletteOpen(true); return true; })()`);
    await until(() => ev(`!!document.querySelector(".palette .palette-opt")`), 10_000, "the palette's rows");
    await sleep(600);
    const fill = await ev(FILL);
    row(`${mode}: the palette's fill is opaque`, fill !== null && fill.squircle && fill.alpha === 1, fill);
    await app.screenshot(path.join(OUT, `cmdk-${mode}.png`));
    await ev(`(() => { ${STORE}.getState().setPaletteOpen(false); return true; })()`);
    await sleep(300);
  }
} catch (err) {
  row("the check ran to the end", false, String(err?.stack ?? err));
  await app.screenshot(path.join(OUT, "failure.png")).catch(() => {});
} finally {
  await app.stop();
}
