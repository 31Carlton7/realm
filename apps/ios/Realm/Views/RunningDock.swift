import RealmKit
import SwiftUI

/// What is running for a session right now, as the card over its composer counts it: the simulators and
/// machines with a picture, the terminals still running and the browsers open in one of the Mac's
/// windows, and the sub-agents still going or waiting on the person.
struct RunningWork: Equatable {
    let panes: [PaneOpening]
    let agents: [Subagent]

    init(screens: [SessionScreen], panes: SessionPanes?, subagents: [Subagent]) {
        self.panes = screens.filter(\.live).map(PaneOpening.screen)
            + (panes?.terminals ?? []).filter(\.running).map(PaneOpening.terminal)
            + (panes?.browsers ?? []).filter(\.live).map(PaneOpening.browser)
        agents = SubagentGroup.ordered(subagents.filter { SubagentState($0).isLive })
    }

    var isEmpty: Bool { panes.isEmpty && agents.isEmpty }

    /// How many sub-agents wait on the person.
    var waiting: Int { agents.count { SubagentState($0) == .waiting } }

    /// The card's first words: the first thing running, and how many more. "iPhone 17 Pro", "iPhone 17 Pro +2".
    var paneWords: String? {
        guard let first = panes.first else { return nil }
        return panes.count == 1 ? RunningWords.name(first) : "\(RunningWords.name(first)) +\(panes.count - 1)"
    }

    /// "1 agent", "3 agents"
    var agentWords: String? {
        agents.isEmpty ? nil : agents.count == 1 ? "1 agent" : "\(agents.count) agents"
    }
}

enum RunningWords {
    static func name(_ pane: PaneOpening) -> String {
        switch pane {
        case .screen(let screen): screen.name
        case .browser(let browser): browser.name
        case .terminal(let terminal): terminal.name
        }
    }

    static func glyph(_ pane: PaneOpening) -> String {
        switch pane {
        case .screen(let screen): ScreenWords.glyph(screen.kind)
        case .browser: PaneWords.browserGlyph
        case .terminal: PaneWords.terminalGlyph
        }
    }
}

/// The popup's two lists.
enum RunningTab: String, CaseIterable, Identifiable {
    case agents = "Agents"
    case running = "Running"

    var id: String { rawValue }
}

/// One small glass card just over the composer, there only while something runs: what runs in the
/// session's space, a slash, and how many sub-agents are working. Each half opens the popup on its own
/// tab.
struct RunningDock: View {
    let sessionId: String
    @Environment(AppModel.self) private var model
    @State private var opened: RunningTab?

    var body: some View {
        let work = RunningWork(screens: model.sessionScreens[sessionId] ?? [], panes: model.sessionPanes[sessionId],
                               subagents: model.work.subagents[sessionId] ?? [])
        if !work.isEmpty {
            HStack(spacing: 0) {
                if let words = work.paneWords, let first = work.panes.first {
                    half(words, glyph: RunningWords.glyph(first), tone: nil, tab: .running)
                        .accessibilityLabel("Running: \(work.panes.map(RunningWords.name).joined(separator: ", "))")
                        .accessibilityIdentifier("running-panes")
                }
                if work.paneWords != nil, work.agentWords != nil {
                    Text("/")
                        .foregroundStyle(Theme.tertiary)
                        .accessibilityHidden(true)
                }
                if let words = work.agentWords {
                    half(words, glyph: work.waiting > 0 ? "alertCircle" : "team", tone: work.waiting > 0 ? .waiting : nil, tab: .agents)
                        .accessibilityLabel(work.waiting > 0 ? "\(words), \(work.waiting) waiting on you" : words)
                        .accessibilityIdentifier("subagents")
                }
                Spacer(minLength: 0)
            }
            .font(.footnote.weight(.medium))
            .padding(.horizontal, Spacing.four)
            .glassEffect(.regular, in: RoundedRectangle(cornerRadius: Radius.composer, style: .continuous))
            .padding(.horizontal, 12)
            .sheet(item: $opened) { tab in
                RunningSheet(sessionId: sessionId, tab: tab)
            }
            #if DEBUG
            .onAppear { if let tab = Demo.runningTab { opened = tab } }
            #endif
            .transition(.opacity)
        }
    }

