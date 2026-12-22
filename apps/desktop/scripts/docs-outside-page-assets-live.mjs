/**
 * Live check: an HTML page opened in the Documents pane from OUTSIDE the space draws with its own
 * stylesheet, script and pictures, and nothing beyond its folder is served (#1233)
 * (run with: node apps/desktop/scripts/docs-outside-page-assets-live.mjs, after `pnpm build`)
 *
 * Writes `site/page.html` with `style.css`, `app.js` and `vendor/badge.svg` beside it in a scratch
 * folder, plus `outside.css` one level up, opens the page by its path as an agent's docs_open does,
 * and screenshots the pane. Styled, the page is a blue card whose script wrote "app.js ran"; with its
 * siblings refused it is plain black text. Then asks the preview server, as the frame would, for each
 * sibling and for the escapes a page could try: `..` out of the folder, another folder, a symlink out.
 *
 * LIVE_SHOTS names where the screenshot goes; LIVE_TAG prefixes it. LIVE_SERVER_ENTRY may point at
 * another build's server, for the before picture.
 */
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { daemonToken, tokenProtocols } from "./lib/daemon-token.mjs";
import { launchLiveApp, until } from "./lib/live-app.mjs";
import { setupLiveSpace } from "./lib/onboarding.mjs";

const SHOTS = process.env.LIVE_SHOTS ?? path.join(os.tmpdir(), "realm-docs-outside-page-assets-shots");
const TAG = process.env.LIVE_TAG ?? "run";

const check = (name, cond, detail) => {
  if (!cond) process.exitCode = 1;
  console.log(`${cond ? "PASS" : "FAIL"} ${name}${detail !== undefined ? " " + JSON.stringify(detail) : ""}`);
};

function rpc(port, token) {
  const ws = new WebSocket(`ws://127.0.0.1:${port}`, tokenProtocols(token));
  const pending = new Map();
  let id = 0;
  ws.addEventListener("message", (m) => { const msg = JSON.parse(m.data); if (msg.id !== undefined) pending.get(msg.id)?.(msg); });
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

function writeSite(root) {
  const dir = path.join(root, "site");
  fs.mkdirSync(path.join(dir, "vendor"), { recursive: true });
  fs.writeFileSync(path.join(dir, "page.html"), `<!doctype html><html><head><link rel="stylesheet" href="style.css"></head>
<body><main class="card"><h1>Sibling assets</h1><img src="vendor/badge.svg" alt="badge"><p id="js">app.js did not run</p></main>
<script src="app.js"></script></body></html>`);
  fs.writeFileSync(path.join(dir, "style.css"), `body { margin: 0; background: #0b1530; font-family: -apple-system, sans-serif; }
.card { margin: 40px; padding: 32px; border-radius: 24px; background: #2563eb; color: white; }
h1 { margin: 0 0 16px; font-size: 40px; } img { width: 96px; height: 96px; } #js { font-size: 22px; }`);
  fs.writeFileSync(path.join(dir, "app.js"), `document.getElementById("js").textContent = "app.js ran";`);
  fs.writeFileSync(path.join(dir, "vendor", "badge.svg"), `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 10 10"><circle cx="5" cy="5" r="5" fill="#facc15"/></svg>`);
  fs.writeFileSync(path.join(root, "outside.css"), "body { background: red; }");
  const elsewhere = fs.mkdtempSync(path.join(os.tmpdir(), "realm-1233-elsewhere-"));
  fs.writeFileSync(path.join(elsewhere, "other.css"), "x");
  fs.symlinkSync(path.join(elsewhere, "other.css"), path.join(dir, "link.css"));
  return { dir, elsewhere };
}

const serverEntry = process.env.LIVE_SERVER_ENTRY;
const app = await launchLiveApp({ name: "docs-outside-page-assets", env: serverEntry ? { REALM_SERVER_ENTRY: serverEntry } : {} });
const fixture = fs.mkdtempSync(path.join(os.tmpdir(), "realm-1233-fixture-"));
try {
  const { page } = app;
  await page.send("Emulation.setFocusEmulationEnabled", { enabled: true });
  await setupLiveSpace(page, "realm");
  await page.send("Emulation.setDeviceMetricsOverride", { width: 1440, height: 900, deviceScaleFactor: 2, mobile: false });

  const api = rpc(app.ports.server, await daemonToken(app.home));
  await api.ready;
  const space = (await api.call("spaces.list", {}))[0];
  const { dir, elsewhere } = writeSite(fixture);
  const opened = await api.call("documents.openPath", { spaceId: space.id, path: path.join(dir, "page.html") });
  check("page.html opens as an outside tab", opened.path === path.join(dir, "page.html"));

  await until(() => page.eval(`!!document.querySelector('iframe.documents-frame')`), 15000, "the page's frame");
  await new Promise((r) => setTimeout(r, 2500));
  fs.mkdirSync(SHOTS, { recursive: true });
  const shot = path.join(SHOTS, `${TAG}-outside-page.png`);
  await app.screenshot(shot);
  console.log(`shot ${shot}`);

  const { port, token } = await api.call("documents.previewInfo", {});
  const at = (p) => `http://127.0.0.1:${port}/p/${token}/${opened.documentsId}/${p}`;
  const status = async (p) => (await fetch(at(p))).status;
  const statuses = {
    "page.html": await status(path.join(dir, "page.html")),
    "style.css": await status(path.join(dir, "style.css")),
    "app.js": await status(path.join(dir, "app.js")),
    "vendor/badge.svg": await status(path.join(dir, "vendor", "badge.svg")),
    "%2E%2E/outside.css": await status(`${dir}/%2E%2E/outside.css`),
    "../outside.css (absolute)": await status(path.join(fixture, "outside.css")),
    "another folder": await status(path.join(elsewhere, "other.css")),
    "symlink out (link.css)": await status(path.join(dir, "link.css")),
  };
  console.log(JSON.stringify(statuses, null, 2));
  fs.writeFileSync(path.join(SHOTS, `${TAG}-statuses.json`), JSON.stringify(statuses, null, 2));
  check("the siblings are served", statuses["style.css"] === 200 && statuses["app.js"] === 200 && statuses["vendor/badge.svg"] === 200);
  check("nothing beyond the folder is served", ["%2E%2E/outside.css", "../outside.css (absolute)", "another folder", "symlink out (link.css)"].every((k) => statuses[k] === 404));
  api.close();
  fs.rmSync(elsewhere, { recursive: true, force: true });
} catch (e) {
  console.error("FAIL", e.message);
  process.exitCode = 1;
} finally {
  await app.stop();
  fs.rmSync(fixture, { recursive: true, force: true });
}
