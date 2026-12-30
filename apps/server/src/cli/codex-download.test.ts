import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, lstatSync, mkdirSync, readdirSync, readFileSync, readlinkSync, symlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { Writable } from "node:stream";
import { gzipSync } from "node:zlib";
import { tempDir } from "@realm/test-utils";
import { describe, expect, it, vi } from "vitest";
import { CodexDownloader, CodexDownloadError } from "./codex-download";

const disk = vi.hoisted(() => ({ full: false }));
vi.mock("node:fs", async (original) => {
  const fs = await original<typeof import("node:fs")>();
  const createWriteStream = (...args: Parameters<typeof fs.createWriteStream>) => disk.full
    ? new Writable({ write: (_chunk, _enc, done) => done(Object.assign(new Error("no space left on device"), { code: "ENOSPC" })) })
    : fs.createWriteStream(...args);
  return { ...fs, createWriteStream };
});

const TARGET = "aarch64-apple-darwin";
const ASSET = `codex-package-${TARGET}.tar.gz`;
const CHANNEL = "https://releases.openai.com/codex/channels/latest";

/** A tiny real package laid out like OpenAI's, packed with the system tar. `extra` adds files, links or
 *  a name rewrite to make a bad one. */
function pack(opts: { link?: string } = {}): Buffer {
  const dir = tempDir("realm-codexpkg-");
  const src = join(dir, "src");
  for (const d of ["bin", "codex-path", "codex-resources"]) mkdirSync(join(src, d), { recursive: true });
  writeFileSync(join(src, "bin", "codex"), "#!/bin/sh\n", { mode: 0o755 });
  writeFileSync(join(src, "bin", "codex-code-mode-host"), "#!/bin/sh\n", { mode: 0o755 });
  writeFileSync(join(src, "codex-path", "rg"), "#!/bin/sh\n", { mode: 0o755 });
  writeFileSync(join(src, "codex-package.json"), "{}");
  if (opts.link) symlinkSync(opts.link, join(src, "bin", "escape"));
  const out = join(dir, "pkg.tar.gz");
  execFileSync("tar", ["-czf", out, "-C", src, "."]);
  return readFileSync(out);
}

/** A one-file ustar archive named `name`, written by hand: no tar on either runner will make a `..` name. */
function hostile(name: string): Buffer {
  const h = Buffer.alloc(512);
  const put = (at: number, v: string) => h.write(v, at, "ascii");
  put(0, name); put(100, "0000644\0"); put(108, "0000000\0"); put(116, "0000000\0");
  put(124, "00000000001\0"); put(136, "00000000000\0"); put(156, "0"); put(257, "ustar\0"); put(263, "00");
  h.fill(" ", 148, 156);
  let sum = 0;
  for (const b of h) sum += b;
  put(148, sum.toString(8).padStart(6, "0") + "\0 ");
  const data = Buffer.alloc(512);
  data.write("x");
  return gzipSync(Buffer.concat([h, data, Buffer.alloc(1024)]));
}

const sha = (b: Buffer) => createHash("sha256").update(b).digest("hex");

type Body = Buffer | "drop" | "hang";

/** OpenAI's two endpoints, answered from memory. Records every URL asked. */
function openai(o: { version?: string; tag?: string; digest?: string | null; body: Body; size?: number; asset?: string }) {
  const asset = o.asset ?? ASSET;
  const urls: string[] = [];
  const version = o.version ?? "0.2.0";
  const impl = (async (input: string | URL | Request, init?: RequestInit) => {
    const url = String(input);
    urls.push(url);
    if (url === CHANNEL) {
      const digest = o.digest === null ? undefined : o.digest ?? (Buffer.isBuffer(o.body) ? `sha256:${sha(o.body)}` : `sha256:${"0".repeat(64)}`);
      return new Response(JSON.stringify({
        tag_name: o.tag ?? `rust-v${version}`,
        assets: [{ name: asset, digest, size: o.size ?? 1000, browser_download_url: "https://example.invalid/never" }],
      }), { status: 200 });
    }
    if (url !== `https://releases.openai.com/codex/releases/${version}/${asset}`) return new Response("", { status: 404 });
    const body = o.body;
    const stream = new ReadableStream<Uint8Array>({
      start(c) {
        if (Buffer.isBuffer(body)) { c.enqueue(new Uint8Array(body)); c.close(); return; }
        c.enqueue(new Uint8Array(10));
        if (body === "drop") c.error(new TypeError("terminated"));
        else init?.signal?.addEventListener("abort", () => c.error(init.signal!.reason));
      },
    });
    return new Response(stream, { status: 200, headers: Buffer.isBuffer(body) ? { "content-length": String(body.length) } : {} });
  }) as unknown as typeof fetch;
  return { impl, urls };
}

