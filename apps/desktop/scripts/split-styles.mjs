import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const desktop = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const renderer = path.join(desktop, "src/renderer/src");
const areas = [
  ["base", null], ["sidebar", "/* ── Sidebar"], ["menus", "/* ── Menus / overlays"],
  ["session-dock", "/* ── The session summary panel"], ["skills", "/* ── Skill picker"],
  ["model-picker", "/* ── Model picker"], ["simulator", "/* ── Simulator pane"],
  ["main", "/* ── Main:"], ["quick-chat", "/* ── Quick chat:"], ["machine", "/* ── Machine pane"],
  ["app-view", "/* ── App pane"], ["browser", "/* ── Browser pane"], ["caret", "/* ── The caret"],
  ["tooltip-toasts", "/* ── The tooltip"], ["sheets", "/* ── Sheets / palette"],
  ["session", "/* ── Session pane"], ["prompter", "/* ── The prompter (§4)"],
  ["connections", "/* ── The Connections marketplace"], ["controls", "/* ── Squircle surfaces"],
  ["glass", "/* ── The prompter on a thinned pane"], ["onboarding", "/* ── First run:"],
  ["space-fields", "/* ── A space's fields"], ["scrollbars", "/* ── Scrollbars: one thumb"],
  ["motion", "/* ── Motion (§6)"], ["diff", "/* ── Diff pane"],
  ["settings", "/* ── Worktree removal confirm"], ["space-page", "/* ── A space's page:"],
  ["schedules", "/* ── Scheduled tasks"], ["code-review", "/* ── Code review"],
  ["library", "/* ── The Library's file browser"], ["documents", "/* ── Document panes"],
  ["media", "/* ── Inline media:"], ["themes-fonts", "/* ── A long list folded"],
  ["you", "/* ── The page about you"], ["session-files", "/* ── The agent's plan, as a transcript block"],
  ["teammates", "/* ── Teammates (Teams v2)"],
];

function writeAreaSplit(sourcePath, outDir, boundaries) {
  const source = fs.readFileSync(sourcePath, "utf8");
  const starts = [...source.matchAll(/^\/\* ──.*$/gm)].map((m) => m.index);
  const ranges = [{ name: boundaries[0][0], start: 0 }];
  for (const [name, marker] of boundaries.slice(1)) {
    let index = starts.find((start) => source.startsWith(marker, start));
    if (index === undefined) throw new Error(`Missing section marker: ${marker}`);
    while (index > 0 && /[\r\n]/.test(source[index - 1])) index--;
    ranges.push({ name, start: index });
  }
  ranges.sort((a, b) => a.start - b.start);
  fs.rmSync(outDir, { recursive: true, force: true });
  fs.mkdirSync(outDir, { recursive: true });
  const imports = [];
  for (let i = 0; i < ranges.length; i++) {
    const { name, start } = ranges[i];
    const end = ranges[i + 1]?.start ?? source.length;
    const filename = `${name}.css`;
    // The area files sit one folder below styles.css, so its font URLs climb one level to match.
    fs.writeFileSync(path.join(outDir, filename), source.slice(start, end).replaceAll('url("./assets/', 'url("../assets/'));
    imports.push(`@import "./${filename}";`);
  }
  fs.writeFileSync(path.join(outDir, "index.css"), `${imports.join("\n")}\n`);
}

writeAreaSplit(path.join(renderer, "styles.css"), path.join(renderer, "styles"), areas);

const tokenSource = fs.readFileSync(path.join(renderer, "theme/tokens.css"), "utf8");
const tokenOut = path.join(renderer, "theme/tokens");
fs.rmSync(tokenOut, { recursive: true, force: true });
fs.mkdirSync(tokenOut, { recursive: true });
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
const tokenChunks = [];
let cursor = 0;
let depth = 0;
let quote = "";
let comment = false;
for (let index = 0; index < tokenSource.length; index++) {
  const current = tokenSource[index];
  const next = tokenSource[index + 1];
  if (comment) {
    if (current === "*" && next === "/") { comment = false; index++; }
    continue;
  }
  if (quote) {
    if (current === "\\") index++;
    else if (current === quote) quote = "";
    continue;
  }
  if (current === "/" && next === "*") { comment = true; index++; continue; }
  if (current === "\"" || current === "'") { quote = current; continue; }
  if (current === "{") depth++;
  else if (current === "}") {
    depth--;
    if (depth === 0) {
      const end = index + 1;
      const family = familyOf(tokenSource.slice(cursor, end));
      const prior = tokenChunks.at(-1);
      if (prior?.family === family) prior.end = end;
      else tokenChunks.push({ family, start: cursor, end });
      cursor = end;
    }
  }
}
if (cursor < tokenSource.length) {
  if (tokenChunks.length) tokenChunks.at(-1).end = tokenSource.length;
  else tokenChunks.push({ family: "other", start: 0, end: tokenSource.length });
}
const familyCounts = new Map();
const tokenImports = [];
for (const chunk of tokenChunks) {
  const count = (familyCounts.get(chunk.family) ?? 0) + 1;
  familyCounts.set(chunk.family, count);
  const filename = `${chunk.family}-${String(count).padStart(2, "0")}.css`;
  fs.writeFileSync(path.join(tokenOut, filename), tokenSource.slice(chunk.start, chunk.end));
  tokenImports.push(`@import "./${filename}";`);
}
fs.writeFileSync(path.join(tokenOut, "index.css"), `${tokenImports.join("\n")}\n`);

fs.rmSync(path.join(renderer, "styles.css"));
fs.rmSync(path.join(renderer, "theme/tokens.css"));
