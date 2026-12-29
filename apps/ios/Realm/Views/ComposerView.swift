import PhotosUI
import QuickLook
import RealmKit
import SwiftUI
import UIKit

/// What the composer's one button does, from whether a turn is under way and whether anything is there
/// to send. Idle, it sends, and is off with nothing to send. While a turn runs it stops the turn, until
/// something is typed or attached; then it sends as the Mac takes a message mid-turn — queued for the
/// turn's end, or steered into it — and a long press offers the other way, and Stop.
struct ComposerAction: Equatable {
    enum Kind: Hashable {
        case send, stop, queue, steer
    }

    let kind: Kind
    let enabled: Bool
    /// What a long press offers besides, in order.
    let alternatives: [Kind]

    /// `midTurn` and `canSteer` are the Mac's to say (`session.options`). A Mac that does not say is
    /// never offered Steer: only it knows what steering does to its agent's turn.
    init(working: Bool, hasContent: Bool, midTurn: Delivery?, canSteer: Bool) {
        if !working {
            kind = .send
            enabled = hasContent
            alternatives = []
        } else if !hasContent {
            kind = .stop
            enabled = true
            alternatives = []
        } else {
            kind = canSteer && midTurn == .steer ? .steer : .queue
            enabled = true
            alternatives = (canSteer ? [kind == .steer ? .queue : .steer] : []) + [.stop]
        }
    }

    /// Words or a file: something to send.
    static func hasContent(text: String, attachments: [OutgoingAttachment], tabs: Int = 0) -> Bool {
        !text.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty || !attachments.isEmpty || tabs > 0
    }

    /// How a message goes when this is pressed; nil for Stop.
    static func delivery(_ kind: Kind) -> Delivery? {
        switch kind {
        case .send: .auto
        case .queue: .queue
        case .steer: .steer
        case .stop: nil
        }
    }
}

extension ComposerAction.Kind {
    var title: String {
        switch self {
        case .send: "Send"
        case .stop: "Stop"
        case .queue: "Queue"
        case .steer: "Steer"
        }
    }

    var symbol: String {
        switch self {
        case .send: "arrowUp"
        case .stop: "stopFilled"
        case .queue: "list"
        case .steer: "arrowRight"
        }
    }

    /// What it does, in a line: under it in the long press, and VoiceOver's hint. Steer's is the Mac's
    /// own for its agent, since steering stops some agents' turns and not others'.
    func explanation(steerNote: String) -> String? {
        switch self {
        case .send: nil
        case .stop: "Stops the agent's turn."
        case .queue: "Sends when this turn ends."
        case .steer: steerNote.isEmpty ? "Sends now, into the turn under way." : steerNote
        }
    }
}

/// The composer, floating over the transcript's foot as Manus's does: a solid card with a soft lift —
/// the files over the field, and under it a toolbar of `+`, the model and mode chips, and the one
/// button, which is Send, Stop, Queue or Steer as the moment asks. A message shows as Sending… in the
/// log until the Mac has it.
struct ComposerView: View {
    let sessionId: String
    var focused: FocusState<Bool>.Binding
    @Environment(AppModel.self) private var model
    @Environment(\.accessibilityReduceMotion) private var reduceMotion
    @Environment(\.dynamicTypeSize) private var dynamicTypeSize
    @State private var settingsShown = false
    @State private var moveShown = false
    @State private var picking: AttachmentPick?
    @State private var previewing: URL?
    /// The field had the keyboard when a sheet or a picker opened over it: it takes it back after.
    @State private var refocus = false
    /// Where the caret is, which says which `/` or `@` token the list is for.
    @State private var selection: TextSelection?
    /// The token whose list Escape closed: it stays closed until the caret leaves it.
    @State private var dismissed: ComposerToken?
    /// The row a hardware keyboard's arrows have reached.
    @State private var active = 0
    /// `/attach` asks where the files come from, as `+` does.
    @State private var attachAsked = false
    /// The source picked on that sheet, opened once the sheet has gone: one presentation at a time.
    @State private var attachPicked: AttachmentPick?

