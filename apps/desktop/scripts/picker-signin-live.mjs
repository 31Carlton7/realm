/**
 * Live check: the model picker's sign-in panel sits inside the picker's card, with the same gap under
 * it as beside it, in light and dark.
 *
 *   pnpm build && node apps/desktop/scripts/picker-signin-live.mjs
 *
 * Boots the built app quietly on a scratch home with the scripted agent standing in for Codex, so
 * nothing is billed and no CLI login runs. It opens the picker, starts Add account with the renderer's
 * `addAccount` answered by a stub sign-in, and walks it through the states the panel shows: starting,
 * the browser step, then the code step. A second pass opens straight onto the code step. Those cards are
 * at their cap, so a third pass makes the window tall and keeps the whole list back, which leaves the
 * card to grow. Each row holds the panel's box against the card's. Rows go to results.json and a crop of the card beside it, in
 * LIVE_OUT_DIR / LIVE_OUT.
 */
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { daemonToken, tokenProtocols } from "./lib/daemon-token.mjs";
import { launchLiveApp, sleep, until } from "./lib/live-app.mjs";
import { setupLiveSpace } from "./lib/onboarding.mjs";

const OUT = process.env.LIVE_OUT_DIR ?? process.env.LIVE_OUT ?? path.join(os.tmpdir(), "realm-picker-signin-live");
fs.mkdirSync(OUT, { recursive: true });

const W = 1440, H = 900, TALL = 1400;
const TITLE = "Search migration";
const RUNS = [
  { name: "starting", steps: ["starting", "browser", "code"], height: H },
  { name: "code-first", steps: ["code"], height: H },
  { name: "code-grown", steps: ["code"], height: TALL, grows: true },
];

