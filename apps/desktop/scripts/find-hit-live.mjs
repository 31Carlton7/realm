/**
 * Live check for a hit picked from the find bar's All sessions list (run with:
 * node apps/desktop/scripts/find-hit-live.mjs [outDir]; `pnpm build` first). The BUILT app on a
 * scratch home, quiet, with the scripted agent.
 *
 * Two long sessions each said their phrase once, in their first answer, with hundreds of tool calls
 * after it: the answer is several pages back, past what opening the session reads. Picked from
 * another session's bar, the session opens drawn back to that answer, with the bar's current match
 * on it and in view. Once in each theme, a session each.
 */
import fs from "node:fs";
import path from "node:path";
import { daemonToken, tokenProtocols } from "./lib/daemon-token.mjs";
import { launchLiveApp, sleep, until } from "./lib/live-app.mjs";
import { openFakeSession, setupLiveSpace } from "./lib/onboarding.mjs";

const js = (v) => JSON.stringify(v);
const outDir = path.resolve(process.argv[2] ?? path.join(process.env.TMPDIR ?? "/tmp", "realm-find-hit"));
const TURNS = 8;
const CALLS = 60;
const PHRASES = { dark: "orchid ledger", light: "copper lantern" };

function rpc(port, token) {
  const ws = new WebSocket(`ws://127.0.0.1:${port}`, tokenProtocols(token));
  let id = 0;
  const pending = new Map();
  const ready = new Promise((res) => ws.addEventListener("open", res));
  ws.addEventListener("message", (m) => {
    const msg = JSON.parse(m.data);
    if (msg.id !== undefined) pending.get(msg.id)?.(msg);
  });
  return {
    ready,
    call: (method, params) => new Promise((res, rej) => {
      const i = String(++id);
      pending.set(i, (msg) => (msg.ok ? res(msg.result) : rej(new Error(`${method}: ${msg.error?.message}`))));
      ws.send(JSON.stringify({ id: i, method, params }));
    }),
    close: () => ws.close(),
  };
}

/** A capture laid over the theme's page colour: the panes are translucent. */
async function shot(app, file) {
  const { data } = await app.page.send("Page.captureScreenshot", { format: "png" });
  const flat = await app.page.eval(`(async () => {
    const img = new Image(); img.src = "data:image/png;base64,${data}"; await img.decode();
    const c = document.createElement("canvas"); c.width = img.width; c.height = img.height;
    const g = c.getContext("2d");
    g.fillStyle = getComputedStyle(document.documentElement).getPropertyValue("--page").trim(); g.fillRect(0, 0, c.width, c.height);
    g.drawImage(img, 0, 0);
    return c.toDataURL("image/png").slice(22);
  })()`);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, Buffer.from(flat, "base64"));
}

const check = (name, cond, detail) => {
  if (!cond) process.exitCode = 1;
  console.log(`${cond ? "PASS" : "FAIL"} ${name}${detail !== undefined ? ` ${js(detail)}` : ""}`);
};

const scratchScript = fs.mkdtempSync(path.join(process.env.TMPDIR ?? "/tmp", "realm-find-hit-"));
const scriptFile = path.join(scratchScript, "fake-script.json");
const busyTurn = (n) => ({
  on: `step ${n}:`,
  emit: [
    ...Array.from({ length: CALLS }, (_, k) => ({ kind: "tool", name: "Bash", input: { command: `wc -l part-${n}-${k}.csv` }, result: `${100 + k} part-${n}-${k}.csv` })),
    { kind: "text", text: `Step ${n} done: every part counted.` },
  ],
});
fs.writeFileSync(scriptFile, js([
  // The prompt does not say the phrase, so the answer is the one place each session does.
  ...Object.entries(PHRASES).map(([theme, phrase]) => ({ on: `first ${theme}:`, emit: [{ kind: "text", text: `The ${phrase} is in the archive folder, under last year's exports.` }] })),
  ...Array.from({ length: TURNS }, (_, i) => busyTurn(i + 1)),
]));
const app = await launchLiveApp({ name: "find-hit", env: { REALM_FAKE_SCRIPT: scriptFile, REALM_NO_LAYA_AUTO_INSTALL: "1" },
  args: ["--disable-renderer-backgrounding", "--disable-background-timer-throttling", "--disable-backgrounding-occluded-windows"] });
