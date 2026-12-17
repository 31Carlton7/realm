/**
 * Live check and captures for archiving the session a pane shows (#1133).
 *
 *   pnpm build && node apps/desktop/scripts/archive-pane-live.mjs
 *
 * Boots the built app quietly on a fresh scratch home with the scripted agent, walks setup to its
 * ready screen and puts that screen away. Then:
 *
 *   1. A second session is split in to the right, so two sessions sit side by side.
 *   2. The right one is archived from its sidebar row: the split keeps both panes, the left one
 *      untouched and the right one holding a new session, with no empty pane anywhere.
 *   3. The left one is archived the same way, with the same result on its side.
 *
 * A capture of the window after each step goes beside results.json in LIVE_OUT_DIR / LIVE_OUT.
 */
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { launchLiveApp, sleep, until } from "./lib/live-app.mjs";
import { setupLiveSpace } from "./lib/onboarding.mjs";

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

const STORE = `(() => { const el = document.querySelector('.app'); const k = Object.keys(el).find((x) => x.startsWith('__reactFiber$'));
  for (let f = el[k]; f; f = f.return) { const v = f.memoizedProps?.value; if (v && typeof v.getState === 'function') return v; } return null; })()`;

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

/** The main panes left to right: their leaf, what they hold, and whether any shows the empty placeholder. */
const panes = () => ev(`(() => [...document.querySelectorAll('.view-main .panel')].filter((p) => p.checkVisibility() && p.getBoundingClientRect().width > 0)
  .map((p) => ({ leaf: p.dataset.leafId, item: p.dataset.item ?? null, empty: !!p.querySelector('.pane-placeholder'),
    kind: ${STORE}.getState().items.find((i) => i.id === p.dataset.item)?.kind ?? null })))()`);
const created = () => ev(`Object.keys(${STORE}.getState().sessions).length`);

/** Archive from the sidebar row, the way the report did it. */
async function archive(itemId, title) {
  await ev(`(async () => { await ${STORE}.getState().updateItem({ id: ${JSON.stringify(itemId)}, title: ${JSON.stringify(title)} }); return true; })()`);
  const button = `[...document.querySelectorAll('button.item-shelf')].find((b) => b.getAttribute('aria-label') === ${JSON.stringify(`Archive ${title}`)})`;
  await until(() => ev(`!!${button}`), 10_000, `the Archive button on ${title}'s row`);
  await ev(`(() => { ${button}.click(); return true; })()`);
  await until(() => ev(`${STORE}.getState().items.find((i) => i.id === ${JSON.stringify(itemId)})?.archived === true`), 10_000, `${title} archived`);
  await sleep(1200);
}

try {
  await page.send("Emulation.setFocusEmulationEnabled", { enabled: true });
  await main.eval(`require("electron").BrowserWindow.getAllWindows()[0].setSize(${W}, ${H})`);
  await setupLiveSpace(page, "Atlas");
  await page.send("Emulation.setDeviceMetricsOverride", { width: W, height: H, deviceScaleFactor: 1, mobile: false });
  await until(() => ev(`!!document.querySelector(".onboarding-ready-shell")`), 15_000, "the ready screen");
  await ev(`(() => { ${STORE}.setState({ onboardingSessionId: null }); return true; })()`);
  await ev(`window.realm?.motion?.set?.("off") ?? true`);

  await ev(`(async () => { await ${STORE}.getState().splitNewSession("row"); return true; })()`);
  await until(async () => (await panes()).filter((p) => p.kind === "session").length === 2, 15_000, "two sessions side by side");
  await sleep(800);
  const split = await panes();
  row("two sessions side by side", split.length === 2 && split.every((p) => p.kind === "session"), split);
  await shot("1-split.png");

  const [left, right] = split;
  const before = await created();
  await archive(right.item, "Right session");
  const afterRight = await panes();
  row("archiving the right pane's session keeps both panes", afterRight.length === 2 && afterRight.map((p) => p.leaf).join() === [left.leaf, right.leaf].join(), afterRight);
  row("…the left pane is untouched", afterRight[0]?.item === left.item, afterRight[0]);
  row("…and the right pane holds a new session, not an empty state", afterRight[1]?.kind === "session" && afterRight[1].item !== right.item && !afterRight.some((p) => p.empty),
    { pane: afterRight[1], sessions: { before, after: await created() } });
  await shot("2-after-archiving-right.png");

  const now = afterRight.length === 2 ? afterRight : await panes();
  await archive(now[0].item, "Left session");
  const afterLeft = await panes();
  row("archiving the left pane's session does the same on its side", afterLeft.length === 2 && afterLeft[0]?.kind === "session" && afterLeft[0].item !== now[0].item
    && afterLeft[1]?.item === now[1]?.item && !afterLeft.some((p) => p.empty), afterLeft);
  await shot("3-after-archiving-left.png");
} catch (err) {
  row("the check ran to the end", false, String(err?.stack ?? err));
  await app.screenshot(path.join(OUT, "failure.png")).catch(() => {});
} finally {
  await app.stop();
}
