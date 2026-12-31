import { existsSync, readFileSync, readdirSync, statSync } from "node:fs";
import { dirname, join } from "node:path";
import { describe, expect, it } from "vitest";
import { BAR_CHROME, actionsThatFit } from "./components/pane-bar-fit";
import { TOOLBAR_BUTTON, TOOLBAR_CHROME } from "./panes/simulator/toolbar-fit";
import { REALM_SEED, deriveVars } from "@realm/ui";
import { themeVars } from "@realm/ui/src/themes";
import { AGENT_FRAME, contrast, hexToOklch, parseOklch } from "@realm/contracts";
import { AGENT_CURSOR, AGENT_CURSOR_PALETTE, AGENT_CURSOR_PILL, AGENT_MOTION, cursorColour, cursorHue } from "../../main/agent-cursor";
import { PICTURE_RADIUS, SCREEN_INSET, SCREEN_PAD, SCREEN_RADIUS } from "./panes/machine/fit";
import { PRESSABLE } from "./press-tracking";
import { cascaded } from "./test-utils/cascade";
import { indexedStyleFiles, readStyles, readTokens, zIndexOf } from "./test-utils/read-styles";

/** §6's motion table and its "do NOT animate" list are enforceable only against the stylesheet
 *  itself — jsdom has no layout, no compositor and no CSSOM for a raw file, so nothing else in the
 *  suite can notice a stray `transition:` on a resize handle or a pop-in creeping back onto the
 *  command palette. These read the real `styles.css` and assert the values written by hand from the
 *  spec, so a one-line edit to a duration, an easing or a forbidden surface fails here. */
/* Vite rewrites `import.meta.url` to a non-file scheme under jsdom, so walk up from the cwd instead
   (vitest may be invoked from the repo root or from apps/desktop). */
function repoFile(rel: string): string {
  let dir = process.cwd();
  for (let i = 0; i < 6; i++) { const p = join(dir, rel); if (existsSync(p)) return p; dir = dirname(dir); }
  throw new Error(`cannot locate ${rel} from ${process.cwd()}`);
}
/* Comments are stripped first: they sit between rules and would otherwise be swallowed into the
   following selector, and prose about `transition: all` must not read as a use of it. */
const css = readStyles().replace(/\/\*[\s\S]*?\*\//g, "");
/** tokens.css, whole. Two describes below read their own copy for a mode BLOCK; this one is for the
 *  handful of scalars a stylesheet rule is written against. */
const tokensCss = readTokens();

const stylesheetOrder = {
  "styles": [
    "base", "sidebar", "menus", "session-dock", "skills", "model-picker", "simulator", "simulator-duo",
    "main", "quick-chat", "machine", "app-view", "browser", "caret", "tooltip-toasts", "running-tray", "approvals",
    "sheets", "session", "thought", "prompter", "composer-rich", "home", "connections", "controls", "onboarding",
    "space-fields", "scrollbars", "motion", "diff", "settings", "space-page", "space-profile-pages", "space-settings-work", "schedules",
    "code-review", "library", "file-cards", "documents", "latex", "notebook", "media", "themes-fonts", "you", "session-files",
    "teammates", "settings-pages", "settings-passwords", "settings-misc", "settings-usage", "settings-ram", "whats-new", "find", "terminal-view", "terminal-prompter", "computers", "voice", "canvas", "canvas-edit", "canvas-flow", "canvas-library", "canvas-comments", "canvas-figma",
  ],
  "theme/tokens": [
    "colour", "other-01", "motion-01", "motion", "other-02", "colour-01", "other-03",
    "other-04", "colour-03", "radius", "elevation", "z", "type", "spacing",
  ],
} as const;

it.each(["styles", "theme/tokens"] as const)("%s indexes every stylesheet once in cascade order", (folder) => {
  const { imports, files } = indexedStyleFiles(folder);
  expect(imports).toEqual(stylesheetOrder[folder].map((name) => `${name}.css`));
  expect([...imports].sort()).toEqual(files);
});

/* A stray `}` only fails `pnpm build` (Tailwind's "Missing opening {"); the rest of this file reads
   past it. */
it.each(["styles", "theme/tokens"] as const)("%s closes every brace it opens, file by file", (folder) => {
  const directory = join(dirname(repoFile("apps/desktop/src/renderer/src/styles/index.css")), "..", folder);
  for (const file of indexedStyleFiles(folder).imports) {
    const text = readFileSync(join(directory, file), "utf8").replace(/\/\*[\s\S]*?\*\//g, "").replace(/"(?:[^"\\]|\\.)*"|'(?:[^'\\]|\\.)*'/g, "");
    let depth = 0;
    for (const ch of text) {
      if (ch === "{") depth++;
      if (ch === "}" && --depth < 0) break;
    }
    expect({ file, depth }).toEqual({ file, depth: 0 });
  }
});

/** Flat (non-nested) rules: `selector { body }`. Bodies containing braces — @media, @keyframes —
 *  never match as a whole, so their inner rules are picked up with their own bare selectors instead. */
/** A selector list split at its OWN commas — not the ones inside `:is(a, b)` or `:not(a, b)`, which
 *  are part of one selector. */
const splitSelectors = (list: string): string[] => {
  const out: string[] = [];
  let depth = 0, cur = "";
  for (const ch of list) {
    if (ch === "(") depth++;
    if (ch === ")") depth--;
    if (ch === "," && depth === 0) { out.push(cur); cur = ""; } else cur += ch;
  }
  out.push(cur);
  return out;
};
const RULES = [...css.matchAll(/([^{}]+)\{([^{}]*)\}/g)].map((m) => ({
  selectors: splitSelectors(m[1]!).map((s) => s.replace(/\s+/g, " ").trim()).filter(Boolean),
  body: m[2]!.replace(/\s+/g, " ").trim(),
}));

/** Every declaration block of every rule that lists `selector` as one of its comma-separated parts. */
const bodiesFor = (selector: string): string[] => {
  const hits = RULES.filter((r) => r.selectors.includes(selector)).map((r) => r.body);
  expect(hits.length, `no rule in styles.css targets \`${selector}\``).toBeGreaterThan(0);
  return hits;
};


describe("renderer elevation and focus", () => {
  it("takes box shadows from tokens", () => {
    const tokenList = /^(?:none|var\(--[\w-]+\)(?:,\s*var\(--[\w-]+\))*)(?:\s*!important)?$/;
    const raw = RULES.flatMap(({ body, selectors }) =>
      [...body.matchAll(/(?:^|;)\s*box-shadow:\s*([^;]+)/g)]
        .filter(([, shadow]) => !tokenList.test(shadow!.trim()))
        // The tour's sparks are four dots drawn from one box-shadow, each with its own offset and colour (What's new).
        .filter(() => !selectors.includes(".wn[data-playing] .wn-effort-knob::after"))
        .map(([, shadow]) => `${selectors.join(", ")} { box-shadow: ${shadow} }`),
    );
    expect(raw).toEqual([]);
  });

  it("shares the accent stroke between fields, outlines and painted focus rings", () => {
    expect(tokensCss).toContain("--focus-width: 2px;");
    expect(tokensCss).toContain("--ring-focus: 0 0 0 var(--focus-width) var(--accent);");
    expect(tokensCss).toContain("--outline-focus: var(--focus-width) solid var(--accent);");
    const raw = RULES.filter(({ body, selectors }) =>
      selectors.some((selector) => /:focus\b/.test(selector)) &&
      /(?:^|;)\s*(?:outline:\s*(?!none\b|var\(--(?:library-)?outline-focus\))\S|--sq-ring-w:\s*[\d.]+px\b)/.test(body),
    ).flatMap(({ selectors }) => selectors);
    expect(raw).toEqual([]);
  });

  it("uses z-index tokens and gives pickers priority over toasts and pages", () => {
    const layered = RULES.filter(({ body }) => /(?:^|;)\s*z-index:/.test(body));
    // The effort effects stack their own layers inside the track, which is a stacking context, so those
    // z-indexes order a few siblings and are not a place among the app's layers.
    const withinEffects = ({ selectors }: { selectors: string[] }) => selectors.every((sel) => /\.model-picker \.track|\.model-picker \.list-row\.fastrow/.test(sel));
    expect(layered.filter((rule) => !withinEffects(rule) && Number.isNaN(zIndexOf(rule.body, tokensCss)))).toEqual([]);
    const layer = (selector: string) => zIndexOf(bodiesFor(selector).join(" "), tokensCss);
    for (const picker of [".popover", ".icon-picker", ".app-picker", ".documents-picker"]) {
      expect(layer(picker), picker).toBeGreaterThan(layer(".toasts"));
      expect(layer(picker), picker).toBeGreaterThan(layer(".page-overlay"));
    }
  });
});

/** Selector parts with any leading comment stripped — a rule's `selectors` chunk starts at the end of
 *  the previous rule, so a comment above it rides along on the first part. */
const partsOf = (r: { selectors: string[] }): string[] =>
  r.selectors.map((s) => s.replace(/\/\*[\s\S]*?\*\//g, "").trim()).filter(Boolean);

/* Ligatures render only where tracking is zero (Chromium suppresses them on any spaced run, and
   `font-variant-ligatures` cannot override it — measured in the real window). So the reset is not
   decoration: a mono surface missing from it silently loses `=>` and `!==`. THE mutant this kills is
   the quiet one — someone adds a rule reading --font-mono and never touches this list. */
it("gives up the app's tracking on every surface that uses the mono face, so its ligatures render", () => {
  const monoSelectors = new Set(RULES.filter((r) => r.body.includes("var(--font-mono)")).flatMap(partsOf));
  const reset = RULES.filter((r) => /^letter-spacing:\s*normal;?$/.test(r.body)).flatMap(partsOf);
  expect(monoSelectors.size).toBeGreaterThan(20);
  expect([...monoSelectors].filter((s) => !reset.includes(s))).toEqual([]);
});

/* The socket-down banner is the one surface in the app that a state change alone puts at the top of
   the window. It used to cut in fully formed. (The error bar that stood beside it is a toast now.) */
it("brings the system notices in on the transcript's own entrance rung, from the edge each hangs off", () => {
  for (const sel of [".conn-banner"]) {
    const body = bodiesFor(sel).join(" ");
    expect(body, `${sel} enters with no animation`).toMatch(/animation:\s*rl-[a-z-]+ var\(--dur-enter\) var\(--ease-out-strong\)/);
  }
  // THE mutant: write the banner's entrance without its own centring transform. Every frame but the
  // last then lacks `translateX(-50%)`, so a notice about a dropped socket slides in from the middle
  // of the window and snaps into place — motion that says something false about where it came from.
  const notice = css.slice(css.indexOf("@keyframes rl-notice-in"));
  const frames = notice.slice(0, notice.indexOf("}", notice.indexOf("to {")));
  for (const t of frames.match(/transform:[^;]+/g) ?? []) expect(t).toContain("translateX(-50%)");
  expect((frames.match(/transform:/g) ?? []).length).toBe(2); // both ends carry one
});

/* Over a picture the prompter's blur is all there is of the card and the strip under it, and only a
   blurring box's own corner cuts its blur (a mask or a `shape()` clip does not, on Chromium 156). A
   circle of half the radius sat beside the painted superellipse, and a cut at the tuck stood the
   strip's top corners out under the card's curve (the owner, 11-18). */
const PICTURE = ":root[data-squircle] .session-pane:has(> .hero-backdrop) ";
describe("the prompter's blurs over a picture", () => {
  const px = (v: string) => Number(/^([\d.]+)px$/.exec(v.trim())?.[1] ?? NaN);
  const R = px(/--r-xl:\s*([^;]+);/.exec(tokensCss)![1]!);
  const INSET = px(/--sq-seat-inset:\s*([^;]+);/.exec(bodiesFor(":root[data-squircle] .composer-todos:has(+ .composer)").join(" "))![1]!);
  const DROP = px(/--seat-drop:\s*([^;]+);/.exec(bodiesFor(".composer-dock").join(" "))![1]!);

  it("rounds the card’s blur on the painter’s curve", () => {
    const body = bodiesFor(`${PICTURE}.composer::before`).join(" ");
    expect(body).toMatch(/border-radius: var\(--r-squircle\);/);
    expect(body).toContain("corner-shape: var(--corner-xl)");
  });

  it("hands each seated strip the card's corner from where the card's curve crosses the strip's sides", () => {
    const exponent = 2 ** Number(/--corner-xl: superellipse\(([\d.]+)\)/.exec(tokensCss)![1]);
    const crossing = R - R * (1 - ((R - INSET) / R) ** exponent) ** (1 / exponent);
    expect(Math.abs(DROP - crossing)).toBeLessThan(0.05);
    // The card stops short of whichever edge a strip tucks under, where a band sits above it.
    expect(bodiesFor(".composer").join(" ")).toContain("--seat-top: 0px; --seat-bottom: 0px;");
    expect(bodiesFor(":is(.composer-goal, .composer-todos, .composer-overstrip) + .composer").join(" ")).toContain("--seat-top: var(--seat-drop);");
    expect(bodiesFor(`${PICTURE}.composer::before`).join(" ")).toContain("clip-path: inset(var(--seat-top) 0 var(--seat-bottom) 0);");
    expect(bodiesFor(`${PICTURE}:is(.composer-goal, .composer-todos, .composer-overstrip):has(+ .composer)`).join(" "))
      .toContain("clip-path: inset(-24px -24px calc(var(--tuck) - var(--seat-drop)) -24px);");
  });
});

/* The prompter lost its squircle edge to circles laid over it: its blur over a picture (#484) went
   onto a circle of half the radius, and the band above the card kept that circle after the strip
   below was fixed (the owner, 11-18: "bring back the squircle borders on the prompter"). The card,
   the band above it and the strip below are one object, so they wear one corner: the painter's, at
   the prompter's rung. */
/* design.md: a shape seated in another's corner keeps one gap round the whole corner, so a control
   at the corner stands as far in from the side as from the foot. concentric-live.mjs measures both. */
describe("controls seated in the prompter's corners", () => {
  const px = (v: string) => Number(/^(-?[\d.]+)px$/.exec(v.trim())?.[1] ?? NaN);
  it("seats the attach button as far in from the card's side as from its foot", () => {
    // THE mutant: the button back on the bar's 8px side inset, 2px shy of its 10px from the foot.
    const bar = /padding:\s*([^;]+);/.exec(bodiesFor('.composer-dock[data-layout="lifted"] .composer-bar').join(" "))![1]!.split(/\s+/).map(px);
    const attach = bodiesFor('.composer-dock[data-layout="lifted"] .composer-opts .composer-attach').join(" ");
    const size = px(/height:\s*([^;]+);/.exec(attach)![1]!);
    const row = px(/--h-md:\s*([^;]+);/.exec(tokensCss)![1]!);
    const margin = px(/margin-inline-start:\s*([^;]+);/.exec(attach)?.[1] ?? "0px");
    const [, side, foot] = bar as [number, number, number];
    expect(side + margin).toBe(foot + (row - size) / 2);
  });

  it("seats the first-run prompter's attach button as far in from its side as from its foot", () => {
    // THE mutant: the first-run button back on its bar's 8px side inset, 8/10 again.
    const token = (v: string) => {
      const name = /^var\((--[\w-]+)\)$/.exec(v.trim())?.[1];
      return px(name ? new RegExp(`${name}:\\s*([^;]+);`).exec(tokensCss)![1]! : v);
    };
    const READY = ".session-pane[data-onboarding-ready]";
    const bar = /padding:\s*([^;]+);/.exec(bodiesFor(`${READY} .composer-bar`).join(" "))![1]!.split(/\s+/).map(token);
    const size = token(/(?:^|[\s;])width:\s*([^;]+);/.exec(bodiesFor(".icon-btn").join(" "))![1]!);
    const row = token(/height:\s*([^;]+);/.exec(bodiesFor(`${READY} .composer-send`).join(" "))![1]!);
    const margin = token(/margin-inline-start:\s*([^;]+);/.exec(bodiesFor(`${READY} .composer-opts .composer-attach`).join(" "))?.[1] ?? "0px");
    const [, side, foot] = bar as [number, number, number];
    expect(size).toBe(28);
    expect(side + margin).toBe(foot + (row - size) / 2);
  });

  it("seats the strip's chips over a picture as capsules, one gap in from its ends", () => {
    // THE mutants: the strip's 10px ends back, or a chip on the squircle inside the capsule strip.
    const STRIP = '.session-pane[data-composer="hero"]:has(> .hero-backdrop) .composer-understrip:not([data-place="ground"])';
    const strip = bodiesFor(STRIP).join(" ");
    expect(strip).toContain("border-radius: var(--r-pill)");
    const height = px(/--composer-foot-height:\s*([^;]+);/.exec(bodiesFor('.session-pane[data-composer="hero"]:has(> .hero-backdrop) .composer-dock[data-layout="lifted"]').join(" "))![1]!);
    const chip = px(/height:\s*([^;]+);/.exec(bodiesFor(".composer-understrip .ghost-chip").join(" "))![1]!);
    const ends = /padding:\s*0 ([^;]+);/.exec(strip)?.[1];
    expect(px(ends ?? "NaN")).toBe((height - chip) / 2);
    const seated = bodiesFor(`${STRIP} .ghost-chip`).join(" ");
    expect(seated).toContain("border-radius: var(--r-pill)");
    expect(seated).toContain("corner-shape: round");
  });
});

describe("the prompter's squircle edge", () => {
  const BAND = [".composer-goal", ".composer-todos", ".composer-overstrip"];
  const PROMPTER = /\.composer(-goal|-todos|-overstrip)?\b(?!-)/;

  it("draws its hairline on the painted curve, with a picture or without", () => {
    // Plain: the face paints the card's ring, and nothing under the painter takes it away.
    expect(bodiesFor(":root[data-squircle] .composer").join(" ")).toContain("--sq-ring-w: var(--hairline-w);");
    // At the button's rung, so it reads as clearly as New's; the card's rung all but vanished.
    const PROMPTER_RING = ":root[data-squircle] :is(.composer, .composer-goal, .composer-todos, .composer-overstrip)";
    expect(bodiesFor(PROMPTER_RING).join(" ")).toContain("--sq-ring: var(--line);");
    const lastAt = (sel: string) => RULES.findLastIndex((r) => r.selectors.includes(sel));
    for (const sel of [".composer", ".composer-goal", ".composer-todos", ".composer-overstrip"])
      expect(lastAt(PROMPTER_RING), sel).toBeGreaterThan(lastAt(`:root[data-squircle] ${sel}`));
    const face = bodiesFor(":root[data-squircle] .composer::after").join(" ");
    expect(face).toContain("background: paint(rl-squircle);");
    expect(face).toContain("--sq-ring: inherit; --sq-ring-w: inherit;");
    const dropped = RULES.filter((r) => r.selectors.some((s) => s.startsWith(":root[data-squircle]") && /\.composer(\[[^\]]*\])?(:[\w-]+)*(::after)?$/.test(s) && !s.includes(".quick-chat")
      // The lifted card is a panel the eye rests in, which wears no ring (design.md, Shape).
      && !s.includes('.composer-dock[data-layout="lifted"]')))
      .filter((r) => /--sq-ring-w:\s*0|--sq-ring:\s*transparent/.test(r.body));
    expect(dropped.map((r) => r.selectors.join(", "))).toEqual([]);
  });

  it("never puts the prompter back on a round corner", () => {
    const round = RULES.filter((r) => r.selectors.some((s) => PROMPTER.test(s) && !s.includes('.quick-chat')) && /corner-shape:\s*round/.test(r.body));
    expect(round.map((r) => r.selectors.join(", "))).toEqual([]);
    // Under the painter, every box that cuts the prompter's blur is on the curve, not the circle of
    // half the radius the fallback keeps.
    const cut = RULES.filter((r) => r.selectors.some((s) => s.startsWith(":root[data-squircle]") && PROMPTER.test(s) && /hero-backdrop/.test(s)))
      .filter((r) => /border-radius:/.test(r.body));
    expect(cut.length).toBeGreaterThanOrEqual(2);
    for (const r of cut) {
      expect(r.body, r.selectors.join(", ")).not.toMatch(/\/ 2\)/);
      expect(r.body, r.selectors.join(", ")).toContain("corner-shape: var(--corner-xl)");
    }
  });

  it("gives the card and its plan or goal band the shared squircle radius", () => {
    const paint = RULES.find((r) => r.selectors.includes(":root[data-squircle] .composer") && r.body.includes("paint(rl-squircle)"))!;
    for (const sel of [".composer", ...BAND]) expect(paint.selectors, sel).toContain(`:root[data-squircle] ${sel}`);
    expect(paint.body).toContain("--sq-radius-top: var(--r-squircle); --sq-radius-bottom: var(--r-squircle);");
    expect(bodiesFor(":root[data-squircle] .composer-goal:has(+ .composer)").join(" "))
      .toContain("--sq-seat-radius: var(--r-squircle); --sq-seat-inset: 10px;");
    // Over a picture the band's blur takes the painted radius it stands on (the card's and the strip's
    // are held above).
    expect(bodiesFor(`${PICTURE}:is(${BAND.join(", ")})`).join(" ")).toContain("border-radius: var(--sq-radius-top) var(--sq-radius-top) 0 0; corner-shape: var(--corner-xl);");
  });
});

/* On an empty session's first send the prompter jumped right by half its width and glided back: the
   docked dock was centred by `transform: translateX(-50%)`, and the dock transitions `transform`, so
   the -50% grew out of the hero's lift while `left: 50%` had already landed. */
describe("the prompter stays centred while it docks", () => {
  const DOCKED = '.session-pane[data-composer="docked"]:not([data-dock-pinned], [data-dock-bottom]) > .composer-position > .composer-dock[data-layout="lifted"]';

  it("centres the docked card with translate, leaving transform to the lift", () => {
    const body = bodiesFor(DOCKED).join(" ");
    expect(body).toContain("left: 50%;");
    expect(body).toContain("translate: -50% 0;");
    // Mutant: `transform: translateX(-50%)` back, which interpolates from the hero's translateY.
    expect(body).not.toMatch(/(?:^|;)\s*transform:/);
  });

  /* The owner, 12-21: the transcript should stay sharp right down to the prompter and blur "right
     behind it", not from above the Working pill and the tray, which smeared the turn's file cards. */
  it("ends the transcript a fade's depth below the card's top, so the dissolve starts at the card", () => {
    const wrap = bodiesFor('.session-pane[data-composer="docked"]:not([data-dock-pinned], [data-dock-bottom]):has(> .composer-position > .composer-dock[data-layout="lifted"]) > .transcript-wrap').join(" ");
    // Mutant: `calc(var(--composer-dock-height) + var(--composer-dock-inset) + 8px)` back, which stops
    // the scroller above the floating stack and starts the dissolve there.
    expect(wrap).toContain("margin-block-end: max(0px, calc(var(--composer-dock-height) - var(--composer-stack-height) + var(--composer-dock-inset) - var(--fade-h, 68px)));");
    // What runs under the dock (the stack and the band behind the card) is handed back as padding, so
    // the last line rests where it did: 8px over the dock's top, as the old margin left it.
    expect(wrap).toContain("--transcript-tuck: calc(var(--composer-stack-height) + var(--fade-h, 68px) + 8px);");
    // The band's depth is the one the scroller's mask and edge blur read: no rule sets another on it.
    expect(RULES.filter((r) => partsOf(r).some((s) => /\.session-pane[^,]* \.transcript$/.test(s)) && /--fade-h:/.test(r.body))).toEqual([]);
  });

  it("hands the tuck back on every padding the session's transcript wears, and keeps New messages and the track clear of the dock", () => {
    const paddings = RULES.filter((r) => partsOf(r).some((s) => /^\.session-pane.* \.transcript$/.test(s)) && /(?:^|;)\s*padding:/.test(r.body));
    expect(paddings.length).toBeGreaterThanOrEqual(3);
    // Mutant: any of them back at a bottom of 0, and in that layout the last line rests behind the card.
    for (const r of paddings) expect(/(?:^|;)\s*padding:\s*([^;]+)/.exec(r.body)![1], partsOf(r).join(", ")).toMatch(/ var\(--transcript-tuck, 0px\)$/);
    expect(bodiesFor(".session-pane .transcript").join(" ")).toContain("scroll-padding-block-end: var(--transcript-tuck, 0px)");
    expect(bodiesFor(".new-msgs-pill").join(" ")).toContain("bottom: calc(10px + var(--transcript-tuck, 0px))");
    expect(bodiesFor(".scroll-track").join(" ")).toContain("bottom: calc(var(--fade-top-h) + var(--transcript-tuck, 0px))");
  });

  it("makes the card the text column's width, and no wider than its own when a setting widens the text", () => {
    // Mutants: `100% - 48px` alone (a few points inside the prose each side), or the column's width
    // alone (a card that follows a widened column out to the pane's edges).
    expect(bodiesFor(".composer-dock").join(" ")).toContain("width: min(var(--prompter-w), var(--transcript-col-w, 100% - 48px))");
    // The card's own surfaces that need the full pane keep it: quick chat and the media viewer.
    expect(bodiesFor(".quick-chat .composer-dock").join(" ")).toContain("width: 100%");
    expect(bodiesFor(".media-viewer .composer-dock").join(" ")).toContain("width: 100%");
  });

  it("never transitions the dock's translate", () => {
    const dock = RULES.filter((r) => r.selectors.some((s) => /\.composer-dock(\[[^\]]*\])*$/.test(s)));
    const moving = dock.filter((r) => /(?:^|;)\s*transition(?:-property)?:[^;]*\b(?:all|translate)\b/.test(r.body));
    expect(moving.map((r) => r.selectors.join(", "))).toEqual([]);
  });
});

/* Chromium cannot scope the invalidation of a `:not(:has())` that sits before a combinator: every
   element added or removed anywhere restyles the whole document, ~12 ms beside a long transcript.
   A `:not(:has())` on the selector's subject is scoped, so it is allowed. */
it("styles nothing under or beside a :not(:has()) match", () => {
  const notHasBeforeCombinator = (sel: string): boolean => {
    for (let at = sel.indexOf(":not(:has("); at >= 0; at = sel.indexOf(":not(:has(", at + 1)) {
      let i = at + ":not(".length, depth = 1;
      for (; i < sel.length && depth > 0; i++) depth += sel[i] === "(" ? 1 : sel[i] === ")" ? -1 : 0;
      while (i < sel.length && !/[\s>+~]/.test(sel[i]!)) i++;
      if (sel.slice(i).trim()) return true;
    }
    return false;
  };
  expect(RULES.flatMap(partsOf).filter(notHasBeforeCombinator)).toEqual([]);
});

/* A `:has()` before a combinator is only cheap when the rule ends on something with a name. Ending on a
   bare tag or a structural pseudo-class (`svg`, `:last-child`), Chromium lays the pane out again after
   every change in it: a keystroke in a teammate's long chat took 56 ms, against 24 in a new session. */
it("ends no session pane rule past a :has() on an element without a class, id or attribute", () => {
  const bareSubject = (sel: string): boolean => {
    let depth = 0, cut = 0;
    for (let i = 0; i < sel.length; i++) {
      if (sel[i] === "(" || sel[i] === "[") depth++;
      else if (sel[i] === ")" || sel[i] === "]") depth--;
      else if (depth === 0 && /[\s>+~]/.test(sel[i]!)) cut = i + 1;
    }
    return sel.includes(".session-pane") && sel.slice(0, cut).includes(":has(") && !/[.#[]/.test(sel.slice(cut));
  };
  expect(RULES.flatMap(partsOf).filter(bareSubject)).toEqual([]);
});

it("keeps expanded images at full opacity when their expansion button is disabled", () => {
  expect(bodiesFor(".media-image:disabled").join(" ")).toMatch(/opacity:\s*1\s*;/);
});

/** Brace-balanced contents of every block introduced by `prelude` (an at-rule or keyframes header). */
function blocksAfter(prelude: string): string[] {
  const out: string[] = [];
  for (let at = css.indexOf(prelude); at >= 0; at = css.indexOf(prelude, at + 1)) {
    const open = css.indexOf("{", at);
    let depth = 0;
    for (let i = open; i < css.length; i++) {
      if (css[i] === "{") depth++;
      else if (css[i] === "}" && --depth === 0) { out.push(css.slice(open + 1, i)); break; }
    }
  }
  expect(out.length, `${prelude} is missing from styles.css`).toBeGreaterThan(0);
  return out;
}
const blockAfter = (prelude: string): string => blocksAfter(prelude).join("\n");

/** The motion ladder, read straight out of tokens.css: rung → milliseconds. §6's table is pinned
 *  through it rather than against literals, so each timing below is now two facts — the rule reaches
 *  for the right RUNG, and that rung is still the millisecond value §6 specified. Either one can
 *  break on its own, and they fail with different messages. */
const motionTokens = new Map<string, string>();
for (const [, name, value] of tokensCss.matchAll(/(--dur-[\w-]+):\s*([^;]+);/g)) {
  if (!motionTokens.has(name!)) motionTokens.set(name!, value!);
}
const LADDER = Object.fromEntries(
  [...motionTokens].map(([name, value]) => {
    const alias = /^var\((--dur-[\w-]+)\)$/.exec(value)?.[1];
    return [name, Number.parseFloat(alias ? motionTokens.get(alias)! : value)];
  }),
);
/** `var(--dur-x)`, and a hard failure if the rung does not exist — a typo'd token in an assertion
 *  would otherwise quietly pin a string nothing in the stylesheet can ever match. */
const dur = (rung: string): string => {
  expect(LADDER[rung], `${rung} is not a rung of the ladder in tokens.css`).toBeGreaterThan(0);
  return `var(${rung})`;
};

describe("§6 motion ladder", () => {

  it("no component writes a duration of its own", () => {
    // The failure mode this closes is the one the ladder was built to end: four tokens existed, two
    // of them with no users at all, while 46 declarations wrote their own literals — so the ladder
    // documented a system the stylesheet was not on.
    const bare = new Set([...css.replace(/\/\*[\s\S]*?\*\//g, "")
      .matchAll(/(?:transition|animation)[^;{}]*?(?<![\d.])([\d.]+m?s)\b/g)].map((m) => m[1]!));
    // Loop PERIODS are a tempo, not the duration of a change, and the stagger step is a delay
    // between siblings rather than a duration at all. Neither belongs on the ladder. 24s is the
    // grain's drift: an ambient tempo an order of magnitude off the slowest rung, and putting it on
    // the ladder would invite a UI transition to reach for it.
    for (const period of ["0.9s", "1.4s", "24s", "40ms"]) bare.delete(period);
    // The tour's scenes (What's new) keep the mockup's tempo: a 1.8s charge loop on the effort spectrum, the
    // sparks' 950ms burst, and the 550ms the output, report and chip wait before they arrive.
    for (const tempo of ["1.8s", "950ms", "550ms"]) bare.delete(tempo);
    // The model picker's effects (10-model-picker) are loops with tempos of their own, and two fades
    // timed to how long a level takes to settle.
    for (const period of [".32s", ".6s", ".64s", ".7s", ".9s", "1.1s", "1.2s", "1.3s", "1.5s", "1.6s", "2.4s", "2.6s", "3.2s", "420ms", "520ms"]) bare.delete(period);
    // Zero is not a rung either: it is the absence of a duration, written where a hover or a press
    // has to land on the frame the pointer did (the Press rule).
    bare.delete("0s");
    expect([...bare].sort()).toEqual([]);
  });
});

describe("§6 motion table", () => {

  /* A session's picture is its pane's ground, and it lives in the pane's slot. An entrance from
     opacity 0 on the slot, the pane or the picture shows the bare window for the first frames of a
     switch: the dark frame a cold switch had before the picture faded back in. THE mutant is the
     slot's rl-settle matching a session's slot again. */
  it("a session switched to is drawn on its ground from its first frame", () => {
    const fromClear = new Set([...css.matchAll(/@keyframes\s+([\w-]+)\s*\{\s*(?:from|0%)\s*\{([^}]*)\}/g)]
      .filter((m) => /opacity:\s*0(?![.\d])/.test(m[2]!)).map((m) => m[1]!));
    const entrances = RULES.filter((r) => [...r.body.matchAll(/animation:\s*([\w-]+)/g)].some((m) => fromClear.has(m[1]!)));
    const slot = (inner: string) => {
      const host = document.createElement("div");
      host.innerHTML = `<div class="panel"><div class="panel-body"><div class="pane-slot">${inner}</div></div></div>`;
      return host;
    };
    const matches = (el: Element, s: string) => { try { return el.matches(s); } catch { return false; } };
    const fades = (el: Element) => entrances.flatMap(partsOf).filter((s) => matches(el, s));
    // Taken back by a later rule on the same selector with more appended, which always outranks it.
    const takenBack = (el: Element, s: string) => RULES.slice(RULES.findIndex((r) => partsOf(r).includes(s)))
      .some((r) => /animation:\s*none/.test(r.body) && partsOf(r).some((o) => o.startsWith(s) && o !== s && matches(el, o)));
    const session = slot(`<div class="session-pane"><canvas class="hero-backdrop" data-phase="chat"></canvas></div>`);
    for (const el of [session.querySelector(".pane-slot")!, session.querySelector(".session-pane")!, session.querySelector(".hero-backdrop")!]) {
      expect(fades(el).filter((s) => !takenBack(el, s)), el.className).toEqual([]);
    }
    /* A browser's page is a native view the tween cannot move: entered from 4px low, the page either
       waited 180ms hidden or showed 4px off until the tween ended (measured). THE mutant is the
       slot's rl-settle matching a browser's slot again. */
    const browser = slot(`<div class="browser-pane"></div>`).querySelector(".pane-slot")!;
    expect(fades(browser).filter((s) => !takenBack(browser, s))).toEqual([]);
    // Every other kind keeps its entrance, so a selector the matcher cannot read is not a pass.
    expect(fades(slot(`<div class="terminal-pane"></div>`).querySelector(".pane-slot")!)).not.toEqual([]);
  });

  /* A menu is NSMenu: there at once, gone on a short fade. THE mutants are an entrance creeping back
     onto `.menu` (a click waiting on a picture of the answer) and the exit growing travel again. */
  it("menus open instantly and leave on a fade with no travel, on the press rung", () => {
    for (const body of bodiesFor(".menu")) expect(body).not.toContain("animation");
    const exit = bodiesFor(".menu[data-closing]").join(" ");
    expect(exit).toContain(`animation: rl-fade-out ${dur("--dur-press")} var(--ease-fade) forwards`);
    // A surface that is on its way out must not still be catching clicks. `inert` is the real
    // guard (Menu.tsx sets it) — this is the half that holds for the frame before the attribute.
    expect(exit).toContain("pointer-events: none");
    expect(blockAfter("@keyframes rl-fade-out")).not.toContain("transform");
  });

  it("popovers grow out of their anchor on the spring and leave the way they arrived, holding nothing behind", () => {
    for (const sel of [".model-picker", ".icon-picker"]) {
      expect(bodiesFor(sel).join(" "), sel).toContain(`animation: rl-menu-in ${dur("--dur-picker-legacy")} var(--spring-smooth)`);
      const body = bodiesFor(`${sel}[data-closing]`).join(" ");
      expect(body, sel).toContain(`animation: rl-menu-out ${dur("--dur-press")} var(--ease-out-strong) forwards`);
      expect(body, sel).toContain("pointer-events: none");
    }
    expect(blockAfter("@keyframes rl-menu-in")).toContain("scale(.97)");
    // The exit is the enter played backwards, not a second idea about what a popover does.
    expect(blockAfter("@keyframes rl-menu-out")).toContain("scale(.97)");
    // No half-pairs. A surface that only animates while you are trying to get rid of it is worse
    // than one that never animates, so an exit may only exist where the matching enter already does
    // — which rules the @-mention typeahead and the skill picker out, both of which appear instantly.
    const listOf = (decl: string) => RULES.filter((r) => r.body.includes(decl)).flatMap((r) => r.selectors);
    const enters = new Set(listOf("rl-menu-in"));
    for (const sel of listOf("rl-menu-out")) expect(enters, sel).toContain(sel.replace("[data-closing]", ""));
  });

  /* The curve is a spring because of how it STARTS. THE mutant is a cubic ease-out pasted over it:
     that leaves at full speed, and the first sample here would be far past 0.01. */
  it("the spring starts from rest and settles without overshoot", () => {
    const curve = tokensCss.match(/--spring-smooth:\s*linear\(([^)]*)\)/)?.[1];
    expect(curve, "--spring-smooth is not a linear() curve in tokens.css").toBeTruthy();
    const values = curve!.split(",").map((stop) => Number(stop.trim().split(/\s+/)[0]));
    expect(values[0]).toBe(0);
    expect(values[1]).toBeLessThan(0.05);
    expect(values.at(-1)).toBe(1);
    for (let i = 1; i < values.length; i++) expect(values[i]!).toBeGreaterThanOrEqual(values[i - 1]!);
    expect(Math.max(...values)).toBe(1);
  });

  it("the DOM hold and the CSS exit are the same number", () => {
    // `use-anchored-popover.ts` keeps a dismissed popover mounted on a timer; the stylesheet fades it
    // on an animation. Nothing in either file can notice the two drifting apart — a short timer clips
    // the fade, a long one parks a finished surface on screen — so they are pinned to each other here.
    const hook = readFileSync(repoFile("apps/desktop/src/renderer/src/components/use-anchored-popover.ts"), "utf8");
    expect(Number(hook.match(/const EXIT_MS = (\d+);/)?.[1])).toBe(LADDER["--dur-press"]);
    // The Popover's own hold is `.popover.leave`'s fade.
    const popover = readFileSync(repoFile("apps/desktop/src/renderer/src/components/Popover.tsx"), "utf8");
    expect(Number(popover.match(/export const POPOVER_EXIT_MS = (\d+);/)?.[1])).toBe(LADDER["--dur-menu-exit"]);
  });

  /* A toast rises on the spring a surface arrives on and leaves on a shorter fade, and the component
     holds a leaving one in the DOM on a timer. THE mutants: the two numbers drifting apart (a clipped
     fade, or a finished toast parked on screen), a leaving toast still catching clicks, and the line
     across its foot running on while the clock it draws is stopped. */
  it("toasts arrive on the spring, leave on a shorter fade the DOM waits out, and their line stops with their clock", () => {
    expect(bodiesFor(".toast").join(" ")).toContain(`animation: rl-toast-rise ${dur("--dur-enter")} var(--spring-smooth)`);
    const leaving = bodiesFor(".toast[data-leaving]").join(" ");
    expect(leaving).toContain(`opacity ${dur("--dur-exit")} var(--ease-fade)`);
    expect(leaving).toContain("pointer-events: none");
    const toasts = readFileSync(repoFile("apps/desktop/src/renderer/src/components/Toasts.tsx"), "utf8");
    expect(Number(toasts.match(/export const TOAST_EXIT_MS = (\d+);/)?.[1])).toBe(LADDER["--dur-exit"]);
    expect(bodiesFor(".toast[data-paused] .toast-progress").join(" ")).toContain("animation-play-state: paused");
  });

  /* THE mutants: a tooltip that catches the pointer (it would steal the hover from the control it
     names, and flicker), one drawn under the menus and toasts it explains, and one that wears a colour
     of its own instead of the per-theme chip tokens. */
  it("the tooltip never takes the pointer, floats over menus and toasts, and arrives on the tip's own rung", () => {
    const tip = bodiesFor(".tooltip").join(" ");
    expect(tip).toContain("pointer-events: none");
    const z = (sel: string) => zIndexOf(bodiesFor(sel).join(" "), tokensCss);
    expect(z(".tooltip")).toBeGreaterThan(z(".popover"));
    expect(z(".tooltip")).toBeGreaterThan(z(".toasts"));
    expect(tip).toContain("background: var(--tooltip-bg)");
    expect(tip).toContain("color: var(--tooltip-fg)");
    expect(bodiesFor(".tooltip[data-open]").join(" ")).toContain(`opacity ${dur("--dur-fast")}`);
    expect(bodiesFor(".tooltip[data-instant]").join(" ")).toContain("transition: none");
  });

  it("lets a sub-agent line's model yield before its task, so the row never runs past its card", () => {
    // Mutant: the model chip back at `flex: none` — a narrow pane scrolled sideways under it.
    const model = bodiesFor(".delegation-line-model").join(" ");
    expect(model).toMatch(/flex:\s*0 1000 auto/);
    expect(model).toMatch(/min-width:\s*0/);
    expect(bodiesFor(".delegation-line-model > span").join(" ")).toMatch(/text-overflow:\s*ellipsis/);
    // …and the wait's line, its words alone in the row, takes the whole row.
    expect(bodiesFor(".delegation-line .tool-row > .tool-name:last-child").join(" ")).toMatch(/max-width:\s*none/);
  });

  it("gives the sub-agent viewer's foot the session prompter's card, on the session's ground (#993, #994)", () => {
    // The card's curve, fill and lift are `.composer`'s, its width and centring `.composer-dock`'s.
    // Mutant: the compose row paints its own box again, full width beside a prompter it imitates.
    const compose = bodiesFor(".composer.subagent-view-compose").join(" ");
    expect(compose).toContain("flex-direction: row");
    expect(compose).not.toMatch(/border-radius|background|box-shadow|width/);
    expect(bodiesFor(".composer-dock").join(" ")).toContain("width: min(var(--prompter-w), var(--transcript-col-w, 100% - 48px))");
    // The viewer is the session's ground (12-06) and paints none of its own, but its prompter stays
    // solid. Mutants: a fill back on the viewer; the prompter thinning to the window at a low pane.
    const viewer = bodiesFor(".subagent-view").join(" ");
    expect(viewer).not.toMatch(/background/);
    expect(viewer).toContain("--prompter-alpha: 100%");
    // One row: Stop at its end, the prompter's stop in ink, and a Back that only lightens on hover.
    expect(bodiesFor(".subagent-view-return").join(" ")).toContain("display: flex; align-items: center");
    expect(bodiesFor('.subagent-view-return > .composer-send[data-state="stop"]').join(" ")).toContain("margin-left: auto");
    expect(bodiesFor(".subagent-ghost:hover").join(" ")).not.toMatch(/box-shadow/);
  });

  it("uses the mockup's report padding and reading size in the viewer", () => {
    const card = bodiesFor(":root .subagent-view .subagent-view-result[data-viewer]").join(" ");
    expect(card).toContain("margin: 12px 0 16px; padding: 4px 0 6px");
    // On the theme's card fill, as the brief above it is. Mutant: back on the transcript's fixed
    // near-black face, which under a hued theme read as a grey slab (the owner, 12-04).
    expect(card).toContain("background: var(--fill-1)");
    expect(card).not.toMatch(/--tx-face|backdrop-filter/);
    // A long first line gives way inside the bar. Mutant: the head back at its content's width, and
    // the gist runs out past the card's edge.
    expect(bodiesFor(".subagent-view [data-viewer] .subagent-view-result-head").join(" ")).toMatch(/flex: 0 1 auto; min-width: 0/);
    expect(bodiesFor(".subagent-view [data-viewer] .subagent-view-result-toggle").join(" ")).toContain("max-width: 100%");
    // No rule under the viewer's head: it is a flex sibling above its scroller, so nothing passes under it.
    expect(bodiesFor(".subagent-view-head").join(" ")).not.toMatch(/box-shadow|border/);
    const body = bodiesFor(".subagent-view [data-viewer] .subagent-view-report-body").join(" ");
    expect(body).toContain("padding: 0 14px 6px");
    expect(body).toContain("var(--t-body)/var(--t-body-line) var(--font-ui); line-height: 22px; color: var(--ink)");
  });

  it("keeps the sub-agent viewer's title on one line, and a narrow head gives the pill's time up first", () => {
    // Mutant: no nowrap of its own, and the h2's `text-wrap: balance` stacks a long title up the head.
    expect(bodiesFor(".subagent-view-title").join(" ")).toMatch(/overflow: hidden; text-overflow: ellipsis; white-space: nowrap/);
    // The head measures itself, and under 440px the pill's elapsed time goes. Mutants: the query gone,
    // so the pill keeps its whole width while the title clips; the pill shrinking with the title.
    expect(bodiesFor(".subagent-view-head").join(" ")).toContain("container-type: inline-size");
    expect(bodiesFor(".subagent-view-head > .subagent-status-pill").join(" ")).toContain("flex: none");
    expect(blockAfter("@container (width < 440px)").replace(/\s+/g, " ")).toContain(".subagent-view-head > .subagent-status-pill > .subagent-status-elapsed { display: none; }");
    expect(bodiesFor(".subagent-status-elapsed").join(" ")).toContain("display: contents");
  });

  it("raises a waited-for sub-agent log as a page opens, and under Reduce motion only fades it", () => {
    const arriving = ".subagent-view-body[data-arriving] > .transcript-wrap";
    expect(bodiesFor(arriving).join(" ")).toContain("animation: rl-page-in var(--dur-base) var(--ease-out-strong);");
    // Mutant: no rule under the preference, so the global kill takes the fade with the rise and the log
    // pops in; or the rise kept under it.
    const reduced = blocksAfter("@media (prefers-reduced-motion: reduce)").join(" ").replace(/\s+/g, " ");
    expect(reduced).toContain(`${arriving} { animation: rl-fade-in var(--dur-base) var(--ease-fade) !important; }`);
  });

  it("draws a to-do's state in marks that hold on both faces, not in softened edges", () => {
    // A done step's strike is in its own ink, and a pending step's ring is a mark. Mutants: the strike
    // back at a mark's alpha (invisible on light), the ring back on the softened edge token.
    expect(bodiesFor('.todo-list li[data-status="completed"] .todo-text').join(" ")).toMatch(/text-decoration-color:\s*currentColor/);
    expect(bodiesFor(".todo-dot").join(" ")).toContain("box-shadow: var(--shadow-selected-edge)");
    expect(tokensCss).toMatch(/--shadow-selected-edge:[^;]*var\(--line-strong\)/);
    expect(bodiesFor(".todo-dot").join(" ")).not.toContain("--line");
  });

  it("transcript items enter at 180ms with a 6px rise, gated on the data-enter mark Transcript.tsx sets", () => {
    expect(bodiesFor(".transcript-col > [data-enter]").join(" ")).toContain(`animation: rl-msg-in ${dur("--dur-enter")} var(--ease-out-strong)`);
    expect(blockAfter("@keyframes rl-msg-in")).toContain("translateY(6px)");
  });

  /* A new session opens on the rise an existing one opens on (the owner, 12-24): the rows' animation,
     name, rung and curve, carried by the greeting's words. The words and not the greeting's box,
     which the picture reads to calm the place under it. */
  it("a new session's greeting opens on the same rise as an existing session's rows", () => {
    const declared = (sel: string) => bodiesFor(sel).join(" ").match(/animation:\s*([^;]+)/)?.[1]?.trim();
    const rows = declared(".transcript-col > [data-enter]");
    expect(rows).toBe("rl-msg-in var(--dur-enter) var(--ease-out-strong)");
    expect(declared('.session-pane[data-composer="hero"] .hero-greeting > span')).toBe(rows);
    expect(RULES.filter((r) => r.selectors.includes(".hero-greeting") && /animation:/.test(r.body))).toEqual([]);
  });

  /* The lines Realm writes about the session — the run receipt, the seams, an error, the closing
     summary, the live label — arrived on the block rung above, and a strong ease-out under a quiet
     grey line reads as a stamp rather than an arrival. THE mutants: putting any of them back on
     rl-msg-in (the rise returns), and swapping --ease-fade for a strong curve (the fade front-loads
     into the same hard cut it was written to end). Both are caught by naming the pair exactly. */
  it("system lines in the transcript fade with no travel, on the slow rung and the even curve", () => {
    const entrance = `animation: rl-fade-in ${dur("--dur-slow")} var(--ease-fade)`;
    for (const sel of [".transcript-col > .msg-run[data-enter]", ".transcript-col > .msg-handoff[data-enter]",
                       ".transcript-col > .msg-error[data-enter]", ".msg-transcript-summary", ".msg-working"]) {
      const body = bodiesFor(sel).join(" ");
      expect(body, `${sel} does not fade in`).toContain(entrance);
      expect(body, `${sel} still rises`).not.toContain("rl-msg-in");
    }
    // A fade is opacity and nothing else; a keyframe that grew a transform would make the name lie.
    expect(blockAfter("@keyframes rl-fade-in")).not.toContain("transform");
    // And the curve has to be the even one — a strong ease-out here is the original complaint.
    expect(tokensCss).toContain("--ease-fade: cubic-bezier(0.4, 0, 0.2, 1)");
  });

  /* Streamed prose fades as it arrives (`arrival-fade.ts`), on the system lines' pair: text
     appearing, not an object landing. THE mutants: a rise (`rl-msg-in`), which would twitch every
     chunk upward as it lands, dozens of times a second; and a resting `opacity` on the span — reduced
     motion removes the animation, and whatever the span rests at is all the reader gets. (That it is
     never paused when the window goes quiet is the quiet list's own test: it ends.) */
  it("streamed prose fades in where it lands, and rests fully opaque", () => {
    const body = bodiesFor(".md-arrival").join(" ");
    expect(body).toContain(`animation: rl-fade-in ${dur("--dur-slow")} var(--ease-fade)`);
    expect(body).not.toContain("rl-msg-in");
    expect(body).not.toMatch(/(^|;|\s)opacity:/);
  });

  /* A Mac button does not shrink; it darkens, on the mouse-down frame. THE mutants: a scale coming
     back onto any press, and the zero leaving the pressed state (the press eases in). */
  it("a press is a fill one rung past hover, never a change of size", () => {
    for (const r of RULES.filter((r) => r.selectors.some((s) => s.includes(":active"))))
      expect(r.body, r.selectors.join(", ")).not.toMatch(/\bscale\b/);
    // A plain button hovers on --fill-3, so it presses on the rung past it; a bare one hovers on --fill-2.
    expect(bodiesFor(".btn:is([data-pressed], :active:focus-visible):not(:disabled)").join(" ")).toContain("--fill: var(--line-strong)");
    for (const sel of [".btn:is(.ghost, .files-root, .new-space-cancel):is([data-pressed], :active:focus-visible):not(:disabled)", ".ghost-chip:is([data-pressed], :active:focus-visible):not([data-static])"])
      expect(bodiesFor(sel).join(" "), sel).toContain("--fill: var(--fill-3)");
    expect(bodiesFor(".icon-btn:is([data-pressed], :active:focus-visible):not(:disabled)").join(" ")).toContain("background: var(--fill-3)");
    expect(bodiesFor(".btn.primary:is([data-pressed], :active:focus-visible):not(:disabled)").join(" ")).toContain("--fill: var(--accent-fill-press)");
    expect(bodiesFor(".composer-send:is([data-pressed], :active:focus-visible):not(:disabled)").join(" ")).toContain("background: var(--accent-fill-press)");
    // The fill TRACKS the pointer (press-tracking.ts): drag off a held button and it lets go, drag
    // back and it lights again. THE mutant is a bare `:active` fill, which Chromium drops for good
    // the moment a held pointer leaves.
    for (const r of RULES.filter((r) => /--fill:|background/.test(r.body)))
      for (const sel of r.selectors.filter((sel) => sel.includes(":active") && !sel.includes("::-webkit-slider-thumb")))
        expect(sel, sel).toContain(":is([data-pressed], :active:focus-visible)");
    expect(bodiesFor(".ghost-chip").join(" ")).not.toContain("transform");
  });

  /* 12-17: "hover states above sessions or buttons in sessions need slight but quick animations".
     THE mutants: `:hover` back in the instant list, which cuts every hover in again; and a per-control
     zero on a hovered fill, which cuts that one. */
  it("a press arrives on the frame the pointer does, and a hover eases in and out on the hover rung", () => {
    const instant = RULES.filter((r) => r.body === "transition-duration: var(--dur-instant);" && r.selectors.some((s) => s.includes(":is(:active, [data-press-tracking])")));
    expect(instant).toHaveLength(1);
    const sel = instant[0]!.selectors.join(", ");
    // A tracked press is instant BOTH ways: dragged off a held button, the highlight goes at once.
    expect(sel).toContain(":is(:active, [data-press-tracking])");
    expect(sel).not.toContain(":hover");
    for (const control of ["button", '[role="button"]', '[role^="menuitem"]', ".item-row", ".pane-tab"]) expect(sel).toContain(control);
    // The fills the owner pointed at keep their own eased hover: no zero on the hovered state.
    for (const hovered of [
      ".msg-action:hover:not(:disabled)", ".tool-copy:hover", ".permission-option:hover", ".question-option:hover",
      ".delegation-row:hover", ".delegation-item:hover", ".composer-queue .queue-fold:hover:not(:disabled)",
      ".attachment-more:hover", ".memory-row:hover", ".settings-link-row:hover", ".sm-group > summary:hover",
      ".sp-engine-open:hover", ".lib-crumb button.seg:hover",
    ]) expect(bodiesFor(hovered).join(" "), hovered).not.toMatch(/transition(-duration)?:/);
    expect(RULES.some((r) => partsOf(r).includes(".composer-actions .composer-dictate:is(:hover, :active, [data-press-tracking])"))).toBe(false);
  });

  /* 12-25: a revealed control fades in as well as out. It used to arrive on the frame the pointer did
     and leave on the fade, which read as a pop. THE mutant: the instant duration back on a shown state. */
  it("a control revealed by hovering its parent fades in on the hover rung, as it fades out", () => {
    const reveals = [
      ".pane-tab:hover .pane-tab-close",
      ".skill-row:hover .skill-more",
      ".composer-queue-item:is(:hover, :focus-within) .queue-grip",
      ".composer-queue-item:is(:hover, :focus-within) .queue-steps",
      ".attach-tile:hover .attach-tip",
      ".attach-tile:is(:hover, :focus-within) .attach-remove",
      ".composer-goal:hover .composer-goal-actions",
      ".plan-card:hover .plan-actions",
      ".library-tile[data-thumb]:is(:hover, :focus-visible) .library-tile-caption",
      ".cr-check:is(:hover, :focus-within) .cr-check-log",
    ];
    for (const selector of reveals) {
      const on = RULES.filter((r) => r.selectors.includes(selector));
      expect(on.length, selector).toBeGreaterThan(0);
      for (const r of on) expect(r.body, selector).not.toMatch(/transition/);
    }
    // A tab is a div, not a button, so the pressed-control list has to name it for its own press.
    const list = RULES.find((r) => r.body === "transition-duration: var(--dur-instant);" && r.selectors.some((s) => s.includes(":is(:active, [data-press-tracking])")));
    expect(list!.selectors.join(", ")).toContain(".pane-tab");
  });

  /* 12-25: "I need a hover animation here": a finished sub-agent's time swapped for its actions in one
     frame, and a message's Copy, Quote and run line popped in and out. THE mutants: a reveal back on
     `--dur-instant` or its own rung, a fade that animates anything but opacity, and a hidden control
     that leaves `pointer-events` to the fade, so it waits for the fade before it takes a click. */
  it("a control revealed by hovering its row fades in and out on the hover timing, opacity alone", () => {
    const FADE = "transition: opacity var(--dur-hover) var(--ease-out)";
    const reveals: [rest: string, shown: string][] = [
      [".delegation-group-acts", ".delegation-group-member:is(:hover, :focus-within) > .delegation-group-acts"],
      [".delegation-group-line > [data-elapsed]", ".delegation-group-member:is(:hover, :focus-within) > .delegation-group-line > [data-elapsed]"],
      [".msg-actions[data-hover]", ".msg-assistant-row:is(:hover, :focus-within) > .msg-actions[data-hover]"],
      [".msg-actions[data-hover]", ".msg-user-row:is(:hover, :focus-within) > .msg-user-meta > .msg-actions[data-hover]"],
      [".msg-actions[data-hover]", ".msg-run:is(:hover, :focus-within) > .msg-actions[data-hover]"],
      [".msg-actions[data-hover]", ":is(.msg-assistant-row, .edit-summary):hover + .msg-run > .msg-actions[data-hover]"],
      [".msg-user-at", ".msg-user-row:hover .msg-user-at"],
      [".msg-user-at", ".msg-teammate-row:hover .msg-user-at"],
      [".session-pane .transcript-col .msg-run[data-quiet]", ".session-pane .transcript-col .msg-run[data-quiet]:is(:hover, :focus-within)"],
      [".session-pane .transcript-col .msg-run[data-quiet]", ".session-pane .transcript-col > :is(.msg-assistant-row, .edit-summary, .tool-group, .tool-card):hover + .msg-run[data-quiet]"],
      [".session-pane .transcript-wrap[data-delegation-waiting] .msg-actions",
        ".session-pane .transcript-wrap[data-delegation-waiting] :is(.msg-assistant-row:is(:hover, :focus-within) .msg-actions, .transcript-col > :is(.msg-assistant-row, .edit-summary):hover ~ .msg-actions, .msg-actions:is(:hover, :focus-within))"],
    ];
    for (const [rest, shown] of reveals) {
      const at = bodiesFor(rest).join(" ");
      expect(at, rest).toContain(FADE);
      const on = bodiesFor(shown).join(" ");
      expect(on, shown).toMatch(/opacity: [01]\b/);
      // The shown state keeps the rest state's timing, so the way in eases as the way out does.
      expect(on, shown).not.toMatch(/transition/);
      expect(`${at} ${on}`, shown).not.toMatch(/visibility|display: none|transform|scale|transition: all/);
    }
    // A hidden control that cannot be clicked takes clicks on the frame its row is entered, not after the fade.
    for (const shown of [".delegation-group-member:is(:hover, :focus-within) > .delegation-group-acts",
      ".session-pane .transcript-col .msg-run[data-quiet]:is(:hover, :focus-within)"]) expect(bodiesFor(shown).join(" "), shown).toContain("pointer-events: auto");
    // The card's line clears under the actions on the same timing: a registered number in a mask that
    // is on at rest, since a gradient swapped in on hover would cut in.
    expect(bodiesFor("@property --acts-veil").join(" ")).toContain('syntax: "<number>"');
    expect(bodiesFor(".delegation-group-line").join(" ")).toContain("transition: --acts-veil var(--dur-hover) var(--ease-out)");
    expect(bodiesFor(".delegation-group-member:is(:hover, :focus-within) > .delegation-group-line").join(" ")).toBe("--acts-veil: 1;");
  });

  it("draws nothing of a folded sidebar once its slide has run (TN-02)", () => {
    // THE MUTANT: Search and New session left standing under the traffic lights at x −16 and 14.
    const folded = bodiesFor(".sidebar[data-collapsed] .sidebar-slide").join(" ");
    expect(folded).toContain("visibility: hidden");
    expect(folded).toContain("transition: visibility 0s var(--ease-linear) var(--dur-move)");
    expect(bodiesFor(".sidebar").join(" ")).toContain("transition: --sidebar-open var(--dur-move)");
  });

  it("rings every text field with one token (MN-05)", () => {
    const ring = (sel: string) => RULES.filter((r) => r.selectors.includes(sel)).map((r) => r.body.match(/box-shadow:[^;]*/)?.[0]).filter(Boolean);
    expect(tokensCss).toContain("--ring-focus: 0 0 0 var(--focus-width) var(--accent);");
    expect(tokensCss).toContain("--ring-focus-field: inset 0 0 0 var(--focus-width) var(--accent);");
    for (const sel of [".field textarea:focus", ".search-field:focus-within", ".settings-row > .settings-text:focus"]) {
      expect(ring(sel), sel).toEqual(["box-shadow: var(--ring-focus-field)"]);
    }
  });

  it("raises a queued message being edited by the control edge, not an accent ring around its words", () => {
    // THE MUTANT: the field's accent ring back, the heavy outline the 3.0 queued card replaced.
    expect(RULES.filter((r) => r.selectors.some((sel) => sel.startsWith(".composer-queue-item .queue-edit"))).map((r) => r.body).join(";"))
      .not.toMatch(/ring-focus/);
    expect(bodiesFor(".composer-queue-item .queue-edit").join(";")).toMatch(/box-shadow: none/);
    expect(bodiesFor(".composer-queue-item[data-held] .queue-item-body").join(";")).toContain("background: var(--fill-2)");
    expect(bodiesFor(".composer-queue-item[data-editing] .queue-item-body").join(";")).toContain("box-shadow: var(--shadow-control)");
  });

  it("keeps a queued row's corner concentric with the lifted card around it", () => {
    // THE MUTANT: the row back on the chip radius inside the 28px card, a boxy fill in a round tray.
    const px = (name: string) => Number(tokensCss.match(new RegExp(`--${name}:\\s*(\\d+)px;`))?.[1]);
    expect(bodiesFor('.composer-dock[data-layout="lifted"] .composer-queue').join(";")).toContain("padding: var(--sp-2)");
    expect(bodiesFor(".composer-queue-item .queue-item-body").join(";")).toContain("border-radius: var(--r-lg)");
    expect(px("r-xl") - px("sp-2")).toBe(px("r-lg"));
  });

  it("sits each sandbox posture's radio on the middle of its name's line", () => {
    // THE MUTANT: the rule gone, so the radio sits on the row's baseline, half a line above its name.
    // The field's 30px text box cannot reach it: the shared rule excludes radios (next test).
    expect(bodiesFor(".sandbox-posture .radio").join(";")).toContain("align-self: center");
  });

  it("gives a radio or a checkbox in a field neither the text field's box nor its ring", () => {
    // THE MUTANTS: either type dropped from the exclusion, so it takes the 30px box (or the ring); the
    // exclusions split into one :not() each, which lifts the rule to 0,6,1 and lets it beat rules it
    // used to lose to.
    const skins = RULES.filter((r) => r.selectors.some((sel) => sel.startsWith(".field input")) && /height: 30px|--ring-focus/.test(r.body));
    expect(skins).toHaveLength(2);
    for (const sel of skins.flatMap((r) => r.selectors.filter((x) => x.startsWith(".field input")))) {
      for (const type of ["radio", "checkbox"]) expect(sel, sel).toContain(`[type="${type}"]`);
      expect(sel.match(/:not\(/g), sel).toHaveLength(3);
    }
  });

  it("lights one menu row: the focused one, and none while a press-opened menu rests (MN-04)", () => {
    // THE MUTANTS: a hover fill of its own, a second lit row beside the focus; the focus fill
    // ungated, the first row lit under a pointer that has not moved.
    const fills = RULES.filter((r) => r.selectors.some((sel) => sel.startsWith(".menu") && /menuitem/.test(sel)) && /background:/.test(r.body));
    expect(fills.flatMap((r) => r.selectors).filter((sel) => sel.includes(":hover"))).toEqual([]);
    expect(fills.flatMap((r) => r.selectors).filter((sel) => sel.includes(":focus") && !sel.includes(":not([data-resting])"))).toEqual([]);
    expect(fills.some((r) => r.selectors.some((sel) => sel.includes(":not([data-resting])") && sel.includes(":focus")))).toBe(true);
  });

  /* 12-25: a row in a menu or a list eases under the pointer as any control does, and the arrow keys
     move the highlight instantly both ways, since there it is the current choice. THE mutants: the
     zero back on the rows themselves, which cuts the pointer's ease; and the keys' zero dropped. */
  it("rows chosen from a list ease under the pointer and move instantly under the arrow keys", () => {
    const keys = RULES.filter((r) => r.body === "transition-duration: var(--dur-instant);" && r.selectors.some((s) => s.startsWith(":root[data-nav-keys]")));
    for (const sel of [".list-row", ".palette-opt", '.menu [role^="menuitem"]', ".mp-row", ".seg-opt", ".mention-row", ".skill-picker-row"])
      expect(keys.some((r) => r.selectors.join(", ").includes(sel)), sel).toBe(true);
    for (const sel of [".palette-opt", '.menu [role^="menuitem"]', ".mp-row", ".seg-opt", ".mention-row", ".list-row"]) {
      const zero = RULES.filter((r) => r.selectors.includes(sel) && /transition-duration: var\(--dur-instant\)/.test(r.body));
      expect(zero.map((r) => r.body), sel).toEqual([]);
    }
  });

  /* A menu's row is lit by its focus and a picker's by `data-active`, with no `:hover` fill of its own,
     so the row under a resting pointer is moved by the keys like any other. Left out of the keys' zero,
     it faded out on the hover rung while the next row snapped on: two rows lit at once (review,
     12-25). Only the rows `:hover` itself lights (a ⌘K row, a segment's ink) leave the hovered one
     out. THE mutant: `:not(:hover)` back on the menu rows' zero. */
  it("the arrow keys move a menu's or a picker's highlight off the row under the pointer instantly too", () => {
    const keys = RULES.filter((r) => r.body === "transition-duration: var(--dur-instant);" && r.selectors.some((s) => s.startsWith(":root[data-nav-keys]")))
      .flatMap((r) => r.selectors);
    for (const sel of ['.menu [role^="menuitem"]', ".list-row", ".mp-row", ".mention-row", ".skill-picker-row"]) {
      const naming = keys.filter((s) => s.includes(sel));
      expect(naming.length, sel).toBeGreaterThan(0);
      for (const s of naming) expect(s, sel).not.toContain(":hover");
    }
    // A ⌘K row is a ListRow too; its own `:hover` fill is what keeps the hovered one out of the zero.
    const hovered = keys.filter((s) => s.includes(":not(:hover)"));
    for (const sel of [".palette-opt", ".find-hit", ".space-sessions-row"]) expect(hovered.join(", "), sel).toContain(sel);
    for (const s of hovered) expect(s).not.toMatch(/\.list-row|menuitem|\.mp-row|\.mention-row|\.skill-picker-row/);
    expect(keys.some((s) => s.includes(".list-row") && s.endsWith(":not(.palette-opt)"))).toBe(true);
  });

  /* A choice is never half-made: a segment's chosen fill changes instantly in BOTH directions. The
     choice lands in onChange after pointer-up, when the press's zero is gone, so a fill ease on the
     segment faded the old pill out and the new one in. Only its hover ink eases. THE mutant: the
     segments back in the shared hover list, which eases `background-color` and `--sq-fill`. */
  it("a segment's choice changes instantly both ways, and only its hover ink eases", () => {
    for (const cls of [".seg-opt", ".settings-tab"]) {
      const named = (sel: string) => {
        const list = /^:(?:where|is)\((.*)\)$/.exec(sel);
        if (list) return splitSelectors(list[1]!).some((s) => s.trim() === cls);
        const at = sel.lastIndexOf(cls);
        return at >= 0 && !/[\w-]/.test(sel[at + cls.length] ?? "") && !/[\s>+~]/.test(sel.slice(at + cls.length));
      };
      const stated = RULES.filter((r) => /(^|;)\s*transition(-property)?:/.test(r.body) && partsOf(r).some(named));
      expect(stated.length, cls).toBeGreaterThan(0);
      for (const r of stated) {
        const value = /(?:^|;)\s*transition(?:-property)?:\s*([^;]*)/.exec(r.body)![1]!;
        expect(value, `${cls} in ${partsOf(r).join(", ").slice(0, 80)}`).not.toMatch(/background|--sq-fill|\ball\b/);
      }
    }
    expect(bodiesFor(":where(.seg-opt, .settings-tab)").join(" ")).toContain("transition: color var(--dur-hover) var(--ease-out)");
  });

  it("the send↔stop icon swap cross-fades over 160ms with opacity, scale and blur", () => {
    const swap = bodiesFor(".composer-send svg").join(" ");
    for (const prop of ["opacity", "transform", "filter"]) expect(swap, prop).toContain(`${prop} ${dur("--dur-swap")}`);
    expect(bodiesFor('.composer-send[data-state="send"] .stop-icon').join(" ")).toContain("blur(4px)");
  });

  it("the tool row expands by animating grid-template-rows over 200ms, with the content fading at 120ms", () => {
    expect(bodiesFor(".tool-body-wrap").join(" ")).toContain(`transition: grid-template-rows ${dur("--dur-base")} var(--ease-in-out-strong)`);
    expect(bodiesFor(".tool-body-wrap").join(" ")).toContain("grid-template-rows: 0fr");
    expect(bodiesFor(".tool-card[data-open] > .tool-body-wrap").join(" ")).toContain("grid-template-rows: 1fr");
    expect(bodiesFor(".tool-body").join(" ")).toContain(`transition: opacity ${dur("--dur-press")} var(--ease-out)`);
  });

  it("every disclosure in the app opens the same way — one rule, never a second guess at max-height", () => {
    // The scheduled runs ride the tool row's declaration rather than carrying a copy. max-height is
    // the alternative, and it is the wrong one twice over: the number has to be guessed, and the
    // easing then runs against a height the content does not have, so a short list snaps and a long
    // one is clipped.
    for (const sel of [".sched-runs-wrap", ".tool-body-wrap"])
      expect(bodiesFor(sel).join(" "), sel).toContain(`transition: grid-template-rows ${dur("--dur-base")} var(--ease-in-out-strong)`);
    expect(bodiesFor(".sched-runs-wrap[data-open]").join(" ")).toContain("grid-template-rows: 1fr");
    // 0fr only clips against an overflow container; without it the folded rows spill out of the list.
    expect(bodiesFor(".sched-runs-clip").join(" ")).toContain("overflow: hidden");
    expect(css, "no disclosure may animate max-height").not.toMatch(/transition:[^;]*max-height/);
  });

  it("every glyph that carries a state turns over on ONE rule — no surface writes the swap again", () => {
    // The two that had their own copy of it are now comma-separated parts of the shared one, which
    // is what lets a third control (the media transport) reach for `.icon-swap` instead of writing
    // a fourth. Anything declaring the cross-fade outside this pair of rules is a copy coming back.
    const swapRules = RULES.filter((r) => r.body.includes("filter") && r.body.includes(dur("--dur-swap")) && r.body.includes("grid-area"));
    expect(swapRules).toHaveLength(1);
    expect(swapRules[0]!.selectors).toContain(".icon-swap > *");
    const down = RULES.filter((r) => r.body.includes("blur(4px)") && r.body.includes("scale(.25)"));
    expect(down).toHaveLength(1);
    // `.icon-swap` reads its state off the CONTAINER, so a control adopting it needs no new CSS —
    // just the two glyphs and a `data-on`.
    expect(down[0]!.selectors).toEqual(expect.arrayContaining([".icon-swap:not([data-on]) .swap-on", ".icon-swap[data-on] .swap-off"]));
  });

  it("an icon button can finally show that it is ON, more than under the pointer", () => {
    // Bold, Italic, and the terminal drawer's ⌘J are `.icon-btn[aria-pressed]` and had no pressed
    // treatment of any kind — a toggle you could not tell the state of. The approved ghost's `.on` is
    // the hover's fill with the label in full ink, so "on" and "under the pointer" differ.
    const on = bodiesFor('.icon-btn[aria-pressed="true"]').join(" ");
    expect(on).toContain("background: var(--fill-2)");
    expect(on).toContain("color: var(--ink)");
    expect(bodiesFor(".icon-btn:hover").join(" ")).toContain("background: var(--fill-2)");
    expect(bodiesFor(".icon-btn:hover").join(" ")).not.toContain("color: var(--ink)");
    // …and it moves on the hover rung the button already carries — §6 gives it no rule of its own.
    expect(on).not.toContain("transition");
    expect(on).not.toContain("transform"); // hover and state are colour; geometry is the press alone
  });

  it("the bar's action budget never outlives the furniture it budgets for", () => {
    /* `BAR_CHROME` is what the bar always draws besides its title and actions. The pane's own back and
       forward were part of it (48px) until the window's one pair moved to the sidebar's head row
       (WindowNav): nothing may still style them, and the budget may not still be paying for them.
       THE mutant: leave the 48px in the sum, and every narrow bar folds an action it has room for. */
    expect(RULES.filter((r) => r.selectors.some((x) => x.includes(".panel-nav")))).toEqual([]);
    expect(BAR_CHROME).toBeLessThan(144 - 48 + 1);
    // The observer reports the CONTENT box, so the bar's own padding comes off the rule's number.
    const padding = 28;
    // The rung where the meta goes must still be leaving room for something — a ladder whose rungs
    // fire together is one rung with two names.
    const metaGone = Number(/\(max-width: (\d+)px\) \{ \.panel-meta/.exec(css)?.[1]);
    expect(actionsThatFit(metaGone - padding)).toBeGreaterThan(0);
  });

  it("New session is the head row's glyph and Quick chat a keystroke — neither is a row any more", () => {
    /* Plan 27: the column's first rows were "New session" and "Quick chat", two equal rows of one verb.
       New session is the ✎ in the head row now (and each space's + on hover), and Quick chat stays a
       keystroke. THE mutant is the half-removal: the rows deleted and their rules left behind. */
    for (const sel of [".new-row", ".quick-row", ".new-item", ".sb-head", ".sb-toggle", ".needs-you", ".sb-active", ".space-header"]) {
      expect(RULES.filter((r) => r.selectors.some((x) => x.split(/[\s:>[]/).includes(sel))), sel).toEqual([]);
    }
    // The head row is the 40px band the traffic lights centre in, beside the rail's.
    expect(bodiesFor(".sb-header").join(" ")).toContain("height: var(--frame-top)");
    expect(bodiesFor(":root").join(" ")).toContain("--frame-top: 40px");
    // The space's name is the unbounded part of its row, so it is what gives way.
    expect(bodiesFor(".sb-space-title").join(" ")).toContain("min-width: 0");
    expect(bodiesFor(".sb-space-name").join(" ")).toContain("text-overflow: ellipsis");
    // The name is a button that opens the space's page, lit under the pointer like the Back in its
    // place, and only as wide as the name: the rest of the row stays the window's to drag by.
    expect(bodiesFor(".sb-space-head").join(" ")).toContain("flex: 0 1 auto");
    expect(bodiesFor("button.sb-space-open:hover").join(" ")).toContain("background: var(--fill-2)");
    expect(bodiesFor(".sb-space-open").join(" ")).toContain(bodiesFor(".sb-page-back")[0]!.match(/border-radius: [^;]+/)![0]);
    expect(bodiesFor(".sb-header-actions").join(" ")).toContain("flex: none");
  });

  it("a menu's shortcut reads as a KEY — a filled chip on the chip rung, not more of the sentence", () => {
    /* It was bare text held off the label by 18px of padding: the glyphs sat on the same plane as
       the words, and with no edge to hang on the column landed at a different x on every row. THE
       mutant: drop the fill and it is indistinguishable from the label it trails. The paint is the
       model picker's ⌘-digit badge verbatim — the same object, so not a second look for it. */
    const kbd = bodiesFor(".menu-kbd").join(" ");
    expect(kbd).toContain("background: var(--fill-3)");
    expect(kbd).toContain("border-radius: var(--r-xs)");
    expect(kbd).toContain("margin-left: auto"); // holds the right edge, so the chips form a column
    // The UI face, not `kbd`'s mono: ⌘⇧\ has to sit centred in a chip beside proportional words,
    // and a fixed advance width only makes the modifier glyphs drift inside it.
    expect(kbd).toContain("var(--font-ui)");
    /* The ink stays on `--ink-2`, the rung the bare hint already wore. THE mutant: drop it to
       `--ink-3` (the model picker's badge, which sits on the same fill) and the glyphs land
       at 2.5:1 dark / 2.2:1 light — measured in the built app, and under AA in both. A chip is a
       quieter shape, not quieter text. */
    expect(kbd).toContain("color: var(--ink-2)");
    // A danger row tints its label; the shortcut is not part of the warning.
    expect(bodiesFor('.menu [role="menuitem"].danger .menu-kbd').join(" ")).toContain("color: var(--ink-2)");
  });

  it("the copy ✓ swap uses the same 160ms opacity/scale/blur cross-fade as send↔stop", () => {
    const swap = bodiesFor(".tool-copy .copy-icon").join(" ");
    for (const prop of ["opacity", "transform", "filter"]) expect(swap, prop).toContain(`${prop} ${dur("--dur-swap")}`);
    expect(bodiesFor(".tool-copy:not([data-copied]) .copied-icon").join(" ")).toContain("blur(4px)");
  });

  it("the message action bar reaches for the rungs the copy button already pays for, not a set of its own", () => {
    const swap = bodiesFor(".msg-action .copy-icon").join(" ");
    for (const prop of ["opacity", "transform", "filter"]) expect(swap, prop).toContain(`${prop} ${dur("--dur-swap")}`);
    expect(bodiesFor(".msg-action:not([data-copied]) .copied-icon").join(" ")).toContain("blur(4px)");
    const btn = bodiesFor(".msg-action").join(" ");
    expect(btn).toContain(`background-color ${dur("--dur-hover")} var(--ease-out)`);
    expect(btn).not.toContain("transform");
    expect(bodiesFor(".msg-action:is([data-pressed], :active:focus-visible):not(:disabled)").join(" ")).toContain("background: var(--fill-3)");
    // A thumb's glyph is the same pressed or not, so the fill is the only thing saying which — one
    // rung past hover, the same reading .icon-btn's toggles get.
    expect(bodiesFor('.msg-action[aria-pressed="true"]').join(" ")).toContain("background: var(--fill-3)");
    // The shared -6px overhang is deliberately NOT taken: these sit 2px apart, and it would have
    // each button stealing clicks from the next.
    // Exactly one rule reaches it: joining the shared list would give it a second, all-sides one.
    expect(bodiesFor(".msg-action::after")).toEqual(['content: ""; position: absolute; inset: -6px 0;']);
  });

  it("the three in-flight states share one ping, and its ring survives prefers-reduced-motion", () => {
    // Only the ring moves; the core is untouched, so the row's dot column cannot jitter.
    const ring = bodiesFor('.status-dot[data-status="running"]::after').join(" ");
    expect(ring).toContain("animation: rl-ping var(--ring-rate)");
    // A few pings, then the steady halo, faded in from the last ping's end: a ring that pings for the
    // whole turn keeps the window producing a frame every vsync for minutes (the 2026-10-12 power audit).
    expect(ring).not.toContain("infinite");
    expect(ring).toContain("var(--ring-pings)");
    expect(ring).toContain("rl-halo-in var(--dur-slow) var(--ease-fade) calc(var(--ring-rate) * var(--ring-pings)) forwards");
    expect(bodiesFor(".status-dot::after").join(" ")).toContain("--ring-pings: 3");
    expect(blockAfter("@keyframes rl-halo-in")).toContain("opacity: 0");
    // Quiet takes the ring away — but not merely idle quiet, where it already stands as the halo and
    // taking it away would be the one thing to change on screen while someone sat reading.
    const gone = RULES.filter((r) => /display:\s*none/.test(r.body)).flatMap(partsOf).filter((p) => p.includes(".status-dot[data-status="));
    expect(gone.length).toBeGreaterThanOrEqual(5);
    for (const p of gone) expect(p).toMatch(/^:root\[data-quiet\]:not\(\[data-quiet="idle"\]\) /);
    // Authored at full strength with NO transform: the un-animated form has to be a steady halo, not
    // a half-scaled ghost. This one line is the whole reason the state is still legible when the
    // preference takes the motion away — a `transform: scale(...)` here silently breaks that.
    expect(ring).not.toContain("transform");
    expect(ring).toContain("inset: -3px");
    // …and the keyframe resolves to that same authored box, so the moving and still forms are one shape.
    expect(blockAfter("@keyframes rl-ping")).toContain("scale(1)");
    // Colour AND rate, never rate alone. waiting_permission is the one that needs a human, so it is
    // the loudest in BOTH modes: fastest ping with motion, warning tone against success without it.
    const waiting = bodiesFor('.status-dot[data-status="waiting_permission"]::after').join(" ");
    expect(ring).toContain("--ring-rate: 1.8s");
    expect(waiting).toContain("--ring-rate: 0.9s");
    expect(ring).toContain("--ring: var(--green)"); // never accent — that is reserved for `driving`
    expect(waiting).toContain("--ring: var(--orange)");
    // `*` does not match pseudo-elements, so without a rule naming these three the ping would be the
    // one animation on the page that ignores the preference.
    const reduced = blockAfter("@media (prefers-reduced-motion: reduce)").replace(/\s+/g, " ");
    for (const s of ["running", "waiting_permission", "driving"])
      expect(reduced, s).toContain(`.status-dot[data-status="${s}"]::after`);
    // The whole-dot opacity throb is gone from every state that now pings: two idioms for one thing
    // is how these drifted apart in the first place.
    for (const s of ["running", "waiting_permission", "driving"])
      expect(bodiesFor(`.status-dot[data-status="${s}"]`).join(" "), s).not.toContain("rl-pulse");
  });

  it("a space's state is the rows' own marks with a count, not a badge with a vocabulary of its own", () => {
    /* The strip's corner badge is gone with the strip (Plan 27). A section's head says what is going on
       in its space with the same `.status-dot` its rows wear, a count beside each — one fact, one mark,
       whether it is about a session or about the space it works in. THE mutant is a second badge style
       coming back for the head. */
    expect(RULES.filter((r) => r.selectors.some((sel) => sel.includes(".strip-badge")))).toEqual([]);
    expect(bodiesFor(".item-tally").join(" ")).toContain("display: flex");
    expect(bodiesFor(".item-count").join(" ")).toContain("font-variant-numeric: tabular-nums");
  });

  it("the greeting's nod is on the ladder like everything else, and the preference takes it away", () => {
    // An unadvertised flourish is still motion, and gets no exemption from either rule: it reaches
    // for a rung rather than inventing a tempo, and it is an ordinary element rule, so the global
    // `* { animation: none }` reaches it without the pseudo-element carve-out the ping needed.
    expect(bodiesFor(".hero-greeting[data-nod]").join(" ")).toContain(`animation: rl-nod ${dur("--dur-move")} var(--ease-in-out-strong)`);
    expect(blockAfter("@keyframes rl-nod")).toContain("transform: none");
    expect(RULES.some((r) => r.selectors.some((sel) => sel.includes("::") && sel.includes("hero-greeting")))).toBe(false);
  });

  it("nothing asks for `will-change` now the swiper is gone (§6 performance note)", () => {
    // The swiper's track was the one surface that earned a promoted layer — it moved under the fingers
    // every frame. With the spaces as sections nothing slides, and a hint with no motion behind it is a
    // layer held for nothing.
    const owners = RULES.filter((r) => r.body.includes("will-change")).flatMap((r) => r.selectors);
    expect(owners).toEqual([]);
  });
});

describe("the scroll track (ScrollTrack.tsx)", () => {
  it("lies over the log's own padding, and takes the pointer only where its ticks are", () => {
    const track = bodiesFor(".scroll-track").join(" ");
    expect(track).toContain("position: absolute");
    expect(track).toContain("pointer-events: none");
    expect(bodiesFor(".track-tick").join(" ")).toContain("pointer-events: auto");
  });

  /* THE mutant: a longer lit tick, a wider gap before the edit dot, or a track that starts further in.
     Any of them puts a resting mark over the first letters of every line in a narrow pane. */
  it("ends every resting mark inside the transcript's side padding, in the narrowest pane", () => {
    const px = (body: string, re: RegExp) => Number(body.match(re)?.[1]);
    const start = px(bodiesFor(".scroll-track").join(" "), /--track-x: clamp\((\d+)px/);
    const lit = px(bodiesFor(".track-tick[data-current] .track-line").join(" "), /width: (\d+)px/);
    const dot = bodiesFor(".track-tick[data-edited] .track-line::after").join(" ");
    const pad = px(bodiesFor(".transcript").join(" "), /padding: \d+px (\d+)px/);
    // …and leaves the text a clear 8px beyond the furthest resting mark: at 16px of padding the lit
    // tick and its dot ended a pixel short of the first letters, and the owner read it as cramped.
    expect(start + lit + px(dot, /left: calc\(100% \+ (\d+)px\)/) + px(dot, /width: (\d+)px/)).toBeLessThanOrEqual(pad - 8);
  });

  it("rests as a mark a rung heavier on the light face, and comes up on the hover ease under the pointer", () => {
    expect(bodiesFor(".track-line").join(" ")).toContain("background: var(--tick)");
    expect(bodiesFor(':root[data-mode="light"] .scroll-track').join(" ")).toContain("--tick: var(--line-strong)");
    expect(bodiesFor(".scroll-track:is(:hover, :focus-within) .track-line").join(" ")).not.toContain("transition");
  });

  it("puts up its card the way the tooltip comes and goes, and the card takes the pointer only while it is up", () => {
    const card = bodiesFor(".track-card").join(" ");
    expect(card).toContain("pointer-events: none");
    expect(card).toContain(`opacity ${dur("--dur-press")}`);
    const open = bodiesFor(".track-card[data-open]").join(" ");
    expect(open).toContain(`opacity ${dur("--dur-fast")}`);
    expect(open).toContain("pointer-events: auto");
  });

  it("gives a saved turn the accent — on the track, and on the card's filled ribbon", () => {
    expect(bodiesFor(".track-tick[data-saved] .track-line").join(" ")).toContain("var(--accent-ink)");
    expect(bodiesFor(".scroll-track:is(:hover, :focus-within) .track-tick[data-saved] .track-line").join(" ")).toContain("background: var(--accent-ink)");
    expect(bodiesFor('.track-card-save[aria-pressed="true"] svg *').join(" ")).toContain("fill: currentColor");
    // After the lens, so a saved tick under the pointer keeps its colour rather than turning to ink.
    const at = (sel: string) => RULES.findIndex((r) => r.selectors.includes(sel));
    expect(at(".scroll-track:is(:hover, :focus-within) .track-tick[data-saved] .track-line"))
      .toBeGreaterThan(at('.scroll-track:is(:hover, :focus-within) .track-tick[data-near="0"] .track-line'));
  });
});

describe("Ara refresh §3/§4 geometry", () => {
  it("the user message is Ara's signature: raised card, the prompter's curve, 14px 16px padding, 85% wide, left-aligned text", () => {
    // The radius moved off the circular ladder onto the squircle one: a sent message is the same
    // object the composer was holding a moment earlier, and the two now share a corner. Its own rung
    // (--r-squircle-msg) rather than the composer's, because a superellipse reads visually smaller
    // than the arc of the same radius and the ratio that suits a 720px card makes a bubble a lozenge.
    const body = bodiesFor(".msg-user").join(" ");
    for (const decl of ["text-align: left", "max-width: 85%", "border-radius: var(--r-squircle-msg)",
                        "corner-shape: var(--corner-xl)", "padding: 14px 16px", "background: var(--fill-1)"])
      expect(body, decl).toContain(decl);
  });

  it("the bubble keeps the circular fallback AND the painted form, like every other squircle surface", () => {
    // `paint()` with no registered painter renders nothing at all, and the circular fallback is what a
    // failed load lands on — so dropping either half strands the bubble as an invisible card or a square one.
    const painted = bodiesFor(":root[data-squircle] .msg-user").join(" ");
    expect(painted).toContain("background: paint(rl-squircle)");
    expect(painted).toContain("border-radius: 0");
    expect(painted).toContain("--sq-fill: var(--fill-1)");
    // The peer-attributed bubble's ring has to move onto the painted curve with it: a box-shadow ring
    // is drawn on the rounded rect whatever the fill does, so it would cross a corner the fill has
    // already bulged past.
    const from = bodiesFor(":root[data-squircle] .msg-user-row[data-from] .msg-user").join(" ");
    expect(from).toContain("--sq-ring:");
    expect(from).toContain("box-shadow: none");
  });

  it("transcript prose reads at 15px/1.6 — user card and assistant prose alike", () => {
    for (const sel of [".msg-user", ".msg-assistant"]) {
      const body = bodiesFor(sel).join(" ");
      expect(body, sel).toContain("font-size: var(--t-read)");
      expect(body, sel).toContain("line-height: calc(var(--t-read-line) + 1em * var(--lh-shift))");
    }
  });

  /* Measured in a real Chromium at pane widths from 1100px down to 360px (jsdom has no layout, so
     the numbers below came from the browser, not from here). At a fixed 30px the longest greeting
     took three lines under roughly a 400px pane and a fixed-height box centred them, spilling a line
     into the top of the prompter card. THE mutants, both of which the browser showed and neither of
     which any other test can see: `min-height` back to `height` (the third line spills again), and
     dropping `min-width: 0` from the span (a flex item's automatic minimum is its longest
     unbreakable run, so a space named without spaces in it pushes the line out past both pane
     edges and `overflow-wrap` never gets to break it). */
  /* A picker the card opens upward climbs over the greeting (Composer.tsx marks the line while one
     is up). THE mutants: the mark hides nothing, or the line fades but stays clickable and
     tabbable, or it fades out under a list that is already drawn (half the sentence beside the
     list for the fade's length), or it comes back instantly rather than on a fade. */
  it("hides the hero greeting at once under its yield mark, and fades it back", () => {
    const yielded = bodiesFor(".hero-greeting[data-yield]").join(" ");
    expect(yielded).toContain("opacity: 0");
    expect(yielded, "a faded line still takes the pointer and the Tab key").toContain("visibility: hidden");
    expect(yielded, "the line must be gone on the frame the list is drawn, not after a fade").not.toMatch(/transition:[^;]*visibility/);
    expect(bodiesFor(".hero-greeting").join(" ")).toContain("transition: opacity var(--dur-swap) var(--ease-fade)");
  });

  /* The greeting stands on the picture with no surface (the owner, 12-04), its ink chosen by the
     backdrop's guard. THE mutants: the pill's fill or blur back on any rule reaching the line, or the
     flipped ink not the ground's. */
  it("gives the hero greeting no surface, and the ground's colour when the guard flips its ink", () => {
    const line = RULES.filter((r) => r.selectors.some((sel) => sel.includes(".hero-greeting") && !sel.includes("-place")));
    for (const r of line) expect(r.body, r.selectors.join(", ")).not.toMatch(/(?:^|[;{\s])(background|backdrop-filter|padding)\s*:/);
    expect(bodiesFor('.session-pane[data-composer="hero"] .hero-greeting[data-ink-flip]').join(" ")).toContain("color: rgb(from var(--canvas) r g b)");
  });

  /* The draft is inset at both ends by the tab cards row's own top padding, and a draft past the
     cap blurs over that inset (the owner, 12-04). THE mutants: a different inset at either end, or
     the blur's depth not the inset's. */
  it("insets the lifted draft by the tab cards row's padding, and blurs over that inset", () => {
    expect(bodiesFor('.composer-dock[data-layout="lifted"] .composer-tabs').join(" ")).toContain("padding: 12px 12px 0");
    expect(bodiesFor('.composer-dock[data-layout="lifted"] .composer-editor').join(" ")).toContain("--composer-text-inset: 12px");
    expect(bodiesFor('.composer-dock[data-layout="lifted"] :is(.composer-highlight, .composer-input, .composer-hint)').join(" "))
      .toContain("padding: var(--composer-text-inset) 18px");
    const mirror = bodiesFor('.composer-dock[data-layout="lifted"] .composer-highlight').join(" ");
    for (const decl of ["--fade-top-h: var(--composer-text-inset)", "--fade-h: var(--composer-text-inset)", "filter: var(--edge-blur, none)"]) expect(mirror).toContain(decl);
  });

  it("lets long greetings wrap and gives the message a 28px gap", () => {
    const hero = bodiesFor(".hero-greeting").join(" ");
    expect(hero).toContain("margin-block-end: calc(var(--r-xl) - var(--composer-gap))");
    expect(hero).not.toMatch(/(?:^|[;{])\s*height\s*:/);
    const span = bodiesFor(".hero-greeting > span").join(" ");
    expect(span).toContain("min-width: 0");
    expect(span).toContain("overflow-wrap: break-word");
  });

  /* The rich-text mirror is only correct while it is metrically IDENTICAL to the textarea it sits
     under: same font, same size, same line-height, same padding box, same wrapping. Nothing in jsdom
     can notice a drift here — there is no layout — so the stylesheet is the only place to catch a
     stray padding tweak that would slide every painted glyph off the caret above it. */
  /**
   * The rule `draft-format.ts` states, enforced against the stylesheet rather than trusted to review.
   * Every `.ch-*` run is painted UNDER a textarea whose caret positions itself by the textarea's own
   * metrics, so a chip that grows padding, a border or a heavier face moves the mirror's glyphs and
   * nothing moves the caret to match. `box-shadow` and `border-radius` are the exceptions that make
   * a pill possible: both paint outside the run's box without the box growing.
   */
  it("no chip run changes a metric — the caret under the mirror belongs to the textarea", () => {
    // Any rule that reaches a `.ch-*` run at all, not just the bare class: a hover or a state
    // variant paints the same glyphs on the same layer and is under exactly the same rule.
    const chips = RULES.filter((r) => r.selectors.some((sel) => /\.ch-[a-z-]+/.test(sel)));
    expect(chips.length, "no .ch-* rules in styles.css").toBeGreaterThan(0);
    /* Paint, never layout. A custom property is not a metric (what reads it is checked here in its
       turn), and `box-decoration-break` only changes where padding and borders go at a line break —
       a run has neither. The mark is the one thing allowed to move: it is absolutely positioned over
       its sigil, out of the flow the caret is measured in, so it may fade while the × has its place. */
    /* `-webkit-text-stroke` is how a chip reads a little bolder than the words round it: a stroke
       paints round each glyph's outline and moves no advance, where a heavier face would. */
    const PAINT = ["color", "background", "background-color", "border-radius", "box-shadow", "text-decoration", "text-underline-offset",
      "text-decoration-color", "-webkit-box-decoration-break", "box-decoration-break", "-webkit-text-stroke"];
    const MARK = ["opacity", "transition-duration"];
    /* A word being dictated fades in: an animation of its opacity (the keyframes are held to that in
       "dictation in the prompter" below), and a transition of its ink. */
    const HEARD = ["animation", "transition"];
    for (const rule of chips) {
      const onMark = rule.selectors.filter((sel) => /\.ch-[a-z-]+/.test(sel)).every((sel) => / \.chip-mark$/.test(sel));
      const heard = rule.selectors.every((sel) => /^\.ch-(heard|settling)$/.test(sel));
      for (const decl of rule.body.split(";").map((d) => d.trim()).filter(Boolean)) {
        const prop = decl.split(":")[0]!.trim();
        if (prop.startsWith("--")) continue;
        if (heard && HEARD.some((h) => decl === h || prop === h)) continue;
        expect(onMark ? [...PAINT, ...MARK] : PAINT, `${rule.selectors.join(",")} { ${decl} }`).toContain(prop);
      }
    }
  });

  it("every chip kind is ONE pill — one corner, one geometry, a tone of its own and nothing else", () => {
    /* The owner's ask, by screenshot: the picked element's square highlight and the `/goal` wash
       were two shapes for one idea. Every kind now reads its pill from ONE rule — the fill, the spread
       that stands in for padding, and the corner stated concentrically with it, so the visible edge
       lands on `--r-chip` — the rung the chips of the control row under it are cut to. THE mutant:
       give one kind a radius or a fill of its own. */
    const family = bodiesFor(".ch-element").join(" ");
    for (const decl of ["background: var(--chip-fill)", "border-radius: calc(var(--chip-r) - var(--chip-spread))",
                        "box-shadow: var(--shadow-inline-chip)", "box-decoration-break: clone"])
      expect(family, decl).toContain(decl);
    const shared = RULES.find((r) => r.body.includes("background: var(--chip-fill)"))!;
    for (const kind of [".ch-mention", ".ch-mention-stale", ".ch-element", ".ch-slash"]) expect(shared.selectors, kind).toContain(kind);
    expect(bodiesFor(".composer-highlight").join(" ")).toContain("--chip-r: var(--r-chip)");
    // No other rule reaching a chip run draws a shape of its own; the states only move the fill.
    const shaped = RULES.filter((r) => r !== shared && r.selectors.some((sel) => /\.ch-(mention|element|slash)/.test(sel))
      && /(?:^|[;\s])(?:background|border-radius|box-shadow):/.test(r.body));
    expect(shaped.map((r) => r.selectors.join(", "))).toEqual([]);
    // Each kind's tone is a TOKEN pair — ink and tint — never a hand-rolled mix.
    for (const [kind, tint] of [[".ch-element", "--accent-tint"], [".ch-mention-stale", "--orange-tint"], [".ch-slash", "--green-tint"]] as const)
      expect(bodiesFor(kind).join(" "), kind).toContain(`--chip-tint: var(${tint})`);
    // The code mark stays a code mark. §"Shape" gives 2px to ticks, rails and code marks.
    expect(bodiesFor(".ch-code").join(" ")).toContain("border-radius: var(--r-xs)");
  });

  it("a chip is the prompter's chip at rest once the message is SENT — a token, its tone and a weight up, no pill", () => {
    /* The owner, 12-05: in the log, what the prompter draws as a chip is drawn as the prompter draws it
       at rest — the accent ink, a little bolder, no background — rather than a tinted card. THE mutants:
       put a fill or padding back on the token, give it a per-kind fill, or let its ink part from the
       prompter's chip. A skill is the one kind with a tone of its own, its theme's skill colour, the
       same tone in both places and the accent where the theme states none. */
    const token = bodiesFor(".msg-token").join(" ");
    expect(token).toContain("color: var(--accent-ink)");
    expect(token).toContain("font-weight: var(--t-weight-medium)");
    expect(token).not.toMatch(/(?:^|[;\s])(?:background(?:-color)?|padding|border-radius|box-shadow):/);
    // A token's mark never ends a line without its name, and the name still wraps with the sentence.
    expect(token).toContain("text-wrap-mode: nowrap");
    expect(bodiesFor(".msg-token-name").join(" ")).toContain("text-wrap-mode: wrap");
    expect(bodiesFor(".ch-element").join(" ")).toContain("--chip-ink: var(--accent-ink)");
    const variants = RULES.flatMap((rule) => rule.selectors.map((sel) => ({ sel, body: rule.body })))
      .filter(({ sel }) => /^\.msg-token\[/.test(sel))
      .filter(({ body }) => /(?:^|[;\s])(?:background(?:-color)?|color):/.test(body))
      .map(({ sel }) => sel);
    expect(variants).toEqual(['.msg-token[data-kind="mention"]']);
    const sentSkill = bodiesFor('.msg-token[data-kind="mention"]').join(" ");
    expect(sentSkill).not.toMatch(/(?:^|[;\s])background(?:-color)?:/);
    expect(sentSkill).toContain("color: var(--skill-ink, var(--accent-ink))");
    expect(bodiesFor(".ch-mention").join(" ")).toContain("--chip-ink: var(--skill-ink, var(--accent-ink))");
  });

  it("a token's mark stands one spacing step from its name, a teammate's own icon and a session link's alike", () => {
    /* The owner, 12-29: the mark sat "very, very close" to the name. One step from the spacing scale for
       every mark, so a session link, a skill and a teammate read alike. THE mutants: a written number
       back on the mark, or a teammate's sigil left at the width of its `@`, which is the jammed gap. */
    expect(bodiesFor(".msg-token-mark").join(" ")).toContain("margin-right: var(--sp-1-5)");
    const sigil = bodiesFor(".msg-token-sigil").join(" ");
    expect(sigil).toContain("width: 14px");
    expect(sigil).toContain("margin-right: var(--sp-1-5)");
    // The mark is the teammate's own picture, not the generic glyph masked in the token's ink.
    const mark = bodiesFor(".msg-token-sigil::before").join(" ");
    expect(mark).toContain("background: var(--teammate-mark) center / 14px no-repeat");
    expect(mark).not.toContain("mask");
  });

  it("your own message lays out as markdown, not as the pre-wrapped text it once was", () => {
    // marked writes a newline between blocks; kept, every quote and list would open with a blank line.
    expect(bodiesFor(".msg-user.md").join(" ")).toContain("white-space: normal");
  });

  it("a token that opens something underlines its name on the hover and exit rungs, and one that opens nothing does not", () => {
    /* The underline grows in rather than arriving (the owner, 12-05: "very quick and snappy, not
       instant"), and leaves faster than it came, as every exit does. It is keyed to a token that is a
       link: one with no target has no underline to offer. THE mutants: an instant underline, a
       duration written as a number, or the underline on every token. */
    const name = bodiesFor(":is(.msg-token-name, .md-file-name)").join(" ");
    expect(name).toContain("background: linear-gradient(currentColor, currentColor) no-repeat 0 calc(100% - 1px) / 0 1px");
    expect(name).toContain("transition: background-size var(--dur-exit) var(--ease-out)");
    const lit = ':is(a.msg-token, .msg-token[role="link"], .md .md-file):is(:hover, :focus-visible) :is(.msg-token-name, .md-file-name)';
    expect(bodiesFor(lit).join(" ")).toContain("background-size: 100% 1px");
    expect(bodiesFor(lit).join(" ")).toContain("transition-duration: var(--dur-hover)");
    const underlined = RULES.flatMap((rule) => rule.selectors.filter(() => /background-size: 100%/.test(rule.body)))
      .filter((sel) => /msg-token/.test(sel));
    expect(underlined).toEqual([lit]);
  });

  /* The chip GROUP is gone. The session mode moved into the "+" menu, and a group of one segment was
     nine seam rules that could never fire plus a squared corner and a hairline ring no other chip in
     the row wore. These three pin what replaced it, including the two things whose removal would be
     silent: the card's own mode tint, and the mode having somewhere to be read at all. */
  it("the permission chip is an ordinary chip, not a segment — nothing groups it any more", () => {
    // The mutant is a re-introduced wrapper: any `.chip-group` rule at all means the squared seam,
    // the inside-out focus ring and the overlay hairline are back on a control that has no neighbour.
    expect(css).not.toContain("chip-group");
    // It keeps the radius and the corner every other chip in the row has, from the chips' own base
    // rather than from a group that owned the shape on its behalf.
    const chip = bodiesFor(".chip-base").join(" ");
    expect(chip).toContain("border-radius: var(--r-sm)");
    expect(chip).toContain("corner-shape: var(--corner-sm)");
  });

  /* The one thing the mode's move could break invisibly. With the chip gone, the card's tint is the
     only place a running session says it is in Plan or Ask — remove these and the mode becomes
     something you can only discover by opening a menu. */
  it("the prompter card still carries its own mode tint, which is now the mode's only ambient signal", () => {
    // Ask blue, Plan orange, Goal green (the owner, 12-04).
    expect(bodiesFor('.composer[data-mode="ask"]').join(" ")).toContain("--accent");
    expect(bodiesFor('.composer[data-mode="plan"]').join(" ")).toContain("--orange");
    expect(bodiesFor('.composer[data-mode="goal"]').join(" ")).toContain("--green");
    // And the "+" menu's Mode section names it in words, which is where BUILD — the untinted default
    // — is read, with each mode's mark in the tone the card wears for it.
    expect(bodiesFor('.mode-mark[data-mode="plan"]').join(" ")).toContain("var(--orange)");
    expect(bodiesFor('.mode-mark[data-mode="ask"]').join(" ")).toContain("var(--accent)");
    expect(bodiesFor('.mode-mark[data-mode="goal"]').join(" ")).toContain("var(--green)");
  });

  it("a hovered chip swaps its mark for its ×, and gains no fill and no underline", () => {
    /* At rest a chip has no fill (the owner, 12-04), and a hover does not give it one: what a hover
       announces is the ×, in the mark's own place. An underline is the web's "this is a hyperlink",
       and the pointer is over a mirror that takes no clicks. THE mutants: an underline or a fill back
       on a hovered run. */
    const hot = RULES.filter((r) => r.selectors.some((sel) => sel.includes(".ch-") && sel.includes("[data-hot]")));
    expect(hot.length).toBeGreaterThan(0);
    for (const r of hot) expect(r.body, r.selectors.join(", ")).not.toMatch(/text-decoration|--chip-fill|background/);
    expect(bodiesFor(".ch-element").join(" ")).toContain("--chip-fill: transparent");
    // …and the mark gives its slot to the × at once, the way a hover arrives, rather than both
    // drawing in one place — and comes back on the shared swap's rung, not a copy of it.
    const mark = bodiesFor(":is(.ch-mention, .ch-mention-stale, .ch-element, .ch-slash)[data-hot] .chip-mark").join(" ");
    for (const decl of ["opacity: 0", "transition-duration: 0s"]) expect(mark).toContain(decl);
    expect(RULES.find((r) => r.selectors.includes(".icon-swap > *"))!.selectors).toContain(".chip-sigil > .chip-mark");
  });

  it("a command's mark starts where the text does — in an indent both layers share, never in the padding", () => {
    /* after-chips-light.png: `/goal`'s mark hung from the slash's right edge out into the box's inset,
       10px left of the wrapped line under it and nearly on the card's edge. The mark now sits in a
       first-line indent, anchored to the line's start. THE mutants: the mark anchored from the slash's
       right edge again, an indent on one layer alone (the first line slides off the caret), or a
       mark pulled left past its sigil by any other means. */
    expect(bodiesFor(".ch-slash").join(" ")).toContain("--chip-mark-x: calc(-1 * var(--command-indent))");
    expect(bodiesFor(".composer-editor[data-opens-command] > :is(.composer-highlight, .composer-input)").join(" "))
      .toContain("text-indent: var(--command-indent)");
    for (const { selectors, body } of RULES) {
      // A chip's name is a box of its own, and takes no indent from the line it is in.
      if (/text-indent/.test(body) && !/text-indent: 0(;|$)/.test(body)) expect(selectors, body).toEqual([selectors[0]!.includes(".composer-rich")
        // The rich box's lines are blocks: its first line takes the same indent, unless a chip opens
        // it, whose mark is its own.
        ? ".composer-editor[data-opens-command] .composer-rich > .cr-line:first-child:not(.cr-lead-chip)"
        : ".composer-editor[data-opens-command] > :is(.composer-highlight, .composer-input)"]);
      if (selectors.some((sel) => /chip-mark|\.ch-/.test(sel))) {
        expect(body, selectors.join(", ")).not.toMatch(/(^|;)\s*(right|margin(-left)?|translate|transform):\s*-/);
        expect(body, selectors.join(", ")).not.toMatch(/(^|;)\s*right:|--chip-mark-end/);
        for (const [, x] of body.matchAll(/--chip-mark-x:\s*([^;]+)/g)) expect(x === "calc(-1 * var(--command-indent))" || !x!.trim().startsWith("-"), x).toBe(true);
      }
    }
  });

  it("a chip's sigil is never an atomic inline — the mirror may not wrap where the textarea cannot", () => {
    /* An inline-block is an atomic inline, and the line breaker may break on either side of one. The
       textarea reads `@mac` as one word and moves it to the next line whole; a mirror whose `@` was an
       inline-block broke after it, and from there every painted glyph sat a line off the caret. The
       mark only needs a positioned box to hang from, and an inline one is that. */
    const body = bodiesFor(".chip-sigil").join(" ");
    expect(body).toContain("position: relative");
    expect(body).not.toMatch(/display:\s*inline-(block|flex|grid)/);
    /* …and the line may not break after the out-of-flow mark either, which Chromium allows. The
       sigil and the name's first glyph are held together by wrap mode alone — `white-space: nowrap`
       would also collapse the spaces a hand-typed label holds, and the mirror would come up short. */
    const lead = bodiesFor(".chip-lead").join(" ");
    expect(lead).toContain("text-wrap-mode: nowrap");
    expect(lead).not.toContain("white-space");
  });

  it("a chip selected whole lights in its own shape, and the textarea's square selection steps aside", () => {
    /* 14-prompter-element-chip-and-full-access.png: the "square thing" was the textarea's own
       selection rectangle, drawn over the chip a click had just selected. For exactly that range the
       textarea's selection goes transparent and the chip draws its selected state instead.
       THE mutant: drop the transparent selection, which puts the rectangle back over the pill. */
    expect(bodiesFor(".composer-input[data-chip-selected]::selection").join(" ")).toContain("background: transparent");
    const selected = bodiesFor(".composer-editor:focus-within :is(.ch-mention, .ch-mention-stale, .ch-element, .ch-slash)[data-selected]").join(" ");
    expect(selected).toContain("--chip-fill: color-mix(in oklab, var(--chip-tint), var(--chip-tone)");
    expect(selected).toContain("--chip-ink: var(--ink)");
  });

  it("the prompter's column gives up MORE width than the zoom already takes", () => {
    /* ⌘− scales every px, so a px column keeps the same share of the window at every zoom — zooming
       out to fit more of the work on screen bought nothing back from the prompter. Multiplying by
       the factor is what makes it give ground: at 80% the column is 80% of 576px on screen rather
       than of 720. THE MUTANT is a bare `720px`, which is what this was and which looks correct in
       every screenshot taken at 100%.

       The floor is a reading measure (480px of 15px text ≈ 55 characters) and the ceiling is today's
       number, so zoom IN is unchanged. `--zoom` must be registered with an initial value: unset and
       unregistered, the calc is invalid at computed-value time and the column has no width at all in
       a renderer with no preload bridge. */
    const root = bodiesFor(":root").join(" ");
    expect(root).toContain("--prompter-w: clamp(480px, calc(720px * var(--zoom, 1)), 720px)");
    const registered = RULES.some((r) => r.selectors.some((sel) => /@property\s+--zoom/.test(sel)));
    expect(registered, "--zoom needs an @property with an initial value").toBe(true);
    expect(bodiesFor("@property --zoom").join(" ")).toContain("initial-value: 1");
  });

  it("the prompter sizes itself to its draft up to one cap, and both ends of the draft dissolve at it", () => {
    /* The textarea grows by `field-sizing: content` and stops at its max-height: one number, in the
       stylesheet. It used to be measured in JS on every keystroke — a forced style and layout pass in
       the input event (about 5 ms a key) — against a constant that had to agree with this one. THE
       mutant: the sizing gone, which leaves a one-row box that scrolls from the first wrapped line.
       Not for the placeholder: sized to it, a long one would wrap the empty box onto a second row.

       The mask is what makes the cap survivable: past it the draft scrolls, and a hard edge put half
       a line against the attachment chips above and the model row below. Its stops are the text
       box's own padding, so a draft that fits is never touched. */
    const input = bodiesFor(".composer-input").join(" ");
    expect(input).toContain("field-sizing: content");
    expect(input).toContain("max-height: 186px");
    expect(bodiesFor(".composer-input:placeholder-shown").join(" ")).toContain("field-sizing: fixed");
    const editor = bodiesFor(".composer-editor").join(" ");
    expect(editor).toContain("mask-image: linear-gradient(to bottom, transparent 0, #000 14px");
    // The top stop equals the text box's top padding, or the fade eats the first line while it fits.
    expect(input).toContain("padding: 14px 16px 10px");
  });

  it("the prompter's text is set at the medium rung, on the box both layers inherit from", () => {
    /* Asked for by name: medium, not regular, inside the prompter. It goes on `.composer-editor` and
       on neither layer under it, because the mirror's glyphs have to sit exactly under the textarea's
       caret — THE mutant is the weight on the mirror alone (or the textarea alone), which paints
       every run a few pixels off the caret by the end of a line. Through the ladder, never a literal,
       so the font-weight preference still reaches it. */
    const editor = bodiesFor(".composer-editor").join(" ");
    expect(editor).toContain("font-size: var(--t-read)");
    expect(editor).toContain("line-height: calc(var(--t-read-line) + 1em * var(--lh-shift))");
    expect(editor).toContain("font-weight: var(--t-weight-medium)");
    for (const layer of [".composer-highlight", ".composer-input", ".composer-hint"]) {
      const body = bodiesFor(layer).join(" ");
      expect(body, layer).toContain("font: inherit");
      expect(body, layer).not.toContain("font-weight");
    }
  });

  it("the prompter's popover lists dissolve at their ends, inside a surface that does not", () => {
    /* 15-skills-popover-cutoff.png: the skill list's last row was cut by its footer. Each list is the
       SCROLLER, so the mask fades rows into the field and the footer while the card keeps its fill
       and corner; its scroll-padding is the band's own depth, so a row brought into view by the
       keyboard lands clear of the band rather than half inside it. */
    for (const list of [".skill-picker-list", ".mention-list"]) {
      const body = bodiesFor(list).join(" ");
      expect(body, list).toMatch(/overflow-y: auto/);
      const depth = /--fade-h: (\d+)px/.exec(body)?.[1];
      expect(depth, list).toBeDefined();
      expect(body, list).toContain(`--fade-top-h: ${depth}px`);
      expect(body, list).toContain(`scroll-padding-block: ${depth}px`);
    }
    // THE mutant: the scroller back on the surface — the mask would take the card's own edge with it.
    const surface = bodiesFor(".mention-picker").join(" ");
    expect(surface).toContain("overflow: hidden");
    expect(surface).not.toMatch(/overflow-y: auto/);
  });

  it("the Agents tab's Show older reads as a link: the quiet ink, and a list's band rather than the transcript's", () => {
    // It sits last in the sub-agent list, under the end band whenever the list stops short of its end.
    const scroll = bodiesFor(".subagents-scroll").join(" ");
    const depth = /--fade-h: (\d+)px/.exec(scroll)?.[1];
    expect(Number(depth)).toBeLessThanOrEqual(28);
    expect(scroll).toContain(`--fade-top-h: ${depth}px`);
    expect(scroll).toContain(`scroll-padding-block: ${depth}px`);
    // The sidebar's Show all wears the same class; its ink is the readable quiet one, never --ink-3.
    expect(bodiesFor(".agents-more").join(" ")).toContain("color: var(--ink-2)");
  });

  it("the `/` picker is the `@` picker's surface at the `@` picker's width", () => {
    // At 320px against the mention picker's 420, five of the nine command hints ended in "…".
    expect(RULES.filter((r) => r.selectors.some((s) => s.includes(".slash-picker")) && /(^|[;\s])width:/.test(r.body))).toEqual([]);
  });

  it("a held model picker's list keeps its floor as a preference, so at the box's cap the card stays inside it", () => {
    /* The floor was a min-height on the list, which a box at its cap could not give: the account
       section's sign-in panel ran 46px past the bottom of the card (#1105). As a flex basis the list
       starts from the floor and shrinks under it only when the box has nowhere left to grow. */
    const wrap = bodiesFor(".model-picker[data-held] .mp-list-wrap").join(" ");
    expect(wrap).toMatch(/flex: 1 1 var\(--mp-floor, 0px\)/);
    expect(wrap).not.toMatch(/min-height: var\(--mp-floor/);
    expect(bodiesFor(".mp-list-wrap").join(" ")).toMatch(/min-height: 0/);
  });

  it("the prompter's four pickers take one width and one row height, from one pair of tokens", () => {
    // "+" was 364px with 30px rows, the model list 372, `@` 420 and `/` 320 — four widths and two row
    // heights for one kind of list opened from one row of controls.
    expect(tokensCss).toMatch(/--picker-w: min\(420px,/);
    expect(tokensCss).toMatch(/--picker-row-h: 32px;/);
    const surfaces = [".mention-picker", ".model-picker", ".plus-menu"];
    for (const sel of surfaces) {
      const widths = RULES.filter((r) => r.selectors.includes(sel)).flatMap((r) => r.body.match(/(?:^|[;\s])(?:min-|max-)?width: [^;]+/g) ?? []);
      // 10-model-picker draws the model menu 360 wide: it holds search, rows, effort and two switches.
      expect(widths.map((w) => w.trim()), sel).toEqual([sel === ".model-picker" ? "width: 360px" : "width: var(--picker-w)"]);
    }
    // The slash list has no width of its own (it is a `.mention-picker`), checked above.
    const rowHeight = (sel: string) => bodiesFor(sel).join(" ").match(/(?:^|[;\s])(min-height|height): ([^;]+)/)?.[2]?.trim();
    expect(rowHeight(".list-row")).toBe("var(--h-md)");
    expect(rowHeight(".mention-row")).toBeUndefined(); // a ListRow, so the row's own height
    expect(rowHeight(".mp-row")).toBe("var(--picker-row-h)");
    expect(rowHeight('.plus-menu [role^="menuitem"]')).toBe("var(--picker-row-h)");
    // A row with vertical padding on top of the token would be taller than it, so none has any.
    expect(bodiesFor(".list-row").join(" ")).toMatch(/padding: 0 10px/);
    expect(bodiesFor('.plus-menu [role^="menuitem"]').join(" ")).toMatch(/padding-block: 0/);
    // The skill row is two lines tall, so its corner is worked out from a one-line row's height; at its
    // own 53px it came out a pill beside the model row (#528).
    expect(bodiesFor(".skill-picker-row").join(" ")).toMatch(/--btn-h: var\(--picker-row-h\)/);
  });

  it("a key is drawn one way: a card's chords and footer keys wear the menus' key chip", () => {
    // The permission card's ⏎ / ⇧⏎ / ⌘⌫ were bare 11px glyphs at 2.5–3.4:1 while every menu drew a
    // filled chip in secondary ink.
    const skin = RULES.find((r) => r.selectors.includes(".menu-kbd") && /background:/.test(r.body))!;
    expect(skin.body).toContain("background: var(--fill-3)");
    expect(skin.body).toContain("color: var(--ink-2)");
    for (const sel of [".permission-num", ".permission-option-kbd", ".permission-hints kbd", ".question-hints kbd"]) {
      expect(skin.selectors, sel).toContain(sel);
      // …and nothing later paints that chip in the hint tier or draws a ring round it instead.
      for (const body of bodiesFor(sel)) expect(body, sel).not.toMatch(/--ink-3|--ink-3|border:|box-shadow:/);
    }
  });

  it("a tool row's server name ends in an ellipsis, never in half a glyph", () => {
    // "Reali" in a 280px pane: `flex: none` inside an `overflow: hidden` row with no ellipsis.
    const server = bodiesFor(".tool-server").join(" ");
    expect(server).toContain("text-overflow: ellipsis");
    expect(server).toContain("overflow: hidden");
    expect(server).toContain("min-width: 0");
    expect(server).not.toMatch(/flex: none/);
  });

  it("an app-level page is the BOTTOM of the overlay stack, not the top", () => {
    /* THE BUG this pins, which was four bugs wearing one number: the page overlay sat at z-index 200,
       above every floating surface in the app. Quick chat opened behind Settings, ⌘K opened behind
       it, a sheet raised from a page landed under the page that raised it, and a menu portalled out
       of a page's own body was painted over by that page. A page is a screen — it covers the pane
       host and yields to everything that floats over a screen. */
    const rung = (sel: string) => zIndexOf(bodiesFor(sel).join(" "), tokensCss);
    const page = rung(".page-overlay");
    expect(page).toBeGreaterThan(rung(".session-usage-panel")); // …and over the tallest thing in a pane
    for (const above of [".sheet-backdrop", ".palette-backdrop", ".spaces-backdrop", ".media-viewer", ".quick-chat", ".popover"]) {
      expect(rung(above), `${above} must float over a page`).toBeGreaterThan(page);
    }
  });

  it("the highlight mirror matches the textarea's text metrics exactly", () => {
    const mirror = bodiesFor(".composer-highlight").join(" ");
    const input = bodiesFor(".composer-input").join(" ");
    for (const decl of ["font: inherit", "padding: 14px 16px 10px"]) {
      expect(mirror, decl).toContain(decl);
      expect(input, decl).toContain(decl);
    }
    // The UA's own textarea wrapping, restated — the mirror is a <div> and gets neither by default.
    expect(mirror).toContain("white-space: pre-wrap");
    expect(mirror).toContain("overflow-wrap: break-word");
    // Out of the flow, and never in the way of the pointer: the textarea owns both.
    expect(mirror).toContain("position: absolute");
    expect(mirror).toContain("pointer-events: none");
    // The glyphs belong to the mirror. `color` alone is not enough to hide the textarea's own.
    expect(input).toContain("-webkit-text-fill-color: transparent");
    // Selected text too, or the UA's selection foreground paints the hidden glyphs back over the mirror.
    expect(bodiesFor(".composer-input::selection").join(" ")).toContain("-webkit-text-fill-color: transparent");
    // ...but the placeholder shows in exactly the state the mirror is empty, so it opts back in.
    expect(bodiesFor(".composer-input::placeholder").join(" ")).toContain("-webkit-text-fill-color: var(--composer-placeholder-ink, var(--ink-3))");
    // A classic scrollbar would take width from the textarea's text box and not from the mirror's.
    expect(input).toContain("scrollbar-width: none");
  });

  /* The suggested prompt stands in for the placeholder, so it inherits the placeholder's constraint:
     it occupies the same text box, in a box that is exactly one row tall while it shows. A wrap here
     would push the sentence past the empty prompter's height and be clipped mid-line. */
  it("the prompt hint sits in the input's own text box, on one line", () => {
    const body = bodiesFor(".composer-hint").join(" ");
    const input = bodiesFor(".composer-input").join(" ");
    for (const decl of ["font: inherit", "padding: 14px 16px 10px"]) {
      expect(body, decl).toContain(decl);
      expect(input, decl).toContain(decl);
    }
    // Out of the flow (it must not enter the textarea's autogrow measurement) and click-through: a
    // click on the hint has to place the caret in the textarea underneath, not land on a dead div.
    expect(body).toContain("position: absolute");
    expect(body).toContain("pointer-events: none");
    // One line, ellipsized — never a second row the empty box has no height for.
    expect(bodiesFor(".composer-hint-text").join(" ")).toContain("white-space: nowrap");
    expect(bodiesFor(".composer-hint-text").join(" ")).toContain("text-overflow: ellipsis");
  });

  it("the control row's left group never yields — the permission mode stays on the row at any width", () => {
    const body = bodiesFor(".composer-opts").join(" ");
    expect(body).toContain("flex-wrap: nowrap");
    // THE mutant: the group shrinking and clipping again, which is how "Full access" vanished from
    // narrow panes (it folded into the model menu when the clip was measured).
    expect(body).toContain("flex: none");
    expect(body).not.toContain("overflow: hidden");
    expect(bodiesFor(".composer-opts > *").join(" ")).toContain("flex: none");
    // What gives instead is the model chip, whose name ellipsizes beside its harness's mark.
    expect(bodiesFor(".composer-actions").join(" ")).toContain("min-width: 0");
    expect(bodiesFor(".composer-actions > .model-chip").join(" ")).toContain("flex: 0 1 auto");
    // Narrow, the mode trades its long word for its short one; nothing anywhere hides the chip itself.
    expect(blockAfter("@container (max-width: 380px)")).toMatch(/\.perm-long \{[^}]*display: none/);
    expect(blockAfter("@container (max-width: 380px)")).toMatch(/\.perm-short \{[^}]*display: inline/);
    // …and the model chip's level goes before the mode's word does: a wider breakpoint.
    expect(blockAfter("@container (max-width: 440px)")).toMatch(/\.model-chip :is\(\.chip-effort, \.chip-fast\) \{[^}]*display: none/);
    const hidesChip = RULES.filter((r) => /display: none/.test(r.body) && r.selectors.some((sel) => sel.includes("composer-opts") && !sel.includes("perm-long")));
    expect(hidesChip).toEqual([]);
  });
});

describe("Plan 9 W1 — the BUI bridge", () => {
  const tokens = readTokens();

  it("the foundation imports Tailwind v4 and keys dark on Realm's data-mode", () => {
    expect(tokens).toContain('@import "tailwindcss"');
    // BUI ships `@custom-variant dark (.dark)`; Realm's theme mechanism stamps data-mode instead.
    expect(tokens).toMatch(/@custom-variant dark[^;]*data-mode="dark"/);
    // Dark is the primary palette: the base :root block carries the dark surface ramp…
    expect(tokens).toMatch(/:root \{[^}]*--prompter-ground: oklch\(0\.26 0\.006 271\.191\)/);
    // …and BUI's light-first values live under the light mode attribute.
    expect(tokens).toMatch(/:root\[data-mode="light"\] \{[^}]*--prompter-ground: oklch\(1 0 0\)/);
  });

  it("every legacy --rl-* colour token resolves to a canonical colour — the app can never be half-themed", () => {
    const root = tokens;
    for (const [token, source] of [
      ["--rl-accent", "var(--accent)"],
      ["--rl-frame", "var(--page)"],
      ["--rl-panel", "var(--canvas)"],
      ["--rl-raised", "var(--fill-1)"],
      ["--rl-line", "var(--line)"],
      ["--rl-line-strong", "var(--line-strong)"],
      ["--rl-divider", "var(--line)"],
      ["--rl-divider-hover", "var(--line-strong)"],
      ["--rl-hairline", "var(--line)"],
      ["--rl-text-bright", "var(--ink)"],
      ["--rl-text-dim", "var(--ink-2)"],
      ["--rl-text-faint", "var(--ink-3)"],
      ["--rl-danger", "var(--red)"],
      ["--rl-success", "var(--green)"],
      ["--rl-warning", "var(--orange)"],
      ["--rl-edge", "var(--shadow-hairline)"],
    ] as const) expect(root, token).toContain(`${token}: ${source}`);
  });

  it("no decorative border is a full pixel — structure is drawn at the hairline", () => {
    /* Sixty-nine rules drew their separators and outlines at 1px. Against a 0.5px hairline that is
       twice the weight, and the app read as ruled — a mesh of lines around every menu, row and
       field. They are all `var(--hairline-w)` now, in the same colours: still there, half as loud.

       Deliberately scoped to the LINE ramp. A border in an accent, a danger or a warning colour is
       carrying state rather than structure, and thinning one of those weakens a signal. */
    const heavy = RULES
      .filter((r) => /border(?:-top|-bottom|-left|-right)?:\s*1px solid var\(--(?:rl-)?(?:line|line-strong|hairline)\)/.test(r.body))
      .flatMap((r) => r.selectors)
      // The edge of a viewer's well (approved mockup 34): the rim of a picture, not a row separator.
      .filter((sel) => sel !== ".machine-screen::after");
    expect([...new Set(heavy)].sort(), "draw it at var(--hairline-w), or say why it is structural").toEqual([]);
  });

  it("limits backdrop filters to approved surfaces", () => {
    /* The owner, 11-04: "I don't want this liquid glass like nav background anywhere else in the app".
       A backdrop-filter is how a translucent slab gets made. A menu, a sheet, a card or a button that
       wants depth gets a plain surface and its shadow instead. The edge blur was the one other
       exception, as two backdrop-filtered bands, until it was measured doubling every line under a
       bar (11-18); it is a filter on the scroller now (below). */
    const filtering = RULES.filter((r) => /(^|;|\s)(-webkit-)?backdrop-filter:\s*(?!\s*none)/.test(r.body)).flatMap(partsOf);
    /* One named exception (the owner, 11-17): over a picture the prompter and its tabs blur the
       picture itself, so they keep its colour rather than wearing a theme grey on it. Those rules
       are scoped to a pane with a picture, read the one token, and paint no fill of their own. The
       model picker opened over a picture stands on it the same way (11-18). */
    const overPicture = (sel: string) => sel.startsWith(":root .session-pane:has(> .hero-backdrop) ") || sel === ".model-picker[data-over-picture]"
      // The viewer's turn card and zoom bar float over the file on show (30-image-viewer).
      || sel === ".answer-band" || sel === ".media-viewer-tools";
    /* What's new's scrim blurs the session behind it by 3px, as the approved 56 mockup draws it. */
    const whatsNewScrim = (sel: string) => sel === ".sheet-backdrop.wn-backdrop";
    const library = new Set([
      ".library-items .ft.thumb .play", ".library-items .gi .glass-more",
      ".library-items .pv .play", ".library-items .pv .dur",
      // 31-documents-pane: the PDF's page and zoom bar floats over the pages as a glass bar.
      ".pdf-glassbar",
      // The glass bar over a device's picture while its touch and keyboard connect (approved mockup 33).
      ".sim-hint-live",
    ]);
    // The seek time over a video's own picture (32-video-pane): glass because the picture is behind it.
    const overVideo = new Set([".video-scrub-hover"]);
    // What stacks over the prompter takes the card's own blur (the owner, 12-21).
    const wait = new Set(['.composer-dock[data-layout="lifted"] .prompter-stack']);
    // The ready step's prompter over the artwork. The setup panel and its pill are opaque (12-05).
    const onboardingArt = new Set([".session-pane[data-onboarding-ready] .composer"]);
    // The card that stands in the prompter's place while its agent cannot run wears the prompter's face.
    const prompterFace = ':is(.composer, .composer-status, .install-card)';
    const prompter = new Set([`:root:root .session-pane .composer-dock[data-layout="lifted"] ${prompterFace}`]);
    const prompterPicture = (sel: string) => sel.includes(":has(> .hero-backdrop)") && (
      sel.includes('[data-layout="lifted"]') || sel.endsWith(" .composer-status")
    );
    const transcript = [
      ":root .session-pane .transcript-col :is(.md-code, .edit-summary)",
      ":is(.subagent-view, .transcript-col) .tool-body",
    ];
    for (const sel of transcript) expect(bodiesFor(sel).join(" "), sel).toContain("backdrop-filter: var(--tx-blur)");
    const unscoped = filtering.filter((sel) =>
      !overPicture(sel) && !overVideo.has(sel) && !whatsNewScrim(sel) && !library.has(sel) && !prompter.has(sel) && !prompterPicture(sel) &&
      !onboardingArt.has(sel) && !wait.has(sel) && !transcript.includes(sel));
    expect([...new Set(unscoped)].sort()).toEqual([]);
    for (const sel of prompter) {
      expect(RULES.find((r) => partsOf(r).includes(sel))?.body, sel).toContain("backdrop-filter: var(--composer-picture-blur, var(--composer-blur))");
    }
    for (const rule of RULES.filter((r) => !partsOf(r).some((sel) => overPicture(sel) || prompter.has(sel)) && partsOf(r).some(prompterPicture) && /backdrop-filter:/.test(r.body))) {
      expect(rule.body).toContain("backdrop-filter: var(--composer-picture-blur)");
    }
    const picture = RULES.filter((r) => partsOf(r).some(overPicture) && /backdrop-filter:\s*var\(/.test(r.body));
    expect(picture.length).toBeGreaterThanOrEqual(2);
    for (const r of picture) {
      expect(r.body).toMatch(/backdrop-filter: var\(--picture-ground\)/);
      expect(r.body).not.toMatch(/background(?!:\s*none)/);
    }
    /* The edge blur replaces what the scroller paints with a blurred copy of it, as a filter named
       by the script, and paints nothing of its own. No band is left over the content. */
    expect(RULES.flatMap((r) => r.selectors).filter((sel) => sel.includes(".edge-blur"))).toEqual([]);
    for (const sel of [".transcript", ".page-scroll > .page-content"]) {
      expect(bodiesFor(sel).join(" "), sel).toContain("filter: var(--edge-blur, none)");
      expect(bodiesFor(sel).join(" "), sel).not.toMatch(/background|backdrop-filter/);
    }
    /* The scroller's parent stays a backdrop root, so a backdrop filter over the content (the
       picture blur) takes the content and never the window ground: over a translucent pane
       a blur that reached the ground laid a grey stripe with a step at its end (measured). */
    for (const sel of [".transcript-wrap", ".page-scroll"]) expect(bodiesFor(sel).join(" "), sel).toMatch(/opacity: 0\.99/);
    // And nothing in a component sets one inline where the stylesheet cannot see it.
    const inline: string[] = [];
    const walk = (dir: string) => {
      for (const name of readdirSync(dir)) {
        const file = join(dir, name);
        if (statSync(file).isDirectory()) walk(file);
        else if (/\.tsx?$/.test(name) && !/\.test\.tsx?$/.test(name) && /backdropFilter|backdrop-filter/.test(readFileSync(file, "utf8"))) inline.push(file);
      }
    };
    walk(repoFile("apps/desktop/src/renderer/src"));
    expect(inline).toEqual([]);
  });

  it("uses the type ladder for desktop font sizes and shorthands", () => {
    const size = String.raw`var\(--t-(?:micro|meta|small|body|read|title-s|title|display)\)`;
    const line = String.raw`var\(--t-(?:micro|meta|small|body|read|title-s|title|display)-line\)`;
    const weight = String.raw`var\(--t-weight-(?:regular|medium|semibold)\)`;
    const font = new RegExp(String.raw`^${weight} ${size}/${line} var\(--font-(?:ui|content|mono)\)$`);
    const sizeToken = new RegExp(`^${size}$`);
    const approvedFonts = new Map([
      [".tool-command-input", "400 12.5px/18px var(--font-mono)"],
      // The approved documents pane (31-documents-pane .doc): inline code and a fence in the column.
      [".documents-rich-surface code", "500 13px/1 var(--font-mono)"],
      [".documents-rich-surface pre", "400 13px/20px var(--font-mono)"],
      [".documents-rich-surface .md-code pre", "400 13px/20px var(--font-mono)"],
      [".tool-diff", "400 12px/20px var(--font-mono)"],
      [".tool-hit", "400 12px/18px var(--font-mono)"],
      [".library-items .who .mk", "600 9px/1 var(--font-ui)"],
      [".library-items .pv .dur", "500 11px/1 var(--font-ui)"],
      [".library-items .pv-guide .q b", "600 10px/13px var(--font-ui)"],
      [".library-items .pv-guide .q span", "500 8px/1 var(--font-ui)"],
      [".session-pane .transcript-col .msg-assistant p code:not(.md-file, .md-path)",
        "500 calc(12.5px * var(--code-text-scale, 1))/var(--t-body-line) var(--font-mono)"],
    ]);
    const relativeSizes = new Map([
      [".md-cite", "0.6em"],
      [".md a[data-footnote-ref]", "0.6em"],
      // The approved docs-library mockup leaves Filter and Sort on the browser's own button size.
      [".docs-lib .search-action", "13.3333px"],
    ]);
    const violations = RULES.flatMap(({ body, selectors }) =>
      [...body.matchAll(/(?:^|;)\s*(font-size|font)\s*:\s*([^;]+)/g)].flatMap(([, property, value]) => {
        const type = value!.trim();
        if (type === "inherit") return [];
        if (property === "font" ? font.test(type) : sizeToken.test(type)) return [];
        return selectors.filter((selector) =>
          property === "font" ? approvedFonts.get(selector) !== type : (
            relativeSizes.get(selector) !== type &&
            !([".textLayer > :not(.markedContent, .pdf-hit)", ".textLayer .markedContent span:not(.markedContent, .pdf-hit)"].includes(selector) && type === "calc(var(--text-scale-factor) * var(--font-height))")
          )).map((selector) => `${selector} { ${property}: ${type} }`);
      }),
    );
    expect(violations).toEqual([]);
  });

  it("no label is set in tracked capitals — a section is named in sentence case", () => {
    /* design.md rejects all-caps tracked eyebrows, and nineteen rules wore them: the palette's
       sections, the model picker's groups, table heads, kind tags. A quiet sentence-case label at the
       caption rung names a section as clearly and does not shout over the rows it heads. Uppercase
       also hid raw source strings — an import row printed its "space-folder" enum for months because
       the transform made it look like a label. One exception, typography rather than taste: a file
       extension on an attachment tile ("PDF"), which is an acronym in any case. */
    const caps = RULES.filter((r) => /text-transform:\s*uppercase/.test(r.body)).flatMap((r) => r.selectors);
    expect(caps).toEqual([".attach-ext"]);
  });

  it("uses three type weights and applies the preference as a shared offset", () => {
    for (const [rung, weight] of [["regular", "body"], ["medium", "label"], ["semibold", "title"]] as const) {
      expect(tokensCss).toContain(`--t-weight-${rung}: calc(var(--w-${weight}) + var(--fw-shift));`);
    }
    expect(tokensCss).toContain("--fw-shift: 0;");
    const off = RULES.filter(({ selectors }) => !selectors.every((selector) => selector === "@font-face"))
      .flatMap(({ body, selectors }) => [...body.matchAll(/(?:^|;)\s*font-weight\s*:\s*([^;]+)/g)]
        .filter(([, value]) => !/^(?:inherit|var\(--t-weight-(?:regular|medium|semibold)\))$/.test(value!.trim()))
        .map(([, value]) => `${selectors.join(", ")} { font-weight: ${value} }`));
    expect(off).toEqual([]);
  });

  it("hairlines are half-pixel alpha overlays — one device pixel on retina, and no ground they are painted for", () => {
    expect(tokens).toContain("--hairline-w: 0.5px");
    expect(tokens).toMatch(/--shadow-hairline: 0 0 0 var\(--hairline-w\) var\(--line\)/);
    // The border ramp is derived from the overlay ladder, not from a solid grey.
    // One rung softer than tembo's in both faces (border-softness-live.mjs measured the old pair).
    expect(tokens).toContain("--line: rgb(var(--ink-rgb) / 0.08);");
  });

  it("pairs the eight sizes with line boxes and shares three tracking values", () => {
    for (const [rung, size, line] of [
      ["micro", 11, 14], ["meta", 12, 16], ["small", 13, 18], ["body", 14, 20],
      ["read", 15, 24], ["title-s", 18, 24], ["title", 22, 28], ["display", 28, 34],
    ] as const) {
      expect(tokensCss).toContain(`--t-${rung}: ${size}px;`);
      expect(tokensCss).toContain(`--t-${rung}-line: ${line}px;`);
    }
    for (const token of ["title: -0.01em", "body: 0", "micro: 0.01em"]) {
      expect(tokensCss).toContain(`--t-tracking-${token};`);
    }
    expect(tokens).toMatch(/body \{[^}]*letter-spacing: var\(--t-tracking-body\)/);
    expect(bodiesFor("html").join(" ")).toContain("font: var(--t-weight-regular) var(--t-body)/var(--t-body-line) var(--font-ui)");
  });

  it("every custom property the stylesheet reads is one it (or tokens.css) actually defines", () => {
    // The failure this catches is silent and total. `color: var(--rl-text-2)` where `--rl-text-2` was
    // never defined is INVALID AT COMPUTED-VALUE TIME: the declaration does not fall back to the
    // previous rule, it resolves to `inherit` — and `border-radius: var(--rl-radius-sm)` resolves to
    // zero. That is exactly how the documents pane came to render flat text on square corners inside
    // a rounded, ramped app, with nothing anywhere reporting an error.
    const defined = new Set([
      ...[...css.matchAll(/(--[a-z0-9-]+)\s*:/g)].map((m) => m[1]!),
      ...[...tokens.matchAll(/(--[a-z0-9-]+)\s*:/g)].map((m) => m[1]!),
      /* A registered property with an `initial-value` is defined too, and defined more strongly than
         a declaration: it has a type, so it resolves before any rule runs and cannot be invalid at
         computed-value time. `--zoom` is the case — written from `theme/zoom.ts`, and its registration
         is what keeps `--prompter-w` a width in a renderer that never writes it. */
      ...[...css.matchAll(/@property\s+(--[a-z0-9-]+)\s*\{[^}]*initial-value\s*:/g)].map((m) => m[1]!),
      // Defined elsewhere, legitimately: Tailwind's own theme (`@import "tailwindcss"`), the
      // react-datasheet-grid's stylesheet, and the stagger index the
      // suggestion chips set inline in TSX.
      "--i",
      // A fanned-out approval card's place counted back from the front one (ApprovalStack.tsx's
      // `MiniCard`), set inline: the nearest comes out first, by `--stagger` times it.
      "--depth",
      // Where a transcript permission card's fold starts (PendingRequest.tsx): its height as it
      // begins to leave, set inline because the fold runs from a measured height to none.
      "--leave-h",
      // How far that card's foot runs past the prompter's top as it folds (Transcript.tsx's `holdUnder`),
      // set inline because it is measured on the frames the fold runs.
      "--fold-past",
      // The video scrubber's fill (MediaView.tsx): the played fraction, set inline per frame so the
      // track and the knob are one box and cannot drift out of register.
      "--media-progress",
      // A clip's width over its height (VideoPlayer.tsx), set inline once it loads: the viewer fits the player by it.
      "--video-ratio",
      // The height the prompter's row of squares stood at when its last square left (Composer.tsx's
      // AttachmentRow), set inline for the fold to start from.
      "--fold-from",
      // The queue's own height (PrompterStack.tsx), set inline as the sub-agents' list leaves: the tray folds to it.
      "--fold-to",
      // The tour's segment fill (components/whats-new-stages.tsx): how much of a chapter has played, set inline.
      "--progress",
      // A space page's head tile (SpacePage.tsx): the space's colour, set inline beside `color`
      // because the painter cannot read `currentcolor`.
      "--space-tint",
      // A space's tile (SpaceIcon.tsx `SpaceTile`): the size its surface asks for, set inline.
      "--space-tile-size",
      // The video player's volume track, painted from the value the slider holds (VideoPlayer.tsx).
      "--video-volume",
      // A PDF page's scale (PdfView.tsx), set inline per page: pdf.js's text layer sizes every run of
      // text from it, so the selectable text stays over the drawn glyphs at any zoom.
      "--total-scale-factor",
      // The rubber-band's offset (rubber-band.ts): written on the scroller's children per wheel event
      // and per spring frame, and only while the content is past an end.
      "--rubber",
      // The edge blur's filter (components/edge-blur.ts), named on the scroller only while an end
      // is open, because its weights are drawn for the scroller's own size. Used with a none
      // fallback, so a scroller that never receives it is simply unblurred.
      "--edge-blur",
      // The decorative wash's geometry (theme/grain.ts): drawn once per launch per surface and set
      // inline, because a value that is randomised cannot be written in a stylesheet. Every one is
      // used with a fallback, so a surface that never receives them is still a finished surface.
      "--grain-hue", "--grain-x", "--grain-y", "--grain-spread",
      // A theme's skill colour (packages/ui/src/themes.ts, `skillVars`): written on the root only by
      // a theme whose seed states one, and read with the accent as the fallback, so a skill chip under
      // any other theme is the accent chip it always was.
      "--skill", "--skill-ink", "--skill-tint",
      // The slider's filled fraction (SettingsPage's `Slider`): computed from the same min/max/value
      // the input is given and set inline, because a track cannot know its own value from CSS. Used
      // with a 0% fallback, so a slider that never receives it is an empty track rather than a
      // broken one.
      "--fill",
      // Where a point sits on the model picker's effort track (ModelPicker.tsx's `EffortTrack`): the
      // fill, the knob and each dot carry their own fraction of the run, set inline because the
      // number of levels is the model's, not the stylesheet's. Used with a 0 fallback, so a track
      // that never receives it is empty rather than broken.
      "--at",
      // The pane glyph's grid shape (sidebar/ItemList.tsx): how many columns and rows the layout
      // actually has, set inline because the mark is a picture of a tree that changes per item.
      // Both carry a fallback of 1, so a glyph that never receives them is still a single cell.
      "--glyph-cols", "--glyph-rows",
      // The session pane's measured height (SessionSummary.tsx): the cap the summary panel clamps
      // its content-driven height against. Set inline because only the DOM can measure a pane, and
      // used with a 100vh fallback, so a panel that never receives it is capped at the window rather
      // than uncapped.
      "--dock-pane-h",
      // The machine screen's letterboxed size (panes/machine/MachinePane.tsx): computed by `fit.ts`
      // from the guest's framebuffer, the pane's measured box and the display's scale factor, and
      // set inline because none of those three is a thing a stylesheet can know.
      "--machine-w", "--machine-h",
      // The picture's superellipse corner as a clip path (panes/machine/squircle-path.ts). Inline
      // for a reason no other squircle in the app has: a canvas takes neither the paint worklet —
      // its content is opaque, and `mask-image: paint()` does not mask in this Chromium — nor
      // `corner-shape`, which is inert here. A path needs real pixels, so it is built from the same
      // `fit` the canvas is sized by. Carries a `none` fallback, so a screen that never receives it
      // is unclipped rather than clipped away to nothing.
      "--machine-clip",
      // A stroke's place in the signature (panes/settings/Signature.tsx): its index in the order the
      // pen drew it, which is what staggers the reveal. Inline because the count is the asset's, not
      // the stylesheet's — one :nth-child rule per stroke would encode the ink in the CSS. Carries a
      // 0 fallback, so a stroke that never receives it starts immediately rather than never.
      "--stroke",
      // The simulator picture's box and its corner (panes/simulator/SimulatorPane.tsx), which are
      // `--machine-w`/`--machine-h`/`--machine-clip` for a device: the same `fit.ts` arithmetic, set
      // inline for the same reason — a stylesheet cannot know a framebuffer's size, and the clip has
      // to be built from the same numbers the box was sized by or the two disagree at the corner.
      "--sim-w", "--sim-h", "--sim-clip",
      // The chassis drawn around that picture (panes/simulator/device-frame.ts): the rail's thickness
      // and the outer corner. Inline for the same reason again — both are fractions of a framebuffer
      // the stylesheet cannot see, and the outer corner in particular is the inner one PLUS the
      // rail, which is arithmetic rather than a value.
      "--sim-bezel", "--sim-outer-r",
      // The Duo's turn under a drag and how it is lit (sim-spin.ts): written per frame from the drag
      // and the fling, which a stylesheet cannot know.
      "--spin-yaw", "--spin-pitch", "--spin-facing", "--spin-edge",
      // The attachment well's superellipse as a clip path (panes/session/AttachmentTile.tsx). Inline
      // for `--machine-clip`'s reason exactly: under the paint worklet the well's `border-radius` is
      // 0, so its thumbnail and badge would clip to a square over a painted curve — and a clip needs
      // real pixels, which only the laid-out tile has. Carries a `none` fallback, so a tile measured
      // before layout is unclipped rather than clipped away to nothing.
      "--attach-clip",
      // How far an update's download has got (Rail.tsx, RailUpdate): main's own percentage, set inline
      // as it arrives, with a 0% fallback for the moment before main has said.
      "--update-progress",
      // A terminal's ink and sixteen colours, and the share faint text keeps (terminal-hub.ts, from
      // terminal-palette.ts): set on each terminal's host, because they are computed from the live
      // theme's tokens and must reach the terminals already open when it changes. Each carries a
      // fallback — the span's own colour, and xterm's own half — so a host that never receives them
      // draws faint text exactly as xterm would.
      "--term-fg", "--term-dim", ...Array.from({ length: 16 }, (_, i) => `--term-ansi-${i}`),
      // A drawn diagram's own width (panes/session/rich/UiBlock.tsx): Mermaid's viewBox, set inline
      // because the drawing's size is the diagram's and not the stylesheet's; the rule that shrinks it
      // to four fifths and then scrolls is arithmetic on that one number.
      "--diagram-w",
      // How much of its list a model picker held after a pick keeps (ModelPicker.tsx's `floor`), and
      // the room it leaves under the last row (`slack`): both read off the laid-out list at the pick.
      // Used with 0px fallbacks, so a held picker that never receives them is merely unpadded.
      "--mp-floor", "--mp-slack",
      // The effort track's stops and its spectrum layer (ModelPicker.tsx, EffortTrack): each stop's place
      // on the run (0 to 1) and the track's own width, read off the laid-out track so the fill can grow
      // over a spectrum that does not resize.
      "--f", "--tw",
      // The microphone's level while dictating (Composer.tsx), 0–1, written on each of the listening
      // pill's bars each frame; 0 without it.
      "--mic-level",
      // The main panes' width when the session is put away (PaneHost), so its content holds the width
      // it had while the column slides out.
      "--session-w",
      // The side panel's width at rest (PaneHost), which its content holds while the column slides
      // away or back; set only while `data-panel-move` is, which is the only time the rule reads it.
      "--panel-w",
      // A browser pane's DevTools size along its split (BrowserPane, DevToolsSplit), set on the stage
      // whenever DevTools are docked, which is the only time the rule reading it applies.
      "--devtools-size",
      // How many files a turn's shelf lays across (MadeInTurn), measured from the row's width.
      "--made-cols",
      // The session's text column, measured by the docked prompter (Composer.tsx) so the card is its
      // width; the dock reads it with its old `100% - 48px` as the fallback.
      "--transcript-col-w",
      // A teammate's own icon, the mark of its token in a reply or a message (teammate-mentions.ts),
      // written on a rule per teammate because each teammate's picture is its own.
      "--teammate-mark",
      // The Running tray's size (RunningTray.tsx): the person's width and list height, held to the
      // range in script, the sidebar's width less its inset while docked, measured off the column, the
      // room left above a prompter, and the docked tray's height the sidebar's list scrolls clear of.
      "--tray-w", "--tray-h", "--tray-dock-w", "--tray-room", "--tray-dock-h",
    ]);
    const used = new Set([...css.matchAll(/var\((--[a-z0-9-]+)/g)].map((m) => m[1]!));
    expect([...used].filter((n) => !defined.has(n) && !n.startsWith("--dsg-")).sort()).toEqual([]);
  });

  it("the side panel slides away and back on the session toggle's box and curve, its content riding the edge", () => {
    /* PaneHost's `data-panel-move`. THE mutants: the content left in the flow (it reflows as the column
       narrows), `--panel-w` swapped for the column's own width, the clip dropped or made a scroller, a
       close on the opening's duration, and the main panes' top-right bar jumping at the end. */
    expect(bodiesFor(".panehost > .view-panel").join(" ")).toContain("transition: width var(--dur-move) var(--ease-drawer)");
    expect(bodiesFor(".panehost[data-panel-move] > .view-panel")).toEqual(["overflow: clip;"]);
    expect(bodiesFor(".panehost[data-panel-move=\"close\"] > .view-panel")).toEqual(["transition-duration: var(--dur-enter);"]);
    // The session's held content, mirrored onto the panel's left edge.
    expect(bodiesFor(".panehost[data-session-away] > .view-main > *")).toEqual(["position: absolute; top: 0; bottom: 0; right: 0; width: var(--session-w, 100%); flex: none;"]);
    expect(bodiesFor(".panehost[data-panel-move] > .view-panel > .panel")).toEqual(["position: absolute; top: 0; bottom: 0; left: 0; width: var(--panel-w); flex: none;"]);
    expect(bodiesFor(".panehost[data-panel-move] > .panel-edge")).toEqual(["pointer-events: none;"]);
    // The bar keeps the sidebar's padding-left motion beside its own, and the sidebar's cut over it.
    expect(bodiesFor(".panehost[data-panel-move] > .view-main .panel > .panel-bar")).toEqual([
      "transition: padding-right var(--dur-move) var(--ease-drawer), padding-left var(--dur-move) var(--ease-in-out-strong);"]);
    expect(bodiesFor(".panehost[data-panel-move=\"close\"] > .view-main .panel > .panel-bar")).toEqual(["transition-duration: var(--dur-enter), var(--dur-move);"]);
    expect(bodiesFor(".app[data-sidebar-cut] .panehost[data-panel-move] > .view-main .panel > .panel-bar")).toEqual(["transition-property: padding-right;"]);
  });

  it("a page's bar moves the window, as the pane bars it covers do, and anything put in it still clicks", () => {
    /* A page (Connections, Library, Settings…) covers the pane host, whose panes — and with them their
       draggable bars — are hidden while it is up. Its own bar is the window's top row then, and with
       no region of its own the band held still everywhere but the sidebar's head (reported 10-04). It
       holds only the page's name now (page-overlay.test.tsx), and stays a drag region all the way
       across. THE mutants: the bar's `drag` dropped, or a button put back in it left inside it. */
    expect(bodiesFor(".page-overlay-bar").join(" ")).toContain("-webkit-app-region: drag");
    expect(bodiesFor(".page-overlay-bar button").join(" ")).toContain("-webkit-app-region: no-drag");
  });

  it("the band over a side pane at the window's top moves the window, and only its bar's controls click", () => {
    /* The side panel's tabs stand in the title row itself (12-04), so its bar is the band: it moves the
       window, and its tabs and buttons opt out. The window once held still over the band, because the
       row above a tabbed bar was the pane's own padding inside the `no-drag` host. THE mutants: the bar
       back under a padded band, the bar's `drag` dropped, or a tab left as part of the drag region,
       which macOS would take as the start of a window drag rather than a click or a reorder. */
    expect(bodiesFor(".panel[data-window-top] > .panel-bar").join(" ")).toContain("height: calc(var(--frame-top) + var(--frame-border))");
    expect(RULES.filter((r) => r.selectors.some((x) => x.includes("[data-tabbed]")) && /padding-top:/.test(r.body)).map((r) => r.selectors.join(", "))).toEqual([]);
    expect(bodiesFor(".panel-bar").join(" ")).toContain("-webkit-app-region: drag");
    expect(bodiesFor(".panel-bar button").join(" ")).toContain("-webkit-app-region: no-drag");
    expect(bodiesFor(".panel-bar :is(.pane-tab, .documents-tab)").join(" ")).toContain("-webkit-app-region: no-drag");
  });

  it("a folded sidebar takes no part in the window's drag regions, so the rail's buttons stay clickable", () => {
    /* Electron lays drag regions down in DOCUMENT order, not stacking order. The folded column slides
       under the rail, and the rail comes first in the DOM, so a drag region left on the column covers
       the rail's buttons again and macOS takes a click on them for the start of a window drag: the
       toggle folded the sidebar and could not bring it back (reported 10-04). A live check cannot
       see this — CDP's clicks go straight into the page and never meet the OS's regions — so the
       rule is held here. THE mutant: the column's own `drag` left in force while it is folded. */
    expect(bodiesFor(".sidebar").join(" ")).toContain("-webkit-app-region: drag");
    // `initial`, which is no region at all. An explicit `none` computes as `no-drag` in this Chromium
    // (measured): clickable, but a hole in the rail's own drag region wherever the column sits.
    expect(bodiesFor(".sidebar[data-collapsed]").join(" ")).toContain("-webkit-app-region: initial");
    // And everything in it: a drag band inside would cover the rail just the same, and a no-drag
    // button would punch it.
    expect(bodiesFor(".sidebar[data-collapsed] *").join(" ")).toContain("-webkit-app-region: initial");
  });

  it("a drag region is the box a rule names, not what it holds, so a decoration over the column leaves its controls clickable", () => {
    /* Electron 45's Chromium inherits `-webkit-app-region` (Electron 37's did not), and Electron lays
       the regions down in document order: the sidebar's shade, last in the column and over all of it,
       inherited `drag` and filled back in every hole the column's controls punch, so Settings' rail,
       the rows and Back took no real click in 2.5.0. CDP's clicks never meet the OS's regions, so no
       live check sees it. THE mutants: the reset dropped, or narrowed so a pseudo-element inherits
       again, or the shade opted back in. */
    const resets = RULES.filter((r) => r.body.includes("-webkit-app-region") && partsOf(r).includes("*"));
    expect(resets.map((r) => r.body)).toEqual(["-webkit-app-region: initial;"]);
    expect(partsOf(resets[0]!)).toEqual(["*", "::before", "::after"]);
    expect(RULES.filter((r) => partsOf(r).some((s) => s.includes(".workspace-frame::after")) && r.body.includes("app-region"))).toEqual([]);
  });

  it("a window in native full screen has no drag regions at all", () => {
    /* It cannot be moved there, and Electron's full-screen region handling turns a click on a
       draggable row or tab inside a region into a drag on any display but the main one
       (electron/electron#55100). THE mutants: the rule dropped, made to lose to the regions the
       stylesheet names, or left off onboarding's title strip. */
    const off = RULES.filter((r) => partsOf(r).includes(":root[data-fullscreen] *"));
    expect(off.map((r) => r.body)).toEqual(["-webkit-app-region: initial !important;"]);
    expect(partsOf(off[0]!)).toEqual([":root[data-fullscreen] *", ":root[data-fullscreen] ::before", ":root[data-fullscreen] ::after"]);
    expect(bodiesFor(".onboarding-chrome").join(" ")).toContain("-webkit-app-region: drag");
  });

  it("the sidebar's lists scroll wherever the pointer is over them, not only over a row", () => {
    /* The column is a window-drag region, and over a drag region macOS takes the wheel for the window:
       the sessions list scrolled only with the pointer on a row (a button, which opts out) — not over
       the gaps, a section's head or the empty foot of the list (the owner, 10-06, on video). CDP's
       wheel events go straight into the page and never meet the OS's regions, so no live check can
       see this; the rule is held here. THE mutant: the scroller left to inherit the column's `drag`. */
    expect(bodiesFor(".space-body").join(" ")).toContain("-webkit-app-region: no-drag");
    expect(bodiesFor(".sb-page-nav").join(" ")).toContain("-webkit-app-region: no-drag");
  });

  it("the rail's spaces scroll with a gap between tiles under the pointer, as over a tile", () => {
    /* The same fault in the rail: it is a window-drag region and only its buttons opt out, so a wheel
       over the 8px gaps between space tiles went to the window and the strip stalled each time one
       passed under a still pointer ("very laggy", 12-28). CDP's wheel events never meet the OS's
       regions, so no live check sees it. The rest of the rail still drags the window. THE mutant: the
       strip left to the rail's `drag`. */
    expect(bodiesFor(".app-rail").join(" ")).toContain("-webkit-app-region: drag");
    expect(bodiesFor(".rail-spaces").join(" ")).toContain("-webkit-app-region: no-drag");
  });

  it("places 40px rail slots in a 52px rail below the title bar", () => {
    const rail = bodiesFor(".app-rail").join(" ");
    const root = RULES.filter((r) => r.selectors.includes(":root")).map((r) => r.body).join(" ");
    expect(root).toContain("--rail-w: 52px; --rail-btn: 40px");
    expect(rail).toContain("width: var(--rail-w)");
    expect(rail).toContain("position: absolute");
    expect(rail).toContain("inset: var(--frame-top) auto 0 0");
    expect(rail).toContain("padding: 12px 0");
    expect(bodiesFor(".app-rail + .workspace-frame").join(" ")).toContain("margin-left: var(--rail-w)");
    expect(bodiesFor(".rail-btn").join(" ")).toContain("width: var(--rail-btn); height: var(--rail-btn)");
    const spaceMark = '.rail-btn:is([aria-pressed="true"], [aria-current="page"])::before';
    const destinationMark = spaceMark.replace(".rail-btn", ".rail-destination");
    expect(bodiesFor(spaceMark).join(" ")).toContain("width: 3px; height: 20px");
    expect(bodiesFor(spaceMark).join(" ")).toContain("left: calc((var(--rail-btn) - var(--rail-w)) / 2)");
    expect(bodiesFor(destinationMark).join(" ")).toContain("height: 14px; background: var(--ink-3)");
    expect(bodiesFor(".window-lead").join(" ")).toContain("left: var(--lead-x)");
    expect(bodiesFor(".app-rail button").join(" ")).toContain("-webkit-app-region: no-drag");
  });

  it("the sidebar opens and closes as ONE box: its width, its slide and its head row's clip read one number", () => {
    /* THE BUG (reported 10-04, with a video): the column slid out UNDER the rail on a negative margin,
       so its rows and its head showed through the rail's translucent ground, passing beneath the
       destinations and the traffic lights; and its head faded on its own clock over the page's bar.
       Now the column is a box that clips what it holds, its width a fraction of the sidebar's, and the
       one wrapper inside it slides with that edge — the fraction registered, so it interpolates, and
       one transition on it moves all three together. THE mutants: the clip dropped (the slide is drawn
       over the rail), the old margin back, or a second clock on any part. */
    expect(css).toMatch(/@property --sidebar-open \{ syntax: "<number>"; inherits: true; initial-value: 1; \}/);
    const column = bodiesFor(".sidebar").join(" ");
    expect(column).toContain("width: calc(var(--sidebar-w) * var(--sidebar-open) + var(--sidebar-gap))");
    // The gap to the chat is the column's own padding, on the same number, so the fold ends with no snap.
    expect(column).toContain("--sidebar-gap: calc((var(--pane-gap) + var(--frame-border)) * var(--sidebar-open))");
    expect(column).toContain("padding: 0 var(--sidebar-gap) var(--pane-gap) 0");
    expect(column).toContain("overflow: hidden");
    expect(column).toContain("transition: --sidebar-open var(--dur-move) var(--ease-in-out-strong)");
    expect(column).not.toContain("margin-inline-start");
    expect(column).not.toMatch(/(^|;)\s*opacity/);
    expect(bodiesFor(".sidebar[data-collapsed]").join(" ")).toContain("--sidebar-open: 0");
    const slide = bodiesFor(".sidebar-slide").join(" ");
    expect(slide).toContain("width: var(--sidebar-w)");
    expect(slide).toContain("translate: calc(var(--sidebar-w) * (var(--sidebar-open) - 1)) 0");
    // Nothing inside keeps a clock of its own.
    for (const sel of [".sidebar-slide", ".sb-header", ".sb-list"]) {
      expect(RULES.filter((r) => r.selectors.includes(sel)).map((r) => r.body).join(" "), sel).not.toContain("transition");
    }
    // The frame changes hands once the column has gone, never at the click (App.tsx, useSidebarFolded).
    const handedAtClick = RULES.flatMap(partsOf).filter((sel) => sel.includes("[data-sidebar-collapsed]")
      && /(\.main|\.page-overlay)(::|\s|$)/.test(sel) && !sel.endsWith("-bar"));
    expect(handedAtClick).toEqual([]);
  });

  it("a page hides the panes and their dividers, which would otherwise show through its see-through ground", () => {
    // Reported in the live check: a split's divider drawn as a stray rule across the page's top row.
    expect(bodiesFor(":root:has(.page-overlay) .main :is(.panel, .view-panel):not(.page-overlay *)").join(" ")).toContain("visibility: hidden");
    expect(bodiesFor(":root:has(.page-overlay) .main .resize-handle").join(" ")).toContain("visibility: hidden");
  });

  it("an app-level page is laid out in the panes' column: it moves with them and never covers the rail", () => {
    /* THE BUG this pins (reported 10-04, with a video): the page was a window-fixed layer inset by
       numbers of its own, so at a sidebar toggle it jumped to its final edge on the first frame while
       the panes it covers were still moving — they flashed through beside it — and its bar's title
       jumped with it. Inside `.main` (App.tsx), at `inset: 0`, it is the panes' box on every frame.
       THE mutant: `position: fixed` and an inset again. */
    const page = bodiesFor(".page-overlay").join(" ");
    expect(page).toContain("position: absolute");
    expect(page).toContain("inset: 0;");
    expect(page).not.toContain("position: fixed");
    expect(RULES.filter((r) => r.selectors.some((sel) => sel.startsWith(".page-overlay[data-sidebar")))).toEqual([]);
    const rung = (sel: string) => zIndexOf(bodiesFor(sel).join(" "), tokensCss);
    // The rail is chrome, not a floating surface: every scrim still covers it.
    for (const modal of [".sheet-backdrop", ".palette-backdrop"]) {
      expect(rung(modal), `${modal} no longer covers the rail`).toBeGreaterThan(rung(".app-rail"));
    }
    // The window's lead (back, forward, the toggle) stays above a page and under every scrim.
    expect(rung(".window-lead")).toBeGreaterThan(rung(".page-overlay"));
    expect(rung(".window-lead")).toBeLessThan(rung(".sheet-backdrop"));
  });

  it("whatever the top row holds under the window's lead makes room for it, on the column's own timing", () => {
    /* The lights, back and forward are the window's (WindowLead), so each thing that can sit under
       them clears them: the sidebar's head row clips what it draws past the lead (and the clip rides
       the slide, so it stays put on the window while the row moves), and — while the sidebar is away —
       the first pane's bar or a page's bar starts its content past the lead and the toggle. Their
       padding moves on the column's own duration and curve, so a title travels with the edge instead
       of jumping to its final place at the click. THE mutants: no room made (a title under the lead),
       or room made on a different timeline (the title arrives before or after the edge). */
    expect(bodiesFor(".sb-header").join(" ")).toContain("clip-path: inset(0 0 0 calc(var(--lead-nav-end) - var(--rail-w) - var(--frame-border) + var(--sidebar-w) * (1 - var(--sidebar-open))))");
    for (const bar of [".app[data-sidebar-collapsed] .panel[data-first-leaf]:not([data-tabbed]) > .panel-bar", ".app[data-sidebar-collapsed] .page-overlay-bar"]) {
      expect(bodiesFor(bar).join(" "), bar).toContain("padding-left: calc(var(--lead-end) - var(--rail-w) - var(--frame-border))");
    }
    const column = bodiesFor(".sidebar").join(" ");
    const timing = /transition: --sidebar-open (var\(--dur-move\) var\(--ease-in-out-strong\))/.exec(column)?.[1];
    expect(timing).toBeTruthy();
    for (const bar of [".panel[data-first-leaf] > .panel-bar", ".page-overlay-bar"]) {
      expect(bodiesFor(bar).join(" "), bar).toContain(`transition: padding-left ${timing}`);
    }
    // The old corner overlay is still gone: one way of making room, not two.
    expect(RULES.filter((r) => r.selectors.some((sel) => sel.includes(".sb-corner")))).toEqual([]);
    expect(css).not.toContain("--corner-w");
    // Every strip at the top of the window is still 40px: main places the lights once at y:14 and
    // never moves them, which centres them in a 40px band — the rail's, beside the sidebar's header
    // and the first pane's bar.
    expect(bodiesFor(".panel-bar").join(" ")).toContain("height: var(--frame-top)");
  });

  it("the Scheduled and Code review columns are the sidebar's in its slot — its ground, edge, width and dissolve", () => {
    /* The owner, 10-05: the Scheduled page's column "looks darker, there is no corner rounding … It is
       supposed to be the replacement sidebar, not like its own custom thing. Same for the code review
       part." In the slot (page-nav.tsx) each column gives up the frame's ground, its hairline edge and
       its fixed width — the sidebar's ground, corner and seam are under it then, and its width the
       sidebar's, resizer and all — and the slot neither insets it again nor scrolls it, since the
       column brings its own head and scroller. That scroller dissolves on the spaces list's depths.
       THE MUTANTS: the column's own ground or edge kept in the slot (the darker second sidebar), its
       fixed width kept (a column narrower or wider than the sidebar), or the slot's inset doubling the
       column's own. */
    const slot = bodiesFor(".sb-page-nav:has(> :is(.sched-col, .cr-col))").join(" ");
    expect(slot).toContain("padding: 0");
    expect(slot).toContain("overflow: hidden");
    const col = bodiesFor(".sb-page-nav > :is(.sched-col, .cr-col)").join(" ");
    for (const want of ["flex: 1", "width: auto", "background: none", "border-right: 0"]) expect(col, want).toContain(want);
    // Standing in the page, with the sidebar folded away, each keeps the ground and edge it had.
    for (const sel of [".sched-col", ".cr-col"]) {
      expect(bodiesFor(sel).join(" "), sel).toContain("background: var(--page)");
      expect(bodiesFor(sel).join(" "), sel).toContain("border-right: var(--hairline-w) solid var(--line)");
    }
    const depth = (body: string, v: string) => new RegExp(`${v}: (\\d+px)`).exec(body)?.[1];
    const list = bodiesFor(".sb-page").join(" ");
    const bodies = bodiesFor(".sb-page-nav > :is(.sched-col, .cr-col) > :is(.sched-col-body, .cr-col-body)").join(" ");
    expect(depth(bodies, "--fade-h")).toBe(depth(list, "--fade-h"));
    expect(depth(bodies, "--fade-top-h")).toBe(depth(list, "--fade-top-h"));
    // …and its bar the column's own narrow one, the spaces list's — not the 10px channel every other
    // dissolving scroller takes, which in the live check stood out down Code review's long list.
    const GUARD = ":root:not([data-overlay-scrollbars])";
    for (const body of [".sb-page-nav > .sched-col > .sched-col-body", ".sb-page-nav > .cr-col > .cr-col-body"]) {
      expect(bodiesFor(`${GUARD} ${body}::-webkit-scrollbar`).join(" "), body).toBe(bodiesFor(`${GUARD} .space-body::-webkit-scrollbar`).join(" "));
      expect(bodiesFor(`${GUARD} ${body}::-webkit-scrollbar-thumb`).join(" "), body).toBe(bodiesFor(`${GUARD} .space-body::-webkit-scrollbar-thumb`).join(" "));
    }
  });

  it("draws the space title one step larger than the page navigation rows", () => {
    expect(bodiesFor(".sb-space-title").join(" ")).toContain("height: 40px");
    expect(bodiesFor(".sb-space-icon").join(" ")).toContain("width: 24px; height: 24px");
    expect(bodiesFor(".sb-space-name").join(" ")).toContain("font: var(--t-weight-semibold) var(--t-read)/var(--t-body-line)");
  });

  it("holds the space title's tile an even inset inside its hover pill, on every side", () => {
    /* The pill was 40 tall round a 24px tile with no side padding: 8 above and below, 0 beside the tile
       and 0 past the name (the owner, 12-04). THE mutants: the pill's padding back to 0, or the column
       keeping its own 8px so the tile slides in and the pill's left edge no longer starts the row. */
    const px = (name: string) => Number(tokensCss.match(new RegExp(`--${name}:\\s*(\\d+)px;`))?.[1]);
    const open = bodiesFor(".sb-space-open").join(" ");
    const pillH = Number(/height: (\d+)px/.exec(open)?.[1]);
    const tileH = Number(/height: (\d+)px/.exec(bodiesFor(".sb-space-icon").join(" "))?.[1]);
    const side = /padding: 0 var\(--([\w-]+)\)/.exec(open)?.[1];
    expect(side).toBeDefined();
    expect(px(side!)).toBe((pillH - tileH) / 2);
    expect(bodiesFor(".sb-space-title").join(" ")).toMatch(/padding: 0 \S+ 0 0/);
  });

  it("keeps an answer's actions, its time and the closing line in the column's flow", () => {
    /* Laid out absolutely, the hovered copy and thumbs came up over "Waiting on 1 sub-agent" (the owner,
       12-04), and the time over the message's last words with the actions over the closing line (12-05).
       Each keeps a row of its own. THE mutant: any rule taking one of them, or the sub-agent button in
       the row, out of flow. */
    const pieces = [".msg-actions", ".msg-action", ".msg-footer-timing", ".msg-run", ".msg-transcript-summary", ".msg-implement-with"];
    const lastOf = (sel: string) => sel.trim().split(/\s+|>|~|\+/).filter(Boolean).pop() ?? "";
    const outOfFlow = RULES.filter((r) => /position:\s*(absolute|fixed)/.test(r.body))
      .flatMap((r) => partsOf(r).filter((sel) => pieces.some((p) => lastOf(sel).startsWith(p) && !/::?(after|before)$/.test(lastOf(sel)))));
    expect(outOfFlow).toEqual([]);
    expect(RULES.some((r) => partsOf(r).some((sel) => sel.includes("[data-delegation-waiting]") && sel.includes(".msg-actions")))).toBe(true);
  });

  it("lets the newest answer's footer grow when its time wraps in a narrow column", () => {
    /* Under 520px the timing wraps "· 2:11 AM" under the run's length, and a footer held at 32px
       laid those lines over the top edge of the plan card under it. THE mutant: `height: 32px` back. */
    const footer = bodiesFor(".session-pane .msg-actions[data-turn-footer]").join(" ");
    expect(footer).not.toMatch(/(^|[;\s])(max-)?height:/);
    expect(footer).toContain("min-height: 32px");
    expect(bodiesFor(".session-pane .msg-footer-timing .msg-run-at").join(" ")).toContain("white-space: nowrap");
    // The run's length is prose and wraps: kept on one line it ran out past the column.
    expect(bodiesFor(".session-pane .msg-footer-timing").join(" ")).not.toContain("nowrap");
  });

  it("lightens a hovered message action with a fill and no raised edge", () => {
    /* The thumbs-up lifted on --shadow-control under the pointer, which read as a hard ring (the owner,
       12-05). Hover is one see-through step up the fill ladder and nothing else. THE mutant: the lift back. */
    const hovered = RULES.filter((r) => partsOf(r).some((sel) => /\.msg-action:hover/.test(sel)));
    expect(hovered.length).toBeGreaterThan(0);
    for (const rule of hovered) expect(rule.body).not.toMatch(/box-shadow|outline|border/);
    expect(hovered.map((r) => r.body).join(" ")).toContain("background: var(--hover)");
  });

  it("aligns the page navigation headers under the title bar", () => {
    const px = (body: string, re: RegExp) => Number(re.exec(body)?.[1]);
    const root = RULES.filter((r) => r.selectors.includes(":root") && r.body.includes("--col-head-top")).map((r) => r.body).join(" ");
    expect(root).toContain("--col-head-top: 17px");
    const row = px(bodiesFor(".sb-page-back").join(" "), /height: (\d+)px/);
    expect(bodiesFor(".sb-page-head").join(" ")).toContain("padding: var(--col-head-top) 16px 0");
    // A page's name at the same depth, its first glyph where every row's glyph starts — the list's inset
    // and a row's own — and standing in the page with the column's own bottom kept.
    const side = px(bodiesFor(".sb-page-nav").join(" "), /padding: \d+px (\d+)px 16px/) + px(bodiesFor(".sb-page-nav .page-rail .settings-tab").join(" "), /padding: \d+px (\d+)px/);
    for (const sel of [".sb-page-head:has(> .sb-page-title)", ".sb-page-nav > :is(.sched-col, .cr-col) > :is(.sched-col-head, .cr-col-head)"]) {
      expect(bodiesFor(sel).join(" "), sel).toContain(`padding: var(--col-head-top) 12px 0 ${side}px`);
    }
    for (const sel of [".sched-col-head", ".cr-col-head"]) expect(bodiesFor(sel).join(" "), sel).toContain(`padding: var(--col-head-top) 12px 6px ${side}px`);
    // Nothing else in the stylesheet writes a first row's top for itself.
    const heads = /^\.sb-title$|sb-page-head|(sched|cr)-col-head|sb-page-title/;
    expect(RULES.filter((r) => r.selectors.some((sel) => heads.test(sel)) && /padding(-top|-block)?: \d/.test(r.body)).map((r) => r.selectors.join(", "))).toEqual([]);
    // One type for the three names, from one rule, on a line the row's height.
    const type = RULES.filter((r) => r.selectors.includes(".sb-page-title"));
    expect(type).toHaveLength(1);
    expect(type[0]!.selectors).toEqual(expect.arrayContaining([".sched-col-title", ".cr-col-title", ".sb-page-title"]));
    for (const want of ["font-size: var(--t-title-s)", "line-height: var(--t-title-s-line)", "font-weight: var(--t-weight-semibold)", "color: var(--ink)"]) expect(type[0]!.body, want).toContain(want);
    for (const sel of [".sched-col-title", ".cr-col-title"]) expect(bodiesFor(sel), sel).toEqual([type[0]!.body]);
  });

  it("the window never scrolls: the shell is clipped at its own edges, without becoming a scroller", () => {
    /* Measured live (10-05): a page rising in from 6px under its place overran the window's foot, the
       document became scrollable by those 6px, and a classic scrollbar took 15px off the whole app
       until the rise ended — a page's centred column jumped 7.5px. THE MUTANTS: no clip (the
       scrollbar back), or `hidden`, which makes the shell a scroll container for every sticky header
       inside it. */
    const shell = bodiesFor(".app").join(" ");
    expect(shell).toContain("overflow: clip");
    expect(shell).not.toMatch(/overflow: (hidden|auto|scroll)/);
    expect(bodiesFor(".page-overlay .page-wall-host > .page").join(" ")).toContain("animation: rl-page-in");
  });

  it("navigation lands the column at once: the cut takes the motion off everything on the column's clock", () => {
    /* The owner, 10-05, with a video: a page with no sidebar drew itself at once while the spaces
       folded shut beside it, and a page whose sections take the column unfolded them beside a page
       already drawn. A change navigation makes is a cut (App.tsx, `useSidebarCut`), and under it
       nothing that moves with the column moves — the column, the bars that make room for the lead and
       the toggle arriving in the lead — while the person's own toggle keeps all of it (above). Read
       off the rule set, so a part given the column's timing later is held to the cut as well.
       THE MUTANTS: any one of them left moving, or the page that takes the sidebar with it still
       rising in over the panes taking its room. */
    const onTheColumnsClock = RULES.filter((r) => /transition: (--sidebar-open|padding-left) var\(--dur-move\) var\(--ease-in-out-strong\)/.test(r.body))
      .flatMap(partsOf);
    expect(onTheColumnsClock).toEqual(expect.arrayContaining([".sidebar", ".panel[data-first-leaf] > .panel-bar", ".page-overlay-bar"]));
    for (const sel of onTheColumnsClock) {
      const cut = RULES.filter((r) => partsOf(r).some((p) => p === `.app[data-sidebar-cut] > ${sel}` || p === `.app[data-sidebar-cut] ${sel}`));
      expect(cut.map((r) => r.body).join(" "), sel).toContain("transition: none");
    }
    expect(bodiesFor(".window-lead > .icon-btn").join(" ")).toContain("animation: rl-lead-in");
    expect(bodiesFor(".app[data-sidebar-cut] > .window-lead > .icon-btn").join(" ")).toContain("animation: none");
    expect(bodiesFor(".page-overlay .page-wall-host > .page").join(" ")).toContain("animation: rl-page-in");
  });

  it("lifts the whole workspace frame below the title bar", () => {
    const rim = bodiesFor(".workspace-frame::after").join(" ");
    expect(rim).toContain("inset: var(--frame-top) 0 var(--pane-gap)");
    expect(rim).toContain("border: var(--frame-border) solid var(--line-strong);");
    expect(rim).toContain("border-radius: var(--pane-corner)");
    expect(rim).toContain("corner-shape: var(--corner-frame)");
    expect(rim).toContain("box-shadow: var(--shadow-frame)");
    expect(rim).toContain("pointer-events: none");
    expect(bodiesFor(".sidebar::before").join(" ")).toContain("inset: var(--frame-top) var(--sidebar-gap) var(--pane-gap) 0");
    // The sheets run under the rim, not up to its inner edge: abutting translucent edges on one curve
    // leave a dark dotted seam at the corner.
    expect(bodiesFor(".main::before").join(" ")).toContain("inset: var(--frame-top) 0 0");
    expect(bodiesFor(".panel-bar").join(" ")).toContain("height: var(--frame-top)");
    expect(bodiesFor(".page-overlay-bar").join(" ")).toContain("min-height: calc(var(--frame-top) + var(--frame-border))");
    expect(bodiesFor(".panel[data-top-right] > .panel-body").join(" ")).toContain("border-top-right-radius: var(--pane-corner)");
    expect(bodiesFor(".panel[data-first-leaf] > .panel-body").join(" ")).toContain("border-top-left-radius: var(--pane-corner)");
    for (const selector of [".resize-handle[data-top]", ".panel-edge"]) {
      expect(bodiesFor(selector).join(" ")).toContain("clip-path: inset(var(--frame-top) -4px 0 -4px)");
    }
  });

  it("gives the panes their own translucent ground below the title bar", () => {
    // The column and the rim's edge are opaque for now (12-05, theme/opaque-surfaces.test.ts).
    // The column's sheet is the panes' face in both modes, with nothing laid over it (the owner, 12-29).
    // THE MUTANT: the dark lift back over the page, which read a shade lighter than the panes.
    const sheet = RULES.filter((r) => r.selectors.some((s) => s.endsWith(".sidebar::before"))).flatMap((r) => [...r.body.matchAll(/background:\s*([^;]+);/g)]);
    expect(sheet.map((m) => m[1])).toEqual(["var(--canvas)"]);
    expect(bodiesFor(".workspace-frame::before").join(" ")).toContain("solid var(--page)");
    // The ring of chrome round the panes — the title row, the rail and the frame's corners — is one ground.
    for (const selector of [".app::before", ".app-rail"]) {
      expect(bodiesFor(selector).join(" ")).toContain("var(--chrome-ground)");
    }
    expect(bodiesFor(".workspace-frame::before").join(" ")).toContain("var(--shadow-frame-ground)");
    expect(bodiesFor(".main::before").join(" ")).toContain("background: var(--pane-ground)");
    for (const selector of [".app", ".main", ".panehost", ".view-main", ".view-panel", ".panel", ".page-overlay"]) {
      const body = RULES.filter((r) => partsOf(r).includes(selector)).map((r) => r.body).join(" ");
      expect(body, selector).not.toMatch(/background(-color|-image)?:\s*(?!\s|transparent|none)/);
    }
  });

  it("the ground's alpha is driven, defaulted opaque in CSS, and overridden by reduced transparency", () => {
    // The default 82 lives in packages/ui/src/theme.ts and nowhere else; what the stylesheet states
    // is the no-JS fallback, which is deliberately the OPPOSITE — a renderer that never ran should
    // leave an opaque sidebar, not a see-through one.
    expect(tokens).toContain("--ground-alpha: 100%;");
    expect(tokens).toContain("--sidebar-ground: color-mix(in srgb, var(--page) var(--ground-alpha), transparent);");
    expect(tokens).not.toMatch(/--ground-alpha:\s*82%/);
    // THE inline-composition mutant: compose --sidebar-ground in applyTheme instead. An inline
    // custom property beats every stylesheet rule, so the media query below would stop working and
    // Reduce Transparency would silently do nothing for the one surface it exists for.
    const reduced = tokens.slice(tokens.indexOf("@media (prefers-reduced-transparency: reduce)"));
    expect(reduced).toContain("--sidebar-ground: var(--page)");
  });

  it("Inter and JetBrains Mono are self-hosted with Inter leading the UI stack", () => {
    expect(css).toContain('src: url("../assets/fonts/InterVariable.woff2") format("woff2")');
    expect(tokensCss).toMatch(/--font-ui:\s*"Inter"/);
    expect(tokensCss).toMatch(/--font-mono:\s*"JetBrains Mono"/);
  });

  it("markdown lists survive Tailwind preflight's list-style reset", () => {
    expect(bodiesFor(".md ul").join(" ")).toContain("list-style: disc");
    expect(bodiesFor(".md ol").join(" ")).toContain("list-style: decimal");
  });
});

describe("Plan 9 W2 — BUI transcript primitives", () => {

  it("the tool ledger's lead glyph is quiet", () => {
    // The lead slot rests in quiet ink — it says what kind of act the call was, and colour stays for
    // the states that need it: failed in danger ink, waiting in warning ink.
    expect(bodiesFor(".tool-status").join(" ")).toContain("color: var(--ink-3)");
    expect(bodiesFor('.tool-card[data-state="error"] > .tool-row .tool-status').join(" ")).toContain("var(--red)");
    expect(bodiesFor('.tool-card[data-state="waiting"] > .tool-row .tool-status').join(" ")).toContain("var(--orange)");
    // The object is text, not a chip: no fill and no ring on thirty rows of a ledger. Mono only where
    // the object IS code.
    const object = bodiesFor(".tool-summary").join(" ");
    expect(object).not.toContain("background");
    expect(object).not.toContain("box-shadow");
    expect(object).not.toContain("--font-mono");
    expect(bodiesFor('.tool-summary[data-form="code"]').join(" ")).toContain("var(--font-mono)");
    // The verb is bounded and the object yields first, so a long tool name never takes its width.
    expect(bodiesFor(".tool-row > .tool-name").join(" ")).toContain("max-width: 45%");
    expect(bodiesFor(".tool-object").join(" ")).toMatch(/flex: 1 1 auto; min-width: 0/);
    // The meta and the state words are reserved, and say their state in ink rather than a fill.
    expect(bodiesFor(".tool-meta").join(" ")).toContain("flex: none");
    expect(bodiesFor('.tool-meta[data-tone="danger"]').join(" ")).toContain("color: var(--red)");
    expect(bodiesFor('.tool-meta[data-tone="warning"]').join(" ")).toContain("color: var(--orange)");
    // "Stopped" is a state the reader must read, so it is never in the tertiary ink (3.35:1 on dark).
    expect(bodiesFor('.tool-meta[data-tone="quiet"]').join(" ")).toContain("color: var(--ink-2)");
    // A row is 32 tall: it is the press target, a step toward the 40px floor.
    expect(bodiesFor(".tool-row").join(" ")).toContain("min-height: 32px");
    // Measured edit counts are the semantic green/red.
    expect(bodiesFor(".tool-stat-add").join(" ")).toContain("var(--green)");
    expect(bodiesFor(".tool-stat-del").join(" ")).toContain("var(--red)");
  });

  it("every row a run holds stands on one edge, with its lead in one column evenly inside its fill", () => {
    const tokens = Object.fromEntries([...bodiesFor(":root").join(" ").matchAll(/(--tool-(?:gutter|inset|lead)):\s*(\d+)px/g)].map((m) => [m[1], Number(m[2])]));
    expect(tokens).toEqual({ "--tool-gutter": 4, "--tool-inset": 8, "--tool-lead": 16 });
    // A row's fill starts in the gutter, the head's as well as a call's, so the rail stands left of
    // every fill and never through one.
    expect(bodiesFor(".tool-card").join(" ")).toContain("margin-left: var(--tool-gutter)");
    expect(bodiesFor(".tool-group-row").join(" ")).toContain("margin-left: var(--tool-gutter)");
    expect(bodiesFor(".tool-group-row").join(" ")).toContain("padding: 5px var(--tool-inset)");
    // The lead sits the same 8 from the fill's side as from its top and foot: (32 − 16) / 2.
    expect(bodiesFor(".tool-row").join(" ")).toContain("padding: 4px var(--tool-inset)");
    expect((32 - tokens["--tool-lead"]!) / 2).toBe(tokens["--tool-inset"]);
    expect(bodiesFor(".tool-status").join(" ")).toContain("width: var(--tool-lead); height: var(--tool-lead)");
    // Nothing nested in the run moves its rows off the column: the steps add no indent of their own,
    // and no row kind writes a padding or a margin on its row past the shared one.
    expect(bodiesFor(".tool-group-steps").join(" ")).not.toMatch(/margin|padding|border/);
    const ROW_KINDS = [".delegation-line", ".teammate-call", ".tool-group-steps", ".tool-group-steps > .tool-card"];
    const drifts = RULES.filter((r) => partsOf(r).some((sel) => ROW_KINDS.some((k) => sel.startsWith(k)) && /\.tool-(?:row|card|status)\b|^\.(?:delegation-line|teammate-call)$/.test(sel)))
      .filter((r) => /(?:^|; )(?:margin|padding)(?:-left)?:/.test(r.body)).map((r) => partsOf(r).join(", "));
    expect(drifts).toEqual([]);
  });

  it("Show raw stands on the panel's content column, not on its edge", () => {
    const px = (body: string, prop: string) => Number(new RegExp(`${prop}: (-?\\d+)px`).exec(body)?.[1]);
    const toggle = bodiesFor(".tool-raw-toggle").join(" ");
    const pad = Number(/padding: \d+px (\d+)px/.exec(toggle)?.[1]);
    // The panel's content inset, as its command line and "Show all" take it.
    const inset = Number(/padding: \d+px (\d+)px/.exec(bodiesFor(".tool-panel .cmd-line").join(" "))?.[1]);
    expect(inset).toBe(14);
    expect(Number(/margin: 2px 0 0 (\d+)px/.exec(bodiesFor(".tool-panel .tool-expand").join(" "))?.[1])).toBe(inset);
    // THE mutant: margin-left: -6px, which put the word's ink on the panel's edge (the verb column).
    expect(px(toggle, "margin-left") + pad).toBe(inset);
  });

  it("a failed call and a failed run say so in one red pill, and a run's steps sit two apart", () => {
    const failed = bodiesFor(".tool-failed").join(" ");
    expect(failed).toContain("color: var(--red)");
    // On the canvas, or the dither prints through the tint onto the word.
    expect(failed).toContain("background: linear-gradient(var(--red-tint), var(--red-tint)), var(--canvas)");
    expect(failed).toContain("border-radius: var(--r-pill)");
    expect(bodiesFor(".tool-group-steps").join(" ")).toContain("gap: 2px");
    expect(bodiesFor(".tool-reason").join(" ")).toContain("calc(var(--tool-inset) + var(--tool-lead) + 8px)");
  });

  it("an open card is no box: the row keeps its fill and the body hangs under the verb column on the ground", () => {
    // No panel fill and no ring round the open card — the panels inside it are the surfaces.
    expect(RULES.filter((r) => partsOf(r).includes(".tool-card[data-open]"))).toEqual([]);
    expect(bodiesFor(".tool-card[data-open] > .tool-row").join(" ")).toContain("background: var(--fill-2)");
    const body = bodiesFor(".tool-body").join(" ");
    expect(body).toContain("padding: 6px 0 10px calc(var(--tool-inset) + var(--tool-lead) + 8px)");
    expect(body).not.toContain("border-top");
    // A call's panel is a fenced block's: the card-rung curve, a fill, no ring — and painted.
    const panel = bodiesFor(".tool-panel").join(" ");
    expect(panel).toContain("border-radius: var(--r-squircle-card)");
    expect(panel).not.toContain("box-shadow");
    expect(bodiesFor(":root[data-squircle] .tool-panel").join(" ")).toContain("--sq-fill: var(--page)");
    // Declaring the curve is not drawing it: the panel has to be in the rule that hands its fill to the painter.
    expect(bodiesFor(":root[data-squircle] .tool-panel").join(" ")).toContain("background: paint(rl-squircle)");
    expect(bodiesFor('.tool-panel[data-tone="terminal"]').join(" ")).toContain("var(--terminal-ground)");
    // An edit's panel is its diff, in the same grammar: painted curve, the frame's fill, no ring, and a
    // head that is not ruled off its body.
    const diff = bodiesFor(".tool-body .fd-file").join(" ");
    expect(diff).toContain("border-radius: var(--r-squircle-card)");
    expect(diff).toContain("box-shadow: none");
    expect(bodiesFor(":root[data-squircle] .tool-body .fd-file").join(" ")).toContain("--sq-fill: var(--page)");
    expect(bodiesFor(":root[data-squircle] .tool-body .fd-file").join(" ")).toContain("background: paint(rl-squircle)");
    expect(bodiesFor(".tool-body .fd-head").join(" ")).toContain("border-bottom: none");
  });

  /* 12-04: an open Skill call drew a lighter card behind Arguments and Result inside the call's own
     card, flush against the row above it. THE mutants: a fill or a radius back on a well, panel or diff
     inside the ledger's body, and the body's top margin back to the flush -2px. */
  it("an open call in the transcript is one card: its payloads lie on it, a step under the row", () => {
    const parts = (sel: string) => RULES.filter((r) => partsOf(r).includes(sel)).map((r) => r.body).join(" ");
    const ledger = ":is(.subagent-view, .transcript-col) .tool-body";
    expect(parts(ledger)).toContain("margin: var(--sp-1-5) 0 8px 20px");
    expect(parts(`${ledger} .tool-well`)).toContain("background: none");
    expect(parts(`${ledger} .tool-well`)).toContain("border-radius: 0");
    for (const sel of [`${ledger} :is(.tool-panel, .fd-file)`, `:root[data-squircle] ${ledger} :is(.tool-panel, .fd-file)`]) {
      expect(parts(sel), sel).toContain("background: none");
      expect(parts(sel), sel).toContain("border-radius: 0");
    }
    expect(parts(`${ledger} > .tool-section + .tool-section`)).toContain("box-shadow: var(--tx-top-rule)");
  });

  /* 12-04: over a session's picture the transcript's --fill-2 is solid, so a hovered row was an opaque
     slab ("brighter, but still transparent"). The root's --hover is the ink's alpha, and every button in
     the transcript lightens on it (12-17). */
  it("a tool row and the buttons in a session brighten on the shared see-through hover", () => {
    const parts = (sel: string) => RULES.filter((r) => partsOf(r).includes(sel)).map((r) => r.body).join(" ");
    const rows = ":is(.subagent-view, .transcript-col) :is(.tool-row, .tool-group-row)";
    expect(parts(`${rows}:is(:hover, [aria-expanded=true])`)).toContain("background: var(--hover)");
    expect(tokensCss).toMatch(/:root \{[^}]*--hover: var\(--fill-2\);/);
    for (const sel of [".msg-action:hover:not(:disabled)", ".tool-copy:hover", ".permission-option:hover", ".question-option:hover", ".delegation-row:hover", ".delegation-item:hover"])
      expect(parts(sel), sel).toContain("background: var(--hover)");
    // The row's ease is the shared hover timing; no exception of its own is left to drift from it.
    expect(RULES.some((r) => partsOf(r).includes(`${rows}:hover:not(:active, [data-press-tracking])`))).toBe(false);
  });

  /* 12-04: the quiet run line was absolutely placed in a flex column, so every turn's line went to the
     column's top on an opaque box over the first prompt. THE mutants: absolute positioning or a ground
     back on it. */
  it("a settled turn's quiet line keeps its own row and lays nothing over the words", () => {
    const body = RULES.filter((r) => partsOf(r).includes(".session-pane .transcript-col .msg-run[data-quiet]")).map((r) => r.body).join(" ");
    expect(body).toContain("padding: var(--sp-1) 0");
    expect(body).not.toMatch(/position:\s*absolute|background/);
    expect(body).toContain("transition: opacity var(--dur-hover) var(--ease-out)");
  });

  it("an open card's rules reach its own row and body only — the cards inside it are a sub-agent's", () => {
    for (const sel of [".tool-card[data-open] > .tool-row", ".tool-card[data-open] > .tool-body-wrap",
      ".tool-card[data-open] > .tool-row > .tool-chevron", ".tool-group[data-open] > .tool-group-row > .tool-chevron"]) bodiesFor(sel);
    // A descendant selector here reaches the whole sub-tree: opening one Task card would rotate every
    // chevron beneath it and unfold every nested body along with its own.
    expect(RULES.flatMap((r) => r.selectors).filter((s) => /^\.tool-(card|group)\[data-open\] [^>]/.test(s))).toEqual([]);
  });

  it("every surface on the prompter's curve is also PAINTED on it", () => {
    /* The signature curve is the paint worklet's, so a surface that declares it without appearing in
       the paint-worklet rule wears Chromium's own `corner-shape` beside a composer wearing the
       painter's — two drawings of one curve that agree only until someone tunes the painter, and a
       plain rounded rect wherever `corner-shape` is not drawn. design.md states the rule; this is
       what makes it hold.

       Scoped to `--r-squircle` deliberately. The chip and control rungs also carry `corner-shape`,
       and at 8-10px the difference between a squircle and a round rect is not visible — those are
       forward-compatibility, not a signature. */
    const painted = new Set(
      RULES.filter((r) => r.selectors.some((sel) => sel.startsWith(":root[data-squircle]")))
        .flatMap((r) => r.selectors)
        .map((sel) => sel.replace(":root[data-squircle] ", "").trim()),
    );
    /* Scoped to the signature radius. A control taking the curve by RATIO at 20-34px is not in
       scope: the worklet draws a surface's fill, a button has four of them (resting, hover, primary,
       danger) and they change under the pointer — routing that through a paint would make any state
       someone forgot an invisible button. At 8-11px a squircle and a rounded rect are the same
       picture, so those declare only, and Chromium's `corner-shape` draws them. */
    const declared = RULES
      .filter((r) => /corner-shape:\s*squircle/.test(r.body) && /border-radius:[^;]*--r-squircle\b/.test(r.body))
      .flatMap((r) => r.selectors)
      /* A CHILD taking its parent's corner is not a surface of its own. The palette's head and foot
         round themselves so nothing square meets the painted curve behind them — painting each of
         them would give the card three stacked fills instead of one. */
      .filter((sel) => !/^\.palette > /.test(sel))
      /* Nor is a rule already under the painter: there `corner-shape` is how a BLUR the worklet cannot
         paint (the prompter's over a picture) takes the painted curve. */
      .filter((sel) => !sel.startsWith(":root[data-squircle]"));
    expect(declared.filter((sel) => !painted.has(sel)).sort(),
      "these wear the signature curve but are never painted — they will render as round rects").toEqual([]);
  });

  it("fenced code is a ringless panel on the card rung's curve, with the small mono rung", () => {
    /* Changed deliberately from the hairline-ringed 12px card this used to pin. A fenced block is
       the same KIND of surface the composer is — a machine-text panel the eye rests in — so it
       wears the same corner; and a ring around a large radius is the one thing that makes the
       radius look like a mistake rather than a decision. The surface fill is what separates code
       from prose, and it is doing that job alone now. */
    const panel = bodiesFor(".md-code").join(" ");
    expect(panel).toContain("background: var(--fill-1)");
    expect(panel).toContain("border-radius: var(--sq-md)");
    expect(panel).toContain("corner-shape: superellipse(var(--sq-k))");
    expect(panel).not.toContain("box-shadow: var(--shadow-hairline)");
    // And the painted path, because `corner-shape` is inert in the Chromium this ships on: without
    // this the block would render a plain round rect beside a composer wearing a real squircle.
    expect(bodiesFor(":root[data-squircle] .md-code").join(" ")).toContain("--sq-fill: var(--fill-1)");
    const body = bodiesFor(".md-code pre").join(" ");
    expect(body).toContain("font-size: var(--t-small)");
    expect(body).toContain("line-height: calc(var(--t-small-line) + 1em * var(--lh-shift))");
  });

  /* The owner, 12-29: "It's hard to see the file type here and hit the copy button." The head is a row
     of its own over the code, not a corner laid over the first line, and it stays reachable down a long
     block. THE mutants: the head absolute in a corner again, a `hidden` overflow (a scroll container,
     which a sticky head cannot stick through), the label back in quiet mono, the word shown at rest. */
  it("a fenced block's head is a sticky row over the code, its language in the UI face and Copy saying Copied", () => {
    expect(bodiesFor(".md-code").join(" ")).toContain("overflow: clip");
    const head = RULES.filter((r) => r.selectors.some((sel) => /(^|\s)\.md-code-head$/.test(sel))).map((r) => r.body).join(" ");
    expect(head).toContain("position: sticky");
    expect(head).not.toContain("position: absolute");
    const label = bodiesFor(".md-code-lang").join(" ");
    expect(label).toContain("var(--font-ui)");
    expect(label).toContain("color: var(--ink-2)");
  });

  /* The owner, 12-29: "The rounding of the card changes when we press it copy." Copy is one box at rest,
     under the pointer and pressed: both words hold one cell and the one not in force is hidden, not
     taken out, so the box is always as wide as "Copied". THE mutants: a word taken out of the layout
     (`display: none`), the box's size or padding set per state, or the words in cells of their own. */
  it("a fenced block's Copy keeps one box in every state, with only its glyph and word changing", () => {
    expect(bodiesFor(".md-copy-word").join(" ")).toContain("grid-area: 1 / 2");
    expect(bodiesFor(".md-copy:not([data-copied]) .copied-word").join(" ")).toBe("visibility: hidden;");
    expect(bodiesFor(".md-copy[data-copied] .copy-word").join(" ")).toBe("visibility: hidden;");
    const states = RULES.filter((r) => partsOf(r).some((sel) => /\.md-copy\b/.test(sel) && /\[data-copied\]|:hover|\[data-pressed\]|:active/.test(sel)));
    for (const r of states) expect(r.body, partsOf(r).join(", ")).not.toMatch(/(^|[;\s])(display|width|min-width|max-width|height|padding[\w-]*|margin[\w-]*|border-radius|corner-shape):/);
    const box = bodiesFor(".md-copy.tool-copy").join(" ");
    expect(box).toContain("height: var(--h-sm)");
    expect(box).toContain("padding: 0 var(--sp-2)");
    // A 28px box cannot hold `--sq-sm` twice, so it states its rung's fit; on the card rung less one gap.
    expect(box).toContain("border-radius: var(--r-sm); corner-shape: var(--corner-sm)");
    expect(bodiesFor(".md-code-head").join(" ")).toContain("padding: 0 var(--sp-1)");
    expect(bodiesFor(".md-code-bar").join(" ")).toContain("padding: var(--sp-1) 0 0 calc(var(--md-code-inset) - var(--sp-1))");
  });

  /* The owner, 12-29, on three corners for one block: chat on --sq-md, a document on --sq-lg and a notebook
     on the prompter's rung. THE mutant: any place back on a corner of its own. The terminal view draws
     no card, so it has no corner; the painter's own list zeroes every surface it paints. */
  it("a fenced block wears one corner wherever it is drawn, painted or not", () => {
    const PAINTER_LIST = RULES.find((r) => partsOf(r).includes(":root[data-squircle] .md-code") && r.body.includes("paint(rl-squircle)"))!;
    const radii = RULES.filter((r) => r !== PAINTER_LIST && /border-radius:/.test(r.body))
      .flatMap((r) => partsOf(r).filter((sel) => /(^|[\s(,])\.md-code\)?$/.test(sel) && !sel.includes(".terminal-view"))
        .map((sel) => [sel, /border-radius: ([^;]+)/.exec(r.body)![1]] as const));
    expect(radii.map(([sel]) => sel)).toEqual(expect.arrayContaining([".md-code", ":root .session-pane .transcript-col .md-code"]));
    expect(radii.filter(([, r]) => r !== "var(--sq-md)")).toEqual([]);
    expect(bodiesFor(":root[data-squircle] .md-code").join(" ")).toContain("--sq-radius-top: var(--r-md); --sq-radius-bottom: var(--r-md)");
  });

  it("diff lines carry the CodeBlock diff treatment: token tints, a 3px bar (solid green add, red hatch delete), coloured gutters", () => {
    expect(bodiesFor('.diff-line[data-kind="add"]').join(" ")).toContain("background: var(--green-tint)");
    expect(bodiesFor('.diff-line[data-kind="add"]::before').join(" ")).toContain("background: var(--green)");
    expect(bodiesFor('.diff-line[data-kind="del"]').join(" ")).toContain("background: var(--red-tint)");
    expect(bodiesFor('.diff-line[data-kind="del"]::before').join(" ")).toContain("repeating-linear-gradient(45deg, var(--red)");
    expect(bodiesFor('.diff-line[data-kind="add"]::before, .diff-line[data-kind="del"]::before'.split(", ")[0]!).join(" ")).toContain("width: 3px");
  });
});

describe("Plan 9 W3 — composer + chrome in BUI language", () => {
  it("the composer wears PromptBar's field card: surface on shadow-card, focus = the line-strong border-brighten (the 30% accent glow is gone)", () => {
    const card = bodiesFor(".composer").join(" ");
    // The surface at the prompter's own alpha, which is opaque at the default (prompter-ground.test.ts).
    expect(card).toContain("background: color-mix(in srgb, var(--prompter-ground) var(--prompter-alpha), transparent)");
    expect(card).toContain("box-shadow: var(--shadow-card)");
    const focus = bodiesFor(".composer:focus-within").join(" ");
    // A brighter hairline in place of the card's own, not a second, wider ring stacked over it.
    expect(focus).toContain("var(--shadow-card-focus-edge), var(--shadow-card-lift)");
    expect(bodiesFor(":root[data-squircle] .composer:focus-within").join(" ")).toContain("--sq-ring-w: var(--hairline-w)");
    expect(focus).not.toContain("--accent");
  });

  it("the quick chat's prompter draws no edge at all — no ring, no seam, on either path, focused or not", () => {
    /* The card spans the window and has given up its corners there, so a ring drew a rectangle
       inside the window's own rounded one and a seam ruled one continuous window into two. The
       transcript's fade band is what separates them. Both paths have to say so and both have to say
       it again for focus: `.composer:focus-within` and `:root[data-squircle] .composer:focus-within`
       are written later in the file, so an equally weighted rule would lose to them and the box
       would come back the moment the caret landed. */
    for (const sel of [".quick-chat .composer", ".quick-chat .composer:focus-within",
                       ":root[data-squircle] .quick-chat .composer",
                       ":root[data-squircle] .quick-chat .composer:focus-within"]) {
      const body = bodiesFor(sel).join(" ");
      expect(body, sel).toContain("box-shadow: none");
      if (sel.startsWith(":root")) expect(body, sel).toContain("--sq-ring-w: 0");
    }
    // Nor does its fill: on the pane's prompter ground it was a band across the foot of the window.
    expect(bodiesFor(':root:not([data-surface="quick-chat"]) .quick-chat').join(" ")).toContain("--prompter-ground: var(--canvas)");
    // The dissolve washes to the window's ground, not the pane's — on the wrong one it reads as a
    // block of off-tone above the prompter that comes and goes with the scroll.
    /* The sent bubble steps off THIS ground. `.msg-user` fills with `--fill-1`, and this window is
       `--fill-1` — the bubble measured 1.000:1 against it, against 1.087 in a pane. THE mutant:
       delete either rule. The painted path takes its fill from the custom property, so a fix that
       only names `background` leaves every squircle build exactly as invisible as before. */
    for (const [sel, decl] of [[".quick-chat .msg-user", "background: var(--fill-2)"],
                               [":root[data-squircle] .quick-chat .msg-user", "--sq-fill: var(--fill-2)"]] as const) {
      expect(bodiesFor(sel).join(" "), sel).toContain(decl);
    }
    const wrap = bodiesFor(".quick-chat .transcript-wrap").join(" ");
    /* The window shortens both ends rather than taking the pane's: at 380×520 the pane's 40/68 would
       dissolve most of what is on screen. */
    expect(wrap).toContain("--fade-top-h: 24px");
    expect(wrap).toContain("--fade-h: 28px");
    /* And the transcript CLEARS the bands it is read under. At 4px of top padding the first message
       pinned to the top sat inside a 40px band: blurred, washed halfway to the surface, its bubble
       fill gone — the reader's own words looking like a fault. THE mutant: drop the padding back.
       Asserted as a relation rather than as numbers, because it is one: shorten a band and the
       clearance may follow it down, but it may never fall under it. */
    const px = (body: string, prop: string) => Number(new RegExp(`${prop}: (\\d+)px`).exec(body)?.[1]);
    const pad = /padding: (\d+)px \d+px (\d+)px/.exec(bodiesFor(".quick-chat .transcript").join(" "));
    expect(Number(pad?.[1])).toBeGreaterThan(px(wrap, "--fade-top-h"));
    expect(Number(pad?.[2])).toBeGreaterThan(px(wrap, "--fade-h"));
  });

  it("the quick chat sits under the anchored-popover rung, or its own model picker opens behind it", () => {
    /* Both are portalled to the body, so they are siblings and the higher z-index simply wins. The
       window has to clear the scrims (40–60) and nothing above them. */
    const win = zIndexOf(bodiesFor(".quick-chat").join(" "), tokensCss);
    expect(win).toBeGreaterThan(60);
    expect(zIndexOf(bodiesFor(".popover").join(" "), tokensCss)).toBeGreaterThan(win);
  });

  it("the media viewer covers the quick chat, and stays under the popovers its prompter raises", () => {
    /* Its prompter has a model picker, and the viewer is opened from INSIDE the quick chat as often
       as from a pane — so it must clear the chat window and nothing that floats from its own controls.
       Not a filter either: Chromium paints a video layer through one, and a blur over the window's
       material smudges (design.md). The workspace's own frames go while it is up instead. */
    const z = (sel: string) => zIndexOf(bodiesFor(sel).join(" "), tokensCss);
    expect(z(".media-viewer")).toBeGreaterThan(z(".quick-chat"));
    for (const over of [".popover", ".toasts", ".tooltip"]) expect(z(over), over).toBeGreaterThan(z(".media-viewer"));
    expect(bodiesFor(".media-viewer").join(" ")).not.toMatch(/backdrop-filter/);
    expect(css).toContain("body[data-media-viewer] .app .media-el { visibility: hidden; }");
    // …but not the viewer's own, which is portalled inside `.app` (12-25: its video was controls over nothing).
    expect(css).toContain("body[data-media-viewer] .app .media-viewer .media-el { visibility: visible; }");
    /* A clip on the stage is fitted by its ratio, not by what it shows (12-25): sized by that, the
       player was 300 × 150, then the poster's size, then the frame's once it played. */
    expect(bodiesFor(".media-viewer-player .media-video").join(" ")).toMatch(/width: min\(1200px, 100cqw, 100cqh \* var\(--video-ratio\)\)/);
    expect(bodiesFor(".media-viewer-player .media-el").join(" ")).toContain("aspect-ratio: var(--video-ratio)");
    expect(bodiesFor(".media-viewer-player").join(" ")).toContain("container-type: size");
    // The frame's rim and corners stay over it: under it, the head's canvas covered the rim's top line (12-24).
    for (const rim of [".workspace-frame::before", ".workspace-frame::after", ".main::after"]) {
      expect(z(`body[data-media-viewer] ${rim}`), rim).toBeGreaterThan(z(".media-viewer"));
    }
    /* Over a split it is one sheet on the canvas (12-25): THE mutants are the chat's rim ending at the
       side panel inside the viewer, the stage on the panes' see-through ground, and the viewer running
       past the sheet into the gaps (viewer-over-split-live.mjs). */
    const sheetEnd = "--sheet-end: calc(var(--pane-gap) - var(--frame-border))";
    expect(bodiesFor("body[data-media-viewer] .main::before").join(";")).toContain(sheetEnd);
    expect(bodiesFor("body[data-media-viewer] .main::after").join(";")).toContain(sheetEnd);
    expect(bodiesFor("body[data-media-viewer] .main::before").join(";")).toMatch(/(^|;)\s*background: var\(--canvas\)/);
    expect(bodiesFor(".main > .media-viewer").join(" ")).toContain(bodiesFor(".main > .page-overlay").join(" "));
  });

  it("keeps the media viewer's answer and prompter inside the window at its narrowest", () => {
    /* At the 900×600 floor a long question ran the answer card and the prompter past the window's right
       edge (image-viewer-live.mjs). THE mutants: the card's implicit column back, so it grows to the
       question's one unbroken line, or the column back to the frame's full width, rim against the panel. */
    expect(bodiesFor(".answer-band").join(" ")).toContain("grid-template-columns: minmax(0, 1fr)");
    expect(bodiesFor(".media-viewer-chat").join(" ")).toMatch(/width: min\(var\(--prompter-w\), 100% - \d+px\)/);
    // The markup bar is wider than the stage there: it shrinks and wraps its tools rather than spilling both sides.
    expect(bodiesFor(".media-viewer-markup").join(" ")).toMatch(/flex: 0 1 auto; flex-wrap: wrap/);
    expect(bodiesFor(".media-viewer-toolrow").join(" ")).toMatch(/left: \d+px; right: \d+px;.*width: fit-content/);
    // Under the prompter the marks note yields, not the picker's "Sending to".
    expect(bodiesFor(".media-viewer-marks-note").join(" ")).toMatch(/flex: 0 1 auto; min-width: 0; overflow: hidden; text-overflow: ellipsis/);
    expect(bodiesFor(".media-viewer-target").join(" ")).toMatch(/flex: none;.*white-space: nowrap/);
    // Nor the mode switch beside it, whose "Send to session" broke onto two lines at 900 wide.
    expect(bodiesFor(".media-viewer-versions").join(" ")).toContain("flex: none");
    expect(bodiesFor(".media-viewer-version").join(" ")).toContain("white-space: nowrap");
  });

  it("everything decorative stops when nobody is looking at the window", () => {
    /* Measured before it was written (`scripts/power-audit.mjs`): with its animations stopped the
       window costs about 1% of a core, and with them running it costs half of one PER PANE — nearly
       all of it decoration that never stops while an agent is working. `animation-play-state` rather
       than `animation: none`, so the Orbit resumes from where it stood instead of restarting. */
    const paused = RULES.filter((r) => r.body.includes("animation-play-state: paused"));
    const quiet = paused.map((r) => r.body).join(" ");
    expect(quiet).toContain("animation-play-state: paused");
    expect(quiet).not.toContain("animation: none"); // that one restarts everything on the way back
    // Transitions are deliberately untouched: one frozen mid-flight would stick half-open.
    expect(quiet).not.toContain("transition");
    expect(paused.flatMap(partsOf)).toContain(":root[data-quiet] .spinner-cell");
    expect(paused.flatMap(partsOf)).not.toContain(":root[data-quiet] .spinner");

    /* THE mutant, and the bug this replaced: pausing `*`. An entrance animation — `rl-msg-in`,
       `rl-fade-in` — starts at `opacity: 0`, so freezing one at its first frame leaves the thing
       invisible for as long as the window stays unfocused; a transcript an agent was talking into
       went blank. So every selector the quiet rules pause must name an animation that never ends —
       or the shimmer, which ends on purpose (three sweeps, the 2026-10-12 power audit) and has no invisible frame:
       paused mid-sweep it is the words with the band standing on them. A generating frame's fill is the
       same: three fills, and paused mid-fill it is the frame partly filled, its outline always drawn. */
    const shimmer = new Set(RULES.find((r) => r.selectors.includes(".shimmer-text"))!.selectors);
    for (const part of paused.flatMap(partsOf)) {
      if (!part.startsWith(":root[data-quiet] ")) continue;
      const target = part.slice(":root[data-quiet] ".length);
      const decls = RULES.filter((r) => partsOf(r).includes(target)).map((r) => r.body);
      // `animation: none` under prefers-reduced-motion is the global kill, not a declaration.
      const declaring = decls.filter((b) => /(^|;|\s)animation: /.test(b) && !b.includes("animation: none"));
      expect(declaring.length, `${target} is paused when quiet but declares no animation`).toBeGreaterThan(0);
      for (const b of declaring) {
        if (shimmer.has(target)) { expect(b, target).toContain("animation: shimmer-text"); continue; }
        if (target === ".gen-frame > i") { expect(b, target).toContain("animation: gen-fill"); continue; }
        expect(b, `${target} is paused when quiet but its animation ends`).toContain("infinite");
      }
    }

    /* Low power drops the edge blur, which re-filters on every frame an agent writes under it; the
       mask still fades the edge. Only under Low Power: a blur that left with focus would change the
       window as someone clicked back into it. So do a hero prompter's transcript and Reduce
       Transparency. */
    for (const sel of [':root[data-quiet="always"] .transcript', ':root[data-quiet="always"] .page-scroll > .page-content', '.session-pane[data-composer="hero"] .transcript']) {
      expect(bodiesFor(sel).join(" "), sel).toContain("filter: none");
    }
    expect(RULES.flatMap((r) => r.selectors).filter((sel) => sel.startsWith(":root[data-quiet] ") && /transcript|page-content/.test(sel))).toEqual([]);
    expect(css).toMatch(/@media \(prefers-reduced-transparency: reduce\) \{\s*\.transcript, \.page-scroll > \.page-content \{ filter: none; \}/);

    // One ping per session, in the pane you are in — not a second forever-animating dot per sidebar row.
    expect(bodiesFor(".item-status::after").join(" ")).toContain("content: none");
  });

  it("the simulator's frame takes every measurement from the pane, and focus follows its corner", () => {
    /* The border's thickness and both corners are functions of how much room the picture got, so
       they arrive as custom properties rather than as numbers here — what the stylesheet owns is
       that it USES them. The focus ring is the one with a trap behind it: the picture's corner is a
       `clip-path` and a box-shadow is drawn from the border box, so a ring on the picture is a
       rectangle around a rounded screen. Framed, it goes on the frame, which has a real radius. */
    const chassis = bodiesFor('.sim-chassis[data-frame="drawn"]').join(" ");
    expect(chassis).toContain("padding: var(--sim-bezel)");
    expect(chassis).toContain("border-radius: var(--sim-outer-r)");
    expect(bodiesFor('.sim-screen:focus-visible .sim-chassis[data-frame="drawn"]').join(" ")).toContain("var(--ring-focus)");
    expect(bodiesFor('.sim-screen:focus-visible .sim-chassis[data-frame] .sim-picture').join(" ")).not.toContain("var(--accent)");

    /* The frame Realm draws for a device it ships no picture of is Realm's own surface: a
       translucent lift off the pane's ground, and nothing in it imitates hardware — no metal
       gradient, no nubs for the volume keys. THE MUTANT is `--fill-1`, the obvious surface: this
       pane's ground is dark in BOTH faces, so a fill off the neutral ladder is a white slab around
       the device on the light one. */
    expect(chassis).toContain("background: var(--sim-chassis-fill)");
    expect(RULES.flatMap(partsOf).filter((sel) => /\.sim-(rail-key|mockup)/.test(sel))).toEqual([]);

    /* The device sits straight on the pane: no card, border or shadow laid behind it. THE MUTANT is
       a `::before` on the chassis (it was a raised squircle panel around the phone). */
    expect(RULES.flatMap(partsOf).filter((sel) => /\.sim-chassis[^,\s]*::(before|after)/.test(sel))).toEqual([]);
    expect(chassis).not.toContain("box-shadow");

    /* The status pill's padding is the same on both sides, so the dot is not nearer an edge than the word. */
    const status = bodiesFor(".sim-toolbar-status").join(" ");
    expect(status).toMatch(/padding: 0 10px;/);
    // The dot's halo paints outside its box, so the dot is set in by the halo's width to keep the visible edge even.
    const dot = bodiesFor(".sim-status-dot").join(" ");
    const halo = dot.match(/outline: (\d+)px solid/)?.[1];
    expect(halo).toBeDefined();
    expect(dot).toContain(`margin-left: ${halo}px;`);

    /* The device art, which lies OVER the stream. It must never take a press meant for the device,
       and focus traces the ART's own silhouette — a box-shadow there is a rectangle whose corners
       show through the frame's transparent ones, which is a blue L in each corner of a black
       iPhone. `drop-shadow` follows rendered alpha. */
    expect(bodiesFor(".sim-art").join(" ")).toContain("pointer-events: none");
    expect(bodiesFor(".sim-screen:focus-visible .sim-art").join(" ")).toContain("drop-shadow");

    /* Painted, the corner is a superellipse concentric with the one the picture is clipped to — and
       `border-radius` is 0 under the painter, so the focus ring has to move to the painter with it
       or it draws a blue rectangle around a rounded device. */
    const painted = bodiesFor(':root[data-squircle] .sim-chassis[data-frame="drawn"]').join(" ");
    expect(painted).toContain("background: paint(rl-squircle)");
    expect(painted).toContain("--sq-fill: var(--sim-chassis-fill)");
    expect(painted).toContain("--sq-radius-top: var(--sim-outer-r)");
    const paintedFocus = bodiesFor(':root[data-squircle] .sim-screen:focus-visible .sim-chassis[data-frame="drawn"]').join(" ");
    expect(paintedFocus).toContain("box-shadow: none");
    expect(paintedFocus).toContain("--sq-ring: var(--accent)");

  });

  it("a device pick's picture is of the device: Realm's boxes and the silenced tooltip leave it at once", () => {
    /* The picture is the window's own capture, two frames after the press. THE MUTANT is the tooltip
       left to its own exit — a fade that outlasts those frames, so the picture carried the box's
       "Green curry — Button" across the row it was a picture of. */
    const hidden = bodiesFor(":root[data-pick-capture] :is(.sim-ax, .tooltip)").join(" ");
    expect(hidden).toContain("visibility: hidden");
    expect(hidden).toContain("transition: none");
  });

  it("the device's controls over it and under it are one pill", () => {
    /* The toolbar over the device, and under it the Record control, the recording it becomes and a
       phone's offer to go live: one height, fill, corner and lift, so above and below read as one
       instrument around the device. THE MUTANT: a row under the device in a material of its own —
       the `.btn` the Record control was, whose painter trades the lift for a ring. */
    const pill = RULES.find((r) => partsOf(r).includes(".sim-toolbar") && partsOf(r).includes(".sim-record-start"));
    expect(pill && partsOf(pill).sort()).toEqual([".sim-live", ".sim-record-start", ".sim-recording", ".sim-toolbar"]);
    // Its lift is the object surface every file and Library item wears too (asserted with them below).
    for (const decl of ["height: 32px", "border-radius: var(--r-pill)", "background: var(--fill-1)", "box-shadow: var(--rl-object-shadow)"]) {
      expect(pill!.body).toContain(decl);
    }
    // Show live and Stop are the shared `btn sm`, on the pill's curve so the corners stay concentric
    // — or Stop is a squircle in a capsule. Its own size or fill would be a skin of its own.
    const inner = bodiesFor(":is(.sim-live, .sim-recording) > .btn").join(" ");
    expect(inner).toContain("border-radius: var(--r-pill)");
    expect(inner).not.toMatch(/--btn-h|height|background/);
    for (const pill of [".sim-live", ".sim-recording"]) expect(bodiesFor(pill).join(" "), pill).toContain("padding: 2px 2px 2px 12px");
    expect(bodiesFor(".sim-toolbar .icon-btn").join(" ")).toContain("border-radius: var(--r-pill)");
  });

  it("the device toolbar's budget is its own rule's arithmetic", () => {
    /* `toolbar-fit.ts` decides how many presses a narrow pane keeps from these numbers: the pill's
       padding, its gaps, the 28px buttons and the rule between the state and them (its hairline
       counted as a whole pixel). Change the toolbar's box and the budget stops describing it —
       buttons clip, or fold into the overflow with room to spare. */
    const bar = bodiesFor(".sim-toolbar").join(" ");
    const [padTop, padRight, padBottom, padLeft] = /padding: (\d+)px (\d+)px (\d+)px (\d+)px/.exec(bar)!.slice(1).map(Number) as [number, number, number, number];
    expect(padTop).toBe(padRight);
    expect(padBottom).toBe(padTop);
    const gap = Number(/gap: (\d+)px/.exec(bar)?.[1]);
    const margin = Number(/margin: 0 (\d+)px/.exec(bodiesFor(".sim-toolbar-rule").join(" "))?.[1]);
    const width = /width: var\((--h-[a-z]+)\)/.exec(bodiesFor(".icon-btn").join(" "))?.[1];
    const button = Number(new RegExp(`${width}: (\\d+)px`).exec(tokensCss)?.[1]);
    expect(TOOLBAR_BUTTON).toBe(button + gap);
    // The state's pill sits concentric in the toolbar's rounded end: as far in from the left as from the top and bottom.
    const barHeight = Number(/height: (\d+)px/.exec(bar)?.[1]);
    const pillHeight = Number(/height: (\d+)px/.exec(bodiesFor(".sim-toolbar-status").join(" "))?.[1]);
    expect(padLeft).toBe((barHeight - pillHeight) / 2);
    expect(TOOLBAR_CHROME).toBe(padLeft + padRight + 1 + 2 * margin + button + 2 * gap);
  });

  it("preserves the band’s outer edge when its goal and plan strips stack", () => {
    const ring = "--sq-ring-w: var(--hairline-w)";
    for (const sel of [".composer-goal", ".composer-todos", ".composer-overstrip"])
      expect(bodiesFor(`:root[data-squircle] ${sel}`).join(" "), sel).toContain(ring);
    // Every pair the band can actually stack, in DOM order: goal, plan, over-strip.
    const STACKED = [".composer-goal + .composer-todos", ".composer-goal + .composer-overstrip", ".composer-todos + .composer-overstrip"];
    for (const sel of STACKED) {
      const body = bodiesFor(`:root[data-squircle] ${sel}`).join(" ");
      expect(body, sel).toContain("--sq-ring-open: top");
      expect(body, sel).not.toMatch(/--sq-ring-w:\s*0/);
      expect(body, sel).toContain("--sq-radius-top: 0px");
      // …and the same corner under the fallback, where the radius is the browser's rather than the
      // worklet's: a pair squared in one path and rounded in the other is one seam in two shapes.
      expect(bodiesFor(sel).join(" "), sel).toContain("border-radius: 0");
    }
  });

  it("hides the drawn caret while the quick chat panel folds in or out", () => {
    expect(bodiesFor(':root[data-surface="quick-chat"][data-panel-tween] .caret-layer').join(" ")).toContain("visibility: hidden");
  });

  it("the quick chat's window edge is the one line that answers the pointer, and the drag glow is the whole of the drop", () => {
    /* The border is the window's own, stated ahead of the overlay shadow's hairline so it paints
       over it, and it has its own token pair because it is the only edge in the app with a hover
       state to go to. Nothing is drawn on the PROMPTER for a drag: the glow is the affordance, and
       an accent line across the card was a second mark for one drag. */
    const rest = bodiesFor(".quick-chat").join(" "), hover = bodiesFor(".quick-chat:hover").join(" ");
    expect(rest).toContain("box-shadow: var(--shadow-window-edge), var(--shadow-float)");
    expect(hover).toContain("box-shadow: var(--shadow-window-edge-hover), var(--shadow-float)");
    expect(rest).toContain("transition: box-shadow var(--dur-hover)");
    /* The glow is ONE layer over the reading area, and the containment is what makes that possible.
       It used to span the window, which ringed the prompter too — and because a backdrop-filter may
       never wash across the card, the wash had to sit under the dock while a SECOND element carried
       the stroke above it just to close the rectangle's bottom edge. A box that stops at the
       prompter has no card over any of its four sides, so the split is gone with the reason for it.
       THE mutant: bring `.quick-chat-drop-ring` back. */
    expect(RULES.flatMap((r) => r.selectors).filter((sel) => sel.includes("drop-ring"))).toEqual([]);
    const glow = bodiesFor(".quick-chat .session-drop").join(" ");
    expect(glow).toContain("inset: 6px");
    // All four corners on the window's own curve less that inset — the bottom pair included, so the
    // ring reads as a rounded rectangle above the prompter and not a box the card has cut off.
    expect(glow).toContain("border-radius: var(--r-lg)");
    // The stroke is the shared rule's, inherited rather than restated — one description of the ring.
    expect(bodiesFor(".session-drop").join(" ")).toContain("var(--shadow-selection-thin)");
    expect(bodiesFor(".session-drop").join(" ")).toContain("pointer-events: none");
    // The positioning parent it hangs off is the body, and the body holds no dock.
    expect(bodiesFor(".quick-chat-body").join(" ")).toContain("position: relative");
    // The label is on the SURFACE, never accent-on-accent: the wash behind it is already tinted.
    expect(bodiesFor(".quick-chat-drop-label").join(" ")).toContain("background: var(--fill-1)");
    expect(RULES.flatMap((r) => r.selectors).filter((sel) => sel.includes(".quick-chat[data-dropping]"))).toEqual([]);
    // Both faces carry the pair: an edge that exists in one mode only is the bug this catches.
    const light = [...tokensCss.matchAll(/:root\[data-mode="light"\]\s*\{([^}]*)\}/g)].map((m) => m[1]!).join("\n");
    for (const token of ["--window-ring:", "--window-ring-hover:"]) {
      expect(tokensCss, token).toContain(token);
      expect(light, token).toContain(token);
    }
  });

  it("the commit dock wears the prompter as a session does, on nothing: no fill behind it, no rule above it", () => {
    // The lifted prompter's face and raised lift; the old card's fill-1 face and hairline ring are
    // what made the dock read as a second, older prompter.
    const card = bodiesFor(".commit-card").join(" ");
    expect(card).toContain("background: var(--commit-face)");
    expect(card).toContain("box-shadow: var(--shadow-raised)");
    expect(bodiesFor(":root[data-squircle] .commit-card").join(" ")).toContain("--sq-fill: var(--commit-face)");
    // No ring at rest or in focus.
    expect(bodiesFor(":root[data-squircle] .commit-card").join(" ")).toContain("--sq-ring-w: 0px");
    expect(RULES.filter((r) => r.selectors.some((sel) => sel.includes(".commit-card:focus-within")))).toEqual([]);
    // The removed form: the dock used to be a raised strip behind a hairline. Both must stay gone —
    // the list already dissolves into the card, and either one draws that seam twice.
    const dock = bodiesFor(".diff-commit").join(" ");
    expect(dock).not.toContain("background:");
    expect(dock).not.toContain("border-top:");
  });

  it("the commit field keeps its scrollbar, because nothing auto-grows it the way .composer-input grows", () => {
    // Inheriting the composer's `scrollbar-width: none` hid the only sign a message runs on.
    expect(bodiesFor(".commit-message").join(" ")).not.toContain("scrollbar-width: none");
    expect(bodiesFor(".commit-message").join(" ")).not.toContain("max-height");
    // It takes its bar from the shared scroller list rather than a rule of its own now, so
    // membership of that list is what the guarantee rests on.
    expect(SCROLLERS).toContain(".commit-message");
  });

  it("the changes list clears the whole ramp, and reads its depth from the same --fade-h the ramp does", () => {
    // Scrolled to the end, the last row must not sit in the dissolve. A fraction of the depth (it
    // was 20px against 44) left the filename you scrolled down for half faded under the ramp.
    expect(bodiesFor(".diff-list").join(" ")).toContain("padding-bottom: var(--fade-h)");
    expect(bodiesFor(".diff-list-wrap").join(" ")).toContain("--fade-h: 44px");
    // One declaration of the number, on the wrapper, inherited by the scroller that masks itself.
    expect(bodiesFor(".diff-list").join(" ")).not.toContain("--fade-h:");
  });

  it("the sidebar list dissolves with the app's shared mask, only where rows run past an end, and starts close under the profile", () => {
    /* It wore a mask of its own that was always drawn, so its first row sat a whole band (12px, and 4
       more) under the profile to stay out of a fade with nothing under it — the gap the owner asked to
       close (10-04). It takes the shared dissolve now (`data-dissolve`, set by Sidebar.tsx through
       `useDissolve`): a mask that appears at an end only while rows run past it. THE mutants: the
       static ramp back on the scroller, or the band's depth back in its top padding. */
    const body = bodiesFor(".space-body").join(" ");
    expect(body).not.toContain("mask-image");
    expect(bodiesFor(".sb-title").join(" ")).toContain("margin-bottom: 4px");
    // The depths the shared mask reads are still declared once, on the list, for the scroller to inherit.
    expect(bodiesFor(".sb-list").join(" ")).toContain("--fade-h: 44px");
    expect(bodiesFor(".sb-list").join(" ")).toContain("--fade-top-h: 12px");
    expect(body).not.toContain("--fade-h:");
    // Still a mask and nothing painted over the rows: a blur over this translucent column composites
    // toward black, and a wash to a fixed tone stripes the material.
    expect(body).not.toContain("backdrop-filter");
    expect(body).not.toContain("background:");
    expect(RULES.filter((r) => r.selectors.some((sel) => sel.includes(".space-fade")))).toEqual([]);
  });

  /* Dropping a file anywhere on the session pane. jsdom has no compositing, so the one thing these
     can hold is the LAYERING and the degradations — how it actually paints is what
     `session-drop-live.mjs` samples. */
  it("the pane's drop glow passes UNDER the prompter, the way the transcript does", () => {
    const glow = bodiesFor(".session-drop").join(" ");
    // The bug this refuses to repeat: a blurring band that outranked the prompter cut a stripe
    // straight across the hero card (prompter-fade-live.mjs). The dock is layer 2; this is 1.
    expect(zIndexOf(glow, tokensCss)).toBeLessThan(zIndexOf(bodiesFor(".composer-dock").join(" "), tokensCss));
    // Inset from the panel edge: flush, a four-way split's rings would run into each other and the
    // two panes would read as one target.
    expect(glow).toContain("inset: 6px");
    // It advertises the drop; it must never eat it.
    expect(glow).toContain("pointer-events: none");
    // The pane is the positioned ancestor the glow hangs off, not whatever happens to be above it.
    expect(bodiesFor(".session-pane").join(" ")).toContain("position: relative");
  });

  it("the glow is an inner ring that dissolves inward, and the blur is masked on its own layer", () => {
    const glow = bodiesFor(".session-drop").join(" ");
    // Both insets: the sharp ring, then the soft fall-off behind it. A flat overlay is what this is
    // deliberately not.
    expect(glow).toContain("box-shadow: var(--shadow-selection-thin), var(--shadow-session-drop-glow)");
    const soft = bodiesFor(".session-drop::before").join(" ");
    expect(soft).toContain("mask-image: radial-gradient");
    /* And it does NOT blur its backdrop, which it used to: the pane under it is the window ground at
       `--pane-alpha` over the macOS material, and a filter over a translucent surface filters the
       window's own transparency toward black — the glow came out as a dark square. THE mutant is
       putting the blur back, which looks like an improvement in a diff. */
    expect(soft).not.toContain("backdrop-filter");
    // The mask stays on the pseudo-element rather than the parent: a masked ancestor clips the ring.
    expect(glow).not.toContain("mask-image");
  });

  it("has nothing left for reduced transparency to take off the glow", () => {
    /* There used to be a carve-out here dropping the glow's backdrop blur under the preference. The
       blur is gone at every setting now, so a rule naming it would be dead code that reads as
       coverage. The ring is on `.session-drop` itself and is still never touched by a preference
       about translucency — an affordance may not be taken away by one. */
    const reduced = blockAfter("@media (prefers-reduced-transparency: reduce)").replace(/\s+/g, " ");
    expect(reduced).not.toContain(".session-drop");
    expect(bodiesFor(".session-drop").join(" ")).toContain("box-shadow: var(--shadow-selection-thin), var(--shadow-session-drop-glow)");
  });

  it("a disabled quiet button stays dark under the cursor — the hover fill is guarded like .btn's", () => {
    // Unguarded, "Commit only" with nothing staged still lit up on hover: a control that answers
    // the pointer while refusing the click.
    expect(RULES.some((r) => r.selectors.includes(".btn-quiet:hover"))).toBe(false);
    expect(bodiesFor(".btn-quiet:hover:not(:disabled)").join(" ")).toContain("background: var(--fill-2)");
    // The base `button:disabled` already dims it; a .btn-quiet copy of that opacity says it twice.
    expect(RULES.some((r) => r.selectors.includes(".btn-quiet:disabled"))).toBe(false);
  });

  it("an attachment is ONE square for every file, in the prompter and the sent message alike", () => {
    const tile = bodiesFor(".attach-tile").join(" ");
    // Both sides come off one property, so a tile cannot be resized in one direction alone.
    expect(tile).toContain("--attach-tile: 64px");
    expect(bodiesFor(".attachment-more").join(" ")).toContain("--attach-tile: 64px");
    expect(tile).toContain("width: var(--attach-tile)");
    expect(tile).toContain("height: var(--attach-tile)");
    // One size: the sent message's square is the prompter's. THE mutant: a size of its own back on it.
    expect(RULES.some((r) => r.selectors.some((sel) => sel.startsWith(".msg-user-files .attach")))).toBe(false);
    // Nothing else sets the size but a tab's card, which is not a file's square.
    const sizers = RULES.filter((r) => /(^|[;\s])--attach-tile\s*:/.test(r.body)).flatMap((r) => r.selectors);
    expect(sizers.sort()).toEqual(['.attach-tile', '.attach-tile[data-layout="card"]', ".attachment-more"].sort());
    // "+N" is the same square, so the row ends on the shape it is made of.
    const more = bodiesFor(".attachment-more").join(" ");
    expect(more).toContain("width: var(--attach-tile)");
    expect(more).toContain("height: var(--attach-tile)");
    expect(more).toContain("border-radius: var(--r-md)");
    const art = bodiesFor(".attach-art").join(" ");
    expect(art).toContain("background: var(--fill-2)");
    expect(art).toContain("box-shadow: var(--rl-object-shadow)");
    expect(art).toContain("border-radius: var(--r-md)");
    expect(art).toContain("corner-shape: var(--corner-md)");
    // The well clips the picture; the TILE must not, or it would clip its remove button's press.
    expect(art).toContain("overflow: hidden");
    expect(tile).not.toContain("overflow: hidden");
    /* The tile is a <span>, so without a display of its own it is an INLINE box and both lengths
       above are dead letters: in the transcript's ordinary flex <li> the sent tile collapsed to 0×0. */
    expect(tile).toContain("display: inline-block");
  });

  /* design.md: nested radii are concentric, the outer rung the inner one plus the gap. The square's
     corner is `--r-md` inside the prompter's `--r-squircle`, so the row's inset is their difference.
     THE mutants: a fixed inset, or a square on another rung. */
  it("seats the prompter's squares concentric with the card's corner", () => {
    const row = bodiesFor(".composer-attachments.composer-files").join(" ");
    expect(row).toContain("--attach-inset: calc(var(--r-squircle) - var(--r-md))");
    expect(row).toContain("padding: var(--attach-inset) var(--attach-inset) 0");
    expect(row).toContain("flex-wrap: nowrap");
    expect(row).toContain("overflow: hidden");
    expect(bodiesFor(".composer-files[data-expanded]").join(" ")).toContain("flex-wrap: wrap");
  });

  it("indents attachments, tabs, refs, and notes to the text column past the + gutter in one-row layouts only", () => {
    const gutter = bodiesFor(".composer-dock[data-prompter]").join(" ");
    expect(gutter).toContain("--composer-line-pad: var(--sp-2)");
    expect(gutter).toContain("--composer-line-gap: var(--sp-1)");
    expect(gutter).toContain("--composer-input-pad: var(--sp-1-5)");
    expect(gutter).toContain("--composer-plus-size: var(--h-sm)");
    expect(gutter).toContain("--composer-gutter: calc(var(--composer-line-pad) + var(--composer-plus-size) + var(--composer-line-gap) + var(--composer-input-pad))");

    const line = bodiesFor(".composer-dock[data-prompter] .composer-line").join(" ");
    expect(line).toContain("gap: var(--composer-line-gap)");
    expect(line).toContain("padding: var(--composer-line-pad)");

    const plus = bodiesFor(".composer-dock[data-prompter] .composer-line .composer-opts .composer-attach").join(" ");
    expect(plus).toContain("width: var(--composer-plus-size)");
    expect(plus).toContain("margin-inline-start: 0");

    const input = bodiesFor(".composer-dock[data-prompter] .composer-line :is(.composer-highlight, .composer-input, .composer-hint)").join(" ");
    expect(input).toContain("padding: var(--composer-text-inset) var(--composer-input-pad)");

    const indented = bodiesFor(".composer-dock[data-prompter] .composer > :is(.composer-attachments, .composer-refs, .composer-attach-note)").join(" ");
    expect(indented).toContain("padding-inline-start: var(--composer-gutter)");

    // Classic keeps the concentric corner inset and never receives --composer-gutter.
    const unguarded = RULES.filter((r) => r.body.includes("--composer-gutter") && r.selectors.some((s) => !s.includes("[data-prompter]")));
    expect(unguarded).toEqual([]);

    // The Quick Chat companion panel aligns attachments to column 2 past its grid-column-1 "+" button.
    const panel = bodiesFor(':root[data-surface="quick-chat"] .quick-chat .composer > :is(.composer-attachments, .composer-refs, .composer-attach-note)').join(" ");
    expect(panel).toContain("grid-column: 2 / -1");
    expect(panel).toContain("padding-inline-start: var(--sp-2)");
    expect(panel).toContain("-webkit-app-region: no-drag");
  });

  /* A file is one square wherever it travels with a message. THE mutants: the chip layout's rules
     back in the stylesheet, or the queue giving its squares a size of their own. */
  it("draws a file one way: no chip layout left, and a queued message's squares at the prompter's size", () => {
    expect(RULES.filter((r) => r.selectors.some((s) => s.includes(".attachment-chip"))).map((r) => r.selectors.join(", "))).toEqual([]);
    expect(RULES.filter((r) => r.body.includes("--attach-tile") && r.selectors.some((s) => s.includes("queue")))).toEqual([]);
    const row = bodiesFor(".composer-queue-item .queue-files").join(" ");
    expect(row).toContain("flex-wrap: nowrap");
    expect(bodiesFor(".composer-queue-item .queue-files > li[data-overflow]").join(" ")).toContain("visibility: hidden");
  });

  /* A picture's edge (design.md: images get a one-device-pixel inset outline) is what keeps a white
     page apart from a light card. THE mutants: the edge dropped, or drawn as a box-shadow on the
     painted well, where it traces the square box the well's clip cuts at the corners. */
  it("draws a picture's square with the picture edge, on the painted curve under the squircle", () => {
    const edge = bodiesFor(".attach-tile[data-image] .attach-art::before").join(" ");
    expect(edge).toContain("box-shadow: var(--shadow-picture-edge)");
    expect(edge).toContain("position: absolute; inset: 0");
    const painted = bodiesFor(":root[data-squircle] .attach-tile[data-image] .attach-art::before").join(" ");
    expect(painted).toContain("background: paint(rl-squircle)");
    expect(painted).toContain("box-shadow: none");
    expect(painted).toContain("--sq-fill: transparent");
    expect(painted).toContain("--sq-ring: var(--picture-outline); --sq-ring-w: var(--hairline-w)");
    expect(painted).toContain("--sq-radius-top: var(--r-md); --sq-radius-bottom: var(--r-md)");
  });

  /* THE mutants: the row folding on a rung of its own, or to a height other than none. */
  it("folds the row away with its last square, on the square's exit rung", () => {
    expect(bodiesFor(".composer-files[data-folding]").join(" ")).toContain("animation: rl-attach-row-out var(--dur-exit) var(--ease-out) forwards");
    expect(bodiesFor(".composer-attach-item[data-leaving] > .attach-tile").join(" ")).toContain("var(--dur-exit) var(--ease-out)");
    const fold = css.slice(css.indexOf("@keyframes rl-attach-row-out"));
    expect(fold.slice(0, fold.indexOf("} }") + 3).replace(/\s+/g, " ")).toContain("from { height: var(--fold-from); } to { height: 0; padding-top: 0; }");
  });

  /* THE mutants: the folding square on the plain exit, or shrinking from its centre, where the row's
     foot still cuts it. */
  it("shrinks a last square with its row, into the row's top", () => {
    expect(bodiesFor(".composer-attach-item[data-leaving][data-fold] > .attach-tile").join(" ")).toContain("animation-name: rl-attach-fold; transform-origin: top;");
    const fold = css.slice(css.indexOf("@keyframes rl-attach-fold"));
    expect(fold.slice(0, fold.indexOf("} }") + 3).replace(/\s+/g, " ")).toContain("to { opacity: 0; transform: scale(0); }");
  });

  it("a square arrives and leaves on a plain fade under Reduce motion, the system's or the app's", () => {
    // The app's setting is the same media query (main emulates it), so one block covers both.
    const reduced = blocksAfter("@media (prefers-reduced-motion: reduce)").join(" ").replace(/\s+/g, " ");
    expect(reduced).toContain(".composer-attach-item[data-enter] > .attach-tile { animation: rl-attach-in var(--dur-enter) var(--ease-fade) both !important; }");
    expect(reduced).toContain(".composer-attach-item[data-leaving] > .attach-tile { animation: rl-attach-out var(--dur-exit) var(--ease-fade) forwards !important; }");
  });

  it("a file with no picture is its mark and two lines of its name, inside the square", () => {
    const name = bodiesFor(".attach-name").join(" ");
    expect(name).toContain("-webkit-line-clamp: 2");
    expect(name).toContain("font-size: var(--t-micro)");
    expect(name).toContain("color: var(--ink-2)");
    expect(bodiesFor(".attach-face").join(" ")).toContain("inset: 0");
  });

  it("the remove button shows for the pointer and the keyboard, and reads over any picture", () => {
    const remove = bodiesFor(".attach-remove").join(" ");
    expect(remove).toContain("opacity: 0");
    expect(remove).toContain("background: var(--ink)");
    // A ring of the ground it stands on keeps the ink disc apart from a picture of the same colour.
    expect(remove).toContain("box-shadow: var(--shadow-attachment-remove)");
    expect(tokensCss).toContain("--shadow-attachment-remove: 0 0 0 1.5px var(--canvas);");
    expect(bodiesFor(".attach-tile:is(:hover, :focus-within) .attach-remove").join(" ")).toContain("opacity: 1");
    // It presses past its disc.
    expect(bodiesFor(".attach-remove::before").join(" ")).toContain("inset: calc(-1 * var(--sp-1-5))");
  });

  it("the open control fills the tile and draws nothing — the well underneath already has the ring", () => {
    const open = bodiesFor(".attach-open").join(" ");
    // `inset: 0` is what keeps `.attach-art`'s own `inset: 0` resolving against the 44px square: the
    // art is now the button's child, so a button that merely wrapped the tile would collapse it.
    expect(open).toContain("position: absolute");
    expect(open).toContain("inset: 0");
    expect(open).toContain("border: none");
    expect(open).toContain("background: none");
    expect(open).toContain("padding: 0");
    // A drop target's cursor must not promise a zoom the file cannot do: only a tile main has
    // confirmed is media gets zoom-in, and the mark only lands once that answer is back. Every other
    // tile is a button that opens its file, and points like one (the pointer rule, by tag).
    expect(open).not.toContain("cursor:");
    expect(bodiesFor(".attach-tile[data-media] .attach-open").join(" ")).toContain("cursor: zoom-in");
  });

  it("a page's type label stands on its own dark disc, so it reads over a white page and a black one", () => {
    const ext = bodiesFor(".attach-ext").join(" ");
    expect(ext).toContain("background: rgb(0 0 0 / .62)");
    expect(ext).toContain("color: var(--on-media)");
    expect(ext).toContain("border-radius: var(--r-xs)");
  });

  it("sent attachments stack ABOVE the bubble, in a column that keeps the transcript's right edge", () => {
    const row = bodiesFor(".msg-user-row").join(" ");
    expect(row).toContain("flex-direction: column");
    expect(row).toContain("align-items: flex-end");
    // Not inside the bubble: the tiles are a list of their own, and the bubble is a sibling.
    expect(bodiesFor(".msg-user-files").join(" ")).toContain("list-style: none");
  });

  it("the bypass pills speak a tone PAIR (StatusPill), not a hand-rolled color-mix", () => {
    /* The invariant is the pair — an ink token and its matching tint — rather than which hue it is.
       Both moved orange → red when the permission chip joined the mode chip in one control (see the
       Full-access test above); what must not come back is the ad-hoc `color-mix` these replaced. */
    const pill = bodiesFor(".bypass-confirm").join(" ");
    expect(pill).toContain("color: var(--red)");
    expect(pill).toContain("background: var(--red-tint)");
    // The chip's half of the pair is its HOVER now — see the test below for why it rests unfilled.
    const lifted = bodiesFor(".ghost-chip[data-warning]:hover:not([data-static])").join(" ");
    expect(lifted).toContain("--fill: var(--red-tint)");
    for (const body of [pill, bodiesFor('.ghost-chip[data-warning]').join(" "), lifted]) {
      expect(body).not.toMatch(/(?:color|background|--fill):\s*color-mix/);
    }
  });

  it("the permission control rests as a glyph and a word — Full access keeps its tone on the ink alone", () => {
    /* Codex's control, which the owner holds up as the bar: no fill and no highlight, an icon and a
       label. The red wash Full access used to rest on was a second warning laid under the first, and
       the only resting fill on a row of unfilled chips. THE mutant: put `--fill: var(--red-tint)` back
       on the resting rule. */
    const rest = bodiesFor(".ghost-chip[data-warning]").join(" ");
    expect(rest).toContain("color: var(--red)");
    expect(rest).not.toMatch(/--fill|background/);
    // …and the hover keeps the tone, so pointing at the chip never reads as the warning going away.
    expect(bodiesFor(".ghost-chip[data-warning]:hover:not([data-static])").join(" ")).toContain("color: var(--red)");
  });

  it("sidebar actives are a fill alone — SidebarNav has no accent tick and no weight bump", () => {
    expect(RULES.some((r) => r.selectors.includes(".item[data-active]::before"))).toBe(false);
    const active = bodiesFor(".item[data-active] .item-row").join(" ");
    expect(active).toContain("color: var(--ink)");
    expect(active).not.toContain("font-weight");
    // the fills stay TRANSLUCENT (--fill-3), the W1 vibrancy carve-out for the material column
    expect(bodiesFor(".item[data-active]").join(" ")).toContain("background: var(--fill-3)");
  });

  it("a painted control's state fills are DATA, so no state rule can out-specify the painter", () => {
    /* The bug this pins, found on a hover: `.btn.primary:hover:not(:disabled)` is (0,4,0) and
       `:root[data-squircle] .btn` is only (0,3,0), so hovering a primary button replaced
       `background: paint(rl-squircle)` with a flat colour — over a `border-radius: 0` box, which is
       a hard SQUARE. Every rounded button in the app went square under the pointer.

       Specificity was the wrong thing to fight. The fills are `--fill` now: a state rule sets a
       custom property, the base rule paints `var(--fill)`, the painted rule paints the same
       property through the worklet, and there is nothing left for a state to win. So the invariant
       is not "the painted rule is specific enough" — it is "no state rule declares `background` at
       all", which is checkable and stays true as states are added. */
    const painted = [".btn", ".ghost-chip", ".palette-opt"];
    const offenders = RULES.flatMap((r) => r.selectors.map((sel) => ({ sel, body: r.body })))
      .filter(({ sel }) => !sel.includes("[data-squircle]"))
      .filter(({ sel }) => painted.some((c) => new RegExp(`\\${c}(?![\\w-])`).test(sel)))
      // A state rule is one with a pseudo-class or an attribute past the bare class name.
      .filter(({ sel }) => /:(hover|focus|active|checked|disabled)|\[/.test(sel))
      .filter(({ body }) => /(?:^|[;\s])background(?:-color)?:/.test(body))
      .map(({ sel }) => sel);
    expect(offenders).toEqual([]);
    // …and the painter reads that one property rather than one rule per state. There used to be a
    // `--sq-fill` line per button variant down here; ten rules that had to be kept in step with ten
    // rules above them is the other half of the same mistake. One line for the chips and rows, one
    // for the raised buttons.
    expect(css).toContain("--sq-fill: var(--fill);");
    expect(css.match(/--sq-fill: var\(--fill\)/g)).toHaveLength(2);
  });

  it("a switch is a pill, and the text-field rule cannot reach it", () => {
    /* `.field input` is (0,1,1) and `.switch` is (0,1,0), so a switch inside a field was rendered
       by the TEXT FIELD rule: 30px tall, control radius, field fill. A rounded rectangle with a
       knob in it — which is what "this switch looks like a weird square" was describing. The fix is
       reach, not specificity: a switch is not a text field and must not match the rule at all. */
    const field = RULES.find((r) => r.selectors.some((sel) => sel.startsWith(".field input")) && r.body.includes("height: 30px"));
    const sel = field?.selectors.find((x) => x.startsWith(".field input")) ?? "";
    expect(sel).toContain(":not(.switch)");
    expect(sel).toContain(":not(.checkbox)");
    const sw = bodiesFor(".switch").join(" ");
    expect(sw).toContain("border-radius: var(--r-pill)");
    expect(sw).toContain("height: 20px");
    // Not a squircle: a superellipse on a 32×20 box is a lozenge, which is neither a pill nor a
    // rounded rectangle and reads as a mistake.
    expect(sw).toContain("corner-shape: round");
  });

  it("there is one switch: a 32 x 20 pill whose knob throws 12, and nothing restyles it", () => {
    // The Dec 1 review: one pill switch across the app. Appearance once drew its own 32-wide copy
    // over the 34-wide base, so two switches a page apart were different sizes.
    const sw = bodiesFor(".switch").join(" ");
    expect(sw).toContain("width: 32px");
    expect(sw).toContain("height: 20px");
    expect(bodiesFor(".switch:checked::after").join(" ")).toContain("translate: 12px 0");
    const base = new Set([".switch", ".switch::after", ".switch:hover:not(:disabled)", ".switch:checked", ".switch:checked::after",
      ".switch:checked:hover:not(:disabled)", ".switch:focus-visible", ".switch:disabled"]);
    const restyled = RULES.filter((r) => /\b(width|height|translate|box-shadow|background|border-radius):/.test(r.body))
      .flatMap((r) => r.selectors).filter((sel) => /(?<!:not\()\.switch\b/.test(sel) && !base.has(sel));
    expect(restyled).toEqual([]);
    // The labelled variants are gone: a switch carries no words of its own.
    for (const gone of [".skill-head-switch", ".settings-inline-toggle", ".mcp-enable"]) {
      expect(RULES.some((r) => r.selectors.some((sel) => sel.includes(gone))), gone).toBe(false);
    }
  });

  it("the model picker's Fast mode switch is that switch: its track fades and its knob slides the same way", () => {
    // THE MUTANT: the knob moved by `left` again, which snaps; or a timing, shadow or corner of its own.
    const decls = (sel: string) => bodiesFor(sel).join(";").split(";").map((d) => d.trim().replace(/\s+/g, " "))
      .filter((d) => /^(transition|translate|left|box-shadow|corner-shape|background|width|height|top|border-radius):/.test(d)).sort();
    for (const [mine, theirs] of [[".mp-switch-pill::after", ".switch::after"], [".mp-switch-pill.on::after", ".switch:checked::after"]] as const)
      expect(decls(mine), mine).toEqual(decls(theirs));
    const track = (sel: string) => decls(sel).filter((d) => /^(transition|corner-shape|border-radius|width|height|background):/.test(d));
    expect(track(".mp-switch-pill"), ".mp-switch-pill").toEqual(track(".switch"));
    expect(track(".mp-switch-pill.on")).toEqual(track(".switch:checked"));
  });

  it("there is one radio: an 18 ring with an 8 dot centred by layout", () => {
    const radio = bodiesFor(".radio").join(" ");
    expect(radio).toContain("display: inline-grid");
    expect(radio).toContain("place-items: center");
    expect(radio).toContain("width: 18px");
    expect(radio).toContain("height: 18px");
    const dot = bodiesFor(".radio::after").join(" ");
    expect(dot).toContain("width: 8px");
    expect(dot).toContain("height: 8px");
    // An offset on the dot is how it ended up off to one side (the owner, 12-01).
    expect(dot).not.toMatch(/\b(top|left|margin|translate):/);
    for (const gone of [".sp-radio", ".radio-dot"]) {
      expect(RULES.some((r) => r.selectors.some((sel) => sel.includes(gone))), gone).toBe(false);
    }
  });

  it("an ON switch stays the accent under the pointer: lighter on the dark face, deeper on the light", () => {
    /* `.switch:hover:not(:disabled)` is (0,3,0) and outranks `.switch:checked` (0,2,0), so a lit
       switch used to take the OFF track's grey on hover. The checked hover is its own rule, one
       class more specific, on the accent moved by a per-mode step — never a neutral. */
    const on = bodiesFor(".switch:checked:hover:not(:disabled)").join(" ");
    expect(on).toContain("background: oklch(from var(--accent) calc(l + var(--accent-hover-step)) c h)");
    expect(on).not.toMatch(/--fill-3|--fill-2/);
    // The off track's hover is unchanged.
    expect(bodiesFor(".switch:hover:not(:disabled)").join(" ")).toContain("background: var(--line-strong)");
    const darkBlock = tokensCss.match(/:root \{[^}]*--accent-hover-step:[^}]*\}/)?.[0] ?? "";
    const lightBlock = tokensCss.match(/:root\[data-mode="light"\] \{[^}]*--accent-hover-step:[^}]*\}/)?.[0] ?? "";
    const step = (block: string) => Number(block.match(/--accent-hover-step: (-?[\d.]+);/)?.[1]);
    expect(step(darkBlock)).toBeGreaterThan(0);
    expect(step(lightBlock)).toBeLessThan(0);
  });

  it("a count OVERHANGS its glyph in the rail, and wears the count pill's own colours", () => {
    /* The feed's count used to be a pill in a destination row, where an opaque row sat under it and
       there was width for padding. It is a badge on a 26px button now, and two things have to hold
       or it stops being readable as the same fact:

       It escapes the button. A digit fitted inside 26px alongside a 14px glyph has to go under the
       type floor to clear it — THE mutant is `overflow: hidden` (or dropping `position: relative`,
       which sends it to the nearest positioned ancestor and out of the row entirely).

       It is painted over something OPAQUE. `--orange-tint` is a 14% wash; over a column the user can
       make see-through it is the desktop wearing an orange cast, not a chip. The row gave it an
       opaque ground for free and this has to state it. */
    const badge = bodiesFor(".sb-badge").join(" ");
    // In the rail (Plan 27) the count hangs off the GLYPH's shoulder — Home's and the bell's — and the
    // button around it does not clip it.
    expect(bodiesFor(".rail-glyph").join(" ")).toContain("position: relative");
    expect(bodiesFor(".rail-btn").join(" ")).toContain("overflow: visible");
    expect(badge).toContain("position: absolute");
    expect(badge).toMatch(/top: -\d/);
    expect(badge).toContain("color: var(--orange)");
    expect(badge).toContain("background-color: var(--page)");
    expect(badge).toContain("linear-gradient(var(--orange-tint), var(--orange-tint))");
    // Not under the floor: §type — nothing is set below 11px, badges included.
    expect(badge).toContain("font-size: var(--t-micro)");
    expect(bodiesFor(".item").join(" ")).toContain("border-radius: var(--r-ctl)");
    expect(bodiesFor(".group-label").join(" ")).toContain("font-size: var(--t-small)");
  });

  it("the sidebar's search bar is GONE, rule and token both", () => {
    /* It was a full-width button reading "Search… ⌘K" under the space's name, and it is a glyph in
       the header's actions now. THE mutant this catches is the half-removal: the component deleted
       and its stylesheet left behind, which is how `.search` (a button) and `.search-field` (the
       thing you type in) end up as two rules with one name and nobody able to say which is live.
       `--search-ground` went with it — it existed for that one control's fill on a see-through
       column, and a token with no user is a number the next person has to disprove. */
    expect(RULES.filter((r) => r.selectors.includes(".search"))).toHaveLength(0);
    expect(css).not.toContain("--search-ground");
    expect(tokensCss).not.toContain("--search-ground");
    // The typed field is untouched — it is the Library's, and it never was this one.
    expect(bodiesFor(".search-field").join(" ")).toContain("--search-h: var(--field-height-compact)");
    expect(tokensCss).toContain("--field-height-compact: 32px");
    expect(tokensCss).toContain("--field-height-tall: 44px");
    expect(bodiesFor('.search-field[data-size="tall"]').join(" ")).toContain("--search-h: var(--field-height-tall)");
  });

  it("a painted control's hover FADES — `background-color` has nothing to animate when the background is a paint", () => {
    /* The bug: under the gate a painted control's `background` is `paint(rl-squircle)`, which does
       not interpolate, so the §6 hover declaration animated a property that never changed and every
       painted fill snapped while its unpainted neighbours faded.
       THE mutant: delete `--sq-fill` from either list below. Both rules carry it, because a control
       must have ONE fill timing however the fill is drawn.
       The second half is the registration: an unregistered custom property computes to a token
       stream, and token streams do not interpolate — so `--sq-fill` transitioning at all depends on
       theme/squircle.ts declaring it `<color>`. squircle-live.mjs measures the composited midpoint. */
    for (const sel of [".btn", ".ghost-chip", ".palette-opt"]) {
      expect(bodiesFor(sel).join(" "), sel).toContain(`--sq-fill ${dur("--dur-hover")} var(--ease-out)`);
    }
    const registrar = readFileSync(repoFile("apps/desktop/src/renderer/src/theme/squircle.ts"), "utf8");
    expect(registrar).toContain('{ name: "--sq-fill", syntax: "<color>"');
  });

  it("paints the search field on the compact rung", () => {
    const body = bodiesFor(".search-field").join(" ");
    expect(body).toContain("border-radius: var(--r-sm); corner-shape: var(--corner-sm)");
    const painted = bodiesFor(":root[data-squircle] .search-field").join(" ");
    expect(painted).toContain("--sq-radius-top: var(--r-sm)");
    expect(painted).toContain("--sq-radius-bottom: var(--r-sm)");
    // The field's focus ring goes to the PAINTER. Under the gate its border box is a square, so a
    // box-shadow ring would trace one around a curve the worklet drew correctly underneath.
    const focus = bodiesFor(":root[data-squircle] .search-field:focus-within").join(" ");
    expect(focus).toContain("--sq-ring: var(--accent)");
    expect(focus).toContain("--sq-ring-w: var(--focus-width)");
    expect(focus).toContain("box-shadow: none");
  });

  it("the Skills tab types into the Library's search field, not a bar of its own", () => {
    /* What it had was a `.skills-filter` box with a magnifier inside it and an `<input>` inside
       that — and `.field input` (0,3,1) out-specified the input's own class, so the form's plain
       text-field rule drew a second bordered box within the first. A search bar inside a search bar,
       which is what it looked like.
       THE mutant: drop `:not(.search-field)` from the `.field input` rule and the inner box returns
       wherever a search field sits in a form. */
    // The row and the toggle survive — they are the two controls standing apart. The box, its
    // magnifier and its inner input do not, and a rule with no user is how one comes back.
    expect(css).not.toMatch(/\.skills-filter(?!-row|-toggle)/);
    const panel = readFileSync(repoFile("apps/desktop/src/renderer/src/components/settings/SkillsPanel.tsx"), "utf8");
    expect(panel).toContain("<SearchField");
    expect(panel).not.toContain("skills-filter-input");
    // The toggle beside it is still its own control, and still outside the field's box.
    expect(panel).toContain('className="skills-filter-toggle"');
    const field = RULES.find((r) => r.selectors.some((sel) => sel.startsWith(".field input")) && r.body.includes("height: 30px"));
    expect(field?.selectors.find((x) => x.startsWith(".field input"))).toMatch(/:not\(\.search-field[,)]/);
    // The field's own input sits inside the box, so it is held bare at the form rule's own weight.
    expect(bodiesFor(".field .search-field > input.search-field-input:not(.switch)").join(" ")).toContain("border: none");
  });

  it("buttons are the approved tiers: secondary = the hover rung with the control edge; primary = the accent FILL with the filled highlight and the fill's hover step", () => {
    /* Each state sets `--fill` and the base rule paints it, so a state changes one property instead of
       racing the base on specificity. */
    const btn = bodiesFor(".btn").join(" ");
    expect(btn).toContain("--fill: var(--fill-2)");
    expect(btn).toContain("background: var(--fill)");
    expect(btn).toContain("box-shadow: var(--shadow-control)");
    /* Not painted: the control edge is a box-shadow, which follows `corner-shape` and would trace the
       square border box a painted fill leaves behind. */
    expect(RULES.some((r) => r.selectors.includes(":root[data-squircle] .btn"))).toBe(false);
    const primary = bodiesFor(".btn.primary").join(" ");
    expect(primary).toContain("--fill: var(--accent-fill)");
    expect(primary).toContain("box-shadow: var(--shadow-control-fill)");
    expect(bodiesFor(".btn.primary:hover:not(:disabled)").join(" ")).toContain("--fill: var(--accent-fill-hover)");
  });
});

/** The squircle surfaces. What the CORNER looks like is settled by scripts/squircle-live.mjs, which
 *  measures the composited pixels — jsdom has no layout and no CSS Painting API, so to it
 *  `background: paint(rl-squircle)` and `border-radius: 20px` are the same declaration. What is
 *  checkable here is everything around the shape: that the fallback survives, that the two halves of
 *  the card shadow cannot drift apart, and that the three files involved still agree on the names
 *  they pass between them. */
/** The shared scroller list, read out of the `:where(...)` block it is written in. */
const SCROLLERS = (css.match(/:where\(([^)]*)\)\s*\{\s*scrollbar-width: thin/)?.[1] ?? "")
  .split(",").map((s) => s.replace(/\s+/g, " ").trim()).filter(Boolean);
/** The element that actually scrolls is the last compound of the selector: `.permission-preview
 *  .fd-file` is `.fd-file` doing the scrolling, in a place that gives it a height to overflow. */
const leaf = (sel: string): string => sel.split(" ").pop()!;

describe("the permission card holds what it is asked about", () => {
  /* The owner, 12-21: Antigravity's command ran straight out of the card's right edge, on a tool line
     whose name could not shrink (`.tool-name` is `flex: none; white-space: nowrap`). jsdom has no
     layout, so what is held here is the wiring; approval-card-overflow-live.mjs measures the boxes. */
  it("lets every part of the card shrink to its width, and breaks a word longer than the card", () => {
    // THE MUTANTS: the card's parts or the title left at their content's width, or a long word kept whole.
    expect(bodiesFor(".permission-card > *").join(" ")).toContain("min-width: 0");
    expect(bodiesFor(".permission-head > span").join(" ")).toContain("min-width: 0");
    expect(bodiesFor(".permission-head > span").join(" ")).toContain("overflow-wrap: anywhere");
  });

  it("wraps a tool's name rather than holding it on one line", () => {
    const name = bodiesFor(".permission-tool > .tool-name").join(" ");
    expect(name).toContain("min-width: 0");
    expect(name).toContain("white-space: normal");
    expect(name).toContain("overflow-wrap: anywhere");
  });

  it("wraps a command, and scrolls a long one inside the card at the preview's own height", () => {
    // THE MUTANT: the command cut to one line, or a 30-line script as tall as it is.
    const code = bodiesFor(".cmd-line code").join(" ");
    expect(code).toContain("white-space: pre-wrap");
    expect(code).toContain("overflow-wrap: anywhere");
    const box = bodiesFor(".permission-preview .cmd").join(" ");
    expect(box).toContain("max-height: 300px");
    expect(box).toMatch(/overflow: auto/);
  });
});

describe("the sidebar and Settings carry one signal", () => {
  it("draw no green state: Ready, Granted and a lit row are words, and amber is the one dot", () => {
    /* design.md: amber is only for needs you and failed, with no green or blue dots. Engines' Ready
       wore a green dot and Permissions' Granted green ink (SB / ST-04 audit). THE mutant: either back. */
    const SURFACES = /^(\.sb-|\.rail-|\.item-|\.group-label|\.engine|\.tcc-|\.settings-|\.mcp-|\.market-|\.env-)/;
    const GREEN = /var\(--(rl-success|green|green-tint|color-green)\)/;
    const completedChildTick = '.sb-subagent-status[data-state="done"]';
    expect(bodiesFor(completedChildTick).join(" ")).toContain("color: var(--green)");
    const green = RULES.filter((r) => r.selectors.some((sel) => SURFACES.test(sel) && sel !== completedChildTick) && GREEN.test(r.body))
      .map((r) => r.selectors.join(", "));
    expect(green).toEqual([]);
    // Connections and a space's servers: Connected is a word, and the status dot has no green of its
    // own for it (THE mutant: `.status-dot[data-status="connected"]` back on --green).
    expect(RULES.filter((r) => r.selectors.some((sel) => sel.includes('data-status="connected"')))).toEqual([]);
    expect(bodiesFor('.mcp-state:is([data-state="error"], [data-state="circuit_open"])::before').join(" ")).toContain("var(--orange)");
  });

});

describe("scrollbars", () => {
  const GUARD = ":root:not([data-overlay-scrollbars])";
  const OVERLAY = ":root[data-overlay-scrollbars]";
  /* "We shouldn't be showing scroll bar tracks anywhere in the app" (the owner, 10-12). On an overlay
     Mac the system widens its bar under the pointer and lays a full-height track beside the thumb;
     a transparent track colour on the root is what takes it away (scrollbar-tracks-live.mjs). */
  it("draws no track on an overlay Mac: a thumb colour and a transparent track, said once on the root", () => {
    // THE MUTANT: the overlay rule deleted — the system's lane is back under the pointer.
    expect(bodiesFor(OVERLAY).join(" ")).toMatch(/scrollbar-color:\s*\S.*\stransparent;/);
  });

  it("on a classic Mac, every element states its own colour: no track ever, a thumb only under the pointer", () => {
    // THE MUTANTS: a thumb colour at rest (a line down every scroller), or the bare `:hover` that
    // lit every scroller inside a hovered ancestor by inheritance.
    expect(bodiesFor(`${GUARD} *`).join(" ")).toContain("scrollbar-color: transparent transparent");
    expect(bodiesFor(`${GUARD} *:hover`).join(" ")).toContain("scrollbar-color: var(--line-strong) transparent");
    expect(RULES.filter((r) => r.selectors.includes(GUARD))).toEqual([]);
  });

  it("never colours a track, by either API", () => {
    // THE MUTANT: any `scrollbar-color` whose second value is not transparent, or a
    // `::-webkit-scrollbar-track` given a background — the solid lane the owner asked to be rid of.
    const colours = [...css.matchAll(/scrollbar-color:\s*([^;]+);/g)].map((m) => m[1]!.trim()).filter((v) => v !== "auto");
    expect(colours.length).toBeGreaterThan(2);
    for (const v of colours) expect(v, v).toMatch(/\btransparent$/);
    const tracks = RULES.filter((r) => r.selectors.some((sel) => sel.includes("::-webkit-scrollbar-track")));
    expect(tracks.length).toBeGreaterThan(0);
    for (const r of tracks) expect(r.body, r.selectors.join(", ")).not.toMatch(/background(-color)?:\s*(?!\s|transparent)/);
  });

  it("a webkit thumb rests transparent and shows only under the pointer or while scrolling", () => {
    // THE MUTANT: `background: var(--fill-3)` back on a resting thumb — a line down the sidebar always.
    const resting = RULES.filter((r) => r.selectors.some((sel) => sel.endsWith("::-webkit-scrollbar-thumb") && !/:hover::|\[data-scrolling\]::/.test(sel)));
    expect(resting.length).toBeGreaterThan(1);
    for (const r of resting) expect(r.body, r.selectors.join(", ")).toMatch(/background:\s*transparent/);
  });

  /* On a Mac whose system draws overlay bars, the only thing said to them is the root's colour pair
     above. A `::-webkit-scrollbar` rule turns an overlay bar into a classic bar holding a gutter (8px
     against 0, measured), and a per-element colour or width would drift from the root's. THE mutant
     is a new scrollbar rule written without the guard. `none` is exempt: hiding a bar is not drawing
     one. */
  it("stands down wherever the system draws overlay scrollbars, but for the root's colour", () => {
    const styling = RULES.filter((r) =>
      r.selectors.some((sel) => sel.includes("::-webkit-scrollbar"))
      || /scrollbar-color:\s*(?!auto)/.test(r.body)
      || /scrollbar-width:\s*thin/.test(r.body));
    expect(styling.length).toBeGreaterThan(10);
    for (const r of styling) for (const sel of partsOf(r)) {
      if (sel === OVERLAY) { expect(r.body).not.toMatch(/scrollbar-width|webkit/); continue; }
      expect(sel.startsWith(GUARD) || sel.startsWith(`:where(${GUARD})`), sel).toBe(true);
    }
  });

  /** Base selectors that own a `::-webkit-scrollbar*` rule, deduped. */
  const webkitBarOwners = (): string[] => [...new Set(RULES
    .flatMap((r) => r.selectors)
    .filter((sel) => sel.includes("::-webkit-scrollbar"))
    .map((sel) => sel.slice(0, sel.indexOf("::-webkit-scrollbar")).replace(/:hover$/, "").trim()))];

  it("a ::-webkit-scrollbar rule only exists where the standard properties have been handed back", () => {
    /* The regression this closes is styling that does nothing. Setting either standard property
       makes Chromium ignore the pseudo-elements outright — and `scrollbar-color` is set on :root and
       INHERITS, so every scroller in the app starts out ignoring them. Nine such rules had been dead
       since Chromium 121 for exactly that reason.

       So the rule is not "never use the pseudo-elements". It is: if you use them, say so on the
       element by returning both standard properties to `auto` first, in a rule of its own. Anything
       else is a pseudo-element that will never paint. (`.space-body` is the one that needs them —
       see its carve-out: only `::-webkit-scrollbar-track`'s margin can hold a thumb clear of the
       mask fading that column's two ends.) */
    for (const owner of webkitBarOwners()) {
      const body = bodiesFor(owner).join(" ");
      expect(body, `${owner} styles a webkit scrollbar without reclaiming it`).toContain("scrollbar-color: auto");
      expect(body, `${owner} styles a webkit scrollbar without reclaiming it`).toContain("scrollbar-width: auto");
    }
  });

  it("every scroller that draws its own bar says what goes where two bars meet", () => {
    /* Owning the pseudo-elements owns the corner too, and a corner nobody states paints opaque white:
       the square at the foot of every transcript that scrolled both ways. THE MUTANT: style the bar,
       the track and the thumb and stop there, which is what all three owners did. An owner is
       covered by a corner rule on itself or on a selector it compounds (`.mp-list[data-dissolve]` is
       a `[data-dissolve]`). */
    const corners = RULES.filter((r) => r.body.includes("background: transparent"))
      .flatMap((r) => r.selectors).filter((sel) => sel.endsWith("::-webkit-scrollbar-corner"))
      .map((sel) => sel.slice(0, sel.indexOf("::-webkit-scrollbar-corner")));
    expect(corners.length).toBeGreaterThan(0);
    // Read past the scope every webkit bar rule now sits under (overlay scrollbars stand all of them
    // down), so a compound owner still finds the corner rule on the selector it compounds.
    const unscoped = (sel: string) => sel.replace(":root:not([data-overlay-scrollbars]) ", "");
    for (const owner of webkitBarOwners()) {
      expect(corners.some((base) => unscoped(owner).includes(unscoped(base))), `${owner} leaves its scrollbar corner to paint white`).toBe(true);
    }
  });

  it("the sidebar's thumb is held clear of the mask, by the mask's own two depths", () => {
    /* `.space-body` dissolves at both ends, and a mask applies to the element's whole rendering —
       scrollbar included — so the thumb dissolved at exactly the two places a scrollbar is most
       used. The track's margin is what holds it clear, and it is written as the same two custom
       properties the mask reads rather than as numbers: tune one end of the fade and the thumb
       follows it instead of drifting back under it.
       Only the wiring is checkable here. That the thumb is actually crisp at both ends is a
       composited-pixel question, and jsdom has no scrollbars at all. */
    const track = bodiesFor(`${GUARD} .space-body::-webkit-scrollbar-track`).join(" ");
    expect(track).toContain("margin-block: var(--fade-top-h) var(--fade-h)");
    // The mask is the shared dissolve, reading the same two depths at its two ends.
    expect(bodiesFor('[data-dissolve~="start"]').join(" ")).toContain("var(--fade-top-h");
    expect(bodiesFor('[data-dissolve~="end"]').join(" ")).toContain("var(--fade-h");
  });

  it("every scroller in the stylesheet has had a deliberate decision made about its bar", () => {
    // The regression this closes is how the app got here: nine containers were styled by hand and
    // every scroller added afterwards shipped with the default bar and a visible track.
    // Covered = named in the shared `:where(...)` list, OR carrying a webkit treatment of its own
    // (which the test above holds to its own standard).
    const covered = new Set([...SCROLLERS.map(leaf), ...webkitBarOwners().map(leaf)]);
    // Left out on purpose. The horizontal strips hide their bar entirely (they fade at the edges or
    // are short tab rows, and a bar under them would be the tallest thing in the row) and say so with
    // `scrollbar-width: none` in their own rule, which is why they are filtered rather than listed.
    // xterm is the one exception that keeps an explicit treatment: it measures this element to decide
    // the terminal's column count.
    const exempt = new Set([".xterm-viewport"]);
    const uncovered = RULES
      .filter((r) => /overflow(-[xy])?:\s*(auto|scroll)/.test(r.body) && !/scrollbar-width:\s*none/.test(r.body))
      .flatMap((r) => r.selectors)
      .filter((sel) => !covered.has(leaf(sel)) && !exempt.has(leaf(sel)));
    expect([...new Set(uncovered)].sort()).toEqual([]);
  });
});

/* The owner, 12-21: "a weird glow at the bottom" of a plan cut off in the sub-agent viewer. The fade
   was a band painted in `--fill-1` over a card already painted `--fill-1`, so it hid nothing and laid a
   lighter stripe of its own. A cut plan dissolves by the shared mask instead (PlanCard.tsx stamps
   `data-dissolve="end"` on the clipped preview). */
describe("a clipped plan fades its own text", () => {
  it("by the dissolve's mask, at the preview's own depth", () => {
    expect(bodiesFor(".plan-preview").join(" ")).toMatch(/--fade-h:\s*48px/);
    expect(bodiesFor('[data-dissolve~="end"]').join(" ")).toContain("var(--fade-h");
  });

  it("with no overlay painting a fill over the plan", () => {
    const overlays = RULES.flatMap((r) => r.selectors.filter((s) => /\.plan-[\w-]+.*::?(?:after|before)/.test(s) && /var\(--fill-/.test(r.body)));
    expect(overlays).toEqual([]);
  });
});

/* Two faults on the plan card in 3.0.9 and 3.0.10: the preview clipped "10." to ".0.", and Implement
   with drew its glyph above its words. */
describe("the plan card's head and numbered steps", () => {
  it("widens a plan step's hang by a digit at 10 and at 100, so the preview's clip never cuts a number", () => {
    // THE MUTANTS: the rule gone (3.0.10's ".0." and ".1."), a threshold off by one, or the markers
    // proportional, which leaves "11." and "10." ending at different edges.
    const step = bodiesFor(".plan-body ol > li").join(" ");
    expect(step).toContain("margin-left: calc((clamp(0, sibling-count() - 9, 1) + clamp(0, sibling-count() - 99, 1)) * 1ch)");
    expect(bodiesFor(".plan-body ol > li::marker").join(" ")).toContain("font-variant-numeric: tabular-nums");
  });

  it("sets Implement with on one line at the head's icon buttons' height", () => {
    // THE MUTANTS: block layout (its glyph above its words, as in 3.0.10), wrapping allowed, or the
    // quiet button's 22px left beside the 28px icon buttons.
    const button = bodiesFor(".plan-implement-with").join(" ");
    expect(button).toContain("display: inline-flex");
    expect(button).toContain("align-items: center");
    expect(button).toContain("gap: var(--sp-1-5)");
    expect(button).toContain("white-space: nowrap");
    expect(button).toContain("--btn-h: var(--h-sm)");
    expect(bodiesFor(".icon-btn").join(" ")).toContain("--btn-h: var(--h-sm)");
  });

  /* 3.0.10 kept those words on one line, and in a chat about 276px wide the button ran 32px past
     the card. The head measures itself, and yields the words, then "Plan", then lets the glyphs wrap. */
  const thresholds = [...css.matchAll(/@container plan-head \(max-width: calc\((\d+)px \+ (\d+)em\)\)/g)]
    .map(([prelude, px, em]) => ({ prelude: prelude!, px: Number(px), em: Number(em) }));
  const token = (name: string): number => Number(new RegExp(`${name}: (\\d+)px`).exec(tokensCss)![1]);

  it("measures the plan head, at a width that scales with the text", () => {
    // THE MUTANTS: the container gone (no query can match), or a threshold in px alone, which a
    // larger text size outgrows.
    expect(bodiesFor(".plan-head").join(" ")).toContain("container: plan-head / inline-size");
    expect(thresholds).toHaveLength(2);
  });

  it("drops Implement with to a square glyph in a narrow head, keeping its words as its name", () => {
    const [words] = thresholds;
    const narrow = blockAfter(words!.prelude);
    // THE MUTANTS: the words display: none (the button loses its name) or left in the row, the
    // button kept at its padded width, or its glyph left smaller than its neighbours'.
    expect(narrow).toMatch(/\.plan-implement-label \{[^}]*position: absolute[^}]*clip-path: inset\(50%\)/);
    expect(narrow).not.toMatch(/\.plan-implement-label \{[^}]*display: none/);
    expect(narrow).toMatch(/\.plan-implement-with \{[^}]*width: var\(--btn-h\)[^}]*padding: 0/);
    expect(narrow).toMatch(/\.plan-implement-with > svg \{[^}]*width: 14px[^}]*height: 14px/);
    // The whole head fits before the words go: two 14px and 12px glyphs, the head's two gaps, three
    // icon buttons and their gaps, the button's padding and inner gap. THE MUTANT: a smaller px part.
    const headGap = Number(/gap: (\d+)px/.exec(bodiesFor(".plan-head").join(" "))![1]);
    const actionsGap = Number(/gap: (\d+)px/.exec(bodiesFor(".plan-actions").join(" "))![1]);
    const padX = Number(/--btn-pad-x: (\d+)px/.exec(bodiesFor(".btn-quiet").join(" "))![1]);
    const fixed = 14 + 12 + 2 * headGap + 3 * token("--h-sm") + 3 * actionsGap + 2 * padX + token("--sp-1-5");
    expect(words!.px).toBeGreaterThanOrEqual(fixed);
  });

  it("makes the square Implement button the same tile as its icon-button neighbours, at rest and under the pointer", () => {
    const narrow = blockAfter(thresholds[0]!.prelude);
    const iconBtn = bodiesFor(".icon-btn").join(" ");
    const decl = (body: string, property: string) => new RegExp(`(?:^|[;{\\s])${property}: ([^;}]+)`).exec(body)?.[1]?.trim();
    const square = /\.plan-implement-with \{([^}]*)\}/.exec(narrow)![1]!;
    // THE MUTANTS: the button left on .btn-quiet's smaller, rounder corner, or its glyph turned full
    // ink under the pointer while its neighbours' stay put, so the fourth glyph lights up differently.
    expect(decl(square, "border-radius")).toBe(decl(iconBtn, "border-radius"));
    expect(decl(square, "corner-shape")).toBe(decl(iconBtn, "corner-shape"));
    expect(narrow).toMatch(new RegExp(`\\.plan-implement-with:hover:not\\(:disabled\\) \\{[^}]*color: ${decl(iconBtn, "color")!.replace(/[()]/g, "\\$&")}`));
    expect(decl(bodiesFor(".btn-quiet:hover:not(:disabled)").join(" "), "background")).toBe(decl(bodiesFor(".icon-btn:hover").join(" "), "background"));
  });

  it("drops the Plan title only after the words, and wraps the glyphs past that instead of spilling", () => {
    const [words, title] = thresholds;
    // THE MUTANTS: the title gone first (or never), or the actions held on one line past the card.
    expect(blockAfter(title!.prelude)).toMatch(/\.plan-title \{[^}]*display: none/);
    for (const size of [12, 14, 18]) expect(words!.px + words!.em * size).toBeGreaterThan(title!.px + title!.em * size);
    expect(bodiesFor(".plan-actions").join(" ")).toContain("flex-wrap: wrap");
  });
});

/* The owner, 10-05: "every scrollable surface in the entire app to have our signature blur". The
   dissolve is a mask a component asks for on its scroller (`useDissolve`, ScrollFades.tsx), so the
   stylesheet alone cannot say a scroller has it: what is checked is the MARKUP — every element that
   wears a scroller's class hands its ref to the hook — or that the scroller is named below with the
   reason a dissolve would hurt it. */
describe("every scroller dissolves", () => {
  /** Scrollers that do not, each with why. */
  const EXCEPTIONS: Record<string, string> = {
    ".composer-input.composer-rich": "ProseMirror creates the textbox outside JSX. Its own edge blur keeps the caret visible, checked below.",
    ".delegation-wait-members": "the transcript peek's list, drawn by SubagentList under a class handed in, its ref passed to useDissolve",
    // Lines that scroll sideways. A line of code, a diff, a command or a formula is read to its last
    // character, which is exactly where a dissolve sits; the scrollbar already says there is more.
    ".md pre": "a fenced block's code lines, scrolling sideways",
    ".code-body": "a file's code lines, scrolling sideways (it dissolves downwards where a tool's body caps it)",
    ".fd-body": "a diff's lines, scrolling sideways",
    ".diff-hunks": "a file's patch in the diff pane, scrolling sideways on its own panel",
    ".usage-table-scroll": "a usage breakdown's columns, scrolling sideways in a narrow pane",
    ".cr-diffs": "a pull request's diffs, read line by line to the last character, under file heads that pin to its top",
    ".install-cmd code": "one command to copy, scrolling sideways",
    ".code-preview": "the code font's preview lines, scrolling sideways",
    ".documents-raw": "a document's raw source lines, scrolling sideways",
    ".math-display": "a typeset formula's line, scrolling sideways",
    ".nb-text": "a notebook's captured output — a stream, a value, a traceback — scrolling sideways",
    ".nb-raw": "a notebook's raw cell, its lines scrolling sideways",
    ".permission-preview .cmd": "a command scrolls only in the approval card's preview, which wires it in PermissionCard (permission-card.test.tsx holds that); a transcript command row wears no mask",
    // Surfaces that own something a mask would take.
    ".md-scroll": "a table whose column heads pin to its top, where a top band would dissolve the heads",
    ".settings-tabs": "a segmented control lying down in a narrow pane: a mask would fade the track it sits in",
    ".sched-card": "a scheduled task's card, whose own fill and rim a mask would dissolve with its rows",
    ".ql-view": "Quick Look's render on a ground of its own, which a mask would fade with the picture",
    ".browser-compare-side": "a design frame's picture beside the page in design mode's Side by side, which a mask would fade at the edges being compared",
    ".pdf-view": "a PDF's white pages, which a mask fades into the window's material as a grey band across the paper",
    // Editors keep their engines' scrolling, as they keep its rubber-banding (design.md).
    ".documents-rich-scroll": "the rich-text editor's page, where the caret can be on any line",
    ".documents-rich-surface pre": "a code block inside the rich-text editor",
    ".terminal-prompter textarea": "Terminal view's prompt, where the caret can be on any line",
    // A selector whose elements are all held to it under their own classes above.
    ".tool-body pre": "the wells a tool's body holds — .tool-well, .term-out, .code-body — each held here by its own class",
  };
  /** Scrollers whose element wears no class of its own, found by where they are drawn instead. */
  const BY_PLACE: Record<string, { file: string; tag: string }> = {
    ".permission-details pre": { file: "panes/session/PermissionCard.tsx", tag: "pre" },
    ".msg-error pre": { file: "panes/session/Transcript.tsx", tag: "pre" },
  };
  /** An element that wears a scroller's class without being the one that scrolls. */
  const NOT_THE_SCROLLER: Record<string, string> = {
    "panes/settings/SettingsPage.tsx .page-rail": "Settings' rail box never scrolls — narrow it is `overflow: visible`, and its lists are the strip",
  };

  const scrollers = [...new Set(RULES.filter((r) => /overflow(-[xy])?:\s*(auto|scroll)/.test(r.body)).flatMap(partsOf))];
  const root = dirname(repoFile("apps/desktop/src/renderer/src/main.tsx"));
  const tsx = (function walk(dir: string): string[] {
    return readdirSync(dir).flatMap((f) => {
      const p = join(dir, f);
      return statSync(p).isDirectory() ? walk(p) : /\.tsx$/.test(f) && !/\.test\./.test(f) ? [p] : [];
    });
  })(root).map((p) => ({ file: p.slice(root.length + 1), src: readFileSync(p, "utf8") }));

  /** Every lower-case opening tag in a file, whole: to its first `>` outside braces and strings. */
  const tags = (src: string): { tag: string; text: string; at: number }[] => {
    const out: { tag: string; text: string; at: number }[] = [];
    for (const m of src.matchAll(/<([a-z][\w-]*)[\s>/]/g)) {
      if (/[\w"'`$.\]]/.test(src[m.index - 1] ?? "")) continue;
      let depth = 0, quote: string | null = null, j = m.index + m[1]!.length + 1;
      for (; j < src.length; j++) {
        const ch = src[j]!;
        if (quote) { if (ch === quote && src[j - 1] !== "\\") quote = null; continue; }
        if (ch === '"' || ch === "'" || ch === "`") { quote = ch; continue; }
        if (ch === "{") depth++; else if (ch === "}") depth--; else if (ch === ">" && depth === 0) break;
      }
      out.push({ tag: m[1]!, text: src.slice(m.index, j + 1), at: m.index });
    }
    return out;
  };
  /** The names a file hands to the dissolve: to the hook, to the components that call it, or out of
   *  the two helpers that return a scroller already wired. */
  const dissolved = (src: string): Set<string> => new Set([
    ...[...src.matchAll(/useDissolve\((\w+)/g)].map((m) => m[1]!),
    ...[...src.matchAll(/<ScrollFades(?:X)? scroller=\{(\w+)\}/g)].map((m) => m[1]!),
    ...[...src.matchAll(/const \{ ref: (\w+)[^}]*\} = useFadedScroller\(/g)].map((m) => m[1]!),
    ...[...src.matchAll(/const \{ (\w+)[^}]*\} = usePickerScroller\(/g)].map((m) => m[1]!),
  ]);
  const wears = (text: string, cls: string): boolean =>
    [...text.matchAll(/className=(?:"([^"]*)"|\{([^]*?)\}(?=\s|\/?>))/g)].some((m) => (m[1] ?? m[2] ?? "").split(/[\s"'`?:]+/).includes(cls));

  it("is wired to the dissolve everywhere its element is drawn, or is named with its reason", () => {
    expect(scrollers.length, "no scrollers read out of the stylesheet").toBeGreaterThan(40);
    const bare: string[] = [];
    for (const sel of scrollers) {
      if (sel in EXCEPTIONS) continue;
      const place = BY_PLACE[sel];
      const cls = place ? null : /\.([\w-]+)(?:\[[^\]]*\]|:[\w-]+(?:\([^)]*\))?)*$/.exec(sel.split(" ").pop()!)?.[1];
      if (!place && !cls) { bare.push(`${sel}: no class to find it by — name it in BY_PLACE or EXCEPTIONS`); continue; }
      const sites = tsx.filter((f) => !place || f.file === place.file).flatMap((f) =>
        tags(f.src).filter((t) => (place ? t.tag === place.tag : wears(t.text, cls!))).map((t) => ({ ...t, file: f.file, src: f.src })));
      if (sites.length === 0) { bare.push(`${sel}: drawn nowhere in the renderer`); continue; }
      for (const s of sites) {
        if (`${s.file} ${sel}` in NOT_THE_SCROLLER) continue;
        const ref = /\bref=\{(\w+)\}/.exec(s.text)?.[1];
        if (!ref || !dissolved(s.src).has(ref)) bare.push(`${sel}: ${s.file}:${s.src.slice(0, s.at).split("\n").length} <${s.tag}${ref ? ` ref=${ref}` : ""}>`);
      }
    }
    expect(bare).toEqual([]);
  });

  it("wires the rich prompter’s edge blur to the editor that scrolls", () => {
    const editor = tsx.find(({ file }) => file === "panes/session/ComposerRichInput.tsx")!.src;
    expect(editor).toContain('class: "composer-input composer-rich"');
    expect(editor).toContain("box.current = v.dom");
    expect(editor).toContain("useEdgeBlur(box, useScrollEdges(box))");
  });

  it("names nothing that is not a scroller", () => {
    // An exception that outlived its scroller is a hole left open for the next one.
    for (const sel of [...Object.keys(EXCEPTIONS), ...Object.keys(BY_PLACE)]) expect(scrollers, sel).toContain(sel);
  });
});

describe("a side pane's tab strip", () => {
  it("keeps every tab's glyph whole, whatever the title beside it is doing", () => {
    /* The documents and device tabs drew smaller marks than a session's: the glyph was a flex item
       that SHRANK with its title — an SVG's automatic minimum width is zero — so every tab whose
       title ran to an ellipsis lost width off its mark, measured 5px across for "Documents · realm".
       THE MUTANT: the glyph left to the flex default. A page's own icon is held the same way. */
    expect(bodiesFor(".pane-tab-label > svg").join(" ")).toMatch(/flex: none/);
    expect(bodiesFor(".page-icon").join(" ")).toMatch(/flex: none/);
  });

  it("stays without a scrollbar where the dissolve hands every other scroller its bar back", () => {
    /* `[data-dissolve-x]` reclaims the bar on a Mac set to show classic scrollbars, so the strip's
       own `scrollbar-width: none` loses to it the moment the strip dissolves. THE MUTANT: no
       override, and a 10px bar appears under a 28px row of tabs on those Macs only. */
    expect(bodiesFor(":root:not([data-overlay-scrollbars]) [data-dissolve-x]").join(" ")).toContain("scrollbar-width: auto");
    expect(bodiesFor(":root:not([data-overlay-scrollbars]) .pane-tabs[data-dissolve-x]").join(" ")).toContain("scrollbar-width: none");
  });

  it("gives a tab's close a hit target that ends at the tab, so a strip that fits has nothing to scroll", () => {
    const close = bodiesFor(".pane-tab .pane-tab-close").join(" ");
    expect(close).toContain("width: 12px; height: 12px");
    expect(bodiesFor(".pane-tab-close::after").join(" ")).toContain("inset: -8px -6px");
    expect(bodiesFor(".pane-tab").join(" ")).toContain("padding: 0 6px 0 10px");
    expect(bodiesFor(".pane-tab:not([data-active]) .pane-tab-close").join(" ")).toContain("right: 6px");
  });

  it("lets the whole tab take its label's click on both strips, with the tab's controls above (#1241)", () => {
    /* Only the label took a click: a tab's padding and the gap beside its speaker were dead, about 37px
       of an 89px tab, and on a narrow tab its centre. THE MUTANTS: no layer, a layer the label holds
       rather than the tab, or a control left under it. */
    for (const [tab, label, controls] of [
      [".pane-tab", ".pane-tab-label", ".pane-tab :is(.pane-tab-sound, .pane-tab-close, .pane-tab-confirm)"],
      [".documents-tab", ".documents-tab-label", ".documents-tab-close"],
    ] as const) {
      const layer = bodiesFor(`${label}::before`).join(" ");
      expect(layer, label).toContain('content: ""');
      expect(layer, label).toContain("position: absolute");
      expect(layer, label).toContain("inset: 0");
      expect(bodiesFor(tab).join(" "), tab).toContain("position: relative");
      expect(bodiesFor(label).join(" "), label).not.toMatch(/(?:^|;)\s*position:/);
      expect(bodiesFor(controls).join(" "), controls).toContain("z-index: var(--z-local-control)");
    }
  });

  /* A loose strip holding exactly two tabs lets the minimum give way to half the scroller, down to a
     floor, so both sit side by side before it scrolls; past two the base minimum stands. THE MUTANTS:
     no two-tab rule, which left one tab showing and blank bar before it with two files open; and the
     formula on the base rule, which squeezed eight tabs to two cut to a letter each. */
  const HALF_STRIP_MIN = "min-width: max(var(--tab-w-floor), min(var(--tab-w-min), calc(50% - var(--tab-gap) / 2)))";

  it("fills a strip with its tabs, split evenly down to one minimum, and scrolls past it", () => {
    /* The owner, 12-25: tabs that "expand to fill as much of the area available as possible and then
       keep on evenly splitting it", Safari's. Every tab takes an equal basis and an equal grow, so the
       widths come out equal from the flex alone and they span the strip; at the minimum the strip
       scrolls. The owner, 12-21, before it: a computer tab squeezed to "C…" beside a long title at full
       width, which a shared minimum and an equal start cannot do. THE MUTANTS: a tab sized to its label
       (`width: auto`, or `flex: none`), a cap that leaves bar empty beside two tabs, a scroller that
       does not grow, no minimum or a literal one, a basis of its own for the shown tab, or a pin taking
       a share. */
    const tab = bodiesFor(".pane-tab").join(" ");
    expect(tab).toMatch(/(?:^|;)\s*flex: 1 1 0/);
    expect(tab).not.toMatch(/(?:^|;)\s*(?:width|max-width)\s*:/);
    expect(tab).toContain("min-width: var(--tab-w-min)");
    expect(tab).not.toContain("--tab-w-floor");
    for (const two of [".pane-tabs > .pane-tab:first-of-type:nth-last-of-type(2)", ".pane-tabs > .pane-tab:nth-of-type(2):last-of-type"]) {
      expect(bodiesFor(two).join(" "), two).toContain(HALF_STRIP_MIN);
    }
    expect(bodiesFor(".pane-tab[data-active]").join(" ")).not.toMatch(/(?:^|;)\s*(?:flex|width|min-width)\s*:/);
    expect(tokensCss).toMatch(/--tab-w-min: var\(--tab-w-pinned\)/);
    expect(tokensCss).toMatch(/--tab-w-floor: \d+px/);
    const pin = bodiesFor(".pane-tab[data-pinned]").join(" ");
    expect(pin).toMatch(/(?:^|;)\s*flex: none/);
    expect(pin).toContain("max-width: var(--tab-w-pinned)");
    // The Documents row's files split the same way, from the same token; its Library tab and its pins
    // keep their own widths.
    const doc = bodiesFor(".documents-tab").join(" ");
    expect(doc).toMatch(/(?:^|;)\s*flex: 1 1 0/);
    expect(doc).not.toMatch(/(?:^|;)\s*(?:width|max-width)\s*:/);
    expect(doc).toContain("min-width: var(--tab-w-min)");
    expect(doc).not.toContain("--tab-w-floor");
    for (const two of [".documents-tabs-scroll > .documents-tab:first-of-type:nth-last-of-type(2)", ".documents-tabs-scroll > .documents-tab:nth-of-type(2):last-of-type"]) {
      expect(bodiesFor(two).join(" "), two).toContain(HALF_STRIP_MIN);
    }
    expect(bodiesFor(".documents-tab-label").join(" ")).toMatch(/(?:^|;)\s*flex: 1/);
    for (const own of [".documents-tab[data-pinned]", ".documents-home-tab"]) {
      expect(bodiesFor(own).join(" "), own).toMatch(/(?:^|;)\s*flex: none/);
      expect(bodiesFor(own).join(" "), own).toContain("min-width: 0");
    }
    for (const scroller of [".pane-tabs", ".documents-tabs-scroll"]) {
      const body = bodiesFor(scroller).join(" ");
      expect(body, scroller).toMatch(/(?:^|;)\s*flex: 1 1 auto/);
      expect(body, scroller).toContain("overflow-x: auto");
      expect(body, scroller).toContain("min-width: 0");
    }
    // The glyph and the name stand centred in the tab, Safari's titles; a pin has nothing to centre in.
    for (const label of [".pane-tab-label", ".documents-tab-label"]) {
      expect(bodiesFor(label).join(" "), label).toContain("justify-content: center");
    }
    // The strip's status yields before any tab does.
    expect(bodiesFor(".pane-strip ~ .panel-meta").join(" ")).toContain("flex: 0 1000 auto");
    expect(bodiesFor(".pane-tab-label").join(" ")).toContain("flex: 1; min-width: 0");
    expect(bodiesFor(".pane-tab-label > svg").join(" ")).toContain("flex: none");
    expect(bodiesFor(".pane-tab .pane-tab-close").join(" ")).toContain("position: relative");
    expect(bodiesFor(".pane-tab:not([data-active]) .pane-tab-close").join(" ")).toContain("position: absolute");
    const bar = bodiesFor(".panel[data-tabbed]:not([data-window-top]) > .panel-bar").join(" ");
    expect(bar).toContain("border-bottom: var(--frame-border) solid var(--line)");
  });

  it("cuts a pinned tab to its glyph on both strips once the panel is too narrow for its name", () => {
    /* At the panel's floor two titled pins took the whole strip and the "+" sat over the "⋯". THE
       MUTANT: either strip's pin left at its titled width under the narrow rung. */
    const narrow = blockAfter("@container (max-width: 520px)");
    expect(narrow).toMatch(/\.pane-tab\[data-pinned\] \{[^}]*width: var\(--h-sm\)/);
    expect(narrow).toMatch(/\.pane-tab\[data-pinned\] \.pane-tab-title \{[^}]*max-width: 0/);
    // A playing or muted page's speaker goes too (its menu still mutes it): beside the glyph in a pill
    // one glyph wide, the two sat on each other.
    expect(narrow).toMatch(/\.pane-tab\[data-pinned\] \.pane-tab-sound \{[^}]*display: none/);
    expect(narrow).toMatch(/\.documents-tab\[data-pinned\] \{[^}]*width: var\(--h-sm\)/);
    // The name goes and the file's mark stays: a rule that reached every span took the mark (itself a
    // span) with it, and a pinned file was an empty pill.
    expect(narrow).toMatch(/\.documents-tab\[data-pinned\] \.documents-tab-label > span:not\(\.file-mark, \.documents-dot\) \{[^}]*max-width: 0/);
    expect(narrow).not.toMatch(/\.documents-tab-label span:not\(\.documents-dot\) \{/);
  });

  it("keeps the pinned tabs to their share of either strip, scrolling past it, and cuts them to glyphs once they crowd", () => {
    /* Six titled pins in a pane just over the narrow rung took the whole strip: the tabs that scroll
       had no room left and the "+" went off the bar. THE MUTANTS: a pinned group with no cap, one that
       cannot scroll, or a crowded strip's pins keeping their names. */
    expect(tokensCss).toMatch(/--tab-pins-share: 0?\.\d+;/);
    for (const group of [".pane-tabs-pinned", ".documents-tabs-anchored"]) {
      expect(bodiesFor(group).join(" "), group).toContain("max-width: calc(var(--tab-pins-share) * 100%)");
    }
    for (const group of [".pane-tabs-pinned", ".documents-tabs-pinned"]) {
      expect(bodiesFor(group).join(" "), group).toContain("overflow-x: auto");
    }
    expect(bodiesFor(".documents-tabs-pinned").join(" ")).toContain("min-width: 0");
    expect(bodiesFor(".pane-strip[data-pins-crowd] .pane-tab[data-pinned]").join(" ")).toContain("width: var(--h-sm)");
    expect(bodiesFor(".pane-strip[data-pins-crowd] .pane-tab[data-pinned] .pane-tab-title").join(" ")).toContain("max-width: 0");
    expect(bodiesFor(".documents-tabs[data-pins-crowd] .documents-tab[data-pinned]").join(" ")).toContain("width: var(--h-sm)");
    expect(bodiesFor(".documents-tabs[data-pins-crowd] .documents-tab[data-pinned] .documents-tab-label > span:not(.file-mark, .documents-dot)").join(" "))
      .toContain("max-width: 0");
  });

  it("draws a focused tab's ring inside the tab, where the strip's clip cannot cut it", () => {
    /* The strip is exactly one tab tall and clips like any scroller, so the app's ring — 1px outside
       the label — lost its top and bottom and read as two accent bars. THE MUTANT: the global ring
       left to the label. The tab draws it instead, inset by its own width. */
    const ring = bodiesFor(".pane-tab:has(> .pane-tab-label:focus-visible)").join(" ");
    const width = Number(/--focus-width:\s*(\d+)px;/.exec(tokensCss)?.[1]);
    expect(ring).toContain("outline: var(--outline-focus)");
    expect(width).toBeGreaterThan(0);
    expect(ring).toContain(`outline-offset: -${width}px`);
    expect(bodiesFor(".pane-tab-label:focus-visible").join(" ")).toContain("outline: none");
  });
});

describe("the side panel's surfaces", () => {
  it("lifts the selected tab and draws its label in ink", () => {
    /* An accent glyph on the tab showing read as an agent's colour, which is the only colour a strip
       of tabs carries. THE MUTANT: any rule that paints a tab's label or glyph in the accent. */
    const accentOnTab = RULES.filter((r) => r.selectors.some((x) => x.includes(".pane-tab-label")) && /(^|[ ;])color: var\(--accent\)/.test(r.body));
    expect(accentOnTab.map((r) => r.selectors.join(", "))).toEqual([]);
    expect(bodiesFor(".pane-tab[data-active] .pane-tab-label").join(" ")).toContain("color: var(--ink)");
    expect(bodiesFor(".pane-tab[data-active]").join(" ")).toContain("box-shadow: var(--shadow-tab)");
    expect(bodiesFor(".panel[data-tabbed]:not([data-window-top]) > .panel-bar").join(" ")).toContain("background: var(--tabs-ground)");
  });

  it("stands the tab strip on the window's chrome ground, so it wears the theme's hue in both faces", () => {
    /* The strip's ground was `transparent` in dark: with the panes see-through it was the bare system
       material, grey under every theme (reported 12-04, on Catppuccin with the panes at 0). THE
       mutants: a transparent or neutral-fill strip again, in either face. The panel showing Documents
       takes the chrome's solid end, the theme's own page, while nothing is see-through (12-05). */
    const grounds = RULES.filter((r) => r.body.includes("--tabs-ground:")).map((r) => r.body);
    expect(grounds.length).toBeGreaterThan(0);
    for (const body of grounds) expect(body).toMatch(/--tabs-ground: var\(--(chrome-ground|page)\)/);
  });

  it("fills the tab showing in both faces, a step off the strip's ground", () => {
    /* In light the tab showing took the canvas, which is the strip's own colour there: one tab spanning
       the strip read as the window's title, and of two nobody could tell which showed (12-25). It takes
       the fill step the Documents row's chosen file takes. THE MUTANTS: the light face given the canvas
       again, or the panel's chosen fill dropped so the light token's canvas comes through. */
    expect(bodiesFor(".panel[data-tabbed]").join(" ")).toContain("--tab-on: var(--fill-3)");
    expect(bodiesFor(".pane-tab[data-active]").join(" ")).toContain("background: var(--tab-on)");
    const canvas = RULES.filter((r) => r.selectors.some((x) => /\.panel|\.pane-tab|\.documents-tab/.test(x)) && /--tab-on: var\(--canvas\)/.test(r.body));
    expect(canvas.map((r) => r.selectors.join(", "))).toEqual([]);
  });

  it("rings a painted tab on the curve it is painted with, never round its square box", () => {
    /* Under the painter a documents tab's box is square (`border-radius: 0`) and its fill is the
       curve, so the lift's ring — a box-shadow — traced square corners round a round pill (09). The
       lift goes on an overlay that carries the corner itself (design.md, "A ring is one stroke on one
       curve"). THE mutant: the box-shadow back on the painted tab. */
    expect(bodiesFor(":root[data-squircle] .documents-tab[data-active]").join(" ")).toContain("box-shadow: none");
    const lift = bodiesFor(":root[data-squircle] .documents-tab[data-active]::after").join(" ");
    expect(lift).toContain("box-shadow: var(--shadow-tab)");
    expect(lift).toContain("border-radius: var(--r-sm)");
    expect(lift).toContain("corner-shape: var(--corner-sm)");
  });

  it("stands every row of a teammate's computer on one edge, in a card or on the ground", () => {
    /* Now's titles started 8px right of Done's beside the same icon: the card's inset was 14 and the
       list's 8, with gaps of 10 and 8. THE MUTANT: either number written into one rule again. */
    const computer = bodiesFor(".tm-computer").join(" ");
    expect(computer).toMatch(/--tm-row-in: \d+px/);
    expect(computer).toMatch(/--tm-row-gap: \d+px/);
    expect(bodiesFor(".tm-card").join(" ")).toContain("padding: 4px var(--tm-row-in)");
    expect(bodiesFor(".tm-session").join(" ")).toContain("padding: 7px 8px 7px calc(var(--tm-row-in) + var(--tm-depth) * 20px)");
    for (const row of [".tm-now-row", ".tm-session", ".tm-resource"]) expect(bodiesFor(row).join(" "), row).toContain("gap: var(--tm-row-gap)");
  });

  it("rings the browser's fields with the app's focus ring, not a recoloured border", () => {
    // THE MUTANT: `outline: none` back on the field, which takes the global :focus-visible ring away.
    for (const field of [".browser-address input", ".browser-find-input"]) {
      expect(bodiesFor(field).join(" "), field).not.toContain("outline: none");
    }
    expect(RULES.some((r) => r.selectors.some((x) => x.startsWith(".browser-find-input") && x.includes(":focus")))).toBe(false);
    // The address field is the mockup's `.field.focus`: its ring is the shadow, in place of the outline.
    const focused = RULES.filter((r) => r.selectors.includes(".browser-address input:focus-visible")).map((r) => r.body).join(" ");
    expect(focused).toContain("box-shadow: var(--ring-focus-field)");
  });

  it("sets the summary's section heads at the caption rung, in ink that is read", () => {
    // They were 11px in the hint tier, about 3:1. THE MUTANT: either value put back.
    const head = bodiesFor(".summary-head").join(" ");
    expect(head).toContain("font-size: var(--t-meta)");
    expect(head).toContain("color: var(--ink-2)");
  });

  it("ends the Files tab's list on the panel's own ground, padded, with no band under its clip", () => {
    // 12-04: the last row ran into the scroller's edge and a strip of the card's padding sat under it.
    // THE MUTANTS: the panel's bottom padding back, the scroller's end padding gone, or any fill on the
    // scroller, its wrapper or the list, which would draw a band of another colour at the foot.
    const panelPadding = (selector: string) => bodiesFor(selector).flatMap((b) => [...b.matchAll(/(?:^|;)\s*padding:\s*([^;]+)/g)].map((m) => m[1]!.trim()));
    for (const panel of [".session-files", ".session-summary"]) {
      for (const padding of panelPadding(panel)) expect(padding.split(/\s+/).length, `${panel} pads its foot: ${padding}`).toBeLessThan(3);
      expect(bodiesFor(panel).join(" ")).not.toMatch(/padding-bottom/);
    }
    expect(bodiesFor(".pane-dock .summary-scroll").join(" ")).toContain("padding-bottom: var(--sp-2)");
    const ground = RULES.filter((r) => r.selectors.some((s) => /(?:^|\s)\.(?:summary-scroll|summary-scroll-wrap)$|\.session-files \.library-grid$/.test(s)));
    expect(ground.length).toBeGreaterThan(0);
    for (const rule of ground) expect(rule.body, rule.selectors.join(", ")).not.toMatch(/(?:^|;)\s*background(?:-color|-image)?:/);
  });

  it("sets a summary fact in mono only where its value is an identifier", () => {
    // SessionSummary marks the folder, the branch and the model `data-code`; a mode or a word is not.
    expect(RULES.some((r) => r.selectors.includes(".summary-fact .summary-row-name"))).toBe(false);
    expect(bodiesFor(".summary-fact .summary-row-name[data-code]").join(" ")).toContain("font-family: var(--font-mono)");
  });
});

describe("dividers", () => {
  /** The table-list idiom: a rule drawn between every pair of adjacent rows. */
  const ADJACENT = /^(\.[a-z-]+) \+ \1$/;
  const drawsALine = (body: string): boolean =>
    /border(-top|-bottom)?:\s*1px/.test(body) || /box-shadow:\s*inset 0 1px 0 var\(--line/.test(body);

  it("no list draws an unconditional rule between its rows", () => {
    // Six of these carried the app's divider weight — the diff files, checkpoints, checkouts, the
    // activity log, the settings rows and the engines — and every one of them sat on rows that
    // already separated themselves with a hover fill, a rounded row or plain spacing. A hairline on
    // top of that says the same thing twice, which is most of what made the app read as ruled.
    const offenders = RULES
      .filter((r) => drawsALine(r.body))
      .flatMap((r) => r.selectors)
      .filter((sel) => ADJACENT.test(sel));
    expect(offenders.sort()).toEqual([]);
  });

  it("a card of settings rows draws ONE line between two rows — the inset divider — and no row draws a border", () => {
    /* Measured in the New space sheet and on Settings: the row above kept its full-width bottom
       border and the row below drew the inset divider straight under it, so every boundary was two
       lines, one of them running edge to edge. Since 10-19 no row has a border at all (the owner: "I
       don't like having borders"), so nothing can double the divider. THE mutant: any border back on
       a row, under any of the selectors that build a run. */
    // A selector is about the row itself when its last compound is the row (what is inside `:has()`
    // and `:not()` is a condition, not the subject).
    const subject = (sel: string) => sel.replace(/\((?:[^()]|\([^()]*\))*\)/g, "()").split(/\s*[\s>+~]\s*/).pop()!;
    const rows = RULES.filter((r) => partsOf(r).some((sel) => /^\.settings-row(?![\w-])/.test(subject(sel)) && !sel.includes("::")));
    expect(rows.length).toBeGreaterThan(3);
    for (const r of rows) expect(r.body, partsOf(r).join(", ")).not.toMatch(/(^|;\s*)border(-top|-bottom|-left|-right)?(-color)?:/);
    expect(bodiesFor(".settings-row + .settings-row::before").join(" ")).toContain("inset: 0 16px auto 16px");
  });

  /* The owner, 10-18: "the border contrasts the card bg too much" — and softened, 10-19: "I don't like
     having borders". The rim a card wore is gone, token and all; a divider between a card's rows, or the
     edge of a field written on one, is a line and keeps the line's weight. THE mutants: the rim token
     back anywhere, and a divider left on it. */
  it("draws no rim round a card, and keeps the line's weight for what divides it", () => {
    expect(css).not.toContain("--rl-card-rim");
    expect(tokensCss).not.toContain("--rl-card-rim");
    for (const sel of [".settings-row + .settings-row::before", ".sched-card-facts", ".cr-field", ".sched-modal-name"]) {
      const body = bodiesFor(sel).join(" ");
      expect(body, sel).toContain("var(--line)");
      expect(body, sel).not.toContain("--rl-card-rim");
    }
  });

  it("the diff list draws a seam only under an OPEN file", () => {
    // The exception that proves the rule, and the reason the check above says "unconditional": an
    // expanded file's patch panel really would run into the next filename, so a seam there is doing
    // work rather than decorating. Between two collapsed rows it is not.
    expect(bodiesFor(".diff-file[data-open] + .diff-file").join(" ")).toContain("border-top: var(--hairline-w) solid");
  });

  it("no bar that merely sits ABOVE a pane's body rules a line across it", () => {
    /* The three that came out, and why the justification they carried was wrong.
       Each was defended as a scroll seam — "content scrolls beneath it" — and not one of them is
       sticky or absolutely positioned. They are `flex: none` rows above their pane's body, so the
       scrollers inside that body clip at their own top edge and nothing has ever passed under any of
       them. What the lines actually drew was a horizontal stripe across the top of every pane in
       every split.
       What separates a pane from what is AROUND it is untouched, and is asserted below. */
    for (const sel of [".panel-bar", ".browser-chrome"])
      expect(bodiesFor(sel).join(" "), sel).not.toMatch(/border-bottom: *1px/);
    // The claim is falsifiable, so it is checked: none of the three is sticky, which is the only way
    // content could pass under one.
    for (const sel of [".panel-bar", ".browser-chrome"])
      expect(bodiesFor(sel).join(" "), sel).not.toContain("position: sticky");
  });

  it("the seams INSIDE one surface, between a head or a field and the rows below it, are kept", () => {
    // A card's head over its body, and a popover's search field over its list. These separate two
    // different KINDS of thing sharing one surface, which is what a hairline is for.
    for (const sel of [".diff-head", ".fd-head", ".spaces-search"])
      expect(bodiesFor(sel).join(" "), sel).toMatch(/border-bottom: var\(--hairline-w\) solid/);
    /* `.palette-input` left that list, and the model picker's `.mp-search` after it. The rule is for
       a seam between two different KINDS of thing sharing a surface; a search field over its own
       results is a search and its results, and the line between them was the divider this app spent
       a pass removing everywhere else. */
    for (const sel of [".palette-input", ".mp-search"]) expect(bodiesFor(sel).join(" "), sel).not.toMatch(/border-bottom/);
    // `.md-code-head` is deliberately NOT in that list any more. The rule above is for a seam
    // between two different KINDS of thing sharing a surface; a code block's head holds the
    // language label and the copy control, which are chrome FOR the code rather than a section
    // beside it. Ruling them apart drew a line across a panel with one thing in it.
    expect(bodiesFor(".md-code-head").join(" ")).not.toMatch(/border-bottom: var\(--hairline-w\) solid/);
    /* Same reading, two more bars that lost theirs: a page overlay's bar and the terminal dock's
       hold the thing's own name (the dock's, the control that closes it too) — chrome FOR the surface
       below, not a section beside it. Each page also opens with its own heading, so the rule was a
       second edge under a title that already had one. */
    for (const sel of [".page-overlay-bar", ".terminal-dock-bar"])
      expect(bodiesFor(sel).join(" "), sel).not.toMatch(/border-bottom/);
    // Footers hold their place while the body scrolls past them.
    // The picker's foot has no rule of its own: its seams are the `.hr` rules between its sections.
    for (const sel of [".permission-footer", ".question-footer", ".spaces-foot"])
      expect(bodiesFor(sel).join(" "), sel).toMatch(/border-top: var\(--hairline-w\) solid/);
    // The sidebar's edge is the app's one column boundary.
    expect(bodiesFor(".usage-table th").join(" ")).toContain("border-bottom: var(--hairline-w) solid");
    /* The sidebar's rule is gone with the edge it divided. It was a full-height column flush to the
       window with a line down its right side — the shape of a panel bolted on. It floats now, inset
       and rounded all the way round, and a detached surface separates itself. */
    /* The rule stays gone — a change of surface is the boundary. The INSET came back off: a sidebar
       floating inside the frame leaves a strip of window down its left edge, which reads as a gap
       rather than as depth. It is the app's own edge, not a card on a page. That inset moved to the
       summary panel, which genuinely is a card over a page. */
    const sidebar = bodiesFor(".sidebar").join(" ");
    expect(sidebar).not.toContain("border-right");
    expect(sidebar).not.toContain("margin: var(--sidebar-inset)");
    // On `.pane-dock` now, which every docked panel wears — the inset belongs to the CARD, and
    // enumerating it per panel is how the terminal dock shipped flush to the pane's edges.
    expect(bodiesFor(".pane-dock").join(" ")).toContain("margin: var(--sidebar-inset)");
  });

  /* The bug this pins: the card look was enumerated by panel name, so the terminal dock — which
     carries `.pane-dock` like the other two — shipped with no surface, no inset, no corner and no
     shadow, and read as a bare rectangle floating over the transcript. Keyed on the shared class,
     a fourth panel gets the card for free instead of hitting the same wall. */
  it("every docked panel gets the card from the class they all share, not from its own name", () => {
    const card = bodiesFor(".pane-dock").join(" ");
    expect(card).toContain("background: var(--canvas)");
    expect(card).toContain("margin: var(--sidebar-inset)");   // flush to the pane edge without it
    expect(card).toContain("border-radius: var(--r-float)");  // square corners without it
    expect(card).toContain("corner-shape: var(--corner-xl)");
    expect(card).toContain("box-shadow: var(--shadow-float)");
    // And no panel may re-declare the card under its own name, which is how the three drift apart.
    for (const sel of [".session-summary", ".terminal-dock"])
      expect(bodiesFor(sel).join(" "), sel).not.toContain("background: var(--fill-1)");
  });

  it("the terminal dock clips its shell to the card, and rules nothing off under its title", () => {
    const dock = bodiesFor(".terminal-dock").join(" ");
    // Without this the pty paints a square straight over the corners the card just rounded.
    expect(dock).toContain("overflow: hidden");
    // A shell's own height along the pane's foot, not its content's: a dock that grew as output
    // scrolled would move the window being typed into.
    expect(dock).toContain("height: var(--terminal-dock-h)");
    /* No seam between the title and the shell it names. The bar is chrome FOR the terminal, not a
       section beside it — the same reason `.md-code-head` left the divider list above. */
    expect(bodiesFor(".terminal-dock-bar").join(" ")).not.toMatch(/border-bottom/);
  });

  it("the summary panel is as tall as its content, capped at the pane — never the pane's height", () => {
    /* It used to take `height: rect.height` from the component, so a summary of three short rows drew
       a column of empty surface the height of the window. The cap is the pane height the component
       measures; the inset it has to leave at both ends is the panel's own margin, so the arithmetic
       stays with the margin rather than being written a second time in TSX. */
    const panel = bodiesFor(".session-summary").join(" ");
    expect(panel).toContain("max-height: calc(var(--dock-pane-h, 100vh) - var(--sidebar-inset) * 2)");
    expect(panel, "a height here is the full-height panel again").not.toMatch(/(^|[; ])height:/);
    /* `flex: 0 1 auto`, never `flex: 1`. A basis of zero makes the scroller claim whatever height the
       panel has, which fills the pane by another route and scrolls a list that fits. */
    const wrap = bodiesFor(".summary-scroll-wrap").join(" ");
    expect(wrap).toContain("flex: 0 1 auto");
    expect(wrap).toContain("min-height: 0");
    /* The depths hang off the WRAPPER and the dissolve belongs to the scroller inside it. The panel's
       head is not in the scroller, so nothing can dissolve a title — which is what a band pinned to
       the panel did. */
    expect(wrap).toContain("--fade-h");
    expect(wrap).toContain("--fade-top-h");
    expect(RULES.filter((r) => r.selectors.some((sel) => sel.includes(".edge-fade"))), "the bands are gone").toEqual([]);
  });

  it("a docked panel arrives from the edge it docks to and never past it — its travel is the gap it rests at", () => {
    /* The summary came in from 12px out to rest 8px in, so its first frames hung 4px past the window's
       edge, and a window that could not run the animation left it there (new-surfaces-live measured
       the panel at 1404 in a 1400px window). THE mutant: any travel wider than the inset — the
       terminal dock rises from the foot by the same rule. */
    expect(bodiesFor(".pane-dock").join(" ")).toContain("margin: var(--sidebar-inset)");
    expect(blockAfter("@keyframes rl-summary-in")).toMatch(/from \{ translate: var\(--sidebar-inset\) 0;/);
    expect(blockAfter("@keyframes rl-dock-up")).toMatch(/from \{ translate: 0 var\(--sidebar-inset\);/);
  });

  it("\"this icon button is on\" has ONE appearance, whichever attribute carries it", () => {
    /* Two rules used to say it: `.icon-btn[aria-pressed=\"true\"]` for Bold and ⌘J, and a bespoke
       `.summary-btn[data-on]` on a different token for the summary toggle. Which attribute a toggle
       takes is a fact about its accessible NAME — `aria-pressed` where the name holds still, `data-on`
       where it flips to name the next action — and a difference in the name may not become a
       difference in the fill. `.browser-pick` stays the one deliberate exception, and says why. */
    const on = RULES.filter((r) => r.selectors.some((sel) => sel === '.icon-btn[aria-pressed="true"]' || sel === ".icon-btn[data-on]"));
    expect(on.flatMap((r) => r.selectors)).toEqual(['.icon-btn[aria-pressed="true"]', ".icon-btn[data-on]"]);
    expect(on[0]!.body).toContain("background: var(--fill-2)");
    // Nothing re-states it for one toggle. The old `.summary-btn` rule is gone with its class.
    expect(RULES.flatMap((r) => r.selectors).filter((sel) => sel.includes("summary-btn"))).toEqual([]);
  });

  it("the two option lists in the transcript separate their rows the same way", () => {
    // A permission and a question are the same card asking a different question; one of them used to
    // rule its rows and the other did not.
    for (const sel of [".permission-options", ".question-options"])
      expect(bodiesFor(sel).join(" "), sel).toContain("gap: 1px");
  });
});

describe("squircle surfaces", () => {
  const tokens = readTokens();
  const worklet = readFileSync(repoFile("apps/desktop/src/renderer/public/squircle-paint.js"), "utf8");
  const registrar = readFileSync(repoFile("apps/desktop/src/renderer/src/theme/squircle.ts"), "utf8");
  const SURFACES = [".composer", ".composer-drop-hint", ".composer-todos", ".composer-overstrip", ".install-card", ".commit-card"];
  /** The cards that cast a lift from a layer of their own. */
  const LIFTED = [".composer", ".install-card", ".commit-card"];

  it("every squircle surface keeps a circular-corner fallback AND the declarative form", () => {
    // `corner-shape` was a no-op on Chromium 138 and draws from 139 (both measured in
    // squircle-live.mjs, which runs on Electron 45's 156 now). Dropping either half strands the app: without `border-radius` a failed worklet load
    // renders a square card, without `corner-shape` the upgrade brings nothing.
    for (const sel of SURFACES) {
      const body = bodiesFor(sel).join(" ");
      expect(body, sel).toContain("corner-shape: var(--corner-xl)");
      expect(body, sel).toMatch(/border-radius:/);
    }
  });

  it("the painted treatment is gated on the mark theme/squircle.ts only sets once the worklet loaded", () => {
    // `paint()` with no registered painter resolves to nothing, so a card that opted in before the
    // module arrived would render as an invisible box. The gate is what makes that unreachable.
    // A card that casts a lift paints its face on its ::after instead of on itself (see below).
    for (const sel of SURFACES) {
      const body = bodiesFor(`:root[data-squircle] ${sel}`).join(" ");
      const face = LIFTED.includes(sel) ? bodiesFor(`:root[data-squircle] ${sel}::after`).join(" ") : body;
      expect(face, sel).toContain("background: paint(rl-squircle)");
      // The background painting area is clipped by the radius, and a superellipse sits FURTHER into
      // the corner than the arc of the same radius — left in place it shaves the painted corner
      // straight back into the rounded rect this replaces.
      expect(body, sel).toContain("border-radius: 0");
    }
    expect(registrar).toContain('root.setAttribute("data-squircle", "")');
  });

  it("the ring AND the lift both come off box-shadow — neither can be drawn from the border box", () => {
    // Both are drawn from the rounded rect whatever the fill does, so under the gate — where the
    // radius is 0 — box-shadow squares them off. The ring squares the corner outright; the lift
    // landed as a detached square band beside the card, measured 6px wide at --r-squircle: 36px.
    // The lift's old home was defended as "blurred wider than the two curves diverge", which held
    // while the radius was 20 and stopped holding when it grew.
    //
    // The lift rides a ::before rather than the card because a filter on the card promotes it to its
    // own layer, and the worklet then stops repainting when --sq-ring changes — focus silently stops
    // brightening the edge. squircle-live.mjs is what catches that; this only pins where it lives.
    for (const sel of [".composer", ".commit-card"]) {
      expect(bodiesFor(`:root[data-squircle] ${sel}`).join(" "), sel).toContain("box-shadow: none");
      expect(bodiesFor(`:root[data-squircle] ${sel}::before`).join(" "), sel).toContain("filter: var(--shadow-card-lift-filter)");
    }
    // The commit card wears the lifted prompter's ring, which is none, so only the composer's focus
    // brightens an edge.
    const focus = bodiesFor(":root[data-squircle] .composer:focus-within").join(" ");
    expect(focus).toContain("--sq-ring: var(--line-strong)");
    expect(focus).not.toContain("0 0 0 1px");
    expect(bodiesFor(":root[data-squircle] .composer[data-dropping]").join(" ")).toContain("--sq-ring: var(--accent)");
  });

  it("a lifted card's shadow is under its face — both are children, ordered, in the card's own stacking context", () => {
    /* A negative-z child of a stacking context paints ABOVE that element's own background, never
       below it. With the face on the card's background the lift layer sat on top of it: its fill
       covered all but the card's outer 2px, and its shadow darkened those 2px into a second edge
       inside the ring — measured 8 luminance levels darker than the fill beside it, and wider at the
       corners. THE MUTANTS: paint the face on the card again (its background), put the lift above the
       face, or leave a card without the stacking context its two layers are ordered in. */
    for (const sel of LIFTED) {
      const card = bodiesFor(`:root[data-squircle] ${sel}`).join(" ");
      expect(card, sel).toContain("background: none");
      const lift = bodiesFor(`:root[data-squircle] ${sel}::before`).join(" ");
      const face = bodiesFor(`:root[data-squircle] ${sel}::after`).join(" ");
      expect(zIndexOf(lift, tokensCss), sel).toBeLessThan(zIndexOf(face, tokensCss));
      expect(zIndexOf(face, tokensCss), sel).toBeLessThan(0);
      // The face covers the whole card, ring included; the lift may sit inside it, since only its
      // shadow beyond the face is ever seen.
      expect(face, sel).toContain("inset: 0");
      // The face is driven by the card's own state rules, so it takes every input the painter reads.
      for (const input of ["--sq-fill", "--sq-ring", "--sq-ring-w", "--sq-ring-open", "--sq-radius-top", "--sq-radius-bottom"]) {
        expect(face, `${sel} ${input}`).toContain(`${input}: inherit`);
      }
      const context = [...bodiesFor(sel), card].join(" ");
      expect(context, `${sel} orders its layers in a context of its own`).toMatch(/z-index: var\(--z-local-overlay\)|isolation: isolate/);
      expect(context, `${sel} places its layers against itself`).toContain("position: relative");
    }
  });

  it("--shadow-card is composed from the ring and the lift, in both modes", () => {
    // The squircle surfaces need the two halves apart; every other card wants the whole stack. One
    // definition of each half, and the composite built from them, is what stops the two drifting.
    // Twice: once per mode. (A third `--shadow-card:` exists in `@theme inline`, which only re-exports
    // the token to Tailwind and states no value of its own.)
    const composed = /--shadow-card: 0 0 0 var\(--hairline-w\) var\(--line\), var\(--shadow-card-lift\)/g;
    expect(tokens.match(composed) ?? []).toHaveLength(2);
    for (const half of ["--shadow-card-lift"]) {
      expect(tokens.match(new RegExp(`${half}:`, "g")) ?? [], half).toHaveLength(2);
    }
  });

  it("the stylesheet, the painter and the registrar agree on every name they pass between them", () => {
    // All three failures here are silent. A renamed painter leaves `paint()` resolving to nothing; an
    // input the worklet does not declare is never read, so the corner quietly keeps its last value;
    // an unregistered property arrives as its raw token stream — `calc(16px + 4px)` — which canvas
    // cannot parse into a length.
    expect(worklet).toContain('registerPaint(\n  "rl-squircle"');
    const declared = new Set([...worklet.matchAll(/"(--sq-[a-z-]+)"/g)].map((m) => m[1]!));
    const registered = new Set([...registrar.matchAll(/name: "(--sq-[a-z-]+)"/g)].map((m) => m[1]!));
    const used = new Set([...css.matchAll(/(--sq-[a-z-]+)\s*:/g)].map((m) => m[1]!));
    expect([...used].filter((n) => !declared.has(n)).sort(), "set in styles.css, not read by the worklet").toEqual([]);
    expect([...used].filter((n) => !registered.has(n)).sort(), "set in styles.css, never registered").toEqual([]);
  });
});

/** Every card is drawn ONE way (the owner, 10-19: "I don't like having borders nor do I like having the
 *  corners be normal rounding (non squircle)… it feels cheap"). What the corner and the edge look like
 *  in the composited window is cards-live.mjs's to measure; this pins what the stylesheet promises. */
describe("one card", () => {
  /** The card family. A new card joins it here, or the fill check below names it. */
  const CARDS = [".subagent-view-result", ".subagent-view-brief",
    ".edit-summary", ".permission-card", ".question-card", ".question-answered", ".plan-card", ".plan-decision", ".app-view-request",
    ".settings-row", ".card", ".cr-note", ".library-offer", ".saved-turn-open", ".library-tile", ".memory-reader",
    ".stat-tile", ".usage-card", ".machine-route", ".sim-device"];
  /** Cards made of a run of boxes, one card a list long: each box takes its share of the corners. */
  const RUNS = [".settings-row"];
  /** An edge drawn round a box or along one side of it: a border, a zero-blur ring, a stack with a ring
   *  in it, or an inset line — a light along the top edge read as a top border at 4× (the owner, 10-19). */
  const EDGE = /(^|;\s*)border(-top|-right|-bottom|-left)?:(?!\s*(none|0)\b)|0 0 0 (var\(--hairline-w\)|[\d.]+px) |inset 0 -?[\d.]+px 0 |var\(--shadow-card\)|var\(--line\)|--rl-card-rim/;

  it("draws no edge round any card, at rest", () => {
    // THE MUTANT: a hairline border, or the ring of the old card stack, put back on any one of them.
    for (const sel of [".delegation-group", ...CARDS]) expect(bodiesFor(sel).join(" "), sel).not.toMatch(EDGE);
  });

  it("rings a card that stands on a wall with one hairline in --card-edge, and nothing else", () => {
    // The owner, 12-29: over the dither a card's fill alone let it sink into the dots. THE MUTANTS: the
    // edge taken off one of these cards, drawn in a second colour, or the token pointed at the ink.
    expect(tokensCss).toContain("--card-edge: var(--line-strong);");
    const IN_TRANSCRIPT = [".edit-summary", ".permission-card", ".question-card", ".question-answered", ".plan-card", ".plan-decision", ".app-view-request"];
    const ON_WALL = [".fcs", ".sp-card", ".usage-card", ".stat-tile", ...IN_TRANSCRIPT];
    const PAINTED = [".usage-card", ".stat-tile", ...IN_TRANSCRIPT];
    const inList = (sel: string) => (r: (typeof RULES)[number]) =>
      r.selectors.some((s) => s.replace(/^:root\[data-squircle\] /, "").startsWith(":is(") && s.split(/[(,)]/).map((p) => p.trim()).includes(sel));
    for (const sel of ON_WALL) {
      expect(RULES.filter(inList(sel)).map((r) => r.body).join(" "), sel).toContain("border: var(--hairline-w) solid var(--card-edge)");
    }
    for (const sel of PAINTED) {
      const painted = RULES.filter(inList(sel)).filter((r) => r.selectors.some((s) => s.startsWith(":root[data-squircle]"))).map((r) => r.body).join(" ");
      expect(painted, sel).toContain("--sq-ring: var(--card-edge)");
      expect(painted, sel).toContain("--sq-ring-w: var(--hairline-w)");
    }
    // Only the hairline: none of them lifts.
    for (const sel of ON_WALL) for (const body of RULES.filter(inList(sel)).map((r) => r.body)) expect(body, sel).not.toMatch(/box-shadow:(?!\s*none)/);
  });

  it("gives each card its depth and the card's curve, declared for the Chromium that will draw it", () => {
    for (const sel of CARDS) {
      const body = bodiesFor(sel).join(" ");
      expect(body, sel).toContain("corner-shape: var(--corner-lg)");
      if (sel === ".settings-row") continue; // a run of rows rounds its ends, below
      expect(body, sel).toContain("border-radius: var(--r-squircle-card)");
      // A file is a card through the object token, which is the card's depth by another name.
      expect(body, sel).toMatch(/box-shadow: var\(--(card-lift|rl-object-shadow)\)/);
    }
    expect(bodiesFor(".settings-row:not(.settings-row + .settings-row)").join(" ")).toContain("border-start-start-radius: var(--r-squircle-card)");
    expect(bodiesFor(".settings-row:not(:has(+ .settings-row))").join(" ")).toContain("border-end-end-radius: var(--r-squircle-card)");
  });

  it("paints each card on the superellipse, and keeps the lift a ring-free box-shadow", () => {
    // THE MUTANTS: a card left off the painted list (its corner a circle beside the strip's
    // superellipse), or the old ringed stack on the painted card.
    for (const sel of CARDS) {
      const painted = bodiesFor(`:root[data-squircle] ${sel}`).join(" ");
      expect(painted, sel).toContain("background: paint(rl-squircle)");
      expect(painted, sel).toContain("--sq-radius-top: var(--r-squircle-card)");
      expect(painted, sel).not.toMatch(EDGE);
    }
  });

  it("draws the delegation results on the mockup's native curve", () => {
    const card = bodiesFor(".delegation-group").join(" ");
    expect(card).toContain("border-radius: var(--sq-lg)");
    expect(card).toContain("corner-shape: superellipse(var(--sq-k))");
    expect(card).toContain("background: var(--fill-1)");
    expect(card).not.toContain("box-shadow");
    expect(RULES.some(({ selectors }) => selectors.includes(":root[data-squircle] .delegation-group"))).toBe(false);
  });

  it("pulls Show full plan back by the quiet button's own padding, so its text meets the plan's edge", () => {
    // THE MUTANTS: the offset removed (the text 7px in from the plan's), or left a literal that the
    // page's larger quiet button no longer matches.
    expect(bodiesFor(".plan-more").join(" ")).toContain("margin-left: calc(-1 * var(--btn-pad-x))");
    expect(bodiesFor(".btn-quiet").join(" ")).toContain("padding: 0 var(--btn-pad-x)");
    expect(bodiesFor(".page .btn-quiet").join(" ")).toContain("--btn-pad-x: 10px");
  });

  it("reveals a result row's actions without moving anything, and keeps them in the tab order", () => {
    // THE MUTANTS: the actions hidden with display or visibility (out of the keyboard's reach), or set
    // in the row's flow, where showing them pushes the time and the takeaway.
    const acts = bodiesFor(".delegation-group-acts").join(" ");
    expect(acts).toContain("position: absolute");
    expect(acts).toContain("opacity: 0");
    expect(acts).not.toMatch(/display: none|visibility: hidden/);
    expect(bodiesFor(".delegation-group-member:is(:hover, :focus-within) > .delegation-group-acts").join(" ")).toContain("opacity: 1");
  });

  it("keeps the sub-agent list flat and draws the curve only on interaction", () => {
    expect(bodiesFor(".subagent-card").join(" ")).not.toMatch(/background|box-shadow|border/);
    expect(RULES.some(({ selectors }) => selectors.includes(":root[data-squircle] .subagent-card"))).toBe(false);
    const row = bodiesFor(".subagent-summary").join(" ");
    expect(row).toContain("background: none");
    expect(row).toContain("border-radius: var(--sq-md); corner-shape: superellipse(var(--sq-k))");
    expect(bodiesFor(".subagent-summary:hover").join(" ")).toContain("background: var(--fill-2)");
    expect(bodiesFor(".subagent-card + .subagent-card > .subagent-summary::before").join(" ")).toContain("background: var(--line)");
  });

  /* #1016: a light-only rule painted every row's title and "Runs inside …" line #b25a10, an orange
     that read as Claude's. The engine shows in the mark alone. THE MUTANTS: that rule back, or any
     rule in either face colouring the row's text with an engine, accent or literal colour. */
  it("draws a sub-agent row's title in ink and its line in quiet ink, in both faces", () => {
    expect(bodiesFor(".subagent-top").join(" ")).toContain("color: var(--ink)");
    expect(bodiesFor(".subagent-step").join(" ")).toContain("color: var(--ink-2)");
    const subject = (sel: string) => sel.split(/\s+(?![^(]*\))/).at(-1)!;
    const rowText = RULES.flatMap(({ selectors, body }) => selectors
      .filter((sel) => /\.subagent-(summary|top|task|step|step-text)(?![\w-])/.test(subject(sel)))
      .flatMap((sel) => [...body.matchAll(/(?:^|;)\s*color:\s*([^;]+)/g)].map((m) => `${sel} { color: ${m[1]!.trim()} }`)));
    expect(rowText.length).toBeGreaterThan(0);
    expect(rowText.filter((rule) => !/color: var\(--ink(-2)?\) }$/.test(rule))).toEqual([]);
  });

  it("draws a card as its fill alone: no lift, no ring and no inset line, in both faces", () => {
    // The owner, 11-15: cards should have no shadow. Once per face, dark's then light's. THE MUTANTS:
    // a lift back on either face, or its filter twin on light's.
    const lifts = [...tokensCss.matchAll(/--card-lift: ([^;]+);/g)].map((m) => m[1]!.trim());
    expect(lifts).toEqual(["none", "none"]);
    const filters = [...tokensCss.matchAll(/--card-lift-filter: ([^;]+);/g)].map((m) => m[1]!.trim());
    expect(filters.every((f) => f === "none"), filters.join(" | ")).toBe(true);
  });

  /* A card's fill is what makes it a card, so a new rule that paints one is held to the family. The
     exceptions are each something else wearing the fill: a field (which keeps the line's edge — it is
     a place to type), a mark the size of a glyph, and a hover state. THE MUTANT: a card added with a
     card's fill and a plain corner, which renders a round rect next to the strip's superellipse. */
  it("holds every rule that fills a box as a card to the family", () => {
    const NOT_CARDS = [".cr-field", ".sched-modal-name", ".sched-modal-goal"];
    const filled = RULES.filter((r) => /background(-color)?: var\(--(rl-card|rl-tile|chart-surface)\)/.test(r.body))
      .flatMap(partsOf).filter((sel) => !sel.startsWith(":root"));
    expect(filled.filter((sel) => !CARDS.includes(sel) && !RUNS.includes(sel) && !NOT_CARDS.includes(sel)).sort()).toEqual([]);
  });

  it("draws a run of boxes as one card: no edges, the curve at its two ends, painted", () => {
    // THE MUTANTS: a run's ends left on the old circular rung, or the run left unpainted.
    const ends = { ".settings-row": [".settings-row:not(.settings-row + .settings-row)", ".settings-row:not(:has(+ .settings-row))"] } as const;
    for (const sel of RUNS) {
      for (const part of [sel, ...ends[sel as keyof typeof ends]]) expect(bodiesFor(part).join(" "), part).not.toMatch(EDGE);
      expect(bodiesFor(`:root[data-squircle] ${sel}`).join(" "), sel).toContain("background: paint(rl-squircle)");
      const [first, last] = ends[sel as keyof typeof ends];
      expect(bodiesFor(first).join(" "), first).toContain("border-start-start-radius: var(--r-squircle-card)");
      expect(bodiesFor(last).join(" "), last).toContain("border-end-end-radius: var(--r-squircle-card)");
      expect(bodiesFor(`:root[data-squircle] ${first}`).join(" "), first).toContain("--sq-radius-top: var(--r-squircle-card)");
      expect(bodiesFor(`:root[data-squircle] ${last}`).join(" "), last).toContain("--sq-radius-bottom: var(--r-squircle-card)");
    }
  });

  /* The Light / Dark / System tiles (the coordinator, 10-19: borderless too). They are set INTO a
     settings card, so each is a well in it rather than a card on it, and the chosen one is a fill.
     THE MUTANTS: the hairline back on a tile, the ring back as the chosen state, or a tile left off the
     painter. */
  it("draws the theme's three tiles as wells on the card's curve, the chosen one by its fill", () => {
    const tile = bodiesFor(".mode-card").join(" ");
    expect(tile).not.toMatch(EDGE);
    expect(tile).toContain("background: var(--fill-2)");
    expect(tile).toContain("border-radius: var(--r-squircle-card)");
    const chosen = bodiesFor(".mode-card[data-selected]").join(" ");
    expect(chosen).toContain("background: var(--accent-tint)");
    expect(chosen).not.toMatch(/box-shadow|border|outline/);
    const painted = bodiesFor(":root[data-squircle] .mode-card").join(" ");
    expect(painted).toContain("background: paint(rl-squircle)");
    expect(painted).toContain("--sq-fill: var(--fill-2)");
    expect(bodiesFor(":root[data-squircle] .mode-card[data-selected]").join(" ")).toContain("--sq-fill: var(--accent-tint)");
  });

  /* With no lift, a light card has only its fill to stand on, and Codex's light paper is white: a white
     card on it measured no step at all (0 levels, live). So it stands a step UNDER the paper. THE
     MUTANTS: the light card or tile put back on the white surface, a card that took the surface or the
     chart's ground left on it, or the theme tiles left on the well the card now sits at. */
  it("uses the first ink overlay for a light card and its painted curve", () => {
    expect(tokensCss).toContain("--fill-1: rgb(var(--ink-rgb) / 0.04)");
    expect(bodiesFor(".permission-card").join(" ")).toContain("background: var(--fill-1)");
    expect(css).toMatch(/\.permission-card[^{}]*\{ --sq-fill: var\(--fill-1\)/);
  });

  it("casts no lift from a light run of settings rows: a card is its fill (11-15)", () => {
    /* The run of rows takes the card's lift only through the token, and the token is none. THE
       MUTANTS: a drop-shadow written into the run's own rule, or the token given one again. */
    expect(bodiesFor(':root[data-mode="light"] :has(> .settings-row):not(:has(> :not(.settings-row)))').join(" ")).not.toContain("drop-shadow");
    expect(tokensCss).toMatch(/--card-lift-filter: none;/);
  });
});

/** Light mode is a real mode, not a filter over the dark one. These pin the colours that were being
 *  written as dark-tuned literals in `styles.css` — one layer below the token ramps, where a sweep of
 *  tokens.css cannot see them — and, just as importantly, the ones that deliberately do NOT flip. */
/* The owner's report: the band behind the address field and the arrows was a different colour from
   the rest of the browser pane, and both from the session pane. The pane's chrome paints nothing, so it
   is the session pane's ground; the view's host painted the opaque panel tone under a new tab and round
   a device box, which beside the translucent band read as a lighter strip. THE mutants: a `background`
   back on the host's own rule, or on the chrome. Only the page's white, and only while the page shows. */
describe("the browser pane is one ground", () => {
  it("paints nothing behind its chrome or in the view's rectangle", () => {
    // The pane itself is the one ground, opaque for now (12-05, theme/opaque-surfaces.test.ts); nothing
    // inside it paints a second one.
    expect(RULES.filter((r) => partsOf(r).includes(".browser-pane")).map((r) => r.body).join(" ")).toContain("background: var(--canvas)");
    for (const sel of [".browser-chrome", ".browser-view-host", ".new-tab", ".browser-error", ".browser-connecting"]) {
      for (const body of RULES.filter((r) => partsOf(r).includes(sel)).map((r) => r.body)) expect(body, sel).not.toMatch(/(^|;|\s)background(-color)?:/);
    }
    // Not white under a page either: the view trailing its host by a pixel showed it as a ring round the page.
    const painted = RULES.filter((r) => /(^|;|\s)background(-color)?:/.test(r.body)).flatMap(partsOf).filter((s) => s.includes(".browser-view-host"));
    expect(painted).toEqual([]);
  });
});

/* An incognito tab is said by its mark and one word, never by a colour or a theme (design.md). The
   marker beside the address field is the prompter's mode-word pattern: the secondary ink at body weight,
   no pill. THE mutants: a fill, an edge or a corner on the marker, a hover that does more than move its
   ink, and a ground or a tint on the blank incognito tab. */
describe("an incognito tab's marker and blank page", () => {
  it("draw no pill, no fill and no tint", () => {
    const marker = RULES.filter((r) => partsOf(r).some((x) => x.startsWith(".browser-incognito")));
    expect(marker.length).toBeGreaterThan(0);
    for (const { body } of marker) expect(body).not.toMatch(/(^|;|\s)(background(-color)?|border(-[a-z]+)*|box-shadow|outline|border-radius|corner-shape|filter|opacity):/);
    const rest = marker.filter((r) => partsOf(r).includes(".browser-incognito")).map((r) => r.body).join(" ");
    expect(rest).toContain("color: var(--ink-2)");
    expect(rest).toContain("font-weight: var(--t-weight-regular)");
    // A hover, if it ever gets one, moves the ink and nothing else.
    for (const { body } of marker.filter((r) => partsOf(r).some((x) => x.includes(":hover")))) {
      expect(body.split(";").map((d) => d.split(":")[0]!.trim()).filter(Boolean)).toEqual(["color"]);
    }
    for (const { body } of RULES.filter((r) => partsOf(r).some((x) => x.includes(".new-tab-incognito")))) {
      expect(body).not.toMatch(/(^|;|\s)(background(-color)?|filter|opacity|box-shadow):/);
    }
  });
});

/* The browser pane's mark is Realm's flat mark (BrowserErrorPage.tsx), filled, not the stroked spiral it
   replaced. It loops only while a load is in flight, pauses with the rest when nobody is looking, and
   under reduced motion is simply drawn — the first page's mark going altogether. */
describe("the browser pane's mark", () => {
  it("is filled in the accent, and the spiral's stroke and dashes are gone", () => {
    expect(bodiesFor(".reach-mark").join(" ")).toContain("color: var(--accent)");
    expect(bodiesFor(".reach-mark-shape").join(" ")).toContain("fill: currentColor");
    expect(css).not.toMatch(/\.reach-mark-(?:line|pulse)\b/);
    expect(RULES.filter((r) => partsOf(r).some((p) => p.includes(".reach-mark"))).map((r) => r.body).join(" ")).not.toMatch(/stroke/);
  });

  it("fades up once without holding its opacity, so the busy dim can still ease in and out", () => {
    // `both` would hold the animation's implicit end over the property for good, and the dim below
    // would land in one frame instead of on its transition.
    expect(bodiesFor(".reach-mark-shape").join(" ")).toMatch(/animation: rl-reach-in var\(--dur-move\) var\(--ease-out-strong\) backwards/);
  });

  it("shimmers like a working label: the band's core goes past the accent — lighter on dark, deeper on light", () => {
    /* The band used to peak at the accent itself, over the mark's own dimmed accent: a wipe of one
       colour rather than a light crossing it. The core is the shimmer's bright end, per face. */
    expect(bodiesFor(".reach-mark-shine").join(" ")).toContain("stop-color: var(--reach-shine)");
    expect(bodiesFor(".reach-mark").join(" ")).toContain("--reach-shine: oklch(from var(--accent) .97 .04 h)");
    expect(bodiesFor(':root[data-mode="light"] .reach-mark').join(" ")).toContain("--reach-shine: oklch(from var(--accent) calc(l - .16) c h)");
  });

  it("dims and runs a glint only while busy, and the glint is a loop the quiet rules pause", () => {
    expect(bodiesFor(".reach-mark-glint").join(" ")).toContain("opacity: 0");
    expect(bodiesFor(".reach-mark[data-busy] .reach-mark-shape").join(" ")).toContain("opacity: .35");
    expect(bodiesFor(".reach-mark[data-busy] .reach-mark-glint").join(" ")).toContain("animation: rl-reach-glint 1.4s linear infinite");
    const paused = RULES.filter((r) => r.body.includes("animation-play-state: paused")).flatMap(partsOf);
    expect(paused).toContain(":root[data-quiet] .reach-mark[data-busy] .reach-mark-glint");
  });

  it("under reduced motion is simply drawn", () => {
    const reduced = blockAfter("@media (prefers-reduced-motion: reduce)").replace(/\s+/g, " ");
    expect(reduced).toContain(".reach-mark[data-busy] .reach-mark-shape { opacity: 1; }");
    expect(reduced).toContain(".reach-mark-glint { display: none; }");
  });

  it("first run's focus ring stays off the prompter's own textarea", () => {
    // The card clips the ring on three sides, so what survives reads as a blue rule inside the composer.
    const textareas = RULES.flatMap(partsOf).filter((p) => /onboarding.*\btextarea\b.*:focus-visible/.test(p));
    expect(textareas.length).toBeGreaterThan(0);
    for (const sel of textareas) expect(sel).toContain("textarea:not(.composer-input)");
  });

  it("the onboarding mark is the three-plane mark as drawn, with no filter for the light face", () => {
    for (const body of RULES.filter((r) => partsOf(r).some((p) => p.includes(".onboarding-mark"))).map((r) => r.body)) {
      expect(body).not.toMatch(/filter/);
    }
  });
});

/* The owner's ask (12-24): a page on its way into an empty pane shows the loader beside working
   teammates, in the middle of the pane. THE mutants: the old 12% lift back, a hold as long as the
   loader's elsewhere, the accent instead of the quiet ink, or the loader hidden under Reduce motion. */
describe("the web pane's loading grid", () => {
  it("sits in the true middle of the page's rectangle, in the quiet ink, after the page's shorter wait", () => {
    const body = bodiesFor(".browser-connecting").join(" ");
    expect(body).toContain("inset: 0");
    expect(body).toContain("place-items: center");
    expect(body).not.toMatch(/padding/);
    expect(body).toContain("color: var(--ink-3)");
    expect(body).toContain("--wait-show: var(--wait-page)");
    expect(tokensCss).toMatch(/--wait-page: 200ms;/);
    expect(bodiesFor('.spinner[data-size="32"]').join(" ")).toContain("--orbit-size: 32px");
  });

  it("keeps the loader's still pattern under Reduce motion rather than going", () => {
    const reduced = blockAfter("@media (prefers-reduced-motion: reduce)");
    expect(reduced).not.toMatch(/browser-connecting/);
  });
});


describe("light mode", () => {
  const tokens = readTokens();
  const lightBlocks = [...tokens.matchAll(/:root\[data-mode="light"\]\s*\{([^}]*)\}/g)].map((m) => m[1]!).join("\n");

  /** Black or white written literally, in either the comma or the space syntax. */
  const RAW_INK = /rgba?\(\s*(?:0[\s,]+0[\s,]+0|255[\s,]+255[\s,]+255)[\s,/)]|(?<![\w-])#(?:fff|ffffff)(?![\w-])/i;
  /** Every rule allowed to write one, and the reason it is not the theme's to flip. */
  const NOT_THE_THEMES_TO_FLIP = new Map([
    // Appearance's mode cards draw a light window and a dark one in fixed colours, whatever mode the page is
    // in: they are pictures of the modes. The knob, the radio's dot and the app-icon tile are white by design.
    [".sp-appearance", "the mode cards' fixed shadows"], [".sp-mode .w.d .pr", "a picture of the dark window"],
    [".sp-mode .w.d .sp-win", "a picture of the dark window"], [".sp-mode .w.l .pn", "a picture of the light window"],
    [".sp-mode .w.l .pr", "a picture of the light window"], [".sp-mode .w.l .sp-win", "a picture of the light window"],
    [".radio::after", "the dot is white on the accent"],
    [".sp-appearance .sp-set .slider-row input[type=\"range\"]::-webkit-slider-thumb", "a white knob"],
    // Drawn on a video frame or a photo the user supplied. The picture is the same picture in both
    // modes, so chrome over it answers to the picture.
    // On the device's own picture, which is the same picture in both modes (approved mockup 33).
    [".sim-veil", "on the device's picture"], [".sim-hint-live::after", "the hint's rim: white over the device in dark, black in light"],
    [".media-play", "on a video frame"], [".media-play:hover", "on a video frame"],
    [".video-controls", "on a video frame"], [".video-controls .btn.ghost:hover:not(:disabled)", "on a video frame"], ['.video-controls .btn.ghost[aria-pressed="true"]', "on a video frame"],
    [".video-volume", "on a video frame"], [".video-volume::-webkit-slider-thumb", "on a video frame"],
    [".video-scrub-track", "on a video frame"], [".video-scrub-buffered", "on a video frame"], [".video-scrub-thumb", "on a video frame"],
    [".video-scrub-hover", "on a video frame"], [".video-player[data-full]", "the full-screen letterbox"],
    [".video-player[data-full] .media-el", "the full-screen letterbox"],
    [".attach-ext", "on the attached page"], [".attach-play", "on a video frame"],
    // The Library tile's caption, which comes up over the file's own picture.
    [".library-tile-caption", "on the file's own picture"],
    // HSV's square is white to the hue across and the colour to black down, in either mode: it is the colour space drawn, not ink.
    [".cp-field", "the colour picker's saturation and brightness field"],
    [":is(.library-sidebar, .library-items, .library-search-menu)", "approved paper, ink on previews, and media overlays"],
    [':root[data-mode="dark"]:is(:not([data-theme]), [data-theme="realm"]) :is(.library-sidebar, .library-items, .library-search-menu)', "Library’s approved dark control edge"],
    [".sf-skillspage", "the profile Skills search’s glass highlight (mockup 03)"],
    /* A switch knob is white in both modes, the way it is on every platform that has one. It used to
       take `--fill-1`, which flips — so in dark mode the OFF state was a dark dot on a light track,
       backwards from every switch a person has ever used, and the ON state was a dark dot on the
       accent. The knob answers to the track it rides, not to the page behind it. */
    [".switch::after", "a switch knob is white on both faces"],
    // The slider's handle is the switch's knob, for the same reason and with the same answer: two
    // round controls a few rows apart must not disagree about what a handle looks like.
    ['.slider-row input[type="range"]::-webkit-slider-thumb', "the same knob the switch wears"],
    // …and so is the knob on the model picker's effort track, which is a slider in all but element.
    [".mp-track-knob", "the same knob the switch wears"],
    [".mp-switch-pill::after", "the same knob the switch wears"],
    // The effort effects (10-model-picker) are light: white sheens, the knob's face and the passed stops are the same white in both faces.
    [".model-chip .shimmer", "the Max word's white highlight"], [".eff-head .shimmer", "the Max word's white highlight"],
    [".model-picker .track .knob i.k-face", "the knob's face is white in both faces"], [".model-picker .track .stop.in", "a passed stop is white on the accent fill"],
    [".model-picker .track.lv-max .k-face", "the knob's face is white in both faces"], [".model-picker .track.lv-ultra .stop.in", "a passed stop is white on the spectrum"],
    [".model-picker .track .l-ultra::after", "a white sheen over the spectrum"],
    // 10-model-picker's charge colour, drawn for dark only.
    ['html[data-mode="dark"] .model-picker', "the effort charge made for dark mode alone"],
    [".backdrop-moves", "on the background's own picture"],
    // An element's name, drawn over the DEVICE's own screen — whatever the simulator is showing is
    // the same in both modes, so the halo that keeps the name legible on it answers to the device.
    [".sim-ax-label", "on the device's own screen"],
    // Matching the native WebContentsView's own opaque white, so the sliver it trails during a
    // resize cannot flash the panel tone through the gap.
    [".browser-view-host[data-page]:not([data-device]):not([data-yielded])", "the browser view's own ground"],
    // The stop square on the rail's recording light: white on the red fill, one value for both modes.
    [".rail-recording-stop", "ink on a filled control"],
    // Mockups 20 and 21: white on a space's own colour, and on the danger fill, in both modes.
    [".sf-tile", "white glyph on the space's colour"],
    [".sf-btn.danger", "white on the danger fill"],
    // …and the paper itself, white in both modes: the file is the file, never inverted for dark.
    [".pdf-page[data-painted]", "a page of the file is white paper on both faces"],
    [".latex-new-thumb", "a template's little page is white paper on both faces, as a PDF's page is"],
    [".pdf-thumb-page[data-painted]", "a page of the file is white paper on both faces"],
    // An agent's cursor on a machine's screen: white with its colour outside, on both faces, as the
    // injected one is on a page, and white words on a palette colour that does not flip either.
    [".machine-cursor-glyph", "an agent's pointer is white on both faces"],
    // The PDF glass bar's inner hairline is white on the dark face; the light face has its own black one.
    [':root[data-mode="dark"]', "the dark face's glass-bar hairline"],
    [".machine-cursor[data-hue]", "ink on a palette colour that does not flip"],
    // The meeting assistant is pinned dark on purpose (ThemeBridge pinDark): black tint over the HUD
    // material, white hairlines and keycaps, one value for both modes.
    [':root[data-surface="quick-chat"][data-assistant]', "the assistant is pinned dark"], [".quick-chat-hint kbd", "a keycap on the pinned-dark assistant"],
    // What's new's stages are drawn scenes of the product on a mockup-fixed ground: the effort spectrum's white knob
    // and stops sit on its colour ramp, and the tour's duration is white on the dark chip over the picture.
    [".wn-effort-knob", "the knob on the effort spectrum is white on its colour ramp"], [".wn-effort-stops i", "a stop on the effort spectrum is white on its colour ramp"],
    [".wn-watch time", "white on the tour chip over the header picture"], [".wn[data-playing] .wn-effort-knob::after", "the sparks off the effort knob are white on its colour ramp"],
    [":is(.onboarding-shell, .onboarding-ready-shell, .onboarding-sheet)", "the onboarding modal scrim and Return key badge keep their ink in both modes"],
    [".fc", "a file card's poster edge is the mockup's own pair: black in light, white in dark (58-file-cards.html)"],
    [':root[data-mode="dark"] .fc', "the dark half of that pair"],
  ]);

  it("no rule paints a raw black or white that the mode cannot reach", () => {
    // The failure is invisible from tokens.css: every ramp there flips correctly, and then a
    // component writes `rgba(0,0,0,.45)` one layer below it and never changes. Anything that
    // genuinely must not flip is either a named token now or listed above with its reason.
    const offenders = RULES
      .filter((r) => RAW_INK.test(r.body))
      .flatMap((r) => r.selectors)
      .filter((sel) => !sel.startsWith(':root[data-mode="light"]') && !NOT_THE_THEMES_TO_FLIP.has(sel));
    expect(offenders.sort()).toEqual([]);
  });

  it("every picture takes its edge from one token that flips with the mode", () => {
    // It was eight copies of `outline: 1px solid rgba(255,255,255,.1)`, each with a light override
    // beside it: a pair every new picture had to know to write twice.
    const PICTURE = "outline: 1px solid var(--picture-outline); outline-offset: -1px";
    for (const sel of [".md img", ".ql-page", "img.avatar", ".media-viewer-img", ".pairing-code", ".pdf-page", ".pdf-thumb-page", ".diff-thumb"]) {
      expect(bodiesFor(sel).join(" "), sel).toContain(PICTURE);
    }
    expect(RULES.filter((r) => /outline(-color)?:[^;]*rgba?\(/.test(r.body)).flatMap((r) => r.selectors)).toEqual([]);
    // A PDF page is a full-pane white sheet, and on the light face 10% left it without an edge
    // (measured by pdf-view-live.mjs): its light value is a step heavier.
    expect(bodiesFor(`:root[data-mode="light"] .pdf-page`).join(" ")).toContain("--picture-outline: oklch(0 0 0 / 0.14)");
  });

  it("the scrims are the one colour that has to differ per mode", () => {
    // A veil subtracts from what is behind it, so the same alpha over a near-white window is a much
    // heavier dim than over a dark one. Everything else here can be one value for both modes.
    for (const sel of [".sheet-backdrop", ".spaces-backdrop"]) expect(bodiesFor(sel).join(" "), sel).toContain("background: var(--scrim)");
    expect(bodiesFor(".palette-backdrop").join(" ")).toContain("background: var(--scrim)");
    expect(lightBlocks).toContain("--scrim:");
  });

  it("the colours that answer to something other than the theme are named, and stay put", () => {
    // Each of these is drawn ON something that is the same in both modes — a machine's dark letterbox,
    // or a picture the user attached — so a light override would be the bug. They are tokens rather
    // than literals precisely so that reading is available to the next sweep.
    for (const token of ["--terminal-ink-dim", "--on-media"])
      expect(lightBlocks, token).not.toContain(`${token}:`);
    expect(bodiesFor(".machine-starting").join(" ")).toContain("color: var(--terminal-ink-dim)");
    expect(bodiesFor(".attach-ext").join(" ")).toContain("color: var(--on-media)");
    for (const sel of [".btn.primary", ".btn.danger"])
      expect(bodiesFor(sel).join(" "), sel).toContain("box-shadow: var(--shadow-control-fill)");
    expect(bodiesFor(".composer-send").join(" ")).toContain("box-shadow: none");
  });

  it("shares the device toolbar's lift with file tiles and saved turns", () => {
    // Files, saved turns and the device toolbar share the raised object's lift.
    expect(bodiesFor(":root").join(" ")).toContain("--rl-object-shadow: var(--object-lift)");
    expect(tokensCss).toContain("--object-lift: var(--shadow-raised);");
    expect(RULES.filter((r) => /(^|[;\s])--rl-object-shadow\s*:/.test(r.body)), "defined once, so there is one place to change it").toHaveLength(1);
    for (const sel of [".sim-toolbar", ".library-tile", ".saved-turn-open", ".attach-art"]) {
      const body = bodiesFor(sel).join(" ");
      expect(body, sel).toContain("box-shadow: var(--rl-object-shadow)");
      expect(body, `${sel} keeps a rim of its own as well`).not.toMatch(/border: var\(--hairline-w\) solid|inset 0 0 0 var\(--hairline-w\)/);
    }
    /* Painted too: the card family's shared painted rule hands each member the card's lift (none), and
       the two objects in the family win theirs back after it. THE MUTANT: a painted object left on none. */
    for (const sel of [".library-tile", ".saved-turn-open"]) {
      const shadows = bodiesFor(`:root[data-squircle] ${sel}`).filter((b) => b.includes("box-shadow"));
      expect(shadows.at(-1), `painted ${sel}`).toContain("box-shadow: var(--rl-object-shadow)");
    }
    // One ring round a picture: the tile's, outside it. A second traced inside sat half a pixel off it.
    expect(RULES.filter((r) => r.selectors.some((sel) => sel.startsWith(".library-tile[data-thumb]::after")))).toEqual([]);
    expect(bodiesFor(".library-tile").join(" ")).toContain("overflow: hidden");
    // A file the agent will drop keeps its warning ring, and rests on the same lift as every other.
    expect(bodiesFor('.attach-tile[data-disposition="ignored"] .attach-art').join(" ")).toContain("box-shadow: var(--shadow-ignored-attachment-edge), var(--shadow-card-lift)");
    /* Painted, the attachment's well takes the same surface: the painter draws its fill and nothing
       round it, and the shadow is a filter on the control round the well — not on the well, whose own
       clip-path would cut it off. THE mutants: a ring handed back to the painter, or no lift. */
    expect(bodiesFor(":root").join(" ")).toContain("--rl-object-lift-filter: var(--shadow-card-lift-filter)");
    expect(bodiesFor(":root[data-squircle] .attach-art").join(" ")).not.toContain("--sq-ring");
    expect(bodiesFor(":root[data-squircle] .attach-open").join(" ")).toContain("filter: var(--rl-object-lift-filter)");
    expect(bodiesFor(":root[data-squircle] .attach-art").join(" ")).not.toContain("filter:");
  });

  it("uses two ordered overlays for the file card inside the dock", () => {
    expect(bodiesFor(".session-files .library-tile").join(" ")).toContain("background: var(--fill-2)");
    expect(bodiesFor(".session-files .library-tile:hover").join(" ")).toContain("background: var(--fill-3)");
  });

});

describe("§6 do-NOT-animate list", () => {
  it("names transition properties and uses motion tokens for easing", () => {
    const transitions = css.match(/\btransition(?:-property|-timing-function)?\s*:[^;{}]+/g) ?? [];
    const animations = css.match(/(?:\banimation(?:-timing-function)?|--caret-(?:motion(?:-x)?|block))\s*:[^;{}]+/g) ?? [];
    const keyword = /(?<![\w-])(?:ease-in-out|ease-out|ease-in|ease)(?![\w-])/;
    const implicitAll = /^transition\s*:\s*(?:[\d.]+m?s\b|var\(--dur-)/;
    expect(transitions.filter((value) => /(?<![\w-])(?:all|linear)(?![\w(-])/.test(value) || implicitAll.test(value))).toEqual([]);
    expect([...transitions, ...animations].filter((value) => keyword.test(value))).toEqual([]);
  });

  it("popovers travel only on entry and keep their fades under Reduce Motion", () => {
    expect(LADDER["--dur-menu"]).toBe(90);
    expect(LADDER["--dur-menu-exit"]).toBe(70);
    expect(bodiesFor(".popover.enter").join(" ")).toContain("rl-popover-in var(--dur-menu) var(--ease-out)");
    expect(bodiesFor(".popover.leave").join(" ")).toContain("rl-fade-out var(--dur-menu-exit) var(--ease-fade)");
    expect(blockAfter("@keyframes rl-popover-in")).toContain("translateY(calc(-4px * var(--travel))) scale(calc(1 - 0.02 * var(--travel)))");
    expect(blockAfter("@keyframes rl-fade-out").replace(/\s+/g, " ").trim()).toBe("to { opacity: 0; }");
    const reduced = blockAfter("@media (prefers-reduced-motion: reduce)");
    expect(reduced).toContain(".popover.enter { animation: rl-fade-in var(--dur-menu) var(--ease-fade)");
    expect(reduced).toContain(".popover.leave { animation: rl-fade-out var(--dur-menu-exit) var(--ease-fade)");
  });

  it("draws the keyboard palette without an entrance", () => {
    for (const selector of [".palette", ".palette-backdrop"]) {
      expect(bodiesFor(selector).join(" ")).not.toMatch(/\b(?:animation|transition):/);
    }
  });

  it("the prompter's drop target is instant — §6 does not animate anything during an active drag", () => {
    for (const sel of [".composer[data-dropping]", ".composer-drop-hint"]) {
      for (const body of bodiesFor(sel)) {
        expect(body, `${sel} { ${body} }`).not.toContain("transition");
        expect(body, `${sel} { ${body} }`).not.toContain("animation");
      }
    }
    // …and the hint never eats the drop it is describing.
    expect(bodiesFor(".composer-drop-hint").join(" ")).toContain("pointer-events: none");
  });

  it("uses the line for the pane divider and the strong line during a drag", () => {
    expect(bodiesFor(".resize-handle").join(" ")).toContain("background: var(--line)");
    for (const sel of [".resize-handle:hover", ".resize-handle[data-resize-handle-active]"]) {
      expect(bodiesFor(sel).join(" "), sel).toContain("background: var(--line-strong)");
    }
  });

  it("uses a stronger ink alpha for adjacent focus edges and dragging", () => {
    expect(tokensCss).toContain("--line: rgb(var(--ink-rgb) / 0.08);");
    expect(tokensCss).toContain("--line-strong: rgb(var(--ink-rgb) / 0.16);");
    expect(tokensCss).toContain("--line-strong: rgb(var(--ink-rgb) / 0.14);");
  });

  /* A divider may FADE, but it may never ease into position.
     What this has always been protecting is the drag: a transition on anything that decides where
     the handle is puts the line behind the pointer that is dragging it, and the pane edge arrives
     after the mouse. That is a fact about geometry, not about the word "transition" — the hover
     highlight is an opacity on a pseudo-element, which paints and cannot move anything. So the rule
     is the same rule §6 states for every hover fill in the app (colour, never geometry), enforced
     here rather than restated: list what may be transitioned, and let the ban do the rest.
     `animation` stays out entirely; nothing on a control this direct should run on its own clock. */
  /* The kill that silently killed nothing.
     `*` is a type selector: it matches ELEMENTS, and a `::before` is not one. So `@media
     (prefers-reduced-motion: reduce) { * { transition: none } }` read like an app-wide guarantee and
     left every pseudo-element transition running — the switch knob's throw, the checkbox tick, both
     slider thumbs, the space strip's marker, the divider highlights. Caught in a real window under
     `Emulation.setEmulatedMedia`, where the media query matched and the computed duration on
     `.sb-resize::after` was still 180ms. This pins the selector list AND the reason it has to exist,
     so the day nothing transitions on a pseudo-element the test says so rather than passing. */
  it("stops motion on pseudo-elements too, where `*` alone never reached", () => {
    const pseudoTransitions = RULES.filter(
      (r) => /transition:\s*(?!none)/.test(r.body) && partsOf(r).some((s) => s.includes("::")),
    );
    expect(pseudoTransitions.length, "no pseudo-element transitions left — this guard is now moot")
      .toBeGreaterThan(0);

    for (const guard of [/@media \(prefers-reduced-motion: reduce\)/, /\[data-theme-switching\]/]) {
      const block = RULES.find((r) => r.body.includes("transition: none !important")
        && (guard.source.includes("reduced") ? partsOf(r).includes("*") : partsOf(r).some((s) => s.includes("data-theme-switching"))));
      expect(block, `no blanket transition kill for ${guard.source}`).toBeTruthy();
      const parts = partsOf(block!).join(" ");
      expect(parts, `${guard.source} kill skips ::before`).toContain("::before");
      expect(parts, `${guard.source} kill skips ::after`).toContain("::after");
    }
  });

  it("resize handles transition paint only — a drag must track the pointer exactly", () => {
    const PAINT = ["opacity", "background-color", "color"];
    for (const r of RULES.filter((x) => x.selectors.some((s) => s.startsWith(".resize-handle") || s.startsWith(".sb-resize")))) {
      const where = r.selectors.join(",");
      expect(r.body, where).not.toContain("animation");
      const transition = /transition:([^;}]*)/.exec(r.body);
      if (!transition) continue;
      const properties = transition[1]!.split(",").map((part) => part.trim().split(/\s+/)[0]!);
      for (const property of properties) expect(PAINT, `${where} transitions ${property}`).toContain(property);
    }
  });

  it("a disabled switch is visibly disabled, wherever it is nested", () => {
    // `.switch:checked` paints the accent at full strength, and `disabled` changes nothing else about
    // it — a dependent toggle would otherwise read as live and on. The only other disabled treatment
    // a switch can pick up is `.slider-row input:disabled`, which reaches the one switch that happens
    // to sit inside a slider row and no other.
    expect(bodiesFor(".switch:disabled").join(" ")).toContain("opacity: .45");
  });

  it("the focused-pane marks are instant — §6 does not animate pane focus switching", () => {
    // The underline, the inked header icon and the empty-leaf top rule all move when focus moves.
    const focusRules = RULES.filter((x) => x.selectors.some((s) => /^\.panel(\[data-focused\]|-title|-icon)/.test(s)));
    expect(focusRules.length).toBeGreaterThanOrEqual(3);
    for (const r of focusRules) expect(r.body, r.selectors.join(",")).not.toContain("transition");
  });

  it("a theme swap is fenced by a root mark that kills every transition (useTheme sets it)", () => {
    expect(bodiesFor(":root[data-theme-switching] *").join(" ")).toContain("transition: none !important");
  });

  it("prefers-reduced-motion stops travel and loops while preserving surface fades", () => {
    const reduced = blockAfter("@media (prefers-reduced-motion: reduce)");
    expect(reduced).toContain("animation: none !important");
    expect(reduced).toContain("transition: none !important");
    expect(reduced).toContain(".toast:not([data-leaving]) { animation: rl-fade-in");
    expect(reduced).toContain(".toast[data-leaving] { transition: opacity");
    expect(reduced).toContain(".panel-body .pane-slot { animation: rl-fade-in");
  });

  it("a transcript permission card arrives and leaves on the approval stack's rungs, and draws no exit under Reduce motion", () => {
    // THE MUTANTS: the card cut out with no exit, a curve or rung of its own, a fold that leaves the
    // row's height to jump on unmount, or a reader on Reduce motion still shown the fold and the sink.
    const arrive = '.transcript-col > .pending-request[data-kind="permission"][data-enter]:not([data-leaving])';
    const leave = ".transcript-col > .pending-request[data-leaving]";
    expect(bodiesFor(arrive).join(" ")).toContain("animation: rl-ap-arrive var(--dur-enter) var(--spring-smooth)");
    expect(bodiesFor('.ap-card[data-move="arrive"]:not(.behind, [data-leaving])').join(" ")).toContain("animation: rl-ap-arrive var(--dur-enter) var(--spring-smooth)");
    const out = bodiesFor(leave).find((b) => b.includes("animation: rl-request-fold"));
    expect(out).toContain("pointer-events: none");
    // Its room closes on the stack's move rung, which the card stays mounted for (leaving-requests.ts).
    expect(out).toContain("animation: rl-request-fold var(--dur-move) var(--spring-smooth) both");
    const hold = readFileSync(repoFile("apps/desktop/src/renderer/src/panes/session/leaving-requests.ts"), "utf8");
    expect(Number(hold.match(/export const FOLD_MS = (\d+);/)?.[1])).toBe(LADDER["--dur-move"]);
    expect(Number(hold.match(/export const HOLD_MS = (\d+);/)?.[1])).toBe(LADDER["--dur-press"]);
    expect(out).toContain("transition: opacity var(--dur-exit) var(--ease-fade)");
    // The sink is the inner card's: on the row it would carry the row's clip down over the next line.
    expect(bodiesFor(leave).join(" ")).not.toMatch(/translate/);
    const sink = bodiesFor(`${leave} > .permission-card`).join(" ");
    expect(sink).toContain("translate: 0 calc(16px * var(--travel))");
    expect(sink).toContain("transition: translate var(--dur-exit) var(--ease-out)");
    expect(out).toContain("overflow: clip");
    expect(blockAfter("@keyframes rl-request-fold").replace(/\s+/g, " ")).toContain("from { height: var(--leave-h); } to { height: 0; padding-top: 0; }");
    // Folded, the row must stand for no row at all: its margin cancels exactly the column's gap. A
    // margin with no gap to cancel leaves the column that much short, and it steps back on unmount.
    const px = (body: string, prop: string) => Number(body.match(new RegExp(`(?:^|;|\\s)${prop}:\\s*(-?[\\d.]+)(?:px)?\\s*(?:;|$)`))?.[1]);
    const row = '.transcript-col > .pending-request[data-kind="permission"]';
    for (const [col, rowRule] of [[".transcript-col", row], [".session-pane .transcript-col", `.session-pane ${row}`]] as const) {
      const gap = px(bodiesFor(col).filter((b) => /(?:^|;|\s)gap:/.test(b)).at(-1)!, "gap");
      const own = bodiesFor(rowRule).at(-1)!;
      expect({ col, margin: px(own, "margin-top"), padding: px(own, "padding-top") }).toEqual({ col, margin: 0 - gap, padding: gap });
    }
    for (const target of [`${leave}[data-chosen]`, `${leave}[data-chosen] > .permission-card`]) {
      const held = bodiesFor(target).join(" ");
      expect(held).toContain("animation-delay: var(--dur-press)");
      expect(held).toContain("transition-delay: var(--dur-press)");
    }
    // The rows added under the folding card are hidden, and come in on the working line's fade.
    expect(bodiesFor('.transcript-col > [data-under-card="held"]').join(" ")).toContain("opacity: 0");
    expect(bodiesFor('.transcript-col > [data-under-card="shown"]').join(" ")).toContain("animation: rl-fade-in var(--dur-slow) var(--ease-fade)");
    expect(bodiesFor(".msg-working").join(" ")).toContain("animation: rl-fade-in var(--dur-slow) var(--ease-fade)");
    // The card pushed behind the prompter with them keeps its fade and its fold, cut at the prompter's top.
    const overflows = bodiesFor(".transcript-col[data-fold-overflows] > .pending-request[data-leaving]").join(" ");
    expect(overflows).toContain("clip-path: inset(0 0 var(--fold-past, 0px) 0)");
    expect(overflows).not.toMatch(/transition|animation|opacity/);
    // Under Reduce motion the app's `animation: none` takes the fold and the sink, and the card goes on
    // the press (leaving-requests.ts), so no leaving card is drawn there at all.
    const reduced = blockAfter("@media (prefers-reduced-motion: reduce)").replace(/\s+/g, " ");
    expect(reduced).toContain("*, *::before, *::after { animation: none !important; transition: none !important; }");
    expect(reduced).toContain(`${arrive} { animation: rl-fade-in var(--dur-enter) var(--ease-fade) !important; }`);
    expect(reduced).not.toMatch(/pending-request\[data-leaving\][^{]*\{/);
  });

  it("delays the Orbit reveal and holds the head and tail under Reduce Motion", () => {
    const reveal = "animation: rl-fade-in var(--dur-pop) var(--ease-fade) var(--wait-show) both";
    expect(bodiesFor(".spinner").join(" ")).toContain(reveal);
    expect(blockAfter("@keyframes rl-fade-in")).toMatch(/from \{ opacity: 0; \}/);
    expect(bodiesFor(".spinner-cell").join(" ")).toContain("animation: px-orbit var(--loop-work) linear infinite");
    const reduced = blockAfter("@media (prefers-reduced-motion: reduce)");
    expect(reduced).toContain(`.spinner { ${reveal} !important; }`);
    expect(reduced).toContain(".spinner-cell:nth-child(1) { opacity: 1; }");
    expect(reduced).toContain(".spinner-cell:nth-child(4) { opacity: .62; }");
    expect(reduced).toContain(".spinner-cell:nth-child(7) { opacity: .36; }");
  });

  it("a picture on its way fills its frame three times on the compositor, and never rests full", () => {
    const fill = bodiesFor(".gen-frame > i").join(" ");
    // Three fills and no fill-mode, so the last one ends on the empty frame: a full frame reads as done.
    expect(fill).toMatch(/animation: gen-fill 1\.4s var\(--ease-in-out-strong\) 3;/);
    expect(fill).toContain("transform: scaleY(0)");
    const frames = blockAfter("@keyframes gen-fill");
    expect(frames.match(/[a-z-]+(?=:)/g)!.every((p) => p === "transform" || p === "opacity")).toBe(true);
    expect(frames).toMatch(/100% \{ transform: scaleY\(1\); opacity: 0; \}/);
    // The shape of what is coming: a square for an image, 16 by 10 for a video.
    expect(bodiesFor(".gen-frame").join(" ")).toMatch(/width: 13px; height: 13px/);
    expect(bodiesFor('.gen-frame[data-kind="video"]').join(" ")).toMatch(/width: 16px; height: 10px/);
    // The ring it replaced is gone, not hidden.
    expect(css).not.toMatch(/\.gen-(spin|mark|canvas|wrap|glyph)\b|gen-turn/);
    // A window nobody is looking at pauses it where it stands.
    expect(RULES.flatMap(partsOf)).toContain(":root[data-quiet] .gen-frame > i");
  });

});

/** The three layout regressions the space page and the icon picker shipped with. All of them are
 *  invisible to the rest of the suite for the same reason §6's motion table is — jsdom has no
 *  layout — so the guard has to be against the declarations themselves. */
describe("row and control layout", () => {
  it("uses the body tracking in the space sidebar", () => {
    expect(bodiesFor(".sb-list").join(" ")).toContain("letter-spacing: var(--t-tracking-body)");
  });

  it("a button lays its glyph and label out as a centered row that cannot wrap or shrink", () => {
    // `.btn` was `display: block`: an icon-plus-label button ("+ New session", "Generate") put its
    // glyph on the baseline with only a JSX whitespace node for spacing, and shrank under its own
    // label until the text wrapped out of the fixed 30px box.
    const btn = bodiesFor(".btn").join(" ");
    expect(btn).toContain("display: inline-flex");
    expect(btn).toContain("align-items: center");
    expect(btn).toContain("gap:");
    expect(btn).toContain("white-space: nowrap");
    expect(btn).toContain("flex-shrink: 0");
  });

  it("a space's folder path takes the room it is given and asks for none, so it cannot widen the page around it", () => {
    /* One unbroken line of unbounded length: measured into first run's `1fr` tracks, the default
       location's path widened the whole page past a 520px window and un-stacked the agent cards
       (onboarding-live.mjs). THE mutant drops the containment — `min-width: 0` alone only lets a flex
       item shrink; it still reports the whole path as its intrinsic width. */
    for (const sel of [".space-folder-path", ".space-folder-made"]) {
      const body = bodiesFor(sel).join(" ");
      expect(body, sel).toContain("contain: inline-size");
      expect(body, sel).toContain("text-overflow: ellipsis");
      expect(body, sel).toMatch(/flex: 1/);
    }
  });

  it("a page row has exactly one elastic column, so its trailing metadata forms a straight edge", () => {
    // The bug: `.page-row-dim` and `.item-status` both carried `margin-left: auto`, which splits the
    // leftover space between them — every row parked its timestamp at a different x. The title grows
    // instead, and nothing after it may claim free space.
    const title = bodiesFor(".page-row-title").join(" ");
    expect(title).toMatch(/flex: 1|flex-grow: 1/);
    expect(title).toContain("min-width: 0");
    for (const sel of [".page-row-dim", ".page-row-dim + .page-row-dim"]) {
      for (const body of bodiesFor(sel)) expect(body, `${sel} { ${body} }`).not.toContain("margin-left: auto");
    }
    // …and the leading glyph is not a shrinkable column either: it went sub-pixel on narrow panes.
    expect(bodiesFor(".page-row > svg").join(" ")).toContain("flex: none");
  });

  it("a sidebar row's state and its actions share one slot at the far end", () => {
    /* The actions sat after the row at opacity 0 — hidden, but still taking ~50px of every row's
       title and parking the state in the middle of the line. THE MUTANTS: put the actions back in the
       flow, leave the state on screen under the buttons, or reveal on `:focus-within`, which a click
       satisfies — the row just opened would show its buttons instead of its state. */
    const actions = bodiesFor(".item-actions").join(" ");
    expect(actions).toContain("position: absolute");
    expect(actions).toContain("opacity: 0");
    expect(actions).toContain("pointer-events: none");
    // 12-25: the state and the actions cross-fade in the one slot, and nothing moves: the title keeps
    // its width and a fade slides in over its end, under the actions, on the same timing.
    const shown = '.item:not([data-actions="0"]):hover';
    expect(bodiesFor(`${shown} .item-actions`).join(" ")).toContain("opacity: 1");
    expect(bodiesFor(`${shown} .item-trail`).join(" ")).toContain("opacity: 0");
    expect(bodiesFor(`${shown} > .item-row :is(.item-title, .item-where)`).join(" ")).toContain("mask-position: 100% 0");
    expect(bodiesFor('.item:not([data-actions="0"]) > .item-row :is(.item-title, .item-where)').join(" ")).toContain("transition: mask-position var(--dur-hover) var(--ease-out)");
    // A custom property eased here is matched against every rule on each frame, for the whole row.
    expect(bodiesFor('.item:not([data-actions="0"]) > .item-row').join(" ").match(/--[\w-]+(?= var\(--dur-hover\))/g)).toEqual(["--sq-fill"]);
    expect(actions).toContain("transition: opacity var(--dur-hover) var(--ease-out)");
    expect(bodiesFor(".item-trail").join(" ")).toContain("transition: opacity var(--dur-hover) var(--ease-out)");
    expect(RULES.filter((r) => r.selectors.some((sel) => /\.item\b[^,]*:hover/.test(sel)) && /padding-right|display:/.test(r.body)).map((r) => r.selectors.join(", "))).toEqual([]);
    // Keyboard focus, an armed delete and an open menu are flagged on the row, and its parts answer.
    expect(bodiesFor(".item:has(:focus-visible)").join(" ")).toContain("--item-focus: 1");
    expect(bodiesFor(".item:has([data-confirming])").join(" ")).toContain("--item-confirm: 1");
    expect(bodiesFor('.item:has(.item-act[aria-expanded="true"])').join(" ")).toContain("--item-menu: 1");
    expect(bodiesFor(".item").join(" ")).toContain("--item-focus: 0; --item-confirm: 0; --item-menu: 0; --item-waiting: 0");
    const held = blockAfter("@container style(--item-focus: 1) or style(--item-confirm: 1) or style(--item-menu: 1)");
    expect(held).toMatch(/\.item:not\(\[data-actions="0"\]\) \.item-actions \{[^}]*opacity: 1/);
    expect(held).toMatch(/\.item:not\(\[data-actions="0"\]\) \.item-trail \{[^}]*opacity: 0/);
    expect(css).not.toMatch(/\.item:focus-within \.item-actions/);
    // The title's clearing is as wide as the actions, so a row with two clears more than a row with one.
    expect(bodiesFor(".item").join(" ")).toContain("--acts-w: 26px");
    expect(bodiesFor('.item[data-actions="2"]').join(" ")).toContain("--acts-w: 50px");
    // No button reserves its own width any more: the slot is the overlay's.
    expect(bodiesFor(".item-close, .item-shelf, .item-delete".split(", ")[0]!).join(" ")).not.toContain("opacity: 0");
  });

  it("never styles a sidebar row's parts through a `:has()` that is not its selector's subject", () => {
    /* `.item:has(:focus-visible) .item-row` cannot be traced back from what changed, so Blink restyled
       every row's parts in the sidebar on ANY insertion or removal anywhere in the window — each key
       typed in the prompter, each word an agent streamed: 700 elements, about 4 ms a time on a
       175-row sidebar (the 2026-10-12 power audit). The states are flagged on the row by a `:has()`
       that IS the subject, and its parts answer through style queries. THE mutants: any of the old
       descendant forms back, bare or under a list (`:is(.sb-sessions, …) .item:has(…) > .item-actions`). */
    const beforeSubject = (sel: string): string => {
      let depth = 0, cut = 0;
      for (let i = 0; i < sel.length; i++) {
        if (sel[i] === "(" || sel[i] === "[") depth++;
        else if (sel[i] === ")" || sel[i] === "]") depth--;
        else if (depth === 0 && /[\s>+~]/.test(sel[i]!)) cut = i + 1;
      }
      return sel.slice(0, cut);
    };
    const offenders = RULES.flatMap(partsOf).filter((sel) => /\.item\b[^\s>+~]*:has\(/.test(beforeSubject(sel)));
    expect(offenders).toEqual([]);
  });

  it("a row with no actions keeps its state under the pointer, and gives its title nothing", () => {
    /* The cross-room rows — a session drawn outside its room, a room with nothing to unfold — have no
       action to show, and W1's rule would still hide their state and pad their title for one. THE
       MUTANT is dropping this pair: the dot vanishes under the pointer for a slot with nothing in it. */
    // Every reveal on a row is scoped past `data-actions="0"`, so such a row's state never fades.
    for (const r of RULES.filter((r) => r.selectors.some((sel) => /^\.item\S*:hover \.item-(trail|actions)$/.test(sel))))
      for (const sel of r.selectors) expect(sel).toContain(':not([data-actions="0"])');
    // Keep the resting inset under the pointer and keyboard, including the space column’s wider inset.
    expect(bodiesFor(".item-row").join(" ")).toContain("padding: 5px var(--item-end-padding, 8px) 5px 8px");
    // The disclosure is one of the row's own controls: the same box, the same hit area, the same hover.
    expect(bodiesFor(".item-disclose").join(" ")).toContain("width: 22px");
    expect(bodiesFor(".item-disclose::after").join(" ")).toContain("inset: -6px");
    expect(bodiesFor('.item-disclose[aria-expanded="true"] svg').join(" ")).toContain("rotate(90deg)");
  });

  it("an Activity card is two compact lines, and keeps its state under the pointer while the time steps aside", () => {
    /* The owner, 10-12: cards with the space and how long ago over the title, and the state kept.
       THE MUTANTS: the row's own hover rule left to hide the card's state; the head's inset dropped,
       so Archive lands on the time; tabular figures off, so "11m" and "4m" wobble down the column. */
    const row = bodiesFor(".sb-card > .item-row").join(" ");
    expect(row).toContain("flex-direction: column");
    expect(row).toContain("padding-block: 7px; padding-left: 8px");
    // 7 + 16 + 2 + 20 + 7: two lines in 52px.
    expect(bodiesFor(".sb-card-head").join(" ")).toContain("line-height: var(--t-meta-line)");
    expect(bodiesFor(".sb-card .item-title").join(" ")).toContain("line-height: var(--t-body-line)");
    expect(row).toContain("gap: 2px");
    expect(bodiesFor(".sb-card-when").join(" ")).toContain("font-variant-numeric: tabular-nums");
    // The state on the second line stays; the time and the marks cross-fade with the action in place.
    expect(bodiesFor(".sb-card.item:hover .item-trail").join(" ")).toContain("opacity: 1");
    expect(bodiesFor('.sb-card.item:not([data-actions="0"]):hover .sb-card-marks').join(" ")).toContain("opacity: 0");
    expect(bodiesFor(".sb-card .sb-card-marks").join(" ")).toContain("transition: opacity var(--dur-hover) var(--ease-out)");
    // The action sits on the first line, not centred across both.
    expect(bodiesFor(".sb-card > .item-actions").join(" ")).toContain("translate: none");
  });

  it("a teammate that needs you keeps its amber dot under the pointer, while its ··· shows beside it", () => {
    /* The Team's rows have a ··· (data-actions="1"), so the row rule would fade the dot out under the
       pointer as it does a plain session's state; the Sessions and Needs you lists keep a waiting row's
       dot, and the Team is one of them, under the pointer and while the row's menu or confirm is up.
       The ··· stands just before the dot, anchored to the trail, so nothing moves. THE MUTANT is
       dropping `.sb-team` from either rule, or either rule: the dot fades out under the pointer. */
    const lists = ":is(.sb-sessions, .sb-needs, .sb-team)";
    const waiting = '.item-trail:has(.item-status[data-status="waiting_permission"])';
    expect(bodiesFor(`${lists} .item:hover ${waiting}`).join(" ")).toContain("opacity: 1");
    const held = blockAfter("@container style(--item-focus: 1) or style(--item-confirm: 1) or style(--item-menu: 1)");
    expect(held.replace(/\s+/g, " ")).toContain(`${lists} .item ${waiting} { opacity: 1; }`);
    // The actions stand before the dot, off the trail's own edge, in place of over it.
    expect(bodiesFor(`${lists} .item:not(.sb-card) ${waiting}`).join(" ")).toContain("anchor-name: --item-trail");
    expect(bodiesFor(`${lists} .item:not(.sb-card):has(.item-trail .item-status[data-status="waiting_permission"])`).join(" ")).toContain("--item-waiting: 1");
    expect(blockAfter("@container style(--item-waiting: 1)")).toContain(".item > .item-actions { right: calc(anchor(--item-trail left) + 4px); }");
  });

  it("rules a Team group off with a hairline from the line ramp, a heavier step in light, never under the pointer", () => {
    /* Show dividers: one line above each group, drawn from the theme's line tokens so every look keeps
       its own weight. THE MUTANTS: a hand-picked grey; light on the dark step, too faint on near-white;
       the line drawn as a hover edge or always on. */
    const line = bodiesFor(".sb-team[data-dividers] > .sb-team-group::after").join(" ");
    expect(line).toContain("background: var(--line)");
    expect(line).toContain("height: 1px");
    expect(line).toContain("pointer-events: none");
    expect(line).not.toMatch(/#[0-9a-f]{3,8}\b|rgba?\(|oklch\(/i);
    expect(bodiesFor(':root[data-mode="light"] .sb-team[data-dividers] > .sb-team-group::after').join(" ")).toContain("background: var(--line-strong)");
    expect(RULES.flatMap((r) => r.selectors).filter((sel) => sel.includes("sb-team-group::after") && (sel.includes(":hover") || !sel.includes("[data-dividers]")))).toEqual([]);
  });

  it("heads a section of sessions as Sessions is headed, not as a group of the team above it", () => {
    // THE MUTANT: the section's caption left at a team group's rung, under the last group of the team.
    const section = bodiesFor(".sb-session-section > .sb-team-group > .sb-caption").join(" ");
    const sessions = bodiesFor(".sb-section-head > .group-label").join(" ");
    const said = (body: string, name: string) => new RegExp(`(?:^|[;\\s])${name}: ([^;]+);`).exec(body)?.[1];
    expect(said(section, "font")).toBe(said(sessions, "font"));
    expect(said(section, "color")).toBe(said(sessions, "color"));
    expect(said(section, "font")).toBeTruthy();
  });

  it("the sidebar's list is headed by a caption and a switch, not a segmented control across the column", () => {
    /* The owner, 10-04: "The tabs between spaces and recent should be removed. It should just have a
       smaller subsection title that says spaces, then all the way to the right a button with an
       activity icon". The caption is in the column's section-label voice — the size, weight and ink
       "Pinned" wears. THE mutants: the old `.seg` track back, or a caption louder than the labels
       around it. */
    expect(RULES.filter((r) => r.selectors.some((sel) => sel.startsWith(".sb-lens") && /seg/.test(sel)))).toEqual([]);
    const title = bodiesFor(".sb-lens-title").join(" ");
    const label = bodiesFor(".group-label").join(" ");
    for (const part of ["font-size: var(--t-small)", "font-weight: var(--t-weight-medium)", "color: var(--ink-2)"]) {
      expect(label, part).toContain(part);
      expect(title, part).toContain(part);
    }
  });

  it("a cross-space row's space name keeps its width, and the title is what gives way", () => {
    /* design.md's yielding order: the title is unbounded and takes the slack; the space's name is
       reserved up to a cap. THE MUTANT is letting the name shrink as well — two shrinking items share
       the shortfall, and a four-letter space comes out as "L." beside a title with room to spare. */
    const where = bodiesFor(".item-where").join(" ");
    expect(where).toContain("flex: none");
    expect(where).toMatch(/max-width: \d+px/);
    expect(where).toContain("text-overflow: ellipsis");
    expect(bodiesFor(".item-title").join(" ")).toContain("flex: 1");
  });

  it("the Tasks lens wraps rather than clipping: both columns shrink, neither is fixed-width", () => {
    // The same failure one level down. A fixed-width detail panel beside a flexing list overflowed
    // `.page-content` in any split layout; `flex: 1 1 <basis>` on both lets the panel drop under the
    // list instead. A `flex: none` or bare `width` on the panel is the regression.
    const detail = bodiesFor(".task-detail").join(" ");
    expect(detail).toContain("flex: 1 1");
    expect(detail).toContain("min-width: 0");
    expect(detail).not.toContain("flex: none");
    expect(bodiesFor(".task-lens").join(" ")).toContain("flex-wrap: wrap");
    expect(bodiesFor(".task-lens-list").join(" ")).toContain("flex: 1 1");
  });

  it("a busy control keeps its fill — only a nothing-to-do control is greyed out", () => {
    // `.btn.primary:disabled` is written for "there is nothing to commit"; applied to "Generating…"
    // it erased the button under the press that started the work.
    const busy = bodiesFor('.btn.primary:disabled[aria-busy="true"]').join(" ");
    expect(busy).toContain("--fill: var(--accent-fill)");
    expect(bodiesFor('.btn:disabled[aria-busy="true"]').join(" ")).toContain("--fill: var(--fill-2)");
    // The distinction only exists if the plain disabled treatment is still the dimmer one.
    expect(bodiesFor(".btn:not(.ghost, .icon):disabled").join(" ")).toContain("--fill: var(--fill-1)");
    // …and neither is see-through: at 45% the wall's dither came through "Scanning…" (12-04).
    expect(bodiesFor(".btn:disabled").join(" ")).toContain("opacity: 1");
    expect(RULES.filter((r) => r.selectors.some((s) => /^\.(?:sp-)?btn\b[^ ]*:disabled/.test(s)) && /opacity: (?!1;|1$)/.test(r.body))
      .flatMap((r) => r.selectors)).toEqual([]);
  });
});

/** The page measure. Where a column actually LANDS is settled by scripts/page-measure-live.mjs, which
 *  measures the real rects at seven pane widths — jsdom has no layout, so to it `margin-inline: auto`
 *  is a declaration that parses and nothing more. What is checkable here is the arithmetic: that each
 *  page shape is capped at what that shape's own parts add up to, read from the rules that state
 *  those parts, so a drift in either place fails. */
describe("no header is pinned", () => {
  it("nothing is sticky but a long table's column heads, a code block's line numbers and a fenced block's head", () => {
    /* The owner, 10-05: "the header shouldn't be sticky at all". A page's head is in its column and
       scrolls with it (page-heads.test.tsx mounts every page to hold that). Two pins stay, each a
       thing read ACROSS while it scrolls rather than a header over a page: a markdown table's heads,
       which name the columns of the rows passing under them, and a code block's numbers, which stay
       beside the lines they count while the code scrolls sideways. A fenced block's head joined them
       (12-29): its Copy is used on the block the reader is in, however far down it they are. THE
       mutant: `position: sticky` on anything else. */
    const pinned = RULES.filter((r) => /position:\s*sticky/.test(r.body)).flatMap(partsOf).sort();
    expect(pinned).toEqual([".code-gutter", ".md-code-head", ".md-table th"]);
  });
});

describe("the page measure", () => {
  /** A declaration from the first rule that states it for `sel` — the base rule, which the narrow
   *  container block further down the file overrides rather than replaces. */
  function decl(sel: string, prop: string): string {
    for (const body of bodiesFor(sel)) {
      const m = body.match(new RegExp(`(?:^|;\\s*)${prop}:\\s*([^;]+)`));
      if (m) return m[1]!.trim();
    }
    throw new Error(`no ${prop} on ${sel}`);
  }
  const px = (v: string): number => Number(v.match(/(\d+(?:\.\d+)?)px/)?.[1] ?? NaN);

  const GUTTER = px(decl(".page-body", "padding").split(" ")[1]!);
  /* The rail's width and the gap beside it are variables now, because the header's indent is
     computed from both and a literal in either place would let the two drift. Read from the
     declaration rather than the use, so this still measures what the layout actually uses. */
  const pageVar = (name: string): number => px(decl(".page", name));
  const GAP = pageVar("--page-rail-gap");
  const RAIL = pageVar("--page-rail-w");
  const COLUMN = px(decl(".page-content", "max-width"));
  const LENS = px(decl(".task-lens", "max-width"));

  /** Every `--page-measure` in the stylesheet, by the selector that sets it. */
  const MEASURES = new Map(RULES
    .filter((r) => /--page-measure:/.test(r.body))
    .map((r) => [r.selectors.join(", "), px(r.body.match(/--page-measure:\s*([^;]+)/)![1]!)]));
  const measure = (sel: string): number => {
    expect(MEASURES.get(sel), `no --page-measure on \`${sel}\``).toBeGreaterThan(0);
    return MEASURES.get(sel)!;
  };

  it("the head stands in the column it names, so it takes no indent — and the rail starts level with its band", () => {
    /* The head is the column's first child now (PageScroll), so it starts where the content does by
       construction, and an indent written for the head ABOVE the column would push it past the
       content it names. THE mutants: an indent back on the head, or the rail left at the body's top
       edge, a whole title band above the head beside it. The band is one variable, so the two cannot
       drift. */
    expect(decl(".page-head", "padding")).toBe("var(--page-head-top) 0 18px");
    const indented = RULES.filter((r) => r.selectors.some((s) => /\.page-head$/.test(s)) && /padding-(left|inline)/.test(r.body));
    expect(indented).toEqual([]);
    expect(decl(".page-body > .page-rail", "margin-top")).toBe("var(--page-head-top)");
    expect(decl(".page-rail", "width")).toBe("var(--page-rail-w)");
    expect(decl(".page-body", "gap")).toBe("var(--page-rail-gap)");
  });

  it("rail and column are ONE centred block, and the head rides in the column — the title stays over what it introduces", () => {
    // The mutant: centre the column alone. The rail would stand at the pane's left edge beside a
    // column in the middle of it, belonging to neither.
    const band = RULES.filter((r) => r.selectors.includes(".page-body") && r.body.includes("margin-inline: auto"));
    expect(band).toHaveLength(1);
    expect(band[0]!.selectors).not.toContain(".page-head");
    // The load-bearing one: an auto cross-axis margin switches a flex item's stretch OFF, so without
    // an explicit width each band shrinks to fit its own longest line instead of filling the cap.
    expect(band[0]!.body).toContain("width: 100%");
    expect(band[0]!.body).toContain("max-width: var(--page-measure)");
  });

  it("each shape is capped at what ITS parts add up to, never at a number typed in twice", () => {
    // Bare column, column beside the rail, and the Tasks lens beside the rail. Change `.page-rail`'s
    // width or `.page-content`'s measure and the cap that no longer matches fails here.
    expect(measure(".page")).toBe(GUTTER * 2 + COLUMN);
    expect(measure(".page:has(.page-rail)")).toBe(GUTTER * 2 + RAIL + GAP + COLUMN);
    expect(measure(".page:has(.page-content[data-wide])")).toBe(GUTTER * 2 + RAIL + GAP + LENS);
  });

  it("the Tasks tab, which matches two of them, takes the wider", () => {
    // The space page has a rail AND a wide content, so both selectors hit it; `[data-wide]` is what
    // makes the wider one win. Losing that is a lens squeezed into the reading measure.
    expect(measure(".page:has(.page-content[data-wide])"))
      .toBeGreaterThan(measure(".page:has(.page-rail)"));
  });

  it("no cap can bind inside the narrow pass, so the two never fight", () => {
    // Every measure is wider than the widest pane the responsive rules claim (the notifications
    // split's 760). Below them a page is full-bleed and the cap is inert; above them nothing
    // re-flows. A measure that fell between would centre a page that was busy standing itself up.
    expect(MEASURES.size, "no --page-measure rules found — the sweep below would pass vacuously")
      .toBeGreaterThanOrEqual(3);
    for (const [sel, value] of MEASURES) expect(value, sel).toBeGreaterThan(760);
  });

  it("the rail's two lists lie down with the rail, and the gap between them outranks the gap inside", () => {
    /* The rail turns into a horizontal strip under 640px. THE MUTANT: leave `.page-rail-list` a
       column there and the strip becomes two short stacks side by side, which reads as a layout
       accident rather than as one row of destinations. */
    const narrow = css.indexOf(".page-rail-list { flex-direction: row");
    const base = css.indexOf(".page-rail-list { display: flex; flex-direction: column");
    expect(base).toBeGreaterThan(-1);
    expect(narrow).toBeGreaterThan(base); // and inside the container query, which follows it
    // Rows inside a list sit on the rail's own 2px; the lists themselves are further apart, or the
    // two questions read as one list with a heading dropped into the middle of it.
    expect(decl(".page-rail-list", "gap")).toBe("2px");
    expect(decl(".page-rail:has(.page-rail-list)", "gap")).toBe("16px");
    // The old chip strip is gone from the page's band rule, and from the stylesheet entirely.
    expect(css).not.toContain(".profile-chip");
  });
});

/** A pane is not a window: `minSize={10}` in PaneHost means a leaf can be a tenth of the host, and a
 *  three-way split routinely leaves one under 300px. These assert the two halves of the fix — the
 *  flex minimums that stop a pane sizing itself to its WIDEST child (and being clipped by
 *  `.panel { overflow: hidden }` with nothing to scroll), and the container queries that re-flow the
 *  parts once the pane is genuinely too narrow for them. Measured against the real panes at
 *  240/340/480/560/620/640/700/900px: no element escapes its panel at any of them. */
describe("narrow panes", () => {
  it("a narrow question card wraps who is asking and the asker's word rather than ellipsizing both", () => {
    // The card measures itself, so a card in the Agents tab and one in a transcript break alike.
    expect(bodiesFor(".question-card").join(" ")).toContain("container: question-card / inline-size");
    const narrow = blockAfter("@container question-card (max-width: 440px)");
    // THE mutants: the name kept on one line with an ellipsis ("F…"), or the tag kept to its 40% cap
    // beside it ("D…"). Narrow, the tag takes a line of its own and both wrap whole.
    expect(narrow).toMatch(/\.question-from \{[^}]*flex-wrap: wrap/);
    expect(narrow).toMatch(/\.question-from-name \{[^}]*white-space: normal/);
    expect(narrow).toMatch(/\.question-tag \{[^}]*flex: 1 0 100%[^}]*max-width: none[^}]*white-space: normal/);
    // A line that starts with the separator reads as a stray dot.
    expect(narrow).toMatch(/\.question-tag::before \{[^}]*content: none/);
  });

  it("Terminal view's keys hint drops whole keys from its end in a narrow pane, never cutting one", () => {
    // Each key is its own item; one that does not fit wraps onto a second line the hint's one-line
    // height clips. THE MUTANTS: an ellipsis, which cuts a key mid-word ("⇧⇥ for m…"); no wrap, so the
    // last key is cut at the edge; no clip, so the dropped keys show on a second line.
    const hint = bodiesFor(".terminal-prompter .tp-hint").join(" ");
    expect(hint).toContain("flex-wrap: wrap");
    expect(hint).toContain("height: 1lh");
    expect(hint).toContain("overflow: hidden");
    expect(hint).not.toContain("text-overflow");
    // The empty first item, so even the first key wraps away rather than being cut in a pane too narrow
    // for it. A line tall, or its line has no height and the wrapped key shows at the top of the clip.
    const first = bodiesFor(".terminal-prompter .tp-hint::before").join(" ");
    expect(first).toContain('content: ""');
    expect(first).toContain("height: 1lh");
  });

  it("the question card's key hints flow whole onto a second line, never a column of keys over words", () => {
    expect(bodiesFor(".question-hints").join(" ")).toContain("flex-wrap: wrap");
    expect(bodiesFor(".question-hints > span").join(" ")).toContain("white-space: nowrap");
  });

  it("a queued message's Send now becomes the send arrow in a narrow pane, leaving the width to the message", () => {
    const narrow = blockAfter("@container (max-width: 420px)");
    expect(narrow).toMatch(/\.composer-queue-item \.queue-send-label \{[^}]*display: none/);
    expect(narrow).toMatch(/\.composer-queue-item \.queue-send-glyph \{[^}]*display: block/);
    expect(bodiesFor(".composer-queue-item .queue-send-glyph").join(" ")).toContain("display: none");
  });

  it("a queued message's Edit, Send now and Remove never wait for a hover, and only its reorder steps do", () => {
    // THE MUTANT: the row's actions faded until hover — on a touch screen, or for a reader who never
    // points at the row, the queue would have no way to send, change or drop a message.
    const actions = RULES.filter((r) => r.selectors.some((s) => /\.queue-(actions|send|drop|edit-btn)\b/.test(s) && !s.includes(":hover")));
    expect(actions.length).toBeGreaterThan(0);
    for (const r of actions) expect(r.body, r.selectors.join(", ")).not.toMatch(/opacity:\s*0\s*[;}]|opacity:\s*0$|visibility:\s*hidden/);
    expect(bodiesFor(".composer-queue-item .queue-steps").join(" ")).toContain("opacity: 0");
    // Where there is no hover to find them by, the steps are simply there, and the drag handle is not.
    const touch = blockAfter("@media (hover: none)");
    expect(touch).toMatch(/\.composer-queue-item \.queue-steps \{[^}]*opacity: 1/);
    expect(touch).toMatch(/\.composer-queue-item \.queue-grip \{[^}]*display: none/);
    // Narrow, they yield to the message only where a pointer can still drag. THE mutant is the one
    // that shipped first: `@container (…) and (hover: hover)`, which a container query cannot ask,
    // so the rule never applied and a narrow edit wore five controls beside a three-word field.
    expect(css).not.toMatch(/@container[^{]*\(hover:/);
    expect(blockAfter("@media (hover: hover)")).toMatch(/@container \(max-width: 420px\) \{\s*(\/\*[\s\S]*?\*\/\s*)?\.composer-queue-item \.queue-steps \{ display: none; \}/);
  });

  it("a queued message's text holds two lines at rest and all of them once opened", () => {
    expect(bodiesFor(".composer-queue-item .queue-text").join(" ")).toContain("-webkit-line-clamp: 2");
    expect(bodiesFor(".composer-queue-item .queue-text[data-long]").join(" ")).toContain("-webkit-line-clamp: none");
  });

  it("a queued message comes and goes on the list rungs, folding its height rather than popping", () => {
    expect(bodiesFor(".composer-queue-item").join(" ")).toMatch(/animation: rl-queue-in var\(--dur-enter\) var\(--ease-out-strong\)/);
    expect(bodiesFor(".composer-queue-item[data-leaving]").join(" ")).toMatch(/animation: rl-queue-out var\(--dur-swap\)[^;]*forwards/);
    for (const name of ["rl-queue-in", "rl-queue-out"]) expect(blockAfter(`@keyframes ${name}`)).toMatch(/grid-template-rows: 0fr;[^}]*opacity: 0/);
  });

  it("the pane roots refuse to be sized by their content", () => {
    // The named mutant: drop `min-width: 0` and `.page` grows to the width of the 180px rail plus a
    // full row of action buttons, taking its head, rail and actions outside the panel's clip.
    for (const sel of [".page", ".diff-pane", ".session-pane", ".browser-pane", ".panel"]) {
      expect(bodiesFor(sel).join(" "), sel).toContain("min-width: 0");
    }
  });

  it("panes measure THEMSELVES, not the window — every narrow rule is a container query", () => {
    // A media query here would answer to the window, and a 1400px window says nothing about a leaf
    // that is a tenth of it.
    for (const sel of [".page", ".diff-pane", ".panel"]) {
      expect(bodiesFor(sel).join(" "), sel).toContain("container-type: inline-size");
    }
    // Hoisting the container to `.page` is what lets every page share the breakpoints. A page that
    // re-declared its own would be a second, narrower container shadowing the shared one.
    expect(RULES.filter((r) => r.selectors.some((sel) => /^\.[\w-]+-page(?:-pane)?$/.test(sel)) && /container-type/.test(r.body))).toHaveLength(0);
  });

  it("the edge bands are positioned against the SCROLLER, never against the body the rail shares", () => {
    /* The dissolve used to be two bands hung off `.page-body`, which is the rail as well as the
       column — so the top one was drawn over the first rail tab wide, and over the whole tab strip
       narrow, where the body stands its parts up and the rail becomes a row above the content. A
       smeared navigation row reads as a rendering fault. Masking the scroller cannot reach the rail
       at all, which is the structural version of the same guarantee.
       THE mutant: a mask on `.page-body`, which would take the rail with it. */
    for (const body of bodiesFor(".page-body")) expect(body).not.toMatch(/mask-image/);
    expect(bodiesFor(".page-scroll").join(" ")).toContain("position: relative");
    for (const body of bodiesFor(".page-body")) expect(body).not.toMatch(/position:\s*(relative|absolute|sticky)/);
    // The depths live with the bands' own positioning context, because a custom property inherits
    // and the bands are the column's SIBLINGS: set on `.page-content` they reached neither.
    const scroll = bodiesFor(".page-scroll").join(" ");
    expect(scroll).toContain("--fade-h");
    expect(scroll).toContain("--fade-top-h");
  });

  it("nothing inside a dissolving scroller can be lifted out of it, so nothing claims to be", () => {
    /* The Library's search field and filter chips sit INSIDE the column, and they used to carry a
       z-index that lifted them out of the top band's backdrop — a band is painted, so being above it
       was enough to stay sharp. The dissolve is a mask on the scroller now, and a mask applies to
       everything the element paints regardless of stacking, so that rule could only have been a
       claim the browser ignores. It went with the band.

       What replaces it is a property rather than a rule: a mask takes ALPHA, not detail, so the bar
       scrolling into the dissolve keeps every edge it had and reads as a control leaving rather than
       as a broken render. `filter-bar-fade-live.mjs` measures exactly that on pixels, against a
       backdrop blur put back as the mutant.

       THE mutant here: a z-index creeping back onto a bar inside a scroller, which would look like
       protection in a diff and do nothing at all. */
    for (const sel of [".page-filters", ".skills-filter-row"]) {
      const body = bodiesFor(sel).join(" ");
      expect(body, `${sel} claims a stacking order it cannot escape the mask with`).not.toMatch(/z-index/);
    }
    // And the dissolve is on the scroller, not on the box beside the rail: a mask on `.page-scroll`
    // would take the tab strip with it, which is the navigation this page is read through.
    expect(bodiesFor(".page-scroll").join(" ")).not.toMatch(/mask-image/);
  });

  it("a stacked settings row opts out of the narrow pass's wrap, which means the opposite in a column", () => {
    /* The narrow block wraps every `.settings-row` and gives its label `flex-basis: 100%` — both of
       which mean "the label takes its own line" in a ROW and something else entirely in a column: a
       wrapping column flex container lays overflow out in new COLUMNS, and a 100% basis is a height.
       Measured live: the theme grid grew 432px of empty rows under its last card at every pane
       below 640. THE mutant: drop either declaration from the stacked-row rule. */
    const stacked = bodiesFor(".settings-row[data-stack]").join(" ");
    expect(stacked).toContain("flex-direction: column");
    expect(stacked).toContain("flex-wrap: nowrap");
    expect(bodiesFor(".settings-row[data-stack] > .settings-row-main").join(" ")).toContain("flex: none");
    // …and the narrow rules it is answering are still there to be answered.
    const narrow = blockAfter("@container (max-width: 640px)");
    expect(narrow).toMatch(/\.settings-row[^{]*\{[^}]*flex-wrap: wrap/);
    expect(narrow).toMatch(/\.settings-row > \.settings-row-main \{[^}]*flex-basis: 100%/);
  });

  it("under 640px of pane the rail stands up as a scrolling strip instead of halving the content", () => {
    const narrow = blockAfter("@container (max-width: 640px)");
    expect(narrow).toContain("flex-direction: row");
    // A fieldset's UA `min-inline-size: min-content` outranks `width: auto`: without this the rail
    // refuses to shrink under the width of all its tabs and scrolls nothing.
    expect(narrow).toContain("min-width: 0");
    expect(narrow).toContain("overflow-x: auto");
    expect(narrow).toMatch(/\.page-body \{[^}]*flex-direction: column/);
    // Only the head's trailing action is meant to wrap; an `auto` basis put the title on its own
    // line and stranded the 36px glyph above it.
    expect(narrow).toMatch(/\.page-title \{[^}]*flex: 1 1 140px/);
  });

  it("action clusters take their own line rather than pinching the text they act on", () => {
    const narrow = blockAfter("@container (max-width: 640px)");
    // `1fr auto` with an unshrinkable auto column crushed `.env-path` to 13px — one character per
    // line — at every pane width up to 640.
    expect(narrow).toMatch(/\.env-row \{[^}]*grid-template-columns: minmax\(0, 1fr\)/);
    expect(narrow).toMatch(/\.env-actions \{[^}]*grid-column: 1/);
    expect(narrow).toMatch(/\.settings-row > \.settings-row-main \{[^}]*flex-basis: 100%/);
  });

  it("the panel bar spends a narrow pane on identity: the meta goes, never the title", () => {
    expect(blockAfter("@container (max-width: 380px)")).toMatch(/\.panel-meta \{[^}]*display: none/);
    // The pane's own back and forward are gone from the bar (WindowNav has the window's one pair), and
    // with them the rung that hid them.
    expect(css).not.toMatch(/\.panel-nav/);
  });

  it("the diff head breaks onto its own row under 560px, and the commit bar holds out to 380", () => {
    const narrow = blockAfter("@container (max-width: 560px)");
    expect(narrow).toMatch(/\.diff-head \{[^}]*flex-wrap: wrap/);
    expect(narrow).toMatch(/\.diff-head-spacer \{[^}]*flex-basis: 100%/);
    expect(narrow).not.toMatch(/\.diff-commit-bar \{[^}]*flex-wrap: wrap/);
    const tight = blockAfter("@container (max-width: 380px)");
    expect(tight).toMatch(/\.diff-commit-bar \{[^}]*flex-wrap: wrap/);
    expect(tight).toMatch(/\.diff-staged-count \{[^}]*flex-basis: 100%/);
  });

  it("every override sits AFTER the shorthand it overrides — a container query adds no specificity", () => {
    // The mutant this catches is silent: move either block above its `flex: 1` and the query still
    // matches, the rule still parses, and nothing re-flows. Both were written wrong the first time.
    expect(css.indexOf("@container (max-width: 560px)"))
      .toBeGreaterThan(css.indexOf(".diff-staged-count { flex: 1;"));
    expect(css.lastIndexOf("@container (max-width: 640px)"))
      .toBeGreaterThan(css.indexOf(".engines-head .page-lede { flex: 1;"));
  });
});

/** Plan 24 W1 — the transcript's drawn payloads. These live here for the same reason the §6 motion
 *  table does: jsdom has no layout, so nothing else in the suite can notice that a diff's columns
 *  stopped lining up, that a code rail stopped being sticky, or that the one rule keeping the
 *  transcript's diff independent of the diff PANE's has quietly been merged into it. */
describe("Plan 24 W1: inline UI in the transcript", () => {
  it("the transcript's diff keeps its own selectors — a change to the diff pane cannot restyle it", () => {
    // The pane owns staging and history across a full-height list; this is a read-only card in a
    // 680px column. Sharing `.diff-line` would couple a message from three weeks ago to the pane.
    // The scrollbar list names every scroller in the app in one `:where(...)`; that is a roll call,
    // not a style the two diffs share.
    const shared = RULES.filter((r) => r.body !== "scrollbar-width: thin;"
      && r.selectors.some((s) => s.includes(".fd-") && s.includes(".diff-")));
    expect(shared).toEqual([]);
  });

  it("diff lines are a grid, so every hunk's code edge sits on one ruler", () => {
    // Flex would let each line size its own gutter and the code edge would wander hunk to hunk.
    expect(bodiesFor(".fd-line").join(" ")).toContain("display: grid");
    expect(bodiesFor(".fd-line").join(" ")).toContain("grid-template-columns: 0 0 14px 1fr");
    expect(bodiesFor(".fd-body[data-numbered] .fd-line").join(" ")).toContain("grid-template-columns: 38px 38px 14px 1fr");
  });

  it("intra-line emphasis is a wash of the ROW's own tint, never a third colour", () => {
    expect(bodiesFor(".fd-mark").join(" ")).toContain("var(--green)");
    expect(bodiesFor('.fd-line[data-kind="del"] .fd-mark').join(" ")).toContain("var(--red)");
  });

  it("the code preview's number rail stays put while the code scrolls under it", () => {
    const gutter = bodiesFor(".code-gutter").join(" ");
    expect(gutter).toContain("position: sticky");
    expect(gutter).toContain("left: 0");
    // Both columns must run the same mono SIZE and line-height or the numbers drift off their lines.
    // They did: the rail was 11.5px/1.65 beside a 12px/1.65 body, which lands 0.8px lower per line —
    // a number a full line off by the twenty-fourth. The same font string, not two that agree today.
    const font = (b: string) => b.match(/font: ([^;]+);/)?.[1];
    expect(font(gutter)).toBe("var(--t-weight-regular) var(--t-meta)/var(--t-meta-line) var(--font-mono)");
    expect(font(bodiesFor(".code-body").join(" "))).toBe(font(gutter));
    expect(bodiesFor(".code-body").join(" ")).toContain("white-space: pre");
  });

  it("every drawn surface bounds its own height, so one tool call cannot own the scroller", () => {
    for (const sel of [".code-block", ".term-out", ".md-scroll"])
      expect(bodiesFor(sel).join(" "), `${sel} must cap its height`).toMatch(/max-height: \d+px/);
  });

  it("syntax colour is ten named roles and nothing else — a code theme has to be repaintable", () => {
    // `color:` only. A .hljs rule may also reach for the weight ladder (a title is 560, strong is
    // 600) and those are not hues — folding them in would make this assert the ladder twice and
    // fail the moment a rung is used where a bare weight used to be.
    //
    // THE re-inlined mutant: put `var(--accent)` back on `.hljs-keyword`. Every default-theme
    // screenshot is identical, and Monokai's keywords come out Realm blue — because `--accent` is a
    // theme's chrome hue and a code palette's keyword colour is a different decision that only
    // happens to coincide in the palette this mapping was written for.
    const hues = new Set(RULES.filter((r) => r.selectors.some((s) => s.startsWith(".hljs")))
      .flatMap((r) => [...r.body.matchAll(/(?:^|[;{]|\s)color:\s*var\((--[a-z0-9-]+)\)/g)].map((m) => m[1]!)));
    expect([...hues].sort()).toEqual(SYNTAX_ROLES);
  });

  it("the todo bar is the one accent fill, and finished items are struck through rather than dropped", () => {
    expect(bodiesFor(".todo-fill").join(" ")).toContain("background: var(--accent)");
    expect(bodiesFor('.todo-list li[data-status="completed"] .todo-text').join(" ")).toContain("line-through");
  });

  it("places the status and target outside the raised message card", () => {
    const dock = bodiesFor('.composer-dock[data-layout="lifted"]').join(" ");
    const over = bodiesFor('.composer-dock[data-layout="lifted"] .composer-overstrip').join(" ");
    const foot = bodiesFor(".composer-understrip").join(" ");
    expect(dock).toContain("gap: var(--composer-gap)");
    expect(over).toContain("margin: 0");
    expect(over).toContain("background: none");
    expect(over).toContain("clip-path: none");
    const overPicture = '.session-pane:has(> .hero-backdrop) .composer-dock[data-layout="lifted"] > .composer-overstrip';
    for (const root of [":root", ":root[data-squircle]"]) {
      expect(bodiesFor(`${root} ${overPicture}`).join(" ")).toContain("clip-path: none");
    }
    expect(foot).not.toMatch(/margin\s*:\s*-/);
    expect(foot).not.toMatch(/background\s*:/);
    expect(bodiesFor(".composer-understrip .understrip-end:empty").join(" ")).toContain("display: none");
    expect(bodiesFor(".composer-status").join(" ")).toContain("border-radius: var(--r-pill)");
  });

  /* #1143 drew the Apple beside "This Mac" at 12, but a block svg in a 12px span is centred on the
     24px chip, so its foot hung 1.5px under the label's baseline (16.5 = 12 + (12 - 3) / 2). The
     mutants: the lift gone or resized, an offset in its place, the lift reaching past the under-strip's
     chip, or the chip's box changing under it. */
  it("lifts the Apple beside This Mac onto the label's baseline, and nothing else", () => {
    const apple = '.composer-understrip .strip-machine svg[data-brand="apple"]';
    expect(bodiesFor(apple).join(" ")).toContain("translate: 0 -1px");
    const moved = RULES.filter((r) => /(^|;)\s*(translate|transform):/.test(r.body))
      .flatMap((r) => r.selectors).filter((sel) => /data-brand|chip-brand|strip-machine|machine-menu|menu-icon/.test(sel));
    expect(moved).toEqual([apple]);
    const chip = bodiesFor(".composer-understrip .ghost-chip").join(" ");
    expect(chip).toContain("height: 24px");
    expect(chip).toContain("line-height: var(--t-meta-line)");
    expect(bodiesFor(".chip-base").join(" ")).toContain("align-items: center");
  });

  /* A narrow pane dropped the whole machine chip, which was fine while every session ran on this Mac.
     On a cloud session it was the only sign of where the session runs. THE MUTANTS: the 420px rule
     reaching a chip on another computer again, or another rule hiding that chip or its mark. */
  it("keeps the mark of a session on another computer at every width, and drops only this Mac's chip", () => {
    expect(blockAfter("@container (max-width: 520px)")).toContain(".composer-understrip .strip-machine .chip-label { display: none; }");
    expect(blockAfter("@container (max-width: 420px)")).toContain(".composer-understrip .strip-machine:not(.strip-elsewhere) { display: none; }");
    const hides = RULES.filter((r) => /display: none/.test(r.body))
      .flatMap((r) => r.selectors).filter((sel) => /\.strip-(machine|elsewhere)\b/.test(sel));
    expect(hides).toEqual([".composer-understrip .strip-machine .chip-label", ".composer-understrip .strip-machine:not(.strip-elsewhere)"]);
  });

  /* Add a computer cut every row's line to one line, so signed out of Google Cloud it read "Run gcloud
     auth logi…". THE MUTANTS: the wrap rule gone, or reaching every row's line. */
  it("lets only a row that cannot add wrap its line in Add a computer", () => {
    expect(bodiesFor(".cc-ln").join(" ")).toContain("white-space: nowrap");
    expect(bodiesFor(".cc-blocked .cc-ln").join(" ")).toContain("white-space: normal");
  });

  it("stacked above the plan, the over-strip gives up its top corners rather than reaching up for them", () => {
    // Two tabs on one fill read as one band, and the corners belong to whichever is on top. The join
    // is drawn from the strip that arrives underneath — a rule reaching back into `.composer-todos`
    // would be the newcomer redesigning the planner to fit itself, which is what the `.composer-todos
    // + .composer` check below forbids for the card.
    expect(bodiesFor(".composer-todos + .composer-overstrip").join(" ")).toContain("border-radius: 0");
    // Under the gate the corner is the painter's, so the squaring has to be too.
    expect(bodiesFor(":root[data-squircle] .composer-todos + .composer-overstrip").join(" ")).toContain("--sq-radius-top: 0px");
    const reaching = RULES.flatMap((r) => r.selectors).filter((sel) => /\.composer-overstrip\s*[+~]\s*\.composer-todos\b/.test(sel));
    expect(reaching).toEqual([]);
  });

  it("the prompter's own corners are untouched — the strip attaching above it changes nothing", () => {
    // The strip is the only thing that squares an edge here. A rule reaching for `.composer` to make
    // the join work would be the strip redesigning the card to fit itself.
    // `(?![-\w])` is the class name ENDING, not `\b`: a word boundary sits happily before the hyphen
    // in `.composer-overstrip`, which is a different element and a join this rule does not govern.
    const reaching = RULES.flatMap((r) => r.selectors).filter((sel) => /\.composer-todos\s*[+~]\s*\.composer(?![-\w])/.test(sel));
    expect(reaching).toEqual([]);
    expect(bodiesFor(".composer").join(" ")).toContain("border-radius: var(--r-squircle)");
  });

  it("the strip collapses on the house grid-row idiom, at the rung for a box changing size", () => {
    expect(bodiesFor(".composer-todos-wrap").join(" "))
      .toContain(`transition: grid-template-rows ${dur("--dur-base")} var(--ease-in-out-strong)`);
    expect(bodiesFor(".composer-todos[data-open] .composer-todos-wrap").join(" ")).toContain("grid-template-rows: 1fr");
    // Without the clip the collapsed rows still take their natural height and 0fr animates nothing.
    expect(bodiesFor(".composer-todos-clip").join(" ")).toContain("overflow: hidden");
  });

  it("the strip's list is bounded and does not hand its scroll to the transcript behind it", () => {
    const list = bodiesFor(".composer-todos .todo-list").join(" ");
    expect(list).toMatch(/max-height:\s*\d+px/);
    expect(list).toContain("overscroll-behavior: contain");
  });
});

/** Custom themes. The palette a theme writes is inline custom properties (packages/ui/src/themes.ts,
 *  pinned by its own suite there); what has to hold HERE is that the stylesheet reads those
 *  properties at all — a token nothing reaches for is a theme that repaints nothing. */
const SYNTAX_ROLES = [
  "--syn-attr", "--syn-comment", "--syn-deleted", "--syn-fg", "--syn-keyword",
  "--syn-meta", "--syn-number", "--syn-string", "--syn-title", "--syn-type",
];

describe("custom themes", () => {
  const tokens = readTokens();

  /** One mode's declaration block, so a token is read from the ramp that actually states it. */
  const modeBlock = (mode: "dark" | "light"): string => {
    const selector = mode === "dark" ? ":root {" : ':root[data-mode="light"] {';
    return tokens.split(selector).slice(1).map((block) => block.split("\n}")[0]).join("\n");
  };
  const valueIn = (name: string, mode: "dark" | "light"): string => {
    const pattern = new RegExp(`${name}: ([^;]+);`);
    const value = pattern.exec(modeBlock(mode))?.[1] ?? pattern.exec(modeBlock("dark"))?.[1];
    expect(value, `${mode} ${name}`).toBeDefined();
    return value!;
  };
  const colourIn = (name: string, mode: "dark" | "light") => hexToOklch(valueIn(name, mode));

  it("the default palette defines every syntax role in terms of the ramps the old block wrote inline", () => {
    // Byte-for-byte the mapping styles.css used to carry, so introducing the roles cannot have
    // changed how the shipped theme highlights code. A drift here is a silent restyle of every
    // transcript for every user who never chose a theme.
    for (const [role, source] of [
      ["--syn-fg", "var(--ink-2)"], ["--syn-comment", "var(--ink-3)"], ["--syn-keyword", "var(--accent)"],
      ["--syn-string", "var(--green)"], ["--syn-number", "var(--orange)"], ["--syn-title", "var(--ink)"],
      ["--syn-type", "var(--ink)"], ["--syn-attr", "var(--ink-2)"], ["--syn-meta", "var(--ink-3)"],
      ["--syn-deleted", "var(--red)"],
    ] as const) {
      expect(tokens, role).toContain(`${role}: ${source};`);
    }
    // One block, not one per mode: every source above already flips on data-mode, so a second copy
    // under `[data-mode="light"]` would be a mapping that has to be kept in sync with itself.
    for (const role of SYNTAX_ROLES) {
      expect(tokens.split(`${role}:`).length - 1, `${role} is declared more than once in tokens.css`).toBe(1);
    }
  });

  it("the chart ground is its own token, and the Usage cards are what paints it", () => {
    // THE chart-drift mutant: point .usage-card back at --fill-1. The card follows the theme's
    // surface, which for every dark theme in the set is lighter than the one the eight series were
    // validated against, and slot 6 quietly stops being distinguishable from its neighbours.
    expect(tokens).toContain("--chart-surface: var(--prompter-ground);");
    for (const sel of [".usage-card", ".stat-tile"]) {
      expect(bodiesFor(sel).join(" "), sel).toContain("background: var(--chart-surface)");
    }
  });

  it("a word on Realm's accent fill is white in both modes, as the mockup's .btn.primary writes it", () => {
    for (const mode of ["dark", "light"] as const) {
      expect(valueIn("--on-accent", mode)).toBe("var(--on-media)");
      expect(colourIn("--on-media", mode)).toEqual(colourIn("--on-media", "dark"));
    }
    expect(valueIn("--on-media", "light")).toBe("#ffffff");
  });

  it("that white reads at AA on the accent fill in both modes, at rest, hover and press", () => {
    // THE mockup-blue mutant: light's fill back to the bare #3a83f7, where white is 3.6 : 1.
    for (const mode of ["dark", "light"] as const) {
      const label = colourIn("--on-media", mode);
      const base = colourIn("--accent-fill", mode);
      for (const name of ["", "--accent-hover-delta", "--accent-press-delta"]) {
        const delta = name ? Number(valueIn(name, mode)) : 0;
        expect(contrast(label, { ...base, l: base.l + delta }), `${mode} ${name || "rest"}`).toBeGreaterThanOrEqual(4.5);
      }
    }
  });

  it("a word on Realm's destructive fill reads at AA in both modes, at rest, hover and press", () => {
    for (const mode of ["dark", "light"] as const) {
      expect(valueIn("--on-danger", mode)).toBe("var(--on-media)");
      const label = colourIn("--on-media", mode);
      const base = colourIn("--danger-fill", mode);
      expect(contrast(label, base), mode).toBeGreaterThanOrEqual(4.5);
      for (const name of ["--danger-fill-hover", "--danger-fill-press"]) {
        const step = /^oklch\(from var\(--danger-fill\) calc\(l - ([0-9.]+)\) c h\)$/.exec(valueIn(name, mode));
        expect(step, name).not.toBeNull();
        expect(contrast(label, { ...base, l: base.l - Number(step![1]) }), `${mode} ${name}`).toBeGreaterThanOrEqual(4.5);
      }
    }
    expect(bodiesFor(".btn.danger").join(" ")).toContain("--fill: var(--danger-fill)");
    expect(bodiesFor(".btn.danger").join(" ")).toContain("color: var(--on-danger)");
    expect(bodiesFor(".btn.danger:hover:not(:disabled)").join(" ")).toContain("--fill: var(--danger-fill-hover)");
    expect(bodiesFor(".btn.danger:is([data-pressed], :active:focus-visible):not(:disabled)").join(" ")).toContain("--fill: var(--danger-fill-press)");
    expect(bodiesFor(".item-delete[data-confirming]").join(" ")).toContain("background: var(--danger-fill)");
    // No rule writes a word on the bare red: a filled red with a label is the destructive fill.
    for (const [, selector, body] of css.matchAll(/([^{}]+)\{([^{}]*color: var\(--on-danger\)[^{}]*)\}/g)) {
      expect(body, selector!.trim()).not.toMatch(/(background|--fill):\s*var\(--(rl-danger|red)\)/);
    }
  });

  it("every control that writes a word or a mark on the accent fills with --accent-fill, never the bare accent", () => {
    // A rule that sets the on-accent label and paints its ground with the ACCENT is a 2.9 : 1 button.
    // THE mutant: put `.plan-approve` (or any of these) back on var(--accent).
    const labelled = [...css.matchAll(/([^{}]+)\{([^{}]*color: var\(--on-accent\)[^{}]*)\}/g)];
    expect(labelled.length).toBeGreaterThan(8);
    for (const [, selector, body] of labelled) {
      expect(body, selector!.trim()).not.toMatch(/(background|--fill|background-color):\s*var\(--(rl-)?accent\)/);
    }
    for (const sel of [".btn.primary", ".composer-send", ".plan-approve", ".machine-primary", ".sim-primary", ".new-msgs-pill",
      ".drive-frame-label", ".diff-line-comment", ".checkbox:checked", ".rail-update-disc"]) {
      expect(bodiesFor(sel).join(" "), sel).toMatch(/var\(--accent-fill\)/);
    }
    // Hover and press are the fill's own steps — not --accent-ink, which in dark is LIGHTER than the
    // accent and took a white label to 1.9 : 1 under the pointer.
    for (const sel of [".btn.primary:hover:not(:disabled)", ".composer-send:hover:not(:disabled)"]) {
      expect(bodiesFor(sel).join(" "), sel).toContain("var(--accent-fill-hover)");
    }
    expect(tokens).toContain("--accent-fill-press: oklch(from var(--accent-fill) calc(l + var(--accent-press-delta)) c h)");
    // Painted controls take their ground from --sq-fill, not background — the Connect button kept
    // the bare accent there and the live check read it at 2.89 : 1.
    expect(css).not.toMatch(/--sq-fill:\s*var\(--(rl-)?accent\)/);
    expect(bodiesFor(":root[data-squircle] .machine-primary").join(" ")).toContain("--sq-fill: var(--accent-fill)");
  });

  it("the picker's copy of Realm's own colours has not drifted from tokens.css", () => {
    // themeSwatches cannot read the live values — under any other theme they are that theme's — and
    // an override needs a seed to move, so REALM_SEED carries Realm's thirteen as hex. This is the pin
    // that keeps the copy honest. THE drifted-seed mutant: repaint --accent in tokens.css and leave REALM_SEED alone —
    // the picker's Realm card, and every override derived off Realm, keep the old blue.
    for (const mode of ["dark", "light"] as const) {
      const want = REALM_SEED[mode];
      for (const [role, token] of [["bg", mode === "dark" ? "--page" : "--canvas"], ["ink", "--ink"], ["accent", "--accent"],
        ["green", "--green"], ["orange", "--orange"], ["red", "--red"]] as const) {
        expect(want[role], `${mode} ${role}`).toBe(valueIn(token, mode));
      }
      // The syntax seeds are the role mapping the base --syn-* block states, resolved through it.
      for (const [role, token] of [["comment", "--ink-3"], ["keyword", "--accent"], ["string", "--green"],
        ["number", "--orange"], ["title", "--ink"], ["type", "--ink"], ["attr", "--ink-2"]] as const) {
        expect(want.syntax[role], `${mode} syntax.${role}`).toBe(valueIn(token, mode));
      }
    }
  });
});

describe("the decorative wash", () => {
  const tokensCss = readTokens();
  const wash = bodiesFor(".wash").join(" ");
  const grain = bodiesFor(".wash[data-grain]").join(" ");
  /* Every selector that paints any part of the decoration. If a rule is ever added that puts it on a
     pseudo-element or a child, these lists are what notice. */
  const painters = RULES.filter((r) => /--grain-tex|--grain-lift|--grain-wash-l/.test(r.body)).flatMap((r) => r.selectors);

  it("is painted as the surface's own background, never as a layer over it", () => {
    // state/no-overlay.ts exists because a WebContentsView composites ABOVE everything React draws,
    // so any floating surface has to be kept off its rect. A background cannot leave its own element
    // and so can never join that problem; an absolutely-positioned child could.
    expect(wash).toContain("background-image:");
    for (const body of [wash, grain]) {
      expect(body).not.toMatch(/position:\s*(absolute|fixed)/);
      expect(body).not.toContain("inset:");
      expect(body).not.toContain("z-index:");
    }
    expect(painters.filter((s) => /::(before|after)/.test(s))).toEqual([]);
  });

  it("keeps texture off a --canvas ground, where the contrast budget is zero", () => {
    // theme/grain-contrast.test.ts measures it: the derivation puts --ink-3 at exactly its 2.4 floor on
    // --canvas for six light faces, so a luminance excursion there has nothing to spend. `.page` is
    // --canvas, and takes the luminance-neutral colour field alone.
    const textured = RULES.filter((r) => r.body.includes("var(--grain-tex)")).flatMap((r) => r.selectors);
    expect(textured).toEqual([".wash[data-grain]"]);
    expect(wash).not.toContain("var(--grain-tex)");
    expect(wash).not.toContain("var(--grain-lift)");
  });

  it("drifts by exactly one tile, so the loop closes on a seam that is not there", () => {
    // feTurbulence stitchTiles makes the 160px tile repeat without a join; translating by any other
    // distance would park the texture mid-tile and show one.
    expect(grain).toContain("background-size: 160px 160px");
    expect(blockAfter("@keyframes rl-grain-drift")).toContain("background-position: 160px 160px");
  });

  it("is genuinely still under reduced motion, and gone under reduced transparency", () => {
    // The animation is on the ELEMENT, so the global `* { animation: none }` reaches it — which is
    // only true while nothing here moves to a pseudo-element, hence the check above.
    expect(grain).toContain("animation: rl-grain-drift");
    const transparency = blocksAfter("@media (prefers-reduced-transparency: reduce)").join("\n").replace(/\s+/g, " ");
    expect(transparency).toContain(".wash, .wash[data-grain] { background-image: none; }");
  });

  it("randomises hue and place, never the lightness the contrast proof rests on", () => {
    // --grain-wash-l/-c are pinned per mode in tokens.css because they are what keeps the field off
    // the luminance axis. If either became an inline value, grain-contrast.test.ts would still pass
    // and the guarantee would be gone.
    for (const name of ["--grain-wash-l", "--grain-wash-c", "--grain-wash-a", "--grain-lift", "--grain-tex"]) {
      expect(tokensCss, name).toContain(`${name}:`);
      expect(css, name).not.toMatch(new RegExp(`${name}\\s*:`));
    }
    // The light face flips the pin: .97 sits inside the light grounds' own band the way .10 sits
    // below every dark one.
    expect(tokensCss).toContain("--grain-wash-l: 0.17");
    expect(tokensCss).toContain("--grain-wash-l: 0.98");
    expect(wash).toContain("var(--grain-hue, 0)");
    expect(wash).toContain("var(--grain-x, 50%)");
  });
});

/**
 * A terminal sits on the pane's ground, as the transcript does. The pane area is ONE translucent sheet
 * (`.main`), and a terminal that filled itself with the same token painted that colour a second time
 * at full strength — the darker slab beside the chat it was meant to match.
 */
describe("a terminal's surface", () => {
  it("paints no ground of its own and keeps no colour scheme of its own", () => {
    // THE MUTANTS: any background on the pane, and the slab is back; `color-scheme: dark`, and on the
    // light face xterm's scrollbar stays a dark gutter on a light ground.
    const pane = bodiesFor(".terminal-pane").join(" ");
    expect(pane).not.toMatch(/background/);
    expect(pane).not.toMatch(/color-scheme/);
  });

  it("writes its hint in the pane's own inks, which are the ones that read on the pane's ground", () => {
    // THE MUTANT: the white-on-dark terminal inks it used to wear, invisible on the light face.
    expect(bodiesFor(".terminal-hint-path").join(" ")).toContain("color: var(--ink-2)");
    expect(bodiesFor(".terminal-hint-keys").join(" ")).toContain("color: var(--ink-3)");
  });
});

/**
 * The machine pane's surfaces (Plan 25 W3).
 *
 * Every rule here exists because the surface underneath is ARBITRARY — a stranger's desktop, which
 * may be any colour and is white far more often than not. That is a different problem from every
 * other pane in the app, and the answers are easy to undo by someone tidying up.
 */
describe("the machine pane's screen", () => {
  it("is the mockup's well on the session's ground: no fill, the raised lift, and its rim drawn over it", () => {
    // No fill (12-06: `--fill-1` read "a bit darker" than the session beside it); the rim and the
    // lift say where the well ends.
    const body = bodiesFor(".machine-screen").join(" ");
    expect(body).not.toMatch(/background/);
    expect(body).toContain("box-shadow: var(--shadow-raised)");
    expect(body).not.toContain("var(--canvas)");
    expect(bodiesFor(".machine-screen::after").join(" ")).toContain("border: 1px solid var(--line)");
  });

  it("gives the canvas the one-device-pixel outline every screenshot in the app wears", () => {
    // Without it a pale guest desktop bleeds into the letterbox with no edge at all, and the pane
    // reads as one washed-out surface rather than as a screen inside a frame.
    expect(bodiesFor(".machine-host canvas").join(" ")).toContain("box-shadow: var(--shadow-hairline)");
  });

  it("claims sharpness only where one framebuffer pixel really is one device pixel", () => {
    // `image-rendering: pixelated` over a resampled image is a statement about the picture that is
    // not true — and it looks WORSE than the resampling it is trying to disown.
    const pixelated = RULES.filter((r) => /image-rendering:\s*pixelated/.test(r.body)).flatMap(partsOf);
    expect(pixelated).toEqual(['.machine-screen[data-scale="actual"] .machine-host canvas']);
  });

  it("draws no seam between the pane bar and the screen", () => {
    // `.browser-chrome`'s argument, and the same one: below the bar sits an arbitrary desktop, and a
    // hairline along an edge that is already the strongest tonal step in the window is decoration.
    const body = bodiesFor(".machine-screen").join(" ");
    expect(body).not.toMatch(/border-top:(?!\s*none)/);
    expect(bodiesFor(".machine-pane").join(" ")).not.toMatch(/border|box-shadow/);
  });

  it("puts the frame's curve on all four corners of the well, never on the picture itself", () => {
    /* The curve is the well's, which is Realm's surface, and the canvas is still square: a remote
       desktop is content, and a rounded corner would eat pixels the guest drew. The well draws the
       curve itself (`corner-shape`) rather than under the paint worklet, as the sidebar's frame does,
       so its raised shadow follows the same silhouette. */
    const screen = bodiesFor(".machine-screen").join(" ");
    expect(screen).toContain("corner-shape: superellipse(var(--sq-k))");
    expect(screen).toContain("border-radius: var(--sq-screen);");
    expect(RULES.filter((r) => r.selectors.includes(":root[data-squircle] .machine-screen"))).toEqual([]);

    // The picture keeps its square edge, on both paths a frame can arrive by.
    for (const sel of [".machine-host canvas", ".machine-poll"]) {
      expect(bodiesFor(sel).join(" "), sel).not.toContain("corner-shape");
      expect(bodiesFor(sel).join(" "), sel).not.toMatch(/border-radius:(?!\s*0)/);
    }
  });

  it("states the screen's inset, padding and corner as the same numbers fit.ts computes the clip from", () => {
    /* The clip has to be built in JS — a canvas takes neither the painter nor `corner-shape` — so
       these four numbers exist in a stylesheet AND in a module, and nothing but this test stops them
       drifting. A drift is not a crash: it is a picture whose corner is a degree off the ground's,
       which nobody notices and everybody feels. */
    expect(tokensCss).toContain("--r-frame: 16px;");
    expect(tokensCss).toContain("--sq-screen: calc(var(--r-frame) * 1.6);");
    expect(SCREEN_RADIUS).toBe(16 * 1.6);
    const screen = bodiesFor(".machine-screen").join(" ");
    expect(screen).toContain(`padding: ${SCREEN_PAD}px`);
    expect(tokensCss).toContain(`--sidebar-inset: ${SCREEN_INSET}px;`);
    expect(screen).toContain("margin: var(--sidebar-inset)");
    // Concentric, which is design.md's rule for a radius inside a radius and not a preference. The
    // screen declares the squircle's radius (1.6 times its rung) and the picture's path takes a rung,
    // so on the rungs: the frame's 16 less the padding.
    expect(PICTURE_RADIUS).toBe(16 - SCREEN_PAD);
  });

  it("clips the picture with a path, never a border-radius", () => {
    // `border-radius` here would be the circular arc — the exact form design.md rules out, a few
    // inches from a prompter wearing the real superellipse.
    const host = bodiesFor(".machine-host").join(" ");
    expect(host).toContain("clip-path: var(--machine-clip, none)");
    expect(host).not.toMatch(/border-radius/);
  });

  it("insets the screen and keeps the canvas clear of the corner it just gained", () => {
    /* The padding is not spacing — it is what makes the radius legible. The canvas is centred in the
       CONTENT box, so without it a guest whose aspect ratio matched the pane's would push square
       corners into round ones. A 28px superellipse reaches ~8px in from the corner; the mutant is
       dropping this below that, which no other test would notice.

       `fit.ts` needs to know nothing about either: `ResizeObserver` reports `contentRect`, which
       excludes padding, so the letterbox is computed against the padded box already. */
    const screen = bodiesFor(".machine-screen").join(" ");
    expect(screen).toContain("margin: var(--sidebar-inset)");
    const pad = /padding:\s*(\d+)px/.exec(screen);
    expect(pad, "the screen must be padded, or its corner cuts the picture").not.toBe(null);
    expect(Number(pad![1])).toBeGreaterThanOrEqual(12);
  });

  it("lets a side panel bar's meta give way before its tabs do", () => {
    // Four tabs sat at their floor, titled "Do…" and "Ag…", while "● not connected" kept 93px.
    const meta = bodiesFor(".pane-strip ~ .panel-meta").join(" ");
    expect(meta).toContain("flex: 0 1000 auto");
    expect(meta).toContain("min-width: 0");
  });

  it("gives the route cards and Connect the curve too, both painted", () => {
    // The user-facing ask these serve: a picker of cards and the button under it, on the same corner
    // family as the screen above them rather than three different roundings on one form.
    const card = bodiesFor(".machine-route").join(" ");
    expect(card).toContain("border-radius: var(--r-squircle-card)");
    expect(card).toContain("corner-shape: var(--corner-lg)");
    // A card: its fill and lift, no ring at rest. A chosen card's edge is the painter's ring, on the
    // curve, and the fill stays the card's rather than becoming an accent wash.
    // (They are in the "one card" family below, which holds the resting card to fill, lift and no edge.)
    const painted = ":root[data-squircle] :is(.machine-route, .sim-device)";
    expect(bodiesFor(`${painted}:hover`).join(" ")).toContain("--sq-fill: var(--fill-2)");
    expect(bodiesFor(`${painted}[data-on]`).join(" ")).toContain("--sq-ring: var(--accent)");
    expect(bodiesFor(".machine-route[data-on]").join(" ")).not.toMatch(/background/);

    // The button takes its corner as a proportion of its own height, which is the house formula for
    // a control — a fixed radius copied down from a surface reads as square at this size.
    const btn = bodiesFor(".machine-primary").join(" ");
    expect(btn).toContain("border-radius: var(--r-sm)");
    expect(btn).toContain("corner-shape: var(--corner-sm)");
  });

  it("gives `suspended` a shape rather than a fifth hue", () => {
    // off and suspended are the only pair in the whole dot vocabulary with no hue available to
    // separate them, so the difference has to be a form. design.md: readable without colour alone.
    const suspended = bodiesFor('.status-dot[data-status="machine-suspended"]').join(" ");
    expect(suspended).toContain("background: transparent");
    expect(suspended).toContain("box-shadow: var(--shadow-suspended-edge)");
    expect(tokensCss).toMatch(/--shadow-suspended-edge:\s*inset/);
    expect(bodiesFor('.status-dot[data-status="machine-off"]').join(" ")).toContain("background: var(--ink-3)");
  });

  it("puts a recording for Laya in the in-flight ping family, in red, and in both lists", () => {
    // Red is what a recording light is everywhere; the ring has to survive reduced motion and leave
    // when the window goes quiet, which only a name in every list gets it.
    expect(bodiesFor('.status-dot[data-status="recording"]').join(" ")).toContain("background: var(--red)");
    expect(bodiesFor('.status-dot[data-status="recording"]::after').join(" ")).toContain("--ring: var(--red)");
    const ping = RULES.filter((r) => /animation:\s*rl-ping/.test(r.body)).flatMap(partsOf);
    expect(ping).toContain('.status-dot[data-status="recording"]::after');
    const reduced = RULES.filter((r) => /animation:\s*none/.test(r.body)).flatMap(partsOf);
    expect(reduced).toContain('.status-dot[data-status="recording"]::after');
    const quiet = RULES.filter((r) => /display:\s*none/.test(r.body)).flatMap(partsOf);
    expect(quiet).toContain(':root[data-quiet]:not([data-quiet="idle"]) .status-dot[data-status="recording"]::after');
  });

  it("puts `booting` in the in-flight ping family rather than giving it a second animation", () => {
    // The halo has to survive reduced motion, which the global `*` rule cannot reach on a
    // pseudo-element — so a value added to the family without being added to BOTH lists is the one
    // animation on the page that ignores the preference.
    const ping = RULES.filter((r) => /animation:\s*rl-ping/.test(r.body)).flatMap(partsOf);
    expect(ping).toContain('.status-dot[data-status="machine-booting"]::after');
    const reduced = RULES.filter((r) => /animation:\s*none/.test(r.body)).flatMap(partsOf);
    expect(reduced).toContain('.status-dot[data-status="machine-booting"]::after');
  });
});

/* The prompter's mode is a word on its row and a wash on its card, and nothing round it. THE MUTANTS:
   a ring in the mode's colour back on the card, its focus, or the strips stacked on it. */
describe("what stacks over the prompter, and its drop state", () => {
  it("lays what stacks over the card on the card's own ground, blur and lift", () => {
    // The owner, 12-21: the prompter's exact colour, replacing 12-04's fill a step apart.
    const stack = bodiesFor('.composer-dock[data-layout="lifted"] .prompter-stack').join(" ");
    expect(stack).toContain("background: var(--composer-surface)");
    expect(stack).toContain("backdrop-filter: var(--composer-picture-blur, var(--composer-blur))");
    expect(stack).toContain("box-shadow: var(--shadow-raised)");
  });

  it("gives the stack's rows no fill in any state, a hairline between them, and Needs you in yellow alone", () => {
    // The owner, 12-21: "use a line divider between each of these", no background on queued or sub-agent rows.
    // The rows themselves: a selector whose last part is the row or its body, in any state.
    const rows = RULES.filter((r) => partsOf(r).some((sel) => /(^|\s)\.stack-agent(\[[^\]]*\]|:[\w-]+)*$|\.prompter-stack .*\.(composer-queue-item|queue-item-body)(\[[^\]]*\]|:[\w-]+)*$/.test(sel)));
    expect(rows.length).toBeGreaterThan(0);
    for (const r of rows) expect(r.body, partsOf(r).join(", ")).not.toMatch(/background(?:-color)?:(?!\s*none\b)/);
    expect(bodiesFor(".stack-agent + .stack-agent").join(" ")).toContain("border-top: var(--hairline-w) solid var(--line)");
    expect(bodiesFor(".prompter-stack .composer-queue-item + .composer-queue-item").join(" ")).toContain("border-top: var(--hairline-w) solid var(--line)");
    expect(bodiesFor('.stack-agent[data-state="waiting"] .stack-agent-step em').join(" ")).toContain("color: var(--yellow)");
    expect(bodiesFor(".prompter-stack-you").join(" ")).toContain("color: var(--yellow)");
    // A held message's well is filled everywhere else, so the stack has to take that fill back off.
    expect(bodiesFor(".prompter-stack .composer-queue-item[data-held] .queue-item-body").join(" ")).toContain("background: none");
  });

  it("keeps a wait's title on one line, giving up words on a narrow pane before the count is cut", () => {
    // 3.0.9 at a 340px pane: "Waiting on 1 sub-agent" broke onto four lines, over the weekly-limit line
    // above and the row below.
    const title = [...bodiesFor(".delegation-wait-head strong"), ...bodiesFor(".delegation-wait-name")].join(" ");
    for (const rule of ["white-space: nowrap", "overflow: hidden", "text-overflow: ellipsis", "min-width: 0"]) expect(title).toContain(rule);
    const narrow = blocksAfter("@container (max-width: 440px)").join("\n");
    expect(narrow).toMatch(/\.delegation-wait-lead\b[^{]*\{\s*display: none/);
    expect(narrow).toMatch(/\.delegation-wait-elapsed\b[^{]*\{\s*display: none/);
    expect(narrow).toMatch(/\.delegation-wait:not\(\[data-expanded\]\) \{\s*max-width: 100%/);
    // The stack's folded line and its open head are one line too. Narrow, the head's time leaves the
    // layout rather than going invisible in it, which kept its width and pushed Fold off the sheet with
    // both tabs up; and "needs you" stays whole while the count's words give way.
    expect(bodiesFor(".prompter-stack-line").join(" ")).toContain("white-space: nowrap");
    expect(bodiesFor(".prompter-stack-head").join(" ")).toContain("white-space: nowrap");
    expect(narrow).toMatch(/\.prompter-stack-head :is\(\.prompter-stack-meta, \.prompter-stack-time\) \{\s*display: none/);
    expect(narrow).toMatch(/\.prompter-stack-seg \.seg-opt \{[^}]*padding: 0 var\(--sp-1-5\)/);
    expect(narrow).toMatch(/\.prompter-stack-pill \.prompter-stack-roll \{\s*flex: none/);
    // The folded pill's count and its word are two items on a one-row line, so a word that does not fit
    // wraps out of sight whole instead of ending in "8…".
    expect(narrow).toMatch(/\.prompter-stack-pill \.prompter-stack-agents b \{[^}]*flex-wrap: wrap[^}]*height: var\(--t-small-line\)[^}]*overflow: hidden/);
    expect(narrow).not.toMatch(/\.prompter-stack-agents b \{[^}]*text-overflow/);
    // Wrapped out of sight, the word kept its width in the count's box: "8", a gap, then "· 1 needs you".
    // THE MUTANT: `visibility: hidden` for `display: none`, and the gap is back.
    expect(narrow).toMatch(/\.prompter-stack-pill \.prompter-stack-agents\[data-word-hidden\] \.prompter-stack-agent-word \{\s*display: none/);
  });

  it("seats the folded tray pill beside Review with flat hover and collapses the closed sheet out of layout", () => {
    const over = bodiesFor('.composer-dock[data-layout="lifted"] .composer-overstrip').join(" ");
    expect(over).toContain("gap: var(--sp-2)");
    expect(over).toContain("flex-wrap: wrap");
    expect(bodiesFor(".composer-status").join(" ")).toContain("min-width: 0");
    expect(bodiesFor(".composer-review").join(" ")).toContain("flex: none");
    const pill = bodiesFor(".prompter-stack-pill").join(" ");
    expect(pill).toContain("isolation: isolate");
    expect(pill).toContain("overflow: hidden");
    const pillHover = bodiesFor(".prompter-stack-pill::before").join(" ");
    expect(pillHover).toContain("z-index: var(--z-local-background)");
    expect(pillHover).toContain("background: var(--fill-2)");
    expect(pillHover).toContain("transition: opacity var(--dur-hover) var(--ease-out)");
    const collapsed = bodiesFor('.composer-dock[data-layout="lifted"] .prompter-stack:not([data-open], [data-leaving])').join(" ");
    expect(collapsed).toContain("height: 0");
    expect(collapsed).toContain("margin: 0 16px calc(-1 * var(--composer-gap))");
    expect(collapsed).toContain("box-shadow: none");
  });

  it("folds the open sheet from the whole head, the tabs apart, and leaves the line the same gap all round", () => {
    // The owner, 12-25: open, only the small chevron folded it, and the folded line's highlight sat 12px
    // over the card against 6px at its top and sides. THE MUTANTS: the head's words catching the pointer
    // (a press on them does nothing), the tabs not catching it (a tab press folds the sheet), and the
    // dock's gap left out of the tuck (12px under the line again).
    expect(bodiesFor(".prompter-stack-head").join(" ")).toMatch(/position: absolute;[^}]*inset: 0;[^}]*pointer-events: none/);
    expect(bodiesFor(".prompter-stack-head .seg-opt").join(" ")).toContain("pointer-events: auto");
    const stack = bodiesFor('.composer-dock[data-layout="lifted"] .prompter-stack').join(" ");
    const side = /padding: var\((--sp-[\d-]+)\) var\(\1\) (\d+)px/.exec(stack)!;
    const tuck = /margin: 0 16px calc\(-(\d+)px - var\(--composer-gap\)\)/.exec(stack)!;
    expect(side).not.toBeNull();
    expect(tuck).not.toBeNull();
    expect(bodiesFor('.composer-dock[data-layout="lifted"]').join(" ")).toContain("gap: var(--composer-gap)");
    const px = (token: string) => Number(new RegExp(`${token}:\\s*(\\d+)px;`).exec(tokensCss)?.[1]);
    expect(Number(side[2]) - Number(tuck[1])).toBe(px(side[1]!));
    expect(css).not.toContain("prompter-stack-fold");
  });

  it("nests the switch and the rows concentric in the sheet's corner", () => {
    const px = (token: string) => Number(new RegExp(`${token}:\\s*(\\d+)px;`).exec(tokensCss)?.[1]);
    const sheet = bodiesFor('.composer-dock[data-layout="lifted"] .prompter-stack').join(" ");
    expect(sheet).toContain("border-radius: var(--r-lg) var(--r-lg) 0 0");
    const inset = px(/padding: var\((--sp-[\d-]+)\)/.exec(sheet)![1]!);
    // The track on the menu-row rung, the sheet's corner less the sheet's padding.
    expect(bodiesFor(".seg").join(" ")).toContain("border-radius: var(--r-md)");
    expect(px("--r-lg") - inset).toBe(px("--r-md"));
    // The segment (the thumb) on the control rung, the track's corner less the track's padding.
    const seg = bodiesFor(".prompter-stack-seg.seg").join(" ");
    const pad = px(/--seg-pad: var\((--sp-[\d-]+)\)/.exec(seg)![1]!);
    expect(bodiesFor(".prompter-stack-thumb").join(" ")).toContain("border-radius: var(--r-sm)");
    expect(px("--r-md") - pad).toBe(px("--r-sm"));
    // The chosen tab's count stays readable on the thumb.
    expect(bodiesFor('.prompter-stack-seg .seg-opt[aria-selected="true"] .prompter-stack-n').join(" ")).toContain("color: var(--ink-2)");
    // A sub-agent row's open arrow sits its row's inset in, on the rung under the row's.
    const row = bodiesFor(".stack-agent").join(" ");
    const rowPad = px(/padding: 0 var\((--sp-[\d-]+)\)/.exec(row)![1]!);
    expect(bodiesFor(".stack-agent-open").join(" ")).toContain("border-radius: var(--r-sm)");
    expect(Number(/height: (\d+)px/.exec(row)![1]) - px("--h-md")).toBe(2 * rowPad);
  });

  it("caps the open sheet at the lesser of 40% of the pane and 300px, the list scrolling inside it", () => {
    // THE MUTANT: the cap on the list alone: the head scrolls away with it, or the sheet grows past the pane.
    // The head is the line, outside the list's box, so the list takes the line's height off the cap.
    expect(bodiesFor(".prompter-stack-sheet-in").join(" ")).toContain("max-height: calc(min(300px, 40cqh) - 36px)");
    expect(bodiesFor(".prompter-stack-line").join(" ")).toContain("height: 36px");
    expect(bodiesFor(".prompter-stack-panel").join(" ")).toMatch(/overflow(-y)?: auto/);
  });

  it("stands both of the sheet's lists in one cell and crosses them on one even fade", () => {
    // THE MUTANTS: the lists stacked (the sheet changes height on a switch), one fade quicker than the
    // other (the sheet dims between them), or keyframes again, which do not reverse on a quick click back.
    expect(bodiesFor(".prompter-stack-body").join(" ")).toContain("grid-template: minmax(0, 1fr) / minmax(0, 1fr)");
    const panel = bodiesFor(".prompter-stack-panel").join(" ");
    expect(panel).toContain("grid-area: 1 / 1");
    expect(panel).toContain("transition: opacity var(--dur-swap) var(--ease-fade)");
    expect(bodiesFor(".prompter-stack-panel[data-shown]").join(" ")).not.toContain("transition");
  });

  it("keeps \"needs you\" whole on a narrow folded pill by dropping the time and the marks first", () => {
    // THE MUTANTS: the time or the marks kept at 440px, and the yellow part squeezed to an ellipsis beside it.
    const narrow = css.slice(css.indexOf("@container (max-width: 440px)"));
    expect(narrow).toMatch(/\.prompter-stack-pill \.prompter-stack-time \{ display: none; \}/);
    expect(narrow).toMatch(/\.prompter-stack-pill:has\(\.prompter-stack-rule\) \.prompter-stack-part > :is\(svg, \.spinner\) \{ display: none; \}/);
  });

  it("only fades under Reduce motion: the pill, the stack, its sheet and a row's mark", () => {
    // THE MUTANT: the rise kept under Reduce motion — the stack still travels up from behind the card.
    const reduce = [...css.matchAll(/@media \(prefers-reduced-motion: reduce\) \{((?:[^{}]*\{[^{}]*\})*)\s*\}/g)]
      .map((m) => m[1]!).find((block) => block.includes(".prompter-stack"));
    expect(reduce).toBeDefined();
    const animations = [...reduce!.matchAll(/animation:\s*([\w-]+)/g)].map((m) => m[1]);
    expect(animations.length).toBeGreaterThanOrEqual(5);
    for (const name of animations) expect(name).toMatch(/^rl-fade-(in|out)$/);
    for (const sel of [".prompter-stack-pill", ".prompter-stack-pill[data-leaving]", ".prompter-stack[data-open]", ".prompter-stack[data-leaving]", ".prompter-stack-body", ".stack-agent-mark"]) expect(reduce).toContain(sel);
  });

  it("marks a drop with a hairline and no glow: no blurred or spread shadow, no thick ring", () => {
    const drop = RULES.filter((r) => partsOf(r).some((sel) => /\.composer\[data-dropping\]/.test(sel)));
    expect(drop.length).toBeGreaterThan(0);
    // Every shadow a drop rule draws, its tokens resolved (each face's definition) down to layers.
    const layersOf = (list: string): string[] => list.split(/,(?![^(]*\))/).flatMap((layer) => {
      const only = layer.trim().match(/^var\((--[\w-]+)\)$/);
      if (!only) return [layer.trim()];
      const defs = [...tokensCss.matchAll(new RegExp(`${only[1]}:\\s*([^;]+);`, "g"))].map((m) => m[1]!);
      expect(defs.length, only[1]).toBeGreaterThan(0);
      return defs.flatMap(layersOf);
    });
    for (const r of drop) {
      const where = partsOf(r).join(", ");
      for (const [, list] of r.body.matchAll(/(?:^|;)\s*box-shadow:\s*([^;]+)/g)) {
        for (const layer of layersOf(list!)) {
          if (layer === "none") continue;
          // A shadow's blur and spread are its third and fourth lengths; a drop state takes neither past a hairline.
          const lengths = layer.split(/\s+/).filter((w) => /^-?[\d.]+(px)?$/.test(w)).map((w) => Math.abs(parseFloat(w)));
          expect(lengths.slice(2).every((n) => n <= 1), `${where}: ${layer}`).toBe(true);
        }
      }
      expect(r.body, where).not.toMatch(/--sq-ring-w:(?!\s*var\(--hairline-w\))/);
      expect(r.body, where).not.toMatch(/filter:/);
    }
    expect(bodiesFor('.composer-dock[data-layout="lifted"] .composer[data-dropping]').join(" ")).toContain("outline: var(--hairline-w) solid var(--accent)");
  });

  it("keeps the card's own face while a file is over it", () => {
    expect(RULES.flatMap(partsOf).filter((sel) => sel.includes(".composer:not([data-dropping]") || sel.includes("[data-dropping], .session-pane"))).toEqual([]);
  });
});

describe("the prompter's mode state draws no ring", () => {
  /** Every rule on the prompter's band that is keyed on a mode: the card's `data-mode`, however it is
   *  spelled (`[data-mode=…]`, `:is([data-mode…])`, a strip's `:has(~ …)`), or the label's presence. */
  const modeRules = RULES.filter((r) => partsOf(r).some((sel) => /composer/.test(sel) && /\[data-mode|composer-mode-label/.test(sel)));

  it("no rule keyed on the card's mode draws an edge round the card or a strip of its band", () => {
    expect(modeRules.length).toBeGreaterThan(0);
    for (const r of modeRules) expect(r.body, partsOf(r).join(", ")).not.toMatch(/--sq-ring|box-shadow|outline|border/);
  });

  it("washes the card in the state's tone after its alpha, so the tone holds over a thinned pane and a picture", () => {
    for (const [mode, token] of [["ask", "--accent"], ["plan", "--orange"], ["goal", "--green"]] as const) {
      const wash = `color-mix(in srgb, color-mix(in srgb, var(--prompter-ground) var(--prompter-alpha), transparent), var(${token}) 6%)`;
      expect(bodiesFor(`.composer[data-mode="${mode}"]`).join(" "), `${mode} fallback`).toContain(`background: ${wash}`);
      expect(bodiesFor(`:root[data-squircle] .composer[data-mode="${mode}"]`).join(" "), `${mode} painted`).toContain(`--sq-fill: ${wash}`);
    }
  });
});

/**
 * The self-drive frame, held to the same numbers the injected one is drawn from.
 *
 * `main/agent-cursor.ts` says the arrangement out loud: the mark exists on two surfaces with two
 * transports and must have one appearance, "so the appearance is a number table both read, and
 * `styles.test.ts` asserts the parity". This is that assertion. Without it the two drift silently —
 * nothing in the app ever renders them side by side, so a 2px ring here against a 3px ring in a page
 * is a difference only a user switching panes would ever see, and could not name.
 *
 * Geometry is deliberately absent: see `AGENT_FRAME`'s own comment for why insetting a pane-scoped
 * frame is parity rather than a departure from it.
 */
describe("the model picker's light and its fast-mode moment", () => {
  const LOOPS = [".model-picker .track.lv-max .glow", ".model-picker .track .l-max i.sa", ".model-picker .track .l-max i.sb",
    ".model-picker .track .l-max i.sc", ".model-picker .track.lv-max .k-ring", ".model-picker .track .k-rim::before",
    ".model-picker .list-row.fastrow.on-fx::after",
    ".model-chip .shimmer", ".model-chip .rainbow-text", ".eff-head .shimmer", ".eff-head .rainbow-text"];

  it("pauses every looping layer with every other ambient loop", () => {
    // THE MUTANT: a layer of the effects left off the quiet list keeps a core busy in a window nobody
    // is looking at, and under Low power, which is supposed to still it.
    for (const sel of LOOPS) expect(bodiesFor(`:root[data-quiet] ${sel}`).join(" "), sel).toContain("animation-play-state: paused");
  });

  it("answers the level in force: still to Medium, a glow at High, stronger at Extra high, then Max and Ultra", () => {
    // One energy level (effort-charge.ts LEVEL_FX) names the class; the glow's strength is the level.
    expect(bodiesFor(".model-picker .track.lv-high .glow").join(" ")).toContain("opacity: .32");
    expect(bodiesFor(".model-picker .track.lv-xhigh .glow").join(" ")).toContain("opacity: .48");
    expect(bodiesFor(".model-picker .track.lv-max .glow").join(" ")).toContain("rl-fx-throb");
    expect(bodiesFor(".model-picker .track.lv-ultra .glow").join(" ")).toContain("linear-gradient(90deg, var(--rainbow))");
    expect(bodiesFor(".model-picker .track .glow").join(" ")).toContain("opacity: 0");
  });

  it("keeps Ultra at full brightness: nothing of it fades in and out on a loop", () => {
    /* The owner, 12-04: the Ultra rainbow blinked. THE MUTANT: any Ultra layer given back a loop that
       moves opacity (the throb, the bolt's flicker). Hue may cycle and things may turn; brightness holds. */
    const fades = new Set([...css.matchAll(/@keyframes ([\w-]+)\s*\{((?:[^{}]*\{[^{}]*\})*)[^{}]*\}/g)].filter((m) => /opacity/.test(m[2]!)).map((m) => m[1]!));
    expect(fades).toContain("rl-fx-throb");
    const ultra = RULES.filter((r) => r.selectors.some((s) => /lv-ultra|\.rainbow-text|\.bolt\.rb/.test(s) && !s.startsWith(":root[data-quiet]")));
    expect(ultra.length).toBeGreaterThan(5);
    for (const r of ultra) for (const name of r.body.match(/rl-[\w-]+/g) ?? []) expect(fades.has(name), `${r.selectors[0]}: ${name}`).toBe(false);
  });

  it("holds Ultra in the picker steady: no hue cycle, no beat", () => {
    /* The owner, 12-05: Ultra still flashed brighter and duller. A hue rotation over a spectrum moves
       each pixel's brightness, and the knob's beat pulsed it. THE MUTANTS: either loop put back on any
       Ultra layer, or the keyframes themselves restored. The rim may still turn and the word may slide. */
    const ultra = RULES.filter((r) => r.selectors.some((s) => /lv-ultra|\.k-halo|\.l-ultra|\.rainbow-text/.test(s)));
    expect(ultra.length).toBeGreaterThan(3);
    for (const r of ultra) expect(r.body, r.selectors[0]).not.toMatch(/rl-fx-(?:hue|beat|throb|breathe)\b/);
    expect(css).not.toMatch(/@keyframes rl-fx-(?:hue|beat)\b/);
  });

  it("lights Ultra's fill the way Max's is lit: a sheen along its top, over a glow at full strength", () => {
    /* The owner, 12-06: Max reads as 3D and Ultra as flat. Max's depth is the light on its edges, so
       Ultra wears the same sheen, in white over its spectrum. THE MUTANTS: Ultra's sheen taken off or
       drawn somewhere other than Max's, or its glow dimmed. */
    const sheen = (sel: string) => RULES.filter((r) => r.selectors.includes(sel)).map((r) => r.body).join(" ");
    for (const decl of ['content: ""', "position: absolute", "top: 2px", "height: 5px", "filter: blur(1px)"]) {
      expect(sheen(".model-picker .track .l-max::after"), decl).toContain(decl);
      expect(sheen(".model-picker .track .l-ultra::after"), decl).toContain(decl);
    }
    expect(sheen(".model-picker .track .l-ultra::after")).toContain("linear-gradient(90deg, transparent, rgb(255 255 255 / 0.45) 60%, rgb(255 255 255 / 0.7))");
    // Ultra's glow is the knob's halo and the blur under the fill, both at full strength.
    expect(bodiesFor(".model-picker .track.lv-ultra .k-halo").join(" ")).toContain("opacity: 1");
    expect(bodiesFor(".model-picker .track.lv-ultra .glow").join(" ")).toContain("opacity: 1");
  });

  it("keeps every spark and particle inside the card", () => {
    /* 3.0.2: at Ultra with the knob at the end, the particles flew about 50 px past the card's right
       edge. The energy canvas reaches 44 px past the track on purpose, so the effort section clips it,
       out to the card's edge and no further: its clip margin is the popover's padding and its radius
       grows by that margin to the card's. THE MUTANTS: the clip taken off, or a margin or radius that
       lets the clip pass the card's edge or corner. */
    const eff = bodiesFor(".eff").join(" ");
    const popover = bodiesFor(".popover").join(" ");
    const pad = popover.match(/(?:^|;)\s*padding:\s*([^;]+)/)![1]!.trim();
    const radius = popover.match(/(?:^|;)\s*border-radius:\s*([^;]+)/)![1]!.trim();
    expect(eff).toMatch(/(?:^|;)\s*overflow: clip(?:;|$)/);
    expect(eff).toContain(`overflow-clip-margin: ${pad}`);
    expect(eff).toContain(`border-radius: calc(${radius} - ${pad})`);
  });

  it("stops a level's own loops when the knob leaves it", () => {
    // THE MUTANT: the swirls of Max or the rim of Ultra left turning under opacity 0 at Medium.
    for (const sel of [".model-picker .track:not(.lv-max) .l-max i", ".model-picker .track:not(.lv-ultra) .k-rim::before"])
      expect(bodiesFor(sel).join(" "), sel).toContain("animation-play-state: paused");
  });

  it("sets the prompter's model chip as plain text that lightens under the pointer", () => {
    // The owner, 12-05: "plain text, like everything else". No fill at rest, the hover step and no raised edge on.
    const lifted = '.composer-dock[data-layout="lifted"] .composer-bar .ghost-chip.model-chip';
    expect(bodiesFor(lifted).join(" ")).toContain("--fill: var(--model-chip-fill)");
    const on = bodiesFor(`${lifted}:not([data-static]):is(:hover, [aria-expanded="true"], :is([data-pressed], :active:focus-visible))`).join(" ");
    expect(on).toContain("--fill: var(--model-chip-fill-on)");
    expect(on).toContain("box-shadow: none");
    expect(bodiesFor(".model-chip").join(" ")).toContain("--model-chip-fill: transparent; --model-chip-fill-on: var(--fill-2)");
    // THE MUTANT: a level given its fill, glow or ring back. Nothing styles the chip by its level.
    const byLevel = RULES.filter((r) => r.selectors.some((s) => /\.model-chip(?:\.|:is\()(?:xhigh|max|ultra|fast)|\.model-chip \.(?:rim|rglow|scan|clip)|\.model-chip canvas/.test(s)));
    expect(byLevel.map((r) => r.selectors[0])).toEqual([]);
  });

  it("keeps the dot between the model and its level still", () => {
    // The level's word is lit by text-clipped light; the dot is drawn in the same box, so it paints its own ink over it.
    const dot = bodiesFor('.composer-dock[data-layout="lifted"] .chip-effort::before').join(" ");
    expect(dot).toContain("-webkit-text-fill-color: currentcolor");
    expect(dot).not.toMatch(/animation/);
  });

  it("plays the fast-mode moment once, on the ladder, and never as a loop", () => {
    // A moment that looped would be the decorative pulsing §6 forbids; one off the ladder would be a
    // duration of its own (the motion ladder above).
    for (const sel of [".mp-bolt[data-charge]", ".mp-track-glint", '.model-chip[data-sweep] .chip-effort']) {
      const body = bodiesFor(sel).join(" ");
      expect(body, sel).toMatch(/animation: rl-[a-z-]+ var\(--(mp-moment|dur-move)\)/);
      expect(body, sel).not.toContain("infinite");
    }
    for (const sel of [".model-chip", ".mp-run"]) expect(bodiesFor(sel).join(" "), sel).toContain("--mp-moment: calc(var(--dur-move) * 1.5)");
  });

  it("turns a new model's name over in the chip with icon-swap's own values", () => {
    // THE MUTANTS: a rung or a curve of its own, or a hidden state the glyph swap does not use.
    expect(bodiesFor(".model-chip[data-swap] .chip-label").join(" ")).toContain(`animation: rl-chip-swap ${dur("--dur-swap")} var(--ease-out-strong)`);
    expect(bodiesFor(".icon-swap > *").join(" ")).toContain(`opacity ${dur("--dur-swap")} var(--ease-out-strong)`);
    const hidden = bodiesFor(".icon-swap:not([data-on]) .swap-on").join(" ");
    const from = blockAfter("@keyframes rl-chip-swap");
    for (const decl of ["opacity: 0", "filter: blur(4px)"]) {
      expect(hidden, decl).toContain(decl);
      expect(from, decl).toContain(decl);
    }
    expect(from).not.toMatch(/transform|translate|scale/);
    // The agent switch's question arrives rather than cuts in.
    expect(bodiesFor(".mp-switch").join(" ")).toContain(`animation: rl-fade-in ${dur("--dur-pop")} var(--ease-out-strong)`);
  });
});

describe("the agent-controlled frame", () => {
  const glow = bodiesFor(".drive-frame-glow").join(" ");

  it("draws the ring at the shared weight", () => {
    // THE MUTANT: any other number. The ring is the whole statement on a pane whose content is
    // already dense, and one that does not match the browser's reads as a different kind of event.
    expect(bodiesFor(".drive-frame").join(" ")).toContain("box-shadow: var(--shadow-selection-inset)");
    expect(tokensCss).toContain(`--shadow-selection-inset: inset 0 0 0 ${AGENT_FRAME.ringPx}px var(--accent);`);
  });

  it("draws the glow at the shared blur and spread", () => {
    // The negative spread is the load-bearing half: drop it and the wash fills the pane instead of
    // hugging its edges, and a terminal under it stops being readable.
    expect(glow).toContain("box-shadow: var(--shadow-pane-drop-glow)");
    expect(tokensCss).toContain(`--shadow-pane-drop-glow: inset 0 0 ${AGENT_FRAME.glowBlurPx}px ${AGENT_FRAME.glowSpreadPx}px var(--accent);`);
  });

  it("pulses at the shared rate", () => {
    expect(glow).toContain(`${AGENT_FRAME.pulseMs}ms`);
  });

  it("gives the glow its own element rather than a pseudo-element", () => {
    // THE MUTANT: move the animation onto `.drive-frame::before`. The app-wide reduced-motion kill
    // is `* { animation: none }` and `*` does not match a pseudo-element, so the frame would keep
    // pulsing for a reader who turned motion off — the failure the eggs wash already documents.
    expect(RULES.some((r) => r.selectors.some((sel) => sel.startsWith(".drive-frame") && sel.includes("::")))).toBe(false);
  });

  it("is paused by the quiet attribute like every other ambient loop", () => {
    // The quiet list is an enumeration, not a wildcard: a new looping surface that nobody adds to it
    // keeps burning a core in an unfocused window, which is the audit this list came out of.
    expect(bodiesFor(":root[data-quiet] .drive-frame-glow").join(" ")).toContain("animation-play-state: paused");
  });
});

/**
 * The machine pane's per-session cursor, held to the table the injected browser cursor is drawn from
 * (`main/agent-cursor.ts`): the same palette, pill, outline, press and motion, on a second surface.
 */
describe("the machine pane's agent cursors", () => {
  it("takes each palette colour from the table, under the word the slot names it by", () => {
    // THE MUTANT: retune one colour here, or add a hue the table does not have. Two agents' cursors
    // would then wear different colours on a page and on a machine.
    const hued = RULES.flatMap((r) => r.selectors).filter((sel) => sel.startsWith(".machine-cursor[data-hue=\""));
    expect(hued.sort()).toEqual(AGENT_CURSOR_PALETTE.map((h) => `.machine-cursor[data-hue="${h}"]`).sort());
    AGENT_CURSOR_PALETTE.forEach((hue, i) => {
      expect(cursorHue(i + 1)).toBe(hue);
      expect(bodiesFor(`.machine-cursor[data-hue="${hue}"]`).join(" "), hue).toBe(`--cursor: ${cursorColour(i + 1, "")};`);
    });
    expect(cursorHue(AGENT_CURSOR_PALETTE.length + 1)).toBe(AGENT_CURSOR_PALETTE[0]);
  });

  it("keeps the accent for the first session, and puts white words on every palette colour", () => {
    expect(cursorHue(0)).toBeNull();
    expect(bodiesFor(".machine-cursor").join(" ")).toContain("--cursor: var(--accent)");
    expect(bodiesFor(".machine-cursor[data-hue]").join(" ")).toContain("--cursor-ink: #fff");
  });

  it("draws the pill at the table's geometry and type", () => {
    const P = AGENT_CURSOR_PILL;
    const pill = bodiesFor(".machine-cursor-pill").join(" ");
    for (const decl of [`gap: ${P.gap}px`, `padding: ${P.padY}px ${P.padX}px`, `max-width: ${P.maxWidth}px`, "border-radius: var(--r-chip)"]) expect(pill).toContain(decl);
    // The rung and the weight are tokens here and numbers in the page, so the tokens are held to them.
    expect(tokensCss).toContain(`--r-sm: ${P.radius}px;`);
    expect(tokensCss).toContain("--r-chip: var(--r-sm);");
    const [, weight, size, line] = /^(\d+) (\d+)px\/(\d+)px/.exec(P.font)!;
    expect(tokensCss).toContain(`--w-label: ${weight};`);
    expect(tokensCss).toContain("--t-weight-medium: calc(var(--w-label) + var(--fw-shift))");
    expect(tokensCss).toContain(`--t-meta: ${size}px;`);
    expect(tokensCss).toContain(`--t-meta-line: ${line}px;`);
    expect(pill).toContain("font-size: var(--t-meta); line-height: var(--t-meta-line); font-weight: var(--t-weight-medium)");
    expect(bodiesFor(".machine-cursor-mark").join(" ")).toContain(`width: ${P.markSize}px; height: ${P.markSize}px`);
  });

  it("outlines the glyph outside its fill and presses it at the table's scale", () => {
    const glyph = bodiesFor(".machine-cursor-glyph").join(" ");
    expect(glyph).toContain("paint-order: stroke fill");
    expect(glyph).toContain("stroke: var(--cursor)");
    expect(css).toMatch(new RegExp(`@keyframes rl-agent-press \\{ 50% \\{ scale: ${AGENT_CURSOR.pressScale}; \\} \\}`));
  });

  it("moves on the motion rungs the injected cursor mirrors", () => {
    const body = bodiesFor(".machine-cursor").join(" ");
    expect(body).toContain("translate var(--dur-swap) var(--ease-out-strong)");
    expect(body).toContain("opacity var(--dur-fast) var(--ease-linear)");
    expect(body).toContain("rl-fade-in var(--dur-enter) var(--ease-out-strong)");
    const token = (name: string) => new RegExp(`--${name}:\\s*([^;]+);`).exec(tokensCss)![1]!.trim();
    expect(LADDER["--dur-swap"]).toBe(AGENT_MOTION.swapMs);
    expect(LADDER["--dur-fast"]).toBe(AGENT_MOTION.fastMs);
    expect(LADDER["--dur-enter"]).toBe(AGENT_MOTION.enterMs);
    expect(LADDER["--dur-press"]).toBe(AGENT_MOTION.pressMs);
    expect(token("ease-out")).toBe(AGENT_MOTION.easeOutStrong);
  });
});

/** Settings' rail (Plan 26 W9a): a search above headed lists of pages, and a mark on the row a search
 *  lands on. jsdom lays nothing out, so `settings-groups-live.mjs` measures both in the real window;
 *  these pin the rules those measurements depend on. */
describe("Settings' search and grouped rail", () => {
  it("narrow, the search keeps a line of its own and only the pages lie down into the strip", () => {
    /* The generic narrow rail is one horizontal scroller. THE mutant: let the search ride in it, and
       the field scrolls out of sight exactly when the strip is too long to scan — which is when
       someone reaches for it. */
    const narrow = blockAfter("@container (max-width: 640px)");
    expect(narrow).toMatch(/\.page-rail\.settings-rail \{[^}]*flex-direction: column/);
    expect(narrow).toMatch(/\.page-rail\.settings-rail \{[^}]*overflow: visible/);
    expect(narrow).toMatch(/\.settings-rail-lists \{[^}]*flex-direction: row[^}]*overflow-x: auto/);
  });

  it("narrow, each headed list keeps its own width in the strip", () => {
    /* `.page-rail-list` is `min-width: 0`, so in a row it shrinks to share the strip. THE mutant:
       drop this, and the five lists squeeze to the strip's width with their tabs drawn over each
       other — measured live as "AppearanceEnginesKeysSign-ins" in one smear. */
    expect(blockAfter("@container (max-width: 640px)")).toMatch(/\.settings-rail-lists > \.page-rail-list \{[^}]*flex: none/);
  });

  it("wide, the lists scroll under the search when the page is shorter than the rail", () => {
    /* 530px of rail against 479px of page at the 600px minimum window. THE mutant: let the rail
       size to its content, and Import sits below the page with nothing to scroll it into view. In the
       page the rail starts a head's band down, so its cap gives that band back; in the sidebar's
       column there is no band, and the cap is the column. */
    expect(bodiesFor(".page-rail.settings-rail").join(" ")).toMatch(/max-height: calc\(100% - var\(--page-head-top, 0px\)\)/);
    const lists = bodiesFor(".settings-rail-lists").join(" ");
    expect(lists).toContain("min-height: 0");
    expect(lists).toContain("overflow-y: auto");
  });

  it("draws the search field on the field fill in both faces, as the 3.0 mockups do", () => {
    /* The fills are alphas of the ink now, so `--fill-2` steps off the light page as it does the dark
       one. THE mutant: the old light-face override that dropped this page's field to `--fill-1`. */
    expect(RULES.filter((r) => r.selectors.some((s) => s.includes('[data-mode="light"]') && s.includes(".search-field")))).toEqual([]);
    expect(bodiesFor(":root[data-squircle] .search-field").join(" ")).toContain("--sq-fill: var(--fill-2)");
  });

  it("never clamps a settings caption", () => {
    /* Two lines was a clamp on every caption in Settings, and Keep terminal scrollback lost the
       sentence saying what turning it off deletes. THE mutant: the clamp back on either class. */
    const captions = RULES.filter((r) => r.selectors.some((s) => /\.settings-row-(?:desc|detail)/.test(s)));
    expect(captions.length).toBeGreaterThan(0);
    for (const r of captions) expect(r.body, r.selectors.join(", ")).not.toMatch(/line-clamp|overflow:\s*hidden|white-space:\s*nowrap/);
  });

  it("marks a landed row with an edge down its inside, never a ring", () => {
    /* A ring on a meshed row redraws the box the mesh removed and crosses the dividers either side
       of it. THE mutant: `inset 0 0 0 1.5px`. */
    expect(bodiesFor(".settings-page-pane .settings-row[data-found]").join(" ")).toContain("box-shadow: var(--shadow-search-hit)");
    // It fades because the RESTING row carries the transition; reduced motion's global kill is what
    // turns that into a plain on and off.
    expect(bodiesFor(".settings-page-pane .settings-row").join(" ")).toMatch(/transition: box-shadow var\(--dur-slow\)/);
  });
});

/** The content face (Plan 26 W9b). jsdom computes no cascade, so `settings-groups-live.mjs` reads the
 *  computed family off probes in the real window; this pins the declarations that reading depends on. */
describe("prose reads in the content face", () => {
  it("every surface prose is read on names --font-content, and the root starts it as the UI face", () => {
    /* THE missed-surface mutant: leave one off, and choosing a serif changes the transcript but not
       the documents editor — two faces for the same kind of reading in one window. */
    for (const sel of [".msg-assistant", ".msg-user", ".md", ".documents-rich-surface"]) {
      expect(bodiesFor(sel).join(" "), sel).toContain("font-family: var(--font-content)");
    }
    expect(bodiesFor(":root").join(" ")).toContain("--font-content: var(--font-ui)");
  });
});

/* An empty prompter's Send is disabled in every prompter, and has to look it. The lifted prompter's
   accent fill once out-ranked `.composer-send:disabled` (a dock and a state attribute beat one
   pseudo-class), so the button was off and drew as on. jsdom resolves no specificity, so this reads
   the cascade the way the browser does (test-utils/cascade.ts). THE mutant is any prompter's send
   rule losing its `:where(:not(:disabled))`, or a new one written without it. */
describe("the send button when there is nothing to send", () => {
  const button = (host: string, attrs: string) => {
    document.body.innerHTML = host.replace("SEND", `<button class="composer-send" ${attrs}></button>`);
    return document.querySelector(".composer-send")!;
  };
  const PROMPTERS: Record<string, string> = {
    lifted: `<div class="session-pane"><div class="composer-position"><div class="composer-dock" data-layout="lifted"><div class="composer"><div class="composer-actions">SEND</div></div></div></div></div>`,
    hero: `<div class="session-pane" data-composer="hero"><div class="composer-position"><div class="composer-dock" data-layout="lifted"><div class="composer"><div class="composer-actions">SEND</div></div></div></div></div>`,
    compact: `<div class="viewer-chat"><div class="composer-dock"><div class="composer"><div class="composer-actions">SEND</div></div></div></div>`,
    "quick chat": `<div class="quick-chat"><div class="composer-dock"><div class="composer"><div class="composer-actions">SEND</div></div></div></div>`,
    onboarding: `<div class="session-pane" data-onboarding-ready="true" data-composer="hero"><div class="composer-position"><div class="composer-dock"><div class="composer"><div class="composer-actions">SEND</div></div></div></div></div>`,
    "sub-agent viewer": `<footer class="subagent-view-foot"><div class="composer-dock" data-layout="lifted"><div class="composer subagent-view-compose">SEND</div></div></footer>`,
  };

  it.each(Object.keys(PROMPTERS))("%s: off draws the disabled fill and ink, on draws the accent", (name) => {
    const off = button(PROMPTERS[name]!, 'data-state="send" disabled');
    expect(cascaded(off, "background"), name).toBe("var(--line-strong)");
    expect(cascaded(off, "color"), name).toBe("var(--ink-2)");
    expect(cascaded(off, "opacity") ?? "1", name).toBe("1");
    const on = button(PROMPTERS[name]!, 'data-state="send"');
    expect(cascaded(on, "background"), name).toBe("var(--accent-fill)");
  });

  it("the quick chat window keeps its own quieter off state", () => {
    document.documentElement.dataset.surface = "quick-chat";
    try {
      const off = button(PROMPTERS["quick chat"]!, 'data-state="send" disabled');
      expect(cascaded(off, "background")).toBe("var(--fill-3)");
      expect(cascaded(off, "color")).toBe("var(--ink-3)");
    } finally { delete document.documentElement.dataset.surface; }
  });

  it("Stop stays fully lit while a turn runs", () => {
    const stop = button(PROMPTERS.lifted!, 'data-state="stop"');
    expect(cascaded(stop, "background")).toBe("var(--ink)");
    expect(cascaded(stop, "color")).toBe("var(--canvas)");
  });

  it("only a send button that is on answers hover and press, and the change to on eases", () => {
    for (const r of RULES.filter((r) => /(?:^|;)\s*background:/.test(r.body)))
      for (const sel of partsOf(r).filter((s) => /\.composer-send(?![\w-])[^\s>+~]*:(?:hover|active)|\.composer-send(?![\w-])[^\s>+~]*\[data-pressed\]/.test(s)))
        expect(sel, sel).toMatch(/:not\(:disabled\)|\[data-state="stop"\]/);
    expect(bodiesFor(".composer-send").join(" "))
      .toMatch(/background-color var\(--dur-hover\) var\(--ease-out\), color var\(--dur-hover\) var\(--ease-out\)/);
  });
});

describe("the pointer", () => {
  /** The one rule that asks for the hand, and what it lists. */
  const hands = RULES.filter((r) => /cursor:\s*pointer/.test(r.body));
  const list = (hands[0]?.selectors ?? []).join(", ");

  it("points with the hand at everything a click acts on, from ONE rule by tag and role, at no specificity", () => {
    /* The owner's call (10-05): the hand over buttons and wherever it makes sense. THE mutants: a kind
       of control left out of the list (every one of them keeps the arrow), a class rule asking for the
       hand on its own (the next control like it does not), or the rule given specificity (every drag
       handle, resize edge and zoomable picture loses its own cursor to it). */
    expect(hands.flatMap(partsOf)).toHaveLength(1);
    expect(list.startsWith(":where(")).toBe(true);
    for (const part of ["button", "a[href]", "summary", "select", '[role="button"]', '[role="link"]', '[role="tab"]',
      '[role="menuitem"]', '[role="menuitemradio"]', '[role="menuitemcheckbox"]', '[role="option"]', '[role="switch"]',
      '[role="checkbox"]', '[role="radio"]', '[role="slider"]', 'input:is([type="checkbox"], [type="radio"], [type="range"]',
      'label:has(input:is([type="checkbox"], [type="radio"]))']) expect(list).toContain(part);
    // Everything that tracks a press (press-tracking.ts) is something that points.
    for (const sel of PRESSABLE.split(", ")) expect(list, sel).toContain(sel === '[role^="menuitem"]' ? '[role="menuitem"]' : sel.replace(/^input\[type="checkbox"\]$/, '[type="checkbox"]'));
    // tokens.css loads first; a link is the one tag that asks there.
    const tokenHands = [...tokensCss.replace(/\/\*[\s\S]*?\*\//g, "").matchAll(/([^{}]+)\{[^{}]*cursor:\s*pointer/g)].map((m) => m[1]!.trim());
    expect(tokenHands).toEqual(["a"]);
    expect(bodiesFor("button").join(" ")).not.toContain("cursor");
  });

  it("no control turns the hand back off — the arrow is for what a click does nothing on", () => {
    /* Sixty rules once wrote `cursor: default` to keep the Mac's arrow over their control, and each of
       them would out-rank a rule of no specificity. THE mutant is one of them coming back. What may ask
       for the arrow: a control that is off, and the handful of things that look like rows and are not
       pressed, each named for why. */
    const records: Record<string, string> = {
      ".summary-fact": "a context fact in the summary, read and not pressed",
      ".skill-file-name[data-inert]": "a skill's file the Library cannot open",
      ".ghost-chip[data-static]": "a chip that only reports a value",
      ".ship-row": "a record of a ship, whose PR link is the only thing in it that opens",
      ".media-video .media-el": "a video's picture, which its own play control sits over",
    };
    const arrows = RULES.filter((r) => /cursor:\s*default/.test(r.body)).flatMap(partsOf);
    const unexplained = arrows.filter((sel) => !(sel in records) && !/:disabled|\.disabled|aria-disabled/.test(sel));
    expect(unexplained).toEqual([]);
    expect(Object.keys(records).filter((sel) => !arrows.includes(sel)), "a record that no longer asks").toEqual([]);
  });

  it("gives the arrow back to a control that is off, and the I-beam to a field inside a row that points", () => {
    // Both are rules of no specificity AFTER the hand, so they win by order and lose to any class.
    const at = (re: RegExp) => RULES.findIndex((r) => re.test(r.body) && r.selectors.join(", ").startsWith(":where("));
    const hand = at(/cursor:\s*pointer/), off = at(/cursor:\s*default/), field = at(/cursor:\s*text/);
    expect(hand).toBeGreaterThanOrEqual(0);
    expect(off).toBeGreaterThan(hand);
    expect(field).toBeGreaterThan(hand);
    expect(RULES[off]!.selectors.join(", ")).toContain(':disabled, [aria-disabled="true"]');
    // `cursor` inherits, so a rename field inside a sidebar row would point without this.
    for (const part of ["input:not(", "textarea", '[contenteditable="true"]']) expect(RULES[field]!.selectors.join(", ")).toContain(part);
  });

  it("keeps a drag handle's grab and a divider's resize, which the hand would otherwise take", () => {
    expect(bodiesFor(".quick-chat-bar").join(" ")).toContain("cursor: grab");
    expect(bodiesFor(".quick-chat-bar[data-dragging]").join(" ")).toContain("cursor: grabbing");
    expect(bodiesFor(".sb-resize").join(" ")).toContain("cursor: col-resize");
    expect(bodiesFor(".attach-tile[data-media] .attach-open").join(" ")).toContain("cursor: zoom-in");
  });
});

describe("the Mac idiom", () => {

  it("does not let a drag or a double-click select the chrome, and leaves fields selectable inside it", () => {
    const chrome = RULES.find((r) => r.body.includes("user-select: none") && r.selectors.some((s) => s.includes(".sidebar")));
    expect(chrome, "no rule takes selection off the chrome").toBeTruthy();
    for (const part of ["button", '[role="button"]', ".panel-bar", ".menu"]) expect(chrome!.selectors.join(", ")).toContain(part);
    const fields = RULES.find((r) => r.selectors.some((s) => s.startsWith(":is(input")));
    expect(fields?.body).toContain("user-select: text");
  });

  /* The ring closes onto the control. Only `from` is written so each control keeps its own offset;
     a `to` would flatten every one of them to the same number. */
  it("draws the focus ring in from a wider halo, on controls only", () => {
    const ring = blockAfter("@keyframes rl-focus-ring");
    expect(ring).toContain("from");
    expect(ring).not.toMatch(/\bto\b/);
    const rule = RULES.find((r) => r.body.includes("animation: rl-focus-ring"));
    expect(rule?.body).toContain(`${dur("--dur-slow")} var(--spring-smooth)`);
    expect(rule!.selectors.join(", ")).toMatch(/^:is\(button/);
  });

  /* THE mutants: a grey that does not keep the accent's LUMINANCE — contrast is a function of it, and
     OKLCH's L is not, for a saturated accent a theme may choose — or reaching for `--accent-ink`,
     which would grey the links in a background window's prose. The contrast itself is measured live
     (native-feel-live.mjs); this pins the construction. */
  it("greys the accent in a window that is not key, keeping its luminance and leaving link ink alone", () => {
    const drained = bodiesFor(":root[data-window-inactive]").join(" ");
    // Luminance, not OKLCH lightness: the D65 white's x and z scaled by the colour's own Y.
    expect(drained).toContain("--accent-drained: color(from var(--accent) xyz-d65 calc(y * 0.9505) y calc(y * 1.089))");
    expect(drained).toContain("--accent-tint-drained: color(from var(--accent-tint) xyz-d65 calc(y * 0.9505) y calc(y * 1.089) / alpha)");
    const body = bodiesFor(":root[data-window-inactive] body").join(" ");
    for (const name of ["--accent", "--accent", "--accent-tint", "--accent-fill-press"]) expect(body).toContain(`${name}:`);
    expect(body).not.toContain("--accent-ink");
  });
});

describe("the Mac idiom, continued", () => {
  /* 12-17: "ensure we can see the background change color to be slightly transparent but brighter".
     THE mutants: the layer on an active row too (a fill-3 plus fill-2 composite on the frame a row is
     chosen); a transition on the selected fill (a session switch that fades); the layer off its
     see-through rung; the fade dropped. */
  it("lights a sidebar row the pointer passes over through an eased see-through layer, and selects it on the frame", () => {
    const parts = (sel: string) => RULES.filter((r) => partsOf(r).includes(sel)).map((r) => r.body).join(" ");
    const layer = parts(".item:not([data-active])::before");
    for (const decl of ["background: var(--fill-2)", "opacity: 0", "transition: opacity var(--dur-hover) var(--ease-out)", "z-index: var(--z-local-background)", "pointer-events: none"])
      expect(layer, decl).toContain(decl);
    expect(parts(".item:not([data-active]):hover::before")).toContain("opacity: 1");
    expect(bodiesFor(".item").join(" ")).toContain("isolation: isolate");
    // A hover never paints the row itself, so the active row's fill is the only fill it ever has.
    const lights = (sel: string) => RULES.filter((r) => partsOf(r).includes(sel) && /\b(background|box-shadow)\s*:/.test(r.body));
    expect(lights(".item:hover")).toEqual([]);
    expect(lights(".item:hover .item-row")).toEqual([]);
    expect(RULES.some((r) => partsOf(r).some((sel) => sel.startsWith(".item[data-active]") && sel.includes("::before")))).toBe(false);
    for (const r of RULES.filter((r) => partsOf(r).some((sel) => /^\.item\[data-active\]/.test(sel))))
      expect(r.body, partsOf(r).join(", ")).not.toMatch(/transition/);
    expect(bodiesFor('.item:not([data-actions="0"]):hover .item-actions').join(" ")).toContain("opacity: 1");
    expect(bodiesFor(".item[data-active]").join(" ")).toContain("background: var(--fill-3)");
    // A sub-agent row is a row of the same column: the same layer, and its current row the selected fill.
    expect(parts('.sb-subagent-row:not([aria-current="true"])::before')).toContain("background: var(--fill-2)");
    expect(parts('.sb-subagent-row:not([aria-current="true"]):hover::before')).toContain("opacity: 1");
    expect(parts('.sb-subagent-row[aria-current="true"]')).toContain("background: var(--fill-3)");
  });

  it("keeps code copyable in the chrome, but not inside a control, where a drag is a press", () => {
    const rule = RULES.find((r) => r.selectors.some((s) => s.startsWith(":is(code")));
    expect(rule?.body).toContain("user-select: text");
    expect(rule!.selectors.join(", ")).toContain(":not(:is(button");
  });

  /* THE mutant: a toast rule taking selection back off its words — `[data-selectable]` and `.toast-text`
     weigh the same, so a later `user-select: none` there wins and an error can't be copied again. */
  it("leaves a toast's words selectable", () => {
    expect(RULES.filter((r) => r.selectors.some((s) => /\.toasts?\b|\.toast-(text|body)\b/.test(s)) && r.body.includes("user-select: none"))).toEqual([]);
    expect(bodiesFor("[data-selectable]").join(" ")).toContain("user-select: text");
  });

  /* The children move, never the scroller: THE mutant is the offset landing on the scroller, which
     would drag its mask and scrollbar along and read as the pane itself sliding. */
  it("rubber-bands a scroller's content, not the scroller", () => {
    expect(bodiesFor("[data-rubber] > *").join(" ")).toContain("translate: 0 var(--rubber, 0px)");
    expect(RULES.filter((r) => r.selectors.includes("[data-rubber]"))).toEqual([]);
  });

  /* THE mutant: `inherits: true` (or the registration dropped). The offset would flow into every
     element of a list being stretched, and each spring frame would restyle all of it. */
  it("keeps the rubber-band's offset from inheriting", () => {
    expect(css).toMatch(/@property\s+--rubber\s*\{[^}]*inherits:\s*false/);
  });
});

describe("colour tokens", () => {
  it("uses the same ordered ink overlays in CSS and derived Realm palettes", () => {
    const palette = tokensCss.slice(0, tokensCss.indexOf("/* Compatibility names"));
    const dark = palette.split(':root[data-mode="light"]')[0]!;
    const light = palette.slice(dark.length);
    for (const mode of ["light", "dark"] as const) {
      const derived = deriveVars(REALM_SEED[mode], mode);
      const alpha = (name: string, block: string) => new RegExp(`${name}: rgb\\(var\\(--ink-rgb\\) / ([0-9.]+)\\)`).exec(block)?.[1];
      for (const token of ["--fill-1", "--fill-2", "--fill-3", "--line", "--line-strong"]) {
        const value = alpha(token, mode === "light" ? light : dark) ?? alpha(token, dark);
        expect(Number(value), `${mode} ${token}`).toBe(Number(/ \/ ([0-9.]+)\)$/.exec(derived[token]!)?.[1]));
      }
    }
  });

  it("uses a fill for the switch track and progress track", () => {
    for (const sel of [".switch", ".todo-track"]) {
      expect(bodiesFor(sel).join(" "), sel).toContain("background: var(--fill-3)");
    }
  });

  it("keeps legacy names out of colour declarations", () => {
    const legacy = [...tokensCss.matchAll(/(--[\w-]+): var\(--[\w-]+\);/g)]
      .map((m) => m[1]!).filter((name) => name.startsWith("--rl-"));
    expect(legacy).toContain("--rl-accent");
    expect(css.match(/var\((--rl-[\w-]+)/g)?.map((entry) => entry.slice(4)).filter((name) => legacy.includes(name)) ?? [])
      .toEqual([]);
    expect(css).not.toMatch(/var\(--overlay-(?:darken|lighten)-/);
  });

  it("uses ChatGPT teal and Claude orange in both faces", () => {
    for (const [name, dark, light] of [
      ["claude", "#e0896b", "#d97757"], ["claude-2", "#a5604a", "#ecb39c"],
      ["codex", "#1fbf95", "#10a37f"], ["codex-2", "#17705a", "#8fd3bf"],
    ] as const) {
      expect([...tokensCss.matchAll(new RegExp(`--${name}: (#[0-9a-f]{6});`, "g"))].map((m) => m[1]), name)
        .toEqual([dark, light]);
    }
  });
});

describe("the focus ring on a painted control", () => {
  /* THE mutant: the outline left on a control the worklet paints. Its border-radius is 0, so the
     outline is a square around a squircle — measured live (visual-review-live.mjs), a blue rectangle
     around the composer's model chip. */
  it("is drawn by the painter on the control's own curve, not as a square outline", () => {
    const rule = bodiesFor(":root[data-squircle] :is(.ghost-chip, .palette-opt):focus-visible").join(" ");
    expect(rule).toContain("outline: none");
    expect(rule).toContain("--sq-ring: var(--accent)");
    expect(rule).toContain("--sq-ring-w: var(--focus-width)");
    expect(rule).toContain(`animation: rl-focus-ring-painted ${"var(--dur-slow)"} var(--spring-smooth)`);
    expect(blockAfter("@keyframes rl-focus-ring-painted")).toContain("--sq-ring: transparent");
    // Every control the worklet paints is covered — the list must not drift from the paint rule's. A
    // document tab is the one exception: the tab itself never takes focus, its label and close do.
    const painted = RULES.find((r) => r.body.includes("background: paint(rl-squircle)") && r.selectors.includes(":root[data-squircle] .ghost-chip"))!;
    for (const sel of painted.selectors) expect(sel.replace(":root[data-squircle] ", ""), sel).toMatch(/^\.(ghost-chip|palette-opt|documents-tab)$/);
  });
});

describe("the radius ladder", () => {
  it("defines the five rungs, capsule and frame in the radius tokens", () => {
    expect(Object.fromEntries([...tokensCss.matchAll(/(--r-(?:xs|sm|md|lg|xl|pill|frame)): ([^;]+);/g)]
      .map(([, name, value]) => [name, value]))).toEqual({
      "--r-xs": "6px", "--r-sm": "10px", "--r-md": "14px", "--r-lg": "20px",
      "--r-xl": "28px", "--r-pill": "999px", "--r-frame": "16px",
    });
  });

  it("uses tokens for border radii", () => {
    const raw = RULES.flatMap(({ selectors, body }) =>
      [...body.matchAll(/(?:^|; )border(?:-[\w-]+)?-radius:\s*([^;]+)/g)]
        .filter(([, value]) => {
          const radius = value!.replace(/var\(--[\w-]+\)/g, "token");
          return !/^(?:token|0|inherit|unset|initial|revert(?:-layer)?|calc|max|min|clamp|[-+*\/(),\s])+$/.test(radius);
        })
        .map(([radius]) => `${selectors.join(", ")}: ${radius.trim()}`));
    // The Max and Ultra fills' top sheen is a 5px strip with its own 3px corner (10-model-picker).
    expect(raw.filter((r) => !r.startsWith(".model-picker .track .l-max::after"))).toEqual([]);
  });

  it("draws every painted corner on the ladder or its existing device geometry", () => {
    const rung = /^var\(--r-(?:sm|md|lg|xl|frame|squircle(?:-screen|-msg|-card)?)\)$/;
    // A button's painter radius is its own `--btn-r`, held to the ladder in button-skins.test.ts.
    const other = ["0px", "inherit", "var(--sim-outer-r)", "calc(var(--btn-h) / 2)", "var(--btn-r)"];
    const corners = RULES.flatMap((r) => [...r.body.matchAll(/--sq-radius-(?:top|bottom): ([^;]+)/g)].map((m) => m[1]!.trim()));
    expect(corners.length).toBeGreaterThan(0);
    expect(corners.filter((c) => !rung.test(c) && !other.includes(c))).toEqual([]);
  });

  it("paints the document tabs on the control rung, with every fill on the painter", () => {
    // THE MUTANTS: either one dropped from the painted list, its fallback corner back on --r-ctl, or a
    // state written to `background`, which the painter never reads.
    for (const sel of [".documents-tab"]) {
      expect(RULES.some((r) => r.selectors.includes(`:root[data-squircle] ${sel}`) && r.body.includes("background: paint(rl-squircle)")
        && r.body.includes("--sq-radius-top: var(--r-sm)")), sel).toBe(true);
      const own = bodiesFor(sel).join(" ");
      expect(own, sel).toContain("border-radius: var(--r-sm)");
      expect(own, sel).toContain("height: var(--btn-h)");
      expect(own, sel).toContain("--sq-fill var(--dur-hover)");
    }
    expect(bodiesFor(".documents-tab").join(" ")).toContain("--btn-h: var(--h-sm)");
    for (const sel of [".documents-tab:hover", ".documents-tab[data-active]"]) {
      const body = bodiesFor(sel).join(" ");
      expect(body, sel).toMatch(/--fill: var\(--(?:fill-[23]|tab-on)\)/);
      expect(body, sel).not.toMatch(/background/);
    }
    expect(bodiesFor(":root[data-squircle] :is(.ghost-chip, .palette-opt):focus-visible").join(" "))
      .toContain("--sq-ring: var(--accent)");
  });

});

describe("segmented controls", () => {
  const TRACKS = [".seg", ".settings-tabs"];
  const SEGMENTS = [".seg-opt", ".settings-tab"];
  const TRACK_R = "border-radius: var(--r-md); corner-shape: var(--corner-md);";
  const SEGMENT_R = "border-radius: var(--r-sm); corner-shape: var(--corner-sm);";
  /** The segment a selector lights: its state stripped, then the whole selector or its last compound. */
  const segmentOf = (sel: string) => {
    const bare = sel.replace(/\[[^\]]*\]|:[\w-]+(\([^)]*\))?/g, "").trim();
    return SEGMENTS.find((s) => s === bare || s === bare.split(/[ >]+/).at(-1));
  };

  it("keeps a shared inset on segmented tracks", () => {
    expect(tokensCss).toContain("--seg-pad: 2px;");
  });

  it("puts every track on the field rung", () => {
    for (const sel of TRACKS) {
      const body = bodiesFor(sel).join(" ");
      expect(body, sel).toMatch(/--seg-h: \d+px;/);
      expect(body, sel).toContain(TRACK_R);
      expect(body, sel).toMatch(/padding: var\(--seg-pad\)/);
    }
    // The account well grows when it opens; every other track is one row, at least as tall as the
    // height its corner is worked out from.
    for (const sel of TRACKS.filter((t) => t !== ".mp-account-well")) expect(bodiesFor(sel).join(" "), sel).toContain("min-height: var(--seg-h);");
  });

  it("lets a track grow with its labels' text size", () => {
    // Segment labels scale with the UI text size (theme/text-scale.ts); a track fixed at its default
    // height kept its 26px at an 18px UI size while its labels grew to 26.6px, and they hung out of it.
    for (const sel of [...TRACKS, ".page .seg"])
      expect(bodiesFor(sel).join(" "), sel).not.toMatch(/(^|[ ;])(max-)?height:/);
    // A fieldset's min-height stops at the fieldset, so the segment holds the floor for an icon-only one.
    expect(bodiesFor(".seg-opt").join(" ")).toContain("min-height: calc(var(--seg-h) - 2 * var(--seg-pad));");
  });

  it("puts segments on the control rung in every state", () => {
    for (const sel of SEGMENTS) expect(bodiesFor(sel).join(" "), sel).toContain(SEGMENT_R);
    // A state or a variant may change the fill, never the corner, and an option's height comes from
    // its track. The settings rail's tabs reuse the class as navigation, off any track.
    const redraw = RULES.flatMap((r) => partsOf(r).filter((s) => !SEGMENTS.includes(s) && !s.includes(".page-rail") && segmentOf(s))
      .map((s) => ({ s, body: r.body })))
      .filter(({ body }) => /border-radius|corner-shape|(^|[ ;])height:/.test(body));
    expect(redraw.map(({ s }) => s)).toEqual([]);
  });

  it("keeps the pickers' rows on the control curve", () => {
    expect(bodiesFor(".skill-picker-row").join(" ")).toContain("border-radius: var(--r-md); corner-shape: var(--corner-md);");
    // Every other picker's row is the mockup's list row (ListRow): the menu row's rung inside the
    // popover's, concentric with it across the popover's one gap of padding.
    for (const row of [".list-row", ".mp-account-row"]) {
      expect(bodiesFor(row).join(" "), row).toContain("border-radius: var(--r-md); corner-shape: var(--corner-md);");
      expect(bodiesFor(row).join(" "), row).toContain("height: var(--h-md)");
    }
    expect(bodiesFor(".popover").join(" ")).toContain("padding: var(--sp-1-5)");
    expect(bodiesFor(".popover").join(" ")).toContain("border-radius: var(--sq-lg); corner-shape: superellipse(var(--sq-k));");
    // On the rungs, the popover's corner less its padding is the row's, and the row's corner fits its
    // height; `--sq-md` did not, and clamped to the button rung.
    const px = (name: string) => Number(new RegExp(`--${name}: (\\d+)px;`).exec(tokensCss)?.[1]);
    expect(px("r-lg") - px("sp-1-5")).toBe(px("r-md"));
    expect(2 * px("r-md")).toBeLessThanOrEqual(px("h-md"));
    for (const sel of [".mention-row", ".menu [role=\"menuitem\"]"]) expect(bodiesFor(sel).join(" "), sel).not.toMatch(/border-radius|padding/);
  });

  it("draws a lit switch's knob solid white in both faces", () => {
    // At 60% white the accent came through and the knob read pale blue, where macOS's is white (11-20).
    expect([...tokensCss.matchAll(/--on-media: ([^;]+);/g)].map((m) => m[1])).toEqual(["#ffffff"]);
    expect(bodiesFor(".switch::after").join(" ")).toContain("background: #fff;");
  });
});

/* The documents grid's card held its well 6px in on a 14px corner, but its own box was the half-curve
   circle, so its lit edge and lift traced a tighter corner than its painted fill, and the link in the
   well's corner was a 13.4px control corner 4px from a 14px one (the owner, 11-19: "Fix the corners here
   too"). A file card's box is the card rung on the card curve, a well inside it is that corner less the
   card's padding, and what sits in the well's corner is the well's corner less its gap, all on one curve. */
describe("file cards", () => {
  const CARD_R = "var(--r-squircle-card)";
  /** Each file card, the well inside it and its padding, and the control in the corner with its gap. */
  const CARDS = [
    { card: ".library-tile" },
    { card: ".saved-turn-open" },
  ];
  const esc = (s: string) => s.replace(/[.()]/g, "\\$&");
  /** Every rule with a selector part naming `cls`, under the painter or not. */
  const rulesNaming = (cls: string) => RULES.filter((r) => partsOf(r).some((s) => new RegExp(`${esc(cls)}(?![\\w-])`).test(s)));
  const decl = (body: string, prop: string) => new RegExp(`(?:^|; )${prop}: ([^;]+)`).exec(body)?.[1]?.trim();

  it("draws each card's box on the card curve, under the painter as well", () => {
    for (const { card } of CARDS) {
      expect(bodiesFor(card).join(" "), card).toContain(`border-radius: ${CARD_R}; corner-shape: var(--corner-lg);`);
      // Under the painter the LAST rule to set the corner wins, and it has to be the card's own curve,
      // not the half-curve circle the shared painted-card rule gives every other card.
      const painted = rulesNaming(card).filter((r) => partsOf(r).some((s) => s.startsWith(":root[data-squircle]")) && decl(r.body, "border-radius"));
      const last = painted.at(-1)!;
      expect(decl(last.body, "border-radius"), card).toBe(CARD_R);
      expect(decl(last.body, "corner-shape"), card).toBe("var(--corner-lg)");
    }
  });

  it("keeps the approved Library preview colors and miniature type", () => {
    const library = bodiesFor(":is(.library-sidebar, .library-items, .library-search-menu)").join(" ");
    expect(library).toContain("--library-paper: #fff");
    expect(library).toContain("--shadow-library-preview-paper: 0 0 0 0.5px rgb(0 0 0 / 0.12), 0 1px 3px rgb(0 0 0 / 0.08)");
    expect(bodiesFor(".library-items .pv-pdf .sheet").join(" ")).toContain("background: var(--library-paper)");
    expect(bodiesFor(".library-items .pv-pdf .sheet .fig.warm").join(" ")).toContain("background: linear-gradient(135deg, #ffe9d6, #ffd9e2)");
    expect(bodiesFor(".library-items .pv-html").join(" ")).toContain("--hero: linear-gradient(120deg, #e9a23b, #e5488f)");
    expect(bodiesFor(".library-items .pv-guide .q span").join(" ")).toContain("font: 500 8px/1 var(--font-ui)");
  });

  it("keeps nested file card corners concentric", () => {
    const radius = (token: string) => Number(new RegExp(`--r-${token}: (\\d+)px;`).exec(tokensCss)![1]);
    const inset = (box: string, token: string) => Number(new RegExp(`--${token}: (\\d+)px;`).exec(box)![1]);
    expect(radius("lg") - inset(tokensCss, "doc-card-inset")).toBe(radius("md"));

    const libraryThumb = bodiesFor(".library-items .gi .th").join(" ");
    const more = bodiesFor(".library-items .gi .glass-more").join(" ");
    expect(libraryThumb).toContain("border-radius: var(--library-sq-md); corner-shape: var(--library-corner)");
    expect(more).toContain("right: 6px; top: 6px");
    expect(more).toContain("border-radius: var(--library-sq-sm); corner-shape: var(--library-corner)");
  });

  it("sets a Library tile's meta right under its name, in ink that reads over the wallpaper", () => {
    const last = (sel: string, prop: string) => bodiesFor(sel).map((b) => decl(b, prop)).filter(Boolean).at(-1);
    // The list row's name-to-meta gap is the grid's too; a name that reserved a second line put ~22px there.
    expect(last(".library-items .gi .tx", "gap")).toBe(last(".library-items .li .txt", "gap"));
    expect(last(".library-items .gi .nm", "min-height")).toBeUndefined();
    expect(last(".library-items .gi .ft-line", "margin-top")).toBe("auto");
    for (const sel of [".library-items .gi .meta", ".library-items .gi .meta .detail-text", ".library-items .gi .meta svg"]) {
      expect(last(sel, "color"), sel).toBe("var(--library-ink-2)");
    }
    const value = (block: string, name: string) => new RegExp(`${name}: (#[0-9a-f]{6})`).exec(block)![1]!;
    for (const mode of ["light", "dark"]) {
      const block = bodiesFor(`:root[data-mode="${mode}"]:is(:not([data-theme]), [data-theme="realm"]${mode === "light" ? ', [data-theme="codex"]' : ""}) :is(.library-sidebar, .library-items, .library-search-menu)`).join(" ");
      expect(contrast(hexToOklch(value(block, "--library-ink-2")), hexToOklch(value(block, "--library-canvas"))), mode).toBeGreaterThanOrEqual(4.5);
    }
  });

  it("lets no state of a card redraw its corner or drop the painted fill", () => {
    for (const { card } of CARDS) {
      const parts = [card];
      const states = RULES.filter((r) => partsOf(r).map((s) => s.replace(/^:root\[data-squircle\] /, "")).some((s) => parts.some((p) => s !== p
        && s.includes(p.split(" ").at(-1)!) && /:(hover|focus|active|has)|\[data-|\[aria-/.test(s))));
      // Only a layer laid over the box may name the corner, and then as the box's own.
      for (const r of states) {
        expect(decl(r.body, "border-radius") ?? "inherit", partsOf(r).join(", ")).toBe("inherit");
        expect(decl(r.body, "corner-shape") ?? "inherit", partsOf(r).join(", ")).toBe("inherit");
      }
    }
  });
});

describe("the drawn caret (caret.ts)", () => {
  it("turns a field's own caret off only on the field the layer marks, and paints the platform's in the caret's colour", () => {
    /* THE always-off mutant: `caret-color: transparent` on every field, and a field the layer cannot
       stand in for — an email or number input, a composition — has no caret at all. The live check
       cannot see this one: a thin drawn line and the platform's land on the same pixel. */
    const off = RULES.filter((r) => /caret-color:\s*transparent/.test(r.body));
    expect(off.flatMap((r) => r.selectors)).toEqual([":is(input, textarea, [contenteditable])[data-rl-caret]"]);
    expect(bodiesFor("input").join(" ")).toContain("caret-color: var(--caret)");
  });

  it("sits over every other layer in the window, since a field drawn over the caret hides it", () => {
    /* Measured live: at 80 the caret went under a field at 100 — a popover's search — and was drawn
       where nobody could see it. What floats over a field hides the caret by the hit test instead. */
    const zOf = (body: string) => zIndexOf(body, tokensCss);
    const caret = zOf(bodiesFor(".caret-layer").join(" "));
    const others = RULES.filter((r) => !r.selectors.includes(".caret-layer")).map((r) => zOf(r.body)).filter((z) => Number.isFinite(z));
    expect(caret).toBeGreaterThan(Math.max(...others));
  });

  it("holds every caret still while motion is off, its blink and its glide alike", () => {
    expect(bodiesFor(":root[data-caret-still] .caret-layer .caret").join(" ")).toMatch(/animation: none;.*transition: none/);
    expect(bodiesFor(":root[data-caret-still] .terminal-host .xterm-cursor").join(" ")).toContain("animation: none !important");
  });

  it("under Low power swaps every eased caret for the plain blink, and keeps the blink", () => {
    /* Low power held every caret still, so with it on the caret never blinked anywhere. The eased
       animations repaint every frame and do give way; the step blink is two frames a second and stays.
       THE mutants: dropping `pulse` from the list (it was the one in use when this was found), or
       swapping to `none` instead of the blink. */
    const rule = RULES.find((r) => r.selectors.some((sel) => sel.startsWith(':root[data-quiet="always"]:is(') && sel.includes("caret-animation")));
    expect(rule, "the Low power caret rule").toBeDefined();
    for (const a of ["smooth", "phase", "expand", "pulse"]) expect(rule!.selectors.join(" ")).toContain(`[data-caret-animation="${a}"]`);
    expect(rule!.selectors.join(" ")).not.toContain('[data-caret-animation="blink"]');
    expect(rule!.body).toContain("--caret-motion: rl-caret-blink var(--caret-tempo) step-end var(--caret-blinks)");
    expect(rule!.body).toContain("--caret-block: rl-caret-block-blink var(--caret-tempo) step-end var(--caret-blinks)");
  });
});

describe("the drawn caret rests (the 2026-10-12 power audit)", () => {
  // The root rules that SET the motions; a terminal program that asks for its own blink keeps it.
  const motions = RULES.filter((r) => partsOf(r).some((p) => (p.startsWith(":root[data-caret-animation=") && !p.includes(" "))
    || (p.startsWith(':root[data-quiet="always"]:is(') && p.endsWith(")"))))
    .map((r) => r.body).join(" ");

  it("runs every motion about ten seconds after the caret last moved, then stands solid", () => {
    /* Expand cost 23.5% of the CPU, Blink 4.5%, with the window doing nothing but holding a caret in an
       empty prompter. THE mutant: any one of them back on `infinite`. */
    expect(motions).toContain("--caret-motion:");
    expect(motions).not.toContain("infinite");
    expect(bodiesFor(":root").join(" ")).toContain("--caret-blinks: 10");
    for (const a of ["blink", "smooth", "phase", "expand", "rest"]) {
      expect(bodiesFor(`:root[data-caret-animation="${a}"]`).join(" "), a).toMatch(/--caret-motion: rl-caret-\S+ var\(--caret-tempo\) \S+ var\(--caret-blinks\)/);
    }
    expect(bodiesFor(':root[data-caret-animation="pulse"]').join(" ")).toContain("var(--ease-fade) 4;");
  });

  it("expands by `scale`, which the compositor runs, never by a clip that repaints every frame", () => {
    for (const k of ["rl-caret-expand", "rl-caret-expand-x"]) {
      const frames = blockAfter(`@keyframes ${k}`);
      expect(frames, k).toContain("scale:");
      expect(frames, k).not.toMatch(/clip-path|transform/);
    }
    // The caret is placed by `translate` (caret.ts), so that is what a glide moves.
    expect(bodiesFor(".caret-layer .caret[data-glide]").join(" ")).toMatch(/transition: translate /);
    // A block's character fades while its fill is narrow, and holds still with everything else.
    expect(bodiesFor(':root[data-caret="block"][data-caret-animation="expand"]:not([data-quiet="always"]) .caret-glyph').join(" "))
      .toContain("animation: rl-caret-glyph-expand var(--caret-tempo) var(--ease-fade) var(--caret-blinks)");
    expect(bodiesFor(":root[data-caret-still] .caret-layer .caret-glyph").join(" ")).toContain("animation: none");
  });
});

/* The user asked for the blocked-download bar to be "the same color as the bg for the search bar track"
   above it. The chrome has no fill, so the only way to match it is to have none either. THE mutant:
   `background: var(--fill-2)` (or any fill) coming back on the strip. jsdom computes no colours, so
   the pixel check is the live script's; this holds the stylesheet. */
it("the strips above a browser view paint no fill of their own; they share the chrome's ground", () => {
  for (const selector of [".browser-notice", ".browser-chrome"]) {
    const bodies = RULES.filter((r) => partsOf(r).includes(selector)).map((r) => r.body);
    expect(bodies.length, `no rule in styles.css targets \`${selector}\``).toBeGreaterThan(0);
    for (const body of bodies) expect(body, selector).not.toMatch(/(^|;\s*)background(-color)?\s*:/);
  }
});

describe("code scrolls sideways (the owner, 10-13)", () => {
  it("the documents pane's column cannot grow to its longest line", () => {
    // A bare `1fr` floors at min-content: one long line made the editor wider than the pane, and
    // the scroller inside it had nothing left to scroll.
    expect(bodiesFor(".documents-surface").join(" ")).toContain("grid-template-columns: minmax(0, 1fr)");
  });

  it("a fence in rendered Markdown does not wrap, over ProseMirror's own pre-wrap", () => {
    expect(bodiesFor(".documents-rich .documents-rich-surface pre").join(" ")).toContain("white-space: pre");
  });
});

describe("a move's rows in the transcript", () => {
  const moveRules = RULES.filter((r) => r.selectors.some((s) => s.includes("[data-move") || s.startsWith(".move-failed")));

  it("read from the left and wrap, so the moved line's destination is never cut", () => {
    expect(bodiesFor(".msg-handoff[data-move]").join(" ")).toContain("text-align: left");
    for (const rule of moveRules) {
      expect(rule.body, rule.selectors.join(", ")).not.toMatch(/white-space: nowrap|text-overflow: ellipsis/);
    }
    expect(bodiesFor(".msg-handoff[data-move]::before").join(" ")).toContain("display: none");
  });

  it("hold a failed move's reason to two lines", () => {
    expect(bodiesFor(".move-failed-reason").join(" ")).toContain("-webkit-line-clamp: 2");
  });
});

describe("the transcript with the column collapsed", () => {
  it("takes the freed width as even margins, and only the bar makes room for the window's lead", () => {
    /* THE mutants: a collapsed-column rule that pads or shifts the transcript, leaving a strip down
       one side of the reading; the column pinned left instead of centred. Measured live (1440 wide):
       the column's left edge 526.5 open and 386.5 collapsed, 193.5 and 333.5 either side. */
    expect(bodiesFor(".transcript-col").join(" ")).toMatch(/margin-inline: auto/);
    const collapsed = RULES.filter((r) => partsOf(r).some((s) => s.includes("data-sidebar-collapsed")));
    expect(collapsed.length).toBeGreaterThan(0);
    for (const r of collapsed) {
      for (const s of partsOf(r)) expect(s, `${s} { ${r.body} }`).not.toMatch(/\.transcript|\.composer|\.panel-body/);
    }
  });
});

describe("one segmented control", () => {
  const prop = (sel: string, name: string) => {
    const hit = bodiesFor(sel).map((b) => new RegExp(`(?:^|;)\\s*${name}:\\s*([^;]+)`).exec(b)?.[1]?.trim()).filter(Boolean);
    return hit[hit.length - 1];
  };

  it("draws every family's segments on one track with one smooth lit segment", () => {
    /* ST-01 put two skins on one track; 12-04 found a flat lit segment (Cursor colour) beside a raised
       one (Reduce motion) on one page, and 12-05 made the one lit segment smooth. THE MUTANTS: a
       family's track given its own fill, or a family's lit segment written again in its own file. */
    expect(prop(".seg", "background")).toBe(prop(".settings-tabs", "background"));
    expect(prop(".seg", "background")).toBe(prop(".sp-seg", "background"));
    expect(prop(".seg", "border")).toBe("none");
    const LIT = [".seg-opt[data-selected]", ".settings-tabs > .settings-tab[data-selected]", ":is(.sp-seg, .sf-seg) > label[data-on]"];
    for (const sel of LIT) {
      expect(prop(sel, "background"), sel).toBe("var(--seg-chosen)");
      expect(prop(sel, "box-shadow"), sel).toBeUndefined();
    }
    const lit = RULES.filter((r) => r.selectors.some((s) => /(?:seg-opt|settings-tab|> label)\[data-(?:selected|on)\]/.test(s) && !s.includes(".page-rail"))
      && /(?:^|;)\s*(?:background|box-shadow):/.test(r.body));
    expect(lit.map((r) => r.selectors.join(", "))).toEqual([LIT.join(", "), `:root[data-squircle] :is(${LIT.join(", ")})`]);
  });

  it("stands a segmented control at its own width, beside its label or under it", () => {
    // A max-width on the page's tracks drew the stacked ones at 340px with equal segments.
    const capped = RULES.filter((r) => r.selectors.some((s) => /\.settings-tabs$/.test(s)) && /max-width/.test(r.body)).flatMap((r) => r.selectors);
    expect(capped).toEqual([]);
    expect(prop(".settings-row[data-stack] > .settings-tabs", "align-self")).toBe("flex-start");
  });

  it("scrolls a strip too wide for a narrow page inside its row, rather than running past the column", () => {
    /* #530: a fieldset's UA `min-inline-size: min-content` held the strip as wide as its tabs, so at the
       narrow width it ran past the column with the last tab cut off and never scrolled. THE MUTANT:
       either half dropped, and the strip spills again. */
    const narrow = blockAfter("@container (max-width: 640px)");
    expect(narrow).toMatch(/\.settings-tabs \{[^}]*min-inline-size: 0;[^}]*max-inline-size: 100%;[^}]*overflow-x: auto/);
  });
});

it("draws a disclosure with the icon set's chevron, never a typed triangle", () => {
  /* ST-03: Engines' Details, the skills notes, the sign-in sheet's app, the RAM categories and the
     theme rows each drew "▸ / ▾" in the font, beside SVG chevrons everywhere else. THE MUTANT: any
     one of them given its `content` triangle back. */
  const typed = RULES.filter((r) => /content:\s*"[▸▾▶]/.test(r.body)).flatMap((r) => r.selectors);
  expect(typed).toEqual([]);
  expect(bodiesFor("details[open] > summary > .disclosure-mark").join(" ")).toContain("rotate: 90deg");
});

/* Text a person has to read sits in the reading tier, `--ink-2`, which themes.test.ts holds to 4.5:1 on
   every ground in the default faces. The hint tier measured 2.8 to 3.5:1 under these. */
it("sets what is read in the reading tier, never the hint tier", () => {
  const read = [".group-label", ".sb-lens-title", ".summary-row-meta", ".msg-run", ".msg-run-at", ".msg-transcript-summary",
    ".page-rail-head", ".list-head", ".task-lens-heading", ".spaces-section-head", ".tm-day-label", ".new-tab-label",
    ".item-age", ".sb-card-when", ".msg-user-at", ".tm-age", ".activity-time", ".cp-when", ".meeting-time", ".sched-card-when"];
  for (const selector of read) {
    // THE MUTANT: any one of them back on `--ink-3`.
    const colours = bodiesFor(selector).join(" ").match(/(?:^|[ ;])color: [^;]+/g) ?? [];
    expect(colours.map((c) => c.trim().replace(/^;\s*/, "")), selector).toEqual(["color: var(--ink-2)"]);
  }
});

/* `.group-label` was in the reading tier all along, and a heavier rule for the sidebar's own heads put
   them back on `--ink-3`: 3.1:1 in dark. So the labels a second rule reaches are read off the cascade. */
it("keeps section labels and timestamps in the reading tier where a heavier rule reaches them", () => {
  const host = document.createElement("div");
  host.innerHTML = `
    <section class="sb-section sb-sessions"><div class="sb-section-head"><span class="group-label">Sessions</span></div>
      <div class="sb-row"><button class="item-row"><span class="item-age">2h</span></button></div></section>
    <section class="sb-needs"><div class="group-label">Needs you</div></section>
    <div class="sb-page-nav"><nav class="page-rail settings-rail"><div class="page-rail-head">Personal</div></nav></div>
    <div class="session-pane"><div class="transcript-col"><div class="msg-user-row"><div class="msg-user-meta"><time class="msg-user-at">2:14 PM</time></div></div></div></div>`;
  for (const words of host.querySelectorAll(".group-label, .item-age, .page-rail-head, .msg-user-at")) {
    // THE MUTANT: the sidebar's own rule, or any of the others, on `--ink-3`.
    expect(cascaded(words, "color"), words.textContent!).toBe("var(--ink-2)");
  }
});

it("holds that tier to 4.5:1 on the grounds labels stand on, in the default faces, Rosé Pine and One", () => {
  for (const [name, mode] of [["realm", "dark"], ["realm", "light"], ["rosepine", "dark"], ["one", "light"]] as const) {
    const vars = name === "realm" ? deriveVars(REALM_SEED[mode], mode) : themeVars(name, mode);
    for (const ground of ["--page", "--canvas", "--prompter-ground"]) {
      expect(contrast(parseOklch(vars["--ink-2"]!), parseOklch(vars[ground]!)), `${name} ${mode} on ${ground}`).toBeGreaterThanOrEqual(4.5);
    }
  }
});

/* In light the bubble's raised fill is white on the default palette's white canvas, 1.01:1. It
   takes the translucent step down, on both paths; dark keeps the raised fill. */
it("uses the translucent bubble fill in light and in delegation reviews", () => {
  // THE MUTANTS: either light rule deleted (the painted path reads only `--sq-fill`), or the step
  // spread to dark by dropping the mode from the selector.
  expect(bodiesFor(':root[data-mode="light"]:not([data-squircle]) .msg-user').join(" ")).toContain("background: var(--fill-2)");
  expect(bodiesFor(':root[data-mode="light"][data-squircle] .msg-user').join(" ")).toContain("--sq-fill: var(--fill-2)");
  expect(bodiesFor(".msg-user").join(" ")).toContain("background: var(--fill-1)");
  expect(bodiesFor(":root[data-squircle] .msg-user").join(" ")).toContain("--sq-fill: var(--fill-1)");
  const delegationBubble = ":root:not([data-theme-bubble]) .session-pane .transcript-wrap[data-delegation-review] .msg-user";
  expect(bodiesFor(delegationBubble).join(" ")).toContain("background: var(--fill-2)");
  const unscoped = RULES.filter((r) => partsOf(r).some((p) =>
    /(^|\s)\.msg-user$/.test(p) && !p.includes("light") && !p.includes("quick-chat") && p !== delegationBubble)
    && /--fill-2/.test(r.body));
  expect(unscoped).toEqual([]);
});

describe("dictation in the prompter", () => {
  it("fades each word in, and nothing else, and settles it into the typed ink", () => {
    const heard = bodiesFor(".ch-heard").join(" ");
    expect(heard).toContain("animation: rl-heard-in var(--dur-enter)");
    // The entrance is the fade alone: no rise, and nothing that would move the line under the caret.
    const entrance = /@keyframes rl-heard-in \{([^}]*\})\s*\}/.exec(css)![1]!;
    expect(entrance.trim()).toBe("from { opacity: 0; }");
    expect(heard).not.toContain("position");
    expect(bodiesFor(".ch-dictating").join(" ")).toContain("color: var(--ink-2)");
    expect(bodiesFor(".ch-heard[data-settled]").join(" ")).toContain("color: var(--ink)");
    expect(css).toMatch(/@keyframes rl-heard-settle \{\s*from \{ color: var\(--ink-2\); \}\s*\}/);
  });

  it("grows the mic into a red pill of level bars and a stop square on the spring, and cuts it under Reduce motion", () => {
    const pill = bodiesFor('.composer-actions .composer-dictate[aria-pressed="true"]').join(" ");
    // THE MUTANTS: the pill in a new red, or in the bare --red meant for text and dots.
    expect(pill).toContain("background: var(--danger-fill)");
    expect(pill).toContain("color: var(--on-danger)");
    expect(pill).toContain("width: 48px");
    expect(bodiesFor(".composer-actions .composer-dictate").join(" ")).toContain("width var(--dur-base) var(--spring-smooth)");
    // The press that starts it is instant, and that zero would cut the morph.
    expect(bodiesFor(".composer-actions .composer-dictate:is(:active, [data-press-tracking])").join(" "))
      .toContain("transition-duration: 0s, 0s, var(--dur-base)");
    expect(bodiesFor('.composer-actions .composer-dictate[aria-pressed="true"]:hover').join(" ")).toContain("background: var(--danger-fill-hover)");
    expect(bodiesFor('.composer-actions .composer-dictate[aria-pressed="true"]:is([data-pressed], :active:focus-visible):not(:disabled)').join(" "))
      .toContain("background: var(--danger-fill-press)");
    // The icon button's pressed rule darkens its ink; on the red the bars and the square stay white.
    expect(bodiesFor('.composer-actions .composer-dictate[aria-pressed="true"]:is([data-pressed], :active:focus-visible):not(:disabled)').join(" "))
      .toContain("color: var(--on-danger)");
    expect(bodiesFor(".dictate-bar").join(" ")).toContain("scale: 1 calc(var(--bar-rest) + var(--mic-level, 0) * (1 - var(--bar-rest)))");
    // At rest the bars stand at different heights, so a silent stretch reads as listening, not stopped.
    const rests = [".dictate-bar", ".dictate-bar:nth-child(2)", ".dictate-bar:nth-child(3)"]
      .map((sel) => /--bar-rest: ([\d.]+)/.exec(bodiesFor(sel).join(" "))?.[1]);
    expect(new Set(rests).size).toBe(3);
    expect(Math.min(...rests.map(Number))).toBeGreaterThanOrEqual(.3);
    // The stop is a filled square in the pill's ink, as a recorder's is, not an outline.
    expect(bodiesFor(".dictate-stop").join(" ")).toContain("background: currentColor");
    // Idle shows the mic alone; listening shows the bars and the stop alone.
    expect(bodiesFor('.composer-dictate[aria-pressed="true"] .dictate-mic').join(" ")).toContain("opacity: 0");
    expect(bodiesFor('.composer-dictate[aria-pressed="false"] .dictate-live').join(" ")).toContain("opacity: 0");
    expect(blocksAfter("@media (prefers-reduced-motion: reduce)").join(" ").replace(/\s+/g, " "))
      .toContain(".composer-actions .composer-dictate, .composer-dictate > *, .dictate-bar { transition: none; }");
  });

  it("edges the listening card in the pill's red, a hairline in every layout, with its glow inside the card only", () => {
    const listening = (sel: string) => bodiesFor(sel).join(" ");
    // THE MUTANTS: one layout left on the accent or the focus edge, or the bare --red meant for text.
    expect(tokensCss).toContain("--shadow-listening-edge: inset 0 0 0 var(--hairline-w) var(--danger-fill);");
    expect(listening(".composer-dock .composer[data-listening]")).toContain("box-shadow: var(--shadow-listening-edge), var(--shadow-listening-glow)");
    expect(listening(":root[data-squircle] .composer-dock .composer[data-listening]")).toMatch(/--sq-ring: var\(--danger-fill\); --sq-ring-w: var\(--hairline-w\)/);
    expect(listening('.composer-dock[data-layout="lifted"] .composer[data-listening]')).toContain("outline: var(--hairline-w) solid var(--danger-fill)");
    // Inside the edge, and pulled in by its spread, so nothing reaches past the card as a halo.
    expect(tokensCss).toMatch(/--shadow-listening-glow: inset 0 0 \d+px -\d+px color-mix\(in oklch, var\(--danger-fill\)/);
    // Every layout keeps the glow: the squircle and lifted rules replace the card's shadow, so each names it.
    for (const r of RULES.filter((x) => partsOf(x).some((sel) => sel.includes("[data-listening]") && sel.includes(".composer")))) {
      expect(r.body, partsOf(r).join(", ")).toContain("var(--shadow-listening-glow)");
    }
  });
});

describe("ink over a picture behind the chat", () => {
  it("moves quiet text and links toward body ink over processed wallpapers in both faces", () => {
    // THE mutants: the move left to one face (a dark theme whose link sits near 4.5:1 keeps no picture),
    // or a step written as a fixed colour, which holds for one theme and not the next.
    const scope = '.session-pane:has(> canvas.hero-backdrop[data-phase="chat"])';
    expect(bodiesFor(scope).join(" ")).toContain("--ink-2: var(--ink-2-over-picture)");
    expect(bodiesFor(scope).join(" ")).toContain("--chat-link: var(--link-over-picture)");
    expect(bodiesFor(":root").join(" ")).toContain("--ink-2-over-picture: color-mix(in oklab, var(--ink) 50%, var(--ink-2))");
    expect(bodiesFor(':root[data-mode="light"]').join(" ")).toContain("--link-over-picture: var(--accent-ink)");
    expect(bodiesFor(':root[data-mode="dark"]').join(" ")).toContain("--link-over-picture: color-mix(in oklab, var(--accent) 50%, var(--ink))");
    expect(bodiesFor(scope + " .md a:not(.msg-token, [data-footnote-ref], [data-footnote-backref])").join(" "))
      .toContain("color: var(--chat-link, var(--accent))");
  });

  it("steps Terminal view's quiet ink up to the plain secondary ink over a picture, so no star matches it", () => {
    // Terminal view prints its head, glyph column, output and times in the quiet ink, which a star
    // behind them could match dot for dot. THE MUTANTS: the step dropped, or written on every session
    // pane, which would lift Chat view's timestamps and counts too.
    expect(bodiesFor('.session-pane[data-view="terminal"]:has(> canvas.hero-backdrop[data-phase="chat"])').join(" ")).toContain("--ink-3: var(--ink-3-over-picture)");
    expect(bodiesFor(".session-pane:has(> canvas.hero-backdrop[data-phase=\"chat\"])").join(" ")).not.toContain("--ink-3");
    // Read at the root, where the secondary ink is still its own and not the lifted one.
    expect(bodiesFor(":root").join(" ")).toContain("--ink-3-over-picture: var(--ink-2)");
  });

  it("leaves a footnote's number and back arrow in their quiet ink", () => {
    // THE MUTANT: a scoped link colour that outranks `.md a[data-footnote-ref]` and paints the
    // number in the link accent over a picture (seen in the Synth Coast captures).
    const scoped = RULES.flatMap((r) => r.selectors.filter((sel) => /\S\s+\.md a\b/.test(sel) && /(^|[\s;])color:/.test(r.body)));
    expect(scoped.length).toBeGreaterThan(0);
    for (const sel of scoped) {
      expect(sel).toContain("[data-footnote-ref]");
      expect(sel).toContain("[data-footnote-backref]");
    }
  });
});

/* The owner, 11-17: "I don't think we should ever use a solid color for backgrounds of tables or like
   small code. I think it should be reflective of the transparency that we have in the app". A rule
   for rendered markdown, in a message or a document, fills with a tint of the ink at low alpha, so
   whatever the pane is (thinned by its slider, solid, or over a picture) shows through it. The
   tokens below are opaque on at least one face; a fill from one of them is the slab this forbids. */
describe("markdown is drawn on tints of the ink, never on a solid surface", () => {
  const OPAQUE = ["--page", "--canvas", "--prompter-ground", "--chart-surface"];
  const MARKDOWN = /(^|[\s>+~(:])\.(md|md-[\w-]+|ui-block[\w-]*|ui-compare[\w-]*|documents-rich-surface)(?![\w-])/;
  const fills = (body: string): string[] =>
    [...body.matchAll(/(?:^|;)\s*(background(?:-color)?|--sq-fill)\s*:\s*([^;]+)/g)].map((m) => m[2]!.trim());

  it("no markdown rule fills with an opaque token", () => {
    const offenders = RULES.filter((r) => partsOf(r).some((sel) => MARKDOWN.test(sel)))
      .flatMap((r) => fills(r.body)
        .filter((fill) => OPAQUE.some((token) => fill.includes(`var(${token})`)))
        .map((fill) => `${partsOf(r).join(", ")} { ${fill} }`));
    expect(offenders, "a markdown fill must be a tint (--fill-1, --fill-2, --fill-3, a *-tint), not a surface").toEqual([]);
  });

  it("the check sees the rules it guards", () => {
    // A selector pattern that matched nothing would pass the check above by default.
    for (const sel of [".md code", ".md-code", ".md-table", ".md-table th", ".md .md-callout", ".ui-block",
      ".documents-rich-surface code", ".documents-rich-surface pre", ".md a[data-footnote-ref]"]) {
      expect(MARKDOWN.test(sel), sel).toBe(true);
      expect(bodiesFor(sel).flatMap(fills), `${sel} has no fill to check`).not.toEqual([]);
    }
  });

  /* The owner, 12-04: tables in a session "look pretty messed up", their corners and scrollbar track
     "all out of place". One card for the transcript and a document, clipped on its own curve, with a
     --fill-2 head (42-transcript-elements). 12-05: the rows were too dark beside the theme, and should
     alternate. THE mutants: the painter back on a table (its fill and the scroll clip on two curves),
     the stripe gone, the darker transcript face back, a document's table styled on its own, or the
     head see-through again. */
  it("a table is one card on one curve, on a card's fill, with a --fill-2 head and striped rows", () => {
    const decl = (sel: string, prop: string) =>
      bodiesFor(sel).flatMap((b) => [...b.matchAll(new RegExp(`(?:^|;)\\s*${prop}:\\s*([^;]+)`, "g"))].map((m) => m[1]!.trim())).at(-1);
    expect(decl(".md-table", "border-radius")).toBe("var(--sq-lg)");
    expect(decl(".md-table", "corner-shape")).toBe("superellipse(var(--sq-k))");
    expect(decl(".md-table", "overflow")).toBe("hidden");
    expect(decl(".md-table", "box-shadow")).toBe("var(--tx-edge)");
    const tableRules = RULES.filter((r) => partsOf(r).some((sel) => /\.md-table(?![\w-])|\.documents-rich-surface (table|th|tr)/.test(sel)));
    expect(tableRules.filter((r) => r.body.includes("paint(rl-squircle)")).map((r) => partsOf(r).join(", "))).toEqual([]);
    const stripes = tableRules.filter((r) => /nth-child\((even|odd)\b/.test(partsOf(r).join(" ")));
    expect(stripes.map((r) => partsOf(r).join(", "))).toEqual([".md-table tr:nth-child(even of :has(> td)) > td"]);
    expect(stripes[0]!.body).toMatch(/background: var\(--fill-1\)/);
    expect(RULES.filter((r) => partsOf(r).some((sel) => /\.documents-rich-surface (table|th\b|tr)/.test(sel))).map((r) => partsOf(r).join(", "))).toEqual([]);
    // The head: the band above the scroller and the pinned cells are the same --fill-2, and the cells
    // stand on the card's face at full strength so a row passing under them never reads through.
    expect(decl(".md-table", "--md-table-head")).toBe("linear-gradient(var(--fill-2), var(--fill-2))");
    expect(decl(".md-table", "background")).toBe("var(--md-table-head) top / 100% var(--md-table-inset) no-repeat, var(--fill-1-solid)");
    expect(decl(".md-table th", "background")).toBe("var(--md-table-head), var(--fill-1-solid)");
    expect(decl(".md-table th", "position")).toBe("sticky");
  });

  /* A scroller's bars run along its own box. When that box is the rounded panel, or runs the panel's
     full width to its foot, the bar starts in a corner and the curve cuts it off (the owner, 11-17:
     "Fix the scrollbar here"). Every sideways-scrolling block keeps its scroller off the panel's
     edges. THE mutants: a scroller back at the panel's edge, or rounded and tinted itself again. */
  it("a block's scroller sits inside its panel, clear of the rounded corners", () => {
    const px = (v: string) => (v === "0" ? 0 : Number(/^(\d+)px$/.exec(v)?.[1] ?? NaN));
    const decl = (sel: string, prop: string) => {
      const hits = bodiesFor(sel).flatMap((b) => [...b.matchAll(new RegExp(`(?:^|;)\\s*${prop}:\\s*([^;]+)`, "g"))].map((m) => m[1]!.trim()));
      expect(hits, `${sel} sets no ${prop}`).not.toEqual([]);
      return hits.at(-1)!;
    };
    const inline = (margin: string) => px(margin.split(" ")[1] ?? margin.split(" ")[0]!);
    // Fenced code, in the transcript and in a document: the pre scrolls, on the head's 18px inset,
    // with the panel's own padding under it.
    // The document's fence takes the approved documents mockup's 16px inset instead.
    for (const pre of [".md-code pre", ".documents-rich-surface .md-code pre"]) {
      expect(inline(decl(pre, "margin")), pre).toBe(pre.startsWith(".documents") ? 16 : 18);
      expect(px(decl(pre, "padding").split(" ")[1]!), `${pre} pads its sides instead of insetting its box`).toBe(0);
    }
    expect(px(decl(".md-code", "padding-bottom"))).toBeGreaterThan(0);
    // A drawn block's values and its diagram, on the same inset over the block's foot padding.
    expect(inline(decl(".ui-block-scroll", "margin"))).toBe(18);
    expect(inline(decl(".ui-diagram", "margin"))).toBe(18);
    expect(px(decl(".ui-block", "padding-bottom"))).toBeGreaterThan(0);
    // A table: the card is rounded and tinted, the scroller inside it square and half the curve in.
    expect(decl(".md-table", "padding-block")).toBe("var(--md-table-inset)");
    expect(decl(".md-table", "--md-table-inset")).toBe(`calc(${decl(".md-table", "border-radius")} / 2)`);
    expect(decl(".md-table", "overflow")).toBe("hidden");
    // Its own bar's thumb may be rounded; the box that scrolls may not.
    const square = RULES.filter((r) => partsOf(r).some((sel) => /\.md-scroll(?![\w-])/.test(sel) && !sel.includes("::-webkit-scrollbar")) && /border-radius|background/.test(r.body));
    expect(square.map((r) => partsOf(r).join(", ")), "the table's scroller is rounded or filled again").toEqual([]);
    // A classic bar (12-05: "the scrollbars don't fit naturally") is thin, starts under the pinned
    // head and stops short of the curve at both ends.
    const bar = ":root:not([data-overlay-scrollbars]) .md-table .md-scroll::-webkit-scrollbar";
    expect(bodiesFor(bar).join(" ")).toContain("width: 8px; height: 8px");
    expect(bodiesFor(`${bar}-track:vertical`).join(" ")).toContain(`margin-block: ${decl(".md-table th", "height")} 0`);
    expect(bodiesFor(`${bar}-track:horizontal`).join(" ")).toContain("margin-inline: var(--md-table-inset)");
    // A drawn block's source while edited is the one bare pre: inset by a transparent border.
    expect(decl(".documents-rich-surface .ui-block-node-code", "border-width")).toBe("10px 12px");
    expect(decl(".documents-rich-surface .ui-block-node-code", "padding")).toBe("0");
  });

  /* The owner, 12-04 (08): heads read "Sess / ion" and "Top / ic", and the body sat one column to the
     right of its head. `.md` breaks words anywhere, which a table's columns then shrink to; and a rule
     drawn as a row's pseudo-element is laid out as one more cell. THE mutants: a head that wraps, a
     cell that may break inside a word, a short cell that wraps, or a row's rule back on `tr::before`. */
  it("a table's heads and cells never break inside a word, and its rows hold no pseudo-element", () => {
    expect(bodiesFor(".md-table th").join(" ")).toContain("white-space: nowrap");
    expect(bodiesFor(".md-table :is(th, td)").join(" ")).toContain("overflow-wrap: normal");
    for (const sel of [".md-table td:not([data-prose])", ".md-table td:not([data-prose]) > p", ".md-table .md-word"])
      expect(bodiesFor(sel).join(" "), sel).toContain("text-wrap-mode: nowrap");
    expect(bodiesFor(".md-table td[data-prose]").join(" ")).toContain("min-width: 24ch");
    const broken = RULES.filter((r) => partsOf(r).some((sel) => /\.md-table(?![\w-])/.test(sel)) && /word-break|overflow-wrap: (anywhere|break-word)/.test(r.body));
    expect(broken.map((r) => partsOf(r).join(", "))).toEqual([]);
    // The toolbar is a row of its own over the card (table-tools.test.tsx), so no head reserves room
    // for it and nothing lays it over the head. Mutant: the toolbar positioned back into the card.
    expect(bodiesFor(".md-table-tools").join(" ")).not.toMatch(/position: absolute/);
    expect(RULES.filter((r) => partsOf(r).some((sel) => /th:last-child/.test(sel) && sel.includes(".md-table"))).map((r) => partsOf(r).join(", "))).toEqual([]);
    const rowPseudo = RULES.filter((r) => partsOf(r).some((sel) => /\.md-table\b.*tr(:[\w-]+(\([^)]*\))?)*::?(before|after)/.test(sel)));
    expect(rowPseudo.map((r) => partsOf(r).join(", "))).toEqual([]);
  });

  /* The Documents column centres its direct children, and a table's is the frame `TableCard` builds
     round the card. THE mutants: the width rule aimed at the card, which holds the table to the prose's
     measure, or the `text-wrap` shorthand on a document's paragraphs, which wraps a head's words. */
  it("lets a document's table run past the measure with its head on one line", () => {
    expect(bodiesFor(".documents-editor .documents-rich-surface > .md-table-frame").join(" ")).toContain("width: fit-content");
    expect(bodiesFor(".documents-rich-surface p").join(" ")).not.toMatch(/text-wrap:/);
  });
});

describe("the prompter's mode label", () => {
  /** The pane width at or under which a label of this kind is hidden. */
  const yieldsAt = (mode: string) => {
    const m = css.match(new RegExp(`@container \\(max-width: (\\d+)px\\) \\{ \\.composer-mode-label\\[data-mode="${mode}"\\] \\{ display: none; \\} \\}`));
    expect(m, `no narrow rule for the ${mode} label`).not.toBeNull();
    return Number(m![1]);
  };

  it("gives way before the model's name does: the goal's word first, then Ask mode, then Plan", () => {
    // Measured on the built app (s4-mode-indicator/after/numbers.json): below these widths each word
    // would cut "Opus 5.5" where the row without it showed the whole name.
    expect(yieldsAt("goal")).toBeGreaterThan(yieldsAt("ask"));
    expect(yieldsAt("ask")).toBeGreaterThan(yieldsAt("plan"));
    expect(yieldsAt("plan")).toBeGreaterThanOrEqual(464);
  });

  it("is quieter than the chip beside it by weight, not by an ink under AA", () => {
    const body = bodiesFor(".composer-mode-label").join(" ");
    expect(body).toContain("font-weight: var(--t-weight-regular)");
    expect(body).not.toMatch(/color:|background/);
  });
});

it("draws a space's head icon and checkouts in tints that thin with the pane", () => {
  /* THE MUTANT: the head icon's tile off the space's own colour or no longer thinned with the pane.
     The pages themselves are mockup 20's cards (`.sf-*`), checkouts included. */
  // The head's icon stands in a tile of the rail's tint, the space's own colour, thinned with the pane.
  const tile = bodiesFor(".space-page-icon").join(" ");
  expect(tile).toContain("--tile-h: 36px");
  expect(tile).toContain("--space-icon-fill: color-mix(in srgb, color-mix(in srgb, var(--space-tint) var(--space-head-tint), transparent) var(--prompter-alpha), transparent)");
  expect(tile).toContain("background: var(--space-icon-fill)");
  expect(tile).not.toMatch(/box-shadow|border:/);
  expect(bodiesFor(":root[data-squircle] .space-page-icon").join(" ")).toContain("--sq-fill: var(--space-icon-fill)");
  expect(tokensCss).toContain("--space-tile-tint: 16%;");
  expect(tokensCss).toContain("--space-head-tint: 28%;");
  // One checkout a row, through the fold's own wrapper: a two-column grid folds after six, not three.
  expect(bodiesFor(".env-field .env-list").join(" ")).toContain("grid-template-columns: minmax(0, 1fr)");
});

describe("the quick chat panel", () => {
  it("puts a sheet opened in the panel over the card that fills it", () => {
    const z = (body: string) => zIndexOf(body, tokensCss);
    const card = Math.max(...bodiesFor(".quick-chat").map(z).filter(Number.isFinite));
    const sheet = Math.max(...bodiesFor(':root[data-surface="quick-chat"] .sheet-backdrop').map(z).filter(Number.isFinite));
    // THE MUTANT: the panel's sheet left at the window's 40, under the card's 70.
    expect(sheet).toBeGreaterThan(card);
  });
});

describe("an MCP row's server name", () => {
  it("draws its separator dot only when a summary follows it", () => {
    // A Realm simulator or browser row whose summary is empty ends at the server's name, and a dot
    // there separates it from nothing.
    const dots = [...css.matchAll(/([^{}]*\.tool-server[^{}]*::after)\s*\{/g)].map((m) => m[1]!.trim());
    expect(dots).toEqual([".tool-server:not(:last-child)::after"]);
  });
});

describe("the Schedule a task modal's fields", () => {
  it("round as every sheet field does, not as the card under them", () => {
    // THE MUTANT: the card's 20px radius on a 44px line, which draws a pill.
    for (const field of [".sched-modal-name", ".sched-modal-goal"]) {
      expect(bodiesFor(field).join(" "), field).toContain("border-radius: var(--r-ctl); corner-shape: var(--corner-sm)");
    }
  });
});

describe("the Connections column in the sidebar", () => {
  it("takes the column's inset alone, its rows 8px in like the other pages' rows", () => {
    // THE MUTANT: the rail's own 12px inside the column's 16px, a column half again as padded.
    expect(bodiesFor(".sb-page-nav > .cx-side").join(" ")).toContain("padding: 0");
    expect(bodiesFor(".sb-page-nav > .cx-side :is(.sb-row, .sb-label)").join(" ")).toContain("padding-inline: var(--sp-2)");
  });
});

describe("the Usage page at a narrow pane", () => {
  /* At a 430px pane the range pills hid "All spaces", the month's figure ran off its card, the chart's
     legend and Where it went's tabs and dollars ran past the card's edge. jsdom has no layout, so the
     reflow is held here: whenever the page's own column is short of its 720px measure, the heads
     wrap, the figures go two by two and the card pair stacks. Keyed to the pane instead, a pane
     between 640px and the column's full measure kept the wide grid and pushed the page sideways. The
     chart's own width is measured (SpendChart). */
  const NARROW = "@container usage (width < 720px)";
  it("answers to the page's column, a named container on the panel itself", () => {
    expect(bodiesFor(".sp-usage").join(" ")).toContain("container: usage / inline-size");
  });
  it("wraps its filter row always, and its card heads only when narrow", () => {
    expect(bodiesFor(".sp-usage .filters").join(" ")).toContain("flex-wrap: wrap");
    expect(blockAfter(NARROW)).toMatch(/\.sp-usage \.sp-chead \{[^}]*flex-wrap: wrap/);
    // Wide, a head that may wrap lets Where it went's card shrink to half and wrap its tabs.
    expect(bodiesFor(".sp-usage .sp-chead")[0]).not.toContain("flex-wrap");
  });
  it("stacks the figures two by two and the card pair into one column short of the full column", () => {
    const narrow = blockAfter(NARROW);
    expect(narrow).toMatch(/\.sp-usage \.sp-stats \{[^}]*grid-template-columns: repeat\(2, 1fr\)/);
    expect(narrow).toMatch(/\.sp-usage \.two \{[^}]*grid-template-columns: 1fr;/);
    // The wide layout is the base rule's, untouched: four figures and two cards side by side.
    expect(bodiesFor(".sp-stats").join(" ")).toContain("grid-template-columns: repeat(4, 1fr)");
    expect(bodiesFor(".sp-usage .two")[0]).toContain("grid-template-columns: 1fr 1fr");
  });
});

describe("hover", () => {
  /* Hover is a plain lighten: the fill steps up the ink ladder and nothing else changes. The top strip's
     buttons, a tab's ×, the device chip and the prompter's + and mic all took the control's raised edge
     under the pointer, which read as a button turning 3D (the owner, 12-05: "a plain semi-transparent
     highlight… like the model switcher"). Pressed and chosen icon toggles answer the same way. */
  const HOVER = /:hover|\.hover(?![\w-])|\[data-hover\]/;
  const EDGE = /(?:^|;)\s*(box-shadow|outline(?:-[a-z]+)?|border(?!-[a-z-]*radius)(?:-[a-z-]+)?)\s*:\s*([^;]+)/g;
  /** Each is an edge that is not a control's raised look, with the reason it stays. */
  const ALLOWED = new Map([
    [".quick-chat:hover", "a floating window's own edge, lit to say it can be taken hold of; not a control"],
    [".cxr:hover .sdot", "the status dot's cut-out ring, recoloured to the hovered row's ground so it stays a cut-out"],
    [".sim-ax-box:hover", "the simulator inspector's outline over an on-screen element, which is the element's box itself"],
  ]);

  it("never raises, rings or borders anything under the pointer", () => {
    const offenders = RULES.flatMap((r) => {
      const edges = [...`;${r.body}`.matchAll(EDGE)].filter((m) => m[2]!.trim() !== "none").map((m) => m[1]);
      if (!edges.length) return [];
      return partsOf(r).filter((sel) => HOVER.test(sel) && !ALLOWED.has(sel)).map((sel) => `${sel} → ${edges.join(", ")}`);
    });
    expect(offenders).toEqual([]);
  });

  it("keeps its allowlist to rules that exist and still need it", () => {
    for (const sel of ALLOWED.keys()) {
      const bodies = bodiesFor(sel).join(" ");
      expect(bodies, sel).toMatch(/box-shadow|border/);
    }
  });

  it("lights the ghost controls the owner named with the fill alone", () => {
    const named = [
      ".icon-btn:hover",
      ".ap-btn.ghost:hover",
      ".library-items .library-row-more:hover",
      ".media-viewer-target:is(:hover, [data-hover])",
      ".tool-open-changes:hover",
    ];
    // The library's fill is the same rung on the library's own ink.
    for (const sel of named) expect(bodiesFor(sel).join(" "), sel).toMatch(/^background: var\(--(library-)?fill-2\);$/);
    // The prompter's chips, the + and the mic: the same fill, and no raised edge while pointed at or open.
    const chips = RULES.filter((r) => partsOf(r).some((sel) => sel.includes(".composer-attach") && sel.includes(":hover")));
    expect(chips.length).toBeGreaterThan(0);
    for (const r of chips) expect(r.body).not.toContain("box-shadow");
    // A tab's × had no fill under the pointer at all, only a darker glyph.
    expect(bodiesFor(":is(.pane-tab-close, .documents-tab-close, .tabs-list-close)::before").join(" ")).toContain("background: var(--fill-2)");
    expect(bodiesFor(":is(.pane-tab-close, .documents-tab-close, .tabs-list-close):hover::before").join(" ")).toContain("opacity: 1");
  });

  /* A pull request's checks (PrChecks.tsx) are list rows: lit a step under the pointer and nothing else,
     with every state's glyph, the running loader included, in one fixed slot so the names line up.
     THE MUTANTS: a ring or a lift on the hovered row; the slot's width dropped, so the loader's row
     starts its name off the column the icons' rows start theirs on. */
  it("lights a check row with the fill alone, its glyph in one slot whatever the state", () => {
    expect(bodiesFor(".cr-check:hover")).toEqual(["background: var(--fill-2);"]);
    const slot = bodiesFor(".cr-check-mark").join(" ");
    expect(slot).toContain("flex: none");
    expect(slot).toContain("width: 14px; height: 14px");
    expect(bodiesFor(".cr-check-time").join(" ")).toContain("font-variant-numeric: tabular-nums");
  });

  it("lights a pressed or chosen icon toggle with a fill alone", () => {
    /* The side panel's toggle at the window's top right is `.icon-btn[data-on]`, and it stood raised (a
       dark rim, a lit top and a short fall) beside the session toggle drawn flat (the release captain,
       12-05, on the top strip's shots). Every icon and ghost toggle's on or pressed state is one fill. */
    const STATES = [
      '.icon-btn[aria-pressed="true"]',
      ".icon-btn[data-on]",
      '.btn.ghost:is(.on, [aria-pressed="true"])',
      '.btn.icon:not(.primary, .danger, .ghost):is(.on, [aria-pressed="true"], [data-pressed]):not(:disabled)',
      ".subagent-ghost:is([data-pressed], :active:focus-visible)",
      ".sf-btn.secondary.icon:is([data-pressed], :active:focus-visible)",
      ":is(.onboarding-shell, .onboarding-ready-shell, .onboarding-sheet) .ob-btn.icon.secondary.on",
    ];
    for (const sel of STATES) {
      const rules = RULES.filter((r) => partsOf(r).includes(sel));
      expect(rules.length, sel).toBeGreaterThan(0);
      for (const r of rules) {
        const edges = [...`;${r.body}`.matchAll(EDGE)].filter((m) => m[2]!.trim() !== "none").map((m) => m[1]);
        expect(edges, sel).toEqual([]);
        expect(r.body, sel).toMatch(/(?:background|--fill): var\(--fill-[23]\)/);
      }
    }
    // Nothing more specific gives the window's toggles back an edge.
    const trail = RULES.filter((r) => partsOf(r).some((sel) => sel.includes(".window-trail") && sel.includes(".icon-btn")));
    for (const r of trail) expect(r.body).not.toMatch(/box-shadow:\s*(?!none)/);
  });

  it("lays a chosen segment, an on chip or a pressed pill flat, as a fill with nothing round it", () => {
    /* Segmented pills, the Settings filter chips and the other chosen pills kept the raised edge after
       hover went flat: a ring, a lit top and a short fall (the owner, 12-05: "smooth raised pills").
       THE MUTANT: any one of them given a box-shadow, border or outline back, or a painted ring or lit
       top under the squircle. */
    const CHOSEN = [
      ".seg-opt[data-selected]",
      ".settings-tabs > .settings-tab[data-selected]",
      ":is(.sp-seg, .sf-seg) > label[data-on]",
      ".sp-chip.on",
      ".mp-seg-opt[aria-pressed=\"true\"]",
      ".ap-seg > button.on",
      ".media-viewer-version[data-on]",
      ".documents-modes button[aria-pressed=\"true\"]",
      ":is(.libpage, .docs-lib) .library-view > button.on",
      ".chip-filter[aria-pressed=\"true\"]",
    ];
    for (const sel of CHOSEN) {
      const rules = RULES.filter((r) => partsOf(r).some((part) => part === sel || part.includes(sel)));
      expect(rules.length, sel).toBeGreaterThan(0);
      expect(rules.some((r) => /(?:^|;)\s*(?:background|--seg-chosen|--sq-fill): var\(--(?:library-)?fill-[23]\)/.test(`;${r.body}`)), sel).toBe(true);
      for (const r of rules) {
        const edges = [...`;${r.body}`.matchAll(EDGE)].filter((m) => m[2]!.trim() !== "none").map((m) => m[1]);
        expect(edges, `${sel} in ${r.selectors.join(", ")}`).toEqual([]);
        expect(r.body, sel).not.toMatch(/--sq-(?:ring|light):/);
      }
    }
    // The sweep: no chosen, on or pressed pill anywhere states a raised edge.
    const RAISED = /var\(--(?:library-)?shadow-control\)|var\(--control-(?:ring|light|drop)\)/;
    const STATE = /\[data-selected\]|\[data-on\]|\[data-pressed\]|\[aria-pressed="true"\]|\.on(?![\w-])/;
    const lifted = RULES.flatMap((r) => (RAISED.test(r.body) ? partsOf(r).filter((sel) => STATE.test(sel)) : []));
    expect(lifted).toEqual([]);
  });

  it("separates a switch's knob by its own soft fall, with no ring or lit top", () => {
    // White on the light face's off track is too small a step to read alone, so the knob keeps the
    // softest lift there is. THE MUTANT: a ring or an inset highlight added to it.
    const knob = bodiesFor(".switch::after").join(" ");
    expect(knob).toContain("box-shadow: var(--shadow-knob)");
    for (const r of RULES.filter((x) => partsOf(x).some((sel) => /\.switch\b.*::after/.test(sel)))) {
      expect(r.body).not.toMatch(/border(?!-radius)|outline|--shadow-knob-edge|inset/);
    }
  });

  it("does not grow a button under the pointer", () => {
    // A press is a fill, not a size (§ Controls); the video's play button scaled up on hover.
    expect(bodiesFor(".media-play:hover").join(" ")).not.toContain("transform");
  });
});

describe("the fast-mode bolt", () => {
  it("sits still: no rule animates it, on the chip or in the picker", () => {
    // The bolt flickered forever (a 1.1s opacity blink), which read as a fault. THE MUTANT: an
    // `animation` put back on `.bolt` or `.bolt.rb`.
    for (const selector of [".bolt", ".bolt.rb"]) {
      for (const body of bodiesFor(selector)) expect(body).not.toMatch(/animation/);
    }
  });
});

describe("selectors Chrome restyles the whole window for", () => {
  /* THE mutant (#1130): one `…:has(> .hero-backdrop) … .composer-input::placeholder` rule. Chrome
     answers a :has() that reaches a ::placeholder by restyling every element in the window after any
     change to the DOM, anywhere; a PDF putting a page's text in on each step of a scroll dropped a
     frame in every twenty. */
  it("no :has() rule reaches a ::placeholder", () => {
    const selectors = [...css.matchAll(/([^{}]+)\{/g)].flatMap((m) => {
      const out: string[] = [];
      let depth = 0, from = 0;
      const list = m[1]!;
      for (let i = 0; i < list.length; i++) {
        if (list[i] === "(") depth++;
        else if (list[i] === ")") depth--;
        else if (list[i] === "," && depth === 0) { out.push(list.slice(from, i).trim()); from = i + 1; }
      }
      out.push(list.slice(from).trim());
      return out;
    });
    expect(selectors.filter((s) => s.includes(":has(") && s.includes("::placeholder"))).toEqual([]);
  });

  /* THE mutant: `.cr-review-run:disabled[aria-busy="true"] > *`. Chrome cannot name what a trailing `*`
     matches, so any element whose `aria-busy` changes has everything inside it restyled; choosing a
     sort in a Library of 2,000 files restyled every tile, half a second and more. */
  it("no aria-busy rule ends in a bare *", () => {
    const selectors = RULES.flatMap((r) => r.selectors);
    expect(selectors.some((s) => s.includes("[aria-busy"))).toBe(true);
    expect(selectors.filter((s) => /\[aria-busy.*[\s>+~]\*$/.test(s))).toEqual([]);
  });
});

describe("the approval card", () => {
  it("keeps Allow always's pills on one line, the prefix cut short from its left, the track's inset its gap", () => {
    // THE MUTANTS: a pill let wrap (no nowrap), the prefix centred or growing past the card (no
    // min-width: 0, no ellipsis), "This command" squeezed (flex back on it), or the gap between pills
    // wider than the track's inset round them (the nested gap, 4px against 2px before).
    const track = bodiesFor(".ap-seg").join(" ");
    expect(track).toContain("gap: var(--sp-0-5)");
    expect(track).toContain("padding: var(--seg-pad)");
    expect(/--sp-0-5:\s*([^;]+);/.exec(tokensCss)?.[1]).toBe(/--seg-pad:\s*([^;]+);/.exec(tokensCss)?.[1]);
    expect(track).toContain("max-width: 100%");
    const pill = bodiesFor(".ap-seg > button").join(" ");
    expect(pill).toContain("white-space: nowrap");
    expect(pill).toContain("flex: none");
    const prefix = bodiesFor('.ap-seg > button[data-scope="prefix"]').join(" ");
    expect(prefix).toContain("flex: 1 1 0");
    expect(prefix).toContain("justify-content: flex-start");
    const code = bodiesFor(".ap-seg > button > code").join(" ");
    for (const d of ["min-width: 0", "overflow: hidden", "text-overflow: ellipsis", "text-align: left"]) expect(code, d).toContain(d);
    // In the 280px card the prefix would keep a letter or two: it takes a row of its own instead.
    expect(bodiesFor(".ap-scope").join(" ")).toContain("container-type: inline-size");
    expect(blockAfter("@container (width < 320px)")).toMatch(/\.ap-seg\[data-prefix\] > button\[data-scope="prefix"\] \{[^}]*order: 1; flex-basis: 100%/);
  });

  it("stands the card on an opaque ground", () => {
    // THE MUTANT: the card on a see-through mix, so the transcript reads through it.
    const grounds = [...bodiesFor(".ap-card"), ...bodiesFor(':root[data-mode="dark"] .ap-card')]
      .flatMap((b) => [...b.matchAll(/(?:^|;)\s*background:\s*([^;]+)/g)].map((m) => m[1]!.trim()));
    expect(grounds).toEqual(["var(--canvas)", "color-mix(in oklab, var(--canvas), white 4%)"]);
  });
});

describe("a space's tile", () => {
  it("is one rule: the sidebar's tile at the size its surface asks for, with no fill of its own", () => {
    // THE MUTANTS: a fixed size, the picker's 44px corner, a raw white glyph, or a fill under a picture.
    const tile = bodiesFor(".space-tile-mark").join(" ");
    for (const d of ["width: var(--space-tile-size)", "height: var(--space-tile-size)", "color: var(--on-media)",
      "border-radius: var(--r-xs)", "corner-shape: superellipse(var(--sq-k))"]) expect(tile, d).toContain(d);
    expect(tile).not.toMatch(/(?:^|;)\s*background/);
    expect(bodiesFor('.space-tile-mark[data-rung="sm"]').join(" ")).toBe("border-radius: var(--sq-sm);");
    expect(bodiesFor('.space-tile-mark[data-rung="md"]').join(" ")).toBe("border-radius: var(--sq-md);");
  });

  it("is drawn by no surface's own rule, and the icon picker's 44px tile reaches no small tile", () => {
    // THE MUTANTS: a surface sizing, cornering or filling a space tile again (`.spc .space-tile`,
    // `.ap-head .space-tile`, `.composer-space-mark`, ...), or the picker's `.space-tile` back on one.
    const own = /^\.space-tile-mark(?:\[data-rung="(?:sm|md)"\])?$/;
    const picker = /^(?:\.new-space )?(?:\.space-identity )?\.space-tile(?![\w-])/;
    const strays = RULES.flatMap((r) => r.selectors).filter((sel) =>
      (/\.space-tile-mark\b/.test(sel) && !own.test(sel)) || (/\.space-tile(?![\w-])/.test(sel) && !picker.test(sel)));
    expect(strays).toEqual([]);
    for (const gone of [".spc .space-tile", ".ap-head .space-tile", ".composer-space-mark", ".rail-space-tile", ".media-viewer-crumb-tile"]) {
      expect(RULES.some((r) => r.selectors.includes(gone)), gone).toBe(false);
    }
  });
});

describe("a turn's shelf", () => {
  it("breaks a long name anywhere inside its two lines", () => {
    const name = bodiesFor(".fc.icon .nm").join(" ");
    expect(name).toContain("overflow-wrap: anywhere");
    expect(name).toContain("-webkit-line-clamp: 2");
  });

  it("draws one ring on an open picture that has the focus: the focus ring", () => {
    expect(bodiesFor(".fc.icon.open[data-picture] .sq").join(" ")).toContain("outline: var(--outline-focus)");
    expect(bodiesFor(".fc.icon.open[data-picture] .fc-open:focus-visible .sq").join(" ")).toContain("outline: none");
  });
});

describe("the Running tray", () => {
  const tokenPx = (name: string): number => {
    const v = tokensCss.match(new RegExp(`${name}:\\s*([^;]+);`))?.[1]?.trim() ?? "";
    const alias = /^var\((--[\w-]+)\)$/.exec(v)?.[1];
    return alias ? tokenPx(alias) : Number(/^([\d.]+)px$/.exec(v)?.[1] ?? NaN);
  };

  it("puts every corner on a rung its box can take, concentric with the card", () => {
    // THE MUTANTS: a row, a space, "+N more" or Stop back on its --sq-* radius, which clamps on a box
    // shorter than twice it; the folded tray, its head or a snap target back on a capsule; the open card
    // off the menus' corner.
    const squircle = (rung: string) => `border-radius: var(--sq-${rung}); corner-shape: superellipse(var(--sq-k))`;
    const parts = [[".running-tray-row", "md", 40], [".running-tray-space", "md", tokenPx("--h-md")],
      [".running-tray-more", "md", tokenPx("--h-md")], [".running-tray-stop", "sm", tokenPx("--h-sm")]] as const;
    for (const [sel, rung, height] of parts) {
      expect(bodiesFor(sel).join(" "), sel).toContain(`border-radius: var(--r-${rung}); corner-shape: var(--corner-${rung})`);
      expect(2 * tokenPx(`--r-${rung}`), sel).toBeLessThanOrEqual(height);
    }
    // Folded, the tray is one 36px head and the padding above and below it: a tall field, on its corner.
    const folded = 36 + 2 * tokenPx("--sp-1");
    expect(folded).toBe(tokenPx("--h-lg"));
    for (const sel of [".running-tray", ".running-tray-target"])
      expect(bodiesFor(sel).join(" "), sel).toContain(squircle("md"));
    // The head's corner is the tray's less the padding round it, folded and open.
    expect(bodiesFor(".running-tray-head").join(" ")).toContain(squircle("sm"));
    expect(tokenPx("--r-md") - tokenPx("--sp-1")).toBe(tokenPx("--r-sm"));
    for (const sel of [".running-tray[data-open]", ".popover"]) expect(bodiesFor(sel).join(" "), sel).toContain(squircle("lg"));
    expect(bodiesFor(".running-tray[data-open] .running-tray-head").join(" ")).toContain("border-radius: var(--r-md); corner-shape: var(--corner-md)");
    expect(tokenPx("--r-panel") - tokenPx("--sp-1-5")).toBe(tokenPx("--r-md"));
  });

  it("draws a row's focus ring inside it, where the scrolling list can't clip it", () => {
    expect(css).toContain(":is(.running-tray-open, .running-tray-more):focus-visible { outline: var(--outline-focus); outline-offset: calc(-1 * var(--focus-width)); }");
  });

  it("keeps its resize grip's press box on the corner and its dots inside the card's curve and clear of a folded count", () => {
    // THE MUTANTS: the press box moved in off the corner, one place's dots left out, the dots back on the
    // corner (inset 5px), or pushed in onto a folded space's count.
    const grip = bodiesFor(".running-tray-resize").join(" ");
    const dotsX = Number(/--tray-dots-x:\s*([\d.]+)px/.exec(grip)?.[1]);
    const dotsY = Number(/--tray-dots-y:\s*([\d.]+)px/.exec(grip)?.[1]);
    const field = bodiesFor(".running-tray-resize::before").join(" ");
    expect(field).toContain("width: 8px; height: 8px");
    const [, solid, edge, pitch] = /radial-gradient\(circle, var\(--ink-3\) ([\d.]+)px, transparent ([\d.]+)px\) 0 0 \/ ([\d.]+)px \3px/.exec(field) ?? [];
    expect([solid, edge, pitch]).toEqual(["1", "1.25", "4"]);
    const dot = Number(edge), step = Number(pitch);
    const sides = { br: ["inline-start", "block-start"], bl: ["inline-end", "block-start"], tr: ["inline-start", "block-end"],
      tl: ["inline-end", "block-end"], dock: ["inline-end", "block-start"] };
    const box = -2;
    for (const [place, [inline, block]] of Object.entries(sides)) {
      const body = bodiesFor(`.running-tray[data-place="${place}"] .running-tray-resize`).join(" ");
      expect(body, place).toContain(`inset-${inline}: ${box}px; inset-${block}: ${box}px`);
      const dots = bodiesFor(`.running-tray[data-place="${place}"] .running-tray-resize::before`).join(" ");
      expect(dots, place).toContain(`inset-${inline}: var(--tray-dots-x); inset-${block}: var(--tray-dots-y)`);
    }
    // Each dot's centre, in from the card's side and its end: the box's inset, the field's, half a cell.
    const near = [box + dotsX + step / 2, box + dotsY + step / 2] as const;
    const centres = [0, step].flatMap((dx) => [0, step].map((dy) => [near[0] + dx, near[1] + dy] as const));
    // The open card's corner, superellipse(K) being |x|^n + |y|^n = 1 with n = 2^K, then its straight sides.
    expect(bodiesFor(".running-tray[data-open]").join(" ")).toContain("border-radius: var(--sq-lg); corner-shape: superellipse(var(--sq-k))");
    const [, rung, factor] = /--sq-lg:\s*calc\(var\((--[\w-]+)\) \* ([\d.]+)\)/.exec(tokensCss) ?? [];
    const r = tokenPx(rung ?? "--none") * Number(factor);
    const n = 2 ** Number(/--sq-k:\s*([\d.]+);/.exec(tokensCss)?.[1]);
    const curve = Array.from({ length: 2001 }, (_, i) => {
      const t = (i / 2000) * (Math.PI / 2);
      return [r - r * Math.cos(t) ** (2 / n), r - r * Math.sin(t) ** (2 / n)] as const;
    });
    const toCard = ([x, y]: readonly [number, number]) => Math.min(x, y, ...curve.map(([cx, cy]) => Math.hypot(cx - x, cy - y)));
    expect(Math.min(...centres.map(toCard)) - dot).toBeGreaterThanOrEqual(1.5);
    // A folded space's count ends where its head's padding and the card's begin.
    const pad = /padding:\s*var\(--sp-1\) var\((--[\w-]+)\)/.exec(bodiesFor(".running-tray").join(" "))?.[1] ?? "--none";
    const headEnd = /padding:\s*0 var\((--[\w-]+)\) 0/.exec(bodiesFor(".running-tray-space-head").join(" "))?.[1] ?? "--none";
    const count = tokenPx(pad) + tokenPx(headEnd);
    expect(count - (near[0] + step + dot)).toBeGreaterThanOrEqual(2);
  });
});

describe("the session pane's top over its wall", () => {
  it("is the canvas through the depth the transcript dissolves in, and the wall by twice that", () => {
    // Mutants: the wash gone (the wall's dots run up to the pane bar and the last line dissolves into
    // them), a plain fade from the top (the blurred line lies on dots again, only fainter), a depth
    // other than the dissolve's (dots under the dissolving text, or an edge where one ends before the
    // other), or the rule without [data-drawn] (a solid strip over the see-through sheet when the wall
    // could not draw).
    const wash = bodiesFor("canvas.hero-backdrop[data-wall][data-drawn] ~ .transcript-wrap").join(" ");
    expect(wash).toContain("background: linear-gradient(var(--canvas) var(--fade-top-h),");
    expect(wash).toMatch(/, transparent calc\(var\(--fade-top-h\) \* 2\)\);?$/);
    expect(bodiesFor('[data-dissolve~="start"]').join(" ")).toContain("--dissolve-top: var(--fade-top-h");
  });
});

describe("voice mode", () => {
  it("is a card on a solid fill with a hairline edge, and no shadow, blur or see-through ground", () => {
    const card = bodiesFor(".voice-card").join(" ");
    const painted = bodiesFor(":root[data-squircle] .voice-card").join(" ");
    // THE MUTANTS: an alpha fill (the dither reads through it), a lift, a blur, or no edge at all.
    expect(card).toContain("background: var(--fill-1-solid)");
    expect(painted).toContain("--sq-fill: var(--fill-1-solid)");
    expect(card).toContain("border: var(--hairline-w) solid var(--line)");
    expect(painted).toContain("--sq-ring: var(--line); --sq-ring-w: var(--hairline-w)");
    expect(painted).toContain("background: paint(rl-squircle)");
    expect(painted).toContain("--sq-radius-top: var(--r-squircle-card)");
    for (const rule of RULES.filter((r) => r.selectors.some((sel) => sel.includes(".voice-card")))) {
      expect(rule.body, rule.selectors.join(", ")).not.toMatch(/box-shadow|backdrop-filter|filter:|opacity: 0\.[0-9]+; background|transparent/);
    }
  });

  it("stands in its pane's top right, over the transcript and never as a window of its own", () => {
    const card = bodiesFor(".voice-card").join(" ");
    expect(card).toContain("position: absolute; top: var(--sp-3); right: var(--sp-3)");
    expect(card).not.toMatch(/inset: 0/);
  });

  it("holds its caption box to three lines, so the controls never move under the pointer", () => {
    expect(bodiesFor(".voice-card-captions").join(" ")).toContain("height: calc(3 * var(--t-small-line) + 2 * var(--sp-1))");
  });

  it("lightens a key under the pointer and nothing else, and keeps a muted key's fill", () => {
    // THE MUTANT: the hover fill reaches the muted key, and its canvas-coloured glyph vanishes into it.
    const hover = bodiesFor('.voice-card-key:hover:not(:disabled, [aria-pressed="true"], [data-held])').join(" ");
    expect(hover).toBe("background: var(--fill-3);");
  });

  it("holds the speaking mark still in a quiet window", () => {
    expect(css).toMatch(/:root:is\(\[data-quiet="always"\], \[data-quiet="unfocused"\]\) \.voice-card-speaking > i \{ animation-play-state: paused; \}/);
  });
});

describe("tab strip dividers", () => {
  it("get room from the tab pills beside them", () => {
    // Mutants: the margin dropped from either rule puts the hairline 4px from a pill again.
    expect(bodiesFor(".documents-tabs-divider").join(" ")).toContain("margin: 0 var(--sp-1);");
    expect(bodiesFor(".pane-tabs-divider").join(" ")).toContain("margin-left: var(--sp-1);");
  });
});
