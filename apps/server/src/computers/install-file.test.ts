import { execFile, spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { tempDir } from "@realm/test-utils";
import downloads from "./downloads.json";
import { claudePackage, COMPUTER_FETCH_SECONDS, DOWNLOAD_PAUSED, fetchOnComputerScript, installFileName, installFileUrl, joinUrl, macAppUrl, macCopy, placeInstallFile, SERVER_INSTALL, serverCacheDir, thisMacApp, zipMacApp } from "./install-file";

/** Serves `body` the way GitHub serves a release asset: the release URL answers 302 to the file host's. */
function redirectingServer(body: Buffer) {
  let server: Server;
  const at = { base: "", hits: [] as string[] };
  beforeAll(async () => {
    server = createServer((req, res) => {
      at.hits.push(req.url ?? "");
      if (req.url?.startsWith("/releases/download/")) res.writeHead(302, { location: `/objects/${req.url.split("/").pop()}` }).end();
      else if (req.url?.startsWith("/objects/")) res.writeHead(200, { "content-type": "application/octet-stream" }).end(body);
      else res.writeHead(404).end();
    });
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    at.base = `http://127.0.0.1:${(server.address() as AddressInfo).port}/releases/download`;
  });
  afterAll(() => new Promise<void>((resolve) => server.close(() => resolve())));
  return at;
}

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
  it("is the asset of the server-v<version> GitHub release, for both arches", () => {
    expect(downloads.base).toBe("https://github.com/31Carlton7/realm/releases/download");
    expect(installFileUrl("3.2.0", "x64")).toBe("https://github.com/31Carlton7/realm/releases/download/server-v3.2.0/realm-server-3.2.0-linux-x64.tar.gz");
    expect(installFileUrl("3.2.0", "arm64")).toBe("https://github.com/31Carlton7/realm/releases/download/server-v3.2.0/realm-server-3.2.0-linux-arm64.tar.gz");
    expect(serverCacheDir("/Users/me/Realm")).toBe("/Users/me/Realm/cache/server");
  });

  it("is the zip of the app's own v<version> release for another Mac", () => {
    expect(macAppUrl("3.3.0")).toBe("https://github.com/31Carlton7/realm/releases/download/v3.3.0/Realm-3.3.0-arm64-mac.zip");
  });

  it("is this Mac's Realm.app when the server runs on its binary, and nothing from a checkout or on Linux", () => {
    expect(thisMacApp("/Applications/Realm.app/Contents/MacOS/Realm", "darwin")).toBe("/Applications/Realm.app");
    expect(thisMacApp("/opt/homebrew/bin/node", "darwin")).toBeNull();
    expect(thisMacApp("/Applications/Realm.app/Contents/MacOS/Realm", "linux")).toBeNull();
  });

  it("is never this Mac's Realm.app once an update has replaced it under the running server", async () => {
    const app = join(tempDir("realm-mac-app-"), "Realm.app");
    const cacheDir = tempDir("realm-server-cache-");
    mkdirSync(join(app, "Contents"), { recursive: true });
    writeFileSync(join(app, "Contents", "Info.plist"), "<dict>\n\t<key>CFBundleShortVersionString</key>\n\t<string>3.3.1</string>\n</dict>");
    await expect(zipMacApp(app, cacheDir, "3.3.0", new AbortController().signal)).rejects.toThrow(`Realm 3.3.0 is running here, but ${app} is now 3.3.1. Quit and reopen Realm, then Try again.`);
    expect(readdirSync(cacheDir)).toEqual([]);
  });

  it("is never a placeholder that cannot resolve, so no build ships one", () => {
    expect(new URL(downloads.base).protocol).toBe("https:");
    expect(new URL(downloads.base).hostname).not.toMatch(/\.(invalid|example|test|localhost)$/);
  });

  it("has one slash after a base that ends in one or more", () => {
    expect(installFileUrl("3.2.0", "x64", "https://downloads.invalid/realm/")).toBe("https://downloads.invalid/realm/server-v3.2.0/realm-server-3.2.0-linux-x64.tar.gz");
    expect(installFileUrl("3.2.0", "x64", "https://downloads.invalid/realm//")).toBe("https://downloads.invalid/realm/server-v3.2.0/realm-server-3.2.0-linux-x64.tar.gz");
    expect(joinUrl("https://registry.invalid/", "@scope/pkg", "-", "pkg-1.0.0.tgz")).toBe("https://registry.invalid/@scope/pkg/-/pkg-1.0.0.tgz");
  });

  it("is the public address when the computer can fetch it, and the Mac is never asked", async () => {
    const { opts, scripts, fetched, uploaded } = setup(0, 200);
    expect(await placeInstallFile(opts)).toEqual({ via: "computer" });
    expect(scripts[0]).toContain(`https://downloads.invalid/realm/server-v3.2.0/${name}`);
    expect(fetched).toEqual([]);
    expect(uploaded).toEqual([]);
  });

  it("is the Mac's download, cached and uploaded, when the computer's fetch fails", async () => {
    const { opts, cacheDir, fetched, uploaded } = setup(127, 200);
    expect(await placeInstallFile(opts)).toEqual({ via: "mac", from: "download" });
    expect(fetched).toEqual([`https://downloads.invalid/realm/server-v3.2.0/${name}`]);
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
    expect(script).toContain(`$limit curl -fsSL --connect-timeout 15 --max-time ${COMPUTER_FETCH_SECONDS} --retry 2 --retry-max-time ${COMPUTER_FETCH_SECONDS}`);
    expect(script).toContain("wget -q -T 15");
  });

  it("checks with shasum on a Mac, which may have no sha256sum", () => {
    const script = fetchOnComputerScript("https://downloads.invalid/realm/x.zip", sha256, "/Users/devuser/x.zip", "sha256", "macos");
    expect(script).toContain(`echo "${sha256}  $part" | shasum -a 256 -c --status || {`);
    expect(script).not.toContain("sha256sum");
  });
});

