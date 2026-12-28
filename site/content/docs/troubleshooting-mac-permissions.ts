import { h2, p, page, steps, ul } from "@/lib/docs-blocks"

export default page({
  slug: "troubleshooting-mac-permissions",
  title: "Mac permissions",
  summary: "What to do when computer use, Calendar, Contacts, the microphone or another macOS permission isn't working for Realm.",
  body: [
    h2("Computer use isn't working"),
    p("If an agent can't drive an app, the prompter says so and offers **Allow in System Settings**. Press it, and switch Realm on in the list that opens."),
    p("Then check **Settings ▸ Computer use**:"),
    ul(
      "**Accessibility** has to read **Granted**. On macOS 27 its page in System Settings is called Device Control and Data Access.",
      "**Screen Recording** lets agents see an app's window as well as its controls. macOS lists it as Screen & System Audio Recording.",
      "The space you're in has to be switched on under **Spaces**. Every space starts off.",
    ),
    p("Realm, System Settings, password prompts and terminals can never be driven, whatever you allow."),

    h2("System Settings says Realm is on, but Realm says it isn't"),
    p("In **Settings ▸ Computer use**, press **Repair**. If the row doesn't show it, press **Already on?**, which does the same."),
    p(
      "Repair clears Realm's old entry, asks macOS again and opens System Settings. Switch Realm on there once more. This can happen after an update, when macOS stops honouring the permission it gave the version before, and the row reads **Not honoured**.",
    ),
    p("A copy of Realm you built without signing it loses these permissions every time you replace it."),

    h2("An agent can't see my calendar, reminders or contacts"),
    p("Open **Settings ▸ Permissions** and find the app's row. What it says tells you what to do:"),
    ul(
      "**Not asked yet:** Press **Ask macOS**, and allow it in the dialog macOS shows.",
      "**Refused:** macOS won't ask a second time. Press **Open System Settings** and switch Realm on.",
      "**Add-only:** Realm can add to the app but not read from it, so lookups come back empty. Press **Open System Settings** and give it full access.",
    ),
    p("**Ask for all** goes through everything macOS hasn't been asked about, one dialog at a time. The rows for controlling apps such as Mail, Messages and Notes are on the same page."),
    p(
      "Before 2.17.1, macOS refused Calendar, Reminders and Contacts without ever showing its dialog. If you're on an older version, update first.",
    ),

    h2("Dictation can't hear me"),
    ul(
      "**Realm is not allowed to use the microphone.** Turn Realm on in System Settings ▸ Privacy & Security ▸ Microphone.",
      "**This Mac has no speech recognition for its language.** Dictation uses macOS's own speech recognition, and it has none for the language your Mac is set to.",
      "If it starts but hears nothing, check which one is chosen under **Microphone** in **Settings ▸ Dictation**.",
    ),

    h2("The meeting assistant hears only me"),
    p(
      "**Them is off: Realm needs System Audio Recording.** Press **Open System Settings** beside that line and switch Realm on under Screen & System Audio Recording.",
    ),

    h2("Allow everything before you leave it working"),
    p("An agent stalls if macOS asks a question while you're away. To get the questions over with:"),
    steps(
      "In **Settings ▸ Permissions**, press **Ask for all** and answer each dialog.",
      "In **Settings ▸ Computer use**, check that Accessibility reads **Granted** and the space is on.",
    ),
  ],
})
