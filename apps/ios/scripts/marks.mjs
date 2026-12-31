// Realm's marks for the iPhone, written into the asset catalog from the files the Mac draws them from,
// and a Swift file naming them.
//
//   node apps/ios/scripts/marks.mjs            # write the image sets and Marks.swift
//   node apps/ios/scripts/marks.mjs --check    # exit 1 if what is on disk has drifted
//
// - The Realm mark, as a template and as the logo in its blue: resources/icon-src/mark.mjs, the source of every drawing of it.
// - Each agent's mark: AGENT_META's icon (packages/contracts/src/presets.ts), drawn from the vendor's
//   vector in packages/ui/src/brand-icons.ts, or from the Hugeicons pack for the two agents with no
//   vendor vector (Hermes' caduceus, the scripted agent's bot).
// - Every glyph a space can wear: SPACE_ICONS, through the name map in packages/ui/src/Icon.tsx, from
//   the Hugeicons pack the desktop draws them with.
// - Each computer's mark (COMPUTER_MARKS below): the Apple, or the logo of the driver that made it
//   (apps/server/src/computers/drivers.ts), as the desktop's machine chip draws it.
// - Every glyph the app's own views draw (APP_ICONS below), taken from Icon.tsx's own map, so a chevron or
//   a clock is the one the Mac draws.
//
// Each is an SVG the catalog keeps as a vector, so it is sharp at every Dynamic Type size. The agent and
// space glyphs are templates: they take the colour of the text beside them, as `currentColor` does on
// the Mac. A vendor mark drawn in more than one colour (brand-icons.ts `art`) is a picture instead: its
// blurs and masks are ones the catalog's SVG renderer drops, so it is rasterized by headless Chrome (the
// engine the Mac draws it with) into a PNG whose alpha is still the silhouette, so it serves as a template too.
// The PNG carries the SVG it was drawn from, which is what --check compares. A stroke glyph is drawn at the weight the desktop's `iconStroke` gives the size it is shown
// at here, so it holds the weight of the text beside it rather than thinning as it shrinks.
// marks.test.ts holds the files on disk to this.
import { execFileSync } from "node:child_process";
import { readFileSync, readdirSync, rmSync, mkdirSync, mkdtempSync, writeFileSync, existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, relative } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { crc32 } from "node:zlib";

const here = dirname(fileURLToPath(import.meta.url));
export const repoRoot = join(here, "../../..");
export const CATALOG = join(repoRoot, "apps/ios/Realm/Assets.xcassets/Marks");
export const SWIFT = join(repoRoot, "apps/ios/Realm/Theme/Marks.swift");
const ICON_TSX = join(repoRoot, "packages/ui/src/Icon.tsx");

/** The glyphs the app's views draw, by their names in Icon.tsx. */
export const APP_ICONS = [
  "add",
  "agents",
  "alarm",
  "alert",
  "alertCircle",
  "archive",
  "arrowDown",
  "arrowRight",
  "arrowUp",
  "arrowUpDown",
  "attach",
  "bell",
  "bold",
  "branch",
  "browser",
  "bug",
  "calendar",
  "camera",
  "chat",
  "check",
  "checkCircle",
  "chevronDown",
  "chevronLeft",
  "chevronRight",
  "chevronUp",
  "clipboard",
  "clock",
  "close",
  "code",
  "context",
  "copy",
  "cube",
  "diff",
  "documents",
  "edit",
  "errorCircle",
  "external",
  "fileCode",
  "filePdf",
  "fileZip",
  "filter",
  "folder",
  "gauge",
  "grid",
  "hide",
  "home",
  "image",
  "info",
  "key",
  "laptop",
  "layout",
  "libraryBook",
  "link",
  "list",
  "machine",
  "merged",
  "mic",
  "minus",
  "moon",
  "more",
  "padlock",
  "pause",
  "pending",
  "pin",
  "plan",
  "play",
  "plug",
  "prDraft",
  "pullRequest",
  "quote",
  "reload",
  "report",
  "review",
  "saved",
  "search",
  "settings",
  "shieldAlert",
  "shieldCheck",
  "shieldQuestion",
  "simulator",
  "sparkles",
  "squareRoundCorner",
  "star",
  "stop",
  "table",
  "target",
  "team",
  "terminal",
  "timer",
  "tool",
  "toolLayers",
  "trash",
  "undo",
  "unpin",
  "user",
  "userCircle",
  "video",
];

