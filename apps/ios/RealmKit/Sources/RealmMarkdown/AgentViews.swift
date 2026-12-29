import Foundation

/// A view the agent wrote in a reply — a ```realm-view fence whose body is a small HTML page — held to
/// the desktop's rules (`packages/contracts/src/agent-views.ts`): the same fence, title, limits and id,
/// so a view saved on one side starts with its state on the other.
public struct AgentViewBlock: Hashable, Sendable {
    public let title: String
    public let source: String
    /// Its place among the views of its message, counted as the desktop counts them: every closed
    /// realm-view fence, drawn or not, in the order written.
    public let index: Int

    /// The desktop's id for it within a message (`agentViewId`).
    public func id(messageId: String) -> String {
        AgentViews.id(messageId: messageId, index: index, source: source)
    }
}

public enum AgentViews {
    public static let fence = "realm-view"
    public static let sourceMax = 60_000
    public static let titleMax = 80
    /// The most views drawn in one message; the rest stay code.
    public static let perMessage = 8

    public static func isFence(info: String?) -> Bool {
        (info ?? "").trimmingCharacters(in: .whitespaces).split(whereSeparator: \.isWhitespace).first?.lowercased() == fence
    }

    /// The title in a fence's info string — ```realm-view title="Trip budget" — as plain text, cut to length.
    public static func title(info: String?) -> String {
        let info = info ?? ""
        let pattern = #"\btitle\s*=\s*(?:"([^"]*)"|'([^']*)'|(\S+))"#
        guard let regex = try? NSRegularExpression(pattern: pattern),
              let match = regex.firstMatch(in: info, range: NSRange(info.startIndex..., in: info)) else { return "Untitled view" }
        let raw = (1...3).lazy.compactMap { Range(match.range(at: $0), in: info).map { String(info[$0]) } }.first ?? ""
        let words = raw.replacingOccurrences(of: #"\s+"#, with: " ", options: .regularExpression).trimmingCharacters(in: .whitespaces)
        // The desktop cuts by UTF-16 units, as JavaScript counts.
        let cut = String(decoding: Array(words.utf16.prefix(titleMax)), as: UTF16.self)
        return cut.isEmpty ? "Untitled view" : cut
    }

    /// Why a body is not drawn, or nil when it is.
    public static func refusal(_ source: String) -> String? {
        if source.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty { return "the view is empty" }
        if source.utf16.count > sourceMax { return "longer than the 60,000 characters Realm draws" }
        return nil
    }

    /// `agentViewId`: the message id, the place, and the body's 32-bit FNV-1a over its UTF-16 units, as
    /// eight hex digits.
    public static func id(messageId: String, index: Int, source: String) -> String {
        var hash: UInt32 = 0x811c9dc5
        for unit in source.utf16 { hash = (hash ^ UInt32(unit)) &* 0x01000193 }
        let hex = String(hash, radix: 16)
        return "\(messageId):\(index):\(String(repeating: "0", count: 8 - hex.count))\(hex)"
    }
}
