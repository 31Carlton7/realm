import { execFile } from "node:child_process";
import { createHash, randomUUID } from "node:crypto";
import { createWriteStream } from "node:fs";
import { lstat, mkdir, readdir, readlink, rename, rm, statfs, symlink } from "node:fs/promises";
import { dirname, isAbsolute, join, relative, resolve } from "node:path";
import { pipeline } from "node:stream/promises";
import { codexDownloadTarget, CODEX_CHANNEL_URL, parseCodexChannel, parseVersion } from "@realm/contracts";

/**
 * Codex for a computer with no npm: OpenAI's own package, fetched by Realm into `<home>/tools/codex`.
 *
 * Not the vendor's install.sh, which edits shell profiles and writes ~/.codex. Each version lands in
 * `<version>-<target>/` and `current` points at the one in use; `current/bin` is on the server's PATH
 * from the start (main.ts), so a finished install is found with no restart.
 */

const RELEASES = "https://releases.openai.com/codex/releases";
const TEAM_REQUIREMENT = '=anchor apple generic and certificate leaf[subject.OU] = "2DC432GLL2"';
const SIGNED = ["bin/codex", "bin/codex-code-mode-host"];
/** Unpacked, the package is a little over twice its download (178 MB to about 400 MB on Apple silicon). */
const UNPACKED_FACTOR = 3;
const FALLBACK_BYTES = 200 * 1024 * 1024;
const VERSION_TIMEOUT_MS = 15_000;

/** A failure in words a person can act on. Anything else that escapes reads as the generic sentence. */
export class CodexDownloadError extends Error {}

type Run = (file: string, args: string[], opts: { timeout: number; signal?: AbortSignal }) => Promise<{ stdout: string }>;

const execRun: Run = (file, args, opts) => new Promise((done, fail) => {
  execFile(file, args, { ...opts, maxBuffer: 1024 * 1024 }, (e, stdout) => (e ? fail(e) : done({ stdout })));
});

export type CodexDownloaderDeps = {
  /** `<home>/tools/codex`. */
  root: string;
  fetchImpl?: typeof fetch;
  run?: Run;
  freeBytes?: (dir: string) => Promise<number>;
  platform?: string;
  arch?: string;
};

export const realmCodexRoot = (home: string): string => join(home, "tools", "codex");
export const realmCodexBin = (home: string): string => join(realmCodexRoot(home), "current", "bin");

const NOT_REACHED = "Realm couldn't reach openai.com. Check the internet connection and try again.";
const DISK_FULL = "This computer ran out of space while downloading Codex. Free some up and try again.";
const DROPPED = "The connection dropped while downloading Codex. Try again.";

export class CodexDownloader {
  constructor(private readonly d: CodexDownloaderDeps) {}

  /** Download, check and switch to the newest Codex. Resolves to its version; rejects with a
   *  `CodexDownloadError` whose message is for a person. Leaves the copy in use alone on any failure. */
  async install(signal: AbortSignal, say: (line: string) => void): Promise<string> {
    const { root } = this.d;
    const target = codexDownloadTarget(this.d.platform ?? process.platform, this.d.arch ?? process.arch);
    if (!target) throw new CodexDownloadError("OpenAI doesn't publish a Codex download for this computer.");
    await mkdir(root, { recursive: true });
    await this.clearLeftovers();

    say("Checking for the newest Codex\n");
    const { version, digest, size } = await this.latest(target, signal);
    const asset = `codex-package-${target}.tar.gz`;
    const need = (size ?? FALLBACK_BYTES) * (1 + UNPACKED_FACTOR);
    if ((await (this.d.freeBytes ?? diskFree)(root)) < need) {
      throw new CodexDownloadError(`There isn't enough free space for Codex. It needs about ${Math.ceil(need / 1e8) / 10} GB.`);
    }

    const id = randomUUID();
    const archive = join(root, `.download-${id}.tar.gz`);
    const staging = join(root, `.staging-${id}`);
    try {
      await this.fetchTo(`${RELEASES}/${version}/${asset}`, archive, digest, signal, say);
      say("Checking it\n");
      await mkdir(staging);
      await this.unpack(archive, staging, signal);
      await this.verify(staging, version, signal);
      say("Adding it\n");
      await this.switchTo(staging, version, target, signal);
    } finally {
      await rm(archive, { force: true });
      await rm(staging, { recursive: true, force: true });
    }
    say(`Codex ${version} is ready\n`);
    return version;
  }

