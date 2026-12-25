/**
 * Live check: Settings ▸ Storage on a scratch home seeded with every row, its dry runs held to
 * unique-bytes.py, and every cleanup run through the page.
 *
 *   pnpm build && node apps/desktop/scripts/storage-page-live.mjs [unique-bytes-exact.py]
 *
 * Boots the built app quietly through live-app.mjs (own ports, scripted agent, Laya's auto-install off)
 * and seeds what the page measures, for real:
 *   - realm.db with unused pages (a table filled and dropped);
 *   - a space whose folder is a git repository with an origin, a node_modules, and four worktrees
 *     whose node_modules are APFS clones of it (`cp -c`): two clean, one with an uncommitted file, one
 *     with a commit no remote has;
 *   - Service Worker storage in two profiles' partitions, made by a page that registers a worker and
 *     fills Cache Storage, in a hidden window on each partition;
 *   - a Laya install's shape (venv, model cache, marker) beside its log and a recording;
 *   - backups: a folder holding a clone of a file the home keeps, and a database copy;
 *   - Claude transcripts (CLAUDE_CONFIG_DIR is scratch) of two removed worktrees, a live one and a
 *     project elsewhere, which the row does not count.
 *
 * Then: every entry each confirm lists, and each row's total, is measured again by unique-bytes.py's
 * own code (the exact-bytes shim named as the argument) and must agree to the byte. The page is
 * captured in dark and light, with a confirm open; each cleanup is confirmed through its sheet, and
 * what is left on disk is checked. Writes PNGs, report-before.json, report-after.json and proof.json
 * to LIVE_OUT_DIR. Nothing is billed; nothing outside the scratch folders is touched.
 */
import { execFileSync, spawn } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { randomBytes } from "node:crypto";
import { daemonToken, tokenProtocols } from "./lib/daemon-token.mjs";
import { desktopRoot, freePort, launchLiveApp, sleep, until } from "./lib/live-app.mjs";
import { MOD_KEY } from "./lib/mod-key.mjs";

const OUT = process.env.LIVE_OUT_DIR ?? path.join(os.tmpdir(), "realm-storage-page-live");
const EXACT = path.resolve(process.argv[2] ?? path.join(os.homedir(), "Desktop/Home/Work/Projects/realm-scratch/asks/2026-11-25/storage-page/unique-bytes-exact.py"));
fs.mkdirSync(OUT, { recursive: true });
const MB = 1024 * 1024;

const row = (name, pass, observed) => {
  if (!pass) process.exitCode = 1;
  console.log(`${pass ? "PASS" : "FAIL"} ${name} ${JSON.stringify(observed)}`);
};
const git = (cwd, ...args) => execFileSync("git", ["-c", "user.email=t@example.com", "-c", "user.name=t", "-c", "commit.gpgsign=false", ...args], { cwd, encoding: "utf8" });
const write = (file, bytes) => { fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, randomBytes(bytes)); };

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
    call: (method, params = {}) => new Promise((res, rej) => {
      const i = String(++id);
      pending.set(i, (msg) => (msg.ok ? res(msg.result) : rej(new Error(`${method}: ${msg.error?.message}`))));
      ws.send(JSON.stringify({ id: i, method, params }));
    }),
    close: () => ws.close(),
  };
}

const seed = fs.mkdtempSync(path.join(os.tmpdir(), "realm-storage-seed-"));
const claudeDir = path.join(seed, "claude");
const servers = [];
const serve = async (dir) => {
  const port = await freePort();
  const p = spawn("python3", ["-m", "http.server", String(port), "--bind", "127.0.0.1"], { cwd: dir, stdio: "ignore" });
  servers.push(p);
  await until(() => fetch(`http://127.0.0.1:${port}/`).then((r) => r.ok), 10_000, `http on ${dir}`);
  return `http://127.0.0.1:${port}`;
};
process.on("exit", () => { for (const p of servers) p.kill(); });

