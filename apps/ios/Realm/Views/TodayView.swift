import RealmKit
import SwiftUI

/// Home in the 4.0 look, in plain words: the ask field first, then what needs the person's OK, what is
/// being worked on, and what is ready for them. A permission that names its command or file, or a plan,
/// is answered from its row; any other permission and a question open their chat. The Home before it is
/// Settings ▸ Classic Home.
struct TodayView: View {
    @Environment(AppModel.self) private var model
    /// Requests put off from here for now: their rows stay, without the buttons.
    @State private var putOff: Set<String> = []

    var body: some View {
        let home = model.store.home.map { model.rowEdits.applied(to: $0) }
        let sections = home.map { TodaySections(home: $0, choice: model.profileChoice) } ?? TodaySections()
        // The one filled button on the screen is the first answerable row's.
        let firstAnswerable = sections.needsYou.first { waiting($0) != nil }?.id

        List {
            Section {
                AskField(type: { model.newChatShown = true }, talk: { model.voiceAsk = .newChat })
                    .listRowInsets(EdgeInsets(top: 0, leading: Spacing.sixteen, bottom: 0, trailing: Spacing.sixteen))
                    .listRowBackground(Color.clear)
            }
            if let home {
                group("Needs your OK", sections.needsYou) { needsRow($0, home: home, firstAnswerable: firstAnswerable) }
                group("Working on it", sections.working) { workingRow($0, home: home) }
                group("Ready for you", sections.ready) { readyRow($0, home: home) }
                if sections.isEmpty {
                    EmptyState("Nothing waiting", icon: "chat", description: "Ask for something and it shows here.")
                        .listRowBackground(Color.clear)
                }
            } else if model.shownLinkStatus.kind == .connecting || model.isConnected {
                ProgressView().frame(maxWidth: .infinity).listRowBackground(Color.clear)
            }
        }
        .listStyle(.insetGrouped)
        .listSectionSpacing(Spacing.twentyFour)
        .scrollContentBackground(.hidden)
        .background(Ground.transcript)
        // The foot only: a fade at the top lay over the large title the bar draws above the list. It
        // rises over new chat too, so the row passing under the button fades, as v4 draws it.
        .softEdges(.bottom, ground: Ground.transcript, floating: MainTabs.bottomInset)
        .task(id: sections.needsYou.map(\.id)) {
            await model.peekRequests(sections.needsYou.map(\.id))
        }
        .refreshable { await model.refresh() }
        .sheet(isPresented: Bindable(model).settingsShown) {
            SettingsSheet()
        }
    }

    private func needsRow(_ row: SessionRow, home: Home, firstAnswerable: String?) -> some View {
        let pending = waiting(row)
        return TodayRow(row: row, space: home.space(of: row), detail: waitingWords(row), trailing: pending == nil ? .chevron : .none) {
            if let pending {
                TodayAnswers(answer: pending.answer, filled: row.id == firstAnswerable,
                             go: { go(pending.answer, pending.request, in: row) },
                             later: { putOff.insert(pending.request.requestId) })
            }
        }
    }

    private func workingRow(_ row: SessionRow, home: Home) -> some View {
        let progress = TodaySections.progress(row, todos: model.store.transcript(row.id).todos)
        return TodayRow(row: row, space: home.space(of: row), detail: [row.spaceName, progress].compactMap { $0 }.joined(separator: " · "),
                        doing: row.doing, trailing: .working) { EmptyView() }
    }

    private func readyRow(_ row: SessionRow, home: Home) -> some View {
        let at = Date(timeIntervalSince1970: (row.activityAt ?? row.updatedAt) / 1000)
        return TodayRow(row: row, space: home.space(of: row), detail: row.spaceName, trailing: .time(at)) { EmptyView() }
    }

    /// A section of rows on one well, headed by its name and count; nothing when it has no rows.
    @ViewBuilder
    private func group<Row: View>(_ title: String, _ rows: [SessionRow],
                                  @ViewBuilder row: @escaping (SessionRow) -> Row) -> some View {
        if !rows.isEmpty {
            Section {
                ForEach(rows) { session in
                    Button {
                        model.path.append(contentsOf: (RowSubagents(session)?.opens ?? [session.id]).map(Route.session))
                    } label: {
                        row(session).contentShape(Rectangle())
                    }
                    .buttonStyle(.plain)
                    .listRowBackground(Theme.surface)
                    .listRowSeparatorTint(Theme.separator)
                    .sessionRowActions(session)
                    .accessibilityIdentifier("session-\(session.id)")
                }
            } header: {
                TodayHead(title: title, count: rows.count)
            }
        }
    }

    /// The permission or plan a row waits on, and what its row offers, while it is unanswered here.
    private func waiting(_ row: SessionRow) -> (request: TranscriptRow.Request, answer: TodayAnswer)? {
        guard let request = model.waitingRequests[row.id], !putOff.contains(request.requestId),
              model.store.outbox.answer(for: request.requestId) == nil,
              let answer = TodayAnswer(request) else { return nil }
        return (request: request, answer: answer)
    }

