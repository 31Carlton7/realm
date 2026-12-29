import { figure, h2, h3, note, p, page, table, tip, ul } from "@/lib/docs-blocks"

export default page({
  slug: "documents-and-library",
  title: "Documents and Library",
  summary:
    "Read and write files beside the session that made them, ask about any file where you're looking at it, and find everything your agents ever wrote or were given in the Library.",
  body: [
    h2("The Documents tab"),
    figure(
      { crop: "documents-home" },
      "The side panel's Documents tab with no file open. Library, a Search field and buttons to filter, sort and change the view. Two tabs, This session 1 and Library 10, on Library. Under Folders, guides and src, then the four newest files, each with what it is, who made it and when.",
      "Documents with nothing open, on the Library's files.",
    ),
    p(
      "Open **Documents** from the side panel's **+**, or **View ▸ Documents**. With no file open it's a home for your files, in two tabs. **This session** has what the session made and was given, and **Library** has the Library's. One search covers both, and also finds files in the session's checkout by name.",
    ),
    ul(
      "[[⌘P]] opens a file by name, from anywhere.",
      "[[⌘⇧P]] searches inside files, in the palette.",
      "A file an answer names, such as `web/lib/orgs.ts (line 83)`, is a link once Realm has found it in the checkout, and opens beside the session at that line.",
    ),
    h3("Make a new file"),
    p("**New** makes one of these:"),
    table(
      ["Kind", "What it is"],
      ["**Document**", "Markdown, written as rich text"],
      ["**Spreadsheet**", "A CSV in a grid, with formulas"],
      ["**Presentation**", "Slides, written in Markdown"],
      ["**LaTeX**", "A paper, in source"],
      ["**Study guide**", "A page with quizzes and step-throughs"],
      ["**Code file…**", "TypeScript, Python, Swift and more"],
    ),
    h3("Editing"),
    ul(
      "A Markdown file opens as rich text, and **Source** shows the file as written. A CSV opens as a grid. Code opens in an editor with line numbers; long lines scroll sideways.",
      "There's no Save button: a pause in typing saves, and the head says **Saving…**, then **Saved**.",
      "If the file changes on disk while you're editing it, Realm asks which to keep: **Keep mine** or **Take theirs**.",
      "A file outside the space, such as one an agent wrote to `/tmp` or your Downloads, opens read-only.",
    ),

    h2("Looking at a file"),
    p(
      "Every file Realm shows outside the Documents tab (a picture in a message, an attachment, a Library tile) opens in the same viewer. Markdown is rendered and code is highlighted, PDFs open in a PDF viewer, and videos play in Realm's own player.",
    ),
    p(
      "In a PDF, the arrows either side of the page number (**Previous page** and **Next page**) step one page at a time, on a slide deck too, and right to the last page. Type a number over the page number and press [[↩]] to go there, and **Show pages** [[⌘⌥S]] lists the pages down the side.",
    ),
    p(
      "Under the file is its session's prompter. A question asked there is a turn of the session the file came from, with the file attached, because that agent knows what the file is for. Marks you draw on a picture go to the agent as part of the picture.",
    ),
    table(
      ["In the video player", "Keys"],
      ["Play and pause", "[[Space]] or [[K]]"],
      ["Back or forward 10 seconds", "[[J]] and [[L]]"],
      ["Back or forward 5 seconds", "[[←]] and [[→]]"],
      ["One frame back or forward, while paused", "[[,]] and [[.]]"],
      ["Volume, mute, full screen", "[[↑]] [[↓]], [[M]], [[F]]"],
    ),
    p(
      "The player also has speed, loop and picture in picture, and remembers where you stopped. For a format Chromium can't play, Realm offers a playable copy when ffmpeg is installed.",
    ),
    tip(
      "A file in Realm behaves like one in the Finder: [[Space]] opens it in Quick Look, you can drag it out into another app, and its menu has **Show in Finder** and the system's Share menu.",
    ),

    h2("The Library"),
    figure(
      { crop: "library-files" },
      "Library ▸ Recents: everything made or added in four spaces, newest first, with a search field and Add files. Under Today, tiles for Rate limits and keys, study guide.html, Hero, version 3, darker.png, Eagle Crest, printable map.pdf and Pricing page.html. Under Yesterday, two PDFs you added, Launch post, draft 2.md and a study guide. Each tile names who made it and when.",
      "The Library's newest files, each labelled with where it came from.",
    ),
    p(
      "**Library** on the rail holds everything your agents made and everything you gave them, across every space in the profile. It has four sections:",
    ),
    table(
      ["Section", "What's in it"],
      ["**Files**", "Every file a session wrote or was given. Tabs narrow it by kind (**All**, **Images**, **Documents**, **Code**, **Data**), and the filter narrows it by space or by who made it."],
      ["**Saved**", "The turns you saved from a session's track (see [Sessions](/docs/sessions#find-your-place-in-a-long-session))"],
      ["**Skills**", "The skills your agents can use. See [Connections and skills](/docs/connections-and-skills#skills)."],
      ["**Memory**", "Every memory file your agents read, from Realm, Claude, Codex, Cursor and Gemini, to search, read, edit, add and delete"],
    ),
    ul(
      "**Add** puts files from your Mac in the Library, or drop them on the page. Realm keeps its own copy of each, in `~/Realm/library/`.",
      "Removing a file from the Library takes away Realm's copy, never the original, and the notice that follows has **Undo**.",
      "Switch between tiles and rows with the view buttons beside the search.",
    ),

    h2("Memory"),
    p(
      "Memory is what your agents read before they start. A space's memory document (its page's **Memory** tab) is read by every session in that space; write conventions, links and standing instructions there, anything you'd otherwise retype at the start of every session. No agent edits it; only an import you run adds to it.",
    ),
    p(
      "**Library ▸ Memory** lists every memory file your agents read, grouped by where it is kept: Realm's memory repo and memory documents, Claude's `CLAUDE.md` files and project memory, Codex's `AGENTS.md`, Cursor's rules and Gemini's `GEMINI.md`. One search covers their names, descriptions and text.",
    ),
    ul(
      "Open a memory to read it. It says which agents read it, and its `[[links]]` open the memory they name.",
      "**Edit** opens the file. Saving a memory in Realm's repo makes one commit and keeps its line in `MEMORY.md`; Realm asks once before it writes into an agent's own file, such as Claude's `CLAUDE.md`.",
      "**New memory** writes one into Realm's memory repo, and **Delete…** says what it will do first: a memory in the repo is removed with a commit, and an agent's own file moves to the Trash.",
      "**Also write AGENTS.md**, on the space page's **Memory** tab, puts the space's memory into an `AGENTS.md` in its folder, for agents that read that file.",
    ),
    note(
      "Agents can use the Library and your space's files too: Realm's document tools let them list, search, open and read files, and reveal one in the Finder.",
    ),
  ],
})
