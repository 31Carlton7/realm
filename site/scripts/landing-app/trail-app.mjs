/** Ridgeline built as an iPhone app, for the simulator the staged agent drives. Its chart follows a finger, as its marker does. */
import { execFileSync } from "node:child_process"
import fs from "node:fs"
import path from "node:path"

import { ridgeline } from "../landing-art/ridgeline.mjs"
import { trail as survey } from "../landing-art/trail.mjs"

export const BUNDLE = "com.example.ridgeline"
const STEPS = 80

export async function buildTrailApp(into) {
  const app = path.join(into, "Ridgeline.app")
  fs.mkdirSync(app, { recursive: true })
  const trail = await survey()
  // The system draws the clock and the home bar.
  const own = (html) => html.replace(/<div style="position:absolute;inset:0 0 auto;height:54px.*?<\/svg><\/span><\/div>/s, "").replace(/<div style="position:absolute;left:131px;bottom:8px[^>]*><\/div>/, "")
  const screens = {}
  for (const mode of ["light", "dark"]) {
    fs.writeFileSync(path.join(app, `map-${mode}.png`), trail.maps[mode])
    screens[mode] = [false, true].map((touch) => Array.from({ length: STEPS + 1 }, (_, i) => own(ridgeline(trail.at(i / STEPS), mode, `map-${mode}.png`, touch))))
  }
  fs.writeFileSync(path.join(app, "index.html"), `<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=402,user-scalable=no,viewport-fit=cover"><style>*{box-sizing:border-box;-webkit-user-select:none;-webkit-touch-callout:none}body{margin:0;touch-action:none}</style><body></body><script>
const SCREENS = ${JSON.stringify(screens)}
const dark = matchMedia("(prefers-color-scheme: dark)")
let at = ${Math.round(0.08 * STEPS)}, held = false
const show = () => (document.body.innerHTML = SCREENS[dark.matches ? "dark" : "light"][+held][at])
const follow = ({ touches: [{ clientX }] }) => ((at = Math.round(Math.min(1, Math.max(0, (clientX - 24) / 354)) * ${STEPS})), show())
addEventListener("touchstart", (e) => { if (e.touches[0].clientY > 640 && e.touches[0].clientY < 780) (held = true), follow(e) })
addEventListener("touchmove", (e) => held && follow(e))
addEventListener("touchend", () => ((held = false), show()))
dark.addEventListener("change", show)
show()
</script>`)
  fs.writeFileSync(path.join(app, "Info.plist"), `<?xml version="1.0" encoding="UTF-8"?><plist version="1.0"><dict><key>CFBundleIdentifier</key><string>${BUNDLE}</string><key>CFBundleExecutable</key><string>Ridgeline</string><key>CFBundleName</key><string>Ridgeline</string><key>CFBundlePackageType</key><string>APPL</string><key>CFBundleShortVersionString</key><string>1.0</string><key>CFBundleVersion</key><string>1</string><key>MinimumOSVersion</key><string>26.0</string><key>UILaunchScreen</key><dict/><key>UIDeviceFamily</key><array><integer>1</integer></array></dict></plist>`)
  const sdk = execFileSync("xcrun", ["--sdk", "iphonesimulator", "--show-sdk-path"], { encoding: "utf8" }).trim()
  execFileSync("xcrun", ["--sdk", "iphonesimulator", "swiftc", "-O", "-sdk", sdk, "-target", "arm64-apple-ios26.0-simulator", path.join(import.meta.dirname, "trail-app/main.swift"), "-o", path.join(app, "Ridgeline")], { stdio: "pipe" })
  execFileSync("codesign", ["-s", "-", "--force", app], { stdio: "pipe" })
  return app
}
