import { mkdirSync, realpathSync, utimesSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { sessionEvent, type SessionEvent } from "@realm/contracts";
import { tempDir } from "@realm/test-utils";
import { filesNamedBy, keepOwnMedia, otherTurnsReach, sweepTurnMedia, tieOwner, turnSearchRoots, writeSpans } from "./turn-media";

/**
 * Who gets a file that two turns running at once both reach through the same folder (#1274).
 *
 * Each fixture is the shape of one real tie from a sample of an install's ambiguous files, with the
 * paths, names and times made up: which turn's write-capable call was running when the file was
 * written, what the other turns had open at that moment, and which files a checkout put there. Every
 * turn runs from START to SETTLE and the file is written at MTIME. Each turn is put through the
 * settle's own steps (roots, sweep, `keepOwnMedia` with every other turn alongside), and `owners`
 * lists the turns that keep the file: one owner, or none for a tie or a file left out.
 */

const START = 1_700_000_000_000;
const SETTLE = START + 60_000;
const MTIME = START + 30_000;
const OUT = "work/app/out";

type Call = { name: string; input: Record<string, unknown>; from: number; to: number | null; kind?: string; isError?: boolean };
let ids = 0;
function events(calls: Call[], named = `~/${OUT}/`): SessionEvent[] {
  const out: SessionEvent[] = [sessionEvent("assistant_text", { messageId: "m", text: `Shots go in ${named}` }, START)];
  for (const c of calls) {
    const toolUseId = `t${++ids}`;
    out.push(sessionEvent("tool_call", { toolUseId, name: c.name, input: c.input, parentToolUseId: null, ...(c.kind ? { kind: c.kind } : {}) }, c.from));
    if (c.to !== null) out.push(sessionEvent("tool_result", { toolUseId, content: "", isError: c.isError ?? false }, c.to));
  }
  return out.sort((a, b) => a.ts - b.ts);
}
const bash = (command: string, from: number, to: number | null): Call => ({ name: "Bash", input: { command }, from, to });
/** A call that writes the file: running from 2 s before MTIME to 2 s after. */
const writer = (command = "node shoot.mjs --out ~/work/app/out") => bash(command, MTIME - 2_000, MTIME + 2_000);

type Turn = { who: string; calls: Call[]; named?: string };
type Fixture = { case: string; file?: string; turns: Turn[]; owners: string[] };

async function owners({ file = `${OUT}/chart.png`, turns }: Fixture): Promise<string[]> {
  const home = realpathSync(tempDir("realm-ties-"));
  const path = join(home, file);
  mkdirSync(join(path, ".."), { recursive: true });
  writeFileSync(path, "x");
  utimesSync(path, MTIME / 1000, MTIME / 1000);
  const all = turns.map((t) => {
    const cwd = join(home, "sessions", t.who);
    mkdirSync(cwd, { recursive: true });
    return { who: t.who, cwd, spaceFolder: null, events: events(t.calls, t.named) };
  });
  const keepers: string[] = [];
  for (const turn of all) {
    const roots = await turnSearchRoots({ ...turn, home });
    const { files } = await sweepTurnMedia(roots, { from: START, to: SETTLE, max: 50 });
    const named = await filesNamedBy(turn.events, { cwd: turn.cwd, home });
    const alongside = all.filter((o) => o !== turn);
    const kept = await keepOwnMedia(files, roots, named, writeSpans(turn.events), () => otherTurnsReach(alongside, home));
    if (kept.some((f) => f.path === path)) keepers.push(turn.who);
  }
  return keepers;
}

/** The 24 true ties of the sample, in its order. */
const SAMPLE_TIES: Fixture[] = [
  { case: "listed turn's script ran over the mtime; the coordinator and a peer had only finished writes before it",
    turns: [{ who: "listed", calls: [writer()] }, { who: "coordinator", calls: [bash("ls", MTIME - 9_000, MTIME - 8_000)] },
      { who: "peer", calls: [bash("pnpm test", MTIME - 20_000, MTIME - 1_000)] }], owners: ["listed"] },
  { case: "listed turn's capture wrote the folder; the tied turn was idle",
    turns: [{ who: "listed", calls: [writer("screencapture -x ~/work/app/out/chart.png")] }, { who: "peer", calls: [] }], owners: ["listed"] },
  { case: "nobody's write ran over the mtime (the folder predates both turns)",
    turns: [{ who: "listed", calls: [bash("ls", START, START + 1_000)] }, { who: "peer", calls: [bash("ls", SETTLE - 5_000, SETTLE - 4_000)] }], owners: [] },
  { case: "listed turn's test run wrote its --shots folder",
    turns: [{ who: "listed", calls: [writer("pnpm test --shots ~/work/app/out")] }, { who: "peer", calls: [] }], owners: ["listed"] },
  { case: "listed turn's crawl wrote it; a peer only had a Read open",
    turns: [{ who: "listed", calls: [writer()] },
      { who: "peer", calls: [{ name: "Read", input: { file_path: "/x/notes.md" }, from: MTIME - 1_000, to: MTIME + 1_000 }] },
      { who: "other", calls: [] }], owners: ["listed"] },
  { case: "another turn's shoot loop wrote it; the listed turn was waiting on a sub-agent",
    turns: [{ who: "listed", calls: [{ name: "mcp__realm__realm-agent__agent_wait", input: {}, from: START, to: SETTLE - 1 }] },
      { who: "peer", calls: [writer()] }], owners: ["peer"] },
  { case: "listed turn ran git worktree add, so the file is a tracked repo file, not an output",
    turns: [{ who: "listed", calls: [writer("git worktree add ~/work/app main")] }], owners: [] },
  { case: "listed turn's capture script wrote it",
    turns: [{ who: "listed", calls: [writer()] }, { who: "peer", calls: [] }], owners: ["listed"] },
  { case: "another (Codex) turn's checkout put it there",
    turns: [{ who: "listed", calls: [] },
      { who: "codex", calls: [{ name: "exec_command", input: { cmd: ["git", "worktree", "add", "../app"] }, from: MTIME - 2_000, to: MTIME + 2_000 }] }],
    owners: [] },
  { case: "listed turn's proof script wrote it",
    turns: [{ who: "listed", calls: [writer()] }, { who: "peer", calls: [] }], owners: ["listed"] },
  { case: "listed turn's rig capture wrote it; the peer's Bash was still running when it settled",
    turns: [{ who: "listed", calls: [writer()] }, { who: "peer", calls: [bash("tail -f log", MTIME - 5_000, null)] }], owners: ["listed"] },
  { case: "listed turn's git worktree add (with -C) put it there",
    turns: [{ who: "listed", calls: [writer("git -C ~/work/repo worktree add ~/work/app")] }, { who: "peer", calls: [] }], owners: [] },
  { case: "the user's own screenshot: no turn's call was running",
    turns: [{ who: "listed", calls: [] }, { who: "peer", calls: [] }], owners: [] },
  { case: "listed turn's test --shots run wrote it",
    turns: [{ who: "listed", calls: [writer()] }, { who: "peer", calls: [] }], owners: ["listed"] },
  { case: "listed turn's flow script wrote it; the peer's write ended a second before the mtime",
    turns: [{ who: "listed", calls: [writer()] }, { who: "peer", calls: [bash("node build.mjs", MTIME - 10_000, MTIME - 1_000)] }], owners: ["listed"] },
  { case: "another turn's shoot loop wrote it",
    turns: [{ who: "listed", calls: [] }, { who: "peer", calls: [writer()] }, { who: "other", calls: [] }, { who: "third", calls: [] }], owners: ["peer"] },
  { case: "another session's checkout put it there",
    turns: [{ who: "listed", calls: [] }, { who: "peer", calls: [writer("git checkout main -- ~/work/app")] }], owners: [] },
  { case: "listed turn's worktree add put it there",
    turns: [{ who: "listed", calls: [writer("git worktree add -b x ~/work/app")] }, { who: "peer", calls: [] }], owners: [] },
  { case: "listed turn's checkout, with no separate call to place it",
    turns: [{ who: "listed", calls: [bash("git worktree add ~/work/app", START, START + 2_000)] }, { who: "peer", calls: [] }], owners: [] },
  { case: "listed turn's git switch put it there",
    turns: [{ who: "listed", calls: [writer("cd ~/work/app && git switch main")] }, { who: "peer", calls: [] }], owners: [] },
  { case: "another turn restarted the render",
    turns: [{ who: "listed", calls: [] }, { who: "peer", calls: [writer("node render.mjs")] }], owners: ["peer"] },
  { case: "a sub-agent's derived data; its writer is in neither turn's events",
    turns: [{ who: "listed", calls: [bash("ls", START, START + 1_000)] }, { who: "peer", calls: [] }], owners: [] },
  { case: "listed turn's cp into the crops folder; the peer's call began a second after",
    turns: [{ who: "listed", calls: [writer("cp a.png ~/work/app/out/")] }, { who: "peer", calls: [bash("ls", MTIME + 1_000, MTIME + 3_000)] }], owners: ["listed"] },
  { case: "listed turn's worktree add of a repo holding an svg",
    file: `${OUT}/logo.svg`, turns: [{ who: "listed", calls: [writer("git worktree add ~/work/app")] }, { who: "peer", calls: [] }], owners: [] },
];

const RULES: Fixture[] = [
  { case: "both tied turns had a write running over the mtime: still a tie",
    turns: [{ who: "listed", calls: [writer()] }, { who: "peer", calls: [bash("node other.mjs", MTIME - 500, MTIME + 500)] }], owners: [] },
  { case: "only a read call covers the mtime: does not count",
    turns: [{ who: "listed", calls: [{ name: "Grep", input: { pattern: "x" }, from: MTIME - 1_000, to: MTIME + 1_000 }] }, { who: "peer", calls: [] }], owners: [] },
  { case: "only an unfinished write covers the mtime: does not count",
    turns: [{ who: "listed", calls: [bash("node shoot.mjs", MTIME - 1_000, null)] }, { who: "peer", calls: [] }], owners: [] },
  { case: "a write that ended 1 s before the mtime: no slack",
    turns: [{ who: "listed", calls: [bash("node shoot.mjs", MTIME - 5_000, MTIME - 1_000)] }, { who: "peer", calls: [] }], owners: [] },
  { case: "a write that began 1 s after the mtime: no slack",
    turns: [{ who: "listed", calls: [bash("node shoot.mjs", MTIME + 1_000, MTIME + 5_000)] }, { who: "peer", calls: [] }], owners: [] },
  { case: "a write whose window ends exactly at the mtime counts",
    turns: [{ who: "listed", calls: [bash("node shoot.mjs", MTIME - 5_000, MTIME)] }, { who: "peer", calls: [] }], owners: ["listed"] },
  { case: "a write that finished with an error still ran: it counts",
    turns: [{ who: "listed", calls: [{ ...writer(), isError: true }] }, { who: "peer", calls: [] }], owners: ["listed"] },
  { case: "a Write tool call counts",
    turns: [{ who: "listed", calls: [{ name: "Write", input: { file_path: "/x/y.md" }, from: MTIME - 1, to: MTIME + 1 }] }, { who: "peer", calls: [] }], owners: ["listed"] },
  { case: "an ACP call of kind execute counts, under any name",
    turns: [{ who: "listed", calls: [{ name: "Run the shoot script", input: {}, from: MTIME - 1, to: MTIME + 1, kind: "execute" }] }, { who: "peer", calls: [] }],
    owners: ["listed"] },
  { case: "closer folder from #1263 still wins over the tie-break",
    file: `${OUT}/shots/chart.png`,
    turns: [{ who: "listed", calls: [writer()] }, { who: "peer", calls: [], named: `~/${OUT}/shots/` }], owners: ["peer"] },
  { case: "a checkout by a turn reaching the file only through a wider folder still leaves it out",
    turns: [{ who: "listed", calls: [writer()] }, { who: "peer", calls: [bash("git pull", MTIME - 1, MTIME + 1)], named: "~/work/app/" }], owners: [] },
  { case: "a checkout by a turn that does not reach the file does not take it",
    turns: [{ who: "listed", calls: [writer()] }, { who: "peer", calls: [bash("git pull", MTIME - 1, MTIME + 1)], named: "~/work/elsewhere/" }],
    owners: ["listed"] },
];

describe("a file two parallel turns tie on (#1274)", () => {
  it("covers the 24 ties of the sample", () => expect(SAMPLE_TIES).toHaveLength(24));

  for (const fixture of [...SAMPLE_TIES, ...RULES]) {
    it(fixture.case, async () => expect(await owners(fixture)).toEqual(fixture.owners));
  }
});

describe("writeSpans", () => {
  it("keeps finished write-capable calls, and marks git checkouts", () => {
    const spans = writeSpans(events([
      bash("node a.mjs", 1, 2), bash("git worktree add ../w", 3, 4), bash("sleep 9", 5, null),
      { name: "Read", input: {}, from: 6, to: 7 }, { name: "mcp__x__apply_patch", input: {}, from: 8, to: 9 },
    ]));
    expect(spans).toEqual([{ from: 1, to: 2, checkout: false }, { from: 3, to: 4, checkout: true }, { from: 8, to: 9, checkout: false }]);
  });

  it("reads git's own word for a checkout, not one inside another word", () => {
    const checkouts = (command: string) => writeSpans(events([bash(command, 1, 2)]))[0]!.checkout;
    expect(["git checkout x", "git -C ../r switch main", "git restore a.png", "git clone u", "gh pr checkout 12", "git stash pop"].map(checkouts))
      .toEqual([true, true, true, true, true, true]);
    expect(["git status", "git log --oneline", "node checkout.mjs", "git add -p", "echo digit switch"].map(checkouts))
      .toEqual([false, false, false, false, false]);
  });
});

describe("tieOwner", () => {
  const at = (from: number, to: number) => ({ from, to, checkout: false });
  it("gives the file to the one turn whose write covered its mtime, and leaves every other case a tie", () => {
    expect(tieOwner(5, [at(1, 9)], [[at(1, 4)]])).toBe("mine");
    expect(tieOwner(5, [], [[], [at(5, 5)]])).toBe("theirs");
    expect(tieOwner(5, [at(1, 9)], [[at(4, 6)]])).toBe("tie");
    expect(tieOwner(5, [], [[at(1, 9)], [at(1, 9)]])).toBe("tie");
    expect(tieOwner(5, [], [[]])).toBe("tie");
    expect(tieOwner(null, [at(1, 9)], [[]])).toBe("tie");
  });
});
