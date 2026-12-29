// The one Tectonic this build of Realm runs, and the download that puts it in <REALM_HOME>/latex.
// Nothing here downloads on its own: `install` runs only when the person presses the button.
import { execFile } from "node:child_process";
import { randomUUID } from "node:crypto";
import { chmodSync, existsSync, mkdirSync, renameSync, rmSync } from "node:fs";
import { join } from "node:path";
import { promisify } from "node:util";
import type { LatexEngineStatus } from "@realm/contracts";
import { macCopy } from "../computers/install-file";
import { RpcError } from "../store/rows";

export const TECTONIC_VERSION = "0.17.0";

const RELEASE = `https://github.com/tectonic-typesetting/tectonic/releases/download/tectonic%40${TECTONIC_VERSION}`;

export interface TectonicAsset {
  name: string;
  sha256: string;
  bytes: number;
}

/** From the GitHub release `tectonic@0.17.0`: each asset's name, size and the sha256 GitHub lists
 *  for it. Linux takes the static musl builds, which run on any distribution. */
export const TECTONIC_ASSETS: Record<string, TectonicAsset> = {
  "darwin-arm64": { name: "tectonic-0.17.0-aarch64-apple-darwin.tar.gz", sha256: "a3f1cac7c5678f01661a92212f58480ae3b0634115d880dbc59e2953ded45667", bytes: 21_704_674 },
  "darwin-x64": { name: "tectonic-0.17.0-x86_64-apple-darwin.tar.gz", sha256: "7c90ef5b6ddb1eb1937e4337add5237b79338e4b9676459fa91187d24d6cdf80", bytes: 21_790_177 },
  "linux-arm64": { name: "tectonic-0.17.0-aarch64-unknown-linux-musl.tar.gz", sha256: "b10954a95404f3ab2328d2fa59a5ebab8e657f893fab096f98be8db7c0c979b8", bytes: 9_926_834 },
  "linux-x64": { name: "tectonic-0.17.0-x86_64-unknown-linux-musl.tar.gz", sha256: "8533d07f9ccbd7a65824b9e0459041bca34af1eb33daba48f59215593753a3b7", bytes: 10_151_914 },
  "win32-x64": { name: "tectonic-0.17.0-x86_64-pc-windows-msvc.zip", sha256: "f61ce51f0b0ade1015b7de7ef368541c5424e9756ecbd0d7af97d6d48030845f", bytes: 21_060_223 },
};

export const tectonicAsset = (platform: string, arch: string): TectonicAsset | null => TECTONIC_ASSETS[`${platform}-${arch}`] ?? null;
export const tectonicUrl = (asset: TectonicAsset) => `${RELEASE}/${asset.name}`;

export const latexDir = (home: string) => join(home, "latex");
export const tectonicDir = (home: string) => join(latexDir(home), `tectonic-${TECTONIC_VERSION}`);
export const tectonicBinary = (home: string, platform: string) => join(tectonicDir(home), platform === "win32" ? "tectonic.exe" : "tectonic");
/** Each project's own package cache, passed as TECTONIC_CACHE_DIR so it never lands in the user's
 *  Library. A compile can write its cache, so no project reads another's (compile.ts). */
export const latexCachesDir = (home: string) => join(latexDir(home), "caches");
/** What a new project's cache starts as a copy of, filled by compiling Realm's own sample and never
 *  a person's document. */
export const latexSeedDir = (home: string) => join(latexDir(home), "seed");
/** Where each project's compiles land (compile.ts); the preview server serves PDFs from here alone. */
export const latexBuildsDir = (home: string) => join(latexDir(home), "builds");

/** How long the whole download may take. macCopy's own default is 10 minutes, which cuts off 21.7 MB
 *  below about 36 KB/s; the person can always press Cancel, so the limit only catches a stalled link. */
export const INSTALL_TIMEOUT_MS = 60 * 60_000;

/** Unpacks `archive` into the empty folder `dir`. bsdtar on macOS and Windows reads the zip too. */
export type Unpack = (archive: string, dir: string) => Promise<void>;

const execFileAsync = promisify(execFile);
const systemUnpack: Unpack = async (archive, dir) => {
  await execFileAsync("tar", ["-xf", archive, "-C", dir], { timeout: 120_000 });
};

export interface TectonicEngineDeps {
  home: string;
  platform?: string;
  arch?: string;
  fetch?: typeof fetch;
  unpack?: Unpack;
  /** The download, when a test brings its own bytes; otherwise the pin for this platform and CPU. */
  asset?: TectonicAsset;
  /** Whether compiles here run in a sandbox. Where they cannot, the engine is `unsupported`. */
  confined: () => boolean;
  publish: (status: LatexEngineStatus) => void;
  /** The download itself; a test stands in for it to see what it was asked. */
  copy?: typeof macCopy;
}

