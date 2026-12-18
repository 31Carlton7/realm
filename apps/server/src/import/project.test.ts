import { describe, it, expect, beforeAll } from "vitest";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { tempDir } from "@realm/test-utils";
import { resolveProject } from "./project";

/**
 * The path shapes from a real import of 269 sessions that all landed in one catch-all: worktrees
 * three levels under their repo, worktrees deleted since, repos nested in repos, a folder of repos,
 * and the scratch folders the desktop app makes per chat. Built as a fake home folder so `.git` and
 * "is this folder still here" are real filesystem answers.
 */
let home: string;
const at = (...p: string[]) => join(home, ...p);
const repo = (...p: string[]) => mkdirSync(at(...p, ".git"), { recursive: true });
const dir = (...p: string[]) => mkdirSync(at(...p), { recursive: true });

beforeAll(() => {
  home = tempDir("realm-import-project-");
  repo("Documents", "InfoSavvy_Compass_Fullstack");
  repo("Documents", "Infragrid");
  dir("Documents", "Infragrid", "research");
  repo("Documents", "Infragrid", "code-data", "unified_synth_pipeline");
  repo("Documents", "Infragrid", "infragrid-product");
  // A linked worktree beside its repo: `.git` is a file, and the gitdir's `commondir` leads home.
  dir("Documents", "Infragrid-worktrees", "feat");
  dir("Documents", "Infragrid", ".git", "worktrees", "feat");
  writeFileSync(at("Documents", "Infragrid-worktrees", "feat", ".git"), `gitdir: ${at("Documents", "Infragrid", ".git", "worktrees", "feat")}\n`);
  writeFileSync(at("Documents", "Infragrid", ".git", "worktrees", "feat", "commondir"), "../..\n");
  repo("Documents", "GitHub", "Robinhood Agentic Trading");
  repo("Documents", "GitHub", "WebMCP");
  dir("Documents", "GitHub", "Browserbase");
  // Codex's own app: `~/.codex/worktrees/<id>/<repo>`, a linked worktree of a repo elsewhere.
  dir(".codex", "worktrees", "a1b2", "WebMCP");
  dir("Documents", "GitHub", "WebMCP", ".git", "worktrees", "a1b2");
  writeFileSync(at(".codex", "worktrees", "a1b2", "WebMCP", ".git"), `gitdir: ${at("Documents", "GitHub", "WebMCP", ".git", "worktrees", "a1b2")}\n`);
  writeFileSync(at("Documents", "GitHub", "WebMCP", ".git", "worktrees", "a1b2", "commondir"), "../..\n");
  // A worktree whose main checkout sits inside it: the climb must not jump back down and loop.
  dir("Documents", "outer-wt", "main-repo", ".git", "worktrees", "outer-wt");
  writeFileSync(at("Documents", "outer-wt", ".git"), `gitdir: ${at("Documents", "outer-wt", "main-repo", ".git", "worktrees", "outer-wt")}\n`);
  writeFileSync(at("Documents", "outer-wt", "main-repo", ".git", "worktrees", "outer-wt", "commondir"), "../..\n");
});

const root = (cwd: string) => resolveProject(cwd, home)?.root ?? null;

describe("resolveProject", () => {
  it("climbs out of a Claude worktree that has been deleted, to its repo", () => {
    const p = resolveProject(at("Documents", "InfoSavvy_Compass_Fullstack", ".claude", "worktrees", "elegant-ritchie-0f218f"), home);
    expect(p).toMatchObject({ root: at("Documents", "InfoSavvy_Compass_Fullstack"), git: true, nested: null });
    expect(p?.nearest).toBe(at("Documents", "InfoSavvy_Compass_Fullstack"));
  });

  it("files a deleted subfolder of a repo under the repo, standing in its nearest surviving folder", () => {
    const p = resolveProject(at("Documents", "Infragrid", "research", "run-2026-10-12"), home);
    expect(p).toMatchObject({ root: at("Documents", "Infragrid"), name: "Infragrid", git: true });
    expect(p?.nearest).toBe(at("Documents", "Infragrid", "research"));
  });

  it("resolves a linked worktree, live or deleted, to its main checkout", () => {
    expect(root(at("Documents", "Infragrid-worktrees", "feat"))).toBe(at("Documents", "Infragrid"));
    expect(root(at("Documents", "Infragrid-worktrees", "gone"))).toBe(at("Documents", "Infragrid"));
  });

  it("rolls a repo nested in another repo up to the outer one, and keeps the inner one", () => {
    expect(resolveProject(at("Documents", "Infragrid", "code-data", "unified_synth_pipeline", "runs", "x"), home))
      .toMatchObject({ root: at("Documents", "Infragrid"), nested: at("Documents", "Infragrid", "code-data", "unified_synth_pipeline") });
  });

  it("treats a folder holding several repos as no project, and each repo or folder in it as one", () => {
    expect(root(at("Documents", "GitHub"))).toBeNull();
    expect(root(at("Documents", "GitHub", "Robinhood Agentic Trading"))).toBe(at("Documents", "GitHub", "Robinhood Agentic Trading"));
    expect(resolveProject(at("Documents", "GitHub", "Browserbase"), home)).toMatchObject({ git: false, name: "Browserbase" });
  });

  it("never makes the home folder, or a folder directly in it, a project", () => {
    expect(root(home)).toBeNull();
    expect(root(at("Documents"))).toBeNull();
    expect(root(at("Documents", "deleted-and-never-a-repo"))).toBeNull();
  });

  it("resolves a Codex app worktree through its .git, and names no repo once it is gone", () => {
    expect(root(at(".codex", "worktrees", "a1b2", "WebMCP"))).toBe(at("Documents", "GitHub", "WebMCP"));
    expect(root(at(".codex", "worktrees", "gone", "WebMCP"))).toBeNull();
  });

  it("never makes a top-level folder of the disk a project", () => {
    expect(root("/Volumes/NoSuchDrive/work/thing")).toBeNull();
  });

  it("ends on a worktree whose main checkout sits inside it", () => {
    expect(root(at("Documents", "outer-wt"))).toBe(at("Documents", "outer-wt", "main-repo"));
  });

  it("has nothing to say about a path that is not one", () => {
    expect(root("")).toBeNull();
    expect(root("relative/path")).toBeNull();
  });
});
