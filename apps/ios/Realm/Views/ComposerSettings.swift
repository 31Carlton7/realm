import RealmKit
import SwiftUI
import UIKit

/// A setting of a session's that a change can be on its way to the Mac for.
enum SessionSetting: Equatable {
    case model, effort, mode, permission

    /// The setting, as the start of a sentence: "The model did not change."
    var word: String {
        switch self {
        case .model: "The model"
        case .effort: "The reasoning"
        case .mode: "The mode"
        case .permission: "The permissions"
        }
    }
}

/// How the composer and the settings sheet say a session's mode and permissions: a glyph for each, and
/// what each lets the agent do.
enum SettingWords {
    static func line(_ mode: SessionMode) -> String {
        switch mode {
        case .build: "Changes files and runs commands as its permissions allow."
        case .plan: "Plans first, and changes nothing until you approve the plan."
        case .ask: "Answers questions and changes nothing."
        }
    }

    static func symbol(_ mode: SessionMode) -> String {
        switch mode {
        case .build: "hammer"
        case .plan: "list.bullet.clipboard"
        case .ask: "questionmark.bubble"
        }
    }

    /// What a permission rung lets the agent do, for the rungs Realm has.
    static func line(permission id: String) -> String? {
        switch id {
        case "default": "Asks before each edit and command."
        case "acceptEdits": "Edits files without asking, and asks before commands."
        case "bypassPermissions": "Runs everything without asking."
        default: nil
        }
    }

    static func symbol(permission id: String) -> String {
        switch id {
        case "acceptEdits": "pencil"
        case "bypassPermissions": "exclamationmark.shield"
        default: "hand.raised"
        }
    }

    /// The rung that removes the gate: the one the chip and the menu draw in the warning's tone, on its
    /// ink and never as a fill (design.md ▸ Controls).
    static func removesGate(permission id: String) -> Bool {
        id == "bypassPermissions"
    }

    /// The session runs on the rung that removes the gate.
    static func warns(_ options: SessionOptions) -> Bool {
        options.mode == .build && options.permissionMode.map(removesGate) == true
    }

    /// What the mode chip says: in Build, the rung the agent is on; in Plan or Ask, the mode. Build on a
    /// rung not yet known says Build.
    static func chip(_ options: SessionOptions) -> (label: String, symbol: String) {
        let mode = options.mode
        guard mode == .build else {
            let label = options.agent.modes.first { $0.id == mode.rawValue }?.label ?? mode.rawValue.capitalized
            return (label, symbol(mode))
        }
        if let id = options.permissionMode, let rung = options.agent.permissions.first(where: { $0.id == id }) {
            return (rung.label, symbol(permission: id))
        }
        return (options.agent.modes.first { $0.id == "build" }?.label ?? "Build", symbol(.build))
    }
}

/// The chips on the composer's toolbar: the model, which opens the session's settings, the mode, a
/// menu of its own, and where the session runs, which opens the Move sheet once its Mac can move it.
/// At the accessibility sizes they wrap onto the rows under.
struct ComposerChips: View {
    let sessionId: String
    let openSettings: () -> Void
    let openMove: () -> Void
    @Environment(AppModel.self) private var model

    var body: some View {
        let options = model.sessionOptions[sessionId]
        let session = model.store.transcript(sessionId).session
        // Before the Mac answers, or from one too old to, the session's own row names the model.
        SettingChips(label: options?.modelLabel ?? session?.modelDisplayName ?? session?.agentDisplayName ?? "Model",
                     kind: options?.agent.kind ?? session?.agent ?? "", mark: options?.agent.mark ?? session?.agentMark,
                     options: options, busy: model.configuring[sessionId] != nil, openSettings: openSettings,
                     place: model.moveOptions[sessionId].map { placeChip($0) }) { changes, setting in
            Task { await model.configure(changes, setting, in: sessionId) }
        }
    }

    /// Where it runs, or that it moves once the turn ends.
    private func placeChip(_ options: MoveOptions) -> PlaceChip {
        if model.store.transcript(sessionId).move?.isQueued == true {
            return PlaceChip(label: MoveWords.queued, symbol: "clock.arrow.circlepath", open: openMove)
        }
        let primary = options.from.kind == .primary
        return PlaceChip(label: MoveWords.chip(options), short: primary ? "Mac" : nil,
                         symbol: primary ? "laptopcomputer" : "arrow.triangle.branch", open: openMove)
    }
}

