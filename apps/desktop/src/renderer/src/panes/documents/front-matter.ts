import type { DOMOutputSpec } from "@tiptap/pm/model";

/**
 * A document's YAML front-matter as properties a reader can scan: each key with its value, a list's
 * items, and a nested map's own keys under its parent.
 *
 * This is the subset of YAML that front-matter is written in, not a YAML parser. Anything outside it —
 * anchors, a list of maps, a line that is not `key: value` — makes the whole block come back null, and
 * the caller shows the source as it is rather than half of it as properties.
 */
export interface Property {
  key: string;
  /** The scalar after the colon, unquoted. Empty when the key holds a list or a map instead. */
  value: string;
  items: string[];
  children: Property[];
}

const indentOf = (line: string): number => line.length - line.trimStart().length;

function unquote(v: string): string {
  const t = v.trim();
  if (t.length >= 2 && t.startsWith('"') && t.endsWith('"')) {
    try { return String(JSON.parse(t)); } catch { return t.slice(1, -1); }
  }
  if (t.length >= 2 && t.startsWith("'") && t.endsWith("'")) return t.slice(1, -1).replace(/''/g, "'");
  return t;
}

/** `[a, "b, c", d]` as its items; null when the brackets hold something nested. */
function flowList(v: string): string[] | null {
  const inner = v.slice(1, -1).trim();
  if (inner === "") return [];
  if (/[[\]{}]/.test(inner)) return null;
  return [...inner.matchAll(/\s*("(?:[^"\\]|\\.)*"|'(?:[^']|'')*'|[^,]+)/g)].map((m) => unquote(m[1]!)).filter((s) => s !== "");
}

/** The front-matter block, fences included, as properties; null when any line is outside the subset. */
export function readProperties(block: string): Property[] | null {
  const lines = block.split(/\r?\n/);
  if (lines[0]?.trim() !== "---" || lines.at(-1)?.trim() !== "---") return null;
  const body = lines.slice(1, -1);
  const top: Property[] = [];
  /** The keys a deeper line can belong to, outermost first. */
  const open: { indent: number; prop: Property }[] = [];

  for (let i = 0; i < body.length; i++) {
    const line = body[i]!;
    const trimmed = line.trim();
    if (trimmed === "" || trimmed.startsWith("#")) continue;
    const indent = indentOf(line);
    while (open.length && open.at(-1)!.indent >= indent && !(trimmed.startsWith("- ") && open.at(-1)!.indent === indent)) open.pop();
    const parent = open.at(-1)?.prop;

    if (trimmed === "-" || trimmed.startsWith("- ")) {
      if (!parent || parent.value !== "" || parent.children.length) return null;
      const item = trimmed.slice(1).trim();
      if (/^[\w.-]+:(\s|$)/.test(item)) return null;
      parent.items.push(unquote(item));
      continue;
    }

    const m = /^([^:#][^:]*?):(?:\s+(.*))?$/.exec(trimmed);
    if (!m) return null;
    const rest = (m[2] ?? "").trim();
    const prop: Property = { key: unquote(m[1]!), value: "", items: [], children: [] };
    if (parent) {
      if (parent.value !== "" || parent.items.length) return null;
      parent.children.push(prop);
    } else {
      top.push(prop);
    }

    const scalar = /^([|>])[+-]?$/.exec(rest);
    if (scalar) {
      const kept: string[] = [];
      while (i + 1 < body.length && (body[i + 1]!.trim() === "" || indentOf(body[i + 1]!) > indent)) kept.push(body[++i]!.trim());
      while (kept.length && kept.at(-1) === "") kept.pop();
      prop.value = kept.join(scalar[1] === ">" ? " " : "\n");
    } else if (rest.startsWith("[") && rest.endsWith("]")) {
      const items = flowList(rest);
      if (!items) return null;
      prop.items = items;
    } else if (/^[&*!{]/.test(rest)) {
      return null;
    } else if (rest !== "") {
      prop.value = unquote(/^["']/.test(rest) ? rest : rest.replace(/\s+#.*$/, ""));
    } else {
      open.push({ indent, prop });
    }
  }
  return top;
}

const DATE = /^(\d{4})-(\d{2})-(\d{2})(?:[T ](\d{2}):(\d{2})(?::\d{2}(?:\.\d+)?)?(Z|[+-]\d{2}:?\d{2})?)?$/;
const URL_VALUE = /^https?:\/\/\S+$/;
const IDENTIFIER = /^(?:[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}|[0-9a-f]{12,})$/i;

/** A date or a timestamp as a reader says it, or null when the value is not one. A bare date is the
 *  calendar day written, never shifted by the time zone. */
export function readableDate(value: string): string | null {
  const m = DATE.exec(value);
  if (!m) return null;
  const [, y, mo, d, h] = m;
  const when = h === undefined ? new Date(Number(y), Number(mo) - 1, Number(d)) : new Date(value.replace(" ", "T"));
  if (Number.isNaN(when.getTime())) return null;
  return when.toLocaleString(undefined, h === undefined
    ? { month: "short", day: "numeric", year: "numeric" }
    : { month: "short", day: "numeric", year: "numeric", hour: "numeric", minute: "2-digit" });
}

/** One scalar drawn as what it is: a date, a link, a yes or no, an identifier, or words. */
function valueSpec(key: string, value: string): DOMOutputSpec {
  const date = readableDate(value);
  if (date) return ["time", { dateTime: value, title: value }, date];
  if (URL_VALUE.test(value)) return ["a", { href: value, target: "_blank", rel: "noreferrer" }, value];
  if (value === "true" || value === "false") {
    return ["span", { class: "documents-task-box", role: "checkbox", "aria-checked": value, "aria-disabled": "true", "aria-label": key }];
  }
  if (IDENTIFIER.test(value)) return ["code", {}, value];
  return ["span", {}, value];
}

export function propertiesSpec(properties: Property[]): DOMOutputSpec {
  return ["dl", {}, ...properties.map((p): DOMOutputSpec => ["div", { class: "documents-prop" },
    ["dt", {}, p.key],
    ["dd", {},
      ...(p.value ? [valueSpec(p.key, p.value)] : []),
      ...(p.items.length ? [["span", { class: "documents-prop-items" }, ...p.items.map((item): DOMOutputSpec => ["span", { class: "documents-prop-item" }, item])] as DOMOutputSpec] : []),
      ...(p.children.length ? [propertiesSpec(p.children)] : [])],
  ])];
}
