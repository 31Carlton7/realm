/**
 * Live check and film of the window starting up and of the Documents pane opening (run with:
 * node apps/desktop/scripts/boot-mark-live.mjs, after `pnpm build`). Atomize (dark) is set and the app
 * quit, then for each face, Atomize and then One (light):
 *
 *   launch     — the app started again on that home, filmed from the moment its page can be reached.
 *   held       — the page reloaded with every message to the server held back for HOLD_MS, as a
 *                workspace that is slow to load, so the boot mark is up long enough to be seen.
 *   documents  — the Documents pane opened with its lists held back, then let through.
 *
 * and the next face is set before the app is quit. Realm's own Reduce motion is set off, since the
 * runner asks for reduced motion and the film is of the motion.
 *
 * Each part is the page's screencast, kept as frames and stitched with ffmpeg into an mp4 at the
 * times they came when ffmpeg is there. A screencast is the page's DOM only: the window's material is
 * not in it, so where a page draws nothing the frame shows the capture's own blank. The first frames
 * of a launch, before the page can be reached, are not in it either.
 *
 * Rows (they fail only when LIVE_TAG is not "before", so a run on the old build is there for its film):
 * the theme's colours are kept for the next window, the boot mark stands on that ground from the
 * first look, a slow load keeps it up until the load ends and takes it down soon after, and the
 * Documents pane waits on the grid loader with no mark in it.
 *
 * Scratch REALM_HOME, HOME and userData, free ports, quiet windows. LIVE_OUT_DIR names where the frames
 * and films go; LIVE_TAG prefixes their names. */
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { daemonToken, stopDaemons, tokenProtocols } from "./lib/daemon-token.mjs";
import { openSideTool } from "./lib/side-tools.mjs";
import { launchLiveApp, sleep, until } from "./lib/live-app.mjs";
import { setupLiveSpace } from "./lib/onboarding.mjs";

const OUT = process.env.LIVE_OUT_DIR ?? path.join(os.tmpdir(), "realm-boot-mark-live");
const TAG = process.env.LIVE_TAG ?? "after";
const HOLD_MS = 2500;
const UNTHROTTLED = ["--disable-backgrounding-occluded-windows", "--disable-renderer-backgrounding", "--disable-background-timer-throttling"];
fs.mkdirSync(OUT, { recursive: true });

const check = (name, cond, detail) => {
  if (!cond && TAG !== "before") process.exitCode = 1;
  console.log(`${cond ? "PASS" : "FAIL"} ${name}${detail !== undefined ? " " + JSON.stringify(detail) : ""}`);
};

const ATOMIZE = {
  id: "atomize-color-theme", label: "Atomize", mode: "dark",
  seed: { bg: "#282c34", ink: "#abb2bf", accent: "#6494ed", green: "#43d08a", orange: "#e0c285", red: "#ff6347",
    syntax: { comment: "#5c6370", keyword: "#c678dd", string: "#98c379", number: "#d19a66", title: "#61afef", type: "#e5c07b", attr: "#e06c75" } },
  source: { file: "Atomize-color-theme.json", derived: [] },
};
const FACES = [{ name: "atomize", mode: "dark" }, { name: "one", mode: "light" }];

