import { h2, h3, p, page, ul } from "@/lib/docs-blocks"

export default page({
  slug: "troubleshooting-sessions",
  title: "Sessions and agents",
  summary: "What to do when a session stops, a message waits, a sub-agent stands in line, a banner appears at the top of the window, or your Mac slows down.",
  body: [
    h2("My session stopped after a while"),
    p(
      "Send your next message. An agent left idle for 30 minutes is stopped to free its memory, and your message starts it again where the conversation was. Nothing is lost.",
    ),
    p("To give agents longer, change **Stop an idle engine after** in **Settings ▸ RAM**."),

    h2("My message is waiting"),
    p("A message you send while the agent is working joins a queue over the prompter, and goes when the turn ends. **Send now** sends it without waiting."),
    ul(
      "**From before the restart:** Realm kept the message when it closed, and doesn't send it by itself. Press **Send now**, or remove it.",
      "If you pressed Stop, the messages behind it wait until you send something.",
      "**Waiting to send:** The session runs on another computer that Realm can't reach right now. It goes once that computer answers. See [Linux and cloud computers](/docs/troubleshooting-computers#my-message-says-waiting-to-send).",
    ),

    h2("A sub-agent isn't starting"),
    p(
      "**Waiting for the Mac** means it's in line. Realm runs only as many sub-agents at once as your Mac has the memory and cores for, and the row says where this one stands, such as **next in line**. It starts when another finishes.",
    ),
    p("To choose the number yourself, change **Working at once** in **Settings ▸ RAM**, under Sub-agents. If a row says **Needs you**, open it: that one is waiting for your answer."),

    h2("A Codex session won't start in one space"),
    p(
      "Set the space's **Sandbox** to **No sandbox**. Codex sessions can't run in a sandboxed space in this release, and a session that can't get the sandbox it was asked for refuses to start rather than running without it.",
    ),

    h2("It says this space's folder is missing"),
    p(
      "The message ends with the path Realm looked for: **This space's folder is missing: …** Put the folder back there, under the same name, and the space works again. This happens when a folder is moved or renamed in Finder, or is on a drive that isn't connected.",
    ),
    p("If you want the folder to stay where it is now, make a new space on it. The old space keeps its sessions."),

    h2("A banner across the top of the window"),
    p(
      "Your sessions run in Realm's agent server, apart from the window. If it crashes, Realm starts it again and your windows reconnect on their own, with your drafts and panes as they were. A paired iPhone finds the Mac again too. The banner says where things stand.",
    ),
    h3("Connection lost"),
    p("**Connection lost — reconnecting…** The window lost its link to the agent server for a moment. It reconnects on its own. **Retry** tries now."),
    h3("The agent server stopped"),
    p("**The agent server stopped — restarting it…** Realm is starting its server again. Wait a moment."),
    h3("The agent server isn't answering"),
    p("Press **Restart Realm's server**. The window has stopped trying on its own, and this stops the old server and starts it again. The window reconnects once it's up."),
    h3("The agent server keeps failing to start"),
    p("It has crashed several times in a row. Press **Restart Realm's server** to try again. If that fails too, look at the log the banner names, `~/Realm/logs/server.log`."),
    h3("The agent server is the previous version"),
    p("Press **Quit & stop agents**, then open Realm again. See [Updates and installing](/docs/troubleshooting-updates#it-says-the-agent-server-is-the-previous-version)."),

    h2("My Mac is slow"),
    p("Open **Settings ▸ RAM**. It shows what Realm is using beside the Mac's own memory. Under **Free memory now** you can let go of what nobody is using, without interrupting any work:"),
    ul(
      "**Stop idle engines** stops agents that aren't working. Each comes back with your next message.",
      "**Shut down simulators Realm booted** leaves alone any simulator that's on screen.",
      "**Discard hidden browser panes** lets go of pages you can't see.",
      "**Stop Laya** stops it if it isn't in the middle of a step.",
    ),
    p("If you run many sub-agents, a lower **Working at once** on the same page helps most. The page lists your other apps so you can see their size. Realm never touches them."),
  ],
})
