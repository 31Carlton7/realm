import { logUncaught } from "./uncaught";
import { clipboard, app, autoUpdater as electronAutoUpdater, BrowserWindow, dialog, globalShortcut, ipcMain, type IpcMainEvent, type IpcMainInvokeEvent, Menu, nativeImage, nativeTheme, Notification, powerSaveBlocker, safeStorage, screen, session, shell, systemPreferences, Tray, type MenuItemConstructorOptions, type WebContents, powerMonitor, webContents } from "electron";
import { BrowserCredentialInputSchema, DesignCompareSchema, DesignThemeSchema, type DesignEdit, MAX_ELEMENT_CHIPS, PasswordSaveAnswerSchema, newId, parseUnlockPolicy, type UnlockPolicyStatus, type BrowserAction, type BrowserAnnotateResult, type BrowserCredential, type BrowserMenuState, type BrowserScreenshotSaved, type BrowserSignInShare, type MediaFile, type Passkey } from "@realm/contracts";
import { appendFileSync, closeSync, existsSync, mkdirSync, openSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { copyFile, readFile, writeFile } from "node:fs/promises";
import { spawn, execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { homedir, tmpdir } from "node:os";
import { basename, isAbsolute, join } from "node:path";
import { pathToFileURL } from "node:url";
import { serverEntry, spawnDaemon, startServer } from "./server-process";
import { daemonStatePath, defaultRealmHome, forgetDeadServer, readDaemonState, readMaintenance, readStateForPort, realmHomePath } from "./daemon-state";
import { appTokenSha256, liveAppTokenFile, mintAppToken, sealAppToken, unsealAppToken } from "./app-token";
import { callDaemon, daemonModeEnabled, ensureDaemon, followDaemon, probeDaemon, type DaemonEndpoint, type HandoffResult, type HandoffWhy } from "./daemon";
import { SERVER_ENTRY_SUFFIX, STOP_WAIT_MS, realProcessOps, runsServer, stopServerProcess, stopStrayServers, waitForExit } from "./daemon-stop";
import { ProfileDirectory, isBrowserPartition, type ProfileFacts } from "./profile-directory";
import { IncognitoJars, isIncognitoPartition } from "./incognito-jars";
import { decideHandoff, handoffCopy, type DaemonWork } from "./handoff-policy";
import { AGENT_VIEW_BLINK_FEATURES, bundleIdOf, DAEMON_HANDOFF_MODE_DEFAULT, DAEMON_HANDOFF_MODE_KEY, platformCapabilities, resolveHandoffMode, type DaemonState, type MethodResult } from "@realm/contracts";
import { closeDaemonLog, daemonLogPath, launcherLog, openDaemonLog } from "./daemon-log";
import { DaemonSupervisor, type DaemonUiState } from "./daemon-supervisor";
import { SessionTray, traySessions, type TraySession } from "./session-tray";
import { trayIconPath } from "./tray-icon";
import { beforeQuitStep, confirmQuitCopy, decideQuit, lastWindowClosedStep, quitFlagsFor, quitOnSignals, updateOnQuit, type DaemonCounts } from "./quit-policy";
import { clearResidentRelaunch, markResidentRelaunch, takeResidentRelaunch } from "./resident-relaunch";
import { askAppModal, askInSheet } from "./message-box";
import { showLaunchWait } from "./launch-wait";
import { BROWSER_KEEP_HIDDEN_DEFAULT, RESOURCES_ADAPTIVE_DEFAULT, RESOURCES_ADAPTIVE_KEY, WINDOW_UNLOAD_IDLE_DEFAULT, WINDOW_UNLOAD_IDLE_KEY, WINDOWS_OPENED_AT_LAUNCH, DOUBLE_TAP_MODIFIER_DEFAULT, isDoubleTapModifier, isHoldKey, isLinksOpenIn, KEYS_ASSISTANT_DEFAULT, KEYS_ASSISTANT_KEY, KEYS_ASSISTANT_TAKES_TYPING_DEFAULT, KEYS_ASSISTANT_TAKES_TYPING_KEY, KEYS_DOUBLE_TAP_DEFAULT, KEYS_DOUBLE_TAP_KEY, KEYS_DOUBLE_TAP_SIDE_KEY, KEYS_HOLD_KEY, LINKS_OPEN_IN_DEFAULT, MEETING_AUTO_START_DEFAULT, MEETING_AUTO_START_KEY, MEETING_CONSENT_KEY, MEETINGS_OPEN_KEY, meetingConsentAccepted, NOTIFICATIONS_DESKTOP_KEY, POWER_PREVENT_SLEEP_KEY, UPDATES_AUTO_INSTALL_KEY, autoInstallUpdates, type LinksOpenIn } from "@realm/contracts";
import type { BridgeClient } from "./browser-agent-bridge";
import { loginShellPath, mergePath } from "./login-shell-path";
import { refreshedPath, startupLoginPath } from "./login-path-cache";
import { readSwapLevel, swapBrowserSweep, swapWindowIdleMs, type SwapLevel } from "./swap-pressure";
import { startScrollPhaseStream } from "./scroll-phase";
import { startBackdropState, windowFrames, windowNumber } from "./backdrop-state";
import { MeetingWatch, meetingWatchPath, startMeetingWatchHelper } from "./meeting-watch";
import { RealmKeys } from "./realm-keys";
import { AssistantKeys, onPageGone, PageInbox, pageShowsAssistant } from "./assistant-keys";
import { AssistantAutoStart } from "./assistant-auto-start";
import { readFileRange, readTextFile } from "./read-text";
import {
  addBackgrounds, backgroundImageUrl, backgroundLoopFile, listBackgrounds, removeBackground, setBackgroundPoster, updateBackground, type FirstFrame, type Reencode,
} from "./backgrounds";
import { compressIconIfNeeded, describeFiles, existingPath, fileThumbnail, openablePath, quickLookThumbnail, saveTempAttachment, statFile, sweepTempFilesAtLaunch, thumbnailSize, type PickedFile } from "./attachments";
import { shareImage } from "./share-images";
import { clearBrowserPartition, clearServiceWorkers, coverJpeg, createBrowserPane, governBrowserDownloads, shareSiteCookies, type BrowserPane, type DownloadPolicy } from "./browser-pane";
import { labelAppProcesses, type AppProcessLabel } from "./app-metrics";
import { refuseCapture } from "./capture-guard";
import { sameOriginSimulatorInput } from "./simulator-origin";
import { installedVoices, TranscriptHelper, VoiceHelper, voiceHelperPath } from "./voice-helper";
import { guardViewFrames } from "./view-frame-guards";
import { guardAgentViewRequests } from "./agent-view-requests";
import { CardSnapper, openSnapWindow, SNAP_SCALE, type SnapBounds } from "./canvas-snap";
import { blinkSettingsWithoutDnsPrefetch } from "./dns-prefetch";
import { BlockedDownloads, DownloadGovernor, SavedDownloads, retryBlockedDownload } from "./downloads";
import { AGENT_GRACE_MS, HiddenViews, externalBrowserUrl, nextZoomFactor, retainedBudget, searchUrl, type ViewRect } from "./browser-host";
import { clearBrowsingData, saveBrowserScreenshot } from "./browser-controls";
import { BrowserAgentHost } from "./browser-agent-host";
import { AppDriveHost } from "./app-drive";
import { agentViewGestures } from "./agent-view-gestures";
import { registerAppPick } from "./app-pick";
import { startBrowserAgentBridge } from "./browser-agent-bridge";
import { TCC_SETTINGS_URLS, isTccPermissionId, probeTcc, type TccRow } from "./tcc";
import { ComputerUseHelper, axHelperPath, probeGrantsOnce } from "./computer-use-helper";
import { ComputerUseHost } from "./computer-use-host";
import { ComputerDrivingIndicator } from "./computer-driving";
import { ComputerAccess, isComputerAccessId, type ComputerAccessStatus, type ComputerGrantHistory } from "./computer-access";
import {
  MAC_CAPABILITIES, MAC_FALLBACK_DIRS, MAC_SETTINGS_URLS, appBundlePath, isMacCapabilityId, macAccessRows, macGrantArgv, macHostName, macSettingsUrl,
  parseMacDoctor, parseMacVersion, resolveMacBin, type MacAccessHost, type MacAccessStatus,
} from "./mac-access";
import { RealmUpdater, UPDATE_FEED_LIVE, UPDATER_CACHE_DIR_NAME, pruneInstalledDownload, scheduleUpdateChecks, updaterDecision } from "./updater";
import { asarReplaced, readAsarStamp } from "./bundle-swap";
import { SecretStore, SecretStoreError } from "./secret-store";
import { canPromptDeviceOwner, machineId, promptDeviceOwner } from "./device-owner";
import { keychainPolicyStamp, policyStampHelper } from "./policy-stamp";
import { livePresenceStandIn } from "./live-presence";
import { liveScratch, SCRATCH_TITLE } from "./live-scratch";
import { isIdentityProvider } from "./identity-providers";
import { agentHome, agentShellOnOwnersHome, agentUserData, installQuietWindows, QUIET_WINDOW_OPTIONS, QUIET_WINDOWS_ENV, quietKeyable, quietTray, quietWindowsOn } from "./quiet-windows";
import { bringForward, panelIsKey, raiseAfterSignIn, raiseBy, type RaiseBy } from "./bring-forward";
import { ListeningMark, MeetingListening, listeningDot } from "./listening-mark";
import { materialShapes, panelMaterial, type PageShape } from "./panel-material";
import { ASSISTANT_MATERIAL, ASSISTANT_PANEL_SIZE, QUICK_CHAT_PANEL_OPTIONS, QUICK_CHAT_PANEL_SIZE, QUICK_CHAT_SURFACE, QuickChatPanel, QuickChatShortcut, assistantPanelFit, assistantPanelPlace, blurDismisses, quickChatPanelFit, quickChatPanelPlace, quickChatPanelStep, quickChatPanelWaitsForDraw } from "./quick-chat-panel";
import { windowsAboveOrdinary } from "./window-list";
import { PasskeyBroker } from "./passkeys";
import { DesktopNotifier, type DesktopNotificationInput } from "./notify";
import { applyReducedMotion } from "./reduced-motion";
import { SleepGuard } from "./sleep-guard";
import { PRESENCE_POLL_MS, PresenceReporter } from "./presence";
import { installedEditors, openInEditor } from "./editors";
import { InstalledApps, applicationDirs } from "./installed-apps";
import { registerKeyWindowQuery, wireKeyWindow } from "./key-window";
import { registerFullScreenQuery, wireFullScreen } from "./full-screen";
import { popupNativeMenu } from "./native-menu";
import { PasswordAutofill } from "./password-autofill";
import { SecurityCodes, SecurityCodesSetting, codeSourcesFor } from "./security-codes";
import { AgentSignins } from "./agent-signins";
import { registerPasswordsIpc } from "./passwords-ipc";
import { readSecretsFile, setAsideSecretsFile, writeSecretsFile } from "./secrets-file";
import { keychainHelper, keychainSourceFor } from "./keychain-passwords";
import { attachTextContextMenu } from "./text-context-menu";
import { lastPress, windowOpenTarget, type LastPress } from "./link-open";
import { appMenuTemplate, CHANGELOG_URL, pageChords, shouldPageOwn } from "./app-menu";
import { readWindowState, restoredBounds, trackWindowState, windowStateFileName, type SavedWindow } from "./window-state";
import { PaneWindows, SESSION_WINDOW_SIZE, WindowRegistry, cascadeFrom, readSavedWindows, sessionWindowPlace, spaceForNewWindow, splitLaunch, windowTitle, windowsToRestore, writeSavedWindows, type RestoredWindow } from "./window-registry";
import { WindowIdle, busySpaces, canBeSeen, pageFailed, pageLoaded, paneSpace, sendOnceUp, sharesRenderer, unloadAnswer, wakeForWork, wakesWindows, type IdleKeep, type WindowFrame } from "./window-idle";
import { endRenderer } from "./pane-health";
import { registerFileActions } from "./file-actions";
import { registerPdfExport } from "./print-pdf";
import { registerSharePdf } from "./share-pdf";
import { AppIconStore, registerAppIcon } from "./app-icon";
import { registerAppearance, savedAppearance } from "./appearance";
import { bootColorsFor, registerBootColors } from "./boot-color-store";
import { registerPageAccent } from "./page-accent";
import { titleBarOverlay, windowChrome } from "./window-chrome";
import { windowArguments } from "./window-args";
import { OPENING_LAYER_OPTIONS, Opening, PLAYED_FILE, firstWindowPlace, openingMotionAsked, openingOn, type HeldWindow } from "./first-launch";
import type { OpeningPalette, OpeningSound } from "../renderer/src/opening/types";
import { registerWhatsNew, WhatsNewState } from "./whats-new";
import { DEFAULT_KEYBINDINGS, KeybindingSchema, QUICK_CHAT_HIDE_FROM_SHARING_KEY, QUICK_CHAT_SHORTCUT_KEY, quickChatHiddenFrom, quickChatShortcutFrom, type AssistantPageAction, type Keybinding, type QuickChatShortcutState } from "@realm/contracts";
import { browseFolder, type BrowseResult } from "./browse";
import { handleBackgroundProtocol, handleMediaProtocol, mediaPoster, registerMediaScheme, servablePath, statMedia } from "./media";
import { findFfmpeg, playableCopy } from "./media-proxy";

logUncaught();

/* `realm-media://` has to be declared privileged before `app.ready`, which is why this is a
   top-level statement rather than a line in `whenReady` — Electron ignores the registration
   afterwards, and the failure mode is a scheme that silently serves nothing. The handler that
   actually reads files is installed in `whenReady`, once the server has told us where home is. */
registerMediaScheme();

/** What this OS can do for Realm (packages/contracts/src/platform.ts) — read here, by the server, and by
 *  the renderer through the preload, so a feature that does not exist here is gated in one place. */
const platform = platformCapabilities(process.platform);
/** A live check's app, which nobody at the Mac sees or hears (quiet-windows.ts). Before anything
 *  else here, so its Chromium switches land before `ready` and its patches before the first window. */
const quiet = quietWindowsOn({ packaged: app.isPackaged, env: process.env });
if (quiet) installQuietWindows();
else delete process.env[QUIET_WINDOWS_ENV];
const agentUserDataDir = agentUserData({
  packaged: app.isPackaged, env: process.env, appPath: app.getAppPath(), tmpDir: tmpdir(),
  userData: app.getPath("userData"), defaultUserData: join(app.getPath("appData"), app.name),
});
if (agentUserDataDir) app.setPath("userData", agentUserDataDir);
const agentHomeDir = agentHome({ packaged: app.isPackaged, env: process.env, appPath: app.getAppPath(), tmpDir: tmpdir(), defaultHome: defaultRealmHome() });
if (agentHomeDir) {
  // Read by `realmHomePath` and passed on to the server, so neither ever looks at the default home.
  process.env.REALM_HOME = agentHomeDir;
  // One home per checkout, so Laya installing itself in each would fill the disk (layaAutoInstallOn).
  process.env.REALM_NO_LAYA_AUTO_INSTALL = "1";
  launchLog(`[home] ${agentHomeDir}: started from an agent's shell, so not the default home, whose server is the owner's`);
}
/** A launcher line, to the console and to `launcher.log` in the home this launch resolved — after
 *  `agentHome`, so an agent's run writes into its own scratch home (daemon-log.ts). */
function launchLog(...parts: unknown[]): void { launcherLog(realmHomePath(), ...parts); }
// Windows shows a notification only for an app it can name, and names it by this id — the appId
// electron-builder registers the Start menu shortcut under.
if (process.platform === "win32") app.setAppUserModelId("co.charmtechnologies.realm");

/** The server child, in the non-daemon shape: a process this one owns and SIGTERMs on quit. */
let serverChild: import("node:child_process").ChildProcess | null = null;
/** The daemon, when we are the launch that started it. Deliberately NOT the liveness signal — the
 *  whole point of a daemon is that the next launch adopts one it has no handle for, so supervision
 *  goes through the bridge and the recorded pid instead. Held only so a `Quit Realm & stop agents`
 *  in the same session as the spawn does not have to go back to the file for a pid. */
let daemonChild: import("node:child_process").ChildProcess | null = null;
/** Watches the daemon through the bridge, and brings it back when it dies. Null in the non-daemon
 *  shape, where the server child's own `exit` would be the signal and there is nothing to restart. */
let daemonSupervisor: DaemonSupervisor | null = null;
/** Set when the launcher adopted a daemon this build did not ship, because the user chose to keep it
 *  working. The renderer refuses to start new sessions while it is set. */
let staleDaemon: "bundle" | "protocol" | null = null;
/** The last thing said about the server's health, replayed to every window that opens — a banner
 *  that only appears if you happened to have a window open when the event fired is a banner that
 *  lies by omission. */
let lastDaemonState: DaemonUiState | null = null;
function publishDaemonState(state: DaemonUiState) {
  lastDaemonState = state;
  for (const w of BrowserWindow.getAllWindows()) w.webContents.send("daemon:state", state);
}
/** The three facts about the server, kept so a window recreated from the tray or the dock can be
 *  built without going back through the launcher. */
let serverInfo: { port: number; home: string; token: string } | null = null;
/** RPC over the bridge's socket, for the questions main asks on its own behalf: the tray's counts,
 *  and the window flag the server refuses browser ops by. Null while the bridge is down. */
let bridgeClient: BridgeClient | null = null;

/** Ask realm-server something: on the bridge when it is up, and on a socket of its own before then —
 *  the window's first browser panes ask whose they are before the bridge has connected. */
async function askServer(method: string, params: unknown): Promise<unknown> {
  if (bridgeClient) return bridgeClient.call(method, params);
  const endpoint = serverEndpoint();
  if (!endpoint) throw new Error("Realm is still starting up");
  return callDaemon({ port: endpoint.port, token: endpoint.token }, method, params, 5_000);
}

/**
 * `serverInfo`, moved to wherever realm-server is now. A server the supervisor (or the banner's
 * Restart) started after a crash has its own port and token, written to `daemon.json` and nowhere
 * else; the bridge asks this before every dial and each window before every redial, so whatever was
 * attached to the old server finds the new one by itself.
 */
function serverEndpoint(): { port: number; home: string; token: string } | null {
  if (!serverInfo) return null;
  const now = followDaemon(serverInfo, readDaemonState(serverInfo.home));
  if (now.port !== serverInfo.port || now.token !== serverInfo.token) {
    launchLog(`[daemon] realm-server is on port ${now.port} now`);
    serverInfo = { ...serverInfo, ...now };
  }
  return serverInfo;
}

/**
 * Profiles as main needs them (profile-directory.ts): each one's browser partition and name, and which
 * one kept the jar every pane used to share. Asked at launch, again on `profiles.changed`, and on a
 * miss. A profile that disappears was deleted, and what main holds for it goes with it.
 */
const profileDirectory = new ProfileDirectory({
  fetch: () => askServer("profiles.list", {}),
  onRemoved: (profile) => forgetProfile(profile),
});

/** A profile id as the renderer names one. Not a lookup — the store answers an unknown profile with
 *  nothing — only a guard against a value that is not an id at all. */
const profileArg = (v: unknown): string => (typeof v === "string" && /^[0-9A-Za-z]{1,64}$/.test(v) ? v : "");

/** Whose a browser pane is: the profile that owns its view's partition — each profile's is its own,
 *  and the view was made in its space's profile's (`browser:create`). Read off the view itself, so a
 *  view rebuilt in another profile's jar can never be mistaken for its old profile's. What the passkey
 *  broker and the fill op read to find a pane's keys and sign-ins: a pane's secrets are its profile's. */
function profileOfPane(browserId: string): string | null {
  const partition = paneFor(browserId)?.partitionOf(browserId);
  return partition ? profileDirectory.byPartition(partition)?.id ?? null : null;
}

/** The in-memory jars incognito tabs share, one per profile (incognito-jars.ts). An incognito pane's
 *  partition is no profile's, so `profileOfPane` answers null for it and every path that writes a
 *  passkey, a password or a cookie into a profile finds no profile to write to. */
const incognitoJars = new IncognitoJars((partition) => session.fromPartition(partition));
const isIncognitoPane = (browserId: string): boolean => isIncognitoPartition(paneFor(browserId)?.partitionOf(browserId));
/** The profile whose saved passwords an incognito pane's password menu offers, for reading only. */
const incognitoOwnerOf = (browserId: string): string | null => {
  const partition = paneFor(browserId)?.partitionOf(browserId);
  return isIncognitoPartition(partition) ? incognitoJars.ownerOf(partition) : null;
};

/** Whose browser this is, asked of the server (`browsers.profile`). Null for a pane, space or profile
 *  that is gone — such a pane gets no view rather than a guess at whose cookies to give it. */
async function browserOwner(browserId: string): Promise<{ profileId: string; partition: string; spaceId: string | null; incognito: boolean } | null> {
  try {
    const r = (await askServer("browsers.profile", { browserId })) as { profileId?: unknown; partition?: unknown; spaceId?: unknown; incognito?: unknown } | null;
    // A server from before `spaceId` was answered leaves the space unknown: the view is made where asked.
    return typeof r?.profileId === "string" && isBrowserPartition(r.partition)
      ? { profileId: r.profileId, partition: r.partition, spaceId: typeof r.spaceId === "string" ? r.spaceId : null, incognito: r.incognito === true } : null;
  } catch { return null; }
}

/** Every space with its name and profile, as main last heard — what the windows are titled by. */
let spaceNames: { id: string; profileId: string; name: string }[] = [];
/** Each session window's session title, as its page last said. */
const sessionTitles = new Map<string, string>();

/** Every window hears which sessions are open in windows of their own: the space's window takes
 *  their panes away, and a click on one brings its window forward. */
function tellSessionWindows(): void {
  const open = windows.openSessions();
  for (const id of [...sessionTitles.keys()]) if (!open.includes(id)) sessionTitles.delete(id);
  for (const win of windows.all()) if (!win.webContents.isDestroyed()) win.webContents.send("window:session-windows", open);
}

/** A window titled by the space it shows (`windowTitle`). A live check's window keeps saying it is
 *  scratch. */
function titleWindow(win: BrowserWindow): void {
  // A session window is titled by its session, as its page last said, else by the session's space.
  const session = windows.sessionOf(win);
  const title = (session ? sessionTitles.get(session) : undefined)
    ?? windowTitle(session ? windows.sessionSpaceOf(win) : windows.spaceOf(win), windows.showing(win), spaceNames, (id) => profileDirectory.get(id)?.name);
  win.setTitle(liveScratch({ packaged: app.isPackaged, env: process.env }) ? `${title} — ${SCRATCH_TITLE}` : title);
}

/** Every window titled as the names stand now — a space or profile renamed re-titles its window. */
function retitleWindows(): void {
  for (const win of windows.all()) titleWindow(win);
}

async function refreshSpaceNames(): Promise<void> {
  spaceNames = await listSpaces();
  retitleWindows();
}

/** A deleted profile: its panes close, its partition's cookies, site data and cache are cleared — a
 *  jar nobody can open again must not keep anybody signed in — and its saved sign-ins and passkeys go.
 *  Copies it shared stay with the profiles they were shared into. */
function forgetProfile(profile: ProfileFacts): void {
  // A window opened FOR the profile has nothing left to show; it closes, unless it is the last window.
  // The first window, which was opened for no profile, stays and moves to another profile's space.
  for (const win of windows.all()) if (windows.boundTo(win) === profile.id && windows.size > 1) win.close();
  for (const { pane } of windowPanes.values()) pane.host.destroyPartition(profile.browserPartition);
  void clearBrowserPartition(profile.browserPartition).catch(() => {});
  secrets()?.forgetProfile(profile.id);
}

/**
 * The menu-bar item, up whenever the window is not.
 *
 * It is the only visible thing left after ⌘Q, which is why it exists at all: a person is entitled to
 * know that something is still running and to be able to stop it, and with the window gone there is
 * nowhere else to say either. It wears Realm's flat mark as a template image (tray-icon.ts), so it is
 * there to click even when its title has nothing to report.
 */
function trayImage() {
  const image = nativeImage.createFromPath(trayIconPath({ packaged: app.isPackaged, appPath: app.getAppPath(), resourcesPath: process.resourcesPath }));
  // Off a Mac it is the app icon in colour, at the tray's own size.
  if (process.platform !== "darwin") return image.resize({ width: 32, height: 32 });
  // The file's name already says Template; this says it again for a picture loaded some other way.
  image.setTemplateImage(true);
  return image;
}
const sessionTray = new SessionTray({
  createTray: () => {
    const tray = new Tray(trayImage());
    return {
      setTitle: (t) => tray.setTitle(t),
      setToolTip: (t) => tray.setToolTip(t),
      setContextMenu: (template) => tray.setContextMenu(Menu.buildFromTemplate(template)),
      destroy: () => tray.destroy(),
    };
  },
  actions: {
    reattach: (target) => { void reattach(target); },
    stopAllAgents: () => { void bridgeClient?.call("daemon.stopAgents", {}).catch(() => {}); },
    quitAndStop: () => { void quitAndStopAll(); },
  },
});

/** The counts the tray shows, asked of the daemon. Null when the bridge is down, which the callers
 *  read as "we do not know" rather than as zero — claiming nothing is running is the one wrong answer
 *  here, because it is the answer that makes a quit look safe. */
async function daemonCounts(): Promise<DaemonCounts | null> {
  try {
    // Bounded: a server that has stopped answering can leave the bridge's socket open, and unbounded,
    // the tray's Quit Realm & stop agents waited on it forever — the one quit that frees Realm.app.
    const info = await Promise.race([
      bridgeClient?.call("daemon.info", {}),
      new Promise((_, reject) => setTimeout(() => reject(new Error("daemon.info timed out")), 3_000)),
    ]);
    const r = info as { working?: unknown; needsYou?: unknown; activeRuns?: unknown; programs?: unknown } | undefined;
    if (typeof r?.working !== "number" || typeof r.needsYou !== "number" || typeof r.activeRuns !== "number") return null;
    return { working: r.working, needsYou: r.needsYou, activeRuns: r.activeRuns, ...(typeof r.programs === "number" ? { programs: r.programs } : {}) };
  } catch { return null; }
}

/**
 * Show a toast for a surfaced row while there is no window.
 *
 * The renderer owns this whenever it exists; this is only the resident's half. The user's
 * `notifications.desktop` switch is read from the server rather than assumed, because a person who
 * turned toasts off did not mean "except when the window is closed".
 */
async function residentToast(payload: unknown) {
  const p = payload as { notification?: { id?: unknown; title?: unknown; body?: unknown; spaceId?: unknown; sessionId?: unknown; refId?: unknown } | null; unread?: unknown; answerable?: unknown } | undefined;
  if (typeof p?.unread === "number") desktopNotifier.badge(p.unread);
  const n = p?.notification;
  if (!n || typeof n.id !== "string" || typeof n.title !== "string") return;
  try {
    const enabled = await bridgeClient?.call("settings.get", { key: NOTIFICATIONS_DESKTOP_KEY });
    if ((enabled as { value?: unknown } | null)?.value === false) return;
  } catch { return; }
  const answer = p.answerable === true && typeof n.sessionId === "string" && typeof n.refId === "string" ? { sessionId: n.sessionId, requestId: n.refId } : null;
  desktopNotifier.show({ id: n.id, title: n.title, body: typeof n.body === "string" ? n.body : null,
    spaceId: typeof n.spaceId === "string" ? n.spaceId : null, answer }, "main");
}

/** Refresh the tray from the daemon. Called on every `session.status` and on each reconnect, both of
 *  which are the only ways these numbers change. */
async function refreshTray() {
  if (!sessionTray.showing) return;
  const counts = await daemonCounts();
  if (!counts) return;
  const sessions = await trayCandidates();
  sessionTray.update(counts, sessions);
}

/** Settings ▸ General ▸ Power's "keep the Mac awake" — held here, in main, because agents keep
 *  working with no window open, and only main is there for all of it. */
const sleepGuard = new SleepGuard(powerSaveBlocker);

/** Re-read whether anything is running or waiting, on the same event the tray's counts change on. A
 *  bridge that cannot answer reads as nothing running: with no daemon to ask there are no turns to
 *  keep a Mac awake for, and holding on to a blocker for an answer we cannot get is how one leaks. */
async function refreshSleepGuard() {
  const counts = await daemonCounts();
  sleepGuard.setWorking(counts?.working ?? 0);
  sleepGuard.setWaiting(counts?.needsYou ?? 0);
}

/** How many phones are paired with this Mac (Realm Mobile), asked when main connects and then kept
 *  by `remote.changed`. A server that cannot say has none, as far as the guard is concerned. */
async function readPairedPhones() {
  try {
    const status = await bridgeClient?.call("remote.status", {});
    const phones = (status as { phones?: unknown } | undefined)?.phones;
    sleepGuard.setPhones(Array.isArray(phones) ? phones.length : 0);
  } catch { sleepGuard.setPhones(0); }
}

/** Whether the owner is at this Mac, for Realm Mobile's pushes (Plan 28): the server holds a push back
 *  while they are and sends it at once when they are not. The lock, the idle clock and the windows are
 *  all main's to see, so main is what reports. */
const presence = new PresenceReporter({
  idleSeconds: () => powerMonitor.getSystemIdleTime(),
  windows: () => windows.size,
  send: (away) => (bridgeClient ? bridgeClient.call("remote.away", { away }) : Promise.reject(new Error("realm-server is not connected"))),
});

/** The preference, read from the server when main (re)connects: the renderer pushes changes as they
 *  happen, but a launch with no window, or a daemon restarted under it, has to find out for itself. */
async function readSleepPreference() {
  try {
    const stored = await bridgeClient?.call("settings.get", { key: POWER_PREVENT_SLEEP_KEY });
    sleepGuard.setPreference((stored as { value?: unknown } | null)?.value === true);
  } catch { /* the bridge dropped mid-ask; the next connect asks again */ }
}

/** Settings ▸ General ▸ Meetings' switch, read when main (re)connects for the reason the sleep
 *  preference is. On unless turned off; Linux and Windows have no helper to start. */
async function readMeetingsPreference() {
  if (!platformCapabilities(process.platform).meetings) return;
  try {
    const stored = await bridgeClient?.call("settings.get", { key: MEETINGS_OPEN_KEY });
    meetingWatch.setOpensMeetings((stored as { value?: unknown } | null)?.value !== false);
    const autoStart = (await bridgeClient?.call("settings.get", { key: MEETING_AUTO_START_KEY }) as { value?: unknown } | null)?.value;
    assistantAutoStart.set(typeof autoStart === "boolean" ? autoStart : MEETING_AUTO_START_DEFAULT);
    preparePanel();
  } catch { /* the bridge dropped mid-ask; the next connect asks again */ }
}

/** The sessions worth naming in the menu (`traySessions`). */
async function trayCandidates(): Promise<TraySession[]> {
  try {
    const [rows, spaces] = await Promise.all([
      bridgeClient!.call("sessions.listAll", {}) as Promise<MethodResult<"sessions.listAll">>,
      bridgeClient!.call("spaces.list", {}) as Promise<MethodResult<"spaces.list">>,
    ]);
    return traySessions(rows, spaces);
  } catch { return []; }
}
/** Realm's data directory, as announced by the server on startup. Pasted attachments live under it. */
let realmHome: string | null = null;
/**
 * Realm's windows (window-registry.ts): one for the first launch, and one more for each profile opened
 * in a window of its own (Plan 27 Phase 2). Main used to hold a single window and assume it; everything
 * that needs "the" window outside a renderer's own IPC — the notification gate, a toast click, the tray,
 * a second launch, Realm driving its own interface — asks the registry for the one used last.
 */
const windows = new WindowRegistry<BrowserWindow>();
/** A window's size where nothing was saved, and the least it may be. */
const WINDOW_SIZE = { width: 1400, height: 900, minWidth: 900, minHeight: 600 };
/** Each window's browser-pane views (Plan 11 W1), by window id. A view composites into ONE window, so
 *  an IPC acts on its sender's views, and an agent's op finds the window holding the view it names. */
const windowPanes = new Map<number, { win: BrowserWindow; pane: BrowserPane }>();

/** The views of the window an IPC came from. */
function senderPane(sender: WebContents): BrowserPane | null {
  const win = BrowserWindow.fromWebContents(sender);
  return win ? windowPanes.get(win.id)?.pane ?? null : null;
}
/** Whether an IPC came from a window with panes, not the quick-chat panel or anything else. */
const fromWindow = (sender: unknown): boolean => senderPane(sender as WebContents) !== null;
/** The window and views holding a live view for this browser — the sender's, if it holds it, so the
 *  window a person is acting in always wins. Null when no window has it. */
function holderOf(browserId: string, sender?: WebContents): { win: BrowserWindow; pane: BrowserPane } | null {
  const own = sender ? BrowserWindow.fromWebContents(sender) : null;
  const first = own ? windowPanes.get(own.id) : undefined;
  if (first?.pane.hasView(browserId)) return first;
  for (const entry of windowPanes.values()) if (entry.pane.hasView(browserId)) return entry;
  return null;
}
const paneFor = (browserId: string, sender?: WebContents): BrowserPane | null => holderOf(browserId, sender)?.pane ?? null;

/**
 * Settings ▸ RAM's browser policy as the server's clock last sent it (`policy: true`): how many hidden
 * panes stay loaded, and whether a hidden pane is ever discarded. The off-screen budget for unmounted
 * panes follows it. Until the first tick, the defaults.
 */
let browserPolicy = { keepHidden: BROWSER_KEEP_HIDDEN_DEFAULT, never: false };
const liveHiddenKeepMs = liveScratch({ packaged: app.isPackaged, env: process.env })?.hiddenKeepMs ?? null;
const liveThrottleAfterMs = liveScratch({ packaged: app.isPackaged, env: process.env })?.throttleAfterMs ?? null;
/** Every window's hidden browser panes, ranked and budgeted as one. */
const hiddenViews = new HiddenViews({
  limit: () => retainedBudget(browserPolicy),
  ...(liveHiddenKeepMs !== null ? { maxAgeMs: liveHiddenKeepMs } : {}),
  ...(liveThrottleAfterMs !== null ? { throttleAfterMs: liveThrottleAfterMs } : {}),
});

/**
 * Discard the browser views hidden longer than `hiddenMs` across every window, keeping the
 * `keepHidden` most recently hidden of them all while under the age limit (`HiddenViews.sweep`).
 * realm-server's clock asks for this, with the window its setting and the Mac's memory pressure
 * decide; the Memory page's button asks with 0, 0.
 */
async function sweepBrowsers(params: unknown): Promise<{ discarded: string[]; kept: { id: string; reason: string }[] }> {
  const p = (params ?? {}) as { hiddenMs?: unknown; keepHidden?: unknown; policy?: unknown };
  const hiddenMs = typeof p.hiddenMs === "number" && p.hiddenMs >= 0 ? p.hiddenMs : Number.POSITIVE_INFINITY;
  const keepHidden = typeof p.keepHidden === "number" && p.keepHidden >= 0 ? Math.floor(p.keepHidden) : Number.POSITIVE_INFINITY;
  // The clock's own sweep carries the policy; the Memory page's button (everything, now) does not.
  if (p.policy !== true) return hiddenViews.sweep({ hiddenMs, keepHidden, keepRunning: browserPolicy.never });
  // The clock's sweep follows the kernel's pressure; swap tightens it further (swap-pressure.ts).
  const swapped = swapBrowserSweep({ hiddenMs, keepHidden }, await adaptiveSwapLevel());
  browserPolicy = { keepHidden: Number.isFinite(swapped.keepHidden) ? swapped.keepHidden : BROWSER_KEEP_HIDDEN_DEFAULT, never: p.hiddenMs === null };
  // "Never discard" is the person keeping hidden pages; it keeps them running too.
  return hiddenViews.sweep({ ...swapped, keepRunning: browserPolicy.never });
}

/** The swap level the clock's sweeps are tightened by, "normal" when Settings ▸ RAM's Adapt to memory
 *  pressure is off (the server's own adapting follows the same switch). */
async function adaptiveSwapLevel(): Promise<SwapLevel> {
  const stored = ((await askServer("settings.get", { key: RESOURCES_ADAPTIVE_KEY }).catch(() => null)) as { value?: unknown } | null)?.value;
  const adaptive = typeof stored === "boolean" ? stored : RESOURCES_ADAPTIVE_DEFAULT;
  return adaptive ? readSwapLevel() : "normal";
}

/**
 * Settings ▸ RAM's window policy as the server's clock last sent it: whether Unload idle windows is on,
 * and the spaces with a session working or waiting, whose windows stay loaded. Until the first tick,
 * the default and none.
 */
let windowPolicy = { unloadIdle: WINDOW_UNLOAD_IDLE_DEFAULT, busySpaces: new Set<string>() };
const liveWindowIdleMs = liveScratch({ packaged: app.isPackaged, env: process.env })?.windowIdleMs ?? null;
/** How long a window's page may take to write down its view; one that has not answered by then stays. */
const UNLOAD_SAVE_MS = 3_000;
/** How long a window brought back waits for its page before what was waiting on it goes ahead. */
const RELOAD_WAIT_MS = 15_000;
/** The space each unloaded window showed, by its webContents, for its page to land on when it loads
 *  again (`window:land`). */
const unloadedLand = new Map<number, string>();
/** Where macOS has each window and what covers it, by window number, as the latest sweep found it. */
let sweepFrames: Map<number, WindowFrame> | null = null;

/** An agent's op reached one of this window's browser panes within the grace the hidden-pane sweep
 *  gives one (`AGENT_GRACE_MS`). */
function agentDriving(win: BrowserWindow): boolean {
  const at = windowPanes.get(win.id)?.pane.host.lastAgentAt() ?? 0;
  return at > 0 && Date.now() - at < AGENT_GRACE_MS;
}
const audible = (win: BrowserWindow): boolean => win.webContents.isCurrentlyAudible() || (windowPanes.get(win.id)?.pane.audible() ?? false);
const listening = (win: BrowserWindow): boolean => voice.holds(win.webContents) || transcript.holds(win.webContents);

function idleKeep(win: BrowserWindow): IdleKeep | null {
  if (win.isFocused()) return "focused";
  const front = windows.primary();
  if (win === front && win.isVisible() && !win.isMinimized()) return "front";
  const displayOf = (w: BrowserWindow) => screen.getDisplayMatching(w.getBounds()).id;
  const frame = sweepFrames?.get(windowNumber(win) ?? -1) ?? null;
  if (canBeSeen({ visible: win.isVisible(), minimized: win.isMinimized(), display: displayOf(win), frame }, front && !front.isDestroyed() ? displayOf(front) : null)) return "visible";
  if (agentDriving(win) || computerDriving.showing) return "agent";
  const space = windows.spaceOf(win);
  if (space && windowPolicy.busySpaces.has(space)) return "working";
  if (audible(win)) return "audio";
  if (listening(win)) return "listening";
  // Ending a renderer ends every page in its process, so one this window shares is left alone.
  if (sharesRenderer(win.webContents, webContents.getAllWebContents())) return "shared";
  return null;
}

/** Unload a window's page: it writes down its view and each reader's place, the views on screen are
 *  hidden as a pane unmounting would hide them, and its renderer process ends. The window stays.
 *  Answers why it stayed instead: its page holds work kept nowhere else, or it was focused while it
 *  saved. */
async function unloadWindow(win: BrowserWindow): Promise<IdleKeep | null> {
  const wc = win.webContents;
  const space = windows.spaceOf(win);
  if (space) unloadedLand.set(wc.id, space);
  const answer = unloadAnswer(ipcMain, wc, UNLOAD_SAVE_MS);
  wc.send("window:unload");
  const refused = await answer;
  const kept = win.isDestroyed() ? "focused" : refused ?? (windowIdle.isUnloaded(win) ? null : "focused");
  if (kept !== null) {
    // Called off: this page stays, and nothing it kept for a reload may land on a later one.
    unloadedLand.delete(wc.id);
    if (!wc.isDestroyed()) wc.send("window:unload-abort");
    return kept;
  }
  windowPanes.get(win.id)?.pane.host.parkShown();
  if (appDriveWindow === win.id) { appDriveHost.forget(); appDriveWindow = null; }
  await endRenderer(wc);
  return null;
}

const windowIdle = new WindowIdle<BrowserWindow>({
  now: () => Date.now(),
  keep: idleKeep,
  unload: unloadWindow,
  load: (win) => {
    const wc = win.webContents;
    const loaded = pageLoaded(wc, RELOAD_WAIT_MS);
    // Main's own replay to a new window (`createWindow`): the page that loads has heard nothing yet.
    wc.once("did-finish-load", () => { if (lastDaemonState && !win.isDestroyed()) wc.send("daemon:state", lastDaemonState); });
    wc.reload();
    return loaded;
  },
});

/** A session in some space started work: an unloaded window on that space loads now (`wakeForWork`). */
async function wakeBusyWindows(payload: unknown): Promise<void> {
  const client = bridgeClient;
  if (!wakesWindows(payload) || !client) return;
  const busy = await wakeForWork(windowIdle, {
    windows: windows.all(), spaceOf: (w) => windows.spaceOf(w),
    busySpaces: async () => busySpaces(await client.call("sessions.listAll", {}) as { spaceId: string; status: string }[]),
  });
  if (busy) windowPolicy.busySpaces = busy;
}

/** realm-server's clock: unload every window not focused for `idleMs` that has no reason to stay. A
 *  live check's window stands in for the four hours. */
async function sweepWindows(params: unknown): Promise<{ unloaded: number[]; kept: { id: number; reason: IdleKeep }[] }> {
  const p = (params ?? {}) as { idleMs?: unknown; unloadIdle?: unknown; busySpaces?: unknown };
  if (typeof p.unloadIdle === "boolean") windowPolicy.unloadIdle = p.unloadIdle;
  if (Array.isArray(p.busySpaces)) windowPolicy.busySpaces = new Set(p.busySpaces.filter((x): x is string => typeof x === "string"));
  const idleMs = windowPolicy.unloadIdle ? liveWindowIdleMs ?? (typeof p.idleMs === "number" && p.idleMs >= 0 ? p.idleMs : null) : null;
  if (idleMs === null) return windowIdle.sweep(null);
  const limit = liveWindowIdleMs ?? swapWindowIdleMs(idleMs, await adaptiveSwapLevel());
  sweepFrames = await windowFrames(windows.all().map(windowNumber).filter((n): n is number => n !== null));
  return windowIdle.sweep(limit);
}
if (liveWindowIdleMs !== null) setInterval(() => { void sweepWindows({}); }, 1_000).unref();

/** Every Electron process, named (app-metrics.ts): realm-server's resource report sizes them itself. */
function appProcesses(): AppProcessLabel[] {
  const views = new Map<number, { browserId: string; title: string; hiddenSince: number | null }>();
  for (const { pane } of windowPanes.values()) for (const v of pane.viewProcesses()) views.set(v.pid, { browserId: v.browserId, title: v.title, hiddenSince: v.hiddenSince });
  const titles = new Map<number, string>();
  for (const win of BrowserWindow.getAllWindows()) if (!win.isDestroyed()) titles.set(win.webContents.getOSProcessId(), win.getTitle());
  return labelAppProcesses({ metrics: app.getAppMetrics(), views, windows: titles });
}

/* The element picker over Realm's own window (app-pick.ts): a window says when its person is picking,
   and asks for the picture of a pick — always the window's OWN capture, and never inside a browser
   pane's view. Keyed by the window's webContents, which is the only sender it answers. */
const appPicks = registerAppPick({
  on: (channel, fn) => ipcMain.on(channel, fn),
  handle: (channel, fn) => ipcMain.handle(channel, fn),
  windowOf: (sender) => {
    const wc = sender as WebContents;
    const win = BrowserWindow.fromWebContents(wc);
    if (!win || win.isDestroyed() || win.webContents !== wc) return null;
    return {
      key: wc.id,
      window: {
        size: () => { const [width = 0, height = 0] = win.getContentSize(); return { width, height }; },
        views: () => win.contentView.children.filter((v) => v.getVisible()).map((v) => v.getBounds()),
        zoom: () => wc.getZoomFactor(),
        capture: async (rect) => {
          const image = await wc.capturePage(rect);
          if (image.isEmpty()) return null;
          // At the display's scale: the bitmap is that many times the DIP size `getSize` reports.
          const { width, height } = image.getSize();
          const bitmap = image.toBitmap();
          const scale = Math.max(1, Math.round(Math.sqrt(bitmap.length / 4 / (width * height))));
          return { bgra: new Uint8Array(bitmap), width: width * scale, height: height * scale };
        },
      },
    };
  },
  save: async ({ bgra, width, height }, name) => {
    if (!realmHome) throw new Error("Realm is still starting up");
    const png = nativeImage.createFromBitmap(Buffer.from(bgra), { width, height }).toPNG();
    return saveTempAttachment(realmHome, name, "image/png", png);
  },
});

/* Realm driving its own window. Its CDP target is a window's own webContents — the one the person
   used last — so unlike the browser executor it holds no per-view state and survives as one instance;
   `forget()` clears the snapshot index whenever the window it indexes changes or goes away. It stands
   down while anyone is picking, so an agent's click can never land as the person's pick. */
let appDriveWindow: number | null = null;
const agentViewGestureBook = agentViewGestures();
/** Windows with gestures in the book, each cleared from it when it goes. */
const gestureWindows = new Set<number>();
const appDriveHost = new AppDriveHost({
  picking: () => appPicks.any(),
  attach: () => {
    const win = BrowserWindow.getFocusedWindow() ?? windows.primary();
    if (!win || win.isDestroyed()) return null;
    if (appDriveWindow !== win.id) { appDriveHost.forget(); appDriveWindow = win.id; }
    const wc = win.webContents;
    try { if (!wc.debugger.isAttached()) wc.debugger.attach("1.3"); } catch { return null; }
    return { send: (method: string, params?: Record<string, unknown>) => wc.debugger.sendCommand(method, params) as Promise<unknown> };
  },
});
let agentBridge: { stop(): void } | null = null;
/** Pictures of board screens. A picture nobody waits on waits for a second without a press or a key. */
const cardSnapper = new CardSnapper({ open: openSnapWindow, idle: () => powerMonitor.getSystemIdleTime() >= 1 });
/**
 * Computer use (the `realm-computer` tools): the native accessibility helper and the executor over
 * it. App-scoped and window-independent — unlike the browser executor there are no views involved,
 * and an op is answered the same whether a Realm window happens to be open.
 *
 * The helper CHILD is not spawned here. `ComputerUseHelper` starts it on the first op and gives it
 * up when it exits, so a process that can read other apps' windows and post synthetic input exists
 * only while an agent is driving something.
 */
const computerHelper = new ComputerUseHelper({ helperPath: axHelperPath, onLog: (line) => console.error(line) });
/**
 * The menu-bar item that says the Mac is being driven — see `computer-driving.ts` for why the signal
 * is there rather than in a Realm window.
 *
 * Built with an empty image and carried by its title: a menu-bar item that only exists while an act
 * is in flight has to say what it is in words, where a glyph would be one more unexplained icon
 * appearing during the exact seconds the user's attention is on another application.
 */
const computerDriving = new ComputerDrivingIndicator({
  createTray: () => {
    const tray = new Tray(nativeImage.createEmpty());
    return { setTitle: (t) => tray.setTitle(t), setToolTip: (t) => tray.setToolTip(t), destroy: () => tray.destroy() };
  },
});
const computerHost = new ComputerUseHost({
  available: () => computerHelper.available,
  request: (method, params) => computerHelper.request(method, params),
  driving: (appName) => { if (appName === null) computerDriving.release(); else computerDriving.acquire(appName); },
});
/** The encrypted secret store (safeStorage + the OS Keychain). App-scoped, not per-window: the
 *  bridge asks it for the `oauth` key at registration, and Settings enrolls into it. Built lazily
 *  because it needs `realmHome`, which arrives with the server's ready line. */
let secretStore: SecretStore | null = null;
/** What each pane has saved, for its ⋯ menu's Downloads (Plan 26 W7b). Beside the governor, which
 *  feeds it: the user's own Save and an approved agent download are both a file this pane put on disk. */
const savedDownloads = new SavedDownloads(() => Date.now());
/** The download governor (Plan 23). App-scoped: it owns the partition-wide `will-download` handler,
 *  which is registered once and outlives any window. */
const downloadGovernor = new DownloadGovernor({
  mkdirp: (dir) => { mkdirSync(dir, { recursive: true }); },
  exists: (p) => existsSync(p),
  now: () => Date.now(),
  onSaved: (browserId, saved) => savedDownloads.note(browserId, saved),
});
/** Plan 23 W4: what the pane's blocked-download bar reads. App-scoped alongside the governor. */
const blockedDownloads = new BlockedDownloads(() => Date.now());

/** The person's keybindings as the renderer last reported them, and the chords they claim. The
 *  shipped table until the renderer has loaded the file — the menu bar exists before any window. */
let menuRules: readonly Keybinding[] = DEFAULT_KEYBINDINGS;
let ownedChords = pageChords(menuRules);

/** The menu bar (app-menu.ts). Its rows are keybinding-catalog commands showing the person's own
 *  shortcuts; a click runs the command in the focused window's renderer. Rebuilt whenever the
 *  keybindings change, so the menu never advertises a chord that no longer does what it says. */
function installMenu() {
  const template = appMenuTemplate({
    appName: "Realm",
    version: app.getVersion(),
    rules: menuRules,
    send: (command) => (BrowserWindow.getFocusedWindow() ?? windows.primary())?.webContents.send("app:command", command),
    openExternal: (url) => void shell.openExternal(url),
    playIntro,
    showAbout: () => app.showAboutPanel(),
    developer: !app.isPackaged,
    darwin: process.platform === "darwin",
  });
  Menu.setApplicationMenu(Menu.buildFromTemplate(template));
}

// Dev affordance: REALM_DEVTOOLS_PORT=9223 exposes the Chrome DevTools protocol for tooling.
if (process.env.REALM_DEVTOOLS_PORT) app.commandLine.appendSwitch("remote-debugging-port", process.env.REALM_DEVTOOLS_PORT);

// Load-bearing for the browser agent (Plan 11 W3), found empirically and held by the live check:
// when macOS marks the window occluded, Chromium backgrounds its renderers, and a backgrounded
// WebContentsView that goes through a cross-process navigation never produces a compositor frame —
// after which BOTH synthetic input paths (CDP Input.dispatchMouseEvent and wc.sendInputEvent) are
// silently dropped until a fresh frame exists (a reload or a real resize revives it; nothing cheaper
// does). With this switch, occluded windows keep compositing and agent input works no matter what is
// stacked over Realm. Cost: some battery while occluded — a workstation-app tradeoff made knowingly,
// and kept small: what streams or plays on its own (the simulator's picture, the moving backgrounds)
// asks backdrop-state.ts whether the window can be seen and stops while it cannot.
app.commandLine.appendSwitch("disable-backgrounding-occluded-windows");

// A ceiling on every session's HTTP cache, each browser profile's partition included: Chromium's
// default grows with free disk, and one profile's partition had reached 1.1 GB of cached pages.
// Evicted entries are refetched; cookies, logins and site storage are not cache and are untouched.
app.commandLine.appendSwitch("disk-cache-size", String(256 * 1024 * 1024));

// No DNS lookups from a page's hints: a view the agent wrote could otherwise send data out in the
// names it asks for (dns-prefetch.ts).
app.commandLine.appendSwitch("blink-settings", blinkSettingsWithoutDnsPrefetch(app.commandLine.getSwitchValue("blink-settings")));

/**
 * Open a Realm window. With no `profileId` it is the first window, which shows whichever profile its
 * saved space is in; with one it is that profile's window (Plan 27 Phase 2), told so on its command
 * line (`window.realm.profileId`) so its first paint is already that profile's. With a `spaceId` too it
 * is that space's window (`window.realm.spaceId`), opened on it, with a view and a place of its own.
 */
async function createWindow(info: { port: number; home: string; token: string }, profileId: string | null = null, spaceId: string | null = null, land: string | null = null, o: { behind?: boolean; session?: string } = {}) {
  if (relaunchIfBundleReplaced()) return;
  const session = o.session ?? null;
  // Where it was left (window-state.ts) — each profile window its own place. The primary display
  // first: a place that can no longer be reached is replaced by the saved size, centred there. A
  // profile window with no place yet opens just off the window it was opened from.
  // A session window keeps its own place, and opens the first time as a chat column beside the
  // window it came from (`sessionWindowPlace`).
  const windowStateFile = join(app.getPath("userData"), windowStateFileName(session ? `session${session}` : spaceId ?? profileId));
  const savedWindow: SavedWindow | null = readWindowState(windowStateFile) ?? (session ? sessionWindowPlace(windows.primary()?.getNormalBounds() ?? null)
    : profileId !== null ? cascadeFrom(windows.primary()?.getNormalBounds() ?? null) : null);
  const primary = screen.getPrimaryDisplay();
  // The first window of a first launch: made behind the opening's layer and shown when it hands over
  // (first-launch.ts), or, where the layer cannot be see-through, playing the opening inside itself.
  const openingMode = openingPlays && windows.size === 0 && profileId === null && spaceId === null && !session
    ? (process.platform === "linux" ? "inside" : opening.active ? "first" : null) : null;
  const size = session ? SESSION_WINDOW_SIZE : WINDOW_SIZE;
  const place = openingMode === "first" ? { ...firstWindowPlace(primary.workArea, WINDOW_SIZE), center: false }
    : restoredBounds(savedWindow,
      [primary.workArea, ...screen.getAllDisplays().filter((d) => d.id !== primary.id).map((d) => d.workArea)],
      size);
  const scratch = liveScratch({ packaged: app.isPackaged, env: process.env });
  // The theme's colours as the last window painted them, or Realm's own, for this one's boot mark
  // (boot-colors.ts).
  const boot = bootColorsFor(app.getPath("userData"), nativeTheme.shouldUseDarkColors);
  const win = new BrowserWindow({
    ...scratch?.windowOptions,
    ...(place.center ? { width: place.width, height: place.height, center: true }
      : { x: place.x, y: place.y, width: place.width, height: place.height }),
    minWidth: size.minWidth, minHeight: size.minHeight,
    // Inset traffic lights over the sidebar's material on a Mac; the system's own controls over the
    // head row's right end on Linux and Windows (window-chrome.ts).
    ...windowChrome(platform, nativeTheme.shouldUseDarkColors, boot.ground),
    ...(quiet ? QUIET_WINDOW_OPTIONS : {}),
    // Opened for an agent's pane (`paneSpace`): never over what the person is doing. It renders
    // unshown (`paintWhenInitiallyHidden`), and shows the first time its space is asked for.
    ...(o.behind || openingMode === "first" ? { show: false } : {}),
    // Sandboxed, with the preload built as one CommonJS file (electron.vite.config.ts): it runs in every
    // frame (nodeIntegrationInSubFrames, so it can take WebRTC out of a view's children before their
    // first script), and a sandboxed preload is loaded at once and gives no frame a Node environment.
    webPreferences: { preload: join(__dirname, "../preload/index.cjs"), contextIsolation: true, sandbox: true, nodeIntegrationInSubFrames: true, enableBlinkFeatures: AGENT_VIEW_BLINK_FEATURES,
      ...(quiet ? { backgroundThrottling: false } : {}),
      additionalArguments: [...windowArguments({ ...info, profileId, spaceId, land, session, boot }), ...(openingMode ? [`--realm-opening=${openingMode}`] : [])] },
  });
  // Held for the opening, it still comes up on its own if nothing ever hands over to it.
  if (openingMode === "first") setTimeout(() => { if (!win.isDestroyed() && !win.isVisible()) { opening.close("the window waited too long"); win.show(); } }, HELD_WINDOW_MS);
  windows.add(win, profileId, spaceId, { ...o, land: land ?? spaceId, session });
  // Known by its space from the start, not once its page says so: an ask for that space meanwhile
  // finds this window rather than opening a second one on it.
  if (!session && (land ?? spaceId)) windows.setSpace(win, land ?? spaceId);
  if (session) tellSessionWindows();
  windowIdle.opened(win, o);
  presence.check();
  win.on("focus", () => { windows.focused(win); void windowIdle.focused(win); saveWindows(); });
  win.on("blur", () => windowIdle.blurred(win));
  // A page that fails to load, even long after a wake gave up waiting for it, loads again next focus.
  win.webContents.on("did-fail-load", (...args) => { if (pageFailed(args)) windowIdle.loadFailed(win); });
  // Shown now, as a window constructed visible would be — only never in front, and all but transparent.
  if (quiet && !o.behind && openingMode !== "first") win.show();
  // The title is the space's name — what the Window menu, Mission Control and the Dock list the
  // window by — and main sets it, so the page's own <title> does not put "Realm" back over it.
  win.on("page-title-updated", (e) => e.preventDefault());
  titleWindow(win);
  // Every link in the app reaches main as a window request (they are all target="_blank"): denied as
  // a window, and opened where Settings ▸ General ▸ Links says — the default browser, or a Realm
  // Browser tab the renderer makes beside the session.
  const openInRealm = (url: string, background = false) => win.webContents.send("links:open-in-realm", url, { background });
  // The last press is what tells a middle-click from a ⌘-click: Chromium makes both a background tab.
  let press: LastPress = "other";
  win.webContents.on("input-event", (_e, input) => { press = lastPress(input as { type: string; button?: string }, press); });
  win.webContents.setWindowOpenHandler((details) => {
    const open = windowOpenTarget(details, linksOpenIn, press);
    if (open?.to === "realm") openInRealm(details.url, open.background);
    else if (open?.to === "default") void shell.openExternal(details.url);
    return { action: "deny" };
  });
  // Keep the top frame inside the app: dev server origin in dev, file:// in production.
  const devOrigin = process.env.ELECTRON_RENDERER_URL ? new URL(process.env.ELECTRON_RENDERER_URL).origin : null;
  win.webContents.on("will-navigate", (e, url) => {
    const inApp = devOrigin ? url === devOrigin || url.startsWith(`${devOrigin}/`) : url.startsWith("file://");
    if (!inApp) e.preventDefault();
  });
  // …and hold the frames views are drawn in (view-frame-guards.ts).
  guardViewFrames(win.webContents);
  // The views go in before the page loads: a restored browser pane asks for its view as soon as the
  // renderer boots, and a window with no pane surface yet would have nowhere to put it.
  // Passkeys first, then the password menu: the passkey install is what gives the view a document
  // for `Runtime.addBinding` to answer on, and a failure of either leaves the other in place.
  const pane = createBrowserPane(win, async (paneId, cdp) => {
    await passkeys.install(paneId, cdp).catch(() => {});
    await autofill.install(paneId, cdp).catch(() => {});
  }, { pool: hiddenViews }); // destroys its views on win "closed" itself
  windowPanes.set(win.id, { win, pane });
  pane.onViewDestroyed((id) => { agentHost.release(id); passkeys.release(id); autofill.release(id); });
  if (process.env.ELECTRON_RENDERER_URL) await win.loadURL(process.env.ELECTRON_RENDERER_URL);
  else await win.loadFile(join(__dirname, "../renderer/index.html"));
  if (scratch) {
    win.setIgnoreMouseEvents(true);
    win.webContents.on("did-finish-load", () => void win.webContents.executeJavaScript(scratch.bannerScript).catch(() => {}));
    void win.webContents.executeJavaScript(scratch.bannerScript).catch(() => {});
    if (!o.behind && openingMode !== "first") win.showInactive();
  }
  // Either would show a window opened behind: it takes its saved size once it is shown.
  const restoreSize = () => {
    if (savedWindow?.fullScreen) win.setFullScreen(true);
    else if (savedWindow?.maximized) win.maximize();
  };
  if (o.behind) win.once("show", restoreSize); else restoreSize();
  trackWindowState(win, windowStateFile);
  wireKeyWindow(win);
  wireFullScreen(win);
  attachTextContextMenu(win.webContents, {
    realmBrowser: () => ({ open: openInRealm, linksOpenIn }),
    openIncognito: (url) => win.webContents.send("links:open-in-realm", url, { incognito: true }),
  });
  // Replay whatever the server's health last was. A window created after the event — reopened from
  // the tray, or the first one on a launch that adopted a stale daemon — has heard nothing yet.
  if (lastDaemonState) win.webContents.send("daemon:state", lastDaemonState);
  // Native trackpad phases for the rubber band at a scroller's ends (macOS; optional helper).
  const phases = startScrollPhaseStream(win);
  const id = win.id;
  // A reload or a closed window ends a pick its page can no longer finish.
  const pickKey = win.webContents.id;
  win.webContents.on("did-navigate", () => appPicks.set(pickKey, false));
  win.on("closed", () => {
    appPicks.set(pickKey, false);
    phases.stop();
    windowIdle.closed(win);
    unloadedLand.delete(pickKey);
    windows.remove(win);
    saveWindows();
    if (session) tellSessionWindows();
    presence.check();
    windowPanes.delete(id);
    if (appDriveWindow === id) { appDriveHost.forget(); appDriveWindow = null; }
    // Electron's `window-all-closed` waits for the quick chat panel too, which is kept hidden
    // between uses, so the last Realm window closing beside one is said here.
    if (windows.size === 0 && quickChatPanel.window()) lastWindowClosed();
  });
}

/**
 * The quick chat panel (quick-chat-panel.ts): the renderer's Quick Chat alone in a small window that
 * floats over every app, on every Space. It loads the same bundle as a Realm window and is told it
 * is the panel on its command line (`window.realm.surface`).
 */
/** Whether the panel is showing the meeting assistant, which hangs at the top centre of the main
 *  display as a pill. The quick chat is ChatGPT's panel and keeps its bottom-right one; each mode
 *  keeps its own saved place. The page says which it is (`meeting-assistant:shown`). */
let panelAssistant = false;
const panelStateFile = (assistant: boolean) => join(app.getPath("userData"), assistant ? "quick-chat-panel-top.json" : "quick-chat-panel.json");

/** The panel's place from the displays now. The assistant's is from the displays' own bounds, not
 *  their work areas, so the pill can sit over the menu bar. */
function quickChatPanelPlaceOnScreen(saved: SavedWindow | null, assistant: boolean): { x: number; y: number } {
  const primary = screen.getPrimaryDisplay();
  const others = screen.getAllDisplays().filter((d) => d.id !== primary.id);
  if (assistant) return assistantPanelPlace(saved, [primary.bounds, ...others.map((d) => d.bounds)], primary);
  return quickChatPanelPlace(saved, [primary.workArea, ...others.map((d) => d.workArea)],
    screen.getDisplayNearestPoint(screen.getCursorScreenPoint()).workArea);
}

/** The panel turns to the assistant or back to the chat: it goes to that mode's own place and size. */
function setQuickChatPanelMode(win: BrowserWindow, assistant: boolean): void {
  if (panelAssistant === assistant) return;
  try { writeFileSync(panelStateFile(panelAssistant), JSON.stringify({ ...win.getNormalBounds(), maximized: false, fullScreen: false })); } catch { /* the place is only remembered */ }
  panelAssistant = assistant;
  const size = assistant ? ASSISTANT_PANEL_SIZE : QUICK_CHAT_PANEL_SIZE;
  win.setBounds({ ...quickChatPanelPlaceOnScreen(readWindowState(panelStateFile(assistant)), assistant), ...size });
}

function createQuickChatPanelWindow(info: { port: number; home: string; token: string }) {
  panelAssistant = false;
  const place = quickChatPanelPlaceOnScreen(readWindowState(panelStateFile(false)), false);
  const win = new BrowserWindow({
    ...QUICK_CHAT_PANEL_OPTIONS, ...place,
    // A non-activating panel: it can hold the keyboard while another app stays in front. It has no
    // window material: macOS's is a rectangle, so the material is cut to each shape the page draws
    // (panel-material.ts) and the window round them stays clear.
    ...(process.platform === "darwin" ? { type: "panel" as const } : {}),
    webPreferences: { preload: join(__dirname, "../preload/index.cjs"), contextIsolation: true, sandbox: true, nodeIntegrationInSubFrames: true, enableBlinkFeatures: AGENT_VIEW_BLINK_FEATURES,
      ...(quiet ? { backgroundThrottling: false } : {}),
      additionalArguments: [...windowArguments({ ...info, profileId: null, spaceId: null, land: null }), `--realm-surface=${QUICK_CHAT_SURFACE}`] },
  });
  if (quiet) quietKeyable(win);
  // Above a full-screen app and on every Space, without turning Realm into an agent app to get there.
  win.setAlwaysOnTop(true, "screen-saver");
  win.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true, skipTransformProcessType: true });
  // A display added, removed or resized (or a notch arriving with a new screen): keep the panel
  // where it is while enough of it is on a display, else bring it back to the top of the main one.
  const replace = () => {
    if (win.isDestroyed()) return;
    const b = win.getBounds();
    const at = quickChatPanelPlaceOnScreen({ ...b, maximized: false, fullScreen: false }, panelAssistant);
    if (at.x !== b.x || at.y !== b.y) win.setPosition(at.x, at.y);
  };
  screen.on("display-added", replace);
  screen.on("display-removed", replace);
  screen.on("display-metrics-changed", replace);
  win.on("closed", () => {
    screen.off("display-added", replace);
    screen.off("display-removed", replace);
    screen.off("display-metrics-changed", replace);
  });
  // The page's own <title> would name the window to anything listing windows.
  win.on("page-title-updated", (e) => e.preventDefault());
  // It draws a transcript, so views too (view-frame-guards.ts).
  guardViewFrames(win.webContents);
  win.webContents.setWindowOpenHandler((details) => {
    if (windowOpenTarget(details, "default", "other")) void shell.openExternal(details.url);
    return { action: "deny" };
  });
  const devOrigin = process.env.ELECTRON_RENDERER_URL ? new URL(process.env.ELECTRON_RENDERER_URL).origin : null;
  win.webContents.on("will-navigate", (e, url) => {
    const inApp = devOrigin ? url === devOrigin || url.startsWith(`${devOrigin}/`) : url.startsWith("file://");
    if (!inApp) e.preventDefault();
  });
  attachTextContextMenu(win.webContents);
  trackWindowState(win, "", (_file, data) => writeFileSync(panelStateFile(panelAssistant), data));
  const ready = process.env.ELECTRON_RENDERER_URL ? win.loadURL(process.env.ELECTRON_RENDERER_URL) : win.loadFile(join(__dirname, "../renderer/index.html"));
  return { win, ready };
}
/** `quickChatPanel.toggle()` opens the panel over whatever is in front, or puts it away, and
 *  `quickChatPanel.isOpen()` says which. Every key that opens the panel calls those two: the chord
 *  below, and a native key helper when there is one. */