    var body: some View {
        let transcript = model.store.transcript(sessionId)
        let session = transcript.session
        let status = transcript.status ?? session?.status
        let text = model.composerDrafts[sessionId] ?? ""
        let attachments = model.draftAttachments[sessionId] ?? []
        let tabs = model.draftTabs[sessionId] ?? []
        let preparing = model.preparingAttachments[sessionId] ?? 0
        let options = model.sessionOptions[sessionId]
        let presenting = settingsShown || moveShown || picking != nil || previewing != nil || attachAsked || attachPicked != nil
        let open = suggestions(text, session: session)
        // Asked whether or not anything else matches: a word that names only a file opens the list
        // once the Mac's answer comes.
        let mention = ComposerToken.mention(in: text, caret: Self.caret(in: text, selection))
        let fileQuery = model.composerLists[sessionId] == nil ? nil : mention?.query
        let action = ComposerAction(working: status == .running || status == .waiting,
                                    hasContent: ComposerAction.hasContent(text: text, attachments: attachments, tabs: tabs.count),
                                    midTurn: options?.midTurn, canSteer: options != nil)
        // Always the card, as Manus's composer is: the field, and under it the toolbar of `+`, the
        // model and mode, and the one button — so the model a message goes to is never a tap away.
        ComposerLayout(card: true, chipsRow: dynamicTypeSize.isAccessibilitySize) {
            if !attachments.isEmpty || preparing > 0 || !tabs.isEmpty {
                AttachmentStrip(attachments: attachments, tabs: tabs, tabLines: SpaceTab.lines(model.spaceTabs[sessionId] ?? []), preparing: preparing,
                                exports: model.videoExports[sessionId] ?? [], files: model.store.files,
                                open: { attachment in
                                    refocus = focused.wrappedValue
                                    previewing = AttachmentStrip.previewLink(attachment, files: model.store.files)
                                },
                                remove: { model.removeAttachment($0, from: sessionId) },
                                removeTab: { model.removeTab($0.id, from: sessionId) },
                                cancelExport: { model.cancelExport($0) })
                    .layoutValue(key: ComposerPart.self, value: .strip)
                    .transition(.opacity)
            }
            TextField(placeholder(session), text: draft, selection: $selection,
                      prompt: Text(placeholder(session)).foregroundStyle(Theme.tertiary), axis: .vertical)
                .tint(Theme.accent)
                .font(.body)
                .foregroundStyle(Theme.label)
                // Then it scrolls; at the accessibility sizes sooner, so the newest row stays in view.
                .lineLimit(dynamicTypeSize.isAccessibilitySize ? 1...4 : 1...8)
                .onKeyPress(.escape) {
                    guard let open else { return .ignored }
                    dismissed = open.token
                    return .handled
                }
                .onKeyPress(.downArrow) {
                    guard let open else { return .ignored }
                    active = min(active + 1, open.list.count - 1)
                    return .handled
                }
                .onKeyPress(.upArrow) {
                    guard open != nil else { return .ignored }
                    active = max(active - 1, 0)
                    return .handled
                }
                .onKeyPress(keys: [.tab, .return]) { _ in
                    guard let open else { return .ignored }
                    pick(at: min(active, open.list.count - 1), in: open, text: text)
                    return .handled
                }
                .focused(focused)
                .padding(.vertical, ComposerLayout.fieldInset)
                .accessibilityLabel("Message")
                .layoutValue(key: ComposerPart.self, value: .field)
            // Files go only to a Mac that answers `session.options`: an older one would drop them.
            if let options {
                AddMenu(limits: options.attachments, count: attachments.count + preparing) { pick in
                    refocus = focused.wrappedValue
                    picking = pick
                }
                .layoutValue(key: ComposerPart.self, value: .add)
            }
            ComposerChips(sessionId: sessionId, openSettings: {
                refocus = focused.wrappedValue
                settingsShown = true
            }, openMove: {
                refocus = focused.wrappedValue
                moveShown = true
            })
            .layoutValue(key: ComposerPart.self, value: .chips)
            // With nothing to send and no turn to stop, the button is voice mode's mic.
            if action.kind == .send, !action.enabled, preparing == 0 {
                VoiceMicButton {
                    focused.wrappedValue = false
                    model.voiceAsk = .session(sessionId)
                }
                .layoutValue(key: ComposerPart.self, value: .primary)
            } else {
                PrimaryButton(action: action, steerNote: options?.agent.steerNote ?? "", connected: model.isConnected) { kind in
                    if let delivery = ComposerAction.delivery(kind) {
                        model.sendDraft(sessionId, delivery: delivery)
                    } else {
                        Task { await model.stop(sessionId) }
                    }
                }
                .layoutValue(key: ComposerPart.self, value: .primary)
            }
        }
        // A solid card with Manus's soft lift: the composer is a thing to write on, not chrome.
        .background(Fill.floating, in: RoundedRectangle(cornerRadius: Radius.composer, style: .continuous))
        .floatingLift()
        // Standing on the card's top edge, next to the keyboard. In the layout rather than over it, so
        // its rows take taps where they are drawn.
        .safeAreaInset(edge: .top, spacing: 8) {
            if let open {
                SuggestionPanel(suggestions: open.list, active: min(active, open.list.count - 1),
                                pickCommand: { pick($0, token: open.token, text: text) },
                                pickMention: { pick($0, token: open.token, text: text) })
            }
        }
        .onChange(of: open?.token) { _, token in
            active = 0
            if token == nil { dismissed = nil }
        }
        .task(id: fileQuery) {
            guard let fileQuery else { return }
            // A pause in typing, so each letter is not a question to the Mac.
            try? await Task.sleep(for: .milliseconds(150))
            guard !Task.isCancelled else { return }
            await model.loadMentionFiles(sessionId, query: fileQuery)
        }
        // The space's panes, asked once each time the list opens: typing only narrows them.
        .task(id: mention?.start) {
            guard mention != nil else { return }
            await model.loadTabs(sessionId)
        }
        .sheet(isPresented: $attachAsked, onDismiss: {
            picking = attachPicked
            attachPicked = nil
        }) {
            ChoiceSheet(title: "Add to this message", choices: attachChoices)
        }
        // Under Reduce Motion the strip does not grow into place: it is there.
        .animation(reduceMotion ? nil : Motion.morph, value: attachments.count + preparing + tabs.count)
        .padding(.horizontal, 12)
        .padding(.bottom, 8)
        .attachmentPickers($picking, room: (options?.attachments.maxCount ?? 1) - attachments.count - preparing) { sources in
            Task { await model.attach(sources, to: sessionId) }
        }
        .sheet(isPresented: $settingsShown) {
            SessionSettingsSheet(sessionId: sessionId)
        }
        .sheet(isPresented: $moveShown) {
            MoveSheet(sessionId: sessionId)
        }
        .sheet(item: Binding(get: { model.costlyUpload?.sessionId == sessionId ? model.costlyUpload : nil },
                             set: { if $0 == nil { model.answerCostlyUpload(false) } })) { question in
            ConfirmSheet(title: question.title, message: question.message, button: "Send") { model.answerCostlyUpload(true) }
        }
        .quickLookPreview($previewing)
        .onChange(of: previewing) { _, now in
            if now == nil { AttachmentStrip.forgetPreviews() }
        }
        .onChange(of: presenting) { _, now in
            guard !now, refocus else { return }
            refocus = false
            focused.wrappedValue = true
        }
    }

