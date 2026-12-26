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
      if (answer === "fail") throw Object.assign(new Error("Command failed"), { stderr: "release not found\n" });
      if (answer === "signed out") throw Object.assign(new Error("Command failed"), { stderr: "HTTP 401: Bad credentials (https://api.github.com/repos/31Carlton7/realm/releases/tags/server-v3.2.0)\nTry authenticating with:  gh auth login -h github.com\n" });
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

  it("skips the files already there with the same SHA-256, and refuses one that differs, is unchecked, or never finished", () => {
    const dir = artifact("3.2.0");
    const asset = (file: string, over: object = {}) => ({ name: file, state: "uploaded", digest: `sha256:${createHash("sha256").update(readFileSync(join(dir, file))).digest("hex")}`, ...over });
    const view = (assets: object[]) => ({ "gh release view": JSON.stringify({ isDraft: false, isPrerelease: true, assets }) });
    const x64 = "realm-server-3.2.0-linux-x64.tar.gz";
    const { calls, exec } = recorder(view([asset(x64)]));
    releaseServer({ root: repo("3.2.0", GITHUB), argv: ["--from", dir, "--upload"], exec, log: () => {} });
    expect(calls.filter((c) => c[2] === "upload").map((c) => c[4])).toEqual(["realm-server-3.2.0-linux-arm64.tar.gz", "claude.json", "SHA256SUMS"].map((file) => join(dir, file)));
    for (const [bad, why] of [[{ digest: `sha256:${"0".repeat(64)}` }, /already has realm-server-3\.2\.0-linux-x64\.tar\.gz, but it is sha256:0+, the local file is sha256:/], [{ digest: undefined }, /gives no SHA-256/], [{ state: "starter" }, /never finished \(state starter\)/]] as const) {
      const refused = recorder(view([asset("claude.json"), asset(x64, bad)]));
      expect(() => releaseServer({ root: repo("3.2.0", GITHUB), argv: ["--from", dir, "--upload"], exec: refused.exec, log: () => {} })).toThrow(why);
      expect(refused.calls.filter((c) => c[2] === "upload")).toEqual([]);
    }
  });

  it("stops on a gh failure that is not a missing release, with gh's message, before creating anything", () => {
    const { calls, exec } = recorder({ "gh release view": "signed out" });
    expect(() => releaseServer({ root: repo("3.2.0", GITHUB), argv: ["--from", artifact("3.2.0"), "--upload"], exec, log: () => {} })).toThrow(/release view server-v3\.2\.0 .* failed: HTTP 401: Bad credentials/);
    expect(calls.map((c) => c[2])).toEqual(["view"]);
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

  type Asset = { name: string; state: string; digest?: string };
  type Gh = { release?: { isDraft: boolean; isPrerelease: boolean; assets: Asset[] }; signedOut?: boolean; failUpload?: { name: string; leave?: string } };

  /** A gh that logs each call and keeps the release in a state file: `release view` answers from it the way gh
   *  2.97.0 does, `create` and `upload` change it. `failUpload` makes the upload of that file fail once, leaving
   *  an asset in state `leave` when given. `signedOut` answers every call the way gh does with a bad token. */
  function fakeGh(state: Gh = {}) {
    const bin = tempDir("realm-fake-gh-");
    const file = join(bin, "state.json");
    writeFileSync(file, JSON.stringify({ ...state, calls: [] }));
    writeFileSync(join(bin, "gh"), `#!${process.execPath}
const fs = require("node:fs"), crypto = require("node:crypto"), path = require("node:path");
const file = ${JSON.stringify(file)};
const state = JSON.parse(fs.readFileSync(file, "utf8"));
const args = process.argv.slice(2);
state.calls.push(args.join(" "));
const fail = (message) => { fs.writeFileSync(file, JSON.stringify(state)); process.stderr.write(message + "\\n"); process.exit(1); };
if (state.signedOut) fail("HTTP 401: Bad credentials (https://api.github.com/repos/31Carlton7/realm/releases/tags/" + args[2] + ")\\nTry authenticating with:  gh auth login -h github.com");
if (args[1] === "view") {
  if (!state.release) fail("release not found");
  process.stdout.write(JSON.stringify(state.release));
} else if (args[1] === "create") {
  state.release = { isDraft: false, isPrerelease: true, assets: [] };
} else if (args[1] === "upload") {
  const name = path.basename(args[3]);
  if (state.release.assets.some((a) => a.name === name)) fail("HTTP 422: Validation Failed: asset already exists");
  if (state.failUpload?.name === name) {
    if (state.failUpload.leave) state.release.assets.push({ name, state: state.failUpload.leave, digest: null });
    delete state.failUpload;
    fail("upload failed: connection reset");
  }
  state.release.assets.push({ name, state: "uploaded", digest: "sha256:" + crypto.createHash("sha256").update(fs.readFileSync(args[3])).digest("hex") });
}
fs.writeFileSync(file, JSON.stringify(state));
`);
    chmodSync(join(bin, "gh"), 0o755);
    const read = () => JSON.parse(readFileSync(file, "utf8")) as Gh & { calls: string[] };
    return { bin, read, calls: () => read().calls };
  }

  /** Runs the real script with `gh` first on PATH. */
  function runWith(gh: { bin: string }, dir: string) {
    const r = spawnSync(process.execPath, [script, "--from", dir, "--upload"], { cwd: root, encoding: "utf8", env: { ...process.env, PATH: `${gh.bin}:${process.env.PATH}` } });
    return { status: r.status, stderr: r.stderr };
  }

  function run(dir: string, state?: Gh) {
    const gh = fakeGh(state);
    return { ...runWith(gh, dir), calls: gh.calls() };
  }

  const tag = `server-v${version}`;
  const arm64 = `realm-server-${version}-linux-arm64.tar.gz`;
  const files = [`realm-server-${version}-linux-x64.tar.gz`, arm64, "claude.json", "SHA256SUMS"];
  const uploaded = (calls: string[]) => calls.filter((c) => c.startsWith("release upload ")).map((c) => c.split(" ")[3]?.split("/").pop());

  it("creates the prerelease, not a draft, and uploads both tarballs and claude.json before SHA256SUMS", () => {
    const dir = artifact(version);
    const { status, stderr, calls } = run(dir);
    expect(status, stderr).toBe(0);
    expect(calls[0]).toBe(`release view ${tag} --repo 31Carlton7/realm --json isDraft,isPrerelease,assets`);
    expect(calls[1]).toMatch(new RegExp(`^release create ${tag.replace(/\./g, "\\.")} --repo 31Carlton7/realm --target [0-9a-f]{40} --prerelease --latest=false `));
    expect(calls[1]).not.toContain("--draft");
    expect(uploaded(calls.slice(2))).toEqual(files);
  });

  it("finishes an upload that stopped part way when run again, uploading only what is missing, SHA256SUMS last", () => {
    const dir = artifact(version);
    const gh = fakeGh({ failUpload: { name: "claude.json" } });
    expect(runWith(gh, dir).status).toBe(1);
    expect(gh.read().release?.assets.map((a) => a.name)).toEqual(files.slice(0, 2));
    const before = gh.calls().length;
    const again = runWith(gh, dir);
    expect(again.status, again.stderr).toBe(0);
    const rerun = gh.calls().slice(before);
    expect(rerun.filter((c) => c.startsWith("release create"))).toEqual([]);
    expect(uploaded(rerun)).toEqual(["claude.json", "SHA256SUMS"]);
    expect(gh.read().release?.assets.map((a) => a.name)).toEqual(files);
    expect(gh.calls().join("\n")).not.toContain("--clobber");
  });

  it("refuses, naming the file, an asset that differs from the local one or never finished uploading", () => {
    const dir = artifact(version);
    const other = { name: arm64, state: "uploaded", digest: `sha256:${"0".repeat(64)}` };
    const differs = run(dir, { release: { isDraft: false, isPrerelease: true, assets: [other] } });
    expect(differs.status).toBe(1);
    expect(differs.stderr).toContain(`${tag} already has ${arm64}, but it is sha256:${"0".repeat(64)}`);
    expect(uploaded(differs.calls)).toEqual([]);
    const gh = fakeGh({ failUpload: { name: arm64, leave: "starter" } });
    expect(runWith(gh, dir).status).toBe(1);
    const again = runWith(gh, dir);
    expect(again.status).toBe(1);
    expect(again.stderr).toContain(`${tag} already has ${arm64}, but its upload never finished (state starter)`);
    expect(uploaded(gh.calls())).toEqual(files.slice(0, 2));
  });

  it("stops with gh's message, before creating a release, when gh is signed out", () => {
    const { status, stderr, calls } = run(artifact(version), { signedOut: true });
    expect(status).toBe(1);
    expect(stderr).toContain("HTTP 401: Bad credentials");
    expect(calls).toEqual([`release view ${tag} --repo 31Carlton7/realm --json isDraft,isPrerelease,assets`]);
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
    const { status, stderr, calls } = run(artifact(version), { release: { isDraft: true, isPrerelease: true, assets: [] } });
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
