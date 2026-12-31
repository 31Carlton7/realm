import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { defineConfig } from "tsup";

/** The release this server ships in: the desktop app's version, which `system.info`, `realm status` and a
 *  paired phone report. The server's own package stays 0.0.1 because it is never published on its own. */
export const appVersion = (JSON.parse(readFileSync(new URL("../desktop/package.json", import.meta.url), "utf8")) as { version: string }).version;

/** What a computer checks its download of this release against (computers/install-file.ts): each tarball's
 *  and the Mac zip's SHA-256 from SHA256SUMS and the pinned `claude` packages from claude.json, as the CI artifact
 *  realm-server-linux has them. `pnpm release:server` puts that artifact in apps/desktop/release/server
 *  before the app is built. Only this version's tarballs count; with no artifact there, there are none. */
export function serverInstall(dir: string, version: string) {
  const sums = join(dir, "SHA256SUMS");
  const sha256: Record<string, string> = {};
  for (const line of existsSync(sums) ? readFileSync(sums, "utf8").split("\n") : []) {
    const [hash, file] = line.split(/\s+/);
    if (hash && (file?.startsWith(`realm-server-${version}-linux-`) || file === `Realm-${version}-arm64-mac.zip`)) sha256[file] = hash;
  }
  const claudeJson = join(dir, "claude.json");
  const claude = Object.keys(sha256).length && existsSync(claudeJson) ? JSON.parse(readFileSync(claudeJson, "utf8")) as Record<string, unknown> : {};
  return { sha256, claude };
}
export const serverInstallDir = fileURLToPath(new URL("../desktop/release/server", import.meta.url));

export default defineConfig({
  // figma-score-worker.js and import-reader.js sit beside main.js, where canvas/figma/fidelity.ts and
  // import/reader.ts start them as threads.
  entry: { main: "src/main.ts", realm: "src/realm.ts", "figma-score-worker": "src/canvas/figma/score-worker.ts", "import-reader": "src/import/reader-worker.ts" }, format: ["esm"], target: "node22", platform: "node",
  outDir: "dist", clean: true, sourcemap: true, external: ["node-pty", "@anthropic-ai/claude-agent-sdk", "@modelcontextprotocol/sdk"], noExternal: ["@realm/contracts", "@realm/adapters", "@realm/remote", "@realm/ui", "@realm/view", "@xterm/headless", "uqr", "papaparse", "parse5"],
  // node:sqlite has no unprefixed alias; keep the node: protocol on builtin imports.
  removeNodeProtocol: false,
  define: { __REALM_VERSION__: JSON.stringify(appVersion), __REALM_SERVER_INSTALL__: JSON.stringify(serverInstall(serverInstallDir, appVersion)) },
  // `@xterm/headless` is CJS, and tsup leaves anything in `dependencies` external by default — so it
  // shipped as a bare `import { Terminal } from "@xterm/headless"` in an ESM bundle, which Node
  // refuses at load: "Named export 'Terminal' not found". Bundling it makes esbuild resolve that name
  // at BUILD time, where a failure is a build error rather than an app that will not start.
  //
  // Nothing in the suite could have caught this. Vitest resolves the import through its own
  // transform, and `pnpm build` compiles the bundle without ever executing it — the first run is the
  // packaged app's. Verified by booting dist/main.js on a scratch REALM_HOME.
  // `@realm/remote` (Plan 28) points `main` at its TypeScript sources, like the two workspace packages
  // before it: left external, the bundle would import a `.ts` file at runtime and the daemon would not
  // start. Bundled, its Noise and frames are compiled in with everything else. `@realm/view` (the
  // sidebar's Needs you, which Realm Mobile's `home.get` runs) is the same kind of package.
  // Bundled CJS-style deps (ulid) call require() at load; provide it in the ESM bundle.
  banner: { js: 'import { createRequire } from "node:module"; const require = createRequire(import.meta.url);' },
});
