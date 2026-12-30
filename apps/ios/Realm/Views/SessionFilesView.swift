import PDFKit
import RealmKit
import SwiftUI

/// A file the session's agent made or changed, gathered from every turn this phone holds: the files
/// `session.info` lists, each turn's made files, and each turn's changes as `session.changes` counts them.
struct AgentFile: Identifiable, Hashable {
    enum Change: Hashable { case made, changed }

    /// Where it is on the Mac, as a turn's files or the info name it; `session.file` reads it by this.
    /// Nil for a file only a turn's changes name, by its place in the checkout.
    var onMac: String?
    /// Where it is in the checkout, as `session.changes` names it.
    var relative: String?
    var change: Change
    var size: Double?
    var at: Millis?
    /// Lines across every turn that changed it; nil where git counted none, as for a picture.
    var additions: Int?
    var deletions: Int?
    /// The newest turn that changed it, whose diff it opens.
    var checkpointId: String?
    var changed: ChangedFile?
    /// The newest transcript row that named it; -1 for a file only the info names, from before them.
    var order: Int

    var path: String { onMac ?? relative ?? "" }
    var id: String { path }
    var name: String { ChangesWords.name(path) }

    /// The folder it is in: the checkout's where that is known, else the one it sits in on the Mac.
    var folder: String? {
        if let relative { return ChangesWords.folder(relative) }
        return onMac.map { (($0 as NSString).deletingLastPathComponent as NSString).lastPathComponent }
    }

    var countsLines: Bool { additions != nil }
    /// A changed file's card says its lines added and taken away; a made one's lines are all new, and it
    /// says its size and when instead.
    var showsCounts: Bool { change == .changed && countsLines }
}

/// A readable file is one the viewer opens as any of the session's files.
extension AgentFile: OpenableFile {
    var kind: String { FileKind.documentKind(path) }
    var mime: String { FilePrep.mime(of: path) }
}

enum AgentFiles {
    /// Every file the turns made or changed, newest first. A file a turn added is made, one it modified,
    /// renamed or retyped is changed, and one it deleted is left out; a file no turn's changes name (a
    /// folder that is no git checkout) is made, as the info has always called it. Sent files are not the
    /// agent's work, and are not here.
    static func gather(rows: [TranscriptRow], changes: [String: TurnChanges], info: [SessionFile]) -> [AgentFile] {
        var files: [AgentFile] = []
        func index(path: String) -> Int? {
            files.firstIndex { $0.onMac == path || ($0.onMac == nil && $0.relative.map { path.hasSuffix("/" + $0) } == true) }
        }
        func index(relative: String) -> Int? {
            files.firstIndex { $0.relative == relative || ($0.relative == nil && $0.onMac?.hasSuffix("/" + relative) == true) }
        }

        for row in rows.sorted(by: { $0.seq > $1.seq }) {
            if let checkpointId = row.checkpointId, let turn = changes[checkpointId] {
                for file in turn.files where file.status != "deleted" {
                    let made = ["added", "untracked"].contains(file.status)
                    if let i = index(relative: file.path) {
                        files[i].relative = file.path
                        // An older turn: its lines add to the newer one's, and a file it added was made.
                        if files[i].checkpointId == nil {
                            files[i].checkpointId = checkpointId
                            files[i].changed = file
                            files[i].change = made ? .made : .changed
                        } else if made {
                            files[i].change = .made
                        }
                        files[i].additions = sum(files[i].additions, file.additions)
                        files[i].deletions = sum(files[i].deletions, file.deletions)
                    } else {
                        files.append(AgentFile(relative: file.path, change: made ? .made : .changed, additions: file.additions,
                                               deletions: file.deletions, checkpointId: checkpointId, changed: file, order: row.seq))
                    }
                }
            }
            for made in row.madeFiles ?? [] {
                if let i = index(path: made.path) {
                    files[i].onMac = made.path
                    files[i].size = files[i].size ?? made.size
                } else {
                    files.append(AgentFile(onMac: made.path, change: .made, size: made.size, order: row.seq))
                }
            }
        }
        for file in info where !file.sent {
            if let i = index(path: file.path) {
                files[i].onMac = file.path
                files[i].size = files[i].size ?? file.size
                files[i].at = files[i].at ?? file.at
            } else {
                files.append(AgentFile(onMac: file.path, change: .made, size: file.size, at: file.at, order: -1))
            }
        }
        return files.stablySorted { a, b in
            a.order != b.order ? a.order > b.order : (a.at ?? 0) > (b.at ?? 0)
        }
    }

