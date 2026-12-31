/// <reference types="vite/client" />
interface ScrollPhaseMessage { phase: string; momentum: string; dx: number; dy: number; ts: number }
/** Mirrors PickedFile in the preload: `size` and `name` are for the prompter's own checks; only
 *  `path` and `mime` ever reach `sessions.send`. */
interface PickedFile { path: string; mime: string; name: string; size: number }
interface Window {
  realm: {
    port: number; home: string;
    /** The RPC token from the preload, sent as the `realm.<token>` subprotocol on every dial. */
    token: string;
    /** The profile this window was opened for (Plan 27 Phase 2: a window per profile), or undefined for
     *  the first window, which shows whichever profile its saved space is in. Boot lands in it. */
    profileId?: string;
    /** The space this window was opened for, or undefined. Boot lands on it. */
    spaceId?: string;
    landSpaceId?: string;
    /** "quick-chat" in the quick chat panel's page; undefined in a Realm window. */
    surface?: string;
    /** The opening's layer and the window it hands over to (opening/types.ts). */
    opening?: import("./opening/types").OpeningBridge;
    /** The session a session window holds alone, and its space; undefined in every other window. */
    sessionWindow?: { sessionId: string; spaceId: string | null };
    /** The quick chat panel's meeting assistant: the menu bar's red mark while it listens, and the
     *  mark's Stop. Answered for the panel's own page only. */
    meetingAssistant?: {
      setListening(on: boolean): void;
      onStop(cb: () => void): () => void;
      /** The assistant's chords, pressed in any app. */
      onKey?(cb: (action: import("@realm/contracts").AssistantPageAction) => void): () => void;
      keysReady?(): void;
      setShown?(on: boolean): void;
    };
    /** The quick chat panel and its system-wide shortcut (main/quick-chat-panel.ts). Optional like
     *  every bridge: jsdom has none. */
    quickChatPanel?: {
      hide(): void;
      fit(height: number): void;
      shapes(payload: { shapes: { x: number; y: number; width: number; height: number; radius: number; squircle?: boolean; alpha?: number }[]; width: number; height: number }): void;
      opening(): Promise<boolean>;
      blurDismisses?(): Promise<boolean>;
      onShown(cb: () => void): () => void;
      onHidden?(cb: () => void): () => void;
      shortcut(): Promise<import("@realm/contracts").QuickChatShortcutState>;
      setShortcut(chord: string | null): Promise<import("@realm/contracts").QuickChatShortcutState>;
      setHideFromSharing(on: boolean): void;
      openInRealm(target: { sessionId: string; spaceId: string }): void;
      openDocument(target: { spaceId: string; path: string }): void;
      chatChanged(): void;
      onChatChanged(cb: () => void): () => void;
    };
    /** Realm's windows (main/window-registry.ts). Optional like every bridge: jsdom has none. */
    windows?: {
      openProfile(profileId: string): Promise<void>;
      focusProfile(profileId: string): Promise<boolean>;
      setProfile(profileId: string | null): void;
      openSpace(spaceId: string): Promise<void>;
      focusSpace(spaceId: string, sessionId?: string, by?: "agent"): Promise<boolean>;
      setSpace(spaceId: string | null): void;
      newWindow(): Promise<boolean>;
      /** First run's sign-in finished in the browser: this window comes forward if Realm is not in front. */
      raiseAfterSignIn?(): Promise<boolean>;
      openSession?(sessionId: string, spaceId: string): Promise<boolean>;
      focusSession?(sessionId: string): Promise<boolean>;
      returnSession?(sessionId: string): Promise<void>;
      sessionWindows?(): Promise<string[]>;
      onSessionWindows?(cb: (sessionIds: string[]) => void): () => void;
      setSessionTitle?(title: string): void;
      /** Once booted, at the next frame: the quick chat panel made ahead waits for it. */
      drawn(): void;
      /** Once booted: the agents' panes this window was opened for, told before it could hear them. */
      unheardPanes?(): Promise<{ spaceId: string; itemId: string; openedBy: string }[]>;
      /** Main is unloading this window for having gone unlooked-at: `save` runs before it goes. */
      onUnload?(save: () => Promise<string | null>, abort: () => void): () => void;
    };
    /** The window's page zoom, 1 at 100% (`webFrame.getZoomFactor`). Optional like every other
     *  bridge: jsdom has none, and a renderer without it reads as 100%, which is what the app
     *  assumed before anything asked. */
    zoomFactor?(): number;
    /** A press in a browser pane's page, which the window's page never hears. Optional: jsdom has none. */
    onPagePressed?(cb: () => void): () => void;
    /** A session picked from the menu-bar item while the window was closed. */
    onOpenSession(cb: (target: { sessionId: string; spaceId: string | null }) => void): () => void;
    /** A space's file asked for from the quick chat panel. */
    onOpenDocument?(cb: (target: { spaceId: string; path: string }) => void): () => void;
    /** Quit Realm and stop every agent. Confirms in main when anything is working. */
    quitAndStopAgents(): Promise<void>;
    /** The agent server's health, as main sees it. Replayed on every new window. */
    onDaemonState(cb: (state: { kind: string; attempt?: number; logPath?: string; why?: string }) => void): () => void;
    /** What main last said, asked rather than heard — so a state sent before this page listened is
     *  not lost. Optional like every late bridge. */
    daemonState?(): Promise<{ kind: string; attempt?: number; logPath?: string; why?: string } | null>;
    /** Where the server is now. The `port` and `token` above are the ones this window was opened with;
     *  a server started since — after a crash, or from the banner's Restart — has its own. Optional
     *  like every late bridge: jsdom has none. */
    serverEndpoint?(): Promise<{ port: number; token: string } | null>;
    /** The banner's "Restart Realm's server": start it again, stopping one that is running but not
     *  answering. Resolves once main has done what it can; the window dials again after. */
    restartServer?(): Promise<void>;
    /** Whether the window is key (AppKit's sense: it has the keyboard), as main sees it. */
    onWindowKey(cb: (key: boolean) => void): () => void;
    isWindowKey(): Promise<boolean>;
    /** Whether the window is in native full screen, as main sees it. Optional like every late bridge. */
    onWindowFullScreen?(cb: (fullScreen: boolean) => void): () => void;
    isWindowFullScreen?(): Promise<boolean>;
    setMenuKeybindings?(rules: unknown[]): void;
    onAppCommand?(cb: (command: string) => void): () => void;
    /** `process.platform` from the preload. Absent in jsdom, which has no bridge — every reader has
     *  to treat "unknown" as "no window material" rather than guessing macOS. */
    platform?: string;
    /** What this OS can do for Realm (packages/contracts/src/platform.ts). Absent in jsdom; read it
     *  through `capabilities()` in platform.ts, which answers for a Mac there. */
    capabilities?: import("@realm/contracts").PlatformCapabilities;
    /** Settings ▸ Appearance ▸ Reduce motion: main changes what this window reports for
     *  `prefers-reduced-motion`. Optional like the other late bridges — jsdom has none. */
    motion?: { set(pref: import("@realm/contracts").ReducedMotionPref): Promise<void> };
    /** Spends a press the person made in the agent view at `url`, arms a view the person tabbed into,
     *  and says whether the person put focus in it (main/agent-view-gestures.ts). */
    agentViews?: { spendGesture: (url: string) => Promise<boolean>; tabbedIn(url: string): void; armed(url: string): boolean; disarm(): void };
    /** The element picker over this window (main/app-pick.ts). Optional like the other late bridges. */
    appPick?: {
      arm(on: boolean): void;
      capture(rect: { x: number; y: number; w: number; h: number }, ground: [number, number, number] | null, name: string): Promise<{ file: PickedFile | null; webView: boolean }>;
    };
    /** Settings ▸ General ▸ Links: where a clicked link opens, told to main; and a link main hands
     *  back to open in a Realm Browser tab. Optional like the other late bridges. */
    links?: {
      setOpenIn(pref: import("@realm/contracts").LinksOpenIn): void;
      /** `incognito`: the link's menu said Open Link in Incognito Tab. */
      onOpenInRealm(cb: (url: string, opts: { background: boolean; incognito: boolean }) => void): () => void;
      /** A browser pane's page asked for a new tab: beside it, and behind it when `background`.
       *  `incognito`: the page is in an incognito tab, so its new tab is one too. */
      onOpenTab?(cb: (m: { browserId: string; url: string; background: boolean; focus: boolean; incognito: boolean; page: string }) => void): () => void;
      /** The new tab's browser, for the page Chromium made (`onOpenTab`'s `page`). */
      claimTab?(page: string, browserId: string): void;
      /** A browser pane's page closed itself: its tab closes. */
      onCloseTab?(cb: (m: { browserId: string }) => void): () => void;
    };
    /** Settings ▸ General ▸ Power: tells main the keep-awake switch moved. */
    power?: { preventSleep(on: boolean): Promise<void> };
    /** Settings ▸ General ▸ Meetings: the switch, and calendar access as macOS reports it. */
    meetings?: {
      setOpenWhenStarts(on: boolean): Promise<void>;
      setStartAssistantWithCall?(on: boolean): Promise<void>;
      calendarAccess(): Promise<import("@realm/contracts").CalendarAccess | null>;
      askForCalendar(): Promise<void>;
      openCalendarSettings(): Promise<void>;
      onCalendarAccess(cb: (access: import("@realm/contracts").CalendarAccess | null) => void): () => void;
    };
    /** Settings ▸ Keys ▸ From anywhere: the keys Realm answers from any app. */
    keys?: {
      state(): Promise<import("@realm/contracts").GlobalKeysState>;
      setDoubleTap(on: boolean): Promise<void>;
      setDoubleTapSide(side: import("@realm/contracts").DoubleTapModifier): Promise<void>;
      setHold(key: import("@realm/contracts").HoldKey): Promise<void>;
      setAssistant(on: boolean): Promise<void>;
      setAssistantTyping(on: boolean): Promise<void>;
      watch(on: boolean): void;
      onEvent(cb: (event: import("@realm/contracts").GlobalKeysEvent) => void): () => void;
      onState(cb: (state: import("@realm/contracts").GlobalKeysState) => void): () => void;
    };
    /** The apps installed on this Mac and their icons (the prompter's `@` list). Optional like every
     *  late bridge: jsdom has none, and a renderer without it simply lists no apps. */
    apps?: {
      list(): Promise<import("@realm/contracts").InstalledApp[]>;
      icons(paths: string[]): Promise<Record<string, string | null>>;
    };
    /** The code editors installed on this Mac, and opening a path in one. */
    editors?: {
      list(): Promise<import("@realm/contracts").InstalledEditor[]>;
      open(id: import("@realm/contracts").EditorId, path: string, base?: string): Promise<boolean>;
    };
    pickFolder(): Promise<string | null>;
    /** Native multi-select file picker; [] when cancelled. */
    pickFiles(): Promise<PickedFile[]>;
    /** Native multi-select folder picker, each folder described as an attachment; [] when cancelled. */
    pickFolders(): Promise<PickedFile[]>;
    /** The path of a VS Code colour theme the user chose, or null if they cancelled. */
    pickThemeFile(): Promise<string | null>;
    /** Downscaled data: URL for an image attachment; null for anything not a readable image. `tile`
     *  (the default) is a 96px mark beside a name; `card` is the Library's preview, and `card-top` the
     *  same cut from the picture's top. */
    attachmentThumbnail(path: string, size?: "tile" | "shelf" | "card" | "card-top"): Promise<string | null>;
    /** Hand an attachment to the app the user reads that type in — the files Realm cannot draw.
     *  Optional for the same reason `media` is: without the bridge the tile stays a picture. */
    openAttachment?(path: string): Promise<void>;
    /** Write text to a file the user names; the saved path, or null when cancelled. Optional like
     *  the other late additions: jsdom has no bridge, and the caller says so rather than throwing. */
    saveText?(input: { name: string; text: string }): Promise<string | null>;
    /** A picture for a shared page, re-encoded by main at the page's size; null when it is not one. */
    shareImage?(path: string): Promise<string | null>;
    shareSessionPdf?(name: string, html: string, at?: { x: number; y: number }): Promise<{ ok: true; path: string; via: "menu" | "saved" } | { ok: false; reason: string } | null>;
    /** Single-image picker for the icon picker's "Uploaded" tab; null when cancelled. */
    describePaths(paths: string[]): Promise<PickedFile[]>;
    pickIconImage(): Promise<PickedFile | null>;
    compressIconImage(path: string): Promise<PickedFile | null>;
    /** Local media drawn inline in the transcript. Optional in the type on purpose: every call site
     *  degrades to "no media" without it, so a renderer that loads before the bridge (and jsdom,
     *  which has no bridge at all) shows prose rather than throwing. */
    media?: {
      /** One answer per candidate, in order: the media file it names, or null. Aligned rather than
       *  filtered — the answer's path is the resolved one, which is rarely the string asked with. */
      stat(candidates: readonly string[]): Promise<(import("@realm/contracts").MediaFile | null)[]>;
      /** QuickLook poster frame (data: URL) for a video; null when macOS has none. */
      poster(path: string): Promise<string | null>;
      reveal(path: string): Promise<void>;
      open(path: string): Promise<void>;
      /** Whether this Mac has ffmpeg to make a playable copy of a video Chromium cannot decode. */
      canTranscode?(): Promise<boolean>;
      /** The path of that copy, made once per version of the file (main/media-proxy.ts). */
      transcode?(path: string): Promise<string>;
    };
    /** Realm's theme preference, so the window's native material, menus and panels match it
     *  (main/appearance.ts). Optional: a renderer with no bridge has no native appearance to set. */
    setAppearance?(pref: "system" | "light" | "dark"): void;
    /** The colours the theme resolved to, kept for the next window's boot mark (main/boot-colors.ts). */
    setBootColors?(colors: { ground: string; mark: string; shine: string }): void;
    /** What's new (main/whats-new.ts). Optional like every late bridge: jsdom has none. */
    whatsNew?: {
      notes(): Promise<WhatsNew>;
      /** True once per run, after an update, for the first window that asks. */
      claim(): Promise<boolean>;
      seen(): Promise<void>;
    };
    /** The person's own backgrounds (main/backgrounds.ts). Optional: jsdom has no bridge. */
    backgrounds?: {
      list(): Promise<import("@realm/contracts").BackgroundImage[]>;
      pick(): Promise<import("@realm/contracts").BackgroundsAdded>;
      add(paths: string[]): Promise<import("@realm/contracts").BackgroundsAdded>;
      update(id: string, patch: Partial<Pick<import("@realm/contracts").BackgroundImage, "name" | "effect" | "asIs">>): Promise<import("@realm/contracts").BackgroundImage | null>;
      remove(id: string): Promise<boolean>;
      image(id: string, size: "thumb" | "full"): Promise<string | null>;
      gif(id: string): Promise<Uint8Array | null>;
      poster(id: string, jpeg: Uint8Array): Promise<import("@realm/contracts").BackgroundImage | null>;
    };
    /** macOS Low Power Mode, this window covered or asleep, and the screen locked (main/backdrop-state.ts). Optional: jsdom has no bridge. */
    backdropState?(): Promise<{ lowPowerMode: boolean; covered: boolean; displayAsleep: boolean; screenLocked: boolean }>;
    watchBackdrop?(on: boolean): void;
    onBackdropState?(cb: (s: { lowPowerMode: boolean; covered: boolean; displayAsleep: boolean; screenLocked: boolean }) => void): () => void;
    /** The Dock icon (main/app-icon.ts). Optional: only the desktop app has a Dock to change. */
    appIcon?: {
      get(): Promise<string>;
      set(id: string, png: Uint8Array): Promise<boolean>;
    };
    /** Any file the app is already LISTING — a Library row, a session's outputs — as opposed to a
     *  path an agent merely named. `media` above admits only what a media element can decode, so it
     *  is right to refuse a `.ts`; these are gated on existence instead. Optional for the same
     *  reason: every call site degrades to "cannot", and jsdom has no bridge at all. */
    files?: {
      /** Size and mtime, or null when nothing is there — how a preview learns to say the file is
       *  gone rather than drawing actions that would each fail in turn. */
      stat(path: string): Promise<{ path: string; size: number; mtimeMs: number; birthtimeMs?: number } | null>;
      /** The file's text, for the media viewer to draw as the documents pane does
       *  (`main/read-text.ts`). Null when nothing is there. Optional: an older preload has none. */
      readText?(path: string): Promise<{ ok: true; text: string } | { ok: false; reason: "large" | "binary" } | null>;
      /** `length` bytes from `start` (at most 1 MB), fewer at the end of the file; null when it is not a regular file. */
      readRange?(path: string, start: number, length: number): Promise<Uint8Array | null>;
      /** One folder of a space or a checkout, newest first (`main/browse.ts`). Null when it cannot
       *  be read, or when the path would leave the root — the session file browser's data source,
       *  and the one list that shows a file a shell command made. */
      browse?(root: string, dir: string): Promise<{ dir: string; truncated: boolean;
        entries: { path: string; name: string; isDir: boolean; size: number; mtimeMs: number }[] } | null>;
      /** A readable picture of the file (a decoded image, or QuickLook's render of a PDF, a sheet,
       *  a page of source). Null for a type macOS has no generator for. `page` is the media viewer's
       *  window-sized render; the default is a preview's. */
      preview(path: string, size?: "page"): Promise<string | null>;
      /** Select it in the Finder. `~/…` is the home folder and a relative path is relative to `base`
       *  — the way an agent writes them. False when nothing is there to select. */
      reveal(path: string, base?: string): Promise<boolean>;
      /** What is there, absolute, read as an agent writes a path (`~/…`, relative to `base`, a
       *  `file://` URL, `out.ts:42`); null when nothing is. Optional: a late bridge. */
      resolve?(path: string, base?: string): Promise<string | null>;
      /** The file manager's own icon as a data URL; null where there is none. Optional: a late bridge. */
      fileManagerIcon?(): Promise<string | null>;
      /** Copy it where the user points; the saved path, or null when they cancelled. */
      saveCopy(path: string): Promise<string | null>;
      /** A PNG drawn here (the viewer's marked copy, a board screen's picture), saved where the user
       *  points, with `note` as the panel's message. Optional. */
      saveImage?(bytes: Uint8Array, name: string, note?: string): Promise<string | null>;
      /** Typeset it as a PDF and save that where the user points (main/print-pdf.ts). Optional. */
      savePdf?(path: string): Promise<string | null>;
      /** Quick Look, Share and drag-out (main/file-actions.ts). Optional, like every bridge. */
      quickLook?(path: string, base?: string): Promise<void>;
      share?(path: string, at: { x: number; y: number }, base?: string): Promise<void>;
      startDrag?(path: string): void;
      /** A PDF handed to Preview, for what Realm's viewer does not do: print, forms, signing. */
      openInPreview?(path: string): Promise<void>;
    };
    /** Write a pasted (pathless) file under Realm's home and describe it like a picked one. */
    saveTempAttachment(name: string, mime: string, bytes: Uint8Array): Promise<PickedFile>;
    /** Real filesystem path behind a dropped File ("" when it has none — a pasted image). */
    pathForFile(file: File): string;
    /** Native trackpad scroll phases (macOS helper); optional — may never fire. */
    onScrollPhase?(cb: (m: ScrollPhaseMessage) => void): () => void;
    /** Dictation's speech helper (main/voice-helper.ts); its wire is voice/protocol.ts. */
    voice?: {
      microphone(): Promise<string>;
      start(): Promise<unknown>;
      command(command: Record<string, unknown>): void;
      audio(pcm: Uint8Array): void;
      stop(): void;
      /** This Mac's own voices for its language, best first. */
      voices(): Promise<{ id: string; name: string; language: string }[]>;
      onEvent(cb: (event: unknown) => void): () => void;
    };
    /** A meeting's transcript, the speech helper's continuous mode; its wire is voice/transcript.ts. */
    transcript?: {
      start(): Promise<unknown>;
      command(command: Record<string, unknown>): void;
      audio(source: string, pcm: Uint8Array): void;
      systemAudio(): void;
      stop(): void;
      onEvent(cb: (event: unknown) => void): () => void;
    };
    /** A real iPhone's picture, live (the phone pane's Show live). Raises macOS's camera prompt — it
     *  reaches a connected iPhone's screen as a camera — and answers the camera's status after. */
    phoneScreen?: {
      showLive(): Promise<string>;
    };
    /** Settings ▸ Storage's browser row: clears these partitions' Service Worker storage, nothing else. */
    storage?: {
      clearServiceWorkers(partitions: string[]): Promise<string[]>;
    };
    /** macOS Permissions tab (Plan 12 W6): TCC rows with honest states; probe never prompts. */
    permissions: {
      probe(): Promise<TccRow[]>;
      openSettings(pane: string): Promise<void>;
    };
    /** The `mac` CLI's access (Permissions tab, "Apps on this Mac"). `status` runs `mac doctor`,
     *  which never prompts; `grant` deliberately DOES — it runs the one read-only command that
     *  raises that capability's macOS dialog, so it stays pending while the dialog is up. */
    macAccess: {
      status(): Promise<MacAccessStatus>;
      grant(id: string): Promise<MacAccessStatus>;
      openSettings(id: string): Promise<void>;
      revealApp(): Promise<void>;
      /** The real macOS icon for a capability's app, as a data URL. Null where there is no app
       *  (Full Disk Access) or where the bundle is not installed — the row shows nothing for both. */
      appIcon(id: string): Promise<string | null>;
    };
    /** Computer control's two grants (Permissions tab). `status` never prompts; `request`
     *  deliberately does, from a click on that row — see computer-access.ts for why asking lives
     *  apart from checking. */
    computerAccess: {
      status(): Promise<ComputerAccessStatus>;
      request(id: string): Promise<ComputerAccessStatus>;
      repair(id: string): Promise<ComputerAccessStatus>;
    };
    /** Settings→App Updates row (Plan 15 W1). The gate lives in main: on a gated build `check`
     *  answers the same disabled state `status` does — the renderer can't start a check main won't run. */
    updates: {
      status(): Promise<UpdateStatus>;
      check(): Promise<UpdateStatus>;
      /** Start the download of an `available` update; any other state answers itself unchanged. */
      download(): Promise<UpdateStatus>;
      install(): Promise<void>;
      /** Settings ▸ General ▸ Updates' "Install updates automatically", as it changes. */
      setAutoInstall(on: boolean): Promise<void>;
      /** Every change of the updater's state, a download's progress included. */
      onChanged(cb: (status: UpdateStatus) => void): () => void;
    };
    /** Desktop notifications (the feed's last hop). `show` answers whether a toast was posted — main
     *  suppresses one while the window is focused. `onActivate` carries a clicked toast's row id. */
    notify: {
      show(input: { id: string; title: string; body: string | null; spaceId: string | null }): Promise<boolean>;
      badge(count: number): Promise<void>;
      onActivate(cb: (id: string) => void): () => void;
    };
    /** Settings → Sign-ins. One-way by construction: `add` takes a value, nothing gives one back.
     *  Every door names the PROFILE whose sign-ins it is: they are a profile's own (Plan 27 Phase 2). */
    credentials: {
      list(profileId: string): Promise<import("@realm/contracts").BrowserCredential[]>;
      status(): Promise<{ available: boolean; canPromptTouchID: boolean; canPromptDeviceOwner: boolean; presenceTtlMs: number }>;
      add(profileId: string, input: import("@realm/contracts").BrowserCredentialInput): Promise<import("@realm/contracts").BrowserCredential>;
      remove(profileId: string, id: string): Promise<boolean>;
      /** COPY one into another profile; the original stays. */
      share(profileId: string, id: string, toProfileId: string): Promise<{ ok: true; profileName: string } | { ok: false; error: string }>;
      setPresenceTtl(ms: number): Promise<number>;
      unlockPolicy(profileId: string): Promise<import("@realm/contracts").UnlockPolicyStatus | null>;
      setUnlockPolicy(profileId: string, policy: import("@realm/contracts").UnlockPolicy): Promise<{ ok: true; status: import("@realm/contracts").UnlockPolicyStatus } | { ok: false; error: string }>;
      /** Settings ▸ Passwords (main/passwords-ipc.ts). Optional: a renderer from before them has none. */
      update?(profileId: string, id: string, edit: import("@realm/contracts").BrowserCredentialEdit): Promise<import("@realm/contracts").BrowserCredential | null>;
      import?(profileId: string): Promise<import("@realm/contracts").PasswordImportResult>;
      /** Show in a native sheet, or copy — never answers with the value. */
      reveal?(profileId: string, id: string, action: "show" | "copy"): Promise<import("@realm/contracts").PasswordRevealResult>;
      keychainStatus?(): Promise<import("@realm/contracts").KeychainPasswordsStatus>;
      setKeychain?(enabled: boolean): Promise<import("@realm/contracts").KeychainPasswordsStatus>;
      keychainList?(): Promise<import("@realm/contracts").BrowserCredential[]>;
      codesStatus?(): Promise<import("@realm/contracts").SecurityCodesStatus | null>;
      setCodes?(enabled: boolean): Promise<import("@realm/contracts").SecurityCodesStatus | null>;
      signinsStatus?(): Promise<import("@realm/contracts").AgentSigninsStatus | null>;
      setSignins?(enabled: boolean): Promise<import("@realm/contracts").AgentSigninsStatus | null>;
      neverList?(profileId: string): Promise<string[]>;
      setNever?(profileId: string, origin: string, never: boolean): Promise<string[]>;
      fillAllows?(profileId: string): Promise<import("@realm/contracts").PasswordFillAllow[]>;
      clearFillAllow?(profileId: string, credentialId: string, origin: string): Promise<boolean>;
      /** A store Realm could not read and kept aside, until the person has read the notice. */
      unreadable?(): Promise<{ path: string; at: number } | null>;
      revealUnreadable?(): Promise<void>;
      dismissUnreadable?(): Promise<void>;
      /** Saved passwords the Keychain will not open for Realm right now, and Try again. */
      keychainNeeded?(): Promise<boolean>;
      retryKeychain?(): Promise<boolean>;
    };
    /** Settings → Sign-ins, the passkey half. No `add`: a passkey is created by a site asking for one
     *  in a pane and the user answering Touch ID, so there is nothing for a person to type. */
    passkeys: {
      list(profileId: string): Promise<import("@realm/contracts").Passkey[]>;
      remove(profileId: string, id: string): Promise<boolean>;
      share(profileId: string, id: string, toProfileId: string): Promise<{ ok: true; profileName: string } | { ok: false; error: string }>;
    };
    /** Browser pane (Plan 11 W1): drives the native WebContentsView main owns for a browser item. */
    clipboard: { readText(): Promise<string> };
    browser: {
      create(id: string, url: string, allowlist: string[] | null): Promise<void>;
      destroy(id: string): Promise<void>;
      /** The pane unmounted but the browser did not close: keep the view alive and hidden. */
      retain(id: string): Promise<void>;
      /** Resolves the normalized URL actually loaded, or null when refused (allowlist) / empty. */
      navigate(id: string, input: string): Promise<string | null>;
      nav(id: string, action: "back" | "forward" | "reload" | "stop"): Promise<void>;
      /** The typed text as a web search, even when it looks like an address. */
      search(id: string, query: string): Promise<string | null>;
      historyMenu(id: string, dir: "back" | "forward", at: { x: number; y: number }): Promise<void>;
      /** Arms the element picker. See `BrowserHostBridge` for the promise's lifetime. */
      pickElement(id: string, accent?: string, design?: import("@realm/contracts").DesignTheme, model?: string, selected?: string[]): Promise<import("@realm/contracts").BrowserPickedElement | null>;
      cancelPick(id: string): Promise<void>;
      setDesignPending(id: string, pending: import("@realm/contracts").DesignPending | null): Promise<void>;
      setDesignDots(id: string, selectors: string[]): Promise<void>;
      waitDesignAsk(id: string): Promise<import("@realm/contracts").DesignAsk | null>;
      designInspect(id: string, selector: string): Promise<import("@realm/contracts").DesignReread | null>;
      designEdit(id: string, selector: string, edits: import("@realm/contracts").DesignEdit[]): Promise<boolean>;
      setDesignCompare(id: string, compare: import("@realm/contracts").DesignCompare | null): Promise<void>;
      waitDesignCompare(id: string): Promise<boolean>;
      /** Plan 26 W7d: annotate — pending until Send in the page's toolbar, or the session ends. */
      annotate(id: string, accent?: string, dir?: string | null): Promise<import("@realm/contracts").BrowserAnnotateResult>;
      cancelAnnotate(id: string): Promise<void>;
      setAccent(accent: string): void;
      setLinkSkin?(skin: import("./panes/browser/link-skin").LinkSkin): void;
      /** Plan 23 W4: downloads the pane blocked, and the user's own consent to fetch one. */
      blockedDownloads(id: string): Promise<import("@realm/contracts").BlockedDownload[]>;
      saveDownload(id: string, blockedId: string, dir: string): Promise<import("@realm/contracts").BrowserDownloadResult>;
      dismissDownload(id: string, blockedId: string): Promise<void>;
      onDownloadBlocked(cb: (m: { browserId: string; blocked: import("@realm/contracts").BlockedDownload }) => void): () => void;
      /** A passkey request the pane refused, so a sign-in that goes nowhere says why. */
      onPasskey(cb: (m: import("@realm/contracts").PasskeyNotice) => void): () => void;
      /** A pane's save offer (no password in it), its withdrawal, or Manage passwords…. */
      onPassword?(cb: (m: import("@realm/contracts").PasswordPaneEvent) => void): () => void;
      answerPasswordOffer?(id: string, offerId: string, answer: import("@realm/contracts").PasswordSaveAnswer): Promise<boolean>;
      setAllowlist(id: string, allowlist: string[] | null): Promise<void>;
      /** Per-frame, fire-and-forget: placeholder rect (CSS px) + devicePixelRatio + visibility. */
      setBounds(id: string, rect: { x: number; y: number; width: number; height: number }, dpr: number, visible: boolean, shown?: boolean): void;
      setRadius?(id: string, radius: number): void;
      onState(cb: (s: BrowserViewState) => void): () => void;
      /** Plan 26 W7b — the ⋯ menu's facts, and its rows. */
      menuState(id: string): Promise<import("@realm/contracts").BrowserMenuState>;
      goToIndex(id: string, index: number): Promise<void>;
      find(id: string, query: string, step: "start" | "next" | "previous"): Promise<void>;
      stopFind(id: string): Promise<void>;
      onFound(cb: (m: import("@realm/contracts").BrowserFindResult) => void): () => void;
      /** ⌘F pressed inside a pane's page, which this window never hears directly. */
      onFindRequest(cb: (m: { browserId: string }) => void): () => void;
      devtools(id: string, action: "open" | "close" | "toggle" | "state"): Promise<boolean>;
      setDevToolsBounds(id: string, rect: { x: number; y: number; width: number; height: number }, dpr: number, visible: boolean): void;
      onDevTools(cb: (m: { browserId: string; open: boolean }) => void): () => void;
      zoom(id: string, step: "in" | "out" | "reset" | null): Promise<number>;
      print(id: string): Promise<void>;
      openExternal(id: string): Promise<boolean>;
      setMuted(id: string, muted: boolean): Promise<void>;
      setDevice(id: string, preset: "phone" | "tablet" | "desktop" | null): Promise<void>;
      screenshot(id: string, dir: string): Promise<import("@realm/contracts").BrowserScreenshotSaved>;
      still(id: string): Promise<string | null>;
      /** Clears the PANE's profile's partition, after main asks; answers whose it was. */
      clearData(id: string): Promise<{ cleared: boolean; profileId: string | null }>;
      /** Copy the page's site's cookies into another profile's partition. */
      shareSignIn(id: string, toProfileId: string): Promise<import("@realm/contracts").BrowserSignInShare>;
    };
  };
}
/** Mirrors UpdateState/UpdateStatus in main/updater.ts — the Updates row's payload. Every kind is a
 *  fact main reported; `disabled` carries the reason so the row can say why, honestly. */
