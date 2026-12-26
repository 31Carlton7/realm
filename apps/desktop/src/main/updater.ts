/**
 * Auto-update scaffolding (Plan 15 W1). The machinery is wired end to end — electron-updater,
 * a public GitHub feed in electron-builder.yml, the Settings→App row — and the gate below is the
 * whole story of when it may run:
 *
 *   1. Never in dev (`app.isPackaged` false). Not "usually": the updater module is not even
 *      loaded — `RealmUpdater.check()` refuses before the dynamic import.
 *   2. Never in an unsigned build. macOS's Squirrel updater validates the code signature of what
 *      it installs; an unsigned Realm.app (today's `pnpm dist` without CSC_* env) cannot apply an
 *      update, so offering a check would be a lie. `signed` is baked in at build time from the
 *      same env vars that make electron-builder sign (see electron.vite.config.ts's define).
 *   3. Never without a live public feed (`UPDATE_FEED_LIVE`). The GitHub provider reads Realm's
 *      public releases without embedding credentials in the app. Keep this explicit gate so a
 *      future hosting or visibility change fails closed instead of producing a broken updater.
 *
 * The feed is live because github.com/31Carlton7/realm is public. Builds still must be signed and
 * notarized (docs/dev/signing.md); condition 2 lifts automatically when the CSC_* build credentials
 * are present. Unsigned local iteration uses `pnpm app:update` instead of weakening this gate.
 */
export const UPDATE_FEED_LIVE = true;

/** electron-updater's cache under `~/Library/Caches`: `${package name}-updater` with the slash dropped,
 *  as electron-builder writes it into app-update.yml for `@realm/desktop`. */
export const UPDATER_CACHE_DIR_NAME = "@realmdesktop-updater";

/**
 * Delete the downloaded zip of the update this Realm already is. electron-updater keeps two copies of
 * every download: `update.zip`, which the NEXT update diffs against (kept), and the installed one in
 * `pending/` (263 MB), which nothing reads again once that version is running. Only the file
 * `pending/update-info.json` names, only when its name carries the running version, and only inside
 * the updater's own cache. Returns the path deleted, or null.
 */
export function pruneInstalledDownload(d: { cacheDir: string; version: string; fs: {
  readFileSync(path: string, enc: "utf8"): string; rmSync(path: string, opts: { force: true }): void } }): string | null {
  let fileName: unknown;
  try { fileName = (JSON.parse(d.fs.readFileSync(`${d.cacheDir}/pending/update-info.json`, "utf8")) as { fileName?: unknown }).fileName; }
  catch { return null; }
  if (typeof fileName !== "string" || /[\\/]/.test(fileName) || !fileName.includes(`-${d.version}-`)) return null;
  const zip = `${d.cacheDir}/pending/${fileName}`;
  d.fs.rmSync(zip, { force: true });
  // The record goes with it: electron-updater validates it against the file before trusting a cache,
  // and a record naming a missing file only costs it a clean-up it would do anyway.
  d.fs.rmSync(`${d.cacheDir}/pending/update-info.json`, { force: true });
  return zip;
}

export type UpdateDisabledReason = "dev" | "platform" | "unsigned" | "no-feed";
export type UpdaterDecision = { enabled: true } | { enabled: false; reason: UpdateDisabledReason };

/** The gate, pure. Order is deliberate: dev is absolute, unsigned beats no-feed (signing is the
 *  harder prerequisite, and an unsigned build could not install an update even off a live feed). */
export function updaterDecision(d: { packaged: boolean; signed: boolean; feedLive: boolean; autoUpdate?: boolean }): UpdaterDecision {
  if (!d.packaged) return { enabled: false, reason: "dev" };
  // The feed is the Mac's signed, notarized build; Linux and Windows builds are installed by hand.
  if (d.autoUpdate === false) return { enabled: false, reason: "platform" };
  if (!d.signed) return { enabled: false, reason: "unsigned" };
  if (!d.feedLive) return { enabled: false, reason: "no-feed" };
  return { enabled: true };
}

/** What the Settings row renders — every state is a fact, none is decoration. `disabled` carries
 *  the reason so the row can say WHY instead of graying out mutely; `checking` only ever appears
 *  while a real electron-updater check is in flight.
 *
 *  `available` is a newer version this build knows of and is NOT fetching — the background download
 *  failed, so a click can honestly start it again. `downloading` carries how far it has got, once
 *  electron-updater has said (`null` until its first progress event: a 0% bar would be a claim). */
