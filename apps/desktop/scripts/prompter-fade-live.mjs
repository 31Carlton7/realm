/**
 * Live check for the hero prompter's stacking order (run with: node apps/desktop/scripts/prompter-fade-live.mjs)
 *
 * Boots the REAL app on a scratch REALM_HOME and proves two things a jsdom test cannot see.
 *
 * First, real compositing: the transcript's dissolve must never reach the prompter.
 *
 * Second, the page zoom (§ at the end). `--prompter-w` multiplies by `--zoom` so the column gives up
 * more width than ⌘− already takes from it, and every link in that chain is outside the suite —
 * `webFrame.getZoomFactor()` through the preload, a `resize` that Chromium fires for a zoom change
 * and documents nowhere, and a `clamp()` no jsdom computes. The zoom is applied the way the View
 * menu applies it (`webContents.setZoomFactor`), from the wrapper below.
 *
 * The bug it pins has been the same bug twice, through two different mechanisms. It was a blur band
 * on layer 1 and a hero `transform` that trapped the dock's z-index below it, which blurred a
 * horizontal stripe across the middle of the hero card. The dissolve is a mask on the scroller now,
 * and stacking has nothing to do with it — but the same damage is one selector away, because a mask
 * on `.transcript-wrap` instead of `.transcript` would take the dock with it, and the wrapper is
 * where a tidying hand would put it.
 *
 * How it is proven: the card's own pixels, with the dissolve where it belongs and then with it
 * moved up one element. The mask must be on the box that holds ONLY the scrolling text, so the card
 * reads identically either way; under the mutant its lower half fades into the pane.
 *
 * Ports: env-overridable. Touches only a scratch dir; kills only the process it started.
 */
import { connect } from "node:net";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { spawnLiveElectron } from "./lib/live-app.mjs";
import { daemonToken, tokenProtocols } from "./lib/daemon-token.mjs";
import { openFakeSession, setupLiveSpace } from "./lib/onboarding.mjs";

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../..");
const CDP_PORT = Number(process.env.LIVE_CDP_PORT ?? 9336), SERVER_PORT = Number(process.env.LIVE_SERVER_PORT ?? 8902);
const scratch = fs.mkdtempSync(path.join(os.tmpdir(), "realm-fade-live-"));
const results = {};
let electron = null;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function portFree(port) {
  return new Promise((resolve) => {
    const s = connect({ port, host: "127.0.0.1" });
    s.once("connect", () => { s.destroy(); resolve(false); });
    s.once("error", () => resolve(true));
  });
}

async function until(fn, ms, tag) {
  const t0 = Date.now();
  for (;;) {
    const v = await fn();
    if (v) return v;
    if (Date.now() - t0 > ms) throw new Error(`timeout:${tag}`);
    await sleep(150);
  }
}

function cdp(wsUrl) {
  const ws = new WebSocket(wsUrl);
  let id = 0;
  const pending = new Map();
  const events = [];
  const ready = new Promise((res) => ws.addEventListener("open", res));
  ws.addEventListener("message", (m) => {
    const msg = JSON.parse(m.data);
    if (msg.id !== undefined) pending.get(msg.id)?.(msg);
    else if (msg.method === "Runtime.consoleAPICalled" && msg.params.type === "error") {
      events.push(msg.params.args.map((a) => a.value ?? a.description ?? "").join(" "));
    }
  });
  return {
    ready, events,
    send: (method, params) => new Promise((res, rej) => {
      const i = ++id;
      pending.set(i, (msg) => (msg.error ? rej(new Error(msg.error.message)) : res(msg.result)));
      ws.send(JSON.stringify({ id: i, method, params }));
    }),
    close: () => ws.close(),
  };
}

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

const HELPERS = `
window.__live = window.__live ?? {
  setInput(el, value) {
    const proto = el instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
    const set = Object.getOwnPropertyDescriptor(proto, "value").set;
    set.call(el, value); el.dispatchEvent(new Event("input", { bubbles: true }));
  },
};
void 0`;

async function evalIn(c, expr) {
  const r = await c.send("Runtime.evaluate", { expression: HELPERS + ";\n" + expr, awaitPromise: true, returnByValue: true });
  if (r.exceptionDetails) throw new Error(`page exception: ${r.exceptionDetails.exception?.description ?? r.exceptionDetails.text}`);
  return r.result.value;
}

const check = (name, cond, detail) => {
  results[name] = { pass: !!cond, ...(detail !== undefined ? { detail } : {}) };
  if (!cond) process.exitCode = 1;
  console.log(`${cond ? "PASS" : "FAIL"} ${name}${detail !== undefined ? " " + JSON.stringify(detail) : ""}`);
};