/** The real tar; codesign and the staged `codex --version` are fakes, recorded. */
function runner(o: { signed?: boolean; prints?: (version: string) => string } = {}) {
  const calls: string[][] = [];
  const run = async (file: string, args: string[], opts: { timeout: number; signal?: AbortSignal }) => {
    calls.push([file, ...args]);
    if (file === "tar") return { stdout: execFileSync("tar", args, { timeout: opts.timeout }).toString() };
    if (file === "/usr/bin/codesign") {
      if (o.signed === false) throw new Error("code object is not signed at all");
      return { stdout: "" };
    }
    if (file.endsWith("/bin/codex") && !existsSync(file)) throw new Error("ENOENT");
    if (file.endsWith("/bin/codex") && args[0] === "--version") return { stdout: o.prints ? o.prints(version) : `codex-cli ${version}\n` };
    throw new Error(`unexpected ${file}`);
  };
  let version = "0.2.0";
  return { run, calls, setVersion: (v: string) => { version = v; } };
}

function setup(o: Parameters<typeof openai>[0], r = runner(), extra: { platform?: string; free?: number } = {}) {
  const root = join(tempDir("realm-codexdl-"), "tools", "codex");
  const net = openai(o);
  r.setVersion(o.version ?? "0.2.0");
  const dl = new CodexDownloader({ root, fetchImpl: net.impl, run: r.run, freeBytes: async () => extra.free ?? 1e12, platform: extra.platform ?? "darwin", arch: "arm64" });
  const lines: string[] = [];
  const go = (signal = new AbortController().signal) => dl.install(signal, (l) => lines.push(l));
  return { root, net, r, dl, lines, go };
}

/** Only `current` and version folders: no temp file or staging folder left behind. */
const leftovers = (root: string) => readdirSync(root).filter((n) => n.startsWith("."));

