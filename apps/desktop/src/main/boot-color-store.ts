import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { DEFAULT_BOOT_COLORS, isBootColors, type BootColors } from "./boot-colors";

// Keep file access in main. The sandboxed preload imports the color parser before exposing Realm.
const FILE = "boot-colors.json";

export function savedBootColors(dir: string, read = (p: string) => readFileSync(p, "utf8")): BootColors | null {
  try {
    const raw: unknown = JSON.parse(read(join(dir, FILE)));
    return isBootColors(raw) ? { ground: raw.ground, mark: raw.mark, shine: raw.shine } : null;
  } catch {
    return null;
  }
}

/** What a window's boot mark is drawn in: the kept colours, or Realm's own theme in the appearance
 *  the window opens in. */
export const bootColorsFor = (dir: string, dark: boolean, read?: (path: string) => string): BootColors =>
  savedBootColors(dir, read) ?? DEFAULT_BOOT_COLORS[dark ? "dark" : "light"];

/**
 * `boot-colors:set` — the colours a window's theme resolved to, once its store has booted and on every
 * change. Taken only from a window with panes: the quick chat panel stands on the desktop, not on a
 * ground. Written only when they change, since every theme input re-sends them.
 */
export function registerBootColors(deps: {
  on: (channel: string, fn: (e: { sender: unknown }, ...args: unknown[]) => void) => void;
  fromWindow: (sender: unknown) => boolean;
  dir: string;
  read?: (path: string) => string;
  write?: (path: string, data: string) => void;
}): void {
  const { on, fromWindow, dir, read, write = writeFileSync } = deps;
  let last = JSON.stringify(savedBootColors(dir, read));
  on("boot-colors:set", (e, colors) => {
    if (!isBootColors(colors) || !fromWindow(e.sender)) return;
    const json = JSON.stringify({ ground: colors.ground, mark: colors.mark, shine: colors.shine });
    if (json === last) return;
    last = json;
    try { write(join(dir, FILE), json); } catch { /* the next launch opens on Realm's own theme, as a first launch does */ }
  });
}
