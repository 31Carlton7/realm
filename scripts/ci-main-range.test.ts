import { execFile, execFileSync } from "node:child_process";
import { readFileSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import { describe, expect, it } from "vitest";
import { tempDir } from "@realm/test-utils";
import { lastFinished, rangeSummary } from "./ci-main-range.mjs";

const build = (run_number: number, conclusion: string, head_sha = "") => ({ run_number, conclusion, head_sha, html_url: `https://example.test/runs/${run_number}` });

describe("lastFinished", () => {
  it("takes the newest build that passed or failed, and passes over cancelled ones", () => {
    expect(lastFinished([build(3, "success"), build(7, "failure"), build(8, "cancelled")], 9)?.run_number).toBe(7);
  });

  it("looks only at builds before this one, so running an old build again lists what it listed the first time", () => {
    expect(lastFinished([build(3, "success"), build(5, "success"), build(9, "success")], 5)?.run_number).toBe(3);
  });

  it("finds none when no build has finished", () => {
    expect(lastFinished([build(8, "cancelled")], 9)).toBeUndefined();
  });
});

describe("rangeSummary", () => {
  it("says when the last build failed, since this one can fail for the same reason", () => {
    expect(rangeSummary(build(7, "failure"), ["abc one"])).toContain("may be older than these commits");
    expect(rangeSummary(build(7, "success"), ["abc one"])).not.toContain("may be older");
  });

  it("counts every commit but lists at most twenty", () => {
    const text = rangeSummary(build(7, "success"), Array.from({ length: 25 }, (_, i) => `c${i} change`));
    expect(text).toContain("**25 commits**");
    expect(text).toContain("c19 change\nand 5 more");
    expect(text).not.toContain("c20 change");
  });
});

describe("the script", () => {
  const script = join(dirname(fileURLToPath(import.meta.url)), "ci-main-range.mjs");
  const git = (cwd: string, ...args: string[]) =>
    execFileSync("git", ["-c", "user.email=t@t", "-c", "user.name=t", "-c", "commit.gpgsign=false", ...args], { cwd, encoding: "utf8" }).trim();

  it("lists the commits whose own builds were skipped", async () => {
    const root = tempDir("realm-ci-main-range-");
    git(root, "init", "-q", "-b", "main");
    const shas = ["built", "skipped", "newest"].map((subject) => {
      git(root, "commit", "-q", "--allow-empty", "-m", subject);
      return git(root, "rev-parse", "HEAD");
    });
    // As GitHub does: each status is asked for on its own, and this run is in neither list.
    const api = createServer((req, res) => {
      const passed = req.url?.includes("status=success");
      res.end(JSON.stringify({ workflow_runs: passed ? [build(4, "success", shas[0])] : [build(2, "failure", "0".repeat(40))] }));
    }).listen(0, "127.0.0.1");
    await new Promise((resolve) => api.once("listening", resolve));
    const out = join(tempDir("realm-ci-main-range-out-"), "summary");
    writeFileSync(out, "");
    try {
      await promisify(execFile)(process.execPath, [script], {
        cwd: root,
        env: {
          ...process.env, GITHUB_API_URL: `http://127.0.0.1:${(api.address() as AddressInfo).port}`, GITHUB_REPOSITORY: "o/r",
          GITHUB_RUN_NUMBER: "6", GITHUB_SHA: shas[2]!, GITHUB_STEP_SUMMARY: out,
        },
      });
    } finally {
      api.close();
    }
    const text = readFileSync(out, "utf8");
    expect(text).toContain("**2 commits**");
    expect(text).toContain("[#4](https://example.test/runs/4)");
    expect(text).toMatch(/\w+ newest\n\w+ skipped\n/);
    expect(text).not.toContain(" built");
  });
});
