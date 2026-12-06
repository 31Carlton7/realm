import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { rendererDir } from "../test-utils/read-styles";

/* The owner, 12-05: "NO GLASS INPUTS OR BUTTONS, I thought we've been through this." The documents
   pane and the media viewer wear none: no backdrop blur, no see-through fill on a surface, no lit rim
   or inner highlight, no raised edge on a control. And the viewer's head row is opaque, since nothing
   in the app is see-through for now. */

const sheet = (name: string) => readFileSync(join(rendererDir(), "styles", name), "utf8").replace(/\/\*[\s\S]*?\*\//g, "");
const rulesOf = (css: string) => [...css.matchAll(/([^{}]+)\{([^{}]*)\}/g)].map((m) => ({
  selectors: m[1]!.split(",").map((s) => s.replace(/\s+/g, " ").trim()).filter(Boolean),
  body: m[2]!.replace(/\s+/g, " ").trim(),
}));
const FILES = ["documents.css", "media.css"] as const;
const RULES = FILES.flatMap((f) => rulesOf(sheet(f)).map((r) => ({ ...r, file: f })));
const bodiesFor = (sel: string) => RULES.filter((r) => r.selectors.includes(sel)).map((r) => r.body);
const declared = (body: string, prop: string) =>
  [...body.matchAll(new RegExp(`(?:^|;)\\s*${prop}:\\s*([^;]+)`, "g"))].map((m) => m[1]!.trim());

describe("no glass in the documents pane or the media viewer (12-05)", () => {
  it("blurs nothing behind any of their surfaces", () => {
    // THE MUTANT: `backdrop-filter: blur(24px) saturate(1.6)` back on the zoom bar or the PDF bar.
    for (const f of FILES) expect(sheet(f), f).not.toMatch(/backdrop-filter/);
  });

  it("lights no rim inside a surface or a control", () => {
    // THE MUTANT: the zoom bar's `inset 0 0 0 0.5px` rim, or the PDF bar's, written back.
    for (const r of RULES) {
      for (const v of declared(r.body, "box-shadow")) expect(v, `${r.file} ${r.selectors.join(", ")}`).not.toMatch(/(^|[\s,])inset\s/);
      expect(r.body, r.selectors.join(", ")).not.toMatch(/--shadow-[\w-]*glass/);
    }
  });

  it("stands the floating bars on an opaque face with the floating lift", () => {
    // THE MUTANT: the bars' 62% canvas back — the picture or the page reads through the controls.
    for (const sel of [".media-viewer-tools", ".pdf-glassbar", ".answer-band"]) {
      const body = bodiesFor(sel).join(";");
      const fills = declared(body, "background");
      expect(fills, sel).toEqual(["var(--canvas)"]);
    }
    for (const sel of [".media-viewer-tools", ".pdf-glassbar"]) expect(declared(bodiesFor(sel).join(";"), "box-shadow"), sel).toEqual(["var(--shadow-float)"]);
    expect(RULES.filter((r) => r.selectors.some((s) => /(media-viewer-tools|pdf-glassbar)/.test(s)) && /color-mix\([^)]*transparent/.test(r.body))).toEqual([]);
  });

  it("gives a control in the pane a plain fill and no raised edge", () => {
    // THE MUTANTS: the filter chip's or the small secondary button's `--library-shadow-control`, or a
    // field's hairline ring at rest, back on.
    for (const sel of [".docs-lib .lib-active .chip", ".docs-lib .btn.sm.secondary", ".pdf-page-field, .pdf-find-field", ".sheet-editor .dsg-add-row button, .sheet-editor .dsg-add-row input"]) {
      const parts = sel.split(", ");
      const body = RULES.filter((r) => parts.every((p) => r.selectors.includes(p))).map((r) => r.body).join(";");
      expect(body, sel).not.toBe("");
      expect(declared(body, "box-shadow"), sel).toEqual([]);
    }
  });

  it("paints the window viewer's head row on the canvas the picture stands on", () => {
    // THE MUTANT: the head with no ground of its own — the window shows through the file's name. In
    // the Documents pane the head over a picture is the pane's strip, on the session's ground (12-06).
    expect(declared(bodiesFor(".media-viewer-head").join(";"), "background")).toEqual(["var(--canvas)"]);
    expect(bodiesFor(".documents-pane:has(.documents-surface > .media-viewer-picture) .documents-head")).toEqual([]);
  });
});
