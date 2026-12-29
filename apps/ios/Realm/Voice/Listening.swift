import Foundation
import Observation

/// Words the recogniser heard: the stretch it may still revise, or one it has settled.
struct Heard: Equatable, Sendable {
    var text: String
    var final: Bool
}

/// Whether this phone may listen, from the person's answers to iOS's two questions.
enum VoiceAccess: Equatable, Sendable {
    case granted
    case microphoneRefused
    case speechRefused
    /// This iPhone has no on-device recogniser for its language.
    case unavailable
}

/// A call or Siri took the audio: listening stops as if Stop were pressed, and keeps what it heard.
struct HearingInterrupted: Error {}

/// What turns the microphone into words, on this phone. A seam: the tests and demo mode hand in fakes.
@MainActor
protocol Hearing: AnyObject {
    /// Asks iOS for the microphone and speech recognition the first time, and answers at once after.
    func access() async -> VoiceAccess
    /// Starts one stretch of hearing. `heard` gets its words as they come; `ended` once the recogniser
    /// closes it on its own, or fails, and never after `stop`.
    func begin(heard: @escaping @MainActor (Heard) -> Void, ended: @escaping @MainActor ((any Error)?) -> Void) async throws
    func stop()
}

/// Voice mode's listening, as the desktop's: it starts on the mic's tap, shows the words as they are
/// heard, and never stops on silence. Only Stop, Send or Cancel end it. A recogniser that closes its
/// stretch after a pause is started again, and the words it settled stay.
@MainActor
@Observable
final class Listening {
    enum State: Equatable {
        case idle
        case asking
        case listening
        /// Stopped by the person or an interruption, with its words kept to send.
        case stopped
        case refused(VoiceAccess)
        case failed(String)
    }

    private(set) var state: State = .idle
    /// The stretches the recogniser has settled, in order.
    private(set) var settled: [String] = []
    /// The stretch being heard now, still open to revision.
    private(set) var live = ""
    /// The next stretch, begun after the recogniser closed one; the tests wait on it.
    private(set) var restarting: Task<Void, Never>?
    @ObservationIgnored private let hearing: Hearing
    /// Bumped on every begin and stop, so a stretch's late words or end change nothing.
    @ObservationIgnored private var generation = 0

    init(hearing: Hearing) {
        self.hearing = hearing
    }

    /// Everything heard, settled and live, as one line.
    var words: String {
        (settled + [live]).map { $0.trimmingCharacters(in: .whitespacesAndNewlines) }.filter { !$0.isEmpty }.joined(separator: " ")
    }

    /// Asks for access the first time, then listens. Words already heard stay: after Stop, this goes on.
    func start() async {
        switch state {
        case .asking, .listening: return
        case .idle, .stopped, .refused, .failed: break
        }
        state = .asking
        let access = await hearing.access()
        guard state == .asking else { return }
        guard access == .granted else {
            state = .refused(access)
            return
        }
        state = .listening
        await begin()
    }

    /// Stops listening and keeps the words, to send or to go on from.
    func stop() {
        guard state == .listening || state == .asking else { return }
        generation += 1
        hearing.stop()
        commit(live)
        state = .stopped
    }

    /// Ends listening and hands over the words, which become a turn; nil when nothing was heard.
    func send() -> String? {
        stop()
        let said = words
        clear()
        return said.isEmpty ? nil : said
    }

    /// Ends listening and drops the words.
    func cancel() {
        stop()
        clear()
    }

    private func begin() async {
        generation += 1
        let mine = generation
        do {
            try await hearing.begin(heard: { [weak self] in self?.heard($0, in: mine) },
                                    ended: { [weak self] in self?.ended($0, in: mine) })
        } catch {
            guard mine == generation else { return }
            fail(error)
        }
    }

    private func heard(_ heard: Heard, in mine: Int) {
        guard mine == generation, state == .listening else { return }
        if heard.final { commit(heard.text) } else { live = heard.text }
    }

    private func ended(_ error: (any Error)?, in mine: Int) {
        guard mine == generation, state == .listening else { return }
        commit(live)
        if let error {
            if error is HearingInterrupted { stop() } else { fail(error) }
        } else {
            // A pause closed the stretch; silence never ends listening, so the next one begins.
            restarting = Task { await begin() }
        }
    }

    private func commit(_ text: String) {
        if !text.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty { settled.append(text) }
        live = ""
    }

    private func fail(_ error: any Error) {
        generation += 1
        hearing.stop()
        commit(live)
        state = .failed("Listening stopped: \(error.localizedDescription)")
    }

    private func clear() {
        settled = []
        live = ""
        state = .idle
    }
}

extension VoiceAccess {
    /// The line the sheet shows instead of the words, and whether iOS Settings can change it.
    var refusal: (line: String, opensSettings: Bool)? {
        switch self {
        case .granted: nil
        case .microphoneRefused: ("Realm can’t use the microphone. Turn it on in Settings to talk to your Mac.", true)
        case .speechRefused: ("Realm can’t turn speech into words. Turn on Speech Recognition in Settings.", true)
        case .unavailable: ("This iPhone can’t hear speech in its language on the phone itself.", false)
        }
    }
}
