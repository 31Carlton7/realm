import { createHash } from "node:crypto";
import { existsSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { tempDir } from "@realm/test-utils";
import downloads from "./downloads.json";
import { DOWNLOAD_PAUSED, fetchOnComputerScript, installFileName, installFileUrl, placeInstallFile, SERVER_INSTALL, serverCacheDir } from "./install-file";

const tarball = Buffer.from("realm-server tarball bytes");
const sha256 = createHash("sha256").update(tarball).digest("hex");
const name = installFileName("3.2.0", "x64");

/** A computer whose own fetch exits with `code`, and a Mac whose fetch answers `status` with `body`. */
function setup(code: number, status: number, body = tarball) {
  const cacheDir = tempDir("realm-server-cache-");
  const scripts: string[] = [];
  const fetched: string[] = [];
  const uploaded: Array<[string, string]> = [];
  const opts = {
    version: "3.2.0", arch: "x64", dest: "/home/realm/.realm/download/server.tar.gz", sha256, base: "https://downloads.invalid/realm", cacheDir,
    run: async (script: string) => { scripts.push(script); return code; },
    upload: async (path: string, dest: string) => { uploaded.push([path, dest]); },
    fetch: (async (url: string) => { fetched.push(url); return new Response(status === 200 ? new Uint8Array(body) : "refused", { status }); }) as unknown as typeof fetch,
  };
  return { opts, cacheDir, scripts, fetched, uploaded };
}

describe("where a computer gets Realm from", () => {
  it("is <base>/server/<version>/<file>, with base the one config value", () => {
    expect(downloads.base).toBe("https://downloads.invalid/realm");
    expect(installFileUrl("3.2.0", "arm64")).toBe("https://downloads.invalid/realm/server/3.2.0/realm-server-3.2.0-linux-arm64.tar.gz");
    expect(serverCacheDir("/Users/me/Realm")).toBe("/Users/me/Realm/cache/server");
  });

  it("is the public address when the computer can fetch it, and the Mac is never asked", async () => {
    const { opts, scripts, fetched, uploaded } = setup(0, 200);
    expect(await placeInstallFile(opts)).toEqual({ via: "computer" });
    expect(scripts[0]).toContain(`https://downloads.invalid/realm/server/3.2.0/${name}`);
    expect(fetched).toEqual([]);
    expect(uploaded).toEqual([]);
  });

  it("is the Mac's download, cached and uploaded, when the computer's fetch fails", async () => {
    const { opts, cacheDir, fetched, uploaded } = setup(127, 200);
    expect(await placeInstallFile(opts)).toEqual({ via: "mac", from: "download" });
    expect(fetched).toEqual([`https://downloads.invalid/realm/server/3.2.0/${name}`]);
    expect(uploaded).toEqual([[join(cacheDir, name), opts.dest]]);
    expect(readFileSync(join(cacheDir, name))).toEqual(tarball);
  });

  it("is the Mac's cache when downloads are off (403) and the cache has this version", async () => {
    const { opts, cacheDir, uploaded } = setup(22, 403);
    writeFileSync(join(cacheDir, name), tarball);
    expect(await placeInstallFile(opts)).toEqual({ via: "mac", from: "cache" });
    expect(uploaded).toEqual([[join(cacheDir, name), opts.dest]]);
  });

  it.each([403, 404, 503])("says the download is paused on a %i with an empty cache, and uploads nothing", async (status) => {
    const { opts, cacheDir, uploaded } = setup(22, status);
    await expect(placeInstallFile(opts)).rejects.toThrow(DOWNLOAD_PAUSED);
    expect(uploaded).toEqual([]);
    expect(readdirSync(cacheDir)).toEqual([]);
  });

  it("says the download is paused when the network is down", async () => {
    const { opts } = setup(6, 200);
    opts.fetch = (async () => { throw new TypeError("fetch failed"); }) as unknown as typeof fetch;
    await expect(placeInstallFile(opts)).rejects.toThrow(DOWNLOAD_PAUSED);
  });

  it("never caches or uploads a download whose SHA-256 is not the one this build expects", async () => {
    const { opts, cacheDir, uploaded } = setup(1, 200, Buffer.from("something else"));
    const err = await placeInstallFile(opts).catch((e: Error) => e);
    expect(err).toBeInstanceOf(Error);
    expect((err as Error).message).toBe(DOWNLOAD_PAUSED);
    expect(String((err as Error).cause)).toContain("this build expects");
    expect(existsSync(join(cacheDir, name))).toBe(false);
    expect(uploaded).toEqual([]);
  });

  it("downloads again over a cached copy that no longer matches", async () => {
    const { opts, cacheDir } = setup(1, 200);
    writeFileSync(join(cacheDir, name), "truncated");
    expect(await placeInstallFile(opts)).toEqual({ via: "mac", from: "download" });
    expect(readFileSync(join(cacheDir, name))).toEqual(tarball);
  });

  it("refuses to install at all when this build was given no checksum", async () => {
    const { opts, scripts } = setup(0, 200);
    expect(SERVER_INSTALL).toEqual({ sha256: {}, claude: {} });
    await expect(placeInstallFile({ ...opts, sha256: undefined })).rejects.toThrow(/no checksum for realm-server-3\.2\.0-linux-x64\.tar\.gz/);
    expect(scripts).toEqual([]);
  });
});

describe("fetchOnComputerScript", () => {
  it("checks the bundled SHA-256 and moves the file into place only after it passes", () => {
    const script = fetchOnComputerScript("https://downloads.invalid/realm/x.tar.gz", sha256, "/home/realm/it's.tar.gz");
    const lines = script.split("\n");
    const check = lines.findIndex((l) => l.includes(`echo "${sha256}  $part" | sha256sum -c`));
    const move = lines.findIndex((l) => l.startsWith("mv "));
    expect(check).toBeGreaterThan(0);
    expect(move).toBeGreaterThan(check);
    expect(script).toContain(`part='/home/realm/it'\\''s.tar.gz'.part`);
    expect(script).toContain("curl -fsSL --connect-timeout 15 --max-time 600");
    expect(script).toContain("wget -q -T 15");
  });
});
