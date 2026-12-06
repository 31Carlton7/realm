/**
 * Just enough XML for the AWS query APIs (EC2, STS): elements, text and entities. Attributes are
 * skipped, since nothing Realm reads from those responses is carried in one.
 */
export type XmlNode = { name: string; text: string; children: XmlNode[] };

const ENTITIES: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: "\"", apos: "'" };
const decode = (s: string) => s.replace(/&(#x[0-9a-f]+|#\d+|\w+);/gi, (m, e: string) =>
  e[0] === "#" ? String.fromCodePoint(e[1] === "x" || e[1] === "X" ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10)) : ENTITIES[e] ?? m);

export function parseXml(xml: string): XmlNode {
  const root: XmlNode = { name: "#document", text: "", children: [] };
  const stack: XmlNode[] = [root];
  const tag = /<(\/?)([A-Za-z_][\w:.-]*)[^>]*?(\/?)>|<\?[\s\S]*?\?>|<!--[\s\S]*?-->|<!\[CDATA\[([\s\S]*?)\]\]>/g;
  let last = 0;
  for (let m = tag.exec(xml); m; m = tag.exec(xml)) {
    const top = stack[stack.length - 1]!;
    top.text += decode(xml.slice(last, m.index));
    last = tag.lastIndex;
    if (m[4] !== undefined) { top.text += m[4]; continue; }
    if (!m[2]) continue;
    if (m[1]) { if (stack.length > 1) stack.pop(); continue; }
    const node: XmlNode = { name: m[2].replace(/^.*:/, ""), text: "", children: [] };
    top.children.push(node);
    if (!m[3]) stack.push(node);
  }
  return root;
}

export const child = (n: XmlNode | undefined, name: string): XmlNode | undefined => n?.children.find((c) => c.name === name);
export const children = (n: XmlNode | undefined, name: string): XmlNode[] => n?.children.filter((c) => c.name === name) ?? [];
export const text = (n: XmlNode | undefined, name: string): string | null => {
  const c = child(n, name);
  return c ? c.text.trim() : null;
};

/** The first element with this name anywhere under `n`, depth first. */
export function find(n: XmlNode, name: string): XmlNode | undefined {
  for (const c of n.children) {
    if (c.name === name) return c;
    const deeper = find(c, name);
    if (deeper) return deeper;
  }
  return undefined;
}
