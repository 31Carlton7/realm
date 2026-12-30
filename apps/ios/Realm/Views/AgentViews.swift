import RealmKit
import RealmMarkdown
import SwiftUI
import UIKit
import WebKit

// A view the agent wrote in its reply (```realm-view), drawn on the phone as the desktop draws it: the
// Mac makes the page under its fixed policy (`contracts/agent-views.ts`), and the phone frames it in a web
// view with no network, no storage, no way out of the page and a bridge that hears two things, the page's
// height and the state it keeps. Realm's head above it says the agent made it, so nothing drawn inside can
// pass for the app's own card.

/// The reply a view is in: what it is kept under on the Mac.
struct AgentViewMessage: Equatable {
    let sessionId: String
    let messageId: String

    /// An assistant row's message, by the row's key (`m:<message id>`, as the Mac makes it).
    init?(sessionId: String, rowKey: String) {
        guard rowKey.hasPrefix("m:"), rowKey.count > 2 else { return nil }
        self.sessionId = sessionId
        messageId = String(rowKey.dropFirst(2))
    }
}

extension EnvironmentValues {
    @Entry var agentViewMessage: AgentViewMessage? = nil
}

/// A view in a reply: Realm's head, then the page at the height it asks for, capped, with Show all.
struct AgentViewCard: View {
    let view: AgentViewBlock
    @Environment(AppModel.self) private var model
    @Environment(\.agentViewMessage) private var message
    @Environment(\.colorScheme) private var colorScheme
    @Environment(\.proseGround) private var ground
    @State private var phase: AgentViewPhase = .loading
    /// The height the page last asked for, which outlives its web view: drawn again, it takes the same room.
    @State private var asked: CGFloat?
    @State private var expanded = false
    @State private var fullScreen = false
    @State private var kept = false
    @State private var attempt = 0
    @State private var saver = AgentViewSaver()

    static let first: CGFloat = 160
    static let least: CGFloat = 48
    static let compact: CGFloat = 400
    static let expandedMax: CGFloat = 800

    private var height: CGFloat {
        min(max(asked ?? Self.first, Self.least), expanded ? Self.expandedMax : Self.compact)
    }

    var body: some View {
        Group {
            if case .code(let reason) = phase {
                CodeBlockView(language: AgentViews.fence, text: view.source, reason: "Not drawn — \(reason)")
            } else {
                VStack(alignment: .leading, spacing: 0) {
                    AgentViewHead(view: view, kept: kept, opens: phase.page != nil, onStartOver: startOver, onFullScreen: { fullScreen = true })
                    stage
                    if !fullScreen, phase.page != nil, let asked, asked > Self.compact {
                        Button(expanded ? "Show less" : "Show all") { expanded.toggle() }
                            .font(.footnote.weight(.semibold))
                            .foregroundStyle(Theme.accentText)
                            .frame(maxWidth: .infinity, minHeight: 44)
                    }
                }
                .frame(maxWidth: .infinity, alignment: .leading)
                .background(ground.panel)
                .clipShape(RoundedRectangle(cornerRadius: Radius.card, style: .continuous))
                .accessibilityElement(children: .contain)
                .accessibilityLabel("View the agent made: \(view.title)")
            }
        }
        .task(id: LoadKey(attempt: attempt, fullScreen: fullScreen, connected: model.isConnected, viewId: message.map { view.id(messageId: $0.messageId) })) {
            guard !fullScreen else { return }
            phase = .loading
            let loaded = await AgentViewLoader.load(view, in: message, api: model.api, connected: model.isConnected, saver: saver,
                                                    theme: AgentViewThemes.theme(colorScheme, in: ground))
            guard !Task.isCancelled else { return }
            phase = loaded
            if let page = loaded.page { kept = page.kept }
        }
        .onAppear {
            saver.onSaved = { kept = true }
            #if DEBUG
            if Demo.agentViewFull { fullScreen = true }
            #endif
        }
        .fullScreenCover(isPresented: $fullScreen) {
            AgentViewFullScreen(view: view, message: message, saver: saver, kept: $kept)
        }
    }

