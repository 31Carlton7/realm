import RealmKit
import SwiftUI

/// A session: its transcript, and at its foot what the next press is — the request it waits on in the
/// composer's place, or the composer with what the turn changed and a suggested reply over it.
struct SessionView: View {
    let sessionId: String
    @Environment(AppModel.self) private var model
    @Environment(\.accessibilityReduceMotion) private var reduceMotion
    /// Where the transcript is scrolled to: its foot, until the reader scrolls it themselves.
    @State private var position = ScrollPosition(idType: String.self, edge: .bottom)
    @State private var atBottom = true
    /// The reader is at the newest row, so what arrives keeps them there. Scrolling away, or opening
    /// something in place, lets go of it; coming to rest at the foot again, the press for the newest
    /// row, or sending takes it back.
    @State private var follows = true
    @State private var dragging = false
    /// How many of the transcript's newest items are drawn; earlier ones are a press away.
    @State private var shown = SessionView.window
    /// The height the transcript is seen through, between the bars: a short transcript fills it from
    /// the bottom, so there is never less content than window to place.
    @State private var viewport: CGFloat = 0
    @FocusState private var composing: Bool
    @State private var showsInfo = false
    @State private var find = FindState()
    /// The item a search opened the session at, and the words it matched, marked for a moment so the
    /// eye finds them.
    @State private var flashed: (item: String, words: String)?

    /// The items drawn at a time. Every one drawn is measured as it is, so the foot is where the
    /// transcript really ends at any text size — a lazy list places it by guesses, and a long answer
    /// at the largest sizes is many screens tall.
    static let window = 60

