import { SIMULATOR_IDLE_SHUTDOWN_DEFAULT, SIMULATOR_IDLE_SHUTDOWN_ERROR, SIMULATOR_IDLE_SHUTDOWN_KEY, newId, type Simulator, type SimulatorPlatform, type SimulatorAct, type SimulatorApp, type SimulatorAxTree, type SimulatorDevice, type SimulatorEvent, type SimulatorScreen, type SimulatorState, type SimulatorUiState } from "@realm/contracts";
import { randomUUID } from "node:crypto";
import { mkdir, readFile, unlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { RpcServer } from "../rpc/server";
import type { ItemsStore } from "../store/items";
import type { SimulatorsStore } from "../store/simulators";
import type { SpacesStore } from "../store/spaces";
import { NotFoundError, RpcError } from "../store/rows";
import { android, type Android } from "./android";
import { AndroidStream } from "./android-stream";
import { ANDROID_KEYCODES, inputRefusal, iosSteps, sendSteps, type DeviceInput, type DevicePoint, type InputChannel } from "./device-input";
import { watchMjpeg, type ScreenMotion } from "./screen-motion";
import type { PhysicalDevices } from "./physical";
import type { VideoStop } from "./phone-video";
import { RunnerError } from "./device-runner";
import { RunnerUnreachable } from "./runner-client";
import { pngSize } from "../machines/qmp-driver";
import { sameBoot, simulatorLaunchd } from "../resources/attribute";
import type { ProcRow } from "../resources/machine";

/** A row's name, as a filename. Spaces and punctuation out, so a screenshot of "Carlton's iPhone"
 *  is a file anyone can type at a shell. */
const slug = (name: string): string =>
  name.normalize("NFKD").replace(/[^\w]+/g, "-").replace(/^-+|-+$/g, "").toLowerCase() || "simulator";
import { simctl, type Simctl } from "./simctl";
import { AX_READ_TIMEOUT_MS, AxReadTimedOut, serveSim, type ServeSim, type ServeSimStream } from "./serve-sim";

/**
 * Owns a simulator's pair — DB row + sidebar item — and the live state of its stream.
 *
 * `MachineService`'s sibling, deliberately much smaller. A machine needs a driver, a proxy, a port
 * and a secret box; a simulator needs two command-line calls and a URL, because `serve-sim` already
 * owns the hard part and the renderer can reach loopback itself.
 *
 * The one structural difference worth stating: THE DAEMON IS NOT OURS. `serve-sim --detach` outlives
 * the call that started it and is keyed by device, not by pane — so two panes on one simulator share
 * a stream, and closing a pane leaves the other one's pixels alone. `stop` kills the stream on
 * purpose (it is a thing the user asked for); closing a pane does not.
 *
 * Shutting the DEVICE down is not something this does at all. A simulator is usually somebody's
 * Xcode session, and a pane closing is not a reason to take it away from them.
 */
export type SimulatorServiceDeps = {
  rpc: RpcServer; spaces: SpacesStore; items: ItemsStore; simulators: SimulatorsStore;
  /** Test seams. Both default to the real CLIs, so a suite never depends on this Mac having Xcode. */
  simctl?: Simctl;
  serveSim?: ServeSim;
  /** The Android half. Same seam, same reason — a suite must not need an SDK either. */
  android?: Android;
  androidStream?: AndroidStream;
  /** How an agent's touches and keys reach an iOS device: serve-sim's socket, the pane's own. Same
   *  seam, same reason — a suite records the frames rather than opening a socket to a daemon. */
  inputChannel?: InputChannel;
  /** How a device's picture is watched for motion (`screen-motion.ts`). Same seam, same reason. */
  watchScreen?: (streamUrl: string) => ScreenMotion;
  /**
   * Real iPhones and iPads (`physical.ts`): devicectl's list, and Realm's test runner on the device for
   * everything else. Absent, the service knows simulators and emulators only — which is what a suite
   * gets unless it hands in a scripted phone, and what a Mac with no Xcode gets anyway.
   */
  physical?: Pick<PhysicalDevices, "devices" | "start" | "ax" | "capture" | "apps" | "app" | "act" | "input" | "stop" | "stopAll" | "streamedOn" | "rehearses">;
  /** Where the simulators Realm booted are remembered (`REALM_BOOTED_KEY`), so a restart of the server
   *  still knows which of the booted devices are Realm's to count and to shut down. */
  settings?: { get(key: string): unknown; set(key: string, value: unknown): void };
  now?: () => number;
  /** This Mac's processes (`resources/machine.ts`), read before a shutdown: to know the device is still
   *  the boot Realm made, and that nothing else — an `xcodebuild` an agent ran from its own shell — is
   *  using it. Absent, the idle sweep shuts nothing down: it cannot tell. */
  processes?: () => Promise<ProcRow[]>;
  /** The idle window as memory pressure leaves it (`adaptIdleMinutes`): shorter when memory is short. */
  adaptIdle?: (minutes: number) => number;
  /** The bundle id of the app in front (`MachineProbe.frontApp`), read on each sweep while Realm has a
   *  simulator booted. Absent, Simulator.app's and Xcode's windows are not looked at. */
  frontApp?: () => Promise<string | null>;
  /** This Realm's home. Each boot record carries it, so a copy of the database — a preview build, a
   *  live check on a copy of the home — never takes the real Realm's simulators for its own. */
  home?: string;
};

/** How often the simulators Realm booted are looked over for one gone idle. */
export const IDLE_SWEEP_MS = 60_000;
/** A pane says it is showing a device about once a minute (`simulators.seen`); past this it is not. */
export const SHOWN_FRESH_MS = 90_000;
/** Simulator.app and Xcode: either in front is somebody using a simulator by hand — running, debugging,
 *  looking at one. */
export const SIMULATOR_APP_BUNDLE_ID = "com.apple.iphonesimulator";
export const XCODE_BUNDLE_ID = "com.apple.dt.Xcode";
/** Xcode's debugger, which attaches to an app on a simulator without naming the device. */
const DEBUGSERVER = /(^|\/)debugserver(\s|$)/;
/**
 * How long Simulator.app or Xcode in front, or a debugger running, keeps every simulator Realm booted
 * in use, whatever the idle window. Which device was meant cannot be read without Accessibility or
 * Screen Recording, so one counts for all of them. Read once a sweep, so a visit shorter than a minute
 * between two sweeps can go unseen.
 */
export const BY_HAND_HOLD_MS = 30 * 60_000;
/** However short the window — the Memory page's button asks for none — a simulator a pane or a tool
 *  used, or Realm booted, this recently is still in use. */
export const RECENT_USE_FLOOR_MS = 5 * 60_000;

/**
 * Whether anything on the Mac other than the device itself and Realm's own stream of it is using it: a
 * process naming its udid — `xcodebuild -destination id=…`, `simctl io … recordVideo`, an agent's own
 * serve-sim mirroring it — or any `xcodebuild` at all, which may name it some other way. The device's own
 * processes (its launchd and everything under it, whose paths carry the udid) and the serve-sim daemons
 * Realm started (`ownStreams`, with everything under them) are not "something else".
 */
export function usedElsewhere(udid: string, table: readonly ProcRow[], ownStreams: ReadonlySet<number> = new Set()): boolean {
  const id = udid.toUpperCase();
  const own = new Set<number>();
  const children = new Map<number, number[]>();
  for (const p of table) { const l = children.get(p.ppid); if (l) l.push(p.pid); else children.set(p.ppid, [p.pid]); }
  for (const p of table) {
    if (simulatorLaunchd(p.command)?.toUpperCase() !== id && !ownStreams.has(p.pid)) continue;
    const queue = [p.pid];
    while (queue.length) { const pid = queue.shift()!; if (own.has(pid)) continue; own.add(pid); queue.push(...(children.get(pid) ?? [])); }
  }
  return table.some((p) => !own.has(p.pid)
    && (p.command.toUpperCase().includes(id) || /(^|\/)xcodebuild(\s|$)/.test(p.command)));
}

/** The simulators Realm booted itself: udid → its name, when, from which home, and the stream Realm
 *  started for it. A device that was already running when a pane pointed at it — somebody's Xcode
 *  session — is never written here. */
export const REALM_BOOTED_KEY = "simulators.realmBooted";
type RealmBoot = { name: string; at: number; home: string | null; streamPid: number | null; streamAt: number | null };

/** How long to wait for the framebuffer to have a size. serve-sim answers `{"width":0}` until the
 *  capture engine has a frame, and a freshly booted device can take a few seconds to produce one. */
const SCREEN_TIMEOUT_MS = 20_000;
const SCREEN_POLL_MS = 400;
/** How long a read waits to hear SpringBoard is up before saying the device is still booting. A booted
 *  device answers in a fraction of this. */
const SPRINGBOARD_WAIT_MS = 1_000;
/** A cold AVD is slow — MEASURED at over a minute to `sys.boot_completed` on an M4. */
const ANDROID_BOOT_TIMEOUT_MS = 180_000;

/** A tree read that waited the whole timeout for the daemon. A step does not ask again, as it does
 *  for a 503: another read would wait as long, for the same answer. */
export class TreeReadTimedOut extends RpcError {
  constructor() { super("UNAVAILABLE", `the device's accessibility tree did not arrive within ${AX_READ_TIMEOUT_MS / 1000} s, so Realm stopped waiting for it. Try again in a moment.`); }
}

const OFF = (simulatorId: string, udid: string | null, physical = false): SimulatorState =>
  ({ simulatorId, status: "off", udid, serial: null, streamUrl: null, wsUrl: null, screen: null, error: null, detail: null, physical });

/**
 * Whether this Mac can run a simulator at all: `simctl` answers, or an Android SDK is there.
 *
 * Standalone rather than only a method, because it is also the production probe behind the simulator
 * TOOLS (`main.ts` hands it to `createApp`). That probe runs at every boot, and a suite that built an
 * app per test would otherwise spawn `xcrun` per test and answer with whatever Xcode the machine
 * running it happens to have — so it is passed in where the real server is built, and nowhere else.
 */
export async function toolchainAvailable(cli: Pick<Simctl, "available"> = simctl(), droid: Pick<Android, "available"> = android()): Promise<boolean> {
  const [ios, droidOk] = await Promise.all([cli.available().catch(() => false), droid.available().catch(() => false)]);
  return ios || droidOk;
}

export class SimulatorService {
  private readonly state = new Map<string, SimulatorState>();
  /** Each real device's picture as its bridge last told it: null live, else why it is screenshots. */
  private readonly pictures = new Map<string, VideoStop | null>();
  /** Which start is the one anyone is still waiting for. A second press while the first is booting
   *  must not have the first one's failure land on top of the second one's stream. */
  private readonly token = new Map<string, number>();
  /** Whether each iOS simulator's SpringBoard has finished starting up, asked once per walk. An `/ax`
   *  read that reaches a device before then can leave it answering 503 for the rest of that boot —
   *  MEASURED, and neither a fresh serve-sim nor a respring brings it back — so no read is sent until
   *  this says SpringBoard is up. */
  private readonly springBoards = new Map<string, Promise<boolean>>();
  /** The last stream each simulator was shown, kept because `/ax` is asked of the daemon's own base
   *  URL — which is not in `SimulatorState` (the pane needs the stream and the socket, not the root)
   *  and must not be re-derived by string surgery on the stream URL. */
  private readonly served = new Map<string, ServeSimStream>();
  /** Each simulator's screen in points as its last tree stated it, by udid, with what the stream's
   *  `/config` said at the time. Only a tree states the size in points, and reading one costs
   *  0.4–0.9 s, so a point step measures against this while `/config` still says the same. */
  private readonly sizes = new Map<string, { points: { width: number; height: number }; frame: SimulatorScreen }>();
  private readonly cli: Simctl;
  private readonly stream: ServeSim;
  private readonly droid: Android;
  private readonly droidStream: AndroidStream;
  private readonly sendInput: InputChannel;
  /** The adb serial each running Android row is on. Separate from the row's `udid`, which is the
   *  AVD's name: a serial is a port handed out at boot and belongs with the in-memory state. */
  private readonly serials = new Map<string, string>();
  /** When a pane last said it was showing each device, and when anything last acted on it, by udid —
   *  what the idle sweep reads. In memory: after a restart the window starts again from the boot. */
  private readonly shownAt = new Map<string, number>();
  private readonly usedAt = new Map<string, number>();
  private sweepTimer: NodeJS.Timeout | null = null;
  private sweeping = false;
  /** When a sweep last found Simulator.app or Xcode in front, or a debugger running; 0 for never. */
  private byHandAt = 0;
  /** When the sweep started. Every clock above is in memory, so after a restart a window counts from
   *  here rather than from a boot made in Realm's last run. */
  private startedAt = 0;

  constructor(private readonly d: SimulatorServiceDeps) {
    this.cli = d.simctl ?? simctl();
    this.stream = d.serveSim ?? serveSim();
    this.droid = d.android ?? android();
    this.droidStream = d.androidStream ?? new AndroidStream(this.droid, (serial) => this.droid.size(serial));
    this.sendInput = d.inputChannel ?? sendSteps;
  }

  /** A pane is showing this device right now. */
  seen(simulatorId: string): void {
    const udid = this.d.simulators.get(simulatorId)?.udid;
    if (udid) this.shownAt.set(udid, this.now());
  }

  /** Something acted on this row's device: a pane's press, an agent's tool, a recording's read. */
  private used(simulatorId: string): void {
    const udid = this.d.simulators.get(simulatorId)?.udid;
    if (udid) this.usedAt.set(udid, this.now());
  }

  private now(): number { return this.d.now?.() ?? Date.now(); }

  /** Minutes a simulator Realm booted may sit unseen and untouched; 0 never shuts one down. */
  idleMinutes(): number {
    const raw = this.d.settings?.get(SIMULATOR_IDLE_SHUTDOWN_KEY);
    const m = typeof raw === "number" && Number.isFinite(raw) && raw >= 0 ? Math.floor(raw) : SIMULATOR_IDLE_SHUTDOWN_DEFAULT;
    return this.d.adaptIdle?.(m) ?? m;
  }

  /** The simulators Realm booted that no pane is showing — what the Memory page's button would look at.
   *  The button's own sweep still checks each is the same boot and that nothing else is using it. */
  idleCandidates(): string[] {
    const now = this.now();
    if (this.usedByHand(now)) return [];
    return this.realmBooted().filter((b) => now - (this.shownAt.get(b.udid) ?? 0) >= SHOWN_FRESH_MS && now - this.lastUse(b) >= RECENT_USE_FLOOR_MS).map((b) => b.udid);
  }

  /** Whether somebody was at Simulator.app or Xcode, or debugging, within `BY_HAND_HOLD_MS`, as the
   *  last sweep found it. */
  private usedByHand(now: number): boolean {
    return this.byHandAt > 0 && now - this.byHandAt < BY_HAND_HOLD_MS;
  }

  /** The last time anything used a simulator Realm booted, counting this run's start as a use. */
  private lastUse(b: { udid: string; bootedAt: number }): number {
    return Math.max(b.bootedAt, this.startedAt, this.shownAt.get(b.udid) ?? 0, this.usedAt.get(b.udid) ?? 0);
  }

  /** Look over the simulators Realm booted once a minute. Unref'd: it never keeps the server up. */
  startIdleSweep(): void {
    if (this.sweepTimer) return;
    this.startedAt = this.now();
    this.sweepTimer = setInterval(() => { void this.sweepIdle().catch(() => {}); }, IDLE_SWEEP_MS);
    this.sweepTimer.unref?.();
  }

  /**
   * Shut down every simulator Realm booted that has gone unseen and untouched for the idle window —
   * `minutes` stands in for the setting, for a caller that wants it sooner (the Memory page's button
   * passes 0). Returns the udids shut down.
   *
   * Never one Realm did not boot: only the boots it recorded are looked at, and only while the device's
   * launchd is still the one that boot started — a device shut down and booted again from Xcode is
   * somebody else's now. Never one in use: a pane showing it, anything acting on it within the window,
   * a pane still bringing it up, any other process on the Mac using it, or — for every one of them —
   * Simulator.app or Xcode in front, or a debugger running, within `BY_HAND_HOLD_MS`. However short the
   * window, nothing used within `RECENT_USE_FLOOR_MS` goes; and with no process table, nothing does.
   */
  async sweepIdle(o: { minutes?: number } = {}): Promise<string[]> {
    const minutes = o.minutes ?? this.idleMinutes();
    const boots = this.realmBooted();
    if ((o.minutes === undefined && minutes === 0) || boots.length === 0 || this.sweeping || !this.d.processes) return [];
    this.sweeping = true;
    try {
      const [table, front] = await Promise.all([this.d.processes().catch(() => null), this.d.frontApp?.().catch(() => null) ?? null]);
      // No table — `ps` failed or timed out — is not "nothing is running": nothing is shut down, and
      // no boot is forgotten for want of its launchd.
      if (!table || table.length === 0) return [];
      const now = this.now();
      if (front === SIMULATOR_APP_BUNDLE_ID || front === XCODE_BUNDLE_ID || table.some((p) => DEBUGSERVER.test(p.command))) this.byHandAt = now;
      // Somebody at Simulator.app or Xcode: every simulator Realm booted may be the one they mean.
      if (this.usedByHand(now)) return [];
      const window = Math.max(minutes * 60_000, RECENT_USE_FLOOR_MS);
      const done: string[] = [];
      for (const b of boots) {
        const launchd = table.find((p) => simulatorLaunchd(p.command)?.toUpperCase() === b.udid.toUpperCase());
        // Gone, or booted again by somebody else: no longer Realm's to count or to shut down.
        if (!launchd || !sameBoot(b.bootedAt, launchd.startedAt)) { this.forgetBoot(b.udid); continue; }
        if (now - (this.shownAt.get(b.udid) ?? 0) < SHOWN_FRESH_MS) continue;
        if (now - this.lastUse(b) < window) continue;
        if ([...this.state.values()].some((st) => st.udid === b.udid && (st.status === "booting" || st.status === "serving"))) continue;
        if (usedElsewhere(b.udid, table, this.ownStreams(b, table))) continue;
        if (await this.shutDown(b.udid, minutes)) done.push(b.udid);
      }
      return done;
    } finally {
      this.sweeping = false;
    }
  }

  /** Every pane on the device says why it went dark; its stream goes; then the device. */
  private async shutDown(udid: string, minutes: number): Promise<boolean> {
    for (const [simulatorId, st] of this.state) {
      if (st.udid !== udid) continue;
      // A walk in flight must not publish `running` over this.
      this.token.set(simulatorId, (this.token.get(simulatorId) ?? 0) + 1);
      this.served.delete(simulatorId);
      this.set({ ...OFF(simulatorId, udid), error: SIMULATOR_IDLE_SHUTDOWN_ERROR, detail: String(minutes) });
    }
    await this.stream.kill(udid).catch(() => {});
    const r = await this.cli.shutdown(udid).catch((e: unknown) => ({ ok: false, detail: String(e) }));
    if (r.ok) { this.forgetBoot(udid); this.shownAt.delete(udid); this.usedAt.delete(udid); }
    return r.ok;
  }

  /** Every simulator this Realm booted that it has not seen go away, with when it booted it. */
  realmBooted(): { udid: string; name: string; bootedAt: number }[] {
    return Object.entries(this.records()).filter(([, b]) => this.mine(b)).map(([udid, b]) => ({ udid, name: b.name, bootedAt: b.at }));
  }

  /** Whether a record is this home's: another home's — the real Realm's, read from a copy of its
   *  database — is never counted, shut down or forgotten here. */
  private mine(b: RealmBoot): boolean {
    return b.home === (this.d.home ?? null);
  }

  /** Every well-formed record, whichever home wrote it. */
  private records(): Record<string, RealmBoot> {
    const raw = this.d.settings?.get(REALM_BOOTED_KEY);
    if (!raw || typeof raw !== "object") return {};
    const out: Record<string, RealmBoot> = {};
    for (const [udid, v] of Object.entries(raw as Record<string, unknown>)) {
      const b = v as Partial<RealmBoot> | null;
      if (b && typeof b.name === "string" && typeof b.at === "number") {
        out[udid] = {
          name: b.name, at: b.at, home: typeof b.home === "string" ? b.home : null,
          streamPid: typeof b.streamPid === "number" ? b.streamPid : null, streamAt: typeof b.streamAt === "number" ? b.streamAt : null,
        };
      }
    }
    return out;
  }

  private noteBoot(udid: string, name: string): void {
    this.d.settings?.set(REALM_BOOTED_KEY, { ...this.records(), [udid]: { name, at: this.d.now?.() ?? Date.now(), home: this.d.home ?? null, streamPid: null, streamAt: null } });
  }

  /** Remember the stream Realm started for a device it booted: that daemon is not "something else". */
  private noteStream(udid: string, pid: number | null): void {
    const all = this.records();
    const b = all[udid];
    if (!b || !this.mine(b) || pid === null) return;
    this.d.settings?.set(REALM_BOOTED_KEY, { ...all, [udid]: { ...b, streamPid: pid, streamAt: this.now() } });
  }

  /**
   * The serve-sim daemon Realm started for this device, if it is still the one running: only a stream
   * Realm started — never one a pane adopted from an agent or the person — and only while the process
   * under the saved pid is a serve-sim that started when Realm started its own. A pid is reused.
   */
  private ownStreams(b: { udid: string }, table: readonly ProcRow[]): Set<number> {
    const rec = this.records()[b.udid];
    if (!rec?.streamPid || rec.streamAt === null) return new Set();
    const p = table.find((row) => row.pid === rec.streamPid);
    return p && /serve-sim/.test(p.command) && sameBoot(rec.streamAt, p.startedAt) ? new Set([p.pid]) : new Set();
  }

  /** Forget a boot: the device was shut down, by Realm or by anybody. Never another home's. */
  forgetBoot(udid: string): void {
    const all = this.records();
    if (!all[udid] || !this.mine(all[udid]!)) return;
    delete all[udid];
    this.d.settings?.set(REALM_BOOTED_KEY, all);
  }

  /** Which toolchain a row is reached with. Read from the row rather than guessed from the udid. */
  private platformOf(simulatorId: string): SimulatorPlatform { return this.get(simulatorId).platform; }

  /** The adb serial for a running Android row, or a refusal naming what is missing. */
  private serialOf(simulatorId: string): string {
    const serial = this.serials.get(simulatorId);
    if (!serial) throw new RpcError("INVALID_ARGUMENT", "start the emulator first");
    return serial;
  }

  /** One sentence, used everywhere an iOS-only capability is asked of an Android device. Refusing by
   *  name beats a silent no-op: `simctl ui`, the CoreAnimation overlays, the permission table and
   *  the injected camera have no adb counterpart at all, and pretending otherwise would be a menu
   *  item that does nothing. */
  private refuseOnAndroid(what: string): never {
    throw new RpcError("INVALID_ARGUMENT", `${what} is an iOS simulator feature — this row is an Android device.`);
  }

  /** The same sentence for a real iPhone: these are serve-sim's, and a phone has no serve-sim. */
  private refuseOnPhysical(what: string): never {
    throw new RpcError("INVALID_ARGUMENT", `${what} is an iOS simulator feature — this row is a real device.`);
  }

  /** The physical layer, for a row that is a real device — or a refusal naming what is missing. */
  private real(): NonNullable<SimulatorServiceDeps["physical"]> {
    if (!this.d.physical) throw new RpcError("INVALID_ARGUMENT", "this Realm cannot reach real devices");
    return this.d.physical;
  }

  /** Row + item + one broadcast, in one transaction — `MachineService.create`'s shape, minus the
   *  things that can fail slowly. A simulator with no device chosen is legal and is what the session
   *  bar's button makes: the picker is the pane's own body, so the pane exists first. */
  create(p: { spaceId: string; name: string; udid?: string | null }): { simulatorId: string; itemId: string } {
    const space = this.d.spaces.get(p.spaceId);
    if (!space) throw new NotFoundError("space", p.spaceId);
    const simulatorId = newId();
    const itemId = this.d.items.create({ spaceId: p.spaceId, kind: "simulator", title: p.name, refId: simulatorId }).id;
    this.d.simulators.insert({ id: simulatorId, spaceId: p.spaceId, name: p.name, udid: p.udid ?? null });
    this.d.rpc.broadcast("items.changed", { spaceId: p.spaceId });
    return { simulatorId, itemId };
  }

  get(simulatorId: string): Simulator {
    const row = this.d.simulators.get(simulatorId);
    if (!row) throw new NotFoundError("simulator", simulatorId);
    return row;
  }

  list(spaceId: string): Simulator[] { return this.d.simulators.list(spaceId); }

  stateOf(simulatorId: string): SimulatorState {
    const row = this.d.simulators.get(simulatorId);
    return this.state.get(simulatorId) ?? OFF(simulatorId, row?.udid ?? null, row?.physical ?? false);
  }

  states(spaceId: string): SimulatorState[] { return this.list(spaceId).map((s) => this.stateOf(s.id)); }

  /** Every device this Mac can show, from both toolchains. Asked fresh every time the picker opens: a
   *  device list is a fact about the machine right now, and Xcode adds runtimes while Realm is running.
   *  Neither side's absence is an error: a Mac with no Android SDK simply contributes no Android rows,
   *  which is what the picker should show. */
  async devices(): Promise<SimulatorDevice[]> {
    const [ios, droid, real] = await Promise.all([
      this.cli.devices().catch(() => [] as SimulatorDevice[]),
      this.droid.devices().catch(() => [] as SimulatorDevice[]),
      this.d.physical?.devices().catch(() => [] as SimulatorDevice[]) ?? Promise.resolve([] as SimulatorDevice[]),
    ]);
    // A rehearsal's simulator is listed once, as the phone it is standing in for.
    return [...ios.filter((x) => !this.d.physical?.rehearses(x.udid)), ...droid, ...real];
  }

  /** Whether ANY toolchain answers — the honest difference between "no devices" and "no toolchain".
   *  The pane's "nothing installed" state is about both. */
  async available(): Promise<boolean> {
    return toolchainAvailable(this.cli, this.droid);
  }

  /**
   * Point the row at a device and bring its stream up.
   *
   * Returns the state as it stands when the walk has been kicked off, not when it finishes: booting
   * a cold device takes tens of seconds, and the pane's job in the meantime is to say so.
   */
  start(simulatorId: string, udid?: string | null, platform?: SimulatorPlatform, physical?: boolean): SimulatorState {
    const row = this.get(simulatorId);
    const device = udid ?? row.udid;
    if (!device) throw new RpcError("INVALID_ARGUMENT", "choose a simulator to stream first");
    // The platform moves WITH the device, always together: a row left saying `ios` while pointed at
    // an AVD is a row that reaches for simctl and fails with a message about Xcode. `physical` too.
    const kind: SimulatorPlatform = platform ?? (device === row.udid ? row.platform : "ios");
    const real = kind === "ios" && (physical ?? (device === row.udid ? row.physical : false));
    if (device !== row.udid || kind !== row.platform || real !== row.physical) this.d.simulators.update(simulatorId, { udid: device, platform: kind, physical: real });
    this.usedAt.set(device, this.now());
    const mine = (this.token.get(simulatorId) ?? 0) + 1;
    this.token.set(simulatorId, mine);
    void (kind === "android" ? this.walkAndroid(simulatorId, device, mine) : real ? this.walkPhysical(simulatorId, device, mine) : this.walk(simulatorId, device, mine));
    return this.set({ ...OFF(simulatorId, device, real), status: "booting" });
  }

  /**
   * The device's own settings — appearance, text size, the accessibility switches.
   *
   * Asked of the DEVICE every time rather than cached. These are simulator-wide and anyone can
   * change them: Xcode's own Features menu, `simctl ui`, the app under test. A menu drawn from a
   * copy Realm took when the pane opened would be a menu that lies about the phone in front of you.
   */
  async ui(simulatorId: string): Promise<SimulatorUiState> {
    this.used(simulatorId);
    if (this.platformOf(simulatorId) === "android") this.refuseOnAndroid("Appearance and text size");
    if (this.get(simulatorId).physical) this.refuseOnPhysical("Appearance and text size");
    const row = this.get(simulatorId);
    if (!row.udid) throw new RpcError("INVALID_ARGUMENT", "choose a simulator first");
    return (await this.stream.ui(row.udid)) ?? {};
  }

  /**
   * Change one, and answer with what the device says afterwards.
   *
   * The value is NOT echoed back as though it had landed. `serve-sim ui` prints nothing on success,
   * so the only honest source for "what is it now" is a fresh read — and a refused value (an option
   * a runtime does not support) would otherwise leave the menu showing a state the phone is not in.
   */
  async setUi(simulatorId: string, option: string, value: string): Promise<{ ok: boolean; ui: SimulatorUiState; detail: string }> {
    this.used(simulatorId);
    if (this.platformOf(simulatorId) === "android") this.refuseOnAndroid("Appearance and text size");
    if (this.get(simulatorId).physical) this.refuseOnPhysical("Appearance and text size");
    const row = this.get(simulatorId);
    if (!row.udid) throw new RpcError("INVALID_ARGUMENT", "choose a simulator first");
    const r = await this.stream.setUi(row.udid, option, value);
    return { ok: r.ok, ui: r.state ?? {}, detail: r.detail };
  }

  /** A memory warning, or a CoreAnimation debug overlay. One method because they are one kind of
   *  thing from the pane's side: a fire-and-forget poke at the device that answers yes or no. */
  async poke(simulatorId: string, poke: { kind: "memory-warning" } | { kind: "ca-debug"; option: string; on: boolean }): Promise<{ ok: boolean; detail: string }> {
    this.used(simulatorId);
    if (this.platformOf(simulatorId) === "android") this.refuseOnAndroid("The CoreAnimation overlays");
    if (this.get(simulatorId).physical) this.refuseOnPhysical("The CoreAnimation overlays");
    const row = this.get(simulatorId);
    if (!row.udid) throw new RpcError("INVALID_ARGUMENT", "choose a simulator first");
    return poke.kind === "memory-warning"
      ? this.stream.memoryWarning(row.udid)
      : this.stream.caDebug(row.udid, poke.option, poke.on);
  }

  /**
   * What is on screen, by NAME: the foreground app's accessibility tree.
   *
   * This is the one thing the pane could never see. Its picture is a single DOM node — every icon and
   * row inside it is pixels as far as the page is concerned — so an element picker over the device
   * resolves to "the simulator" and nothing finer. The tree is how the device says what is on it,
   * and the frames it carries are what makes an element tappable by label rather than by guess.
   *
   * `patient`, for a phone: wait for a slow app's answer rather than give up at a step's timeout —
   * what a recording wants; a simulator's read is quick either way.
   */
  async ax(simulatorId: string, o: { patient?: boolean } = {}): Promise<SimulatorAxTree> {
    this.used(simulatorId);
    const row = this.get(simulatorId);
    if (row.physical) {
      const tree = await this.onDevice(() => this.real().ax(this.udidOf(simulatorId), o));
      if (!tree) throw new RpcError("UNAVAILABLE", "the device's runner answered without a tree — something is still animating");
      return tree;
    }
    if (row.platform === "android") {
      const tree = await this.droid.ax(this.serialOf(simulatorId));
      // Same "not yet" as iOS's 503, and the same answer: uiautomator refuses while a window is
      // animating, which is exactly when a tap has just landed. The driver already retries.
      if (!tree) throw new RpcError("UNAVAILABLE", "the device would not publish its view tree — something is still animating");
      return tree;
    }
    const stream = this.served.get(simulatorId);
    if (!row.udid || !stream) {
      const { status } = this.stateOf(simulatorId);
      if (status === "booting" || status === "serving") throw new RpcError("UNAVAILABLE", "the simulator's stream is still starting");
      throw new RpcError("INVALID_ARGUMENT", "start the simulator's stream first");
    }
    const up = await this.springBoardUp(row.udid);
    let tree: SimulatorAxTree | null = null;
    let timedOut = false;
    // Asked before the tree: a turn during the read then leaves a frame that no longer matches.
    const frame = up ? await this.stream.screen(stream, row.udid) : null;
    try {
      if (up) tree = await this.stream.ax(stream, row.udid);
    } catch (e) {
      if (!(e instanceof AxReadTimedOut)) throw e;
      timedOut = true;
    }
    if (tree) {
      if (frame) this.sizes.set(row.udid, { points: tree.screen, frame });
      else this.sizes.delete(row.udid);
      return tree;
    }
    const fit = await this.streamFit(row.udid, stream);
    if (fit === "down") {
      this.served.delete(simulatorId);
      this.set(OFF(simulatorId, row.udid));
      throw new RpcError("FAILED", "the device was shut down outside Realm, so its pane has stopped streaming it");
    }
    if (fit === "stale") {
      // Never ready, however long it is asked: a fresh stream is the only way to this boot's tree.
      this.served.delete(simulatorId);
      this.start(simulatorId);
      throw new RpcError("UNAVAILABLE", "the pane's stream was from before the device last booted, so Realm is starting a fresh one. Try again in a few seconds.");
    }
    if (!up) throw new RpcError("UNAVAILABLE", "the device is still finishing its boot");
    if (timedOut) throw new TreeReadTimedOut();
    // A 503 from the daemon means the device's AX framework is still warming up after a boot, which
    // is a "not yet" rather than a "cannot" — the pane says so and offers to look again.
    throw new RpcError("UNAVAILABLE", "the device has not published its accessibility tree yet");
  }

  /**
   * An iOS simulator's screen in points without reading its tree: the last tree's, as long as the
   * stream's `/config` (a few ms) says what it said then. Null when that is not known — nothing read
   * yet, the device turned, a frame of another size — and the caller reads the tree.
   */
  async screenSize(simulatorId: string): Promise<{ width: number; height: number } | null> {
    const row = this.get(simulatorId);
    if (row.physical || row.platform !== "ios" || !row.udid) return null;
    const stream = this.served.get(simulatorId);
    const known = this.sizes.get(row.udid);
    if (!stream || !known) return null;
    const frame = await this.stream.screen(stream, row.udid);
    if (frame && frame.width === known.frame.width && frame.height === known.frame.height && frame.orientation === known.frame.orientation) return known.points;
    this.sizes.delete(row.udid);
    return null;
  }

  /** A screenshot follows the screen as the app turned it, which `/config` does not: one of
   *  another shape than the kept size means the kept size is wrong. */
  private sawFrame(udid: string, png: Buffer): void {
    const known = this.sizes.get(udid);
    const dims = pngSize(png);
    if (known && dims && Math.abs(dims.width / dims.height - known.points.width / known.points.height) > 0.02) this.sizes.delete(udid);
  }

  /** False while the device is still booting. A wait that gave up is no reason to stop reading. */
  private async springBoardUp(udid: string): Promise<boolean> {
    const asked = this.springBoards.get(udid) ?? this.askSpringBoard(udid);
    return Promise.race([asked.then(() => true), new Promise<false>((r) => setTimeout(r, SPRINGBOARD_WAIT_MS, false).unref())]);
  }

  private askSpringBoard(udid: string): Promise<boolean> {
    const asked = this.cli.springBoardStarted(udid).catch(() => false);
    this.springBoards.set(udid, asked);
    return asked;
  }

  /** Whether a pane Realm calls running streams a simulator's current boot. False when it cannot tell. */
  async staleStream(simulatorId: string): Promise<boolean> {
    const row = this.get(simulatorId);
    const stream = this.served.get(simulatorId);
    if (row.physical || row.platform !== "ios" || !row.udid || !stream) return false;
    const fit = await this.streamFit(row.udid, stream);
    return fit === "stale" || fit === "down";
  }

  /**
   * Whether a serve-sim stream belongs to the device's current boot. The daemon outlives a
   * `simctl shutdown`, and `--list` keeps naming it, but it stays attached to the boot it started on:
   * booted again, the device never publishes a tree through it. So a daemon that is gone, or started
   * before the device's launchd, is `stale`; a device with no launchd is `down`; null is "cannot tell".
   */
  private async streamFit(udid: string, stream: ServeSimStream): Promise<"current" | "stale" | "down" | null> {
    const table = await this.d.processes?.().catch(() => null);
    if (!table || table.length === 0 || stream.pid === null) return null;
    const launchd = table.find((p) => simulatorLaunchd(p.command)?.toUpperCase() === udid.toUpperCase());
    if (!launchd) return "down";
    const daemon = table.find((p) => p.pid === stream.pid);
    if (!daemon) return "stale";
    if (daemon.startedAt === null || launchd.startedAt === null) return null;
    // Strictly before: a stream wrongly called stale costs one restart, a stale one kept costs the tree.
    return daemon.startedAt < launchd.startedAt ? "stale" : "current";
  }

  /** Everything installed on the device. Asked fresh: an app can be installed while a pane watches. */
  async apps(simulatorId: string): Promise<SimulatorApp[]> {
    this.used(simulatorId);
    // `async` so that a row with no device chosen REJECTS rather than throwing synchronously — every
    // caller here is `await`ing or `.catch`ing, and a sync throw out of a promise-shaped method
    // escapes both.
    if (this.get(simulatorId).physical) return this.real().apps(this.udidOf(simulatorId));
    if (this.platformOf(simulatorId) === "android") return this.droid.apps(this.serialOf(simulatorId));
    return this.cli.apps(this.udidOf(simulatorId));
  }

  /**
   * One installed app by bundle id, or null. A simulator's is found in its list; a real phone is asked
   * about that one app alone (`devicectl --bundle-id`), so opening Settings on somebody's phone never
   * lists everything else they have installed.
   */
  async app(simulatorId: string, bundleId: string): Promise<SimulatorApp | null> {
    if (this.get(simulatorId).physical) return this.real().app(this.udidOf(simulatorId), bundleId);
    return (await this.apps(simulatorId)).find((a) => a.bundleId === bundleId) ?? null;
  }

  /**
   * A PNG of the screen, in the space's own folder, opened where files are read.
   *
   * `simctl` takes it rather than the stream: the stream is JPEG frames scaled for a pane, and a
   * screenshot is the thing people paste into a pull request. Under `simulator/` rather than loose
   * in the space root — the folder is the user's, and a feature that drops files into the top of it
   * is a feature that makes a mess of somebody's project.
   */
  async screenshot(simulatorId: string): Promise<{ path: string; absolute: string }> {
    this.used(simulatorId);
    const row = this.get(simulatorId);
    const udid = this.udidOf(simulatorId);
    const space = this.d.spaces.get(row.spaceId);
    if (!space) throw new NotFoundError("space", row.spaceId);
    const dir = join(space.folderPath, "simulator");
    await mkdir(dir, { recursive: true });
    const stamp = new Date().toISOString().replace(/[:.]/g, "-").slice(0, 19);
    const rel = join("simulator", `${slug(row.name)}-${stamp}.png`);
    const absolute = join(space.folderPath, rel);
    if (row.physical) {
      // The runner's own PNG, at the phone's full resolution: the same screen the agent reads.
      await writeFile(absolute, await this.onDevice(() => this.real().capture(udid)));
      return { path: rel, absolute };
    }
    if (row.platform === "android") {
      // The same PNG the stream is made of, written once at full size. `screencap` is the only
      // capture adb has, so unlike iOS there is no second, higher-quality path to prefer.
      const png = await this.droid.screencap(this.serialOf(simulatorId));
      if (!png) throw new RpcError("FAILED", "the screenshot did not happen");
      await writeFile(absolute, png);
      return { path: rel, absolute };
    }
    const r = await this.cli.screenshot(udid, absolute);
    if (!r.ok) throw new RpcError("FAILED", r.detail || "the screenshot did not happen");
    if (this.sizes.has(udid)) this.sawFrame(udid, await readFile(absolute));
    return { path: rel, absolute };
  }

  /**
   * The screen as PNG bytes, written nowhere anyone looks.
   *
   * `screenshot` above is the user's: a file in the space's folder, named to be kept. An agent checks
   * the screen after every step, and a keeper per check would be a folder of phone screenshots nobody
   * asked for in the middle of somebody's project. So this is the same capture — `simctl`'s full-size
   * PNG, or the adb one — into a temporary file that is gone again before the bytes are returned, named
   * for this call alone: an agent and a phone may capture one device in the same millisecond.
   */
  async capture(simulatorId: string): Promise<Buffer> {
    this.used(simulatorId);
    const row = this.get(simulatorId);
    if (row.physical) return this.onDevice(() => this.real().capture(this.udidOf(simulatorId)));
    if (row.platform === "android") {
      const png = await this.droid.screencap(this.serialOf(simulatorId));
      if (!png) throw new RpcError("FAILED", "the screenshot did not happen");
      return png;
    }
    const udid = this.udidOf(simulatorId);
    const path = join(tmpdir(), `realm-simulator-${simulatorId}-${randomUUID()}.png`);
    try {
      const r = await this.cli.screenshot(udid, path);
      if (!r.ok) throw new RpcError("FAILED", r.detail || "the screenshot did not happen");
      const png = await readFile(path);
      this.sawFrame(udid, png);
      return png;
    } finally {
      await unlink(path).catch(() => { /* never written */ });
    }
  }

  /**
   * The device serve-sim is streaming on this loopback port, or null.
   *
   * Two steps, and the order is the point. serve-sim's own records say which device each port is
   * FOR, and reading them spawns nothing — so a port no record names is answered at once, which is
   * what almost every port is. A record can outlive its daemon, though, so a port one does name is
   * put to `--list <udid>`, which checks the daemon is alive and is the same answer the pane adopts
   * a stream on. Only then is it serve-sim's. Every record naming the port is asked, not the first:
   * a dead daemon's file and the live one that took its port can both be there.
   */
  async streamedOn(port: number): Promise<string | null> {
    const phone = this.d.physical?.streamedOn(port) ?? null;
    if (phone) return phone;
    for (const claim of (await this.stream.claims()).filter((c) => c.port === port)) {
      const live = await this.stream.find(claim.device);
      if (live.streamUrl && live.port === port) return claim.device;
    }
    return null;
  }

  /** Everything else a device can be told to do that is one command and one answer. */
  async act(simulatorId: string, act: SimulatorAct): Promise<{ ok: boolean; detail: string; text?: string }> {
    this.used(simulatorId);
    if (this.get(simulatorId).physical) return this.onDevice(() => this.real().act(this.udidOf(simulatorId), act));
    if (this.platformOf(simulatorId) === "android") return this.actAndroid(this.serialOf(simulatorId), act);
    const udid = this.udidOf(simulatorId);
    // Another app may hold the screen the other way round.
    if (act.kind === "launch" || act.kind === "open-url") this.sizes.delete(udid);
    switch (act.kind) {
      case "open-url": return this.cli.openUrl(udid, act.url);
      case "install": return this.cli.install(udid, act.path);
      case "launch": return this.cli.launch(udid, act.bundleId, act.fresh === true, { env: act.env, args: act.args });
      case "add-media": return this.cli.addMedia(udid, act.paths);
      case "paste": return this.cli.pasteTo(udid, act.text);
      case "copy": return this.cli.copyFrom(udid);
      case "permission": return this.stream.permission(udid, act.action, act.permission, act.bundleId);
      case "camera":
        // With a bundle id the app is LAUNCHED with the feed injected; without one the helper that
        // is already attached hot-swaps its source, which is what the CLI's own `switch` is for.
        return act.bundleId
          ? this.stream.camera(udid, act.bundleId, act.source)
          : this.stream.cameraSwitch(udid, act.source);
      case "camera-stop": return this.stream.cameraStop(udid);
    }
  }

  /**
   * The acts an Android device actually has.
   *
   * Three of the nine map cleanly, one maps with a caveat, and the rest do not exist — so they are
   * refused BY NAME rather than quietly returning `ok: false`. There is no `simctl addmedia` for
   * Android (a file push plus a media-scanner broadcast is a different operation with different
   * failure modes), no permission table shaped like `simctl privacy`, and nothing at all like the
   * injected camera, which on iOS works by swizzling AVFoundation inside the launched app.
   */
  private async actAndroid(serial: string, act: SimulatorAct): Promise<{ ok: boolean; detail: string; text?: string }> {
    switch (act.kind) {
      case "open-url": return this.droid.openUrl(serial, act.url);
      case "install": return this.droid.install(serial, act.path);
      case "launch":
        if (act.env || act.args) return { ok: false, detail: "Launching with environment variables or arguments is not supported on Android yet." };
        return this.droid.launch(serial, act.bundleId, act.fresh === true);
      // Not a clipboard write: adb has no way to SET the device clipboard without an agent app
      // installed. Typing the text into whatever has focus is the honest nearest thing, and it
      // refuses outright on anything it cannot type rather than typing something else.
      case "paste": return this.droid.text(serial, act.text);
      case "copy": return { ok: false, detail: "Reading the device clipboard needs an agent app on Android, which Realm does not install." };
      case "add-media": return { ok: false, detail: "Adding media to an Android device is not supported yet." };
      case "permission": return { ok: false, detail: "Android permissions are granted per package with `pm grant`, which Realm does not drive yet." };
      case "camera": case "camera-stop":
        return { ok: false, detail: "The injected camera is an iOS simulator feature — it works by swizzling AVFoundation inside the app." };
    }
  }

  /**
   * A touch, some text or a key, from an agent, to the device this row is streaming.
   *
   * iOS gets it down the stream's own socket — the channel the pane's taps take, as the same frames —
   * so input works exactly as far as the pane's does, and a device the pane cannot drive is one no
   * agent can either. Android gets it as `adb shell input`, which is what the pane's frames turn into
   * on that side too. A refusal comes back as `ok: false` with a sentence, never as a throw halfway
   * through a gesture.
   */
  async input(simulatorId: string, input: DeviceInput): Promise<{ ok: boolean; detail: string }> {
    this.used(simulatorId);
    const row = this.get(simulatorId);
    const refused = inputRefusal(input, row.platform, row.physical);
    if (refused) return { ok: false, detail: refused };
    if (row.physical) return this.onDevice(() => this.real().input(this.udidOf(simulatorId), input));
    if (row.platform === "android") return this.inputAndroid(this.serialOf(simulatorId), input);
    const wsUrl = this.stateOf(simulatorId).wsUrl;
    if (!wsUrl) throw new RpcError("INVALID_ARGUMENT", "start the simulator's stream first");
    // The home screen of a turned iPhone stays upright while the app it left was turned.
    if (input.kind === "press" && input.key === "home" && row.udid) this.sizes.delete(row.udid);
    return this.sendInput(wsUrl, iosSteps(input));
  }

  /**
   * Whether the device's screen is moving, told from the picture its pane is shown rather than from
   * its tree — see `screen-motion.ts`. iOS only: an Android device's frames are `screenrecord`'s,
   * re-encoded here, and a tree read there costs seconds whatever the picture says. Null when there
   * is no stream to watch. The caller closes it.
   */
  motion(simulatorId: string): ScreenMotion | null {
    this.used(simulatorId);
    // A real phone's picture is the runner's screenshots, a few a second — nothing to judge motion
    // by. A walk there reads the tree until two reads agree, which the runner answers in a tenth of a
    // second.
    if (this.platformOf(simulatorId) === "android" || this.get(simulatorId).physical) return null;
    const url = this.served.get(simulatorId)?.streamUrl ?? null;
    return url ? (this.d.watchScreen ?? watchMjpeg)(url) : null;
  }

  /**
   * The same input as `adb shell input`. The screen size is asked of the device each time rather
   * than remembered: a 0..1 point is only as right as the size it is multiplied by, and a `wm size`
   * override changes it under a running pane.
   */
  private async inputAndroid(serial: string, input: DeviceInput): Promise<{ ok: boolean; detail: string }> {
    if (input.kind === "press") return this.droid.key(serial, ANDROID_KEYCODES[input.key]);
    if (input.kind === "text") {
      // `input text` types no new line and no tab, so they go between the runs as the keys they are.
      for (const part of input.text.replace(/\r/g, "").split(/([\n\t])/)) {
        const r = part === "\n" ? await this.droid.key(serial, ANDROID_KEYCODES.return)
          : part === "\t" ? await this.droid.key(serial, ANDROID_KEYCODES.tab)
          : part ? await this.droid.text(serial, part) : { ok: true, detail: "" };
        if (!r.ok) return r;
      }
      return { ok: true, detail: "" };
    }
    const size = await this.droid.size(serial);
    if (!size) return { ok: false, detail: "the device did not report its screen size, so there is no pixel to put the touch on" };
    const px = (p: DevicePoint) => ({
      x: Math.min(size.width - 1, Math.max(0, Math.round(p.x * size.width))),
      y: Math.min(size.height - 1, Math.max(0, Math.round(p.y * size.height))),
    });
    switch (input.kind) {
      case "tap": { const p = px(input.at); return this.droid.tap(serial, p.x, p.y, input.count); }
      // A swipe that goes nowhere, held: adb's long press.
      case "hold": { const p = px(input.at); return this.droid.swipe(serial, p.x, p.y, p.x, p.y, input.ms); }
      case "swipe": {
        const a = px(input.from), b = px(input.to);
        return input.holdMs > 0 ? this.droid.drag(serial, a.x, a.y, b.x, b.y, input.ms) : this.droid.swipe(serial, a.x, a.y, b.x, b.y, input.ms);
      }
    }
  }

  /** This Mac's own cameras, for the `webcam` source. Nothing to do with the device. */
  webcams(): Promise<string[]> { return this.stream.webcams(); }

  /** What the device has been told to do lately — by this pane, by a CLI, by anyone. */
  async events(simulatorId: string, limit: number): Promise<SimulatorEvent[]> {
    if (this.get(simulatorId).physical) return [];
    return this.stream.eventLog(this.udidOf(simulatorId), limit);
  }

  /**
   * A call to a real device's runner, with its failures said the way the tools say them: a runner that
   * does not answer is "not yet or not any more", which is `UNAVAILABLE` — the word the tree's own
   * "not yet" already uses, so a step's retry covers both.
   */
  private async onDevice<T>(work: () => Promise<T>): Promise<T> {
    try { return await work(); } catch (e) {
      if (e instanceof RunnerUnreachable) throw new RpcError("UNAVAILABLE", `the device's runner is not answering: ${e.message}`);
      throw e;
    }
  }

  /** A phone's picture turned into live video (null) or back into screenshots, and why. Kept per device
   *  as well as put on the panes showing it, because a pane opened later is told nothing by the bridge:
   *  the bridge tells a change once. */
  pictureChanged(udid: string, stills: VideoStop | null): void {
    this.pictures.set(udid, stills);
    for (const [, st] of this.state) {
      if (st.udid !== udid || !st.physical || st.status !== "running") continue;
      this.set({ ...st, stills });
    }
  }

  /** A runner that stopped on its own. Every pane showing that device says so; none claims to be live. */
  runnerStopped(udid: string, error: RunnerError): void {
    for (const [simulatorId, st] of this.state) {
      if (st.udid !== udid || !st.physical || (st.status !== "running" && st.status !== "serving")) continue;
      this.token.set(simulatorId, (this.token.get(simulatorId) ?? 0) + 1);
      this.set({ ...OFF(simulatorId, udid, true), status: "failed", error: error.code, detail: error.detail || null });
    }
  }

  private udidOf(simulatorId: string): string {
    const row = this.get(simulatorId);
    if (!row.udid) throw new RpcError("INVALID_ARGUMENT", "choose a simulator first");
    return row.udid;
  }

  /** Stop the stream. The device stays booted — see the note on the class. */
  async stop(simulatorId: string): Promise<SimulatorState> {
    const row = this.get(simulatorId);
    // Bump the token first: a walk in flight must not publish `running` after this.
    this.token.set(simulatorId, (this.token.get(simulatorId) ?? 0) + 1);
    if (row.platform === "android") {
      /* The stream stops; the DEVICE stays up, which is the same promise the iOS side makes. An
         emulator someone is developing against is not Realm's to switch off because a pane closed. */
      const serial = this.serials.get(simulatorId);
      if (serial) this.droidStream.stop(serial);
      this.serials.delete(simulatorId);
      return this.set(OFF(simulatorId, row.udid));
    }
    if (row.physical) {
      // The runner comes off the phone: a pane that stopped streaming is not holding somebody's phone.
      if (row.udid) await this.d.physical?.stop(row.udid).catch(() => {});
      return this.set(OFF(simulatorId, row.udid, true));
    }
    if (row.udid) await this.stream.kill(row.udid).catch(() => {});
    return this.set(OFF(simulatorId, row.udid));
  }

  /** The pane closed for good: row + item go, the stream does not. Another pane may be watching it,
   *  and a device somebody is still developing against is not Realm's to switch off. */
  close(simulatorId: string): void {
    const row = this.d.simulators.get(simulatorId);
    if (!row) return;
    this.token.set(simulatorId, (this.token.get(simulatorId) ?? 0) + 1);
    this.state.delete(simulatorId);
    /* A real phone's runner goes with the last pane showing it. Unlike a simulator's stream it is not
       somebody's Xcode session to leave alone — it is Realm's, on a phone that is somebody's own. */
    if (row.physical && row.udid && ![...this.state.values()].some((st) => st.udid === row.udid && st.status !== "off" && st.status !== "failed")) {
      void this.d.physical?.stop(row.udid).catch(() => {});
    }
    const item = this.d.items.findByRefId(simulatorId);
    this.d.simulators.delete(simulatorId);
    if (item) {
      this.d.items.delete(item.id);
      this.d.rpc.broadcast("items.changed", { spaceId: item.spaceId });
    }
  }

  closeAllInSpace(spaceId: string): void {
    for (const s of this.list(spaceId)) { this.token.set(s.id, (this.token.get(s.id) ?? 0) + 1); this.state.delete(s.id); }
  }

  /** Realm is going: every runner comes off every phone. Simulators' streams stay — they are shared. */
  async closeAll(): Promise<void> {
    if (this.sweepTimer) clearInterval(this.sweepTimer);
    this.sweepTimer = null;
    await this.d.physical?.stopAll().catch(() => {});
  }

  /* --------------------------- internals --------------------------- */

  /**
   * The Android walk. Same three beats as the iOS one — boot, serve, wait for a size — against three
   * different tools.
   *
   * The shape that differs and matters: an AVD's NAME is not how adb addresses it. So this resolves
   * a serial after booting, and everything downstream speaks the serial while the row still
   * remembers the name. A row that remembered `emulator-5554` would point at whichever emulator
   * happened to start first next time.
   */
  private async walkAndroid(simulatorId: string, avd: string, token: number): Promise<void> {
    const current = () => this.token.get(simulatorId) === token;
    const fail = (error: string, detail: string) => { if (current()) this.set({ ...OFF(simulatorId, avd), status: "failed", error, detail: detail || null }); };
    try {
      if (!(await this.droid.available())) return fail("no_sdk", "no Android SDK on this Mac — install the emulator and platform-tools.");
      let serial = await this.droid.serialFor(avd);
      if (!current()) return;
      if (!serial) {
        // Not running yet. `boot` returns as soon as the process is launched; the wait is below.
        const booted = await this.droid.boot(avd);
        if (!current()) return;
        if (!booted.ok) return fail("boot_failed", booted.detail);
        const deadline = Date.now() + ANDROID_BOOT_TIMEOUT_MS;
        while (!serial && Date.now() < deadline) {
          await new Promise((r) => setTimeout(r, SCREEN_POLL_MS));
          if (!current()) return;
          serial = await this.droid.serialFor(avd);
        }
        if (!serial) return fail("boot_failed", "the emulator did not appear on adb in time");
      }

      this.set({ ...OFF(simulatorId, avd), status: "serving", serial });
      // `serialFor` only returns devices adb calls `device`, but a device can be listed before the
      // system is usable — `sys.boot_completed` is the one that means the phone is up.
      if (!(await this.droid.waitForBoot(serial, Date.now() + ANDROID_BOOT_TIMEOUT_MS))) {
        return fail("boot_failed", "the device came up on adb but never finished booting");
      }
      if (!current()) return;

      const screen = await this.droid.size(serial);
      if (!current()) return;
      if (!screen) return fail("no_frames", "the device did not report a screen size");

      const handle = await this.droidStream.start(serial);
      if (!current()) { this.droidStream.stop(serial); return; }
      this.serials.set(simulatorId, serial);
      this.set({
        simulatorId, status: "running", udid: avd, serial,
        streamUrl: handle.streamUrl, wsUrl: handle.wsUrl,
        // Android reports no orientation with its size; the tree carries rotation and the pane does
        // not read this field for anything but a label.
        screen: { ...screen, orientation: "portrait" },
        error: null, detail: null, physical: false,
      });
    } catch (e) {
      fail("failed", e instanceof Error ? e.message : String(e));
    }
  }

  /**
   * A real device's walk: the runner up (built and installed the first time), then its picture. The
   * same `booting` → `serving` → `running` the pane already knows, where `booting` is the runner and
   * `serving` its picture. A `RunnerError` is the sentence the pane shows, with xcodebuild's own line.
   */
  private async walkPhysical(simulatorId: string, udid: string, token: number): Promise<void> {
    const current = () => this.token.get(simulatorId) === token;
    try {
      const up = await this.real().start(udid);
      if (!current()) return;
      this.set({ simulatorId, status: "running", udid, serial: null, streamUrl: up.streamUrl, wsUrl: up.wsUrl, screen: up.screen, error: null, detail: null, physical: true, stills: this.pictures.get(udid) });
    } catch (e) {
      if (!current()) return;
      /* The code is the word the pane and the tools turn into a sentence of their own, remedy and all;
         the detail is what the command said — xcodebuild's own line — as the contract has it. */
      const [error, detail] = e instanceof RunnerError
        ? [e.code, e.detail || null]
        : ["failed", e instanceof Error ? e.message : String(e)];
      this.set({ ...OFF(simulatorId, udid, true), status: "failed", error, detail });
    }
  }

  /**
   * Boot the device, get a stream, wait for it to have a size.
   *
   * `simctl boot` on an already-booted device is a no-op that returns immediately, so there is one
   * path rather than a probe and two. Likewise `find` before `start`: a device somebody already
   * served — from a terminal, or through the ios-simulator skill — is one this pane can simply show,
   * and starting a second daemon for it would be the wrong answer to "it is already running".
   */
  private async walk(simulatorId: string, udid: string, token: number): Promise<void> {
    const current = () => this.token.get(simulatorId) === token;
    const fail = (error: string, detail: string) => { if (current()) this.set({ ...OFF(simulatorId, udid), status: "failed", error, detail: detail || null }); };
    try {
      this.sizes.delete(udid);
      const booted = await this.cli.boot(udid);
      // Remembered before anything else can go wrong: the device is up whether or not its stream comes.
      if (booted.ok && booted.booted) this.noteBoot(udid, this.d.simulators.get(simulatorId)?.name ?? udid);
      if (!current()) return;
      if (!booted.ok) return fail("boot_failed", booted.detail);
      void this.askSpringBoard(udid);

      this.set({ ...OFF(simulatorId, udid), status: "serving" });
      let stream = await this.stream.find(udid);
      if (!current()) return;
      if (stream.streamUrl && (await this.streamFit(udid, stream)) === "stale") {
        await this.stream.kill(udid).catch(() => {});
        if (!current()) return;
        stream = { ...stream, streamUrl: null };
      }
      if (!stream.streamUrl) {
        const started = await this.stream.start(udid);
        if (!current()) return;
        if (!started.stream.streamUrl) return fail("serve_failed", started.detail);
        stream = started.stream;
        this.noteStream(udid, stream.pid);
      }

      const deadline = Date.now() + SCREEN_TIMEOUT_MS;
      for (;;) {
        const screen = await this.stream.screen(stream, udid);
        if (!current()) return;
        if (screen) {
          this.served.set(simulatorId, stream);
          this.set({ simulatorId, status: "running", udid, serial: null, streamUrl: stream.streamUrl, wsUrl: stream.wsUrl, screen, error: null, detail: null, physical: false });
          return;
        }
        if (Date.now() > deadline) return fail("no_frames", "the stream started but the device has not produced a frame yet");
        await new Promise((r) => setTimeout(r, SCREEN_POLL_MS));
      }
    } catch (e) {
      fail("failed", e instanceof Error ? e.message : String(e));
    }
  }

  private set(next: SimulatorState): SimulatorState {
    const prev = this.state.get(next.simulatorId);
    this.state.set(next.simulatorId, next);
    // The no-churn guard every live-state service here has: an identical state is not an event, and
    // a sidebar dot must not repaint because a poll said the same thing twice.
    if (prev && prev.status === next.status && prev.streamUrl === next.streamUrl && prev.error === next.error
      && prev.screen?.width === next.screen?.width && prev.screen?.height === next.screen?.height
      && prev.screen?.orientation === next.screen?.orientation && (prev.stills ?? null) === (next.stills ?? null)) return next;
    this.d.rpc.broadcast("simulator.status", next);
    return next;
  }
}
