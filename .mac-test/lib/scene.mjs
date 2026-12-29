/**
 * The scene both builds are dragged in, the same one the GitHub version used: a long chat with the
 * Computer panel open beside it and the "wave" wallpaper moving. Plus the two small wire helpers.
 */
import fs from "node:fs";

export const js = JSON.stringify;

const LOREM = "Shipping a new build today. The release notes cover the sync fixes, the faster search and a cleaner settings page; the migration runs on first launch and takes a few seconds on a big library. Thread below with the numbers and a short clip of the new onboarding.".split(" ");
const words = (n, seed) => Array.from({ length: n }, (_, i) => LOREM[(i * 7 + seed) % LOREM.length]).join(" ");
const CODE = Array.from({ length: 14 }, (_, i) => `  const step${i} = await load(items[${i}], { retries: ${i % 3}, timeoutMs: ${1000 + i * 250} });`).join("\n");
const TABLE = ["| Build | Cold start | Warm start | Memory |", "|---|---|---|---|", ...Array.from({ length: 6 }, (_, i) => `| 1.${i}.0 | ${900 - i * 40} ms | ${300 - i * 9} ms | ${410 + i * 12} MB |`)].join("\n");
const block = (i) => `## Part ${i + 1}: the loader\n\n${words(80, i)}. ${words(60, i + 3)}.\n\n\`\`\`ts\nexport async function run${i}(items: Item[]) {\n${CODE}\n}\n\`\`\`\n\n${TABLE}\n\n${words(50, i + 5)}.`;
const steps = (n, end) => [...Array.from({ length: n }, (_, i) => [
  { kind: "text", text: block(i) },
  { kind: "tool", name: "Bash", input: { command: `pnpm vitest run src/loader-${i}.test.ts` }, result: Array.from({ length: 12 }, (_, k) => ` ✓ loader ${i}.${k} (${k * 3} ms)`).join("\n") },
  { kind: "tool", name: "Read", input: { file_path: `/work/app/src/loader-${i}.ts` }, result: CODE },
]).flat(), { kind: "text", text: `Done. ${end}` }];

export const CHAT = { trigger: "LONGCHAT", blocks: 120, end: "Marker longend." };
export const fakeScript = () => js([{ on: CHAT.trigger, emit: steps(CHAT.blocks, CHAT.end) }]);

/** The page's app store, found through React's fiber on `.app`. */
export const STORE = `(() => { const el = document.querySelector('.app'); if (!el) return null; const k = Object.keys(el).find((x) => x.startsWith('__reactFiber$'));
  for (let f = el[k]; f; f = f.return) { const v = f.memoizedProps?.value; if (v && typeof v.getState === 'function') return v; } return null; })()`;
/** The Realm window: the biggest one. */
export const WIN = `require("electron").BrowserWindow.getAllWindows().filter((w) => !w.__mtBackdrop).sort((a, b) => b.getBounds().width * b.getBounds().height - a.getBounds().width * a.getBounds().height)[0]`;
export const SHOWN_TRANSCRIPT = `[...document.querySelectorAll('.transcript')].find((e) => e.getBoundingClientRect().width > 0)`;
export const SIDE_PANEL = `!![...document.querySelectorAll('#side-panel')].find((e) => e.getBoundingClientRect().width > 0)`;

export const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

export async function until(fn, ms, what) {
  const t0 = Date.now();
  for (;;) {
    const v = await fn().catch(() => null);
    if (v) return v;
    if (Date.now() - t0 > ms) throw new Error(`timed out after ${ms} ms waiting for ${what}`);
    await sleep(150);
  }
}

/** A CDP connection with `send` and `eval`. */
export async function cdp(wsUrl) {
  const ws = new WebSocket(wsUrl);
  let id = 0;
  const pending = new Map();
  ws.addEventListener("message", (m) => {
    const msg = JSON.parse(m.data);
    if (msg.id === undefined) return;
    const p = pending.get(msg.id);
    pending.delete(msg.id);
    if (msg.error) p?.reject(new Error(`${p.method}: ${msg.error.message}`)); else p?.resolve(msg.result);
  });
  ws.addEventListener("close", () => { for (const p of pending.values()) p.reject(new Error("connection closed")); pending.clear(); });
  await new Promise((resolve, reject) => { ws.addEventListener("open", resolve); ws.addEventListener("error", reject); });
  const send = (method, params = {}) => new Promise((resolve, reject) => {
    const i = ++id;
    pending.set(i, { resolve, reject, method });
    ws.send(js({ id: i, method, params }));
  });
  return {
    send,
    async eval(expression, extra = {}) {
      const r = await send("Runtime.evaluate", { expression, awaitPromise: true, returnByValue: true, ...extra });
      if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description ?? r.exceptionDetails.text);
      return r.result.value;
    },
    close: () => ws.close(),
  };
}

/** realm-server's socket, with the app's token. */
export function rpc(port, token) {
  const ws = new WebSocket(`ws://127.0.0.1:${port}`, [`realm.${token}`]);
  let id = 0;
  const pending = new Map();
  const ready = new Promise((res, rej) => { ws.addEventListener("open", res); ws.addEventListener("error", rej); });
  ws.addEventListener("message", (m) => { const msg = JSON.parse(m.data); if (msg.id !== undefined) pending.get(msg.id)?.(msg); });
  return {
    ready,
    call: (method, params) => new Promise((res, rej) => {
      const i = String(++id);
      pending.set(i, (msg) => (msg.ok ? res(msg.result) : rej(new Error(`${method}: ${msg.error?.message}`))));
      ws.send(js({ id: i, method, params }));
    }),
    close: () => ws.close(),
  };
}

