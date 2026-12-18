import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";

/** The Hugeicons Pro pack. It is an optional dependency: pnpm installs it where the registry token is
 *  set and skips it everywhere else (docs/dev/hugeicons.md). */
export const HUGEICONS_PRO = "@hugeicons-pro/core-stroke-rounded";
/** The Pro Solid Rounded pack a space's tile draws its glyph from, and the 4.4.0 copy for the names the
 *  outline map takes from 4.4.0. Optional the same way, and the free install has no solid set at all. */
export const HUGEICONS_PRO_SOLID = "@hugeicons-pro/core-solid-rounded";
export const HUGEICONS_PRO_SOLID_V4 = "@hugeicons-pro/core-solid-rounded-v4";

/** Whether this checkout has a Pro pack. pnpm leaves a skipped optional dependency's link pointing at
 *  nothing, which resolves as missing, the same as no link at all. */
export function hasHugeiconsPro(pack = HUGEICONS_PRO): boolean {
  try {
    createRequire(import.meta.url).resolve(pack);
    return true;
  } catch {
    return false;
  }
}

/** For a Vite config's `resolve.alias`: `#hugeicons` is the Pro pack where that is installed, and both
 *  solid imports are `hugeicons-solid-pro.js`, the tile glyphs out of the two Pro solid packs, where both
 *  are. With no alias, the import is this package's own file through its `imports`: `#hugeicons` is
 *  `hugeicons.ts`, the free pack, and both solid imports are `hugeicons-solid.ts`. */
export function hugeiconsAlias(): Record<string, string> {
  const alias: Record<string, string> = {};
  if (hasHugeiconsPro()) alias["#hugeicons"] = HUGEICONS_PRO;
  if (hasHugeiconsPro(HUGEICONS_PRO_SOLID) && hasHugeiconsPro(HUGEICONS_PRO_SOLID_V4)) {
    const solid = fileURLToPath(new URL("./hugeicons-solid-pro.js", import.meta.url));
    alias["#hugeicons-solid"] = solid;
    alias["#hugeicons-solid-v4"] = solid;
  }
  return alias;
}