    var body: some View {
        let transcript = model.store.transcript(sessionId)
        let outgoing = Self.outgoing(model.store.outbox, transcript, in: sessionId)
        let row = transcript.session.map { model.rowEdits.applied(to: $0) ?? $0 }
        let status = transcript.status ?? transcript.session?.status
        // The request the foot holds is drawn there, not twice: answered, it comes back to where it
        // was asked, as the record of it.
        let footRequest = PendingRequest.first(in: transcript, outbox: model.store.outbox)?.request.requestId
        let laidOut = transcript.rows.filter { !$0.isRequest(footRequest) && !$0.changedNothing }
        let settled = status != .running && status != .waiting
        let items = TranscriptLayout.items(laidOut, settled: settled)
        let drawn = items.suffix(shown)
        let finds = find.isOpen ? transcript.keys(saying: find.query) : []
        let place = FindPlace(keys: finds, current: find.current, macHasEarlier: transcript.hasMore, asking: find.asking)
        let found = find.current.flatMap { TranscriptLayout.itemId(holding: $0, in: items) }
        // A teammate's chat is headed by the teammate, and its replies are the teammate's.
        let teammate = model.work.teammate(chat: sessionId)
        // Held in two parts: as one chain, Xcode 26.6's type checker gives up on this body.
        let scroller = ScrollView {
            VStack(alignment: .leading, spacing: Spacing.twenty) {
                if drawn.count < items.count, let first = drawn.first {
                    // A quiet line, as ChatGPT says its earlier messages: the reading below it is the point.
                    Button {
                        shown += Self.window
                        // The reader stays with the row they were reading; the earlier ones open above it.
                        position.scrollTo(id: first.id, anchor: .top)
                    } label: {
                        HStack(spacing: 6) {
                            Text("Earlier messages")
                            Hugeicon("chevronUp", .caption)
                        }
                        .font(.subheadline.weight(.medium))
                        .foregroundStyle(Palette.ink2)
                        .frame(maxWidth: .infinity, minHeight: 44)
                        .contentShape(Rectangle())
                    }
                    .buttonStyle(.plain)
                } else if transcript.hasMore {
                    Label("Earlier messages are on your Mac", hugeicon: "laptop")
                        .font(.footnote)
                        .foregroundStyle(Palette.ink2)
                        .frame(maxWidth: .infinity)
                }
                if transcript.rows.isEmpty && outgoing.isEmpty {
                    EmptyTranscript(isLoaded: transcript.session != nil)
                }
                let replies = TranscriptLayout.replyStarts(Array(drawn))
                ForEach(drawn) { item in
                    VStack(alignment: .leading, spacing: Spacing.eight) {
                        if replies.contains(item.id), let teammate {
                            TeammateSpeaker(teammate: teammate)
                        } else if replies.contains(item.id), let row {
                            SpeakerLabel(session: row)
                        }
                        TranscriptItemView(item: item, sessionId: sessionId)
                            .environment(\.findMark, findMark(on: item.id, found: found))
                    }
                    .keepsToOfferedWidth()
                    .freshEntrance(born: item.firstKey.flatMap { model.rowBirths[$0] })
                    .id(item.id)
                }
                .environment(\.newestTeammateCalls, TeammateCallState.newest(in: transcript.rows))
                .environment(\.waitingTools, ToolWords.waiting(in: transcript.rows))
                .environment(\.turnReplies, TranscriptLayout.replies(laidOut, settled: settled))
                // Thinking is said where the next words will come, as Manus says it; what the turn is
                // doing otherwise, and for how long, is the current step's card over the composer.
                if transcript.isLive, status == .running, LiveActivity.of(transcript.rows) == .thinking {
                    LiveLine(word: "Thinking")
                }
                ForEach(outgoing) { item in
                    OutgoingMessageView(item: item)
                        .keepsToOfferedWidth()
                        .id(item.id.uuidString)
                }
            }
            .padding(.horizontal, 16)
            .padding(.vertical, 12)
            .frame(minHeight: viewport, alignment: .bottom)
        }
        .scrollPosition($position)
        .defaultScrollAnchor(.bottom, for: .initialOffset)
        .defaultScrollAnchor(.bottom, for: .alignment)
        // While the reader follows, a change of size keeps the foot where it is; once they have let
        // go, what arrives below leaves the rows they are reading where they are.
        .defaultScrollAnchor(follows ? .bottom : nil, for: .sizeChanges)
        .scrollDismissesKeyboard(.interactively)
        .environment(\.holdPlace) { follows = false }
        .onScrollGeometryChange(for: CGFloat.self) { geometry in
            geometry.containerSize.height - geometry.contentInsets.top - geometry.contentInsets.bottom
        } action: { _, height in
            viewport = max(0, height)
        }
        .onScrollPhaseChange { _, phase in
            dragging = phase == .tracking || phase == .interacting || phase == .decelerating
            if dragging {
                follows = false
            } else if phase == .idle && atBottom {
                // A reader who comes to rest at the foot is following again.
                follows = true
            }
        }
        .onChange(of: position.isPositionedByUser) { _, byUser in
            // Scrolled by an accessibility action or a key rather than a drag.
            if byUser && !atBottom { follows = false }
        }
        .onScrollGeometryChange(for: ScrollFoot.self, of: ScrollFoot.init) { old, new in
            if new.atFoot != atBottom {
                withAnimation(Motion.animation(reduceMotion)) { atBottom = new.atFoot }
            }
            if new.atFoot {
                if !dragging { follows = true }
                model.markSeen(sessionId)
            } else if follows && !dragging && new.frame != old.frame {
                // The bars grew — a request docked, the composer took another line: the foot stays
                // in view for a reader who follows.
                position.scrollTo(edge: .bottom)
            }
        }
        .onChange(of: transcript.rows.last) {
            // A row arrived, or the newest grew: a reader who follows sees it.
            if follows && !dragging { position.scrollTo(edge: .bottom) }
        }
        .onChange(of: outgoing.count) { old, new in
            // What the person just sent is always brought into view.
            if new > old { scrollToBottom() }
        }
        .onChange(of: transcript.isLive) { _, live in
            if live && atBottom { model.markSeen(sessionId) }
        }
        scroller
        .background(Ground.transcript)
        // The foot's edge is its card's own: the chips and the dock over the composer float on a
        // transcript that stays crisp around them.
        .softEdges(.top, ground: Ground.transcript)
        .safeAreaBar(edge: .bottom) {
            // A find is the foot's one bar while it is open: the composer, and the press for the newest
            // row, come back when it is done.
            if find.showsComposer {
                SessionFoot(sessionId: sessionId, composing: $composing, showsLatest: !atBottom && !transcript.rows.isEmpty) {
                    scrollToBottom()
                }
            } else {
                FindBar(query: $find.query, place: place) {
                    stepFind(place, older: true, items: items)
                } newer: {
                    stepFind(place, older: false, items: items)
                } done: {
                    find.close()
                }
                .softFoot(ground: Ground.transcript)
            }
        }
        .onChange(of: find.query) {
            find.typed(matching: finds)
            if let current = find.current { reveal(current, in: items) }
        }
        .onChange(of: MatchReady(live: transcript.isLive, rows: transcript.rows.count), initial: true) {
            revealSearchMatch(transcript, items: items)
        }
        .navigationTitle(teammate?.name ?? row?.displayTitle ?? "Session")
        .navigationBarTitleDisplayMode(.inline)
        .toolbar {
            // The title and its line open the session's info, as a contact's name heads Messages.
            ToolbarItem(placement: .principal) {
                Button {
                    showsInfo = true
                } label: {
                    if let teammate {
                        TeammateTitle(teammate: teammate, connected: model.isConnected)
                    } else {
                        SessionTitle(title: row?.displayTitle ?? "Session", subtitle: subtitle(transcript))
                    }
                }
                .buttonStyle(.plain)
                .accessibilityHint("Shows the session's info")
                .accessibilityIdentifier("session-title")
            }
            if let row {
                ToolbarItem(placement: .topBarTrailing) { SessionMenu(row: row) { find.open() } }
                .sharedBackgroundVisibility(.hidden)
            }
        }
        .sheet(isPresented: $showsInfo) {
            SessionInfoSheet(sessionId: sessionId)
        }
        .task(id: model.channelGeneration) { await model.open(sessionId) }
        .task(id: model.channelGeneration) { await model.loadSaved(sessionId) }
        // Where it runs changes as a move ends, whichever device asked for it.
        .task(id: ScreensAsked(generation: model.channelGeneration, connected: model.isConnected, status: status)) {
            await model.loadMoveOptions(sessionId)
        }
        // A turn is what opens a simulator or a machine, so the bar asks again as one starts and ends.
        .task(id: ScreensAsked(generation: model.channelGeneration, connected: model.isConnected, status: status)) {
            await model.loadScreens(sessionId)
        }
        .onDisappear {
            Task { await model.close(sessionId) }
        }
    }

