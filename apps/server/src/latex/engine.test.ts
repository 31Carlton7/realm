import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { tempDir } from "@realm/test-utils";
import type { LatexEngineStatus } from "@realm/contracts";
import { INSTALL_TIMEOUT_MS, TECTONIC_ASSETS, TectonicEngine, latexDir, tectonicBinary, type TectonicAsset, type Unpack } from "./engine";
import type { macCopy } from "../computers/install-file";

const BYTES = Buffer.from("a tarball's worth of bytes, in three chunks");
const sha256 = (b: Buffer) => createHash("sha256").update(b).digest("hex");
const asset = (over: Partial<TectonicAsset> = {}): TectonicAsset => ({ name: "tectonic-test.tar.gz", sha256: sha256(BYTES), bytes: BYTES.length, ...over });

/** A download served in chunks; `hold` keeps it open after the first until the request aborts. */
function fakeFetch(o: { hold?: boolean } = {}) {
  const calls: string[] = [];
  const fn = (async (url: string, init?: RequestInit) => {
    calls.push(url);
    const signal = init?.signal ?? undefined;
    const body = new ReadableStream<Uint8Array>({
      async start(controller) {
        controller.enqueue(BYTES.subarray(0, 10));
        if (o.hold) {
          await new Promise<void>((resolve) => signal?.addEventListener("abort", () => resolve()));
          controller.error(signal?.reason ?? new Error("aborted"));
          return;
        }
        controller.enqueue(BYTES.subarray(10, 20));
        controller.enqueue(BYTES.subarray(20));
        controller.close();
      },
    });
    return new Response(body, { status: 200 });
  }) as unknown as typeof fetch;
  return { fn, calls };
}

/** Writes the binary a real tarball holds, so no archive tool runs. */
const fakeUnpack = (): Unpack & { calls: string[] } => {
  const calls: string[] = [];
  return Object.assign(async (archive: string, dir: string) => {
    calls.push(archive);
    writeFileSync(join(dir, "tectonic"), "#!/bin/sh\n");
  }, { calls });
};

let home: string;
beforeEach(() => { home = tempDir("realm-latex-engine-"); });

function engine(o: { fetch?: typeof fetch; unpack?: Unpack; asset?: TectonicAsset; platform?: string; arch?: string; copy?: typeof macCopy; confined?: boolean } = {}) {
  const published: LatexEngineStatus[] = [];
  const e = new TectonicEngine({ home, platform: o.platform ?? "darwin", arch: o.arch ?? "arm64", fetch: o.fetch, unpack: o.unpack, asset: o.asset, copy: o.copy, confined: () => o.confined ?? true, publish: (s) => published.push(s) });
  return { e, published };
}

const settled = (published: LatexEngineStatus[]) => vi.waitFor(() => {
  const last = published.at(-1);
  if (!last || last.state === "installing") throw new Error("still installing");
  return last;
});

