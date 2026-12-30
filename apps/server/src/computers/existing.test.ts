import { execFile } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { promisify } from "node:util";
import { tempDir } from "@realm/test-utils";
import { afterEach, describe, expect, it, vi } from "vitest";
import { checkExisting, configAliases, fingerprint, remoteSuggestions, sshConfigHosts, systemProblem } from "./existing";
import { SSH, ownIdentity } from "./ssh";

const run = promisify(execFile);

/** A scratch home holding an ~/.ssh as a person might keep it. The real ~/.ssh is never read. */
function home(): { userHome: string; sshDir: string } {
  const userHome = tempDir("realm-existing-");
  const sshDir = join(userHome, ".ssh");
  mkdirSync(join(sshDir, "conf.d"), { recursive: true });
  writeFileSync(join(sshDir, "config"), [
    // ssh reads a relative Include under the real ~/.ssh, whatever -F names, so the scratch one is absolute.
    `Include ${join(sshDir, "conf.d")}/*.conf`,
    "Host homelab gpu-rig", "  HostName 10.0.4.12", "  User dev",
    "Host gpu-rig", "  HostName gpu-rig.tail-example.ts.net", "  User ml", "  Port 2201",
    "Host piped", "  HostName 10.0.4.13", "  ProxyCommand nc %h %p",
    "Host *.internal !bastion", "  User ops",
    "Host *", "  ServerAliveInterval 30", "",
  ].join("\n"));
  writeFileSync(join(sshDir, "conf.d", "lab.conf"), ["Host nas-garage", "  HostName nas-garage.local", "  User admin", "  IdentityFile /keys/nas", ""].join("\n"));
  writeFileSync(join(sshDir, "conf.d", "notes.txt"), "Host not-included\n");
  return { userHome, sshDir };
}

describe("the aliases in a person's SSH config", () => {
  it("lists each concrete Host once, Includes first where they come, and no pattern or negation", () => {
    const { sshDir } = home();
    expect(configAliases(join(sshDir, "config"), sshDir)).toEqual(["nas-garage", "homelab", "gpu-rig", "piped"]);
  });

  it("reads a relative Include under ~/.ssh, as ssh does", () => {
    const { sshDir } = home();
    writeFileSync(join(sshDir, "config"), "Include conf.d/*.conf\nHost homelab\n");
    expect(configAliases(join(sshDir, "config"), sshDir)).toEqual(["nas-garage", "homelab"]);
  });

  it("follows an Include that loops back without reading it twice", () => {
    const { sshDir } = home();
    writeFileSync(join(sshDir, "conf.d", "lab.conf"), "Include ~/.ssh/config\nHost nas-garage\n");
    expect(configAliases(join(sshDir, "config"), sshDir)).toEqual(["nas-garage", "homelab", "gpu-rig", "piped"]);
  });

  it("is empty when there is no config", () => {
    const userHome = tempDir("realm-existing-none-");
    expect(configAliases(join(userHome, ".ssh", "config"), join(userHome, ".ssh"))).toEqual([]);
  });
});

describe.skipIf(!existsSync(SSH))("with the system ssh", () => {
  it("resolves each alias with ssh -G, first match winning, and says why one cannot be dialled", async () => {
    const { userHome } = home();
    const hosts = await sshConfigHosts(userHome);
    expect(hosts.map((h) => [h.alias, h.user, h.host, h.port])).toEqual([
      ["nas-garage", "admin", "nas-garage.local", 22],
      ["homelab", "dev", "10.0.4.12", 22],
      ["gpu-rig", "dev", "10.0.4.12", 2201],
      ["piped", "", "", 22],
    ]);
    expect(hosts[3]!.problem).toMatch(/ProxyCommand/);
    expect(hosts.slice(0, 3).every((h) => h.problem === null && h.jump === null)).toBe(true);
  });

  it("offers the keys the person's config names for the computer", async () => {
    const { userHome } = home();
    const own = await ownIdentity({ host: "x", port: 22, user: "x", alias: "nas-garage" }, join(userHome, ".ssh", "config"));
    expect(own.identityFiles).toEqual(["/keys/nas"]);
    expect(own.agent).toBeNull();
    expect(own.identitiesOnly).toBe(false);
  });

  it("matches ssh-keygen's fingerprint for a key", async () => {
    const dir = tempDir("realm-existing-key-");
    await run("/usr/bin/ssh-keygen", ["-q", "-t", "ed25519", "-N", "", "-f", join(dir, "k")]);
    const line = readFileSync(join(dir, "k.pub"), "utf8");
    const { stdout } = await run("/usr/bin/ssh-keygen", ["-l", "-E", "sha256", "-f", join(dir, "k.pub")]);
    expect(stdout.split(" ")[1]).toBe(fingerprint(line));
  });

  it("says a computer that answers on no port did not answer, and logs in to nothing", async () => {
    const { userHome } = home();
    expect(await checkExisting({ host: "127.0.0.1", port: 1, user: "dev" }, userHome))
      .toMatchObject({ answered: false, hostKeys: [], problem: "127.0.0.1 did not answer on port 1." });
  });

  it("refuses an alias that needs a ProxyCommand before it tries anything", async () => {
    const { userHome } = home();
    expect(await checkExisting({ host: "x", port: 22, user: "x", alias: "piped" }, userHome))
      .toMatchObject({ answered: false, keySource: null, problem: expect.stringMatching(/ProxyCommand/) });
  });
});

