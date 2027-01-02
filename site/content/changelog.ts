import type { Entry } from "@/lib/changelog"
import appIcons from "@/public/product/details/app-icons.webp"
import chart from "@/public/product/details/chart.webp"
import editedFiles from "@/public/product/details/edited-files.webp"
import modelPicker from "@/public/product/details/model-picker.webp"
import questionCard from "@/public/product/details/question-card.webp"
import reviewFindings from "@/public/product/details/review-findings.webp"
import sidebar from "@/public/product/details/sidebar.webp"
import subAgents from "@/public/product/details/sub-agents.webp"
import track from "@/public/product/details/track.webp"
import library from "@/public/product/details/library.webp"
import schedules from "@/public/product/details/schedules.webp"
import splits from "@/public/product/details/splits.webp"

/**
 * Every notable change to Realm, newest first.
 *
 * Written from the repository's own history — each entry corresponds to work that actually landed,
 * and the release entries repeat what `CHANGELOG.md` says rather than inventing a second account of
 * the same tag. Add new entries at the top; `changelog.ts` sorts by date regardless.
 */
export const entries: Entry[] = [
  {
    slug: "v4-0-1",
    title: "Realm v4.0.1",
    date: "2027-01-02",
    version: "v4.0.1",
    area: "Release",
    summary: "Boards stay visible during edits, and setup gives you more ways to make Realm yours.",
    short: "Steadier Board previews, automatic Layers and new setup choices",
    body: [
      { kind: "p", text: "Boards stay visible during edits, and setup gives you more ways to make Realm yours." },
      { kind: "ul", items: [
        "Boards keep the last preview visible until the updated screen is ready. Layers opens automatically when there’s room. Select a layer to find its card.",
        "Choose a Dock icon and a background during setup or in Settings → Appearance. Pick None for a plain background. Aurora joins the icon collection for Realm 4.",
        "Realm’s flat logo now appears on the app icon and every Dock variant. Your existing color choice carries over.",
        "Library and Documents show the grid indicator while views load. New messages, tool calls and status updates fade in as they arrive. Reduce Motion keeps them still.",
        "If your workspace stalls while opening, Realm offers Retry so you can reload the window without interrupting your agents.",
      ] },
    ],
  },
  {
    slug: "v4-0-0",
    title: "Realm v4.0.0",
    date: "2026-12-31",
    version: "v4.0.0",
    area: "Release",
    summary: "Work with your agent on a board, talk through a task by voice, or run and edit a notebook where you read it.",
    short: "Boards, voice conversations and editable notebooks",
    body: [
      { kind: "p", text: "Work with your agent on a board, talk through a task by voice, or run and edit a notebook where you read it." },
      { kind: "h", text: "Boards" },
      { kind: "ul", items: [
        "Put screens, notes and images on a board beside a session. Group screens into sections, connect them with labeled arrows and keep variants together.",
        "Select an element to edit it in the inspector. Place components from the Library, edit an instance or detach it to make a version of your own.",
        "Pin a comment to a card or element. **Build this** puts the selected screens in a draft for the session beside the board.",
        "Import frames and components from Figma. Realm keeps elements editable where it can and falls back to an image when it can't reproduce the design closely enough. Refresh an imported frame to update its card in place.",
      ] },
      { kind: "h", text: "Agents and sessions" },
      { kind: "ul", items: [
        "An agent can put an interactive view in a reply. Open it in a tab or save it to the Library. A view can show live test results, sub-agents and spend.",
        "Start a voice conversation from the prompter. Choose a voice, reading speed and hands-free behavior in Settings.",
        "See nested sub-agents and which ones need help. Leads can answer their sub-agents' questions, handle approvals and stop a sub-agent.",
        "Open the menu on a session's title to start a side chat, fork the session, merge back or mark it unread.",
        "Organize sessions into sidebar sections. Open a session in a separate window and move it back to the main window.",
        "The start screen shows what's waiting for you, what's running and what's ready. Choose **Just the ask box** in Settings if you prefer the greeting alone.",
      ] },
      { kind: "h", text: "Prompter and transcript" },
      { kind: "ul", items: [
        "Attached images line up with the text past the + button. The queue, sub-agents and FYIs share a pill beside Review. Open it to slide the tray up from behind the prompter.",
        "Turn on **Format as you type** to see quotes, code and inline chips as you write. It’s off by default.",
        "Sent messages show Markdown formatting and teammate icons on mentions. Code blocks show the language icon where available.",
        "A thought appears above the work it led to. When a tool reads a picture or PDF, you can see a preview under that step.",
        "Files from one reply share a card. If a file changes while you're looking at it, **Refresh for latest** lets you choose when to show the new version.",
        "The sidebar matches the panes. Linux and Windows use solid backgrounds so light mode stays light.",
        "Quick Chat shows a drop outline around the whole window when you drag a file over it.",
        "Wallpaper dots stay behind messages. Moving a card between columns follows your Reduce Motion setting.",
      ] },
      { kind: "h", text: "Documents and setup" },
      { kind: "ul", items: [
        "Run notebook cells, edit them in place and save the results back to the notebook file.",
        "Find and replace text in the code editor. Marks beside the scrollbar show where the matches are. Command-F also searches the terminal, Settings, Schedules and Connections.",
        "Browse long PDFs with the page map. Ask an agent to show a page and mark it temporarily.",
        "Markdown files outside the space resolve relative image paths. Reopening LaTeX export while the menu is closing keeps the new menu open.",
        "The video player uses two inward arrows to exit full screen.",
        "Setup takes you to **Bring your work with you**. Realm scans past sessions in the background and imports them in batches. It can install Codex without Node or Homebrew.",
        "The startup window follows your theme. The Library can remove incorrect file references from older turns without deleting the files.",
      ] },
      { kind: "h", text: "Computers and usage" },
      { kind: "ul", items: [
        "When an SSH host key changes, you can review the new key in **Edit**.",
        "For existing Blaxel sandboxes, edit settings and preview ports from **Edit**. Adding a new Blaxel sandbox is still unavailable.",
        "Usage shows Antigravity token counts and plan limits, along with an estimate of water use based on token counts.",
        "Bundled skills update automatically if you haven't edited them. If you've made changes, Realm offers the update.",
      ] },
    ],
  },
  {
    slug: "v3-2-3",
    title: "Realm v3.2.3",
    date: "2026-12-28",
    version: "v3.2.3",
    area: "Release",
    summary: "Fixes for long PDFs, the spaces rail and tab names.",
    short: "Whole page numbers in long PDFs, and a spaces rail that keeps scrolling",
    body: [
      { kind: "p", text: "Fixes for long PDFs, the spaces rail and tab names." },
      { kind: "h", text: "Fixed" },
      { kind: "ul", items: [
        "A PDF's page bar shows the whole page number. In a file of 100 pages or more, page 589 read \"58 of 600\".",
        "The spaces in the rail keep scrolling when the gap between two spaces passes under the pointer. With many spaces, the list could stop until you moved the pointer.",
        "Hovering a tab fades its name only where the close button covers it. A short name like \"Computers\" lost its last letters on hover even in a wide tab.",
      ] },
    ],
  },
  {
    slug: "v3-2-2",
    title: "Realm v3.2.2",
    date: "2026-12-28",
    version: "v3.2.2",
    area: "Release",
    summary:
      "Approvals now show exactly what you're allowing, along with fixes for readability, tabs, teammates and cloud computers.",
    short: "Approvals show exactly what you're allowing, plus readability and tab fixes",
    body: [
      { kind: "p", text: "Approvals now show exactly what you're allowing, along with fixes for readability, tabs, teammates and cloud computers." },
      { kind: "h", text: "Fixed" },
      { kind: "ul", items: [
        "A command approval is titled with the command it would run, on the card, the popup, the terminal line and the Mac and phone notifications. The agent's reason is still shown under it.",
        "A file-change approval from Codex names the files it changes. When allowing it also lets the agent write to a folder, every place the approval shows up says which folder.",
        "Section labels and timestamps were hard to read in dark mode, and in some themes imported from VS Code. They now have enough contrast in every theme.",
        "Show all tabs works from the keyboard: Tab reaches a row's close button, and Delete or Backspace closes the row. A tab strip you scrolled by hand stays put when a tab opens or closes.",
        "With \"Tell me\" set to \"When the work is done\", asking a teammate that was already busy with someone else's work told you it was done straight away. Now Realm waits until that work actually finishes.",
        "A page opened while Realm was still switching spaces could vanish once the switch finished.",
        "Stopping a cloud computer that was already stopped no longer resets its \"stopped since\" time, and a computer that may still be billing keeps its warning through Stop and Start.",
        "Choosing a computer size that isn't on the list is refused before anything is asked of the cloud provider.",
        "A sub-agent's Report row no longer shows a raw tag from the Claude CLI.",
        "The captions in Settings show in full.",
        "Choosing a run on a space's Tasks page no longer fades out the previous one, and a folder you visited that has since been deleted says so.",
        "The window's top-right corner is no longer left unpainted when the side panel is open.",
      ] },
    ],
  },
  {
    slug: "v3-2-1",
    title: "Realm v3.2.1",
    date: "2026-12-27",
    version: "v3.2.1",
    area: "Release",
    summary:
      "Going back to a long chat no longer holds up the window, and an agent waiting on a pull request hears about a failed check right away.",
    short: "Faster returns to a long chat, and failed checks reach an agent right away",
    body: [
      { kind: "p", text: "Going back to a long chat no longer holds up the window, and an agent waiting on a pull request hears about a failed check right away." },
      { kind: "h", text: "Improved" },
      { kind: "ul", items: [
        "An agent waiting on a pull request's checks hears about the first one that fails, where it used to wait for every other check to finish. It also waits for runs started by hand on the request's latest commit, such as live checks, which GitHub doesn't list on the request.",
      ] },
      { kind: "h", text: "Faster" },
      { kind: "ul", items: [
        "Going back to a very long chat held up the window for about 0.4 seconds. Now it's under a tenth of a second: rows far from where you left off are laid out a few at a time once the chat is showing.",
        "Pointing at a row in the sessions sidebar takes less than half the style work it did. The end of the row's title now clears from right to left as its buttons appear.",
      ] },
    ],
  },
  {
    slug: "v3-2-0",
    title: "Realm v3.2.0",
    date: "2026-12-26",
    version: "v3.2.0",
    area: "Release",
    summary:
      "Run sessions on a Linux computer you already have or one Realm makes for you in Google Cloud, and see what every teammate is working on, what it's waiting for and what it costs.",
    short: "Sessions on a Linux computer, and a board of your team's open work",
    body: [
      { kind: "p", text: "Run sessions on a Linux computer you already have or one Realm makes for you in Google Cloud, and see what every teammate is working on, what it's waiting for and what it costs." },
      { kind: "h", text: "New" },
      { kind: "ul", items: [
        "**Sessions on another computer.** Pick a computer from the chip under the prompter, then a project on it. The session runs there and you follow it from your Mac. Once a session has run, it stays on that computer. Sub-agents it starts there show up on your Mac, with their questions and approval cards.",
        "**Add a Linux computer you have.** Choose Add a computer… and pick one from your SSH config, or type its address. Realm shows you the computer's fingerprint before it connects to a new one, makes its own key and keeps it in your Keychain. Your SSH files are only read. If a step fails, you can read the log and try again from that step, or come back to it later in Settings ▸ Devices.",
        "**Google Cloud computers.** Realm can make one and set it up for you, in small, medium or large. You can change the size later from Edit.",
        "**They stop themselves.** A Google Cloud computer Realm makes stops after 30 minutes with nothing running on it. Choose anything from 15 minutes to 4 hours, or turn it off. Computers you made before 3.2 stay on until you set a time in Edit. If you message a session on a stopped computer, the message waits and Realm gives you a Start button.",
        "**Your code and sign-ins, over there.** Clone this space's repo, or any other, onto the computer from the project chip. You can sign in to GitHub, Claude and Codex on it from Realm too.",
        "**Edit a computer.** Settings ▸ Devices shows how long each one has been up and what it costs an hour. Start it, stop it, rename it or update Realm on it. Remove lists exactly what will be deleted first.",
        "**Computers left behind.** If Realm made something in your cloud account and couldn't finish or remove it, Settings ▸ Devices keeps it in its own list so it doesn't go on billing you unseen.",
        "**The team board.** A space's Team page opens on its open work, grouped by who acts next. Waiting on you comes first. Each row says where the work stands in plain words, like \"Checks failed\" or \"Ready to merge\", and opens the pull request when you click it. Finished work stays under Done this week.",
        "**What each teammate costs.** See a teammate's cost for today, 7 days or 30 days, split into its own chat and the sessions it started, with how often it was woken and by whom. The Team page ranks everyone. Costs use API list prices.",
        "**Updates that install themselves.** Press ⌘Q while nothing is working and Realm installs the update it has downloaded, then comes back in the menu bar. This is on unless you turn it off in Settings ▸ General ▸ Updates.",
        "**Tabs like Safari's.** Tabs in the side panel and in Documents share the width evenly. When they run out of room, Show all tabs lists every one.",
        "**Back and Forward in Documents.** Step through the folders and files you've opened, with the buttons or ⌘[ and ⌘]. A path bar shows where the open file lives, and you can click any folder in it.",
      ] },
      { kind: "h", text: "Improved" },
      { kind: "ul", items: [
        "With notifications set to \"When the work is done\", a team tells you once, when all of it is finished. It used to notify you at almost every turn.",
        "The files a reply names sit together in one panel, a row for each, and nothing jumps when you point at them.",
        "Menus inside the app are Realm's own now. They stay clear of web pages, and you can type a letter to jump to a row.",
        "Hovers ease in and out across the app, and buttons that appear on hover fade in where they are.",
        "The box of waiting messages above the prompter folds when you click anywhere along its top.",
        "The sessions sidebar is a rounded sheet like the panes beside it, and the session background is a little dimmer in dark mode.",
        "When Codex asks for approval, the request comes to you. Codex 0.180 can pick its own reviewer on some setups, so Realm now names you every time.",
        "An agent driving Realm's own window can't use the controls that would raise its access, such as creating a scheduled task.",
        "Quitting Realm fully ends every agent it started.",
        "Your messages to a teammate go ahead of messages from other agents. Those now go in together as one turn and fold into one row.",
        "Messages waiting in a queue survive a restart. Yours come back marked \"From before the restart\" and wait for you to press Send now.",
        "A teammate can leave another one a note without waking it. The note is read with the next turn, or you can send it now.",
        "Sub-agents over the limit wait their turn and show their place in line. They used to be refused. Set how many run in Settings ▸ RAM ▸ Working at once, or leave it on Automatic.",
        "Agents waiting on a pull request share one check with GitHub, so they no longer each keep asking.",
        "If another agent's note arrives with your message, changing access, teammates or schedules asks you first, even on Full access.",
        "Messages, answers and Stop wait while a computer is out of reach and are sent once when it's back. Files over 50 MB are left off, with a note saying so.",
        "Realm on another computer updates itself when nothing is running there. If the new version doesn't start properly, it goes back to the old one.",
        "Access tokens for your computers moved from a file into the Keychain. If you go back to 3.1, you'll need to make each computer's token again.",
      ] },
      { kind: "h", text: "Faster" },
      { kind: "ul", items: [
        "Quick chat no longer uses your processor and graphics while it's hidden.",
      ] },
      { kind: "h", text: "Fixed" },
      { kind: "ul", items: [
        "A divider's tooltip could open while you dragged it and stay on screen.",
        "Starting several agents at once in the same repository could make one of them fail.",
        "A message sent right after Stop could sit in the queue and never go out.",
        "With Codex and other agents besides Claude, messages you had queued went out as soon as you pressed Stop. They now wait until you've sent something new.",
        "Opened over a split, the full-window viewer let the lines between the panes show through, and a video changed size as it started.",
        "In light mode with a background on, the right pane could have a near-black edge along its top and left.",
        "With a background on, the top of a session looked see-through under its bar.",
        "In light mode, some buttons in Settings were so faint they read as plain text.",
        "The prompter's placeholder was cut in half in a narrow pane.",
        "Commands like ffmpeg put up the card for generating a picture or video.",
      ] },
    ],
  },
  {
    slug: "v3-1-2",
    title: "Realm v3.1.2",
    date: "2026-12-25",
    version: "v3.1.2",
    area: "Release",
    summary:
      "Dragging the side panel or a split over a background picture is smoother, and a message sent right after Stop is no longer cut short.",
    short: "Smoother drags over a background picture, and Stop no longer cuts your next message short",
    body: [
      { kind: "p", text: "Dragging the side panel or a split over a background picture is smoother, and a message sent right after Stop is no longer cut short." },
      { kind: "h", text: "Improved" },
      { kind: "ul", items: [
        "A sub-agent with its own worktree starts from the latest main branch when your folder has no commits of its own, and it says which commit it started from. Before, it started from your folder's commit, even if that was far behind. If your folder has its own commits, nothing changes.",
      ] },
      { kind: "h", text: "Faster" },
      { kind: "ul", items: [
        "Dragging the side panel's edge or a split dropped frames whenever the chat had a background picture behind it, Wave included. It's smoother now. The side panel went from 50.2 to 64.8 moves a second and a split from 27.1 to 41.4, measured against 3.1.1 over four launches each.",
      ] },
      { kind: "h", text: "Fixed" },
      { kind: "ul", items: [
        "If you pressed Stop and sent a new message straight away, the stopped turn's late result could end the new message early. It's ignored now.",
        "In setup, a long line from an install pushed both agent cards past the right edge of the sheet. The cards stay inside it and the line is cut short.",
        "An answered permission card snapped away when you pressed Deny. It fades out now, the way it does for Allow.",
        "In a narrow pane, the folded line above the prompter could cut a word in half beside \"1 needs you\", so it read \"8 su…\". The word is dropped whole now and the count stays.",
        "A sub-agent working in its own worktree could list nearly every file in the repository in its report. It lists only the files it changed, up to 40, then a count of the rest.",
        "With a background on, an empty split pane was grey in light mode. It matches the theme now.",
      ] },
    ],
  },
  {
    slug: "v3-1-1",
    title: "Realm v3.1.1",
    date: "2026-12-25",
    version: "v3.1.1",
    area: "Release",
    summary:
      "The chat and the side panel float as their own sheets, a new Realm starts on a blue and pink wave, and pages settle in where they used to cut.",
    short: "Floating sheets, a wave for a background and pages that settle in",
    body: [
      { kind: "p", text: "The chat and the side panel float as their own sheets, a new Realm starts on a blue and pink wave, and pages settle in where they used to cut." },
      { kind: "h", text: "Improved" },
      { kind: "ul", items: [
        "**The chat and the side panel float.** Each is its own sheet now, with a small gap around it and the same small rounded corner on all four corners. The sidebar and full pages like the Library and Settings use that corner too. A background picture, scrolled text and a web page all stop at the curve. To resize the side panel, drag the gap between the two sheets. A line shows down the middle of it while you do.",
        "**A wave for a background.** A new Realm starts on the blue and pink wave from setup, where it used to start with no background at all. It's called Wave and it's first in Settings ▸ Appearance ▸ Background, with a lighter picture for light mode and a deeper one for dark. If you already saved a background, Off included, it stays as it was. \"Original colours\" is gone: a picture keeps its own colours in an empty new session and takes your theme's tint once you send a message. Off now gives you solid panes, where the desktop used to show through.",
        "**Pages settle in.** The Library, Connections, Schedules, Pull requests, Settings, a space's page and your profile open with a small rise and fade, and so does each section inside them. Before, they cut. A new session's greeting rises in the way an existing chat's messages do, and you can type from the first frame. With Reduce motion on, pages only fade.",
        "Opening a sub-agent shows Realm's loading grid while its log is read, with Stop still in reach. If the read fails it says so and offers Try again. A sub-agent that no longer exists says \"This sub-agent is gone\", where the tab used to drop back to the list without a word. The Sub-agents label at the top goes back now, like the arrow beside it.",
        "The Running pill has Realm's rounded-square corners, folded and open. It used to be a capsule.",
      ] },
      { kind: "h", text: "Faster" },
      { kind: "ul", items: [
        "In a long chat, folding and opening the sidebar is smoother, and pressing or letting go of the sidebar's edge no longer freezes the window.",
      ] },
      { kind: "h", text: "Fixed" },
      { kind: "ul", items: [
        "Dragging a tab or a sidebar row blanked the web page beside it for the whole drag. A picture of the page now holds its place until you drop.",
        "With the side panel put away, a chat's ··· button sat under the \"Hide session\" button. It sits beside it now.",
        "On the Library or any other page, clicking the tile of the space you're already in did nothing. It takes you back to your sessions.",
        "In the Team and space menus, Edit teammate and Group sessions by had no icon, so their text sat out of line with the rows around them. They have one now.",
        "In setup on a Mac without Node.js, Codex's notice and its Get Node.js button were drawn on top of the Codex row. They sit under it now.",
      ] },
    ],
  },
  {
    slug: "v3-1-0",
    title: "Realm v3.1.0",
    date: "2026-12-24",
    version: "v3.1.0",
    area: "Release",
    summary:
      "Jupyter notebooks open as notebooks, Realm watches your pull request for you, browser panes get incognito tabs, and typing / opens a new menu.",
    short: "Notebooks, a watched pull request, incognito tabs and a new / menu",
    body: [
      { kind: "p", text: "Jupyter notebooks open as notebooks, Realm watches your pull request for you, browser panes get incognito tabs, and typing / opens a new menu." },
      { kind: "h", text: "New" },
      { kind: "ul", items: [
        "**Jupyter notebooks.** A notebook opens as a page of cells and outputs, where it used to open as raw JSON. Markdown and math are drawn, code is highlighted, and tables, plots and errors show as they would in Jupyter. Switch to Source to see the file itself. Notebooks are read-only for now. Thanks to Yaw for asking for it.",
        "**Your pull request, watched.** When your branch has a pull request, the Changes pane shows it on one line with its checks, such as \"3 of 7 checks passed · 2 running\". Click it and the request opens in its own tab beside the session, with its checks as they run, its reviews and its latest comments. The line under the prompter shows where it stands too, such as \"PR #1072 · checks running\". Realm notifies you when a request you shipped from Realm merges or a check fails, and Settings ▸ Notifications has a switch for each.",
        "**Incognito tabs.** Choose New incognito tab from the browser pane's + menu, or right-click a link. Realm keeps no history, cookies or sign-ins from them, and clears it all when you close your last incognito tab. Agents can't see, read or drive an incognito tab.",
        "**A new / menu.** Typing / in the prompter opens a short menu: up to three skills you used last in the space, each with what it does on a second line, then All skills, the session's model and permission mode, and All commands. Typing after the slash still searches everything. It opens in the middle of a message too, and every skill you pick in a message now reaches Claude or Codex. Thanks to Yaw for building it.",
        "**A Running pill.** A small pill shows the sessions working in your other spaces, and only while there are some. Open it for a list grouped by space, click a row to go to that session, or press Stop to end its turn. It sits in any corner or docks in the sidebar. Thanks to Yaw for building it.",
        "**Pin a tab.** Right-click a tab in the side panel or in Documents to pin it, close it, close the others or close the ones to its right. Pinned tabs stay at the start of the strip and come back after a relaunch.",
        "**A colour picker.** The Icon and colour row for a space or a profile ends in a rainbow dot. It opens a picker with a colour field, a hue slider and a hex box, so you no longer need to know a hex code. Thanks to Yaw for building it.",
        "The browser pane's ⋯ menu can open the page in your default browser. The menu names it, for example \"Open in Google Chrome\".",
        "Hover a link in a browser pane and its address shows at the bottom left, as it does in Chrome.",
      ] },
      { kind: "h", text: "Improved" },
      { kind: "ul", items: [
        "Files you attach show as square previews in the prompter, not pills. A picture fills its square, a PDF shows its first page, and other files show their mark with the name underneath. A queued message shows its files the same way.",
        "The files an agent makes in a turn sit on a shelf under its reply, pictures as square previews and every other file as its own icon.",
        "A finished sub-agent comes back as a short card: its state, name and time, then a one-line takeaway. Hover it for Reply, Copy, Read and Open. Read opens the full report in place.",
        "Queued messages and the sub-agents a session is waiting on are one line over the prompter, such as \"3 queued and 4 sub-agents\". Click it and it opens into two tabs, Sub-agents and Queued.",
        "The Documents home beside a session shows one list at a time, under a switch: This session or Library. A search covers both. A folder is one line there and in the Library: its mark, its name and its count.",
        "Tabs in the side panel and in Documents keep their names and scroll sideways when they run out of room. Before, they squeezed down to a letter.",
        "The permission card in a chat now moves the way the cards in the window's corner do. It rises in, the button you press stays pressed for a moment, and the card fades and folds away, so the chat below glides up where it used to jump.",
        "In a chat, text stays sharp right down to the top of the prompter and only blurs behind it. Before, the last couple of lines faded out early.",
        "More of the LaTeX agents write is typeset where it used to show as source: a formula written in the middle of a sentence, align and equation blocks with no delimiters, and math code blocks.",
        "Point at one of your own messages, or at the answer that closes an earlier turn, and Copy and Quote appear.",
        "A file card in a reply says \"Open on the right\" when you hover it, and has a Reveal in Finder button beside it.",
        "When a reply names a teammate, such as @review, the name shows with an icon. Click it to open that teammate's chat beside the one you're in.",
        "The Team header's + is now a ··· menu with Add a teammate, Edit teammate and Team settings, and each teammate row shows its own ··· when you hover it.",
        "When a teammate's long chat on Claude goes quiet, Realm now summarises it then, so your next message is less likely to wait for that. You see the usual \"Context compacted\" line. Message the teammate during a summary and the summary is cancelled, so your message doesn't wait for it.",
        "In Code review, a pull request's checks are a live list: failed first, then running, queued and passed, with a Log button on each.",
        "The account lists in Settings are redrawn. Each account is one row with its name, its status under it, and a button only when there is something to do. Rename and Remove are in a menu on the row.",
        "When you sort the Library, tiles glide to their new places.",
        "While a web page loads in an empty tab, Realm's loading grid shows in the middle of the pane. Before, the pane sat empty.",
        "The Mac app's icons are redrawn with squarer corners, the rail's Connections button shows two plugs pushed together, and the highlighted row in a menu follows the menu's rounded corner.",
        "The line that shows while an agent works has many more labels to draw from.",
        "The Sub-agents tab's bar no longer has an X. It only hid the side panel, and it read as closing the tab.",
      ] },
      { kind: "h", text: "Faster" },
      { kind: "ul", items: [
        "In a very long chat, dragging the side panel's edge and resizing the window no longer stutter, and pressing the edge no longer freezes the window. On one MacBook, resizing the window over a long chat drew about 5 frames a second in 3.0.9 and 38 to 52 in 3.1.",
        "Long chats respond faster: going back to one, pressing Deny on a permission card, and ending a turn.",
        "On a large Library, the page no longer goes blank while a new sort order loads.",
      ] },
      { kind: "h", text: "Fixed" },
      { kind: "ul", items: [
        "After you open Realm, reading your teammates' past sessions no longer makes the rest of the app wait. Switching sessions and everything else keeps responding while the lists load.",
        "When an agent drives Realm's window and sends a message through it, the message now shows as \"Asked by\" that session. Before, it looked like you typed it. Thanks to Yaw for the fix.",
        "The ··· menus at the right edge of the sidebar and of a pane opened from the button's left edge and ran out over the page. They now open lined up with the button's right edge.",
        "In a narrow pane, \"Waiting on 1 sub-agent\" broke onto several lines over the rows around it. It stays on one line now.",
        "Plain buttons light up under the pointer again, and darken a step more when pressed.",
        "In dark themes, the line along the top of the window is now as thin as the sidebar's and no longer disappears over the image viewer.",
        "Each Realm folder on a Mac now keeps its own cloud keys. If you run Realm from your own folder (you set REALM_HOME) and added a cloud key there before 3.1, add it once more after updating. Until you do, Usage shows that provider as not set up, with the command to run. The normal ~/Realm folder isn't affected.",
      ] },
      { kind: "h", text: "Realm Mobile" },
      { kind: "ul", items: [
        "Long formulas inside a sentence now fit the screen or scroll. Before, they were cut off. Thanks to Yaw for the fix.",
      ] },
    ],
  },
  {
    slug: "v3-0-12",
    title: "Realm v3.0.12",
    date: "2026-12-24",
    version: "v3.0.12",
    area: "Release",
    summary:
      "Realm no longer stops responding for several seconds at a time on a Mac with a lot of history. Only the first load after you open the app can still take a few seconds.",
    short: "Fewer long pauses on a Mac with a lot of history",
    body: [
      { kind: "h", text: "Fixed" },
      { kind: "ul", items: [
        "On a Mac with a lot of history, Realm could stop responding for several seconds at a time. Switching sessions, opening a diff and loading a teammate all waited until it came back. The cause was a teammate's list of past sessions: every time it loaded, Realm read everything those sessions had ever stored. Realm now remembers the answer, so only the first load after you open the app can still take a few seconds.",
      ] },
    ],
  },
  {
    slug: "v3-0-11",
    title: "Realm v3.0.11",
    date: "2026-12-23",
    version: "v3.0.11",
    area: "Release",
    summary:
      "Pictures and files stay with the session that made them, a long chat opens at its newest message, and the panes beside a session are solid over a wallpaper. The copy of Claude inside Realm can now run Claude Opus 5.6 and Claude Sonnet 5.6.",
    short: "Files stay with their session, and Opus 5.6 and Sonnet 5.6 come to Realm's own Claude",
    body: [
      { kind: "h", text: "Fixed" },
      { kind: "ul", items: [
        "Pictures and files saved by one session should no longer show up under another session's turn, in \"Made in this turn\" or the Library. That includes two sessions working in the same space. When Realm can't tell which session made a file, it shows it on neither. This applies to new turns. Entries already listed under the wrong turn stay for now.",
        "Opening a long chat could leave it well above its newest message, and opening a file beside a chat could do the same. Either way it stopped following new messages. A chat now opens at its newest message and keeps following new ones. If you had scrolled up, it leaves you where you were.",
        "With a wallpaper on, the terminal, a computer, changes, the file viewer and other panes beside a session showed your desktop through them, and so did the thin line between a chat and the pane beside it. They are solid now. Sessions still show the wallpaper.",
        "In a very narrow chat, the \"Implement with…\" button on a plan card ran past the card's right edge. The buttons stay inside the card now: the button drops to its icon when there isn't room for the words.",
        "In a narrow chat, the line under the newest answer that shows how long it took and the time could wrap onto the top of the plan card below it. It now pushes the card down instead.",
      ] },
      { kind: "h", text: "Faster" },
      { kind: "ul", items: [
        "Sorting a large Library responds much faster.",
      ] },
      { kind: "h", text: "Improved" },
      { kind: "ul", items: [
        "The copy of Claude that comes inside Realm can now run Claude Opus 5.6 and Claude Sonnet 5.6, and both are in Realm's own model list. A Mac with an up-to-date Claude Code already had them. If the Claude Code on your Mac is too old, Realm now uses its own copy and keeps working, and Settings tells you which install it skipped, the version it needs and how to update it. Naming \"Opus\" or \"Sonnet\" as a sub-agent's model now means 5.6.",
      ] },
    ],
  },
  {
    slug: "v3-0-10",
    title: "Realm v3.0.10",
    date: "2026-12-22",
    version: "v3.0.10",
    area: "Release",
    summary:
      "A very large Library no longer freezes Realm for a few seconds at a time, and the strip across the top of the window is one solid colour. Fixes for plans, approval cards and tabs come with it.",
    short: "No more Library freezes, and the window's top strip is one colour",
    body: [
      { kind: "p", text: "A very large Library no longer freezes Realm for a few seconds at a time, and the strip across the top of the window is one solid colour. Fixes for plans, approval cards and tabs come with it." },
      { kind: "h", text: "Fixed" },
      { kind: "ul", items: [
        "\"Made in this turn\" and the Library could list pictures that a session in another space was saving at the same moment. A session in another space that only listed a folder no longer gets the pictures being saved in it. Sessions that share a space or a git folder can still get each other's pictures, and so can a session that opens the exact picture or names it in its reply. A fix for those is coming. Pictures already listed in the wrong place are not removed.",
        "The strip across the top of the window showed two colours, see-through over the session and solid over the side panel. It is one solid colour now. The Sidebar translucency setting no longer changes anything you can see.",
        "A sub-agent that ended on a plan sat in Needs you, waiting for an approval nobody was there to give, and the session that started it never got an answer. Its plan now goes straight back to that session.",
        "A long plan in the sub-agent viewer was cut off under a pale band, with no way to open it. It now fades out cleanly, and \"Show full plan\" opens all of it.",
        "In a plan with ten or more steps, the card cut the first digit off the step numbers, and \"Implement with…\" wrapped onto two lines in a narrow chat. The numbers show whole now, and the button stays on one line.",
        "With a very large Library and a Documents tab open, Realm could freeze for a few seconds at a time, over and over. That loop is gone, and typing, clicks and switching spaces no longer wait behind it. A short pause when a space first opens remains. Thanks to @yawbtng for reporting it.",
        "A web search in a Codex session showed as failed, with raw JSON on its card, even when it had worked. It now shows as finished, with what was searched and the results. Thanks to @yawbtng for the fix.",
        "The ⌘K palette was see-through, so the chat and wallpaper behind it made it hard to read. It has a solid background now. Thanks to @yawbtng for the fix.",
        "A file card's label showed a blue cube for every space, and the prompter's space chip drew a space's picture small inside a coloured tile. Both now show the space's own icon or picture, the way the sidebar does.",
        "Clicking a tab's padding, or the gap beside its speaker icon, did nothing. The whole tab takes the click now, in the side panel and in Documents.",
        "When Antigravity asked to run a long command, the approval card printed it twice and it ran past the card's right edge. The command shows once and stays inside the card.",
        "A bare realm://session address in a message came out as broken text. It is a link to that session now.",
        "An HTML page opened in Documents from outside your space folder showed as a plain, unstyled page, because the stylesheets, scripts and pictures beside it failed to load. They load now.",
        "The send button kept its full colour on an empty prompter in a new session and during setup, though it did nothing. It looks disabled now until there is something to send. A file with no text still counts.",
      ] },
      { kind: "h", text: "Faster" },
      { kind: "ul", items: [
        "A browser tab's page shows as soon as you switch to it, with no short blank wait first.",
        "Typing in a teammate's long chat keeps up better, and scrolling up it loads earlier messages a step at a time.",
      ] },
      { kind: "h", text: "Improved" },
      { kind: "ul", items: [
        "The approval cards in the window's bottom corner now move. A new request rises in, the button you press stays pressed for a moment, the card sinks away and the next one comes forward. With Reduce Motion on, they only fade.",
        "Adding a cloud machine now says, before you confirm, that Realm can't run sessions on it yet.",
      ] },
    ],
  },
  {
    slug: "v3-0-9",
    title: "Realm v3.0.9",
    date: "2026-12-22",
    version: "v3.0.9",
    area: "Release",
    summary:
      "The / and @ lists open in the right place on their first frame, and typing / shows your skills first. Three smaller fixes come with it.",
    short: "The / and @ lists open in place, and / shows your skills first",
    body: [
      { kind: "p", text: "The / and @ lists open in the right place on their first frame, and typing / shows your skills first. Three smaller fixes come with it. Nothing else changed." },
      { kind: "h", text: "Fixed" },
      { kind: "ul", items: [
        "For one frame the / and @ lists were drawn in the wrong place as they opened or narrowed. They open in the right place on their first frame now.",
        "Typing / opened on the ten commands and left your skills below the fold. It shows your skills first now, with the commands after them.",
        "Allow always built its prefix from the first two words of the whole command, so a command that began with VAR= assignments or a cd step was offered a rule that never matched. It bases the prefix on the first real program now, skipping those steps.",
        "When a list opened over the greeting, the greeting faded out under it and the two shared the screen for a moment. The greeting steps aside at once now.",
        "On the approval card, the Allow always pills broke over two lines and the space tile was drawn its own way. The pills stay on one line, and the tile looks like the sidebar's.",
      ] },
    ],
  },
  {
    slug: "v3-0-8",
    title: "Realm v3.0.8",
    date: "2026-12-19",
    version: "v3.0.8",
    area: "Release",
    summary:
      "A PDF added to the Library from outside your space folder opens in the PDF reader. Two wallpaper fixes come with it.",
    short: "PDFs from outside the space open as PDFs, plus two wallpaper fixes",
    body: [
      { kind: "p", text: "A PDF added to the Library from outside your space folder opens in the PDF reader again. Two wallpaper fixes come with it. Nothing else changed." },
      { kind: "h", text: "Fixed" },
      { kind: "ul", items: [
        "A PDF added to the Library from outside your space folder opened as a still picture of its first page. It opens in the PDF reader now.",
        "Over a wallpaper, the Documents pane's row of open files showed the dither at its right end while you scrolled. It no longer does.",
        "Over a wallpaper, the sub-agent viewer showed the desktop through it. It keeps the session pane's background now.",
      ] },
    ],
  },
  {
    slug: "v3-0-7",
    title: "Realm v3.0.7",
    date: "2026-12-18",
    version: "v3.0.7",
    area: "Release",
    summary:
      "Type / in the prompter to pick a skill, import the MCP servers you already set up in other tools, and type quickly in long sessions that use far less memory. In a test run, a keypress while a long answer streamed took 40 ms at the median, down from 128 ms.",
    short: "Skills from /, MCP import, and much faster long sessions",
    body: [
      { kind: "p", text: "Type / in the prompter to pick a skill, import the MCP servers you already set up in other tools, and type quickly in long sessions that use far less memory. Two fixes come with it." },
      { kind: "h", text: "New" },
      { kind: "ul", items: [
        "Type `/` in the prompter to see your skills and pick one. Thanks to Yaw (@yawbtng).",
        "Add connection can import the MCP servers you already set up in Claude Code, Codex, Cursor and other tools. Thanks to Yaw (@yawbtng).",
        "Import groups sessions by the project they ran in, and each group can become its own space. Sessions an earlier import left in Imported can now be sorted into their project spaces. Thanks to Yaw (@yawbtng).",
      ] },
      { kind: "h", text: "Improved" },
      { kind: "ul", items: [
        "Typing stays quick while a long answer streams: answers render block by block, hidden panes stop redrawing, and the app starts with a smaller first chunk. Thanks to Yaw (@yawbtng).",
        "Long runs with many tool calls draw only the rows near the view, so typing keeps up while they stream. Thanks to Yaw (@yawbtng).",
        "Realm uses much less memory with many long sessions open: transcripts no window shows are let go and read back when you open them, and the sidebar stops recomputing on every event. Thanks to Yaw (@yawbtng).",
        "Sub-agents no longer freeze a session, streamed answers arrive in smoother batches, and the database is faster. Thanks to Yaw (@yawbtng).",
        "Realm launches faster on a remembered login PATH, treats heavy swap as memory pressure, and throttles browser panes left idle in the background. Thanks to Yaw (@yawbtng).",
      ] },
      { kind: "note", text: "Measured on the built app with a scripted agent, 3.0.6 with the two fixes below against the same plus these changes. Typing while a long run streams: keypress to paint, median 128 to 40 ms, and 95th percentile 176 to 48 ms. Opening a long session: median 216 to 117 ms. Peak renderer memory during the typing run: 1,402 to 516 MB." },
      { kind: "h", text: "Fixed" },
      { kind: "ul", items: [
        "Light or Dark stays on the window after launch, instead of going back to the Mac's appearance.",
        "Design mode's outlines, and the picker's and annotate's, stay at 3:1 contrast against the page under them.",
      ] },
      { kind: "note", text: "The first launch after updating can pause for a few seconds, once, while the database updates." },
    ],
  },
  {
    slug: "v3-0-6",
    title: "Realm v3.0.6",
    date: "2026-12-18",
    version: "v3.0.6",
    area: "Release",
    summary:
      "A dense PDF no longer freezes the window, a long one scrolls smoothly, and pinch-zooming a big picture no longer freezes Realm. A round of smaller fixes and polish comes with it.",
    short: "PDFs and big pictures stop freezing, plus fixes and polish",
    body: [
      { kind: "p", text: "A dense PDF no longer freezes the window, a long one scrolls smoothly, and pinch-zooming a big picture no longer freezes Realm. A round of smaller fixes and polish comes with it. Nothing else changed." },
      { kind: "h", text: "Fixed" },
      { kind: "ul", items: [
        "A dense PDF, like a LaTeX math sheet, froze the whole window when it opened. It opens normally now.",
        "Scrolling a long PDF stays smooth.",
        "A PDF's page buttons and its page-number field didn't take clicks. They do again.",
        "Pinch-zooming a big picture froze Realm. It stays smooth now.",
        "Archiving the session in a pane opened a new session in its place. The pane is left empty now, with a New session button.",
        "Back from a page took you to the previous place instead of Home. It goes Home now.",
        "Picking Default in the model picker left the tick on the old model. It now unpins the session's model and the tick moves with it.",
        "The model picker's setup strip showed as an empty band when nothing needed setting up. It only shows now for a Hermes whose ACP server can't start, with the command to fix it.",
        "The Google Cloud logo was cropped. It shows the whole cloud now.",
        "Force Quit and other small macOS lists showed Realm's icon on a white plate. The icon fills its square now.",
        "The Usage page could scroll sideways. It never does now: the calendar fits its card and the narrow layout follows the column. The calendar shows only the newest weeks that fit, while its caption, colours and counts still cover the whole year.",
      ] },
      { kind: "h", text: "Improved" },
      { kind: "ul", items: [
        "A signed-out Claude or Codex card signs in from the card itself, with Sign in with Claude or Sign in with ChatGPT and a loading state. A login command only shows where it works for the CLI Realm runs, and Realm's own Sign in always comes first.",
        "Every row in the model picker shows its agent's real logo and colour. Agents without a brand colour draw at full strength instead of looking disabled.",
        "Setting up Hermes with `hermes pm install --extra acp` needs Hermes 0.21.6 or later.",
        "Design mode, the agent's cursor, its screen frame and its screenshot marks follow the theme's accent instead of blue, and change colour when you change theme.",
        "Motion is more consistent. A prompt you send rides up from the prompter to its place, and the prompter stays centred while it docks after your first message. The side panel slides open and closed the way the session does. The model chip turns the model's name over when the model changes, and \"Switch to …?\" fades in. The Fast mode switch slides like every other switch. Hovers ease in, and sidebar rows light up with a brighter, see-through fill under the pointer. Presses are still instant.",
        "Over a wallpaper, the Documents strips (your open files and the document's bar) sit on the page's colour with no dither dots, and the wallpaper's dither runs to the bottom of the pane instead of fading halfway.",
        "Usage charts round the top of each column and keep a square foot.",
        "A prompt you send lands clear of the transcript's top fade, so the blur no longer touches it.",
        "Each space's glyph is drawn solid on its colour tile.",
        "The white glisten across the loading mark is softer.",
        "The Apple beside This Mac sits on the label's baseline and is drawn at the label's height.",
        "session_read names each tool call's skill, file, command or address, so a teammate or lead reading a session can see what it did.",
      ] },
    ],
  },
  {
    slug: "v3-0-5",
    title: "Realm v3.0.5",
    date: "2026-12-17",
    version: "v3.0.5",
    area: "Release",
    summary:
      "Typing in a long session lags less while a run streams, though a very fast run can still make it lag. Seven smaller fixes come with it.",
    short: "Less typing lag in long sessions, and seven fixes",
    body: [
      { kind: "p", text: "Typing in a long session lags less while a run streams, though a very fast run can still make it lag. Seven smaller fixes come with it. Nothing else changed." },
      { kind: "h", text: "Fixed" },
      { kind: "ul", items: [
        "Typing in a long session lags less while a run streams. After you sent a message, Realm kept every block the run added on screen, even once you were back at the bottom, so a session with thousands of tool calls ended up drawing thousands of them and each keystroke waited in line. It now lets go of the old blocks as soon as you're back at the end, by scrolling there or clicking New messages. In a test session of 3,500 events, a keystroke while a run streamed took 216 ms at the median instead of 576 ms, and the window drew about 8,500 elements instead of about 29,000. It's still not instant: while a very fast run streams, a keystroke can take over 200 ms.",
        "Settings opened from the first-run Ready screen had no list of sections down the side. It has one now.",
        "Pointing at a model that needs setup in the model picker moved the whole picker, so the row under your pointer changed. The picker stays where it is.",
        "The sign-in panel in the model picker ran past the bottom of its card at the code step. It now fits inside the card.",
        "The placeholder in the sign-in code field was too faint to read in every theme. It's darker now.",
        "A Markdown file on a Windows drive or a network path couldn't find the pictures it linked by relative path. It finds them now.",
        "On Linux without a keyring, Realm stored and read its app token with a key that's built into Chromium, which protects nothing. It no longer does that, and deletes a copy it finds.",
      ] },
    ],
  },
  {
    slug: "v3-0-4",
    title: "Realm v3.0.4",
    date: "2026-12-07",
    version: "v3.0.4",
    area: "Release",
    summary:
      "Most of Realm is redrawn: a new window, prompter and transcript, with tool calls folded to one line. A session can read like a terminal, Markdown files open as pages you can edit, the Library has folders, filters and stars, and you can keep talking to a session while its sub-agents run.",
    short: "A new window, Terminal view and a Markdown viewer",
    body: [
      { kind: "p", text: "Most of Realm is redrawn: a new window, prompter and transcript, with tool calls folded to one line. A session can read like a terminal, Markdown files open as pages you can edit, the Library has folders, filters and stars, and you can keep talking to a session while its sub-agents run." },
      { kind: "note", text: "This is the first public Realm 3 release. These notes cover the changes since 2.26.0." },
      { kind: "h", text: "New" },
      { kind: "ul", items: [
        "**Chalk and Ink.** Pick a black-and-white Realm icon in Settings ▸ Appearance.",
        "**A new window.** The frame, sidebar, colours, type and icons are redrawn. The icon rail and the space column each mark where you are, and the Team heading in the sidebar opens the space's Team settings. A custom theme's colour now reaches the title bar, the rail and the rim of the frame. A space with an uploaded picture shows it edge to edge on its tile, with no colour ring.",
        "**A new prompter.** The prompter holds your draft, your attachments and one row of controls. Review, working status and queued messages sit above it, and the machine and workspace sit below. A new session centres the greeting and the prompter over your wallpaper. Send stays off until there's a draft or an attachment, and Tab fills the grey suggestion so you can edit it before you send. Attachment chips fold behind a +N and open in place. A waiting message shows your words first, then \"Sends when this turn ends\" with Edit, Remove and Send now.",
        "**A new transcript.** A prompt you send lands near the top, with room under it for the reply. A tool call is one line: a glyph, a past-tense verb like Read, Edited or Ran, its target, its counts and the time. Open a line and its arguments, output and diff sit on one card, with a copy button on a command and an Open in Changes link on an edit. A run of calls folds to one sentence, like \"Read 6 files, ran 2 commands\", and a failed call ends in a red \"Failed, exit N\" pill. Under an answer, copy, retry, hand-off and the thumbs share one row with the turn's time. A skill, file, sub-agent or teammate named in a message is drawn in the sentence as its mark and name, and a click opens it.",
        "**Terminal view.** A session can read like a terminal agent: the whole transcript in the code font, across the full width of the pane, with a `>` prompt at the foot. Your messages are `>` lines, answers start with `●`, and a tool call prints as its name and argument with its output under it. Long output shows its first 3 and last 2 lines, with a \"+N lines\" line that opens the rest in place. A permission prints as a line too, and with the prompt empty you answer it with y, a or n. The prompt takes pasted and attached files, / commands and @ mentions, the model's name on the status line opens the model list, and Shift+Tab steps through the modes. Turn it on from the session's ••• menu, or make it the default in Settings ▸ Appearance ▸ Sessions ▸ Session view. Chat view is still the default. Questions, plan approvals and sign-in offers keep Realm's cards in this view.",
        "**Native terminal.** The same menu has a third choice. Terminal view is Realm drawing the session as text. Native terminal is the agent's own CLI, the real Claude or Codex terminal app, running on the same conversation, so every command the CLI has is there. A session can't switch in the middle of a turn, and while it's in Native terminal, prompts from the prompter, teammates and your phone are refused. The agent remembers what you did there, but those turns don't show in Realm's transcript yet.",
        "**Markdown files read like a page.** In the Documents pane a Markdown file sits in a centred column about 75 characters wide. The details at the top of the file show as properties: dates written the way you'd say them, links you can click, lists as their items, true and false as a box. Task lists draw as checkboxes, and ticking one saves it to the file. Opened from the Library, a Markdown file from your space's folder can be edited where you read it: select text and a small bar offers Bold, Italic, Heading, Bulleted list, Link and Code, and your changes are saved to the file. A file from outside the space says Read-only.",
        "**The Documents pane opens on the Library.** You get the space's folders, a list or a grid, New folder, and Filter and Sort menus, kept per space. Folders open inside the pane, with Back, Forward and a breadcrumb up to the Library. Click the Documents tab and your open files show as a row of tabs under it, each with a mark for its kind of file. A PDF gets a bar for pages and zoom, and a bare URL in a document is now a link.",
        "**A bigger Library.** The Library's column keeps Files, Saved, Skills and Memory at the top, with each section's filters under them: Recents, Made in sessions, Added by you, Starred, kind and space. Star a file to find it again. Cards and rows say more about each file, like a PDF's page count or a video's length, and a wide window now fits up to eight files across. An HTML study guide opens in the viewer and runs there, quizzes included. A question you ask from a file's viewer is answered right there, and it only becomes a session if you save it.",
        "**Keep talking while sub-agents run.** A session can end its turn while its sub-agents are still working, so you can keep sending it messages. A tray above the prompter lists each sub-agent and how many are done. One follow-up that depends on their results waits in a pill above the tray, where you can edit it, send it now or remove it. A batch of launches reads as one \"Started 3 sub-agents\" line. The sub-agent viewer is redrawn, uses the session's own prompter, and keeps your draft and your place for each sub-agent. The sidebar lists up to five sub-agents under a session, with Show all for the rest, and a selected teammate lists its sub-agents under it too.",
        "**Ultra effort for Claude, and a new model menu.** Claude sessions can run at Ultra, the level above Max, on the models that report they can run it. The model menu is one searchable list grouped by maker, with one line per model, and effort, Fast mode and your account are in the same popover. The effort track lights up as you climb, with sparks at Max and Ultra. In the prompter the model chip is plain text, and only the effort word carries colour.",
        "**Goal is a prompter mode.** The prompter has four modes, Build, Plan, Ask and Goal, and one is on at a time. Choose Goal in the \"+\" menu, or type /goal and your next message becomes the objective. Goal runs with Build's permission.",
        "**Design mode in the browser pane.** One Design button in the browser toolbar turns it on. Click an element on a live page and change its text, type, colour, spacing or shape in the inspector beside it. The page updates as you type. On a local page, Send to prompter hands your edits to the session as a change request. On any other site the edits stay until the page reloads, and Copy changes copies them as CSS. Ask about this element opens a small prompter right under the element you picked, and the agent's edit lands in the file. Versions, undo and redo are in the inspector.",
        "**More in the browser pane.** Chromium's DevTools open docked inside the pane, from the browser bar, with ⌥⌘I or with Inspect Element. The new tab page has a compact address field and a Tools list with each tool's keys. A tab that's making sound shows a speaker you can click to mute it. Right-click a tab for Close, Close others and Duplicate.",
        "**Approvals in the window's corner.** A request an agent is blocked on shows as a card in the bottom-right corner of the window when its own card isn't on screen. The newest is in front with a count of how many are waiting. Allow and Deny answer it right there, and ⌥⌘↵ allows the front card. On a Claude shell command, Allow always asks what it should cover: this command, every command with the same prefix, or any command. Settings ▸ Notifications ▸ Approval popups turns the cards off.",
        "**Find with ⌘F.** A bar opens at the top of the session and highlights every match. ↵ and ⇧↵ step through them. A This session / All sessions switch widens the search to every session in the space, and picking a result opens that session on the same words.",
        "**File cards in replies.** A reply can name its main files, and each one shows as a card. Under a turn, a Made in this turn row shows up to three of the files it made or changed, with a +N for the rest. The session summary lists the first five outputs, and See all opens an Outputs tab with every file the session made.",
        "**A new image viewer and video player.** A picture sits on a dotted canvas inside the window's frame. Scroll or pinch to zoom at the pointer, and drag, hold Space or use the middle mouse button to pan. Mark up with a pen, highlighter, arrow, box or text, with Undo and Save copy. A switch under the viewer's prompter picks what your message does: Ask answers on the viewer, Edit asks the agent for a new version that comes back beside the original as v2, and Send to session takes it to a session you choose. The video player has back and forward 10 second buttons.",
        "**Tables you can expand and copy.** Tables in a session and in a document are one card with shaded rows. Expand opens a table full width in a sheet, and Copy gives you Markdown or CSV.",
        "**Ask about a pull request without leaving the page.** On the code review page, Ask shows its answer right there, above the prompter. Save as a session keeps it and leaves you on the page, and Open in new session keeps it and takes you there.",
        "**A new Usage page.** Settings ▸ Usage shows spend by engine, a chart you can step through with the keyboard, plan limits, where the spend went, your heaviest sessions and a monthly budget. Each Codex account you're signed in to gets its own plan limits. Codex runs that Realm didn't start, like ones from the Codex app, show as their own \"Codex outside Realm\" series and aren't added to your totals. Every breakdown has a Runtime column.",
        "**Settings and Profile, redone.** Every Settings page follows the new design. Engines is a grid of tiles, and each opens a sheet with Update, Accounts and Health. Passwords puts search first and lists passwords and passkeys together. Permissions groups what Realm can ask macOS for into cards, with one Ask for all button. RAM opens on a gauge of your Mac's memory. In Space settings, Team has its own page, and Skills and Memory look like their Profile pages. You shows your year as a heat grid.",
        "**A new Connections page.** Your connections are one list with filters and brand tiles, and an add sheet. Opening one puts its detail beside the list: status and Reconnect, which spaces it's available in, its permissions, and each tool with its own allow checkbox.",
        "**Antigravity as a Gemini engine.** Antigravity, Google's `agy` CLI, is in the model picker ahead of the Gemini CLI, with its own multicolour mark and each model's own thinking levels on the effort track. Run `agy` once and sign in with a personal Google account first. A Google Workspace account is refused when you send a prompt, and Realm shows the sign-in hint when that happens. The Gemini CLI stays as the API-key route.",
        "**Nine more skills ship with Realm.** They are deslop, ship-feature, heavy-work, app-store-review, swiftui, app-growth, mac-upkeep, mac-app-design and ios-hot-reload. A space turns on only the ones that fit it: a space with a git checkout gets the code skills, and one with an Xcode project or a Swift package gets the Apple ones. mac-upkeep, mac-app-design and ios-hot-reload stay off until you turn them on. On an install you've upgraded, the skills you already had stay on everywhere.",
        "**A new first run.** Onboarding is replaced, and pairing your phone happens in the same dialog. It can import your past Claude Code, Codex and Cursor sessions in the background, matched to your spaces by the folder they ran in. A session is never imported twice.",
        "**New themes.** Absolutely is a new built-in theme in dark and light, with a clay accent and purple skill chips. Nord has a light face, and Quiet is a new light theme. A theme can now set its own colour for skill chips.",
        "**Your wallpaper, quieter.** Once a session has begun, its wallpaper sits behind it as a one-colour dither in the theme's own hue. It keeps its colour in an empty new session. If you want a picture's own colours back, turn on Original colours in Settings ▸ Appearance.",
        "**Side panel tabs in the title bar.** The side panel's tabs and its \"+\" share the window's top row, so everything under them moves up a row. A new button there slides the session away so the side panel takes the whole window, and the session rides along as a pill with a Show button.",
        "**Group the sidebar by teammate.** The sidebar column's ··· menu starts with Group sessions by. Project is the default and looks as it did. Teammate lists each teammate's own sessions under it, then Your sessions.",
        "**iPhone Duo in 3D.** The simulator pane shows an iPhone Duo as a 3D model with the live screen on it, and taps on the screen reach the device. Closed, Book and Open fold it. Drag its body or the space round it and it turns, then settles facing front.",
        "**Hot reload in the simulator.** With the new ios-hot-reload skill, an agent can reload a saved Swift file into an iOS app running in the simulator without rebuilding it. So far it has been tried on Realm Mobile only, and it takes a one-time Debug setup in the Xcode project.",
        "**The meeting assistant at the notch, and quick chat as one capsule.** The meeting assistant hangs from the top centre of the main display, and while it's open what you type goes to it and not to the app in front. Quick chat opens as one small bar in the bottom-right corner of the display, and its card has one space picker beside Save to space. Quick chat now shows in screenshots and recordings unless you turn on \"Hide the quick chat from screen sharing\" in Settings ▸ Keys ▸ From anywhere. The meeting assistant is always left out of captures.",
        "**A new What's new.** After an update, a sheet shows one list you scroll, with this release's changes at the top and every earlier release under them.",
        "**Cloud machines, a first piece.** Settings ▸ Devices has a Cloud machines section for Google Cloud and Blaxel, and the machine chip under the prompter opens a menu with Add a computer. Both use the sign-in already on your Mac, and Realm never reads or stores its credentials. Add shows the machine's size and what it costs before anything is made, and Remove asks first. A session can't run on a cloud machine yet, and a machine costs money until you remove it. The Cloud card in Settings ▸ Usage shows provider spend and lists running machines.",
      ] },
      { kind: "h", text: "Improved" },
      { kind: "ul", items: [
        "Buttons, fields, tabs and pills are flat. No control blurs what's behind it, lights its top edge or casts a shadow, and pointing at one only makes it slightly lighter. There is one switch and one radio button across the app, and a destructive button is filled red.",
        "Less of the window is see-through, for now. The sidebar, the browser's address strip, the Documents pane, the image viewer, the simulator and every menu and picker are solid. The translucency sliders still work on the rail, the title row and session panes.",
        "The Glass controls look is gone from Settings ▸ Appearance. Realm always draws what Plain drew.",
        "Dictation is cleaned up on your Mac the moment you stop. Fillers like um and uh and stutters like \"I I think\" are taken out, and your words no longer go to a model for this. Cleaned · Undo and ⌘Z still put back exactly what was heard. While you dictate, the prompter has a thin red edge.",
        "The Changes pane is redrawn. Each kind of file is its own card, a row's added and removed counts sit in one pill, and Stage and Unstage are plus and minus buttons that show when you point at a row. The commit box looks like the prompter.",
        "Every confirmation has one shape: a title, one line, what will happen, and two buttons.",
        "The New space sheet is simpler. Icon and name share one row, the colours moved into the icon's popover, and Profile and Memory fold under More options.",
        "The pane menu, the @, / and + menus, the model chooser and the ⌘K palette have rows of one height. Search fields are one filled box with a magnifier, and every text field has the same focus ring.",
        "Sheets, the command palette and the space overview centre in the window and dim an open web page with everything else. Before, they sat beside the page and the page stayed bright.",
        "Dither and background effects stay behind cards and text.",
        "Claude is orange and Codex is ChatGPT's teal in agent marks and in Usage. Teammates and Claude are drawn with their real marks, and Reveal in Finder shows the Finder's own icon.",
        "A session that needs you is listed once, under Needs you, and not again under Sessions.",
        "Loading shows the Orbit mark where the spinner was, and the Library loads behind the blue Realm mark.",
        "Codex spend is priced at Codex's own rates where its rate card lists the model, so Codex dollar figures read higher than before. The figure is still what the work would cost, not what you were charged.",
        "The simulator's status is a pill in the toolbar, and its picture stops streaming while nobody can see the window. The machine view shows Connecting and Failed inside the screen's own well.",
        "`simulator_launch` takes `env` and `args`, so an agent can launch an app with environment variables and launch arguments. The permission card names them.",
        "When an agent asks for the list of apps on your Mac and Realm doesn't have Accessibility, it now waits on a request with Not now, Open Settings and Try again. Before, the call just failed.",
        "When a server turns away Realm's sign-in registration, Connections says so in one plain line. Before, it showed a raw parse error.",
      ] },
      { kind: "h", text: "Fixed" },
      { kind: "ul", items: [
        "The Library in the Documents pane lays out its grid on first open. With a filter active, Open the Library stays beside the heading instead of overlapping the first file.",
        "Pane tabs and buttons that appear on hover respond immediately. Tooltips no longer delay the hover highlight.",
        "The sub-agent viewer, both Documents tab strips, the machine viewer and the pinned terminal follow the session pane background.",
        "The server releases mounted installer images after checking them, so you can eject them.",
        "Disconnect works for cloud accounts signed in through the Google Cloud and Blaxel CLIs. Realm hides their machines until you reconnect and leaves your CLI sign-in active.",
        "A sub-agent whose process ended no longer reads \"Running\" with a clock that counts for weeks. It reads Stopped, and rows already stuck are corrected the first time you open Realm.",
        "Usage no longer counts a resumed session's history again. A resumed Codex session had its whole earlier history counted each time, and a free Codex account's allowance could be written into a paid account's bar.",
        "A turn's file count is the turn's own work. If an agent checked out, merged or rebased onto main during a turn, every file main had gained was counted as the turn's.",
        "When a teammate's task session asks for approval while you are in another space, the request now has its own row under Needs you. Before, the sidebar said nothing about it.",
        "A missing space folder says so. The error read \"spawn git ENOENT\", and now reads \"This space's folder is missing\" with the folder's path.",
        "The search on Settings ▸ Passwords finds passkeys and keychain passwords. It only looked through the passwords saved in Realm.",
        "A file you click in a session's file list opens at once. It used to show the Documents home for a few seconds first, longer the more tabs you had open. The file is now read first and the other tabs load behind it.",
        "A Stop sent to a new Codex teammate in its first second or two now stops it. Before, the teammate ran on.",
        "The prompter under the full-window viewer asks the session that opened the viewer. Before, it asked the session that made the file, so the answer turned up somewhere else.",
        "A browser pane covered by another space's Overview now counts as hidden, so it can give its memory back like any other hidden pane.",
        "An agent reading a terminal it just opened no longer gets a blank screen when the shell is slow to start.",
        "⌘W closes the tab in the right pane when the caret is in that tab's own field, or when a web page has the keyboard. Before, it did nothing in either case.",
      ] },
    ],
  },
  {
    slug: "v2-26-0",
    title: "Realm v2.26.0",
    date: "2026-12-01",
    version: "v2.26.0",
    area: "Release",
    summary:
      "Codex models that offer it now have an Ultra effort above Max in the model picker.",
    short: "Ultra effort for Codex",
    body: [
      { kind: "p", text: "Codex models that offer it now have an Ultra effort above Max in the model picker." },
      { kind: "h", text: "New" },
      { kind: "ul", items: [
        "**Ultra effort for Codex.** Codex lists a new level above max, ultra, on most of its models, and the effort slider in the model picker now offers it wherever a model's catalog does. GPT-6 Astra and GPT-5.6 Sol go up to Ultra, and GPT-6 Luna still stops at Max. Ultra wears Max's light: full heat, the faceted fill and the glowing knob. A teammate's effort can be set to Ultra too, and moving it from Ultra back to Max asks first, as any lowering does. Claude's models keep Low to Max, because Claude Code has no ultra effort. (#790)",
      ] },
      { kind: "h", text: "Improved" },
      { kind: "ul", items: [
        "Realm now runs the Claude Agent SDK 0.3.333, up from 0.3.322, with Claude Code 2.1.333 inside it. It adds no new model. (#789)",
      ] },
    ],
  },
  {
    slug: "v2-25-2",
    title: "Realm v2.25.2",
    date: "2026-12-01",
    version: "v2.25.2",
    area: "Release",
    summary:
      "Settings ▸ Storage now counts only the Claude transcripts that belong to Realm.",
    short: "Storage counts only Realm's transcripts",
    body: [
      { kind: "p", text: "Settings ▸ Storage now counts only the Claude transcripts that belong to Realm." },
      { kind: "h", text: "Fixed" },
      { kind: "ul", items: [
        "Settings ▸ Storage now counts only Realm's own Claude transcripts: those of its worktrees, its spaces' folders and the folders its Claude sessions ran in. Before, the row sized every Claude Code transcript on the Mac, from every project, so \"Realm keeps\" could name gigabytes that Realm never wrote. The row is now called \"Realm's Claude transcripts\". Its cleanup is unchanged and still deletes only the transcripts of worktrees Realm has removed. (#779)",
      ] },
    ],
  },
  {
    slug: "v2-25-1",
    title: "Realm v2.25.1",
    date: "2026-12-01",
    version: "v2.25.1",
    area: "Release",
    summary:
      "The simulator pane takes taps and typing again, the quick chat opens on a double-tap of Option or Control, and a saved sign-in can be filled on the sign-in provider its site sends you to.",
    short: "The simulator pane takes input again",
    body: [
      { kind: "p", text: "The simulator pane takes taps and typing again, the quick chat opens on a double-tap of Option or Control, and a saved sign-in can be filled on the sign-in provider its site sends you to." },
      { kind: "h", text: "Fixed" },
      { kind: "ul", items: [
        "The simulator pane no longer stays on \"Connecting the keyboard and touch\" with the picture drawing but no tap or key reaching the device. The latest serve-sim, which Realm runs to show the simulator, began refusing any connection that doesn't come from its own address, and Realm's window isn't one. Realm now gives that one connection serve-sim's own address, and only when Realm's own window opened it. A page or guide shown inside the window keeps its own address and is still refused. The bar goes to Live, and taps and typing reach the device. Realm now also runs one fixed serve-sim release, 0.1.49, the one this fix was checked on, so a new serve-sim release can't break the pane again without a change on Realm's side. (#780, #784, fixes #776)",
        "Double-tapping Option or Control now opens the quick chat, on either side. Before, the double-tap could only be read on a Command key. The Right Option and Right Control choices in Settings ▸ Keys were on the \"Hold for assistant shortcuts\" row, which sets the assistant's shortcut key and never changed the double-tap. \"Key to double-tap\" is now a menu of seven: Left, Right or Either Command, and Left or Right Option or Control. Right Command already worked. (#782, fixes #777)",
        "A saved sign-in can now be filled when its own site sends the browser pane on to a sign-in provider, like a school sign-in that goes to Microsoft. The providers are Microsoft, Google, Apple, JumpCloud, Okta, Duo and OneLogin. The card names the provider and the site that sent you there, and its second option reads \"Always allow on login.microsoftonline.com\", with the provider's own address. That answer is kept for that sign-in on that provider and shows in Settings ▸ Passwords. A fill into any other site's page is now refused before a card is shown. Before, the card could be approved and then nothing was filled. (#783, fixes #778)",
      ] },
    ],
  },
  {
    slug: "v2-25-0",
    title: "Realm v2.25.0",
    date: "2026-11-30",
    version: "v2.25.0",
    area: "Release",
    summary:
      "Each agent session now draws its own cursor, Realm can run the Electron app you're building hidden and show it in a pane you can use, and Settings ▸ Storage shows what Realm keeps on disk with a cleanup for each part.",
    short: "A cursor for each agent",
    body: [
      { kind: "p", text: "Each agent session now draws its own cursor, Realm can run the Electron app you're building hidden and show it in a pane you can use, and Settings ▸ Storage shows what Realm keeps on disk with a cleanup for each part." },
      { kind: "h", text: "New" },
      { kind: "ul", items: [
        "**A cursor for each agent session.** Each session that drives a browser pane now has its own cursor in the page, with a pill naming its agent: \"Claude\", \"Codex\", and \"Claude 2\" for a second Claude session. The first session keeps your accent colour and later ones each take their own colour. The frame line names everyone on the page, like \"2 Claude sessions and Codex are using this page\", and is rewritten when one leaves. Sessions take turns acting on a page, so one session's scroll can't move a target out from under another's click. A turn is bounded by its act's deadline, so an act that never returns no longer holds up the rest, and a queued act whose deadline passes is refused and never runs. The pill shows only the agent's name: no session title or session id is written into the page. A machine's screen, which drew nothing when an agent acted on it, now shows the same cursors, and two sessions driving Realm's own window are two cursors there too. Acts on one machine and on Realm's window take turns the same way. (#739, #743)",
        "**The App pane.** Realm can run an Electron app hidden, with no visible window, no Dock icon and no focus taken, and show it live in an App tab in the side panel, where you can click and type into it. The app runs on the Electron in its own node_modules, with its own DevTools port and user-data folder. The picture follows the pane's size, and the tab says when the app has quit. App is in the side panel's \"+\" and on the new-tab page. (#769)",
        "**Settings ▸ Storage.** A new page shows what Realm keeps on disk: realm.db and its unused pages, worktrees, the browser's Service Worker storage, Laya, ~/Realm/backups, and Claude transcripts of worktrees Realm has removed. Sizes are the blocks each thing really holds, so a block shared by APFS clones counts once, and what a cleanup frees leaves out blocks that something staying still uses. Each part has one cleanup button. It opens a confirm that lists every entry it would take, what each frees, and every entry that stays and why, and nothing happens until you confirm. A worktree with uncommitted files, unpushed commits or a session in it is never removed, and each one is checked again just before removal. realm.db is compacted, never deleted, and never while an agent works. Clearing Service Worker storage keeps cookies and sign-ins. Uninstalling Laya switches it off and deletes only its environment, model cache and marker; its log, recordings and checkpoints stay. (#768)",
      ] },
      { kind: "h", text: "Improved" },
      { kind: "ul", items: [
        "On the Memory page, a Realm repo index that runs past the memory budget now says how many of its entries new sessions are not handed, like \"11 entries not loaded\" or \"1 entry not loaded\". An index that fits says nothing. The count comes from the same cut the sessions get, and its tooltip says the rest reach an agent only through memory_read or memory_search. (#760)",
        "A warm switch to a session or teammate is faster. One stylesheet rule made every element added or removed anywhere in the window restyle the whole window, about 12 ms each beside a long transcript, and a switch did that twice. With the rule rewritten, median warm switches on a copy of a real home went from 95 to 65 ms for a long session, 112 to 74 ms for a long teammate, 90 to 61 ms for a short session and 109 to 73 ms for a short teammate, over six interleaved runs on one Mac. (#766)",
        "The Hermes warning in the model picker is now plain words, and the command to install its ACP add-on is a chip you can copy. (#773)",
      ] },
      { kind: "h", text: "Fixed" },
      { kind: "ul", items: [
        "Models an agent reports by id alone are now named the way Realm names them. Hermes listed \"Anthropic · claude-haiku-5-5\" where Realm says \"Claude Haiku 5.5\", in the model picker, the model list agents get and the phone. A real name the agent gives is kept, and an id Realm doesn't know keeps the agent's own words. With Realm's names, a Hermes session's rows fold into the Claude rows, so each model is listed once. Highlight a row to see its routes, and pick the other mark to run the model through that agent instead. (#770, fixes #764)",
        "A folded model row's mark now follows the route that is lit. After picking a model through its Claude mark on a Hermes session, the row kept Hermes's mark. (#773)",
        "Settings ▸ Permissions no longer shows a raw key like `mailEnvelopeIndex` under \"Also reported by mac doctor\". That one now reads \"Mail's message index\", and any other key is written out in words. (#771, fixes #765)",
        "On a new session, the greeting no longer draws through the model picker when the picker opens above its chip. It steps aside while the picker is open and comes back when it closes. (#772)",
      ] },
    ],
  },
  {
    slug: "v2-24-0",
    title: "Realm v2.24.0",
    date: "2026-11-29",
    version: "v2.24.0",
    area: "Release",
    summary:
      "Agents can now manage Realm itself. The Lead adds and changes teammates, and agents change their own schedules and a space's projects, only in a turn you started.",
    short: "Agents can manage Realm",
    body: [
      { kind: "p", text: "Agents can now manage Realm itself. The Lead adds and changes teammates, and agents change their own schedules and a space's projects, only in a turn you started." },
      { kind: "h", text: "New" },
      { kind: "ul", items: [
        "**Ask the Lead to run the team.** Agents can now read how each teammate is set up, with its model, effort, access, folder, group and clock (`team_list`, `teammate_get`), and what each of its task sessions came to: a PR, a release or a failure (`teammate_sessions`). When you ask, the Lead in its own chat, or one of your own sessions, adds a teammate (`teammate_create`), changes one (`teammate_update`), archives one or brings it back (`teammate_archive`), picks the Lead (`teammate_set_lead`), reorders the Team list (`teammate_reorder`) and runs a teammate's clock now (`teammate_run_clock`). These run only in a turn you started. A turn that a teammate's message, a schedule or another session started is refused, and the refusal names who started it. Each change asks on a card unless the agent is on Full access, and reordering asks none. No teammate is put on more access than the agent asking has. Lowering a teammate's model or effort always asks on a card, even on Full access, and the card says from what to what and \"this LOWERS its model\". A Lead can also see every space in its profile and who is on each team (`space_teams`), read another space's team (`team_list` with `space`), and message a teammate there (`team_message` with `space`), only in a turn you started. That teammate's chat is told the words come from another space's Lead, not from you. (#669, #674, #673, #675)",
        "**Agents change their schedules and a space's projects.** `schedule_list` now says who made each task: \"made by this session\", \"made by another session\" or \"made by the user\". Tasks you made on the Schedules page, and every task from before this release, read as made by the user. In a turn you started, an agent can edit, pause, resume, run now and delete a task (`schedule_update`, `schedule_pause`, `schedule_resume`, `schedule_run_now`, `schedule_delete`). Changing a task it did not make, or running any task now, asks on a card unless it is on Full access. Deleting a task it did not make always asks, and the card names the task and its last run. An agent never sets a task's runs to more access than it has. Agents can also list a space's projects (`project_list`), link a folder to the space (`project_link`) and unlink one (`project_unlink`). Linking asks on a card unless the agent is on Full access, and the folder is in the workspace selector right away. Unlinking always asks, and the folder stays on disk. A folder that holds keys or credentials, like ~/.ssh, is refused. (#670, #677)",
        "**Agents can finish sign-ins.** Settings ▸ Passwords has a new group, \"Let agents finish sign-ins\", off by default. Turning it on also turns on Security codes. With it on, an agent fills a saved password on its own site, a security code or a new password without a card. The unlock still runs (Touch ID by default), and a fill on a page of another site still asks every time. Each fill leaves a line in the transcript with the site and the kind, never the value, and Settings lists recent agent fills. Under the switch, a row for each grant it needs says whether it is in place and offers the step that puts it there: Full Disk Access for codes from Messages, Mail and notifications, Accessibility for using apps on this Mac, and the password unlock, where Touch ID offers \"Unlock for 8 hours\". With the group off, Realm's window asks before a password fill with Allow once, Turn on sign-ins or Deny, and only you can allow it. Turn on sign-ins turns on the group and Security codes, then fills the password. The per-space \"Finishing sign-ins\" switch in Connections is now \"Approve agent CLI logins\". macOS only. (#652, #678, #692)",
        "**Idle windows give their memory back.** A Realm window you haven't focused for 4 hours now unloads, and comes back in the same space and at the same scroll position when you return to it. Realm never unloads the window you used last, your only window even when it's minimised, a window whose space has an agent working or waiting on you, or one holding unsaved work: a draft or attachment, a commit message, a review draft or unsaved review instructions, an unsaved document or memory edit, tabs, links or sessions picked into the prompt, or an open sheet or dialog. A window left on Settings, a space's Overview or another page, or beside a pinned dock, still unloads. A window whose page doesn't answer in time stays loaded, and one that fails to reload loads again the next time you focus it. Work starting in a space reloads its window right away. A window stays loaded while any part of it is showing or while it's on another display, and unloads only when it's minimised, on another Space or wholly covered. At launch only the 3 windows you used last open; the others open when you go to their space. If an agent in one of those spaces opens a browser pane, its window opens behind the one you're using and the pane opens there once, so the page doesn't reload under the agent. In a test on a scratch home with 6 windows, 4 unloaded, and Realm's window processes went from 7 using 908 MB to 3 using 305 MB. Settings ▸ RAM ▸ \"Unload idle windows\" is on by default and sets the 4 hours; off keeps every window loaded and opens them all at launch. (#715, #727, #737, #753, #761)",
      ] },
      { kind: "h", text: "Improved" },
      { kind: "ul", items: [
        "With `annotate: true`, `browser_screenshot` draws a numbered box over each on-screen element the snapshot lists and returns a legend beside the picture, one `[N] ref=… role \"name\"` line per box, so an agent can act by ref on a button that shows only an icon. The boxes come off the page once the picture is taken, and password, card and code fields are still greyed out. (#681)",
        "An agent can ask you to choose a folder with `ui_choose_folder`. It shows a card with its question and a Choose… button, and the agent gets back only the path you chose, or that you skipped it. A folder that holds keys, credentials or an agent's own settings, such as ~/.ssh, ~/.aws or ~/.claude, is not handed back even if you pick it. (#671)",
        "When Realm makes a worktree on macOS, it now clones the source checkout's node_modules into it as APFS clones when both pnpm-lock.yaml files match and the source's install is up to date with them. No install runs while the worktree is made, and the clone runs after the worktree is ready. If an install in the worktree gets there first, its node_modules stays. If the lockfiles differ, the source's install is out of date, or the source is on another volume, the worktree starts with no node_modules, as before. (#658)",
        "`browser_snapshot` lines are shorter. They no longer carry each element's position and size unless the agent asks for `detail: \"geometry\"`. A control with no name says what it shows where Realm can tell, as `icon:<name>` or `img:<name>`, and `in:\"…\"` quotes the row or card it sits in when two lines would otherwise read the same. With `diff: true`, the agent gets only what changed since its last snapshot of the page, under `added:`, `changed:` and `removed:`. A run of offscreen elements shares one line. (#666, #672)",
        "Opening a session or teammate for the first time since launch now draws the end of its log first and fills in the rest above it. Before, the open waited for a read of the last 1,000 events before drawing anything. The sidebar also reads ahead the log ends of the idle sessions just above and below the one you're on, and of a row your pointer rests on, so those can draw before Realm asks the server for anything. (#676)",
        "**Hidden browser panes give their memory back after 2 hours.** The panes Settings ▸ RAM's \"Hidden browser panes kept loaded\" keeps are now one count across every window, not one per window, and a pane kept for that reason, or because its page was still loading, is unloaded once it has been hidden for 2 hours. A pane is never unloaded while it's on screen, plays audio or video (muted too), holds typing, has anything in its session storage such as a sign-in, has a popup open, or has DevTools open, even if one of its frames never finishes loading. Nor is one an agent used in the last few minutes. An unloaded pane keeps its tab, address and scroll position, and loads the address again when you show it. That is a fresh load, so the pane comes back without its Back and Forward history, the result of a form it sent, or anything the page kept only in memory, such as where you were in an app whose address doesn't record it. (#693, #705, #719)",
        "Opening a Lead or a teammate that has sub-agents now reads its sub-agent list once, where it used to read it two or three times. (#708)",
        "Opening a lead's Agents tab now reads its sub-agents in a fixed handful of reads, 5 whether it has 3 sub-agents or 60, where it used to run a chain of reads for each one. Measured on a copy of a real home, the server's work for a teammate with 123 runs went from 160.7 ms to 20.9 and 16.4 ms over two runs, and for one with 176 runs from 189.6 ms to 57.8 and 30.6 ms. The server handles one request at a time, so a transcript read no longer waits behind that time. (#720)",
        "When one of a lead's sub-agents starts, settles or is collected, an open Agents tab now reads just that sub-agent's row instead of the lead's whole list. For a lead holding 123 sub-agents on a copy of a real home, that is about 4.8 KB in about 6 ms, where the whole list was about 959 KB in 13 to 15 ms. (#723)",
        "At launch, a window now reads only the space it opens in, then reads your other spaces in the background, most recently used first. Pointing at a space in the rail starts its read early, and a space already read isn't read again when you switch to it. On a copy of a real home, the server calls a window makes before its own space is up went from about 175 to about 134 when opening on one space, and from about 161 to 114 on another. The list of every session a window reads at launch and on each reconnect is also smaller: on a copy of a real home with 2,076 sessions, it went from about 1.41 MB to about 786 KB, 44% less. A window also reads every space's sidebar rows once while it starts rather than twice, and asks for its last settings together. On a copy of a real home, a reloaded window finished starting at a median of 511 ms against 634 ms over 6 runs each, having read about 6.92 MB before then instead of 8.19 MB. (#726, #733, #738)",
        "Opening a lead's Agents tab now loads its newest 20 sub-agents, with Show older under the cards for the rest. The tab's header and the sub-agent viewer's Show all still count every sub-agent, including the ones not loaded yet. For a lead with 123 sub-agents on a copy of a real home, the read on opening went from about 959 KB to about 195 KB. (#729, #757)",
        "A cold switch to a session or teammate now shows the pane drawn on its picture from the first frame, in dark and light. Before, the pane opened empty for a frame and then faded in over about a tenth of a second. (#710)",
        "Opening a long session reads less in the background: the sessions just above and below it in the list are read ahead with one page each, and the rest of the open session's own log is read right after its first paint. On a copy of a real home, opening one long teammate read about 9.4 MB in all instead of 14.3 MB. (#745, #749)",
        "A session with a moving backdrop now sets the backdrop up after the session has drawn, not in the frame it opens in, so the transcript shows sooner and looks the same. On a copy of a real home, two teammates' transcripts showed about 26 and 30 ms sooner (medians of 6 runs each). With the backdrop playing, it starts moving about a frame later. (#750)",
        "A session streaming in a pane you can't see no longer scrolls that hidden pane on every update, and the keyboard shortcut lookup no longer re-reads every binding on every change. Over about 13 seconds of one background stream, measured twice each on a copy of a real home, the hidden pane's scrolling went from about 1.8 s of work to none and the shortcut lookup from about 480 ms to none. (#721)",
        "Every Claude session in a space now starts from the same system prompt, so a new session can reuse more of what another session in that space already cached. With two sessions in one space, the part both can read from the cache went from about 11,500 tokens to about 20,500. What the agent reads from memory is the same: every index line still arrives exactly once, about 9,000 tokens either way. (#722)",
        "A lead waiting on its agents now stops waiting as soon as you or another session messages it, and is told to answer and then wait again. Before, the message sat until its agents finished or the wait ran out. On the fake engine, with an agent working about 90 seconds, the message reached the lead 0.04 s after it was sent instead of 87 s. A message to a lead also names any agents whose reports it hasn't collected yet. (#716)",
        "A sub-agent that stops without writing a report (timed out, stopped or failed) now hands back its last message, cut to its last 4,000 characters, with a link to read everything it said. It used to hand back all of it: in a test, a timed-out sub-agent's result went from 42,885 characters to 5,062. A finished sub-agent's report still comes back whole, and a lead can still ask for everything with `full: true`. A Claude sub-agent is also given its goal once instead of twice, so for a typical goal its system prompt went from 12,801 characters to 9,605. (#725)",
        "Realm's own one-shot calls (session titles, memory learning and tidying, hand-off notes and icons) no longer write to the prompt cache, which they rarely read back, and no longer send the built-in tool definitions they never use. A title request went from about 40,500 characters to about 2,100, and an icon request from about 57,800 to about 2,800. Dictation cleanup and live answers now use a 5-minute cache instead of a 1-hour one. Your agent sessions keep their 1-hour cache, and a cache setting in your own environment still wins. (#724)",
        "Settings ▸ General ▸ Storage has a new \"Trim old tool output\" choice: Off (the default), 30 days or 90 days. When it's on, Realm shortens long tool output in sessions untouched for that long, keeping its start and end, and a new choice applies within 6 hours. Messages and plans stay whole, and sessions that are running, waiting on you or pinned, and a teammate's home chat, are never trimmed. Trimming can't be undone. Whether trimming is on or off, Realm compacts realm.db once 64 MB or more is unused and no agent is working. If you open Realm while it's compacting, a small window says \"Realm is tidying its database…\" until the main window opens, where you used to see nothing. (#696, #701, #718)",
        "Settings ▸ Keys ▸ \"Hold for assistant shortcuts\" now offers Right Control, beside Fn, Right Option and Right Command, for keyboards whose Fn never reaches the Mac and that have no Right Option. (#744)",
      ] },
      { kind: "h", text: "Fixed" },
      { kind: "ul", items: [
        "The Agents tab and the running-agents row now list a long session's earliest agents too, without reading its whole history. On a copy of a real home, a lead with about 33,000 events listed all 6 of its agents, where before it listed none. (#746)",
        "A simulator card asking to launch an app, install a build, open a link or open a device now names that app, file, link or device beside the tool, never the simulator pane's id or the device's udid. When a simulator step fails, the line shown under its row leaves out the id too. (#752)",
        "Opening a session that already has messages no longer flashes the new-session greeting, with the prompter sliding down from the middle, before its transcript loads. A brand-new session still greets you from the first frame. (#754)",
      ] },
    ],
  },
  {
    slug: "v2-23-0",
    title: "Realm 2.23",
    date: "2026-11-29",
    area: "Release",
    summary: "Realm 2.23.0 was never released as a build, and everything in these notes ships in Realm 2.24.0.",
    body: [
      { kind: "note", text: "2.23.0 was never released as a build. Everything below ships in Realm 2.24.0." },
      { kind: "p", text: "The quick chat panel has a meeting assistant: it shows a call's words as Me and Them, answers what you ask, and saves notes when you stop." },
      { kind: "h", text: "New" },
      { kind: "ul", items: [
        "**A meeting assistant in the quick chat panel.** The mic button in the quick chat panel's bar turns the panel to the Meeting assistant, and a second press goes back to the chat. Before it listens for the first time, a sheet titled \"Before you start listening\" says what Realm keeps and what it sends, and nothing listens until you press Start listening on that sheet. Realm keeps the words only. No audio is saved. While it listens, the words show as Me and Them rows with their times, and the bar shows a red Listening mark. The prompter has two modes: Ask sends a question for an answer, and Context adds custom info the assistant keeps in mind. Answers show in the panel as they are written, and one starts on its own when the other side asks a question. Each live answer sends the last three minutes of transcript, your custom info and any question you typed to Anthropic, through the Claude CLI on your own Claude account. Past 20,000 characters of custom info, a line under the bar says how many characters every answer sends, and nothing is blocked. Tell the room copies \"I'm using Realm to transcribe this call. It keeps the words only, no audio.\" to paste in the meeting's chat. Stop keeps the words on screen and saves the meeting's notes as a Markdown file under meetings/, with the transcript, your questions and a summary written by the model chosen for quick chat. The notes line shows the file's path, and clicking it opens the file in the Documents pane. A run where nothing was heard and no question was typed saves no file. If listening cannot start, the panel says why. Them needs System Audio Recording, which you turn on for Realm yourself in System Settings, since Realm never asks for it. If Realm doesn't have it while listening, the panel says \"Them is off: Realm needs System Audio Recording.\" with an Open System Settings button. macOS only. (#624, #704)",
        "**Fn and a key control the meeting assistant from any app.** Once the first-run sheet has been accepted, hold Fn and press R to show or hide the assistant, L to start or stop listening, G to answer what was just asked, T to type a question, J or K to scroll down or up, and comma or period to move the panel left or right. R, L and G leave the keyboard with the app in front. T gives it to the panel. G sends nothing while the assistant is not listening or before anything has been heard, and says which. The keys live in Settings ▸ Keys ▸ From anywhere. \"Hold for assistant shortcuts\" picks Fn, Right Option or Right Command, and its row notes that some keyboards never send Fn to the Mac. Turning off \"Assistant shortcuts\" (on by default) turns all eight off, and below it each key has its own row. Until the sheet has been accepted, Realm takes none of these keys from any app, and that row says \"They start working after your first Start in the meeting assistant.\" The panel's bar gets an Auto-answer switch while the assistant shows, on by default. With it off, only Fn G and a typed question ask for an answer. macOS only. (#627)",
        "**The meeting assistant can start when a call starts.** \"Start the assistant when a call starts\", in Settings ▸ General ▸ Meetings, is off by default. It does nothing until the assistant's first-run sheet has been accepted, which its row says: \"Only after you have accepted the assistant's first-run sheet\". With it on, when Zoom, Teams, FaceTime, Slack, Discord or a browser in a call starts using the microphone, the quick chat panel opens on the meeting assistant without taking the keyboard, and the assistant starts listening with its red mark up. After you stop it, it does not start again for that call. Realm watches which apps use the microphone only while this setting is on. macOS only. (#628)",
      ] },
      { kind: "h", text: "Improved" },
      { kind: "ul", items: [
        "Going back to a session or teammate you showed recently is now near instant. Each pane keeps the last four sessions it showed drawn while hidden, so the transcript comes back with its scroll and your draft, and a reply that arrives meanwhile is there. On a copy of a real home on one Mac, the median time to draw a switch back went from 195 to 353 ms to 51 to 92 ms, over 10 clicks for each of a long and a short session and teammate. The Mac was loaded in both runs, more so for the first. The first open of a session after launch is no faster. (#659)",
        "A session's finish notifies you once its work is done, not after every turn. Done means no sub-agent it started is still running, no goal on it is still going, and no message is waiting in its queue. A sub-agent's finish is told as its lead's. A failed or ended session is still told when it happens. Settings ▸ Notifications ▸ Tell me has \"After every turn\" for anyone who wants each step, and the phone, iMessage and Slack follow the same choice. (#636)",
        "The quick chat's double-tap of Command now answers Left Command only, so Right Command stays free for Siri. It used to answer either Command key. Settings ▸ Keys ▸ From anywhere has \"Command key to double-tap\", with Left Command, Right Command or Either. If you had turned the double-tap on yourself, it stays on Either. macOS only. (#647)",
        "When an agent fills a security code that has not arrived yet, Realm now waits up to 90 s for it, checking Messages and Mail every 2.5 s, and fills it once it lands. A code that is already there still fills at once. If none comes, the agent is told what each source showed, without any message's text, and stopping the turn stops the wait. You still approve each fill. macOS only. (#650)",
        "When an agent saves a memory with `memory_save`, Realm keeps its line in MEMORY.md short, moving a long entry into its own file with a link to it, and tells the agent when the index nears the size Claude Code loads. (#657)",
      ] },
      { kind: "h", text: "Fixed" },
      { kind: "ul", items: [
        "The simulator tools no longer go through npx for every serve-sim command. Realm asks npx once where serve-sim is and runs that copy for the next day. While a simulator is still finishing its boot, the tools that read its screen say \"the device is still finishing its boot\" instead of hanging. (#651)",
        "A simulator tap, double tap, long press or swipe by points no longer reads the whole accessibility tree first. It uses the screen size from the last read, and reads again after the device boots or turns, an app is launched, a link opened or Home pressed. On throwaway iPhone 17 Pro simulators on one Mac, the median tap by point went from 530 and 523 ms to 49 ms on iOS 26.5 (two runs each), and from 590 ms (one usable run) to 49 and 48 ms on iOS 27.0 (two runs). Swipes by points went from 840 to 324 ms on 26.5 and from 889 to 324 ms on 27.0. The 1-minute load average was between 3 and 11 on 14 cores. Element taps cost what they did, and so does the first tap after a turn. (#687)",
        "When a simulator's accessibility tree does not arrive within 8 s, a tap, swipe or other step that needs it now fails once with that reason: \"the device's accessibility tree did not arrive within 8 s\". A device that says its tree is not ready yet is still asked again, as before. (#653)",
        "A Claude session now gets a space's memory index past line 200. Claude Code loads only the start of a space's MEMORY.md, its first 200 lines and at most 25,000 characters, and the entries after that never reached the agent. Realm now adds those lines to the session, the ones closest to its first prompt first, as many as fit. Any other memory index too long to hand a session whole, such as your profile's or a teammate's, now works the same way: Realm keeps its first lines and fills the rest with the entries that best match the session's first prompt, or its title before there is one. (#668, #660)",
        "When Claude's memory is imported into a space, index lines whose facts ARCHIVE.md already lists are left out of the space's memory, so archived facts no longer ride along in every session. The fact files are still copied and stay reachable through the archive's line. (#679)",
        "On a Retina display, browser snapshots marked elements that were on screen as offscreen, so an agent couldn't see them. That included a dialog's own buttons, while elements under the dialog were listed as if they could be clicked. Snapshots now read the page in CSS pixels. In our test, on a Mac's built-in Retina display with a 554 by 820 pane, a snapshot listed 4 of 12 on-screen cart buttons before and 12 of 12 after, and the dialog's 7 controls marked offscreen went to 0. Displays at 1x are unchanged. (#682)",
        "Realm's reading of memory pressure now counts swap that is nearly full while little memory is available, and a startup disk that is nearly full. Before, it followed macOS's own level, which read normal on a Mac with 6.4 of 8 GB of swap in use and little memory available, so idle engines and simulators kept their full idle time on a Mac that was already paging. Now pressure warns when swap is at least 60% full with under 15% of memory available, or with under 10 GB free on the startup disk. It is critical at 85% with under 8%, or under 4 GB free. Then idle engines and simulators stop sooner, and `machine_status` says how full swap is and how much memory is available. Full swap with plenty of memory free still reads normal. macOS only. (#664)",
        "A development build of Realm that an agent starts from its shell, such as `pnpm dev`, now runs with its windows hidden and its own Electron data folder, so it no longer takes focus or brings your own development Realm to the front. To see one, start it with `env -u REALM_AGENT_SHELL pnpm dev`. Installed Realm is unaffected. (#661)",
        "When an agent switches space while you are typing in the quick chat panel or the meeting assistant, the panel keeps the keyboard. Before, the agent's switch brought the window showing that space forward and it took the keyboard from the panel. The window now stays where it is and shows the space when you go back to it. Switching space yourself still brings it forward. macOS only. (#690)",
        "When Realm boots an Android emulator for the Simulator pane, the emulator now runs without a window of its own. The pane shows the device as it did. An emulator you start yourself is unchanged. (#654)",
        "Browser permission cards, their transcript rows and the phone's session rows now say what the agent is doing on the page, such as the address it is opening or the site's name, instead of the pane's id. (#709)",
        "The calls Realm makes on its own (session recaps, titles, memory learning and tidying, hand-off notes, dictation cleanup, icons and live answers) no longer load your MCP servers or claude.ai connectors. With connectors on, every recap carried every connector's tool definitions. With 240 stand-in connector tools, a recap went from about 180,000 tokens to about 2,000. How much you save depends on how many connectors you have. (#713)",
        "When several sessions acted on one browser pane at the same moment, an act could wait and fail after 60 s. Every act now finishes. In a test on a scratch home, 3 sessions each acting 10 times on one pane finished all 30 acts in about 2 s, where before 3 of them timed out. (#742)",
        "A long session's closing recap no longer quotes a later prompt as what you asked. It now waits until the whole session is read, so on a long session it shows once you've scrolled back to the start. A recap the model wrote still shows right away. (#748)",
      ] },
    ],
  },
  {
    slug: "v2-22-0",
    title: "Realm v2.22.0",
    date: "2026-11-22",
    version: "v2.22.0",
    area: "Release",
    summary:
      "Claude sessions show their first words without waiting on a slow plan-limits read, and a quick chat can be saved to a space.",
    short: "Save a quick chat to a space",
    body: [
      { kind: "p", text: "Claude sessions show their first words without waiting on a slow plan-limits read, and a quick chat can be saved to a space." },
      { kind: "h", text: "New" },
      { kind: "ul", items: [
        "**The quick chat opens over any app.** On macOS, ⌃⌥Space opens the quick chat in a small panel over whatever app is in front, without bringing Realm forward. Escape or the same key puts it away and keeps the chat. It is the same chat as ⌥⌘N in a window, and its bar reads \"Quick chat\" until you save it. It opens at once, the first time too. In Glass it stays readable over a white window. Change the key in Settings > Keys > From anywhere. \"Hide the quick chat from screen sharing\", on by default: \"Left out of screenshots and screen recordings on this Mac. Not yet checked from the other side of a call.\" macOS only. (#594, #609, #616)",
        "**Save a quick chat to a space.** A quick chat (⌥⌘N) used to be deleted when it closed. Once the first answer is in, a row under the prompter reads \"Save to\", then the space the chat ran in and your most recently used spaces, up to three, then \"Other…\" for every space. Saving makes the chat a session in that space, with its whole transcript, and Open brings it forward there. Closing a chat that has an answer offers \"Save to\" that space beside \"Delete chat\". A chat saved to a space it didn't run in keeps working in its original folder, and the row says which. (#591)",
        "**A Quick chat model setting.** Quick chats start on the model set in Settings > General > Sessions > Quick chat model, not on whatever the last pane used. It lists the models your installed CLIs report. Left alone, it picks the newest Haiku when Claude is signed in, and otherwise a small, quick model from the next agent that can run. A quick chat's own picker still changes the model for that chat. After you delete a quick chat, Realm starts an engine for the next one on that model, so it opens on an engine that is already running; that engine stops after 5 minutes unused. (#592)",
        "**Realm opens your meeting when it starts.** For a calendar event with a Zoom, Google Meet, Microsoft Teams, Webex or FaceTime link that you haven't declined, Realm shows a notification two minutes before and opens the link when the meeting starts, once. It does nothing until Realm can read your calendar; its row, \"Open the meeting when it starts\" in Settings > General > Meetings, says what is missing beside one button. It is on by default, and that row turns it off. macOS only. (#598)",
        "**Double-tap Command to open the quick chat.** On macOS, a double-tap of either Command key, in any app, opens the quick chat panel over the app in front, and a second double-tap puts it away. It works once macOS lets Realm see keys; until then Settings > Keys > From anywhere says which permission is missing, with a button to that pane. That group has the switch, on by default, \"Try it\", which shows the keys as Realm sees them, and a choice of held key that nothing uses yet. macOS uses the same keys for Siri when Siri is on, and one of the two can be changed. macOS only. (#601, #616)",
      ] },
      { kind: "h", text: "Improved" },
      { kind: "ul", items: [
        "Quick chats start on the lowest effort their model takes, `low` on Haiku 5.5. The chat's own picker can still raise it. Other sessions are unchanged. (#595)",
        "The Documents home lists Markdown files in a space's meetings folder under Meetings. (#613)",
      ] },
      { kind: "h", text: "Fixed" },
      { kind: "ul", items: [
        "A Claude session's first words no longer wait on a slow plan-limits read. When Claude's usage check was slow, every streamed word waited behind it, in every Claude session, not only quick chats. Before, on those turns, a quick chat on Haiku 5.5 took 14 to 18 s to show its first word on our test Mac. After the fix it took 1.4 to 2.6 s. (#595)",
        "A saved turn card in the Library now casts its shadow from its own rounded shape, so no pale sliver shows at its corners. (#602, fixes #532)",
        "In the browser pane, when a link opens a page in place of the one that opened it, the first page keeps running behind. If that hidden page navigated, Realm forgot you had typed into the page in front, so the pane could be discarded in the background with your text in it. Realm now remembers what you typed for each page, and what you typed into the page waiting behind is kept from a discard too. (#596, #605, fixes #579 and #611)",
        "On a narrow Settings page, a segmented strip too wide for the column, such as \"New sessions start in\", ran past it with the last tab cut off, and never scrolled. It now stays inside its row and scrolls sideways there. (#603, fixes #530)",
        "The blur at the foot of a Settings page now comes in when the page grows under you, whether a section grew or a new one appeared, without needing a scroll first. (#600, #606, fixes #524)",
        "In Laya's Shadow mode, when memory is short, Laya no longer asks anything or loads its runtime, which takes about 2.4 GB. (#614, fixes #610)",
        "In Glass, a switch's knob is white, as macOS draws it, where it read pale blue. (#621)",
        "A theme or look set through Realm's RPC shows in every open window at once, where it waited for a reload. (#633)",
        "When a simulator was shut down and booted again outside Realm while its pane streamed it, the simulator tools could no longer read its screen or tap by point, and kept saying the device had not published its accessibility tree yet. Realm now sees that the stream belongs to the earlier boot and starts a fresh one. A device shut down this way shows as off until `simulator_open` boots it. (#639, fixes #638)",
        "A Realm tool call from a Claude session could fail with \"ECONNRESET: The socket connection was closed unexpectedly\", often two parallel calls at once, after the session had sat a few seconds since its last call. Realm's tool server closed a quiet connection after 5 seconds while the Claude CLI kept it for its next call, and the CLI does not retry. Realm now leaves closing it to the CLI. (#640, fixes #637)",
        "The lit row in the skill picker now has the same rounded corner as the rows in the model, @ and / pickers, where it used to come out as a pill. (#604, fixes #528)",
      ] },
    ],
  },
  {
    slug: "v2-21-0",
    title: "Realm v2.21.0",
    date: "2026-11-20",
    version: "v2.21.0",
    area: "Release",
    summary:
      "In the browser pane, when a tab a page opened closes while it is in front, the tab that opened it comes forward, as in a browser.",
    short: "Closing a tab returns you to the page that opened it",
    body: [
      { kind: "p", text: "Closing a tab a page opened brings you back to the page that opened it." },
      { kind: "h", text: "Improved" },
      { kind: "ul", items: [
        "**A tab a page opened hands you back to that page when it closes.** In the browser pane, when a tab that a page opened from another tab closes while it is in front, the tab that opened it now comes forward, as in a browser. It works the same whether the page closed itself or you pressed its ×. If you have picked another tab in that pane since it opened, switched spaces or reopened Realm, the tab beside it comes forward, as before. (#585, fixes #571)",
      ] },
    ],
  },
  {
    slug: "v2-20-5",
    title: "Realm v2.20.5",
    date: "2026-11-20",
    version: "v2.20.5",
    area: "Release",
    summary:
      "An error inside Realm no longer stops every window behind an error box, and Realm carries on. In the browser pane, a tab whose page closes itself is now removed from the space.",
    short: "Errors inside Realm no longer stop every window",
    body: [
      { kind: "p", text: "An error inside Realm no longer stops every window behind an error box." },
      { kind: "h", text: "Fixed" },
      { kind: "ul", items: [
        "When something went wrong inside Realm itself, macOS put up an error box titled \"A JavaScript error occurred in the main process\", and every window waited until someone pressed OK. Realm no longer shows that box, and carries on. (#581, fixes #567)",
        "In the browser pane, a tab whose page closes itself is now removed from the space, the way pressing its × removes it. Before, it left the tab bar but was kept in the space, one more for every tab that closed itself. (#583, fixes #572)",
      ] },
    ],
  },
  {
    slug: "v2-20-4",
    title: "Realm v2.20.4",
    date: "2026-11-20",
    version: "v2.20.4",
    area: "Release",
    summary:
      "When a page in the browser pane opens a window by itself, with no click, Realm now shows the page the site opened in the same tab. The page that opened it can now talk to the new window, and a form sent to it keeps what was filled in.",
    short: "Windows a page opens by itself now work",
    body: [
      { kind: "p", text: "A window a page opens by itself, with no click, now works, and shows in the same tab." },
      { kind: "h", text: "Fixed" },
      { kind: "ul", items: [
        "In the browser pane, when a page opens a window by itself, with no click behind it, Realm still shows the new page in the same tab, but it is now the page the site opened rather than a fresh load of its address. A page that writes to the window it opened, or waits for it to answer, now hears back, and a form a page sends to a new window keeps what was filled in. Before, the page was handed a window that was already closed, and the form arrived empty. Back returns to the page that opened it, as it was left rather than reloaded, and when the new page closes itself that page is shown again. Forward does not return to the new page after Back. (#557, fixes #543)",
      ] },
    ],
  },
  {
    slug: "v2-20-3",
    title: "Realm v2.20.3",
    date: "2026-11-20",
    version: "v2.20.3",
    area: "Release",
    summary:
      "When a page opened in a new tab closes itself straight away, Realm now closes the tab too. Before, if Realm was slow to show the page, the tab could stay open over a blank pane.",
    short: "Self-closing pages no longer leave a blank tab",
    body: [
      { kind: "p", text: "A new tab whose page closes itself straight away no longer stays behind as a blank tab." },
      { kind: "h", text: "Fixed" },
      { kind: "ul", items: [
        "A page opened in a new tab that closes itself straight away could leave its tab open over a blank pane when Realm was slow to show it. The tab now closes, the way it does when a page closes itself a moment later. (#570, fixes #569)",
      ] },
    ],
  },
  {
    slug: "v2-20-2",
    title: "Realm v2.20.2",
    date: "2026-11-20",
    version: "v2.20.2",
    area: "Release",
    summary:
      "When an agent clicks a link that opens a new tab, your keyboard and the focused pane now stay where they were. A tab you open yourself still takes the keyboard.",
    short: "Agent-opened tabs leave your keyboard alone",
    body: [
      { kind: "p", text: "An agent's click no longer pulls your keyboard into the tab it opens." },
      { kind: "h", text: "Fixed" },
      { kind: "ul", items: [
        "When an agent clicks a link that opens a new tab, the tab no longer takes the keyboard or the focused pane. Before, if the page the agent clicked in was the one you had last clicked or typed in, its new tab took the keyboard, and it could take the focused pane too. A tab you open yourself with a click still takes the keyboard, and one opened behind with a ⌘-click or a middle-click still leaves it where it was. (#564, fixes #561)",
      ] },
    ],
  },
  {
    slug: "v2-20-1",
    title: "Realm v2.20.1",
    date: "2026-11-20",
    version: "v2.20.1",
    area: "Release",
    summary:
      "A tab whose page closes itself now closes, and the question that offers a downloaded update no longer stops Realm or its agents' browser tools until you answer it.",
    short: "Self-closing tabs and update prompt fixed",
    body: [
      { kind: "p", text: "A tab whose page closes itself now closes, and the \"update ready\" question no longer holds Realm up." },
      { kind: "h", text: "Fixed" },
      { kind: "ul", items: [
        "In the browser pane, a tab whose page closes itself, as a page opened from a link may when it is done, now closes as if you had pressed its ×. Before, the tab was left on a dead page. (#559, fixes #558)",
        "The \"Realm update ready\" question no longer stops Realm until it is answered. It is now a sheet on the Realm window you are in. When no Realm window is in front as the download finishes, it is not asked, and the restart button in the rail and in Settings > General still offers the update. Before, agents' browser tools answered \"host not answering\" for as long as the question was up, and the actions they had given up on all ran at once when it was answered. An action an agent has stopped waiting for is now never run late. (#563, fixes #562)",
      ] },
    ],
  },
  {
    slug: "v2-20-0",
    title: "Realm v2.20.0",
    date: "2026-11-20",
    version: "v2.20.0",
    area: "Release",
    summary:
      "Documents, sheets and code files download as PDFs, a tab you open from a link takes the keyboard, and pictures linked by a relative path draw in the Documents pane.",
    short: "Download documents as PDF",
    body: [
      { kind: "p", text: "Documents, sheets and code files download as typeset PDFs." },
      { kind: "h", text: "New" },
      { kind: "ul", items: [
        "**Download as PDF.** \"Download as PDF…\" sits in the documents pane's ⋯ menu, the file menu on the documents home's cards and rows, and the ⋯ menu of the file viewer. Markdown prints as a document, a CSV or TSV as a table, and a code file as one highlighted block under its name. The page is dark ink on white whatever your theme, with the title and page numbers in the footer, and headings become bookmarks. Paper is Letter or A4, following your Mac's region. Realm asks where to save, starting in Downloads. (#545)",
      ] },
      { kind: "h", text: "Fixed" },
      { kind: "ul", items: [
        "A tab you open by clicking a link in the browser pane now takes the keyboard. In 2.19.1 the keyboard stayed with the page you clicked, hidden behind the new tab. A tab opened behind, with a ⌘-click or a middle-click, still leaves the keyboard where it was. (#547, fixes #546)",
        "When a Markdown file in a space links a picture by a relative path, the picture now draws in the Documents pane instead of showing as broken. A path is read from the file's own folder, and one starting with / from the space's folder. Saving keeps the path as you wrote it. (#549, fixes #548)",
        "The suggested prompt hides while you dictate into an empty prompter, so the words you say no longer draw on top of it. It comes back if dictation stops with nothing heard. (#552, fixes #550)",
        "Dictation no longer adds a second full stop after a long pause, as in \"run the build..\". (#553, fixes #551)",
      ] },
    ],
  },
  {
    slug: "v2-19-1",
    title: "Realm v2.19.1",
    date: "2026-11-19",
    version: "v2.19.1",
    area: "Release",
    summary:
      "Dictation listens until you stop it, links meant for a new tab open as tabs in the browser pane, and Home on the phone starts with every teammate.",
    short: "Dictation listens until you stop it",
    body: [
      { kind: "p", text: "Dictation listens until you stop it, and new-tab links stay in the browser pane." },
      { kind: "h", text: "Improved" },
      { kind: "ul", items: [
        "**Dictation keeps listening until you stop it.** A pause no longer ends dictation. It runs until you press the mic button or Esc, and the words heard so far carry over from one sentence to the next. It still stops on its own if the microphone goes away or won't open, and the words heard by then land in the prompter. (#538)",
        "**The mic turns into a stop button while you dictate.** The mic grows into a small red pill with four level bars that follow your voice and a stop square. Press it to stop. (#542)",
        "**New-tab links open as tabs in the browser pane.** A link or form meant for a new tab, a ⌘-click and a middle-click now open a new tab beside the page instead of replacing it, and so does a page that opens a window when you click, up to three tabs for one click. A plain click brings the tab to the front. A ⌘-click or middle-click opens it behind, so you stay on the page you were reading. When an agent clicks one of these links, the tab opens without taking the keyboard from what you are typing. Sign-in popups still open as their own windows. In a chat and in the Documents editor, a middle-click on a link now follows your \"Links open in\" setting, and when it opens in Realm the tab goes behind. (#539, fixes #537)",
      ] },
      { kind: "h", text: "Fixed" },
      { kind: "ul", items: [
        "When dictation stops on a problem, the words it heard are kept. They land in the prompter as heard, next to a note about the problem, instead of being cleared. (#541)",
      ] },
      { kind: "h", text: "Realm for iPhone" },
      { kind: "ul", items: [
        "**Every teammate at the head of Home.** Home opens with a row of every teammate's mark and name, on All, Needs you and Pinned, so any teammate's chat is one tap from launch. A dot beside the name shows when it is working or needs you, and the name is bold while its chat is unread. A long press opens the same actions as the Team row. (#534)",
        "**A pairing the phone can't read says so.** When the phone can't read its pairing or keys from the keychain, it shows a plain error instead of the scan screen, so it no longer looks as if the phone was never paired. A copy of Realm that wasn't signed to open its keychain is told to install Realm from TestFlight. (#526, #535)",
      ] },
    ],
  },
  {
    slug: "v2-19-0",
    title: "Realm v2.19.0",
    date: "2026-11-19",
    version: "v2.19.0",
    area: "Release",
    summary:
      "A page for each space, a grid of previews in Documents, and Glass that frosts what sits behind it.",
    short: "Space pages and a Documents grid",
    body: [
      { kind: "p", text: "A space gets a page of its own, and Documents gets a grid." },
      { kind: "h", text: "New" },
      { kind: "ul", items: [
        "**The space's name opens its page.** Click the name at the head of the sidebar, or focus it and press Enter or Space, and the space's page opens on the section you last chose. The ··· menu, the right-click menu and Rename work as before. (#508)",
        "**A space's page is headed by the space.** The page opens with the space's icon in a tile of its colour beside its name, with the section you are on named underneath. Name, Icon, Color and Profile sit together in one card, with Delete in its own card below. Fields and buttons are larger and see-through over the pane, and the Worktrees list shows three checkouts with \"Show all\" for the rest. (#510)",
        "**Queued messages keep their model.** A message you queue runs on the model, effort and fast mode the picker showed when you queued it, even if you change the picker before its turn. Each row says what it will run on when that differs from the picker or the running turn, and the picker goes back once the turn ends. (#509)",
        "**Documents in a grid.** The Documents home has a List / Grid switch, and Realm remembers your choice. In Grid each file is a card with a preview: pictures and video show their thumbnail, PDFs their first page, Markdown the top of the page rendered, and code, text and CSV their first lines. A card opens, drags and previews with Space just as its row does, and the arrow keys move across the grid. (#515, #514)",
      ] },
      { kind: "h", text: "Improved" },
      { kind: "ul", items: [
        "**Glass pickers frost what is behind them.** The model, mention, slash and skill pickers and the selection bar now blur the words under them instead of leaving them sharp. (#503)",
        "**Glass fits every surface.** The prompter, the pickers, the selection bar, the selected segment of every segmented control and the knob of every switch each get a lens drawn for their own box, with a light rim on two sides, closer to macOS 26. (#505)",
        "**Dark Glass takes the picture's light.** Over a picture, dark Glass stays as bright as what is behind it and keeps its colour, dimming only as far as its words need to stay readable. Over a dark picture it no longer turns navy or near black, and over a bright one its words keep their contrast. This reaches the prompter and the model, effort and account pickers. (#516)",
        "**Glass inside the model picker.** With Glass on, the lit row, the effort track and the account row and its menu are see-through tints instead of grey blocks. (#507)",
        "**The account list grows out of its row.** In the model picker, the account list opens upward from its row, in Plain and in Glass. Reduce motion turns the animation off. (#507)",
        "**The prompter names its mode.** In Plan and Ask mode, a quiet word beside the permission chip says so (\"Plan\", \"Ask mode\"), and clicking it goes back to Build. An active goal shows \"Goal\". Build shows nothing. The coloured ring around the whole prompter is gone, and the card keeps a soft wash of the mode's colour. (#502)",
        "**The Plain model picker takes the picture.** In Plain over a picture, the model picker shows the picture through it, blurred and dimmed, instead of a grey panel. With no picture, or with Reduce Transparency on, it keeps its solid surface. The account switcher's well and hovered row are tints in both looks, and the hovered row stands clearly above the rest. (#517)",
        "**Glass under Low power.** Realm's own Low power no longer turns Glass off. When the Mac's Reduce Transparency or Low Power Mode is holding Glass back, Settings ▸ Appearance ▸ Controls says which one and where to change it in System Settings. (#503)",
        "**Document cards on one curve.** On the Documents grid and in the Library, a file card, the preview well inside it and the button in the well's corner now share one curve, so a hovered card shows a single clean edge. (#531)",
      ] },
      { kind: "h", text: "Fixed" },
      { kind: "ul", items: [
        "On a Retina screen, the dark Glass model picker no longer shows the transcript through it. (#505)",
        "Going back to a space opens the screen you left it on, the same chat with its side pane and any page that was up over it, instead of the space's newest session. Each window remembers its own, and it holds after a relaunch. If that session has since been deleted or archived, the space opens on its Overview. (#512, fixes #511)",
        "Text scrolling under a bar no longer shows twice, sharp with a blurred copy on top. The edge of Settings and the other pages, the transcript under its bar and the lines above the prompter now blur once, with Glass on or off. The blur above the prompter comes in only as far as the chat runs past it, so the last line is no longer smudged when you stop a few pixels short of the end. (#506, #523)",
        "The prompter has its squircle edge back, in Plain and in Glass, and the strip under it and the band above it now sit on the prompter's curve instead of meeting it with square corners. (#504)",
        "The chosen segment of every segmented control now follows its track's curve, so the two corners run parallel, and under Glass the rim follows the same curve. Segmented controls also grow with the text size instead of cutting off their labels at large sizes. (#525, #527)",
      ] },
    ],
  },
  {
    slug: "v2-18-0",
    title: "Realm v2.18.0",
    date: "2026-11-18",
    version: "v2.18.0",
    area: "Release",
    summary:
      "Glass for Realm's floating controls, themes imported from your editors, footnotes, and a prompter and messages that take the picture's colour.",
    short: "Glass, imported themes and footnotes",
    body: [
      { kind: "p", text: "Realm lets the picture through." },
      { kind: "h", text: "New" },
      { kind: "ul", items: [
        "**Glass, a look for Realm's floating controls.** In Settings, Appearance, Controls, choose Plain or Glass. Glass is a lens with a lit edge on the prompter, the pickers, the selection bar, the selected part of each segmented control and the switch knobs. Over a picture it bends the picture itself and adds no fill of its own. Plain is the default, and Glass goes back to Plain under Reduce transparency, Low power and the Mac's Low Power Mode.",
        "**Import a theme from Appearance.** \"Import a theme\" under each face's themes lists the themes your installed editors carry (VS Code, Insiders, Cursor, Windsurf and VSCodium), then \"Choose a theme file\" and \"Describe a theme\". Picking one opens a new session with the import already asked for, and Realm switches to it.",
        "**Footnotes in an agent's answer.** A small number sits in the line, the notes sit under a hairline at the end of the message, and clicking a number or its back arrow jumps within that message.",
        "**Two new choices in Settings, Appearance.** \"Prompter over a picture\" is Blur (the default) or Clear, which shows the picture as it is. \"Your messages\" is See-through (the default) or Theme colour, which keeps the solid bubble.",
      ] },
      { kind: "h", text: "Improved" },
      { kind: "ul", items: [
        "**Over a picture or a loop, the prompter and your messages take the picture's colour instead of laying a grey on it.** The prompter's ground is the picture itself, blurred and dimmed, and the brownish glow round it is gone.",
        "**Panes start fully see-through on a new install.** If you moved the Pane translucency slider, your setting is kept. Settings and the other pages stand on the same ground as a session.",
        "**Long lists in Appearance fold after three rows, with \"Show all\" to open the rest in place.** The theme grids, imported themes, backgrounds and your images all fold, and a choice past the fold still shows. Backgrounds that move wear a play mark.",
        "**Markdown sits on light tints of the text colour, so the pane and the picture show through tables, code and inline code.** Tables are rounded cards, headings, lists, quotes and callouts are calmer, and code in Documents has the same language label, copy button and colours as in a chat. Typing in a document with long code blocks is much quicker.",
        "**The Agents tab orders its sub-agent tabs like its cards:** waiting on you first, then working, then ended. Ended ones fold behind \"Show all\", and the tab you are reading never folds.",
        "**The \"···\" beside the space's name is always shown, not only on hover.** The Team access card can be closed, and it comes back only when the team's access changes.",
        "**The Documents home draws each file as its mark alone, and its search and New thin with the pane.** Document tabs and the home's rows share the rounding of Realm's other controls, and the home tab is now the same height as the rest.",
      ] },
      { kind: "h", text: "Fixed" },
      { kind: "ul", items: [
        "Footnotes in an answer no longer show as raw text.",
        "Scrollbars on code blocks and wide tables stay off the rounded corners, and a table's tinted head and rows run all the way into its corners.",
        "Callouts in markdown are drawn as callouts again, not as plain quotes.",
      ] },
    ],
  },
  {
    slug: "v2-17-2",
    title: "Realm v2.17.2",
    date: "2026-11-17",
    version: "v2.17.2",
    area: "Release",
    summary:
      "Quitting Realm ends the agent checks it had running, and Stop on a Codex session no longer goes to a turn that already finished.",
    short: "Quit ends agent checks, Codex Stop fixed",
    body: [
      { kind: "ul", items: [
        "**Quitting Realm ends the agent checks it had running.** The checks Realm runs to see which agents are installed (opencode, Hermes, Cursor and others) no longer keep running after the app has closed, and neither does anything they started. A check cut short by quitting no longer marks that agent as unavailable the next time Realm opens.",
        "**Stop on a Codex session no longer goes to a turn that had already finished.** Before, the next message you sent also tried to add itself to that finished turn before starting a new one.",
      ] },
    ],
  },
  {
    slug: "v2-17-1",
    title: "Realm v2.17.1",
    date: "2026-11-17",
    version: "v2.17.1",
    area: "Release",
    summary:
      "Realm can ask for Calendar, Reminders and Contacts, a sub-agent that starts a background command waits for it, and quitting no longer hangs.",
    short: "Calendar access, waiting sub-agents, a clean quit",
    body: [
      { kind: "ul", items: [
        "**Realm can ask for Calendar, Reminders and Contacts.** Before this release the signed app was missing the two permissions macOS checks for, so it refused without ever showing its prompt. If one of them already shows as off in System Settings, Privacy & Security, switch it on there.",
        "**A sub-agent that starts a background command is no longer called done while that command is still running.** Realm waits until the command reports back and the sub-agent has answered it, and the report says it waited. Recaps are now written one at a time, so ending several sessions at once no longer starts several at the same moment.",
        "**Realm closes without hanging.** Quitting no longer waits on an agent that started late, a connection still answering a request, or a scripted turn that was stopped partway.",
      ] },
    ],
  },
  {
    slug: "v2-17-0",
    title: "Realm v2.17.0",
    date: "2026-11-17",
    version: "v2.17.0",
    area: "Release",
    summary:
      "Backgrounds can move: a loop plays on the empty session and behind the chat, you can add your own, and sixteen new backgrounds made for Realm arrive, eight of them moving.",
    short: "Backgrounds can move",
    body: [
      { kind: "p", text: "Backgrounds can move." },
      { kind: "h", text: "Desktop" },
      { kind: "ul", items: [
        "**A background can be a loop as well as a picture.** It plays on the empty session and behind the chat, with the same readability rules on every frame, in light and dark, and the loop point is dissolved so it does not tick.",
        "**Add your own loop.** In Settings, Appearance, Background, you can add an MP4, MOV, WebM or GIF the same way you add a picture.",
        "**A loop holds still when it should:** under Reduce motion, Low power and the Mac's Low Power Mode, and whenever the window is hidden or covered, its display is asleep or the screen is locked. The Motion switch in Settings, Appearance is now on unless you turned it off.",
        "**Sixteen new backgrounds, each with a light and a dark take.** Eight move: Sunlit Reef, Abyss Glow, Summer Crossing, Lantern Market, Nebula Crossing, Snow Cabin, Synth Coast and Moon Guardian. Eight are pictures: Rooftop Dusk, Mech at Dawn, Wandering Blade, Ringed Giant, Golden Skyline, Rain Boulevard, Sky Canyon and Sky Islands.",
        "**A session you have read stays read when its recap lands.** In 2.16.0 the recap, written after a quiet spell, brought back the unread dot, and the phone's \"Done\".",
      ] },
    ],
  },
  {
    slug: "v2-16-0",
    title: "Realm v2.16.0",
    date: "2026-11-16",
    version: "v2.16.0",
    area: "Release",
    summary:
      "Realm spends less of your plan and waits less: teammate chats compact at about 250K, recaps wait until a session is idle, and clocks survive a timezone change.",
    short: "Realm spends less of your plan and waits less",
    body: [
      { kind: "p", text: "Realm spends less of your plan and waits less." },
      { kind: "h", text: "Desktop" },
      { kind: "ul", items: [
        "**Teammate chats stay small.** A teammate's home chat now compacts at about 250K instead of near the top of the model's window, so each wake-up, clock run and teammate message reloads far less. After a compaction the chat is reminded of the tasks it started that are still open.",
        "**Clocks survive a timezone change.** Moving your Mac to another timezone no longer fires every clock a second time, and editing a clock or renaming a teammate can no longer re-run a slot that already ran.",
        "**Recaps wait until a session is idle.** A session's recap is now written once it has been quiet for ten minutes or is put away, not after every turn. The trade: the hint in the prompter that a model writes, and the fuller Inbox line, now arrive after that quiet spell, and Realm's own hint shows until then.",
        "**A sub-agent that runs out of time hands back its work.** It is asked for its report first, and the session that started it gets that report and the files it changed instead of its last line.",
        "**A dead browser pane fails at once.** Once a page has stopped answering, the rest of a batch fails with the reason instead of waiting a minute for each step, and a page that crashed reloads itself.",
        "**The empty session's picture also holds still while the window is resized.**",
        "**The commands, mentions, skills and add-agent lists stay below the top of their pane in a short window.**",
      ] },
      { kind: "h", text: "Realm for iPhone" },
      { kind: "ul", items: [
        "**Realm's own menus for +, Mode, More and the profile switcher.** Mode puts its modes and its permissions in two labelled groups, and the profile switcher is the whole title.",
      ] },
    ],
  },
  {
    slug: "v2-15-1",
    title: "Realm v2.15.1",
    date: "2026-11-16",
    version: "v2.15.1",
    area: "Release",
    summary:
      "Resizing the window no longer stutters with a picture behind a chat, and a new session's greeting steps aside for an open list.",
    short: "A smoother resize, and the greeting steps aside",
    body: [
      { kind: "ul", items: [
        "**Resizing the window no longer stutters with a picture behind a chat.** The picture holds still while you drag and is drawn again once the size settles.",
        "**The greeting on a new session steps aside while a list is open over it,** so the commands, mentions, skills and agents lists no longer cut its text in half.",
      ] },
    ],
  },
  {
    slug: "v2-15-0",
    title: "Realm v2.15.0",
    date: "2026-11-16",
    version: "v2.15.0",
    area: "Release",
    summary:
      "Your background stays behind the whole chat, the window can be as see-through as you like with the prompter thinning to match, and a long list for Realm for iPhone.",
    short: "Your background stays behind the chat",
    body: [
      { kind: "p", text: "Your background stays with you for the whole chat, and the window can be as see-through as you like." },
      { kind: "h", text: "Desktop" },
      { kind: "ul", items: [
        "**Your background stays behind the chat.** The picture a new session shows, whether your own, a gallery picture or a generated look, now stays behind the whole conversation once it begins. It is softly blurred and dimmed only as far as the words need to stay readable, so a dark picture stays nearly whole and a bright one gives up some brightness instead. Background Off still means none.",
        "**Both translucency sliders run the whole way.** In Settings ▸ Appearance, Pane translucency and Sidebar translucency now go from solid to none of the surface at all. The defaults and any value you saved do not move, so nothing changes until you move a slider. The tooltip says that past the default, text gets harder to read over a bright or busy desktop. Reduce Transparency still makes both solid.",
        "**The prompter thins with the pane.** It goes from 40% at a fully see-through pane to solid at the default, so it no longer sits as a dark block on a see-through window. Its quiet text and hints step toward the body ink as it thins. At the default and above it looks exactly as before, and Reduce Transparency keeps it solid.",
      ] },
      { kind: "h", text: "Scheduled runs" },
      { kind: "ul", items: [
        "**A failed scheduled run says what happened in a sentence,** such as \"The run stopped with an error. Open its session to see where.\" on the Mac's Scheduled page and on the phone. Runs stored before this keep their old text.",
        "**A session a schedule started is marked as a scheduled run for the phone.**",
      ] },
      { kind: "h", text: "Realm for iPhone" },
      { kind: "p", text: "No Realm for iPhone build ships with this release. These come with the next one." },
      { kind: "ul", items: [
        "**Grey text you can read.** List heads, footers, values, hints and placeholders use Realm's inks, and every empty view has one layout: a glyph, a title, one line and at most one action.",
        "**Controls within thumb reach on the big phone.** New session puts its chips, field and Start at the foot of the sheet. A question with up to four options shows them on the request card, so one tap answers it. Search results grow up from the field at the foot.",
        "**Videos on iOS 27.** Where the system offers no 720p export, Realm makes the video itself, at most 1280x720 with no location or other metadata, tone-mapping HDR video as the system does. A long clip now fits the 100 MB limit up to 8:00.",
        "**Home shows Library, Memory and Scheduled as cards at the head of the list, one tap each.** The Scheduled card carries the number of new results, and a row a schedule started reads \"Scheduled run\".",
        "**Large text in the composer and Settings.** At the accessibility sizes the composer's chips grow and wrap instead of being cut, the request dock keeps every word, and Settings keeps its labels whole.",
        "**Plainer wording.** A call waiting on your permission says \"Waiting for you\", an empty Review says \"Nobody is waiting on your review.\", every sheet closes with the X, and a sheet says \"Save\" or \"Create\" in words.",
        "**Before iOS asks to send notifications, a Realm sheet says what they are for.** Not now stops it asking, and Settings ▸ Notifications still offers it.",
      ] },
    ],
  },
  {
    slug: "v2-14-0",
    title: "Realm v2.14.0",
    date: "2026-11-15",
    version: "v2.14.0",
    area: "Release",
    summary:
      "Realm takes its own limits off custom commands and MCP servers: nested commands and Claude's placeholders, MCP calls that run past a minute, and large results kept on Claude and Codex.",
    short: "No more Realm limits on commands and MCP",
    body: [
      { kind: "p", text: "Realm takes its own limits off custom commands and MCP servers." },
      { kind: "h", text: "Custom commands" },
      { kind: "ul", items: [
        "**Custom commands take any command file Claude would.** Folders nest, so `git/commit.md` is `/git:commit`. Frontmatter is optional: a plain `.md` runs, and the picker shows its first line. There is no size limit. Names can use either case, `_` and `.`, and they match without regard to case.",
        "**Your repo's own `.claude/commands` are read too,** between the space's commands and yours, so a worktree brings its repo's commands with it.",
        "**`$0` is now the first word and `$1` the second, as in Claude.** This changes existing Realm commands: one that used `$1` for the first word now gets the second, so change it to `$0`. `$ARGUMENTS[N]` and quoted words work too, and a command with no placeholders still gets what you typed after it.",
        "**A command name that can't be typed, such as one with a space, is listed with the reason** instead of being skipped without a word.",
      ] },
      { kind: "h", text: "MCP" },
      { kind: "ul", items: [
        "**An MCP tool call is no longer cut off at 60 seconds.** It can run for up to an hour. A server that dies or closes its connection still fails the call at once.",
        "**On Claude, large results stay in the conversation** up to 100,000 tokens and 500,000 characters, up from 25,000 and 50,000. Past that they go to a file, as before, so nothing is lost.",
        "**On Codex, an MCP result longer than Codex keeps is saved whole to a file.** Codex keeps 40,000 bytes of a tool result and cuts the middle out, with no copy. When a text result from an MCP server is longer than that, Realm saves all of it to a file and gives Codex the first 16 KB or so and the path, so it can read the rest. The file is deleted with the session, or after 7 days.",
        "**Test connection waits for a slow first start,** up to 60 seconds instead of 5. After 4 seconds it says it is still starting, with Cancel.",
        "**A failing server comes back by itself.** Realm tries it again after 30 seconds, then waits longer each time up to 5 minutes, instead of waiting for you to press Retry. When it reconnects on its own, Settings ▸ MCP lists its tools without Refresh tools.",
        "**Tool names over Claude's 128-character limit are no longer dropped.** Realm lists them shortened with a short hash and still calls the real tool. Server names can be up to 106 characters.",
        "**MCP views have no 5 MB cap,** and Realm's own tools that used to clip long text (reading a document, a session, a browser page or a simulator's elements) now page through it instead.",
      ] },
      { kind: "h", text: "Smaller fixes" },
      { kind: "ul", items: [
        "**Cards have no shadow.** Every card is its fill and nothing else, in light and dark. Files, saved turns and the device toolbar keep theirs.",
        "**A picture in the Documents pane sits in the middle of the pane.** One taller than the pane starts at its own top and scrolls from there.",
      ] },
      { kind: "h", text: "Realm for iPhone" },
      { kind: "p", text: "No Realm for iPhone build ships with this release. These come with the next one." },
      { kind: "ul", items: [
        "**Send videos from your photo library.** The photo picker shows videos alongside photos. The phone exports each one to an MP4 of at most 1280x720 with no location or other metadata, and its tile shows a frame from the video and how long it runs.",
        "**Videos up to 8:00 and 100 MB.** A short clip goes with its message. A bigger one goes to your Mac in chunks before the message, and if the connection drops it carries on from where it stopped. On cellular or Low Data Mode, Realm asks before sending a video over 25 MB.",
        "**A sent video keeps its frame and length on the phone.** Your Mac keeps a video sent from iPhone for a day, as it does any file. Opening one it no longer has says so.",
        "**On a Mac running an earlier Realm,** the phone sends only videos up to 1:00 that fit in 8 MB.",
        "**A sent photo keeps its picture on the phone** after your Mac clears the file.",
        "**Amber is the only colour a state wears:** amber where something needs you or failed, the quiet ink otherwise. Green checks, blue steps and red failures are gone.",
      ] },
    ],
  },
  {
    slug: "v2-13-3",
    title: "Realm v2.13.3",
    date: "2026-11-15",
    version: "v2.13.3",
    area: "Release",
    summary:
      "Realm quits when a signal or a macOS log out, restart or shut down tells it to, instead of staying in the menu bar.",
    short: "Realm quits when the system tells it to",
    body: [
      { kind: "p", text: "One fix: Realm now quits when the system or a signal tells it to." },
      { kind: "h", text: "Quitting" },
      { kind: "ul", items: [
        "**`kill`, Ctrl-C in the terminal that started it, and a macOS log out, restart or shut down all used to leave Realm running in the menu bar,** because every quit was treated as \"keep running in the menu bar\".",
        "**A signal (SIGTERM, SIGINT or SIGHUP) now exits the app** and leaves the server and its agents running, so the next launch picks them up where they were.",
        "**At a log out, restart or shut down, Realm stops its server and its agents first and then exits,** without asking. A clean stop takes well under a second. If the server does not answer, Realm waits up to about 24 seconds before giving up on it.",
        "**Cmd-Q, Quit in the menu and closing the last window are unchanged:** Realm stays in the menu bar, as before.",
      ] },
    ],
  },
  {
    slug: "v2-13-2",
    title: "Realm v2.13.2",
    date: "2026-11-15",
    version: "v2.13.2",
    area: "Release",
    summary:
      "Two security fixes: a saved password is only typed into a field from the site it was saved for, and a remote MCP server can no longer send your header secrets on to another site.",
    short: "Two security fixes",
    body: [
      { kind: "p", text: "Two security fixes, both rated Low. Each needed an unusual setup to matter, and there is nothing to do after updating." },
      { kind: "h", text: "Security" },
      { kind: "ul", items: [
        "**A saved password is only typed into a field that belongs to the site it was saved for.** Realm used to check only the address of the page itself, so when a page framed content from another address on the same site, an agent filling your password could be pointed at a field inside that frame. Realm now checks the frame the field is in, and refuses a field it cannot place. Sign-in codes are checked the same way.",
        "**A remote MCP server can no longer have Realm resend your header secrets to another site through a redirect.** The MCP SDK Realm uses to talk to these servers moves to 1.32.2, which fixes two advisories.",
      ] },
    ],
  },
  {
    slug: "v2-13-1",
    title: "Realm v2.13.1",
    date: "2026-11-13",
    version: "v2.13.1",
    area: "Release",
    summary:
      "An agent can no longer approve its own permission cards or switch off the sandbox through Realm's local socket, and two native helpers start on older Macs again.",
    short: "Agents can't approve their own cards",
    body: [
      { kind: "h", text: "Security" },
      { kind: "ul", items: [
        "**An agent can no longer approve its own permission cards or switch off the sandbox through Realm's local socket.** The token in `~/Realm/daemon.json` used to open every method Realm's server has, and an agent running with the sandbox off could read that file. That token now opens only what the `realm` command line itself needs, and the app keeps the full one to itself: it is never on a command line or in an environment, and the only copy on disk is sealed with a key from your Keychain. There is nothing to do after updating.",
        "**`realm pair` on a Mac now shows the code in the terminal, and you accept the phone in Realm's window.** On a server started with `realm serve`, where there is no window, it still asks in the terminal.",
        "**What this does not close:** with the sandbox off, an agent running as you can still edit Realm's database file directly, and on Linux without a keyring the app's token is not really sealed between launches. The sandbox is what protects those files, so leave it on for agents you do not fully trust.",
      ] },
      { kind: "h", text: "Older Macs" },
      { kind: "ul", items: [
        "**Swipe phases and the live iPhone picture work on Macs older than the one that built Realm.** Every native helper was built for the build Mac's macOS (27.2), so on macOS 15 two of them, the one that reads swipe phases and the one behind the live iPhone picture, would not start. All of them are now built for macOS 13 and later, except dictation's, which needs macOS 26. A helper built for a newer macOS than it should be now fails the package before it can ship.",
      ] },
    ],
  },
  {
    slug: "v2-13-0",
    title: "Realm v2.13.0",
    date: "2026-11-13",
    version: "v2.13.0",
    area: "Release",
    summary:
      "Dictation in the prompter: click the mic and speak, and your words appear as you say them. The audio never leaves the Mac.",
    short: "Dictation in the prompter",
    body: [
      { kind: "h", text: "Dictation" },
      { kind: "ul", items: [
        "**Dictation in the prompter.** Click the mic and speak: your words appear in the prompter as you say them, in quiet ink until the recogniser is sure, then settle into normal text you can edit before sending. A second click, Esc or a 2.5 second pause stops it.",
        "**Recognition is this Mac's own, so the audio never leaves the Mac.** It needs macOS 26 or later, and on an older Mac there is no mic.",
        "**The first time a Mac dictates, the speech model comes from Apple,** and the prompter says so while it downloads.",
        "**Settings ▸ Dictation** has the microphone picker and \"Clean up dictation\", which is off by default. Turned on, it sends only the words to Claude Haiku on your Claude account to tidy what was heard, and Undo puts back exactly what you said.",
        "Abdul came up with talking to Realm, and this is the part of his ask that ships first.",
      ] },
      { kind: "h", text: "Smaller fixes" },
      { kind: "ul", items: [
        "**A cut-short tab hands its name to the system's tooltip** when Realm's own has no room.",
      ] },
    ],
  },
  {
    slug: "v2-12-0",
    title: "Realm v2.12.0",
    date: "2026-11-12",
    version: "v2.12.0",
    area: "Release",
    summary:
      "Ask an agent to make a space, pick Gemini's models from the installed CLI, and a tidier Realm for iPhone.",
    short: "Ask an agent to make a space, and Gemini's models",
    body: [
      { kind: "h", text: "Spaces" },
      { kind: "ul", items: [
        "**Ask an agent to make a space.** \"Make me a space for taxes\" makes it, in a turn you started, with a line in the chat that names the space and an Open button. Add \"and take me there\" and the window lands on a new session in it. An agent cannot make one in a turn a teammate's message started.",
      ] },
      { kind: "h", text: "Gemini" },
      { kind: "ul", items: [
        "**Gemini's models are in the model picker,** read from the Gemini CLI you have installed, with Auto marked as the default.",
        "**A signed-out Gemini says what works now.** Log in with Google no longer works on a personal account, so the hint tells you to pick an API key, Vertex AI or a gateway with /auth.",
      ] },
      { kind: "h", text: "Smaller fixes" },
      { kind: "ul", items: [
        "**Side-panel tabs give up their titles before the strip scrolls,** so six tabs fit where one used to fall off the end. The tab that is showing keeps its name and its close button, and the others show their full title on hover.",
        "**Settings ▸ Sandbox:** each posture's radio sits on its name's line, and \"Allow network access\" is a checkbox with its words beside it.",
      ] },
      { kind: "h", text: "Realm for iPhone" },
      { kind: "ul", items: [
        "**Confirms and rename are on Realm's own sheets,** not glass dialogs.",
        "**The blur under the bar and above the composer ends where they do.**",
        "**The queued message card has one inset and one left edge,** and the message uses the row's width.",
        "**A new branch pushes and opens its pull request in one confirm.**",
      ] },
    ],
  },
  {
    slug: "v2-11-1",
    title: "Realm v2.11.1",
    date: "2026-11-12",
    version: "v2.11.1",
    area: "Release",
    summary:
      "A task an agent schedules runs no higher than the session that made it, and a folded run counts what Full access ran on its own.",
    short: "Scheduled tasks keep their session's access",
    body: [
      { kind: "h", text: "Access" },
      { kind: "ul", items: [
        "**A task an agent schedules runs no higher than the session that made it.** Scheduled from a session on Ask each time, it asks each time. Scheduled from Full access, it runs in Full access. A task you make yourself in Scheduled runs in the mode you pick there, and tasks that already exist keep running as they do today.",
        "**A folded run says how many calls Full access ran on its own,** for example \"1 command, 1 ran without asking\".",
      ] },
      { kind: "h", text: "Smaller fixes" },
      { kind: "ul", items: [
        "**The model picker ticks the model that will actually run** when a session has none pinned.",
        "**Every text field draws its focus ring from one rule.**",
        "**The queued message's edit field keeps its whole focus ring** and has room beside the caret.",
      ] },
    ],
  },
  {
    slug: "v2-11-0",
    title: "Realm v2.11.0",
    date: "2026-11-11",
    version: "v2.11.0",
    area: "Release",
    summary:
      "A new session's picture fills the pane, and the Lead can change a teammate's access when you ask.",
    short: "Pictures that fill the pane, and the Lead sets access",
    body: [
      { kind: "h", text: "New" },
      { kind: "ul", items: [
        "**The picture behind a new session runs to the bottom of the pane.** It used to fade into the plain ground about 60% of the way down. Now it covers the whole pane at every window size, for every built-in picture, generated look and image of your own.",
        "**Ask the Lead to change a teammate's access.** \"Give polish full access\" in the Lead's chat now does it. Only the Lead can, only in a turn you started, and never above the Lead's own access. A line in both chats says what changed, with an Undo.",
      ] },
      { kind: "h", text: "Fixes" },
      { kind: "ul", items: [
        "**The folder chip under the prompter holds still while git answers.** Its chevron no longer flashes in and shrinks the chip.",
      ] },
      { kind: "h", text: "Realm Mobile" },
      { kind: "ul", items: [
        "**A pairing link opened from outside the app asks \"Pair with <Mac>?\" before it pairs the phone,** even when no Mac is paired yet.",
      ] },
    ],
  },
  {
    slug: "v2-10-1",
    title: "Realm v2.10.1",
    date: "2026-11-11",
    version: "v2.10.1",
    area: "Release",
    summary:
      "Giving a whole team Full access asks first, the New teammate sheet follows the space's Team access, and the transcript says what ran without asking.",
    short: "Full access for a team asks first",
    body: [
      { kind: "h", text: "Team access" },
      { kind: "ul", items: [
        "**Giving a whole team Full access asks first.** Choosing Full access on the Team access row shows the same red \"Allow everything? Confirm\" as the prompter and Settings, and nothing changes until you press it. Ask each time and Accept edits still apply at once.",
        "**The New teammate sheet follows Team access.** While a space's Team access is set, the sheet's permissions are locked to it.",
      ] },
      { kind: "h", text: "Transcripts" },
      { kind: "ul", items: [
        "**The transcript says what Full access ran on its own.** A command the agent's CLI asked about, and Full access allowed without a card, reads \"Ran without asking\" on its row.",
      ] },
    ],
  },
  {
    slug: "v2-10-0",
    title: "Realm v2.10.0",
    date: "2026-11-11",
    version: "v2.10.0",
    area: "Release",
    summary:
      "Set a whole space's team to one access level, open new sessions on a picture, and pick Claude Fable 5.2.",
    short: "Team access, new-session backgrounds and Fable 5.2",
    body: [
      { kind: "h", text: "Team access" },
      { kind: "ul", items: [
        "**One setting at the head of the sidebar's Team list puts every teammate in a space on one access level** (Ask each time, Accept edits or Full access), now and for teammates made there later. It reads Mixed when they differ. A teammate changed on its own afterwards keeps its level and makes the space Mixed.",
        "**The access chip in a teammate's chat now sets the teammate,** not that chat alone, and its running task sessions follow. A task session's chip still changes only that task.",
        "**Raising a teammate to Full access answers the cards its sessions were waiting on,** except a flagged command that names rm, which keeps waiting for you.",
        "**Full access follows one rule for what runs without asking,** whichever agent asks, and each command it lets through is written on the session's record.",
      ] },
      { kind: "h", text: "New-session backgrounds" },
      { kind: "ul", items: [
        "**A new session opens on a picture behind its greeting,** on by default: Sky by day and Webb's \"Cosmic Cliffs\" at night.",
        "**Settings ▸ Appearance ▸ Background has a gallery** of paintings, space images and looks made for Realm, pictures of your own, Off and Shuffle, with the credit for every picture in Picture credits.",
      ] },
      { kind: "h", text: "Models" },
      { kind: "ul", items: [
        "**Claude Fable 5.2 is in the model picker.**",
      ] },
      { kind: "h", text: "Smaller fixes" },
      { kind: "ul", items: [
        "**Delete is drawn as a trash can,** and the x stays for closing and removing.",
        "**Text you have to read is set in a more readable ink,** and your own messages have a tone behind them in light mode.",
      ] },
    ],
  },
  {
    slug: "v2-9-5",
    title: "Realm v2.9.5",
    date: "2026-11-11",
    version: "v2.9.5",
    area: "Release",
    summary:
      "The window's frame runs as one strip across the panes, and the last of the interface audit lands.",
    short: "One frame across the window, and the last of the audit",
    body: [
      { kind: "h", text: "The window" },
      { kind: "ul", items: [
        "**The window's frame colour now runs as one strip across the top of the session panes and the side panel.** Both sit under it as sheets, the way the sidebar's list does, and the lines between panes start under the strip.",
      ] },
      { kind: "h", text: "Smaller fixes" },
      { kind: "ul", items: [
        "**A side panel tab shows its full name in a tooltip only when the name is cut off.**",
        "**Sheets close with a drawn icon** instead of a typed character.",
        "**In light mode, cards lift with a shadow as they do in dark,** without the extra ring around them.",
        "**The install card gives a plain sentence** where a raw error showed.",
        "**Connection rows say Connected as a plain word,** with no green dot. A failure stays amber.",
        "**The Permissions tooltip in Settings no longer covers the row below it.**",
        "**A new session's bar shows no status before anything has been sent,** and a folded sidebar leaves nothing to focus under the window buttons.",
        "**A menu opened by a press lights no row until the pointer moves,** and with no model pinned the model picker ticks its Default row.",
      ] },
    ],
  },
  {
    slug: "v2-9-4",
    title: "Realm v2.9.4",
    date: "2026-11-11",
    version: "v2.9.4",
    area: "Release",
    summary:
      "Full access stops asking about commands Claude Code couldn't parse, and a teammate's access reaches the sessions it already has running.",
    short: "Fewer Allow cards, and access that reaches running sessions",
    body: [
      { kind: "h", text: "Fewer cards to answer" },
      { kind: "ul", items: [
        "**A session in Full access no longer stops on an \"Allow Bash?\" card when Claude Code simply could not parse a command,** such as a JavaScript snippet passed inline. Realm runs it and notes it in the log. A flagged command that names rm still asks, and so does one that asks to leave Claude Code's sandbox.",
        "**Changing a teammate's access now reaches the task sessions it already has running.** Raising it to Full access answers the cards those sessions were waiting on, except questions, plan approvals and the browser's own checks. Lowering it holds their next step to the new level.",
      ] },
      { kind: "h", text: "Smaller fixes" },
      { kind: "ul", items: [
        "**Show all unfolds the space's own sessions in place,** and a Needs you row no longer repeats the space you are in.",
        "**The rail's icons are drawn at one size,** and each button has a 40 by 40 press area.",
        "**The Engines page says Ready and Not installed as plain words,** with amber only for Signed out or Couldn't check. Where a raw error showed, it gives a plain sentence.",
      ] },
    ],
  },
  {
    slug: "v2-9-3",
    title: "Realm v2.9.3",
    date: "2026-11-10",
    version: "v2.9.3",
    area: "Release",
    summary:
      "A permission card says who is asking, the pickers share one size, and the side panel and browser are tidier.",
    short: "Permission cards say who's asking, and tidier pickers",
    body: [
      { kind: "h", text: "Asking and picking" },
      { kind: "ul", items: [
        "**A permission card says who is asking first** (\"Claude asks\", or the teammate's name), then shows the command once. Its keys are drawn as the menus' key chips, with one Return glyph.",
        "**The /, @, + and model pickers share one width and one row height,** and a picker that opens under a resting pointer keeps its first row lit.",
        "**An error that is a sentence reads in the app's own type,** and captured output keeps the mono box.",
        "**A long server name on a tool row ends in an ellipsis,** and the note about attachments an agent cannot see fits on one line.",
      ] },
      { kind: "h", text: "Side panel and browser" },
      { kind: "ul", items: [
        "**A new tab's page shows the shortcut beside Terminal,** as the + menu does.",
        "**In the side panel, the showing tab is marked by its label's ink,** not an accent colour. The session summary sets only folders, branches and models in mono, and its section heads are easier to read.",
        "**The browser's address and find fields show the app's focus ring.**",
        "**On a teammate's Computer tab, the Now and Done rows line up on one edge.**",
      ] },
    ],
  },
  {
    slug: "v2-9-2",
    title: "Realm v2.9.2",
    date: "2026-11-10",
    version: "v2.9.2",
    area: "Release",
    summary:
      "A security code Realm fills in stays out of what an agent can read, and pages and Settings are drawn one way.",
    short: "Filled security codes kept from agents, and a tidier Settings",
    body: [
      { kind: "h", text: "Keeping agents in their lane" },
      { kind: "ul", items: [
        "**A security code Realm fills in for you stays out of everything an agent can read of the page afterwards:** its snapshots, the page's text, and the console and network logs. In the agent's screenshots the field is painted over.",
        "**What it can't cover:** a screenshot can still show the digits if the page draws them somewhere other than the field, or inside another site's frame.",
      ] },
      { kind: "h", text: "Pages and Settings" },
      { kind: "ul", items: [
        "**Every empty page and pane shows the same empty state,** and a button you cannot press yet is dimmed once, not twice.",
        "**Settings draws its controls one way:** segmented controls sit at their own width with one line under each label, and sections open with the chevron the rest of the app uses.",
        "**The Engines page shows each engine's state as a dot and a word** and its facts as plain text, and Update all is the page's one primary button.",
        "**Connections has its sections in the sidebar's column,** as Settings and the Library do, and every Connect is a plain button.",
        "**On first run, agent names keep their width,** the default folder gets its own line, and the caret stays on its field when something above it grows.",
        "**The tooltip for a two-line row sits under the row,** not over the chip under the pointer.",
      ] },
    ],
  },
  {
    slug: "v2-9-1",
    title: "Realm v2.9.1",
    date: "2026-11-10",
    version: "v2.9.1",
    area: "Release",
    summary:
      "Realm's server key stays off the command line and out of sandboxed agents' reach, plus a round of fixes to pickers, cards and tooltips.",
    short: "Realm's server key kept private, and a round of fixes",
    body: [
      { kind: "h", text: "Keeping agents in their lane" },
      { kind: "ul", items: [
        "**The key Realm's windows use to reach its own server no longer shows on any command line,** where other programs on your Mac could read it. Agents working in a sandbox can no longer read it from a file or inherit it.",
        "**After updating, quit Realm fully and reopen it.** Windows that were already open keep the old command line until then.",
      ] },
      { kind: "h", text: "Fixes" },
      { kind: "ul", items: [
        "**The / picker is as wide as the @ picker,** so its hints are no longer cut short. A note about attachments names each file by the name you picked, and two files with the same name are told apart.",
        "**Machine cards and simulator devices are drawn as cards,** and the side panel's tabs are no longer crushed when the panel is narrow.",
        "**Every picture gets the same edge,** in light and dark.",
        "**A sidebar row shows a tooltip only when its name is cut short.** The tooltip sits beside the row and no longer repeats the row's state.",
      ] },
    ],
  },
  {
    slug: "v2-9-0",
    title: "Realm v2.9.0",
    date: "2026-11-10",
    version: "v2.9.0",
    area: "Release",
    summary:
      "Security codes from Messages and Mail offered in code fields, pull requests on the phone, and a security pass that keeps agents out of what isn't theirs.",
    short: "Security codes in code fields, and a security pass",
    body: [
      { kind: "h", text: "New" },
      { kind: "ul", items: [
        "**Security codes sent to Messages and Mail can be offered in a site's one-time-code field** in a browser pane, so a sign-in that texts or emails a code no longer stops an agent. Turn it on in Settings ▸ Passwords ▸ Security codes. An agent has to ask each time, and never sees the code.",
        "**A turn's sources show as a stack of site icons:** three, then a count of the rest.",
        "**Every row of a run sits on one edge,** and a tooltip no longer covers the row it describes.",
      ] },
      { kind: "h", text: "Realm Mobile" },
      { kind: "ul", items: [
        "**The diff pane and the pull request are on the phone.** See a session's changes, stage files, commit, push and open a pull request, and read a pull request's checks, files, comments and reviews.",
      ] },
      { kind: "h", text: "Keeping agents in their lane" },
      { kind: "ul", items: [
        "**A password Realm fills stays out of what an agent can read,** even if the page later shows the field as plain text.",
        "**Agents are kept out of the data Realm's browser engine stores,** and the cookies its panes keep are now encrypted. The packaged app ignores NODE_OPTIONS and debugging switches, and loads only its own sealed code and checks it first. macOS may ask once to let Realm use its Safe Storage item; choose Always Allow.",
        "**Web pages in browser panes are refused the camera, microphone, location, notifications and every other permission,** except fullscreen and writing to the clipboard.",
        "**Allow always lasts for the session.** It no longer writes to your Claude settings.",
        "**PDFs are read with a newer pdf.js,** past a flaw that let a PDF run script.",
        "**Electron moves to 45.3.0,** which brings three weeks of browser security fixes to every pane.",
      ] },
    ],
  },
  {
    slug: "v2-8-5",
    title: "Realm v2.8.5",
    date: "2026-11-09",
    version: "v2.8.5",
    area: "Release",
    summary:
      "The About window stays shut until you ask for it, and you can make and manage scheduled tasks from the phone.",
    short: "About stays shut, and Schedules on the phone",
    body: [
      { kind: "h", text: "Fixes" },
      { kind: "ul", items: [
        "**The About window no longer opens by itself.** It now opens only when you pick About Realm from the menu.",
      ] },
      { kind: "h", text: "Realm Mobile" },
      { kind: "ul", items: [
        "**Make, change, pause and delete scheduled tasks** and teammates' check-ins from the phone.",
        "**A scheduled task with no runs yet says what it is waiting for,** an unread run shows as a bold title, and a failed run's reason reads in quiet ink.",
      ] },
    ],
  },
  {
    slug: "v2-8-4",
    title: "Realm v2.8.4",
    date: "2026-11-09",
    version: "v2.8.4",
    area: "Release",
    summary:
      "Your space's folder, the Library and the memory library, all on the phone.",
    short: "Your folder, the Library and memory on the phone",
    body: [
      { kind: "h", text: "Realm Mobile" },
      { kind: "ul", items: [
        "**Browse a space's folder and the Library on the phone, and search them.** Files outside the folder, and files that hold a secret, stay off the phone.",
        "**Read, search, edit, add and remove memories** in the memory library.",
        "**Two terminal tabs with the same name can now be told apart.**",
      ] },
    ],
  },
  {
    slug: "v2-8-3",
    title: "Realm v2.8.3",
    date: "2026-11-07",
    version: "v2.8.3",
    area: "Release",
    summary:
      "A window for each space, your open tabs as context, and no more glass. Plus search, panes, goals and teammates in Realm Mobile.",
    short: "A window for each space, and your open tabs as context",
    body: [
      { kind: "h", text: "Windows and context" },
      { kind: "ul", items: [
        "**Open a space in a new window.** Windows come back after a relaunch, and each one is named by its space.",
        "**@ mention your open tabs as context cards,** on the Mac and the phone.",
      ] },
      { kind: "h", text: "Look and feel" },
      { kind: "ul", items: [
        "**The Photos-style blur is back and the glass is gone,** on the Mac and the phone.",
        "**The Computer tab's Stop button says exactly what it stops.**",
        "**Tooltips no longer cover open menus.**",
      ] },
      { kind: "h", text: "Agents and models" },
      { kind: "ul", items: [
        "**Realm runs the newest copy of an agent's CLI on your PATH,** so an older copy no longer hides newer models.",
        "**A session with no model picked is named and ticked by the model its CLI really runs.**",
      ] },
      { kind: "h", text: "Realm Mobile" },
      { kind: "ul", items: [
        "**Search the Mac's sessions** and find words inside a session.",
        "**Watch the Mac's browser and terminal panes.**",
        "**Delete, fork, move and switch a session's agent,** and save its turns.",
        "**Follow a session's goal and to-do list,** with a working session on the Lock Screen and in the Dynamic Island.",
        "**Make, archive, lead and reorder teammates.**",
        "**Quieter colour throughout.**",
      ] },
      { kind: "h", text: "This site" },
      { kind: "ul", items: [
        "**The background draws at 60 fps while nothing is moving,** and at your display's full rate while you scroll, point or resize. Thanks to Jack Lau (jackulau) for the fix.",
      ] },
    ],
  },
  {
    slug: "v2-8-2",
    title: "Realm v2.8.2",
    date: "2026-11-04",
    version: "v2.8.2",
    area: "Release",
    summary:
      "A teammate's Computer tab shows what it is doing on this Mac, sub-agents run on their parent's model, and Realm Mobile replies draw math, diagrams and charts.",
    body: [
      { kind: "h", text: "Teammates and sub-agents" },
      { kind: "ul", items: [
        "**A teammate's Computer tab says what it is doing on this Mac:** what needs you, what is working, and what each finished session opened, merged or shipped.",
        "**Sub-agents run on the model their parent runs,** and every label shows the model they really run.",
        "**A session row is marked unread once its sub-agents finish,** not before, and selecting it clears the mark.",
      ] },
      { kind: "h", text: "Realm Mobile" },
      { kind: "ul", items: [
        "**Replies draw math, diagrams, charts and comparisons.**",
        "**The composer has slash commands and @mentions.**",
        "**Answer a permission or reply straight from a notification.**",
        "**Amber is the only colour a state wears.**",
      ] },
    ],
  },
  {
    slug: "v2-8-1",
    title: "Realm v2.8.1",
    date: "2026-11-04",
    version: "v2.8.1",
    area: "Release",
    summary:
      "A new sidebar with your spaces on a rail and everything that needs you in one place, plus your team on the phone.",
    body: [
      { kind: "h", text: "A new sidebar" },
      { kind: "ul", items: [
        "**Your spaces sit on a rail,** and the column shows one space at a time.",
        "**Needs you gathers what is waiting** across every space.",
        "**Your avatar on the rail switches profiles.**",
        "**A teammate's sessions now live in its Computer panel.**",
      ] },
      { kind: "h", text: "Fixes" },
      { kind: "ul", items: [
        "**A reply that is still streaming survives a reload.**",
        "**A queued move survives a reload.**",
      ] },
      { kind: "h", text: "Realm Mobile" },
      { kind: "ul", items: [
        "**Your team on the phone.**",
        "**A calmer Sub-agents sheet.**",
        "**The Move sheet names real folders.**",
      ] },
    ],
  },
  {
    slug: "v2-8-0",
    title: "Realm v2.8.0",
    date: "2026-11-04",
    version: "v2.8.0",
    area: "Release",
    summary:
      "Move a running session to another checkout or a new worktree, from the Mac or your phone, and keep the conversation. Plus a file gallery and sharing from any app in Realm Mobile.",
    body: [
      { kind: "h", text: "Move a session to another checkout" },
      { kind: "ul", items: [
        "**Move a running session to another checkout or a new worktree.** The conversation carries over.",
        "**Move it from the Mac or from your phone.**",
      ] },
      { kind: "h", text: "Realm Mobile" },
      { kind: "ul", items: [
        "**A full-screen gallery for a message's files.**",
        "**Share photos, videos and files from any app** into a session or a teammate.",
        "**Tap a session's title for its info.**",
        "**Sub-agents sit under their lead.**",
      ] },
    ],
  },
  {
    slug: "v2-7-2",
    title: "Realm v2.7.2",
    date: "2026-11-04",
    version: "v2.7.2",
    area: "Release",
    summary: "A teammate's chat keeps the model you pick for it.",
    body: [
      { kind: "h", text: "Fixes" },
      { kind: "ul", items: [
        "**Picking a model or effort in a teammate's chat now saves to the teammate.**",
        "**Setting a teammate back to Default takes effect in its open chat.**",
      ] },
    ],
  },
  {
    slug: "v2-7-1",
    title: "Realm v2.7.1",
    date: "2026-11-03",
    version: "v2.7.1",
    area: "Release",
    summary:
      "See a teammate at work from the session that messaged it, fold away Team and Sessions in the sidebar, and switch accounts from one row per account.",
    body: [
      { kind: "h", text: "Teammates in the transcript" },
      { kind: "ul", items: [
        "**When a session messages a teammate, the teammate shows in the transcript** with its icon, what it was asked, and whether it is working or done.",
        "**Each teammate shows the model it really runs.** A teammate on the CLI's default model was listed as Fable 5.1 while it ran Opus 5.5.",
      ] },
      { kind: "h", text: "Smaller fixes" },
      { kind: "ul", items: [
        "**Team and Sessions in the sidebar fold away,** and stay folded until you open them again.",
        "**A cleaner account switcher in the model picker:** one row per account, with its email, and its own panel for signing in.",
        "**Realm Mobile shows sub-agents under their lead session.**",
        "**CI is faster.**",
      ] },
    ],
  },
  {
    slug: "v2-7-0",
    title: "Realm v2.7.0",
    date: "2026-11-02",
    version: "v2.7.0",
    area: "Release",
    summary:
      "Teammates you message: agents that stay, start their own sessions, talk to each other and check in on a schedule. Plus every agent's memory in one place, and switching agents and accounts mid-conversation.",
    body: [
      { kind: "h", text: "Teammates you message" },
      { kind: "ul", items: [
        "**A teammate is an agent that stays.** Give it a name, what it does, an icon, a model and a folder, and it keeps one chat you come back to. Its chat is a real session: replies stream, and its questions and permission cards are answered in place.",
        "**Teammates start their own sessions for the work** and tell you in a sentence or two, with a link. Those sessions are listed under the teammate in the sidebar and in its Computer panel, never hidden, and a piece of work one teammate hands to another sits under the session that asked for it.",
        "**Teammates talk to each other.** Any agent in the space can see who is on the team and message a teammate, and wait for its answer. Type `@cto` in any prompter to pass a message to that teammate.",
        "**A Lead routes the work.** Make one teammate the Lead and it hands each ask to the teammate who fits, so you are not the one in the middle.",
        "**Teammates can check in on a schedule.** The message lands in the teammate's chat, unread, and its answer waits there for you.",
        "**Each teammate has its own Computer panel:** the Mac it runs on and whether it is working, its Files, Terminal and Simulator, and every session it started, newest first.",
        "**New icons.** A teammate wears one flat colour in one of eight shapes, with two small eyes. Pick them when you add it.",
        "**What changed from the first Teams.** Your teammates and their schedules come across as they were, and keep Full access, as their runs had. The first Teams' Review batches, posting tickets, record pages, policies, team vault and Lab are gone; their data stays on disk. \"Add teammate…\" in the prompter's + menu, which adds a sub-agent to a session, is now called \"Add sub-agent…\".",
      ] },
      { kind: "h", text: "Every agent's memory in one place" },
      { kind: "ul", items: [
        "**Library ▸ Memory lists every memory file your agents read:** Realm's memory repo and documents, Claude's `CLAUDE.md` files and project memory, Codex's `AGENTS.md`, Cursor's rules and Gemini's `GEMINI.md`. Search them all at once.",
        "**Read, edit, add and delete them there.** Each memory says which agents read it, and its `[[links]]` open the memory they name. An edit in Realm's memory repo is one commit; Realm asks once before it writes into an agent's own file.",
      ] },
      { kind: "h", text: "Switch agents and accounts mid-conversation" },
      { kind: "ul", items: [
        "**Move a conversation to another agent.** Pick a Codex model in a Claude session, or the other way round. Realm writes a summary of the conversation to a file, hands it to the new agent, and the transcript shows \"Switched from … to … · Summary\".",
        "**More than one Claude or Codex account.** Add accounts in Settings ▸ Engines or from the prompter's model menu, and pick which one a session runs on. When an account hits its usage limit, Realm offers to continue on another.",
      ] },
      { kind: "h", text: "Smaller fixes" },
      { kind: "ul", items: [
        "**A sub-agent's report opens and closes** wherever it is shown, and a long one starts closed.",
        "**A sub-agent's brief reads in parts** (where it works, what to read first, what to build) when the sub-agent is opened as its own session, too.",
        "**A new session made in the Activity view** is selected, scrolled into view and ready to type in, however you made it.",
        "**Codex's image generation shows the calm loader** while it draws.",
        "**Help ▸ Report a Bug** and Settings ▸ General ▸ About link to Realm on GitHub.",
        "**`realm ship`** commits a finished run's changes from the command line, and with `--push` or `--pr` pushes them and opens a pull request.",
      ] },
    ],
  },
  {
    slug: "v2-6-3",
    title: "Realm v2.6.3",
    date: "2026-11-02",
    version: "v2.6.3",
    area: "Release",
    summary:
      "The model picker follows your CLIs: a Claude or Codex update brings its new models to Realm on its own, with Sonnet 5.5 and Haiku 5.5 there today.",
    body: [
      { kind: "h", text: "The model picker follows your CLIs" },
      { kind: "ul", items: [
        "**New models show up when the CLI has them.** Realm used to list Claude's models from a list of its own, so a `claude` update could bring new models that Realm didn't show. Now Realm asks the `claude` CLI itself which models it offers, so a CLI update brings its models to the picker with no Realm update. Sonnet 5.5 and Haiku 5.5 are there today.",
        "**Claude sessions run the `claude` that Settings ▸ Engines shows.** That's your own CLI when it works, otherwise the copy that comes with Realm. Before, sessions always ran Realm's own copy, even after you updated yours.",
        "**Codex picks up an update without a restart.** Realm used to keep running the Codex it started with after you updated Codex. Now new sessions start on the updated Codex, and ones already running finish on the old one.",
        "**The picker marks the model each CLI actually runs by default.** Claude's list showed Fable 5.1 twice, as a \"default\" row and as itself, while the CLI was defaulting to Opus 5.5. Now the CLI's real default is the one ticked, and it appears once.",
      ] },
    ],
  },
  {
    slug: "v2-6-2",
    title: "Realm v2.6.2",
    date: "2026-10-28",
    version: "v2.6.2",
    area: "Release",
    summary:
      "Realm uses far less memory: Settings ▸ RAM shows what it holds and frees it, Laya, simulators and hidden browser panes let go when nobody is using them, terminals start when you open them, and agents can check the Mac before heavy work.",
    body: [
      { kind: "h", text: "Realm uses less memory" },
      { kind: "ul", items: [
        "**Settings ▸ RAM shows what Realm holds.** It lists Realm's own memory by part (agents, terminals, browser panes, simulators, Laya) beside the Mac's memory pressure and swap, with buttons to free it now.",
        "**Laya loads only when a step needs it,** and lets go after ten idle minutes. It used to hold about 2.4 GB all day.",
        "**Simulators Realm booted shut down when nobody is using them,** after 30 idle minutes, or sooner when memory is short. Realm never shuts down a simulator it didn't boot, one on screen, one an agent, Xcode or a debugger is using, or one used in the last five minutes.",
        "**Hidden browser panes give their memory back** after 20 minutes, and come back to the same page and scroll when shown. Realm never does this to a pane an agent is using, one you typed into, or one playing media.",
        "**Terminals start their shell when you first open them,** not all at once when Realm starts.",
        "**Idle agents and MCP servers stop sooner when memory is short.** Never one mid-turn, waiting on you, or holding background work such as a dev server or a loop. Browser and device MCP servers keep running unless you choose otherwise.",
      ] },
      { kind: "h", text: "For agents" },
      { kind: "ul", items: [
        "**`machine_status`** gives an agent the Mac's memory pressure, swap and load before a build, a full test suite or a simulator boot, with advice on how many test workers to use.",
      ] },
      { kind: "h", text: "Fixes" },
      { kind: "ul", items: [
        "**Checking which models an agent can run no longer leaves its helpers running** afterwards.",
      ] },
    ],
  },
  {
    slug: "v2-6-1",
    title: "Realm v2.6.1",
    date: "2026-10-28",
    version: "v2.6.1",
    area: "Release",
    summary:
      "Watch a session's simulators and machines live from your iPhone, read a session on the phone like a chat, and the Memory page names more of Claude's projects.",
    body: [
      { kind: "h", text: "Realm on your iPhone" },
      { kind: "p", text: "The Mac side of these is in this release; the iPhone side arrives in the next TestFlight build." },
      { kind: "ul", items: [
        "**Watch a session's screens from your phone.** A Screens button in the session shows the simulators and machines its space has open, live at about a frame a second, with Pause and Share. A Mac app's own windows aren't shown on the phone yet. On a Mac older than 2.6.1, the button stays hidden.",
        "**Reading a session on the phone is calmer.** Rows stay inside the screen, even next to a long tool name. A tool's row shows a glyph for its kind. Reads of several files group into one row, and files go by their names, not full paths. A live line at the foot replaces the floating \"Working\" pill.",
      ] },
      { kind: "h", text: "Fixes" },
      { kind: "ul", items: [
        "**The Memory page names more of Claude's projects.** A Claude project whose folder has an underscore, a dot or a space in its path now shows that folder, not Claude's encoded name.",
      ] },
    ],
  },
  {
    slug: "v2-6-0",
    title: "Realm v2.6.0",
    date: "2026-10-28",
    version: "v2.6.0",
    area: "Release",
    summary:
      "Realm keeps your agents' memory itself, on by default, so every engine (Claude, Codex, Cursor, Gemini) reads and adds to the same memory, and Documents keeps your place in every file across tab, session and space switches.",
    body: [
      { kind: "h", text: "Memory that doesn't depend on the model" },
      { kind: "ul", items: [
        "**Realm keeps your memory, on by default.** Every profile now has a memory repo, made the first time Realm starts unless you detached yours, and each space keeps its own folder in it.",
        "**Claude's memory lands in Realm.** Claude sessions save what they learn straight into their space's folder, not `~/.claude`, and Realm commits it as each turn ends.",
        "**What Claude already remembered comes with it.** Realm brings each project's memory in from `~/.claude/projects` to the space that works there, and keeps bringing in what Claude saves outside Realm. A project no space works in waits on the Memory page with a choice of where it goes.",
        "**Every agent reads it.** Codex, Cursor, Gemini and the other agents get the same memory Claude does. Cursor and the other ACP agents get it at the top of their first message, and it never shows in your transcript.",
        "**Less of your context, more of your cache.** The memory a session carries is capped at 28,000 characters (it was 150,000), with its own space's first. It stays the same across a session's restarts, so the prompt cache keeps hitting. `memory_search` ranks what it finds and puts the current space's facts first.",
        "**Realm learns from your sessions.** When a session goes quiet, Realm notes what is worth remembering, whichever agent ran it. About once a week it tidies each profile's memory, as one commit you can undo. \"Learn from sessions\" on the profile's Memory page turns it off.",
        "**No cheaper models behind your back.** Titles, recaps and memory learning now run on the same frontier model as your sessions.",
      ] },
      { kind: "h", text: "Documents keeps your place" },
      { kind: "ul", items: [
        "**Study guides come back as you left them.** Switching tab, session or space no longer resets a guide: answers, checked quizzes, steps, flashcards, open sections and scroll all return. A course's own progress survives a relaunch.",
        "**Every kind of file keeps its place:** Markdown in Source or Rich, code, sheets, PDFs and video, with your caret.",
        "**Your typing is safe.** Unsaved typing is kept across a switch. Documents never writes over a PDF or video, and never brings back a file deleted on disk unless you choose Keep mine.",
      ] },
    ],
  },
  {
    slug: "v2-5-1",
    title: "Realm v2.5.1",
    date: "2026-10-27",
    version: "v2.5.1",
    area: "Release",
    summary:
      "Clicks in the sidebar work again on Electron 45, updates finish and reconnect instead of leaving the old server running, and Realm on Windows starts its server.",
    body: [
      { kind: "h", text: "Fixes" },
      { kind: "ul", items: [
        "**Clicks in the sidebar work again.** Since 2.5.0, a real click on Settings' pages, Back, the search field, the profile header, Activity, a session's row or New space could do nothing, because Chromium 156 made the window's drag areas reach every element inside them. Only the strips meant for dragging drag the window now, and a window in full screen has none at all.",
        "**Updates finish.** Restart and update now stops Realm's server before the new version replaces the app, and a relaunch that finds an old or stuck server replaces it instead of showing \"Connection lost — reconnecting…\" forever. Quit Realm & stop agents waits until nothing is left running, so a fresh download can replace the app. If an update can't install, Realm reopens and says so.",
        "**Realm on Windows starts.** The installer now carries a server that can find its own packages; no Windows release before this one could start its server once installed. Installing over 2.3, 2.4 or 2.5 works, and the installer is half the size.",
      ] },
    ],
  },
  {
    slug: "v2-5-0",
    title: "Realm v2.5.0",
    date: "2026-10-24",
    version: "v2.5.0",
    area: "Release",
    summary:
      "Realm is open source under the MIT License and builds without any private registry; a `realm` command line in every app drives Realm headless and from scripts; a Realm on another machine with access tokens, Tailscale and a service; phones that pair from a terminal and a production relay; Realm for iPhone's new Home and composer; a folding sub-agent report; Electron 45; and a Linux AppImage that opens in about three seconds.",
    body: [
      { kind: "h", text: "Open source" },
      { kind: "ul", items: [
        "**Realm is MIT-licensed.** The code is yours to read, build, change and ship. A few bundled parts keep their own licenses; THIRD-PARTY-NOTICES.md lists them.",
        "**Anyone can build it.** `pnpm install && pnpm build` no longer needs the Hugeicons Pro registry: without it, Realm draws Hugeicons' free pack, which has every icon Realm uses, drawn the same.",
      ] },
      { kind: "h", text: "Run Realm anywhere" },
      { kind: "ul", items: [
        "**A `realm` command line.** Every Realm app now carries `realm` (in `Resources/bin`): serve Realm without a window, open a repository, give each task a worktree of its own, run a command in each, wait, read logs and kill one, with `--json` for scripts. A command you start shows in the sidebar as a terminal, and the worktree it makes is one you can review.",
        "**A Realm on another machine.** `realm serve --listen` takes clients from other machines over TLS, behind Tailscale (`--tailscale`) or through an SSH tunnel, with access tokens you make and revoke (`realm token`). Save it once (`realm remote add`), then aim any command at it with `--server`. `realm service install` keeps it running as a systemd or launchd service.",
        "**Pair a phone from a terminal.** `realm pair` shows the pairing code in the terminal, so Realm for iPhone works with a headless server too, on Linux included.",
      ] },
      { kind: "h", text: "Realm for iPhone" },
      { kind: "ul", items: [
        "**Home, one profile at a time.** Profiles in the title, your sessions listed your way, Pinned, and a compose button for a new session with its space, agent, model and mode.",
        "**A new composer.** Photos, camera and files on +, the model and mode chips, and Stop in the send button.",
        "**More of the Mac on the phone.** Pin, rename and archive; the Mac's queue (Send now, Edit, Remove); sub-agents; Usage; Review; Scheduled.",
        "**Read on the phone means read on the Mac.** Home also stops listing the sub-agent and team runs the Mac's sidebar hides, the largest text sizes no longer cut or cover anything, and menus are drawn in ink.",
        "**A production relay.** Released Macs pair through Realm's production relay. Phones paired on the old one follow their Mac there on their own, with nothing to pair again.",
      ] },
      { kind: "h", text: "Sessions" },
      { kind: "ul", items: [
        "**\"What it reported\" folds away,** and keeps its first line when closed. A sub-agent's brief is drawn as the parts its lead wrote — where it works, what to read first, what to build — as readable text.",
        "**A new session made in the Activity view comes into view,** however far down the list was scrolled.",
        "**A calmer loader** for an image or video being made: the picture's own size, its glyph, one slow ring.",
        "**Skills keep your login.** On a machine whose Claude login lives in `~/.claude/settings.json` (an `apiKeyHelper` and an `env` block), sessions in a space with skills no longer answer \"Not logged in\". Thanks to Abdulrahman Sadiq (#209).",
      ] },
      { kind: "h", text: "Documents" },
      { kind: "ul", items: [
        "**Show in Finder** from the Documents pane: the open document, or the space's folder.",
      ] },
      { kind: "h", text: "Under the hood" },
      { kind: "ul", items: [
        "**Electron 45, Chromium 156.** Squircle corners are now drawn by the engine itself, and the browser pane's user agent says Chrome 156.",
        "**Linux opens in about 3 seconds.** The AppImage runs on AppImage's static runtime (no libfuse2 needed) and is 150 MB smaller; the deb is 100 MB smaller.",
      ] },
    ],
  },
  {
    slug: "v2-4-0",
    title: "Realm v2.4.0",
    date: "2026-10-19",
    version: "v2.4.0",
    area: "Release",
    summary:
      "A team you message like a chat, one teammate to a thread, a redesigned Review with Undo, teammates you add to any session from the prompter, what changed in plain words, sessions shared as one web page, Full access from any mode, Sign in with Google in the browser, and a Realm that comes back after its server crashes.",
    body: [
      { kind: "h", text: "Teams" },
      { kind: "ul", items: [
        "**A team is a messenger.** Each teammate is a chat with its Realmite. Its runs, drafts, handoffs, questions, scheduled runs and budget stops are all in one thread, with a prompter to message it. A message answers the question it's waiting on, or carries on its last session.",
        "**Review, redesigned.** An inbox in plain words (\"Email to dana@acme.com\"), and each draft shown as the thing itself: a post with its slides, an email with its subject, a document as a page, a diff, a stack of files. The role's \"why I made this\" sits above it, and the decision bar says exactly what Approve will do. Send back and Reject open in place.",
        "**Undo an approval.** Approving in Review or in a teammate's chat leaves a toast with Undo, which puts the draft back in Waiting for you until something has left Realm.",
        "Review no longer contradicts itself about drafts Realm doesn't send, and a role that calls a tool that doesn't exist is told so before anyone is asked to approve it.",
      ] },
      { kind: "h", text: "Sessions" },
      { kind: "ul", items: [
        "**Add a teammate from (+).** Bring another agent into any session to help, with a brief, in the same folder or its own worktree. The session's agent is told it joined, an @mention sends it a message, and stopping your turn leaves the teammates you added running.",
        "**The agents at work sit over the prompter.** One row shows every agent in the session, teammates and sub-agents alike, each with its own mark and state. It replaces the strip under the transcript and the count in the session bar.",
        "**What changed, in plain words.** The branch and line counts over the prompter became a pill, \"Changed 3 files\" or \"Added 2 images\", that opens a review grouped by kind: pictures before and after, documents rendered, code as diffs. The branch and counts live inside it.",
        "**Share a session as a web page.** ⋯ ▸ Share as web page… (or `/share`) saves one HTML file that reads well on a phone or a desktop, in light or dark, fetches nothing, and hides tokens and your home folder.",
        "**Full access from any mode.** A Claude session switches to Full access mid-session, whatever mode it started in.",
      ] },
      { kind: "h", text: "Look and feel" },
      { kind: "ul", items: [
        "**Cards without borders, on true squircles.** Every card has a continuous corner and no outline; its fill and a soft shadow give it depth. The theme picker's tiles match.",
        "**Chrome doesn't select.** Headers, labels, chips and status lines no longer highlight. Messages, code, diffs and documents still do, and so does the text of a toast.",
        "**Lighter shadows** under the prompter and its files, and a sub-agent's \"What it reported\" card is big enough to read.",
        "**Pinned sessions show their space's icon** instead of the model's.",
      ] },
      { kind: "h", text: "Browser and documents" },
      { kind: "ul", items: [
        "**Sign in with Google works.** Sign-in popups open as real windows, so the page that opened one gets the answer and the popup closes itself.",
        "**PDF arrows step one page at a time**, on slide decks and right to the last page.",
      ] },
      { kind: "h", text: "Reliability" },
      { kind: "ul", items: [
        "**Realm comes back after its server crashes.** Windows reconnect on their own, keeping drafts and panes. If the server won't come back, the banner offers to restart it. A paired iPhone finds its Mac again too.",
        "**Saved passwords are never thrown away.** `secrets.json` is written all at once; an unreadable one is kept aside and Settings ▸ Passwords says where. A Keychain that refuses access leaves the file alone and offers Try again.",
        "**More than thirty bugs fixed.** Among them: scheduled tasks firing every minute through the hour that repeats when the clocks go back; a restore deleting gitignored files like `.env`; a failed send wiping what you typed; a lead's running sub-agents vanishing from its list; Restart to update stopping every agent; the monthly budget alert never firing; Settings ▸ Import freezing Realm while it read your agents' history; and ⇧⏎ on a permission card not allowing always.",
        "Finished one-time tasks can be renamed, and on the day the clocks go forward a daily 2:30 task runs at 3:00 instead of being skipped.",
      ] },
      { kind: "h", text: "Realm for iPhone" },
      { kind: "ul", items: [
        "**Pair an iPhone in Settings ▸ Devices.** The phone reaches your Mac through Realm's relay, encrypted end to end, shows Needs you by the sidebar's own rule, and gets notifications. In TestFlight for now.",
      ] },
      { kind: "h", text: "Docs" },
      { kind: "ul", items: [
        "**Docs on realm.computer**, and an architecture map in `docs/architecture`: the whole system, how each feature works, and a poster you can pan and zoom.",
      ] },
    ],
  },
  {
    slug: "v2-3-0",
    title: "Realm v2.3.0",
    date: "2026-10-14",
    version: "v2.3.0",
    area: "Release",
    summary:
      "Text files that read like the documents pane, files with their own logos, a real video player, sub-agents beside the session, password autofill that agents use without seeing the password, a Worktrees tab, GitHub's MCP server connecting, Laya on by default, and Linux and Windows previews.",
    body: [
      { kind: "h", text: "Files, documents and video" },
      { kind: "ul", items: [
        "**Text files read like the documents pane.** Opening a text file from Library, an attachment or the documents list shows Markdown rendered and code highlighted with line numbers, readable in light and dark, instead of a grey picture of the page.",
        "**Files wear their own logos.** A `.ts` file is TypeScript's blue mark, a `package.json` is npm's, across Library, the documents list, session file rows and the prompter, from the Material Icon Theme set.",
        "**Code scrolls sideways.** Long lines in the documents pane scroll horizontally with the line numbers held in place; wide code blocks in Markdown scroll on their own.",
        "**A redesigned prompter tray.** Attached files and folders are cards with their icon, name and size; pictures stay thumbnails.",
        "**A real video player.** Videos play in Realm's own player wherever they open, with a scrubber that shows the time under the pointer, speed, loop, picture in picture, full screen, J/K/L and frame stepping, and it remembers where you stopped. A format Chromium can't play offers a playable copy when ffmpeg is installed.",
        "**Files an agent makes anywhere open.** A file written to `/tmp`, your Downloads or a path relative to the session opens, previews and shows in Finder, read-only outside the space. Agents can reveal a file in Finder themselves.",
      ] },
      { kind: "h", text: "Agents" },
      { kind: "ul", items: [
        "**Sub-agents open beside the session.** Clicking a sub-agent opens a redesigned viewer in the side panel instead of a sheet over your session: its live transcript, its state, its result pinned when it finishes, and its requests answerable right there.",
        "**Agents know everything Realm can do.** Every agent, Cursor and Gemini included, is told about every Realm tool and when to reach for it, and can ask Realm for the live list of what's switched on, connected and signed in, so it finishes more on its own.",
        "**MCP calls show their app.** A Gmail search shows Gmail's mark, a Linear issue Linear's, and Realm's own tools show the pane they drive.",
      ] },
      { kind: "h", text: "Passwords" },
      { kind: "ul", items: [
        "**Autofill passwords in the browser.** Import your Passwords app export (or Chrome's, 1Password's, Bitwarden's), use the login keychain, or let Realm save a password after you sign in. Click an empty sign-in field for the site's passwords, and Touch ID fills them.",
        "**Agents sign in without seeing the password.** An agent asks to fill a saved password; you approve it, or allow it for that site, and the password never reaches the model or the transcript.",
        "**Settings ▸ Passwords** searches, shows, copies, edits and imports them.",
      ] },
      { kind: "h", text: "Spaces, worktrees and Review" },
      { kind: "ul", items: [
        "**Right-click a space** for the same menu its ⋯ opens. The prompter shows the space's own icon.",
        "**A Worktrees tab** lists every checkout with its branch, changes, ahead and behind, and last activity. A new worktree starts from the branch you pick, and removing one says what goes and can keep its branch.",
        "**Review can reject or close.** Reject sends your reason back to the role; Close works after you approve too, and takes back anything not sent yet.",
      ] },
      { kind: "h", text: "Connections" },
      { kind: "ul", items: [
        "**GitHub's MCP server connects.** Connect uses your GitHub CLI sign-in, a device code, or a pasted token, instead of asking for an app's client id and secret.",
      ] },
      { kind: "h", text: "Laya and everywhere else" },
      { kind: "ul", items: [
        "**Laya is on by default.** It installs itself once Realm is idle on Apple silicon with room to spare, and runs in Shadow. Turning it off keeps it off.",
        "**An on switch stays blue under the pointer**, and the Realm mark shimmers while a page loads.",
        "**Linux and Windows previews.** Realm's core (sessions, terminals, the browser, documents, connections) runs on Linux and Windows. These builds are unsigned and don't update themselves yet; Mac-only features are hidden there.",
      ] },
    ],
  },
  {
    slug: "v2-2-0",
    title: "Realm v2.2.0",
    date: "2026-10-13",
    version: "v2.2.0",
    area: "Release",
    summary:
      "What's new after every update, scheduled tasks and team roles in Full access, agents that close their own reviews, Mac permissions in one click, and long pages that no longer hide their controls from agents.",
    body: [
      { kind: "ul", items: [
        "**What's new, after every update.** The first window after an update shows that version's notes, and the gift button above your profile shows them again any time.",
        "**Scheduled tasks and team roles run in Full access.** Nobody is there to answer a permission prompt when they fire, so they no longer stop at one. A team's own rules still ask and refuse for its roles, and Cursor's prompts are answered for them too.",
        "**Agents can close their own reviews.** A draft that was replaced, done another way or withdrawn leaves Needs you without you clearing it by hand.",
        "**Mac permissions in one click, and they stay.** Settings ▸ Computer use asks for each grant and opens the right pane, turns the row Granted when you switch it on, and repairs a grant an earlier build held that macOS stopped honouring.",
        "**Long pages no longer hide their controls from agents.** Reading Realm's window, a web page or a Mac app now lists what's on screen and any form first, and an agent can page through the rest, search it, or read one region.",
      ] },
    ],
  },
  {
    slug: "v2-1-0",
    title: "Realm v2.1.0",
    date: "2026-10-12",
    version: "v2.1.0",
    area: "Release",
    summary:
      "Teams for a space, a Realmite for every role, long sessions that open in a fifth of a second, a sixth of the CPU while an agent works, and overscroll that carries past the edge the way macOS does.",
    body: [
      { kind: "h", text: "Teams" },
      { kind: "p", text: "**A space can have a team.** Make team gives a space roles, each with its own Realmite, from seven templates or a custom teammate. Run a role now or on a schedule, and its work waits in Review for you to approve or send back. Teams can hand work to each other, mention one another, carry goals and budgets, and keep their own vault. Posting outside Realm waits for your approval, and the space's policies (what never happens, what asks first) bind every session in it, yours included. No agent can change a policy." },
      { kind: "h", text: "Sessions" },
      { kind: "ul", items: [
        "**Unread sessions** show a bold title and a blue dot, and the sidebar keeps the most recently active spaces and sessions at the top without moving the one you have selected.",
        "**Queued messages** sit in a tray above the prompter, where each one can be edited or removed.",
        "**Sub-agents** show as a strip in the transcript while they run, open in your session's mode, and get their own Agents tab.",
        "**Activity cards** are redesigned, and the Usage page is rebuilt around what each agent actually reports.",
        "**⌘\\** opens a split with a new session, and a new session uses the model you last sent with.",
        "A **Sessions page** lists every session in a space, and a **PDF viewer** opens PDFs in Documents.",
      ] },
      { kind: "h", text: "Everywhere else" },
      { kind: "ul", items: [
        "**Open in Realm Browser** on any link's right-click menu, and a setting for where links open.",
        "**Light mode** has the depth dark mode has, and your theme and Easter eggs now survive an update.",
        "**A new flat icon**, with a one-colour mark in the menu bar, and eight others to put on the Dock.",
        "**The sign-in vault** can unlock with Touch ID, Touch ID or password, once per session, or without asking.",
      ] },
      { kind: "h", text: "Faster and lighter" },
      { kind: "ul", items: [
        "**Opening a long session** loads its newest part first: the largest session we measured opens in 0.2 s instead of 2–2.6 s, and older turns load as you scroll up.",
        "**While an agent works** Realm uses about a sixth of the CPU it did, and a window nobody has touched for half a minute goes quiet.",
        "**Typing** no longer restyles the whole sidebar on every key, and the cursor settles after a few beats.",
        "**Startup** loads about a third of the code it did; Settings, terminals, maths and code highlighting load when first needed.",
        "**Session history is stored compressed.** This makes 2.1.0 a one-way upgrade: an older Realm cannot read history written by this one.",
        "**Idle agents** are stopped after 30 minutes and pick their conversation back up on your next message.",
      ] },
      { kind: "h", text: "Scrolling" },
      { kind: "p", text: "**Overscroll feels like macOS.** A flick that reaches the end of a list carries past it at its own speed, stretches, and springs back, instead of stopping dead. Scroll bar tracks are gone, and the sidebar scrolls smoothly." },
    ],
  },
  {
    slug: "v2-0-0",
    title: "Realm v2.0.0",
    date: "2026-10-06",
    version: "v2.0.0",
    area: "Release",
    summary:
      "Every space in one sidebar, as many panes as fit next to one side panel, a model picker with effort and fast mode built in, one card for every agent's questions, and pull requests reviewed inside Realm. This was supposed to be 1.6, and it grew.",
    body: [
      { kind: "p", text: "This release was going to be 1.6. Before it shipped, it turned into a redesign of the prompter, the model picker, the transcript and the window around them, so it's 2.0. Everything 1.6 was supposed to bring is in here too." },
      { kind: "ul", items: [
        "**Every space is in the sidebar at once**, each in its own section, under Needs you: every session waiting on a permission or a question, from every space and profile, and you can answer from the row.",
        "**The window is one view**: as many panes as there's room for, from any space, next to one full-height side panel where anything an agent opens shows up as a tab.",
        "**The model picker is one short list**, with the effort level and fast mode at the bottom. The track lights up at XHigh and Max.",
        "**Every agent's questions come on one card**, and a reply can include a chart, a diagram or a comparison.",
        "**A session can hand work to other models**, either when you ask in words or from its Agents tab.",
        "**Pull requests are read and reviewed in Realm**, through your own `gh`, and nothing reaches GitHub until you submit.",
        "**Scheduled tasks have their own page**, and every run is a real session.",
        "**The Library sorts by kind and takes your own files**, and Memory saves itself.",
        "**Realm has a new mark**: a cube lying on its side with a lit doorway in its dark wall.",
        "The Agents page and the Notifications page are gone. Code review took the Notifications page's spot on the rail.",
      ] },
      { kind: "h", text: "Working with an agent" },
      { kind: "p", text: "**The prompter is quieter, and every chip in it has the same shape.** What you type is set one size up from the text around it, since that's what the card is for. A picked element, a link, a skill and a command like `/goal` are each a rounded pill in its own tone, with an icon and a name. Hover over one and the icon turns into the chip's ×. The permission control is a shield and a word. Ask each time is the plain shield, Accept edits has a tick, and Full access has a warning mark in red. The + opens a menu that Realm draws itself instead of a macOS one, because its rows say what they do: Add, Mode, and Connectors." },
      { kind: "p", text: "**@ can name anything the agent can use.** It's one list: the files in the session's checkout, the Library, skills, the apps on this Mac, and @Mac, which drives Calendar, Reminders, Contacts and the Mac's other apps. A file you mention goes to the agent the same way an attached file does. An app you mention gets computer use for that app, in that session, and nothing more. Its first action still asks, the session's mode still applies, and none of it lasts past the session." },
      { kind: "p", text: "**Point at part of Realm and the agent gets it.** Select in Realm (in the + menu, or ⌘⇧C) does for the app what the browser pane's picker does for a web page. Click a part and it drops into the prompter as a chip with a picture of it attached. The chip is written for an agent working on Realm itself: what the part is and what it says, the component that draws it, and a selector built from the app's own class names." },
      { kind: "p", text: "**The model picker is one short list, with effort and fast mode at the bottom.** The chip tells you who will answer: the harness's mark, the model, its effort, and a bolt when fast mode is on. Open it and you get one compact list, grouped by the harness that runs each model, with a search box at the top. Below the list is what the highlighted model is good for, its context size and its price. At the bottom is the effort card: the level by name, a track with a dot for each level that model supports, a reset once you've moved it, and the bolt." },
      { kind: "figure", image: modelPicker, alt: "The model picker open under its chip: Claude's models with Opus 5.5 ticked and its row showing the harnesses that run it, Codex's below, a strip naming what Opus 5.5 is for, its context and its price, and the effort card at Max with the track lit and the fast-mode bolt on.", caption: "Opus 5.5 picked, what it's for and what it costs under the list, and the effort track at Max (lit) with fast mode on." },
      { kind: "p", text: "The effort level now actually reaches the agent: on every Codex turn, mid-session for Claude, and through an ACP agent's own thought level where it has one. Fast mode set before a session's first message really does run fast now. Until this release it never reached Claude at all. Picking a model no longer closes the picker, so you can set its level and fast mode in the same visit. At XHigh or Max the track lights up the way this site draws light, with streams running into a white core at the knob, hotter at Max." },
      { kind: "p", text: "**A session can hand work to other models.** Ask in words (\"have GPT-6 Luna build this\") and the session's agent starts a sub-agent on that model. Models are found by name, whichever harness runs them. Or open the session's Agents tab. It lists the session's sub-agents with each one's model, its task, where it stands and its report, and under them is Build with, where you pick models and say what to build. That sends a normal message in your name, so the session's agent still splits up the work, waits for the reports and tells you what each one did, right next to your ask. In the transcript each sub-agent gets a quiet line of its own, like \"Subagent finished · Write the tests\", instead of being folded into a \"Worked for 8s\"." },
      { kind: "figure", image: subAgents, alt: "The Agents tab's two sub-agents: GPT-6 Luna on Codex, needing you to allow Bash, and Claude Fable 5.1 on Claude, done, with its report.", caption: "Two sub-agents on two harnesses. One stopped on a permission, the other finished with its report." },
      { kind: "p", text: "**Every agent's questions come on one card.** A question looks the same no matter which agent or server asks it, and it says who's asking first (\"Codex asks\", \"Linear's MCP server asks\") because the same question means something different from each of them. The ways to answer are Realm's, not the asker's: options, with pictures as tiles; several at once; text, masked when it's a secret; a model for each step of a plan, from the catalog; a file, a branch, a date or a time. Press 1 to 9 to pick an option, Return for the highlighted row, and Escape to skip. Codex's questions used to never show up at all. They reach the card now, and Gemini, Cursor, the other ACP agents and a Connection's MCP server in the middle of a call can ask too." },
      { kind: "figure", image: questionCard, alt: "A question card headed Claude asks, Design: which look the settings page should take, with three pictures as numbered options (Calm, Bold and Dense) and keys to navigate, select and skip.", caption: "The options are pictures from the space's own folder, drawn by Realm. Press 1 to 3 to pick one." },
      { kind: "p", text: "**The transcript says when each turn happened and what it changed.** A finished turn is dated: a clock time today, then Yesterday 7:38 PM, then the date. It used to show a bare time that looked the same a minute later or a week later. A turn that failed says Failed after 4s. When the agent names a file that's really in its checkout, the name becomes a link that opens next to the session at the line it named. A turn that changed files ends with an Edited 3 files card, listing each file with its line counts from git at the moment the turn settled. Review opens that turn's diff in the side panel, and Undo shows up only when a checkpoint can take back exactly that turn and nothing after it." },
      { kind: "figure", image: editedFiles, alt: "The end of a turn: the answer with its file names as links, then a card reading Edited 2 files, +20 −3, listing web/lib/orgs.ts and auto-compact.ts with their counts, beside Undo and Review.", caption: "A turn's card: the two files it edited, with the counts git measured when the turn settled, plus Review and Undo." },
      { kind: "p", text: "**A track down the edge of every transcript, and turns you can keep.** A session pane has a tick down its left edge for each prompt, placed where that prompt sits in the log, with a dot on any turn that changed files. Hover over a tick and a card shows what was asked, how the answer started, when it happened and what the turn edited. Click and you jump there. The bookmark in the card's corner (or S on the track) saves the turn, ⌥↑ and ⌥↓ step between saved turns, and Library ▸ Saved lists every saved turn in the profile." },
      { kind: "figure", image: track, alt: "The ticks down a session pane's left edge, and the card for the last one: the prompt, the start of its answer, the time and Edited 2 files, with a bookmark in its corner.", caption: "The card for a tick: what was asked, how the answer began, when, and what the turn edited." },
      { kind: "p", text: "**A reply can include a chart, a diagram or a comparison.** An agent can write a Mermaid diagram, a `realm-chart` (columns, bars, lines or a sparkline) or a `realm-compare` of up to six options as a fenced code block. Once the block closes, the transcript draws it in Realm's own palette, with the values one click away and the source one more. If the body doesn't parse, it stays code and tells you why. Nothing in a block fetches anything, and in a narrow column a comparison turns into one card per option." },
      { kind: "figure", image: chart, alt: "A stacked column chart titled Renderer bundle by release, in kilobytes, with app code and libraries for ten releases from 1.0 to 2.0 b3, each column labelled with its total.", caption: "A `realm-chart` an agent wrote, drawn in Realm's palette once the block closed." },
      { kind: "p", text: "**A Connection can show its own views, and they only act when you click.** If an MCP server ships views, as the MCP Apps extension describes them, Realm draws them under the tool call that made one or as a tab next to the session. Each one sits in a sandboxed frame on its own origin. Anything a view asks to do (run one of its server's tools, write a message for the agent, open a page) waits on a card that Realm draws outside the frame, where the view can't reach it or fake it, and only your click answers." },
      { kind: "h", text: "The window" },
      { kind: "p", text: "**Every space is in the sidebar at once.** A space used to be a room. You stood in one, the sidebar listed what was in it, and an agent waiting in another space was a badge on a strip and a few clicks away. Now each space in the profile is a section of one list, under a Spaces caption, with its name in its colour, a count of what's waiting and working, and its sessions, the ones that need you first. A section folds and remembers that it's folded, its + starts a session there, and its ⋯ gets you to the space's folder, connections, memory and settings. Pinned collects the pins from every space, and the activity button lists the same sessions by when they last moved. Since you no longer go anywhere to be in a space, a session's bar says where it works, Space › Session, in the space's colour." },
      { kind: "figure", image: sidebar, alt: "The sidebar: Needs you lists two questions and a sub-agent's permission, one of them from the Client work profile, above the Spaces caption, and under it the Realm, Dashboard, Site and School spaces, each with its tally and its sessions.", caption: "Needs you across every space: two questions (one from another profile) and a sub-agent's permission, then each space with what's waiting and working in it." },
      { kind: "p", text: "**The window shows one view instead of a layout per space.** Make as many panes as you want, split right or down and nested however you split them, with sessions from any space. Moving between them loads nothing, because every space is already loaded. The only limit is room. A pane is never drawn narrower than 280 points or shorter than 300, the smallest a session's prompter and transcript work at, so when another pane would go below that, Split right and Split down are turned off and tell you what would make room. A session is only on screen once. ⌘-click a session to open it next to the one you're in, and ⌘\\ and ⌘⇧\\ split. Named splits went away with the rooms. The view, and where the keyboard was in it, survive a relaunch." },
      { kind: "p", text: "**What an agent opens shows up as a tab in the side panel.** A browser, a device, a document or a terminal that an agent opens becomes a tab in the one side panel at the right edge of the window. It used to open as a new column next to whatever had focus, which is how a fan-out of six agents once filled a window with eight columns too narrow to read. The panel is the full height of the window and takes half the room to the right of the sidebar until you drag its edge, and it narrows before any pane drops below its minimum. Its strip holds the tabs of every session on screen, grouped by session in the order you read the panes. Every browser tab stays live behind the one that's showing, and the + after the tabs opens a blank tab listing the session's tools: Documents, Terminal, Agents, Simulator and Machine." },
      { kind: "figure", image: splits, alt: "Two session panes side by side, from the Dashboard and Realm spaces, with the sidebar folded away, and the side panel at the right holding both sessions' tabs with the lead's Agents tab in front.", caption: "Two sessions from two spaces, and one side panel holding both sessions' tabs, with a hairline between each session's group." },
      { kind: "p", text: "**A rail holds the app's pages, and Home takes you back to work.** Library, Connections, Scheduled tasks and Code review are a narrow column of icons at the edge of the window, under Home, and the column stays when ⌘B folds the sidebar away. Home isn't a page. It puts away whatever page is up and lands on the session that was in front, so it's never lit and never shows a count. At the bottom of the rail are the Stop button for a Laya recording while one runs, a disc when a newer Realm is out, and your avatar. A page with its own column (Settings, the Library, Scheduled tasks, Code review) puts that column where the sidebar is instead of drawing a second sidebar next to the first. It's headed by the page's name, and every column's first row sits at the same height, so going from Home to a page doesn't shift anything." },
      { kind: "p", text: "**Everything that needs you is in one list, and you can answer from it.** Needs you, at the top of the sidebar, collects every session waiting on a permission or a question (longest wait first, then failures you haven't read) from every space and every profile. It only shows up while something is waiting. A waiting row unfolds that session's own card: Allow, Allow always or Deny, or the question and its fields. These are the same cards the transcript shows, so answering in one place clears it everywhere." },
      { kind: "p", text: "**A session's bar is about the session, and sessions don't have a close button.** The bar used to carry seven icons for the tools a session can open next to itself. Now it shows where the session is and its name, how many agents it has working, its status, one button for what it made, and its menu. You leave a session from the sidebar, the same way you got to it, and ⌘W closes whatever the keyboard is in: a tab leaves the side panel, and a pane leaves its split." },
      { kind: "p", text: "**New space asks what the space is for, then drops you into it.** The sheet starts with the name, with the space's icon next to it (a symbol, an emoji, a generated one or one you upload) and its colours underneath. Then one card holds the rest: a folder, the profile, and the memory every session there reads before it starts. Create starts a session in the new space with the keyboard already in its prompter, and if something fails, everything you typed is still there." },
      { kind: "p", text: "**First run gets you to a signed-in agent without a terminal.** It used to be thirteen identical radio rows next to a form, and a row that said \"Not installed\" or \"Signed out\" handed a newcomer a problem with no way to solve it. Now it's one page. Choose your agent shows Claude and Codex as cards that do whatever their state needs right there: Install, Sign in with Claude, Sign in with ChatGPT, or a field for the code the sign-in page shows. Then name your space, and press Start. Claude doesn't need an install, since Realm already ships with Claude Code." },
      { kind: "h", text: "Look and feel" },
      { kind: "p", text: "**Notices are toasts now, and tooltips show up right away.** A failed action or a refused file used to put a red bar across the top of the window that stayed until you closed it. Now it's a toast at the bottom of the window. It says what it has to say and leaves, waits while the pointer or the keyboard is on it, and slides along the bottom so it stays clear of a browser pane. Anything that needs a decision (a permission, a sign-in, a server that went away) isn't a toast, and it stays until you answer it. Tooltips are the app's own quiet labels now, and they show up a fifth of a second after the pointer arrives instead of the second and a half the system's took." },
      { kind: "p", text: "**You can pick your cursor.** Settings ▸ Appearance ▸ Cursor sets the caret everywhere you type, including the prompter, every field and the code editor. There are nine shapes and seven animations, plus whether it glides to each new position and whether it uses the accent colour. In 1.5 the prompter's caret couldn't be held still, because it was the platform's. Realm draws it now, exactly where the platform's caret would be. A terminal's cursor can take any of those shapes too, as a separate setting." },
      { kind: "p", text: "**Everything that scrolls fades at its edges, nothing sticks, and everything clickable shows a pointer.** Every list, page, popover, sheet and strip of tabs fades out where there's more to see. The exceptions are things you read to the last character (code, a diff, a command) and the editors. A page's header scrolls away with the page instead of staying pinned on top of it. The pointing hand shows over everything a click does something to, from one rule. That's a deliberate break from the Mac's habit of showing an arrow over controls." },
      { kind: "p", text: "**Realm behaves like a Mac app now, not a web page in a window.** A button darkens when you press it instead of shrinking, and lets go if you drag off it, and dragging across the interface no longer selects it like text. Menus are the system's own, so they can open over a browser pane. Popovers and sheets move on a spring. Lists rubber-band with the trackpad but never with a mouse wheel, and a window that isn't in front greys out its accent. There's a real menu bar whose items show your own keybindings, and ⌘R can't reload the app out from under a running agent anymore." },
      { kind: "p", text: "**Light mode is actually light.** On a Mac set to Dark, Realm's light mode came out a muddy grey. Nothing told macOS that the window had its own appearance, so the material behind it stayed dark and the light background was laid on top. Realm now tells macOS which theme it's in. The light palette also steps the way the dark one does, lets much less of the desktop through, and makes its quiet text dark enough to read." },
      { kind: "p", text: "**Realm has a new mark, a new icon, and eight more for the Dock.** The mark is a cube lying on its side with a lit doorway in its dark wall: a space, and the way into it. The icon wears it in white and greys on a graphite body, using the exact shape macOS gives every app icon, so macOS shows it full size instead of shrinking it onto a grey plate like it did with the last one. Settings ▸ Appearance ▸ App icon has eight alternates drawn the same way (indigo, clay, frost, smoke, sticker, ocean, ember and mint), and your pick goes on the Dock immediately." },
      { kind: "figure", image: appIcons, alt: "Settings, Appearance, App icon: nine icons, each the cube with a lit doorway. Graphite is selected, then Indigo, Clay, Frost, Smoke, Sticker, Ocean, Ember and Mint.", caption: "The standard icon, Graphite, and the eight the Dock can wear instead." },
      { kind: "p", text: "**Text sizes sit on one scale, and icons are drawn at the weight of their text.** Six text sizes had crept into a 2.5px range and were used interchangeably. Now every size is a step on one ladder. Icons come from a rounder set and are drawn heavier at small sizes, the way a Mac draws small symbols, so a 12px icon isn't a hairline next to its label anymore. Labels that were set in spaced-out capitals are sentence case now." },
      { kind: "h", text: "Pages" },
      { kind: "p", text: "**Pull requests are read and reviewed in Realm.** Code review, on the rail, lists your GitHub pull requests through your own `gh`, so Realm holds no GitHub token and sees exactly what gh sees. Its column has Authored by me, Needs my review and Needs my team's review, with any you pin at the top. A pull request opens on its Summary (its description, whether it can merge, who has reviewed it, its checks) and its Changes, side by side or in one column, next to a file tree. Review with runs a reviewer over the diff at the model, level and speed you pick in the prompter's own picker, in read-only mode, and leaves its findings on the page. Each review notes the level it ran at. None of the findings, and none of your line comments, reach GitHub until you press Submit review and pick Comment, Approve or Request changes." },
      { kind: "figure", image: reviewFindings, alt: "A review by Fable 5.1 of the tokenizer pull request: a summary of two risks, then three findings, on src/tokenizer.ts line 14, src/parser.ts line 31, and README.md line 400, which is not in the diff.", caption: "A reviewer's findings, one of them on a line the diff doesn't show. None of it reaches GitHub until Submit review." },
      { kind: "p", text: "**Scheduled tasks have their own page, and every run is a session.** A column holds New task, your upcoming tasks with the model each one runs on, their runs underneath (each new run stays unread until you open it), and some suggestions to start from. Next to it, a run is its real session, with the transcript and a prompter to keep going. The task's card sits at the top right: when it repeats and when it runs next, any run it missed while the Mac was asleep, and Run now, Pause, Edit and Delete. A task can repeat hourly, daily, on weekdays, weekly, monthly or on a cron expression, or run once. A run lands under its task instead of opening a pane next to whatever you were doing." },
      { kind: "figure", image: schedules, alt: "The Scheduled tasks page: a column of three tasks, each with when it runs next and its model, and suggestions under them; beside it a run of Weekly numbers open as its transcript, with charts, and the task's card at the top right.", caption: "Three tasks, each on its own model, and a run open as its own session next to the task's card." },
      { kind: "p", text: "**The Library sorts by kind and takes your own files, and Memory saves itself.** The Library's files have tabs (All, Images, Documents, Code, Data) next to a filter for where a file came from and who made it, a choice of tiles or rows, and a search. Every file is one square tile, and a picture fills its whole tile. Add, or dropping files anywhere on the page, brings your own files in as Realm's own copy. Remove from Library takes one back out, and you can undo it. Memory used to be a text box with a Save button. Now it's the document itself, at reading size, with Write and Preview, and it saves when you pause typing." },
      { kind: "figure", image: library, alt: "The Library's Files page: tabs for All, Images, Documents, Code and Data, a filter, tiles or rows, a search and Add, over square tiles. Pictures fill theirs, other files show their name and icon, and the ones you added are marked Added.", caption: "Tabs by kind, every file a square tile, and the files you brought in marked Added." },
      { kind: "p", text: "**Settings is grouped by what you came for, and you can actually read it.** The pages sit under You, Engines, Browser, Computer and Data, and a search finds any row and opens its page right at that control. Rows are cards now, with labels at reading size and descriptions dark enough to read. The old hints measured 3.5:1 on the dark background. Appearance adds UI and code text sizes that change the type without zooming the layout, a content font for messages and documents, Reduce motion as System, On or Off, and separate translucency for the sidebar and the panes." },
      { kind: "p", text: "**A page about you.** Your avatar at the bottom of the rail opens it. It shows your tokens over all time, your busiest day, the longest an agent has worked on one turn, your current and longest streaks, an activity calendar by day, by week or as a running total, and the models, efforts, skills and tools you use most. If no engine can report a number, it's left off with the reason instead of showing a zero." },
      { kind: "h", text: "Files, browsers, terminals and devices" },
      { kind: "p", text: "**The Documents pane opens on your files.** With nothing open it used to say \"Nothing open yet\" over an empty pane. Now it opens on a home page: what this session has made and been given, then the Library's files, under one search that also finds files in the checkout by name. ⌘P jumps to that search from anywhere. New makes a document, a spreadsheet, a presentation, a LaTeX paper, a study guide or a code file, named with its extension and opened in the code editor." },
      { kind: "p", text: "**One viewer for every file, with the prompter under it.** A picture in a message, a chip in the prompter, a tile in the Library and a session's files all open the same viewer, with the session's prompter docked underneath. A question you ask there becomes a turn in the session the file came from, with the file attached. Mark up lets you draw on a picture, and your next question carries a copy with the marks in its pixels, so the agent sees what you circled instead of reading a description of where." },
      { kind: "p", text: "**A file in Realm does what a file in the Finder does.** In the Library, the Documents pane's home or a session's file list, Space shows a file in Quick Look and Return opens it. You can drag it out into another app as the real file, and its menu has Quick Look and the Share menu." },
      { kind: "p", text: "**A terminal's tab says what's running in it.** A terminal's tab, its pane bar and its dock show the icon of whatever is in the foreground: an agent's own mark in its maker's colour, a tool's icon for node, python, vim and the rest, or the shell's. They name the program before the folder, like \"claude · realm\". Only agents get colour there. Terminals use Realm's own sixteen colours, tuned for each theme, and a powerlevel10k prompt keeps its colours and icons." },
      { kind: "p", text: "**A page that didn't load says so.** Typing localhost:3000 with nothing listening used to leave a blank white pane. Now the pane shows a page instead (\"This site can't be reached\", the reason, what to try, the error code and Reload), and an agent driving the pane gets told the same thing in words, where it used to read an empty page." },
      { kind: "p", text: "**The browser pane has a browser's controls.** Each tab shows its site's own icon. The ⋯ at the end of the toolbar opens Find in page, Print, Zoom, Take a screenshot, downloads, history and Clear browsing data. Device size lays the page out at an iPhone's, an iPad's or a desktop's width, the address field suggests pages you've visited, and Annotate lets you pin several elements on a page, numbered, and send them to the session as one chip." },
      { kind: "p", text: "**Agents get the simulator pane, and hands to use it with.** The simulator tools give an agent the device pane itself. It can list devices, open one next to the session, take a screenshot, read the elements, install, launch and open a URL, and it can tap, swipe, type and press the hardware buttons, on iOS simulators and Android emulators. A walk takes a whole path of labels in one call, like `[\"General\", \"About\"]`, finds each one on the live screen, presses it and reports where it ended up. It stops instead of guessing, and it stops before any step that buys, deletes, sends, signs out or types a secret." },
      { kind: "p", text: "**A real iPhone, over the cable.** A connected iPhone or iPad shows up in the device pane's picker. Pick it and Realm builds a small test runner, signs it with your own Apple Development identity and runs it on the phone. After that, the agents' device tools work on it the same way they do on a simulator, over a live picture. Since a phone is somebody's actual phone, the rules are stricter: its cards ask even under Full access, a locked phone is refused, the side button is never pressed, and every touch is checked under the finger right before it lands." },
      { kind: "p", text: "**Laya, a decision model that runs on your Mac, watches agents work.** Settings ▸ Engines ▸ Laya installs it when you ask. That's about 1 GB of PyTorch and 0.8 GB of weights, on Apple silicon. In Shadow mode it's asked about every step an agent takes in a Mac app, on a device or on a web page, and its answers are logged next to what actually happened. Nothing it says reaches the agent, a permission card or the transcript. Assist mode, where Laya picks the element an agent describes in words, only unlocks for a checkpoint that's right 95% of the time on steps it never trained on. None is yet, so Assist stays locked and tells you how far off it is." },
      { kind: "h", text: "Profiles and sign-ins" },
      { kind: "p", text: "**Profiles keep their sign-ins to themselves.** Every browser pane in every profile used to share one cookie jar, so Work was signed in to whatever Personal was, and an agent in a Work space was offered Personal's saved passwords. Now each profile has its own cookies, saved sign-ins, passkeys and browsing history. When you do want to share, a saved sign-in or passkey has Share with, and you can make, rename, recolour and delete profiles in the app." },
      { kind: "p", text: "**An agent can make a password for a sign-up, and nobody sees it.** When you asked an agent to create an account, it had nowhere to put a password except the chat. Now it can ask Realm to make one. Realm generates it on this Mac, saves it to the profile's sign-ins and types it into the page, after a card that names the site and after Touch ID. The agent never learns the value." },
      { kind: "p", text: "**A profile can have its own window.** The profile switcher, or the command palette, opens a profile in its own window or brings forward the one already showing it, so Work and Personal can sit side by side." },
      { kind: "h", text: "What's gone" },
      { kind: "ul", items: [
        "The Agents page, with its List, Wall and Office, and the Start agents… sheet. What it ranked now shows on each session's own row, under Needs you and on the Dock badge. To put several agents on something, you ask a session, in words or from its Agents tab.",
        "The Notifications page and its bell. Notifications still reach macOS and count on the Dock, the iMessage and Slack relay still sends, and Settings ▸ Notifications still decides what counts. Code review took the page's spot on the rail.",
        "The red bar across the top of the window, replaced by toasts.",
        "The lightbox and the file preview sheet, replaced by the media viewer.",
        "The ⌘P file palette, replaced by the Documents pane's own search.",
        "The close button on a page's bar, replaced by Home, the rail, the sidebar and Escape.",
      ] },
      { kind: "h", text: "Smaller changes and fixes" },
      { kind: "ul", items: [
        "Claude's weekly and five-hour limits read correctly now. Both readings were treated as if they were already a percentage and milliseconds, so an 86% week showed as \"Weekly limit at 1%\", resetting on a day in January 1970.",
        "The question and plan cards are as off-limits to an agent driving the window as the permission card already was, and so are Build with and Implement with…, which start paid work in your name.",
        "A masked answer reaches the agent that asked and nothing else. The log, every window, the Activity record and an exported session keep a placeholder instead.",
        "A space whose folder isn't a git repository just has no worktrees, instead of announcing it in a red bar across the window.",
        "Scrolling a long transcript no longer redraws the whole thing on every frame, and an answer fades in as it streams instead of appearing in chunks.",
        "Realm's own tools can run past Codex's one-minute limit on a tool call.",
        "Send now on a queued message waits for the Claude turn it interrupts to settle, instead of landing inside that turn and getting lost with it.",
        "A sidebar row with news shows the unread ring, which until now could never appear, and opening the session clears it.",
        "Skills in `~/.agents/skills`, `~/.claude/skills`, `~/.codex/skills` and `~/.cursor/skills` are found now. The scan had been looking inside Realm's own folder.",
        "A theme with a hue, like Rosé Pine or Nord, colours the sidebar as well as the panes.",
        "Panes are a little more see-through by default, at 84%. That's the most see-through they can be with body text still passing WCAG AA on every theme, measured over a white desktop and a black one.",
        "`pnpm app:update` signs the build with your Developer ID, so macOS keeps its Accessibility, Screen Recording and Automation permissions from one install to the next.",
      ] },
    ],
  },
  {
    slug: "v1-5-0",
    title: "Realm v1.5.0",
    date: "2026-09-27",
    version: "v1.5.0",
    area: "Release",
    summary:
      "Realm can use itself: an agent can read a terminal as the screen it shows and read Realm's own interface as elements. Plus an Agents page that's a room as well as a list, a cursor with its own controls, and Claude Opus 5.5.",
    body: [
      { kind: "h", text: "Realm can use itself" },
      { kind: "p", text: "A session in a space can now open a terminal pane and read what it's actually showing. It reads the rendered screen, so a full-screen program's redraws come through as what you'd see instead of a stream of escape codes. It can also read Realm's own interface as elements and click around in it." },
      { kind: "p", text: "The terminal tool is on by default and the interface one is off, and that's on purpose. Every harness already has a shell tool, so a terminal that talks back adds something new instead of a second way to run commands. Reaching into the window you're reading is a different kind of thing to hand out." },
      { kind: "p", text: "Signing in is the case that makes all of this worth it. `claude auth login` in a non-interactive shell hangs forever, because nothing on the other end can answer the code it prints. In Realm it runs, and Realm can read the URL, open the consent page, and stop at the one step that grants a lasting capability. That step stays yours unless you say otherwise, per space." },
      { kind: "h", text: "The Agents page is a room, not just a list" },
      { kind: "p", text: "There are three views over the same agents, because \"what is everything doing\" and \"what did that one just say\" are different questions, and a list only answers the second. The wall is tiles with each agent's state on its face. The office is a drawn room with a figure for each agent in a seat, and you can redraw it by typing a sentence at it. The order comes from what actually moved, which is also what the new **Sort spaces by activity** switch uses." },
      { kind: "note", text: "The Agents page was removed again in **v2.0.0**. What it ranked now shows on each session's own row, under Needs you and on the Dock badge." },
      { kind: "h", text: "Two things are called what they are" },
      { kind: "p", text: "The sidebar's catch-all section said \"Space\", which is the name of a container, sitting under \"Open\", which names what the rows are. It says Sessions now. And a pane group is called a split: the strip above the panes, the sidebar's button, the palette's row, the ⌘⇧[ and ⌘⇧] labels and the names new ones get all say so. The strip also stopped crowding the traffic lights." },
      { kind: "h", text: "The cursor gets the controls it should have had" },
      { kind: "p", text: "A terminal's cursor gets a shape (block, bar or underline) as its own setting instead of being tied to whether it blinks, because people ask for both a bar that holds still and a block that pulses. The code editor's caret gets its own blink switch, separate from the terminal's, the same split VS Code makes." },
      { kind: "p", text: "The prompter's caret still can't be set either way. It belongs to the platform, and Chromium has no way to hold it still until `caret-animation` lands. The switch says so, instead of quietly covering only half of what its name promises." },
      { kind: "h", text: "Claude Opus 5.5" },
      { kind: "p", text: "Claude Opus 5.5 is in the model picker. Adding a Claude model is more than adding a row. The bundled CLI has to know the model's id, or the API answers with a 400 and the session quietly runs something else. That rule was written down in three comments and enforced by none of them, and it had already gone wrong once. Now it's a test: every model Realm offers is checked against the binary that will be asked to run it." },
      { kind: "h", text: "Reading and writing" },
      { kind: "ul", items: [
        "Line height is adjustable, as an offset instead of a value. Prose is 1.6, markdown 1.55 and a code block 1.65, and one slider moves all of them from their own starting points. A control that set one number would flatten the differences that let a code block breathe more than a paragraph.",
        "A Quick Look render and a guide reopen where you were reading. A PDF still doesn't, and can't: Chromium renders it in a nested viewer that runs none of our code.",
        "You can quote a passage of an answer back to the agent instead of describing it.",
        "The prompter's pickers show a scrollbar while they're scrolling and hide it the rest of the time.",
      ] },
      { kind: "h", text: "Getting rid of things" },
      { kind: "ul", items: [
        "\"Really delete?\" is optional, in Settings ▸ App ▸ Deleting. It's on unless you turn it off, and a setting that was never touched keeps asking.",
        "Sidebar rows that aren't sessions get their own trash button. Archiving is how a session gets put away when it's done, but a terminal or a documents pane had no way out except a right-click.",
        "Downloads no longer refuse a file because of its extension. What matters is the permission you granted, not whether anyone has heard of `.parquet`.",
      ] },
      { kind: "h", text: "Elsewhere" },
      { kind: "ul", items: [
        "A schedule can name a single moment, like \"in two weeks, open the PR\", instead of being written as a cron expression that fires once in 2031 and gets forgotten.",
        "A signed-out session tells you what to do about it, with the command to run, instead of showing the raw failure. It only says so after checking again, because on macOS the credentials file can't answer \"signed out\" by itself, and a fix offered on a guess is worse than none.",
        "Passkeys work in a browser pane. Electron ships the WebAuthn API without an authenticator behind it, so Realm is the authenticator. The key is stored encrypted and only reaches the page for the one request you approved with Touch ID.",
        "Right-click either arrow in a browser pane to see the pages behind or ahead of it.",
        "⌘⇧N opens Quick Chat and ⌘⇧G makes a split. Both used to be mouse-only.",
        "A profile's spaces moved into that page's rail, next to Skills, Connections and Memory, instead of sitting over the title as a row of chips.",
      ] },
    ],
  },
  {
    slug: "v1-4-1",
    title: "Realm v1.4.1",
    date: "2026-09-21",
    version: "v1.4.1",
    area: "Release",
    summary:
      "A packaging fix for v1.4.0, which could not start, and a release that now boots the server it just packaged before the tag exists.",
    body: [
      { kind: "p", text: "The terminal renderer that v1.4.0 introduced pulls in a CommonJS library, and the server bundler leaves anything declared as a dependency for the runtime to resolve. So the shipped server carried an import Node refuses at load, and died the moment the app spawned it. v1.4.0 was withdrawn; everything in it is in this release." },
      { kind: "h", text: "Nothing caught it, and that is the more interesting half" },
      { kind: "p", text: "The test suite passed, because the test runner resolves that import through its own transform. Type checking passed, because the types were never wrong. The build passed, because compiling a bundle does not run it. The first execution of that line was going to be on someone's machine." },
      { kind: "p", text: "`pnpm release` now boots the server it just packaged, on a scratch home, and requires it to report ready before the version commit and the tag exist. It closes the class rather than the instance: any import that resolves while compiling and explodes while loading now fails the release instead of shipping." }
    ],
  },
  {
    slug: "v1-4-0",
    title: "Realm v1.4.0",
    date: "2026-09-20",
    version: "v1.4.0",
    area: "Release",
    summary:
      "A terminal an agent can read and answer, sign-in as a button rather than a command printed at you, Realm's own interface as a tool, and a space strip that sorts by what is happening.",
    body: [
      { kind: "note", text: "Withdrawn: this build could not start. Everything below it shipped in **v1.4.1**." },
      { kind: "h", text: "Realm can use a terminal" },
      { kind: "p", text: "An agent gets `terminal_open`, `terminal_write`, `terminal_read` and `terminal_wait` over a real terminal pane in the space. The pane shows in the sidebar, and it is yours to take over by typing into it. This is not a second shell tool: every harness already has one, and for running a command and reading its output that one is better. This is for what a non-interactive shell structurally cannot do: a program that keeps a terminal and asks questions. `claude auth login` under `bash -c` hangs, because there is nothing on the other end to answer it." },
      { kind: "p", text: "What made it possible was reading, not access. A terminal's scrollback is a raw tail, and every agent CLI worth signing into draws its login as a full-screen TUI: stripping the escape codes gives you everything the program typed **and untyped**, in order, which reads as gibberish that looks like content. Realm now renders those bytes into the screen a person would be looking at. It does this on demand, per read, so a pty nobody is reading costs what it always did. Soft-wrapped rows come back rejoined, because a sign-in URL is two hundred characters, splits across three rows at any width, and one spliced back together wrong is a failure with nothing on screen to explain it." },
      { kind: "h", text: "Signing an agent in is a button now" },
      { kind: "p", text: "When a CLI is signed out, the card that used to print a command at you offers **Sign in**: Realm opens a terminal, runs that CLI's own login command, reads the URL it prints and opens the consent page in a pane beside it. It stops there. Approving a sign-in grants a durable capability, so that click is yours. Realm's browser tools refuse it, in every permission mode. A space can hand that last step over in Connections ▸ **Finishing sign-ins**, and even then the permission is narrow: the one page Realm opened, from a login it started itself, for five minutes. Off by default." },
      { kind: "h", text: "An agent can be refused a consent screen it is already looking at" },
      { kind: "p", text: "Realm has always refused to navigate an agent to an OAuth authorization page. It turned out that never covered the act the rule exists to prevent: a pane that reached one by a redirect, a link, or your own address bar could be clicked freely, in every mode. Acting on a pane now asks where that pane actually is. This release makes that guard stronger than it was, and the sign-in flow above is the one deliberate, provenanced exception to it." },
      { kind: "h", text: "Realm's own interface, for an agent that needs to see it" },
      { kind: "p", text: "`app_snapshot` reads the window you are looking at as elements; `app_act` clicks, types and scrolls in it. It is for seeing what is on your screen and checking that something really renders. Anything Realm already has a tool or a setting for should go through that instead, since those are direct and a click is a guess about layout. It ships **off**, per space: every other Realm toolset reaches a pane Realm made for it, and this one reaches the window you read and answer questions in." },
      { kind: "p", text: "Two buttons in that window are refused outright, in every mode: the permission card and the permission-mode confirmation. An agent that could press those could approve the request it is blocked on, and no permission model survives that. The surfaces declare themselves in the markup, checked against the live screen at the moment of the click." },
      { kind: "h", text: "You can see it happening" },
      { kind: "p", text: "The accent frame and pointer that mark a browser pane as agent-driven now appear on Realm's own panes too, drawn from one table of numbers both halves read, so the two faces of that signal cannot drift apart. A terminal being typed into wears the frame and a driving dot on its sidebar row." },
      { kind: "h", text: "Sort spaces by activity" },
      { kind: "p", text: "Settings ▸ App ▸ Sidebar orders the space strip by what is happening: a space with a question waiting comes first, then whichever moved most recently. The order you dragged stays untouched underneath, so turning it off puts the strip back exactly as you left it. Dragging is off while it is on, and the page says so: a drop into a spot the next status change would move away from is a drop that did nothing." }
    ],
  },
  {
    slug: "v1-3-0",
    title: "Realm v1.3.0",
    date: "2026-09-12",
    version: "v1.3.0",
    area: "Release",
    summary:
      "A keymap that is a file you own, your own slash commands and a space's scripts, source files in an editor with search across the checkout, a restore that takes the conversation with it, and a macOS sandbox for agents and terminals.",
    body: [
      { kind: "h", text: "The keymap is a file" },
      { kind: "p", text: "`~/Realm/keybindings.json` holds rules of `{key, command, when}`, where `when` is a boolean expression over what the window is doing, like `!overlayOpen && sessionFocus`. The last matching rule wins, which is how a rule you write beats a default Realm ships. Defaults are seeded the first time it is read, and newly shipped ones merge in later unless a rule of yours already claims that command or that key. Everything that prints a shortcut reads the same list the handler reads, so a rebind moves the hint with it instead of leaving a lie in the palette." },
      { kind: "p", text: "Settings ▸ Keys lists all 43 commands with their current chord, marks a rule a later rule has already defeated, and says plainly when your file could not be parsed. In that case Realm runs its defaults and leaves the file exactly as you left it." },
      { kind: "h", text: "Your own slash commands, and scripts a space owns" },
      { kind: "p", text: "A command is a markdown file with front matter, found in the space folder's `commands/`, in `~/Realm/commands/`, and read-only from `~/.claude/commands/`. `$ARGUMENTS` and `$1`…`$9` expand into the draft, and a placeholder nothing was typed for is left standing rather than quietly emptied." },
      { kind: "p", text: "A script is a named shell line, like `pnpm test`, that runs in a real terminal and is addressable as `script.<id>.run`, so a key can be bound to it." },
      { kind: "h", text: "Source files open in an editor" },
      { kind: "p", text: "CodeMirror 6 in the documents pane, in the app's own theme, with find, undo and a file-changed-on-disk prompt that asks rather than picking a winner. Markdown still opens in the rich editor." },
      { kind: "p", text: "⌘P finds a file by name across the checkout and ⌘⇧P searches its contents through `git grep`, which honours `.gitignore` and still finds the file written ten seconds ago and never committed. A space with no checkout says so instead of showing an empty list." },
      { kind: "h", text: "A restore can take the conversation with it" },
      { kind: "p", text: "Restoring a checkpoint put the files back and left the agent remembering having written them. For Claude sessions it now rewinds both: the transcript is cut back to that point and the provider conversation is resumed truncated at the same turn, so the agent carries on with no memory of the turns after it. Every other agent says so rather than implying otherwise: \"Files only — the agent keeps its memory of these turns.\"" },
      { kind: "h", text: "Agents and terminals can be sandboxed" },
      { kind: "p", text: "A macOS Seatbelt policy applied when Realm starts an agent CLI or a shell: this space's checkouts and the toolchain caches are writable, `$HOME` is not, and `~/.ssh`, `~/.aws` and `~/Library/Keychains` cannot be read at all. It confines the process and everything that process starts." },
      { kind: "p", text: "It ships **off**, per space and on purpose: the writable-root list has not met enough real toolchains yet, and one shared `codex app-server` cannot hold two spaces' policies. So a Codex session in a sandboxed space refuses to start rather than running unprotected. Seatbelt is not a container, and the settings page says so." },
      { kind: "h", text: "The activity lens lists your chats" },
      { kind: "p", text: "Every one, across the profile's spaces, grouped by the day it was last worked on. Each row carries the space, the folder and the branch, which are the facts that tell two chats called \"Fix the login form\" apart." },
      { kind: "h", text: "Machines" },
      { kind: "p", text: "A pane that shows a screen somewhere else and lets an agent drive it: a second Mac over Screen Sharing, a cloud sandbox, or a Linux guest Realm boots here. Four transports are recognised from whatever address a provider hands out, the password stays on this side of the relay, and the agent's pointer is drawn as a pointer so you can watch it work." },
      { kind: "h", text: "realm-server outlives the app" },
      { kind: "p", text: "It has a name, a lock and a door now: closing the window stops looking rather than stops working, a second launch finds the daemon already running instead of racing it for the database, and Realm keeps a menu-bar presence while it does. A refusal to run against a server this app did not ship is enforced, not assumed." },
      { kind: "h", text: "Smaller things" },
      { kind: "p", text: "A cursor on terminal output, so reattaching to a shell is not the same as losing it. Codex\u2019s plan windows read off the wire it was already sending them on, and how much of the plan is left. A message typed mid-turn can wait its turn or take it. Focus is restored where you left it, with an answer to what changed while you were away." },
      { kind: "h", text: "Fixed" },
      { kind: "p", text: "The band above the prompter is one object again: a plan, goal or agents strip stacked over a composer in Plan or Ask mode kept the neutral edge while the card wore the mode's colour, which notched the join at both sides." }
    ],
  },
  {
    slug: "v1-2-0",
    title: "Realm v1.2.0",
    date: "2026-09-10",
    version: "v1.2.0",
    area: "Release",
    summary:
      "Pane dividers that stay put under a browser view, pane-group tabs you can reorder, first run in two columns, and a quieter set of surfaces.",
    body: [
      { kind: "h", text: "Dividers that stay put" },
      { kind: "p", text: "The line between two panes was disappearing and coming back when you nudged it. A browser pane is a native view that composites above the window's own drawing, and its bounds rounded each edge independently. So a pane whose left edge landed a fraction of a pixel short covered the divider beside it and could not be drawn over in return. Even splits were where it bit: halves round outward-safe, thirds and sixths do not. The view is now inset to the pixel grid and can never reach outside its own box." },
      { kind: "h", text: "Reorderable pane-group tabs" },
      { kind: "p", text: "Drag a tab along the strip to reorder it, or move it with ⌥← and ⌥→. The drop indicator is a rule in the gap between tabs, distinct from dropping a pane onto a tab, which still moves that pane into the group." },
      { kind: "h", text: "First run, in two columns" },
      { kind: "p", text: "The agents on the left, the space on the right. Stacked, the one field anybody types sat below a dozen radios; side by side each half is scannable on its own. The space's icon and colour are on that form now. First run was already choosing them, it just never showed you." },
      { kind: "h", text: "Quieter surfaces" },
      { kind: "p", text: "The prompter's lift is cast from its curve rather than its box, so the shadow follows the corner instead of squaring it off. The space strip's fill dissolves into the material behind it, and the under-strip takes the card's ring and as much of its rounding as it can hold." },
      { kind: "h", text: "Fixed" },
      { kind: "p", text: "`pnpm app:icons` finds and clears the stale bundle registrations that were putting an old app icon on notification banners. Every packaged build left in a worktree claims the same bundle identifier, and macOS can resolve a notification's icon to any of them." }
    ],
  },
  {
    slug: "v1-1-0",
    title: "Realm v1.1.0",
    date: "2026-09-09",
    version: "v1.1.0",
    area: "Release",
    summary:
      "An Agents page that reads every session at once, one-click connectors to the apps a space works in, notifications that reach your phone, and ligatures on at last.",
    body: [
      { kind: "h", text: "Agents" },
      { kind: "p", text: "A page that reads every session the way a manager would. Sessions are grouped by what they need from you (Needs you, Working, Failed, then Ready and Ended folded away) rather than by the space they happen to live in." },
      { kind: "h", text: "Connectors" },
      { kind: "p", text: "The apps a space works in, connected in one click: each a vendor's own remote MCP server over OAuth, so there is nothing to install and no token to paste. Connecting one makes an ordinary server row, with the same tools policy and activity log as any other. Pasted links from those apps become chips that say what they point at. A Slack permalink reads as a thread instead of ninety characters of nothing." },
      { kind: "h", text: "Notifications reach your phone" },
      { kind: "p", text: "A relay beside the desktop notifications sends the three things worth interrupting for (a permission, a blocked run, a finished turn) to iMessage or a Slack webhook." },
      { kind: "h", text: "Ligatures" },
      { kind: "p", text: "JetBrains Mono draws =>, !== and >= as single glyphs everywhere Realm shows code. They had been off for a reason nothing said out loud: Chromium disables every ligature on text with letter-spacing, and the app's -0.1px tracking applied to code as well as prose. Monospace wants no tracking anyway." },
      { kind: "h", text: "The model picker" },
      { kind: "p", text: "The strip above the list used to filter by who made the model. It now names the list's own separators (Claude, Codex, Cursor, Grok, DeepSeek) with each harness's mark, and takes you to one. Nothing is hidden by pressing it, so nothing has to be put back. Effort and permission labels moved above their controls, which stops \"Ask each time\" from wrapping onto two lines, and the list's edges dissolve properly: the fades had never once painted." },
      { kind: "h", text: "Dropped icons are compressed" },
      { kind: "p", text: "A photo dropped on the space-icon picker was sent at full size and refused by the upload cap; only the file dialog had ever compressed. Both paths now do." },
      { kind: "h", text: "Smaller things" },
      { kind: "p", text: "A bigger space name in the sidebar with room around the search field and the new-session row, a subtler sidebar edge, an entrance for the connection banner and the error bar instead of a hard cut, and Hermes as an agent." }
    ],
  },
  {
    slug: "v1-0-0",
    title: "Realm v1.0.0",
    date: "2026-09-09",
    version: "v1.0.0",
    area: "Release",
    summary:
      "The 1.0. Documents and files sit beside the session working on them, runs can be scheduled and delegated, and the whole interface has been through one design pass.",
    body: [
      { kind: "p", text: "The 1.0. Realm stops being a place to run one agent and becomes a workspace: documents and files sit beside the session that is working on them, runs can be scheduled and delegated, and the whole interface has been taken through a single design pass so it reads as one instrument." },
      { kind: "h", text: "Documents" },
      { kind: "p", text: "Word, Excel, Keynote, PDF and Markdown files open in a pane of their own, beside the session rather than on top of it. A tab is marked unsaved while you type, and a file changed on disk under an open editor asks rather than picking a winner. The pane scrolls, and tables look like tables." },
      { kind: "h", text: "The Library" },
      { kind: "p", text: "It holds the files now, not just the skills. A card carries a real thumbnail where the picture is the file, and clicking any card opens one preview. It shows the render, the path, the size, and a button back to the session that produced it, which switches space when that session lives in another one. Save a copy, Reveal in Finder, Copy path, Expand and Open all route through the same predicate a session summary uses, so a file cannot open two different ways depending on which list reached it. The skills page was restructured alongside it, and no longer rejects a file it has just written itself." },
      { kind: "h", text: "Scheduled tasks" },
      { kind: "p", text: "A clock in front of the runs: work that fires on its own schedule, with a search field and four counted chips over the list. Beside it, a year of the days Realm was used, drawn as a grid." },
      { kind: "h", text: "Delegation" },
      { kind: "p", text: "The dock lists the sub-agents the harness is running, not just the ones Realm made. Background `Agent`/`Task` calls return in under a second and then work for minutes, so ten of them used to look exactly like ten finished calls; Realm now reads the harness's own task protocol and shows them for as long as they run." },
      { kind: "h", text: "What a session knows" },
      { kind: "p", text: "Every session is now told at start what Realm's own tools are for, covering only the ones it actually has. A space that switched the browser off is never handed a paragraph about driving one, and each block says when not to reach for the tools, so nothing gets delegated that would have been a one-line edit." },
      { kind: "h", text: "Plan mode" },
      { kind: "p", text: "Plan mode looks like planning, and a plan has somewhere to go when it is finished. The permission and mode chips are drawn as one control, and Full access no longer borrows Plan's colour." },
      { kind: "h", text: "Prompter" },
      { kind: "p", text: "The prompter takes `/` commands, starting with Export session, and a turn's summary now lands in the transcript instead of covering the thing you type into, so what a turn produced is still readable tomorrow." },
      { kind: "h", text: "Simulators" },
      { kind: "p", text: "A control inside an Apple Simulator streamed into a browser pane can be picked. The device screen is one canvas as far as the DOM is concerned, so Realm resolves the click against the device's own accessibility tree and says plainly, in the prompt, that `browser_act` cannot address it." },
      { kind: "h", text: "A new app icon" },
      { kind: "p", text: "The old one was a shader that read as a smudge at 32px. This is a drawn mark: two interlocking bays on the app's own near-black, each face lit by the way it points (a white top, grey sides, a near-black base). It is taken from one SVG to every native size, so the menu bar and the dock come off the same geometry." },
      { kind: "h", text: "Design" },
      { kind: "p", text: "Fast mode, OpenHands as an agent, ⌘K on the app's own curve, real app icons on the permissions page, per-CLI self-update, and a pass over every control: buttons and fields on the squircle rather than snapping square on hover, hairlines and blurs softened, settings and connections rebuilt as cards, list edges dissolved, the sidebar actually translucent, and nothing set below 11px anywhere in the renderer." },
      { kind: "h", text: "Site" },
      { kind: "p", text: "The site was rebuilt around what Realm does rather than how to configure it: the mark drawn live as liquid glass on the GPU, a features page over real product screenshots, a changelog, share images for links, and a download button that asks GitHub for the current release instead of pinning a URL that goes stale." }
    ],
  },
  {
    slug: "plan-mode-looks-like-planning",
    title: "Plan mode looks like planning",
    date: "2026-09-08",
    area: "Interface",
    summary:
      "A plan is no longer a wall of assistant prose with a different label on it. Plan mode has its own card in the transcript, and the plan it produces has somewhere to go when the turn ends.",
    body: [
      {
        kind: "p",
        text: "Every backend Realm speaks to can produce a plan, and until now all three arrived as ordinary assistant text. The transcript rendered them as prose, which meant the one message a reader most wants to skim, compare and come back to was the one hardest to find.",
      },
      {
        kind: "p",
        text: "Plans now render as a card with their steps as steps. The card carries the plan's own state, so a plan that has been superseded reads differently from the one the session is currently working against.",
      },
      {
        kind: "p",
        text: "The other half is what happens next. A plan that only exists inside a scrollback is a plan you retype; this release gives it a destination, so the work described in Plan mode can be handed to the run that carries it out without a copy and paste in between.",
      },
    ],
  },
  {
    slug: "settings-lists-and-a-translucent-sidebar",
    title: "Meshed settings lists, and a sidebar that is actually translucent",
    date: "2026-09-08",
    area: "Interface",
    summary:
      "Settings lists mesh into their sections instead of stacking as separate blocks, and the sidebar's translucency now composites the way the setting promises.",
    body: [
      {
        kind: "p",
        text: "Settings had accumulated three list idioms across its tabs: hairline rows here, background pills there, cards in the newest pages. They now share one, so a row in Permissions and a row in Connections read as the same kind of object.",
      },
      {
        kind: "p",
        text: "The sidebar's translucency is the older bug. The material was correct, but a filter layered above it was compositing toward black, so what shipped was a slightly muddier opaque column rather than the window behind it. Removing the filter is what made the setting mean something.",
      },
      {
        kind: "note",
        text: "Never put a backdrop blur over a translucent window surface: a filter blurs the window's own transparency, and the band reads as a dark smudge. Dissolve a scrolling edge on such a surface by masking the scroller instead. A mask paints nothing.",
      },
    ],
  },
  {
    slug: "every-button-on-the-apps-curve",
    title: "Every button on the app's corner, and each CLI updating itself",
    date: "2026-09-08",
    area: "Interface",
    summary:
      "The radius ladder now reaches the controls it had skipped, and an agent CLI with an update available can be updated from the row that reports it.",
    body: [
      {
        kind: "p",
        text: "Realm's shape language is a ladder: 2px for ticks and rails, 6px for chips, 8px for controls, 12px for cards and rows, 16px for sheets, and the composer's superellipse for panels the eye rests in. Buttons across the renderer had drifted off it one at a time, each for a locally reasonable reason. They are back on it.",
      },
      {
        kind: "p",
        text: "In Settings, the CLI rows gained the action they were describing. Realm already knew a newer version of an agent CLI existed and where the installed copy came from; it now runs the update, visibly, and re-checks afterwards.",
      },
      {
        kind: "p",
        text: "It still refuses to update a CLI a different package manager installed. Offering the button in that case would produce nothing but a refusal, and a broken install is a worse outcome than a version number that is one behind.",
      },
    ],
  },
  {
    slug: "the-skills-page-restructured",
    title: "The skills page, restructured",
    date: "2026-09-08",
    area: "Workspace",
    summary:
      "Skills are grouped by where they come from rather than listed flat, and Realm stopped rejecting skill files it had just written itself.",
    body: [
      {
        kind: "p",
        text: "A machine with a full skills library has them arriving from several places at once (the user's own directory, a project, Realm's bundled set), and a single flat list gave no way to tell which was which. The page now groups by source, so the answer to \"why is this agent behaving like that\" is one scroll rather than a search.",
      },
      {
        kind: "p",
        text: "The fix underneath: the validator that guards skill files was rejecting files Realm had written moments earlier. A skill created in the app failed its own read-back.",
      },
    ],
  },
  {
    slug: "real-app-icons-and-updates-that-run",
    title: "Real app icons, updates that run, and a menu that reads",
    date: "2026-09-08",
    area: "Interface",
    summary:
      "The permissions page shows each application's real icon, the update path actually installs, and a menu that had grown past what it could explain was rewritten.",
    body: [
      {
        kind: "p",
        text: "Settings → Permissions lists the macOS applications an agent may drive. It was drawing a generic glyph for each of them, which made a list of twelve applications a list of twelve identical rows. It now reads each application's own icon off disk.",
      },
      {
        kind: "p",
        text: "A saved sign-in gets a sheet rather than an inline expansion, so the credential and what it unlocks are stated in one place.",
      },
      {
        kind: "p",
        text: "The update flow is the substantive fix. The check for a newer Realm was correct; the install it offered afterwards did not always complete. It does now.",
      },
    ],
  },
  {
    slug: "one-thing-for-the-memory-page",
    title: "One thing for the memory page to do",
    date: "2026-09-08",
    area: "Workspace",
    summary:
      "The memory manager stopped offering four half-answers to the question of what memory is, and now does the one thing a person opens it for.",
    body: [
      {
        kind: "p",
        text: "Memory arrived alongside skills and MCP connections, and inherited their page shape: a browser, an editor, a sync control and a source list, all at equal weight. None of them was the reason anyone opened the page.",
      },
      {
        kind: "p",
        text: "The page now has one dominant working object and the rest supports it. Nothing was removed that a person was using; what changed is which of the four is the page and which three are chrome.",
      },
    ],
  },
  {
    slug: "the-palette-and-the-connection-grid",
    title: "⌘K reads as opening, and connections become a grid",
    date: "2026-09-08",
    area: "Interface",
    summary:
      "The command palette enters like something opening rather than appearing, its search field takes the prompter's shape, and the connections list becomes a grid of cards.",
    body: [
      {
        kind: "p",
        text: "The palette used to cross-fade in. A cross-fade says a thing changed; an open says a thing arrived over what you were looking at, and can be reversed by closing it. The palette now opens, and it carries the app's own curve while it does.",
      },
      {
        kind: "p",
        text: "Its search field is the prompter's shape at palette size, so the two places you type into Realm are visibly the same kind of surface.",
      },
      {
        kind: "p",
        text: "Connections were a list of rows carrying three lines each, which is a list of cards written as rows. They are now cards, in a grid, and the rules between them came off. A card's fill already separates it from its neighbour, and a rule says so a second time.",
      },
      {
        kind: "p",
        text: "The edge fades throughout the renderer learned when not to appear. A fade over a list that fits is a gradient announcing content that is not there.",
      },
    ],
  },
  {
    slug: "session-summary",
    title: "A session summary: what a run made, took in, and proposed",
    date: "2026-09-07",
    area: "Agents",
    summary:
      "A long session now has a summary panel beside it: the files it wrote, the context it consumed, and the plans it proposed, without scrolling the transcript to find them.",
    body: [
      {
        kind: "p",
        text: "A session that has run for an hour has its evidence spread across a few hundred messages. The facts a person actually wants (what changed on disk, what was read, what was proposed and whether it was accepted) are recoverable from the transcript but not readable from it.",
      },
      {
        kind: "p",
        text: "The summary collects them. It is a side panel rather than a card in the scrollback, because it describes the whole session rather than a moment in it, and because it needs to stay visible while you scroll the thing it is summarising.",
      },
      {
        kind: "p",
        text: "Everything in it is derived from events the session already recorded. It states no totals it cannot source, and where a figure genuinely cannot be established it draws nothing rather than an empty meter.",
      },
    ],
  },
  {
    slug: "a-year-of-days",
    title: "A year of the days Realm was used",
    date: "2026-09-07",
    area: "Workspace",
    summary:
      "A contribution-graph view of activity across the last year, opening at the present end where the recent weeks are.",
    body: [
      {
        kind: "p",
        text: "Usage already had spend and activity charts by model and by day. What it did not have was the shape of a year: the weeks that were heavy, the weeks that were not, and where the current one sits against them.",
      },
      {
        kind: "p",
        text: "The graph opens scrolled to the present. A year-wide graph that starts at its oldest column hides the part the reader came for behind a scroll they may not attempt.",
      },
      {
        kind: "p",
        text: "The scale steps one hue's opacity rather than walking across hues. A quantity that changes colour reads as a set of categories, which is the opposite of what a day count means.",
      },
    ],
  },
  {
    slug: "scheduled-tasks",
    title: "Scheduled tasks: a clock in front of the runs",
    date: "2026-09-07",
    area: "Agents",
    summary:
      "A session can be scheduled to run on a clock, with the schedule, the next firing and the history of past firings all in one place.",
    body: [
      {
        kind: "p",
        text: "Realm could already run an agent, resume it, and let one session delegate to another. What it could not do was start one without a person present.",
      },
      {
        kind: "p",
        text: "A scheduled task is a prompt, a workspace and a cadence. It runs in the space it belongs to, produces an ordinary session with an ordinary transcript, and its output is inspectable afterwards exactly like a run you started yourself.",
      },
      {
        kind: "p",
        text: "The schedule list shows what will fire next and what fired last, because a scheduler whose state you cannot read is a scheduler you stop trusting after the first surprise.",
      },
    ],
  },
  {
    slug: "slash-commands-in-the-prompter",
    title: "Slash commands in the prompter, starting with Export session",
    date: "2026-09-07",
    area: "Agents",
    summary:
      "Typing / in the prompter opens Realm's own commands, separately from the ones the harness provides. The first is Export session.",
    body: [
      {
        kind: "p",
        text: "The prompter already had two mention namespaces: @ for skills and files, and the model and mode chips beside it. A slash namespace gives Realm somewhere to put actions that belong to the session rather than to the agent running in it.",
      },
      {
        kind: "p",
        text: "Export session is the first. It writes the transcript out in a form you can read outside Realm. That is the request that had been arriving most often, and the one hardest to satisfy by hand.",
      },
      {
        kind: "note",
        text: "Realm's commands are listed separately from the harness's own. A palette that mixes them makes it impossible to tell which will still be there if you change model.",
      },
    ],
  },
  {
    slug: "fast-mode",
    title: "Fast mode, and the prompter's curve on sent messages",
    date: "2026-09-07",
    area: "Agents",
    summary:
      "Fast mode is selectable per session where the backend supports it, and a sent message now wears the same curve as the prompter it was typed into.",
    body: [
      {
        kind: "p",
        text: "Fast mode reaches the model picker as a mode rather than as a separate entry in the catalogue, so choosing it does not mean re-choosing the model.",
      },
      {
        kind: "p",
        text: "The visual half: a message you sent used to lose the shape of the surface you typed it in the moment it left. Sent messages now carry the prompter's superellipse, which is what makes a transcript read as a conversation with the composer rather than as a log beside it.",
      },
      {
        kind: "p",
        text: "The same pass removed a set of dividers that were separating things already separated by their own surfaces.",
      },
    ],
  },
  {
    slug: "office-documents-in-a-pane",
    title: "Word, Excel and Keynote files open in a pane",
    date: "2026-09-07",
    area: "Documents",
    summary:
      "Office and iWork documents render in a Realm pane instead of bouncing to another application, alongside the existing Markdown, PDF and study-guide previews.",
    body: [
      {
        kind: "p",
        text: "A space's working files are rarely all one format. A repository has Markdown; a course has PDFs and slides; real work has the spreadsheet somebody sent. Every format Realm could not draw was a reason to leave the workspace.",
      },
      {
        kind: "p",
        text: "Word, Excel, PowerPoint and Keynote files now open in a document pane. They sit in the pane grammar everything else uses: splittable, persisted across relaunch, and addressable by an agent through realm-docs.",
      },
      {
        kind: "p",
        text: "The docs pane also learned to scroll properly and to draw tables as tables, which the study guides had been quietly working around.",
      },
    ],
  },
  {
    slug: "files-a-session-names",
    title: "The files a session names became reachable",
    date: "2026-09-07",
    area: "Agents",
    summary:
      "A path an agent mentions in its answer is now something you can open, rather than a string you copy into a terminal.",
    body: [
      {
        kind: "p",
        text: "Agents talk in paths. Every answer of any length names files, and every one of those names was inert text. The shortest route to the file it identified was to select it, copy it, and paste it somewhere that could act on it.",
      },
      {
        kind: "p",
        text: "Realm now resolves paths a session names against that session's workspace and makes them openable in a pane. A path that does not resolve is left as text: a link that might not lead anywhere is worse than no link.",
      },
    ],
  },
  {
    slug: "finish-the-turn-somewhere-else",
    title: "Finish the turn somewhere else",
    date: "2026-09-07",
    area: "Agents",
    summary:
      "A turn started in one session can be finished in another, carrying its context, so a run that has outgrown where it started does not have to be restarted.",
    body: [
      {
        kind: "p",
        text: "Sessions get chosen before their scope is known. Work that started as a question in one space turns into a change that belongs in another, on another branch, with another model. Until now the only way to move it was to start again and re-explain.",
      },
      {
        kind: "p",
        text: "Handing a turn on carries what the session established with it. The originating transcript records that the work left and where it went, so neither half of the pair is a dead end.",
      },
    ],
  },
  {
    slug: "nothing-below-11px",
    title: "Nothing is set below 11px any more",
    date: "2026-09-07",
    area: "Interface",
    summary:
      "The type floor is now enforced by a test rather than by intention. Two exceptions survive, each named individually rather than tolerated by a range.",
    body: [
      {
        kind: "p",
        text: "A 10.5px uppercase micro-label looks considered on its own. Thirty-seven of them are why a page becomes unreadable, and the renderer had accumulated thirty-seven.",
      },
      {
        kind: "p",
        text: "The floor is 11px. The exceptions are geometry or typography, never taste: a superscript sized against its own line, and text inside a box whose height is fixed by something other than the text.",
      },
      {
        kind: "note",
        text: "Both exceptions are listed by name in the stylesheet's test rather than allowed by a range. A range would readmit the thirty-seven one at a time.",
      },
    ],
  },
  {
    slug: "harness-sub-agents",
    title: "The sub-agents the harness is running, not just the ones Realm made",
    date: "2026-09-07",
    area: "Agents",
    summary:
      "A session's dock now shows every sub-agent running underneath it, including the ones the harness spawned on its own.",
    body: [
      {
        kind: "p",
        text: "Realm's delegation dock listed the agents Realm had started. It said nothing about the sub-agents a harness spawns for itself, which meant a session that was clearly busy could show an empty dock.",
      },
      {
        kind: "p",
        text: "Both kinds now appear, distinguished by who started them. A run that stalls is attributable to the sub-agent holding it up rather than to the session as a whole.",
      },
    ],
  },
  {
    slug: "v0-6-1",
    title: "Realm v0.6.1",
    date: "2026-09-06",
    version: "v0.6.1",
    area: "Release",
    summary:
      "A fixes release for the prompter, the sidebar and Settings, from a round of screenshot review.",
    body: [
      { kind: "h", text: "Prompter" },
      {
        kind: "p",
        text: "The note under the attachment chips no longer narrates a handoff the agent completes itself (Codex getting a path, Cursor getting a link) for any provider. Only a file the agent will silently drop still earns a warning; the rest stays on the chip's tooltip. The strip under the card now sits evenly, ten pixels above and below its chips instead of two and twelve, and its bottom corners draw at the card's own squircle.",
      },
      { kind: "h", text: "Model picker" },
      {
        kind: "p",
        text: "The provider strip says the model family (Claude, GPT, Gemini, Grok, Kimi, GLM) beside its mark, matching the list's own separators, instead of the maker's corporate name. Kimi and Z.ai marks are new; a maker Realm has no mark for keeps its name and gets none invented.",
      },
      { kind: "h", text: "Sidebar" },
      {
        kind: "p",
        text: "The list's bottom fade was a backdrop blur over the translucent column, which blurs the window's own transparency and rendered as a dark smudge above the space strip. The list now dissolves by masking the scroller itself, which paints nothing over the rows, on the vibrancy material and under reduced transparency alike.",
      },
      { kind: "h", text: "Settings" },
      {
        kind: "p",
        text: "The decorative wash is gone from the page. The content column no longer clips the selection ring off the theme and appearance cards at its left edge.",
      },
    ],
  },
  {
    slug: "v0-6-0",
    title: "Realm v0.6.0",
    date: "2026-09-05",
    version: "v0.6.0",
    area: "Release",
    summary:
      "The largest release so far: computer use, a real theming system, plan and ask modes, sub-agent visibility, and a long pass of interface work.",
    body: [
      { kind: "h", text: "Computer use" },
      {
        kind: "p",
        text: "Realm can drive other macOS applications through the Accessibility APIs, via a Swift helper and a `realm-computer` tool provider. It is off until a space turns it on, refuses a list of applications no mode can lift (Realm itself, System Settings, password prompts, terminals), and raises a permission card per application that `bypassPermissions` does not skip. Approving TextEdit never licenses Mail. A menu-bar indicator shows when an agent is driving, because at that moment Realm is by definition not the frontmost app.",
      },
      { kind: "h", text: "Theming" },
      {
        kind: "p",
        text: "Seven palettes across seventeen light and dark faces, chosen independently per mode, with per-palette colour overrides, a contrast control, UI and code font pickers, JSON import/export, and an adjustable sidebar translucency. Every face is held to a WCAG floor per role, and overrides run through the same derivation so a moved background brings its whole surface ladder with it.",
      },
      { kind: "h", text: "Plan and Ask modes" },
      {
        kind: "p",
        text: "Plans from Claude, Codex and ACP now render as a first-class card instead of being discarded. Ask is a read-only mode enforced by each backend rather than requested politely, and it is not offered where it cannot be enforced.",
      },
      { kind: "h", text: "Sub-agents" },
      {
        kind: "p",
        text: "A `Task`'s tool calls nest under the call that spawned them, and a session shows the agents it is waiting on in a dock inside its own pane.",
      },
      { kind: "h", text: "Browser" },
      {
        kind: "p",
        text: "Panes survive a space switch. The view is retained, unthrottled and still drivable, bounded by an LRU budget. Elements can be picked from a page and sent to the prompter as a chip.",
      },
      { kind: "h", text: "Interface" },
      {
        kind: "p",
        text: "A genuine superellipse on the floating cards, drawn by a paint worklet because `corner-shape` is inert on this runtime. A motion ladder, trackless scrollbars, far fewer dividers, centred page content, an icon ladder, a plan strip above the prompter, and response actions (copy, retry, feedback and sources) on finished answers. Two sound cues, off-window only.",
      },
      { kind: "h", text: "Tooling" },
      {
        kind: "p",
        text: "Agent CLIs and model catalogues are checked for updates on launch, read-only, with install and update one visible click away. Realm refuses to update a CLI that a different package manager installed.",
      },
      { kind: "h", text: "Fixed" },
      {
        kind: "ul",
        items: [
          "Attachments in sent messages rendered at zero size.",
          "The prompter's shadow was drawn from its square box rather than its painted curve.",
          "The test suite leaked roughly a thousand scratch directories per run.",
        ],
      },
    ],
  },
  {
    slug: "response-actions",
    title: "Response actions on a finished answer",
    date: "2026-09-05",
    area: "Agents",
    summary:
      "A completed assistant message gained a row of its own: copy, ask again, a record of what the reader made of it, and the pages the answer was built from.",
    body: [
      {
        kind: "p",
        text: "A finished message had nowhere to hang its controls, so the actions that belong to it were either absent or parked in the pane bar, where they applied to the session rather than to the answer.",
      },
      {
        kind: "ul",
        items: [
          "**Copy** takes the message as written, not as rendered.",
          "**Ask again** re-sends the question that produced it. It is not dressed up as a regenerate: the model gets the question a second time, and the transcript says so.",
          "**Feedback** records what the reader made of an answer in the log the answer already lives in, rather than in a separate store nobody reads.",
          "**Sources** cites the pages an answer was built from, and only those.",
        ],
      },
      {
        kind: "p",
        text: "The row was measured in a real window rather than in jsdom. Claims about where a bar sits need a compositor to be checked against.",
      },
    ],
  },
  {
    slug: "sound-cues",
    title: "Two sound cues, off-window only",
    date: "2026-09-05",
    area: "Interface",
    summary:
      "Realm makes exactly two sounds, both for the notifications that ask you to come back to it, with a switch and a level in Settings.",
    body: [
      {
        kind: "p",
        text: "An agent that runs for four minutes is an agent you leave. The two moments worth interrupting someone for are a permission that is blocking a run and a turn that has finished.",
      },
      {
        kind: "p",
        text: "Those two make a sound. Nothing else does, and neither does either of them while Realm is the window you are looking at. A cue for something already on screen is noise.",
      },
      {
        kind: "p",
        text: "Settings carries the switch and the level. The readout names the volume rather than sitting beside an unlabelled bar, and a disabled switch looks disabled.",
      },
    ],
  },
  {
    slug: "cli-manager",
    title: "Agent CLIs Realm can check, install and update",
    date: "2026-09-05",
    area: "Platform",
    summary:
      "Realm learns where each installed agent CLI came from, checks for newer versions without touching the machine, and offers the install command before the button that runs it.",
    body: [
      {
        kind: "p",
        text: "Realm runs other people's binaries. Which ones are present, which are current, and which package manager owns them are facts that decide whether a session starts at all, and they were only discoverable in a terminal.",
      },
      {
        kind: "p",
        text: "Each CLI's install route is now data rather than prose in a README. Realm learns where an installed copy actually came from (Homebrew, npm, a downloaded binary), checks the registry for a newer version on launch, and acts on none of it.",
      },
      {
        kind: "p",
        text: "The install path shows the command first and the button that runs it second, so an install you would rather run yourself is copyable. The install decision lives behind the server rather than in the button, and Realm refuses to update a CLI a different package manager installed rather than fighting it.",
      },
      {
        kind: "note",
        text: "The whole thing is checked against a real machine and a real registry, installing nothing. A check that stubs the registry proves the stub.",
      },
    ],
  },
  {
    slug: "accent-wash",
    title: "A decorative wash anchored to the theme's own accent",
    date: "2026-09-05",
    area: "Interface",
    summary:
      "The calm surfaces carry a faint field of the current theme's accent. Only the surfaces a person passes through get it, never the ones they sit on all day.",
    body: [
      {
        kind: "p",
        text: "The wash is drawn from the active theme's accent rather than from a fixed brand colour, so it moves with the palette instead of fighting whichever one you chose.",
      },
      {
        kind: "p",
        text: "Where it goes is the decision that mattered. A decorative colour wash belongs on a surface someone passes through: first run, a feed, an empty state. A page of controls someone sits on all day stays plain. Both sets are pinned by test, including the pages that are deliberately undecorated.",
      },
      {
        kind: "p",
        text: "Every ink tier is held above its contrast floor on all seventeen faces with the wash applied, and the check measures the rendered pixels rather than the stylesheet. The wash only exists once something composites it.",
      },
    ],
  },
  {
    slug: "plan-strip",
    title: "The plan, pinned above the prompter",
    date: "2026-09-05",
    area: "Agents",
    summary:
      "A session's current plan is read off its own transcript and pinned above the composer, so the list of what is left stays visible while the run scrolls past it.",
    body: [
      {
        kind: "p",
        text: "The plan is the one message you keep scrolling back to. Pinning it above the prompter puts it where the next thing you type is, which is where the question it answers gets asked.",
      },
      {
        kind: "p",
        text: "It is derived from the transcript rather than stored beside it, so it cannot drift from what the session actually agreed to. A plan the agent has replaced is replaced in the strip.",
      },
      {
        kind: "p",
        text: "The strip takes the under-strip's tab shape and leaves the composer card's corners alone, and its fade band paints on the strip rather than over the card beneath it.",
      },
    ],
  },
  {
    slug: "computer-use",
    title: "Computer use: an agent that can drive your Mac",
    date: "2026-09-04",
    area: "Agents",
    summary:
      "Realm can drive other macOS applications through the Accessibility APIs, off until a space asks for it, refusing a list no mode can lift, and permissioned one application at a time.",
    body: [
      {
        kind: "p",
        text: "A Swift helper reads and drives other applications through the Accessibility APIs; a `realm-computer` tool provider exposes that to a session. Both grants macOS requires (Accessibility and Screen Recording) are requested from Settings, with the reason strings that appear in the system dialogs written for Realm rather than for a generic app.",
      },
      { kind: "h", text: "What it refuses" },
      {
        kind: "p",
        text: "A fixed list is refused by name before anything is looked up: Realm itself, System Settings, password prompts, and the terminals people actually run rather than only Apple's and iTerm's. No mode lifts that list, `bypassPermissions` included.",
      },
      { kind: "h", text: "What it asks" },
      {
        kind: "p",
        text: "Permission is per application, and a space remembers which ones it has allowed. You can see them in Settings and revoke them there. Approving TextEdit never licenses Mail.",
      },
      {
        kind: "p",
        text: "A menu-bar indicator says when an agent is driving. At that moment Realm is by definition not the frontmost application, so the app's own window is the one place the state cannot be shown.",
      },
      {
        kind: "note",
        text: "Screen captures crop to the target application's own windows on the display it is actually on, so a capture cannot quietly include whatever else was open.",
      },
    ],
  },
  {
    slug: "theming",
    title: "Seven palettes, seventeen faces",
    date: "2026-09-04",
    area: "Interface",
    summary:
      "A real theming system: palettes chosen independently for light and dark, per-colour overrides that run through the same derivation, a contrast control, font pickers, and themes you can carry between two Realms.",
    body: [
      {
        kind: "p",
        text: "Realm's own palette gained a seed, which made it moveable like any other. Everything else follows from that: a palette is twelve values and a derivation, not a stylesheet.",
      },
      { kind: "h", text: "What you can change" },
      {
        kind: "ul",
        items: [
          "A palette for light and a palette for dark, chosen separately.",
          "Ground, ink and accent moved per palette. The move went through the derivation, so a moved background brings its whole surface ladder with it.",
          "How far the ink ramp spreads, as a contrast control.",
          "UI and code faces, offered only where the app can actually deliver them, and reaching open terminals too.",
          "Sidebar translucency as a switch and an amount, over one number.",
        ],
      },
      {
        kind: "p",
        text: "Catppuccin, GitHub and Rosé Pine are vendored at their published values rather than approximated, and the ramps are proved to have been measured from the palette they claim. Every one of the seventeen faces is held to a WCAG floor per role.",
      },
      {
        kind: "p",
        text: "A theme exports and imports as the twelve values it is made of, so it can be carried between two installations. The Appearance tab shows the window a choice produces next to the choice itself.",
      },
    ],
  },
  {
    slug: "plan-and-ask-modes",
    title: "Plan and Ask, enforced rather than requested",
    date: "2026-09-04",
    area: "Agents",
    summary:
      "Plans from Claude, Codex and ACP get a card in the transcript instead of being discarded, and Ask is a read-only mode each backend actually enforces.",
    body: [
      {
        kind: "p",
        text: "Every backend can produce a plan and each expresses it differently. Realm was dropping the structure and keeping the prose. Plans now carry into the transcript as a card, from all three families.",
      },
      {
        kind: "p",
        text: "Ask is read-only. It is enforced by the backend rather than asked for in a system prompt, and where a backend cannot enforce it, Realm does not offer it.",
      },
      {
        kind: "note",
        text: "Offer a capability only where its owner has said it exists. A control offered on a guess has one outcome: a refusal.",
      },
    ],
  },
  {
    slug: "sub-agent-nesting",
    title: "Sub-agents nest under the call that spawned them",
    date: "2026-09-04",
    area: "Agents",
    summary:
      "A Task's tool calls are drawn underneath the call that started them, counted in the run that owns them, and the session shows which agents it is waiting on.",
    body: [
      {
        kind: "p",
        text: "A delegating session used to produce a flat transcript in which a sub-agent's forty tool calls sat as siblings of the one call that had spawned them. The structure was in the events; the transcript was throwing it away.",
      },
      {
        kind: "p",
        text: "Calls now nest. A sub-agent's parent is resolved only among calls already seen, so a late-arriving event cannot re-parent history, and its calls are counted in the run that spawned them rather than in the session at large.",
      },
      {
        kind: "p",
        text: "Beside the transcript, a dock lists the agents this session is waiting on. A delegation stays alive independently of whoever is watching it, and the registry is refetched when the socket comes back. A reconnect used to lose the list.",
      },
    ],
  },
  {
    slug: "browser-persistence",
    title: "A browser pane that survives a space switch",
    date: "2026-09-04",
    area: "Browser",
    summary:
      "A browser view outlives the pane showing it: switching spaces no longer reloads the page, logs you out, or interrupts the agent working in it.",
    body: [
      {
        kind: "p",
        text: "Browser views were owned by their pane, so leaving a space destroyed them. Coming back reloaded, which meant a form half-filled was gone and a signed-in session sometimes was too.",
      },
      {
        kind: "p",
        text: "A view now outlives its pane. It stays retained, unthrottled and drivable across the switch, bounded by an LRU budget so a day of browsing does not accumulate without limit. A browser an agent is currently working in is kept out of the eviction queue entirely.",
      },
      {
        kind: "p",
        text: "Closing a browser became the user's decision rather than a consequence of navigating away. This is checked against the real binary: that the page survives the switch is the kind of claim only a real window can settle.",
      },
    ],
  },
  {
    slug: "element-picker",
    title: "Pick an element, send it as a chip",
    date: "2026-09-04",
    area: "Browser",
    summary:
      "Point at an element inside a browser pane and it arrives in the prompter as a chip, which the agent can act on as a reference instead of a screenshot and a description.",
    body: [
      {
        kind: "p",
        text: "Asking an agent to change something on a page meant describing where it was. The picker replaces the description with the element.",
      },
      {
        kind: "p",
        text: "Picked elements arrive in the prompter as chips, alongside skills and files. A chip is one thing to the caret: one backspace removes it, it does not fracture mid-word, and it says under the pointer that it is a thing to click. The prompter takes eight; the ninth is refused in the composer rather than on the wire, where the refusal would arrive too late to explain.",
      },
      {
        kind: "p",
        text: "The transcript draws a sent message's chips as chips, so a message that carried three page elements still reads as having carried them a week later.",
      },
      {
        kind: "note",
        text: "The picker's claims about Chrome are checked against a real Chrome, not a fixture.",
      },
    ],
  },
  {
    slug: "the-superellipse",
    title: "A real superellipse, drawn by a paint worklet",
    date: "2026-09-04",
    area: "Interface",
    summary:
      "The composer's curve is a genuine squircle rather than a rounded rectangle, painted by a worklet because the CSS property that would do it is inert on this runtime.",
    body: [
      {
        kind: "p",
        text: "`corner-shape: squircle` is inert in the Chromium this app ships on. A surface that declares it and nothing else renders a plain rounded rect next to a composer wearing a real curve, which is worse than not having asked.",
      },
      {
        kind: "p",
        text: "A paint worklet draws the curve. Any surface declaring it is listed in the worklet's rule, and a test enforces the pairing so the two cannot drift.",
      },
      {
        kind: "p",
        text: "Where the signature goes, the hairline ring comes off. A ring traced around a large radius is the one thing that reliably makes the radius read as a mistake rather than a decision. The prompter's lift is cast from the painted curve rather than from its bounding box, which is what had made the shadow look detached.",
      },
      {
        kind: "p",
        text: "It belongs on a panel the eye rests in: the composer, a fenced code block, a commit card, an install card. It does not belong on a routine list row, a menu, a chip, or anything else whose job is to be counted rather than read.",
      },
    ],
  },
  {
    slug: "motion-and-scrollbars",
    title: "One motion ladder, and trackless scrollbars",
    date: "2026-09-04",
    area: "Interface",
    summary:
      "Every timing in the renderer moved onto one ladder, popovers leave the way they arrived, and every scrollbar track is hidden rather than the nine that had been listed.",
    body: [
      {
        kind: "p",
        text: "Durations had been chosen locally, one component at a time, which is how an app ends up with four different ideas of what \"quick\" means. They are now drawn from one ladder: interactive fills answer immediately, popovers and swaps are short, drawers and spatial moves take longer.",
      },
      {
        kind: "p",
        text: "Popovers exit the way they entered, reversed and shorter. The archived shelf unfolds rather than snapping open. An icon button has one way to change its state: opacity, a blur from 4px to 0, and a scale from 0.25 to 1, with no bounce.",
      },
      {
        kind: "p",
        text: "Scrollbar tracks are hidden by a rule that covers all of them rather than by an enumeration of nine, which is the kind of list that is correct on the day it is written.",
      },
      {
        kind: "p",
        text: "A running session's ring survives having its motion taken away: under reduced motion it still reads as running, because the state is not carried by the animation alone.",
      },
    ],
  },
  {
    slug: "icon-ladder-and-traffic-lights",
    title: "An icon ladder with five rungs, and traffic lights inline with the panes",
    date: "2026-09-04",
    area: "Interface",
    summary:
      "Icon sizes across the renderer collapsed onto five rungs, the split glyph draws the split it describes, and the window controls sit in line with the panes instead of on a rail of their own.",
    body: [
      {
        kind: "p",
        text: "The sidebar's icons had eleven sizes between them. Five rungs cover every legitimate use, and the whole renderer is on them rather than just the sidebar.",
      },
      {
        kind: "p",
        text: "The split glyph now draws the split it is describing, which is the difference between an icon you read and one you learn.",
      },
      {
        kind: "p",
        text: "The traffic lights moved inline with the panes. A dedicated rail above them was fifty pixels of chrome that existed to hold three buttons macOS draws itself.",
      },
      {
        kind: "p",
        text: "The sidebar list dissolves at the bottom instead of being cut off, and light mode was given the colours its ramps could not reach. A light theme is an equal mode instead of an inverted dark screenshot.",
      },
    ],
  },
  {
    slug: "v0-5-1",
    title: "Realm v0.5.1: signed and notarized",
    date: "2026-09-03",
    version: "v0.5.1",
    area: "Release",
    summary:
      "Replaces the unsigned v0.5.0 downloads with a Developer ID signed, Apple-notarized build. The feature set is unchanged.",
    body: [
      {
        kind: "p",
        text: "v0.5.0 shipped unsigned, which meant a first launch on any Mac other than the build machine needed right-click → Open, or a Gatekeeper complaint that the app was damaged.",
      },
      {
        kind: "ul",
        items: [
          "Signed with Realm's Developer ID Application certificate and notarized through credentials stored in the macOS Keychain.",
          "Fixed the packaged server staging layout so codesign can validate every bundled runtime file.",
        ],
      },
      {
        kind: "p",
        text: "The product feature set is identical to v0.5.0.",
      },
    ],
  },
  {
    slug: "v0-5-0",
    title: "Realm v0.5.0",
    date: "2026-09-03",
    version: "v0.5.0",
    area: "Release",
    summary:
      "The work from every active branch, brought back into one build: pane groups, the school workflow, usage dashboards, parallel delegation and a long interface pass.",
    body: [
      {
        kind: "ul",
        items: [
          "Named pane groups, full-pane focus, profile-scoped space navigation, and smoother Arc-style space switching. Existing layouts migrate into a single Main group.",
          "The complete school workflow: HTML study guides and PDF previews, lecture sheets, Plynn imports, bundled study skills, and `realm-docs` tools for agents.",
          "Settings → Usage with spend and activity charts, model pricing, monthly budgets, and threshold alerts.",
          "Agents can run in parallel and delegate one level deeper. Transcripts show run duration, richer tool results, maths and code, and inline local audio and video playback.",
          "An expanded model and harness picker with live catalogue data, model costs, DeepSeek ACP readiness, and better defaults.",
          "Graphify probing, extraction RPCs, local graph preview support, and a live integration check.",
          "Next-prompt suggestions in the composer, quieter attachment guidance, and richer media handling. Sessions that have already run can move between spaces.",
          "Credential-backed browser sign-in, gated downloads, native notifications, public update-feed support, and safer local app installation.",
        ],
      },
      { kind: "h", text: "Fixed" },
      {
        kind: "p",
        text: "Shell-path discovery, stale run timing after restarts, native overlay placement, oversized icon storage, and several integration gaps that only appeared once the combined suite ran.",
      },
    ],
  },
  {
    slug: "usage-and-budgets",
    title: "Spend dashboards and budget alerts",
    date: "2026-09-03",
    area: "Workspace",
    summary:
      "Settings → Usage: what each model cost, what it was spent on, a monthly budget, and an alert before the budget is reached rather than after.",
    body: [
      {
        kind: "p",
        text: "Running four agents across three providers means four billing pages. Realm already had the token counts; what it lacked was the arithmetic and somewhere to put it.",
      },
      {
        kind: "p",
        text: "Usage charts spend and activity by model and by day, priced from real catalogue data. Figures are set in tabular numerals so a column of costs compares by eye.",
      },
      {
        kind: "p",
        text: "A monthly budget with a threshold alert is the part that changes behaviour. An alert after the fact is a receipt.",
      },
    ],
  },
  {
    slug: "parallel-delegation",
    title: "Agents in parallel, and delegation that nests",
    date: "2026-09-03",
    area: "Agents",
    summary:
      "A session can run several agents at once and delegate one level deeper, with the concurrency proved by overlap rather than assumed.",
    body: [
      {
        kind: "p",
        text: "Delegation was sequential and one level deep. Both limits were arbitrary: a session that needs three files read has no reason to read them one after another.",
      },
      {
        kind: "p",
        text: "Runs now overlap, and a delegated agent can delegate in turn. One run's cleanup cannot evict its siblings, which was the failure mode that made the first attempt at this untrustworthy.",
      },
      {
        kind: "note",
        text: "The concurrency test proves overlap directly rather than inferring it from wall-clock time. A timing assertion on a loaded machine measures the machine.",
      },
    ],
  },
  {
    slug: "transcript-tool-results",
    title: "Draw what a tool did",
    date: "2026-09-03",
    area: "Agents",
    summary:
      "Tool calls render as what they were (a read, a write, a search, a command), with maths and code set properly, and a run's duration stated in its own words.",
    body: [
      {
        kind: "p",
        text: "Every tool call looked the same: a collapsed box with a name on it. A file write and a directory listing are not the same event, and a transcript that draws them identically makes the reader open both to find out which is which.",
      },
      {
        kind: "p",
        text: "Calls now carry the shape of what they did. Maths renders as maths, code as code with its language named, and local audio and video play inline rather than linking out.",
      },
      {
        kind: "p",
        text: "A finished run says how long it took in ordinary language. The raw detail is still reachable. It just stops competing with the result.",
      },
    ],
  },
  {
    slug: "prompt-suggestions",
    title: "The next prompt, suggested and filled in on Tab",
    date: "2026-09-03",
    area: "Agents",
    summary:
      "The composer proposes a plausible next prompt from where the session actually is, accepted with Tab and ignorable by typing.",
    body: [
      {
        kind: "p",
        text: "The suggestion is drawn from the session's own state rather than from a list of generic follow-ups, and it is phrased the way a person would type it.",
      },
      {
        kind: "p",
        text: "Tab fills it in. Anything else dismisses it. It never sends on its own. You would stop trusting a composer that submits something you did not write.",
      },
    ],
  },
  {
    slug: "school-workflow",
    title: "Study guides, lecture sheets and PDF previews",
    date: "2026-09-02",
    area: "Documents",
    summary:
      "A complete coursework workflow: interactive HTML study guides, PDF and guide previews in a pane, dated lecture sheets, Plynn imports, and realm-docs tools so an agent can read the same folder you can.",
    body: [
      {
        kind: "p",
        text: "A space full of lecture notes is the same problem as a space full of source: work that lives in files, gets read more than it gets written, and needs to be adjacent to the agent working on it.",
      },
      { kind: "h", text: "In the app" },
      {
        kind: "ul",
        items: [
          "Study guides render as a self-contained interactive page: quizzes, step-throughs, flashcards, KaTeX maths, per-topic progress.",
          "PDFs preview in a pane rather than opening elsewhere.",
          "Lecture sheets are dated Markdown files under `lectures/`, written during class and cleaned up after it.",
          "Plynn imports bring an existing set of course material in.",
        ],
      },
      { kind: "h", text: "For the agent" },
      {
        kind: "p",
        text: "The `realm-docs` tools let a session search and open the same folder, so a study guide can be built from the lecture notes without anything being pasted into a prompt. Two bundled skills (study-guide and lecture-notes) use them, and neither invents what a lecture said.",
      },
    ],
  },
  {
    slug: "browser-sign-in",
    title: "Credential-backed sign-in, and downloads that stay gated",
    date: "2026-09-02",
    area: "Browser",
    summary:
      "A browser pane can sign in from a stored credential without the agent ever seeing it, and a download an agent triggers still needs a person.",
    body: [
      {
        kind: "p",
        text: "An agent that needs a signed-in page has two bad options: be given the password, or be blocked. Realm fills the credential into the page itself. The agent drives the browser; it never receives the secret.",
      },
      {
        kind: "p",
        text: "Downloads stay gated behind an explicit approval. A file arriving on disk because a page offered it is exactly the event that should not be automatic.",
      },
    ],
  },
  {
    slug: "v0-4-0",
    title: "Realm v0.4.0",
    date: "2026-09-01",
    version: "v0.4.0",
    area: "Release",
    summary:
      "Ten branches composed into one build: pane groups, document panes, skill discovery, durable runs, session interjection, imports from the agent CLIs, and the model picker rework.",
    body: [
      {
        kind: "p",
        text: "v0.4.0 is the release where the parallel branches stopped being parallel. Ten of them merged, and a further pass was needed to make them compose. The failures that only appear once two features share a store are not visible on either branch.",
      },
      {
        kind: "ul",
        items: [
          "Pane groups, and focusing one pane to fill the space.",
          "Documents as a first-class pane kind, with their own store and migration.",
          "Skill discovery and a composer skill picker.",
          "Imports of sessions, memory and skills from the agent CLIs.",
          "Durable runs, and session interjection.",
          "Six ACP agents, with Gemini offered again.",
          "A model-first picker with a favourites shelf, and a harness chip of its own in the prompter.",
          "macOS access for the `mac` CLI, granted from the Permissions tab.",
          "A collapsible sidebar, with the toggle following it out.",
        ],
      },
    ],
  },
  {
    slug: "document-panes",
    title: "Documents get a pane of their own",
    date: "2026-09-01",
    area: "Documents",
    summary:
      "Documents became a pane kind rather than a file an agent mentions: created before they are named, renamed in place, persisted across relaunch.",
    body: [
      {
        kind: "p",
        text: "Realm's pane grammar covered sessions, terminals and browsers. Documents were the obvious fourth, and their absence was why work kept leaving the app the moment it produced something worth reading.",
      },
      {
        kind: "p",
        text: "A document is created before it is named, and renamed in place afterwards. The naming dialogue in front of an empty file is a question nobody can answer yet.",
      },
      {
        kind: "p",
        text: "Rich and source modes preserve the same document identity, and a document keeps its tab, its title and its save state across a relaunch.",
      },
    ],
  },
  {
    slug: "skill-discovery",
    title: "Skills, discovered and @-mentioned",
    date: "2026-09-01",
    area: "Workspace",
    summary:
      "Realm finds the skills already installed on the machine and lets a session reach one by name from the composer.",
    body: [
      {
        kind: "p",
        text: "Skills were already on disk, spread across the directories each CLI uses. The discovery service reads all of them and reports scope (user, project, or system), so it is clear which copy of a name is in play.",
      },
      {
        kind: "p",
        text: "In the composer, `@` reaches a skill by name. Realm injects per invocation rather than writing to the CLIs' own configuration; `~/.claude`, `~/.codex` and `~/.cursor` are read-only as far as Realm is concerned.",
      },
      {
        kind: "note",
        text: "A skill switched off in Settings is not a chip in the bubble, so a transcript never claims a skill was in play when it was not.",
      },
    ],
  },
  {
    slug: "import-from-the-clis",
    title: "Import sessions, memory and skills from the agent CLIs",
    date: "2026-09-01",
    area: "Platform",
    summary:
      "Existing work in Claude Code, Codex and the ACP agents can be brought into Realm. Each thread comes in as its fullest copy, deduplicated, with its real title.",
    body: [
      {
        kind: "p",
        text: "Nobody starts with Realm. Everyone starts with a directory full of transcripts written by the CLI they were already using, and an import that loses them is a reason not to switch.",
      },
      {
        kind: "p",
        text: "The importer takes the fullest copy of a thread where several exist, deduplicates the archives, and keeps the real titles rather than regenerating them. Memory files and skills come across in the same pass.",
      },
    ],
  },
  {
    slug: "durable-runs",
    title: "Durable runs: a goal that owns a session across attempts",
    date: "2026-09-01",
    area: "Agents",
    summary:
      "A run is a goal that survives its own failures. It owns the session, records each attempt, and can be resumed rather than restarted.",
    body: [
      {
        kind: "p",
        text: "A session is a conversation; a run is an intention. Conflating them means a crashed attempt loses the thing you actually asked for, and the only recovery is to type it again.",
      },
      {
        kind: "p",
        text: "A durable run holds the goal. Attempts happen underneath it, each recorded, and a resumed run picks up where the last attempt stopped rather than from the beginning.",
      },
      {
        kind: "p",
        text: "Run timing is stated from the run's own record, so a restart of Realm no longer reports a stale duration for something that finished before it.",
      },
    ],
  },
  {
    slug: "session-interjection",
    title: "One session asks another, mid-turn",
    date: "2026-09-01",
    area: "Agents",
    summary:
      "A running session can put a question to another session and use the answer without either of them being restarted.",
    body: [
      {
        kind: "p",
        text: "Two sessions working in the same space frequently hold halves of one answer. Without a channel between them, the only way to combine those halves is a person copying text from one pane to the other.",
      },
      {
        kind: "p",
        text: "Interjection gives one session a way to ask another while its own turn is still running. The question and the answer both land in both transcripts, so neither is a black box to the other afterwards.",
      },
    ],
  },
  {
    slug: "pane-groups",
    title: "Pane groups, and focusing one pane to fill the space",
    date: "2026-09-01",
    area: "Workspace",
    summary:
      "Named groups of panes, switchable from the command palette, plus a focus mode that gives one pane the whole space and gives it back.",
    body: [
      {
        kind: "p",
        text: "A space accumulates layouts. The arrangement for reviewing a diff is not the arrangement for debugging a terminal, and rebuilding one from the other by hand is the work the pane grammar exists to avoid.",
      },
      {
        kind: "p",
        text: "Groups are named layouts within a space. Existing layouts migrate into a single Main group, so nothing has to be rebuilt.",
      },
      {
        kind: "p",
        text: "Focus fills the space with one pane and restores the arrangement when you leave. Splitting equalises every pane in that split, so three sessions side by side are three equal columns, not 50/25/25. Double-clicking a divider restores a split to its original sizes.",
      },
    ],
  },
  {
    slug: "six-acp-agents",
    title: "Six ACP agents",
    date: "2026-09-01",
    area: "Agents",
    summary:
      "The generic ACP adapter now covers six agents, with modes and models read from configOptions and written back on the same channel.",
    body: [
      {
        kind: "p",
        text: "ACP is one protocol with several implementations that disagree about where a session's configuration lives. Realm was reading modes and models from the place the specification suggests rather than the place the agents use.",
      },
      {
        kind: "p",
        text: "Both now come from `configOptions`, and changes are written back on the same channel. That is what made the mode chip in the prompter mean anything for these agents. Gemini is offered again as a result.",
      },
    ],
  },
  {
    slug: "model-picker",
    title: "A model picker that leads with the model",
    date: "2026-09-01",
    area: "Agents",
    summary:
      "Rows are model-first rather than (harness, model), the harness moved to its own chip, and a favourites shelf sits above the list.",
    body: [
      {
        kind: "p",
        text: "The picker had been organised around the harness, which is the part of the choice a person makes once a week. The model is the part they change several times a day.",
      },
      {
        kind: "p",
        text: "Rows now lead with the model and carry the real provider mark. The harness moved out to its own chip in the prompter, where it can be changed without reopening the model list.",
      },
      {
        kind: "p",
        text: "A favourites shelf and a top rail sit above the catalogue, and the picker can be asked who made a model rather than only what it is called. The highlight anchors to a row rather than to a slot, so it cannot end up pointing at whatever moved into position.",
      },
    ],
  },
  {
    slug: "v0-3-0",
    title: "Realm v0.3.0",
    date: "2026-09-01",
    version: "v0.3.0",
    area: "Release",
    summary:
      "Claude Fable 5.1 as the Claude default, a rich-text composer draft, and an icon picker whose popover is anchored where it was opened.",
    body: [
      {
        kind: "ul",
        items: [
          "Claude Fable 5.1 added to the model picker, as the Claude default.",
          "The composer's draft renders as rich text rather than as a plain textarea.",
          "The icon picker's popover is anchored to its trigger, with menu and style tests covering it.",
        ],
      },
    ],
  },
  {
    slug: "v0-2-0",
    title: "Realm v0.2.0",
    date: "2026-09-01",
    version: "v0.2.0",
    area: "Release",
    summary:
      "Space icons from a per-profile library, AskUserQuestion as a real question card, Markdown in thinking blocks, and a configurable send key.",
    body: [
      {
        kind: "ul",
        items: [
          "Space icons can be generated or uploaded, from a per-profile icon library reusable by every space under it.",
          "Thinking blocks render as Markdown, so an agent's headings, lists and code fences stop reading as literal syntax.",
          "`AskUserQuestion` gets a question card with the actual choices, rather than an Allow / Deny gate over a JSON blob. The chosen labels persist, so a replayed transcript records what was answered.",
          "Image attachments show a thumbnail in the transcript instead of only a filename.",
          "An unstarted session can be moved to another space from the sidebar, re-homing its environment and tearing down any terminal rooted at the old working directory.",
          "The composer's send key is configurable: Enter, or ⌘/Ctrl+Enter to free plain Enter for newlines.",
          "The notifications list reads as hairline-separated rows rather than a stack of background pills.",
        ],
      },
      { kind: "h", text: "Fixed" },
      {
        kind: "p",
        text: "Streaming ids were retired on an interim `assistant` notification, which can arrive per completed content block. A thinking block followed by text therefore splintered every remaining delta onto its own id.",
      },
    ],
  },
  {
    slug: "v0-1-0",
    title: "Realm v0.1.0: the first installable build",
    date: "2026-09-01",
    version: "v0.1.0",
    area: "Release",
    summary:
      "The first version of Realm anyone could install: the Universe shell, the MCP gateway, browser panes, orchestration, global search and session forks, packaged as a macOS app.",
    body: [
      {
        kind: "p",
        text: "v0.1.0 collects the first sixteen plans. It is the point at which Realm stopped being a repository you ran with `pnpm dev` and became an application you install.",
      },
      {
        kind: "ul",
        items: [
          "The Universe shell: scoped tools, pages, notifications and settings.",
          "The MCP gateway: agents reach servers only through Realm.",
          "The browser pane, and browser agents.",
          "Orchestration: Realm as the coordinator between sessions.",
          "Global search, and session forks.",
          "SkillSync, MCP connections and the memory manager.",
          "Real model catalogues for Codex and Cursor.",
          "Distribution readiness, and Realm as an installable macOS app.",
        ],
      },
    ],
  },
  {
    slug: "mcp-gateway",
    title: "The MCP gateway: agents reach servers only through Realm",
    date: "2026-08-31",
    area: "Platform",
    summary:
      "One Streamable HTTP gateway inside realm-server. Every MCP call an agent makes goes through it, which is how the credential stays out of the agent.",
    body: [
      {
        kind: "p",
        text: "The usual arrangement gives each agent its own MCP configuration and its own copy of every token. That is one credential store per harness, and no single place that can say what was called.",
      },
      {
        kind: "p",
        text: "Realm runs the gateway. Servers are configured once, connected once, and every agent reaches them through Realm, so the agent never receives the token and there is one call log rather than four.",
      },
      { kind: "h", text: "How it is exposed" },
      {
        kind: "code",
        text: "agent  ->  realm-server (gateway)  ->  MCP server\n                      ^\n       credentials, scoping, call log",
      },
      {
        kind: "p",
        text: "The gateway listens on port 0 and reports the port it was given, so nothing collides with whatever else is running. Tools are scoped per space: a space that has not asked for a provider does not see it.",
      },
    ],
  },
  {
    slug: "browser-pane",
    title: "The browser pane, and browser agents",
    date: "2026-08-31",
    area: "Browser",
    summary:
      "A real browser as a pane kind, drivable by an agent, laid out without an overlay so it obeys the same split grammar as everything else.",
    body: [
      {
        kind: "p",
        text: "An agent that can read a page is a different agent from one that can only be told about it. The browser pane makes the page a first-class object in the workspace rather than a screenshot pasted into a prompt.",
      },
      {
        kind: "p",
        text: "It is laid out without an overlay, which is what lets it split, resize and persist like a session or a terminal instead of floating above the grid pretending to.",
      },
      {
        kind: "p",
        text: "Browser agents drive it through the same tool surface a person drives it with (navigate, snapshot, act by reference, read, screenshot), so what the agent did is reconstructable afterwards.",
      },
    ],
  },
  {
    slug: "worktrees-and-checkpoints",
    title: "Worktrees, a diff pane, and checkpoints",
    date: "2026-08-31",
    area: "Workspace",
    summary:
      "An environment split that gives a session its own worktree, a diff pane to review what it did, and checkpoints to undo it.",
    body: [
      {
        kind: "p",
        text: "Two agents in one checkout edit each other's files. Giving a session its own Git worktree makes parallel work possible without either of them noticing the other.",
      },
      {
        kind: "p",
        text: "The diff pane is where the result gets read. Diffs use colour plus signs, line structure and labels (colour alone never carries add or delete state), and they take the full useful width rather than a centred column.",
      },
      {
        kind: "p",
        text: "A checkpoint taken before a long run is the thing that makes letting one loose reasonable. Restoring is itself undoable.",
      },
    ],
  },
  {
    slug: "attachments",
    title: "File attachments in the prompter",
    date: "2026-08-31",
    area: "Agents",
    summary:
      "Files attach to a message as chips, dropped anywhere on the session pane, drawn as what they are rather than as one glyph for everything.",
    body: [
      {
        kind: "p",
        text: "Attachments arrive as chips on the prompter and stay chips in the sent message, so a transcript records what a question actually carried.",
      },
      {
        kind: "p",
        text: "A drop lands anywhere on the session pane rather than on a target you have to find. Each attachment is drawn as what it is (an image, a PDF, a spreadsheet) instead of the same glyph repeated, and a tile opens the file it is a picture of.",
      },
      {
        kind: "note",
        text: "Where a provider will silently drop a file, the composer says so before you send. Where the agent handles it itself, it says nothing. By the third session, nobody reads a note that appears every time.",
      },
    ],
  },
  {
    slug: "the-realm-mark",
    title: "The Realm mark",
    date: "2026-08-31",
    area: "Interface",
    summary:
      "A spectral ring set into a macOS squircle: layered spaces with the front room lit, shipped as SVG source and a macOS icns.",
    body: [
      {
        kind: "p",
        text: "The mark is layered spaces with the front room lit. It is the product's own mental model rather than an abstract glyph.",
      },
      {
        kind: "p",
        text: "It is built on Apple's icon grid: a 1024 canvas with an 824 superellipse, drawn as a fifth-order superellipse so its diagonal extent matches macOS's continuous corners rather than approximating them with a rounded rectangle.",
      },
      {
        kind: "p",
        text: "The animated version on this site is the same composition compiled to WGSL and run on the GPU: the bright head of the ring sweeps round, the hue drifts, and the icon tilts toward the pointer with its rim light following.",
      },
    ],
  },
  {
    slug: "the-prompter",
    title: "Grayscale ink, the prompter, and instant sessions",
    date: "2026-08-28",
    area: "Interface",
    summary:
      "The composer became the prompter: one surface carrying model, mode, workspace and context. Starting a session stopped being a form.",
    body: [
      {
        kind: "p",
        text: "The ink ramp went grayscale, with the space's colour reduced to an accent. A workspace tinted end to end by whichever colour a space was assigned is a workspace that cannot show state.",
      },
      {
        kind: "p",
        text: "The prompter collects everything that changes what the next send means (provider, model, mode, workspace, connectors) beside the thing you type, rather than in a settings sheet two clicks away.",
      },
      {
        kind: "p",
        text: "Starting a session became immediate. The sheet that used to ask four questions first now asks none: type, and the session exists.",
      },
    ],
  },
  {
    slug: "session-shell",
    title: "Full-bleed panes and a command layer",
    date: "2026-08-27",
    area: "Interface",
    summary:
      "The topbar was retired, panes run edge to edge with hairline dividers, and a global keyboard layer with a real command palette took over navigation.",
    body: [
      {
        kind: "p",
        text: "The topbar was chrome above chrome. Retiring it gave the panes the whole window, separated by hairlines rather than by margins.",
      },
      {
        kind: "p",
        text: "The command palette covers all spaces, orders by recency, starts one-shot sessions, and searches honestly: it does not claim a match it cannot open. Menus became keyboard-first, and hotkeys learned to keep out of the way of a focused terminal.",
      },
      {
        kind: "p",
        text: "Sessions gained inline rename, a pane menu, a git context row and durable drafts; the RPC socket reconnects with backoff and catches up on the events it missed rather than resetting the view.",
      },
    ],
  },
  {
    slug: "flat-shell",
    title: "Panels, Arc-true navigation, and a flat material",
    date: "2026-08-27",
    area: "Interface",
    summary:
      "Tabs became panels, the sidebar became the open set with close and delete finally distinct, and the glass material was replaced with a flat frame/panel/raised ladder.",
    body: [
      {
        kind: "p",
        text: "The shell had been built on glass and vibrancy. It was replaced with a flat three-step material (frame, panel, raised) because translucency was carrying decoration rather than depth, and depth is what a pane grid needs.",
      },
      {
        kind: "p",
        text: "One item per layout leaf replaced tabs, with a silent migration for existing layouts. The sidebar became the open set: an OPEN group and a SPACE group, with closing a pane and deleting its session distinguished rather than conflated behind one X.",
      },
      {
        kind: "p",
        text: "A sidebar item can be dragged onto a panel edge to split there, with the legal drop zones pinned by test rather than by feel.",
      },
    ],
  },
  {
    slug: "codex-and-acp",
    title: "Codex and ACP adapters",
    date: "2026-08-24",
    area: "Agents",
    summary:
      "Realm stopped being a Claude client: a shared NDJSON JSON-RPC transport, a Codex app-server adapter, and a generic ACP adapter covering Cursor and Gemini.",
    body: [
      {
        kind: "p",
        text: "One stdio transport is shared by both families. Above it sit pure mappers (Codex app-server notifications to session events, ACP `session/update` to the same). They are what lets the transcript be written once rather than three times.",
      },
      {
        kind: "p",
        text: "The Codex adapter runs against a single shared app-server connection with per-thread fan-out, and never leaves a server request unanswered. Streamed text is kept when a turn is interrupted, rather than discarded with the interruption.",
      },
      {
        kind: "p",
        text: "The ACP adapter confines its `fs/*` handlers to the session's working directory, and cancels a permission raised during teardown instead of leaving it dangling.",
      },
      {
        kind: "note",
        text: "Covered by a live end-to-end check against the real CLIs, not only against fakes. An adapter that only ever meets a fixture is an adapter for the fixture.",
      },
    ],
  },
  {
    slug: "arc-sessions",
    title: "Arc-style spaces, and the first agent sessions",
    date: "2026-08-17",
    area: "Agents",
    summary:
      "Spaces got colour, ordering and a swipeable strip driven by real trackpad phases. Realm also ran its first agent session, on the Claude adapter.",
    body: [
      {
        kind: "p",
        text: "The sidebar became a space strip you can swipe between, driven by native trackpad phases through a CGEventTap rather than by accumulated wheel deltas, so it tracks a finger the way macOS Spaces does and can be reversed mid-gesture.",
      },
      {
        kind: "p",
        text: "Underneath, the first agent session: an adapter interface, a message mapper, a sessions store and a session pane with a transcript, tool cards, permissions and a composer.",
      },
      {
        kind: "p",
        text: "Session status reached the sidebar, titles came from the first message, and a permission left dangling by a relaunch stopped blocking the session it belonged to.",
      },
    ],
  },
  {
    slug: "foundation",
    title: "The foundation",
    date: "2026-08-17",
    area: "Platform",
    summary:
      "The first commits: a pnpm monorepo, typed contracts, realm-server on SQLite and WebSockets with node-pty terminals, and an Electron shell with a split-tree pane host.",
    body: [
      {
        kind: "p",
        text: "Realm starts as four pieces that have not changed shape since.",
      },
      {
        kind: "ul",
        items: [
          "**contracts**: ids, entity schemas, layout-tree operations and an RPC envelope with method and event registries. Everything else is typed against this.",
          "**realm-server**: a `node:sqlite` database with append-only migrations, stores for profiles, spaces, projects and items, a WebSocket RPC server with broadcast, and a node-pty terminal manager.",
          "**desktop**: an Electron shell that spawns the server, a typed WebSocket client, a split-tree pane host, and terminal panes on xterm.",
          "**ui**: the icon wrapper and the palette-from-colour theme engine.",
        ],
      },
      {
        kind: "p",
        text: "Layouts persist and terminals respawn on boot, which is the property everything since has had to preserve: what you leave open is what you come back to.",
      },
    ],
  },
]