    /// The session's status and space while the Mac is there; the Mac's state when it is not, since
    /// a status from before the connection went is not news.
    private func subtitle(_ transcript: Transcript) -> String {
        guard model.isConnected, let status = transcript.status ?? transcript.session?.status else { return model.macLine }
        return [status == .running ? "Working" : status.word, transcript.session?.spaceName]
            .compactMap { $0 }.filter { !$0.isEmpty }.joined(separator: " · ")
    }

    /// Brings an item into the drawn window and to the middle of the screen, letting go of the foot.
    private func reveal(_ rowKey: String, in items: [TranscriptItem]) {
        guard let id = TranscriptLayout.itemId(holding: rowKey, in: items),
              let index = items.firstIndex(where: { $0.id == id }) else { return }
        shown = max(shown, items.count - index)
        follows = false
        Task { @MainActor in
            // Drawn first, so there is a row of that id to scroll to.
            await Task.yield()
            withAnimation(Motion.animation(reduceMotion)) { position.scrollTo(id: id, anchor: .center) }
        }
    }

    /// The next match a step of the find goes to. Before the oldest here, the Mac is asked for every row
    /// it sends, and the step lands on the match before where the find stood, if one came.
    private func stepFind(_ place: FindPlace, older: Bool, items: [TranscriptItem]) {
        if let next = place.step(older: older) {
            find.current = next
            reveal(next, in: items)
            return
        }
        guard older, place.olderIsOnMac else { return }
        let stood = place.current
        Task {
            find.asking = true
            await model.openEarlier(sessionId)
            find.asking = false
            let transcript = model.store.transcript(sessionId)
            let keys = transcript.keys(saying: find.query)
            let landed = FindPlace(keys: keys, current: stood, macHasEarlier: transcript.hasMore).step(older: true)
            guard let landed else { return }
            find.current = landed
            let status = transcript.status ?? transcript.session?.status
            reveal(landed, in: TranscriptLayout.items(transcript.rows, settled: status != .running && status != .waiting))
        }
    }

    /// Opened from a search: once the Mac's rows are here, the message that matched is shown with its
    /// words marked for a moment. Once only, and not over this iPhone's copy, which may not reach back to it.
    private func revealSearchMatch(_ transcript: Transcript, items: [TranscriptItem]) {
        guard transcript.isLive, !transcript.rows.isEmpty, let match = model.searchMatches[sessionId] else { return }
        model.searchMatches[sessionId] = nil
        guard let key = transcript.rowKey(matching: match.seq), let id = TranscriptLayout.itemId(holding: key, in: items) else { return }
        reveal(key, in: items)
        flashed = (id, match.words)
        Task { @MainActor in
            try? await Task.sleep(for: .seconds(2))
            withAnimation(.easeOut(duration: 0.6)) { if flashed?.item == id { flashed = nil } }
        }
    }

    /// The words marked in an item: while a find is open, its words wherever they appear, a step more
    /// in the match it stands on; else a search's words in the message it opened the session at.
    private func findMark(on item: String, found: String?) -> FindMark? {
        if find.isOpen { return FindMark.find(find.query, current: item == found) }
        guard let flashed, flashed.item == item else { return nil }
        return .search(flashed.words)
    }

