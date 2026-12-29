// SHAS.json for the Mac test's builds: both shas, the Electron they were built with, and every file's hash.
//   node shas.mjs <stage-dir> <before-sha> <after-sha> <electron-version> <electron-zip>
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";

const [stage, before, after, electron, zip] = process.argv.slice(2);
const sha = (f) => crypto.createHash("sha256").update(fs.readFileSync(f)).digest("hex");
function hashes(dir, base = dir, out = {}) {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) hashes(p, base, out);
    else if (e.isFile()) out[path.relative(base, p)] = sha(p);
  }
  return out;
}
const files = { before: hashes(path.join(stage, "before")), after: hashes(path.join(stage, "after")), shared: hashes(path.join(stage, "server-node_modules")) };
fs.writeFileSync(path.join(stage, "SHAS.json"), JSON.stringify({ before, after, electron, electronZipSha256: sha(zip), files }, null, 1));
console.log(`before ${Object.keys(files.before).length} files, after ${Object.keys(files.after).length}, shared ${Object.keys(files.shared).length}`);
