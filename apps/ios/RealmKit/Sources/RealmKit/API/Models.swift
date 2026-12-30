import Foundation

// mobile.v1 (PROTOCOL.md §8). Readers ignore fields they do not know; a row kind this phone does not
// know decodes to `.unknown`, never to a failure. A field the Mac added after Phase 1 is optional here,
// and its absence means what Phase 1 meant.
//
// Everything here encodes back to the wire's own shape, so the cache on disk is read by the same
// decoders as the Mac's answers.

/// Unix milliseconds. JSON numbers decode whole or fractional.
public typealias Millis = Double

public enum SessionStatus: Sendable, Hashable, Codable {
    case idle, running, waiting, error, ended
    /// Being moved to another checkout. The Mac says `running` with `moving` beside it, which this phone
    /// reads as this (`SessionRow.shownStatus`, `SessionStatusEvent`).
    case moving
    case other(String)

    public init(rawValue: String) {
        switch rawValue {
        case "idle": self = .idle
        case "running": self = .running
        case "waiting": self = .waiting
        case "error": self = .error
        case "ended": self = .ended
        case "moving": self = .moving
        default: self = .other(rawValue)
        }
    }

    public var rawValue: String {
        switch self {
        case .idle: "idle"
        case .running: "running"
        case .waiting: "waiting"
        case .error: "error"
        case .ended: "ended"
        case .moving: "moving"
        case .other(let value): value
        }
    }

    /// The status as a word, never as colour alone.
    public var word: String {
        switch self {
        case .idle: "Idle"
        case .running: "Running"
        case .waiting: "Waiting on you"
        case .error: "Failed"
        case .ended: "Ended"
        case .moving: "Moving"
        case .other(let value): value.capitalized
        }
    }

    public init(from decoder: Decoder) throws {
        self.init(rawValue: try decoder.singleValueContainer().decode(String.self))
    }

    public func encode(to encoder: Encoder) throws {
        var container = encoder.singleValueContainer()
        try container.encode(rawValue)
    }
}

/// A computer a session runs on, as the desktop's machine chip names and marks it.
public struct SessionComputer: Codable, Sendable, Hashable {
    /// "local" for the Mac, else the computer's own id.
    public let id: String
    public let name: String
    /// "mac", or the driver that made it: "gcp", "existing" (a computer the person already had), "aws".
    public let kind: String
    /// The driver's name for it ("Google Cloud", "A computer you have"); nil for the Mac.
    public let driver: String?
    /// The mark the chip draws: "apple" for a Mac, else the driver's logo ("googleCloud", "linux").
    public let mark: String

    public init(id: String, name: String, kind: String, driver: String? = nil, mark: String) {
        self.id = id
        self.name = name
        self.kind = kind
        self.driver = driver
        self.mark = mark
    }

    /// This Mac, rather than another computer.
    public var isMac: Bool { kind == "mac" }
}

/// How far a running session's checklist has got: the steps done and the steps in all.
public struct RowProgress: Codable, Sendable, Hashable {
    public let done: Int
    public let total: Int

    public init(done: Int, total: Int) {
        self.done = done
        self.total = total
    }
}

/// One session in a list.
public struct SessionRow: Codable, Sendable, Hashable, Identifiable {
    public let id: String
    /// What the person calls it; a rename on this phone shows at once, before the Mac lists it so.
    public var title: String
    public let spaceId: String
    public let spaceName: String
    public let agent: String
    public let model: String?
    public let status: SessionStatus
    public let needsYou: Bool
    public let unread: Bool
    public let updatedAt: Millis
    /// The agent as the desktop names it ("Claude", "GitHub Copilot"); nil from a Phase 1 Mac.
    public let agentName: String?
    /// The mark the desktop draws for the agent: a vendor's ("claude", "openai") or a glyph ("bot").
    public let agentMark: String?
    /// The model as the desktop's chip names it ("Opus 5.5"), or its default's name while none is pinned.
    public let modelLabel: String?
    /// When the session was made; nil from a Mac before Plan 29.
    public let createdAt: Millis?
    /// The reasoning level pinned on the session, or nil for the model's own.
    public let effort: String?
    /// As the desktop stores it: a permission rung ("default", "acceptEdits", "bypassPermissions"), or
    /// the mode the session is in instead ("plan", "ask"). Nil from a Mac before Plan 29.
    public let permissionMode: String?
    /// When the conversation last moved: a message went out, or the agent answered or finished a turn.
    /// Unlike `updatedAt`, a change of settings or a rename does not move it. Nil from a Mac before Plan 29.
    public let activityAt: Millis?
    /// Pinned in the desktop's sidebar, so Home lists it in Pinned. Nil from a Mac before it said.
    public var pinned: Bool?
    /// The session that started it, where it is a sub-agent. Nil for the person's own sessions, and from
    /// a Mac before it said: such a row stands on its own.
    public let leadId: String?
    /// On a lead the Mac lists: how many sub-agents are its, which are not rows of their own. Nil for
    /// none, and from a Mac before it said.
    public let subagents: Int?
    /// On a lead the Mac lists: how many of its sub-agents wait on a request.
    public let subagentsWaiting: Int?
    /// On a lead the Mac lists: the sub-agent that has waited longest, which its row opens on.
    public let subagentWaiting: String?
    /// Being moved to another checkout, while `status` says running. Nil from a Mac before moves, and
    /// whenever it is not moving.
    public let moving: Bool?
    /// The goal it pursues, by where it stands and what it is. Nil for none, and from a Mac before goals.
    public let goal: GoalMark?
    /// A scheduled task's run started it. Nil for the person's own sessions, and from a Mac before it said.
    public let scheduled: Bool?
    public let teammateId: String?
    public let teammateHome: Bool?
    /// The computer it runs on, where that is not the Mac. Nil for the Mac's own sessions, and from a Mac
    /// before sessions ran elsewhere.
    public let computer: SessionComputer?
    /// Running, what it is doing now in the desktop's words ("Editing HomeView.swift"). Nil before its
    /// turn's first call, on any other row, and from an older Mac.
    public let doing: String?
    /// Running on the Mac, the branch its checkout is on. Nil outside git, and from an older Mac.
    public let branch: String?
    /// Running, how far its newest checklist has got. Nil with none, and from an older Mac.
    public let progress: RowProgress?

    public init(id: String, title: String, spaceId: String, spaceName: String, agent: String, model: String?,
                status: SessionStatus, needsYou: Bool, unread: Bool, updatedAt: Millis,
                agentName: String? = nil, agentMark: String? = nil, modelLabel: String? = nil,
                createdAt: Millis? = nil, effort: String? = nil, permissionMode: String? = nil, activityAt: Millis? = nil, pinned: Bool? = nil,
                leadId: String? = nil, subagents: Int? = nil, subagentsWaiting: Int? = nil, subagentWaiting: String? = nil,
                moving: Bool? = nil, goal: GoalMark? = nil, scheduled: Bool? = nil,
                teammateId: String? = nil, teammateHome: Bool? = nil, computer: SessionComputer? = nil,
                doing: String? = nil, branch: String? = nil, progress: RowProgress? = nil) {
        self.id = id
        self.title = title
        self.spaceId = spaceId
        self.spaceName = spaceName
        self.agent = agent
        self.model = model
        self.status = status
        self.needsYou = needsYou
        self.unread = unread
        self.updatedAt = updatedAt
        self.agentName = agentName
        self.agentMark = agentMark
        self.modelLabel = modelLabel
        self.createdAt = createdAt
        self.effort = effort
        self.permissionMode = permissionMode
        self.activityAt = activityAt
        self.pinned = pinned
        self.leadId = leadId
        self.subagents = subagents
        self.subagentsWaiting = subagentsWaiting
        self.subagentWaiting = subagentWaiting
        self.moving = moving
        self.goal = goal
        self.scheduled = scheduled
        self.teammateId = teammateId
        self.teammateHome = teammateHome
        self.computer = computer
        self.doing = doing
        self.branch = branch
        self.progress = progress
    }

    /// The computer to name on its row: one that is not the Mac. A Mac's row names none, as it always has.
    public var elsewhere: SessionComputer? { computer.flatMap { $0.isMac ? nil : $0 } }

    /// The status as this phone shows it: Moving while the Mac moves the session.
    public var shownStatus: SessionStatus { moving == true ? .moving : status }

    /// When the session last moved, as the Mac orders its lists: what a list of sessions is ordered by,
    /// and what a row's age says. An older Mac sends no `activityAt`, and its `updatedAt` stands in.
    public var lastActivity: Millis { activityAt ?? updatedAt }

    /// The agent's name: the Mac's, or this phone's own table where a Phase 1 Mac sent none.
    public var agentDisplayName: String { agentName ?? AgentNames.label(agent) }

    /// The model's name: the Mac's label, else its id; nil when neither is known.
    public var modelDisplayName: String? { modelLabel ?? model }

