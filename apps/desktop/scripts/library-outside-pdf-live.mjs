/**
 * Live check for #1182 (run with: node apps/desktop/scripts/library-outside-pdf-live.mjs, after
 * `pnpm build`): a PDF added to the Library from a folder outside the space opens in the documents
 * pane's PDF reader, as one inside the space's folder does, and not as the media viewer's still of
 * its first page.
 *
 * Both PDFs are written here (pdf-fixtures.mjs). Nothing is sent to any agent. Quiet window, scratch
 * REALM_HOME and HOME, free ports. LIVE_SHOTS names where the screenshots go; LIVE_TAG prefixes their
 * names (so a run on the old build can sit beside this one).
 */
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { daemonToken, tokenProtocols } from "./lib/daemon-token.mjs";
import { openSideTool } from "./lib/side-tools.mjs";
import { launchLiveApp, sleep, until } from "./lib/live-app.mjs";
import { setupLiveSpace } from "./lib/onboarding.mjs";
import { textPdf } from "./pdf-fixtures.mjs";

const UNTHROTTLED = ["--disable-backgrounding-occluded-windows", "--disable-renderer-backgrounding", "--disable-background-timer-throttling"];
const SHOTS = process.env.LIVE_SHOTS ?? path.join(os.tmpdir(), "realm-library-outside-pdf-shots");
const TAG = process.env.LIVE_TAG ?? "after";
const PANE = `[...document.querySelectorAll('.documents-pane')].find((p) => p.getBoundingClientRect().width > 0)`;

// A run on the old build is there for its shots: its FAIL rows are the "before", not a broken run.
const check = (name, cond, detail) => {
  if (!cond && TAG !== "before") process.exitCode = 1;
  console.log(`${cond ? "PASS" : "FAIL"} ${name}${detail !== undefined ? " " + JSON.stringify(detail) : ""}`);
};

function rpc(port, token) {
  const ws = new WebSocket(`ws://127.0.0.1:${port}`, tokenProtocols(token));
  let id = 0;
  const pending = new Map();
  const ready = new Promise((res) => ws.addEventListener("open", res));
  ws.addEventListener("message", (m) => { const msg = JSON.parse(m.data); if (msg.id !== undefined) pending.get(msg.id)?.(msg); });
  return {
    ready,
    call: (method, params) => new Promise((res, rej) => {
      const i = String(++id);
      pending.set(i, (msg) => (msg.ok ? res(msg.result) : rej(new Error(`${method}: ${msg.error?.message}`))));
      ws.send(JSON.stringify({ id: i, method, params }));
    }),
    close: () => ws.close(),
  };
}

const scratchHome = fs.mkdtempSync(path.join(os.tmpdir(), "realm-library-outside-pdf-home-"));
const app = await launchLiveApp({ name: "library-outside-pdf", args: UNTHROTTLED, env: { HOME: scratchHome } });
const page = app.page;
try {
  fs.mkdirSync(SHOTS, { recursive: true });
  await page.send("Emulation.setFocusEmulationEnabled", { enabled: true });
  await setupLiveSpace(page, "notes");
  await page.send("Emulation.setDeviceMetricsOverride", { width: 1440, height: 900, deviceScaleFactor: 2, mobile: false });

  const api = rpc(app.ports.server, await daemonToken(app.home));
  await api.ready;
  const space = (await api.call("spaces.list", {}))[0];
  const session = (await api.call("sessions.listAllFull", {}))[0];
  await api.call("sessions.setAgent", { id: session.id, agentKind: "fake" }).catch(() => {});

  // One PDF in the space's folder, and one added to the Library from a folder outside it.
  fs.writeFileSync(path.join(space.folderPath, "inside handout.pdf"), textPdf(6));
  const elsewhere = path.join(scratchHome, "Downloads");
  fs.mkdirSync(elsewhere);
  const outside = path.join(elsewhere, "outside handout.pdf");
  fs.writeFileSync(outside, textPdf(6));
  const profile = (await api.call("profiles.list", {}))[0];
  await api.call("library.add", { profileId: profile.id, paths: [outside] });

  await openSideTool(page, null, "Documents");
  await until(() => page.eval(`!!${PANE}?.querySelector('section[aria-label=Library]')`), 20_000, "the Library on the documents home");
  await sleep(600);

  const openRow = (name) => until(() => page.eval(`(() => {
    const row = [...(${PANE}?.querySelectorAll('.docs-home button') ?? [])].find((b) => (b.getAttribute('aria-label') ?? b.textContent).startsWith(${JSON.stringify(name)}));
    if (!row) return null; row.click(); return true; })()`), 10_000, `the row for ${name}`);
  const shown = () => page.eval(`({
    reader: !!${PANE}?.querySelector('.pdf-view .pdf-page canvas, .pdf-view canvas'),
    viewer: !!document.querySelector('.media-viewer'),
    error: ${PANE}?.querySelector('.pdf-view-error, .pane-placeholder')?.textContent ?? null })`);
  const settle = async () => {
    for (let i = 0; i < 40; i++) { const s = await shown(); if (s.reader || s.viewer) { await sleep(800); return shown(); } await sleep(250); }
    return shown();
  };
  const shoot = async (name) => {
    const file = path.join(SHOTS, `${TAG}-${name}.png`);
    await app.screenshot(file);
    console.log("SHOT", file);
  };
  const home = async () => {
    await page.eval(`(() => { document.querySelector('.media-viewer button[aria-label=Close]')?.click(); ${PANE}?.querySelector('button.documents-tab-label[aria-label=Files]')?.click(); return true; })()`);
    await until(() => page.eval(`!document.querySelector('.media-viewer') && !!${PANE}?.querySelector('section[aria-label=Library]')`), 10_000, "back on the home");
  };

  // The space's own files are listed by a search; the Library's file shows either way.
  const search = () => until(() => page.eval(`(() => { const input = ${PANE}?.querySelector('.docs-home input[type=search], .docs-home .search-glass input');
    if (!input) return null;
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value").set.call(input, "handout");
    input.dispatchEvent(new Event("input", { bubbles: true })); return true; })()`), 10_000, "the home's search");
  await shoot("home");
  await search();

  await openRow("inside handout");
  const inside = await settle();
  await shoot("inside-pdf");
  check("a PDF inside the space's folder opens in the PDF reader", inside.reader && !inside.viewer, inside);
  await home();
  await search();

  await openRow("outside handout");
  const out = await settle();
  await shoot("outside-pdf");
  check("a PDF added from outside the space's folder opens in the PDF reader, not the picture viewer", out.reader && !out.viewer, out);
  api.close();
} catch (err) {
  process.exitCode = 1;
  console.log("FAIL the check ran to the end", String(err?.stack ?? err));
  await app.screenshot(path.join(SHOTS, `${TAG}-error.png`)).catch(() => {});
} finally {
  await app.stop();
  fs.rmSync(scratchHome, { recursive: true, force: true });
}