    /// "3 made · 2 changed".
    static func summary(_ files: [AgentFile]) -> String {
        let made = files.count { $0.change == .made }
        let changed = files.count - made
        return [made > 0 ? "\(made) made" : nil, changed > 0 ? "\(changed) changed" : nil].compactMap { $0 }.joined(separator: " · ")
    }

    /// The turns whose changes the screen reads: the newest first, as many as a phone asks for at once.
    static func checkpoints(_ rows: [TranscriptRow], limit: Int = 20) -> [String] {
        Array(rows.sorted { $0.seq > $1.seq }.compactMap(\.checkpointId).prefix(limit))
    }

    private static func sum(_ a: Int?, _ b: Int?) -> Int? {
        guard a != nil || b != nil else { return nil }
        return (a ?? 0) + (b ?? 0)
    }
}

/// A turn's diff of one file, pushed from a session's files.
struct TurnDiffRef: Hashable {
    let sessionId: String
    let checkpointId: String
    let file: ChangedFile
}

/// What a session's agent made and changed, in one place: the files it made, then the ones it changed,
/// each newest first and drawn as a preview of itself, as the desktop's documents grid draws a file.
/// A made file opens in the viewer; a changed one opens on what its newest turn did to it.
struct SessionFilesView: View {
    let sessionId: String
    @Environment(AppModel.self) private var model
    @Environment(\.dynamicTypeSize) private var dynamicTypeSize
    @State private var gallery: GalleryShown?

    /// Where the grid opens: its top, but its foot for the demo's shot of the changed files.
    #if DEBUG
    private static var openingAnchor: UnitPoint? { Demo.filesScrolled ? .bottom : nil }
    #else
    private static let openingAnchor: UnitPoint? = nil
    #endif

    var body: some View {
        let rows = model.store.transcript(sessionId).rows
        let info = model.work.info[sessionId]
        let files = AgentFiles.gather(rows: rows, changes: model.turnChanges, info: info?.files ?? [])
        let made = files.filter { $0.change == .made }
        let changed = files.filter { $0.change == .changed }
        ScrollView {
            LazyVStack(alignment: .leading, spacing: 0, pinnedViews: .sectionHeaders) {
                section("Made", glyph: "add", files: made, among: files)
                section("Changed", glyph: "edit", files: changed, among: files)
            }
            .padding(.bottom, Spacing.twentyFour)
        }
        .defaultScrollAnchor(Self.openingAnchor)
        .defaultScrollAnchor(Self.openingAnchor, for: .sizeChanges)
        .background(Ground.transcript)
        .softEdges(ground: Ground.transcript)
        .overlay {
            if files.isEmpty {
                if info == nil {
                    Unreached(what: "This session's files", working: model.isConnected)
                } else {
                    EmptyState("Nothing made yet", icon: "documents", description: "Files the agent makes or changes in this session show here.")
                }
            }
        }
        .navigationTitle("Files")
        .navigationSubtitle(AgentFiles.summary(files))
        .navigationBarTitleDisplayMode(.inline)
        .fullScreenCover(item: $gallery) { shown in
            AttachmentGallery(pages: shown.pages, source: shown.source, page: shown.page)
        }
        .task(id: model.channelGeneration) {
            async let info: Void = model.work.loadInfo(sessionId)
            async let changes: Void = loadChanges(rows)
            _ = await (info, changes)
        }
    }

