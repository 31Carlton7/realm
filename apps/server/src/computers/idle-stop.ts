import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { COMPUTER_IDLE_STOP_KEY } from "@realm/contracts";

/** How often the computer asks itself whether it is idle. */
export const IDLE_STOP_TICK_MS = 30_000;

/** The minutes a computer's own setting gives, 0 being never. */
export function idleStopMinutes(raw: unknown): number {
  return typeof raw === "number" && Number.isFinite(raw) && raw > 0 ? Math.floor(raw) : 0;
}

/** Powers the guest off from inside, which Google Cloud and AWS both treat as a stop. The login user
 *  on the images Realm makes has passwordless sudo; with none, it fails and the computer stays on. */
export async function poweroff(): Promise<void> {
  await promisify(execFile)("sudo", ["-n", "systemctl", "poweroff"], { timeout: 30_000 });
}

/**
 * Stop when idle, done on the computer itself (SPEC 5.4, row 18): once no turn has run and no client
 * has been connected for the minutes in its own settings (`COMPUTER_IDLE_STOP_KEY`), `realm serve`
 * powers it off. No cloud credentials are needed, since nothing calls the provider. The Mac's own
 * Start brings it back, and a message sent meanwhile waits in its outbox.
 */
export class IdleStop {
  private quietSince: number;
  private minutes: number;
  private stopping = false;
  private timer: ReturnType<typeof setInterval> | null = null;

  constructor(private d: {
    settings: { get(key: string): unknown };
    /** Whether a session there is working or waiting on someone, a run is going, or a terminal is
     *  running something other than its shell. */
    busy: () => boolean;
    /** Clients connected to realm serve. A Mac's Realm stays connected only while it has work there
     *  (`HostRouter`), so a session left open on it does not count. */
    clients: () => number;
    poweroff: () => Promise<void>;
    log: (line: string) => void;
    now?: () => number;
  }) {
    this.quietSince = this.now();
    this.minutes = this.read();
  }

  start(tickMs = IDLE_STOP_TICK_MS): void {
    this.timer = setInterval(() => {
      this.tick().catch((e) => this.d.log(`[realm-server] idle stop: could not look: ${e instanceof Error ? e.message : String(e)}`));
    }, tickMs);
    this.timer.unref?.();
  }

  close(): void {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
  }

  /** Something happened there: a client came or went, or a turn started or ended. A look only every
   *  tick would miss one shorter than a tick, so the quiet spell starts again now. */
  touch(): void {
    if (!this.stopping) this.quietSince = this.now();
  }

  /** One look: powers off when it has been quiet long enough, and says whether it did. Turned off,
   *  or given new minutes, it starts counting again, so a change never stops a computer at once. */
  async tick(): Promise<boolean> {
    const minutes = this.read();
    if (minutes !== this.minutes) {
      this.minutes = minutes;
      this.touch();
    }
    if (this.stopping || minutes === 0 || this.d.busy() || this.d.clients() > 0) {
      if (!this.stopping) this.quietSince = this.now();
      return false;
    }
    if (this.now() - this.quietSince < minutes * 60_000) return false;
    this.stopping = true;
    this.d.log(`[realm-server] idle stop: no turn and no client for ${minutes} min, so this computer powers off`);
    try {
      await this.d.poweroff();
      return true;
    } catch (e) {
      this.d.log(`[realm-server] idle stop: could not power off: ${e instanceof Error ? e.message : String(e)}`);
      return false;
    } finally {
      this.stopping = false;
      this.quietSince = this.now();
    }
  }

  private read(): number {
    return idleStopMinutes(this.d.settings.get(COMPUTER_IDLE_STOP_KEY));
  }

  private now(): number {
    return (this.d.now ?? Date.now)();
  }
}
