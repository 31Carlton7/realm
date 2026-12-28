import { figure, h2, h3, note, p, page, steps, table, tip, ul } from "@/lib/docs-blocks"

export default page({
  slug: "spaces-and-worktrees",
  title: "Spaces and worktrees",
  summary:
    "A space is one project: its folder, its sessions, its memory and its connections. Worktrees give a session a checkout of its own, so agents working at once don't edit the same files.",
  body: [
    h2("What a space holds"),
    p(
      "Every space has a folder its sessions run in: a repository you chose, or one Realm made for it under `~/Realm`. Around that folder the space keeps its sessions, a memory document its agents read, the skills and connections they can use, and the scripts you run there.",
    ),
    p("A space's page has a tab for each. Open it from the space's menu with **Space settings**, or find the space in the palette with [[⌘K]]."),
    table(
      ["Tab", "What's on it"],
      ["**General**", "Name, icon, colour, the profile it belongs to, and **Delete space…**"],
      ["**Memory**", "A document every session in the space reads before it starts. It's yours: no model writes to it."],
      ["**Skills**", "Which skills this space's agents get. See [Connections and skills](/docs/connections-and-skills)."],
      ["**Connections**", "The apps and MCP servers this space's agents can call"],
      ["**Scripts**", "Commands you run often, each with **Run**, which opens it in a terminal"],
      ["**Sandbox**", "Whether agents and terminals here run inside a macOS sandbox. See [Permissions and Full access](/docs/permissions#the-sandbox)."],
      ["**Sessions**", "Every session in the space, active and archived, with search"],
      ["**Worktrees**", "Every checkout the space has, described [below](/docs/spaces-and-worktrees#worktrees)"],
      ["**Tasks**", "What the space has run unattended: scheduled runs and sessions started by other sessions"],
      ["**History**", "Checkpoints, and the commits and pushes made from Realm, newest first"],
    ),

    h2("Make a space"),
    figure(
      { crop: "new-space-sheet" },
      "The New space sheet. An icon tile beside the name, Garden journal. Drop a folder or choose one, with Choose…, and under it the folder sessions run in without one, ~/Realm/personal/garden-journal. More options, open: Profile, Personal, and Memory with Write memory…. At the foot, Cancel and Create.",
      "The New space sheet, with no folder chosen yet.",
    ),
    steps(
      "Press **+** under the space tiles on the rail, or choose **New space…** in the palette.",
      "Give it a **Name**. The tile beside the name sets its icon and colour, if you like.",
      "Press **Choose…**, or drop a folder or repository on the row beside it. Leave it empty and sessions run in the folder the sheet names.",
      "Under **More options**, pick the **Profile** it belongs to. **Write memory…** lets you give it standing instructions straight away, such as \"Use pnpm. Never push to main.\"",
      "Press **Create**. The space opens on a new session, ready to type in.",
    ),

    h2("The space menu"),
    p("Right-click a space's tile on the rail, or press **⋯** beside its name at the head of the sidebar, for:"),
    ul(
      "**New session**, and **New session in a worktree…** (in a git repository)",
      "**Add a teammate…**. See [Teams](/docs/teams-and-review).",
      "**Open in new window**. A space is open in one window at a time, so this brings forward a window already showing it. Windows come back after a relaunch.",
      "**All sessions by time**, which lists every space's sessions by when they last moved",
      "**Archived sessions**",
      "**Show in Finder**",
      "**Connections** and **Memory**",
      "**Worktrees** (in a git repository)",
      "**Rename…**, **Space settings** and **Delete space…**",
    ),

    h2("Profiles"),
    p(
      "A profile is a set of spaces with its own browser sign-ins, saved passwords and passkeys. Nothing of one profile reaches another unless you share it, which makes profiles the way to keep work and personal accounts apart. Realm starts you with one called **Personal**.",
    ),
    ul(
      "Switch profile from your picture at the foot of the rail. The same menu has **New profile…**, **Profile settings…** and **Settings**.",
      "[[⌘1]] to [[⌘9]] go to the first nine spaces of the profile you're in. [[⌃ Tab]] and [[⌃⇧ Tab]] go to the next and previous space.",
      "[[⌘⇧ Space]] shows every space at once.",
    ),

    h2("The sidebar"),
    ul(
      "The sidebar shows one space at a time. Its tile on the rail is how you change which, and a tile carries a count of what's waiting on you there.",
      "**Needs you** heads the sidebar whenever something is waiting on you: sessions waiting on a permission or a question, and sessions that failed, from every space and every profile. **Answer here** opens a request in place.",
      "**Pinned** holds what you've pinned, from any space: pinned teammates as a row of their icons, the Lead first, and sessions under them.",
      "Under that are the space's teammates, then its sessions with what needs you first, then what's running, then the most recent. A session you haven't seen since it changed has a bold title and a blue dot.",
      "Right-click a session for **Pin**, **Archive**, **Rename**, **Checkpoints…**, **Move to space…** and **Delete**.",
      "Space tiles stay in the order you drag them into. Turn on **Settings ▸ General ▸ Sort spaces by activity** to keep the most recently active at the top instead.",
    ),
    tip("[[⌘B]] hides the sidebar and gives the room to your panes. The rail stays."),

    h2("Splits and the side panel"),
    p(
      "The middle of the window holds one session or several side by side. A split holds as many panes as there's room for; when there isn't room, Realm says so rather than squeezing one too narrow to use.",
    ),
    table(
      ["Keys", "What they do"],
      ["[[⌘\\]]", "Split right, with a new session"],
      ["[[⌘⇧\\]]", "Split down, with a new session"],
      ["[[⌘⌥←]] [[⌘⌥→]] [[⌘⌥↑]] [[⌘⌥↓]]", "Move to the pane in that direction"],
      ["[[⌘⇧F]]", "Focus the pane full-screen, and back"],
      ["[[⌘W]]", "Close the tab or split you're in. It never closes a session on its own, or the window."],
    ),
    p(
      "The side panel is the column of tabs on the right. It belongs to the window rather than to one pane, and it holds what a session works with. Its **+** opens **New tab** [[⌘⇧B]], **Documents**, **Terminal**, **Agents**, **Simulator** and **Machine**. A new tab is a browser tab: an address bar over Realm's tools and the pages you visited recently. What an agent opens for you arrives as a tab here too.",
    ),

    h2("Worktrees"),
    p(
      "In a git repository, a session can work in a worktree of its own: a separate checkout on its own branch. Two agents changing code at the same time each get a worktree, and neither overwrites the other's files. Realm keeps worktrees under `~/Realm/worktrees/`, in a folder for each space, outside your repository, so they never show in its `git status`.",
    ),
    h3("Start a session in a worktree"),
    ul(
      "From the space menu, **New session in a worktree…**.",
      "Before your first message, from the checkout chip under the prompter, which lists the space's checkouts and **New worktree…**. A session's checkout can't change once it has sent a message.",
      "From the palette, **New session in a worktree** or **New worktree…**.",
    ),
    p(
      "The **New worktree** sheet asks for a **Name** and what to **Start from**: the branch to base it on, with the one checked out now marked. It makes a branch called `realm/<name>` from that base and opens a new session in it.",
    ),
    h3("The Worktrees tab"),
    p(
      "A space's **Worktrees** tab lists every checkout it has, the space's own folder first. Each one shows its kind (**Space folder**, **Linked checkout** or **Worktree**), its branch, how many files have changed, how far it's ahead of or behind its upstream, when it was last active, how many sessions use it, and its path. **Changes** opens its diff. **New worktree…** at the top makes another.",
    ),
    h3("Remove a worktree"),
    p(
      "**Remove…** on a worktree asks **Remove this worktree?** and says exactly what would be lost, such as \"2 uncommitted files and 1 unpushed commit\", or that nothing is unsaved.",
    ),
    ul(
      "**Also delete the branch** starts ticked only when every commit on the branch is pushed. Untick it and the branch stays, with its commits.",
      "A session still running there blocks the removal until you stop it. Sessions in the worktree go with it, once you tick **Delete this session and its transcript too**.",
      "Realm only removes checkouts it made itself.",
    ),
    note(
      "In a folder that isn't a git repository there are no worktrees: every session in the space works in the folder itself.",
    ),

    h2("Bring in your history from other agents"),
    p(
      "**Settings ▸ Import** reads what Claude Code, Codex and Cursor already have on your Mac (transcripts, memory and skills) and lets you choose what to bring into Realm. It reads `~/.claude`, `~/.codex` and `~/.cursor`, and skills from `~/.agents` and `~/.gemini`, and never writes to any of them. Nothing is created until you press the **Import** button, which says what it will bring in. Sessions it can't match to a space go to an **Imported** space in your profile.",
    ),
  ],
})
