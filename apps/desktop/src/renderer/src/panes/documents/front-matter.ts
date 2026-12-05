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
