import RealmKit
import SwiftUI
import UIKit
import UniformTypeIdentifiers

/// One row of a transcript, by its kind, each in a shape of its own: what was said, the work done, a
/// decision, what a turn changed or made, a notice. A kind this version cannot draw says so, never
/// blank.
struct TranscriptRowView: View {
    let row: TranscriptRow
    let sessionId: String
    /// The changes of this row's turn, which a tool line's diff is read from.
    var checkpointAfter: String?
    @Environment(\.newestTeammateCalls) private var newestTeammateCalls

    var body: some View {
        switch row.content {
        case .user(let text) where row.fromTeammate != nil:
            if let teammateId = row.fromTeammate { TeammateSaid(teammateId: teammateId, text: text) }
        case .user(let text):
            VStack(alignment: .trailing, spacing: 6) {
                if let files = row.sentFiles, !files.isEmpty { SentFiles(files: files, sessionId: sessionId) }
                if let tabs = row.sentTabs, !tabs.isEmpty { SentTabs(tabs: tabs) }
                if !text.isEmpty { UserBubble(text: text, turn: PromptTurn(sessionId: sessionId, seq: row.seq)) }
                if row.spoken { SaidAloud() }
            }
            .frame(maxWidth: .infinity, alignment: .trailing)
        case .assistant(let text, let streaming):
            VStack(alignment: .leading, spacing: 8) {
                MarkdownView(text)
                    .environment(\.agentViewMessage, AgentViewMessage(sessionId: sessionId, rowKey: row.key))
                if streaming {
                    LiveLine(word: "Writing")
                }
            }
        case .tool(_, _, let state, _) where row.teammateCall != nil:
            if let call = row.teammateCall {
                TeammateCallLine(call: call, state: state, newest: newestTeammateCalls.contains(row.key))
            }
        case .thinking, .tool:
            WorkRun(rows: [row], sessionId: sessionId, checkpointAfter: checkpointAfter)
        case .request(let request):
            RequestCard(request: request, sessionId: sessionId)
        case .plan(let text, let steps):
            PlanCard(text: text, steps: steps ?? [])
        case .notice(let text):
            if let checkpointId = row.checkpointId {
                ChangesCard(checkpointId: checkpointId, sessionId: sessionId, summary: text)
            } else if let files = row.madeFiles, !files.isEmpty {
                MadeFilesRow(files: files, sessionId: sessionId, summary: text)
            } else if let move = row.move {
                MoveLine(text: text, detail: row.noticeDetail, move: move)
            } else if row.goalTurn != nil {
                GoalTurnLine(text: text, prompt: row.noticeDetail)
            } else {
                NoticeLine(text: text)
            }
        case .error(let text, let hint):
            ErrorCard(text: text, hint: hint)
        case .unknown(let kind, let type):
            OpenOnMacView(kind: type ?? kind)
        }
    }
}

/// The turn a sent message starts, which its press-and-hold saves or unsaves.
struct PromptTurn: Equatable {
    let sessionId: String
    let seq: Int
}

/// What the person sent: right of the column, in a bubble a step off the transcript. Held, it copies,
/// and where it starts a turn the Mac has, saves the turn or unsaves it; a saved one has a bookmark
/// beside it. A teammate or a file it names reads as `@designer` in the accent, as the desktop draws
/// its chip.
struct UserBubble: View {
    let text: String
    var turn: PromptTurn?
    @Environment(AppModel.self) private var model
    @Environment(\.findMark) private var findMark

    var body: some View {
        let saved = turn.map { model.store.saved[$0.sessionId]?.contains($0.seq) == true } ?? false
        HStack(alignment: .center, spacing: 8) {
            Spacer(minLength: 56)
            if saved {
                Hugeicon("savedFilled", .footnote)
                    .foregroundStyle(Theme.tertiary)
                    .accessibilityLabel("Saved")
            }
            Text(findMark?.marked(Self.named(text)) ?? Self.named(text))
                .font(.body)
                .foregroundStyle(Theme.label)
                .padding(.horizontal, Spacing.sixteen)
                .padding(.vertical, Spacing.eight)
                .background(Fill.bubble, in: RoundedRectangle(cornerRadius: Radius.bubble, style: .continuous))
                .contentShape(.contextMenuPreview, RoundedRectangle(cornerRadius: Radius.bubble, style: .continuous))
                .contextMenu {
                    Button("Copy", hugeicon: "copy") {
                        UIPasteboard.general.string = text
                        UIImpactFeedbackGenerator(style: .light).impactOccurred()
                    }
                    if let turn {
                        Button(saved ? "Unsave turn" : "Save turn", hugeicon: saved ? "savedFilled" : "saved") {
                            model.toggleSaved(turn.seq, in: turn.sessionId)
                        }
                        .disabled(!model.isConnected)
                    }
                }
        }
        .accessibilityElement(children: .combine)
        .accessibilityLabel("You: \(String(Self.named(text).characters))\(saved ? ", saved" : "")")
    }

    static func named(_ text: String) -> AttributedString {
        var shown = AttributedString()
        var cursor = text.startIndex
        for chip in Mentions.chips(in: text) {
            shown += AttributedString(text[cursor..<chip.range.lowerBound])
            var name = AttributedString("@\(chip.label)")
            name.foregroundColor = Theme.accent
            name.font = .body.weight(.medium)
            shown += name
            cursor = chip.range.upperBound
        }
        shown += AttributedString(text[cursor...])
        return shown
    }
}

/// A message on its way: Sending… until the Mac has it, and what is in the way when it cannot go. The
/// files it takes show above it from this phone's own copies.
struct OutgoingMessageView: View {
    let item: OutgoingItem
    @Environment(AppModel.self) private var model

    var body: some View {
        VStack(alignment: .trailing, spacing: 6) {
            if !item.attachments.isEmpty {
                OutgoingFiles(attachments: item.attachments, files: model.store.files)
            }
            if case .message(let text) = item.payload {
                HStack(alignment: .center, spacing: 8) {
                    if item.isFailed {
                        Hugeicon("alertCircle", .title3)
                            .foregroundStyle(Tone.failed.agentColor)
                            .accessibilityHidden(true)
                    }
                    if !text.isEmpty { UserBubble(text: text) }
                }
            }
            OutgoingStatusView(item: item)
        }
        .frame(maxWidth: .infinity, alignment: .trailing)
    }
}

/// Where an outgoing message or answer is, in words: Sending…, waiting for the Mac and why, Sent, or
/// the Mac's refusal with what can be done about it.
struct OutgoingStatusView: View {
    let item: OutgoingItem
    var alignment: HorizontalAlignment = .trailing
    @Environment(AppModel.self) private var model

