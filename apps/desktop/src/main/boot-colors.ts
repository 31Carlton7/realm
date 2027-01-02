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
// Keep the third field compatible with saved 4.0 window colours. Only ground and mark go to CSS.
export type BootColors = { ground: string; mark: string; shine: string };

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

/** The command-line argument a window's renderer is started with, and the preload's reading of it. */
export const bootColorsArgument = (c: BootColors): string => `--realm-boot=${c.ground},${c.mark},${c.shine}`;

export function parseBootColors(value: string | undefined): BootColors | null {
  const [ground, mark, shine, ...rest] = value?.split(",") ?? [];
  const colors = { ground, mark, shine };
  return rest.length === 0 && isBootColors(colors) ? colors : null;
}

/** What the preload puts in the page before its first paint; index.html's `#boot` reads it. */
export const bootColorsCss = (c: BootColors): string =>
  `:root { --boot-ground: ${c.ground}; --boot-mark: ${c.mark}; }`;