/// The model chip and the mode chip, from what they show and a way to change it: a session's, which
/// the Mac changes, or a new session's, which waits on the phone until it starts.
struct SettingChips: View {
    let label: String
    let kind: String
    let mark: String?
    /// What the mode chip offers; nil until the Mac says, and no mode chip till then.
    let options: SessionOptions?
    /// A change is on its way, and the mode chip is off until it lands.
    let busy: Bool
    let openSettings: () -> Void
    /// Where the session runs, for a session whose Mac can move it.
    var place: PlaceChip?
    let choose: (SessionChanges, SessionSetting) -> Void
    @Environment(\.dynamicTypeSize) private var dynamicTypeSize

    var body: some View {
        // At the accessibility sizes every chip keeps its words and the row wraps, as a glyph alone
        // there hides the one thing the larger text was asked for.
        if dynamicTypeSize.isAccessibilitySize {
            ChipRows { chips(.words) }
        } else {
            // A phone's row has room for the model and the mode chips and little more, so the place
            // chip gives up its words first, then the model chip its name; only then does the row wrap,
            // with every word back.
            ViewThatFits(in: .horizontal) {
                HStack(spacing: 0) { chips(.words) }
                if place != nil {
                    HStack(spacing: 0) { chips(.placeGlyph) }
                    HStack(spacing: 0) { chips(.modeGlyph) }
                    HStack(spacing: 0) { chips(.markAndEffort) }
                    HStack(spacing: 0) { chips(.agentMark) }
                }
                ChipRows { chips(.words) }
            }
        }
    }

    /// How much of the row says itself in words.
    private enum Fit {
        case words, placeGlyph, modeGlyph, markAndEffort, agentMark
    }

    @ViewBuilder
    private func chips(_ fit: Fit) -> some View {
        Button(action: openSettings) {
            ChipLabel(text: label, emphasised: true, wordless: fit == .agentMark || fit == .markAndEffort,
                      detail: fit == .agentMark ? nil : options?.effortChoice.map { ($0.label, EffortLevel(id: $0.id)) }) {
                AgentMark(kind: kind, mark: mark, colored: true, size: 15, relativeTo: .subheadline)
            }
        }
        .buttonStyle(.plain)
        .accessibilityLabel(options?.effortChoice.map { "Model, \(label), \($0.label) effort" } ?? "Model, \(label)")
        .accessibilityHint("Opens the model, reasoning and mode")
        if let options, options.agent.modes.count > 1 || !options.agent.permissions.isEmpty {
            ModeMenu(options: options, wordless: fit == .modeGlyph || fit == .markAndEffort || fit == .agentMark, choose: choose)
                .disabled(busy)
        }
        if let place {
            Button(action: place.open) {
                ChipLabel(text: place.shown(at: dynamicTypeSize), emphasised: false, wordless: fit != .words) {
                    Image(systemName: place.symbol)
                        .font(.footnote.weight(.semibold))
                        .foregroundStyle(Palette.ink2)
                }
            }
            .buttonStyle(.plain)
            .accessibilityLabel(place.spoken)
            .accessibilityHint("Moves this session to another checkout or a new worktree")
        }
    }
}

/// The chip that says where a session runs, and opens where it could be moved to.
struct PlaceChip {
    let label: String
    /// What the chip says at the accessibility sizes, where a Mac's whole name ran to five lines: "Mac"
    /// beside the laptop. VoiceOver still reads the label.
    var short: String?
    /// A laptop on the Mac's own folder, a branch in a worktree or another checkout.
    let symbol: String
    let open: () -> Void

    func shown(at size: DynamicTypeSize) -> String {
        size.isAccessibilitySize ? short ?? label : label
    }

    /// What VoiceOver reads at every size: the whole label.
    var spoken: String { "Where it runs, \(label)" }
}