    @ViewBuilder
    private var stage: some View {
        if fullScreen {
            AgentViewNote(text: "Showing full screen")
        } else {
            switch phase {
            case .ready(let page, let rules):
                AgentWebView(page: page, rules: rules, full: false, theme: AgentViewThemes.theme(colorScheme, in: ground), scrolls: (asked ?? 0) > height,
                             onHeight: { asked = $0 }, onState: { saver.push($0) }, onLeft: { phase = .left }, onStopped: { phase = .stopped })
                    .frame(height: height)
                    // The page's own 12 points and these 4 start its words on the head's 16.
                    .padding(.horizontal, Spacing.four)
            case .left:
                AgentViewNote(text: "This view tried to open another page, so Realm stopped it.", again: { attempt += 1 })
            case .stopped:
                AgentViewNote(text: "This view stopped.", again: { attempt += 1 })
            case .loading, .code:
                Text("Drawing \(view.title)…")
                    .font(.footnote)
                    .foregroundStyle(Theme.tertiary)
                    .frame(maxWidth: .infinity, minHeight: height)
            }
        }
    }

    private func startOver() {
        guard let message else { return }
        let viewId = view.id(messageId: message.messageId)
        let api = model.api
        phase = .loading
        Task {
            // What was waiting goes first, so no save of the old page lands after the clear.
            await saver.drop()
            if (try? await api?.clearAgentView(id: message.sessionId, viewId: viewId)) != nil { kept = false }
            attempt += 1
        }
    }

    private struct LoadKey: Equatable {
        let attempt: Int
        let fullScreen: Bool
        let connected: Bool
        let viewId: String?
    }
}

/// The phone's answer to the desktop's tab: the view alone, the whole screen, under the same rules. Only
/// one copy runs; the reply says where it went.
private struct AgentViewFullScreen: View {
    let view: AgentViewBlock
    let message: AgentViewMessage?
    let saver: AgentViewSaver
    @Binding var kept: Bool
    @Environment(AppModel.self) private var model
    @Environment(\.colorScheme) private var colorScheme
    @Environment(\.dismiss) private var dismiss
    @State private var phase: AgentViewPhase = .loading
    @State private var attempt = 0

    var body: some View {
        NavigationStack {
            Group {
                switch phase {
                case .ready(let page, let rules):
                    AgentWebView(page: page, rules: rules, full: true, theme: AgentViewThemes.theme(colorScheme), scrolls: true,
                                 onHeight: { _ in }, onState: { saver.push($0) }, onLeft: { phase = .left }, onStopped: { phase = .stopped })
                        .ignoresSafeArea(edges: .bottom)
                case .left:
                    AgentViewNote(text: "This view tried to open another page, so Realm stopped it.", again: { attempt += 1 })
                case .stopped:
                    AgentViewNote(text: "This view stopped.", again: { attempt += 1 })
                case .code(let reason):
                    AgentViewNote(text: "Not drawn — \(reason)")
                case .loading:
                    AgentViewNote(text: "Drawing \(view.title)…")
                }
            }
            .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .top)
            .background(Ground.transcript)
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .principal) {
                    VStack(spacing: 0) {
                        Text(view.title)
                            .font(.subheadline.weight(.semibold))
                            .foregroundStyle(Theme.label)
                            .lineLimit(1)
                        Text("Made by the agent")
                            .font(.footnote)
                            .foregroundStyle(Theme.tertiary)
                    }
                    .accessibilityElement(children: .combine)
                }
                ToolbarItem(placement: .topBarLeading) {
                    Button("Close", hugeicon: "close") { dismiss() }
                }
            }
        }
        .task(id: attempt) {
            phase = .loading
            let loaded = await AgentViewLoader.load(view, in: message, api: model.api, connected: model.isConnected, saver: saver,
                                                    theme: AgentViewThemes.theme(colorScheme))
            guard !Task.isCancelled else { return }
            phase = loaded
            if let page = loaded.page { kept = page.kept }
        }
    }
}

/// Realm's head over a view: what it is called, that the agent made it, and the view's actions.
private struct AgentViewHead: View {
    let view: AgentViewBlock
    let kept: Bool
    let opens: Bool
    let onStartOver: () -> Void
    let onFullScreen: () -> Void
    @State private var copied = false

