// Run after split-styles.mjs on branches that still use the old palette.
import { readdirSync, readFileSync, writeFileSync } from "node:fs";

const names = {
  "--rl-frame": "--page",
  "--rl-panel": "--canvas",
  "--rl-raised": "--fill-1",
  "--rl-card": "--fill-1",
  "--rl-tile": "--fill-1",
  "--rl-hover": "--fill-2",
  "--rl-card-hover": "--fill-2",
  "--rl-frame-raised": "--fill-2",
  "--rl-tile-hover": "--fill-2",
  "--rl-active": "--fill-3",
  "--rl-frame-raised-hover": "--fill-3",
  "--rl-tile-press": "--fill-3",
  "--rl-line": "--line",
  "--rl-hairline": "--line",
  "--rl-divider": "--line",
  "--rl-line-strong": "--line-strong",
  "--rl-divider-hover": "--line-strong",
  "--rl-text-bright": "--ink",
  "--rl-text-dim": "--ink-2",
  "--rl-text-faint": "--ink-3",
  "--rl-accent": "--accent",
  "--rl-accent-contrast": "--on-accent",
  "--rl-accent-fill": "--accent-fill",
  "--rl-accent-fill-hover": "--accent-fill-hover",
  "--rl-accent-press": "--accent-fill-press",
  "--rl-danger": "--red",
  "--rl-danger-contrast": "--on-danger",
  "--rl-danger-fill": "--danger-fill",
  "--rl-danger-fill-hover": "--danger-fill-hover",
  "--rl-danger-press": "--danger-fill-press",
  "--rl-warning": "--orange",
  "--rl-success": "--green",
  "--rl-space": "--space-identity",
  "--rl-terminal-bg": "--terminal-ground",
  "--rl-terminal-ink-dim": "--terminal-ink-dim",
  "--rl-on-media": "--on-media",
  "--rl-edge": "--shadow-hairline",
  "--surface": "--fill-1",
  "--inset": "--fill-1",
  "--hover": "--fill-2",
  "--hover-2": "--fill-3",
  "--field": "--fill-2",
  "--line-soft": "--fill-2",
  "--mark": "--fill-3",
  "--mark-strong": "--line-strong",
  "--divider": "--line",
  "--divider-hover": "--line-strong",
  "--btn-ring": "--line",
  "--card-ring": "--line",
  "--stripe": "--fill-1",
  "--stripe-bg": "--fill-1",
  "--well-tint": "--fill-2",
  "--chart-grid": "--line",
  "--glass-ground": "--canvas",
  "--glass-knob": "--on-media",
  "--scrim-soft": "--scrim",
};

const directory = new URL("../src/renderer/src/styles/", import.meta.url);
for (const file of readdirSync(directory).filter((name) => name.endsWith(".css"))) {
  const url = new URL(file, directory);
  const css = readFileSync(url, "utf8");
  const source = file === "model-picker.css"
    ? css.replace("--inset: 11px", "--track-inset: 11px").replace(/var\(--inset\)(?= [*+\-])/g, "var(--track-inset)")
    : css;
  const migrated = source.replace(/var\((--[\w-]+)(?=[,\s)])/g, (match, name) =>
    names[name] ? `var(${names[name]}` : match);
  if (migrated !== css) writeFileSync(url, migrated);
}
