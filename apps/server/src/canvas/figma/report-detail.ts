import type { FigmaReport, LibraryFile } from "@realm/contracts";
import type { FigmaNode, FigmaNodes } from "./types";

/*
 * What an import's report needs that the converter and the check do not say in a form a person can
 * read: which empty boxes are layers hidden in Figma, how many variants of a picture component did not
 * match and which differed most, and the name Figma gives each part.
 */

type Layer = { node: string; name: string };
type Placed = { hidden: boolean; toggled: Layer | null };

/**
 * Every layer of the nodes' trees by id: whether it or a layer round it is hidden, and the hidden
 * layer a boolean property turns on, when there is one: that is the layer a person knows by name.
 */
function placesOf(nodes: FigmaNodes): Map<string, Placed> {
  const out = new Map<string, Placed>();
  const visit = (n: FigmaNode, above: Placed) => {
    const off = n.visible === false;
    const toggles = off && !!n.componentPropertyReferences?.visible;
    const here = { hidden: above.hidden || off, toggled: above.toggled ?? (toggles ? { node: n.id, name: n.name ?? "" } : null) };
    if (!out.has(n.id)) out.set(n.id, here);
    for (const c of n.children ?? []) visit(c, here);
  };
  for (const entry of Object.values(nodes)) if (entry?.document) visit(entry.document, { hidden: false, toggled: null });
  return out;
}

const emptyBox = (name: string) => `No picture of ${name} was given, so it is an empty box.`;

/**
 * The layers of each report that came in as empty boxes because they are hidden in Figma, which draws
 * no picture of a hidden layer. The hidden layer a property turns on is kept in `hidden`, once; one
 * nothing can turn on never shows, so it is not reported at all. Either way the "no picture" line goes.
 */
export function withHidden(reports: readonly FigmaReport[], nodes: FigmaNodes, svgs: Readonly<Record<string, string>>): FigmaReport[] {
  const places = placesOf(nodes);
  return reports.map((r) => {
    const empty = r.islands.filter((i) => svgs[i.node] === undefined);
    const hidden = empty.filter((i) => places.get(i.node)?.hidden);
    if (!hidden.length) return r;
    const shown = new Set(empty.filter((i) => !places.get(i.node)?.hidden).map((i) => i.name || i.node));
    const gone = new Set(hidden.map((i) => i.name || i.node).filter((n) => !shown.has(n)).map(emptyBox));
    const toggled = new Map<string, Layer>();
    for (const i of hidden) {
      const layer = places.get(i.node)!.toggled;
      if (layer && !toggled.has(layer.node)) toggled.set(layer.node, layer);
    }
    return {
      ...r,
      leftOut: r.leftOut.filter((line) => !gone.has(line)),
      ...(toggled.size ? { hidden: [...toggled.values()] } : {}),
    };
  });
}

type Miss = { weight: number; what: string };

/**
 * One variant's reason, as the check gives it ("It does not look like Figma's: a shape differs over
 * 312 px² (40 allowed); …"), as its worst difference in a designer's words and how far past what is
 * allowed it went. A variant that could not be drawn or is another size weighs most.
 */
export function variantMiss(why: string): Miss {
  if (why.startsWith("Our picture is")) return { weight: Infinity, what: "it comes out a different size from Figma's" };
  if (why.startsWith("It could not be drawn")) return { weight: Infinity, what: "Realm could not draw it" };
  if (why.startsWith("Its picture could not be read")) return { weight: Infinity, what: "its picture could not be read" };
  const misses = why.replace(/^It does not look like Figma's:\s*/, "").replace(/\.$/, "").split("; ");
  let worst: Miss = { weight: 0, what: "it does not look like Figma's" };
  for (const m of misses) {
    const n = /([\d.]+)\s*(?:px²|px|%)[^(]*\(([\d.]+)[^)]*allowed\)\s*$/.exec(m);
    const weight = n ? Number(n[1]) / Math.max(Number(n[2]), 0.001) : 1;
    if (weight > worst.weight) worst = { weight, what: m.replace(/\s*\([^)]*allowed\)\s*$/, "").replace(" differs over ", " is drawn differently over ") };
  }
  return worst;
}

type Component = LibraryFile["components"][number];

/**
 * A component that came in as Figma's picture, from the reason the check wrote on it: how many of its
 * variants did not match, of how many, and the one that differed most with what differed. The check
 * writes each failed variant as "<its values>: <why>" in the variants' order, so the variants' own
 * values are what split it. Null when the component is not a picture.
 */
export function pictureDetail(c: Component): { failed: number; variants: number; worst: { name: string; what: string } } | null {
  const why = (c as { picture?: { why?: unknown } }).picture?.why;
  if (typeof why !== "string" || !c.variants.length) return null;
  const label = (v: Component["variants"][number]) => Object.values(v.props).join(", ") || c.name;
  const starts: { at: number; v: Component["variants"][number] }[] = [];
  let from = 0;
  for (const v of c.variants) {
    const head = `${label(v)}: `;
    const at = why.indexOf(head, from);
    if (at < 0 || (at > 0 && why.slice(at - 2, at) !== ". ")) continue;
    starts.push({ at, v });
    from = at + head.length;
  }
  if (!starts.length) return null;
  let worst: (Miss & { name: string }) | null = null;
  for (const [i, s] of starts.entries()) {
    const text = why.slice(s.at + label(s.v).length + 2, starts[i + 1]?.at ?? why.length).trim();
    const miss = variantMiss(text);
    if (!worst || miss.weight > worst.weight) worst = { ...miss, name: Object.values(s.v.props).join(" / ") || c.name };
  }
  return { failed: starts.length, variants: c.variants.length, worst: { name: worst!.name, what: worst!.what } };
}

/** The name Figma gives a top-level node, where it is not the name the import made from it. Angle brackets are dropped so raw markup is never written into library files. */
export function figmaNameOf(nodes: FigmaNodes, node: string, made: string): string | undefined {
  const raw = nodes[node]?.document?.name;
  if (typeof raw !== "string") return undefined;
  const name = raw.replace(/[<>]/g, "").trim();
  return name && name !== made ? name : undefined;
}
