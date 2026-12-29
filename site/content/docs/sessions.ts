import { careful, code, figure, h2, h3, note, p, page, steps, table, tip, ul } from "@/lib/docs-blocks"

export default page({
  slug: "sessions",
  title: "Sessions and the prompter",
  summary:
    "A session is one conversation with one agent. The prompter under it is where you pick the model, the effort and the mode, attach files, set a goal, and line up what to say next.",
  body: [
    h2("Start a session"),
    p(
      "A new session opens in a space, with the keyboard already in its prompter. It uses the agent and model you last sent with, the space's folder, and the permission mode new sessions start in.",
    ),
    table(
      ["To", "Do this"],
      ["Start a session in the space you're in", "[[⌘N]], or **New session** at the top of the sidebar"],
      ["Start one in another space", "**New session** in the menu of that space's tile on the rail"],
      ["Start one beside this one", "[[⌘\\]] splits right with a new session, [[⌘⇧\\]] splits down"],
      ["Send this draft to a fresh session instead", "[[⌘⇧↩]] (**Dispatch the draft**): same agent, model, effort and mode, opened beside you"],
      ["Ask something without changing your layout", "[[⌘⌥N]] (**Quick chat**): a session in a small window over whatever is on screen. It isn't listed anywhere until you save it: after the first answer, **Save to** under the prompter files it in a space, and [[⌘↩]] saves it and opens it full size. Closing a chat you haven't saved deletes it."],
    ),
    p(
      "A session is titled from the first line of your first message, then given a short summary title. Its agent and its checkout can be changed until that message is sent, and not after: the conversation lives inside that agent and that folder from then on.",
    ),
    figure(
      { crop: "turn" },
      "One turn of a session. The question, then a folded row that reads Read 1 file, made 3 edits, ran 1 command, 9s. The answer explains a fix in src/auth/refresh.ts and src/server.ts and lists what was checked. Under it, Made in this turn with the two files, and a card that reads Changed 2 code files, +12, with Review and the two files. At the foot, the turn's buttons, how long it took, the time, and a one-line summary of the turn.",
      "One turn: the work folded into one row, the answer, and the files it edited.",
    ),

    h2("Send a message"),
    ul(
      "[[↩]] sends and [[⇧↩]] starts a new line. If you'd rather send with [[⌘↩]], change **Settings ▸ General ▸ Send message with**. [[⌘↩]] always sends.",
      "When the prompter shows a suggestion in grey with a **Tab** key beside it, [[Tab]] fills it in.",
      "[[⌘⇧8]] starts a bulleted list and [[⌘⇧7]] a numbered one. [[Tab]] and [[⇧ Tab]] indent inside a list.",
      "Select text in the transcript and press **Quote** to put it in the prompter as a quote.",
      "If a message can't be sent, it comes back to the prompter as you wrote it, unless you've started typing something new.",
    ),

    h2("Over the prompter"),
    h3("Agents at work"),
    p(
      "While other agents work in the session, a row over the prompter shows each one: the sub-agents its agent started, the ones you added, and any agent it asked a question. Each wears its own agent's mark with its state on the corner, a dot while it works and a check once it's done, beside its name. Whoever needs you comes first, and past three the last place reads **+N** and lists the rest. Finished ones stay until your next message. Point at one for its model, its state and its task.",
    ),
    p(
      "Click one to open it in the side panel's **Agents** tab. Right-click it for **Open in Agents tab** and **Dismiss**, which takes it off the row and leaves it working; a sub-agent started through Realm, including one you added, also has **Message**, which names it in the prompter, and **Stop** while it works. See [Sub-agents](/docs/sub-agents).",
    ),
    h3("What changed"),
    p(
      "Once the session's checkout has changes, a pill over the prompter says what they are in plain words, such as **Changed 3 files**, **Added 2 images** or **Deleted 1 document**, with a mark for each kind of file. Click it to review them in **Changes** in the side panel: pictures before and after, documents rendered, code as diffs, with the branch and the line counts at the head. See [Code review](/docs/code-review#your-sessions-changes).",
    ),

    h2("Pick the model"),
    figure(
      { crop: "models" },
      "The model picker open. A Search models field with ⌘M. Under Favourites, Fable 5.2, Opus 5.6 checked, Sonnet 5.6, Haiku 5.5, GPT-6 Luna and GPT-6 Astra, on ⌘1 to ⌘6, each with its context size. Under Claude, Fable 5.1 and more. At the foot, the effort track lit at Max, a Fast mode switch and the Account row.",
      "The model picker, with the effort track at Max.",
    ),
    p(
      "The chip at the right of the prompter names the model, its effort level in grey, and a bolt when fast mode is on. Click it to open the picker:",
    ),
    ul(
      "Models are grouped by the agent that runs them, your own agent first, with **Favourites** above them all. Agents that only offer a default model, or aren't installed, fold into **Other agents**.",
      "Type to search every model at once. [[↑]] and [[↓]] move, [[↩]] picks, [[⌥↩]] stars a model as a favourite, and [[⌘1]] to [[⌘9]] pick a favourite directly.",
      "A model more than one agent can run is listed once. With it highlighted, [[←]] and [[→]] choose which agent runs it.",
      "Picking a model leaves the picker open, so you can set the effort in the same visit. [[Esc]], a click outside or the chip closes it.",
    ),
    p(
      "A session can move to another agent after it has run. Pick a model of another agent and the picker asks first: the new agent starts fresh with a summary of the conversation. Realm writes that summary to a file, hands it to the new agent with your next message, and the transcript says **Switched from … to … · Summary**, where **Summary** opens it. It waits while a turn is running.",
    ),
    h3("Accounts"),
    p(
      "With more than one Claude or Codex account, the picker's **Account** row says which one the session runs on and lists the others. **Add account…** there, or in **Settings ▸ Engines**, signs in to another one in the agent's own sign-in, and it gets a folder of its own. Moving a session to another account of the same agent keeps the conversation. When an account reaches its usage limit, the message offers to continue on another; Realm never switches on its own.",
    ),
    h3("Effort and fast mode"),
    p(
      "The card at the foot of the picker sets how hard the model works. Its track has one dot per level the model offers, from **Low** through **Medium**, **High** and **XHigh** to **Max**, and only the levels that model actually supports. Drag it, or use the arrow keys. Until you move it the chip shows the model's own default, and **Reset effort** appears once you have.",
    ),
    p(
      "The bolt turns on **fast mode**: faster responses at a higher cost. It's offered for Claude and Codex models that support it, and starts on the next turn.",
    ),

    h2("Modes: Build, Plan and Ask"),
    table(
      ["Mode", "What the agent does"],
      ["**Build**", "Edit files and run commands. This is the usual mode."],
      ["**Plan**", "Propose an approach, change nothing"],
      ["**Ask**", "Answer questions, change nothing"],
    ),
    p(
      "Switch mode from the **+** menu's **Mode** section, or type `/build`, `/plan` or `/ask` at the start of a message. Claude and Codex always offer all three. Other agents offer Plan and Ask only where the agent itself has them, as Cursor does.",
    ),
    p(
      "When a plan is ready, a card asks **Ready to build this?** with **Implement this plan** and **Keep planning**. Implementing switches the session back to Build. Plan and Ask set your permission chip aside while they run, and Build gets it back.",
    ),
    note("The permission chip beside the **+** decides what the agent may do without asking. It has its own page: [Permissions and Full access](/docs/permissions)."),

    h2("Add files, folders and more"),
    p("The **+** at the left of the prompter has three sections."),
    table(
      ["Row", "What it does"],
      ["**Files…** [[⌘U]]", "Attach files to this message"],
      ["**Folder…**", "Attach a folder to this message"],
      ["**Select in Realm** [[⌘⇧C]]", "Point at any part of Realm's window, and attach a picture of it"],
      ["**Skills**", "Turn a skill on for this space, or mention it"],
      ["**Goal…**", "Keep working toward an objective across turns"],
      ["**Add sub-agent…**", "Another agent, to help this one. See [Add a sub-agent](/docs/sessions#add-a-sub-agent)."],
      ["**Mode**", "Build, Plan or Ask"],
      ["**Connectors**", "Each connection enabled in this space and its state, and **Manage connections…**"],
    ),
    h3("Attachments"),
    ul(
      "Drop files anywhere on the session, paste them, or use **Files…**. A pasted picture with no file behind it is saved for you.",
      "Each file can be up to 20 MB. Attached files and folders sit in a tray inside the prompter as cards; pictures stay thumbnails.",
      "What the agent receives depends on the agent: Claude reads pictures inline and opens other files from their path; Codex gets a path for everything; other agents get a link to the file and open it themselves. The tooltip on each card says which.",
      "Paste a single link to Slack, Notion, Linear, GitHub, Jira, Figma, Sentry or X and, where Realm can name what it points at, it becomes a chip with that name. The agent is sent the link itself.",
      "Drag a session from the sidebar onto the prompter to point this message at that session, up to eight of them.",
    ),
    h3("Mention with @"),
    p(
      "Type `@` to name something. On its own it shows a short tour under **In this session**, **Team**, **Files**, **Library**, **Skills** and **Apps**; keep typing and it becomes one ranked list. [[↩]] or [[Tab]] picks.",
    ),
    ul(
      "A **file** in the checkout or the Library is handed over the way an attached file is.",
      "A **skill** is mentioned by name for this message.",
      "An **app** on your Mac gives this session computer use for that app alone. Its first action still asks you. See [Computer use and Laya](/docs/computer-use).",
      "An **agent** in this session, a sub-agent the agent started or one you added, gets the message too, once it finishes what it's doing.",
      "A [teammate](/docs/teams-and-review) in the space gets the message in its own chat.",
      "Your **open tabs** can be named too, and go to the agent as context cards.",
    ),
    careful(
      "Realm never offers files that usually hold secrets in the `@` list, such as `.env`, `id_rsa`, `*.pem` or anything under `~/.ssh`, `~/.aws` or `~/.gnupg`, and holds them back if you name one anyway.",
    ),

    h2("Add a sub-agent"),
    p(
      "**Add sub-agent…** in the **+** menu brings another agent into the session to help its own. A small card asks for:",
    ),
    ul(
      "**Runs on**: any model of any agent you have installed, in the same picker as the prompter's. It starts on this session's own.",
      "A brief, in the **Help with…** field, which can be left empty.",
      "**Works in**: **This folder** or **Its own worktree**, when the session's folder is a git checkout.",
    ),
    p(
      "**Add sub-agent** starts it. The session's agent is told it joined along with your next message, and gets its report when it's done. It is a [sub-agent](/docs/sub-agents) that you started instead of the session's agent, so it has a sub-agent's limits and runs in the session's permission mode. It shows on the row over the prompter, `@` sends it a message, and stopping your turn leaves it running. A sub-agent's own session doesn't offer it.",
    ),

    h2("Slash commands"),
    p(
      "Type `/` at the very start of a message to see the commands. They run in Realm, not in the agent, and any words after the command stay in the prompter: `/plan look at the parser` switches to Plan and leaves \"look at the parser\" ready to send.",
    ),
    table(
      ["Command", "What it does"],
      ["`/build`, `/plan`, `/ask`", "Switch mode, where the agent offers that mode"],
      ["`/goal <objective>`", "Set a goal for the session"],
      ["`/export`", "Save this transcript as Markdown"],
      ["`/share`", "Save this session as one web page. See [Share a session](/docs/sessions#share-a-session)."],
      ["`/diff`", "Open **Changes** for this session's checkout"],
      ["`/attach`", "Attach files to this message"],
      ["`/skills`", "Open this space's skills"],
      ["`/connections`", "Open this space's connections"],
    ),
    h3("Your own commands"),
    p(
      "A command of your own is a Markdown file whose name is the command; a file in a sub-folder, like `git/commit.md`, is `/git:commit`. Realm reads them from the space's folder under `commands/`, from the session's checkout under `.claude/commands`, from `~/Realm/commands`, and from `~/.claude/commands`, in that order, and the first to define a name wins. Names can use letters, digits, `-`, `_` and `.`, in any case. Frontmatter is optional: without it, the picker shows the file's first line. With it, you choose that line and the hint for what comes after the command:",
    ),
    code(
      `---
description: Write release notes for the last tag
argument-hint: <version>
---
Write release notes for $0 from the merged pull requests since the previous tag.`,
      "~/Realm/commands/notes.md",
    ),
    p("`$ARGUMENTS` is everything typed after the command, and `$0`, `$1`, `$2` and on are its words, counted from zero as in Claude Code (`$ARGUMENTS[0]` is the same as `$0`). Quote words to keep them together. A command with no placeholders gets what you typed on an `ARGUMENTS:` line under it. The result goes into the prompter for you to read before you send it."),

    h2("Goals"),
    p(
      "A goal keeps the session working toward an objective across turns: each time a turn ends while the goal is active, the next one starts by itself. Type `/goal` and the objective, or choose **Goal…** in the **+** menu. The objective is also the first turn's prompt.",
    ),
    p(
      "A strip above the prompter shows the goal's state (**Pursuing**, **Paused**, **Blocked**, **Budget spent**, **Done** or **Dropped**) and its progress, with **Mark done**, **Pause**, **Resume** and **Drop**. Dropping forgets the objective, not the work.",
    ),
    p(
      "A goal stops itself after three turns in a row with no progress, after three errors in a row, when the agent reports it complete or blocked, or, when it has no budget, after 200 turns. The agent can report on the goal but can't change it.",
    ),

    h2("Messages typed while the agent works"),
    p(
      "What happens to a message you send mid-turn is **Settings ▸ General ▸ A message typed while a turn is running**:",
    ),
    ul(
      "**Waits its turn**, the default, puts it in a tray above the prompter and sends it when the turn ends, one per turn.",
      "**Sends now** delivers it at once. Codex takes it into the turn it's running. Every other agent has its turn stopped to take it, which aborts the tool call in flight and denies any permission request that was waiting.",
    ),
    p(
      "In the tray each queued message has **Edit**, **Send now** and a remove button. With two or more you can drag them into another order, or move one with [[⌥↑]] and [[⌥↓]]. The queue survives a restart: your messages come back marked **From before the restart** and wait for you to press **Send now**.",
    ),

    h2("Stop a turn"),
    p(
      "While the agent works, the send button becomes **Stop**. [[Esc]] stops it too. After a stop, queued messages stay in the tray until you send them, and a goal doesn't carry on by itself. Sub-agents the agent started are stopped with the turn; ones you added keep working.",
    ),

    h2("Undo what a turn changed"),
    p(
      "In a git checkout, Realm takes a checkpoint before every message and keeps the newest fifty for each checkout. A turn that changed files ends with a card that says what changed, such as **Changed 2 code files**, and lists them: **Review** opens that turn's changes, and **Undo** puts the files back as they were before the turn. Undo appears only when it would take back exactly that turn and nothing after it.",
    ),
    steps(
      "Right-click the session in the sidebar and choose **Checkpoints…**. (**History** in Changes opens the same list.)",
      "Pick a checkpoint and press **Restore**. Realm says what it will rewrite, and saves the checkout as it is now first, as an undo point, so nothing is lost.",
      "For a Claude session the conversation rewinds with the files. Other agents keep their memory of the later turns.",
    ),
    p(
      "A checkpoint's **Fork…** starts a new session, on the same agent or another, in a new worktree restored to that point, carrying the transcript so far as text.",
    ),

    h2("Find your place in a long session"),
    figure(
      { crop: "track" },
      "A hover card beside the ticks on a session's left edge: the prompt, how the answer began, the time it was sent, Changed 2 files, and a bookmark.",
      "A prompt's card on the track, with the bookmark that saves the turn.",
    ),
    p(
      "Once a session has two prompts, a tick for each runs down the transcript's left edge. Point at one to see its prompt and how the answer began; click it to go there. A dot marks turns that edited files.",
    ),
    p(
      "The bookmark on that card saves the turn, and so does [[S]] while the track has the keyboard. [[⌥↑]] and [[⌥↓]] jump between saved turns, and **Library ▸ Saved** lists every turn you've saved.",
    ),

    h2("Under each answer"),
    ul(
      "**Copy message**.",
      "**Retry** asks your last message again, as a new turn.",
      "**Implement with other models** hands the work to sub-agents on models you pick.",
      "**Good response** and **Bad response**.",
    ),

    h2("When the agent asks you something"),
    figure(
      { crop: "question-card" },
      "A card headed Claude asks, Design, on the first of two questions. The question Which look should the settings page take? with three picture options, Calm, Bold and Dense, Calm highlighted. At the foot, Navigate, Select, esc to skip and Skip.",
      "A question from Claude, with pictures to choose between.",
    ),
    p(
      "An agent's question arrives as a card in the transcript that says who is asking, such as **Claude asks** or **Linear's MCP server asks**. Choose with the number keys or the arrows and [[↩]]; [[Esc]] skips. Once answered, the card stays where it was asked with your answer. Permission requests look similar and are covered in [Permissions and Full access](/docs/permissions).",
    ),

    h2("Share a session"),
    p(
      "**⋯ ▸ Share as web page…** in the session's bar, or `/share`, saves the session as one HTML file that opens in any browser and reads well on a phone or a desktop, in light or dark. It fetches nothing, and nothing leaves your computer until you send it.",
    ),
    ul(
      "**Tool details**, **Thinking**, **Pictures** and **Sub-agents** choose what goes in, where the session has them. Thinking starts off and the others on.",
      "**Hide file paths**, on by default, writes your home folder as `~`, so your account name stays out.",
      "A value that looks like a key or a token always shows as `[hidden]`, whatever you choose.",
      "Pictures go inside the file, up to 1.5 MB each and 12 MB in all. Larger ones are named instead.",
    ),
    p("**Save…** asks where, starting in Downloads, and names the file after the session and the day."),

    h2("Session details"),
    ul(
      "The status dot in the session's bar says whether it's idle, running, waiting on you, or stopped with an error.",
      "**Summary and files** in the bar opens a panel with a recap of the session, its usage and context, and every file it made or was given.",
      "`/export` saves the whole transcript as Markdown, and **Share as web page…** as a page anyone can open.",
      "A session you haven't seen since it last changed has a bold title and a blue dot in the sidebar.",
    ),
    tip(
      "An agent left idle for 30 minutes is stopped to free its memory, unless it's mid-turn or has something waiting. Nothing is lost: your next message starts it again and it picks the conversation back up.",
    ),
  ],
})
