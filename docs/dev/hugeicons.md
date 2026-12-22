# Hugeicons
Icons come from `@hugeicons/react` and the Hugeicons Stroke Standard packs, which `packages/ui/src/Icon.tsx` imports from `#hugeicons` (1.2.1) and `#hugeicons-v4` (4.4.0):

- `@hugeicons-pro/core-stroke-standard`, and `@hugeicons-pro/core-stroke-standard-v4` (an alias for it at 4.4.0), where they are installed. The Pro registry needs a token: put the registry + token lines in `~/.npmrc` (user-level) or in a `.npmrc` at repo root (see `.npmrc.example`); never commit the repo `.npmrc`.
  The bundler reads the 4.4.0 names through `packages/ui/src/hugeicons-v4-pro.js`, which names each glyph from its own file in the pack, for the reason given for the solid packs below. A name added to `Icon.tsx`'s `#hugeicons-v4` imports goes in that list too; `hugeicons.test.ts` fails until it does.
- `@hugeicons/core-free-icons` and its 4.4.0 copy (MIT) everywhere else, through `packages/ui/src/hugeicons.ts` and `hugeicons-v4.ts`, under the same export names.

A space's tile holds a white Solid Standard glyph (design.md, Icons). `Icon` draws one when it is passed `solid`, from its `solidIcons` map, which imports `#hugeicons-solid` and `#hugeicons-solid-v4`:

- `@hugeicons-pro/core-solid-standard` (1.2.1, the stroke pack's version) and `@hugeicons-pro/core-solid-standard-v4`, an alias for the same package at 4.4.0, where they are installed. The 4.4.0 copy draws the six names `Icon`'s tiles take from `#hugeicons-v4` (home-09, folder, star, user, mic, terminal), so each filled glyph is its outline's shape. The alias costs about 134 MB and 24k files per install.
  The bundler reads them through `packages/ui/src/hugeicons-solid-pro.js`, which names each glyph a tile draws from its own file in the pack: a pack's root has rollup load the whole pack, and one root more than the 1.2.1 stroke pack's no longer fits the Mac runner's heap. A solid glyph added to `Icon.tsx` goes in that list too; `hugeicons.test.ts` fails until it does.
- `packages/ui/src/hugeicons-solid.ts` everywhere else. Hugeicons publishes no free solid set, so it answers both imports with the free outline of each name.

The Pro packs are optional dependencies, so `pnpm install` without the token skips them and the one lockfile installs either way. pnpm says nothing about the skip (it still lists the package as added); the desktop build does, with `[hugeicons] the Pro pack is not installed; drawing the free pack` and `[hugeicons] the Pro solid pack is not installed; space tiles draw their outline glyph`. CI checks that all four packs installed on every run that has the secret. A release checkout needs `pnpm install` with the token first: `pnpm release` runs no install.

`hugeiconsAlias()` (`packages/ui/src/hugeicons-pack.ts`) is how a Vite config swaps each `#hugeicons…` import for its Pro pack: the renderer build and the desktop and ui test configs use it. The typecheck reads `hugeicons.ts` either way, so a glyph only the Pro pack draws fails it until `hugeicons.ts` names a free stand-in (its comment says how). `packages/ui/src/hugeicons.test.ts` checks that every name `Icon.tsx` imports is in the free pack and, where it is installed, the Pro pack, and that the glyphs drawn are the installed pack's own.

Keep the free and Pro packs on the same versions, so the two installs draw the same names. Hugeicons publishes no free Stroke Standard set, so a build without the token is not the same drawing: it draws the free Stroke Rounded glyphs, the same shapes with rounded corners, and space tiles in outline instead of solid.

Pro artwork is never committed: the repo is public, and Pro glyphs reach a build only through the token-installed packs. So anything that writes glyphs into a tracked file draws them from the free pack. The iPhone's marks (`apps/ios/scripts/marks.mjs`) are generated into the committed asset catalog, so they are the free Stroke Rounded drawings whatever is installed.
