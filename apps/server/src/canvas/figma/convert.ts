import { createHash } from "node:crypto";
import { BoardSlugSchema, LibraryFileSchema, USER_IMPORT, type LibraryFile } from "@realm/contracts";
import { tokenName } from "../library";
import { autoLayoutCss, hasAutoLayout, placementCss, turnOf, unturnedSize } from "./layout";
import { Names, escapeAttribute, escapeText, pascal, propertyName, safeLink, slug, variantText } from "./names";
import {
  CSS_BLEND, effectsCss, imageLayer, isVisible, layersCss, linearGradient, px, radialGradient, radiusCss, rgba, solidLayer,
  strokeOverlayCss, strokeReachesOut, strokeShadows, type Css, type Layer,
} from "./paint";
import { cleanSvg, svgSize } from "./svg";
import { linesOf, runsOf, textBoxCss, textFamilies, typeCss } from "./text";
import type { FigmaBox, FigmaComponentMeta, FigmaComponentProperty, FigmaNode, FigmaNodes, FigmaPaint, FigmaStyleMeta } from "./types";

/**
 * Figma's nodes as Realm's own: a component set or component becomes a library component with one
 * HTML file per variant, a frame becomes a screen card's HTML, and colour, text and effect styles
 * become the library's tokens. Pure: no network, no files. The caller fetches what `islandsOf` names
 * as Figma's SVG and the image fills' bytes, and writes what comes back.
 *
 * A component's look goes into the library's `styles.css` under its own classes, so a person can
 * restyle it in one place: what every variant shares under the element's class, what one variant
 * changes under that variant's class. Text properties are named slots holding Figma's text, boolean
 * properties show or hide their layer from the instance's `data-prop-<name>="true|false"`, and an
 * instance swap is a slot holding the nested instance.
 */

export type ConvertInput = {
  /** The `nodes` map of `files/:key/nodes` (or the plugin's), by node id. */
  nodes: FigmaNodes;
  /** Figma's SVG of each node `islandsOf` named, by node id. */
  svgs?: Readonly<Record<string, string>>;
  /** Each image fill's bytes, by its `imageRef`. */
  images?: Readonly<Record<string, Uint8Array>>;
  /** The font families this Mac can draw, by Figma's family name. */
  fonts: ReadonlySet<string>;
  library: {
    id: string;
    name: string;
    license?: LibraryFile["license"];
    /** The Figma file the nodes came from, so an import later updates the same library. */
    fileKey?: string;
    version?: string;
  };
  /**
   * What an earlier import of the same file named each component, by Figma's key: its name, its
   * variants' files by their keys, its properties' slot names and its class. A component found again
   * keeps them all, so every instance on every board still finds it and draws as before, and one this
   * import does not bring again is still what an instance of it links to. Every name here is kept from
   * new ones.
   */
  previous?: Readonly<Record<string, PreviousComponent>>;
  /**
   * Component names, `c/` files and classes the library holds that no import wrote, or that this import
   * does not bring again: new ones keep off them.
   */
  taken?: { components: readonly string[]; files: readonly string[]; classes?: readonly string[] };
};

export type PreviousComponent = {
  name: string;
  files: Readonly<Record<string, string>>;
  props: Readonly<Record<string, string>>;
  cls?: string;
  /** Each variant by its key: its axes as the library has them, and what each of its swaps holds at rest. */
  variants?: Readonly<Record<string, { props: Readonly<Record<string, string>>; swaps: Readonly<Record<string, string>> }>>;
};

export type Island = { node: string; name: string; reason: string };

/** What happened to one component or screen: its pictures and why, its fonts, and anything left out. */
export type ConvertReport = {
  kind: "component" | "screen";
  name: string;
  node: string;
  islands: Island[];
  fontsUsed: string[];
  fontsMissing: string[];
  /** Instances of components outside the import, drawn in place. */
  drawnOut: string[];
  /** Instances of a component in the import drawn in place, because a `data-rc` could not carry what they change. */
  unlinked: { node: string; name: string; reason: string }[];
  leftOut: string[];
};

export type ConvertedScreen = {
  node: string;
  title: string;
  /** Where the frame is in Figma, so screens can be laid out as they lie to each other there. */
  x: number;
  y: number;
  width: number;
  height: number;
  /** The card's HTML: its own `<style>`, then the frame. Pictures are named by a path in the board folder. */
  html: string;
  /** Pictures the HTML names, by their path in the board folder. */
  assets: Map<string, Uint8Array | string>;
};

export type ConvertResult = {
  library: LibraryFile;
  /** The library folder's files by path inside it: library.json, styles.css, tokens.json, c/, assets/. */
  files: Map<string, Uint8Array | string>;
  screens: ConvertedScreen[];
  reports: ConvertReport[];
};

const VECTOR_TYPES = new Set(["VECTOR", "BOOLEAN_OPERATION", "STAR", "LINE", "REGULAR_POLYGON"]);

/** The node ids that must come in as Figma's own SVG, for one `images?format=svg` call. */
export function islandsOf(nodes: FigmaNodes, fonts: ReadonlySet<string>): string[] {
  const { reports } = convertFigma({ nodes, fonts, library: { id: "figma", name: "Figma" } });
  return [...new Set(reports.flatMap((r) => r.islands.map((i) => i.node)))];
}

/* ── What the import holds ─────────────────────────────────────────────────────────────────────── */

type Variant = { node: FigmaNode; key?: string; raw: Record<string, string>; props: Record<string, string>; file: string; cls: string };

type Component = {
  name: string;
  /** The class every variant's root carries; its elements' classes start with it. */
  base: string;
  node: string;
  key?: string;
  defs: Record<string, FigmaComponentProperty>;
  variants: Variant[];
  properties: Record<string, string[]>;
  /** Figma property key to the slot or `data-prop-` name it became. */
  props: Map<string, string>;
  propNames: Names;
};

/** The component an instance links to, and the variant of it: one of this import's, or one the library already holds. */
type Linked = {
  component: Pick<Component, "name" | "base" | "props" | "propNames">;
  props: Readonly<Record<string, string>>;
  swaps: Readonly<Record<string, string>>;
  /** The variant itself, when this import brings it. */
  node?: FigmaNode;
};

type Shared = {
  libId: string;
  prefix: string;
  /** This import's variants, by node id. */
  registry: Map<string, Linked>;
  /** The variants of components this import does not bring again, by key. */
  earlier: Map<string, Linked>;
  tokens: Tokens;
  input: ConvertInput;
  meta: Record<string, FigmaComponentMeta>;
  setMeta: Record<string, FigmaComponentMeta>;
};

