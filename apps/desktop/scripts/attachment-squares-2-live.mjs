/**
 * Captures for the attachment squares outside the session prompter (3.1, slice 2): a queued message,
 * the quick chat and the review's prompter.
 *
 *   pnpm build && LIVE_TAG=after LIVE_OUT_DIR=<dir> LIVE_STUBS=<dir of stub files> node apps/desktop/scripts/attachment-squares-2-live.mjs
 *
 * Boots the built app quietly on a scratch HOME with the scripted agent and a fake gh (the code review
 * fixture, so nothing reaches GitHub), applies the owner's look (Rosé Pine dark and One light over
 * rain-boulevard), and for each face captures: a message queued behind a long turn with a picture, a
 * PDF and a code file; the quick chat with three files; the review prompter with three files. It logs
 * rows rather than asserting the new design, so the same script completes on the before build.
 */
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { launchLiveApp, repoRoot, sleep, until } from "./lib/live-app.mjs";
import { daemonToken, tokenProtocols } from "./lib/daemon-token.mjs";
import { setupLiveSpace } from "./lib/onboarding.mjs";
import { buildFixture } from "../../server/scripts/fixtures/code-review-fixture.mjs";

const TAG = process.env.LIVE_TAG ?? "after";
const OUT = process.env.LIVE_OUT_DIR ?? path.join(os.tmpdir(), "realm-attachment-squares-2-live");
const STUBS = process.env.LIVE_STUBS;
if (!STUBS || !fs.existsSync(STUBS)) throw new Error("LIVE_STUBS must name the folder of stub files");
fs.mkdirSync(OUT, { recursive: true });