    private enum CodingKeys: String, CodingKey {
        case id, title, spaceId, spaceName, agent, model, status, needsYou, unread, updatedAt, agentName, agentMark, modelLabel
        case createdAt, effort, permissionMode, activityAt, pinned
        case leadId, subagents, subagentsWaiting, subagentWaiting
        case moving, goal, scheduled, teammateId, teammateHome, computer
        case doing, branch, progress
    }

    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        id = try c.decode(String.self, forKey: .id)
        title = (try? c.decodeIfPresent(String.self, forKey: .title)) ?? ""
        spaceId = (try? c.decodeIfPresent(String.self, forKey: .spaceId)) ?? ""
        spaceName = (try? c.decodeIfPresent(String.self, forKey: .spaceName)) ?? ""
        agent = (try? c.decodeIfPresent(String.self, forKey: .agent)) ?? ""
        model = try? c.decodeIfPresent(String.self, forKey: .model)
        status = (try? c.decodeIfPresent(SessionStatus.self, forKey: .status)) ?? .other("unknown")
        needsYou = (try? c.decodeIfPresent(Bool.self, forKey: .needsYou)) ?? false
        unread = (try? c.decodeIfPresent(Bool.self, forKey: .unread)) ?? false
        updatedAt = (try? c.decodeIfPresent(Millis.self, forKey: .updatedAt)) ?? 0
        agentName = try? c.decodeIfPresent(String.self, forKey: .agentName)
        agentMark = try? c.decodeIfPresent(String.self, forKey: .agentMark)
        modelLabel = try? c.decodeIfPresent(String.self, forKey: .modelLabel)
        createdAt = try? c.decodeIfPresent(Millis.self, forKey: .createdAt)
        effort = try? c.decodeIfPresent(String.self, forKey: .effort)
        permissionMode = try? c.decodeIfPresent(String.self, forKey: .permissionMode)
        activityAt = try? c.decodeIfPresent(Millis.self, forKey: .activityAt)
        pinned = try? c.decodeIfPresent(Bool.self, forKey: .pinned)
        leadId = try? c.decodeIfPresent(String.self, forKey: .leadId)
        subagents = try? c.decodeIfPresent(Int.self, forKey: .subagents)
        subagentsWaiting = try? c.decodeIfPresent(Int.self, forKey: .subagentsWaiting)
        subagentWaiting = try? c.decodeIfPresent(String.self, forKey: .subagentWaiting)
        moving = try? c.decodeIfPresent(Bool.self, forKey: .moving)
        goal = try? c.decodeIfPresent(GoalMark.self, forKey: .goal)
        scheduled = try? c.decodeIfPresent(Bool.self, forKey: .scheduled)
        teammateId = try? c.decodeIfPresent(String.self, forKey: .teammateId)
        teammateHome = try? c.decodeIfPresent(Bool.self, forKey: .teammateHome)
        computer = try? c.decodeIfPresent(SessionComputer.self, forKey: .computer)
        doing = try? c.decodeIfPresent(String.self, forKey: .doing)
        branch = try? c.decodeIfPresent(String.self, forKey: .branch)
        progress = try? c.decodeIfPresent(RowProgress.self, forKey: .progress)
    }

    public func encode(to encoder: Encoder) throws {
        var c = encoder.container(keyedBy: CodingKeys.self)
        try c.encode(id, forKey: .id)
        try c.encode(title, forKey: .title)
        try c.encode(spaceId, forKey: .spaceId)
        try c.encode(spaceName, forKey: .spaceName)
        try c.encode(agent, forKey: .agent)
        try c.encode(model, forKey: .model)
        try c.encode(status, forKey: .status)
        try c.encode(needsYou, forKey: .needsYou)
        try c.encode(unread, forKey: .unread)
        try c.encode(updatedAt, forKey: .updatedAt)
        try c.encodeIfPresent(agentName, forKey: .agentName)
        try c.encodeIfPresent(agentMark, forKey: .agentMark)
        try c.encodeIfPresent(modelLabel, forKey: .modelLabel)
        try c.encodeIfPresent(createdAt, forKey: .createdAt)
        try c.encodeIfPresent(effort, forKey: .effort)
        try c.encodeIfPresent(permissionMode, forKey: .permissionMode)
        try c.encodeIfPresent(activityAt, forKey: .activityAt)
        try c.encodeIfPresent(pinned, forKey: .pinned)
        try c.encodeIfPresent(leadId, forKey: .leadId)
        try c.encodeIfPresent(subagents, forKey: .subagents)
        try c.encodeIfPresent(subagentsWaiting, forKey: .subagentsWaiting)
        try c.encodeIfPresent(subagentWaiting, forKey: .subagentWaiting)
        try c.encodeIfPresent(moving, forKey: .moving)
        try c.encodeIfPresent(goal, forKey: .goal)
        try c.encodeIfPresent(scheduled, forKey: .scheduled)
        try c.encodeIfPresent(teammateId, forKey: .teammateId)
        try c.encodeIfPresent(teammateHome, forKey: .teammateHome)
        try c.encodeIfPresent(computer, forKey: .computer)
        try c.encodeIfPresent(doing, forKey: .doing)
        try c.encodeIfPresent(branch, forKey: .branch)
        try c.encodeIfPresent(progress, forKey: .progress)
    }

    /// The mode the session is in, read from its stored permission mode. Nil where the Mac did not say.
    public var mode: SessionMode? {
        permissionMode.map(SessionMode.of)
    }
}

/// Build, Plan or Ask: whether the agent changes things, plans first, or only answers. Plan and Ask
/// travel in the session's permission mode, so a session in either is not storing its permission rung.
public enum SessionMode: String, Codable, Sendable, Hashable, CaseIterable {
    case build, plan, ask

    /// The mode a stored permission mode puts a session in: anything but Plan or Ask is a rung, so Build.
    public static func of(_ permissionMode: String) -> SessionMode {
        switch permissionMode {
        case "plan": .plan
        case "ask": .ask
        default: .build
        }
    }
}

public struct QuestionOption: Codable, Sendable, Hashable {
    public let label: String
    public let description: String?
    /// What choosing it answers, where that is not the label (an MCP form's enum). Nil means the label.
    public let value: String?

    public init(label: String, description: String?, value: String? = nil) {
        self.label = label
        self.description = description
        self.value = value
    }

    /// What the answer carries when this option is picked.
    public var answerValue: String { value ?? label }
}

/// An answer to one question, as the desktop's card hands it back: one value, or several.
public enum AnswerValue: Codable, Sendable, Hashable {
    case one(String)
    case several([String])

    public init(from decoder: Decoder) throws {
        let container = try decoder.singleValueContainer()
        if let one = try? container.decode(String.self) {
            self = .one(one)
        } else {
            self = .several(try container.decode([String].self))
        }
    }

    public func encode(to encoder: Encoder) throws {
        var container = encoder.singleValueContainer()
        switch self {
        case .one(let value): try container.encode(value)
        case .several(let values): try container.encode(values)
        }
    }

    /// The answer as one line: several values joined with ", ", as the desktop's card writes them.
    public var text: String {
        switch self {
        case .one(let value): value
        case .several(let values): values.joined(separator: ", ")
        }
    }
}

public struct Question: Codable, Sendable, Hashable {
    public let question: String
    public let header: String
    public let multiSelect: Bool
    public let options: [QuestionOption]
    /// Whether an answer of the person's own is taken beside the options. The desktop's rule: yes
    /// unless the agent said no. A Mac that does not send it means yes.
    public let allowOther: Bool
    /// An answer the Mac keeps only a mark of. A Mac that does not send it means no.
    public let secret: Bool
    /// The key its answer goes under. A Phase 1 Mac sends none, and keys answers by the question's text.
    public let id: String?
    /// What kind of question the desktop's card says it is: "choice", "multi", "text", "confirm", or
    /// one this phone cannot answer ("model", "file", "branch", "time", "link"). Nil from a Phase 1 Mac.
    public let kind: String?
    /// It cannot be skipped on its own.
    public let required: Bool
    /// A line under the question: what a field is for, in the asker's words.
    public let detail: String?
    public let placeholder: String?
    /// The answer the asker suggests, already picked.
    public let defaultAnswer: AnswerValue?

    private enum CodingKeys: String, CodingKey {
        case question, header, multiSelect, options, allowOther, secret, id, kind, required, detail, placeholder
        case defaultAnswer = "default"
    }

    public init(question: String, header: String, multiSelect: Bool, options: [QuestionOption],
                allowOther: Bool = true, secret: Bool = false, id: String? = nil, kind: String? = nil, required: Bool = false,
                detail: String? = nil, placeholder: String? = nil, defaultAnswer: AnswerValue? = nil) {
        self.question = question
        self.header = header
        self.multiSelect = multiSelect
        self.options = options
        self.allowOther = allowOther
        self.secret = secret
        self.id = id
        self.kind = kind
        self.required = required
        self.detail = detail
        self.placeholder = placeholder
        self.defaultAnswer = defaultAnswer
    }

    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        question = try c.decode(String.self, forKey: .question)
        header = (try? c.decodeIfPresent(String.self, forKey: .header)) ?? ""
        multiSelect = (try? c.decodeIfPresent(Bool.self, forKey: .multiSelect)) ?? false
        options = (try? c.decodeIfPresent([QuestionOption].self, forKey: .options)) ?? []
        allowOther = (try? c.decodeIfPresent(Bool.self, forKey: .allowOther)) ?? true
        secret = (try? c.decodeIfPresent(Bool.self, forKey: .secret)) ?? false
        id = try? c.decodeIfPresent(String.self, forKey: .id)
        kind = try? c.decodeIfPresent(String.self, forKey: .kind)
        required = (try? c.decodeIfPresent(Bool.self, forKey: .required)) ?? false
        detail = try? c.decodeIfPresent(String.self, forKey: .detail)
        placeholder = try? c.decodeIfPresent(String.self, forKey: .placeholder)
        defaultAnswer = try? c.decodeIfPresent(AnswerValue.self, forKey: .defaultAnswer)
    }

    public func encode(to encoder: Encoder) throws {
        var c = encoder.container(keyedBy: CodingKeys.self)
        try c.encode(question, forKey: .question)
        try c.encode(header, forKey: .header)
        try c.encode(multiSelect, forKey: .multiSelect)
        try c.encode(options, forKey: .options)
        try c.encode(allowOther, forKey: .allowOther)
        try c.encode(secret, forKey: .secret)
        try c.encodeIfPresent(id, forKey: .id)
        try c.encodeIfPresent(kind, forKey: .kind)
        if required { try c.encode(required, forKey: .required) }
        try c.encodeIfPresent(detail, forKey: .detail)
        try c.encodeIfPresent(placeholder, forKey: .placeholder)
        try c.encodeIfPresent(defaultAnswer, forKey: .defaultAnswer)
    }

    /// A question with no options is answered in words alone.
    public var takesText: Bool { options.isEmpty || allowOther }

    /// The key `session.answer` puts its answer under.
    public var answerKey: String { id ?? question }

    /// The kinds this phone answers itself. The rest need the Mac's own pickers (a model, a file, a
    /// branch, a date) or a page opened on it, and say so.
    public var isAnswerableHere: Bool {
        guard let kind else { return true }
        return ["choice", "multi", "text", "confirm"].contains(kind)
    }
}

public struct PlanStep: Codable, Sendable, Hashable {
    public let text: String
    public let status: String

    public init(text: String, status: String) {
        self.text = text
        self.status = status
    }
}

public enum ToolState: String, Codable, Sendable, Hashable {
    case running, done, error
}

public enum RequestState: String, Codable, Sendable, Hashable {
    case pending, allowed, denied
}

/// One thing in a session's transcript. `key` names it; a later row with the same key replaces it.
public struct TranscriptRow: Codable, Sendable, Hashable, Identifiable {
    public enum Content: Sendable, Hashable {
        case user(text: String)
        case assistant(text: String, streaming: Bool)
        case thinking(text: String)
        case tool(name: String, summary: String, state: ToolState, detail: String?)
        case request(Request)
        case plan(text: String?, steps: [PlanStep]?)
        case notice(text: String)
        case error(text: String, hint: String?)
        /// A row this phone cannot draw: `kind` as sent, and `type` when the Mac named the event.
        case unknown(kind: String, type: String?)
    }

    public struct Request: Sendable, Hashable {
        public let requestId: String
        public let tool: String
        public let title: String
        public let summary: String
        /// On a permission: the whole command or path allowing it runs, when the Mac sent one. Nil when it
        /// runs more than one short line shows, and from a Mac before Today's rows.
        public let command: String?
        public let state: RequestState
        public let questions: [Question]?
        /// Who asks the questions: the agent's name, or "<name>'s MCP server".
        public let asker: String?
        /// What the asker said the questions are for.
        public let message: String?
        /// The answers given, once there are some, by question key — a secret one only as its mark.
        public let answers: [String: AnswerValue]?
        /// On a plan to approve (`ExitPlanMode`): the plan's text, and its steps where the agent kept them.
        public let plan: PendingPlan?