type UpdateState =
  | { kind: "disabled"; reason: "dev" | "platform" | "unsigned" | "no-feed" }
  | { kind: "idle" }
  | { kind: "checking" }
  | { kind: "up-to-date" }
  | { kind: "available"; version: string }
  | { kind: "downloading"; version: string; percent: number | null }
  | { kind: "downloaded"; version: string }
  | { kind: "error"; message: string; during?: "install" };
interface UpdateStatus { version: string; state: UpdateState }
/** Mirrors WhatsNew in main/whats-new.ts and ReleaseNotes in main/whats-new-notes.ts. */
interface WhatsNewSpan { text: string; strong?: true; code?: true }
interface WhatsNewRelease { version: string; date: string | null; groups: { title: string | null; items: WhatsNewSpan[][] }[]; tour?: string; image?: string; duration?: string; layout?: string }
interface WhatsNew {
  version: string;
  notes: WhatsNewRelease | null;
  earlier: WhatsNewRelease[];
  url: string;
}
/** Mirrors TccRow in main/tcc.ts — the Permissions tab's row payload. */
interface TccRow { id: string; label: string; state: "granted" | "denied" | "unknown"; detail: string }
/** Mirrors MacAccessRow/MacAccessStatus in main/mac-access.ts. The five states are mac doctor's own,
 *  kept apart on purpose: `writeOnly` is a half-grant (writes land, reads come back empty), so
 *  collapsing it into "granted" would put a green check over a broken capability. */
