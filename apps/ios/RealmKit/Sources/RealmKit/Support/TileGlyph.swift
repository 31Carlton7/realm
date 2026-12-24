import Foundation

/// The colour of the glyph on a space's tile, as the desktop picks it (`tileGlyph` in
/// packages/ui/src/space-glyph.ts). A tile holds a white glyph (design.md), but a colour lighter than
/// every preset, a pale yellow from the picker or white itself, hides it. So white stays wherever its
/// WCAG contrast on the tile reaches what it has on the presets, and the dark ink takes over below that,
/// only where the ink is the better of the two. `ts-tile-glyph.json` holds the desktop's answers, so the
/// two cannot drift.
public enum TileGlyph: String, Equatable, Sendable {
    case white = "#ffffff"
    /// A near-black ink rather than pure black, which reads as a hole punched in the tile at 16 points.
    case dark = "#1c1c1e"

    /// The space colours the Mac's picker offers (`SPACE_COLORS` in packages/contracts/src/presets.ts).
    public static let presets = ["#7c6cff", "#3ddc97", "#ffb454", "#ff6b8b", "#4cc9f0", "#f4a261", "#a3e635", "#c084fc", "#38bdf8", "#fb7185"]

    /// The least contrast a white glyph has on any preset: the line design.md's white glyph already
    /// accepts. Measured, not chosen, so a preset added or retuned moves it with it.
    static let whiteFloor = presets.compactMap { luminance($0) }.map { ratio($0, 1) }.min() ?? 1

    /// The glyph for a tile filled with `hex` (`#rrggbb` or `#rgb`). A colour that is not one keeps white.
    public static func on(_ hex: String) -> TileGlyph {
        guard let tile = luminance(hex) else { return .white }
        let white = ratio(tile, 1)
        if white >= whiteFloor { return .white }
        return ratio(tile, luminance(TileGlyph.dark.rawValue) ?? 0) > white ? .dark : .white
    }

    /// WCAG 2.x contrast of two relative luminances, 1…21.
    static func ratio(_ a: Double, _ b: Double) -> Double {
        (max(a, b) + 0.05) / (min(a, b) + 0.05)
    }

    /// WCAG 2.x relative luminance, read as the desktop's `parseHex` reads a colour: surrounding
    /// whitespace and the `#` dropped, three digits doubled.
    static func luminance(_ hex: String) -> Double? {
        var digits = hex.trimmingCharacters(in: .whitespacesAndNewlines)
        if let mark = digits.firstIndex(of: "#") { digits.remove(at: mark) }
        if digits.count == 3 { digits = digits.map { "\($0)\($0)" }.joined() }
        guard digits.count == 6, digits.allSatisfy(\.isHexDigit), let value = UInt32(digits, radix: 16) else { return nil }
        func linear(_ shift: UInt32) -> Double {
            let c = Double((value >> shift) & 255) / 255
            return c <= 0.04045 ? c / 12.92 : pow((c + 0.055) / 1.055, 2.4)
        }
        return 0.2126 * linear(16) + 0.7152 * linear(8) + 0.0722 * linear(0)
    }
}
