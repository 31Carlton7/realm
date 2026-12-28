import RealmKit
import SwiftUI
import Testing
@testable import Realm

/// The Computers page: this Mac under its own head and the rest under Computers in the Mac's order,
/// each one's line in the desktop's words, and "Just this Mac" when there is nothing else.
@MainActor
@Suite("The computers page", .serialized)
struct ComputerListTests {
    static let mac = Computer(id: "local", name: "This Mac", kind: "mac", mark: "apple", line: "MacBook Pro · M4 Max", on: true,
                              sessions: [Computer.Session(id: "s1", title: "Fix the build", spaceName: "Realm", status: .running)])
    static let linux = Computer(id: "h-linux", name: "build-box", kind: "existing", driver: "A computer you have", mark: "linux",
                                line: "A computer you have · Running", on: true,
                                sessions: [Computer.Session(id: "s2", title: "Run the suite", spaceName: "Realm", status: .waiting)])
    static let gcp = Computer(id: "h-gcp", name: "gcp-small", kind: "gcp", driver: "Google Cloud", mark: "googleCloud",
                              line: "Google Cloud · us-central1 · Paused, starts on send", on: false, note: "Not set up")

    @Test func theMacLeadsAndTheRestKeepTheMacsOrder() {
        // THE MUTANTS: the Mac left among the rest, or the rest sorted by name or by on.
        let sections = ComputerList.sections([Self.gcp, Self.mac, Self.linux])
        #expect(sections.mac == Self.mac)
        #expect(sections.others.map(\.id) == ["h-gcp", "h-linux"])
        #expect(ComputerList.sections([]) == ComputerList.Sections(mac: nil, others: []))
    }

    @Test func aLineIsTheDesktopsWithItsSetupAfter() {
        #expect(ComputerList.line(Self.linux) == "A computer you have · Running")
        #expect(ComputerList.line(Self.gcp) == "Google Cloud · us-central1 · Paused, starts on send · Not set up")
        #expect(ComputerList.state(Self.mac.sessions[0]) == "Working")
        #expect(ComputerList.state(Self.linux.sessions[0]) == "Waiting on you")
        #expect(ComputerList.spoken(Self.gcp).hasSuffix(", off"))
        #expect(ComputerList.spoken(Self.linux).hasSuffix(", on, 1 session working"))
    }

    @Test func thePageNamesEachComputerAndWhatWorksOnIt() throws {
        let model = AppModel()
        model.work.stageDemo(computers: [Self.mac, Self.linux, Self.gcp])
        let words = try Drawing.words(NavigationStack { ComputersView() }.environment(model), dark: false)
        for word in ["This Mac", "build-box", "gcp-small", "Fix the build", "Run the suite", "Waiting on you"] {
            #expect(words.contains(word), "\(word): \(words)")
        }
        #expect(!words.contains(ComputerList.emptyTitle), "\(words)")
    }

    @Test func aMacAloneSaysJustThisMac() throws {
        let model = AppModel()
        model.work.stageDemo(computers: [Self.mac])
        for dark in [true, false] {
            let words = try Drawing.words(NavigationStack { ComputersView() }.environment(model), dark: dark)
            #expect(words.contains(ComputerList.emptyTitle) && words.contains("Computers"), "\(words)")
        }
    }
}
