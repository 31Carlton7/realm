import { describe, expect, it, vi } from "vitest";
import { execFileSync } from "node:child_process";
import { rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { tempDir } from "@realm/test-utils";
import { gitCapture, type GitRun } from "./git-exec";
import { RemoteRefresh, mainBranch, workBase } from "./main-branch";
import { WorktreeService } from "./worktrees";

/** Real repositories: which commit work starts at is git's answer, and a fake git would only repeat ours. */
function git(cwd: string, ...args: string[]): string {
  return execFileSync("git", ["-c", "user.email=t@example.com", "-c", "user.name=t", "-c", "commit.gpgsign=false", ...args], { cwd, encoding: "utf8", stdio: "pipe" }).trim();
}
function commit(cwd: string, file: string): string {
  writeFileSync(join(cwd, file), `${file}\n`);
  git(cwd, "add", "."); git(cwd, "commit", "-m", file);
  return git(cwd, "rev-parse", "HEAD");
}
function repo(): string {
  const dir = tempDir("realm-mb-");
  git(dir, "init", "-b", "main");
  commit(dir, "a.txt");
  return dir;
}
/** A clone at the remote's first commit, `behind` commits short of its main. */
function clone(behind = 0): { remote: string; dir: string; start: string } {
  const remote = repo();
  const dir = tempDir("realm-mb-clone-");
  git(dir, "clone", "-q", remote, ".");
  const start = git(dir, "rev-parse", "HEAD");
  for (let i = 0; i < behind; i++) commit(remote, `theirs${i}.txt`);
  return { remote, dir, start };
}
const changed = async (dir: string, start: string) =>
  git(dir, "diff", "--name-only", await workBase(gitCapture, dir, start)).split("\n").filter(Boolean);

describe("workBase", () => {
  it("keeps the start while nothing of main has come in, so a branch's earlier commits are not the child's", async () => {
    const { dir } = clone();
    git(dir, "checkout", "-qb", "feature");
    const start = commit(dir, "leads.txt");
    commit(dir, "mine.txt");
    expect(await changed(dir, start)).toEqual(["mine.txt"]);
  });

  it("uses the fork from main once the child moves to a newer main, attached or detached", async () => {
    const { dir, start } = clone(3);
    git(dir, "fetch", "-q");
    git(dir, "checkout", "-q", "--detach", "origin/main");
    expect(await changed(dir, start)).toEqual([]);
    commit(dir, "mine.txt");
    expect(await changed(dir, start)).toEqual(["mine.txt"]);
  });

  it("leaves main's files out when the child merges a newer main", async () => {
    const { dir, start } = clone(3);
    commit(dir, "mine.txt");
    git(dir, "fetch", "-q"); git(dir, "merge", "-q", "--no-edit", "origin/main");
    expect(await changed(dir, start)).toEqual(["mine.txt"]);
  });

  it("still names the child's files when its commits have already landed on main", async () => {
    // THE MUTANT: the merge base taken as it is, which by then is HEAD: "none".
    for (const how of ["fast-forward", "merge commit"]) {
      const { remote, dir, start } = clone(2);
      git(dir, "fetch", "-q"); git(dir, "checkout", "-qB", "work", "origin/main");
      commit(dir, "one.txt"); commit(dir, "two.txt");
      if (how === "fast-forward") {
        git(remote, "checkout", "-q", "--detach");
        git(dir, "push", "-q", "origin", "HEAD:main");
      } else {
        git(dir, "push", "-q", "origin", "work");
        git(remote, "merge", "-q", "--no-ff", "--no-edit", "work");
      }
      git(dir, "fetch", "-q");
      expect(await changed(dir, start), how).toEqual(["one.txt", "two.txt"]);
    }
  });

  it("counts a rebase onto a newer main as the child's commits, not main's", async () => {
    const { remote, dir, start } = clone(2);
    commit(dir, "mine.txt");
    git(dir, "fetch", "-q"); git(dir, "rebase", "-q", "origin/main");
    expect(await changed(dir, start)).toEqual(["mine.txt"]);
    git(remote, "checkout", "-q", "--detach");
    git(dir, "push", "-q", "origin", "HEAD:main");
    expect(await changed(dir, start)).toEqual(["mine.txt"]);
  });

  it("works with no remote, with no main at all, and in a shallow clone", async () => {
    const local = repo();
    const start = git(local, "rev-parse", "HEAD");
    git(local, "checkout", "-qb", "work");
    commit(local, "mine.txt");
    expect(await changed(local, start)).toEqual(["mine.txt"]);
    git(local, "branch", "-qm", "main", "trunk");
    expect(await mainBranch(gitCapture, local)).toBeNull();
    expect(await changed(local, start)).toEqual(["mine.txt"]);

    const { remote } = clone(2);
    const shallow = tempDir("realm-mb-shallow-");
    git(shallow, "clone", "-q", "--depth", "1", `file://${remote}`, ".");
    const cut = git(shallow, "rev-parse", "HEAD");
    commit(remote, "later.txt"); commit(remote, "later2.txt");
    git(shallow, "fetch", "-q", "--depth", "1", "origin", "main"); git(shallow, "checkout", "-q", "--detach", "origin/main");
    commit(shallow, "mine.txt");
    expect(await changed(shallow, cut)).toEqual(["mine.txt"]);
  });
});

describe("mainBranch", () => {
  it("follows origin/HEAD, and passes over one that names a branch the remote no longer has", async () => {
    const { dir } = clone();
    git(dir, "update-ref", "refs/remotes/origin/dev", "HEAD");
    git(dir, "symbolic-ref", "refs/remotes/origin/HEAD", "refs/remotes/origin/dev");
    expect((await mainBranch(gitCapture, dir))?.name).toBe("origin/dev");
    git(dir, "symbolic-ref", "refs/remotes/origin/HEAD", "refs/remotes/origin/gone");
    expect((await mainBranch(gitCapture, dir))?.name).toBe("origin/main");
  });
});

describe("RemoteRefresh", () => {
  const counting = () => {
    const fetches: string[][] = [];
    const run: GitRun = (cwd, args, opts) => { if (args.includes("fetch")) fetches.push(args); return gitCapture(cwd, args, opts); };
    return { fetches, run };
  };

  it("shares one fetch between starts made together, asks again after a minute, and leaves FETCH_HEAD alone", async () => {
    const { dir, remote } = clone(1);
    const { fetches, run } = counting();
    const r = new RemoteRefresh(run);
    expect(await Promise.all([r.refresh(dir, "main"), r.refresh(dir, "main"), r.refresh(dir, "main")])).toEqual([true, true, true]);
    expect(fetches).toHaveLength(1);
    expect(git(dir, "rev-parse", "origin/main")).toBe(git(remote, "rev-parse", "main"));
    expect(() => git(dir, "rev-parse", "--verify", "FETCH_HEAD")).toThrow();
    const now = vi.spyOn(Date, "now").mockReturnValue(Date.now() + 61_000);
    await r.refresh(dir, "main");
    now.mockRestore();
    expect(fetches).toHaveLength(2);
  });

  it("answers false when the remote is gone or git is killed at the timeout, and does not ask twice", async () => {
    const { dir, remote } = clone();
    rmSync(remote, { recursive: true });
    const { fetches, run } = counting();
    const r = new RemoteRefresh(run);
    expect(await r.refresh(dir, "main")).toBe(false);
    expect(await r.refresh(dir, "main")).toBe(false);
    expect(fetches).toHaveLength(1);
    const killed = new RemoteRefresh((cwd, args, opts) => args.includes("fetch") ? Promise.reject(new Error("killed")) : gitCapture(cwd, args, opts));
    expect(await killed.refresh(dir, "main")).toBe(false);
  });
});

describe("WorktreeService.startPoint", () => {
  const svc = () => new WorktreeService(tempDir("realm-mb-home-"));

  it("is the freshly fetched main for a folder with no commits of its own", async () => {
    const { remote, dir } = clone(3);
    expect(await svc().startPoint(dir, null)).toEqual({ sha: git(remote, "rev-parse", "main"), from: "main", ref: "origin/main", main: "origin/main", ahead: 0, behind: 3, stale: false });
  });

  it("is the folder's own HEAD when it has commits main lacks", async () => {
    // THE MUTANT: main whatever the folder holds — the lead's commits left behind.
    const { dir } = clone(3);
    git(dir, "checkout", "-qb", "feature");
    const sha = commit(dir, "leads.txt");
    expect(await svc().startPoint(dir, null)).toEqual({ sha, from: "folder", ref: "feature", main: "origin/main", ahead: 1, behind: 3, stale: false });
  });

  it("is the folder's HEAD with no remote, and the main on hand when the remote is gone", async () => {
    const alone = repo();
    expect(await svc().startPoint(alone, null)).toMatchObject({ sha: git(alone, "rev-parse", "HEAD"), from: "folder", ref: "main", main: null, stale: false });
    const { remote, dir, start } = clone(3);
    rmSync(remote, { recursive: true });
    expect(await svc().startPoint(dir, null)).toMatchObject({ sha: start, from: "main", stale: true });
  });

  it("finds a base by tag, by commit, and as a branch only the remote has", async () => {
    const { remote, dir, start } = clone(2);
    git(dir, "tag", "v1");
    git(remote, "branch", "only-there");
    const s = svc();
    expect(await s.startPoint(dir, "v1")).toMatchObject({ sha: start, from: "named", ref: "v1" });
    expect(await s.startPoint(dir, start.slice(0, 10))).toMatchObject({ sha: start, from: "named", ref: null });
    expect(await s.startPoint(dir, "only-there")).toMatchObject({ sha: git(remote, "rev-parse", "only-there"), ref: "origin/only-there", stale: false });
    expect(await s.startPoint(dir, "nowhere")).toBeNull();
    expect(await s.startPoint(dir, "--all")).toBeNull();
  });
});
