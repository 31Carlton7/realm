/**
 * Live check and captures for what stacks over the prompter: the queued messages and the sub-agents
 * the session waits on, folded to one line that opens into two tabs.
 *
 *   pnpm build && node apps/desktop/scripts/prompter-stack-live.mjs
 *
 * The built app, hidden, on a scratch home with the scripted agent. One session is opened, then its
 * queue and its wait are written into the store in each mix (queued only, sub-agents only, both, many),
 * with one sub-agent needing the person. Each mix is shot folded and open on each tab, in One light and
 * Rosé Pine, wide and at a 420px pane, with a queued row under the pointer. The rows are measured: no
 * fill in any state, a hairline between them, and "Needs you" in the theme's yellow, whose contrast on
 * the stack's fill is logged. LIVE_FILM=1 records fold, open, the tab switch and an agent newly asking.
 * LIVE_TAG=before runs the same states on a build without the stack. LIVE_PARTS names the pane widths,
 * comma separated: "wide" or a width in px (default wide,420), and "peek<px>" for a second session peeked
 * beside the first at that width, whose transcript draws its wait (`DelegationWaitTray`), open and as a pill.
 * Each width also measures the line and the open head against the stack's edges and the card under it,
 * presses them with the real pointer and the keyboard, and shoots both under the pointer (`box-*` rows and
 * shots). LIVE_FILM=header records the head being clicked open and shut with a drawn pointer instead.
 * Each width also presses the folded line's chevron twice with the pointer still, which must send nothing
 * and fold the box, then moves the pointer and presses the same row button, which must work. Return on a
 * row's button must work too, straight after a click opened the box.
 * On CI, where only LIVE_PARTS reaches the check, three more parts stand for these: "box" runs the box
 * alone, "filmheader" films the head, and "before" tags the run before.
 * "tabs" runs the tab switch alone, in One light and Atomize dark, over a chat long enough to scroll: 4
 * sub-agents and 3 queued (as in the owner's recording), then 1 and 6. Every animation frame through a
 * switch each way and a run of quick clicks, the tray's top, the tab strip, a transcript row and the
 * transcript's scroll offset must not move, and the two lists' opacities (each times its most opaque
 * row) must never sum to a blank tray. It also measures opening and folding, and the sub-agents all
 * finishing while the shorter queue is shown, and keeps the frames of each switch with their times
 * (frames-tabs-<theme>/) to be joined into a film where ffmpeg is.
 */
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { launchLiveApp, sleep, until } from "./lib/live-app.mjs";
import { daemonToken, tokenProtocols } from "./lib/daemon-token.mjs";
import { setupLiveSpace } from "./lib/onboarding.mjs";

const OUT = process.env.LIVE_OUT_DIR ?? path.join(os.tmpdir(), "realm-prompter-stack-live");
const PARTS = (process.env.LIVE_PARTS ?? "wide,420").split(",").map((p) => p.trim()).filter(Boolean);
const FLAGS = new Set(PARTS.filter((p) => ["box", "filmheader", "before", "tabs"].includes(p)));
const TAG = process.env.LIVE_TAG ?? (FLAGS.has("before") ? "before" : "after");
const BEFORE = TAG === "before";
const FILM = process.env.LIVE_FILM === "1";
const FILM_HEAD = process.env.LIVE_FILM === "header" || FLAGS.has("filmheader");
const BOX_ONLY = FLAGS.has("box");
const WIDTHS = PARTS.filter((p) => !FLAGS.has(p));
fs.mkdirSync(OUT, { recursive: true });