        public init(requestId: String, tool: String, title: String, summary: String, command: String? = nil, state: RequestState,
                    questions: [Question]?, asker: String? = nil, message: String? = nil, answers: [String: AnswerValue]? = nil,
                    plan: PendingPlan? = nil) {
            self.requestId = requestId
            self.tool = tool
            self.title = title
            self.summary = summary
            self.command = command
            self.state = state
            self.questions = questions
            self.asker = asker
            self.message = message
            self.answers = answers
            self.plan = plan
        }

        /// What the card asks for: questions to answer, a plan to approve, or a permission.
        public var kind: RequestKind {
            if let questions, !questions.isEmpty { return .questions(questions) }
            if tool == "ExitPlanMode" { return .plan }
            return .permission
        }
    }

    public enum RequestKind: Sendable, Hashable {
        case permission
        /// `ExitPlanMode`: answering it is how a session leaves Plan, so it is a plan to approve, not a
        /// permission to grant.
        case plan
        case questions([Question])
    }

    public let key: String
    public let seq: Int
    public let content: Content
    /// A notice of a turn's changes: the checkpoint `session.changes` opens them by.
    public let checkpointId: String?
    /// A notice of the files a turn made: each by its path on the Mac, which `session.file` previews.
    public let madeFiles: [MadeFile]?
    /// What the person sent with a message, each file by its path on the Mac, which `session.file`
    /// previews. Nil from a Mac before Plan 29, and on every other kind of row.
    public let sentFiles: [SentFile]?
    /// The panes the person handed over with a message, as cards. Nil from a Mac before tabs, and on
    /// every other kind of row.
    public let sentTabs: [TabCard]?
    /// A notice about moving the session: how far it has got, or how it ended. Nil on every other row.
    public let move: MoveMark?
    /// A notice's quieter second line: a move's paths, from and to, or the step a failed move stopped
    /// at and why. Nil from a Mac before moves, and on every other row.
    public let noticeDetail: String?
    /// A tool row that is a message to a teammate (`team_message`): who it went to and what it said.
    public let teammateCall: TeammateCall?
    /// The pictures a tool row shows: the one its call named by path (a `Read` of a screenshot) and the
    /// ones its result returned (a screenshot tool's), each a path `session.file` previews. Nil from a
    /// Mac before tool pictures, and on every other kind of row.
    public let toolMedia: [ToolPicture]?
    /// A user row another teammate wrote: that teammate's id. Its words stand under it, not in the
    /// person's bubble.
    public let fromTeammate: String?
    /// A notice that is a turn the session's goal started itself; its `noticeDetail` is the prompt
    /// Realm sent. Nil on every other row, and from a Mac before goals reached the phone.
    public let goalTurn: GoalTurn?
    /// A user row said aloud in voice mode and transcribed, on the Mac or on this phone: a misheard word
    /// is not a typo. False on every other row, and from a Mac before voice reached the phone.
    public let spoken: Bool

    public var id: String { key }

    public init(key: String, seq: Int, content: Content, checkpointId: String? = nil, madeFiles: [MadeFile]? = nil,
                sentFiles: [SentFile]? = nil, sentTabs: [TabCard]? = nil, move: MoveMark? = nil, noticeDetail: String? = nil,
                teammateCall: TeammateCall? = nil, toolMedia: [ToolPicture]? = nil, fromTeammate: String? = nil, goalTurn: GoalTurn? = nil,
                spoken: Bool = false) {
        self.key = key
        self.seq = seq
        self.content = content
        self.checkpointId = checkpointId
        self.madeFiles = madeFiles
        self.sentFiles = sentFiles
        self.sentTabs = sentTabs
        self.move = move
        self.noticeDetail = noticeDetail
        self.teammateCall = teammateCall
        self.toolMedia = toolMedia
        self.fromTeammate = fromTeammate
        self.goalTurn = goalTurn
        self.spoken = spoken
    }

    private enum CodingKeys: String, CodingKey {
        case key, seq, kind, type, goal, spoken
        case text, streaming, name, summary, state, detail
        case requestId, tool, title, command, questions, steps, hint
        case asker, message, answers, plan, checkpointId, files, move
        case toolMedia = "media"
        case sentFiles = "attachments"
        case sentTabs = "tabs"
        case teammateCall = "teammate"
        case fromTeammate = "teammateId"
    }

    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        key = try c.decode(String.self, forKey: .key)
        if let whole = try? c.decode(Int.self, forKey: .seq) {
            seq = whole
        } else {
            seq = Int((try? c.decode(Double.self, forKey: .seq)) ?? 0)
        }
        let kind = (try? c.decode(String.self, forKey: .kind)) ?? ""
        let type = try? c.decodeIfPresent(String.self, forKey: .type)
        // A kind this phone knows but whose fields do not parse is drawn as unknown, not dropped.
        content = (try? Self.decodeContent(kind: kind, c)) ?? .unknown(kind: kind, type: type)
        checkpointId = try? c.decodeIfPresent(String.self, forKey: .checkpointId)
        madeFiles = try? c.decodeIfPresent([MadeFile].self, forKey: .files)
        sentFiles = try? c.decodeIfPresent([SentFile].self, forKey: .sentFiles)
        sentTabs = try? c.decodeIfPresent([TabCard].self, forKey: .sentTabs)
        move = try? c.decodeIfPresent(MoveMark.self, forKey: .move)
        // A tool's `detail` is its content's own.
        noticeDetail = kind == "notice" ? try? c.decodeIfPresent(String.self, forKey: .detail) : nil
        teammateCall = try? c.decodeIfPresent(TeammateCall.self, forKey: .teammateCall)
        toolMedia = kind == "tool" ? try? c.decodeIfPresent([ToolPicture].self, forKey: .toolMedia) : nil
        fromTeammate = try? c.decodeIfPresent(String.self, forKey: .fromTeammate)
        goalTurn = kind == "notice" ? try? c.decodeIfPresent(GoalTurn.self, forKey: .goal) : nil
        spoken = kind == "user" && (try? c.decodeIfPresent(Bool.self, forKey: .spoken)) == true
    }

    private static func decodeContent(kind: String, _ c: KeyedDecodingContainer<CodingKeys>) throws -> Content {
        switch kind {
        case "user":
            return .user(text: try c.decode(String.self, forKey: .text))
        case "assistant":
            return .assistant(text: try c.decode(String.self, forKey: .text),
                              streaming: (try c.decodeIfPresent(Bool.self, forKey: .streaming)) ?? false)
        case "thinking":
            return .thinking(text: try c.decode(String.self, forKey: .text))
        case "tool":
            return .tool(name: try c.decode(String.self, forKey: .name),
                         summary: (try c.decodeIfPresent(String.self, forKey: .summary)) ?? "",
                         state: try c.decode(ToolState.self, forKey: .state),
                         detail: try c.decodeIfPresent(String.self, forKey: .detail))
        case "request":
            return .request(Request(
                requestId: try c.decode(String.self, forKey: .requestId),
                tool: (try c.decodeIfPresent(String.self, forKey: .tool)) ?? "",
                title: (try c.decodeIfPresent(String.self, forKey: .title)) ?? "",
                summary: (try c.decodeIfPresent(String.self, forKey: .summary)) ?? "",
                command: try? c.decodeIfPresent(String.self, forKey: .command),
                state: try c.decode(RequestState.self, forKey: .state),
                questions: try c.decodeIfPresent([Question].self, forKey: .questions),
                asker: try? c.decodeIfPresent(String.self, forKey: .asker),
                message: try? c.decodeIfPresent(String.self, forKey: .message),
                answers: try? c.decodeIfPresent([String: AnswerValue].self, forKey: .answers),
                plan: try? c.decodeIfPresent(PendingPlan.self, forKey: .plan)
            ))
        case "plan":
            return .plan(text: try c.decodeIfPresent(String.self, forKey: .text),
                         steps: try c.decodeIfPresent([PlanStep].self, forKey: .steps))
        case "notice":
            return .notice(text: try c.decode(String.self, forKey: .text))
        case "error":
            return .error(text: try c.decode(String.self, forKey: .text),
                          hint: try c.decodeIfPresent(String.self, forKey: .hint))
        default:
            return .unknown(kind: kind, type: try? c.decodeIfPresent(String.self, forKey: .type))
        }
    }

    public func encode(to encoder: Encoder) throws {
        var c = encoder.container(keyedBy: CodingKeys.self)
        try c.encode(key, forKey: .key)
        try c.encode(seq, forKey: .seq)
        switch content {
        case .user(let text):
            try c.encode("user", forKey: .kind)
            try c.encode(text, forKey: .text)
        case .assistant(let text, let streaming):
            try c.encode("assistant", forKey: .kind)
            try c.encode(text, forKey: .text)
            try c.encode(streaming, forKey: .streaming)
        case .thinking(let text):
            try c.encode("thinking", forKey: .kind)
            try c.encode(text, forKey: .text)
        case .tool(let name, let summary, let state, let detail):
            try c.encode("tool", forKey: .kind)
            try c.encode(name, forKey: .name)
            try c.encode(summary, forKey: .summary)
            try c.encode(state, forKey: .state)
            try c.encode(detail, forKey: .detail)
        case .request(let request):
            try c.encode("request", forKey: .kind)
            try c.encode(request.requestId, forKey: .requestId)
            try c.encode(request.tool, forKey: .tool)
            try c.encode(request.title, forKey: .title)
            try c.encode(request.summary, forKey: .summary)
            try c.encodeIfPresent(request.command, forKey: .command)
            try c.encode(request.state, forKey: .state)
            try c.encode(request.questions, forKey: .questions)
            try c.encodeIfPresent(request.asker, forKey: .asker)
            try c.encodeIfPresent(request.message, forKey: .message)
            try c.encodeIfPresent(request.answers, forKey: .answers)
            try c.encodeIfPresent(request.plan, forKey: .plan)
        case .plan(let text, let steps):
            try c.encode("plan", forKey: .kind)
            try c.encode(text, forKey: .text)
            try c.encode(steps, forKey: .steps)
        case .notice(let text):
            try c.encode("notice", forKey: .kind)
            try c.encode(text, forKey: .text)
        case .error(let text, let hint):
            try c.encode("error", forKey: .kind)
            try c.encode(text, forKey: .text)
            try c.encode(hint, forKey: .hint)
        case .unknown(let kind, let type):
            try c.encode(kind, forKey: .kind)
            try c.encodeIfPresent(type, forKey: .type)
        }
        try c.encodeIfPresent(checkpointId, forKey: .checkpointId)
        try c.encodeIfPresent(madeFiles, forKey: .files)
        try c.encodeIfPresent(sentFiles, forKey: .sentFiles)
        try c.encodeIfPresent(sentTabs, forKey: .sentTabs)
        try c.encodeIfPresent(move, forKey: .move)
        try c.encodeIfPresent(noticeDetail, forKey: .detail)
        try c.encodeIfPresent(teammateCall, forKey: .teammateCall)
        try c.encodeIfPresent(toolMedia, forKey: .toolMedia)
        try c.encodeIfPresent(fromTeammate, forKey: .fromTeammate)
        try c.encodeIfPresent(goalTurn, forKey: .goal)
        if spoken { try c.encode(true, forKey: .spoken) }
    }
}