    private func scrollToBottom() {
        follows = true
        withAnimation(Motion.animation(reduceMotion)) { position.scrollTo(edge: .bottom) }
    }

    /// The messages on their way that the transcript's foot shows: not one the Mac's queue holds, which
    /// the queue over the composer shows, so a message is never drawn twice.
    static func outgoing(_ outbox: Outbox, _ transcript: Transcript, in sessionId: String) -> [OutgoingItem] {
        let queued = outbox.inQueue(transcript.queued ?? [], for: sessionId)
        return outbox.items(for: sessionId).filter { $0.isMessage && queued[$0.id] == nil }
    }
}

/// The bar's title and the line under it, as the system draws an inline title and its subtitle.
private struct SessionTitle: View {
    let title: String
    let subtitle: String

    var body: some View {
        VStack(spacing: Spacing.two) {
            Text(title)
                .font(.body.weight(.semibold))
                .foregroundStyle(Palette.ink)
            Text(subtitle)
                .font(.caption)
                .foregroundStyle(Palette.ink2)
        }
        .lineLimit(1)
        .contentShape(Rectangle())
        .accessibilityElement(children: .combine)
    }
}

/// When the bar asks the Mac again what the session's space has open to watch.
private struct ScreensAsked: Equatable {
    let generation: Int
    let connected: Bool
    let status: SessionStatus?
}

/// The transcript as a search's match waits on it: fresh from the Mac, and how many rows it holds.
private struct MatchReady: Equatable {
    let live: Bool
    let rows: Int
}

/// Where a transcript stands in its scroll view, as one value, so a change can be told apart from the
/// moment before it: a scroll moves only the offset, while bars that grow or shrink change the frame.
struct ScrollFoot: Equatable {
    var content: CGFloat
    var offset: CGFloat
    /// The bottom of what is seen above the bars at the foot, in the content's terms.
    var seen: CGFloat
    /// The height left between the bars.
    var frame: CGFloat

    init(content: CGFloat, offset: CGFloat, seen: CGFloat, frame: CGFloat) {
        self.content = content
        self.offset = offset
        self.seen = seen
        self.frame = frame
    }

    init(_ geometry: ScrollGeometry) {
        self.init(content: geometry.contentSize.height, offset: geometry.contentOffset.y,
                  seen: geometry.visibleRect.maxY - geometry.contentInsets.bottom,
                  frame: geometry.containerSize.height - geometry.contentInsets.top - geometry.contentInsets.bottom)
    }

    /// Within a few points of the newest row, the bars aside.
    var atFoot: Bool { seen >= content - Self.slack }

    static let slack: CGFloat = 32
}

extension EnvironmentValues {
    /// Called by a row that opens in place — a fold, a tool's output, the thinking — before it does:
    /// the reader is reading there, so the rows they opened stay where they are rather than the foot.
    @Entry var holdPlace: @MainActor () -> Void = {}
    /// Each finished turn's whole reply, keyed by the answer it ends on: what that answer's Copy takes.
    @Entry var turnReplies: [String: String] = [:]
}

/// What a running turn is doing where no row on screen says so already: a tool that runs and text
/// that streams say it themselves. Thinking is the foot's live line to say; working, the current step's.
enum LiveActivity: Equatable {
    case thinking, working

    static func of(_ rows: [TranscriptRow]) -> LiveActivity? {
        guard let last = rows.last else { return .working }
        switch last.content {
        case .tool(_, _, .running, _): return nil
        case .assistant(_, true): return nil
        case .request(let request) where request.state == .pending: return nil
        case .thinking: return .thinking
        default: return .working
        }
    }
}

/// The top of the session's foot, on cards lifted as the composer is: the link's trouble in the
/// middle, with a press to try again, and the way back to the newest row at the trailing edge, as
/// Manus keeps its own. A turn's work is not its to say: that is the current step's card, so nothing
/// floats over the reading while the Mac is there.
private struct SessionPill: View {
    let showsLatest: Bool
    let toLatest: () -> Void
    @Environment(AppModel.self) private var model
    @Environment(\.accessibilityReduceMotion) private var reduceMotion
    @State private var trying = false