const rows = [];
const row = (name, pass, observed) => {
  rows.push({ name, pass, observed });
  if (!pass && !BEFORE) process.exitCode = 1;
  console.log(`${pass ? "PASS" : "FAIL"} ${name} ${JSON.stringify(observed)}`);
  fs.writeFileSync(path.join(OUT, `${TAG}-results.json`), JSON.stringify(rows, null, 2));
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

const fakeHome = fs.mkdtempSync(path.join(os.tmpdir(), "realm-prompter-stack-home-"));
const W = 1440, H = 900;
const app = await launchLiveApp({
  name: "prompter-stack", inspect: true, timeoutMs: 60_000,
  args: ["--disable-renderer-backgrounding", "--disable-background-timer-throttling", "--disable-backgrounding-occluded-windows"],
  env: { HOME: fakeHome, REALM_FAKE_STANDS_IN: "claude,codex", REALM_HTML_MENUS: "1" },
});
console.log("PORTS", JSON.stringify(app.ports));
const { page, main } = app;
const ev = (expr) => page.eval(expr);
const js = (v) => JSON.stringify(v);

const STORE = `(() => { const el = document.querySelector('.app'); const k = Object.keys(el).find((x) => x.startsWith('__reactFiber$'));
  for (let f = el[k]; f; f = f.return) { const v = f.memoizedProps?.value; if (v && typeof v.getState === 'function') return v; } return null; })()`;

const stub = () => ev(`(() => { const w = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
  for (let n; (n = w.nextNode());) n.nodeValue = n.nodeValue.replace(/[\\w.+-]+@[\\w-]+(?:\\.[\\w-]+)+/g, "ada@example.com").replace(/^[^\\n]*?[\\u2019']s (.*?Mac(?:Book)?(?: Pro| Air)?)/, "MacBook Pro")
    .replace(/\\/Users\\/[^/\\s]+/g, "/Users/ada").replace(/\\/home\\/[^/\\s]+/g, "/Users/ada");
  const g = document.querySelector(".hero-greeting em"); if (g) g.textContent = "Ada";
  return true; })()`);
const paintGround = () => ev(`(() => { const r = document.documentElement; r.style.background = r.dataset.mode === "light" ? "#e9e9ec" : "#17181b"; return true; })()`);

async function emulate() {
  await page.send("Emulation.setFocusEmulationEnabled", { enabled: true });
  await page.send("Emulation.setDeviceMetricsOverride", { width: W, height: H, deviceScaleFactor: 1, mobile: false });
  await page.send("Emulation.setEmulatedMedia", { features: [{ name: "prefers-reduced-transparency", value: "no-preference" }] });
  await ev(`(() => { const r = document.documentElement; r.removeAttribute("data-window-inactive");
    new MutationObserver(() => r.removeAttribute("data-window-inactive")).observe(r, { attributes: true, attributeFilter: ["data-window-inactive"] }); return true; })()`);
}

const THEMES = { light: ["light", "one"], rosepine: ["dark", "rosepine"], atomize: ["dark", "atomize-color-theme"] };
/** The owner's dark theme, his own import rather than one Realm ships. */
const ATOMIZE = { id: "atomize-color-theme", label: "Atomize", mode: "dark", seed: { bg: "#282c34", ink: "#abb2bf", accent: "#6494ed", green: "#43d08a", orange: "#e0c285", red: "#ff6347",
  syntax: { comment: "#5c6370", keyword: "#c678dd", string: "#98c379", number: "#d19a66", title: "#61afef", type: "#e5c07b", attr: "#e06c75" } }, source: { file: "Atomize-color-theme.json", derived: [] } };
let api;
async function theme(which) {
  const [mode, name] = THEMES[which];
  await api.call("settings.set", { key: `ui.themeName.${mode}`, value: name });
  await api.call("settings.set", { key: "ui.theme", value: mode });
  await until(() => ev(`document.documentElement.dataset.mode === ${js(mode)} && document.documentElement.dataset.theme === ${js(name)}`), 10_000, which);
  await sleep(800);
}

/* The prompter and what stacks over it, cropped to the dock with room above for an open sheet. */
async function crop(name) {
  await paintGround(); await stub();
  const b = await ev(`(() => { const d = [...document.querySelectorAll(".composer-dock")].find((e) => e.getBoundingClientRect().width > 0); const r = d?.getBoundingClientRect();
    if (!r) return null; const top = Math.max(0, r.top - 24); return { x: Math.max(0, r.left - 12), y: top, width: Math.min(${W}, r.width + 24), height: r.bottom + 12 - top }; })()`);
  const file = path.join(OUT, `${TAG}-${name}.png`);
  if (b) await app.screenshot(file, b);
  await ev(`(() => { document.documentElement.style.background = ""; return true; })()`);
  console.log(`SHOT ${path.basename(file)}`);
}

/* ── Seeding: the queue and the wait, written into the store the way the server's events leave them ── */
let lead;
const NAMES = ["Lint the theme tokens", "Port the folded line", "Check the light contrast", "Write the release note", "Shoot the narrow pane",
  "Audit the hover states", "Trim the motion tokens", "Measure the sheet height"];
const STEPS = [
  { text: "pnpm vitest run styles.test.ts", icon: "terminal", description: "Run the style guards" },
  { text: "apps/desktop/src/renderer/src/styles/prompter.css", icon: "artifact", fileAction: "Editing" },
  { text: "Reading the contrast floor before changing the yellow.", icon: "bot" },
];
const QUEUED = ["Once the tests pass, open the PR against main and wait for CI.", "Then shoot the folded line in One light and Rosé Pine.",
  "Check the narrow pane at 420px, nothing may clip mid-glyph.", "Write the Not covered section last.", "Ping me when the shots are up.",
  "Then fold the tray and check the chat holds still."];

const THEIRS = [["@cto", "The build is green on main. The icon change can go in whenever you are ready."], ["@design", "The second colour is in the file, violet on graphite."],
  ["@ops", "Nightly backup finished, nothing to do."], ["@cto", "Two reviews are waiting on you, neither is urgent."],
  ["@research", "The notes on the three competitors are in the folder."], ["@design", "I moved the empty state up by one step."]];

/** `restored`: how many of the queued were there before a restart. `others`: how many messages from other agents wait behind the person's. `agents`: a state per row ("waiting", "running", "done", "failed"). */
async function seed({ queued = 0, restored = 0, others = 0, agents = [] }, id = lead) {
  await ev(`(() => { const st = ${STORE}; const s = st.getState(); const lead = ${js(id)}; const now = Date.now();
    const row = s.sessions[lead];
    const agents = ${js(agents)};
    const ids = agents.map((_, i) => "01JSTACKCH1LD000000000000" + "ABCDEFGHJK"[i]);
    const queue = Array.from({ length: ${queued} }, (_, i) => ({ id: "q" + i, text: ${js(QUEUED)}[i], attachments: [], ts: now - (5 - i) * 1000, held: false, ...(i < ${restored} ? { restored: true } : {}) }))
      .concat(${js(THEIRS)}.slice(0, ${others}).map(([title, words], i) => ({ id: "o" + i, text: "From " + title + ": " + words, attachments: [], ts: now, held: false,
        from: { sessionId: "01JSTACKHOME00000000000000", title, teammateId: "01JSTACKTEAM00000000000000" } })));
    const outcome = { waiting: null, running: null, done: "done", failed: "failed" };
    const members = agents.map((state, i) => ({ sessionId: ids[i], title: "atlas - " + ${js(NAMES)}[i], outcome: outcome[state],
      summary: state === "done" ? "Done. The guard passes and the shots are in the folder." : state === "failed" ? "The build ran out of memory." : null }));
    const children = agents.map((state, i) => ({ session: { ...row, id: ids[i], title: members[i].title, parentSessionId: lead }, goal: ${js(NAMES)}[i],
      startedAt: now - (9 - i) * 61_000, settledAt: outcome[state] ? now - 20_000 : null, outcome: outcome[state], report: members[i].summary, activity: null }));
    const status = { ...s.sessionStatus }; const activity = { ...s.sessionActivity };
    agents.forEach((state, i) => { status[ids[i]] = state === "waiting" ? "waiting_permission" : state === "running" ? "running" : "idle";
      activity[ids[i]] = state === "waiting" ? { text: "Allow Bash: git push origin realm/stack", icon: "lock", ts: now } : { ...${js(STEPS)}[i % 3], ts: now }; });
    const groups = agents.length ? [{ id: "01JSTACKGR0UP000000000000A", status: "waiting", startedAt: now - 9 * 61_000, completedAt: null, elapsedMs: 0, members }] : [];
    st.setState({ sessionQueues: { ...s.sessionQueues, [lead]: queue }, delegationGroups: { ...s.delegationGroups, [lead]: groups },
      subagents: { ...s.subagents, [lead]: children }, sessionStatus: status, sessionActivity: activity,
      delegatedRuns: { ...s.delegatedRuns, [lead]: ids.map((id, i) => ({ sessionId: id, startedAt: children[i].startedAt, detached: false, owned: true })) } });
    return true; })()`);
  await sleep(700);
}

const stackState = () => ev(`(() => { const s = [...document.querySelectorAll(".prompter-stack")].find((e) => e.getBoundingClientRect().width > 0); if (!s) return null;
  const line = s.querySelector(".prompter-stack-line");
  return { open: s.hasAttribute("data-open"), tab: s.dataset.tab, line: line?.textContent ?? null, tabs: [...s.querySelectorAll('[role="tab"]')].map((t) => t.textContent),
    selected: s.querySelector('[role="tab"][aria-selected="true"]')?.textContent ?? null, height: Math.round(s.getBoundingClientRect().height) }; })()`);
async function unfold() {
  await ev(`(() => { [...document.querySelectorAll(".prompter-stack-line")].find((e) => e.getBoundingClientRect().width > 0)?.click(); return true; })()`);
  await sleep(700);
}
/* Before this fix a Fold button in the head shut the sheet; since, the line does, open as folded. */
async function fold() {
  await ev(`(() => { const s = [...document.querySelectorAll(".prompter-stack")].find((e) => e.getBoundingClientRect().width > 0);
    if (s?.hasAttribute("data-open")) (s.querySelector(".prompter-stack-fold") ?? s.querySelector(".prompter-stack-line"))?.click(); return true; })()`);
  await sleep(500);
}
async function pickTab(name) {
  await ev(`(() => { [...document.querySelectorAll('.prompter-stack [role="tab"]')].find((t) => t.textContent.startsWith(${js(name)}))?.click(); return true; })()`);
  await sleep(500);
}

/* Every row's own fill, the line between rows, and the needs-you ink against the stack's fill. */
const measureRows = () => ev(`(() => { const s = [...document.querySelectorAll(".prompter-stack")].find((e) => e.getBoundingClientRect().width > 0); if (!s) return null;
  const rows = [...s.querySelectorAll(".stack-agent:not([hidden]), .composer-queue-item")].filter((r) => r.getBoundingClientRect().height > 0);
  const fills = rows.map((r) => { const body = r.querySelector(".queue-item-body") ?? r; return [getComputedStyle(r).backgroundColor, getComputedStyle(body).backgroundColor]; })
    .flat().filter((c) => c !== "rgba(0, 0, 0, 0)" && c !== "transparent");
  const lines = rows.map((r) => getComputedStyle(r).borderTopWidth + " " + getComputedStyle(r).borderTopStyle);
  const you = s.querySelector('.stack-agent[data-state="waiting"] .stack-agent-step em, .prompter-stack-you');
  return { rows: rows.length, fills, lines, you: you ? { text: you.textContent, color: getComputedStyle(you).color } : null,
    fill: getComputedStyle(s).backgroundColor, ground: getComputedStyle(document.documentElement).getPropertyValue("--prompter-ground").trim(),
    yellow: getComputedStyle(document.documentElement).getPropertyValue("--yellow").trim() }; })()`);

/* WCAG contrast of two CSS colours, both resolved by the page itself through a canvas. */
const contrastOf = (fg, bg) => ev(`(() => { const c = document.createElement("canvas"); c.width = c.height = 1; const x = c.getContext("2d", { willReadFrequently: true });
  const px = (col) => { x.clearRect(0, 0, 1, 1); x.fillStyle = "#000"; x.fillStyle = col; x.fillRect(0, 0, 1, 1); return [...x.getImageData(0, 0, 1, 1).data]; };
  const lin = (v) => { v /= 255; return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; };
  const L = ([r, g, b]) => 0.2126 * lin(r) + 0.7152 * lin(g) + 0.0722 * lin(b);
  const a = L(px(${js(fg)})), b = L(px(${js(bg)})); return Math.round(((Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05)) * 100) / 100; })()`);

async function narrow(px) {
  await ev(`(() => { document.getElementById("narrow")?.remove(); return true; })()`);
  if (px) await ev(`(() => { const s = document.createElement("style"); s.id = "narrow"; s.textContent = ".session-pane{width:${px}px !important;max-width:${px}px !important}"; document.head.append(s); return true; })()`);
  await sleep(600);
}

/* Every piece of text in the stack's line or head is one line inside the stack's box, and the fold control is
   inside it too. `where` is the line or the open head. */
const oneLine = (where) => ev(`(() => { const s = [...document.querySelectorAll(".prompter-stack")].find((e) => e.getBoundingClientRect().width > 0); const box = s?.querySelector(${js(where)});
  if (!box || box.getBoundingClientRect().height === 0) return null; const r = box.getBoundingClientRect(); const out = [];
  const w = document.createTreeWalker(box, NodeFilter.SHOW_TEXT);
  for (let n; (n = w.nextNode());) { if (!n.nodeValue.trim()) continue; const range = document.createRange(); range.selectNodeContents(n);
    const tops = new Set([...range.getClientRects()].filter((c) => c.width > 0).map((c) => Math.round(c.top))); if (tops.size > 1) out.push(n.nodeValue.trim()); }
  const fold = [...s.querySelectorAll(".prompter-stack-fold, .prompter-stack-end")].find((e) => e.getBoundingClientRect().width > 0); const f = fold?.getBoundingClientRect();
  return { text: box.textContent, height: Math.round(r.height), wrapped: out, over: box.scrollWidth > box.clientWidth + 1, overPx: box.scrollWidth - box.clientWidth,
    foldInside: !!f && f.width > 0 && f.right <= r.right + 1 && f.left >= r.left - 1 }; })()`);

const MIXES = {
  queued: { queued: 3 },
  agents: { agents: ["running", "waiting", "done", "running"] },
  both: { queued: 3, agents: ["running", "waiting", "done", "running"] },
  team: { queued: 2, others: 6 },
  teamonly: { others: 3 },
  restored: { queued: 2, restored: 1, others: 2 },
  teamboth: { queued: 2, others: 6, agents: ["running", "waiting", "done"] },
  many: { queued: 5, agents: ["running", "done", "waiting", "running", "failed", "running", "done", "running"] },
};

async function shootMix(t, width, mix) {
  await seed(MIXES[mix]);
  const tag = `${THEMES[t][0]}-${THEMES[t][1]}-${width}-${mix}`;
  if (!BEFORE) {
    // A waiting agent the stack has not seen since it mounted is a new request, and opens it on the sub-agents.
    const s = await stackState();
    if (s?.open) {
      row(`${tag}: a new request opened the stack on the sub-agents`, MIXES[mix].agents?.includes("waiting") && s.tab === "agents", s);
      await fold();
    } else row(`${tag}: folded by default`, !!s, s);
  }
  await crop(`${tag}-folded`);
  if (width !== "wide") {
    const l = await oneLine(".prompter-stack-line");
    row(`${tag} folded: "${l?.text}" is one line, inside its box, chevron inside`, l && l.wrapped.length === 0 && !l.over && l.foldInside, l);
  }
  if (BEFORE) {
    // The 3.0 trays have their own folds; what is drawn without a click is the before.
    return;
  }
  await unfold();
  const opened = await stackState();
  const tabs = MIXES[mix].agents && (MIXES[mix].queued || MIXES[mix].others) ? ["Sub-agents", "Queued"] : [null];
  for (const name of tabs) {
    if (name) await pickTab(name);
    const m = await measureRows();
    const label = name ? name.toLowerCase().replace("-", "") : mix;
    row(`${tag} open on ${label}: no row has a fill (${m?.rows} rows)`, m && m.fills.length === 0, m);
    row(`${tag} open on ${label}: a hairline between rows, none above the first`, m && m.rows > 0 && m.lines[0].startsWith("0px") && m.lines.slice(1).every((l) => l.startsWith("1px solid") || l.startsWith("0.5px solid")), m?.lines);
    if (m?.you) {
      const onFill = await contrastOf(m.you.color, m.fill);
      const onGround = await contrastOf(m.you.color, m.ground);
      row(`${tag} open on ${label}: "${m.you.text}" in --yellow (${m.yellow}); ${onFill}:1 on the stack's fill, ${onGround}:1 on --prompter-ground`, onFill >= (THEMES[t][0] === "light" ? 4.5 : 3) || onGround >= 4.5, { you: m.you, fill: m.fill, onFill, onGround });
    }
    if (width !== "wide") {
      const h = await oneLine(".prompter-stack-head");
      row(`${tag} open on ${label}: head "${h?.text}" is one line, inside its box, fold inside`, h && h.wrapped.length === 0 && !h.over && h.foldInside, h);
    }
    await crop(`${tag}-open-${label}`);
  }
  if (mix === "team" || mix === "teamboth") {
    const list = () => ev(`(() => { const s = [...document.querySelectorAll(".prompter-stack")].find((e) => e.getBoundingClientRect().width > 0); const f = s.querySelector(".queue-others");
      f?.scrollIntoView({ block: "nearest" }); return { fold: f?.textContent ?? null, open: f?.getAttribute("aria-expanded"), over: !!f && f.scrollWidth > f.clientWidth + 1,
        senders: [...s.querySelectorAll(".queue-from")].map((e) => e.textContent), places: [...s.querySelectorAll(".queue-place")].map((e) => e.textContent) }; })()`);
    const shut = await list();
    row(`${tag}: other agents' messages are one row, the person's keep their places`, shut.fold?.startsWith("6 from teammates") && shut.open === "false" && !shut.over && shut.senders.length === 0 && shut.places.join() === "Next,2nd", shut);
    await crop(`${tag}-team-folded`);
    await ev(`(() => { [...document.querySelectorAll(".queue-others")].find((e) => e.getBoundingClientRect().width > 0)?.click(); return true; })()`);
    await sleep(500);
    const spread = await list();
    row(`${tag}: it opens to who sent each`, spread.open === "true" && spread.senders.join() === THEIRS.map(([title]) => title).join(), spread);
    const m = await measureRows();
    row(`${tag}: no row has a fill with the list open (${m?.rows} rows)`, m && m.rows === 8 && m.fills.length === 0, m);
    await ev(`(() => { [...document.querySelectorAll(".queue-others")].find((e) => e.getBoundingClientRect().width > 0)?.scrollIntoView({ block: "start" }); return true; })()`);
    await crop(`${tag}-team-open`);
    // The tray keeps the list as it was left, so the next mix would find it open.
    await ev(`(() => { [...document.querySelectorAll(".queue-others")].find((e) => e.getBoundingClientRect().width > 0)?.click(); return true; })()`);
  }
  if (mix === "agents" || mix === "both") row(`${tag}: opens on the sub-agents while one needs you`, opened?.tab === "agents", opened);
  if (mix === "both") {
    await pickTab("Queued");
    const hit = await ev(`(() => { const r = [...document.querySelectorAll(".prompter-stack .composer-queue-item")].find((e) => e.getBoundingClientRect().height > 0)?.querySelector(".queue-text")?.getBoundingClientRect(); return r ? { x: r.x + 20, y: r.y + r.height / 2 } : null; })()`);
    if (hit) {
      for (let i = 0; i < 6 && !(await ev(`!!document.querySelector(".prompter-stack .composer-queue-item:hover")`)); i++) {
        await page.send("Input.dispatchMouseEvent", { type: "mouseMoved", x: hit.x + (i % 2), y: hit.y });
        await sleep(250);
      }
      await sleep(400);
      const m = await measureRows();
      const hovered = await ev(`!!document.querySelector(".prompter-stack .composer-queue-item:hover")`);
      row(`${tag}: a hovered queued row takes no fill (hovered: ${hovered})`, hovered && m.fills.length === 0, m);
      await crop(`${tag}-open-queued-hover`);
      await page.send("Input.dispatchMouseEvent", { type: "mouseMoved", x: 5, y: 5 });
    }
  }
  if (mix === "many") {
    // From the head's top to the list's foot: the head is the line, outside the list's box, since the fix.
    const cap = await ev(`(() => { const s = [...document.querySelectorAll(".prompter-stack-sheet-in")].find((e) => e.getBoundingClientRect().height > 0); const p = s?.closest(".session-pane");
      const top = [...s.closest(".prompter-stack").querySelectorAll(".prompter-stack-line, .prompter-stack-head")].find((e) => e.getBoundingClientRect().height > 0).getBoundingClientRect().top;
      return s ? { sheet: Math.round(s.getBoundingClientRect().bottom - top), pane: Math.round(p.getBoundingClientRect().height), ended: document.querySelector(".stack-show-ended")?.textContent ?? null } : null; })()`);
    row(`${tag}: the open sheet stays within min(300px, 40% of the pane) (${cap?.sheet}px of ${cap?.pane}px)`, cap && cap.sheet <= Math.min(300, cap.pane * 0.4) + 1, cap);
  }
  await fold();
  const f = await stackState();
  row(`${tag}: folds back to the line`, f && !f.open, f);
  if (MIXES[mix].agents) row(`${tag}: the folded line says who needs you`, /1 needs you/.test(f?.line ?? ""), f?.line);
}

/* ── The box: its edges, what the pointer and the keys reach, and the shots under the pointer ── */
const BOX_MIXES = { one: { queued: 1 }, several: { queued: 3 }, agents: { agents: ["running", "running", "done"] }, both: { queued: 2, agents: ["running", "running", "done"] } };
const STACK = `[...document.querySelectorAll(".prompter-stack")].find((e) => e.getBoundingClientRect().width > 0)`;

/* The highlight's box (the line folded; open, the line or, before the fix, the head in flow) against the
   stack's top and sides and the card under it, and how far the last row stands off the card. */
const edges = () => ev(`(() => { const s = ${STACK}; if (!s) return null; const sr = s.getBoundingClientRect();
  const card = s.nextElementSibling.getBoundingClientRect(); const open = s.hasAttribute("data-open");
  const hl = [...s.querySelectorAll(".prompter-stack-line, .prompter-stack-head")].find((e) => e.getBoundingClientRect().height > 0 && (open ? true : e.matches(".prompter-stack-line")));
  const h = hl.getBoundingClientRect(); const r1 = (v) => Math.round(v * 10) / 10;
  const rows = [...s.querySelectorAll(".composer-queue-item, .stack-agent")].filter((e) => e.getBoundingClientRect().height > 0);
  const last = rows.at(-1)?.getBoundingClientRect(); const strip = s.previousElementSibling?.getBoundingClientRect();
  return { open, by: hl.className, top: r1(h.top - sr.top), left: r1(h.left - sr.left), right: r1(sr.right - h.right), bottom: r1(card.top - h.bottom),
    underLast: last ? r1(card.top - last.bottom) : null, height: r1(h.height), width: r1(h.width), radius: getComputedStyle(hl).borderTopLeftRadius,
    headTop: r1(card.top - h.top), stackTop: r1(card.top - sr.top), stripGap: strip && strip.height > 0 ? r1(sr.top - strip.bottom) : null,
    stripToCard: strip && strip.height > 0 ? r1(card.top - strip.bottom) : null }; })()`);

/* A point in the open head away from any tab: the middle of its free run, past the tabs or title. */
const headPoints = () => ev(`(() => { const s = ${STACK}; const head = s.querySelector(".prompter-stack-head"); const h = head.getBoundingClientRect();
  const lead = (head.querySelector(".prompter-stack-seg, .prompter-stack-title") ?? head).getBoundingClientRect();
  const tab = head.querySelector('[role="tab"][aria-selected="false"]')?.getBoundingClientRect();
  return { free: { x: Math.round((lead.right + h.right) / 2), y: Math.round(h.top + h.height / 2) }, title: { x: Math.round(lead.left + 30), y: Math.round(h.top + h.height / 2) },
    tab: tab ? { x: Math.round(tab.left + tab.width / 2), y: Math.round(tab.top + tab.height / 2) } : null }; })()`);
const at = (p) => ev(`(() => { const e = document.elementFromPoint(${p.x}, ${p.y}); const b = e?.closest("button");
  return { el: e ? e.tagName.toLowerCase() + (e.className && typeof e.className === "string" ? "." + e.className.split(" ").join(".") : "") : null,
    button: b ? (b.getAttribute("aria-label") ?? b.textContent.trim()).slice(0, 40) : null, cls: b?.className ?? null }; })()`);
const lineState = () => ev(`(() => { const s = ${STACK}; const l = s.querySelector(".prompter-stack-line");
  return { open: s.hasAttribute("data-open"), hover: !!l?.matches(":hover"), fill: l ? getComputedStyle(l).backgroundColor : null, focused: document.activeElement === l,
    expanded: l?.getAttribute("aria-expanded") ?? null, title: l?.getAttribute("title") ?? null, tab: s.dataset.tab, nested: !!s.querySelector("button button") }; })()`);
async function moveTo(p) { await page.send("Input.dispatchMouseEvent", { type: "mouseMoved", x: p.x, y: p.y }); await sleep(350); }
async function press(p) {
  await moveTo(p);
  await pressStill(p);
}
/* A press with no move before it: the pointer is already there. */
async function pressStill(p) {
  await page.send("Input.dispatchMouseEvent", { type: "mousePressed", x: p.x, y: p.y, button: "left", clickCount: 1 });
  await page.send("Input.dispatchMouseEvent", { type: "mouseReleased", x: p.x, y: p.y, button: "left", clickCount: 1 });
  await sleep(700);
}
async function key(k, code, vk, text) {
  await page.send("Input.dispatchKeyEvent", { type: "keyDown", key: k, code, windowsVirtualKeyCode: vk, ...(text ? { text } : {}) });
  await page.send("Input.dispatchKeyEvent", { type: "keyUp", key: k, code, windowsVirtualKeyCode: vk });
  await sleep(700);
}
const lineCentre = () => ev(`(() => { const r = ${STACK}.querySelector(".prompter-stack-line").getBoundingClientRect(); return { x: Math.round(r.left + r.width / 2), y: Math.round(r.top + r.height / 2) }; })()`);

/* Forced :hover rather than the pointer, which a capture clears (live-screenshot-drops-hover); cleared
   with the node id that set it. */
let cssOn = false;
async function shootHover(selector, name) {
  if (!cssOn) { await page.send("DOM.enable"); await page.send("CSS.enable"); cssOn = true; }
  await ev(`(() => { document.querySelector("[data-shot]")?.removeAttribute("data-shot"); const e = [...${STACK}.querySelectorAll(${js(selector)})].find((x) => x.getBoundingClientRect().width > 0); e?.setAttribute("data-shot", ""); return !!e; })()`);
  const { root } = await page.send("DOM.getDocument", { depth: 0 });
  const { nodeId } = await page.send("DOM.querySelector", { nodeId: root.nodeId, selector: "[data-shot]" });
  if (!nodeId) return;
  await page.send("CSS.forcePseudoState", { nodeId, forcedPseudoClasses: ["hover"] });
  await sleep(400);
  await crop(name);
  await page.send("CSS.forcePseudoState", { nodeId, forcedPseudoClasses: [] });
}

/* The chevron pressed twice with the pointer still: the second lands on a row's button, which must do
   nothing, and folds the box. Then the pointer moves away and back, and the same button works. Where a
   row's height leaves no button there (three queued at 420px), a button in view is pressed instead. The
   two store actions those buttons call are swapped for a list, so nothing is sent for real. */
const ROW_BUTTON = ".queue-send, .stack-agent-open";
const underChevron = [];
async function secondPress(tag, mix) {
  await ev(`(() => { const st = ${STORE}; const { releaseQueuedPrompt, openAgentsTab } = st.getState(); window.__pressed = []; window.__real = { releaseQueuedPrompt, openAgentsTab };
    st.setState({ releaseQueuedPrompt: async (_, id) => { window.__pressed.push("send " + id); }, openAgentsTab: async (_, o) => { window.__pressed.push("open " + o?.childId); } }); return true; })()`);
  const pressed = () => ev(`window.__pressed`);
  const chevron = await ev(`(() => { const r = ${STACK}.querySelector(".prompter-stack-end svg").getBoundingClientRect(); return { x: Math.round(r.left + r.width / 2), y: Math.round(r.top + r.height / 2) }; })()`);
  await press(chevron);
  const opened = await lineState();
  const under = await at(chevron);
  const onButton = /queue-send|stack-agent-open/.test(under.cls ?? "");
  underChevron.push(onButton);
  row(`${tag}: a press on the chevron opens the box (under the pointer: ${under.button ?? "no button"})`, opened.open && (onButton || !under.button), { opened, under });
  await pressStill(chevron);
  const second = await lineState();
  const held = await pressed();
  row(`${tag}: a second press with the pointer still does nothing to the row and folds the box`, !second.open && second.focused && held.length === 0, { second, held });
  await pressStill(chevron);
  const again = await lineState();
  const target = onButton ? chevron : await ev(`(() => { const b = [...${STACK}.querySelectorAll(${js(ROW_BUTTON)})].map((e) => e.getBoundingClientRect()).filter((r) => r.width > 0)
    .map((r) => ({ x: Math.round(r.left + r.width / 2), y: Math.round(r.top + r.height / 2) })); return b.find((c) => document.elementFromPoint(c.x, c.y)?.closest(${js(ROW_BUTTON)})) ?? null; })()`);
  await moveTo({ x: chevron.x - 40, y: chevron.y });
  await press(target);
  const works = await pressed();
  row(`${tag}: once the pointer has moved, the first press on a row's button works`, again.open && works.length === 1 && works[0].startsWith(mix.queued && !mix.agents ? "send q" : "open "), { again, works });
  await fold();
  await press(chevron);
  const focused = await ev(`(() => { window.__pressed = []; const b = [...${STACK}.querySelectorAll(${js(ROW_BUTTON)})].find((e) => e.getBoundingClientRect().width > 0); b?.focus({ preventScroll: true }); return !!b && document.activeElement === b; })()`);
  await key("Enter", "Enter", 13, "\r");
  const keyed = await lineState();
  const sent = await pressed();
  row(`${tag}: Return on a row's button works straight after a click opened the box, the pointer still`, focused && keyed.open && sent.length === 1 && sent[0].startsWith(mix.queued && !mix.agents ? "send q" : "open "), { focused, keyed, sent });
  await ev(`(() => { ${STORE}.setState(window.__real); document.activeElement?.blur(); return true; })()`);
  await fold();
}

async function shootBox(t, width, mix) {
  const tag = `box-${THEMES[t][0]}-${THEMES[t][1]}-${width}-${mix}`;
  await seed(BOX_MIXES[mix]);
  // A running turn, so the strip above the stack ("Working") is drawn and its place measured too.
  await ev(`(() => { const st = ${STORE}; const s = st.getState(); st.setState({ sessionStatus: { ...s.sessionStatus, [${js(lead)}]: "running" } }); return true; })()`);
  await fold();
  await moveTo({ x: 5, y: 5 });
  const closed = await edges();
  const spot = await lineCentre();
  console.log(`EDGES ${tag} closed ${JSON.stringify(closed)}`);
  await shootHover(".prompter-stack-line", `${tag}-closed-hover`);
  await unfold();
  const open = await edges();
  console.log(`EDGES ${tag} open ${JSON.stringify(open)}`);
  // Where a second press at the folded line's spot lands with the sheet open, and at its chevron.
  const second = await at(spot);
  const lineRight = await ev(`(() => { const r = ${STACK}.getBoundingClientRect(); return r.right - 6 - 16; })()`);
  const secondChevron = await at({ x: Math.round(lineRight), y: spot.y });
  console.log(`MOVE ${tag} the head rose ${Math.round((open.headTop - closed.headTop) * 10) / 10}px; a second press at the line's middle lands on ${JSON.stringify(second)}, at its chevron on ${JSON.stringify(secondChevron)}`);
  await shootHover(BEFORE ? ".prompter-stack-fold" : ".prompter-stack-line", `${tag}-open-hover`);
  const idle = () => ev(`(() => { const st = ${STORE}; const s = st.getState(); st.setState({ sessionStatus: { ...s.sessionStatus, [${js(lead)}]: "idle" } }); return true; })()`);
  if (BEFORE) { await fold(); await idle(); return; }
  const six = (v) => Math.abs(v - 6) <= 0.5;
  row(`${tag} folded: the highlight is 6px from the stack's top and sides and from the card`, closed && six(closed.top) && six(closed.left) && six(closed.right) && six(closed.bottom), closed);
  row(`${tag} open: the head's highlight is 6px from the top and sides`, open && six(open.top) && six(open.left) && six(open.right) && /prompter-stack-line/.test(open.by), open);
  row(`${tag} open: the head is the folded line's size and corner`, open && open.height === closed.height && open.width === closed.width && open.radius === closed.radius, { open, closed });
  row(`${tag}: the strip above stands off the stack as it did (${closed?.stripGap}px)`, closed && (closed.stripGap === null || Math.abs(closed.stripGap - 6) <= 0.5), closed);
  // The pointer: the head's free run lights the line and folds it, a tab lights alone and only switches.
  // A tab's list is its own height and the stack grows up from the card, so the head moves with each
  // switch: every press is aimed afresh.
  let pts = await headPoints();
  await moveTo(pts.free);
  const lit = await lineState();
  row(`${tag} open: the pointer on the head lights the whole line`, lit.hover && lit.fill !== "rgba(0, 0, 0, 0)" && !lit.title && !lit.nested, lit);
  if (pts.tab) {
    await moveTo(pts.tab);
    const onTab = await lineState();
    row(`${tag} open: a tab under the pointer leaves the head unlit`, !onTab.hover, onTab);
    const was = (await lineState()).tab;
    await press(pts.tab);
    const switched = await lineState();
    row(`${tag} open: pressing a tab switches and keeps the sheet open`, switched.open && switched.tab !== was, { was, switched });
    pts = await headPoints();
    await press(pts.title);
    const stillOpen = await lineState();
    row(`${tag} open: pressing the first tab's box switches back, still open`, stillOpen.open && stillOpen.tab === "agents", stillOpen);
  } else {
    await press(pts.title);
    const shutByTitle = await lineState();
    row(`${tag} open: pressing the head's title folds the sheet`, !shutByTitle.open, shutByTitle);
    await unfold();
  }
  pts = await headPoints();
  await press(pts.free);
  const shut = await lineState();
  row(`${tag}: pressing the head's free run folds the sheet`, !shut.open && shut.expanded === "false", shut);
  await moveTo({ x: 5, y: 5 });
  // The keyboard: the line takes focus, Return opens and Space folds, and focus never leaves it.
  await fold();
  await ev(`(() => { ${STACK}.querySelector(".prompter-stack-line").focus(); return true; })()`);
  await key("Enter", "Enter", 13, "\r");
  const kOpen = await lineState();
  await key(" ", "Space", 32, " ");
  const kShut = await lineState();
  row(`${tag}: Return opens and Space folds, focus on the one button throughout`, kOpen.open && kOpen.focused && kOpen.expanded === "true" && !kShut.open && kShut.focused && kShut.expanded === "false", { kOpen, kShut });
  await ev(`(() => { document.activeElement?.blur(); return true; })()`);
  await fold();
  await secondPress(tag, BOX_MIXES[mix]);
  await idle();
}

/* The head clicked open and shut with a drawn pointer, since a screencast has none of its own. */
async function filmHeader() {
  const frames = [];
  page.on("Page.screencastFrame", (f) => { frames.push(f); page.send("Page.screencastFrameAck", { sessionId: f.sessionId }).catch(() => {}); });
  await seed({ queued: 2 });
  await fold();
  await paintGround(); await stub();
  await ev(`(() => { const c = document.createElement("div"); c.id = "film-pointer";
    c.innerHTML = '<svg width="22" height="22" viewBox="0 0 22 22"><path d="M3 2 L3 18 L7.5 14 L10.5 20.5 L13 19.4 L10.1 13 L16 13 Z" fill="#000" stroke="#fff" stroke-width="1.4" stroke-linejoin="round"/></svg>';
    Object.assign(c.style, { position: "fixed", left: "0", top: "0", zIndex: 2147483647, pointerEvents: "none", translate: "-3px -2px" });
    document.body.append(c); addEventListener("mousemove", (e) => { c.style.left = e.clientX + "px"; c.style.top = e.clientY + "px"; }, true); return true; })()`);
  const glide = async (from, to) => { for (let i = 1; i <= 12; i++) { await page.send("Input.dispatchMouseEvent", { type: "mouseMoved", x: from.x + ((to.x - from.x) * i) / 12, y: from.y + ((to.y - from.y) * i) / 12 }); await sleep(30); } };
  const box = await ev(`(() => { const r = ${STACK}.getBoundingClientRect(); return { x: r.left, y: r.top, w: r.width }; })()`);
  await page.send("Page.startScreencast", { format: "jpeg", quality: 85, everyNthFrame: 1 });
  let p = { x: box.x + box.w * 0.6, y: box.y - 120 };
  await page.send("Input.dispatchMouseEvent", { type: "mouseMoved", x: p.x, y: p.y }); await sleep(500);
  for (let round = 0; round < 2; round++) {
    const c = await lineCentre(); const target = { x: box.x + box.w * (round ? 0.75 : 0.45), y: c.y };
    await glide(p, target); p = target; await sleep(500);
    await press(p); await sleep(600);
    const head = await headPoints(); await glide(p, head.free); p = head.free; await sleep(500);
    await press(p); await sleep(800);
  }
  await page.send("Page.stopScreencast");
  await ev(`(() => { document.getElementById("film-pointer")?.remove(); return true; })()`);
  const dir = path.join(OUT, "frames-header");
  fs.mkdirSync(dir, { recursive: true });
  frames.forEach((f, i) => fs.writeFileSync(path.join(dir, `f${String(i).padStart(3, "0")}.jpg`), Buffer.from(f.data, "base64")));
  const crop = await ev(`(() => { const d = [...document.querySelectorAll(".composer-dock")].find((e) => e.getBoundingClientRect().width > 0).getBoundingClientRect();
    const top = Math.max(0, Math.round(d.top - 260)); return { x: Math.max(0, Math.round(d.left - 12)), y: top, w: Math.round(d.width + 24) & ~1, h: Math.round(d.bottom + 12 - top) & ~1 }; })()`);
  fs.writeFileSync(path.join(dir, "crop.json"), JSON.stringify(crop));
  // GitHub's Mac runners have no ffmpeg: there the frames and the crop come back to be put together.
  try { execFileSync("ffmpeg", ["-version"], { stdio: "ignore" }); } catch { console.log(`FILM header ${frames.length} frames, no ffmpeg here`); return; }
  const mp4 = path.join(OUT, `${TAG}-header-click.mp4`);
  execFileSync("ffmpeg", ["-v", "error", "-framerate", "30", "-i", path.join(dir, "f%03d.jpg"), "-vf", `crop=${crop.w}:${crop.h}:${crop.x}:${crop.y},format=yuv420p`, "-c:v", "libx264", "-crf", "18", "-movflags", "+faststart", "-y", mp4]);
  console.log(`FILM header ${frames.length} frames`);
}

/* A peeked lead has no prompter to stack its wait over, so its transcript draws the wait. */
let peeked;
async function shootPeek(t, px) {
  const tag = `${THEMES[t][0]}-${THEMES[t][1]}-peek${px}`;
  await narrow(0);
  await seed({ agents: ["running"] }, peeked);
  await ev(`(() => { const st = ${STORE}; st.getState().peekSession(${js(peeked)}); return true; })()`);
  await until(() => ev(`!!document.querySelector(".session-pane[data-peek] .delegation-wait")`), 15_000, "the peek's wait");
  await ev(`(() => { document.getElementById("peek-w")?.remove(); const s = document.createElement("style"); s.id = "peek-w";
    s.textContent = ".session-pane[data-peek]{width:${px}px !important;max-width:${px}px !important;flex:none !important}"; document.head.append(s); return true; })()`);
  await sleep(700);
  const shootTray = async (name) => {
    await paintGround(); await stub();
    const b = await ev(`(() => { const r = document.querySelector(".session-pane[data-peek] .delegation-wait")?.getBoundingClientRect(); const p = document.querySelector(".session-pane[data-peek]").getBoundingClientRect();
      return r ? { x: Math.max(0, p.left), y: Math.max(0, r.top - 40), width: p.width, height: r.height + 80 } : null; })()`);
    const file = path.join(OUT, `${TAG}-${tag}-${name}.png`);
    if (b) await app.screenshot(file, b);
    await ev(`(() => { document.documentElement.style.background = ""; return true; })()`);
    console.log(`SHOT ${path.basename(file)}`);
  };
  const head = () => ev(`(() => { const h = document.querySelector(".session-pane[data-peek] .delegation-wait-head"); if (!h) return null; const r = h.getBoundingClientRect(); const out = [];
    const w = document.createTreeWalker(h, NodeFilter.SHOW_TEXT);
    for (let n; (n = w.nextNode());) { if (!n.nodeValue.trim()) continue; const range = document.createRange(); range.selectNodeContents(n);
      const tops = new Set([...range.getClientRects()].filter((c) => c.width > 0).map((c) => Math.round(c.top))); if (tops.size > 1) out.push(n.nodeValue.trim()); }
    const f = h.querySelector(".delegation-wait-button")?.getBoundingClientRect(); const tray = h.closest(".delegation-wait").getBoundingClientRect();
    const rows = [...document.querySelectorAll(".session-pane[data-peek] .stack-agent")].map((row) => { const rr = row.getBoundingClientRect();
      return [...row.children].every((c) => { const cr = c.getBoundingClientRect(); return cr.width === 0 || (cr.top >= rr.top - 1 && cr.bottom <= rr.bottom + 1 && cr.right <= rr.right + 1); }); });
    const title = h.querySelector("strong");
    return { text: h.textContent, title: title ? { text: title.textContent, shown: title.scrollWidth > title.clientWidth + 1 ? "cut" : "whole", rect: Math.round(title.getBoundingClientRect().width) } : null,
      height: Math.round(r.height), wrapped: out, over: h.scrollWidth > h.clientWidth + 1, buttonInside: !!f && f.width > 0 && f.right <= tray.right + 1,
      rowsInside: rows }; })()`);
  const open = await head();
  row(`${tag} open: head "${open?.text}" is one line, the chevron inside, rows inside themselves`, open && open.wrapped.length === 0 && !open.over && open.buttonInside && open.rowsInside.every(Boolean), open);
  await shootTray("open");
  await ev(`(() => { document.querySelector(".session-pane[data-peek] .delegation-wait-button")?.click(); return true; })()`);
  await sleep(500);
  const pill = await head();
  row(`${tag} pill: "${pill?.text}" is one line, the chevron inside`, pill && pill.wrapped.length === 0 && !pill.over && pill.buttonInside, pill);
  await shootTray("pill");
  await ev(`(() => { document.querySelector(".session-pane[data-peek] .delegation-wait-button")?.click(); document.getElementById("peek-w")?.remove(); return true; })()`);
  await sleep(300);
}

async function film() {
  const frames = [];
  const t0 = Date.now();
  page.on("Page.screencastFrame", (f) => { frames.push(f); page.send("Page.screencastFrameAck", { sessionId: f.sessionId }).catch(() => {}); });
  await seed({ queued: 2, agents: ["running", "running", "done"] });
  await paintGround(); await stub();
  await page.send("Page.startScreencast", { format: "jpeg", quality: 80, everyNthFrame: 1 });
  await sleep(600);
  await unfold(); await sleep(500);
  await pickTab("Queued"); await sleep(500);
  await pickTab("Sub-agents"); await sleep(500);
  await fold(); await sleep(600);
  // A sub-agent newly needs the person: the stack opens on its own, on the sub-agents.
  await ev(`(() => { const st = ${STORE}; const s = st.getState(); const id = "01JSTACKCH1LD000000000000B";
    st.setState({ sessionStatus: { ...s.sessionStatus, [id]: "waiting_permission" }, sessionActivity: { ...s.sessionActivity, [id]: { text: "Allow Bash: git push origin realm/stack", icon: "lock", ts: Date.now() } } }); return true; })()`);
  await stub();
  await sleep(900);
  const auto = await stackState();
  row("film: a sub-agent newly needing you opens the stack on the sub-agents", auto?.open && auto.tab === "agents", auto);
  // A queued message is sent: it leaves the list.
  await pickTab("Queued"); await sleep(400);
  await ev(`(() => { const st = ${STORE}; const s = st.getState(); st.setState({ sessionQueues: { ...s.sessionQueues, [${js(lead)}]: s.sessionQueues[${js(lead)}].slice(1) } }); return true; })()`);
  await sleep(700);
  await fold(); await sleep(700);
  await page.send("Page.stopScreencast");
  const dir = path.join(OUT, "frames");
  fs.mkdirSync(dir, { recursive: true });
  frames.forEach((f, i) => fs.writeFileSync(path.join(dir, `f${String(i).padStart(3, "0")}.jpg`), Buffer.from(f.data, "base64")));
  console.log(`FILM ${frames.length} frames over ${Date.now() - t0}ms`);
  const mp4 = path.join(OUT, `${TAG}-prompter-stack.mp4`);
  execFileSync("ffmpeg", ["-v", "error", "-framerate", "30", "-i", path.join(dir, "f%03d.jpg"), "-vf", "scale=1440:-2,format=yuv420p", "-c:v", "libx264", "-crf", "20", "-movflags", "+faststart", "-y", mp4]);
  execFileSync("ffmpeg", ["-v", "error", "-i", path.join(dir, "f%03d.jpg"), "-vf", `select='not(mod(n\\,${Math.max(1, Math.floor(frames.length / 12))}))',scale=480:-2,tile=4x3:padding=8:margin=8:color=white`, "-frames:v", "1", "-y", path.join(OUT, `${TAG}-prompter-stack-sheet.png`)]);
  execFileSync("ffmpeg", ["-v", "error", "-i", mp4, "-vf", "fps=15,scale=900:-1:flags=lanczos,split[a][b];[a]palettegen[p];[b][p]paletteuse", "-y", path.join(OUT, `${TAG}-prompter-stack.gif`)]);
}


/* ── The tab switch: nothing moves, and the tray is never blank ── */
/* Started in the page: one sample per animation frame of where the tray, its tabs and the chat are, and
   how much of each list shows. A list counts as much as its panel's opacity times its most opaque row, so
   rows unfolding from nothing read as the blank they are. A panel taken out of the layout counts 0. */
const startSampling = () => ev(`(() => { const s = ${STACK}; const t = [...document.querySelectorAll(".transcript")].find((e) => e.getBoundingClientRect().height > 0);
  const dock = s.closest(".composer-dock").getBoundingClientRect(); const tr = t.getBoundingClientRect();
  let row = null; for (const el of t.querySelectorAll("*")) { const r = el.getBoundingClientRect(); if (r.height > 8 && r.bottom < dock.top - 60 && r.top > tr.top + 40) row = el; }
  const shows = (p) => { if (p.hidden || getComputedStyle(p).display === "none") return 0; const rows = [...p.querySelectorAll(".stack-agent, .composer-queue-item")];
    const most = rows.length ? Math.max(...rows.map((r) => Number(getComputedStyle(r).opacity))) : 0; return Number(getComputedStyle(p).opacity) * most; };
  const out = []; window.__samples = out; window.__sampling = true; const t0 = performance.now();
  const tick = () => { if (!window.__sampling) return; const seg = s.querySelector(".prompter-stack-seg");
    out.push({ t: Math.round(performance.now() - t0), top: s.getBoundingClientRect().top, seg: seg ? seg.getBoundingClientRect().top : null,
      row: row ? row.getBoundingClientRect().top : null, scroll: t.scrollTop, height: s.getBoundingClientRect().height,
      shown: [...s.querySelectorAll(".prompter-stack-panel")].reduce((sum, p) => sum + shows(p), 0) });
    requestAnimationFrame(tick); };
  requestAnimationFrame(tick); return { row: row?.className ?? row?.tagName ?? null, scrollable: t.scrollHeight > t.clientHeight + 100 }; })()`);
const stopSampling = () => ev(`(() => { window.__sampling = false; return window.__samples; })()`);
const r1 = (v) => Math.round(v * 10) / 10;
const spread = (xs) => { const v = xs.filter((x) => x !== null); return v.length ? r1(Math.max(...v) - Math.min(...v)) : null; };
const biggestStep = (xs) => xs.slice(1).reduce((m, x, i) => Math.max(m, Math.abs(x - xs[i])), 0);
const tabPoint = (name) => ev(`(() => { const t = [...document.querySelectorAll('.prompter-stack [role="tab"]')].find((e) => e.textContent.startsWith(${js(name)}));
  const r = t?.getBoundingClientRect(); return r ? { x: Math.round(r.left + r.width / 2), y: Math.round(r.top + r.height / 2) } : null; })()`);
async function clickAt(p) {
  await page.send("Input.dispatchMouseEvent", { type: "mouseMoved", x: p.x, y: p.y });
  await page.send("Input.dispatchMouseEvent", { type: "mousePressed", x: p.x, y: p.y, button: "left", clickCount: 1 });
  await page.send("Input.dispatchMouseEvent", { type: "mouseReleased", x: p.x, y: p.y, button: "left", clickCount: 1 });
}
/* Queued, Sub-agents, then four quick clicks 70ms apart: the owner's back and forth. */
async function switches() {
  const queued = await tabPoint("Queued"), agents = await tabPoint("Sub-agents");
  await clickAt(queued); await sleep(700);
  await clickAt(agents); await sleep(700);
  for (const p of [queued, agents, queued, agents]) { await clickAt(p); await sleep(70); }
  await sleep(700);
}

async function tabsCase(t, name, mix) {
  const tag = `${THEMES[t][0]}-${THEMES[t][1]}-${name}`;
  await seed(mix);
  await fold();
  await unfold();
  await pickTab("Sub-agents");
  await page.send("Input.dispatchMouseEvent", { type: "mouseMoved", x: 5, y: 5 });
  await sleep(400);
  const info = await startSampling();
  await switches();
  const s = await stopSampling();
  const m = { frames: s.length, row: info.row, scrollable: info.scrollable, tray: spread(s.map((x) => x.top)), tabs: spread(s.map((x) => x.seg)), chat: spread(s.map((x) => x.row)),
    scroll: spread(s.map((x) => x.scroll)), height: spread(s.map((x) => x.height)), leastShown: r1(Math.min(...s.map((x) => x.shown))) };
  fs.writeFileSync(path.join(OUT, `${TAG}-tabs-${tag}-samples.json`), JSON.stringify(s));
  row(`${tag}: switching tabs moves the tray ${m.tray}px, the tabs ${m.tabs}px, the chat ${m.chat}px and its scroll ${m.scroll}px over ${m.frames} frames`,
    m.frames > 30 && m.row !== null && m.scrollable && m.tray <= 0.5 && m.tabs <= 0.5 && m.chat <= 0.5 && m.scroll <= 0.5, m);
  row(`${tag}: the tray is never blank through a switch (least shown ${m.leastShown})`, m.leastShown >= 0.8, m);
  return m;
}

/* Opening and folding: does the chat jump, or move against the tray? */
async function openFold(t) {
  const tag = `${THEMES[t][0]}-${THEMES[t][1]}-openfold`;
  await seed(MIXES.both);
  await fold();
  await sleep(400);
  await startSampling();
  await clickAt(await lineCentre()); await sleep(900);
  await clickAt(await lineCentre()); await sleep(900);
  const s = await stopSampling();
  const tops = s.map((x) => x.top), rows = s.map((x) => x.row), scrolls = s.map((x) => x.scroll);
  const m = { frames: s.length, trayTravel: spread(tops), trayStep: r1(biggestStep(tops)), chatTravel: spread(rows), chatStep: r1(biggestStep(rows)), scroll: spread(scrolls),
    againstTray: s.slice(1).filter((x, i) => Math.sign(x.row - s[i].row) !== 0 && Math.sign(x.top - s[i].top) !== 0 && Math.sign(x.row - s[i].row) !== Math.sign(x.top - s[i].top)).length };
  fs.writeFileSync(path.join(OUT, `${TAG}-tabs-${tag}-samples.json`), JSON.stringify(s));
  row(`${tag}: measured, opening and folding moves the chat ${m.chatTravel}px (largest frame ${m.chatStep}px), the tray ${m.trayTravel}px; ${m.againstTray} frames against the tray`, true, m);
}

/* The sub-agents all finish while the shorter queue is shown: the tray folds down, it does not drop. */
async function agentsFinish(t) {
  const tag = `${THEMES[t][0]}-${THEMES[t][1]}-finish`;
  await seed({ queued: 1, agents: ["running", "running", "running", "running"] });
  await fold(); await unfold(); await pickTab("Queued");
  await sleep(500);
  await startSampling();
  await ev(`(() => { const st = ${STORE}; const s = st.getState(); st.setState({ delegationGroups: { ...s.delegationGroups, [${js(lead)}]: [] } }); return true; })()`);
  await sleep(800);
  const s = await stopSampling();
  const tops = s.map((x) => x.top);
  const moving = s.slice(1).filter((x, i) => Math.abs(x.top - tops[i]) > 0.5);
  const m = { frames: s.length, travel: spread(tops), step: r1(biggestStep(tops)), framesMoving: moving.length,
    ms: moving.length ? moving.at(-1).t - moving[0].t + Math.round((s.at(-1).t - s[0].t) / s.length) : 0,
    fastest: r1(s.slice(1).reduce((most, x, i) => Math.max(most, Math.abs(x.top - tops[i]) / Math.max(x.t - s[i].t, 16)), 0)) };
  fs.writeFileSync(path.join(OUT, `${TAG}-tabs-${tag}-samples.json`), JSON.stringify(s));
  // Nothing to fold where the queue already set the height (before the fix); else it takes its time and never
  // jumps. Judged by pace, because a slow runner skips frames and covers most of the way between two.
  row(`${tag}: the tray folds ${m.travel}px over ${m.ms}ms in ${m.framesMoving} frames, at most ${m.fastest}px a ms`, m.travel === 0 || (m.ms >= 100 && m.fastest < 4 * m.travel / m.ms), m);
}

/* The same clicks, filmed with a drawn pointer. The frames keep their times, to be joined at their true pace. */
async function filmTabs(t) {
  const frames = [];
  let filming = true;
  const on = (f) => { if (!filming) return; frames.push({ t: f.metadata.timestamp, data: f.data }); page.send("Page.screencastFrameAck", { sessionId: f.sessionId }).catch(() => {}); };
  page.on("Page.screencastFrame", on);
  await seed({ queued: 3, agents: ["running", "waiting", "done", "running"] });
  await fold(); await unfold(); await pickTab("Sub-agents");
  await paintGround(); await stub();
  await ev(`(() => { if (document.getElementById("film-pointer")) return true; const c = document.createElement("div"); c.id = "film-pointer";
    c.innerHTML = '<svg width="22" height="22" viewBox="0 0 22 22"><path d="M3 2 L3 18 L7.5 14 L10.5 20.5 L13 19.4 L10.1 13 L16 13 Z" fill="#000" stroke="#fff" stroke-width="1.4" stroke-linejoin="round"/></svg>';
    Object.assign(c.style, { position: "fixed", left: "0", top: "0", zIndex: 2147483647, pointerEvents: "none", translate: "-3px -2px" });
    document.body.append(c); addEventListener("mousemove", (e) => { c.style.left = e.clientX + "px"; c.style.top = e.clientY + "px"; }, true); return true; })()`);
  const queued = await tabPoint("Queued"), agents = await tabPoint("Sub-agents");
  await page.send("Input.dispatchMouseEvent", { type: "mouseMoved", x: agents.x, y: agents.y });
  await page.send("Page.startScreencast", { format: "jpeg", quality: 90, everyNthFrame: 1 });
  await sleep(600);
  for (const p of [queued, agents, queued, agents]) { await clickAt(p); await sleep(900); }
  for (const p of [queued, agents, queued, agents]) { await clickAt(p); await sleep(160); }
  await sleep(900);
  filming = false;
  await page.send("Page.stopScreencast");
  page.off?.("Page.screencastFrame", on);
  await ev(`(() => { document.getElementById("film-pointer")?.remove(); document.documentElement.style.background = ""; return true; })()`);
  const dir = path.join(OUT, `frames-tabs-${THEMES[t][1]}`);
  fs.mkdirSync(dir, { recursive: true });
  frames.forEach((f, i) => fs.writeFileSync(path.join(dir, `f${String(i).padStart(4, "0")}.jpg`), Buffer.from(f.data, "base64")));
  const crop = await ev(`(() => { const d = [...document.querySelectorAll(".composer-dock")].find((e) => e.getBoundingClientRect().width > 0).getBoundingClientRect();
    const top = Math.max(0, Math.round(d.top - 420)); return { x: Math.max(0, Math.round(d.left - 24)) & ~1, y: top & ~1, w: Math.round(d.width + 48) & ~1, h: Math.round(d.bottom + 16 - top) & ~1 }; })()`);
  fs.writeFileSync(path.join(dir, "times.json"), JSON.stringify({ crop, times: frames.map((f) => f.t) }));
  console.log(`FILM tabs ${THEMES[t][1]} ${frames.length} frames`);
}

async function tabsPart() {
  // A chat long enough to scroll, so a move of the tray would move its rows.
  for (let i = 0; i < 6; i++) {
    await api.call("sessions.send", { id: lead, text: `Step ${i + 2}: ${QUEUED.join(" ")} ${QUEUED.join(" ")}`, attachments: [], mentions: [] });
    await sleep(1500);
  }
  await ev(`(() => { const t = [...document.querySelectorAll(".transcript")].find((e) => e.getBoundingClientRect().height > 0); t.scrollTop = t.scrollHeight; return true; })()`);
  await sleep(600);
  for (const t of ["light", "atomize"]) {
    await theme(t);
    await until(() => ev(`!matchMedia("(prefers-reduced-motion: reduce)").matches`), 10_000, "motion on");
    await tabsCase(t, "4and3", { queued: 3, agents: ["running", "waiting", "done", "running"] });
    await tabsCase(t, "1and6", { queued: 6, agents: ["running"] });
    await openFold(t);
    await agentsFinish(t);
    await filmTabs(t);
  }
}

try {
  await page.send("Emulation.setFocusEmulationEnabled", { enabled: true });
  await main.eval(`require("electron").BrowserWindow.getAllWindows()[0].setSize(${W}, ${H})`);
  await setupLiveSpace(page, "Atlas");
  api = rpc(app.ports.server, await daemonToken(app.home));
  await api.ready;
  const LOOK = { "ui.themeName.light": "one", "ui.themeName.dark": "rosepine", "ui.background": "rain-boulevard", "ui.groundAlpha": 55, "ui.paneAlpha": 0,
    "ui.backgroundOriginal": false, "ui.lowPower": false, "ui.fonts": { ui: "system", uiWeight: "medium", code: "bundled" }, "ui.sidebarWidth": 280 };
  for (const [key, value] of Object.entries(LOOK)) await api.call("settings.set", { key, value });
  fs.mkdirSync(path.join(app.home, "themes"), { recursive: true });
  fs.writeFileSync(path.join(app.home, "themes", "atomize-color-theme.json"), JSON.stringify(ATOMIZE, null, 2));
  await page.send("Page.reload", {});
  await until(() => ev(`!!document.querySelector('.app')`), 30_000, "the app after the reload");
  await emulate();
  await ev(`window.realm.motion.set("off")`);
  await until(() => ev(`!matchMedia("(prefers-reduced-motion: reduce)").matches`), 10_000, "motion on");

  const [space] = await api.call("spaces.list", {});
  await api.call("agents.probe", { force: false });
  const title = "Stack";
  const { session } = await api.call("sessions.create", { spaceId: space.id, agentKind: "claude", model: "claude-opus-5-5", title, permissionMode: "default" });
  lead = session.id;
  await until(() => ev(`[...document.querySelectorAll('.item-list .item-row')].some((b) => b.textContent.includes(${js(title)}))`), 20_000, "the session's row");
  await ev(`(() => { [...document.querySelectorAll('.item-list .item-row')].find((b) => b.textContent.includes(${js(title)})).click(); return true; })()`);
  await sleep(800);
  await api.call("sessions.send", { id: lead, text: "Build the stack.", attachments: [], mentions: [] });
  await sleep(2500);
  if (WIDTHS.some((w) => w.startsWith("peek"))) {
    peeked = (await api.call("sessions.create", { spaceId: space.id, agentKind: "claude", model: "claude-opus-5-5", title: "Peeked", permissionMode: "default" })).session.id;
    await api.call("sessions.send", { id: peeked, text: "Wait on the sub-agent.", attachments: [], mentions: [] });
    await sleep(2500);
    await ev(`(() => { [...document.querySelectorAll('.item-list .item-row')].find((b) => b.textContent.includes(${js(title)}))?.click(); return true; })()`);
    await sleep(800);
  }

  if (FLAGS.has("tabs")) await tabsPart();
  for (const t of FLAGS.has("tabs") ? [] : ["light", "rosepine"]) {
    await theme(t);
    for (const width of WIDTHS) {
      if (width.startsWith("peek")) { await shootPeek(t, Number(width.slice(4))); continue; }
      await narrow(width === "wide" ? 0 : Number(width));
      if (!FILM_HEAD && !BOX_ONLY) for (const mix of Object.keys(MIXES)) await shootMix(t, width, mix);
      for (const mix of Object.keys(BOX_MIXES)) await shootBox(t, width, mix);
      if (width !== "wide" && !BEFORE && !FILM_HEAD && !BOX_ONLY) {
        await seed(MIXES.many);
        await fold();
        const clip = await ev(`(() => { const s = [...document.querySelectorAll(".prompter-stack-line")].find((e) => e.getBoundingClientRect().width > 0); const r = s?.querySelector(".prompter-stack-roll");
          return s ? { over: s.scrollWidth > s.clientWidth + 1, you: r?.textContent ?? null, cut: !!r && r.scrollWidth > r.clientWidth + 1 } : null; })()`);
        row(`${t} ${width}: the folded line fits its width`, clip && !clip.over, clip);
        row(`${t} ${width}: "needs you" is whole on the folded line`, clip && !clip.cut && /needs you/.test(clip.you ?? ""), clip);
        // The agent word is whole on the count's row or not drawn at all, and the roll starts within one gap of
        // the last word drawn: never "8", an empty run where the word wrapped away, then "· 1 needs you".
        for (const mix of ["many", "both"]) {
          // A request the stack has not seen opens it, so fold it back to the line it measures.
          await seed(MIXES[mix]);
          await fold();
          const gap = await ev(`(() => { const s = [...document.querySelectorAll(".prompter-stack-line")].find((e) => e.getBoundingClientRect().width > 0);
            const part = s?.querySelector(".prompter-stack-agents"); const count = part?.querySelector(".prompter-stack-agent-count");
            const word = part?.querySelector(".prompter-stack-agent-word"); const roll = part?.querySelector(".prompter-stack-roll");
            if (!count || !word || !roll) return null;
            const c = count.getBoundingClientRect(), w = word.getBoundingClientRect(), b = word.parentElement.getBoundingClientRect();
            const shown = getComputedStyle(word).display !== "none";
            const whole = shown && Math.abs(w.top - c.top) < 1 && w.right <= b.right + 1;
            const end = shown ? w.right : c.right;
            return { text: s.textContent, shown, whole, room: Math.round(roll.getBoundingClientRect().left - end), gap: parseFloat(getComputedStyle(part).columnGap) }; })()`);
          row(`${t} ${width} ${mix}: "${gap?.text}" has the agent word whole or gone, and no gap before the roll (${gap?.room}px, gap ${gap?.gap}px)`,
            gap && (gap.whole || !gap.shown) && gap.room <= gap.gap + 1, gap);
        }
      }
    }
    await narrow(0);
  }
  if (underChevron.length > 0) row("a second press on the chevron landed on a row's button in most boxes", underChevron.filter(Boolean).length > underChevron.length / 2, underChevron);
  if (FILM && !BEFORE) {
    await theme("rosepine");
    await film();
  }
  if (FILM_HEAD) {
    await theme("rosepine");
    await filmHeader();
  }
} catch (err) {
  row("the check ran to the end", false, String(err?.stack ?? err));
  await app.screenshot(path.join(OUT, `${TAG}-failure.png`)).catch(() => {});
} finally {
  api?.close();
  await app.stop();
  fs.rmSync(fakeHome, { recursive: true, force: true });
}
