import { readFileSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { readStyles } from "./test-utils/read-styles";

/* Chips, pills and the segmented control each have one base (keep.md: they move onto it without
   changing how they look). A member's class states only where it differs, and every element that
   wears a member also wears the base, or the base's shape silently goes missing from it. */

const css = readStyles().replace(/\/\*[\s\S]*?\*\//g, "");
const RULES = [...css.matchAll(/([^{}]+)\{([^{}]*)\}/g)].map((m) => ({
  selectors: m[1]!.split(",").map((s) => s.replace(/\s+/g, " ").trim()),
  body: m[2]!.replace(/\s+/g, " ").trim(),
}));
const bodyOf = (selector: string) => RULES.filter((r) => r.selectors.includes(selector)).map((r) => r.body).join(" ");

const rendererDir = (() => {
  let dir = process.cwd();
  for (let i = 0; i < 6; i++) {
    const candidate = join(dir, "apps/desktop/src/renderer/src");
    try { if (statSync(candidate).isDirectory()) return candidate; } catch { /* keep walking up */ }
    dir = join(dir, "..");
  }
  throw new Error("cannot locate the renderer source");
})();
const sources = (dir: string): string[] => readdirSync(dir).flatMap((name) => {
  const path = join(dir, name);
  if (statSync(path).isDirectory()) return sources(path);
  return /\.tsx?$/.test(name) && !/\.test\.tsx?$/.test(name) ? [path] : [];
});
const LINES = sources(rendererDir).flatMap((file) =>
  readFileSync(file, "utf8").split("\n").map((text, i) => ({ at: `${file.slice(rendererDir.length + 1)}:${i + 1}`, text })));
const classWord = (cls: string) => new RegExp(`(?<=["'\`\\s])${cls}(?=["'\`\\s$])`);
/** Every source line that sets a class list naming `member`. */
const wearing = (member: string) => LINES.filter(({ text }) => /className/.test(text) && classWord(member).test(text));

const BASES = [
  { base: "chip-base", members: ["ghost-chip", "composer-chip", "msg-chip", "settings-chip"] },
  { base: "pill", members: ["new-msgs-pill", "cr-pill"] },
  { base: "seg", members: ["mp-seg"] },
  { base: "seg-opt", members: ["mp-seg-opt"] },
];

describe("controls on a shared base", () => {
  it.each(BASES.flatMap(({ base, members }) => members.map((member) => ({ base, member }))))(
    "every $member also wears .$base", ({ base, member }) => {
      const sites = wearing(member);
      expect(sites.length, member).toBeGreaterThan(0);
      expect(sites.filter(({ text }) => !classWord(base).test(text)).map(({ at }) => at)).toEqual([]);
    });

  it("draws a chip's shape once, on the base", () => {
    expect(bodyOf(".chip-base")).toBe("display: inline-flex; align-items: center; border-radius: var(--r-sm); corner-shape: var(--corner-sm);");
    for (const member of [".ghost-chip", ".composer-chip"])
      expect(bodyOf(member), member).not.toMatch(/(^|[ ;])(display|align-items|border-radius|corner-shape):/);
  });

  it("draws a pill's shape and size once, on the base", () => {
    expect(bodyOf(".pill")).toBe("align-items: center; border-radius: var(--r-pill); corner-shape: round; font-size: var(--t-meta);");
    expect(bodyOf(".cr-pill")).not.toMatch(/(^|[ ;])(align-items|border-radius|corner-shape|font-size):/);
  });

  it("keeps one skin per family: the dropped status and filter skins stay gone", () => {
    for (const gone of [".status-pill", ".filter-chip", ".filter-chips"])
      expect(RULES.filter((r) => r.selectors.some((s) => s.split(/[\s>+~:[]/)[0] === gone)).map((r) => r.selectors.join(", ")), gone).toEqual([]);
    expect(RULES.filter((r) => r.selectors.includes(".seg")), ".seg").toHaveLength(1);
    expect(RULES.filter((r) => r.selectors.includes(".pill")), ".pill").toHaveLength(1);
  });

  it("lays the model picker's levels on the segmented track rather than a copy of it", () => {
    expect(RULES.filter((r) => r.selectors.some((s) => /^\.mp-seg(-opt)?$/.test(s)))).toEqual([]);
    const track = bodyOf(".seg.mp-seg");
    expect(track).toContain("display: grid;");
    expect(track).not.toMatch(/(^|[ ;])(background|padding|min-height|border-radius|corner-shape|gap):/);
    expect(bodyOf(".seg-opt.mp-seg-opt")).not.toMatch(/(^|[ ;])(border-radius|corner-shape|color|white-space):/);
  });

  it("stacks the three sheets' bodies on the shared form", () => {
    for (const body of [".sched-modal", ".move-sheet", ".tm-sheet"])
      expect(bodyOf(body), body).not.toMatch(/(^|[ ;])(display|flex-direction):/);
    for (const [file, cls] of [["panes/schedules/ScheduleModal.tsx", "sched-modal"], ["panes/session/MoveSheet.tsx", "move-sheet"], ["panes/teammate/TeammateSheet.tsx", "tm-sheet"]] as const) {
      const source = readFileSync(join(rendererDir, file), "utf8");
      expect(source, file).toContain(`className="form ${cls}"`);
      expect(source, file).toMatch(/<Sheet\b/);
    }
  });
});
