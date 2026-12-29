/**
 * Live check: a Markdown file OUTSIDE the space draws its relative pictures, and only those (#1621;
 * run with: node apps/desktop/scripts/docs-outside-images-live.mjs, after `pnpm build`)
 *
 * Opens `notes/note.md` from a folder beside the scratch home, not in any space, with a picture beside
 * it, one in a folder under it, one it climbs out of its folder to, and a link in its folder that
 * points at a picture elsewhere. The first two must decode from the preview listener; the last two
 * must not. Screenshots in One light and Rosé Pine dark go to LIVE_OUT_DIR.
 *
 * Ports: env-overridable (8788 server, 9223 CDP). Touches only a scratch dir; stops the daemon it
 * started and kills only the process it spawned.
 */
import { connect } from "node:net";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import zlib from "node:zlib";
import { fileURLToPath } from "node:url";
import { daemonToken, stopDaemons, tokenProtocols } from "./lib/daemon-token.mjs";
import { spawnLiveElectron } from "./lib/live-app.mjs";

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../..");
const UNTHROTTLED = ["--disable-backgrounding-occluded-windows", "--disable-renderer-backgrounding", "--disable-background-timer-throttling"];
const CDP_PORT = Number(process.env.LIVE_CDP_PORT ?? 9223), SERVER_PORT = Number(process.env.LIVE_SERVER_PORT ?? 8788);
const scratch = fs.mkdtempSync(path.join(os.tmpdir(), "realm-docs-outside-images-"));
const home = path.join(scratch, "home");
const OUT_DIR = process.env.LIVE_OUT_DIR ?? path.join(os.tmpdir(), "realm-docs-outside-images");
fs.mkdirSync(OUT_DIR, { recursive: true });
let electron = null;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const portFree = (port) => new Promise((resolve) => {
  const s = connect({ port, host: "127.0.0.1" });
  s.once("connect", () => { s.destroy(); resolve(false); });
  s.once("error", () => resolve(true));
});

async function until(fn, ms, tag) {
  const t0 = Date.now();
  for (;;) {
    const v = await fn();
    if (v) return v;
    if (Date.now() - t0 > ms) throw new Error(`timeout:${tag}`);
    await sleep(150);
  }
}

function socket(url, protocols) {
  const ws = new WebSocket(url, protocols);
  let id = 0;
  const pending = new Map();
  const ready = new Promise((res) => ws.addEventListener("open", res));
  ws.addEventListener("message", (m) => {
    const msg = JSON.parse(m.data);
    if (msg.id !== undefined) pending.get(msg.id)?.(msg);
  });
  return { ws, ready, pending, next: () => ++id };
}

function cdp(wsUrl) {
  const s = socket(wsUrl);
  return {
    ready: s.ready,
    send: (method, params) => new Promise((res, rej) => {
      const i = s.next();
      s.pending.set(i, (msg) => (msg.error ? rej(new Error(msg.error.message)) : res(msg.result)));
      s.ws.send(JSON.stringify({ id: i, method, params }));
    }),
  };
}

function rpc(port, token) {
  const s = socket(`ws://127.0.0.1:${port}`, tokenProtocols(token));
  return {
    ready: s.ready,
    call: (method, params) => new Promise((res, rej) => {
      const i = String(s.next());
      s.pending.set(i, (msg) => (msg.ok ? res(msg.result) : rej(new Error(`${method}: ${msg.error?.message}`))));
      s.ws.send(JSON.stringify({ id: i, method, params }));
    }),
  };
}

async function evalIn(c, expr) {
  const r = await c.send("Runtime.evaluate", { expression: expr, awaitPromise: true, returnByValue: true });
  if (r.exceptionDetails) throw new Error(`page exception: ${r.exceptionDetails.exception?.description ?? r.exceptionDetails.text}`);
  return r.result.value;
}

const check = (name, cond, detail) => {
  if (!cond) process.exitCode = 1;
  console.log(`${cond ? "PASS" : "FAIL"} ${name}${detail !== undefined ? " " + JSON.stringify(detail) : ""}`);
};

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

