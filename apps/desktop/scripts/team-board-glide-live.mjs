/**
 * Films a team board card gliding to its new column when its state changes.
 *
 *   pnpm build && node apps/desktop/scripts/team-board-glide-live.mjs
 *
 * Boots the built app quietly on a scratch home with the scripted agent and a fake gh that knows no
 * request, seeds a board, and in the owner's dark and light (Atomize and One over Sky Canyon, panes at 0)
 * passes one request's checks: its row changes in realm.db and the board is read again, as the app does
 * on teams.board.changed. The card goes from Working to In review. It samples the card every frame
 * while it moves and films the window (CDP screencast, about two seconds a film), then does the same
 * under Reduce motion, where the card must simply be in its new column.
 *
 * Rows go to results.json, and each film's frames to frames/<film>/ with an mp4 beside them when ffmpeg
 * is on the PATH, in LIVE_OUT_DIR / LIVE_OUT.
 */
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { launchLiveApp, repoRoot, sleep, until } from "./lib/live-app.mjs";
import { daemonToken, tokenProtocols } from "./lib/daemon-token.mjs";
import { setupLiveSpace } from "./lib/onboarding.mjs";

const OUT = process.env.LIVE_OUT_DIR ?? process.env.LIVE_OUT ?? path.join(os.tmpdir(), "realm-team-board-glide-live");
fs.mkdirSync(OUT, { recursive: true });
const js = (v) => JSON.stringify(v);

