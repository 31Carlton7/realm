import { describe, expect, it } from "vitest";
import { execFileSync } from "node:child_process";
import { realpathSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { tempDir } from "@realm/test-utils";
import { gitCapture } from "./git-exec";

describe("gitCapture when git cannot be spawned", () => {
  it("says the folder is missing when cwd does not exist", async () => {
    const gone = join(tempDir("realm-git-exec-"), "gone");
    await expect(gitCapture(gone, ["status"])).rejects.toThrow(new Error(`This space's folder is missing: ${gone}`));
  });

  it("shows the home directory as ~ in the missing folder's path", async () => {
    const gone = join(homedir(), "realm-no-such-folder-1017", "project");
    await expect(gitCapture(gone, ["status"])).rejects.toThrow(new Error("This space's folder is missing: ~/realm-no-such-folder-1017/project"));
  });

  it("says git is not installed when cwd exists", async () => {
    const dir = tempDir("realm-git-exec-");
    await expect(gitCapture(dir, ["status"], { env: { PATH: dir } })).rejects.toThrow(new Error("git isn't installed or isn't on PATH"));
  });
});

describe("gitCapture when its timeout comes due after git has already answered", () => {
  // The Allow-always toast (a plain-folder space on a Mac deep in swap): git answers at once, the
  // server's event loop is stalled past the timeout, and an overdue timer runs before node reads the
  // exit. execFile's own timeout then killed git's pipes and reported `killed`, so the answer was lost.
  const stalled = async (cwd: string, args: string[]) => {
    const pending = gitCapture(cwd, args, { timeoutMs: 200 });
    const until = Date.now() + 1500;
    while (Date.now() < until) { /* the stall: git exits meanwhile, and the timer is overdue when the loop returns */ }
    return pending;
  };

  it("keeps git's refusal in a plain folder", async () => {
    const r = await stalled(tempDir("realm-git-exec-"), ["rev-parse", "--path-format=absolute", "--show-toplevel"]);
    expect(r.code).toBe(128);
    expect(r.stderr).toMatch(/not a git repository/);
  });

  it("keeps git's output in a repository", async () => {
    const repo = realpathSync(tempDir("realm-git-exec-"));
    execFileSync("git", ["init", "-q"], { cwd: repo });
    const r = await stalled(repo, ["rev-parse", "--path-format=absolute", "--show-toplevel"]);
    expect(r).toMatchObject({ code: 0, stdout: `${repo}\n` });
  });

  it("settles when something git started still holds its output open", async () => {
    // A hook's background job, or an ssh master: git is gone, but its pipes stay open for 5s.
    const started = Date.now();
    const r = await gitCapture(tempDir("realm-git-exec-"), ["-c", "alias.bg=!sleep 5 & echo hi", "bg"], { timeoutMs: 200 });
    expect(r).toMatchObject({ code: 0, stdout: "hi\n" });
    expect(Date.now() - started).toBeLessThan(4000);
  });

  it("times out a running git whose child holds its output open", async () => {
    const started = Date.now();
    await expect(gitCapture(tempDir("realm-git-exec-"), ["-c", "alias.hang=!sleep 5 & sleep 5", "hang"], { timeoutMs: 200 })).rejects.toThrow();
    expect(Date.now() - started).toBeLessThan(4000);
  });

  it("still times out a git that is still running", async () => {
    // hash-object --stdin waits for a stdin that execFile leaves open.
    await expect(gitCapture(tempDir("realm-git-exec-"), ["hash-object", "--stdin"], { timeoutMs: 200 })).rejects.toThrow();
  });
});