export type UpdateState =
  | { kind: "disabled"; reason: UpdateDisabledReason }
  | { kind: "idle" }
  | { kind: "checking" }
  | { kind: "up-to-date" }
  | { kind: "available"; version: string }
  | { kind: "downloading"; version: string; percent: number | null }
  | { kind: "downloaded"; version: string }
  /** `during: "install"` — the download was fine and installing it was not; the message says what to
   *  do instead. Absent for a check or a download that failed. */
  | { kind: "error"; message: string; during?: "install" };
export type UpdateStatus = { version: string; state: UpdateState };

/** The slice of electron-updater's AppUpdater this module drives; injected so tests can prove the
 *  gate (a disabled updater must never load the module at all) without Electron in the room. */
export type UpdaterLike = {
  autoDownload: boolean;
  /** On the Mac, whether a finished download goes straight to Squirrel, which then installs it
   *  whenever Realm's process ends. Off, Squirrel gets it only from `quitAndInstall`. */
  autoInstallOnAppQuit: boolean;
  checkForUpdates(): Promise<{ isUpdateAvailable: boolean; updateInfo: { version: string } } | null>;
  downloadUpdate(): Promise<unknown>;
  on(event: "update-downloaded", cb: (info: { version: string }) => void): unknown;
  on(event: "download-progress", cb: (progress: { percent: number }) => void): unknown;
  on(event: "error", cb: (error: Error) => void): unknown;
  quitAndInstall(): void;
};

/**
 * When an open Realm looks again. It used to check once, at launch — so a Realm left open for days
 * (which is how it is used) never heard of a release, and the rail's update button could not appear
 * until someone thought to quit it. Now it looks every few hours while it runs, and again when its
 * window comes forward after an hour or more: the moment the button can be seen. Both go through
 * `checkIfStale`, so neither stacks a check on one that has just run.
 */
export const CHECK_EVERY_MS = 4 * 60 * 60 * 1000;
/** How often the open app asks whether `CHECK_EVERY_MS` has passed. Hourly, so a Mac that slept
 *  through a tick is at most an hour late rather than another four. */
export const CHECK_TICK_MS = 60 * 60 * 1000;
export const CHECK_ON_FOCUS_AFTER_MS = 60 * 60 * 1000;

/**
 * How long "Restart and update" waits for macOS's installer to hold the update before giving up on
 * it. electron-updater reports a download finished before it has handed the file to Squirrel (through
 * a proxy on 127.0.0.1), and asking Squirrel to install before then waits on an event that may never
 * come — on 2026-10-14 the proxy fetch failed, and Restart did nothing at all.
 */
export const INSTALL_HANDOFF_WAIT_MS = 60_000;
/** How long after `quitAndInstall` Realm should be gone. Squirrel closes the windows and quits within
 *  a second or two; a Realm still here after this was left with no windows and no server by an
 *  install that is not going to happen. */
export const INSTALL_STALL_MS = 30_000;

/** Electron's own autoUpdater — Squirrel.Mac — whose `update-downloaded` is the installer holding the
 *  update. Not electron-updater's event of the same name, which comes first. */
export type NativeUpdaterLike = {
  on(event: "update-downloaded", cb: () => void): unknown;
  /** Fetch the download from electron-updater's proxy, which `MacUpdater` points Squirrel's feed at
   *  whether or not it hands the download over itself. */
  checkForUpdates(): void;
};

export function scheduleUpdateChecks(u: { checkIfStale(maxAgeMs: number): Promise<unknown> }, hooks: {
  every: (fn: () => void, ms: number) => unknown;
  onFocus: (fn: () => void) => unknown;
}): void {
  hooks.every(() => { void u.checkIfStale(CHECK_EVERY_MS); }, CHECK_TICK_MS);
  hooks.onFocus(() => { void u.checkIfStale(CHECK_ON_FOCUS_AFTER_MS); });
}

