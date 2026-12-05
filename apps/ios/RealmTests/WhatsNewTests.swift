import Foundation
import Testing
@testable import Realm

/// What's new opens once per app version: for a version not seen yet, and not again once it is.
@MainActor
@Suite("What's new")
struct WhatsNewTests {
    @Test func opensForAnUnseenVersionAndNotAgain() throws {
        let suite = "WhatsNewTests-\(UUID().uuidString)"
        let defaults = try #require(UserDefaults(suiteName: suite))
        defer { defaults.removePersistentDomain(forName: suite) }

        #expect(WhatsNew.isUnseen("3.0.0", in: defaults))
        WhatsNew.markSeen("3.0.0", in: defaults)
        #expect(!WhatsNew.isUnseen("3.0.0", in: defaults))
        #expect(WhatsNew.isUnseen("3.0.1", in: defaults))
    }

    @Test func closingTheSheetMarksTheRunningVersionSeen() throws {
        let suite = "WhatsNewTests-\(UUID().uuidString)"
        let defaults = try #require(UserDefaults(suiteName: suite))
        defer { defaults.removePersistentDomain(forName: suite) }

        let model = AppModel()
        model.whatsNewShown = true
        model.closeWhatsNew(defaults: defaults)
        #expect(!model.whatsNewShown)
        #expect(!WhatsNew.isUnseen(WhatsNew.appVersion, in: defaults))
    }
}
