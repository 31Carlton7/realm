#if DEBUG
import Foundation
import RealmKit

/// `-demo 1`: the app with a made-up Mac, for screenshots on CI. Nothing is paired, nothing reaches the
/// network and nothing is read from or written to the keychain; Home is the fixture below, as the v4
/// mockups draw it.
enum Demo {
    static var on: Bool { UserDefaults.standard.bool(forKey: "demo") }

    @MainActor
    static func stage(_ model: AppModel) {
        model.store.pairedMac = PairedMac(macId: "demo-mac", macName: "MacBook Pro", relay: URL(string: "wss://relay.invalid")!,
                                          macKey: Data(count: 32), phoneId: "demo-phone", windowId: "demo", pairedAt: Date())
        model.store.showHome(home)
        model.store.connection = .connected(ConnectedMac(name: "MacBook Pro", server: "demo", handshake: .zero, connect: .zero))
        model.work.stageDemo(teammates: teammates)
        model.work.stageDemo(computers: computers)
        if UserDefaults.standard.bool(forKey: "demoMacTheme") {
            ThemeStore.shared.receive(gruvbox)
        } else {
            ThemeStore.shared.forgetMacTheme()
        }
        if UserDefaults.standard.bool(forKey: "demoSettings") { model.settingsShown = true }
        // The receipts' to-do list, as `session.todos` sends it: Today says how far it has got.
        model.store.beginOpening(receipts.id)
        model.store.finishOpening(OpenedSession(session: receipts, rows: [], hasMore: false, todos: receiptTodos))
        if let tab = UserDefaults.standard.string(forKey: "demoTab").flatMap(MainTab.init(rawValue:)) { model.tab = tab }
        // The phone plans session made a report and a PDF, which its turn and its info sheet list.
        model.store.beginOpening(plans.id)
        model.store.finishOpening(OpenedSession(session: plans, rows: plansRows, hasMore: false))
        model.work.stageDemo(info: SessionInfo(runsOn: nil, usage: nil, files: plansFiles), for: plans.id)
        if UserDefaults.standard.string(forKey: "demoSession") == plans.id { model.path = [.session(plans.id)] }
        if UserDefaults.standard.bool(forKey: "demoComputers") { model.path = [.computers] }
        switch UserDefaults.standard.string(forKey: "demoVoice") {
        case "1":
            model.path = [.session(plans.id)]
            model.voiceAsk = .session(plans.id)
        case "today": model.voiceAsk = .newChat
        default: break
        }
        UserDefaults.standard.set("hotel prices\nreceipts December", forKey: RecentSearches.key)
        if searchWords != nil { model.todaySearching = true }
        model.stageDemo(request: TranscriptRow.Request(requestId: "r-hotels", tool: "Bash", title: "Send emails",
                                                       summary: "python3 mail.py --to hotels.csv --ask rates",
                                                       command: "python3 mail.py --to hotels.csv --ask rates", state: .pending, questions: nil),
                        in: hotels.id)
        model.stageDemo(request: TranscriptRow.Request(requestId: "r-price", tool: "AskUserQuestion", title: "Price per night",
                                                       summary: "", state: .pending, questions: [priceQuestion]),
                        in: price.id)
    }