/// A message an agent sent a teammate: the teammate, by its id where its space has it (nil for a
/// handle nobody there answers to), its handle, and the words as the teammate reads them.
public struct TeammateCall: Codable, Sendable, Hashable {
    public let id: String?
    public let handle: String
    public let message: String

    public init(id: String?, handle: String, message: String) {
        self.id = id
        self.handle = handle
        self.message = message
    }
}

/// A picture a tool row shows, by its path on the Mac.
public struct ToolPicture: Codable, Sendable, Hashable {
    public let path: String
    public let mime: String

    public init(path: String, mime: String) {
        self.path = path
        self.mime = mime
    }
}

/// Where a move of the session stands, on its notice: under way, done, or not made.
public enum MoveMark: String, Codable, Sendable, Hashable {
    case moving, moved, failed
}

/// A file sent with a message, by its path on the Mac.
public struct SentFile: Codable, Sendable, Hashable {
    public let path: String
    public let name: String
    public let mime: String

    public init(path: String, name: String, mime: String) {
        self.path = path
        self.name = name
        self.mime = mime
    }

    public var isImage: Bool { mime.hasPrefix("image/") }
}

/// The plan a request asks to have approved.
public struct PendingPlan: Codable, Sendable, Hashable {
    public let text: String?
    public let steps: [PlanStep]?

    public init(text: String?, steps: [PlanStep]?) {
        self.text = text
        self.steps = steps
    }
}

/// A file a turn made, by its path on the Mac.
public struct MadeFile: Codable, Sendable, Hashable {
    public let path: String
    public let size: Double

    public init(path: String, size: Double) {
        self.path = path
        self.size = size
    }

    /// The file's own name, the last part of its path.
    public var name: String { path.split(separator: "/").last.map(String.init) ?? path }
}

public struct MacInfo: Codable, Sendable, Hashable {
    public let name: String

    public init(name: String) {
        self.name = name
    }
}

/// What a space's icon is, as the desktop reads it.
public enum SpaceIconKind: Sendable, Hashable, Codable {
    /// A Hugeicons glyph, by name (`Space.glyph`).
    case glyph
    case emoji
    /// The person's own picture, which `space.icon` sends.
    case picture
    case other(String)

    public init(rawValue: String) {
        switch rawValue {
        case "glyph": self = .glyph
        case "emoji": self = .emoji
        case "picture": self = .picture
        default: self = .other(rawValue)
        }
    }

    public var rawValue: String {
        switch self {
        case .glyph: "glyph"
        case .emoji: "emoji"
        case .picture: "picture"
        case .other(let value): value
        }
    }

    public init(from decoder: Decoder) throws {
        self.init(rawValue: try decoder.singleValueContainer().decode(String.self))
    }

    public func encode(to encoder: Encoder) throws {
        var container = encoder.singleValueContainer()
        try container.encode(rawValue)
    }
}

public struct Space: Codable, Sendable, Hashable, Identifiable {
    public let id: String
    public let name: String
    public let icon: JSONValue?
    public let color: JSONValue?
    public let sessions: [SessionRow]
    public let more: Int
    /// What `icon` is; nil from a Phase 1 Mac.
    public let iconKind: SpaceIconKind?
    /// The glyph's name, when the icon is a glyph.
    public let glyph: String?
    /// The emoji as the Mac sent it.
    private let sentEmoji: String?
    /// The profile the space belongs to; nil from a Mac before Plan 29.
    public let profileId: String?

    private enum CodingKeys: String, CodingKey {
        case id, name, icon, color, sessions, more, iconKind, glyph, profileId
        case sentEmoji = "emoji"
    }

    public init(id: String, name: String, icon: JSONValue?, color: JSONValue?, sessions: [SessionRow], more: Int,
                iconKind: SpaceIconKind? = nil, glyph: String? = nil, emoji: String? = nil, profileId: String? = nil) {
        self.id = id
        self.name = name
        self.icon = icon
        self.color = color
        self.sessions = sessions
        self.more = more
        self.iconKind = iconKind
        self.glyph = glyph
        self.sentEmoji = emoji
        self.profileId = profileId
    }

    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        id = try c.decode(String.self, forKey: .id)
        name = (try? c.decodeIfPresent(String.self, forKey: .name)) ?? ""
        icon = try? c.decodeIfPresent(JSONValue.self, forKey: .icon)
        color = try? c.decodeIfPresent(JSONValue.self, forKey: .color)
        sessions = try c.decodeIfPresent([SessionRow].self, forKey: .sessions) ?? []
        more = (try? c.decodeIfPresent(Int.self, forKey: .more)) ?? 0
        iconKind = try? c.decodeIfPresent(SpaceIconKind.self, forKey: .iconKind)
        glyph = try? c.decodeIfPresent(String.self, forKey: .glyph)
        sentEmoji = try? c.decodeIfPresent(String.self, forKey: .sentEmoji)
        profileId = try? c.decodeIfPresent(String.self, forKey: .profileId)
    }

    public func encode(to encoder: Encoder) throws {
        var c = encoder.container(keyedBy: CodingKeys.self)
        try c.encode(id, forKey: .id)
        try c.encode(name, forKey: .name)
        try c.encodeIfPresent(icon, forKey: .icon)
        try c.encodeIfPresent(color, forKey: .color)
        try c.encode(sessions, forKey: .sessions)
        try c.encode(more, forKey: .more)
        try c.encodeIfPresent(iconKind, forKey: .iconKind)
        try c.encodeIfPresent(glyph, forKey: .glyph)
        try c.encodeIfPresent(sentEmoji, forKey: .sentEmoji)
        try c.encodeIfPresent(profileId, forKey: .profileId)
    }

    /// The space's emoji, when its icon is one: as the Mac read it, or from `emoji:<char>` where a
    /// Phase 1 Mac sent only the icon.
    public var emoji: String? {
        if let sentEmoji, !sentEmoji.isEmpty { return sentEmoji }
        guard let icon = icon?.stringValue, icon.hasPrefix("emoji:") else { return nil }
        let char = String(icon.dropFirst("emoji:".count))
        return char.isEmpty ? nil : char
    }

    /// The icon is the person's own picture, which `space.icon` sends.
    public var hasPicture: Bool { iconKind == .picture }
}

/// A profile, as the desktop's sidebar switches between them: a set of spaces.
public struct Profile: Codable, Sendable, Hashable, Identifiable {
    public let id: String
    public let name: String
    public let icon: String
    public let color: String
    /// What `icon` is: a glyph, an emoji or a picture.
    public let iconKind: SpaceIconKind?
    public let glyph: String?
    public let emoji: String?
    /// How many sessions in its spaces Needs you lists.
    public let needsYou: Int

    public init(id: String, name: String, icon: String = "", color: String = "", iconKind: SpaceIconKind? = nil,
                glyph: String? = nil, emoji: String? = nil, needsYou: Int = 0) {
        self.id = id
        self.name = name
        self.icon = icon
        self.color = color
        self.iconKind = iconKind
        self.glyph = glyph
        self.emoji = emoji
        self.needsYou = needsYou
    }

    private enum CodingKeys: String, CodingKey { case id, name, icon, color, iconKind, glyph, emoji, needsYou }

    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        id = try c.decode(String.self, forKey: .id)
        name = (try? c.decodeIfPresent(String.self, forKey: .name)) ?? ""
        icon = (try? c.decodeIfPresent(String.self, forKey: .icon)) ?? ""
        color = (try? c.decodeIfPresent(String.self, forKey: .color)) ?? ""
        iconKind = try? c.decodeIfPresent(SpaceIconKind.self, forKey: .iconKind)
        glyph = try? c.decodeIfPresent(String.self, forKey: .glyph)
        emoji = try? c.decodeIfPresent(String.self, forKey: .emoji)
        needsYou = (try? c.decodeIfPresent(Int.self, forKey: .needsYou)) ?? 0
    }
}

/// `home.get`
public struct Home: Codable, Sendable, Hashable {
    public let mac: MacInfo
    public let needsYou: [SessionRow]
    public let spaces: [Space]
    /// Every profile, in the desktop's order; nil from a Mac before Plan 29.
    public let profiles: [Profile]?
    /// The profile `recent` was gathered for, or nil for every profile.
    public let profileId: String?
    /// The listed sessions active most recently in that profile, newest first; nil from an older Mac.
    public let recent: [SessionRow]?
    public let forYou: [WorkPreview]?
    /// How many computers are on: the Mac, and each computer it lists that is running. Nil when the Mac
    /// could not say, and from an older Mac.
    public let computersOn: Int?

    public init(mac: MacInfo, needsYou: [SessionRow], spaces: [Space], profiles: [Profile]? = nil, profileId: String? = nil,
                recent: [SessionRow]? = nil, forYou: [WorkPreview]? = nil, computersOn: Int? = nil) {
        self.mac = mac
        self.needsYou = needsYou
        self.spaces = spaces
        self.profiles = profiles
        self.profileId = profileId
        self.recent = recent
        self.forYou = forYou
        self.computersOn = computersOn
    }
}

public enum WorkSection: String, Codable, Sendable, CaseIterable {
    case needsYou, newResults, working, recent

    public init(row: SessionRow) {
        if row.needsYou || row.status == .waiting || row.status == .error || (row.subagentsWaiting ?? 0) > 0 {
            self = .needsYou
        } else if row.status == .running || row.status == .moving {
            self = .working
        } else {
            self = row.unread ? .newResults : .recent
        }
    }
}

public struct WorkPreview: Codable, Sendable, Hashable {
    public let section: WorkSection
    public let count: Int
    public let sessions: [SessionRow]

    public init(section: WorkSection, count: Int, sessions: [SessionRow]) {
        self.section = section
        self.count = count
        self.sessions = sessions
    }
}

/// `space.sessions`: one page of a space's listed sessions, most recently active first.
public struct SpaceSessions: Codable, Sendable, Hashable {
    public let sessions: [SessionRow]
    /// More come after this page.
    public let more: Bool

    public init(sessions: [SessionRow], more: Bool) {
        self.sessions = sessions
        self.more = more
    }
}

/// One choice a picker offers: what is sent, and what is shown.
public struct Choice: Codable, Sendable, Hashable, Identifiable {
    public let id: String
    public let label: String

    public init(id: String, label: String) {
        self.id = id
        self.label = label
    }
}

/// A model an agent offers, as the desktop's picker names it. A nil `id` is the agent's own default.
public struct ModelChoice: Codable, Sendable, Hashable {
    public let id: String?
    public let label: String
    /// The reasoning levels this model takes, where it takes any.
    public let efforts: [Choice]?
    public let defaultEffort: String?

    public init(id: String?, label: String, efforts: [Choice]? = nil, defaultEffort: String? = nil) {
        self.id = id
        self.label = label
        self.efforts = efforts
        self.defaultEffort = defaultEffort
    }
}

