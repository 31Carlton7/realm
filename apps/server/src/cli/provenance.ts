import { constants } from "node:fs";
import { access, realpath } from "node:fs/promises";
import { isAbsolute, resolve, sep } from "node:path";
import { newestExecutable } from "@realm/adapters";
import type { InstallProvenance } from "@realm/contracts";

/**
 * Where an agent CLI on this machine came from, so Realm never runs an update command that would not
 * update the copy the user is actually running.
 *
 * The whole method rests on one observation: **every package manager here installs the real file
 * somewhere characteristic and puts a symlink on PATH.** `/opt/homebrew/bin` holds both the brew
 * symlinks and the npm-global shims when node itself came from brew, so the directory on PATH proves
 * nothing — only the resolved target does.
 *
 * Measured on a real machine, 2026-09-05:
 *
 *   brew keg   /opt/homebrew/bin/goose  → ../Cellar/block-goose-cli/1.49.0/bin/goose
 *   brew cask  /opt/homebrew/bin/codex  → ../Caskroom/codex/0.146.0/bin/codex
 *   npm        /opt/homebrew/bin/codex  → ../lib/node_modules/@openai/codex/bin/codex.js
 *   pnpm       ~/Library/pnpm/codex     → ../pnpm/global/5/.pnpm/@openai+codex@0.1.0/node_modules/...
 *   uv tool    ~/.local/bin/openhands   → ../share/uv/tools/openhands/bin/openhands   (2026-09-08)
 *   vendor     ~/.local/share/claude/versions/2.1.258, ~/.opencode/bin/opencode, ~/.local/bin/fx
 *
 * That last row is the majority on a working machine — four of the five agent CLIs installed on the
 * one measured came from a vendor script that self-updates. `unknown` is the common answer here, not
 * an edge case, and it is why refusing to update is the default rather than the exception.
 */

/** Every marker is matched as a whole path SEGMENT (`/Cellar/`, not the substring "Cellar"), so a
 *  user directory called `~/Cellar-backups` or `~/node_modules-notes` cannot pass for a prefix. */
const hasSegment = (path: string, name: string): boolean => path.split(sep).includes(name);

/** Two ADJACENT segments, for a marker that is only a marker as a pair. `uv` and `tools` each turn up
 *  in ordinary project paths on their own; `uv/tools` is uv's own directory and nothing else. */
const hasSegmentPair = (path: string, first: string, second: string): boolean => {
  const parts = path.split(sep);
  return parts.some((p, i) => p === first && parts[i + 1] === second);
};

/**
 * Classify a *resolved* (symlink-free) binary path.
 *
 * Order matters. A Homebrew formula may vendor a `node_modules` tree inside its Cellar keg
 * (`.../Cellar/opencode/1.2.3/libexec/node_modules/...`), and that install is brew's — `npm install -g`
 * would not touch it. So Cellar wins over node_modules, and `.pnpm` wins over the plain node_modules
 * that always encloses it.
 */
export function classifyPath(realPath: string, realmCodex?: string): InstallProvenance {
  // Realm's own download (`codex-download.ts`), by its real folder rather than by any name in it.
  if (realmCodex && realPath.startsWith(realmCodex + sep)) return "realm";
  // Both of Homebrew's install roots: formulae land in Cellar, casks in Caskroom. Missing Caskroom
  // would not make Realm run the wrong command — an npm route refuses `unknown` too — but it would
  // tell a Homebrew user their CLI came from something Realm did not recognise, which is a worse
  // sentence than the true one. (Measured: `codex` installs as a cask.)
  if (hasSegment(realPath, "Cellar") || hasSegment(realPath, "Caskroom")) return "brew";
  if (hasSegment(realPath, ".pnpm")) return "pnpm";
  if (hasSegment(realPath, "node_modules")) return "npm";
  // uv's tool directory, `$XDG_DATA_HOME/uv/tools/<name>/`. Last because it is the narrowest marker,
  // and because a Python CLI is the one kind of install that could plausibly sit inside one of the
  // roots above without belonging to it.
  if (hasSegmentPair(realPath, "uv", "tools")) return "uv";
  return "unknown";
}

/**
 * The command that updates a `claude` Realm passed over as too old, from where its real file lives:
 * Homebrew's formula, npm's global package, or the native installer's `~/.local/share/claude/versions`,
 * which updates itself. Null for any other install, where every command would be a guess.
 */
export function claudeUpdateCommand(realPath: string): string | null {
  const provenance = classifyPath(realPath);
  if (provenance === "brew") return "brew upgrade claude-code";
  if (provenance === "npm") return "npm install -g @anthropic-ai/claude-code@latest";
  return hasSegmentPair(realPath, "claude", "versions") ? "claude update" : null;
}

/**
 * Find `bin` the way the adapters do, then follow it to the real file.
 *
 * PATH is read from the passed environment rather than resolved through a shell: the server child was
 * started by the desktop main *after* `mergePath(loginShellPath())`, so `process.env.PATH` here is
 * already the PATH a terminal would have. Asking a login shell again from inside the server would be
 * a second, slower answer to a question already answered — and `login-shell-path.ts` exists precisely
 * because getting it wrong is subtle.
 *
 * With more than one copy on PATH this is the newest one (`newestExecutable`), which is the copy every
 * session spawns — so the version, provenance and update command shown are for the CLI that runs.
 *
 * Returns null when the binary is not on PATH, is not executable, or its symlink chain is broken.
 */
export async function resolveInstall(
  bin: string,
  env: NodeJS.ProcessEnv = process.env,
  realmCodex?: string,
): Promise<{ path: string; realPath: string; provenance: InstallProvenance } | null> {
  const explicit = bin.includes(sep) || (process.platform === "win32" && bin.includes("/"));
  // An explicit path (a REALM_*_BIN override pointing at a stub) is used as given, not searched for.
  const path = explicit ? (isAbsolute(bin) ? bin : resolve(bin)) : await newestExecutable(bin, env);
  if (!path) return null;
  try {
    await access(path, constants.X_OK);
    const real = await realpath(path);
    const root = realmCodex ? await realpath(realmCodex).catch(() => realmCodex) : undefined;
    return { path, realPath: real, provenance: classifyPath(real, root) };
  } catch {
    // Not executable, or a dangling link.
    return null;
  }
}
