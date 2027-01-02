# Changelog

## v4.0.1 - 2027-01-02

Boards stay visible during edits, and setup gives you more ways to make Realm yours.

- Boards keep the last preview visible until the updated screen is ready. Layers opens automatically when there’s room. Select a layer to find its card.
- Choose a Dock icon and a background during setup or in Settings → Appearance. Pick None for a plain background. Aurora joins the icon collection for Realm 4.
- Realm’s flat logo now appears on the app icon and every Dock variant. Your existing color choice carries over.
- Library and Documents show the grid indicator while views load. New messages, tool calls and status updates fade in as they arrive. Reduce Motion keeps them still.
- If your workspace stalls while opening, Realm offers Retry so you can reload the window without interrupting your agents.

## v4.0.0 - 2026-12-31

Work with your agent on a board, talk through a task by voice, or run and edit a notebook where you read it.

### Boards

- Put screens, notes and images on a board beside a session. Group screens into sections, connect them with labeled arrows and keep variants together.
- Select an element to edit it in the inspector. Place components from the Library, edit an instance or detach it to make a version of your own.
- Pin a comment to a card or element. **Build this** puts the selected screens in a draft for the session beside the board.
- Import frames and components from Figma. Realm keeps elements editable where it can and falls back to an image when it can't reproduce the design closely enough. Refresh an imported frame to update its card in place.

### Agents and sessions

- An agent can put an interactive view in a reply. Open it in a tab or save it to the Library. A view can show live test results, sub-agents and spend.
- Start a voice conversation from the prompter. Choose a voice, reading speed and hands-free behavior in Settings.
- See nested sub-agents and which ones need help. Leads can answer their sub-agents' questions, handle approvals and stop a sub-agent.
- Open the menu on a session's title to start a side chat, fork the session, merge back or mark it unread.
- Organize sessions into sidebar sections. Open a session in a separate window and move it back to the main window.
- The start screen shows what's waiting for you, what's running and what's ready. Choose **Just the ask box** in Settings if you prefer the greeting alone.

### Prompter and transcript

- Attached images line up with the text past the + button. The queue, sub-agents and FYIs share a pill beside Review. Open it to slide the tray up from behind the prompter.
- Turn on **Format as you type** to see quotes, code and inline chips as you write. It’s off by default.
- Sent messages show Markdown formatting and teammate icons on mentions. Code blocks show the language icon where available.
- A thought appears above the work it led to. When a tool reads a picture or PDF, you can see a preview under that step.
- Files from one reply share a card. If a file changes while you're looking at it, **Refresh for latest** lets you choose when to show the new version.
- The sidebar matches the panes. Linux and Windows use solid backgrounds so light mode stays light.
- Quick Chat shows a drop outline around the whole window when you drag a file over it.
- Wallpaper dots stay behind messages. Moving a card between columns follows your Reduce Motion setting.

### Documents and setup

- Run notebook cells, edit them in place and save the results back to the notebook file.
- Find and replace text in the code editor. Marks beside the scrollbar show where the matches are. Command-F also searches the terminal, Settings, Schedules and Connections.
- Browse long PDFs with the page map. Ask an agent to show a page and mark it temporarily.
- Markdown files outside the space resolve relative image paths. Reopening LaTeX export while the menu is closing keeps the new menu open.
- The video player uses two inward arrows to exit full screen.
- Setup takes you to **Bring your work with you**. Realm scans past sessions in the background and imports them in batches. It can install Codex without Node or Homebrew.
- The startup window follows your theme. The Library can remove incorrect file references from older turns without deleting the files.

### Computers and usage

- When an SSH host key changes, you can review the new key in **Edit**.
- For existing Blaxel sandboxes, edit settings and preview ports from **Edit**. Adding a new Blaxel sandbox is still unavailable.
- Usage shows Antigravity token counts and plan limits, along with an estimate of water use based on token counts.
- Bundled skills update automatically if you haven't edited them. If you've made changes, Realm offers the update.

## v3.2.3 - 2026-12-28

<!-- tour: https://realm.computer/tour/3-2 -->

Fixes for long PDFs, the spaces rail and tab names.

### Fixed

- A PDF's page bar shows the whole page number. In a file of 100 pages or more, page 589 read "58 of 600".
- The spaces in the rail keep scrolling when the gap between two spaces passes under the pointer. With many spaces, the list could stop until you moved the pointer.
- Hovering a tab fades its name only where the close button covers it. A short name like "Computers" lost its last letters on hover even in a wide tab.

## v3.2.2 - 2026-12-28

<!-- tour: https://realm.computer/tour/3-2 -->

Approvals now show exactly what you're allowing, along with fixes for readability, tabs, teammates and cloud computers.

### Fixed

- A command approval is titled with the command it would run, on the card, the popup, the terminal line and the Mac and phone notifications. The agent's reason is still shown under it.
- A file-change approval from Codex names the files it changes. When allowing it also lets the agent write to a folder, every place the approval shows up says which folder.
- Section labels and timestamps were hard to read in dark mode, and in some themes imported from VS Code. They now have enough contrast in every theme.
- Show all tabs works from the keyboard: Tab reaches a row's close button, and Delete or Backspace closes the row. A tab strip you scrolled by hand stays put when a tab opens or closes.
- With "Tell me" set to "When the work is done", asking a teammate that was already busy with someone else's work told you it was done straight away. Now Realm waits until that work actually finishes.
- A page opened while Realm was still switching spaces could vanish once the switch finished.
- Stopping a cloud computer that was already stopped no longer resets its "stopped since" time, and a computer that may still be billing keeps its warning through Stop and Start.
- Choosing a computer size that isn't on the list is refused before anything is asked of the cloud provider.
- A sub-agent's Report row no longer shows a raw tag from the Claude CLI.
- The captions in Settings show in full.
- Choosing a run on a space's Tasks page no longer fades out the previous one, and a folder you visited that has since been deleted says so.
- The window's top-right corner is no longer left unpainted when the side panel is open.

## v3.2.1 - 2026-12-27

<!-- tour: https://realm.computer/tour/3-2 -->

Going back to a long chat no longer holds up the window, and an agent waiting on a pull request hears about a failed check right away.

### Improved

- An agent waiting on a pull request's checks hears about the first one that fails, where it used to wait for every other check to finish. It also waits for runs started by hand on the request's latest commit, such as live checks, which GitHub doesn't list on the request.

### Faster

- Going back to a very long chat held up the window for about 0.4 seconds. Now it's under a tenth of a second: rows far from where you left off are laid out a few at a time once the chat is showing.
- Pointing at a row in the sessions sidebar takes less than half the style work it did. The end of the row's title now clears from right to left as its buttons appear.

## v3.2.0 - 2026-12-26

<!-- tour: https://realm.computer/tour/3-2 -->

Run sessions on a Linux computer you already have or one Realm makes for you in Google Cloud, and see what every teammate is working on, what it's waiting for and what it costs.

### New

- **Sessions on another computer.** Pick a computer from the chip under the prompter, then a project on it. The session runs there and you follow it from your Mac. Once a session has run, it stays on that computer. Sub-agents it starts there show up on your Mac, with their questions and approval cards.
- **Add a Linux computer you have.** Choose Add a computer… and pick one from your SSH config, or type its address. Realm shows you the computer's fingerprint before it connects to a new one, makes its own key and keeps it in your Keychain. Your SSH files are only read. If a step fails, you can read the log and try again from that step, or come back to it later in Settings ▸ Devices.
- **Google Cloud computers.** Realm can make one and set it up for you, in small, medium or large. You can change the size later from Edit.
- **They stop themselves.** A Google Cloud computer Realm makes stops after 30 minutes with nothing running on it. Choose anything from 15 minutes to 4 hours, or turn it off. Computers you made before 3.2 stay on until you set a time in Edit. If you message a session on a stopped computer, the message waits and Realm gives you a Start button.
- **Your code and sign-ins, over there.** Clone this space's repo, or any other, onto the computer from the project chip. You can sign in to GitHub, Claude and Codex on it from Realm too.
- **Edit a computer.** Settings ▸ Devices shows how long each one has been up and what it costs an hour. Start it, stop it, rename it or update Realm on it. Remove lists exactly what will be deleted first.
- **Computers left behind.** If Realm made something in your cloud account and couldn't finish or remove it, Settings ▸ Devices keeps it in its own list so it doesn't go on billing you unseen.
- **The team board.** A space's Team page opens on its open work, grouped by who acts next. Waiting on you comes first. Each row says where the work stands in plain words, like "Checks failed" or "Ready to merge", and opens the pull request when you click it. Finished work stays under Done this week.
- **What each teammate costs.** See a teammate's cost for today, 7 days or 30 days, split into its own chat and the sessions it started, with how often it was woken and by whom. The Team page ranks everyone. Costs use API list prices.
- **Updates that install themselves.** Press ⌘Q while nothing is working and Realm installs the update it has downloaded, then comes back in the menu bar. This is on unless you turn it off in Settings ▸ General ▸ Updates.
- **Tabs like Safari's.** Tabs in the side panel and in Documents share the width evenly. When they run out of room, Show all tabs lists every one.
- **Back and Forward in Documents.** Step through the folders and files you've opened, with the buttons or ⌘[ and ⌘]. A path bar shows where the open file lives, and you can click any folder in it.

### Improved

- With notifications set to "When the work is done", a team tells you once, when all of it is finished. It used to notify you at almost every turn.
- The files a reply names sit together in one panel, a row for each, and nothing jumps when you point at them.
- Menus inside the app are Realm's own now. They stay clear of web pages, and you can type a letter to jump to a row.
- Hovers ease in and out across the app, and buttons that appear on hover fade in where they are.
- The box of waiting messages above the prompter folds when you click anywhere along its top.
- The sessions sidebar is a rounded sheet like the panes beside it, and the session background is a little dimmer in dark mode.
- When Codex asks for approval, the request comes to you. Codex 0.180 can pick its own reviewer on some setups, so Realm now names you every time.
- An agent driving Realm's own window can't use the controls that would raise its access, such as creating a scheduled task.
- Quitting Realm fully ends every agent it started.
- Your messages to a teammate go ahead of messages from other agents. Those now go in together as one turn and fold into one row.
- Messages waiting in a queue survive a restart. Yours come back marked "From before the restart" and wait for you to press Send now.
- A teammate can leave another one a note without waking it. The note is read with the next turn, or you can send it now.
- Sub-agents over the limit wait their turn and show their place in line. They used to be refused. Set how many run in Settings ▸ RAM ▸ Working at once, or leave it on Automatic.
- Agents waiting on a pull request share one check with GitHub, so they no longer each keep asking.
- If another agent's note arrives with your message, changing access, teammates or schedules asks you first, even on Full access.
- Messages, answers and Stop wait while a computer is out of reach and are sent once when it's back. Files over 50 MB are left off, with a note saying so.
- Realm on another computer updates itself when nothing is running there. If the new version doesn't start properly, it goes back to the old one.
- Access tokens for your computers moved from a file into the Keychain. If you go back to 3.1, you'll need to make each computer's token again.

### Faster

- Quick chat no longer uses your processor and graphics while it's hidden.

### Fixed

- A divider's tooltip could open while you dragged it and stay on screen.
- Starting several agents at once in the same repository could make one of them fail.
- A message sent right after Stop could sit in the queue and never go out.
- With Codex and other agents besides Claude, messages you had queued went out as soon as you pressed Stop. They now wait until you've sent something new.
- Opened over a split, the full-window viewer let the lines between the panes show through, and a video changed size as it started.
- In light mode with a background on, the right pane could have a near-black edge along its top and left.
- With a background on, the top of a session looked see-through under its bar.
- In light mode, some buttons in Settings were so faint they read as plain text.
- The prompter's placeholder was cut in half in a narrow pane.
- Commands like ffmpeg put up the card for generating a picture or video.

## v3.1.2 - 2026-12-25

<!-- tour: https://realm.computer/tour/3-1 -->

Dragging the side panel or a split over a background picture is smoother, and a message sent right after Stop is no longer cut short.

### Improved

- A sub-agent with its own worktree starts from the latest main branch when your folder has no commits of its own, and it says which commit it started from. Before, it started from your folder's commit, even if that was far behind. If your folder has its own commits, nothing changes.

### Faster

- Dragging the side panel's edge or a split dropped frames whenever the chat had a background picture behind it, Wave included. It's smoother now. The side panel went from 50.2 to 64.8 moves a second and a split from 27.1 to 41.4, measured against 3.1.1 over four launches each.

### Fixed

- If you pressed Stop and sent a new message straight away, the stopped turn's late result could end the new message early. It's ignored now.
- In setup, a long line from an install pushed both agent cards past the right edge of the sheet. The cards stay inside it and the line is cut short.
- An answered permission card snapped away when you pressed Deny. It fades out now, the way it does for Allow.
- In a narrow pane, the folded line above the prompter could cut a word in half beside "1 needs you", so it read "8 su…". The word is dropped whole now and the count stays.
- A sub-agent working in its own worktree could list nearly every file in the repository in its report. It lists only the files it changed, up to 40, then a count of the rest.
- With a background on, an empty split pane was grey in light mode. It matches the theme now.

## v3.1.1 - 2026-12-25

The chat and the side panel float as their own sheets, a new Realm starts on a blue and pink wave, and pages settle in where they used to cut.

### Improved

- **The chat and the side panel float.** Each is its own sheet now, with a small gap around it and the same small rounded corner on all four corners. The sidebar and full pages like the Library and Settings use that corner too. A background picture, scrolled text and a web page all stop at the curve. To resize the side panel, drag the gap between the two sheets. A line shows down the middle of it while you do.
- **A wave for a background.** A new Realm starts on the blue and pink wave from setup, where it used to start with no background at all. It's called Wave and it's first in Settings ▸ Appearance ▸ Background, with a lighter picture for light mode and a deeper one for dark. If you already saved a background, Off included, it stays as it was. "Original colours" is gone: a picture keeps its own colours in an empty new session and takes your theme's tint once you send a message. Off now gives you solid panes, where the desktop used to show through.
- **Pages settle in.** The Library, Connections, Schedules, Pull requests, Settings, a space's page and your profile open with a small rise and fade, and so does each section inside them. Before, they cut. A new session's greeting rises in the way an existing chat's messages do, and you can type from the first frame. With Reduce motion on, pages only fade.
- Opening a sub-agent shows Realm's loading grid while its log is read, with Stop still in reach. If the read fails it says so and offers Try again. A sub-agent that no longer exists says "This sub-agent is gone", where the tab used to drop back to the list without a word. The Sub-agents label at the top goes back now, like the arrow beside it.
- The Running pill has Realm's rounded-square corners, folded and open. It used to be a capsule.

### Faster

- In a long chat, folding and opening the sidebar is smoother, and pressing or letting go of the sidebar's edge no longer freezes the window.

### Fixed

- Dragging a tab or a sidebar row blanked the web page beside it for the whole drag. A picture of the page now holds its place until you drop.
- With the side panel put away, a chat's ··· button sat under the "Hide session" button. It sits beside it now.
- On the Library or any other page, clicking the tile of the space you're already in did nothing. It takes you back to your sessions.
- In the Team and space menus, Edit teammate and Group sessions by had no icon, so their text sat out of line with the rows around them. They have one now.
- In setup on a Mac without Node.js, Codex's notice and its Get Node.js button were drawn on top of the Codex row. They sit under it now.

## v3.1.0 - 2026-12-24

<!-- tour: https://realm.computer/tour/3-1 -->

Jupyter notebooks open as notebooks, Realm watches your pull request for you, browser panes get incognito tabs, and typing / opens a new menu.

### New

- **Jupyter notebooks.** A notebook opens as a page of cells and outputs, where it used to open as raw JSON. Markdown and math are drawn, code is highlighted, and tables, plots and errors show as they would in Jupyter. Switch to Source to see the file itself. Notebooks are read-only for now. Thanks to Yaw for asking for it.
- **Your pull request, watched.** When your branch has a pull request, the Changes pane shows it on one line with its checks, such as "3 of 7 checks passed · 2 running". Click it and the request opens in its own tab beside the session, with its checks as they run, its reviews and its latest comments. The line under the prompter shows where it stands too, such as "PR #1072 · checks running". Realm notifies you when a request you shipped from Realm merges or a check fails, and Settings ▸ Notifications has a switch for each.
- **Incognito tabs.** Choose New incognito tab from the browser pane's + menu, or right-click a link. Realm keeps no history, cookies or sign-ins from them, and clears it all when you close your last incognito tab. Agents can't see, read or drive an incognito tab.
- **A new / menu.** Typing / in the prompter opens a short menu: up to three skills you used last in the space, each with what it does on a second line, then All skills, the session's model and permission mode, and All commands. Typing after the slash still searches everything. It opens in the middle of a message too, and every skill you pick in a message now reaches Claude or Codex. Thanks to Yaw for building it.
- **A Running pill.** A small pill shows the sessions working in your other spaces, and only while there are some. Open it for a list grouped by space, click a row to go to that session, or press Stop to end its turn. It sits in any corner or docks in the sidebar. Thanks to Yaw for building it.
- **Pin a tab.** Right-click a tab in the side panel or in Documents to pin it, close it, close the others or close the ones to its right. Pinned tabs stay at the start of the strip and come back after a relaunch.
- **A colour picker.** The Icon and colour row for a space or a profile ends in a rainbow dot. It opens a picker with a colour field, a hue slider and a hex box, so you no longer need to know a hex code. Thanks to Yaw for building it.
- The browser pane's ⋯ menu can open the page in your default browser. The menu names it, for example "Open in Google Chrome".
- Hover a link in a browser pane and its address shows at the bottom left, as it does in Chrome.

### Improved

- Files you attach show as square previews in the prompter, not pills. A picture fills its square, a PDF shows its first page, and other files show their mark with the name underneath. A queued message shows its files the same way.
- The files an agent makes in a turn sit on a shelf under its reply, pictures as square previews and every other file as its own icon.
- A finished sub-agent comes back as a short card: its state, name and time, then a one-line takeaway. Hover it for Reply, Copy, Read and Open. Read opens the full report in place.
- Queued messages and the sub-agents a session is waiting on are one line over the prompter, such as "3 queued and 4 sub-agents". Click it and it opens into two tabs, Sub-agents and Queued.
- The Documents home beside a session shows one list at a time, under a switch: This session or Library. A search covers both. A folder is one line there and in the Library: its mark, its name and its count.
- Tabs in the side panel and in Documents keep their names and scroll sideways when they run out of room. Before, they squeezed down to a letter.
- The permission card in a chat now moves the way the cards in the window's corner do. It rises in, the button you press stays pressed for a moment, and the card fades and folds away, so the chat below glides up where it used to jump.
- In a chat, text stays sharp right down to the top of the prompter and only blurs behind it. Before, the last couple of lines faded out early.
- More of the LaTeX agents write is typeset where it used to show as source: a formula written in the middle of a sentence, align and equation blocks with no delimiters, and math code blocks.
- Point at one of your own messages, or at the answer that closes an earlier turn, and Copy and Quote appear.
- A file card in a reply says "Open on the right" when you hover it, and has a Reveal in Finder button beside it.
- When a reply names a teammate, such as @review, the name shows with an icon. Click it to open that teammate's chat beside the one you're in.
- The Team header's + is now a ··· menu with Add a teammate, Edit teammate and Team settings, and each teammate row shows its own ··· when you hover it.
- When a teammate's long chat on Claude goes quiet, Realm now summarises it then, so your next message is less likely to wait for that. You see the usual "Context compacted" line. Message the teammate during a summary and the summary is cancelled, so your message doesn't wait for it.
- In Code review, a pull request's checks are a live list: failed first, then running, queued and passed, with a Log button on each.
- The account lists in Settings are redrawn. Each account is one row with its name, its status under it, and a button only when there is something to do. Rename and Remove are in a menu on the row.
- When you sort the Library, tiles glide to their new places.
- While a web page loads in an empty tab, Realm's loading grid shows in the middle of the pane. Before, the pane sat empty.
- The Mac app's icons are redrawn with squarer corners, the rail's Connections button shows two plugs pushed together, and the highlighted row in a menu follows the menu's rounded corner.
- The line that shows while an agent works has many more labels to draw from.
- The Sub-agents tab's bar no longer has an X. It only hid the side panel, and it read as closing the tab.

### Faster

- In a very long chat, dragging the side panel's edge and resizing the window no longer stutter, and pressing the edge no longer freezes the window. On one MacBook, resizing the window over a long chat drew about 5 frames a second in 3.0.9 and 38 to 52 in 3.1.
- Long chats respond faster: going back to one, pressing Deny on a permission card, and ending a turn.
- On a large Library, the page no longer goes blank while a new sort order loads.

### Fixed

- After you open Realm, reading your teammates' past sessions no longer makes the rest of the app wait. Switching sessions and everything else keeps responding while the lists load.
- When an agent drives Realm's window and sends a message through it, the message now shows as "Asked by" that session. Before, it looked like you typed it. Thanks to Yaw for the fix.
- The ··· menus at the right edge of the sidebar and of a pane opened from the button's left edge and ran out over the page. They now open lined up with the button's right edge.
- In a narrow pane, "Waiting on 1 sub-agent" broke onto several lines over the rows around it. It stays on one line now.
- Plain buttons light up under the pointer again, and darken a step more when pressed.
- In dark themes, the line along the top of the window is now as thin as the sidebar's and no longer disappears over the image viewer.
- Each Realm folder on a Mac now keeps its own cloud keys. If you run Realm from your own folder (you set REALM_HOME) and added a cloud key there before 3.1, add it once more after updating. Until you do, Usage shows that provider as not set up, with the command to run. The normal ~/Realm folder isn't affected.

### Realm Mobile

- Long formulas inside a sentence now fit the screen or scroll. Before, they were cut off. Thanks to Yaw for the fix.

## v3.0.12 - 2026-12-24

<!-- tour: https://realm.computer/tour/3-0-3 -->
<!-- duration: 1:14 -->

### Fixed

- On a Mac with a lot of history, Realm could stop responding for several seconds at a time. Switching sessions, opening a diff and loading a teammate all waited until it came back. The cause was a teammate's list of past sessions: every time it loaded, Realm read everything those sessions had ever stored. Realm now remembers the answer, so only the first load after you open the app can still take a few seconds.

## v3.0.11 - 2026-12-23

<!-- tour: https://realm.computer/tour/3-0-3 -->
<!-- duration: 1:14 -->

### Fixed

- Pictures and files saved by one session should no longer show up under another session's turn, in "Made in this turn" or the Library. That includes two sessions working in the same space. When Realm can't tell which session made a file, it shows it on neither. This applies to new turns. Entries already listed under the wrong turn stay for now.
- Opening a long chat could leave it well above its newest message, and opening a file beside a chat could do the same. Either way it stopped following new messages. A chat now opens at its newest message and keeps following new ones. If you had scrolled up, it leaves you where you were.
- With a wallpaper on, the terminal, a computer, changes, the file viewer and other panes beside a session showed your desktop through them, and so did the thin line between a chat and the pane beside it. They are solid now. Sessions still show the wallpaper.
- In a very narrow chat, the "Implement with…" button on a plan card ran past the card's right edge. The buttons stay inside the card now: the button drops to its icon when there isn't room for the words.
- In a narrow chat, the line under the newest answer that shows how long it took and the time could wrap onto the top of the plan card below it. It now pushes the card down instead.

### Faster

- Sorting a large Library responds much faster.

### Improved

- The copy of Claude that comes inside Realm can now run Claude Opus 5.6 and Claude Sonnet 5.6, and both are in Realm's own model list. A Mac with an up-to-date Claude Code already had them. If the Claude Code on your Mac is too old, Realm now uses its own copy and keeps working, and Settings tells you which install it skipped, the version it needs and how to update it. Naming "Opus" or "Sonnet" as a sub-agent's model now means 5.6.

## v3.0.10 - 2026-12-22

<!-- tour: https://realm.computer/tour/3-0-3 -->
<!-- duration: 1:14 -->

### Fixed

- "Made in this turn" and the Library could list pictures that a session in another space was saving at the same moment. A session in another space that only listed a folder no longer gets the pictures being saved in it. Sessions that share a space or a git folder can still get each other's pictures, and so can a session that opens the exact picture or names it in its reply. A fix for those is coming. Pictures already listed in the wrong place are not removed.
- The strip across the top of the window showed two colours, see-through over the session and solid over the side panel. It is one solid colour now. The Sidebar translucency setting no longer changes anything you can see.
- A sub-agent that ended on a plan sat in Needs you, waiting for an approval nobody was there to give, and the session that started it never got an answer. Its plan now goes straight back to that session.
- A long plan in the sub-agent viewer was cut off under a pale band, with no way to open it. It now fades out cleanly, and "Show full plan" opens all of it.
- In a plan with ten or more steps, the card cut the first digit off the step numbers, and "Implement with…" wrapped onto two lines in a narrow chat. The numbers show whole now, and the button stays on one line.
- With a very large Library and a Documents tab open, Realm could freeze for a few seconds at a time, over and over. That loop is gone, and typing, clicks and switching spaces no longer wait behind it. A short pause when a space first opens remains. Thanks to @yawbtng for reporting it.
- A web search in a Codex session showed as failed, with raw JSON on its card, even when it had worked. It now shows as finished, with what was searched and the results. Thanks to @yawbtng for the fix.
- The ⌘K palette was see-through, so the chat and wallpaper behind it made it hard to read. It has a solid background now. Thanks to @yawbtng for the fix.
- A file card's label showed a blue cube for every space, and the prompter's space chip drew a space's picture small inside a coloured tile. Both now show the space's own icon or picture, the way the sidebar does.
- Clicking a tab's padding, or the gap beside its speaker icon, did nothing. The whole tab takes the click now, in the side panel and in Documents.
- When Antigravity asked to run a long command, the approval card printed it twice and it ran past the card's right edge. The command shows once and stays inside the card.
- A bare realm://session address in a message came out as broken text. It is a link to that session now.
- An HTML page opened in Documents from outside your space folder showed as a plain, unstyled page, because the stylesheets, scripts and pictures beside it failed to load. They load now.
- The send button kept its full colour on an empty prompter in a new session and during setup, though it did nothing. It looks disabled now until there is something to send. A file with no text still counts.

### Faster

- A browser tab's page shows as soon as you switch to it, with no short blank wait first.
- Typing in a teammate's long chat keeps up better, and scrolling up it loads earlier messages a step at a time.

### Improved

- The approval cards in the window's bottom corner now move. A new request rises in, the button you press stays pressed for a moment, the card sinks away and the next one comes forward. With Reduce Motion on, they only fade.
- Adding a cloud machine now says, before you confirm, that Realm can't run sessions on it yet.

## v3.0.9 - 2026-12-19

<!-- tour: https://realm.computer/tour/3-0-3 -->
<!-- duration: 1:14 -->

### Fixed

