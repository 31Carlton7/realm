import { contrast, css, emitted, hexToOklch, luminance, parseOklch, type Oklch, type SyntaxSeed, type ThemeSeed } from "@realm/contracts";

export type { SyntaxSeed, ThemeSeed } from "@realm/contracts";
import type { Mode } from "./theme";
import { accentFill } from "./accent-fill";
import { accentProperties, neutralOverlays, paletteContrast, stackedContrast } from "./palette-colours";
import { CODEX_EXTRA_VARS, CODEX_LIGHT_SEED, deriveCodex } from "./codex-theme";
import { ABSOLUTELY_DARK_SEED, ABSOLUTELY_LIGHT_SEED } from "./absolutely-theme";

/** Custom themes.
 *
 *  Realm already had one colour axis — light / dark / system — and a theme is a SECOND axis, not a
 *  replacement for it. `themePref` still says which mode the user wants; a theme says what the
 *  palette looks like in that mode. The two compose through `paletteFor`, over a SLOT PER FACE: the
 *  light window reads the light slot and the dark window the dark one, so neither axis has to
 *  overrule the other. That is why themes carry `dark`/`light` as nullable seeds rather than a single
 *  palette and a boolean — "Monokai has no light variant" is a fact about the theme, and it is what
 *  keeps Monokai out of the light row rather than something the light row has to cope with.
 *
 *  `realm` is the palette in theme/tokens.css and states NO seeds. Selecting it means writing no
 *  overrides at all, so the default experience is byte-for-byte the static CSS it has always been —
 *  the theme mechanism cannot regress the theme nobody chose. */

/** Every hue below is the value its upstream PUBLISHES, not a value tuned to clear Realm's floors.
 *  It can be, because `lift` corrects a stated hue along lightness until it clears — and refuses to
 *  move it further than `LIFT_BUDGET`, which is what makes "vendored" mean something. Hand-brightening
 *  a seed to clear the floor routes around that guarantee: it clears silently, at whatever distance
 *  from the published colour it took, and the budget never gets to object. The one seed here that
 *  upstream's own value cannot carry is named where it is written. */
export type ThemeDef = {
  name: ThemeName;
  label: string;
  /** Provenance for a vendored palette: upstream, licence, holder. Null only for `realm`, which is
   *  not vendored from anywhere. */
  credit: string | null;
  /** One line for the picker — what the theme IS, not an advertisement for it. */
  blurb: string;
  dark: ThemeSeed | null;
  light: ThemeSeed | null;
  /** A palette that brings its OWN derivation from seed to tokens, instead of Realm's ramp. Only for
   *  a theme whose upstream defines its palette as a function of a few colours — Codex — where
   *  Realm's ramp on the same seed would draw a different app. It still receives the seed with the
   *  user's edits merged in, so the picker's colour fields keep working. */
  derive?: Derivation;
};

/** Seed → tokens. Fills every name in `THEME_VARS`, and may fill names in `THEME_EXTRA_VARS`. */
export type Derivation = (seed: ThemeSeed, mode: Mode, contrastLevel: number) => Record<string, string>;

/** The vendored palettes, named. */
export type BuiltinThemeName = "realm" | "codex" | "absolutely" | "one" | "monokai" | "dracula" | "nord" | "solarized" | "gruvbox"
  | "catppuccin" | "github" | "rosepine" | "quiet" | "phosphor";

/** A palette's id. The union is kept for the autocomplete and the exhaustiveness it buys on the
 *  vendored set, and widened to any string because an IMPORTED theme's id is whatever its file was
 *  called — see `setCustomThemes`. `isThemeName` is what actually decides whether one resolves. */
export type ThemeName = BuiltinThemeName | (string & {});

/* ── how a seed becomes a palette ──────────────────────────────────────────────
 * Every constant below was MEASURED off the shipped palette in theme/tokens.css, so a derived theme
 * reproduces the shape of a ramp the design already validated instead of inventing a new one. Both
 * modes keep ONE depth order — the page (sidebar, wells) under the canvas, the surface (cards,
 * floating things) over it — because a light ramp that sank its canvas below the page drew the
 * sidebar as the brightest thing in the window and every well as a bright patch. Dark climbs away
 * from a dark page and gains a little chroma as it climbs; light climbs from a grey page to white
 * paper and sheds the page's tint as it goes. Changing a number here retunes every theme at once, which is the point — there is no
 * per-theme surface ladder to drift. */
type SurfaceStep = "canvas" | "surface" | "inset" | "hover" | "hover-2" | "field";

type Ramp = {
  /** Where the seed's `bg` sits on the ladder: `--page` is the seed moved by this. Zero in dark,
   *  where a theme's background IS its window ground. A step below in light, where a theme's
   *  background is its PAPER — the editor ground its text was chosen against — and the window ground
   *  (sidebar, wells) sits a shade under it. Anchoring light on the page instead left no room above a
   *  white background: canvas, cards and sidebar all collapsed onto white. */
  page: { l: number; c: number };
  /** The lightest the paper may be. A light theme's cards sit ABOVE its paper, so a white background
   *  is taken down to this — exactly where the old sinking ramp put it — leaving the cards somewhere
   *  to go, and the decorative wash (tokens.css, `--grain-wash-l`) the margin above every paper it
   *  needs to only ever lighten it. A paper already under this is the seed exactly. */
  paperMax: number;
  /** Lightness offsets from `bg`, in OKLCH L. */
  surfaces: Record<SurfaceStep, number>;
  /** Chroma offsets for the same steps, ADDED rather than multiplied. The shipped dark ramp gains
   *  0.002–0.003 of chroma as it climbs, off a ground whose own chroma is 0.004; expressed as a
   *  multiplier that reads as ×1.75, which on a ground with real chroma of its own (Solarized's
   *  0.05) would be a hue shift rather than the faint warming the ramp actually does. */
  chroma: Partial<Record<SurfaceStep, number>>;
  /** How far `--ink-2` and `--ink-3` sit below `--ink`, as an exponent on the ink's own contrast
   *  against the ground it has to survive: contrast(ink-2) = contrast(ink) ** ink2. Measured off the
   *  shipped ramp, and an exponent rather than a lightness fraction because the shipped palette's
   *  span (near-white ink over a near-black page) is far wider than any of these themes': copying
   *  its LIGHTNESS fractions onto a ground half as dark collapses the ramp to nothing, while
   *  copying its CONTRAST structure reproduces what the ramp is for. */
  ink2: number;
  ink3: number;
  /** The tooltip chip, which is the one surface that does not sit on the ladder. Dark mode recesses
   *  it below the page and writes the theme's own ink on it; light mode INVERTS it into a dark chip
   *  with light text — a different construction, not different numbers, which is why this is a
   *  function and not two more rows of the table above. Written as rows, whichever mode did not need
   *  a given entry would carry a zero nothing ever reads. */
  tooltip: (p: { bg: Oklch; ink: Oklch; ink2: Oklch }) => Record<"bg" | "fg" | "muted" | "border", Oklch>;
  /** `--accent-ink` (links, accent text on a surface): a step from the accent towards the ink, with
   *  its chroma pulled back so a hyperlink is not louder than the button it sits beside. */
  accentInk: { step: number; chroma: number };
  /** The wash behind a chip. Dark tints are the hue at 15% over whatever surface it lands on; light
   *  tints are the hue at PAPER lightness with its chroma cut to a tenth, because alpha over a
   *  near-white ground washes out to nothing. Both are the mean of the four the shipped palette
   *  states (its own spread is 14–16% dark, L .956–.964 light), rather than four seeds per theme for
   *  a difference no one can see. */
  tint: { alpha: number } | { lightness: number; chroma: number };
  /** Chart ground clamp — see `--chart-surface` below. */
  chartL: { min: number; max: number };
};