    var body: some View {
        let shown = model.shownLinkStatus
        let shownLink: LinkStatus.Kind? = shown.isConnected ? nil : shown.kind
        ZStack(alignment: .trailing) {
            if let away = shownLink {
                Button {
                    Task {
                        trying = true
                        await model.refresh()
                        trying = false
                    }
                } label: {
                    HStack(spacing: Spacing.eight) {
                        if trying || away == .connecting {
                            ProgressView().controlSize(.small)
                        } else {
                            Hugeicon(away.glyph)
                                .foregroundStyle(away.tone.agentColor)
                        }
                        // The dot keeps to the words before it, so a second line starts on Retry.
                        Text(PillWords.away(away, reconnecting: model.linkTroubled).replacingOccurrences(of: " · ", with: "\u{00A0}· "))
                            .font(.subheadline.weight(.medium))
                            .foregroundStyle(Palette.ink)
                            .multilineTextAlignment(.center)
                    }
                    .padding(.horizontal, Spacing.sixteen)
                    // As tall as its words: at the accessibility sizes they take two lines rather
                    // than lose the Retry at their end.
                    .padding(.vertical, 6)
                    .frame(minHeight: 40)
                }
                .buttonStyle(.plain)
                .background(Fill.floating, in: Capsule())
                .floatingLift()
                .disabled(trying || away == .connecting)
                .accessibilityHint("Tries to reach your Mac again")
                .frame(maxWidth: .infinity)
                // Clear of the way to the newest row beside it.
                .padding(.horizontal, 56)
            }
            if showsLatest {
                Button(action: toLatest) {
                    Hugeicon("arrowDown", .body)
                        .foregroundStyle(Palette.ink)
                        .frame(width: 40, height: 40)
                }
                .buttonStyle(.plain)
                .background(Fill.floating, in: Circle())
                .floatingLift()
                .accessibilityLabel("Latest")
                .accessibilityHint("Scrolls to the newest message")
                .accessibilityShowsLargeContentViewer()
                .padding(.trailing, 16)
            }
        }
        .frame(maxWidth: .infinity, alignment: .trailing)
        .animation(Motion.animation(reduceMotion), value: showsLatest)
        .animation(Motion.animation(reduceMotion), value: shownLink)
    }
}

/// What the pill says about the link while the Mac is away.
enum PillWords {
    /// `reconnecting`: the link was up a moment ago, so this is it coming back.
    static func away(_ kind: LinkStatus.Kind, reconnecting: Bool = false) -> String {
        switch kind {
        case .connecting: reconnecting ? "Reconnecting…" : "Connecting…"
        case .asleep: "Mac asleep · Retry"
        case .notAnswering: "Mac not answering · Retry"
        case .relayUnreachable: "Can't reach the relay · Retry"
        case .notConnected: "Not connected · Retry"
        case .refused(let reason): reason
        case .connected: "Connected"
        }
    }

    /// How long a turn has been working: "12s", "3m 12s", "1h 4m"; spoken in whole words.
    static func elapsed(_ interval: TimeInterval, spoken: Bool = false) -> String {
        Duration.seconds(max(0, Int(interval)))
            .formatted(.units(allowed: [.hours, .minutes, .seconds], width: spoken ? .wide : .narrow, maximumUnitCount: 2))
    }
}

/// What sits at a session's foot. The request it waits on takes the composer's place, opaque, as the
/// thing to do next; folded away, it is one line, and the composer comes back under it with Stop and
/// its draft as it was.
private struct SessionFoot: View {
    let sessionId: String
    var composing: FocusState<Bool>.Binding
    /// The reader has scrolled away from the newest row.
    let showsLatest: Bool
    let toLatest: () -> Void
    @Environment(AppModel.self) private var model
    @Environment(\.accessibilityReduceMotion) private var reduceMotion
    @State private var folded: String?