export function convertFigma(input: ConvertInput): ConvertResult {
  const libId = BoardSlugSchema.parse(input.library.id);
  const meta: Record<string, FigmaComponentMeta> = {};
  const setMeta: Record<string, FigmaComponentMeta> = {};
  const styleMeta: Record<string, FigmaStyleMeta> = {};
  const groups = new Map<string, { name: string; key?: string; node: string; defs: Record<string, FigmaComponentProperty>; nodes: FigmaNode[] }>();
  const screens: FigmaNode[] = [];
  const seen = new Set<string>();

  for (const entry of Object.values(input.nodes)) {
    if (!entry?.document) continue;
    Object.assign(meta, entry.components);
    Object.assign(setMeta, entry.componentSets);
    Object.assign(styleMeta, entry.styles);
  }
  const group = (id: string, name: string, key: string | undefined, defs: Record<string, FigmaComponentProperty> | undefined) => {
    if (!groups.has(id)) groups.set(id, { name, key, node: id, defs: defs ?? {}, nodes: [] });
    return groups.get(id)!;
  };
  for (const entry of Object.values(input.nodes)) {
    const doc = entry?.document;
    if (!doc || seen.has(doc.id)) continue;
    seen.add(doc.id);
    if (doc.type === "COMPONENT_SET") {
      const g = group(doc.id, setMeta[doc.id]?.name ?? doc.name ?? "", setMeta[doc.id]?.key, doc.componentPropertyDefinitions);
      for (const v of doc.children ?? []) if (v.type === "COMPONENT" && !seen.has(v.id)) { seen.add(v.id); g.nodes.push(v); }
    } else if (doc.type === "COMPONENT") {
      const setId = meta[doc.id]?.componentSetId;
      if (setId) group(setId, setMeta[setId]?.name ?? doc.name ?? "", setMeta[setId]?.key, undefined).nodes.push(doc);
      else group(doc.id, doc.name ?? "", meta[doc.id]?.key, doc.componentPropertyDefinitions).nodes.push(doc);
    } else {
      screens.push(doc);
    }
  }

  const prefix = libId.slice(0, 16).replace(/-+$/, "");
  const classes = new Names();
  const componentNames = new Names("");
  const files = new Names();
  const previous = input.previous ?? {};
  // An earlier import's names are taken first, so a new component never lands on one of them.
  for (const p of Object.values(previous)) {
    componentNames.take(p.name);
    for (const f of Object.values(p.files)) if (FILE_NAME.test(f)) files.take(f.slice(2, -5));
    if (p.cls && CLASS_NAME.test(p.cls)) classes.take(p.cls);
  }
  for (const name of input.taken?.components ?? []) componentNames.take(name);
  for (const f of input.taken?.files ?? []) if (FILE_NAME.test(f)) files.take(f.slice(2, -5));
  for (const cls of input.taken?.classes ?? []) if (CLASS_NAME.test(cls)) classes.take(cls);
  const components: Component[] = [];
  const registry: Shared["registry"] = new Map();
  const earlier: Shared["earlier"] = new Map();
  for (const g of groups.values()) {
    if (!g.nodes.length) continue;
    const before = g.key ? previous[g.key] : undefined;
    const name = before?.name ?? componentNames.take(pascal(g.name, "Component"));
    // Two names that clean to one class get one each, and an earlier import's class stays its component's.
    const base = before?.cls && CLASS_NAME.test(before.cls) ? before.cls : classes.take(`${prefix}-${slug(g.name, "component", 32)}`);
    const component: Component = {
      name, base, node: g.node, key: g.key, defs: g.defs, variants: [], properties: {}, props: new Map(), propNames: new Names(),
    };
    for (const [key, prop] of Object.entries(before?.props ?? {})) component.props.set(key, component.propNames.take(prop));
    const axes = variantAxes(g.nodes, g.defs);
    const axisNames = new Names(" ");
    const safeAxis = new Map(axes.map((a) => [a, axisNames.take(variantText(a, "Variant"))]));
    const values = new Map(axes.map((a) => [a, new Map<string, string>()]));
    const valueNames = new Map(axes.map((a) => [a, new Names(" ")]));
    for (const a of axes) component.properties[safeAxis.get(a)!] = [];
    // The first variant is the one Figma shows when nothing is chosen; its list starts with the last one drawn.
    const isDefault = (n: FigmaNode) => axes.length > 0 && axes.every((a) => parseVariantName(n, axes)[a] === g.defs[a]?.defaultValue);
    for (const node of [...g.nodes.filter(isDefault), ...g.nodes.filter((n) => !isDefault(n))]) {
      const raw = axes.length ? parseVariantName(node, axes) : {};
      const props: Record<string, string> = {};
      for (const a of axes) {
        const value = raw[a] ?? "";
        const known = values.get(a)!;
        if (!known.has(value)) {
          const safe = valueNames.get(a)!.take(variantText(value, "Default"));
          known.set(value, safe);
          component.properties[safeAxis.get(a)!]!.push(safe);
        }
        props[safeAxis.get(a)!] = known.get(value)!;
      }
      const tail = Object.values(props).map((v) => slug(v, "v", 24)).join("-");
      const key = meta[node.id]?.key;
      const kept = key ? before?.files[key] : undefined;
      const file = kept && FILE_NAME.test(kept) ? kept : `c/${files.take(tail ? `${slug(g.name, "component", 32)}-${tail}` : slug(g.name, "component", 32))}.html`;
      const cls = classes.take(`${base}--${tail || "default"}`);
      const variant: Variant = { node, key, raw, props, file, cls };
      component.variants.push(variant);
      registry.set(node.id, { component, props, swaps: swapsAtRest(node), node });
    }
    components.push(component);
  }
  for (const [key, p] of Object.entries(previous)) {
    if (!p.cls || !CLASS_NAME.test(p.cls) || components.some((c) => c.key === key)) continue;
    const component = { name: p.name, base: p.cls, props: new Map(Object.entries(p.props)), propNames: new Names() };
    for (const name of component.props.values()) component.propNames.take(name);
    for (const [k, v] of Object.entries(p.variants ?? {})) earlier.set(k, { component, ...v });
  }

  const shared: Shared = { libId, prefix, registry, earlier, tokens: new Tokens(styleMeta), input, meta, setMeta };
  const out = new Map<string, Uint8Array | string>();
  const reports: ConvertReport[] = [];
  const sheet: string[] = [];

  for (const component of components) {
    const report = newReport("component", component.name, component.node);
    const trees: { variant: Variant; ctx: Ctx; html: string }[] = [];
    for (const variant of component.variants) {
      const ctx = newCtx(shared, component, component.base, "assets/", report);
      const html = element(variant.node, null, ctx, true, [component.base, variant.cls], ` data-figma="${escapeAttribute(variant.node.id)}"`);
      trees.push({ variant, ctx, html });
      out.set(variant.file, `${html}\n`);
      for (const [path, bytes] of ctx.assets) out.set(path, bytes);
    }
    sheet.push(componentCss(component, trees, shared));
    reports.push(finishReport(report));
  }

  const screenOut: ConvertedScreen[] = [];
  for (const frame of screens) {
    const report = newReport("screen", frame.name ?? "", frame.id);
    const box = frame.absoluteBoundingBox;
    if (!box) { report.leftOut.add("The frame has no size."); reports.push(finishReport(report)); continue; }
    const base = classes.take(`${prefix}-${slug(frame.name ?? "", "screen", 32)}`);
    const ctx = newCtx(shared, null, base, `assets/${libId}/`, report);
    const body = element(frame, null, ctx, false, [base], ` data-figma="${escapeAttribute(frame.id)}"`);
    // The frame fills its card, so the page keeps no margin round it.
    const css = ["html, body { margin: 0; }", ...[...ctx.rules].map(([cls, rule]) => ruleText(`.${cls}`, rule)), ...ctx.extra].filter(Boolean).join("\n");
    screenOut.push({
      node: frame.id, title: frame.name ?? "", x: box.x, y: box.y, width: box.width, height: box.height,
      html: `<style>\n${css}\n</style>\n${body}\n`, assets: ctx.assets,
    });
    reports.push(finishReport(report));
  }

  const library = LibraryFileSchema.parse({
    id: libId,
    name: input.library.name,
    source: { kind: "figma", ...(input.library.fileKey ? { file: input.library.fileKey } : {}), ...(input.library.version ? { version: input.library.version } : {}) },
    license: input.library.license ?? { id: "unknown", scope: USER_IMPORT },
    styles: "styles.css",
    components: components.map((c) => ({
      name: c.name,
      properties: c.properties,
      variants: c.variants.map((v) => ({ props: v.props, file: v.file, figma: { ...figmaRef(v.node.id, v.key), swaps: swapsAtRest(v.node) } })),
      figma: { ...figmaRef(c.node, c.key), cls: c.base, props: Object.fromEntries(c.props) },
    })),
  });
  out.set("library.json", `${JSON.stringify(library, null, 2)}\n`);
  out.set("styles.css", `${sheet.filter(Boolean).join("\n\n")}\n`);
  const tokens = shared.tokens.json();
  if (tokens) out.set("tokens.json", `${JSON.stringify(tokens, null, 2)}\n`);
  return { library, files: out, screens: screenOut, reports };
}

