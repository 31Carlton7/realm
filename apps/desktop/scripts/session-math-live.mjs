/**
 * Live check and captures for TeX in the session pane: the shapes agents write beyond a formula on its
 * own lines, and the text that must stay text.
 *
 *   pnpm build && LIVE_TAG=after LIVE_OUT_DIR=<dir> node apps/desktop/scripts/session-math-live.mjs
 *
 * Boots the built app quietly on a scratch home with the scripted agent standing in for Claude, so
 * nothing is billed. One reply holds every case: `$$…$$` and `\[…\]` inside a sentence and opening a
 * line, a bare `align` environment, a ```math fence, a long display formula, and the guards (prices,
 * a shell variable, `\[1\]` and `\[sic\]`, an escaped dollar, TeX in a code span and a ```latex fence).
 * In One light, Rosé Pine dark and Catppuccin dark it counts what KaTeX drew, reads the guards' text,
 * checks the long formula scrolls inside its row without widening the transcript, and shoots the reply.
 * A build without the new cases still runs, so the same script takes the before shots (LIVE_TAG=before).
 */
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { launchLiveApp, sleep, until } from "./lib/live-app.mjs";
import { daemonToken, tokenProtocols } from "./lib/daemon-token.mjs";
import { setupLiveSpace } from "./lib/onboarding.mjs";

const OUT = process.env.LIVE_OUT_DIR ?? process.env.LIVE_OUT ?? path.join(os.tmpdir(), "realm-session-math-live");
const TAG = process.env.LIVE_TAG ?? "after";
const STRICT = TAG !== "before";
fs.mkdirSync(OUT, { recursive: true });

const GUARDS = String.raw`Left as text: it costs $5 and sells for $9, a range of $5-$10, ${"`echo $HOME`"}, a citation \[1\] and an aside \[sic\], an escaped \$x$, and ${"`\\begin{align}a\\end{align}`"} in a code span.`;
const REPLY = String.raw`Each shape in one reply.

The total is $$\sum_{k=1}^{n} k = \frac{n(n+1)}{2}$$ written inside a sentence.

$$e^{i\pi} + 1 = 0$$ opens this line, and the sentence goes on after it.

So \[a^2 + b^2 = c^2\] holds inside a sentence too.

\[\int_0^1 x^2\,dx = \frac{1}{3}\] opens this line with text after it.

A bare environment:
\begin{align}
f(x) &= (x + 1)^2 \\
&= x^2 + 2x + 1
\end{align}

${"```"}math
\nabla \cdot \mathbf{E} = \frac{\rho}{\varepsilon_0}
${"```"}

${GUARDS}

${"```"}latex
\begin{equation} E = mc^2 \end{equation}
${"```"}

A long display formula scrolls inside its own row:

