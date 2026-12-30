// Assembles apps/desktop/.pack-stage/ — what electron-builder ships as extraResources, beside the
// command line's bin/, which it takes from apps/server/bin itself — plus the app icon in build/. Run by
// `pnpm dist` / `pnpm dist:dir` (see electron-builder.yml). Assumes the root `pnpm build` already ran
// (server dist exists); fails loudly when it hasn't.
import { cpSync, existsSync, mkdirSync, rmSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { stageServer } from "./lib/stage-server.mjs";
import { helperProblems } from "./native-helpers.mjs";

const here = dirname(fileURLToPath(import.meta.url));
// The OS this package is for — electron-builder packs for the machine it runs on (CI builds each OS on
// its own runner), so what is staged is that OS's: its node-pty, its icons, and only a Mac's helpers.
const mac = process.platform === "darwin";
const desktop = join(here, "..");
const root = join(desktop, "..", "..");
const stage = join(desktop, ".pack-stage");
const log = (...args) => console.log("[stage-pack]", ...args);

if (!existsSync(join(root, "apps", "server", "dist", "main.js"))) {
  console.error("[stage-pack] apps/server/dist/main.js missing — run `pnpm build` first (or use `pnpm dist` at the root)");
  process.exit(1);
}

rmSync(stage, { recursive: true, force: true });
mkdirSync(stage, { recursive: true });

// 1. realm-server, deployable (lib/stage-server.mjs), with its imports checked against the staged tree.
stageServer(root, join(stage, "server"), log);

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
  ["symboldraw", "a board's Apple-platform screens draw stand-ins for Apple's symbols"],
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

console.log("[stage-pack] staged:", stage);
