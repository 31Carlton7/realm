// Gets realm-server-<version>-linux-<arch>.tar.gz, or on another Mac the app's zip, onto a computer for
// setup's Install Realm step, and the pinned `claude` package from npm for its Claude step (SPEC 2.2).
// The computer fetches it from the public address first, following GitHub's redirect to its file host. Any
// failure there (no curl or wget, no network, a 403, a 404, a 5xx, a checksum mismatch) takes the Mac's copy
// instead: the one in ~/Realm/cache/server/ when it is there, else one the Mac downloads into it, either way
// uploaded over SSH.
// Every copy is checked against the hash this build of the app was given, never one fetched beside it.
import { execFile } from "node:child_process";
import { createHash, randomUUID } from "node:crypto";
import { createReadStream, createWriteStream, existsSync, mkdirSync, readFileSync, renameSync, rmSync } from "node:fs";
import { join } from "node:path";
import { Readable, Transform } from "node:stream";
import { pipeline } from "node:stream/promises";
import type { ReadableStream } from "node:stream/web";
import { promisify } from "node:util";
import { shellQuote } from "../ctl/commands";
import { realmHome } from "../paths";
import downloads from "./downloads.json";

/** The tarballs' and the Mac zip's SHA-256s and the pinned `claude` packages, by tsup at build time from
 *  the CI artifact realm-server-linux (tsup.config.ts). Absent outside a built server. */
declare const __REALM_SERVER_INSTALL__: ServerInstall | undefined;

export interface ServerInstall {
  sha256: Record<string, string>;
  claude: Record<string, { package: string; version: string; integrity: string }>;
}

export const SERVER_INSTALL: ServerInstall = typeof __REALM_SERVER_INSTALL__ === "object" ? __REALM_SERVER_INSTALL__ : { sha256: {}, claude: {} };

export const DOWNLOAD_PAUSED = "Realm's download is paused. Try again later.";

/** The registry `claude` is fetched from, by the computer and by the Mac when the computer cannot. */
export const NPM_REGISTRY = "https://registry.npmjs.org";

export type Digest = "sha256" | "sha512";

/** The command that checks a `<hash>  <file>` line: macOS has `shasum`, and `sha256sum` only lately. */
export const checkSumCommand = (digest: Digest, os: "linux" | "macos" = "linux") =>
  os === "macos" ? `shasum -a ${digest.slice(3)} -c --status` : `${digest}sum -c --status`;

/** `base` and the path after it, with one slash between however many `base` ends with. */
export const joinUrl = (base: string, ...parts: string[]) => [base.replace(/\/+$/, ""), ...parts].join("/");

export const installFileName = (version: string, arch: string) => `realm-server-${version}-linux-${arch}.tar.gz`;
/** The GitHub release holding a version's install files: a prerelease of its own, public while the app's release is a draft. */
export const serverReleaseTag = (version: string) => `server-v${version}`;
export const installFileUrl = (version: string, arch: string, base: string = downloads.base) => joinUrl(base, serverReleaseTag(version), installFileName(version, arch));
/** The Mac app's zip as electron-builder names it, an asset of the app's own release. */
export const macAppFileName = (version: string) => `Realm-${version}-arm64-mac.zip`;
export const macAppUrl = (version: string, base: string = downloads.base) => joinUrl(base, `v${version}`, macAppFileName(version));

/** This Mac's Realm.app when the server runs on its binary as Node, else null (a source checkout). */
export function thisMacApp(execPath: string = process.execPath, platform: string = process.platform): string | null {
  return platform === "darwin" ? /^(.+\.app)\/Contents\/MacOS\/[^/]+$/.exec(execPath)?.[1] ?? null : null;
}
export const serverCacheDir = (home: string = realmHome()) => join(home, "cache", "server");

/** The `claude` this build pins for linux-`arch`: where npm serves its package, the name it is cached
 *  under, and the SHA-512 its integrity names, in hex as `sha512sum` prints it. */
