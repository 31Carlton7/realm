/**
 * Live check: your own message draws its markdown, and a teammate's mention wears that teammate's own
 * icon a step from its name, in your message and in a reply.
 *
 *   pnpm build && node apps/desktop/scripts/sent-markdown-live.mjs
 *
 * Boots the built app quietly on a scratch home with the fake agent, makes two teammates (one the
 * Lead) and seeds a session whose log holds three sent messages and the replies to them: a quote
 * holding a numbered list with bold, empty `>` lines and the person's own words after it; inline code
 * and a fence; a bare GitHub URL, another URL and a typed `@teammate`. The last reply names both
 * teammates and links a session. In Atomize (dark) and One (light) it reads each message and captures
 * it, and captures a mention token at 1x, 2x and 3x. Rows and captures go to LIVE_OUT_DIR / LIVE_OUT.
 * On a build from before the change the rows read FAIL and the captures are the before pictures.
 */
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { daemonToken, tokenProtocols } from "./lib/daemon-token.mjs";
import { launchLiveApp, sleep, until } from "./lib/live-app.mjs";
import { setupLiveSpace } from "./lib/onboarding.mjs";

const OUT = process.env.LIVE_OUT_DIR ?? process.env.LIVE_OUT ?? path.join(os.tmpdir(), "realm-sent-markdown-live");
fs.mkdirSync(OUT, { recursive: true });

const TITLE = "Trail map import";
const ATOMIZE = { id: "atomize-color-theme", label: "Atomize", mode: "dark", seed: { bg: "#282c34", ink: "#abb2bf", accent: "#6494ed", green: "#43d08a", orange: "#e0c285", red: "#ff6347",
  syntax: { comment: "#5c6370", keyword: "#c678dd", string: "#98c379", number: "#d19a66", title: "#61afef", type: "#e5c07b", attr: "#e06c75" } }, source: { file: "Atomize-color-theme.json", derived: [] } };
const FENCE = "```";

const QUOTE = [
  "> The first version could be:",
  ">",
  "> 1. **Scan** the trail folders that nobody has opened for a week.",
  "> 2. **Pack** the parts that differ from the base map, and check the copy.",
  "> 3. **Clear** the local folder but keep it listed as \"packed.\"",
  ">",
  "> The pitch is **\"never lose a map again.\"** The hard part is trust.",
  "",
  "How useful would this be? Could it work for a team of ten, too?",
].join("\n");
const CODE = `Run \`pnpm map:import --dry\` first, then
paste this into the config:

${FENCE}ts
export const trails = loadTrails({ region: "north", since: "2026-12-01" });
${FENCE}`;
const LINKS = "Compare https://github.com/acme/trails/pull/42 with https://example.com/maps/north and ask @ridge to check the legend in @[tiles/__init__.py].";
const REPLY = (sessionId) => `@ridge has the legend, and @atlas will sign off. I also [started the tile cleanup](realm://session/${sessionId}).`;