    var body: some View {
        HStack(alignment: .center, spacing: Spacing.eight) {
            // At the height of the head's two lines, as a row's mark stands beside its title and subtitle.
            Hugeicon("browser", .body)
                .foregroundStyle(Theme.secondary)
            VStack(alignment: .leading, spacing: 2) {
                Text(view.title)
                    .font(.footnote.weight(.semibold))
                    .foregroundStyle(Theme.label)
                    .lineLimit(2)
                HStack(spacing: 6) {
                    Text("Made by the agent")
                        .foregroundStyle(Theme.secondary)
                    if kept {
                        Button("Start over", action: onStartOver)
                            .foregroundStyle(Theme.accentText)
                            .buttonStyle(.plain)
                    }
                }
                .font(.footnote)
            }
            Spacer(minLength: 0)
            if opens {
                Button(action: onFullScreen) {
                    Hugeicon("layout", .body)
                        .foregroundStyle(Theme.label)
                        .touchTarget()
                }
                .buttonStyle(.plain)
                .accessibilityLabel("Open full screen")
            }
            Button {
                UIPasteboard.general.string = view.source
                copied = true
            } label: {
                Hugeicon(copied ? "check" : "copy", .body)
                    .foregroundStyle(Theme.label)
                    .touchTarget()
            }
            .buttonStyle(.plain)
            .accessibilityLabel(copied ? "Copied" : "Copy its code")
            .sensoryFeedback(.impact(weight: .light), trigger: copied) { _, new in new }
            .task(id: copied) {
                guard copied else { return }
                try? await Task.sleep(for: .seconds(2))
                copied = false
            }
        }
        .padding(.leading, Spacing.sixteen)
        .padding(.trailing, 2)
        .padding(.vertical, Spacing.two)
    }
}

/// A line in the view's place, and Show it again where there is something to show.
private struct AgentViewNote: View {
    let text: String
    var again: (() -> Void)?

    var body: some View {
        HStack(alignment: .firstTextBaseline, spacing: Spacing.eight) {
            Text(text)
                .font(.footnote)
                .foregroundStyle(Theme.secondary)
                .fixedSize(horizontal: false, vertical: true)
            Spacer(minLength: 0)
            if let again {
                Button("Show it again", action: again)
                    .font(.footnote.weight(.semibold))
                    .foregroundStyle(Theme.accentText)
                    .buttonStyle(.plain)
            }
        }
        .padding(Spacing.sixteen)
    }
}

enum AgentViewPhase {
    case loading
    case ready(AgentViewPage, WKContentRuleList)
    /// Not drawn: the code is shown, with why.
    case code(String)
    case left
    case stopped

    var page: AgentViewPage? {
        if case .ready(let page, _) = self { return page }
        return nil
    }
}

/// Asks the Mac for a view's page, and gets the rules it is drawn under ready. Anything short of both is
/// the view's code with the reason, never a page drawn under less.
@MainActor
enum AgentViewLoader {
    static func load(_ view: AgentViewBlock, in message: AgentViewMessage?, api: MobileAPI?, connected: Bool, saver: AgentViewSaver,
                     theme: AgentViewTheme) async -> AgentViewPhase {
        guard let rules = await AgentViewPolicy.rules() else { return .code("this iPhone could not shut the view off from the network") }
        #if DEBUG
        if Demo.on { return .ready(Demo.agentViewPage(view.source, theme: theme), rules) }
        #endif
        guard let message else { return .code("it is drawn only in a session's reply") }
        guard let api, connected else { return .code("connect to your Mac to draw it") }
        let viewId = view.id(messageId: message.messageId)
        saver.send = { state in
            (try? await api.saveAgentView(id: message.sessionId, viewId: viewId, title: view.title, source: view.source, state: state)) == true
        }
        // A page is served with the last change in it.
        await saver.settled()
        do {
            return .ready(try await api.agentView(id: message.sessionId, viewId: viewId, source: view.source, theme: theme), rules)
        } catch ChannelError.rpc(let refusal) where refusal.code == "METHOD_NOT_FOUND" {
            return .code("the Realm on your Mac is older than this view")
        } catch {
            return .code(AppModel.describe(error))
        }
    }
}

/// Writes a view's state through `send`, the newest alone, one write at a time and in order. The web view's
/// bridge already holds it to the desktop's pace (at most one each half second, the last always).
@MainActor
final class AgentViewSaver {
    var send: (@MainActor (JSONValue) async -> Bool)?
    var onSaved: () -> Void = {}
    private var waiting: JSONValue?
    private var writing: Task<Void, Never>?

    func push(_ state: JSONValue) {
        waiting = state
        guard writing == nil else { return }
        writing = Task {
            while let next = waiting {
                waiting = nil
                if await send?(next) == true { onSaved() }
            }
            writing = nil
        }
    }