/** The marks the desktop's machine chip draws for a computer (`hostMark`): the Apple for a Mac, each
 *  driver's `logo`, and the cloud for one the Mac has no record of. marks.test.ts holds the drivers to it. */
export const COMPUTER_MARKS = ["apple", "aws", "blaxel", "cloud", "googleCloud", "linux"];

/** The ones the Mac draws solid, as the transport buttons and a saved turn's ribbon: a second image of the
 *  same glyph with its shape filled, named `<name>Filled`. */
export const FILLED_ICONS = ["play", "pause", "stop", "saved"];

/** The size a space's or an agent's glyph is shown at, in points: the 20 pt of a row's leading glyph.
 *  The desktop's `iconStroke` for that size is its 1.5 px ceiling. */
export const GLYPH_POINTS = 20;
/** The size the app's own glyphs are mostly drawn at, in points: a row's or a control's 14 to 18 pt, where
 *  the desktop's `iconStroke` holds 1.167 to 1.5 px, or 2 units of the 24-unit grid. */
export const APP_GLYPH_POINTS = 16;
const iconStroke = (size) => Math.min(1.5, Math.max(1.125, size / 12));

const json = (value) => `${JSON.stringify(value, null, 2)}\n`;
const folder = (namespace) => json({ info: { author: "xcode", version: 1 }, ...(namespace ? { properties: { "provides-namespace": true } } : {}) });
const imageSet = (file, template, vector = true) => json({
  images: [{ filename: file, idiom: "universal" }],
  info: { author: "xcode", version: 1 },
  properties: { "preserves-vector-representation": vector, "template-rendering-intent": template ? "template" : "original" },
});

/** The pixel size a multicolour mark is rasterized at: the glyph's 20 pt at 3x, twice over, so it
 *  stays sharp when Dynamic Type scales it up. */
export const ART_PIXELS = GLYPH_POINTS * 3 * 2;

const num = (n) => (Number.isInteger(n) ? String(n) : n.toFixed(3).replace(/\.?0+$/, ""));

/** A vendor's mark as a filled SVG. Its height is the glyph's; its width follows the mark's aspect. */
export function brandSvg(mark) {
  const viewBox = mark.viewBox ?? "0 0 24 24";
  const [, , w, h] = viewBox.split(/[\s,]+/).map(Number);
  const paths = typeof mark.d === "string" ? [mark.d] : mark.d;
  const rule = mark.evenOdd ? ` fill-rule="evenodd"` : "";
  return [
    `<svg xmlns="http://www.w3.org/2000/svg" width="${num((GLYPH_POINTS * w) / h)}" height="${GLYPH_POINTS}" viewBox="${viewBox}">`,
    ...paths.map((d) => `<path fill="#000000"${rule} d="${d}"/>`),
    "</svg>",
    "",
  ].join("\n");
}

/** A vendor's mark in its own colours, as the machine chip draws it `colored`: each path in its fill. */
export function filledSvg(mark) {
  const viewBox = mark.viewBox ?? "0 0 24 24";
  const [, , w, h] = viewBox.split(/[\s,]+/).map(Number);
  const rule = mark.evenOdd ? ` fill-rule="evenodd"` : "";
  return [
    `<svg xmlns="http://www.w3.org/2000/svg" width="${num((GLYPH_POINTS * w) / h)}" height="${GLYPH_POINTS}" viewBox="${viewBox}">`,
    ...mark.d.map((d, i) => `<path fill="${mark.fills[i]}"${rule} d="${d}"/>`),
    "</svg>",
    "",
  ].join("\n");
}