const rows = [];
const row = (name, pass, observed) => {
  rows.push({ name, pass, observed });
  if (!pass) process.exitCode = 1;
  console.log(`${pass ? "PASS" : "FAIL"} ${name}`);
  console.log(`  ${JSON.stringify(observed)}`);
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

const app = await launchLiveApp({ name: "sent-markdown", args: ["--disable-backgrounding-occluded-windows", "--disable-renderer-backgrounding", "--disable-background-timer-throttling"] });
const page = app.page;
const ev = (expr) => page.eval(expr);
/* Tall enough that the whole log is in view: the transcript follows its end, so a message scrolled to
   for a capture is scrolled away again before the picture is taken. */
const metrics = (scale) => page.send("Emulation.setDeviceMetricsOverride", { width: 1280, height: 2400, deviceScaleFactor: scale, mobile: false });

try {
  await setupLiveSpace(page, "Trails");
  await ev("location.reload()").catch(() => {});
  await until(() => ev(`!!document.querySelector(".sb-list") && !document.querySelector(".onboarding")`).catch(() => false), 20_000, "the ordinary sidebar");
  await metrics(2);
  await page.send("Emulation.setFocusEmulationEnabled", { enabled: true });
  await ev(`(() => { const r = document.documentElement; const hold = () => r.removeAttribute("data-window-inactive");
    hold(); new MutationObserver(hold).observe(r, { attributes: true, attributeFilter: ["data-window-inactive"] }); return true; })()`);

  const api = rpc(app.ports.server, await daemonToken(app.home));
  await api.ready;
  const [space] = await api.call("spaces.list", {});
  // Never a billed turn: every session goes to the fake agent, and nothing is sent to any.
  for (const s of await api.call("sessions.listAllFull", {})) await api.call("sessions.setAgent", { id: s.id, agentKind: "fake" }).catch(() => {});
  fs.mkdirSync(path.join(app.home, "themes"), { recursive: true });
  fs.writeFileSync(path.join(app.home, "themes", `${ATOMIZE.id}.json`), JSON.stringify(ATOMIZE, null, 2));
  await api.call("settings.set", { key: "ui.themeName.dark", value: ATOMIZE.id });
  await api.call("settings.set", { key: "ui.themeName.light", value: "one" });

  const ridge = await api.call("teammates.create", { spaceId: space.id, agentKind: "fake", name: "Ridge", handle: "ridge", icon: { shape: "cloud", color: "pink" }, brief: "" });
  const atlas = await api.call("teammates.create", { spaceId: space.id, agentKind: "fake", name: "Atlas", handle: "atlas", icon: { shape: "hexagon", color: "teal" }, brief: "" });
  await api.call("teammates.setLead", { spaceId: space.id, id: atlas.id });

  const { session: other } = await api.call("sessions.create", { spaceId: space.id, agentKind: "fake", title: "Tile cleanup", permissionMode: "default" });
  const { session } = await api.call("sessions.create", { spaceId: space.id, agentKind: "fake", title: TITLE, permissionMode: "default" });
  const at = Date.now() - 600_000;
  const q = (s) => `'${String(s).replaceAll("'", "''")}'`;
  const say = (i, text) => [[at + i * 10_000, "user_message", { text, attachments: [] }], [at + i * 10_000 + 1_000, "status", { status: "running" }],
    [at + i * 10_000 + 4_000, "assistant_text", { messageId: `m${i}`, text: i === 2 ? REPLY(other.id) : "Noted." }], [at + i * 10_000 + 5_000, "status", { status: "idle" }]];
  const events = [QUOTE, CODE, LINKS].flatMap((text, i) => say(i, text));
  execFileSync("sqlite3", ["-cmd", ".timeout 5000", path.join(app.home, "realm.db"),
    `BEGIN;\n${events.map(([ts, type, payload]) => `INSERT INTO session_events (session_id, ts, type, payload_json) VALUES (${q(session.id)}, ${ts}, ${q(type)}, ${q(JSON.stringify(payload))});`).join("\n")}\nCOMMIT;`]);

  await until(() => ev(`[...document.querySelectorAll(".item-row")].some((r) => r.textContent.includes(${JSON.stringify(TITLE)}))`), 20_000, "the session's row");
  await ev(`[...document.querySelectorAll(".item-row")].find((r) => r.textContent.includes(${JSON.stringify(TITLE)})).click()`);
  await until(() => ev(`document.querySelectorAll(".session-pane .msg-user").length === 3`), 20_000, "the three sent messages");
  // The team reaches the transcript once the store hears of it; on a build from before, the old token.
  await until(() => ev(`!!document.querySelector(".session-pane .msg-assistant [data-teammate]")`), 20_000, "a teammate's token in the reply").catch(() => {});
  await sleep(800);

  const settle = () => ev(`Promise.race([Promise.all(document.getAnimations().filter((a) => a.playState === "running" && Number.isFinite(a.effect?.getComputedTiming().endTime)).map((a) => a.finished.catch(() => null))), new Promise((r) => setTimeout(r, 1500))]).then(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)))).then(() => true)`);
  /** Capture an element with a margin of the pane round it. */
  const shot = async (name, sel, pad = 16, scale = 1) => {
    await settle();
    const seen = await ev(`(() => { const s = document.querySelector(".session-pane .transcript").getBoundingClientRect(), r = (${sel}).getBoundingClientRect(); return r.top >= s.top && r.bottom <= s.bottom; })()`);
    if (!seen) console.log(`  ${name}: not wholly in view`);
    const clip = await ev(`(() => { const r = (${sel}).getBoundingClientRect(); return { x: Math.max(0, r.left - ${pad}), y: Math.max(0, r.top - ${pad}), width: r.width + ${pad * 2}, height: r.height + ${pad * 2} }; })()`);
    await app.screenshot(path.join(OUT, `${name}.png`), { ...clip, scale });
  };
  const BUBBLE = (i) => `document.querySelectorAll(".session-pane .msg-user")[${i}]`;
  const REPLY_EL = `[...document.querySelectorAll(".session-pane .msg-assistant")].find((m) => m.textContent.includes("sign off"))`;

  /** The gap from a token's mark to the first glyph of its name, in CSS px. */
  const GAP = `((t) => { const mark = t.querySelector(".msg-token-mark, .msg-token-sigil"), name = t.querySelector(".msg-token-name");
    const markRight = mark.classList.contains("msg-token-sigil") ? (() => { const b = getComputedStyle(mark, "::before"); return mark.getBoundingClientRect().left + parseFloat(b.left) + parseFloat(b.width); })() : mark.getBoundingClientRect().right;
    return Math.round((name.getBoundingClientRect().left - markRight) * 10) / 10; })`;

  for (const mode of ["dark", "light"]) {
    await api.call("settings.set", { key: "ui.theme", value: mode });
    await until(() => ev(`document.documentElement.dataset.mode === "${mode}"`), 5_000, `the ${mode} face`);
    await sleep(800);

    if (mode === "dark") {
      const quote = await ev(`(() => { const b = ${BUBBLE(0)}, q = b.querySelector("blockquote");
        return { quote: !!q, items: q ? q.querySelectorAll("ol > li").length : 0, bold: q ? [...q.querySelectorAll("strong")].map((s) => s.textContent) : [],
          after: q?.nextElementSibling?.textContent ?? null, raw: /(^|\\n)\\s*>|\\*\\*/.test(b.innerText),
          bar: q ? getComputedStyle(q).borderLeftWidth : null, ink: q ? getComputedStyle(q).color : null }; })()`);
      row("a quote holding a numbered list with bold reads as a quote, with the words after it outside it and no marker showing",
        quote.quote && quote.items === 3 && quote.bold.length === 4 && /How useful/.test(quote.after ?? "") && !quote.raw, quote);
      const code = await ev(`(() => { const b = ${BUBBLE(1)}, c = b.querySelector("p code"), block = b.querySelector(".md-code");
        return { inline: c?.textContent ?? null, breaks: b.querySelectorAll("p br").length, lang: block?.querySelector(".md-code-lang")?.textContent ?? null,
          copy: !!block?.querySelector(".md-copy"), whiteSpace: getComputedStyle(b).whiteSpace,
          below: block ? b.getBoundingClientRect().bottom - block.getBoundingClientRect().bottom : null, pad: parseFloat(getComputedStyle(b).paddingBottom) }; })()`);
      row("inline code and a fence with its head and Copy, and the person's line break kept",
        code.inline === "pnpm map:import --dry" && code.lang === "TypeScript" && code.copy && code.breaks >= 1 && code.whiteSpace === "normal", code);
      row("a fence that ends the message stands the bubble's own padding from its edge", Math.abs(code.below - code.pad) <= 0.5, { below: code.below, pad: code.pad });
      const links = await ev(`(() => { const b = ${BUBBLE(2)}, gh = b.querySelector('a.msg-token[data-service="github"]'), plain = [...b.querySelectorAll("a")].find((a) => a.href.startsWith("https://example.com"));
        const mate = b.querySelector('[data-teammate]');
        return { github: gh ? { label: gh.textContent, mark: !!gh.querySelector("svg.msg-token-mark") } : null, plain: plain ? { token: plain.classList.contains("msg-token"), text: plain.textContent } : null,
          teammate: mate ? { text: mate.textContent, mark: getComputedStyle(mate.querySelector(".msg-token-sigil"), "::before").backgroundImage.slice(0, 30) } : null }; })()`);
      row("a bare GitHub URL is its token with the GitHub mark, another URL a plain link, and a typed @teammate its token",
        !!links.github?.mark && !/https?:/.test(links.github.label) && links.plain?.token === false && /^url\(/.test(links.teammate?.mark ?? ""), links);
      const named = await ev(`(() => { const b = ${BUBBLE(2)}; return { tokens: [...b.querySelectorAll("[data-chip]")].map((t) => t.dataset.chip), bold: b.querySelectorAll("strong").length }; })()`);
      row("a named file whose name holds __ is one token, with nothing in it bold", named.tokens.includes("@[tiles/__init__.py]") && named.bold === 0, named);
      const reply = await ev(`(() => { const r = ${REPLY_EL}, gap = ${GAP};
        const mates = [...r.querySelectorAll("[data-teammate]")].map((t) => ({ text: t.textContent, mark: getComputedStyle(t.querySelector(".msg-token-sigil"), "::before").backgroundImage.slice(0, 30), gap: gap(t) }));
        const session = r.querySelector('a.msg-token[data-kind="session"]');
        const marks = new Set([...r.querySelectorAll("[data-teammate]")].map((t) => getComputedStyle(t.querySelector(".msg-token-sigil"), "::before").backgroundImage));
        return { mates, distinctMarks: marks.size, session: session ? { text: session.textContent, gap: gap(session) } : null,
          bubbleGaps: [...document.querySelectorAll(".session-pane .msg-user .msg-token")].map((t) => [t.textContent, gap(t)]) }; })()`);
      row("a reply's teammates each wear their own icon", reply.mates.length === 2 && reply.mates.every((m) => /^url\(/.test(m.mark)) && reply.distinctMarks === 2, reply.mates);
      const gaps = [...reply.mates.map((m) => m.gap), reply.session?.gap, ...reply.bubbleGaps.map(([, g]) => g)];
      row("every token's mark stands 6px from its name, the session link's included", gaps.length >= 4 && gaps.every((g) => Math.abs(g - 6) <= 0.6), { gaps, reply: reply.session, bubble: reply.bubbleGaps });
    }

    await shot(`${mode}-quote`, BUBBLE(0));
    await shot(`${mode}-code`, BUBBLE(1));
    await shot(`${mode}-links`, BUBBLE(2));
    await shot(`${mode}-reply`, REPLY_EL);
    // One mention token, close: at 1x and 2x as screens draw it, and 3x to read the gap.
    for (const scale of [1, 2, 3]) {
      await metrics(scale);
      await sleep(300);
      await shot(`${mode}-mention-${scale}x`, `[...(${REPLY_EL}).querySelectorAll(".msg-token")][0]`, 6);
    }
    await metrics(2);
  }
  api.close();
} finally {
  await app.stop();
}
