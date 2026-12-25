/**
 * Live check and captures for archiving the session a pane shows (#1133).
 *
 *   pnpm build && node apps/desktop/scripts/archive-pane-live.mjs
 *
 * Boots the built app quietly on a fresh scratch home with the scripted agent and walks setup to its
 * ready screen. Then, in dark and again in light:
 *
 *   1. One session fills the window. It is archived from its sidebar row: the pane stays, empty, and
 *      no session is made.
 *   2. A second session is split in to the right of a session. The right one is archived the same
 *      way: both panes stay, the left one untouched and the right one empty, and no session is made.
 *
 * A capture of the window before and after each archive goes beside results.json in LIVE_OUT_DIR /
 * LIVE_OUT.
 */
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { launchLiveApp, sleep, until } from "./lib/live-app.mjs";
import { setupLiveSpace } from "./lib/onboarding.mjs";
import { MOD_KEY } from "./lib/mod-key.mjs";

const OUT = process.env.LIVE_OUT_DIR ?? process.env.LIVE_OUT ?? path.join(os.tmpdir(), "realm-archive-pane-live");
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
  name: "archive-pane", inspect: true, timeoutMs: 60_000,
  args: ["--disable-renderer-backgrounding", "--disable-background-timer-throttling", "--disable-backgrounding-occluded-windows"],
});
const { page, main } = app;
const ev = (expr) => page.eval(expr);
const js = JSON.stringify;

const STORE = `(() => { const el = document.querySelector('.app'); const k = Object.keys(el).find((x) => x.startsWith('__reactFiber$'));
  for (let f = el[k]; f; f = f.return) { const v = f.memoizedProps?.value; if (v && typeof v.getState === 'function') return v; } return null; })()`;
const act = (call) => ev(`(async () => { await ${STORE}.getState().${call}; return true; })()`);

/** Stills are posted: the greeting's name and the Mac's owner come off, and any address reads as the stub's. */
const stub = () => ev(`(() => { const w = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
  for (let n; (n = w.nextNode());) n.nodeValue = n.nodeValue.replace(/[\\w.+-]+@[\\w-]+(?:\\.[\\w-]+)+/g, "ada@example.com").replace(/^[^\\n]*?[\\u2019']s (.*?Mac(?:Book)?(?: Pro| Air)?)/, "MacBook Pro")
    .replace(/^(Good (?:morning|afternoon|evening)),\\s*[^.!]+([.!])$/, "$1, Ada$2")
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

async function setTheme(mode) {
  await ev(`(() => { if (!document.querySelector(".palette input")) window.dispatchEvent(new KeyboardEvent("keydown", { key: "k", ${MOD_KEY}: true, bubbles: true })); return true; })()`);
  await until(() => ev(`!!document.querySelector(".palette input")`), 5000, "the palette");
  const label = `Theme: ${mode[0].toUpperCase()}${mode.slice(1)}`;
  await ev(`(() => { const input = document.querySelector(".palette input");
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value").set.call(input, ${js(label)});
    input.dispatchEvent(new Event("input", { bubbles: true })); return true; })()`);
  await until(() => ev(`(() => { const hit = [...document.querySelectorAll(".palette-list [role=option]")].find((o) => o.querySelector(".palette-label")?.textContent.trim() === ${js(label)});
    if (!hit) return null; hit.click(); return true; })()`), 4000, label);
  await until(() => ev(`document.documentElement.getAttribute("data-mode") === ${js(mode)}`), 4000, `mode ${mode}`);
  await sleep(400);
}

/** The main panes left to right: their leaf, what they hold, and whether it shows the empty state. */
const panes = () => ev(`(() => [...document.querySelectorAll('.view-main .panel')].filter((p) => p.checkVisibility() && p.getBoundingClientRect().width > 0)
  .map((p) => ({ leaf: p.dataset.leafId, item: p.dataset.item ?? null, empty: !!p.querySelector('.pane-placeholder'),
    kind: ${STORE}.getState().items.find((i) => i.id === p.dataset.item)?.kind ?? null })))()`);
/** Sessions ever made, and the session rows still live (not archived). */
const counts = () => ev(`(() => { const s = ${STORE}.getState();
  return { made: Object.keys(s.sessions).length, live: s.items.filter((i) => i.kind === "session" && !i.archived).length }; })()`);

let named = 0;
/** Archive from the sidebar row, the way the report did it. */
async function archive(itemId) {
  const title = `Session ${++named}`;
  await act(`updateItem({ id: ${js(itemId)}, title: ${js(title)} })`);
  const button = `[...document.querySelectorAll('button.item-shelf')].find((b) => b.getAttribute('aria-label') === ${js(`Archive ${title}`)})`;
  await until(() => ev(`!!${button}`), 10_000, `the Archive button on ${title}'s row`);
  await ev(`(() => { ${button}.click(); return true; })()`);
  await until(() => ev(`${STORE}.getState().items.find((i) => i.id === ${js(itemId)})?.archived === true`), 10_000, `${title} archived`);
  await sleep(1200);
}

