/**
 * Live check: a Markdown file OUTSIDE the space draws its relative pictures, and only those (#1621).
 *
 *   pnpm build && node apps/desktop/scripts/docs-outside-images-live.mjs
 *
 * Boots the built app quietly on a scratch home with the scripted agent, then opens `notes/note.md`
 * from a scratch folder outside every space, with a picture beside it, one in a folder under it, one
 * it climbs out of its folder to, and a link in its folder that points at a picture elsewhere. The
 * first two must decode from the preview listener; the last two must not. Captures in One light and
 * Rosé Pine dark, and the rows, go in LIVE_OUT_DIR / LIVE_OUT.
 */
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import zlib from "node:zlib";
import { launchLiveApp, sleep, until } from "./lib/live-app.mjs";
import { daemonToken, tokenProtocols } from "./lib/daemon-token.mjs";
import { setupLiveSpace } from "./lib/onboarding.mjs";

const OUT = process.env.LIVE_OUT_DIR ?? process.env.LIVE_OUT ?? path.join(os.tmpdir(), "realm-docs-outside-images-live");
fs.mkdirSync(OUT, { recursive: true });

const rows = [];
const row = (name, pass, observed) => {
  rows.push({ name, pass, observed });
  if (!pass) process.exitCode = 1;
  console.log(`${pass ? "PASS" : "FAIL"} ${name} ${JSON.stringify(observed)}`);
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

/** An 800×500 gradient, written by hand so the check needs nothing installed to make a picture. */
function gradientPng(w, h) {
  const rows = [];
  for (let y = 0; y < h; y++) {
    const row = Buffer.alloc(1 + w * 3);
    for (let x = 0; x < w; x++) row.set([Math.round((x * 255) / w), Math.round((y * 255) / h), 160], 1 + x * 3);
    rows.push(row);
  }
  const crcTable = Array.from({ length: 256 }, (_, n) => { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; return c >>> 0; });
  const crc = (buf) => { let c = 0xffffffff; for (const b of buf) c = crcTable[(c ^ b) & 0xff] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; };
  const chunk = (type, data) => {
    const body = Buffer.concat([Buffer.from(type), data]);
    const len = Buffer.alloc(4); len.writeUInt32BE(data.length);
    const sum = Buffer.alloc(4); sum.writeUInt32BE(crc(body));
    return Buffer.concat([len, body, sum]);
  };
  const ihdr = Buffer.alloc(13); ihdr.writeUInt32BE(w, 0); ihdr.writeUInt32BE(h, 4); ihdr.set([8, 2, 0, 0, 0], 8);
  return Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk("IHDR", ihdr),
    chunk("IDAT", zlib.deflateSync(Buffer.concat(rows))), chunk("IEND", Buffer.alloc(0))]);
}

const NOTE = [
  "# Pictures outside the space", "",
  "Beside the note: ![beside](shot.png)", "",
  "In a folder under it: ![nested](img/deep.png)", "",
  "Climbing out of its folder: ![up](../up.png)", "",
  "A link out of its folder: ![link](out.png)", "",
].join("\n");

const LOOKS = [{ name: "one-light", mode: "light", theme: "one" }, { name: "rosepine-dark", mode: "dark", theme: "rosepine" }];
const IMAGES = `[...document.querySelectorAll('.documents-rich-surface img:not(.ProseMirror-separator)')].map((i) => ({
  alt: i.alt, written: i.dataset.markdownSrc, src: i.getAttribute('src'), complete: i.complete, naturalWidth: i.naturalWidth }))`;

const W = 1280, H = 800;
const scratch = fs.mkdtempSync(path.join(os.tmpdir(), "realm-docs-outside-images-"));
const app = await launchLiveApp({
  name: "docs-outside-images", inspect: true, timeoutMs: 60_000,
  args: ["--disable-renderer-backgrounding", "--disable-background-timer-throttling", "--disable-backgrounding-occluded-windows"],
});
const { page, main } = app;
const ev = (expr) => page.eval(expr);

try {
  await page.send("Emulation.setFocusEmulationEnabled", { enabled: true });
  await main.eval(`require("electron").BrowserWindow.getAllWindows()[0].setSize(${W}, ${H})`);
  await setupLiveSpace(page, "Atlas");
  await page.send("Emulation.setDeviceMetricsOverride", { width: W, height: H, deviceScaleFactor: 2, mobile: false });

  const api = rpc(app.ports.server, await daemonToken(app.home));
  await api.ready;
  const space = (await api.call("spaces.list", {}))[0];
  const dir = path.join(scratch, "elsewhere", "notes");
  fs.mkdirSync(path.join(dir, "img"), { recursive: true });
  fs.mkdirSync(path.join(scratch, "far"), { recursive: true });
  fs.writeFileSync(path.join(dir, "shot.png"), gradientPng(480, 200));
  fs.writeFileSync(path.join(dir, "img", "deep.png"), gradientPng(200, 200));
  fs.writeFileSync(path.join(scratch, "elsewhere", "up.png"), gradientPng(200, 200));
  fs.writeFileSync(path.join(scratch, "far", "far.png"), gradientPng(200, 200));
  fs.symlinkSync(path.join(scratch, "far", "far.png"), path.join(dir, "out.png"));
  const note = path.join(dir, "note.md");
  fs.writeFileSync(note, NOTE);
  const inSpace = fs.realpathSync(dir).startsWith(fs.realpathSync(space.folderPath) + path.sep);
  const opened = await api.call("documents.openPath", { spaceId: space.id, path: note });
  row("the note opens as a tab outside the space", !inSpace && opened.path === note, { opened, space: space.folderPath });

  const images = await until(async () => {
    const list = await ev(IMAGES);
    return list.length === 4 && list.every((i) => i.complete) ? list : null;
  }, 30_000, "the note's pictures");
  const [beside, nested, up, link] = images;
  row("the picture beside the note is drawn from the preview listener", beside.naturalWidth === 480 && beside.src.startsWith("http://127.0.0.1:"), beside);
  row("the picture in a folder under it is drawn", nested.naturalWidth === 200, nested);
  row("the picture above its folder is refused", up.naturalWidth === 0, up);
  row("the link in its folder that points out of it is refused", link.naturalWidth === 0, link);
  row("the editor keeps each src as written", images.map((i) => i.written).join(",") === "shot.png,img/deep.png,../up.png,out.png", images.map((i) => i.written));

  for (const look of LOOKS) {
    await api.call("settings.set", { key: `ui.themeName.${look.mode}`, value: look.theme });
    await api.call("settings.set", { key: "ui.theme", value: look.mode });
    await until(() => ev(`document.documentElement.dataset.mode === ${JSON.stringify(look.mode)}`), 10_000, look.name);
    await sleep(1000);
    await app.screenshot(path.join(OUT, `outside-note-${look.name}.png`));
    console.log(`SHOT outside-note-${look.name}.png`);
  }
  row("the note's file is unchanged", fs.readFileSync(note, "utf8") === NOTE);
  api.close();
} catch (err) {
  row("the check ran to the end", false, String(err?.stack ?? err));
  await app.screenshot(path.join(OUT, "failure.png")).catch(() => {});
} finally {
  await app.stop();
  fs.rmSync(scratch, { recursive: true, force: true });
}
