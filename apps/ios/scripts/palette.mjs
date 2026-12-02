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
  ["page", "Page", "page", "The page ground"],
  ["canvas", "Canvas", "canvas", "The working plane"],
  ["fill-1", "Fill1", "fill1", "The first ink fill"],
  ["fill-2", "Fill2", "fill2", "The second ink fill"],
  ["fill-3", "Fill3", "fill3", "The strongest ink fill"],
  ["surface", "Surface", "surface", "Cards and raised surfaces"],
  ["inset", "Inset", "inset", "Wells inside cards"],
  ["hover", "Hover", "hover", "A pressed row"],
  ["hover-2", "Hover2", "hover2", "A pressed control on a raised surface"],
  ["field", "Field", "field", "A text field"],
  ["ink", "Ink", "ink", "Primary text"],
  ["ink-2", "Ink2", "ink2", "Secondary text"],
  ["ink-3", "Ink3", "ink3", "Quiet text"],
  ["accent", "AccentColor", "accent", "Focus, selection, and links"],
  ["accent-ink", "AccentInk", "accentInk", "Text on an accent tint"],
  ["accent-tint", "AccentTint", "accentTint", "An accent wash"],
  ["accent-fill", "AccentFill", "accentFill", "A filled accent control"],
  ["accent-fill-press", "AccentFillPress", "accentFillPress", "A pressed accent control"],
  ["danger-fill", "DangerFill", "dangerFill", "A destructive control"],
  ["green", "Green", "green", "Done and allowed"],
  ["green-tint", "GreenTint", "greenTint", "A green wash"],
  ["orange", "Orange", "orange", "Needs attention"],
  ["orange-tint", "OrangeTint", "orangeTint", "An orange wash"],
  ["red", "Red", "red", "Failed and denied"],
  ["red-tint", "RedTint", "redTint", "A red wash"],
  ["line", "Line", "line", "A hairline"],
  ["line-strong", "LineStrong", "lineStrong", "A stronger hairline"],
  ["divider", "Divider", "divider", "A divider on one ground"],
  ["mark", "Mark", "mark", "Tracks and idle marks"],
  ["claude", "Claude", "claude", "Claude engine mark"],
  ["claude2", "Claude2", "claude2", "Secondary Claude tone"],
  ["codex", "Codex", "codex", "Codex engine mark"],
  ["codex2", "Codex2", "codex2", "Secondary Codex tone"],
  ...Array.from({ length: 8 }, (_, i) => [`series-${i + 1}`, `Series${i + 1}`, `series${i + 1}`, `Chart series ${i + 1}`]),
  ["chart-grid", "ChartGrid", "chartGrid", "Chart gridlines"],
  ["chart-axis", "ChartAxis", "chartAxis", "Chart axes"],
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
const rgba = (hex) => [1, 3, 5].map((i) => byte(hex, i));
const withAlpha = (surface, ink, alpha) => mix(rgba(surface), rgba(ink), alpha);
const luminance = (rgb) => { const [r, g, b] = rgb.map(toLinear); return 0.2126 * r + 0.7152 * g + 0.0722 * b; };
const contrast = (a, b) => { const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x); return (hi + 0.05) / (lo + 0.05); };
const WHITE = [255, 255, 255], BLACK = [0, 0, 0];
// `color` moved toward `pole` only as far as it takes to read at 4.5:1 against `ground`.
function solved(color, ground, pole) {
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
  // Fills are the ink laid on the surface and kept solid, since the phone's cards and menus float over content.
  const laid = (alpha) => hex(withAlpha(seed.surface, seed.ink, Math.min(1, alpha * scale)));
  // Lines stay alphas, so a hairline holds its step on a card as it does on the ground.
  const sheer = (alpha) => ({ hex: seed.ink, alpha: Math.min(1, alpha * scale) });
  const fills = face.fills.map(laid);
  const mixTint = (color, amount) => hex(mix(rgba(seed.surface), rgba(color), amount));
  const state = (name) => mixTint(STATES[name], dark ? 0.22 : 0.14);
  const accentFill = solved(rgba(seed.accent), WHITE, BLACK);
  return {
    page: seed.surface,
    canvas: seed.surface,
    fill1: fills[0], fill2: fills[1], fill3: fills[2],
    surface: fills[0], inset: fills[1], hover: fills[1], hover2: fills[2], field: fills[1],
    ink: seed.ink,
    ink2: laid(face.inks[0]),
    ink3: laid(face.inks[1]),
    accent: seed.accent,
    accentInk: hex(solved(rgba(seed.accent), rgba(fills[1]), dark ? WHITE : BLACK)),
    accentTint: mixTint(seed.accent, dark ? 0.2 : 0.1),
    accentFill: hex(accentFill),
    accentFillPress: hex(mix(accentFill, BLACK, 0.14)),
    dangerFill: dark ? "#d8433e" : "#c6322e",
    green: STATES.green, greenTint: state("green"),
    orange: STATES.orange, orangeTint: state("orange"),
    red: STATES.red, redTint: state("red"),
    line: sheer(face.lines[0]),
    lineStrong: sheer(face.lines[1]),
    divider: sheer(face.lines[1]),
    mark: sheer(face.fills[2]),
    claude: dark ? "#e0896b" : "#d97757",
    claude2: dark ? "#a5604a" : "#ecb39c",
    codex: dark ? "#1fbf95" : "#10a37f",
    codex2: dark ? "#17705a" : "#8fd3bf",
    ...Object.fromEntries(SERIES.map((color, i) => [`series${i + 1}`, color])),
    chartGrid: sheer(face.lines[0]),
    chartAxis: sheer(face.lines[1]),
  };
}

function colorEntry(color, appearance) {
  const { hex: solid, alpha } = typeof color === "string" ? { hex: color, alpha: 1 } : color;
  const linear = rgba(solid).map(toLinear);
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
  for (const [token, set, name, purpose] of TOKENS) {
    const key = name[0].toLowerCase() + name.slice(1);
    const light = faces.light[key], dark = faces.dark[key];
    if (!light || !dark) throw new Error(`Missing ${token} palette colour`);
    files.set(join(CATALOG, `${set}.colorset`, "Contents.json"), json({ colors: [colorEntry(light), colorEntry(dark, "dark")], info: INFO }));
    swift.push(`    /// ${purpose}.`);
    swift.push(`    static let ${name === "AccentColor" ? "accent" : name} = Color("${set}")`);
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
