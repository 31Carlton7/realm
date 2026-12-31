// Draws each page of a PDF to `<prefix>-<n>.png` at 2x on white, and prints the page count, each page's
// size in points and the document's text as JSON. A live check reads a PDF the app made through this, so
// what it reads is what Preview would show. Usage: swift pdf-pages.swift <file.pdf> <prefix>
import CoreGraphics
import Foundation
import ImageIO
import PDFKit

let args = CommandLine.arguments
guard args.count == 3, let doc = PDFDocument(url: URL(fileURLWithPath: args[1])) else {
  FileHandle.standardError.write("usage: pdf-pages.swift <file.pdf> <prefix>\n".data(using: .utf8)!)
  exit(64)
}
var sizes: [[Double]] = []
var text = ""
let scale: CGFloat = 2
for i in 0..<doc.pageCount {
  guard let page = doc.page(at: i) else { continue }
  let box = page.bounds(for: .mediaBox)
  sizes.append([Double(box.width), Double(box.height)])
  text += (page.string ?? "") + "\n"
  let w = Int(box.width * scale), h = Int(box.height * scale)
  guard let ctx = CGContext(data: nil, width: w, height: h, bitsPerComponent: 8, bytesPerRow: 0,
                            space: CGColorSpaceCreateDeviceRGB(), bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue) else { continue }
  ctx.setFillColor(CGColor(red: 1, green: 1, blue: 1, alpha: 1))
  ctx.fill(CGRect(x: 0, y: 0, width: w, height: h))
  ctx.scaleBy(x: scale, y: scale)
  page.draw(with: .mediaBox, to: ctx)
  guard let image = ctx.makeImage(),
        let dest = CGImageDestinationCreateWithURL(URL(fileURLWithPath: "\(args[2])-\(i + 1).png") as CFURL, "public.png" as CFString, 1, nil) else { continue }
  CGImageDestinationAddImage(dest, image, nil)
  CGImageDestinationFinalize(dest)
}
let out: [String: Any] = ["pages": doc.pageCount, "sizes": sizes, "text": text]
print(String(data: try JSONSerialization.data(withJSONObject: out), encoding: .utf8)!)
