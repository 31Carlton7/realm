@preconcurrency import AVFoundation
@preconcurrency import Speech

/// The phone's own recogniser: SpeechAnalyzer where this iPhone has its model for the language, as the
/// desktop's voice mode uses, else SFSpeechRecognizer held to the device. The microphone's sound never
/// leaves the phone; only the words go to the Mac, as a message.
@MainActor
final class DeviceHearing: Hearing {
    private let engine = AVAudioEngine()
    private var analyzer: SpeechAnalyzer?
    private var input: AsyncStream<AnalyzerInput>.Continuation?
    private var results: Task<Void, Never>?
    private var request: SFSpeechAudioBufferRecognitionRequest?
    private var recognition: SFSpeechRecognitionTask?
    private var interruptions: (any NSObjectProtocol)?
    /// Bumped on every begin and stop. A begin still waiting (on the first-use model download, say) when
    /// Stop comes must not start the microphone after it.
    private var turn = 0
    private let findLocale: () async -> Locale?

    /// `findLocale` stands in for the look for SpeechAnalyzer's language, for a test that holds begin there.
    init(findLocale: @escaping () async -> Locale? = { await DeviceHearing.analyzerLocale() }) {
        self.findLocale = findLocale
    }

    var micIsOn: Bool { engine.isRunning }

    func access() async -> VoiceAccess {
        guard await AVAudioApplication.requestRecordPermission() else { return .microphoneRefused }
        guard await Self.speechAuthorization() == .authorized else { return .speechRefused }
        if await Self.analyzerLocale() != nil { return .granted }
        return SFSpeechRecognizer()?.supportsOnDeviceRecognition == true ? .granted : .unavailable
    }

    func begin(heard: @escaping @MainActor (Heard) -> Void, ended: @escaping @MainActor ((any Error)?) -> Void) async throws {
        release()
        turn += 1
        let mine = turn
        let session = AVAudioSession.sharedInstance()
        // Play and record, so other audio ducks under the listening rather than stopping.
        try session.setCategory(.playAndRecord, mode: .measurement, options: [.duckOthers, .defaultToSpeaker])
        try session.setActive(true)
        watchInterruptions(ended)
        let locale = await findLocale()
        try still(mine)
        if let locale {
            try await beginAnalyzer(locale, heard: heard, ended: ended, turn: mine)
        } else {
            try beginRecognizer(heard: heard, ended: ended)
        }
    }

    func stop() {
        turn += 1
        release()
        if let interruptions { NotificationCenter.default.removeObserver(interruptions) }
        interruptions = nil
        try? AVAudioSession.sharedInstance().setActive(false, options: .notifyOthersOnDeactivation)
    }

    private func still(_ mine: Int) throws {
        if turn != mine { throw CancellationError() }
    }

    /// Lets go of the microphone and the recogniser, keeping the audio session.
    private func release() {
        engine.inputNode.removeTap(onBus: 0)
        engine.stop()
        input?.finish()
        input = nil
        if let analyzer { Task { await analyzer.cancelAndFinishNow() } }
        analyzer = nil
        results?.cancel()
        results = nil
        request?.endAudio()
        request = nil
        recognition?.cancel()
        recognition = nil
    }

    private func beginAnalyzer(_ locale: Locale, heard: @escaping @MainActor (Heard) -> Void,
                               ended: @escaping @MainActor ((any Error)?) -> Void, turn mine: Int) async throws {
        let transcriber = SpeechTranscriber(locale: locale, transcriptionOptions: [], reportingOptions: [.volatileResults], attributeOptions: [])
        // The first time only: iOS fetches this language's model from Apple.
        if let install = try await AssetInventory.assetInstallationRequest(supporting: [transcriber]) {
            try still(mine)
            try await install.downloadAndInstall()
        }
        let format = await SpeechAnalyzer.bestAvailableAudioFormat(compatibleWith: [transcriber])
        try still(mine)
        let analyzer = SpeechAnalyzer(modules: [transcriber])
        let (stream, input) = AsyncStream<AnalyzerInput>.makeStream()
        let source = engine.inputNode.outputFormat(forBus: 0)
        Self.tap(engine.inputNode, format: source, feed: AudioFeed(from: source, to: format) { input.yield(AnalyzerInput(buffer: $0)) })
        engine.prepare()
        try engine.start()
        self.analyzer = analyzer
        self.input = input
        try await analyzer.start(inputSequence: stream)
        try still(mine)
        // The analyzer's results run until its input ends: a pause settles a stretch and listening goes on.
        results = Task {
            do {
                for try await result in transcriber.results {
                    heard(Heard(text: String(result.text.characters), final: result.isFinal))
                }
                ended(nil)
            } catch {
                ended(error)
            }
        }
    }

