import { spawn, type ChildProcess } from "node:child_process";
import { connect, createServer } from "node:net";
import { CtlError } from "../ctl/errors";
import { SSH, sshArgv, type SshLink } from "./ssh";

/** What to dial, asked again before every dial so a computer that came back on a new address is
 *  reached there. `remotePort` is where realm serve listens on the computer's own 127.0.0.1. */
export type TunnelTarget = { link: SshLink; remotePort: number };

export interface TunnelOptions {
  resolve(hostId: string): Promise<TunnelTarget>;
  spawn?: (args: string[]) => ChildProcess;
  /** How long a tunnel nothing holds stays open after its last use. */
  idleMs?: number;
  /** The waits between redials: 1, 2, 4 and 8 s, then the last one for as long as it is needed. */
  backoffMs?: number[];
  /** A line for the computer's log: the tunnel going up and down, and why. */
  log?: (hostId: string, line: string) => void;
}

type Tunnel = {
  hostId: string;
  child: ChildProcess | null;
  port: number | null;
  dialing: Promise<number> | null;
  error: CtlError | null;
  failures: number;
  holds: number;
  idle: NodeJS.Timeout | null;
  redial: NodeJS.Timeout | null;
};

const BACKOFF_MS = [1_000, 2_000, 4_000, 8_000, 15_000];
const READY_MS = 30_000;

const identityChanged = () => new CtlError("HOST_IDENTITY_CHANGED", "This computer's identity changed");

/** Why ssh stopped, from what it printed. A host key that is not the pinned one is never redialled. */
export function sshFailure(stderr: string, code: number | null): CtlError {
  if (/REMOTE HOST IDENTIFICATION HAS CHANGED/.test(stderr)) return identityChanged();
  if (/Host key verification failed/.test(stderr)) return new CtlError("HOST_KEY_NOT_PINNED", "Realm has not pinned this computer's identity yet");
  const last = stderr.trim().split("\n").pop()?.trim();
  return new CtlError("HOST_UNREACHABLE", last || `ssh stopped (exit ${code})`);
}

/** Failures a redial cannot fix: they wait for the tunnel to be opened again. */
const refused = (e: CtlError) => ["HOST_IDENTITY_CHANGED", "HOST_KEY_NOT_PINNED", "HOST_ALIAS_REFUSED"].includes(e.code);

function freePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const server = createServer();
    server.once("error", reject);
    server.listen(0, "127.0.0.1", () => {
      const { port } = server.address() as { port: number };
      server.close(() => resolve(port));
    });
  });
}

const answers = (port: number) => new Promise<boolean>((resolve) => {
  const socket = connect(port, "127.0.0.1");
  socket.once("connect", () => { socket.destroy(); resolve(true); });
  socket.once("error", () => resolve(false));
});

/**
 * One `ssh -N -L` per computer, from a free port on this Mac's 127.0.0.1 to realm serve on the
 * computer's. A tunnel opens on first need and stays while something holds it, then 10 minutes after
 * its last use. One that drops is redialled with backoff while something holds it; one that is down
 * with nothing holding it closes, and the next need opens it again. One whose host key changed stops
 * and is not redialled until it is opened again after the key is pinned anew.
 */
export class TunnelManager {
  private readonly tunnels = new Map<string, Tunnel>();
  private readonly spawn: (args: string[]) => ChildProcess;
  private readonly idleMs: number;
  private readonly backoffMs: number[];

  constructor(private readonly o: TunnelOptions) {
    this.spawn = o.spawn ?? ((args) => spawn(SSH, args, { stdio: ["ignore", "ignore", "pipe"] }));
    this.idleMs = o.idleMs ?? 10 * 60_000;
    this.backoffMs = o.backoffMs ?? BACKOFF_MS;
  }

  /** The local port the computer's realm serve answers on, opening the tunnel if it is not up. */
  async port(hostId: string): Promise<number> {
    const t = this.tunnel(hostId);
    if (t.holds === 0) this.idleFrom(t);
    if (t.port !== null) return t.port;
    if (t.error && refused(t.error)) throw t.error;
    return t.dialing ?? this.dial(t);
  }

  /** Why the computer's tunnel will not dial again until it is opened anew, if it will not. */
  refusal(hostId: string): CtlError | null {
    const error = this.tunnels.get(hostId)?.error;
    return error && refused(error) ? error : null;
  }

  hold(hostId: string): void {
    const t = this.tunnel(hostId);
    t.holds++;
    if (t.idle) clearTimeout(t.idle);
    t.idle = null;
  }

  release(hostId: string): void {
    const t = this.tunnels.get(hostId);
    if (t) this.letGo(t);
  }

  /** After the Mac wakes: every tunnel's ssh is likely dead, so each one something holds is dialled
   *  again at once, and the rest close. */
  wake(): void {
    for (const t of [...this.tunnels.values()]) {
      if (t.error && refused(t.error)) continue;
      if (t.holds === 0) { this.close(t.hostId, "closed: the Mac woke and nothing holds it"); continue; }
      if (t.redial) clearTimeout(t.redial);
      t.redial = null;
      t.failures = 0;
      this.kill(t);
      this.o.log?.(t.hostId, "tunnel dialled again: the Mac woke");
      if (!t.dialing) this.dial(t).catch(() => {});
    }
  }

  close(hostId: string, why = "closed"): void {
    const t = this.tunnels.get(hostId);
    if (!t) return;
    this.tunnels.delete(hostId);
    for (const timer of [t.idle, t.redial]) if (timer) clearTimeout(timer);
    this.kill(t);
    this.o.log?.(hostId, `tunnel ${why}`);
  }

