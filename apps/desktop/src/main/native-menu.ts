import { nativeImage, type NativeImage } from "electron";

/**
 * Menus main opens over a browser pane's page and the OS draws: password autofill and security codes
 * (password-autofill.ts). The app's own menus are drawn in the window (`Menu.tsx`).
 *
 * A row with an `id` answers that id when it is chosen; a row without one is a line of information,
 * drawn, never chosen.
 *
 * The rows are built from what a page offered, so they are checked rather than trusted: labels clipped, a
 * bounded number of rows and levels, accelerators only in a shape Electron accepts (shown, never
 * registered — the binding already lives elsewhere), icons only as PNG data URLs.
 */
export type NativeMenuItem =
  | { type: "separator" }
  | { separator: true }
  | {
      id?: string; label: string; enabled?: boolean; checked?: boolean; accelerator?: string;
      /** The row's tooltip — a menu row's `title`. */
      toolTip?: string;
      /** A PNG data URL, drawn as a template image in the menu's own ink. */
      icon?: string;
      /** The icon keeps its own colours: an app's icon, not a glyph. */
      iconColor?: boolean;
      submenu?: NativeMenuItem[];
    };

export type NativeMenuAnchor = { x: number; y: number };

export type MenuTemplateItem = {
  type?: "separator" | "checkbox";
  label?: string;
  enabled?: boolean;
  checked?: boolean;
  accelerator?: string;
  registerAccelerator?: boolean;
  toolTip?: string;
  icon?: NativeImage;
  submenu?: MenuTemplateItem[];
  click?: () => void;
};

export const MENU_LABEL_MAX = 64;
/** Bounds one request, not a design limit: a model list is the longest menu the app draws. */
export const MENU_ITEMS_MAX = 100;
export const MENU_DEPTH_MAX = 3;
const ID_MAX = 200;
const TOOLTIP_MAX = 300;
const ICON_MAX = 128 * 1024;
const ICON_PREFIX = "data:image/png;base64,";
/** Electron's accelerator vocabulary, and nothing that could be anything else. */
const ACCELERATOR = /^[A-Za-z0-9+\-=[\],./;'`\\]{1,32}$/;

/**
 * How long a closed menu waits before answering "nothing chosen". macOS closes the menu and THEN
 * delivers the action, so a pick has to be able to arrive second and still win.
 */
export const MENU_CLOSE_GRACE_MS = 100;

export function clipMenuLabel(label: string): string {
  const flat = label.replace(/\s+/g, " ").trim();
  return flat.length > MENU_LABEL_MAX ? `${flat.slice(0, MENU_LABEL_MAX - 1)}…` : flat;
}

const isSeparator = (row: Record<string, unknown>): boolean => row.type === "separator" || row.separator === true;

/** 2x: 16pt, not 32. A glyph is a template image, drawn in the menu's own ink rather than black. */
function menuIcon(dataUrl: string, template: boolean): NativeImage {
  const image = nativeImage.createFromBuffer(Buffer.from(dataUrl.slice(ICON_PREFIX.length), "base64"), { scaleFactor: 2 });
  image.setTemplateImage(template);
  return image;
}

/** The row's glyph, when it sent one that is a PNG data URL of a sane size and that decodes. */
function rowIcon(row: Record<string, unknown>): NativeImage | undefined {
  if (typeof row.icon !== "string" || !row.icon.startsWith(ICON_PREFIX) || row.icon.length > ICON_MAX) return undefined;
  try { return menuIcon(row.icon, row.iconColor !== true); } catch { return undefined; /* an icon that will not decode is a row without one */ }
}

export function menuTemplate(items: unknown, pick: (id: string) => void, depth = 0): MenuTemplateItem[] {
  if (!Array.isArray(items) || depth >= MENU_DEPTH_MAX) return [];
  const out: MenuTemplateItem[] = [];
  for (const raw of items.slice(0, MENU_ITEMS_MAX)) {
    const row = raw as Record<string, unknown> | null;
    if (!row || typeof row !== "object") continue;
    if (isSeparator(row)) {
      if (out.length > 0 && out[out.length - 1]!.type !== "separator") out.push({ type: "separator" });
      continue;
    }
    if (typeof row.label !== "string" || row.label.trim() === "") continue;
    const label = clipMenuLabel(row.label);
    const id = typeof row.id === "string" && row.id !== "" && row.id.length <= ID_MAX ? row.id : null;
    const enabled = row.enabled !== false;
    if (Array.isArray(row.submenu)) {
      const submenu = menuTemplate(row.submenu, pick, depth + 1);
      // An empty submenu is an arrow that opens onto nothing; a disabled row says the same honestly.
      const icon = rowIcon(row);
      out.push({ label, enabled: enabled && submenu.length > 0, ...(icon ? { icon } : {}), ...(submenu.length > 0 ? { submenu } : {}) });
      continue;
    }
    const item: MenuTemplateItem = { label, enabled: enabled && id !== null };
    if (typeof row.checked === "boolean") { item.type = "checkbox"; item.checked = row.checked; }
    // Shown, never registered: a popup's shortcut is a reminder of the binding that already exists
    // elsewhere, and registering it here would make the menu a second owner of the key.
    if (typeof row.accelerator === "string" && ACCELERATOR.test(row.accelerator)) {
      item.accelerator = row.accelerator;
      item.registerAccelerator = false;
    }
    if (typeof row.toolTip === "string" && row.toolTip.trim() !== "") item.toolTip = row.toolTip.slice(0, TOOLTIP_MAX);
    const icon = rowIcon(row);
    if (icon) item.icon = icon;
    if (id !== null) item.click = () => pick(id);
    out.push(item);
  }
  while (out.length > 0 && out[out.length - 1]!.type === "separator") out.pop();
  return out;
}

/** A window-relative point in CSS pixels, rounded, or null for anything else. */
export function menuAnchor(at: unknown): NativeMenuAnchor | null {
  const p = at as { x?: unknown; y?: unknown } | null;
  if (!p || typeof p.x !== "number" || typeof p.y !== "number" || !Number.isFinite(p.x) || !Number.isFinite(p.y)) return null;
  return { x: Math.max(0, Math.round(p.x)), y: Math.max(0, Math.round(p.y)) };
}

/**
 * Pop the menu and answer with the id chosen, or null once it closed without one. A choice is never
 * read as a dismissal: the close's null waits out the grace, and the first answer is the only one.
 */
export function popupNativeMenu(
  items: unknown,
  at: unknown,
  popup: (template: MenuTemplateItem[], at: NativeMenuAnchor, onClose: () => void) => void,
): Promise<string | null> {
  return new Promise((resolve) => {
    let settled = false;
    const settle = (id: string | null) => { if (!settled) { settled = true; resolve(id); } };
    const point = menuAnchor(at);
    const template = menuTemplate(items, settle);
    if (!point || template.length === 0) { settle(null); return; }
    popup(template, point, () => { setTimeout(() => settle(null), MENU_CLOSE_GRACE_MS); });
  });
}
