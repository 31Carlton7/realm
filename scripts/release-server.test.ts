import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { chmodSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { tempDir } from "@realm/test-utils";
import { serverInstall } from "../apps/server/tsup.config";
import { parseArgs, planUpload, releaseRepo, releaseServer, requireServerHashes } from "./release-server.mjs";

const GITHUB = "https://github.com/31Carlton7/realm/releases/download";

const claude = {
  "linux-x64": { package: "@anthropic-ai/claude-agent-sdk-linux-x64", version: "0.3.355", integrity: "sha512-x" },
  "linux-arm64": { package: "@anthropic-ai/claude-agent-sdk-linux-arm64", version: "0.3.355", integrity: "sha512-a" },
};

/** A folder shaped like the realm-server-linux artifact, for `version`. */
function artifact(version: string, edit: (dir: string) => void = () => {}) {
  const dir = tempDir("realm-release-server-");
  const lines = ["x64", "arm64"].map((arch) => {
    const file = `realm-server-${version}-linux-${arch}.tar.gz`;
    const bytes = Buffer.from(`${arch} tarball`);
    writeFileSync(join(dir, file), bytes);
    return `${createHash("sha256").update(bytes).digest("hex")}  ${file}`;
  });
  writeFileSync(join(dir, "SHA256SUMS"), `${lines.join("\n")}\n`);
  writeFileSync(join(dir, "claude.json"), JSON.stringify(claude));
  edit(dir);
  return dir;
}

/** A repo root with the app at `version` and the download base at `base`. */
function repo(version: string, base: string) {
  const root = tempDir("realm-release-root-");
  mkdirSync(join(root, "apps", "desktop"), { recursive: true });
  mkdirSync(join(root, "apps", "server", "src", "computers"), { recursive: true });
  writeFileSync(join(root, "apps", "desktop", "package.json"), JSON.stringify({ version }));
  writeFileSync(join(root, "apps", "server", "src", "computers", "downloads.json"), JSON.stringify({ base }));
  return root;
}

describe("parseArgs", () => {
  it("is a dry run unless --upload", () => {
    expect(parseArgs([])).toEqual({ run: null, from: null, upload: false });
    expect(parseArgs(["--run", "42", "--from", "/tmp/x"])).toEqual({ run: "42", from: "/tmp/x", upload: false });
    expect(parseArgs(["--upload"])).toMatchObject({ upload: true });
    expect(() => parseArgs(["--run"])).toThrow(/needs a value/);
    expect(() => parseArgs(["--bucket", "gs://b"])).toThrow(/unknown flag/);
  });
});

describe("releaseRepo", () => {
  it("is the repository a releases/download base belongs to, and null for anything else", () => {
    expect(releaseRepo(GITHUB)).toBe("31Carlton7/realm");
    expect(releaseRepo(`${GITHUB}/`)).toBe("31Carlton7/realm");
    expect(releaseRepo("https://github.com/31Carlton7/realm")).toBeNull();
    expect(releaseRepo("https://example.com/31Carlton7/realm/releases/download")).toBeNull();
  });
});

describe("planUpload", () => {
  it("puts both tarballs and claude.json in the server-v<version> release, and SHA256SUMS last", () => {
    const plan = planUpload(artifact("3.2.0"), "3.2.0", GITHUB);
    expect(plan.map((p: { url: string }) => p.url)).toEqual([
      `${GITHUB}/server-v3.2.0/realm-server-3.2.0-linux-x64.tar.gz`,
      `${GITHUB}/server-v3.2.0/realm-server-3.2.0-linux-arm64.tar.gz`,
      `${GITHUB}/server-v3.2.0/claude.json`,
      `${GITHUB}/server-v3.2.0/SHA256SUMS`,
    ]);
  });

  it("refuses a tarball that does not match SHA256SUMS", () => {
    const dir = artifact("3.2.0", (d) => writeFileSync(join(d, "realm-server-3.2.0-linux-arm64.tar.gz"), "tampered"));
    expect(() => planUpload(dir, "3.2.0", "https://x.invalid")).toThrow(/arm64\.tar\.gz: SHA-256 .* SHA256SUMS says/);
  });

  it("refuses another version's artifact, a missing arch, and a claude.json without both", () => {
    expect(() => planUpload(artifact("3.1.9"), "3.2.0", "https://x.invalid")).toThrow(/not a 3\.2\.0 tarball/);
    const noArm = artifact("3.2.0", (d) => writeFileSync(join(d, "SHA256SUMS"), `${readFileSync(join(d, "SHA256SUMS"), "utf8").split("\n")[0]}\n`));
    expect(() => planUpload(noArm, "3.2.0", "https://x.invalid")).toThrow(/no line for realm-server-3\.2\.0-linux-arm64/);
    const halfClaude = artifact("3.2.0", (d) => writeFileSync(join(d, "claude.json"), JSON.stringify({ "linux-x64": claude["linux-x64"] })));
    expect(() => planUpload(halfClaude, "3.2.0", "https://x.invalid")).toThrow(/no linux-arm64/);
  });
});

describe("releaseServer", () => {
  const recorder = (answers: Record<string, string> = {}) => {
    const calls: string[][] = [];
    const exec = (cmd: string, args: string[]) => {
      calls.push([cmd, ...args]);
      const answer = answers[`${cmd} ${args.slice(0, 2).join(" ")}`];
      if (answer === "fail") throw new Error("release not found");
      return answer ?? "";
    };
    return { calls, exec };
  };

  it("prints the plan and runs nothing on a dry run", () => {
    const { calls, exec } = recorder();
    const lines: string[] = [];
    const out = releaseServer({ root: repo("3.2.0", GITHUB), argv: ["--from", artifact("3.2.0")], exec, log: (l: string) => lines.push(l) });
    expect(out.uploaded).toBe(false);
    expect(calls).toEqual([]);
    expect(lines.join("\n")).toContain("DRY RUN");
    expect(lines.join("\n")).toContain(`${GITHUB}/server-v3.2.0/SHA256SUMS`);
  });

  it("uploads nothing while the base is a .invalid placeholder, or not a GitHub release", () => {
    for (const base of ["https://downloads.invalid/realm", "https://example.com/realm"]) {
      const { calls, exec } = recorder();
      expect(() => releaseServer({ root: repo("3.2.0", base), argv: ["--from", artifact("3.2.0"), "--upload"], exec, log: () => {} })).toThrow(/nothing uploaded/);
      expect(calls).toEqual([]);
    }
  });

  it("makes server-v<version> a prerelease that is never Latest, then uploads each file, SHA256SUMS last", () => {
    const { calls, exec } = recorder({ "gh release view": "fail", "git rev-parse HEAD": "abc123\n" });
    const dir = artifact("3.2.0");
    releaseServer({ root: repo("3.2.0", GITHUB), argv: ["--from", dir, "--upload"], exec, log: () => {} });
    expect(calls[2]).toEqual(["gh", "release", "create", "server-v3.2.0", "--repo", "31Carlton7/realm", "--target", "abc123", "--prerelease", "--latest=false", "--title", "Realm server 3.2.0", "--notes", expect.any(String)]);
    expect(calls[2]).not.toContain("--draft");
    expect(calls.slice(3)).toEqual(["realm-server-3.2.0-linux-x64.tar.gz", "realm-server-3.2.0-linux-arm64.tar.gz", "claude.json", "SHA256SUMS"].map((file) => ["gh", "release", "upload", "server-v3.2.0", join(dir, file), "--repo", "31Carlton7/realm"]));
  });

  it("uploads into a server-v<version> prerelease that is already there, and refuses a draft or a full release", () => {
    const { calls, exec } = recorder({ "gh release view": JSON.stringify({ isDraft: false, isPrerelease: true }) });
    releaseServer({ root: repo("3.2.0", GITHUB), argv: ["--from", artifact("3.2.0"), "--upload"], exec, log: () => {} });
    expect(calls.filter((c) => c[2] === "create")).toEqual([]);
    expect(calls.filter((c) => c[2] === "upload")).toHaveLength(4);
    for (const state of [{ isDraft: true, isPrerelease: true }, { isDraft: false, isPrerelease: false }]) {
      const refused = recorder({ "gh release view": JSON.stringify(state) });
      expect(() => releaseServer({ root: repo("3.2.0", GITHUB), argv: ["--from", artifact("3.2.0"), "--upload"], exec: refused.exec, log: () => {} })).toThrow(/nothing uploaded/);
      expect(refused.calls.filter((c) => c[2] === "upload" || c[2] === "create")).toEqual([]);
    }
  });

  it("downloads the CI artifact first when given --run", () => {
    const { calls, exec } = recorder();
    const dir = artifact("3.2.0");
    releaseServer({ root: repo("3.2.0", GITHUB), argv: ["--run", "123", "--from", dir], exec, log: () => {} });
    expect(calls).toEqual([["gh", "run", "download", "123", "--name", "realm-server-linux", "--dir", dir]]);
  });
});

describe("pnpm release:server --upload, with a fake gh on PATH", () => {
  const script = fileURLToPath(new URL("./release-server.mjs", import.meta.url));
  const root = fileURLToPath(new URL("..", import.meta.url));
  const version = JSON.parse(readFileSync(join(root, "apps", "desktop", "package.json"), "utf8")).version as string;

  /** Runs the real script with a gh that logs each call and answers `release view` with `view` (a missing release when absent). */
  function run(dir: string, view?: string) {
    const bin = tempDir("realm-fake-gh-");
    const log = join(bin, "calls");
    writeFileSync(join(bin, "gh"), `#!/bin/sh\necho "$*" >> "${log}"\nif [ "$1 $2" = "release view" ]; then ${view ? `echo '${view}'` : "echo 'release not found' >&2; exit 1"}; fi\n`);
    chmodSync(join(bin, "gh"), 0o755);
    writeFileSync(log, "");
    const r = spawnSync(process.execPath, [script, "--from", dir, "--upload"], { cwd: root, encoding: "utf8", env: { ...process.env, PATH: `${bin}:${process.env.PATH}` } });
    return { status: r.status, stderr: r.stderr, calls: readFileSync(log, "utf8").split("\n").filter(Boolean) };
  }

  it("creates the prerelease, not a draft, and uploads both tarballs and claude.json before SHA256SUMS", () => {
    const dir = artifact(version);
    const { status, stderr, calls } = run(dir);
    expect(status, stderr).toBe(0);
    const tag = `server-v${version}`;
    expect(calls[0]).toBe(`release view ${tag} --repo 31Carlton7/realm --json isDraft,isPrerelease`);
    expect(calls[1]).toMatch(new RegExp(`^release create ${tag.replace(/\./g, "\\.")} --repo 31Carlton7/realm --target [0-9a-f]{40} --prerelease --latest=false `));
    expect(calls[1]).not.toContain("--draft");
    expect(calls.slice(2).map((c) => c.split(" ")[3]?.split("/").pop())).toEqual([`realm-server-${version}-linux-x64.tar.gz`, `realm-server-${version}-linux-arm64.tar.gz`, "claude.json", "SHA256SUMS"]);
  });

  it("calls gh for nothing when a tarball does not match SHA256SUMS, or the artifact is another version's", () => {
    for (const dir of [artifact(version, (d) => writeFileSync(join(d, `realm-server-${version}-linux-x64.tar.gz`), "tampered")), artifact("0.0.1")]) {
      const { status, stderr, calls } = run(dir);
      expect(status).toBe(1);
      expect(stderr).toMatch(/SHA256SUMS/);
      expect(calls).toEqual([]);
    }
  });

  it("uploads nothing into a draft server-v release", () => {
    const { status, stderr, calls } = run(artifact(version), JSON.stringify({ isDraft: true, isPrerelease: true }));
    expect(status).toBe(1);
    expect(stderr).toContain("is a draft");
    expect(calls).toHaveLength(1);
  });
});

describe("requireServerHashes: the guard in front of pnpm dist", () => {
  it("passes the right artifact, and the define built from it holds both arches' hashes", () => {
    const dir = artifact("1.2.3");
    expect(() => requireServerHashes(dir, "1.2.3", {})).not.toThrow();
    const { sha256, claude: baked } = serverInstall(dir, "1.2.3");
    expect(Object.keys(sha256).sort()).toEqual(["realm-server-1.2.3-linux-arm64.tar.gz", "realm-server-1.2.3-linux-x64.tar.gz"]);
    expect(baked).toEqual(claude);
  });
  it("stops when the folder has no hashes at all", () => {
    expect(() => requireServerHashes(tempDir("realm-no-hashes-"), "1.2.3", {})).toThrow(/SHA256SUMS is missing/);
  });
  it("stops on an empty SHA256SUMS", () => {
    expect(() => requireServerHashes(artifact("1.2.3", (dir) => writeFileSync(join(dir, "SHA256SUMS"), "")), "1.2.3", {})).toThrow(/is empty/);
  });
  it("stops on hashes for another version", () => {
    expect(() => requireServerHashes(artifact("1.2.2"), "1.2.3", {})).toThrow(/another version than 1.2.3/);
  });
  it("stops on a hash that is not 64 hex characters", () => {
    const short = artifact("1.2.3", (dir) => writeFileSync(join(dir, "SHA256SUMS"), `abc123  realm-server-1.2.3-linux-x64.tar.gz\n${"a".repeat(64)}  realm-server-1.2.3-linux-arm64.tar.gz\n`));
    expect(() => requireServerHashes(short, "1.2.3", {})).toThrow(/not a 64-character hash/);
  });
  it("stops on an empty claude.json", () => {
    const empty = artifact("1.2.3", (dir) => writeFileSync(join(dir, "claude.json"), "{}"));
    expect(() => requireServerHashes(empty, "1.2.3", {})).toThrow(/claude\.json is empty/);
  });
  it("stops when one arch is missing from SHA256SUMS or from claude.json", () => {
    const x64Only = artifact("1.2.3", (dir) => writeFileSync(join(dir, "SHA256SUMS"), `${"a".repeat(64)}  realm-server-1.2.3-linux-x64.tar.gz\n`));
    expect(() => requireServerHashes(x64Only, "1.2.3", {})).toThrow(/no arm64 tarball/);
    const noClaude = artifact("1.2.3", (dir) => writeFileSync(join(dir, "claude.json"), JSON.stringify({ "linux-x64": claude["linux-x64"] })));
    expect(() => requireServerHashes(noClaude, "1.2.3", {})).toThrow(/no linux-arm64/);
  });
  it("the dev override skips the check, and only the exact value 1 does", () => {
    const empty = tempDir("realm-no-hashes-");
    expect(() => requireServerHashes(empty, "1.2.3", { REALM_DIST_WITHOUT_SERVER_HASHES: "1" })).not.toThrow();
    expect(() => requireServerHashes(empty, "1.2.3", { REALM_DIST_WITHOUT_SERVER_HASHES: "0" })).toThrow();
  });
  it("is what pnpm dist runs first, and the release script never sets the override", () => {
    const root = fileURLToPath(new URL("..", import.meta.url));
    expect(JSON.parse(readFileSync(join(root, "package.json"), "utf8")).scripts.dist).toMatch(/^node scripts\/check-server-hashes\.mjs && pnpm build/);
    expect(readFileSync(join(root, "scripts", "release.mjs"), "utf8")).not.toContain("REALM_DIST_WITHOUT_SERVER_HASHES");
  });
});
