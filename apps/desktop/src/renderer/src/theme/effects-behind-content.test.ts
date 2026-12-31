import { readFileSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { CONTRAST_RANGE, allThemes, themeVars } from "@realm/ui/src/themes";
import { readStyles, readTokens } from "../test-utils/read-styles";

/** A wallpaper, its dither and the model chip's glow and sparks are effects: they stand behind the
 *  content, never on it (design.md, "The dither sits behind everything"). Two things keep them there.
 *  Every effect layer is under `--z-content` and takes no pointer, and every card, tile and field
 *  over a wall stands on a solid ground, because the fills are alphas of the ink and a wall's dither
 *  shows through an alpha. Both lists are registers: a layer drawn behind content, or a component
 *  that mounts a wall, has to be named here before this file passes. */

const strip = (css: string) => css.replace(/\/\*[\s\S]*?\*\//g, "");
const splitTop = (list: string, at: RegExp): string[] => {
  const out: string[] = [];
  let depth = 0, cur = "";
  for (const ch of list) {
    if (ch === "(") depth++;
    if (ch === ")") depth--;
    if (depth === 0 && at.test(ch)) { out.push(cur); cur = ""; } else cur += ch;
  }
  out.push(cur);
  return out.map((s) => s.replace(/\s+/g, " ").trim()).filter(Boolean);
};
type Rule = { selectors: string[]; decls: Map<string, string> };
const parse = (css: string): Rule[] => [...strip(css).matchAll(/([^{}]+)\{([^{}]*)\}/g)].map((m) => ({
  selectors: splitTop(m[1]!, /,/),
  decls: new Map(m[2]!.split(";").map((d) => d.trim()).filter(Boolean).map((d) => {
    const i = d.indexOf(":");
    return [d.slice(0, i).trim(), d.slice(i + 1).replace(/\s+/g, " ").trim()] as [string, string];
  })),
}));

const RULES = parse(readStyles());
const TOKEN_RULES = parse(readTokens());

const declared = (rules: Rule[], selector: string): Map<string, string> => {
  const out = new Map<string, string>();
  for (const r of rules) if (r.selectors.includes(selector)) for (const [k, v] of r.decls) out.set(k, v);
  return out;
};
const ROOT = { dark: declared(TOKEN_RULES, ":root") };
const TOKENS = { dark: ROOT.dark, light: new Map([...ROOT.dark, ...declared(TOKEN_RULES, ':root[data-mode="light"]')]) };

/* ── Effect layers ─────────────────────────────────────────────────────── */

/** Effects: drawn behind the content of the box that isolates them. */
const EFFECT_LAYERS = [
  ".hero-backdrop",
  ".onboarding-shell .onboarding-art",
  ".onboarding-shell .ob-backdrop",
  ".wn-stage::before",
];
/** Not effects: a surface's own face or lift, painted on a layer under its content. */
const SURFACE_LAYERS = [
  ".ap-a .ap-card.b1",
  ".ap-a .ap-card.b2",
  ":root[data-squircle] .composer::before",
  ":root[data-squircle] .install-card::before",
  ":root[data-squircle] .commit-card::before",
  ":root[data-squircle] .composer::after",
  ":root[data-squircle] .install-card::after",
  ":root[data-squircle] .commit-card::after",
  ':root[data-surface="quick-chat"][data-squircle] .quick-chat-card::before',
  '.terminal-host[data-caret="block-soft"]:not([data-caret-program]) .xterm .xterm-rows.xterm-focus .xterm-cursor.xterm-cursor-bar::before',
  ":is(.pane-tab-close, .documents-tab-close, .tabs-list-close)::before",
  ".item:not([data-active])::before",
  '.sb-subagent-row:not([aria-current="true"])::before',
  ".page-row:not([data-selected])::before",
  ".active-agent .active-agent-badge::before",
  ".prompter-stack-pill::before",
];

const zToken = (name: string): number => Number(TOKENS.dark.get(name));
const zOf = (value: string): number => {
  const token = /^var\((--z-[\w-]+)\)$/.exec(value)?.[1];
  return token ? zToken(token) : Number(value);
};

describe("effects stand behind the content", () => {
  it("names the content level and the effect levels under it", () => {
    expect(zToken("--z-content")).toBe(0);
    expect(zToken("--z-effect")).toBeLessThan(zToken("--z-content"));
  });

  it("registers every layer drawn behind content as an effect or a surface's own face", () => {
    const behind = RULES.filter((r) => r.decls.has("z-index") && zOf(r.decls.get("z-index")!) < zToken("--z-content"))
      .flatMap((r) => r.selectors);
    const known = new Set([...EFFECT_LAYERS, ...SURFACE_LAYERS]);
    expect(behind.filter((s) => !known.has(s)), "a new layer under content: register it above").toEqual([]);
  });

  it.each(EFFECT_LAYERS)("%s sits under the content on an effect level and takes no pointer", (selector) => {
    const decls = declared(RULES, selector);
    const z = decls.get("z-index");
    expect(z, `${selector} states its level`).toMatch(/^var\(--z-effect(?:-[\w-]+)?\)$/);
    expect(zOf(z!)).toBeLessThan(zToken("--z-content"));
    expect(decls.get("pointer-events"), selector).toBe("none");
  });
});

/* ── Surfaces over a wall ──────────────────────────────────────────────── */

/** Each wall, by the component that mounts it: the box its content stands in, the boxes inside it
 *  that rename the fills (the Library's tokens), and the card, tile and field classes drawn there.
 *  A surface named with a rule takes its fill over the wall from that rule alone, `background-color`
 *  unless it says which property. */
type Surface = string | { cls: string; rule: string; property?: string };
const LIBRARY = ":is(.library-sidebar, .library-items, .library-search-menu)";
/** Your own message over a picture, after the corner it is drawn with. */
const BUBBLE = ":not([data-theme-bubble]) .session-pane:has(> .hero-backdrop) .msg-user:not(.quick-chat *)";
/** The scope every solid ground over a wall is written under. */
const SOLID = ":root:root";
const WALLS: { mountedBy: string; host: string; scopes: string[]; surfaces: Surface[] }[] = [
  {
    mountedBy: "panes/PageWall.tsx",
    host: `${SOLID} .page-wall-host:has(> .hero-backdrop)`,
    scopes: [LIBRARY, `${SOLID} .page-wall-host:has(> .hero-backdrop) ${LIBRARY}`],
    surfaces: [".settings-row", ".sp-card", ".sf-card", ".library-tile", ".library-offer", ".search-field",
      ".sched-card", ".cx-card", ".dcard", ".tilec", ".cx-field", ".gi", ".th", ".search-glass"],
  },
  {
    mountedBy: "panes/session/HeroBackdrop.tsx",
    host: `${SOLID} .session-pane:has(> canvas.hero-backdrop[data-phase="chat"]) .transcript`,
    scopes: ["canvas.hero-backdrop[data-wall][data-drawn] ~ .transcript-wrap"],
    surfaces: [".question-card", ".permission-card", ".plan-card", ".edit-summary", ".md-code", ".fcs", ".tool-failed",
      { cls: ".msg-user, painted", rule: `:root[data-squircle]${BUBBLE}`, property: "--sq-fill" },
      { cls: ".msg-user", rule: `:root:not([data-squircle])${BUBBLE}`, property: "background" },
      { cls: "inline code", rule: ".session-pane .transcript-col .msg-assistant p code:not(.md-file, .md-path)", property: "background" },
      { cls: "an opened thought", rule: ".thought[data-open] > .thought-head" }],
  },
];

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
  return /\.tsx$/.test(name) && !/\.test\.tsx$/.test(name) ? [path.slice(rendererDir.length + 1)] : [];
});

