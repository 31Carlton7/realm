import Foundation
import RealmKit
import Testing
@testable import Realm

/// A recogniser the test speaks through: it hands back the closures each stretch was begun with.
@MainActor
final class FakeHearing: Hearing {
    var answer = VoiceAccess.granted
    private(set) var asked = 0
    private(set) var begun = 0
    private(set) var stopped = 0
    private var heard: (@MainActor (Heard) -> Void)?
    private var ended: (@MainActor ((any Error)?) -> Void)?

    func access() async -> VoiceAccess {
        asked += 1
        return answer
    }

    func begin(heard: @escaping @MainActor (Heard) -> Void, ended: @escaping @MainActor ((any Error)?) -> Void) async throws {
        begun += 1
        self.heard = heard
        self.ended = ended
    }

    func stop() { stopped += 1 }

    func say(_ text: String, final: Bool = false) { heard?(Heard(text: text, final: final)) }
    /// The recogniser closes its stretch on its own, as it does after a pause.
    func pause() { ended?(nil) }
    func interrupt() { ended?(HearingInterrupted()) }
}

@MainActor
final class FakeSaying: Saying {
    var finished: (@MainActor () -> Void)?
    private(set) var said: [String] = []
    private(set) var hushed = 0

    func say(_ text: String) { said.append(text) }
    func hush() { hushed += 1 }
}

@MainActor
struct DeviceHearingTests {
    /// Stop while begin still waits (on the first-use model download, say) leaves the mic off.
    @Test func stopWhileStartingKeepsTheMicOff() async throws {
        let (held, release) = AsyncStream<Void>.makeStream()
        let (waiting, entered) = AsyncStream<Void>.makeStream()
        let hearing = DeviceHearing(findLocale: {
            entered.yield()
            for await _ in held { break }
            return nil
        })
        let begin = Task { try await hearing.begin(heard: { _ in }, ended: { _ in }) }
        for await _ in waiting { break }
        hearing.stop()
        release.yield()
        await #expect(throws: CancellationError.self) { try await begin.value }
        #expect(!hearing.micIsOn)
    }
}

@MainActor
struct ListeningTests {
    @Test func startsListeningAndShowsTheWordsAsTheyAreHeard() async {
        let hearing = FakeHearing()
        let listening = Listening(hearing: hearing)
        await listening.start()
        #expect(listening.state == .listening)
        #expect(hearing.asked == 1 && hearing.begun == 1)
        hearing.say("find me")
        #expect(listening.words == "find me")
        hearing.say("find me a plan")
        #expect(listening.live == "find me a plan" && listening.settled.isEmpty)
        hearing.say("Find me a plan.", final: true)
        hearing.say("with data")
        #expect(listening.settled == ["Find me a plan."])
        #expect(listening.words == "Find me a plan. with data")
    }

    @Test func silenceNeverStopsIt() async {
        let hearing = FakeHearing()
        let listening = Listening(hearing: hearing)
        await listening.start()
        hearing.say("call the hotel")
        // THE MUTANT: a stretch the recogniser closes after a pause ends listening, or loses its words.
        hearing.pause()
        await listening.restarting?.value
        #expect(listening.state == .listening)
        #expect(hearing.begun == 2)
        #expect(hearing.stopped == 0)
        hearing.say("and ask for a late checkout")
        #expect(listening.words == "call the hotel and ask for a late checkout")
        hearing.pause()
        await listening.restarting?.value
        #expect(hearing.begun == 3 && listening.state == .listening)
    }

    @Test func stopKeepsTheWordsAndListenGoesOn() async {
        let hearing = FakeHearing()
        let listening = Listening(hearing: hearing)
        await listening.start()
        hearing.say("plan the trip")
        listening.stop()
        #expect(listening.state == .stopped && hearing.stopped == 1)
        #expect(listening.words == "plan the trip")
        // Words from a stretch already stopped change nothing.
        hearing.say("late words")
        #expect(listening.words == "plan the trip")
        await listening.start()
        #expect(hearing.asked == 2 && listening.state == .listening)
        hearing.say("to Lisbon")
        #expect(listening.words == "plan the trip to Lisbon")
    }

    @Test func anInterruptionStopsItAsStopDoes() async {
        let hearing = FakeHearing()
        let listening = Listening(hearing: hearing)
        await listening.start()
        hearing.say("book it")
        hearing.interrupt()
        #expect(listening.state == .stopped)
        #expect(listening.words == "book it")
        #expect(hearing.begun == 1)
    }

    @Test func sendHandsOverTheWordsOnceAndCancelDropsThem() async {
        let hearing = FakeHearing()
        let listening = Listening(hearing: hearing)
        await listening.start()
        hearing.say("What changed today?", final: true)
        hearing.say("in the billing queue")
        #expect(listening.send() == "What changed today? in the billing queue")
        #expect(listening.state == .idle && listening.words.isEmpty)
        #expect(listening.send() == nil)
        await listening.start()
        hearing.say("never mind")
        listening.cancel()
        #expect(listening.words.isEmpty && listening.state == .idle)
    }

    @Test func aRefusalShowsItsLineAndTheWayToSettings() async {
        let refusals: [(VoiceAccess, Bool)] = [(.microphoneRefused, true), (.speechRefused, true), (.unavailable, false)]
        for (answer, settings) in refusals {
            let hearing = FakeHearing()
            hearing.answer = answer
            let listening = Listening(hearing: hearing)
            await listening.start()
            #expect(listening.state == .refused(answer))
            #expect(hearing.begun == 0)
            #expect(answer.refusal?.opensSettings == settings)
            #expect(answer.refusal?.line.isEmpty == false)
        }
        #expect(VoiceAccess.granted.refusal == nil)
    }

