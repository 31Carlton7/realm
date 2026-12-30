# Live checks

A live check boots the BUILT app on a scratch home and drives it over CDP. Run one from any worktree, with
whatever is uncommitted in it:

```sh
pnpm live icon-row
pnpm live icon-row web-loading
```

It installs, builds and runs, and builds again only when something the build reads has changed, so a second
try at a check takes seconds. One run goes at a time across every worktree, first come, first served. It
prints the rows that failed (`--verbose` prints them all) and the folder with the console and the captures.

A check gets an empty home folder and only the system's programs, Node and ffmpeg, as on a runner. So the app
finds none of your agents, and cannot start them on your accounts or your data. Settings of a check's own
(`LIVE_ONLY`, `LIVE_PARTS`) reach it; everything else in your shell stays out.

**Use this while you work, and GitHub's runners for the last run before a merge.** A run on GitHub waits for a
Mac, builds from nothing, and emails the person whose account started it when it fails. Exit code 75 means
this Mac had no room: no turn in 10 minutes (`--max-wait`), too little disk or too little memory. It prints
the command that runs the same checks on GitHub.

To share the turn with other heavy work, name the folder that work takes as its lock, once for the repo:
`git config realm.heavyLock <folder>`.

To run one without the queue, build first, then `node apps/desktop/scripts/<name>-live.mjs`. That is quiet
already. Nothing reaches the screen: no window, no Dock icon, no focus taken, no
sound, notification or dialog. And whatever the check started is reaped when it ends, including
the server that outlives a killed Electron. The window still paints and lays out, so screenshots
and measurements are real.

A check that is its own Electron main (`*-live.cjs`) runs through the same launcher:

```sh
node apps/desktop/scripts/lib/live-app.mjs apps/desktop/scripts/<name>-live.cjs
```

## On GitHub's runners

Name every Mac check you want in one run. The app is installed and built once, and the checks run in turn:

```sh
gh workflow run live-check.yml -f ref=<branch or sha> -f scripts=web-loading-live.mjs,icon-row-live.mjs,tab-drag-still-live.mjs
gh run download <run id>
```

- Batch for the Mac, where runs queue. On Linux a run each comes back sooner, and a batch uses about half
  the machine time.
- The list is split by where each check belongs, into at most one Linux job and one Mac job. GitHub runs
  five Mac jobs at once for everybody, so a run per check keeps other people's waiting.
- One that fails, or is still going after 12 minutes, does not stop the rest. The run's summary is a table
  of the checks, with each one's result and time.
- The captures come back as `live-batch-linux` and `live-batch-macos`, with a folder for each check.
- `-f script=<name>` runs one, and its artifact is `live-<name>`. Only a single check takes `-f parts=`.
- `-f os=linux` or `-f os=macos` puts the whole run on one of them.

A new check goes in the `script` options of `.github/workflows/live-check.yml`, and in `LINUX_CHECKS` there
once it passes the same rows on Linux as on a Mac, and fails on Linux when its behaviour breaks. To run it
before that is on main, add `--ref <branch>`: the list is read from the branch the workflow runs from.

## Writing one

Start Electron through `lib/live-app.mjs`, never by its binary path. `live-app.test.ts` fails a
script that does otherwise.

- `launchLiveApp({ name, env, inspect, rendererUrl })` does the whole boot: a scratch home, free
  ports, quiet mode, CDP to the page (`app.page`) and, with `inspect`, to main (`app.main`).
  `app.stop()` tears it all down.
- The app never gets the `REALM_HOME` the script inherited, which in an agent's shell is the owner's.
  `launchLiveApp` refuses the owner's `~/Realm` in `env`, and `spawnLiveElectron` swaps it for a
  scratch home and says so. A home the check seeded itself goes in `env.REALM_HOME`.
- The scripted agent stands in for Claude and Codex by default (`REALM_FAKE_STANDS_IN=claude,codex`), so
  both read as ready and setup's Continue never adds or signs in a real one. A check that points either at a
  stub CLI of its own (`REALM_CLAUDE_BIN`, `REALM_CODEX_BIN`) or names its own stand-ins gets none, and the
  walks in `lib/onboarding.mjs` refuse an agent step whose button says "Set up …" rather than press it.
- `spawnLiveElectron(args, options)` is a drop-in for `spawn(electronBin, args, options)`, for a
  script with its own wrapper.