const DARK: Ramp = {
  page: { l: 0, c: 0 },
  paperMax: 1,
  surfaces: { canvas: 0.022, surface: 0.051, inset: 0.034, hover: 0.08, "hover-2": 0.109, field: 0.084 },
  chroma: { surface: 0.002, hover: 0.002, "hover-2": 0.003, field: 0.002 },
  ink2: 0.7,
  ink3: 0.427,
  tooltip: ({ bg, ink, ink2 }) => ({ bg: step(bg, -0.027), fg: ink, muted: ink2, border: step(bg, 0.099, 0.002) }),
  accentInk: { step: 0.38, chroma: 0.65 },
  tint: { alpha: 0.15 },
  chartL: { min: 0, max: 0.245 },
};

const LIGHT: Ramp = {
  // Codex-light: near-white neutral paper with the frame one quiet step under it. The paper cap was
  // 0.976 and the frame 0.024 below, which on a translucent window over any wallpaper read as a grey
  // app; Codex's canvas measures 0.985 and its sidebar 0.976. A white paper still leaves cards a step
  // (to 1), and the floors below re-derive every ink tier against the lighter ground.
  page: { l: -0.017, c: 0.002 },
  paperMax: 0.986,
  surfaces: { canvas: 0, surface: 0.028, inset: 0.013, hover: -0.014, "hover-2": -0.047, field: -0.01 },
  chroma: { surface: -0.002, hover: 0.001, "hover-2": 0.002 },
  ink2: 0.689,
  ink3: 0.576,
  // The inversion: the chip is built off the INK, and the light text on it is the page.
  tooltip: ({ bg, ink }) => ({
    bg: step(ink, 0.025, 0.002), fg: step(bg, -0.009),
    muted: { l: 0.731, c: ink.c, h: ink.h }, border: step(ink, 0.109, 0.001),
  }),
  accentInk: { step: 0.219, chroma: 0.95 },
  tint: { lightness: 0.959, chroma: 0.105 },
  chartL: { min: 0.97, max: 1 },
};


/** The hue a theme with no yellow of its own takes its yellow at. */
const YELLOW_HUE = 90;

/** The contrast every derived colour is held to, and the roles they belong to. These are WCAG
 *  numbers, not Realm's: the shipped palette clears all of them with room — every tier, `--ink-3`
 *  included, now clears 4.5:1 on every ground in both modes — and holding a vendored palette to
 *  Realm's headroom instead would mean repainting it into something that is no longer that palette.
 *  `ink3` stays low for exactly that reason: it was set when Realm's own light hint tier measured
 *  2.43:1, which it no longer does, but a vendored palette's hint colour is that palette's, and the
 *  ramp's exponent lifts a derived hint tier far above this floor wherever the seed allows. */
export const CONTRAST_FLOOR = {
  /** Primary UI text on every ground it lands on. WCAG AA for body copy. */
  ink: 4.5,
  /** The secondary tier (`--rl-text-dim`): labels, metadata, the dim half of a row. AA large. An
   *  imported theme's is held to `ink` instead (`IMPORTED_INK2_FLOOR`). */
  ink2: 3,
  /** Hints, placeholders, timestamps. */
  ink3: 2.4,
  /** Accent and the three semantic hues, on the card ground they are drawn against. */
  chrome: 2.9,
  /** Every syntax colour, on the code card. */
  syntax: 2.7,
  /** Accent TEXT — links, an accent label on a card — which is body text and is held to AA. */
  accentInk: 4.5,
  /** The label written on an accent fill. */
  onAccent: 4.5,
  /** The eight chart series on `--chart-surface`. Dark only: the light set ships three slots below
   *  3:1 against a standing obligation documented in tokens.css (the breakdown table beside every
   *  chart), and a custom theme does not get to inherit that obligation quietly. */
  series: 3,
} as const;

export const INK_GROUNDS = {
  ink: ["--page", "--canvas", "--prompter-ground", "--fill-1", "--fill-2", "--fill-3"],
  ink2: ["--page", "--canvas", "--prompter-ground", "--fill-1", "--fill-2"],
  ink3: ["--page", "--canvas", "--prompter-ground", "--fill-1"],
} as const;

/** The ink ramp's SPREAD, as a user control. 0–100 with 60 the shipped ramp, which is the range and
 *  the default the control shows.
 *
 *  What it moves is the only thing in this palette that is a matter of preference rather than of
 *  correctness: how far `--ink-2` and `--ink-3` fall below `--ink` against the ground. Those are the
 *  exponents in `Ramp`, and this is a multiplier on them — a higher exponent puts the secondary and
 *  hint tiers closer to primary text, a lower one lets them recede. It cannot touch `--ink` itself
 *  (that is a seed, and the palette's identity) and it cannot touch a hue (a slider that desaturated
 *  Monokai's pink towards the ground would be a repaint, not a preference).
 *
 *  It CANNOT make anything illegible, and not by arithmetic that has to be got right here: `inkStep`
 *  floors every tier at `CONTRAST_FLOOR` before it walks, so the bottom of this range is where the
 *  floors start binding rather than where the ramp keeps sinking. The top is bounded too — at 1.28
 *  the shipped exponents still leave the three tiers a clear step apart on every palette, and a ramp
 *  collapsed to one flat tier is a hierarchy destroyed rather than a contrast raised. */
export const CONTRAST_RANGE = { min: 0, max: 100, default: 60 } as const;
const CONTRAST_SPAN = { lo: 0.72, hi: 1.28 } as const;
const NEUTRAL_ALPHA = {
  dark: [0.05, 0.08, 0.12, 0.08, 0.16],
  light: [0.04, 0.065, 0.10, 0.08, 0.14],
} as const;

export const clampContrast = (x: number): number =>
  Math.round(clamp(x, CONTRAST_RANGE.min, CONTRAST_RANGE.max));

/** 0 → `lo`, the default → 1, 100 → `hi`. Two linear halves rather than one, because the default is
 *  not the midpoint: the shipped ramp has to land exactly on 1 or moving the slider to 60 and back
 *  would not return the palette it started from. */
const contrastScale = (level: number): number => {
  const c = clampContrast(level), d = CONTRAST_RANGE.default;
  return c <= d
    ? CONTRAST_SPAN.lo + ((1 - CONTRAST_SPAN.lo) * c) / d
    : 1 + ((CONTRAST_SPAN.hi - 1) * (c - d)) / (CONTRAST_RANGE.max - d);
};

/** How far a stated colour may be pushed to meet its floor. A theme states hues; this budget is what
 *  separates "the palette lifted Nord's red half a step so error text is readable on Nord's own
 *  surface" from "the palette invented a colour and called it Nord". A seed that needs more than
 *  this is a bug in the theme, and the contrast suite says so by name. */
export const LIFT_BUDGET = 0.12;

/** A text tier is not a stated hue but one derived from it, as Codex's account colours carry a text
 *  tier well under their mark (purple #a67df2, its text #7849d1). So it walks as far as its floor
 *  needs. */
const TEXT_TIER_BUDGET = 1;

const clamp = (x: number, lo: number, hi: number): number => (x < lo ? lo : x > hi ? hi : x);
/** A step along the L axis, holding hue and offsetting chroma. Lightness is clamped to the display's
 *  range rather than allowed to wrap: a theme whose ground is already near black would otherwise
 *  derive a `--tooltip-bg` blacker than black and quietly lose the step. */
const step = (base: Oklch, dl: number, dc = 0): Oklch =>
  ({ l: clamp(base.l + dl, 0, 1), c: Math.max(0, base.c + dc), h: base.h });

