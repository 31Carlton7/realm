/**
 * Live check: the model picker's sign-in panel sits inside the picker's card, with the same gap under
 * it as beside it, in light and dark.
 *
 *   pnpm build && node apps/desktop/scripts/picker-signin-live.mjs
 *
 * Boots the built app quietly on a scratch home with the scripted agent standing in for Codex, so
 * nothing is billed and no CLI login runs. It opens the picker, starts Add account with the renderer's
 * `addAccount` answered by a stub sign-in, and walks it through the states the panel shows as a real
 * one arrives: starting (what Add account answers with), then the browser step and the code step as
 * changes to it. Those cards are at their cap, so a second pass makes the window tall and keeps the whole
 * list back, which leaves the card to grow; each row holds the panel's box against the card's. Then
 * Cancel puts the account row back, and the box must keep the height it grew to, its top where it was,
 * the list taking the room. Last, a search down to a few rows and picks of a model with a smaller card,
 * one with a taller card and the first again: the box must not come back down. Rows go to results.json
 * and a crop of the card beside it, in LIVE_OUT_DIR / LIVE_OUT.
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
const STEPS = ["starting", "browser", "code"];
const RUNS = [
  { name: "capped", height: H },
  { name: "grown", height: TALL, grows: true },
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
  return { card: box(card), panel: box(panel), held: card.hasAttribute("data-held"), height: card.style.height, minHeight: card.style.minHeight, maxHeight: card.style.maxHeight,
    scrollHeight: card.scrollHeight, list: box(card.querySelector(".mp-list-wrap")).height, floor: card.style.getPropertyValue("--mp-floor") };
})()`);

/** The card alone: where its top is, how tall it is and how much of it the list has. */
const cardNow = () => ev(`(() => { const card = document.querySelector(".model-picker"); if (!card) return null;
  const r = card.getBoundingClientRect();
  return { top: r.top, bottom: r.bottom, height: r.height, list: card.querySelector(".mp-list-wrap").getBoundingClientRect().height,
    minHeight: card.style.minHeight, maxHeight: card.style.maxHeight, held: card.hasAttribute("data-held") }; })()`);
const cardShot = async (file) => {
  const r = await ev(`(() => { const r = document.querySelector(".model-picker").getBoundingClientRect(); return { x: r.x, y: r.y, width: r.width, height: r.height }; })()`);
  await shot(file, { x: r.x - 24, y: r.y - 24, width: r.width + 48, height: r.height + 48 });
};
/** Within a pixel, top and height both: the box held still. */
const still = (a, b) => Math.abs(a.top - b.top) <= 1 && Math.abs(a.height - b.height) <= 1;

/** Typed into the search the way React hears it. */
const setQuery = (q) => ev(`(() => { const i = document.querySelector(".model-picker .mp-search input");
  Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value").set.call(i, ${JSON.stringify(q)});
  i.dispatchEvent(new Event("input", { bubbles: true })); return true; })()`);
