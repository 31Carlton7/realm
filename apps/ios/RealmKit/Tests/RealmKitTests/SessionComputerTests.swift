import Foundation
@testable import RealmKit
import Testing

/// The computer a session runs on, as a Mac sends it on a row and in its info, and as a Mac from before
/// sessions ran elsewhere sends neither.
@Suite("The computer a session runs on")
struct SessionComputerTests {
    static let row = #"{"id":"s1","title":"Fix the build","spaceId":"sp","spaceName":"Realm","agent":"claude","model":null,"status":"idle","needsYou":false,"unread":false,"updatedAt":1"#

    static func decode<T: Decodable>(_ type: T.Type, _ json: String) throws -> T {
        try JSONDecoder().decode(type, from: Data(json.utf8))
    }

    @Test func aRowOnAnotherComputerNamesIt() throws {
        let row = try Self.decode(SessionRow.self, Self.row + #","computer":{"id":"h1","name":"build-box","kind":"existing","driver":"A computer you have","mark":"linux"}}"#)
        #expect(row.computer == SessionComputer(id: "h1", name: "build-box", kind: "existing", driver: "A computer you have", mark: "linux"))
        #expect(row.elsewhere?.name == "build-box")
    }

    @Test func aRowFromAnOlderMacHasNoComputerAndStaysOnTheMac() throws {
        let row = try Self.decode(SessionRow.self, Self.row + "}")
        #expect(row.computer == nil)
        #expect(row.elsewhere == nil)
        #expect(row.title == "Fix the build")
    }

    @Test func aRowOnTheMacIsNotElsewhere() throws {
        let row = try Self.decode(SessionRow.self, Self.row + #","computer":{"id":"local","name":"This Mac","kind":"mac","driver":null,"mark":"apple"}}"#)
        #expect(row.computer?.isMac == true)
        #expect(row.elsewhere == nil)
    }

    @Test func aComputerThisPhoneCannotReadLosesOnlyItself() throws {
        let row = try Self.decode(SessionRow.self, Self.row + #","computer":{"name":42}}"#)
        #expect(row.computer == nil)
        #expect(row.id == "s1")
    }

    @Test func aRowKeepsItsComputerThroughTheCache() throws {
        let row = SessionRow(id: "s1", title: "t", spaceId: "sp", spaceName: "", agent: "claude", model: nil, status: .idle, needsYou: false, unread: false,
                             updatedAt: 0, computer: SessionComputer(id: "h2", name: "gcp-small", kind: "gcp", driver: "Google Cloud", mark: "googleCloud"))
        let again = try JSONDecoder().decode(SessionRow.self, from: JSONEncoder().encode(row))
        #expect(again.computer == row.computer)
    }

    @Test func runsOnNamesTheComputerOrFromAnOlderMacOnlyTheMachine() throws {
        let remote = try Self.decode(SessionInfo.self, #"{"runsOn":{"machine":"gcp-small","computer":{"id":"h2","name":"gcp-small","kind":"gcp","driver":"Google Cloud","mark":"googleCloud"},"checkout":"primary","folder":"Realm's own folder","branch":null}}"#)
        #expect(remote.runsOn?.elsewhere?.driver == "Google Cloud")
        #expect(remote.runsOn?.machine == "gcp-small")
        let mac = try Self.decode(SessionInfo.self, #"{"runsOn":{"machine":"Test Mac","checkout":"worktree","folder":"~/Code/app","branch":"main"}}"#)
        #expect(mac.runsOn?.computer == nil)
        #expect(mac.runsOn?.elsewhere == nil)
        #expect(mac.runsOn?.folder == "~/Code/app")
        let onMac = try Self.decode(SessionInfo.self, #"{"runsOn":{"machine":"Test Mac","computer":{"id":"local","name":"Test Mac","kind":"mac","driver":null,"mark":"apple"},"checkout":"primary","folder":"~/x","branch":null}}"#)
        #expect(onMac.runsOn?.elsewhere == nil)
    }
}
