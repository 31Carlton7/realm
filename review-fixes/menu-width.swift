import AppKit

// Prints the width macOS gives an NSMenu with these rows, without showing it.
typealias Row = (title: String, key: String?, mods: NSEvent.ModifierFlags, icon: Bool, sub: Bool)
let cmd = NSEvent.ModifierFlags.command, shift = NSEvent.ModifierFlags.shift
func menu(_ rows: [Row?]) -> CGFloat {
  let m = NSMenu()
  m.autoenablesItems = false
  for r in rows {
    guard let r = r else { m.addItem(.separator()); continue }
    let it = NSMenuItem(title: r.title, action: nil, keyEquivalent: r.key ?? "")
    if r.key != nil { it.keyEquivalentModifierMask = r.mods }
    if r.icon {
      let img = NSImage(size: NSSize(width: 16, height: 16)); img.isTemplate = true
      it.image = img
    }
    if r.sub { it.submenu = NSMenu(title: r.title) }
    m.addItem(it)
  }
  return m.size.width
}
func r(_ t: String, key: String? = nil, mods: NSEvent.ModifierFlags = [], icon: Bool = false, sub: Bool = false) -> Row? { (t, key, mods, icon, sub) }

let table: [(String, [Row?])] = [
  ("team header", [r("Add a teammate", icon: true), r("Edit teammate", icon: true, sub: true), r("Team settings", icon: true)]),
  ("teammate row", [r("Pin", icon: true), nil, r("Edit…", icon: true), r("Computer", icon: true), r("Make Lead", icon: true), nil, r("Archive", icon: true)]),
  ("panel bar", [r("Rename", icon: true), nil, r("Split right", key: "\\", mods: [cmd], icon: true), r("Split down", key: "\\", mods: [cmd, shift], icon: true),
                 r("Focus pane", key: "f", mods: [cmd, shift], icon: true), r("Close tab", key: "w", mods: [cmd], icon: true), nil, r("Delete", icon: true)]),
  ("media viewer", [r("Quick Look", key: " ", mods: []), r("Share…"), nil, r("Open with the default app"), r("Copy path")]),
]
for (name, rows) in table { print("\(name)\t\(menu(rows))") }
