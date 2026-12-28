import Foundation
import RealmKit
import Testing
import UIKit
@testable import Realm

/// The Mac's theme on the phone: how it arrives, what it falls back to, and what is kept between launches.
struct MacThemeTests {
    private func close(_ a: Double, _ b: Double) -> Bool { abs(a - b) < 0.002 }

    private func scratch() throws -> UserDefaults {
        let suite = "realm.tests.\(UUID().uuidString)"
        let defaults = try #require(UserDefaults(suiteName: suite))
        defaults.removePersistentDomain(forName: suite)
        return defaults
    }

    @Test func readsTheMacsHex() throws {
        let ink = try #require(ThemeColor(hex: "#ebdbb2"))
        #expect(close(ink.red, 235 / 255) && close(ink.green, 219 / 255) && close(ink.blue, 178 / 255) && ink.alpha == 1)
        let line = try #require(ThemeColor(hex: "#ebdbb214"))
        #expect(close(line.alpha, 20 / 255) && close(line.red, 235 / 255))
        #expect(ThemeColor(hex: "#ebdbb") == nil)
        #expect(ThemeColor(hex: "#ebdbbz") == nil)
        #expect(ThemeColor(hex: "oklch(1 0 0)") == nil)
    }

    @Test func decodesThemeChanged() throws {
        let payload = try JSONEncoder().encode(Demo.gruvbox)
        let message = Data(#"{"event":"theme.changed","payload":"#.utf8) + payload + Data("}".utf8)
        guard case .event(.themeChanged(let theme)) = Envelope.classify(message) else {
            Issue.record("theme.changed did not decode")
            return
        }
        #expect(theme == Demo.gruvbox)
        guard case .event(.unknown(let name)) = Envelope.classify(Data(#"{"event":"theme.changed","payload":{}}"#.utf8)) else {
            Issue.record("a theme without its faces should not decode")
            return
        }
        #expect(name == "theme.changed")
    }

    @Test func wearsTheMacsColours() throws {
        let set = ThemeSet(mac: Demo.gruvbox)
        #expect(set.dark[.label] == ThemeColor(hex: "#ebdbb2"))
        #expect(set.light[.background] == ThemeColor(hex: "#fbf1c7"))
        #expect(set.dark[.glass] == set.dark[.raised]?.opacity(0.58))
        #expect(set.light[.glass] == set.light[.raised]?.opacity(0.62))
    }

    @Test func aTokenTheMacLeftOutIsHis() {
        let face = MacTheme.Face(name: "custom", label: "Custom", tokens: ["--canvas": "#202020", "--ink": "#f0f0f0"])
        let set = ThemeSet(mac: MacTheme(light: face, dark: face))
        #expect(set.dark[.background] == ThemeColor(hex: "#202020"))
        #expect(set.dark[.accent] == ThemeSet.standard.dark[.accent])
        #expect(set.light[.accent] == ThemeSet.standard.light[.accent])
        for role in ThemeRole.allCases { #expect(set.dark[role] != nil, "\(role)") }
    }

    @Test func unreadableTextFallsBackToHis() throws {
        // Grey ink on a grey canvas: body text the person could not read.
        let face = MacTheme.Face(name: "murky", label: "Murky", tokens: ["--canvas": "#777777", "--prompter-ground": "#777777",
                                                                          "--ink": "#888888", "--accent": "#ff0000"])
        let set = ThemeSet(mac: MacTheme(light: face, dark: face))
        let dark = set.dark
        let label = try #require(dark[.label]), background = try #require(dark[.background])
        #expect(label.contrast(on: background) >= 4.5)
        #expect(dark[.accent] == ThemeColor(hex: "#ff0000"), "a role with no text on it is the Mac's")
        let readable = ThemeSet(mac: Demo.gruvbox)
        #expect(readable.dark[.label] == ThemeColor(hex: "#ebdbb2"), "readable text is left alone")
        #expect(readable.light[.label] == ThemeColor(hex: "#3c3836"))
    }

    @Test func contrastIsWCAGs() throws {
        let white = try #require(ThemeColor(hex: "#ffffff")), black = try #require(ThemeColor(hex: "#000000"))
        #expect(close(white.contrast(on: black), 21))
        #expect(close(black.contrast(on: black), 1))
        let grey = try #require(ThemeColor(hex: "#767676"))
        #expect(abs(grey.contrast(on: white) - 4.54) < 0.01)
    }

    @Test func keepsTheMacsThemeBetweenLaunches() throws {
        let defaults = try scratch()
        #expect(ThemeStore.worn(in: defaults) == .standard, "nothing has arrived: his theme")
        defaults.set(try JSONEncoder().encode(Demo.gruvbox), forKey: ThemeStore.macThemeKey)
        #expect(ThemeStore.worn(in: defaults) == ThemeSet(mac: Demo.gruvbox))
        defaults.set(ThemeChoice.standard.rawValue, forKey: ThemeStore.choiceKey)
        #expect(ThemeStore.worn(in: defaults) == .standard, "his theme, chosen, whatever the Mac wears")
        defaults.set(ThemeChoice.mac.rawValue, forKey: ThemeStore.choiceKey)
        defaults.set(Data("not a theme".utf8), forKey: ThemeStore.macThemeKey)
        #expect(ThemeStore.worn(in: defaults) == .standard)
    }

    @Test func theLookIsKeptInTheAppGroup() {
        #expect(ThemeStore.defaults != UserDefaults.standard)
    }
}