/** Move `o` along L, AWAY from `ground`, until it clears `floor` against it — or until the budget
 *  runs out, in which case the best effort is returned and the contrast suite fails the theme.
 *  Hue and chroma are untouched: what a theme states is a colour's identity, and identity is the one
 *  thing a correctness fix must not quietly edit. */
export function lift(o: Oklch, ground: Oklch, floor: number, budget = LIFT_BUDGET,
  overlayContrast?: (ink: Oklch) => number,
): Oklch {
  const dir = luminance(o) >= luminance(ground) ? 1 : -1;
  const g = emitted(ground);
  let best = o;
  for (let d = 0; d <= budget + 1e-9; d += 0.002) {
    best = { ...o, l: clamp(o.l + dir * d, 0, 1) };
    const drawn = emitted(best);
    if (contrast(drawn, g) >= floor && (!overlayContrast || overlayContrast(drawn) >= floor)) return best;
  }
  return best;
}

/** The lightness at which `o` sits `exp` of the way down the ink's contrast ladder against `ground`,
 *  never dimmer than `floor`. Solved by walking L rather than inverting the transfer function: the
 *  walk is exact to a step no display can resolve, and it stays correct where the naive inverse does
 *  not — at the gamut boundary, where raising L stops raising luminance. */
function inkStep(ink: Oklch, ground: Oklch, exp: number, floor: number,
  overlayContrast: (ink: Oklch) => number,
): Oklch {
  const g = emitted(ground);
  const target = Math.max(floor, contrast(ink, g) ** exp);
  const dir = luminance(ink) >= luminance(g) ? -1 : 1;
  let best = ink;
  for (let d = 0; d <= 1; d += 0.002) {
    const next = { ...ink, l: clamp(ink.l + dir * d, 0, 1) };
    const drawn = emitted(next);
    if (contrast(drawn, g) < target || overlayContrast(drawn) < floor) break;
    best = next;
  }
  return best;
}

/** Every custom property a theme writes. Exported because `applyTheme` has to be able to REMOVE the
 *  full set when the user returns to `realm` — a switch that only overwrote would leave whichever
 *  properties the new theme happened not to state pointing at the old one's values. */
export const THEME_VARS = [
  "--page", "--canvas", "--prompter-ground",
  "--fill-1", "--fill-2", "--fill-3", "--fill-1-mix", "--fill-2-mix", "--fill-3-mix", "--line", "--line-strong",
  "--ink", "--ink-2", "--ink-3",
  "--accent", "--accent-ink", "--accent-tint", "--on-accent",
  "--accent-fill", "--accent-hover-delta", "--accent-press-delta",
  "--danger-fill", "--danger-fill-hover", "--danger-fill-press", "--on-danger",
  "--green", "--green-tint", "--orange", "--orange-tint", "--yellow", "--red", "--red-tint",
  "--tooltip-bg", "--tooltip-fg", "--tooltip-muted", "--tooltip-border",
  "--chart-surface",
  "--syn-fg", "--syn-comment", "--syn-keyword", "--syn-string", "--syn-number",
  "--syn-title", "--syn-type", "--syn-attr", "--syn-meta", "--syn-deleted",
] as const;

/** The skill chip's tokens, written only by a theme whose seed states `skill`. The chips read them
 *  with the accent as the fallback, so a theme that states none draws its skills exactly as before. */
export const SKILL_VARS = ["--skill", "--skill-ink", "--skill-tint"] as const;

/** The tokens a theme may set beyond `THEME_VARS`: the ramps a theme with its own derivation draws,
 *  which Realm's own ramp leaves to tokens.css, and the skill colour. Cleared on every switch
 *  alongside `THEME_VARS`, so leaving Codex cannot leave its borders behind on the next palette, nor
 *  Absolutely its purple. */
export const THEME_EXTRA_VARS: readonly string[] = [...CODEX_EXTRA_VARS, ...SKILL_VARS];

/** The derivation a named palette is expanded with: its own, or Realm's ramp. */
export function derivationFor(name: ThemeName): Derivation {
  return allThemes().find((t) => t.name === name)?.derive ?? deriveVars;
}

/** The palette a seed expands to: `THEME_VARS` → CSS colour. `themeVars` is pure and cheap enough to
 *  call on every switch, which is why the derived palette is not precomputed into a stylesheet — a
 *  generated CSS file would have to be regenerated, checked in, and then checked for staleness. */
export function themeVars(name: ThemeName, mode: Mode,
  { override = {}, contrast = CONTRAST_RANGE.default }: { override?: ThemeOverride; contrast?: number } = {},
): Record<string, string> {
  const seed = seedFor(name, mode, override);
  if (seed) {
    const vars = derivationFor(name)(seed, mode, contrast);
    return seed.skill ? { ...vars, ...skillVars(seed.skill, vars, mode) } : vars;
  }
  if (name !== "realm" || clampContrast(contrast) === CONTRAST_RANGE.default) return {};
  const derived = deriveVars(REALM_SEED[mode], mode, contrast);
  const keys = ["--ink-2", "--ink-3", "--fill-1", "--fill-2", "--fill-3", "--fill-1-mix", "--fill-2-mix", "--fill-3-mix", "--line", "--line-strong"];
  return Object.fromEntries(keys.map((key) => [key, derived[key]!]));
}

/** An editor's foreground is softer than the inks the ramp was measured on: One Dark's #abb2bf put
 *  labels at 3.7:1. So an import's labels and times are held to AA, with the little that 8-bit
 *  rounding costs on screen. Where the theme's own ink misses that, `--ink-2` stops at the ink. */
const IMPORTED_INK2_FLOOR = CONTRAST_FLOOR.ink + 0.05;
const deriveImported: Derivation = (seed, mode, level) => deriveVars(seed, mode, level, true);

/** The derivation itself, on a bare seed. Exported so the guardrail can feed it the seeds tokens.css
 *  was built from and check that what comes out IS tokens.css — the ramp constants above are only
 *  "measured off the shipped palette" for as long as something re-measures them. */