const options = () => ev(`[...document.querySelectorAll('.model-picker [role="option"]')].map((o) => o.getAttribute("aria-label"))`);
const pickRow = async (label) => {
  const ok = await ev(`(() => { const o = [...document.querySelectorAll('.model-picker [role="option"]')].find((e) => e.getAttribute("aria-label") === ${JSON.stringify(label)});
    if (!o) return false; o.click(); return true; })()`);
  if (!ok) throw new Error(`no row ${label}`);
  await sleep(600);
};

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
    for (const { name, height, grows } of RUNS) {
      try {
        await emulate(height);
        await sleep(500);
        await ev(`window.liveSignIn.state = "starting", (${CHIP}).click(), true`);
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
        for (const [i, step] of STEPS.entries()) {
          if (i > 0) await ev(`window.liveStep(${JSON.stringify(step)}), true`);
          await judge(`${mode} ${name} ${step}`, `${mode}-${name}-${step}.png`, step === "code" ? over : 0);
        }
        if (grows) {
          // Cancel puts the account row back where the panel was: the box keeps the height the panel
          // grew it to, so its top, the search and every row stay put, and the list takes the room.
          const before = await cardNow();
          await ev(`[...document.querySelectorAll(".model-picker .account-signin button")].find((b) => b.textContent.trim() === "Cancel").click(), true`);
          await until(() => ev(`!document.querySelector(".model-picker .account-signin")`), 5_000, "the panel gone");
          await sleep(600);
          const after = await cardNow();
          row(`${mode} ${name} cancel: the box keeps its height and top`, still(before, after) && after.list > before.list + 1, { before, after },
            `top ${Math.round(after.top - before.top)} px, height ${Math.round(after.height - before.height)} px, list +${Math.round(after.list - before.list)} px`);
          await cardShot(`${mode}-${name}-cancel.png`);
        }
      } catch (err) {
        row(`${mode} ${name}: ran`, false, String(err?.stack ?? err));
        await shot(`failure-${mode}-${name}.png`).catch(() => {});
      }
      await key("Escape", "Escape", 27);
      await until(() => ev(`!document.querySelector(".model-picker")`), 5_000, "the picker closed");
    }

    /* A taller card, then a smaller one, in a box searched down to a few rows: the box keeps the
       height the taller card grew it to. Which models have which card is read off the picker. */
    try {
      await emulate(H);
      await sleep(500);
      const open = async () => {
        await ev(`(${CHIP}).click(), true`);
        await until(() => ev(`!!document.querySelector(".model-picker")`), 5_000, "the model picker");
        await sleep(500);
      };
      const close = async () => {
        await key("Escape", "Escape", 27);
        await until(() => ev(`!document.querySelector(".model-picker")`), 5_000, "the picker closed");
      };
      await open();
      const card = {};
      for (const label of (await options()).slice(0, 10)) {
        await pickRow(label);
        card[label] = await ev(`(() => { const c = document.querySelector(".model-picker"); return c.offsetHeight - c.querySelector(".mp-list-wrap").offsetHeight; })()`);
      }
      await close();
      const sorted = Object.entries(card).sort((a, b) => a[1] - b[1]);
      const [short, tall] = [sorted[0], sorted.at(-1)];
      // A search that keeps both and little else, from what the two names share.
      const terms = [];
      const [a, b] = [short[0].toLowerCase(), tall[0].toLowerCase()];
      for (let n = 4; n >= 1; n--) for (let i = 0; i + n <= a.length; i++) { const t = a.slice(i, i + n); if (t.trim() === t && b.includes(t) && !terms.includes(t)) terms.push(t); }
      let term = null;
      await open();
      for (const t of terms) {
        await setQuery(t);
        await sleep(200);
        const found = await options();
        if (found.includes(short[0]) && found.includes(tall[0]) && found.length <= 4) { term = t; break; }
      }
      if (!tall || tall[1] - short[1] < 8 || term === null) {
        console.log(`SKIP ${mode} swap: no two models a short search keeps whose cards differ ${JSON.stringify({ card, terms })}`);
      } else {
        await pickRow(short[0]);
        const first = await cardNow();
        await pickRow(tall[0]);
        const grown = await cardNow();
        await cardShot(`${mode}-swap-tall.png`);
        await pickRow(short[0]);
        const back = await cardNow();
        await cardShot(`${mode}-swap-short.png`);
        row(`${mode} swap: a smaller card after a taller one leaves the box where it grew to`, grown.height > first.height + 1 && still(grown, back) && back.list > grown.list + 1,
          { term, short, tall, first, grown, back }, `grew ${Math.round(grown.height - first.height)} px, then top ${Math.round(back.top - grown.top)} px, height ${Math.round(back.height - grown.height)} px`);
      }
      await close();
    } catch (err) {
      row(`${mode} swap: ran`, false, String(err?.stack ?? err));
      await shot(`failure-${mode}-swap.png`).catch(() => {});
      await key("Escape", "Escape", 27).catch(() => {});
    }
  }
  api.close();
} catch (err) {
  row("the check ran to the end", false, String(err?.stack ?? err));
  await shot("failure.png").catch(() => {});
} finally {
  await app.stop();
}