const quickChatPanel = new QuickChatPanel(() => (serverInfo ? createQuickChatPanelWindow(serverInfo) : null), process.platform,
  { waitForDraw: quickChatPanelWaitsForDraw(process.env) });

const quickChatShortcut = new QuickChatShortcut({
  register: (accelerator, press) => globalShortcut.register(accelerator, press),
  unregister: (accelerator) => globalShortcut.unregister(accelerator),
  press: () => openQuickChat(),
  platform: process.platform,
});
/** The panel's two settings, read from the server once it answers: main registers the chord, so it
 *  cannot wait for a window to be opened to hear what the chord is. */
async function readQuickChatPanelSettings(): Promise<void> {
  const read = async (key: string) => ((await bridgeClient?.call("settings.get", { key })) as { value?: unknown } | null | undefined)?.value;
  try {
    const [chord, hide] = await Promise.all([read(QUICK_CHAT_SHORTCUT_KEY), read(QUICK_CHAT_HIDE_FROM_SHARING_KEY)]);
    quickChatShortcut.set(quickChatShortcutFrom(chord));
    quickChatPanel.setHiddenFromSharing(quickChatHiddenFrom(hide));
    preparePanel();
  } catch { /* the bridge dropped; the next connection reads them */ }
}
/** The panel's window is made ahead of the first press, hidden, once there is a key that opens it.
 *  With no chord, no double-tap, no assistant chord and no auto-start there is nothing to open it
 *  from another app, and a renderer kept for it would be memory spent on nothing. */