    private var attachChoices: [ChoiceSheet.Choice] {
        var sources: [(String, AttachmentPick)] = [("Photo library", .photos)]
        if UIImagePickerController.isSourceTypeAvailable(.camera) { sources.append(("Take photo", .camera)) }
        sources.append(("Choose files", .files))
        return sources.map { title, source in
            ChoiceSheet.Choice(title: title) {
                attachPicked = source
                attachAsked = false
            }
        }
    }

    /// The list for the `/` or `@` token under the caret, and the token; nil when there is none, when
    /// Escape closed it, or when nothing matches.
    private func suggestions(_ text: String, session: SessionRow?) -> OpenSuggestions? {
        let caret = Self.caret(in: text, selection)
        let commands = model.composerCommands(sessionId)
        if !commands.isEmpty, let token = ComposerToken.slash(in: text, caret: caret) {
            let matches = ComposerCommand.filter(commands, query: token.query)
            return token == dismissed || matches.isEmpty ? nil : OpenSuggestions(token: token, list: .commands(matches))
        }
        guard let token = ComposerToken.mention(in: text, caret: caret), token != dismissed else { return nil }
        // The teammates of the session's space, but the one whose chat this is.
        let teammates = (model.work.teammates ?? []).filter { $0.spaceId == session?.spaceId && $0.chatId != sessionId }
        let rows = Mentions.rows(teammates: teammates, tabs: model.spaceTabs[sessionId] ?? [], files: model.mentionFiles[sessionId] ?? [],
                                 skills: model.composerLists[sessionId]?.skills ?? [], query: token.query)
        return rows.isEmpty ? nil : OpenSuggestions(token: token, list: .mentions(rows))
    }

