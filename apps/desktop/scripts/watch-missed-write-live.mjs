/**
 * Throwaway: does Realm's DocumentWatcher (the real one, from apps/server/src) report a write to an open
 * file when another folder's watch opens or closes just after it? No app; Node on the runner, the
 * watcher loaded through tsx. For each case, TRIALS writes from outside, each followed after `delay` ms
 * by nothing, a watch on another folder, or closing one, counting the writes never reported within
 * 800 ms. Then TRIALS saves done the way Realm saves (atomic write, then noteWrite), each followed by a
 * new folder watch, counting any reported as an outside edit.
 */
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createRequire } from "node:module";
import { pathToFileURL } from "node:url";

const TRIALS = Number(process.env.LIVE_TRIALS ?? 40);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const server = path.resolve("apps/server");
const { tsImport } = createRequire(path.join(server, "package.json"))("tsx/esm/api");
const here = import.meta.url;
const { DocumentWatcher } = await tsImport(pathToFileURL(path.join(server, "src/documents/watcher.ts")).href, here);
const { hashText, writeAtomic } = await tsImport(pathToFileURL(path.join(server, "src/documents/files.ts")).href, here);

const root = fs.mkdtempSync(path.join(os.tmpdir(), "watch-missed-write-"));
const paper = path.join(root, "paper");
fs.mkdirSync(paper);
const file = path.join(paper, "main.tex");
fs.writeFileSync(file, "start\n");
const heard = [];
const w = new DocumentWatcher((abs, hash) => { if (abs === file) heard.push(hash); });
await w.watch(file);
await sleep(500);

const results = [];
let n = 0;
const otherFile = () => {
  const d = path.join(root, `other-${n++}`);
  fs.mkdirSync(d);
  const f = path.join(d, "notes.md");
  fs.writeFileSync(f, "x\n");
  return f;
};
const until = async (ok, ms) => { const end = Date.now() + ms; while (!ok() && Date.now() < end) await sleep(10); return ok(); };

for (const [action, delays] of [["none", [0]], ["open", [0, 5, 15]], ["close", [0, 5, 15]]]) {
  for (const delay of delays) {
    let lost = 0;
    for (let i = 0; i < TRIALS; i++) {
      const other = otherFile();
      if (action === "close") { await w.watch(other); await sleep(400); }
      const text = `write ${n}\n`;
      fs.writeFileSync(file, text);
      if (delay) await sleep(delay);
      if (action === "open") await w.watch(other);
      if (action === "close") w.unwatch(other);
      if (!(await until(() => heard.includes(hashText(text)), 800))) lost++;
      if (action === "open") w.unwatch(other);
      await sleep(400);
    }
    results.push({ action, delay, trials: TRIALS, lost });
    console.log(`CASE ${action} after ${delay} ms: ${lost} of ${TRIALS} writes unreported`);
  }
}

let echoes = 0;
for (let i = 0; i < TRIALS; i++) {
  const other = otherFile();
  const text = `realm save ${n}\n`;
  const before = heard.length;
  await writeAtomic(file, text);
  w.noteWrite(file, hashText(text));
  await w.watch(other);
  await sleep(800);
  if (heard.length > before) echoes++;
  w.unwatch(other);
  await sleep(400);
}
console.log(`CASE own save then open: ${echoes} of ${TRIALS} reported as outside edits`);

w.close();
fs.rmSync(root, { recursive: true, force: true });
const none = results.filter((r) => r.action === "none").reduce((s, r) => s + r.lost, 0);
const changed = results.filter((r) => r.action !== "none").reduce((s, r) => s + r.lost, 0);
const total = results.filter((r) => r.action !== "none").reduce((s, r) => s + r.trials, 0);
console.log("RESULTS " + JSON.stringify({ node: process.version, platform: process.platform, results, echoes }));
console.log(`${none + changed === 0 && echoes === 0 ? "PASS" : "FAIL"} unreported: none ${none} of ${TRIALS}, open or close ${changed} of ${total}; own saves reported ${echoes} of ${TRIALS}`);
