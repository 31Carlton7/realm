import AppKit
// swift menu-width-json.swift rows.json  -> NSMenu.size.width of the rows (title, key as an Electron accelerator, icon, sub), never shown.
let rows = try! JSONSerialization.jsonObject(with: Data(contentsOf: URL(fileURLWithPath: CommandLine.arguments[1]))) as! [[String: Any]]
let m = NSMenu(); m.autoenablesItems = false
for r in rows {
  guard let t = r["title"] as? String else { m.addItem(.separator()); continue }
  var key = ""; var mods: NSEvent.ModifierFlags = []
  if let acc = r["key"] as? String {
    let parts = acc.split(separator: "+", omittingEmptySubsequences: false).map(String.init)
    for p in parts.dropLast() { switch p { case "Command": mods.insert(.command); case "Shift": mods.insert(.shift); case "Alt": mods.insert(.option); case "Control": mods.insert(.control); default: break } }
    let k = parts.last!; key = k == "Space" ? " " : k.lowercased()
  }
  let it = NSMenuItem(title: t, action: nil, keyEquivalent: key)
  if key != "" { it.keyEquivalentModifierMask = mods }
  if r["icon"] as? Bool == true { let i = NSImage(size: NSSize(width: 16, height: 16)); i.isTemplate = true; it.image = i }
  if r["sub"] as? Bool == true { it.submenu = NSMenu(title: t) }
  m.addItem(it)
}
print(m.size.width)
