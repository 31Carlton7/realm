import { h2, h3, p, page, ul } from "@/lib/docs-blocks"

export default page({
  slug: "troubleshooting-browser-and-devices",
  title: "Browser, files and phone",
  summary: "What to do when a saved sign-in isn't filled, a download stops, a file won't open, a simulator won't connect, or your iPhone can't find your Mac.",
  body: [
    h2("An agent won't fill my saved sign-in"),
    p(
      "Sign in yourself in the pane, and the agent carries on from there. To let it fill the sign-in next time, save one for that exact site in **Settings ▸ Passwords**.",
    ),
    p(
      "Realm fills a saved sign-in only on the site it was saved for. The one exception is a known sign-in provider, such as Microsoft, Google, Apple or Okta, and only when the site itself sent the pane there. Anywhere else it refuses without asking you, so a look-alike page can't collect a password.",
    ),
    p("Saved passwords and passkeys fill in the pane, not in a popup window."),

    h2("A download was stopped"),
    p(
      "Press **Save** on the line that says **Blocked a download**, or find the file later under **More ▸ Downloads** in that pane. A download that isn't part of an action you allowed is stopped until you say so.",
    ),

    h2("I can't attach a file"),
    p("Each attachment can be up to 20 MB. A larger one is refused with its size. If the file is already in the space's folder, you don't need to attach it: name it in your message and the agent can open it."),

    h2("A file won't open"),
    ul(
      "**… is too large to show here.** Documents opens files up to 2 MB, and notebooks up to 64 MB. Open a bigger one in another app.",
      "**… is password-protected. Realm can't open it.** This is about a PDF. **Open in Preview** opens it where you can type the password.",
      "**… is no longer on disk.** The file was moved, renamed or deleted after Realm listed it.",
      "**… is not text, so the pane cannot show it.** Open it in the app that made it.",
    ),
    p("A file an agent wrote outside the space, such as in `/tmp`, opens read-only."),
    p("If a PDF full of formulas freezes the window, update Realm. That was fixed in 3.0.6."),

    h2("The simulator won't start"),
    ul(
      "**No simulators here:** Install Xcode for iOS, or Android Studio for Android.",
      "**No devices installed:** Add an iOS version in Xcode ▸ Settings ▸ Components.",
      "**The simulator did not start:** Read the reason under it, then press **Try again**.",
      "**Realm shut this simulator down after …** It sat unused, so Realm gave back its memory. Choose it to boot it again. **Settings ▸ RAM** has how long Realm waits.",
    ),
    p(
      "If the picture shows but the pane stays on **Connecting the keyboard and touch…**, check your version. Realm 2.25.0 could get stuck there, and 2.25.1 fixed it.",
    ),

    h2("My real iPhone won't show in the pane"),
    p("Plug it in and unlock it. The first time, Realm installs a small test runner on the phone, which takes a minute or two. If it stops, the pane names the setting to change:"),
    ul(
      "**Developer Mode is off on the phone.** Turn it on in Settings ▸ Privacy & Security ▸ Developer Mode.",
      "**The phone does not allow UI automation.** Turn on Settings ▸ Developer ▸ Enable UI Automation.",
      "**The phone has not trusted your developer certificate.** Trust it in Settings ▸ General ▸ VPN & Device Management.",
    ),
    p(
      "**Screenshots, not live video.** Press **Show live**, and allow the camera when macOS asks. macOS treats a connected iPhone's screen as a camera. Realm never turns on your Mac's own.",
    ),

    h2("My iPhone won't pair"),
    ul(
      "**This code has expired.** A code is good for five minutes. Press **Show a new code** and scan that one.",
      "**Nobody confirmed on your Mac in time.** After you scan, your Mac asks whether to pair. Press **Pair** there.",
      "**Realm is not allowed to use the camera.** Allow it in the iPhone's Settings, or paste the link instead.",
      "**Can't reach the relay, so a phone can't pair yet.** Your Mac has no way to the relay that joins the two. Check its internet connection.",
      "**Realm Mobile unlocks once Realm's window has been open since the agent server started.** Open Realm's window on the Mac.",
    ),

    h2("My iPhone can't find my Mac"),
    p("Check that the Mac is awake and Realm is open on it, then press **Reconnect** on the phone. What the phone says narrows it down:"),
    h3("Mac asleep"),
    p("Wake the Mac. To keep it from happening while agents work, turn on **Settings ▸ General ▸ Keep the Mac awake while agents work**."),
    h3("The Mac is not answering"),
    p("Realm is probably closed on the Mac. It can stay in the menu bar with no window, but it has to be running."),
    h3("Can't reach the relay"),
    p("This one is about the iPhone's own connection. Realm keeps trying while you sort it out."),
    p("If the phone offers **Pair again**, its pairing no longer works. Make a new code in **Settings ▸ Devices** on the Mac and scan it."),
  ],
})