/// What can be chosen for one agent: its models, reasoning levels, modes and permission rungs.
public struct AgentOptions: Codable, Sendable, Hashable {
    public let kind: String
    public let name: String
    /// Which mark the desktop draws for it, as `SessionRow.agentMark`.
    public let mark: String
    /// Installed and signed in, as far as the Mac's last look found; `note` says why not.
    public let available: Bool
    public let note: String?
    public let models: [ModelChoice]
    /// Reasoning levels that are the agent's own setting rather than a model's.
    public let efforts: [Choice]
    /// Which of those the agent runs while none is chosen, where it names one.
    public let defaultEffort: String?
    /// Build, then Plan and Ask where the agent has them.
    public let modes: [Choice]
    /// How freely the agent may act, least to most; empty where Realm cannot set it for this agent.
    public let permissions: [Choice]
    /// What Steer does to this agent's running turn, in words.
    public let steerNote: String

    public init(kind: String, name: String, mark: String, available: Bool = true, note: String? = nil, models: [ModelChoice],
                efforts: [Choice] = [], defaultEffort: String? = nil, modes: [Choice] = [], permissions: [Choice] = [], steerNote: String = "") {
        self.kind = kind
        self.name = name
        self.mark = mark
        self.available = available
        self.note = note
        self.models = models
        self.efforts = efforts
        self.defaultEffort = defaultEffort
        self.modes = modes
        self.permissions = permissions
        self.steerNote = steerNote
    }
}

/// What the Mac takes with one message.
public struct SendLimits: Codable, Sendable, Hashable {
    public let maxCount: Int
    public let maxBytes: Int
    public let maxTotalBytes: Int

    public init(maxCount: Int, maxBytes: Int, maxTotalBytes: Int) {
        self.maxCount = maxCount
        self.maxBytes = maxBytes
        self.maxTotalBytes = maxTotalBytes
    }
}

/// `session.options` and `session.configure`: a session's settings as the composer shows them, and what
/// each could be changed to.
public struct SessionOptions: Codable, Sendable, Hashable {
    public let agent: AgentOptions
    public let model: String?
    /// The model it runs on now as the chip names it: its default's name while none is pinned.
    public let modelLabel: String
    public let effort: String?
    public let permissionMode: String?
    /// What a message typed while a turn runs does on this Mac, unless the phone says otherwise.
    public let midTurn: Delivery
    public let attachments: SendLimits

    public init(agent: AgentOptions, model: String?, modelLabel: String, effort: String?, permissionMode: String?,
                midTurn: Delivery, attachments: SendLimits) {
        self.agent = agent
        self.model = model
        self.modelLabel = modelLabel
        self.effort = effort
        self.permissionMode = permissionMode
        self.midTurn = midTurn
        self.attachments = attachments
    }

    /// The mode the session is in.
    public var mode: SessionMode { permissionMode.map(SessionMode.of) ?? .build }

    /// The model it runs on now, among the agent's: the default's row while none is pinned.
    public var currentModel: ModelChoice? { agent.models.first { $0.id == model } }

    /// The reasoning levels the current model takes, else the agent's own; empty where there are none.
    public var efforts: [Choice] {
        if let efforts = currentModel?.efforts, !efforts.isEmpty { return efforts }
        return agent.efforts
    }

    /// The options as they will be once the Mac takes `changes`, by its rules (PROTOCOL.md §8): Plan and
    /// Ask travel as the permission mode, a rung without a mode is Build on that rung, and Build without
    /// one is the Mac's to choose, so it is left unknown until it answers.
    public func applying(_ changes: SessionChanges) -> SessionOptions {
        var model = model, modelLabel = modelLabel, effort = effort, permissionMode = permissionMode
        if let chosen = changes.model {
            model = chosen
            modelLabel = agent.models.first { $0.id == chosen }?.label ?? chosen ?? modelLabel
        }
        if let chosen = changes.effort { effort = chosen }
        switch (changes.mode, changes.permission) {
        case (.plan?, _): permissionMode = "plan"
        case (.ask?, _): permissionMode = "ask"
        case (_, let rung?): permissionMode = rung
        case (.build?, nil): if mode != .build { permissionMode = nil }
        case (nil, nil): break
        }
        return SessionOptions(agent: agent, model: model, modelLabel: modelLabel, effort: effort, permissionMode: permissionMode,
                              midTurn: midTurn, attachments: attachments)
    }
}

/// `agents.list`: the agents a new session could be given, the one the Mac starts with, and what one
/// message takes.
public struct AgentList: Codable, Sendable, Hashable {
    public let agents: [AgentOptions]
    public let defaultAgent: String?
    public let midTurn: Delivery
    public let attachments: SendLimits
    /// The model each agent's last message was sent on, which a new teammate starts on; nil for the
    /// agent's own default. Nil from a Mac before it.
    public let lastModels: [String: String?]?
    /// How freely a new teammate acts until the person chooses: one of the three rungs.
    public let teammatePermission: String?

    public init(agents: [AgentOptions], defaultAgent: String?, midTurn: Delivery, attachments: SendLimits,
                lastModels: [String: String?]? = nil, teammatePermission: String? = nil) {
        self.agents = agents
        self.defaultAgent = defaultAgent
        self.midTurn = midTurn
        self.attachments = attachments
        self.lastModels = lastModels
        self.teammatePermission = teammatePermission
    }
}

/// A file going to the Mac with a message, as `session.send` and `session.create` carry it.
public struct AttachmentUpload: Encodable, Sendable, Hashable {
    public let name: String
    public let mime: String
    /// The bytes, base64.
    public let data: String

    public init(name: String, mime: String, bytes: Data) {
        self.name = name
        self.mime = mime
        self.data = bytes.base64EncodedString()
    }
}

/// What `session.configure` changes. A field left nil stays as it is; `model: .some(nil)` puts the
/// agent's own default back.
public struct SessionChanges: Encodable, Sendable, Hashable {
    public var model: String??
    public var effort: String??
    public var mode: SessionMode?
    public var permission: String?

    public init(model: String?? = nil, effort: String?? = nil, mode: SessionMode? = nil, permission: String? = nil) {
        self.model = model
        self.effort = effort
        self.mode = mode
        self.permission = permission
    }

    private enum CodingKeys: String, CodingKey { case model, effort, mode, permission }

    public func encode(to encoder: Encoder) throws {
        var c = encoder.container(keyedBy: CodingKeys.self)
        if let model {
            if let model { try c.encode(model, forKey: .model) } else { try c.encodeNil(forKey: .model) }
        }
        if let effort {
            if let effort { try c.encode(effort, forKey: .effort) } else { try c.encodeNil(forKey: .effort) }
        }
        try c.encodeIfPresent(mode, forKey: .mode)
        try c.encodeIfPresent(permission, forKey: .permission)
    }
}

/// `session.open`
public struct OpenedSession: Codable, Sendable, Hashable {
    public let session: SessionRow
    public let rows: [TranscriptRow]
    public let hasMore: Bool
    /// The suggested next message (`prompt_hint`); nil when there is none, or from a Phase 1 Mac.
    public let hint: String?
    /// The messages waiting in the Mac's queue when the session opened; nil from a Mac before it said.
    public let queued: [QueuedMessage]?
    /// The move queued behind the turn or under way when it opened, or nil.
    public let move: PendingMove?
    /// The session's goal, or nil for none.
    public let goal: Goal?
    /// The agent's to-do list as it stands; nil from a Mac before it said.
    public let todos: [TodoItem]?

    public init(session: SessionRow, rows: [TranscriptRow], hasMore: Bool, hint: String? = nil, queued: [QueuedMessage]? = nil, move: PendingMove? = nil,
                goal: Goal? = nil, todos: [TodoItem]? = nil) {
        self.session = session
        self.rows = rows
        self.hasMore = hasMore
        self.hint = hint
        self.queued = queued
        self.move = move
        self.goal = goal
        self.todos = todos
    }
}

/// A message waiting in the Mac's queue for the turn it came during to end.
public struct QueuedMessage: Codable, Sendable, Hashable, Identifiable {
    public let id: String
    public let text: String
    /// Its files, by their paths on the Mac, which `session.file` previews.
    public let attachments: [SentFile]
    /// When it was queued.
    public let at: Millis
    /// Someone is editing it, on the Mac or a phone: nothing in the queue goes until the edit is saved or let go.
    public let held: Bool

    public init(id: String, text: String, attachments: [SentFile] = [], at: Millis, held: Bool = false) {
        self.id = id
        self.text = text
        self.attachments = attachments
        self.at = at
        self.held = held
    }
}

/// A sub-agent a session started: its own session, and how its work went.
public struct Subagent: Codable, Sendable, Hashable, Identifiable {
    public let session: SessionRow
    /// What it was asked to do.
    public let goal: String?
    public let startedAt: Millis
    /// When it finished; nil while it works.
    public let settledAt: Millis?
    /// "done", "failed", "stopped" and the like, as the desktop's Agents tab says it; nil while it works.
    public let outcome: String?
    /// Its last answer, the report its lead read.
    public let report: String?
    /// Why Realm stopped it itself, where it did.
    public let note: String?

    public var id: String { session.id }

    public init(session: SessionRow, goal: String?, startedAt: Millis, settledAt: Millis?, outcome: String?, report: String?, note: String?) {
        self.session = session
        self.goal = goal
        self.startedAt = startedAt
        self.settledAt = settledAt
        self.outcome = outcome
        self.report = report
        self.note = note
    }
}

/// A space's teammate, as its Team list names it: who it is, the session that is its chat, and what
/// its sidebar row shows. Everything after `chatId` is left out by a Mac from before teammates' rows
/// were drawn on a phone, and a part this phone cannot read is left out rather than the whole.
public struct Teammate: Codable, Sendable, Hashable, Identifiable {
    public let id: String
    public let spaceId: String
    public let name: String
    public let handle: String
    /// What it does, in the person's words.
    public let brief: String
    /// The space's Lead, listed first.
    public let lead: Bool
    /// Its chat, when it has one; `teammateChat` makes one for a teammate that has none.
    public let chatId: String?
    public let icon: TeammateIcon?
    public let state: TeammateState?
    /// When that state began; nil while idle.
    public let stateSince: Double?
    /// Its chat has something the person has not read.
    public let unread: Bool?
    /// The task it is working on, else the newest it started: what its row says it is doing.
    public let activity: String?
    public let activityAt: Double?
    public let agentKind: String?
    public let model: String?
    public let effort: String?
    public let permissionMode: String?
    /// The section of the Mac's Team list it sits in; nil at the top of it.
    public let group: String?
    /// Put away, off the Team list. Nil from a Mac before archiving reached the phone.
    public let archived: Bool?

    public init(id: String, spaceId: String, name: String, handle: String, brief: String, lead: Bool, chatId: String?,
                icon: TeammateIcon? = nil, state: TeammateState? = nil, stateSince: Double? = nil, unread: Bool? = nil,
                activity: String? = nil, activityAt: Double? = nil, agentKind: String? = nil, model: String? = nil,
                effort: String? = nil, permissionMode: String? = nil, group: String? = nil, archived: Bool? = nil) {
        self.id = id
        self.spaceId = spaceId
        self.name = name
        self.handle = handle
        self.brief = brief
        self.lead = lead
        self.chatId = chatId
        self.icon = icon
        self.state = state
        self.stateSince = stateSince
        self.unread = unread
        self.activity = activity
        self.activityAt = activityAt
        self.agentKind = agentKind
        self.model = model
        self.effort = effort
        self.permissionMode = permissionMode
        self.group = group
        self.archived = archived
    }