describe("what a check says about the system it found", () => {
  afterEach(() => { vi.unstubAllEnvs(); });

  it("still refuses another Mac with REALM_MAC_HOSTS off, as before", () => {
    vi.stubEnv("REALM_MAC_HOSTS", undefined);
    expect(systemProblem("studio", "Darwin arm64\n15.2\n")).toBe("studio is a Mac. Setting up another Mac comes in a later Realm.");
  });

  it("accepts an Apple silicon Mac on macOS 14 or newer with it on", () => {
    vi.stubEnv("REALM_MAC_HOSTS", "1");
    expect(systemProblem("studio", "Darwin arm64\n14.0\n")).toBeNull();
    expect(systemProblem("studio", "Darwin arm64\n26.1\n")).toBeNull();
  });

  it.each([
    ["an Intel Mac", "Darwin x86_64\n15.2\n", "Realm needs a Mac with Apple silicon, and studio has an Intel processor."],
    ["one on macOS 13", "Darwin arm64\n13.6.1\n", "Realm needs macOS 14 or newer, and studio runs macOS 13.6.1."],
  ])("refuses %s with it on, saying what is needed and what it found", (_what, said, problem) => {
    vi.stubEnv("REALM_MAC_HOSTS", "1");
    expect(systemProblem("studio", said)).toBe(problem);
  });

  it("leaves a Mac whose version could not be read to Connect, which says it is not known", () => {
    vi.stubEnv("REALM_MAC_HOSTS", "1");
    expect(systemProblem("studio", "Darwin arm64\n")).toBeNull();
  });

  it("answers Linux the same with the switch on or off", () => {
    for (const on of [undefined, "1"]) {
      vi.stubEnv("REALM_MAC_HOSTS", on);
      expect(systemProblem("lab", "Linux x86_64\n")).toBeNull();
      expect(systemProblem("lab", "FreeBSD amd64\n")).toBe("lab runs FreeBSD, and Realm needs Linux.");
    }
  });
});

describe("remotes saved by realm remote add", () => {
  it("offers each by name and host, and none of its token", () => {
    const { userHome } = home();
    const dir = join(userHome, ".config", "realm");
    mkdirSync(dir, { recursive: true, mode: 0o700 });
    writeFileSync(join(dir, "remotes.json"), JSON.stringify({ version: 1, remotes: [
      { name: "rack", url: "wss://rack-02.example.net:8787", token: "rlm_secret", ca: null, allowPlaintext: false },
      { name: "v6", url: "ws://[fd00::5]:8787", token: "rlm_other", ca: null, allowPlaintext: true },
    ] }), { mode: 0o600 });
    const got = remoteSuggestions({}, userHome);
    expect(got).toEqual([{ name: "rack", host: "rack-02.example.net" }, { name: "v6", host: "fd00::5" }]);
    expect(JSON.stringify(got)).not.toMatch(/rlm_/);
  });

  it("is empty without the file", () => {
    expect(remoteSuggestions({}, tempDir("realm-existing-noremotes-"))).toEqual([]);
  });
});