/** A value with every `var()` replaced: the host's own declarations first, then the root's, each
 *  root value resolved at the root, which is where an inherited custom property is computed. */
function resolve(value: string, scope: Map<string, string>, root: Map<string, string>, depth = 0): string {
  if (depth > 20) throw new Error(`var() loop in ${value}`);
  return value.replace(/var\((--[\w-]+)(?:,\s*([^()]*))?\)/g, (_, name: string, fallback?: string) => {
    const own = scope.get(name);
    if (own !== undefined) return resolve(own, root, root, depth + 1);
    const inherited = root.get(name) ?? fallback;
    if (inherited === undefined) throw new Error(`${name} is not a token`);
    return resolve(inherited, root, root, depth + 1);
  });
}
/** States the owner asked to stay see-through over a wall: a Library item under the pointer lifts on a
 *  tint rather than going solid (12-04: "the background should not be solid… a little transparent"). */
const SEE_THROUGH_ASKED = new Set([".library-items :is(.li, .gi):is(.hover, :hover)"]);
const SEE_THROUGH = [/\btransparent\b/, /\/\s*[\d.]+%?\s*\)/, /#[0-9a-f]{8}\b/i, /#[0-9a-f]{4}\b/i, /\b(?:rgba|hsla)\(/];
/** A background is as solid as its bottom layer: a tint laid over an opaque colour is still opaque. */
const seeThrough = (background: string) => SEE_THROUGH.some((re) => re.test(splitTop(background, /,/).at(-1)!));

/** Every fill a class is given, at rest and in its states: the rules whose last compound names it.
 *  A pseudo-element on it (a divider, a lift) is drawn on the surface, not under it. */
function fillsOf(cls: string): { selector: string; property: string; value: string }[] {
  const names = new RegExp(`${cls.replace(/[.]/g, "\\.")}(?![\\w-])`);
  const last = (s: string) => splitTop(s, /[ >+~]/).at(-1)!;
  return RULES.flatMap((r) => r.selectors.filter((s) => names.test(last(s)) && !last(s).includes("::")).flatMap((selector) =>
    ["background", "background-color", "--sq-fill"].filter((p) => r.decls.has(p)).map((property) => ({ selector, property, value: r.decls.get(property)! }))))
    .filter(({ value }) => !/^(?:paint\(rl-squircle\)|none|inherit|transparent)$/.test(value));
}

