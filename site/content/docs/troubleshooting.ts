import { h2, h3, p, page, ul } from "@/lib/docs-blocks"

export default page({
  slug: "troubleshooting",
  title: "Troubleshooting and FAQ",
  summary: "Find what you're seeing, go to the fix, and read the questions people ask most.",
  body: [
    h2("What are you seeing?"),
    h3("Signing in"),
    ul(
      "[An agent says it's signed out](/docs/troubleshooting-sign-in#an-agent-says-its-signed-out)",
      "[The sign-in didn't finish](/docs/troubleshooting-sign-in#the-sign-in-didnt-finish)",
      "[It says a usage limit was reached](/docs/troubleshooting-sign-in#it-says-a-usage-limit-was-reached)",
      "[A connected app won't sign in](/docs/troubleshooting-sign-in#a-connected-app-wont-sign-in)",
    ),
    h3("Sessions and agents"),
    ul(
      "[My message is waiting](/docs/troubleshooting-sessions#my-message-is-waiting)",
      "[A sub-agent isn't starting](/docs/troubleshooting-sessions#a-sub-agent-isnt-starting)",
      "[It says this space's folder is missing](/docs/troubleshooting-sessions#it-says-this-spaces-folder-is-missing)",
      "[My Mac is slow](/docs/troubleshooting-sessions#my-mac-is-slow)",
    ),
    h3("Updates and installing"),
    ul(
      "[Restart to update does nothing](/docs/troubleshooting-updates#restart-to-update-does-nothing)",
      "[It says the agent server is the previous version](/docs/troubleshooting-updates#it-says-the-agent-server-is-the-previous-version)",
      "[Installing on Linux or Windows](/docs/troubleshooting-updates#installing-on-linux-or-windows)",
    ),
    h3("Mac permissions"),
    ul(
      "[System Settings says Realm is on, but Realm says it isn't](/docs/troubleshooting-mac-permissions#system-settings-says-realm-is-on-but-realm-says-it-isnt)",
      "[An agent can't see my calendar, reminders or contacts](/docs/troubleshooting-mac-permissions#an-agent-cant-see-my-calendar-reminders-or-contacts)",
      "[Dictation can't hear me](/docs/troubleshooting-mac-permissions#dictation-cant-hear-me)",
    ),
    h3("Browser, files and phone"),
    ul(
      "[An agent won't fill my saved sign-in](/docs/troubleshooting-browser-and-devices#an-agent-wont-fill-my-saved-sign-in)",
      "[A file won't open](/docs/troubleshooting-browser-and-devices#a-file-wont-open)",
      "[The simulator won't start](/docs/troubleshooting-browser-and-devices#the-simulator-wont-start)",
      "[My iPhone won't pair](/docs/troubleshooting-browser-and-devices#my-iphone-wont-pair)",
      "[My iPhone can't find my Mac](/docs/troubleshooting-browser-and-devices#my-iphone-cant-find-my-mac)",
    ),
    h3("Linux and cloud computers"),
    ul(
      "[Realm can't connect to my Linux computer](/docs/troubleshooting-computers#realm-cant-connect-to-my-linux-computer)",
      "[Setup stopped partway](/docs/troubleshooting-computers#setup-stopped-partway)",
      "[My computer is stopped](/docs/troubleshooting-computers#my-computer-is-stopped)",
      "[Something may still be billing](/docs/troubleshooting-computers#something-may-still-be-billing)",
    ),

    h2("An agent won't run"),
    h3("It says it isn't installed, or is signed out"),
    p("Use the card that takes the prompter's place: it has the button to install the agent or sign in. [Signing in](/docs/troubleshooting-sign-in) goes through each case."),
    h3("Claude says its sign-in expired"),
    p("Sign in again from **Settings ▸ Engines**, then send your message again. The [steps are here](/docs/troubleshooting-sign-in#claudes-sign-in-expired)."),
    h3("It stopped after a while"),
    p("Send your next message and it carries on. Realm [stops an idle agent](/docs/troubleshooting-sessions#my-session-stopped-after-a-while) after 30 minutes to free its memory."),
    h3("A Codex session won't start in one space"),
    p("Set the space's **Sandbox** to **No sandbox**. [Codex can't run in a sandboxed space](/docs/troubleshooting-sessions#a-codex-session-wont-start-in-one-space) in this release."),

    h2("Messages at the top of the window"),
    p("Most go away on their own in a moment. If one stays, press the button on it. [Each message is explained here](/docs/troubleshooting-sessions#a-banner-across-the-top-of-the-window)."),

    h2("Saved passwords"),
    p("Realm never throws saved passwords away. If it can't read them, **Settings ▸ Passwords** says why and what to press. See [what each notice means](/docs/troubleshooting-sign-in#realm-cant-read-my-saved-passwords)."),

    h2("Computer use isn't working"),
    p("Check that **Settings ▸ Computer use** reads **Granted** and that your space is switched on there. If it stopped after an update, press **Repair**. See [Mac permissions](/docs/troubleshooting-mac-permissions#computer-use-isnt-working)."),

    h2("Files and attachments"),
    p("Attachments can be up to 20 MB each. A stopped download waits under **More ▸ Downloads** in its pane. See [Browser, files and phone](/docs/troubleshooting-browser-and-devices#a-download-was-stopped)."),

    h2("Closing and quitting"),
    p("Closing the window or pressing [[⌘Q]] leaves your agents working. To stop everything, choose **Quit Realm & stop agents** from [Realm's menu in the menu bar](/docs/troubleshooting-updates#realm-is-still-running-after-i-quit)."),

    h2("Linux and Windows"),
    p("Both are unsigned previews that don't update themselves, and the features that need a Mac aren't shown. See [Installing on Linux or Windows](/docs/troubleshooting-updates#installing-on-linux-or-windows) for the Windows warning and the shortcuts."),

    h2("A copy you built yourself"),
    p("If macOS says it's damaged, it was quarantined when it was copied. [One command clears it](/docs/troubleshooting-updates#macos-says-my-own-build-is-damaged)."),

    h2("Questions"),
    h3("Do I need an API key?"),
    p(
      "Not for Claude or Codex: you sign in with your own account, as you would to use the agent without Realm, and its usage counts against your plan. A few agents, such as Gemini and DeepSeek, take an API key in their own configuration instead.",
    ),
    h3("Can I use more than one agent?"),
    p(
      "Yes. Each session runs one agent, and you can have sessions on different agents side by side, in the same space. A session can also hand work to [sub-agents](/docs/sub-agents) on other agents' models.",
    ),
    h3("Does Realm see my code?"),
    p(
      "Realm runs on your computer and keeps its data there. Your code goes where your agent sends it, which is its own provider, as it would without Realm. See [Privacy and your data](/docs/privacy).",
    ),
    h3("Where are my settings and history?"),
    p("In `~/Realm` on your computer. [Privacy and your data](/docs/privacy#where-realm-keeps-things) lists what each file and folder holds."),
    h3("How do I see what changed in an update?"),
    p(
      "The first window after an update shows that version's notes. The gift button on the rail, and **Help ▸ What's New**, show them again, and the [changelog](/changelog) has every release.",
    ),
  ],
})