/** One pane holding a session, whatever the last step left. */
async function lone() {
  let ps = await panes();
  for (const p of ps.slice(1)) await act(p.item ? `closeFromLayout(${js(p.item)})` : `closeEmptyPane(${js(p.leaf)})`);
  ps = await panes();
  if (!ps[0].item) await act(`newSessionInstant(${js(ps[0].leaf)})`);
  await until(async () => { const now = await panes(); return now.length === 1 && now[0].kind === "session"; }, 15_000, "one session alone");
  await sleep(800);
}

async function run(mode) {
  await setTheme(mode);

  await lone();
  const alone = await panes();
  await shot(`${mode}-1-session.png`);
  const before = await counts();
  await archive(alone[0].item);
  const after = await panes();
  const c = await counts();
  row(`${mode}: archiving a lone session leaves its pane, empty`, after.length === 1 && after[0].leaf === alone[0].leaf && after[0].item === null && after[0].empty, after);
  row(`${mode}: …and makes no session`, c.made === before.made && c.live === before.live - 1, { before, after: c });
  await shot(`${mode}-2-archived.png`);

  await lone();
  await act(`splitNewSession("row")`);
  await until(async () => (await panes()).filter((p) => p.kind === "session").length === 2, 15_000, "two sessions side by side");
  await sleep(800);
  const split = await panes();
  await shot(`${mode}-3-split.png`);
  const [left, right] = split;
  const beforeSplit = await counts();
  await archive(right.item);
  const afterSplit = await panes();
  const cs = await counts();
  row(`${mode}: archiving the right pane's session keeps both panes`, afterSplit.map((p) => p.leaf).join() === [left.leaf, right.leaf].join(), afterSplit);
  row(`${mode}: …the left pane is untouched`, afterSplit[0]?.item === left.item, afterSplit[0]);
  row(`${mode}: …the right pane is empty and no session is made`, afterSplit[1]?.item === null && afterSplit[1].empty && cs.made === beforeSplit.made && cs.live === beforeSplit.live - 1,
    { pane: afterSplit[1], before: beforeSplit, after: cs });
  await shot(`${mode}-4-split-archived.png`);
}

try {
  await page.send("Emulation.setFocusEmulationEnabled", { enabled: true });
  await main.eval(`require("electron").BrowserWindow.getAllWindows()[0].setSize(${W}, ${H})`);
  await setupLiveSpace(page, "Atlas");
  await page.send("Emulation.setDeviceMetricsOverride", { width: W, height: H, deviceScaleFactor: 1, mobile: false });
  await until(() => ev(`!!document.querySelector(".onboarding-ready-shell")`), 15_000, "the ready screen");
  await ev(`(() => { ${STORE}.setState({ onboardingSessionId: null }); return true; })()`);
  await ev(`window.realm?.motion?.set?.("off") ?? true`);
  for (const mode of ["dark", "light"]) {
    try { await run(mode); } catch (err) {
      row(`${mode}: the check ran to the end`, false, String(err?.stack ?? err));
      await app.screenshot(path.join(OUT, `${mode}-failure.png`)).catch(() => {});
    }
  }
} finally {
  await app.stop();
}
