---
name: ios-hot-reload
description: Hot reload Swift into an iOS app running in the simulator — save a file and see the change in about a second instead of rebuilding. Covers when a change can be reloaded and when it needs a rebuild, the save-then-wait loop that says whether a save landed, and wiring an Xcode project for it once (Debug only). Use when iterating on SwiftUI or UIKit code in a simulator through Realm's simulator pane, or when asked to speed up the edit-build-check loop on an iOS app.
---

# Hot reload in the simulator

A one-line SwiftUI edit costs a full `xcodebuild`, install and launch to check: close to a minute on
a real app. With hot reload the app keeps running, the saved file is recompiled on its own and its new
code is swapped into the process, and the screen redraws. That is about a second a save.

It works by [InjectionLite](https://github.com/johnno1962/InjectionLite), John Holdsworth's MIT
package, loaded into the app at launch with `DYLD_INSERT_LIBRARIES` rather than linked into it, so
nothing ships in a Release build. The approach, and the reload-or-rebuild rule below, are
[aswincode's](https://x.com/aswincode/status/2128239979050696812). Simulator only: a real iPhone will
not load a library this way.

This skill goes with `ios-simulator`: open the device and drive it with the `realm-simulator` tools as
that skill says. Everything here is about getting a change onto the screen faster.

## Reload or rebuild: decide before you save

Hot reload replaces what functions **do**. It cannot change what a type **is**, because the running
app has already laid out its memory and tables for the old shape.

**Reload** when you change what code does:
- a SwiftUI `body`, a modifier, a colour, padding, a string, a font;
- the inside of a function, a method, a computed property, a closure;
- a new private helper function or a new view type in the file.

**Rebuild** when you change what something is:
- a stored property added, removed or retyped (`@State`, `@Observable` fields, struct fields);
- an enum case added or removed;
- a signature: parameters, return type, `async`/`throws`, access level that another file relies on;
- generics, protocol requirements, conformances;
- assets, `Info.plist`, entitlements, `Package.swift`, the project file, a new file in the target.

Decide **before** you save. A rebuild-class change that is saved and "reloaded" can crash the app or
leave it drawing nonsense, and then you are debugging the tool instead of the app. If a change mixes
both, make it a rebuild. If you are unsure, it is a rebuild.

## The loop: save, then wait

With the app launched as in *Wire an app once*:

1. Save the file.
2. Run the wait step for that file:

   ```sh
   python3 -I ~/Realm/skills/ios-hot-reload/wait.py "$EVENTS" path/to/Changed.swift
   ```

   - **exit 0** `reloaded Changed.swift in 840 ms`: the new code is in the app.
   - **exit 1** prints the compiler's `file:line:col: error:` lines; fix them and save again. A line
     starting `rebuild:` means this change cannot be reloaded: build and launch again.
   - **exit 2**: nothing happened for that file within 30 s. The app is not running with the
     library, or the file is outside `INJECTION_DIRECTORIES`.

   It only counts reloads that began after the file was saved, so run it straight after the save.
3. Check the screen as `ios-simulator` says: `simulator_elements` to know, `simulator_screenshot` to
   see. A reload redraws the whole window, so read the elements again rather than trusting an old list.

Exit 0 means the code was swapped in, not that it is right. Always look.

The first save after a launch is slower: InjectionLite reads the build log to learn how to compile
the file. Wait a few seconds after `ready` appears in the events file before the first save. Later
saves take a second or a few, depending on the file and how busy the Mac is.

## Wire an app once

Each step is Debug-only. Do them once per project, then build and launch as normal.

### 1. Build settings, Debug configuration only

On the app target (and any framework target you will edit):

- **Other Linker Flags**: `-Xlinker` and `-interposable`, as two entries. Without it a reload
  compiles and loads, and replaces nothing.
- **`EMIT_FRONTEND_COMMAND_LINES = YES`**. Since Xcode 16.3 the build log leaves out the compile
  commands unless asked, and InjectionLite reads them from there.

In XcodeGen's `project.yml`:

```yaml
targets:
  MyApp:
    settings:
      configs:
        Debug:
          OTHER_LDFLAGS: ["$(inherited)", "-Xlinker", "-interposable"]
          EMIT_FRONTEND_COMMAND_LINES: YES
```

Never put these in the base settings or Release.

### 2. The refresh hook

SwiftUI only calls a `body` again when something it reads changes, so after a reload nothing redraws
by itself. InjectionLite posts `INJECTION_BUNDLE_NOTIFICATION` after each one; give the root view a
new identity when it does. A file wrapped in `#if DEBUG`:

```swift
#if DEBUG
import SwiftUI

@MainActor @Observable
final class HotReload {
    static let shared = HotReload()
    private(set) var generation = 0

    private init() {
        _ = NotificationCenter.default.addObserver(forName: Notification.Name("INJECTION_BUNDLE_NOTIFICATION"), object: nil, queue: .main) { _ in
            MainActor.assumeIsolated { HotReload.shared.generation += 1 }
        }
    }
}

struct HotReloadRoot: ViewModifier {
    func body(content: Content) -> some View {
        content.id(HotReload.shared.generation)
    }
}
#endif
```

and on the root view:

```swift
WindowGroup {
    RootView()
        #if DEBUG
        .modifier(HotReloadRoot())
        #endif
}
```

A new identity resets view state below it (a pushed screen goes back to the root); models held
outside the views stay. Nothing happens unless the library is loaded, so it costs nothing otherwise.
For a UIKit screen, an `@objc func injected()` method on the view controller is called on each reload:
redraw from there.

### 3. The library

```sh
DYLIB=$(~/Realm/skills/ios-hot-reload/build-dylib.sh)
```

It builds InjectionLite (pinned in `dylib/Package.swift`) and this skill's shim into one simulator
library, once, under `~/Library/Caches/realm-hot-reload/`, and prints its path. The first run fetches
the package from GitHub and takes a minute or two. The shim passes the app's output through untouched
and writes one JSON line per save to the file named by `HOT_RELOAD_EVENTS`; `wait.py` reads that file.

Never copy the library into the app's repo or bundle, and never add InjectionLite to the project as a
package. Loading it at launch is what keeps it out of every build you ship.

### 4. Build once, launch with the library

Build Debug for the simulator with a derived-data path you know, install it, then launch it with the
new `env` and `args` of `simulator_launch`:

```sh
xcodebuild -scheme MyApp -configuration Debug -destination "id=$UDID" -derivedDataPath "$DD" build
```

```
simulator_install  { simulatorId, path: "$DD/Build/Products/Debug-iphonesimulator/MyApp.app" }
simulator_launch   {
  simulatorId, bundleId: "com.example.MyApp",
  env: {
    "DYLD_INSERT_LIBRARIES": "<$DYLIB>",
    "HOT_RELOAD_EVENTS": "<$EVENTS, e.g. ~/Library/Caches/realm-hot-reload/MyApp.jsonl, as an absolute path>",
    "INJECTION_DIRECTORIES": "<the repo's absolute path>,<the folder $EVENTS is in>"
  },
  args: ["-HotReloadingBuildLogsDir", "<$DD>/Logs/Build/latest"]
}
```

- `INJECTION_DIRECTORIES` is where saves are watched. Without it InjectionLite watches the whole home
  folder. Put the events file's folder in it too: InjectionLite spends the first change it sees
  restarting its watcher, and the shim's `ready` line is then that change rather than your first save.
- The `-HotReloadingBuildLogsDir` argument points InjectionLite at this build's logs (any name inside
  `Logs/Build/` works). Without it, it waits to see a build log being written after launch.
- Every value is an absolute path: the app's own `HOME` is its simulator container, not yours.
- The launch card names the variables it sets; `DYLD_INSERT_LIBRARIES` loads code into the app, and
  the user is asked about it the first time.

After a rebuild, install and launch again with the same `env` and `args`.

## When it goes wrong

- **exit 2 on the first save**: is the app still running? A crash on launch takes the library with
  it. Launch again and save again. Confirm the file is under `INJECTION_DIRECTORIES`.
- **`not reloaded: nothing was replaced`**: `-Xlinker -interposable` is missing from the Debug link.
- **`rebuild: no build log knows how to compile this file`**: build with `xcodebuild` after adding
  `EMIT_FRONTEND_COMMAND_LINES`, and check the `-HotReloadingBuildLogsDir` path is that build's.
- **`rebuild: a type's size changed`**: a stored property changed. Rebuild and relaunch, as the rule
  says.
- **Reloaded but the screen did not change**: the refresh hook is missing, or the edited view is not
  under the root it is on.
- The app's own output still goes where it went; `HOT_RELOAD_EVENTS` only adds a file.

## Credits

[InjectionLite](https://github.com/johnno1962/InjectionLite) and the InjectionIII work it comes from
are John Holdsworth's (MIT). Loading it with `SIMCTL_CHILD_DYLD_INSERT_LIBRARIES`, the event shim and
the reload-or-rebuild rule follow [aswincode's post](https://x.com/aswincode/status/2128239979050696812).