    var body: some View {
        switch item.state {
        case .sending, .unconfirmed:
            label("Sending…", symbol: nil, tone: .quiet)
        case .waiting:
            let status = model.linkStatus
            label(status.kind == .connected ? "Sending…" : status.waitingNote,
                  symbol: status.kind == .connected ? nil : status.symbol, tone: .quiet)
        case .delivered where item.delivery == .queue:
            // The Mac holds it for the turn's end; a turn that is stopped leaves it there, for the next.
            label("Queued on your Mac", symbol: "list", tone: .quiet)
        case .delivered:
            label(item.isMessage ? "Sent" : "Sent to your Mac", symbol: "check", tone: .quiet)
        case .failed(let reason):
            VStack(alignment: alignment, spacing: 8) {
                label(reason, symbol: "alert", tone: .failed)
                HStack(spacing: Spacing.eight) {
                    Button("Delete", role: .destructive) { model.discard(item) }
                    Button("Try again") { model.retry(item) }
                        .tint(Theme.label)
                }
                .buttonStyle(.bordered)
                .buttonBorderShape(.capsule)
                .controlSize(.small)
            }
        }
    }

    private func label(_ text: String, symbol: String?, tone: Tone) -> some View {
        HStack(spacing: Spacing.four) {
            if let symbol {
                Hugeicon(symbol)
            } else {
                ProgressView()
                    .controlSize(.mini)
            }
            Text(text)
                .multilineTextAlignment(alignment == .trailing ? .trailing : .leading)
        }
        .font(.footnote)
        .foregroundStyle(tone.agentColor)
        .accessibilityElement(children: .combine)
    }
}

/// A run of tool calls and thinking: the work done between two things said, each as one quiet line
/// that opens to its detail. The work is there to be looked into, not read past the result.
struct WorkRun: View {
    let rows: [TranscriptRow]
    let sessionId: String
    var checkpointAfter: String?

    var body: some View {
        // Each row's touch is taller than its 32 points, so the run overlaps its touches to keep the
        // ledger's 2-point gap between rows.
        VStack(alignment: .leading, spacing: LedgerButtonStyle.gap) {
            ForEach(Self.segments(rows), id: \.first?.key) { segment in
                if segment.count > 1 {
                    ToolGroupLine(rows: segment, sessionId: sessionId, checkpointAfter: checkpointAfter)
                } else if let row = segment.first {
                    WorkLine(row: row, sessionId: sessionId, checkpointAfter: checkpointAfter)
                }
            }
        }
        .padding(.vertical, -LedgerButtonStyle.reach)
    }

    /// The run in the lines it is drawn as: calls of one kind in a row, where the kind can be said as
    /// a count, together — "Read 4 files" — and everything else on its own.
    static func segments(_ rows: [TranscriptRow]) -> [[TranscriptRow]] {
        var segments: [[TranscriptRow]] = []
        var kind: ToolWords.Kind?
        for row in rows {
            let rowKind = row.groupableKind
            if let rowKind, rowKind == kind, var last = segments.popLast() {
                last.append(row)
                segments.append(last)
            } else {
                segments.append([row])
            }
            kind = rowKind
        }
        return segments
    }
}

private extension TranscriptRow {
    /// A tool call's kind when its calls can be counted under one line. One that shows a picture stands
    /// on its own, so the picture is in the transcript rather than folded under a count.
    var groupableKind: ToolWords.Kind? {
        guard case .tool(let name, _, _, _) = content, toolMedia?.isEmpty ?? true else { return nil }
        let kind = ToolWords.kind(name)
        return ToolWords.group(kind, count: 2, running: false) == nil ? nil : kind
    }
}

/// One line of the work: a tool call or the thinking.
private struct WorkLine: View {
    let row: TranscriptRow
    let sessionId: String
    var checkpointAfter: String?
    @Environment(\.waitingTools) private var waitingTools

    var body: some View {
        switch row.content {
        case .tool(let name, let summary, let state, let detail):
            VStack(alignment: .leading, spacing: 0) {
                ToolLine(name: name, summary: summary, state: state, detail: detail, sessionId: sessionId,
                         checkpointId: Edits.changes(name) ? checkpointAfter : nil, waiting: waitingTools.contains(row.key))
                if let pictures = row.toolMedia, !pictures.isEmpty {
                    ToolPictures(pictures: pictures, sessionId: sessionId)
                        .padding(.vertical, LedgerButtonStyle.reach)
                }
            }
        case .thinking(let text):
            ThinkingLine(text: text)
        default:
            EmptyView()
        }
    }
}

/// Calls of one kind in a row under one pill — "Ran 3 commands" — that opens to each of them, as
/// ChatGPT folds a run of commands. It says the newest's state: running, or failed if any did.
private struct ToolGroupLine: View {
    let rows: [TranscriptRow]
    let sessionId: String
    var checkpointAfter: String?
    @State private var open = false
    @Environment(\.holdPlace) private var holdPlace
    @Environment(\.accessibilityReduceMotion) private var reduceMotion
    @Environment(\.waitingTools) private var waitingTools

    var body: some View {
        let states = rows.compactMap { row -> ToolState? in
            if case .tool(_, _, let state, _) = row.content { state } else { nil }
        }
        let waiting = rows.last.map { waitingTools.contains($0.key) } ?? false
        let running = states.last == .running && !waiting
        let state: ToolState = running ? .running : states.contains(.error) ? .error : .done
        let kind = rows.first?.groupableKind ?? .other
        let words = waiting ? ToolWords.waiting : ToolWords.group(kind, count: rows.count, running: running) ?? ""
        VStack(alignment: .leading, spacing: 0) {
            Button {
                holdPlace()
                withAnimation(Motion.animation(reduceMotion)) { open.toggle() }
            } label: {
                LedgerRow(running: running, open: open, fillsWhenOpen: false) {
                    ToolStateGlyph(state: state, kind: kind, waiting: waiting)
                } label: {
                    Text(words)
                        .foregroundStyle(Theme.secondary)
                } end: {
                    if state == .error { FailedPill() }
                }
            }
            .buttonStyle(LedgerButtonStyle())
            .sensoryFeedback(.selection, trigger: open)
            .accessibilityLabel("\(words)\(state == .error ? ", one failed" : "")")
            .accessibilityValue(open ? "Open" : "Folded")
            if open {
                VStack(alignment: .leading, spacing: LedgerButtonStyle.gap) {
                    ForEach(rows) { row in
                        WorkLine(row: row, sessionId: sessionId, checkpointAfter: checkpointAfter)
                    }
                }
                .steps()
                .transition(.opacity)
            }
        }
    }
}

/// A finished turn's work, folded under one quiet line, "Read 6 files, ran 2 commands", so a long session
/// reads prompt, answer, prompt, answer. It opens to the work as it happened.
struct FoldedWork: View {
    let rows: [TranscriptRow]
    let sessionId: String
    var checkpointAfter: String?
    @State private var open = false
    @Environment(\.holdPlace) private var holdPlace
    @Environment(\.accessibilityReduceMotion) private var reduceMotion

