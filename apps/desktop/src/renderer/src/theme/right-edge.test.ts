import { describe, expect, it } from "vitest";
import { readStyles, readTokens } from "../test-utils/read-styles";

/** The window's right edge with the side panel floating (12-26): the panel's line runs down the right
 *  side one point wide, a gap in from the window's edge, and the window's last point is grounded.
 *  These read each rule's declarations and resolve them, so a later longhand that takes the line away
 *  (`border-right: 0`) or a ground that stops short fails here rather than only in a live capture.
 *  THE MUTANTS: the frame's ground for its right padding removed; the panel's right border or margin
 *  overridden after its shorthand. */
const css = readStyles().replace(/\/\*[\s\S]*?\*\//g, "");
const tokens = readTokens();

/** Split on `sep` where it is not inside brackets. */
function topLevel(text: string, sep: RegExp): string[] {
  const parts: string[] = [];
  let depth = 0, start = 0;
  for (let i = 0; i < text.length; i++) {
    const c = text[i]!;
    if (c === "(") depth++;
    else if (c === ")") depth--;
    else if (depth === 0 && sep.test(c)) { parts.push(text.slice(start, i)); start = i + 1; }
  }
  parts.push(text.slice(start));
  return parts.map((p) => p.trim()).filter(Boolean);
}

/** The declarations every flat rule listing `selector` gives it, in source order, the last one winning. */
function declarations(selector: string): Map<string, string> {
  const out = new Map<string, string>();
  for (const m of css.matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
    if (!topLevel(m[1]!, /,/).map((s) => s.replace(/\s+/g, " ")).includes(selector)) continue;
    for (const decl of topLevel(m[2]!, /;/)) {
      const at = decl.indexOf(":");
      const prop = decl.slice(0, at).trim();
      out.delete(prop);
      out.set(prop, decl.slice(at + 1).replace(/\s+/g, " ").trim());
    }
  }
  expect(out.size, `no rule for \`${selector}\``).toBeGreaterThan(0);
  return out;
}

const px = (name: string): number => {
  const m = new RegExp(`${name}:\\s*([\\d.]+)px;`).exec(tokens) ?? new RegExp(`${name}:\\s*([\\d.]+)px;`).exec(css);
  expect(m, name).not.toBeNull();
  return Number(m![1]);
};
const LENGTHS: Record<string, number> = { "--frame-border": px("--frame-border"), "--pane-gap": px("--pane-gap"), "--frame-top": px("--frame-top") };

/** A length built from the tokens above, in points. */
function length(value: string): number {
  const expr = value.replace(/var\((--[\w-]+)\)/g, (_, name: string) => {
    expect(LENGTHS[name], `unknown length ${name}`).toBeDefined();
    return String(LENGTHS[name]);
  }).replace(/calc\(/g, "(").replace(/(\d)px/g, "$1");
  expect(expr, value).toMatch(/^[\d\s.()+\-*/]+$/);
  return Function(`return ${expr}`)() as number;
}

/** The end side of a margin or padding shorthand, or its own longhand if one comes after it. */
function endSide(decls: Map<string, string>, box: "margin" | "padding"): number {
  const order = [...decls.keys()];
  const last = (...props: string[]) => props.filter((p) => decls.has(p)).sort((a, b) => order.indexOf(a) - order.indexOf(b)).pop();
  const which = last(box, `${box}-right`, `${box}-inline`, `${box}-inline-end`);
  expect(which, `${box} on the right`).toBeDefined();
  const parts = topLevel(decls.get(which!)!, /\s/);
  if (which === box) return length(parts[parts.length === 1 ? 0 : 1]!);
  if (which === `${box}-inline`) return length(parts[parts.length - 1]!);
  return length(parts[0]!);
}

const frame = ".workspace-frame";
const panel = '.panehost[data-panel="beside"] > .view-panel > .panel > .panel-body';

describe("the window's right edge beside the floating panel", () => {
  it("draws the panel's line down the right side, one point wide, a gap in from the window's edge", () => {
    const body = declarations(panel);
    const borders = [...body.keys()].filter((p) => p.startsWith("border") && !p.includes("radius"));
    // One shorthand, nothing after it taking a side or a part away.
    expect(borders).toEqual(["border"]);
    const [width, style, colour] = topLevel(body.get("border")!, /\s/);
    expect(length(width!)).toBe(1);
    expect(style).toBe("solid");
    expect(colour).toBe("var(--line-strong)");
    // The line stands the same gap off the window's edge as the sheet beside the closed panel does.
    const fromEdge = endSide(declarations(frame), "padding") + endSide(body, "margin");
    expect(fromEdge).toBe(LENGTHS["--pane-gap"]);
  });

  it("grounds the window's last point, the frame's own padding, below the title row", () => {
    const pad = endSide(declarations(frame), "padding");
    expect(pad).toBeGreaterThan(0);
    const ground = declarations(frame).get("background");
    expect(ground, "the frame grounds its padding").toBeDefined();
    const m = /^linear-gradient\((var\(--[\w-]+\)) 0 0\) (\S+) (\S+) \/ (\S+) (\S+) no-repeat$/.exec(ground!);
    expect(m, ground).not.toBeNull();
    const [, colour, x, y, w, h] = m!;
    // The gap's colour, at the frame's right edge, from the rim's top to the foot, the padding's width.
    expect(colour).toBe("var(--chrome-ground)");
    expect(x).toBe("100%");
    expect(length(y!)).toBe(LENGTHS["--frame-top"]);
    expect(length(w!)).toBe(pad);
    expect(h).toBe("100%");
  });
});