export class RealmUpdater {
  private state: UpdateState;
  private updater: UpdaterLike | null = null;
  /** When the last real check started (0: never). What `checkIfStale` measures against. */
  private lastCheckAt = 0;
  /** Squirrel holds the update (`NativeUpdaterLike`), and who is waiting to hear it. */
  private handedOff = false;
  private handOffWaiters: (() => void)[] = [];
  /** Between "Restart and update" and Realm going, or the install failing. */
  private installing = false;
  /** Settings ▸ General ▸ Updates' "Install updates automatically", as main last heard it. Null until
   *  someone has read it, which installs nothing on a quit: a stored "off" nobody could read is not on. */
  autoInstall: boolean | null = null;
  private stallTimer: unknown = null;
  private readonly setTimer: (fn: () => void, ms: number) => unknown;
  private readonly clearTimer: (t: unknown) => void;
  constructor(private readonly d: {
    version: string;
    decision: UpdaterDecision;
    load: () => Promise<UpdaterLike>;
    onDownloaded?: (version: string) => void;
    /** Every change of state, as `status()` would answer it — what main pushes to the windows, so a
     *  download's progress reaches the rail without the renderer polling for it. */
    onChange?: (status: UpdateStatus) => void;
    /** Squirrel, when there is one to wait for. Absent, an install goes straight to `quitAndInstall`. */
    native?: NativeUpdaterLike;
    /** Run once the installer holds the update and before Realm quits for it: main stops realm-server
     *  here, so nothing is still running from the Realm.app the installer is about to replace. */
    beforeInstall?: () => Promise<void>;
    /** The install did not happen. `reopen` is true once Realm has closed its windows and stopped its
     *  server for it — there is nothing left to show the message in, and main has to bring Realm back;
     *  false when nothing was touched yet, and Realm is still on screen as it was. */
    onInstallFailed?: (message: string, d: { reopen: boolean }) => void;
    /** The clock and timers, for tests. */
    now?: () => number;
    setTimer?: (fn: () => void, ms: number) => unknown;
    clearTimer?: (t: unknown) => void;
  }) {
    this.state = d.decision.enabled ? { kind: "idle" } : { kind: "disabled", reason: d.decision.reason };
    this.setTimer = d.setTimer ?? ((fn, ms) => setTimeout(fn, ms));
    this.clearTimer = d.clearTimer ?? ((t) => clearTimeout(t as ReturnType<typeof setTimeout>));
    if (d.decision.enabled) d.native?.on("update-downloaded", () => {
      this.handedOff = true;
      for (const wake of this.handOffWaiters.splice(0)) wake();
    });
  }

  private set(state: UpdateState): void {
    this.state = state;
    this.d.onChange?.(this.status());
  }

  status(): UpdateStatus {
    return { version: this.d.version, state: this.state };
  }

  /** Run a real check, or answer with the disabled state unchanged. The gate lives HERE, not in the
   *  renderer: even a hand-crafted IPC call cannot start electron-updater in a gated build. */
  async check(): Promise<UpdateStatus> {
    if (!this.d.decision.enabled) return this.status();
    // A check in flight, or a download already under way or done: a second check would only start
    // electron-updater's download over again.
    if (this.state.kind === "checking" || this.state.kind === "downloading" || this.state.kind === "downloaded") return this.status();
    this.set({ kind: "checking" });
    this.lastCheckAt = this.d.now?.() ?? Date.now();
    try {
      const u = await this.ensure();
      const res = await u.checkForUpdates();
      // Only overwrite "checking": the update-downloaded event may have already advanced the state
      // while checkForUpdates' promise was settling (autoDownload runs behind it). Read through
      // `status()`, because the event's write is one the compiler cannot see from here.
      if (this.status().state.kind === "checking") {
        this.set(res?.isUpdateAvailable
          ? { kind: "downloading", version: res.updateInfo.version, percent: null }
          : { kind: "up-to-date" });
      }
    } catch (e) {
      this.set({ kind: "error", message: e instanceof Error ? e.message : String(e) });
    }
    return this.status();
  }

  /** A check, unless one started less than `maxAgeMs` ago. Everything `check` refuses it refuses too:
   *  a gated build, a check in flight, a download under way or done. */
  async checkIfStale(maxAgeMs: number): Promise<UpdateStatus> {
    const now = this.d.now?.() ?? Date.now();
    if (this.lastCheckAt > 0 && now - this.lastCheckAt < maxAgeMs) return this.status();
    return this.check();
  }

  /** The setting changed. Turned on with a download already held back, that download goes to
   *  Squirrel now, since electron-updater only hands one over as it finishes. Turned off after
   *  Squirrel has one, that one still installs when the process ends: Squirrel has no way to cancel. */
  setAutoInstall(on: boolean): void {
    this.autoInstall = on;
    if (this.updater) this.updater.autoInstallOnAppQuit = on;
    if (on && this.state.kind === "downloaded" && !this.handedOff) this.d.native?.checkForUpdates();
  }

  /** Whether ⌘Q may quit for real instead of going to the menu bar: the setting is on and Squirrel
   *  holds the update, so the process ending installs it. */
  installsOnQuit(): boolean {
    return this.autoInstall === true && this.state.kind === "downloaded" && this.handedOff;
  }

