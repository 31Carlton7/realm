import { mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join, relative } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
export const repoRoot = join(here, "../../..");
export const CATALOG = join(repoRoot, "apps/ios/Realm/Assets.xcassets/Palette");
export const SWIFT = join(repoRoot, "apps/ios/Realm/Theme/Palette.swift");

export const SEEDS = {
  light: { surface: "#ffffff", ink: "#1a1c1f", accent: "#3a83f7", contrast: 45 },
  dark: { surface: "#18191c", ink: "#f5f5f5", accent: "#498df8", contrast: 60 },
};

export const TOKENS = [
  ["Page", "page"],
  ["Canvas", "canvas"],
  ["Fill1", "fill1"],
  ["Fill2", "fill2"],
  ["Fill3", "fill3"],
  ["Surface", "surface"],
  ["Inset", "inset"],
  ["Hover", "hover"],
  ["Hover2", "hover2"],
  ["Field", "field"],
  ["Ink", "ink"],
  ["Ink2", "ink2"],
  ["Ink3", "ink3"],
  ["AccentColor", "accent"],
  ["AccentInk", "accentInk"],
  ["AccentTint", "accentTint"],
  ["AccentFill", "accentFill"],
  ["AccentFillPress", "accentFillPress"],
  ["DangerFill", "dangerFill"],
  ["Green", "green"],
  ["GreenTint", "greenTint"],
  ["Orange", "orange"],
  ["OrangeTint", "orangeTint"],
  ["Red", "red"],
  ["RedTint", "redTint"],
  ["Line", "line"],
  ["LineStrong", "lineStrong"],
  ["Divider", "divider"],
  ["Mark", "mark"],
  ["Claude", "claude"],
  ["Claude2", "claude2"],
  ["Codex", "codex"],
  ["Codex2", "codex2"],
  ...Array.from({ length: 8 }, (_, i) => [`Series${i + 1}`, `series${i + 1}`]),
  ["ChartGrid", "chartGrid"],
  ["ChartAxis", "chartAxis"],
];

const STATES = {
  green: "#199e70", orange: "#e25507", red: "#e02e2a",
};
const SERIES = ["#3987e5", "#d95926", "#199e70", "#c98500", "#d55181", "#008300", "#9085e9", "#e66767"];
const INFO = { author: "xcode", version: 1 };
const json = (value) => `${JSON.stringify(value, null, 2)}\n`;
const byte = (hex, index) => parseInt(hex.slice(index, index + 2), 16);
const toLinear = (value) => { const c = value / 255; return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4; };
const toGamma = (value) => value <= 0.0031308 ? 12.92 * value : 1.055 * value ** (1 / 2.4) - 0.055;
const mix = (a, b, amount) => a.map((v, i) => Math.round(v + (b[i] - v) * amount));
const rgb = (hex) => [1, 3, 5].map((i) => byte(hex, i));
const luminance = (rgb) => { const [r, g, b] = rgb.map(toLinear); return 0.2126 * r + 0.7152 * g + 0.0722 * b; };
const contrast = (a, b) => { const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x); return (hi + 0.05) / (lo + 0.05); };
const WHITE = [255, 255, 255];
const BLACK = [0, 0, 0];

function legibleColor(color, ground, pole) {
  for (let amount = 0; amount <= 1; amount += 0.01) {
    const moved = mix(color, pole, amount);
    if (contrast(moved, ground) >= 4.6) return moved;
  }
  return pole;
}
const hex = (rgb) => `#${rgb.map((n) => n.toString(16).padStart(2, "0")).join("")}`;

// The design system's alphas of the ink at each face's default contrast; a theme's contrast scales them.
const FACES = {
  light: { contrast: 45, fills: [0.04, 0.065, 0.10], lines: [0.08, 0.14], inks: [0.695, 0.495] },
  dark: { contrast: 60, fills: [0.05, 0.08, 0.12], lines: [0.08, 0.16], inks: [0.72, 0.56] },
};