describe("the claude package", () => {
  const tgz = Buffer.from("claude package bytes");
  const integrity = `sha512-${createHash("sha512").update(tgz).digest("base64")}`;
  const install = { sha256: {}, claude: { "linux-arm64": { package: "@anthropic-ai/claude-agent-sdk-linux-arm64", version: "0.2.1", integrity } } };

  it("is npm's tarball for the pinned version, checked against its integrity as sha512sum prints it", () => {
    expect(claudePackage("arm64", install)).toEqual({
      version: "0.2.1",
      name: "claude-0.2.1-linux-arm64.tgz",
      url: "https://registry.npmjs.org/@anthropic-ai/claude-agent-sdk-linux-arm64/-/claude-agent-sdk-linux-arm64-0.2.1.tgz",
      sha512: createHash("sha512").update(tgz).digest("hex"),
    });
  });

  it("cannot be installed for an arch this build pins nothing for", () => {
    expect(() => claudePackage("x64", install)).toThrow(/pins no claude for linux-x64/);
  });

  it("is never cached from a download whose SHA-512 differs", async () => {
    const cacheDir = tempDir("realm-claude-cache-");
    const fetchBad = (async () => new Response(new Uint8Array(Buffer.from("tampered")))) as unknown as typeof fetch;
    const err = await macCopy({ url: "https://registry.invalid/x.tgz", name: "x.tgz", hash: claudePackage("arm64", install).sha512, digest: "sha512", cacheDir, fetch: fetchBad }).catch((e: Error) => e);
    expect((err as Error).message).toBe(DOWNLOAD_PAUSED);
    expect(String((err as Error).cause)).toMatch(/SHA512 .*this build expects/);
    expect(readdirSync(cacheDir)).toEqual([]);
  });
});

