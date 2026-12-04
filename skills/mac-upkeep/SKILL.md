---
name: mac-upkeep
description: Keep a Mac's disk and memory healthy so it never needs a restart to recover — survey where the space and RAM went, clear what regenerates on its own, ask before removing anything that holds work (worktrees, node_modules of active projects, simulators, runtimes), relieve memory by quitting or stopping the right thing instead of rebooting, and log each run so trends show. Use when the Mac is slow, beachballing, swapping, low on space, "Your disk is almost full" appears, the user asks whether to restart, asks what is using space or RAM, or on the weekly upkeep schedule.
---

# Mac upkeep

People restart a Mac when it bogs down. A restart does free memory, but on a
developer's Mac the usual cause is a **full disk**. macOS grows swap as files on the startup
disk, so with only a few GB free it can't page out. Memory pressure then rises,
apps beachball, and a restart only helps until the next build.

A typical case (a 24 GB, 460 GB SSD laptop): 3.4 GB free and 2 GB of swap. 74 GB was
in 52 git worktrees, 17 of them already merged and clean. 19 GB was idle
`node_modules`, 22 GB simulators, 13 GB device support, 19 GB Messages attachments,
11 GB Claude desktop VM bundles.

**Keep at least 40 GB free.** It is the cheapest fix for memory too.

**`du` overstates what a delete will free.** pnpm installs copy packages as APFS clones, and clones share disk blocks. Every
worktree's `node_modules` reads as about 2 GB, but most of those blocks are shared
with the other worktrees. In the case above, removing 11 worktrees that `du` put at 18 GB
freed about 2 GB. Quote savings from `df` before and after, never from `du`. Expect
worktree removal to pay off only once most worktrees are gone. The real space is in
the shared, one-off items: Preboot holding a staged macOS update, Messages, VM
bundles, simulators.

Related skills: `heavy-work` (how agents run builds, suites and simulators
without swamping the machine), `mac` (Finder trash and app control).

## Step 1: survey (read-only)

Run both from the `scripts/` folder beside this file, and in Realm call
`machine_status` too:

```bash
scripts/survey.sh [project-root ...]  # about a minute; deletes nothing
scripts/worktrees.sh <repo>           # per repo with many worktrees
```

`survey.sh` reports free disk, snapshots, memory pressure, swap, the heaviest
processes, regenerable caches, simulators (state, days since last use, size), device
support, runtimes, dependency and build folders idle 14+ days under the project roots
(by default the usual code folders and `~/Realm`) (`IDLE_DAYS=7` to
tighten), repos with linked worktrees, and big places that are never auto-cleared.

`worktrees.sh` labels every linked worktree, comparing against `origin/main` after a
fetch (a local `main` is often weeks stale):

| Verdict | Meaning | Safe to remove? |
|---|---|---|
| `landed` | Clean, and every commit is already in origin/main (by patch, so squash merges count) | Yes, unless it's in use (see below) |
| `pushed` | Clean, commits are on a remote but not in main yet | Its files, yes; the branch stays on the remote. Ask. |
| `unpushed:N` | N commits exist only on this Mac | **No.** Push first, or ask. |
| `dirty` | Uncommitted changes | **No.** Never. |
| `prunable` | Folder already gone | `git worktree prune` |

**In use** means it was modified in the last 48 hours, or a process has its working
directory there: `lsof -d cwd 2>/dev/null | grep -F <path>`. Agents in Realm
work inside these, so leave any worktree touched today alone, even a `landed` one.

## Step 2: reclaim disk in three tiers

### Tier A: regenerates itself, no need to ask

These rebuild on demand and hold nothing authored. Clear them, then report what
came back:

| What | Command |
|---|---|
| Xcode DerivedData | `rm -rf ~/Library/Developer/Xcode/DerivedData/*` (only when no `xcodebuild` is running: `pgrep -x xcodebuild`) |
| Unavailable simulators | `xcrun simctl delete unavailable` |
| npm cache | `npm cache clean --force` |
| pnpm store | `pnpm store prune` (only drops packages no project references) |
| Homebrew | `brew cleanup --prune=all` |
| SwiftPM cache | `rm -rf ~/Library/Caches/org.swift.swiftpm` |
| pip | `pip3 cache purge` |
| App updater caches | `rm -rf ~/Library/Caches/*-updater ~/Library/Caches/*ShipIt*` |

### Tier B: ask first, with a list and the sizes

Show the user one table of the candidates and the total, then act on what they approve:

