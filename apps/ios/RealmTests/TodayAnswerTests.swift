import Foundation
import RealmKit
import Testing
@testable import Realm

/// What a waiting row on Today offers: Go ahead only under the command or file it allows.
struct TodayAnswerTests {
    private func request(tool: String, title: String = "", summary: String, command: String? = nil,
                         questions: [Question]? = nil) -> TranscriptRow.Request {
        TranscriptRow.Request(requestId: "r", tool: tool, title: title, summary: summary, command: command, state: .pending,
                              questions: questions)
    }

    @Test func allowsUnderTheWholeCommandOrFile() {
        #expect(TodayAnswer(request(tool: "Bash", summary: "git push origin main", command: "git push origin main"))
            == .allow(command: "git push origin main"))
        #expect(TodayAnswer(request(tool: "Edit", summary: "/repo/src/app.ts", command: "/repo/src/app.ts")) == .allow(command: "/repo/src/app.ts"))
    }

    @Test func onlyOpensWithoutOne() {
        // The summary keeps a first line only: "pnpm test" would allow the curl under it too.
        #expect(TodayAnswer(request(tool: "Bash", summary: "pnpm test")) == .open)
        // A Codex card's title is the agent's reason; with no command the row still only opens the chat.
        #expect(TodayAnswer(request(tool: "exec_command", title: "Run the release script", summary: "exec_command")) == .open)
        #expect(TodayAnswer(request(tool: "Bash", title: "Allow Bash?", summary: "ls", command: "")) == .open)
        #expect(TodayAnswer(request(tool: "mcp__linear__create_issue", summary: "Fix it")) == .open)
    }

    @Test func plansAreLookedOverAndQuestionsAnsweredInTheirChat() {
        #expect(TodayAnswer(request(tool: "ExitPlanMode", summary: "Move billing to the new queue")) == .lookOverPlan)
        let question = Question(question: "Which branch?", header: "Branch", multiSelect: false,
                                options: [QuestionOption(label: "main", description: nil)])
        #expect(TodayAnswer(request(tool: "AskUserQuestion", summary: "", questions: [question])) == nil)
    }

    @Test func aWorkingRowSaysHowFarItHasGotOnlyFromWhatTheMacSent() {
        let row = SessionRow(id: "s", title: "Sorting receipts", spaceId: "money", spaceName: "Money helper", agent: "claude",
                             model: nil, status: .running, needsYou: false, unread: false, updatedAt: 0)
        let todos = (0..<48).map { TodoItem(content: "Receipt \($0)", status: $0 < 31 ? .completed : $0 == 31 ? .inProgress : .pending) }
        #expect(TodaySections.progress(row, todos: todos) == "31 of 48 done")
        #expect(TodaySections.progress(row, todos: []) == nil)
    }

    @Test func aReadyRowSaysYesterdayRatherThanATime() {
        var calendar = Calendar(identifier: .gregorian)
        calendar.timeZone = TimeZone(identifier: "UTC")!
        let now = Date(timeIntervalSince1970: 1_767_000_000)
        #expect(TodayTrailing.when(now.addingTimeInterval(-86_400), now: now, calendar: calendar) == "Yesterday")
        #expect(TodayTrailing.when(now.addingTimeInterval(-60), now: now, calendar: calendar) != "Yesterday")
    }
}