// The page that leaves Service Worker storage behind: a worker, and Cache Storage it can serve from.
const site = path.join(seed, "site");
fs.mkdirSync(site, { recursive: true });
fs.writeFileSync(path.join(site, "sw.js"), "self.addEventListener('fetch', () => {});\n");
fs.writeFileSync(path.join(site, "index.html"), `<!doctype html><title>loading</title><script>
(async () => {
  await navigator.serviceWorker.register("sw.js");
  await navigator.serviceWorker.ready;
  const mb = Number(location.hash.slice(1)) || 8;
  const cache = await caches.open("big");
  for (let i = 0; i < mb; i++) {
    const b = new Uint8Array(1024 * 1024);
    for (let o = 0; o < b.length; o += 65536) crypto.getRandomValues(b.subarray(o, o + 65536));
    await cache.put("/blob-" + i, new Response(b));
  }
  document.title = "ready";
})().catch((e) => { document.title = "failed " + e.message; });
</script>`);

const rendererUrl = `${await serve(path.join(desktopRoot, "out/renderer"))}/index.html`;
const siteUrl = await serve(site);
const bin = path.join(desktopRoot, "native/bin/diskusage");
const app = await launchLiveApp({
  name: "storage-page", rendererUrl, inspect: true,
  env: { CLAUDE_CONFIG_DIR: claudeDir, REALM_DISKUSAGE_BIN: bin, REALM_NO_LAYA_AUTO_INSTALL: "1" },
});
const { page, main, home } = app;

/** One query, measured again by unique-bytes.py's own code. */
const exact = (targets, keep) => JSON.parse(execFileSync("python3", ["-I", EXACT, ...targets, ...(keep.length ? ["--keep", ...keep] : [])], { encoding: "utf8" }));

const openStorage = async () => {
  await page.eval(`(async () => {
    if (!document.querySelector(".settings-page-pane")) {
      window.dispatchEvent(new KeyboardEvent("keydown", { key: "k", ${MOD_KEY}: true, bubbles: true }));
      for (let i = 0; i < 40 && !document.querySelector(".palette input"); i++) await new Promise((r) => setTimeout(r, 25));
      const input = document.querySelector(".palette input");
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value").set.call(input, "settings");
      input.dispatchEvent(new Event("input", { bubbles: true }));
      for (let i = 0; i < 40; i++) {
        const hit = [...document.querySelectorAll(".palette-list [role=option], .palette-list button")].find((b) => /open settings/i.test(b.textContent));
        if (hit) { hit.click(); break; }
        await new Promise((r) => setTimeout(r, 25));
      }
    }
    for (let i = 0; i < 80 && !document.querySelector(".settings-page-pane"); i++) await new Promise((r) => setTimeout(r, 25));
    const t = [...document.querySelectorAll(".settings-tab")].find((l) => l.textContent.trim() === "Storage");
    (t?.querySelector("input") ?? t)?.click();
    return true;
  })()`);
  await until(() => page.eval(`!!document.querySelector('[data-storage-clean="worktrees"]')`), 120_000, "the Storage page, measured");
};
/** The page, top to bottom, at its laid-out height. */
const capture = async (file, whole = false) => {
  // The window's ground is the Mac's material, which a DOM capture does not hold: the theme's page
  // colour is laid under the page for the picture, so light ink is not read against nothing.
  await page.eval(`document.documentElement.style.background = getComputedStyle(document.documentElement).getPropertyValue("--page").trim()`);
  // The pointer is parked in the window's corner, so no row is lit and no tooltip is up.
  await page.send("Input.dispatchMouseEvent", { type: "mouseMoved", x: 2, y: 2 });
  await sleep(400);
  const box = await page.eval(`(() => { const c = document.querySelector(".page-content") ?? document.querySelector(".settings-page-pane");
    const b = c.getBoundingClientRect(); return { x: Math.floor(b.left), y: Math.floor(b.top), width: Math.ceil(b.width), height: Math.ceil(b.height) }; })()`);
  // A sheet is centred on the window, not the column, so a confirm is taken whole.
  const shot = await app.screenshot(path.join(OUT, file), whole ? undefined : box);
  await page.eval(`document.documentElement.style.background = ""`);
  return shot;
};
const sheetEntries = () => page.eval(`[...document.querySelectorAll(".storage-confirm [data-entry]")].map((li) => li.getAttribute("data-entry"))`);
const confirmRow = async (kind) => {
  await page.eval(`document.querySelector('[data-storage-clean="${kind}"] button').click()`);
  await until(() => page.eval(`!!document.querySelector('.storage-confirm[data-kind="${kind}"]')`), 5_000, `${kind}'s confirm`);
};
const pressConfirm = async (kind) => {
  await page.eval(`document.querySelector('.storage-confirm .btn.danger').click()`);
  await until(() => page.eval(`!document.querySelector('.storage-confirm')`), 120_000, `${kind}'s cleanup`);
  await until(() => page.eval(`!document.querySelector('[data-storage-clean] .spinner') && /${"(Compacted|Removed|Cleared|Uninstalled|Deleted|kept|Not done)"}/.test(document.querySelector('[data-storage-clean="${kind}"] .settings-row-detail').textContent)`), 120_000, `${kind}'s result`);
  // …and the page has measured again, so the next confirm lists the disk as it is now.
  await until(() => page.eval(`![...document.querySelectorAll(".ram-total .btn")].some((b) => b.disabled)`), 120_000, "the measurement after it");
  return page.eval(`document.querySelector('[data-storage-clean="${kind}"] .settings-row-detail').textContent`);
};

