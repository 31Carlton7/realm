/* The Solid Standard glyphs `Icon.tsx` draws on a space's tile (`#hugeicons-solid`, and
   `#hugeicons-solid-v4` for the names its outline map takes from 4.4.0).

   Solid Standard is Pro only: Hugeicons publishes no free solid set. Where the Pro packs are installed
   (docs/dev/hugeicons.md) the bundler puts `@hugeicons-pro/core-solid-standard` and its 4.4.0 copy in
   this module's place (`hugeiconsAlias` in hugeicons-pack.ts). Everywhere else this module answers both
   imports with the outline each name draws today, so a build without the token draws the tile's glyph
   in outline, as it always has. Every typecheck reads this file, with the Pro packs or without them.
*/
export * from "@hugeicons/core-free-icons";
export { Folder01Icon, Home09Icon, StarIcon, Mic01Icon, UserIcon, ComputerTerminal01Icon } from "@hugeicons/core-free-icons-v4";
