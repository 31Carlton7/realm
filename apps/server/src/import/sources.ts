import { homedir, tmpdir } from "node:os";
import { isAbsolute, join, resolve, sep } from "node:path";
import type { McpImportTool } from "@realm/contracts";

/**
 * Where each agent CLI keeps the things this feature reads. Every one is READ-ONLY to Realm — see
 * `packages/contracts/src/import.ts` for the rule and why it is not negotiable.
 *
 * All of them are overridable as a unit (`ImportRoots`), which is what lets the tests run against a
 * fixture tree instead of the developer's own `~/.claude`. There is no partial override: a test that
 * set three of four roots and inherited the fourth would silently read the real home directory, which
 * is exactly the accident the space's standing rule about scratch homes exists to prevent.
 */
export type ImportRoots = {
  /** `~/.claude` — `projects/<slug>/*.jsonl` transcripts, `projects/<slug>/memory/` docs, `skills/`. */
  claude: string;
  /** `~/.codex` — `sessions/YYYY/MM/DD/rollout-*.jsonl`, `skills/`. */
  codex: string;
  /** `~/.cursor` — `acp-sessions/<id>/store.db`, `chats/<hash>/<id>/store.db`, `skills/`. */
  cursor: string;
  /** Skill folders belonging to no single CLI: `~/.agents/skills` (the cross-agent convention) and
   *  `~/.gemini/skills`. Sessions are not read from these; only skills. */
  extraSkillDirs: string[];
  /** Each tool's user-level MCP server config. Project-level ones are found per folder
   *  (`projectMcpConfigs`). */
  mcpConfigs: McpConfigFile[];
};

export type McpConfigFile = { tool: McpImportTool; path: string };

export function defaultRoots(home = homedir()): ImportRoots {
  const at = (...parts: string[]) => resolve(home, ...parts);
  const claudeDir = process.env.CLAUDE_CONFIG_DIR;
  const codex = process.env.CODEX_HOME || at(".codex");
  // Where the desktop apps keep their settings: Application Support on a Mac, %APPDATA% on
  // Windows, ~/.config elsewhere.
  const appData = (...parts: string[]) => process.platform === "darwin" ? at("Library", "Application Support", ...parts)
    : process.platform === "win32" ? resolve(process.env.APPDATA || at("AppData", "Roaming"), ...parts) : at(".config", ...parts);
  return {
    // The CLI's own override wins, exactly as `claudeUserDir()` honours it for the memory pane — a
    // user who moved their Claude config would otherwise get an empty scan with no explanation.
    claude: process.env.CLAUDE_CONFIG_DIR || at(".claude"),
    codex,
    cursor: at(".cursor"),
    extraSkillDirs: [at(".agents", "skills"), at(".gemini", "skills"), at(".cursor", "skills")],
    mcpConfigs: [
      // Claude Code keeps `.claude.json` in its config dir when that is moved, and beside it otherwise.
      { tool: "claude-code", path: claudeDir ? join(claudeDir, ".claude.json") : at(".claude.json") },
      { tool: "claude-desktop", path: appData("Claude", "claude_desktop_config.json") },
      { tool: "codex", path: join(codex, "config.toml") },
      { tool: "cursor", path: at(".cursor", "mcp.json") },
      { tool: "gemini", path: at(".gemini", "settings.json") },
      { tool: "antigravity", path: at(".gemini", "config", "mcp_config.json") },
      { tool: "vscode", path: appData("Code", "User", "mcp.json") },
      // Windsurf's editor still reads its old file; Cascade now opens the Devin one.
      { tool: "windsurf", path: at(".codeium", "windsurf", "mcp_config.json") },
      { tool: "windsurf", path: resolve(process.env.XDG_CONFIG_HOME || at(".config"), "devin", "mcp_config.json") },
    ],
  };
}

/** The MCP configs a project folder can carry, one per tool that reads one from the project. Claude
 *  Code's other project-level servers live in `~/.claude.json` under the folder's path. */
export function projectMcpConfigs(dir: string): McpConfigFile[] {
  return [
    { tool: "claude-code", path: join(dir, ".mcp.json") },
    { tool: "codex", path: join(dir, ".codex", "config.toml") },
    { tool: "cursor", path: join(dir, ".cursor", "mcp.json") },
    { tool: "gemini", path: join(dir, ".gemini", "settings.json") },
    { tool: "antigravity", path: join(dir, ".agents", "mcp_config.json") },
    { tool: "vscode", path: join(dir, ".vscode", "mcp.json") },
  ];
}

