import { readStyles } from "./read-styles";

/**
 * The value the stylesheet's cascade gives an element for a property: jsdom lays nothing out and
 * resolves no specificity, so a rule one selector heavier in another file (the Library page's column
 * taking a pane's scroller's height) is invisible to it. This reads every rule out of the stylesheet,
 * keeps the ones whose selector the element matches, and lets the heaviest, then the latest, win, as
 * the browser does. Media and container queries are taken as matching, and `!important` is ignored.
 */

type Rule = { selector: string; order: number; decls: Map<string, string> };

let rules: Rule[] | null = null;

function splitTop(list: string, sep: string): string[] {
  const out: string[] = [];
  let depth = 0, cur = "";
  for (const ch of list) {
    if (ch === "(") depth++;
    if (ch === ")") depth--;
    if (ch === sep && depth === 0) { out.push(cur); cur = ""; } else cur += ch;
  }
  out.push(cur);
  return out.map((s) => s.trim()).filter(Boolean);
}

function allRules(): Rule[] {
  if (rules) return rules;
  const css = readStyles().replace(/\/\*[\s\S]*?\*\//g, "");
  rules = [];
  let order = 0;
  for (const m of css.matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
    const decls = new Map<string, string>();
    for (const decl of splitTop(m[2]!, ";")) {
      const at = decl.indexOf(":");
      if (at > 0) decls.set(decl.slice(0, at).trim(), decl.slice(at + 1).replace(/!important/, "").trim());
    }
    for (const selector of splitTop(m[1]!.replace(/\s+/g, " "), ",")) rules.push({ selector, order: order++, decls });
  }
  return rules;
}

/** [ids, classes and attributes and pseudo-classes, types], as Selectors 4 counts them. */
export function specificity(selector: string): [number, number, number] {
  let s = selector;
  const sum: [number, number, number] = [0, 0, 0];
  // :is(), :not() and :has() count as their heaviest argument; :where() counts nothing.
  s = s.replace(/:where\((?:[^()]|\([^()]*\))*\)/g, "");
  s = s.replace(/:(?:is|not|has)\(((?:[^()]|\([^()]*\))*)\)/g, (_, inner: string) => {
    const best = splitTop(inner, ",").map(specificity).sort((a, b) => b[0] - a[0] || b[1] - a[1] || b[2] - a[2])[0] ?? [0, 0, 0];
    sum[0] += best[0]; sum[1] += best[1]; sum[2] += best[2];
    return " ";
  });
  s = s.replace(/\([^()]*\)/g, "");
  sum[0] += (s.match(/#[\w-]+/g) ?? []).length;
  sum[1] += (s.match(/\.[\w-]+|\[[^\]]*\]|(?<!:):[\w-]+/g) ?? []).length;
  sum[2] += (s.match(/(?:^|[\s>+~])[a-zA-Z][\w-]*|::[\w-]+/g) ?? []).length;
  return sum;
}

function matches(el: Element, selector: string): boolean {
  if (selector.startsWith("@") || selector.includes("::")) return false;
  try { return el.matches(selector); } catch { return false; }
}

/** `flex` as its three longhands, the way the shorthand expands them. */
function expandFlex(value: string): Record<string, string> {
  if (value === "none") return { "flex-grow": "0", "flex-shrink": "0", "flex-basis": "auto" };
  if (value === "auto") return { "flex-grow": "1", "flex-shrink": "1", "flex-basis": "auto" };
  const parts = value.split(/\s+/);
  const number = (p: string | undefined) => p !== undefined && /^[\d.]+$/.test(p);
  const grow = number(parts[0]) ? parts.shift()! : "1";
  const shrink = number(parts[0]) ? parts.shift()! : "1";
  return { "flex-grow": grow, "flex-shrink": shrink, "flex-basis": parts[0] ?? "0%" };
}

/** The cascaded value of `property` on `el`, or undefined when no rule sets it. */
export function cascaded(el: Element, property: string): string | undefined {
  let best: { spec: [number, number, number]; order: number; value: string } | null = null;
  for (const rule of allRules()) {
    let value = rule.decls.get(property);
    if (value === undefined && property.startsWith("flex-") && rule.decls.has("flex")) value = expandFlex(rule.decls.get("flex")!)[property];
    if (value === undefined || !matches(el, rule.selector)) continue;
    const spec = specificity(rule.selector);
    if (!best || (spec[0] - best.spec[0] || spec[1] - best.spec[1] || spec[2] - best.spec[2] || rule.order - best.order) > 0) best = { spec, order: rule.order, value };
  }
  return best?.value;
}
