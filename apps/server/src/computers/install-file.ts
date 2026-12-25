// Gets realm-server-<version>-linux-<arch>.tar.gz onto a computer for setup's Install Realm step (SPEC 2.2).
// The computer fetches it from the public address first. Any failure there (no curl or wget, no network, a
// 403 while downloads are off, a 404, a 5xx, a checksum mismatch) takes the Mac's copy instead: the one in
// ~/Realm/cache/server/ when it is there, else one the Mac downloads into it, either way uploaded over SSH.
// Every copy is checked against the SHA-256 this build of the app was given, never one fetched beside it.
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { shellQuote } from "../ctl/commands";
import { realmHome } from "../paths";
import downloads from "./downloads.json";

/** The tarballs' SHA-256s and the pinned `claude` packages, by tsup at build time from the CI artifact
 *  realm-server-linux (tsup.config.ts). Absent outside a built server. */
declare const __REALM_SERVER_INSTALL__: ServerInstall | undefined;

export interface ServerInstall {
  sha256: Record<string, string>;
  claude: Record<string, { package: string; version: string; integrity: string }>;
}

export const SERVER_INSTALL: ServerInstall = typeof __REALM_SERVER_INSTALL__ === "object" ? __REALM_SERVER_INSTALL__ : { sha256: {}, claude: {} };

export const DOWNLOAD_PAUSED = "Realm's download is paused. Try again later.";

export const installFileName = (version: string, arch: string) => `realm-server-${version}-linux-${arch}.tar.gz`;
export const installFileUrl = (version: string, arch: string, base: string = downloads.base) => `${base}/server/${version}/${installFileName(version, arch)}`;
export const serverCacheDir = (home: string = realmHome()) => join(home, "cache", "server");

const sha256Of = (bytes: Buffer) => createHash("sha256").update(bytes).digest("hex");

/** sh for the computer: fetch url to dest with curl or wget and check its SHA-256. Exits 0 only when dest
 *  is the right file, and leaves nothing behind otherwise. A fetch that cannot connect in 15 s or finish in
 *  10 minutes fails, so the step falls back to the Mac's copy instead of waiting. */
export function fetchOnComputerScript(url: string, sha256: string, dest: string): string {
  const [u, d] = [shellQuote(url), shellQuote(dest)];
  return [
    "set -eu",
    `part=${d}.part`,
    `trap 'rm -f "$part"' EXIT`,
    `limit=; command -v timeout >/dev/null 2>&1 && limit="timeout 600"`,
    `if command -v curl >/dev/null 2>&1; then curl -fsSL --connect-timeout 15 --max-time 600 --retry 2 -o "$part" ${u}`,
    `elif command -v wget >/dev/null 2>&1; then $limit wget -q -T 15 -t 3 -O "$part" ${u}`,
    `else echo "neither curl nor wget is installed" >&2; exit 127; fi`,
    `echo "${sha256}  $part" | sha256sum -c --status || { echo "checksum mismatch" >&2; exit 1; }`,
    `mv "$part" ${d}`,
  ].join("\n");
}

/** The Mac's checked copy of a file: from the cache when it holds the right one, else downloaded into it.
 *  Throws DOWNLOAD_PAUSED when neither works, with the reason as its cause. */
export async function macCopy(opts: { url: string; name: string; sha256: string; cacheDir: string; fetch?: typeof fetch }): Promise<{ path: string; from: "cache" | "download" }> {
  const path = join(opts.cacheDir, opts.name);
  if (existsSync(path)) {
    if (sha256Of(readFileSync(path)) === opts.sha256) return { path, from: "cache" };
    rmSync(path);
  }
  let bytes: Buffer;
  try {
    const res = await (opts.fetch ?? fetch)(opts.url);
    if (!res.ok) throw new Error(`${opts.url}: ${res.status} ${res.statusText}`);
    bytes = Buffer.from(await res.arrayBuffer());
  } catch (cause) {
    throw new Error(DOWNLOAD_PAUSED, { cause });
  }
  const actual = sha256Of(bytes);
  if (actual !== opts.sha256) throw new Error(DOWNLOAD_PAUSED, { cause: new Error(`${opts.name}: SHA-256 ${actual}, this build expects ${opts.sha256}`) });
  mkdirSync(opts.cacheDir, { recursive: true });
  writeFileSync(`${path}.part`, bytes);
  renameSync(`${path}.part`, path);
  return { path, from: "download" };
}

export interface PlaceInstallFile {
  version: string;
  arch: string;
  /** Where the tarball goes on the computer. */
  dest: string;
  sha256?: string;
  base?: string;
  cacheDir?: string;
  fetch?: typeof fetch;
  /** Runs sh on the computer; resolves to its exit code. */
  run: (script: string) => Promise<number>;
  /** Copies a Mac file to dest on the computer (scp, or Blaxel's file API). */
  upload: (localPath: string, dest: string) => Promise<void>;
}

/** Which way the tarball reached dest, for the step to say. */
export type Placed = { via: "computer" } | { via: "mac"; from: "cache" | "download" };

export async function placeInstallFile(opts: PlaceInstallFile): Promise<Placed> {
  const name = installFileName(opts.version, opts.arch);
  const sha256 = opts.sha256 ?? SERVER_INSTALL.sha256[name];
  if (!sha256) throw new Error(`This build of Realm has no checksum for ${name}, so it cannot install Realm on a computer.`);
  const url = installFileUrl(opts.version, opts.arch, opts.base);
  if (await opts.run(fetchOnComputerScript(url, sha256, opts.dest)) === 0) return { via: "computer" };
  const copy = await macCopy({ url, name, sha256, cacheDir: opts.cacheDir ?? serverCacheDir(), fetch: opts.fetch });
  await opts.upload(copy.path, opts.dest);
  return { via: "mac", from: copy.from };
}