    @Test func sendingMakesATurnMarkedSpokenAndTypedStaysTyped() {
        // A session this phone holds no row for: nothing goes on the Lock Screen.
        let model = AppModel()
        model.said("What changed today?", for: .session("s1"))
        model.send("typed", to: "s1")
        let sent = model.store.outbox.items.filter { $0.sessionId == "s1" }
        #expect(sent.map(\.payload) == [.message(text: "What changed today?"), .message(text: "typed")])
        #expect(sent.map(\.spoken) == [true, false])
        for item in sent { model.discard(item) }
    }
}

@MainActor
struct SpeakingTests {
    private func voice(_ id: String, _ name: String, _ language: String = "en-US", _ quality: VoiceOption.Quality = .standard,
                       novelty: Bool = false) -> VoiceOption {
        VoiceOption(id: id, name: name, language: language, quality: quality, novelty: novelty)
    }

    @Test func picksPremiumThenSiriThenEnhancedThenAppleVoices() {
        let voices = [
            voice("com.apple.speech.synthesis.voice.Albert", "Albert"),
            voice("com.apple.voice.compact.en-US.Samantha", "Samantha"),
            voice("com.apple.voice.enhanced.en-US.Evan", "Evan", "en-US", .enhanced),
            voice("com.apple.ttsbundle.siri_Nicky_en-US_compact", "Nicky"),
            voice("com.apple.voice.premium.en-US.Zoe", "Zoe", "en-US", .premium),
            voice("com.apple.voice.premium.fr-FR.Amelie", "Amélie", "fr-FR", .premium),
            voice("com.apple.speech.synthesis.voice.Bubbles", "Bubbles", novelty: true),
        ]
        let us = Locale(identifier: "en_US")
        #expect(VoiceRanking.ordered(voices, locale: us).map(\.name) == ["Zoe", "Nicky", "Evan", "Samantha", "Albert"])
        #expect(VoiceRanking.best(voices.filter { $0.quality != .premium }, locale: us)?.name == "Nicky")
        #expect(VoiceRanking.best(voices.filter { $0.quality == .standard && !$0.id.contains("siri") && !$0.novelty }, locale: us)?.name == "Samantha")
        #expect(VoiceRanking.best(voices, locale: Locale(identifier: "fr_FR"))?.name == "Amélie")
    }

    @Test func theRegionComesFirstWithinARank() {
        let voices = [voice("com.apple.voice.enhanced.en-GB.Daniel", "Daniel", "en-GB", .enhanced),
                      voice("com.apple.voice.enhanced.en-US.Evan", "Evan", "en-US", .enhanced)]
        #expect(VoiceRanking.best(voices, locale: Locale(identifier: "en_US"))?.name == "Evan")
        #expect(VoiceRanking.best(voices, locale: Locale(identifier: "en_GB"))?.name == "Daniel")
    }

    private func reply(_ key: String, seq: Int, _ text: String, streaming: Bool = false) -> TranscriptRow {
        TranscriptRow(key: key, seq: seq, content: .assistant(text: text, streaming: streaming))
    }

    @Test func readsRepliesToSpokenWordsOnlyWhenTheSwitchIsOn() throws {
        let defaults = try #require(UserDefaults(suiteName: "VoiceTests.\(UUID().uuidString)"))
        let saying = FakeSaying()
        let reader = ReplyReader(saying: saying, defaults: defaults)
        // Off, as it starts: nothing is read.
        reader.expect("s1", after: 4)
        reader.received([reply("m:1", seq: 5, "Three plans.")], in: "s1")
        #expect(saying.said.isEmpty && !reader.speaking)

        defaults.set(true, forKey: ReplyReader.key)
        reader.expect("s1", after: 4)
        reader.received([reply("m:0", seq: 3, "An older reply."), reply("m:1", seq: 5, "Writing", streaming: true)], in: "s1")
        #expect(saying.said.isEmpty, "neither a reply from before the words nor one still being written")
        reader.received([reply("m:1", seq: 5, "Three plans **under $30**.")], in: "s1")
        reader.received([reply("m:1", seq: 5, "Three plans **under $30**.")], in: "s1")
        #expect(saying.said == ["Three plans under $30."])
        #expect(reader.speaking)
        // Another session's reply, and one after a typed message, are not read.
        reader.received([reply("m:9", seq: 9, "Elsewhere.")], in: "s2")
        reader.forget("s1")
        reader.received([reply("m:2", seq: 7, "To the typed one.")], in: "s1")
        #expect(saying.said == ["Three plans under $30."])
        // Turning the switch off stops what is being read.
        reader.hush()
        #expect(saying.hushed == 1 && !reader.speaking)
    }

    @Test func readsWordsNotMarkdownAndLeavesCodeInTheChat() {
        #expect(SpokenText.from("## Plans\n\n- **Mint**: $15, see [the site](https://mint.example)\n- `Visible`: $25")
            == "Plans Mint: $15, see the site Visible: $25")
        #expect(SpokenText.from("Run this:\n\n```sh\npnpm test\n```") == "Run this: The code is in the chat.")
        #expect(SpokenText.from("```swift\nlet a = 1\n```") == "The code is in the chat.")
    }
}