    /// `-demoMacTheme 1`: the Mac wears Gruvbox, light and dark, as `theme.get` sends it.
    static let gruvbox = MacTheme(
        light: MacTheme.Face(name: "gruvbox", label: "Gruvbox", tokens: [
            "--page": "#f6ecc0", "--canvas": "#fbf1c7", "--prompter-ground": "#fffbd2",
            "--fill-1": "#3c38360a", "--fill-3": "#3c38361a", "--line": "#3c383614", "--line-strong": "#3c383624",
            "--ink": "#3c3836", "--ink-2": "#696563", "--ink-3": "#7b7775",
            "--accent": "#076678", "--accent-ink": "#035e6e", "--accent-tint": "#ebf3f5", "--on-accent": "#ffffff",
            "--accent-fill": "#076678", "--danger-fill": "#9d0006", "--on-danger": "#ffffff", "--yellow": "#8b5f00", "--red": "#9d0006",
        ]),
        dark: MacTheme.Face(name: "gruvbox", label: "Gruvbox", tokens: [
            "--page": "#282828", "--canvas": "#2d2d2d", "--prompter-ground": "#363435",
            "--fill-1": "#ebdbb20d", "--fill-3": "#ebdbb21f", "--line": "#ebdbb214", "--line-strong": "#ebdbb229",
            "--ink": "#ebdbb2", "--ink-2": "#b0a17a", "--ink-3": "#7f714b",
            "--accent": "#83a598", "--accent-ink": "#a4bab1", "--accent-tint": "#83a59826", "--on-accent": "#ffffff",
            "--accent-fill": "#55766a", "--danger-fill": "#d9210d", "--on-danger": "#ffffff", "--yellow": "#d4a000", "--red": "#fb4934",
        ]))

    /// `-demoSearch <words>`: Home opens with search showing those words.
    static var searchWords: String? { on ? UserDefaults.standard.string(forKey: "demoSearch") : nil }

    /// `-demoVoice 1`: the phone plans session opens with voice mode listening, these words heard so far;
    /// `-demoVoice today`: Today's mic, starting a new chat.
    static var voiceWords: [Heard]? {
        guard on, UserDefaults.standard.string(forKey: "demoVoice") != nil else { return nil }
        return [Heard(text: "Find me a plan with more data for under $30.", final: true),
                Heard(text: "And check which ones include hotspot", final: false)]
    }

    /// `-demoInfo 1`, with `-demoSession`: the session opens with its info sheet up.
    static var showsInfo: Bool { on && UserDefaults.standard.bool(forKey: "demoInfo") }

    static let priceQuestion = Question(question: "Price per night for the hotel?", header: "Price", multiSelect: false,
                                        options: [QuestionOption(label: "Under €120", description: nil),
                                                  QuestionOption(label: "€120 to €200", description: nil),
                                                  QuestionOption(label: "Any", description: nil)])

    static let teammates = [
        Teammate(id: "planner", spaceId: "trip", name: "Trip planner", handle: "planner", brief: "Plans trips: Lisbon, Porto",
                 lead: true, chatId: "flights"),
        Teammate(id: "money", spaceId: "money", name: "Money helper", handle: "money", brief: "Keeps receipts and bills in order",
                 lead: true, chatId: "receipts"),
    ]

    private static let now = Date().timeIntervalSince1970 * 1000
    private static func minutesAgo(_ minutes: Double) -> Millis { now - minutes * 60_000 }

    private static func row(_ id: String, _ title: String, space: Space.ID, _ spaceName: String, status: SessionStatus = .idle,
                            unread: Bool = false, minutes: Double, doing: String? = nil, branch: String? = nil) -> SessionRow {
        SessionRow(id: id, title: title, spaceId: space, spaceName: spaceName, agent: "claude", model: nil, status: status,
                   needsYou: status == .waiting, unread: unread, updatedAt: minutesAgo(minutes), doing: doing, branch: branch)
    }

    static let hotels = row("hotels", "Okay to email 3 hotels?", space: "trip", "Trip planner", status: .waiting, minutes: 4)
    static let price = row("price", "Price per night for the hotel?", space: "trip", "Trip planner", status: .waiting, minutes: 9)
    static let receipts = row("receipts", "Sorting December receipts", space: "money", "Money helper", status: .running, minutes: 1,
                                doing: "Reading receipt-32.pdf")
    static let flights = row("flights", "Comparing flights to Lisbon", space: "trip", "Trip planner", status: .running, minutes: 2,
                               doing: "Editing lisbon-flights.md", branch: "lisbon-trip")
    static let letter = row("letter", "Your cover letter is ready", space: "writer", "Writer", unread: true, minutes: 40)
    static let plans = row("plans", "3 phone plans under $30", space: "money", "Money helper", unread: true, minutes: 90)
    static let notes = row("notes", "Notes from Monday's call", space: "writer", "Writer", minutes: 60 * 30)