    var body: some View {
        VStack(alignment: .leading, spacing: 0) {
            Button {
                holdPlace()
                withAnimation(Motion.animation(reduceMotion)) { open.toggle() }
            } label: {
                LedgerRow(open: open, fillsWhenOpen: false) {
                    Hugeicon("toolLayers", .callout)
                        .foregroundStyle(Theme.tertiary)
                } label: {
                    Text(Self.summary(rows))
                        .foregroundStyle(open ? Theme.label : Theme.secondary)
                } end: {
                    EmptyView()
                }
            }
            .buttonStyle(LedgerButtonStyle())
            .sensoryFeedback(.selection, trigger: open)
            .accessibilityLabel(Self.summary(rows))
            .accessibilityValue(open ? "Open" : "Folded")
            if open {
                VStack(alignment: .leading, spacing: Spacing.sixteen) {
                    ForEach(TranscriptLayout.items(rows, settled: false)) { item in
                        TranscriptItemView(item: item, sessionId: sessionId, checkpointAfter: checkpointAfter)
                    }
                }
                .steps()
                .transition(.opacity)
            }
        }
    }

    /// What the turn did, by kind in the order it first did each, as the mockups write it: "Read 6
    /// files, ran 2 commands", "Read 2 files, edited 1", "Read 1 file, searched". A noun already said is
    /// not said again, and one search is "searched". Calls of a kind with no count of its own are "N
    /// more steps"; a turn of only those, or only thinking, is "Worked · 6 steps".
    static func summary(_ rows: [TranscriptRow]) -> String {
        var kinds: [ToolWords.Kind] = [], counts: [ToolWords.Kind: Int] = [:], other = 0, steps = 0
        for row in rows {
            switch row.content {
            case .tool(let name, _, _, _):
                steps += 1
                let kind = ToolWords.kind(name)
                guard ToolWords.counted(kind) != nil else { other += 1; continue }
                if counts[kind] == nil { kinds.append(kind) }
                counts[kind, default: 0] += 1
            case .thinking:
                steps += 1
            default:
                break
            }
        }
        guard !kinds.isEmpty else { return "Worked · \(steps) \(steps == 1 ? "step" : "steps")" }
        var said: Set<String> = []
        var clauses: [String] = []
        for kind in kinds {
            guard let w = ToolWords.counted(kind), let count = counts[kind] else { continue }
            let verb = clauses.isEmpty ? w.past : w.past.lowercased()
            if kind == .search && count == 1 {
                clauses.append(verb)
            } else if said.contains(w.one) {
                clauses.append("\(verb) \(count)")
            } else {
                clauses.append("\(verb) \(count) \(count == 1 ? w.one : w.many)")
            }
            said.insert(w.one)
        }
        if other > 0 { clauses.append("\(other) more \(other == 1 ? "step" : "steps")") }
        return clauses.joined(separator: ", ")
    }
}

/// What a running turn is doing at the transcript's foot — thinking, or writing the words above it —
/// as Manus says it: a small dot in the quiet ink beside the word, which shimmers a few times and rests.
struct LiveLine: View {
    /// What the turn is doing, in the present tense: "Thinking", "Writing".
    let word: String
    @ScaledMetric(relativeTo: .subheadline) private var dot: CGFloat = 9

    var body: some View {
        HStack(spacing: 8) {
            Circle()
                .fill(Tone.working.agentColor)
                .frame(width: dot, height: dot)
                .restingPulse(when: true)
                .accessibilityHidden(true)
            Text(word)
                .font(.subheadline.weight(.medium))
                .foregroundStyle(Theme.secondary)
                .shimmer(when: true)
        }
        .frame(minHeight: 32)
        .accessibilityElement(children: .combine)
    }
}

/// What a tool's line says it did, in the tense of its state — "Running pnpm test" while it runs,
/// "Ran pnpm test" once done — with what it acted on, which is shown in mono.
enum ToolWords {
    struct Line: Equatable {
        let verb: String
        let object: String?
    }

    /// What a call held up by a permission says in place of its verb, as the desktop's row does.
    static let waiting = "Waiting for you"

    /// The calls a pending permission holds up, by row key: for each permission still unanswered, the
    /// newest call of the tool it asks about that is still running before it. The Mac's request does not
    /// name its call, and an agent asks before the call it is about runs.
    static func waiting(in rows: [TranscriptRow]) -> Set<String> {
        var running: [String: String] = [:]
        var held: Set<String> = []
        for row in rows {
            switch row.content {
            case .tool(let name, _, let state, _):
                running[name] = state == .running ? row.key : nil
            case .request(let request) where request.state == .pending && request.kind == .permission:
                if let key = running[request.tool] { held.insert(key) }
            default:
                break
            }
        }
        return held
    }

    static func line(tool: String, summary: String, running: Bool) -> Line {
        let acted = summary.isEmpty || summary == tool ? nil : summary
        if let (present, past) = verbs[tool] {
            return Line(verb: running ? present : past, object: acted)
        }
        if planTools.contains(tool) {
            return Line(verb: running ? "Updating the plan" : "Updated the plan", object: nil)
        }
        if let called = connectorTool(tool) {
            return Line(verb: called, object: acted)
        }
        return Line(verb: running ? "Calling \(tool)" : "Called \(tool)", object: acted)
    }

    /// A connector's tool as the desktop says it: the tool's own name in words, without the servers it
    /// came through. `mcp__realm__realm-agent__agent_start` is "Agent start", `mcp__linear__save_issue`
    /// is "Save issue"; nil for a tool that came through no connector.
    static func connectorTool(_ tool: String) -> String? {
        guard let range = tool.range(of: "__", options: .backwards) else { return nil }
        let words = tool[range.upperBound...].replacingOccurrences(of: "_", with: " ")
            .replacingOccurrences(of: "-", with: " ").trimmingCharacters(in: .whitespaces)
        guard let first = words.first else { return nil }
        return first.uppercased() + words.dropFirst()
    }

    /// What kind of work a tool does, the same for every agent: its glyph at rest, and which calls in
    /// a row gather under one line.
    enum Kind: Equatable {
        case run, read, edit, write, search, list, fetch, web, delegate, plan, browser, simulator, computer, connector, other

        /// The glyph a settled line leads with, so a column of them is read by shape, never thirty
        /// identical ticks (desktop: `toolGlyph`).
        var glyph: String {
            switch self {
            case .run: "terminal"
            case .read: "documents"
            case .edit, .write: "edit"
            case .search: "search"
            case .list: "folder"
            case .fetch, .web: "globe"
            case .delegate: "team"
            case .plan: "plan"
            case .browser: "browser"
            case .simulator: "simulator"
            case .computer: "macbook"
            case .connector: "plug"
            case .other: "tool"
            }
        }

        /// Whether its object is a file, which its line names by the file's own name.
        var actsOnFile: Bool { self == .read || self == .edit || self == .write }

        /// Whether its object is code, a path or a pattern, set in mono; a sub-agent's task, a search's
        /// words or a connector's argument is prose, and reads in the system's face.
        var objectIsCode: Bool {
            switch self {
            case .run, .read, .edit, .write, .search, .list, .fetch: true
            default: false
            }
        }
    }

    static func kind(_ tool: String) -> Kind {
        if let kind = kinds[tool] { return kind }
        if planTools.contains(tool) { return .plan }
        guard tool.contains("__") else { return .other }
        // Realm's own servers come through its gateway under their own names: `mcp__realm__realm-browser__…`.
        let parts = tool.components(separatedBy: "__")
        switch parts.count >= 2 ? parts[parts.count - 2] : "" {
        case "realm-browser": return .browser
        case "realm-simulator": return .simulator
        case "realm-computer": return .computer
        case "realm-agent": return .delegate
        default: return .connector
        }
    }