    private func beginRecognizer(heard: @escaping @MainActor (Heard) -> Void, ended: @escaping @MainActor ((any Error)?) -> Void) throws {
        guard let recognizer = SFSpeechRecognizer(), recognizer.supportsOnDeviceRecognition else { throw HearingUnavailable() }
        let request = SFSpeechAudioBufferRecognitionRequest()
        request.requiresOnDeviceRecognition = true
        request.shouldReportPartialResults = true
        request.addsPunctuation = true
        let source = engine.inputNode.outputFormat(forBus: 0)
        Self.tap(engine.inputNode, format: source, feed: AudioFeed(from: source, to: nil) { request.append($0) })
        engine.prepare()
        try engine.start()
        self.request = request
        recognition = Self.recognise(recognizer, request) { words, error in
            Task { @MainActor in
                if let words { heard(words) }
                // A stretch the recogniser closed, for a pause or "no speech", is the end of one stretch
                // and the next begins; only another failure ends listening.
                if let words, words.final { ended(nil) } else if let error { ended(Self.quiet(error) ? nil : error) }
            }
        }
    }

    private func watchInterruptions(_ ended: @escaping @MainActor ((any Error)?) -> Void) {
        guard interruptions == nil else { return }
        interruptions = NotificationCenter.default.addObserver(forName: AVAudioSession.interruptionNotification, object: nil, queue: .main) { note in
            let raw = note.userInfo?[AVAudioSessionInterruptionTypeKey] as? UInt
            guard raw == AVAudioSession.InterruptionType.began.rawValue else { return }
            MainActor.assumeIsolated { ended(HearingInterrupted()) }
        }
    }

    // Nonisolated, so the closures the audio and speech threads call are not the main actor's.

    nonisolated private static func tap(_ node: AVAudioInputNode, format: AVAudioFormat, feed: AudioFeed) {
        node.installTap(onBus: 0, bufferSize: 4096, format: format) { buffer, _ in feed.take(buffer) }
    }

    nonisolated private static func recognise(_ recognizer: SFSpeechRecognizer, _ request: SFSpeechAudioBufferRecognitionRequest,
                                              report: @escaping @Sendable (Heard?, (any Error)?) -> Void) -> SFSpeechRecognitionTask {
        recognizer.recognitionTask(with: request) { result, error in
            report(result.map { Heard(text: $0.bestTranscription.formattedString, final: $0.isFinal) }, error)
        }
    }

    nonisolated private static func speechAuthorization() async -> SFSpeechRecognizerAuthorizationStatus {
        let now = SFSpeechRecognizer.authorizationStatus()
        guard now == .notDetermined else { return now }
        return await withCheckedContinuation { done in
            SFSpeechRecognizer.requestAuthorization { done.resume(returning: $0) }
        }
    }

    /// The phone's language where SpeechAnalyzer has a model for it, else US English as the desktop
    /// falls back to; nil where it has neither.
    nonisolated static func analyzerLocale() async -> Locale? {
        let supported = await SpeechTranscriber.supportedLocales.map { $0.identifier(.bcp47) }
        return [Locale.current, Locale(identifier: "en-US")].first { supported.contains($0.identifier(.bcp47)) }
    }

    /// "No speech detected" and a cancelled request: the recogniser's ways of closing a quiet stretch.
    nonisolated private static func quiet(_ error: any Error) -> Bool {
        let error = error as NSError
        return error.domain == "kAFAssistantErrorDomain" && [203, 216, 301, 1110].contains(error.code)
    }
}

struct HearingUnavailable: LocalizedError {
    var errorDescription: String? { "This iPhone can’t hear speech on the phone itself." }
}

/// The microphone's buffers in the format the recogniser takes, converted on the audio thread.
final class AudioFeed: @unchecked Sendable {
    private let converter: AVAudioConverter?
    private let target: AVAudioFormat?
    private let deliver: @Sendable (AVAudioPCMBuffer) -> Void

    init(from source: AVAudioFormat, to target: AVAudioFormat?, deliver: @escaping @Sendable (AVAudioPCMBuffer) -> Void) {
        self.target = target
        converter = target.flatMap { $0 == source ? nil : AVAudioConverter(from: source, to: $0) }
        self.deliver = deliver
    }

    func take(_ buffer: AVAudioPCMBuffer) {
        guard let converter, let target else {
            deliver(buffer)
            return
        }
        let frames = AVAudioFrameCount(Double(buffer.frameLength) * target.sampleRate / buffer.format.sampleRate) + 1
        guard let converted = AVAudioPCMBuffer(pcmFormat: target, frameCapacity: frames) else { return }
        var given = false
        converter.convert(to: converted, error: nil) { _, status in
            if given {
                status.pointee = .noDataNow
                return nil
            }
            given = true
            status.pointee = .haveData
            return buffer
        }
        deliver(converted)
    }
}
