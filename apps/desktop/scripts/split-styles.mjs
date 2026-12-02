import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const desktop = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const renderer = path.join(desktop, "src/renderer/src");
const areas = [
  ["sidebar", "/* ── Sidebar"],
  ["menus", "/* ── Menus / overlays"],
  ["session-dock", "/* ── The session summary panel"],
  ["skills", "/* ── Skill picker"],
  ["model-picker", "/* ── Model picker"],
  ["simulator", "/* ── Simulator pane"],
  ["main", "/* ── Main:"],
  ["quick-chat", "/* ── Quick chat:"],
  ["machine", "/* ── Machine pane"],
  ["app-view", "/* ── App pane"],
  ["browser", "/* ── Browser pane"],
  ["caret", "/* ── The caret"],
  ["tooltip-toasts", "/* ── The tooltip"],
  ["sheets", "/* ── Sheets / palette"],
  ["session", "/* ── Session pane"],
  ["prompter", "/* ── The prompter (§4)"],
  ["connections", "/* ── The Connections marketplace"],
  ["controls", "/* ── Squircle surfaces"],
  ["glass", "/* ── The prompter on a thinned pane"],
  ["onboarding", "/* ── First run:"],
  ["space-fields", "/* ── A space's fields"],
  ["scrollbars", "/* ── Scrollbars: one thumb"],
  ["motion", "/* ── Motion (§6)"],
  ["diff", "/* ── Diff pane"],
  ["settings", "/* ── Worktree removal confirm"],
  ["space-page", "/* ── A space's page:"],
  ["schedules", "/* ── Scheduled tasks"],
  ["code-review", "/* ── Code review"],
  ["library", "/* ── The Library's file browser"],
  ["documents", "/* ── Document panes"],
  ["media", "/* ── Inline media:"],
  ["themes-fonts", "/* ── A long list folded"],
  ["you", "/* ── The page about you"],
  ["session-files", "/* ── The agent's plan, as a transcript block"],
  ["teammates", "/* ── Teammates (Teams v2)"],
];

function splitAreas(source) {
  const starts = [...source.matchAll(/^\/\* ──.*$/gm)].map((match) => match.index);
  const ranges = [{ name: "base", start: 0 }];
  for (const [name, marker] of areas) {
    let start = starts.find((index) => source.startsWith(marker, index));
    if (start === undefined) throw new Error(`Missing section marker: ${marker}`);
    while (start > 0 && /[\r\n]/.test(source[start - 1])) start--;
    ranges.push({ name, start });
  }
  ranges.sort((a, b) => a.start - b.start);
  // The area files sit one folder below the original stylesheet's asset URLs.
  return ranges.map(({ name, start }, index) => [
    `${name}.css`,
    source.slice(start, ranges[index + 1]?.start).replaceAll('url("./assets/', 'url("../assets/'),
  ]);
}

const propertyFamilies = [
  ["colour", /(?:accent|color|ink|page|canvas|surface|inset|hover|field|stripe|green|orange|red|series|chart|line|mark|divider|overlay|tint|scrim|grain|picture|veil)/i],
  ["type", /(?:font|text|weight|tracking|letter)/i],
  ["space", /(?:space|pad|gap|inset|sidebar-w)/i],
  ["radius", /(?:radius|corner|sq-)/i],
  ["elevation", /(?:shadow|lift|ring|bevel)/i],
  ["motion", /(?:dur|ease|spring|travel|loop|stagger|wait)/i],
  ["glass", /(?:glass|frost|blur)/i],
  ["z", /(?:^|-)z(?:-|$)|z-index/i],
];
function familyOf(text) {
  const declarations = [...text.matchAll(/--([\w-]+)\s*:/g)].map((match) => match[1]);
  if (/@(?:-\w+-)?keyframes/i.test(text)) return "motion";
  if (!declarations.length) return "other";
  const families = new Set(declarations.map((prop) => propertyFamilies.find(([, pattern]) => pattern.test(prop))?.[0] ?? "other"));
  return families.size === 1 ? [...families][0] : "other";
}
function splitTokens(source) {
  const chunks = [];
  let cursor = 0;
  let depth = 0;
  for (const match of source.matchAll(/\/\*[\s\S]*?\*\/|"(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'|[{}]/g)) {
    if (match[0] === "{") depth++;
    if (match[0] !== "}") continue;
    depth--;
    if (depth !== 0) continue;
    const end = match.index + 1;
    const family = familyOf(source.slice(cursor, end));
    const prior = chunks.at(-1);
    if (prior?.family === family) prior.end = end;
    else chunks.push({ family, start: cursor, end });
    cursor = end;
  }
  if (chunks.length === 0 || depth !== 0) throw new Error("Expected complete token blocks");
  chunks.at(-1).end = source.length;

  const familyCounts = new Map();
  return chunks.map(({ family, start, end }) => {
    const count = (familyCounts.get(family) ?? 0) + 1;
    familyCounts.set(family, count);
    return [`${family}-${String(count).padStart(2, "0")}.css`, source.slice(start, end)];
  });
}

function writeSplit(directory, files) {
  fs.mkdirSync(directory, { recursive: true });
  for (const [filename, css] of files) fs.writeFileSync(path.join(directory, filename), css);
  const imports = files.map(([filename]) => `@import "./${filename}";\n`);
  fs.writeFileSync(path.join(directory, "index.css"), imports.join(""));
}

const stylesPath = path.join(renderer, "styles.css");
const tokensPath = path.join(renderer, "theme/tokens.css");
const styles = splitAreas(fs.readFileSync(stylesPath, "utf8"));
const tokens = splitTokens(fs.readFileSync(tokensPath, "utf8"));

writeSplit(path.join(renderer, "styles"), styles);
writeSplit(path.join(renderer, "theme/tokens"), tokens);
fs.unlinkSync(stylesPath);
fs.unlinkSync(tokensPath);