export function deriveVars(seed: ThemeSeed, mode: Mode, contrastLevel: number = CONTRAST_RANGE.default, imported = false): Record<string, string> {
  const r = mode === "dark" ? DARK : LIGHT;
  const spread = contrastScale(contrastLevel);
  const seedBg = hexToOklch(seed.bg);
  const bg = { ...seedBg, l: Math.min(seedBg.l, r.paperMax) };
  const ink = hexToOklch(seed.ink);
  const page = step(bg, r.page.l, r.page.c);

  const surf = (k: SurfaceStep): Oklch => step(bg, r.surfaces[k], r.chroma[k] ?? 0);
  const surface = surf("surface");
  const canvas = css(surf("canvas"));
  const alphas = NEUTRAL_ALPHA[mode];
  const overlays = neutralOverlays(ink, alphas, spread);
  const strongestCard = neutralOverlays(ink, alphas, CONTRAST_SPAN.hi)["--fill-1"];
  const onCard = (colour: Oklch) => paletteContrast(colour, strongestCard, canvas);
  const onFill = (token: "--fill-1" | "--fill-2") => (colour: Oklch) => paletteContrast(colour, overlays[token], canvas);

  /** A selected row, the strongest ground a label or a time lands on: in a pane, and in the sidebar,
   *  whose dark column is `--fill-1` over the page (sidebar.css). */
  const onSelectedRow = (colour: Oklch) => Math.min(
    stackedContrast(colour, canvas, [overlays["--fill-3"]]),
    stackedContrast(colour, css(page), mode === "dark" ? [overlays["--fill-1"], overlays["--fill-3"]] : [overlays["--fill-3"]]));

  /** The ground a tier has the least contrast against — its binding case, whichever step of the
   *  ladder that turns out to be, so the derivation does not have to know that dark ramps climb and
   *  light ramps sink. The tiers differ because the stylesheet's pairings do: `--ink-2` never lands
   *  on `--hover-2` or `--field`, and `--ink-3` never leaves the resting surfaces. */
  const worst = (steps: SurfaceStep[]): Oklch =>
    [page, ...steps.map(surf)].reduce((a, b) => (contrast(ink, a) <= contrast(ink, b) ? a : b));

  /** A tint is the same hue as the colour it stands behind, at whatever strength that mode's grounds
   *  can actually show. */
  const tint = (o: Oklch): string =>
    "alpha" in r.tint ? css(o, r.tint.alpha) : css({ l: r.tint.lightness, c: o.c * r.tint.chroma, h: o.h });

  /** The accent as a MARK — a focus ring, a progress run, a lit dot — is the seed, lifted only as far
   *  as a card needs to see it. A fill that carries a word is a different job, solved apart from it
   *  (`accentFill`), so a button's label can never cost the theme its own blue. */
  const seedAccent = hexToOklch(seed.accent);
  const accent = lift(seedAccent, surface, CONTRAST_FLOOR.chrome, LIFT_BUDGET, onCard);
  const darkPole = luminance(ink) < luminance(bg) ? ink : bg;
  const filled = accentFill(seedAccent, { dark: darkPole });
  /** A destructive button is the same problem in red: white on Realm's dark red is 3.4 : 1. */
  const danger = accentFill(hexToOklch(seed.red), { dark: darkPole });

  /** The eight `--series-*` are a dataviz palette with a documented ΔE and contrast guarantee against
   *  a ground of a specific lightness (tokens.css), so they are NOT themed — a hue swapped for taste
   *  breaks a promise about colour-vision deficiency that has nothing to do with taste. What moves
   *  instead is the ground: the Usage cards take a chart surface that carries the theme's hue but is
   *  clamped back into the band the palette was validated in. Without the clamp every theme here
   *  fails slot 6: #008300 clears 3:1 on Realm's own #232427 (L 0.26) by 0.14, so the clamp sits a
   *  little under it at L 0.245 to leave the margin a theme's chroma can eat. That is a property of
   *  the series, not of the themes. */
  const chart = { ...surface, l: clamp(surface.l, r.chartL.min, r.chartL.max) };

  const ink2 = inkStep(ink, worst(["canvas", "surface", "inset", "hover"]), r.ink2 * spread,
    imported ? IMPORTED_INK2_FLOOR : CONTRAST_FLOOR.ink2, imported ? onSelectedRow : onFill("--fill-2"));
  const ink3 = inkStep(ink, worst(["canvas", "surface", "inset"]), r.ink3 * spread, CONTRAST_FLOOR.ink3, onFill("--fill-1"));
  const tip = r.tooltip({ bg: page, ink, ink2 });

  const lifted = (colour: Oklch, floor: number): Oklch => lift(colour, surface, floor, LIFT_BUDGET, onCard);
  const onSurface = (hex: string, floor: number): string => css(lifted(hexToOklch(hex), floor));
  const syn = (k: keyof SyntaxSeed): string => onSurface(seed.syntax[k], CONTRAST_FLOOR.syntax);
  const semantic = (hex: string): Oklch => lifted(hexToOklch(hex), CONTRAST_FLOOR.chrome);
  const [green, orange, red] = [semantic(seed.green), semantic(seed.orange), semantic(seed.red)];
  /* The yellow is words ("Needs you"), so it is lifted to the ink's floor rather than the marks'. */
  const yellow = lift(seed.yellow ? hexToOklch(seed.yellow) : { ...hexToOklch(seed.orange), h: YELLOW_HUE },
    surface, CONTRAST_FLOOR.ink, 1, onCard);
  const comment = syn("comment");

  return {
    "--page": css(page),
    "--canvas": canvas,
    "--prompter-ground": css(surface),
    ...overlays,

    "--ink": css(ink),
    "--ink-2": css(ink2),
    "--ink-3": css(ink3),

    "--accent": css(accent),
    "--accent-ink": css(lifted({ l: accent.l + (ink.l - accent.l) * r.accentInk.step, c: accent.c * r.accentInk.chroma, h: accent.h }, CONTRAST_FLOOR.accentInk)),
    "--accent-tint": tint(accent),
    ...accentProperties(filled),
    "--danger-fill": css(danger.fill),
    "--danger-fill-hover": css(danger.hover),
    "--danger-fill-press": css(danger.press),
    "--on-danger": css(danger.label),

    "--green": css(green),
    "--green-tint": tint(green),
    "--orange": css(orange),
    "--orange-tint": tint(orange),
    "--yellow": css(yellow),
    "--red": css(red),
    "--red-tint": tint(red),

    /* A recessed chip in dark and an inverted one in light — the shipped palette's own asymmetry,
     * kept, and constructed by the ramp rather than branched on here. */
    "--tooltip-bg": css(tip.bg),
    "--tooltip-fg": css(tip.fg),
    "--tooltip-muted": css(tip.muted),
    "--tooltip-border": css(tip.border),

    "--chart-surface": css(chart),

    /* Syntax. `--syn-fg` is the ink ramp's second step rather than a seed: code body is body text,
     * and every one of these palettes sets its editor foreground within a hair of where --ink-2
     * already lands. `--syn-meta` shares the comment colour and `--syn-deleted` the red, exactly as
     * the base mapping in tokens.css does. */
    "--syn-fg": css(ink2),
    "--syn-comment": comment,
    "--syn-keyword": syn("keyword"),
    "--syn-string": syn("string"),
    "--syn-number": syn("number"),
    "--syn-title": syn("title"),
    "--syn-type": syn("type"),
    "--syn-attr": syn("attr"),
    "--syn-meta": comment,
    "--syn-deleted": css(red),
  };
}

/** A seed's skill colour as the chip's tokens, on whichever palette the theme's derivation drew. The
 *  tone (the chip's mark) is the stated colour exactly. Its text is the same colour lifted to the link
 *  floor on the grounds a chip sits on, the prompter and a sent message's bubble, as `--accent-ink`
 *  is; and its wash is the mode's tint, as `--accent-tint` is. */
export function skillVars(skill: string, vars: Record<string, string>, mode: Mode): Record<(typeof SKILL_VARS)[number], string> {
  const tone = hexToOklch(skill);
  const ground = parseOklch(vars["--prompter-ground"]!);
  const onBubble = (o: Oklch): number => paletteContrast(o, vars["--fill-1"]!, vars["--canvas"]!);
  const ink = lift(tone, ground, CONTRAST_FLOOR.accentInk, TEXT_TIER_BUDGET, onBubble);
  const t = (mode === "dark" ? DARK : LIGHT).tint;
  return {
    "--skill": css(tone),
    "--skill-ink": css(ink),
    "--skill-tint": "alpha" in t ? css(tone, t.alpha) : css({ l: t.lightness, c: tone.c * t.chroma, h: tone.h }),
  };
}

export type ContrastMiss = { role: string; ratio: number; floor: number };

/** Which of a seed's colours the derivation could not get to their floor, and how far short they
 *  fell. Two different failures land here, and the difference is why the UI reports rather than
 *  silently repaints:
 *
 *  - The ground and the ink are the two seeds NOTHING corrects. A palette's identity is its paper
 *    and its text, and a mechanism that moved them would hand back a theme the user did not pick.
 *    So a `#2b2b2b` ink on a `#282828` page is derived exactly as asked and named here instead.
 *  - Everything else is corrected along lightness, inside `LIFT_BUDGET`, exactly as a vendored
 *    palette is. A hue that still misses after its budget is one the ramp genuinely cannot carry,
 *    and saying which one is more use than a number that quietly stopped being the chosen colour.
 *
 *  Measured on the DERIVED palette, so it reports what will be on screen rather than what the seed
 *  asked for — the same predicate the theme suite holds the shipped palettes to. */
