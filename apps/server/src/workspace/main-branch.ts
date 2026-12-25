import type { GitRun } from "./git-exec";

/** A repository's main branch: `ref` is what git is asked about, `name` is how a person reads it. */
export type MainBranch = { ref: string; name: string; remote: boolean };

/** One git answer as a trimmed line, or null when git said no. */
async function line(git: GitRun, cwd: string, args: string[]): Promise<string | null> {
  const r = await git(cwd, args);
  return r.code === 0 ? r.stdout.trim() || null : null;
}

export const commitOf = (git: GitRun, cwd: string, rev: string): Promise<string | null> =>
  rev.startsWith("-") ? Promise.resolve(null) : line(git, cwd, ["rev-parse", "--verify", "--quiet", `${rev}^{commit}`]);

const contains = async (git: GitRun, cwd: string, older: string, newer: string): Promise<boolean> =>
  (await git(cwd, ["merge-base", "--is-ancestor", older, newer])).code === 0;

/**
 * The branch work is measured against: the remote's default (`origin/HEAD`, else `origin/main` or
 * `origin/master`), else a local `main` or `master`. Each is checked, because `origin/HEAD` keeps
 * naming the old branch after a remote renames its default.
 */
export async function mainBranch(git: GitRun, cwd: string): Promise<MainBranch | null> {
  const head = await line(git, cwd, ["symbolic-ref", "--quiet", "refs/remotes/origin/HEAD"]);
  const refs = [...(head ? [head] : []), "refs/remotes/origin/main", "refs/remotes/origin/master", "refs/heads/main", "refs/heads/master"];
  for (const ref of refs) {
    if (await commitOf(git, cwd, ref)) return { ref, name: ref.replace(/^refs\/(remotes|heads)\//, ""), remote: ref.startsWith("refs/remotes/") };
  }
  return null;
}

/**
 * The commit a worktree's own work starts at, for a list of what was changed there. `start` is where
 * HEAD was when the work began.
 *
 * `start` itself, while HEAD still builds on it and nothing of the main branch has come in since.
 * Otherwise where HEAD left the main branch, so a worktree that moved to a newer main, or merged it,
 * is not charged with everyone else's changes. With no common commit to be found (no main branch, or
 * a shallow clone cut above it) `start` is the only answer there is.
 */
export async function workBase(git: GitRun, cwd: string, start: string): Promise<string> {
  const main = await mainBranch(git, cwd);
  const left = main && await line(git, cwd, ["merge-base", "HEAD", main.ref]);
  if (!left || (await contains(git, cwd, start, "HEAD") && await contains(git, cwd, left, start))) return start;
  // HEAD is on the main branch: either it only moved there, or its commits have already landed.
  return left === await commitOf(git, cwd, "HEAD") ? beforeOwnCommits(git, cwd, left) : left;
}

/** What git writes in the reflog for a commit made in this checkout, a rebase's replayed ones included. */
const MADE_HERE = /^(commit|cherry-pick|revert)\b|^(rebase|pull)\b.*\((pick|reword|edit|squash|fixup|continue|finish)\)/;

/** Where HEAD was before the run of commits made here that ends at it: `head` when the last move was
 *  not a commit, or when the repository keeps no reflog. */
async function beforeOwnCommits(git: GitRun, cwd: string, head: string): Promise<string> {
  const log = await git(cwd, ["log", "--walk-reflogs", "--no-show-signature", "--format=%H %gs", "HEAD", "--"]);
  if (log.code !== 0) return head;
  const entries = log.stdout.split("\n").filter((l) => l !== "").map((l) => ({ sha: l.slice(0, l.indexOf(" ")), what: l.slice(l.indexOf(" ") + 1) }));
  return entries.find((e) => !MADE_HERE.test(e.what))?.sha ?? head;
}

/** Commits on `rev` that `main` lacks, and the other way round; null when git cannot say. */
export async function distance(git: GitRun, cwd: string, rev: string, main: string): Promise<{ ahead: number; behind: number } | null> {
  const counted = await line(git, cwd, ["rev-list", "--left-right", "--count", `${rev}...${main}`]);
  if (!counted) return null;
  const [ahead, behind] = counted.split(/\s+/).map(Number) as [number, number];
  return { ahead, behind };
}

/** Long enough for a fetch of one branch, short enough that an unreachable remote does not hold up a start. */
const FETCH_TIMEOUT_MS = 10_000;
const FETCH_EVERY_MS = 60_000;

/**
 * Brings `origin/<branch>` up to date before something starts from it. A fetch is a nicety here: it
 * asks nobody for anything, gives up quickly, and its failure leaves the ref as it was. Starts made
 * together share one fetch, and a repository is asked about a branch at most once a minute, whether
 * or not the remote answered.
 */
export class RemoteRefresh {
  private readonly asked = new Map<string, { at: number; fetched: Promise<boolean> }>();
  constructor(private readonly git: GitRun) {}

  /** Whether `origin/<branch>` is as the remote had it within the last minute. */
  async refresh(cwd: string, branch: string): Promise<boolean> {
    if (!/^[^\s:*?~^\\[]+$/.test(branch)) return false;
    // Shared by every worktree of the repository, as its refs are.
    const repo = await line(this.git, cwd, ["rev-parse", "--path-format=absolute", "--git-common-dir"]);
    if (!repo) return false;
    const key = `${repo}\n${branch}`;
    const last = this.asked.get(key);
    if (last && Date.now() - last.at < FETCH_EVERY_MS) return last.fetched;
    const fetched = this.fetch(cwd, branch);
    this.asked.set(key, { at: Date.now(), fetched });
    return fetched;
  }

  private async fetch(cwd: string, branch: string): Promise<boolean> {
    try {
      const r = await this.git(cwd,
        ["-c", "maintenance.auto=false", "-c", "gc.auto=0", "fetch", "--quiet", "--no-tags", "--no-write-fetch-head", "--no-recurse-submodules",
          "origin", `+refs/heads/${branch}:refs/remotes/origin/${branch}`],
        // An askpass helper would put a password window up; without one, a remote that wants a password refuses.
        { timeoutMs: FETCH_TIMEOUT_MS, env: { GIT_TERMINAL_PROMPT: "0", GIT_ASKPASS: "", SSH_ASKPASS_REQUIRE: "never" } });
      return r.code === 0;
    } catch { return false; }
  }
}