    /// The caret, in characters: the end of a selection, and the end of the words while the field has
    /// said nothing.
    private static func caret(in text: String, _ selection: TextSelection?) -> Int {
        guard case .selection(let range) = selection?.indices, range.upperBound <= text.endIndex else { return text.count }
        return text.distance(from: text.startIndex, to: range.upperBound)
    }

    private func pick(at index: Int, in open: OpenSuggestions, text: String) {
        switch open.list {
        case .commands(let commands): pick(commands[index], token: open.token, text: text)
        case .mentions(let rows): pick(rows[index], token: open.token, text: text)
        }
    }

    /// Runs the command, or arms it where it waits for words, as the desktop's prompter does.
    private func pick(_ command: ComposerCommand, token: ComposerToken, text: String) {
        let picked = ComposerCommand.pick(command, in: text, token: token)
        setDraft(picked.draft, caret: picked.caret)
        guard let words = picked.run else { return }
        if case .attach = command.action {
            refocus = focused.wrappedValue
            attachAsked = true
            return
        }
        Task { await model.run(command, words: words, in: sessionId) }
    }

    private func pick(_ row: MentionRow, token: ComposerToken, text: String) {
        let picked = Mentions.pick(row, in: text, token: token, refs: model.draftRefs[sessionId] ?? [])
        if let ref = picked.ref { model.draftRefs[sessionId, default: []].append(ref) }
        if case .tab(let tab) = row.kind { model.addTab(tab, to: sessionId) }
        setDraft(picked.draft, caret: picked.caret)
    }

    private func setDraft(_ text: String, caret: Int) {
        model.composerDrafts[sessionId] = text
        selection = TextSelection(insertionPoint: text.index(text.startIndex, offsetBy: min(caret, text.count)))
    }

    /// The field names who the message goes to, and when the Mac is away, when it will go.
    private func placeholder(_ session: SessionRow?) -> String {
        switch model.linkStatus.kind {
        case .connected, .connecting:
            // A teammate's chat goes to the teammate, by its name.
            (model.work.teammate(chat: sessionId)?.name ?? session?.agentDisplayName).map { "Message \($0)" } ?? "Message"
        case .asleep:
            "Sends when your Mac wakes"
        case .relayUnreachable:
            "Sends once the relay is back"
        case .notAnswering, .notConnected, .refused:
            "Sends when your Mac is connected"
        }
    }

    private var draft: Binding<String> {
        Binding(get: { model.composerDrafts[sessionId] ?? "" }, set: { model.composerDrafts[sessionId] = $0 })
    }
}