export function contrastMisses(seed: ThemeSeed, mode: Mode, contrastLevel: number = CONTRAST_RANGE.default,
  derive: Derivation = deriveVars): ContrastMiss[] {
  const v = derive(seed, mode, contrastLevel);
  const at = (token: string): Oklch => parseOklch(v[token]!);
  const out: ContrastMiss[] = [];
  const check = (role: string, token: string, grounds: readonly string[], floor: number): void => {
    const ratio = Math.min(...grounds.map((g) => paletteContrast(at(token), v[g]!, v["--canvas"]!)));
    if (ratio < floor) out.push({ role, ratio, floor });
  };
  check("Foreground", "--ink", INK_GROUNDS.ink, CONTRAST_FLOOR.ink);
  check("Secondary text", "--ink-2", INK_GROUNDS.ink2, CONTRAST_FLOOR.ink2);
  check("Hint text", "--ink-3", INK_GROUNDS.ink3, CONTRAST_FLOOR.ink3);
  for (const [role, token] of [["Accent", "--accent"], ["Success", "--green"], ["Warning", "--orange"], ["Error", "--red"]] as const) {
    check(role, token, ["--fill-1"], CONTRAST_FLOOR.chrome);
  }
  check("Link text", "--accent-ink", ["--fill-1"], CONTRAST_FLOOR.accentInk);
  if (seed.skill) {
    const ink = parseOklch(skillVars(seed.skill, v, mode)["--skill-ink"]);
    const ratio = Math.min(...["--prompter-ground", "--fill-1"].map((g) => paletteContrast(ink, v[g]!, v["--canvas"]!)));
    if (ratio < CONTRAST_FLOOR.accentInk) out.push({ role: "Skill text", ratio, floor: CONTRAST_FLOOR.accentInk });
  }
  const accentFill = at("--accent-fill");
  for (const delta of [0, Number(v["--accent-hover-delta"]), Number(v["--accent-press-delta"])]) {
    const ratio = contrast(at("--on-accent"), { ...accentFill, l: accentFill.l + delta });
    if (ratio < CONTRAST_FLOOR.onAccent) out.push({ role: "Button label", ratio, floor: CONTRAST_FLOOR.onAccent });
  }
  for (const fill of ["--danger-fill", "--danger-fill-hover", "--danger-fill-press"]) {
    check("Destructive button label", "--on-danger", [fill], CONTRAST_FLOOR.onAccent);
  }
  for (const token of THEME_VARS.filter((t) => t.startsWith("--syn-"))) {
    check(`Code (${token.slice(6)})`, token, ["--fill-1"], CONTRAST_FLOOR.syntax);
  }
  return out;
}

/** What a user has moved off a palette's own seeds. A PARTIAL SEED rather than a fixed trio of
 *  fields, because the same shape is what a copied theme has to carry: the picker edits three of the
 *  thirteen (ground, ink, accent — the three that decide what a palette feels like), and an imported
 *  theme states as many of them as it likes, through one type and one merge.
 *
 *  Overrides are keyed by PALETTE as well as by face. Moving One Dark's accent is a statement about
 *  One Dark; carrying it onto Gruvbox when the palette changes would repaint a theme the user never
 *  edited, and losing it on the way back would make the picker destructive. */
export type ThemeOverride = Partial<Omit<ThemeSeed, "syntax">> & { syntax?: Partial<SyntaxSeed> };
export type ThemeOverrides = Record<string, ThemeOverride>;

export const overrideKey = (name: ThemeName, mode: Mode): string => `${name}:${mode}`;

/** The seed roles an override may state, as the names they carry in the JSON — which are the seed's
 *  own field names, so a copied theme and a stored override are the same document. */
export const SEED_ROLES = ["bg", "ink", "accent", "green", "orange", "red"] as const;
export const SYNTAX_ROLES = ["comment", "keyword", "string", "number", "title", "type", "attr"] as const;

const HEX = /^#(?:[0-9a-fA-F]{3}|[0-9a-fA-F]{6})$/;
export const isHexColour = (x: unknown): x is string => typeof x === "string" && HEX.test(x);

/** Overrides arrive from a user-editable settings row and from the clipboard, and `hexToOklch`
 *  THROWS on anything that is not a colour — so an unvalidated `"blue"` in `ui.themeOverrides` is a
 *  renderer that white-screens at boot with no control left on screen to undo it with. Field by
 *  field, dropping what does not parse, exactly as the terminal-panel map is read. */
export function parseThemeOverride(raw: unknown): ThemeOverride {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return {};
  const src = raw as Record<string, unknown>;
  const out: ThemeOverride = {};
  for (const role of SEED_ROLES) if (isHexColour(src[role])) out[role] = src[role];
  const syn = src["syntax"];
  if (syn && typeof syn === "object" && !Array.isArray(syn)) {
    const s = syn as Record<string, unknown>;
    const kept: Partial<SyntaxSeed> = {};
    for (const role of SYNTAX_ROLES) if (isHexColour(s[role])) kept[role] = s[role];
    if (Object.keys(kept).length) out.syntax = kept;
  }
  return out;
}

export function parseThemeOverrides(raw: unknown): ThemeOverrides {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return {};
  const out: ThemeOverrides = {};
  for (const [key, value] of Object.entries(raw as Record<string, unknown>)) {
    const [name, mode] = key.split(":");
    // A key naming a palette or a face this build does not have would be an override nothing can
    // ever reach, kept forever in a row the user cannot see.
    if (!isThemeName(name) || (mode !== "dark" && mode !== "light")) continue;
    const parsed = parseThemeOverride(value);
    if (isOverridden(parsed)) out[key] = parsed;
  }
  return out;
}

export const isOverridden = (o: ThemeOverride | undefined): boolean =>
  !!o && (Object.keys(o).length > (o.syntax ? 1 : 0) || Object.keys(o.syntax ?? {}).length > 0);

/** The seed a face actually derives from: the palette's own, with the user's edits merged in.
 *
 *  Null means "write nothing", which is only ever Realm untouched — the default has to stay
 *  byte-for-byte the static CSS in tokens.css, so the theme mechanism cannot repaint the app for
 *  someone who never chose a theme. The moment Realm IS edited it needs a ground to move, and
 *  `REALM_SEED` is that ground, read back out of the stylesheet the default is. */
export function seedFor(name: ThemeName, mode: Mode, override: ThemeOverride = {}): ThemeSeed | null {
  const def = allThemes().find((t) => t.name === name);
  const stated = (mode === "dark" ? def?.dark : def?.light) ?? null;
  const base = stated ?? (name === "realm" ? REALM_SEED[mode] : null);
  if (!base || (!stated && !isOverridden(override))) return null;
  return { ...base, ...override, syntax: { ...base.syntax, ...override.syntax } };
}

/** Which modes a theme actually has a palette for. `realm` has both and states neither — it IS
 *  tokens.css, whose two blocks the mode attribute already flips. */
export function themeModes(name: ThemeName): Mode[] {
  if (name === "realm") return ["dark", "light"];
  const def = allThemes().find((t) => t.name === name);
  return [...(def?.dark ? (["dark"] as const) : []), ...(def?.light ? (["light"] as const) : [])];
}

/** Which mode a theme would be worn in if it were the only thing chosen — a one-faced theme answers
 *  with the face it has. Nothing about the WINDOW hangs off this any more (see `paletteFor`): it is
 *  what a picker card and a ⌘K hint use to preview and to label, so `themeSwatches("monokai",
 *  "light")` draws Monokai's dark face rather than fabricating a light one. */