    private enum CodingKeys: String, CodingKey {
        case id, spaceId, name, handle, brief, lead, chatId, icon, state, stateSince, unread, activity, activityAt, agentKind, model, effort, permissionMode
        case group, archived
    }

    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        id = try c.decode(String.self, forKey: .id)
        spaceId = try c.decode(String.self, forKey: .spaceId)
        name = try c.decode(String.self, forKey: .name)
        handle = try c.decode(String.self, forKey: .handle)
        brief = try c.decode(String.self, forKey: .brief)
        lead = try c.decode(Bool.self, forKey: .lead)
        chatId = try c.decodeIfPresent(String.self, forKey: .chatId)
        icon = try? c.decodeIfPresent(TeammateIcon.self, forKey: .icon)
        state = try? c.decodeIfPresent(TeammateState.self, forKey: .state)
        stateSince = try? c.decodeIfPresent(Double.self, forKey: .stateSince)
        unread = try? c.decodeIfPresent(Bool.self, forKey: .unread)
        activity = try? c.decodeIfPresent(String.self, forKey: .activity)
        activityAt = try? c.decodeIfPresent(Double.self, forKey: .activityAt)
        agentKind = try? c.decodeIfPresent(String.self, forKey: .agentKind)
        model = try? c.decodeIfPresent(String.self, forKey: .model)
        effort = try? c.decodeIfPresent(String.self, forKey: .effort)
        permissionMode = try? c.decodeIfPresent(String.self, forKey: .permissionMode)
        group = try? c.decodeIfPresent(String.self, forKey: .group)
        archived = try? c.decodeIfPresent(Bool.self, forKey: .archived)
    }
}

/// A new teammate as the New teammate sheet makes it (`teammate.create`). A handle left nil is made
/// from the name on the Mac.
public struct NewTeammate: Encodable, Sendable, Hashable {
    public var spaceId: String
    public var name: String
    public var handle: String?
    public var brief: String
    public var icon: TeammateIcon
    public var agentKind: String
    /// Nil for the agent's own default.
    public var model: String?
    public var effort: String?
    public var permissionMode: String
    public var lead: Bool

    public init(spaceId: String, name: String, handle: String? = nil, brief: String = "", icon: TeammateIcon, agentKind: String,
                model: String? = nil, effort: String? = nil, permissionMode: String = "default", lead: Bool = false) {
        self.spaceId = spaceId
        self.name = name
        self.handle = handle
        self.brief = brief
        self.icon = icon
        self.agentKind = agentKind
        self.model = model
        self.effort = effort
        self.permissionMode = permissionMode
        self.lead = lead
    }
}

/// One place in a space's Team list, as `teammates.reorder` takes the whole of it.
public struct TeamPlace: Codable, Sendable, Hashable {
    public let id: String
    public let group: String?

    public init(id: String, group: String?) {
        self.id = id
        self.group = group
    }

    public func encode(to encoder: Encoder) throws {
        var c = encoder.container(keyedBy: CodingKeys.self)
        try c.encode(id, forKey: .id)
        // The top of the list is sent as null, which the Mac needs to see.
        try c.encode(group, forKey: .group)
    }
}

/// A teammate's mark: one flat shape in one colour, by the desktop's names for them. A shape or a colour
/// this phone does not know is drawn as the nearest it has (`TeammateMark`), never refused.
public struct TeammateIcon: Codable, Sendable, Hashable {
    public let shape: String
    public let color: String

    public init(shape: String, color: String) {
        self.shape = shape
        self.color = color
    }
}

/// Where a teammate stands, as its sidebar row's dot says it. A state this phone does not know reads
/// as idle.
public enum TeammateState: String, Codable, Sendable, Hashable {
    case idle
    case working
    case needsYou = "needs-you"

    public init(from decoder: Decoder) throws {
        self = Self(rawValue: try decoder.singleValueContainer().decode(String.self)) ?? .idle
    }
}

/// A change to a teammate from its Edit sheet (`teammate.update`): only what was changed is sent.
public struct TeammateEdit: Encodable, Sendable, Hashable {
    public var name: String?
    public var brief: String?
    public var icon: TeammateIcon?
    public var agentKind: String?
    /// `.some(nil)` for the agent's own default.
    public var model: String??
    public var effort: String??
    public var permissionMode: String?
    public var lead: Bool?

    public init(name: String? = nil, brief: String? = nil, icon: TeammateIcon? = nil, agentKind: String? = nil, model: String?? = nil,
                effort: String?? = nil, permissionMode: String? = nil, lead: Bool? = nil) {
        self.name = name
        self.brief = brief
        self.icon = icon
        self.agentKind = agentKind
        self.model = model
        self.effort = effort
        self.permissionMode = permissionMode
        self.lead = lead
    }

    public var isEmpty: Bool { self == TeammateEdit() }

    private enum CodingKeys: String, CodingKey { case name, brief, icon, agentKind, model, effort, permissionMode, lead }

    public func encode(to encoder: Encoder) throws {
        var c = encoder.container(keyedBy: CodingKeys.self)
        try c.encodeIfPresent(name, forKey: .name)
        try c.encodeIfPresent(brief, forKey: .brief)
        try c.encodeIfPresent(icon, forKey: .icon)
        try c.encodeIfPresent(agentKind, forKey: .agentKind)
        // A model or level set back to the default is sent as null; one not touched is not sent.
        if let model { try c.encode(model, forKey: .model) }
        if let effort { try c.encode(effort, forKey: .effort) }
        try c.encodeIfPresent(permissionMode, forKey: .permissionMode)
        try c.encodeIfPresent(lead, forKey: .lead)
    }
}

/// What a session's info sheet says beyond its row: where it runs, what its turns have cost, and its
/// files. A Mac leaves out what it does not know, and a part this phone cannot read is left out with it
/// rather than the whole.
public struct SessionInfo: Codable, Sendable, Hashable {
    public let runsOn: RunsOn?
    public let usage: SessionUsage?
    /// Newest first.
    public let files: [SessionFile]?

    public init(runsOn: RunsOn?, usage: SessionUsage?, files: [SessionFile]?) {
        self.runsOn = runsOn
        self.usage = usage
        self.files = files
    }

    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        runsOn = try? c.decodeIfPresent(RunsOn.self, forKey: .runsOn)
        usage = try? c.decodeIfPresent(SessionUsage.self, forKey: .usage)
        files = try? c.decodeIfPresent([SessionFile].self, forKey: .files)
    }
}

/// Where a session runs: the computer, and the checkout on it.
public struct RunsOn: Codable, Sendable, Hashable {
    /// The computer's name: the Mac's own, or another computer's ("build-box").
    public let machine: String
    /// The computer, as the desktop's machine chip names it. Nil from a Mac before sessions ran elsewhere,
    /// whose sessions all ran on it.
    public let computer: SessionComputer?
    /// "primary" for the space's own folder, "checkout" for another checkout of it, "worktree" for a git
    /// worktree Realm made.
    public let checkout: String
    /// The checkout's folder, under `~` where it is in the person's home. On another computer, the
    /// project's path there, or "Realm's own folder" when it runs in none.
    public let folder: String
    /// Nil until something on the Mac has asked git.
    public let branch: String?

    public init(machine: String, computer: SessionComputer? = nil, checkout: String, folder: String, branch: String?) {
        self.machine = machine
        self.computer = computer
        self.checkout = checkout
        self.folder = folder
        self.branch = branch
    }

    private enum CodingKeys: String, CodingKey { case machine, computer, checkout, folder, branch }

    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        machine = try c.decode(String.self, forKey: .machine)
        computer = try? c.decodeIfPresent(SessionComputer.self, forKey: .computer)
        checkout = try c.decode(String.self, forKey: .checkout)
        folder = try c.decode(String.self, forKey: .folder)
        branch = try c.decodeIfPresent(String.self, forKey: .branch)
    }

    /// The computer it runs on where that is not the Mac; nil on the Mac, and from a Mac before sessions ran elsewhere.
    public var elsewhere: SessionComputer? { computer.flatMap { $0.isMac ? nil : $0 } }
}

/// What a session's turns have cost, as the desktop's Usage page counts it. Input counts cached input too.
public struct SessionUsage: Codable, Sendable, Hashable {
    public let costUsd: Double
    /// Some of the cost is the catalog's list price for tokens the agent reported, not dollars it stated.
    public let estimated: Bool
    public let inputTokens: Double
    public let outputTokens: Double
    public let turns: Int

    public init(costUsd: Double, estimated: Bool, inputTokens: Double, outputTokens: Double, turns: Int) {
        self.costUsd = costUsd
        self.estimated = estimated
        self.inputTokens = inputTokens
        self.outputTokens = outputTokens
        self.turns = turns
    }
}

/// A file a session's turns made, or one sent to it: one `session.file` previews.
public struct SessionFile: Codable, Sendable, Hashable, Identifiable {
    public let path: String
    public let name: String
    /// Bytes, where the turn that made it said.
    public let size: Double?
    public let sent: Bool
    public let at: Millis

    public var id: String { path }

    public init(path: String, name: String, size: Double?, sent: Bool, at: Millis) {
        self.path = path
        self.name = name
        self.size = size
        self.sent = sent
        self.at = at
    }
}

/// One window of a plan's quota: how much of it is used, and when it starts again.
public struct PlanWindow: Codable, Sendable, Hashable, Identifiable {
    public let id: String
    public let label: String
    /// Percent used, 0 to 100; nil when the provider named the window but not how full it is.
    public let usedPercent: Double?
    public let resetsAt: Millis?

    public init(id: String, label: String, usedPercent: Double?, resetsAt: Millis?) {
        self.id = id
        self.label = label
        self.usedPercent = usedPercent
        self.resetsAt = resetsAt
    }
}

/// One agent's plan, as the desktop's Usage page shows it.
public struct PlanLimits: Codable, Sendable, Hashable, Identifiable {
    public let agent: String
    public let agentName: String
    public let agentMark: String
    /// The provider's name for the tier ("max", "pro").
    public let plan: String?
    public let windows: [PlanWindow]
    /// The provider's warning, in the desktop's words.
    public let alert: String?
    /// How far the warning goes: "approaching" or "exceeded"; nil without one, or from an older Mac.
    public let alertLevel: String?
    /// The window the warning is about; nil for every window.
    public let alertWindow: String?
    /// Why there are no windows to show.
    public let unavailable: String?
    /// When this was last heard from the provider.
    public let at: Millis

    public var id: String { agent }

    public init(agent: String, agentName: String, agentMark: String, plan: String?, windows: [PlanWindow], alert: String?,
                alertLevel: String? = nil, alertWindow: String? = nil, unavailable: String?, at: Millis) {
        self.agent = agent
        self.agentName = agentName
        self.agentMark = agentMark
        self.plan = plan
        self.windows = windows
        self.alert = alert
        self.alertLevel = alertLevel
        self.alertWindow = alertWindow
        self.unavailable = unavailable
        self.at = at
    }