/// The list open over the composer: the token it is for, and what it offers.
struct OpenSuggestions {
    let token: ComposerToken
    let list: Suggestions
}

/// A part of the composer, as `ComposerLayout` places it.
enum ComposerPart: LayoutValueKey {
    case strip, field, add, chips, primary

    static let defaultValue = ComposerPart.field
}

/// Where the composer's parts go. At rest, one row: `+`, the field, the button. As a card: the files,
/// the field under them, and a toolbar of `+`, the chips and the button under that. A part keeps who it
/// is between the two, so the field keeps the keyboard and each part moves to its new place.
struct ComposerLayout: Layout {
    var card: Bool
    /// The card's chips take a row of their own across it, over `+` and the button: at the accessibility
    /// sizes, where between the two there is room for a word or two a line.
    var chipsRow = false

    /// A button's side, and the toolbar's height until its chips' words need more.
    static let button: CGFloat = 44
    /// The field's own padding above and below its lines.
    static let fieldInset: CGFloat = 11

    func sizeThatFits(proposal: ProposedViewSize, subviews: Subviews, cache: inout ()) -> CGSize {
        let width = proposal.replacingUnspecifiedDimensions().width
        return CGSize(width: width, height: frames(width: width, subviews: subviews).height)
    }

    func placeSubviews(in bounds: CGRect, proposal: ProposedViewSize, subviews: Subviews, cache: inout ()) {
        for (index, frame) in frames(width: bounds.width, subviews: subviews).frames {
            subviews[index].place(at: CGPoint(x: bounds.minX + frame.minX, y: bounds.minY + frame.minY), proposal: ProposedViewSize(frame.size))
        }
    }

    private func frames(width: CGFloat, subviews: Subviews) -> (frames: [Int: CGRect], height: CGFloat) {
        func index(_ part: ComposerPart) -> Int? { subviews.firstIndex { $0[ComposerPart.self] == part } }
        let button = Self.button
        var frames: [Int: CGRect] = [:]
        var top: CGFloat = card ? 4 : 2
        if let strip = index(.strip) {
            let height = subviews[strip].sizeThatFits(ProposedViewSize(width: width - 24, height: nil)).height
            frames[strip] = CGRect(x: 12, y: 4, width: width - 24, height: height)
            top = 4 + height
        }
        let add = index(.add), chips = index(.chips), primary = index(.primary)
        let field = index(.field)
        if card {
            // The field across the card, the toolbar under it: as tall as its chips' words, which grow
            // with the text size while the buttons keep theirs, centred beside them.
            let fieldWidth = width - 32
            let fieldHeight = field.map { subviews[$0].sizeThatFits(ProposedViewSize(width: fieldWidth, height: nil)).height } ?? button
            if let field { frames[field] = CGRect(x: 16, y: top, width: fieldWidth, height: fieldHeight) }
            let bar = top + fieldHeight - 4
            let trailing = width - 4 - button
            if chipsRow {
                let chipsHeight = chips.map { subviews[$0].sizeThatFits(ProposedViewSize(width: width - 20, height: nil)).height } ?? 0
                if let chips { frames[chips] = CGRect(x: 10, y: bar, width: width - 20, height: chipsHeight) }
                let buttons = bar + chipsHeight
                if let add { frames[add] = CGRect(x: 4, y: buttons, width: button, height: button) }
                if let primary { frames[primary] = CGRect(x: trailing, y: buttons, width: button, height: button) }
                return (frames, buttons + button + 4)
            }
            let leading: CGFloat = add == nil ? 10 : 4 + button
            let chipsWidth = max(0, trailing - 4 - leading)
            let barHeight = max(button, chips.map { subviews[$0].sizeThatFits(ProposedViewSize(width: chipsWidth, height: nil)).height } ?? 0)
            let middle = bar + (barHeight - button) / 2
            if let add { frames[add] = CGRect(x: 4, y: middle, width: button, height: button) }
            if let primary { frames[primary] = CGRect(x: trailing, y: middle, width: button, height: button) }
            if let chips { frames[chips] = CGRect(x: leading, y: bar, width: chipsWidth, height: barHeight) }
            return (frames, bar + barHeight + 4)
        }
        // One row, the buttons beside the field's last line as it grows: centred on that line, which at
        // the accessibility sizes is taller than a button, rather than at the field's foot below it.
        let fieldX: CGFloat = add == nil ? 16 : 4 + button
        let fieldWidth = max(0, width - fieldX - 4 - button - 2)
        let fieldHeight = field.map { subviews[$0].sizeThatFits(ProposedViewSize(width: fieldWidth, height: nil)).height } ?? button
        let row = max(button, fieldHeight)
        let fieldY = top + (row - fieldHeight) / 2
        let lastLine = fieldY + fieldHeight - Self.fieldInset - UIFont.preferredFont(forTextStyle: .body).lineHeight / 2
        let buttonY = min(top + row - button, max(top, lastLine - button / 2))
        if let field { frames[field] = CGRect(x: fieldX, y: fieldY, width: fieldWidth, height: fieldHeight) }
        if let add { frames[add] = CGRect(x: 4, y: buttonY, width: button, height: button) }
        if let primary { frames[primary] = CGRect(x: width - 4 - button, y: buttonY, width: button, height: button) }
        if let chips { frames[chips] = CGRect(x: fieldX, y: top + row, width: 0, height: 0) }
        return (frames, top + row + 2)
    }
}

