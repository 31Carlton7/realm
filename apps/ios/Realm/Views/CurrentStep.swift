import RealmKit
import SwiftUI

/// What the session is doing now, as the screens sheet and the Live Activity say it.
struct CurrentStep: Equatable {
    let words: String

    /// A turn under way that has not yet named a step.
    static let working = CurrentStep(words: "Working")
    static let thinking = CurrentStep(words: "Thinking")

    /// From the transcript, while a turn runs: its newest step, as Manus's card names the step under
    /// way — the tool running, in the present tense; thinking; else the turn's last tool, done. The
    /// words being written are the transcript's to say, so the card never repeats them. Nil once the
    /// turn is over.
    static func of(_ transcript: Transcript) -> CurrentStep? {
        guard transcript.isLive, (transcript.status ?? transcript.session?.status) == .running else { return nil }
        if case .thinking = transcript.rows.last?.content { return .thinking }
        let turn = transcript.rows.reversed().prefix { if case .user = $0.content { false } else { true } }
        guard let step = turn.first(where: { if case .tool = $0.content { true } else { false } }),
              case .tool(let name, let summary, let state, _) = step.content else {
            return .working
        }
        let line = ToolWords.line(tool: name, summary: summary, running: state == .running)
        let object = line.object.map { ToolWords.shown($0, kind: ToolWords.kind(name)) }
        return CurrentStep(words: [line.verb, object].compactMap { $0 }.joined(separator: " "))
    }

    /// How long the turn has run, as Manus's card counts it: "00:16", "12:03", "1:02:03".
    static func clock(_ interval: TimeInterval) -> String { TurnClock.words(interval) }
}

/// The dock over the composer, as Manus keeps one card there: the plan's item under way, and under it,
/// quieter, the goal the session works toward and how far the plan has got. Each part opens its own
/// thing — the goal its sheet, the plan its items, in place. With neither it is not there. The tool a
/// turn is calling is the transcript's to say, and what runs beside it the running card's, under this.
struct WorkDock: View {
    let sessionId: String
    @Environment(AppModel.self) private var model
    @Environment(\.accessibilityReduceMotion) private var reduceMotion
    @State private var goalShown = false
    @State private var planOpen: Bool

    init(sessionId: String, planOpen: Bool = false) {
        self.sessionId = sessionId
        _planOpen = State(initialValue: planOpen)
    }

    var body: some View {
        let transcript = model.store.transcript(sessionId)
        let plan = transcript.todos.isEmpty ? nil : TodoProgress(transcript.todos)
        let goal = transcript.goal
        if goal != nil || plan != nil {
            VStack(alignment: .leading, spacing: 0) {
                VStack(alignment: .leading, spacing: Spacing.four) {
                    if let words = plan?.activeWords { headline(words) }
                    context(goal: goal, plan: plan, alone: plan?.activeWords == nil)
                }
                .padding(.horizontal, 12)
                .padding(.vertical, Spacing.eight)
                if planOpen, let plan {
                    ScrollView {
                        VStack(alignment: .leading, spacing: 0) {
                            ForEach(Array(plan.items.enumerated()), id: \.offset) { _, item in
                                TodoLine(item: item)
                            }
                        }
                        .padding(.horizontal, Spacing.sixteen)
                        .padding(.bottom, 8)
                    }
                    .scrollBounceBehavior(.basedOnSize)
                    .frame(maxHeight: 240)
                    .fixedSize(horizontal: false, vertical: true)
                    .transition(.opacity)
                }
            }
            .background(Fill.floating, in: RoundedRectangle(cornerRadius: Radius.card - Spacing.four, style: .continuous))
            .floatingLift()
            .animation(Motion.animation(reduceMotion), value: planOpen)
            .transition(.opacity)
        }
    }

    /// The plan's item under way, which opens the plan.
    private func headline(_ words: String) -> some View {
        Button { planOpen.toggle() } label: {
            Text(words)
                .font(.subheadline.weight(.medium))
                .foregroundStyle(Theme.label)
                .lineLimit(1)
                .frame(maxWidth: .infinity, alignment: .leading)
                .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .accessibilityIdentifier("plan-step")
    }

    /// The line under it, in the quieter words: the goal, then the plan's count over its hairline. Alone,
    /// with no item under way, it is the dock's only line, and takes the first line's size.
    private func context(goal: Goal?, plan: TodoProgress?, alone: Bool) -> some View {
        HStack(spacing: 8) {
            if let goal {
                Button { goalShown = true } label: {
                    HStack(alignment: .firstTextBaseline, spacing: Spacing.four) {
                        Hugeicon(goal.status.symbol)
                            .foregroundStyle(goal.status.tone.agentColor)
                        // Pursuing goes without saying over the item under way.
                        if goal.status != .active || alone {
                            Text(goal.status.label)
                                .fontWeight(.semibold)
                                .foregroundStyle(goal.status.tone.agentColor)
                                .fixedSize()
                        }
                        Text(goal.objective)
                            .foregroundStyle(alone ? Theme.label : Theme.secondary)
                            .lineLimit(1)
                            .frame(maxWidth: .infinity, alignment: .leading)
                        if plan == nil, let facts = goal.facts {
                            Text(facts)
                                .monospacedDigit()
                                .foregroundStyle(Theme.tertiary)
                                .lineLimit(1)
                                .fixedSize()
                        }
                    }
                    .contentShape(Rectangle())
                }
                .buttonStyle(.plain)
                .accessibilityLabel("Goal, \(goal.status.label): \(goal.objective)\(goal.facts.map { ", \($0)" } ?? "")")
                .accessibilityHint("Shows the goal and its controls")
                .accessibilityIdentifier("goal-pill")
                .sheet(isPresented: $goalShown) {
                    GoalSheet(sessionId: sessionId)
                }
            }
            if let plan {
                Button { planOpen.toggle() } label: {
                    HStack(spacing: 6) {
                        if goal == nil {
                            Hugeicon(plan.allDone ? "checkCircle" : "plan")
                        }
                        Text(plan.count)
                            .monospacedDigit()
                        ProgressTrack(done: plan.done, total: plan.total)
                            .frame(width: 36)
                        Hugeicon("chevronDown", .caption)
                            .foregroundStyle(Theme.tertiary)
                            .rotationEffect(.degrees(planOpen ? 180 : 0))
                    }
                    .foregroundStyle(Theme.secondary)
                    .fixedSize()
                    .frame(maxWidth: goal == nil ? .infinity : nil, alignment: .leading)
                    .contentShape(Rectangle())
                }
                .buttonStyle(.plain)
                .accessibilityLabel("Plan, \(plan.done) of \(plan.total) done\(plan.activeWords.map { ", \($0)" } ?? "")")
                .accessibilityValue(planOpen ? "Open" : "Closed")
                .accessibilityIdentifier("todo-strip")
            }
        }
        .font(alone ? .subheadline : .footnote)
    }
}