const figmaRef = (node: string, key: string | undefined) => (key ? { node, key } : { node });

/** A variant's file as the converter names it, which is all an earlier import's name may be. */
const FILE_NAME = /^c\/[a-z0-9][a-z0-9-]*\.html$/;
/** A component's class as the converter names it, which is all an earlier import's may be. */
const CLASS_NAME = /^[a-z0-9][a-z0-9-]*$/;

/** The variant axes, in the order the set defines them, else in the order the variants' names give them. */
function variantAxes(nodes: FigmaNode[], defs: Record<string, FigmaComponentProperty>): string[] {
  const defined = Object.entries(defs).filter(([, d]) => d.type === "VARIANT").map(([k]) => k);
  if (defined.length) return defined;
  const out: string[] = [];
  for (const n of nodes) for (const k of Object.keys(parseVariantName(n, null))) if (!out.includes(k)) out.push(k);
  if (nodes.length > 1 && !out.length) return ["Variant"];
  return out;
}

/** `State=Default, Size=MD` as `{ State: "Default", Size: "MD" }`. A set whose names are not like that gets one axis of the names. */
function parseVariantName(node: FigmaNode, axes: string[] | null): Record<string, string> {
  const out: Record<string, string> = {};
  for (const pair of (node.name ?? "").split(",")) {
    const at = pair.indexOf("=");
    if (at > 0) out[pair.slice(0, at).trim()] = pair.slice(at + 1).trim();
  }
  if (axes && axes.length === 1 && axes[0] === "Variant" && !("Variant" in out)) return { Variant: node.name ?? "" };
  return out;
}

/* ── Tokens ────────────────────────────────────────────────────────────────────────────────────── */

type TokenGroup = "color" | "type" | "shadow";
const STYLE_TYPE: Record<TokenGroup, string> = { color: "FILL", type: "TEXT", shadow: "EFFECT" };
const TYPE_KEYS: [string, string][] = [["font-family", "family"], ["font-size", "size"], ["font-weight", "weight"], ["line-height", "line-height"], ["letter-spacing", "letter-spacing"]];

/**
 * A named Figma style becomes a token the first time a node uses it, with that node's value. A node
 * that names the style with the same value refers to the token, its value kept as the fallback; one
 * whose value was overridden keeps its own.
 */
class Tokens {
  private readonly names: Record<TokenGroup, Names> = { color: new Names(), type: new Names(), shadow: new Names() };
  private readonly byStyle = new Map<string, { name: string; value: string }>();
  private readonly groups: Record<TokenGroup, Record<string, string | Record<string, string | number>>> = { color: {}, type: {}, shadow: {} };

  constructor(private readonly meta: Record<string, FigmaStyleMeta>) {}

  private entry(id: string | undefined, group: TokenGroup, value: string, stored: () => string | Record<string, string | number>) {
    const meta = id ? this.meta[id] : undefined;
    if (!id || !meta || meta.styleType !== STYLE_TYPE[group]) return null;
    const key = `${group}:${id}`;
    let e = this.byStyle.get(key);
    if (!e) {
      e = { name: this.names[group].take(tokenName(meta.name ?? "") || group), value };
      this.byStyle.set(key, e);
      this.groups[group][e.name] = stored();
    }
    return e.value === value ? e.name : null;
  }

  color(id: string | undefined, literal: string): string {
    const name = this.entry(id, "color", literal, () => literal);
    return name ? `var(--color-${name}, ${literal})` : literal;
  }

  shadow(id: string | undefined, list: string[]): string[] {
    if (!list.length) return list;
    const literal = list.join(", ");
    const name = this.entry(id, "shadow", literal, () => literal);
    return name ? [`var(--shadow-${name}, ${literal})`] : list;
  }

