/**
 * The fake home the import live checks read: synthetic Claude and Codex transcripts in their real
 * on-disk formats, with the path shapes that went wrong on a real machine (#1110). A repo's sessions in
 * its root, in a live and a deleted `.claude/worktrees/*`, in a deleted subfolder and in repos nested
 * inside it; a repo that has a space; one-off plain folders; the home folder; a folder of repos; and a
 * scratch folder. 21 transcripts, 20 of them importable.
 *
 * It lives under `~/.realm-live-import`, not the temp folder: anything under the temp folder is scratch
 * to the importer. Point HOME, CLAUDE_CONFIG_DIR and CODEX_HOME into it.
 */
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

export const FIXTURE = path.join(os.homedir(), ".realm-live-import");

export function writeImportFixture() {
  fs.rmSync(FIXTURE, { recursive: true, force: true });
  const HOME = path.join(FIXTURE, "home");
  const at = (...p) => path.join(HOME, ...p);
  const mkdir = (p) => fs.mkdirSync(p, { recursive: true });
  const repo = (p) => { mkdir(path.join(p, ".git")); return p; };

  const INFRAGRID = repo(at("Documents", "Infragrid"));
  repo(path.join(INFRAGRID, "code-data", "unified_synth_pipeline"));
  repo(path.join(INFRAGRID, "infragrid-product"));
  // A live linked worktree: its `.git` file points into the main repo's `.git/worktrees`.
  const LIVE_WT = path.join(INFRAGRID, ".claude", "worktrees", "eval-harness");
  mkdir(LIVE_WT);
  mkdir(path.join(INFRAGRID, ".git", "worktrees", "eval-harness"));
  fs.writeFileSync(path.join(LIVE_WT, ".git"), `gitdir: ${path.join(INFRAGRID, ".git", "worktrees", "eval-harness")}\n`);
  fs.writeFileSync(path.join(INFRAGRID, ".git", "worktrees", "eval-harness", "commondir"), "../..\n");
  const COMPASS = repo(at("Documents", "GitHub", "InfoSavvy_Compass_Fullstack"));
  const ROBINHOOD = repo(at("Documents", "GitHub", "Robinhood Agentic Trading"));
  mkdir(at("Documents", "Browserbase"));
  mkdir(at("Documents", "Notion take-home"));
  mkdir(at("Documents", "Codex", "2026-11-02"));

  const CLAUDE = at(".claude"), CODEX = at(".codex");
  let n = 0;
  const day = (d) => `2026-11-${String(d).padStart(2, "0")}`;
  /** A Claude Code transcript: `<claude>/projects/<encoded cwd>/<id>.jsonl`. */
  function claude(cwd, title, prompt, d) {
    const id = `00000000-0000-4000-8000-${String(++n).padStart(12, "0")}`;
    const base = { sessionId: id, cwd, isSidechain: false };
    const lines = [
      { type: "ai-title", aiTitle: title, sessionId: id },
      { ...base, type: "user", timestamp: `${day(d)}T10:00:00.000Z`, message: { role: "user", content: [{ type: "text", text: prompt }] } },
      { ...base, type: "assistant", timestamp: `${day(d)}T10:00:05.000Z`, message: { id: `m${n}`, model: "claude-opus-5", content: [{ type: "text", text: "On it." }] } },
      { ...base, type: "user", timestamp: `${day(d)}T10:01:00.000Z`, message: { role: "user", content: [{ type: "text", text: "Thanks, ship it." }] } },
      { ...base, type: "assistant", timestamp: `${day(d)}T10:01:09.000Z`, message: { id: `m${n}b`, model: "claude-opus-5", content: [{ type: "text", text: "Done." }] } },
    ];
    const dir = path.join(CLAUDE, "projects", cwd.replace(/[^a-zA-Z0-9]/g, "-"));
    mkdir(dir);
    fs.writeFileSync(path.join(dir, `${id}.jsonl`), lines.map((l) => JSON.stringify(l)).join("\n") + "\n");
  }
  /** A Codex rollout: `<codex>/sessions/YYYY/MM/DD/rollout-<ts>-<id>.jsonl`. */
  function codex(cwd, prompt, d) {
    const id = `019a0000-0000-7000-8000-${String(++n).padStart(12, "0")}`;
    const ts = `${day(d)}T12:00:00.000Z`;
    const lines = [
      { timestamp: ts, type: "session_meta", payload: { id, cwd, originator: "codex_cli_rs", timestamp: ts } },
      { timestamp: ts, type: "turn_context", payload: { cwd, model: "gpt-5.5-codex" } },
      { timestamp: ts, type: "event_msg", payload: { type: "user_message", message: prompt } },
      { timestamp: `${day(d)}T12:00:08.000Z`, type: "event_msg", payload: { type: "agent_message", message: "Here is what I found." } },
    ];
    const dir = path.join(CODEX, "sessions", "2026", "11", String(d).padStart(2, "0"));
    mkdir(dir);
    fs.writeFileSync(path.join(dir, `rollout-${day(d)}T12-00-00-${id}.jsonl`), lines.map((l) => JSON.stringify(l)).join("\n") + "\n");
  }

  claude(INFRAGRID, "Plan the Q1 data pipeline", "Plan the Q1 data pipeline", 2);
  claude(INFRAGRID, "Fix the flaky ingest test", "Fix the flaky ingest test", 3);
  claude(INFRAGRID, "Write the onboarding doc", "Write the onboarding doc", 4);
  claude(LIVE_WT, "Build the eval harness", "Build the eval harness", 5);
  claude(path.join(INFRAGRID, ".claude", "worktrees", "old-branch"), "Refactor the scheduler", "Refactor the scheduler", 6);
  claude(path.join(INFRAGRID, ".claude", "worktrees", "old-branch"), "Review the scheduler PR", "Review the scheduler PR", 7);
  codex(path.join(INFRAGRID, "research", "run-4"), "Summarise run 4's loss curves", 8);
  codex(path.join(INFRAGRID, "code-data", "unified_synth_pipeline"), "Speed up the synth pipeline", 9);
  codex(path.join(INFRAGRID, "code-data", "unified_synth_pipeline"), "Add a dedupe step to the synth pipeline", 10);
  claude(path.join(INFRAGRID, "infragrid-product"), "Sketch the product landing page", "Sketch the product landing page", 11);
  claude(COMPASS, "Add a login page", "Add a login page", 12);
  claude(path.join(COMPASS, ".claude", "worktrees", "fix-auth"), "Fix the auth redirect", "Fix the auth redirect", 13);
  claude(path.join(COMPASS, ".claude", "worktrees", "fix-auth"), "Test the auth redirect", "Test the auth redirect", 14);
  claude(ROBINHOOD, "Backtest the momentum agent", "Backtest the momentum agent", 15);
  claude(at("Documents", "Browserbase"), "Try the Browserbase SDK", "Try the Browserbase SDK", 16);
  codex(at("Documents", "Browserbase"), "Scrape a page with Browserbase", 17);
  claude(at("Documents", "Notion take-home"), "Notion take-home exercise", "Notion take-home exercise", 18);
  codex(at("Documents", "Codex", "2026-11-02"), "Quick question about regex", 19);
  claude(HOME, "What's taking up disk space?", "What's taking up disk space?", 20);
  claude(at("Documents", "GitHub"), "Which of these repos are stale?", "Which of these repos are stale?", 21);
  claude("/private/tmp/claude-501/scratch-a1", "Scratch experiment", "Scratch experiment", 22);

  return { HOME, CLAUDE, CODEX, INFRAGRID, COMPASS };
}