/// A chip's face: quiet words with a glyph and a chevron, drawn on the composer's own card rather than
/// as a pill of their own. Its touch is a full 44 points tall. Off, it greys itself: a menu that is off
/// leaves a label's own inks as they are.
struct ChipLabel<Icon: View>: View {
    let text: String
    /// The model's chip reads in ink; the rest in the quieter ink beside it.
    let emphasised: Bool
    /// A tone the words take instead, where the setting warns.
    var tone: Color?
    /// Its glyph alone, where the row is short of room; the words are still its large content.
    var wordless = false
    /// The reasoning level beside the model's name, in the light its level gives.
    var detail: (label: String, level: EffortLevel)?
    @ViewBuilder let icon: Icon
    @Environment(\.isEnabled) private var isEnabled
    @Environment(\.dynamicTypeSize) private var dynamicTypeSize

    var body: some View {
        HStack(spacing: 6) {
            icon
            if !wordless {
                Text(text)
                    .font(.subheadline.weight(.medium))
                    .foregroundStyle(tone ?? (emphasised ? Palette.ink : Palette.ink2))
                    .lineLimit(dynamicTypeSize.isAccessibilitySize ? nil : 1)
                    .multilineTextAlignment(.leading)
                    .fixedSize(horizontal: !dynamicTypeSize.isAccessibilitySize, vertical: true)
            }
            if let detail {
                EffortWord(text: detail.label, level: detail.level)
                    .font(.subheadline)
                    .lineLimit(1)
            }
            Image(systemName: "chevron.down")
                .font(.caption.weight(.bold))
                .foregroundStyle(Palette.ink3)
        }
        .padding(.horizontal, detail?.level == .ultra ? 10 : 8)
        .frame(minHeight: ComposerLayout.button)
        .background { if detail?.level == .ultra { UltraChipLight() } }
        .contentShape(Rectangle())
        .opacity(isEnabled ? 1 : 0.45)
        .accessibilityShowsLargeContentViewer {
            Text(text)
        }
    }
}

/// The mode chip: a menu of the modes the agent offers, then, in Build, its permission rungs. Two taps
/// change either.
private struct ModeMenu: View {
    let options: SessionOptions
    var wordless = false
    let choose: (SessionChanges, SessionSetting) -> Void

    var body: some View {
        let chip = SettingWords.chip(options)
        RealmMenu("Mode", hint: "Changes what the agent may do") {
            ModeMenuRows(options: options, choose: choose)
        } label: {
            let warns = SettingWords.warns(options)
            ChipLabel(text: chip.label, emphasised: false, tone: warns ? Tone.waiting.agentColor : nil, wordless: wordless) {
                Image(systemName: chip.symbol)
                    .font(.footnote.weight(.semibold))
                    .foregroundStyle(warns ? Tone.waiting.agentColor : Palette.ink2)
            }
        }
        .buttonStyle(.plain)
        .accessibilityLabel("Mode, \(chip.label)")
    }
}

/// The mode menu's rows, each group under its head, so "Ask" the mode never reads as "Ask each time" the
/// rung (the audit's COMP-08). Only the rung that removes the gate keeps a tone, on its glyph.
struct ModeMenuRows: View {
    let options: SessionOptions
    let choose: (SessionChanges, SessionSetting) -> Void

    var body: some View {
        if options.agent.modes.count > 1 {
            Section(head: "Mode") {
                ForEach(options.agent.modes) { choice in
                    if let mode = SessionMode(rawValue: choice.id) {
                        Toggle(isOn: self.mode.isChosen(mode)) {
                            Label(choice.label, systemImage: SettingWords.symbol(mode))
                        }
                    }
                }
            }
        }
        if options.mode == .build, !options.agent.permissions.isEmpty {
            Section(head: "Permissions") {
                ForEach(options.agent.permissions) { choice in
                    Toggle(isOn: permission.isChosen(choice.id)) {
                        Label {
                            Text(choice.label)
                        } icon: {
                            Image(systemName: SettingWords.symbol(permission: choice.id))
                                .foregroundStyle(SettingWords.removesGate(permission: choice.id) ? Tone.waiting.agentColor : Palette.ink)
                        }
                    }
                }
            }
        }
    }

    private var mode: Binding<SessionMode> {
        Binding(get: { options.mode }, set: { choose(SessionChanges(mode: $0), .mode) })
    }

    private var permission: Binding<String?> {
        Binding(get: { options.permissionMode }, set: { chosen in
            guard let chosen else { return }
            choose(SessionChanges(permission: chosen), .permission)
        })
    }
}