type MacAccessState = "granted" | "denied" | "notRequested" | "writeOnly" | "unknown";
interface MacAccessRow {
  id: string; label: string; group: "data" | "automation" | "disk" | "other";
  state: MacAccessState; detail: string;
  /** The command Realm would run, shown before it runs. Null where macOS has no prompt at all. */
  grantCommand: string | null;
  /** Realm can still raise this prompt — false once granted, and false once DENIED, because a
   *  denial is sticky and re-running would be a button that cannot work. */
  canPrompt: boolean;
  /** A trip to System Settings is the reliable fix (denied, writeOnly, Full Disk Access). */
  needsSettings: boolean;
  /** Raising the prompt will open the target app — AppleScript has to talk to something. */
  launchesApp: boolean;
}
interface MacAccessStatus {
  cli: { present: true; path: string; version: string | null } | { present: false; searched: string[] };
  rows: MacAccessRow[];
  /** The app macOS attributes the grants to. Under `pnpm dev` that is Electron, not Realm — the
   *  page says so, because grants made in dev do not carry into the packaged app. */
  host: { name: string; bundlePath: string; packaged: boolean };
}
/** Mirrors ComputerAccessRow/ComputerAccessStatus in main/computer-access.ts — the two grants the
 *  computer-control tools need. Only `granted` and `denied` are ever sent: macOS answers both of
 *  these definitively, so unlike the mac doctor rows (five states, including `notRequested`) there
 *  is nothing here to be undecided about — though it still cannot tell "refused" from "never asked"
 *  for Accessibility. The union carries `unknown` anyway because it mirrors main's `TccState`. */