const head = (() => { try { return execFileSync("git", ["rev-parse", "HEAD"], { cwd: repoRoot, encoding: "utf8" }).trim(); } catch { return null; } })();
const rows = [];
const row = (name, pass, observed) => {
  rows.push({ name, pass, observed });
  console.log(`${pass ? "PASS" : "NOTE"} ${name} ${JSON.stringify(observed)}`);
  fs.writeFileSync(path.join(OUT, `${TAG}-results.json`), JSON.stringify({ head, rows }, null, 2));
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

const W = 1440, H = 900;
const scratch = fs.mkdtempSync(path.join(os.tmpdir(), "realm-attachment-squares-2-"));
const fakeHome = path.join(scratch, "home");
fs.mkdirSync(fakeHome);

// A turn that runs for minutes, for messages to queue behind.
const LONG_TURN = "Work through the refactor step by step.";
const fakeScript = path.join(scratch, "fake-script.json");
const words = Array.from({ length: 400 }, (_, i) => `step${i}`).join(" ");
fs.writeFileSync(fakeScript, JSON.stringify([{ on: LONG_TURN, emit: [{ kind: "text", paceMs: 2000, text: `Working through the refactor. ${words}` }] }]));

// The fake gh, signed in, answering from the code review fixture.
const ghDir = path.join(scratch, "gh");
fs.mkdirSync(ghDir);
const fixturePath = path.join(ghDir, "fixture.json");
fs.writeFileSync(fixturePath, JSON.stringify({ ...buildFixture(), auth: "ready" }));
const ghBin = path.join(ghDir, "gh");
fs.writeFileSync(ghBin, `#!/bin/sh\nFAKE_GH_FIXTURE='${fixturePath}' FAKE_GH_LOG='${path.join(ghDir, "calls.jsonl")}' exec '${process.execPath}' '${path.join(repoRoot, "apps/server/scripts/fixtures/fake-gh.mjs")}' "$@"\n`);
fs.chmodSync(ghBin, 0o755);

const app = await launchLiveApp({
  name: "attachment-squares-2", inspect: true, timeoutMs: 60_000,
  args: ["--disable-renderer-backgrounding", "--disable-background-timer-throttling", "--disable-backgrounding-occluded-windows"],
  env: { HOME: fakeHome, REALM_FAKE_STANDS_IN: "claude,codex", REALM_FAKE_SCRIPT: fakeScript, REALM_GH_BIN: ghBin },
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
  for (const em of document.querySelectorAll(".hero-greeting em")) em.textContent = "Ada";
  return true; })()`);

async function emulate() {
  await page.send("Emulation.setFocusEmulationEnabled", { enabled: true });
  await page.send("Emulation.setDeviceMetricsOverride", { width: W, height: H, deviceScaleFactor: 2, mobile: false });
  await page.send("Emulation.setEmulatedMedia", { features: [{ name: "prefers-reduced-transparency", value: "no-preference" }] });
  await ev(`(() => { const h = document.documentElement; h.removeAttribute('data-window-inactive');
    new MutationObserver(() => h.hasAttribute('data-window-inactive') && h.removeAttribute('data-window-inactive')).observe(h, { attributes: true }); return true; })()`);
}

const clipOf = (selector, pad = 24) => ev(`(() => { const e = [...document.querySelectorAll(${js(selector)})].find((x) => x.checkVisibility()); if (!e) return null;
  const b = e.getBoundingClientRect(); const p = ${pad};
  return { x: Math.max(0, b.x - p), y: Math.max(0, b.y - p), width: b.width + 2 * p, height: b.height + 2 * p }; })()`);

async function shot(file, clip) {
  await ev(`(() => { const r = document.documentElement; r.style.background = r.dataset.mode === "light" ? "#e9e9ec" : "#17181b"; return true; })()`);
  await stub();
  await app.screenshot(path.join(OUT, file), clip ?? undefined);
  await ev(`(() => { document.documentElement.style.background = ""; return true; })()`);
  console.log(`SHOT ${file}`);
}

const stubPath = (name) => path.join(STUBS, name);
const mimes = { png: "image/png", pdf: "application/pdf", ts: "text/plain" };
const THREE = ["roadmap.png", "report.pdf", "server-configuration.ts"];

/** What a surface draws for its files, for the log. */
const describe = (scope) => ev(`(() => [...document.querySelectorAll(${js(`${scope} .attach-tile, ${scope} .attachment-chip`)})].filter((t) => t.checkVisibility())
  .map((t) => { const b = t.getBoundingClientRect(); return { cls: t.className, w: Math.round(b.width), h: Math.round(b.height), thumb: !!t.querySelector('img'), text: t.textContent.trim().slice(0, 30) }; }))()`);

async function attachTo(slot, names) {
  await ev(`(() => { const s = ${STORE}; s.setState({ pendingAttachments: { ...s.getState().pendingAttachments, ${js(slot)}: [] } }); return true; })()`);
  await sleep(300);
  await ev(`(async () => { await ${STORE}.getState().attachPaths(${js(slot)}, ${js(names.map(stubPath))}); return true; })()`);
  await sleep(3000); // thumbnails come from main (nativeImage, QuickLook)
  await page.send("Input.dispatchMouseEvent", { type: "mouseMoved", x: 5, y: 5 });
  await sleep(300);
}

try {
  await emulate();
  await main.eval(`require("electron").BrowserWindow.getAllWindows()[0].setSize(${W}, ${H})`);
  await setupLiveSpace(page, "Atlas");
  const api = rpc(app.ports.server, await daemonToken(app.home));
  await api.ready;
  const LOOK = { "ui.themeName.light": "one", "ui.themeName.dark": "rosepine", "ui.background": "rain-boulevard", "ui.groundAlpha": 55, "ui.paneAlpha": 0,
    "ui.backgroundOriginal": false, "ui.lowPower": false, "ui.fonts": { ui: "system", uiWeight: "medium", code: "bundled" }, "ui.sidebarWidth": 280,
    "ui.caret": { shape: "line", animation: "expand", glide: true, colour: "accent" }, "ui.lastAgentKind": "claude" };
  for (const [key, value] of Object.entries(LOOK)) await api.call("settings.set", { key, value });
  await page.send("Page.reload", {});
  await sleep(1500);
  await until(() => ev(`!!document.querySelector("textarea") && !document.querySelector(".onboarding")`), 30_000, "the window after a reload");
  await emulate();
  await ev(`window.realm.motion.set("off")`).catch(() => {});
  await ev(`(() => { for (const b of document.querySelectorAll('.whats-new button[aria-label^="Close"], .whats-new .btn')) { b.click(); break; } return true; })()`);

  // A session running a long turn, and a message queued behind it with three files.
  const [space] = await api.call("spaces.list", {});
  const { session } = await api.call("sessions.create", { spaceId: space.id, agentKind: "claude", model: "claude-opus-5-5", title: "Q4 planning", permissionMode: "default" });
  await until(() => ev(`[...document.querySelectorAll('.item-list .item-row')].some((b) => b.textContent.includes("Q4 planning"))`), 20_000, "the session's row");
  await ev(`(() => { [...document.querySelectorAll('.item-list .item-row')].find((b) => b.textContent.includes("Q4 planning")).click(); return true; })()`);
  await sleep(800);
  await api.call("sessions.send", { id: session.id, text: LONG_TURN, attachments: [], mentions: [] });
  await until(() => ev(`!!document.querySelector('.session-pane .composer-send[data-state="stop"]')`), 20_000, "the long turn running");
  const wire = THREE.map((f) => ({ path: stubPath(f), mime: mimes[f.split(".").pop()] }));
  await api.call("sessions.send", { id: session.id, text: "Then fold these into the plan.", attachments: wire, mentions: [], delivery: "queue" });
  await until(() => ev(`!!document.querySelector('.session-pane .prompter-stack')`), 10_000, "the queued message");

  const passes = [["dark", "rosepine"], ["light", "one"]];
  for (const [mode, theme] of passes) {
    await api.call("settings.set", { key: "ui.theme", value: mode });
    await until(() => ev(`document.documentElement.dataset.mode === ${js(mode)}`), 10_000, `${mode} mode`);
    await sleep(1500);
    const name = (surface) => `${TAG}-${mode}-${theme}-${surface}.png`;

    // The queue: unfolded, so its row and the files going with it show.
    await ev(`(() => { document.querySelector('.session-pane .prompter-stack-line')?.click(); return true; })()`);
    await sleep(3000);
    row(`${mode}: a queued message's files`, true, await describe(".session-pane .composer-queue-item"));
    await shot(name("queue"), await clipOf(".session-pane .composer-dock, .session-pane .composer", 28) ?? await clipOf(".session-pane .composer"));
    await ev(`(() => { document.querySelector('.session-pane .prompter-stack-line')?.click(); return true; })()`);
    await sleep(600);
  }

  // The quick chat, with three files.
  await ev(`(async () => { await ${STORE}.getState().openQuickChat(); return true; })()`).catch((e) => row("openQuickChat", false, String(e)));
  const quick = await until(() => ev(`!!document.querySelector('.quick-chat .composer') || null`), 20_000, "quick chat").catch(() => false);
  if (quick) {
    await sleep(800);
    const sid = await ev(`${STORE}.getState().quickChat?.sessionId`);
    await attachTo(sid, THREE);
    for (const [mode, theme] of passes) {
      await api.call("settings.set", { key: "ui.theme", value: mode });
      await until(() => ev(`document.documentElement.dataset.mode === ${js(mode)}`), 10_000, `${mode} mode`);
      await sleep(1500);
      row(`${mode}: the quick chat's files`, true, await describe(".quick-chat"));
      await shot(`${TAG}-${mode}-${theme}-quick-chat.png`, await clipOf(".quick-chat", 24));
    }
    await ev(`(() => { const s = ${STORE}; s.setState({ pendingAttachments: { ...s.getState().pendingAttachments, ${js(sid)}: [] } }); return true; })()`);
    await sleep(300);
    await ev(`(() => { document.querySelector('.quick-chat [aria-label^="Close"]')?.click(); return true; })()`);
    await sleep(800);
  } else row("the quick chat opened", false, {});

  // The review's prompter, on a fixture pull request, with three files.
  await ev(`(() => { const b = [...document.querySelectorAll('.app-rail [aria-label]')].find((x) => x.getAttribute('aria-label') === 'Changes'); if (b && b.getAttribute('aria-pressed') !== 'true') b.click(); return true; })()`);
  const listed = await until(() => ev(`document.querySelectorAll('.cr-row').length > 0 || null`), 20_000, "the pull requests").catch(() => false);
  if (listed) {
    await ev(`(() => { const r = [...document.querySelectorAll('.cr-row')].find((x) => x.textContent.includes("Stream the tokenizer")) ?? document.querySelector('.cr-row'); r.click(); return true; })()`);
    await until(() => ev(`!!document.querySelector('.cr-ask .composer') || null`), 15_000, "the review prompter");
    await sleep(800);
    await attachTo("code-review", THREE);
    for (const [mode, theme] of passes) {
      await api.call("settings.set", { key: "ui.theme", value: mode });
      await until(() => ev(`document.documentElement.dataset.mode === ${js(mode)}`), 10_000, `${mode} mode`);
      await sleep(1500);
      row(`${mode}: the review prompter's files`, true, await describe(".cr-ask"));
      await shot(`${TAG}-${mode}-${theme}-review-ask.png`, await clipOf(".cr-ask", 24));
    }
  } else row("the review page listed the fixture", false, {});
  api.close();
} catch (err) {
  row("the run reached its end", false, String(err?.stack ?? err));
  await app.screenshot(path.join(OUT, `${TAG}-failure.png`)).catch(() => {});
  process.exitCode = 1;
} finally {
  await app.stop();
  fs.rmSync(scratch, { recursive: true, force: true });
}