    /// Once what is waiting has been written.
    func settled() async {
        await writing?.value
    }

    /// Forgets what is waiting, and gives the write already under way.
    func drop() async {
        waiting = nil
        await writing?.value
    }
}

/// The theme a view starts in, and is told again on a change: the phone's colours under the view's names.
/// In a reply, the page's ground is the colour the card's head shows, so the head and the page are one.
enum AgentViewThemes {
    static func theme(_ scheme: ColorScheme, in card: ProseGround? = nil) -> AgentViewTheme {
        let traits = UITraitCollection(userInterfaceStyle: scheme == .dark ? .dark : .light)
        func role(_ role: ThemeRole) -> String { css(ThemeStore.color(role, traits: traits)) }
        let ground = card.map { css(shown($0, traits: traits)) } ?? role(.background)
        return AgentViewTheme(mode: scheme == .dark ? "dark" : "light", variables: [
            "--bg": ground, "--surface": role(.surface), "--surface-2": role(.pressed),
            "--text": role(.label), "--text-2": role(.secondary), "--text-3": role(.tertiary), "--line": role(.separator),
            "--accent": role(.accent), "--accent-text": role(.accentText), "--on-accent": role(.onAccentFill),
            "--red": role(.destructive), "--green": css((UIColor(named: "Green") ?? .clear).resolvedColor(with: traits)), "--orange": role(.needsYou),
            "--font": "-apple-system, system-ui, sans-serif", "--mono": "ui-monospace, Menlo, monospace",
        ])
    }

    /// A card's panel as it shows on the screen: the panels are see-through, so each is laid over what it
    /// stands on, down to the transcript's ground. The page is drawn over the card's own panel, and only an
    /// opaque colour comes out the same as the head beside it.
    static func shown(_ card: ProseGround, traits: UITraitCollection) -> UIColor {
        let panels = card == .card ? [Fill.card, Fill.well] : [Fill.card]
        return panels.reduce(UIColor(Ground.transcript).resolvedColor(with: traits)) { under, panel in
            var top = (red: CGFloat(0), green: CGFloat(0), blue: CGFloat(0), alpha: CGFloat(0))
            var below = top
            UIColor(panel).resolvedColor(with: traits).getRed(&top.red, green: &top.green, blue: &top.blue, alpha: &top.alpha)
            under.getRed(&below.red, green: &below.green, blue: &below.blue, alpha: &below.alpha)
            func mix(_ a: CGFloat, _ b: CGFloat) -> CGFloat { a * top.alpha + b * (1 - top.alpha) }
            return UIColor(red: mix(top.red, below.red), green: mix(top.green, below.green), blue: mix(top.blue, below.blue), alpha: 1)
        }
    }

    /// `rgb(r g b / a)`, which holds nothing the Mac drops from a value.
    static func css(_ color: UIColor) -> String {
        var red: CGFloat = 0, green: CGFloat = 0, blue: CGFloat = 0, alpha: CGFloat = 0
        color.getRed(&red, green: &green, blue: &blue, alpha: &alpha)
        func byte(_ channel: CGFloat) -> Int { Int((min(1, max(0, channel)) * 255).rounded()) }
        return "rgb(\(byte(red)) \(byte(green)) \(byte(blue)) / \(String(format: "%.3f", min(1, max(0, alpha)))))"
    }
}

// MARK: The web view

/// The page in a web view held to the desktop's rules or stricter: served once from a scheme of its own
/// under the Mac's CSP, sandboxed to scripts, with every other load blocked by a content rule, nothing
/// kept, no way to another page, and the two bridge messages read in a world the page cannot reach.
struct AgentWebView: UIViewRepresentable {
    let page: AgentViewPage
    let rules: WKContentRuleList
    let full: Bool
    let theme: AgentViewTheme
    let scrolls: Bool
    let onHeight: (CGFloat) -> Void
    let onState: (JSONValue) -> Void
    let onLeft: () -> Void
    let onStopped: () -> Void

    func makeCoordinator() -> AgentViewCoordinator {
        AgentViewCoordinator(self)
    }

    func makeUIView(context: Context) -> WKWebView {
        build(context.coordinator)
    }

