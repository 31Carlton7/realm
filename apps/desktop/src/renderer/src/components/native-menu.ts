/** Helpers that turn a rendered `Menu` row into what an OS menu can draw (main/native-menu.ts). */

const MODIFIERS: Record<string, string> = { "⌘": "Command", "⇧": "Shift", "⌥": "Alt", "⌃": "Control" };
const NAMED_KEYS: Record<string, string> = {
  "⏎": "Return", "↩": "Return", "⌫": "Backspace", "⌦": "Delete", "⎋": "Escape", "⇥": "Tab",
  "←": "Left", "→": "Right", "↑": "Up", "↓": "Down", Space: "Space",
  Enter: "Return", Esc: "Escape", Tab: "Tab", Backspace: "Backspace", Del: "Delete",
  PgUp: "PageUp", PgDn: "PageDown", Home: "Home", End: "End",
};
/** The modifiers as Linux and Windows spell a hint out ("Ctrl+Shift+F", `displayKeyChord`). */
const WORD_MODIFIERS: Record<string, string> = { Ctrl: "Control", Win: "Super", Super: "Super", Alt: "Alt", Shift: "Shift" };

/**
 * A row's shortcut HINT ("⌘⇧F") as an Electron accelerator ("Command+Shift+F"), so the OS menu
 * right-aligns it in the system's own glyphs. Display only — main passes `registerAccelerator: false`
 * and the binding stays in the keymap (keys/). A hint this cannot read is dropped rather than guessed: a
 * wrong shortcut printed on a menu is worse than none.
 */
export function acceleratorFor(hint: string): string | undefined {
  const mods: string[] = [];
  let rest = hint;
  while (rest.length > 0 && MODIFIERS[rest[0]!]) { mods.push(MODIFIERS[rest[0]!]!); rest = rest.slice(1); }
  const words = hint.split("+");
  if (mods.length === 0 && words.length > 1 && words.slice(0, -1).every((w) => WORD_MODIFIERS[w])) {
    mods.push(...words.slice(0, -1).map((w) => WORD_MODIFIERS[w]!));
    rest = words[words.length - 1]!;
  }
  const key = NAMED_KEYS[rest]
    ?? (/^[A-Za-z0-9]$/.test(rest) ? rest.toUpperCase() : undefined)
    ?? (/^F([1-9]|1[0-9]|2[0-4])$/.test(rest) ? rest : undefined)
    ?? (/^[\\/,.;'[\]=`-]$/.test(rest) ? rest : undefined);
  return key ? [...mods, key].join("+") : undefined;
}

/**
 * A row's label as one line of text. Labels are React nodes — "Mode" beside the current mode's chip,
 * a connector's name beside its health — and an OS menu takes a string, so each separate run of text
 * becomes a part, joined the way a Mac menu joins a name to its detail.
 */
export function menuLabelText(el: Element): string {
  const parts: string[] = [];
  const walker = el.ownerDocument.createTreeWalker(el, NodeFilter.SHOW_TEXT);
  for (let n = walker.nextNode(); n; n = walker.nextNode()) {
    const t = n.textContent?.replace(/\s+/g, " ").trim();
    if (t) parts.push(t);
  }
  return parts.join(" — ");
}

/** What a Mac menu spends on padding beyond its widest label, as NSMenu.size measures it. */
const ROW_CHROME = 42;
/** What a menu spends on the icon column, when any row has an icon. */
const ICON_SLOT = 22;
/** What a menu spends on the arrow column, when any row opens a submenu. */
const SUBMENU_ARROW = 31;
/** What a label is taken to measure, a character at a time, at the system's menu type. */
const CHARACTER = 6;
/** The gap before a menu's shortcut column, and what each glyph of a shortcut takes (a key named in words counts as three). */
const SHORTCUT_GAP = 20;
const SHORTCUT_GLYPH = 12;

/** How wide the OS draws a menu of these rows, in the points the OS draws in. */
function menuWidth(rows: NativeMenuItem[]): number {
  const labelled = rows.filter((r): r is Extract<NativeMenuItem, { label: string }> => "label" in r);
  const label = Math.max(0, ...labelled.map((r) => r.label.length * CHARACTER));
  const shortcut = Math.max(0, ...labelled.map((r) => {
    if (!r.accelerator) return 0;
    const keys = r.accelerator.split("+");
    return SHORTCUT_GAP + SHORTCUT_GLYPH * (keys.length - 1 + (keys[keys.length - 1]!.length > 1 ? 3 : 1));
  }));
  return ROW_CHROME + label + shortcut
    + (labelled.some((r) => r.icon) ? ICON_SLOT : 0)
    + (labelled.some((r) => r.submenu) ? SUBMENU_ARROW : 0);
}

/**
 * Where an OS menu opens for a control, in the page's pixels. A Mac menu hangs from the top-left of
 * the point it is given and is only as wide as its rows, which the page cannot see; a control at a
 * column's right edge that asks for `align="right"` (the sidebar's ···) would have its menu run out
 * over the page beside it. So its right edge is set against the control's by the widest row. The OS
 * draws the menu at its own size whatever the page's zoom, and main scales the point by the zoom, so
 * the width is taken off in pixels that zoom back to the points it was measured in.
 */
export function nativeMenuPoint(anchor: { left: number; right: number; bottom: number }, align: "left" | "right", rows: NativeMenuItem[], zoom: number): { x: number; y: number } {
  const y = anchor.bottom + 4;
  if (align === "left") return { x: anchor.left, y };
  return { x: Math.max(0, Math.round(anchor.right - menuWidth(rows) / zoom)), y };
}

const iconCache = new Map<string, Promise<string | undefined>>();

/**
 * A row's glyph as a 32px PNG — 16pt at 2x — in black on transparent, for main to mark as a template
 * image so the menu draws it in its own ink. The icon set strokes in `currentColor`, so stating the
 * colour on the root is all it takes to make the SVG stand alone outside the document.
 */
export function rasteriseIcon(svg: SVGSVGElement): Promise<string | undefined> {
  const copy = svg.cloneNode(true) as SVGSVGElement;
  copy.setAttribute("xmlns", "http://www.w3.org/2000/svg");
  copy.setAttribute("width", "32");
  copy.setAttribute("height", "32");
  copy.setAttribute("style", "color:#000");
  copy.removeAttribute("class");
  for (const path of copy.querySelectorAll('[fill^="var("]')) path.setAttribute("fill", "currentColor");
  const markup = new XMLSerializer().serializeToString(copy);
  let pending = iconCache.get(markup);
  if (!pending) {
    pending = new Promise<string | undefined>((resolve) => {
      const img = new Image();
      img.onload = () => {
        try {
          const canvas = document.createElement("canvas");
          canvas.width = canvas.height = 32;
          const g = canvas.getContext("2d");
          if (!g) return resolve(undefined);
          g.drawImage(img, 0, 0, 32, 32);
          resolve(canvas.toDataURL("image/png"));
        } catch { resolve(undefined); }
      };
      img.onerror = () => resolve(undefined);
      img.src = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(markup)}`;
    });
    iconCache.set(markup, pending);
  }
  return pending;
}
