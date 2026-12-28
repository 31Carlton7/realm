import { fileURLToPath } from "node:url";

/** The Hugeicons Pro pack. It is an optional dependency: pnpm installs it where the registry token is
 *  set and skips it everywhere else (docs/dev/hugeicons.md). */
export const HUGEICONS_PRO = "@hugeicons-pro/core-stroke-standard";
/** The same Stroke Standard set at 4.4.0, for the names `Icon.tsx` takes from 4.4.0 (`#hugeicons-v4`). */
export const HUGEICONS_PRO_V4 = "@hugeicons-pro/core-stroke-standard-v4";
/** The Pro Solid Standard pack a space's tile draws its glyph from, and the 4.4.0 copy for the names the
 *  outline map takes from 4.4.0. Optional the same way, and the free install has no solid set at all. */
export const HUGEICONS_PRO_SOLID = "@hugeicons-pro/core-solid-standard";
export const HUGEICONS_PRO_SOLID_V4 = "@hugeicons-pro/core-solid-standard-v4";

/** Whether this checkout has a Pro pack. pnpm leaves a skipped optional dependency's link pointing at
 *  nothing, which resolves as missing, the same as no link at all. */
export function hasHugeiconsPro(pack = HUGEICONS_PRO): boolean {
  try {
    // Not `import { createRequire } from "node:module"`: the server bundles this package beside its own
    // banner's import of it, and a second one stops the bundle parsing (bundle-banner.test.ts).
    const { createRequire } = process.getBuiltinModule("node:module") as typeof import("node:module");
    // Not `import { createRequire } from "node:module"`: the server bundle inlines this package beside a
    // banner that already imports it, and a second import is a SyntaxError at boot (bundle-banner.test.ts).
    const { createRequire } = process.getBuiltinModule("node:module") as typeof import("node:module");
    createRequire(import.meta.url).resolve(pack);
    return true;
  } catch {
    return false;
  }
}

/** For a Vite config's `resolve.alias`: `#hugeicons` is the Pro pack where that is installed,
 *  `#hugeicons-v4` is `hugeicons-v4-pro.js`, Icon.tsx's 4.4.0 names out of the Pro 4.4.0 pack, where that
 *  is, and both solid imports are `hugeicons-solid-pro.js`, the tile glyphs out of the two Pro solid packs,
 *  where both are. With no alias, the import is this package's own file through its `imports`:
 *  `#hugeicons` is `hugeicons.ts` and `#hugeicons-v4` is `hugeicons-v4.ts`, the free packs, and both solid
 *  imports are `hugeicons-solid.ts`. */
export function hugeiconsAlias(): Record<string, string> {
  const alias: Record<string, string> = {};
  if (hasHugeiconsPro()) alias["#hugeicons"] = HUGEICONS_PRO;
  if (hasHugeiconsPro(HUGEICONS_PRO_V4)) alias["#hugeicons-v4"] = fileURLToPath(new URL("./hugeicons-v4-pro.js", import.meta.url));
  if (hasHugeiconsPro(HUGEICONS_PRO_SOLID) && hasHugeiconsPro(HUGEICONS_PRO_SOLID_V4)) {
    const solid = fileURLToPath(new URL("./hugeicons-solid-pro.js", import.meta.url));
    alias["#hugeicons-solid"] = solid;
    alias["#hugeicons-solid-v4"] = solid;
  }
  return alias;
}
