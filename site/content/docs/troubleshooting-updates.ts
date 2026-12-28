import { code, h2, note, p, page, steps, ul } from "@/lib/docs-blocks"

export default page({
  slug: "troubleshooting-updates",
  title: "Updates and installing",
  summary: "What to do when an update won't install, Realm is still running the old version, or a build won't open, on a Mac, Linux or Windows.",
  body: [
    h2("Restart to update does nothing"),
    p("Realm waits up to a minute for macOS's installer, so give it that long first. If Realm is still on the old version:"),
    steps(
      "Choose **Quit Realm & stop agents** from Realm's icon in the menu bar. Closing the window or pressing [[⌘Q]] usually leaves Realm running there.",
      "Open Realm again. If **Settings ▸ General** still offers **Restart to update**, press it.",
      "If it still doesn't install, download the new version from [realm.computer](/) and put it in Applications in place of the old one. Your sessions and settings live in `~/Realm`, so they stay.",
    ),
    p(
      "A dialog titled **Realm couldn't install the update** means the same thing: macOS's installer didn't take the update. The steps above are the fix for that too.",
    ),

    h2("It says the agent server is the previous version"),
    p(
      "**Realm was updated, but the agent server running is the previous version.** Press **Quit & stop agents**, then open Realm again to finish the update.",
    ),
    p(
      "You see this after choosing **Keep working**. When a new version opens while an older server is still busy with a session or a task, Realm may ask **Realm was updated. Restart the agent server?** **Restart now** moves everything to the new version. **Keep working** leaves the old server running until you restart it.",
    ),

    h2("Will an update stop my agents?"),
    p(
      "Yes, for a moment. **Restart and update** stops working sessions, and they pick up where they left off once Realm is back. Terminals come back with what they had printed. If now is a bad time, press **Later**.",
    ),
    p(
      "With **Install updates automatically** on in **Settings ▸ General**, a downloaded update installs the next time you quit Realm with nothing working.",
    ),

    h2("Realm is still running after I quit"),
    p(
      "Closing the window or pressing [[⌘Q]] leaves your agents working, with Realm in the menu bar. To stop everything, choose **Quit Realm & stop agents** from that menu. It asks first if a session is still working. **Stop all agents** stops the agents and leaves Realm in the menu bar.",
    ),

    h2("The update check fails"),
    p("**Update check failed** is followed by the reason. Check your internet connection, then press **Check for updates** in **Settings ▸ General**."),
    p("If it says a new version is available but **Its download did not finish**, press the **Download** button beside it to try again."),

    h2("Installing on Linux or Windows"),
    p("The Linux (AppImage and .deb) and Windows builds of Realm are previews."),
    ul(
      "Windows SmartScreen warns the first time you run it, because the previews are unsigned. Choose **More info**, then **Run anyway**.",
      "They don't update themselves. Install a new version from the releases page.",
      "Features that exist only on a Mac, such as computer use, Laya, simulators, the Dock icon and window translucency, aren't shown there.",
      "Ctrl takes the place of [[⌘]] in every shortcut, and the Super or Windows key takes the place of [[⌃]].",
    ),

    h2("macOS says my own build is damaged"),
    p("Clear the quarantine macOS put on it:"),
    code("xattr -cr /Applications/Realm.app", "Terminal"),
    p(
      "This is only for a copy of Realm you built from source without signing it, which is quarantined when it's copied to another Mac. Open it the first time with right-click ▸ Open.",
    ),
    note("Releases are signed and notarized, so they open normally. If a copy you downloaded from realm.computer says it's damaged, download it again rather than running this."),
  ],
})