- The / and @ lists open in the right place on their first frame. ([#1189](https://github.com/31Carlton7/realm/pull/1189))
- Typing / shows your skills first. ([#1191](https://github.com/31Carlton7/realm/pull/1191))
- Allow always bases its prefix on the first real program, skipping leading `VAR=` assignments and `cd` steps. ([#1192](https://github.com/31Carlton7/realm/pull/1192))
- The greeting steps aside at once when a list opens over it. ([#1193](https://github.com/31Carlton7/realm/pull/1193))
- The approval card's Allow always pills stay on one line, and its space tile looks like the sidebar's. ([#1194](https://github.com/31Carlton7/realm/pull/1194))

## v3.0.8 - 2026-12-18

<!-- tour: https://realm.computer/tour/3-0-3 -->
<!-- duration: 1:14 -->

### Fixed

- A PDF added to the Library from outside your space folder opens in the PDF reader, not as a still picture of its first page.
- Over a wallpaper, the Documents pane's row of open files no longer shows the dither at its right end while you scroll.
- Over a wallpaper, the sub-agent viewer keeps the session pane's background instead of showing the desktop through it.

## v3.0.7 - 2026-12-18

<!-- tour: https://realm.computer/tour/3-0-3 -->
<!-- duration: 1:14 -->

### New

- Type `/` in the prompter to see your skills and pick one.
- Add connection can import the MCP servers you already set up in Claude Code, Codex, Cursor and other tools.
- Import groups sessions by the project they ran in, and each group can become its own space. Sessions an earlier import left in Imported can now be sorted into their project spaces.

### Faster

- Typing stays quick while a long answer streams: answers render block by block, hidden panes stop redrawing, and the app starts with a smaller first chunk.
- Long runs with many tool calls draw only the rows near the view, so typing keeps up while they stream.
- Realm uses much less memory with many long sessions open: transcripts no window shows are let go and read back when you open them, and the sidebar stops recomputing on every event.
- Sub-agents no longer freeze a session, streamed answers arrive in smoother batches, and the database is faster.
- Realm launches faster on a remembered login PATH, treats heavy swap as memory pressure, and throttles browser panes left idle in the background.

### Fixed

- Light or Dark stays on the window after launch, instead of going back to the Mac's appearance.
- Design mode's outlines, and the picker's and annotate's, stay at 3:1 contrast against the page under them.

The first launch after updating can pause for a few seconds, once, while the database updates.

Thanks to Yaw (@yawbtng) for the performance work, slash-menu skills, MCP import and import sorting.

## v3.0.6 - 2026-12-17

<!-- tour: https://realm.computer/tour/3-0-3 -->
<!-- duration: 1:14 -->

### Fixed

- A dense PDF, such as a LaTeX math sheet, no longer freezes the window when it opens, and a long PDF scrolls smoothly.
- A PDF's ‹ › page buttons and page-number field take a click again.
- Pinch-zooming a big picture stays smooth instead of freezing Realm.
- Archiving the session in a pane leaves the pane empty, with a New session button, instead of opening a new session.
- Back from a page goes Home instead of the previous place.
- Picking a model's Default row in the model picker unpins the session's model; the tick no longer stays on the old one.
- The model picker's setup strip shows only for a Hermes whose ACP server can't start, with the command `hermes pm install --extra acp` (Hermes 0.21.6 or later). No more empty band at rest.
- A signed-out Claude or Codex signs in from its card, with Sign in with Claude or Sign in with ChatGPT, and shows a login command only where that command actually works.
- The Usage page never scrolls sideways. The Days you used Realm calendar shows the newest weeks that fit its card.
- Force Quit shows Realm's icon filling its square, with no white plate.
- Design mode, and the agent's cursor and screenshot marks, use the theme's accent and recolour when the theme changes.
- The prompter stays centred while it docks after the first send.
- session_read names each tool call's skill, file, command or address.

### Look and feel

- Every model picker row shows its agent's real logo and colour.
- Each space's glyph is drawn solid on its colour tile.
- Every sent prompt rides up from the prompter, and lands clear of the transcript's top fade.
- The side panel slides open and closed the way the session does.
- The model chip turns the name over when the model changes, and the Fast mode switch's knob slides like every other switch.
- Hovers ease in, and sidebar rows light on a see-through fill under the pointer.
- Over a wallpaper, the dither runs to the bottom of the pane and the Documents strips stand on the page's colour.
- Usage charts round each column's top. The Google Cloud logo shows the whole cloud, the Apple beside This Mac matches its label, and the loading mark's glisten is softer.

## v3.0.5 - 2026-12-17

<!-- tour: https://realm.computer/tour/3-0-3 -->
<!-- duration: 1:14 -->

### Fixed

- Typing no longer lags in a long session. Once you scroll back to the end, or click New messages, the transcript lets go of the older blocks it was holding and draws only the newest ones again.
- Settings shows its rail of sections when you open it from the first-run Ready screen.
- Hovering a model that needs setup no longer moves the model picker under the pointer.
- The sign-in panel stays inside the model picker's card at its code step.
- The sign-in code field's placeholder is readable in every theme.
- A Markdown document on a Windows drive or network path finds its relative pictures.
- On Linux without a keyring, Realm no longer stores or reads its app token with the built-in fallback key.

## v3.0.4 - 2026-12-06

<!-- tour: https://realm.computer/tour/3-0-3 -->
<!-- duration: 1:14 -->

### New

- **Chalk and Ink.** Pick a black-and-white Realm icon in Settings ▸ Appearance.

### Fixed

- The Library in the Documents pane lays out its grid on first open. With a filter active, Open the Library stays beside the heading instead of overlapping the first file.
- Pane tabs and buttons that appear on hover respond immediately. Tooltips no longer delay the hover highlight.
- The sub-agent viewer, both Documents tab strips, the machine viewer and the pinned terminal follow the session pane background.
- The server releases mounted installer images after checking them, so you can eject them.
- Disconnect works for cloud accounts signed in through the Google Cloud and Blaxel CLIs. Realm hides their machines until you reconnect and leaves your CLI sign-in active.

## v3.0.3 - 2026-12-06

<!-- tour: https://realm.computer/tour/3-0-3 -->
<!-- duration: 1:14 -->

Most of Realm is redrawn: a new window, prompter and transcript, with tool calls folded to one line. A session can read like a terminal, Markdown files open as pages you can edit, the Library has folders, filters and stars, and you can keep talking to a session while its sub-agents run.

3.0.0, 3.0.1 and 3.0.2 were never released as builds. Everything below ships in Realm 3.0.3, and it is everything that changed since 2.26.0.

### New

- **A new window.** The frame, sidebar, colours, type and icons are redrawn. The icon rail and the space column each mark where you are, and the Team heading in the sidebar opens the space's Team settings. A custom theme's colour now reaches the title bar, the rail and the rim of the frame. A space with an uploaded picture shows it edge to edge on its tile, with no colour ring.
- **A new prompter.** The prompter holds your draft, your attachments and one row of controls. Review, working status and queued messages sit above it, and the machine and workspace sit below. A new session centres the greeting and the prompter over your wallpaper. Send stays off until there's a draft or an attachment, and Tab fills the grey suggestion so you can edit it before you send. Attachment chips fold behind a +N and open in place. A waiting message shows your words first, then "Sends when this turn ends" with Edit, Remove and Send now.
- **A new transcript.** A prompt you send lands near the top, with room under it for the reply. A tool call is one line: a glyph, a past-tense verb like Read, Edited or Ran, its target, its counts and the time. Open a line and its arguments, output and diff sit on one card, with a copy button on a command and an Open in Changes link on an edit. A run of calls folds to one sentence, like "Read 6 files, ran 2 commands", and a failed call ends in a red "Failed, exit N" pill. Under an answer, copy, retry, hand-off and the thumbs share one row with the turn's time. A skill, file, sub-agent or teammate named in a message is drawn in the sentence as its mark and name, and a click opens it.
- **Terminal view.** A session can read like a terminal agent: the whole transcript in the code font, across the full width of the pane, with a `>` prompt at the foot. Your messages are `>` lines, answers start with `●`, and a tool call prints as its name and argument with its output under it. Long output shows its first 3 and last 2 lines, with a "+N lines" line that opens the rest in place. A permission prints as a line too, and with the prompt empty you answer it with y, a or n. The prompt takes pasted and attached files, / commands and @ mentions, the model's name on the status line opens the model list, and Shift+Tab steps through the modes. Turn it on from the session's ••• menu, or make it the default in Settings ▸ Appearance ▸ Sessions ▸ Session view. Chat view is still the default. Questions, plan approvals and sign-in offers keep Realm's cards in this view.
- **Native terminal.** The same menu has a third choice. Terminal view is Realm drawing the session as text. Native terminal is the agent's own CLI, the real Claude or Codex terminal app, running on the same conversation, so every command the CLI has is there. A session can't switch in the middle of a turn, and while it's in Native terminal, prompts from the prompter, teammates and your phone are refused. The agent remembers what you did there, but those turns don't show in Realm's transcript yet.
- **Markdown files read like a page.** In the Documents pane a Markdown file sits in a centred column about 75 characters wide. The details at the top of the file show as properties: dates written the way you'd say them, links you can click, lists as their items, true and false as a box. Task lists draw as checkboxes, and ticking one saves it to the file. Opened from the Library, a Markdown file from your space's folder can be edited where you read it: select text and a small bar offers Bold, Italic, Heading, Bulleted list, Link and Code, and your changes are saved to the file. A file from outside the space says Read-only.
- **The Documents pane opens on the Library.** You get the space's folders, a list or a grid, New folder, and Filter and Sort menus, kept per space. Folders open inside the pane, with Back, Forward and a breadcrumb up to the Library. Click the Documents tab and your open files show as a row of tabs under it, each with a mark for its kind of file. A PDF gets a bar for pages and zoom, and a bare URL in a document is now a link.
- **A bigger Library.** The Library's column keeps Files, Saved, Skills and Memory at the top, with each section's filters under them: Recents, Made in sessions, Added by you, Starred, kind and space. Star a file to find it again. Cards and rows say more about each file, like a PDF's page count or a video's length, and a wide window now fits up to eight files across. An HTML study guide opens in the viewer and runs there, quizzes included. A question you ask from a file's viewer is answered right there, and it only becomes a session if you save it.
- **Keep talking while sub-agents run.** A session can end its turn while its sub-agents are still working, so you can keep sending it messages. A tray above the prompter lists each sub-agent and how many are done. One follow-up that depends on their results waits in a pill above the tray, where you can edit it, send it now or remove it. A batch of launches reads as one "Started 3 sub-agents" line. The sub-agent viewer is redrawn, uses the session's own prompter, and keeps your draft and your place for each sub-agent. The sidebar lists up to five sub-agents under a session, with Show all for the rest, and a selected teammate lists its sub-agents under it too.
- **Ultra effort for Claude, and a new model menu.** Claude sessions can run at Ultra, the level above Max, on the models that report they can run it. The model menu is one searchable list grouped by maker, with one line per model, and effort, Fast mode and your account are in the same popover. The effort track lights up as you climb, with sparks at Max and Ultra. In the prompter the model chip is plain text, and only the effort word carries colour.
- **Goal is a prompter mode.** The prompter has four modes, Build, Plan, Ask and Goal, and one is on at a time. Choose Goal in the "+" menu, or type /goal and your next message becomes the objective. Goal runs with Build's permission.
- **Design mode in the browser pane.** One Design button in the browser toolbar turns it on. Click an element on a live page and change its text, type, colour, spacing or shape in the inspector beside it. The page updates as you type. On a local page, Send to prompter hands your edits to the session as a change request. On any other site the edits stay until the page reloads, and Copy changes copies them as CSS. Ask about this element opens a small prompter right under the element you picked, and the agent's edit lands in the file. Versions, undo and redo are in the inspector.
- **More in the browser pane.** Chromium's DevTools open docked inside the pane, from the browser bar, with ⌥⌘I or with Inspect Element. The new tab page has a compact address field and a Tools list with each tool's keys. A tab that's making sound shows a speaker you can click to mute it. Right-click a tab for Close, Close others and Duplicate.
- **Approvals in the window's corner.** A request an agent is blocked on shows as a card in the bottom-right corner of the window when its own card isn't on screen. The newest is in front with a count of how many are waiting. Allow and Deny answer it right there, and ⌥⌘↵ allows the front card. On a Claude shell command, Allow always asks what it should cover: this command, every command with the same prefix, or any command. Settings ▸ Notifications ▸ Approval popups turns the cards off.
- **Find with ⌘F.** A bar opens at the top of the session and highlights every match. ↵ and ⇧↵ step through them. A This session / All sessions switch widens the search to every session in the space, and picking a result opens that session on the same words.
- **File cards in replies.** A reply can name its main files, and each one shows as a card. Under a turn, a Made in this turn row shows up to three of the files it made or changed, with a +N for the rest. The session summary lists the first five outputs, and See all opens an Outputs tab with every file the session made.
- **A new image viewer and video player.** A picture sits on a dotted canvas inside the window's frame. Scroll or pinch to zoom at the pointer, and drag, hold Space or use the middle mouse button to pan. Mark up with a pen, highlighter, arrow, box or text, with Undo and Save copy. A switch under the viewer's prompter picks what your message does: Ask answers on the viewer, Edit asks the agent for a new version that comes back beside the original as v2, and Send to session takes it to a session you choose. The video player has back and forward 10 second buttons.
- **Tables you can expand and copy.** Tables in a session and in a document are one card with shaded rows. Expand opens a table full width in a sheet, and Copy gives you Markdown or CSV.
- **Ask about a pull request without leaving the page.** On the code review page, Ask shows its answer right there, above the prompter. Save as a session keeps it and leaves you on the page, and Open in new session keeps it and takes you there.
- **A new Usage page.** Settings ▸ Usage shows spend by engine, a chart you can step through with the keyboard, plan limits, where the spend went, your heaviest sessions and a monthly budget. Each Codex account you're signed in to gets its own plan limits. Codex runs that Realm didn't start, like ones from the Codex app, show as their own "Codex outside Realm" series and aren't added to your totals. Every breakdown has a Runtime column.
- **Settings and Profile, redone.** Every Settings page follows the new design. Engines is a grid of tiles, and each opens a sheet with Update, Accounts and Health. Passwords puts search first and lists passwords and passkeys together. Permissions groups what Realm can ask macOS for into cards, with one Ask for all button. RAM opens on a gauge of your Mac's memory. In Space settings, Team has its own page, and Skills and Memory look like their Profile pages. You shows your year as a heat grid.
- **A new Connections page.** Your connections are one list with filters and brand tiles, and an add sheet. Opening one puts its detail beside the list: status and Reconnect, which spaces it's available in, its permissions, and each tool with its own allow checkbox.
- **Antigravity as a Gemini engine.** Antigravity, Google's `agy` CLI, is in the model picker ahead of the Gemini CLI, with its own multicolour mark and each model's own thinking levels on the effort track. Run `agy` once and sign in with a personal Google account first. A Google Workspace account is refused when you send a prompt, and Realm shows the sign-in hint when that happens. The Gemini CLI stays as the API-key route.
- **Nine more skills ship with Realm.** They are deslop, ship-feature, heavy-work, app-store-review, swiftui, app-growth, mac-upkeep, mac-app-design and ios-hot-reload. A space turns on only the ones that fit it: a space with a git checkout gets the code skills, and one with an Xcode project or a Swift package gets the Apple ones. mac-upkeep, mac-app-design and ios-hot-reload stay off until you turn them on. On an install you've upgraded, the skills you already had stay on everywhere.
- **A new first run.** Onboarding is replaced, and pairing your phone happens in the same dialog. It can import your past Claude Code, Codex and Cursor sessions in the background, matched to your spaces by the folder they ran in. A session is never imported twice.
- **New themes.** Absolutely is a new built-in theme in dark and light, with a clay accent and purple skill chips. Nord has a light face, and Quiet is a new light theme. A theme can now set its own colour for skill chips.
- **Your wallpaper, quieter.** Once a session has begun, its wallpaper sits behind it as a one-colour dither in the theme's own hue. It keeps its colour in an empty new session. If you want a picture's own colours back, turn on Original colours in Settings ▸ Appearance.
- **Side panel tabs in the title bar.** The side panel's tabs and its "+" share the window's top row, so everything under them moves up a row. A new button there slides the session away so the side panel takes the whole window, and the session rides along as a pill with a Show button.
- **Group the sidebar by teammate.** The sidebar column's ··· menu starts with Group sessions by. Project is the default and looks as it did. Teammate lists each teammate's own sessions under it, then Your sessions.
- **iPhone Duo in 3D.** The simulator pane shows an iPhone Duo as a 3D model with the live screen on it, and taps on the screen reach the device. Closed, Book and Open fold it. Drag its body or the space round it and it turns, then settles facing front.
- **Hot reload in the simulator.** With the new ios-hot-reload skill, an agent can reload a saved Swift file into an iOS app running in the simulator without rebuilding it. So far it has been tried on Realm Mobile only, and it takes a one-time Debug setup in the Xcode project.
- **The meeting assistant at the notch, and quick chat as one capsule.** The meeting assistant hangs from the top centre of the main display, and while it's open what you type goes to it and not to the app in front. Quick chat opens as one small bar in the bottom-right corner of the display, and its card has one space picker beside Save to space. Quick chat now shows in screenshots and recordings unless you turn on "Hide the quick chat from screen sharing" in Settings ▸ Keys ▸ From anywhere. The meeting assistant is always left out of captures.
- **A new What's new.** After an update, a sheet shows one list you scroll, with this release's changes at the top and every earlier release under them.
- **Cloud machines, a first piece.** Settings ▸ Devices has a Cloud machines section for Google Cloud and Blaxel, and the machine chip under the prompter opens a menu with Add a computer. Both use the sign-in already on your Mac, and Realm never reads or stores its credentials. Add shows the machine's size and what it costs before anything is made, and Remove asks first. A session can't run on a cloud machine yet, and a machine costs money until you remove it. A Cloud card on Settings ▸ Usage reads Google Cloud, AWS and Blaxel spend and lists the machines that are up. Where Realm reads a provider's spend with a key of its own in your Keychain, Disconnect on that row removes the key, in Usage and in Devices. It asks first, and your CLI sign-in and your machines stay.

### Improved

- Buttons, fields, tabs and pills are flat. No control blurs what's behind it, lights its top edge or casts a shadow, and pointing at one only makes it slightly lighter. There is one switch and one radio button across the app, and a destructive button is filled red.
- Less of the window is see-through, for now. The sidebar, the browser's address strip, the Documents pane, the image viewer, the simulator and every menu and picker are solid. The translucency sliders still work on the rail, the title row and session panes.
- The Glass controls look is gone from Settings ▸ Appearance. Realm always draws what Plain drew.
- Dictation is cleaned up on your Mac the moment you stop. Fillers like um and uh and stutters like "I I think" are taken out, and your words no longer go to a model for this. Cleaned · Undo and ⌘Z still put back exactly what was heard. While you dictate, the prompter has a thin red edge.
- The Changes pane is redrawn. Each kind of file is its own card, a row's added and removed counts sit in one pill, and Stage and Unstage are plus and minus buttons that show when you point at a row. The commit box looks like the prompter.
- Every confirmation has one shape: a title, one line, what will happen, and two buttons.
- The New space sheet is simpler. Icon and name share one row, the colours moved into the icon's popover, and Profile and Memory fold under More options.
- The pane menu, the @, / and + menus, the model chooser and the ⌘K palette have rows of one height. Search fields are one filled box with a magnifier, and every text field has the same focus ring.
- Sheets, the command palette and the space overview centre in the window and dim an open web page with everything else. Before, they sat beside the page and the page stayed bright.
- Dither and background effects stay behind cards and text.
- Claude is orange and Codex is ChatGPT's teal in agent marks and in Usage. Teammates and Claude are drawn with their real marks, and Reveal in Finder shows the Finder's own icon.
- A session that needs you is listed once, under Needs you, and not again under Sessions.
- Loading shows the Orbit mark where the spinner was, and the Library loads behind the blue Realm mark.
- Codex spend is priced at Codex's own rates where its rate card lists the model, so Codex dollar figures read higher than before. The figure is still what the work would cost, not what you were charged.
- The simulator's status is a pill in the toolbar, and its picture stops streaming while nobody can see the window. The machine view shows Connecting and Failed inside the screen's own well.
- `simulator_launch` takes `env` and `args`, so an agent can launch an app with environment variables and launch arguments. The permission card names them.
- When an agent asks for the list of apps on your Mac and Realm doesn't have Accessibility, it now waits on a request with Not now, Open Settings and Try again. Before, the call just failed.
- When a server turns away Realm's sign-in registration, Connections says so in one plain line. Before, it showed a raw parse error.

### Fixed

- A sub-agent whose process ended no longer reads "Running" with a clock that counts for weeks. It reads Stopped, and rows already stuck are corrected the first time you open Realm.
- Usage no longer counts a resumed session's history again. A resumed Codex session had its whole earlier history counted each time, and a free Codex account's allowance could be written into a paid account's bar.
- A turn's file count is the turn's own work. If an agent checked out, merged or rebased onto main during a turn, every file main had gained was counted as the turn's.
- When a teammate's task session asks for approval while you are in another space, the request now has its own row under Needs you. Before, the sidebar said nothing about it.
- A missing space folder says so. The error read "spawn git ENOENT", and now reads "This space's folder is missing" with the folder's path.
- The search on Settings ▸ Passwords finds passkeys and keychain passwords. It only looked through the passwords saved in Realm.
- A file you click in a session's file list opens at once. It used to show the Documents home for a few seconds first, longer the more tabs you had open. The file is now read first and the other tabs load behind it.
- A Stop sent to a new Codex teammate in its first second or two now stops it. Before, the teammate ran on.
- The prompter under the full-window viewer asks the session that opened the viewer. Before, it asked the session that made the file, so the answer turned up somewhere else.
- A browser pane covered by another space's Overview now counts as hidden, so it can give its memory back like any other hidden pane.
- An agent reading a terminal it just opened no longer gets a blank screen when the shell is slow to start.
- ⌘W closes the tab in the right pane when the caret is in that tab's own field, or when a web page has the keyboard. Before, it did nothing in either case.

## v3.0.0 - 2026-12-04

Most of Realm is redrawn: a new window, prompter and transcript, with tool calls folded to one line. You can keep talking to a session while its sub-agents run, Claude gets Ultra effort on the models that can run it, and the browser pane has a design mode.

### New

- **A new window.** The frame, sidebar, colours, type and icons are redrawn. The icon rail and the space column each mark where you are, and the Team heading in the sidebar opens the space's Team settings.
- **A new prompter.** The prompter holds your draft, your attachments and one row of controls. Review, working status and queued messages sit above it, and the machine and workspace sit below. A new session centres the greeting and the prompter over your wallpaper. Send stays off until there's a draft or an attachment, and Tab fills the grey suggestion so you can edit it before you send. Attachment chips fold behind a +N and open in place, with Show less to fold them back.
- **A new transcript.** A prompt you send lands near the top of the transcript, with room under it for the reply. A tool call is one line: a glyph, a past-tense verb like Read, Edited or Ran, its target, its counts and the time. Open a line to see the command's output, the search hits or a small diff. A run of calls folds to one sentence, like "Read 6 files, ran 2 commands", and a failed call ends in a red "Failed, exit N" pill.
- **Keep talking while sub-agents run.** A session can end its turn while its sub-agents are still working, so you can keep sending it messages. A tray above the prompter lists each sub-agent and how many are done. One follow-up that depends on their results waits in a pill above the tray, where you can edit it, send it now or remove it. When the reports come back the session gets them in a turn of their own, then runs what was waiting. A batch of launches reads as one "Started 3 sub-agents" line, and the sub-agent viewer is redrawn.
- **Ultra effort for Claude.** Claude sessions can run at Ultra, the level above Max. For Claude it is Max with Claude Code's ultracode setting turned on. Ultra shows only while the session's own model reports that it can run it. On any other model Claude's levels still stop at Max.
- **A new model menu and effort track.** The model menu is one searchable list grouped by maker, with one line per model. Price and description moved to each row's tooltip. Effort, Fast mode and your account are in the same popover. The effort track lights up as you climb: High glows, Extra high throws a few sparks, Max swirls blue and Ultra runs the whole spectrum. With Reduce Motion on it draws one still frame.
- **Design mode in the browser pane.** The Design button in the browser toolbar turns it on. Hovering outlines an element with its name and size, and a click selects it. An inspector beside the page shows the element's text, type, colour, spacing and shape, plus its source file and line when the page carries one. The inspector's fields are read-only. To change something, type what you want in the Ask card under the page and the session edits the code. While it runs you see which file it's editing and for how long, with a Stop button. A versions bar keeps Original, v2, v3 and so on with undo and redo, and a card lists every design edit that is running.
- **Approvals in the window's corner.** A request an agent is blocked on now shows as a card in the bottom-right corner of the window when its own card isn't on screen. The newest is in front with a count of how many are waiting, and hovering fans the stack into a list. Allow and Deny answer it right there, and ⌥⌘↵ allows the front card. Questions, plan approvals and sign-in cards get an Open button that takes you to their session. Escape lets go of the stack and answers nothing. Settings ▸ Notifications ▸ Approval popups turns the cards off.
- **Find in a session with ⌘F.** A bar opens at the top of the session and highlights every match. ↵ and ⇧↵ step through them, as do ⌘G and ⇧⌘G, and ⌘E finds the current selection. A long transcript is drawn a part at a time, so the count reads like "12+" until the earlier messages are drawn. It searches the session you're reading, not every session. The Edit menu has the same Find commands, and you can change their keys in Settings ▸ Keys.
- **Antigravity as a Gemini engine.** Antigravity, Google's `agy` CLI, is in the model picker ahead of the Gemini CLI, with Gemini 4 Hydrogen and its thinking levels on the effort track. Run `agy` once and sign in with a personal Google account first. A Google Workspace account is refused when you send a prompt, and Realm shows the sign-in hint when that happens. The Gemini CLI stays as the API-key route.
- **A new first run.** Onboarding is replaced, and pairing your phone happens in the same dialog. It can import your past Claude Code, Codex and Cursor sessions in the background, matched to your spaces by the folder they ran in. A folder with no space gets one made for it, and a session is never imported twice.
- **Hide the session, keep the side panel.** A new button in the title bar slides the session away so the side panel takes the whole window. The session rides along as a pill at the foot of the panel with its title, its status and a Show button.
- **The Documents pane opens on the Library.** You get the space's folders, a list or a grid, New folder, and Filter and Sort menus. Filter by kind, by where a file came from, by starred and by date. Sort by name, modified, created, kind or size. Your filter and sort are kept per space. Open files are tabs in the pane's own bar, in one strip. Markdown gets a formatting bar with Link and Image buttons, and a PDF gets a floating bar for pages and zoom. A bare URL in a document is now a link, and saving leaves the text exactly as you wrote it.
- **Filters and stars in the Library.** The Library's sidebar filters by Recents, Made in sessions, Added by you, Starred, kind and space. Star a file to find it again. Cards and rows say more about each file, like a PDF's page count, a picture's size or a video's length, and a dot marks files added or changed since your last visit.
- **DevTools in the browser pane.** Chromium's DevTools open docked inside the pane, at the bottom or on the right. Open them from the button in the browser bar, with ⌥⌘I, or with Inspect Element in the page's right-click menu. Each tab keeps its own, and an agent can still drive the page while they're open.
- **Eight more skills ship with Realm.** They are deslop, ship-feature, heavy-work, app-store-review, swiftui, app-growth, mac-upkeep and mac-app-design. A space turns on only the ones that fit it: a space with a git checkout gets the code skills, and one with an Xcode project or a Swift package gets the Apple ones. mac-upkeep and mac-app-design stay off until you turn them on. On an install you've upgraded, the skills you already had stay on everywhere.
- **A new Connections page.** Your connections are one list with filters and brand tiles, and an add sheet. Opening one puts its detail beside the list: status and Reconnect, which spaces it's available in, its permissions, and each tool with its own allow checkbox.
- **A new image viewer and video player.** In the image viewer you zoom and mark up a picture from one bar, see the question and its answer on a card above the prompter, and pick which session your question goes to. The video player has back and forward 10 second buttons, and play and pause are drawn filled.
- **A new Usage page.** Settings ▸ Usage shows spend by engine, a chart you can step through with the keyboard, plan limits, where the spend went, your heaviest sessions and a monthly budget. Every number comes from the same usage data as before.
- **Settings and Profile pages redrawn.** Appearance, Keys, Passwords, Memory, Skills, Space settings, Profile and You follow the new design, and every setting they had is still there. Memory's counts come from the rows it shows. Skills has search on ⌘F, a filter and a sort. You shows your year as a heat grid.
- **Your wallpaper, quieter.** Once a session has begun, its wallpaper sits behind it as a one-colour dither in the theme's own hue. It keeps its colour in an empty new session. Library, Documents, Connections, Schedules, Changes, Settings and Profile draw the same wallpaper, fainter. If you want a picture's own colours back, turn on Original colours in Settings ▸ Appearance.
- **A new tab page in the browser pane.** It has a compact address field, a Tools list with each tool's keys, and suggestions that hang under the field.
- **The meeting assistant at the notch.** The meeting assistant hangs from the top centre of the main display, dark and see-through. Show, Listen and Answer now open it with the keyboard, so what you type goes to the assistant and not to the app in front. Settings ▸ Keys ▸ From anywhere ▸ "Typing goes to the open assistant" turns that off.
- **Quick chat as one capsule.** The quick chat opens as one small bar in the bottom-right corner of the display. An answer stands over the bar as a pill, and a conversation card grows up out of it.
- **A new What's new.** After an update, a sheet shows one list you scroll, with this release's changes at the top and every earlier release under them. This release also has a tour you can play.

### Improved

- Every confirmation has one shape: a title, one line, what will happen, and two buttons. Restore checkpoint, Remove worktree, Remove script, Remove phone and Storage's cleanups all use it.
- The New space sheet is simpler. Icon and name share one row, the colours moved into the icon's popover, the folder is one row, and Profile and Memory fold under More options.
- The simulator's status is a pill in the toolbar, and the screen is veiled while touch and keyboard connect. Its picture stops streaming while nobody can see the window: when it's covered, the display is asleep or the screen is locked. The framed device turns up to 8° toward your pointer and lies flat when the pointer is over the screen. Reduce Motion and Low Power hold it still, and "Turn toward the pointer" turns it off per device.
- The machine view shows Connecting and Failed inside the screen's own well, with a status pill in the pane's bar.
- `simulator_launch` takes `env` and `args`, so an agent can launch an app with environment variables and launch arguments. The permission card names them. Android refuses both, because adb's launch has nowhere to put them.
- Realm records the files each turn makes or changes, and the ones the agent names come first.
- Dither and background effects stay behind cards and text. Cards over a wallpaper get a solid fill, so the dots no longer show through Settings cards, Library previews or the Documents pane. With the prompter set to Clear over a picture, the picture still shows through.
- Every text field has the same focus ring, and it follows the field's own corners.
- Claude is orange and Codex is ChatGPT's teal in agent marks and in Usage.
- A session that needs you is listed once, under Needs you, and not again under Sessions.
- Loading shows the Orbit mark where the spinner was.
- The sub-agent viewer drops its row of sibling chips. Every sibling is still in the Sub-agents list, the sidebar and the lead's transcript.
- The Glass controls look is gone from Settings ▸ Appearance. Realm always draws what Plain drew.
- When a server turns away Realm's sign-in registration, Connections says so in one plain line. Before, it showed a raw parse error.

### Fixed

- A browser pane covered by another space's Overview now counts as hidden, so it can give its memory back like any other hidden pane.
- The dark dotted seam along the window's top corners in light mode is gone.
- The frame's line no longer looks thinner where it rounds the window's corners.
- A Stop sent to a new Codex teammate in its first second or two now stops it. Before, the teammate ran on.
- A run keeps the label it started with.
- The prompter under the full-window viewer asks the session that opened the viewer. Before, it asked the session that made the file, so the answer turned up somewhere else.

### Realm Mobile

- The iPhone app moves onto the new design. Its icons are the same Hugeicons the Mac draws, and primary buttons are the accent with white on top.
- Realm Mobile opens to For you, with requests and failures, unread results and work in progress. Work is the full list for the profile, and it can narrow to a space or a section.
- Tool calls are one-line rows that open, as on the Mac, and pictures and files you send are drawn as chips.
- The model sheet has an effort track with a stop for each level the Mac offers, Ultra included, and the composer's model chip says the level.
- New session is a cube button at the end of the dock, a space is its coloured tile on every Home row, a new result springs in with one soft haptic, and a dot beside the title is green while the Mac is connected.
- Settings groups the paired Mac and Add a device under This Mac, and pairing with a different Mac asks first. Review and Usage open inside the Settings sheet.
- Failed sessions, scheduled runs, moves and requests are red. Waiting on you stays orange.
- In a session, ⋯ ▸ Fork lists the agents again. It opened onto an empty space.

## v2.26.0 - 2026-12-01

Codex models that offer it now have an Ultra effort above Max in the model picker.

### New

- **Ultra effort for Codex.** Codex lists a new level above max, ultra, on most of its models, and the effort slider in the model picker now offers it wherever a model's catalog does. GPT-6 Astra and GPT-5.6 Sol go up to Ultra, and GPT-6 Luna still stops at Max. Ultra wears Max's light: full heat, the faceted fill and the glowing knob. A teammate's effort can be set to Ultra too, and moving it from Ultra back to Max asks first, as any lowering does. Claude's models keep Low to Max, because Claude Code has no ultra effort. (#790)

### Improved

- Realm now runs the Claude Agent SDK 0.3.333, up from 0.3.322, with Claude Code 2.1.333 inside it. It adds no new model. (#789)

## v2.25.2 - 2026-12-01

Settings ▸ Storage now counts only the Claude transcripts that belong to Realm.

### Fixed

- Settings ▸ Storage now counts only Realm's own Claude transcripts: those of its worktrees, its spaces' folders and the folders its Claude sessions ran in. Before, the row sized every Claude Code transcript on the Mac, from every project, so "Realm keeps" could name gigabytes that Realm never wrote. The row is now called "Realm's Claude transcripts". Its cleanup is unchanged and still deletes only the transcripts of worktrees Realm has removed. (#779)

## v2.25.1 - 2026-12-01

The simulator pane takes taps and typing again, the quick chat opens on a double-tap of Option or Control, and a saved sign-in can be filled on the sign-in provider its site sends you to.

### Fixed

- The simulator pane no longer stays on "Connecting the keyboard and touch" with the picture drawing but no tap or key reaching the device. The latest serve-sim, which Realm runs to show the simulator, began refusing any connection that doesn't come from its own address, and Realm's window isn't one. Realm now gives that one connection serve-sim's own address, and only when Realm's own window opened it. A page or guide shown inside the window keeps its own address and is still refused. The bar goes to Live, and taps and typing reach the device. Realm now also runs one fixed serve-sim release, 0.1.49, the one this fix was checked on, so a new serve-sim release can't break the pane again without a change on Realm's side. (#780, #784, fixes #776)
- Double-tapping Option or Control now opens the quick chat, on either side. Before, the double-tap could only be read on a Command key. The Right Option and Right Control choices in Settings ▸ Keys were on the "Hold for assistant shortcuts" row, which sets the assistant's shortcut key and never changed the double-tap. "Key to double-tap" is now a menu of seven: Left, Right or Either Command, and Left or Right Option or Control. Right Command already worked. (#782, fixes #777)
- A saved sign-in can now be filled when its own site sends the browser pane on to a sign-in provider, like a school sign-in that goes to Microsoft. The providers are Microsoft, Google, Apple, JumpCloud, Okta, Duo and OneLogin. The card names the provider and the site that sent you there, and its second option reads "Always allow on login.microsoftonline.com", with the provider's own address. That answer is kept for that sign-in on that provider and shows in Settings ▸ Passwords. A fill into any other site's page is now refused before a card is shown. Before, the card could be approved and then nothing was filled. (#783, fixes #778)

## v2.25.0 - 2026-11-30

Each agent session now draws its own cursor, Realm can run the Electron app you're building hidden and show it in a pane you can use, and Settings ▸ Storage shows what Realm keeps on disk with a cleanup for each part.

### New

- **A cursor for each agent session.** Each session that drives a browser pane now has its own cursor in the page, with a pill naming its agent: "Claude", "Codex", and "Claude 2" for a second Claude session. The first session keeps your accent colour and later ones each take their own colour. The frame line names everyone on the page, like "2 Claude sessions and Codex are using this page", and is rewritten when one leaves. Sessions take turns acting on a page, so one session's scroll can't move a target out from under another's click. A turn is bounded by its act's deadline, so an act that never returns no longer holds up the rest, and a queued act whose deadline passes is refused and never runs. The pill shows only the agent's name: no session title or session id is written into the page. A machine's screen, which drew nothing when an agent acted on it, now shows the same cursors, and two sessions driving Realm's own window are two cursors there too. Acts on one machine and on Realm's window take turns the same way. (#739, #743)
- **The App pane.** Realm can run an Electron app hidden, with no visible window, no Dock icon and no focus taken, and show it live in an App tab in the side panel, where you can click and type into it. The app runs on the Electron in its own node_modules, with its own DevTools port and user-data folder. The picture follows the pane's size, and the tab says when the app has quit. App is in the side panel's "+" and on the new-tab page. (#769)
- **Settings ▸ Storage.** A new page shows what Realm keeps on disk: realm.db and its unused pages, worktrees, the browser's Service Worker storage, Laya, ~/Realm/backups, and Claude transcripts of worktrees Realm has removed. Sizes are the blocks each thing really holds, so a block shared by APFS clones counts once, and what a cleanup frees leaves out blocks that something staying still uses. Each part has one cleanup button. It opens a confirm that lists every entry it would take, what each frees, and every entry that stays and why, and nothing happens until you confirm. A worktree with uncommitted files, unpushed commits or a session in it is never removed, and each one is checked again just before removal. realm.db is compacted, never deleted, and never while an agent works. Clearing Service Worker storage keeps cookies and sign-ins. Uninstalling Laya switches it off and deletes only its environment, model cache and marker; its log, recordings and checkpoints stay. (#768)

### Improved

- On the Memory page, a Realm repo index that runs past the memory budget now says how many of its entries new sessions are not handed, like "11 entries not loaded" or "1 entry not loaded". An index that fits says nothing. The count comes from the same cut the sessions get, and its tooltip says the rest reach an agent only through memory_read or memory_search. (#760)
- A warm switch to a session or teammate is faster. One stylesheet rule made every element added or removed anywhere in the window restyle the whole window, about 12 ms each beside a long transcript, and a switch did that twice. With the rule rewritten, median warm switches on a copy of a real home went from 95 to 65 ms for a long session, 112 to 74 ms for a long teammate, 90 to 61 ms for a short session and 109 to 73 ms for a short teammate, over six interleaved runs on one Mac. (#766)
- The Hermes warning in the model picker is now plain words, and the command to install its ACP add-on is a chip you can copy. (#773)

### Fixed

- Models an agent reports by id alone are now named the way Realm names them. Hermes listed "Anthropic · claude-haiku-5-5" where Realm says "Claude Haiku 5.5", in the model picker, the model list agents get and the phone. A real name the agent gives is kept, and an id Realm doesn't know keeps the agent's own words. With Realm's names, a Hermes session's rows fold into the Claude rows, so each model is listed once. Highlight a row to see its routes, and pick the other mark to run the model through that agent instead. (#770, fixes #764)
- A folded model row's mark now follows the route that is lit. After picking a model through its Claude mark on a Hermes session, the row kept Hermes's mark. (#773)
- Settings ▸ Permissions no longer shows a raw key like `mailEnvelopeIndex` under "Also reported by mac doctor". That one now reads "Mail's message index", and any other key is written out in words. (#771, fixes #765)
- On a new session, the greeting no longer draws through the model picker when the picker opens above its chip. It steps aside while the picker is open and comes back when it closes. (#772)

## v2.24.0 - 2026-11-29

Agents can now manage Realm itself. The Lead adds and changes teammates, and agents change their own schedules and a space's projects, only in a turn you started.

### New

- **Ask the Lead to run the team.** Agents can now read how each teammate is set up, with its model, effort, access, folder, group and clock (`team_list`, `teammate_get`), and what each of its task sessions came to: a PR, a release or a failure (`teammate_sessions`). When you ask, the Lead in its own chat, or one of your own sessions, adds a teammate (`teammate_create`), changes one (`teammate_update`), archives one or brings it back (`teammate_archive`), picks the Lead (`teammate_set_lead`), reorders the Team list (`teammate_reorder`) and runs a teammate's clock now (`teammate_run_clock`). These run only in a turn you started. A turn that a teammate's message, a schedule or another session started is refused, and the refusal names who started it. Each change asks on a card unless the agent is on Full access, and reordering asks none. No teammate is put on more access than the agent asking has. Lowering a teammate's model or effort always asks on a card, even on Full access, and the card says from what to what and "this LOWERS its model". A Lead can also see every space in its profile and who is on each team (`space_teams`), read another space's team (`team_list` with `space`), and message a teammate there (`team_message` with `space`), only in a turn you started. That teammate's chat is told the words come from another space's Lead, not from you. (#669, #674, #673, #675)
- **Agents change their schedules and a space's projects.** `schedule_list` now says who made each task: "made by this session", "made by another session" or "made by the user". Tasks you made on the Schedules page, and every task from before this release, read as made by the user. In a turn you started, an agent can edit, pause, resume, run now and delete a task (`schedule_update`, `schedule_pause`, `schedule_resume`, `schedule_run_now`, `schedule_delete`). Changing a task it did not make, or running any task now, asks on a card unless it is on Full access. Deleting a task it did not make always asks, and the card names the task and its last run. An agent never sets a task's runs to more access than it has. Agents can also list a space's projects (`project_list`), link a folder to the space (`project_link`) and unlink one (`project_unlink`). Linking asks on a card unless the agent is on Full access, and the folder is in the workspace selector right away. Unlinking always asks, and the folder stays on disk. A folder that holds keys or credentials, like ~/.ssh, is refused. (#670, #677)
- **Agents can finish sign-ins.** Settings ▸ Passwords has a new group, "Let agents finish sign-ins", off by default. Turning it on also turns on Security codes. With it on, an agent fills a saved password on its own site, a security code or a new password without a card. The unlock still runs (Touch ID by default), and a fill on a page of another site still asks every time. Each fill leaves a line in the transcript with the site and the kind, never the value, and Settings lists recent agent fills. Under the switch, a row for each grant it needs says whether it is in place and offers the step that puts it there: Full Disk Access for codes from Messages, Mail and notifications, Accessibility for using apps on this Mac, and the password unlock, where Touch ID offers "Unlock for 8 hours". With the group off, Realm's window asks before a password fill with Allow once, Turn on sign-ins or Deny, and only you can allow it. Turn on sign-ins turns on the group and Security codes, then fills the password. The per-space "Finishing sign-ins" switch in Connections is now "Approve agent CLI logins". macOS only. (#652, #678, #692)
- **Idle windows give their memory back.** A Realm window you haven't focused for 4 hours now unloads, and comes back in the same space and at the same scroll position when you return to it. Realm never unloads the window you used last, your only window even when it's minimised, a window whose space has an agent working or waiting on you, or one holding unsaved work: a draft or attachment, a commit message, a review draft or unsaved review instructions, an unsaved document or memory edit, tabs, links or sessions picked into the prompt, or an open sheet or dialog. A window left on Settings, a space's Overview or another page, or beside a pinned dock, still unloads. A window whose page doesn't answer in time stays loaded, and one that fails to reload loads again the next time you focus it. Work starting in a space reloads its window right away. A window stays loaded while any part of it is showing or while it's on another display, and unloads only when it's minimised, on another Space or wholly covered. At launch only the 3 windows you used last open; the others open when you go to their space. If an agent in one of those spaces opens a browser pane, its window opens behind the one you're using and the pane opens there once, so the page doesn't reload under the agent. In a test on a scratch home with 6 windows, 4 unloaded, and Realm's window processes went from 7 using 908 MB to 3 using 305 MB. Settings ▸ RAM ▸ "Unload idle windows" is on by default and sets the 4 hours; off keeps every window loaded and opens them all at launch. (#715, #727, #737, #753, #761)

### Improved

- With `annotate: true`, `browser_screenshot` draws a numbered box over each on-screen element the snapshot lists and returns a legend beside the picture, one `[N] ref=… role "name"` line per box, so an agent can act by ref on a button that shows only an icon. The boxes come off the page once the picture is taken, and password, card and code fields are still greyed out. (#681)
- An agent can ask you to choose a folder with `ui_choose_folder`. It shows a card with its question and a Choose… button, and the agent gets back only the path you chose, or that you skipped it. A folder that holds keys, credentials or an agent's own settings, such as ~/.ssh, ~/.aws or ~/.claude, is not handed back even if you pick it. (#671)
- When Realm makes a worktree on macOS, it now clones the source checkout's node_modules into it as APFS clones when both pnpm-lock.yaml files match and the source's install is up to date with them. No install runs while the worktree is made, and the clone runs after the worktree is ready. If an install in the worktree gets there first, its node_modules stays. If the lockfiles differ, the source's install is out of date, or the source is on another volume, the worktree starts with no node_modules, as before. (#658)
- `browser_snapshot` lines are shorter. They no longer carry each element's position and size unless the agent asks for `detail: "geometry"`. A control with no name says what it shows where Realm can tell, as `icon:<name>` or `img:<name>`, and `in:"…"` quotes the row or card it sits in when two lines would otherwise read the same. With `diff: true`, the agent gets only what changed since its last snapshot of the page, under `added:`, `changed:` and `removed:`. A run of offscreen elements shares one line. (#666, #672)
- Opening a session or teammate for the first time since launch now draws the end of its log first and fills in the rest above it. Before, the open waited for a read of the last 1,000 events before drawing anything. The sidebar also reads ahead the log ends of the idle sessions just above and below the one you're on, and of a row your pointer rests on, so those can draw before Realm asks the server for anything. (#676)
- **Hidden browser panes give their memory back after 2 hours.** The panes Settings ▸ RAM's "Hidden browser panes kept loaded" keeps are now one count across every window, not one per window, and a pane kept for that reason, or because its page was still loading, is unloaded once it has been hidden for 2 hours. A pane is never unloaded while it's on screen, plays audio or video (muted too), holds typing, has anything in its session storage such as a sign-in, has a popup open, or has DevTools open, even if one of its frames never finishes loading. Nor is one an agent used in the last few minutes. An unloaded pane keeps its tab, address and scroll position, and loads the address again when you show it. That is a fresh load, so the pane comes back without its Back and Forward history, the result of a form it sent, or anything the page kept only in memory, such as where you were in an app whose address doesn't record it. (#693, #705, #719)
- Opening a Lead or a teammate that has sub-agents now reads its sub-agent list once, where it used to read it two or three times. (#708)
- Opening a lead's Agents tab now reads its sub-agents in a fixed handful of reads, 5 whether it has 3 sub-agents or 60, where it used to run a chain of reads for each one. Measured on a copy of a real home, the server's work for a teammate with 123 runs went from 160.7 ms to 20.9 and 16.4 ms over two runs, and for one with 176 runs from 189.6 ms to 57.8 and 30.6 ms. The server handles one request at a time, so a transcript read no longer waits behind that time. (#720)
- When one of a lead's sub-agents starts, settles or is collected, an open Agents tab now reads just that sub-agent's row instead of the lead's whole list. For a lead holding 123 sub-agents on a copy of a real home, that is about 4.8 KB in about 6 ms, where the whole list was about 959 KB in 13 to 15 ms. (#723)
- At launch, a window now reads only the space it opens in, then reads your other spaces in the background, most recently used first. Pointing at a space in the rail starts its read early, and a space already read isn't read again when you switch to it. On a copy of a real home, the server calls a window makes before its own space is up went from about 175 to about 134 when opening on one space, and from about 161 to 114 on another. The list of every session a window reads at launch and on each reconnect is also smaller: on a copy of a real home with 2,076 sessions, it went from about 1.41 MB to about 786 KB, 44% less. A window also reads every space's sidebar rows once while it starts rather than twice, and asks for its last settings together. On a copy of a real home, a reloaded window finished starting at a median of 511 ms against 634 ms over 6 runs each, having read about 6.92 MB before then instead of 8.19 MB. (#726, #733, #738)
- Opening a lead's Agents tab now loads its newest 20 sub-agents, with Show older under the cards for the rest. The tab's header and the sub-agent viewer's Show all still count every sub-agent, including the ones not loaded yet. For a lead with 123 sub-agents on a copy of a real home, the read on opening went from about 959 KB to about 195 KB. (#729, #757)
- A cold switch to a session or teammate now shows the pane drawn on its picture from the first frame, in dark and light. Before, the pane opened empty for a frame and then faded in over about a tenth of a second. (#710)
- Opening a long session reads less in the background: the sessions just above and below it in the list are read ahead with one page each, and the rest of the open session's own log is read right after its first paint. On a copy of a real home, opening one long teammate read about 9.4 MB in all instead of 14.3 MB. (#745, #749)
- A session with a moving backdrop now sets the backdrop up after the session has drawn, not in the frame it opens in, so the transcript shows sooner and looks the same. On a copy of a real home, two teammates' transcripts showed about 26 and 30 ms sooner (medians of 6 runs each). With the backdrop playing, it starts moving about a frame later. (#750)
- A session streaming in a pane you can't see no longer scrolls that hidden pane on every update, and the keyboard shortcut lookup no longer re-reads every binding on every change. Over about 13 seconds of one background stream, measured twice each on a copy of a real home, the hidden pane's scrolling went from about 1.8 s of work to none and the shortcut lookup from about 480 ms to none. (#721)
- Every Claude session in a space now starts from the same system prompt, so a new session can reuse more of what another session in that space already cached. With two sessions in one space, the part both can read from the cache went from about 11,500 tokens to about 20,500. What the agent reads from memory is the same: every index line still arrives exactly once, about 9,000 tokens either way. (#722)
- A lead waiting on its agents now stops waiting as soon as you or another session messages it, and is told to answer and then wait again. Before, the message sat until its agents finished or the wait ran out. On the fake engine, with an agent working about 90 seconds, the message reached the lead 0.04 s after it was sent instead of 87 s. A message to a lead also names any agents whose reports it hasn't collected yet. (#716)
- A sub-agent that stops without writing a report (timed out, stopped or failed) now hands back its last message, cut to its last 4,000 characters, with a link to read everything it said. It used to hand back all of it: in a test, a timed-out sub-agent's result went from 42,885 characters to 5,062. A finished sub-agent's report still comes back whole, and a lead can still ask for everything with `full: true`. A Claude sub-agent is also given its goal once instead of twice, so for a typical goal its system prompt went from 12,801 characters to 9,605. (#725)
- Realm's own one-shot calls (session titles, memory learning and tidying, hand-off notes and icons) no longer write to the prompt cache, which they rarely read back, and no longer send the built-in tool definitions they never use. A title request went from about 40,500 characters to about 2,100, and an icon request from about 57,800 to about 2,800. Dictation cleanup and live answers now use a 5-minute cache instead of a 1-hour one. Your agent sessions keep their 1-hour cache, and a cache setting in your own environment still wins. (#724)
- Settings ▸ General ▸ Storage has a new "Trim old tool output" choice: Off (the default), 30 days or 90 days. When it's on, Realm shortens long tool output in sessions untouched for that long, keeping its start and end, and a new choice applies within 6 hours. Messages and plans stay whole, and sessions that are running, waiting on you or pinned, and a teammate's home chat, are never trimmed. Trimming can't be undone. Whether trimming is on or off, Realm compacts realm.db once 64 MB or more is unused and no agent is working. If you open Realm while it's compacting, a small window says "Realm is tidying its database…" until the main window opens, where you used to see nothing. (#696, #701, #718)
- Settings ▸ Keys ▸ "Hold for assistant shortcuts" now offers Right Control, beside Fn, Right Option and Right Command, for keyboards whose Fn never reaches the Mac and that have no Right Option. (#744)

### Fixed

- The Agents tab and the running-agents row now list a long session's earliest agents too, without reading its whole history. On a copy of a real home, a lead with about 33,000 events listed all 6 of its agents, where before it listed none. (#746)
- A simulator card asking to launch an app, install a build, open a link or open a device now names that app, file, link or device beside the tool, never the simulator pane's id or the device's udid. When a simulator step fails, the line shown under its row leaves out the id too. (#752)
- Opening a session that already has messages no longer flashes the new-session greeting, with the prompter sliding down from the middle, before its transcript loads. A brand-new session still greets you from the first frame. (#754)

## v2.23.0 - 2026-11-29

The quick chat panel has a meeting assistant: it shows a call's words as Me and Them, answers what you ask, and saves notes when you stop.

2.23.0 was not released as a build. Everything below ships in 2.24.0.

### New

- **A meeting assistant in the quick chat panel.** The mic button in the quick chat panel's bar turns the panel to the Meeting assistant, and a second press goes back to the chat. Before it listens for the first time, a sheet titled "Before you start listening" says what Realm keeps and what it sends, and nothing listens until you press Start listening on that sheet. Realm keeps the words only. No audio is saved. While it listens, the words show as Me and Them rows with their times, and the bar shows a red Listening mark. The prompter has two modes: Ask sends a question for an answer, and Context adds custom info the assistant keeps in mind. Answers show in the panel as they are written, and one starts on its own when the other side asks a question. Each live answer sends the last three minutes of transcript, your custom info and any question you typed to Anthropic, through the Claude CLI on your own Claude account. Past 20,000 characters of custom info, a line under the bar says how many characters every answer sends, and nothing is blocked. Tell the room copies "I'm using Realm to transcribe this call. It keeps the words only, no audio." to paste in the meeting's chat. Stop keeps the words on screen and saves the meeting's notes as a Markdown file under meetings/, with the transcript, your questions and a summary written by the model chosen for quick chat. The notes line shows the file's path, and clicking it opens the file in the Documents pane. A run where nothing was heard and no question was typed saves no file. If listening cannot start, the panel says why. Them needs System Audio Recording, which you turn on for Realm yourself in System Settings, since Realm never asks for it. If Realm doesn't have it while listening, the panel says "Them is off: Realm needs System Audio Recording." with an Open System Settings button. macOS only. (#624, #704)
- **Fn and a key control the meeting assistant from any app.** Once the first-run sheet has been accepted, hold Fn and press R to show or hide the assistant, L to start or stop listening, G to answer what was just asked, T to type a question, J or K to scroll down or up, and comma or period to move the panel left or right. R, L and G leave the keyboard with the app in front. T gives it to the panel. G sends nothing while the assistant is not listening or before anything has been heard, and says which. The keys live in Settings ▸ Keys ▸ From anywhere. "Hold for assistant shortcuts" picks Fn, Right Option or Right Command, and its row notes that some keyboards never send Fn to the Mac. Turning off "Assistant shortcuts" (on by default) turns all eight off, and below it each key has its own row. Until the sheet has been accepted, Realm takes none of these keys from any app, and that row says "They start working after your first Start in the meeting assistant." The panel's bar gets an Auto-answer switch while the assistant shows, on by default. With it off, only Fn G and a typed question ask for an answer. macOS only. (#627)
- **The meeting assistant can start when a call starts.** "Start the assistant when a call starts", in Settings ▸ General ▸ Meetings, is off by default. It does nothing until the assistant's first-run sheet has been accepted, which its row says: "Only after you have accepted the assistant's first-run sheet". With it on, when Zoom, Teams, FaceTime, Slack, Discord or a browser in a call starts using the microphone, the quick chat panel opens on the meeting assistant without taking the keyboard, and the assistant starts listening with its red mark up. After you stop it, it does not start again for that call. Realm watches which apps use the microphone only while this setting is on. macOS only. (#628)

### Improved

- Going back to a session or teammate you showed recently is now near instant. Each pane keeps the last four sessions it showed drawn while hidden, so the transcript comes back with its scroll and your draft, and a reply that arrives meanwhile is there. On a copy of a real home on one Mac, the median time to draw a switch back went from 195 to 353 ms to 51 to 92 ms, over 10 clicks for each of a long and a short session and teammate. The Mac was loaded in both runs, more so for the first. The first open of a session after launch is no faster. (#659)
- A session's finish notifies you once its work is done, not after every turn. Done means no sub-agent it started is still running, no goal on it is still going, and no message is waiting in its queue. A sub-agent's finish is told as its lead's. A failed or ended session is still told when it happens. Settings ▸ Notifications ▸ Tell me has "After every turn" for anyone who wants each step, and the phone, iMessage and Slack follow the same choice. (#636)
- The quick chat's double-tap of Command now answers Left Command only, so Right Command stays free for Siri. It used to answer either Command key. Settings ▸ Keys ▸ From anywhere has "Command key to double-tap", with Left Command, Right Command or Either. If you had turned the double-tap on yourself, it stays on Either. macOS only. (#647)
- When an agent fills a security code that has not arrived yet, Realm now waits up to 90 s for it, checking Messages and Mail every 2.5 s, and fills it once it lands. A code that is already there still fills at once. If none comes, the agent is told what each source showed, without any message's text, and stopping the turn stops the wait. You still approve each fill. macOS only. (#650)
- When an agent saves a memory with `memory_save`, Realm keeps its line in MEMORY.md short, moving a long entry into its own file with a link to it, and tells the agent when the index nears the size Claude Code loads. (#657)

### Fixed

- The simulator tools no longer go through npx for every serve-sim command. Realm asks npx once where serve-sim is and runs that copy for the next day. While a simulator is still finishing its boot, the tools that read its screen say "the device is still finishing its boot" instead of hanging. (#651)
- A simulator tap, double tap, long press or swipe by points no longer reads the whole accessibility tree first. It uses the screen size from the last read, and reads again after the device boots or turns, an app is launched, a link opened or Home pressed. On throwaway iPhone 17 Pro simulators on one Mac, the median tap by point went from 530 and 523 ms to 49 ms on iOS 26.5 (two runs each), and from 590 ms (one usable run) to 49 and 48 ms on iOS 27.0 (two runs). Swipes by points went from 840 to 324 ms on 26.5 and from 889 to 324 ms on 27.0. The 1-minute load average was between 3 and 11 on 14 cores. Element taps cost what they did, and so does the first tap after a turn. (#687)
- When a simulator's accessibility tree does not arrive within 8 s, a tap, swipe or other step that needs it now fails once with that reason: "the device's accessibility tree did not arrive within 8 s". A device that says its tree is not ready yet is still asked again, as before. (#653)
- A Claude session now gets a space's memory index past line 200. Claude Code loads only the start of a space's MEMORY.md, its first 200 lines and at most 25,000 characters, and the entries after that never reached the agent. Realm now adds those lines to the session, the ones closest to its first prompt first, as many as fit. Any other memory index too long to hand a session whole, such as your profile's or a teammate's, now works the same way: Realm keeps its first lines and fills the rest with the entries that best match the session's first prompt, or its title before there is one. (#668, #660)
- When Claude's memory is imported into a space, index lines whose facts ARCHIVE.md already lists are left out of the space's memory, so archived facts no longer ride along in every session. The fact files are still copied and stay reachable through the archive's line. (#679)
- On a Retina display, browser snapshots marked elements that were on screen as offscreen, so an agent couldn't see them. That included a dialog's own buttons, while elements under the dialog were listed as if they could be clicked. Snapshots now read the page in CSS pixels. In our test, on a Mac's built-in Retina display with a 554 by 820 pane, a snapshot listed 4 of 12 on-screen cart buttons before and 12 of 12 after, and the dialog's 7 controls marked offscreen went to 0. Displays at 1x are unchanged. (#682)
- Realm's reading of memory pressure now counts swap that is nearly full while little memory is available, and a startup disk that is nearly full. Before, it followed macOS's own level, which read normal on a Mac with 6.4 of 8 GB of swap in use and little memory available, so idle engines and simulators kept their full idle time on a Mac that was already paging. Now pressure warns when swap is at least 60% full with under 15% of memory available, or with under 10 GB free on the startup disk. It is critical at 85% with under 8%, or under 4 GB free. Then idle engines and simulators stop sooner, and `machine_status` says how full swap is and how much memory is available. Full swap with plenty of memory free still reads normal. macOS only. (#664)
- A development build of Realm that an agent starts from its shell, such as `pnpm dev`, now runs with its windows hidden and its own Electron data folder, so it no longer takes focus or brings your own development Realm to the front. To see one, start it with `env -u REALM_AGENT_SHELL pnpm dev`. Installed Realm is unaffected. (#661)
- When an agent switches space while you are typing in the quick chat panel or the meeting assistant, the panel keeps the keyboard. Before, the agent's switch brought the window showing that space forward and it took the keyboard from the panel. The window now stays where it is and shows the space when you go back to it. Switching space yourself still brings it forward. macOS only. (#690)
- When Realm boots an Android emulator for the Simulator pane, the emulator now runs without a window of its own. The pane shows the device as it did. An emulator you start yourself is unchanged. (#654)
- Browser permission cards, their transcript rows and the phone's session rows now say what the agent is doing on the page, such as the address it is opening or the site's name, instead of the pane's id. (#709)
- The calls Realm makes on its own (session recaps, titles, memory learning and tidying, hand-off notes, dictation cleanup, icons and live answers) no longer load your MCP servers or claude.ai connectors. With connectors on, every recap carried every connector's tool definitions. With 240 stand-in connector tools, a recap went from about 180,000 tokens to about 2,000. How much you save depends on how many connectors you have. (#713)
- When several sessions acted on one browser pane at the same moment, an act could wait and fail after 60 s. Every act now finishes. In a test on a scratch home, 3 sessions each acting 10 times on one pane finished all 30 acts in about 2 s, where before 3 of them timed out. (#742)
- A long session's closing recap no longer quotes a later prompt as what you asked. It now waits until the whole session is read, so on a long session it shows once you've scrolled back to the start. A recap the model wrote still shows right away. (#748)

## v2.22.0 - 2026-11-22

Claude sessions show their first words without waiting on a slow plan-limits read, and a quick chat can be saved to a space.

### New

- **The quick chat opens over any app.** On macOS, ⌃⌥Space opens the quick chat in a small panel over whatever app is in front, without bringing Realm forward. Escape or the same key puts it away and keeps the chat. It is the same chat as ⌥⌘N in a window, and its bar reads "Quick chat" until you save it. It opens at once, the first time too. In Glass it stays readable over a white window. Change the key in Settings > Keys > From anywhere. "Hide the quick chat from screen sharing", on by default: "Left out of screenshots and screen recordings on this Mac. Not yet checked from the other side of a call." macOS only. (#594, #609, #616)
- **Save a quick chat to a space.** A quick chat (⌥⌘N) used to be deleted when it closed. Once the first answer is in, a row under the prompter reads "Save to", then the space the chat ran in and your most recently used spaces, up to three, then "Other…" for every space. Saving makes the chat a session in that space, with its whole transcript, and Open brings it forward there. Closing a chat that has an answer offers "Save to" that space beside "Delete chat". A chat saved to a space it didn't run in keeps working in its original folder, and the row says which. (#591)
- **A Quick chat model setting.** Quick chats start on the model set in Settings > General > Sessions > Quick chat model, not on whatever the last pane used. It lists the models your installed CLIs report. Left alone, it picks the newest Haiku when Claude is signed in, and otherwise a small, quick model from the next agent that can run. A quick chat's own picker still changes the model for that chat. After you delete a quick chat, Realm starts an engine for the next one on that model, so it opens on an engine that is already running; that engine stops after 5 minutes unused. (#592)
- **Realm opens your meeting when it starts.** For a calendar event with a Zoom, Google Meet, Microsoft Teams, Webex or FaceTime link that you haven't declined, Realm shows a notification two minutes before and opens the link when the meeting starts, once. It does nothing until Realm can read your calendar; its row, "Open the meeting when it starts" in Settings > General > Meetings, says what is missing beside one button. It is on by default, and that row turns it off. macOS only. (#598)
- **Double-tap Command to open the quick chat.** On macOS, a double-tap of either Command key, in any app, opens the quick chat panel over the app in front, and a second double-tap puts it away. It works once macOS lets Realm see keys; until then Settings > Keys > From anywhere says which permission is missing, with a button to that pane. That group has the switch, on by default, "Try it", which shows the keys as Realm sees them, and a choice of held key that nothing uses yet. macOS uses the same keys for Siri when Siri is on, and one of the two can be changed. macOS only. (#601, #616)

### Improved

- Quick chats start on the lowest effort their model takes, `low` on Haiku 5.5. The chat's own picker can still raise it. Other sessions are unchanged. (#595)
- The Documents home lists Markdown files in a space's meetings folder under Meetings. (#613)

### Fixed

- A Claude session's first words no longer wait on a slow plan-limits read. When Claude's usage check was slow, every streamed word waited behind it, in every Claude session, not only quick chats. Before, on those turns, a quick chat on Haiku 5.5 took 14 to 18 s to show its first word on our test Mac. After the fix it took 1.4 to 2.6 s. (#595)
- A saved turn card in the Library now casts its shadow from its own rounded shape, so no pale sliver shows at its corners. (#602, fixes #532)
- In the browser pane, when a link opens a page in place of the one that opened it, the first page keeps running behind. If that hidden page navigated, Realm forgot you had typed into the page in front, so the pane could be discarded in the background with your text in it. Realm now remembers what you typed for each page, and what you typed into the page waiting behind is kept from a discard too. (#596, #605, fixes #579 and #611)
- On a narrow Settings page, a segmented strip too wide for the column, such as "New sessions start in", ran past it with the last tab cut off, and never scrolled. It now stays inside its row and scrolls sideways there. (#603, fixes #530)
- The blur at the foot of a Settings page now comes in when the page grows under you, whether a section grew or a new one appeared, without needing a scroll first. (#600, #606, fixes #524)
- In Laya's Shadow mode, when memory is short, Laya no longer asks anything or loads its runtime, which takes about 2.4 GB. (#614, fixes #610)
- In Glass, a switch's knob is white, as macOS draws it, where it read pale blue. (#621)
- A theme or look set through Realm's RPC shows in every open window at once, where it waited for a reload. (#633)
- When a simulator was shut down and booted again outside Realm while its pane streamed it, the simulator tools could no longer read its screen or tap by point, and kept saying the device had not published its accessibility tree yet. Realm now sees that the stream belongs to the earlier boot and starts a fresh one. A device shut down this way shows as off until `simulator_open` boots it. (#639, fixes #638)
- A Realm tool call from a Claude session could fail with "ECONNRESET: The socket connection was closed unexpectedly", often two parallel calls at once, after the session had sat a few seconds since its last call. Realm's tool server closed a quiet connection after 5 seconds while the Claude CLI kept it for its next call, and the CLI does not retry. Realm now leaves closing it to the CLI. (#640, fixes #637)
- The lit row in the skill picker now has the same rounded corner as the rows in the model, @ and / pickers, where it used to come out as a pill. (#604, fixes #528)

## v2.21.0 - 2026-11-20

Closing a tab a page opened brings you back to the page that opened it.

### Improved

- **A tab a page opened hands you back to that page when it closes.** In the browser pane, when a tab that a page opened from another tab closes while it is in front, the tab that opened it now comes forward, as in a browser. It works the same whether the page closed itself or you pressed its ×. If you have picked another tab in that pane since it opened, switched spaces or reopened Realm, the tab beside it comes forward, as before. (#585, fixes #571)

## v2.20.5 - 2026-11-20

An error inside Realm no longer stops every window behind an error box.

### Fixed

- When something went wrong inside Realm itself, macOS put up an error box titled "A JavaScript error occurred in the main process", and every window waited until someone pressed OK. Realm no longer shows that box, and carries on. (#581, fixes #567)
- In the browser pane, a tab whose page closes itself is now removed from the space, the way pressing its × removes it. Before, it left the tab bar but was kept in the space, one more for every tab that closed itself. (#583, fixes #572)

## v2.20.4 - 2026-11-20

A window a page opens by itself, with no click, now works, and shows in the same tab.

### Fixed

- In the browser pane, when a page opens a window by itself, with no click behind it, Realm still shows the new page in the same tab, but it is now the page the site opened rather than a fresh load of its address. A page that writes to the window it opened, or waits for it to answer, now hears back, and a form a page sends to a new window keeps what was filled in. Before, the page was handed a window that was already closed, and the form arrived empty. Back returns to the page that opened it, as it was left rather than reloaded, and when the new page closes itself that page is shown again. Forward does not return to the new page after Back. (#557, fixes #543)

## v2.20.3 - 2026-11-20

A new tab whose page closes itself straight away no longer stays behind as a blank tab.

### Fixed

- A page opened in a new tab that closes itself straight away could leave its tab open over a blank pane when Realm was slow to show it. The tab now closes, the way it does when a page closes itself a moment later. (#570, fixes #569)

## v2.20.2 - 2026-11-20

An agent's click no longer pulls your keyboard into the tab it opens.

### Fixed

- When an agent clicks a link that opens a new tab, the tab no longer takes the keyboard or the focused pane. Before, if the page the agent clicked in was the one you had last clicked or typed in, its new tab took the keyboard, and it could take the focused pane too. A tab you open yourself with a click still takes the keyboard, and one opened behind with a ⌘-click or a middle-click still leaves it where it was. (#564, fixes #561)

## v2.20.1 - 2026-11-20

A tab whose page closes itself now closes, and the "update ready" question no longer holds Realm up.

### Fixed

- In the browser pane, a tab whose page closes itself, as a page opened from a link may when it is done, now closes as if you had pressed its ×. Before, the tab was left on a dead page. (#559, fixes #558)
- The "Realm update ready" question no longer stops Realm until it is answered. It is now a sheet on the Realm window you are in. When no Realm window is in front as the download finishes, it is not asked, and the restart button in the rail and in Settings > General still offers the update. Before, agents' browser tools answered "host not answering" for as long as the question was up, and the actions they had given up on all ran at once when it was answered. An action an agent has stopped waiting for is now never run late. (#563, fixes #562)

## v2.20.0 - 2026-11-20

Documents, sheets and code files download as typeset PDFs.

### New

- **Download as PDF.** "Download as PDF…" sits in the documents pane's ⋯ menu, the file menu on the documents home's cards and rows, and the ⋯ menu of the file viewer. Markdown prints as a document, a CSV or TSV as a table, and a code file as one highlighted block under its name. The page is dark ink on white whatever your theme, with the title and page numbers in the footer, and headings become bookmarks. Paper is Letter or A4, following your Mac's region. Realm asks where to save, starting in Downloads. (#545)

### Fixed

- A tab you open by clicking a link in the browser pane now takes the keyboard. In 2.19.1 the keyboard stayed with the page you clicked, hidden behind the new tab. A tab opened behind, with a ⌘-click or a middle-click, still leaves the keyboard where it was. (#547, fixes #546)
- When a Markdown file in a space links a picture by a relative path, the picture now draws in the Documents pane instead of showing as broken. A path is read from the file's own folder, and one starting with / from the space's folder. Saving keeps the path as you wrote it. (#549, fixes #548)
- The suggested prompt hides while you dictate into an empty prompter, so the words you say no longer draw on top of it. It comes back if dictation stops with nothing heard. (#552, fixes #550)
- Dictation no longer adds a second full stop after a long pause, as in "run the build..". (#553, fixes #551)

## v2.19.1 - 2026-11-19

Dictation listens until you stop it, and new-tab links stay in the browser pane.

### Improved

- **Dictation keeps listening until you stop it.** A pause no longer ends dictation. It runs until you press the mic button or Esc, and the words heard so far carry over from one sentence to the next. It still stops on its own if the microphone goes away or won't open, and the words heard by then land in the prompter. (#538)
- **The mic turns into a stop button while you dictate.** The mic grows into a small red pill with four level bars that follow your voice and a stop square. Press it to stop. (#542)
- **New-tab links open as tabs in the browser pane.** A link or form meant for a new tab, a ⌘-click and a middle-click now open a new tab beside the page instead of replacing it, and so does a page that opens a window when you click, up to three tabs for one click. A plain click brings the tab to the front. A ⌘-click or middle-click opens it behind, so you stay on the page you were reading. When an agent clicks one of these links, the tab opens without taking the keyboard from what you are typing. Sign-in popups still open as their own windows. In a chat and in the Documents editor, a middle-click on a link now follows your "Links open in" setting, and when it opens in Realm the tab goes behind. (#539, fixes #537)

### Fixed

- When dictation stops on a problem, the words it heard are kept. They land in the prompter as heard, next to a note about the problem, instead of being cleared. (#541)

### Realm for iPhone

- Every teammate at the head of Home. Home opens with a row of every teammate's mark and name, on All, Needs you and Pinned, so any teammate's chat is one tap from launch. A dot beside the name shows when it is working or needs you, and the name is bold while its chat is unread. A long press opens the same actions as the Team row. (#534)
- A pairing the phone can't read says so. When the phone can't read its pairing or keys from the keychain, it shows a plain error instead of the scan screen, so it no longer looks as if the phone was never paired. A copy of Realm that wasn't signed to open its keychain is told to install Realm from TestFlight. (#526, #535)

## v2.19.0 - 2026-11-19

A space gets a page of its own, and Documents gets a grid.

### New

- **The space's name opens its page.** Click the name at the head of the sidebar, or focus it and press Enter or Space, and the space's page opens on the section you last chose. The ··· menu, the right-click menu and Rename work as before. (#508)
- **A space's page is headed by the space.** The page opens with the space's icon in a tile of its colour beside its name, with the section you are on named underneath. Name, Icon, Color and Profile sit together in one card, with Delete in its own card below. Fields and buttons are larger and see-through over the pane, and the Worktrees list shows three checkouts with "Show all" for the rest. (#510)
- **Queued messages keep their model.** A message you queue runs on the model, effort and fast mode the picker showed when you queued it, even if you change the picker before its turn. Each row says what it will run on when that differs from the picker or the running turn, and the picker goes back once the turn ends. (#509)
- **Documents in a grid.** The Documents home has a List / Grid switch, and Realm remembers your choice. In Grid each file is a card with a preview: pictures and video show their thumbnail, PDFs their first page, Markdown the top of the page rendered, and code, text and CSV their first lines. A card opens, drags and previews with Space just as its row does, and the arrow keys move across the grid. (#515, #514)

### Improved

- **Glass pickers frost what is behind them.** The model, mention, slash and skill pickers and the selection bar now blur the words under them instead of leaving them sharp. (#503)
- **Glass fits every surface.** The prompter, the pickers, the selection bar, the selected segment of every segmented control and the knob of every switch each get a lens drawn for their own box, with a light rim on two sides, closer to macOS 26. (#505)
- **Dark Glass takes the picture's light.** Over a picture, dark Glass stays as bright as what is behind it and keeps its colour, dimming only as far as its words need to stay readable. Over a dark picture it no longer turns navy or near black, and over a bright one its words keep their contrast. This reaches the prompter and the model, effort and account pickers. (#516)
- **Glass inside the model picker.** With Glass on, the lit row, the effort track and the account row and its menu are see-through tints instead of grey blocks. (#507)
- **The account list grows out of its row.** In the model picker, the account list opens upward from its row, in Plain and in Glass. Reduce motion turns the animation off. (#507)
- **The prompter names its mode.** In Plan and Ask mode, a quiet word beside the permission chip says so ("Plan", "Ask mode"), and clicking it goes back to Build. An active goal shows "Goal". Build shows nothing. The coloured ring around the whole prompter is gone, and the card keeps a soft wash of the mode's colour. (#502)
- **The Plain model picker takes the picture.** In Plain over a picture, the model picker shows the picture through it, blurred and dimmed, instead of a grey panel. With no picture, or with Reduce Transparency on, it keeps its solid surface. The account switcher's well and hovered row are tints in both looks, and the hovered row stands clearly above the rest. (#517)
- **Glass under Low power.** Realm's own Low power no longer turns Glass off. When the Mac's Reduce Transparency or Low Power Mode is holding Glass back, Settings ▸ Appearance ▸ Controls says which one and where to change it in System Settings. (#503)
- **Document cards on one curve.** On the Documents grid and in the Library, a file card, the preview well inside it and the button in the well's corner now share one curve, so a hovered card shows a single clean edge. (#531)

### Fixed

- On a Retina screen, the dark Glass model picker no longer shows the transcript through it. (#505)
- Going back to a space opens the screen you left it on, the same chat with its side pane and any page that was up over it, instead of the space's newest session. Each window remembers its own, and it holds after a relaunch. If that session has since been deleted or archived, the space opens on its Overview. (#512, fixes #511)
- Text scrolling under a bar no longer shows twice, sharp with a blurred copy on top. The edge of Settings and the other pages, the transcript under its bar and the lines above the prompter now blur once, with Glass on or off. The blur above the prompter comes in only as far as the chat runs past it, so the last line is no longer smudged when you stop a few pixels short of the end. (#506, #523)
- The prompter has its squircle edge back, in Plain and in Glass, and the strip under it and the band above it now sit on the prompter's curve instead of meeting it with square corners. (#504)
- The chosen segment of every segmented control now follows its track's curve, so the two corners run parallel, and under Glass the rim follows the same curve. Segmented controls also grow with the text size instead of cutting off their labels at large sizes. (#525, #527)

## v2.18.0 - 2026-11-18

Realm lets the picture through.

### New

- Glass, a look for Realm's floating controls. In Settings, Appearance, Controls, choose Plain or Glass. Glass is a lens with a lit edge on the prompter, the pickers, the selection bar, the selected part of each segmented control and the switch knobs. Over a picture it bends the picture itself and adds no fill of its own. Plain is the default, and Glass goes back to Plain under Reduce transparency, Low power and the Mac's Low Power Mode.
- Import a theme from Appearance. "Import a theme" under each face's themes lists the themes your installed editors carry (VS Code, Insiders, Cursor, Windsurf and VSCodium), then "Choose a theme file" and "Describe a theme". Picking one opens a new session with the import already asked for, and Realm switches to it.
- Footnotes in an agent's answer. A small number sits in the line, the notes sit under a hairline at the end of the message, and clicking a number or its back arrow jumps within that message.
- Two new choices in Settings, Appearance. "Prompter over a picture" is Blur (the default) or Clear, which shows the picture as it is. "Your messages" is See-through (the default) or Theme colour, which keeps the solid bubble.

### Improved

- Over a picture or a loop, the prompter and your messages take the picture's colour instead of laying a grey on it. The prompter's ground is the picture itself, blurred and dimmed, and the brownish glow round it is gone.
- Panes start fully see-through on a new install. If you moved the Pane translucency slider, your setting is kept. Settings and the other pages stand on the same ground as a session.
- Long lists in Appearance fold after three rows, with "Show all" to open the rest in place. The theme grids, imported themes, backgrounds and your images all fold, and a choice past the fold still shows. Backgrounds that move wear a play mark.
- Markdown sits on light tints of the text colour, so the pane and the picture show through tables, code and inline code. Tables are rounded cards, headings, lists, quotes and callouts are calmer, and code in Documents has the same language label, copy button and colours as in a chat. Typing in a document with long code blocks is much quicker.
- The Agents tab orders its sub-agent tabs like its cards: waiting on you first, then working, then ended. Ended ones fold behind "Show all", and the tab you are reading never folds.
- The "···" beside the space's name is always shown, not only on hover. The Team access card can be closed, and it comes back only when the team's access changes.
- The Documents home draws each file as its mark alone, and its search and New thin with the pane. Document tabs and the home's rows share the rounding of Realm's other controls, and the home tab is now the same height as the rest.

### Fixed

- Footnotes in an answer no longer show as raw text.
- Scrollbars on code blocks and wide tables stay off the rounded corners, and a table's tinted head and rows run all the way into its corners.
- Callouts in markdown are drawn as callouts again, not as plain quotes.

## v2.17.2 - 2026-11-17

- Quitting Realm ends the agent checks it had running. The checks Realm runs to see which agents are installed (opencode, Hermes, Cursor and others) no longer keep running after the app has closed, and neither does anything they started. A check cut short by quitting no longer marks that agent as unavailable the next time Realm opens.
- Stop on a Codex session no longer goes to a turn that had already finished. Before, the next message you sent also tried to add itself to that finished turn before starting a new one.

## v2.17.1 - 2026-11-17

- Realm can ask for Calendar, Reminders and Contacts. Before this release the signed app was missing the two permissions macOS checks for, so it refused without ever showing its prompt. If one of them already shows as off in System Settings, Privacy & Security, switch it on there.
- A sub-agent that starts a background command is no longer called done while that command is still running. Realm waits until the command reports back and the sub-agent has answered it, and the report says it waited. Recaps are now written one at a time, so ending several sessions at once no longer starts several at the same moment.
- Realm closes without hanging. Quitting no longer waits on an agent that started late, a connection still answering a request, or a scripted turn that was stopped partway.

## v2.17.0 - 2026-11-17

Backgrounds can move.

### Desktop

- A background can be a loop as well as a picture. It plays on the empty session and behind the chat, with the same readability rules on every frame, in light and dark, and the loop point is dissolved so it does not tick.
- Add your own loop. In Settings, Appearance, Background, you can add an MP4, MOV, WebM or GIF the same way you add a picture.
- A loop holds still when it should: under Reduce motion, Low power and the Mac's Low Power Mode, and whenever the window is hidden or covered, its display is asleep or the screen is locked. The Motion switch in Settings, Appearance is now on unless you turned it off.
- Sixteen new backgrounds, each with a light and a dark take. Eight move: Sunlit Reef, Abyss Glow, Summer Crossing, Lantern Market, Nebula Crossing, Snow Cabin, Synth Coast and Moon Guardian. Eight are pictures: Rooftop Dusk, Mech at Dawn, Wandering Blade, Ringed Giant, Golden Skyline, Rain Boulevard, Sky Canyon and Sky Islands.
- A session you have read stays read when its recap lands. In 2.16.0 the recap, written after a quiet spell, brought back the unread dot, and the phone's "Done".

## v2.16.0 - 2026-11-16

Realm spends less of your plan and waits less.

### Desktop

- Teammate chats stay small. A teammate's home chat now compacts at about 250K instead of near the top of the model's window, so each wake-up, clock run and teammate message reloads far less. After a compaction the chat is reminded of the tasks it started that are still open.
- Clocks survive a timezone change. Moving your Mac to another timezone no longer fires every clock a second time, and editing a clock or renaming a teammate can no longer re-run a slot that already ran.
- Recaps wait until a session is idle. A session's recap is now written once it has been quiet for ten minutes or is put away, not after every turn. The trade: the hint in the prompter that a model writes, and the fuller Inbox line, now arrive after that quiet spell, and Realm's own hint shows until then.
- A sub-agent that runs out of time hands back its work. It is asked for its report first, and the session that started it gets that report and the files it changed instead of its last line.
- A dead browser pane fails at once. Once a page has stopped answering, the rest of a batch fails with the reason instead of waiting a minute for each step, and a page that crashed reloads itself.
- The empty session's picture also holds still while the window is resized.
- The commands, mentions, skills and add-agent lists stay below the top of their pane in a short window.

### Realm for iPhone

- Realm's own menus for +, Mode, More and the profile switcher. Mode puts its modes and its permissions in two labelled groups, and the profile switcher is the whole title.

## v2.15.1 - 2026-11-16

- Resizing the window no longer stutters with a picture behind a chat. The picture holds still while you drag and is drawn again once the size settles.
- The greeting on a new session steps aside while a list is open over it, so the commands, mentions, skills and agents lists no longer cut its text in half.

## v2.15.0 - 2026-11-16

Your background stays with you for the whole chat, and the window can be as see-through as you like.

### Desktop

- Your background stays behind the chat. The picture a new session shows, whether your own, a gallery picture or a generated look, now stays behind the whole conversation once it begins. It is softly blurred and dimmed only as far as the words need to stay readable, so a dark picture stays nearly whole and a bright one gives up some brightness instead. Background Off still means none.
- Both translucency sliders run the whole way. In Settings ▸ Appearance, Pane translucency and Sidebar translucency now go from solid to none of the surface at all. The defaults and any value you saved do not move, so nothing changes until you move a slider. The tooltip says that past the default, text gets harder to read over a bright or busy desktop. Reduce Transparency still makes both solid.
- The prompter thins with the pane. It goes from 40% at a fully see-through pane to solid at the default, so it no longer sits as a dark block on a see-through window. Its quiet text and hints step toward the body ink as it thins. At the default and above it looks exactly as before, and Reduce Transparency keeps it solid.

### Scheduled runs

- A failed scheduled run says what happened in a sentence, such as "The run stopped with an error. Open its session to see where." on the Mac's Scheduled page and on the phone. Runs stored before this keep their old text.
- A session a schedule started is marked as a scheduled run for the phone.

### Realm for iPhone

- Grey text you can read. List heads, footers, values, hints and placeholders use Realm's inks, and every empty view has one layout: a glyph, a title, one line and at most one action.
- Controls within thumb reach on the big phone. New session puts its chips, field and Start at the foot of the sheet. A question with up to four options shows them on the request card, so one tap answers it. Search results grow up from the field at the foot.
- Videos on iOS 27. Where the system offers no 720p export, Realm makes the video itself, at most 1280x720 with no location or other metadata, tone-mapping HDR video as the system does. A long clip now fits the 100 MB limit up to 8:00.
- Home shows Library, Memory and Scheduled as cards at the head of the list, one tap each. The Scheduled card carries the number of new results, and a row a schedule started reads "Scheduled run".
- Large text in the composer and Settings. At the accessibility sizes the composer's chips grow and wrap instead of being cut, the request dock keeps every word, and Settings keeps its labels whole.
- Plainer wording. A call waiting on your permission says "Waiting for you", an empty Review says "Nobody is waiting on your review.", every sheet closes with the X, and a sheet says "Save" or "Create" in words.
- Before iOS asks to send notifications, a Realm sheet says what they are for. Not now stops it asking, and Settings ▸ Notifications still offers it.

## v2.14.0 - 2026-11-15

Realm takes its own limits off custom commands and MCP servers.

### Custom commands

- Custom commands take any command file Claude would. Folders nest, so `git/commit.md` is `/git:commit`. Frontmatter is optional: a plain `.md` runs, and the picker shows its first line. There is no size limit. Names can use either case, `_` and `.`, and they match without regard to case.
- Your repo's own `.claude/commands` are read too, between the space's commands and yours, so a worktree brings its repo's commands with it.
- `$0` is now the first word and `$1` the second, as in Claude. This changes existing Realm commands: one that used `$1` for the first word now gets the second, so change it to `$0`. `$ARGUMENTS[N]` and quoted words work too, and a command with no placeholders still gets what you typed after it.
- A command name that can't be typed, such as one with a space, is listed with the reason instead of being skipped without a word.

### MCP

- An MCP tool call is no longer cut off at 60 seconds. It can run for up to an hour. A server that dies or closes its connection still fails the call at once.
- On Claude, large results stay in the conversation up to 100,000 tokens and 500,000 characters, up from 25,000 and 50,000. Past that they go to a file, as before, so nothing is lost.
- On Codex, an MCP result longer than Codex keeps is saved whole to a file. Codex keeps 40,000 bytes of a tool result and cuts the middle out, with no copy. When a text result from an MCP server is longer than that, Realm saves all of it to a file and gives Codex the first 16 KB or so and the path, so it can read the rest. The file is deleted with the session, or after 7 days.
- Test connection waits for a slow first start, up to 60 seconds instead of 5. After 4 seconds it says it is still starting, with Cancel.
- A failing server comes back by itself. Realm tries it again after 30 seconds, then waits longer each time up to 5 minutes, instead of waiting for you to press Retry. When it reconnects on its own, Settings ▸ MCP lists its tools without Refresh tools.
- Tool names over Claude's 128-character limit are no longer dropped. Realm lists them shortened with a short hash and still calls the real tool. Server names can be up to 106 characters.
- MCP views have no 5 MB cap, and Realm's own tools that used to clip long text (reading a document, a session, a browser page or a simulator's elements) now page through it instead.

### Smaller fixes

- Cards have no shadow. Every card is its fill and nothing else, in light and dark. Files, saved turns and the device toolbar keep theirs.
- A picture in the Documents pane sits in the middle of the pane. One taller than the pane starts at its own top and scrolls from there.

### Realm for iPhone

- Send videos from your photo library. The photo picker shows videos alongside photos. The phone exports each one to an MP4 of at most 1280x720 with no location or other metadata, and its tile shows a frame from the video and how long it runs.
- Videos up to 8:00 and 100 MB. A short clip goes with its message. A bigger one goes to your Mac in chunks before the message, and if the connection drops it carries on from where it stopped. On cellular or Low Data Mode, Realm asks before sending a video over 25 MB.
- A sent video keeps its frame and length on the phone. Your Mac keeps a video sent from iPhone for a day, as it does any file. Opening one it no longer has says so.
- On a Mac running an earlier Realm, the phone sends only videos up to 1:00 that fit in 8 MB.
- A sent photo keeps its picture on the phone after your Mac clears the file.
- Amber is the only colour a state wears: amber where something needs you or failed, the quiet ink otherwise. Green checks, blue steps and red failures are gone.

## v2.13.3 - 2026-11-15

One fix: Realm now quits when the system or a signal tells it to.

- `kill`, Ctrl-C in the terminal that started it, and a macOS log out, restart or shut down all used to leave Realm running in the menu bar, because every quit was treated as "keep running in the menu bar".
- A signal (SIGTERM, SIGINT or SIGHUP) now exits the app and leaves the server and its agents running, so the next launch picks them up where they were.
- At a log out, restart or shut down, Realm stops its server and its agents first and then exits, without asking. A clean stop takes well under a second. If the server does not answer, Realm waits up to about 24 seconds before giving up on it.
- Cmd-Q, Quit in the menu and closing the last window are unchanged: Realm stays in the menu bar, as before.

## v2.13.2 - 2026-11-15

Two security fixes, both rated Low. Each needed an unusual setup to matter, and there is nothing to do after updating.

- A saved password is only typed into a field that belongs to the site it was saved for. Realm used to check only the address of the page itself, so when a page framed content from another address on the same site, an agent filling your password could be pointed at a field inside that frame. Realm now checks the frame the field is in, and refuses a field it cannot place. Sign-in codes are checked the same way.
- A remote MCP server can no longer have Realm resend your header secrets to another site through a redirect. The MCP SDK Realm uses to talk to these servers moves to 1.32.2, which fixes two advisories.

## v2.13.1 - 2026-11-13

- An agent can no longer approve its own permission cards or switch off the sandbox through Realm's local socket. The token in `~/Realm/daemon.json` used to open every method Realm's server has, and an agent running with the sandbox off could read that file. That token now opens only what the `realm` command line itself needs, and the app keeps the full one to itself, in no file, command line or environment. There is nothing to do after updating.
- `realm pair` on a Mac now shows the code in the terminal, and you accept the phone in Realm's window. On a server started with `realm serve`, where there is no window, it still asks in the terminal.
- What this does not close: with the sandbox off, an agent running as you can still edit Realm's database file directly, and on Linux without a keyring the app's token is not really sealed between launches. The sandbox is what protects those files, so leave it on for agents you do not fully trust.
- Swipe phases and the live iPhone picture work on Macs older than the one that built Realm. Every native helper was built for the build Mac's macOS (27.2), so on macOS 15 two of them, the one that reads swipe phases and the one behind the live iPhone picture, would not start. All of them are now built for macOS 13 and later, except dictation's, which needs macOS 26. A helper built for a newer macOS than it should be now fails the package before it can ship.

## v2.13.0 - 2026-11-13

- Dictation in the prompter. Click the mic and speak: your words appear in the prompter as you say them, in quiet ink until the recogniser is sure, then settle into normal text you can edit before sending. A second click, Esc or a 2.5 second pause stops it. Recognition is this Mac's own, so the audio never leaves the Mac. It needs macOS 26 or later, and on an older Mac there is no mic. Abdul came up with talking to Realm, and this is the part of his ask that ships first.
- The first time a Mac dictates, the speech model comes from Apple, and the prompter says so while it downloads.
- Settings ▸ Dictation has the microphone picker and "Clean up dictation", which is off by default. Turned on, it tidies what was heard, and Undo puts back exactly what you said.
- Smaller fixes: a cut-short tab hands its name to the system's tooltip when Realm's own has no room.

## v2.12.0 - 2026-11-12

- Ask an agent to make a space. "Make me a space for taxes" makes it, in a turn you started, with a line in the chat that names the space and an Open button. Add "and take me there" and the window lands on a new session in it. An agent cannot make one in a turn a teammate's message started.
- Gemini's models are in the model picker, read from the Gemini CLI you have installed, with Auto marked as the default.
- A signed-out Gemini says what works now. Log in with Google no longer works on a personal account, so the hint tells you to pick an API key, Vertex AI or a gateway with /auth.
- Side-panel tabs give up their titles before the strip scrolls, so six tabs fit where one used to fall off the end. The tab that is showing keeps its name and its close button, and the others show their full title on hover.
- Settings ▸ Sandbox: each posture's radio sits on its name's line, and "Allow network access" is a checkbox with its words beside it.
- Realm for iPhone: confirms and rename are on Realm's own sheets, not glass dialogs.
- Realm for iPhone: the blur under the bar and above the composer ends where they do.
- Realm for iPhone: the queued message card has one inset and one left edge, and the message uses the row's width.
- Realm for iPhone: a new branch pushes and opens its pull request in one confirm.

## v2.11.1 - 2026-11-12

- A task an agent schedules runs no higher than the session that made it. Scheduled from a session on Ask each time, it asks each time. Scheduled from Full access, it runs in Full access. A task you make yourself in Scheduled runs in the mode you pick there, and tasks that already exist keep running as they do today.
- A folded run says how many calls Full access ran on its own, for example "1 command, 1 ran without asking".
- The model picker ticks the model that will actually run when a session has none pinned.
- Every text field draws its focus ring from one rule.
- The queued message's edit field keeps its whole focus ring and has room beside the caret.

## v2.11.0 - 2026-11-11

- The picture behind a new session runs to the bottom of the pane. It used to fade into the plain ground about 60% of the way down. Now it covers the whole pane at every window size, for every built-in picture, generated look and image of your own.
- Ask the Lead to change a teammate's access. "Give polish full access" in the Lead's chat now does it. Only the Lead can, only in a turn you started, and never above the Lead's own access. A line in both chats says what changed, with an Undo.
- The folder chip under the prompter holds still while git answers. Its chevron no longer flashes in and shrinks the chip.
- Realm Mobile: a pairing link opened from outside the app asks "Pair with <Mac>?" before it pairs the phone, even when no Mac is paired yet.

## v2.10.1 - 2026-11-11

- Giving a whole team Full access asks first. Choosing Full access on the Team access row shows the same red "Allow everything? Confirm" as the prompter and Settings, and nothing changes until you press it. Ask each time and Accept edits still apply at once.
- The New teammate sheet follows Team access. While a space's Team access is set, the sheet's permissions are locked to it.
- The transcript says what Full access ran on its own. A command the agent's CLI asked about, and Full access allowed without a card, reads "Ran without asking" on its row.

## v2.10.0 - 2026-11-11

- Team access: one setting at the head of the sidebar's Team list puts every teammate in a space on one access level (Ask each time, Accept edits or Full access), now and for teammates made there later. It reads Mixed when they differ. A teammate changed on its own afterwards keeps its level and makes the space Mixed.
- The access chip in a teammate's chat now sets the teammate, not that chat alone, and its running task sessions follow. A task session's chip still changes only that task.
- Raising a teammate to Full access answers the cards its sessions were waiting on, except a flagged command that names rm, which keeps waiting for you.
- A new session opens on a picture behind its greeting, on by default: Sky by day and Webb's "Cosmic Cliffs" at night. Settings ▸ Appearance ▸ Background has a gallery of paintings, space images and looks made for Realm, pictures of your own, Off and Shuffle, with the credit for every picture in Picture credits.
- Claude Fable 5.2 is in the model picker.
- Full access follows one rule for what runs without asking, whichever agent asks, and each command it lets through is written on the session's record.
- Delete is drawn as a trash can, and the x stays for closing and removing.
- Text you have to read is set in a more readable ink, and your own messages have a tone behind them in light mode.

## v2.9.5 - 2026-11-11

- The window's frame colour now runs as one strip across the top of the session panes and the side panel. Both sit under it as sheets, the way the sidebar's list does, and the lines between panes start under the strip.
- A side panel tab shows its full name in a tooltip only when the name is cut off.
- Sheets close with a drawn icon instead of a typed character.
- In light mode, cards lift with a shadow as they do in dark, without the extra ring around them.
- The install card gives a plain sentence where a raw error showed.
- Connection rows say Connected as a plain word, with no green dot. A failure stays amber.
- The Permissions tooltip in Settings no longer covers the row below it.
- A new session's bar shows no status before anything has been sent, and a folded sidebar leaves nothing to focus under the window buttons.
- A menu opened by a press lights no row until the pointer moves, and with no model pinned the model picker ticks its Default row.

## v2.9.4 - 2026-11-11

- A session in Full access no longer stops on an "Allow Bash?" card when Claude Code simply could not parse a command, such as a JavaScript snippet passed inline. Realm runs it and notes it in the log. A flagged command that names rm still asks, and so does one that asks to leave Claude Code's sandbox.
- Changing a teammate's access now reaches the task sessions it already has running. Raising it to Full access answers the cards those sessions were waiting on, except questions, plan approvals and the browser's own checks. Lowering it holds their next step to the new level.
- Show all unfolds the space's own sessions in place, and a Needs you row no longer repeats the space you are in.
- The rail's icons are drawn at one size, and each button has a 40 by 40 press area.
- The Engines page says Ready and Not installed as plain words, with amber only for Signed out or Couldn't check. Where a raw error showed, it gives a plain sentence.

## v2.9.3 - 2026-11-10

- A permission card says who is asking first ("Claude asks", or the teammate's name), then shows the command once. Its keys are drawn as the menus' key chips, with one Return glyph.
- The /, @, + and model pickers share one width and one row height, and a picker that opens under a resting pointer keeps its first row lit.
- An error that is a sentence reads in the app's own type, and captured output keeps the mono box.
- A long server name on a tool row ends in an ellipsis, and the note about attachments an agent cannot see fits on one line.
- A new tab's page shows the shortcut beside Terminal, as the + menu does.
- In the side panel, the showing tab is marked by its label's ink, not an accent colour. The session summary sets only folders, branches and models in mono, and its section heads are easier to read.
- The browser's address and find fields show the app's focus ring.
- On a teammate's Computer tab, the Now and Done rows line up on one edge.

## v2.9.2 - 2026-11-10

- A security code Realm fills in for you stays out of everything an agent can read of the page afterwards: its snapshots, the page's text, and the console and network logs. In the agent's screenshots the field is painted over. A screenshot can still show the digits if the page draws them somewhere other than the field, or inside another site's frame.
- Every empty page and pane shows the same empty state, and a button you cannot press yet is dimmed once, not twice.
- Settings draws its controls one way: segmented controls sit at their own width with one line under each label, and sections open with the chevron the rest of the app uses.
- The Engines page shows each engine's state as a dot and a word and its facts as plain text, and Update all is the page's one primary button.
- Connections has its sections in the sidebar's column, as Settings and the Library do, and every Connect is a plain button.
- On first run, agent names keep their width, the default folder gets its own line, and the caret stays on its field when something above it grows.
- The tooltip for a two-line row sits under the row, not over the chip under the pointer.

## v2.9.1 - 2026-11-10

- The key Realm's windows use to reach its own server no longer shows on any command line, where other programs on your Mac could read it, and agents working in a sandbox can no longer read it from a file or inherit it. After updating, quit Realm fully and reopen it, because windows that were already open keep the old command line.
- The / picker is as wide as the @ picker, so its hints are no longer cut short. A note about attachments names each file by the name you picked, and two files with the same name are told apart.
- Machine cards and simulator devices are drawn as cards, and the side panel's tabs are no longer crushed when the panel is narrow.
- Every picture gets the same edge, in light and dark.
- A sidebar row shows a tooltip only when its name is cut short. The tooltip sits beside the row and no longer repeats the row's state.

## v2.9.0 - 2026-11-10

- A turn's sources show as a stack of site icons: three, then a count of the rest.
- Security codes sent to Messages and Mail can be offered in a site's one-time-code field in a browser pane. Turn it on in Settings, under Passwords. An agent has to ask each time, and never sees the code.
- Every row of a run lines up on one edge, and a tooltip no longer covers the row it describes.
- Realm Mobile: the diff pane and the pull request on the phone. See a session's changes, stage files, commit, push and open a pull request, and read a pull request's checks, files, comments and reviews.
- Allow always now lasts for the session only, and never writes to your Claude settings.
- Web pages in browser panes are refused the camera, microphone, location, notifications and every other permission, except fullscreen and writing to the clipboard.
- A password Realm fills stays out of what an agent can read, even if the page later shows the field as plain text.
- The packaged app ignores NODE_OPTIONS and debugging switches, loads only its own sealed code and checks it first, and encrypts the cookies its browser panes keep. Agents are kept out of the data Realm's browser engine stores.
- PDFs are read with a newer pdf.js, past a flaw that let a PDF run script.
- Electron moves to 45.3.0, which brings three weeks of browser security fixes to every pane.

## v2.8.5 - 2026-11-09

- The About window no longer opens by itself. It now opens only when you pick About Realm from the menu.
- Realm Mobile: make, change, pause and delete scheduled tasks and teammates' check-ins from the phone.
- Realm Mobile: a scheduled task with no runs yet says what it is waiting for, an unread run shows as a bold title, and a failed run's reason reads in quiet ink.

## v2.8.4 - 2026-11-09

- Realm Mobile: browse a space's folder and the Library on the phone, and search them. Files outside the folder, and files that hold a secret, stay off the phone.
- Realm Mobile: read, search, edit, add and remove memories in the memory library.
- Realm Mobile: two terminal tabs with the same name can now be told apart.

## v2.8.3 - 2026-11-07

- Open a space in a new window, windows come back after a relaunch, and each window is named by its space.
- @ mention your open tabs as context cards, on the Mac and the phone.
- The Photos-style blur is back and the glass is gone, on the Mac and the phone.
- The Computer tab's Stop button says exactly what it stops.
- Tooltips no longer cover open menus.
- Realm runs the newest copy of an agent's CLI on your PATH, so an older copy no longer hides newer models.
- A session with no model picked is named and ticked by the model its CLI really runs.
- Realm Mobile: search the Mac's sessions and find words inside a session; watch the Mac's browser and terminal panes; delete, fork, move and switch a session's agent, and save its turns; follow a session's goal and to-do list, with a working session on the Lock Screen and in the Dynamic Island; make, archive, lead and reorder teammates; quieter colour throughout.

## v2.8.2 - 2026-11-04

- Sub-agents run on the model their parent runs, and every label shows the model they really run.
- A session row is marked unread once its sub-agents finish, not before, and selecting it clears the mark.
- A teammate's Computer tab says what it is doing on this Mac: what needs you, what is working, and what each finished session opened, merged or shipped.
- Realm Mobile: replies draw math, diagrams, charts and comparisons; the composer has slash commands and @mentions; answer a permission or reply straight from a notification; amber is the only colour a state wears.

## v2.8.1 - 2026-11-04

- A new sidebar: your spaces sit on a rail and the column shows one space at a time, Needs you gathers what is waiting across everything, and your avatar on the rail switches profiles.
- A teammate's sessions now live in its Computer panel.
- A reply that is still streaming survives a reload.
- A queued move survives a reload.
- Realm Mobile: your team on the phone, a calmer Sub-agents sheet, and the Move sheet names real folders.

## v2.8.0 — 2026-11-04

- Move a running session to another checkout or a new worktree, from the Mac or your phone; the conversation carries over.
- Realm Mobile: a full-screen gallery for a message's files; share photos, videos and files into a session or a teammate from any app; tap a session's title for its info; sub-agents sit under their lead.

## v2.7.2 — 2026-11-03

- Picking a model or effort in a teammate's chat now saves to the teammate.
- Setting a teammate back to Default takes effect in its open chat.

## v2.7.1 — 2026-11-03

- When a session messages a teammate, the teammate shows in the transcript with its icon, what it was asked, and whether it is working or done.
- Team and Sessions in the sidebar fold away and stay folded.
- The account switcher is cleaner: one row per account, and its own panel for signing in.
- Each teammate shows the model it really runs.
- Realm Mobile shows sub-agents under their lead session.
- CI is faster.

## v2.7.0 — 2026-11-02

### Teammates you message

- **A teammate is an agent that stays.** Give it a name, what it does, an icon, a model and a folder, and it
  keeps one chat you come back to. Its chat is a real session: replies stream, and its questions and
  permission cards are answered in place.
- **Teammates start their own sessions for the work** and tell you in a sentence or two, with a link.
  Those sessions are listed under the teammate in the sidebar and in its Computer panel, never hidden, and
  a piece of work one teammate hands to another sits under the session that asked for it.
- **Teammates talk to each other.** Any agent in the space can see who is on the team and message a
  teammate, and wait for its answer. Type `@cto` in any prompter to pass a message to that teammate.
- **A Lead routes the work.** Make one teammate the Lead and it hands each ask to the teammate who fits,
  so you are not the one in the middle.
- **Teammates can check in on a schedule.** The message lands in the teammate's chat, unread, and its
  answer waits there for you.
- **Each teammate has its own Computer panel:** the Mac it runs on and whether it is working, its Files,
  Terminal and Simulator, and every session it started, newest first.
- **New icons.** A teammate wears one flat colour in one of eight shapes, with two small eyes. Pick them
  when you add it.
- **What changed from the first Teams.** Your teammates and their schedules come across as they were, and
  keep Full access, as their runs had. The first Teams' Review batches, posting tickets, record pages,
  policies, team vault and Lab are gone; their data stays on disk. "Add teammate…" in the prompter's +
  menu, which adds a sub-agent to a session, is now called "Add sub-agent…".

### Every agent's memory in one place

- **Library ▸ Memory lists every memory file your agents read:** Realm's memory repo and documents,
  Claude's `CLAUDE.md` files and project memory, Codex's `AGENTS.md`, Cursor's rules and Gemini's
  `GEMINI.md`. Search them all at once.
- **Read, edit, add and delete them there.** Each memory says which agents read it, and its `[[links]]`
  open the memory they name. An edit in Realm's memory repo is one commit; Realm asks once before it
  writes into an agent's own file.

### Switch agents and accounts mid-conversation

- **Move a conversation to another agent.** Pick a Codex model in a Claude session, or the other way
  round. Realm writes a summary of the conversation to a file, hands it to the new agent, and the
  transcript shows "Switched from … to … · Summary".
- **More than one Claude or Codex account.** Add accounts in Settings ▸ Engines or from the prompter's
  model menu, and pick which one a session runs on. When an account hits its usage limit, Realm offers
  to continue on another.

### Smaller fixes

- **A sub-agent's report opens and closes** wherever it is shown, and a long one starts closed.
- **A sub-agent's brief reads in parts** (where it works, what to read first, what to build) when the
  sub-agent is opened as its own session, too.
- **A new session made in the Activity view** is selected, scrolled into view and ready to type in,
  however you made it.
- **Codex's image generation shows the calm loader** while it draws.
- **Help ▸ Report a Bug** and Settings ▸ General ▸ About link to Realm on GitHub.
- **`realm ship`** commits a finished run's changes from the command line, and with `--push` or `--pr`
  pushes them and opens a pull request.

## v2.6.3 — 2026-11-02

### The model picker follows your CLIs

- **New models show up when the CLI has them.** Realm used to list Claude's models from a list of its own,
  so a `claude` update could bring new models that Realm didn't show. Now Realm asks the `claude` CLI itself
  which models it offers, so a CLI update brings its models to the picker with no Realm update.
  Sonnet 5.5 and Haiku 5.5 are there today.
- **Claude sessions run the `claude` that Settings ▸ Engines shows.** That's your own CLI when it works,
  otherwise the copy that comes with Realm. Before, sessions always ran Realm's own copy, even after you
  updated yours.
- **Codex picks up an update without a restart.** Realm used to keep running the Codex it started with
  after you updated Codex. Now new sessions start on the updated Codex, and ones already running finish on
  the old one.
- **The picker marks the model each CLI actually runs by default.** Claude's list showed Fable 5.1 twice,
  as a "default" row and as itself, while the CLI was defaulting to Opus 5.5. Now the CLI's real default
  is the one ticked, and it appears once.

## v2.6.2 — 2026-10-28

### Realm uses less memory

- **Settings ▸ RAM shows what Realm holds.** It lists Realm's own memory by part (agents, terminals, browser
  panes, simulators, Laya) beside the Mac's memory pressure and swap, with buttons to free it now.
- **Laya loads only when a step needs it,** and lets go after ten idle minutes. It used to hold about 2.4 GB
  all day.
- **Simulators Realm booted shut down when nobody is using them,** after 30 idle minutes, or sooner when
  memory is short. Realm never shuts down a simulator it didn't boot, one on screen, one an agent, Xcode
  or a debugger is using, or one used in the last five minutes.
- **Hidden browser panes give their memory back** after 20 minutes, and come back to the same page and
  scroll when shown. Realm never does this to a pane an agent is using, one you typed into, or one playing
  media.
- **Terminals start their shell when you first open them,** not all at once when Realm starts.
- **Idle agents and MCP servers stop sooner when memory is short.** Never one mid-turn, waiting on you, or
  holding background work such as a dev server or a loop. Browser and device MCP servers keep running
  unless you choose otherwise.

### For agents

- **`machine_status`** gives an agent the Mac's memory pressure, swap and load before a build, a full
  test suite or a simulator boot, with advice on how many test workers to use.

### Fixes

- **Checking which models an agent can run no longer leaves its helpers running** afterwards.

## v2.6.1 — 2026-10-28

### Realm on your iPhone

The Mac side of these is in this release; the iPhone side arrives in the next TestFlight build.

- **Watch a session's screens from your phone.** A Screens button in the session shows the simulators and
  machines its space has open, live at about a frame a second, with Pause and Share. A Mac app's own
  windows aren't shown on the phone yet. On a Mac older than 2.6.1, the button stays hidden.
- **Reading a session on the phone is calmer.**
  - Rows stay inside the screen, even next to a long tool name.
  - A tool's row shows a glyph for its kind.
  - Reads of several files group into one row, and files go by their names, not full paths.
  - A live line at the foot replaces the floating "Working" pill.

### Fixes

- **The Memory page names more of Claude's projects.** A Claude project whose folder has an underscore, a
  dot or a space in its path now shows that folder, not Claude's encoded name.

## v2.6.0 — 2026-10-28

### Memory that doesn't depend on the model

- **Realm keeps your memory, on by default.** Every profile now has a memory repo, made the first time Realm
  starts unless you detached yours, and each space keeps its own folder in it.
- **Claude's memory lands in Realm.** Claude sessions save what they learn straight into their space's
  folder, not `~/.claude`, and Realm commits it as each turn ends.
- **What Claude already remembered comes with it.** Realm brings each project's memory in from
  `~/.claude/projects` to the space that works there, and keeps bringing in what Claude saves outside Realm.
  A project no space works in waits on the Memory page with a choice of where it goes.
- **Every agent reads it.** Codex, Cursor, Gemini and the other agents get the same memory Claude does.
  Cursor and the other ACP agents get it at the top of their first message, and it never shows in your
  transcript.
- **Less of your context, more of your cache.** The memory a session carries is capped at 28,000
  characters (it was 150,000), with its own space's first. It stays the same across a session's restarts,
  so the prompt cache keeps hitting. `memory_search` ranks what it finds and puts the current space's
  facts first.
- **Realm learns from your sessions.** When a session goes quiet, Realm notes what is worth remembering,
  whichever agent ran it. About once a week it tidies each profile's memory, as one commit you can undo.
  "Learn from sessions" on the profile's Memory page turns it off.
- **No cheaper models behind your back.** Titles, recaps and memory learning now run on the same frontier
  model as your sessions.

### Documents keeps your place

- **Study guides come back as you left them.** Switching tab, session or space no longer resets a guide:
  answers, checked quizzes, steps, flashcards, open sections and scroll all return. A course's own
  progress survives a relaunch.
- **Every kind of file keeps its place:** Markdown in Source or Rich, code, sheets, PDFs and video, with
  your caret.
- **Your typing is safe.** Unsaved typing is kept across a switch. Documents never writes over a PDF or
  video, and never brings back a file deleted on disk unless you choose Keep mine.

## v2.5.1 — 2026-10-27

### Fixes

- **Clicks in the sidebar work again.** Since 2.5.0, a real click on Settings' pages, Back, the search
  field, the profile header, Activity, a session's row or New space could do nothing, because Chromium 156
  made the window's drag areas reach every element inside them. Only the strips meant for dragging drag the
  window now, and a window in full screen has none at all.
- **Updates finish.** Restart and update now stops Realm's server before the new version replaces the app,
  and a relaunch that finds an old or stuck server replaces it instead of showing "Connection lost —
  reconnecting…" forever. Quit Realm & stop agents waits until nothing is left running, so a fresh download
  can replace the app. If an update can't install, Realm reopens and says so.
- **Realm on Windows starts.** The installer now carries a server that can find its own packages; no Windows
  release before this one could start its server once installed. Installing over 2.3, 2.4 or 2.5 works, and
  the installer is half the size.

## v2.5.0 — 2026-10-24

### Open source

- **Realm is MIT-licensed.** The code is yours to read, build, change and ship. A few bundled parts
  keep their own licenses; THIRD-PARTY-NOTICES.md lists them.
- **Anyone can build it.** `pnpm install && pnpm build` no longer needs the Hugeicons Pro registry: without
  it, Realm draws Hugeicons' free pack, which has every icon Realm uses, drawn the same.

### Run Realm anywhere

- **A `realm` command line.** Every Realm app now carries `realm` (in `Resources/bin`): serve Realm
  without a window, open a repository, give each task a worktree of its own, run a command in each, wait,
  read logs and kill one, with `--json` for scripts. A command you start shows in the sidebar as a
  terminal, and the worktree it makes is one you can review.
- **A Realm on another machine.** `realm serve --listen` takes clients from other machines over TLS, behind
  Tailscale (`--tailscale`) or through an SSH tunnel, with access tokens you make and revoke
  (`realm token`). Save it once (`realm remote add`), then aim any command at it with `--server`.
  `realm service install` keeps it running as a systemd or launchd service.
- **Pair a phone from a terminal.** `realm pair` shows the pairing code in the terminal, so Realm for iPhone
  works with a headless server too, on Linux included.

### Realm for iPhone

- **Home, one profile at a time.** Profiles in the title, your sessions listed your way, Pinned, and a compose
  button for a new session with its space, agent, model and mode.
- **A new composer.** Photos, camera and files on +, the model and mode chips, and Stop in the send button.
- **More of the Mac on the phone.** Pin, rename and archive; the Mac's queue (Send now, Edit, Remove);
  sub-agents; Usage; Review; Scheduled.
- **Read on the phone means read on the Mac.** Home also stops listing the sub-agent and team runs the Mac's
  sidebar hides, the largest text sizes no longer cut or cover anything, and menus are drawn in ink.
- **A production relay.** Released Macs pair through Realm's production relay. Phones paired on the old one
  follow their Mac there on their own, with nothing to pair again.

### Sessions

- **"What it reported" folds away,** and keeps its first line when closed. A sub-agent's brief is drawn as
  the parts its lead wrote — where it works, what to read first, what to build — as readable text.
- **A new session made in the Activity view comes into view,** however far down the list was scrolled.
- **A calmer loader** for an image or video being made: the picture's own size, its glyph, one slow ring.
- **Skills keep your login.** On a machine whose Claude login lives in `~/.claude/settings.json` (an
  `apiKeyHelper` and an `env` block), sessions in a space with skills no longer answer "Not logged in".
  Thanks to Abdulrahman Sadiq (#209).

### Documents

- **Show in Finder** from the Documents pane: the open document, or the space's folder.

### Under the hood

- **Electron 45, Chromium 156.** Squircle corners are now drawn by the engine itself, and the browser pane's
  user agent says Chrome 156.
- **Linux opens in about 3 seconds.** The AppImage runs on AppImage's static runtime (no libfuse2 needed) and
  is 150 MB smaller; the deb is 100 MB smaller.

## v2.4.0 — 2026-10-19

### Teams

- **A team is a messenger.** Each teammate is a chat with its Realmite. Its runs, drafts, handoffs,
  questions, scheduled runs and budget stops are all in one thread, with a prompter to message it.
  A message answers the question it's waiting on, or carries on its last session.
- **Review, redesigned.** An inbox in plain words ("Email to dana@acme.com"), and each draft shown as
  the thing itself: a post with its slides, an email with its subject, a document as a page, a diff,
  a stack of files. The role's "why I made this" sits above it, and the decision bar says exactly
  what Approve will do. Send back and Reject open in place.
- **Undo an approval.** Approving in Review or in a teammate's chat leaves a toast with Undo, which
  puts the draft back in Waiting for you until something has left Realm.
- Review no longer contradicts itself about drafts Realm doesn't send, and a role that calls a tool
  that doesn't exist is told so before anyone is asked to approve it.

### Sessions

- **Add a teammate from (+).** Bring another agent into any session to help, with a brief, in the
  same folder or its own worktree. The session's agent is told it joined, an @mention sends it a
  message, and stopping your turn leaves the teammates you added running.
- **The agents at work sit over the prompter.** One row shows every agent in the session, teammates
  and sub-agents alike, each with its own mark and state. It replaces the strip under the transcript
  and the count in the session bar.
- **What changed, in plain words.** The branch and line counts over the prompter became a pill,
  "Changed 3 files" or "Added 2 images", that opens a review grouped by kind: pictures before and
  after, documents rendered, code as diffs. The branch and counts live inside it.
- **Share a session as a web page.** ⋯ ▸ Share as web page… (or `/share`) saves one HTML file that
  reads well on a phone or a desktop, in light or dark, fetches nothing, and hides tokens and your
  home folder.
- **Full access from any mode.** A Claude session switches to Full access mid-session, whatever mode
  it started in.

### Look and feel

- **Cards without borders, on true squircles.** Every card has a continuous corner and no outline;
  its fill and a soft shadow give it depth. The theme picker's tiles match.
- **Chrome doesn't select.** Headers, labels, chips and status lines no longer highlight. Messages,
  code, diffs and documents still do, and so does the text of a toast.
- **Lighter shadows** under the prompter and its files, and a sub-agent's "What it reported" card is
  big enough to read.
- **Pinned sessions show their space's icon** instead of the model's.

### Browser and documents

- **Sign in with Google works.** Sign-in popups open as real windows, so the page that opened one
  gets the answer and the popup closes itself.
- **PDF arrows step one page at a time**, on slide decks and right to the last page.

### Reliability

- **Realm comes back after its server crashes.** Windows reconnect on their own, keeping drafts and
  panes. If the server won't come back, the banner offers to restart it. A paired iPhone finds its
  Mac again too.
- **Saved passwords are never thrown away.** `secrets.json` is written all at once; an unreadable
  one is kept aside and Settings ▸ Passwords says where. A Keychain that refuses access leaves the
  file alone and offers Try again.
- **More than thirty bugs fixed.** Among them: scheduled tasks firing every minute through the hour
  that repeats when the clocks go back; a restore deleting gitignored files like `.env`; a failed
  send wiping what you typed; a lead's running sub-agents vanishing from its list; Restart to update
  stopping every agent; the monthly budget alert never firing; Settings ▸ Import freezing Realm while
  it read your agents' history; and ⇧⏎ on a permission card not allowing always.
- Finished one-time tasks can be renamed, and on the day the clocks go forward a daily 2:30 task runs
  at 3:00 instead of being skipped.

### Realm for iPhone

- **Pair an iPhone in Settings ▸ Devices.** The phone reaches your Mac through Realm's relay,
  encrypted end to end, shows Needs you by the sidebar's own rule, and gets notifications. In
  TestFlight for now.

### Docs

- **Docs on realm.computer**, and an architecture map in `docs/architecture`: the whole system, how
  each feature works, and a poster you can pan and zoom.

## v2.3.0 — 2026-10-14

### Files, documents and video

- **Text files read like the documents pane.** Opening a text file from Library, an attachment or
  the documents list shows Markdown rendered and code highlighted with line numbers, readable in
  light and dark, instead of a grey picture of the page.
- **Files wear their own logos.** A `.ts` file is TypeScript's blue mark, a `package.json` is npm's,
  across Library, the documents list, session file rows and the prompter, from the Material Icon
  Theme set.
- **Code scrolls sideways.** Long lines in the documents pane scroll horizontally with the line
  numbers held in place; wide code blocks in Markdown scroll on their own.
- **A redesigned prompter tray.** Attached files and folders are cards with their icon, name and
  size; pictures stay thumbnails.
- **A real video player.** Videos play in Realm's own player wherever they open, with a scrubber that
  shows the time under the pointer, speed, loop, picture in picture, full screen, J/K/L and frame
  stepping, and it remembers where you stopped. A format Chromium can't play offers a playable copy
  when ffmpeg is installed.
- **Files an agent makes anywhere open.** A file written to `/tmp`, your Downloads or a path relative
  to the session opens, previews and shows in Finder, read-only outside the space. Agents can reveal
  a file in Finder themselves.

### Agents

- **Sub-agents open beside the session.** Clicking a sub-agent opens a redesigned viewer in the side
  panel instead of a sheet over your session: its live transcript, its state, its result pinned when
  it finishes, and its requests answerable right there.
- **Agents know everything Realm can do.** Every agent, Cursor and Gemini included, is told about
  every Realm tool and when to reach for it, and can ask Realm for the live list of what's switched
  on, connected and signed in, so it finishes more on its own.
- **MCP calls show their app.** A Gmail search shows Gmail's mark, a Linear issue Linear's, and
  Realm's own tools show the pane they drive.

### Passwords

- **Autofill passwords in the browser.** Import your Passwords app export (or Chrome's, 1Password's,
  Bitwarden's), use the login keychain, or let Realm save a password after you sign in. Click an
  empty sign-in field for the site's passwords, and Touch ID fills them.
- **Agents sign in without seeing the password.** An agent asks to fill a saved password; you approve
  it, or allow it for that site, and the password never reaches the model or the transcript.
- **Settings ▸ Passwords** searches, shows, copies, edits and imports them.

### Spaces, worktrees and Review

- **Right-click a space** for the same menu its ⋯ opens. The prompter shows the space's own icon.
- **A Worktrees tab** lists every checkout with its branch, changes, ahead and behind, and last
  activity. A new worktree starts from the branch you pick, and removing one says what goes and can
  keep its branch.
- **Review can reject or close.** Reject sends your reason back to the role; Close works after you
  approve too, and takes back anything not sent yet.

### Connections

- **GitHub's MCP server connects.** Connect uses your GitHub CLI sign-in, a device code, or a pasted
  token, instead of asking for an app's client id and secret.

### Laya and everywhere else

- **Laya is on by default.** It installs itself once Realm is idle on Apple silicon with room to
  spare, and runs in Shadow. Turning it off keeps it off.
- **An on switch stays blue under the pointer**, and the Realm mark shimmers while a page loads.
- **Linux and Windows previews.** Realm's core (sessions, terminals, the browser, documents,
  connections) runs on Linux and Windows. These builds are unsigned and don't update themselves yet;
  Mac-only features are hidden there.

## v2.2.0 — 2026-10-13

- **What's new, after every update.** The first window after an update shows that version's notes,
  and the gift button above your profile shows them again any time.
- **Scheduled tasks and team roles run in Full access.** Nobody is there to answer a permission
  prompt when they fire, so they no longer stop at one. A team's own rules still ask and refuse
  for its roles, and Cursor's prompts are answered for them too.
- **Agents can close their own reviews.** A draft that was replaced, done another way or withdrawn
  leaves Needs you without you clearing it by hand.
- **Mac permissions in one click, and they stay.** Settings ▸ Computer use asks for each grant and
  opens the right pane, turns the row Granted when you switch it on, and repairs a grant an earlier
  build held that macOS stopped honouring.
- **Long pages no longer hide their controls from agents.** Reading Realm's window, a web page or a
  Mac app now lists what's on screen and any form first, and an agent can page through the rest,
  search it, or read one region.

## v2.1.1 — 2026-10-12

**Make team works when a space works in your whole Mac.** A space with a checkout at `/` or at your
home folder made every folder count as one of your projects, so Make team refused to place the team's
memory and asked you to choose a folder. Those spaces no longer count, and Realm makes the team's
memory folder itself again.

## v2.1.0 — 2026-10-12

### Teams

**A space can have a team.** Make team gives a space roles, each with its own Realmite, from seven
templates or a custom teammate. Run a role now or on a schedule, and its work waits in Review for you
to approve or send back. Teams can hand work to each other, mention one another, carry goals and
budgets, and keep their own vault. Posting outside Realm waits for your approval, and the space's
policies — what never happens, what asks first — bind every session in it, yours included. No agent
can change a policy.

**Realmites.** Every role gets a small character of its own. Shuffle one, or make it part by part.

### Sessions

- **Unread sessions** show a bold title and a blue dot, and the sidebar keeps the most recently
  active spaces and sessions at the top without moving the one you have selected.
- **Queued messages** sit in a tray above the prompter, where each one can be edited or removed.
- **Sub-agents** show as a strip in the transcript while they run, open in your session's mode, and
  get their own Agents tab.
- **Activity cards** are redesigned, and the Usage page is rebuilt around what each agent actually
  reports.
- **⌘\\** opens a split with a new session, and a new session uses the model you last sent with.
- A **Sessions page** lists every session in a space, and a **PDF viewer** opens PDFs in Documents.

### Everywhere else

- **Open in Realm Browser** on any link's right-click menu, and a setting for where links open.
- **Light mode** takes ChatGPT's palette and has the depth dark mode has; your theme and Easter eggs
  now survive an update.
- **A new flat icon**, with a one-colour mark in the menu bar, and eight others to put on the Dock.
- **The sign-in vault** can unlock with Touch ID, Touch ID or password, once per session, or without
  asking.
- A page that can't be reached has a small game on it.

### Faster and lighter

- **Opening a long session** loads its newest part first: the largest session we measured opens in
  0.2 s instead of 2–2.6 s, and older turns load as you scroll up.
- **While an agent works** Realm uses about a sixth of the CPU it did: the running animations play a
  few times and rest, and a window nobody has touched for half a minute goes quiet.
- **Typing** no longer restyles the whole sidebar on every key, and the cursor settles after a few
  beats.
- **Startup** loads less: the app's code is about a third the size, and Settings, terminals, maths
  and code highlighting load when first needed.
- **Storage:** session history is stored compressed, compacted in the background after the update.
  This makes 2.1.0 a one-way upgrade — an older Realm cannot read history written by this one.
- **Idle agents** are stopped after 30 minutes (Settings can change or turn this off) and pick their
  conversation back up on your next message. Realm re-checks installed agents every 15 minutes, not
  every few seconds, and stops retrying one that crashes when checked.
- Terminal history is saved only when it changes, the browser cache is capped, and the updater's
  leftover download is removed.

### Scrolling

**Overscroll feels like macOS.** A flick that reaches the end of a list carries past it at its own
speed, stretches, and springs back, instead of stopping dead. Scroll bar tracks are gone, and the
sidebar scrolls smoothly.

### Fixes

- After an update, a Realm still running in the menu bar relaunches into the new version instead of
  showing a page of code.
- Downloads in a space without a project save into the space's downloads folder.
- Add folder in the prompter adds the folder you pick.
- A profile's emoji icon shows in the switcher.
- Codex sessions no longer reject Realm's tools.

## v2.0.3 — 2026-10-06

**The sidebar scrolls wherever the pointer is over it.** The sidebar is where the window is dragged
from, and the list of spaces and sessions inherited that: it scrolled only with the pointer on a row,
and stood still over the gaps between rows, a space's or section's heading, or the empty space at the
foot of the list, where macOS took the scroll for the start of a window drag. The list is no longer
part of the drag area; the window still drags by the strip at the top of the sidebar.

## v2.0.2 — 2026-10-06

**An open Realm notices a new version.** Realm looked for updates once, when it opened, so a Realm
left open for days never heard of a release, and the update button at the foot of the rail, above
your profile, could not appear until it was quit and reopened. It now looks again every few hours
while it runs, and when you come back to its window after an hour or more. The button appears as soon
as a new version starts downloading, and a click restarts into it once it is ready.

## v2.0.1 — 2026-10-06

### Faster in long sessions

**Typing keeps up in a long session.** In a session a few thousand turns long, every key you typed
re-drew the whole transcript and re-read every message in it — about a sixth of a second per
character, measured on a real home. A keystroke now redraws the prompter alone: a median of 24 ms in
the same session, close to what a new one measures.

**Scrolling stays smooth while an agent is answering.** A long transcript now draws its most recent
part, and earlier turns load as you scroll up to them, or from Show earlier messages at the top. A
reply streaming into a session thousands of turns long used to hold the window for up to half a
second at a time; in the same session it now drops a frame or two. The part you are reading stays
put while more arrives below it, a saved prompt opened from the Library is drawn before Realm takes
you to it, and coming back to a session puts you where you were.

### The cursor

**The cursor blinks in Low power.** Low power held every cursor still, so with it on there was no
blinking cursor anywhere in the app. It now keeps the plain blink, which changes twice a second, and
only the smooth, phase, expand and pulse animations give way to it — they redraw on every frame,
which is what Low power is there to stop. Reduce motion still holds the cursor still.

## v2.0.0 — 2026-10-06

This release was going to be 1.6, and before it shipped it grew into a redesign of the prompter, the
model picker, the transcript and the window around them — so it is 2.0. What 1.6 was to bring is all
here, as it now stands.

### Working with an agent

**The prompter is quieter, and every chip in it is one shape.** What you type is set in medium
weight, a rung up from the text around it, because it is what the card is for. A picked element, a
link, a skill, a skill that has since gone and a command opening the draft, such as `/goal`, are
each one rounded pill in its own tone, with a mark and a name; under the pointer the mark becomes
the chip's ×, and a selection that covers a chip lights the chip instead of a square box round it.
The permission control has lost its fill and its chevron and is a shield and a word — a shield with
a question mark for Ask each time, one with a tick for Accept edits, and one with a warning mark, in
red, for Full access — and its menu wears the same marks. The + opens a menu drawn by Realm rather
than macOS, because its rows say what they do: Add, with Files… (⌘U), Folder…, Select in Realm,
Skills and Goal…; Mode, picked in place rather than through a submenu; and Connectors, which lead to
the space's Connections. The skill picker and the @ and / lists fade where they scroll instead of
being cut off by their search field.

**@ names anything the agent can use.** One list: the files in the session's checkout, the ones it
has changed first; the Library; skills; the apps on this Mac; and @Mac, which drives Calendar,
Reminders, Contacts and the Mac's other apps, and wears the Apple mark. A bare @ is a short tour, a
few of each kind under quiet heads; a word after it is one list ranked across every kind, each row
saying what it is, so Return takes the best match whatever it is. A mentioned file goes to the agent
as an attached one would, and the chip is the file. A mentioned app gets computer use for that app,
in that session, and nothing more: its first action still asks, the session's mode still holds, and
nothing outlives the session or becomes a setting of the space.

**Point at a part of Realm, and the agent gets it.** Select in Realm, in the + menu or on ⌘⇧C, does
for the app what the browser pane's picker does for a page: the same outline follows the pointer
across the window, and a click drops the part it outlines into the prompter as a chip, with a
picture of it attached. A press on a control's glyph or its label picks the control; hold ⌥ to take
exactly what is under the pointer. The chip is written for an agent working on Realm — what the part
is and says, the component that draws it, a selector made of the app's own class names — and
mentions the picture only while the picture is still attached. A part under a browser pane, which
the window's own capture cannot see, goes without one, and its chip says so. Escape cancels.

**The model picker is one short list, with effort and fast mode at its foot.** The chip says who
will answer — the harness's mark, the model, its effort, and a bolt when fast mode is on — and
behind it is one compact list, grouped by the harness a click runs a model through, with the current
model ticked and in view, a search at the top, and another harness's mark on a row only where that
harness can run the same model too, one click away, rather than the model listed twice. What the
highlighted model is for, its context and its price sit in a strip under the list. The foot is the
effort card: the level by name, a track with a dot for each level that model takes — ← and → step
it, Home and End go to the ends — a reset once you have moved it, and the bolt. Unset, it names the
model's own default rather than going blank, and the level now reaches the agent: on every Codex
turn, mid-session for Claude, and through an ACP agent's own thought level where it has one. Fast
mode can be asked for before the first turn — Codex's catalog says which models take it, one Claude
session answers for every Claude model, and elsewhere the bolt says the first turn will check — and
a model that cannot run fast names the ones that can. Asked for before a session's first message, it
also really runs fast; until now it never reached Claude. Code review's and the media viewer's
question boxes kept only the model you picked before their first question, so the level, the bolt
and the permission did nothing there; that question now starts with all four. Every popover opens
where it will stay, so the bolt is still under the pointer for a second press. Picking a model no
longer closes the picker: the model changes, the list stays where it was and the card turns to the
new model's levels, so its level and fast mode are set in the same visit, and a click outside, the
chip or Escape put it away; ← and → in its search step the level of the model just picked. A level you choose at
XHigh or Max lights the track the way the landing page draws its light — streams running into a white
core at the knob, the cube's facets faint beside it — hotter at Max, and turning fast mode on charges
the bolt and sends a glint down the track and across the chip. Reduce motion shows the light still;
Low power and a window in the background pause it.

**A session can hand work to other models.** Ask in words — "have GPT-6 Luna build this" — and the
session's agent starts a sub-agent on that model. A model is found by its name, so GPT-6 Luna runs
through Codex and Fable on the newest Fable, and a sub-agent on the lead's own harness runs the
lead's model unless another is named. Or open the session's Agents tab, from the side panel's +: its
sub-agents, each with its model, its task, where it stands and its report, a click from its own
transcript, and under them Build with, where you pick models — this session's own, your starred
ones, More models for the rest — say what to build, and Split by model to give each its own part
instead of leaving the split to the agent. It sends an ordinary message in your name, so the
session's agent still divides the work, starts each sub-agent, gives them worktrees of their own
when they would edit the same files, waits for their reports and tells you what each did, all in the
transcript beside your ask. Implement with…, on a plan and under an answer, opens the tab with that
text in it. In the lead's transcript each sub-agent is a quiet line of its own — "Subagent finished
· Write the tests", its model, its time — rather than folded into a "Worked for 8s" that hides the
one thing a reader of a delegation came for.

**Every agent's questions come on one card.** A question looks the same whichever agent or server
asks it, and says who is asking first — "Codex asks", "Linear's MCP server asks" — because the same
question means something different from each. What it offers comes from Realm, never from the asker:
options, with pictures as tiles; several at once; text, masked when it is a secret; yes or no; a
model for each step of a plan, from the catalog; a file in the workspace, found the way ⌘P finds
one; a branch of the checkout; a date or a time; or a page to open, shown whole and opened in your
browser only on a click. 1 to 9 pick an option, Return takes the highlighted row and Escape skips.
Answered, it stays where it was asked, as the question and your answer. Codex's questions used to
arrive as nothing at all; they reach the card now, with the ones its MCP servers pass on. Gemini,
Cursor and the other ACP agents can ask too, and so can a Connection's MCP server in the middle of a
call, which waits while you think. Any agent can ask through `ui_ask`, one of Realm's own tools, on
by default and allowed in every permission mode — up to four questions at once, a secret among them
masked as you type it. A form from Codex, an ACP agent or an MCP server that asks for a key or a
password is declined without being put to you.

**The transcript says when, and what each turn changed.** A message you send shows the time it was
sent as you point at it, and the keyboard can reach it too. A finished turn is dated the same way —
a clock time today, Yesterday 7:38 PM, then the date, with the full date and time in the tooltip —
where it used to show a bare time that read the same a minute or a week later, and a turn that
failed says Failed after 4s instead of the playful past tense, which read as a job done. A file the
agent names that is really in its checkout becomes a link, and opens in Documents beside the session
at the line it named. A turn that changed files ends with an Edited 3 files card: each file, in the
order it was edited and a click from opening, with its counts as git measured them when the turn
settled rather than as its tool calls claimed them; Review, which opens that turn's diff as the side
pane's Changes tab; and Undo, offered only where a checkpoint takes back exactly that turn and
nothing after it — where Realm took none, the card says so. A tool call that edits a file now names
it the same way for Claude, Codex and the ACP agents: the file's mark, its path, its counts.

**A track down every transcript's edge, and turns you can keep.** A session pane has a tick down its
left edge for each prompt, placed where the prompt sits in the log, the one being read in ink and a
dot on any turn that changed files. Point at a tick and a card says what was asked, how the answer
began, when, and what the turn edited; a click goes there and leaves the keyboard in the prompter,
and once the track has the keyboard ↑ and ↓ walk it. The bookmark in the card's corner, or S on the
track, saves that turn: its tick takes the accent, ⌥↑ and ⌥↓ step between saved turns, and Library ▸
Saved lists every turn saved in the profile, with the answer each began with, a click from the
prompt in its session.

**A reply can carry a chart, a diagram or a comparison.** An agent can write a Mermaid diagram, a
`realm-chart` (columns, bars, lines or a sparkline) or a `realm-compare` of up to six options as
fenced code, and the transcript draws it once the fence closes — in Realm's own palette, with the
values a click away and the source a click further. A body that does not parse stays code, with the
reason. Nothing in a block fetches anything: a diagram that would load a picture or follow a link to
lay itself out is left as code, saying so. In a narrow column a comparison becomes a card per option,
and a Markdown document's rich view draws the same blocks.

**A Connection can show its own views, and they act only on your click.** An MCP server that ships
views, as the MCP Apps extension describes them, now has them drawn: compact under the tool call
that made one, or as a tab beside the session. Each runs in a sandboxed frame on an origin of its
own, out of reach of Realm and of every other view. What a view asks to do waits on a card Realm
draws outside the frame, where the view can neither reach nor imitate it, and only your click
answers: running one of its server's tools, writing a message for the agent — which goes into the
prompter for you to read, change and send yourself — or opening a page in your browser. The
Connection's row says when its server ships views, with a Show views switch, on until you turn it
off and the same in every space; off, its tools answer in text.

### The window

**Every space is in the sidebar at once.** A space used to be a room: you stood in one, the sidebar
listed what was in it, and an agent waiting in another space was a badge on a strip and a walk away.
Now each space of the profile is a section of one list, under a Spaces caption — its name in its
colour, a tally of what is waiting and working in it, and its sessions, with what needs you first
and five before Show more. A section folds and remembers that it did; its + starts a session there,
and its ⋯ reaches the space's folder, connections, memory, archived sessions and settings. Pinned
gathers the pins from every space, and the activity button at the caption's end lists the same
sessions by when they last moved, until you press it again. New space stays at the column's foot,
where no length of list can carry it out of reach. The sidebar lists sessions only now, and the
space strip and its swipe went with the rooms. Since you no longer go anywhere to be in a space, a
session says where it works — its pane bar reads *Space › Session*, in the space's colour — and one
that has not started yet can be moved from the composer's space chip.

**The window shows one view, not a layout per space.** As many panes as you make, split right or
down and nested the way you split them, from whichever spaces their sessions are in, and moving
between them loads and unloads nothing, because every space is already loaded. The only limit is
room: a pane is never drawn narrower than 280 points or shorter than 300, the least a session's
prompter and transcript work at, so where another pane would go below that, Split right, Split down
and a drop on that edge are unavailable and say what would make room, and ⌘\ says it in a toast. A
session is on screen once; opening it again goes to it. The current space is just the one the
focused session works in, which is where a new session goes. ⌘-click a session to open it beside
the one you are in, or beside the one next to it when there is no room for another; ⌘\ and ⌘⇧\
split.
Named splits went with the rooms, and so did their strip and their keys — ⌘⇧[, ⌘⇧] and ⌘⇧G. On the
first launch the split you were last in comes back as the view, and the sessions in your other
splits stay in their spaces. The view, and where the keyboard was in it, survive a relaunch.

**A rail holds the app's pages, and Home takes you back to the work.** Library, Connections,
Scheduled tasks and Code review are a narrow column of icons at the window's edge, under Home, and
the column stays when ⌘B folds the sidebar away. Home is not a page: it puts away whatever page is
up and lands on the session that was in front, in its space, or on a fresh prompter when there was
none, so it is never lit and carries no count — a session that needs you says so on its own row and
under Needs you, and the Dock's badge counts what came in while you were away. At the rail's foot
are the Stop of a Laya recording while one runs; a disc when a newer Realm is out, which rings its
download's progress and, once it is ready, restarts into it; and your avatar, for your page and
Settings. The sidebar's head row holds its toggle, search and a new session, with the profile as the
first row under it; back and forward sit beside the traffic lights, on ⌃- and ⌃⇧- too, and the
toggle joins them once the sidebar has folded. The sidebar opens and closes as one box, its contents
sliding with its edge, and stands a hair above the rail, casting a light shadow over it from its
left edge. Landing on a session puts the keyboard in its prompter. The pane bars' own arrows are
gone; ⌘[ and ⌘] still walk the focused pane's history.

**A page takes the room it needs, and is left the way it was reached.** Connections has no use for
the spaces beside it, so while it is up the sidebar is away and the page takes the width right of
the rail; a page with a column of its own — Settings, the Library, Scheduled tasks, Code review —
puts it in the sidebar's column instead of drawing a second sidebar beside the first, with a Back
at its head only on the settings pages, which are opened from a menu rather than the rail, and the
page's name at the head of the others. Every column's first row — the profile, a Back, a page's
name — stands at one depth under the column's top, with as much room above a name as beside it, so
going from Home to a page moves nothing.
Either change lands in the frame the page opens in — only ⌘B or the toggle draws the sidebar moving
— and leaving gives the sidebar back as it was. A page's bar is its name and nothing
else: there is no close button, because Home, the lit rail button, a session in the sidebar, the
settings pages' Back and Escape already go back.

**What needs you is one list, and you can answer from it.** Needs you, at the top of the sidebar,
gathers every session waiting on a permission or a question — longest first, then failures you have
not read — from every space and every profile, and it is drawn only while something waits. A waiting
row unfolds that session's own card: Allow, Allow always or Deny, or the question and its fields.
The cards are the transcript's own, so an answer given anywhere clears it everywhere, and Escape
folds a card instead of denying the request that had the focus. Peek, from a session's menu, opens
any session as a tab beside the one you are in — its transcript and its card, with no prompter — and
saves it nowhere.

**What an agent opens arrives as a tab in the side panel.** A browser, a device, a document or a
terminal an agent opens is a tab of the one side panel at the window's right edge, rather than a new
column beside whatever had focus — which is how a fan-out of six agents once filled a window with
eight columns too narrow to read. The panel is the full height of the window and half the room right
of the sidebar until you drag its edge, which it remembers for the window (a double-click puts it
back to half). It narrows to make room before any pane goes below its floor, and where even its
narrowest will not fit beside the panes it steps aside, and the button at the top right shows it in
their place. Its tabs still belong to their sessions. The strip holds the tabs of every session on
screen, each session's run in the order its pane is read, a hairline between one run and the next;
a tab's tooltip names its session, and the pointer on a tab marks that session's pane. A session
joining the split brings its tabs into the strip without taking the panel from what you were
reading, and leaving it takes them along, to bring back. What is opened for a session that is off
screen waits with it, still live for the agent driving it, and an agent's new tab comes to the front
only over its own session's. The session's Agents and its Changes are tabs there too; Changes no
longer opens as a pane of its own. A sub-agent gets no pane at all: the agents a session has working
are a count in its bar, and the list behind the count can preview one as a tab. Every browser tab
stays live behind the one showing, and choosing a tab shows it without taking the keyboard from the
prompter you were typing in. The button at the window's top right puts the panel away, every tab
still open behind it, and brings it back. The + after the tabs opens a blank tab for the session
you are working in (⌘⇧B, or ⌥⌘B for full view) whose page lists the session's tools — Documents,
Terminal, Agents, Simulator and Machine — and the pages you visited last, or opens one of those tools
straight away, and ⌘J puts the session's terminal there too. The strip fades where its tabs run past its ends, and every tab's
glyph is one size at any width. A device's controls left the strip, where they took the width the
tabs needed, for a toolbar centred over the device — Home, Screenshot, the elements overlay and
Rotate, with the volume and side buttons, its apps, the Simulator's settings, the frame and stopping
the stream one click away. A terminal an agent opened comes back to the front when it stops at a
password prompt; in 1.5, a sudo prompt sat for a day and a half in a terminal its owner could not
find.

**A session's bar is about the session, and a session has no close.** The bar carried seven
glyphs for the tools a session opens beside itself. It now carries the session's place and name, the
count of agents it has working, its status, one button for what it made — the summary and the
files, switched in the panel's own head — and its menu. The tools are where they open: the side
panel's + and a blank tab's page list them, the button at the window's top right opens the panel
onto that page, and the command palette has each one. A session is left from the
sidebar, the way it was reached, so neither its bar nor its menu has a Close. ⌘W closes what the
keyboard is in: a tab leaves the side panel; a pane leaves the split it shares, which its menu calls
Remove from split, and the pane beside it takes the keyboard; an empty pane beside a session goes
instead of the session; and a session alone closes nothing — the keyboard goes to its prompter. File
▸ Close Tab or Split says the same.

**New space asks what the space is, and lands you in it.** The sheet asked for a name and a profile,
then opened the new space's settings. It leads with the name now, with the space's icon beside it —
a symbol, an emoji, one generated or one uploaded, shown in the space's colour — and its colours
under it, then one card of the rest: a folder, chosen or dropped, or without one the path Realm will
make for it; the profile, with New profile… in the list; and the memory every session there reads
before it starts. Create starts a session in the space, in that folder, with the keyboard in its
prompter, and Return from the name is still all it takes. The sheet stays up while Create runs, so a
failure keeps everything you typed and says what went wrong beside Create, and Create again finishes
the space rather than making a second.

**First run gets you to a signed-in agent with no terminal.** It was thirteen equal radio rows
beside a form, and a row that said "Not installed" or "Signed out" handed a newcomer a problem with
no way to solve it. Now it is one page: Choose your agent, with Claude and Codex as cards that do
what their state needs right there — Install, Sign in with Claude, Sign in with ChatGPT, a field for
the code the sign-in page shows — the other agents folded behind one line, then Name your space —
the New space sheet's own fields, icon and folder included — and Start. Claude needs no install,
since Realm already carries Claude Code, and Codex's card says when it needs Node.js first. A
signed-out Claude also reads as signed out now: the check misread the CLI's answer, and a stale
credentials file passed for a sign-in.

### Look and feel

**Notices are toasts, and tooltips come at once.** A failed action or a refused file was a red bar
across the top of the window that stayed until you closed it. It is a toast at the window's foot
now, and so is a browser pane's receipt: a toast says its piece, runs a thin line along its foot
while it is up, and leaves when the line reaches the end. Toasts stack, the newest in front and two
tucked behind it, and fan out under the pointer; the pointer on them, the keyboard in them or Realm
not being the app in front stops every clock, so one you are reading or copying from never leaves.
They move along the foot clear of a browser pane, which would paint over them, and lift over a
prompter rather than cover its send button. What needs a decision — a permission, a sign-in, a
server that has gone — is not a toast, and stays until it is answered. A tooltip is the app's own
quiet label, shown a fifth of a second after the pointer arrives and at once on the next control,
where the system's took a second and a half, with any shortcut drawn as keys; one with no room above
or below its control goes beside it.

**The cursor is yours to choose.** Settings ▸ Appearance ▸ Cursor sets the caret everywhere text is
typed — the prompter, every field, the code editor — with a field to try it in: its shape, from
Line, Thin line, Pill, Beam, Block, Soft block, Outline block, Underline and Thin underline; its
animation, from Blink, Smooth fade, Phase, Expand, Pulse, a blink that comes to rest, and Solid;
whether it glides to each new position; and whether it takes the accent or the text's colour. In 1.5
the prompter's caret could not be held still, because it was the platform's; Realm draws it now, on
the platform's own pixel, and steps aside where the platform's would, for a selection, an input
method composing or a window that is not in front. Under Reduce motion it holds solid rather than
stopping mid-blink. A terminal's cursor takes any of those shapes as a setting of its own, with its
own blink, drawn on the terminal's own cursor cell, and the code editor, which had a blink switch of
its own, follows the animation.

**Everything that scrolls fades at its ends, nothing sticks, and everything you can click points.**
Every list, page, popover, sheet, strip of tabs and capped well of output dissolves where it has
more to show, as the transcript does, instead of stopping at a hard edge; what keeps its edges is
what is read to the last character — code, a diff, a command — a table whose column heads pin, and
the editors. A page's head scrolls away with the page instead of staying pinned over it, and what
holds still is only what is used while the content moves: a sheet's title and its buttons, a long
table's column heads. The pointing hand is over everything a click acts on — a button, a row, a tab,
a chip, a menu row, a disclosure, the label round a switch — from one rule, so a control added later
points too; that is a deliberate step away from the Mac's arrow over controls. The arrow stays where
a click does nothing: a disabled control, a row that only reports, the space round a sheet. Fields
keep the I-beam, and drag handles and dividers their own cursors.

**Realm behaves like a Mac app, not a page in one.** The difference was a dozen small web habits,
each one a Mac user notices without being able to name it. A button darkens when pressed instead of
shrinking, and lets go if you drag off it, and dragging across the interface no longer selects it
like text. Menus, all but the prompter's +, are the system's own — type-to-select, real shortcuts,
and able to open over a browser pane, which nothing Realm drew could — and a right-click in text
offers spelling, Look Up and the link under the pointer. Popovers and sheets move on a spring, lists
rubber-band under the trackpad but never under a mouse wheel, and a window that is not in front
greys its accent. There is a real menu bar — Settings… (⌘,), File, Edit, View, Go, Window and Help —
whose rows show your own keybindings, and Reload is in development builds only; before, ⌘R could
reload the app out from under a running agent. The window reopens where you left it, at its size,
maximised or in full screen.

**Light mode is light.** On a Mac set to Dark, Realm's light mode came out a muddy grey: nothing
told macOS the window had an appearance of its own, so the material behind it stayed dark and the
light ground was laid over that. Realm now tells macOS which theme it is in, and menus, Quick Look
and the Share sheet follow it. The light palette also steps the way the dark one does — the sidebar
a shade under the work, wells recessed instead of bright — lets far less of the desktop through, and
its quiet text, hints and links, is dark enough to read.

**Realm has a new mark, a new icon, and eight more for the Dock.** The mark is a cube lying on its
side with a lit doorway in its dark wall: a space, and the way into it. The icon wears it in white
and greys on a graphite body, on the very shape macOS gives every app icon — Apple's continuous
corner, measured against the Finder's own — so macOS shows it full size instead of shrinking it
onto a grey plate as it did the last one, and it is lit the way macOS lights its own: a body graded
top to bottom, one short shadow, and the glass edge macOS draws over it. Settings ▸ Appearance ▸
App icon offers eight alternates drawn the same way — indigo, clay, frost, smoke, sticker, ocean,
ember and mint — and a pick goes on the Dock at once and is there from the start of the next launch.
The Finder and Launchpad keep the standard icon, because a running app can change only its own Dock
tile, and the row says so.

**Type sits on one scale, and icons are drawn at the weight of their text.** Six text sizes had
grown inside a 2.5px band and were used interchangeably. Every size is a rung of one ladder now,
which also put the code preview's line numbers back beside their lines — they had drifted a full
line behind by the twenty-fourth. Icons come from a rounder set and are drawn heavier at small
sizes, the way a Mac draws small symbols, so a 12px glyph is no longer a hairline beside its label.
Labels set in tracked capitals are sentence case, edges are a rung softer, and a focus ring follows
its control's curve rather than drawing a rectangle around it.

### Pages

**Pull requests are read and reviewed in Realm.** Code review, on the rail, lists GitHub pull
requests through your own `gh`, so Realm holds no GitHub token and sees what gh sees; until gh is
installed and signed in, the page says what is missing, and Set up GitHub opens a terminal with the
command typed in for you to run. Its column takes a search or a pasted pull request link, and lists
Authored by me, Needs my review and Needs my team's review, with any you pin at the top. A request
opens on Summary — its description, whether it can merge, who has reviewed, its checks — and
Changes, side by side or in one column, beside a file tree. Review with — one button, the model's
mark and name, with its level and a bolt for fast mode once you set them, and a chevron to the
reviewer's instructions and its model, chosen in the prompter's own picker and its card — runs a
reviewer over the diff at the model, level and speed you choose, held to read-only, under
instructions the profile keeps along with its reviewer, and leaves its findings on the page, each
review naming the level it ran at; none of them, nor any line comment of yours,
reaches GitHub until you press Submit review and choose Comment, Approve or Request changes, with a
comment, which posts it as you. Ask about this pull request, at its foot, puts a question to the
request's own session in a space you choose, one whose checkout is the request's repository first,
so asking twice is one conversation.

**Scheduled tasks have a page of their own, and every run is a session.** The page follows Codex's
layout. A column holds New task, your upcoming tasks — each with the model it runs on — and their runs
under them, each new run unread until you read it, and suggestions to start from. Beside it a run is
its real session — the transcript, and a prompter to carry it on — with the task's card at the top
right: when it repeats and runs next, a run it missed while the Mac slept, the model each run starts
on, the space and its connections, and Run now, Pause, Edit and Delete. Schedule a task is a sheet: a
name, the instructions, whether it repeats — hourly, daily, on weekdays, weekly, monthly or by a cron
expression — or runs once at a date and time, and under Advanced whether each run starts a new
session or carries on the last, whether successful runs are archived, the space, and the model: the
prompter's own chip and picker, with each model's own levels and its default named, fast mode, and
whether a run asks each time or accepts edits. The card and the column name the model as the chip
does, its level and bolt included. A run is handed the task's instructions first, as written, and
shows them under a quiet Scheduled run line; it lands under its task instead of opening a pane beside
whatever you were doing, and a task that carries on one session carries what you changed since into
its next run. A task an agent schedules from a session runs on that session's agent, model, level
and speed.

**The Library sorts by kind, takes your own files, and Memory saves itself.** The Library's files
open on tabs — All, Images, Documents, Code, Data — beside a filter for where a file was made and by
whom, a choice of tiles or rows, and a search; a tab narrows the whole Library, not only the page
already loaded. Every file is one square tile, a picture filling its own. Add, at the end of its
toolbar, or a drop anywhere on the page, brings files of yours in: Realm keeps its own copy under
the profile, never over another file, never twice and never through a link, a dropped folder asks
before its files go in, and they are marked Added by you wherever the Library's files are listed.
Remove from Library — on a file's menu, its ⋯, the viewer's menu, or ⌫ — takes one back out, with
Undo; Realm's copy waits ten minutes before it goes, and a message the file was sent with keeps its
name. A file a session made stays: only your own come out.
"Every space" now means every space of this window's profile; a Work window used to list what
School's sessions had made. Saved lists the turns you save from a transcript's track. Memory was a
textarea with a Save button. It is the document itself now, at reading size, with Write and Preview:
a pause in typing saves it, and the head says Edited, Saving or Saved. It says who reads it — every
new Claude and Codex session in the space — and how it travels, through the AGENTS.md mirror and the
file it is kept in. The Library's Memory covers every space, the profile's own document first.

**Settings is grouped by what you came for, and you can read it.** Seven flat tabs read as seven
equal things, and App alone held a theme picker, a permission default, a notification relay and the
credits. The pages now sit under You, Engines, Browser, Computer and Data; App is split into
General, Appearance and Notifications; and a search finds any row and opens its page on that
control. Rows are cards, with labels at reading size and descriptions dark enough to read — the old
hints measured 3.5:1 on the dark ground — and each page's head names the page. Computer use gathers
every space's computer-control switch and always-allowed apps beside the two macOS grants they need,
and Archived lists every space's archived sessions. Appearance gains UI and code text sizes that
change the type without zooming the layout, a content font for messages and documents, Reduce motion
as System, On or Off, and separate translucency for the sidebar and the panes. General gains Keep
the Mac awake while agents work, off unless you turn it on; where the session terminal goes; and
Open files in, for whichever of Cursor, VS Code, Zed and Xcode this Mac has.

**A page about you.** Your avatar at the foot of the rail opens it: your name and picture; tokens
over all time, your busiest day, the longest an agent worked on one turn, and your current and
longest streaks; the activity calendar, which now reads by day, by week or as a running total; and
the models, efforts, skills and tools you use most. A figure no engine can report is left off, with
the reason, rather than shown as a zero. A picture you choose is copied into Realm's folder, so
moving the original changes nothing, and until you choose one you are a person in a neutral circle
rather than a bare initial.

### Files, browsers, terminals and devices

**The Documents pane opens on your files.** With nothing open it said "Nothing open yet" over an
empty pane. It opens on a home now — what this session has made and been given, then the Library's
files — under one search that also finds the checkout's own files by name, and its Files tab brings
the home back. ⌘P puts the keyboard in that search from anywhere, where it used to open a palette
that found a file and opened it somewhere else; ⌘⇧P still searches contents. New makes a document, a
spreadsheet, a presentation, a LaTeX paper or a study guide, or a code file — TypeScript, Python,
Swift and more — named with its extension and opened in the code editor, and a name typed in the
search that nothing has is an offer to make it. A button on each row adds the file to the next
message.

**One viewer for every file, with the prompter under it.** A picture in a message, a chip in the
prompter, a tile in the Library, a row of the Documents pane's home, a session's summary and its
file list all open the same viewer, in place of a lightbox and a preview sheet that were two answers
to one question. The file fills the window, ← and → walk the files it came with, and the session's
prompter is docked under it: a question asked there is a turn of the session the file came from,
carrying the file, and the viewer shows its own part of that transcript, so a new version an answer
names lands on the stage with the original a step behind. Mark up draws on a picture, and the next
question carries a copy with the marks in its pixels, so the agent sees what was circled rather than
reading where; a file dropped on the viewer goes with the next question. A file no session can be
asked about starts one in its space at the first question, never at the look. Escape or ⌘W closes
it, and its bar opens the file in Documents or its own app, in Quick Look or the Share menu, in the
Finder, or saves a copy.

**A file in Realm does what a file in the Finder does.** In the Library, the Documents pane's home
or a session's file list, Space shows it in Quick Look and Return opens it; it drags out into
another app as the real file; and its menu, there and on a path in the transcript, offers Quick Look
and the Share menu. A session's file browser can also lay its folder out as the Library's tiles.
Reveal in Finder works on the ~/ and relative paths agents write, and says so when nothing is there.

**A terminal's tab says what is running in it.** A terminal's tab, its pane bar and its dock wear
the mark of what is in the foreground — an agent's own mark on a tile in its maker's colour, a
tool's glyph for node, python, vim and the rest, or the shell's — and name the program before the
folder: "claude · realm". Realm reads it from the terminal's foreground process, not its shell. Only
an agent wears colour there, so colour in a strip of tabs means an agent and nothing else. Terminals
draw in Realm's own sixteen colours, tuned to each theme with every text colour readable on the
pane's ground, on the chat's own background instead of a darker slab; a theme such as Nord or Rosé
Pine wears its own terminal colours, and in light mode a program's own colours are darkened until
they read. A powerlevel10k prompt keeps its colours, and its icons draw instead of empty boxes.
Settings ▸ General ▸ Terminals ▸ Terminal colours chooses Realm's or your shell's.

**A page that did not load says so.** Typing localhost:3000 with nothing listening left a blank
white pane. The pane now draws a page in its place — "This site can't be reached", the reason, such
as "localhost refused to connect.", what to try, the error code and Reload — for a refused,
unresolved, timed-out, reset or closed connection, an empty or unreadable response, a blocked port,
a proxy, a redirect loop, and a certificate or TLS failure, which gets an open padlock and no way
past it. The address stays in the bar, Back and Forward walk past it and Reload tries again, the
mark pulsing while it does, and a page that failed stays out of a blank tab's Recently visited. An
agent driving the pane is told the same thing in words, where it used to read an empty page. The
pane is one ground from its toolbar down, without the lighter strip under a new tab or round a
device, and the white a page starts on is never shown. And the element picker draws a fine rounded
outline over a soft fill, following the element's own corners, with a small label naming it and its
size, where it drew a thick square box over a dimmed page; Annotate's highlight looks the same.

**The browser pane has a browser's controls.** Each tab wears its site's own icon, kept for the next
launch. The ⋯ at the end of the toolbar opens a menu macOS draws, so it can sit over the page: Find
in page (⌘F), Print, Zoom, Take a screenshot — saved to the space's screenshots folder and attached
to the session — downloads, history and Clear browsing data. Device size lays the page out at an
iPhone's, an iPad's or a desktop's width; it is a check of a layout at a width, not a phone, since
the user agent stays Realm's and touch is not emulated. The address field suggests pages you have
visited as you type, most visited first, then a web search — a history that starts with this
version, because Realm kept none before. And Annotate pins several elements of a page, numbered, and
sends them to the session as one chip, with a screenshot that shows the numbers.

**Agents get the simulator pane, and hands to use it with.** Asked to show an iOS app, an agent used
to start serve-sim in a terminal and open its stream in a browser pane — a worse copy of the pane
Realm already had, without the device controls. The simulator tools hand it the pane itself: list
devices, open one beside the session, take a screenshot, read the elements, install, launch and open
a URL — and tap, double tap, long press, swipe, type and press the hardware buttons, on iOS
simulators and Android emulators. An element is a number from the agent's latest read, and a number
from an older read is refused, because the same position on a screen that has moved is a different
control. Each step says what it is for, which is what the permission card shows, and the card is
asked once per device per session. The tools are on by default; on a Mac with neither Xcode nor
Android Studio, the Connections row says what is missing instead of a switch reading Enabled.

**A whole path in one call.** Tapping through an app by number costs an agent a read and a tap per
step, each one of its turns, and a turn takes seconds. A walk takes the labels once —
`["General", "About"]` on a device, `["File", "Export as PDF…"]` in a Mac app,
`["Docs", "Getting started"]` on a web page — finds each on the live screen as a person would write
it, presses it, waits for the screen to settle, and answers with where it ended up, numbered for the
next step. On a web page it measured no faster in tool time; what it saves is the agent's turns. It
stops rather than guesses: at a label it cannot find, at a press that changed nothing, and before
any step that buys, deletes, clears data, sends or shares, signs out, makes an account or types a
secret — and, in Instagram, TikTok and the other social apps, before a like, a follow, a comment or
a message.

**A real iPhone, over the cable.** A connected iPhone or iPad appears in the device pane's picker
under Connected devices. Picking it has Realm build a small test runner, sign it with your own Apple
Development identity and run it on the phone — a minute or two the first time, with the phone
unlocked — and the agents' device tools and walks then work on it as they do on a simulator. The
picture is live, the way QuickTime shows a connected phone, rather than a screenshot about once a
second; macOS reaches a phone's screen as a camera, so the pane asks for camera access with one
click, and Settings ▸ Permissions has a Camera row. No web page in a browser pane can have the
camera or the microphone. And because a phone is somebody's phone, the rules are stricter: its cards
are asked even under Full access, a locked phone is refused, the side button is never pressed, a
system alert is never answered for you, only apps Xcode installed are listed, and every touch is
checked under the finger just before it lands — one on the keyboard's Dictate key is refused,
whatever was asked for. The runner comes off the phone when its last pane closes.

**Laya, a decision model that runs on your Mac, watches agents work.** Settings ▸ Engines ▸ Laya
(local decisions) installs it when you ask — about 1 GB of PyTorch and 0.8 GB of weights, on Apple
silicon — and it runs on this Mac alone. In Shadow it is asked about every step an agent takes in a
Mac app, on a device or on a web page: which element fits what the agent meant, whether the step is
sensitive, whether it worked. Its answers are logged beside what really happened, and nothing it
says reaches the agent, a permission card or the transcript. Train makes a new checkpoint from the
screens Realm ships, your recordings and that log, in half an hour to an hour on the Mac's GPU, and
keeps it only if it scores better on steps it never trained on; it will not start on a Mac short of
memory or disk, and stops itself before swap can fill the disk. Record my use of this app…, under a
device, opens a sheet before anything is kept, saying what is kept of each screen — what each thing
on it is, what it is called and where it sits, as the app describes them to VoiceOver — and what is
left out: pictures of the screen, your taps and keystrokes, anything typed into a field, and every
app but the one in front. Only its Start records, and Realm taps nothing. While it runs, the row
under the device is the recording, with its Stop, and the foot of the rail carries the same Stop,
because a recording goes on while its device is out of sight. Assist, where an agent names an
element in words and Laya picks it, is earned rather than chosen: it unlocks only for a checkpoint
that is right 95% of the time on held-out steps. None is yet, the download included, so Assist stays
locked and says by how much. The log and the recordings never leave this Mac.

### Profiles and sign-ins

**Profiles keep their sign-ins to themselves.** Every browser pane in every profile shared one
cookie jar, so Work was signed in to whatever Personal was, and an agent in a Work space was offered
Personal's saved passwords. Each profile now has its own cookie jar, saved sign-ins, passkeys and
browsing history, and Clear browsing data clears only the profile it names. What you were already
signed in to stays with your first profile; the others start signed out. Where you do want to share,
a saved sign-in or passkey has Share with, and a browser pane's menu can copy the site's sign-in
into another profile. A space moved to another profile takes its browser into that profile's jar.
Profiles can be made, renamed, recoloured and deleted in the app now — deleting one says how many
spaces and sessions go with it, and asks you to type its name — and the switcher says what waits in
each.

**An agent can make a password for a sign-up, and nobody sees it.** Asked to create an account, an
agent had nowhere to put a password but the chat. Now it can ask Realm to make one: Realm generates
it on this Mac, saves it to the profile's sign-ins and types it into the page, after a card that names
the site and after Touch ID. The agent is never told the value; it can fill the same password into a
confirm field by the new sign-in's id, and nothing more. Settings ▸ Sign-ins marks those rows
Generated by Realm, and because you have never seen the value either, the site's own reset is the way
back if you need it outside Realm.

**A profile can have a window of its own.** The profile switcher, or the command palette, opens a
profile in a window of its own, or brings forward the one already showing it, so Work and Personal
can sit side by side. Each window boots into its profile and remembers its place, and a browser an
agent drives, or a passkey prompt, finds the window that holds its pane.

### What is gone

- The Agents page — its List, Wall and Office, the pixel office and its credit at the foot of
  Settings, and the Start agents… sheet. What it ranked is on each session's own row, under Needs
  you and on the Dock's badge, and work for several agents is asked of a session, in words or from
  its Agents tab.
- The Notifications page and its bell. Notifications still reach macOS and count on the Dock, the
  iMessage and Slack relay still sends, and Settings ▸ Notifications still chooses what counts; Code
  review has the page's place on the rail.
- The red bar across the top of the window, for toasts.
- The lightbox and the file preview sheet, for the media viewer.
- The ⌘P file palette, for the Documents pane's own search.
- The close button on a page's bar, for Home, the rail, the sidebar and Escape.

### Smaller changes and fixes

- Claude's weekly and five-hour limits read right. The readings Claude Code sends during a turn give
  the share used as a fraction and the reset in seconds, and both were read as if they were already
  a percent and milliseconds, so an 86% week showed as "Weekly limit at 1%", resetting on a day in
  January 1970.
- The question and plan cards are as off-limits to an agent driving the window as the permission
  card was: one could answer a question another session had put to you, or press Implement this plan
  and take a session out of Plan. Build with and Implement with…, which start paid work in your
  name, are off-limits too.
- A masked answer reaches the agent that asked and nothing else: the log, every window, the Activity
  record and an exported session keep a mark in its place, even when the agent quotes it back.
- A space whose folder is not a git repository simply has no worktrees: nothing offers one, and
  opening it no longer puts "… is not a git repository, so it has no worktrees" in a red bar across
  the window.
- The strips stacked above the prompter — a plan, a goal, the agents running, the git line — keep
  their side edges down to where the prompter tucks over them, in the mode's colour too.
- A session filling the window no longer shows a half-lit split glyph in the sidebar: the glyph
  pictures the panes of the split, never the side panel beside them.
- A page rising into view no longer makes the window scrollable for the length of its rise, which
  put a scrollbar across the app for a moment and nudged a centred page sideways.
- Scrolling a long transcript no longer redraws all of it on every frame.
- Realm's own tools can run past Codex's one-minute limit on a tool call.
- The + menu and the skill picker take the arrow keys as soon as they open, and an @ chip no longer
  splits from its name at the end of a line, which put every glyph after it a line off the caret.
- Escape in a popover over a sheet closes the popover, not the sheet.
- An answer fades in as it streams, a run of text at a time, instead of stamping on in chunks. A
  restored transcript stays still, and so does everything under Reduce motion.
- Send now on a queued message waits for the Claude turn it stops to settle, instead of landing in
  that turn and being lost with it.
- A sidebar row keeps its state at its far end, and its actions take that place on hover rather than
  holding back part of the title for buttons it is not showing. A resting row wears nothing; one
  with news wears the unread ring, which until now could never appear, and opening the session
  clears it.
- The empty session's greeting links to its space, and names the worktree or linked checkout when
  that is where the next message runs.
- A delegating tool call links to each agent it started. A delegated Claude agent you stop yourself
  is reported to the lead as stopped, with what it had written, rather than as finished; a stopped
  Codex or ACP agent still reads as finished.
- Skills in `~/.agents/skills`, `~/.claude/skills`, `~/.codex/skills` (or under `CODEX_HOME`) and
  `~/.cursor/skills` are found now; the scan had been looking inside Realm's own folder. They arrive
  switched off, as before.
- A browser an agent drives with no pane showing it keeps its page, title and icon saved, so its
  tab, and the next launch, show where it really is.
- A finished download is reported as finished rather than "interrupted", and a pane's first page no
  longer has a Back that leads to a blank page.
- A theme with a hue, Rosé Pine or Nord, now colours the sidebar as well as the panes. The sidebar
  had been more the system's grey than the theme.
- Panes are a touch more see-through by default, at 84%: measured, the thinnest at which body text
  still clears WCAG AA on every theme, over a white desktop or a black one.
- The transcript no longer scrolls sideways under a sent file's tip, or paints a scrollbar corner
  white.
- `pnpm app:update`, which builds and installs Realm from source, now signs the build with your
  Developer ID, so macOS keeps its Accessibility, Screen Recording, Automation, Calendar and
  Contacts grants from one install to the next. It refuses to put an unsigned build over a signed
  one unless told to.

## v1.5.0 — 2026-09-27

**Realm can use itself.** A session in a space can now open a terminal pane and read what it is
actually displaying — the rendered screen, so a full-screen program's repaints resolve instead of
replaying as escape codes — and it can read Realm's own interface as elements and click in it. The
terminal provider is on by default and the interface one is off, and the asymmetry is the point:
every harness already has a shell tool, so a terminal that talks back adds a capability rather than
a second way to run commands, while reaching the window you are reading in is a different kind of
thing to hand out. A sign-in is the case that pays for all of it: `claude auth login` under a
non-interactive shell hangs forever, because there is nothing on the other end to answer the code it
prints. Here it runs, and Realm can read the URL, open the consent page, and stop at the one act
that grants a durable capability — which stays yours unless you say otherwise, per space.

**The Agents page is a room, not only a list.** Three views over the same agents, because "what is
everything doing" and "what did that one just say" are different questions and a list only answers
the second. The wall is tiles with state on their faces; the office is a drawn room with a figure per
agent in a seat, redrawn from a sentence you type at it. Ordering comes from what actually moved,
which is also what the new "Sort spaces by activity" switch reads.

**Two things are called what they are.** The sidebar's catch-all section said "Space" — a container's
name sitting under "Open", which names what its rows *are* — and now says Sessions. And a pane group
is a split: the strip above the panes, the sidebar's button, the palette's row, the ⌘⇧[ / ⌘⇧] labels
and the names new ones are given all say so. The strip also stopped crowding the traffic lights.

**The cursor has the controls it should have had.** A terminal's cursor gets a shape — block, bar or
underline — as its own setting rather than a mode of the blink, because a bar that holds still and a
block that pulses are both pairs people ask for. The code editor's caret gets its own blink switch,
separate from the terminal's, the same split VS Code makes. The prompter's caret still cannot be
told either way: it is the platform's, and Chromium exposes no way to hold it still until
`caret-animation` lands. The switch says so rather than quietly covering half of what it names.

**Claude Opus 5.5** is in the model picker. Adding a Claude model is not just a row — the bundled CLI
has to know the id, or the API answers with a 400 and the session quietly runs something else. That
rule had been written in three comments and enforced by none of them, and it had already gone wrong
once. It is a test now: every model Realm offers is checked against the binary that will be asked to
run it.

### Reading and writing

- Line height is adjustable, as an offset rather than a value. Prose is 1.6, markdown 1.55 and a
  code block 1.65, and one slider moves all of them from their own starting point — a control that
  set a single number would flatten the distances that are the reason a code block breathes more
  than a paragraph.
- A Quick Look render and a guide come back to where you were reading. A PDF still does not, and
  cannot: Chromium renders it in a nested viewer that runs no script of ours.
- An answer's own passage can be quoted back instead of described.
- The prompter's pickers show a scrollbar while they scroll and not the rest of the time.

### Getting rid of things

- "Really delete?" is optional, in Settings ▸ App ▸ Deleting. On unless you say otherwise, and read
  so that an unset preference keeps asking.
- Sidebar rows that are not sessions have a trash of their own. Archiving is a session's answer to
  being finished; a terminal or a documents pane had no way out but a right-click.
- Downloads no longer refuse a file because of its extension. The boundary that matters is the
  grant, not whether someone has heard of `.parquet`.

### Elsewhere

- A schedule can name a single moment — "in two weeks, open the PR" — instead of being written as a
  cron expression that fires once in 2031 and is forgotten.
- A signed-out session says what to do about it, with the command to run, instead of showing the raw
  failure. It only says so after re-checking, because the credentials file cannot answer "signed
  out" on macOS and a remedy offered on a guess is worse than none.
- A passkey works in a browser pane. Electron ships the WebAuthn API without an authenticator behind
  it, so Realm is the authenticator: the key is held encrypted and reaches the page for the length of
  one request you approved with Touch ID.
- Right-click either arrow in a browser pane for the pages behind or ahead of it.
- ⌘⇧N opens Quick Chat; ⌘⇧G makes a split. Both were reachable only by mouse.
- A profile's spaces moved into that page's rail, beside Skills, Connections and Memory, instead of
  sitting over the title as a strip of chips.

## v1.4.1 — 2026-09-21

**A packaging fix for v1.4.0, which could not start.** The terminal renderer that v1.4.0 introduced
pulls in a CommonJS library, and the server bundler leaves anything declared as a dependency for the
runtime to resolve — so the shipped server carried an import Node refuses at load, and died the
moment the app spawned it. v1.4.0 was withdrawn; everything below it is in this release.

Nothing caught it, and that is the more interesting half. The test suite passed, because the test
runner resolves that import through its own transform. Type checking passed, because the types were
never wrong. The build passed, because compiling a bundle does not run it. The first execution of
that line was going to be on someone's machine.

So `pnpm release` now boots the server it just packaged, on a scratch home, and requires it to report
ready before the version commit and the tag exist. It closes the class rather than the instance: any
import that resolves while compiling and explodes while loading now fails the release instead of
shipping.

## v1.4.0 — 2026-09-20

**Realm can use a terminal.** An agent gets `terminal_open`, `terminal_write`, `terminal_read` and
`terminal_wait` over a real terminal pane in the space — visible in the sidebar, yours to take over
by typing into it. This is not a second shell tool: every harness already has one, and for running a
command and reading its output that one is better. This is for what a non-interactive shell
structurally cannot do — a program that keeps a terminal and asks questions. `claude auth login`
under `bash -c` hangs, because there is nothing on the other end to answer it.

What made it possible was reading, not access. A terminal's scrollback is a raw tail, and every agent
CLI worth signing into draws its login as a full-screen TUI: stripping the escape codes gives you
everything the program typed *and untyped*, in order, which reads as gibberish that looks like
content. Realm now renders those bytes into the screen a person would be looking at — on demand, per
read, so a pty nobody is reading costs what it always did. Soft-wrapped rows come back rejoined,
because a sign-in URL is two hundred characters, splits across three rows at any width, and one
spliced back together wrong is a failure with nothing on screen to explain it.

**Signing an agent in is a button now.** When a CLI is signed out, the card that used to print a
command at you offers *Sign in*: Realm opens a terminal, runs that CLI's own login command, reads the
URL it prints and opens the consent page in a pane beside it. It stops there. Approving a sign-in
grants a durable capability, so that click is yours — and Realm's browser tools refuse it, in every
permission mode. A space can hand that last step over in Connections ▸ *Finishing sign-ins*, and even
then the permission is narrow: the one page Realm opened, from a login it started itself, for five
minutes. Off by default.

**An agent can be refused a consent screen it is already looking at.** Realm has always refused to
*navigate* an agent to an OAuth authorization page. It turned out that never covered the act the rule
exists to prevent: a pane that reached one by a redirect, a link, or your own address bar could be
clicked freely, in every mode. Acting on a pane now asks where that pane actually is. This release
makes that guard stronger than it was, and the sign-in flow above is the one deliberate, provenanced
exception to it.

**Realm's own interface, for an agent that needs to see it.** `app_snapshot` reads the window you are
looking at as elements; `app_act` clicks, types and scrolls in it. It is for seeing what is on your
screen and checking that something really renders — not for doing what Realm already has a tool or a
setting for, which is direct where a click is a guess about layout. It ships **off**, per space: every
other Realm toolset reaches a pane Realm made for it, and this one reaches the window you read and
answer questions in.

Two buttons in that window are refused outright, in every mode: the permission card and the
permission-mode confirmation. An agent that could press those could approve the request it is blocked
on, and no permission model survives that. The surfaces declare themselves in the markup, checked
against the live screen at the moment of the click.

**You can see it happening.** The accent frame and pointer that mark a browser pane as agent-driven
now appear on Realm's own panes too, drawn from one table of numbers both halves read, so the two
faces of that signal cannot drift apart. A terminal being typed into wears the frame and a driving dot
on its sidebar row.

**Sort spaces by activity.** Settings ▸ App ▸ Sidebar orders the space strip by what is happening —
a space with a question waiting first, then whichever moved most recently — leaving the order you
dragged untouched underneath, so turning it off puts the strip back exactly as you left it. Dragging
is off while it is on, and the page says so: a drop into a spot the next status change would move
away from is a drop that did nothing.

## v1.3.0 — 2026-09-12

**The keymap is a file.** `~/Realm/keybindings.json` holds rules of `{key, command, when}`, where
`when` is a boolean expression over what the window is doing — `!overlayOpen && sessionFocus`. The
last matching rule wins, which is how a rule you write beats a default Realm ships. Defaults are
seeded the first time it is read, and newly shipped ones merge in later unless a rule of yours
already claims that command or that key. Everything that *prints* a shortcut reads the same list the
handler reads, so a rebind moves the hint with it instead of leaving a lie in the palette. Settings ▸
Keys lists all 43 commands with their current chord, marks a rule a later rule has already defeated,
and says plainly when your file could not be parsed — Realm runs its defaults and leaves the file
exactly as you left it.

**Your own slash commands, and scripts a space owns.** A command is a markdown file with front
matter, found in the space folder's `commands/`, in `~/Realm/commands/`, and read-only from
`~/.claude/commands/`; `$ARGUMENTS` and `$1`…`$9` expand into the draft, and a placeholder nothing was
typed for is left standing rather than quietly emptied. A script is a named shell line — `pnpm test` —
that runs in a real terminal and is addressable as `script.<id>.run`, so a key can be bound to it.
A key bound to a script this space does not define is left alone rather than swallowed, so it still
does whatever it would have done.

**Source files open in an editor.** CodeMirror 6 in the documents pane, in the app's own theme, with
find, undo and a file-changed-on-disk prompt that asks rather than picking a winner. Markdown still
opens in the rich editor. ⌘P finds a file by name across the checkout and ⌘⇧P searches its contents
through `git grep` — which honours `.gitignore` and still finds the file written ten seconds ago and
never committed. A space with no checkout says so instead of showing an empty list.

**A restore can take the conversation with it.** Restoring a checkpoint put the files back and left
the agent remembering having written them. For Claude sessions it now rewinds both: the transcript is
cut back to that point and the provider conversation is resumed truncated at the same turn, so the
agent carries on with no memory of the turns after it. Every other agent says so rather than
implying otherwise — "Files only — the agent keeps its memory of these turns."

**Agents and terminals can be sandboxed.** A macOS Seatbelt policy applied when Realm starts an agent
CLI or a shell: this space's checkouts and the toolchain caches are writable, `$HOME` is not, and
`~/.ssh`, `~/.aws` and `~/Library/Keychains` cannot be read at all. It confines the process and
everything that process starts. It ships **off**, per space and on purpose: the writable-root list has
not met enough real toolchains yet, and one shared `codex app-server` cannot hold two spaces'
policies — so a Codex session in a sandboxed space refuses to start rather than running unprotected.
Seatbelt is not a container, and the settings page says so.

**The activity lens lists your chats.** Every one, across the profile's spaces, grouped by the day it
was last worked on, each row carrying the space, the folder and the branch — the facts that tell two
chats called "Fix the login form" apart. The gateway's call log keeps its record in the ⌘K sheet and
in a space's Connections tab.

**Machines.** A pane that shows a screen somewhere else and lets an agent drive it: a second Mac over
Screen Sharing, a cloud sandbox, or a Linux guest Realm boots here. Four transports are recognised
from whatever address a provider hands out, the password stays on this side of the relay, and the
agent's pointer is drawn as a pointer so you can watch it work.

**realm-server outlives the app.** It has a name, a lock and a door now: closing the window stops
looking rather than stops working, a second launch finds the daemon already running instead of
racing it for the database, and Realm keeps a menu-bar presence while it does. A refusal to run
against a server this app did not ship is enforced, not assumed.

**Smaller things.** A cursor on terminal output, so reattaching to a shell is not the same as losing
it. Codex's plan windows read off the wire it was already sending them on, and how much of the plan
is left. A message typed mid-turn can wait its turn or take it. Focus is restored where you left it,
with an answer to what changed while you were away.

**Fixed.** The band above the prompter is one object again: a plan, goal or agents strip stacked over
a composer in Plan or Ask mode kept the neutral edge while the card wore the mode's colour, which
notched the join at both sides.

## v1.2.0 — 2026-09-10

**Dividers that stay put.** The line between two panes was disappearing and coming back when you
nudged it. A browser pane is a native view that composites above the window's own drawing, and its
bounds rounded each edge independently — so a pane whose left edge landed a fraction of a pixel
short covered the divider beside it and could not be drawn over in return. Even splits were where it
bit: halves round outward-safe, thirds and sixths do not. The view is now inset to the pixel grid and
can never reach outside its own box.

**Reorderable pane-group tabs.** Drag a tab along the strip to reorder it, or move it with ⌥←/⌥→.
The drop indicator is a rule in the gap between tabs, distinct from dropping a pane *onto* a tab,
which still moves that pane into the group.

**First run, in two columns.** The agents on the left, the space on the right. Stacked, the one field
anybody types sat below a dozen radios; side by side each half is scannable on its own. The space's
icon and colour are on that form now — first run was already choosing them, it just never showed you.

**Quieter surfaces.** The prompter's lift is cast from its curve rather than its box, so the shadow
follows the corner instead of squaring it off. The space strip's fill dissolves into the material
behind it, and the under-strip takes the card's ring and as much of its rounding as it can hold.

**Fixed.** `pnpm app:icons` finds and clears the stale bundle registrations that were putting an old
app icon on notification banners — every packaged build left in a worktree claims the same bundle
identifier, and macOS can resolve a notification's icon to any of them.

## v1.1.0 — 2026-09-09

**Agents.** A page that reads every session the way a manager would: grouped by what they need from
you — Needs you, Working, Failed, then Ready and Ended folded away — rather than by the space they
happen to live in.

**Connectors.** The apps a space works in, connected in one click: each a vendor's own remote MCP
server over OAuth, so there is nothing to install and no token to paste. Connecting one makes an
ordinary server row, with the same tools policy and activity log as any other. Pasted links from
those apps become chips that say what they point at — a Slack permalink reads as a thread instead of
ninety characters of nothing.

**Notifications reach your phone.** A relay beside the desktop notifications sends the three things
worth interrupting for — a permission, a blocked run, a finished turn — to iMessage or a Slack
webhook.

**Ligatures.** JetBrains Mono draws `=>`, `!==` and `>=` as single glyphs everywhere Realm shows
code. They had been off for a reason nothing said out loud: Chromium disables every ligature on text
with letter-spacing, and the app's -0.1px tracking applied to code as well as prose. Monospace wants
no tracking anyway.

**The model picker.** The strip above the list used to filter by who made the model. It now names
the list's own separators — Claude, Codex, Cursor, Grok, DeepSeek — with each harness's mark, and
takes you to one. Nothing is hidden by pressing it, so nothing has to be put back. Effort and
permission labels moved above their controls, which stops "Ask each time" from wrapping onto two
lines, and the list's edges dissolve properly: the fades had never once painted.

**Dropped icons are compressed.** A photo dropped on the space-icon picker was sent at full size and
refused by the upload cap; only the file dialog had ever compressed. Both paths now do.

**Smaller things.** A bigger space name in the sidebar with room around the search field and the
new-session row, a subtler sidebar edge, an entrance for the connection banner and the error bar
instead of a hard cut, and Hermes as an agent.

## v1.0.0 — 2026-09-09

The 1.0. Realm stops being a place to run one agent and becomes a workspace: documents and files
sit beside the session that is working on them, runs can be scheduled and delegated, and the whole
interface has been taken through a single design pass so it reads as one instrument.

**Documents.** Word, Excel, Keynote, PDF and Markdown files open in a pane of their own, beside the
session rather than on top of it. A tab is marked unsaved while you type, and a file changed on disk
under an open editor asks rather than picking a winner. The pane scrolls, and tables look like
tables.

**The Library.** It holds the files now, not just the skills. A card carries a real thumbnail where
the picture *is* the file, and clicking any card opens one preview — the render, the path, the size,
and a button back to the session that produced it, switching space when it lives in another one. Save
a copy, Reveal in Finder, Copy path, Expand and Open all route through the same predicate a session
summary uses, so a file cannot open two different ways depending on which list reached it. The skills
page was restructured alongside it, and no longer rejects a file it has just written itself.

**Scheduled tasks.** A clock in front of the runs — work that fires on its own schedule, with a
search field and four counted chips over the list. Beside it, a year of the days Realm was used,
drawn as a grid.

**Delegation.** The dock lists the sub-agents the harness is running, not just the ones Realm made.
Background `Agent`/`Task` calls return in under a second and then work for minutes, so ten of them
used to look exactly like ten finished calls; Realm now reads the harness's own task protocol and
shows them for as long as they run.

**What a session knows.** Every session is now told, at start, what Realm's own tools are for — and
only the ones it actually has. A space that switched the browser off is never handed a paragraph
about driving one, and each block says when *not* to reach for the tools, so nothing gets delegated
that would have been a one-line edit.

**Plan mode** looks like planning, and a plan has somewhere to go when it is finished. The permission
and mode chips are drawn as one control, and Full access no longer borrows Plan's colour.

**The prompter** takes `/` commands, starting with Export session, and a turn's summary now lands in
the transcript instead of covering the thing you type into — so what a turn produced is still
readable tomorrow.

**Simulators.** A control inside an Apple Simulator streamed into a browser pane can be picked. The
device screen is one canvas as far as the DOM is concerned, so Realm resolves the click against the
device's own accessibility tree and says plainly, in the prompt, that `browser_act` cannot address it.

**A new app icon.** The old one was a shader that read as a smudge at 32px. This is a drawn mark —
two interlocking bays on the app's own near-black, each face lit by the way it points: a white top,
grey sides, a near-black base — taken from one SVG to every native size, so the menu bar and the
dock come off the same geometry.

**Design.** Fast mode, OpenHands as an agent, ⌘K on the app's own curve, real app icons on the
permissions page, per-CLI self-update, and a pass over every control: buttons and fields on the
squircle rather than snapping square on hover, hairlines and blurs softened, settings and connections
rebuilt as cards, list edges dissolved, the sidebar actually translucent, and nothing set below 11px
anywhere in the renderer.

**The site** was rebuilt around what Realm does rather than how to configure it: the mark drawn live
as liquid glass on the GPU, a features page over real product screenshots, a changelog, share images
for links, and a download button that asks GitHub for the current release instead of pinning a URL
that goes stale.

## v0.6.1 — 2026-09-06

A fixes release for the prompter, the sidebar and Settings, from a round of screenshot review.

**Prompter.** The note under the attachment chips no longer narrates a handoff the agent completes
itself — Codex getting a path, Cursor getting a link — for any provider. Only a file the agent will
silently drop still earns a warning; the rest stays on the chip's tooltip. The strip under the card
now sits evenly, ten pixels above and below its chips instead of two and twelve, and its bottom
corners draw at the card's own squircle: the paint worklet reduces radii the way `border-radius`
does, rather than clamping every corner to half the box.

**Model picker.** The provider strip says the model family — Claude, GPT, Gemini, Grok, Kimi, GLM —
beside its mark, matching the list's own separators, instead of the maker's corporate name. Kimi and
Z.ai marks are new; a maker Realm has no mark for keeps its name and gets none invented.

**Sidebar.** The list's bottom fade was a backdrop blur over the translucent column, which blurs the
window's own transparency and rendered as a dark smudge above the space strip. The list now
dissolves by masking the scroller itself, which paints nothing over the rows, on the vibrancy
material and under reduced transparency alike.

**Settings.** The decorative wash is gone from the page. The content column no longer clips the
selection ring off the theme and appearance cards at its left edge.

## v0.6.0 — 2026-09-05

The largest release so far: computer use, a real theming system, plan and ask modes, sub-agent
visibility, and a long pass of interface work.

**Computer use.** Realm can drive other macOS applications through the Accessibility APIs, via a
Swift helper and a `realm-computer` tool provider. It is off until a space turns it on, refuses a
list of applications no mode can lift (Realm itself, System Settings, password prompts, terminals),
and raises a permission card per application that `bypassPermissions` does not skip — approving
TextEdit never licenses Mail. A menu-bar indicator shows when an agent is driving, because at that
moment Realm is by definition not the frontmost app.

**Theming.** Seven palettes across seventeen light and dark faces, chosen independently per mode,
with per-palette colour overrides, a contrast control, UI and code font pickers, JSON import/export,
and an adjustable sidebar translucency. Every face is held to a WCAG floor per role, and overrides
run through the same derivation so a moved background brings its whole surface ladder with it.

**Plan and Ask modes.** Plans from Claude, Codex and ACP now render as a first-class card instead of
being discarded. Ask is a read-only mode enforced by each backend rather than requested politely —
and it is not offered where it cannot be enforced.

**Sub-agents.** A `Task`'s tool calls nest under the call that spawned them, and a session shows the
agents it is waiting on in a dock inside its own pane.

**Browser.** Panes survive a space switch — the view is retained, unthrottled and still drivable,
bounded by an LRU budget. Elements can be picked from a page and sent to the prompter as a chip.

**Interface.** A genuine superellipse on the floating cards, drawn by a paint worklet because
`corner-shape` is inert on this runtime. A motion ladder, trackless scrollbars, far fewer dividers,
centred page content, an icon ladder, a plan strip above the prompter, and response actions — copy,
retry, feedback and sources — on finished answers. Two sound cues, off-window only.

**Tooling.** Agent CLIs and model catalogues are checked for updates on launch, read-only, with
install and update one visible click away — and Realm refuses to update a CLI a different package
manager installed.

**Fixed.** Attachments in sent messages rendered at zero size. The prompter's shadow was drawn from
its square box rather than its painted curve. The test suite leaked roughly a thousand scratch
directories per run.

## v0.5.1 — 2026-09-04

This maintenance release replaces the unsigned v0.5.0 downloads with a Developer ID signed and
Apple-notarized build. The product feature set is unchanged from v0.5.0.

- Signed with Realm's Developer ID Application certificate and notarized through credentials stored
  securely in macOS Keychain.
- Fixed the packaged server staging layout so codesign can validate every bundled runtime file.

## v0.5.0 — 2026-09-04

This release brings the work from every active Realm branch back into one build.

- Added named pane groups, full-pane focus, profile-scoped space navigation, and smoother Arc-style
  space switching. Existing layouts migrate into a single Main group.
- Added the complete school workflow: HTML study guides and PDF previews, lecture sheets, Plynn
  imports, bundled study skills, and `realm-docs` tools for agents.
- Added Settings → Usage with spend/activity charts, model pricing, monthly budgets, and threshold
  alerts.
- Agents can now run in parallel and delegate one level deeper. Transcripts show run duration, richer
  tool results, maths and code, and inline local audio/video playback.
- Expanded the model and harness picker with live catalog data, clearer model guidance, model costs,
  DeepSeek ACP readiness, and better defaults.
- Added Graphify probing, extraction RPCs, local graph preview support, and a live integration check.
- Improved the composer with next-prompt suggestions, quieter attachment guidance, and richer media
  handling. Sessions that have already run can move between spaces.
- Added credential-backed browser sign-in, gated downloads, native notifications, public update-feed
  support, and safer local app installation.
- Refined the interface throughout: better pane dragging, diff and settings surfaces, lazy-loaded
  emoji picking, attachment-specific icons, hairlines, spacing, radii, and typography.
- Fixed shell-path discovery, stale run timing after restarts, native overlay placement, oversized icon
  storage, and several integration gaps found while running the combined suite.

## v0.4.0 — 2026-09-02

- Make the ten merged branches compose
- Document panes: documents store, pane, contracts and migration
- Skills: skill discovery service and composer skill picker
- Deslop: shared harness/bag/cursor helpers, tidy live-check scripts
- Deps: bump agent SDK, add Fable 5.1 preset
- Site: marketing site and README pointer
- Pane groups: sidebar item grouping, space swiper, tool-group changes
- Show a session's cost in its header, and only that
- Session interjection — one session asks another, mid-turn
- Anchor the picker's highlight to a row rather than a slot
- Durable runs: a goal that owns a session across attempts
- README — the ACP agent family and the configOptions split
- Six ACP agents, and Gemini offered again
- Import the fullest copy of a thread, dedup archives, keep real titles
- Fix two model-identity bugs that only running the app exposed
- Acp: read modes and models from configOptions, and write back on the same channel
- Plan 21 — visual editor, mobile half (Flutter, Compose, SwiftUI)
- Import sessions, memory and skills from the agent CLIs
- Plans 17-20 — visual editor (web), agents, gateway agent, session interjection
- Give the harness menu's hints a class that actually styles them
- Split the harness onto its own chip in the prompter
- Collapse the sidebar, with the toggle following it out
- Pin two favourites rules the first tests only appeared to cover
- Give the model picker a favourites shelf and a top rail
- Group switching and pane focus in the command palette
- Pin the own-harness rule with a test, and drop a dead guard beside it
- Pane groups, and focusing one pane to fill the space
- Make the model picker's rows model-first, not (harness, model)
- Settings: name the app macOS will actually list, on both rows that name one
- Settings: grant the mac CLI's macOS access from the Permissions tab

## v0.3.0 — 2026-09-01

- Merge integration/v0.3 — Fable 5.1, rich composer, icon picker anchoring
- Render the composer's draft as rich text
- Anchor the icon picker's popover and cover it with menu/style tests
- Add Claude Fable 5.1 to the model picker, as the Claude default

## v0.2.0 — 2026-09-01

- Space icons can now be AI-generated or uploaded, from a per-profile icon
  library reusable by every space under it (migration v16: `icon_assets`).
- Thinking blocks render as Markdown instead of raw text, so an agent's
  headings, lists and code fences stop reading as literal syntax.
- AskUserQuestion gets a real question card with the actual choices, rather
  than an Allow / Allow always / Deny gate over a JSON blob. The chosen
  labels persist, so a replayed transcript records what was answered.
- Image attachments show a thumbnail in the transcript instead of only a
  filename.
- An unstarted session can be moved to another space from the sidebar
  ("Move to space…", `sessions.moveToSpace`), re-homing its environment and
  tearing down any terminal panel rooted at the old cwd.
- The composer's send key is configurable: Enter (default) or ⌘/Ctrl+Enter,
  the latter freeing plain Enter for newlines.
- Splitting a pane now resizes every pane in that split to be equal — three
  sessions side by side are three equal columns, not 50/25/25 — and
  double-clicking a divider restores a split to its original sizes.
- The notifications list reads as hairline-separated rows rather than a
  stack of background pills.

Fixed:

- Streaming ids were retired on an interim `assistant` notification, which
  can arrive per completed content block; a thinking block followed by text
  therefore splintered every remaining delta onto its own id.

## v0.1.0 — 2026-09-01

- Plan 16 — global search and session forks (#19)
- Plan 15 — distribution readiness (#18)
- Plan 13 — orchestration: Realm becomes the coordinator (#17)
- Plan 14 — dogfood polish convoy (#16)
- Real model catalogs for Codex and Cursor (#15)
- Plan 12 — the Universe shell: scoped tools, pages, notifications, settings (#14)
- Realm as an installable macOS app (#13)
- Plan 11 — the browser pane and browser agents (#12)
- Plan 9 — MCP gateway: agents reach servers only through Realm (#11)
- Plan 8 (W4–W5) — @-mention skills, control-row rework, settings home (#10)
- Plan 9 — Beautiful UI on the Ara shell (#9)
- Plan 8 (W1–W3) — SkillSync, MCP connections, memory manager (#8)
- File attachments in the prompter (#7)
- Plan 7 (partial) — environment split, worktrees, diff pane, checkpoints (#6)
- Combined model picker with real provider marks, and Build/Plan mode (#5)
- Plan 6 — grayscale ink, the prompter, instant sessions (#4)
- Plan 5 — Session shell: full-bleed panes, command layer, sessions-not-terminals (#3)
- Plan 4 — Codex-flat shell: panels, Arc-true navigation, flat material (#2)
- Plan 3 — Codex and ACP (Cursor/Gemini) agent adapters (#1)