const rows = [];
const row = (name, pass, observed) => {
  rows.push({ name, pass, observed });
  if (!pass) process.exitCode = 1;
  console.log(`${pass ? "PASS" : "FAIL"} ${name} ${js(observed)}`);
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

const work = fs.mkdtempSync(path.join(os.tmpdir(), "realm-team-board-glide-"));
const file = (name) => path.join(work, name);
fs.writeFileSync(file("step"), "0");
fs.writeFileSync(file("fixture.json"), js({ auth: "ready", user: { login: "ada" }, sections: {}, prs: {} }));
fs.writeFileSync(file("gh"), `#!/bin/sh\nFAKE_GH_FIXTURE='${file("fixture.json")}' FAKE_GH_LOG='${file("calls.jsonl")}' FAKE_GH_STEP='${file("step")}' exec '${process.execPath}' '${path.join(repoRoot, "apps/server/scripts/fixtures/fake-gh.mjs")}' "$@"\n`);
fs.chmodSync(file("gh"), 0o755);

const W = 1280, H = 720;
const app = await launchLiveApp({
  name: "team-board-glide", inspect: true, timeoutMs: 60_000, env: { REALM_GH_BIN: file("gh") },
  args: ["--disable-renderer-backgrounding", "--disable-background-timer-throttling", "--disable-backgrounding-occluded-windows"],
});
const { page, main } = app;
const ev = (expr) => page.eval(expr);
const STORE = `(() => { const el = document.querySelector('.app'); const k = Object.keys(el).find((x) => x.startsWith('__reactFiber$'));
  for (let f = el[k]; f; f = f.return) { const v = f.memoizedProps?.value; if (v && typeof v.getState === 'function') return v; } return null; })()`;

/** A film: every frame the window paints between start() and stop(), made into an mp4 when ffmpeg is here. */
function film(name) {
  const dir = path.join(OUT, "frames", name);
  fs.mkdirSync(dir, { recursive: true });
  const frames = [];
  let on = false;
  page.on("Page.screencastFrame", (f) => {
    if (!on) return;
    const at = path.join(dir, `f${String(frames.length).padStart(4, "0")}.jpg`);
    fs.writeFileSync(at, Buffer.from(f.data, "base64"));
    frames.push({ file: path.basename(at), t: f.metadata.timestamp });
    page.send("Page.screencastFrameAck", { sessionId: f.sessionId }).catch(() => {});
  });
  return {
    async start() { on = true; await page.send("Page.startScreencast", { format: "jpeg", quality: 92, everyNthFrame: 1 }); await sleep(300); },
    async stop() {
      await sleep(300);
      await page.send("Page.stopScreencast");
      on = false;
      // Each frame held until the next one came, so the clip runs at the speed the window painted it.
      frames.sort((a, b) => a.t - b.t);
      const list = frames.map((f, i) => `file '${f.file}'\nduration ${Math.max(0.001, ((frames[i + 1]?.t ?? f.t + 0.3) - f.t)).toFixed(4)}`).join("\n");
      fs.writeFileSync(path.join(dir, "frames.txt"), `${list}\nfile '${frames.at(-1)?.file}'\n`);
      fs.writeFileSync(path.join(dir, "events.json"), js(frames));
      if (frames.length && spawnSync("ffmpeg", ["-version"]).status === 0) {
        const made = spawnSync("ffmpeg", ["-y", "-loglevel", "error", "-f", "concat", "-safe", "0", "-i", "frames.txt", "-r", "60",
          "-vf", "scale=trunc(iw/2)*2:trunc(ih/2)*2", "-pix_fmt", "yuv420p", path.join(OUT, `${name}.mp4`)], { cwd: dir });
        if (made.status !== 0) console.log(`ffmpeg ${name}: ${made.stderr}`);
      }
      console.log(`FILM ${name} ${frames.length} frames`);
      return frames.length;
    },
  };
}

const HEAD = "c".repeat(40);
const MOVER = 216;
function seed(db, spaceId, { planner, builder }) {
  const now = Date.now();
  const add = db.prepare(`INSERT INTO team_board (space_id, pr_key, pr_owner, pr_repo, pr_number, title, owner_id, session_id, next_id, verdict, verdict_head, verdict_by, note, state, head_sha, draft, checks, conflicts, moved_at, created_at, closed_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`);
  const put = (number, title, owner, minutes, x = {}) => {
    const at = now - minutes * 60_000;
    add.run(spaceId, `acme/atlas#${number}`, "acme", "atlas", number, title, owner.id, owner.homeSessionId, null, x.verdict ?? null, x.verdict ? HEAD : null, x.verdict ? "@reviewer" : null,
      null, "open", HEAD, x.draft ? 1 : 0, x.checks ?? "none", 0, at, at, null);
  };
  put(218, "Show which agent wrote each line of a diff", builder, 8, { checks: "running" });
  put(MOVER, "Name the window after its space", builder, 20, { checks: "running" });
  put(213, "Try a shorter first run", planner, 45, { draft: true });
  put(205, "Show what each connection was last used for", builder, 30, { checks: "passed" });
  put(207, "Keep the reading place in a long session", planner, 90, { checks: "passed" });
  put(212, "Retry a sign-in that timed out", builder, 60, { checks: "failed" });
  put(210, "Sort the library by when a file was opened", builder, 120, { checks: "passed", verdict: "ready" });
}

const ATOMIZE = { id: "atomize-color-theme", label: "Atomize", mode: "dark", seed: { bg: "#282c34", ink: "#abb2bf", accent: "#6494ed", green: "#43d08a", orange: "#e0c285", red: "#ff6347",
  syntax: { comment: "#5c6370", keyword: "#c678dd", string: "#98c379", number: "#d19a66", title: "#61afef", type: "#e5c07b", attr: "#e06c75" } }, source: { file: "Atomize-color-theme.json", derived: [] } };
const HIS = { "ui.themeName.dark": ATOMIZE.id, "ui.themeName.light": "one", "ui.background": "sky-canyon", "ui.paneAlpha": 0 };

try {
  await page.send("Emulation.setFocusEmulationEnabled", { enabled: true });
  await setupLiveSpace(page, "Atlas");
  fs.mkdirSync(path.join(app.home, "themes"), { recursive: true });
  fs.writeFileSync(path.join(app.home, "themes", `${ATOMIZE.id}.json`), JSON.stringify(ATOMIZE, null, 2));
  await page.send("Page.reload");
  await sleep(1000);
  await until(() => ev(`!!document.querySelector(".sidebar") && !document.querySelector(".onboarding")`), 30_000, "the window after a reload");
  const api = rpc(app.ports.server, await daemonToken(app.home));
  await api.ready;
  const space = (await api.call("spaces.list", {}))[0];
  const make = async (name, icon, brief, extra = {}) => {
    const t = await api.call("teammates.create", { spaceId: space.id, agentKind: "fake", name, handle: name.toLowerCase(), icon, brief, ...extra });
    return { ...t, homeSessionId: (await api.call("teammates.home", { id: t.id })).sessionId };
  };
  const team = {
    planner: await make("Planner", { shape: "circle", color: "orange" }, "Keeps the plan and hands out the work.", { lead: true }),
    builder: await make("Builder", { shape: "circle", color: "blue" }, "Builds what the plan asks for."),
  };
  const dbPath = path.join(app.home, "realm.db");
  const db = new DatabaseSync(dbPath, { timeout: 10_000 });
  seed(db, space.id, team);
  const id = db.prepare("SELECT id FROM team_board WHERE pr_number = ?").get(MOVER).id;
  /** The mover's checks, as the pull request watcher writes them. */
  const checks = (state, movedAt) => db.prepare("UPDATE team_board SET checks = ?, moved_at = ? WHERE id = ?").run(state, movedAt, id);
  const load = `${STORE}.getState().loadTeamBoard(${js(space.id)})`;
  /** Where the mover stands every frame from the board being read again, for `ms`. */
  const follow = (ms) => ev(`(async () => {
    const seen = []; let on = true; const t0 = performance.now();
    const look = () => { const c = document.querySelector('.tm-col-card[data-entry="${id}"]');
      if (c) { const r = c.getBoundingClientRect(); seen.push({ t: Math.round(performance.now() - t0), x: Math.round(r.left), y: Math.round(r.top), column: c.closest(".tm-col").getAttribute("aria-label"), moving: c.getAnimations().length,
        over: document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2)?.closest(".tm-col-card") === c }); }
      if (on) requestAnimationFrame(look); };
    await ${load};
    requestAnimationFrame(look);
    await new Promise((r) => setTimeout(r, ${ms})); on = false;
    return seen; })()`);
  const columnLeft = (label) => ev(`Math.round([...document.querySelectorAll(".tm-col")].find((c) => c.getAttribute("aria-label") === ${js(label)}).getBoundingClientRect().left)`);

  await main.eval(`require("electron").BrowserWindow.getAllWindows()[0].setSize(${W}, ${H})`);
  await page.send("Emulation.setDeviceMetricsOverride", { width: W, height: H, deviceScaleFactor: 1, mobile: false });
  for (const [key, value] of Object.entries(HIS)) await api.call("settings.set", { key, value });
  // Asked again until it shows: the setup session can still take the pane just after boot.
  await until(() => ev(`(() => { if (document.querySelector(".tm-board .tm-col-card")) return true;
    ${STORE}.getState().openSpacePage(${js(space.id)}, "team"); return false; })()`), 30_000, "the board");
  await page.send("Input.dispatchMouseEvent", { type: "mouseMoved", x: W - 4, y: H - 4 });

  for (const [mode, reduced] of [["dark", false], ["light", false], ["dark", true], ["light", true]]) {
    const tag = `${mode}${reduced ? "-reduced" : ""}`;
    await api.call("settings.set", { key: "ui.theme", value: mode });
    await until(() => ev(`document.documentElement.dataset.mode === ${js(mode)}`), 10_000, `${mode} mode`);
    await ev(`window.realm.motion.set(${js(reduced ? "on" : "off")})`);
    await until(() => ev(`matchMedia("(prefers-reduced-motion: reduce)").matches === ${reduced}`), 10_000, "the motion setting");
    checks("running", Date.now() - 20 * 60_000);
    await ev(`(async () => { await ${load}; document.querySelector(".tm-board").scrollIntoView({ block: "start" }); return true; })()`);
    await sleep(1200);
    const from = await ev(`document.querySelector('.tm-col-card[data-entry="${id}"]')?.closest(".tm-col").getAttribute("aria-label") ?? null`);
    const [working, review] = [await columnLeft("Working"), await columnLeft("In review")];
    const f = film(`glide-${tag}`);
    await f.start();
    checks("passed", Date.now());
    const seen = await follow(900);
    await sleep(400);
    await f.stop();
    await ev(`(async () => { await new Promise((r) => requestAnimationFrame(r)); return true; })()`);
    const last = seen.at(-1);
    const between = seen.filter((s) => s.x > working + 4 && s.x < review - 4);
    const summary = { from, working, review, frames: seen.length, between: between.length, path: seen.filter((_, i) => i % 3 === 0).map((s) => [s.t, s.x, s.y, s.moving]) };
    row(`${tag}: the card starts in Working and ends in In review`, from === "Working" && last?.column === "In review" && Math.abs(last.x - review) <= 1, summary);
    if (!reduced) {
      row(`${tag}: mid-move frames show the card between the columns`, between.length >= 3 && seen.some((s) => s.moving > 0), summary);
      row(`${tag}: it passes over the cards stepping aside for it`, seen.every((s) => s.over), seen.filter((s) => !s.over));
    }
    else row(`${tag}: under Reduce motion the card is simply in its new column`, between.length === 0 && seen.every((s) => s.moving === 0 && Math.abs(s.x - review) <= 1), summary);
  }
  await ev(`window.realm.motion.set("off")`);
  db.close();
  api.close();
} catch (err) {
  row("the check ran to the end", false, String(err?.stack ?? err));
  await app.screenshot(path.join(OUT, "failure.png")).catch(() => {});
} finally {
  await app.stop();
  fs.rmSync(work, { recursive: true, force: true });
}
