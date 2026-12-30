import Foundation
import RealmKit
import Testing
@testable import Realm

/// The files a session's turns made, in the turn and in its info sheet: a report or a PDF is kept beside
/// the pictures, and each opens where Documents would open it.
struct SessionFilesTests {
    @Test func aTurnsRowKeepsEveryFileItMade() throws {
        let json = """
        {"key":"m:7","seq":3,"kind":"notice","text":"Made 3 files: report.md, a.pdf, shot.png",
         "files":[{"path":"/w/report.md","size":4200},{"path":"/w/a.pdf","size":9000},{"path":"/w/shot.png","size":2048}]}
        """
        let row = try JSONDecoder().decode(TranscriptRow.self, from: Data(json.utf8))
        #expect(row.madeFiles?.map(\.name) == ["report.md", "a.pdf", "shot.png"])
    }

    @Test func eachMadeFileOpensWhereDocumentsWouldOpenIt() {
        let opening = { (path: String) in MadeFile(path: path, size: 1).opening }
        #expect(opening("/w/report.md") == .markdown)
        #expect(opening("/w/NOTES.MARKDOWN") == .markdown)
        #expect(opening("/w/a.pdf") == .gallery)
        #expect(opening("/w/shot.png") == .gallery)
        #expect(opening("/w/clip.mov") == .gallery)
        #expect(opening("/w/main.swift") == .code)
        #expect(opening("/w/data.json") == .code)
        #expect(opening("/w/page.html") == .code)
        // Anything the reader cannot draw goes to Quick Look through the gallery, never as monospace bytes.
        #expect(opening("/w/deck.key") == .gallery)
        #expect(opening("/w/archive.zip") == .gallery)
    }

    @Test func theInfoSheetsFilesOpenTheSameWay() {
        let file = { (path: String) in SessionFile(path: path, name: (path as NSString).lastPathComponent, size: nil, sent: false, at: 1) }
        #expect(file("/w/report.md").opening == .markdown)
        #expect(file("/w/a.pdf").opening == .gallery)
        #expect(file("/w/a.pdf").mime == "application/pdf")
    }

    @Test func aPDFOpensInTheGalleryBesideTheTurnsOtherPagesButNotItsWords() {
        let files = ["/w/report.md", "/w/a.pdf", "/w/shot.png"].map { MadeFile(path: $0, size: 1) }
        let shown = GalleryShown(source: .session("s"), file: files[1], among: files)
        // Pictures first, as the gallery orders a message's files; the report opens in the reader instead.
        #expect(shown.pages.files.map(\.name) == ["shot.png", "a.pdf"])
        #expect(shown.page == 1)
    }

    // MARK: - What the agent made and changed

    private func changes(_ id: String, _ files: [(String, String, Int?, Int?)]) -> TurnChanges {
        TurnChanges(checkpointId: id, files: files.map { ChangedFile(path: $0.0, oldPath: nil, status: $0.1, additions: $0.2, deletions: $0.3) },
                    totalFiles: files.count)
    }

    private var turns: (rows: [TranscriptRow], changes: [String: TurnChanges], info: [SessionFile]) {
        let rows = [
            TranscriptRow(key: "m:1", seq: 3, content: .notice(text: "Made 1 file"), madeFiles: [MadeFile(path: "/w/report.md", size: 4_200)]),
            TranscriptRow(key: "c:1", seq: 4, content: .notice(text: "Changed 3 files"), checkpointId: "cp1"),
            TranscriptRow(key: "c:2", seq: 9, content: .notice(text: "Changed 3 files"), checkpointId: "cp2"),
        ]
        let turnChanges = [
            "cp1": changes("cp1", [("report.md", "added", 40, 0), ("budget.csv", "modified", 3, 1), ("old.txt", "deleted", 0, 9)]),
            "cp2": changes("cp2", [("budget.csv", "modified", 4, 2), ("src/app.swift", "renamed", 1, 1), ("chart.png", "added", nil, nil)]),
        ]
        let info = [
            SessionFile(path: "/w/budget.csv", name: "budget.csv", size: 1_900, sent: false, at: 50),
            SessionFile(path: "/w/photo.jpg", name: "photo.jpg", size: nil, sent: true, at: 60),
            SessionFile(path: "/elsewhere/notes.txt", name: "notes.txt", size: 10, sent: false, at: 5),
        ]
        return (rows, turnChanges, info)
    }