export function claudePackage(arch: string, install: ServerInstall = SERVER_INSTALL, registry: string = NPM_REGISTRY) {
  const pinned = install.claude[`linux-${arch}`];
  if (!pinned) throw new Error(`This build of Realm pins no claude for linux-${arch}, so it cannot install it on a computer.`);
  if (!pinned.integrity.startsWith("sha512-")) throw new Error(`${pinned.package}@${pinned.version}: integrity ${pinned.integrity} is not a SHA-512`);
  const file = `${pinned.package.split("/").pop()}-${pinned.version}.tgz`;
  return {
    version: pinned.version,
    name: `claude-${pinned.version}-linux-${arch}.tgz`,
    url: joinUrl(registry, pinned.package, "-", file),
    sha512: Buffer.from(pinned.integrity.slice("sha512-".length), "base64").toString("hex"),
  };
}

export async function digestOf(path: string, digest: Digest): Promise<string> {
  const hash = createHash(digest);
  for await (const chunk of createReadStream(path)) hash.update(chunk as Buffer);
  return hash.digest("hex");
}

/** How long the computer's own fetch may take, retries and all: under half a step's 360 s, so a slow one
 *  still leaves the step time for the Mac's copy. */
export const COMPUTER_FETCH_SECONDS = 150;

/** sh for the computer: fetch url to dest with curl or wget and check its digest. Exits 0 only when dest
 *  is the right file, and leaves nothing behind otherwise. A fetch that cannot connect in 15 s or finish in
 *  COMPUTER_FETCH_SECONDS fails, so the step falls back to the Mac's copy instead of waiting. */
export function fetchOnComputerScript(url: string, hash: string, dest: string, digest: Digest = "sha256", os: "linux" | "macos" = "linux"): string {
  const [u, d, s] = [shellQuote(url), shellQuote(dest), COMPUTER_FETCH_SECONDS];
  return [
    "set -eu",
    `part=${d}.part`,
    `trap 'rm -f "$part"' EXIT`,
    `limit=; command -v timeout >/dev/null 2>&1 && limit="timeout ${s}"`,
    `if command -v curl >/dev/null 2>&1; then $limit curl -fsSL --connect-timeout 15 --max-time ${s} --retry 2 --retry-max-time ${s} -o "$part" ${u}`,
    `elif command -v wget >/dev/null 2>&1; then $limit wget -q -T 15 -t 3 -O "$part" ${u}`,
    `else echo "neither curl nor wget is installed" >&2; exit 127; fi`,
    `echo "${hash}  $part" | ${checkSumCommand(digest, os)} || { echo "checksum mismatch" >&2; exit 1; }`,
    `mv "$part" ${d}`,
  ].join("\n");
}

/** The Mac's checked copy of a file: from the cache when it holds the right one, else downloaded into it,
 *  streamed through the hash to disk and given up after `timeoutMs` or when `signal` aborts. Each download
 *  writes its own .part, so two at once never share one. Throws DOWNLOAD_PAUSED when neither works, with
 *  the reason as its cause. `onProgress` hears the bytes received so far as they arrive. */
export async function macCopy(opts: { url: string; name: string; hash: string; digest?: Digest; cacheDir: string; fetch?: typeof fetch; timeoutMs?: number; signal?: AbortSignal; onProgress?: (bytes: number) => void }): Promise<{ path: string; from: "cache" | "download" }> {
  const digest = opts.digest ?? "sha256";
  const path = join(opts.cacheDir, opts.name);
  if (existsSync(path)) {
    if (await digestOf(path, digest) === opts.hash) return { path, from: "cache" };
    rmSync(path, { force: true });
  }
  mkdirSync(opts.cacheDir, { recursive: true });
  const part = `${path}.${randomUUID()}.part`;
  const hash = createHash(digest);
  const timeout = AbortSignal.timeout(opts.timeoutMs ?? 10 * 60_000);
  try {
    const res = await (opts.fetch ?? fetch)(opts.url, { redirect: "follow", signal: opts.signal ? AbortSignal.any([opts.signal, timeout]) : timeout });
    if (!res.ok || !res.body) throw new Error(`${opts.url}: ${res.status} ${res.statusText}`);
    let received = 0;
    const hashed = new Transform({ transform(chunk: Buffer, _encoding, done) { hash.update(chunk); received += chunk.length; opts.onProgress?.(received); done(null, chunk); } });
    await pipeline(Readable.fromWeb(res.body as ReadableStream), hashed, createWriteStream(part));
  } catch (cause) {
    rmSync(part, { force: true });
    throw new Error(DOWNLOAD_PAUSED, { cause });
  }
  const actual = hash.digest("hex");
  if (actual !== opts.hash) {
    rmSync(part, { force: true });
    throw new Error(DOWNLOAD_PAUSED, { cause: new Error(`${opts.name}: ${digest.toUpperCase()} ${actual}, this build expects ${opts.hash}`) });
  }
  renameSync(part, path);
  return { path, from: "download" };
}