function rpc(port, token) {
  const ws = new WebSocket(`ws://127.0.0.1:${port}`, tokenProtocols(token));
  let id = 0;
  const pending = new Map();
  ws.addEventListener("message", (m) => { const msg = JSON.parse(m.data); if (msg.id !== undefined) pending.get(String(msg.id))?.(msg); });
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

/** What the page shows at a moment: the boot mark's state and ground, and whether Realm is drawn. */
const STATE = `(() => { const b = document.getElementById("boot");
  return { boot: b ? (b.hasAttribute("data-done") ? "leaving" : "up") : "gone", ground: b ? getComputedStyle(b).backgroundColor : null,
    drawn: !!document.querySelector(".panehost .panel") }; })()`;

/** The page's frames as they are drawn, each with the page's state as last read, for `ms` and for as
 *  long as `during` (run beside them) has not finished. */
async function film(page, name, ms, { during } = {}) {
  const dir = path.join(OUT, `${TAG}-${name}`);
  fs.rmSync(dir, { recursive: true, force: true });
  fs.mkdirSync(dir, { recursive: true });
  const frames = [];
  const t0 = Date.now();
  let state = null, live = true;
  // The compositor's own frames, which keep coming while the page's script is busy, where a
  // screenshot waits for it.
  const keep = (data) => {
    const file = path.join(dir, `frame-${String(frames.length).padStart(4, "0")}.jpg`);
    fs.writeFileSync(file, Buffer.from(data, "base64"));
    frames.push({ file, at: Date.now() - t0, state });
  };
  page.on("Page.screencastFrame", ({ data, sessionId }) => {
    if (!live) return;
    void page.send("Page.screencastFrameAck", { sessionId }).catch(() => {});
    keep(data);
  });
  await page.send("Page.startScreencast", { format: "jpeg", quality: 85, everyNthFrame: 1 });
  // `during` done at, and a second after it, so the film ends on what came of it.
  let doneAt = during ? Infinity : t0;
  const side = during?.().finally(() => { doneAt = Date.now(); });
  while (Date.now() - t0 < ms || Date.now() - doneAt < 1000) {
    state = (await timed(page.eval(STATE), 1000)) ?? state;
    // A still page sends no frames; a screenshot keeps the film's state rows coming through it.
    if (Date.now() - t0 - (frames.at(-1)?.at ?? 0) > 400) {
      const shot = await timed(page.send("Page.captureScreenshot", { format: "jpeg", quality: 85 }), 1500);
      if (shot && live) keep(shot.data);
    }
    await sleep(30);
  }
  await side;
  live = false;
  await timed(page.send("Page.stopScreencast"), 2000);
  if (!frames.length) throw new Error(`no frames came for ${name}`);
  fs.writeFileSync(path.join(dir, "frames.json"), JSON.stringify(frames.map(({ file, ...f }) => ({ file: path.basename(file), ...f })), null, 1));
  const list = frames.map((f, i) => `file '${path.basename(f.file)}'\nduration ${(((frames[i + 1]?.at ?? f.at + 100) - f.at) / 1000).toFixed(3)}`).join("\n");
  fs.writeFileSync(path.join(dir, "frames.txt"), `${list}\nfile '${path.basename(frames.at(-1).file)}'\n`);
  try {
    execFileSync("ffmpeg", ["-y", "-loglevel", "error", "-f", "concat", "-safe", "0", "-i", "frames.txt", "-vf", "scale=1280:-2,fps=30",
      "-pix_fmt", "yuv420p", path.join(OUT, `${TAG}-${name}.mp4`)], { cwd: dir });
    console.log(`FILM ${path.join(OUT, `${TAG}-${name}.mp4`)} (${frames.length} frames over ${frames.at(-1).at} ms)`);
  } catch (e) {
    console.log(`FILM ${name}: no ffmpeg (${e.message.split("\n")[0]}); the frames are in ${dir}`);
  }
  return frames;
}

/** What `promise` comes to, or null once `ms` have passed or it fails. */
const timed = (promise, ms) => Promise.race([promise.catch(() => null), sleep(ms).then(() => null)]);

/** `rgb(r, g, b)` as `#rrggbb`. */
const hex = (rgb) => {
  const m = /rgba?\((\d+),\s*(\d+),\s*(\d+)/.exec(rgb ?? "");
  return m ? `#${m.slice(1, 4).map((n) => Number(n).toString(16).padStart(2, "0")).join("")}` : null;
};

const scratch = fs.mkdtempSync(path.join(os.tmpdir(), "realm-boot-mark-"));
const home = path.join(scratch, "home");
const userData = path.join(scratch, "userData");
const env = { HOME: path.join(scratch, "user"), REALM_HOME: home, LIVE_USER_DATA: userData };
fs.mkdirSync(env.HOME, { recursive: true });
const launch = () => launchLiveApp({ name: "boot-mark", args: UNTHROTTLED, env, timeoutMs: 60_000 });
/** The runner asks for reduced motion, which takes the shimmer away; the film is of the motion. */
const moving = (page) => page.send("Emulation.setEmulatedMedia", { features: [{ name: "prefers-reduced-motion", value: "no-preference" }] });

let app = null;
const step = (what) => console.log(`[boot-mark] ${new Date().toISOString().slice(11, 19)} ${what}`);
const drawn = (what) => until(() => app.page.eval(`!document.getElementById("boot") && !!document.querySelector(".panehost .panel")`), 60_000, what);
const quit = async () => { await app?.stop(); await stopDaemons(home); app = null; };
const connect = async () => { const api = rpc(app.ports.server, await daemonToken(home)); await api.ready; return api; };
/** The face set, painted, and given a moment for the window to report its colours. */
const setFace = async (face) => {
  const api = await connect();
  await api.call("settings.set", { key: "ui.theme", value: face.mode });
  api.close();
  await until(() => app.page.eval(`document.documentElement.dataset.mode === ${JSON.stringify(face.mode)}`), 20_000, face.mode);
  await sleep(1500);
};
try {
  step("first launch");
  app = await launch();
  await setupLiveSpace(app.page, "Realm");
  fs.mkdirSync(path.join(home, "themes"), { recursive: true });
  fs.writeFileSync(path.join(home, "themes", "atomize-color-theme.json"), JSON.stringify(ATOMIZE, null, 2));
  const api = await connect();
  for (const [key, value] of Object.entries({ "ui.themeName.light": "one", "ui.themeName.dark": "atomize-color-theme", "ui.reduceMotion": "off" })) await api.call("settings.set", { key, value });
  // Files for the Documents pane to list.
  const folder = (await api.call("spaces.list", {}))[0].folderPath;
  for (const name of ["brief.md", "plan.md", "notes.md", "budget.csv"]) fs.writeFileSync(path.join(folder, name), `# ${name}\n`);
  api.close();
  await app.page.send("Page.reload");
  await drawn("the app drawn after the theme was added");
  await setFace(FACES[0]);
  await quit();

  for (const [i, face] of FACES.entries()) {
    const kept = (() => { try { return JSON.parse(fs.readFileSync(path.join(userData, "boot-colors.json"), "utf8")); } catch { return null; } })();
    check(`${face.name}: the theme's colours are kept for the next window`, !!kept?.ground, kept);

    step(`${face.name}: launch`);
    app = await launch();
    await moving(app.page);
    const launched = await film(app.page, `${face.name}-launch`, 2500, { during: () => drawn("the app drawn") });
    const first = launched.find((f) => f.state);
    check(`${face.name}: the boot mark stands on the kept ground from the first look`,
      first?.state.boot === "gone" || (kept && hex(first?.state.ground) === kept.ground), { first: first?.state, at: first?.at });

    await sleep(2000);
    step(`${face.name}: held`);
    const { identifier } = await app.page.send("Page.addScriptToEvaluateOnNewDocument", { source: `(() => { const send = WebSocket.prototype.send; const t0 = Date.now();
      WebSocket.prototype.send = function (data) { const wait = ${HOLD_MS} - (Date.now() - t0); if (wait <= 0) return send.call(this, data); setTimeout(() => send.call(this, data), wait); }; })();` });
    // Reloaded once the screencast is going: started during a navigation, it finds no page to film.
    const held = await film(app.page, `${face.name}-held`, HOLD_MS + 2000, {
      during: async () => { await app.page.send("Page.reload"); await drawn("the app drawn after a held load"); },
    });
    await app.page.send("Page.removeScriptToEvaluateOnNewDocument", { identifier });
    const up = held.filter((f) => f.state?.boot === "up");
    const goneAt = held.find((f) => f.state?.boot === "gone" && f.at > (up[0]?.at ?? Infinity))?.at;
    check(`${face.name}: a slow load keeps the mark up on the ground until it ends, and takes it down soon after`,
      up.length > 0 && Math.max(...up.map((f) => f.at)) - up[0].at >= HOLD_MS - 300 && goneAt !== undefined && goneAt - up[0].at < HOLD_MS + 2500
        && (!kept || up.every((f) => hex(f.state.ground) === kept.ground)),
      { up: up.length, firstUp: up[0]?.at, lastUp: Math.max(...up.map((f) => f.at)), goneAt, grounds: [...new Set(up.map((f) => f.state.ground))] });
    await sleep(800);

    step(`${face.name}: documents`);
    await app.page.send("Emulation.setFocusEmulationEnabled", { enabled: true });
    // The lists held back until the frames are taken. A Documents tab the last run left open is opened
    // again by a reload, with the hold in place from the page's start.
    const HOLD_LISTS = `(() => { const send = WebSocket.prototype.send; const held = [];
      WebSocket.prototype.send = function (data) { if (typeof data === "string" && data.includes('"documents.list"')) { held.push([this, data]); return; } return send.call(this, data); };
      globalThis.__release = () => { WebSocket.prototype.send = send; for (const [ws, data] of held.splice(0)) send.call(ws, data); return true; }; })();`;
    const open = await app.page.eval(`!!document.querySelector('.documents-pane')`);
    const hold = open ? (await app.page.send("Page.addScriptToEvaluateOnNewDocument", { source: HOLD_LISTS })).identifier : null;
    if (!open) await app.page.eval(HOLD_LISTS);
    let loader = null;
    await film(app.page, `${face.name}-documents`, 4000, {
      during: async () => {
        if (open) { await app.page.send("Page.reload"); await drawn("the app drawn with Documents open"); } else await openSideTool(app.page, null, "Documents");
        await until(() => app.page.eval(`!!document.querySelector('.documents-pane [role=status][aria-label="Loading files"]')`), 5000, "the Documents pane waiting").catch(() => {});
        await sleep(1500);
        loader = await app.page.eval(`(() => { const pane = [...document.querySelectorAll('.documents-pane')].find((p) => p.getBoundingClientRect().width > 0);
          const wait = pane?.querySelector('[role=status][aria-label="Loading files"]');
          return wait ? { cells: wait.querySelectorAll('.spinner-cell').length, marks: wait.querySelectorAll('svg').length, cls: wait.className } : null; })()`);
        await app.page.eval(`globalThis.__release()`);
      },
    });
    if (hold) await app.page.send("Page.removeScriptToEvaluateOnNewDocument", { identifier: hold });
    check(`${face.name}: the Documents pane waits on the grid loader, with no Realm mark`, loader?.cells === 9 && loader.marks === 0, loader);
    if (FACES[i + 1]) await setFace(FACES[i + 1]);
    await quit();
  }
} catch (e) {
  console.error("FAIL", e.stack ?? e.message);
  process.exitCode = 1;
} finally {
  await quit();
  fs.rmSync(scratch, { recursive: true, force: true });
}