const rows = [];
const row = (name, pass, observed, detail = "") => {
  rows.push({ name, pass, observed });
  if (!pass) process.exitCode = 1;
  console.log(`${pass ? "PASS" : "FAIL"} ${name}${detail && `: ${detail}`} ${JSON.stringify(observed)}`);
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

const app = await launchLiveApp({
  name: "picker-signin", inspect: true, timeoutMs: 60_000,
  env: { REALM_FAKE_STANDS_IN: "claude,codex", REALM_HTML_MENUS: "1" },
  args: ["--disable-renderer-backgrounding", "--disable-background-timer-throttling", "--disable-backgrounding-occluded-windows"],
});
const { page, main } = app;
const ev = (expr) => page.eval(expr);

const STORE = `(() => { const el = document.querySelector('.panehost') ?? document.querySelector('#root > *'); const k = Object.keys(el).find((x) => x.startsWith('__reactFiber$'));
  for (let f = el[k]; f; f = f.return) { const v = f.memoizedProps?.value; if (v && typeof v.getState === 'function' && 'activeProfileId' in v.getState()) return v; } return null; })()`;

/** Stills are posted: any address reads as the stub's. */
const stub = () => ev(`(() => { const w = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
  for (let n; (n = w.nextNode());) n.nodeValue = n.nodeValue.replace(/[\\w.+-]+@[\\w-]+(?:\\.[\\w-]+)+/g, "ada@example.com");
  return true; })()`);
async function shot(file, clip) {
  await stub();
  await app.screenshot(path.join(OUT, file), clip);
  console.log(`SHOT ${file}`);
}

/** The card, the panel in it, and what the picker was holding its height to. */
const measure = () => ev(`(() => {
  const card = document.querySelector(".model-picker"), panel = card?.querySelector(".account-signin");
  if (!panel) return null;
  const box = (e) => { const r = e.getBoundingClientRect(); return { x: r.x, y: r.y, width: r.width, height: r.height, right: r.right, bottom: r.bottom }; };
  return { card: box(card), panel: box(panel), held: card.hasAttribute("data-held"), height: card.style.height, maxHeight: card.style.maxHeight,
    scrollHeight: card.scrollHeight, list: box(card.querySelector(".mp-list-wrap")).height, floor: card.style.getPropertyValue("--mp-floor") };
})()`);

/** `over` is a height the card must have grown past. */
async function judge(label, file, over = 0) {
  await sleep(600);
  const m = await measure();
  if (!m) return row(`${label}: the panel is on screen`, false, m);
  const { card, panel } = m;
  const px = (n) => Math.round(n * 10) / 10;
  const gaps = { left: px(panel.x - card.x), right: px(card.right - panel.right), bottom: px(card.bottom - panel.bottom) };
  const inside = panel.y >= card.y && gaps.left >= 0 && gaps.right >= 0 && gaps.bottom >= 0;
  const even = Math.abs(gaps.bottom - gaps.left) <= 1 && Math.abs(gaps.bottom - gaps.right) <= 1;
  row(label, inside && even && card.height > over, { gaps, ...(over && { over }), ...m },
    `panel ${inside ? "inside" : "past"} the card, bottom gap ${gaps.bottom} px, side gap ${gaps.left} px`);
  const x = card.x - 24, y = card.y - 24;
  await shot(file, { x, y, width: card.width + 48, height: Math.max(card.bottom, panel.bottom) + 24 - y });
}

const key = async (k, code, vk) => {
  await page.send("Input.dispatchKeyEvent", { type: "rawKeyDown", key: k, code, windowsVirtualKeyCode: vk, nativeVirtualKeyCode: vk });
  await page.send("Input.dispatchKeyEvent", { type: "keyUp", key: k, code, windowsVirtualKeyCode: vk, nativeVirtualKeyCode: vk });
};

const theme = async (api, mode) => {
  await api.call("settings.set", { key: "ui.theme", value: mode });
  await until(() => ev(`document.documentElement.dataset.mode === ${JSON.stringify(mode)}`), 10_000, `${mode} mode`);
  await sleep(600);
};

const emulate = async (height = H) => {
  await main.eval(`require("electron").BrowserWindow.getAllWindows()[0].setSize(${W}, ${height})`);
  await page.send("Emulation.setFocusEmulationEnabled", { enabled: true });
  await page.send("Emulation.setDeviceMetricsOverride", { width: W, height, deviceScaleFactor: 2, mobile: false });
  // CI's runners have Reduce Transparency on; these are of a Mac with it off.
  await page.send("Emulation.setEmulatedMedia", { features: [{ name: "prefers-reduced-transparency", value: "no-preference" }] });
};

try {
  await emulate();
  const api = rpc(app.ports.server, await daemonToken(app.home));
  await api.ready;

  await setupLiveSpace(page, "Sandbox");
  await page.send("Page.reload");
  await sleep(1000);
  await until(() => ev(`!!document.querySelector("textarea") && !document.querySelector(".onboarding")`), 30_000, "the window after a reload");
  await emulate();

  const [space] = await api.call("spaces.list", {});
  await until(async () => (await api.call("agents.probe", { force: false })).find((p) => p.kind === "codex" && p.models?.length), 30_000, "the stand-in's probe");
  const { session } = await api.call("sessions.create", { spaceId: space.id, agentKind: "codex", model: "gpt-6-luna", title: TITLE, permissionMode: "default" });
  await api.call("sessions.setOptions", { id: session.id, effort: "high" });

  const PANEL = `[...document.querySelectorAll('.panehost .panel')].find((p) => p.querySelector(':scope > .panel-bar .panel-title')?.textContent === ${JSON.stringify(TITLE)})`;
  const CHIP = `[...(${PANEL}?.querySelectorAll('.composer button[aria-label="Model"]') ?? [])].find((e) => e.checkVisibility() && e.getBoundingClientRect().width > 0)`;
  await until(() => ev(`(() => { const r = [...document.querySelectorAll('.item-list .item-row')].find((b) => b.textContent.includes(${JSON.stringify(TITLE)})); if (!r) return false; r.click(); return true; })()`), 20_000, "the session row");
  await until(() => ev(`!!(${CHIP})`), 20_000, "the session's prompter");
  await sleep(800);

  /* Add account, answered here in the real one's order: the sign-in reaches the store, then the account's
     id comes back. Nothing is started. */
  await ev(`(() => { const store = ${STORE};
    window.liveSignIn = { id: 0, state: null };
    window.liveStep = (state) => store.getState().applyAgentSignIn({ id: "live-signin-" + window.liveSignIn.id, kind: "codex", accountId: "live-account",
      state, url: state === "starting" ? null : "https://example.com/oauth", detail: null });
    store.setState({ addAccount: async () => { window.liveSignIn.id++; window.liveStep(window.liveSignIn.state); return "live-account"; } });
    return true; })()`);

  for (const mode of ["light", "dark"]) {
    await theme(api, mode);
    for (const { name, steps, height, grows } of RUNS) {
      try {
        await emulate(height);
        await sleep(500);
        await ev(`window.liveSignIn.state = ${JSON.stringify(steps[0])}, (${CHIP}).click(), true`);
        await until(() => ev(`!!document.querySelector(".model-picker")`), 5_000, "the model picker");
        await sleep(500);
        await ev(`(document.querySelector(".model-picker .mp-account-head")).click(), true`);
        await until(() => ev(`!!document.querySelector(".model-picker .mp-account-add")`), 5_000, "the account list");
        let over = 0;
        if (grows) {
          over = await ev(`(() => { const card = document.querySelector(".model-picker");
            card.style.setProperty("--mp-floor", card.querySelector(".mp-list-wrap").offsetHeight + "px"); return card.offsetHeight; })()`);
        }
        await ev(`(document.querySelector(".model-picker .mp-account-add")).click(), true`);
        await until(() => ev(`!!document.querySelector(".model-picker .account-signin")`), 5_000, "the sign-in panel");
        await judge(`${mode} ${name}`, `${mode}-${name}.png`, over);
        for (const step of steps.slice(1)) {
          await ev(`window.liveStep(${JSON.stringify(step)}), true`);
          await judge(`${mode} ${step}`, `${mode}-${step}.png`);
        }
      } catch (err) {
        row(`${mode} ${name}: ran`, false, String(err?.stack ?? err));
        await shot(`failure-${mode}-${name}.png`).catch(() => {});
      }
      await key("Escape", "Escape", 27);
      await until(() => ev(`!document.querySelector(".model-picker")`), 5_000, "the picker closed");
    }
  }
  api.close();
} catch (err) {
  row("the check ran to the end", false, String(err?.stack ?? err));
  await shot("failure.png").catch(() => {});
} finally {
  await app.stop();
}
