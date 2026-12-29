// Runs on CI only (server-tarball.yml, job "Install file"): REALM_INSTALL_FILE_LIVE is the realm-server-linux
// artifact's folder. Serves it from this process as a stand-in for the GitHub release, answering each asset
// with a 302 to a file host as GitHub does, at a base whose downloads can be turned off (403), and installs
// the x64 tarball into bare containers with docker.
import { execFile, execFileSync } from "node:child_process";
import { createReadStream, existsSync, readdirSync } from "node:fs";
import { createServer, type Server } from "node:http";
import { join } from "node:path";
import { promisify } from "node:util";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { tempDir } from "@realm/test-utils";
import { serverInstall } from "../../tsup.config";
import { DOWNLOAD_PAUSED, installFileName, placeInstallFile } from "./install-file";

const dir = process.env.REALM_INSTALL_FILE_LIVE;
const dest = "/root/server.tar.gz";
/** Kills any one docker call, so a stuck container fails its test fast instead of holding the job. */
const dockerTimeout = 120_000;

describe.skipIf(!dir)("installing Realm on a bare container", { timeout: 180_000 }, () => {
  const version = dir ? readdirSync(dir).map((f) => /^realm-server-(.+)-linux-x64\.tar\.gz$/.exec(f)?.[1]).find(Boolean)! : "";
  const name = installFileName(version, "x64");
  let server: Server;
  let base = "";
  let downloadsOn = true;
  const containers: string[] = [];

  beforeAll(async () => {
    server = createServer((req, res) => {
      if (!downloadsOn) { res.writeHead(403).end(); return; }
      const asset = req.url?.match(/^\/releases\/download\/server-v([^/]+)\/([^/]+)$/);
      if (asset) { res.writeHead(asset[1] === version ? 302 : 404, { location: `/objects/${asset[2]}` }).end(); return; }
      const file = req.url?.match(/^\/objects\/([^/]+)$/)?.[1];
      if (!file || !existsSync(join(dir!, file))) { res.writeHead(404).end(); return; }
      res.writeHead(200);
      createReadStream(join(dir!, file)).pipe(res);
    });
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    base = `http://127.0.0.1:${(server.address() as { port: number }).port}/releases/download`;
  });
  afterAll(() => {
    server.close();
    for (const c of containers) execFileSync("docker", ["rm", "-f", c], { timeout: dockerTimeout });
  });

  /** A container on the host's network, so it reaches the address above, and the step's two hooks into it. */
  function computer(image: string) {
    const id = execFileSync("docker", ["run", "-d", "--network", "host", image, "sleep", "600"], { encoding: "utf8", timeout: dockerTimeout }).trim();
    containers.push(id);
    const sh = (script: string) => execFileSync("docker", ["exec", id, "sh", "-c", script], { encoding: "utf8", timeout: dockerTimeout });
    return {
      sh,
      // Async: the address is served from this process, so a blocking exec would never get an answer.
      run: async (script: string) => {
        try { await promisify(execFile)("docker", ["exec", id, "sh", "-c", script], { timeout: dockerTimeout }); return 0; } catch (e) {
          const { code, killed } = e as { code: unknown; killed?: boolean };
          if (killed || typeof code !== "number") throw new Error(`docker exec on ${image} did not finish in ${dockerTimeout / 1000} s`, { cause: e });
          return code;
        }
      },
      upload: async (path: string, to: string) => { execFileSync("docker", ["cp", path, `${id}:${to}`], { timeout: dockerTimeout }); },
    };
  }

  const expected = () => serverInstall(dir!, version).sha256[name]!;
  const landed = (c: ReturnType<typeof computer>) => c.sh(`sha256sum ${dest} | cut -d' ' -f1`).trim();

  it("bundles this artifact's SHA-256s and claude pins at build time", () => {
    const install = serverInstall(dir!, version);
    expect(Object.keys(install.sha256).sort()).toEqual([installFileName(version, "arm64"), name]);
    expect(Object.keys(install.claude).sort()).toEqual(["linux-arm64", "linux-x64"]);
  });

  it("fetches from the address on a computer with curl", async () => {
    downloadsOn = true;
    const c = computer("buildpack-deps:bookworm-curl");
    const cacheDir = tempDir("realm-live-cache-");
    expect(await placeInstallFile({ version, arch: "x64", dest, sha256: expected(), base, cacheDir, ...c })).toEqual({ via: "computer" });
    expect(landed(c)).toBe(expected());
    expect(readdirSync(cacheDir)).toEqual([]);
  });

  it("takes the Mac's download on a bare computer with no curl or wget", async () => {
    downloadsOn = true;
    const c = computer("debian:12-slim");
    const cacheDir = tempDir("realm-live-cache-");
    expect(await placeInstallFile({ version, arch: "x64", dest, sha256: expected(), base, cacheDir, ...c })).toEqual({ via: "mac", from: "download" });
    expect(landed(c)).toBe(expected());
    expect(readdirSync(cacheDir)).toEqual([name]);
  });

  it("takes the Mac's cache when the address answers 403", async () => {
    downloadsOn = false;
    const c = computer("buildpack-deps:bookworm-curl");
    const cacheDir = tempDir("realm-live-cache-");
    execFileSync("cp", [join(dir!, name), join(cacheDir, name)]);
    expect(await placeInstallFile({ version, arch: "x64", dest, sha256: expected(), base, cacheDir, ...c })).toEqual({ via: "mac", from: "cache" });
    expect(landed(c)).toBe(expected());
  });

  it("says the download is paused when the address answers 403 and the cache is empty", async () => {
    downloadsOn = false;
    const c = computer("buildpack-deps:bookworm-curl");
    await expect(placeInstallFile({ version, arch: "x64", dest, sha256: expected(), base, cacheDir: tempDir("realm-live-cache-"), ...c })).rejects.toThrow(DOWNLOAD_PAUSED);
    expect(c.sh(`ls ${dest} ${dest}.part 2>/dev/null || true`).trim()).toBe("");
  });

  it("refuses a tarball whose bytes are not the bundled SHA-256, on the computer and on the Mac", async () => {
    downloadsOn = true;
    const c = computer("buildpack-deps:bookworm-curl");
    const wrong = "0".repeat(64);
    await expect(placeInstallFile({ version, arch: "x64", dest, sha256: wrong, base, cacheDir: tempDir("realm-live-cache-"), ...c })).rejects.toThrow(DOWNLOAD_PAUSED);
    expect(c.sh(`ls ${dest} ${dest}.part 2>/dev/null || true`).trim()).toBe("");
  });
});