/**
 * Directory prefixes whose contents are scratch: temp trees, and the per-run checkouts Realm's own
 * live checks and tests build inside them.
 *
 * `/private` is listed alongside `/tmp` and `/var` because macOS resolves both to the same place and
 * the transcripts record whichever form the process happened to hold — a filter that knew only one
 * would let half the noise through.
 */
const SCRATCH_PREFIXES = ["/tmp", "/private/tmp", "/var/folders", "/private/var/folders", "/var/tmp", "/private/var/tmp"];

/** The Claude desktop app's throwaway folder per chat: a scratch directory that only looks like a
 *  project because it lives under the home folder. */
const CLAUDE_SCRATCH = join("Library", "Application Support", "Claude", "scratch-workspaces");

/** Whether a recorded cwd is a scratch directory rather than somewhere the user works. Path-shaped,
 *  not content-shaped: it asks where the session ran, never what it said. */
export function isScratchPath(cwd: string, tmp = tmpdir(), home = homedir()): boolean {
  if (!cwd || !isAbsolute(cwd)) return true; // no usable cwd at all — nothing to match a space on
  const p = resolve(cwd);
  const under = (prefix: string) => p === prefix || p.startsWith(prefix.endsWith(sep) ? prefix : prefix + sep);
  return [...SCRATCH_PREFIXES, resolve(tmp), resolve(home, CLAUDE_SCRATCH)].some(under);
}

/**
 * Claude's project-directory names are a lossy encoding of the cwd: every character that is not a
 * letter or a digit becomes `-` — every `/`, and every `-`, `_`, `.` or space already in the path.
 * `-Users-carltonaikins-Desktop-Home-Work-Projects-realm`
 * could decode to `/Users/.../Projects/realm` or `/Users/.../Projects-realm`, and nothing in the name
 * says which.
 *
 * So this is NOT used to determine a session's cwd — the transcript records the real one on every
 * line, and that is what the parser reads. This exists only for the memory folders, which sit beside
 * the transcripts and carry no cwd of their own: the decode is checked against the filesystem
 * (`existsSync`), and an ambiguous name that resolves to nothing real degrades to the raw slug rather
 * than to a confident wrong path.
 */
export function decodeClaudeProjectSlug(slug: string, childrenOf: (dir: string) => string[]): string | null {
  if (!slug.startsWith("-")) return null;
  const parts = slug.slice(1).split("-");
  // Resolved against the real directory tree, one level at a time, LONGEST RUN FIRST: at each level
  // the actual children are listed and the longest run of remaining parts that names one of them is
  // taken as that segment.
  //
  // Longest-first is what makes it correct. A shortest-first (or "try `/` then `-`") walk commits to
  // `School/SP26` — which does not exist — before it can discover that the real child is
  // `SP26-EE-451`, and then no continuation can recover. Listing the directory removes the guesswork
  // entirely: `School` has exactly one child matching a run, and it is found in one pass.
  //
  // Each child is compared the way Claude wrote it — `_`, `.` and spaces made dashes like `/` was — so a
  // folder like `hn37_9dmq` or `.verify` is found by its own name. Two children that encode alike
  // (`a_b` beside `a.b`) leave the name ambiguous, and an ambiguous name decodes to nothing.
  let path = "";
  for (let i = 0; i < parts.length;) {
    const byEncoding = new Map<string, string | null>();
    for (const child of childrenOf(path === "" ? "/" : path)) {
      const encoded = child.replace(/[^a-zA-Z0-9]/g, "-");
      byEncoding.set(encoded, byEncoding.has(encoded) ? null : child);
    }
    let taken = -1;
    let child: string | null | undefined;
    for (let j = parts.length - 1; j >= i; j--) {
      child = byEncoding.get(parts.slice(i, j + 1).join("-"));
      if (child !== undefined) { taken = j; break; }
    }
    if (taken === -1 || !child) return null; // gone, or two folders that read the same
    path = `${path}/${child}`;
    i = taken + 1;
  }
  return path;
}