    /// What a line shows of what a tool acted on: a file by its own name — the folders it is in are
    /// the line's accessible name, and its detail — anything else as the Mac summarised it.
    static func shown(_ object: String, kind: Kind) -> String {
        guard kind.actsOnFile, object.contains("/"), !object.hasSuffix("/") else { return object }
        return ChangesWords.name(object)
    }

    /// A run of calls of one kind, said once: "Read 4 files", "Running 3 commands". Nil for a kind
    /// whose calls each say something of their own — a sub-agent, a connector, a step in the Simulator.
    static func group(_ kind: Kind, count: Int, running: Bool) -> String? {
        guard let w = counted(kind) else { return nil }
        return "\(running ? w.present : w.past) \(count) \(count == 1 ? w.one : w.many)"
    }

    /// How a kind whose calls are said together is counted: its verbs, and the noun it counts.
    static func counted(_ kind: Kind) -> (present: String, past: String, one: String, many: String)? {
        switch kind {
        case .run: ("Running", "Ran", "command", "commands")
        case .read: ("Reading", "Read", "file", "files")
        case .edit: ("Editing", "Edited", "file", "files")
        case .write: ("Writing", "Wrote", "file", "files")
        case .search: ("Searching", "Searched", "time", "times")
        case .list: ("Listing", "Listed", "folder", "folders")
        case .fetch: ("Fetching", "Fetched", "page", "pages")
        default: nil
        }
    }

    private static let kinds: [String: Kind] = {
        var table: [String: Kind] = [:]
        let groups: [([String], Kind)] = [
            (["Bash", "Shell", "shell", "exec_command", "local_shell", "run_command"], .run),
            (["Read", "read_file", "view", "ReadFile", "view_image"], .read),
            (["Edit", "MultiEdit", "NotebookEdit", "str_replace", "str_replace_based_edit_tool", "apply_patch", "edit_file"], .edit),
            (["Write", "write_file", "create_file"], .write),
            (["Grep", "Glob", "grep", "glob", "find", "search", "codebase_search", "file_search"], .search),
            (["LS", "ls", "list_dir"], .list),
            (["WebFetch", "fetch", "web_fetch"], .fetch),
            (["WebSearch", "web_search"], .web),
            (["Task", "Agent", "spawn_agent"], .delegate),
        ]
        for (tools, kind) in groups { for tool in tools { table[tool] = kind } }
        return table
    }()

    private static let planTools: Set<String> = ["TodoWrite", "update_plan", "todo_write"]

    private static let verbs: [String: (String, String)] = {
        var table: [String: (String, String)] = [:]
        let groups: [([String], (String, String))] = [
            (["Bash", "Shell", "shell", "exec_command", "local_shell", "run_command"], ("Running", "Ran")),
            (["Read", "read_file", "view", "ReadFile"], ("Reading", "Read")),
            (["Edit", "MultiEdit", "NotebookEdit", "str_replace", "str_replace_based_edit_tool", "apply_patch", "edit_file"], ("Editing", "Edited")),
            (["Write", "write_file", "create_file"], ("Writing", "Wrote")),
            (["Grep", "Glob", "grep", "glob", "find", "search", "codebase_search", "file_search"], ("Searching", "Searched")),
            (["LS", "ls", "list_dir"], ("Listing", "Listed")),
            (["WebFetch", "fetch", "web_fetch"], ("Fetching", "Fetched")),
            (["WebSearch", "web_search"], ("Searching the web for", "Searched the web for")),
            (["Task", "Agent", "spawn_agent"], ("Handing off", "Handed off")),
        ]
        for (tools, words) in groups { for tool in tools { table[tool] = words } }
        return table
    }()
}

/// The tools whose work is a file changed, so their line opens onto the change itself.
enum Edits {
    static func changes(_ tool: String) -> Bool {
        ["Edit", "MultiEdit", "Write", "NotebookEdit", "apply_patch"].contains(tool)
    }

    /// The changed file a tool's summary names: the one whose path ends the summary, or that the
    /// summary ends, however either was shortened.
    static func file(named summary: String, in changes: TurnChanges) -> ChangedFile? {
        let named = summary.trimmingCharacters(in: .whitespaces)
        guard !named.isEmpty else { return nil }
        return changes.files.first { named.hasSuffix($0.path) || $0.path.hasSuffix(named) }
    }
}

/// A ledger row of the work that opens: the press is a deeper fill, arriving at once, never a size. Its
/// touch reaches past the row above and below, to 44 points.
struct LedgerButtonStyle: ButtonStyle {
    /// How far the touch reaches past the row, top and bottom.
    static let reach: CGFloat = 6
    /// The gap the rows keep between them (`.mt-worked` margin, 2 pt), less the touch each lends.
    static let gap: CGFloat = 2 - 2 * reach

    func makeBody(configuration: Configuration) -> some View {
        configuration.label
            .environment(\.pillPressed, configuration.isPressed)
            .padding(.vertical, Self.reach)
            .contentShape(Rectangle())
    }
}

extension EnvironmentValues {
    @Entry var pillPressed = false
    /// The calls held up by a permission the person has not answered, by row key (`ToolWords.waiting(in:)`).
    @Entry var waitingTools: Set<String> = []
}

extension View {
    /// The rail a run of steps hangs on (`.mb-steps`): inset 7, a hairline, the steps 13 in from it.
    func steps() -> some View {
        padding(.leading, 13)
            .overlay(alignment: .leading) {
                Rectangle().fill(Theme.separatorStrong).frame(width: 1)
            }
            .padding(.leading, 7)
            .padding(.bottom, 6)
    }
}

/// One line of the work as the mockup's ledger draws it (`.mt-worked`): 32 points, the glyph of its
/// kind, the verb in the strong weight and what it acted on in mono, then its meta and the chevron at
/// the trailing edge. Open, the row takes a fill that runs 8 points past the column on each side.
struct LedgerRow<Glyph: View, Label: View, End: View>: View {
    var running = false
    /// Nil for a row that opens nothing, so it has no chevron.
    var open: Bool?
    /// Whether opening it fills the row. A fold's own line only changes its ink (`.mb-open`).
    var fillsWhenOpen = true
    @ViewBuilder let glyph: Glyph
    @ViewBuilder let label: Label
    @ViewBuilder let end: End
    @Environment(\.pillPressed) private var pressed

    var body: some View {
        let isOpen = open == true && fillsWhenOpen
        HStack(spacing: 7) {
            glyph
                .glyphColumn(16, relativeTo: .callout)
            HStack(spacing: 7) {
                label
            }
            .font(.footnote)
            .lineLimit(1)
            .shimmer(when: running)
            Spacer(minLength: 0)
            HStack(spacing: 4) {
                end
                if let open {
                    Hugeicon(open ? "chevronDown" : "chevronRight", .caption)
                }
            }
            .font(.footnote.monospacedDigit())
            .foregroundStyle(Theme.tertiary)
        }
        .frame(minHeight: 32)
        .padding(.horizontal, isOpen ? 8 : 0)
        .background(pressed ? Palette.hover2 : isOpen ? Fill.well : .clear, in: RoundedRectangle(cornerRadius: Radius.small, style: .continuous))
        .padding(.horizontal, isOpen ? -8 : 0)
    }
}