  closeAll(): void {
    for (const hostId of [...this.tunnels.keys()]) this.close(hostId, "closed, Realm is stopping");
  }

  /** `dial` on the tunnel's port, holding the tunnel until the client is closed or drops, so the idle
   *  close never cuts a live link. A client's own `close()` does not call its `onClose` listeners, so
   *  the hold is given back there too. With `linger` false, a client that keeps its own idle wait
   *  (HostRouter's link) takes the tunnel with it when Realm closes it and nothing else holds it. */
  async dialThrough<C extends { onClose(listener: () => void): void; close(): void }>(hostId: string, dial: (port: number) => Promise<C>, o: { linger?: boolean } = {}): Promise<C> {
    const t = this.tunnel(hostId);
    this.hold(hostId);
    let client: C;
    try {
      client = await dial(await this.port(hostId));
    } catch (e) {
      this.letGo(t);
      throw e;
    }
    let held = true;
    const giveBack = (closing: boolean) => { if (held) { held = false; this.letGo(t, closing && o.linger === false); } };
    client.onClose(() => giveBack(false));
    const close = client.close.bind(client);
    client.close = () => { giveBack(true); close(); };
    return client;
  }

  private tunnel(hostId: string): Tunnel {
    let t = this.tunnels.get(hostId);
    if (!t) {
      t = { hostId, child: null, port: null, dialing: null, error: null, failures: 0, holds: 0, idle: null, redial: null };
      this.tunnels.set(hostId, t);
    }
    return t;
  }

  /** Gives back one hold on `t`, a tunnel closed since included. Once nothing holds it, it closes at
   *  once when `now` is set or it is down, and after the idle wait otherwise. One whose host key was
   *  refused waits too, so the next need gets that refusal rather than another ssh. */
  private letGo(t: Tunnel, now = false): void {
    if (t.holds === 0 || --t.holds > 0 || !this.open(t)) return;
    if (now) this.close(t.hostId, "closed with the link through it");
    else if (t.port === null && !t.dialing && !(t.error && refused(t.error))) this.close(t.hostId, "closed: it is down and nothing holds it");
    else this.idleFrom(t);
  }

  private idleFrom(t: Tunnel): void {
    if (t.idle) clearTimeout(t.idle);
    const seconds = Math.round(this.idleMs / 1000);
    t.idle = setTimeout(() => this.close(t.hostId, `closed, unused for ${seconds < 1 ? "under 1 s" : `${seconds} s`}`), this.idleMs);
  }

  private kill(t: Tunnel): void {
    const child = t.child;
    t.child = null;
    t.port = null;
    child?.kill();
  }

  private open(t: Tunnel): boolean {
    return this.tunnels.get(t.hostId) === t;
  }

  private dial(t: Tunnel): Promise<number> {
    const dialing = this.connect(t);
    t.dialing = dialing;
    dialing.then(
      () => { t.error = null; t.failures = 0; },
      (e: unknown) => {
        t.error = e instanceof CtlError ? e : new CtlError("HOST_UNREACHABLE", String(e));
        this.o.log?.(t.hostId, `tunnel failed: ${t.error.message}`);
        if (!refused(t.error)) this.redialLater(t);
      },
    ).finally(() => { if (t.dialing === dialing) t.dialing = null; });
    return dialing;
  }

  private redialLater(t: Tunnel): void {
    if (!this.open(t) || t.redial) return;
    if (t.holds === 0) { this.close(t.hostId, "closed: it is down and nothing holds it"); return; }
    const wait = this.backoffMs[Math.min(t.failures, this.backoffMs.length - 1)]!;
    t.failures++;
    t.redial = setTimeout(() => {
      t.redial = null;
      if (this.open(t) && !t.dialing && t.port === null) this.dial(t).catch(() => {});
    }, wait);
  }

  private async connect(t: Tunnel): Promise<number> {
    const { link, remotePort } = await this.o.resolve(t.hostId);
    const local = await freePort();
    if (!this.open(t)) throw new CtlError("HOST_UNREACHABLE", "the tunnel was closed");
    const child = this.spawn(sshArgv(link, ["-N", "-L", `127.0.0.1:${local}:127.0.0.1:${remotePort}`]));
    t.child = child;
    let stderr = "";
    child.stderr?.on("data", (b: Buffer) => { stderr = (stderr + b.toString()).slice(-4096); });
    const exited = new Promise<CtlError>((resolve) => {
      child.once("error", (e) => resolve(new CtlError("HOST_UNREACHABLE", e.message)));
      child.once("exit", (code) => resolve(sshFailure(stderr, code)));
    });
    exited.then((e) => {
      if (t.child !== child) return;
      const wasUp = t.port !== null;
      t.child = null;
      t.port = null;
      if (!wasUp) return;
      this.o.log?.(t.hostId, `tunnel dropped: ${e.message}`);
      t.error = e;
      if (!refused(e)) this.redialLater(t);
    });

    const at = Date.now();
    for (;;) {
      const done = await Promise.race([exited, new Promise<null>((r) => setTimeout(() => r(null), 100))]);
      if (done) throw done;
      if (t.child !== child) throw new CtlError("HOST_UNREACHABLE", "the tunnel was closed");
      if (await answers(local)) break;
      if (Date.now() - at > READY_MS) {
        this.kill(t);
        throw new CtlError("HOST_UNREACHABLE", "ssh did not open the tunnel in time");
      }
    }
    t.port = local;
    this.o.log?.(t.hostId, `tunnel up on 127.0.0.1:${local}`);
    return local;
  }
}