export function resolveMode(name: ThemeName, mode: Mode): Mode {
  const modes = themeModes(name);
  return modes.includes(mode) ? mode : (modes[0] ?? mode);
}

/** Which palette each face wears. Two slots rather than one name because the palette that suits a
 *  lit room is rarely the one that suits a dark one, and a single selection forces one of the two to
 *  be a compromise — the mode preference already says WHEN to switch, and this says what to switch
 *  TO. The pickers offer each face only the palettes that have it, which is what keeps the two axes
 *  independent: choosing Monokai for the dark slot cannot pin the window dark at noon. */
export type ThemeSelection = Record<Mode, ThemeName>;

/** Light defaults to Codex: a home that has never chosen a light palette wears it. A home that HAS
 *  chosen one — Realm's own included — keeps it, because the choice is read from its own key. */
export const DEFAULT_SELECTION: ThemeSelection = { dark: "realm", light: "codex" };

/** The palette a face actually wears. A selection naming a palette with no such face — a hand-edited
 *  setting, or a palette that loses a face in some later version — falls back to `realm`, whose face
 *  is the static CSS and therefore always exists. Falling back rather than pinning the mode is the
 *  point of splitting the selection: the window shows the light the user asked for, in the closest
 *  palette that has one. */
export function paletteFor(selection: ThemeSelection, mode: Mode): ThemeName {
  const name = selection[mode];
  return themeModes(name).includes(mode) ? name : "realm";
}

/** Realm's own thirteen, read out of theme/tokens.css and written here as hex — the same seeds the
 *  stylesheet's own ramp guardrail recovers from that file, so styles.test.ts pins this copy against
 *  it rather than letting two sets of Realm's colours drift apart.
 *
 *  It exists for the two jobs that need Realm's palette as VALUES rather than as a stylesheet. The
 *  picker cannot read them off the document — by the time it renders under any other theme the live
 *  `var(--page)` is THAT theme's page, so a preview built from computed styles would draw every card
 *  in the colours of whichever palette is already on. And an override needs a ground to derive from:
 *  a user who moves Realm's accent has asked for a palette, and there has to be a seed under it.
 *
 *  Realm's `ThemeDef` still states no seeds, which is what keeps the untouched default byte-for-byte
 *  the static CSS: an unoverridden `realm` writes nothing, and this is never consulted. */
export const REALM_SEED: Record<Mode, ThemeSeed> = {
  dark: {
    bg: "#17181a", ink: "#f2f3f4", accent: "#3d9aff",
    green: "#3cbb72", orange: "#f68f3c", red: "#ee5c61", yellow: "#f5c542",
    syntax: { comment: "#6c6f75", keyword: "#3d9aff", string: "#3cbb72", number: "#f68f3c", title: "#f2f3f4", type: "#f2f3f4", attr: "#a5a8ad" },
  },
  light: {
    bg: "#ffffff", ink: "#1a1c1f", accent: "#3a83f7",
    green: "#00a240", orange: "#e25507", red: "#e02e2a", yellow: "#c99400",
    syntax: { comment: "#8e8f90", keyword: "#3a83f7", string: "#00a240", number: "#e25507", title: "#1a1c1f", type: "#1a1c1f", attr: "#606163" },
  },
};

/** The colours a picker shows for a theme: the window, the card that floats on it, the accent, the
 *  one syntax hue that says most about a code palette — and a hairline in the theme's own hint ink.
 *
 *  The hairline is there because the card is painted in the theme it names, so a swatch can land on
 *  a ground it matches: every light palette's `--surface` is within a step of its `--page`, and that
 *  dot disappeared into the card entirely. A ring drawn from the theme's own ink is visible on any
 *  ground the theme can produce, which a fixed black or white one is not. */
export function themeSwatches(name: ThemeName, mode: Mode): [string, string, string, string, string] {
  const v = themeVars(name, resolveMode(name, mode));
  const s = v["--page"] ? v : deriveVars(REALM_SEED[mode], mode);
  return [s["--page"]!, s["--prompter-ground"]!, s["--accent"]!, s["--syn-string"]!, s["--ink-3"]!];
}

/**
 * Themes imported at runtime — a VS Code file read into a seed (`vscode-theme.ts`) — on top of the
 * vendored table above.
 *
 * A registry rather than a parameter threaded through `seedFor`, `themeModes`, `themeSwatches`,
 * `isThemeName` and `applyTheme`, and the reason is that `THEMES` is already exactly this: a
 * module-level list of what themes exist. An imported theme is the same kind of fact, learned later.
 * Threading a second list through every signature would be carrying "the table is incomplete"
 * through the whole API rather than completing the table.
 *
 * Derivation stays pure: `deriveVars` still takes a seed and returns a palette, and nothing here
 * changes what a given seed produces. The registry changes which NAMES resolve to one, and holds an
 * import's `--ink-2` to a higher floor (`IMPORTED_INK2_FLOOR`).
 */
let customThemes: readonly ThemeDef[] = [];

/** Replace the imported set. The app calls this once on boot and again whenever the themes folder
 *  changes; it is a replace rather than a merge so a theme deleted on disk stops resolving. */
export function setCustomThemes(defs: readonly ThemeDef[]): void {
  customThemes = defs.map((def) => ({ derive: deriveImported, ...def }));
}

/** Everything a name may resolve to: the vendored palettes, then the imported ones. Imports come
 *  last so a file that names itself `monokai` cannot shadow the vendored Monokai — an import is
 *  additive, and silently replacing a shipped palette is not something a file drop should be able
 *  to do. */
export function allThemes(): readonly ThemeDef[] {
  return customThemes.length === 0 ? THEMES : [...THEMES, ...customThemes.filter((c) => !THEMES.some((t) => t.name === c.name))];
}

export function isThemeName(x: unknown): x is ThemeName {
  return typeof x === "string" && allThemes().some((t) => t.name === x);
}

/** Codex's own derivation for a light face, Realm's ramp for a dark one. Codex writes an accent that
 *  is not one of its account colours as its own mark and its own text, unlifted, so those two are held
 *  to Realm's floors here; on Codex's own accent they already clear and nothing moves. */
const codexInLight: Derivation = (seed, mode, level) => {
  if (mode === "dark") return deriveVars(seed, mode, level);
  const v = deriveCodex(seed, level);
  const ground = parseOklch(v["--prompter-ground"]!);
  const onCard = (o: Oklch): number => paletteContrast(o, v["--fill-1"]!, v["--canvas"]!);
  const held = (token: string, floor: number, budget: number): string => {
    const stated = parseOklch(v[token]!), lifted = lift(stated, ground, floor, budget, onCard);
    return lifted.l === stated.l ? v[token]! : css(lifted);
  };
  return { ...v, "--accent": held("--accent", CONTRAST_FLOOR.chrome, LIFT_BUDGET), "--accent-ink": held("--accent-ink", CONTRAST_FLOOR.accentInk, TEXT_TIER_BUDGET) };
};