    /// A permission is allowed from its row; a plan is looked over in its chat, and Open opens it.
    private func go(_ answer: TodayAnswer, _ request: TranscriptRow.Request, in row: SessionRow) {
        switch answer {
        case .allow: model.answer(.allow, to: request, in: row.id)
        case .lookOverPlan, .open: model.path.append(.session(row.id))
        }
    }

    private func waitingWords(_ row: SessionRow) -> String {
        guard let request = model.waitingRequests[row.id] else { return row.spaceName }
        switch request.kind {
        case .permission: return row.spaceName
        case .plan: return "\(row.spaceName) · a plan to look over"
        case .questions(let questions):
            let choices = questions.first?.options.count ?? 0
            return choices > 1 ? "\(row.spaceName) · \(choices) choices" : "\(row.spaceName) · a question"
        }
    }
}

/// Home's rows sorted the way Today reads them.
struct TodaySections {
    var needsYou: [SessionRow] = []
    var working: [SessionRow] = []
    var ready: [SessionRow] = []

    var isEmpty: Bool { needsYou.isEmpty && working.isEmpty && ready.isEmpty }

    init() {}

    init(home: Home, choice: ProfileChoice) {
        for row in home.workRows(choice: choice) {
            switch WorkSection(row: row) {
            case .needsYou: needsYou.append(row)
            case .working: working.append(row)
            case .newResults: ready.append(row)
            case .recent: break
            }
        }
    }

    /// How far a working row has got, from what the Mac has sent: the to-do list this phone holds ("31 of
    /// 48 done"), else the count the row came with while it is under way, else the branch it works on
    /// ("on lisbon-trip"), else the computer it runs on where that is not the Mac. Nil when it has sent
    /// none of them. The Mac sends no time left, so none is ever said.
    static func progress(_ row: SessionRow, todos: [TodoItem]) -> String? {
        if !todos.isEmpty {
            return "\(todos.filter { $0.status == .completed }.count) of \(todos.count) done"
        }
        // A finished count may be an earlier ask's, as the desktop's row reads it.
        if let progress = row.progress, progress.total > 0, progress.done < progress.total {
            return "\(progress.done) of \(progress.total) done"
        }
        if let branch = row.branch { return "on \(branch)" }
        return row.elsewhere.map { "on \($0.name)" }
    }
}

/// "Needs your OK 2": the name in semibold, its count beside it in the secondary ink.
private struct TodayHead: View {
    let title: String
    let count: Int

    var body: some View {
        HStack(spacing: Spacing.eight) {
            Text(title).typeScale(.title, semibold: true).foregroundStyle(Theme.label)
            Text("\(count)").typeScale(.title).foregroundStyle(Theme.secondary).monospacedDigit()
        }
        .textCase(nil)
        .accessibilityElement(children: .combine)
        .accessibilityAddTraits(.isHeader)
    }
}

/// The ask field: what starts a chat, first on Today. Its words open typed chat; its mic starts the
/// chat by voice.
private struct AskField: View {
    let type: () -> Void
    let talk: () -> Void

    var body: some View {
        HStack(spacing: Spacing.eight) {
            Button(action: type) {
                Text("What can I help with?")
                    .typeScale(.body)
                    .foregroundStyle(Theme.tertiary)
                    .frame(maxWidth: .infinity, minHeight: 48, alignment: .leading)
                    .padding(.leading, Spacing.sixteen)
                    .contentShape(Rectangle())
            }
            .buttonStyle(.plain)
            .accessibilityLabel("Ask")
            .accessibilityHint("Starts a new chat")
            .accessibilityIdentifier("ask")
            Button(action: talk) {
                Hugeicon("mic", size: 24)
                    .foregroundStyle(Theme.secondary)
                    .frame(width: 44, height: 48)
                    .contentShape(Rectangle())
            }
            .buttonStyle(.plain)
            .padding(.trailing, Spacing.four)
            .accessibilityLabel("Talk")
            .accessibilityHint("Starts a new chat by voice")
            .accessibilityIdentifier("ask-mic")
        }
        .background(Theme.raised, in: Capsule())
        .overlay(Capsule().strokeBorder(Theme.separatorStrong, lineWidth: 0.5))
    }
}

/// What a waiting row offers on Today. A permission is allowed from its row only under the whole command
/// or file the Mac sent with it, which the row shows in full, so the person sees all they say yes to;
/// otherwise the row only opens the chat. The summary is never that, since it keeps only a first line,
/// and nor is a card's title, which on Codex is the agent's own reason.
enum TodayAnswer: Equatable {
    case allow(command: String)
    case lookOverPlan
    case open

    /// Nil for questions, which are answered in their chat.
    init?(_ request: TranscriptRow.Request) {
        switch request.kind {
        case .questions: return nil
        case .plan: self = .lookOverPlan
        case .permission:
            // A Mac sends no command when allowing runs more than one short line, and an older Mac never does.
            if let command = request.command, !command.isEmpty { self = .allow(command: command) } else { self = .open }
        }
    }
}