    var body: some View {
        let transcript = model.store.transcript(sessionId)
        let pending = PendingRequest.first(in: transcript, outbox: model.store.outbox)
        let reviewable = TranscriptLayout.reviewable(transcript.rows)
        let empty = (model.composerDrafts[sessionId] ?? "").isEmpty && (model.draftAttachments[sessionId] ?? []).isEmpty
        let hint = empty ? transcript.hint.flatMap { $0.isEmpty ? nil : $0 } : nil
        let docked = pending.map { folded != $0.request.requestId } ?? false
        let delegated = !(model.work.subagents[sessionId] ?? []).isEmpty
        // The pill rides in the bar rather than over the transcript, so the newest row is never under it.
        let pill = showsLatest || !model.shownLinkStatus.isConnected
        VStack(spacing: Spacing.eight) {
            if pill {
                SessionPill(showsLatest: showsLatest, toLatest: toLatest)
                    .transition(.opacity)
            }
            if let pending, docked {
                WaitingDock(pending: pending, sessionId: sessionId, fold: { folded = pending.request.requestId })
                    .padding(.horizontal, 12)
                    .padding(.bottom, 8)
                    .softFoot(ground: Ground.transcript)
                    .transition(reduceMotion ? .opacity : .move(edge: .bottom).combined(with: .opacity))
            } else {
                if let pending {
                    FoldedRequest(pending: pending, sessionId: sessionId, unfold: { folded = nil })
                        .padding(.horizontal, 12)
                } else if reviewable != nil || hint != nil || delegated {
                    FootChips(sessionId: sessionId, checkpointId: reviewable, hint: hint) { text in
                        model.composerDrafts[sessionId] = text
                        composing.wrappedValue = true
                    }
                }
                WorkDock(sessionId: sessionId)
                    .padding(.horizontal, 12)
                QueueStrip(sessionId: sessionId)
                    .padding(.horizontal, 12)
                ComposerView(sessionId: sessionId, focused: composing)
                    .softFoot(ground: Ground.transcript)
                    .transition(.opacity)
            }
        }
        .animation(Motion.animation(reduceMotion), value: docked)
        .animation(Motion.animation(reduceMotion), value: pending?.request.requestId)
        .animation(Motion.animation(reduceMotion), value: pill)
    }
}

/// A request folded out of the composer's way: who asks, in one line that brings the card back. Stop
/// is the composer's, on the row under it.
struct FoldedRequest: View {
    let pending: PendingRequest
    let sessionId: String
    let unfold: () -> Void
    @Environment(AppModel.self) private var model
    @Environment(\.dynamicTypeSize) private var dynamicTypeSize
    @ScaledMetric(relativeTo: .subheadline) private var lineHeight: CGFloat = 20

    var body: some View {
        let session = model.store.transcript(sessionId).session
        Button(action: unfold) {
            HStack(spacing: 8) {
                Hugeicon("alertCircle")
                    .foregroundStyle(Tone.waiting.agentColor)
                Text("\(Asker.name(pending.request, agent: session?.agent ?? "")) is waiting on you")
                    .font(.subheadline.weight(.medium))
                    .foregroundStyle(Palette.ink)
                    .lineLimit(dynamicTypeSize.isAccessibilitySize ? nil : 1)
                Spacer(minLength: 4)
                Hugeicon("chevronUp", .footnote)
                    .foregroundStyle(Palette.ink3)
            }
            .padding(.horizontal, 16)
            .frame(minHeight: 48)
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .background(Fill.card, in: PillShape(oneLine: max(48, lineHeight + 16)))
        .accessibilityHint("Opens the request")
    }
}

/// The chips over the composer: who is working (the session's sub-agents), Review changes for what the
/// last turn changed, and the reply the Mac suggests, which a press puts in the field to send or to change.
/// They scroll sideways, and at the accessibility sizes wrap onto rows of their own, with the reply whole.
struct FootChips: View {
    let sessionId: String
    let checkpointId: String?
    let hint: String?
    let useHint: (String) -> Void
    @Environment(AppModel.self) private var model
    @Environment(\.dynamicTypeSize) private var dynamicTypeSize
    @State private var reviewing = false

    var body: some View {
        if dynamicTypeSize.isAccessibilitySize {
            ChipRows(spacing: 8) { chips }
                .padding(.horizontal, 12)
        } else {
            ScrollView(.horizontal) {
                HStack(spacing: 8) { chips }
                    .padding(.horizontal, 12)
            }
            .scrollIndicators(.hidden)
            .scrollClipDisabled()
        }
    }

    @ViewBuilder
    private var chips: some View {
        SubagentsChip(sessionId: sessionId)
        if let checkpointId, model.turnChanges[checkpointId]?.totalFiles != 0 {
            Button {
                reviewing = true
            } label: {
                HStack(spacing: 6) {
                    Hugeicon("diff")
                    Text("Review changes")
                    if let changes = model.turnChanges[checkpointId], changes.countsLines {
                        LineCounts(additions: changes.additions, deletions: changes.deletions)
                    }
                }
                .font(.subheadline.weight(.medium))
            }
            .buttonStyle(ChipButtonStyle())
            .task(id: checkpointId) { await model.loadChanges(checkpointId, in: sessionId) }
            .sheet(isPresented: $reviewing) {
                ChangesSheet(checkpointId: checkpointId, sessionId: sessionId)
            }
        }
        if let hint {
            Button {
                useHint(hint)
            } label: {
                Label(hint, hugeicon: "arrowRight")
                    .font(.subheadline)
                    .lineLimit(dynamicTypeSize.isAccessibilitySize ? nil : 1)
                    .frame(maxWidth: dynamicTypeSize.isAccessibilitySize ? nil : 260, alignment: .leading)
            }
            .buttonStyle(ChipButtonStyle())
            .accessibilityLabel("Suggested reply: \(hint)")
            .accessibilityHint("Puts it in the message field")
        }
    }
}

/// Before any row: loading, or why nothing can load.
private struct EmptyTranscript: View {
    let isLoaded: Bool
    @Environment(AppModel.self) private var model

