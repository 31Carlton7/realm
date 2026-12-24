import Foundation
@testable import RealmKit
import Testing

/// The tile's glyph as the desktop picks it (`tileGlyph`, packages/ui/src/space-glyph.ts).
@Suite("A space tile's glyph")
struct TileGlyphTests {
    @Test func aDarkColourKeepsItsWhiteGlyph() {
        #expect(TileGlyph.on("#1e3a8a") == .white)
        #expect(TileGlyph.on("#111111") == .white)
    }

    /// White on a pale yellow is 1.08:1, the glyph all but gone; the ink reads on it.
    @Test func aVeryLightColourTakesTheDarkInk() throws {
        for light in ["#fff7c2", "#ffffff", "#fff", "#f5f0c8", "#e0f7fa"] {
            #expect(TileGlyph.on(light) == .dark, "\(light)")
            let tile = try #require(TileGlyph.luminance(light)), ink = try #require(TileGlyph.luminance(TileGlyph.dark.rawValue))
            #expect(TileGlyph.ratio(tile, ink) > 4.5, "\(light)")
        }
    }

    @Test func everyPresetKeepsItsWhiteGlyph() {
        for preset in TileGlyph.presets { #expect(TileGlyph.on(preset) == .white, "\(preset)") }
    }

    /// The lightest preset, lime, sets the line, at about 1.51:1.
    @Test func theLineIsWhatWhiteHasOnLime() throws {
        let lime = try #require(TileGlyph.luminance("#a3e635"))
        #expect(TileGlyph.whiteFloor == TileGlyph.ratio(lime, 1))
        #expect(abs(TileGlyph.whiteFloor - 1.51) < 0.01)
    }

    @Test func aColourThatIsNotOneKeepsWhite() {
        for odd in ["", "teal", "#12345", "#ggg"] { #expect(TileGlyph.on(odd) == .white, "\(odd)") }
    }

    struct Fixture: Decodable {
        struct Answer: Decodable { let color: String; let glyph: String }
        let presets: [String]
        let dark: String
        let glyphs: [Answer]
    }

    /// The desktop's own answers, written by packages/ui/src/space-glyph.test.ts.
    @Test(.enabled(if: Fixtures.typeScriptExists("ts-tile-glyph.json"), "ts-tile-glyph.json is not written yet (the ui suite writes it)"))
    func everyAnswerIsTheDesktops() throws {
        let file = try JSONDecoder().decode(Fixture.self, from: Data(contentsOf: Fixtures.typeScript("ts-tile-glyph.json")))
        #expect(file.presets == TileGlyph.presets)
        #expect(file.dark == TileGlyph.dark.rawValue)
        #expect(file.glyphs.contains { $0.glyph == TileGlyph.dark.rawValue })
        for answer in file.glyphs { #expect(TileGlyph.on(answer.color).rawValue == answer.glyph, "\(answer.color)") }
    }
}