- **`landed` worktrees not in use.** Use `git -C <repo> worktree remove <path>`,
  never `rm -rf`, so git's bookkeeping stays right. Then run `git -C <repo> worktree
  prune`. Delete the local branch only if it's fully in origin/main
  (`git branch -d`, never `-D`).
- **`node_modules`, `.next`, `.build`, `Pods` and `target` in projects idle 14+ days.**
  They come back with one install. Never touch them in a worktree that's in use.
- **Simulator devices unused for 30+ days.** `xcrun simctl delete <udid>`. Never one
  that is Booted.
- **Simulator runtimes** for an iOS version no current project targets: `xcrun simctl
  runtime delete <id>`. Check each project's deployment target first.
- **Device support** for iOS versions their devices no longer run:
  `~/Library/Developer/Xcode/iOS DeviceSupport/<version>`. Keep the newest. Xcode
  rebuilds it the next time that phone is plugged in.
- **Claude desktop `vm_bundles`.** This is the VM image for the desktop app's local
  agent mode. Expect a large download the next time that mode starts. Only remove it
  while Claude desktop is quit.
- **Trash.** Ask before emptying it, since it may hold something they meant to keep.

User files (Desktop, Documents, Downloads, footage) go to the Trash, never `rm`. The
`mac` CLI's Finder trash does this.

### Tier C: never delete; recommend the setting instead

- **Messages (19 GB):** System Settings ▸ Messages ▸ Keep messages: 1 Year, or review
  big attachments in System Settings ▸ General ▸ Storage ▸ Messages. The user chooses.
- **Mail:** Mail ▸ Settings ▸ Accounts ▸ Download Attachments: Recent.
- **Photos:** Optimize Mac Storage in Photos ▸ Settings ▸ iCloud.
- **Local Time Machine and update snapshots:** macOS deletes these itself when space
  runs low. Don't `tmutil deletelocalsnapshots` unless the user asks.
- System folders, anything that needs `sudo`, and anything in another user's home.

## Step 3: relieve memory without a restart

First make sure disk isn't the cause. If there's under 20 GB free, do Step 2 first;
nothing else will stick.

Then read the heaviest processes from the survey or `machine_status`. Read footprint
(Activity Monitor's Memory column, or `top -o mem`), not RSS. For each heavy item:

| Culprit | What to do |
|---|---|
| A booted simulator nobody is using | Shut it down. In Realm use Settings ▸ RAM, or `xcrun simctl shutdown <udid>`, but only for one the user confirms is idle (see `heavy-work` rule 2) |
| Chrome (often 3+ GB across helpers) | Suggest closing tab groups or turning on Memory Saver. Ask before quitting it |
| Electron apps idling large (Notion Calendar, Discord, Cursor, Slack) | Offer to quit and reopen just that app (`mac` CLI or `osascript -e 'quit app "Notion Calendar"'`). Ask first; never force-quit an app with unsaved work |
| Background services nobody is using (`mysqld` and other `brew services`) | `brew services list`, then offer `brew services stop <name>` |
| Orphaned node, vitest or test processes (parent PID 1) | Kill only ones you can attribute to agent work (`heavy-work` rule 4); report the rest |
| Many Realm engines or browser panes | Name them from `machine_status`; Realm stops idle engines itself. Close panes the user is done with |

Never kill a process you can't name, and never use `sudo purge`. It only drops the
file cache, which macOS refills, so it makes things feel slower afterwards.

### When a restart actually helps

Recommend one only when one of these holds after Steps 2 and 3:

- Swap is still over 8 GB with the heavy apps quit.
- `WindowServer` is over 3 GB, or `kernel_task` stays busy on CPU.
- A macOS update is pending (`softwareupdate -l`). A staged update also sits in the
  Preboot volume (19 GB in the case above; see `diskutil apfs list`), and installing it
  frees that space.
- Spotlight (`mds_stores`) or `photoanalysisd` has pegged a core for over an hour.

Say which one it was.

## Step 4: log the run

Append one line per run to `~/Library/Logs/mac-upkeep/log.csv` (create the
file with this header if it's missing):

```
date,free_gb_before,free_gb_after,swap_gb,pressure,uptime_days,reclaimed_gb,notes
```

Then tell the user in a few lines what changed:
- free space before and after
- the swap figure
- what was cleared, by tier
- what's waiting on their yes
- whether a restart is warranted, and why

If free space keeps falling week over week, name what's growing.

## Scheduled runs

A scheduled run starts fresh and can't ask anything, so it does only Step 1, Tier A
and Step 4. It writes the Tier B candidates to
`~/Library/Logs/mac-upkeep/<date>.md` for the user to approve in a later
session. If free space is under 25 GB or swap is over 6 GB, it says so at the top of
that report.