function preparePanel(): void {
  quickChatPanel.prepareFor(
    {
      chord: quickChatShortcut.current().registered, doubleTap: realmKeys.doubleTapOn, assistant: assistantKeys.live,
      autoStart: assistantAutoStart.enabled,
    },
    meetingListening.listening,
  );
}
ipcMain.handle("quick-chat-panel:shortcut", (): QuickChatShortcutState => quickChatShortcut.current());
ipcMain.handle("quick-chat-panel:set-shortcut", (_e, chord: unknown): QuickChatShortcutState => {
  const state = quickChatShortcut.set(typeof chord === "string" ? chord : null);
  preparePanel();
  return state;
});
// Whether the panel's page was loaded to be opened, or made ahead of time and is to wait for a press.
ipcMain.handle("quick-chat-panel:opening", (e): boolean => e.sender === quickChatPanel.window()?.webContents && quickChatPanel.isOpen());
ipcMain.on("quick-chat-panel:set-hide-from-sharing", (_e, on: unknown) => quickChatPanel.setHiddenFromSharing(on === true));
// The page says how tall its shapes are, and the window takes that height with its bottom edge held (the assistant's, its top).
ipcMain.on("quick-chat-panel:fit", (e, height: unknown) => {
  const win = quickChatPanel.window();
  if (!win || e.sender !== win.webContents || typeof height !== "number") return;
  const display = screen.getDisplayMatching(win.getBounds());
  const next = panelAssistant ? assistantPanelFit(win.getBounds(), height, display.bounds) : quickChatPanelFit(win.getBounds(), height, display.workArea);
  const now = win.getBounds();
  if (next.y !== now.y || next.height !== now.height) win.setBounds(next);
});
// The page's shapes, which the panel's material is cut to. An empty list takes the material away:
// Reduce Transparency, or nothing on screen.
ipcMain.on("quick-chat-panel:shapes", (e, payload: unknown) => {
  const win = quickChatPanel.window();
  const material = panelMaterial();
  if (!win || !material || e.sender !== win.webContents || !payload || typeof payload !== "object") return;
  const { shapes, width, height } = payload as { shapes?: unknown; width?: unknown; height?: unknown };
  if (!Array.isArray(shapes) || typeof width !== "number" || typeof height !== "number") return;
  material.setShapes(win.getNativeWindowHandle(), materialShapes(shapes as PageShape[], height, width), panelAssistant ? ASSISTANT_MATERIAL : "popover");
});
// The empty bar lost the keyboard: whether that puts it away, or a screenshot is being framed over it.
ipcMain.handle("quick-chat-panel:blur-dismisses", (e): Promise<boolean> | boolean =>
  e.sender === quickChatPanel.window()?.webContents ? blurDismisses(windowsAboveOrdinary, app.getName()) : true);
// Only the panel's own page puts it away: Escape there, or its chat being deleted.
ipcMain.on("quick-chat-panel:hide", (e) => { if (e.sender === quickChatPanel.window()?.webContents) quickChatPanel.close(); });
// "Open" on a chat the panel saved to a space: the session opens in a Realm window, as one picked
// from the menu bar does, and the panel goes.
ipcMain.on("quick-chat-panel:open-in-realm", (e, target: unknown) => {
  if (e.sender !== quickChatPanel.window()?.webContents) return;
  const t = target as { sessionId?: unknown; spaceId?: unknown } | null;
  if (typeof t?.sessionId !== "string" || typeof t.spaceId !== "string") return;
  quickChatPanel.close();
  void reattach({ sessionId: t.sessionId, spaceId: t.spaceId });
});
ipcMain.on("quick-chat-panel:open-document", (e, target: unknown) => {
  if (e.sender !== quickChatPanel.window()?.webContents) return;
  const t = target as { spaceId?: unknown; path?: unknown } | null;
  if (typeof t?.spaceId !== "string" || typeof t.path !== "string") return;
  quickChatPanel.close();
  void reattach({ spaceId: t.spaceId, path: t.path });
});
// The quick chat is one chat wherever it is shown, so a page that opened or deleted it tells the rest.
ipcMain.on("quick-chat:changed", (e) => {
  for (const w of BrowserWindow.getAllWindows()) if (w.webContents !== e.sender) w.webContents.send("quick-chat:changed");
});
app.on("will-quit", () => quickChatShortcut.release());

/** The menu bar's red mark while the panel's meeting assistant listens (listening-mark.ts). */
const listeningMark = new ListeningMark({
  createTray: () => {
    const { buffer, ...size } = listeningDot();
    const image = nativeImage.createFromBitmap(buffer, size);
    // A live check's app keeps the item out of the person's menu bar and says what it would show.
    if (quiet) return quietTray("listening", image);
    const tray = new Tray(image);
    return {
      setTitle: (t) => tray.setTitle(t),
      setToolTip: (t) => tray.setToolTip(t),
      setContextMenu: (template) => tray.setContextMenu(Menu.buildFromTemplate(template)),
      destroy: () => tray.destroy(),
    };
  },
  actions: {
    show: () => quickChatPanel.open(),
    stop: () => meetingListening.stop(),
  },
});
// `transcript`, the meeting transcript's helper, is made further down.
const meetingListening = new MeetingListening<WebContents>({
  mark: (on) => {
    listeningMark.set(on);
    // A run that ends holds auto-start off for its call (assistant-auto-start.ts).
    assistantAutoStart.listeningChanged(meetingListening.listening);
  },
  stopHelper: (page) => transcript.endRun(page),
});
ipcMain.on("meeting-assistant:listening", (e, on: unknown) => {
  if (e.sender !== quickChatPanel.window()?.webContents) return;
  meetingListening.set(e.sender, on === true);
});
app.on("will-quit", () => listeningMark.set(false));

/**
 * Passkeys (passkeys.ts). Electron gives a pane Chromium's WebAuthn API and no authenticator behind
 * it, which is what a site reports as partial passkey support; the broker puts one there, holds the
 * private keys in the same Keychain-sealed store the saved sign-ins live in, and puts Touch ID in
 * front of every use. One broker for every window: a pane is named by its browser id, which is
 * unique across windows, and its keys are its PROFILE's.
 *
 * The reach into the store is a bag of bound methods rather than the store itself, for the reason
 * the agent host's `secrets` is: nothing here can call `exportOauthKey`, and there is no key export
 * for passkeys to call in the first place.
 */
const passkeys = new PasskeyBroker({
  pageUrl: (paneId) => paneFor(paneId)?.pageState(paneId)?.url ?? null,
  // A pane's passkeys are its profile's. A pane main has no profile for has none.
  hasPasskeyFor: (paneId, rpId) => {
    const profileId = profileOfPane(paneId);
    return profileId ? secrets()?.hasPasskeyFor(profileId, rpId) ?? false : false;
  },
  withPasskeysFor: async (paneId, rpId, kind, use) => {
    const profileId = profileOfPane(paneId);
    return (profileId ? await secrets()?.withPasskeysFor(profileId, rpId, kind, use) : null) ?? { ok: false, refused: "no_passkey" };
  },
  recordPasskey: (paneId, input) => {
    const profileId = profileOfPane(paneId);
    if (profileId) secrets()?.recordPasskey(profileId, input);
  },
  notePasskeyUse: (paneId, credentialId, signCount) => {
    const profileId = profileOfPane(paneId);
    if (profileId) secrets()?.notePasskeyUse(profileId, credentialId, signCount);
  },
  // Whether this pane's PROFILE can be unlocked here, by its policy: Touch ID needs a sensor, a
  // password policy needs the device-owner check, and an unattended profile needs neither. A Mac that
  // cannot is told so rather than shown a prompt that cannot pass.
  canPromptPresence: (paneId) => {
    const profileId = profileOfPane(paneId);
    return profileId ? secrets()?.canUnlock(profileId) ?? false : false;
  },
  // To the window holding the pane, which is the one whose bar can say why.
  notify: (notice) => {
    const win = holderOf(notice.browserId)?.win;
    if (win && !win.isDestroyed()) win.webContents.send("realm:browser-passkey", notice);
  },
  audit: (entry) => secrets()?.audit(entry),
  now: () => Date.now(),
});

/**
 * The password menu under a pane's sign-in fields, and the bar that offers to save a form's password
 * (password-autofill.ts). One for every window, like the passkey broker: a pane is named by its
 * browser id, and its passwords are its PROFILE's. The menu is the OS's, popped by main at the
 * field's place in the window; the bar is the pane's own, told everything but the password.
 */
const sendPasswordEvent = (browserId: string, message: unknown) => {
  const win = holderOf(browserId)?.win;
  if (win && !win.isDestroyed()) win.webContents.send("realm:browser-password", message);
};
const autofill = new PasswordAutofill({
  pageUrl: (paneId) => paneFor(paneId)?.pageState(paneId)?.url ?? null,
  // An incognito pane is offered its profile's saved passwords too, and nothing below saves one.
  credentialsFor: async (paneId, origin) => {
    const profileId = profileOfPane(paneId) ?? incognitoOwnerOf(paneId);
    const store = secrets();
    if (!profileId || !store) return [];
    await store.refreshKeychain();
    return store.credentialsForSite(profileId, null, origin);
  },
  popupMenu: (paneId, items, rect) => {
    const holder = holderOf(paneId);
    const frame = holder?.pane.viewFrame(paneId);
    if (!holder || !frame || holder.win.isDestroyed()) return Promise.resolve(null);
    // Under the field, at its left edge: the page's CSS pixels, scaled by its zoom, from the view's corner.
    const at = { x: frame.x + rect.x * frame.zoom, y: frame.y + (rect.y + rect.h) * frame.zoom + 2 };
    return popupNativeMenu(items, at, (template, point, onClose) => {
      Menu.buildFromTemplate(template).popup({ window: holder.win, x: point.x, y: point.y, callback: onClose });
    });
  },
  withValue: async (paneId, id, use) => {
    const profileId = profileOfPane(paneId) ?? incognitoOwnerOf(paneId);
    return (profileId ? await secrets()?.withCredentialValue(profileId, id, use, { spaceId: null }, { gesture: true }) : null) ?? { ok: false, refused: "no_credential" };
  },
  saveOfferFor: (paneId, origin, username, value) => {
    const profileId = profileOfPane(paneId);
    return profileId ? secrets()?.saveOfferFor(profileId, origin, username, value) ?? null : null;
  },
  saveOffered: (paneId, input) => {
    const profileId = profileOfPane(paneId);
    if (profileId) secrets()?.saveOffered(profileId, input);
  },
  neverSave: (paneId, origin) => {
    const profileId = profileOfPane(paneId);
    if (profileId) secrets()?.setNeverSave(profileId, origin, true);
  },
  offer: (offer) => sendPasswordEvent(offer.browserId, { kind: "offer", offer }),
  withdraw: (browserId, offerId) => sendPasswordEvent(browserId, { kind: "withdraw", browserId, offerId }),
  openSettings: (browserId) => sendPasswordEvent(browserId, { kind: "manage", browserId }),
  audit: (entry) => secrets()?.audit(entry),
  passwordFilled: (paneId, ref) => agentHost.secretFilled(paneId, ref),
  codeFor: async (_paneId, origin) => (await codes()?.latest(origin)) ?? null,
  codeFilled: (paneId, ids, code) => agentHost.codeFilled(paneId, ids, code),
  now: () => Date.now(),
  newId,
});
/** The person's answer on a pane's Save bar — from the window that holds the pane, and its top frame. */
ipcMain.handle("browser:password-offer", (e, browserId: unknown, offerId: unknown, answer: unknown): boolean => {
  const holder = holderOf(String(browserId), e.sender);
  const parsed = PasswordSaveAnswerSchema.safeParse(answer);
  if (!holder || holder.win.webContents !== e.sender || e.senderFrame !== e.sender.mainFrame || !parsed.success) return false;
  return autofill.answer(String(offerId), parsed.data, String(browserId));
});

/**
 * The agent executor (W3): drives the panes' views over in-process CDP for realm-server's
 * realm-browser tools. One for every window — each op names a browser, and the executor finds the
 * window holding its view; buffers and snapshot-diff state die with each view. Between windows it
 * honestly reports "pane not open".
 */
const liveIdentityProviders = liveScratch({ packaged: app.isPackaged, env: process.env })?.identityProviders ?? [];
const agentHost = new BrowserAgentHost({
  attach: (id) => paneFor(id)?.attachCdp(id) ?? null,
  revived: async (id) => { await paneFor(id)?.host.revivedPage(id); },
  mounting: async (id) => { if (await paneWindows.mounted(id, PANE_MOUNT_WAIT_MS)) await paneFor(id)?.host.revivedPage(id, { made: true }); },
  typed: (id) => paneFor(id)?.markTyped(id),
  hasView: (id) => paneFor(id) !== null,
  health: async (id) => (await paneFor(id)?.health(id)) ?? "gone",
  endRenderer: async (id) => { await paneFor(id)?.endRenderer(id); },
  touch: (id) => paneFor(id)?.host.touch(id),
  navigate: (id, url) => paneFor(id)?.host.navigate(id, url) ?? null,
  pageState: (id) => paneFor(id)?.pageState(id) ?? null,
  takeOpenedTabs: async (id, waitMs) => (await paneFor(id)?.host.takeOpenedTabs(id, waitMs)) ?? [],
  // The fill op's only reach into the store. Passed as an object of bound methods rather than the
  // store itself, so the executor host cannot reach `exportOauthKey` or anything added later.
  secrets: {
    listCredentials: (profileId, spaceId) => secrets()?.credentialsForSpace(profileId, spaceId) ?? [],
    getCredential: (profileId, id) => secrets()?.getCredential(profileId, id) ?? null,
    withCredentialValue: async (profileId, id, use, scope) => secrets()?.withCredentialValue(profileId, id, use, scope) ?? { ok: false, refused: "no_credential" },
    // No store means no place to keep a password, which is a different answer from "nothing is
    // enrolled" — and the only safe one, since Realm must not type a secret it cannot save.
    withGeneratedCredentialValue: async (profileId, input, use) =>
      secrets()?.withGeneratedCredentialValue(profileId, input, use) ?? { ok: false, refused: "no_store" },
    audit: (entry) => secrets()?.audit(entry),
    credentialsForSite: (profileId, spaceId, origin) => secrets()?.credentialsForSite(profileId, spaceId, origin) ?? [],
    refreshKeychain: async () => { await secrets()?.refreshKeychain(); },
    setFillAllow: (profileId, credentialId, origin) => secrets()?.setFillAllow(profileId, credentialId, origin) ?? false,
    fillAllowed: (profileId, credentialId, origin) => secrets()?.fillAllowed(profileId, credentialId, origin) ?? false,
  },
  identityProvider: (origin) => isIdentityProvider(origin, liveIdentityProviders),
  profileOf: (id) => profileOfPane(id),
  incognito: isIncognitoPane,
  downloads: downloadGovernor,
  // The `upload` op's drop route, and nothing else. The path is already resolved, symlink-checked,
  // confined and user-approved by the time it reaches here — realm-server did all of that before
  // it raised the permission card — so this reads exactly what it was handed and decides nothing.
  readFile: async (path) => new Uint8Array(await readFile(path)),
  codes: {
    enabled: () => codes()?.enabled() ?? false,
    waitFor: async (origin, o) => (await codes()?.waitFor(origin, o)) ?? { found: null, cancelled: false, miss: { Messages: "missing", Mail: "missing", Notifications: "missing" } },
  },
  coverShot: coverJpeg,
  signins: {
    enabled: () => agentSignins()?.enabled() ?? false,
    record: (fill) => agentSignins()?.record(fill),
  },
});

/** The browser a download came from, in whichever window holds its view. */
function browserIdOfWebContents(wcId: number): string | null {
  for (const { pane } of windowPanes.values()) {
    const id = pane.browserIdForWebContents(wcId);
    if (id) return id;
  }
  return null;
}
/**
 * Downloads on every profile's partition are DEFAULT-DENY (Plan 11 W3), narrowed by Plan 23 to let
 * through exactly those covered by a live one-shot grant from an approved `browser_download`.
 * Everything else is still cancelled, in every permission mode. One policy, applied to each partition
 * the first time a view is made in it (`governBrowserDownloads`).
 */
const downloadPolicy: DownloadPolicy = {
  browserIdFor: browserIdOfWebContents,
  decide: (browserId, item) => downloadGovernor.handle(browserId, item),
  onBlocked: (wcId, url, reason, filename) => {
    const id = browserIdOfWebContents(wcId);
    if (id) {
      agentHost.noteBlockedDownload(id, url);
      // W4: remember it so the pane can say so and offer to fetch it. A download the user started
      // and that vanished without a word is the papercut this removes. Told to the window holding
      // the pane — the one whose download bar can show it.
      const entry = blockedDownloads.note(id, url, filename);
      const win = holderOf(id)?.win;
      if (entry && win && !win.isDestroyed()) win.webContents.send("realm:browser-download-blocked", { browserId: id, blocked: entry });
    }
    console.error(`[browser-agent] download blocked (${reason})${id ? ` (browser ${id})` : ""}: ${url}`);
  },
};

// Browser pane (Plan 11 W1): the renderer drives the native WebContentsViews over this surface.
// Mutations are invokes; the per-frame bounds sync is a plain send (no reply to wait on).
/* A view is made in its PROFILE's partition — the space's profile, asked of realm-server each time a
   pane mounts — so a space moved to another profile brings its panes to that profile's jar, and the
   renderer has no say in whose cookies a pane gets. */
ipcMain.handle("browser:create", async (e, id: string, url: string, allowlist: string[] | null) => {
  const browserId = String(id);
  const owner = await browserOwner(browserId);
  if (!owner) throw new Error("This browser's space or profile is gone, so it has nowhere to open.");
  const pane = senderPane(e.sender);
  if (!pane) return;
  // Known to main before the view is made, so the pane's profile can be read off its partition from
  // the first request its page makes — a profile made a moment ago may not be in the last answer yet.
  await profileDirectory.resolve(owner.profileId);
  // Its space's own window makes it, when there is one, open or opening for it (`PaneWindows`).
  const from = BrowserWindow.fromWebContents(e.sender);
  if (!from || (owner.spaceId && !paneWindows.makesView(from, owner.spaceId))) return;
  // A view composites into ONE window. The same browser asked for in another window — its profile
  // moved windows — is closed where it was before it opens here.
  for (const other of windowPanes.values()) if (other.pane !== pane) other.pane.host.destroy(browserId);
  const partition = incognitoJars.viewPartition(browserId, owner);
  governBrowserDownloads(partition, downloadPolicy);
  pane.host.create(browserId, url, allowlist, partition);
  paneWindows.made(browserId);
});
/* The renderer made the browser for a page's new tab (`links:open-tab`): its view hosts the page made for it. */
ipcMain.on("links:claim-tab", (e, page: string, browserId: string) => { senderPane(e.sender)?.host.claimTab(String(page), String(browserId)); });
/* The browser was closed or deleted: no window keeps a view of it. The last incognito tab of a profile
   takes its jar's cookies and cache with it. */
ipcMain.handle("browser:destroy", async (_e, id: string) => {
  for (const { pane } of windowPanes.values()) pane.host.destroy(String(id));
  await incognitoJars.closed(String(id));
});
// The pane went away without the browser being closed — a space or pane-group switch. The view
// keeps running, hidden, until the pane comes back or the off-screen budget evicts it.
ipcMain.handle("browser:retain", (e, id: string) => { const pane = senderPane(e.sender); pane?.host.retain(String(id)); pane?.devtools.hide(String(id)); });
ipcMain.handle("browser:navigate", (e, id: string, input: string): string | null => paneFor(String(id), e.sender)?.host.navigate(String(id), input) ?? null);
ipcMain.handle("browser:nav", (e, id: string, action: "back" | "forward" | "reload" | "stop") => { paneFor(String(id), e.sender)?.host.navAction(String(id), action); });
/** The suggestion list's "Search the web" row (Plan 26 W7c): the typed text as a search, even when it
 *  looks like an address — which is the only reason to pick that row over Return. The same allowlist
 *  and normalization as every other navigation, because it goes through the same `navigate`. */
ipcMain.handle("browser:search", (e, id: string, query: unknown): string | null =>
  typeof query === "string" && query.trim() !== "" ? paneFor(String(id), e.sender)?.host.navigate(String(id), searchUrl(query.trim())) ?? null : null);
