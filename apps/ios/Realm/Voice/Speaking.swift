@preconcurrency import AVFoundation
import Foundation
import Observation
import RealmKit

/// A voice the phone can read in, as much of `AVSpeechSynthesisVoice` as choosing one needs.
struct VoiceOption: Equatable, Sendable {
    enum Quality: Sendable { case standard, enhanced, premium }

    let id: String
    let name: String
    let language: String
    let quality: Quality
    var novelty = false
}

/// Which voice replies are read in, ranked as the desktop's RealmVoice ranks them: Premium, then a Siri
/// voice, then Enhanced, then Apple's compact neural voices, then the rest; the phone's own region first
/// within a rank.
enum VoiceRanking {
    static func rank(_ voice: VoiceOption) -> Int {
        if voice.quality == .premium { return 4 }
        if voice.id.contains("siri") { return 3 }
        if voice.quality == .enhanced { return 2 }
        return voice.id.hasPrefix("com.apple.voice.") ? 1 : 0
    }

    static func ordered(_ voices: [VoiceOption], locale: Locale) -> [VoiceOption] {
        let language = locale.language.languageCode?.identifier ?? "en"
        let region = locale.identifier.replacingOccurrences(of: "_", with: "-")
        return voices
            .filter { $0.language.hasPrefix(language) && !$0.novelty }
            .sorted { a, b in
                let ra = rank(a), rb = rank(b)
                if ra != rb { return ra > rb }
                let ha = a.language == region, hb = b.language == region
                if ha != hb { return ha }
                return a.name < b.name
            }
    }

    static func best(_ voices: [VoiceOption], locale: Locale) -> VoiceOption? {
        ordered(voices, locale: locale).first
    }
}

/// A reply as it is read aloud: the words, without the marks Markdown draws with. Code is left in the chat.
enum SpokenText {
    static func from(_ markdown: String) -> String {
        var text = markdown
        let fence = #"```[\s\S]*?(```|$)"#
        let hadCode = text.range(of: fence, options: .regularExpression) != nil
        text = text.replacingOccurrences(of: fence, with: " ", options: .regularExpression)
        for (pattern, with) in [
            (#"!?\[([^\]]*)\]\([^)]*\)"#, "$1"),          // links and pictures: their words
            (#"`([^`]*)`"#, "$1"),                          // inline code: its words
            (#"(?m)^\s{0,3}(#{1,6}|>|[-*+]|\d+[.)])\s+"#, ""), // heads, quotes, list marks
            (#"(\*\*|__|\*|~~)"#, ""),                      // emphasis
            (#"(?m)^\s*\|.*\|\s*$"#, " "),                  // table rows
            (#"\s+"#, " "),
        ] {
            text = text.replacingOccurrences(of: pattern, with: with, options: .regularExpression)
        }
        text = text.trimmingCharacters(in: .whitespacesAndNewlines)
        if hadCode { text += text.isEmpty ? "The code is in the chat." : " The code is in the chat." }
        return text
    }
}

/// What reads words aloud. A seam: the tests hand in a fake.
@MainActor
protocol Saying: AnyObject {
    /// Called when everything given has been said, or hushed.
    var finished: (@MainActor () -> Void)? { get set }
    func say(_ text: String)
    func hush()
}

/// Reads an agent's replies to words said aloud, in the best voice the phone has, when Settings ▸ Read
/// replies aloud is on: off until the person turns it on, as the desktop's voice mode is. A typed
/// message ends it for that session, and a tap on the pill hushes it.
@MainActor
@Observable
final class ReplyReader {
    nonisolated static let key = "voice.readAloud"

    private(set) var speaking = false
    @ObservationIgnored private let saying: Saying
    @ObservationIgnored private let defaults: UserDefaults
    /// The sessions a spoken message went to, each with the row after which its replies are read.
    @ObservationIgnored private var awaiting: [String: Int] = [:]
    @ObservationIgnored private var said: Set<String> = []

    init(saying: Saying, defaults: UserDefaults = .standard) {
        self.saying = saying
        self.defaults = defaults
        saying.finished = { [weak self] in self?.speaking = false }
    }

    var readsAloud: Bool { defaults.bool(forKey: Self.key) }

    /// A spoken message went to the session: what the agent writes after `seq` is read, if the switch is on.
    func expect(_ sessionId: String, after seq: Int) {
        guard readsAloud else { return }
        awaiting[sessionId] = seq
    }

    /// A typed message went: its replies are for reading.
    func forget(_ sessionId: String) {
        awaiting[sessionId] = nil
    }

    /// Reads each finished reply that came after the spoken message, once.
    func received(_ rows: [TranscriptRow], in sessionId: String) {
        guard let after = awaiting[sessionId], readsAloud else { return }
        for row in rows.sorted(by: { $0.seq < $1.seq }) where row.seq > after && !said.contains(row.key) {
            guard case .assistant(let text, false) = row.content else { continue }
            said.insert(row.key)
            let words = SpokenText.from(text)
            guard !words.isEmpty else { continue }
            speaking = true
            saying.say(words)
        }
    }

    func hush() {
        awaiting.removeAll()
        saying.hush()
        speaking = false
    }
}

/// AVSpeechSynthesizer, in the best voice installed, with other audio ducked while it speaks.
@MainActor
final class DeviceSpeaker: NSObject, Saying, AVSpeechSynthesizerDelegate {
    var finished: (@MainActor () -> Void)?
    private let synthesizer = AVSpeechSynthesizer()
    private var interruptions: (any NSObjectProtocol)?

    override init() {
        super.init()
        synthesizer.delegate = self
        interruptions = NotificationCenter.default.addObserver(forName: AVAudioSession.interruptionNotification, object: nil, queue: .main) { [weak self] note in
            let raw = note.userInfo?[AVAudioSessionInterruptionTypeKey] as? UInt
            guard raw == AVAudioSession.InterruptionType.began.rawValue else { return }
            MainActor.assumeIsolated { self?.hush() }
        }
    }

    static var installed: [VoiceOption] {
        AVSpeechSynthesisVoice.speechVoices().map { voice in
            VoiceOption(id: voice.identifier, name: voice.name, language: voice.language,
                        quality: voice.quality == .premium ? .premium : voice.quality == .enhanced ? .enhanced : .standard,
                        novelty: voice.voiceTraits.contains(.isNoveltyVoice))
        }
    }

    func say(_ text: String) {
        let session = AVAudioSession.sharedInstance()
        try? session.setCategory(.playback, mode: .spokenAudio, options: [.duckOthers])
        try? session.setActive(true)
        let utterance = AVSpeechUtterance(string: text)
        utterance.voice = VoiceRanking.best(Self.installed, locale: .current).flatMap { AVSpeechSynthesisVoice(identifier: $0.id) }
        synthesizer.speak(utterance)
    }

    func hush() {
        synthesizer.stopSpeaking(at: .immediate)
        done()
    }

    private func done() {
        guard !synthesizer.isSpeaking else { return }
        try? AVAudioSession.sharedInstance().setActive(false, options: .notifyOthersOnDeactivation)
        finished?()
    }

    nonisolated func speechSynthesizer(_ synthesizer: AVSpeechSynthesizer, didFinish utterance: AVSpeechUtterance) {
        Task { @MainActor in self.done() }
    }

    nonisolated func speechSynthesizer(_ synthesizer: AVSpeechSynthesizer, didCancel utterance: AVSpeechUtterance) {
        Task { @MainActor in self.done() }
    }
}
