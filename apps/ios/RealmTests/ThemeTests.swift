import SwiftUI
import Testing
import UIKit
@testable import Realm

@Suite(.serialized)
struct ThemeTests {
    private func close(_ a: Double, _ b: Double) -> Bool { abs(a - b) < 0.004 }

    @Test func readsTheDesktopsOklch() throws {
        let white = try #require(ThemeColor(css: "oklch(1 0 0)"))
        #expect(close(white.red, 1) && close(white.green, 1) && close(white.blue, 1) && white.alpha == 1)
        let black = try #require(ThemeColor(css: "oklch(0 0 0)"))
        #expect(close(black.red, 0) && close(black.green, 0) && close(black.blue, 0))
        // CSS's own reference: oklch(0.628 0.2577 29.23) is sRGB red.
        let red = try #require(ThemeColor(css: "oklch(0.62796 0.25768 29.2339)"))
        #expect(close(red.red, 1) && close(red.green, 0) && close(red.blue, 0))
        let ink = try #require(ThemeColor(css: "oklch(0.35 0.0141 274.5 / 0.04)"))
        #expect(ink.alpha == 0.04)
    }

    @Test func refusesWhatIsNotOklch() {
        #expect(ThemeColor(css: "#ffffff") == nil)
        #expect(ThemeColor(css: "oklch(1 0)") == nil)
        #expect(ThemeColor(css: "oklch()") == nil)
        #expect(ThemeColor(css: "oklch(1 0 0 / x)") == nil)
    }

    @Test func hisThemeFillsEveryRoleInBothFaces() {
        for face in [ThemeSet.standard.light, ThemeSet.standard.dark] {
            for role in ThemeRole.allCases {
                #expect(face[role] != nil, "\(role)")
            }
        }
    }

    @Test func glassIsRaisedSeeThrough() throws {
        let light = ThemeSet.standard.light, dark = ThemeSet.standard.dark
        #expect(try #require(light[.glass]) == light[.raised]?.opacity(0.62))
        #expect(try #require(dark[.glass]) == dark[.raised]?.opacity(0.58))
    }

    @Test func aRoleFollowsTheFaceAndTheLook() {
        let light = UITraitCollection(userInterfaceStyle: .light), dark = UITraitCollection(userInterfaceStyle: .dark)
        let paper = ThemeStore.color(.background, traits: light)
        #expect(paper == ThemeSet.standard.light[.background]?.uiColor)
        #expect(ThemeStore.color(.background, traits: dark) == ThemeSet.standard.dark[.background]?.uiColor)

        let before = ThemeStore.resolved.withLock { $0.classic }
        ThemeStore.resolved.withLock { $0.classic = true }
        defer { ThemeStore.resolved.withLock { $0.classic = before } }
        let canvas = UIColor(named: "Canvas")?.resolvedColor(with: light)
        #expect(ThemeStore.color(.background, traits: light) == canvas)
        #expect(ThemeStore.color(.onAccentFill, traits: light) == .white)
    }

    @Test func aMissingTokenFallsBackToClassic() {
        let face = ThemeFace(tokens: ["--canvas": "oklch(1 0 0)"])
        #expect(face[.background] != nil)
        #expect(face[.label] == nil)
    }

    @Test func typeSizesAreTheSystemStylesAtTheDefaultSize() {
        let traits = UITraitCollection(preferredContentSizeCategory: .large)
        let styles: [TypeScale: UIFont.TextStyle] = [
            .largeTitle: .largeTitle, .title: .title3, .body: .body, .subheadline: .subheadline, .footnote: .footnote,
        ]
        for scale in TypeScale.allCases {
            let font = UIFont.preferredFont(forTextStyle: styles[scale]!, compatibleWith: traits)
            #expect(font.pointSize == scale.size, "\(scale)")
        }
    }
}
