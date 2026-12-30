// Builds the macOS Swift helpers into native/bin/.
// Skips quietly on non-mac or when swiftc is unavailable; each helper is optional and the app
// degrades without it (ScrollPhase → timer heuristics, AxHelper → no computer-use tools,
// PhoneScreen → a real iPhone's picture is the runner's screenshots, about one a second,
// DeviceOwner → sign-ins unlock with Touch ID only, PolicyStamp → sign-ins stay on Touch ID: a
// looser unlock policy is only honoured beside the Keychain stamp this helper keeps, KeychainPasswords
// → the login keychain's passwords are not offered, RealmVoice → dictation is not offered, BackdropState →
// moving backgrounds do not see Low Power Mode or a covered window, MeetingWatch → no meeting is
// opened and no call is noticed, RealmKeys → a double-tap of Command and the assistant's held-key
// chords are not seen outside Realm's windows, DiskUsage → Settings ▸ Storage counts APFS clones in full, SymbolDraw → a board's Apple-platform screens
// draw stand-ins for Apple's symbols).
// The one module loaded INTO main is PanelMaterial → the quick chat panel's shapes have no frosted
// material of their own, only the page's ground.
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, realpathSync, statSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { minimumMacos } from "./lib/macos-minimum.mjs";

const here = dirname(fileURLToPath(import.meta.url));
const native = join(here, "..", "native");

/**
 * source file → output binary name, and the oldest macOS it is built for where one is set. Unset, swiftc
 * builds for the macOS it runs on, which shipped 2.11.1's helpers needing macOS 27.2 (#411). 13.0 is the
 * app's LSMinimumSystemVersion; newer APIs sit behind #available. realmvoice's is dictation's
 * (`DICTATION_MACOS` in packages/contracts/src/platform.ts), which the app checks before offering it;
 * build-native.test.ts holds the two together. native-helpers.mjs checks built helpers against these.
 */
export const HELPERS = [
  ["ScrollPhase.swift", "scrollphase", "13.0"],
  ["AxHelper.swift", "axhelper", "13.0"],
  ["PhoneScreen.swift", "phonescreen", "13.0"],
  ["DeviceOwner.swift", "deviceowner", "13.0"],
  ["PolicyStamp.swift", "policystamp", "13.0"],
  ["KeychainPasswords.swift", "realmkeychain", "13.0"],
  ["RealmVoice.swift", "realmvoice", "26.0"],
  ["BackdropState.swift", "backdropstate", "13.0"],
  ["MeetingWatch.swift", "meetingwatch", "13.0"],
  ["RealmKeys.swift", "realmkeys", "13.0"],
  ["DiskUsage.swift", "diskusage", "13.0"],
  ["VideoMetadata.swift", "videometadata", "13.0"],
  ["SymbolDraw.swift", "symboldraw", "13.0"],
];

/** The quick chat panel's material (main/panel-material.ts): a Node-API module, not a helper process,
 *  because it adds views to the panel's own window. Built against Node's headers with clang; Node-API's
 *  ABI is the same in Electron's Node. */
export const PANEL_MATERIAL = ["PanelMaterial.m", "panelmaterial.node", "13.0"];

/** Where this Node keeps `node_api.h`: beside the binary in a Node install, else node-gyp's cache. */
export function nodeHeaders(execPath = process.execPath, version = process.versions.node, home = process.env.HOME ?? "") {
  const candidates = [join(dirname(realpathSync(execPath)), "..", "include", "node"), join(home, "Library", "Caches", "node-gyp", version, "include", "node")];
  return candidates.find((dir) => existsSync(join(dir, "node_api.h"))) ?? null;
}

// Imported (by native-helpers.mjs) for the table alone.
if (process.argv[1] && realpathSync(process.argv[1]) === fileURLToPath(import.meta.url)) build();

function build() {
  if (process.platform !== "darwin") return;
  try { execFileSync("xcrun", ["-f", "swiftc"], { stdio: "ignore" }); } catch { console.warn("[build-native] swiftc not found; skipping Swift helpers"); return; }

  const arch = process.arch === "arm64" ? "arm64" : "x86_64";
  for (const [source, binary, macos] of HELPERS) {
    const src = join(native, source);
    const out = join(native, "bin", binary);
    // A helper built before its target was set is rebuilt, however new it is.
    if (existsSync(out) && statSync(out).mtimeMs >= statSync(src).mtimeMs && (!macos || minimumMacos(readFileSync(out)) === macos)) continue;
    mkdirSync(dirname(out), { recursive: true });
    console.log(`[build-native] compiling ${source}…`);
    execFileSync("swiftc", ["-O", ...(macos ? ["-target", `${arch}-apple-macos${macos}`] : []), "-o", out, src], { stdio: "inherit" });
  }

  const [source, binary, macos] = PANEL_MATERIAL;
  const src = join(native, source);
  const out = join(native, "bin", binary);
  if (existsSync(out) && statSync(out).mtimeMs >= statSync(src).mtimeMs) return;
  const headers = nodeHeaders();
  if (!headers) { console.warn("[build-native] no node_api.h for this Node; skipping the panel's material"); return; }
  console.log(`[build-native] compiling ${source}…`);
  execFileSync("xcrun", ["clang", "-fobjc-arc", "-O2", "-bundle", "-undefined", "dynamic_lookup", "-framework", "AppKit",
    "-target", `${arch}-apple-macos${macos}`, "-I", headers, "-o", out, src], { stdio: "inherit" });
}
