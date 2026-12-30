/**
 * Names from a Figma file made safe for where they go. A file's layer, component, property and style
 * names are somebody else's text: they reach file names, class names, slot names and HTML only through
 * these.
 */

/** Lower-case letters, digits and single dashes, at most `max` long: safe in a path, a class and an attribute name. */
export function slug(text: string, fallback: string, max = 40): string {
  const out = text.normalize("NFKD").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, max).replace(/-+$/, "");
  return out || fallback;
}

/** `1.0 Button Primary` as `ButtonPrimary`: letters and digits, starting with a capital. */
export function pascal(text: string, fallback: string): string {
  const words = text.normalize("NFKD").replace(/[^A-Za-z0-9]+/g, " ").trim().split(" ").filter(Boolean);
  const out = words.map((w) => w[0]!.toUpperCase() + w.slice(1)).join("").replace(/^[0-9]+/, "").slice(0, 60);
  return out || fallback;
}

/** Hands out names, each once: a name already taken gets `-2`, `-3` (or `2`, `3` with no dash). */
export class Names {
  private readonly taken = new Set<string>();
  constructor(private readonly joiner = "-") {}

  take(name: string): string {
    let out = name;
    for (let n = 2; this.taken.has(out.toLowerCase()); n++) out = `${name}${this.joiner}${n}`;
    this.taken.add(out.toLowerCase());
    return out;
  }
}

/** A Figma property's name without the `#12:3` Figma adds to keep it unique. */
export const propertyName = (key: string): string => key.replace(/#[^#]*$/, "");

/** A variant axis or value as `data-variant` can carry it: no comma or equals sign, no space at the ends. */
export const variantText = (text: string, fallback: string): string =>
  text.replace(/[,=]/g, " ").replace(/\s+/g, " ").trim().slice(0, 80) || fallback;

export const escapeText = (s: string): string => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
export const escapeAttribute = (s: string): string => escapeText(s).replace(/"/g, "&quot;");

/** A font family as a quoted CSS string. Only letters, digits, spaces and `-_.'` survive. */
export function fontFamily(family: string): string {
  const safe = family.normalize("NFKC").replace(/[^\p{L}\p{N} _.'-]/gu, "").replace(/'/g, "\\'").trim();
  return safe ? `'${safe}'` : "sans-serif";
}

/** A link a text may carry: http, https or mailto only. */
export function safeLink(url: string | undefined): string | null {
  if (!url) return null;
  try {
    const parsed = new URL(url.trim());
    return ["http:", "https:", "mailto:"].includes(parsed.protocol) ? parsed.href : null;
  } catch {
    return null;
  }
}
