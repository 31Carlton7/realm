/**
 * Live check and captures for Go back from a page landing Home (#1134).
 *
 *   pnpm build && node apps/desktop/scripts/back-home-live.mjs
 *
 * Boots the built app quietly on a fresh scratch home with the scripted agent and walks setup into a
 * space, Atlas. A second space, Notes, is made and switched to, so the window's trail has a stop before
 * it. Then the Library, then Settings, then the window's Go back: it must put the page away and land
 * on Home in Notes, not step back to Atlas.
 *
 * Then the rail's space tiles (#1393), clicked by pointer: on the Library the current space's tile must
 * put the page away, and another space's tile must still bring back the page that space was left on.
 *
 * A capture of the window after each step goes beside results.json in LIVE_OUT_DIR / LIVE_OUT.
 */
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { launchLiveApp, sleep, until } from "./lib/live-app.mjs";
import { setupLiveSpace } from "./lib/onboarding.mjs";

const OUT = process.env.LIVE_OUT_DIR ?? process.env.LIVE_OUT ?? path.join(os.tmpdir(), "realm-back-home-live");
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
  name: "back-home", inspect: true, timeoutMs: 60_000,
  args: ["--disable-renderer-backgrounding", "--disable-background-timer-throttling", "--disable-backgrounding-occluded-windows"],
});
const { page, main } = app;
const ev = (expr) => page.eval(expr);

const STORE = `(() => { const el = document.querySelector('.app'); const k = Object.keys(el).find((x) => x.startsWith('__reactFiber$'));
  for (let f = el[k]; f; f = f.return) { const v = f.memoizedProps?.value; if (v && typeof v.getState === 'function') return v; } return null; })()`;

/** Stills are posted: any address reads as the stub's, and a Mac's owner comes off its name. */
const stub = () => ev(`(() => { const w = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
  for (let n; (n = w.nextNode());) n.nodeValue = n.nodeValue.replace(/[\\w.+-]+@[\\w-]+(?:\\.[\\w-]+)+/g, "ada@example.com").replace(/^[^\\n]*?[\\u2019']s (.*?Mac(?:Book)?(?: Pro| Air)?)/, "MacBook Pro")
    .replace(/\\/Users\\/[^/\\s]+/g, "/Users/ada").replace(/\\/home\\/[^/\\s]+/g, "/Users/ada");
  return true; })()`);

/** The window's material is not in the DOM, so the root is painted a plain ground for the capture. */
async function shot(file) {
  await ev(`(() => { const r = document.documentElement; r.style.background = r.dataset.mode === "light" ? "#e9e9ec" : "#17181b"; return true; })()`);
  await stub();
  await app.screenshot(path.join(OUT, file));
  await ev(`(() => { document.documentElement.style.background = ""; return true; })()`);
  console.log(`SHOT ${file}`);
}

const state = () => ev(`(() => { const s = ${STORE}.getState();
  return { page: s.pageOverlay?.kind ?? null, space: s.spaces.find((x) => x.id === s.activeSpaceId)?.name ?? null,
    home: document.querySelector('.rail-btn[aria-label="Home"]')?.getAttribute("aria-current") === "page" }; })()`);

/** A pointer click where the control is drawn, so anything covering it takes the click instead. */
async function clickRail(label) {
  const at = await ev(`(() => { const r = document.querySelector('.app-rail button[aria-label="${label}"]').getBoundingClientRect();
    return { x: r.x + r.width / 2, y: r.y + r.height / 2 }; })()`);
  for (const type of ["mouseMoved", "mousePressed", "mouseReleased"]) {
    await page.send("Input.dispatchMouseEvent", { type, ...at, button: type === "mouseMoved" ? "none" : "left", clickCount: 1 });
  }
  await sleep(900);
}

try {
  await page.send("Emulation.setFocusEmulationEnabled", { enabled: true });
  await main.eval(`require("electron").BrowserWindow.getAllWindows()[0].setSize(${W}, ${H})`);
  await setupLiveSpace(page, "Atlas");
  await page.send("Emulation.setDeviceMetricsOverride", { width: W, height: H, deviceScaleFactor: 1, mobile: false });
  await until(() => ev(`!!document.querySelector(".onboarding-ready-shell")`), 15_000, "the ready screen");
  // The ready screen draws no window arrows. A first reply puts it away; nothing is sent here, so the
  // state that reply leaves is set directly.
  await ev(`(() => { ${STORE}.setState({ onboardingSessionId: null }); return true; })()`);
  await until(() => ev(`!!document.querySelector(".rail-nav")`), 10_000, "the window arrows");

  await ev(`(async () => { const s = ${STORE}.getState(); await s.createSpace({ name: "Notes", icon: "folder", profileId: s.spaces[0].profileId }); return true; })()`);
  await until(async () => (await state()).space === "Notes", 10_000, "the Notes space");
  await sleep(700);
  await shot("1-home-in-notes.png");

  await ev(`(() => { ${STORE}.getState().openDestinationPage("library-page"); return true; })()`);
  await sleep(700);
  await ev(`(() => { ${STORE}.getState().openSettingsPage("general"); return true; })()`);
  await sleep(700);
  row("Library, then Settings, is up", (await state()).page === "settings-page", await state());
  await shot("2-settings-after-library.png");

  const clicked = await ev(`(() => { const b = document.querySelector('.rail-nav button[aria-label="Go back"]');
    if (!b || b.disabled) return false; b.click(); return true; })()`);
  await sleep(900);
  const after = await state();
  row("Go back lands on Home in Notes", clicked && after.page === null && after.space === "Notes" && after.home, { clicked, ...after });
  await shot("3-after-go-back.png");

  await clickRail("Library");
  await shot("4-library.png");
  const up = await state();
  row("the Library is up over Notes", up.page === "library-page" && up.space === "Notes", up);
  await clickRail("Notes");
  const left = await state();
  await shot("5-after-current-space-tile.png");
  row("the current space's tile leaves the Library", left.page === null && left.space === "Notes" && left.home, left);

  await clickRail("Connections");
  await clickRail("Atlas");
  await clickRail("Notes");
  const restored = await state();
  row("another space's tile still brings back its page", restored.page === "connections-page" && restored.space === "Notes", restored);
} catch (err) {
  row("the check ran to the end", false, String(err?.stack ?? err));
  await app.screenshot(path.join(OUT, "failure.png")).catch(() => {});
} finally {
  await app.stop();
}
