import { readFileSync, readdirSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { defineConfig } from "electron-vite";
import type { Plugin } from "vite";
import react from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";
import { HUGEICONS_PRO_SOLID, HUGEICONS_PRO_SOLID_V4, hasHugeiconsPro, hugeiconsAlias } from "../../packages/ui/src/hugeicons-pack";
import { scaleTextSizes } from "./src/renderer/src/theme/text-scale";
import { APP_ICON_IDS } from "./src/main/app-icon";
import { allReleaseNotes, releaseNotes } from "./src/main/whats-new-notes";

/** KaTeX ships each of its 20 faces three times — woff2, woff and truetype — and Vite emits every
 *  file the stylesheet names, so importing it unchanged puts 60 font files and ~1.1MB in the bundle
 *  to serve one format. The renderer is Chromium and only Chromium; it has read woff2 since v36.
 *
 *  Rewriting the `src:` list here rather than vendoring a forked copy of katex.min.css keeps the
 *  package the single source of truth: a KaTeX upgrade brings its own positioning CSS with it, and
 *  there is no local copy to drift out of step with the renderer that emits the markup. */
const katexWoff2Only = (): Plugin => ({
  name: "realm:katex-woff2-only",
  enforce: "pre",
  transform(code: string, id: string) {
    if (!id.includes("katex") || !id.endsWith(".css")) return null;
    const out = code.replace(/,\s*url\([^)]*\.(?:woff|ttf)\)\s*format\("(?:woff|truetype)"\)/g, "");
    return out === code ? null : { code: out, map: null };
  },
});
/** The UI and code text-size preferences reach every size the stylesheet states by multiplying it at
 *  build time — see `theme/text-scale.ts`.
 *  At the default sizes the multiplier is 1 and the stylesheet renders exactly as written.
 *
 *  Vite inlines the area imports into styles/index.css before this transform runs. */
const textScale = (): Plugin => ({
  name: "realm:text-scale",
  transform(code: string, id: string) {
    if (!/[\\/]src[\\/]renderer[\\/]src[\\/]styles[\\/][^?]+\.css(?:\?.*)?$/.test(id)) return null;
    return { code: scaleTextSizes(code), map: null };
  },
});
/** The files pdf.js reads at run time rather than imports: the Adobe CMaps a CJK PDF needs, the
 *  standard fonts a PDF that embeds none is drawn in, and the WASM decoders for JPX and JBIG2 scans
 *  (with their plain-JS fallbacks) and ICC colour. They are copied beside index.html under `pdfjs/`
 *  and served from there in dev, so the renderer finds them at one relative URL either way
 *  (panes/documents/pdf-source.ts). Without them a CJK PDF draws boxes and a scan draws nothing.
 *  `quickjs-eval` is left out: it runs a PDF's own JavaScript, which Realm never enables. */
const PDFJS_DIRS = ["cmaps", "standard_fonts", "wasm", "iccs"] as const;
const pdfjsRoot = (): string => dirname(createRequire(import.meta.url).resolve("pdfjs-dist/package.json"));
const pdfjsFiles = (): { name: string; file: string }[] => PDFJS_DIRS.flatMap((dir) =>
  readdirSync(join(pdfjsRoot(), dir)).filter((f) => !f.startsWith("quickjs-eval"))
    .map((f) => ({ name: `pdfjs/${dir}/${f}`, file: join(pdfjsRoot(), dir, f) })));
const pdfjsAssets = (): Plugin => ({
  name: "realm:pdfjs-assets",
  configureServer(server) {
    const files = new Map(pdfjsFiles().map((f) => [`/${f.name}`, f.file]));
    server.middlewares.use((req, res, next) => {
      const file = files.get((req.url ?? "").split("?")[0]!);
      if (!file) return next();
      res.setHeader("content-type", file.endsWith(".wasm") ? "application/wasm" : file.endsWith(".js") ? "text/javascript" : "application/octet-stream");
      res.end(readFileSync(file));
    });
  },
  generateBundle() {
    for (const f of pdfjsFiles()) this.emitFile({ type: "asset", fileName: f.name, source: readFileSync(f.file) });
  },
});
/** The version this build is, its part of CHANGELOG.md and every release before it, for the What's new
 *  sheet (main/whats-new.ts). Read here so the sheet is the build's own notes and needs no network. */
