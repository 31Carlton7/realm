import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

/**
 * The boot mark's colours, kept from the last time a window painted its theme.
 *
 * The boot mark (renderer index.html) covers a window from its first frame until Realm has painted,
 * and it stands on the theme's own ground. The theme is the person's setting, which the renderer
 * only learns from the server once its bundle has run — long after that first frame. So each window
 * with panes reports the colours its theme resolved to (`boot-colors:set`), main keeps them in
 * userData, and the next window is started with them on its command line (`--realm-boot`), where the
 * preload hands them to the page as CSS before anything is drawn.
 */
export type BootColors = { ground: string; mark: string; shine: string };

const FILE = "boot-colors.json";
const HEX = /^#[0-9a-f]{6}$/;

/** Realm's own theme solved the same way (colour.css), for a window opened before any has painted: a
 *  first launch, or a home whose kept colours were lost. */
export const DEFAULT_BOOT_COLORS: Record<"dark" | "light", BootColors> = {
  dark: { ground: "#17181a", mark: "#313234", shine: "#6c6f75" },
  light: { ground: "#f6f6f6", mark: "#e0e0e1", shine: "#8e8f90" },
};

export const isBootColors = (v: unknown): v is BootColors => {
  if (typeof v !== "object" || v === null) return false;
  const { ground, mark, shine } = v as Record<string, unknown>;
  return [ground, mark, shine].every((c) => typeof c === "string" && HEX.test(c));
};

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

/** The command-line argument a window's renderer is started with, and the preload's reading of it. */
export const bootColorsArgument = (c: BootColors): string => `--realm-boot=${c.ground},${c.mark},${c.shine}`;

export function parseBootColors(value: string | undefined): BootColors | null {
  const [ground, mark, shine, ...rest] = value?.split(",") ?? [];
  const colors = { ground, mark, shine };
  return rest.length === 0 && isBootColors(colors) ? colors : null;
}

/** What the preload puts in the page before its first paint; index.html's `#boot` reads it. */
export const bootColorsCss = (c: BootColors): string =>
  `:root { --boot-ground: ${c.ground}; --boot-mark: ${c.mark}; --boot-shine: ${c.shine}; }`;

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