async function main() {
  for (const p of [CDP_PORT, SERVER_PORT]) if (!(await portFree(p))) throw new Error(`port ${p} is in use — refusing to run`);
  const wrapper = path.join(scratch, "wrapper.mjs");
  fs.writeFileSync(wrapper, ['import { app } from "electron";', 'app.setPath("userData", process.env.LIVE_USER_DATA);',
    "await import(process.env.LIVE_MAIN);"].join("\n"));
  electron = spawnLiveElectron([wrapper, ...UNTHROTTLED], {
    env: { ...process.env, REALM_HOME: home, REALM_ENABLE_FAKE_AGENT: "1", REALM_PORT: String(SERVER_PORT), REALM_DEVTOOLS_PORT: String(CDP_PORT),
      REALM_SERVER_ENTRY: path.join(repoRoot, "apps/server/dist/main.js"), LIVE_USER_DATA: path.join(scratch, "userData"),
      LIVE_MAIN: path.join(repoRoot, "apps/desktop/out/main/index.js") },
    stdio: ["ignore", "pipe", "pipe"],
  });
  electron.stderr.on("data", () => {}); electron.stdout.on("data", () => {});

  const targets = () => fetch(`http://127.0.0.1:${CDP_PORT}/json/list`).then((r) => r.json()).catch(() => []);
  const target = await until(async () => (await targets()).find((t) => t.type === "page" && t.url.startsWith("file://")), 30000, "renderer target");
  const c = cdp(target.webSocketDebuggerUrl);
  await c.ready;
  await c.send("Runtime.enable");
  await c.send("Emulation.setFocusEmulationEnabled", { enabled: true });
  await until(() => evalIn(c, `!!document.querySelector('.onboarding input:not([type=radio])')`), 20000, "onboarding");
  await evalIn(c, `(() => {
    const input = document.querySelector('.onboarding input:not([type=radio])');
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(input, 'Live');
    input.dispatchEvent(new Event('input', { bubbles: true }));
    input.closest('form').requestSubmit();
    return true; })()`);
  await until(() => evalIn(c, `!!document.querySelector('.composer')`), 20000, "composer");
  await c.send("Emulation.setDeviceMetricsOverride", { width: 1280, height: 800, deviceScaleFactor: 2, mobile: false });

  const api = rpc(SERVER_PORT, await daemonToken(home));
  await api.ready;
  const space = (await api.call("spaces.list", {}))[0];
  const dir = path.join(scratch, "elsewhere", "notes");
  if (fs.realpathSync(dir + "/..").startsWith(fs.realpathSync(space.folderPath))) throw new Error("the outside folder is inside the space");
  fs.mkdirSync(path.join(dir, "img"), { recursive: true });
  fs.mkdirSync(path.join(scratch, "far"), { recursive: true });
  fs.writeFileSync(path.join(dir, "shot.png"), gradientPng(480, 200));
  fs.writeFileSync(path.join(dir, "img", "deep.png"), gradientPng(200, 200));
  fs.writeFileSync(path.join(scratch, "elsewhere", "up.png"), gradientPng(200, 200));
  fs.writeFileSync(path.join(scratch, "far", "far.png"), gradientPng(200, 200));
  fs.symlinkSync(path.join(scratch, "far", "far.png"), path.join(dir, "out.png"));
  const note = path.join(dir, "note.md");
  fs.writeFileSync(note, NOTE);
  const opened = await api.call("documents.openPath", { spaceId: space.id, path: note });
  check("the note opens as a tab outside the space", opened.path === note, opened);

  const IMAGES = `[...document.querySelectorAll('.documents-rich-surface img:not(.ProseMirror-separator)')].map((i) => ({
    alt: i.alt, written: i.dataset.markdownSrc, src: i.getAttribute('src'), complete: i.complete, naturalWidth: i.naturalWidth }))`;
  const images = await until(async () => {
    const list = await evalIn(c, IMAGES);
    return list.length === 4 && list.every((i) => i.complete) ? list : null;
  }, 30000, "the note's pictures");
  console.log("INFO images", JSON.stringify(images));
  const [beside, nested, up, link] = images;
  check("the picture beside the note is drawn from the preview listener", beside.naturalWidth === 480 && beside.src.startsWith("http://127.0.0.1:"), beside);
  check("the picture in a folder under it is drawn", nested.naturalWidth === 200, nested);
  check("the picture above its folder is refused", up.naturalWidth === 0, up);
  check("the link in its folder that points out of it is refused", link.naturalWidth === 0, link);
  check("the editor keeps the src as written", images.map((i) => i.written).join(",") === "shot.png,img/deep.png,../up.png,out.png");

  for (const look of LOOKS) {
    await api.call("settings.set", { key: `ui.themeName.${look.mode}`, value: look.theme });
    await api.call("settings.set", { key: "ui.theme", value: look.mode });
    await until(() => evalIn(c, `document.documentElement.dataset.mode === ${JSON.stringify(look.mode)}`), 10000, look.name);
    await sleep(800);
    const shot = await c.send("Page.captureScreenshot", { format: "png" });
    const file = path.join(OUT_DIR, `outside-note-${look.name}.png`);
    fs.writeFileSync(file, Buffer.from(shot.data, "base64"));
    console.log(`screenshot ${file}`);
  }
  check("the note's file is unchanged", fs.readFileSync(note, "utf8") === NOTE);
}

main()
  .catch((e) => { console.error("FAIL", e.message); process.exitCode = 1; })
  .finally(async () => {
    await stopDaemons(home).catch(() => {});
    if (electron && electron.exitCode === null) { electron.kill("SIGTERM"); await sleep(1500); if (electron.exitCode === null) electron.kill("SIGKILL"); }
    fs.rmSync(scratch, { recursive: true, force: true });
    process.exit();
  });