export const THEMES: readonly ThemeDef[] = [
  {
    name: "realm",
    label: "Realm",
    credit: null,
    blurb: "Realm's own cool near-neutral palette — the light default before Codex.",
    // No seeds: theme/tokens.css is this theme, and choosing it writes nothing.
    dark: null,
    light: null,
  },
  {
    /* Codex — the light palette of OpenAI's Codex desktop app, derived by Codex's own engine (see
     * codex-theme.ts). Light only: this is the palette Realm's light face defaults to. */
    name: "codex",
    label: "Codex",
    credit: "Codex desktop app light palette — © OpenAI",
    blurb: "The Codex app's white, near-neutral light mode. Light only.",
    dark: null,
    light: CODEX_LIGHT_SEED,
    derive: codexInLight,
  },
  {
    /* Absolutely — the Codex desktop app's theme of that name (absolutely-theme.ts). Dark is read
     * from its export the way an imported theme is and drawn by Realm's ramp; light is Codex's light
     * variant of it, drawn by Codex's own light derivation. */
    name: "absolutely",
    label: "Absolutely",
    credit: "Codex desktop app Absolutely theme — © OpenAI",
    blurb: "Warm charcoal and clay, from the Codex app.",
    dark: ABSOLUTELY_DARK_SEED,
    light: ABSOLUTELY_LIGHT_SEED,
    derive: codexInLight,
  },
  {
    /* One — atom/one-dark-syntax and atom/one-light-syntax, MIT © GitHub Inc. Hex values read off
     * those two packages' settings files. `ink` is the Atom ONE UI foreground (#d7dae0), not the
     * syntax foreground (#abb2bf): --ink is chrome, and the dimmer tiers derive off it. */
    name: "one",
    label: "One",
    credit: "Atom One Dark / One Light — MIT © GitHub, Inc.",
    blurb: "Atom's One, in both of its faces.",
    dark: {
      bg: "#282c34", ink: "#d7dae0", accent: "#61afef",
      green: "#98c379", orange: "#d19a66", red: "#e06c75", yellow: "#e5c07b",
      syntax: { comment: "#5c6370", keyword: "#c678dd", string: "#98c379", number: "#d19a66", title: "#61afef", type: "#e5c07b", attr: "#56b6c2" },
    },
    light: {
      bg: "#fafafa", ink: "#383a42", accent: "#4078f2",
      green: "#50a14f", orange: "#986801", red: "#e45649", yellow: "#c18401",
      syntax: { comment: "#a0a1a7", keyword: "#a626a4", string: "#50a14f", number: "#986801", title: "#4078f2", type: "#c18401", attr: "#0184bc" },
    },
  },
  {
    /* Monokai — microsoft/vscode, extensions/theme-monokai (MIT © Microsoft), itself a port of
     * Wimer Hazenberg's Monokai. Dark only, and honestly so: there is no upstream Monokai light. The
     * seed choices worth naming, because Monokai does not map one-to-one onto seven roles — numbers
     * take the violet (#ae81ff), attributes the same lime as function names, and the app accent is
     * the signature pink even though that costs a dark button label rather than a white one. */
    name: "monokai",
    label: "Monokai",
    credit: "Monokai — MIT © Microsoft (VS Code), after Wimer Hazenberg",
    blurb: "The classic Monokai. Dark only.",
    dark: {
      bg: "#272822", ink: "#f8f8f2", accent: "#f92672",
      green: "#a6e22e", orange: "#fd971f", red: "#f92672",
      syntax: { comment: "#88846f", keyword: "#f92672", string: "#e6db74", number: "#ae81ff", title: "#a6e22e", type: "#66d9ef", attr: "#a6e22e" },
    },
    light: null,
  },
  {
    /* Dracula — dracula/visual-studio-code, MIT © Dracula Theme. Dark only on purpose: Dracula's
     * light counterpart (Alucard) ships with the paid Dracula PRO and is not ours to vendor. */
    name: "dracula",
    label: "Dracula",
    credit: "Dracula — MIT © Dracula Theme",
    blurb: "Dracula's purple night. Dark only.",
    dark: {
      bg: "#282a36", ink: "#f8f8f2", accent: "#bd93f9",
      green: "#50fa7b", orange: "#ffb86c", red: "#ff5555",
      syntax: { comment: "#6272a4", keyword: "#ff79c6", string: "#f1fa8c", number: "#bd93f9", title: "#50fa7b", type: "#8be9fd", attr: "#50fa7b" },
    },
    light: null,
  },
  {
    /* Nord — arcticicestudio/nord, MIT © Sven Greb. Nord is specified as one palette (Polar Night
     * grounds, Snow Storm ink), so the light face is the same sixteen the other way up: Snow Storm
     * for paper, Polar Night for ink. On paper nord14, nord8 and nord7 sit past LIFT_BUDGET, so the
     * green and the two Frost syntax hues are the ones the "Nord Light" terminal port states.
     * The dark face states one seed that is not the value its spec publishes: comments are #616e88, the
     * brightened tone Nord's own editor ports adopted, because nord3 (#4c566a) measures 1.39:1 on
     * the surface derived from nord0 and needs 0.160 of lightness to clear the syntax floor — past
     * LIFT_BUDGET, which is the mechanism refusing to pretend and saying so. #616e88 needs 0.074 and
     * is corrected in the ordinary way. */
    name: "nord",
    label: "Nord",
    credit: "Nord — MIT © Sven Greb",
    blurb: "Arctic blue-greys, night and snow.",
    dark: {
      bg: "#2e3440", ink: "#eceff4", accent: "#88c0d0",
      green: "#a3be8c", orange: "#d08770", red: "#bf616a",
      syntax: { comment: "#616e88", keyword: "#81a1c1", string: "#a3be8c", number: "#b48ead", title: "#88c0d0", type: "#8fbcbb", attr: "#d8dee9" },
    },
    light: {
      bg: "#eceff4", ink: "#2e3440", accent: "#5e81ac",
      green: "#96b17f", orange: "#d08770", red: "#bf616a",
      syntax: { comment: "#616e88", keyword: "#5e81ac", string: "#96b17f", number: "#b48ead", title: "#7bb3c3", type: "#82afae", attr: "#4c566a" },
    },
  },
  {
    /* Solarized — altercation/solarized, MIT © Ethan Schoonover. Both faces, which is the whole point
     * of Solarized: one set of accent hues over two symmetric grounds.
     * One deviation, and it is the one `lift` cannot make: `ink` is base2/base02 rather than
     * base0/base00. Solarized's text tones are an editor foreground, and as UI chrome base0 measures
     * 3.16:1 and base00 3.54:1 against the grounds this palette derives — under the 4.5:1 that
     * primary text is held to. `--ink` is deliberately the one seed nothing corrects, so a palette
     * whose foreground will not carry chrome has to say which tone it borrowed instead. */
    name: "solarized",
    label: "Solarized",
    credit: "Solarized — MIT © Ethan Schoonover",
    blurb: "Ethan Schoonover's symmetric pair.",
    dark: {
      bg: "#002b36", ink: "#eee8d5", accent: "#268bd2",
      green: "#859900", orange: "#cb4b16", red: "#dc322f",
      syntax: { comment: "#586e75", keyword: "#859900", string: "#2aa198", number: "#d33682", title: "#268bd2", type: "#b58900", attr: "#6c71c4" },
    },
    light: {
      bg: "#fdf6e3", ink: "#073642", accent: "#268bd2",
      green: "#859900", orange: "#cb4b16", red: "#dc322f",
      syntax: { comment: "#93a1a1", keyword: "#859900", string: "#2aa198", number: "#d33682", title: "#268bd2", type: "#b58900", attr: "#6c71c4" },
    },
  },
  {
    /* Gruvbox — morhetz/gruvbox, MIT © Pavel Pertsev. Both faces. Gruvbox paints strings and function
     * names the same green upstream; here the title takes the yellow it uses for types, because two
     * roles sharing one hue in a nine-token mapping loses a distinction the mapping exists to make. */
    name: "gruvbox",
    label: "Gruvbox",
    credit: "Gruvbox — MIT © Pavel Pertsev",
    blurb: "Warm retro contrast, light and dark.",
    dark: {
      bg: "#282828", ink: "#ebdbb2", accent: "#83a598",
      green: "#b8bb26", orange: "#fe8019", red: "#fb4934",
      syntax: { comment: "#928374", keyword: "#fb4934", string: "#b8bb26", number: "#d3869b", title: "#fabd2f", type: "#8ec07c", attr: "#83a598" },
    },
    light: {
      bg: "#fbf1c7", ink: "#3c3836", accent: "#076678",
      green: "#79740e", orange: "#af3a03", red: "#9d0006",
      syntax: { comment: "#7c6f64", keyword: "#9d0006", string: "#79740e", number: "#8f3f71", title: "#b57614", type: "#427b58", attr: "#076678" },
    },
  },
  {
    /* Catppuccin — catppuccin/palette (palette.json), MIT © Catppuccin. Mocha and Latte, both faces.
     * Comments are `overlay2`, which is the one syntax role Catppuccin states globally — its VS Code
     * port sets the rest PER LANGUAGE, so there is no published keyword-or-string colour to vendor.
     * The seven hues below are Catppuccin's; the assignment of hue to role is Realm's, and it follows
     * the convention its ports converge on: mauve for keywords, green for strings, blue for the name
     * being defined, yellow for types, peach for numbers, teal for attributes. */
    name: "catppuccin",
    label: "Catppuccin",
    credit: "Catppuccin — MIT © Catppuccin",
    blurb: "Mocha at night, Latte by day.",
    dark: {
      bg: "#1e1e2e", ink: "#cdd6f4", accent: "#cba6f7",
      green: "#a6e3a1", orange: "#fab387", red: "#f38ba8", yellow: "#f9e2af",
      syntax: { comment: "#9399b2", keyword: "#cba6f7", string: "#a6e3a1", number: "#fab387", title: "#89b4fa", type: "#f9e2af", attr: "#94e2d5" },
    },
    light: {
      bg: "#eff1f5", ink: "#4c4f69", accent: "#8839ef",
      green: "#40a02b", orange: "#fe640b", red: "#d20f39", yellow: "#df8e1d",
      syntax: { comment: "#7c7f93", keyword: "#8839ef", string: "#40a02b", number: "#fe640b", title: "#1e66f5", type: "#df8e1d", attr: "#179299" },
    },
  },
  {
    /* GitHub — primer/github-vscode-theme, MIT © Primer. Values read off the SHIPPED theme JSON
     * rather than off @primer/primitives: colors.js overrides three of them at build time, so the
     * primitives' own `fg.default` and `accent.fg` are not what the editor draws.
     * One deviation, and it is the ladder's rather than a matter of taste: GitHub Light's editor
     * ground is #ffffff, and a light surface step CLIMBS from the page — off pure white there is
     * nowhere to climb to, so every card would land back on the page and the ladder would collapse.
     * The seed is `canvas.subtle` (#f6f8fa), which is GitHub's own chrome ground: what it paints its
     * sidebar, panel and tab strip with, and the right analogue of Realm's `--page`. */
    name: "github",
    label: "GitHub",
    credit: "GitHub — MIT © Primer",
    blurb: "GitHub's own two, as the editor draws them.",
    dark: {
      bg: "#0d1117", ink: "#e6edf3", accent: "#2f81f7",
      green: "#3fb950", orange: "#d29922", red: "#f85149",
      syntax: { comment: "#8b949e", keyword: "#ff7b72", string: "#a5d6ff", number: "#79c0ff", title: "#d2a8ff", type: "#7ee787", attr: "#ffa657" },
    },
    light: {
      bg: "#f6f8fa", ink: "#1f2328", accent: "#0969da",
      green: "#1a7f37", orange: "#9a6700", red: "#cf222e",
      syntax: { comment: "#6e7781", keyword: "#cf222e", string: "#0a3069", number: "#0550ae", title: "#8250df", type: "#116329", attr: "#953800" },
    },
  },
  {
    /* Rosé Pine — rose-pine/rose-pine-palette, MIT © Rosé Pine. Main and Dawn.
     * Dawn's text is #575279, from the palette's TypeScript source and its shipped VS Code theme.
     * The palette.json in that repo says #464261; it was added in a commit titled "temp: add json,
     * toml, yaml", disagrees with every built artifact, and is not what anything renders.
     * Rosé Pine publishes no green. "It worked" takes foam, the nearest tone it has, because a
     * semantic colour has to survive a repaint and inventing a green would be inventing a hue. */
    name: "rosepine",
    label: "Rosé Pine",
    credit: "Rosé Pine — MIT © Rosé Pine",
    blurb: "Muted natural tones, night and dawn.",
    dark: {
      bg: "#191724", ink: "#e0def4", accent: "#c4a7e7",
      green: "#9ccfd8", orange: "#f6c177", red: "#eb6f92", yellow: "#f6c177",
      syntax: { comment: "#6e6a86", keyword: "#31748f", string: "#f6c177", number: "#c4a7e7", title: "#ebbcba", type: "#9ccfd8", attr: "#908caa" },
    },
    light: {
      bg: "#faf4ed", ink: "#575279", accent: "#907aa9",
      green: "#56949f", orange: "#ea9d34", red: "#b4637a", yellow: "#ea9d34",
      syntax: { comment: "#9893a5", keyword: "#286983", string: "#ea9d34", number: "#907aa9", title: "#d7827e", type: "#56949f", attr: "#797593" },
    },
  },
  {
    /* Quiet — drawn here, with no upstream: warm grey paper and a graphite accent, so the only hues
     * on screen are the ones that mean something and the two a diff of code needs. Its semantic three
     * are Realm's light face's own. */
    name: "quiet",
    label: "Quiet",
    credit: null,
    blurb: "Paper and graphite, with one blue and one ochre. Light only.",
    dark: null,
    light: {
      bg: "#f4f4f2", ink: "#2b2b2b", accent: "#6b6b6b",
      green: "#00a240", orange: "#e25507", red: "#e02e2a",
      syntax: { comment: "#8e8f90", keyword: "#3a83f7", string: "#b08a3e", number: "#6b6b6b", title: "#2b2b2b", type: "#2b2b2b", attr: "#6b6b6b" },
    },
  },
  {
    /* Phosphor — not a port of anything, and the only palette here with no upstream to credit. It is
     * what a konami code should pay out: a P1 phosphor CRT, the green a terminal glowed before
     * terminals had colours.
     *
     * Dark only, and not for the reason Monokai is. A phosphor tube emits light on a black tube face;
     * there is no light face to port, and a pale-green-on-white version would be a different idea
     * wearing the same name.
     *
     * The tube face is not black, though, and the reason is the decorative wash: `--grain-wash-l` is
     * pinned at .17 precisely because it sits below every dark ground, so a ground darker than that
     * would be LIFTED by a layer that is meant to move hue and nothing else. The first draft of this
     * seed was #0a130d, which put --page at L .175 — under GitHub's .176, the darkest the band was
     * measured against — and grain-contrast.test.ts read the lift straight back off the ink.
     *
     * `red` and `orange` stay off the green axis on purpose. Every other hue here bends toward the
     * phosphor, but those two carry meaning — failure, and a warning — and a red that had been pulled
     * green to match the theme would be a red that stopped reading as one. */
    name: "phosphor",
    label: "Phosphor",
    credit: null,
    blurb: "The green a terminal glowed before terminals had colours. Dark only.",
    dark: {
      bg: "#111e15", ink: "#c9f7d8", accent: "#3dfb86",
      green: "#4ade80", orange: "#f5b942", red: "#ff6b6b",
      syntax: { comment: "#4e7a5f", keyword: "#7dffb0", string: "#a8f0c0", number: "#f5b942", title: "#3dfb86", type: "#5eead4", attr: "#86efac" },
    },
    light: null,
  },
];
