// Assembles apps/desktop/.pack-stage/ — what electron-builder ships as extraResources, beside the
// command line's bin/, which it takes from apps/server/bin itself — plus the app icon in build/. Run by
// `pnpm dist` / `pnpm dist:dir` (see electron-builder.yml). Assumes the root `pnpm build` already ran
// (server dist exists); fails loudly when it hasn't.
import { execFileSync } from "node:child_process";
import { cpSync, existsSync, mkdirSync, readdirSync, rmSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { hoistModules } from "./lib/hoist-modules.mjs";
import { pruneDevFiles } from "./lib/prune-dev-files.mjs";
import { pruneMusl } from "./lib/prune-musl.mjs";
import { unresolvedModules } from "./lib/unresolved-modules.mjs";
import { helperProblems } from "./native-helpers.mjs";

const here = dirname(fileURLToPath(import.meta.url));
// The OS this package is for — electron-builder packs for the machine it runs on (CI builds each OS on
// its own runner), so what is staged is that OS's: its node-pty, its icons, and only a Mac's helpers.
const mac = process.platform === "darwin";
const windows = process.platform === "win32";
const desktop = join(here, "..");
const root = join(desktop, "..", "..");
const stage = join(desktop, ".pack-stage");

if (!existsSync(join(root, "apps", "server", "dist", "main.js"))) {
  console.error("[stage-pack] apps/server/dist/main.js missing — run `pnpm build` first (or use `pnpm dist` at the root)");
  process.exit(1);
}

rmSync(stage, { recursive: true, force: true });
mkdirSync(stage, { recursive: true });

// 1. realm-server, deployable: dist + resolved production node_modules (node-pty prebuilds, agent
// SDKs — the tsup externals). `--legacy` because this workspace doesn't use injected dependencies.
console.log("[stage-pack] pnpm deploy @realm/server…");
// On Windows pnpm is `pnpm.cmd`, which only a shell can start.
execFileSync("pnpm", ["--filter", "@realm/server", "deploy", "--legacy", "--prod", join(stage, "server")], { cwd: root, stdio: "inherit", shell: process.platform === "win32" });

// pnpm's legacy deploy leaves an aggregator link for the package being deployed. In the workspace
// it points back to apps/server, which is outside the staged tree; after electron-builder copies it
// into Realm.app the same relative link is dangling, and macOS codesign rejects the app. Runtime
// starts dist/main.js directly, so this self-reference is neither imported nor needed.
rmSync(join(stage, "server", "node_modules", ".pnpm", "node_modules", "@realm", "server"), { force: true });

// Deploy copies the whole package dir; only dist/, node_modules/ and package.json matter at runtime.
for (const f of ["src", "scripts", "tsconfig.json", "tsup.config.ts", "vitest.config.ts"]) {
  rmSync(join(stage, "server", f), { recursive: true, force: true });
}
// node-pty ships prebuilds for every platform; a package only ever loads its own OS's.
const pnpmDir = join(stage, "server", "node_modules", ".pnpm");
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
if (process.platform === "linux" && existsSync(pnpmDir)) console.log("[stage-pack] dropped musl builds:", pruneMusl(pnpmDir).join(", ") || "none");
// Source maps and type declarations are for a package's developers; nothing at runtime reads them.
console.log("[stage-pack] dropped source maps and declarations:", pruneDevFiles(join(stage, "server", "node_modules")));
// A Windows package cannot carry pnpm's links, so there the same packages go in as real directories.
if (windows) console.log("[stage-pack] node_modules rebuilt without links:", hoistModules(join(stage, "server", "node_modules")));

// 2. Bundled skills — bundledSkillsDir()'s packaged branch reads <resources>/skills.
cpSync(join(root, "skills"), join(stage, "skills"), { recursive: true });

// 2b. Laya's resources — bundledLayaDir()'s packaged branch reads <resources>/laya: the benchmark every
// checkpoint is scored on, the training script and its lexicon, and the download's own evaluation.
cpSync(join(root, "resources", "laya"), join(stage, "laya"), { recursive: true });

// 2c. The device runner's SOURCE — deviceRunnerSourceDir()'s packaged branch reads
// <resources>/ios-device-runner. Source, not a build: it is signed on the user's Mac with their own
// identity, and the server copies it out before building, since the bundle is signed and read-only.
if (mac) cpSync(join(root, "resources", "ios-device-runner"), join(stage, "ios-device-runner"), { recursive: true });

// 3. Swift helpers (each optional: absent when swiftc was unavailable, and each degrades on its own).
// A Mac's only: build-native.mjs builds none anywhere else, and there is nothing to warn about.
for (const [binary, missing] of mac ? [
  ["scrollphase", "the app falls back to timer-based scroll phases"],
  ["axhelper", "the computer-use tools stay unavailable"],
  ["phonescreen", "a real iPhone's picture is the runner's screenshots, about one a second"],
  ["deviceowner", "sign-ins unlock with Touch ID only, never the login password"],
  ["policystamp", "sign-ins stay on Touch ID: a looser unlock policy cannot be kept"],
  ["realmkeychain", "the login keychain's passwords cannot be offered"],
  ["realmvoice", "the prompter cannot take dictation"],
  ["backdropstate", "a moving background does not hold still in Low Power Mode or in a covered window"],
  ["meetingwatch", "no meeting is opened when it starts and no call is noticed"],
  ["realmkeys", "a double-tap of Command and the assistant's chords are not seen outside Realm"],
  ["diskusage", "Settings ▸ Storage counts APFS clones in full"],
  ["videometadata", "the Library uses Spotlight for video durations"],
  ["panelmaterial.node", "the quick chat panel's shapes have no frosted material"],
] : []) {
  const built = join(desktop, "native", "bin", binary);
  if (existsSync(built)) cpSync(built, join(stage, binary));
  else console.warn(`[stage-pack] native/bin/${binary} not built; ${missing}`);
}
const helperMinimums = mac ? helperProblems(stage) : [];
if (helperMinimums.length) {
  console.error(`[stage-pack] a helper needs a newer macOS than build-native.mjs targets:\n  ${helperMinimums.join("\n  ")}`);
  process.exit(1);
}

// 3b. The menu-bar item's template image, both scales (main/tray-icon.ts reads <resources>/trayTemplate.png,
// and macOS finds the @2x beside it by name).
// Linux and Windows draw the tray in colour, from the app icon (tray-icon.ts `TRAY_ICON_COLOUR`).
if (mac) for (const name of ["trayTemplate.png", "trayTemplate@2x.png"]) cpSync(join(desktop, "resources", name), join(stage, name));
else cpSync(join(root, "resources", "icon.png"), join(stage, "icon.png"));

// 4. App icon where electron-builder's mac.icon points: the Icon Composer document, which it compiles
// into Assets.car and an .icns for macOS before 26. For Linux and Windows the 1024px PNG it is drawn
// from, which electron-builder turns into the hicolor set and the .ico itself.
mkdirSync(join(desktop, "build"), { recursive: true });
if (mac) {
  rmSync(join(desktop, "build", "icon.icon"), { recursive: true, force: true });
  cpSync(join(root, "resources", "icon.icon"), join(desktop, "build", "icon.icon"), { recursive: true });
} else cpSync(join(root, "resources", "icon.png"), join(desktop, "build", "icon.png"));

// 5. The server's imports, checked against the tree as it will be packaged. Running the server here proves
// little: win-unpacked's junctions pointed back into .pack-stage, so its server started on the machine that
// built it while no installed one from 2.3.0 to 2.5.0 could.
const { packages, problems } = unresolvedModules(join(stage, "server"), { links: !windows });
if (problems.length) {
  console.error(`[stage-pack] the packaged server could not import:\n  ${problems.join("\n  ")}`);
  process.exit(1);
}
console.log(`[stage-pack] the server's ${packages} packages all resolve inside it${windows ? ", with no links" : ""}`);
console.log("[stage-pack] staged:", stage);
