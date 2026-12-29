import Foundation

/// The theme a view the agent wrote starts in: light or dark, and Realm's colours under the names a view
/// paints with (`--bg`, `--text`, `--accent`…). The Mac drops a name or value it would not write.
public struct AgentViewTheme: Codable, Sendable, Equatable {
    public let mode: String
    public let variables: [String: String]

    public init(mode: String, variables: [String: String]) {
        self.mode = mode
        self.variables = variables
    }
}

/// `session.agentView`: the page the desktop frames, the policy it is served under, and whether it carries
/// a state the view kept.
public struct AgentViewPage: Codable, Sendable, Equatable {
    public let html: String
    public let csp: String
    public let kept: Bool

    public init(html: String, csp: String, kept: Bool) {
        self.html = html
        self.csp = csp
        self.kept = kept
    }
}