enum TodayTrailing {
    case none, chevron, working
    case time(Date)
}

/// One of Today's rows: the agent's mark, the title, what a working agent is doing now where the Mac said,
/// the space and how far it has got, and what sits at its end; anything the row can be answered with goes under its words.
private struct TodayRow<Answers: View>: View {
    let row: SessionRow
    let space: Space?
    let detail: String
    var doing: String?
    let trailing: TodayTrailing
    @ViewBuilder let answers: Answers
    @Environment(AppModel.self) private var model

    var body: some View {
        let teammate = row.teammateId.flatMap { model.work.teammate($0) } ?? model.work.teammate(chat: row.id)
        HStack(alignment: .top, spacing: Spacing.sixteen) {
            WorkTile(row: row, teammate: teammate, space: space)
            VStack(alignment: .leading, spacing: Spacing.twelve) {
                HStack(spacing: Spacing.eight) {
                    VStack(alignment: .leading, spacing: Spacing.two) {
                        Text(row.displayTitle)
                            .typeScale(.body, semibold: WorkSection(row: row) == .needsYou)
                            .foregroundStyle(Theme.label)
                            .lineLimit(2)
                        if let doing {
                            Text(doing)
                                .typeScale(.subheadline)
                                .foregroundStyle(Theme.secondary)
                                .lineLimit(1)
                                .accessibilityIdentifier("today-doing")
                        }
                        Text(detail)
                            .typeScale(.subheadline)
                            .foregroundStyle(Theme.secondary)
                            .lineLimit(1)
                    }
                    .frame(maxWidth: .infinity, alignment: .leading)
                    end
                }
                answers
            }
        }
        .padding(.vertical, Spacing.four)
    }

    @ViewBuilder
    private var end: some View {
        switch trailing {
        case .none:
            EmptyView()
        case .chevron:
            Hugeicon("chevronRight", .footnote).foregroundStyle(Theme.tertiary)
        case .working:
            Hugeicon("progress.indicator", .body)
                .foregroundStyle(Theme.secondary)
                .symbolEffect(.variableColor.iterative, options: .repeating)
                .accessibilityLabel("Working")
        case .time(let date):
            HStack(spacing: Spacing.eight) {
                Text(TodayTrailing.when(date, now: .now, calendar: .current))
                    .typeScale(.subheadline)
                    .monospacedDigit()
                    .foregroundStyle(Theme.secondary)
                Hugeicon("chevronRight", .footnote).foregroundStyle(Theme.tertiary)
            }
        }
    }
}

extension TodayTrailing {
    /// When a ready row finished: the time today, "Yesterday", then the date.
    static func when(_ date: Date, now: Date, calendar: Calendar) -> String {
        if calendar.isDate(date, inSameDayAs: now) { return date.formatted(.dateTime.hour().minute()) }
        if let yesterday = calendar.date(byAdding: .day, value: -1, to: now), calendar.isDate(date, inSameDayAs: yesterday) {
            return "Yesterday"
        }
        return date.formatted(.dateTime.month(.abbreviated).day())
    }
}

/// What a waiting row is answered with: the command over Go ahead and Later, Look over plan and Later, or
/// only Open. The first button is filled when it is the screen's one filled button, else tinted.
private struct TodayAnswers: View {
    let answer: TodayAnswer
    let filled: Bool
    let go: () -> Void
    let later: () -> Void

    var body: some View {
        VStack(alignment: .leading, spacing: Spacing.eight) {
            if case .allow(let command) = answer {
                // Never clipped: it is at most 300 characters, and every one of them is allowed.
                Text(command)
                    .mono(.footnote)
                    .foregroundStyle(Theme.label)
                    .fixedSize(horizontal: false, vertical: true)
                    .accessibilityIdentifier("today-command")
            }
            HStack(spacing: Spacing.eight) {
                Button(title, action: go)
                    .buttonStyle(TodayButtonStyle(filled: filled))
                    .accessibilityIdentifier("today-go")
                if answer != .open {
                    Button("Later", action: later)
                        .buttonStyle(TodayButtonStyle(filled: false))
                        .accessibilityIdentifier("today-later")
                }
            }
        }
    }

    private var title: String {
        switch answer {
        case .allow: "Go ahead"
        case .lookOverPlan: "Look over plan"
        case .open: "Open"
        }
    }
}

private struct TodayButtonStyle: ButtonStyle {
    let filled: Bool

    func makeBody(configuration: Configuration) -> some View {
        configuration.label
            .typeScale(.body, semibold: true)
            .foregroundStyle(filled ? Theme.onAccentFill : Theme.accentText)
            .padding(.horizontal, Spacing.sixteen)
            .frame(minHeight: 32)
            .background(filled ? Theme.accentFill : Theme.accentTint, in: Capsule())
            .opacity(configuration.isPressed ? 0.8 : 1)
            .contentShape(Capsule())
    }
}
