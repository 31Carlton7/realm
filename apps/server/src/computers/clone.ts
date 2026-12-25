import { execFile } from "node:child_process";
import { existsSync, readdirSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";
import type { CloneSource, ComputerSignIn } from "@realm/contracts";
import { RpcError } from "../store/rows";

const CLONE_TIMEOUT_MS = 15 * 60_000;

/** `url` as an address another computer can fetch without this Mac's SSH keys or logins: `git@host:owner/repo`
 *  and `ssh://git@host/owner/repo` become `https://host/owner/repo`, and an https address loses the user
 *  and token in it. Anything else is left as it is. */
export function httpsUrl(url: string): string {
  const scp = /^[\w.-]+@([\w.-]+):(?!\/)(.+)$/.exec(url);
  if (scp) return `https://${scp[1]}/${scp[2]}`;
  const ssh = /^ssh:\/\/(?:[^@/]+@)?([^:/]+)(?::\d+)?\/(.+)$/.exec(url);
  if (ssh) return `https://${ssh[1]}/${ssh[2]}`;
  return url.replace(/^(https?:\/\/)[^/@]*@/i, "$1");
}

/** `owner/repo` for an address, or the last part of its path when it has no owner. */
export function repoPath(url: string): string {
  const path = httpsUrl(url).replace(/^[a-z+]+:\/\/[^/]+\//i, "").replace(/\/+$/, "").replace(/\.git$/, "");
  return path.split("/").slice(-2).join("/");
}

/** The folder a clone of `url` goes to when none is named: ~/realm/<repo>. */
export function cloneFolder(url: string, home = homedir()): string {
  return join(home, "realm", repoPath(url).split("/").pop()!);
}

/** Git saying it needed a sign-in it could not ask for. GitHub answers a repo the caller cannot see,
 *  private or not there, with the same 401, so both read as this. */
const AUTH_FAILED = /could not read (Username|Password)|terminal prompts disabled|Authentication failed|Permission denied \(publickey|HTTP Basic: Access denied|returned error: 40[13]/i;

const git = (args: string[], cwd?: string, timeout = 30_000) =>
  promisify(execFile)("git", args, { cwd, timeout, encoding: "utf8", env: { ...process.env, GIT_TERMINAL_PROMPT: "0" } });

async function origin(dir: string): Promise<string | null> {
  try {
    return (await git(["-C", dir, "remote", "get-url", "origin"])).stdout.trim() || null;
  } catch {
    return null;
  }
}

/**
 * Clones `url` into `into`, never prompting: a repo that needs a sign-in fails with GIT_AUTH, a branch
 * that is not on the remote with BRANCH_NOT_PUSHED. A folder already cloned from `url` is kept as it
 * is, so asking again after a lost reply clones nothing. Answers the remote's default branch.
 */
export async function cloneRepo(o: { url: string; into: string; branch?: string }): Promise<{ defaultBranch: string }> {
  if (existsSync(o.into) && readdirSync(o.into).length > 0) {
    const there = await origin(o.into);
    if (there === null || httpsUrl(there) !== httpsUrl(o.url)) throw new RpcError("PATH_TAKEN", `${o.into} is already there, and is not a clone of ${repoPath(o.url)}`);
  } else {
    try {
      await git(["clone", ...(o.branch ? ["--branch", o.branch] : []), "--", o.url, o.into], undefined, CLONE_TIMEOUT_MS);
    } catch (e) {
      const stderr = String((e as { stderr?: unknown }).stderr ?? e);
      if (AUTH_FAILED.test(stderr)) throw new RpcError("GIT_AUTH", `${repoPath(o.url)} needs a sign-in to clone: it is private, or not there`);
      if (o.branch && /Remote branch .* not found/i.test(stderr)) throw new RpcError("BRANCH_NOT_PUSHED", `${o.branch} is not on ${repoPath(o.url)} yet. Push your branch first.`);
      throw new RpcError("CLONE_FAILED", `git could not clone ${repoPath(o.url)}: ${stderr.trim().split("\n").pop()}`);
    }
  }
  try {
    return { defaultBranch: (await git(["-C", o.into, "symbolic-ref", "--short", "refs/remotes/origin/HEAD"])).stdout.trim().replace(/^origin\//, "") || "main" };
  } catch {
    return { defaultBranch: o.branch ?? "main" };
  }
}

/** What "Clone this space's repo" clones for a checkout at `cwd`: its origin, its branch, and the
 *  commits on it that origin does not have. Null when it has no origin. */
export async function cloneSource(cwd: string): Promise<CloneSource | null> {
  const url = await origin(cwd);
  if (url === null) return null;
  const branch = (await git(["-C", cwd, "rev-parse", "--abbrev-ref", "HEAD"])).stdout.trim();
  const ahead = Number((await git(["-C", cwd, "rev-list", "--count", "HEAD", "--not", "--remotes=origin"])).stdout.trim());
  return { url: httpsUrl(url), repo: repoPath(url), branch, ahead };
}

/** Puts ~/.local/bin, where it lands, on PATH, and fetches GitHub's own `gh` there when the computer
 *  has none, from its latest Linux release. */
const INSTALL_GH = [
  `export PATH="$HOME/.local/bin:$PATH"`,
  `if ! command -v gh >/dev/null; then`,
  `  echo "Installing GitHub's gh in ~/.local/bin"`,
  `  arch=$(uname -m | sed 's/x86_64/amd64/;s/aarch64/arm64/')`,
  // The latest release's page redirects to its tag; GitHub's API would refuse a shared address after 60 asks an hour.
  `  v=$(curl -fsSIo /dev/null -w '%{redirect_url}' https://github.com/cli/cli/releases/latest | sed 's|.*/tag/v||')`,
  `  [ -n "$v" ] || { echo "Could not reach GitHub to install gh"; exit 1; }`,
  `  t=$(mktemp -d) && curl -fsSL "https://github.com/cli/cli/releases/download/v$v/gh_\${v}_linux_$arch.tar.gz" | tar -xz -C "$t" && mkdir -p ~/.local/bin && mv "$t/gh_\${v}_linux_$arch/bin/gh" ~/.local/bin/ && rm -rf "$t" || exit 1`,
  `fi`,
].join("\n");

/** The command a sign-in runs on the computer, in a terminal over SSH. Claude is the one Realm's setup
 *  linked into ~/.realm/bin; GitHub's sign-in is made git's credential helper too, so a private clone
 *  works after it. */
export function signInCommand(what: ComputerSignIn): string {
  switch (what) {
    case "claude": return `PATH="$HOME/.realm/bin:$PATH" claude auth login`;
    case "codex": return "codex login --device-auth";
    case "github": return `${INSTALL_GH}\ngh auth login --web --git-protocol https --hostname github.com && gh auth setup-git --hostname github.com`;
  }
}
