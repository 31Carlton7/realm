// Render Realm's mark (mark.mjs) and every icon in icons.mjs into what Realm ships, then package the
// bundle's .icns.
//
//   cd resources/icon-src && node render.mjs                 # the shipped files
//   cd resources/icon-src && node render.mjs --sheet a.png   # every icon at 128, 32 and 16 px, light and dark
//
// Writes resources/icon.icon from the default — the bundle's own icon, an Icon Composer document that
// stage-pack copies to build/ for electron-builder to compile — with resources/icon.png and
// resources/icon.icns drawn from the same default, and a 256 px picture of each icon into the
// renderer's assets, which Settings ▸ App draws and hands the Dock at run time (it never draws one
// larger than 256 px on a 2x display). And the mark wherever it is drawn as itself: mark.svg and
// mark-flat.svg here, the renderer's realm-mark.svg, the boot mark inline in its index.html, and the
// menu-bar item's template image (apps/desktop/resources/trayTemplate.png and @2x), which macOS tints.
//
// Every size is rendered NATIVELY from the vector, never shrunk from a big one, so 16 px is drawn as
// 16 px. The rasterizer is headless Chrome driven over DevTools: Quick Look thumbnails are flattened
// onto white, and a screenshot through DevTools can be clipped to any size and keep its transparency,
// which Chrome's own --screenshot could do for neither (it hangs on a window smaller than its minimum,
// and writes the file and then never exits).
import { execFileSync, spawn } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { fileURLToPath } from "node:url";
import { ICONS, iconSvg } from "./icons.mjs";
import { FLAT_PATH, MARK, MARK_BOX, PLANES, flatMarkSvg, markSvg, polygon } from "./mark.mjs";

const here = fileURLToPath(new URL(".", import.meta.url));
const resources = join(here, "..");
const renderer = join(here, "../../apps/desktop/src/renderer");
const runtime = join(renderer, "src/assets/app-icons");
const desktopResources = join(here, "../../apps/desktop/resources");
const chrome = process.env.REALM_CHROME ?? "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome";
if (!existsSync(chrome)) throw new Error(`No Chrome at ${chrome}; point REALM_CHROME at a Chromium binary`);

const PORT = Number(process.env.REALM_ICON_CDP_PORT ?? 9874);
/** The .icns an app carries: each point size at 1x and 2x. */
const ICNS = [16, 32, 128, 256, 512];
const RUNTIME_SIZE = 256;

const svgUrl = (svg) => `data:image/svg+xml;base64,${Buffer.from(svg).toString("base64")}`;
const htmlUrl = (html) => `data:text/html;base64,${Buffer.from(html).toString("base64")}`;

