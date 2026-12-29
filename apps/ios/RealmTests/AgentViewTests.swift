import Foundation
import RealmKit
import RealmMarkdown
import SwiftUI
import Testing
import UIKit
import WebKit
@testable import Realm

/// Views the agent wrote (```realm-view), on the phone: the desktop's fence, title, limits and id, the
/// policy the page is drawn under, the bridge's two messages, and the desktop's hostile cases, each run
/// in a real web view built the way the transcript builds one.
@Suite("Views the agent wrote, on the phone")
@MainActor
struct AgentViewTests {
    static func blocks(_ markdown: String) -> [MarkdownBlock] { MarkdownBlocks.parse(markdown) }

    static func views(_ markdown: String) -> [AgentViewBlock] {
        func found(_ blocks: [MarkdownBlock]) -> [AgentViewBlock] {
            blocks.flatMap { block -> [AgentViewBlock] in
                switch block {
                case .agentView(let view): [view]
                case .quote(let inner): found(inner)
                case .list(let list): list.items.flatMap { found($0.blocks) }
                default: []
                }
            }
        }
        return found(blocks(markdown))
    }

    // MARK: The fence

    /// The ids the desktop's `agentViewId` makes for these bodies, worked out in JavaScript: a view kept
    /// on one side is the same view on the other.
    @Test func aViewHasTheDesktopsId() {
        #expect(AgentViews.id(messageId: "msg_1", index: 2, source: "<p>hi</p>") == "msg_1:2:7d606879")
        #expect(AgentViews.id(messageId: "msg_1", index: 2, source: "") == "msg_1:2:811c9dc5")
        #expect(AgentViews.id(messageId: "msg_1", index: 2, source: "Trip 🏝️ budget\n<b>é</b>") == "msg_1:2:c7893b11",
                "counted in UTF-16 units, as JavaScript counts")
    }

    @Test func aClosedFenceIsAViewWithItsTitleAndPlace() throws {
        let markdown = """
        Here it is.

        ```realm-view title="Trip budget"
        <p>one</p>
        ```

        - and another, in a list:

          ```realm-view
          <p>two</p>
          ```
        """
        let found = Self.views(markdown)
        #expect(found.map(\.title) == ["Trip budget", "Untitled view"])
        #expect(found.map(\.index) == [0, 1], "counted in the order written, nested ones too")
        #expect(found.first?.source == "<p>one</p>", "the body without the fence's own newline")
    }

    @Test func aFenceStillStreamingIsCodeNotAView() {
        #expect(Self.views("```realm-view\n<p>half").isEmpty)
    }

    @Test func titlesAreTheDesktops() {
        #expect(AgentViews.title(info: #"realm-view title="Trip  budget""#) == "Trip budget")
        #expect(AgentViews.title(info: "realm-view title='Plan'") == "Plan")
        #expect(AgentViews.title(info: "realm-view title=Bare more") == "Bare")
        #expect(AgentViews.title(info: "realm-view") == "Untitled view")
        #expect(AgentViews.title(info: #"realm-view title="\#(String(repeating: "a", count: 100))""#).count == AgentViews.titleMax)
        #expect(AgentViews.isFence(info: "REALM-VIEW title=x"))
        #expect(!AgentViews.isFence(info: "realm-views"))
    }

    @Test func anEmptyALongAndANinthViewStayCodeAndSayWhy() {
        func reason(_ markdown: String) -> String? {
            for block in Self.blocks(markdown) {
                if case .undrawn(_, _, let reason) = block { return reason }
            }
            return nil
        }
        #expect(reason("```realm-view\n\n```") == "the view is empty")
        #expect(reason("```realm-view\n\(String(repeating: "x", count: AgentViews.sourceMax + 1))\n```")?.hasPrefix("longer than") == true)
        let nine = (0..<9).map { "```realm-view\n<p>\($0)</p>\n```" }.joined(separator: "\n\n")
        #expect(Self.views(nine).count == AgentViews.perMessage)
        #expect(reason(nine) == "only the first 8 views in a message are drawn")
    }

    @Test func aViewIsKeptUnderItsReply() {
        #expect(AgentViewMessage(sessionId: "s", rowKey: "m:msg_1")?.messageId == "msg_1")
        #expect(AgentViewMessage(sessionId: "s", rowKey: "u:3") == nil, "only an agent's message keeps views")
        #expect(AgentViewMessage(sessionId: "s", rowKey: "m:") == nil)
    }

    // MARK: The policy

    @Test func thePolicyLeadsTheHeadWithoutTheSandboxAMetaCannotHold() throws {
        let csp = "default-src 'none'; script-src 'nonce-abc'; sandbox allow-scripts"
        let page = try #require(AgentViewPolicy.document(html: "<!doctype html><html><head><meta charset=\"utf-8\"></head><body></body></html>", csp: csp))
        let head = try #require(page.range(of: "<head>"))
        #expect(page[head.upperBound...].hasPrefix(#"<meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src 'nonce-abc'">"#))
        #expect(page.contains(#"<meta name="viewport" content="width=device-width, initial-scale=1">"#))
        #expect(AgentViewPolicy.document(html: "<p>no head</p>", csp: csp) == nil, "a page Realm cannot put its policy in is not drawn")
        #expect(AgentViewPolicy.attribute(#"a"<b>&"#) == "a&quot;&lt;b&gt;&amp;")
    }

    @Test func theRulesCompile() async {
        #expect(await AgentViewPolicy.rules() != nil)
    }

    @Test func theThemeHoldsNothingTheMacDrops() {
        for scheme in [ColorScheme.light, .dark] {
            let theme = AgentViewThemes.theme(scheme)
            #expect(theme.mode == (scheme == .dark ? "dark" : "light"))
            #expect(Set(theme.variables.keys) == ["--bg", "--surface", "--surface-2", "--text", "--text-2", "--text-3", "--line", "--accent",
                                                  "--accent-text", "--on-accent", "--red", "--green", "--orange", "--font", "--mono"])
            for value in theme.variables.values {
                #expect(value.range(of: #"^[^<>{};\\]{0,200}$"#, options: .regularExpression) != nil, "\(value)")
            }
        }
    }

    // MARK: The bridge

    @Test func theBridgeReadsAHeightAndNothingMore() {
        #expect(AgentViewBridge.read(["kind": "height", "height": 240, "loaded": true]) == .height(240))
        #expect(AgentViewBridge.read(["kind": "height", "height": 100_001]) == nil)
        #expect(AgentViewBridge.read(["kind": "height", "height": -1]) == nil)
        #expect(AgentViewBridge.read(["kind": "height", "height": Double.nan]) == nil)
        #expect(AgentViewBridge.read(["kind": "height", "height": true]) == nil)
        #expect(AgentViewBridge.read(["kind": "height", "height": 1, "loaded": true, "more": 1]) == nil)
        #expect(AgentViewBridge.read(["kind": "navigate", "to": "https://example.com"]) == nil)
        #expect(AgentViewBridge.read("realm-view:height") == nil)
    }

    @Test func theBridgeReadsAStateWithinTheLimitAndNothingMore() {
        func read(_ json: String) -> JSONValue? {
            guard case .state(let state)? = AgentViewBridge.read(["kind": "state", "json": json]) else { return nil }
            return state
        }
        #expect(read(#"{"type":"realm-view:state","state":{"own":{"nights":4}}}"#) == .object(["own": .object(["nights": .number(4)])]))
        #expect(read(#"{"type":"realm-view:state","state":{"controls":{"a":"1","b":true}}}"#) != nil)
        #expect(read(#"{"type":"realm-view:state","state":{"controls":{"a":1}}}"#) == nil, "a control is words or a tick")
        #expect(read(#"{"type":"realm-view:state","state":{"own":1,"more":2}}"#) == nil)
        #expect(read(#"{"type":"realm-view:state","state":{"own":1},"more":2}"#) == nil)
        #expect(read(#"{"type":"realm-view:height","state":{"own":1}}"#) == nil)
        #expect(read("not json") == nil)
        // {"own":"…"} is ten characters around its words.
        let full = String(repeating: "x", count: AgentViewBridge.stateMax - 10)
        #expect(read(#"{"type":"realm-view:state","state":{"own":"\#(full)"}}"#) != nil, "at the limit")
        #expect(read(#"{"type":"realm-view:state","state":{"own":"\#(full)x"}}"#) == nil, "past it")
    }

    // MARK: Hostile views, in a real web view

    @MainActor
    final class Heard {
        var heights: [CGFloat] = []
        var states: [JSONValue] = []
        var left = 0
        var stopped = 0
    }

    /// A page around `body`, built and loaded the way the transcript builds one, in the app's window.
    static func host(_ body: String) async throws -> (web: WKWebView, heard: Heard, coordinator: AgentViewCoordinator) {
        let heard = Heard()
        let rules = try #require(await AgentViewPolicy.rules())
        let theme = AgentViewThemes.theme(.light)
        let view = AgentWebView(page: Demo.agentViewPage(body, theme: theme), rules: rules, full: false, theme: theme, scrolls: false,
                                onHeight: { heard.heights.append($0) }, onState: { heard.states.append($0) },
                                onLeft: { heard.left += 1 }, onStopped: { heard.stopped += 1 })
        let coordinator = AgentViewCoordinator(view)
        let web = view.build(coordinator)
        web.frame = CGRect(x: 0, y: 0, width: 320, height: 240)
        UIApplication.shared.connectedScenes.compactMap { ($0 as? UIWindowScene)?.keyWindow }.first?.insertSubview(web, at: 0)
        return (web, heard, coordinator)
    }

    static func until(_ seconds: Double = 10, _ done: () -> Bool) async -> Bool {
        let end = Date().addingTimeInterval(seconds)
        while !done() {
            if Date() > end { return false }
            try? await Task.sleep(for: .milliseconds(50))
        }
        return true
    }

    static func own(_ heard: Heard) -> [String: JSONValue]? {
        guard case .object(let state)? = heard.states.last, case .object(let own)? = state["own"] else { return nil }
        return own
    }

    /// What the page and the bridge see once loaded, said in the failure when a hostile case hears nothing.
    static func seen(_ web: WKWebView) async -> String {
        let page = try? await web.callAsyncJavaScript(
            "return JSON.stringify({ url: location.href, origin: self.origin, body: document.body ? document.body.innerHTML.length : -1, ws: typeof WebSocket })",
            arguments: [:], contentWorld: .page)
        let bridge = try? await web.callAsyncJavaScript(
            "return JSON.stringify({ door: typeof (window.webkit && webkit.messageHandlers && webkit.messageHandlers.realmView), flush: typeof realmViewFlush })",
            arguments: [:], contentWorld: AgentViewPolicy.bridgeWorld)
        return "page \(String(describing: page)) bridge \(String(describing: bridge)) url \(String(describing: web.url)) loading \(web.isLoading)"
    }

    @Test(.timeLimit(.minutes(1)))
    func aLoadedViewIsHeard() async throws {
        let (web, heard, _) = try await Self.host(#"<script>parent.postMessage({ type: "realm-view:height", height: 42 }, "*");</script>"#)
        defer { web.removeFromSuperview() }
        let ok = await Self.until(5) { heard.heights.contains(42) }
        let seen = await Self.seen(web)
        #expect(ok, "\(seen) heights \(heard.heights) left \(heard.left) stopped \(heard.stopped)")
    }

    @Test(.timeLimit(.minutes(1)))
    func aViewReachesNoHost() async throws {
        let (web, heard, _) = try await Self.host("""
        <script>
        const out = {};
        const send = () => parent.postMessage({ type: "realm-view:state", state: { own: out } }, "*");
        (async () => {
          try { await fetch("https://example.com/"); out.fetch = "reached"; } catch { out.fetch = "refused"; }
          out.ws = typeof WebSocket; out.rtc = typeof RTCPeerConnection; out.events = typeof EventSource;
          const frame = document.createElement("iframe");
          document.body.appendChild(frame);
          out.frame = frame.contentWindow === null ? "hidden" : "reachable";
          const img = new Image();
          img.onload = () => { out.img = "loaded"; send(); };
          img.onerror = () => { out.img = "refused"; send(); };
          img.src = "https://example.com/x.png";
        })();
        </script>
        """)
        defer { web.removeFromSuperview() }
        #expect(await Self.until { Self.own(heard)?["img"] != nil })
        let own = try #require(Self.own(heard))
        #expect(own["fetch"] == .string("refused"))
        #expect(own["img"] == .string("refused"))
        #expect(own["ws"] == .string("undefined"))
        #expect(own["rtc"] == .string("undefined"))
        #expect(own["events"] == .string("undefined"))
        #expect(own["frame"] == .string("hidden"))
        #expect(heard.left == 0)
    }

    @Test(.timeLimit(.minutes(1)))
    func aViewThatGoesSomewhereElseIsTakenAway() async throws {
        let (web, heard, _) = try await Self.host(#"<script>setTimeout(() => { location.href = "https://example.com/"; }, 100);</script>"#)
        defer { web.removeFromSuperview() }
        #expect(await Self.until { heard.left == 1 })
        try? await Task.sleep(for: .milliseconds(300))
        #expect(heard.left == 1, "told once")
    }

    @Test(.timeLimit(.minutes(1)))
    func aFloodOfHeightsArrivesAsAFewAndTheLastIsKept() async throws {
        let (web, heard, _) = try await Self.host("""
        <script>
        for (let i = 0; i < 20000; i++) parent.postMessage({ type: "realm-view:height", height: i % 500 }, "*");
        parent.postMessage({ type: "realm-view:height", height: 321 }, "*");
        </script>
        """)
        defer { web.removeFromSuperview() }
        #expect(await Self.until { heard.heights.contains(321) })
        #expect(heard.heights.count < 50)
    }

    @Test(.timeLimit(.minutes(1)))
    func anEndlessHeightAndOneWithMoreInItAreDropped() async throws {
        let (web, heard, _) = try await Self.host("""
        <script>
        setTimeout(() => {
          parent.postMessage({ type: "realm-view:height", height: 1e9 }, "*");
          parent.postMessage({ type: "realm-view:height", height: -5 }, "*");
          parent.postMessage({ type: "realm-view:height", height: 13, extra: 1 }, "*");
          parent.postMessage({ type: "realm-view:height", height: 14, loaded: false }, "*");
          setTimeout(() => parent.postMessage({ type: "realm-view:height", height: 77 }, "*"), 200);
        }, 300);
        </script>
        """)
        defer { web.removeFromSuperview() }
        #expect(await Self.until { heard.heights.contains(77) })
        #expect(!heard.heights.contains(1e9) && !heard.heights.contains(-5) && !heard.heights.contains(13) && !heard.heights.contains(14))
    }

    @Test(.timeLimit(.minutes(1)))
    func hugeStatesNeverReachTheAppAndTheLastGoodOneDoes() async throws {
        let (web, heard, _) = try await Self.host("""
        <script>
        const big = "x".repeat(1 << 20);
        parent.postMessage({ type: "realm-view:state", state: { own: "y".repeat(20000) } }, "*");
        for (let i = 0; i < 50; i++) parent.postMessage({ type: "realm-view:state", state: { own: big } }, "*");
        parent.postMessage({ type: "realm-view:state", state: { own: { nights: 6 } } }, "*");
        </script>
        """)
        defer { web.removeFromSuperview() }
        #expect(await Self.until { Self.own(heard)?["nights"] == .number(6) })
        #expect(heard.states.count == 1, "the over-limit ones were dropped, the waiting ones replaced by the newest")
    }

    @Test(.timeLimit(.minutes(1)))
    func alertLoopsStopNothing() async throws {
        let (web, heard, _) = try await Self.host("""
        <script>
        for (let i = 0; i < 300; i++) { alert(i); confirm("again?"); prompt("and?"); }
        parent.postMessage({ type: "realm-view:state", state: { own: "done" } }, "*");
        </script>
        """)
        defer { web.removeFromSuperview() }
        #expect(await Self.until { heard.states.last == .object(["own": .string("done")]) })
    }

    @Test(.timeLimit(.minutes(1)))
    func aChildFramesWordsAreNotTheViews() async throws {
        let (web, heard, _) = try await Self.host("""
        <iframe srcdoc="<script nonce='demo0nonce0000000000'>parent.postMessage({ type: 'realm-view:height', height: 999 }, '*')</script>"></iframe>
        <script>setTimeout(() => parent.postMessage({ type: "realm-view:height", height: 55 }, "*"), 400);</script>
        """)
        defer { web.removeFromSuperview() }
        #expect(await Self.until { heard.heights.contains(55) })
        #expect(!heard.heights.contains(999))
        #expect(heard.left == 0, "a child frame kept from loading is not the view leaving")
    }

    @Test(.timeLimit(.minutes(1)))
    func aPageThatNeverEndsItsScriptLeavesTheAppFree() async throws {
        let (web, _, _) = try await Self.host("<script>for (;;) {}</script>")
        defer { web.removeFromSuperview() }
        try? await Task.sleep(for: .milliseconds(500))
        let start = Date()
        try? await Task.sleep(for: .milliseconds(100))
        #expect(Date().timeIntervalSince(start) < 1, "the page runs in WebKit's process, never on the app's main thread")
    }

    // MARK: Temporary: which part of the policy holds the page back

    @MainActor
    final class Trace: NSObject, WKNavigationDelegate, @preconcurrency WKURLSchemeHandler {
        var events: [String] = []
        var finished = false
        var failed: String?
        var inner: AgentViewCoordinator?
        var keep: AnyObject?
        var address = URL(string: "about:blank")!
        var html = ""
        var csp: String?

        func webView(_ webView: WKWebView, decidePolicyFor action: WKNavigationAction,
                     decisionHandler: @escaping @MainActor (WKNavigationActionPolicy) -> Void) {
            let target = action.targetFrame.map { $0.isMainFrame ? "main" : "child" } ?? "nil"
            events.append("policy \(action.request.url?.absoluteString ?? "nil") target \(target) type \(action.navigationType.rawValue)")
            guard let inner else { return decisionHandler(.allow) }
            inner.webView(webView, decidePolicyFor: action) { [weak self] policy in
                self?.events.append("policy -> \(policy == .allow ? "allow" : "cancel")")
                decisionHandler(policy)
            }
        }

        func webView(_ webView: WKWebView, decidePolicyFor response: WKNavigationResponse,
                     decisionHandler: @escaping @MainActor (WKNavigationResponsePolicy) -> Void) {
            events.append("response \(response.response.url?.absoluteString ?? "nil") main \(response.isForMainFrame) shows \(response.canShowMIMEType)")
            decisionHandler(.allow)
        }

        func webView(_ webView: WKWebView, didStartProvisionalNavigation navigation: WKNavigation!) { events.append("didStartProvisional") }
        func webView(_ webView: WKWebView, didFailProvisionalNavigation navigation: WKNavigation!, withError error: any Error) {
            let error = error as NSError
            failed = "\(error.domain) \(error.code) \(error.localizedDescription)"
            events.append("didFailProvisional \(failed ?? "")")
        }
        func webView(_ webView: WKWebView, didCommit navigation: WKNavigation!) { events.append("didCommit") }
        func webView(_ webView: WKWebView, didFinish navigation: WKNavigation!) {
            finished = true
            events.append("didFinish")
        }
        func webView(_ webView: WKWebView, didFail navigation: WKNavigation!, withError error: any Error) {
            let error = error as NSError
            failed = "\(error.domain) \(error.code) \(error.localizedDescription)"
            events.append("didFail \(failed ?? "")")
        }
        func webViewWebContentProcessDidTerminate(_ webView: WKWebView) { events.append("processTerminated") }

        func webView(_ webView: WKWebView, start task: any WKURLSchemeTask) {
            events.append("scheme start \(task.request.url?.absoluteString ?? "nil")")
            var headers = ["Content-Type": "text/html; charset=utf-8"]
            if let csp {
                headers["Content-Security-Policy"] = csp
                headers["Referrer-Policy"] = "no-referrer"
                headers["Cache-Control"] = "no-store"
                headers["X-Content-Type-Options"] = "nosniff"
            }
            guard task.request.url == address,
                  let response = HTTPURLResponse(url: address, statusCode: 200, httpVersion: "HTTP/1.1", headerFields: headers) else {
                events.append("scheme refused")
                task.didFailWithError(URLError(.resourceUnavailable))
                return
            }
            task.didReceive(response)
            task.didReceive(Data(html.utf8))
            task.didFinish()
            events.append("scheme served \(html.utf8.count) bytes")
        }

        func webView(_ webView: WKWebView, stop task: any WKURLSchemeTask) { events.append("scheme stop") }
    }

    static func window() -> UIWindow? {
        UIApplication.shared.connectedScenes.compactMap { ($0 as? UIWindowScene)?.keyWindow }.first
    }

    static func pageState(_ web: WKWebView) async -> String {
        let page = try? await web.callAsyncJavaScript(
            "return JSON.stringify({ href: location.href, origin: self.origin, ready: document.readyState, ran: !!window.__ran, ws: typeof WebSocket })",
            arguments: [:], contentWorld: .page)
        let bridge = try? await web.callAsyncJavaScript("return typeof realmViewFlush", arguments: [:], contentWorld: AgentViewPolicy.bridgeWorld)
        return "page \(String(describing: page)) bridgeFlush \(String(describing: bridge))"
    }

    struct Variant {
        var realConfiguration = false
        var realServer = false
        var coordinatorDelegate = false
        var viewProperties = false
        var zeroFrame = false
        var preferences: Set<String> = []
    }

    /// One load of the test page with only `pieces` of the policy: (a) content rules, (b) the CSP and other
    /// headers from the scheme handler, (c) the meta CSP, (d) the `unreachable` script, (e) the bridge,
    /// (f) the coordinator's navigation policy, (g) the coordinator as UI delegate. `variant` swaps in the
    /// parts of the real path one at a time.
    static func diagnose(_ name: String, pieces: Set<Character>, rules: WKContentRuleList, body: String, variant: Variant = Variant()) async -> String {
        let theme = AgentViewThemes.theme(.light)
        let page = Demo.agentViewPage(body, theme: theme)
        let address = AgentViewPolicy.address()
        let trace = Trace()
        trace.address = address
        trace.html = pieces.contains("c") ? (AgentViewPolicy.document(html: page.html, csp: page.csp) ?? "") : page.html
        trace.csp = pieces.contains("b") ? page.csp : nil
        let host = AgentWebView(page: page, rules: rules, full: false, theme: theme, scrolls: false,
                                onHeight: { [weak trace] in trace?.events.append("heard height \($0)") },
                                onState: { [weak trace] _ in trace?.events.append("heard state") },
                                onLeft: { [weak trace] in trace?.events.append("onLeft") },
                                onStopped: { [weak trace] in trace?.events.append("onStopped") })
        let coordinator = AgentViewCoordinator(host)
        coordinator.address = address
        trace.keep = coordinator
        let server = AgentViewServer(address: address, html: trace.html, csp: page.csp)
        let configuration: WKWebViewConfiguration
        if variant.realConfiguration {
            configuration = AgentViewPolicy.configuration(rules: rules, served: server, bridge: AgentViewBridgeHandler(coordinator))
            if !variant.realServer { configuration.setURLSchemeHandler(trace, forURLScheme: AgentViewPolicy.scheme) }
        } else {
            configuration = WKWebViewConfiguration()
            configuration.websiteDataStore = .nonPersistent()
            if variant.realServer {
                configuration.setURLSchemeHandler(server, forURLScheme: AgentViewPolicy.scheme)
            } else {
                configuration.setURLSchemeHandler(trace, forURLScheme: AgentViewPolicy.scheme)
            }
            let content = WKUserContentController()
            if pieces.contains("a") { content.add(rules) }
            if pieces.contains("d") {
                content.addUserScript(WKUserScript(source: AgentViewPolicy.unreachable, injectionTime: .atDocumentStart, forMainFrameOnly: false, in: .page))
            }
            if pieces.contains("e") {
                content.addUserScript(WKUserScript(source: AgentViewPolicy.bridgeScript, injectionTime: .atDocumentStart, forMainFrameOnly: true,
                                                   in: AgentViewPolicy.bridgeWorld))
                content.add(AgentViewBridgeHandler(coordinator), contentWorld: AgentViewPolicy.bridgeWorld, name: "realmView")
            }
            configuration.userContentController = content
            let prefs = variant.preferences
            if prefs.contains("windows") { configuration.preferences.javaScriptCanOpenWindowsAutomatically = false }
            if prefs.contains("fraud") { configuration.preferences.isFraudulentWebsiteWarningEnabled = false }
            if prefs.contains("fullscreen") { configuration.preferences.isElementFullscreenEnabled = false }
            if prefs.contains("js") { configuration.defaultWebpagePreferences.allowsContentJavaScript = true }
            if prefs.contains("media") {
                configuration.allowsInlineMediaPlayback = true
                configuration.mediaTypesRequiringUserActionForPlayback = .all
                configuration.allowsAirPlayForMediaPlayback = false
                configuration.allowsPictureInPictureMediaPlayback = false
            }
            if prefs.contains("detectors") { configuration.dataDetectorTypes = [] }
        }
        let web = WKWebView(frame: variant.zeroFrame ? .zero : CGRect(x: 0, y: 0, width: 320, height: 240), configuration: configuration)
        trace.inner = pieces.contains("f") ? coordinator : nil
        web.navigationDelegate = variant.coordinatorDelegate ? coordinator : trace
        if pieces.contains("g") { web.uiDelegate = coordinator }
        if variant.viewProperties {
            web.isOpaque = false
            web.backgroundColor = .clear
            web.scrollView.backgroundColor = .clear
            web.scrollView.isScrollEnabled = false
            web.scrollView.bounces = false
            web.scrollView.contentInsetAdjustmentBehavior = .never
            web.allowsLinkPreview = false
            web.allowsBackForwardNavigationGestures = false
            web.isInspectable = false
        }
        coordinator.web = web
        window()?.insertSubview(web, at: 0)
        if variant.zeroFrame { web.frame = CGRect(x: 0, y: 0, width: 320, height: 240) }
        web.load(URLRequest(url: address))
        let settled = await until(5) { trace.finished || trace.failed != nil || (variant.coordinatorDelegate && !web.isLoading) }
        try? await Task.sleep(for: .milliseconds(300))
        let state = await pageState(web)
        let outcome = !settled ? "still loading after 5 s" : trace.finished ? "finished" : trace.failed.map { "failed \($0)" } ?? "not loading"
        let line = "[\(name)] \(outcome) loading \(web.isLoading) \(state) events \(trace.events.joined(separator: " | "))"
        web.stopLoading()
        web.removeFromSuperview()
        return line
    }

    @Test(.timeLimit(.minutes(5)))
    func temporaryWhichPieceHoldsThePageBack() async throws {
        let rules = try #require(await AgentViewPolicy.rules())
        let body = #"<script>window.__ran = 1; parent.postMessage({ type: "realm-view:height", height: 42 }, "*");</script>"#
        let all = Set("abcdefg")
        var runs: [(String, Set<Character>, Variant)] = []
        for n in 1...3 { runs.append(("only a #\(n)", ["a"], Variant())) }
        for n in 1...2 { runs.append(("all #\(n)", all, Variant())) }
        runs.append(("all + real server", all, Variant(realServer: true)))
        runs.append(("all + coordinator delegate", all, Variant(coordinatorDelegate: true)))
        runs.append(("all + view properties", all, Variant(viewProperties: true)))
        runs.append(("all + zero frame", all, Variant(zeroFrame: true)))
        for pref in ["windows", "fraud", "fullscreen", "js", "media", "detectors"] {
            runs.append(("all + pref \(pref)", all, Variant(preferences: [pref])))
        }
        runs.append(("all + every pref", all, Variant(preferences: ["windows", "fraud", "fullscreen", "js", "media", "detectors"])))
        runs.append(("real configuration, trace server and delegate", all, Variant(realConfiguration: true)))
        runs.append(("real configuration + real server", all, Variant(realConfiguration: true, realServer: true)))
        runs.append(("real configuration + server + coordinator delegate", all,
                     Variant(realConfiguration: true, realServer: true, coordinatorDelegate: true)))
        runs.append(("real everything", all,
                     Variant(realConfiguration: true, realServer: true, coordinatorDelegate: true, viewProperties: true, zeroFrame: true)))
        var lines: [String] = []
        for (name, pieces, variant) in runs {
            lines.append(await Self.diagnose(name, pieces: pieces, rules: rules, body: body, variant: variant))
        }
        for n in 1...2 {
            let (web, heard, _) = try await Self.host(body)
            let real = await Self.until(5) { !web.isLoading }
            try? await Task.sleep(for: .milliseconds(300))
            let realState = await Self.pageState(web)
            lines.append("[real AgentWebView.build #\(n)] settled \(real) heights \(heard.heights) left \(heard.left) stopped \(heard.stopped) \(realState)")
            web.removeFromSuperview()
        }
        for line in lines {
            print("DIAG \(line)")
            Issue.record("DIAG \(line)")
        }
    }
}
