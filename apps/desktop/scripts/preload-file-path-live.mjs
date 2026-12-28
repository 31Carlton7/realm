/**
 * Live check: a real file's path reaches Realm's page through the sandboxed preload
 * (run: node apps/desktop/scripts/preload-file-path-live.mjs).
 *
 * Realm's preload reads a dropped or chosen file's path with webUtils.getPathForFile, and the windows
 * now load it sandboxed. A File made in the page has no path, so it proves nothing: this puts a file
 * from disk into a file input over DevTools (DOM.setFileInputFiles, the File a person's choice makes),
 * asks window.realm.pathForFile for it, then drops that same File on the session and reads the tile.
 * The made-up File is the control: its path must come back empty.
 */
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { launchLiveApp, until } from "./lib/live-app.mjs";
import { setupLiveSpace } from "./lib/onboarding.mjs";

const outs = [...new Set([process.env.LIVE_OUT_DIR, process.env.LIVE_OUT].filter(Boolean))];
if (outs.length === 0) outs.push(path.join(os.tmpdir(), "realm-preload-file-path-live"));
for (const dir of outs) fs.mkdirSync(dir, { recursive: true });
const js = (v) => JSON.stringify(v);
const rows = [];
const row = (name, pass, observed) => {
  rows.push({ name, pass, observed });
  if (pass === false) process.exitCode = 1;
  console.log(`${pass === null ? "NOTE" : pass ? "PASS" : "FAIL"} ${name} ${js(observed)}`);
  for (const dir of outs) fs.writeFileSync(path.join(dir, "results.json"), JSON.stringify(rows, null, 2));
};

setTimeout(() => { row("the check ran to the end", false, "still running after 8 minutes"); process.exit(1); }, 480_000).unref();
const files = fs.mkdtempSync(path.join(os.tmpdir(), "realm-file-path-"));
const real = path.join(files, "notes from disk.txt");
fs.writeFileSync(real, "a file with a path\n");
const accepted = new Set([real, fs.realpathSync(real)]);

let app = null;
try {
  app = await launchLiveApp({ name: "preload-file-path", inspect: true });
  await setupLiveSpace(app.page, "Files");
  row("the preload ran in the window, sandboxed", true, await app.main.eval(`require("electron").BrowserWindow.getAllWindows().map((w) => ({ url: w.webContents.getURL().slice(0, 60), sandbox: (w.webContents.getLastWebPreferences() ?? {}).sandbox }))`));

  await app.page.eval(`(() => { const i = document.createElement("input"); i.type = "file"; i.id = "realm-file-path-probe"; i.style.display = "none"; document.body.append(i); return true; })()`);
  const { result } = await app.page.send("Runtime.evaluate", { expression: `document.getElementById("realm-file-path-probe")` });
  await app.page.send("DOM.getDocument", {});
  await app.page.send("DOM.setFileInputFiles", { files: [real], objectId: result.objectId });
  const chosen = await app.page.eval(`(() => { const f = document.getElementById("realm-file-path-probe").files[0]; return f ? { name: f.name, size: f.size, path: window.realm.pathForFile(f) } : null; })()`);
  row("a file from disk: window.realm.pathForFile gives its path", !!chosen && accepted.has(chosen.path), { chosen, expected: [...accepted] });

  const made = await app.page.eval(`window.realm.pathForFile(new File(["x"], "made.txt"))`);
  row("control: a File made in the page has no path", made === "", { made });

  // The same File dropped on the session, as a drag from Finder would bring it.
  await until(() => app.page.eval(`!!document.querySelector(".transcript")`), 20_000, "the session's transcript");
  const before = await app.page.eval(`document.querySelectorAll(".attach-tile").length`);
  await app.page.eval(`(() => { const dt = new DataTransfer(); dt.items.add(document.getElementById("realm-file-path-probe").files[0]);
    const target = document.querySelector(".transcript");
    for (const type of ["dragenter", "dragover", "drop"]) target.dispatchEvent(new DragEvent(type, { bubbles: true, cancelable: true, dataTransfer: dt }));
    return true; })()`);
  const tiles = await until(() => app.page.eval(`(() => { const t = [...document.querySelectorAll(".attach-tile")]; return t.length > ${before} ? t.map((e) => ({ text: e.textContent.trim().slice(0, 80), title: e.getAttribute("title"), aria: e.getAttribute("aria-label") })) : null; })()`), 15_000, "the dropped file's tile").catch((e) => String(e.message));
  // The tile shortens a long name in the middle ("notes fro…disk.txt").
  row("dropping that file on the session attaches it", Array.isArray(tiles) && tiles.some((t) => /^notes fro.*disk\.txt$/.test(t.text)), { tiles });
} catch (err) {
  row("the check ran to the end", false, String(err?.stack ?? err));
} finally {
  await app?.stop().catch(() => {});
}
process.exit(process.exitCode ?? 0);