/// A session's settings, from the composer's model chip: the model, its reasoning, the mode, and in
/// Build how freely the agent may act. Each change goes to the Mac at once and shows as made while it
/// travels, with a spinner beside it and the other settings off until the Mac answers; a refusal puts
/// it back. While the Mac is away it shows what was last known, and changes nothing.
struct SessionSettingsSheet: View {
    let sessionId: String
    @Environment(AppModel.self) private var model

    var body: some View {
        let options = model.sessionOptions[sessionId]
        let session = model.store.transcript(sessionId).session
        let away = !model.isConnected
        SettingsSheetFrame(title: options?.agent.name ?? session?.agentDisplayName ?? "Session",
                           kind: options?.agent.kind ?? session?.agent ?? "", mark: options?.agent.mark ?? session?.agentMark,
                           content: {
            if away {
                Section {
                    Label("Connect to your Mac to change these.", systemImage: "laptopcomputer")
                        .foregroundStyle(Palette.ink2)
                        .listRowBackground(Fill.card)
                }
            }
            if let options {
                SettingsForm(options: options, busy: model.configuring[sessionId], footer: "Changes apply from your next message.") { changes, setting in
                    Task { await model.configure(changes, setting, in: sessionId) }
                }
                .disabled(away || model.configuring[sessionId] != nil)
            } else {
                Section {
                    if let label = session?.modelDisplayName {
                        LabeledContent("Model", value: label)
                            .listRowBackground(Fill.card)
                    }
                    if !away, model.optionsUnanswered.contains(sessionId) {
                        Text("Update Realm on your Mac to change these from iPhone.")
                            .foregroundStyle(Palette.ink2)
                            .listRowBackground(Fill.card)
                    } else if !away {
                        ProgressView()
                            .frame(maxWidth: .infinity)
                            .listRowBackground(Fill.card)
                    }
                }
            }
        }, foot: {
            if let options, !away {
                EffortFoot(options: options) { changes, setting in
                    Task { await model.configure(changes, setting, in: sessionId) }
                }
                .disabled(model.configuring[sessionId] != nil)
            }
        })
        .task { await model.loadOptions(sessionId) }
    }
}

/// The settings sheet's frame: a form on the grouped ground, titled with the agent's mark and name, put
/// away with Done.
struct SettingsSheetFrame<Content: View, Foot: View>: View {
    let title: String
    /// The agent whose mark stands beside the title, or nil for a sheet about no one agent.
    let kind: String?
    let mark: String?
    @ViewBuilder let content: Content
    /// Pinned under the form: the model sheet's effort track.
    @ViewBuilder let foot: Foot
    @Environment(\.dismiss) private var dismiss

    var body: some View {
        NavigationStack {
            Form { content }
                .scrollContentBackground(.hidden)
                .background(Ground.grouped)
                .softEdges(ground: Ground.grouped)
                .safeAreaInset(edge: .bottom, spacing: 0) { foot }
                .navigationTitle(title)
                .navigationBarTitleDisplayMode(.inline)
                .toolbar {
                    ToolbarItem(placement: .principal) {
                        HStack(spacing: 6) {
                            if let kind { AgentMark(kind: kind, mark: mark, colored: true, size: 17, relativeTo: .body) }
                            Text(title)
                                .font(.body.weight(.semibold))
                                .foregroundStyle(Palette.ink)
                        }
                        .accessibilityElement(children: .combine)
                        .accessibilityAddTraits(.isHeader)
                    }
                    ToolbarItem(placement: .topBarTrailing) {
                        Button("Close", systemImage: "xmark") { dismiss() }
                    }
                    .sharedBackgroundVisibility(.hidden)
                }
        }
        .presentationDetents([.medium, .large])
        .presentationBackground(Ground.grouped)
    }
}

/// The model, its reasoning, the mode and the permissions, each choice a change handed to `choose`:
/// the check moves at once, and a spinner stands in for it while `busy` says that setting travels.
struct SettingsForm: View {
    let options: SessionOptions
    let busy: SessionSetting?
    /// What the foot of the form says about when a change applies.
    let footer: String
    let choose: (SessionChanges, SessionSetting) -> Void
    @State private var picks = 0

