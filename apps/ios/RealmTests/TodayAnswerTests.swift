import RealmKit
import Testing
@testable import Realm

/// What a waiting row on Today offers: Go ahead only under the command or file it allows.
struct TodayAnswerTests {
    private func request(tool: String, title: String = "", summary: String, questions: [Question]? = nil) -> TranscriptRow.Request {
        TranscriptRow.Request(requestId: "r", tool: tool, title: title, summary: summary, state: .pending, questions: questions)
    }

    @Test func allowsUnderTheCommandOrFile() {
        #expect(TodayAnswer(request(tool: "Bash", summary: "git push origin main")) == .allow(command: "git push origin main"))
        #expect(TodayAnswer(request(tool: "Edit", summary: "/repo/src/app.ts")) == .allow(command: "/repo/src/app.ts"))
    }

    @Test func onlyOpensWithoutOne() {
        // A Codex card's title is the agent's reason; with no command the row still only opens the chat.
        #expect(TodayAnswer(request(tool: "exec_command", title: "Run the release script", summary: "exec_command")) == .open)
        #expect(TodayAnswer(request(tool: "Bash", title: "Allow Bash?", summary: "  ")) == .open)
    }

    @Test func plansAreLookedOverAndQuestionsAnsweredInTheirChat() {
        #expect(TodayAnswer(request(tool: "ExitPlanMode", summary: "Move billing to the new queue")) == .lookOverPlan)
        let question = Question(question: "Which branch?", header: "Branch", multiSelect: false,
                                options: [QuestionOption(label: "main", description: nil)])
        #expect(TodayAnswer(request(tool: "AskUserQuestion", summary: "", questions: [question])) == nil)
    }
}
