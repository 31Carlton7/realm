import { execFile, spawn, type ChildProcess } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";
import { CtlError } from "../ctl/errors";
import type { SecretStore } from "./secrets";

const run = promisify(execFile);

export const sshKeyService = (hostId: string) => `realm-ssh-${hostId}`;

/** The comment on the key's public line, which is how Remove finds it in `authorized_keys`. */
export const sshKeyComment = (hostId: string) => `realm-${hostId}`;

/**
 * Makes the computer's own ed25519 key, keeps the private half in `secrets` and returns the public
 * line. ssh-keygen writes into a 0700 folder that is deleted before this returns, so the private key
 * is never left on disk.
 */
export async function makeSshKey(hostId: string, secrets: SecretStore, tmp = tmpdir()): Promise<string> {
  const dir = mkdtempSync(join(tmp, "realm-key-"));
  try {
    const file = join(dir, "key");
    await run("/usr/bin/ssh-keygen", ["-q", "-t", "ed25519", "-N", "", "-C", sshKeyComment(hostId), "-f", file]);
    await secrets.set(sshKeyService(hostId), readFileSync(file, "utf8"));
    return readFileSync(`${file}.pub`, "utf8").trim();
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

/** Twelve hours, so a key Realm stops using leaves the agent on its own. */
const KEY_LIFETIME_S = 12 * 60 * 60;

/**
 * Realm's own ssh-agent, on a socket in `dir` that only this user can open. It holds the keys of the
 * computers Realm is linked to, read from the Keychain and added over stdin, and nothing else: the
 * person's own agent is never asked, and this one is never forwarded.
 */
export class SshAgent {
  readonly socket: string;
  private child: ChildProcess | null = null;
  private started: Promise<void> | null = null;

  constructor(private readonly dir: string, private readonly secrets: SecretStore | null) {
    this.socket = join(dir, "ssh-agent.sock");
  }

  /**
   * Puts the computer's key in the agent, or renews its lifetime, and returns the path of its public
   * half, which ssh needs as `IdentityFile` to offer only that key.
   */
  async add(hostId: string): Promise<string> {
    if (!this.secrets) throw new CtlError("HOST_NO_KEY", "Realm keeps SSH keys in the macOS Keychain");
    const key = await this.secrets.get(sshKeyService(hostId));
    if (key === null) throw new CtlError("HOST_NO_KEY", "Realm has no SSH key for this computer");
    await this.start();
    const env = { ...process.env, SSH_AUTH_SOCK: this.socket };
    await new Promise<void>((resolve, reject) => {
      const child = execFile("/usr/bin/ssh-add", ["-q", "-t", String(KEY_LIFETIME_S), "-"], { env }, (err) => (err ? reject(err) : resolve()));
      child.stdin?.end(key);
    });
    const { stdout } = await run("/usr/bin/ssh-add", ["-L"], { env });
    const line = stdout.split("\n").find((l) => l.trim().endsWith(` ${sshKeyComment(hostId)}`));
    if (!line) throw new CtlError("HOST_NO_KEY", "Realm's SSH agent did not take this computer's key");
    const pub = join(this.dir, `${hostId}.pub`);
    writeFileSync(pub, `${line.trim()}\n`, { mode: 0o600 });
    return pub;
  }

  stop(): void {
    this.child?.kill();
    this.child = null;
    this.started = null;
  }

  private start(): Promise<void> {
    this.started ??= new Promise<void>((resolve, reject) => {
      mkdirSync(this.dir, { recursive: true, mode: 0o700 });
      // A socket left by a Realm that did not shut down cleanly; ssh-agent will not bind over it.
      rmSync(this.socket, { force: true });
      const child = spawn("/usr/bin/ssh-agent", ["-D", "-a", this.socket], { stdio: "ignore" });
      this.child = child;
      const failed = (e: Error) => { if (this.child === child) this.stop(); reject(e); };
      child.once("error", failed);
      child.once("exit", (code) => {
        if (this.child === child) { this.child = null; this.started = null; }
        reject(new CtlError("SSH_AGENT_FAILED", `Realm's SSH agent stopped (exit ${code})`));
      });
      const at = Date.now();
      const wait = () => {
        if (existsSync(this.socket)) return resolve();
        if (Date.now() - at > 5_000) return failed(new CtlError("SSH_AGENT_FAILED", "Realm's SSH agent did not start"));
        setTimeout(wait, 20);
      };
      wait();
    });
    return this.started;
  }
}