    @ViewBuilder
    private func section(_ title: String, glyph: String, files: [AgentFile], among all: [AgentFile]) -> some View {
        if !files.isEmpty {
            Section {
                LazyVGrid(columns: columns, alignment: .leading, spacing: Spacing.twenty) {
                    ForEach(files) { file in
                        Button {
                            open(file, among: all)
                        } label: {
                            AgentFileCard(file: file, sessionId: sessionId)
                        }
                        .buttonStyle(.plain)
                        .accessibilityIdentifier("agent-file-\(file.name)")
                    }
                }
                .padding(.horizontal, Spacing.sixteen)
            } header: {
                SectionHead(title: "\(title) · \(files.count)") {
                    Hugeicon(glyph).foregroundStyle(Theme.secondary)
                }
            }
        }
    }

    /// Two to a row, as Files lays out its grid; one at the accessibility sizes, where a name needs the room.
    private var columns: [GridItem] {
        Array(repeating: GridItem(.flexible(), spacing: Spacing.twelve, alignment: .top), count: dynamicTypeSize.isAccessibilitySize ? 1 : 2)
    }

    private func open(_ file: AgentFile, among all: [AgentFile]) {
        if file.change == .changed || file.onMac == nil, let checkpointId = file.checkpointId, let changed = file.changed {
            model.path.append(.turnDiff(TurnDiffRef(sessionId: sessionId, checkpointId: checkpointId, file: changed)))
        } else if file.onMac != nil {
            openFile(file, among: all.filter { $0.onMac != nil }, from: .session(sessionId), model: model, gallery: &gallery)
        }
    }

    private func loadChanges(_ rows: [TranscriptRow]) async {
        let model = model
        let sessionId = sessionId
        await withTaskGroup(of: Void.self) { group in
            for checkpointId in AgentFiles.checkpoints(rows) {
                group.addTask { await model.loadChanges(checkpointId, in: sessionId) }
            }
        }
    }
}

/// A file as a square of itself with its name and a quiet line under it: a picture or a PDF's first page
/// edge to edge, the head of a text, and the file's mark for anything else. A changed file's quiet line
/// is its lines added and taken away; a made one's is its size and when.
private struct AgentFileCard: View {
    let file: AgentFile
    let sessionId: String
    @Environment(\.displayScale) private var displayScale

    var body: some View {
        VStack(alignment: .leading, spacing: Spacing.six) {
            AgentFilePreview(file: file, sessionId: sessionId)
                .aspectRatio(1, contentMode: .fit)
                .clipShape(RoundedRectangle(cornerRadius: Radius.small, style: .continuous))
                .overlay {
                    RoundedRectangle(cornerRadius: Radius.small, style: .continuous)
                        .strokeBorder(Theme.separator, lineWidth: 1 / displayScale)
                }
            VStack(alignment: .leading, spacing: Spacing.two) {
                Text(file.name)
                    .font(.subheadline.weight(.medium))
                    .foregroundStyle(Theme.label)
                    .lineLimit(2)
                    .truncationMode(.middle)
                HStack(spacing: Spacing.six) {
                    if file.showsCounts {
                        LineCounts(additions: file.additions, deletions: file.deletions)
                    }
                    if let quiet = AgentFileWords.quiet(file) {
                        Text(quiet)
                            .font(.footnote)
                            .foregroundStyle(Theme.secondary)
                            .lineLimit(1)
                            .truncationMode(.middle)
                    }
                }
            }
        }
        .contentShape(Rectangle())
        .accessibilityElement(children: .ignore)
        .accessibilityLabel(AgentFileWords.spoken(file))
        .accessibilityHint(file.change == .changed && file.checkpointId != nil ? "Shows what changed" : "Opens it")
    }
}

/// What a file's card says in words.
enum AgentFileWords {
    /// The line under the name: a changed file's folder beside its counts; a made one's size and when,
    /// or its folder where neither is known.
    static func quiet(_ file: AgentFile, now: Date = Date()) -> String? {
        if file.showsCounts { return file.folder }
        let size = file.size.map { Int64($0).formatted(.byteCount(style: .file)) }
        let when = file.at.map { Ago.text($0, now: now) }
        let parts = [size, when].compactMap { $0 }
        return parts.isEmpty ? file.folder : parts.joined(separator: " · ")
    }