function derive(seed, mode) {
  const dark = mode === "dark";
  const face = FACES[mode];
  const scale = seed.contrast / face.contrast;
  const surfaceRGB = rgb(seed.surface);
  const inkRGB = rgb(seed.ink);
  const scaled = (alpha) => Math.min(1, alpha * scale);
  const tint = (alpha) => ({ hex: seed.ink, alpha: scaled(alpha) });
  const composite = (alpha) => hex(mix(surfaceRGB, inkRGB, scaled(alpha)));
  const [fill1, fill2, fill3] = face.fills.map(tint);
  const [line, lineStrong] = face.lines.map(tint);
  const [surface, inset, pressed] = face.fills.map(composite);
  const mixTint = (color, amount) => hex(mix(surfaceRGB, rgb(color), amount));
  const stateInk = (color) => hex(legibleColor(rgb(color), rgb(pressed), dark ? WHITE : BLACK));
  const stateTint = (color) => mixTint(color, dark ? 0.22 : 0.14);
  const accentFill = legibleColor(rgb(seed.accent), WHITE, BLACK);
  return {
    page: seed.surface,
    canvas: seed.surface,
    fill1, fill2, fill3,
    surface, inset, hover: inset, hover2: pressed, field: inset,
    ink: seed.ink,
    ink2: composite(face.inks[0]),
    ink3: composite(face.inks[1]),
    accent: seed.accent,
    accentInk: hex(legibleColor(rgb(seed.accent), rgb(inset), dark ? WHITE : BLACK)),
    accentTint: mixTint(seed.accent, dark ? 0.2 : 0.1),
    accentFill: hex(accentFill),
    accentFillPress: hex(mix(accentFill, BLACK, 0.14)),
    dangerFill: dark ? "#d8433e" : "#c6322e",
    green: stateInk(STATES.green), greenTint: stateTint(STATES.green),
    orange: stateInk(STATES.orange), orangeTint: stateTint(STATES.orange),
    red: stateInk(STATES.red), redTint: stateTint(STATES.red),
    line,
    lineStrong,
    divider: lineStrong,
    mark: fill3,
    claude: dark ? "#e0896b" : "#d97757",
    claude2: dark ? "#a5604a" : "#ecb39c",
    codex: dark ? "#1fbf95" : "#10a37f",
    codex2: dark ? "#17705a" : "#8fd3bf",
    ...Object.fromEntries(SERIES.map((color, i) => [`series${i + 1}`, color])),
    chartGrid: line,
    chartAxis: lineStrong,
  };
}

function colorEntry(color, appearance) {
  const { hex: solid, alpha } = typeof color === "string" ? { hex: color, alpha: 1 } : color;
  const linear = rgb(solid).map(toLinear);
  const p3 = [
    0.8225 * linear[0] + 0.1774 * linear[1],
    0.0332 * linear[0] + 0.9668 * linear[1],
    0.0171 * linear[0] + 0.0724 * linear[1] + 0.9108 * linear[2],
  ].map(toGamma);
  return {
    ...(appearance ? { appearances: [{ appearance: "luminosity", value: appearance }] } : {}),
    color: { "color-space": "display-p3", components: { alpha: alpha.toFixed(4), blue: p3[2].toFixed(4), green: p3[1].toFixed(4), red: p3[0].toFixed(4) } },
    idiom: "universal",
  };
}

export function build(seeds = SEEDS) {
  const faces = { light: derive(seeds.light, "light"), dark: derive(seeds.dark, "dark") };
  const files = new Map([[join(CATALOG, "Contents.json"), json({ info: INFO, properties: { "provides-namespace": false } })]]);
  const swift = ["// Generated by apps/ios/scripts/palette.mjs.", "import SwiftUI", "", "enum Palette {"];
  for (const [set, name] of TOKENS) {
    const light = faces.light[name], dark = faces.dark[name];
    if (!light || !dark) throw new Error(`Missing ${name} palette colour`);
    files.set(join(CATALOG, `${set}.colorset`, "Contents.json"), json({ colors: [colorEntry(light), colorEntry(dark, "dark")], info: INFO }));
    swift.push(`    static let ${name} = Color("${set}")`);
  }
  swift.push("}", "");
  files.set(SWIFT, swift.join("\n"));
  return files;
}

function strays(files) {
  let entries = [];
  try { entries = readdirSync(CATALOG); } catch { return []; }
  return entries.filter((entry) => entry.endsWith(".colorset") && !files.has(join(CATALOG, entry, "Contents.json"))).map((entry) => join(CATALOG, entry));
}

export function drift(files = build()) {
  const problems = [];
  for (const [path, contents] of files) {
    let current;
    try { current = readFileSync(path, "utf8"); } catch { problems.push(`${relative(repoRoot, path)} is missing`); continue; }
    const same = path.endsWith(".json") ? JSON.stringify(JSON.parse(current)) === JSON.stringify(JSON.parse(contents)) : current === contents;
    if (!same) problems.push(`${relative(repoRoot, path)} differs from palette.mjs`);
  }
  for (const path of strays(files)) problems.push(`${relative(repoRoot, path)} is not in the palette`);
  return problems;
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const files = build();
  if (process.argv.includes("--check")) {
    const problems = drift(files);
    for (const problem of problems) console.error(problem);
    if (problems.length) { console.error("Run: node apps/ios/scripts/palette.mjs"); process.exit(1); }
    console.log(`palette matches four seeds (${TOKENS.length} colours)`);
  } else {
    for (const path of strays(files)) rmSync(path, { recursive: true, force: true });
    for (const [path, contents] of files) { mkdirSync(dirname(path), { recursive: true }); writeFileSync(path, contents); }
    console.log(`wrote ${TOKENS.length} colour sets and ${relative(repoRoot, SWIFT)}`);
  }
}