/// The pill a failed call ends its row with (`.mb-failpill`): 22 points, the cross and the word, in red.
private struct FailedPill: View {
    var body: some View {
        HStack(spacing: 4) {
            Hugeicon("alertCircle", size: 13, relativeTo: .caption)
            Text("Failed")
                .font(.caption.weight(.medium))
        }
        .foregroundStyle(Tone.failed.agentColor)
        .padding(.leading, 6)
        .padding(.trailing, 8)
        .frame(height: 22)
        .background(Tone.failed.agentColor.opacity(0.12), in: Capsule())
    }
}

private struct ToolLine: View {
    let name: String
    let summary: String
    let state: ToolState
    let detail: String?
    let sessionId: String
    /// The turn's changes, when this tool changed a file and its turn has settled.
    let checkpointId: String?
    /// The call waits on the person's answer to a permission, so nothing is running yet.
    var waiting = false
    @State private var open = false
    @State private var showingAll = false
    @Environment(\.holdPlace) private var holdPlace
    @Environment(\.accessibilityReduceMotion) private var reduceMotion

    /// A tool's output shows this many lines in place; the rest opens in a sheet of its own.
    static let previewLines = 16

    var body: some View {
        let running = state == .running && !waiting
        let said = ToolWords.line(tool: name, summary: summary, running: running)
        let words = waiting ? ToolWords.Line(verb: ToolWords.waiting, object: said.object) : said
        let kind = ToolWords.kind(name)
        VStack(alignment: .leading, spacing: 0) {
            Button {
                holdPlace()
                withAnimation(Motion.animation(reduceMotion)) { open.toggle() }
            } label: {
                LedgerRow(running: running, open: open) {
                    ToolStateGlyph(state: state, kind: kind, waiting: waiting)
                } label: {
                    // The verb is whole before the object gets any room, but it can still be cut:
                    // set at its own width, a long name pushed every row of the transcript off screen.
                    Text(words.verb)
                        .font(.footnote.weight(.medium))
                        .foregroundStyle(Theme.label)
                        .layoutPriority(1)
                    if let object = words.object {
                        ToolObject(text: ToolWords.shown(object, kind: kind), code: kind.objectIsCode)
                    }
                } end: {
                    if state == .error { FailedPill() }
                }
            }
            .buttonStyle(LedgerButtonStyle())
            .sensoryFeedback(.selection, trigger: open)
            .accessibilityLabel("\([words.verb, words.object].compactMap { $0 }.joined(separator: waiting ? ", " : " "))\(state == .error ? ", failed" : "")")
            .accessibilityValue(open ? "Open" : "Folded")
            .accessibilityHint(checkpointId == nil ? "Shows what it printed" : "Shows the change")
            if open {
                Group {
                    if let checkpointId {
                        InlineDiff(path: summary, checkpointId: checkpointId, sessionId: sessionId)
                    } else {
                        output
                    }
                }
                .padding(.top, 4)
                .padding(.bottom, 10)
                .transition(.opacity)
            }
        }
    }

    private var output: some View {
        let text = detail ?? (waiting ? "Runs once you allow it." : state == .running ? "Still running." : "No output.")
        let lines = text.split(separator: "\n", omittingEmptySubsequences: false)
        let kind = ToolWords.kind(name)
        return VStack(alignment: .leading, spacing: 8) {
            VStack(alignment: .leading, spacing: 0) {
                HStack(spacing: 7) {
                    if kind == .run {
                        Text("$").foregroundStyle(Theme.tertiary)
                    }
                    Text(ToolWords.shown(summary, kind: kind))
                        .foregroundStyle(Theme.label)
                        .lineLimit(1)
                        .truncationMode(.tail)
                    Spacer(minLength: 0)
                    Text("\(lines.count) \(lines.count == 1 ? "line" : "lines")")
                        .font(.footnote)
                        .foregroundStyle(Theme.secondary)
                        .padding(.trailing, 6)
                }
                .font(.custom(RealmType.monoName, size: 12.5, relativeTo: .footnote))
                .padding(.leading, 12)
                .padding(.trailing, 6)
                .frame(height: 38)
                Divider()
                    .overlay(Palette.divider)
                ScrollView(.horizontal) {
                    Text(lines.prefix(Self.previewLines).joined(separator: "\n"))
                        .font(.custom(RealmType.monoName, size: 12, relativeTo: .caption))
                        .lineSpacing(19 - 12 * 1.32)
                        .foregroundStyle(detail == nil ? Theme.secondary : Theme.label)
                        .textSelection(.enabled)
                        .fixedSize()
                        .padding(.horizontal, 12)
                        .padding(.top, 10)
                        .padding(.bottom, 12)
                }
                .scrollIndicators(.hidden)
            }
            .frame(maxWidth: .infinity, alignment: .leading)
            .background(Fill.card, in: RoundedRectangle(cornerRadius: Radius.card, style: .continuous))
            if lines.count > Self.previewLines {
                Button("Show all \(lines.count) lines") { showingAll = true }
                    .font(.footnote.weight(.medium))
                    .padding(.leading, 4)
            }
        }
        .sheet(isPresented: $showingAll) {
            OutputSheet(title: name, summary: summary, output: text)
        }
    }
}

/// What a tool acted on, quiet beside its verb, cut in the middle when it does not fit, since a path's
/// end and a command's start are both what tell one from another.
private struct ToolObject: View {
    let text: String
    let code: Bool

    var body: some View {
        Group {
            if code {
                Text(text).font(.custom(RealmType.monoName, size: 12.5, relativeTo: .footnote))
            } else {
                Text(text).font(.footnote)
            }
        }
        .foregroundStyle(Theme.secondary)
        .lineLimit(1)
        .truncationMode(.middle)
    }
}

/// A tool's state by the shape of its glyph: a run's indicator while it works, a raised hand while it
/// waits on the person (in ink: the request's card is the one place that says it in amber), a cross
/// when it failed, and at rest the glyph of its kind, in the quiet ink.
private struct ToolStateGlyph: View {
    let state: ToolState
    let kind: ToolWords.Kind
    var waiting = false

    var body: some View {
        let (symbol, color): (String, Color) = switch state {
        case .running where waiting: ("alertCircle", Theme.secondary)
        case .running: ("progress.indicator", Tone.working.agentColor)
        case .done: (kind.glyph, Theme.tertiary)
        case .error: ("errorCircle", Tone.failed.agentColor)
        }
        Hugeicon(symbol, .callout)
            .foregroundStyle(color)
            .restingPulse(when: state == .running && !waiting)
            .accessibilityHidden(true)
    }
}

/// The whole of a long output, read to its last character in both directions.
private struct OutputSheet: View {
    let title: String
    let summary: String
    let output: String
    @Environment(\.dismiss) private var dismiss