await app.page.send("Emulation.setFocusEmulationEnabled", { enabled: true });
let api = null;
try {
  const ev = (expr) => app.page.eval(expr);
  const press = async (key) => {
    const code = `Key${key.toUpperCase()}`;
    await app.page.send("Input.dispatchKeyEvent", { type: "rawKeyDown", key, code, modifiers: 4, windowsVirtualKeyCode: key.toUpperCase().charCodeAt(0) });
    await app.page.send("Input.dispatchKeyEvent", { type: "keyUp", key, code, modifiers: 4, windowsVirtualKeyCode: key.toUpperCase().charCodeAt(0) });
  };

  await setupLiveSpace(app.page, "Billing");
  api = rpc(app.ports.server, await daemonToken(app.home));
  await api.ready;
  const call = (m, p) => api.call(m, p);
  const here = await openFakeSession(app.page, call, "Reading");
  await call("sessions.send", { id: here.id, text: "hello" });
  const store = `(() => { const el = document.querySelector('.app'); const k = Object.keys(el).find((x) => x.startsWith('__reactFiber$'));
    for (let f = el[k]; f; f = f.return) { const v = f.memoizedProps?.value; if (v && typeof v.getState === 'function') return v; } return null; })()`;
  const openReading = async () => {
    await ev(`(async () => { const s = ${store}; const it = s.getState().items.find((x) => x.kind === 'session' && x.refId === ${js(here.id)}); await s.getState().openItem(it.id); return true; })()`);
    await until(() => ev(`document.querySelector('.session-pane[data-focused] .transcript-col')?.textContent.includes('hello') || null`), 10_000, "the short session");
  };

  /** Send and wait for the turn's last word in the log. */
  const turn = async (id, text, last) => {
    const before = (await call("sessions.events", { id, beforeSeq: Number.MAX_SAFE_INTEGER, limit: 1 })).at(-1)?.seq ?? 0;
    await call("sessions.send", { id, text });
    await until(async () => {
      const evs = await call("sessions.events", { id, afterSeq: before, limit: 5000 });
      return evs.some((e) => e.event.type === "assistant_text" && e.event.payload.text.includes(last)) || null;
    }, 60_000, `"${last}"`);
  };
  const long = {};
  for (const [theme, phrase] of Object.entries(PHRASES)) {
    const { session } = await call("sessions.create", { spaceId: here.spaceId, agentKind: "fake", title: `Find the ${phrase.split(" ")[0]}` });
    await turn(session.id, `first ${theme}: where did we put it?`, phrase);
    for (let n = 1; n <= TURNS; n++) await turn(session.id, `step ${n}: count the parts`, `Step ${n} done`);
    long[theme] = session;
  }
  const total = (await call("sessions.events", { id: long.dark.id, afterSeq: 0, limit: 10000 })).length;
  console.log(`each long session holds ${total} events`);

  for (const [theme, phrase] of Object.entries(PHRASES)) {
    await call("settings.set", { key: "ui.theme", value: theme });
    await until(() => ev(`document.documentElement.dataset.mode === ${js(theme)}`), 10_000, `${theme} mode`);
    await sleep(800);
    // From the short session's prompter: ⌘F, the phrase, All sessions.
    await openReading();
    await ev(`(() => { document.querySelector('.session-pane[data-focused] .composer textarea, .session-pane[data-focused] .composer [contenteditable]')?.focus(); return true; })()`);
    await press("f");
    await until(() => ev(`!!document.activeElement?.closest('.session-pane[data-focused] .find-bar')`), 5_000, "the find field");
    await ev(`(() => { document.querySelector('.session-pane[data-focused] .find-bar input').select(); return true; })()`);
    await app.page.send("Input.insertText", { text: phrase });
    await ev(`(() => { [...document.querySelectorAll('.session-pane[data-focused] .find-scope label')].find((l) => l.textContent === 'All sessions').click(); return true; })()`);
    await until(() => ev(`document.querySelectorAll('.session-pane[data-focused] .find-hit').length === 1`), 10_000, "the hit");
    await shot(app, path.join(outDir, `find-hit-list-${theme}.png`));
    await ev(`(() => { document.querySelector('.session-pane[data-focused] .find-hit').click(); return true; })()`);

    const landed = await until(async () => {
      const s = await ev(`(() => {
        const pane = document.querySelector('.session-pane[data-focused]');
        const t = pane?.querySelector('.transcript');
        const cur = CSS.highlights.get('realm-find-current');
        const range = cur && [...cur][0];
        const r = range?.getBoundingClientRect(), v = t?.getBoundingClientRect();
        return { query: pane?.querySelector('.find-bar input')?.value ?? null,
          count: pane?.querySelector('.find-count')?.textContent ?? null,
          current: range ? range.toString() : null,
          inAnswer: !!range?.startContainer.parentElement?.closest('.msg-assistant-row'),
          inView: !!(r && v && r.top >= v.top && r.bottom <= v.bottom),
          earlier: !!pane?.querySelector('.transcript-earlier') };
      })()`);
      return s.current && s.inView ? s : null;
    }, 30_000, "the bar on the picked hit").catch(() => null);
    check(`${theme}: the picked session opens on its answer, the bar's match on the phrase and in view`,
      landed?.current?.toLowerCase() === phrase && landed.inAnswer && /^1 of 1\+?$/.test(landed.count ?? ""), landed);
    await sleep(400);
    await shot(app, path.join(outDir, `find-hit-landed-${theme}.png`));
  }
  console.log(`captures in ${outDir}`);
} finally {
  api?.close();
  await app.stop();
  fs.rmSync(scratchScript, { recursive: true, force: true });
}