interface ComputerAccessRow {
  id: "accessibility" | "screenRecording";
  label: string;
  state: "granted" | "denied" | "unknown";
  detail: string;
  /** Realm has a way to raise the real prompt for this row. */
  canPrompt: boolean;
  /** The switch that actually grants it lives in System Settings — true whenever it is missing. */
  needsSettings: boolean;
  /** What pressing Allow will really do; null when there is nothing to ask for. */
  askExplanation: string | null;
  /** macOS refuses a grant an earlier build held — System Settings likely still shows it on. */
  stale: boolean;
  /** Repair (tccutil reset for this service, then ask again) can run for this row. */
  canRepair: boolean;
  repairExplanation: string | null;
  /** Where the switch is on this macOS, e.g. "Privacy & Security ▸ Device Control and Data Access". */
  settingsPlace: string;
}
interface ComputerAccessStatus {
  rows: ComputerAccessRow[];
  /** The app macOS attributes the grants to — "Electron" under `pnpm dev`. */
  hostName: string;
  packaged: boolean;
  /** Signed with a Developer ID. Unsigned, macOS pins each grant to this exact build. */
  signed: boolean;
  /** False when this build has no compiled accessibility helper: computer control is unavailable
   *  whatever macOS has granted. */
  helperAvailable: boolean;
}
/** Mirrors BrowserViewState in the preload — the main→renderer browser state channel's payload. */
interface BrowserViewState { id: string; url: string; title: string; loading: boolean; canGoBack: boolean; canGoForward: boolean;
  /** The device preset the page is shown at (Plan 26 W7e), or null when it fits the pane. */
  device: "phone" | "tablet" | "desktop" | null;
  /** The page's own icon, a `data:` URL main fetched on the pane's session; null until it has one. */
  favicon: string | null;
  /** The page did not load — main's `PageLoad` — and the pane draws its error page in the view's place. */
  error: import("@realm/contracts").BrowserLoadError | null;
  /** The view has a document of its own to show; until then the pane shows its own ground. */
  ready: boolean;
  /** The page is making sound, and whether its tab is muted. */
  audible: boolean; muted: boolean }

/**
 * noVNC ships no types (Plan 25 W3). Declared here rather than pulled from DefinitelyTyped, which
 * carries a full surface for a library this app touches through exactly one constructor and the
 * handful of members `RfbLike` names — and a full surface would let a call site reach for something
 * the hub's seam has no way to fake.
 *
 * The package's exports map is a single string (`"exports": "./core/rfb.js"`), so this bare
 * specifier is the only one that resolves.
 */
declare module "@novnc/novnc" {
  export default class RFB {
    constructor(target: HTMLElement, url: string, options?: Record<string, unknown>);
    disconnect(): void;
    focus(): void;
    blur(): void;
    addEventListener(type: string, fn: (e: Event) => void): void;
    viewOnly: boolean;
    scaleViewport: boolean;
    sendKey(keysym: number, code: string | null, down?: boolean): void;
    clipboardPasteFrom(text: string): void;
  }
}