  type(id: string | undefined, css: Css): Css {
    const picked = TYPE_KEYS.filter(([prop]) => css[prop] !== undefined);
    const value = JSON.stringify(picked.map(([prop]) => css[prop]));
    const name = this.entry(id, "type", value, () => Object.fromEntries(picked.map(([prop, k]) => {
      const v = css[prop]!;
      return [k, /^-?[\d.]+px$/.test(v) ? Number.parseFloat(v) : /^\d+$/.test(v) ? Number(v) : v];
    })));
    if (!name) return css;
    const out = { ...css };
    for (const [prop, k] of picked) out[prop] = `var(--type-${name}-${k}, ${css[prop]})`;
    return out;
  }

  json(): Record<string, unknown> | null {
    const groups = Object.entries(this.groups).filter(([, v]) => Object.keys(v).length);
    return groups.length ? Object.fromEntries(groups) : null;
  }
}

/* ── One tree: a variant or a screen ───────────────────────────────────────────────────────────── */

type Ctx = {
  shared: Shared;
  /** The component whose own property references apply; null in a screen. */
  component: Component | null;
  /** The root's class: every other class of the tree starts with it and `__`. */
  base: string;
  classes: Names;
  rules: Map<string, Css>;
  extra: string[];
  assetDir: string;
  assets: Map<string, Uint8Array | string>;
  report: ReportDraft;
  /** Boolean properties met, by their name, with whether the layer shows by default. */
  booleans: Map<string, boolean>;
  link: string | null;
  /** The turn of the turned frames drawn flat around the node being converted. */
  turned: number;
};

type ReportDraft = Omit<ConvertReport, "fontsUsed" | "fontsMissing" | "leftOut" | "drawnOut" | "unlinked"> & {
  fontsUsed: Set<string>; fontsMissing: Set<string>; leftOut: Set<string>; drawnOut: Set<string>; unlinked: Map<string, ConvertReport["unlinked"][number]>;
};

const newReport = (kind: ConvertReport["kind"], name: string, node: string): ReportDraft =>
  ({ kind, name, node, islands: [], fontsUsed: new Set(), fontsMissing: new Set(), leftOut: new Set(), drawnOut: new Set(), unlinked: new Map() });

const finishReport = (r: ReportDraft): ConvertReport => ({
  ...r, fontsUsed: [...r.fontsUsed].sort(), fontsMissing: [...r.fontsMissing].sort(), leftOut: [...r.leftOut], drawnOut: [...r.drawnOut], unlinked: [...r.unlinked.values()],
});

const newCtx = (shared: Shared, component: Component | null, base: string, assetDir: string, report: ReportDraft): Ctx => ({
  shared, component, base, classes: new Names(), rules: new Map(), extra: [], assetDir, assets: new Map(), report, booleans: new Map(), link: null, turned: 0,
});

/** A class for a part of an element: `__stroke` on the root, `-stroke` on any other. */
const part = (ctx: Ctx, cls: string, what: string): string => `${cls}${cls === ctx.base ? "__" : "-"}${what}`;

const propName = (component: Linked["component"], key: string): string => {
  if (!component.props.has(key)) component.props.set(key, component.propNames.take(slug(propertyName(key), "prop", 32)));
  return component.props.get(key)!;
};

const hasOwnPaint = (node: FigmaNode): boolean =>
  node.type !== "TEXT" && ((node.fills ?? []).some(isVisible) || (node.strokes ?? []).some(isVisible));

/** A slice of an ellipse, or a ring: `border-radius` only draws whole, filled ones. */
function isArc(node: FigmaNode): boolean {
  const arc = node.type === "ELLIPSE" ? node.arcData : undefined;
  return !!arc && (arc.innerRadius > 0 || Math.abs(arc.endingAngle - arc.startingAngle) < 2 * Math.PI - 0.001);
}

/** Whether all a frame shows lies inside its box and clear of its rounded corners, so its clip cuts nothing. */
function holdsAll(node: FigmaNode, box: FigmaBox): boolean {
  const radius = Math.min(Math.max(node.cornerRadius ?? 0, ...(node.rectangleCornerRadii ?? [])), box.width / 2, box.height / 2);
  const inset = radius * (1 - Math.SQRT1_2);
  return (node.children ?? []).filter(isVisible).every((c) => {
    const b = c.absoluteRenderBounds ?? c.absoluteBoundingBox;
    return !b || (b.x >= box.x + inset && b.y >= box.y + inset
      && b.x + b.width <= box.x + box.width - inset && b.y + b.height <= box.y + box.height - inset);
  });
}

/** Why a node must come in as Figma's SVG, or null when CSS draws it. */
function islandReason(node: FigmaNode, fonts: ReadonlySet<string>, turned: number): string | null {
  if (VECTOR_TYPES.has(node.type)) return node.type.toLowerCase().replace(/_/g, " ");
  if (isArc(node)) return "arc";
  if (node.type === "TEXT") {
    const missing = textFamilies(node).find((f) => !fonts.has(f));
    if (missing) return `font not on this Mac: ${missing}`;
  }
  if ((node.children ?? []).some((c) => c.isMask && isVisible(c))) return "mask";
  if (node.blendMode && !CSS_BLEND[node.blendMode]) return `blend ${node.blendMode.toLowerCase()}`;
  const turn = turnOf((node.rotation ?? 0) + turned);
  if (turn) {
    if ((node.children ?? []).some(isVisible) && hasAutoLayout(node)) return "turned auto layout";
    if (!unturnedSize(node.absoluteBoundingBox!, turn)) return "turned 45 degrees";
  }
  return null;
}

/**
 * One node as HTML. `own` is true while the node belongs to the component being converted, so its
 * property references are the component's; inside any instance they are that instance's component's.
 */
