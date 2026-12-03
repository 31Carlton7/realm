import RealmKit
import Testing
@testable import Realm

@Suite("Effort levels")
struct EffortTests {
    private func options(effort: String?) -> SessionOptions {
        let levels = ["low", "high", "xhigh", "max", "ultra"].map { Choice(id: $0, label: $0.capitalized) }
        return SessionOptions(agent: AgentOptions(kind: "codex", name: "Codex", mark: "codex", models: [ModelChoice(id: nil, label: "GPT-6 Astra")],
                                                  efforts: levels, defaultEffort: "low"),
                              model: nil, modelLabel: "GPT-6 Astra", effort: effort, permissionMode: nil, midTurn: .queue,
                              attachments: SendLimits(maxCount: 6, maxBytes: 1, maxTotalBytes: 1))
    }

    /// Each level the Mac names gets the light the design gives it, and the rest are calm.
    @Test func levelsMapToTheirLight() {
        #expect(EffortLevel(id: "high") == .high)
        #expect(EffortLevel(id: "xhigh") == .xhigh)
        #expect(EffortLevel(id: "max") == .max)
        #expect(EffortLevel(id: "ultra") == .ultra)
        #expect(EffortLevel(id: "low") == .calm)
        #expect(EffortLevel(id: nil) == .calm)
    }

    /// The chip and the track read the session's own level, else the agent's default.
    @Test func theLevelInForceIsTheSessionsOrTheDefault() {
        #expect(options(effort: "ultra").effortChoice?.id == "ultra")
        #expect(options(effort: nil).effortChoice?.id == "low")
    }
}