try {
  await until(() => page.eval(`!!document.querySelector('.onboarding input:not([type=radio])')`), 30_000, "onboarding");
  await page.eval(`(() => {
    const input = document.querySelector('.onboarding input:not([type=radio])');
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value").set.call(input, "Realm");
    input.dispatchEvent(new Event("input", { bubbles: true }));
    input.closest("form").requestSubmit(); return true; })()`);
  await until(() => page.eval(`!!document.querySelector('.composer')`), 30_000, "composer");
  await page.send("Emulation.setDeviceMetricsOverride", { width: 1280, height: 1400, deviceScaleFactor: 2, mobile: false });
  const api = rpc(app.ports.server, await daemonToken(home));
  await api.ready;
  for (const key of ["ui.groundAlpha", "ui.paneAlpha"]) await api.call("settings.set", { key, value: 100 });

  /* ---- seed ---- */
  const [work] = await api.call("profiles.list");
  const personal = await api.call("profiles.create", { name: "Personal" });
  const space = await api.call("spaces.create", { profileId: work.id, name: "Versed", icon: "book", color: "#30a46c" });
  const repo = space.folderPath;
  const origin = path.join(seed, "origin.git");
  git(seed, "init", "-q", "--bare", origin);
  fs.mkdirSync(repo, { recursive: true });
  git(repo, "init", "-q", "-b", "main");
  fs.writeFileSync(path.join(repo, ".gitignore"), "node_modules\n");
  fs.writeFileSync(path.join(repo, "README.md"), "# Versed\n");
  git(repo, "add", "."); git(repo, "commit", "-q", "-m", "init");
  git(repo, "remote", "add", "origin", origin); git(repo, "push", "-q", "-u", "origin", "main");
  for (const f of ["react.js", "electron.bin", "typescript.js"]) write(path.join(repo, "node_modules", f), 16 * MB);
  const trees = {};
  for (const [key, title] of [["paywall", "Fix the paywall"], ["readme", "Tidy the README"], ["onboarding", "Draft the onboarding"], ["parser", "Try a new parser"]]) {
    const wt = await api.call("environments.createWorktree", { spaceId: space.id, title });
    execFileSync("cp", ["-c", "-R", path.join(repo, "node_modules"), path.join(wt.path, "node_modules")]);
    trees[key] = wt;
  }
  write(path.join(trees.paywall.path, "node_modules", ".cache", "own.bin"), 6 * MB);
  fs.appendFileSync(path.join(trees.onboarding.path, "README.md"), "wip\n");
  fs.writeFileSync(path.join(trees.parser.path, "parser.ts"), "export {};\n");
  git(trees.parser.path, "add", "."); git(trees.parser.path, "commit", "-q", "-m", "parser");

  // realm.db's unused pages: a table filled and dropped, its pages left on the freelist.
  execFileSync("sqlite3", [path.join(home, "realm.db"), ".timeout 10000",
    "CREATE TABLE storage_live_junk (b BLOB)", "WITH RECURSIVE n(i) AS (SELECT 1 UNION ALL SELECT i + 1 FROM n WHERE i < 24) INSERT INTO storage_live_junk SELECT randomblob(1048576) FROM n",
    "DROP TABLE storage_live_junk", "PRAGMA wal_checkpoint(TRUNCATE)"]);

  // Laya's install, beside what the person made: the log and a recording stay through an uninstall.
  const laya = path.join(home, "laya");
  write(path.join(laya, "venv", "bin", "python"), 2 * MB);
  write(path.join(laya, "venv", "lib", "torch.dylib"), 24 * MB);
  write(path.join(laya, "hf", "hub", "model.safetensors"), 30 * MB);
  fs.writeFileSync(path.join(laya, "installed.json"), JSON.stringify({ version: "0.3.21" }));
  write(path.join(laya, "decisions.jsonl"), 1 * MB);
  write(path.join(laya, "recordings", "r1", "screens.jsonl"), 1 * MB);

  // Backups: one holding a clone of a file the home keeps, so part of it is not freed.
  const backups = path.join(home, "backups");
  fs.mkdirSync(path.join(backups, "pre-v0.4.0"), { recursive: true });
  execFileSync("cp", ["-c", path.join(repo, "node_modules", "react.js"), path.join(backups, "pre-v0.4.0", "react.js")]);
  write(path.join(backups, "pre-v0.4.0", "realm.db"), 8 * MB);
  write(path.join(backups, "realm-before-2.1.0-rc.2.db"), 10 * MB);

  // Claude's transcripts: two of removed worktrees, one of a live worktree, one of a project elsewhere.
  // Each folder is named as Claude names it, for its cwd.
  const transcript = (cwd, mb) => {
    const dir = path.join(claudeDir, "projects", cwd.replace(/[^a-zA-Z0-9]/g, "-"));
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(path.join(dir, "s.jsonl"), `${JSON.stringify({ type: "user", cwd, sessionId: path.basename(dir) })}\n${randomBytes(mb * MB).toString("base64")}\n`);
    return dir;
  };
  const goneA = transcript(path.join(home, "worktrees", space.id, "old-login"), 3);
  const goneB = transcript(path.join(home, "worktrees", space.id, "old-docs"), 2);
  const alive = transcript(trees.onboarding.path, 1);
  const elsewhere = transcript("/Users/someone/project", 4);

  // Service Worker storage in both profiles' partitions, made by the page above in hidden windows.
  const made = await main.eval(`(async () => {
    const { BrowserWindow } = require("electron");
    const out = {};
    for (const [partition, mb] of [["persist:browser", 24], [${JSON.stringify(personal.browserPartition)}, 8]]) {
      const w = new BrowserWindow({ show: false, webPreferences: { partition } });
      await w.loadURL(${JSON.stringify(siteUrl)} + "/index.html#" + mb);
      for (let i = 0; i < 300 && w.webContents.getTitle() === "loading"; i++) await new Promise((r) => setTimeout(r, 100));
      out[partition] = w.webContents.getTitle();
      w.destroy();
    }
    return out;
  })()`);
  row("both partitions hold Service Worker storage", Object.values(made).every((t) => t === "ready"), made);

  /* ---- the report, and its dry runs against unique-bytes.py ---- */
  await openStorage();
  const report = await api.call("storage.report", { fresh: true });
  fs.writeFileSync(path.join(OUT, "report-before.json"), JSON.stringify(report, null, 2));
  row("measured by each file's extents", report.method === "extents", report.method);
  row("every row is there", ["database", "worktrees", "browser", "laya", "backups", "transcripts"].every((k) => report.items.some((i) => i.kind === k)), report.items.map((i) => i.kind));

  const proof = [];
  for (const item of report.items) {
    if (item.kind === "database") continue;
    const taken = item.entries.filter((e) => e.keptBecause === null);
    for (const e of taken) {
      const py = exact([e.path], e.keep);
      proof.push({ kind: item.kind, id: e.id, path: e.path, server: { physical: e.bytes, freed: e.freedBytes }, uniqueBytes: { physical: py.physical, freed: py.freed } });
    }
    if (taken.length > 0) {
      const py = exact(taken.map((e) => e.path), item.keep);
      proof.push({ kind: item.kind, id: "(the button's total)", server: { freed: item.freedBytes }, uniqueBytes: { freed: py.freed } });
    }
    // The transcripts row counts Realm's folders in Claude's projects, not the person's own projects.
    const whole = exact(item.kind === "transcripts" ? [goneA, goneB, alive] : [item.path], []);
    proof.push({ kind: item.kind, id: "(the row's size)", path: item.path, server: { physical: item.bytes }, uniqueBytes: { physical: whole.physical } });
  }
  fs.writeFileSync(path.join(OUT, "proof.json"), JSON.stringify(proof, null, 2));
  // The browser row's own size is Chromium's live folder, written between the two reads; every number
  // a confirm shows, that row's included, is held to the byte.
  const live = (p) => p.kind === "browser" && p.id === "(the row's size)";
  const mismatched = proof.filter((p) => !live(p) && Object.keys(p.server).some((k) => p.server[k] !== p.uniqueBytes[k]));
  row(`all ${proof.filter((p) => !live(p)).length} dry-run and row sizes agree with unique-bytes.py to the byte`, mismatched.length === 0, mismatched);
  const partitions = proof.find(live);
  row("the live partitions folder agrees within 5%", Math.abs(partitions.server.physical - partitions.uniqueBytes.physical) <= partitions.uniqueBytes.physical * 0.05, partitions);

  const wt = report.items.find((i) => i.kind === "worktrees");
  const kept = Object.fromEntries(wt.entries.map((e) => [e.label, e.keptBecause]));
  row("the worktree with an uncommitted file and the one with an unpushed commit stay", kept["realm/draft-the-onboarding"] === "Has 1 uncommitted file" && kept["realm/try-a-new-parser"] === "Has 1 unpushed commit", kept);
  const paywall = wt.entries.find((e) => e.label === "realm/fix-the-paywall");
  row("a cloned worktree frees only its own blocks, not du's count", paywall.freedBytes < 8 * MB && paywall.bytes > 50 * MB, { bytes: paywall.bytes, freed: paywall.freedBytes });
  const db = report.items.find((i) => i.kind === "database");
  const pages = (sql) => Number(execFileSync("sqlite3", [path.join(home, "realm.db"), sql], { encoding: "utf8" }).trim());
  // The app goes on writing realm.db between the two reads, so the freelist is read again close by.
  const freelist = pages("PRAGMA freelist_count") * pages("PRAGMA page_size");
  row("realm.db's unused pages are the freelist's", Math.abs(db.entries[0].freedBytes - freelist) <= freelist * 0.05 && db.entries[0].freedBytes >= 20 * MB, { report: db.entries[0].freedBytes, sqlite: freelist });
  const tr = report.items.find((i) => i.kind === "transcripts");
  row("only the removed worktrees' transcripts are offered", JSON.stringify(tr.entries.map((e) => e.path).sort()) === JSON.stringify([goneA, goneB].sort()), tr.entries.map((e) => e.path));

  /* ---- captures ---- */
  await page.eval(`document.querySelector('[data-storage="worktrees"] details').open = true`);
  for (const mode of ["dark", "light"]) {
    await api.call("settings.set", { key: "ui.theme", value: mode });
    await until(() => page.eval(`document.documentElement.dataset.mode === "${mode}"`), 5_000, mode);
    await capture(`storage-branch-${mode}.png`);
  }
  await confirmRow("worktrees");
  row("the worktrees confirm lists exactly the clean ones", JSON.stringify((await sheetEntries()).sort()) === JSON.stringify([trees.paywall.id, trees.readme.id].sort()), await sheetEntries());
  await capture("storage-confirm-light.png", true);
  await api.call("settings.set", { key: "ui.theme", value: "dark" });
  await until(() => page.eval(`document.documentElement.dataset.mode === "dark"`), 5_000, "dark");
  await capture("storage-confirm-dark.png", true);

  /* ---- every cleanup, through its sheet ---- */
  const results = {};
  results.worktrees = await pressConfirm("worktrees");
  row("removing takes the clean worktrees and leaves the two holding work", !fs.existsSync(trees.paywall.path) && !fs.existsSync(trees.readme.path) && fs.existsSync(trees.onboarding.path) && fs.existsSync(trees.parser.path), results.worktrees);
  const dbBefore = fs.statSync(path.join(home, "realm.db")).size;
  await confirmRow("database");
  results.database = await pressConfirm("database");
  row("compacting leaves realm.db in place, smaller, with no unused pages", fs.existsSync(path.join(home, "realm.db")) && pages("PRAGMA freelist_count") === 0 && fs.statSync(path.join(home, "realm.db")).size < dbBefore, { before: dbBefore, after: fs.statSync(path.join(home, "realm.db")).size, result: results.database });
  await confirmRow("browser");
  results.browser = await pressConfirm("browser");
  await confirmRow("laya");
  results.laya = await pressConfirm("laya");
  row("uninstalling Laya takes its install and keeps the log and the recording", !fs.existsSync(path.join(laya, "venv")) && !fs.existsSync(path.join(laya, "hf")) && fs.existsSync(path.join(laya, "decisions.jsonl")) && fs.existsSync(path.join(laya, "recordings", "r1", "screens.jsonl")), results.laya);
  await confirmRow("backups");
  results.backups = await pressConfirm("backups");
  row("deleting backups empties the folder and nothing else", fs.readdirSync(backups).length === 0 && fs.existsSync(path.join(repo, "node_modules", "react.js")), results.backups);
  await confirmRow("transcripts");
  results.transcripts = await pressConfirm("transcripts");
  row("deleting transcripts takes the removed worktrees' only", !fs.existsSync(goneA) && !fs.existsSync(goneB) && fs.existsSync(alive) && fs.existsSync(elsewhere), results.transcripts);

  const after = await api.call("storage.report", { fresh: true });
  fs.writeFileSync(path.join(OUT, "report-after.json"), JSON.stringify({ results, report: after }, null, 2));
  const offered = Object.fromEntries(after.items.map((i) => [i.kind, i.entries.filter((e) => e.keptBecause === null).length]));
  row("after every cleanup, nothing it took is offered again", offered.database === 0 && offered.worktrees === 0 && offered.laya === 0 && offered.backups === 0 && offered.transcripts === 0, offered);
  const shown = await page.eval(`Object.fromEntries([...document.querySelectorAll("[data-storage-clean]")].map((r) => [r.dataset.storageClean, r.querySelector("button").disabled]))`);
  row("and the page agrees: only browser data can still be cleared", Object.entries(shown).every(([k, off]) => off === (k !== "browser")), shown);
  const sw = (r) => r.items.find((i) => i.kind === "browser").entries.reduce((n, e) => n + e.bytes, 0);
  row("clearing Service Worker storage gives most of it back", sw(after) < sw(report) / 4, { before: sw(report), after: sw(after), result: results.browser });
  await capture("storage-after-dark.png");
  api.close();
} finally {
  await app.stop();
  for (const p of servers) p.kill();
  fs.rmSync(seed, { recursive: true, force: true });
}
console.log(`captures in ${OUT}`);