function element(node: FigmaNode, parent: FigmaNode | null, ctx: Ctx, own: boolean, rootClasses?: string[], rootAttrs = ""): string {
  const refs = own && ctx.component ? node.componentPropertyReferences ?? {} : {};
  if (node.visible === false && !refs.visible) return "";
  const box = node.absoluteBoundingBox;
  const name = node.name ?? node.type;
  if (!box) { ctx.report.leftOut.add(`${name} has no size, so it is left out.`); return ""; }
  const cls = rootClasses?.[0] ?? ctx.classes.take(`${ctx.base}__${slug(name, node.type.toLowerCase(), 24)}`);
  let attrs = `class="${(rootClasses ?? [cls]).join(" ")}"${rootAttrs}`;
  if (refs.visible && ctx.component) {
    const prop = propName(ctx.component, refs.visible);
    const def = ctx.component.defs[refs.visible]?.defaultValue;
    const shown = typeof def === "boolean" ? def : def === "true" ? true : def === "false" ? false : node.visible !== false;
    ctx.booleans.set(prop, shown);
    attrs += ` data-show="${prop}"${shown ? "" : ` data-off="${prop}"`}`;
  }
  if (node.type === "TEXT") for (const f of textFamilies(node)) (ctx.shared.input.fonts.has(f) ? ctx.report.fontsUsed : ctx.report.fontsMissing).add(f);

  const reason = islandReason(node, ctx.shared.input.fonts, ctx.turned);
  const { registry, earlier, meta } = ctx.shared;
  const found = node.type === "INSTANCE" && node.componentId ? registry.get(node.componentId) ?? earlier.get(meta[node.componentId]?.key ?? "") : undefined;
  const target = found && found.component !== ctx.component ? found : undefined;
  const unlinked = target ? uncarried(node, target.node) : null;
  if (unlinked) ctx.report.unlinked.set(node.id, { node: node.id, name: node.name ?? target!.component.name, reason: unlinked });
  const html = reason ? island(node, parent, ctx, cls, attrs, reason, box)
    : target && !unlinked ? host(node, parent, ctx, cls, attrs, target, box)
    : drawn(node, parent, ctx, own, cls, attrs, box);
  return refs.mainComponent && ctx.component ? `<slot name="${propName(ctx.component, refs.mainComponent)}">${html}</slot>` : html;
}

/** Text as Figma draws it. A Mac's own smoothing makes the same weight a fifth heavier. */
const FIGMA_TEXT: Css = { "-webkit-font-smoothing": "antialiased", "text-rendering": "geometricPrecision" };

/** A node CSS draws: its box, layout, paint, effects, text and children. */
function drawn(node: FigmaNode, parent: FigmaNode | null, ctx: Ctx, own: boolean, cls: string, attrs: string, box: FigmaBox): string {
  const notes = ctx.report.leftOut;
  const styles = node.styles ?? {};
  // Figma gives each node's turn relative to its parent; a turned frame is drawn flat (below), so its
  // turn is carried down to what it holds.
  const angle = turnOf((node.rotation ?? 0) + ctx.turned);
  const holds = (node.children ?? []).some(isVisible);
  const size = angle ? unturnedSize(box, angle)! : box;
  const dx = (box.width - size.width) / 2;
  const dy = (box.height - size.height) / 2;
  // The REST API's positive rotation turns clockwise on the screen, as CSS does. (Its plugin API's
  // `rotation` is the other way round.) Two frames of one file turned +15 and -15 degrees, holding the
  // same layers, put those layers' boxes 30 degrees apart clockwise from the -15 one to the +15 one.
  const turn: Css = angle ? { transform: `rotate(${+angle.toFixed(5)}rad)` } : {};
  let css: Css;
  let paint: Css;
  if (angle && !holds) {
    css = { ...placementCss(node, parent, { x: box.x + dx, y: box.y + dy, width: size.width, height: size.height }), "box-sizing": "border-box", ...turn };
    if (parent && hasAutoLayout(parent) && node.layoutPositioning !== "ABSOLUTE") css.margin = `${px(dy)} ${px(dx)}`;
    paint = css;
  } else if (angle) {
    // A turned frame: its children sit at their own boxes, which already show the turn, and its own
    // paint is a turned layer under them. Its clip is the turned rectangle.
    css = { ...placementCss(node, parent, box), "box-sizing": "border-box" };
    paint = { position: "absolute", left: px(dx), top: px(dy), width: px(size.width), height: px(size.height), "box-sizing": "border-box", ...turn };
  } else {
    css = { ...placementCss(node, parent, box), "box-sizing": "border-box", ...autoLayoutCss(node) };
    paint = css;
  }
  ctx.rules.set(cls, css);
  if (!parent) Object.assign(css, FIGMA_TEXT);

  if (node.type !== "TEXT") Object.assign(paint, background(node, ctx, size === box ? box : { ...box, ...size }));
  Object.assign(paint, radiusCss(node));
  const fx = effectsCss(node.effects ?? [], hasOwnPaint(node), notes);
  const strokeColor = solidStroke(node, ctx);
  const shadows = [...strokeShadows(node, strokeColor), ...ctx.shared.tokens.shadow(styles.effect ?? styles.effects, fx.shadows)];
  if (shadows.length) paint["box-shadow"] = shadows.join(", ");
  if (fx.filter.length) css.filter = fx.filter.join(" ");
  if (fx.backdrop) paint["backdrop-filter"] = fx.backdrop;
  if (node.strokeDashes?.length) notes.add("A dashed stroke is drawn solid.");
  if (node.opacity !== undefined && node.opacity < 1) css.opacity = String(+node.opacity.toFixed(4));
  if (node.clipsContent && !(strokeReachesOut(node) && holdsAll(node, box))) {
    if (paint === css) css.overflow = "hidden";
    else css["clip-path"] = turnedClip(box, size, angle);
  }
  const blend = node.blendMode ? CSS_BLEND[node.blendMode] : undefined;
  if (blend && blend !== "normal") css["mix-blend-mode"] = blend;
  if (node.type === "INSTANCE" && !ctx.report.unlinked.has(node.id)) {
    const meta = node.componentId ? ctx.shared.meta[node.componentId] : undefined;
    const set = meta?.componentSetId ? ctx.shared.setMeta[meta.componentSetId] : undefined;
    ctx.report.drawnOut.add(set?.name ?? meta?.name ?? node.name ?? node.id);
  }

  if (node.type === "TEXT") {
    const color = textColor(node, ctx);
    Object.assign(css, ctx.shared.tokens.type(styles.text, typeCss(node.style ?? {}, node.fills, color, notes)), textBoxCss(node));
    return `<div ${attrs}>${textContent(node, ctx, own, cls)}</div>`;
  }
  const inner = own && node.type !== "INSTANCE";
  let under = "";
  if (paint !== css) {
    const layer = ctx.classes.take(part(ctx, cls, "paint"));
    ctx.rules.set(layer, paint);
    under = `<div class="${layer}"></div>`;
  }
  const turned = ctx.turned;
  if (paint !== css) ctx.turned = angle;
  let kids = (node.children ?? []).map((c) => element(c, node, ctx, inner)).join("");
  ctx.turned = turned;
  const overlay = strokeOverlayCss(node, strokeColor, size.width, size.height, notes);
  if (overlay) {
    const stroke = ctx.classes.take(part(ctx, cls, "stroke"));
    ctx.rules.set(stroke, overlay);
    if (paint !== css) {
      notes.add("A turned frame's stroke is drawn under what it holds.");
      under = under.replace("></div>", `><div class="${stroke}"></div></div>`);
    } else kids += `<div class="${stroke}"></div>`;
  }
  return `<div ${attrs}>${under}${kids}</div>`;
}

