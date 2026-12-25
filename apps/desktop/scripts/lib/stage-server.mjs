/**
 * Stages realm-server, deployable: dist + resolved production node_modules (node-pty prebuilds, agent
 * SDKs — the tsup externals), for the OS this runs on. The app packs it as <resources>/server
 * (stage-pack.mjs), and server-tarball.mjs packs it on its own beside Node for a Linux computer. Assumes
 * the server's dist is built. Exits when the staged tree could not import something.
 */
import { execFileSync } from "node:child_process";
import { existsSync, readdirSync, rmSync } from "node:fs";
import { join } from "node:path";
import { hoistModules } from "./hoist-modules.mjs";
import { pruneDevFiles } from "./prune-dev-files.mjs";
import { pruneMusl } from "./prune-musl.mjs";
import { unresolvedModules } from "./unresolved-modules.mjs";

export function stageServer(root, dest, log) {
  const windows = process.platform === "win32";
  // `--legacy` because this workspace doesn't use injected dependencies.
  log("pnpm deploy @realm/server…");
  // On Windows pnpm is `pnpm.cmd`, which only a shell can start.
  execFileSync("pnpm", ["--filter", "@realm/server", "deploy", "--legacy", "--prod", dest], { cwd: root, stdio: "inherit", shell: windows });

  // pnpm's legacy deploy leaves an aggregator link for the package being deployed. In the workspace
  // it points back to apps/server, which is outside the staged tree; after electron-builder copies it
  // into Realm.app the same relative link is dangling, and macOS codesign rejects the app. Runtime
  // starts dist/main.js directly, so this self-reference is neither imported nor needed.
  rmSync(join(dest, "node_modules", ".pnpm", "node_modules", "@realm", "server"), { force: true });

  // Deploy copies the whole package dir; only dist/, node_modules/ and package.json matter at runtime.
  for (const f of ["src", "scripts", "tsconfig.json", "tsup.config.ts", "vitest.config.ts"]) {
    rmSync(join(dest, f), { recursive: true, force: true });
  }
  // node-pty ships prebuilds for every platform; a package only ever loads its own OS's.
  const pnpmDir = join(dest, "node_modules", ".pnpm");
  if (existsSync(pnpmDir)) {
    for (const pkg of readdirSync(pnpmDir)) {
      const prebuilds = join(pnpmDir, pkg, "node_modules", "node-pty", "prebuilds");
      if (!existsSync(prebuilds)) continue;
      for (const plat of readdirSync(prebuilds)) {
        if (!plat.startsWith(`${process.platform}-`)) rmSync(join(prebuilds, plat), { recursive: true, force: true });
      }
    }
  }
  // A Linux package runs only where glibc is; the musl builds pnpm installed beside it never load.
  if (process.platform === "linux" && existsSync(pnpmDir)) log("dropped musl builds:", pruneMusl(pnpmDir).join(", ") || "none");
  // Source maps and type declarations are for a package's developers; nothing at runtime reads them.
  log("dropped source maps and declarations:", pruneDevFiles(join(dest, "node_modules")));
  // A Windows package cannot carry pnpm's links, so there the same packages go in as real directories.
  if (windows) log("node_modules rebuilt without links:", hoistModules(join(dest, "node_modules")));

  // The server's imports, checked against the tree as it will be packaged. Running the server here proves
  // little: win-unpacked's junctions pointed back into .pack-stage, so its server started on the machine that
  // built it while no installed one from 2.3.0 to 2.5.0 could.
  const { packages, problems } = unresolvedModules(dest, { links: !windows });
  if (problems.length) {
    console.error(`the packaged server could not import:\n  ${problems.join("\n  ")}`);
    process.exit(1);
  }
  log(`the server's ${packages} packages all resolve inside it${windows ? ", with no links" : ""}`);
}
