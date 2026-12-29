/**
 * Throwaway: does a write go unheard by a directory `fs.watch` when another watch is opened or closed
 * just after it? No app; plain Node on the runner. For each case, TRIALS writes to a file in a watched
 * folder, each followed after `delay` ms by nothing, a new watch on another folder, or closing one, and
 * counts the writes whose event never came within 500 ms.
 */
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const TRIALS = Number(process.env.LIVE_TRIALS ?? 40);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const root = fs.mkdtempSync(path.join(os.tmpdir(), "fsevents-restart-"));
const watched = path.join(root, "paper");
fs.mkdirSync(watched);
const file = path.join(watched, "main.tex");
fs.writeFileSync(file, "start\n");
let heard = 0;
const w = fs.watch(watched, { persistent: false });
w.on("change", (_e, name) => { if (String(name) === "main.tex") heard++; });
await sleep(500);

const results = [];
let n = 0;
for (const action of ["none", "open", "close"]) {
  for (const delay of [0, 5, 15, 40]) {
    let lost = 0;
    for (let i = 0; i < TRIALS; i++) {
      const other = path.join(root, `other-${n++}`);
      fs.mkdirSync(other);
      const extra = action === "close" ? fs.watch(other, { persistent: false }) : null;
      if (extra) await sleep(300);
      const before = heard;
      fs.writeFileSync(file, `write ${n}\n`);
      if (delay) await sleep(delay);
      let opened = null;
      if (action === "open") opened = fs.watch(other, { persistent: false });
      if (extra) extra.close();
      await sleep(500);
      if (heard === before) lost++;
      opened?.close();
      await sleep(300);
    }
    results.push({ action, delay, trials: TRIALS, lost });
    console.log(`CASE ${action} after ${delay} ms: ${lost} of ${TRIALS} writes unheard`);
  }
}
w.close();
fs.rmSync(root, { recursive: true, force: true });
console.log("RESULTS " + JSON.stringify({ node: process.version, platform: process.platform, results }));
const none = results.filter((r) => r.action === "none").reduce((s, r) => s + r.lost, 0);
const changed = results.filter((r) => r.action !== "none").reduce((s, r) => s + r.lost, 0);
console.log(`${none === 0 && changed > 0 ? "PASS" : "FAIL"} writes are lost only when a watch opens or closes just after: none ${none}, open or close ${changed}`);