const here = dirname(fileURLToPath(import.meta.url));
const appVersion = (JSON.parse(readFileSync(join(here, "package.json"), "utf8")) as { version: string }).version;
const changelog = readFileSync(join(here, "../../CHANGELOG.md"), "utf8");
const releases = allReleaseNotes(changelog);
const earlier = releases.slice(releases.findIndex((r) => r.version === appVersion) + 1);
const whatsNew = { version: appVersion, notes: releaseNotes(changelog, appVersion), earlier };
/** The glyphs are the Hugeicons Pro pack's where the owner's registry token installed it, and the free
 *  pack's, under the same names, everywhere else (packages/ui/src/hugeicons.ts). The build says which,
 *  because a token that has lapsed fails nothing: pnpm skips a pack it can no longer fetch. */
if (!hasHugeiconsPro()) console.warn("[hugeicons] the Pro pack is not installed; drawing the free pack (docs/dev/hugeicons.md)");
/** A space's tile holds a Solid Standard glyph, and only the Pro packs draw one. Without them the tiles
 *  draw their outline (packages/ui/src/hugeicons-solid.ts), which a release must not ship unannounced. */
if (!hasHugeiconsPro(HUGEICONS_PRO_SOLID) || !hasHugeiconsPro(HUGEICONS_PRO_SOLID_V4)) {
  console.warn("[hugeicons] the Pro solid pack is not installed; space tiles draw their outline glyph (docs/dev/hugeicons.md)");
}
export default defineConfig({
  // __REALM_SIGNED_BUILD__ feeds the updater gate (src/main/updater.ts): true only when the build
  // env carries signing credentials — the same CSC_* vars electron-builder signs from — so a signed
  // `pnpm dist` flips the gate's `signed` input with zero code changes (Plan 15 W1/W3).
  main: {
    define: {
      __REALM_SIGNED_BUILD__: JSON.stringify(Boolean(process.env.CSC_LINK || process.env.CSC_NAME)),
      __REALM_DOCK_ICONS__: JSON.stringify(Object.fromEntries(APP_ICON_IDS.map((id) => [
        id, readFileSync(join(here, "src/renderer/src/assets/app-icons", `${id}.png`), "base64"),
      ]))),
      __REALM_WHATS_NEW__: JSON.stringify(whatsNew),
    },
    // quiet-windows is its own entry as well, for a live check that boots Electron without Realm's
    // main (scripts/lib/live-app.mjs) and still has to stay off the screen.
    build: { rollupOptions: { input: { index: "src/main/index.ts", "quiet-windows": "src/main/quiet-windows.ts" } } },
  },
  // One CommonJS file, so Realm's windows can load it sandboxed (main/index.ts): a sandboxed preload
  // may require nothing but electron, so everything else it imports is bundled in.
  preload: {
    plugins: [{
      name: "realm:sandboxed-preload",
      generateBundle(_, bundle) {
        for (const chunk of Object.values(bundle)) {
          if (chunk.type !== "chunk") continue;
          const unsupported = [...chunk.imports, ...chunk.dynamicImports].filter((id) => id !== "electron");
          if (unsupported.length) this.error(`Sandboxed preload cannot load ${unsupported.join(", ")}`);
        }
      },
    }],
    build: { rollupOptions: { output: { format: "cjs", entryFileNames: "[name].cjs", inlineDynamicImports: true } } },
  },
  // host 127.0.0.1 so the dev-server / HMR socket matches the renderer CSP (connect-src 127.0.0.1 only)
  // Tailwind v4 runs in the renderer only (Plan 9 W1): electron-vite composes vite plugins per target.
  // electron-vite leaves every target unminified; the renderer is the one a person waits on, so it is
  // minified. `keepNames` keeps function names through the mangling, because the app picker names the
  // React components that drew an element from them (app-pick/describe.ts).
  // Vite pre-bundles dependencies for dev at chrome87 whatever build.target says, and noVNC awaits at
  // its top level, which chrome87 cannot; the renderer is a current Chromium, so dev targets esnext.
  renderer: {
    plugins: [katexWoff2Only(), textScale(), pdfjsAssets(), react(), tailwindcss()],
    resolve: { alias: hugeiconsAlias() },
    server: { host: "127.0.0.1" },
    optimizeDeps: { esbuildOptions: { target: "esnext" } },
    // The opening's see-through layer is a page of its own (src/renderer/opening.html), so it paints
    // before the server is up without loading the app.
    build: { minify: "esbuild", rollupOptions: { input: { index: join(here, "src/renderer/index.html"), opening: join(here, "src/renderer/opening.html") } } },
    esbuild: { keepNames: true },
  },
});
