import { code, h2, h3, note, p, page, ul } from "@/lib/docs-blocks"

export default page({
  slug: "troubleshooting-sign-in",
  title: "Signing in",
  summary: "What to do when an agent says it's signed out or not installed, a sign-in doesn't finish, a limit is reached, or a connected app won't let you in.",
  body: [
    h2("An agent says it's signed out"),
    p(
      "Claude and Codex sign in from the card that takes the prompter's place. Press **Sign in with Claude** or **Sign in with ChatGPT**, and finish on the page that opens in your browser. If that page shows you a code, paste it into the card's **Code, if the page shows one** field and press **Continue**.",
    ),
    p(
      "For the other agents, **Sign in** opens a terminal, runs the agent's own sign-in, and opens its sign-in page beside it. Approving there is yours to do. **Open in terminal** types the command into the session's terminal for you to run.",
    ),
    p("Realm checks again when you come back to the window. **Check again** does it now."),

    h2("The sign-in didn't finish"),
    p("Press **Try again**. If it fails a second time, **Use a terminal** runs the same sign-in where you can read everything it prints."),
    ul(
      "**The sign-in timed out before it finished.** You have ten minutes from when it starts. Start it again.",
      "**That doesn't look like the code from the sign-in page.** Copy the whole code from the page and paste it again.",
      "**… finished, but it still says it isn't signed in.** The agent's command ended without a sign-in. Try again, and check that you approved it with the account you meant to use.",
    ),
    p("Closed the browser page by accident? **Open again** in the card brings it back while the sign-in is still running."),

    h2("Claude's sign-in expired"),
    p(
      "This shows as an error in the transcript. Open **Settings ▸ Engines**, choose Claude, and press **Sign in** beside your account under **Accounts**. Then send your message again.",
    ),
    p("If you installed the Claude command-line tool yourself, you can do the same in a terminal:"),
    code("claude auth login", "Terminal"),
    p(
      "If the terminal answers `command not found`, Realm is using the copy of Claude it came with, which isn't on your terminal's path. Sign in from Settings instead.",
    ),
    p(
      "An error saying Claude **could not authenticate**, though it reports being signed in, has the same fix. Its stored sign-in stopped working, and signing in again replaces it.",
    ),

    h2("An agent isn't installed"),
    p(
      "**Install** on the card runs the install command and shows what it says. You can also copy the command and run it yourself, then press **Check again**.",
    ),
    p(
      "**Settings ▸ Engines** shows every agent's state and the exact command to install or sign in to it. Realm checks an agent again when its last answer is more than 15 minutes old.",
    ),

    h2("Gemini or DeepSeek won't sign in"),
    p("They have no sign-in for Realm to run. Each takes an API key in its own configuration. Add the key there, then press **Check again**."),

    h2("It says a usage limit was reached"),
    p(
      "The limit belongs to your plan with the agent's provider, and it lifts when that plan's window resets. The prompter shows when that is, if the provider says.",
    ),
    p("You don't have to wait for it:"),
    ul(
      "If you've signed in to a second account for the same agent, press **Continue on** with that account's name under the message. Realm never switches accounts by itself.",
      "To add an account, open **Settings ▸ Engines**, choose the agent, and press **Add account** under **Accounts**.",
      "To have another agent take over when this happens, add one to **Hand over to** in **Settings ▸ Engines**.",
    ),

    h2("A connected app won't sign in"),
    p("On the **Connections** page, the app's row says what is wrong and has the button for it."),
    ul(
      "**Signed out:** Press **Sign in**.",
      "**Not signed in yet:** The sign-in was started and not completed. Press **Finish signing in**.",
      "**Can't reach …** Realm couldn't get an answer from the app's server. Press **Try again**. After several failures Realm waits a while before it tries on its own.",
    ),
    h3("It only accepts listed apps"),
    p(
      "Some services let in only the apps on their own list, and the message says **… only accepts listed apps for sign-in, so Realm can't sign in to it this way yet**. Trying again won't change that. Press **Use a token** and paste one from the service, if it offers them.",
    ),
    p(
      "Figma is one of these. Press **Use Figma desktop app** to connect through the Figma app on your Mac, which needs no sign-in. Figma has to be open with **Enable desktop MCP server** turned on in Dev Mode, and it takes a Dev or Full seat on a paid plan.",
    ),

    h2("Realm can't read my saved passwords"),
    ul(
      "**Realm needs Keychain access to read your saved passwords.** Press **Try again**, and allow it when macOS asks. macOS's Keychain didn't let Realm open the key that encrypts them. Nothing is wrong with the file and nothing was moved.",
      "**Realm couldn't read your saved passwords, so it kept the file aside at … and started fresh. Nothing was deleted.** Realm found `secrets.json` unreadable and moved it, unchanged, to a `secrets.unreadable-….json` beside it in `~/Realm`, rather than writing over it. **Show in Finder** goes to it. The notice is in **Settings ▸ Passwords** and stays until you dismiss it.",
    ),
    note("Keep the file Realm set aside. It's the only copy of those passwords in Realm."),
  ],
})