/// Where `+` takes the person: the photo library, the camera, or Files.
enum AttachmentPick {
    case photos, camera, files
}

extension View {
    /// The photo library, the camera and Files, each presented while `pick` names it, with what was
    /// picked handed to `attach`. The library offers as many photos and videos as `room` leaves, and at
    /// least one.
    func attachmentPickers(_ pick: Binding<AttachmentPick?>, room: Int, attach: @escaping ([AttachmentSource]) -> Void) -> some View {
        modifier(AttachmentPickers(pick: pick, room: room, attach: attach))
    }
}

private struct AttachmentPickers: ViewModifier {
    @Binding var pick: AttachmentPick?
    let room: Int
    let attach: ([AttachmentSource]) -> Void
    @State private var picked: [PhotosPickerItem] = []

    func body(content: Content) -> some View {
        content
            .photosPicker(isPresented: shown(.photos), selection: $picked, maxSelectionCount: max(1, room), matching: .any(of: [.images, .videos]))
            .onChange(of: picked) { _, items in
                guard !items.isEmpty else { return }
                picked = []
                attach(items.map { item in
                    item.supportedContentTypes.contains { $0.conforms(to: .movie) } ? AttachmentSource.video(item) : .library(item)
                })
            }
            .fullScreenCover(isPresented: shown(.camera)) {
                CameraPicker { image in
                    pick = nil
                    if let image { attach([.camera(image)]) }
                }
                .ignoresSafeArea()
            }
            .fileImporter(isPresented: shown(.files), allowedContentTypes: [.item], allowsMultipleSelection: true) { result in
                if case .success(let urls) = result, !urls.isEmpty { attach(urls.map(AttachmentSource.file)) }
            }
    }

    private func shown(_ kind: AttachmentPick) -> Binding<Bool> {
        Binding(get: { pick == kind }, set: { if !$0, pick == kind { pick = nil } })
    }
}

/// `+`: photos, the camera where the phone has one, and files. At the Mac's limit its items are off,
/// and each says why.
struct AddMenu: View {
    let limits: SendLimits
    /// Files already in the message, or on their way into it.
    let count: Int
    let pick: (AttachmentPick) -> Void