describe("CodexDownloader", () => {
  it("downloads, checks the signature and the version, and points current at it", async () => {
    const t = setup({ body: pack() });
    await expect(t.go()).resolves.toBe("0.2.0");
    expect(readlinkSync(join(t.root, "current"))).toBe(`0.2.0-${TARGET}`);
    expect(existsSync(join(t.root, "current", "codex-path", "rg"))).toBe(true);
    // The fixed host and path, never the URL the JSON named.
    expect(t.net.urls).toEqual([CHANNEL, `https://releases.openai.com/codex/releases/0.2.0/${ASSET}`]);
    const signs = t.r.calls.filter((c) => c[0] === "/usr/bin/codesign");
    expect(signs.map((c) => c.at(-1)!.split("/").slice(-2).join("/"))).toEqual(["bin/codex", "bin/codex-code-mode-host"]);
    expect(signs[0]).toContain('=anchor apple generic and certificate leaf[subject.OU] = "2DC432GLL2"');
    // Plain words for a person: no path, no URL.
    expect(t.lines.join("")).not.toMatch(/\/|http/);
    expect(t.lines).toContain("Checking it\n");
    expect(t.lines).toContain("Adding it\n");
    expect(leftovers(t.root)).toEqual([]);
  });

  it("refuses a download whose checksum does not match, and keeps nothing", async () => {
    const t = setup({ body: pack(), digest: `sha256:${"a".repeat(64)}` });
    await expect(t.go()).rejects.toThrow("didn't match OpenAI's checksum");
    expect(t.r.calls.some((c) => c[0] === "tar")).toBe(false);
    expect(readdirSync(t.root)).toEqual([]);
  });

  it("refuses when the release list gives no checksum, before downloading", async () => {
    const t = setup({ body: pack(), digest: null });
    await expect(t.go()).rejects.toThrow("gave no checksum");
    expect(t.net.urls).toEqual([CHANNEL]);
  });

  it("refuses a version that is not x.y.z, before it reaches a URL or a folder", async () => {
    for (const tag of ["rust-v0.2.0/../../x", "rust-v0.2", "v0.2.0", "rust-v0.2.0-alpha"]) {
      const t = setup({ body: pack(), tag });
      await expect(t.go()).rejects.toThrow("didn't name a Codex version");
      expect(t.net.urls).toEqual([CHANNEL]);
    }
  });

  it("refuses an archive with a name or a link that leads outside, and cleans up", async () => {
    for (const bad of [hostile("../../outside"), hostile("/tmp/realm-codex-outside"), pack({ link: "/etc/hosts" }), pack({ link: "../../../outside" })]) {
      const t = setup({ body: bad });
      await expect(t.go()).rejects.toThrow("outside Realm's folder");
      expect(readdirSync(t.root)).toEqual([]);
      expect(existsSync(join(t.root, "..", "..", "outside"))).toBe(false);
    }
  });

  it("refuses a Codex not signed by OpenAI on a Mac, before running it, and leaves the old one in use", async () => {
    const t = setup({ version: "0.1.0", body: pack() });
    await t.go();
    const t2 = new CodexDownloader({ root: t.root, fetchImpl: openai({ version: "0.2.0", body: pack() }).impl, run: runner({ signed: false }).run, freeBytes: async () => 1e12, platform: "darwin", arch: "arm64" });
    await expect(t2.install(new AbortController().signal, () => {})).rejects.toThrow("isn't signed by OpenAI");
    expect(readlinkSync(join(t.root, "current"))).toBe(`0.1.0-${TARGET}`);
    expect(readdirSync(t.root).sort()).toEqual([`0.1.0-${TARGET}`, "current"]);
  });

  it("checks no signature on Linux, where the checksum is all there is", async () => {
    const r = runner();
    const t = setup({ body: pack(), asset: "codex-package-aarch64-unknown-linux-musl.tar.gz" }, r, { platform: "linux" });
    await expect(t.go()).resolves.toBe("0.2.0");
    expect(readlinkSync(join(t.root, "current"))).toBe("0.2.0-aarch64-unknown-linux-musl");
    expect(r.calls.some((c) => c[0] === "/usr/bin/codesign")).toBe(false);
  });

  it("refuses a Codex that does not print the version it was downloaded as", async () => {
    const t = setup({ body: pack() }, runner({ prints: () => "codex-cli 0.1.9" }));
    await expect(t.go()).rejects.toThrow("didn't start");
    expect(readdirSync(t.root)).toEqual([]);
  });

  it("says the connection dropped when it does", async () => {
    const t = setup({ body: "drop" });
    await expect(t.go()).rejects.toThrow("connection dropped");
    expect(readdirSync(t.root)).toEqual([]);
  });

  it("ends the job when the disk fills mid-download, and says so", async () => {
    const t = setup({ body: pack() });
    disk.full = true;
    try {
      await expect(t.go()).rejects.toThrow("ran out of space while downloading");
    } finally {
      disk.full = false;
    }
    expect(readdirSync(t.root)).toEqual([]);
  });

  it("leaves a working copy of the same version where it is, since a running Codex may be using it", async () => {
    const t = setup({ body: pack() });
    await t.go();
    writeFileSync(join(t.root, `0.2.0-${TARGET}`, "in-use"), "x");
    await expect(t.go()).resolves.toBe("0.2.0");
    expect(existsSync(join(t.root, "current", "in-use"))).toBe(true);
    expect(readdirSync(t.root).sort()).toEqual([`0.2.0-${TARGET}`, "current"]);
  });

  it("replaces a damaged folder of the same version", async () => {
    const t = setup({ body: pack() });
    const folder = join(t.root, `0.2.0-${TARGET}`);
    mkdirSync(folder, { recursive: true });
    writeFileSync(join(folder, "half"), "x");
    await t.go();
    expect(existsSync(join(t.root, "current", "bin", "codex"))).toBe(true);
    expect(existsSync(join(folder, "half"))).toBe(false);
    expect(readdirSync(t.root).sort()).toEqual([`0.2.0-${TARGET}`, "current"]);
  });

  it("says when there is no internet", async () => {
    const root = join(tempDir("realm-codexdl-"), "tools", "codex");
    const dl = new CodexDownloader({ root, fetchImpl: (async () => { throw new TypeError("fetch failed"); }) as unknown as typeof fetch, run: runner().run, freeBytes: async () => 1e12, platform: "darwin", arch: "arm64" });
    await expect(dl.install(new AbortController().signal, () => {})).rejects.toThrow("couldn't reach openai.com");
  });

  it("refuses before downloading when there is not enough space", async () => {
    const t = setup({ body: pack(), size: 178e6 }, runner(), { free: 300e6 });
    const e = await t.go().catch((x: unknown) => x);
    expect(e).toBeInstanceOf(CodexDownloadError);
    expect((e as Error).message).toBe("There isn't enough free space for Codex. It needs about 0.8 GB.");
    expect(t.net.urls).toEqual([CHANNEL]);
  });

  it("stops mid-download, and the next start clears what the stopped one left", async () => {
    const t = setup({ body: "hang" });
    const abort = new AbortController();
    const job = t.go(abort.signal);
    await new Promise((r) => setTimeout(r, 30));
    abort.abort();
    await expect(job).rejects.toBeTruthy();
    expect(leftovers(t.root)).toEqual([]);
    // A quit can leave them behind; the next job removes its own names and nothing else.
    mkdirSync(join(t.root, `.staging-${"1".repeat(8)}-1111-1111-1111-${"1".repeat(12)}`));
    writeFileSync(join(t.root, `.download-${"2".repeat(8)}-2222-2222-2222-${"2".repeat(12)}.tar.gz`), "x");
    writeFileSync(join(t.root, ".someone-elses"), "x");
    const t2 = new CodexDownloader({ root: t.root, fetchImpl: openai({ body: pack() }).impl, run: runner().run, freeBytes: async () => 1e12, platform: "darwin", arch: "arm64" });
    await t2.install(new AbortController().signal, () => {});
    expect(leftovers(t.root)).toEqual([".someone-elses"]);
  });

  it("updates version to version, keeps the one before, removes older, and leaves foreign folders and links alone", async () => {
    const root = join(tempDir("realm-codexdl-"), "tools", "codex");
    const elsewhere = tempDir("realm-codexdl-elsewhere-");
    mkdirSync(root, { recursive: true });
    mkdirSync(join(root, "notes"));
    mkdirSync(join(root, "0.0.1-x86_64-apple-darwin"));
    symlinkSync(elsewhere, join(root, `0.0.2-${TARGET}`));
    const at = (version: string) => new CodexDownloader({
      root, fetchImpl: openai({ version, body: pack() }).impl,
      run: (() => { const r = runner(); r.setVersion(version); return r.run; })(),
      freeBytes: async () => 1e12, platform: "darwin", arch: "arm64",
    }).install(new AbortController().signal, () => {});
    await at("0.1.0");
    await at("0.2.0");
    await at("0.3.0");
    expect(readlinkSync(join(root, "current"))).toBe(`0.3.0-${TARGET}`);
    expect(readdirSync(root).sort()).toEqual([`0.0.1-x86_64-apple-darwin`, `0.0.2-${TARGET}`, `0.2.0-${TARGET}`, `0.3.0-${TARGET}`, "current", "notes"]);
    expect(lstatSync(join(root, `0.0.2-${TARGET}`)).isSymbolicLink()).toBe(true);
    expect(existsSync(elsewhere)).toBe(true);
  });

  it("refuses on a computer OpenAI publishes no build for", async () => {
    const root = join(tempDir("realm-codexdl-"), "tools", "codex");
    const dl = new CodexDownloader({ root, fetchImpl: openai({ body: pack() }).impl, run: runner().run, platform: "win32", arch: "x64" });
    await expect(dl.install(new AbortController().signal, () => {})).rejects.toThrow("doesn't publish a Codex download");
  });
});
