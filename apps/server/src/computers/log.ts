import { appendFileSync, closeSync, mkdirSync, openSync, readdirSync, readSync, renameSync, rmSync, statSync } from "node:fs";
import { join } from "node:path";
import type { Shell } from "./driver";

/**
 * Each computer's own log (SPEC 5.6), at `~/Realm/logs/computers/<id>.log`: every command setup ran
 * there with its exit code and the end of its output, and the tunnel going up and down. Kept 14 days:
 * the file moves to `<id>.log.1` once its first line is 7 days old or it reaches `maxBytes`, and either
 * file is deleted once its first line is 14 days old, at a turn-over and on `pruneEvery`'s clock.
 */

const DAY_MS = 24 * 60 * 60_000;
export const KEEP_MS = 14 * DAY_MS;
export const LOG_MAX_BYTES = 4 * 1024 * 1024;
/** How much of a command's output is kept: its last 4096 characters. */
export const OUTPUT_TAIL = 4096;

/** The launcher log's rule (`launcherLog` in the desktop app): a run long enough to be a token. Realm's
 *  access tokens are `rlm_` and 43 base64url characters, so the prefix goes too. */
const TOKEN_LIKE = /[A-Za-z0-9_-]{32,}/g;
const PRIVATE_KEY = /-----BEGIN [A-Z ]*PRIVATE KEY-----[\s\S]*?(-----END [A-Z ]*PRIVATE KEY-----|$)/g;

/** A host key's whole SHA256 fingerprint, which is public and which the log keeps to say what was trusted. */
const FINGERPRINT = /(SHA256:[A-Za-z0-9+/]{43})(?![A-Za-z0-9+/=_-])/;

export const redact = (text: string): string => text.replace(PRIVATE_KEY, "[redacted]")
  .split(FINGERPRINT).map((part, i) => (i % 2 === 1 ? part : part.replace(TOKEN_LIKE, "[redacted]"))).join("");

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

  /** Deletes each `.log` and `.log.1` whose first line is 14 days old, so no line outlives 14 days. A
   *  file with no timestamp to read goes by when it was last written. */
  prune(): void {
    let names: string[];
    try { names = readdirSync(this.dir); } catch { return; }
    for (const name of names) {
      const match = /^(.*)\.log(\.1)?$/.exec(name);
      if (!match) continue;
      const path = join(this.dir, name);
      try {
        if ((firstTime(path) ?? statSync(path).mtimeMs) > this.now() - KEEP_MS) continue;
        rmSync(path, { force: true });
        if (!match[2]) this.begun.delete(match[1]!);
      } catch { /* gone already */ }
    }
  }

  /** Prunes now and every `ms` after, without keeping the process up. Returns what stops it. */
  pruneEvery(ms: number): () => void {
    this.prune();
    const timer = setInterval(() => this.prune(), ms);
    timer.unref();
    return () => clearInterval(timer);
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
    this.prune();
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

/** The last `OUTPUT_TAIL` characters of `text`, one fewer when the cut would split a surrogate pair. */
function tail(text: string): string {
  const end = text.slice(-OUTPUT_TAIL);
  return /^[\uDC00-\uDFFF]/.test(end) ? end.slice(1) : end;
}

/** `shell`, with each command and copy written to the computer's log as it ends: the command, its exit
 *  code and the last 4096 characters of what it printed, redacted before it is cut so no token is cut
 *  in half. */
export function loggedShell(shell: Shell, log: (text: string) => void): Shell {
  return {
    async run(cmd, o) {
      try {
        const r = await shell.run(cmd, o);
        const output = tail(redact([r.stdout.trim(), r.stderr.trim()].filter(Boolean).join("\n")));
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
    ...(shell.spawn && {
      spawn: async (name: string, cmd: string, o?: { signal?: AbortSignal }) => {
        log(`$ ${cmd} (as ${name})`);
        await shell.spawn!(name, cmd, o);
      },
    }),
    ...(shell.running && { running: shell.running.bind(shell) }),
    ...(shell.read && { read: shell.read.bind(shell) }),
    close: () => shell.close(),
  };
}
