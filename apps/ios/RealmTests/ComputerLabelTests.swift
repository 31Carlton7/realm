import RealmKit
import SwiftUI
import Testing
@testable import Realm

/// A session on another computer, as Home and the session list mark it and its info says where it runs;
/// a session on the Mac drawn exactly as before.
@MainActor
@Suite("Sessions on other computers", .serialized)
struct ComputerLabelTests {
    static let linux = SessionComputer(id: "h1", name: "build-box", kind: "existing", driver: "A computer you have", mark: "linux")

    static func row(_ computer: SessionComputer?) -> SessionRow {
        SessionRow(id: "a", title: "Fix the build", spaceId: "s", spaceName: "Realm", agent: "claude", model: nil, status: .idle,
                   needsYou: false, unread: false, updatedAt: 0, modelLabel: "Opus 5.5", computer: computer)
    }

    @Test func aRowOnAnotherComputerSaysItsName() throws {
        for dark in [true, false] {
            let words = try Drawing.words(SessionRowView(row: Self.row(Self.linux), space: nil), dark: dark)
            #expect(words.contains("build-box"), "\(words)")
        }
        #expect(SessionRowView.spoken(Self.row(Self.linux)).contains("On build-box"))
    }

    @Test func aRowOnTheMacSaysNoComputer() throws {
        let mac = SessionComputer(id: "local", name: "This Mac", kind: "mac", mark: "apple")
        for computer in [nil, mac] {
            let words = try Drawing.words(SessionRowView(row: Self.row(computer), space: nil))
            #expect(!words.contains("Mac"), "\(words)")
            #expect(!SessionRowView.spoken(Self.row(computer)).contains("On "))
        }
    }

    @Test func runsOnNamesTheComputerAndItsKind() throws {
        let remote = RunsOn(machine: "build-box", computer: Self.linux, checkout: "primary", folder: "/home/me/app", branch: nil)
        let words = try Drawing.words(List { RunsOnSection(runsOn: remote) }.frame(height: 300))
        #expect(words.contains("Computer") && words.contains("build-box") && words.contains("A computer you have"), "\(words)")
        #expect(!words.contains("Mac"), "\(words)")
        let moved = try Drawing.words(List { RunsOnSection(runsOn: remote, move: {}) }.frame(height: 300))
        #expect(!moved.contains("Move this session"), "\(moved)")
        let mac = RunsOn(machine: "Test Mac", checkout: "worktree", folder: "~/Code/app", branch: "main")
        let macWords = try Drawing.words(List { RunsOnSection(runsOn: mac, move: {}) }.frame(height: 300))
        #expect(macWords.contains("Test Mac") && macWords.contains("Worktree") && macWords.contains("Move this session"), "\(macWords)")
        #expect(!macWords.contains("Computer"), "\(macWords)")
    }

    @Test func everyComputerMarkIsInTheCatalogAndAnUnknownOneIsTheCloud() {
        for mark in Marks.computers { #expect(UIImage(named: "Computers/\(mark)") != nil, "Computers/\(mark)") }
        #expect(ComputerMark.icon("googleCloud") == "googleCloud")
        #expect(ComputerMark.icon("someday-cloud") == "cloud")
    }
}