describe("TectonicEngine", () => {
  it("pins one version, with a sha256 and size for every platform the server ships on", () => {
    expect(Object.keys(TECTONIC_ASSETS).sort()).toEqual(["darwin-arm64", "darwin-x64", "linux-arm64", "linux-x64", "win32-x64"]);
    for (const a of Object.values(TECTONIC_ASSETS)) {
      expect(a.name).toContain("tectonic-0.17.0-");
      expect(a.sha256).toMatch(/^[0-9a-f]{64}$/);
      expect(a.bytes).toBeGreaterThan(1_000_000);
    }
  });

  it("downloads nothing until install is called", () => {
    const f = fakeFetch();
    const { e } = engine({ fetch: f.fn, asset: asset() });
    expect(e.status()).toMatchObject({ state: "missing", version: "0.17.0", totalBytes: BYTES.length, receivedBytes: 0, error: null, confined: true });
    expect(f.calls).toEqual([]);
    expect(existsSync(latexDir(home))).toBe(false);
  });

  it("installs: progress in bytes, the binary in place, the archive gone", async () => {
    const f = fakeFetch();
    const unpack = fakeUnpack();
    const { e, published } = engine({ fetch: f.fn, unpack, asset: asset() });
    expect(e.install().state).toBe("installing");
    expect(await settled(published)).toMatchObject({ state: "ready", error: null, receivedBytes: 0 });
    expect(f.calls).toEqual(["https://github.com/tectonic-typesetting/tectonic/releases/download/tectonic%400.17.0/tectonic-test.tar.gz"]);
    const progress = published.filter((s) => s.state === "installing").map((s) => s.receivedBytes);
    expect(progress).toEqual([0, 10, 20, BYTES.length]);
    expect(readFileSync(tectonicBinary(home, "darwin"), "utf8")).toBe("#!/bin/sh\n");
    expect(readdirSync(join(latexDir(home), "downloads"))).toEqual([]);
    expect(readdirSync(latexDir(home)).sort()).toEqual(["downloads", "tectonic-0.17.0"]);
    expect(e.install().state).toBe("ready");
    expect(f.calls).toHaveLength(1);
  });

  it("refuses a download whose checksum is wrong: nothing unpacked, only its own file removed", async () => {
    const downloads = join(latexDir(home), "downloads");
    const unpack = fakeUnpack();
    const { e, published } = engine({ fetch: fakeFetch().fn, unpack, asset: asset({ sha256: "0".repeat(64) }) });
    // A file of someone else's beside it, which must survive.
    mkdirSync(downloads, { recursive: true });
    writeFileSync(join(downloads, "keep.txt"), "not ours");
    e.install();
    const end = await settled(published);
    expect(end.state).toBe("failed");
    expect(end.error).toContain(`SHA256 ${sha256(BYTES)}, this build expects ${"0".repeat(64)}`);
    expect(unpack.calls).toEqual([]);
    expect(readdirSync(downloads)).toEqual(["keep.txt"]);
    expect(existsSync(tectonicBinary(home, "darwin"))).toBe(false);
  });

  it("cancels: back to missing, no partial file, nothing unpacked", async () => {
    const unpack = fakeUnpack();
    const { e, published } = engine({ fetch: fakeFetch({ hold: true }).fn, unpack, asset: asset() });
    e.install();
    await vi.waitFor(() => { if (!published.some((s) => s.receivedBytes === 10)) throw new Error("no bytes yet"); });
    e.cancelInstall();
    const end = await settled(published);
    expect(end).toMatchObject({ state: "missing", error: null, receivedBytes: 0 });
    expect(unpack.calls).toEqual([]);
    expect(readdirSync(join(latexDir(home), "downloads"))).toEqual([]);
  });

  it("removes its unpack folder and the archive when the archive holds no binary", async () => {
    const { e, published } = engine({ fetch: fakeFetch().fn, unpack: async () => {}, asset: asset() });
    e.install();
    const end = await settled(published);
    expect(end.state).toBe("failed");
    expect(end.error).toContain("has no tectonic in it");
    expect(readdirSync(latexDir(home)).sort()).toEqual(["downloads"]);
    expect(readdirSync(join(latexDir(home), "downloads"))).toEqual([]);
  });

  it("publishes progress once per whole percent, not once per network chunk", async () => {
    // 667 chunks, as the real macOS download arrived in on GitHub's runner.
    const total = 21_704_674;
    const chunks = 667;
    const copy = (async (o: Parameters<typeof macCopy>[0]) => {
      for (let i = 1; i <= chunks; i++) o.onProgress?.(Math.min(total, Math.round((total / chunks) * i)));
      const path = join(home, "fake.tar.gz");
      writeFileSync(path, "");
      return { path, from: "download" as const };
    }) as typeof macCopy;
    const { e, published } = engine({ copy, unpack: fakeUnpack(), asset: asset({ bytes: total }) });
    e.install();
    expect(await settled(published)).toMatchObject({ state: "ready" });
    const progress = published.filter((s) => s.state === "installing").map((s) => s.receivedBytes);
    // The first status at 0, then one per percent reached.
    expect(progress.length).toBeLessThanOrEqual(101);
    expect(progress.length).toBeGreaterThan(90);
    expect(progress.at(-1)).toBe(total);
  });

  it("gives the download an hour, not macCopy's ten minutes, so a slow link is not cut off", async () => {
    const asked: Parameters<typeof macCopy>[0][] = [];
    const copy = (async (o: Parameters<typeof macCopy>[0]) => {
      asked.push(o);
      const path = join(home, "fake.tar.gz");
      writeFileSync(path, "");
      return { path, from: "download" as const };
    }) as typeof macCopy;
    const { e, published } = engine({ copy, unpack: fakeUnpack(), asset: asset() });
    e.install();
    await settled(published);
    expect(INSTALL_TIMEOUT_MS).toBe(60 * 60_000);
    expect(asked[0]?.timeoutMs).toBe(INSTALL_TIMEOUT_MS);
    expect(asked[0]?.signal).toBeInstanceOf(AbortSignal);
  });

  it("says unsupported, and downloads nothing, where compiles could not be sandboxed", () => {
    const f = fakeFetch();
    const { e } = engine({ fetch: f.fn, asset: asset(), platform: "linux", arch: "x64", confined: false });
    expect(e.status()).toMatchObject({ state: "unsupported", confined: false });
    expect(() => e.install()).toThrow(/only where it can sandbox the compile/);
    expect(f.calls).toEqual([]);
    expect(existsSync(latexDir(home))).toBe(false);
  });

  it("says unsupported, and refuses to install, where nothing is pinned", () => {
    const { e } = engine({ platform: "freebsd", arch: "x64" });
    expect(e.status()).toMatchObject({ state: "unsupported", totalBytes: null });
    expect(() => e.install()).toThrow(/no Tectonic for freebsd/);
  });
});
