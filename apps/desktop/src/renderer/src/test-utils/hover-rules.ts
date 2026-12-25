import { readFileSync } from "node:fs";
import { join } from "node:path";
import { rendererDir } from "./read-styles";

/**
 * Every rule in the stylesheet, read for one question: when the pointer arrives on a control, does
 * what changes ease in, and ease out again when it leaves?
 *
 * A hover eases both ways only when the element's RESTING rules transition what its `:hover` rule
 * changes, since a transition runs on the timing of the state it enters. So for each `:hover`
 * selector this finds the element it styles (the last compound), every rule that also styles that
 * element at rest, and resolves `transition-property` and `transition-duration` across them the way
 * the cascade does: by specificity, then source order, a shorthand resetting both longhands.
 */

export type Rule = { file: string; line: number; selector: string; decls: [string, string][]; order: number; media: string };
export type Compound = { tokens: string[]; pseudoElement: string };
type Parsed = { rule: Rule; alt: string; compounds: Compound[]; combinators: string[]; specificity: number };

const STYLES = "styles";

function styleFiles(): { file: string; text: string }[] {
  const dir = join(rendererDir(), STYLES);
  const index = readFileSync(join(dir, "index.css"), "utf8");
  return [...index.matchAll(/^@import "\.\/([^"]+)";$/gm)].map((m) => ({ file: m[1]!, text: readFileSync(join(dir, m[1]!), "utf8") }));
}

/** Comments and strings blanked to spaces, so offsets (and line numbers) survive. */
const uncomment = (text: string) => text.replace(/\/\*[\s\S]*?\*\//g, (c) => c.replace(/[^\n]/g, " "));
const blank = (text: string) => text.replace(/"(?:[^"\\\n]|\\.)*"|'(?:[^'\\\n]|\\.)*'/g, (s) => s.replace(/[^\n]/g, "x"));

export function splitTop(list: string, sep: string): string[] {
  const out: string[] = [];
  let depth = 0, cur = "";
  for (const ch of list) {
    if (ch === "(" || ch === "[") depth++;
    if (ch === ")" || ch === "]") depth--;
    if (ch === sep && depth === 0) { out.push(cur); cur = ""; } else cur += ch;
  }
  out.push(cur);
  return out.map((s) => s.trim()).filter(Boolean);
}

let cached: Rule[] | null = null;
export function allRules(): Rule[] {
  if (cached) return cached;
  const rules: Rule[] = [];
  let order = 0;
  for (const { file, text: raw } of styleFiles()) {
    const source = uncomment(raw);
    const text = blank(source);
    const stack: string[] = [];
    let start = 0;
    for (let i = 0; i < text.length; i++) {
      const ch = text[i];
      if (ch === "{") {
        const prelude = source.slice(start, i);
        const body = text.indexOf("}", i);
        const inner = text.indexOf("{", i + 1);
        if (!prelude.trim().startsWith("@") && (inner === -1 || inner > body)) {
          const selector = prelude.replace(/\s+/g, " ").trim();
          const line = raw.slice(0, start + prelude.length - prelude.trimStart().length).split("\n").length;
          const decls: [string, string][] = [];
          for (const d of splitTop(source.slice(i + 1, body), ";")) {
            const at = d.indexOf(":");
            if (at > 0) decls.push([d.slice(0, at).trim().toLowerCase(), d.slice(at + 1).replace(/!important/, "").trim()]);
          }
          rules.push({ file, line, selector, decls, order: order++, media: stack.join(" ") });
          i = body;
          start = body + 1;
          continue;
        }
        stack.push(prelude.replace(/\s+/g, " ").trim());
        start = i + 1;
      } else if (ch === "}") {
        stack.pop();
        start = i + 1;
      } else if (ch === ";" && stack.length === 0) {
        start = i + 1;
      }
    }
  }
  return (cached = rules);
}

