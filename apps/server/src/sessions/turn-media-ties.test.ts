import { mkdirSync, realpathSync, utimesSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { sessionEvent, type SessionEvent } from "@realm/contracts";
import { tempDir } from "@realm/test-utils";
import { keepOwnMedia, sweepTurnMedia, turnSearchRoots, turnsReach, writeSpans } from "./turn-media";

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

type Call = { name: string; input: Record<string, unknown>; from: number; to: number | null; kind?: string; isError?: boolean; id?: string };
let ids = 0;
function events(calls: Call[], named = `~/${OUT}/`, saidAt = START): SessionEvent[] {
  const out: SessionEvent[] = [sessionEvent("assistant_text", { messageId: "m", text: `Shots go in ${named}` }, saidAt)];
  for (const c of calls) {
    const toolUseId = c.id ?? `t${++ids}`;
    out.push(sessionEvent("tool_call", { toolUseId, name: c.name, input: c.input, parentToolUseId: null, ...(c.kind ? { kind: c.kind } : {}) }, c.from));
    if (c.to !== null) out.push(sessionEvent("tool_result", { toolUseId, content: "", isError: c.isError ?? false }, c.to));
  }
  return out.sort((a, b) => a.ts - b.ts);
}
const bash = (command: string, from: number, to: number | null): Call => ({ name: "Bash", input: { command }, from, to });
/** A call that writes the file: running from 2 s before MTIME to 2 s after. */
const writer = (command = "node shoot.mjs --out ~/work/app/out") => bash(command, MTIME - 2_000, MTIME + 2_000);

/** `cwd` is under the home, as `OUT` is; by default each turn has a folder of its own. The turn's reply
 *  names `named` at `saidAt`, by default as the turn starts. */
type Turn = { who: string; calls: Call[]; named?: string; saidAt?: number; cwd?: string };
type Fixture = { case: string; file?: string; mtime?: number; turns: Turn[]; owners: string[] };

async function owners({ file = `${OUT}/chart.png`, mtime = MTIME, turns }: Fixture): Promise<string[]> {
  const home = realpathSync(tempDir("realm-ties-"));
  const path = join(home, file);
  mkdirSync(join(path, ".."), { recursive: true });
  writeFileSync(path, "x");
  utimesSync(path, mtime / 1000, mtime / 1000);
  const all = turns.map((t) => {
    const cwd = join(home, t.cwd ?? join("sessions", t.who));
    mkdirSync(cwd, { recursive: true });
    const calls: Call[] = JSON.parse(JSON.stringify(t.calls).replaceAll("$HOME", home));
    return { who: t.who, cwd, spaceFolder: null, events: events(calls, t.named, t.saidAt) };
  });
  const keepers: string[] = [];
  for (const turn of all) {
    const roots = await turnSearchRoots({ ...turn, home });
    const { files } = await sweepTurnMedia(roots, { from: START, to: SETTLE, max: 50 });
    const { turns: [mine] } = await turnsReach([turn], home);
    const alongside = all.filter((o) => o !== turn);
    const kept = await keepOwnMedia(files, roots, mine!, () => turnsReach(alongside, home));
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
  { case: "listed turn's rig capture wrote it, but the peer's Bash was still open: it could have been the writer, so a tie",
    turns: [{ who: "listed", calls: [writer()] }, { who: "peer", calls: [bash("pnpm test --watch", MTIME - 5_000, null)] }], owners: [] },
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
  { case: "a file written in the millisecond its writer's result came in is inside that call",
    mtime: MTIME + 0.29, turns: [{ who: "listed", calls: [bash("node shoot.mjs", MTIME - 5_000, MTIME)] }, { who: "peer", calls: [] }], owners: ["listed"] },
  { case: "a looker's unrelated command does not beat a writer whose call is still open",
    turns: [{ who: "looker", calls: [bash("pnpm vitest run", MTIME - 5_000, MTIME + 5_000)] },
      { who: "maker", calls: [bash("node shoot.mjs --out ~/work/app/out", MTIME - 10_000, null)] }], owners: [] },
  { case: "a turn that named the file itself is closer than one that named its folder, whatever tool it wrote with",
    turns: [{ who: "maker", calls: [{ name: "mcp__realm__realm-simulator__simulator_screenshot", input: { save: true, path: `~/${OUT}/chart.png` }, from: MTIME - 1_000, to: MTIME + 1_000 }] },
      { who: "looker", calls: [bash("sleep 10; ls ~/work/app/out", MTIME - 5_000, MTIME + 5_000)] }], owners: ["maker"] },
  { case: "two turns naming the file itself go to the one writing it",
    turns: [{ who: "maker", calls: [writer("screencapture -x ~/work/app/out/chart.png")] },
      { who: "looker", calls: [bash("file ~/work/app/out/chart.png", MTIME + 1_000, MTIME + 2_000)] }], owners: ["maker"] },
  { case: "two sessions working in one space folder: the one that only listed it, after the write, never takes it (#1277)",
    turns: [{ who: "maker", cwd: OUT, calls: [writer("node shoot.mjs")] }, { who: "reader", cwd: OUT, calls: [bash("ls && file chart.png", MTIME + 1_000, MTIME + 2_000)] }],
    owners: ["maker"] },
  { case: "two sessions in one space folder, the writer's call still open: the reader still does not take it (#1277)",
    turns: [{ who: "maker", cwd: OUT, calls: [bash("node shoot.mjs", MTIME - 2_000, null)] }, { who: "reader", cwd: OUT, calls: [bash("ls", MTIME + 1_000, MTIME + 2_000)] }],
    owners: [] },
  { case: "a reader that Reads the file by its absolute path, after a script that never named it wrote it, never takes it (#1277)",
    turns: [{ who: "maker", cwd: OUT, calls: [writer("node render.mjs")] },
      { who: "reader", cwd: OUT, calls: [{ name: "Read", input: { file_path: `$HOME/${OUT}/chart.png` }, from: MTIME + 1_000, to: MTIME + 2_000 }] }],
    owners: ["maker"] },
  { case: "a reader's Read of the file, open over the write, is no write of it: the maker keeps it",
    turns: [{ who: "maker", cwd: OUT, calls: [writer("node render.mjs")] },
      { who: "reader", cwd: OUT, calls: [{ name: "Read", input: { file_path: `$HOME/${OUT}/chart.png` }, from: MTIME - 1_000, to: MTIME + 1_000 }] }],
    owners: ["maker"] },
  { case: "a reader with a test run open over the write, Reading the file later in its own folder, could have written it: no card",
    turns: [{ who: "maker", cwd: OUT, calls: [writer("node render.mjs")] },
      { who: "reader", cwd: OUT, calls: [bash("pnpm vitest run", MTIME - 5_000, MTIME + 5_000),
        { name: "Read", input: { file_path: `$HOME/${OUT}/chart.png` }, from: MTIME + 6_000, to: MTIME + 7_000 }] }],
    owners: [] },
  { case: "the same reader, the picture a folder down: its Read is not the call that was running, so it is no closer than the maker",
    file: `${OUT}/renders/chart.png`,
    turns: [{ who: "maker", cwd: OUT, calls: [writer("node render.mjs")] },
      { who: "reader", cwd: OUT, calls: [bash("pnpm vitest run", MTIME - 5_000, MTIME + 5_000),
        { name: "Read", input: { file_path: `$HOME/${OUT}/renders/chart.png` }, from: MTIME + 6_000, to: MTIME + 7_000 }] }],
    owners: [] },
  { case: "a reader elsewhere with a test run open over the write, Reading the file later by its full path, never takes it",
    turns: [{ who: "maker", cwd: OUT, calls: [writer("node render.mjs")] },
      { who: "reader", named: "", calls: [bash("pnpm vitest run", MTIME - 5_000, MTIME + 5_000),
        { name: "Read", input: { file_path: `$HOME/${OUT}/chart.png` }, from: MTIME + 6_000, to: MTIME + 7_000 }] }],
    owners: ["maker"] },
  { case: "the same, the picture a folder down",
    file: `${OUT}/renders/chart.png`,
    turns: [{ who: "maker", cwd: OUT, calls: [writer("node render.mjs")] },
      { who: "reader", named: "", calls: [bash("pnpm vitest run", MTIME - 5_000, MTIME + 5_000),
        { name: "Read", input: { file_path: `$HOME/${OUT}/renders/chart.png` }, from: MTIME + 6_000, to: MTIME + 7_000 }] }],
    owners: ["maker"] },
  { case: "a looker elsewhere with a test run open over the write, whose later reply names a closer folder, never takes it",
    file: `${OUT}/renders/shots/chart.png`,
    turns: [{ who: "maker", cwd: OUT, calls: [writer("node render.mjs")] },
      { who: "looker", named: `~/${OUT}/renders/shots/`, saidAt: MTIME + 6_000, calls: [bash("pnpm vitest run", MTIME - 5_000, MTIME + 5_000)] }],
    owners: ["maker"] },
  { case: "the same looker having named the closer folder before the write can tie the maker, never take it",
    file: `${OUT}/renders/shots/chart.png`,
    turns: [{ who: "maker", cwd: OUT, calls: [writer("node render.mjs")] },
      { who: "looker", named: `~/${OUT}/renders/shots/`, calls: [bash("pnpm vitest run", MTIME - 5_000, MTIME + 5_000)] }],
    owners: [] },
  { case: "an ACP read naming the picture, open over the write, is no write of it, whatever it is called",
    turns: [{ who: "maker", cwd: OUT, calls: [writer("node render.mjs")] },
      { who: "reader", cwd: OUT, calls: [{ name: "Read chart.png", kind: "read", input: { path: `$HOME/${OUT}/chart.png` }, from: MTIME - 1_000, to: MTIME + 1_000 }] }],
    owners: ["maker"] },
  { case: "nor is an ACP search or fetch",
    turns: [{ who: "maker", cwd: OUT, calls: [writer("node render.mjs")] },
      { who: "reader", cwd: OUT, calls: [
        { name: "Find the chart", kind: "search", input: { path: `$HOME/${OUT}/chart.png` }, from: MTIME - 1_000, to: MTIME + 1_000 },
        { name: "Open the chart", kind: "fetch", input: { url: `$HOME/${OUT}/chart.png` }, from: MTIME - 500, to: MTIME + 500 }] }],
    owners: ["maker"] },
  { case: "a maker that named the file with its write running still outranks a peer in the folder whose write ran too",
    turns: [{ who: "maker", cwd: OUT, calls: [writer(`screencapture -x $HOME/${OUT}/chart.png`)] }, { who: "peer", cwd: OUT, calls: [bash("pnpm test", MTIME - 1_000, MTIME + 1_000)] }],
    owners: ["maker"] },
  { case: "a session's own folder no other turn reaches is still its own",
    turns: [{ who: "maker", cwd: OUT, calls: [] }, { who: "peer", calls: [bash("node x.mjs", MTIME - 1, MTIME + 1)], named: "~/work/elsewhere/" }], owners: ["maker"] },
  { case: "a Realm simulator screenshot saved into the folder is a write",
    turns: [{ who: "maker", calls: [{ name: "mcp__realm__realm-simulator__simulator_screenshot", input: { simulatorId: "s", save: true }, from: MTIME - 1_000, to: MTIME + 1_000 }] },
      { who: "looker", calls: [] }], owners: ["maker"] },
  { case: "so is the same tool called from Codex, and a browser download",
    turns: [{ who: "maker", calls: [{ name: "realm.realm-simulator__simulator_screenshot", input: { simulatorId: "s", save: true }, from: MTIME - 1_000, to: MTIME },
      { name: "mcp__realm__realm-browser__browser_download", input: { browserId: "b", ref: 4 }, from: MTIME, to: MTIME + 1_000 }] },
      { who: "looker", calls: [] }], owners: ["maker"] },
  { case: "a Realm screenshot the agent only looked at is not a write",
    turns: [{ who: "looker", calls: [{ name: "mcp__realm__realm-browser__browser_screenshot", input: { browserId: "b" }, from: MTIME - 1_000, to: MTIME },
      { name: "mcp__realm__realm-computer__computer_snapshot", input: { screenshot: true }, from: MTIME, to: MTIME + 1_000 }] },
      { who: "maker", calls: [writer()] }], owners: ["maker"] },
  { case: "a tool Realm does not know, running at the mtime, leaves the file on no card rather than the other turn's",
    turns: [{ who: "maker", calls: [{ name: "mcp__charts__render_chart", input: { title: "Q3" }, from: MTIME - 1_000, to: MTIME + 1_000 }] },
      { who: "looker", calls: [bash("sleep 10; ls ~/work/app/out", MTIME - 5_000, MTIME + 5_000)] }], owners: [] },
  { case: "nor on its own card, when it was the only call running",
    turns: [{ who: "maker", calls: [{ name: "mcp__charts__render_chart", input: { title: "Q3" }, from: MTIME - 1_000, to: MTIME + 1_000 }] },
      { who: "looker", calls: [] }], owners: [] },
  { case: "a session working alone keeps the picture its sub-agent made in its folder",
    turns: [{ who: "maker", cwd: OUT, calls: [{ name: "Agent", input: { prompt: "Draw the Q3 chart" }, from: MTIME - 1_000, to: MTIME + 1_000 }] }],
    owners: ["maker"] },
  { case: "and the one a tool Realm does not know saved there, naming no file",
    turns: [{ who: "maker", calls: [{ name: "mcp__charts__render_chart", input: { title: "Q3" }, from: MTIME - 1_000, to: MTIME + 1_000 }] }],
    owners: ["maker"] },
  { case: "an ACP call of kind other is a tool Realm does not know",
    turns: [{ who: "listed", calls: [writer()] }, { who: "peer", calls: [{ name: "Do something", input: {}, from: MTIME - 1, to: MTIME + 1, kind: "other" }] }],
    owners: [] },
  { case: "Codex's image tool is a write, from the call that started it",
    turns: [{ who: "maker", calls: [{ name: "image_generation", input: {}, from: MTIME - 5_000, to: null, id: "gen" },
      { name: "image_generation", input: { path: "/x/ig.png" }, from: MTIME + 1_000, to: MTIME + 1_000, id: "gen" }] },
      { who: "looker", calls: [] }], owners: ["maker"] },
  { case: "a shell command of only looking programs that names the picture is a look: the maker keeps it",
    turns: [{ who: "maker", cwd: OUT, calls: [writer("node render.mjs")] },
      { who: "looker", cwd: OUT, calls: [bash(`file $HOME/${OUT}/chart.png && ls ~/${OUT} | head`, MTIME - 1_000, MTIME + 1_000)] }],
    owners: ["maker"] },
  { case: "a looking command with a redirect is a possible writer, so one naming the picture takes it over the maker's folder",
    turns: [{ who: "maker", cwd: OUT, calls: [writer("node render.mjs")] },
      { who: "looker", cwd: OUT, calls: [bash(`file $HOME/${OUT}/chart.png > out.txt`, MTIME - 1_000, MTIME + 1_000)] }],
    owners: ["looker"] },
  { case: "screencapture is a writer even when it names the picture",
    turns: [{ who: "maker", cwd: OUT, calls: [bash(`screencapture -x $HOME/${OUT}/chart.png`, MTIME - 1_000, MTIME + 1_000)] },
      { who: "looker", cwd: OUT, calls: [bash(`ls ~/${OUT}`, MTIME - 1_000, MTIME + 1_000)] }],
    owners: ["maker"] },
  { case: "a closer folder only a reply named (#1263) ties the writer that reaches the file through its call: no card",
    file: `${OUT}/shots/chart.png`,
    turns: [{ who: "listed", calls: [writer()] }, { who: "peer", calls: [bash("node shoot.mjs", MTIME - 1_000, MTIME + 1_000)], named: `~/${OUT}/shots/` }],
    owners: [] },
  { case: "a closer folder from #1263 named by the writing call itself still wins over the tie-break",
    file: `${OUT}/shots/chart.png`,
    turns: [{ who: "listed", calls: [writer()] }, { who: "peer", calls: [bash(`node shoot.mjs --out ~/${OUT}/shots`, MTIME - 1_000, MTIME + 1_000)] }],
    owners: ["peer"] },
  { case: "a closer folder named by a turn that was not writing takes nothing: the writer keeps it",
    file: `${OUT}/shots/chart.png`,
    turns: [{ who: "listed", calls: [writer()] }, { who: "peer", calls: [], named: `~/${OUT}/shots/` }], owners: ["listed"] },
  { case: "a file only another turn's writing could have made, outside this turn's folder, is not this turn's for naming it",
    file: "work/elsewhere/chart.png",
    turns: [{ who: "maker", calls: [writer("node render.mjs")] },
      { who: "looker", calls: [{ name: "Read", input: { file_path: "$HOME/work/elsewhere/chart.png" }, from: MTIME + 1_000, to: MTIME + 2_000 }] }],
    owners: [] },
  { case: "a checkout by a turn reaching the file only through a wider folder still leaves it out",
    turns: [{ who: "listed", calls: [writer()] }, { who: "peer", calls: [bash("git pull", MTIME - 1, MTIME + 1)], named: "~/work/app/" }], owners: [] },
  { case: "a checkout by a turn that does not reach the file does not take it",
    turns: [{ who: "listed", calls: [writer()] }, { who: "peer", calls: [bash("git pull", MTIME - 1, MTIME + 1)], named: "~/work/elsewhere/" }],
    owners: ["listed"] },
  { case: "a reply naming a closer folder than the writing call's own path does not make that turn reply-only: it still wins over a peer that reaches the file by its call",
    file: `${OUT}/shots/chart.png`,
    turns: [{ who: "maker", calls: [writer()], named: `~/${OUT}/shots/` }, { who: "peer", calls: [writer()] }], owners: ["maker"] },
];

describe("a file two parallel turns tie on (#1274)", () => {
  it("covers the 24 ties of the sample", () => expect(SAMPLE_TIES).toHaveLength(24));

  for (const fixture of [...SAMPLE_TIES, ...RULES]) {
    it(fixture.case, async () => expect(await owners(fixture)).toEqual(fixture.owners));
  }
});

describe("writeSpans", () => {
  it("keeps calls that wrote or might have, one still running to Infinity, marking git checkouts and the tools Realm does not know", () => {
    const calls = events([
      bash("node a.mjs", 1, 2), bash("git worktree add ../w", 3, 4), bash("sleep 9", 5, null),
      { name: "Read", input: {}, from: 6, to: 7 }, { name: "mcp__x__apply_patch", input: {}, from: 8, to: 9 },
      { name: "mcp__charts__render_chart", input: {}, from: 10, to: 11 },
    ]);
    const finished = [{ from: 1, to: 2, checkout: false, unknown: false }, { from: 3, to: 4, checkout: true, unknown: false },
      { from: 8, to: 9, checkout: false, unknown: false }, { from: 10, to: 11, checkout: false, unknown: true }];
    const spans = writeSpans(calls).map(({ from, to, checkout, unknown }) => ({ from, to, checkout, unknown }));
    expect(spans).toEqual([...finished, { from: 5, to: Infinity, checkout: false, unknown: false }]);
  });

  it("keeps the files and folders each call named, as written", () => {
    expect(writeSpans(events([bash("cd ~/w/out && screencapture -x ./shots/a.png", 1, 2)])))
      .toEqual([{ from: 1, to: 2, checkout: false, unknown: false, files: ["./shots/a.png"], dirs: ["~/w/out", "./shots"] }]);
  });

  it("reads git's own word for a checkout, not one inside another word", () => {
    const checkouts = (command: string) => writeSpans(events([bash(command, 1, 2)]))[0]!.checkout;
    const yes = ["git checkout x", "cd r && git -C ../r switch main", "git restore a.png", "git clone u", "gh pr checkout 12", "git stash",
      "git stash pop", "git -c core.x=1 checkout y", "git --no-pager switch z", 'git -C "/a b" checkout y', "git reset --hard", "git pull; ls"];
    expect(yes.filter((c) => !checkouts(c))).toEqual([]);
    const no = ["git status", "git log --oneline", "node checkout.mjs", "git add -p", "echo digit switch", "git merge-base a b",
      "git checkout-index -a", "git stash list", "git restore --staged a.png", "echo git pull", "git reset HEAD~1"];
    expect(no.filter(checkouts)).toEqual([]);
    // Only a command is read: a Write whose content mentions git is not a checkout.
    expect(writeSpans(events([{ name: "Write", input: { file_path: "/x/a.md", content: "run git pull" }, from: 1, to: 2 }]))[0]!.checkout).toBe(false);
  });
});

/**
 * The maker's `tool_call` is stamped when Realm receives the event, so the picture its call saves can
 * come out with an mtime equal to that stamp or a little before it (#1307). The maker's folder is
 * `work/app`, its out folder a level down; the looker Reads the picture by path afterwards.
 */
describe("a save stamped at or just before its call's tool_call (#1307)", () => {
  const maker = (from: number): Turn => ({ who: "maker", cwd: "work/app", calls: [bash("node shoot.mjs", from, MTIME + 2_000)] });
  const looker = (cwd?: string): Turn => ({
    who: "looker", cwd, calls: [{ name: "Read", input: { file_path: `$HOME/${OUT}/chart.png` }, from: MTIME + 1_000, to: MTIME + 1_100 }],
  });

  for (const [space, cwd] of [["same space", "work/app"], ["other space", undefined]] as const) {
    for (const before of [0, 1, 2]) {
      it(`the save's mtime ${before} ms before the maker's call, looked at from the ${space}: still the maker's`, async () => {
        expect(await owners({ case: "", turns: [maker(MTIME + before), looker(cwd)], owners: [] })).toEqual(["maker"]);
      });
    }
  }

  it("the maker settling first, the looker in the other space: still the maker's, not on no card", async () => {
    expect(await owners({ case: "", turns: [looker(), maker(MTIME + 1)], owners: [] })).toEqual(["maker"]);
  });

  it("a call that began well after someone else's save does not claim the file", async () => {
    const late = { who: "late", cwd: "work/app", calls: [bash("node other.mjs", MTIME + 1_000, MTIME + 3_000)] };
    expect(await owners({ case: "", turns: [{ who: "maker", cwd: "work/app", calls: [writer("node shoot.mjs")] }, late], owners: [] }))
      .toEqual(["maker"]);
  });

  it("a call that began just after someone else's save, and could have made it, ties with the maker: on no card", async () => {
    const soon = { who: "soon", cwd: "work/app", calls: [bash("node other.mjs", MTIME + 1, MTIME + 3_000)] };
    expect(await owners({ case: "", turns: [{ who: "maker", cwd: "work/app", calls: [writer("node shoot.mjs")] }, soon], owners: [] }))
      .toEqual([]);
  });
});
