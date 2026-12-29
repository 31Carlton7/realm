import { chmodSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { join } from "node:path";

/** The name ssh checks a computer's host key under (`HostKeyAlias`), so a new address after a stop
 *  and start still meets the key pinned for that computer. */
export const hostKeyAlias = (hostId: string) => `realm-${hostId}`;

/**
 * Realm's own known_hosts (`<home>/ssh/known_hosts`, 0600), which ssh checks with
 * `StrictHostKeyChecking=yes`. A computer's keys are pinned before Realm first logs in to it, and a key
 * that differs from the pinned one never connects.
 */
export class KnownHosts {
  readonly file: string;
  constructor(private readonly dir: string) { this.file = join(dir, "known_hosts"); }

  /** Replaces the keys pinned for the computer with `keys`, each a public key line such as
   *  `ssh-ed25519 AAAA... root@host` (the comment is dropped). */
  pin(hostId: string, keys: string[]): void {
    const alias = hostKeyAlias(hostId);
    const lines = keys.map((k) => {
      const [type, data] = k.trim().split(/\s+/);
      if (!type || !data) throw new Error(`not a public key line: ${k}`);
      return `${alias} ${type} ${data}`;
    });
    this.write([...this.others(alias), ...lines]);
  }

  pinned(hostId: string): boolean {
    const alias = hostKeyAlias(hostId);
    return this.lines().some((l) => l.split(" ")[0] === alias);
  }

  /** The keys pinned for the computer, each `type key`. */
  keys(hostId: string): string[] {
    const alias = hostKeyAlias(hostId);
    return this.lines().flatMap((l) => {
      const [host, type, data] = l.split(" ");
      return host === alias && type && data ? [`${type} ${data}`] : [];
    });
  }

  forget(hostId: string): void {
    this.write(this.others(hostKeyAlias(hostId)));
  }

  private others(alias: string): string[] {
    return this.lines().filter((l) => l.split(" ")[0] !== alias);
  }

  private lines(): string[] {
    try {
      return readFileSync(this.file, "utf8").split("\n").filter((l) => l.trim() !== "");
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code === "ENOENT") return [];
      throw e;
    }
  }

  private write(lines: string[]): void {
    mkdirSync(this.dir, { recursive: true, mode: 0o700 });
    const tmp = `${this.file}.${process.pid}.tmp`;
    writeFileSync(tmp, lines.map((l) => `${l}\n`).join(""), { mode: 0o600 });
    chmodSync(tmp, 0o600);
    renameSync(tmp, this.file);
  }
}
