// Time from launch to the first window's page, on one scratch userData kept across launches, so the
// first launch has no cached login-shell PATH and the later ones do (login-path-cache.ts).
//
//   pnpm build && node apps/desktop/scripts/startup-path-live.mjs [label] [launches] [out.json]
//
// Each launch is quiet (live-app.mjs), on a fresh scratch REALM_HOME; only userData is shared.
// Writes one JSON line per run, appended to out.json when given, so main and a branch can be
// compared from the same file.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { launchLiveApp } from "./lib/live-app.mjs";

const label = process.argv[2] ?? "run";
const launches = Number(process.argv[3] ?? 3);
const out = process.argv[4] ?? null;
const userData = fs.mkdtempSync(path.join(os.tmpdir(), "realm-startup-userdata-"));
const cacheFile = path.join(userData, "login-shell-path.json");

const runs = [];
try {
  for (let i = 0; i < launches; i++) {
    const cached = fs.existsSync(cacheFile);
    const t0 = performance.now();
    const app = await launchLiveApp({ name: "startup-path", env: { LIVE_USER_DATA: userData }, timeoutMs: 60_000 });
    const firstPageMs = Math.round(performance.now() - t0);
    let pathEntries = null;
    try {
      // The window's page answers only after the server it talks to is up, so this is a usable app.
      pathEntries = await app.page.eval("document.readyState");
    } finally {
      await app.stop();
    }
    runs.push({ launch: i + 1, cacheBefore: cached, firstPageMs, readyState: pathEntries });
    process.stdout.write(`${label} launch ${i + 1} (cache ${cached ? "warm" : "cold"}): ${firstPageMs} ms to first page\n`);
  }
} finally {
  fs.rmSync(userData, { recursive: true, force: true });
}
const line = JSON.stringify({ label, at: new Date().toISOString(), shell: process.env.SHELL ?? null, runs });
if (out) fs.appendFileSync(out, `${line}\n`);
process.stdout.write(`${line}\n`);