/** This Mac's Realm.app zipped by `ditto` into `cacheDir`, for another Mac on the same version. The caller
 *  removes the zip: a version can be built and installed again, so one is never kept for the next setup. */
export async function zipMacApp(app: string, cacheDir: string, version: string, signal: AbortSignal): Promise<string> {
  // An update replaces the app under a server that is still running, and then it is not this version's.
  const there = /<key>CFBundleShortVersionString<\/key>\s*<string>([^<]*)<\/string>/.exec(readFileSync(join(app, "Contents", "Info.plist"), "utf8"))?.[1];
  if (there !== version) throw new Error(`Realm ${version} is running here, but ${app} is now ${there ?? "another version"}. Quit and reopen Realm, then Try again.`);
  mkdirSync(cacheDir, { recursive: true });
  const zip = join(cacheDir, `${macAppFileName(version)}.${randomUUID()}.part`);
  try {
    await promisify(execFile)("ditto", ["-c", "-k", "--keepParent", app, zip], { signal });
  } catch (e) {
    rmSync(zip, { force: true });
    throw e;
  }
  return zip;
}

/** Which way a file reached the computer, for the step to say. */
export type Placed = { via: "computer" } | { via: "mac"; from: "cache" | "download" };

export interface PlaceFile {
  url: string;
  /** Its name in the Mac's cache. */
  name: string;
  hash: string;
  digest?: Digest;
  /** The computer's OS, for its checksum command. */
  os?: "linux" | "macos";
  /** Where the file goes on the computer. */
  dest: string;
  cacheDir?: string;
  fetch?: typeof fetch;
  /** How long the Mac's own download may take. */
  timeoutMs?: number;
  /** Stops the Mac's own download, with the step. */
  signal?: AbortSignal;
  /** Runs sh on the computer; resolves to its exit code. */
  run: (script: string) => Promise<number>;
  /** Copies a Mac file to dest on the computer (over SSH, or Blaxel's file API). */
  upload: (localPath: string, dest: string) => Promise<void>;
}

/** Fetches a file on the computer, or failing that uploads the Mac's checked copy of it. */
export async function placeFile(opts: PlaceFile): Promise<Placed> {
  if (await opts.run(fetchOnComputerScript(opts.url, opts.hash, opts.dest, opts.digest, opts.os)) === 0) return { via: "computer" };
  const copy = await macCopy({ url: opts.url, name: opts.name, hash: opts.hash, digest: opts.digest, cacheDir: opts.cacheDir ?? serverCacheDir(), fetch: opts.fetch, timeoutMs: opts.timeoutMs, signal: opts.signal });
  await opts.upload(copy.path, opts.dest);
  return { via: "mac", from: copy.from };
}

export interface PlaceInstallFile extends Omit<PlaceFile, "url" | "name" | "hash" | "digest"> {
  version: string;
  arch: string;
  sha256?: string;
  base?: string;
}

export async function placeInstallFile(opts: PlaceInstallFile): Promise<Placed> {
  const name = installFileName(opts.version, opts.arch);
  const sha256 = opts.sha256 ?? SERVER_INSTALL.sha256[name];
  if (!sha256) throw new Error(`This build of Realm has no checksum for ${name}, so it cannot install Realm on a computer.`);
  return placeFile({ ...opts, url: installFileUrl(opts.version, opts.arch, opts.base), name, hash: sha256 });
}
