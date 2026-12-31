import { contextBridge, ipcRenderer, webFrame, webUtils, type IpcRendererEvent } from "electron";
import type { BrowserCredentialEdit, CalendarAccess, KeychainPasswordsStatus, QuickChatShortcutState, SecurityCodesStatus, AgentSigninsStatus, PasswordFillAllow, PasswordImportResult, PasswordPaneEvent, PasswordRevealResult, PasswordSaveAnswer } from "@realm/contracts";
import type { BackgroundImage, BackgroundsAdded, BlockedDownload, BrowserAnnotateResult, BrowserCredential, BrowserLoadError, DesignAsk, DesignCompare, DesignEdit, DesignPending, DesignReread, DesignTheme, BrowserCredentialInput, BrowserDownloadResult, BrowserFindResult, BrowserMenuState, BrowserPickedElement, BrowserScreenshotSaved, BrowserSignInShare, MediaFile, Passkey, PasskeyNotice, UnlockPolicy, UnlockPolicyStatus, ReducedMotionPref, EditorId, InstalledEditor, InstalledApp, GlobalKeysEvent, GlobalKeysState, HoldKey, DoubleTapModifier, AssistantPageAction } from "@realm/contracts";
import { platformCapabilities } from "@realm/contracts/src/platform";
import { SUB_FRAME_REMOVED_GLOBALS, isAgentViewUrl } from "@realm/contracts/src/agent-views";
import { reportGestures } from "./agent-view-gestures";
import type { LinkSkin } from "../main/browser-host";
import type { BackdropState } from "../main/backdrop-state";
import type { TccRow } from "../main/tcc";
import type { MacAccessStatus } from "../main/mac-access";
import type { ComputerAccessStatus } from "../main/computer-access";
import type { UpdateStatus } from "../main/updater";
import type { WhatsNew } from "../main/whats-new";
import type { OpeningPalette, OpeningRect, OpeningSound } from "../renderer/src/opening/types";
import { bootColorsCss, parseBootColors, type BootColors } from "../main/boot-colors";
const arg = (name: string) => process.argv.find((a) => a.startsWith(`--${name}=`))?.split("=").slice(1).join("=");
const port = arg("realm-port");
// The boot mark's ground and ink, before the page draws anything (main/boot-colors.ts).
const bootColors = parseBootColors(arg("realm-boot"));
if (process.isMainFrame && bootColors) webFrame.insertCSS(bootColorsCss(bootColors));
export type PickedFile = { path: string; mime: string; name: string; size: number };
export type ScrollPhaseMessage = { phase: string; momentum: string; dx: number; dy: number; ts: number };
export type BrowserViewState = { id: string; url: string; title: string; loading: boolean; canGoBack: boolean; canGoForward: boolean; device: "phone" | "tablet" | "desktop" | null; favicon: string | null; error: BrowserLoadError | null; ready: boolean; audible: boolean; muted: boolean };
/**
 * Realm's windows run this preload in every frame (nodeIntegrationInSubFrames), so it can take WebRTC
 * out of the frames inside a view before their own script runs: a srcdoc child of a view the agent
 * wrote otherwise reached a TURN server (agent-views-rtc-live.mjs). In a sub-frame that is all it
 * does: no bridge, no IPC, no listener. Realm's page alone is given `window.realm`.
 */
