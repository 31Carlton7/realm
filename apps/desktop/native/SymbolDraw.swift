// symboldraw — Apple's symbols for a board's screen, drawn from this Mac's own copy as a page is served.
//
// stdin, one JSON object per line:  {"id":1,"name":"house.fill","weight":"bold","scale":"large"}
// stdout, one line per request:     {"id":1,"symbol":{"png":"<base64>","w":1.42,"h":1.2,"baseline":0.245}}
//                                   {"id":2,"symbol":null}   for a name this Mac does not have
//
// `png` is an alpha mask, the symbol in black on clear, drawn at PIXELS_PER_EM pixels to the em so it
// stays sharp at 200% on a Retina display. `w` and `h` are the symbol's own box at a point size of one
// em, and `baseline` is how far the text's baseline sits above the box's bottom, all in ems. A weight
// or scale it does not know is regular or medium. Nothing is written to disk, no window is opened and
// no permission is asked: it is a command-line process that draws into memory. It quits when stdin
// closes.

import AppKit
import Foundation

let PIXELS_PER_EM: CGFloat = 128

let WEIGHTS: [String: NSFont.Weight] = [
  "ultralight": .ultraLight, "thin": .thin, "light": .light, "regular": .regular, "medium": .medium,
  "semibold": .semibold, "bold": .bold, "heavy": .heavy, "black": .black,
]
let SCALES: [String: NSImage.SymbolScale] = ["small": .small, "medium": .medium, "large": .large]

func draw(name: String, weight: String, scale: String) -> [String: Any]? {
  let config = NSImage.SymbolConfiguration(pointSize: PIXELS_PER_EM, weight: WEIGHTS[weight] ?? .regular, scale: SCALES[scale] ?? .medium)
  guard let image = NSImage(systemSymbolName: name, accessibilityDescription: nil)?.withSymbolConfiguration(config) else { return nil }
  let size = image.size
  let wide = Int(size.width.rounded(.up)), tall = Int(size.height.rounded(.up))
  guard wide > 0, tall > 0,
    let rep = NSBitmapImageRep(bitmapDataPlanes: nil, pixelsWide: wide, pixelsHigh: tall, bitsPerSample: 8, samplesPerPixel: 4,
      hasAlpha: true, isPlanar: false, colorSpaceName: .deviceRGB, bytesPerRow: 0, bitsPerPixel: 0),
    let context = NSGraphicsContext(bitmapImageRep: rep)
  else { return nil }
  rep.size = NSSize(width: wide, height: tall)
  NSGraphicsContext.saveGraphicsState()
  NSGraphicsContext.current = context
  image.draw(in: NSRect(x: 0, y: 0, width: size.width, height: size.height))
  context.flushGraphics()
  NSGraphicsContext.restoreGraphicsState()
  guard let png = rep.representation(using: .png, properties: [:]) else { return nil }
  return [
    "png": png.base64EncodedString(),
    "w": Double(size.width / PIXELS_PER_EM),
    "h": Double(size.height / PIXELS_PER_EM),
    "baseline": Double(image.alignmentRect.minY / PIXELS_PER_EM),
  ]
}

func answer(_ object: [String: Any]) {
  guard let data = try? JSONSerialization.data(withJSONObject: object) else { return }
  FileHandle.standardOutput.write(data)
  FileHandle.standardOutput.write("\n".data(using: .utf8)!)
}

while let line = readLine() {
  guard let data = line.data(using: .utf8),
    let ask = (try? JSONSerialization.jsonObject(with: data)) as? [String: Any],
    let id = ask["id"]
  else { continue }
  let name = ask["name"] as? String ?? ""
  let symbol = name.isEmpty ? nil : draw(name: name, weight: ask["weight"] as? String ?? "regular", scale: ask["scale"] as? String ?? "medium")
  answer(["id": id, "symbol": symbol ?? NSNull()])
}