describe("a card over a wall stands on a solid ground", () => {
  it("registers every component that mounts a wall", () => {
    const mounting = sources(rendererDir).filter((file) => /<(?:WallBackdrop|HeroBackdrop|LoopBackdrop)\b/.test(readFileSync(join(rendererDir, file), "utf8")));
    expect(mounting.sort()).toEqual([...new Set(WALLS.map((w) => w.mountedBy))].sort());
  });

  for (const mode of ["dark", "light"] as const) {
    describe(mode, () => {
      for (const wall of WALLS) {
        const scope = new Map([wall.host, ...wall.scopes].flatMap((sel) => [...declared(RULES, sel)]));
        it.each(wall.surfaces.map((s) => [typeof s === "string" ? s : s.cls, s] as const))(`%s over ${wall.host}`, (cls, surface) => {
          const fills = typeof surface === "string" ? fillsOf(cls)
            : [surface.property ?? "background-color"].map((property) => ({ selector: surface.rule, property, value: declared(RULES, surface.rule).get(property)! }));
          expect(fills.length, `${cls} draws a fill`).toBeGreaterThan(0);
          for (const { selector, property, value } of fills) {
            if (SEE_THROUGH_ASKED.has(selector)) continue;
            const colour = resolve(value, scope, TOKENS[mode]);
            expect(seeThrough(colour), `${selector} { ${property}: ${value} } is ${colour}`).toBe(false);
          }
        });
      }
      it("gives the documents pane's page the canvas over a page's wall", () => {
        const ground = declared(RULES, `${SOLID} .page-wall-host:has(> .hero-backdrop) .documents-body`).get("background");
        expect(ground).toBe("var(--canvas)");
        expect(seeThrough(resolve(ground!, new Map(), TOKENS[mode]))).toBe(false);
      });
      it("lays the canvas under the open files' row on a box its dissolve does not mask", () => {
        // The row is a sideways dissolve (useDissolve(strip, "x")), and a mask fades the row's own
        // background along with its tabs, so the solid ground has to come from the box around it.
        const pane = readFileSync(join(rendererDir, "panes/documents/DocumentsPane.tsx"), "utf8");
        expect(pane).toMatch(/useDissolve\(strip, "x"\)/);
        expect(pane).toMatch(/<div className="documents-topbar">\s*\{strip\}/);
        const ground = declared(RULES, `${SOLID} .page-wall-host:has(> .hero-backdrop) .documents-topbar`).get("background");
        expect(ground).toBe("var(--canvas)");
        expect(seeThrough(resolve(ground!, new Map(), TOKENS[mode]))).toBe(false);
      });
    });
  }

  it("writes each default fill's share as the alpha of its fill", () => {
    for (const mode of ["dark", "light"] as const) {
      for (const n of [1, 2, 3]) {
        const alpha = Number(/\/ ([\d.]+)\)/.exec(TOKENS[mode].get(`--fill-${n}`)!)?.[1]);
        expect(parseFloat(TOKENS[mode].get(`--fill-${n}-mix`)!), `${mode} --fill-${n}`).toBeCloseTo(alpha * 100, 6);
      }
    }
  });

  it("has every theme that writes the fills write their shares too", () => {
    const palettes = allThemes().flatMap((t) => (["dark", "light"] as const).flatMap((mode) => [
      themeVars(t.name, mode), themeVars(t.name, mode, { contrast: CONTRAST_RANGE.min }), themeVars(t.name, mode, { contrast: CONTRAST_RANGE.max }),
      themeVars(t.name, mode, { override: { accent: "#f92672" } }),
    ]));
    for (const vars of palettes) {
      for (const n of [1, 2, 3]) {
        if (vars[`--fill-${n}`] === undefined) continue;
        const alpha = Number(/\/ ([\d.]+)\)/.exec(vars[`--fill-${n}`]!)?.[1]);
        expect(parseFloat(vars[`--fill-${n}-mix`]!)).toBeCloseTo(alpha * 100, 6);
      }
    }
  });

  it("lets the picture show through when the prompter over a picture is set to Clear", () => {
    // THE mutants: a solid ground over a wall written without the setting's scope, so Clear still
    // covers the picture with the canvas, or the scope turned round so the default shows the dither.
    const walls = [".page-wall-host:has(> .hero-backdrop)", '.session-pane:has(> canvas.hero-backdrop[data-phase="chat"]) .transcript'];
    const grounds = RULES.flatMap((r) => r.selectors.filter((sel) => walls.some((w) => sel.includes(w)) &&
      [...r.decls].some(([k, v]) => /-solid\)/.test(v) || (k === "background" && v === "var(--canvas)") || (k === "background-color" && /canvas/.test(v)))));
    expect(grounds.length, "the solid grounds over a wall").toBeGreaterThanOrEqual(5);
    for (const sel of grounds) expect(sel.startsWith(`${SOLID} `), sel).toBe(true);
  });
});
