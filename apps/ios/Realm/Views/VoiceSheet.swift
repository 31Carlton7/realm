import RealmKit
import SwiftUI
import UIKit

/// What voice mode's words go to: a session's next turn, or a new chat from Today's ask field.
enum VoiceAsk: Identifiable, Hashable {
    case session(String)
    case newChat

    var id: String {
        switch self {
        case .session(let id): id
        case .newChat: "new-chat"
        }
    }
}

/// Voice mode on the phone: the words as they are heard, and Cancel, Stop or Listen, and Send. It
/// listens from the moment it opens until one of those is pressed; a pause never ends it. Send makes
/// the words a turn, marked as said aloud.
struct VoiceSheet: View {
    let ask: VoiceAsk
    @Environment(AppModel.self) private var model
    @Environment(\.dismiss) private var dismiss
    @State private var listening: Listening

    init(ask: VoiceAsk, hearing: Hearing) {
        self.ask = ask
        _listening = State(initialValue: Listening(hearing: hearing))
    }

    var body: some View {
        let words = listening.words
        VStack(alignment: .leading, spacing: Spacing.sixteen) {
            HStack(spacing: Spacing.eight) {
                Hugeicon("mic", .subheadline)
                Text(status).typeScale(.subheadline, semibold: true)
            }
            .foregroundStyle(listening.state == .listening ? Theme.accentText : Theme.secondary)
            .accessibilityElement(children: .combine)
            if case .refused(let access) = listening.state, let refusal = access.refusal {
                Text(refusal.line)
                    .typeScale(.body)
                    .foregroundStyle(Theme.label)
                    .fixedSize(horizontal: false, vertical: true)
                if refusal.opensSettings {
                    Button("Open Settings") {
                        if let url = URL(string: UIApplication.openSettingsURLString) { UIApplication.shared.open(url) }
                    }
                    .buttonStyle(GreyButtonStyle())
                }
            } else {
                heard
                    .frame(maxWidth: .infinity, minHeight: 96, alignment: .topLeading)
                    .accessibilityIdentifier("voice-words")
            }
            HStack(spacing: Spacing.eight) {
                Button("Cancel") {
                    listening.cancel()
                    dismiss()
                }
                .buttonStyle(GreyButtonStyle())
                switch listening.state {
                case .listening, .asking:
                    Button("Stop") { listening.stop() }
                        .buttonStyle(GreyButtonStyle())
                case .stopped, .failed:
                    Button("Listen") { Task { await listening.start() } }
                        .buttonStyle(GreyButtonStyle())
                case .idle, .refused:
                    EmptyView()
                }
                Button("Send") { send() }
                    .buttonStyle(InkButtonStyle())
                    .disabled(words.isEmpty)
                    .accessibilityIdentifier("voice-send")
            }
        }
        .fittedSheet()
        .task { await listening.start() }
        .onDisappear { listening.cancel() }
    }

    private var status: String {
        switch listening.state {
        case .idle, .listening: "Listening"
        case .asking: "Asking for the microphone"
        case .stopped: "Stopped"
        case .refused: "Can’t listen"
        case .failed(let message): message
        }
    }

    /// What is settled in the label's ink, and what the recogniser may still change after it, quieter,
    /// a step up from the body as dictation shows it.
    private var heard: Text {
        let settled = listening.settled.map { $0.trimmingCharacters(in: .whitespaces) }.filter { !$0.isEmpty }.joined(separator: " ")
        let live = listening.live.trimmingCharacters(in: .whitespaces)
        if settled.isEmpty, live.isEmpty {
            return Text(ask == .newChat ? "Say what you need, and a new chat starts with it." : "Say your message.")
                .foregroundStyle(Theme.tertiary)
                .font(TypeScale.title.font(semibold: false))
        }
        return (Text(settled).foregroundStyle(Theme.label) + Text(settled.isEmpty || live.isEmpty ? live : " \(live)").foregroundStyle(Theme.secondary))
            .font(TypeScale.title.font(semibold: false))
    }

    private func send() {
        guard let words = listening.send() else { return }
        dismiss()
        model.said(words, for: ask)
    }
}

/// The composer's mic, where Send sits while there is nothing to send: it opens voice mode.
struct VoiceMicButton: View {
    let action: () -> Void

    var body: some View {
        Button(action: action) {
            Hugeicon("mic", .subheadline)
                .foregroundStyle(Theme.label)
                .frame(width: 32, height: 32)
                .background(Palette.mark, in: Circle())
                .frame(width: ComposerLayout.button, height: ComposerLayout.button)
                .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .accessibilityLabel("Talk")
        .accessibilityHint("Say your message, and send it as words")
        .accessibilityIdentifier("composer-mic")
    }
}

/// Over everything while a reply is read aloud: a tap stops it.
struct ReadingPill: View {
    @Environment(AppModel.self) private var model

    var body: some View {
        if model.reader.speaking {
            Button { model.reader.hush() } label: {
                HStack(spacing: Spacing.eight) {
                    Hugeicon("stopFilled", .footnote)
                    Text("Reading aloud. Tap to stop").typeScale(.subheadline)
                }
                .foregroundStyle(Theme.label)
                .padding(.horizontal, Spacing.twenty)
                .frame(minHeight: 44)
                .background(Fill.floating, in: Capsule())
                .floatingLift()
            }
            .buttonStyle(.plain)
            .padding(.top, Spacing.eight)
            .accessibilityLabel("Stop reading aloud")
        }
    }
}

/// Under a message said aloud: a misheard word in it is not a typo.
struct SaidAloud: View {
    var body: some View {
        HStack(spacing: Spacing.four) {
            Hugeicon("mic", .footnote)
            Text("Said aloud").typeScale(.footnote)
        }
        .foregroundStyle(Theme.secondary)
        .accessibilityElement(children: .combine)
    }
}

extension AppModel {
    /// The phone's own recogniser; demo mode's made-up words under `-demoVoice`.
    func hearing() -> Hearing {
        #if DEBUG
        if Demo.voiceWords != nil { return DemoHearing() }
        #endif
        return DeviceHearing()
    }

    /// Words said aloud become a turn: the session's next, or a new chat's first, which opens.
    func said(_ words: String, for ask: VoiceAsk) {
        switch ask {
        case .session(let id): send(words, spoken: true, to: id)
        case .newChat: Task { await startChat(saying: words) }
        }
    }

    /// A new chat with words said aloud, where new chat would put it: the space used last and the
    /// Mac's own agent, on its defaults. Where it cannot start, the new chat sheet opens holding the
    /// words and says why.
    func startChat(saying words: String) async {
        if agentList == nil { await loadAgents() }
        composerDrafts[NewSessionDefaults.draft] = words
        let spaces = store.home.map { NewSessionDefaults.spaces($0, choice: profileChoice) } ?? []
        guard isConnected, let list = agentList, let agent = NewSessionDefaults.agent(list),
              let space = NewSessionDefaults.space(lastUsed: lastSpace, in: spaces) else {
            newChatShown = true
            return
        }
        let settings = NewSessionDefaults.settings(NewSessionDefaults.options(agent, in: list),
                                                   resting: NewSessionDefaults.restingPermission(agent, in: list))
        let started = await startSession(in: space, agent: agent.kind, settings: settings, spoken: true)
        if !started { newChatShown = true }
    }
}
