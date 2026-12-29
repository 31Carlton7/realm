/**
 * Live check and captures for a picture or a video being made, drawn in the generator's own row.
 *
 *   pnpm build && node apps/desktop/scripts/generating-row-live.mjs
 *
 * The built app, hidden, on a scratch home with the scripted agent. Each turn calls an MCP generator
 * tool (`mcp__media__generate_image`, `mcp__media__generate_video`) and holds it for twenty seconds, so
 * nothing is billed and the row is seen running, holding and done. In default light, default dark and
 * the owner's look (One by day, Atomize by night, Sky Canyon, the pane at 0), for the image and the
 * video, the row is shot:
 *
 *   running   0.5s into the first fill, the animation held there for the frame
 *   held      after the three fills: the frame empty and the row's spinner at its end
 *   done      "Generated image" / "Generated video", at the running row's height
 *
 * Each as the transcript around the row and as a tight crop of the row at the device's own pixels,
 * plus the icon picker's pending tile in each look.
 * The rows measured: no generating canvas anywhere; the frame is 13 by 13 for an image and 16 by 10
 * for a video; no spinner while it fills and one once it holds; the held frame's fill at scaleY(0);
 * the fill runs 1.4s three times on transform and opacity alone; the row's height is the same running
 * and done; the stated size is printed. Then, in the owner's dark, a quiet window pauses the fill,
 * the fill is stepped through its first cycle frame by frame (frames/, for a clip), and under Reduce
 * motion the row opens straight on the empty frame and its spinner.
 *
 * LIVE_PARTS: "default", "look", "frames", "reduced" narrow what runs (default all).
 */
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { launchLiveApp, repoRoot, sleep, until } from "./lib/live-app.mjs";
import { daemonToken, tokenProtocols } from "./lib/daemon-token.mjs";
import { setupLiveSpace } from "./lib/onboarding.mjs";

const OUT = process.env.LIVE_OUT_DIR ?? process.env.LIVE_OUT ?? path.join(os.tmpdir(), "realm-generating-row-live");
const PARTS = (process.env.LIVE_PARTS ?? "default,look,frames,reduced").split(",").map((p) => p.trim()).filter(Boolean);
fs.mkdirSync(path.join(OUT, "frames"), { recursive: true });
const head = execFileSync("git", ["-C", repoRoot, "rev-parse", "HEAD"], { encoding: "utf8" }).trim();

