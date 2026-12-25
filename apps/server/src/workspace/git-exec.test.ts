import { describe, expect, it } from "vitest";
import { execFileSync } from "node:child_process";
import { homedir } from "node:os";
import { join } from "node:path";
import { tempDir } from "@realm/test-utils";
import { gitOnce, halfMadeWorktree } from "../test-utils";
import { HALF_MADE_WORKTREE_WAITS_MS, gitCapture, retryHalfMadeWorktree, type GitResult, type GitRun } from "./git-exec";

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
  const git = (cwd: string, ...args: string[]) => execFileSync("git", args, { cwd, encoding: "utf8" });
  function makeRepo(): string {
    const dir = tempDir("realm-git-exec-repo-");
    execFileSync("git", ["init", "-q", "-b", "main", dir]);
    execFileSync("git", ["-c", "user.email=t@example.com", "-c", "user.name=t", "commit", "-q", "--allow-empty", "-m", "init"], { cwd: dir });
    return dir;
  }
  /** Real git, keeping each answer, with the half-made worktree finished after the first try. */
  function finishedAfterOneTry(finish: () => void): { run: GitRun; results: GitResult[] } {
    const results: GitResult[] = [];
    const run: GitRun = async (cwd, args) => {
      const r = await gitOnce(cwd, args);
      results.push(r);
      finish();
      return r;
    };
    return { run, results };
  }
  /** A git that gives `answers` in turn and then succeeds. */
  function scripted(...answers: GitResult[]): { run: GitRun; tries: () => number } {
    let tries = 0;
    return { run: async () => answers[tries++] ?? { code: 0, stdout: "done", stderr: "" }, tries: () => tries };
  }
  const halfMade: GitResult = { code: 128, stdout: "", stderr: "fatal: failed to read .git/worktrees/w/commondir: Undefined error: 0\n" };

  it("runs git again until the other worktree is finished", async () => {
    const fake = scripted(halfMade, halfMade);
    expect(await retryHalfMadeWorktree(fake.run)("/", ["worktree", "list"])).toMatchObject({ code: 0, stdout: "done" });
    expect(fake.tries()).toBe(3);
  });

  it("gives up with git's own words when the worktree stays half made", async () => {
    const fake = scripted(...HALF_MADE_WORKTREE_WAITS_MS.map(() => halfMade), halfMade);
    expect(await retryHalfMadeWorktree(fake.run)("/", ["worktree", "list"])).toEqual(halfMade);
    expect(fake.tries()).toBe(HALF_MADE_WORKTREE_WAITS_MS.length + 1);
  });

  // Each of these lists the worktrees first. The git this runs decides whether that dies on the half-made
  // one, so either answer passes; a refusal must be the one the retry knows, and the command must get done.
  const hasBranch = (repo: string, branch: string) => git(repo, "branch", "--list", branch).trim() !== "";
  for (const [args, done] of [
    // The finished worktree is gone, so the answer is the main worktree alone.
    [["worktree", "list"], (_repo: string, r: GitResult) => r.stdout.trim().split("\n").length === 1],
    [["fetch", "-q", ".", "HEAD:refs/heads/fetched"], (repo: string) => hasBranch(repo, "fetched")],
    [["branch", "-m", "main", "trunk"], (repo: string) => hasBranch(repo, "trunk") && !hasBranch(repo, "main")],
  ] as const) {
    it(`gets \`git ${args.slice(0, 2).join(" ")}\` done while another program's worktree is half made`, async () => {
      const repo = makeRepo();
      const { run, results } = finishedAfterOneTry(halfMadeWorktree(repo));
      const r = await retryHalfMadeWorktree(run)(repo, [...args]);
      expect(r).toMatchObject({ code: 0 });
      for (const refused of results.slice(0, -1)) expect(refused.stderr).toMatch(/failed to read .*worktrees\/half-made\/commondir/);
      expect(done(repo, r)).toBe(true);
    });
  }

  it("does not run any other failure again", async () => {
    const repo = makeRepo();
    const { run, results } = finishedAfterOneTry(() => {});
    expect((await retryHalfMadeWorktree(run)(repo, ["branch", "-d", "no-such-branch"])).code).not.toBe(0);
    expect(results).toHaveLength(1);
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