    /// The web view, loading the page, with `coordinator` as its delegate.
    func build(_ coordinator: AgentViewCoordinator) -> WKWebView {
        let address = AgentViewPolicy.address()
        coordinator.address = address
        let document = AgentViewPolicy.document(html: page.html, csp: page.csp)
        let web = WKWebView(frame: .zero, configuration: AgentViewPolicy.configuration(
            rules: rules, served: AgentViewServer(address: address, html: document ?? "", csp: page.csp), bridge: AgentViewBridgeHandler(coordinator)))
        web.navigationDelegate = coordinator
        web.uiDelegate = coordinator
        web.isOpaque = false
        web.backgroundColor = .clear
        web.scrollView.backgroundColor = .clear
        web.scrollView.isScrollEnabled = full || scrolls
        web.scrollView.bounces = full
        web.scrollView.contentInsetAdjustmentBehavior = full ? .automatic : .never
        web.allowsLinkPreview = false
        web.allowsBackForwardNavigationGestures = false
        web.isInspectable = false
        coordinator.web = web
        coordinator.told = theme
        // A page Realm could not put its policy into is not drawn at all.
        if document != nil {
            web.load(URLRequest(url: address))
        } else {
            Task { coordinator.parent.onStopped() }
        }
        return web
    }

    func updateUIView(_ web: WKWebView, context: Context) {
        context.coordinator.parent = self
        web.scrollView.isScrollEnabled = full || scrolls
        context.coordinator.tell(theme)
    }

    static func dismantleUIView(_ web: WKWebView, coordinator: AgentViewCoordinator) {
        // The state the bridge holds back for its half second is written before the view goes.
        web.evaluateJavaScript("globalThis.realmViewFlush?.()", in: nil, in: AgentViewPolicy.bridgeWorld) { _ in
            web.configuration.userContentController.removeAllScriptMessageHandlers()
            web.stopLoading()
        }
        web.navigationDelegate = nil
        web.uiDelegate = nil
    }
}

@MainActor
final class AgentViewCoordinator: NSObject, WKNavigationDelegate, WKUIDelegate {
    var parent: AgentWebView
    weak var web: WKWebView?
    var address: URL?
    var told: AgentViewTheme?
    private var started = false
    private var gone = false

    init(_ parent: AgentWebView) {
        self.parent = parent
    }

    /// A theme change reaches the page as the desktop's theme message, posted in the page's own world.
    func tell(_ theme: AgentViewTheme) {
        guard theme != told, let web else { return }
        told = theme
        let message: [String: Any] = ["type": "realm-view:theme", "mode": theme.mode, "variables": theme.variables]
        web.callAsyncJavaScript("window.postMessage(message, \"*\")", arguments: ["message": message], in: nil, in: .page) { _ in }
    }

    func heard(_ message: AgentViewBridge.Message) {
        guard !gone else { return }
        switch message {
        case .height(let height): parent.onHeight(height)
        case .state(let state): parent.onState(state)
        }
    }

    /// The page's own document, once; a place in it; nothing else, in any frame. A second load means the
    /// view tried to leave, and it is taken away.
    func webView(_ webView: WKWebView, decidePolicyFor action: WKNavigationAction) async -> WKNavigationActionPolicy {
        guard action.targetFrame?.isMainFrame == true, let address, let url = action.request.url else { return .cancel }
        if !started, url == address {
            started = true
            return .allow
        }
        if started, url.fragment != nil, AgentViewPolicy.sameDocument(url, address) { return .allow }
        leave { $0.onLeft() }
        return .cancel
    }

    func webViewWebContentProcessDidTerminate(_ webView: WKWebView) {
        leave { $0.onStopped() }
    }

    func webView(_ webView: WKWebView, createWebViewWith configuration: WKWebViewConfiguration, for action: WKNavigationAction,
                 windowFeatures: WKWindowFeatures) -> WKWebView? {
        nil
    }

    func webView(_ webView: WKWebView, runJavaScriptAlertPanelWithMessage message: String, initiatedByFrame frame: WKFrameInfo) async {}

    func webView(_ webView: WKWebView, runJavaScriptConfirmPanelWithMessage message: String, initiatedByFrame frame: WKFrameInfo) async -> Bool {
        false
    }

    func webView(_ webView: WKWebView, runJavaScriptTextInputPanelWithPrompt prompt: String, defaultText: String?,
                 initiatedByFrame frame: WKFrameInfo) async -> String? {
        nil
    }