function removeFromSubFrame(): void {
  contextBridge.executeInMainWorld({
    func: (names: readonly string[]) => { for (const n of names) { try { delete (globalThis as Record<string, unknown>)[n]; } catch { /* left as it is */ } } },
    args: [SUB_FRAME_REMOVED_GLOBALS],
  });
}
if (!process.isMainFrame) {
  removeFromSubFrame();
  if (isAgentViewUrl(location.href)) {
    reportGestures(window, (by) => ipcRenderer.sendSync("agent-view:gesture", by), (on) => ipcRenderer.sendSync("agent-view:arm", on));
  }
}
else contextBridge.exposeInMainWorld("realm", {
  port: port === undefined ? NaN : Number(port), home: arg("realm-home") ?? "",
  /** The RPC token, offered as the `realm.<token>` subprotocol on every dial. Realm's socket binds
   *  loopback, which a WebSocket dial from any web page can reach — CORS does not apply to it — so
   *  without this the renderer is not the only thing that can call `sessions.create`. Asked of main
   *  rather than read off the command line, which `ps` shows to every process this user runs. */
  token: (ipcRenderer.sendSync("daemon:token") as string | null) ?? "",
  /** The profile this window was opened for — a window per profile (Plan 27 Phase 2) — or undefined
   *  for the first window. Main passes it on the command line it builds the window with; the store's
   *  boot lands in that profile. */
  profileId: arg("realm-profile") || undefined,
  /** The space this window was opened for (Open in new window, File ▸ New Window), or undefined. */
  spaceId: arg("realm-space") || undefined,
  /** The space a window brought back after a relaunch lands on: the one it showed, which can differ
   *  from the one it was opened for. Undefined for a window opened now. A window main unloaded while
   *  nobody looked at it lands, loaded again, on the space it showed when it went (`window:land`). */
  landSpaceId: (ipcRenderer.sendSync("window:land") as string | null) || arg("realm-land") || undefined,
  /** "quick-chat" in the quick chat panel's page, which draws the Quick Chat and nothing else
   *  (main/quick-chat-panel.ts); undefined in a Realm window. */
  surface: arg("realm-surface") || undefined,
  /** The session a session window holds alone, with that session's space; undefined in every other
   *  window (main's `window:open-session`). */
  sessionWindow: arg("realm-session") ? { sessionId: arg("realm-session"), spaceId: arg("realm-session-space") || null } : undefined,
  /** The quick chat panel's meeting assistant (main/listening-mark.ts): the menu bar's red mark while
   *  it listens, and the Stop on the mark's menu. Answered only for the panel's own page. */
  meetingAssistant: {
    setListening: (on: boolean): void => ipcRenderer.send("meeting-assistant:listening", on),
    onStop: (cb: () => void): (() => void) => {
      const handler = () => cb();
      ipcRenderer.on("meeting-assistant:stop", handler);
      return () => ipcRenderer.removeListener("meeting-assistant:stop", handler);
    },
    /** The assistant's chords (main/assistant-keys.ts). Main holds a key pressed before this listens,
     *  and gives it once `keysReady` says it does. */
    onKey: (cb: (action: AssistantPageAction) => void): (() => void) => {
      const handler = (_e: IpcRendererEvent, action: AssistantPageAction) => cb(action);
      ipcRenderer.on("meeting-assistant:key", handler);
      return () => ipcRenderer.removeListener("meeting-assistant:key", handler);
    },
    keysReady: (): void => ipcRenderer.send("meeting-assistant:keys-ready"),
    /** Which view is up, so main knows whether a key opens the panel on it or puts it away. */
    setShown: (on: boolean): void => ipcRenderer.send("meeting-assistant:shown", on),
  },
  /** The quick chat panel and its system-wide shortcut (main/quick-chat-panel.ts). */
  quickChatPanel: {
    /** Put the panel away. Answered only for the panel's own page. */
    hide: (): void => ipcRenderer.send("quick-chat-panel:hide"),
    /** Size the window to shapes this tall, the bar alone or the bar under its conversation. */
    fit: (height: number): void => ipcRenderer.send("quick-chat-panel:fit", height),
    /** Cut the panel's material to these shapes, measured in a viewport this size. */
    shapes: (payload: { shapes: unknown[]; width: number; height: number }): void => ipcRenderer.send("quick-chat-panel:shapes", payload),
    /** The panel lost the keyboard: whether that puts the empty bar away (false while a screenshot is framed). */
    blurDismisses: (): Promise<boolean> => ipcRenderer.invoke("quick-chat-panel:blur-dismisses"),
    /** Whether the panel was opened while its page loaded, rather than made ahead of a press. */
    opening: (): Promise<boolean> => ipcRenderer.invoke("quick-chat-panel:opening"),
    /** The panel has just been opened, with the keyboard or without it. */
    onShown: (cb: () => void): (() => void) => {
      const handler = () => cb();
      ipcRenderer.on("quick-chat-panel:shown", handler);
      return () => ipcRenderer.removeListener("quick-chat-panel:shown", handler);
    },
    /** The panel's window was hidden, by the page or by main. */
    onHidden: (cb: () => void): (() => void) => {
      const handler = () => cb();
      ipcRenderer.on("quick-chat-panel:hidden", handler);
      return () => ipcRenderer.removeListener("quick-chat-panel:hidden", handler);
    },
    shortcut: (): Promise<QuickChatShortcutState> => ipcRenderer.invoke("quick-chat-panel:shortcut"),
    /** Register this chord in place of the one held, or none for null. The answer says whether the
     *  system took it. */
    setShortcut: (chord: string | null): Promise<QuickChatShortcutState> => ipcRenderer.invoke("quick-chat-panel:set-shortcut", chord),
    setHideFromSharing: (on: boolean): void => ipcRenderer.send("quick-chat-panel:set-hide-from-sharing", on),
    /** Put the panel away and bring a Realm window forward on a session the chat was saved as. */
    openInRealm: (target: { sessionId: string; spaceId: string }): void => ipcRenderer.send("quick-chat-panel:open-in-realm", target),
    /** Put the panel away and bring a Realm window forward on a file of a space (a meeting's notes). */
    openDocument: (target: { spaceId: string; path: string }): void => ipcRenderer.send("quick-chat-panel:open-document", target),
    /** This page opened, deleted or moved the quick chat: every other page reads the setting again. */
    chatChanged: (): void => ipcRenderer.send("quick-chat:changed"),
    onChatChanged: (cb: () => void): (() => void) => {
      const handler = () => cb();
      ipcRenderer.on("quick-chat:changed", handler);
      return () => ipcRenderer.removeListener("quick-chat:changed", handler);
    },
  },
  /** The window's page zoom (⌘+/⌘−/⌘0, Chromium's own through the View menu). 1 at 100%.
   *
   *  A getter rather than a subscription because Chromium fires no zoom event, and a value rather
   *  than something derived in the renderer because it cannot be: `devicePixelRatio` is the display's
   *  scale TIMES the zoom, and a 2× display at 100% reports what a 1× display at 200% does. */
  zoomFactor: (): number => webFrame.getZoomFactor(),
  /** A press in a browser pane's page (main/browser-pane.ts), which this page never hears. */
  onPagePressed: (cb: () => void): (() => void) => {
    const handler = () => cb();
    ipcRenderer.on("browser:page-pressed", handler);
    return () => ipcRenderer.removeListener("browser:page-pressed", handler);
  },
  /** Which OS this is, for the one preference that only exists on one of them: macOS is the only
   *  platform where the window has a material behind it, so the sidebar's transparency has nothing
   *  to reveal anywhere else (main/index.ts gives Windows and Linux an opaque backgroundColor). */
  platform: process.platform,
  /** What this OS can do for Realm — the Mac-only features (computer use, simulators, Laya, Dock
   *  icons, Quick Look…) are hidden where this says they do not exist (renderer/src/platform.ts). */
  capabilities: platformCapabilities(process.platform, process.platform === "darwin" ? process.getSystemVersion() : undefined),
  /** Settings ▸ Appearance ▸ Reduce motion. Main answers it by changing what this window reports
   *  for `prefers-reduced-motion`, so the stylesheet's own media queries are what carry it out. */
  motion: {
    set: (pref: ReducedMotionPref): Promise<void> => ipcRenderer.invoke("motion:set", pref),
  },
  /** Spends a press the person made in the agent view at `url`, for one fill or send. Arms the view
   *  when the person tabbed into it from Realm's page, says whether the person put focus there, and
   *  disarms every view when the person types or moves focus in Realm's page. */
  agentViews: {
    spendGesture: (url: string): Promise<boolean> => ipcRenderer.invoke("agent-view:spend", url),
    tabbedIn: (url: string): void => { ipcRenderer.sendSync("agent-view:tabbed-in", url); },
    armed: (url: string): boolean => ipcRenderer.sendSync("agent-view:armed", url) === true,
    disarm: (): void => ipcRenderer.send("agent-view:disarm"),
  },
  /** The element picker over this window (main/app-pick.ts): whether the person is picking, and the
   *  picture of a pick — the window's own capture of the element and a margin, kept where a pasted
   *  image goes. `ground` is the theme's page colour the capture's translucency is laid over. */
  appPick: {
    arm: (on: boolean): void => ipcRenderer.send("app-pick:arm", on),
    capture: (rect: { x: number; y: number; w: number; h: number }, ground: [number, number, number] | null, name: string): Promise<{ file: PickedFile | null; webView: boolean }> =>
      ipcRenderer.invoke("app-pick:capture", rect, ground, name),
  },
  /** Settings ▸ General ▸ Links: tells main where a clicked link opens, and hears the links main
   *  sends back to open in a Realm Browser tab — a browser pane's new tabs among them. */
  links: {
    setOpenIn: (pref: string): void => ipcRenderer.send("links:open-in", pref),
    onOpenInRealm: (cb: (url: string, opts: { background: boolean; incognito: boolean }) => void): (() => void) => {
      const handler = (_e: IpcRendererEvent, url: string, opts?: { background?: boolean; incognito?: boolean }) =>
        cb(url, { background: !!opts?.background, incognito: !!opts?.incognito });
      ipcRenderer.on("links:open-in-realm", handler);
      return () => ipcRenderer.removeListener("links:open-in-realm", handler);
    },
    /** A browser pane's page asked for a new tab (a target=_blank link, a ⌘- or middle-click). `page`
     *  names the page Chromium already made for it, which `claimTab` gives to the new tab's browser;
     *  `focus` is whether the page that asked had the keyboard; `incognito`, whether it is in an incognito tab. */
    onOpenTab: (cb: (m: { browserId: string; url: string; background: boolean; focus: boolean; incognito: boolean; page: string }) => void): (() => void) => {
      const handler = (_e: IpcRendererEvent, m: { browserId: string; url: string; background: boolean; focus: boolean; incognito: boolean; page: string }) => cb(m);
      ipcRenderer.on("links:open-tab", handler);
      return () => ipcRenderer.removeListener("links:open-tab", handler);
    },
    claimTab: (page: string, browserId: string): void => ipcRenderer.send("links:claim-tab", page, browserId),
    /** A browser pane's page closed itself (`window.close()`): its tab closes, as in Chrome. */
    onCloseTab: (cb: (m: { browserId: string }) => void): (() => void) => {
      const handler = (_e: IpcRendererEvent, m: { browserId: string }) => cb(m);
      ipcRenderer.on("links:close-tab", handler);
      return () => ipcRenderer.removeListener("links:close-tab", handler);
    },
  },
  /** Settings ▸ General ▸ Power. Main holds the blocker; this only tells it the switch moved. */
  power: {
    preventSleep: (on: boolean): Promise<void> => ipcRenderer.invoke("power:prevent-sleep", on),
  },
  /** Settings ▸ General ▸ Meetings. Main reads the calendar; `askForCalendar` is the one call here
   *  that makes macOS ask, and only the page's button makes it. */
  meetings: {
    setOpenWhenStarts: (on: boolean): Promise<void> => ipcRenderer.invoke("meetings:open-when-starts", on),
    setStartAssistantWithCall: (on: boolean): Promise<void> => ipcRenderer.invoke("meetings:start-assistant-with-call", on),
    calendarAccess: (): Promise<CalendarAccess | null> => ipcRenderer.invoke("meetings:calendar-access"),
    askForCalendar: (): Promise<void> => ipcRenderer.invoke("meetings:ask-for-calendar"),
    openCalendarSettings: (): Promise<void> => ipcRenderer.invoke("meetings:open-calendar-settings"),
    onCalendarAccess: (cb: (access: CalendarAccess | null) => void): (() => void) => {
      const handler = (_e: IpcRendererEvent, access: CalendarAccess | null) => cb(access);
      ipcRenderer.on("realm:calendar-access", handler);
      return () => ipcRenderer.removeListener("realm:calendar-access", handler);
    },
  },
  /** Settings ▸ Keys ▸ From anywhere: the keys Realm answers from any app (main/realm-keys.ts). */
  keys: {
    state: (): Promise<GlobalKeysState> => ipcRenderer.invoke("keys:state"),
    setDoubleTap: (on: boolean): Promise<void> => ipcRenderer.invoke("keys:set-double-tap", on),
    setDoubleTapSide: (side: DoubleTapModifier): Promise<void> => ipcRenderer.invoke("keys:set-double-tap-side", side),
    setHold: (key: HoldKey): Promise<void> => ipcRenderer.invoke("keys:set-hold", key),
    setAssistant: (on: boolean): Promise<void> => ipcRenderer.invoke("keys:set-assistant", on),
    setAssistantTyping: (on: boolean): Promise<void> => ipcRenderer.invoke("keys:set-assistant-typing", on),
    /** While a page watches, main says when it sees a double-tap or the held key (`onEvent`). */
    watch: (on: boolean): void => ipcRenderer.send("keys:watch", on),
    onEvent: (cb: (event: GlobalKeysEvent) => void): (() => void) => {
      const handler = (_e: IpcRendererEvent, event: GlobalKeysEvent) => cb(event);
      ipcRenderer.on("keys:event", handler);
      return () => ipcRenderer.removeListener("keys:event", handler);
    },
    onState: (cb: (state: GlobalKeysState) => void): (() => void) => {
      const handler = (_e: IpcRendererEvent, state: GlobalKeysState) => cb(state);
      ipcRenderer.on("keys:state", handler);
      return () => ipcRenderer.removeListener("keys:state", handler);
    },
  },
  /** The apps installed on this Mac and their icons, for the prompter's `@` list. `icons` answers only
   *  for bundles main's own scan found; any other path is simply absent from the answer. */
  apps: {
    list: (): Promise<InstalledApp[]> => ipcRenderer.invoke("apps:list"),
    icons: (paths: string[]): Promise<Record<string, string | null>> => ipcRenderer.invoke("apps:icons", paths),
  },
  /** The code editors installed on this Mac, and opening a path in one (the transcript's path menu). */
  editors: {
    list: (): Promise<InstalledEditor[]> => ipcRenderer.invoke("editors:list"),
    open: (id: EditorId, path: string, base?: string): Promise<boolean> => ipcRenderer.invoke("editors:open", id, path, base),
  },
  pickFolder: (): Promise<string | null> => ipcRenderer.invoke("pick-folder"),
  /** Native multi-select file picker; [] when cancelled. */
  pickFiles: (): Promise<PickedFile[]> => ipcRenderer.invoke("pick-files"),
  /** Native multi-select folder picker, each folder described as an attachment; [] when cancelled. */
  pickFolders: (): Promise<PickedFile[]> => ipcRenderer.invoke("pick-folders"),
  /** The path of a VS Code theme file the user chose, or null if they cancelled. The path alone —
   *  the server reads and translates it, so no theme bytes cross this boundary. */
  pickThemeFile: (): Promise<string | null> => ipcRenderer.invoke("pick-theme-file"),
  /** A downscaled data: URL for an image attachment, or null for anything that is not a readable
   *  image. The renderer cannot read the file itself, and CSP forbids `file://` — this is the only
   *  way an attachment is ever seen rather than merely named. */
  attachmentThumbnail: (path: string, size?: "tile" | "shelf" | "card" | "card-top"): Promise<string | null> => ipcRenderer.invoke("attachment-thumbnail", path, size),
  /** Hand an attachment to the app the user reads that type in. For the files Realm cannot draw —
   *  a PDF, a spreadsheet, source — where the alternative is a tile that does nothing. Refused in
   *  main for an extension its mime table does not know; see `openablePath`. */
  openAttachment: (path: string): Promise<void> => ipcRenderer.invoke("attachment:open", path),
  /** Write text the renderer composed to a file the USER names in a native dialog; the saved path,
   *  or null when they cancelled. No destination crosses this bridge — only a suggested filename,
   *  which main reduces to a bare basename before it becomes a `defaultPath`. */
  saveText: (input: { name: string; text: string }): Promise<string | null> => ipcRenderer.invoke("save-text", input),
  /** A picture for a shared page as a data: URL main re-encoded at the page's size, or null for
   *  anything that is not a readable image. The renderer never reads the file's own bytes. */
  shareImage: (path: string): Promise<string | null> => ipcRenderer.invoke("share:image", path),
  /** Print a chat's page as `<name>.pdf` and open the share sheet on it at `at`; where there is no
   *  share sheet, save it where the person says (main/share-pdf.ts). Null when nothing was made. */
  shareSessionPdf: (name: string, html: string, at?: { x: number; y: number }): Promise<{ ok: true; path: string; via: "menu" | "saved" } | { ok: false; reason: string } | null> =>
    ipcRenderer.invoke("session:share-pdf", name, html, at),
  /** Single-image picker for the icon picker's "Uploaded" tab; null when cancelled. */
  pickIconImage: (): Promise<PickedFile | null> => ipcRenderer.invoke("pick-icon-image"),
  compressIconImage: (path: string): Promise<PickedFile | null> => ipcRenderer.invoke("compress-icon-image", path),
  /** Local media the transcript draws inline. Only `stat` and `poster` cross IPC — the bytes are
   *  streamed over `realm-media://`, which is what lets a video seek instead of arriving whole. */
  media: {
    /** Which of these candidate paths are really media files on disk. Everything else is dropped,
     *  so a path guessed out of an agent's prose costs one stat and draws nothing. */
    stat: (candidates: readonly string[]): Promise<(MediaFile | null)[]> => ipcRenderer.invoke("media:stat", candidates),
    /** A QuickLook poster frame (data: URL) for a video, or null when macOS has none. */
    poster: (path: string): Promise<string | null> => ipcRenderer.invoke("media:poster", path),
    reveal: (path: string): Promise<void> => ipcRenderer.invoke("media:reveal", path),
    open: (path: string): Promise<void> => ipcRenderer.invoke("media:open", path),
    /** A video the player could not decode: whether ffmpeg is here, and a playable copy's path. */
    canTranscode: (): Promise<boolean> => ipcRenderer.invoke("media:can-transcode"),
    transcode: (path: string): Promise<string> => ipcRenderer.invoke("media:transcode", path),
  },
  /**
   * Any file the app is already LISTING — a Library row, a session's outputs — rather than a path an
   * agent happened to mention.
   *
   * Separate from `media` on purpose. That surface admits only what a media element can decode,
   * because it is asked about paths harvested out of prose; these are asked about rows the profile's
   * own artifact index recorded, so the gate is "is this on disk" rather than "is this an mp4". A
   * `.ts` file is a real thing to reveal in the Finder and the media gate is right to refuse it.
   *
   * Nothing here executes a file: handing one to the app that opens it stays behind `openAttachment`,
   * whose mime table exists because macOS `open` runs an `.app`. `saveCopy` writes only where a
   * native dialog the user answered put it — no destination crosses this bridge.
   */
  files: {
    /** Size, mtime and birthtime, or null when nothing is there — which is how a preview learns to say
     *  the file is gone instead of drawing three actions that would each fail in turn. */
    stat: (path: string): Promise<{ path: string; size: number; mtimeMs: number; birthtimeMs: number } | null> => ipcRenderer.invoke("files:stat", path),
    /** The file's text, up to the documents pane's ceiling; null when it is not there (main/read-text.ts). */
    readText: (path: string): Promise<{ ok: true; text: string } | { ok: false; reason: "large" | "binary" } | null> =>
      ipcRenderer.invoke("files:read-text", path),
    /** `length` bytes from `start`, fewer at the end of the file, at most 1 MB; null when it is not a
     *  regular file (main/read-text.ts). What a card draws a text or PDF preview from. */
    readRange: (path: string, start: number, length: number): Promise<Uint8Array | null> =>
      ipcRenderer.invoke("files:read-range", path, start, length),
    /** One folder under `root`, newest first — the session file browser's whole data source. Null
     *  when the folder cannot be read or the path points outside the root it was given. */
    browse: (root: string, dir: string): Promise<{ dir: string; truncated: boolean;
      entries: { path: string; name: string; isDir: boolean; size: number; mtimeMs: number }[] } | null> =>
      ipcRenderer.invoke("files:browse", root, dir),
    /** A readable picture of the file (a decoded image, or QuickLook's render of a PDF, a sheet, a
     *  page of source), as a data: URL. Null for a type macOS has no generator for. `page` is the
     *  media viewer's window-sized render. */
    preview: (path: string, size?: "page"): Promise<string | null> => ipcRenderer.invoke("files:preview", path, size),
    /** Select it in the Finder. `~/…` is the home folder and a relative path is relative to `base`,
     *  as an agent writes them; false when nothing is there. */
    reveal: (path: string, base?: string): Promise<boolean> => ipcRenderer.invoke("files:reveal", path, base),
    /** The absolute path of what is there, read as an agent writes a path — `~/…`, relative to
     *  `base`, a `file://` URL, `out.ts:42` — or null when nothing is. */
    resolve: (path: string, base?: string): Promise<string | null> => ipcRenderer.invoke("files:resolve", path, base),
    /** The Finder's own icon (Explorer's on Windows) as a data URL; null where there is none. */
    fileManagerIcon: (): Promise<string | null> => ipcRenderer.invoke("files:file-manager-icon"),
    /** Copy it where the user points; the saved path, or null when they cancelled. */
    saveCopy: (path: string): Promise<string | null> => ipcRenderer.invoke("files:save-copy", path),
    /** A PNG the renderer drew (the media viewer's marked copy, a board screen's picture), saved where
     *  the user points under `name`, with `note` as the panel's message; the saved path, or null when
     *  they cancelled. */
    saveImage: (bytes: Uint8Array, name: string, note?: string): Promise<string | null> => ipcRenderer.invoke("files:save-image", bytes, name, note),
    /** Typeset a text file the documents pane opens as a PDF, and save it where the user points; the
     *  saved path, or null when nothing was saved (main/print-pdf.ts). */
    savePdf: (path: string): Promise<string | null> => ipcRenderer.invoke("files:save-pdf", path),
    /** macOS's Quick Look panel for the file — what Space does in the Finder (main/file-actions.ts). */
    quickLook: (path: string, base?: string): Promise<void> => ipcRenderer.invoke("files:quick-look", path, base),
    /** Hand a PDF to Preview — which prints it, fills its forms and signs it, none of which Realm's own
     *  viewer does. Main re-gates the path and refuses anything that is not a PDF. */
    openInPreview: (path: string): Promise<void> => ipcRenderer.invoke("files:open-in-preview", path),
    /** The system Share menu for the file, at a point in the window. */
    share: (path: string, at: { x: number; y: number }, base?: string): Promise<void> => ipcRenderer.invoke("files:share", path, at, base),
    /** Start an OS drag carrying the file. Call from a `dragstart` the renderer has cancelled. */
    startDrag: (path: string): void => ipcRenderer.send("files:drag-start", path),
  },
  /** Realm's theme preference, for the window's native appearance (main/appearance.ts). */
  setAppearance: (pref: string): void => ipcRenderer.send("appearance:set", pref),
  /** The colours the theme resolved to, for the next window's boot mark (main/boot-colors.ts). */
  setBootColors: (colors: BootColors): void => ipcRenderer.send("boot-colors:set", colors),
  /** What's new (main/whats-new.ts): this version's notes; whether this window should open them
   *  unasked (true once, after an update); and that they were seen. */
  whatsNew: {
    notes: (): Promise<WhatsNew> => ipcRenderer.invoke("whats-new:notes"),
    claim: (): Promise<boolean> => ipcRenderer.invoke("whats-new:claim"),
    seen: (): Promise<void> => ipcRenderer.invoke("whats-new:seen"),
  },
  /** The Dock icon chosen in Settings ▸ App (main/app-icon.ts). `set` hands main the picture's bytes,
   *  which it puts on the Dock and keeps for the next launch; false when main refused them. */
  appIcon: {
    get: (): Promise<string> => ipcRenderer.invoke("app-icon:get"),
    set: (id: string, png: Uint8Array): Promise<boolean> => ipcRenderer.invoke("app-icon:set", id, png),
  },
  /** The person's own backgrounds (main/backgrounds.ts). `pick` opens the system's file dialog; `add`
   *  takes the paths of pictures dropped on the picker. Pictures come back as data: URLs by id. */
  backgrounds: {
    list: (): Promise<BackgroundImage[]> => ipcRenderer.invoke("backgrounds:list"),
    pick: (): Promise<BackgroundsAdded> => ipcRenderer.invoke("backgrounds:pick"),
    add: (paths: string[]): Promise<BackgroundsAdded> => ipcRenderer.invoke("backgrounds:add", paths),
    update: (id: string, patch: Partial<Pick<BackgroundImage, "name" | "effect" | "asIs">>): Promise<BackgroundImage | null> => ipcRenderer.invoke("backgrounds:update", id, patch),
    remove: (id: string): Promise<boolean> => ipcRenderer.invoke("backgrounds:remove", id),
    image: (id: string, size: "thumb" | "full"): Promise<string | null> => ipcRenderer.invoke("backgrounds:image", id, size),
    gif: (id: string): Promise<Uint8Array | null> => ipcRenderer.invoke("backgrounds:gif", id),
    poster: (id: string, jpeg: Uint8Array): Promise<BackgroundImage | null> => ipcRenderer.invoke("backgrounds:poster", id, jpeg),
  },
  /** What a moving background stops for that the page is not told (main/backdrop-state.ts): macOS
   *  Low Power Mode, this window covered or on displays all asleep, and the screen locked. `watch`
   *  asks main to look while a loop plays. */
  backdropState: (): Promise<BackdropState> => ipcRenderer.invoke("backdrop:state"),
  watchBackdrop: (on: boolean): void => ipcRenderer.send("backdrop:watch", on),
  onBackdropState: (cb: (s: BackdropState) => void): (() => void) => {
    const handler = (_e: unknown, s: BackdropState) => cb(s);
    ipcRenderer.on("realm:backdrop-state", handler);
    return () => ipcRenderer.removeListener("realm:backdrop-state", handler);
  },
  /** Describe paths dropped from Finder. The renderer knows a dropped item's NAME and can guess a
   *  mime from it, but it cannot `stat` — so it cannot tell a folder from an extensionless file, and
   *  guessing is what made a dropped folder look like a document. */
  describePaths: (paths: string[]): Promise<PickedFile[]> => ipcRenderer.invoke("describe-paths", paths),
  /** Write a pasted (pathless) file under Realm's home and describe it like a picked one. */
  saveTempAttachment: (name: string, mime: string, bytes: Uint8Array): Promise<PickedFile> => ipcRenderer.invoke("save-temp-attachment", name, mime, bytes),
  /** The real filesystem path behind a dropped File. Electron 32 removed `File.path`; `webUtils` is
   *  its documented replacement and only exists in the preload. Returns "" for a pathless File —
   *  which is exactly how a pasted image announces that it has to be written out first. */
  pathForFile: (file: File): string => { try { return webUtils.getPathForFile(file); } catch { return ""; } },
  /** Native trackpad scroll phases from the macOS helper (may never fire if the helper is absent). */
  onScrollPhase: (cb: (m: ScrollPhaseMessage) => void): (() => void) => {
    const handler = (_e: IpcRendererEvent, m: ScrollPhaseMessage) => cb(m);
    ipcRenderer.on("realm:scroll-phase", handler);
    return () => ipcRenderer.removeListener("realm:scroll-phase", handler);
  },
  /** Dictation's speech helper (main/voice-helper.ts). `microphone` may raise macOS's prompt, and is
   *  only called from the click that starts dictating; `start` answers once the helper is ready, or
   *  why it cannot be. */
  voice: {
    microphone: (): Promise<string> => ipcRenderer.invoke("voice:microphone"),
    start: (): Promise<unknown> => ipcRenderer.invoke("voice:start"),
    command: (command: Record<string, unknown>): void => ipcRenderer.send("voice:command", command),
    audio: (pcm: Uint8Array): void => ipcRenderer.send("voice:audio", pcm),
    stop: (): void => ipcRenderer.send("voice:stop"),
    voices: (): Promise<{ id: string; name: string; language: string }[]> => ipcRenderer.invoke("voice:voices"),
    onEvent: (cb: (event: unknown) => void): (() => void) => {
      const handler = (_e: IpcRendererEvent, event: unknown) => cb(event);
      ipcRenderer.on("realm:voice", handler);
      return () => ipcRenderer.removeListener("realm:voice", handler);
    },
  },
  /** A meeting's transcript (main/voice-helper.ts's TranscriptHelper): "me" is the window's
   *  microphone, sent as `audio("me", …)`; `systemAudio` hears "them" from this Mac's sound output
   *  only where System Audio Recording is already granted, and never asks. */
  transcript: {
    start: (): Promise<unknown> => ipcRenderer.invoke("transcript:start"),
    command: (command: Record<string, unknown>): void => ipcRenderer.send("transcript:command", command),
    audio: (source: string, pcm: Uint8Array): void => ipcRenderer.send("transcript:audio", source, pcm),
    systemAudio: (): void => ipcRenderer.send("transcript:system-audio"),
    stop: (): void => ipcRenderer.send("transcript:stop"),
    onEvent: (cb: (event: unknown) => void): (() => void) => {
      const handler = (_e: IpcRendererEvent, event: unknown) => cb(event);
      ipcRenderer.on("realm:transcript", handler);
      return () => ipcRenderer.removeListener("realm:transcript", handler);
    },
  },
  /** Settings page's macOS Permissions tab (Plan 12 W6). `probe` never triggers a TCC prompt —
   *  tcc.ts's governing rule; `openSettings` takes a ROW id (validated in main against a closed
   *  table), never a URL. */
  permissions: {
    probe: (): Promise<TccRow[]> => ipcRenderer.invoke("tcc:probe"),
    openSettings: (pane: string): Promise<void> => ipcRenderer.invoke("tcc:open-settings", pane),
  },
  /** A real iPhone's picture, live (the phone pane's Show live). `showLive` DOES prompt — macOS's camera
   *  prompt, since it reaches a connected iPhone's screen as a camera — and answers the camera's status
   *  once the person has answered. Refused once, macOS never asks again: the pane then offers the
   *  Camera pane of System Settings through `permissions.openSettings("camera")`. */
  phoneScreen: {
    showLive: (): Promise<string> => ipcRenderer.invoke("phone:show-live"),
  },
  /** Settings ▸ Storage: clear the Service Worker storage (and the caches its workers keep) of these
   *  browser partitions, through the live sessions that own them. Cookies and sign-ins stay. Resolves
   *  the partitions it cleared. The page has asked the person first. */
  storage: {
    clearServiceWorkers: (partitions: string[]): Promise<string[]> => ipcRenderer.invoke("storage:clear-service-workers", partitions),
  },
  /** The `mac` CLI's access (Permissions tab, "Apps on this Mac"). `status` is a `mac doctor` read —
   *  documented never to prompt. `grant` DOES prompt, on purpose: it runs the one read-only command
   *  that raises that capability's macOS dialog and resolves the re-read audit once the user answers,
   *  so it may sit pending for as long as the dialog is up. Both take a CAPABILITY id, never a
   *  command or a URL — main validates it against mac-access.ts's closed table. */
  macAccess: {
    status: (): Promise<MacAccessStatus> => ipcRenderer.invoke("mac:status"),
    grant: (id: string): Promise<MacAccessStatus> => ipcRenderer.invoke("mac:grant", id),
    openSettings: (id: string): Promise<void> => ipcRenderer.invoke("mac:open-settings", id),
    /** The real macOS icon for a capability's app, as a data URL — null where there is no app, or
     *  where its bundle is not installed. */
    appIcon: (id: string): Promise<string | null> => ipcRenderer.invoke("mac:app-icon", id),
    /** Select the .app in Finder — Full Disk Access has no prompt, only a list to drag it into. */
    revealApp: (): Promise<void> => ipcRenderer.invoke("mac:reveal-app"),
  },
  /** Computer control's two grants (Permissions tab). `status` never prompts — it is the same
   *  prompt-free query `permissions.probe` uses. `request` DOES prompt, on purpose and only from a
   *  click on that row, which is why it lives here rather than behind `permissions` (tcc.ts's
   *  no-prompt rule). `request` and `repair` take a ROW id validated in main against a closed set. */
  computerAccess: {
    status: (): Promise<ComputerAccessStatus> => ipcRenderer.invoke("computer:status"),
    request: (id: string): Promise<ComputerAccessStatus> => ipcRenderer.invoke("computer:request", id),
    repair: (id: string): Promise<ComputerAccessStatus> => ipcRenderer.invoke("computer:repair", id),
  },
  /** Settings→App "Updates" row (Plan 15 W1). The gate lives in main (updater.ts): `check` on a
   *  gated build answers the same honest disabled state `status` does — never a fake spinner. */
  updates: {
    status: (): Promise<UpdateStatus> => ipcRenderer.invoke("updates:status"),
    check: (): Promise<UpdateStatus> => ipcRenderer.invoke("updates:check"),
    /** Start a download main knows of and is not running (`available`); any other state answers itself. */
    download: (): Promise<UpdateStatus> => ipcRenderer.invoke("updates:download"),
    install: (): Promise<void> => ipcRenderer.invoke("updates:install"),
    setAutoInstall: (on: boolean): Promise<void> => ipcRenderer.invoke("updates:auto-install", on),
    /** Every change of the updater's state — a download's progress included. */
    onChanged: (cb: (status: UpdateStatus) => void): (() => void) => {
      const handler = (_e: IpcRendererEvent, status: UpdateStatus) => cb(status);
      ipcRenderer.on("updates:changed", handler);
      return () => ipcRenderer.removeListener("updates:changed", handler);
    },
  },
  /** Desktop notifications (the feed's last hop). `show` resolves whether a toast was actually
   *  posted — main suppresses one while the window is focused, and the renderer does not second-guess
   *  that. `onActivate` fires with the ROW ID of a clicked toast; the store owns where that lands. */
  notify: {
    show: (input: { id: string; title: string; body: string | null; spaceId: string | null; sessionId?: string | null; answer?: { sessionId: string; requestId: string } | null }): Promise<boolean> => ipcRenderer.invoke("notify:show", input),
    badge: (count: number): Promise<void> => ipcRenderer.invoke("notify:badge", count),
    onActivate: (cb: (id: string) => void): (() => void) => {
      const handler = (_e: IpcRendererEvent, id: string) => cb(id);
      ipcRenderer.on("realm:notification-activate", handler);
      return () => ipcRenderer.removeListener("realm:notification-activate", handler);
    },
  },
  /** Quit Realm and stop every agent — the tray's own item, offered in the banner when the only way
   *  to finish an update is to stop the server that is still running the old one. Confirms in main
   *  when anything is working, exactly as the tray does. */
  quitAndStopAgents: (): Promise<void> => ipcRenderer.invoke("daemon:quit-and-stop"),
  /** What main knows about the agent server's health: restarting after a crash, given up, or working
   *  against a build this app did not ship. Replayed on every new window. */
  onDaemonState: (cb: (state: { kind: string; attempt?: number; logPath?: string; why?: string }) => void): (() => void) => {
    const handler = (_e: IpcRendererEvent, state: { kind: string; attempt?: number; logPath?: string; why?: string }) => cb(state);
    ipcRenderer.on("daemon:state", handler);
    return () => ipcRenderer.removeListener("daemon:state", handler);
  },
  /** What main last said about the server, asked for: a state main sent before this page was
   *  listening (the first window of a launch that kept an older server) reached nobody. */
  daemonState: (): Promise<{ kind: string; attempt?: number; logPath?: string; why?: string } | null> => ipcRenderer.invoke("daemon:state-now"),
  /** Where the server is now — asked by the RPC client before every redial, because a server main
   *  started after a crash has a new port and token, and the ones on this window's command line are
   *  the old server's. */
  serverEndpoint: (): Promise<{ port: number; token: string } | null> => ipcRenderer.invoke("daemon:endpoint"),
  /** The banner's "Restart Realm's server". */
  restartServer: (): Promise<void> => ipcRenderer.invoke("daemon:restart"),
  /** Whether the window is the key window — the one the keyboard is going to. Main reports it rather
   *  than the page because focus moving into a browser pane blurs the page while the window stays key. */
  onWindowKey: (cb: (key: boolean) => void): (() => void) => {
    const handler = (_e: IpcRendererEvent, key: boolean) => cb(key);
    ipcRenderer.on("window:key", handler);
    return () => ipcRenderer.removeListener("window:key", handler);
  },
  /** The same state, asked for — what a window that opened behind another app learns on mount. */
  isWindowKey: (): Promise<boolean> => ipcRenderer.invoke("window:is-key"),
  /** Whether the window is in native full screen, where it cannot be moved and the page takes its drag
   *  regions away (main/full-screen.ts). */
  onWindowFullScreen: (cb: (fullScreen: boolean) => void): (() => void) => {
    const handler = (_e: IpcRendererEvent, fullScreen: boolean) => cb(fullScreen);
    ipcRenderer.on("window:full-screen", handler);
    return () => ipcRenderer.removeListener("window:full-screen", handler);
  },
  /** The same state, asked for — what a window restored into full screen learns on mount. */
  isWindowFullScreen: (): Promise<boolean> => ipcRenderer.invoke("window:is-full-screen"),
  /** A window per profile (Plan 27 Phase 2). `openProfile` opens the profile in a window of its own,
   *  or brings forward the window already showing it; `focusProfile` answers whether ANOTHER window
   *  shows it (and brings that one forward); `setProfile` tells main which profile this window shows.
   *  The space calls are the same three for a space, which is open in at most one window; `newWindow`
   *  opens one on a space nobody is looking at, and answers false when every space is open. */
  windows: {
    openProfile: (profileId: string): Promise<void> => ipcRenderer.invoke("window:open-profile", profileId),
    focusProfile: (profileId: string): Promise<boolean> => ipcRenderer.invoke("window:focus-profile", profileId),
    setProfile: (profileId: string | null): void => ipcRenderer.send("window:set-profile", profileId),
    openSpace: (spaceId: string): Promise<void> => ipcRenderer.invoke("window:open-space", spaceId),
    focusSpace: (spaceId: string, sessionId?: string, by?: "agent"): Promise<boolean> =>
      ipcRenderer.invoke("window:focus-space", spaceId, sessionId ?? null, by ?? "person"),
    setSpace: (spaceId: string | null): void => ipcRenderer.send("window:set-space", spaceId),
    newWindow: (): Promise<boolean> => ipcRenderer.invoke("window:new"),
    /** First run's sign-in finished in the browser: this window comes forward, when Realm is not in front. */
    raiseAfterSignIn: (): Promise<boolean> => ipcRenderer.invoke("window:raise-after-sign-in"),
    /** A session in a window of its own, or that window brought forward. */
    openSession: (sessionId: string, spaceId: string): Promise<boolean> => ipcRenderer.invoke("window:open-session", sessionId, spaceId),
    /** Whether a session is open in a window of its own — which, if so, main has brought forward. */
    focusSession: (sessionId: string): Promise<boolean> => ipcRenderer.invoke("window:focus-session", sessionId),
    /** Close a session's own window and open the session in the window showing its space. */
    returnSession: (sessionId: string): Promise<void> => ipcRenderer.invoke("window:return-session", sessionId),
    /** The sessions open in windows of their own now, and each time that changes. */
    sessionWindows: (): Promise<string[]> => ipcRenderer.invoke("window:session-windows"),
    onSessionWindows: (cb: (sessionIds: string[]) => void): (() => void) => {
      const handler = (_e: IpcRendererEvent, ids: string[]) => cb(ids);
      ipcRenderer.on("window:session-windows", handler);
      return () => ipcRenderer.removeListener("window:session-windows", handler);
    },
    setSessionTitle: (title: string): void => ipcRenderer.send("window:set-session-title", title),
    drawn: (): void => ipcRenderer.send("window:drawn"),
    unheardPanes: (): Promise<{ spaceId: string; itemId: string; openedBy: string }[]> => ipcRenderer.invoke("window:unheard-panes"),
    /** Main is about to unload this window (main/window-idle.ts). `save` writes its view down, or
     *  answers why the page must stay ("unsaved"); `abort` hears that main called the unload off. */
    onUnload: (save: () => Promise<string | null>, abort: () => void): (() => void) => {
      // A save that throws has written nothing down: the page stays rather than going without its view.
      const handler = () => { void save().catch(() => "unsaved").then((keep) => ipcRenderer.send("window:unload-ready", keep)); };
      const aborted = () => abort();
      ipcRenderer.on("window:unload", handler);
      ipcRenderer.on("window:unload-abort", aborted);
      return () => { ipcRenderer.removeListener("window:unload", handler); ipcRenderer.removeListener("window:unload-abort", aborted); };
    },
  },
  /** The opening (main/first-launch.ts): the see-through layer's page, and the window it hands over to. */
  opening: {
    /** "first" in a window held behind the layer on a first launch, "inside" where the show plays in
     *  the window itself (Linux); undefined otherwise. */
    mode: (arg("realm-opening") || undefined) as "first" | "inside" | undefined,
    /** The window's wall is drawn: main hands the layer this window's rectangle and these colours. */
    drawn: (palette: OpeningPalette, sound: OpeningSound): void => ipcRenderer.send("opening:drawn", palette, sound),
    /** The layer has handed over (or was skipped, or went early): show the line and the button. */
    onHanded: (cb: (h: { skipped: boolean }) => void): (() => void) => {
      const handler = (_e: IpcRendererEvent, h: { skipped: boolean }) => cb(h);
      ipcRenderer.on("opening:handed", handler);
      return () => ipcRenderer.removeListener("opening:handed", handler);
    },
    /** The window's wall is on screen, so the layer can go. */
    shown: (): void => ipcRenderer.send("opening:shown"),
    /** Get started: the opening is over and counts as played. */
    done: (): void => ipcRenderer.send("opening:done"),
    /** Help ▸ Play the Intro, asked of this window. */
    onReplay: (cb: () => void): (() => void) => {
      const handler = () => cb();
      ipcRenderer.on("opening:replay", handler);
      return () => ipcRenderer.removeListener("opening:replay", handler);
    },
    /** The layer's side: the window's rectangle and colours, once its wall is drawn. */
    onReady: (cb: (r: { rect: OpeningRect; palette: OpeningPalette }) => void): (() => void) => {
      const handler = (_e: IpcRendererEvent, r: { rect: OpeningRect; palette: OpeningPalette }) => cb(r);
      ipcRenderer.on("opening:ready", handler);
      return () => ipcRenderer.removeListener("opening:ready", handler);
    },
    /** The window is showing its wall: the layer clears, lets the desktop back and finishes its sound. */
    onRelease: (cb: (r: { skipped: boolean }) => void): (() => void) => {
      const handler = (_e: IpcRendererEvent, r: { skipped: boolean }) => cb(r);
      ipcRenderer.on("opening:release", handler);
      return () => ipcRenderer.removeListener("opening:release", handler);
    },
    handover: (): void => ipcRenderer.send("opening:handover"),
    skip: (): void => ipcRenderer.send("opening:skip"),
    finished: (): void => ipcRenderer.send("opening:finished"),
  },
  /** The person's keybindings, for the menu bar to show and for main to hand their chords to the
   *  page rather than to the menu (main/app-menu.ts). */
  setMenuKeybindings: (rules: unknown[]): void => ipcRenderer.send("menu:keybindings", rules),
  /** A keybinding-catalog command picked from the menu bar. */
  onAppCommand: (cb: (command: string) => void): (() => void) => {
    const handler = (_e: IpcRendererEvent, command: string) => cb(command);
    ipcRenderer.on("app:command", handler);
    return () => ipcRenderer.removeListener("app:command", handler);
  },
  /** A session picked from the menu-bar item while the window was closed. The space rides along
   *  because the session is very often not in the space that happens to be open. */
  onOpenSession: (cb: (target: { sessionId: string; spaceId: string | null }) => void): (() => void) => {
    const handler = (_e: IpcRendererEvent, target: { sessionId: string; spaceId: string | null }) => cb(target);
    ipcRenderer.on("realm:open-session", handler);
    return () => ipcRenderer.removeListener("realm:open-session", handler);
  },
  /** A space's file asked for from the quick chat panel, which has no panes to open it in. */
  onOpenDocument: (cb: (target: { spaceId: string; path: string }) => void): (() => void) => {
    const handler = (_e: IpcRendererEvent, target: { spaceId: string; path: string }) => cb(target);
    ipcRenderer.on("realm:open-document", handler);
    return () => ipcRenderer.removeListener("realm:open-document", handler);
  },
  /**
   * Settings → Sign-ins: the ONLY enrollment path for a browser credential.
   *
   * Read this surface for what is missing. There is no `get`, no `reveal`, no `export`. `add` takes a
   * value and answers with `BrowserCredential`, a type with no field for one; `list` answers with the
   * same. A credential's plaintext travels renderer → main exactly once, at the moment the user types
   * it, and never makes the return trip — not here, not over RPC, not through the MCP gateway.
   */
  credentials: {
    /** Every door names the PROFILE: sign-ins are a profile's own (Plan 27 Phase 2). */
    list: (profileId: string): Promise<BrowserCredential[]> => ipcRenderer.invoke("credentials:list", profileId),
    /** `available`: the OS will encrypt. `canPromptTouchID`: this Mac can actually satisfy a fill. */
    status: (): Promise<{ available: boolean; canPromptTouchID: boolean; canPromptDeviceOwner: boolean; presenceTtlMs: number }> => ipcRenderer.invoke("credentials:status"),
    add: (profileId: string, input: BrowserCredentialInput): Promise<BrowserCredential> => ipcRenderer.invoke("credentials:add", profileId, input),
    remove: (profileId: string, id: string): Promise<boolean> => ipcRenderer.invoke("credentials:remove", profileId, id),
    /** COPY one into another profile; the original stays. Answers with the profile's name. */
    share: (profileId: string, id: string, toProfileId: string): Promise<{ ok: true; profileName: string } | { ok: false; error: string }> =>
      ipcRenderer.invoke("credentials:share", profileId, id, toProfileId),
    /** Resolves the value main actually stored — clamped, so a stale renderer learns the truth. */
    setPresenceTtl: (ms: number): Promise<number> => ipcRenderer.invoke("credentials:set-presence-ttl", ms),
    /** How this profile's sign-ins and passkeys are unlocked. Renderer IPC only — no RPC method or
     *  tool reaches it — and main asks macOS to confirm the user before any weakening. */
    unlockPolicy: (profileId: string): Promise<UnlockPolicyStatus | null> => ipcRenderer.invoke("credentials:unlock-policy", profileId),
    setUnlockPolicy: (profileId: string, policy: UnlockPolicy): Promise<{ ok: true; status: UnlockPolicyStatus } | { ok: false; error: string }> =>
      ipcRenderer.invoke("credentials:set-unlock-policy", profileId, policy),
    /** Settings ▸ Passwords (main/passwords-ipc.ts). `update` takes a value only when one was typed;
     *  `import` opens the system's open panel in main; `reveal` shows a password in a native sheet or
     *  copies it, after macOS confirms the person — and answers only whether that happened. */
    update: (profileId: string, id: string, edit: BrowserCredentialEdit): Promise<BrowserCredential | null> =>
      ipcRenderer.invoke("credentials:update", profileId, id, edit),
    import: (profileId: string): Promise<PasswordImportResult> => ipcRenderer.invoke("credentials:import", profileId),
    reveal: (profileId: string, id: string, action: "show" | "copy"): Promise<PasswordRevealResult> =>
      ipcRenderer.invoke("credentials:reveal", profileId, id, action),
    keychainStatus: (): Promise<KeychainPasswordsStatus> => ipcRenderer.invoke("credentials:keychain-status"),
    /** A store Realm could not read, and where it kept the file: Settings ▸ Passwords says so once. */
    unreadable: (): Promise<{ path: string; at: number } | null> => ipcRenderer.invoke("credentials:unreadable"),
    revealUnreadable: (): Promise<void> => ipcRenderer.invoke("credentials:reveal-unreadable"),
    dismissUnreadable: (): Promise<void> => ipcRenderer.invoke("credentials:dismiss-unreadable"),
    /** Saved passwords the Keychain will not open for Realm right now; `retryKeychain` asks again and
     *  answers whether they are still shut. */
    keychainNeeded: (): Promise<boolean> => ipcRenderer.invoke("credentials:keychain-needed"),
    retryKeychain: (): Promise<boolean> => ipcRenderer.invoke("credentials:retry-keychain"),
    setKeychain: (enabled: boolean): Promise<KeychainPasswordsStatus> => ipcRenderer.invoke("credentials:set-keychain", enabled),
    keychainList: (): Promise<BrowserCredential[]> => ipcRenderer.invoke("credentials:keychain-list"),
    /** Settings ▸ Sign-ins ▸ Security codes (main/security-codes.ts): the switch and which sources
     *  Realm can read. Never a code. */
    codesStatus: (): Promise<SecurityCodesStatus | null> => ipcRenderer.invoke("codes:status"),
    setCodes: (enabled: boolean): Promise<SecurityCodesStatus | null> => ipcRenderer.invoke("codes:set-enabled", enabled),
    /** Settings ▸ Sign-ins ▸ Let agents finish sign-ins (main/agent-signins.ts): the switch and the
     *  last agent fills (site, kind, time, session). Never a value. */
    signinsStatus: (): Promise<AgentSigninsStatus | null> => ipcRenderer.invoke("signins:status"),
    setSignins: (enabled: boolean): Promise<AgentSigninsStatus | null> => ipcRenderer.invoke("signins:set-enabled", enabled),
    neverList: (profileId: string): Promise<string[]> => ipcRenderer.invoke("credentials:never-list", profileId),
    setNever: (profileId: string, origin: string, never: boolean): Promise<string[]> => ipcRenderer.invoke("credentials:set-never", profileId, origin, never),
    fillAllows: (profileId: string): Promise<PasswordFillAllow[]> => ipcRenderer.invoke("credentials:fill-allows", profileId),
    clearFillAllow: (profileId: string, credentialId: string, origin: string): Promise<boolean> =>
      ipcRenderer.invoke("credentials:clear-fill-allow", profileId, credentialId, origin),
  },
  /** Settings → Sign-ins, the passkey half. Read, forget and share only: there is no `add`, because a
   *  passkey is created by a site asking for one and the user answering Touch ID. */
  passkeys: {
    list: (profileId: string): Promise<Passkey[]> => ipcRenderer.invoke("passkeys:list", profileId),
    remove: (profileId: string, id: string): Promise<boolean> => ipcRenderer.invoke("passkeys:remove", profileId, id),
    share: (profileId: string, id: string, toProfileId: string): Promise<{ ok: true; profileName: string } | { ok: false; error: string }> =>
      ipcRenderer.invoke("passkeys:share", profileId, id, toProfileId),
  },
  /**
   * The system clipboard, read only, for the machine pane's Paste row (Plan 25 W7).
   *
   * Through main rather than `navigator.clipboard.readText`, which is gated on a user-gesture
   * heuristic the renderer cannot reliably satisfy from inside a menu selection — a menu click is a
   * gesture, but whether Chromium still counts one whose popover has already closed is not a thing
   * to depend on. There is deliberately no WRITE: nothing here needs to put anything on the user's
   * clipboard, and a renderer that could would be one mistake away from doing it silently.
   */
  clipboard: {
    readText: (): Promise<string> => ipcRenderer.invoke("clipboard:read-text"),
  },
  /** Browser pane (Plan 11 W1): drives the native WebContentsView the main process owns for a
   *  browser item. `setBounds` is per-frame and fire-and-forget; the rest are invokes. */
  browser: {
    create: (id: string, url: string, allowlist: string[] | null): Promise<void> => ipcRenderer.invoke("browser:create", id, url, allowlist),
    destroy: (id: string): Promise<void> => ipcRenderer.invoke("browser:destroy", id),
    retain: (id: string): Promise<void> => ipcRenderer.invoke("browser:retain", id),
    /** Resolves the normalized URL actually loaded, or null when refused (allowlist) / empty. */
    navigate: (id: string, input: string): Promise<string | null> => ipcRenderer.invoke("browser:navigate", id, input),
    nav: (id: string, action: "back" | "forward" | "reload" | "stop"): Promise<void> => ipcRenderer.invoke("browser:nav", id, action),
    /** The typed text as a web search, even when it looks like an address. Null when refused. */
    search: (id: string, query: string): Promise<string | null> => ipcRenderer.invoke("browser:search", id, query),
    /** Pops the OS back/forward menu under a button whose window-relative corner this carries. */
    historyMenu: (id: string, dir: "back" | "forward", at: { x: number; y: number }): Promise<void> =>
      ipcRenderer.invoke("browser:history-menu", id, dir, at),
    setAllowlist: (id: string, allowlist: string[] | null): Promise<void> => ipcRenderer.invoke("browser:set-allowlist", id, allowlist),
    /** `visible`: the view on screen. `shown`: the pane the one showing, a page overlay, a drag or the
     *  mount settle aside — the clock the idle discard runs on. */
    setBounds: (id: string, rect: { x: number; y: number; width: number; height: number }, dpr: number, visible: boolean, shown?: boolean): void =>
      ipcRenderer.send("browser:set-bounds", id, rect, dpr, visible, shown ?? visible),
    /** The corner the pane rounds the view to, in points; sent only when it changes. */
    setRadius: (id: string, radius: number): void => ipcRenderer.send("browser:set-radius", id, radius),
    onState: (cb: (s: BrowserViewState) => void): (() => void) => {
      const handler = (_e: IpcRendererEvent, s: BrowserViewState) => cb(s);
      ipcRenderer.on("realm:browser-state", handler);
      return () => ipcRenderer.removeListener("realm:browser-state", handler);
    },
    /** Arms the element picker; unlike every other member here, it stays pending until the user acts.
     *  `accent` is the user's theme colour, so the picker's overlay is the colour of the app it
     *  belongs to rather than a fixed blue. Optional — main falls back to Realm's default. */
    pickElement: (id: string, accent?: string, design?: DesignTheme, model?: string, selected?: string[]): Promise<BrowserPickedElement | null> =>
      ipcRenderer.invoke("browser:pick-element", id, accent, design, model, selected),
    cancelPick: (id: string): Promise<void> => ipcRenderer.invoke("browser:cancel-pick", id),
    setDesignPending: (id: string, pending: DesignPending | null): Promise<void> => ipcRenderer.invoke("browser:design-pending", id, pending),
    setDesignDots: (id: string, selectors: string[]): Promise<void> => ipcRenderer.invoke("browser:design-dots", id, selectors),
    /** Pending until the user acts in the page's design Ask box; null when the selection goes. */
    waitDesignAsk: (id: string): Promise<DesignAsk | null> => ipcRenderer.invoke("browser:design-wait-ask", id),
    designInspect: (id: string, selector: string): Promise<DesignReread | null> => ipcRenderer.invoke("browser:design-inspect", id, selector),
    designEdit: (id: string, selector: string, edits: DesignEdit[]): Promise<boolean> => ipcRenderer.invoke("browser:design-edit", id, selector, edits),
    setDesignCompare: (id: string, compare: DesignCompare | null): Promise<void> => ipcRenderer.invoke("browser:design-compare", id, compare),
    /** Pending until Escape takes Compare off the page (true), or the page goes (false). */
    waitDesignCompare: (id: string): Promise<boolean> => ipcRenderer.invoke("browser:design-wait-compare", id),
    /** Plan 26 W7d — the picker kept armed. Pending until the user presses Send in the page's toolbar,
     *  or ends it; `dir` is where Send's screenshot of the pins goes (`browsers.screenshotDir`). */
    annotate: (id: string, accent?: string, dir?: string | null): Promise<BrowserAnnotateResult> => ipcRenderer.invoke("browser:annotate", id, accent, dir),
    cancelAnnotate: (id: string): Promise<void> => ipcRenderer.invoke("browser:cancel-annotate", id),
    /** The theme accent main paints the agent's marks — the action ring, the cursor, the
     *  controlled-screen frame — in. A page carries none of Realm's CSS, so main cannot read it and
     *  the renderer has to push it. `send`, not `invoke`, like `setBounds`: nothing waits on a
     *  colour. The accent is one value for the app in main: a window that never sends one gets
     *  whatever accent another window last pushed, and Realm's default blue until any has. */
    setAccent: (accent: string): void => ipcRenderer.send("browser:set-accent", accent),
    /** The link bubble's look (`link-skin.ts`): main draws the bubble over the page, where none of
     *  Realm's CSS reaches, so the renderer resolves its rule and pushes the values. */
    setLinkSkin: (skin: LinkSkin): void => ipcRenderer.send("browser:link-skin", skin),
    /**
     * Plan 23 W4 — downloads the pane blocked, and the user's own consent to fetch one.
     *
     * `saveDownload` is the only way main can learn that a HUMAN wanted a file: `will-download`
     * cannot tell a real click from CDP input, but a page cannot reach the renderer, so a call
     * arriving here is consent the page could not have forged. `dir` comes from the server
     * (`browsers.downloadDir`), never from the page and never composed here.
     */
    blockedDownloads: (id: string): Promise<BlockedDownload[]> => ipcRenderer.invoke("browser:blocked-downloads", id),
    saveDownload: (id: string, blockedId: string, dir: string): Promise<BrowserDownloadResult> =>
      ipcRenderer.invoke("browser:save-download", id, blockedId, dir),
    dismissDownload: (id: string, blockedId: string): Promise<void> => ipcRenderer.invoke("browser:dismiss-download", id, blockedId),
    onDownloadBlocked: (cb: (m: { browserId: string; blocked: BlockedDownload }) => void): (() => void) => {
      const handler = (_e: IpcRendererEvent, m: { browserId: string; blocked: BlockedDownload }) => cb(m);
      ipcRenderer.on("realm:browser-download-blocked", handler);
      return () => ipcRenderer.removeListener("realm:browser-download-blocked", handler);
    },
    /** A passkey request the pane refused, so a sign-in that goes nowhere says why. Every field is
     *  Realm's own — `rpId` is derived from the pane's URL in main, never from the page. */
    onPasskey: (cb: (m: PasskeyNotice) => void): (() => void) => {
      const handler = (_e: IpcRendererEvent, m: PasskeyNotice) => cb(m);
      ipcRenderer.on("realm:browser-passkey", handler);
      return () => ipcRenderer.removeListener("realm:browser-passkey", handler);
    },
    /** A pane's passwords (main/password-autofill.ts): a save offer to show or take down, or the menu's
     *  Manage passwords…. An offer names the site and username, never the password. */
    onPassword: (cb: (m: PasswordPaneEvent) => void): (() => void) => {
      const handler = (_e: IpcRendererEvent, m: PasswordPaneEvent) => cb(m);
      ipcRenderer.on("realm:browser-password", handler);
      return () => ipcRenderer.removeListener("realm:browser-password", handler);
    },
    answerPasswordOffer: (id: string, offerId: string, answer: PasswordSaveAnswer): Promise<boolean> =>
      ipcRenderer.invoke("browser:password-offer", id, offerId, answer),
    /** Plan 26 W7b — the ⋯ menu. `menuState` is read as the menu opens; the rest are its rows. */
    menuState: (id: string): Promise<BrowserMenuState> => ipcRenderer.invoke("browser:menu-state", id),
    goToIndex: (id: string, index: number): Promise<void> => ipcRenderer.invoke("browser:go-to-index", id, index),
    /** `start` is a new query; `next`/`previous` step through the matches it found. */
    find: (id: string, query: string, step: "start" | "next" | "previous"): Promise<void> => ipcRenderer.invoke("browser:find", id, query, step),
    stopFind: (id: string): Promise<void> => ipcRenderer.invoke("browser:stop-find", id),
    /** Open, close or toggle the pane's docked DevTools, or (`state`) only ask; resolves whether they are open. */
    devtools: (id: string, action: "open" | "close" | "toggle" | "state"): Promise<boolean> => ipcRenderer.invoke("browser:devtools", id, action),
    /** Where the pane lays DevTools beside the page, per frame like `setBounds`. */
    setDevToolsBounds: (id: string, rect: { x: number; y: number; width: number; height: number }, dpr: number, visible: boolean): void =>
      ipcRenderer.send("browser:devtools-bounds", id, rect, dpr, visible),
    /** DevTools opened or closed for a pane's page — from its bar, ⌥⌘I in the page, Inspect Element, or the page going. */
    onDevTools: (cb: (m: { browserId: string; open: boolean }) => void): (() => void) => {
      const handler = (_e: IpcRendererEvent, m: { browserId: string; open: boolean }) => cb(m);
      ipcRenderer.on("realm:browser-devtools", handler);
      return () => ipcRenderer.removeListener("realm:browser-devtools", handler);
    },
    onFound: (cb: (m: BrowserFindResult) => void): (() => void) => {
      const handler = (_e: IpcRendererEvent, m: BrowserFindResult) => cb(m);
      ipcRenderer.on("realm:browser-found", handler);
      return () => ipcRenderer.removeListener("realm:browser-found", handler);
    },
    /** ⌘F pressed inside a pane's PAGE, which this window never hears directly. */
    onFindRequest: (cb: (m: { browserId: string }) => void): (() => void) => {
      const handler = (_e: IpcRendererEvent, m: { browserId: string }) => cb(m);
      ipcRenderer.on("realm:browser-find-request", handler);
      return () => ipcRenderer.removeListener("realm:browser-find-request", handler);
    },
    /** Step the page's zoom (or with null, read it); resolves the level it is at afterwards. */
    zoom: (id: string, step: "in" | "out" | "reset" | null): Promise<number> => ipcRenderer.invoke("browser:zoom", id, step),
    print: (id: string): Promise<void> => ipcRenderer.invoke("browser:print", id),
    /** The page in the Mac's default browser. False when it is not an http or https page. */
    openExternal: (id: string): Promise<boolean> => ipcRenderer.invoke("browser:open-external", id),
    setMuted: (id: string, muted: boolean): Promise<void> => ipcRenderer.invoke("browser:set-muted", id, muted),
    /** Plan 26 W7e: show the page at a device preset's width, or (null) fit the pane. */
    setDevice: (id: string, preset: "phone" | "tablet" | "desktop" | null): Promise<void> => ipcRenderer.invoke("browser:set-device", id, preset),
    /** Capture the view into `dir` — the server's `browsers.screenshotDir`, never a path made here. */
    screenshot: (id: string, dir: string): Promise<BrowserScreenshotSaved> => ipcRenderer.invoke("browser:screenshot", id, dir),
    /** The page as it is on screen, for the pane to show while a modal is up. */
    still: (id: string): Promise<string | null> => ipcRenderer.invoke("browser:still", id),
    /** Asks first, in main, with the OS's own dialog; clears the PANE's profile's partition and
     *  resolves whether anything was cleared, and whose. */
    clearData: (id: string): Promise<{ cleared: boolean; profileId: string | null }> => ipcRenderer.invoke("browser:clear-data", id),
    /** Copy the page's site's cookies into another profile's partition — that profile's own copy. */
    shareSignIn: (id: string, toProfileId: string): Promise<BrowserSignInShare> => ipcRenderer.invoke("browser:share-signin", id, toProfileId),
  },
});