describe("the Mac's copy", () => {
  const github = redirectingServer(tarball);

  it("follows the release's redirect to the file host into an empty cache", async () => {
    const cacheDir = tempDir("realm-server-cache-");
    github.hits.length = 0;
    const copy = await macCopy({ url: `${github.base}/server-v3.2.0/${name}`, name, hash: sha256, cacheDir });
    expect(copy).toEqual({ path: join(cacheDir, name), from: "download" });
    expect(github.hits).toEqual([`/releases/download/server-v3.2.0/${name}`, `/objects/${name}`]);
    expect(readFileSync(copy.path)).toEqual(tarball);
  });

  it("gives up on a download that runs past its time, and leaves nothing in the cache", async () => {
    const cacheDir = tempDir("realm-server-cache-");
    const stalls = ((_url: string, init?: RequestInit) => new Promise<Response>((_, reject) => init?.signal?.addEventListener("abort", () => reject(init.signal!.reason)))) as unknown as typeof fetch;
    const at = Date.now();
    const err = await macCopy({ url: "https://downloads.invalid/x", name: "x", hash: sha256, cacheDir, fetch: stalls, timeoutMs: 50 }).catch((e: Error) => e);
    expect((err as Error).message).toBe(DOWNLOAD_PAUSED);
    expect(Date.now() - at).toBeLessThan(5_000);
    expect(readdirSync(cacheDir)).toEqual([]);
  });

  it("stops a download when its signal aborts, and leaves nothing in the cache", async () => {
    const cacheDir = tempDir("realm-server-cache-");
    const stalls = ((_url: string, init?: RequestInit) => new Promise<Response>((_, reject) => init?.signal?.addEventListener("abort", () => reject(init.signal!.reason)))) as unknown as typeof fetch;
    const ac = new AbortController();
    const copying = macCopy({ url: "https://downloads.invalid/x", name: "x", hash: sha256, cacheDir, fetch: stalls, signal: ac.signal });
    setTimeout(() => ac.abort(), 20);
    await expect(copying).rejects.toThrow(DOWNLOAD_PAUSED);
    expect(readdirSync(cacheDir)).toEqual([]);
  });

  it("lets two downloads of one file run at once, each ending with the whole, checked file", async () => {
    const cacheDir = tempDir("realm-server-cache-");
    const chunks = Array.from({ length: 8 }, (_, i) => Buffer.alloc(32 * 1024, i));
    const body = Buffer.concat(chunks);
    // Both bodies hand out a chunk per tick, so the two writes interleave.
    const interleaved = (async () => {
      let i = 0;
      return new Response(new ReadableStream({ async pull(c) { await new Promise((r) => setTimeout(r, 1)); const next = chunks[i++]; if (next) c.enqueue(new Uint8Array(next)); else c.close(); } }));
    }) as unknown as typeof fetch;
    const hash = createHash("sha256").update(body).digest("hex");
    const copies = await Promise.all([1, 2].map(() => macCopy({ url: "https://downloads.invalid/x", name: "x", hash, cacheDir, fetch: interleaved })));
    for (const copy of copies) {
      expect(copy.from).toBe("download");
      expect(readFileSync(copy.path)).toEqual(body);
    }
    expect(readdirSync(cacheDir)).toEqual(["x"]);
  });

  it("streams a download to the cache rather than holding it whole", async () => {
    const cacheDir = tempDir("realm-server-cache-");
    const chunks = [Buffer.alloc(64 * 1024, 1), Buffer.alloc(64 * 1024, 2)];
    const body = Buffer.concat(chunks);
    let pulled = 0;
    const streamed = (async () => new Response(new ReadableStream({ pull(c) { const next = chunks[pulled++]; if (next) c.enqueue(new Uint8Array(next)); else c.close(); } }))) as unknown as typeof fetch;
    const copy = await macCopy({ url: "https://downloads.invalid/x", name: "x", hash: createHash("sha256").update(body).digest("hex"), cacheDir, fetch: streamed });
    expect(copy.from).toBe("download");
    expect(readFileSync(copy.path)).toEqual(body);
  });
});

/** The computer's own fetch, run here with curl on a file:// address, as sh runs it there. Linux only:
 *  macOS's sha256sum has no --status. */
const hasTools = process.platform === "linux" && ["curl", "sha256sum", "sha512sum"].every((t) => spawnSync("sh", ["-c", `command -v ${t}`]).status === 0);
describe.skipIf(!hasTools)("fetchOnComputerScript, run", () => {
  const dir = tempDir("realm-fetch-");
  const file = join(dir, "served.tgz");
  writeFileSync(file, "package bytes");
  const url = pathToFileURL(file).href;
  const run = (hash: string, digest: "sha256" | "sha512", dest: string) => spawnSync("sh", ["-c", fetchOnComputerScript(url, hash, dest, digest)], { encoding: "utf8" });

  it.each(["sha256", "sha512"] as const)("lands the file when its %s matches", (digest) => {
    const dest = join(dir, `ok-${digest}`);
    expect(run(createHash(digest).update("package bytes").digest("hex"), digest, dest).status).toBe(0);
    expect(readFileSync(dest, "utf8")).toBe("package bytes");
  });

  const github = redirectingServer(Buffer.from("package bytes"));
  it("follows the release's redirect to the file host", async () => {
    const dest = join(dir, "redirected");
    // Not spawnSync: the server answering it runs in this process.
    await new Promise<void>((resolve, reject) => execFile("sh", ["-c", fetchOnComputerScript(`${github.base}/server-v3.2.0/x.tgz`, createHash("sha256").update("package bytes").digest("hex"), dest)], (err, _out, stderr) => (err ? reject(new Error(stderr)) : resolve())));
    expect(readFileSync(dest, "utf8")).toBe("package bytes");
    expect(github.hits).toEqual(["/releases/download/server-v3.2.0/x.tgz", "/objects/x.tgz"]);
  });

  it.each(["sha256", "sha512"] as const)("fails and leaves nothing when its %s does not match", (digest) => {
    const dest = join(dir, `bad-${digest}`);
    const r = run(createHash(digest).update("other bytes").digest("hex"), digest, dest);
    expect(r.status).not.toBe(0);
    expect(r.stderr).toContain("checksum mismatch");
    expect(existsSync(dest)).toBe(false);
    expect(existsSync(`${dest}.part`)).toBe(false);
  });
});