    var body: some View {
        NavigationStack {
            ScrollView([.horizontal, .vertical]) {
                Text(output)
                    .mono(.caption)
                    .foregroundStyle(Theme.label)
                    .textSelection(.enabled)
                    .fixedSize()
                    .padding(16)
            }
            .background(Ground.transcript)
            .softEdges(ground: Ground.transcript)
            .navigationTitle(title)
            .navigationSubtitle(summary)
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .topBarTrailing) {
                    Button("Close", hugeicon: "close") { dismiss() }
                }
            }
        }
    }
}

/// Thinking is folded: a quiet line that opens to the words.
private struct ThinkingLine: View {
    let text: String
    @State private var open = false
    @Environment(\.holdPlace) private var holdPlace
    @Environment(\.accessibilityReduceMotion) private var reduceMotion

    var body: some View {
        VStack(alignment: .leading, spacing: 0) {
            Button {
                holdPlace()
                withAnimation(Motion.animation(reduceMotion)) { open.toggle() }
            } label: {
                LedgerRow(open: open) {
                    Hugeicon("context", .callout)
                        .foregroundStyle(Theme.tertiary)
                } label: {
                    Text("Thinking")
                        .font(.footnote.weight(.medium))
                        .foregroundStyle(Theme.label)
                } end: {
                    EmptyView()
                }
            }
            .buttonStyle(LedgerButtonStyle())
            .sensoryFeedback(.selection, trigger: open)
            .accessibilityLabel("Thinking")
            .accessibilityValue(open ? "Open" : "Folded")
            if open {
                Text(text)
                    .font(.subheadline)
                    .italic()
                    .foregroundStyle(Theme.secondary)
                    .textSelection(.enabled)
                    .fixedSize(horizontal: false, vertical: true)
                    .padding(.leading, 16)
                    .padding(.vertical, 6)
            }
        }
    }
}

/// The agent's plan, and its steps with where each one is.
struct PlanCard: View {
    let text: String?
    let steps: [PlanStep]

    var body: some View {
        VStack(alignment: .leading, spacing: 12) {
            HStack(alignment: .firstTextBaseline) {
                Label("Plan", hugeicon: "plan")
                    .font(.body.weight(.semibold))
                    .foregroundStyle(Theme.label)
                Spacer(minLength: 8)
                if !steps.isEmpty {
                    Text(PlanSteps.progress(steps))
                        .font(.footnote)
                        .monospacedDigit()
                        .foregroundStyle(Theme.secondary)
                }
            }
            if !steps.isEmpty {
                PlanSteps(steps: steps)
            }
            if let text, !text.isEmpty {
                MarkdownView(text)
                    .environment(\.proseGround, .card)
            }
        }
        .padding(Spacing.sixteen)
        .frame(maxWidth: .infinity, alignment: .leading)
        .surface()
    }
}

/// A plan's steps, each with the glyph and the word for where it is.
struct PlanSteps: View {
    let steps: [PlanStep]

    var body: some View {
        VStack(alignment: .leading, spacing: Spacing.eight) {
            ForEach(Array(steps.enumerated()), id: \.offset) { _, step in
                HStack(alignment: .firstTextBaseline, spacing: Spacing.eight) {
                    Hugeicon(Self.symbol(step.status))
                        .foregroundStyle(Self.tone(step.status).agentColor)
                        .glyphColumn(22, relativeTo: .body)
                    Text(step.text)
                        .font(.body)
                        .foregroundStyle(step.status == "completed" ? Theme.secondary : Theme.label)
                        .strikethrough(step.status == "completed", color: Theme.tertiary)
                        .fixedSize(horizontal: false, vertical: true)
                }
                .accessibilityElement(children: .combine)
                .accessibilityValue(Self.word(step.status))
            }
        }
    }

    /// "1 of 3 done".
    static func progress(_ steps: [PlanStep]) -> String {
        "\(steps.filter { $0.status == "completed" }.count) of \(steps.count) done"
    }

    static func symbol(_ status: String) -> String {
        switch status {
        case "completed": "checkCircle"
        case "in_progress": "pending"
        default: "circle"
        }
    }

    static func tone(_ status: String) -> Tone {
        switch status {
        case "completed": .done
        case "in_progress": .working
        default: .quiet
        }
    }

    static func word(_ status: String) -> String {
        switch status {
        case "completed": "Done"
        case "in_progress": "In progress"
        case "pending": "Not started"
        default: status
        }
    }
}

/// What one turn changed, as a card that opens the files and their diffs: the count and the lines
/// added and taken away, each in its colour and with its sign, then the first few files.
struct ChangesCard: View {
    let checkpointId: String
    let sessionId: String
    /// The Mac's own line for it, said until the files arrive or where they cannot.
    let summary: String
    @Environment(AppModel.self) private var model
    @Environment(\.dynamicTypeSize) private var dynamicTypeSize
    @State private var reviewing = false

    static let listed = 3

    var body: some View {
        let changes = model.turnChanges[checkpointId]
        // A turn that changed nothing has no card: the Mac measured it, and found nothing to review.
        if changes?.totalFiles != 0 {
            card(changes)
        }
    }

    private func card(_ changes: TurnChanges?) -> some View {
        // At the accessibility sizes each count goes under what it counts: beside it, the title and the
        // names were cut to a few letters.
        let ax = dynamicTypeSize.isAccessibilitySize
        return Button {
            reviewing = true
        } label: {
            VStack(alignment: .leading, spacing: Spacing.eight) {
                HStack(alignment: .firstTextBaseline, spacing: 8) {
                    Hugeicon("diff", .footnote)
                        .foregroundStyle(Theme.secondary)
                    VStack(alignment: .leading, spacing: 4) {
                        Text(changes.map(ChangesWords.files) ?? summary)
                            .font(.subheadline.weight(.semibold))
                            .foregroundStyle(Theme.label)
                            .lineLimit(ax ? 4 : 2)
                        if ax, let changes, changes.countsLines {
                            LineCounts(additions: changes.additions, deletions: changes.deletions)
                        }
                    }
                    Spacer(minLength: 8)
                    if !ax, let changes, changes.countsLines {
                        LineCounts(additions: changes.additions, deletions: changes.deletions)
                    }
                    Hugeicon("chevronRight", .caption)
                        .foregroundStyle(Theme.tertiary)
                }
                if let changes {
                    VStack(alignment: .leading, spacing: 6) {
                        ForEach(changes.files.prefix(Self.listed), id: \.path) { file in
                            let line = ax ? AnyLayout(VStackLayout(alignment: .leading, spacing: 2)) : AnyLayout(HStackLayout(spacing: 8))
                            line {
                                Text(ChangesWords.name(file.path))
                                    .mono(.footnote)
                                    .foregroundStyle(Theme.secondary)
                                    .lineLimit(ax ? 3 : 1)
                                    .truncationMode(.middle)
                                if !ax { Spacer(minLength: 8) }
                                LineCounts(additions: file.additions, deletions: file.deletions, binary: file.additions == nil)
                            }
                        }
                        if changes.totalFiles > Self.listed {
                            Text("\(changes.totalFiles - Self.listed) more")
                                .font(.footnote)
                                .foregroundStyle(Theme.secondary)
                        }
                    }
                    .padding(.leading, 24)
                }
            }
            .padding(Spacing.sixteen)
            .frame(maxWidth: .infinity, alignment: .leading)
            .contentShape(RoundedRectangle(cornerRadius: Radius.card, style: .continuous))
        }
        .buttonStyle(CardButtonStyle())
        .accessibilityLabel(changes?.spoken ?? summary)
        .task(id: checkpointId) { await model.loadChanges(checkpointId, in: sessionId) }
        .sheet(isPresented: $reviewing) {
            ChangesSheet(checkpointId: checkpointId, sessionId: sessionId)
        }
        .accessibilityHint("Opens the changed files and their diffs")
    }
}

