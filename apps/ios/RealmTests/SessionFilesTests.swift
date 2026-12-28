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
}
