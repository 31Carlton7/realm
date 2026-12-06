import type { Article } from "@/lib/blog"
import designMode from "@/public/blog/realm-3-design-mode.webp"
import library from "@/public/blog/realm-3-library.webp"
import markdown from "@/public/blog/realm-3-markdown.webp"
import modelMenu from "@/public/blog/realm-3-model-menu.webp"
import newSession from "@/public/blog/realm-3-new-session.webp"
import subagents from "@/public/blog/realm-3-subagents.webp"
import terminal from "@/public/blog/realm-3-terminal.webp"
import transcript from "@/public/blog/realm-3-transcript.webp"

/**
 * Written from the 3.0.3 changelog entry. A draft until the release is published: then delete `draft`
 * and set `date` to the release day. The title is "Realm 3", with no dot, because the landing page shows
 * the newest release and scripts/check-release-drift.mjs reads "Realm 3.0" there as another version.
 * The article names no version numbers: the three builds before this one were never public.
 *
 * Update: the eight pictures are in `public/blog/` and imported above. The note below is how they were made.
 * Its pictures were not captured yet, so the body had no `figure` blocks. Each is a capture of the
 * 3.0.3 build on a scratch home with stub names, a 2x webp in `public/blog/`, imported the way
 * what-changed-in-3-0.ts imports its own, with an optional `-phone` cut beside it. Add the figure after
 * the paragraph named here:
 *
 *   realm-3-new-session.webp   after "Here are the parts I'd show you first." Greeting and prompter centred
 *                              over the wallpaper, dark.
 *   realm-3-transcript.webp    after "The transcript is where I feel it most..." A finished turn with a folded
 *                              run of calls and one call open on its card, dark.
 *   realm-3-terminal.webp      under "A session can read like a terminal". Terminal view, a real turn in a
 *                              folder with real files, dark.
 *   realm-3-markdown.webp      under "Markdown files open as pages". A Markdown file in the Documents pane
 *                              with properties at the top and a task list, dark.
 *   realm-3-subagents.webp     under "Keep talking while sub-agents run". The tray above the prompter
 *                              listing three sub-agents, a held follow-up in the pill above it, dark.
 *   realm-3-library.webp       under "The Documents pane opens on the Library". One folder open with the
 *                              breadcrumb showing, dark.
 *   realm-3-model-menu.webp    under "Ultra effort for Claude, and one model menu". The model menu open with
 *                              the effort track at Ultra, dark.
 *   realm-3-design-mode.webp   under "Design mode in the browser pane". A button selected on a local page
 *                              with the inspector open and the ask box under it, dark.
 *
 * Every caption says what is in the frame, and every alt says it to someone who cannot see it.
 */
