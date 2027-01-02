// Render the shared mark full bleed. The system masks the icon and supplies the tinted background.
// Run node render-ios.mjs [--preview <directory>] from resources/icon-src.
import { spawn } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { fileURLToPath } from "node:url";
import { crc32, deflateSync } from "node:zlib";
import { ICONS, iconMark } from "./icons.mjs";

const here = fileURLToPath(new URL(".", import.meta.url));
const ICONSET = join(here, "../../apps/ios/Realm/Assets.xcassets/AppIcon.appiconset");
const chrome = process.env.REALM_CHROME ?? "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome";
const PORT = Number(process.env.REALM_ICON_CDP_PORT ?? 9875);
const SIZE = 1024;

export function iosIconSvg(icon, { tinted = false } = {}) {
  const ground = tinted ? "" : `<rect width="100%" height="100%" fill="${icon.ground}"/>`;
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${SIZE}" height="${SIZE}" viewBox="0 0 ${SIZE} ${SIZE}">
${ground}
${iconMark(tinted ? "#ffffff" : icon.ink)}
</svg>
`;
}

/** iOS's own mask for a preview: the continuous corner at the radius the Home Screen draws. */
const maskSvg = () => `<svg xmlns="http://www.w3.org/2000/svg" width="${SIZE}" height="${SIZE}"><rect width="${SIZE}" height="${SIZE}" rx="${0.2237 * SIZE}" fill="#000"/></svg>`;

/** A PNG from 8-bit RGBA pixels: plain RGB when `alpha` is false. */
export function png(rgba, width, height, { alpha }) {
  const channels = alpha ? 4 : 3;
  const raw = Buffer.alloc((width * channels + 1) * height);
  for (let y = 0; y < height; y++) {
    const row = y * (width * channels + 1);
    raw[row] = 0;
    for (let x = 0; x < width; x++) {
      const from = (y * width + x) * 4, to = row + 1 + x * channels;
      for (let c = 0; c < channels; c++) raw[to + c] = rgba[from + c];
    }
  }
  const chunk = (type, data) => {
    const head = Buffer.alloc(8);
    head.writeUInt32BE(data.length, 0);
    head.write(type, 4, "ascii");
    const crc = Buffer.alloc(4);
    crc.writeUInt32BE(crc32(Buffer.concat([Buffer.from(type, "ascii"), data])), 0);
    return Buffer.concat([head, data, crc]);
  };
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8;
  ihdr[9] = alpha ? 6 : 2;
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk("IHDR", ihdr),
    chunk("IDAT", deflateSync(raw, { level: 9 })),
    chunk("IEND", Buffer.alloc(0)),
  ]);
}

/** A headless Chrome page that rasterizes SVG into a canvas and hands back its pixels. */
async function openChrome() {
  const profile = mkdtempSync(join(tmpdir(), "realm-ios-icon-"));
  const child = spawn(chrome, [
    "--headless=new", `--user-data-dir=${profile}`, `--remote-debugging-port=${PORT}`, "--no-first-run",
    "--no-default-browser-check", "--disable-background-networking", "--disable-component-update", "--disable-sync",
    "--disable-extensions", "--force-color-profile=srgb", "about:blank",
  ], { stdio: "ignore" });
  let target;
  for (let i = 0; i < 200 && !target; i++) {
    await sleep(100);
    try { target = (await (await fetch(`http://127.0.0.1:${PORT}/json/list`)).json()).find((t) => t.type === "page"); } catch { /* not up yet */ }
  }
  if (!target) throw new Error(`Chrome did not open DevTools on ${PORT}`);
  const ws = new WebSocket(target.webSocketDebuggerUrl);
  await new Promise((resolve, reject) => { ws.addEventListener("open", resolve); ws.addEventListener("error", reject); });
  let id = 0;
  const pending = new Map();
  ws.addEventListener("message", (m) => { const msg = JSON.parse(m.data); if (msg.id) pending.get(msg.id)?.(msg); });
  const send = (method, params = {}) => new Promise((resolve, reject) => {
    const i = ++id;
    pending.set(i, (msg) => (msg.error ? reject(new Error(`${method}: ${msg.error.message}`)) : resolve(msg.result)));
    ws.send(JSON.stringify({ id: i, method, params }));
  });
  /** `layers` are drawn in order; a layer with `mask` keeps only what is under it. */
  const pixels = async (layers) => {
    const expression = `(async () => {
      const canvas = document.createElement("canvas");
      canvas.width = ${SIZE}; canvas.height = ${SIZE};
      const ctx = canvas.getContext("2d", { colorSpace: "srgb" });
      for (const layer of ${JSON.stringify(layers)}) {
        const img = new Image();
        img.src = URL.createObjectURL(new Blob([layer.svg], { type: "image/svg+xml" }));
        await img.decode();
        ctx.globalCompositeOperation = layer.mask ? "destination-in" : "source-over";
        ctx.drawImage(img, 0, 0, ${SIZE}, ${SIZE});
      }
      const data = ctx.getImageData(0, 0, ${SIZE}, ${SIZE}).data;
      let bin = "";
      for (let i = 0; i < data.length; i += 0x8000) bin += String.fromCharCode(...data.subarray(i, i + 0x8000));
      return btoa(bin);
    })()`;
    const { result, exceptionDetails } = await send("Runtime.evaluate", { expression, awaitPromise: true, returnByValue: true });
    if (exceptionDetails) throw new Error(exceptionDetails.exception?.description ?? exceptionDetails.text);
    return Buffer.from(result.value, "base64");
  };
  const close = async () => {
    ws.close();
    child.kill("SIGKILL");
    await new Promise((resolve) => (child.exitCode !== null ? resolve() : child.once("exit", resolve)));
    rmSync(profile, { recursive: true, force: true });
  };
  return { pixels, close };
}