- A `*-live.cjs` requires `./lib/quiet-electron.cjs` first. It constructs windows with
  `...QUIET_WINDOW_OPTIONS` last, then calls `show()`.

How quiet mode works, and what it records instead of showing (`quietWindowsLog`), is in
`src/main/quiet-windows.ts`. The parts a check notices:

- Windows sit above everything at alpha 1/255, and the mouse passes through them. Alpha 0 or a
  covered window gets no frames, and a browser pane in it never settles.
- The window main showed or focused last is key (`isFocused`, `isWindowKey`). The page is
  focus-emulated, so it doesn't dim itself.
- Secrets are sealed with the mock Keychain, because the real one asks for the login password
  when a binary it has not seen reads an item. A check of the Keychain itself sets
  `REALM_QUIET_KEYCHAIN=real` and names its own item (`profiles-live.mjs`).
- Hidden pages' timers are never throttled. A check of background throttling itself sets
  `REALM_QUIET_TIMERS=real`, so a throttled page ticks at about 1 Hz as it would in the real app
  (`pane-throttling-live.mjs`).
- The calendar is never read. The launcher points `REALM_MEETINGWATCH_BIN` at a stand-in that
  says access was never asked for, on the seen paths too. A check of the helper itself passes its
  own (`meeting-watch-live.mjs`).
- The machine is called "MacBook Pro" (`REALM_MACHINE_NAME`), because captures are posted and the
  real ComputerName names its owner. A check that wants another name passes its own.
- A script kills by port only with `reapPort`, which leaves alone any port that somebody held before
  the run took it. `spawnLiveElectron` takes the app's ports; take any other with `claimPorts`
  before starting what listens on it.
- `Page.captureScreenshot` is the DOM only. For a native pane, capture the view's own
  `webContents.capturePage()` through `app.main`.

## The checks that are seen

Some evidence only exists on the real screen. These opt out with `visible: "<why>"` (or
`frontApp: "<why>"`), which prints the reason when they run. They refuse to start until nobody has
touched the Mac for 5 minutes (`HIDIdleTime` from `ioreg`). `REALM_LIVE_SEEN_OK="<why it may>"` runs
one anyway, for a run the person asked to see.

| Check | Why |
| --- | --- |
| `real-screen-live.mjs` with `LIVE_FRONT=1` (`LIVE_ONLY=submenus`: just the menus whose rows open a submenu) | native material, menus, Quick Look and Share are captured with `screencapture` |
| `security-codes-live.mjs` with `LIVE_FRONT=1` | the code menu and the pane under it are native, captured with `screencapture` |
| `pane-material-live.mjs` | the sidebar material is composited by the window server |
| `about-links-live.mjs` | the About panel is a native NSPanel |
| `browser-pane-live.cjs` | check 6 samples the screen where the native view composites over the DOM |
| `power-audit.mjs` | it prices drawing the window on screen |
| `unlock-policy-live.mjs` | step 4 raises macOS's own device-owner prompt (its window is quiet) |

## The browser benchmark

`browser-bench-live.mjs` measures what the realm-browser tools cost an agent. It calls them through
a session's own gateway on the pages in `fixtures/browser-bench/`, as a model would. A change to the
snapshot, the acts or the tool descriptions reruns it and puts the numbers in its PR:

```sh
pnpm build
node apps/desktop/scripts/browser-bench-live.mjs
```

It prints a table that sets each number against `fixtures/browser-bench/baseline.json`, and writes
the full JSON to `$TMPDIR/realm-browser-bench.json` (`--out` puts it somewhere else). Each task is
run three times on a fresh load (`--runs`). Timings are the median of those runs. `--dump <dir>`
writes what every call of the first run returned, one file a call.

Tokens are `ceil(chars / 4)`, because no tokenizer is in the repo's dependencies, so compare chars.
Chars move a little between runs. A ref is the node's backendNodeId, and those grow as one pane
loads page after page, so the same catalog lists longer refs on its third load than on its first.
`[new]` marks depend on the snapshot before. Compare like with like: a full run against the
baseline. The read after an act passes `diff: true`; a build from before that option drops the
argument and answers with the whole list, so the same harness measures both.

When a change is meant to move the numbers, write a new baseline in the same PR:
`--out apps/desktop/scripts/fixtures/browser-bench/baseline.json`.