/// A card that opens: a surface a step off the ground, its press one rung up, arriving at once.
struct CardButtonStyle: ButtonStyle {
    func makeBody(configuration: Configuration) -> some View {
        configuration.label
            .background(configuration.isPressed ? Palette.hover : Fill.card,
                        in: RoundedRectangle(cornerRadius: Radius.card, style: .continuous))
    }
}

/// Lines added and taken away, each with its sign and in its colour, never colour alone.
struct LineCounts: View {
    let additions: Int?
    let deletions: Int?
    var binary = false

    var body: some View {
        // Counts are never broken over lines, wherever they are squeezed.
        if binary {
            Text("Binary")
                .font(.footnote)
                .foregroundStyle(Theme.secondary)
                .fixedSize()
        } else {
            HStack(spacing: 6) {
                Text("+\(additions ?? 0)").foregroundStyle(DiffInk.added)
                Text("−\(deletions ?? 0)").foregroundStyle(DiffInk.removed)
            }
            .font(.footnote.weight(.medium))
            .monospacedDigit()
            .fixedSize()
            .accessibilityElement(children: .ignore)
            .accessibilityLabel("\(additions ?? 0) lines added, \(deletions ?? 0) taken away")
        }
    }
}

/// How a turn's changes are said.
enum ChangesWords {
    /// "Changed 3 files".
    static func files(_ changes: TurnChanges) -> String {
        "Changed \(changes.totalFiles) \(changes.totalFiles == 1 ? "file" : "files")"
    }

    /// A path's own name, its last part.
    static func name(_ path: String) -> String {
        path.split(separator: "/").last.map(String.init) ?? path
    }

    /// The folder a path is in, or nil at the top.
    static func folder(_ path: String) -> String? {
        let parts = path.split(separator: "/")
        return parts.count > 1 ? parts.dropLast().joined(separator: "/") : nil
    }
}

extension TurnChanges {
    var additions: Int { files.compactMap(\.additions).reduce(0, +) }
    var deletions: Int { files.compactMap(\.deletions).reduce(0, +) }
    /// Whether any of it has lines to count: a turn that changed only pictures has none, and "+0 −0"
    /// beside it would say it changed nothing.
    var countsLines: Bool { files.contains { $0.additions != nil } }
    /// What it comes to, said: "Changed 2 files, 20 lines added, 3 taken away".
    var spoken: String {
        countsLines ? "\(ChangesWords.files(self)), \(additions) lines added, \(deletions) taken away" : ChangesWords.files(self)
    }
}

/// The files a turn made — a picture rendered, a report or a PDF written for the person — as tiles
/// that open each one where Documents would: words in the reader, a PDF or a picture in the gallery.
struct MadeFilesRow: View {
    let files: [MadeFile]
    let sessionId: String
    let summary: String
    @Environment(AppModel.self) private var model
    @State private var gallery: GalleryShown?

    var body: some View {
        VStack(alignment: .leading, spacing: 8) {
            Text(summary)
                .font(.footnote)
                .foregroundStyle(Theme.secondary)
            ScrollView(.horizontal) {
                HStack(spacing: Spacing.eight) {
                    ForEach(files, id: \.path) { file in
                        Button {
                            openFile(file, among: files, from: .session(sessionId), model: model, gallery: &gallery)
                        } label: {
                            FileTile(file: file, sessionId: sessionId)
                        }
                        .buttonStyle(.plain)
                    }
                }
            }
            .scrollIndicators(.hidden)
        }
        .fullScreenCover(item: $gallery) { shown in
            AttachmentGallery(pages: shown.pages, source: shown.source, page: shown.page)
        }
    }
}

/// A file as a square tile with its name under it, as Files shows one: a picture as itself, once the
/// Mac has sent a small copy, anything else as its kind's glyph.
private struct FileTile: View {
    let file: MadeFile
    let sessionId: String
    @Environment(AppModel.self) private var model
    @Environment(\.displayScale) private var displayScale
    @ScaledMetric(relativeTo: .footnote) private var side: CGFloat = 92

    var body: some View {
        let thumbnail = model.thumbnail(file.path, in: sessionId)
        VStack(spacing: 6) {
            ZStack {
                RoundedRectangle(cornerRadius: Radius.card, style: .continuous)
                    .fill(Fill.card)
                if let thumbnail {
                    Image(uiImage: thumbnail)
                        .resizable()
                        .scaledToFill()
                        .frame(width: side, height: side)
                        .clipShape(RoundedRectangle(cornerRadius: Radius.card, style: .continuous))
                        .overlay {
                            // A picture's edge, so a dark one does not bleed into the ground.
                            RoundedRectangle(cornerRadius: Radius.card, style: .continuous)
                                .strokeBorder(Theme.separator, lineWidth: 1 / displayScale)
                        }
                        .transition(.opacity)
                } else {
                    Hugeicon(FileKind.symbol(file.path), .title2)
                        .foregroundStyle(Theme.label)
                }
            }
            .frame(width: side, height: side)
            Text(file.name)
                .font(.caption)
                .foregroundStyle(Theme.label)
                .lineLimit(2)
                .truncationMode(.middle)
                .multilineTextAlignment(.center)
                .frame(width: side)
        }
        .animation(.easeOut(duration: 0.2), value: thumbnail != nil)
        .task(id: file.path) {
            guard FileKind.isPicture(file.path) else { return }
            await model.loadThumbnail(file.path, in: sessionId, side: side * displayScale)
        }
        .accessibilityElement(children: .ignore)
        .accessibilityLabel(file.name)
        .accessibilityHint("Opens it")
    }
}

/// The pictures a tool call showed, under its line and as wide as the column, each its own shape.
/// One opens in the gallery, to zoom and share.
private struct ToolPictures: View {
    let pictures: [ToolPicture]
    let sessionId: String
    @Environment(AppModel.self) private var model
    @State private var gallery: GalleryShown?

    var body: some View {
        VStack(alignment: .leading, spacing: Spacing.eight) {
            ForEach(pictures, id: \.path) { picture in
                Button {
                    openFile(picture, among: pictures, from: .session(sessionId), model: model, gallery: &gallery)
                } label: {
                    ToolPictureView(picture: picture, sessionId: sessionId)
                }
                .buttonStyle(.plain)
            }
        }
        .fullScreenCover(item: $gallery) { shown in
            AttachmentGallery(pages: shown.pages, source: shown.source, page: shown.page)
        }
    }
}