    var body: some View {
        let status = model.linkStatus
        Group {
            if isLoaded {
                EmptyState("Nothing here yet", icon: "chat", description: "Send the first message.")
            } else if status.kind == .connecting || status.kind == .connected {
                VStack(spacing: 12) {
                    ProgressView()
                    Text(status.kind == .connected ? "Opening…" : status.words)
                        .font(.subheadline)
                        .foregroundStyle(Palette.ink2)
                }
                .frame(maxWidth: .infinity)
                .padding(.vertical, 40)
            } else {
                EmptyState(status.words, icon: status.symbol, description: "It shows here once your Mac is connected.")
            }
        }
    }
}

/// The transcript as it is drawn. Rows stand on their own, except the work: in a turn still going, a
/// run of tool calls and thinking is a run of quiet lines; in a finished one, everything said and done
/// on the way to the answer folds under one line, so a long session reads prompt, answer, prompt,
/// answer. What a person may need to act on or see — a request, an error, a plan, the files changed
/// or made — is never folded away. Each fold knows the changes its turn left, which an edit's line
/// opens onto.
enum TranscriptItem: Identifiable, Equatable {
    case row(TranscriptRow)
    case work([TranscriptRow], checkpointAfter: String?)
    case folded([TranscriptRow], checkpointAfter: String?)

    var id: String {
        switch self {
        case .row(let row): row.key
        case .work(let rows, _): "work/\(rows.first?.key ?? "")"
        case .folded(let rows, _): "fold/\(rows.first?.key ?? "")"
        }
    }

    /// Something the person said.
    var isSaid: Bool {
        if case .row(let row) = self, case .user = row.content { return true }
        return false
    }

    /// The key of the row it starts with, which says how long ago it arrived.
    var firstKey: String? {
        switch self {
        case .row(let row): row.key
        case .work(let rows, _), .folded(let rows, _): rows.first?.key
        }
    }
}

enum TranscriptLayout {
    /// `settled`: the session's last turn is over, so it folds like the ones before it.
    static func items(_ rows: [TranscriptRow], settled: Bool) -> [TranscriptItem] {
        let checkpoints = turnCheckpoints(rows)
        var items: [TranscriptItem] = []
        for turn in turns(rows) {
            let finished = turn.upperBound < rows.count || settled
            let final = finished ? turn.last(where: { if case .assistant = rows[$0].content { true } else { false } }) : nil
            var run: [Int] = []
            func close() {
                guard let first = run.first else { return }
                let runRows = run.map { rows[$0] }
                if finished, runRows.contains(where: \.isWork) {
                    items.append(.folded(runRows, checkpointAfter: checkpoints[first]))
                } else if finished {
                    items.append(contentsOf: runRows.map(TranscriptItem.row))
                } else {
                    // A turn still going: its work is quiet lines, its words are rows.
                    var work: [TranscriptRow] = []
                    for row in runRows {
                        if row.isWork {
                            work.append(row)
                        } else {
                            if !work.isEmpty { items.append(.work(work, checkpointAfter: checkpoints[first])) }
                            work = []
                            items.append(.row(row))
                        }
                    }
                    if !work.isEmpty { items.append(.work(work, checkpointAfter: checkpoints[first])) }
                }
                run = []
            }
            for index in turn {
                let row = rows[index]
                if index != final, row.folds(finished: finished) {
                    run.append(index)
                } else {
                    close()
                    items.append(.row(row))
                }
            }
            close()
        }
        return items
    }

    /// The whole reply of each finished turn, keyed by the answer the turn ends on (the one row of its
    /// words left out of the fold). An answer written in pieces between tool calls is one answer to the
    /// person who pastes it, so its Copy takes every piece; a turn still going has no Copy yet, because
    /// it would take half of what is coming. A turn the goal started itself arrives as a notice, not a
    /// sent message, and starts a reply of its own all the same. An answer a stop cut off is never sent
    /// final, so it still reads as streaming; once its turn has closed it is finished, and copies.
    static func replies(_ rows: [TranscriptRow], settled: Bool) -> [String: String] {
        var replies: [String: String] = [:]
        var said: [String] = []
        var final: String?
        func close() {
            if let final {
                replies[final] = said.count == 1 ? said[0] : said.map { $0.trimmingCharacters(in: .whitespacesAndNewlines) }.joined(separator: "\n\n")
            }
            said = []
            final = nil
        }
        for row in rows {
            if case .user = row.content { close(); continue }
            if row.goalTurn != nil { close(); continue }
            guard case .assistant(let text, _) = row.content, !text.isEmpty else { continue }
            said.append(text)
            final = row.key
        }
        if settled { close() }
        return replies
    }