    var body: some View {
        Section(head: "Model") {
            ForEach(Array(options.agent.models.enumerated()), id: \.offset) { _, choice in
                // The agent's own default reads as Default, with the model it is under it.
                let title = choice.id == nil ? "Default" : choice.label
                let line = choice.id == nil && choice.label != "Default" ? choice.label : nil
                row(title, line: line, chosen: options.model == choice.id, busy: busy == .model) {
                    pick(SessionChanges(model: .some(choice.id)), .model)
                }
            }
        }
        if options.agent.modes.count > 1 {
            Section {
                Picker("Mode", selection: mode) {
                    ForEach(options.agent.modes) { choice in
                        if let mode = SessionMode(rawValue: choice.id) { Text(choice.label).tag(mode) }
                    }
                }
                .pickerStyle(.segmented)
                .listRowBackground(Color.clear)
                .listRowInsets(EdgeInsets())
            } header: {
                HStack(spacing: 8) {
                    Text("Mode")
                    if busy == .mode { ProgressView().controlSize(.mini) }
                }
                .foregroundStyle(Palette.ink2)
            } footer: {
                Text(SettingWords.line(options.mode)).foregroundStyle(Palette.ink2)
            }
        }
        if options.mode == .build, !options.agent.permissions.isEmpty {
            Section(head: "Permissions") {
                ForEach(options.agent.permissions) { choice in
                    row(choice.label, line: SettingWords.line(permission: choice.id), chosen: options.permissionMode == choice.id,
                        busy: busy == .permission) {
                        pick(SessionChanges(permission: choice.id), .permission)
                    }
                }
            }
        }
        Section {
        } footer: {
            // The one view the form always has, so a pick is felt once rather than once a row.
            Text(footer)
                .sensoryFeedback(.selection, trigger: picks)
                .foregroundStyle(Palette.ink2)
        }
    }

    private func row(_ title: String, line: String?, chosen: Bool, busy: Bool, choose: @escaping () -> Void) -> some View {
        ChoiceRow(title: title, line: line, chosen: chosen, busy: busy, choose: choose)
    }

    private func pick(_ changes: SessionChanges, _ setting: SessionSetting) {
        picks += 1
        choose(changes, setting)
    }

    private var mode: Binding<SessionMode> {
        Binding(get: { options.mode }, set: { pick(SessionChanges(mode: $0), .mode) })
    }
}

extension SettingsSheetFrame where Foot == EmptyView {
    init(title: String, kind: String?, mark: String?, @ViewBuilder content: () -> Content) {
        self.init(title: title, kind: kind, mark: mark, content: content, foot: { EmptyView() })
    }
}

/// The effort track for a session's or a new session's options, or nothing where the model takes none.
struct EffortFoot: View {
    let options: SessionOptions
    let choose: (SessionChanges, SessionSetting) -> Void

    var body: some View {
        if !options.efforts.isEmpty {
            EffortTrack(levels: options.efforts, current: options.effortChoice?.id) { id in
                choose(SessionChanges(effort: .some(id)), .effort)
            }
            .padding(.horizontal, 22)
            .padding(.top, 12)
            .background(Ground.grouped)
            .overlay(alignment: .top) { Palette.line.frame(height: 1).padding(.horizontal, 16) }
        }
    }
}

/// A choice in a settings sheet: its name, a line under it where it needs one, and a check on the one
/// chosen, which is a spinner while the change is on its way.
struct ChoiceRow: View {
    let title: String
    let line: String?
    let chosen: Bool
    let busy: Bool
    let choose: () -> Void

    var body: some View {
        Button(action: choose) {
            HStack(spacing: 12) {
                VStack(alignment: .leading, spacing: 2) {
                    Text(title)
                        .font(.body)
                        .foregroundStyle(Palette.ink)
                    if let line {
                        Text(line)
                            .font(.subheadline)
                            .foregroundStyle(Palette.ink2)
                            .fixedSize(horizontal: false, vertical: true)
                    }
                }
                Spacer(minLength: 8)
                if chosen && busy {
                    ProgressView().controlSize(.small)
                } else {
                    Image(systemName: "checkmark")
                        .font(.body.weight(.semibold))
                        .foregroundStyle(Palette.accent)
                        .opacity(chosen ? 1 : 0)
                        .accessibilityHidden(true)
                }
            }
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .listRowBackground(Fill.card)
        .accessibilityAddTraits(chosen ? .isSelected : [])
    }
}
