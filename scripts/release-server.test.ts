import { createHash } from "node:crypto";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { tempDir } from "@realm/test-utils";
import { CACHE_CONTROL, parseArgs, planUpload, releaseServer } from "./release-server.mjs";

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
  it("is a dry run unless --upload, and an upload needs a gs:// bucket", () => {
    expect(parseArgs([])).toEqual({ run: null, from: null, upload: false, bucket: null });
    expect(parseArgs(["--run", "42", "--from", "/tmp/x"])).toMatchObject({ run: "42", from: "/tmp/x", upload: false });
    expect(() => parseArgs(["--upload"])).toThrow(/--bucket gs:/);
    expect(() => parseArgs(["--upload", "--bucket", "s3://b"])).toThrow(/--bucket gs:/);
    expect(() => parseArgs(["--run"])).toThrow(/needs a value/);
    expect(() => parseArgs(["--publish"])).toThrow(/unknown flag/);
  });
});

describe("planUpload", () => {
  it("puts both tarballs and claude.json under server/<version>/, and SHA256SUMS last", () => {
    const plan = planUpload(artifact("3.2.0"), "3.2.0", "https://downloads.invalid/realm");
    expect(plan.map((p: { key: string }) => p.key)).toEqual([
      "server/3.2.0/realm-server-3.2.0-linux-x64.tar.gz",
      "server/3.2.0/realm-server-3.2.0-linux-arm64.tar.gz",
      "server/3.2.0/claude.json",
      "server/3.2.0/SHA256SUMS",
    ]);
    expect(plan[0].url).toBe("https://downloads.invalid/realm/server/3.2.0/realm-server-3.2.0-linux-x64.tar.gz");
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
  it("prints the plan and runs nothing on a dry run", () => {
    const calls: string[][] = [];
    const lines: string[] = [];
    const out = releaseServer({ root: repo("3.2.0", "https://downloads.invalid/realm"), argv: ["--from", artifact("3.2.0")], exec: (cmd: string, args: string[]) => { calls.push([cmd, ...args]); return ""; }, log: (l: string) => lines.push(l) });
    expect(out.uploaded).toBe(false);
    expect(calls).toEqual([]);
    expect(lines.join("\n")).toContain("DRY RUN");
    expect(lines.join("\n")).toContain(`Cache-Control: ${CACHE_CONTROL}`);
    expect(lines.join("\n")).toContain("https://downloads.invalid/realm/server/3.2.0/SHA256SUMS");
  });

  it("uploads nothing while the base is a .invalid placeholder", () => {
    const calls: string[][] = [];
    expect(() => releaseServer({ root: repo("3.2.0", "https://downloads.invalid/realm"), argv: ["--from", artifact("3.2.0"), "--upload", "--bucket", "gs://b"], exec: (cmd: string, args: string[]) => { calls.push([cmd, ...args]); return ""; }, log: () => {} })).toThrow(/placeholder/);
    expect(calls).toEqual([]);
  });

  it("uploads each object with the cache header, SHA256SUMS last, once the base is real", () => {
    const calls: string[][] = [];
    const dir = artifact("3.2.0");
    releaseServer({ root: repo("3.2.0", "https://example.com/realm"), argv: ["--from", dir, "--upload", "--bucket", "gs://b"], exec: (cmd: string, args: string[]) => { calls.push([cmd, ...args]); return ""; }, log: () => {} });
    expect(calls).toHaveLength(4);
    expect(calls[0]).toEqual(["gcloud", "storage", "cp", "--cache-control=public, max-age=300", join(dir, "realm-server-3.2.0-linux-x64.tar.gz"), "gs://b/server/3.2.0/realm-server-3.2.0-linux-x64.tar.gz"]);
    expect(calls[3]?.at(-1)).toBe("gs://b/server/3.2.0/SHA256SUMS");
  });

  it("downloads the CI artifact first when given --run", () => {
    const calls: string[][] = [];
    const dir = artifact("3.2.0");
    releaseServer({ root: repo("3.2.0", "https://downloads.invalid/realm"), argv: ["--run", "123", "--from", dir], exec: (cmd: string, args: string[]) => { calls.push([cmd, ...args]); return ""; }, log: () => {} });
    expect(calls).toEqual([["gh", "run", "download", "123", "--name", "realm-server-linux", "--dir", dir]]);
  });
});
