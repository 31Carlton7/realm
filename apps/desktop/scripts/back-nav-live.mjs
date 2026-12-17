/**
 * Live check and captures for Back and Forward across pages (#1134).
 *
 *   pnpm build && node apps/desktop/scripts/back-nav-live.mjs
 *
 * Boots the built app quietly on a fresh scratch home with the scripted agent, walks setup to its
 * ready screen and puts that screen away. Then, with the window's own Go back and Go forward and the Settings column's Back:
 *
 *   1. Library, then Settings, then Go back lands on the Library.
 *   2. Go back again lands on the session view, with no page up.
 *   3. Go forward lands on the Library again.
 *   4. Settings from there, then the column's Back, lands on the Library.
 *
 * A capture of the window after each step goes beside results.json in LIVE_OUT_DIR / LIVE_OUT.
 */
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { launchLiveApp, sleep, until } from "./lib/live-app.mjs";
import { setupLiveSpace } from "./lib/onboarding.mjs";

const OUT = process.env.LIVE_OUT_DIR ?? process.env.LIVE_OUT ?? path.join(os.tmpdir(), "realm-back-nav-live");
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
  name: "back-nav", inspect: true, timeoutMs: 60_000,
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

const pageKind = () => ev(`${STORE}.getState().pageOverlay?.kind ?? null`);
const trail = () => ev(`(() => { const t = ${STORE}.getState().windowTrail; return { index: t.index, stops: t.stops.map((s) => [s.itemId ? "item" : "-", s.page?.kind ?? "-"].join(" ")) }; })()`);
const click = async (sel, name) => {
  const ok = await ev(`(() => { const b = [...document.querySelectorAll(${JSON.stringify(sel)})].find((e) => e.getAttribute("aria-label") === ${JSON.stringify(name)} || e.textContent.trim() === ${JSON.stringify(name)});
    if (!b || b.disabled) return false; b.click(); return true; })()`);
  await sleep(700);
  return ok;
};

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

  await ev(`(() => { ${STORE}.getState().openDestinationPage("library-page"); return true; })()`);
  await sleep(700);
  await ev(`(() => { ${STORE}.getState().openSettingsPage("general"); return true; })()`);
  await sleep(700);
  row("Library, then Settings, is up", (await pageKind()) === "settings-page", { page: await pageKind(), trail: await trail() });
  await shot("1-settings-after-library.png");

  const back1 = await click(".rail-nav button", "Go back");
  row("Go back from Settings lands on the Library", (await pageKind()) === "library-page", { clicked: back1, page: await pageKind(), trail: await trail() });
  await shot("2-go-back-lands-on-library.png");

  const back2 = await click(".rail-nav button", "Go back");
  row("Go back again lands on the session view", back2 && (await pageKind()) === null, { clicked: back2, page: await pageKind(), trail: await trail() });
  await shot("3-go-back-again-lands-on-session.png");

  const fwd = await click(".rail-nav button", "Go forward");
  row("Go forward lands on the Library", (await pageKind()) === "library-page", { clicked: fwd, page: await pageKind(), trail: await trail() });

  await ev(`(() => { ${STORE}.getState().openSettingsPage("general"); return true; })()`);
  await sleep(700);
  const colBack = await click(".sb-page-back", "Back");
  row("Settings' column Back lands on the Library", (await pageKind()) === "library-page", { clicked: colBack, page: await pageKind() });
  await shot("4-column-back-lands-on-library.png");
} catch (err) {
  row("the check ran to the end", false, String(err?.stack ?? err));
  await app.screenshot(path.join(OUT, "failure.png")).catch(() => {});
} finally {
  await app.stop();
}