/** How many rows a back menu offers. Safari shows a dozen or so and then stops; a trail of 300 is a
 *  scroll, not a menu, and nobody navigates by it. */
const HISTORY_MENU_MAX = 12;

/**
 * The back/forward trail, as an OS menu.
 *
 * Native rather than a renderer popover, and that is the whole design. A `WebContentsView` composites
 * over every piece of renderer DOM inside its rectangle, which is why `BrowserPane` bans dropdowns
 * outright — but an OS menu is not renderer DOM, it is a window above the app, so it lands over the
 * page the way Safari's and Chrome's own back menus do. Building it here also keeps the entry list in
 * main: the trail is `webContents` state, and copying it to the renderer every navigation to render a
 * menu nobody has opened would be a broadcast per page load for a list most people never ask for.
 *
 * `x`/`y` come from the renderer because only it knows where the button is. Window-relative, which is
 * what `popup` takes.
 */
registerKeyWindowQuery();
registerFullScreenQuery();
/* Every chord the person's keybindings claim belongs to the page, in every webContents — the
   window's renderer, where the keybinding layer's `when` clauses decide, and a browser pane's page,
   which keeps ⌘B for its own bold. Decided per keystroke, so copy, paste, undo, quit and the rest
   still go through the menu as AppKit expects. (app-menu.ts says why `registerAccelerator: false`
   cannot do this on macOS.) */
app.on("web-contents-created", (_e, wc) => {
  wc.on("before-input-event", (_ev, input) => wc.setIgnoreMenuShortcuts(shouldPageOwn(input, ownedChords)));
});
/** The renderer's keybindings, whenever they load or change: the menu shows them and the page owns
 *  their chords. Validated, because a malformed list would otherwise decide which keys reach the app. */
ipcMain.on("menu:keybindings", (_e, rules: unknown) => {
  const parsed = KeybindingSchema.array().safeParse(rules);
  if (!parsed.success) return;
  menuRules = parsed.data;
  ownedChords = pageChords(menuRules);
  if (app.isReady()) installMenu();
});
ipcMain.handle("browser:history-menu", (e, id: string, dir: "back" | "forward", at: { x: number; y: number }) => {
  const host = paneFor(String(id), e.sender)?.host;
  const trail = host?.historyTrail(id, dir) ?? [];
  if (trail.length === 0) return;
  const win = BrowserWindow.fromWebContents(e.sender) ?? undefined;
  const template: MenuItemConstructorOptions[] = trail.slice(0, HISTORY_MENU_MAX).map((row) => ({
    // A title is a whole `<title>`, which is routinely a sentence and occasionally a paragraph. The
    // menu is a list of places, so each row is cut to something scannable rather than allowed to set
    // the menu's width from the worst page in the trail.
    label: row.label.length > 64 ? `${row.label.slice(0, 63)}…` : row.label,
    click: () => host?.goToIndex(id, row.index),
  }));
  Menu.buildFromTemplate(template).popup({ window: win, x: Math.round(at.x), y: Math.round(at.y) });
});
ipcMain.handle("browser:set-allowlist", (e, id: string, allowlist: string[] | null) => { paneFor(String(id), e.sender)?.host.setAllowlist(String(id), allowlist); });
// Bounds are a fact about the SENDER's layout: only its own view is moved, never another window's.
ipcMain.on("browser:set-bounds", (e, id: string, rect: ViewRect, dpr: number, visible: boolean, shown?: unknown) => { senderPane(e.sender)?.host.setBounds(String(id), rect, dpr, visible, typeof shown === "boolean" ? shown : visible); });
ipcMain.on("browser:set-radius", (e, id: string, radius: unknown) => { senderPane(e.sender)?.host.setRadius(String(id), Number(radius) || 0); });
ipcMain.on("browser:link-skin", (e, skin: unknown) => { senderPane(e.sender)?.linkSkin(skin); });


/**
 * The browser pane's ⋯ menu (Plan 26 W7b). The renderer builds the menu; these are the facts it is
 * built from — the page's zoom and trail, what the pane blocked and saved — read from main the moment
 * it opens, because they are webContents and download state, and copying them to the renderer on every
 * page load for a menu most people never open would be a broadcast per navigation.
 */
ipcMain.handle("browser:menu-state", (e, id: string): BrowserMenuState => {
  const browserId = String(id);
  const browserHost = paneFor(browserId, e.sender)?.host;
  const zoom = browserHost?.zoom(browserId, null) ?? 1;
  const own = profileOfPane(browserId);
  const incognito = isIncognitoPartition(paneFor(browserId, e.sender)?.partitionOf(browserId));
  return {
    zoom,
    canZoomIn: nextZoomFactor(zoom, "in") > zoom,
    canZoomOut: nextZoomFactor(zoom, "out") < zoom,
    back: (browserHost?.historyTrail(browserId, "back") ?? []).slice(0, HISTORY_MENU_MAX),
    forward: (browserHost?.historyTrail(browserId, "forward") ?? []).slice(0, HISTORY_MENU_MAX),
    blocked: blockedDownloads.list(browserId),
    saved: savedDownloads.list(browserId),
    // Every profile but the pane's own; none while main does not know whose pane this is.
    shareTargets: own ? profileDirectory.known().filter((p) => p.id !== own).map((p) => ({ id: p.id, name: p.name })) : [],
    incognito,
    defaultBrowser: defaultBrowserName(),
  };
});
/** The app the OS opens web links in, by name; null when it says nothing or says Realm. */
function defaultBrowserName(): string | null {
  const name = app.getApplicationNameForProtocol("https://").replace(/\.app$/, "").trim();
  return name && name.toLowerCase() !== app.getName().toLowerCase() ? name : null;
}
/** Open in <browser>: the page's own address, read here from the view, and only when it is http or
 *  https. Opening it is not a visit, so nothing is written to history, incognito or not. */
ipcMain.handle("browser:open-external", async (e, id: string): Promise<boolean> => {
  const browserId = String(id);
  const page = paneFor(browserId, e.sender)?.host.pageUrl(browserId);
  const url = page ? externalBrowserUrl(page) : null;
  if (!url) return false;
  await shell.openExternal(url);
  return true;
});
ipcMain.handle("browser:go-to-index", (e, id: string, index: unknown) => {
  if (Number.isInteger(index)) paneFor(String(id), e.sender)?.host.goToIndex(String(id), index as number);
});
ipcMain.handle("browser:find", (e, id: string, query: unknown, step: unknown) => {
  paneFor(String(id), e.sender)?.host.find(String(id), typeof query === "string" ? query : "", step === "next" || step === "previous" ? step : "start");
});
ipcMain.handle("browser:stop-find", (e, id: string) => { paneFor(String(id), e.sender)?.host.stopFind(String(id)); });
/** The pane's DevTools: open, close or toggle them, or (`state`) only ask. Answers whether they are open. */
ipcMain.handle("browser:devtools", (e, id: string, action: unknown): boolean => {
  const devtools = paneFor(String(id), e.sender)?.devtools;
  if (!devtools) return false;
  if (action === "open") devtools.open(String(id));
  else if (action === "close") devtools.close(String(id));
  else if (action === "toggle") devtools.toggle(String(id));
  return devtools.isOpen(String(id));
});
ipcMain.on("browser:devtools-bounds", (e, id: string, rect: ViewRect, dpr: number, visible: boolean) => { senderPane(e.sender)?.devtools.setBounds(String(id), rect, dpr, visible === true); });
ipcMain.handle("browser:zoom", (e, id: string, step: unknown): number =>
  paneFor(String(id), e.sender)?.host.zoom(String(id), step === "in" || step === "out" || step === "reset" ? step : null) ?? 1);
ipcMain.handle("browser:print", (e, id: string) => { paneFor(String(id), e.sender)?.host.print(String(id)); });
ipcMain.handle("browser:set-muted", (e, id: string, muted: unknown) => { paneFor(String(id), e.sender)?.host.setMuted(String(id), muted === true); });
/** Device size (Plan 26 W7e): a preset id, or null to fit the pane. Anything else reads as null. */
ipcMain.handle("browser:set-device", (e, id: string, preset: unknown) => {
  paneFor(String(id), e.sender)?.host.setDevice(String(id), preset === "phone" || preset === "tablet" || preset === "desktop" ? preset : null);
});
/**
 * Take a screenshot: the VIEW's own capture, written into the space's `screenshots/` folder. `dir` is
 * the server's answer (`browsers.screenshotDir`), passed through like the download bar's — the
 * renderer never composes where a file goes.
 */
ipcMain.handle("browser:screenshot", async (e, id: string, dir: unknown): Promise<BrowserScreenshotSaved> => {
  const pane = paneFor(String(id), e.sender);
  if (!pane) return { ok: false, error: "The browser pane is not open." };
  const browserId = String(id);
  return saveBrowserScreenshot({
    capture: () => pane.capture(browserId),
    pageUrl: pane.pageState(browserId)?.url ?? "",
    dir: typeof dir === "string" ? dir : "",
    now: () => new Date(),
    mkdirp: (d) => { mkdirSync(d, { recursive: true }); },
    exists: (p) => existsSync(p),
    writeFile: (p, bytes) => writeFile(p, bytes),
  });
});
/** The page as it is on screen, as a JPEG data URL: what the pane shows in its place while a modal
 *  is up. Never written anywhere. */
ipcMain.handle("browser:still", (e, id: unknown): Promise<string | null> => paneFor(String(id), e.sender)?.still(String(id)) ?? Promise.resolve(null));
/**
 * Clear browsing data for the PANE's profile, behind the OS's own confirm — a sheet on the window, its
 * copy in browser-controls.ts. Cancel is the default button: this signs every one of the profile's
 * panes out, and Return should not. Answers whose it cleared, so the renderer forgets that profile's
 * history and no other.
 */
ipcMain.handle("browser:clear-data", async (e, id: unknown): Promise<{ cleared: boolean; profileId: string | null }> => {
  const browserId = String(id);
  const partition = paneFor(browserId, e.sender)?.partitionOf(browserId) ?? null;
  const profileId = profileOfPane(browserId);
  if (!partition || !profileId) return { cleared: false, profileId: null };
  const profile = await profileDirectory.resolve(profileId);
  const win = BrowserWindow.fromWebContents(e.sender);
  const { cleared } = await clearBrowsingData({
    profileName: profile?.name ?? "this profile",
    confirm: async (copy) => {
      const options = { type: "warning" as const, buttons: [copy.clear, copy.cancel], defaultId: 1, cancelId: 1, message: copy.message, detail: copy.detail };
      return await askInSheet(win, options) ?? options.cancelId;
    },
    clear: () => clearBrowserPartition(partition),
  });
  return { cleared, profileId };
});

/** Settings ▸ Storage's browser row, once the person confirmed it: only names that are a browser
 *  partition, so nothing the renderer sends opens a session of another kind. */
ipcMain.handle("storage:clear-service-workers", async (_e, partitions: unknown): Promise<string[]> => {
  const asked = Array.isArray(partitions) ? [...new Set(partitions.filter(isBrowserPartition))] : [];
  const cleared: string[] = [];
  for (const p of asked) {
    try { await clearServiceWorkers(p); cleared.push(p); } catch (e) { launchLog(`[storage] could not clear ${p}'s Service Worker storage: ${e instanceof Error ? e.message : String(e)}`); }
  }
  return cleared;
});

/**
 * The ⋯ menu's "Share this site's sign-in with ▸ <profile>": copy the cookies the pane's page signs in
 * with into that profile's partition (cookie-share.ts). The pane keeps its own. The page is the VIEW's
 * own url, never anything the renderer says it is on.
 */
ipcMain.handle("browser:share-signin", async (e, id: unknown, toProfileId: unknown): Promise<BrowserSignInShare> => {
  const browserId = String(id);
  const pane = paneFor(browserId, e.sender);
  const from = pane?.partitionOf(browserId) ?? null;
  const pageUrl = pane?.pageState(browserId)?.url ?? "";
  const target = await profileDirectory.resolve(profileArg(toProfileId));
  // An incognito pane's cookies go into no jar that is kept.
  if (!from || isIncognitoPartition(from)) return { ok: false, error: "This browser pane is not open." };
  if (!target) return { ok: false, error: "That profile no longer exists." };
  if (target.browserPartition === from) return { ok: false, error: `This pane is already ${target.name}'s.` };
  const shared = await shareSiteCookies(from, target.browserPartition, pageUrl).catch(() => null);
  if (!shared) return { ok: false, error: "This page is not on a site, so it has no sign-in to share." };
  return { ok: true, profileName: target.name, host: shared.host, copied: shared.copied };
});

/**
 * The user's element picker. `browser:pick-element` does not resolve until the user clicks something
 * in the view (or the pick is cancelled), so it is the one browser invoke that is expected to stay
 * pending for as long as a person takes to aim. Kept off the agent bridge on purpose — see
 * `BrowserAgentHost.pickElement`.
 */
ipcMain.handle("browser:pick-element", (_e, id: string, accent?: string, design?: unknown, model?: unknown, selected?: unknown) =>
  agentHost.pickElement(String(id), typeof accent === "string" ? accent : undefined, DesignThemeSchema.safeParse(design).data, typeof model === "string" ? model.slice(0, 80) : undefined,
    Array.isArray(selected) ? selected.filter((s): s is string => typeof s === "string").slice(0, MAX_ELEMENT_CHIPS).map((s) => s.slice(0, 4096)) : []));
ipcMain.handle("browser:design-pending", (_e, id: string, pending: unknown) => {
  const p = pending as Record<string, unknown> | null;
  const text = (v: unknown, max: number) => (typeof v === "string" ? v.slice(0, max) : "");
  agentHost.setDesignPending(String(id), p && typeof p === "object" ? { file: text(p.file, 300), model: text(p.model, 80), elapsed: text(p.elapsed, 20), said: text(p.said, 2000) } : null);
});
ipcMain.handle("browser:design-dots", (_e, id: string, selectors: unknown) => {
  if (Array.isArray(selectors)) agentHost.setDesignDots(String(id), selectors.filter((s): s is string => typeof s === "string").slice(0, 200).map((s) => s.slice(0, 4096)));
});
ipcMain.handle("browser:design-wait-ask", (_e, id: string) => agentHost.waitDesignAsk(String(id)));
ipcMain.handle("browser:design-inspect", (_e, id: string, selector: unknown) =>
  typeof selector === "string" ? agentHost.designInspect(String(id), selector.slice(0, 4096)) : null);
ipcMain.handle("browser:design-edit", (_e, id: string, selector: unknown, edits: unknown) =>
  typeof selector === "string" && Array.isArray(edits) ? agentHost.designEdit(String(id), selector.slice(0, 4096), edits as DesignEdit[]) : false);
ipcMain.handle("browser:design-compare", (_e, id: string, compare: unknown) => agentHost.setDesignCompare(String(id), compare === null ? null : DesignCompareSchema.parse(compare)));
ipcMain.handle("browser:design-wait-compare", (_e, id: string) => agentHost.waitDesignCompare(String(id)));
ipcMain.handle("browser:cancel-pick", (_e, id: string) => { agentHost.cancelPick(String(id)); });

/**
 * Annotate (Plan 26 W7d): the picker kept armed, pending until the user presses Send in the page's
 * own toolbar or ends the session. A send's capture — the page with its pins drawn — is written into
 * the space's screenshots/ folder here, beside the menu's own screenshots, so the pane is handed a
 * file it can attach rather than bytes. `dir` is the server's `browsers.screenshotDir`, passed on.
 */
ipcMain.handle("browser:annotate", async (_e, id: string, accent: unknown, dir: unknown): Promise<BrowserAnnotateResult> => {
  const host = agentHost;
  const browserId = String(id);
  const pageUrl = paneFor(browserId)?.pageState(browserId)?.url ?? "";
  const r = await host.annotate(browserId, typeof accent === "string" ? accent : undefined);
  if (r.outcome !== "sent") return r;
  const png = r.png;
  const shot = png && typeof dir === "string"
    ? await saveBrowserScreenshot({
      capture: async () => png, pageUrl, dir, now: () => new Date(), nameSuffix: "-annotations",
      mkdirp: (d) => { mkdirSync(d, { recursive: true }); }, exists: (p) => existsSync(p), writeFile: (p, bytes) => writeFile(p, bytes),
    })
    : null;
  return { outcome: "sent", elements: r.elements, shot: shot?.ok ? { path: shot.path, name: shot.name, size: shot.size } : null };
});
ipcMain.handle("browser:cancel-annotate", (_e, id: string) => { agentHost.cancelAnnotate(String(id)); });

/** The renderer's theme accent, for the marks main draws INSIDE a driven page (Plan 25 W1) and on
 *  Realm's own window. Not per browser id: it is one value for the app — one theme — and one agent
 *  host serves every window. Only a window with panes may set it: the quick-chat panel's store does not
 *  follow settings or theme changes, so its theme is only as fresh as its last show, and `pinDark`
 *  flips its face to dark whenever the meeting assistant shows (`page-accent.ts`). */
registerPageAccent({
  on: (channel, fn) => ipcMain.on(channel, fn),
  fromWindow,
  // The same accent for Realm's own marks: one theme, one colour for "an agent is doing this",
  // whether the thing being driven is a page or the app around it.
  hosts: [agentHost, appDriveHost],
});

/** The system clipboard, READ ONLY (Plan 25 W7). A machine pane sends it to a guest, which is a
 *  deliberate two-step rather than automatic sync: RFB's clipboard is not transparent, and pushing
 *  whatever is on somebody's clipboard into a machine that may be running anything is not a thing to
 *  do without being asked. There is no write op, and adding one would need its own reason. */
ipcMain.handle("clipboard:read-text", () => clipboard.readText());

/**
 * Security codes (security-codes.ts): the switch's file under the home, and the sources this build
 * may read — the real Messages and Mail only in a packaged app or `pnpm dev`, a live check's stand-in
 * file otherwise. Null only before realm-server has announced its home, which reads as "off".
 */
let securityCodes: SecurityCodes | null = null;
function codes(): SecurityCodes | null {
  if (securityCodes) return securityCodes;
  if (!realmHome) return null;
  securityCodes = new SecurityCodes({
    setting: new SecurityCodesSetting(join(realmHome, "security-codes.json")),
    sources: codeSourcesFor({ packaged: app.isPackaged, env: process.env }),
    now: () => Date.now(),
  });
  return securityCodes;
}
/** Settings ▸ Sign-ins ▸ Security codes, from the window's own top frame: renderer IPC only, as the
 *  login keychain's switch is, so no agent call reaches it. */
ipcMain.handle("codes:status", async (e) => (e.senderFrame === e.sender.mainFrame ? (await codes()?.status()) ?? null : null));
ipcMain.handle("codes:set-enabled", async (e, on: unknown) =>
  (e.senderFrame === e.sender.mainFrame ? (await codes()?.setEnabled(on === true)) ?? null : null));

/**
 * Let agents finish sign-ins (agent-signins.ts): main's file under the home, so no agent can turn it
 * on. Null only before realm-server has announced its home, which reads as off.
 */
let agentSigninsFile: AgentSignins | null = null;
function agentSignins(): AgentSignins | null {
  if (agentSigninsFile) return agentSigninsFile;
  if (!realmHome) return null;
  agentSigninsFile = new AgentSignins(join(realmHome, "agent-signins.json"));
  return agentSigninsFile;
}
/** Settings ▸ Sign-ins ▸ Let agents finish sign-ins, from the window's own top frame only: the switch
 *  and the last agent fills. */
ipcMain.handle("signins:status", (e) => (e.senderFrame === e.sender.mainFrame ? agentSignins()?.status() ?? null : null));
ipcMain.handle("signins:set-enabled", (e, on: unknown) =>
  (e.senderFrame === e.sender.mainFrame ? agentSignins()?.setEnabled(on === true) ?? null : null));

/**
 * The secret store, built on first use. Null only before realm-server has announced its home.
 *
 * Note what this does NOT branch on: `safeStorage.isEncryptionAvailable()`. The store checks that
 * itself and refuses to enroll when the answer is no — there is no code path here or there that
 * writes a credential in the clear because encryption was unavailable.
 */
function secrets(): SecretStore | null {
  if (secretStore) return secretStore;
  if (!realmHome) return null;
  const home = realmHome;
  const file = join(home, "secrets.json");
  const auditFile = join(home, "logs", "credential-audit.log");
  const standIn = livePresenceStandIn({ packaged: app.isPackaged, env: process.env });
  secretStore = new SecretStore({
    safeStorage,
    readFile: () => readSecretsFile(file),
    // 0600: the ciphertext is useless without the Keychain item, but a file only the user can read
    // costs nothing and is what anyone auditing this would expect to find.
    writeFile: (text) => writeSecretsFile(file, text),
    setAside: () => {
      const aside = setAsideSecretsFile(file, new Date());
      console.error(`[secrets] ${file} could not be read; kept it at ${aside} and started a new store`);
      return aside;
    },
    appendAudit: (line) => {
      mkdirSync(join(home, "logs"), { recursive: true });
      appendFileSync(auditFile, line, { mode: 0o600 });
    },
    // Biometrics only — Electron's promptTouchID has no password fallback. Rejection (cancelled, no
    // sensor, too many failed attempts) is `false`, never a throw: the caller treats every one of
    // those as "no presence", which is the same refusal for the same reason.
    promptPresence: (reason) =>
      standIn ? standIn(reason)
      : process.platform === "darwin"
        ? systemPreferences.promptTouchID(reason).then(() => true, () => false)
        : Promise.resolve(false),
    // Touch ID or the login password, for profiles whose unlock policy allows the password, and to
    // confirm the user before a policy is weakened.
    promptDeviceOwner,
    canPromptDeviceOwner,
    canPromptTouchID: () => standIn !== null || (process.platform === "darwin" && systemPreferences.canPromptTouchID()),
    machineId,
    // The Keychain stamp a looser unlock policy must match, so a copy of secrets.json put back after
    // the user tightened a policy reads as Touch ID (policy-stamp.ts).
    policyStamp: keychainPolicyStamp(policyStampHelper(app.getAppPath(), process.resourcesPath)),
    // The login keychain's internet passwords (Settings ▸ Passwords turns them on). A live check gets
    // its scratch keychain or none: never the owner's login keychain (`keychainSourceFor`).
    keychain: keychainSourceFor({ helper: keychainHelper(app.getAppPath(), process.resourcesPath), packaged: app.isPackaged, env: process.env }),
    // Off a Mac there is no presence check to ask; a person's own pick or press stands in for it.
    platformPresence: () => standIn !== null || process.platform === "darwin",
    now: () => Date.now(),
    newId,
    // Sign-ins saved before they were a profile's own belong to the profile that kept the shared
    // browser partition — the one their cookies stayed with.
    defaultProfileId: () => profileDirectory.defaultProfileId(),
  });
  return secretStore;
}

/**
 * Plan 23 W4 — the user's own downloads.
 *
 * This is the ONLY channel by which Electron main can learn that a human, specifically, wanted a
 * file: `will-download` cannot tell a real click from `Input.dispatchMouseEvent`, but a page cannot
 * reach the renderer (separate `WebContentsView`, contextIsolation, no preload), so an IPC call from
 * the renderer is consent the page could not have forged.
 *
 * `dir` is resolved by the SERVER (`browsers.downloadDir` → `spaceDownloadDir`) and passed through,
 * so the user's downloads land exactly where the agent's do, by the same rule.
 */
ipcMain.handle("browser:blocked-downloads", (_e, browserId: string) => blockedDownloads.list(String(browserId)));
ipcMain.handle("browser:dismiss-download", (_e, browserId: string, id: string) => { blockedDownloads.dismiss(String(browserId), String(id)); });
ipcMain.handle("browser:save-download", async (e, browserId: string, id: string, dir: string) => {
  const pane = paneFor(String(browserId), e.sender);
  if (!pane) return { ok: false, error: "the browser pane is not open" };
  // Same absolute-path requirement the agent op has: this writes to disk, and a relative path would
  // resolve against whatever cwd Electron happens to have.
  if (!isAbsolute(String(dir))) return { ok: false, error: "there is no folder to save downloads into" };
  return retryBlockedDownload(downloadGovernor, blockedDownloads, {
    browserId: String(browserId), id: String(id), dir: String(dir),
    downloadURL: (url) => pane.downloadURL(String(browserId), url),
    now: () => Date.now(),
  });
});

/**
 * Settings → Sign-ins (Plan 11). The ONLY way a credential is created, which is the point: there is
 * no RPC method, no MCP tool, no file import and no chat path into `addCredential`, so nothing a
 * model can call is able to enroll a credential for the origin it happens to be standing on.
 *
 * The traffic is one-way by construction. `credentials:add` takes a value; nothing here returns one,
 * and `BrowserCredential` — the shape both list handlers answer with — has no field for one.
 */
ipcMain.handle("credentials:list", (_e, profileId: unknown): BrowserCredential[] => {
  const pid = profileArg(profileId);
  return pid ? secrets()?.listCredentials(pid) ?? [] : [];
});
ipcMain.handle("credentials:status", () => ({
  available: secrets()?.available ?? false,
  // Surfaced so Settings can say plainly that this Mac cannot fill, rather than letting the user
  // enroll a password and discover it at a sign-in prompt.
  canPromptTouchID: process.platform === "darwin" && systemPreferences.canPromptTouchID(),
  canPromptDeviceOwner: canPromptDeviceOwner(),
  presenceTtlMs: secrets()?.presenceTtlMs ?? 0,
}));
ipcMain.handle("credentials:add", async (_e, profileId: unknown, input: unknown): Promise<BrowserCredential> => {
  const store = secrets();
  if (!store) throw new Error("Realm is still starting up; try saving the sign-in again in a moment");
  // Saved into a profile that exists, or not at all: a sign-in under an id nobody holds is one no
  // pane will ever be offered.
  const owner = await profileDirectory.resolve(profileArg(profileId));
  if (!owner) throw new Error("That profile no longer exists, so the sign-in was not saved.");
  const parsed = BrowserCredentialInputSchema.safeParse(input);
  // The zod error is NOT forwarded: it echoes the parsed input, and the parsed input is the password.
  if (!parsed.success) throw new Error("That sign-in is missing something — check the address and password fields.");
  try {
    return store.addCredential(owner.id, parsed.data);
  } catch (e) {
    // Same reason. `SecretStoreError` messages are written for a person and carry no input; anything
    // else is replaced wholesale rather than stringified.
    throw new Error(e instanceof SecretStoreError ? e.message : "That sign-in could not be saved.");
  }
});
ipcMain.handle("credentials:remove", (_e, profileId: unknown, id: string): boolean => secrets()?.removeCredential(profileArg(profileId), String(id)) ?? false);
/**
 * Settings ▸ Sign-ins' Share with ▸ <profile>: COPY one of this profile's sign-ins into another. The
 * original stays. Main answers with the profile's name, so the row can say what happened in words the
 * person chose. Nothing here returns a value — the copy is ciphertext moved inside the store.
 */
ipcMain.handle("credentials:share", async (_e, profileId: unknown, id: unknown, toProfileId: unknown) => {
  const target = await profileDirectory.resolve(profileArg(toProfileId));
  if (!target) return { ok: false as const, error: "That profile no longer exists." };
  const copy = secrets()?.shareCredential(profileArg(profileId), String(id), target.id) ?? null;
  return copy ? { ok: true as const, profileName: target.name } : { ok: false as const, error: "That sign-in is no longer saved here." };
});

/**
 * Settings → Sign-ins also lists the passkeys Realm holds, and this is the only way to remove one.
 *
 * Note the asymmetry with credentials, which is deliberate: there is no `passkeys:add`. A passkey is
 * created by a site asking for one in a pane and the user answering Touch ID — there is nothing for a
 * person to type, and nothing an agent could call to mint one.
 */
ipcMain.handle("passkeys:list", (_e, profileId: unknown): Passkey[] => {
  const pid = profileArg(profileId);
  return pid ? secrets()?.listPasskeys(pid) ?? [] : [];
});
ipcMain.handle("passkeys:remove", (_e, profileId: unknown, id: string): boolean => secrets()?.removePasskey(profileArg(profileId), String(id)) ?? false);
/** The passkey half of Share with ▸ <profile>: the key is copied into the other profile's store, and
 *  both copies count signatures together from then on (`SecretStore.notePasskeyUse`). */
ipcMain.handle("passkeys:share", async (_e, profileId: unknown, id: unknown, toProfileId: unknown) => {
  const target = await profileDirectory.resolve(profileArg(toProfileId));
  if (!target) return { ok: false as const, error: "That profile no longer exists." };
  const copy = secrets()?.sharePasskey(profileArg(profileId), String(id), target.id) ?? null;
  return copy ? { ok: true as const, profileName: target.name } : { ok: false as const, error: "That passkey is no longer saved here." };
});
ipcMain.handle("credentials:set-presence-ttl", (_e, ms: number): number => secrets()?.setPresenceTtlMs(Number(ms)) ?? 0);

/**
 * Settings ▸ Sign-ins ▸ Unlock: how a profile's sign-ins and passkeys are unlocked for a fill.
 *
 * This pair is the ONLY way a policy is read or changed, and it is renderer IPC on purpose: there is
 * no RPC method, MCP tool, bridge op or setting key for it, so nothing an agent can call reaches it,
 * and the control that sends it carries `data-no-agent`. The store itself asks macOS to confirm the
 * user before any change that lets more through without a person.
 */