  /** Start the download again, only from `available` — the one state where a version is known and
   *  nothing is fetching it. Anything else answers its state unchanged. */
  async download(): Promise<UpdateStatus> {
    if (this.state.kind !== "available" || !this.updater) return this.status();
    const version = this.state.version;
    this.set({ kind: "downloading", version, percent: null });
    // A failure lands through the `error` event, which puts the version back to `available`; the
    // promise's own rejection says the same thing again and is not a second fact.
    await this.updater.downloadUpdate().catch(() => {});
    return this.status();
  }

  /**
   * Quit-and-install, only from the downloaded state — never a blind relaunch.
   *
   * In order, because each step is only safe once the one before it has happened: the installer has
   * the update, so quitting will install something; then the server is stopped, so nothing runs from
   * the Realm.app being replaced (it used to be left to the relaunched app, which found it running
   * deleted files — busy, so it asked a question before any window, or stuck, so it never started);
   * then Realm quits. And if Realm is still here long after that, the install did not happen.
   */
  async install(): Promise<void> {
    if (this.state.kind !== "downloaded" || !this.updater || this.installing) return;
    const { version } = this.state;
    const updater = this.updater;
    this.installing = true;
    try {
      if (!(await this.installerHasIt())) throw new Error("macOS's installer did not take the update");
      await this.d.beforeInstall?.();
    } catch (e) {
      this.installing = false;
      const message = `${e instanceof Error ? e.message : String(e)}. Quit Realm from its menu-bar icon (Quit Realm & stop agents) and open it again to retry, or download v${version} from realm.computer.`;
      this.set({ kind: "error", message, during: "install" });
      this.d.onInstallFailed?.(message, { reopen: false });
      return;
    }
    updater.quitAndInstall();
    this.stallTimer = this.setTimer(() => this.installFailed("Realm closed for the update, but macOS's installer did not take over"), INSTALL_STALL_MS);
  }

  /** Whether Squirrel holds the update, waiting for it up to `INSTALL_HANDOFF_WAIT_MS`. */
  private installerHasIt(): Promise<boolean> {
    if (!this.d.native || this.handedOff) return Promise.resolve(true);
    // With the setting off electron-updater kept the download back, and `quitAndInstall` would only
    // hand it over after this wait gave up.
    if (this.autoInstall !== true) this.d.native.checkForUpdates();
    return new Promise((resolve) => {
      const wake = (): void => { this.clearTimer(timer); resolve(true); };
      const timer = this.setTimer(() => {
        this.handOffWaiters = this.handOffWaiters.filter((w) => w !== wake);
        resolve(false);
      }, INSTALL_HANDOFF_WAIT_MS);
      this.handOffWaiters.push(wake);
    });
  }

  /** The install was started — windows closed, server stopped — and is not going to finish. */
  private installFailed(message: string): void {
    if (!this.installing) return;
    this.installing = false;
    if (this.stallTimer !== null) { this.clearTimer(this.stallTimer); this.stallTimer = null; }
    this.set({ kind: "error", message, during: "install" });
    this.d.onInstallFailed?.(message, { reopen: true });
  }

  private async ensure(): Promise<UpdaterLike> {
    if (this.updater) return this.updater;
    const u = await this.d.load();
    u.autoDownload = true;
    u.autoInstallOnAppQuit = this.autoInstall === true;
    u.on("update-downloaded", (info) => {
      this.set({ kind: "downloaded", version: info.version });
      this.d.onDownloaded?.(info.version);
    });
    u.on("download-progress", (p) => {
      if (this.state.kind !== "downloading" || !Number.isFinite(p.percent)) return;
      this.set({ ...this.state, percent: Math.max(0, Math.min(100, p.percent)) });
    });
    /* electron-updater reports a failed download as an `error` event — with autoDownload there is no
       promise of ours to reject. A check's own failure is caught in `check` above, so this only
       answers for a download, and leaves the version known: the rail's button can start it again. */
    u.on("error", (e) => {
      if (this.state.kind === "downloading") this.set({ kind: "available", version: this.state.version });
      // After the download, an error is the install's: Squirrel's hand-off failed. Staying at
      // `downloaded` would leave Restart doing nothing, and a check refusing to start over. Once
      // "Restart and update" has closed the windows and stopped the server, main has to bring both
      // back as well.
      else if (this.installing) this.installFailed(e.message);
      else if (this.state.kind === "downloaded") this.set({ kind: "error", message: e.message, during: "install" });
    });
    this.updater = u;
    return u;
  }
}
