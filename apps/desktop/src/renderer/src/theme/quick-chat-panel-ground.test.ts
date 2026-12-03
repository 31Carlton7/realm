import { existsSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { describe, expect, it } from "vitest";
import { deriveVars, REALM_SEED, seedFor, THEMES, themeModes, type Mode } from "@realm/ui";
import { CONTRAST_FLOOR } from "@realm/ui/src/themes";
import { parseOklch, srgb, srgbLuminance, type Oklch } from "@realm/contracts";
import { readStyles, readTokens } from "../test-utils/read-styles";

/** The quick chat panel's shapes show the app behind them through their ground, and that app is a
 *  desktop nobody chose, as a pane's is (`pane-ground.test.ts`, whose pessimistic model this is: the
 *  material under the shapes is assumed to do nothing, as it does when it cannot be cut). So Plain's
 *  body ink, and Glass's wherever it has no material, has to hold over a white window and a black one
 *  in every face, at the alpha the stylesheet gives it. */
function repoFile(rel: string): string {
  let dir = process.cwd();
  for (let i = 0; i < 6; i++) { const p = join(dir, rel); if (existsSync(p)) return p; dir = dirname(dir); }
  throw new Error(`cannot locate ${rel} from ${process.cwd()}`);
}
const styles = readStyles();
/** Main's numbers for the window, read from its source: the renderer's program cannot import main. */
const mainPanel = readFileSync(repoFile("apps/desktop/src/main/quick-chat-panel.ts"), "utf8");
const QUICK_CHAT_PANEL_INSET = Number(/QUICK_CHAT_PANEL_INSET = (\d+);/.exec(mainPanel)?.[1]);
const QUICK_CHAT_BAR = { height: Number(/QUICK_CHAT_BAR = \{ width: \d+, height: (\d+) \}/.exec(mainPanel)?.[1]) };

/** The share of black in the panel's ground, read from its rule. */
function groundBlack(): number {
  const m = /:root\[data-surface="quick-chat"\] \{[^}]*--panel-ground: color-mix\(in srgb, #000 (\d+)%, transparent\);/.exec(styles);
  if (!m) throw new Error("no ground for the quick chat panel in styles.css");
  return Number(m[1]) / 100;
}

/** A panel rule's declarations, by its exact selector. */
function rule(selector: string): string {
  const at = styles.indexOf(`${selector} {`);
  if (at < 0) throw new Error(`no rule for ${selector}`);
  return styles.slice(at, styles.indexOf("}", at));
}

describe("the quick chat panel's ground", () => {
  it("is black at 35 to 50%, so the desktop shows through clearly over the HUD material's blur", () => {
    expect(groundBlack()).toBeGreaterThanOrEqual(0.35);
    expect(groundBlack()).toBeLessThanOrEqual(0.5);
  });

  it("is dark in every theme: the panel's page is told the dark face", () => {
    expect(readFileSync(repoFile("apps/desktop/src/renderer/src/App.tsx"), "utf8"))
      .toMatch(/dataset\.surface === "quick-chat" \? "dark" : pref/);
  });

  it("puts the capsule and the card on the one ground, in both the painted and the plain path", () => {
    expect(rule(':root[data-surface="quick-chat"] .quick-chat .composer')).toContain("background: var(--panel-ground);");
    expect(rule(':root[data-surface="quick-chat"] .quick-chat-card')).toContain("background: var(--panel-ground);");
    expect(rule(':root[data-surface="quick-chat"][data-squircle] .quick-chat-card')).toContain("--sq-fill: var(--panel-ground);");
    expect(styles).toMatch(/:root\[data-surface="quick-chat"\]\[data-squircle\] \.quick-chat \.composer:focus-within \{[^}]*background: var\(--panel-ground\);/);
  });

  it("takes the ground solid under Reduce Transparency", () => {
    expect(styles).toMatch(/@media \(prefers-reduced-transparency: reduce\) \{\s*:root\[data-surface="quick-chat"\] \{ --panel-ground: var\(--prompter-ground\); \}/);
  });

  it("puts the answer and the toolbar on the same ground as the bar", () => {
    expect(rule(".quick-chat-answer")).toContain("background: var(--panel-ground);");
    expect(rule(".quick-chat-tools")).toContain("background: var(--panel-ground);");
  });

});

describe("the quick chat panel's frame", () => {
  it("leaves the margin main sizes the window with, so the shadow is not cut off", () => {
    expect(rule(':root[data-surface="quick-chat"]')).toContain(`--panel-inset: ${QUICK_CHAT_PANEL_INSET}px;`);
  });

  it("draws the bar as a capsule of main's bar height, painted path and plain", () => {
    const composer = rule(':root[data-surface="quick-chat"] .quick-chat .composer');
    expect(composer).toContain(`min-height: ${QUICK_CHAT_BAR.height}px;`);
    expect(composer).toContain("border-radius: var(--r-pill);");
    expect(styles).toMatch(/:root\[data-surface="quick-chat"\]\[data-squircle\] \.quick-chat \.composer:focus-within \{[^}]*border-radius: var\(--r-pill\);/);
    // The card's painted corner is the capsule's end: half the bar's height.
    expect(readTokens()).toContain(`--r-lg: ${QUICK_CHAT_BAR.height / 2}px;`);
    expect(readTokens()).toContain("--r-squircle-card: var(--r-lg);");
    expect(rule(".quick-chat-tools")).toContain(`height: ${QUICK_CHAT_BAR.height}px;`);
    expect(styles).not.toContain(".quick-chat-side");
  });

  it("shows no card until it is expanded", () => {
    expect(rule(':root[data-surface="quick-chat"] .quick-chat:not([data-expanded]) .quick-chat-card')).toContain("display: none;");
  });
});