$$f(x) = a_0 + a_1 x + a_2 x^2 + a_3 x^3 + a_4 x^4 + a_5 x^5 + a_6 x^6 + a_7 x^7 + a_8 x^8 + a_9 x^9 + a_{10} x^{10} + a_{11} x^{11} + a_{12} x^{12} + a_{13} x^{13} + a_{14} x^{14} + a_{15} x^{15} + a_{16} x^{16} + a_{17} x^{17} + a_{18} x^{18} + a_{19} x^{19} + a_{20} x^{20}$$
`;
const SCRIPT = [{ on: "Show the math", emit: [{ kind: "text", text: REPLY }] }];

const rows = [];
const row = (name, pass, observed) => {
  rows.push({ name, pass, observed });
  if (!pass && STRICT) process.exitCode = 1;
  console.log(`${STRICT ? (pass ? "PASS" : "FAIL") : "INFO"} ${name} ${JSON.stringify(observed)}`);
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

const scratch = fs.mkdtempSync(path.join(os.tmpdir(), "realm-session-math-script-"));
const scriptFile = path.join(scratch, "script.json");
fs.writeFileSync(scriptFile, JSON.stringify(SCRIPT));
const fakeHome = fs.mkdtempSync(path.join(os.tmpdir(), "realm-session-math-home-"));

const W = 1440, H = 900;
const app = await launchLiveApp({
  name: "session-math", inspect: true, timeoutMs: 60_000,
  args: ["--disable-renderer-backgrounding", "--disable-background-timer-throttling", "--disable-backgrounding-occluded-windows"],
  env: { HOME: fakeHome, REALM_FAKE_STANDS_IN: "claude,codex", REALM_FAKE_SCRIPT: scriptFile },
});
console.log("PORTS", JSON.stringify(app.ports));
const { page, main } = app;
const ev = (expr) => page.eval(expr);
const js = JSON.stringify;

/** Stills are posted: any address reads as the stub's, a Mac's owner comes off its name, and the greeting's name is a stand-in. */
const stub = () => ev(`(() => { const w = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
  for (let n; (n = w.nextNode());) n.nodeValue = n.nodeValue.replace(/[\\w.+-]+@[\\w-]+(?:\\.[\\w-]+)+/g, "ada@example.com").replace(/^[^\\n]*?[\\u2019']s (.*?Mac(?:Book)?(?: Pro| Air)?)/, "MacBook Pro")
    .replace(/\\/Users\\/[^/\\s]+/g, "/Users/ada").replace(/\\/home\\/[^/\\s]+/g, "/Users/ada");
  for (const em of document.querySelectorAll(".hero-greeting em")) em.textContent = "Ada";
  return true; })()`);

/** The window's material is not in the DOM, so the root is painted a plain ground for the capture. */
async function shot(name) {
  await ev(`(() => { const r = document.documentElement; r.style.background = r.dataset.mode === "light" ? "#e9e9ec" : "#17181b"; return true; })()`);
  await stub();
  const file = path.join(OUT, `${TAG}-${name}.png`);
  const { data } = await page.send("Page.captureScreenshot", { format: "png" });
  fs.writeFileSync(file, Buffer.from(data, "base64"));
  await ev(`(() => { document.documentElement.style.background = ""; return true; })()`);
  console.log(`SHOT ${file}`);
}

async function emulate() {
  await page.send("Emulation.setFocusEmulationEnabled", { enabled: true });
  await page.send("Emulation.setDeviceMetricsOverride", { width: W, height: H, deviceScaleFactor: 1, mobile: false });
  await page.send("Emulation.setEmulatedMedia", { features: [{ name: "prefers-reduced-transparency", value: "no-preference" }] });
  await ev(`(() => { const root = document.documentElement; root.removeAttribute("data-window-inactive");
    new MutationObserver(() => root.hasAttribute("data-window-inactive") && root.removeAttribute("data-window-inactive")).observe(root, { attributes: true }); return true; })()`);
}

const REPLY_MD = `[...document.querySelectorAll(".transcript .md")].find((m) => m.textContent.includes("Each shape in one reply"))`;
const READ = `(() => {
  const md = ${REPLY_MD}; if (!md) return null;
  const transcript = md.closest(".transcript");
  const paras = [...md.querySelectorAll("p")];
  const para = (start) => paras.find((p) => p.textContent.startsWith(start));
  const long = [...md.querySelectorAll(".math-display")].at(-1);
  return {
    katex: md.querySelectorAll(".katex").length,
    display: md.querySelectorAll(".math-display .katex-display").length,
    inParagraph: md.querySelectorAll("p .math-display .katex-display").length,
    raw: md.querySelectorAll(".math-raw").length,
    pending: md.querySelectorAll(".math-pending").length,
    codeBlocks: [...md.querySelectorAll("pre code")].map((c) => c.className),
    // KaTeX keeps each formula's TeX in a MathML annotation, so the drawn formulas and code come out first.
    sourceLeft: (() => { const c = md.cloneNode(true); c.querySelectorAll(".katex, pre, code").forEach((e) => e.remove());
      return ["$$", "\\\\[", "\\\\begin{align}"].filter((s) => c.textContent.includes(s)); })(),
    guards: para("Left as text")?.textContent ?? null,
    sentence: para("So ")?.textContent.replace(/\\s+/g, " ").slice(-28) ?? null,
    long: long ? { scrollWidth: long.scrollWidth, clientWidth: long.clientWidth, overflowX: getComputedStyle(long).overflowX } : null,
    transcript: transcript ? { scrollWidth: transcript.scrollWidth, clientWidth: transcript.clientWidth } : null,
    ink: { text: getComputedStyle(md).color, formula: md.querySelector(".katex") ? getComputedStyle(md.querySelector(".katex")).color : null },
  };
})()`;

try {
  await emulate();
  await main.eval(`require("electron").BrowserWindow.getAllWindows()[0].setSize(${W}, ${H})`);
  await setupLiveSpace(page, "Atlas");
  const api = rpc(app.ports.server, await daemonToken(app.home));
  await api.ready;

  const LOOK = { "ui.themeName.light": "one", "ui.themeName.dark": "rosepine", "ui.background": "rain-boulevard", "ui.groundAlpha": 55, "ui.paneAlpha": 0,
    "ui.backgroundOriginal": false, "ui.lowPower": false, "ui.fonts": { ui: "system", uiWeight: "medium", code: "bundled" }, "ui.sidebarWidth": 280,
    "ui.caret": { shape: "line", animation: "expand", glide: true, colour: "accent" } };
  for (const [key, value] of Object.entries(LOOK)) await api.call("settings.set", { key, value });

  const [space] = await api.call("spaces.list", {});
  const { session } = await api.call("sessions.create", { spaceId: space.id, agentKind: "claude", model: "claude-opus-5-5", permissionMode: "default", title: "Typeset the formulas" });
  await api.call("sessions.send", { id: session.id, text: "Show the math", attachments: [], mentions: [] });
  await until(async () => (await api.call("sessions.get", { id: session.id })).status === "idle", 30_000, "the reply");

  await page.send("Page.reload", {});
  await until(() => ev(`!!document.querySelector('.app')`), 30_000, "the app after a reload");
  await emulate();
  const ROW = `[...document.querySelectorAll('.item-list .item-row')].find((b) => b.textContent.includes("Typeset the formulas"))`;
  await until(() => ev(`!!${ROW}`), 20_000, "the session's row");
  await ev(`(() => { ${ROW}.click(); return true; })()`);
  await until(() => ev(`!!${REPLY_MD}`), 20_000, "the reply in the transcript");
  await until(() => ev(`!!document.querySelector('canvas.hero-backdrop[data-wall][data-drawn]:not([hidden])')`), 20_000, "the wall").catch(() => row("the wall is drawn", false, {}));
  // KaTeX loads after boot; the prose renders again when it lands. A sticky math-pending fails here.
  const loaded = await until(() => ev(`(() => { const m = ${READ}; return m && m.katex > 0 && m.pending === 0 ? m : null; })()`), 15_000, "KaTeX").catch(() => null);
  row("the KaTeX chunk loads in the built app: no formula is left pending", !!loaded, loaded && { katex: loaded.katex, pending: loaded.pending });

  const PASSES = [["light", "one"], ["dark", "rosepine"], ["dark", "catppuccin"]];
  for (const [mode, theme] of PASSES) {
    if (mode === "dark") await api.call("settings.set", { key: "ui.themeName.dark", value: theme });
    await api.call("settings.set", { key: "ui.theme", value: mode });
    await until(() => ev(`document.documentElement.dataset.mode === ${js(mode)}`), 10_000, `${mode} mode`);
    if (mode === "dark") await until(() => ev(`document.documentElement.dataset.theme === ${js(theme)}`), 10_000, theme).catch(() => {});
    await sleep(1000);
    const L = `${mode}-${theme}`;
    const m = await ev(READ);
    // Inline: none. Display: 2 `$$` and 2 `\[` in sentences, the environment, the fence and the long one.
    row(`${L}: every formula is drawn, none raw or pending`, m.display === 7 && m.raw === 0 && m.pending === 0, { katex: m.katex, display: m.display, raw: m.raw, pending: m.pending });
    row(`${L}: the four written inside a sentence keep their paragraph`, m.inParagraph === 4, m.inParagraph);
    row(`${L}: no TeX source is left outside code`, m.sourceLeft.length === 0, m.sourceLeft);
    row(`${L}: \\[…\\] in a sentence keeps the text after it`, m.sentence === "holds inside a sentence too.", m.sentence);
    row(`${L}: prices, a shell variable, \\[1\\], \\[sic\\], \\$ and a code span stay text`,
      m.guards === "Left as text: it costs $5 and sells for $9, a range of $5-$10, echo $HOME, a citation [1] and an aside [sic], an escaped $x$, and \\begin{align}a\\end{align} in a code span.", m.guards);
    row(`${L}: a latex fence stays code`, m.codeBlocks.some((c) => c.includes("language-latex")) && !m.codeBlocks.some((c) => c.includes("language-math")), m.codeBlocks);
    row(`${L}: the long formula scrolls inside its row and the transcript does not widen`,
      !!m.long && m.long.scrollWidth > m.long.clientWidth && m.long.overflowX === "auto" && m.transcript.scrollWidth <= m.transcript.clientWidth, { long: m.long, transcript: m.transcript });
    row(`${L}: a formula wears the text's colour`, m.ink.formula === m.ink.text, m.ink);

    await ev(`(() => { const md = ${REPLY_MD}; md.querySelectorAll(".math-display").forEach((d) => { d.scrollLeft = 0; }); md.scrollIntoView({ block: "start" }); return true; })()`);
    await sleep(400);
    await shot(`${L}-cases`);
    await ev(`(() => { [...${REPLY_MD}.querySelectorAll("p")].find((p) => p.textContent.startsWith("A bare environment")).scrollIntoView({ block: "start" }); return true; })()`);
    await sleep(400);
    await shot(`${L}-blocks`);
    await ev(`(() => { const md = ${REPLY_MD}; const long = [...md.querySelectorAll(".math-display")].at(-1) ?? [...md.querySelectorAll("p")].at(-1);
      long.scrollIntoView({ block: "center" }); if (long.classList.contains("math-display")) long.scrollLeft = long.scrollWidth; return true; })()`);
    await sleep(400);
    await shot(`${L}-long-scrolled`);
  }
  api.close();
} catch (err) {
  row("the check ran to the end", false, String(err?.stack ?? err));
  await stub().catch(() => {});
  await page.send("Page.captureScreenshot", { format: "png" }).then(({ data }) => fs.writeFileSync(path.join(OUT, `${TAG}-failure.png`), Buffer.from(data, "base64"))).catch(() => {});
  process.exitCode = 1;
} finally {
  await app.stop();
  fs.rmSync(scratch, { recursive: true, force: true });
  fs.rmSync(fakeHome, { recursive: true, force: true });
}