    /// "report.md, made", "budget.csv, changed, 3 lines added, 1 taken away".
    static func spoken(_ file: AgentFile) -> String {
        var words = "\(file.name), \(file.change == .made ? "made" : "changed")"
        if file.showsCounts { words += ", \(file.additions ?? 0) lines added, \(file.deletions ?? 0) taken away" }
        return words
    }
}

/// The square of a file's card. Each kind is drawn from what the Mac already sends: a picture's small
/// copy, the head of a text, and for a PDF the whole file, read once and kept, under a size a phone
/// fetches without asking.
private struct AgentFilePreview: View {
    let file: AgentFile
    let sessionId: String
    @Environment(AppModel.self) private var model
    @Environment(\.displayScale) private var displayScale
    @State private var page: UIImage?
    @State private var head: String?
    @ScaledMetric(relativeTo: .subheadline) private var side: CGFloat = 170

    /// A PDF fetched whole for its first page; a larger one shows its mark.
    static let pdfLimit: Double = 8_000_000

    var body: some View {
        let path = file.onMac
        let picture = path.flatMap { FileKind.isPicture($0) ? model.thumbnail($0, in: sessionId) : nil } ?? page
        ZStack {
            Rectangle().fill(Fill.card)
            if let picture {
                Image(uiImage: picture)
                    .resizable()
                    .scaledToFill()
                    .transition(.opacity)
            } else if let head {
                Text(head)
                    .font(file.opening == .markdown ? .caption2 : .caption2.monospaced())
                    .foregroundStyle(Theme.secondary)
                    .lineSpacing(1)
                    .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .topLeading)
                    .padding(Spacing.eight)
                    .transition(.opacity)
            } else {
                Hugeicon(FileKind.symbol(file.path), .title2)
                    .foregroundStyle(Theme.secondary)
            }
        }
        .clipped()
        .animation(.easeOut(duration: 0.2), value: picture != nil || head != nil)
        .accessibilityHidden(true)
        .task(id: path) { await load() }
    }

    private func load() async {
        guard let path = file.onMac, model.isConnected else { return }
        if FileKind.isPicture(path) {
            await model.loadThumbnail(path, in: sessionId, side: side * displayScale)
        } else if file.kind == "pdf" {
            guard let size = file.size, size <= Self.pdfLimit,
                  let url = try? await model.wholeFile(path, name: file.name, in: .session(sessionId), progress: { _ in }) else { return }
            let width = side * displayScale
            page = await Task.detached(priority: .utility) {
                PDFDocument(url: url)?.page(at: 0)?.thumbnail(of: CGSize(width: width, height: width * 1.3), for: .mediaBox)
            }.value
        } else if file.opening != .gallery, case .text(let words, _)? = try? await model.preview(path, in: sessionId).preview {
            head = AgentFileHead.lines(words, markdown: file.opening == .markdown)
        }
    }
}

/// The first lines of a text, for its card: a page's top, without the blank lines and the Markdown marks
/// that would fill a square this small.
enum AgentFileHead {
    static let shown = 14

    static func lines(_ text: String, markdown: Bool) -> String {
        let lines = text.split(separator: "\n", omittingEmptySubsequences: true)
            .map { line in
                guard markdown else { return String(line) }
                let words = line.trimmingCharacters(in: .whitespaces)
                    .replacing(/^#{1,6}\s+/, with: "")
                    .replacingOccurrences(of: "**", with: "")
                // A table's row as its cells, which the pipes between them crowd at this size.
                guard words.hasPrefix("|") else { return words }
                return words.split(separator: "|").map { $0.trimmingCharacters(in: .whitespaces) }.filter { !$0.isEmpty }.joined(separator: "  ")
            }
            .filter { line in !line.trimmingCharacters(in: .whitespaces).isEmpty && !(markdown && line.allSatisfy { "-: ".contains($0) }) }
        return lines.prefix(shown).joined(separator: "\n")
    }
}