/** A headless Chrome and one page in it, over DevTools. */
async function openChrome() {
  const profile = mkdtempSync(join(tmpdir(), "realm-icon-"));
  const child = spawn(chrome, [
    "--headless=new", `--user-data-dir=${profile}`, `--remote-debugging-port=${PORT}`,
    "--no-first-run", "--no-default-browser-check", "--disable-background-networking",
    "--disable-component-update", "--disable-sync", "--disable-extensions", "--hide-scrollbars", "about:blank",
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
  const events = new Map();
  ws.addEventListener("message", (m) => {
    const msg = JSON.parse(m.data);
    if (msg.id) pending.get(msg.id)?.(msg);
    else events.get(msg.method)?.();
  });
  const send = (method, params = {}) => new Promise((resolve, reject) => {
    const i = ++id;
    pending.set(i, (msg) => (msg.error ? reject(new Error(`${method}: ${msg.error.message}`)) : resolve(msg.result)));
    ws.send(JSON.stringify({ id: i, method, params }));
  });
  await send("Page.enable");
  await send("Emulation.setDefaultBackgroundColorOverride", { color: { r: 0, g: 0, b: 0, a: 0 } });

  /** Load a page and take `width` × `height` of it from the top-left corner, as PNG bytes. */
  const shoot = async (html, width, height) => {
    await send("Emulation.setDeviceMetricsOverride", { width: Math.max(width, 64), height: Math.max(height, 64), deviceScaleFactor: 1, mobile: false });
    const loaded = new Promise((resolve) => events.set("Page.loadEventFired", resolve));
    await send("Page.navigate", { url: htmlUrl(html) });
    await loaded;
    const { data } = await send("Page.captureScreenshot", { format: "png", clip: { x: 0, y: 0, width, height, scale: 1 } });
    return Buffer.from(data, "base64");
  };
  const close = async () => {
    ws.close();
    child.kill("SIGKILL");
    await new Promise((resolve) => (child.exitCode !== null ? resolve() : child.once("exit", resolve)));
    rmSync(profile, { recursive: true, force: true });
  };
  return { shoot, close };
}

const page = (body, ground = "transparent") =>
  `<!doctype html><html><body style="margin:0;background:${ground}">${body}</body></html>`;
const img = (src, size) => `<img src="${src}" width="${size}" height="${size}" style="display:block">`;

/** One icon at exactly `size` px, transparent round its body. */
const renderAt = (browser, svg, size) => browser.shoot(page(img(svgUrl(svg), size)), size, size);

/** Every icon at 128, 32 and 16 px, on a light ground and a dark one: the sizes a Dock, a menu and a
 *  list draw. */
async function sheet(browser, file) {
  const row = (size) => `<div style="display:flex;gap:${size / 4}px;align-items:center">${ICONS.map((i) => img(svgUrl(iconSvg(i, { glass: true })), size)).join("")}</div>`;
  const half = (ground) => `<div style="background:${ground};padding:28px;display:flex;flex-direction:column;gap:20px">${row(128)}${row(32)}${row(16)}</div>`;
  const width = 56 + ICONS.length * 160 - 32, height = 2 * (56 + 128 + 20 + 32 + 20 + 16);
  writeFileSync(file, await browser.shoot(page(half("#ececf0") + half("#1e1f22")), width, height));
  console.log(`wrote ${file}`);
}

/**
 * The boot mark, inline in the renderer's index.html: it covers the gap before the bundle runs, so it
 * may fetch nothing. It is the flat mark in `currentColor`, which the page sets to a tint of the theme's
 * ground, with a shimmer swept across it (`.boot-shine`) clipped to its shape, in the colour the page
 * gives `.boot-shine-stop`.
 */
function bootMark() {
  const stops = [["0", "0"], [".3", ".12"], [".5", ".65"], [".7", ".12"], ["1", "0"]]
    .map(([offset, opacity]) => `  <stop class="boot-shine-stop" offset="${offset}" stop-opacity="${opacity}"/>`);
  const defs = [
    `<clipPath id="b-shape"><path clip-rule="evenodd" d="${FLAT_PATH}"/></clipPath>`,
    '<linearGradient id="b-shine" x1="0" y1="0" x2="1" y2="0">', ...stops, "</linearGradient>",
  ];
  return [
    `<svg class="boot-mark" viewBox="0 0 ${MARK_BOX.width} ${MARK_BOX.height}" fill="none" xmlns="http://www.w3.org/2000/svg">`,
    "      <defs>", ...defs.map((l) => `        ${l}`), "      </defs>",
    `      <path fill="currentColor" fill-rule="evenodd" d="${FLAT_PATH}"/>`,
    '      <g clip-path="url(#b-shape)"><rect class="boot-shine" x="-44" y="-4" width="44" height="56" fill="url(#b-shine)"/></g>',
    "    </svg>",
  ].join("\n");
}

function writeMarks() {
  writeFileSync(join(here, "mark.svg"), markSvg());
  writeFileSync(join(here, "mark-flat.svg"), flatMarkSvg());
  writeFileSync(join(renderer, "src/assets/realm-mark.svg"), flatMarkSvg(PLANES.left));
  const page = join(renderer, "index.html");
  const html = readFileSync(page, "utf8");
  const boot = /<svg class="boot-mark"[\s\S]*?<\/svg>/;
  if (!boot.test(html)) throw new Error(`no <svg class="boot-mark"> in ${page}`);
  writeFileSync(page, html.replace(boot, bootMark()));
  console.log("wrote mark.svg, mark-flat.svg, assets/realm-mark.svg and the boot mark in index.html");
}

/** The menu-bar template's size in points: the silhouette fills it edge to edge, about 15.6 pt tall in
 *  a 22 pt bar, which is where macOS's own menu-bar glyphs sit. */
const TRAY = { width: 18, height: 16 };

/**
 * The menu-bar item's picture: the flat mark in black on transparent, at 1x and 2x. macOS reads only
 * the alpha of an image named `…Template` and paints it in the menu bar's own ink — black on a light
 * bar, white on a dark one, dimmed when the menu is inactive — so the file carries no colour of its own.
 * The viewBox is cropped to the silhouette so the glyph is as tall as the bar allows.
 */
async function writeTray(browser) {
  const svg = flatMarkSvg("#000000")
    .replace(/width="\d+" height="\d+" viewBox="[^"]+"/, `width="${TRAY.width}" height="${TRAY.height}" viewBox="0 6.6795 40 34.641"`);
  for (const scale of [1, 2]) {
    const w = TRAY.width * scale, h = TRAY.height * scale;
    const png = await browser.shoot(page(`<img src="${svgUrl(svg)}" width="${w}" height="${h}" style="display:block">`), w, h);
    const name = `trayTemplate${scale === 2 ? "@2x" : ""}.png`;
    writeFileSync(join(desktopResources, name), png);
    console.log(`wrote apps/desktop/resources/${name}`);
  }
}

/** The mark's scale on Icon Composer's 1024 pt canvas, which is the whole body (macOS adds the margin
 *  when it compiles): 68% of the body across, as icons.mjs draws it (14 px a unit on an 824 px body). */
const COMPOSER_SCALE = (14 * 1024) / 824;

/**
 * The bundle's icon as an Icon Composer document, which electron-builder compiles with actool into
 * Assets.car and names in CFBundleIconName. On macOS 26 and later an app with only an .icns is drawn
 * shrunk onto a light plate at 32 pt and below (Force Quit, Finder's lists); an Icon Composer icon
 * fills the body at every size. One flat layer: no glass, specular, translucency or shadow.
 */
function writeIconComposer() {
  const dir = join(resources, "icon.icon");
  rmSync(dir, { recursive: true, force: true });
  mkdirSync(join(dir, "Assets"), { recursive: true });
  // Icon Composer clips by the nonzero rule whatever the clip-rule says, so the doorway is wound
  // against the silhouette: that cuts it under either rule.
  const door = polygon(MARK.front);
  const mark = markSvg();
  if (!mark.includes(door)) throw new Error("no doorway in markSvg()");
  writeFileSync(join(dir, "Assets", "mark.svg"), mark.replace(door, polygon([...MARK.front].reverse())));
  const ground = ICONS.find((i) => i.id === "default").ground[0];
  const srgb = [1, 3, 5].map((i) => (parseInt(ground.slice(i, i + 2), 16) / 255).toFixed(5)).join(",");
  const icon = {
    fill: { solid: `srgb:${srgb},1.00000` },
    groups: [{
      layers: [{
        "image-name": "mark.svg",
        name: "mark",
        glass: false,
        position: { scale: Number(COMPOSER_SCALE.toFixed(4)), "translation-in-points": [0, 0] },
      }],
      shadow: { kind: "none", opacity: 0 },
      specular: false,
      translucency: { enabled: false, value: 0 },
    }],
    "supported-platforms": { squares: ["macOS"] },
  };
  writeFileSync(join(dir, "icon.json"), `${JSON.stringify(icon, null, 2)}\n`);
  console.log("wrote resources/icon.icon");
}

const browser = await openChrome();
try {
  const sheetAt = process.argv.indexOf("--sheet");
  if (sheetAt !== -1) {
    await sheet(browser, process.argv[sheetAt + 1] ?? "sheet.png");
  } else {
    writeMarks();
    writeIconComposer();
    await writeTray(browser);
    mkdirSync(runtime, { recursive: true });
    for (const icon of ICONS) {
      // Settings draws these and the Dock is handed them as they are, so they carry the glass edge
      // macOS would otherwise have drawn; the bundle's icon below leaves it to macOS.
      writeFileSync(join(runtime, `${icon.id}.png`), await renderAt(browser, iconSvg(icon, { glass: true }), RUNTIME_SIZE));
      console.log(`wrote assets/app-icons/${icon.id}.png`);
    }
    const scratch = mkdtempSync(join(tmpdir(), "realm-iconset-"));
    try {
      const iconset = join(scratch, "icon.iconset");
      mkdirSync(iconset);
      const svg = iconSvg(ICONS.find((i) => i.id === "default"));
      for (const pt of ICNS) {
        for (const scale of [1, 2]) {
          writeFileSync(join(iconset, `icon_${pt}x${pt}${scale === 2 ? "@2x" : ""}.png`), await renderAt(browser, svg, pt * scale));
        }
      }
      writeFileSync(join(resources, "icon.png"), await renderAt(browser, svg, 1024));
      execFileSync("iconutil", ["-c", "icns", iconset, "-o", join(resources, "icon.icns")]);
      console.log("wrote resources/icon.png and resources/icon.icns");
    } finally {
      rmSync(scratch, { recursive: true, force: true });
    }
  }
} finally {
  await browser.close();
}