    var body: some View {
        let full = count >= limits.maxCount
        RealmMenu("Add photos or files") {
            Section {
                item("Photo library", "image", .photos, full: full)
                if UIImagePickerController.isSourceTypeAvailable(.camera) {
                    item("Take photo", "camera", .camera, full: full)
                }
                item("Choose files", "folder", .files, full: full)
            }
        } label: {
            // A bar's button keeps its size at every text size, as the system's do; a long press shows it large.
            // In a ring, as Manus draws its `+`.
            Hugeicon("add", .body)
                .foregroundStyle(Theme.label)
                .frame(width: 32, height: 32)
                .overlay(Circle().strokeBorder(Palette.divider, lineWidth: 1))
                .frame(width: ComposerLayout.button, height: ComposerLayout.button)
                .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .accessibilityLabel("Add photos or files")
        .accessibilityIdentifier("composer-add")
        .accessibilityShowsLargeContentViewer {
            Label("Add photos or files", hugeicon: "add")
        }
    }

    private func item(_ title: String, _ symbol: String, _ kind: AttachmentPick, full: Bool) -> some View {
        Button { pick(kind) } label: {
            Label { MenuRowWords(title, line: full ? AttachmentLimits.full(limits) : nil) } icon: { Hugeicon.image(symbol) }
        }
        .disabled(full)
    }
}

/// The one button at the composer's end. With a choice to offer, a tap does the button's own thing
/// and a long press opens the others, each with what it does under it.
private struct PrimaryButton: View {
    let action: ComposerAction
    let steerNote: String
    let connected: Bool
    let perform: (ComposerAction.Kind) -> Void

    var body: some View {
        let kind = action.kind
        let away = unreachable(kind)
        Group {
            if action.alternatives.isEmpty {
                Button { perform(kind) } label: { glyph }
                    .buttonStyle(.plain)
                    .accessibilityShowsLargeContentViewer {
                        Label(kind.title, hugeicon: kind.symbol)
                    }
            } else {
                // No large-content viewer here: at the accessibility sizes its long press takes the one
                // that opens the menu.
                RealmMenu(kind.title, primaryAction: { perform(kind) }) {
                    Section {
                        ForEach(action.alternatives, id: \.self) { other in
                            Button(role: other == .stop ? .destructive : nil) { perform(other) } label: {
                                Label { MenuRowWords(other.title, line: other.explanation(steerNote: steerNote)) } icon: { Hugeicon.image(other.symbol) }
                            }
                            .disabled(unreachable(other))
                        }
                    }
                } label: {
                    glyph
                }
                .accessibilityActions {
                    ForEach(action.alternatives, id: \.self) { other in
                        Button(other.title) { perform(other) }
                    }
                }
            }
        }
        .disabled(!action.enabled || away)
        .opacity(away ? 0.45 : 1)
        .accessibilityLabel(kind.title)
        .accessibilityHint(kind.explanation(steerNote: steerNote) ?? "")
    }

    /// Stop has to reach the Mac: while it is away, Stop keeps its place, greyed. A message waits.
    private func unreachable(_ kind: ComposerAction.Kind) -> Bool {
        kind == .stop && !connected
    }

    private var glyph: some View {
        PrimaryGlyph(kind: action.kind, enabled: action.enabled)
    }
}

/// The primary button's face: the kind's glyph on its fill, a quiet one while there is nothing to send.
struct PrimaryGlyph: View {
    let kind: ComposerAction.Kind
    let enabled: Bool

    var body: some View {
        // Ink, not the accent, as Manus's send and stop are: black on the light face, white on the dark.
        let (fill, ink): (Color, Color) = switch kind {
        case .send where !enabled: (Palette.mark, Theme.tertiary)
        case .stop, .send, .queue, .steer: (Fill.primary, Fill.onPrimary)
        }
        Hugeicon(kind.symbol, kind == .stop ? .caption : .subheadline)
            .foregroundStyle(ink)
            .frame(width: 32, height: 32)
            .background(fill, in: Circle())
            .frame(width: ComposerLayout.button, height: ComposerLayout.button)
            .contentShape(Rectangle())
    }
}