    /// Whether a window carries the warning, as the page draws it: the one named, or every one where
    /// none was.
    public func warns(_ window: PlanWindow) -> Bool {
        alertLevel != nil && (alertWindow == nil || alertWindow == window.id)
    }
}

/// What is spent this calendar month, and the budget set for it on the Mac, in US dollars.
public struct Spend: Codable, Sendable, Hashable {
    public struct Session: Codable, Sendable, Hashable, Identifiable {
        public let id: String
        public let title: String
        public let spaceName: String
        public let cost: Double

        public init(id: String, title: String, spaceName: String, cost: Double) {
            self.id = id
            self.title = title
            self.spaceName = spaceName
            self.cost = cost
        }
    }

    public let monthToDate: Double
    public let budget: Double?
    /// The heaviest sessions this month, most expensive first.
    public let topSessions: [Session]

    public init(monthToDate: Double, budget: Double?, topSessions: [Session]) {
        self.monthToDate = monthToDate
        self.budget = budget
        self.topSessions = topSessions
    }
}

/// `usage.get`
public struct Usage: Codable, Sendable, Hashable {
    public let limits: [PlanLimits]
    public let spend: Spend

    public init(limits: [PlanLimits], spend: Spend) {
        self.limits = limits
        self.spend = spend
    }
}

/// A computer the desktop lists (`computers.list`): this Mac first, then the rest in the desktop's order.
public struct Computer: Codable, Sendable, Hashable, Identifiable {
    /// "local" for the Mac, else the computer's own id.
    public let id: String
    public let name: String
    /// "mac", or the driver that made it: "gcp", "existing", "aws", "blaxel".
    public let kind: String
    /// The driver's name for it ("Google Cloud", "A computer you have"); nil for the Mac.
    public let driver: String?
    /// The mark the desktop's chip draws: "apple" for a Mac, else the driver's logo.
    public let mark: String
    /// The line under its name on the desktop: this Mac's model and chip, or a computer's driver,
    /// region and state ("Google Cloud · us-central1 · Running").
    public let line: String
    /// This Mac, or a computer whose provider says it is running.
    public let on: Bool
    /// "Setting up" or "Not set up", while setting Realm up on it is not done.
    public let note: String?
    /// The sessions working or waiting on it, most recently active first.
    public let sessions: [Session]

    public struct Session: Codable, Sendable, Hashable, Identifiable {
        public let id: String
        public let title: String
        public let spaceName: String
        public let status: SessionStatus

        public init(id: String, title: String, spaceName: String, status: SessionStatus) {
            self.id = id
            self.title = title
            self.spaceName = spaceName
            self.status = status
        }
    }

    public init(id: String, name: String, kind: String, driver: String? = nil, mark: String, line: String, on: Bool,
                note: String? = nil, sessions: [Session] = []) {
        self.id = id
        self.name = name
        self.kind = kind
        self.driver = driver
        self.mark = mark
        self.line = line
        self.on = on
        self.note = note
        self.sessions = sessions
    }

    /// This Mac, rather than another computer.
    public var isMac: Bool { kind == "mac" }
}

/// Something a team's role handed back for the person to approve (Teams ▸ Review).
public struct ReviewSummary: Codable, Sendable, Hashable, Identifiable {
    public let id: String
    public let spaceId: String
    public let spaceName: String
    public let roleName: String?
    public let title: String
    /// The desktop's kind ("message", "post", "document", …) and state ("open", "approved", …).
    public let kind: String
    public let state: String
    public let itemCount: Int
    /// Who the first item goes to, where it names someone.
    public let to: String?
    public let channels: [String]
    /// The person's last note, from asking for changes.
    public let note: String?
    /// The role's session, which opens like any other.
    public let sessionId: String?
    public let updatedAt: Millis

    public init(id: String, spaceId: String, spaceName: String, roleName: String?, title: String, kind: String, state: String,
                itemCount: Int, to: String?, channels: [String], note: String?, sessionId: String?, updatedAt: Millis) {
        self.id = id
        self.spaceId = spaceId
        self.spaceName = spaceName
        self.roleName = roleName
        self.title = title
        self.kind = kind
        self.state = state
        self.itemCount = itemCount
        self.to = to
        self.channels = channels
        self.note = note
        self.sessionId = sessionId
        self.updatedAt = updatedAt
    }
}

/// `review.get`: a review and the drafts it asks to send.
public struct ReviewDetail: Codable, Sendable, Hashable {
    public struct Item: Codable, Sendable, Hashable, Identifiable {
        public let id: String
        public let title: String?
        /// The draft itself (Markdown where the desktop draws Markdown).
        public let body: String
        public let channel: String?
        public let to: String?
        /// Pictures that go with it, which `review.file` previews.
        public let files: [SentFile]

        public init(id: String, title: String?, body: String, channel: String?, to: String?, files: [SentFile]) {
            self.id = id
            self.title = title
            self.body = body
            self.channel = channel
            self.to = to
            self.files = files
        }
    }

    public let review: ReviewSummary
    public let items: [Item]

    public init(review: ReviewSummary, items: [Item]) {
        self.review = review
        self.items = items
    }
}

/// What `review.decide` does with a review.
public enum ReviewDecision: String, Codable, Sendable {
    case approve
    /// Asks the role for changes, with a note.
    case changes
    case reject
}

/// A scheduled task (the desktop's Scheduled page), with how its last run went.
public struct ScheduledTask: Codable, Sendable, Hashable, Identifiable {
    public struct LastRun: Codable, Sendable, Hashable {
        /// Its state in the desktop's words.
        public let state: String
        /// The session it ran in.
        public let sessionId: String?
        public let unread: Bool
        /// Why it failed, from a Mac that says.
        public let error: String?

        public init(state: String, sessionId: String?, unread: Bool, error: String? = nil) {
            self.state = state
            self.sessionId = sessionId
            self.unread = unread
            self.error = error
        }
    }

    public let id: String
    public let spaceId: String
    public let spaceName: String
    public let title: String
    /// When it runs, in words ("Every weekday at 9:00"), as the desktop says it.
    public let when: String
    public let enabled: Bool
    public let nextRunAt: Millis?
    public let lastRunAt: Millis?
    public let lastRun: LastRun?
    /// What each run is told. This and everything under it are nil from a Mac too old to change a task
    /// from here.
    public let goal: String?
    public let cron: String?
    public let cadence: TaskCadence?
    /// What its runs start on; a teammate's check-in has none, and runs in its chat.
    public let agentKind: String?
    public let model: String?
    public let effort: String?
    public let newSessionPerRun: Bool?
    public let archiveSucceeded: Bool?
    /// The last time an occurrence did not run.
    public let lastSkippedAt: Millis?
    /// The teammate whose check-in this is.
    public let teammateId: String?

    public init(id: String, spaceId: String, spaceName: String, title: String, when: String, enabled: Bool, nextRunAt: Millis?,
                lastRunAt: Millis?, lastRun: LastRun?, goal: String? = nil, cron: String? = nil, cadence: TaskCadence? = nil,
                agentKind: String? = nil, model: String? = nil, effort: String? = nil, newSessionPerRun: Bool? = nil,
                archiveSucceeded: Bool? = nil, lastSkippedAt: Millis? = nil, teammateId: String? = nil) {
        self.id = id
        self.spaceId = spaceId
        self.spaceName = spaceName
        self.title = title
        self.when = when
        self.enabled = enabled
        self.nextRunAt = nextRunAt
        self.lastRunAt = lastRunAt
        self.lastRun = lastRun
        self.goal = goal
        self.cron = cron
        self.cadence = cadence
        self.agentKind = agentKind
        self.model = model
        self.effort = effort
        self.newSessionPerRun = newSessionPerRun
        self.archiveSucceeded = archiveSucceeded
        self.lastSkippedAt = lastSkippedAt
        self.teammateId = teammateId
    }
}

/// `session.changes`: the files one turn changed.
public struct TurnChanges: Codable, Sendable, Hashable {
    public let checkpointId: String
    public let files: [ChangedFile]
    /// How many it changed, which may be more than `files` lists.
    public let totalFiles: Int

    public init(checkpointId: String, files: [ChangedFile], totalFiles: Int) {
        self.checkpointId = checkpointId
        self.files = files
        self.totalFiles = totalFiles
    }
}

/// One file a turn changed, as git counted it. Lines are nil for a binary file.
public struct ChangedFile: Codable, Sendable, Hashable {
    public let path: String
    public let oldPath: String?
    /// "added", "modified", "deleted", "renamed" or "type-changed".
    public let status: String
    public let additions: Int?
    public let deletions: Int?

    public init(path: String, oldPath: String?, status: String, additions: Int?, deletions: Int?) {
        self.path = path
        self.oldPath = oldPath
        self.status = status
        self.additions = additions
        self.deletions = deletions
    }
}

/// `session.diff`: one page of a file's unified diff. `lines[i]` is line `from + i` of `total`; `next`
/// is the next page's `from`, nil on the last page.
public struct DiffPage: Codable, Sendable, Hashable {
    public let path: String
    public let oldPath: String?
    public let status: String
    public let binary: Bool
    public let additions: Int
    public let deletions: Int
    public let lines: [String]
    public let from: Int
    public let next: Int?
    public let total: Int
    /// The Mac stopped reading the patch at its own ceiling, `truncatedReason` says which.
    public let truncated: Bool
    public let truncatedReason: String?

    /// What a line of a unified diff is, by its first character.
    public enum LineKind: Sendable, Hashable {
        case fileHeader, hunkHeader, added, removed, context, note
    }

    public static func kind(of line: String) -> LineKind {
        if line.hasPrefix("+++ ") || line.hasPrefix("--- ") { return .fileHeader }
        if line.hasPrefix("@@") { return .hunkHeader }
        if line.hasPrefix("+") { return .added }
        if line.hasPrefix("-") { return .removed }
        if line.hasPrefix("\\") { return .note }
        return .context
    }
}

/// `session.file`: what the phone may see of a file a turn made.
public struct FilePreview: Decodable, Sendable, Hashable {
    public enum Preview: Sendable, Hashable {
        /// A JPEG no larger than 1024 pixels on its longer side.
        case image(mime: String, data: Data)
        case text(String, truncated: Bool)
        /// Nothing to show here, and why.
        case none(reason: String)
        /// A preview this phone does not know.
        case unknown(kind: String)
    }

    public let path: String
    public let name: String
    public let size: Double
    public let mime: String
    public let preview: Preview

