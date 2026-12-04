import RealmKit
import Testing
import UIKit
@testable import Realm

@Suite("The app's glyphs are Hugeicons")
struct HugeiconTests {
    @Test func everyGlyphTheCatalogNamesHasADrawing() {
        for name in Marks.icons {
            #expect(UIImage(named: "Icons/\(name)") != nil, "\(name)")
        }
    }

    @Test func theFewKeptAsSymbolsAreSymbols() {
        for name in Hugeicon.symbols {
            #expect(UIImage(systemName: name) != nil, "\(name)")
            #expect(!Marks.icons.contains(name), "\(name)")
        }
    }

    @Test func whatTheModelNamesIsDrawn() {
        func drawn(_ name: String) -> Bool { Marks.icons.contains(name) || Hugeicon.symbols.contains(name) }
        var names: [String] = ["pdf", "png", "mp4", "zip", "txt", "swift", "unknown"].map { FileKind.symbol("a.\($0)") }
        names += ListStyle.allCases.map(\.symbol)
        names += [SpaceOrder.asOnMac, SpaceOrder.recentlyActive].map(\.symbol)
        names += LibraryShelf.allCases.map(\.symbol)
        names += SessionMode.allCases.map { SettingWords.symbol($0) }
        names += ["default", "acceptEdits", "bypassPermissions"].map { SettingWords.symbol(permission: $0) }
        names += [ComposerAction.Kind.send, .stop, .queue, .steer].map(\.symbol)
        let kinds: [LinkStatus.Kind] = [.connected, .connecting, .asleep(since: nil), .notAnswering, .relayUnreachable, .refused(reason: "x"), .notConnected]
        names += kinds.map(\.glyph)
        for name in names { #expect(drawn(name), "\(name)") }
    }
}