    func webView(_ webView: WKWebView, requestMediaCapturePermissionFor origin: WKSecurityOrigin, initiatedByFrame frame: WKFrameInfo,
                 type: WKMediaCaptureType) async -> WKPermissionDecision {
        .deny
    }

    private func leave(_ tell: (AgentWebView) -> Void) {
        guard !gone else { return }
        gone = true
        tell(parent)
    }
}

/// The bridge's one door into the app, open only to Realm's own world in the view's top frame. The
/// coordinator is held weakly: the content controller keeps its handlers for as long as the web view lives.
@MainActor
final class AgentViewBridgeHandler: NSObject, @preconcurrency WKScriptMessageHandler {
    private weak var coordinator: AgentViewCoordinator?

    init(_ coordinator: AgentViewCoordinator) {
        self.coordinator = coordinator
    }

    func userContentController(_ controller: WKUserContentController, didReceive message: WKScriptMessage) {
        guard message.world == AgentViewPolicy.bridgeWorld, message.frameInfo.isMainFrame,
              let heard = AgentViewBridge.read(message.body) else { return }
        coordinator?.heard(heard)
    }
}

/// Serves the view's one document, once, under the Mac's policy as a header. Every other request to the
/// scheme, and the same one again, fails.
@MainActor
final class AgentViewServer: NSObject, @preconcurrency WKURLSchemeHandler {
    private let address: URL
    private let html: String
    private let csp: String
    private var served = false

    init(address: URL, html: String, csp: String) {
        self.address = address
        self.html = html
        self.csp = csp
    }

    func webView(_ webView: WKWebView, start task: any WKURLSchemeTask) {
        guard !served, task.request.url == address, !html.isEmpty,
              let response = HTTPURLResponse(url: address, statusCode: 200, httpVersion: "HTTP/1.1", headerFields: [
                  "Content-Type": "text/html; charset=utf-8",
                  "Content-Security-Policy": csp,
                  "Referrer-Policy": "no-referrer",
                  "Cache-Control": "no-store",
                  "X-Content-Type-Options": "nosniff",
              ]) else {
            task.didFailWithError(URLError(.resourceUnavailable))
            return
        }
        served = true
        task.didReceive(response)
        task.didReceive(Data(html.utf8))
        task.didFinish()
    }

    func webView(_ webView: WKWebView, stop task: any WKURLSchemeTask) {}
}

/// The rules every view is drawn under, in one place.
enum AgentViewPolicy {
    static let scheme = "realm-view"
    @MainActor static let bridgeWorld = WKContentWorld.world(name: "realm-view-bridge")

    /// A fresh address for one page: a host of its own on a scheme only this app serves.
    static func address() -> URL {
        URL(string: "\(scheme)://view/\(UUID().uuidString)")!
    }

    static func sameDocument(_ url: URL, _ address: URL) -> Bool {
        var a = URLComponents(url: url, resolvingAgainstBaseURL: false)
        a?.fragment = nil
        return a?.url == address
    }