  /** A job stopped by a quit leaves its temp file and staging folder behind; they are ours by name. */
  private async clearLeftovers(): Promise<void> {
    for (const name of await readdir(this.d.root)) {
      if (/^\.(download|staging)-[0-9a-f-]{36}(\.tar\.gz)?$/.test(name)) await rm(join(this.d.root, name), { recursive: true, force: true });
    }
  }

  private async latest(target: string, signal: AbortSignal): Promise<{ version: string; digest: string; size: number | null }> {
    let body: unknown;
    try {
      const res = await (this.d.fetchImpl ?? fetch)(CODEX_CHANNEL_URL, { signal, headers: { accept: "application/json" } });
      if (!res.ok) throw new CodexDownloadError(NOT_REACHED);
      body = await res.json();
    } catch (e) {
      throw signal.aborted || e instanceof CodexDownloadError ? e : new CodexDownloadError(NOT_REACHED);
    }
    const version = parseCodexChannel(body);
    if (!version) throw new CodexDownloadError("OpenAI's release list didn't name a Codex version Realm can read.");
    const assets = (body as { assets?: unknown }).assets;
    const entry = Array.isArray(assets)
      ? (assets as Array<{ name?: unknown; digest?: unknown; size?: unknown }>).find((a) => a?.name === `codex-package-${target}.tar.gz`)
      : undefined;
    if (!entry) throw new CodexDownloadError("OpenAI's newest Codex has no download for this computer yet.");
    const digest = typeof entry.digest === "string" ? /^sha256:([0-9a-f]{64})$/.exec(entry.digest)?.[1] : undefined;
    if (!digest) throw new CodexDownloadError("OpenAI's release list gave no checksum for Codex, so Realm didn't download it.");
    return { version, digest, size: typeof entry.size === "number" && entry.size > 0 ? entry.size : null };
  }

  private async fetchTo(url: string, file: string, digest: string, signal: AbortSignal, say: (line: string) => void): Promise<void> {
    let res: Response;
    try {
      res = await (this.d.fetchImpl ?? fetch)(url, { signal });
    } catch (e) {
      throw signal.aborted ? e : new CodexDownloadError(NOT_REACHED);
    }
    if (!res.ok || !res.body) throw new CodexDownloadError(NOT_REACHED);
    const total = Number(res.headers.get("content-length")) || 0;
    const hash = createHash("sha256");
    const out = createWriteStream(file, { flags: "wx" });
    const closed = new Promise<void>((done) => out.once("close", () => done()));
    let got = 0;
    let shown = 0;
    say("Downloading Codex\n");
    const body = res.body as unknown as AsyncIterable<Uint8Array>;
    const counted = async function* () {
      for await (const chunk of body) {
        hash.update(chunk);
        got += chunk.byteLength;
        const pct = total ? Math.floor((got / total) * 10) * 10 : 0;
        if (pct > shown && pct < 100) { shown = pct; say(`Downloading Codex, ${pct}%\n`); }
        yield chunk;
      }
    };
    try {
      await pipeline(counted, out, { signal });
    } catch (e) {
      if (signal.aborted) throw e;
      throw new CodexDownloadError((e as NodeJS.ErrnoException).code === "ENOSPC" ? DISK_FULL : DROPPED);
    } finally {
      // The caller deletes the file next, so it has to be closed first.
      await closed;
    }
    if (total && got !== total) throw new CodexDownloadError(DROPPED);
    if (hash.digest("hex") !== digest) throw new CodexDownloadError("The Codex download didn't match OpenAI's checksum, so Realm threw it away.");
  }