const waitForSetup = (page, step) => until(() => page.eval(`!!document.querySelector('.onboarding[data-step="${step}"]')`), 30_000, `setup: ${step}`);
async function advanceSetup(page, step) {
  await waitForSetup(page, step);
  await page.eval(`document.querySelector('.onboarding[data-step="${step}"]').requestSubmit()`);
}

/** First launch on an empty home: through onboarding to a space called `name`. */
export async function setupSpace(page, name) {
  await advanceSetup(page, "welcome");
  await advanceSetup(page, "agent");
  await waitForSetup(page, "space");
  await page.eval(`(() => {
    const input = document.querySelector('.onboarding #onboarding-space-name');
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value").set.call(input, ${js(name)});
    input.dispatchEvent(new Event("input", { bubbles: true }));
  })()`);
  await advanceSetup(page, "space");
  await advanceSetup(page, "appearance");
  await advanceSetup(page, "extras");
  await until(() => page.eval(`!!document.querySelector('[data-onboarding-ready] textarea')`), 30_000, "first composer");
}

/** The chat fully drawn, at its end, the side panel open and the wallpaper on. Returns what is on screen. */
export async function showScene(page, mateId, shotFile = null) {
  await until(() => page.eval(`!!${STORE} && !document.querySelector('.onboarding-ready-shell')`), 60_000, "the normal shell");
  await page.eval(`(async () => { await ${STORE}.getState().setBackground("wave"); return true; })()`);
  await page.eval(`(async () => { await ${STORE}.getState().setBackgroundMotion?.(true); return true; })()`).catch(() => {});
  await until(() => page.eval(`Object.values(${STORE}.getState().teammates).flat().length >= 1`), 30_000, "the teammate in the store");
  await page.eval(`(async () => { await ${STORE}.getState().openTeammate(${js(mateId)}); return true; })()`);
  await until(() => page.eval(`(() => { const t = ${SHOWN_TRANSCRIPT}; return !!t && [...(t.querySelector('.transcript-col')?.children ?? [])].slice(-4).some((r) => (r.textContent ?? '').includes(${js(CHAT.end)})); })()`), 120_000, "the long chat drawn");
  // On a relaunch the app can switch views after the chat was drawn, which takes the chat and its side panel
  // away. Put back whichever is missing until both hold still.
  const seen = [];
  let last = "", since = 0, asked = 0;
  try {
    await until(async () => {
      const now = await page.eval(`(() => { const t = ${SHOWN_TRANSCRIPT}; const kids = [...(t?.querySelector('.transcript-col')?.children ?? [])];
        if (!kids.slice(-4).some((r) => (r.textContent ?? '').includes(${js(CHAT.end)}))) return 0;
        t.scrollTop = t.scrollHeight; return kids.length; })()`);
      const panel = await page.eval(SIDE_PANEL);
      if (`${now} ${panel}` !== last) { last = `${now} ${panel}`; since = Date.now(); seen.push([since, now, panel]); }
      if ((now === 0 || !panel) && Date.now() - asked > 2000) {
        asked = Date.now();
        const fix = now === 0 ? `openTeammate(${js(mateId)})` : "toggleSidePanes()";
        await page.eval(`(async () => { await ${STORE}.getState().${fix}; return true; })()`);
      }
      return now > 0 && panel && Date.now() - since >= 1500;
    }, 30_000, "the chat and its side panel to settle");
  } catch (e) {
    const state = await page.eval(`({ inner: [innerWidth, innerHeight], transcripts: [...document.querySelectorAll('.transcript')].map((t) => [t.getBoundingClientRect().width, t.querySelector('.transcript-col')?.children.length ?? null]), text: document.body.innerText.slice(0, 600) })`).catch(String);
    if (shotFile) await page.send("Page.captureScreenshot", { format: "png" }).then((r) => fs.writeFileSync(shotFile, Buffer.from(r.data, "base64"))).catch(() => {});
    throw new Error(`${e.message}; rows and side panel seen ${js(seen.slice(-12))}; on screen ${js(state)}`);
  }
  return {
    reopened: seen.some(([, n]) => n === 0),
    background: await page.eval(`${STORE}.getState().background`),
    motion: await page.eval(`${STORE}.getState().backgroundMotion ?? null`),
    sidePanel: await page.eval(SIDE_PANEL),
    computer: await page.eval(`!![...document.querySelectorAll('.tm-computer, section.tm-section[aria-label="Now"]')].find((e) => e.getBoundingClientRect().width > 0)`),
    wall: await page.eval(`!![...document.querySelectorAll('canvas[data-wall]')].find((e) => e.getBoundingClientRect().width > 0)`),
    rows: await page.eval(`(() => { const t = ${SHOWN_TRANSCRIPT}; return t?.querySelector('.transcript-col')?.children.length ?? 0; })()`),
    inner: await page.eval(`({ w: innerWidth, h: innerHeight })`),
  };
}