    @Test func aFileATurnAddedIsMadeAndOneItModifiedIsChanged() {
        let t = turns
        let files = AgentFiles.gather(rows: t.rows, changes: t.changes, info: t.info)
        let change = Dictionary(uniqueKeysWithValues: files.map { ($0.name, $0.change) })
        #expect(change["report.md"] == .made)
        #expect(change["chart.png"] == .made)
        #expect(change["budget.csv"] == .changed)
        #expect(change["app.swift"] == .changed)
        // A file no turn's changes name, outside the checkout, is made, as the info calls it.
        #expect(change["notes.txt"] == .made)
        // A deleted file is gone, and a sent one is the person's, not the agent's.
        #expect(change["old.txt"] == nil)
        #expect(change["photo.jpg"] == nil)
    }

    @Test func aFileChangedInTwoTurnsCountsBothAndOpensTheNewer() throws {
        let t = turns
        let budget = try #require(AgentFiles.gather(rows: t.rows, changes: t.changes, info: t.info).first { $0.name == "budget.csv" })
        #expect(budget.additions == 7)
        #expect(budget.deletions == 3)
        #expect(budget.checkpointId == "cp2")
        // The info's path is joined to the checkout's, so its card can be read and shows its size.
        #expect(budget.onMac == "/w/budget.csv")
        #expect(budget.relative == "budget.csv")
        #expect(budget.size == 1_900)
        let chart = try #require(AgentFiles.gather(rows: t.rows, changes: t.changes, info: t.info).first { $0.name == "chart.png" })
        #expect(chart.additions == nil)
        #expect(!chart.countsLines)
    }

    @Test func aFileMadeInATurnIsOneFileWhetherTheTilesOrTheChangesNameIt() throws {
        let t = turns
        let files = AgentFiles.gather(rows: t.rows, changes: t.changes, info: t.info)
        #expect(files.count { $0.name == "report.md" } == 1)
        let report = try #require(files.first { $0.name == "report.md" })
        #expect(report.onMac == "/w/report.md")
        #expect(report.additions == 40)
    }

    @Test func theNewestTurnsFilesComeFirstAndTheInfosOlderOnesLast() {
        let t = turns
        let names = AgentFiles.gather(rows: t.rows, changes: t.changes, info: t.info).map(\.name)
        #expect(names == ["budget.csv", "app.swift", "chart.png", "report.md", "notes.txt"])
        #expect(AgentFiles.summary(AgentFiles.gather(rows: t.rows, changes: t.changes, info: t.info)) == "3 made · 2 changed")
    }

    @Test func theScreenAsksForTheNewestTurnsChangesFirst() {
        #expect(AgentFiles.checkpoints(turns.rows) == ["cp2", "cp1"])
        #expect(AgentFiles.checkpoints(turns.rows, limit: 1) == ["cp2"])
    }

    @Test func aChangedFileSaysWhereItIsAndAMadeOneItsSizeAndWhen() {
        let changed = AgentFile(relative: "src/app.swift", change: .changed, additions: 1, deletions: 1, order: 1)
        #expect(AgentFileWords.quiet(changed) == "src")
        #expect(AgentFileWords.spoken(changed) == "app.swift, changed, 1 lines added, 1 taken away")
        let made = AgentFile(onMac: "/w/Money/report.md", change: .made, order: 1)
        #expect(AgentFileWords.quiet(made) == "Money")
        // A made file's lines are all new: it says its size, not "+48 −0".
        let written = AgentFile(onMac: "/w/report.md", relative: "report.md", change: .made, size: 4_200, additions: 48, deletions: 0, order: 1)
        #expect(!written.showsCounts)
        #expect(AgentFileWords.quiet(written) == "4 kB")
        #expect(AgentFileWords.spoken(written) == "report.md, made")
    }

    @Test func aTextsCardShowsItsFirstLinesWithoutMarkdownsMarks() {
        let head = AgentFileHead.lines("# Plans\n\n| a | b |\n| --- | --- |\n**Mint** is cheapest", markdown: true)
        #expect(head == "Plans\na  b\nMint is cheapest")
        // Code keeps its own characters and indents.
        #expect(AgentFileHead.lines("# comment\n    let a = 1", markdown: false) == "# comment\n    let a = 1")
        #expect(AgentFileHead.lines((1...30).map(String.init).joined(separator: "\n"), markdown: false).split(separator: "\n").count == AgentFileHead.shown)
    }
}