    /// The item a row is drawn in: its own, or the run of work or the fold it is in.
    static func itemId(holding rowKey: String, in items: [TranscriptItem]) -> String? {
        items.first { item in
            switch item {
            case .row(let row): row.key == rowKey
            case .work(let rows, _), .folded(let rows, _): rows.contains { $0.key == rowKey }
            }
        }?.id
    }

    /// The items a reply opens with — the first after something the person said — which Manus heads
    /// with who is answering.
    static func replyStarts(_ items: [TranscriptItem]) -> Set<String> {
        var starts: Set<String> = []
        for (previous, item) in zip(items, items.dropFirst()) where previous.isSaid && !item.isSaid {
            starts.insert(item.id)
        }
        return starts
    }

    /// The transcript's turns: each runs from something the person said to the next.
    static func turns(_ rows: [TranscriptRow]) -> [Range<Int>] {
        var starts = rows.indices.filter { if case .user = rows[$0].content { true } else { false } }
        if starts.first != 0 { starts.insert(0, at: 0) }
        return zip(starts, starts.dropFirst() + [rows.count]).compactMap { $0 < $1 ? $0..<$1 : nil }
    }

    /// For each row, the changes its turn left: the first changes notice after it, before the next
    /// thing the person said.
    static func turnCheckpoints(_ rows: [TranscriptRow]) -> [String?] {
        var checkpoints = [String?](repeating: nil, count: rows.count)
        var checkpoint: String?
        for index in rows.indices.reversed() {
            if case .user = rows[index].content { checkpoint = nil }
            if let id = rows[index].checkpointId { checkpoint = id }
            checkpoints[index] = checkpoint
        }
        return checkpoints
    }

    /// The changes of the newest turn, when nothing has been said since it settled: what Review
    /// changes opens.
    static func reviewable(_ rows: [TranscriptRow]) -> String? {
        for row in rows.reversed() {
            if case .user = row.content { return nil }
            if let id = row.checkpointId, !row.changedNothing { return id }
        }
        return nil
    }
}

extension TranscriptRow {
    /// Whether this is the request with this id.
    func isRequest(_ requestId: String?) -> Bool {
        guard let requestId, case .request(let request) = content else { return false }
        return request.requestId == requestId
    }

    /// A turn's changes that came to no file at all, as the Mac words them: it records every turn it
    /// measured, but there is nothing here to review.
    var changedNothing: Bool {
        guard checkpointId != nil, case .notice(let text) = content else { return false }
        return text.hasPrefix("Changed 0 ")
    }
}

private extension TranscriptRow {
    /// A tool call or thinking: the work, as against what was said. A message to a teammate is not:
    /// it stands on its own, as the teammate it went to.
    var isWork: Bool {
        switch content {
        case .tool: teammateCall == nil
        case .thinking: true
        default: false
        }
    }

    /// Whether the row goes under a turn's fold. In a finished turn that is the work, the words on the
    /// way to the answer and the quiet notices; in a turn still going, only the work gathers.
    func folds(finished: Bool) -> Bool {
        switch content {
        case .tool: teammateCall == nil
        case .thinking: true
        case .assistant: finished
        // A move is where the session went, which a reader of the turn above it needs to see.
        case .notice: finished && checkpointId == nil && (madeFiles ?? []).isEmpty && move == nil
        case .user, .request, .plan, .error, .unknown: false
        }
    }
}

struct TranscriptItemView: View {
    let item: TranscriptItem
    let sessionId: String
    var checkpointAfter: String?

    var body: some View {
        switch item {
        case .row(let row):
            TranscriptRowView(row: row, sessionId: sessionId, checkpointAfter: checkpointAfter)
        case .work(let rows, let checkpoint):
            WorkRun(rows: rows, sessionId: sessionId, checkpointAfter: checkpoint ?? checkpointAfter)
        case .folded(let rows, let checkpoint):
            FoldedWork(rows: rows, sessionId: sessionId, checkpointAfter: checkpoint ?? checkpointAfter)
        }
    }
}