const rows = [];
const row = (name, pass, observed) => {
  rows.push({ name, pass, observed });
  if (!pass) process.exitCode = 1;
  console.log(`${pass ? "PASS" : "FAIL"} ${name} ${JSON.stringify(observed)}`);
  fs.writeFileSync(path.join(OUT, "results.json"), JSON.stringify({ head, rows }, null, 2));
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

const HOLD_MS = 20_000;
const KINDS = {
  image: { ask: "make the cover image", tool: "mcp__media__generate_image", size: "1024 × 1024", frame: { w: 13, h: 13 },
    input: { prompt: "A calm blue lake at dawn, for the launch post", size: "1024x1024" },
    intro: "I'll make the cover image for the launch post, then put it in the release folder." },
  video: { ask: "make the launch video", tool: "mcp__media__generate_video", size: "1920 × 1080", frame: { w: 16, h: 10 },
    input: { prompt: "A slow drone pass over a still blue lake at dawn", resolution: "1920x1080" },
    intro: "I'll make the ten-second clip for the release page, then drop it into the site's media folder." },
};
const scriptFile = path.join(fs.mkdtempSync(path.join(os.tmpdir(), "realm-generating-row-")), "fake-script.json");
fs.writeFileSync(scriptFile, JSON.stringify(Object.values(KINDS).map((k) => ({
  on: k.ask, emit: [
    { kind: "text", text: k.intro },
    { kind: "tool", name: k.tool, input: k.input, result: "Saved to release/media.", holdMs: HOLD_MS },
    { kind: "text", text: "Done. It is in release/media." },
  ],
}))));

/** The owner's look, and the one theme in it that is his own import rather than one Realm ships. */
const LOOK = {
  "ui.themeName.light": "one", "ui.themeName.dark": "atomize-color-theme", "ui.background": "sky-canyon",
  "ui.paneAlpha": 0, "ui.groundAlpha": 55, "ui.backgroundOriginal": false,
};
const ATOMIZE = {
  id: "atomize-color-theme", label: "Atomize", mode: "dark",
  seed: { bg: "#282c34", ink: "#abb2bf", accent: "#6494ed", green: "#43d08a", orange: "#e0c285", red: "#ff6347",
    syntax: { comment: "#5c6370", keyword: "#c678dd", string: "#98c379", number: "#d19a66", title: "#61afef", type: "#e5c07b", attr: "#e06c75" } },
  source: { file: "Atomize-color-theme.json", derived: [] },
};

const W = 1280, H = 860;
const app = await launchLiveApp({
  name: "generating-row", inspect: true, timeoutMs: 60_000, env: { REALM_FAKE_SCRIPT: scriptFile },
  args: ["--disable-renderer-backgrounding", "--disable-background-timer-throttling", "--disable-backgrounding-occluded-windows"],
});
const { page, main } = app;
console.log("PORTS", JSON.stringify(app.ports));
const ev = (expr) => page.eval(expr);
const js = (v) => JSON.stringify(v);

/** Focused and awake for the whole run: a window Realm thinks nobody is looking at pauses the fill
 *  (`data-quiet`), which is a row of its own below, not something to trip over between shots. */
const prep = async () => {
  await page.send("Emulation.setFocusEmulationEnabled", { enabled: true });
  await page.send("Emulation.setDeviceMetricsOverride", { width: W, height: H, deviceScaleFactor: 2, mobile: false });
  await page.send("Emulation.setEmulatedMedia", { features: [{ name: "prefers-reduced-transparency", value: "no-preference" }] });
  await ev(`(() => { const r = document.documentElement; const awake = () => { if (!globalThis.__letQuiet) { r.removeAttribute("data-window-inactive"); r.removeAttribute("data-quiet"); } };
    awake(); new MutationObserver(awake).observe(r, { attributes: true, attributeFilter: ["data-window-inactive", "data-quiet"] }); return true; })()`);
};
const stub = () => ev(`(() => { const w = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
  for (let n; (n = w.nextNode());) n.nodeValue = n.nodeValue.replace(/[\\w.+-]+@[\\w-]+(?:\\.[\\w-]+)+/g, "ada@example.com")
    .replace(/\\/Users\\/[^/\\s]+/g, "/Users/ada").replace(/\\/home\\/[^/\\s]+/g, "/Users/ada");
  return true; })()`);

/** The newest generator row, by its own attribute while it runs and by its name once it is done. */
const CARD = `[...document.querySelectorAll(".tool-card")].filter((c) => /^Generat/.test(c.querySelector(".tool-name")?.textContent ?? "")).pop()`;
const FILL = `${CARD}?.querySelector(".gen-frame > i")`;
const read = () => ev(`(() => { const c = ${CARD}; if (!c) return null;
  const box = (n) => { if (!n) return null; const b = n.getBoundingClientRect(); return { x: b.left, y: b.top, w: Math.round(b.width * 10) / 10, h: Math.round(b.height * 10) / 10 }; };
  const frame = c.querySelector(".gen-frame"), fill = frame?.querySelector("i");
  const anim = fill?.getAnimations()[0];
  const timing = anim?.effect.getComputedTiming();
  return {
    id: c.dataset.toolUseId, state: c.dataset.state, gen: c.dataset.gen ?? null,
    name: c.querySelector(".tool-name")?.textContent, object: c.querySelector(".tool-object")?.textContent,
    size: c.querySelector(".gen-res")?.textContent ?? null,
    spinner: !!c.querySelector(".tool-row-meta .spinner"),
    row: box(c.querySelector(".tool-row")), frame: box(frame), kind: frame?.dataset.kind ?? null,
    fillTransform: fill ? getComputedStyle(fill).transform : null, fillOpacity: fill ? getComputedStyle(fill).opacity : null,
    anim: anim ? { name: anim.animationName, state: anim.playState, duration: timing.duration, iterations: timing.iterations, fill: timing.fill,
      props: [...new Set(anim.effect.getKeyframes().flatMap((k) => Object.keys(k).filter((p) => !["offset", "computedOffset", "easing", "composite"].includes(p))))] } : null,
    canvas: !!document.querySelector(".gen-canvas, .gen-wrap, .gen-spin"),
  }; })()`);

/** Two crops: the transcript round the row at the emulated 2x, and the row alone at its own pixels. */
async function shoot(base) {
  await stub();
  const b = await ev(`(() => { const c = ${CARD}; const col = c?.closest(".transcript-col") ?? c?.parentElement; if (!c || !col) return null;
    const r = c.getBoundingClientRect(), k = col.getBoundingClientRect();
    return { ctx: { x: Math.max(0, Math.round(k.left - 16)), y: Math.max(0, Math.round(r.top - 70)), width: Math.round(Math.min(k.width + 32, 760)), height: Math.round(r.height + 130) },
      tight: { x: Math.max(0, Math.round(r.left - 6)), y: Math.round(r.top - 6), width: Math.round(Math.min(r.width + 12, 720)), height: Math.round(r.height + 12) } }; })()`);
  if (!b) return;
  await app.screenshot(path.join(OUT, `${base}.png`), b.ctx);
  await app.screenshot(path.join(OUT, `${base}-1x1.png`), b.tight);
  console.log(`SHOT ${base}`);
}

/** The icon picker's pending tile, staged on the page with the app's own stylesheet: making a real
 *  icon needs an image model, and the tile is the same frame the row leads with. */
async function shootTile(look) {
  const b = await ev(`(() => { const host = document.createElement("div"); host.id = "gen-tile-stage";
    host.className = "ip-grid"; host.style.cssText = "position:fixed;left:40px;top:40px;display:flex;gap:6px;padding:10px;background:var(--canvas);z-index:99999";
    host.innerHTML = '<span class="icon-choice ip-pending" role="img" aria-label="Generating an icon"><span class="gen-frame" data-kind="image" aria-hidden="true"><i></i></span></span>';
    document.body.appendChild(host);
    const a = host.querySelector(".gen-frame > i").getAnimations()[0]; a.pause(); a.currentTime = 700;
    const r = host.getBoundingClientRect(), f = host.querySelector(".gen-frame").getBoundingClientRect();
    return { clip: { x: Math.round(r.left), y: Math.round(r.top), width: Math.round(r.width), height: Math.round(r.height) }, frame: { w: f.width, h: f.height } }; })()`);
  row(`${look}: the picker's pending tile is the row's frame`, b.frame.w === 13 && b.frame.h === 13, b.frame);
  await sleep(150);
  await app.screenshot(path.join(OUT, `${look}-picker-tile.png`), b.clip);
  await ev(`(() => { document.getElementById("gen-tile-stage")?.remove(); return true; })()`);
  console.log(`SHOT ${look}-picker-tile`);
}

let api, session;
const motion = async (pref) => {
  await api.call("settings.set", { key: "ui.reduceMotion", value: pref });
  await ev(`window.realm.motion.set(${js(pref)})`);
};
const send = (text) => api.call("sessions.send", { id: session.id, text, attachments: [], mentions: [] });
const idle = () => until(async () => (await api.call("sessions.get", { id: session.id })).status === "idle" || null, 40_000, "the turn to settle");

async function face(mode) {
  await api.call("settings.set", { key: "ui.theme", value: mode });
  await until(() => ev(`document.documentElement.dataset.mode === ${js(mode)}`), 10_000, mode);
  await sleep(800);
}

/** One generator call, start to finish, in the face showing now. */
async function runKind(look, kind) {
  const k = KINDS[kind];
  const tag = `${look} ${kind}`;
  const before = await ev(`${CARD}?.dataset.toolUseId ?? null`);
  await send(k.ask);
  let seen = null;
  await until(async () => {
    seen = await ev(`(() => { const c = ${CARD}; return c ? { id: c.dataset.toolUseId, gen: c.dataset.gen ?? null, state: c.dataset.state, reduce: matchMedia("(prefers-reduced-motion: reduce)").matches } : null; })()`);
    return seen && seen.id !== before && seen.gen === "filling";
  }, 15_000, `${tag}: the filling row`).catch((err) => { console.log(`SEEN ${js(seen)}`); throw err; });
  // 0.5s into the first fill, held there for the frame, then let go to run on as it would.
  await ev(`(() => { ${CARD}.scrollIntoView({ block: "center" }); const a = ${FILL}.getAnimations()[0]; a.pause(); a.currentTime = 500; return true; })()`);
  await sleep(250);
  const running = await read();
  row(`${tag}: running, the row is the generator's own and no canvas is drawn`,
    running.name === `Generating ${kind}` && running.object === k.input.prompt && !running.canvas, running);
  row(`${tag}: the frame is the shape of what is coming`,
    running.kind === kind && running.frame?.w === k.frame.w && running.frame?.h === k.frame.h, running.frame);
  row(`${tag}: no spinner while the frame fills`, !running.spinner && running.gen === "filling", { spinner: running.spinner, gen: running.gen });
  row(`${tag}: the fill runs 1.4s three times on transform and opacity alone, ending on no fill-mode`,
    running.anim?.duration === 1400 && running.anim?.iterations === 3 && ["none", "auto"].includes(running.anim?.fill)
      && running.anim.props.every((p) => p === "transform" || p === "opacity"), running.anim);
  row(`${tag}: the stated size is printed`, running.size === k.size, running.size);
  await shoot(`${look}-${kind}-running`);
  await ev(`(() => { ${FILL}.getAnimations()[0].play(); return true; })()`);

  await until(() => ev(`${CARD}?.dataset.gen === "held"`), 15_000, `${tag}: the held row`);
  await sleep(300);
  const held = await read();
  row(`${tag}: after three fills the frame stands empty and the row's spinner shows`,
    held.spinner && held.anim === null && /^matrix\(1, 0, 0, 0,/.test(held.fillTransform ?? "") && held.state === "running", held);
  await shoot(`${look}-${kind}-held`);

  await until(() => ev(`${CARD}?.dataset.state === "ok"`), HOLD_MS + 5_000, `${tag}: the done row`);
  await sleep(500);
  const done = await read();
  row(`${tag}: done, the row says "Generated ${kind}" at the running row's height`,
    done.name === `Generated ${kind}` && done.gen === null && !done.spinner && done.row?.h === running.row?.h, { done: done.row, running: running.row, name: done.name });
  await shoot(`${look}-${kind}-done`);
  await idle();
}

try {
  await prep();
  await main.eval(`require("electron").BrowserWindow.getAllWindows()[0].setSize(${W}, ${H})`);
  await setupLiveSpace(page, "Atlas");
  await prep();
  api = rpc(app.ports.server, await daemonToken(app.home));
  await api.ready;
  [session] = await until(async () => { const all = await api.call("sessions.listAllFull", {}); return all.length ? all : null; }, 15_000, "onboarding session");
  await api.call("sessions.setAgent", { id: session.id, agentKind: "fake" });
  await api.call("sessions.setOptions", { id: session.id, permissionMode: "bypassPermissions" });
  await api.call("settings.set", { key: "ui.lowPower", value: false });
  await until(() => ev(`!!document.querySelector(".composer")`), 30_000, "the session pane");
  // The runner's own accessibility settings are not the check's: motion runs unless a part asks it not to.
  // Saved as the setting too, because a reload applies the saved one again.
  await motion("off");
  await until(() => ev(`!matchMedia("(prefers-reduced-motion: reduce)").matches`), 5_000, "motion on");

  if (PARTS.includes("default")) {
    for (const mode of ["light", "dark"]) {
      await face(mode);
      for (const kind of ["image", "video"]) await runKind(`default-${mode}`, kind);
      await shootTile(`default-${mode}`);
    }
  }

  if (PARTS.includes("look")) {
    fs.mkdirSync(path.join(app.home, "themes"), { recursive: true });
    fs.writeFileSync(path.join(app.home, "themes", "atomize-color-theme.json"), JSON.stringify(ATOMIZE, null, 2));
    for (const [key, value] of Object.entries(LOOK)) await api.call("settings.set", { key, value });
    await page.send("Page.reload", {});
    await until(() => ev(`!!document.querySelector(".composer")`), 30_000, "the app after the look's reload");
    await prep();
    await until(() => ev(`!matchMedia("(prefers-reduced-motion: reduce)").matches`), 5_000, "motion on after the reload");
    await sleep(1200);
    for (const mode of ["light", "dark"]) {
      await face(mode);
      for (const kind of ["image", "video"]) await runKind(`his-${mode}`, kind);
      await shootTile(`his-${mode}`);
    }
  }
  if (PARTS.includes("frames")) {
    // The first fill, stepped 50ms at a time on the paused animation: every frame exact, for a clip.
    await face("dark");
    for (const kind of ["image", "video"]) {
      await send(KINDS[kind].ask);
      await until(() => ev(`${CARD}?.dataset.gen === "filling"`), 15_000, `${kind}: the filling row for frames`);
      // A window nobody is looking at pauses the fill where it stands. Read before the steps below take
      // the animation in hand: once script has paused or played it, the stylesheet's play state no
      // longer reaches it.
      await ev(`(() => { globalThis.__letQuiet = true; document.documentElement.setAttribute("data-quiet", "idle"); return true; })()`);
      await sleep(200);
      const quiet = await ev(`${FILL}?.getAnimations()[0]?.playState ?? null`);
      await ev(`(() => { globalThis.__letQuiet = false; document.documentElement.removeAttribute("data-quiet"); return true; })()`);
      row(`${kind}: a quiet window pauses the fill`, quiet === "paused", { quiet });
      await ev(`(() => { ${CARD}.scrollIntoView({ block: "center" }); ${FILL}.getAnimations()[0].pause(); return true; })()`);
      const b = await ev(`(() => { const r = ${CARD}.querySelector(".tool-row").getBoundingClientRect();
        return { x: Math.round(r.left - 6), y: Math.round(r.top - 6), width: Math.round(Math.min(r.width + 12, 560)), height: Math.round(r.height + 12) }; })()`);
      for (let t = 0; t <= 1400; t += 50) {
        await ev(`(() => { const a = ${FILL}.getAnimations()[0]; a.currentTime = ${t}; return true; })()`);
        await sleep(40);
        await app.screenshot(path.join(OUT, "frames", `${kind}-${String(t).padStart(4, "0")}.png`), b);
      }
      await ev(`(() => { ${FILL}.getAnimations()[0].play(); return true; })()`);
      await idle();
    }
    console.log(`FRAMES ${path.join(OUT, "frames")}`);
  }

  if (PARTS.includes("reduced")) {
    await face("dark");
    await motion("on");
    await until(() => ev(`matchMedia("(prefers-reduced-motion: reduce)").matches`), 5_000, "Reduce motion");
    await send(KINDS.image.ask);
    await until(() => ev(`!!${CARD}?.dataset.gen && ${CARD}.dataset.state === "running"`), 15_000, "the reduced row");
    await sleep(300);
    const reduced = await read();
    row("Reduce motion: the empty frame and the spinner from the first frame, nothing animating",
      reduced.gen === "held" && reduced.spinner && reduced.anim === null && /^matrix\(1, 0, 0, 0,/.test(reduced.fillTransform ?? ""), reduced);
    await shoot("reduced-his-dark-image-running");
    await idle();
    await motion("off");
  }

} catch (err) {
  row("the check ran to the end", false, String(err?.stack ?? err));
  await app.screenshot(path.join(OUT, "failure.png")).catch(() => {});
} finally {
  api?.close();
  await app.stop();
  fs.rmSync(path.dirname(scriptFile), { recursive: true, force: true });
}