/** The turned rectangle a turned frame clips to, as a polygon in its unturned box. */
function turnedClip(box: FigmaBox, size: { width: number; height: number }, angle: number): string {
  const [c, s] = [Math.cos(angle), Math.sin(angle)];
  const corners = [[-1, -1], [1, -1], [1, 1], [-1, 1]].map(([x, y]) => {
    const [ox, oy] = [(x! * size.width) / 2, (y! * size.height) / 2];
    return `${px(box.width / 2 + ox * c - oy * s)} ${px(box.height / 2 + ox * s + oy * c)}`;
  });
  return `polygon(${corners.join(", ")})`;
}

type Fill = { paint: FigmaPaint; i: number };

function background(node: FigmaNode, ctx: Ctx, box: FigmaBox): Css {
  const fills: Fill[] = (node.fills ?? []).map((paint, i) => ({ paint, i })).filter((f) => isVisible(f.paint));
  if (!fills.length) return {};
  const styles = node.styles ?? {};
  const only = fills.length === 1 ? fills[0]!.paint : null;
  if (only?.type === "SOLID") return { "background-color": ctx.shared.tokens.color(styles.fill ?? styles.fills, rgba(only.color, only.opacity ?? 1)) };
  const layers: Layer[] = [];
  // Figma lists fills bottom first; CSS lists the top layer first.
  for (const { paint } of [...fills].reverse()) {
    if (paint.type === "SOLID") layers.push(solidLayer(rgba(paint.color, paint.opacity ?? 1)));
    else if (paint.type === "GRADIENT_LINEAR" || paint.type === "GRADIENT_RADIAL") {
      const g = paint.type === "GRADIENT_LINEAR" ? linearGradient(paint, box.width, box.height) : radialGradient(paint, box.width, box.height);
      if (g) layers.push({ image: g });
    } else if (paint.type === "IMAGE") {
      const url = imageAsset(paint, ctx, node.name ?? node.id);
      if (url) layers.push(imageLayer(paint, url, box.width, box.height, ctx.report.leftOut));
    } else ctx.report.leftOut.add(`A ${paint.type.toLowerCase().replace(/_/g, " ")} fill is left out.`);
  }
  return layersCss(layers);
}

function solidStroke(node: FigmaNode, ctx: Ctx): string | null {
  const paint = (node.strokes ?? []).filter(isVisible).at(-1);
  if (paint?.type !== "SOLID") return null;
  const styles = node.styles ?? {};
  return ctx.shared.tokens.color(styles.stroke ?? styles.strokes, rgba(paint.color, paint.opacity ?? 1));
}

function textColor(node: FigmaNode, ctx: Ctx): string | null {
  const fills = (node.fills ?? []).filter(isVisible);
  const paint = fills.length === 1 ? fills[0]! : null;
  if (paint?.type !== "SOLID") return null;
  const styles = node.styles ?? {};
  return ctx.shared.tokens.color(styles.fill ?? styles.fills, rgba(paint.color, paint.opacity ?? 1));
}

/** The text with its styled runs, links and lists, in a slot when a text property sets it. */
function textContent(node: FigmaNode, ctx: Ctx, own: boolean, cls: string): string {
  const chars = node.characters ?? "";
  const table = node.styleOverrideTable ?? {};
  const runClasses = new Map<number, string>();
  const runs = (from: number, to: number) => runsOf(node, from, to).map((r) => {
    let text = escapeText(chars.slice(r.from, r.to)).replace(/\n/g, "<br>");
    const style = r.style ? table[String(r.style)] : undefined;
    if (style) {
      if (!runClasses.has(r.style)) {
        const run = ctx.classes.take(part(ctx, cls, "run"));
        runClasses.set(r.style, run);
        ctx.rules.set(run, typeCss(style, style.fills, null, ctx.report.leftOut));
      }
      text = `<span class="${runClasses.get(r.style)}">${text}</span>`;
    }
    return linked(style?.hyperlink, text, ctx);
  }).join("");

  const lines = linesOf(node);
  let inner: string;
  if (lines.some((l) => l.type === "ORDERED" || l.type === "UNORDERED")) {
    if (lines.some((l) => l.indent > 1)) ctx.report.leftOut.add("Nested list levels are drawn as one level.");
    const list = ctx.classes.take(part(ctx, cls, "list"));
    ctx.rules.set(list, { margin: "0", "padding-left": "1.5em" });
    const parts: string[] = [];
    for (let i = 0; i < lines.length;) {
      const type = lines[i]!.type;
      let j = i;
      while (j < lines.length && lines[j]!.type === type) j++;
      const group = lines.slice(i, j);
      if (type === "ORDERED" || type === "UNORDERED") {
        const tag = type === "ORDERED" ? "ol" : "ul";
        parts.push(`<${tag} class="${list}">${group.map((l) => `<li>${runs(l.from, l.to)}</li>`).join("")}</${tag}>`);
      } else parts.push(group.map((l) => runs(l.from, l.to)).join("<br>"));
      i = j;
    }
    inner = parts.join("");
  } else inner = runs(0, chars.length);

  inner = linked(node.style?.hyperlink, inner, ctx);
  const characters = own && ctx.component ? node.componentPropertyReferences?.characters : undefined;
  if (characters && ctx.component) inner = `<slot name="${propName(ctx.component, characters)}">${inner}</slot>`;
  // A flex text box needs one child for its vertical alignment.
  return node.style?.textAlignVertical && node.style.textAlignVertical !== "TOP" ? `<div>${inner}</div>` : inner;
}

function linked(link: { type?: string; url?: string } | undefined, html: string, ctx: Ctx): string {
  if (!link) return html;
  const href = safeLink(link.url);
  if (!href) {
    ctx.report.leftOut.add(link.url ? "A link that is not http, https or mailto is left as plain text." : "A link to another frame is left as plain text.");
    return html;
  }
  if (!ctx.link) {
    ctx.link = ctx.classes.take(`${ctx.base}__link`);
    ctx.rules.set(ctx.link, { color: "inherit", "text-decoration": "inherit" });
  }
  return `<a class="${ctx.link}" href="${escapeAttribute(href)}">${html}</a>`;
}