ipcMain.handle("credentials:unlock-policy", async (_e, profileId: unknown): Promise<UnlockPolicyStatus | null> => {
  const owner = await profileDirectory.resolve(profileArg(profileId));
  return owner ? secrets()?.unlockStatus({ kind: "profile", id: owner.id }) ?? null : null;
});
ipcMain.handle("credentials:set-unlock-policy", async (_e, profileId: unknown, policy: unknown) => {
  const store = secrets();
  if (!store) return { ok: false as const, error: "Realm is still starting up; try again in a moment." };
  const owner = await profileDirectory.resolve(profileArg(profileId));
  if (!owner) return { ok: false as const, error: "That profile no longer exists." };
  return store.setUnlockPolicy({ kind: "profile", id: owner.id }, parseUnlockPolicy(policy));
});

registerPasswordsIpc({
  handle: (channel, fn) => ipcMain.handle(channel, (e, ...args: unknown[]) => fn(e.sender, ...args)),
  secrets,
  resolveProfile: (id) => profileDirectory.resolve(profileArg(id)),
  pickExport: async (sender) => {
    const win = BrowserWindow.fromWebContents(sender as WebContents);
    const options = { title: "Import passwords", buttonLabel: "Import", properties: ["openFile" as const], filters: [{ name: "Password export", extensions: ["csv"] }] };
    const r = win ? await dialog.showOpenDialog(win, options) : await dialog.showOpenDialog(options);
    return r.canceled ? null : r.filePaths[0] ?? null;
  },
  readFile: async (path) => ({ size: statSync(path).size, text: () => readFile(path, "utf8") }),
  offerToTrash: async (sender, path) => {
    const win = BrowserWindow.fromWebContents(sender as WebContents);
    const options = {
      type: "question" as const, buttons: ["Move to Trash", "Keep"], defaultId: 0, cancelId: 1,
      message: `Move ${basename(path)} to the Trash?`,
      detail: "Realm has imported and encrypted these passwords. The file still holds every one of them in plain text.",
    };
    if (await askInSheet(win, options) !== 0) return false;
    await shell.trashItem(path);
    return true;
  },
  showPassword: async (sender, title, value) => {
    const win = BrowserWindow.fromWebContents(sender as WebContents);
    const options = { type: "none" as const, buttons: ["Done", "Copy"], defaultId: 0, cancelId: 0, message: title, detail: value };
    return await askInSheet(win, options) === 1;
  },
  clipboard: { writeText: (t) => clipboard.writeText(t), readText: () => clipboard.readText(), clear: () => clipboard.clear() },
  setTimer: (fn, ms) => { setTimeout(fn, ms).unref?.(); },
  reveal: (path) => shell.showItemInFolder(path),
});
ipcMain.handle("pick-folder", async () => {
  const r = await dialog.showOpenDialog({ properties: ["openDirectory", "createDirectory"] });
  return r.canceled ? null : r.filePaths[0] ?? null;
});

/**
 * Write text the renderer composed to a file the user names — the export path, and the only one.
 *
 * The renderer chooses NOTHING about where it lands: it hands over a suggested filename and the
 * bytes, and the destination is whatever the user picks in the native dialog. A renderer-supplied
 * path would be a write-anywhere primitive reachable from a page, which is not a thing this bridge
 * should own; a dialog the user answered is consent that could not have been forged.
 *
 * The suggestion is reduced to a bare filename here rather than trusted: a `defaultPath` carrying
 * `../` would open the dialog somewhere the caller chose, and the dialog is the whole safeguard.
 */
ipcMain.handle("save-text", async (_e, input: { name: string; text: string }): Promise<string | null> => {
  const name = basename(String(input?.name ?? "")) || "export.md";
  const r = await dialog.showSaveDialog({ defaultPath: join(app.getPath("downloads"), name) });
  if (r.canceled || !r.filePath) return null;
  await writeFile(r.filePath, String(input?.text ?? ""), "utf8");
  return r.filePath;
});

/** Drag-and-drop's counterpart to `pick-files`: the renderer has the paths already and needs the
 *  facts only a `stat` can supply — chiefly whether the thing is a folder. */
ipcMain.handle("describe-paths", async (_e, paths: unknown): Promise<PickedFile[]> =>
  Array.isArray(paths) ? describeFiles(paths.filter((p): p is string => typeof p === "string")) : []);

/** The prompter's attach button. Multi-select, and it answers with mime and size alongside the path:
 *  `sessions.send` wants the mime, and the prompter needs the size to enforce MAX_ATTACHMENT_BYTES
 *  itself rather than letting the Claude adapter throw after the user pressed send. */
ipcMain.handle("pick-files", async (): Promise<PickedFile[]> => {
  const r = await dialog.showOpenDialog({ properties: ["openFile", "multiSelections"] });
  return r.canceled ? [] : describeFiles(r.filePaths);
});

/** The "+" menu's Folder…: `pick-files` for folders. Described the same way, so each comes back as a
 *  `DIRECTORY_MIME` attachment — the chip a folder dragged in from Finder already makes. */
ipcMain.handle("pick-folders", async (): Promise<PickedFile[]> => {
  const r = await dialog.showOpenDialog({ properties: ["openDirectory", "multiSelections"] });
  return r.canceled ? [] : describeFiles(r.filePaths);
});

/** The icon picker's "Uploaded" tab: a single image, filtered at the OS dialog level (`iconAssets.upload`
 *  re-checks mime/size server-side — a dialog filter is a convenience, never the validation boundary).
 *  A raster pick over 10KB is downscaled here before the renderer ever sees its path, so what actually
 *  reaches `iconAssets.upload` — and the SQLite `icon_assets.data_text` column, forever, as base64 — is
 *  the compressed copy. `realmHome` is null only in the sliver before the server announces itself, and
 *  the icon picker isn't reachable that early; compression is best-effort regardless. */
ipcMain.handle("pick-icon-image", async (): Promise<PickedFile | null> => {
  const r = await dialog.showOpenDialog({ properties: ["openFile"], filters: [{ name: "Images", extensions: ["png", "jpg", "jpeg", "gif", "webp", "svg"] }] });
  if (r.canceled || r.filePaths.length === 0) return null;
  return (await describeFiles(r.filePaths))[0] ?? null;
});

/** Settings ▸ Appearance ▸ Background: the person's own pictures (backgrounds.ts). Main reads only
 *  the files picked in its dialog or dropped on the picker, and `addBackgrounds` refuses anything the
 *  renderer could not decode before it opens it. `nativeImage` decodes and writes the JPEG copy. */
const reencodeBackground: Reencode = (bytes, maxEdge) => {
  const img = nativeImage.createFromBuffer(bytes);
  if (img.isEmpty()) return null;
  const { width, height } = img.getSize();
  const scale = Math.min(1, maxEdge / Math.max(width, height, 1));
  const out = scale < 1 ? img.resize({ width: Math.round(width * scale), height: Math.round(height * scale), quality: "best" }) : img;
  const jpeg = out.toJPEG(88);
  return jpeg.byteLength ? { jpeg, ...out.getSize() } : null;
};
/** A video's first frame, as QuickLook draws it for the Finder, at the size a kept picture may be. */
const firstFrameOf: FirstFrame = async (path) => {
  const url = await quickLookThumbnail(backgroundsHome(), path, 1920);
  return url ? Buffer.from(url.slice(url.indexOf(",") + 1), "base64") : null;
};
const backgroundsHome = () => {
  if (!realmHome) throw new Error("Realm is still starting up; try again in a moment.");
  return realmHome;
};
ipcMain.handle("backgrounds:list", () => listBackgrounds(backgroundsHome()));
ipcMain.handle("backgrounds:pick", async (e) => {
  const win = BrowserWindow.fromWebContents(e.sender);
  const options = { title: "Add images and videos", buttonLabel: "Add", properties: ["openFile" as const, "multiSelections" as const],
    filters: [{ name: "Images and videos", extensions: ["png", "jpg", "jpeg", "gif", "webp", "mp4", "m4v", "mov", "webm"] }] };
  const r = win ? await dialog.showOpenDialog(win, options) : await dialog.showOpenDialog(options);
  return addBackgrounds(backgroundsHome(), r.canceled ? [] : r.filePaths, reencodeBackground, firstFrameOf);
});
ipcMain.handle("backgrounds:add", (_e, paths: unknown) =>
  addBackgrounds(backgroundsHome(), Array.isArray(paths) ? paths.filter((p): p is string => typeof p === "string").slice(0, 64) : [], reencodeBackground, firstFrameOf));
ipcMain.handle("backgrounds:update", (_e, id: unknown, patch: unknown) =>
  updateBackground(backgroundsHome(), id, patch && typeof patch === "object" ? patch : {}));
ipcMain.handle("backgrounds:remove", (_e, id: unknown) => removeBackground(backgroundsHome(), id));
ipcMain.handle("backgrounds:image", (_e, id: unknown, size: unknown) => backgroundImageUrl(backgroundsHome(), id, size));
ipcMain.handle("backgrounds:poster", (_e, id: unknown, bytes: unknown) =>
  (bytes instanceof Uint8Array ? setBackgroundPoster(backgroundsHome(), id, Buffer.from(bytes), reencodeBackground) : null));
// A GIF loop's bytes, for the renderer's ImageDecoder; a video streams over realm-background:// instead.
ipcMain.handle("backgrounds:gif", async (_e, id: unknown) => {
  const kept = await backgroundLoopFile(backgroundsHome(), id);
  return kept?.loop === "gif" ? new Uint8Array(await readFile(kept.path)) : null;
});

/** A VS Code colour theme, for `themes.import`. `.jsonc` alongside `.json` because VS Code accepts
 *  comments in these files and plenty of published themes use them; the server's reader strips them. */
ipcMain.handle("pick-theme-file", async (): Promise<string | null> => {
  const r = await dialog.showOpenDialog({
    properties: ["openFile"],
    filters: [{ name: "VS Code colour theme", extensions: ["json", "jsonc"] }],
  });
  return r.canceled ? null : r.filePaths[0] ?? null;
});

/** Compression by PATH, so the store can run it on every icon upload rather than only the ones that
 *  came through the dialog above. A drop onto the picker hands the renderer a `File` whose path never
 *  passed through `pick-icon-image`, which is how a 1.3MB headshot reached `iconAssets.upload` and was
 *  refused by the 512KB cap instead of being downscaled. Best-effort: on any failure the caller uploads
 *  the original and the server's cap is still the boundary. */
ipcMain.handle("compress-icon-image", async (_e, path: unknown): Promise<PickedFile | null> => {
  const picked = typeof path === "string" ? (await describeFiles([path]))[0] ?? null : null;
  if (!picked || !realmHome) return picked;
  try { return await compressIconIfNeeded(realmHome, picked); } catch { return picked; }
});

// Settings page, Permissions tab (Plan 12 W6). Every decision — which rows exist, what state each
// may claim, the no-prompt rule — lives in tcc.ts; only the Electron/fs legs are bound here.
ipcMain.handle("tcc:probe", (): TccRow[] => probeTcc({
  screenStatus: () => systemPreferences.getMediaAccessStatus("screen"),
  cameraStatus: () => systemPreferences.getMediaAccessStatus("camera"),
  microphoneStatus: () => systemPreferences.getMediaAccessStatus("microphone"),
  // false = never show the prompt; querying trust only.
  accessibilityTrusted: () => systemPreferences.isTrustedAccessibilityClient(false),
  openForRead: (path) => { closeSync(openSync(path, "r")); },
}));
/** The renderer names a ROW, never a URL: the pane id is validated against tcc.ts's closed table and
 *  the URL built from it here, so no IPC payload can point `openExternal` anywhere else. */
ipcMain.handle("tcc:open-settings", (_e, pane: unknown) => {
  if (!isTccPermissionId(pane)) throw new Error(`unknown permissions pane: ${String(pane)}`);
  void shell.openExternal(TCC_SETTINGS_URLS[pane]);
});