    private enum CodingKeys: String, CodingKey { case path, name, size, mime, preview }
    private enum PreviewKeys: String, CodingKey { case kind, mime, data, text, truncated, reason }

    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        path = try c.decode(String.self, forKey: .path)
        name = (try? c.decodeIfPresent(String.self, forKey: .name)) ?? ""
        size = (try? c.decodeIfPresent(Double.self, forKey: .size)) ?? 0
        mime = (try? c.decodeIfPresent(String.self, forKey: .mime)) ?? ""
        let p = try c.nestedContainer(keyedBy: PreviewKeys.self, forKey: .preview)
        let kind = (try? p.decode(String.self, forKey: .kind)) ?? ""
        switch kind {
        case "image":
            guard let data = Data(base64Encoded: try p.decode(String.self, forKey: .data)) else {
                preview = .none(reason: "The picture did not arrive whole.")
                return
            }
            preview = .image(mime: (try? p.decode(String.self, forKey: .mime)) ?? "image/jpeg", data: data)
        case "text":
            preview = .text(try p.decode(String.self, forKey: .text), truncated: (try? p.decode(Bool.self, forKey: .truncated)) ?? false)
        case "none":
            preview = .none(reason: (try? p.decode(String.self, forKey: .reason)) ?? "")
        default:
            preview = .unknown(kind: kind)
        }
    }
}

/// `session.fileData`: a piece of a file's own bytes, starting at byte `from`; `next` is where the next
/// piece starts, nil once this one ends the file.
public struct FilePiece: Decodable, Sendable, Hashable {
    public let path: String
    public let name: String
    public let size: Int
    public let mime: String
    public let from: Int
    public let data: Data
    public let next: Int?
    /// When the file last changed, on the Mac; nil from a Mac that does not say.
    public let modifiedAt: Millis?

    private enum CodingKeys: String, CodingKey { case path, name, size, mime, from, data, next, modifiedAt }

    public init(path: String, name: String, size: Int, mime: String, from: Int, data: Data, next: Int?, modifiedAt: Millis? = nil) {
        self.modifiedAt = modifiedAt
        self.path = path
        self.name = name
        self.size = size
        self.mime = mime
        self.from = from
        self.data = data
        self.next = next
    }

    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        path = try c.decode(String.self, forKey: .path)
        name = (try? c.decodeIfPresent(String.self, forKey: .name)) ?? ""
        size = try c.decode(Int.self, forKey: .size)
        mime = (try? c.decodeIfPresent(String.self, forKey: .mime)) ?? ""
        from = try c.decode(Int.self, forKey: .from)
        guard let data = Data(base64Encoded: try c.decode(String.self, forKey: .data)) else {
            throw DecodingError.dataCorruptedError(forKey: .data, in: c, debugDescription: "not base64")
        }
        self.data = data
        next = try c.decodeIfPresent(Int.self, forKey: .next)
        modifiedAt = try c.decodeIfPresent(Millis.self, forKey: .modifiedAt)
    }
}

/// `space.icon`: a space's own picture.
public struct SpacePicture: Decodable, Sendable, Hashable {
    public let mime: String
    public let data: Data

    private enum CodingKeys: String, CodingKey { case mime, data }

    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        mime = try c.decode(String.self, forKey: .mime)
        guard let data = Data(base64Encoded: try c.decode(String.self, forKey: .data)) else {
            throw DecodingError.dataCorruptedError(forKey: .data, in: c, debugDescription: "not base64")
        }
        self.data = data
    }
}

/// `session.screens`: a simulator or a machine open in a session's space, which the phone can watch.
public struct SessionScreen: Codable, Sendable, Hashable, Identifiable {
    public enum Kind: String, Codable, Sendable, Hashable {
        case simulator, machine
    }

    public let id: String
    public let kind: Kind
    /// What its pane is called: "iPhone 17 Pro", a machine's name.
    public let name: String
    /// A second line a person reads: the simulator's platform, the machine's kind in words.
    public let detail: String?
    /// There is a picture to ask for now.
    public let live: Bool

    public init(id: String, kind: Kind, name: String, detail: String?, live: Bool) {
        self.id = id
        self.kind = kind
        self.name = name
        self.detail = detail
        self.live = live
    }
}

/// `session.screen`: one picture of a screen, a JPEG kept small enough to ask for every second or two.
public struct ScreenFrame: Decodable, Sendable, Hashable {
    public let mime: String
    public let data: Data
    public let width: Double
    public let height: Double
    public let capturedAt: Millis

    private enum CodingKeys: String, CodingKey { case mime, data, width, height, capturedAt }

    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        mime = (try? c.decode(String.self, forKey: .mime)) ?? "image/jpeg"
        guard let data = Data(base64Encoded: try c.decode(String.self, forKey: .data)) else {
            throw DecodingError.dataCorruptedError(forKey: .data, in: c, debugDescription: "not base64")
        }
        self.data = data
        width = (try? c.decode(Double.self, forKey: .width)) ?? 0
        height = (try? c.decode(Double.self, forKey: .height)) ?? 0
        capturedAt = (try? c.decode(Millis.self, forKey: .capturedAt)) ?? 0
    }
}

/// `session.panes`: a browser pane open in a session's space, which the phone can watch.
public struct BrowserPane: Decodable, Sendable, Hashable, Identifiable {
    public let id: String
    /// What its tab is called: the page's title.
    public let name: String
    /// The address it shows, "" for a blank tab.
    public let url: String
    /// The page's own icon, as the tab draws it.
    public let favicon: Data?
    /// Its page is loaded in one of the Mac's windows, so there is a picture to ask for.
    public let live: Bool

    private enum CodingKeys: String, CodingKey { case id, name, url, favicon, live }
    private struct Icon: Decodable { let data: String }

    public init(id: String, name: String, url: String, favicon: Data? = nil, live: Bool) {
        self.id = id
        self.name = name
        self.url = url
        self.favicon = favicon
        self.live = live
    }

    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        id = try c.decode(String.self, forKey: .id)
        name = try c.decode(String.self, forKey: .name)
        url = (try? c.decode(String.self, forKey: .url)) ?? ""
        // An icon that is not base64 is no icon: the row draws the kind's glyph.
        favicon = (try? c.decode(Icon.self, forKey: .favicon)).flatMap { Data(base64Encoded: $0.data) }
        live = (try? c.decode(Bool.self, forKey: .live)) ?? false
    }
}

/// `session.panes`: a terminal open in a session's space, whose output the phone can follow.
public struct TerminalPane: Decodable, Sendable, Hashable, Identifiable {
    public let id: String
    /// What its pane is called.
    public let name: String
    /// The command it was started with, else where it runs ("~/Code/realm").
    public let detail: String
    public let running: Bool

    public init(id: String, name: String, detail: String, running: Bool) {
        self.id = id
        self.name = name
        self.detail = detail
        self.running = running
    }
}

/// `session.panes`
public struct SessionPanes: Decodable, Sendable, Hashable {
    public let browsers: [BrowserPane]
    public let terminals: [TerminalPane]

    public init(browsers: [BrowserPane], terminals: [TerminalPane]) {
        self.browsers = browsers
        self.terminals = terminals
    }
}

/// Where the phone is in a terminal's output: the run it read and the last piece of it.
public struct TerminalCursor: Codable, Sendable, Hashable {
    public let runId: String
    public let seq: Int

    public init(runId: String, seq: Int) {
        self.runId = runId
        self.seq = seq
    }
}

/// `session.terminal`: a terminal's output since the phone's cursor, as its pty wrote it.
public struct TerminalOutput: Decodable, Sendable, Hashable {
    public let runId: String
    public let seq: Int
    /// The output itself, ANSI escapes and all.
    public let text: String
    /// `text` starts from the top: what the phone holds of this terminal is replaced, not added to.
    public let reset: Bool
    public let running: Bool

    public var cursor: TerminalCursor { TerminalCursor(runId: runId, seq: seq) }
}

/// `ping`
public struct Pong: Decodable, Sendable, Hashable {
    public let at: Millis
}

/// `{ok: true}`
public struct Acknowledged: Decodable, Sendable, Hashable {
    public let ok: Bool
}

/// `session.create`
public struct CreatedSession: Decodable, Sendable, Hashable {
    public let id: String
}

public enum Delivery: String, Codable, Sendable {
    case auto, queue, steer
}

public enum Decision: String, Codable, Sendable {
    case allow
    case allowAlways = "allow_always"
    case deny
}

// MARK: - Events

public struct SessionRowsEvent: Decodable, Sendable {
    public let id: String
    public let rows: [TranscriptRow]
}

public struct SessionStatusEvent: Decodable, Sendable {
    public let id: String
    /// Moving where the Mac says `moving` beside `running`.
    public let status: SessionStatus

    public init(id: String, status: SessionStatus) {
        self.id = id
        self.status = status
    }

    private enum CodingKeys: String, CodingKey { case id, status, moving }

    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        id = try c.decode(String.self, forKey: .id)
        let said = try c.decode(SessionStatus.self, forKey: .status)
        status = (try? c.decodeIfPresent(Bool.self, forKey: .moving)) == true ? .moving : said
    }
}

/// `session.hint`: the suggested next message changed, to a new one or to none.
public struct SessionHintEvent: Decodable, Sendable, Equatable {
    public let id: String
    public let text: String?

    public init(id: String, text: String?) {
        self.id = id
        self.text = text
    }
}

/// `session.queue`: an open session's queue, whole, and the move that waits ahead of it.
public struct SessionQueueEvent: Decodable, Sendable, Equatable {
    public let id: String
    public let queued: [QueuedMessage]
    public let move: PendingMove?

    public init(id: String, queued: [QueuedMessage], move: PendingMove? = nil) {
        self.id = id
        self.queued = queued
        self.move = move
    }
}

/// `pair.result` (§4.1).
public struct PairResult: Decodable, Sendable, Equatable {
    public let ok: Bool
    public let phoneId: String?
    public let reason: String?
}

public enum MobileEvent: Sendable {
    case sessionRows(SessionRowsEvent)
    case sessionStatus(SessionStatusEvent)
    case sessionHint(SessionHintEvent)
    /// An open session's queue changed: the whole list.
    case sessionQueue(SessionQueueEvent)
    /// An open session's sub-agents changed; `session.subagents` reads them.
    case sessionSubagents(id: String)
    /// An open session's goal changed, or was dropped.
    case sessionGoal(SessionGoalEvent)
    /// An open session's to-do list changed: the whole list.
    case sessionTodos(SessionTodosEvent)
    /// An open session's saved turns changed, here or on the Mac: the whole set.
    case sessionSaved(SessionSavedEvent)
    case homeChanged
    /// Reviews or scheduled tasks changed somewhere: they are read again.
    case workChanged
    /// The Mac's theme changed: both faces, as `theme.get` answers.
    case themeChanged(MacTheme)
    case pairResult(PairResult)
    /// An event this phone does not know, or one whose payload did not parse.
    case unknown(name: String)
}

extension Question {
    /// `session.answer`'s `answers` from what was picked: question text → label, several labels of a
    /// multi-select question joined with ", " in the order the options list them, as the desktop does.
    /// Questions with nothing picked are left out.
    public static func answers(_ questions: [Question], picks: [String: Set<String>]) -> [String: String] {
        var answers: [String: String] = [:]
        for question in questions where answers[question.question] == nil {
            let chosen = question.options.map(\.label).filter { picks[question.question]?.contains($0) == true }
            if !chosen.isEmpty { answers[question.question] = chosen.joined(separator: ", ") }
        }
        return answers
    }
}