/** A node drawn as Figma's own SVG, at the SVG's own size: Figma grows it by outside strokes, not by the render bounds. A text is the exception. */
function island(node: FigmaNode, parent: FigmaNode | null, ctx: Ctx, cls: string, attrs: string, reason: string, box: FigmaBox): string {
  ctx.report.islands.push({ node: node.id, name: node.name ?? "", reason });
  ctx.rules.set(cls, placementCss(node, parent, box));
  const raw = ctx.shared.input.svgs?.[node.id];
  const svg = raw === undefined ? null : cleanSvg(raw);
  const tag = `data-island="${escapeAttribute(reason)}"`;
  if (!svg) {
    ctx.report.leftOut.add(`No picture of ${node.name ?? node.id} was given, so it is an empty box.`);
    return `<div ${attrs} ${tag}></div>`;
  }
  const size = svgSize(svg) ?? { width: box.width, height: box.height };
  const rb = node.absoluteRenderBounds ?? box;
  const near = (a: number, b: number) => Math.abs(a - b) < 0.6;
  let left = (box.width - size.width) / 2;
  let top = (box.height - size.height) / 2;
  // Figma scales the SVG of a text up until one side is a whole pixel; it is drawn back at the text's own size.
  const grown = node.type === "TEXT" && node.absoluteRenderBounds ? Math.min(size.width / rb.width, size.height / rb.height) : 0;
  if (grown > 0.99 && size.width - rb.width * grown < 1 && size.height - rb.height * grown < 1) {
    size.width /= grown; size.height /= grown;
    left = rb.x - box.x; top = rb.y - box.y;
  } else if (near(size.width, box.width) && near(size.height, box.height)) { left = 0; top = 0; }
  else if (near(size.width, rb.width) && near(size.height, rb.height)) { left = rb.x - box.x; top = rb.y - box.y; }
  const picture = ctx.classes.take(part(ctx, cls, "picture"));
  ctx.rules.set(picture, { position: "absolute", left: px(left), top: px(top), width: px(size.width), height: px(size.height), "max-width": "none" });
  return `<div ${attrs} ${tag}><img alt="" class="${picture}" src="${asset(ctx, svg, "svg")}"></div>`;
}

/**
 * An instance of a component in the library, as Realm's own instance: its variant, its texts and
 * booleans as `data-prop-*`, and a swapped-in instance as a child for that slot. Its size goes on the
 * element, and the component's root fills it.
 */
function host(node: FigmaNode, parent: FigmaNode | null, ctx: Ctx, cls: string, attrs: string, target: Linked, box: FigmaBox): string {
  const { component, props, swaps } = target;
  const css = placementCss(node, parent, box);
  ctx.rules.set(cls, css);
  const fill: Css = {};
  if (css.width && css.width !== "max-content") fill.width = "100%";
  if (css.height || css.flex || css["align-self"] === "stretch") fill.height = "100%";
  if (css.flex || css["align-self"] === "stretch") fill.width = "100%";
  if (Object.keys(fill).length) ctx.extra.push(ruleText(`.${cls} > .${component.base}`, fill));

  const ref = `${ctx.shared.libId}/${component.name}`;
  let out = `<div ${attrs} data-rc="${escapeAttribute(ref)}"`;
  const pairs = Object.entries(props).map(([a, v]) => `${a}=${v}`);
  if (pairs.length) out += ` data-variant="${escapeAttribute(pairs.join(", "))}"`;
  for (const [key, prop] of Object.entries(node.componentProperties ?? {})) {
    if (prop.type === "TEXT" && typeof prop.value === "string") out += ` data-prop-${propName(component, key)}="${escapeAttribute(prop.value)}"`;
    else if (prop.type === "BOOLEAN") out += ` data-prop-${propName(component, key)}="${prop.value === true || prop.value === "true"}"`;
  }
  const swapped = swapsIn(node, node).filter(({ key, child }) => {
    const value = node.componentProperties?.[key]?.value;
    return typeof value === "string" && value !== swaps[key] && child.componentId === value;
  });
  const kids = swapped.map(({ key, child, parent: p }) =>
    element(child, p, ctx, false).replace(/^<div /, `<div slot="${propName(component, key)}" `)).join("");
  return `${out}>${kids}</div>`;
}

/** What an instance's properties carry: its texts, variant, booleans and swaps. */
const CARRIED = new Set(["characters", "visible", "mainComponent", "componentProperties", "name"]);
/** What an instance may change on itself and still be drawn from its component: where it sits and how big it is. */
const OWN_PLACE = new Set([
  "width", "height", "size", "x", "y", "relativeTransform", "constraints", "layoutAlign", "layoutGrow", "layoutPositioning",
  "layoutSizingHorizontal", "layoutSizingVertical", "minWidth", "maxWidth", "minHeight", "maxHeight",
]);

/** What is drawn of a node beside its size and place. */
const LOOK = [
  "fills", "strokes", "strokeWeight", "individualStrokeWeights", "strokeAlign", "strokeDashes", "effects", "cornerRadius", "rectangleCornerRadii",
  "opacity", "blendMode", "style", "characterStyleOverrides", "styleOverrideTable", "layoutMode", "itemSpacing", "paddingTop", "paddingRight",
  "paddingBottom", "paddingLeft", "primaryAxisAlignItems", "counterAxisAlignItems",
] as const satisfies readonly (keyof FigmaNode)[];
const COMPARED = new Set<string>(LOOK);

/** A value as it is drawn: without the variable it came from, and with a float's noise rounded off. */
const drawnValue = (value: unknown) =>
  JSON.stringify(value, (key, v) => (key === "boundVariables" ? undefined : typeof v === "number" ? +v.toFixed(4) : v));

/**
 * What an instance draws differently from its variant, other than through its own properties. The
 * instance's `overrides` cannot say: a change made by the component around it is not listed, and a new
 * fill style is listed as `inheritFillStyleId` alone.
 */
function changesIn(root: FigmaNode, node: FigmaNode, main: FigmaNode, out = new Set<string>()): Set<string> {
  const refs = main.componentPropertyReferences ?? {};
  const carried = (field: string) => (refs[field] ?? "") in (root.componentProperties ?? {});
  if (node !== root) {
    if (isVisible(node) !== isVisible(main) && !carried("visible")) out.add("visible");
    if (node.componentId !== main.componentId) {
      if (!carried("mainComponent")) out.add("mainComponent");
      return out;
    }
  }
  if (!isVisible(node)) return out;
  if (node.characters !== main.characters && !carried("characters")) out.add("characters");
  for (const field of LOOK) if (drawnValue(node[field]) !== drawnValue(main[field])) out.add(field);
  // A node inside an instance is named after it: `5:6` in the component is `I<instance>;5:6` here.
  const inside = root.id.replace(/^I?/, "I").length + 1;
  const mains = new Map((main.children ?? []).map((c) => [c.id.replace(/^I/, ""), c]));
  for (const child of node.children ?? []) {
    const twin = mains.get(child.id.slice(inside));
    if (twin) changesIn(root, child, twin, out);
    else if (isVisible(child)) out.add("children");
  }
  return out;
}