/** A mark the chip draws in its vendor's colours alone: every path has a fill of its own. One with a
 *  path left in `currentColor` (AWS's wordmark) is a silhouette here, as a template takes one colour. */
const inColour = (mark) => Array.isArray(mark?.fills) && mark.fills.every(Boolean);

/** A multicolour vendor mark as the SVG the Mac draws (packages/ui/src/BrandArt.tsx), for rasterizing. */
export function artSvg(mark) {
  const [x, y, w, h] = mark.viewBox.split(/[\s,]+/).map(Number);
  const paths = typeof mark.d === "string" ? [mark.d] : mark.d;
  const rule = mark.evenOdd ? ` fill-rule="evenodd"` : "";
  const attrs = (layer) => (layer.transform ? ` transform="${layer.transform}"` : "") + ` fill="${layer.fill}"`;
  return [
    `<svg xmlns="http://www.w3.org/2000/svg" width="${num((ART_PIXELS * w) / h)}" height="${ART_PIXELS}" viewBox="${mark.viewBox}">`,
    "<defs>",
    `<mask id="m" maskUnits="userSpaceOnUse" x="${x}" y="${y}" width="${w}" height="${h}" style="mask-type:alpha">`,
    ...paths.map((d) => `<path fill="#000000"${rule} d="${d}"/>`),
    "</mask>",
    ...mark.art.map(({ region: [fx, fy, fw, fh], blur }, i) =>
      `<filter id="f${i}" x="${fx}" y="${fy}" width="${fw}" height="${fh}" filterUnits="userSpaceOnUse" color-interpolation-filters="sRGB"><feGaussianBlur stdDeviation="${blur}"/></filter>`),
    "</defs>",
    ...paths.map((d) => `<path fill="${mark.color}"${rule} d="${d}"/>`),
    `<g mask="url(#m)">`,
    ...mark.art.map((layer, i) => `<g filter="url(#f${i})">` + ("d" in layer
      ? `<path d="${layer.d}"${attrs(layer)}/>`
      : `<ellipse cx="${layer.cx}" cy="${layer.cy}" rx="${layer.rx}" ry="${layer.ry}"${attrs(layer)}/>`) + "</g>"),
    "</g>",
    "</svg>",
    "",
  ].join("\n");
}

/** A picture to draw rather than text to write: the SVG a PNG in the catalog is rasterized from. */
class Raster {
  constructor(svg) { this.svg = svg; }
}

/** The SVG a PNG this script drew records in its `Source` text chunk, or null. */
export function rasterSource(png) {
  for (let at = 8; at + 8 <= png.length;) {
    const length = png.readUInt32BE(at);
    const type = png.toString("latin1", at + 4, at + 8);
    const data = png.subarray(at + 8, at + 8 + length);
    if (type === "tEXt" && data.toString("latin1").startsWith("Source\0")) return data.toString("latin1").slice(7);
    at += 12 + length;
  }
  return null;
}

