import type { Article } from "@/lib/blog"
import libraryPhone from "@/public/blog/library-phone.webp"
import library from "@/public/blog/library.webp"
import subagentsPhone from "@/public/blog/subagents-phone.webp"
import subagents from "@/public/blog/subagents.webp"

/**
 * Written from the 3.0 What's new stages and what the captures show. Publish it with 3.0.0: re-read every
 * sentence against that build, set `date` to the release day and delete `draft`. The title leaves out
 * "Realm" before the number because the landing page shows it, and scripts/check-release-drift.mjs reads
 * that pair there as the newest release.
 */
export const whatChangedIn30: Article = {
  slug: "what-changed-in-3-0",
  title: "What changed in 3.0",
  date: "2026-12-04",
  summary: "A new window, sub-agents you can keep talking past, and one Library for everything your sessions made.",
  cover: "cobalt",
  draft: true,
  body: [
    { kind: "p", text: "Realm 3.0 redraws the window, and most of what changed is about one thing: not waiting on your agents when you don't need to." },
    { kind: "h", text: "Keep talking while sub-agents work" },
    { kind: "p", text: "When a session hands work to sub-agents, the prompter stays open. A tray above it lists each one, what it is doing and how long it has been running, and you can keep asking the session questions while they work." },
    { kind: "p", text: "Ask for something that depends on their results and the session holds it until they are back. The line above the tray says so, and you can take it back with its ×." },
    {
      kind: "figure",
      image: subagents,
      phone: subagentsPhone,
      alt: "The prompter with a tray above it: Waiting on 3 sub-agents, 1 of 3 done. Security review is reading src/auth/reset.ts, Test coverage reports 48 tests pass and 1 gap, Docs check is editing README.md. Above the tray, a held request reads Make it 12 hours once the review is done, Runs when results land.",
      caption: "Three sub-agents reviewing a pull request, and a request held until they finish.",
    },
    { kind: "p", text: "Open a row in the tray to read that sub-agent's whole transcript." },
    { kind: "h", text: "Find what your sessions made" },
    { kind: "p", text: "The Library collects every file a session made or you added, across all your spaces, newest first. Filter it by kind, by space, or by who made it, and star the ones you come back to." },
    {
      kind: "figure",
      image: library,
      phone: libraryPhone,
      alt: "The Library's Recents: a grid of files from four spaces, each a preview over its name, its kind and size, and who made it, under Today and Yesterday.",
      caption: "Recents in the Library: what was made or added in four spaces, newest first.",
    },
    { kind: "h", text: "Ultra effort for Claude" },
    { kind: "p", text: "The model picker now has an Ultra effort for Claude, one step above Max. It shows on whichever model reports that it can run it. Codex models that offer it got Ultra in 2.26.0." },
    { kind: "h", text: "Smaller changes" },
    {
      kind: "ul",
      items: [
        "Tool calls fold into compact rows. Open one to read the command and its output.",
        "Files you attach show as chips in the prompter, so you can check them before you send.",
        "Documents can be filtered and sorted in each space.",
      ],
    },
    { kind: "note", text: "Realm 3.0 is a free update. Realm on the Mac updates itself, or you can download it from realm.computer." },
  ],
}
