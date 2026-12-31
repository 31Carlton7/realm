#if DEBUG
import Foundation
import RealmKit
import UIKit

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
        // `-demoTabCycle 1`: the tabs picked in turn, near and far, for a recording of the lens between them.
        if UserDefaults.standard.bool(forKey: "demoTabCycle") {
            Task {
                try? await Task.sleep(for: .seconds(3))
                for tab: MainTab in [.spaces, .team, .files, .home, .team, .home] {
                    model.tab = tab
                    try? await Task.sleep(for: .seconds(1.5))
                }
            }
        }
        // The phone plans session made a report and a PDF, which its turn and its info sheet list.
        model.store.beginOpening(plans.id)
        model.store.finishOpening(OpenedSession(session: plans, rows: plansRows + (showsFiles ? plansLaterRows : []), hasMore: false))
        model.work.stageDemo(info: SessionInfo(runsOn: nil, usage: nil, files: (showsFiles ? plansLaterFiles : []) + plansFiles), for: plans.id)
        if showsFiles { stageFiles(model) }
        // The Lisbon flights chat is long enough that its first turns sit under the bar.
        model.store.beginOpening(flights.id)
        // `-demoToolPicture 1`: the agent took a screenshot of the airline's page, which its tool row shows;
        // `-demoToolPicture before`: the same row as a Mac before tool pictures sends it, without one.
        let toolPicture = UserDefaults.standard.string(forKey: "demoToolPicture")
        let shotRows = toolPicture == "before" ? flightsShotRows.map(\.withoutToolMedia) : flightsShotRows
        model.store.finishOpening(OpenedSession(session: flights, rows: toolPicture == nil ? flightsRows : flightsRows + shotRows, hasMore: false))
        if toolPicture != nil {
            model.stageDemo(picture: flightsShot(), path: flightsShotPath, in: flights.id)
            model.path = [.session(flights.id)]
        }
        if let id = UserDefaults.standard.string(forKey: "demoSession"), [plans.id, flights.id].contains(id) { model.path = [.session(id)] }
        if UserDefaults.standard.bool(forKey: "demoComputers") { model.path = [.computers] }
        // `-demoAgentView 1`: a reply with a view the agent wrote; `-demoAgentView full` opens it full screen.
        model.store.beginOpening(budget.id)
        model.store.finishOpening(OpenedSession(session: budget, rows: budgetRows, hasMore: false))
        if UserDefaults.standard.string(forKey: "demoAgentView") != nil { model.path = [.session(budget.id)] }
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

    /// `-demoScrolled 1`: Home's list opens at its foot, so the rows above it sit under the bar.
    static var scrolled: Bool { on && UserDefaults.standard.bool(forKey: "demoScrolled") }

    /// `-demoVoice 1`: the phone plans session opens with voice mode listening, these words heard so far;
    /// `-demoVoice today`: Today's mic, starting a new chat.
    static var voiceWords: [Heard]? {
        guard on, UserDefaults.standard.string(forKey: "demoVoice") != nil else { return nil }
        return [Heard(text: "Find me a plan with more data for under $30.", final: true),
                Heard(text: "And check which ones include hotspot", final: false)]
    }

    /// `-demoFiles 1`: the phone plans session's later turn too, which changed the budget and charted it,
    /// open on what its agent made and changed; `-demoFiles report` opens the report from there.
    static var showsFiles: Bool { on && UserDefaults.standard.string(forKey: "demoFiles") != nil }
    /// `-demoFiles changed`: open at the foot, on the changed files.
    static var filesScrolled: Bool { on && UserDefaults.standard.string(forKey: "demoFiles") == "changed" }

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
        Teammate(id: "writer", spaceId: "writer", name: "Writer", handle: "writer", brief: "Drafts letters and notes",
                 lead: true, chatId: "letter"),
        Teammate(id: "chef", spaceId: "trip", name: "Meal planner", handle: "chef", brief: "Plans the week's dinners",
                 lead: true, chatId: nil),
        Teammate(id: "fit", spaceId: "trip", name: "Coach", handle: "coach", brief: "Keeps the training plan",
                 lead: true, chatId: nil),
        Teammate(id: "garden", spaceId: "writer", name: "Gardener", handle: "garden", brief: "Watches the watering schedule",
                 lead: true, chatId: nil),
        Teammate(id: "taxes", spaceId: "money", name: "Tax helper", handle: "taxes", brief: "Collects what the accountant asks for",
                 lead: true, chatId: nil),
    ]

    /// The Library's newest files on each shelf, three a shelf, so Files has enough to scroll.
    static let libraryShelves: [LibraryShelf: ShelfHead] = {
        func file(_ name: String, _ origin: String, _ ago: Double, _ kind: String, _ mime: String) -> LibraryFile {
            LibraryFile(id: name, path: "/demo/\(name)", name: name, origin: origin, at: minutesAgo(ago), sessionId: nil,
                        sessionTitle: "3 phone plans under $30", spaceId: "money", kind: kind, mime: mime)
        }
        func head(_ files: [LibraryFile]) -> ShelfHead { ShelfHead(LibraryPage(entries: files, next: nil)) }
        return [
            .made: head([file("phone-plans.pdf", "output", 90, "pdf", "application/pdf"),
                                   file("report.md", "output", 95, "text", "text/markdown"),
                                   file("lisbon-flights.md", "output", 130, "text", "text/markdown")]),
            .attached: head([file("receipt-32.pdf", "upload", 300, "pdf", "application/pdf"),
                                       file("receipt-31.pdf", "upload", 310, "pdf", "application/pdf"),
                                       file("bill-december.pdf", "upload", 400, "pdf", "application/pdf")]),
            .added: head([file("hotels.csv", "added", 700, "text", "text/csv"),
                                   file("budget.xlsx", "added", 800, "text", "application/vnd.ms-excel"),
                                   file("notes.txt", "added", 900, "text", "text/plain")]),
        ]
    }()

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

    static let budget = row("budget", "Lisbon trip budget", space: "trip", "Trip planner", minutes: 12)

    /// `-demoAgentView full`: the view opens full screen.
    static var agentViewFull: Bool { on && UserDefaults.standard.string(forKey: "demoAgentView") == "full" }

    static let budgetView = #"""
    <style>
    .row { display: flex; justify-content: space-between; padding: 7px 0; border-bottom: 1px solid var(--line); }
    .total { display: flex; justify-content: space-between; font-size: 17px; font-weight: 600; margin-top: 10px; }
    .muted { color: var(--text-2); }
    input[type=range] { width: 100%; margin: 6px 0 10px; }
    </style>
    <h2>Lisbon, spring</h2>
    <label class="muted" for="nights">Nights: <b id="n"></b></label>
    <input id="nights" type="range" min="1" max="10" value="4">
    <div class="row"><span>Hotel, €135 a night</span><span id="hotel"></span></div>
    <div class="row"><span>Flights</span><span>€240</span></div>
    <div class="row"><span>Food, €45 a day</span><span id="food"></span></div>
    <div class="total"><span>Total</span><span id="total"></span></div>
    <script>
    const nights = document.getElementById("nights");
    const eur = (n) => "€" + n.toLocaleString("en");
    function draw() {
      const k = +nights.value;
      document.getElementById("n").textContent = k;
      document.getElementById("hotel").textContent = eur(k * 135);
      document.getElementById("food").textContent = eur(k * 45);
      document.getElementById("total").textContent = eur(k * 180 + 240);
    }
    nights.addEventListener("input", draw);
    draw();
    </script>
    """#

    static let budgetRows = [
        TranscriptRow(key: "u:1", seq: 1, content: .user(text: "How much would 4 nights in Lisbon cost? Let me try other lengths")),
        TranscriptRow(key: "m:b1", seq: 2, content: .assistant(text: "Here is the trip with the hotel and flights I found. Move the slider to try other lengths.\n\n```realm-view title=\"Lisbon trip budget\"\n\(budgetView)\n```\n\nThe flights are the same price for any length up to 10 nights.", streaming: false)),
    ]

    /// The page the Mac would hand the phone for a view, made here: the demo has no Mac. The same policy
    /// with a nonce of its own, and in place of the Mac's script a short one that tells the height and
    /// takes the theme, so the picture is the phone's frame, head and rules around a page like the Mac's.
    static func agentViewPage(_ source: String, theme: AgentViewTheme) -> AgentViewPage {
        let nonce = "demo0nonce0000000000"
        let vars = theme.variables.map { "\($0.key): \($0.value);" }.joined(separator: " ")
        let css = """
        :root { \(vars) } html, body { margin: 0; background: var(--bg); color: var(--text); font: 13px/1.45 var(--font), system-ui, sans-serif; }
        body { padding: 12px; } h2 { font-size: 15px; font-weight: 600; margin: 0 0 8px; }
        input[type=range] { accent-color: var(--accent); }
        """
        let script = """
        (() => { const root = document.documentElement;
          const tell = (loaded) => parent.postMessage(loaded ? { type: "realm-view:height", height: Math.ceil(root.getBoundingClientRect().height), loaded: true }
            : { type: "realm-view:height", height: Math.ceil(root.getBoundingClientRect().height) }, "*");
          new ResizeObserver(() => tell(false)).observe(root); addEventListener("load", () => tell(true));
          addEventListener("message", (e) => { const m = e.data; if (e.source !== parent || !m || m.type !== "realm-view:theme") return;
            for (const [k, v] of Object.entries(m.variables)) root.style.setProperty(k, v); }); })();
        """
        let body = source.replacingOccurrences(of: "<script>", with: "<script nonce=\"\(nonce)\">")
        let html = "<!doctype html><html data-mode=\"\(theme.mode)\"><head><meta charset=\"utf-8\"><style>\(css)</style>"
            + "<script nonce=\"\(nonce)\">\(script)</script></head><body>\(body)</body></html>"
        let csp = ["default-src 'none'", "script-src 'nonce-\(nonce)'", "script-src-elem 'nonce-\(nonce)'", "script-src-attr 'unsafe-inline'",
                   "style-src 'unsafe-inline'", "img-src data:", "font-src data:", "media-src data:", "connect-src 'none'", "frame-src 'none'",
                   "child-src 'none'", "worker-src 'none'", "object-src 'none'", "base-uri 'none'", "form-action 'none'", "sandbox allow-scripts"]
            .joined(separator: "; ")
        return AgentViewPage(html: html, csp: csp, kept: false)
    }

    static let plansRows = [
        TranscriptRow(key: "u:1", seq: 1, content: .user(text: "Find me phone plans under $30 a month and write it up"), spoken: true),
        TranscriptRow(key: "m:a1", seq: 2, content: .assistant(text: "I found 3 plans under $30 with at least 15 GB. The report compares them side by side, and the PDF is the same thing to print or send.", streaming: false)),
        TranscriptRow(key: "m:7", seq: 3, content: .notice(text: "Made 2 files: report.md, phone-plans.pdf"),
                      madeFiles: [MadeFile(path: "/Users/demo/Money/report.md", size: 4_200), MadeFile(path: "/Users/demo/Money/phone-plans.pdf", size: 182_000)]),
    ]

    static let flightsRows = [
        TranscriptRow(key: "u:1", seq: 1, content: .user(text: "Find me flights to Lisbon in April, under €300 return")),
        TranscriptRow(key: "m:f1", seq: 2, content: .assistant(text: "I looked at direct flights and ones with one stop, leaving any day from the 10th to the 20th of April.\n\n- **TAP Air Portugal**, direct, €284 return, 7h 10m each way\n- **Iberia**, one stop in Madrid, €241 return, 9h 35m\n- **Air France**, one stop in Paris, €266 return, 10h 5m\n\nTAP is the only direct one under €300. Leaving on a Tuesday saves about €40 on each of them.", streaming: false)),
        TranscriptRow(key: "u:2", seq: 3, content: .user(text: "Let's go direct. Which days are cheapest?")),
        TranscriptRow(key: "m:f2", seq: 4, content: .assistant(text: "On TAP the cheapest pair is out Tuesday the 14th and back Tuesday the 21st, at €262. Out on the 15th and back on the 22nd is €271. Every weekend departure is over €300.\n\nI'm writing them into lisbon-flights.md with the times, so you can compare them with the hotel dates.", streaming: false)),
        TranscriptRow(key: "u:3", seq: 5, content: .user(text: "Perfect, put the 14th first and add the baggage price")),
        TranscriptRow(key: "m:f3", seq: 6, content: .assistant(text: "Done. The 14th is first, and a checked bag is €35 each way on TAP, so €332 return with a bag. The file has both prices.", streaming: false)),
    ]

    static let flightsShotPath = "/Users/demo/Realm/tool-images/flights/toolu_shot-0.png"

    static let flightsShotRows = [
        TranscriptRow(key: "u:4", seq: 7, content: .user(text: "Show me the TAP page for the 14th")),
        TranscriptRow(key: "t:toolu_shot", seq: 8, content: .tool(name: "mcp__realm__realm-browser__browser_screenshot", summary: "mcp__realm__realm-browser__browser_screenshot",
                                                                     state: .done, detail: "[image]"),
                      toolMedia: [ToolPicture(path: flightsShotPath, mime: "image/png")]),
        TranscriptRow(key: "m:f4", seq: 9, content: .assistant(text: "That's the fare page for Tuesday the 14th: €131 each way, so €262 return before the bag.", streaming: false)),
    ]

    /// The airline's fare page as a browser screenshot would show it.
    static func flightsShot() -> UIImage {
        let size = CGSize(width: 1024, height: 640)
        return UIGraphicsImageRenderer(size: size, format: { let f = UIGraphicsImageRendererFormat(); f.scale = 1; return f }()).image { context in
            UIColor.white.setFill()
            context.fill(CGRect(origin: .zero, size: size))
            UIColor(red: 0.0, green: 0.42, blue: 0.27, alpha: 1).setFill()
            context.fill(CGRect(x: 0, y: 0, width: size.width, height: 84))
            func text(_ string: String, _ x: CGFloat, _ y: CGFloat, _ font: UIFont, _ color: UIColor) {
                (string as NSString).draw(at: CGPoint(x: x, y: y), withAttributes: [.font: font, .foregroundColor: color])
            }
            text("TAP Air Portugal", 40, 24, .systemFont(ofSize: 30, weight: .bold), .white)
            text("Lisbon (LIS)  ·  Tue 14 April", 40, 120, .systemFont(ofSize: 34, weight: .semibold), .black)
            let fares = [("07:05 → 10:15", "Direct · 7h 10m", "€131"), ("12:40 → 15:50", "Direct · 7h 10m", "€149"), ("18:20 → 21:30", "Direct · 7h 10m", "€176")]
            for (i, fare) in fares.enumerated() {
                let y = 200 + CGFloat(i) * 130
                UIColor(white: 0.95, alpha: 1).setFill()
                UIBezierPath(roundedRect: CGRect(x: 40, y: y, width: size.width - 80, height: 110), cornerRadius: 16).fill()
                text(fare.0, 72, y + 22, .systemFont(ofSize: 30, weight: .semibold), .black)
                text(fare.1, 72, y + 64, .systemFont(ofSize: 22), .darkGray)
                text(fare.2, size.width - 190, y + 34, .systemFont(ofSize: 36, weight: .bold), UIColor(red: 0.0, green: 0.42, blue: 0.27, alpha: 1))
            }
        }
    }

    static let plansFiles = [
        SessionFile(path: "/Users/demo/Money/report.md", name: "report.md", size: 4_200, sent: false, at: minutesAgo(90)),
        SessionFile(path: "/Users/demo/Money/phone-plans.pdf", name: "phone-plans.pdf", size: 182_000, sent: false, at: minutesAgo(90)),
        SessionFile(path: "/Users/demo/Money/current-bill.png", name: "current-bill.png", size: 96_000, sent: true, at: minutesAgo(95)),
    ]

    static let plansLaterRows = [
        TranscriptRow(key: "c:cp-plans-1", seq: 4, content: .notice(text: "Changed 3 files: report.md, phone-plans.pdf, budget.csv"),
                      checkpointId: "cp-plans-1"),
        TranscriptRow(key: "u:2", seq: 5, content: .user(text: "Put the Mint plan in my budget and chart what I'd save")),
        TranscriptRow(key: "m:a2", seq: 6, content: .assistant(text: "Done. The budget has Mint at $15 a month in place of the current $45, and the chart shows $360 saved over the year. I noted the carriers' fine print as well.", streaming: false)),
        TranscriptRow(key: "m:8", seq: 7, content: .notice(text: "Made 1 file: savings.png"),
                      madeFiles: [MadeFile(path: "/Users/demo/Money/savings.png", size: 48_000)]),
        TranscriptRow(key: "c:cp-plans-2", seq: 8, content: .notice(text: "Changed 3 files: budget.csv, savings.png, notes/carriers.md"),
                      checkpointId: "cp-plans-2"),
    ]

    static let plansLaterFiles = [
        SessionFile(path: "/Users/demo/Money/savings.png", name: "savings.png", size: 48_000, sent: false, at: minutesAgo(20)),
        SessionFile(path: "/Users/demo/Money/budget.csv", name: "budget.csv", size: 1_900, sent: false, at: minutesAgo(20)),
    ]

    static let plansChanges = [
        TurnChanges(checkpointId: "cp-plans-1", files: [
            ChangedFile(path: "report.md", oldPath: nil, status: "added", additions: 48, deletions: 0),
            ChangedFile(path: "phone-plans.pdf", oldPath: nil, status: "added", additions: nil, deletions: nil),
            ChangedFile(path: "budget.csv", oldPath: nil, status: "modified", additions: 3, deletions: 1),
        ], totalFiles: 3),
        TurnChanges(checkpointId: "cp-plans-2", files: [
            ChangedFile(path: "budget.csv", oldPath: nil, status: "modified", additions: 4, deletions: 2),
            ChangedFile(path: "savings.png", oldPath: nil, status: "added", additions: nil, deletions: nil),
            ChangedFile(path: "notes/carriers.md", oldPath: nil, status: "modified", additions: 12, deletions: 3),
        ], totalFiles: 3),
    ]

    static let report = """
    # Phone plans under $30

    Three plans with at least 15 GB a month, all on the same towers you use now.

    | Plan | Price | Data | Hotspot |
    | --- | --- | --- | --- |
    | Mint Unlimited | $15 | 35 GB | 10 GB |
    | Visible | $25 | Unlimited | 5 Mbps |
    | US Mobile | $25 | 30 GB | Yes |

    ## Pick

    **Mint** is the cheapest by $10 a month if you pay for a year up front. Your current plan is $45, so it saves $360 a year.

    ## Fine print

    - Mint's price is for 12 months paid at once; month to month it is $30.
    - Visible slows hotspot to 5 Mbps.
    """

    static let budgetCSV = """
    month,item,amount
    jan,rent,1450
    jan,phone,15
    jan,groceries,320
    jan,transport,96
    jan,streaming,23
    feb,rent,1450
    feb,phone,15
    feb,groceries,298
    feb,transport,96
    feb,streaming,23
    """

    /// The files the plans session made, as `session.file` would preview them, the PDF whole for its first page.
    @MainActor
    private static func stageFiles(_ model: AppModel) {
        for changes in plansChanges { model.stageDemo(changes: changes) }
        let preview = { (path: String, mime: String, body: [String: Any]) -> FilePreview in
            let json: [String: Any] = ["path": path, "name": (path as NSString).lastPathComponent, "size": 4_200, "mime": mime, "preview": body]
            return try! JSONDecoder().decode(FilePreview.self, from: JSONSerialization.data(withJSONObject: json))
        }
        model.stageDemo(preview: preview("/Users/demo/Money/report.md", "text/markdown", ["kind": "text", "text": report, "truncated": false]), in: plans.id)
        model.stageDemo(preview: preview("/Users/demo/Money/budget.csv", "text/csv", ["kind": "text", "text": budgetCSV, "truncated": false]), in: plans.id)
        model.stageDemo(preview: preview("/Users/demo/Money/savings.png", "image/jpeg",
                                         ["kind": "image", "mime": "image/jpeg", "data": savingsChart().base64EncodedString()]), in: plans.id)
        model.stageDemo(preview: preview("/Users/demo/Money/phone-plans.pdf", "application/pdf", ["kind": "none", "reason": "Open it to see it."]),
                        whole: plansPDF(), in: plans.id)
        model.path = [.session(plans.id), .sessionFiles(plans.id)]
        if UserDefaults.standard.string(forKey: "demoFiles") == "report" {
            model.path.append(.document(DocumentRef(source: .session(plans.id), file: MadeFile(path: "/Users/demo/Money/report.md", size: 4_200))))
        }
    }

    /// A year's savings, month by month, as the turn charted them.
    private static func savingsChart() -> Data {
        let size = CGSize(width: 640, height: 640)
        return UIGraphicsImageRenderer(size: size).jpegData(withCompressionQuality: 0.8) { context in
            UIColor(red: 0.97, green: 0.97, blue: 0.95, alpha: 1).setFill()
            context.fill(CGRect(origin: .zero, size: size))
            let title = NSAttributedString(string: "Saved with Mint", attributes: [.font: UIFont.boldSystemFont(ofSize: 40), .foregroundColor: UIColor.darkGray])
            title.draw(at: CGPoint(x: 48, y: 48))
            for month in 0..<12 {
                let height = CGFloat(month + 1) * 34
                let bar = CGRect(x: 48 + CGFloat(month) * 46, y: 580 - height, width: 32, height: height)
                UIColor(red: 0.16, green: 0.55, blue: 0.38, alpha: 1).setFill()
                UIBezierPath(roundedRect: bar, cornerRadius: 6).fill()
            }
        }
    }

    /// The report as a printed page.
    private static func plansPDF() -> Data {
        let page = CGRect(x: 0, y: 0, width: 612, height: 792)
        return UIGraphicsPDFRenderer(bounds: page).pdfData { context in
            context.beginPage()
            UIColor.white.setFill()
            context.fill(page)
            NSAttributedString(string: "Phone plans under $30", attributes: [.font: UIFont.boldSystemFont(ofSize: 34)]).draw(at: CGPoint(x: 56, y: 64))
            let rows = [("Mint Unlimited", "$15"), ("Visible", "$25"), ("US Mobile", "$25")]
            for (i, row) in rows.enumerated() {
                let y = 150 + CGFloat(i) * 64
                UIColor(white: i.isMultiple(of: 2) ? 0.94 : 0.98, alpha: 1).setFill()
                context.fill(CGRect(x: 56, y: y, width: 500, height: 56))
                NSAttributedString(string: row.0, attributes: [.font: UIFont.systemFont(ofSize: 24)]).draw(at: CGPoint(x: 72, y: y + 14))
                NSAttributedString(string: row.1, attributes: [.font: UIFont.boldSystemFont(ofSize: 24)]).draw(at: CGPoint(x: 460, y: y + 14))
            }
            for line in 0..<9 {
                UIColor(white: 0.85, alpha: 1).setFill()
                context.fill(CGRect(x: 56, y: 380 + CGFloat(line) * 30, width: line == 8 ? 280 : 500, height: 12))
            }
        }
    }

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

private extension TranscriptRow {
    var withoutToolMedia: TranscriptRow { TranscriptRow(key: key, seq: seq, content: content) }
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
