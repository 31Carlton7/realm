# Hugeicons
Icons come from `@hugeicons/react` and a Hugeicons Stroke Rounded pack, which `packages/ui/src/Icon.tsx` imports from `#hugeicons`:

- `@hugeicons-pro/core-stroke-rounded` where it is installed. The Pro registry needs a token: put the registry + token lines in `~/.npmrc` (user-level) or in a `.npmrc` at repo root (see `.npmrc.example`); never commit the repo `.npmrc`.
- `@hugeicons/core-free-icons` (MIT) everywhere else, through `packages/ui/src/hugeicons.ts`, under the same export names.

A space's tile holds a white Solid Rounded glyph (design.md, Icons). `Icon` draws one when it is passed `solid`, from its `solidIcons` map, which imports `#hugeicons-solid` and `#hugeicons-solid-v4`:

- `@hugeicons-pro/core-solid-rounded` (1.2.1, the stroke pack's version) and `@hugeicons-pro/core-solid-rounded-v4`, an alias for the same package at 4.4.0, where they are installed. The 4.4.0 copy draws the six names `Icon` takes from `@hugeicons/core-free-icons-v4` (home-09, folder, star, user, mic, terminal), so each filled glyph is its outline's shape. The alias costs about 134 MB and 24k files per install.
  The bundler reads them through `packages/ui/src/hugeicons-solid-pro.js`, which names each glyph a tile draws from its own file in the pack: a pack's root is a 10–13 MB index that rollup would parse whole. A solid glyph added to `Icon.tsx` goes in that list too; `hugeicons.test.ts` fails until it does.
- `packages/ui/src/hugeicons-solid.ts` everywhere else. Hugeicons publishes no free solid set, so it answers both imports with the outline glyph each name draws today.

The Pro packs are optional dependencies, so `pnpm install` without the token skips them and the one lockfile installs either way. pnpm says nothing about the skip (it still lists the package as added); the desktop build does, with `[hugeicons] the Pro pack is not installed; drawing the free pack` and `[hugeicons] the Pro solid pack is not installed; space tiles draw their outline glyph`. CI checks that all three packs installed on every run that has the secret. A release checkout needs `pnpm install` with the token first: `pnpm release` runs no install.

`hugeiconsAlias()` (`packages/ui/src/hugeicons-pack.ts`) is how a Vite config swaps each `#hugeicons…` import for its Pro pack: the renderer build and the desktop and ui test configs use it. The typecheck reads `hugeicons.ts` either way, so a glyph only the Pro pack draws fails it until `hugeicons.ts` names a free stand-in (its comment says how). `packages/ui/src/hugeicons.test.ts` checks that every name `Icon.tsx` imports is in the free pack and, where it is installed, the Pro pack, and that the glyphs drawn are the installed pack's own.

Keep the free and Pro stroke packs on the same version. At 1.2.1 the free pack's glyphs are the Pro pack's path for path, so a build without the token draws the same outlines; only space tiles differ, outline instead of solid. The iPhone's marks (`apps/ios/scripts/marks.mjs`, drawn from whichever pack is installed) match either.
