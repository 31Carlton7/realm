import RealmKit
import SwiftUI

/// Home in the 4.0 look, in plain words: the ask field first, then what needs the person's OK, what is
/// being worked on, and what is ready for them. A permission or a plan is answered from its row; a
/// question opens its chat. The Home before it is Settings ▸ Classic Home.
struct TodayView: View {
    @Environment(AppModel.self) private var model
    /// Requests put off from here for now: their rows stay, without the buttons.
    @State private var putOff: Set<String> = []

    var body: some View {
        let home = model.store.home.map { model.rowEdits.applied(to: $0) }
        let sections = home.map { TodaySections(home: $0, choice: model.profileChoice) } ?? TodaySections()
        // The one filled button on the screen is the first answerable row's.
        let firstAnswerable = sections.needsYou.first { answerable($0) != nil }?.id

        List {
            Section {
                AskField { model.newChatShown = true }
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
        .softEdges(ground: Ground.transcript)
        .task(id: sections.needsYou.map(\.id)) {
            await model.peekRequests(sections.needsYou.map(\.id))
        }
        .refreshable { await model.refresh() }
        .sheet(isPresented: Bindable(model).settingsShown) {
            SettingsSheet()
        }
    }

    private func needsRow(_ row: SessionRow, home: Home, firstAnswerable: String?) -> some View {
        let request = answerable(row)
        return TodayRow(row: row, space: home.space(of: row), detail: waitingWords(row), trailing: request == nil ? .chevron : .none) {
            if let request {
                TodayAnswers(request: request, filled: row.id == firstAnswerable,
                             go: { go(request, in: row) },
                             later: { putOff.insert(request.requestId) })
            }
        }
    }

    private func workingRow(_ row: SessionRow, home: Home) -> some View {
        TodayRow(row: row, space: home.space(of: row), detail: row.spaceName, trailing: .working) { EmptyView() }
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

    /// The permission or plan a row waits on, while it can be answered from here.
    private func answerable(_ row: SessionRow) -> TranscriptRow.Request? {
        guard let request = model.waitingRequests[row.id], !putOff.contains(request.requestId),
              model.store.outbox.answer(for: request.requestId) == nil else { return nil }
        switch request.kind {
        case .permission, .plan: return request
        case .questions: return nil
        }
    }

    /// A permission is allowed from its row; a plan is looked over in its chat.
    private func go(_ request: TranscriptRow.Request, in row: SessionRow) {
        if request.kind == .plan {
            model.path.append(.session(row.id))
        } else {
            model.answer(.allow, to: request, in: row.id)
        }
    }

    private func waitingWords(_ row: SessionRow) -> String {
        guard let request = model.waitingRequests[row.id] else { return row.spaceName }
        switch request.kind {
        case .permission: return [row.spaceName, request.summary].filter { !$0.isEmpty }.joined(separator: " · ")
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

/// The ask field: what starts a chat, first on Today.
private struct AskField: View {
    let action: () -> Void

    var body: some View {
        Button(action: action) {
            HStack(spacing: Spacing.twelve) {
                Text("What can I help with?")
                    .typeScale(.body)
                    .foregroundStyle(Theme.tertiary)
                Spacer(minLength: 0)
                Hugeicon("sparkles", .body).foregroundStyle(Theme.secondary)
            }
            .padding(.horizontal, Spacing.sixteen)
            .frame(minHeight: 48)
            .background(Theme.raised, in: Capsule())
            .overlay(Capsule().strokeBorder(Theme.separatorStrong, lineWidth: 0.5))
            .contentShape(Capsule())
        }
        .buttonStyle(.plain)
        .accessibilityLabel("Ask")
        .accessibilityHint("Starts a new chat")
        .accessibilityIdentifier("ask")
    }
}

enum TodayTrailing {
    case none, chevron, working
    case time(Date)
}

/// One of Today's rows: the agent's mark, the title, a second line, and what sits at its end; anything
/// the row can be answered with goes under its words.
private struct TodayRow<Answers: View>: View {
    let row: SessionRow
    let space: Space?
    let detail: String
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
                Text(date, format: .dateTime.hour().minute())
                    .typeScale(.subheadline)
                    .foregroundStyle(Theme.secondary)
                Hugeicon("chevronRight", .footnote).foregroundStyle(Theme.tertiary)
            }
        }
    }
}

/// Go and Later under a permission or a plan: Go filled when it is the screen's one filled button, else
/// tinted; Later always tinted.
private struct TodayAnswers: View {
    let request: TranscriptRow.Request
    let filled: Bool
    let go: () -> Void
    let later: () -> Void

    var body: some View {
        HStack(spacing: Spacing.eight) {
            Button(request.kind == .plan ? "Look over plan" : "Go ahead", action: go)
                .buttonStyle(TodayButtonStyle(filled: filled))
                .accessibilityIdentifier("today-go")
            Button("Later", action: later)
                .buttonStyle(TodayButtonStyle(filled: false))
                .accessibilityIdentifier("today-later")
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