/** The arguments of a functional pseudo-class that starts at `at` (the colon). */
function pseudoArgs(sel: string, at: number): { name: string; args: string; end: number } | null {
  const m = /^:{1,2}([\w-]+)\(/.exec(sel.slice(at));
  if (!m) return null;
  let depth = 0;
  for (let i = at + m[0].length - 1; i < sel.length; i++) {
    if (sel[i] === "(") depth++;
    if (sel[i] === ")" && --depth === 0) return { name: m[1]!, args: sel.slice(at + m[0].length, i), end: i + 1 };
  }
  return null;
}

/** [ids, classes, tags] folded into one number, :is/:not/:has taking their heaviest argument. */
export function specificity(sel: string): number {
  let a = 0, b = 0, c = 0;
  for (let i = 0; i < sel.length; i++) {
    const ch = sel[i]!;
    if (ch === "#") { a++; i += /^#[\w-]+/.exec(sel.slice(i))![0].length - 1; }
    else if (ch === ".") { b++; i += /^\.[\w-]+/.exec(sel.slice(i))![0].length - 1; }
    else if (ch === "[") { b++; i = sel.indexOf("]", i); }
    else if (ch === ":") {
      const fn = pseudoArgs(sel, i);
      if (fn) {
        if (["is", "not", "has"].includes(fn.name)) {
          const s = Math.max(...splitTop(fn.args, ",").map(specificity));
          a += Math.floor(s / 1e6); b += Math.floor(s / 1e3) % 1e3; c += s % 1e3;
        } else if (sel[i + 1] === ":") c++;
        else if (fn.name !== "where") b++;
        i = fn.end - 1;
      } else {
        const m = /^:{1,2}[\w-]+/.exec(sel.slice(i))!;
        if (sel[i + 1] === ":") c++; else b++;
        i += m[0].length - 1;
      }
    } else if (/[a-z*]/i.test(ch) && (i === 0 || /[\s>+~(,]/.test(sel[i - 1]!))) {
      const m = /^[\w-]+|^\*/.exec(sel.slice(i))!;
      if (m[0] !== "*") c++;
      i += m[0].length - 1;
    }
  }
  return a * 1e6 + b * 1e3 + c;
}

/** One selector with every `:is()` and `:where()` list opened into its alternatives. */
export function expand(sel: string, limit = 400): string[] {
  for (let i = 0; i < sel.length; i++) {
    if (sel[i] === "[") { i = sel.indexOf("]", i); continue; }
    if (sel[i] !== ":") continue;
    const fn = pseudoArgs(sel, i);
    if (!fn) continue;
    if (fn.name === "is" || fn.name === "where") {
      const out: string[] = [];
      for (const arg of splitTop(fn.args, ",")) {
        // An argument holding a combinator stands as the compound's whole run, which is how it matches.
        for (const rest of expand(sel.slice(0, i) + arg + sel.slice(fn.end), limit)) {
          out.push(rest);
          if (out.length >= limit) return out;
        }
      }
      return out;
    }
    i = fn.end - 1;
  }
  return [sel];
}

/** A selector cut at its combinators, each compound as its simple selectors. */
export function compounds(sel: string): { compounds: Compound[]; combinators: string[] } {
  const parts: string[] = [];
  const combinators: string[] = [];
  let depth = 0, cur = "";
  for (let i = 0; i < sel.length; i++) {
    const ch = sel[i]!;
    if (ch === "(" || ch === "[") depth++;
    if (ch === ")" || ch === "]") depth--;
    if (depth === 0 && /[\s>+~]/.test(ch)) {
      let j = i, comb = " ";
      while (j < sel.length && /[\s>+~]/.test(sel[j]!)) { if (sel[j] !== " ") comb = sel[j]!; j++; }
      if (cur) { parts.push(cur); combinators.push(comb); cur = ""; }
      i = j - 1;
      continue;
    }
    cur += ch;
  }
  if (cur) parts.push(cur);
  if (combinators.length >= parts.length) combinators.pop();
  return { compounds: parts.map(tokens), combinators };
}

function tokens(compound: string): Compound {
  const out: string[] = [];
  let pseudoElement = "";
  for (let i = 0; i < compound.length; i++) {
    const ch = compound[i]!;
    if (ch === "[") { const end = compound.indexOf("]", i); out.push(compound.slice(i, end + 1).replace(/[\s"']+/g, "")); i = end; continue; }
    if (ch === ":") {
      const fn = pseudoArgs(compound, i);
      const text = fn ? compound.slice(i, fn.end) : /^:{1,2}[\w-]+/.exec(compound.slice(i))![0];
      if (text.startsWith("::")) pseudoElement = text; else out.push(text);
      i += text.length - 1;
      continue;
    }
    const m = /^[.#]?[\w-]+|^\*/.exec(compound.slice(i));
    if (!m) continue;
    if (m[0] !== "*") out.push(m[0]);
    i += m[0].length - 1;
  }
  return { tokens: out, pseudoElement };
}

/** `:hover` on any compound, not counting a `:not(:hover)`. */
export const hovers = (sel: string) => /:hover/.test(sel.replace(/:not\((?:[^()]|\([^()]*\))*\)/g, ""));

let parsedCache: Parsed[] | null = null;
export function parsedRules(): Parsed[] {
  if (parsedCache) return parsedCache;
  const out: Parsed[] = [];
  for (const rule of allRules()) {
    for (const one of splitTop(rule.selector, ",")) {
      const spec = specificity(one);
      for (const alt of expand(one)) out.push({ rule, alt, ...compounds(alt), specificity: spec });
    }
  }
  return (parsedCache = out);
}

export const PRESSED = /:active|\[data-pressed\]|\[data-press-tracking\]/;
/** States that are not "the element at rest": a rule under one of these is a state of its own. */
const STATE = /^:(hover|active|focus|focus-visible|focus-within|checked|disabled)$|^\[data-(pressed|press-tracking)|^\.hover$/;

/** Does every simple selector of `inner` appear among `outer`'s, so that a rule on `inner` styles the element too? */
const within = (inner: string[], outer: string[]) => inner.every((t) => outer.includes(t));

/** Rules that style the hovered element at rest: same pseudo-element, and a subject the hovered one
 *  implies. */
export function restRulesFor(target: Parsed): Parsed[] {
  const subject = target.compounds.at(-1)!;
  const subjectTokens = subject.tokens.filter((t) => t !== ":hover");
  const ancestorTokens = target.compounds.slice(0, -1).flatMap((c) => c.tokens.filter((t) => t !== ":hover"));
  return parsedRules().filter((p) => {
    if (p.rule === target.rule) return false;
    // A reduced-motion block, a keyframe and a style query on a row's held state are not the rest state.
    if (/prefers-reduced-motion|@keyframes|@container style\(/.test(p.rule.media)) return false;
    if (hovers(p.alt) || PRESSED.test(p.alt)) return false;
    const own = p.compounds.at(-1)!;
    if (own.pseudoElement !== subject.pseudoElement) return false;
    if (own.tokens.some((t) => STATE.test(t))) return false;
    if (!within(own.tokens, subjectTokens)) return false;
    const theirs = p.compounds.slice(0, -1).flatMap((c) => c.tokens).filter((t) => t !== ":root" && t !== "html");
    if (theirs.some((t) => STATE.test(t))) return false;
    if (own.tokens.length === 0) return false;
    // An ancestor named by class or tag is taken to match, since the hovered control usually sits
    // there; one that names a state (an attribute, a pseudo-class) applies only when the hover
    // selector names it too.
    const named = [...ancestorTokens, ...subjectTokens];
    // A bare tag scoped somewhere else (`.sm-group > summary`) is another control, not this one.
    if (!own.tokens.some((t) => t.startsWith("."))) return theirs.every((t) => named.includes(t));
    return theirs.every((t) => /^[.\w]/.test(t) || named.includes(t));
  });
}

/** The value the cascade leaves for one property over these rules, by specificity and then order. */
export function resolveProperty(rules: Parsed[], name: string): string | undefined {
  let value: string | undefined;
  const sorted = [...rules].sort((x, y) => x.specificity - y.specificity || x.rule.order - y.rule.order);
  for (const p of sorted) for (const [n, v] of p.rule.decls) if (n === name) value = v;
  return value;
}

export type Transition = { props: string[]; durations: string[] };

function transitionItems(value: string): { prop: string; duration: string }[] {
  return splitTop(value, ",").map((item) => {
    const parts = item.match(/var\([^)]*\)|cubic-bezier\([^)]*\)|steps\([^)]*\)|[^\s]+/g) ?? [];
    const time = (t: string) => /^-?[\d.]+m?s$/.test(t) || /^var\(--(dur|wait)-/.test(t);
    const prop = parts.find((t) => !time(t) && !/^var\(--ease|^cubic-bezier|^steps|^(ease|linear|ease-in|ease-out|ease-in-out)$/.test(t)) ?? "all";
    const duration = parts.find(time) ?? "0s";
    return { prop: prop.toLowerCase(), duration };
  });
}

/** `transition-property` and `transition-duration` as the cascade leaves them over these rules. */
export function resolveTransition(rules: Parsed[]): Transition {
  let props: string[] = ["all"], durations: string[] = ["0s"];
  const sorted = [...rules].sort((x, y) => x.specificity - y.specificity || x.rule.order - y.rule.order);
  for (const p of sorted) {
    for (const [name, value] of p.rule.decls) {
      if (name === "transition") {
        if (value === "none") { props = ["all"]; durations = ["0s"]; continue; }
        const items = transitionItems(value);
        props = items.map((i) => i.prop);
        durations = items.map((i) => i.duration);
      } else if (name === "transition-property") props = splitTop(value, ",");
      else if (name === "transition-duration") durations = splitTop(value, ",");
    }
  }
  return { props, durations };
}

const ZERO = /^(0m?s|0|var\(--dur-instant\))$/;

/** The properties a transition eases (with a non-zero duration). */
export function eased(t: Transition): Set<string> {
  const out = new Set<string>();
  t.props.forEach((prop, i) => {
    const duration = t.durations[i % t.durations.length]!;
    if (!ZERO.test(duration) && prop !== "none") out.add(prop);
  });
  return out;
}

export function easedDuration(t: Transition, prop: string): string | undefined {
  const i = t.props.indexOf(prop);
  return i === -1 ? undefined : t.durations[i % t.durations.length];
}

/** A rule that styles an element only while the pointer is NOT on it is a hover written the other way. */
export const unhovers = (sel: string) => /:not\((?:[^()]|\([^()]*\))*:hover/.test(sel);

export const hoverSelectors = (): Parsed[] => parsedRules().filter((p) =>
  (hovers(p.alt) || unhovers(p.alt)) && !p.rule.media.includes("prefers-reduced-motion") && p.rule.decls.length > 0);

export type { Parsed };