private struct ToolPictureView: View {
    let picture: ToolPicture
    let sessionId: String
    @Environment(AppModel.self) private var model
    @Environment(\.displayScale) private var displayScale
    /// Before the picture arrives, a quiet box this tall holds its place.
    @ScaledMetric(relativeTo: .body) private var waitingHeight: CGFloat = 160
    /// A phone's own screenshot is twice as tall as the column is wide; this keeps it to a glance.
    @ScaledMetric(relativeTo: .body) private var tallest: CGFloat = 420
    /// The column is never wider than this on a phone; the Mac's copy is at most 1024 pixels anyway.
    private static let widest: CGFloat = 440

    var body: some View {
        let image = model.thumbnail(picture.path, in: sessionId)
        let shape = RoundedRectangle(cornerRadius: Radius.card, style: .continuous)
        Group {
            if let image {
                Image(uiImage: image)
                    .resizable()
                    .aspectRatio(image.size, contentMode: .fit)
                    .clipShape(shape)
                    .overlay {
                        // A picture's edge, so a dark one does not bleed into the ground.
                        shape.strokeBorder(Theme.separator, lineWidth: 1 / displayScale)
                    }
                    .transition(.opacity)
            } else {
                shape.fill(Fill.card)
                    .frame(height: waitingHeight)
                    .overlay {
                        Hugeicon("image", .title2)
                            .foregroundStyle(Theme.tertiary)
                    }
            }
        }
        .frame(maxWidth: .infinity, maxHeight: tallest, alignment: .leading)
        .animation(.easeOut(duration: 0.2), value: image != nil)
        .task(id: picture.path) {
            await model.loadToolPicture(picture.path, in: sessionId, width: Self.widest * displayScale)
        }
        .accessibilityElement(children: .ignore)
        .accessibilityLabel(picture.name)
        .accessibilityAddTraits(.isImage)
        .accessibilityHint("Opens it")
    }
}

/// A file's kind by its extension, as the glyph that says it.
enum FileKind {
    /// The desktop's kind for a file known only by its path, which decides where it opens: Markdown to
    /// read, a PDF in the gallery, a text in monospace, and anything else for Quick Look.
    static func documentKind(_ path: String) -> String {
        let ext = (path as NSString).pathExtension.lowercased()
        if ["md", "markdown", "mdx"].contains(ext) { return "doc" }
        if ext == "pdf" { return "pdf" }
        return UTType(filenameExtension: ext)?.conforms(to: .text) == true ? "code" : "preview"
    }

    /// A picture the Mac can make a small copy of.
    static func isPicture(_ path: String) -> Bool {
        ["png", "jpg", "jpeg", "gif", "heic", "webp", "tiff"].contains((path as NSString).pathExtension.lowercased())
    }

    static func symbol(_ path: String) -> String {
        switch (path as NSString).pathExtension.lowercased() {
        case "png", "jpg", "jpeg", "gif", "heic", "webp", "svg", "tiff": "image"
        case "mov", "mp4", "m4v", "webm": "video"
        case "pdf": "filePdf"
        case "md", "txt", "rtf": "documents"
        case "zip", "gz", "tar": "fileZip"
        default: "documents"
        }
    }
}

/// Something the session reports about itself — a compaction, a restart — said in the middle, as
/// Messages says what happened to a conversation.
private struct NoticeLine: View {
    let text: String

    var body: some View {
        Label(text, hugeicon: "info")
            .font(.footnote)
            .foregroundStyle(Theme.secondary)
            .multilineTextAlignment(.center)
            .frame(maxWidth: .infinity)
    }
}

/// A move of the session, said in the middle as a notice is: under way with a spinner, then where it
/// went, or why it stayed, in its tone. The desktop keeps a move's paths in a tooltip; here a tap shows
/// them, or a failed move's reason as the Mac gave it.
private struct MoveLine: View {
    let text: String
    /// The paths from and to, or why a failed move stopped.
    let detail: String?
    let move: MoveMark
    @State private var showsDetail = false

    var body: some View {
        VStack(spacing: 4) {
            switch move {
            case .moving:
                // A spinner has no baseline of its own, and would sit below the words on theirs.
                HStack(spacing: 6) {
                    ProgressView()
                        .controlSize(.mini)
                    Text(text)
                        .foregroundStyle(Theme.secondary)
                }
            case .moved, .failed:
                // The mark is part of the sentence, so a line that wraps stays centred as one.
                let mark = move == .moved
                    ? Hugeicon.inline("arrowRight", .footnote).foregroundStyle(Theme.secondary)
                    : Hugeicon.inline("alert", .footnote).foregroundStyle(Tone.failed.agentColor)
                Text("\(mark) \(text)")
                    .foregroundStyle(move == .failed ? Theme.label : Theme.secondary)
                    .fixedSize(horizontal: false, vertical: true)
                    .accessibilityLabel(text)
            }
            if showsDetail, let detail {
                // A reason is often git's own output, read line by line from the left.
                Text(detail)
                    .mono(.caption)
                    .foregroundStyle(Theme.tertiary)
                    .lineLimit(move == .failed ? 6 : 2)
                    .truncationMode(move == .failed ? .tail : .middle)
                    .multilineTextAlignment(move == .failed ? .leading : .center)
                    .frame(maxWidth: .infinity, alignment: move == .failed ? .leading : .center)
            }
        }
        .font(.footnote)
        .multilineTextAlignment(.center)
        .frame(maxWidth: .infinity)
        .contentShape(Rectangle())
        .onTapGesture {
            if move != .moving, detail != nil { withAnimation(.easeOut(duration: 0.2)) { showsDetail.toggle() } }
        }
        .accessibilityElement(children: .combine)
        .accessibilityIdentifier("move-\(move.rawValue)")
    }
}

/// An error, with the fix the Mac knows for it.
private struct ErrorCard: View {
    let text: String
    let hint: String?

    var body: some View {
        HStack(alignment: .firstTextBaseline, spacing: Spacing.eight) {
            Hugeicon("alert")
                .foregroundStyle(Tone.failed.agentColor)
            VStack(alignment: .leading, spacing: 4) {
                Text(text)
                    .font(.body.weight(.medium))
                    .foregroundStyle(Theme.label)
                if let hint, !hint.isEmpty {
                    Text(hint)
                        .font(.subheadline)
                        .foregroundStyle(Theme.secondary)
                }
            }
            .fixedSize(horizontal: false, vertical: true)
        }
        .padding(Spacing.sixteen)
        .frame(maxWidth: .infinity, alignment: .leading)
        .surface()
        .accessibilityElement(children: .combine)
        .accessibilityLabel("Error: \(text)\(hint.map { ". \($0)" } ?? "")")
    }
}

/// A row this version of the app cannot draw. Nothing is ever blank.
struct OpenOnMacView: View {
    static let words = "Open this on your Mac"
    let kind: String

    var body: some View {
        Label(Self.words, hugeicon: "laptop")
            .font(.footnote)
            .foregroundStyle(Theme.secondary)
            .frame(maxWidth: .infinity)
            .accessibilityLabel("\(Self.words). This iPhone cannot show it yet.")
            .accessibilityIdentifier("open-on-mac-\(kind)")
    }
}
