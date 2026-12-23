import { appendFileSync, closeSync, mkdirSync, openSync, readdirSync, readSync, renameSync, rmSync, statSync } from "node:fs";
import { join } from "node:path";
import type { Shell } from "./driver";

/**
 * Each computer's own log (SPEC 5.6), at `~/Realm/logs/computers/<id>.log`: every command setup ran
 * there with its exit code and the end of its output, and the tunnel going up and down. Kept 14 days:
 * the file moves to `<id>.log.1` once its first line is 7 days old or it reaches `maxBytes`, and a
 * file nothing has written to for 14 days, a removed computer's, is deleted.
 */

const DAY_MS = 24 * 60 * 60_000;
export const KEEP_MS = 14 * DAY_MS;
export const LOG_MAX_BYTES = 4 * 1024 * 1024;
/** How much of a command's output is kept: its last 4 KB. */
export const OUTPUT_TAIL = 4096;

/** The launcher log's rule (`launcherLog` in the desktop app): a run long enough to be a token. Realm's
 *  access tokens are `rlm_` and 43 base64url characters, so the prefix goes too. */
const TOKEN_LIKE = /[A-Za-z0-9_-]{32,}/g;
const PRIVATE_KEY = /-----BEGIN [A-Z ]*PRIVATE KEY-----[\s\S]*?(-----END [A-Z ]*PRIVATE KEY-----|$)/g;

export const redact = (text: string): string => text.replace(PRIVATE_KEY, "[redacted]").replace(TOKEN_LIKE, "[redacted]");

export class ComputerLog {
  /** When each computer's current file was begun, read from its first line once. */
  private readonly begun = new Map<string, number>();
  private readonly now: () => number;
  private readonly maxBytes: number;

  constructor(readonly dir: string, o: { now?: () => number; maxBytes?: number } = {}) {
    this.now = o.now ?? Date.now;
    this.maxBytes = o.maxBytes ?? LOG_MAX_BYTES;
  }

  file(hostId: string): string {
    return join(this.dir, `${hostId}.log`);
  }

  /** Appends `text`, redacted and timestamped, its later lines indented under the first. Never throws:
   *  a log that cannot be written is no reason to fail what it describes. */
  write(hostId: string, text: string): void {
    const now = this.now();
    const lines = redact(text).trimEnd().split("\n");
    try {
      mkdirSync(this.dir, { recursive: true, mode: 0o700 });
      this.rotate(hostId, now);
      appendFileSync(this.file(hostId), `${new Date(now).toISOString()} ${lines.join("\n    ")}\n`, { mode: 0o600 });
    } catch { /* nowhere to write it */ }
  }

  /** Deletes the files of computers nothing has written about for 14 days. */
  prune(): void {
    let names: string[];
    try { names = readdirSync(this.dir); } catch { return; }
    for (const name of names) {
      const path = join(this.dir, name);
      try {
        if (/\.log(\.1)?$/.test(name) && statSync(path).mtimeMs < this.now() - KEEP_MS) rmSync(path, { force: true });
      } catch { /* gone already */ }
    }
  }

  private rotate(hostId: string, now: number): void {
    const path = this.file(hostId);
    let size: number;
    try { size = statSync(path).size; } catch {
      this.begun.set(hostId, now);
      return;
    }
    if (!this.begun.has(hostId)) this.begun.set(hostId, firstTime(path) ?? now);
    if (size < this.maxBytes && now - this.begun.get(hostId)! < KEEP_MS / 2) return;
    renameSync(path, `${path}.1`);
    this.begun.set(hostId, now);
  }
}

/** The timestamp the file's first line starts with. */
function firstTime(path: string): number | null {
  const buf = Buffer.alloc(24);
  const fd = openSync(path, "r");
  try {
    readSync(fd, buf, 0, buf.length, 0);
  } finally {
    closeSync(fd);
  }
  const t = Date.parse(buf.toString("utf8"));
  return Number.isNaN(t) ? null : t;
}

/** `shell`, with each command and copy written to the computer's log as it ends: the command, its exit
 *  code and the last 4 KB of what it printed, redacted before it is cut so no token is cut in half. */
export function loggedShell(shell: Shell, log: (text: string) => void): Shell {
  return {
    async run(cmd, o) {
      try {
        const r = await shell.run(cmd, o);
        const output = redact([r.stdout.trim(), r.stderr.trim()].filter(Boolean).join("\n")).slice(-OUTPUT_TAIL);
        log(`$ ${cmd}\nexit ${r.code}${output ? `\n${output}` : ""}`);
        return r;
      } catch (e) {
        log(`$ ${cmd}\nstopped: ${e instanceof Error ? e.message : String(e)}`);
        throw e;
      }
    },
    async put(localPath, remotePath, o) {
      try {
        await shell.put(localPath, remotePath, o);
        log(`copied ${localPath} to ${remotePath}`);
      } catch (e) {
        log(`copy of ${localPath} to ${remotePath} failed: ${e instanceof Error ? e.message : String(e)}`);
        throw e;
      }
    },
    close: () => shell.close(),
  };
}
