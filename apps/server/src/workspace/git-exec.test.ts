import { describe, expect, it } from "vitest";
import { execFileSync } from "node:child_process";
import { homedir } from "node:os";
import { join } from "node:path";
import { tempDir } from "@realm/test-utils";
import { gitOnce, halfMadeWorktree } from "../test-utils";
import { HALF_MADE_WORKTREE_WAITS_MS, gitCapture, retryHalfMadeWorktree, type GitRun } from "./git-exec";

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

describe("retryHalfMadeWorktree", () => {
  function makeRepo(): string {
    const dir = tempDir("realm-git-exec-repo-");
    execFileSync("git", ["init", "-q", "-b", "main", dir]);
    execFileSync("git", ["-c", "user.email=t@example.com", "-c", "user.name=t", "commit", "-q", "--allow-empty", "-m", "init"], { cwd: dir });
    return dir;
  }
  /** Real git, counting its exit codes, with the half-made worktree finished after the first try. */
  function finishedAfterOneTry(finish: () => void): { run: GitRun; codes: number[] } {
    const codes: number[] = [];
    const run: GitRun = async (cwd, args) => {
      const r = await gitOnce(cwd, args);
      codes.push(r.code);
      finish();
      return r;
    };
    return { run, codes };
  }

  for (const args of [["worktree", "list"], ["fetch", "-q", ".", "HEAD:refs/heads/fetched"], ["branch", "-m", "main", "trunk"]]) {
    it(`runs \`git ${args.slice(0, 2).join(" ")}\` again once the other worktree is finished`, async () => {
      const repo = makeRepo();
      const { run, codes } = finishedAfterOneTry(halfMadeWorktree(repo));
      const r = await retryHalfMadeWorktree(run)(repo, args);
      expect(codes).toEqual([128, 0]);
      expect(r).toMatchObject({ code: 0 });
    });
  }

  it("gives up with git's own words when the worktree stays half made", async () => {
    const repo = makeRepo();
    halfMadeWorktree(repo);
    const { run, codes } = finishedAfterOneTry(() => {});
    const r = await retryHalfMadeWorktree(run)(repo, ["worktree", "list"]);
    expect(codes).toHaveLength(HALF_MADE_WORKTREE_WAITS_MS.length + 1);
    expect(r.stderr).toMatch(/failed to read .*worktrees\/half-made\/commondir/);
  });

  it("does not run any other failure again", async () => {
    const repo = makeRepo();
    const { run, codes } = finishedAfterOneTry(() => {});
    expect((await retryHalfMadeWorktree(run)(repo, ["branch", "-d", "no-such-branch"])).code).not.toBe(0);
    expect(codes).toHaveLength(1);
  });

  it("knows the message whether the file is empty, gone, or read by a remote", async () => {
    for (const stderr of [
      "fatal: failed to read .git/worktrees/w/commondir: Undefined error: 0\n",
      "fatal: failed to read /r/.git/worktrees/w-2/commondir: No such file or directory\n",
      "remote: fatal: failed to read worktrees/w/commondir: Undefined error: 0\n",
    ]) {
      let tries = 0;
      const r = await retryHalfMadeWorktree(async () => (++tries === 1 ? { code: 128, stdout: "", stderr } : { code: 0, stdout: "ok", stderr: "" }))("/", []);
      expect(r.stdout, stderr).toBe("ok");
    }
  });
});