const CONTENTS = {
  images: [
    { filename: "AppIcon.png", idiom: "universal", platform: "ios", size: "1024x1024" },
    { appearances: [{ appearance: "luminosity", value: "dark" }], filename: "AppIcon-Dark.png", idiom: "universal", platform: "ios", size: "1024x1024" },
    { appearances: [{ appearance: "luminosity", value: "tinted" }], filename: "AppIcon-Tinted.png", idiom: "universal", platform: "ios", size: "1024x1024" },
  ],
  info: { author: "xcode", version: 1 },
};

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const icon = ICONS.find((i) => i.id === "default");
  const browser = await openChrome();
  try {
    mkdirSync(ICONSET, { recursive: true });
    const full = iosIconSvg(icon);
    const tinted = iosIconSvg(icon, { tinted: true });
    const opaque = await browser.pixels([{ svg: full }]);
    for (let i = 3; i < opaque.length; i += 4) if (opaque[i] !== 255) throw new Error("the full-bleed icon has a transparent pixel");
    writeFileSync(join(ICONSET, "AppIcon.png"), png(opaque, SIZE, SIZE, { alpha: false }));
    writeFileSync(join(ICONSET, "AppIcon-Dark.png"), png(opaque, SIZE, SIZE, { alpha: false }));
    writeFileSync(join(ICONSET, "AppIcon-Tinted.png"), png(await browser.pixels([{ svg: tinted }]), SIZE, SIZE, { alpha: true }));
    writeFileSync(join(ICONSET, "Contents.json"), `${JSON.stringify(CONTENTS, null, 2)}\n`);
    console.log("wrote AppIcon.png, AppIcon-Dark.png, AppIcon-Tinted.png and Contents.json");
    const previewAt = process.argv.indexOf("--preview");
    if (previewAt !== -1) {
      const dir = process.argv[previewAt + 1] ?? "ios-preview";
      mkdirSync(dir, { recursive: true });
      writeFileSync(join(dir, "masked.png"), png(await browser.pixels([{ svg: full }, { svg: maskSvg(), mask: true }]), SIZE, SIZE, { alpha: true }));
      writeFileSync(join(dir, "full.svg"), full);
      console.log(`wrote ${dir}/masked.png and full.svg`);
    }
  } finally {
    await browser.close();
  }
}