/** Long enough that the card grows tall and its middle sits inside the fade band's 68px. */
const DRAFT = Array.from({ length: 9 }, (_, i) =>
  `Line ${i + 1}: the prompter's text must stay sharp all the way down the card, with no blurred band cutting across it.`).join("\n");

async function shot(c, clip) {
  const r = await c.send("Page.captureScreenshot", { format: "png", clip: { ...clip, scale: 1 } });
  return { data: r.data, hash: crypto.createHash("sha256").update(r.data).digest("hex").slice(0, 16) };
}

async function main() {
  for (const p of [CDP_PORT, SERVER_PORT]) {
    if (!(await portFree(p))) throw new Error(`port ${p} is in use — refusing to run`);
  }

  const wrapper = path.join(scratch, "wrapper.mjs");
  /* The wrapper watches a file for a zoom factor and applies it to every window. `setZoomFactor` is
     exactly what the View menu's zoomIn/zoomOut roles call, and it is only reachable from MAIN —
     CDP has no page-zoom command, and the renderer is given no setter. */
  const zoomFile = path.join(scratch, "zoom");
  fs.writeFileSync(wrapper, [
    'import { app, BrowserWindow } from "electron";',
    "import fs from \"node:fs\";",
    'app.setPath("userData", process.env.LIVE_USER_DATA);',
    "await import(process.env.LIVE_MAIN);",
    "let applied = null, sized = false;",
    "setInterval(() => {",
    "  const first = BrowserWindow.getAllWindows()[0];",
    "  if (first && !sized) { sized = true; first.setSize(1600, 900); }",
    "  const want = fs.readFileSync(process.env.LIVE_ZOOM_FILE, \"utf8\").trim();",
    "  if (!want || want === applied) return;",
    "  applied = want;",
    "  for (const w of BrowserWindow.getAllWindows()) w.webContents.setZoomFactor(Number(want));",
    "}, 200);",
  ].join("\n"));
  fs.writeFileSync(zoomFile, "");
  electron = spawnLiveElectron([wrapper], {
    env: {
      ...process.env,
      REALM_HOME: path.join(scratch, "home"),
      REALM_PORT: String(SERVER_PORT),
      REALM_DEVTOOLS_PORT: String(CDP_PORT),
      REALM_SERVER_ENTRY: path.join(repoRoot, "apps/server/dist/main.js"),
      LIVE_USER_DATA: path.join(scratch, "userData"),
      LIVE_MAIN: path.join(repoRoot, "apps/desktop/out/main/index.js"),
      LIVE_ZOOM_FILE: zoomFile,
      REALM_ENABLE_FAKE_AGENT: "1",
    },
    stdio: ["ignore", "pipe", "pipe"],
  });
  electron.stderr.on("data", () => {}); electron.stdout.on("data", () => {});

  const targets = () => fetch(`http://127.0.0.1:${CDP_PORT}/json/list`).then((r) => r.json()).catch(() => []);
  const rendererTarget = await until(async () => (await targets()).find((t) => t.type === "page" && t.url.startsWith("file://")), 30000, "renderer target");
  const c = cdp(rendererTarget.webSocketDebuggerUrl);
  await c.ready;
  await c.send("Runtime.enable");
  await c.send("Page.enable");

  await setupLiveSpace({ eval: (e) => evalIn(c, e) }, "Live");
  await until(() => evalIn(c, `!!document.querySelector('.composer')`), 20000, "composer");

  // The narrow, short viewport from the bug report: it trips the hero clamp, which pins the card
  // near the pane top so the fade band crosses its MIDDLE rather than clipping its last few pixels.
  await c.send("Emulation.setDeviceMetricsOverride", { width: 900, height: 700, deviceScaleFactor: 1, mobile: false });
  await sleep(500);

  // The hero state is the one that transforms the dock — assert we are actually in it.
  const hero = await evalIn(c, `document.querySelector('.session-pane')?.dataset.composer`);
  check("the empty session shows the hero prompter", hero === "hero", { state: hero });

  await evalIn(c, `(() => { __live.setInput(document.querySelector('.composer-input'), ${JSON.stringify(DRAFT)}); return true; })()`);
  /* The picture behind the card moves and the card lets it through, so two shots of one card differ by
     whatever drifted under it. Reduce Motion holds the picture still. */
  await c.send("Emulation.setEmulatedMedia", { features: [{ name: "prefers-reduced-motion", value: "reduce" }] });
  await sleep(1500); // the loop hands over to its still, and the dock's 320ms transition ends

  /* Geometry: the dissolve's bottom ramp really does reach up into the card, so the comparison below
     is not vacuous. The ramp is the last `--fade-h` of the scroller, and the card floats over it. */
  const geo = await evalIn(c, `(() => {
    const card = document.querySelector('.composer').getBoundingClientRect();
    const sc = document.querySelector('.transcript');
    const s = sc.getBoundingClientRect();
    const depth = parseFloat(getComputedStyle(sc).getPropertyValue('--fade-h')) || 68;
    return { card: { top: Math.round(card.top), bottom: Math.round(card.bottom),
                     left: Math.round(card.left), right: Math.round(card.right) },
             ramp: { top: Math.round(s.bottom - depth), bottom: Math.round(s.bottom) },
             onScroller: getComputedStyle(sc).maskImage !== 'none',
             maskedAncestors: (() => {
               const out = [];
               for (let el = document.querySelector('.composer'); el; el = el.parentElement) {
                 if (getComputedStyle(el).maskImage !== 'none') out.push(el.className || el.tagName);
               }
               return out;
             })() };
  })()`);
  /* The guarantee, stated where it actually lives: the card is not a descendant of ANY masked box.
     That is structural rather than a matter of layer order — a mask applies to everything the
     element paints, so the only way the prompter survives is by not being inside one. */
  check("the dissolve is on the scroller, and no ancestor of the prompter carries a mask",
    geo.onScroller && geo.maskedAncestors.length === 0, { onScroller: geo.onScroller, masked: geo.maskedAncestors });
  /* In the hero the card floats mid-pane over an empty transcript, so the scroller's own bottom ramp
     lies below it (`geo.ramp`) and cannot reach it. What can is the mutant's ramp, which is drawn from
     the pane's box, so that is what has to reach the card for the measure below to mean something. */
  const pane = await evalIn(c, `(() => { const r = document.querySelector('.session-pane').getBoundingClientRect(); return { top: Math.round(r.top), height: Math.round(r.height) }; })()`);
  const mutantRamp = { top: pane.top + 0.2 * pane.height, bottom: pane.top + 0.7 * pane.height };
  check("the mutant's ramp reaches the card (so the measure below means something)",
    mutantRamp.top < geo.card.bottom && mutantRamp.bottom > geo.card.top, { ...geo, mutantRamp });

  /* The measure: the card's own mean luminance. A mask takes ALPHA, so a card caught inside one
     fades toward the pane behind it — which moves the mean, while leaving every edge as sharp as it
     was. (Sharpness is what the blur version of this bug moved; it is the wrong property now, and
     reading it would pass straight through the mutant.) */
  const MEAN = (shotB64, card) => `(async () => {
    const img = new Image();
    img.src = "data:image/png;base64," + ${JSON.stringify(shotB64)};
    await img.decode();
    const cv = document.createElement("canvas");
    cv.width = img.width; cv.height = img.height;
    cv.getContext("2d").drawImage(img, 0, 0);
    const px = cv.getContext("2d").getImageData(0, 0, cv.width, cv.height).data;
    const card = ${JSON.stringify(card)};
    let sum = 0, n = 0;
    for (let y = card.top + 4; y < card.bottom - 4; y++) {
      for (let x = card.left + 10; x < card.right - 10; x++) {
        const i = (y * cv.width + x) * 4;
        sum += 0.299 * px[i] + 0.587 * px[i + 1] + 0.114 * px[i + 2];
        n++;
      }
    }
    return sum / n;
  })()`;

  const shotOf = async () => (await c.send("Page.captureScreenshot", { format: "png" })).data;
  const fixedShot = await shotOf();
  const fixed = await evalIn(c, MEAN(fixedShot, geo.card));

  /* The reference for "untouched": the same card with every mask outside it switched off (the card's own
     field dissolves its long draft, which is no business of the transcript's). Which way a
     fade moves the mean depends on whether the card is lighter or darker than the ground it fades
     into, so the card is compared with itself, not with a guess at the ground. */
  await evalIn(c, `(() => { const st = document.createElement('style'); st.id = 'no-masks';
    st.textContent = ':not(.composer, .composer *) { mask-image: none !important; -webkit-mask-image: none !important; }';
    document.head.appendChild(st); return true; })()`);
  await sleep(350);
  const bareShot = await shotOf();
  const bare = await evalIn(c, MEAN(bareShot, geo.card));
  await evalIn(c, `(() => { document.getElementById('no-masks').remove(); return true; })()`);
  await sleep(350);

  /* The mutant: put the mask on the box that holds BOTH — the pane itself. `.transcript-wrap` was
     tried here first and could not reproduce anything, which is the finding rather than a failed
     mutant: the dock is the wrapper's sibling, so the nearest element a dissolve could be moved to
     and still reach the card is the pane. That is how far away this bug now is. */
  await evalIn(c, `(() => {
    const st = document.createElement('style'); st.id = 'mutant-mask';
    // The ramp has to REACH the card, which floats near the middle of the pane in the hero state —
    // a mask over the pane's last 160px is below it and changes nothing, which is not a mutant.
    st.textContent = '.session-pane { mask-image: linear-gradient(to bottom, #000 20%, transparent 70%); }';
    document.head.appendChild(st); return true; })()`);
  await sleep(350);
  const brokenShot = await shotOf();
  const broken = await evalIn(c, MEAN(brokenShot, geo.card));
  await evalIn(c, `(() => { document.getElementById('mutant-mask').remove(); return true; })()`);

  check("the mutant reproduces the bug (a mask on the pane ⇒ the card fades into it)",
    Math.abs(broken - fixed) > 2, { fixed: +fixed.toFixed(2), broken: +broken.toFixed(2) });
  check("with the dissolve where it belongs, the card is untouched by it",
    Math.abs(fixed - bare) < 1, { fixed: +fixed.toFixed(2), withoutMasks: +bare.toFixed(2), broken: +broken.toFixed(2) });

  for (const [tag, data] of [["fixed", fixedShot], ["bare", bareShot], ["broken", brokenShot]]) {
    const out = path.join(process.env.LIVE_OUT ?? os.tmpdir(), `realm-prompter-fade-${tag}.png`);
    fs.writeFileSync(out, Buffer.from(data, "base64"));
    console.log(`SCREENSHOT ${tag} ${out}`);
  }

  // ── The prompter's column against the page zoom ──────────────────────────
  /* The metrics override has to go first: it pins the viewport in CSS pixels, and a pinned viewport
     is one that does not change when the zoom does — which is the very event this section is about. */
  await c.send("Emulation.clearDeviceMetricsOverride");
  await c.send("Emulation.setEmulatedMedia", { features: [] });
  await sleep(400);

  /* First run's Ready frame sets its own `--prompter-w: 700px` (onboarding.css), so the column there does
     not follow the zoom. A session's does, so the column is read in one: a scripted session in a window the
     wrapper made 1600 wide, where the 720px cap is what limits the column rather than the pane. */
  const api = rpc(SERVER_PORT, await daemonToken(path.join(scratch, "home")));
  await api.ready;
  await openFakeSession({ eval: (e) => evalIn(c, e) }, api.call);
  api.close();
  await sleep(400);

  const column = () => evalIn(c, `(() => {
    const dock = document.querySelector(".composer-dock");
    return {
      zoom: getComputedStyle(document.documentElement).getPropertyValue("--zoom").trim(),
      bridge: typeof window.realm?.zoomFactor === "function" ? window.realm.zoomFactor() : null,
      width: Math.round(dock.getBoundingClientRect().width),
    };
  })()`);

  const at100 = await column();
  /* The bridge is the link with nothing behind it if it breaks: no preload getter, no zoom, and the
     column silently stays the width it has always been — which looks correct in every screenshot. */
  check("the renderer can read the window's zoom", at100.bridge === 1, at100);
  check("and it is on the root as a number the stylesheet multiplies by", at100.zoom === "1", at100);

  fs.writeFileSync(zoomFile, "0.8");
  const at80 = await until(async () => {
    const c80 = await column();
    return c80.zoom === "0.8" ? c80 : null;
  }, 8000, "the zoom reaching the stylesheet").catch(() => null);
  check("⌘− reaches the stylesheet, which means `resize` is a signal for a zoom change", at80 !== null, at80);

  if (at80) {
    /* The point of the whole thing. A px column shrinks in exact proportion with the zoom, which
       leaves it the same SHARE of the window at every level — zooming out to fit more of the work on
       screen bought nothing back from the prompter. Multiplying by the factor is what makes it give
       ground: 720 → 576 CSS px at 80%, which is 461 device pixels where a plain px column would
       still be drawing 576. THE MUTANT is a bare `--prompter-w: 720px`, and it passes every check
       above this line. */
    check("the column gives up MORE than the zoom already took",
      at80.width < at100.width - 100 && Math.abs(at80.width - 576) <= 4,
      { at100: at100.width, at80: at80.width, device: Math.round(at80.width * 0.8) });
  }
  fs.writeFileSync(zoomFile, "1");
  await sleep(600);

  const errs = c.events.filter((e) => !e.includes("Autofill"));
  check("no renderer console errors", errs.length === 0, errs.slice(0, 5));
  c.close();
}

main()
  .catch((e) => { console.error("ERROR", e.message); process.exitCode = 1; })
  .finally(() => {
    electron?.kill("SIGTERM");
    setTimeout(() => { electron?.kill("SIGKILL"); fs.rmSync(scratch, { recursive: true, force: true }); process.exit(process.exitCode ?? 0); }, 1200);
  });