  /** The system tar, after its listing is checked, and the result walked again: nothing may land, or
   *  point, outside the staging folder. */
  private async unpack(archive: string, staging: string, signal: AbortSignal): Promise<void> {
    const run = this.d.run ?? execRun;
    const { stdout } = await run("tar", ["-tzf", archive], { timeout: 120_000, signal });
    const names = stdout.split("\n").filter(Boolean);
    if (names.some((n) => !inside(staging, n))) throw new CodexDownloadError(UNSAFE);
    await run("tar", ["-xzf", archive, "-C", staging], { timeout: 300_000, signal });
    await walkInside(staging, staging);
  }

  private async verify(staging: string, version: string, signal: AbortSignal): Promise<void> {
    const run = this.d.run ?? execRun;
    if ((this.d.platform ?? process.platform) === "darwin") {
      for (const file of SIGNED) {
        try {
          await run("/usr/bin/codesign", ["--verify", "--strict", "-R", TEAM_REQUIREMENT, join(staging, file)], { timeout: 60_000, signal });
        } catch (e) {
          if (signal.aborted) throw e;
          throw new CodexDownloadError("The downloaded Codex isn't signed by OpenAI, so Realm didn't keep it.");
        }
      }
    }
    if ((await this.printedVersion(staging, signal)) !== version) {
      throw new CodexDownloadError("The downloaded Codex didn't start, so Realm didn't keep it.");
    }
  }

  /** What the Codex in `dir` prints for `--version`, or null when it does not run. */
  private async printedVersion(dir: string, signal: AbortSignal): Promise<string | null> {
    const run = this.d.run ?? execRun;
    try {
      return parseVersion((await run(join(dir, "bin", "codex"), ["--version"], { timeout: VERSION_TIMEOUT_MS, signal })).stdout);
    } catch (e) {
      if (signal.aborted) throw e;
      return null;
    }
  }

  /** Rename into place, swap `current` in one rename, then remove versions older than the one just
   *  replaced: a running Codex may still be using that one's helpers. */
  private async switchTo(staging: string, version: string, target: string, signal: AbortSignal): Promise<void> {
    const { root } = this.d;
    const name = `${version}-${target}`;
    const current = join(root, "current");
    const previous = await readlink(current).catch(() => null);
    // A folder already here for this version may be in use by a running Codex, so one that works stays.
    // A damaged one goes out under a staging name and the checked copy takes its place.
    const here = await realDir(join(root, name));
    const keep = here && (await this.printedVersion(join(root, name), signal)) === version;
    const damaged = here && !keep ? join(root, `.staging-${randomUUID()}`) : null;
    if (damaged) await rename(join(root, name), damaged);
    if (!keep) await rename(staging, join(root, name));
    const link = join(root, `.current-${randomUUID()}`);
    await symlink(name, link);
    await rename(link, current);
    if (damaged) await rm(damaged, { recursive: true, force: true });
    const ours = new RegExp(`^\\d+\\.\\d+\\.\\d+-${target.replace(/[.-]/g, "\\$&")}$`);
    for (const entry of await readdir(root)) {
      if (entry === name || entry === previous || !ours.test(entry)) continue;
      if (await realDir(join(root, entry))) await rm(join(root, entry), { recursive: true });
    }
  }
}

const UNSAFE = "The Codex download had files that would land outside Realm's folder, so Realm didn't unpack it.";

function inside(root: string, name: string): boolean {
  if (isAbsolute(name)) return false;
  const rel = relative(root, resolve(root, name));
  return rel === "" || (!rel.startsWith("..") && !isAbsolute(rel));
}

async function walkInside(root: string, dir: string): Promise<void> {
  for (const name of await readdir(dir)) {
    const path = join(dir, name);
    const st = await lstat(path);
    if (st.isSymbolicLink()) {
      const to = await readlink(path);
      if (isAbsolute(to) || !inside(root, relative(root, resolve(dirname(path), to)))) throw new CodexDownloadError(UNSAFE);
    } else if (st.isDirectory()) {
      await walkInside(root, path);
    }
  }
}

async function realDir(path: string): Promise<boolean> {
  const st = await lstat(path).catch(() => null);
  return !!st && st.isDirectory() && !st.isSymbolicLink();
}

async function diskFree(dir: string): Promise<number> {
  const s = await statfs(dir);
  return s.bavail * s.bsize;
}
