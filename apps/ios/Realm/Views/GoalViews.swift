import RealmKit
import SwiftUI

extension GoalStatus {
    /// Amber only while blocked, the one stop that needs the person; every other state stays quiet.
    var tone: Tone { self == .blocked ? .waiting : .quiet }

    var symbol: String {
        switch self {
        case .blocked: "exclamationmark.triangle.fill"
        case .paused, .budgetLimited: "pause.circle"
        case .complete: "checkmark.circle"
        default: "target"
        }
    }
}

/// The whole goal: its objective in the person's words, where it stands and why it stopped, when it
/// started and last changed, and the desktop strip's controls — mark done, pause or resume, drop — with
/// a new objective set as a new `/goal`.
struct GoalSheet: View {
    let sessionId: String
    @Environment(AppModel.self) private var model
    @Environment(\.dismiss) private var dismiss
    @State private var busy: GoalAction?

    var body: some View {
        NavigationStack {
            ScrollView {
                if let goal = model.store.transcript(sessionId).goal {
                    VStack(alignment: .leading, spacing: 16) {
                        VStack(alignment: .leading, spacing: Spacing.eight) {
                            Label(goal.status.label, systemImage: goal.status.symbol)
                                .font(.subheadline.weight(.semibold))
                                .foregroundStyle(goal.status.tone.agentColor)
                                .accessibilityIdentifier("goal-status")
                            Text(goal.objective)
                                .font(.body)
                                .foregroundStyle(Palette.ink)
                                .textSelection(.enabled)
                                .fixedSize(horizontal: false, vertical: true)
                            if let note = goal.note, goal.status != .active {
                                Text(note)
                                    .font(.subheadline)
                                    .foregroundStyle(Palette.ink2)
                                    .fixedSize(horizontal: false, vertical: true)
                            }
                        }
                        .padding(Spacing.sixteen)
                        .frame(maxWidth: .infinity, alignment: .leading)
                        .surface()
                        GoalHistory(goal: goal)
                        GoalControls(goal: goal, busy: busy, act: act, edit: {
                            model.editGoal(in: sessionId)
                            dismiss()
                        })
                    }
                    .padding(16)
                }
            }
            .background(Ground.grouped)
            .softEdges(ground: Ground.grouped)
            .navigationTitle("Goal")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .topBarTrailing) {
                    Button("Close", systemImage: "xmark") { dismiss() }
                }
                .sharedBackgroundVisibility(.hidden)
            }
        }
        .presentationDetents([.medium, .large])
        .presentationBackground(Ground.grouped)
        .onChange(of: model.store.transcript(sessionId).goal == nil) { _, gone in
            if gone { dismiss() }
        }
    }

    private func act(_ action: GoalAction) {
        busy = action
        Task {
            await model.controlGoal(action, in: sessionId)
            busy = nil
        }
    }
}

/// Where the goal has got to: when it started, its turns and tokens, and when it last changed.
private struct GoalHistory: View {
    let goal: Goal

    var body: some View {
        VStack(spacing: 0) {
            line("Started", Date(timeIntervalSince1970: goal.startedAt / 1000).formatted(date: .abbreviated, time: .shortened))
            Divider().overlay(Palette.divider)
            line("Turns", "\(goal.turns)")
            Divider().overlay(Palette.divider)
            line("Tokens", goal.tokenBudget.map { "\(goal.tokensUsed.formatted()) of \($0.formatted())" } ?? goal.tokensUsed.formatted())
            Divider().overlay(Palette.divider)
            line("Last changed", Ago.text(goal.updatedAt, now: Date()))
        }
        .padding(.horizontal, Spacing.sixteen)
        .surface()
    }

    private func line(_ name: String, _ value: String) -> some View {
        HStack {
            Text(name).foregroundStyle(Palette.ink2)
            Spacer()
            Text(value).foregroundStyle(Palette.ink).monospacedDigit()
        }
        .font(.subheadline)
        .padding(.vertical, Spacing.twelve)
        .accessibilityElement(children: .combine)
    }
}

/// The desktop strip's controls, as many as the goal's state allows: Mark done while unfinished, Pause
/// while it runs, Resume once stopped; Change goal and Drop always.
private struct GoalControls: View {
    let goal: Goal
    let busy: GoalAction?
    let act: (GoalAction) -> Void
    let edit: () -> Void

    var body: some View {
        VStack(spacing: Spacing.eight) {
            if goal.status == .active {
                control(.pause, "Pause", "pause.fill")
            }
            if goal.status.isResumable {
                control(.resume, "Resume", "play.fill")
            }
            if goal.status.isUnfinished {
                control(.done, "Mark done", "checkmark")
            }
            Button(action: edit) {
                Label("Change goal", systemImage: "pencil").frame(maxWidth: .infinity)
            }
            .buttonStyle(GreyButtonStyle())
            .accessibilityIdentifier("goal-edit")
            // Drops the objective, never the work: what the agent did stays in the transcript.
            Button(role: .destructive) { act(.drop) } label: {
                Label("Drop goal", systemImage: "xmark").frame(maxWidth: .infinity)
            }
            .buttonStyle(GreyButtonStyle())
            .disabled(busy != nil)
            .accessibilityIdentifier("goal-drop")
        }
    }