/** Rasterize an SVG to a PNG on a transparent page with headless Chrome, and record the SVG in it. */
function rasterize(svg) {
  const chrome = process.env.CHROME ?? "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome";
  const dir = mkdtempSync(join(tmpdir(), "realm-marks-"));
  try {
    const [, width, height] = svg.match(/width="([\d.]+)" height="([\d.]+)"/);
    writeFileSync(join(dir, "mark.html"), `<!doctype html><style>html,body{margin:0}svg{display:block}</style>${svg}`);
    execFileSync(chrome, ["--headless=new", "--disable-gpu", "--no-first-run", `--user-data-dir=${join(dir, "profile")}`,
      "--hide-scrollbars", "--default-background-color=00000000", "--virtual-time-budget=2000",
      `--window-size=${Math.ceil(Number(width))},${height}`, `--screenshot=${join(dir, "mark.png")}`,
      pathToFileURL(join(dir, "mark.html")).href], { stdio: "ignore", timeout: 60_000 });
    const png = readFileSync(join(dir, "mark.png"));
    const body = Buffer.concat([Buffer.from("tEXt", "latin1"), Buffer.from(`Source\0${svg}`, "latin1")]);
    const chunk = Buffer.alloc(body.length + 8);
    chunk.writeUInt32BE(body.length - 4, 0);
    body.copy(chunk, 4);
    chunk.writeUInt32BE(crc32(body), body.length + 4);
    const iend = png.length - 12;
    return Buffer.concat([png.subarray(0, iend), chunk, png.subarray(iend)]);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

/** A Hugeicons glyph as a stroked SVG, at the stroke the desktop gives a glyph of this size. */
export function strokeSvg(icon, points = GLYPH_POINTS, filled = false) {
  const scale = (iconStroke(points) * 24) / points / 1.5;
  const kebab = (k) => k.replace(/[A-Z]/g, (c) => `-${c.toLowerCase()}`);
  const parts = icon.map(([tag, attrs]) => {
    const list = Object.entries(attrs).filter(([k]) => k !== "key").map(([k, v]) => {
      if (k === "strokeWidth") return `stroke-width="${num(Number(v) * scale)}"`;
      if (v === "currentColor") return `${kebab(k)}="#000000"`;
      return `${kebab(k)}="${v}"`;
    });
    // A part that names no fill is a line, not a shape: SVG would otherwise fill it black.
    if (!("fill" in attrs)) list.push(`fill="${filled ? "#000000" : "none"}"`);
    return `<${tag} ${list.join(" ")}/>`;
  });
  return [
    `<svg xmlns="http://www.w3.org/2000/svg" width="${points}" height="${points}" viewBox="0 0 24 24" fill="none">`,
    ...parts,
    "</svg>",
    "",
  ].join("\n");
}

/** Icon.tsx's name → the Hugeicons export it draws, for the names asked for. */
export function hugeiconExports(names, source = readFileSync(ICON_TSX, "utf8")) {
  const map = source.slice(source.indexOf("export const icons = {"));
  const found = new Map();
  for (const name of names) {
    const match = map.match(new RegExp(`[\\s{,]${name}:\\s*(\\w+Icon)\\b`));
    if (!match) throw new Error(`Icon.tsx draws no glyph called ${name}`);
    found.set(name, match[1]);
  }
  return found;
}

/** Everything the script reads, loaded once. */
export async function sources() {
  const { flatMarkSvg, PLANES } = await import(pathToFileURL(join(repoRoot, "resources/icon-src/mark.mjs")).href);
  const { brandMarks } = await import(pathToFileURL(join(repoRoot, "packages/ui/src/brand-icons.ts")).href);
  const { AGENT_META, SPACE_ICONS } = await import(pathToFileURL(join(repoRoot, "packages/contracts/src/presets.ts")).href);
  const pack = await import(pathToFileURL(packIndex()).href);
  const { icons } = await import(pathToFileURL(ICON_TSX).href);
  return { flatMarkSvg, PLANES, brandMarks, AGENT_META, SPACE_ICONS, pack, icons, iconTsx: readFileSync(ICON_TSX, "utf8") };
}

/** The free pack, under the names Icon.tsx imports (packages/ui/src/hugeicons.ts), even where the Pro
 *  packs are installed: this catalog is committed, the repo is public, and Hugeicons Pro artwork is never
 *  committed (docs/dev/hugeicons.md). The free set is Stroke Rounded, so the iPhone's glyphs are the
 *  rounded drawings of the Mac's Stroke Standard ones. */
function packIndex() {
  return join(repoRoot, "packages/ui/src/hugeicons.ts");
}

/** Every file the script owns, path → contents. */
export function build(s) {
  const files = new Map();
  const put = (path, contents) => files.set(join(CATALOG, path), contents);
  put("Contents.json", folder(false));

  // The mark: a template for a glyph beside text, and the logo in its own blue where it stands on its own.
  put("RealmMark.imageset/Contents.json", imageSet("realm-mark.svg", true));
  put("RealmMark.imageset/realm-mark.svg", s.flatMarkSvg("#000000"));
  put("RealmLogo.imageset/Contents.json", imageSet("realm-logo.svg", false));
  put("RealmLogo.imageset/realm-logo.svg", s.flatMarkSvg(s.PLANES.left));

  // Agents: one image per distinct icon AGENT_META names.
  const agentIcons = [...new Set(Object.values(s.AGENT_META).map((m) => m.icon))].sort();
  const strokeAgents = agentIcons.filter((icon) => !(icon in s.brandMarks));
  const agentStrokes = hugeiconExports(strokeAgents, s.iconTsx);
  put("Agents/Contents.json", folder(true));
  for (const icon of agentIcons) {
    if (s.brandMarks[icon]?.art) {
      put(`Agents/${icon}.imageset/Contents.json`, imageSet(`${icon}.png`, false, false));
      put(`Agents/${icon}.imageset/${icon}.png`, new Raster(artSvg(s.brandMarks[icon])));
      continue;
    }
    const svg = icon in s.brandMarks ? brandSvg(s.brandMarks[icon]) : strokeSvg(s.pack[agentStrokes.get(icon)]);
    put(`Agents/${icon}.imageset/Contents.json`, imageSet(`${icon}.svg`, true));
    put(`Agents/${icon}.imageset/${icon}.svg`, svg);
  }

  // Spaces: every glyph the picker offers.
  const spaceStrokes = hugeiconExports(s.SPACE_ICONS, s.iconTsx);
  put("Spaces/Contents.json", folder(true));
  for (const name of s.SPACE_ICONS) {
    const icon = s.pack[spaceStrokes.get(name)];
    if (!icon) throw new Error(`the Hugeicons pack has no ${spaceStrokes.get(name)}`);
    put(`Spaces/${name}.imageset/Contents.json`, imageSet(`${name}.svg`, true));
    put(`Spaces/${name}.imageset/${name}.svg`, strokeSvg(icon));
  }

  // Computers: the machine chip's marks, a vendor's in its colours where every part has one.
  put("Computers/Contents.json", folder(true));
  for (const name of COMPUTER_MARKS) {
    const brand = s.brandMarks[name];
    const svg = !brand ? strokeSvg(s.icons[name]) : inColour(brand) ? filledSvg(brand) : brandSvg(brand);
    put(`Computers/${name}.imageset/Contents.json`, imageSet(`${name}.svg`, !inColour(brand)));
    put(`Computers/${name}.imageset/${name}.svg`, svg);
  }

  // The app's own glyphs, at the weight of the 14 to 18 pt rows and controls they sit in.
  put("Icons/Contents.json", folder(true));
  for (const name of APP_ICONS) {
    // From Icon.tsx's own map, so a glyph it composes from the pack's parts (the permission shields) is the same drawing.
    const icon = s.icons[name];
    if (!icon) throw new Error(`Icon.tsx draws no glyph called ${name}`);
    put(`Icons/${name}.imageset/Contents.json`, imageSet(`${name}.svg`, true));
    put(`Icons/${name}.imageset/${name}.svg`, strokeSvg(icon, APP_GLYPH_POINTS));
    if (FILLED_ICONS.includes(name)) {
      put(`Icons/${name}Filled.imageset/Contents.json`, imageSet(`${name}Filled.svg`, true));
      put(`Icons/${name}Filled.imageset/${name}Filled.svg`, strokeSvg(icon, APP_GLYPH_POINTS, true));
    }
  }

  files.set(SWIFT, swift(s, agentIcons));
  return files;
}

/** Every image `Icons/` holds, by name. */
export const appIconNames = () => [...APP_ICONS, ...FILLED_ICONS.map((name) => `${name}Filled`)].sort();

function swift(s, agentIcons) {
  const quote = (v) => JSON.stringify(v);
  const kinds = Object.entries(s.AGENT_META).sort(([a], [b]) => a.localeCompare(b));
  const colours = agentIcons.filter((icon) => s.brandMarks[icon]?.color).map((icon) => [icon, s.brandMarks[icon].color]);
  const art = agentIcons.filter((icon) => s.brandMarks[icon]?.art);
  return [
    "// Generated by apps/ios/scripts/marks.mjs from presets.ts, brand-icons.ts and Icon.tsx. Do not edit;",
    "// run the script. marks.test.ts fails when this or the image sets drift from those files.",
    "",
    "/// The marks in the catalog's Marks folder, by what names them on the Mac.",
    "enum Marks {",
    "    /// Each agent kind's mark (AGENT_META's `icon`), drawn from `Agents/<icon>`.",
    "    static let agents: [String: String] = [",
    ...kinds.map(([kind, meta]) => `        ${quote(kind)}: ${quote(meta.icon)},`),
    "    ]",
    "",
    "    /// Every agent mark the catalog holds, by the name the Mac sends as a session's `agentMark`.",
    "    static let agentIcons: Set<String> = [",
    ...agentIcons.map((icon) => `        ${quote(icon)},`),
    "    ]",
    "",
    "    /// The one colour a vendor draws its mark in, where the agent's identity is the point.",
    "    static let agentColors: [String: String] = [",
    ...colours.map(([icon, colour]) => `        ${quote(icon)}: ${quote(colour)},`),
    "    ]",
    "",
    "    /// Agent marks drawn in more than one colour: where colour is the point, drawn as they are, untinted.",
    "    static let agentArt: Set<String> = [",
    ...art.map((icon) => `        ${quote(icon)},`),
    "    ]",
    "",
    "    /// Every glyph a space's icon picker offers (SPACE_ICONS), drawn from `Spaces/<name>`.",
    "    static let spaces: Set<String> = [",
    ...s.SPACE_ICONS.map((name) => `        ${quote(name)},`),
    "    ]",
    "",
    "    /// Every computer's mark the machine chip draws (`hostMark`), drawn from `Computers/<name>`.",
    "    static let computers: Set<String> = [",
    ...COMPUTER_MARKS.map((name) => `        ${quote(name)},`),
    "    ]",
    "",
    "    /// Computer marks drawn in their vendor's colours rather than the text's.",
    "    static let computerArt: Set<String> = [",
    ...COMPUTER_MARKS.filter((name) => inColour(s.brandMarks[name])).map((name) => `        ${quote(name)},`),
    "    ]",
    "",
    "    /// Every glyph the app's own views draw (APP_ICONS, and a `Filled` image of each FILLED_ICONS), by its",
    "    /// name in Icon.tsx, drawn from `Icons/<name>`.",
    "    static let icons: Set<String> = [",
    ...appIconNames().map((name) => `        ${quote(name)},`),
    "    ]",
    "}",
    "",
  ].join("\n");
}

/** Every file on disk that differs from what the sources say, or should not be there. */
export function drift(files) {
  const problems = [];
  for (const [path, contents] of files) {
    const rel = relative(repoRoot, path);
    if (!existsSync(path)) problems.push(`${rel} is missing`);
    else if (contents instanceof Raster ? rasterSource(readFileSync(path)) !== contents.svg : readFileSync(path, "utf8") !== contents) {
      problems.push(`${rel} differs from its source`);
    }
  }
  for (const path of walk(CATALOG)) {
    if (!files.has(path)) problems.push(`${relative(repoRoot, path)} is not written by marks.mjs`);
  }
  return problems;
}

function walk(dir) {
  if (!existsSync(dir)) return [];
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) =>
    entry.isDirectory() ? walk(join(dir, entry.name)) : [join(dir, entry.name)]);
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const files = build(await sources());
  if (process.argv.includes("--check")) {
    const problems = drift(files);
    for (const problem of problems) console.error(problem);
    process.exit(problems.length ? 1 : 0);
  }
  rmSync(CATALOG, { recursive: true, force: true });
  for (const [path, contents] of files) {
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(path, contents instanceof Raster ? rasterize(contents.svg) : contents);
  }
  console.log(`wrote ${files.size} files under ${relative(repoRoot, CATALOG)} and ${relative(repoRoot, SWIFT)}`);
}
