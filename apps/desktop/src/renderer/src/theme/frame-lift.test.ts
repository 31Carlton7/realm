import { describe, expect, it } from "vitest";
import { readTokens } from "../test-utils/read-styles";

/** The window's frame (the rim round the sidebar, the panes and the side panel) has a lift of its own
 *  (the owner, 12-24). As the prompter's, it drew the prompter's lit top inside the rim, a second
 *  light line under the rim's own that made the top edge twice the width of the side, and its contact
 *  edge and fall read too dark beside the sidebar. The prompter keeps its lift.
 *  THE MUTANTS: `--shadow-frame` pointed back at `--shadow-raised`; an inset lit top back on it; the
 *  dark face's edge or fall back at the prompter's strength. */
const tokens = readTokens();

/** Every declaration of `name`, keyed by the selector of the block it sits in. */
function declared(name: string): Record<string, string> {
  const out: Record<string, string> = {};
  for (const match of tokens.matchAll(new RegExp(`${name}:\\s*([^;]+);`, "g"))) {
    const before = tokens.slice(0, match.index);
    const selector = before.slice(before.lastIndexOf("}") + 1, before.lastIndexOf("{")).replace(/\/\*[\s\S]*?\*\//g, "").trim();
    out[selector] = match[1]!.replace(/\s+/g, " ").trim();
  }
  return out;
}

const alphas = (value: string) => [...value.matchAll(/rgb\(0 0 0 \/ ([\d.]+)\)/g)].map((m) => Number(m[1]));

describe("the frame's lift", () => {
  const frame = declared("--shadow-frame");
  const raised = declared("--shadow-raised");

  it("is its own value in both faces, not the prompter's", () => {
    expect(Object.keys(frame)).toEqual([":root", ':root[data-mode="light"]']);
    for (const value of Object.values(frame)) expect(value).not.toContain("--shadow-raised");
  });

  it("draws no lit top inside the rim, so the top edge is the rim's one line, as the sides are", () => {
    for (const value of Object.values(frame)) expect(value).not.toMatch(/\binset\b/);
  });

  it("is lighter than the prompter's lift in the dark face, edge and fall both", () => {
    const [edge, fall] = alphas(frame[":root"]!);
    const [prompterEdge, prompterFall] = alphas(raised[":root"]!);
    expect(edge).toBeLessThan(prompterEdge!);
    expect(fall).toBeLessThan(prompterFall!);
  });

  it("leaves the prompter's lift as it was", () => {
    expect(raised[":root"]).toBe("inset 0 1px 0 rgb(255 255 255 / 0.06), 0 0 0 0.5px rgb(0 0 0 / 0.45), 0 6px 18px -8px rgb(0 0 0 / 0.5)");
  });
});