/** Realm's own page, in a window: the dev server in development, the bundled index.html otherwise. */
const rendererFile = pathToFileURL(join(__dirname, "../renderer/index.html")).href;
function isRealmPage(url: string): boolean {
  const dev = process.env.ELECTRON_RENDERER_URL ? new URL(process.env.ELECTRON_RENDERER_URL).origin : null;
  return dev ? url === dev || url.startsWith(`${dev}/`) : url.split(/[?#]/)[0] === rendererFile;
}

// ── Dictation ────────────────────────────────────────────────────────────────────────────────────
// The renderer listens; the helper turns speech into words (voice-helper.ts). Starting asks for the
// microphone, which is the one prompt dictation raises, and only from the click on the prompter's mic.
const voice = new VoiceHelper(() => voiceHelperPath(app.getAppPath(), process.resourcesPath));
ipcMain.handle("voice:microphone", async (): Promise<string> => {
  if (process.platform !== "darwin") return "granted";
  if (systemPreferences.getMediaAccessStatus("microphone") === "not-determined") await systemPreferences.askForMediaAccess("microphone");
  return systemPreferences.getMediaAccessStatus("microphone");
});
const voiceWindows = new WeakSet<WebContents>();
ipcMain.handle("voice:start", (e) => {
  if (!voiceWindows.has(e.sender)) { voiceWindows.add(e.sender); e.sender.once("destroyed", () => voice.stop(e.sender)); }
  return voice.start(e.sender);
});
ipcMain.on("voice:command", (e, command: unknown) => voice.command(e.sender, command));
ipcMain.on("voice:audio", (e, pcm: unknown) => { if (pcm instanceof Uint8Array) voice.audio(e.sender, pcm); });
ipcMain.on("voice:stop", (e) => voice.stop(e.sender));
ipcMain.handle("voice:voices", () => installedVoices(voiceHelperPath(app.getAppPath(), process.resourcesPath)));
app.on("will-quit", () => voice.stop());

// ── Meetings ─────────────────────────────────────────────────────────────────────────────────────
// Knowing when a meeting or a call starts (meeting-watch.ts). With Settings ▸ General ▸ Meetings on,
// a meeting's link is opened by the system at its start, with a notification two minutes before.
// With "Start the assistant when a call starts" on, a call starting starts the panel's assistant.
const saidMeetingsFile = () => join(app.getPath("userData"), "meetings-said.json");
// Held so the click still lands: a notification nothing refers to can be collected before it.
let meetingNotification: Notification | null = null;
const meetingWatch = new MeetingWatch({
  startHelper: (mode, onLine) => {
    const bin = meetingWatchPath(app.getAppPath(), process.resourcesPath);
    return bin ? startMeetingWatchHelper(bin, mode, onLine) : null;
  },
  now: () => Date.now(),
  at: (time, run) => {
    const timer = setTimeout(run, Math.max(0, time - Date.now()));
    return { cancel: () => clearTimeout(timer) };
  },
  openLink: (link) => void shell.openExternal(link),
  notify: (meeting, onClick) => {
    meetingNotification = new Notification({ title: meeting.title || "Meeting", body: "Starts in 2 minutes" });
    meetingNotification.on("click", onClick);
    meetingNotification.show();
  },
  loadSaid: () => {
    try { return JSON.parse(readFileSync(saidMeetingsFile(), "utf8")) as string[]; } catch { return []; }
  },
  saveSaid: (keys) => {
    try { writeFileSync(saidMeetingsFile(), JSON.stringify(keys)); } catch { /* said again after a relaunch at worst */ }
  },
  onCalendarAccess: (access) => {
    for (const win of BrowserWindow.getAllWindows()) if (!win.isDestroyed()) win.webContents.send("realm:calendar-access", access);
  },
  ownBundleId: () => readComputerBundleId() ?? "co.charmtechnologies.realm",
});
/** The renderer's half of the Meetings switch, as `power:prevent-sleep` is the sleep preference's. */
ipcMain.handle("meetings:open-when-starts", (_e, on: unknown) => { meetingWatch.setOpensMeetings(on === true); });
/** "Start the assistant when a call starts" (assistant-auto-start.ts). The page's Start is the one
 *  the button runs, so the mark goes up the same way. */
const assistantAutoStart = new AssistantAutoStart({
  watchCalls: (on) => meetingWatch.watchCalls(on),
  consented: async () => meetingConsentAccepted((await bridgeClient?.call("settings.get", { key: MEETING_CONSENT_KEY }) as { value?: unknown } | null)?.value),
  listening: () => meetingListening.listening,
  panel: quickChatPanel,
  start: () => sendToAssistantPage("autoStart"),
  now: () => Date.now(),
});
meetingWatch.on("meetingStarted", (meeting) => void assistantAutoStart.meetingStarted(meeting));
meetingWatch.on("callStarted", (app) => void assistantAutoStart.appCallStarted(app));
meetingWatch.on("callEnded", (app) => assistantAutoStart.appCallEnded(app));
ipcMain.handle("meetings:start-assistant-with-call", (_e, on: unknown) => { assistantAutoStart.set(on === true); preparePanel(); });
/** Read again each time it is asked for, so a grant changed in System Settings shows on the page. */
ipcMain.handle("meetings:calendar-access", () => { meetingWatch.checkCalendar(); return meetingWatch.access; });
/** The one place Realm asks macOS for the calendar on its own account: the button in Settings. */
ipcMain.handle("meetings:ask-for-calendar", () => { meetingWatch.askForCalendar(); });
ipcMain.handle("meetings:open-calendar-settings", () => { void shell.openExternal(MAC_SETTINGS_URLS.calendars); });
app.on("will-quit", () => meetingWatch.stop());

// ── Meeting transcript ───────────────────────────────────────────────────────────────────────────
// The same helper in its continuous mode, beside dictation's: "me" from the window's microphone,
// "them" from this Mac's sound output. Nothing here asks for a permission; the window asks for the
// microphone through voice:microphone, from a click, and System Audio Recording is only read.
const transcript = new TranscriptHelper(() => voiceHelperPath(app.getAppPath(), process.resourcesPath));
const transcriptWindows = new WeakSet<WebContents>();
ipcMain.handle("transcript:start", (e) => {
  if (!transcriptWindows.has(e.sender)) { transcriptWindows.add(e.sender); e.sender.once("destroyed", () => transcript.stop(e.sender)); }
  return transcript.start(e.sender);
});
ipcMain.on("transcript:command", (e, command: unknown) => transcript.command(e.sender, command));
ipcMain.on("transcript:audio", (e, source: unknown, pcm: unknown) => { if (pcm instanceof Uint8Array) transcript.sourceAudio(e.sender, source, pcm); });
ipcMain.on("transcript:system-audio", (e) => void transcript.systemAudio(e.sender));
ipcMain.on("transcript:stop", (e) => transcript.stop(e.sender));
app.on("will-quit", () => transcript.stop());

/** A real iPhone's picture, live. macOS reaches a connected iPhone's screen as a camera, so this raises
 *  the camera prompt — on purpose, and only from a click on the pane's Show live. Answers the status
 *  after it: the server's bridge notices a grant by itself within two seconds. */
ipcMain.handle("phone:show-live", async (): Promise<string> => {
  if (systemPreferences.getMediaAccessStatus("camera") === "not-determined") await systemPreferences.askForMediaAccess("camera");
  return systemPreferences.getMediaAccessStatus("camera");
});

// ── Computer control (the `realm-computer` tools' two grants) ───────────────────────────────────
// The one place in the app that may raise a TCC prompt, and only from a click on this row. Reading
// stays prompt-free and uses the same queries `tcc:probe` does; the decisions live in
// computer-access.ts, only the Electron/helper legs are here.

/** Both grants, read without prompting for either — by a helper started for the read, because the
 *  running one keeps the trust it saw at launch. Electron's own queries answer on a build with no
 *  helper at all. */
async function computerGrantState() {
  if (computerHelper.available) {
    try { return await probeGrantsOnce(axHelperPath); } catch { /* fall through to Electron's reads */ }
  }
  return {
    accessibility: systemPreferences.isTrustedAccessibilityClient(false),
    screenRecording: systemPreferences.getMediaAccessStatus("screen") === "granted",
  };
}

/** The bundle id macOS keys Realm's grants to: co.charmtechnologies.realm packaged, Electron's own
 *  under `pnpm dev`. Read from the bundle rather than assumed, so a repair resets the app that asked. */
let computerBundleId: string | null | undefined;
function readComputerBundleId(): string | null {
  if (computerBundleId !== undefined) return computerBundleId;
  try {
    computerBundleId = execFileSync("/usr/libexec/PlistBuddy",
      ["-c", "Print :CFBundleIdentifier", `${appBundlePath(app.getPath("exe"))}/Contents/Info.plist`],
      { encoding: "utf8", timeout: 4000 }).trim() || null;
  } catch { computerBundleId = null; }
  return computerBundleId;
}

const computerGrantHistoryFile = () => join(app.getPath("userData"), "computer-grants.json");
const computerAccess = new ComputerAccess({
  helperAvailable: () => computerHelper.available,
  probe: computerGrantState,
  request: async (id) => {
    if (computerHelper.available) {
      // Preferred when it exists, because it is the only route to Screen Recording's prompt and it
      // raises both from one place.
      await computerHelper.request("requestTrust", { what: id });
    } else if (id === "accessibility") {
      // The `true` is the prompting form: Electron can raise this one dialog by itself, which is why
      // the Accessibility row offers Allow on a build with no helper. Screen Recording has no such API.
      systemPreferences.isTrustedAccessibilityClient(true);
    }
  },
  reset: (service, bundleId) => new Promise<void>((resolve, reject) => {
    // tccutil needs no privileges to reset the calling user's own entries for one bundle id.
    const child = spawn("/usr/bin/tccutil", ["reset", service, bundleId], { stdio: "ignore" });
    child.on("error", reject);
    child.on("exit", (code) => (code === 0 ? resolve() : reject(new Error(`tccutil reset ${service} exited with ${code}`))));
  }),
  openSettings: (id) => { void shell.openExternal(TCC_SETTINGS_URLS[id]); },
  restartHelper: () => computerHelper.stop(),
  loadHistory: () => {
    try { return JSON.parse(readFileSync(computerGrantHistoryFile(), "utf8")) as ComputerGrantHistory; } catch { return {}; }
  },
  saveHistory: (history) => {
    try { writeFileSync(computerGrantHistoryFile(), JSON.stringify(history)); } catch { /* the next read starts over */ }
  },
  build: (() => {
    let built = "";
    try { built = String(Math.round(statSync(app.getPath("exe")).mtimeMs)); } catch { /* version alone */ }
    return `${app.getVersion()}+${built}`;
  })(),
  bundleId: readComputerBundleId,
  macosMajor: Number.parseInt(process.getSystemVersion(), 10) || 0,
  hostName: macHostName({ appName: app.getName(), bundlePath: appBundlePath(app.getPath("exe")), packaged: app.isPackaged }),
  packaged: app.isPackaged,
  signed: __REALM_SIGNED_BUILD__,
});

ipcMain.handle("computer:status", (): Promise<ComputerAccessStatus> => computerAccess.status());

/** Ask macOS for one row, then open the pane its switch is in. The renderer names a ROW, validated
 *  against computer-access.ts's closed set — it can never name an arbitrary method for the helper. */
ipcMain.handle("computer:request", (_e, id: unknown): Promise<ComputerAccessStatus> => {
  if (!isComputerAccessId(id)) throw new Error(`unknown computer access row: ${String(id)}`);
  return computerAccess.allow(id);
});

/** Clear Realm's stale entry for one row (tccutil reset) and ask again. Same closed set: the service
 *  and the bundle id are main's, never the renderer's. */
ipcMain.handle("computer:repair", (_e, id: unknown): Promise<ComputerAccessStatus> => {
  if (!isComputerAccessId(id)) throw new Error(`unknown computer access row: ${String(id)}`);
  return computerAccess.repair(id);
});

// ── The `mac` CLI's access (Permissions tab, "Apps on this Mac") ────────────────────────────────
// Unlike tcc:probe, this half can actually GRANT: for everything but Full Disk Access the grant is a
// prompt, and the only way to raise a prompt is to run a real command — so `mac:grant` runs one. All
// the decisions (which command, which rows may offer it, why a denied row may not) live in
// mac-access.ts; only the child-process/shell legs are here.

/** Run `mac` with a fixed argv. `spawn` with an argv array, never a shell string: nothing here is
 *  ever concatenated into a command line, so there is no quoting bug to have. */
function runMac(bin: string, argv: readonly string[], timeoutMs: number): Promise<{ code: number | null; stdout: string }> {
  return new Promise((resolve) => {
    const child = spawn(bin, [...argv], { env: process.env, stdio: ["ignore", "pipe", "ignore"] });
    let stdout = "";
    child.stdout.on("data", (d: Buffer) => { stdout += d.toString(); });
    const timer = setTimeout(() => child.kill("SIGKILL"), timeoutMs);
    const done = (code: number | null) => { clearTimeout(timer); resolve({ code, stdout }); };
    child.once("error", () => done(null));
    child.once("close", done);
  });
}

/** `mac doctor --json` is documented never to prompt and to always exit 0, so this is safe to run on
 *  every visit to the tab. A missing binary, a crash, or unparseable output all land on `null` rows
 *  — which render as "unknown", not as a page full of green checks. */
async function macAccessStatus(): Promise<MacAccessStatus> {
  const bundlePath = appBundlePath(app.getPath("exe"));
  const host: MacAccessHost = {
    name: macHostName({ appName: app.getName(), bundlePath, packaged: app.isPackaged }),
    bundlePath, packaged: app.isPackaged,
  };
  const bin = resolveMacBin({ pathEnv: process.env.PATH, exists: (p) => existsSync(p) });
  if (!bin) return { cli: { present: false, searched: [...MAC_FALLBACK_DIRS] }, rows: macAccessRows(null, { hostName: host.name }), host };
  const [doctor, version] = await Promise.all([
    runMac(bin, ["doctor", "--json"], 15_000),
    runMac(bin, ["--version"], 5_000),
  ]);
  return {
    cli: { present: true, path: bin, version: parseMacVersion(version.stdout) },
    rows: macAccessRows(parseMacDoctor(doctor.stdout), { hostName: host.name }),
    host,
  };
}

ipcMain.handle("mac:status", (): Promise<MacAccessStatus> => macAccessStatus());
/**
 * The real macOS icon for a capability's app, as a data URL.
 *
 * The permissions page names Calendar, Reminders, Mail and the rest; showing the ACTUAL app icon
 * beside each is the difference between a list of words and a list of things the reader already
 * recognises. Realm draws no stand-in: a capability with no app (Full Disk Access) and one whose app
 * is not installed (the iWork bundles are optional) both answer null, and the row shows nothing.
 *
 * The renderer names a capability ID, never a path — `MAC_CAPABILITIES` owns the paths, so no IPC
 * payload can point `getFileIcon` at an arbitrary file.
 */
ipcMain.handle("mac:app-icon", async (_e, id: unknown): Promise<string | null> => {
  if (!isMacCapabilityId(id)) return null;
  const bundle = MAC_CAPABILITIES[id].appPath;
  if (bundle === null || !existsSync(bundle)) return null;
  const cached = APP_ICON_CACHE.get(bundle);
  if (cached !== undefined) return cached;
  const url = await readAppIcon(bundle);
  APP_ICON_CACHE.set(bundle, url);
  return url;
});

/** Icons never change while the app runs, and the permissions page asks for all thirteen at once
 *  every time it mounts. One `sips` per bundle per launch. */
const APP_ICON_CACHE = new Map<string, string | null>();

/**
 * An application's REAL icon, as a data URL.
 *
 * Deliberately not `app.getFileIcon`. That returns a generic pale rounded square for every bundle on
 * the sealed system volume — Calendar, Reminders and Mail all came back byte-identical at 1209
 * bytes, which is exactly what the empty squares on the permissions page were. `nativeImage` cannot
 * read `.icns` at all (it answers a 0×0 image), so the conversion goes through `sips`, which is the
 * system's own tool for it and present on every macOS.
 *
 * Every failure returns null and the row draws nothing: a bundle with no `CFBundleIconFile`, an
 * icon `sips` cannot convert, a `sips` that is not there. None of them is worth a placeholder that
 * claims to be an app's icon.
 */
async function readAppIcon(bundle: string): Promise<string | null> {
  try {
    const name = execFileSync("/usr/libexec/PlistBuddy",
      ["-c", "Print :CFBundleIconFile", `${bundle}/Contents/Info.plist`],
      { encoding: "utf8", timeout: 4000 }).trim();
    if (!name) return null;
    // `CFBundleIconFile` may or may not carry the extension; both spellings are real.
    const base = `${bundle}/Contents/Resources/${name}`;
    const icns = existsSync(base) ? base : existsSync(`${base}.icns`) ? `${base}.icns` : null;
    if (icns === null) return null;
    const out = join(tmpdir(), `realm-icon-${createHash("sha1").update(icns).digest("hex").slice(0, 12)}.png`);
    execFileSync("/usr/bin/sips", ["-s", "format", "png", "-Z", "64", icns, "--out", out],
      { stdio: "ignore", timeout: 8000 });
    const png = readFileSync(out);
    rmSync(out, { force: true });
    return `data:image/png;base64,${png.toString("base64")}`;
  } catch { return null; }
}

/** Raise ONE capability's macOS prompt, then re-read the audit so what renders is the answer the
 *  user just gave. The renderer names a capability id; the argv comes from mac-access.ts's closed
 *  table, so no IPC payload can choose what runs. The long timeout is the point — the child blocks
 *  in the macOS consent dialog until the user clicks, and killing it early would abandon the prompt. */
ipcMain.handle("mac:grant", async (_e, id: unknown): Promise<MacAccessStatus> => {
  if (!isMacCapabilityId(id)) throw new Error(`unknown mac capability: ${String(id)}`);
  const argv = macGrantArgv(id);
  const bin = resolveMacBin({ pathEnv: process.env.PATH, exists: (p) => existsSync(p) });
  // No binary, or a capability with no prompt (Full Disk Access): report the state, don't pretend.
  if (bin && argv) await runMac(bin, argv, 180_000);
  return macAccessStatus();
});

ipcMain.handle("mac:open-settings", (_e, id: unknown) => {
  void shell.openExternal(macSettingsUrl(typeof id === "string" ? id : ""));
});

/** Full Disk Access has no prompt — it is a drag-the-app-in list. Reveal the bundle so the drag has
 *  something to start from; `showItemInFolder` selects it in Finder. */
ipcMain.handle("mac:reveal-app", () => { shell.showItemInFolder(appBundlePath(app.getPath("exe"))); });

// Settings→App "Updates" row (Plan 15 W1). The gate (dev never; packaged only when signed AND the
// feed is live — see updater.ts's doc comment) lives in main: the renderer can only ever render what
// this instance reports, and a disabled updater never loads electron-updater at all. A signed build
// checks once on launch; download completion gets an explicit restart choice rather than surprising
// the user by terminating active terminals or agent runs.
let updater: RealmUpdater;
updater = new RealmUpdater({
  version: app.getVersion(),
  decision: updaterDecision({ packaged: app.isPackaged, signed: __REALM_SIGNED_BUILD__, feedLive: UPDATE_FEED_LIVE, autoUpdate: platform.autoUpdate }),
  load: async () => (await import("electron-updater")).autoUpdater,
  native: electronAutoUpdater,
  beforeInstall: () => stopServerForUpdate(),
  onInstallFailed: (message, { reopen }) => {
    console.error(`[update] the install did not go through: ${message}`);
    // A launch after a failed install shows a window, so the failure can be read.
    clearResidentRelaunch(app.getPath("userData"));
    if (reopen) { reopenAfterFailedInstall(message); return; }
    // A sheet, or nothing when no window is on screen: Settings → General says the same.
    void askInSheet(BrowserWindow.getFocusedWindow() ?? windows.primary(), { type: "warning", message: "Realm couldn't install the update", detail: message, buttons: ["OK"] });
  },
  onDownloaded: (version) => void (async () => {
    // Restarting stops the server, and every agent working in it, before the installer runs — said
    // here, where the choice is made, rather than discovered after.
    const working = (await daemonCounts())?.working ?? 0;
    const interrupts = working === 0 ? ""
      : ` ${working === 1 ? "1 session is" : `${working} sessions are`} working: restarting stops ${working === 1 ? "it" : "them"}, and ${working === 1 ? "it picks" : "they pick"} up where ${working === 1 ? "it" : "they"} left off after.`;
    const lastTry = previousInstallFailure
      ? ` The last try didn't install (${previousInstallFailure}). If this one doesn't either, download Realm from realm.computer.`
      : "";
    // A sheet on the window the person is in, or no question at all: the rail's restart button and
    // Settings → General carry the same choice, and a download finishes whether or not anyone is there.
    const later = updater.autoInstall
      ? "or keep working: it installs the next time you quit Realm with nothing working"
      : "or keep working and install it later from Settings → General";
    void askInSheet(BrowserWindow.getFocusedWindow(), {
      type: "info",
      title: "Realm update ready",
      message: `Realm v${version} is ready to install.`,
      detail: `Restart now to finish the update, ${later}.${interrupts}${lastTry}`,
      buttons: ["Restart and update", "Later"],
      defaultId: 0,
      cancelId: 1,
    }).then((response) => { if (response === 0) void updater.install(); });
  })(),
  // Pushed, not polled: a download's progress has to reach the rail's button while the window sits
  // at the front, which is exactly when nothing else would make the renderer ask.
  onChange: (status) => { for (const w of BrowserWindow.getAllWindows()) w.webContents.send("updates:changed", status); },
});

/** Settings ▸ General ▸ Updates' "Install updates automatically", read when main (re)connects for
 *  the reason the sleep preference is. */
async function readUpdatesPreference() {
  try {
    const stored = await bridgeClient?.call("settings.get", { key: UPDATES_AUTO_INSTALL_KEY });
    if (stored) updater.setAutoInstall(autoInstallUpdates((stored as { value?: unknown }).value));
  } catch { /* the bridge dropped mid-ask; the next connect asks again */ }
}

/**
 * ⌘Q went to the menu bar with an update in Squirrel's hands: with nothing working, Realm installs it
 * as Restart and update does, and the Realm Squirrel relaunches starts in the menu bar
 * (`resident-relaunch.ts`), so ⌘Q ends where it always did. Anything working, or a window back by the
 * time the server answers, and Realm stays where ⌘Q put it.
 */
const quitIfUpdateWaits = updateOnQuit({
  installsOnQuit: () => updater.installsOnQuit(),
  counts: daemonCounts,
  windowShown: () => BrowserWindow.getAllWindows().some((w) => w.isVisible()),
  install: async () => {
    markResidentRelaunch(app.getPath("userData"), Date.now());
    await updater.install();
  },
});

/** What a launch after a failed install was told about it (`reopenAfterFailedInstall`). */
const INSTALL_FAILED_ARG = "--realm-update-failed=";
const previousInstallFailure = (() => {
  const arg = process.argv.find((a) => a.startsWith(INSTALL_FAILED_ARG));
  if (!arg) return null;
  try { return decodeURIComponent(arg.slice(INSTALL_FAILED_ARG.length)); } catch { return null; }
})();

/**
 * "Restart and update": the server goes before the installer swaps Realm.app.
 *
 * This used to be left running, for the relaunched app's hand-off to deal with. But the installer
 * renames the old Realm.app away and deletes it, so the server the relaunch found was running files
 * that no longer existed — and the hand-off then asked "Restart the agent server?" before any window
 * (in an app the installer had launched in the background, so nobody saw it), or waited on a server
 * that had stopped answering until the launch failed. The person chose to restart; their sessions
 * pick up again on the new server's boot. The experimental drain hand-off is the exception: it exists
 * to let a turn finish across the update, and keeps its server for the new app to drain.
 */
async function stopServerForUpdate(): Promise<void> {
  if (!realmHome || !daemonModeEnabled({ packaged: app.isPackaged, env: process.env.REALM_DAEMON, platform: process.platform })) return;
  const endpoint = serverEndpoint();
  if (endpoint && await handoffMode(endpoint) === "drain") return;
  // The supervisor would only bring back what this stops.
  detachFromDaemon();
  await stopDaemon();
}

/**
 * The install closed the windows and stopped the server, and then did not happen. A fresh launch is
 * the one thing that brings both back as they were; it finds the update still downloaded, and offers
 * it again with the reason this one failed.
 */
function reopenAfterFailedInstall(message: string): void {
  const args = process.argv.slice(1).filter((a) => !a.startsWith(INSTALL_FAILED_ARG));
  app.relaunch({ args: [...args, `${INSTALL_FAILED_ARG}${encodeURIComponent(message)}`] });
  app.exit(0);
}
// The zip of the update this Realm now is: installed, so never read again (updater.ts). The cache is
// where electron-updater's `getAppCacheDir` puts it on macOS.
if (app.isPackaged && process.platform === "darwin") {
  try { pruneInstalledDownload({ cacheDir: join(app.getPath("home"), "Library", "Caches", UPDATER_CACHE_DIR_NAME), version: app.getVersion(), fs: { readFileSync, rmSync } }); }
  catch (e) { console.error(`[updater] could not clear the installed download: ${e instanceof Error ? e.message : String(e)}`); }
}
/** The archive this process loaded, stamped at launch; null under dev, which has none to swap. */
const appAsar = join(process.resourcesPath, "app.asar");
const launchedAsar = app.isPackaged ? readAsarStamp(appAsar) : null;

/**
 * Hand over to the Realm.app that replaced ours, if one has. Asked before anything loads a window:
 * this process would build it from the new archive at the old one's offsets (bundle-swap.ts). The
 * daemon is detached, not stopped — the relaunch adopts or hands it off like any other launch.
 */
function relaunchIfBundleReplaced(): boolean {
  if (!launchedAsar || !asarReplaced(launchedAsar, readAsarStamp(appAsar))) return false;
  console.warn("[update] Realm.app was replaced under this process; relaunching into the new one");
  detachFromDaemon();
  serverChild?.kill("SIGTERM"); // a non-daemon server dies with us, so the relaunch can have its port
  app.relaunch();
  app.exit(0);
  return true;
}

ipcMain.handle("updates:status", () => updater.status());
ipcMain.handle("updates:check", () => updater.check());
ipcMain.handle("updates:download", () => updater.download());
ipcMain.handle("updates:install", () => { void updater.install(); });
ipcMain.handle("updates:auto-install", (_e, on: unknown) => { updater.setAutoInstall(on === true); });

/** The windows a click on a resident's toast is bringing back, for its row to wait on. */
let reopening: Promise<void> | null = null;
/**
 * Desktop notifications (the feed's last hop). The DECISIONS live in notify.ts — this is only the
 * Electron wiring. Two things are worth reading here:
 *
 *   - `windowFocused` is main's own `isFocused()`, not something the renderer claims. The renderer
 *     asks for a toast for every row the server surfaces; whether the user is already looking is a
 *     fact about the window, and main is the one holding it.
 *   - A click hands the ROW ID back to the renderer and nothing else. Main picks the window by the
 *     row's space and knows nothing about panes or read state — `openNotificationTarget` in the store
 *     owns those, and this path reuses it rather than growing a second jump implementation in the
 *     wrong process.
 *
 * In dev these post as "Electron" (the toast's title is the running app's bundle identity, and an
 * unsigned dev binary has Electron's); a packaged Realm.app posts as Realm.
 */
const desktopNotifier = new DesktopNotifier({
  supported: () => Notification.isSupported(),
  // Any Realm window in front counts: the person is looking at Realm, and its own surfaces say it.
  windowFocused: () => BrowserWindow.getFocusedWindow() !== null,
  // Only a window with a page asks for toasts: an unloaded one has no renderer to ask.
  hasWindow: () => windowIdle.loadedCount(windows.all()) > 0,
  create: (o) => new Notification(o),
  // The window used last — which is where the row id goes below, so the window raised is the one
  // that opens the row.
  focusWindow: (spaceId, sessionId) => {
    if (relaunchIfBundleReplaced()) return;
    // A session in a window of its own is opened there, not in its space's window.
    const win = (sessionId ? windows.windowForSession(sessionId) : null) ?? windows.windowToOpen(spaceId);
    // No window at all: this is the resident's own toast, and a click on it is a request to come
    // back. `reattach` brings the windows back; the row id below lands once they exist.
    if (!win) { reopening = reattach(); return; }
    if (win.isMinimized()) win.restore();
    win.show();
    win.focus();
    // macOS: activating the app is separate from focusing the window, and a click that raised the
    // window behind whatever the user was in would be worse than not raising it at all.
    if (process.platform === "darwin") app.focus({ steal: true });
  },
  activate: (id, spaceId, sessionId) => void Promise.resolve(reopening).then(() => {
    reopening = null;
    // The session's own window opens it, else the window showing the row's space. With neither, the
    // one used last does, and switches.
    const win = (sessionId ? windows.windowForSession(sessionId) : null) ?? windows.windowToOpen(spaceId);
    // A click that recreated or unloaded the window has no renderer listening yet: the send waits for
    // its page to load (`did-finish-load` is when a listener exists).
    if (win) void sendOnceUp(windowIdle, win, () => win.webContents.send("realm:notification-activate", id));
  }),
  setBadge: (count) => { app.setBadgeCount(count); },
  // Allow or Deny on a permission's notification: the respond call every card makes, so the answer
  // clears the request everywhere.
  respond: (id, requestId, decision) => {
    void bridgeClient?.call("sessions.respondPermission", { id, requestId, decision }).catch((e: unknown) => {
      console.error("[notify] answering from the notification failed:", e);
    });
  },
});
ipcMain.handle("daemon:quit-and-stop", () => quitAndStopAll());
ipcMain.handle("daemon:endpoint", () => {
  const endpoint = serverEndpoint();
  return endpoint ? { port: endpoint.port, token: endpoint.token } : null;
});
/** The token a window's preload dials with, synchronously so `window.realm.token` is there when the
 *  page's first script runs. Only app windows load a preload; browser panes have none to ask with. */
ipcMain.on("daemon:token", (e) => { e.returnValue = serverEndpoint()?.token ?? null; });
/** A real click or key press in an agent view, heard by the frame preload in its isolated world. Kept
 *  only when it came from an agent view's own frame directly inside a Realm window, and not while an
 *  agent's act is driving the window (app_act's input is trusted too). Answered at once: the frame
 *  waits on it, so the gesture is in the book before the page's own handler can ask to spend it. */
function viewFrameOf(e: IpcMainEvent): string | null {
  const frame = e.senderFrame;
  if (!frame || frame.parent === null || frame.parent.parent !== null || appDriveHost.acting) return null;
  const windowId = e.sender.id;
  if (!gestureWindows.has(windowId)) {
    gestureWindows.add(windowId);
    e.sender.once("destroyed", () => { gestureWindows.delete(windowId); agentViewGestureBook.forget(windowId); });
  }
  return frame.url;
}
ipcMain.on("agent-view:gesture", (e, by: unknown) => {
  e.returnValue = null;
  const url = viewFrameOf(e);
  if (url) agentViewGestureBook.record(e.sender.id, url, by === "key" ? "key" : "pointer");
});
/** The person pressed in a view (arm) or focus left its frame (disarm), as the frame preload heard it.
 *  A disarm is kept even while an agent acts. */
ipcMain.on("agent-view:arm", (e, on: unknown) => {
  e.returnValue = null;
  if (on !== true) { const frame = e.senderFrame; if (frame) agentViewGestureBook.arm(e.sender.id, frame.url, false); return; }
  const url = viewFrameOf(e);
  if (url) agentViewGestureBook.arm(e.sender.id, url, true);
});
const fromPage = (e: IpcMainEvent | IpcMainInvokeEvent) => e.senderFrame === e.sender.mainFrame;
/** Realm's page heard the person's Tab move focus into the view at `url`, which arms it. */
ipcMain.on("agent-view:tabbed-in", (e, url: unknown) => {
  e.returnValue = null;
  if (fromPage(e) && typeof url === "string" && !appDriveHost.acting) agentViewGestureBook.arm(e.sender.id, url, true);
});
/** Realm's page heard a key or a focus change of its own: no view keeps the person's focus. */
ipcMain.on("agent-view:disarm", (e) => { if (fromPage(e)) agentViewGestureBook.disarmAll(e.sender.id); });
ipcMain.on("agent-view:armed", (e, url: unknown) => {
  e.returnValue = fromPage(e) && typeof url === "string" && agentViewGestureBook.armed(e.sender.id, url);
});
/** Realm's page spends a view's gesture on one fill or send. Only a window's own page may. */
ipcMain.handle("agent-view:spend", (e, url: unknown) =>
  fromPage(e) && typeof url === "string" && agentViewGestureBook.spend(e.sender.id, url));
ipcMain.handle("daemon:restart", () => restartRealmServer());
ipcMain.handle("daemon:state-now", () => lastDaemonState);
ipcMain.handle("notify:show", (_e, input: DesktopNotificationInput) => desktopNotifier.show(input));
ipcMain.handle("notify:badge", (_e, count: number) => { desktopNotifier.badge(Number(count)); });
/** Settings ▸ Appearance ▸ Reduce motion, answered on the window that asked — the quick chat is a
 *  window of its own and keeps its own answer in step by asking at its own boot. */
ipcMain.handle("motion:set", (e, pref: unknown) => applyReducedMotion(e.sender, pref));
/** Settings ▸ General ▸ Links, as the renderer last said: where a clicked link opens, and which
 *  browser a link's right-click menu lists first. The renderer reads it at boot and says so. */
let linksOpenIn: LinksOpenIn = LINKS_OPEN_IN_DEFAULT;
ipcMain.on("links:open-in", (_e, pref: unknown) => { if (isLinksOpenIn(pref)) linksOpenIn = pref; });
/** The renderer's half of the sleep preference: the switch's new value, so a change takes effect on
 *  a turn already running rather than at the next status change. */
ipcMain.handle("power:prevent-sleep", (_e, on: unknown) => { sleepGuard.setPreference(on === true); });

/** The key helper (native/RealmKeys.swift): beside the source in a dev build or a live check, in
 *  Resources once packaged. A live check never starts the real one, whose tap would answer the keys of
 *  whoever is at the Mac; it names a stand-in with REALM_KEYS_BIN, which a packaged Realm ignores. */
function realmKeysPath(): string | null {
  if (process.platform !== "darwin") return null;
  if (!app.isPackaged && process.env.REALM_KEYS_BIN) return process.env.REALM_KEYS_BIN;
  if (quiet) return null;
  const dev = join(__dirname, "../../native/bin/realmkeys");
  if (existsSync(dev)) return dev;
  const packaged = join(process.resourcesPath, "realmkeys");
  return existsSync(packaged) ? packaged : null;
}

/**
 * Opens the quick chat from any app: what a double-tap of Command does. The panel opens over the app
 * in front, and a double-tap with it open puts it away, as its chord does. This is the one place that
 * decides where the quick chat opens from outside Realm.
 */
function openQuickChat(): void {
  assistantKeys.openChat();
}

/** The Settings pages showing what the keyboard sends (Keys ▸ From anywhere ▸ Try it). */
const keysWatchers = new Set<WebContents>();
const tellKeysWatchers = (channel: string, value: unknown) => { for (const contents of keysWatchers) if (!contents.isDestroyed()) contents.send(channel, value); };
const realmKeys = new RealmKeys({
  start: (swallow) => {
    const bin = realmKeysPath();
    return bin ? spawn(bin, swallow ? ["--swallow"] : [], { stdio: ["pipe", "pipe", "pipe"] }) : null;
  },
  onDoubleTap: () => openQuickChat(),
  onWatched: (event) => tellKeysWatchers("keys:event", event),
  onState: (state) => tellKeysWatchers("keys:state", state),
});
app.on("will-quit", () => realmKeys.stop());

/** The assistant's chords (assistant-keys.ts), told to the panel's page once it says it hears them. */
const assistantInbox = new PageInbox<WebContents>((page, action) => { if (!page.isDestroyed()) page.send("meeting-assistant:key", action); });
function sendToAssistantPage(action: AssistantPageAction): void {
  if (pageShowsAssistant(action)) quickChatPanel.setAssistant(true);
  assistantInbox.send(quickChatPanel.window()?.webContents ?? null, action);
}
const assistantKeys = new AssistantKeys({
  register: (key, run) => realmKeys.registerChord(key, run),
  panel: {
    isOpen: () => quickChatPanel.isOpen(),
    open: () => quickChatPanel.open(),
    openInactive: () => quickChatPanel.openInactive(),
    close: () => quickChatPanel.close(),
    move: (direction) => {
      const win = quickChatPanel.window();
      if (!win) return;
      const [x, y] = win.getPosition();
      win.setPosition(quickChatPanelStep(x!, screen.getDisplayMatching(win.getBounds()).workArea, direction, win.getBounds().width), y!);
    },
  },
  send: sendToAssistantPage,
  listening: () => meetingListening.listening,
  shown: () => assistantInbox.shown(quickChatPanel.window()?.webContents ?? null),
});
const assistantPages = new WeakSet<WebContents>();
ipcMain.on("meeting-assistant:keys-ready", (e) => {
  const page = e.sender;
  if (page !== quickChatPanel.window()?.webContents) return;
  if (!assistantPages.has(page)) {
    assistantPages.add(page);
    onPageGone(page, () => assistantInbox.forget(page));
  }
  assistantInbox.pageReady(page);
});
ipcMain.on("meeting-assistant:shown", (e, on: unknown) => {
  const win = quickChatPanel.window();
  if (!win || e.sender !== win.webContents) return;
  assistantInbox.setShown(e.sender, on === true);
  quickChatPanel.setAssistant(on === true);
  setQuickChatPanelMode(win, on === true);
});

/** The two settings, read from the server when main (re)connects, as the sleep preference is: a
 *  launch with no window still answers a double-tap. */
async function readKeysPreferences() {
  try {
    const [doubleTap, side, hold, chords, typing] = await Promise.all([KEYS_DOUBLE_TAP_KEY, KEYS_DOUBLE_TAP_SIDE_KEY, KEYS_HOLD_KEY, KEYS_ASSISTANT_KEY, KEYS_ASSISTANT_TAKES_TYPING_KEY].map((key) => bridgeClient?.call("settings.get", { key }) as Promise<{ value?: unknown } | null>));
    if (isHoldKey(hold?.value)) realmKeys.setHoldKey(hold.value);
    realmKeys.setDoubleTapKey(isDoubleTapModifier(side?.value) ? side.value : DOUBLE_TAP_MODIFIER_DEFAULT);
    assistantKeys.set(typeof chords?.value === "boolean" ? chords.value : KEYS_ASSISTANT_DEFAULT);
    assistantKeys.setTakesTyping(typeof typing?.value === "boolean" ? typing.value : KEYS_ASSISTANT_TAKES_TYPING_DEFAULT);
    realmKeys.setDoubleTap(typeof doubleTap?.value === "boolean" ? doubleTap.value : KEYS_DOUBLE_TAP_DEFAULT);
    preparePanel();
  } catch { /* the bridge dropped mid-ask; the next connect asks again */ }
}
ipcMain.handle("keys:state", () => realmKeys.state);
ipcMain.handle("keys:set-double-tap", (_e, on: unknown) => { realmKeys.setDoubleTap(on === true); preparePanel(); });
ipcMain.handle("keys:set-double-tap-side", (_e, side: unknown) => { if (isDoubleTapModifier(side)) realmKeys.setDoubleTapKey(side); });
ipcMain.handle("keys:set-hold", (_e, key: unknown) => { if (isHoldKey(key)) realmKeys.setHoldKey(key); });
ipcMain.handle("keys:set-assistant", (_e, on: unknown) => { assistantKeys.set(on === true); preparePanel(); });
ipcMain.handle("keys:set-assistant-typing", (_e, on: unknown) => { assistantKeys.setTakesTyping(on === true); });
ipcMain.on("keys:watch", (e, on: unknown) => {
  const contents = e.sender;
  if (on !== true) keysWatchers.delete(contents);
  else {
    if (!keysWatchers.has(contents)) {
      keysWatchers.add(contents);
      contents.once("destroyed", () => { keysWatchers.delete(contents); realmKeys.setWatchers(keysWatchers.size); });
    }
    // Said again when the window comes back to the front, perhaps from System Settings with a grant.
    realmKeys.recheck();
  }
  realmKeys.setWatchers(keysWatchers.size);
});
/** Settings ▸ General ▸ Open files in, and the transcript's path menu: the editors this Mac has, and
 *  opening a path that exists in one of them. `existingPath` is the gate Reveal in Finder uses, and it
 *  is the right one here for the same reason it is loose there: an editor is handed the path as a
 *  document to show — a folder becomes a workspace — and runs nothing it opens, which is what keeps
 *  this out of `openablePath`'s mime table. The click is the user's, on a path they can read. */
ipcMain.handle("editors:list", () => installedEditors());
// The path as the transcript shows it, resolved the way Reveal resolves it: `~/…` is this account's
// home and a relative path is the session's working directory's (`base`).
ipcMain.handle("editors:open", async (_e, id: unknown, path: unknown, base?: unknown): Promise<boolean> => openInEditor(id, await existingPath(path, base)));

/**
 * The prompter's `@` list, Apps group: what is installed, and each app's own icon (installed-apps.ts).
 *
 * `REALM_APPS_DIRS` points the scan at other folders (colon-separated) and drops the Dock order
 * unless `REALM_DOCK_PLIST` names one: a live check seeds a scratch Applications folder rather than
 * listing — let alone mentioning — the apps of whoever's Mac it runs on.
 */
const installedApps = new InstalledApps({
  dirs: () => process.env.REALM_APPS_DIRS?.split(":").filter(Boolean) ?? applicationDirs(homedir()),
  dockPlist: () => (process.env.REALM_APPS_DIRS ? process.env.REALM_DOCK_PLIST ?? null : join(homedir(), "Library", "Preferences", "com.apple.dock.plist")),
  // A row draws the icon at 16 points, 32 pixels here; past 64 the PNG is scaled down before it
  // crosses, since a 1024-pixel chunk is all some icons have.
  toDataUrl: (png, px) => {
    if (px <= 64) return `data:image/png;base64,${Buffer.from(png).toString("base64")}`;
    const img = nativeImage.createFromBuffer(Buffer.from(png));
    return img.isEmpty() ? null : img.resize({ width: 64, height: 64, quality: "best" }).toDataURL();
  },
  // An app whose icon lives only in its asset catalog: Quick Look renders a bundle as its icon.
  fallbackIcon: async (appPath) => {
    const img = await nativeImage.createThumbnailFromPath(appPath, { width: 64, height: 64 }).catch(() => null);
    return img && !img.isEmpty() ? img.toDataURL() : null;
  },
});
ipcMain.handle("apps:list", () => installedApps.list());
ipcMain.handle("apps:icons", (_e, paths: unknown) =>
  installedApps.icons(Array.isArray(paths) ? paths.filter((p): p is string => typeof p === "string").slice(0, 64) : []));

/** Attachment thumbnails. An attached file can only ever be NAMED in the renderer unless the pixels
 *  get there somehow: the renderer has no filesystem access (contextIsolation), and the page's CSP is
 *  `img-src 'self' data:` — so `file://` is refused even in a packaged build. A data: URL minted here
 *  is the one channel that needs neither a protocol handler nor a CSP hole.
 *  `fileThumbnail` owns both producers and the choice between them; see attachments.ts. */
ipcMain.handle("attachment-thumbnail", (_e, path: string, size?: unknown): Promise<string | null> => {
  const { px, crop } = thumbnailSize(size);
  return fileThumbnail(realmHome, path, px, crop);
});

/** Opening an attachment the app cannot draw itself. A PDF, a CSV, a `.ts` — `realm-media://` will
 *  never serve one and no element could render it, so the honest answer is the app the user already
 *  reads that type in. `openablePath` is the gate, and it is why this is not `media:open`: that one
 *  answers about paths an AGENT wrote, and must stay narrow. */
ipcMain.handle("attachment:open", async (_e, path: unknown): Promise<void> => {
  const openable = await openablePath(path);
  if (openable) await shell.openPath(openable);
});

/** Paste. A pasted image has no path, and every adapter's contract is a path — so one is made here.
 *  Refuses before the server has announced its home; the renderer surfaces the message. */
ipcMain.handle("save-temp-attachment", async (_e, name: string, mime: string, bytes: Uint8Array): Promise<PickedFile> => {
  if (!realmHome) throw new Error("Realm is still starting up; try the paste again in a moment");
  return saveTempAttachment(realmHome, name, mime, bytes);
});

/** Local media (Plan: inline playback). `stat` is the gate the transcript asks BEFORE it draws
 *  anything: a path harvested from an agent's prose is a guess, and a guess that does not resolve to
 *  a real media file must cost one stat and no pixels. The bytes themselves never come through IPC —
 *  they are streamed over `realm-media://`, which is what lets a video seek. */
ipcMain.handle("media:stat", (_e, candidates: unknown): Promise<(MediaFile | null)[]> =>
  statMedia(Array.isArray(candidates) ? candidates.filter((c): c is string => typeof c === "string") : []));
ipcMain.handle("media:poster", async (_e, path: unknown): Promise<string | null> => {
  if (typeof path !== "string" || !realmHome) return null;
  // Re-gated rather than trusted: `poster` takes a path from the renderer just as the protocol
  // handler does, and QuickLook will happily render a file this app has no business previewing.
  const servable = await servablePath(path);
  return servable ? mediaPoster(realmHome, servable) : null;
});
/** The two things a reader wants from a file they can see but not touch. Both are `shell` calls on
 *  a path re-gated the same way, so neither can be pointed at something that is not media. */
ipcMain.handle("media:reveal", async (_e, path: unknown): Promise<void> => {
  const servable = typeof path === "string" ? await servablePath(path) : null;
  if (servable) shell.showItemInFolder(servable);
});
ipcMain.handle("media:open", async (_e, path: unknown): Promise<void> => {
  const servable = typeof path === "string" ? await servablePath(path) : null;
  if (servable) await shell.openPath(servable);
});
/** A video the player could not decode: whether this Mac can make a copy it can (media-proxy.ts),
 *  and the copy itself — an mp4 under Realm's tmp, which the media scheme serves like any other. */
ipcMain.handle("media:can-transcode", (): boolean => findFfmpeg() !== null);
ipcMain.handle("media:transcode", async (_e, path: unknown): Promise<string> => {
  const servable = typeof path === "string" ? await servablePath(path) : null;
  if (!servable) throw new Error("Realm cannot read that video.");
  if (!realmHome) throw new Error("Realm is still starting up; try again in a moment.");
  return playableCopy(realmHome, servable);
});

/**
 * Any file the app LISTS, as opposed to any file an agent merely named.
 *
 * `media:*` deliberately admits only what an `img`/`video`/`audio` element can decode, because it
 * answers about paths harvested from an agent's prose. These four answer about a row the Library or
 * a session summary is already showing — a file this profile's own index records a session writing
 * or a user attaching — so the gate is existence rather than extension. That difference is why
 * "Reveal in Finder" on a `.ts` file used to do nothing at all: it was asking the media gate a
 * question the media gate is right to refuse.
 *
 * None of the four executes anything. `stat` and `preview` read, `reveal` selects an icon in the
 * Finder, and `save-copy` writes only where a native dialog the user answered put it. Handing a file
 * to the app that OPENS it stays behind `attachment:open`'s mime table, where it belongs, because
 * that one really can run an `.app`.
 */
ipcMain.handle("files:stat", (_e, path: unknown) => statFile(path));
/** A file's text, for the media viewer to draw as the documents pane would (read-text.ts). */
ipcMain.handle("files:read-text", (_e, path: unknown) => readTextFile(path));
/** A few bytes of a listed file, for the preview on its card (read-text.ts). */
ipcMain.handle("files:read-range", (_e, path: unknown, start: unknown, length: unknown) => readFileRange(path, start, length));
/**
 * One folder of a space or a checkout, newest first (`browse.ts`) — what a session's file browser
 * lists.
 *
 * The root comes from the window, and the window only ever passes a `Space.folderPath` or an
 * `Environment.path`: places the app itself created or was pointed at. What is checked HERE is the
 * `dir` under it, because that one is navigation — a `..` in a breadcrumb must not walk out of the
 * folder the panel says it is showing, and `browseFolder` refuses rather than clamping so a bad path
 * is an error rather than a silent listing of somewhere else.
 */
ipcMain.handle("files:browse", async (_e, root: unknown, dir: unknown): Promise<BrowseResult | null> => {
  if (typeof root !== "string" || root.trim() === "") return null;
  try { return await browseFolder(root, typeof dir === "string" ? dir : ""); } catch { return null; }
});
/** Bigger than a tile's, because this one is meant to be read: a PDF's first page, a spreadsheet's
 *  first rows, a page of source. Same two producers as the tile — see `fileThumbnail`. `page` is the
 *  media viewer's, which shows the page at the size of the window: 512px blown up to that is a page
 *  nobody can read. */
const PREVIEW_PX = 512;
const PAGE_PX = 1600;
ipcMain.handle("files:preview", (_e, path: unknown, size?: unknown): Promise<string | null> =>
  fileThumbnail(realmHome, path, size === "page" ? PAGE_PX : PREVIEW_PX));
/** A picture for a shared page, re-encoded here at the page's size (share-images.ts). */
ipcMain.handle("share:image", (_e, path: unknown): Promise<string | null> => shareImage(path));
/** Looser than the other three on purpose: a DIRECTORY is a real thing to reveal, and the transcript's
 *  path menu offers this for one — as does `~/…`, and a path relative to `base`. See `existingPath`.
 *  Answers whether there was anything to reveal, so a menu that asked can say when there was not. */
ipcMain.handle("files:reveal", async (_e, path: unknown, base?: unknown): Promise<boolean> => {
  const found = await existingPath(path, base);
  if (found) shell.showItemInFolder(found);
  return found !== null;
});
/** A path an agent wrote, as the file it names — what the transcript's path menu opens, previews and
 *  reveals. The same gate as Reveal: it answers where something is, and opens nothing. */
ipcMain.handle("files:resolve", (_e, path: unknown, base?: unknown): Promise<string | null> => existingPath(path, base));
/** Quick Look, Share and drag-out (file-actions.ts), behind the same existence gate as Reveal. */
registerFileActions({ gate: existingPath });
/** Download as PDF for the text files the documents pane opens (print-pdf.ts). */
registerPdfExport();
/** Share from a session's title menu: the chat as a PDF on the share sheet (share-pdf.ts). */
registerSharePdf();
/** The Dock icon chosen in Settings ▸ Appearance (app-icon.ts). Only macOS has a Dock to put it on. */
declare const __REALM_DOCK_ICONS__: Record<string, string>;
const appIcons = new AppIconStore(app.getPath("userData"));
const dock = process.platform === "darwin" && app.dock
  ? { setIcon: (png: Uint8Array) => app.dock?.setIcon(nativeImage.createFromBuffer(Buffer.from(png))) }
  : null;
registerAppIcon({ handle: (channel, fn) => ipcMain.handle(channel, fn), store: appIcons, dock });
/** The window's native appearance follows Realm's theme setting (appearance.ts) — applied from the
 *  last run before any window exists, then kept current by the renderer. */
nativeTheme.themeSource = savedAppearance(app.getPath("userData"));
registerAppearance({ on: (channel, fn) => ipcMain.on(channel, fn), fromWindow, theme: nativeTheme, dir: app.getPath("userData") });
registerBootColors({ on: (channel, fn) => ipcMain.on(channel, fn), fromWindow, dir: app.getPath("userData") });
// Off a Mac the system's window controls are drawn over the head row, in the appearance's ink.
if (!platform.insetTrafficLights) nativeTheme.on("updated", () => {
  for (const w of BrowserWindow.getAllWindows()) w.setTitleBarOverlay(titleBarOverlay(nativeTheme.shouldUseDarkColors));
});
/** What's new (whats-new.ts). Decided here, at load, before the server exists to make a new install's
 *  database — which is half of how an install that predates the record is told from a new one. */
registerWhatsNew({
  handle: (channel, fn) => ipcMain.handle(channel, fn),
  notes: { ...__REALM_WHATS_NEW__, url: CHANGELOG_URL },
  state: new WhatsNewState({
    dir: app.getPath("userData"),
    version: __REALM_WHATS_NEW__.version,
    ranBefore: existsSync(join(app.getPath("userData"), windowStateFileName(null))) || existsSync(join(realmHomePath(), "realm.db")),
  }),
});
/**
 * The opening (first-launch.ts). Decided here, with What's new, before the server can make a new home's
 * database. It never plays for a Realm run unpackaged, quiet or on a scratch home unless that run's own
 * script asks, since every live check starts on a fresh home that looks exactly like a first launch.
 */
const openingPlays = openingOn({
  packaged: app.isPackaged, quiet, scratch: liveScratch({ packaged: app.isPackaged, env: process.env }) !== null, env: process.env,
  played: existsSync(join(app.getPath("userData"), PLAYED_FILE)),
  homeHasDatabase: existsSync(join(realmHomePath(), "realm.db")),
  ranBefore: existsSync(join(app.getPath("userData"), windowStateFileName(null))),
});
/** How long a window held for the opening waits before it shows itself whatever the layer did. */
const HELD_WINDOW_MS = 20_000;
/** The layer's window, while one is up. */
let openingLayer: BrowserWindow | null = null;
/** Where a first launch's window will open, in the coordinates of a layer over `area`. */
function firstWindowIn(area: Electron.Rectangle): string {
  const at = firstWindowPlace(screen.getPrimaryDisplay().workArea, WINDOW_SIZE);
  return [at.x - area.x, at.y - area.y, at.width, at.height].join(",");
}
const opening = new Opening({
  openLayer: (sound) => {
    // Over the display Realm's window opens on: the front window's when played again, else the primary.
    const front = windowInFront();
    const display = sound && front ? screen.getDisplayMatching(front.getBounds()) : screen.getPrimaryDisplay();
    // On a Mac the whole display: the layer's level is under the menu bar and the Dock, so the dim runs
    // on behind them. Elsewhere it would cover the taskbar.
    const area = process.platform === "darwin" ? display.bounds : display.workArea;
    const layer = new BrowserWindow({
      ...OPENING_LAYER_OPTIONS, ...area,
      ...(quiet ? QUIET_WINDOW_OPTIONS : {}),
      webPreferences: { preload: join(__dirname, "../preload/index.cjs"), contextIsolation: true, sandbox: true,
        autoplayPolicy: "no-user-gesture-required", backgroundThrottling: false, additionalArguments: ["--realm-surface=opening"] },
    });
    openingLayer = layer;
    layer.setAlwaysOnTop(true, "floating");
    layer.webContents.on("render-process-gone", () => opening.close("the layer's page went away"));
    layer.webContents.on("did-fail-load", () => opening.close("the layer's page did not load"));
    layer.on("closed", () => { if (openingLayer === layer) openingLayer = null; opening.close("the layer was closed"); });
    // A check's layer is shown as its quiet windows are, all but transparent and never in front.
    layer.once("ready-to-show", () => {
      if (layer.isDestroyed()) return;
      if (quiet) layer.showInactive();
      else { layer.show(); layer.focus(); }
    });
    const query: Record<string, string> = sound
      ? { theme: sound.theme, mode: sound.mode, volume: String(sound.volume), reduced: sound.reduced ? "1" : "0" }
      : { mode: nativeTheme.shouldUseDarkColors ? "dark" : "light", window: firstWindowIn(area), ...openingMotionAsked(process.env) };
    const loaded = process.env.ELECTRON_RENDERER_URL
      ? layer.loadURL(`${process.env.ELECTRON_RENDERER_URL}/opening.html?${new URLSearchParams(query)}`)
      : layer.loadFile(join(__dirname, "../renderer/opening.html"), { query });
    return {
      send: (channel, payload) => { if (!layer.isDestroyed()) layer.webContents.send(channel, payload); },
      loaded: loaded.catch(() => {}),
      passThrough: () => { if (!layer.isDestroyed()) layer.setIgnoreMouseEvents(true); },
      destroy: () => { if (openingLayer === layer) openingLayer = null; if (!layer.isDestroyed()) layer.destroy(); },
    };
  },
  setTimer: (fn, ms) => setTimeout(fn, ms),
  clearTimer: (t) => clearTimeout(t as NodeJS.Timeout),
  markPlayed: () => { try { writeFileSync(join(app.getPath("userData"), PLAYED_FILE), `${new Date().toISOString()}\n`); } catch { /* plays again next launch */ } },
  log: launchLog,
});
/** Realm's window as the opening needs it: its content's rectangle in the layer's coordinates. One
 *  per window, so the window a replay asked is known again when it says its wall is drawn. */
const heldWindows = new WeakMap<BrowserWindow, HeldWindow>();
function heldWindow(win: BrowserWindow): HeldWindow {
  let held = heldWindows.get(win);
  if (!held) heldWindows.set(win, held = heldFor(win));
  return held;
}
function heldFor(win: BrowserWindow): HeldWindow {
  return {
    send: (channel, payload) => { if (!win.isDestroyed()) win.webContents.send(channel, payload); },
    show: () => { if (!win.isDestroyed() && !win.isVisible()) { if (quiet) win.showInactive(); else win.show(); } },
    rect: () => {
      const c = win.getContentBounds();
      const at = openingLayer && !openingLayer.isDestroyed() ? openingLayer.getBounds() : { x: 0, y: 0 };
      return { x: c.x - at.x, y: c.y - at.y, w: c.width, h: c.height };
    },
  };
}
const openingSender = (e: IpcMainEvent) => openingLayer && !openingLayer.isDestroyed() && e.sender === openingLayer.webContents;
ipcMain.on("opening:drawn", (e, palette: OpeningPalette, sound: OpeningSound) => {
  const win = BrowserWindow.fromWebContents(e.sender);
  if (!win || !fromWindow(e.sender)) return;
  // Where the window plays it inside itself there is no layer to wait for.
  if (process.platform === "linux") { win.webContents.send("opening:handed", { skipped: false }); return; }
  opening.drawn(heldWindow(win), palette, sound);
});
// The window's channels only from Realm's windows, and `shown` only from the one held; the layer's only from the layer.
ipcMain.on("opening:shown", (e) => {
  const win = BrowserWindow.fromWebContents(e.sender);
  if (win && fromWindow(e.sender)) opening.shown(heldWindow(win));
});
ipcMain.on("opening:done", (e) => { if (fromWindow(e.sender)) opening.done(); });
ipcMain.on("opening:handover", (e) => { if (openingSender(e)) opening.handover(); });
ipcMain.on("opening:skip", (e) => { if (openingSender(e)) opening.skip(); });
ipcMain.on("opening:finished", (e) => { if (openingSender(e)) opening.finished(); });
/** Realm's window in front, or its first: the quick chat panel can have the keyboard and is neither. */
function windowInFront(): BrowserWindow | null {
  const focused = BrowserWindow.getFocusedWindow();
  return focused && windows.all().includes(focused) ? focused : windows.primary();
}
/** Help ▸ Play the Intro: over the window in front, which it hands back as it was. */
function playIntro() {
  const win = windowInFront();
  if (win) opening.replay(heldWindow(win));
}
/**
 * Save a copy of a file somewhere the user names.
 *
 * The destination is the dialog's answer and nothing else — the same rule `save-text` documents, and
 * for the same reason: a renderer-supplied destination would be a write-anywhere primitive. `copyFile`
 * rather than a read-then-write so a file too large to hold in memory is still savable, and so the
 * copy is one syscall the OS can do properly.
 */
ipcMain.handle("files:save-copy", async (_e, path: unknown): Promise<string | null> => {
  const file = await statFile(path);
  if (!file) return null;
  const r = await dialog.showSaveDialog({ defaultPath: join(app.getPath("downloads"), basename(file.path)) });
  if (r.canceled || !r.filePath) return null;
  await copyFile(file.path, r.filePath);
  return r.filePath;
});

const PNG_SIGNATURE = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
const isPng = (bytes: Uint8Array) => bytes.length > PNG_SIGNATURE.length && PNG_SIGNATURE.every((b, i) => bytes[i] === b);
/** The renderer's own PNG under a name it suggests: only the basename is taken, the destination is
 *  the dialog's, and the bytes must be a PNG, which is all the viewer's marked copy ever is. */
ipcMain.handle("files:save-image", async (_e, bytes: unknown, name: unknown, note: unknown): Promise<string | null> => {
  if (!(bytes instanceof Uint8Array) || typeof name !== "string" || !isPng(bytes)) return null;
  const r = await dialog.showSaveDialog({
    defaultPath: join(app.getPath("downloads"), basename(name) || "marked.png"), filters: [{ name: "PNG", extensions: ["png"] }],
    ...(typeof note === "string" && note ? { message: note } : {}),
  });
  if (r.canceled || !r.filePath) return null;
  await writeFile(r.filePath, bytes);
  return r.filePath;
});

/**
 * Replace, or carry on with, a daemon running code this app did not ship.
 *
 * The user is asked only when something is actually working, because that is the only thing a
 * restart costs: sessions resume from their provider ids on the ordinary boot path, runs are
 * requeued by `recoverOnBoot`, and terminals come back with what they printed. A turn that happens
 * to be mid-flight is the exception, and it is the one the dialog exists for.
 */
async function handOff(state: DaemonState, why: HandoffWhy): Promise<HandoffResult> {
  // A server from before the token split has its only token in its state file; one since takes the
  // app's, and refuses `daemon.drain` and `settings.get` from the CLI's.
  const running = { ...state, token: appTokenFor(state.home, state) ?? state.token };
  // Asked together: each waits out its own timeout on a server that will not answer, and one after
  // another they were seconds of an update's relaunch with nothing on screen.
  const [work, mode] = await Promise.all([daemonWork(running), handoffMode(running)]);
  let decision = decideHandoff({ why, work });
  if (decision.kind === "confirm") {
    const copy = handoffCopy(decision);
    const buttons = decision.keepable ? [copy.restart, copy.keep] : [copy.restart];
    const response = await askAppModal({
      type: "question", buttons, defaultId: 0, cancelId: decision.keepable ? 1 : 0,
      message: copy.message, detail: copy.detail,
    });
    decision = response === 0 ? { kind: "restart" } : { kind: "keep" };
  }
  if (decision.kind === "keep") return { kind: "adopt", stale: why === "replaced" ? "bundle" : why };
  // Experimental, and off by default: let the old daemon finish what is in flight instead of
  // interrupting it. Best-effort — a daemon that will not take `daemon.drain` (an older build that
  // does not have the method, which is exactly the `protocol` case) gets the SIGTERM below anyway.
  if (mode === "drain") {
    try {
      await callDaemon(running, "daemon.drain", {});
      launchLog("[daemon] draining the previous server; waiting for it to finish");
      if (await waitForExit(running.pid, DRAIN_WAIT_MS, realProcessOps)) return { kind: "replaced" };
      launchLog("[daemon] drain did not finish in time; stopping it");
    } catch (e) {
      launchLog(`[daemon] drain refused (${e instanceof Error ? e.message : String(e)}); stopping it`);
    }
  }
  // Stop it, and for certain. It used to be SIGTERM and ten seconds' grace, after which the launcher
  // carried on whether or not the old server had gone — and one whose shutdown hung (an agent that
  // would not exit, a socket the Mac's sleep had broken) lived on beside the new one, running from a
  // Realm.app that was no longer there and holding it so a fresh copy could not be dragged over it.
  await replaceServer(running);
  return { kind: "replaced" };
}

/** How long a drain is given before it is stopped instead. Generous, because the whole point is a
 *  turn finishing; capped, because a session that keeps being handed work never goes quiet. */
const DRAIN_WAIT_MS = 120_000;

/**
 * Stop the realm-server a state file names: SIGTERM, then SIGKILL if its shutdown hangs. A pid that is
 * no longer realm-server is somebody else's now, and is never signalled — the file and the lock it
 * left are, instead, forgotten, or the lock would turn the next server away.
 */
async function replaceServer(state: DaemonState, why?: "unresponsive" | "draining" | "unowned"): Promise<void> {
  if (!runsServer(state.pid, state.entry, realProcessOps)) { forgetDeadServer(state); return; }
  launchLog(`[daemon] stopping realm-server pid ${state.pid}`);
  // One that has not answered a probe in ten seconds will not run its own shutdown in ten more, and
  // this is all time the launch spends with nothing on screen.
  const grace = why === "unresponsive" ? UNRESPONSIVE_STOP_WAIT_MS : STOP_WAIT_MS;
  if (!(await stopServerProcess(state.pid, realProcessOps, grace))) launchLog(`[daemon] pid ${state.pid} survived SIGKILL`);
}
const UNRESPONSIVE_STOP_WAIT_MS = 3_000;

/** The user's handoff preference, read from the daemon we are replacing — it is the one holding the
 *  settings table. Unreadable means the default, which is `restart`. */
async function handoffMode(running: DaemonEndpoint): Promise<string> {
  try {
    const v = await callDaemon(running, "settings.get", { key: DAEMON_HANDOFF_MODE_KEY });
    return resolveHandoffMode((v as { value?: unknown } | null)?.value);
  } catch { return DAEMON_HANDOFF_MODE_DEFAULT; }
}

/** What the daemon we are about to replace has running, or null when it will not say. */
async function daemonWork(running: DaemonState): Promise<DaemonWork> {
  try {
    const info = await callDaemon(running, "daemon.info", {});
    const r = info as { working?: unknown; activeRuns?: unknown };
    if (typeof r?.working !== "number" || typeof r.activeRuns !== "number") return null;
    return { working: r.working, activeRuns: r.activeRuns };
  } catch { return null; }
}

/** The app's RPC token (app-token.ts): handed to every server this launch starts, or the sealed copy
 *  it reattached with. Only in memory, and in the renderer, which asks for it over IPC. */
let appToken: string | null = null;

function useAppToken(home: string, token: string): string {
  appToken = token;
  const live = liveAppTokenFile({ packaged: app.isPackaged, env: process.env.REALM_LIVE_APP_TOKEN, home });
  if (live) {
    mkdirSync(home, { recursive: true });
    writeFileSync(live, token, { mode: 0o600 });
  }
  return token;
}

const ourAppToken = (home: string): string => appToken ?? useAppToken(home, mintAppToken());

/** The app's token for the server `state` describes: ours, or the sealed copy a previous launch left
 *  for it. Null for a server nobody here can drive. */
function appTokenFor(home: string, state: DaemonState): string | null {
  if (appToken && state.appTokenSha256 === appTokenSha256(appToken)) return appToken;
  return unsealAppToken(home, state, safeStorage);
}

/** Start a detached realm-server on `home`. One path, used by the launcher and by the supervisor —
 *  a respawn must be identical to a first spawn or the second one is a different daemon. */
function startDaemonProcess(home: string): void {
  const token = ourAppToken(home);
  // Sealed for the next launch, which finds this daemon still running and has no other way to it.
  if (!sealAppToken(home, token, safeStorage)) launchLog("[daemon] no Keychain to seal the app's token with; the next launch will restart the server");
  const fd = openDaemonLog(home);
  try { daemonChild = spawnDaemon({ home, logFd: fd, appToken: token }); } finally { closeDaemonLog(fd); }
}

/**
 * Get realm-server, in whichever of its two shapes this build uses.
 *
 * Packaged: a daemon that outlives this process, found if one is already up and started if not. Dev
 * and the live checks: the child on a pipe it has always been, with daemon mode off so nothing is
 * left behind when the app exits. Both ends hand back the same three facts, so everything downstream
 * of here is written once.
 */
/** Closes the notice a launch shows while its server is busy with maintenance (launch-wait.ts). Called
 *  once the first Realm window is open, so closing it is never the last window closing. */
let closeLaunchWait: (() => void) | null = null;
/** Set once the launch has opened its Realm windows. A last window closed before then was the notice. */
let launchedWindows = false;

async function startRealmServer(): Promise<{ port: number; home: string; token: string }> {
  const home = realmHomePath();
  if (agentShellOnOwnersHome({ packaged: app.isPackaged, env: process.env, home, defaultHome: defaultRealmHome() })) {
    throw new Error(`started from an agent's shell on ${home}, the owner's home; not touching the server there`);
  }
  if (daemonModeEnabled({ packaged: app.isPackaged, env: process.env.REALM_DAEMON, platform: process.platform })) {
    const handle = await ensureDaemon({
      home,
      ourBundleId: bundleIdOf(statSync(serverEntry())),
      readState: readDaemonState,
      probe: (port, token) => probeDaemon({ port, token }),
      spawn: startDaemonProcess,
      ownToken: (state) => appTokenFor(home, state),
      onHandoff: (running, why) => handOff(running, why),
      replace: replaceServer,
      bundleOnDisk: (entry) => { try { return bundleIdOf(statSync(entry)); } catch { return "missing"; } },
      readMaintenance,
      // The notice wins over the opening: it is what the wait is for.
      onWait: (marker) => { opening.close("a maintenance notice"); closeLaunchWait ??= showLaunchWait(marker.what, quiet ? QUIET_WINDOW_OPTIONS : {}); },
      clearStrays: () => clearStrayServers(home),
      log: launchLog,
    });
    staleDaemon = handle.stale;
    return { port: handle.port, home, token: useAppToken(home, handle.token) };
  }
  const { child, ready } = startServer({ home, appToken: ourAppToken(home) });
  serverChild = child;
  child.on("exit", () => { if (serverChild === child) serverChild = null; });
  const started = await ready;
  // The server writes its state file before its ready line. One that did not is not one the bridge's
  // redials or the CLI could find, so a missing file is a hard failure rather than a degraded start.
  if (!readStateForPort(started.home, started.port)) throw new Error(`realm-server started on port ${started.port} but wrote no matching ${daemonStatePath(started.home)}`);
  return { port: started.port, home: started.home, token: ourAppToken(started.home) };
}

/**
 * One Realm per machine.
 *
 * Absent until now, which was survivable while each launch owned its own server child on its own
 * ephemeral port. It stops being survivable the moment the server outlives the app: two launches
 * would mean two processes racing one `realm.db`, and the home lock in realm-server would turn the
 * second one into a startup error the user did not ask for. Cheaper and clearer to never get there.
 *
 * The second launch exits immediately; this one raises the window it already has.
 */
if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  app.on("second-instance", () => {
    if (relaunchIfBundleReplaced()) return;
    const win = windows.primary();
    // Linux and Windows have no Dock to click (`activate` is a Mac event): launching Realm again is
    // how a resident Realm with no window gets one back.
    if (!win) { if (process.platform !== "darwin") void reattach(); return; }
    if (win.isMinimized()) win.restore();
    win.show();
    win.focus();
  });
}

/** The quits that must not end in the menu bar: a signal, and macOS logging out or shutting down.
 *  Both reach `before-quit` as the same `app.quit()` as ⌘Q, so they set the flags first. */
function quitWhenTold() {
  quitOnSignals(process, (signal) => {
    console.error(`[quit] ${signal}`);
    ({ quittingForReal, detachOnQuit } = quitFlagsFor("signal"));
    // A server this process owns (the non-daemon shape) goes with it; a daemon is left to the next launch.
    serverChild?.kill("SIGTERM");
    app.quit();
  });
  // Posted before macOS sends the quit itself, which then reaches `before-quit` with these set.
  powerMonitor.on("shutdown", () => { ({ quittingForReal, detachOnQuit } = quitFlagsFor("system-shutdown")); });
}

app.whenReady().then(async () => {
  quitWhenTold();
  const startResident = takeResidentRelaunch(app.getPath("userData"), Date.now());
  if (startResident && process.platform === "darwin") app.dock?.hide();
  try {
    // Nothing Realm draws asks for the camera, and nothing it shows may: the camera grant is the
    // phone's picture's (capture-guard.ts says why), and the browser partition refuses the same. The
    // microphone is dictation's, and only Realm's own page may ask for it.
    refuseCapture(session.defaultSession, isRealmPage);
    sameOriginSimulatorInput(session.defaultSession, isRealmPage);
    guardAgentViewRequests(session.defaultSession);
    installMenu();
    // The opening plays while Realm starts, so start-up time hides inside it (first-launch.ts). A layer
    // that cannot be see-through (Linux) leaves it to the window.
    if (openingPlays && process.platform !== "linux") {
      opening.start();
      const displaysChanged = () => opening.close("the displays changed");
      screen.on("display-added", displaysChanged);
      screen.on("display-removed", displaysChanged);
      // Not for the work area alone: Realm's own tile can make a full Dock a point shorter.
      screen.on("display-metrics-changed", (_e, _display, changed) => { if (changed.some((m) => m !== "workArea")) displaysChanged(); });
    }
    startBackdropState();
    // Before the first window, so the chosen icon is the one the Dock bounces.
    const savedIcon = appIcons.saved(__REALM_DOCK_ICONS__);
    if (savedIcon) dock?.setIcon(savedIcon);
    // Launched from Finder, the app inherits launchd's minimal PATH — no Homebrew, no agent CLIs, no
    // mac-cli. Adopt the login shell's PATH BEFORE the first spawn: the server child inherits this
    // env, and every probe/terminal/agent it spawns inherits the server's. The answer saved at an
    // earlier launch is used at once and the shell asked again behind it (login-path-cache.ts says
    // why that is safe); only a launch with nothing saved waits. Failure (exotic shell, timeout)
    // degrades to current PATH + /opt/homebrew/bin:/usr/local/bin — see login-shell-path.ts.
    const launchPath = process.env.PATH;
    const shell = process.env.SHELL || "/bin/zsh";
    const { login, fresh } = await startupLoginPath({
      file: join(app.getPath("userData"), "login-shell-path.json"),
      shell,
      lookup: () => loginShellPath(shell),
    });
    process.env.PATH = mergePath(launchPath, login);
    if (!login && process.platform !== "win32") console.warn("[env] login-shell PATH resolution failed; using fallback:", process.env.PATH);
    void fresh.then((answer) => {
      if (answer && answer !== login) process.env.PATH = refreshedPath({ current: process.env.PATH, launch: launchPath, saved: login, fresh: answer });
    });
    const info = await startRealmServer();
    serverInfo = info;
    realmHome = info.home;
    // Before the first window, so its first browser panes and the sign-ins page find every profile —
    // and so sign-ins saved before profiles had their own are handed to their profile at launch.
    await profileDirectory.refresh();
    // Before any window restores its layout: an incognito tab never comes back. An older server has
    // no such method and no incognito tabs either.
    await askServer("browsers.sweepIncognito", {}).catch(() => {});
    // A store that cannot be read this moment is left as it is, and read again on its next use.
    try { secrets()?.adoptUnownedRows(); } catch (e) { console.error("[secrets]", e instanceof Error ? e.message : e); }
    // Media streaming opens only once home is known: `media:poster` writes QuickLook scratch under it.
    handleMediaProtocol();
    handleBackgroundProtocol(info.home);
    // Sweep once at launch; saveTempAttachment sweeps again on every paste, so a session that never
    // restarts the app is bounded too.
    void sweepTempFilesAtLaunch(info.home).catch(() => {});
    if (startResident) goResident();
    else await restoreWindows(info);
    launchedWindows = true;
    closeLaunchWait?.();
    // Disabled builds return their existing state without loading electron-updater. Signed packaged
    // builds check the public feed and download in the background; failures remain visible in
    // Settings without blocking startup.
    void updater.check();
    // …and keeps looking while it is open (updater.ts `scheduleUpdateChecks`): a Realm left open for
    // days would otherwise never offer the update it was released for.
    scheduleUpdateChecks(updater, {
      every: (fn, ms) => setInterval(fn, ms),
      onFocus: (fn) => app.on("browser-window-focus", fn),
    });
    // Realm Mobile's presence: the lock is an event, the idle clock has none and is polled, and every
    // window opening or closing looks again (createWindow). Only changes reach the server.
    powerMonitor.on("lock-screen", () => presence.setLocked(true));
    powerMonitor.on("unlock-screen", () => presence.setLocked(false));
    powerMonitor.on("resume", () => presence.check());
    powerMonitor.on("resume", () => meetingWatch.wake());
    setInterval(() => presence.check(), PRESENCE_POLL_MS);
    // W3: register main as the browser host executor on realm-server's RPC socket. Ops for a view
    // that does not exist fail honestly inside the executor; the bridge just relays.
    // The user chose to keep an older server working. Said once, and held, so a window opened later
    // (or reloaded) hears it too rather than silently working against the wrong build.
    if (staleDaemon) publishDaemonState({ kind: "stale", why: staleDaemon });
    if (daemonModeEnabled({ packaged: app.isPackaged, env: process.env.REALM_DAEMON, platform: process.platform })) {
      daemonSupervisor = new DaemonSupervisor({
        logPath: daemonLogPath(info.home),
        recordedPid: () => readDaemonState(info.home)?.pid ?? null,
        pidAlive: (pid) => { try { process.kill(pid, 0); return true; } catch (e) { return (e as NodeJS.ErrnoException).code === "EPERM"; } },
        spawn: () => startDaemonProcess(info.home),
        onState: (state) => {
          launchLog(`[daemon] ${state.kind === "failed" ? `giving up; see ${state.logPath}` : state.kind}`);
          publishDaemonState(state);
        },
      });
    }
    agentBridge = startBrowserAgentBridge({
      endpoint: () => serverEndpoint() ?? info,
      hasWindow: () => windows.size > 0,
      onConnected: (client) => { bridgeClient = client; daemonSupervisor?.onConnected(); void refreshTray(); void readSleepPreference().then(refreshSleepGuard); void readMeetingsPreference(); void readUpdatesPreference(); void readKeysPreferences(); void readPairedPhones(); void readQuickChatPanelSettings(); presence.reset(); void profileDirectory.refresh(); },
      // Both on the same event: the bridge redials every two seconds, which is exactly the cadence a
      // supervisor watching for a dead pid wants, so it needs no clock of its own.
      onDisconnected: () => { bridgeClient = null; sleepGuard.setWorking(0); sleepGuard.setWaiting(0); daemonSupervisor?.onDisconnected(); daemonSupervisor?.tick(); },
      onEvent: (event, payload) => {
        // A profile made, renamed or deleted: main's partitions, names and sign-ins follow.
        if (event === "profiles.changed") { void profileDirectory.refresh().then(retitleWindows); return; }
        // A space made, renamed or deleted: the window showing it is titled by its name.
        if (event === "spaces.changed") { void refreshSpaceNames(); return; }
        // The counts the tray shows change on exactly one event.
        if (event === "session.status") { void refreshTray(); void refreshSleepGuard(); void wakeBusyWindows(payload); return; }
        // An agent needs a pane in a space held at launch: its window opens, behind the person's.
        const paneIn = paneSpace(event, payload);
        if (paneIn) { void paneWindows.needed(paneIn, payload); return; }
        // A phone paired or removed: whether a waiting session keeps the Mac awake goes with it.
        if (event === "remote.changed") {
          const phones = (payload as { phones?: unknown } | undefined)?.phones;
          sleepGuard.setPhones(Array.isArray(phones) ? phones.length : 0);
          return;
        }
        // And the resident's own toasts, for the case the renderer used to own alone: with no window
        // there is nobody to ask for one, and a toast is the whole of how anything reaches you.
        if (event === "notifications.changed") void residentToast(payload);
      },
      handleOp: (op, params, deadline) => {
        // Answered here rather than in the executor: it needs no window and no CDP, and realm-server
        // asks for it the instant it registers. `exportOauthKey` is the ONE key that leaves main;
        // there is deliberately no sibling op for the credential key.
        if (op === "oauthKey") return Promise.resolve({ key: secrets()?.exportOauthKey() ?? null });
        if (op === "machineKey") return Promise.resolve({ key: secrets()?.exportMachineKey() ?? null });
        if (op === "eggsKey") return Promise.resolve({ key: secrets()?.exportEggsKey() ?? null });
        if (op === "remoteKey") return Promise.resolve({ key: secrets()?.exportRemoteKey() ?? null });
        // Computer-use ops share this socket but not the browser executor: they need no window and
        // no view, so they are answered before the window check below. A `mac` machine's frame
        // (`machineCaptureOnce`) is held back in 2.6.1 and goes on to the browser host, which refuses
        // it, as in 2.6.0: each frame is a whole accessibility snapshot on the helper, which keeps one
        // per app, so a pane or a phone watching an app would leave an agent's `computer_snapshot` of
        // it stale before its `computer_act`; and the path is unfinished — the frame has no size, and
        // `vm_act`'s points take no account of where the app's window is.
        if (op.startsWith("computer")) return computerHost.handleOp(op, params);
        // The resource report's question about the app's own processes: no window needed either.
        if (op === "appMetrics") return Promise.resolve(appProcesses());
        if (op === "browserSweep") return sweepBrowsers(params);
        if (op === "windowSweep") return sweepWindows(params);
        // Realm's own window, which is a different target from any browser view — so these are
        // answered before the executor below, whose `host` is about panes and would refuse first
        // with a message about a pane.
        if (op === "appSnapshot") return appDriveHost.snapshot((params as { scope?: Parameters<typeof appDriveHost.snapshot>[0] }).scope);
        if (op === "appAct") return appDriveHost.act((params as { action: BrowserAction }).action, (params as { actor?: unknown }).actor, deadline, (params as { driver?: unknown }).driver);
        // Level B: Electron is here, the window is not. The refusal names the actual fix, because
        // "Realm is not connected" would be false — it is connected, that is how this message got
        // here — and an agent told the wrong problem retries the wrong thing. Ops are never queued
        // for a window that might open: a CDP click executed four minutes late against a page that
        // moved on is worse than a refusal.
        if (windows.size === 0) return Promise.reject(new Error("Realm's window is closed — open it from the menu bar, then try again"));
        // A picture of a board's screen, drawn in the hidden window (canvas-snap.ts) between the person's presses.
        if (op === "cardPicture") {
          const { url, w, h, scale, urgent, bounds } = params as { url: string; w: number; h: number; scale?: number; urgent?: boolean; bounds?: SnapBounds };
          return cardSnapper.snap({ url, w, h, scale: scale ?? SNAP_SCALE, urgent: urgent === true, deadline, ...(bounds ? { bounds } : {}) })
            .then((png) => ({ png: png.toString("base64") }), (e: unknown) => {
              console.error(`[card picture] ${e instanceof Error ? e.message : String(e)}`);
              throw e;
            });
        }
        // A phone watching a pane: the views of every window, and a picture of one with its secret
        // fields covered (phone-frame.ts). Neither loads a page or attaches to one.
        // An incognito tab's page never leaves the Mac.
        const phoneViewsOf = (pane: BrowserPane) => pane.phoneViews().filter((id) => !isIncognitoPartition(pane.partitionOf(id)));
        if (op === "phoneViews") return Promise.resolve({ browserIds: [...windowPanes.values()].flatMap(({ pane }) => phoneViewsOf(pane)) });
        if (op === "phoneFrame") {
          const { browserId, maxSide, quality } = params as { browserId: string; maxSide: number; quality: number };
          const pane = [...windowPanes.values()].find((w) => phoneViewsOf(w.pane).includes(browserId))?.pane;
          return pane ? pane.phoneFrame(browserId, { maxSide, quality }) : Promise.resolve({ data: null, width: 0, height: 0 });
        }
        return agentHost.handleOp(op, params, deadline);
      },
      onLog: (line) => console.error(line),
    });
  } catch (e) {
    launchLog("[launch] Realm failed to start:", e);
    // A failure is seen, never held under the layer.
    opening.close("start-up failed");
    dialog.showErrorBox("Realm failed to start", e instanceof Error ? e.message : String(e));
    // Out, rather than into the menu bar: with no server behind it a resident Realm could open nothing,
    // and only the tray's quit would ever end it.
    quittingForReal = true;
    detachOnQuit = true;
    app.quit();
  }
});
/**
 * Closing the last window no longer quits.
 *
 * It used to, because closing Realm and stopping the work were the same act. They are two acts now,
 * and this gesture only ever meant the first one — see `quit-policy.ts`. The dock icon goes away and
 * the menu-bar item comes up, so there is always exactly one visible sign that something is running.
 */
function lastWindowClosed(): void {
  if (lastWindowClosedStep({ quittingForReal, launched: launchedWindows }) === "go-resident") goResident();
}
app.on("window-all-closed", lastWindowClosed);

/** Reopening from the dock, Spotlight, or the tray's *Open Realm*. */
app.on("activate", () => { void reattach(); });

/**
 * Let go of realm-server without stopping it: the bridge, the computer-use helper, the driving
 * indicator. Everything here belongs to THIS process and means nothing once it is gone; nothing here
 * touches the server.
 */
function detachFromDaemon() {
  daemonSupervisor?.stop();
  daemonSupervisor = null;
  computerDriving.dispose();
  computerHelper.stop();
  agentBridge?.stop();
  agentBridge = null;
}

/**
 * Stop realm-server, and every pty and agent it owns.
 *
 * By pid from the state file rather than through our own child handle, because after this feature
 * most launches have no handle: the daemon they are talking to was started by a previous launch and
 * adopted. SIGTERM is the graceful path — the server's own handler clears its state file, releases
 * the home lock, closes the ptys and closes the database.
 */
async function stopDaemon(): Promise<void> {
  const home = realmHome ?? realmHomePath();
  // Our own child needs no `ps` to say it is ours — and Windows, where it is the only kind, has none.
  serverChild?.kill("SIGTERM");
  const pids = new Set<number>();
  for (const pid of [daemonChild?.pid, readDaemonState(home)?.pid]) if (pid) pids.add(pid);
  serverChild = null;
  daemonChild = null;
  // Waited for, and SIGKILLed past the grace: the tray's quit is the one Realm tells people to use
  // before installing a fresh copy, and Finder will not replace a Realm.app anything is running from.
  await Promise.all([...pids].map((pid) => (runsServer(pid, SERVER_ENTRY_SUFFIX, realProcessOps) ? stopServerProcess(pid) : true)));
  await clearStrayServers(home);
}

/** Stop every realm-server still holding `home` that nothing names — what an older Realm's hand-off
 *  left running when the server it stopped did not go (daemon-stop.ts). */
async function clearStrayServers(home: string): Promise<void> {
  const strays = await stopStrayServers(home, []);
  if (strays.length) launchLog(`[daemon] stopped realm-server left running from before: pid ${strays.join(", ")}`);
}

/**
 * The banner's "Restart Realm's server", offered once a window has stopped redialing or the
 * supervisor has given up. Resolves when main has done what it can; the window dials again after, and
 * finds the new server through `serverEndpoint`.
 */
async function restartRealmServer(): Promise<void> {
  if (!realmHome) return;
  // The server answers, so the window only has to dial where it is now. Asked, rather than read off
  // main's bridge: a server that stopped answering can leave that socket open, and the button that
  // trusted it did nothing at all.
  const endpoint = serverEndpoint();
  if (endpoint && await probeDaemon({ port: endpoint.port, token: endpoint.token })) return;
  if (daemonSupervisor) {
    // Running but not answering. Its home lock would turn the new one away, so it goes first — but
    // only if the pid is still realm-server: a pid from a stale file may be somebody else's by now.
    const recorded = readDaemonState(realmHome);
    if (recorded) await replaceServer(recorded);
    await clearStrayServers(realmHome);
    daemonSupervisor.restartNow();
    return;
  }
  // The server is this process's own child here, and nothing brings it back but this.
  const old = serverChild;
  if (old?.pid) await stopServerProcess(old.pid);
  const { child, ready } = startServer({ home: realmHome, appToken: ourAppToken(realmHome) });
  serverChild = child;
  child.on("exit", () => { if (serverChild === child) serverChild = null; });
  await ready;
}

/**
 * Put the UI away and leave the work running.
 *
 * The tray comes up here and not on the next status event, because the failure this whole design can
 * produce is somebody who thinks they quit and did not — and an empty menu bar for the two seconds
 * until an event happens to arrive is exactly that failure, briefly.
 */
function goResident() {
  sessionTray.show();
  if (process.platform === "darwin") app.dock?.hide();
  // The server stops relaying browser-pane ops to a process with no pane to run them in, and starts
  // saying so in words that name the real problem.
  void bridgeClient?.call("browserHost.register", { hasWindow: false }).catch(() => {});
}

/** Bring a window back, optionally landing on one session — in the window showing that session's
 *  profile when one is open, else the window used last, else a new first window. */
async function reattach(target?: { sessionId: string; spaceId: string | null } | { spaceId: string; path: string }) {
  // Even with a window up: everything it loads lazily from here on would come from the wrong file.
  if (relaunchIfBundleReplaced()) return;
  if (process.platform === "darwin") app.dock?.show();
  const profileId = target?.spaceId ? await profileOfSpace(target.spaceId) : null;
  // A session in a window of its own is already open there.
  const ownWindow = target && "sessionId" in target ? windows.windowForSession(target.sessionId) : null;
  let win = ownWindow ?? (target?.spaceId ? windows.windowForSpace(target.spaceId) ?? await openHeld(target.spaceId) : null)
    ?? (profileId ? windows.windowFor(profileId) : null) ?? windows.primary();
  if (win && !win.isDestroyed()) {
    await raiseAwake(win);
  } else if (serverInfo) {
    await restoreWindows(serverInfo);
    win = windows.windowToOpen(target?.spaceId ?? null);
  }
  sessionTray.hide();
  void bridgeClient?.call("browserHost.register", { hasWindow: true }).catch(() => {});
  if (target && !ownWindow) win?.webContents.send("sessionId" in target ? "realm:open-session" : "realm:open-document", target);
}

function raiseWindow(win: BrowserWindow, by: RaiseBy = "person"): void {
  // Brought forward is looked at: an unloaded window loads now, whether or not macOS gives it focus.
  void windowIdle.focused(win);
  const focused = BrowserWindow.getFocusedWindow();
  bringForward(win, by, {
    appActive: focused !== null,
    panelKey: panelIsKey(focused, quickChatPanel.window()),
    activateApp: () => { if (process.platform === "darwin") app.focus({ steal: true }); },
  });
}

/** Bring a window forward, and when it was unloaded or is loading again, wait until its page has
 *  loaded (or failed to, or gone): what is sent to it next would otherwise reach no page. */
async function raiseAwake(win: BrowserWindow, by: RaiseBy = "person"): Promise<void> {
  raiseWindow(win, by);
  await windowIdle.awake(win);
}

/** Open the window held at launch for this space (`splitLaunch`), as it was saved but in the profile the
 *  space is in now, or null when none is held for it. Once, however many ask while it opens. `behind`
 *  opens it unshown, for an agent's work. */
function openHeld(spaceId: string, o: { behind?: boolean } = {}): Promise<BrowserWindow | null> {
  const info = serverInfo;
  if (!info) return Promise.resolve(null);
  return windows.openHeld(spaceId, async (held) => {
    const profileId = (held.land ? await profileOfSpace(held.land) : null) ?? held.profileId;
    await createWindow(info, profileId, held.spaceId, held.land, o);
    return windows.windowForSpace(spaceId) ?? windows.primary();
  });
}

/** How long an agent's op waits for a pane whose window is opening for it: a held window boots in a
 *  second or three. */
const PANE_MOUNT_WAIT_MS = 15_000;
/** An agent needs a pane in a space held at launch: its window opens behind the person's, its page is
 *  handed the event once booted (`window:unheard-panes`), and the pane's view is made there only. */
const paneWindows = new PaneWindows<BrowserWindow>({
  windows,
  openHeld: (spaceId) => openHeld(spaceId, { behind: true }),
  onClosed: (win, fn) => win.once("closed", fn),
});

/** Every space with its profile and name, in the person's order, asked of the server — none when it
 *  cannot say. */
async function listSpaces(): Promise<{ id: string; profileId: string; name: string }[]> {
  try { return (await askServer("spaces.list", {})) as { id: string; profileId: string; name: string }[]; } catch { return []; }
}

/** The windows to bring back on the next launch (window-registry.ts). Each window's place stays in
 *  its own window-state file; this is only which windows there were. */
const savedWindowsFile = () => join(app.getPath("userData"), "windows.json");
/** Set while Realm closes every window at once — ⌘Q, a real quit, an update. Those windows all come
 *  back, so their closing is not written down. */
let closingAll = false;

/** Write down the open windows. One the person closes while others stay open is forgotten; the last
 *  one closed is kept, so reopening lands where it was. */
function saveWindows(): void {
  if (closingAll || windows.size === 0) return;
  writeSavedWindows(savedWindowsFile(), windows.saved());
}

/** Open the windows that were open at quit, each on its space, the one used last in front. With
 *  Unload idle windows on, only the `WINDOWS_OPENED_AT_LAUNCH` used last; the rest are held, and each opens
 *  when its space is asked for. */
async function restoreWindows(info: { port: number; home: string; token: string }): Promise<void> {
  closingAll = false;
  const restore = windowsToRestore(readSavedWindows(savedWindowsFile()), await listSpaces());
  windowPolicy.unloadIdle = await readUnloadIdle();
  const { open, held } = splitLaunch(restore, windowPolicy.unloadIdle ? WINDOWS_OPENED_AT_LAUNCH : Number.POSITIVE_INFINITY);
  windows.hold(held);
  for (const w of open) await createWindow(info, w.profileId, w.spaceId, w.land, w.session ? { session: w.session } : {});
}

async function readUnloadIdle(): Promise<boolean> {
  try {
    const stored = ((await askServer("settings.get", { key: WINDOW_UNLOAD_IDLE_KEY })) as { value?: unknown } | null)?.value;
    return typeof stored === "boolean" ? stored : WINDOW_UNLOAD_IDLE_DEFAULT;
  } catch { return WINDOW_UNLOAD_IDLE_DEFAULT; }
}

/** A space's profile, asked of the server — null when it cannot say. */
async function profileOfSpace(spaceId: string): Promise<string | null> {
  return (await listSpaces()).find((sp) => sp.id === spaceId)?.profileId ?? null;
}

/**
 * A profile in a window of its own (Plan 27 Phase 2) — Chrome's model, so two profiles side by side
 * need no switching. A profile is open in at most one window: asking for one already open brings that
 * window forward instead of opening a second, which would hold the same profile's panes twice.
 */
ipcMain.handle("window:open-profile", async (_e, profileId: unknown): Promise<void> => {
  const profile = await profileDirectory.resolve(profileArg(profileId));
  if (!profile || !serverInfo) return;
  const open = windows.windowFor(profile.id);
  if (open) { raiseWindow(open); return; }
  await createWindow(serverInfo, profile.id);
});
/** The switcher's question before it switches a window: is this profile open in ANOTHER window? If so
 *  that window comes forward, and the answer is yes — the asking window stays as it is. */
ipcMain.handle("window:focus-profile", (e, profileId: unknown): boolean => {
  const sender = BrowserWindow.fromWebContents(e.sender);
  const open = windows.windowFor(profileArg(profileId), sender ?? undefined);
  if (!open) return false;
  raiseWindow(open);
  return true;
});
/** A window's renderer says which profile it shows now. The window is titled by it — what the Window
 *  menu and Mission Control list it by. */
ipcMain.on("window:set-profile", (e, profileId: unknown) => {
  const win = BrowserWindow.fromWebContents(e.sender);
  if (!win) return;
  const id = profileArg(profileId) || null;
  windows.setShowing(win, id);
  titleWindow(win);
  saveWindows();
});

/**
 * A space in a window of its own, or the window already showing it brought forward: a space is open in
 * at most one window, since two would show its panes twice.
 */
ipcMain.handle("window:open-space", async (_e, spaceId: unknown): Promise<void> => {
  const id = profileArg(spaceId); // an id, shaped as a profile's is
  if (!id || !serverInfo) return;
  const open = windows.windowForSpace(id);
  if (open) { raiseWindow(open); return; }
  if (await openHeld(id)) return;
  const profileId = await profileOfSpace(id);
  if (profileId) await createWindow(serverInfo, profileId, id);
});
/** File ▸ New Window: a window on the next space nobody is looking at (`spaceForNewWindow`). False
 *  when every space is already open, for the asking window to offer to make one. */
ipcMain.handle("window:new", async (e): Promise<boolean> => {
  if (!serverInfo) return false;
  const front = BrowserWindow.fromWebContents(e.sender) ?? windows.primary();
  const pick = spaceForNewWindow(await listSpaces(),
    front ? { profileId: windows.showing(front), spaceId: windows.spaceOf(front) } : null, windows.openSpaces());
  if (!pick) return false;
  if (!(await openHeld(pick.id))) await createWindow(serverInfo, pick.profileId, pick.id);
  return true;
});
/** First run's sign-in finished in the browser: the asking window comes forward when Realm is not in
 *  front (`raiseAfterSignIn`). */
ipcMain.handle("window:raise-after-sign-in", (e): boolean => {
  const win = BrowserWindow.fromWebContents(e.sender);
  if (!win || win.isDestroyed()) return false;
  const focused = BrowserWindow.getFocusedWindow();
  return raiseAfterSignIn(win, {
    appActive: focused !== null,
    panelKey: panelIsKey(focused, quickChatPanel.window()),
    activateApp: () => { if (process.platform === "darwin") app.focus({ steal: true }); },
  });
});
/** A window's question before it switches space: is this space open in ANOTHER window? If so that
 *  window comes forward, and the answer is yes — the asking window stays as it is. */
ipcMain.handle("window:focus-space", async (e, spaceId: unknown, sessionId: unknown, by: unknown): Promise<boolean> => {
  const id = profileArg(spaceId);
  if (!id) return false;
  const inOwn = profileArg(sessionId) ? windows.windowForSession(profileArg(sessionId)) : null;
  if (inOwn) { await raiseAwake(inOwn, raiseBy(by)); return true; }
  const open = windows.windowForSpace(id, BrowserWindow.fromWebContents(e.sender) ?? undefined) ?? await openHeld(id);
  if (!open) return false;
  await raiseAwake(open, raiseBy(by));
  // A session the asking window was opening: the window that has its space opens it instead.
  const session = profileArg(sessionId);
  if (session) open.webContents.send("realm:open-session", { sessionId: session, spaceId: id });
  return true;
});
/** The space a page loading again after an unload lands on (preload's `landSpaceId`): the one its
 *  window showed when it went. Null for every other load, which lands as its command line says. */
ipcMain.on("window:land", (e) => {
  e.returnValue = unloadedLand.get(e.sender.id) ?? null;
  unloadedLand.delete(e.sender.id);
});
/** A window opened for an agent's pane, its page booted: the pane events it was too late to hear. */
ipcMain.handle("window:unheard-panes", (e): unknown[] => {
  const win = BrowserWindow.fromWebContents(e.sender);
  return win ? paneWindows.unheardBy(win) : [];
});
/** A Realm window's page has booted and drawn its first frame: the panel made ahead waits for it. */
ipcMain.on("window:drawn", () => quickChatPanel.windowDrawn());
/** A window's renderer says which space it shows now. The window is titled by it. */
ipcMain.on("window:set-space", (e, spaceId: unknown) => {
  const win = BrowserWindow.fromWebContents(e.sender);
  if (!win) return;
  const id = profileArg(spaceId) || null;
  windows.setSpace(win, id);
  if (id && !spaceNames.some((sp) => sp.id === id)) void refreshSpaceNames();
  else titleWindow(win);
  saveWindows();
});

/**
 * A session in a window of its own: one session with its bar and prompter and no sidebar. It is no
 * space's window (window-registry.ts), and a session is in one place, so every window hears it went
 * (`tellSessionWindows`) and the space's window takes its pane away. Asked for again, it comes forward.
 */
ipcMain.handle("window:open-session", async (_e, sessionId: unknown, spaceId: unknown): Promise<boolean> => {
  const id = profileArg(sessionId);
  const space = profileArg(spaceId);
  if (!id || !space || !serverInfo) return false;
  const open = windows.windowForSession(id);
  if (open) { await raiseAwake(open); return true; }
  const profileId = await profileOfSpace(space);
  if (!profileId) return false;
  // Another request can finish the profile lookup first. createWindow registers the
  // window synchronously, before its first await, so keep this check beside the call.
  const opened = windows.windowForSession(id);
  if (opened) { await raiseAwake(opened); return true; }
  await createWindow(serverInfo, profileId, space, null, { session: id });
  return windows.windowForSession(id) !== null;
});
/** A click on a session open in a window of its own brings that window forward. */
ipcMain.handle("window:focus-session", async (_e, sessionId: unknown): Promise<boolean> => {
  const open = windows.windowForSession(profileArg(sessionId));
  if (!open) return false;
  await raiseAwake(open);
  return true;
});
/** Which sessions are open in windows of their own, for a page that has just booted. */
ipcMain.handle("window:session-windows", (): string[] => windows.openSessions());
/** Move back to main window: the session window closes and the window showing its space opens it,
 *  or the window used last, which switches to that space. */
ipcMain.handle("window:return-session", async (_e, sessionId: unknown): Promise<void> => {
  const id = profileArg(sessionId);
  const win = windows.windowForSession(id);
  if (!win) return;
  const spaceId = windows.sessionSpaceOf(win);
  const closed = new Promise<void>((r) => win.once("closed", () => r()));
  win.close();
  await closed;
  let main = (spaceId ? windows.windowForSpace(spaceId) ?? await openHeld(spaceId) : null) ?? windows.primary();
  if (!main && serverInfo) {
    await createWindow(serverInfo, spaceId ? await profileOfSpace(spaceId) : null, spaceId);
    main = windows.primary();
  }
  if (!main) return;
  await raiseAwake(main);
  main.webContents.send("realm:open-session", { sessionId: id, spaceId });
});
/** A session window's page names its session, which titles the window. */
ipcMain.on("window:set-session-title", (e, title: unknown) => {
  const win = BrowserWindow.fromWebContents(e.sender);
  const session = win ? windows.sessionOf(win) : null;
  if (!win || !session || typeof title !== "string") return;
  sessionTitles.set(session, title.slice(0, 200));
  titleWindow(win);
});

/** True once a gesture that really means "stop everything" has been taken. Read by `before-quit` and
 *  `window-all-closed`, both of which otherwise divert into resident mode. */
let quittingForReal = false;
/** Set when Realm exits and leaves the daemon as it is: an update restart (`decideQuit`'s
 *  "update-restart" — `stopServerForUpdate` has dealt with the server before the quit) and a launch
 *  that failed to start. */
let detachOnQuit = false;

/** The tray's *Quit Realm & stop agents* — the one path that stops the daemon, and the only place in
 *  the app where quitting and stopping the work are the same act. */
async function quitAndStopAll() {
  const working = (await daemonCounts()) ?? { working: 0, needsYou: 0, activeRuns: 0 };
  const decision = decideQuit({ trigger: "quit-all", working: working.working });
  if (decision.kind === "confirm") {
    const copy = confirmQuitCopy(decision.working);
    const response = await askAppModal({
      type: "warning", buttons: [copy.confirm, "Cancel"], defaultId: 1, cancelId: 1,
      message: copy.message, detail: copy.detail,
    });
    if (response !== 0) return;
  }
  quittingForReal = true;
  app.quit();
}

/** Set once a quit for real has stopped the server, so the `app.quit()` after it goes through. */
let serverStoppedForQuit = false;

/**
 * ⌘Q means "put the UI away", not "stop the agents".
 *
 * Preventing the default here is the whole of it: the app stays alive with no window, the daemon is
 * untouched, and the tray says what is still running. Only `quittingForReal` — set by the tray's own
 * *Quit Realm & stop agents* — lets a quit through to `shutdownForQuit`.
 */
app.on("before-quit", (e) => {
  // Every window is about to close, and every one of them comes back.
  closingAll = true;
  // Every incognito tab's cookies and cache go now, whether the app quits or stays resident.
  void incognitoJars.clearAll();
  // `quitAndInstall` calls `app.quit()` once its windows are closed, so an update restart arrives here
  // too, after `before-quit-for-update` — and must not go on to stop the daemon.
  const step = beforeQuitStep({ quittingForReal, detachOnQuit });
  if (step === "detach") { detachFromDaemon(); return; }
  if (step === "go-resident") {
    e.preventDefault();
    for (const w of BrowserWindow.getAllWindows()) w.close();
    goResident();
    void quitIfUpdateWaits();
    return;
  }
  // Windows has no SIGTERM to give the server: a signal there is TerminateProcess, and its shutdown —
  // state file, home lock, ptys, agents, the database — never runs. Ask it over its socket, give it
  // a moment to finish, and quit for real after.
  if (process.platform === "win32" && serverInfo && !askedServerToStop) {
    e.preventDefault();
    askedServerToStop = true;
    const child = serverChild;
    const exited = child ? new Promise<void>((resolve) => child.once("exit", () => resolve())) : Promise.resolve();
    void callDaemon(serverInfo, "daemon.stop", {}, 2_000)
      .then(() => Promise.race([exited, new Promise<void>((resolve) => setTimeout(resolve, 3_000))]))
      .catch(() => {})
      .finally(() => app.quit());
    return;
  }
  // The server goes first, and the quit waits for it: a server left to finish its own shutdown after
  // the app has gone is one nobody sees again if that shutdown hangs.
  if (!serverStoppedForQuit) {
    e.preventDefault();
    serverStoppedForQuit = true;
    detachFromDaemon();
    void stopDaemon().catch((err: unknown) => launchLog("[daemon] stopping realm-server:", err)).finally(() => app.quit());
  }
});
/** Set once Windows' quit has asked the server to stop itself (above). */
let askedServerToStop = false;
// electron-updater's quitAndInstall() (mac: Squirrel, driven through Electron's native autoUpdater)
// closes every window and quits WITHOUT the ordinary before-quit ordering — the documented hook for
// that path is `autoUpdater`'s before-quit-for-update. Without it an update-restart would strand the
// server child (and its ptys) while Squirrel swaps the bundle under it. Registered unconditionally:
// it costs nothing while the updater gate (updater.ts) keeps quitAndInstall unreachable.
// The server is not stopped here: `RealmUpdater.install` has stopped it already, before it asked for
// the quit (see `stopServerForUpdate`), and a quit for the update must not go on to stop it again.
electronAutoUpdater.on("before-quit-for-update", () => { quittingForReal = true; closingAll = true; detachOnQuit = true; detachFromDaemon(); });
