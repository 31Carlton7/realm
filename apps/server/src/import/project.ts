import { readFileSync, readdirSync, statSync } from "node:fs";
import { homedir } from "node:os";
import { basename, dirname, isAbsolute, join, resolve } from "node:path";
import type { ImportProject } from "@realm/contracts";

/** Where a session's project is, plus the nearest folder of it still on disk — which is where an
 *  archive whose own folder is gone is placed, so it never takes a catch-all's folder as its location. */
export type ResolvedProject = ImportProject & { nearest: string };

/**
 * Worktree layouts the agents and the people using them actually make, each naming its repo in the
 * path. A worktree under `<repo>/.claude/worktrees/<name>` sits three levels below the repo, beyond
 * `MATCH_MAX_HOPS`, and is usually deleted when its branch lands. The path still says whose it was, so
 * this reads the repo out of it rather than widening the hop walk for every path.
 */
const WORKTREE_LAYOUTS = [
  /^(.+)\/\.claude\/worktrees\/[^/]+(?:\/|$)/,
  /^(.+)\/\.codex\/worktrees\/[^/]+(?:\/|$)/,
  /^(.+)-worktrees\/[^/]+(?:\/|$)/,
];

const isDir = (path: string): boolean => {
  try { return statSync(path).isDirectory(); } catch { return false; }
};

/**
 * The project a session recorded at `cwd` belongs to, or null when it belongs to none: no usable
 * path, or a folder that holds many unrelated things. Scratch folders are the caller's to rule out
 * first (`isScratchPath`): they are temporary by where they are, not by how they are laid out.
 *
 * In order:
 * 1. A known worktree layout points at its repo, even after the worktree is deleted.
 * 2. The nearest folder that still exists stands in for one that is gone.
 * 3. Its git repo is the project, read from `.git` the way git reads it, so a linked worktree resolves
 *    to its main checkout. A repo inside another repo rolls up to the outer one and is kept as
 *    `nested`, so the preview can offer to split it out.
 * 4. With no repo, the folder itself is the project, unless it is a container: the home folder or
 *    above it, a folder directly in the home folder (`~/Documents`, `~/Desktop`) or the disk, an
 *    agent's folder of worktrees, or a folder holding several repos side by side
 *    (`~/Documents/GitHub`). None of those describe one piece of work.
 */
export function resolveProject(cwd: string, userHome = homedir()): ResolvedProject | null {
  if (!cwd || !isAbsolute(cwd) || cwd.includes("\0")) return null;
  const home = resolve(userHome);
  let path = resolve(cwd);
  for (const layout of WORKTREE_LAYOUTS) {
    const repo = layout.exec(path)?.[1];
    // Codex's own app keeps worktrees at `~/.codex/worktrees/<id>/<repo>`, where the prefix is the
    // home folder rather than a repo: that path names no repo, and a live one resolves through `.git`.
    if (repo && isDir(repo) && !isHomeLevel(repo, home)) { path = repo; break; }
  }

  let nearest = path;
  while (!isDir(nearest) && dirname(nearest) !== nearest) nearest = dirname(nearest);

  const repos = gitRoots(nearest, home);
  if (repos.length > 0) {
    const root = repos[repos.length - 1]!, inner = repos[0]!;
    return { root, name: basename(root), git: true, nested: inner === root ? null : inner, nearest };
  }
  if (isContainer(nearest, home)) return null;
  return { root: nearest, name: basename(nearest), git: false, nested: null, nearest };
}

/** Folders above which nothing is a single project: the home folder, its ancestors, its direct
 *  children, and the disk's top-level folders (`/Volumes`, `/opt`). A git repo found at one of them is
 *  a dotfiles repo, not the session's project. */
function isHomeLevel(dir: string, home: string): boolean {
  return dir === home || home.startsWith(dir.endsWith("/") ? dir : `${dir}/`) || dirname(dir) === home || dirname(dir) === dirname("/");
}

function isContainer(dir: string, home: string): boolean {
  // A folder of worktrees is left once they are deleted, and holds branches of a repo, not a project.
  if (isHomeLevel(dir, home) || /\/\.(?:claude|codex)\/worktrees$/.test(dir)) return true;
  let repos = 0;
  try {
    for (const e of readdirSync(dir, { withFileTypes: true })) {
      if (e.isDirectory() && gitEntry(join(dir, e.name)) && ++repos >= 2) return true;
    }
  } catch { /* unreadable: no evidence it is a container */ }
  return false;
}

/** Every git repo `dir` is inside, innermost first, each resolved to its main checkout. */
function gitRoots(dir: string, home: string): string[] {
  const out: string[] = [];
  for (let at = dir; !isHomeLevel(at, home); at = dirname(at)) {
    const root = gitEntry(at);
    if (!root) continue;
    if (!out.includes(root)) out.push(root);
    // A linked worktree's main checkout can sit anywhere; keep climbing from where the repo is. One
    // below this folder is already behind the climb, and jumping down to it would loop.
    if (root !== at && !root.startsWith(`${at}/`) && !isHomeLevel(root, home)) at = root;
  }
  return out;
}

/**
 * The main checkout of the repo whose `.git` is directly in `dir`, or null. A `.git` directory is a
 * main checkout. A `.git` file names a gitdir: a linked worktree's has a `commondir` pointing back at
 * the main repo's `.git`, and a submodule's has none, so the submodule is its own root.
 */
function gitEntry(dir: string): string | null {
  const dotGit = join(dir, ".git");
  let st;
  try { st = statSync(dotGit); } catch { return null; }
  if (st.isDirectory()) return dir;
  try {
    const gitdir = /^gitdir:\s*(.+)$/m.exec(readFileSync(dotGit, "utf8"))?.[1]?.trim();
    if (!gitdir) return null;
    const abs = resolve(dir, gitdir);
    let common: string;
    try { common = resolve(abs, readFileSync(join(abs, "commondir"), "utf8").trim()); } catch { return dir; }
    return basename(common) === ".git" ? dirname(common) : dir;
  } catch { return null; }
}