export class TectonicEngine {
  private readonly platform: string;
  private readonly asset: TectonicAsset | null;
  private download: AbortController | null = null;
  private receivedBytes = 0;
  private error: string | null = null;

  constructor(private readonly d: TectonicEngineDeps) {
    this.platform = d.platform ?? process.platform;
    this.asset = d.asset ?? tectonicAsset(this.platform, d.arch ?? process.arch);
  }

  binary(): string {
    return tectonicBinary(this.d.home, this.platform);
  }

  installed(): boolean {
    return this.asset !== null && existsSync(this.binary());
  }

  status(): LatexEngineStatus {
    const state = !this.asset || !this.d.confined() ? "unsupported"
      : this.download ? "installing"
      : this.installed() ? "ready"
      : this.error ? "failed"
      : "missing";
    return {
      state,
      version: TECTONIC_VERSION,
      totalBytes: this.asset?.bytes ?? null,
      receivedBytes: this.download ? this.receivedBytes : 0,
      error: state === "failed" ? this.error : null,
      confined: this.d.confined(),
    };
  }

  /** Starts the download and answers at once. A second press while it runs is the same download. */
  install(): LatexEngineStatus {
    const asset = this.asset;
    if (!asset) throw new RpcError("LATEX_UNSUPPORTED", `Realm has no Tectonic for ${this.platform} on ${this.d.arch ?? process.arch}.`);
    // A compile that cannot be sandboxed is refused, so the engine is not fetched for one either.
    if (!this.d.confined()) throw new RpcError("LATEX_UNSUPPORTED", "Realm makes PDFs only where it can sandbox the compile, which is macOS with sandbox-exec.");
    if (this.download || this.installed()) return this.status();
    const controller = new AbortController();
    this.download = controller;
    this.receivedBytes = 0;
    this.error = null;
    void this.run(asset, controller.signal)
      .catch((err: unknown) => {
        if (!controller.signal.aborted) this.error = installError(err);
      })
      .finally(() => {
        this.download = null;
        this.d.publish(this.status());
      });
    this.d.publish(this.status());
    return this.status();
  }

  /** Stops a download under way. Its partial file is removed; nothing else is touched. */
  cancelInstall(): LatexEngineStatus {
    this.download?.abort();
    return this.status();
  }

  private async run(asset: TectonicAsset, signal: AbortSignal): Promise<void> {
    const root = latexDir(this.d.home);
    const downloads = join(root, "downloads");
    // macCopy streams to its own .part, checks the sha256 before renaming it into place, and removes
    // the .part on a mismatch, an error or an abort.
    // Progress goes out once per whole percent: the network hands over hundreds of chunks (667 for
    // the macOS download), and each one published would be a render of every pane listening.
    let shown = 0;
    const archive = await (this.d.copy ?? macCopy)({
      url: tectonicUrl(asset), name: asset.name, hash: asset.sha256, cacheDir: downloads,
      fetch: this.d.fetch, signal, timeoutMs: INSTALL_TIMEOUT_MS,
      onProgress: (bytes) => {
        this.receivedBytes = bytes;
        const percent = Math.floor((bytes * 100) / asset.bytes);
        if (percent === shown) return;
        shown = percent;
        this.d.publish(this.status());
      },
    });
    const unpacking = join(root, `tectonic-${TECTONIC_VERSION}.${randomUUID()}.part`);
    try {
      signal.throwIfAborted();
      mkdirSync(unpacking, { recursive: true });
      await (this.d.unpack ?? systemUnpack)(archive.path, unpacking);
      const name = this.platform === "win32" ? "tectonic.exe" : "tectonic";
      if (!existsSync(join(unpacking, name))) throw new Error(`${asset.name} has no ${name} in it.`);
      if (this.platform !== "win32") chmodSync(join(unpacking, name), 0o755);
      signal.throwIfAborted();
      if (!existsSync(tectonicDir(this.d.home))) renameSync(unpacking, tectonicDir(this.d.home));
    } finally {
      rmSync(unpacking, { recursive: true, force: true });
      rmSync(archive.path, { force: true });
    }
  }
}

/** The person-facing reason. macCopy throws one sentence for every failure and keeps the real one,
 *  such as the checksum it found against the one this build expects, as the cause. */
function installError(err: unknown): string {
  const cause = err instanceof Error && err.cause instanceof Error ? err.cause.message : null;
  const message = err instanceof Error ? err.message : String(err);
  return `Tectonic could not be installed. ${cause ?? message}`;
}
