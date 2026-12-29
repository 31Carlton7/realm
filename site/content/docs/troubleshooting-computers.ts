import { careful, code, h2, h3, p, page, steps, ul } from "@/lib/docs-blocks"

export default page({
  slug: "troubleshooting-computers",
  title: "Linux and cloud computers",
  summary: "What to do when a Linux computer or a Google Cloud machine won't connect, won't finish setting up, has stopped, or may still be billing.",
  body: [
    h2("Realm can't connect to my Linux computer"),
    p("Try the same address with `ssh` in a terminal. Realm reads your SSH config and uses the keys you already have to get in the first time, so if `ssh` can't connect, Realm can't either. Then press **Check again**."),
    ul(
      "**None of your SSH keys worked on …**: Add your key to ssh-agent or to `~/.ssh/config`.",
      "**… did not answer on port 22.** The computer is off, the address is wrong, or a firewall is in the way.",
      "**Connect to … once with ssh, so its host key is in your known_hosts, then check again.** Do that in a terminal, and accept the key if it's the one you expect.",
      "**No hosts in ~/.ssh/config:** Type the address yourself, as `user@host`.",
    ),
    h3("First time Realm sees it"),
    p("Realm shows the computer's host key before it logs in. Compare it with the one the computer reports, and press **Trust** if they match."),

    h2("It says this computer's identity changed"),
    p("Stop and find out why first. The computer is showing a different host key from the one you trusted. That happens after a reinstall, and it also happens when something else is answering at that address."),
    p("If it's your own Linux computer and you know why the key changed:"),
    steps(
      "In a terminal, connect with `ssh` and settle the new key there.",
      "In **Settings ▸ Devices**, remove the computer from Realm. The computer and its files stay, and so do the sessions that ran there, to read.",
      "Add it again, and check the new key before you press **Trust**.",
    ),
    careful("Don't do this with a Google Cloud computer. Removing one deletes the machine and every file on its disk."),

    h2("Setup stopped partway"),
    p("Fix what the message names, then press **Try again from** that step. It doesn't start over. **Show the log** has the full output, and **Retry setup** in **Settings ▸ Devices** picks it up later."),
    ul(
      "**The computer refused Realm's login:** Check that Realm's key is in `~/.ssh/authorized_keys` there.",
      "**This Linux uses musl, and Realm needs glibc:** Use Debian, Ubuntu or another glibc Linux. Alpine won't work.",
      "**This Linux has no systemd, which Realm runs as a service under:** Realm needs a Linux that runs systemd.",
      "**The computer started but SSH does not answer.** Check that the firewall allows port 22.",
      "**This Google Cloud project requires OS Login, which Realm cannot use yet.** Pick another project, or ask its admin to allow metadata SSH keys.",
    ),
    p("Two have a command to run on that computer. For **Realm needs git and ca-certificates**, on Debian or Ubuntu:"),
    code("sudo apt install git ca-certificates", "Terminal, on that computer"),
    p("For **Linger is off, so Realm would stop when you log out there**:"),
    code('sudo loginctl enable-linger "$USER"', "Terminal, on that computer"),

    h2("My computer is stopped"),
    p("Press **Start** under the prompter. Realm never starts a computer because you sent a message, since starting it starts the billing again."),
    p(
      "A Google Cloud computer stops itself after 30 minutes with no turn running or waiting on you, and no terminal busy. To change that, open **Settings ▸ Devices**, press **Edit** and set **Stop when idle** to anything from 15 minutes to 4 hours, or off. A Linux computer you already had is never stopped by Realm.",
    ),

    h2("My message says Waiting to send"),
    p(
      "Realm is holding it until the computer can be reached, and then sends it. If the computer is stopped, press **Start**. If it's your own, check that it's on and online. If you remove the computer, held messages aren't sent anywhere else, and the session says so.",
    ),

    h2("Realm there is older than on my Mac"),
    p("Open **Settings ▸ Devices**, press **Edit** on the computer, and press **Update Realm on it**. If it says **The update was rolled back**, the computer is on the version it had, and you can try again. **Show the log** says what went wrong."),

    h2("Something may still be billing"),
    p("Look at it on Google Cloud's own page. **See it on Google Cloud** in **Settings ▸ Devices** goes there. These are the rows to look for:"),
    ul(
      "**Removing may not have finished:** Press **Try Remove again**, then check on Google Cloud that the machine is gone.",
      "**May have been made:** Creating the machine failed, and Realm couldn't tell whether Google Cloud made it anyway. Check there before you remove the row.",
      "**Not set up:** The machine exists but Realm never finished on it. Press **Stop** if you're leaving it for later, or **Remove** to delete it.",
      "**Made by Realm, not in this list:** These are machines and disks Realm made and lost track of, or that outlived their machine. Realm won't delete them for you. Remove them on Google Cloud's page.",
    ),

    h2("An agent there can't schedule work"),
    p("Ask for it in a session on your Mac instead. An agent on another computer can't schedule tasks or add teammates, because what it started wouldn't show in your Realm."),
  ],
})