export const realm3: Article = {
  slug: "realm-3",
  title: "Realm 3",
  date: "2026-12-06",
  summary: "Most of Realm is redrawn. A session can read like a terminal, Markdown files open as pages you can edit, and you can keep talking while sub-agents run.",
  cover: "doorway",
  draft: true,
  body: [
    { kind: "p", text: "Realm 3 is out. Most of the app is redrawn, a session can read like a terminal, and Markdown files open as pages you can edit." },
    { kind: "p", text: "The three builds before this one were internal. I ran each of them on my own Mac and kept a list of what bothered me. This release is that list worked through, and it's the first Realm 3 anyone else can download. If you're on Realm 2, everything below is new to you." },
    { kind: "p", text: "Here are the parts I'd show you first." },
    {
      kind: "figure",
      image: newSession,
      alt: "The Realm window on a new session. The sidebar lists two sessions in the Acme API space. The greeting Good evening, Sam sits over a nebula wallpaper, with the prompter under it reading Ask anything, @ for files, / for skills.",
      caption: "A new session: the greeting and the prompter, centred over the wallpaper.",
    },

    { kind: "h", text: "The whole window is redrawn" },
    { kind: "p", text: "The frame, the sidebar, the colours, the type and the icons are all new. The prompter now holds your draft, your attachments and one row of controls. Review, working status and queued messages sit above it, and the machine and workspace sit below." },
    { kind: "p", text: "The transcript is where I feel it most. A tool call is one line: a glyph, a past-tense verb like Read, Edited or Ran, what it touched, and the time. A run of calls folds into one sentence, something like \"Read 6 files, ran 2 commands\". I read the answer far more often than I read the steps that led to it, so the steps stay out of the way until I ask. Open a line and its arguments, output and diff are on one card." },
    {
      kind: "figure",
      image: transcript,
      alt: "A finished turn in a session. Calls are folded into the lines Read 2 files, searched 1 time and Made 2 edits, ran 1 command. One edit to src/db/queries.ts is open on a card showing a one-line diff that changes ORDER BY created_at to ORDER BY created_at, id.",
      caption: "A finished turn, with one call open on its card and the rest folded.",
    },
    { kind: "p", text: "Controls are flat and solid now. The Glass controls look from Realm 2 is gone, and less of the window is see-through." },

    { kind: "h", text: "A session can read like a terminal" },
    { kind: "p", text: "This is the one I wanted for myself. Terminal view draws the whole transcript in the code font, across the full width of the pane, with a `>` prompt at the foot. Your messages are `>` lines, answers start with `●`, and a tool call prints as its name and argument with the output under it. Long output shows its first 3 and last 2 lines, and a \"+N lines\" line opens the rest in place." },
    { kind: "p", text: "A permission prints as a line too, and with the prompt empty you answer it with y, a or n. The prompt still takes pasted and attached files, / commands and @ mentions, and Shift+Tab steps through the modes." },
    { kind: "p", text: "Turn it on from a session's ••• menu, or make it the default in Settings ▸ Appearance ▸ Sessions ▸ Session view. Chat view is still the default, and questions, plan approvals and sign-in offers keep Realm's cards in either view." },
    { kind: "p", text: "The same menu has a third choice, Native terminal, which runs the agent's own CLI on the same conversation." },
    {
      kind: "figure",
      image: terminal,
      alt: "The same session in Terminal view. The whole transcript is in the code font: the message on a > line, each tool call as its name and argument with the output under it, red and green diff lines for two edits, and a > prompt at the foot.",
      caption: "The same session in Terminal view.",
    },

    { kind: "h", text: "Markdown files open as pages" },
    { kind: "p", text: "Agents write a lot of Markdown, and I was reading most of it as raw text. In the Documents pane a Markdown file now sits in a centred column about 75 characters wide. The details at the top of the file show as properties, with dates written the way you'd say them and links you can click. Task lists draw as checkboxes, and ticking one saves it to the file." },
    { kind: "p", text: "Open the file from the Library and, if it lives in your space's folder, you can edit it where you read it. Select some text and a small bar offers Bold, Italic, Heading, Bulleted list, Link and Code. A file from outside the space says Read-only." },
    {
      kind: "figure",
      image: markdown,
      alt: "A Markdown file named orders-pagination open in the Documents pane. Its details sit at the top as a box of properties: title, status, owner, updated, reviewers and link. Below are a heading, a bulleted list, and a task list with three items ticked and two open.",
      caption: "A Markdown file as a page: properties at the top and a task list you can tick.",
    },

    { kind: "h", text: "Keep talking while sub-agents run" },
    { kind: "p", text: "A session can now end its turn while its sub-agents are still working, so you're not locked out of it while you wait. A tray above the prompter lists each sub-agent and how many are done. If you send a follow-up that depends on their results, it waits in a pill above the tray, where you can edit it, send it now or remove it." },
    { kind: "p", text: "A batch of launches reads as one line, \"Started 3 sub-agents\". The sidebar lists up to five sub-agents under a session, with Show all for the rest." },
    {
      kind: "figure",
      image: subagents,
      alt: "A session with three sub-agents running. Under the prompter, a tray lists Audit payments service, Audit shipping service and Audit cart service. Above the tray, a held follow-up reads When they are all done, put the three findings in docs/query-audit.md, with Send now beside it.",
      caption: "Three sub-agents in the tray, and a follow-up held until they finish.",
    },

    { kind: "h", text: "The Documents pane opens on the Library" },
    { kind: "p", text: "Open the Documents pane and you land on the space's folders, as a list or a grid, with Filter and Sort menus that each space remembers. Folders open inside the pane, with Back, Forward and a breadcrumb up to the Library. Your open files show as a row of tabs under the Documents tab, each with a mark for its kind of file." },
    {
      kind: "figure",
      image: library,
      alt: "The Documents pane showing the Library for the Acme API space. Four folders sit at the top: assets, docs, notes and specs. Below them is a list of files with their kind, size, who made them and when, with Filter, Sort and list or grid buttons above.",
      caption: "The Library as a list: the space's folders, then its files, newest first.",
    },
    { kind: "p", text: "The Library itself got bigger. Its filters include Recents, Made in sessions, Added by you and Starred, so you can star a file and find it again next week." },

    { kind: "h", text: "Ultra effort for Claude, and one model menu" },
    { kind: "p", text: "Claude sessions can run at Ultra, the level above Max, on the models that report they can run it. The model menu is one searchable list grouped by maker, one line per model. Effort, Fast mode and your account are in the same popover, which saves me a trip to Settings." },
    {
      kind: "figure",
      image: modelMenu,
      alt: "The model menu open over a session. A searchable list of Claude models runs from Fable 5.2 to Haiku 4.5. Below it, the Effort track is set to Ultra, with Fast mode off and the account set to Default.",
      caption: "The model menu with effort at Ultra.",
    },

    { kind: "h", text: "Design mode in the browser pane" },
    { kind: "p", text: "The browser pane has a Design button. Turn it on, click an element on a live page, and change its text, type, colour, spacing or shape in the inspector. The page updates as you type. On a local page, Send to prompter hands your edits to the session as a change request. On any other site the edits stay until the page reloads, and Copy changes gives you the CSS." },
    { kind: "p", text: "You can also ask about the element you picked. A small prompter opens right under it, and the agent's edit lands in the file." },
    {
      kind: "figure",
      image: designMode,
      alt: "The browser pane on a local page called Fieldnote with Design mode on. A button reading Start free trial is selected, and a small prompter under it says Ask about this element. The inspector on the right shows the button's text, type, colour, spacing and shape.",
      caption: "Design mode on a local page: a button selected, the inspector open, the ask box under it.",
    },

    { kind: "h", text: "Smaller things I use every day" },
    { kind: "ul", items: [
      "A request an agent is blocked on shows as a card in the bottom-right corner of the window, and you can allow or deny it right there.",
      "⌘F finds in the session you're reading, and a switch widens it to every session in the space.",
      "Tables expand to full width and copy as Markdown or CSV.",
      "Goal is a prompter mode now, next to Build, Plan and Ask.",
      "Dictation is cleaned up on your Mac the moment you stop, and your words no longer go to a model for it.",
    ] },

    { kind: "h", text: "How to get it" },
    { kind: "note", text: "If you already have Realm, it updates itself. If you don't, download it at realm.computer. The full list of changes is at realm.computer/changelog." },
  ],
}