    static let plansRows = [
        TranscriptRow(key: "u:1", seq: 1, content: .user(text: "Find me phone plans under $30 a month and write it up"), spoken: true),
        TranscriptRow(key: "m:a1", seq: 2, content: .assistant(text: "I found 3 plans under $30 with at least 15 GB. The report compares them side by side, and the PDF is the same thing to print or send.", streaming: false)),
        TranscriptRow(key: "m:7", seq: 3, content: .notice(text: "Made 2 files: report.md, phone-plans.pdf"),
                      madeFiles: [MadeFile(path: "/Users/demo/Money/report.md", size: 4_200), MadeFile(path: "/Users/demo/Money/phone-plans.pdf", size: 182_000)]),
    ]

    static let plansFiles = [
        SessionFile(path: "/Users/demo/Money/report.md", name: "report.md", size: 4_200, sent: false, at: minutesAgo(90)),
        SessionFile(path: "/Users/demo/Money/phone-plans.pdf", name: "phone-plans.pdf", size: 182_000, sent: false, at: minutesAgo(90)),
        SessionFile(path: "/Users/demo/Money/current-bill.png", name: "current-bill.png", size: 96_000, sent: true, at: minutesAgo(95)),
    ]

    static let receiptTodos = (1...48).map {
        TodoItem(content: "File receipt \($0)", status: $0 <= 31 ? .completed : $0 == 32 ? .inProgress : .pending)
    }

    /// `-demoComputers 1` opens them: the Mac and a Linux box on, as Home counts, and a Google Cloud
    /// computer paused.
    static let computers = [
        Computer(id: "local", name: "This Mac", kind: "mac", mark: "apple", line: "MacBook Pro · M4 Max", on: true,
                 sessions: [Computer.Session(id: receipts.id, title: receipts.title, spaceName: receipts.spaceName, status: .running)]),
        Computer(id: "h-linux", name: "build-box", kind: "existing", driver: "A computer you have", mark: "linux",
                 line: "A computer you have · Running", on: true,
                 sessions: [Computer.Session(id: flights.id, title: flights.title, spaceName: flights.spaceName, status: .running)]),
        Computer(id: "h-gcp", name: "gcp-small", kind: "gcp", driver: "Google Cloud", mark: "googleCloud",
                 line: "Google Cloud · us-central1 · Paused, starts on send", on: false),
    ]

    static let spaces = [
        Space(id: "trip", name: "Trip planner", icon: "emoji:✈️", color: "#3b82f6", sessions: [hotels, price, flights], more: 0, emoji: "✈️"),
        Space(id: "money", name: "Money helper", icon: "emoji:🧾", color: "#10b981", sessions: [receipts, plans], more: 0, emoji: "🧾"),
        Space(id: "writer", name: "Writer", icon: "emoji:✍️", color: "#f59e0b", sessions: [letter, notes], more: 0, emoji: "✍️"),
    ]

    static let home = Home(mac: MacInfo(name: "MacBook Pro"), needsYou: [hotels, price], spaces: spaces,
                           recent: [receipts, flights, hotels, price, letter, plans, notes], computersOn: 2)
}

/// Hears `Demo.voiceWords` and nothing else, granted at once: no microphone, nothing asked of iOS.
@MainActor
final class DemoHearing: Hearing {
    func access() async -> VoiceAccess { .granted }

    func begin(heard: @escaping @MainActor (Heard) -> Void, ended: @escaping @MainActor ((any Error)?) -> Void) async throws {
        for words in Demo.voiceWords ?? [] { heard(words) }
    }

    func stop() {}
}
#endif