/**
 * Why a `data-rc` could not draw this instance as Figma does, or null when it can: a child recoloured,
 * resized or otherwise changed beyond the component's properties, or the instance's own paint changed.
 */
function uncarried(node: FigmaNode, main: FigmaNode | undefined): string | null {
  const changes = main ? changesIn(node, node, main) : new Set<string>();
  for (const o of node.overrides ?? []) {
    for (const f of o.overriddenFields ?? []) {
      if (CARRIED.has(f) || (o.id === node.id && OWN_PLACE.has(f))) continue;
      if (main && (COMPARED.has(f) || f.startsWith("inherit"))) continue;
      changes.add(f);
    }
  }
  return changes.size ? `It changes ${[...changes].join(", ")} beyond its properties, so it is drawn here and not linked to its component.` : null;
}

/** The nodes an instance's swap properties set, each with its parent, not looking inside nested instances. */
function swapsIn(root: FigmaNode, node: FigmaNode): { key: string; child: FigmaNode; parent: FigmaNode }[] {
  const out: { key: string; child: FigmaNode; parent: FigmaNode }[] = [];
  for (const child of node.children ?? []) {
    const key = child.componentPropertyReferences?.mainComponent;
    if (key && root.componentProperties?.[key]?.type === "INSTANCE_SWAP") out.push({ key, child, parent: node });
    else if (child.type !== "INSTANCE") out.push(...swapsIn(root, child));
  }
  return out;
}

/** What each of a variant's swap properties holds before an instance changes it, by the property's key. Not looked for inside nested instances. */
function swapsAtRest(node: FigmaNode, out: Record<string, string> = {}): Record<string, string> {
  for (const child of node.children ?? []) {
    const key = child.componentPropertyReferences?.mainComponent;
    if (key && child.componentId) out[key] ??= child.componentId;
    else if (child.type !== "INSTANCE") swapsAtRest(child, out);
  }
  return out;
}

/* ── Files ─────────────────────────────────────────────────────────────────────────────────────── */

export const PICTURE_TYPES: [string, (b: Uint8Array) => boolean][] = [
  ["png", (b) => b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4e && b[3] === 0x47],
  ["jpg", (b) => b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff],
  ["gif", (b) => b[0] === 0x47 && b[1] === 0x49 && b[2] === 0x46],
  ["webp", (b) => b[0] === 0x52 && b[1] === 0x49 && b[2] === 0x46 && b[3] === 0x46 && b[8] === 0x57 && b[9] === 0x45 && b[10] === 0x42 && b[11] === 0x50],
];

function imageAsset(paint: FigmaPaint, ctx: Ctx, name: string): string | null {
  const bytes = paint.imageRef ? ctx.shared.input.images?.[paint.imageRef] : undefined;
  if (!bytes) { ctx.report.leftOut.add(`The picture filling ${name} was not given.`); return null; }
  const type = PICTURE_TYPES.find(([, is]) => is(bytes))?.[0];
  if (!type) { ctx.report.leftOut.add(`The picture filling ${name} is not a PNG, JPEG, GIF or WebP.`); return null; }
  return asset(ctx, bytes, type);
}

/** A file named by its content's hash, so the same picture is one file however many nodes use it. */
function asset(ctx: Ctx, content: Uint8Array | string, ext: string): string {
  const path = `${ctx.assetDir}${createHash("sha256").update(content).digest("hex").slice(0, 16)}.${ext}`;
  ctx.assets.set(path, content);
  return path;
}

/* ── Styles ────────────────────────────────────────────────────────────────────────────────────── */

/** A value that could end its declaration, its rule or the page's `<style>` is left out. */
const UNSAFE_VALUE = /[<>{};]/;

function ruleText(selector: string, css: Css): string {
  const body = Object.entries(css).filter(([, v]) => v !== "" && !UNSAFE_VALUE.test(v)).map(([k, v]) => `${k}: ${v};`).join(" ");
  return body ? `${selector} { ${body} }` : "";
}

/**
 * A component's part of styles.css: each element's class with what every variant that has it shares,
 * then each variant's own values under its class, and the rules that show or hide boolean layers.
 */
function componentCss(component: Component, trees: { variant: Variant; ctx: Ctx }[], shared: Shared): string {
  const byClass = new Map<string, Map<string, Css>>();
  for (const { variant, ctx } of trees) {
    for (const [cls, css] of ctx.rules) {
      if (!byClass.has(cls)) byClass.set(cls, new Map());
      byClass.get(cls)!.set(variant.cls, css);
    }
  }
  const common: string[] = [];
  const own: string[] = [];
  for (const [cls, per] of byClass) {
    const same: Css = {};
    const props = new Set([...per.values()].flatMap((c) => Object.keys(c)));
    const rest = new Map<string, Css>([...per.keys()].map((v) => [v, {}]));
    for (const prop of props) {
      const values = [...per.values()].map((c) => c[prop]);
      if (per.size === trees.length && values.every((v) => v !== undefined && v === values[0])) same[prop] = values[0]!;
      else for (const [v, c] of per) if (c[prop] !== undefined) rest.get(v)![prop] = c[prop]!;
    }
    common.push(ruleText(`.${cls}`, same));
    for (const [v, c] of rest) own.push(ruleText(cls === component.base ? `.${v}` : `.${v} .${cls}`, c));
  }
  const extra = trees.flatMap(({ ctx }) => ctx.extra);
  const booleans = new Map(trees.flatMap(({ ctx }) => [...ctx.booleans]));
  const lines = [...common, ...own, ...new Set(extra)].filter(Boolean);
  if (booleans.size) {
    const ref = `${shared.libId}/${component.name}`;
    const hide = [...booleans.keys()].map((p) => `:scope[data-prop-${p}="false" i] [data-show="${p}"], :scope:not([data-prop-${p}="true" i]) [data-off="${p}"]`);
    // Scoped to this component's instance, not reaching into instances it holds.
    lines.push(`@scope ([data-rc="${ref}"]) to (:scope [data-rc] > *) { ${hide.join(", ")} { display: none !important; } }`);
  }
  return [`/* ${component.name.replace(/\*\//g, "")} */`, ...lines].join("\n");
}