    /// Every load blocked but the view's own document and the `data:` pictures, fonts and sounds its
    /// policy allows: no host, no WebSocket, no beacon, whatever the page tries.
    static let rulesJSON = #"""
    [{"trigger":{"url-filter":".*"},"action":{"type":"block"}},
     {"trigger":{"url-filter":"^data:"},"action":{"type":"ignore-previous-rules"}},
     {"trigger":{"url-filter":"^realm-view://view/[0-9A-Fa-f-]+$","resource-type":["document"]},"action":{"type":"ignore-previous-rules"}}]
    """#

    @MainActor private static var compiled: WKContentRuleList?

    /// The rules, compiled once. Nil when WebKit would not compile them: then nothing is drawn.
    @MainActor
    static func rules() async -> WKContentRuleList? {
        if let compiled { return compiled }
        let list = try? await WKContentRuleListStore.default().compileContentRuleList(forIdentifier: "realm-agent-view-1", encodedContentRuleList: rulesJSON)
        compiled = list
        return list
    }

    /// The page with Realm's policy at the head of it as well as in the header, for a WebKit that would
    /// not read a header from an app's own scheme, and the phone's width. A meta policy cannot sandbox, so
    /// that directive is the header's alone. Nil when the page has no head to put them in.
    static func document(html: String, csp: String) -> String? {
        guard let head = html.range(of: "<head>", options: .caseInsensitive) else { return nil }
        let policy = csp.split(separator: ";").map { $0.trimmingCharacters(in: .whitespaces) }
            .filter { !$0.isEmpty && !$0.lowercased().hasPrefix("sandbox") }
            .joined(separator: "; ")
        let metas = #"<meta http-equiv="Content-Security-Policy" content="\#(attribute(policy))">"#
            + #"<meta name="viewport" content="width=device-width, initial-scale=1">"#
        var page = html
        page.insert(contentsOf: metas, at: head.upperBound)
        return page
    }

    static func attribute(_ text: String) -> String {
        text.replacingOccurrences(of: "&", with: "&amp;").replacingOccurrences(of: "\"", with: "&quot;")
            .replacingOccurrences(of: "<", with: "&lt;").replacingOccurrences(of: ">", with: "&gt;")
    }

    @MainActor
    static func configuration(rules: WKContentRuleList, served: AgentViewServer, bridge: AgentViewBridgeHandler) -> WKWebViewConfiguration {
        let configuration = WKWebViewConfiguration()
        configuration.websiteDataStore = .nonPersistent()
        configuration.setURLSchemeHandler(served, forURLScheme: scheme)
        configuration.preferences.javaScriptCanOpenWindowsAutomatically = false
        // Safe Browsing would look addresses up on the network.
        configuration.preferences.isFraudulentWebsiteWarningEnabled = false
        configuration.preferences.isElementFullscreenEnabled = false
        configuration.defaultWebpagePreferences.allowsContentJavaScript = true
        configuration.allowsInlineMediaPlayback = true
        configuration.mediaTypesRequiringUserActionForPlayback = .all
        configuration.allowsAirPlayForMediaPlayback = false
        configuration.allowsPictureInPictureMediaPlayback = false
        configuration.dataDetectorTypes = []
        let content = WKUserContentController()
        content.add(rules)
        content.addUserScript(WKUserScript(source: unreachable, injectionTime: .atDocumentStart, forMainFrameOnly: false, in: .page))
        content.addUserScript(WKUserScript(source: bridgeScript, injectionTime: .atDocumentStart, forMainFrameOnly: true, in: bridgeWorld))
        content.add(bridge, contentWorld: bridgeWorld, name: "realmView")
        configuration.userContentController = content
        return configuration
    }

    /// Run in every frame WebKit gives scripts to, before the page's own: what no content rule stops.
    /// WebRTC reaches hosts below the loads a rule sees, so it goes, and with it the camera and the
    /// microphone; a frame's window is not handed out, so a child's fresh globals are harder to reach.
    static let unreachable = #"""
    (() => {
      const gone = ["RTCPeerConnection", "webkitRTCPeerConnection", "RTCDataChannel", "RTCIceCandidate", "RTCSessionDescription",
        "RTCRtpSender", "RTCRtpReceiver", "RTCRtpTransceiver", "WebSocket", "EventSource", "WebTransport"];
      for (const name of gone) {
        try { delete window[name]; } catch {}
        try { Object.defineProperty(window, name, { value: undefined, writable: false, configurable: false }); } catch {}
      }
      try { Object.defineProperty(Navigator.prototype, "mediaDevices", { get: () => undefined, configurable: false }); } catch {}
      for (const C of [window.HTMLIFrameElement, window.HTMLFrameElement, window.HTMLObjectElement]) {
        if (!C) continue;
        for (const p of ["contentWindow", "contentDocument"]) {
          try { Object.defineProperty(C.prototype, p, { get: () => null, configurable: false }); } catch {}
        }
      }
    })();
    """#

    /// Realm's half of the bridge, in a world of its own the page cannot see into. It hears only what the
    /// page posts to itself (`parent` is the page's own window here), holds the height to the desktop's
    /// schema and the newest state to its limit, at the desktop's pace, and hands each on as plain data.
    /// A page that posts many states, or huge ones, costs only itself.
    static let bridgeScript = #"""
    (() => {
      const door = window.webkit && window.webkit.messageHandlers && window.webkit.messageHandlers.realmView;
      if (!door) return;
      const STATE_MAX = 16384, HEIGHT_MAX = 100000, STATE_MS = 500, HEIGHT_MS = 50;
      const owns = Object.prototype.hasOwnProperty;
      const over = (value) => {
        let n = 0;
        const seen = new Set();
        const walk = (v) => {
          if (typeof v === "string") return (n += v.length) > STATE_MAX;
          if (!v || typeof v !== "object" || seen.has(v)) return false;
          seen.add(v);
          for (const k in v) {
            if (!owns.call(v, k)) continue;
            if ((n += k.length + 1) > STATE_MAX || walk(v[k])) return true;
          }
          return false;
        };
        return walk(value);
      };
      let height = null, heightTimer = 0;
      const sendHeight = () => { heightTimer = 0; if (height) { door.postMessage(height); height = null; } };
      let state, stateTimer = 0;
      const writeState = () => {
        const m = state;
        state = undefined;
        if (m === undefined || over(m)) return;
        let json;
        try { json = JSON.stringify(m); } catch { return; }
        if (typeof json === "string" && json.length <= STATE_MAX + 64) door.postMessage({ kind: "state", json });
      };
      const tick = () => { stateTimer = 0; if (state !== undefined) { writeState(); stateTimer = setTimeout(tick, STATE_MS); } };
      Object.defineProperty(globalThis, "realmViewFlush", { value: () => { clearTimeout(stateTimer); stateTimer = 0; writeState(); sendHeight(); } });
      const heightOf = (m) => {
        for (const k in m) if (k !== "type" && k !== "height" && k !== "loaded") return null;
        if (typeof m.height !== "number" || !isFinite(m.height) || m.height < 0 || m.height > HEIGHT_MAX) return null;
        if (owns.call(m, "loaded") && m.loaded !== true) return null;
        return { kind: "height", height: m.height, loaded: m.loaded === true || !!(height && height.loaded) };
      };
      addEventListener("message", (e) => {
        if (e.source !== window) return;
        const m = e.data;
        if (!m || typeof m !== "object") return;
        if (m.type === "realm-view:height") {
          const h = heightOf(m);
          if (!h) return;
          height = h;
          if (!heightTimer) heightTimer = setTimeout(sendHeight, HEIGHT_MS);
        } else if (m.type === "realm-view:state") {
          state = m;
          if (!stateTimer) { writeState(); stateTimer = setTimeout(tick, STATE_MS); }
        }
      });
    })();
    """#
}

/// What the bridge hands the app, read again here against the desktop's schema: a height, or a state
/// within the limit with nothing in it but `own` and `controls`. Anything else is dropped.
enum AgentViewBridge {
    static let heightMax: Double = 100_000
    static let stateMax = 16_384

    enum Message: Equatable {
        case height(CGFloat)
        case state(JSONValue)
    }

    static func read(_ body: Any) -> Message? {
        guard let body = body as? [String: Any], let kind = body["kind"] as? String else { return nil }
        switch kind {
        case "height":
            guard body.count <= 3, let number = body["height"] as? NSNumber, !isBool(number) else { return nil }
            let height = number.doubleValue
            guard height.isFinite, height >= 0, height <= heightMax else { return nil }
            return .height(CGFloat(height))
        case "state":
            guard body.count == 2, let json = body["json"] as? String, json.utf16.count <= stateMax + 64 else { return nil }
            return state(json: json).map(Message.state)
        default:
            return nil
        }
    }

    /// The state in a `realm-view:state` message's JSON, or nil when the message is anything more or the
    /// state's own JSON is over the limit.
    static func state(json: String) -> JSONValue? {
        guard let message = try? JSONDecoder().decode(JSONValue.self, from: Data(json.utf8)),
              case .object(let fields) = message, fields.count == 2, fields["type"] == .string("realm-view:state"),
              case .object(let state)? = fields["state"], Set(state.keys).isSubset(of: ["own", "controls"]) else { return nil }
        if let controls = state["controls"] {
            guard case .object(let values) = controls, values.values.allSatisfy(isControlValue) else { return nil }
        }
        let value = JSONValue.object(state)
        guard let encoded = try? JSONEncoder().encode(value), String(decoding: encoded, as: UTF8.self).utf16.count <= stateMax else { return nil }
        return value
    }

    private static func isControlValue(_ value: JSONValue) -> Bool {
        switch value {
        case .bool: true
        case .string(let text): text.utf16.count <= stateMax
        default: false
        }
    }

    private static func isBool(_ number: NSNumber) -> Bool {
        CFGetTypeID(number) == CFBooleanGetTypeID()
    }
}