    private func control(_ action: GoalAction, _ title: String, _ symbol: String) -> some View {
        Button { act(action) } label: {
            HStack(spacing: 6) {
                if busy == action { ProgressView().controlSize(.small) } else { Image(systemName: symbol) }
                Text(title)
            }
            .frame(maxWidth: .infinity)
        }
        .buttonStyle(GreyButtonStyle())
        .disabled(busy != nil)
        .accessibilityIdentifier("goal-\(action.rawValue)")
    }
}

/// Done over total, as a hairline that fills: readable without reading, folded or open.
struct ProgressTrack: View {
    let done: Int
    let total: Int

    var body: some View {
        GeometryReader { proxy in
            Capsule().fill(Palette.line)
                .overlay(alignment: .leading) {
                    Capsule().fill(Palette.ink3)
                        .frame(width: total > 0 ? proxy.size.width * CGFloat(done) / CGFloat(total) : 0)
                }
        }
        .frame(height: 3)
        .accessibilityHidden(true)
    }
}

/// One item of the plan: a spinner on the one under way, a check on a finished one (its words dimmed),
/// an empty ring on one to come.
struct TodoLine: View {
    let item: TodoItem

    var body: some View {
        // A spinner has no baseline of its own, and would sit below the words on theirs.
        HStack(alignment: .center, spacing: Spacing.eight) {
            Group {
                switch item.status {
                case .inProgress: ProgressView().controlSize(.mini)
                case .completed: Image(systemName: "checkmark.circle.fill").foregroundStyle(Palette.ink3)
                case .pending: Image(systemName: "circle").foregroundStyle(Palette.ink3)
                }
            }
            .frame(width: 16)
            Text(item.content)
                .foregroundStyle(item.status == .completed ? Palette.ink3 : item.status == .inProgress ? Palette.ink : Palette.ink2)
                .strikethrough(item.status == .completed, color: Palette.ink3)
                .fixedSize(horizontal: false, vertical: true)
                .frame(maxWidth: .infinity, alignment: .leading)
        }
        .font(.footnote)
        .padding(.vertical, Spacing.four)
        .accessibilityElement(children: .combine)
        .accessibilityLabel("\(item.content), \(Self.spokenState(item.status))")
    }

    static func spokenState(_ state: TodoItem.State) -> String {
        switch state {
        case .pending: "to do"
        case .inProgress: "in progress"
        case .completed: "done"
        }
    }
}

/// A turn the goal sent itself, in the transcript as the desktop draws it: one quiet line that says
/// Realm wrote it, never a bubble the person would believe they typed. A tap shows the prompt.
struct GoalTurnLine: View {
    let text: String
    let prompt: String?
    @State private var showsPrompt = false

    var body: some View {
        VStack(spacing: 8) {
            HStack(spacing: Spacing.four) {
                Image(systemName: "target")
                Text(text)
                if prompt != nil {
                    Image(systemName: "chevron.right")
                        .font(.caption.weight(.semibold))
                        .rotationEffect(.degrees(showsPrompt ? 90 : 0))
                }
            }
            .font(.footnote)
            .foregroundStyle(Palette.ink2)
            .frame(maxWidth: .infinity)
            if showsPrompt, let prompt {
                Text(prompt)
                    .font(.footnote)
                    .foregroundStyle(Palette.ink2)
                    .textSelection(.enabled)
                    .fixedSize(horizontal: false, vertical: true)
                    .padding(12)
                    .frame(maxWidth: .infinity, alignment: .leading)
                    .background(Fill.bubble, in: RoundedRectangle(cornerRadius: Radius.thumbnail, style: .continuous))
            }
        }
        .contentShape(Rectangle())
        .onTapGesture {
            if prompt != nil { withAnimation(.easeOut(duration: 0.2)) { showsPrompt.toggle() } }
        }
        .accessibilityElement(children: .combine)
        .accessibilityAddTraits(prompt != nil ? .isButton : [])
        .accessibilityHint(prompt != nil ? (showsPrompt ? "Hides what Realm sent" : "Shows what Realm sent") : "")
        .accessibilityIdentifier("goal-turn")
    }
}

/// A listed session's goal, after what its row says of the session: the target and the goal's word,
/// amber only while blocked. Only an unfinished goal is named; a finished one is history.
struct RowGoal: View {
    let goal: GoalMark
    /// After the line's other words; on a line of its own at the accessibility sizes.
    let dotted: Bool

    var body: some View {
        HStack(spacing: 6) {
            if dotted { Text("·").foregroundStyle(Palette.ink2) }
            HStack(spacing: Spacing.four) {
                Image(systemName: goal.status == .blocked ? GoalStatus.blocked.symbol : "target")
                    .font(.caption)
                Text(goal.status.label)
            }
            .foregroundStyle(goal.status.tone.agentColor)
        }
        .font(.footnote)
        .fixedSize()
        .layoutPriority(3)
        .accessibilityHidden(true)
    }
}
