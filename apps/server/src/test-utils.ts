import { execFile } from "node:child_process";
import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { GitRun } from "./workspace/git-exec";

/**
 * Poll `predicate` until it returns true; rejects after `timeout` ms.
 *
 * The predicate is AWAITED. It used not to be, and an async one — `async () => (await rpc(…)) === x`
 * — returned a promise, which is truthy, so the loop exited on the first tick and the test asserted
 * against a state nothing had waited for. A silently-passing wait is worse than no wait.
 */
export async function waitFor(
  predicate: () => boolean | Promise<boolean>,
  { timeout = 5000, interval = 20 }: { timeout?: number; interval?: number } = {},
): Promise<void> {
  const start = Date.now();
  while (!await predicate()) {
    if (Date.now() - start > timeout) throw new Error(`waitFor: condition not met within ${timeout}ms`);
    await new Promise((r) => setTimeout(r, interval));
  }
}

/** One run of git. Unlike `gitCapture`, it never tries a second time. */
export const gitOnce: GitRun = (cwd, args) =>
  new Promise((resolve) => {
    execFile("git", args, { cwd, encoding: "utf8" }, (e, stdout, stderr) =>
      resolve({ code: e ? (typeof e.code === "number" ? e.code : 1) : 0, stdout, stderr }));
  });

/** What another program's `git worktree add` leaves in `repo` for a moment: the worktree's entry in
 *  `.git/worktrees` with its gitdir written and its commondir still empty. Returns what finishes it.
 *
 *  git locks the entry before writing anything else in it, and so does this. Unlocked, it is prunable
 *  at once (its gitdir names no folder), and from git 2.54 the auto maintenance a commit starts in the
 *  background prunes it, so git sometimes never sees it. */
export function halfMadeWorktree(repo: string): () => void {
  const entry = join(repo, ".git", "worktrees", "half-made");
  mkdirSync(entry, { recursive: true });
  writeFileSync(join(entry, "locked"), "initializing");
  writeFileSync(join(entry, "gitdir"), `${join(repo, "..", "half-made", ".git")}\n`);
  writeFileSync(join(entry, "commondir"), "");
  return () => rmSync(entry, { recursive: true, force: true });
}
