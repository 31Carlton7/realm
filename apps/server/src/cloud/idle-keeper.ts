import { execFile } from "node:child_process";

/**
 * What a cloud host's own server does when nothing is running, set by `realm serve`:
 *
 * - **stop** (a VM): power the machine off once no turn or task has run for `minutes`. A stopped VM
 *   keeps its disk and bills no compute; the Mac starts it again when a session needs it.
 * - **standby** (a Blaxel sandbox): the provider pauses the sandbox by itself a few seconds after its
 *   last connection, freezing whatever runs — a turn included. So the host holds a keep-alive while a
 *   turn runs and lets go once it is quiet, and the provider does the rest.
 */
export type HostIdle = { kind: "stop"; minutes: number } | { kind: "standby" };

/** How this host pauses: powered off, or kept awake and let go. */
export type HostPause =
  | { kind: "stop"; powerOff: () => Promise<void> }
  | { kind: "standby"; hold: () => Promise<void>; release: () => Promise<void> };

/** How long a standby host stays held after its last turn: a session that just settled may be about
 *  to start its next turn from a queued message, the same gap the drain waits out. */
export const STANDBY_RELEASE_MS = 10_000;

export type IdleKeeperDeps = {
  /** Turns in flight and tasks running: the work a pause would interrupt. */
  busy: () => boolean;
  now: () => number;
  pause: HostPause;
  /** How long a `stop` host waits after its last work; ignored for standby. */
  idleMs: number;
  log?: (line: string) => void;
};

/**
 * Watches for work on a timer, the way the drain does, and pauses the host once it has been quiet
 * long enough. Only work counts: a client that stays connected (the Mac's mirror of this host) does
 * not keep a VM running, or a forgotten one would bill around the clock.
 */
export class IdleKeeper {
  private quietSince: number | null = null;
  private held = false;
  /** Set while a pause call is outstanding, so a slow one is not started twice. */
  private pending = false;

  constructor(private readonly d: IdleKeeperDeps) {}

  tick(): void {
    if (this.pending) return;
    if (this.d.busy()) {
      this.quietSince = null;
      if (this.d.pause.kind === "standby" && !this.held) this.run(this.d.pause.hold, true, "holding the sandbox awake while a turn runs");
      return;
    }
    const at = this.d.now();
    if (this.quietSince === null) { this.quietSince = at; return; }
    const quietFor = at - this.quietSince;
    if (this.d.pause.kind === "standby") {
      if (this.held && quietFor >= STANDBY_RELEASE_MS) this.run(this.d.pause.release, false, "nothing running; letting the sandbox pause");
      return;
    }
    if (quietFor >= this.d.idleMs) {
      // Counted from now again: a power-off that failed is retried after another full window, not
      // on every tick.
      this.quietSince = at;
      this.run(this.d.pause.powerOff, false, `nothing has run for ${Math.round(quietFor / 60_000)} min; powering off`);
    }
  }

  /** Lets go of a standby host's keep-alive however the server is leaving, so a keep-alive never
   *  outlives the server that took it and bills a sandbox nobody is using. */
  async close(): Promise<void> {
    if (this.d.pause.kind === "standby" && this.held) {
      this.held = false;
      await this.d.pause.release().catch((e) => this.d.log?.(`[idle] could not let the sandbox pause: ${(e as Error).message}`));
    }
  }

  private run(call: () => Promise<void>, heldAfter: boolean, line: string): void {
    this.d.log?.(`[idle] ${line}`);
    this.pending = true;
    call().then(
      () => { this.held = heldAfter; },
      (e) => this.d.log?.(`[idle] failed: ${(e as Error).message}`),
    ).finally(() => { this.pending = false; });
  }
}

/** Powers the VM off through the sudoers rule the host bootstrap writes for exactly this command;
 *  `-n` so a missing rule fails at once instead of waiting on a password nobody will type. */
export const systemPowerOff = (): Promise<void> => new Promise((resolve, reject) => {
  execFile("sudo", ["-n", "/usr/bin/systemctl", "poweroff"], { timeout: 60_000 }, (err, _stdout, stderr) => {
    if (err) reject(new Error(String(stderr).trim() || err.message)); else resolve();
  });
});

/** The keep-alive process a Blaxel sandbox's own API runs while a turn does: `keepAlive` stops the
 *  provider pausing the sandbox, and `timeout: 0` lifts the 600 s limit a keep-alive otherwise has. */
const KEEP_ALIVE = "realm-keep-alive";

/** Holds a Blaxel sandbox awake through the sandbox API every sandbox runs on its port 8080. */
export function sandboxKeepAlive(api = "http://127.0.0.1:8080", request: typeof fetch = fetch): Extract<HostPause, { kind: "standby" }> {
  const call = async (method: string, path: string, body?: unknown): Promise<Response> => {
    const res = await request(`${api}${path}`, { method, headers: { "content-type": "application/json" }, ...(body === undefined ? {} : { body: JSON.stringify(body) }) });
    if (!res.ok && res.status !== 404) throw new Error(`sandbox API ${method} ${path}: HTTP ${res.status} ${await res.text()}`);
    return res;
  };
  return {
    kind: "standby",
    hold: async () => {
      // A keep-alive left by a server that crashed is still running under the same name, and the API
      // refuses a second one with it; stopping it first makes the hold the server's own.
      await call("DELETE", `/process/${KEEP_ALIVE}`);
      await call("POST", "/process", { name: KEEP_ALIVE, command: "sleep infinity", keepAlive: true, timeout: 0, waitForCompletion: false });
    },
    release: async () => { await call("DELETE", `/process/${KEEP_ALIVE}`); },
  };
}

/** `realm serve`'s idle setting as it hands it to the server: `stop:30`, `standby`, or unset. */
export function hostIdleToEnv(idle: HostIdle | null): string | null {
  if (idle === null) return null;
  return idle.kind === "stop" ? `stop:${idle.minutes}` : "standby";
}

export function hostIdleFromEnv(value: string | undefined): HostIdle | null {
  if (!value) return null;
  if (value === "standby") return { kind: "standby" };
  const m = /^stop:(\d+)$/.exec(value);
  return m ? { kind: "stop", minutes: Number(m[1]) } : null;
}

/** The real pause for a setting: this VM's power, or this sandbox's API. */
export function hostPauseFor(idle: HostIdle): { pause: HostPause; idleMs: number } {
  return idle.kind === "stop"
    ? { pause: { kind: "stop", powerOff: systemPowerOff }, idleMs: idle.minutes * 60_000 }
    : { pause: sandboxKeepAlive(), idleMs: 0 };
}