    private func half(_ words: String, glyph: String, tone: Tone?, tab: RunningTab) -> some View {
        Button { opened = tab } label: {
            HStack(spacing: 6) {
                Hugeicon(glyph)
                    .foregroundStyle(tone?.agentColor ?? Theme.secondary)
                Text(words)
                    .foregroundStyle(Theme.label)
                    .lineLimit(1)
                    .truncationMode(.middle)
            }
            .padding(.horizontal, 10)
            .frame(minHeight: 36)
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .accessibilityHint(tab == .agents ? "Lists them" : "Lists what is running")
    }
}

/// The card's popup: the working sub-agents, each a press from its session, and what runs in the
/// session's space, each a press from its viewer. The system's glass at half height.
struct RunningSheet: View {
    let sessionId: String
    @State var tab: RunningTab
    @Environment(AppModel.self) private var model
    @Environment(\.dismiss) private var dismiss
    @Environment(\.dynamicTypeSize) private var dynamicTypeSize
    @State private var expanded: Set<String> = []
    @State private var opening: PaneOpening?

    var body: some View {
        let work = RunningWork(screens: model.sessionScreens[sessionId] ?? [], panes: model.sessionPanes[sessionId],
                               subagents: model.work.subagents[sessionId] ?? [])
        NavigationStack {
            List {
                switch tab {
                case .agents: agents(work.agents)
                case .running: running(work.panes)
                }
            }
            .listStyle(.insetGrouped)
            .scrollContentBackground(.hidden)
            .scrollEdgeEffectStyle(.soft, for: .top)
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .principal) {
                    Picker("Show", selection: $tab) {
                        ForEach(RunningTab.allCases) { Text($0.rawValue).tag($0) }
                    }
                    .pickerStyle(.segmented)
                    .fixedSize()
                    .accessibilityIdentifier("running-tabs")
                }
                ToolbarItem(placement: .topBarTrailing) {
                    Button(role: .close) { dismiss() }
                        .accessibilityLabel("Close")
                }
            }
            .paneViewers(sessionId: sessionId, opening: $opening)
        }
        .presentationDetents(dynamicTypeSize.isAccessibilitySize ? [.large] : [.medium, .large])
        .task { await model.work.loadSubagents(sessionId) }
        .task {
            async let screens: Void = model.loadScreens(sessionId)
            async let panes: Void = model.loadPanes(sessionId)
            _ = await (screens, panes)
        }
    }

    @ViewBuilder
    private func agents(_ agents: [Subagent]) -> some View {
        if agents.isEmpty {
            empty("No sub-agents are working")
        } else {
            let prefix = SubagentWords.sharedPrefix(agents)
            Section {
                ForEach(agents) { subagent in
                    SubagentRow(subagent: subagent, title: SubagentWords.title(subagent, dropping: prefix),
                                expanded: $expanded.holds(subagent.id)) {
                        dismiss()
                        if model.path.last != .session(sessionId) { model.path.append(.session(sessionId)) }
                        model.path.append(.session(subagent.id))
                    }
                }
            }
            .listRowBackground(Color.clear)
        }
    }

    @ViewBuilder
    private func running(_ panes: [PaneOpening]) -> some View {
        if panes.isEmpty {
            empty("Nothing is running")
        } else {
            Section {
                ForEach(panes) { pane in
                    Button { opening = pane } label: { row(pane) }
                }
            }
            .buttonStyle(.plain)
            .listRowBackground(Color.clear)
        }
    }

    private func row(_ pane: PaneOpening) -> some View {
        switch pane {
        case .screen(let screen):
            PaneRow(glyph: ScreenWords.glyph(screen.kind), name: screen.name, line: screen.detail ?? "")
        case .browser(let browser):
            PaneRow(glyph: PaneWords.browserGlyph, favicon: browser.favicon, name: browser.name, line: PaneWords.browserLine(browser))
        case .terminal(let terminal):
            PaneRow(glyph: PaneWords.terminalGlyph, name: terminal.name, line: terminal.detail, mono: true)
        }
    }

    private func empty(_ words: String) -> some View {
        Text(words)
            .font(.subheadline)
            .foregroundStyle(Theme.secondary)
            .frame(maxWidth: .infinity)
            .listRowBackground(Color.clear)
    }
}
