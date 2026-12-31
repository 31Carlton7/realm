import { describe, expect, it, afterEach, vi } from "vitest";
import WebSocket from "ws";
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, readdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { tempDir } from "@realm/test-utils";
import { AcpAdapter, FakeAdapter, type AgentHandle, type StartOptions, type FakeScript } from "@realm/adapters";
import type { McpServerConfig } from "@realm/adapters";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import type { CallToolResult } from "@modelcontextprotocol/sdk/types.js";
import { createApp, type App } from "../app";
import { ProfilesStore } from "../store/profiles";
import { SpacesStore } from "../store/spaces";
import { EnvironmentService } from "../environments/service";
import { EnvironmentsStore } from "../store/environments";
import { SettingsStore } from "../store/settings";
import { ItemsStore } from "../store/items";
import { SessionsStore } from "../store/sessions";
import { waitFor } from "../test-utils";
import { createRealmAgentProvider, RUN_TOOL_NAME } from "../browsers/browser-agent";
import { SUBAGENTS_NEST_KEY } from "@realm/contracts";
import { AGENT_RUN_FAMILY, AGENT_RUN_TOOL_NAME, AGENT_SEND_TOOL_NAME, AGENT_START_TOOL_NAME, AGENT_STATUS_TOOL_NAME, AGENT_STOP_TOOL_NAME, AGENT_WAIT_TOOL_NAME, legacyTitle } from "./agent-run";

/**
 * Plan 13 W1 behaviour suite — `agent_run`, driven through the REAL app (`createApp` + FakeAdapter),
 * the same way browser-agent.test.ts drives `browser_agent_run`. The named mutants this suite exists
 * to kill:
 *
 *   - bypass requested-and-granted              → "bypassPermissions is never granted"
 *   - a laxer-than-parent mode granted          → "the cap is min(parent, requested)"
 *   - child seeing agent_run (recursion)        → "recursion guard" (+ gateway.test.ts exclude-mode)
 *   - constraints.skills superset accepted      → "skills narrowing"
 *   - environment from another space accepted   → "environments"
 *   - parent interrupt not cancelling the child → "interrupting the parent cancels the run"
 *   - engine forked                             → structure.test.ts (one settle/drain implementation)
 *   - browser_agent_run changed by extraction   → that tool's own suite, untouched
 */

let app: App;
afterEach(async () => { await app?.close(); });

/** Records every StartOptions the (child) adapter is started with — the seam the skills/systemContext
 *  assertions read. */
class CaptureFake extends FakeAdapter {
  readonly seen: StartOptions[] = [];
  constructor(cfg: ConstructorParameters<typeof FakeAdapter>[0]) { super(cfg); }
  /** Every message's text as it reached an engine, Realm's notes included. */
  readonly sent: string[] = [];
  override start(o: StartOptions): AgentHandle {
    this.seen.push(o);
    const handle = super.start(o);
    const send = handle.send.bind(handle);
    handle.send = (m) => { this.sent.push(m.text); return send(m); };
    return handle;
  }
}

/** The agent child's one message begins "You are a delegated agent." — distinct from the browser
 *  child's "You are a delegated browser agent", so one script can serve both tools. */
const CHILD_SCRIPT: FakeScript = [{ on: "You are a delegated agent.", emit: [
  { kind: "text", text: "partial: reading the task" },
  { kind: "text", text: "FINAL: wrote the file, all done" },
] }];

const longScript = (steps: number): FakeScript => [{ on: "You are a delegated agent.", emit: [
  { kind: "text", text: "partial: starting" },
  ...Array.from({ length: steps }, (_, i) => ({ kind: "text" as const, text: `step ${i}` })),
] }];

function git(cwd: string, ...args: string[]): string {
  return execFileSync("git", ["-c", "user.email=t@example.com", "-c", "user.name=t", "-c", "commit.gpgsign=false", ...args], { cwd, encoding: "utf8" });
}
/** Turn the space's folder — a plain directory, as Realm makes it — into a real repository, so
 *  `newWorktree` has something to branch. */
function initRepo(dir: string): void {
  git(dir, "init", "-b", "main");
  writeFileSync(join(dir, "a.txt"), "one\n");
  git(dir, "add", "."); git(dir, "commit", "-m", "init");
}

/** Drop a valid skill into the library so narrowing has something to narrow. */
function addSkill(home: string, id: string): void {
  const dir = join(home, "skills", id);
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, "SKILL.md"), `---\nname: ${id}\ndescription: does ${id}\n---\nbody\n`);
}

async function boot(opts: {
  script?: FakeScript; delayMs?: number;
  parentKind?: "fake" | "claude"; parentMode?: string;
  timeouts?: { baseMs: number; perTurnMs: number; pollMs: number; graceMs?: number };
  maxDepth?: number; atOnce?: number;
  titleGenerator?: (text: string) => Promise<string>;
} = {}) {
  const home = tempDir("realm-ar-");
  const fake = new CaptureFake({ script: opts.script ?? CHILD_SCRIPT, delayMs: opts.delayMs ?? 5 });
  // The same fake serves BOTH registry keys — "claude" is the stand-in kind with skills injection,
  // exactly the arrangement browser-agent.test.ts uses.
  app = await createApp({
    home, port: 0, adapters: { fake, claude: fake, codex: fake, "acp:gemini": fake, "acp:antigravity": fake },
    browserAgent: { fallbackKind: "fake", timeouts: { baseMs: 5000, perActMs: 0, pollMs: 20 } },
    agentRun: { timeouts: opts.timeouts ?? { baseMs: 5000, perTurnMs: 0, pollMs: 20 }, maxDepth: opts.maxDepth, atOnce: opts.atOnce },
    titleGenerator: opts.titleGenerator,
  });
  const profile = new ProfilesStore(app.db).create({ name: "P", icon: "x", color: "#000" });
  const spacesStore = new SpacesStore(app.db, home);
  const space = spacesStore.create({ profileId: profile.id, name: "S", icon: "folder" });
  const parent = app.sessions.create({ spaceId: space.id, agentKind: opts.parentKind ?? "fake", projectId: null, model: null, effort: null, permissionMode: opts.parentMode ?? "default" });
  return { home, fake, spacesStore, profileId: profile.id, spaceId: space.id, folder: space.folderPath, parentId: parent.session.id };
}

/** Settings ▸ Agents ▸ Sub-agents can start their own, turned off: the one-level rule. */
const nestOff = () => new SettingsStore(app.db).set(SUBAGENTS_NEST_KEY, false);

const text = (r: CallToolResult): string =>
  r.content.filter((c): c is { type: "text"; text: string } => c.type === "text").map((c) => c.text).join("\n");

const childOf = (spaceId: string, parentId: string) => {
  const others = app.sessions.list(spaceId).filter((s) => s.id !== parentId);
  expect(others).toHaveLength(1);
  return others[0]!;
};

describe("agent_run — the delegated session", () => {
  it("creates a real, visible child session in the caller's space and returns its fenced final report + identity", async () => {
    const { spaceId, parentId } = await boot();
    const result = await app.agentRuns.run({ sessionId: parentId, spaceId }, { goal: "Write DONE.txt in the repo" });
    expect(result.isError).toBe(false);
    const child = childOf(spaceId, parentId);
    expect(child.spaceId).toBe(spaceId);
    expect(child.title).toBe("Write DONE.txt in the repo");
    const out = text(result);
    expect(out).toContain(child.id);            // the structured identity names the child
    expect(out).toContain(child.title);
    expect(out).toContain('"status":"done"');
    expect(out).toContain("FINAL: wrote the file, all done");
    expect(out).toMatch(/agent-output-[0-9a-f]{16}/); // fenced, attributed as a subagent's report
    expect(out).toContain("DELEGATED AGENT'S REPORT");
  });

  it("hands back a finished child's final report whole, however long, with its session link", async () => {
    // THE MUTANT: cut the report like a cut-short child's last message — the lead loses the end of it.
    const report = `REPORT-START ${"x".repeat(12_000)} REPORT-END`;
    const { spaceId, parentId } = await boot({ script: [{ on: "You are a delegated agent.", emit: [
      { kind: "text", text: "partial: reading" }, { kind: "text", text: report },
    ] }] });
    const out = text(await app.agentRuns.run({ sessionId: parentId, spaceId }, { goal: "go" }));
    const child = childOf(spaceId, parentId);
    expect(out).toContain(report);
    expect(out).not.toContain("partial: reading");
    expect(out).toContain(`realm://session/${child.id}`);
    expect(out).toContain(`session_read {"sessionId":"${child.id}","sinceSeq":0}`);
  });

  it("records the dispatch origin on the child — and on a browser_agent_run child too (the W2 Tasks-lens seam)", async () => {
    const { spaceId, parentId } = await boot({ script: [
      ...CHILD_SCRIPT,
      { on: "delegated browser agent", emit: [{ kind: "text", text: "FINAL: browsed" }] },
    ] });
    expect(app.sessions.get(parentId).dispatchedBy).toBeNull(); // user-created: no origin invented
    await app.agentRuns.run({ sessionId: parentId, spaceId }, { goal: "go" });
    const agentChild = childOf(spaceId, parentId);
    expect(agentChild.dispatchedBy).toEqual({ sessionId: parentId, kind: "agent_run" });
    await app.browserAgents.run({ sessionId: parentId, spaceId }, { goal: "browse" });
    const browserChild = app.sessions.list(spaceId).find((s) => s.id !== parentId && s.id !== agentChild.id)!;
    expect(browserChild.dispatchedBy).toEqual({ sessionId: parentId, kind: "browser_agent_run" });
  });

  it("refuses malformed arguments without creating anything", async () => {
    const { spaceId, parentId } = await boot();
    const result = await app.agentRuns.run({ sessionId: parentId, spaceId }, {});
    expect(result.isError).toBe(true);
    expect(text(result)).toContain("invalid arguments");
    expect(app.sessions.list(spaceId)).toHaveLength(1);
  });

  it("broadcasts session.agentOpened with the child's id and item, and stages the delegation preamble", async () => {
    const { fake, spaceId, parentId } = await boot({ parentKind: "claude", maxDepth: 2 });
    await app.agentRuns.run({ sessionId: parentId, spaceId }, { goal: "Refactor the parser" });
    expect(fake.seen).toHaveLength(1); // only the CHILD started
    const started = fake.seen[0]!;
    expect(started.systemContext).toContain("Delegated agent (Realm)");
    expect(started.systemContext).toContain("ONE goal, given in full in its first message");
    // The preamble states the REMAINING budget, not a flat prohibition. A depth-1 child under a
    // max of 2 has one level left, and telling it otherwise would cost the whole budget.
    expect(started.systemContext).toContain("only 1 level deeper");
    expect(started.systemContext).toContain("depth 1 of 2");
  });

  it("sends the brief once: in the child's first message, not again in its system context", async () => {
    // THE MUTANT: put child.goal back into the preamble — the child's first request carries it twice.
    const { fake, spaceId, parentId } = await boot({ parentKind: "claude" });
    const goal = "BRIEF-7f3: refactor the parser and keep every test green";
    await app.agentRuns.run({ sessionId: parentId, spaceId }, { goal });
    const child = childOf(spaceId, parentId);
    const first = app.sessions.events(child.id, 0, 500).map((e) => e.event).find((e) => e.type === "user_message");
    const firstRequest = `${fake.seen[0]!.systemContext}\n${first?.type === "user_message" ? first.payload.text : ""}`;
    expect(firstRequest.split(goal)).toHaveLength(2);
    expect(first?.type === "user_message" && first.payload.text).toContain(goal);
  });

  it.each(["codex", "acp:gemini"] as const)("keeps a %s child's goal in its preamble, which outlives a compaction it has no hook for", async (agentKind) => {
    // THE MUTANT: send every kind the goal in its first message only — a compacted Codex child loses its wording.
    const { fake, spaceId, parentId } = await boot({ parentKind: "claude" });
    const goal = `BRIEF-${agentKind}: keep the goal where a compaction cannot reach it`;
    await app.agentRuns.run({ sessionId: parentId, spaceId }, { goal, constraints: { agentKind } });
    expect(childOf(spaceId, parentId).agentKind).toBe(agentKind);
    expect(fake.seen[0]!.systemContext).toContain(goal);
  });

  it.each(["claude", "codex", "acp:gemini"] as const)("asks a %s child to open its report with the result in one sentence, after any verdict", async (agentKind) => {
    const { fake, spaceId, parentId } = await boot({ parentKind: "claude" });
    await app.agentRuns.run({ sessionId: parentId, spaceId }, { goal: "Check the parser", constraints: { agentKind } });
    expect(fake.seen[0]!.systemContext).toContain("Open that final message with one plain sentence stating the result, on its own line.");
    expect(fake.seen[0]!.systemContext).toContain("it goes first and the sentence right after it");
  });

  it("hands a compacted child its goal again, word for word, and nothing more on a resume", async () => {
    const { home, fake, spaceId, parentId } = await boot({ parentKind: "claude" });
    const goal = "BRIEF-9c1: rename the flag in Base.xcconfig\n  and keep   its spacing exactly\n";
    await app.agentRuns.run({ sessionId: parentId, spaceId }, { goal });
    const childId = childOf(spaceId, parentId).id;
    // THE MUTANT: drop the hook — a compacted child keeps only the summary's account of its task.
    // THE MUTANT: restate a changed goal — the exact wording is what the summary loses.
    expect(fake.seen[0]!.afterCompaction?.()).toBe(`Your conversation was compacted. The goal you were delegated, as it was given in your first message:\n\n${goal}`);
    expect(fake.seen[0]!.autoCompactWindow).toBeUndefined();

    await app.close();
    const again = new CaptureFake({ script: [{ on: "carry on", emit: [{ kind: "text", text: "ok" }] }], delayMs: 5 });
    app = await createApp({ home, port: 0, adapters: { fake: again, claude: again } });
    await app.sessions.send(childId, { text: "carry on", attachments: [] });
    await vi.waitFor(() => expect(again.sent).toEqual(["carry on"]));
    const resumed = again.seen[0]!;
    expect(resumed.resume).toBeTruthy();
    // THE MUTANT: re-send the brief on a resume — the conversation it resumes already holds it.
    expect(`${resumed.systemContext}\n${again.sent.join("\n")}`).not.toContain(goal);
    expect(resumed.afterCompaction?.()).toContain(goal);
  });

  it("does NOT stack the general capabilities preamble on top of the child's brief", async () => {
    const { fake, spaceId, parentId } = await boot({ parentKind: "claude" });
    await app.agentRuns.run({ sessionId: parentId, spaceId }, { goal: "Refactor the parser" });
    // THE MUTANT: compose the capabilities preamble for every session. A child spawned with one job
    // and a stated depth budget would then also read a general argument for spawning more agents,
    // beside the brief that just told it how deep it may go.
    expect(fake.seen[0]!.systemContext).not.toContain("This session runs in Realm");
  });

  it("tells a child it may start sub-agents of its own, with no depth stated, and to prefer doing the work", async () => {
    const { fake, spaceId, parentId } = await boot({ parentKind: "claude" });
    await app.agentRuns.run({ sessionId: parentId, spaceId }, { goal: "Refactor the parser" });
    expect(fake.seen[0]!.systemContext).toContain("You may start sub-agents of your own. Prefer doing the work yourself: every level is another agent the user has to follow.");
    expect(fake.seen[0]!.systemContext).not.toContain("Infinity");
    expect(fake.seen[0]!.systemContext).not.toContain("You cannot delegate");
  });

  it("with Sub-agents can start their own off, tells a child it cannot delegate, and that it shares the lead's mode", async () => {
    const { fake, spaceId, parentId } = await boot({ parentKind: "claude" });
    nestOff();
    await app.agentRuns.run({ sessionId: parentId, spaceId }, { goal: "Refactor the parser" });
    // THE MUTANT: hard-code the "you may delegate" branch and a depth-1 child is told it may spawn
    // agents that every server-side guard will then refuse.
    expect(fake.seen[0]!.systemContext).toContain("You cannot delegate: do the work yourself.");
    expect(fake.seen[0]!.systemContext).not.toContain("levels deeper");
    expect(fake.seen[0]!.systemContext).toContain("same permission mode as the session that started you");
  });
});

describe("sub-agents of sub-agents — on by default, warned about, never capped", () => {
  const descriptions = async (sessionId: string, spaceId: string) =>
    (await createRealmAgentProvider(app.browserAgents, { providerEnabled: () => true }, app.agentRuns).tools({ sessionId, spaceId }))
      .filter((t) => t.name === AGENT_RUN_TOOL_NAME || t.name === AGENT_START_TOOL_NAME).map((t) => t.description ?? "");
  const newest = (spaceId: string, known: Set<string>) => {
    const s = app.sessions.list(spaceId).find((x) => !known.has(x.id))!;
    known.add(s.id);
    return s;
  };

  it("lets a child's child's child start its own, with no depth limit", async () => {
    // THE MUTANT: the default back at one level, or any fixed depth.
    const { spaceId, parentId } = await boot();
    const known = new Set([parentId]);
    let caller = parentId;
    for (let depth = 1; depth <= 5; depth++) {
      const r = await app.agentRuns.run({ sessionId: caller, spaceId }, { goal: `level ${depth}` });
      expect(r.isError).toBe(false);
      const child = newest(spaceId, known);
      expect(child.dispatchedBy).toEqual({ sessionId: caller, kind: "agent_run" });
      expect(app.agentRuns.depthOf(child.id)).toBe(depth);
      expect(app.agentRuns.canDelegate(child.id)).toBe(true);
      caller = child.id;
    }
  });

  it("the tool text says so while it is on, and says the old rule while it is off", async () => {
    const { spaceId, parentId } = await boot();
    for (const d of await descriptions(parentId, spaceId)) {
      expect(d).toContain("A sub-agent may start sub-agents of its own. Prefer doing the work yourself");
      expect(d).not.toContain("cannot start sub-agents of its own");
    }
    nestOff();
    for (const d of await descriptions(parentId, spaceId)) {
      expect(d).toContain("A sub-agent cannot start sub-agents of its own");
      expect(d).not.toContain("may start sub-agents of its own");
    }
  });

  it("a browser-agent child still cannot start sub-agents, setting or not", async () => {
    const { spaceId, parentId } = await boot({ script: [{ on: "delegated browser agent", emit: [{ kind: "text", text: "FINAL: browsed" }] }] });
    await app.browserAgents.run({ sessionId: parentId, spaceId }, { goal: "browse" });
    const browserChild = childOf(spaceId, parentId);
    const refused = await app.agentRuns.start({ sessionId: browserChild.id, spaceId }, { goal: "escalate" });
    expect(refused.isError).toBe(true);
    expect(app.sessions.list(spaceId)).toHaveLength(2);
  });

  it("warns three levels down, in the result the caller reads, and still starts it", async () => {
    // THE MUTANT: drop the warning from the spawn result, or refuse instead of warning.
    const { spaceId, parentId } = await boot();
    const known = new Set([parentId]);
    let caller = parentId;
    for (let depth = 1; depth <= 2; depth++) {
      const r = text(await app.agentRuns.run({ sessionId: caller, spaceId }, { goal: `level ${depth}` }));
      expect(r).not.toContain("levels below");
      caller = newest(spaceId, known).id;
    }
    const third = await app.agentRuns.start({ sessionId: caller, spaceId }, { goal: "level 3" });
    expect(third.isError).toBe(false);
    expect(text(third)).toContain("This agent is 3 levels below the session the user is in.");
    expect(app.agentRuns.depthOf(newest(spaceId, known).id)).toBe(3);
  });

  it("counts the whole tree, from the session the user is in, in the warning", async () => {
    // THE MUTANT: count only the caller's own sub-agents, or only one level of the tree.
    const { spaceId, parentId } = await boot({ script: longScript(60), delayMs: 50 });
    for (let i = 0; i < 5; i++) await app.agentRuns.start({ sessionId: parentId, spaceId }, { goal: `lead's part ${i}` });
    const child = app.sessions.list(spaceId).find((x) => x.id !== parentId)!;
    for (let i = 0; i < 5; i++) await app.agentRuns.start({ sessionId: child.id, spaceId }, { goal: `child's part ${i}` });
    const grandchild = app.sessions.list(spaceId).find((x) => x.dispatchedBy?.sessionId === child.id)!;
    const tenRunning = await app.agentRuns.start({ sessionId: grandchild.id, spaceId }, { goal: "one more" });
    expect(text(tenRunning)).not.toContain("running in this tree");
    const elevenRunning = await app.agentRuns.start({ sessionId: grandchild.id, spaceId }, { goal: "and another" });
    expect(elevenRunning.isError).toBe(false);
    expect(text(elevenRunning)).toContain("11 sub-agents are running in this tree.");
    await app.sessions.interrupt(parentId, { subAgents: "too" });
  }, 20_000);

  it("a grandchild never gets a mode above its parent's, whatever it asks for", async () => {
    // THE MUTANT: cap a grandchild at the LEAD's mode instead of its own parent's.
    const { spaceId, parentId } = await boot({ parentMode: "bypassPermissions" });
    await app.agentRuns.run({ sessionId: parentId, spaceId }, { goal: "go", constraints: { permissionMode: "default" } });
    const child = childOf(spaceId, parentId);
    expect(child.permissionMode).toBe("default");
    await app.agentRuns.run({ sessionId: child.id, spaceId }, { goal: "deeper", constraints: { permissionMode: "bypassPermissions" } });
    const grandchild = app.sessions.list(spaceId).find((x) => x.id !== parentId && x.id !== child.id)!;
    expect(grandchild.permissionMode).toBe("default");
  });

  it("lowering the lead lowers a running grandchild too", async () => {
    // THE MUTANT: cascade one level only.
    const { spaceId, parentId } = await boot({ parentMode: "bypassPermissions", script: longScript(60), delayMs: 50 });
    await app.agentRuns.start({ sessionId: parentId, spaceId }, { goal: "lead's part" });
    const child = childOf(spaceId, parentId);
    await app.agentRuns.start({ sessionId: child.id, spaceId }, { goal: "child's part" });
    const grandchild = app.sessions.list(spaceId).find((x) => x.id !== parentId && x.id !== child.id)!;
    expect(grandchild.permissionMode).toBe("bypassPermissions");
    await app.sessions.setOptions(parentId, { permissionMode: "default" });
    expect(app.sessions.get(child.id).permissionMode).toBe("default");
    expect(app.sessions.get(grandchild.id).permissionMode).toBe("default");
    await app.sessions.interrupt(parentId, { subAgents: "too" });
  }, 20_000);

  it("a lead may stop and message only its own sub-agents, not theirs", async () => {
    // THE MUTANT: ownership by tree rather than by parent — a lead reaches past its child.
    const { spaceId, parentId } = await boot({ script: longScript(60), delayMs: 50 });
    await app.agentRuns.start({ sessionId: parentId, spaceId }, { goal: "lead's part" });
    const child = childOf(spaceId, parentId);
    await app.agentRuns.start({ sessionId: child.id, spaceId }, { goal: "child's part" });
    const grandchild = app.sessions.list(spaceId).find((x) => x.id !== parentId && x.id !== child.id)!;
    const stop = await app.agentRuns.stop({ sessionId: parentId, spaceId }, { handle: grandchild.id });
    expect(stop.isError).toBe(true);
    expect(text(stop)).toContain("is not one of your sub-agents");
    const send = await app.agentRuns.send({ sessionId: parentId, spaceId }, { handle: grandchild.id, message: "hi" });
    expect(send.isError).toBe(true);
    // Its own child may.
    const own = await app.agentRuns.stop({ sessionId: child.id, spaceId }, { handle: grandchild.id });
    expect(own.isError).toBe(false);
    await app.sessions.interrupt(parentId, { subAgents: "too" });
  }, 20_000);

  it("Stop all stops the whole tree under a lead and leaves the lead be", async () => {
    // The existing `sessions.interrupt(lead, { subAgents: "only" })`, reaching a grandchild.
    const { spaceId, parentId } = await boot({ script: longScript(60), delayMs: 50 });
    await app.agentRuns.start({ sessionId: parentId, spaceId }, { goal: "lead's part" });
    const child = childOf(spaceId, parentId);
    await app.agentRuns.start({ sessionId: child.id, spaceId }, { goal: "child's part" });
    const grandchild = app.sessions.list(spaceId).find((x) => x.id !== parentId && x.id !== child.id)!;
    await waitFor(() => app.sessions.get(grandchild.id).status === "running");
    await app.sessions.interrupt(parentId, { subAgents: "only" });
    await waitFor(() => app.sessions.get(child.id).status === "idle" && app.sessions.get(grandchild.id).status === "idle");
    expect(text(app.agentRuns.status({ sessionId: child.id, spaceId }))).toMatch(/^0 running/);
  }, 20_000);
});

describe("a child that ends in a plan — the plan is its report", () => {
  const PLAN = `# Plan\n\n${"One step the lead has to read. ".repeat(150)}`;
  const PLAN_SCRIPT: FakeScript = [{ on: "You are a delegated agent.", emit: [
    { kind: "plan", planId: "toolu_plan", text: PLAN },
    { kind: "tool", name: "ExitPlanMode", input: { plan: PLAN }, needsPermission: true, result: "approved" },
  ] }];

  it("hands the plan back whole to agent_run, and the child ends finished, never waiting on anyone", async () => {
    const { spaceId, parentId } = await boot({ script: PLAN_SCRIPT, parentMode: "plan" });
    const result = await app.agentRuns.run({ sessionId: parentId, spaceId }, { goal: "Plan the change" });
    expect(result.isError).toBe(false);
    const out = text(result);
    expect(out).toContain('"status":"done"');
    expect(out).toContain(PLAN);
    const child = childOf(spaceId, parentId);
    const events = app.sessions.events(child.id, 0, 200).map((e) => e.event);
    expect(events.some((e) => e.type === "permission_request")).toBe(false);
    expect(app.sessions.get(child.id)).toMatchObject({ permissionMode: "plan", status: "idle" });
  });

  it("hands it to agent_wait the same way, for a child started with agent_start", async () => {
    const { spaceId, parentId } = await boot({ script: PLAN_SCRIPT, parentMode: "plan" });
    const started = await app.agentRuns.start({ sessionId: parentId, spaceId }, { goal: "Plan the change" });
    expect(started.isError).toBe(false);
    const child = childOf(spaceId, parentId);
    const waited = await app.agentRuns.wait({ sessionId: parentId, spaceId }, { handles: [child.id] });
    expect(text(waited)).toContain(PLAN);
  });
});

describe("the child's mode — min(parent, requested), Full access included", () => {
  it("a Full access lead's child is born in Full access, and the result says so", async () => {
    // THE MUTANT: the old cap — a bypass parent's child turned into default, and every prompt it
    // raised piled up on the user (17 of 17 children of Full access leads in the user's own data).
    const { spaceId, parentId } = await boot({ parentMode: "bypassPermissions" });
    const result = await app.agentRuns.run({ sessionId: parentId, spaceId }, { goal: "go" });
    expect(childOf(spaceId, parentId).permissionMode).toBe("bypassPermissions");
    expect(text(result)).toContain("It runs in Full access, the same as you.");
  });

  it("holds a requested Full access to the lead's mode, and says it was capped", async () => {
    const { spaceId, parentId } = await boot({ parentMode: "default" });
    const result = await app.agentRuns.start({ sessionId: parentId, spaceId }, { goal: "go", constraints: { permissionMode: "bypassPermissions" } });
    expect(childOf(spaceId, parentId).permissionMode).toBe("default");
    expect(text(result)).toContain("Full access was requested; capped at your mode, Ask each time.");
    await app.agentRuns.wait({ sessionId: parentId, spaceId }, {});
  });

  it("writes how the mode came to be on the child's record", async () => {
    // THE MUTANT: no audit trail — nothing says why an agent is in Full access.
    const { spaceId, parentId } = await boot({ parentMode: "bypassPermissions" });
    await app.agentRuns.run({ sessionId: parentId, spaceId }, { goal: "go", constraints: { permissionMode: "acceptEdits" } });
    expect(app.agentRuns.record(childOf(spaceId, parentId).id)?.mode).toEqual({ requested: "acceptEdits", granted: "acceptEdits", inherited: false });
  });

  it("caps a requested mode at the parent's — a default parent cannot mint an acceptEdits child", async () => {
    const { spaceId, parentId } = await boot({ parentMode: "default" });
    await app.agentRuns.run({ sessionId: parentId, spaceId }, { goal: "go", constraints: { permissionMode: "acceptEdits" } });
    expect(childOf(spaceId, parentId).permissionMode).toBe("default");
  });

  it("carries the parent's mode when nothing is requested, and lets a request TIGHTEN it", async () => {
    const { spaceId, parentId } = await boot({ parentMode: "acceptEdits", script: [
      ...CHILD_SCRIPT,
    ] });
    await app.agentRuns.run({ sessionId: parentId, spaceId }, { goal: "go" });
    const first = childOf(spaceId, parentId);
    expect(first.permissionMode).toBe("acceptEdits");
    const r2 = await app.agentRuns.run({ sessionId: parentId, spaceId }, { goal: "go tighter", constraints: { permissionMode: "plan" } });
    expect(r2.isError).toBe(false);
    const second = app.sessions.list(spaceId).find((s) => s.id !== parentId && s.id !== first.id)!;
    expect(second.permissionMode).toBe("plan");
  });

  it("grants a requested `ask`, because ask is a TIGHTENING of the parent's default", async () => {
    // The mutant: leaving `ask` out of MODE_RANK. It falls to the unknown-mode fallback and ranks as
    // `default`, so it stops counting as tighter — the constraint is silently ignored and the child
    // that asked to be read-only is handed a mode that writes.
    const { spaceId, parentId } = await boot({ parentMode: "default", script: [...CHILD_SCRIPT] });
    await app.agentRuns.run({ sessionId: parentId, spaceId }, { goal: "go", constraints: { permissionMode: "ask" } });
    expect(childOf(spaceId, parentId).permissionMode).toBe("ask");
  });

  it("caps a child of an Ask parent at Ask, however much it asks for", async () => {
    const { spaceId, parentId } = await boot({ parentMode: "ask", script: [...CHILD_SCRIPT] });
    await app.agentRuns.run({ sessionId: parentId, spaceId }, { goal: "go", constraints: { permissionMode: "acceptEdits" } });
    expect(childOf(spaceId, parentId).permissionMode).toBe("ask");
  });
});

describe("the depth budget — a wall replaced by a countdown, enforced server-side", () => {
  it("with Sub-agents can start their own off, a child cannot start sub-agents — the old one level", async () => {
    // THE MUTANT: ignore the setting — every child keeps the agent_run family.
    const { spaceId, parentId } = await boot();
    nestOff();
    await app.agentRuns.run({ sessionId: parentId, spaceId }, { goal: "go" });
    const child = childOf(spaceId, parentId);
    expect(app.agentRuns.canDelegate(child.id)).toBe(false);
    const provider = createRealmAgentProvider(app.browserAgents, { providerEnabled: () => true }, app.agentRuns);
    expect(await provider.tools({ sessionId: child.id, spaceId })).toEqual([]);
    const refused = await app.agentRuns.start({ sessionId: child.id, spaceId }, { goal: "a grandchild" });
    expect(refused.isError).toBe(true);
    expect(app.sessions.list(spaceId)).toHaveLength(2);
  });

  it("a SPENT child lists no realm-agent tools and is refused by all three layers", async () => {
    // maxDepth 1 makes the first child a spent one, which is exactly the old depth-1 rule — so this
    // is the original recursion-guard test, re-pinned at the budget's edge instead of at depth 1.
    const { spaceId, parentId } = await boot({ maxDepth: 1 });
    await app.agentRuns.run({ sessionId: parentId, spaceId }, { goal: "go" });
    const child = childOf(spaceId, parentId);

    // The child is registered — the seam app.ts's gateway closure turns into { exclude: ["realm-agent"] }.
    expect(app.agentRuns.isChild(child.id)).toBe(true);
    expect(app.agentRuns.isChild(parentId)).toBe(false);
    expect(app.agentRuns.canDelegate(child.id)).toBe(false);
    // NOT the browser child's only-mode restriction: the agent child keeps the full surface.
    expect(app.browserAgents.sessionToolset(child.id)).toBeNull();

    // The provider's own belt, independent of the gateway toolset shape:
    const provider = createRealmAgentProvider(app.browserAgents, { providerEnabled: () => true }, app.agentRuns);
    expect(await provider.tools({ sessionId: child.id, spaceId })).toEqual([]);
    expect((await provider.tools({ sessionId: parentId, spaceId })).map((t) => t.name))
      .toEqual([RUN_TOOL_NAME, AGENT_RUN_TOOL_NAME, AGENT_START_TOOL_NAME, AGENT_WAIT_TOOL_NAME, AGENT_STATUS_TOOL_NAME, AGENT_SEND_TOOL_NAME, AGENT_STOP_TOOL_NAME]);
    for (const tool of [AGENT_RUN_TOOL_NAME, AGENT_START_TOOL_NAME, RUN_TOOL_NAME]) {
      const refused = await provider.call({ sessionId: child.id, spaceId }, tool, { goal: "spawn another" });
      expect(refused.isError).toBe(true);
      expect(text(refused)).toContain("depth-1");
    }
    // The service's innermost check, even if both outer layers were lost:
    for (const spawn of [app.agentRuns.run, app.agentRuns.start]) {
      const direct = await spawn.call(app.agentRuns, { sessionId: child.id, spaceId }, { goal: "spawn another" });
      expect(direct.isError).toBe(true);
      expect(text(direct)).toContain("maximum delegation depth");
    }
    // No grandchild session appeared.
    expect(app.sessions.list(spaceId)).toHaveLength(2);
  });

  it("a child WITH budget may delegate — and its grandchild, now spent, may not", async () => {
    // THE MUTANT this kills: keep the flat `isChild` refusal in spawn() and the budget is decorative —
    // every child is still a leaf, and MAX_DELEGATION_DEPTH means nothing.
    const { spaceId, parentId } = await boot({ maxDepth: 2 });
    await app.agentRuns.run({ sessionId: parentId, spaceId }, { goal: "level one" });
    const child = childOf(spaceId, parentId);
    expect(app.agentRuns.depthOf(child.id)).toBe(1);
    expect(app.agentRuns.canDelegate(child.id)).toBe(true);

    const grand = await app.agentRuns.run({ sessionId: child.id, spaceId }, { goal: "level two" });
    expect(grand.isError).toBe(false);
    const grandchild = app.sessions.list(spaceId).find((x) => x.id !== parentId && x.id !== child.id)!;
    expect(grandchild.dispatchedBy).toEqual({ sessionId: child.id, kind: "agent_run" });
    expect(app.agentRuns.depthOf(grandchild.id)).toBe(2);
    expect(app.agentRuns.canDelegate(grandchild.id)).toBe(false);

    const greatGrand = await app.agentRuns.run({ sessionId: grandchild.id, spaceId }, { goal: "level three" });
    expect(greatGrand.isError).toBe(true);
    expect(text(greatGrand)).toContain("maximum delegation depth");
    expect(app.sessions.list(spaceId)).toHaveLength(3);
  });

  it("a budgeted child gets the agent_run family and NOTHING else — no browser agent, no review, no peer questions", async () => {
    // The budget buys delegation, not the whole delegating surface: browser agents, reviews and
    // interjections all assume the caller is the human's own session.
    const { spaceId, parentId } = await boot({ maxDepth: 2 });
    await app.agentRuns.run({ sessionId: parentId, spaceId }, { goal: "go" });
    const child = childOf(spaceId, parentId);
    const provider = createRealmAgentProvider(app.browserAgents, { providerEnabled: () => true }, app.agentRuns);
    expect((await provider.tools({ sessionId: child.id, spaceId })).map((t) => t.name))
      .toEqual([AGENT_RUN_TOOL_NAME, AGENT_START_TOOL_NAME, AGENT_WAIT_TOOL_NAME, AGENT_STATUS_TOOL_NAME, AGENT_SEND_TOOL_NAME, AGENT_STOP_TOOL_NAME]);
    const refused = await provider.call({ sessionId: child.id, spaceId }, RUN_TOOL_NAME, { goal: "browse" });
    expect(refused.isError).toBe(true);
    expect(text(refused)).toContain("the delegating session's to open");
    // And the gateway keeps the provider visible for it — the closure must not exclude a budgeted child.
    expect(app.sessions.list(spaceId)).toHaveLength(2);
  });

  it("a persisted record with no depth field reads as depth 1 — never as a root with a fresh budget", async () => {
    // Records written before the budget existed. THE MUTANT: default the missing field to 0, and every
    // pre-existing child silently becomes a root that can delegate MAX_DELEGATION_DEPTH levels again.
    const { spaceId, parentId } = await boot({ maxDepth: 1 });
    await app.agentRuns.run({ sessionId: parentId, spaceId }, { goal: "go" });
    const child = childOf(spaceId, parentId);
    const key = `agentRun.child:${child.id}`;
    const settings = new SettingsStore(app.db);
    const stored = settings.get(key) as Record<string, unknown>;
    delete stored.depth;
    settings.set(key, stored);
    expect(app.agentRuns.depthOf(child.id)).toBe(1);
    expect(app.agentRuns.canDelegate(child.id)).toBe(false);
  });

  it("through the REAL gateway, a SPENT child's tools/list has the full surface minus realm-agent — app.ts's closure, not a stub", async () => {
    const { spaceId, parentId } = await boot({ maxDepth: 1 });
    await app.agentRuns.run({ sessionId: parentId, spaceId }, { goal: "go" });
    const child = childOf(spaceId, parentId);
    const connectAs = async (sessionId: string): Promise<Client> => {
      const cfg = app.gateway.register(sessionId, spaceId) as Extract<McpServerConfig, { url: string }>;
      const client = new Client({ name: "t", version: "1.0.0" }, { capabilities: {} });
      await client.connect(new StreamableHTTPClientTransport(new URL(cfg.url), { requestInit: { headers: cfg.headers } }));
      return client;
    };
    const asChild = await connectAs(child.id);
    const childTools = (await asChild.listTools()).tools.map((t) => t.name);
    expect(childTools.some((n) => n.startsWith("realm-agent__"))).toBe(false);   // the recursion mutant
    expect(childTools.some((n) => n.startsWith("realm-browser__"))).toBe(true);  // the normal surface stays
    // The GATEWAY layer must refuse the call itself — its exclude-mode block, distinguishable from
    // the provider's own belt ("may not delegate further"): if this wording is missing, the app.ts
    // closure stopped excluding and only the inner layers caught it.
    const blocked = (await asChild.callTool({ name: `realm-agent__${AGENT_RUN_TOOL_NAME}`, arguments: { goal: "grandchild" } })) as CallToolResult;
    expect(blocked.isError).toBe(true);
    expect(text(blocked)).toContain("not available to this delegated session");
    await asChild.close();
    const asParent = await connectAs(parentId);
    const parentTools = (await asParent.listTools()).tools.map((t) => t.name);
    await asParent.close();
    expect(parentTools).toContain(`realm-agent__${AGENT_RUN_TOOL_NAME}`);
    expect(parentTools).toContain(`realm-agent__${AGENT_START_TOOL_NAME}`);
    expect(parentTools).toContain(`realm-agent__${RUN_TOOL_NAME}`);
  });

  it("through the REAL gateway, a BUDGETED child keeps realm-agent but sees only the agent_run family", async () => {
    // The other half of app.ts's closure: `spentChild` must be a DEPTH question, not `isChild`. THE
    // MUTANT: leave the old `agentRuns?.isChild(...)` there and a budgeted child loses the provider
    // at the gateway, so the whole budget is unreachable no matter what the service allows.
    const { spaceId, parentId } = await boot({ maxDepth: 2 });
    await app.agentRuns.run({ sessionId: parentId, spaceId }, { goal: "go" });
    const child = childOf(spaceId, parentId);
    const cfg = app.gateway.register(child.id, spaceId) as Extract<McpServerConfig, { url: string }>;
    const client = new Client({ name: "t", version: "1.0.0" }, { capabilities: {} });
    await client.connect(new StreamableHTTPClientTransport(new URL(cfg.url), { requestInit: { headers: cfg.headers } }));
    const names = (await client.listTools()).tools.map((t) => t.name).filter((n) => n.startsWith("realm-agent__"));
    await client.close();
    expect(names).toEqual([AGENT_RUN_TOOL_NAME, AGENT_START_TOOL_NAME, AGENT_WAIT_TOOL_NAME, AGENT_STATUS_TOOL_NAME, AGENT_SEND_TOOL_NAME, AGENT_STOP_TOOL_NAME, "agent_reply"].map((n) => `realm-agent__${n}`));
  });

  it("a BROWSER-agent child cannot call agent_run either", async () => {
    const { spaceId, parentId } = await boot({ script: [
      { on: "delegated browser agent", emit: [{ kind: "text", text: "FINAL: browsed" }] },
    ] });
    await app.browserAgents.run({ sessionId: parentId, spaceId }, { goal: "browse" });
    const browserChild = childOf(spaceId, parentId);
    const refused = await app.agentRuns.run({ sessionId: browserChild.id, spaceId }, { goal: "escalate" });
    expect(refused.isError).toBe(true);
    expect(text(refused)).toContain("depth-1");
    expect(app.sessions.list(spaceId)).toHaveLength(2);
  });

  it("the child's record — and with it the exclusion and skill narrowing — survives a server restart", async () => {
    const { home, spaceId, parentId } = await boot();
    addSkill(home, "alpha");
    await app.agentRuns.run({ sessionId: parentId, spaceId }, { goal: "go", constraints: { skills: ["alpha"] } });
    const childId = childOf(spaceId, parentId).id;
    await app.close();
    app = await createApp({ home, port: 0, adapters: { fake: new FakeAdapter({ script: [] }) } });
    expect(app.agentRuns.isChild(childId)).toBe(true);
    expect(app.agentRuns.skillsFilter(childId)).toEqual(["alpha"]);
  });

  it("deleting the child session forgets its record — the restriction dies with it", async () => {
    const { spaceId, parentId } = await boot();
    await app.agentRuns.run({ sessionId: parentId, spaceId }, { goal: "go" });
    const childId = childOf(spaceId, parentId).id;
    await app.sessions.delete(childId);
    expect(app.agentRuns.isChild(childId)).toBe(false);
    expect(app.agentRuns.skillsFilter(childId)).toBeNull();
  });
});

describe("skills narrowing — subset of the space's enabled set, refused loudly otherwise", () => {
  it("refuses a skill id the space never enabled, creating NOTHING (the superset mutant)", async () => {
    const { home, spaceId, parentId } = await boot();
    addSkill(home, "alpha");
    const result = await app.agentRuns.run({ sessionId: parentId, spaceId }, { goal: "go", constraints: { skills: ["alpha", "ghost"] } });
    expect(result.isError).toBe(true);
    expect(text(result)).toContain("ghost");
    expect(text(result)).toContain("subset");
    expect(app.sessions.list(spaceId)).toHaveLength(1);
  });

  it("stages ONLY the named subset for the child, under a per-session stage — the space's shared stage untouched", async () => {
    const { home, fake, spaceId, parentId } = await boot({ parentKind: "claude" });
    addSkill(home, "alpha");
    addSkill(home, "beta");
    await app.agentRuns.run({ sessionId: parentId, spaceId }, { goal: "go", constraints: { skills: ["alpha"] } });
    const child = childOf(spaceId, parentId);
    expect(fake.seen).toHaveLength(1);
    const started = fake.seen[0]!;
    expect(started.skills).toBeDefined();
    expect(readdirSync(started.skills!.root)).toEqual(["alpha"]); // not beta, not the bundled browsing skill
    expect(started.skills!.root).toContain(child.id);             // session-keyed stage, not the space's
  });

  it("without a skills constraint the child gets the space's FULL enabled set", async () => {
    const { home, fake, spaceId, parentId } = await boot({ parentKind: "claude" });
    addSkill(home, "alpha");
    await app.agentRuns.run({ sessionId: parentId, spaceId }, { goal: "go" });
    expect(fake.seen).toHaveLength(1);
    const staged = readdirSync(fake.seen[0]!.skills!.root);
    expect(staged).toContain("alpha");
    expect(staged).toContain("browsing"); // the bundled skill — full set, no browser-agent narrowing
  });
});

describe("environments — named, fresh worktree, or the space primary", () => {
  it("runs the child in a NAMED existing environment — born with it, no rebind", async () => {
    const { spaceId, folder, parentId } = await boot();
    initRepo(folder);
    const envs = new EnvironmentsStore(app.db);
    const primary = envs.ensurePrimary(spaceId);
    const other = envs.create({ spaceId, path: join(folder, ".."), kind: "checkout", branch: null });
    const result = await app.agentRuns.run({ sessionId: parentId, spaceId }, { goal: "go", constraints: { environmentId: other.id } });
    expect(result.isError).toBe(false);
    const child = childOf(spaceId, parentId);
    expect(child.environmentId).toBe(other.id);
    expect(child.environmentId).not.toBe(primary.id);
    expect(child.cwd).toBe(other.path);
  });

  it("REFUSES an environment belonging to another space, creating nothing", async () => {
    const { spacesStore, profileId, spaceId, parentId } = await boot();
    const spaceB = spacesStore.create({ profileId, name: "B", icon: "folder" });
    const foreign = new EnvironmentsStore(app.db).ensurePrimary(spaceB.id);
    const result = await app.agentRuns.run({ sessionId: parentId, spaceId }, { goal: "go", constraints: { environmentId: foreign.id } });
    expect(result.isError).toBe(true);
    // The SERVICE's own guard, not the store's backstop wording — both write paths must refuse.
    expect(text(result)).toContain("runs only in its caller's own space");
    expect(app.sessions.list(spaceId)).toHaveLength(1);
    expect(app.sessions.list(spaceB.id)).toHaveLength(0);
  });

  it("starts with the lead's lowered access when it changes during worktree creation", async () => {
    const { spaceId, parentId, fake } = await boot({ parentMode: "bypassPermissions" });
    const environment = new EnvironmentsStore(app.db).ensurePrimary(spaceId);
    const startPoint = vi.spyOn(EnvironmentService.prototype, "startPoint").mockResolvedValueOnce(null);
    const createWorktree = vi.spyOn(EnvironmentService.prototype, "createWorktree").mockImplementationOnce(async () => {
      await app.sessions.setOptions(parentId, { permissionMode: "default" });
      return environment;
    });
    try {
      const run = await app.agentRuns.run({ sessionId: parentId, spaceId }, {
        goal: "go",
        constraints: { newWorktree: true, agentKind: "acp:gemini" },
      });
      expect(run.isError).toBe(false);
      expect(createWorktree).toHaveBeenCalledOnce();
      expect(childOf(spaceId, parentId).permissionMode).toBe("default");
      expect(fake.seen.map((options) => options.permissionMode)).toEqual(["default"]);
    } finally {
      startPoint.mockRestore();
      createWorktree.mockRestore();
    }
  });

  it("newWorktree creates a fresh worktree via the Plan 7 path and the child runs INSIDE it", async () => {
    const { home, spaceId, folder, parentId } = await boot();
    initRepo(folder);
    const result = await app.agentRuns.run({ sessionId: parentId, spaceId }, { goal: "go", constraints: { newWorktree: "fix-login" } });
    expect(result.isError).toBe(false);
    const child = childOf(spaceId, parentId);
    const env = new EnvironmentsStore(app.db).get(child.environmentId)!;
    expect(env.kind).toBe("worktree");
    expect(env.path).toBe(join(home, "worktrees", spaceId, "fix-login"));
    expect(child.cwd).toBe(env.path);
    expect(git(env.path, "rev-parse", "--abbrev-ref", "HEAD").trim()).toMatch(/fix-login/);
  });

  it("newWorktree: true names the worktree's branch after the sub-agent's title", async () => {
    // THE MUTANT: the worktree named from the goal's first line — "realm/you-are-implementing-a-…".
    const { spaceId, folder, parentId } = await boot();
    initRepo(folder);
    await app.agentRuns.run({ sessionId: parentId, spaceId }, { title: "Meta ads: Hallow", goal: "You are researching paid social.\nFind Hallow's ads", constraints: { newWorktree: true } });
    const env = new EnvironmentsStore(app.db).get(childOf(spaceId, parentId).environmentId)!;
    expect(env.branch).toMatch(/meta-ads-hallow$/);
    expect(env.path).toContain("meta-ads-hallow");
  });

  it("newWorktree: true titles the worktree from the goal's first words", async () => {
    const { spaceId, folder, parentId } = await boot();
    initRepo(folder);
    const result = await app.agentRuns.run({ sessionId: parentId, spaceId }, { goal: "Sort the imports\nand more detail", constraints: { newWorktree: true } });
    expect(result.isError).toBe(false);
    const child = childOf(spaceId, parentId);
    const env = new EnvironmentsStore(app.db).get(child.environmentId)!;
    expect(env.kind).toBe("worktree");
    expect(env.path).toContain("sort-the-imports");
  });

  it("a space that is not a git repository refuses newWorktree with git's real reason, creating nothing", async () => {
    const { spaceId, parentId } = await boot();
    const result = await app.agentRuns.run({ sessionId: parentId, spaceId }, { goal: "go", constraints: { newWorktree: true } });
    expect(result.isError).toBe(true);
    expect(text(result)).toContain("not a git repository");
    expect(app.sessions.list(spaceId)).toHaveLength(1);
  });

  /** `folder` becomes a clone of a repository whose main has since gained 60 files. */
  function initBehind(folder: string): { remote: string; old: string; latest: string } {
    const remote = tempDir("realm-ar-remote-");
    initRepo(remote);
    git(folder, "clone", "-q", remote, ".");
    const old = git(folder, "rev-parse", "HEAD").trim();
    for (let i = 0; i < 60; i++) writeFileSync(join(remote, `new${String(i).padStart(2, "0")}.txt`), "x\n");
    git(remote, "add", "."); git(remote, "commit", "-m", "sixty files");
    return { remote, old, latest: git(remote, "rev-parse", "HEAD").trim() };
  }

  it("starts a worktree from the latest main when the folder is behind it, and says so", async () => {
    // THE MUTANTS: the worktree branched off the folder's HEAD; origin/main read without a fetch.
    const { spaceId, folder, parentId } = await boot();
    const { old, latest } = initBehind(folder);
    const ctx = { sessionId: parentId, spaceId };
    const started = text(await app.agentRuns.start(ctx, { goal: "go", constraints: { newWorktree: true } }));
    expect(started).toContain(`Its worktree starts from origin/main at ${latest.slice(0, 7)} (this space's folder is 1 commit behind it).`);
    expect(git(childOf(spaceId, parentId).cwd!, "rev-parse", "HEAD").trim()).toBe(latest);
    expect(git(folder, "rev-parse", "HEAD").trim()).toBe(old);
    await app.agentRuns.wait(ctx, {});
  });

  it("starts from the folder when it has commits main lacks, and says how many", async () => {
    // THE MUTANT: the latest main used whatever the folder holds — the lead's own commits left out.
    const { spaceId, folder, parentId } = await boot();
    initBehind(folder);
    git(folder, "checkout", "-qb", "feature");
    git(folder, "commit", "-q", "--allow-empty", "-m", "the lead's");
    const own = git(folder, "rev-parse", "HEAD").trim();
    const out = text(await app.agentRuns.run({ sessionId: parentId, spaceId }, { goal: "go", constraints: { newWorktree: true } }));
    expect(out).toContain(`Its worktree starts from this space's folder, feature at ${own.slice(0, 7)} (1 commit of its own, 1 commit behind origin/main).`);
    expect(git(childOf(spaceId, parentId).cwd!, "rev-parse", "HEAD").trim()).toBe(own);
  });

  it("starts from the base it is given, and refuses one with no fresh worktree or no such commit", async () => {
    // THE MUTANT: constraints.base dropped, so the child starts from main whatever was asked.
    const { spaceId, folder, parentId } = await boot();
    const { old } = initBehind(folder);
    const ctx = { sessionId: parentId, spaceId };
    const alone = await app.agentRuns.start(ctx, { goal: "go", constraints: { base: old } });
    expect(alone.isError).toBe(true);
    expect(text(alone)).toContain("needs constraints.newWorktree");
    const missing = await app.agentRuns.start(ctx, { goal: "go", constraints: { newWorktree: true, base: "nope" } });
    expect(missing.isError).toBe(true);
    expect(text(missing)).toContain("nope is not a branch or commit in this repository");
    expect(app.sessions.list(spaceId)).toHaveLength(1);
    const out = text(await app.agentRuns.run(ctx, { goal: "go", constraints: { newWorktree: true, base: old } }));
    expect(out).toContain(`Its worktree starts from ${old.slice(0, 7)}, as asked.`);
    expect(git(childOf(spaceId, parentId).cwd!, "rev-parse", "HEAD").trim()).toBe(old);
  });

  it("reports only the child's own files when it moves to a newer main", async () => {
    // THE MUTANT: the report diffed against where the child started — main's 60 files in it.
    const { spaceId, folder, parentId } = await boot({ delayMs: 400 });
    const { old } = initBehind(folder);
    const pending = app.agentRuns.run({ sessionId: parentId, spaceId }, { goal: "go", constraints: { newWorktree: true, base: old } });
    await waitFor(() => app.sessions.list(spaceId).length === 2);
    const cwd = childOf(spaceId, parentId).cwd!;
    await waitFor(() => app.sessions.events(childOf(spaceId, parentId).id, 0, 500).some((e) => e.event.type === "assistant_text"));
    git(cwd, "fetch", "-q", "origin", "main"); git(cwd, "checkout", "-q", "-B", "work", "origin/main");
    writeFileSync(join(cwd, "mine.txt"), "x\n");
    git(cwd, "add", "."); git(cwd, "commit", "-m", "mine");
    expect(text(await pending)).toContain("Files changed (1, from git status of its own worktree):\n- mine.txt");
  }, 20_000);

  it("gives a long list from git a count and the command that lists all of it", async () => {
    // THE MUTANT: a command that names another base, or leaves out files git does not track.
    const { spaceId, folder, parentId } = await boot({ delayMs: 400 });
    initRepo(folder);
    const pending = app.agentRuns.run({ sessionId: parentId, spaceId }, { goal: "go", constraints: { newWorktree: true } });
    await waitFor(() => app.sessions.list(spaceId).length === 2);
    const cwd = childOf(spaceId, parentId).cwd!;
    for (let i = 0; i < 44; i++) writeFileSync(join(cwd, `t${i}.txt`), "x\n");
    git(cwd, "add", "."); git(cwd, "commit", "-m", "many");
    writeFileSync(join(cwd, "untracked.txt"), "x\n");
    const out = text(await pending);
    expect(out).toContain("Files changed (45, from git status of its own worktree):");
    const command = /- and 5 more; list them all with: (.+)$/m.exec(out)![1]!;
    const listed = execFileSync("sh", ["-c", command], { encoding: "utf8" }).trim().split("\n");
    expect(listed).toHaveLength(45);
    expect(listed).toContain("untracked.txt");
  }, 20_000);

  it("refuses environmentId + newWorktree together", async () => {
    const { spaceId, parentId } = await boot();
    const env = new EnvironmentsStore(app.db).ensurePrimary(spaceId);
    const result = await app.agentRuns.run({ sessionId: parentId, spaceId }, { goal: "go", constraints: { environmentId: env.id, newWorktree: true } });
    expect(result.isError).toBe(true);
    expect(text(result)).toContain("mutually exclusive");
    expect(app.sessions.list(spaceId)).toHaveLength(1);
  });

  it("neither constraint → the child runs in the space's primary", async () => {
    const { spaceId, folder, parentId } = await boot();
    await app.agentRuns.run({ sessionId: parentId, spaceId }, { goal: "go" });
    const child = childOf(spaceId, parentId);
    expect(child.cwd).toBe(folder);
    expect(child.environmentId).toBe(new EnvironmentsStore(app.db).ensurePrimary(spaceId).id);
  });
});

describe("cancellation, budgets, and the one-run rule", () => {
  it("interrupting the PARENT cancels the run and interrupts the child, returning whatever partial text exists", async () => {
    const { spaceId, parentId } = await boot({ script: longScript(60), delayMs: 50 });
    const running = app.agentRuns.run({ sessionId: parentId, spaceId }, { goal: "go" });
    await waitFor(() => app.sessions.list(spaceId).length === 2);
    const child = childOf(spaceId, parentId);
    await waitFor(() => app.sessions.get(child.id).status === "running");
    await app.sessions.interrupt(parentId);
    const result = await running;
    expect(result.isError).toBe(true);
    expect(text(result)).toContain("delegating session was interrupted");
    expect(text(result)).toContain("Partial output");
    expect(text(result)).toContain('"status":"cancelled"');
    await waitFor(() => app.sessions.get(child.id).status === "idle");
  });

  it("a child the USER stops is reported as stopped, never as finished", async () => {
    // The stop winds the child down to idle holding its partial text, which is what a finish looks
    // like, and the parent was told "Delegated agent finished." with status done — the lead then acts
    // on half a job as though it were the whole one. THE MUTANT: drop the engine's stop check.
    const { spaceId, parentId } = await boot({ script: longScript(60), delayMs: 50 });
    const wire = await listen();
    const running = app.agentRuns.run({ sessionId: parentId, spaceId }, { goal: "go" });
    await waitFor(() => app.sessions.list(spaceId).length === 2);
    const child = childOf(spaceId, parentId);
    await waitFor(() => app.sessions.events(child.id, 0, 500).some((e) => e.event.type === "assistant_text"));
    await app.sessions.interrupt(child.id); // the child's own stop — not the parent's
    const result = await running;
    expect(result.isError).toBe(true);
    expect(text(result)).toContain("stopped by the user before it finished");
    expect(text(result)).not.toContain("Delegated agent finished");
    expect(text(result)).toContain('"status":"stopped"');
    // What it had said by the stop still reaches the lead, as the partial it is.
    expect(text(result)).toMatch(/Partial output: [\s\S]*(partial: starting|step \d+)/);
    // And the renderer is told the same thing, so the pane of a child someone stopped stays put.
    await waitFor(() => settlesOf(wire.frames, child.id).length === 1);
    expect(settlesOf(wire.frames, child.id)[0]!.payload.outcome).toBe("stopped");
    wire.close();
  });

  it("a run that exceeds its budget is reported as timed out (with partial text) and the child is interrupted", async () => {
    const { spaceId, parentId } = await boot({ script: longScript(60), delayMs: 50, timeouts: { baseMs: 400, perTurnMs: 0, pollMs: 20 } });
    const result = await app.agentRuns.run({ sessionId: parentId, spaceId }, { goal: "go" });
    expect(result.isError).toBe(true);
    expect(text(result)).toContain("timed out");
    expect(text(result)).toContain("Partial output");
    const child = childOf(spaceId, parentId);
    await waitFor(() => app.sessions.get(child.id).status === "idle");
  });

  it("timeoutMs overrides the maxTurns scaling wholesale", async () => {
    const { spaceId, parentId } = await boot({ script: longScript(400), delayMs: 50, timeouts: { baseMs: 60_000, perTurnMs: 60_000, pollMs: 20 } });
    const result = await app.agentRuns.run({ sessionId: parentId, spaceId }, { goal: "go", constraints: { timeoutMs: 5_000 } });
    expect(result.isError).toBe(true);
    expect(text(result)).toContain("timed out");
  }, 15_000);

  it("a parent BLOCKED in agent_run still cannot open a browser agent — hasRun's meaning is unchanged", async () => {
    // The pre-parallel invariant, kept exactly: `hasRun` means "blocked inside a delegation call",
    // and a blocking agent_run is still that. Its wording predates the engine and must not drift.
    const { spaceId, parentId } = await boot({ script: longScript(60), delayMs: 50 });
    const first = app.agentRuns.run({ sessionId: parentId, spaceId }, { goal: "go" });
    await waitFor(() => app.sessions.list(spaceId).length === 2);
    const secondBrowser = await app.browserAgents.run({ sessionId: parentId, spaceId }, { goal: "browse too" });
    expect(secondBrowser.isError).toBe(true);
    expect(text(secondBrowser)).toContain("already has a browser agent running");
    await app.sessions.interrupt(parentId);
    await first;
  });

  it("a browser agent and a question to a peer are not held in line: only agent_run and agent_start wait", async () => {
    const { spaceId, parentId } = await boot({ delayMs: 50, atOnce: 1, script: [...longScript(60), { on: "delegated browser agent", emit: [{ kind: "text", text: "browsed" }] }] });
    await app.agentRuns.start({ sessionId: parentId, spaceId }, { goal: "holds the slot" });
    const browsed = await app.browserAgents.run({ sessionId: parentId, spaceId }, { goal: "browse" });
    expect(browsed.isError).toBe(false);
    await app.sessions.interrupt(parentId);
  });
});

/**
 * Waiting for the Mac: past what the machine runs at once a sub-agent is accepted and waits its turn.
 * The order it waits in is `engine.test.ts`'s; this is what waiting means for the child, its lead and
 * everything that can reach either of them.
 */
describe("a sub-agent that waits its turn", () => {
  /** One slot, taken by a child that works until it is stopped. */
  const full = async (opts: Parameters<typeof boot>[0] = {}) => {
    const b = await boot({ delayMs: 50, atOnce: 1, script: [
      { on: "HOLD", emit: Array.from({ length: 200 }, (_, i) => ({ kind: "text" as const, text: `step ${i}` })) },
      ...CHILD_SCRIPT,
    ], ...opts });
    const ctx = { sessionId: b.parentId, spaceId: b.spaceId };
    const holder = handleIn(text(await app.agentRuns.start(ctx, { goal: "HOLD" })));
    return { ...b, ctx, holder };
  };
  const userMessages = (id: string) => app.sessions.events(id, 0, 500).flatMap((e) => (e.event.type === "user_message" ? [e.event.payload.text] : []));

  it("is accepted, listed and says so, and gets its goal when the slot opens", async () => {
    const { ctx, spaceId, holder } = await full();
    const started = await app.agentRuns.start(ctx, { goal: "Write DONE.txt" });
    // THE MUTANT: a refusal, which an agent has to notice, remember and try again.
    expect(started.isError).toBe(false);
    expect(text(started)).toContain("waiting for the Mac, next in line");
    expect(text(started)).toContain("1 delegated agent running and 1 waiting for the Mac");
    const id = handleIn(text(started));
    expect(app.sessions.list(spaceId).map((s) => s.id)).toContain(id);
    expect(userMessages(id)).toEqual([]);
    expect(text(app.agentRuns.status(ctx))).toContain(`${id}: waiting for the Mac, next in line`);
    expect(app.agentRuns.record(id)).toMatchObject({ waiting: true });

    await app.sessions.interrupt(holder);
    const collected = await app.agentRuns.wait(ctx, { handles: [id], timeoutMs: 20_000 });
    expect(collected.isError).toBe(false);
    expect(text(collected)).toContain("FINAL: wrote the file, all done");
    expect(userMessages(id)[0]).toContain("Write DONE.txt");
    expect(app.agentRuns.record(id)?.waiting).toBeUndefined();
  }, 30_000);

  it("agent_run waits the same way, says so as it waits, and reports when the child is done", async () => {
    const { ctx, holder } = await full();
    const said: string[] = [];
    const run = app.agentRuns.run({ ...ctx, progress: (line: string) => { said.push(line); } }, { goal: "Write DONE.txt" });
    await waitFor(() => said.some((l) => l.includes("waiting for the Mac, next in line")));
    await app.sessions.interrupt(holder);
    const result = await run;
    expect(result.isError).toBe(false);
    expect(text(result)).toContain("FINAL: wrote the file, all done");
  }, 30_000);

  it("its working time starts when it does, not while it waits", async () => {
    // THE MUTANT: count from when it was asked for. The wait here is longer than the whole budget.
    const { ctx, holder } = await full();
    const id = handleIn(text(await app.agentRuns.start(ctx, { goal: "Write DONE.txt", constraints: { timeoutMs: 5_000 } })));
    const record = app.agentRuns.record(id)!;
    expect(app.agentRuns.working(record, id)).toBeNull();
    await new Promise((r) => setTimeout(r, 5_200));
    await app.sessions.interrupt(holder);
    const collected = await app.agentRuns.wait(ctx, { handles: [id], timeoutMs: 20_000 });
    expect(text(collected)).toContain("FINAL: wrote the file, all done");
    const settled = app.agentRuns.record(id)!;
    expect(settled.outcome).toBe("done");
    expect(settled.workedMs!).toBeLessThan(5_000);
    expect(settled.startedAt!).toBeGreaterThan(record.startedAt! + 5_000);
  }, 40_000);

  it("its worktree is made when it starts, from the main branch as it is then", async () => {
    const { ctx, spaceId, folder, holder } = await full();
    initRepo(folder);
    const id = handleIn(text(await app.agentRuns.start(ctx, { goal: "Write DONE.txt", title: "Later tree", constraints: { newWorktree: true } })));
    const trees = () => git(folder, "worktree", "list").trim().split("\n").length;
    // THE MUTANT: make it with the session, and twenty in line are twenty folders.
    expect(trees()).toBe(1);
    expect(app.sessions.get(id).cwd).toBe(folder);
    writeFileSync(join(folder, "newer.txt"), "x");
    git(folder, "add", "."); git(folder, "commit", "-m", "newer");
    await app.sessions.interrupt(holder);
    const collected = await app.agentRuns.wait(ctx, { handles: [id], timeoutMs: 20_000 });
    expect(text(collected)).toContain("git status of its own worktree");
    expect(trees()).toBe(2);
    const cwd = app.sessions.get(id).cwd;
    expect(cwd).not.toBe(folder);
    expect(existsSync(join(cwd, "newer.txt"))).toBe(true);
    expect(app.sessions.list(spaceId)).toHaveLength(3);
  }, 40_000);

  it("refuses at once what it could never run, rather than when its turn comes", async () => {
    const { ctx, spaceId } = await full();
    const both = await app.agentRuns.start(ctx, { goal: "x", constraints: { base: "main" } });
    expect(both.isError).toBe(true);
    expect(text(both)).toContain("constraints.newWorktree");
    expect(app.sessions.list(spaceId)).toHaveLength(2);
  });

  it("a worktree that cannot be made when its turn comes is a report that says why", async () => {
    // The space's folder is no repository, which only making the worktree finds out.
    const { ctx, holder } = await full();
    const id = handleIn(text(await app.agentRuns.start(ctx, { goal: "x", constraints: { newWorktree: true } })));
    await app.sessions.interrupt(holder);
    const collected = text(await app.agentRuns.wait(ctx, { handles: [id], timeoutMs: 20_000 }));
    expect(collected).toContain("did NOT run (failed)");
    expect(collected).toContain("could not create a worktree");
    expect(app.agentRuns.record(id)).toMatchObject({ outcome: "failed", workedMs: 0 });
  }, 30_000);

  it("stopping the lead takes its waiting sub-agents out of line, and none of them ever starts", async () => {
    const { ctx, parentId } = await full();
    const id = handleIn(text(await app.agentRuns.start(ctx, { goal: "Write DONE.txt" })));
    await app.sessions.interrupt(parentId);
    const collected = text(await app.agentRuns.wait(ctx, { handles: [id], timeoutMs: 5_000 }));
    expect(collected).toContain("did NOT run (cancelled)");
    expect(userMessages(id)).toEqual([]);
  }, 20_000);

  it("stopping or deleting the waiting sub-agent itself takes it out of line", async () => {
    // THE MUTANT: leave the stop to the adapter. It has none yet, so the child starts all the same.
    const { ctx, holder } = await full();
    const stopped = handleIn(text(await app.agentRuns.start(ctx, { goal: "one" })));
    const deleted = handleIn(text(await app.agentRuns.start(ctx, { goal: "two" })));
    const last = handleIn(text(await app.agentRuns.start(ctx, { goal: "three" })));
    await app.sessions.interrupt(stopped);
    await app.sessions.delete(deleted);
    expect(text(app.agentRuns.status(ctx))).toContain(`${last}: waiting for the Mac, next in line`);
    const collected = text(await app.agentRuns.wait(ctx, { handles: [stopped, deleted], timeoutMs: 5_000 }));
    expect(collected).toContain(`${stopped} — did NOT run (stopped)`);
    expect(collected).toContain(`${deleted} — did NOT run (gone)`);
    expect(app.agentRuns.record(deleted)).toBeNull();
    await app.sessions.interrupt(holder);
    expect(text(await app.agentRuns.wait(ctx, { handles: [last], timeoutMs: 20_000 }))).toContain("FINAL");
    expect(userMessages(stopped)).toEqual([]);
  }, 40_000);

  it("deleting the lead takes everything it had in line with it", async () => {
    const { ctx, spaceId, parentId } = await full();
    const other = app.sessions.create({ spaceId, agentKind: "fake", projectId: null, model: null, effort: null, permissionMode: "default" }).session.id;
    const gone = handleIn(text(await app.agentRuns.start(ctx, { goal: "one" })));
    const kept = handleIn(text(await app.agentRuns.start({ sessionId: other, spaceId }, { goal: "two" })));
    await app.sessions.delete(parentId);
    const collected = await app.agentRuns.wait({ sessionId: other, spaceId }, { handles: [kept], timeoutMs: 20_000 });
    expect(text(collected)).toContain("FINAL");
    expect(userMessages(gone)).toEqual([]);
  }, 30_000);

  it("a message sent to it is held behind its goal", async () => {
    // THE MUTANT: deliver it. The child starts on a message it has no task for, ahead of the line.
    const { ctx, holder } = await full();
    const id = handleIn(text(await app.agentRuns.start(ctx, { goal: "Write DONE.txt" })));
    await app.sessions.send(id, { text: "and keep it short", attachments: [] });
    expect(userMessages(id)).toEqual([]);
    expect(app.sessions.queuedPrompts(id).map((q) => q.text)).toEqual(["and keep it short"]);
    await app.sessions.interrupt(holder);
    await waitFor(() => userMessages(id).length === 2, { timeout: 20_000 });
    expect(userMessages(id)[0]).toContain("Write DONE.txt");
    expect(userMessages(id)[1]).toContain("and keep it short");
  }, 30_000);

  it("a lead that goes read-only takes its waiting sub-agents down with it", async () => {
    const { ctx, parentId } = await full({ parentKind: "claude", parentMode: "bypassPermissions" });
    const id = handleIn(text(await app.agentRuns.start(ctx, { goal: "one" })));
    await app.sessions.setOptions(parentId, { permissionMode: "plan" });
    expect(app.sessions.get(id).permissionMode).toBe("plan");
    await app.sessions.interrupt(parentId);
  });

  it("a wait that ends early never calls one in line running", async () => {
    // THE MUTANT: every open handle under "still running", so the lead takes one with no goal yet for work under way.
    const { ctx, parentId, holder } = await full();
    const id = handleIn(text(await app.agentRuns.start(ctx, { goal: "one" })));
    const inLine = `Waiting for the Mac, not begun yet: ${id} (next in line)`;

    const timedOut = text(await app.agentRuns.wait(ctx, { timeoutMs: 1_000 }));
    expect(timedOut).toContain(`STILL RUNNING under their own budgets: ${holder}. `);
    expect(timedOut).toContain(`Wait again to collect: ${holder}, ${id}.`);
    expect(timedOut).toContain(inLine);

    new SessionsStore(app.db).update({ id: parentId, status: "running" });
    const messageSoon = () => setTimeout(() => void app.sessions.send(parentId, { text: "are you there?", attachments: [], byPerson: true }), 100);
    messageSoon();
    const woken = text(await app.agentRuns.wait(ctx, {}));
    expect(woken).toMatch(new RegExp(`Still running: ${holder} \\("[^"]*"\\)\\. Nothing was stopped`));
    expect(woken).toContain(inLine);

    // With nothing but the line to wait for, nothing is called running, and it is still told to come back.
    messageSoon();
    const only = text(await app.agentRuns.wait(ctx, { handles: [id] }));
    expect(only).not.toContain("Still running");
    expect(only).toContain(`call ${AGENT_WAIT_TOOL_NAME} again with the same handles`);
    expect(only).toContain(inLine);
    await app.sessions.interrupt(parentId);
  }, 20_000);

  it("the lead's own sub-agent cannot be asked a question before it has begun", async () => {
    const { ctx } = await full();
    const id = handleIn(text(await app.agentRuns.start(ctx, { goal: "one" })));
    const asked = await app.asks.ask(ctx, { sessionId: id, question: "q?" });
    expect(asked.isError).toBe(true);
    expect(text(asked)).toContain("waiting for the Mac");
  });

  it("a deferred group waits for a member still in line, and times it from when it began", async () => {
    const { ctx, parentId, holder } = await full();
    const id = handleIn(text(await app.agentRuns.start(ctx, { goal: "Write DONE.txt" })));
    await app.agentRuns.wait(ctx, { handles: [id], deferred: true });
    await new Promise((r) => setTimeout(r, 1_500));
    await app.sessions.interrupt(holder);
    await waitFor(() => app.sessions.events(parentId, 0, 500).some((e) => e.event.type === "delegation_completed"), { timeout: 20_000 });
    const done = app.sessions.events(parentId, 0, 500).map((e) => e.event).find((e) => e.type === "delegation_completed")!;
    const [member] = (done.payload as { members: { outcome: string; elapsedMs: number }[] }).members;
    expect(member!.outcome).toBe("done");
    expect(member!.elapsedMs).toBeLessThan(1_500);
  }, 30_000);

  it("after a restart it is stopped, says it had not begun, and does not start", async () => {
    const { home, ctx, parentId, holder } = await full();
    const id = handleIn(text(await app.agentRuns.start(ctx, { goal: "Write DONE.txt" })));
    // THE MUTANT: let what its lead sent it go out as any other agent's message does after a restart. It
    // starts on that alone, with no goal, in the space's own folder.
    const from = { sessionId: parentId, title: "Lead" };
    await app.sessions.send(id, { text: "and keep it short", attachments: [], from }, "queue");
    await app.sessions.send(holder, { text: "one more thing", attachments: [], from }, "queue");
    await app.close();
    const fake = new CaptureFake({ script: CHILD_SCRIPT });
    app = await createApp({ home, port: 0, adapters: { fake, claude: fake }, agentRun: { timeouts: { baseMs: 5000, perTurnMs: 0, pollMs: 20 } } });
    expect(app.agentRuns.record(id)).toMatchObject({ outcome: "stopped", stopNote: "Realm restarted while it was waiting for the Mac, before it began." });
    // One that had begun is sent what was waiting for it, so by then this one's would have gone too.
    await waitFor(() => userMessages(holder).some((t) => t.includes("one more thing")), { timeout: 10_000 });
    expect(userMessages(id)).toEqual([]);
    expect(app.sessions.queuedPrompts(id)).toMatchObject([{ text: "and keep it short", restored: true }]);
  }, 30_000);
});

/**
 * Parallel delegation — the point of the whole change. Every test here would pass trivially against
 * the old one-blocking-run-per-parent shape EXCEPT the first, which is why the wall-clock assertion is
 * the one that matters: a `agent_start` that secretly blocks satisfies every other expectation in this
 * block, and only elapsed time tells you.
 */
describe("agent_start / agent_wait — several agents at once", () => {
  it("runs children CONCURRENTLY — all three are still going after the last one starts", async () => {
    // The evidence is OVERLAP, not elapsed time. An absolute wall-clock threshold measures spawn
    // setup (session create, worktree resolve, adapter boot — ~1s for three) as much as it measures
    // waiting, so it flakes on a slow machine and proves little on a fast one.
    //
    // Each child here is 21 steps x 100ms = ~2.1s of work, comfortably longer than the setup for
    // three. So on the parallel path all three are still running when the third start returns.
    // THE MUTANT: make `start` await `run.settled` (quietly re-block) and the first two children have
    // already finished by then — `running` collapses and `finished` is non-zero.
    const { spaceId, parentId } = await boot({ script: longScript(20), delayMs: 100 });
    const t0 = Date.now();
    const handles: string[] = [];
    for (const goal of ["one", "two", "three"]) {
      const r = await app.agentRuns.start({ sessionId: parentId, spaceId }, { goal });
      expect(r.isError).toBe(false);
      handles.push(handleIn(text(r)));
    }
    const startedBy = Date.now() - t0;
    const afterStarts = text(app.agentRuns.status({ sessionId: parentId, spaceId }));
    expect(afterStarts).toContain("3 running, 0 finished");
    for (const h of handles) expect(afterStarts).toContain(`${h}: running`);

    const collected = await app.agentRuns.wait({ sessionId: parentId, spaceId }, { handles, timeoutMs: 60_000 });
    const elapsed = Date.now() - t0;
    expect(collected.isError).toBe(false);
    // Three children overlapping cost roughly one child's time, not three. The bound is loose on
    // purpose — it is a sanity check on the structural assertion above, not the proof itself.
    expect(elapsed).toBeLessThan(startedBy + 3 * 2_100);
    for (const h of handles) expect(text(collected)).toContain(h);
    expect(text(collected)).toContain("All 3 delegated agents finished");
    expect(text(collected).match(/step 19/g)).toHaveLength(3);
    expect(app.sessions.list(spaceId)).toHaveLength(4); // parent + 3
  }, 60_000);

  it("collects an already-finished agent instantly, and SPENDS the handle", async () => {
    const { spaceId, parentId } = await boot();
    const started = await app.agentRuns.start({ sessionId: parentId, spaceId }, { goal: "go" });
    const handle = handleIn(text(started));
    const first = await app.agentRuns.wait({ sessionId: parentId, spaceId }, { handles: [handle] });
    expect(first.isError).toBe(false);
    expect(text(first)).toContain("FINAL: wrote the file, all done");
    // THE MUTANT: leave the run in the registry after reporting it, and a parent that waits twice is
    // handed the same report again — and its capacity slot never comes back.
    const again = await app.agentRuns.wait({ sessionId: parentId, spaceId }, { handles: [handle] });
    expect(again.isError).toBe(true);
    expect(text(again)).toContain("unknown handle");
  });

  it("a wait TIMEOUT gives up on listening — the children keep running and stay collectable", async () => {
    // The distinction that stops a parent from spawning a duplicate of work still in progress.
    const { spaceId, parentId } = await boot({ script: longScript(8), delayMs: 120 });
    const started = await app.agentRuns.start({ sessionId: parentId, spaceId }, { goal: "slow" });
    const handle = handleIn(text(started));
    const early = await app.agentRuns.wait({ sessionId: parentId, spaceId }, { handles: [handle], timeoutMs: 1_000 });
    expect(early.isError).toBe(true);
    expect(text(early)).toContain("STILL RUNNING");
    expect(text(early)).toContain(handle);
    // Still ours, still running, still collectable — the timeout stopped nothing.
    expect(app.sessions.get(handle).status).not.toBe("ended");
    const later = await app.agentRuns.wait({ sessionId: parentId, spaceId }, { handles: [handle], timeoutMs: 20_000 });
    expect(later.isError).toBe(false);
    expect(text(later)).toContain("step 7");
  }, 30_000);

  it('mode "any" returns on the first finisher and leaves the rest collectable', async () => {
    const { spaceId, parentId } = await boot({ delayMs: 5 });
    const fast = handleIn(text(await app.agentRuns.start({ sessionId: parentId, spaceId }, { goal: "fast" })));
    const second = handleIn(text(await app.agentRuns.start({ sessionId: parentId, spaceId }, { goal: "second" })));
    const any = await app.agentRuns.wait({ sessionId: parentId, spaceId }, { handles: [fast, second], mode: "any" });
    expect(any.isError).toBe(false);
    // Whatever came back, the uncollected one is still addressable afterwards.
    const rest = await app.agentRuns.wait({ sessionId: parentId, spaceId }, { timeoutMs: 20_000 });
    expect([any, rest].map((r) => text(r)).join("\n")).toContain(fast);
    expect([any, rest].map((r) => text(r)).join("\n")).toContain(second);
  }, 20_000);

  it("waits for EVERYTHING in flight when no handles are named", async () => {
    const { spaceId, parentId } = await boot({ delayMs: 5 });
    await app.agentRuns.start({ sessionId: parentId, spaceId }, { goal: "a" });
    await app.agentRuns.start({ sessionId: parentId, spaceId }, { goal: "b" });
    const all = await app.agentRuns.wait({ sessionId: parentId, spaceId }, {});
    expect(all.isError).toBe(false);
    expect(text(all)).toContain("All 2 delegated agents finished");
  }, 20_000);

  it("refuses a handle belonging to ANOTHER session — a handle is not a bearer token", async () => {
    const { spaceId, parentId } = await boot({ script: longScript(20), delayMs: 60 });
    const mine = handleIn(text(await app.agentRuns.start({ sessionId: parentId, spaceId }, { goal: "mine" })));
    const stranger = app.sessions.create({ spaceId, agentKind: "fake", projectId: null, model: null, effort: null, permissionMode: "default" });
    const stolen = await app.agentRuns.wait({ sessionId: stranger.session.id, spaceId }, { handles: [mine] });
    expect(stolen.isError).toBe(true);
    expect(text(stolen)).toContain("unknown handle");
    await app.sessions.interrupt(parentId);
  });

  it("agent_status distinguishes running from finished-and-uncollected, and never blocks", async () => {
    const { spaceId, parentId } = await boot({ script: longScript(20), delayMs: 60 });
    expect(text(app.agentRuns.status({ sessionId: parentId, spaceId }))).toContain("No delegated agents");
    const slow = handleIn(text(await app.agentRuns.start({ sessionId: parentId, spaceId }, { goal: "slow one" })));
    const status = app.agentRuns.status({ sessionId: parentId, spaceId });
    expect(status.isError).toBe(false);
    expect(text(status)).toContain(`${slow}: running`);
    expect(text(status)).toContain("1 running, 0 finished");
    await app.sessions.interrupt(parentId);
  });

  it("interrupting the parent cancels EVERY detached child, not just the first", async () => {
    // THE MUTANT: leave `parentInterrupted` reading one run off the map and two of three agents keep
    // running after the human hit stop — ghosts, which is the exact failure that rule exists to prevent.
    const { spaceId, parentId } = await boot({ script: longScript(60), delayMs: 60 });
    const handles = [] as string[];
    for (const goal of ["a", "b", "c"]) handles.push(handleIn(text(await app.agentRuns.start({ sessionId: parentId, spaceId }, { goal }))));
    await app.sessions.interrupt(parentId);
    for (const h of handles) await waitFor(() => app.sessions.get(h).status === "idle");
    const collected = await app.agentRuns.wait({ sessionId: parentId, spaceId }, { handles, timeoutMs: 20_000 });
    expect(text(collected)).toContain("did NOT finish (cancelled)");
    expect(text(collected).match(/did NOT finish \(cancelled\)/g)).toHaveLength(3);
  }, 30_000);

  it("a blocking agent_run finishing does NOT evict a detached sibling's uncollected report", async () => {
    // `end(parent, run)` must remove ONE run. THE MUTANT: ignore the argument and delete the parent's
    // whole entry — which is what every pre-parallel caller meant — and the blocking run's `finally`
    // silently throws away a sibling's report that nobody has collected yet. The handle then reads as
    // unknown, and the work of a whole agent is lost with no error anywhere.
    const { spaceId, parentId } = await boot({ script: longScript(12), delayMs: 60 });
    const detached = handleIn(text(await app.agentRuns.start({ sessionId: parentId, spaceId }, { goal: "detached sibling" })));
    const blocking = await app.agentRuns.run({ sessionId: parentId, spaceId }, { goal: "blocking one" });
    expect(blocking.isError).toBe(false);

    // The sibling is still ours — running or finished, but never forgotten.
    expect(text(app.agentRuns.status({ sessionId: parentId, spaceId }))).toContain(detached);
    const collected = await app.agentRuns.wait({ sessionId: parentId, spaceId }, { handles: [detached], timeoutMs: 30_000 });
    expect(collected.isError).toBe(false);
    expect(text(collected)).toContain(detached);
    expect(text(collected)).toContain("step 11");
  }, 40_000);

  it("a browser agent finishing does NOT evict a detached sibling's uncollected report", async () => {
    // The same mutant as above, reached from `browser_agent_run`, which a parent with detached runs is
    // free to call (next test): its `finally` ending every run the parent has.
    const { spaceId, parentId } = await boot({ delayMs: 60, script: [
      ...longScript(12), { on: "You are a delegated browser agent", emit: [{ kind: "text", text: "browsed" }] },
    ] });
    const detached = handleIn(text(await app.agentRuns.start({ sessionId: parentId, spaceId }, { goal: "detached sibling" })));
    const browser = await app.browserAgents.run({ sessionId: parentId, spaceId }, { goal: "browse" });
    expect(browser.isError).toBe(false);

    expect(text(app.agentRuns.status({ sessionId: parentId, spaceId }))).toContain(detached);
    const collected = await app.agentRuns.wait({ sessionId: parentId, spaceId }, { handles: [detached], timeoutMs: 30_000 });
    expect(collected.isError).toBe(false);
    expect(text(collected)).toContain("step 11");
  }, 40_000);

  it("asking a peer does NOT evict a detached sibling's uncollected report", async () => {
    const { spaceId, parentId } = await boot({ script: longScript(12), delayMs: 60, parentMode: "bypassPermissions" });
    const peer = app.sessions.create({ spaceId, agentKind: "fake", projectId: null, model: null, effort: null, permissionMode: "bypassPermissions" }).session;
    await app.sessions.send(peer.id, { text: "hello", attachments: [] });
    await waitFor(() => app.sessions.get(peer.id).status === "idle");
    const detached = handleIn(text(await app.agentRuns.start({ sessionId: parentId, spaceId }, { goal: "detached sibling" })));
    const asked = await app.asks.ask({ sessionId: parentId, spaceId }, { sessionId: peer.id, question: "q?" });
    expect(asked.isError).toBe(false);
    expect(text(app.agentRuns.status({ sessionId: parentId, spaceId }))).toContain(detached);
  }, 40_000);

  it("a child cut off by a restart reads as stopped after it, not as done", async () => {
    // Runs live in the engine's memory, so a restart ended this one without writing how — and a child
    // with no outcome that had said anything reads as finished on the lead's Agents tab.
    const { home, spaceId, parentId } = await boot({ script: longScript(60), delayMs: 60 });
    const child = handleIn(text(await app.agentRuns.start({ sessionId: parentId, spaceId }, { goal: "a long one" })));
    await waitFor(() => app.sessions.events(child, 0, 500).some((e) => e.event.type === "assistant_text"));
    await app.close();
    app = await createApp({ home, port: 0, adapters: { fake: new CaptureFake({ script: [] }) } });
    expect(app.agentRuns.record(child)).toMatchObject({ outcome: "stopped" });
  }, 20_000);

  it("a child cut off by a restart while waiting at a plan reads as done, its plan the report", async () => {
    // The build before this one put every plan to the person; the child sat at that card.
    class EarlierBuild extends CaptureFake {
      override start(o: StartOptions): AgentHandle { return super.start({ ...o, handsBackPlan: undefined }); }
    }
    const plan = "# Plan\n\nEvery step.";
    const home = tempDir("realm-ar-");
    const earlier = new EarlierBuild({ script: [{ on: "You are a delegated agent.", emit: [
      { kind: "plan", planId: "toolu_plan", text: plan },
      { kind: "tool", name: "ExitPlanMode", input: { plan }, needsPermission: true, result: "approved" },
    ] }] });
    app = await createApp({ home, port: 0, adapters: { fake: earlier, claude: earlier }, agentRun: { timeouts: { baseMs: 5000, perTurnMs: 0, pollMs: 20 } } });
    const profile = new ProfilesStore(app.db).create({ name: "P", icon: "x", color: "#000" });
    const space = new SpacesStore(app.db, home).create({ profileId: profile.id, name: "S", icon: "folder" });
    const parent = app.sessions.create({ spaceId: space.id, agentKind: "fake", projectId: null, model: null, effort: null, permissionMode: "plan" });
    const child = handleIn(text(await app.agentRuns.start({ sessionId: parent.session.id, spaceId: space.id }, { goal: "plan it" })));
    await waitFor(() => app.sessions.get(child).status === "waiting_permission");
    await app.close();
    app = await createApp({ home, port: 0, adapters: { fake: new CaptureFake({ script: [] }) } });
    expect(app.agentRuns.record(child)).toMatchObject({ outcome: "done" });
    expect(app.agentRuns.record(child)).not.toHaveProperty("stopNote");
  }, 20_000);

  it("a detached child is invisible to hasRun — the parent is free to browse and to be asked", async () => {
    // Detached means "not blocked". Counting it as blocked would make agent_start strictly worse than
    // agent_run: fire one and the parent loses the browser agent and peer questions for its duration.
    const { spaceId, parentId } = await boot({ script: longScript(20), delayMs: 60 });
    await app.agentRuns.start({ sessionId: parentId, spaceId }, { goal: "detached" });
    const browser = await app.browserAgents.run({ sessionId: parentId, spaceId }, { goal: "browse" });
    expect(text(browser)).not.toContain("already has a browser agent running");
    await app.sessions.interrupt(parentId);
  }, 20_000);
});

/** What the app broadcasts, as a renderer on the socket receives it. */
type Frame = { event: string; payload: Record<string, unknown> };
async function listen(): Promise<{ frames: Frame[]; close(): void }> {
  const ws = await new Promise<WebSocket>((res, rej) => { const w = new WebSocket(`ws://127.0.0.1:${app.port}`); w.once("open", () => res(w)); w.once("error", rej); });
  const frames: Frame[] = [];
  ws.on("message", (d) => { const m = JSON.parse(d.toString()); if (!("id" in m)) frames.push(m); });
  return { frames, close: () => ws.close() };
}
const settlesOf = (frames: Frame[], childId: string) =>
  frames.filter((f) => f.event === "session.agentSettled" && f.payload.sessionId === childId);
const openedOf = (frames: Frame[], childId: string) =>
  frames.find((f) => f.event === "session.agentOpened" && f.payload.sessionId === childId);
/** Several of the engine's 20ms polls: long enough for a second announcement to arrive if there were one. */
const quiet = () => new Promise((r) => setTimeout(r, 150));

describe("session.agentSettled — the settle half of agentOpened", () => {
  it("announces a finished run exactly once, naming the child and the item agentOpened named, as done", async () => {
    const { spaceId, parentId } = await boot();
    const wire = await listen();
    await app.agentRuns.run({ sessionId: parentId, spaceId }, { goal: "go" });
    const child = childOf(spaceId, parentId);
    await waitFor(() => settlesOf(wire.frames, child.id).length > 0);
    await quiet();
    // Once, because a second one is a second close: the renderer would take back whatever pane had
    // since landed in that leaf. And the SAME item agentOpened named — the settle is only useful to a
    // renderer that can match it to the pane it opened.
    expect(settlesOf(wire.frames, child.id)).toHaveLength(1);
    expect(settlesOf(wire.frames, child.id)[0]!.payload).toEqual({
      spaceId, sessionId: child.id, itemId: openedOf(wire.frames, child.id)!.payload.itemId, outcome: "done",
    });
    wire.close();
  });

  it("announces a detached child that nobody ever waits on", async () => {
    const { spaceId, parentId } = await boot();
    const wire = await listen();
    const handle = handleIn(text(await app.agentRuns.start({ sessionId: parentId, spaceId }, { goal: "go" })));
    // No agent_wait, ever. THE MUTANT: announce from `run`'s await instead of off the watcher, and
    // an `agent_start` child settles in silence — which is every pane of a fan-out, the case this
    // announcement exists for.
    await waitFor(() => settlesOf(wire.frames, handle).length === 1);
    await quiet();
    expect(settlesOf(wire.frames, handle)).toHaveLength(1);
    expect(settlesOf(wire.frames, handle)[0]!.payload.outcome).toBe("done");
    wire.close();
  });

  it("says a run whose parent was interrupted was cancelled", async () => {
    const { spaceId, parentId } = await boot({ script: longScript(60), delayMs: 50 });
    const wire = await listen();
    const running = app.agentRuns.run({ sessionId: parentId, spaceId }, { goal: "go" });
    await waitFor(() => app.sessions.list(spaceId).length === 2);
    const child = childOf(spaceId, parentId);
    await waitFor(() => app.sessions.get(child.id).status === "running");
    await app.sessions.interrupt(parentId);
    await running;
    await waitFor(() => settlesOf(wire.frames, child.id).length === 1);
    expect(settlesOf(wire.frames, child.id)[0]!.payload.outcome).toBe("interrupted");
    wire.close();
  });
});

/** `agent_start`'s result names the child session id as the handle — the tests read it back out the
 *  same way the delegating agent would. */
function handleIn(result: string): string {
  const m = /(?:Started|Accepted) delegated agent (\S+) \(/.exec(result);
  expect(m, `no handle in: ${result}`).toBeTruthy();
  return m![1]!;
}

/**
 * A lead blocked in agent_wait or agent_run says nothing on the wire unless the tool does — and
 * Claude aborted such calls at 300 s. These pin what the delegation tools report while they wait, and
 * what happens when the caller gives up on the call.
 */
describe("long delegation calls report progress and honour cancellation", () => {
  it("agent_wait reports how many finished and names who it is still waiting on", async () => {
    // THE MUTANT: awaitRuns called without onTick — the call is silent until it answers.
    const { spaceId, parentId } = await boot({ script: longScript(12), delayMs: 25 });
    const started = await app.agentRuns.start({ sessionId: parentId, spaceId }, { goal: "Count the files" });
    expect(started.isError).toBe(false);
    const child = childOf(spaceId, parentId);
    const reports: { message: string; done?: number; total?: number }[] = [];
    const result = await app.agentRuns.wait({ sessionId: parentId, spaceId, progress: (message, done, total) => reports.push({ message, done, total }) }, {});
    expect(result.isError).toBe(false);
    expect(reports.length).toBeGreaterThan(0);
    expect(reports[0]).toEqual({ message: `0 of 1 sub-agent finished; waiting on ${child.title}`, done: 0, total: 1 });
  });

  it("agent_run reports the child by name with how long it has been working", async () => {
    const { spaceId, parentId } = await boot({ script: longScript(12), delayMs: 25 });
    const reports: string[] = [];
    const result = await app.agentRuns.run({ sessionId: parentId, spaceId, progress: (m) => reports.push(m) }, { goal: "Count the files" });
    expect(result.isError).toBe(false);
    const child = childOf(spaceId, parentId);
    expect(reports.length).toBeGreaterThan(0);
    expect(reports[0]).toMatch(new RegExp(`^${child.title.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")} working, 0:0\\d$`));
  });

  it("a cancelled agent_wait collects nothing — the next wait still gets the report", async () => {
    // THE MUTANT: ignore the signal — the cancelled call goes on listening, and claims the report for
    // a caller that will never read it.
    const { spaceId, parentId } = await boot({ script: longScript(10), delayMs: 25 });
    await app.agentRuns.start({ sessionId: parentId, spaceId }, { goal: "Count the files" });
    const controller = new AbortController();
    setTimeout(() => controller.abort(), 30);
    const cancelled = await app.agentRuns.wait({ sessionId: parentId, spaceId, signal: controller.signal }, {});
    expect(cancelled.isError).toBe(true);
    expect(text(cancelled)).toContain("The wait was cancelled");
    const collected = await app.agentRuns.wait({ sessionId: parentId, spaceId }, {});
    expect(collected.isError).toBe(false);
    expect(text(collected)).toContain("All 1 delegated agent finished");
  });

  it("a cancelled agent_run leaves its child running, and agent_wait collects it", async () => {
    // THE MUTANT: end the run on cancel — the child's report is then held by nobody.
    const { spaceId, parentId } = await boot({ script: longScript(10), delayMs: 25 });
    const controller = new AbortController();
    setTimeout(() => controller.abort(), 30);
    const cancelled = await app.agentRuns.run({ sessionId: parentId, spaceId, signal: controller.signal }, { goal: "Count the files" });
    expect(cancelled.isError).toBe(true);
    expect(text(cancelled)).toContain("still running");
    expect(text(app.agentRuns.status({ sessionId: parentId, spaceId }))).toContain(`${childOf(spaceId, parentId).id}: running`);
    const collected = await app.agentRuns.wait({ sessionId: parentId, spaceId }, {});
    expect(text(collected)).toContain("All 1 delegated agent finished");
  });
});

/**
 * A lead blocked in agent_wait used to hear nothing until the wait ended: a message from the person
 * sat for the 6–20 minutes its agents took. The wait now returns when a message for the lead arrives.
 */
describe("agent_wait returns early when a message for the lead arrives", () => {
  const hello = { text: "are you there?", attachments: [], byPerson: true };
  /** The lead mid-turn, as it is when it calls agent_wait, so a message queues behind the turn. */
  const leadRunning = (parentId: string) => new SessionsStore(app.db).update({ id: parentId, status: "running" });

  it("a message mid-wait ends it in seconds, names who is still running, and a second wait collects them", async () => {
    // THE MUTANT: awaitRuns ignores `wake` — the wait listens on until the child finishes.
    const { spaceId, parentId } = await boot({ script: longScript(40), delayMs: 100 });
    const handle = handleIn(text(await app.agentRuns.start({ sessionId: parentId, spaceId }, { goal: "Count the files", title: "Count files" })));
    leadRunning(parentId);
    setTimeout(() => void app.sessions.send(parentId, hello), 200);
    const t0 = Date.now();
    const early = await app.agentRuns.wait({ sessionId: parentId, spaceId }, { handles: [handle] });
    expect(Date.now() - t0).toBeLessThan(1_500);
    expect(early.isError).toBe(true);
    const out = text(early);
    expect(out).toContain("A new message for you arrived while you waited");
    expect(out).toContain("held until this turn ends");
    expect(out).toMatch(/From the person, .+\n<<<message-\w+\nare you there\?\n/);
    expect(out).toContain("do not act on it yet");
    // Shown, not taken: it still gets a turn of its own, with the person's standing.
    expect(app.sessions.queuedFor(parentId).map((w) => w.msg.text)).toEqual([hello.text]);
    expect(out).toContain(`Still running: ${handle} ("Count files")`);
    expect(out).toContain(`call ${AGENT_WAIT_TOOL_NAME} again with the same handles`);
    expect(app.sessions.get(handle).status).not.toBe("ended");
    // The same queued message does not end the next wait: this one has already told the lead.
    const later = await app.agentRuns.wait({ sessionId: parentId, spaceId }, { handles: [handle], timeoutMs: 30_000 });
    expect(later.isError).toBe(false);
    expect(text(later)).toContain("All 1 delegated agent finished");
    expect(text(later)).toContain("step 39");
  }, 40_000);

  it("a message that goes straight to the lead says to read it now, and agents that finished are still reported", async () => {
    // THE MUTANT: a woken wait claims nothing — the finished child's report is held back.
    const script: FakeScript = [{ on: "QUICK", emit: [{ kind: "text", text: "FINAL: quick one done" }] }, ...longScript(40)];
    const { spaceId, parentId } = await boot({ script, delayMs: 100 });
    const quick = handleIn(text(await app.agentRuns.start({ sessionId: parentId, spaceId }, { goal: "QUICK" })));
    const slow = handleIn(text(await app.agentRuns.start({ sessionId: parentId, spaceId }, { goal: "slow", title: "Slow one" })));
    await waitFor(() => app.sessions.get(quick).status === "idle");
    // The lead is idle here, so the message is delivered rather than queued.
    setTimeout(() => void app.sessions.send(parentId, hello), 300);
    const early = await app.agentRuns.wait({ sessionId: parentId, spaceId }, { handles: [quick, slow] });
    const out = text(early);
    expect(early.isError).toBe(false);
    expect(out).toContain("Read it now");
    expect(out).toContain("1 of 2 delegated agents finished");
    expect(out).toContain(`Still running: ${slow} ("Slow one")`);
    expect(out).toContain("FINAL: quick one done");
    const later = await app.agentRuns.wait({ sessionId: parentId, spaceId }, { handles: [slow], timeoutMs: 30_000 });
    expect(text(later)).toContain("All 1 delegated agent finished");
  }, 40_000);

  it("a message already queued when the wait starts ends it at once, and only once", async () => {
    // THE MUTANT: drop the check of the queue at the start — the wait blocks with the message waiting.
    const { spaceId, parentId } = await boot({ script: longScript(20), delayMs: 100 });
    const handle = handleIn(text(await app.agentRuns.start({ sessionId: parentId, spaceId }, { goal: "Count the files" })));
    leadRunning(parentId);
    await app.sessions.send(parentId, hello);
    const t0 = Date.now();
    const early = await app.agentRuns.wait({ sessionId: parentId, spaceId }, { handles: [handle] });
    expect(Date.now() - t0).toBeLessThan(500);
    expect(text(early)).toContain("A new message for you arrived while you waited");
    const later = await app.agentRuns.wait({ sessionId: parentId, spaceId }, { handles: [handle], timeoutMs: 30_000 });
    expect(text(later)).toContain("All 1 delegated agent finished");
  }, 40_000);

  it("another agent's message is read in the wait's answer: on the transcript, off the queue, and never the person's", async () => {
    // THE MUTANTS: leave it queued, so it comes twice; take it without an event; the turn stays the person's.
    const leadTurn: FakeScript = [{ on: "LEAD TURN", emit: Array.from({ length: 60 }, (_, i) => ({ kind: "text" as const, text: `lead ${i}` })) }];
    const { spaceId, parentId } = await boot({ script: [...leadTurn, ...longScript(20)], delayMs: 100 });
    const handle = handleIn(text(await app.agentRuns.start({ sessionId: parentId, spaceId }, { goal: "Count the files", title: "Count files" })));
    await app.sessions.send(parentId, { text: "LEAD TURN", attachments: [], byPerson: true });
    await waitFor(() => app.sessions.get(parentId).status === "running");
    expect(app.sessions.personStartedTurn(parentId)).toBe(true);
    const from = { sessionId: handle, title: "@design" };
    setTimeout(() => void app.sessions.send(parentId, { text: "From @design: the icon is ready", attachments: [], from, note: "NOTE" }, "queue"), 200);
    const early = text(await app.agentRuns.wait({ sessionId: parentId, spaceId }, { handles: [handle] }));
    expect(early).toMatch(/From @design, .+\n<<<message-\w+\nthe icon is ready\n/);
    expect(early).toContain("not from the person");
    expect(early).toContain("in this same turn");
    expect(early).not.toContain("held until this turn ends");
    expect(app.sessions.queuedFor(parentId)).toEqual([]);
    const said = app.sessions.events(parentId, 0, 500).map((e) => e.event).flatMap((e) => (e.type === "user_message" ? [e.payload] : []));
    expect(said).toEqual([expect.objectContaining({ text: "LEAD TURN" }), expect.objectContaining({ text: "From @design: the icon is ready", from })]);
    expect(app.sessions.personStartedTurn(parentId)).toBe(false);
    expect(app.sessions.get(parentId).status).toBe("running");
    const later = await app.agentRuns.wait({ sessionId: parentId, spaceId }, { handles: [handle], timeoutMs: 30_000 });
    expect(text(later)).toContain("All 1 delegated agent finished");
  }, 40_000);

  it("a message whose sender is blocked is shown and stays queued, since its answer is a turn's final words", async () => {
    // THE MUTANT: read it like the rest — the sender waits for a turn that never starts.
    const { spaceId, parentId } = await boot({ script: longScript(20), delayMs: 100 });
    const handle = handleIn(text(await app.agentRuns.start({ sessionId: parentId, spaceId }, { goal: "Count the files" })));
    leadRunning(parentId);
    const from = { sessionId: handle, title: "@design" };
    await app.sessions.send(parentId, { text: "From @design: which colour?", attachments: [], from, awaited: true }, "queue");
    await app.sessions.send(parentId, { text: "From @design: no hurry", attachments: [], from }, "queue");
    const early = text(await app.agentRuns.wait({ sessionId: parentId, spaceId }, { handles: [handle] }));
    expect(early).toContain("which colour?");
    expect(early).toContain("held until this turn ends");
    expect(early).toContain("no hurry");
    expect(app.sessions.queuedFor(parentId).map((w) => w.msg.text)).toEqual(["From @design: which colour?"]);
  }, 40_000);

  it("a cancelled wait takes no message", async () => {
    // THE MUTANT: read the queue before looking at the cancel — the words go to a call nobody reads.
    const { spaceId, parentId } = await boot({ script: longScript(20), delayMs: 100 });
    const handle = handleIn(text(await app.agentRuns.start({ sessionId: parentId, spaceId }, { goal: "Count the files" })));
    leadRunning(parentId);
    await app.sessions.send(parentId, { text: "From @design: hi", attachments: [], from: { sessionId: handle, title: "@design" } }, "queue");
    const stop = new AbortController();
    stop.abort();
    expect(text(await app.agentRuns.wait({ sessionId: parentId, spaceId, signal: stop.signal }, { handles: [handle] }))).toContain("cancelled");
    expect(app.sessions.queuedFor(parentId)).toHaveLength(1);
  }, 40_000);

  it("a question from another session through agent_ask ends the wait too", async () => {
    // THE MUTANT: deliverInterjection does not tell the wait.
    const { spaceId, parentId } = await boot({ script: longScript(20), delayMs: 100 });
    const handle = handleIn(text(await app.agentRuns.start({ sessionId: parentId, spaceId }, { goal: "Count the files" })));
    setTimeout(() => void app.sessions.deliverInterjection(parentId, { text: "which file?", from: { sessionId: handle, title: "peer" } }, { interruptFirst: false }), 200);
    const t0 = Date.now();
    const early = await app.agentRuns.wait({ sessionId: parentId, spaceId }, { handles: [handle] });
    expect(Date.now() - t0).toBeLessThan(1_500);
    expect(text(early)).toContain("Read it now");
  }, 40_000);

  it("returnOnMessage: false keeps the old wait, which collects the agents through a message", async () => {
    // THE MUTANT: the option ignored — the wait returns on the message all the same.
    const { spaceId, parentId } = await boot({ script: longScript(10), delayMs: 100 });
    const handle = handleIn(text(await app.agentRuns.start({ sessionId: parentId, spaceId }, { goal: "Count the files" })));
    leadRunning(parentId);
    setTimeout(() => void app.sessions.send(parentId, hello), 200);
    const result = await app.agentRuns.wait({ sessionId: parentId, spaceId }, { handles: [handle], timeoutMs: 30_000, returnOnMessage: false });
    expect(result.isError).toBe(false);
    expect(text(result)).toContain("All 1 delegated agent finished");
    expect(text(result)).not.toContain("A new message for you");
  }, 40_000);

  it("a message to another session does not end the wait", async () => {
    // THE MUTANT: listen on every session's messages rather than the lead's own.
    const { spaceId, parentId } = await boot({ script: longScript(10), delayMs: 100 });
    const other = app.sessions.create({ spaceId, agentKind: "fake", projectId: null, model: null, effort: null, permissionMode: "default" }).session.id;
    const handle = handleIn(text(await app.agentRuns.start({ sessionId: parentId, spaceId }, { goal: "Count the files" })));
    leadRunning(parentId);
    leadRunning(other);
    setTimeout(() => void app.sessions.send(other, hello), 200);
    const result = await app.agentRuns.wait({ sessionId: parentId, spaceId }, { handles: [handle], timeoutMs: 30_000 });
    expect(text(result)).toContain("All 1 delegated agent finished");
    expect(text(result)).not.toContain("A new message for you");
  }, 40_000);

  it("Realm's own messages to the lead, like a goal's next turn, do not end the wait", async () => {
    // THE MUTANT: every message wakes the wait, Realm's own included.
    const { spaceId, parentId } = await boot({ script: longScript(10), delayMs: 100 });
    const handle = handleIn(text(await app.agentRuns.start({ sessionId: parentId, spaceId }, { goal: "Count the files" })));
    leadRunning(parentId);
    setTimeout(() => void app.sessions.send(parentId, { text: "Continue toward the goal.", attachments: [], goal: "continuation" }), 200);
    const result = await app.agentRuns.wait({ sessionId: parentId, spaceId }, { handles: [handle], timeoutMs: 30_000 });
    expect(text(result)).toContain("All 1 delegated agent finished");
  }, 40_000);
});

/**
 * Nothing wakes an idle lead when its agents finish. A lead told by agent_wait to end its turn and
 * read a message could answer it and stop, leaving their reports unread, so the message itself says
 * which agents are still to collect.
 */
describe("a message to a lead with agents not yet collected names them", () => {
  const hello = { text: "are you there?", attachments: [], byPerson: true };
  const toLead = (fake: CaptureFake) => fake.sent.filter((t) => t.startsWith(hello.text));

  it("a queued message delivered when the turn ends names the uncollected agents and agent_wait", async () => {
    // THE MUTANT: no line — the lead reads the message with nothing about its agents.
    const leadTurn: FakeScript = [{ on: "LEAD TURN", emit: Array.from({ length: 10 }, (_, i) => ({ kind: "text" as const, text: `lead ${i}` })) }];
    const { spaceId, parentId, fake } = await boot({ script: [...leadTurn, ...longScript(60)], delayMs: 100 });
    const a = handleIn(text(await app.agentRuns.start({ sessionId: parentId, spaceId }, { goal: "Count the files", title: "Count files" })));
    const b = handleIn(text(await app.agentRuns.start({ sessionId: parentId, spaceId }, { goal: "Read the docs", title: "Read docs" })));
    await app.sessions.send(parentId, { text: "LEAD TURN", attachments: [], byPerson: true });
    await waitFor(() => app.sessions.get(parentId).status === "running");
    await app.sessions.send(parentId, hello);
    expect(app.sessions.queuedFor(parentId)).toHaveLength(1);
    expect(toLead(fake)).toHaveLength(0);
    // The lead's turn ends, and the queue delivers the message.
    await waitFor(() => toLead(fake).length === 1, { timeout: 10_000 });
    expect(app.sessions.get(a).status).not.toBe("idle");
    expect(toLead(fake)[0]).toContain(`Your agents not yet collected: ${a} ("Count files"), ${b} ("Read docs"). After you answer this, call ${AGENT_WAIT_TOOL_NAME} with those handles.`);
  }, 40_000);

  it("a message steered into the running turn carries the line", async () => {
    const leadTurn: FakeScript = [{ on: "LEAD TURN", emit: Array.from({ length: 10 }, (_, i) => ({ kind: "text" as const, text: `lead ${i}` })) }];
    const { spaceId, parentId, fake } = await boot({ script: [...leadTurn, ...longScript(60)], delayMs: 100 });
    const handle = handleIn(text(await app.agentRuns.start({ sessionId: parentId, spaceId }, { goal: "Count the files", title: "Count files" })));
    await app.sessions.send(parentId, { text: "LEAD TURN", attachments: [] });
    await waitFor(() => app.sessions.get(parentId).status === "running");
    await app.sessions.send(parentId, hello, "steer");
    await waitFor(() => toLead(fake).length === 1);
    expect(toLead(fake)[0]).toContain(`not yet collected: ${handle} ("Count files")`);
  }, 40_000);

  it("a lead with no agents gets the message unchanged", async () => {
    // THE MUTANT: the line goes on every message, an empty list and all.
    const { parentId, fake } = await boot();
    await app.sessions.send(parentId, hello);
    await waitFor(() => toLead(fake).length === 1);
    expect(toLead(fake)[0]).toBe(hello.text);
  });

  it("agents already collected are not named, and once all are collected the line goes", async () => {
    // THE MUTANT: name every run the lead ever started, collected ones included.
    const script: FakeScript = [{ on: "QUICK", emit: [{ kind: "text", text: "FINAL: quick one done" }] }, ...longScript(40)];
    const { spaceId, parentId, fake } = await boot({ script, delayMs: 100 });
    const quick = handleIn(text(await app.agentRuns.start({ sessionId: parentId, spaceId }, { goal: "QUICK" })));
    const slow = handleIn(text(await app.agentRuns.start({ sessionId: parentId, spaceId }, { goal: "slow", title: "Slow one" })));
    await waitFor(() => app.sessions.get(quick).status === "idle");
    expect(text(await app.agentRuns.wait({ sessionId: parentId, spaceId }, { handles: [quick] }))).toContain("FINAL: quick one done");
    await app.sessions.send(parentId, hello);
    await waitFor(() => toLead(fake).length === 1);
    expect(toLead(fake)[0]).toContain(`not yet collected: ${slow} ("Slow one").`);
    expect(toLead(fake)[0]).not.toContain(quick);
    await app.agentRuns.wait({ sessionId: parentId, spaceId }, { handles: [slow], timeoutMs: 30_000, returnOnMessage: false });
    await waitFor(() => app.sessions.get(parentId).status === "idle");
    await app.sessions.send(parentId, hello);
    await waitFor(() => toLead(fake).length === 2);
    expect(toLead(fake)[1]).toBe(hello.text);
  }, 40_000);

  it("a question through agent_ask carries the line too", async () => {
    const { spaceId, parentId, fake } = await boot({ script: longScript(40), delayMs: 100 });
    const handle = handleIn(text(await app.agentRuns.start({ sessionId: parentId, spaceId }, { goal: "Count the files", title: "Count files" })));
    await app.sessions.deliverInterjection(parentId, { text: "which file?", from: { sessionId: handle, title: "peer" } }, { interruptFirst: false });
    const asked = fake.sent.find((t) => t.startsWith("which file?"));
    expect(asked).toContain(`not yet collected: ${handle} ("Count files")`);
  }, 40_000);

  it("Realm's own messages, like a goal's next turn, carry no line", async () => {
    const { spaceId, parentId, fake } = await boot({ script: longScript(40), delayMs: 100 });
    handleIn(text(await app.agentRuns.start({ sessionId: parentId, spaceId }, { goal: "Count the files" })));
    await app.sessions.send(parentId, { text: "Continue toward the goal.", attachments: [], goal: "continuation" });
    await waitFor(() => fake.sent.some((t) => t.startsWith("Continue toward the goal.")));
    expect(fake.sent.find((t) => t.startsWith("Continue toward the goal."))).not.toContain("not yet collected");
  }, 40_000);
});

describe("the lead's mode reaches every sub-agent under it", () => {
  const script: FakeScript = [
    { on: "quick job", emit: [{ kind: "text", text: "FINAL: quick" }] },
    ...longScript(60),
  ];

  it("lowering the lead lowers a child above the new mode, settled or running, and nothing else", async () => {
    // THE MUTANTS: no cascade; cascading only a running child; cascading upward (raising the lead
    // raises a child it had lowered).
    const { spaceId, parentId } = await boot({ parentMode: "bypassPermissions", script, delayMs: 50 });
    const ctx = { sessionId: parentId, spaceId };
    // Settled but not yet collected: still in the registry, holding a report rather than a process.
    await app.agentRuns.start(ctx, { goal: "quick job" });
    const settled = childOf(spaceId, parentId);
    await waitFor(() => text(app.agentRuns.status(ctx)).includes("finished (done)"));
    await app.agentRuns.start(ctx, { goal: "long work" });
    await app.agentRuns.start(ctx, { goal: "long read-only look", constraints: { permissionMode: "plan" } });
    const kids = () => app.sessions.list(spaceId).filter((x) => x.id !== parentId && x.id !== settled.id);
    const [working, planning] = [kids().find((k) => k.permissionMode === "bypassPermissions")!, kids().find((k) => k.permissionMode === "plan")!];

    await app.sessions.setOptions(parentId, { permissionMode: "default" });
    expect(app.sessions.get(working.id).permissionMode).toBe("default");
    expect(app.sessions.get(planning.id).permissionMode).toBe("plan");
    expect(app.sessions.get(settled.id).permissionMode).toBe("default");

    await app.sessions.setOptions(parentId, { permissionMode: "bypassPermissions" });
    expect(app.sessions.get(working.id).permissionMode).toBe("default");
    await app.sessions.interrupt(parentId);
  }, 20_000);

  /** A lead in Full access whose child has finished its turn after starting a grandchild of its own,
   *  and handed it to `agent_wait` deferred: the child is settled, the grandchild still running. */
  async function settledChildWithGrandchild(opts: { parentMode?: string; child?: "acp:gemini" | "acp:antigravity"; grandchild?: "acp:gemini" | "acp:antigravity" } = {}) {
    const { spaceId, parentId } = await boot({ parentMode: opts.parentMode ?? "bypassPermissions", script, delayMs: 50 });
    const ctx = { sessionId: parentId, spaceId };
    await app.agentRuns.start(ctx, { goal: "quick job", ...(opts.child ? { constraints: { agentKind: opts.child } } : {}) });
    const child = childOf(spaceId, parentId);
    await waitFor(() => text(app.agentRuns.status(ctx)).includes("finished (done)"));
    const childCtx = { sessionId: child.id, spaceId };
    await app.agentRuns.start(childCtx, { goal: "long work", ...(opts.grandchild ? { constraints: { agentKind: opts.grandchild } } : {}) });
    const grandchildId = app.sessions.list(spaceId).find((s) => s.id !== parentId && s.id !== child.id)!.id;
    await app.agentRuns.wait(childCtx, { deferred: true });
    await waitFor(() => app.sessions.get(grandchildId).status === "running");
    expect(app.agentRuns.working(app.agentRuns.record(child.id)!, child.id)).toBeNull();
    return { parentId, childId: child.id, grandchildId };
  }

  it("a child that has ended its turn comes down with its lead, so it wakes to its grandchild's report in the lower mode", async () => {
    // THE MUTANT: walk only the lead's running runs — the settled child keeps Full access and wakes in it.
    const { parentId, childId } = await settledChildWithGrandchild();
    await app.sessions.setOptions(parentId, { permissionMode: "plan" });
    expect(app.sessions.get(childId).permissionMode).toBe("plan");
    await app.sessions.setOptions(parentId, { permissionMode: "bypassPermissions" });
    expect(app.sessions.get(childId).permissionMode).toBe("plan");
    await app.sessions.interrupt(childId);
  }, 20_000);

  it("the grandchild a settled child left running comes down too", async () => {
    // THE MUTANT: walk only running runs — the grandchild keeps Full access under a lead in Plan.
    const { parentId, grandchildId } = await settledChildWithGrandchild();
    expect(app.sessions.get(grandchildId).permissionMode).toBe("bypassPermissions");
    await app.sessions.setOptions(parentId, { permissionMode: "plan" });
    expect(app.sessions.get(grandchildId).permissionMode).toBe("plan");
    await app.sessions.interrupt(grandchildId);
  }, 20_000);

  it("a grandchild Realm cannot hold to read-only is stopped, and says why, though the child between them has settled", async () => {
    // THE MUTANT: walk only running runs — the grandchild keeps editing under a lead the person made read-only.
    const { parentId, childId, grandchildId } = await settledChildWithGrandchild({ grandchild: "acp:gemini" });
    expect(app.sessions.get(grandchildId).agentKind).toBe("acp:gemini");
    expect(app.sessions.get(grandchildId).permissionMode).toBe("bypassPermissions");
    await app.sessions.setOptions(parentId, { permissionMode: "plan" });
    expect(app.sessions.get(grandchildId).permissionMode).toBe("default");
    expect(app.agentRuns.record(grandchildId)?.stopNote).toBe("Stopped when the session that started it went to Plan: Realm cannot hold Gemini to a read-only mode.");
    await waitFor(() => app.agentRuns.record(grandchildId)?.outcome === "stopped");
    expect(app.sessions.get(childId).permissionMode).toBe("plan");
  }, 20_000);

  it("the grandchild under a settled child Realm cannot hold still comes down to plan", async () => {
    // THE MUTANTS:
    // 1. skipping explicit cascadeMode after lowering the ACP child to default: grandchild stops at default instead of plan;
    // 2. leaving a Full-access ACP child at bypassPermissions when the lead drops to plan.
    const { parentId, childId, grandchildId } = await settledChildWithGrandchild({ child: "acp:gemini" });
    expect(app.sessions.get(childId).permissionMode).toBe("bypassPermissions");
    expect(app.sessions.get(grandchildId).permissionMode).toBe("bypassPermissions");
    await app.sessions.setOptions(parentId, { permissionMode: "plan" });
    expect(app.sessions.get(childId).permissionMode).toBe("default");
    expect(app.sessions.get(grandchildId).permissionMode).toBe("plan");
    await app.sessions.interrupt(grandchildId);
  }, 20_000);

  it("the grandchild under a settled default ACP child still comes down to plan", async () => {
    // THE MUTANT: recurse only through `setOptions`: a child already at default hides everything under it.
    const { parentId, grandchildId } = await settledChildWithGrandchild({ parentMode: "default", child: "acp:gemini" });
    expect(app.sessions.get(grandchildId).permissionMode).toBe("default");
    await app.sessions.setOptions(parentId, { permissionMode: "plan" });
    expect(app.sessions.get(grandchildId).permissionMode).toBe("plan");
    await app.sessions.interrupt(grandchildId);
  }, 20_000);

  it("lowering a Full-access lead to acceptEdits or default lowers an ACP child to default without stopping it", async () => {
    // THE MUTANT: gating cascadeMode on AGENT_SUPPORTS_PERMISSION_MODES: the ACP child keeps
    // bypassPermissions and keeps auto-approving after its lead left Full access.
    const { spaceId, parentId } = await boot({ parentMode: "bypassPermissions", script, delayMs: 50 });
    const ctx = { sessionId: parentId, spaceId };
    await app.agentRuns.start(ctx, { goal: "long work", constraints: { agentKind: "acp:antigravity" } });
    const runningChild = childOf(spaceId, parentId);
    expect(runningChild.permissionMode).toBe("bypassPermissions");
    await waitFor(() => app.sessions.get(runningChild.id).status === "running");

    await app.sessions.setOptions(parentId, { permissionMode: "acceptEdits" });
    expect(app.sessions.get(runningChild.id).permissionMode).toBe("default");
    expect(text(app.agentRuns.status(ctx))).toContain(`${runningChild.id}: running`);

    // Raising the lead back never raises the child back.
    await app.sessions.setOptions(parentId, { permissionMode: "bypassPermissions" });
    expect(app.sessions.get(runningChild.id).permissionMode).toBe("default");
    await app.sessions.interrupt(parentId);
  }, 20_000);

  it("a finished child Realm cannot hold is lowered to default on plan but not marked stopped", async () => {
    // THE MUTANT: stop every unheld child — a finished one's card would read "Stopped when …".
    const { spaceId, parentId } = await boot({ parentMode: "bypassPermissions", script, delayMs: 50 });
    const ctx = { sessionId: parentId, spaceId };
    await app.agentRuns.start(ctx, { goal: "quick job", constraints: { agentKind: "acp:gemini" } });
    const child = childOf(spaceId, parentId);
    expect(child.permissionMode).toBe("bypassPermissions");
    await waitFor(() => text(app.agentRuns.status(ctx)).includes("finished (done)"));
    await app.sessions.setOptions(parentId, { permissionMode: "plan" });
    expect(app.sessions.get(child.id).permissionMode).toBe("default");
    expect(app.agentRuns.record(child.id)?.stopNote).toBeUndefined();
  }, 20_000);

  it("real AcpAdapter: a Full-access lead's ACP sub-agent auto-approves permissions, and asks again once the lead drops to default", async () => {
    // End-to-end proof through createApp + real AcpAdapter + fake-acp-agent.mjs over stdio JSON-RPC.
    // THE MUTANTS:
    // 1. childPermissionMode downgrades acp:antigravity to default: child blocks on waiting_permission;
    // 2. cascadeMode skips ACP: lowering lead to default leaves fullAccess=true in the live AcpAdapter.
    const fakeAcp = fileURLToPath(new URL("../../../../packages/adapters/src/acp/fixtures/fake-acp-agent.mjs", import.meta.url));
    const home = tempDir("realm-ar-acp-");
    const fake = new CaptureFake({ script: CHILD_SCRIPT, delayMs: 5 });
    const antigravity = new AcpAdapter({
      kind: "acp:antigravity", bin: process.execPath, args: [fakeAcp],
      label: "Antigravity", loginHint: "Run `agy`.",
    });
    app = await createApp({
      home, port: 0,
      adapters: { fake, claude: fake, "acp:antigravity": antigravity },
      agentRun: { timeouts: { baseMs: 10_000, perTurnMs: 0, pollMs: 25 } },
    });
    const profile = new ProfilesStore(app.db).create({ name: "P", icon: "x", color: "#000" });
    const space = new SpacesStore(app.db, home).create({ profileId: profile.id, name: "S", icon: "folder" });
    const lead = app.sessions.create({
      spaceId: space.id, agentKind: "claude", projectId: null, model: null, effort: null,
      permissionMode: "bypassPermissions",
    }).session;
    const ctx = { sessionId: lead.id, spaceId: space.id };

    const started = await app.agentRuns.start(ctx, { goal: "PERMITREPORT", constraints: { agentKind: "acp:antigravity" } });
    expect(started.isError).toBe(false);
    const child = childOf(space.id, lead.id);
    expect(child.permissionMode).toBe("bypassPermissions");

    const waited = await app.agentRuns.wait(ctx, { handles: [child.id], timeoutMs: 10_000 });
    expect(waited.isError).toBe(false);
    expect(text(waited)).toContain("FINAL: permitted");
    const firstEvents = app.sessions.events(child.id, 0, 500).map((e) => e.event);
    expect(firstEvents.filter((e) => e.type === "permission_request")).toEqual([]);
    expect(firstEvents.filter((e) => e.type === "status").map((e) => e.payload.status)).not.toContain("waiting_permission");
    expect(firstEvents.find((e) => e.type === "tool_result")?.payload).toMatchObject({ content: "outcome:allow-once", isError: false });

    // Lower the lead to default: cascadeMode updates the live AcpAdapter so the next permission asks.
    await app.sessions.setOptions(lead.id, { permissionMode: "default" });
    expect(app.sessions.get(child.id).permissionMode).toBe("default");
    const sent = await app.agentRuns.send(ctx, { handle: child.id, message: "PERMITREPORT" });
    expect(sent.isError).toBe(false);
    await waitFor(() => app.sessions.get(child.id).status === "waiting_permission", { timeout: 10_000 });
    const req = app.sessions.events(child.id, 0, 500).map((e) => e.event).find((e) => e.type === "permission_request");
    expect(req?.type).toBe("permission_request");
    await app.sessions.respondPermission(child.id, req!.type === "permission_request" ? req!.payload.requestId : "", "allow");
    const secondWait = await app.agentRuns.wait(ctx, { handles: [child.id], timeoutMs: 10_000 });
    expect(secondWait.isError).toBe(false);
    expect(text(secondWait)).toContain("FINAL: permitted");
  }, 30_000);
});

describe("the budget is working time", () => {
  it("a child held on the user's permission past its whole budget still finishes, not times out", async () => {
    // THE MUTANT: a fixed deadline — the child is interrupted for a wait the user caused.
    const { spaceId, parentId } = await boot({
      timeouts: { baseMs: 400, perTurnMs: 0, pollMs: 20 },
      script: [{ on: "You are a delegated agent.", emit: [
        { kind: "tool", name: "Bash", input: { command: "pnpm test" }, needsPermission: true, result: "ok" },
        { kind: "text", text: "FINAL: tests pass" },
      ] }],
    });
    const ctx = { sessionId: parentId, spaceId };
    await app.agentRuns.start(ctx, { goal: "run the tests" });
    const child = childOf(spaceId, parentId);
    await waitFor(() => app.sessions.get(child.id).status === "waiting_permission");
    await new Promise((r) => setTimeout(r, 1000));
    const ask = app.sessions.events(child.id, 0, 500).map((e) => e.event).find((e) => e.type === "permission_request");
    await app.sessions.respondPermission(child.id, ask!.type === "permission_request" ? ask!.payload.requestId : "", "allow");
    const result = await app.agentRuns.wait(ctx, {});
    expect(text(result)).toContain("All 1 delegated agent finished");
    expect(text(result)).toContain("FINAL: tests pass");
  }, 20_000);
});

describe("when the budget runs out: the report first, then the interrupt", () => {
  const REPORT_ASK = "Your time budget has run out";
  /** A child that edits a file, says so, then sits in a long tool call (a suite, a CI watch) past its
   *  deadline. `onAsk` is what it does with the request for its report. */
  const midWork = (onAsk: "answer" | "ignore"): FakeScript => [
    { on: "You are a delegated agent.", emit: [
      { kind: "text", text: "partial: editing a.txt" },
      { kind: "tool", name: "Edit", input: { file_path: "a.txt", old_string: "one", new_string: "two" }, result: "ok" },
      { kind: "text", text: "partial: a.txt edited, running the suite" },
      { kind: "tool", name: "Bash", input: { command: "pnpm vitest run" }, result: "passed", holdMs: 60_000 },
    ] },
    { on: REPORT_ASK, emit: onAsk === "answer"
      ? [{ kind: "text", text: "REPORT: a.txt changed, the suite had not finished" }]
      : [{ kind: "tool", name: "Bash", input: { command: "pnpm vitest run" }, result: "passed", holdMs: 60_000 }] },
  ];
  const timeouts = { baseMs: 400, perTurnMs: 0, pollMs: 20, graceMs: 2_500 };
  const asksOf = (childId: string) => app.sessions.events(childId, 0, 1000).map((e) => e.event)
    .filter((e) => e.type === "user_message" && e.payload.text.includes(REPORT_ASK));

  it("asks a child that is mid-tool-call for its report, waits for it, and hands back only that report and the files it edited", async () => {
    // THE MUTANTS: no request (the run ends without REPORT), no grace (interrupted before it can
    // answer), the request queued rather than steered (it waits behind the 60s call), a reported
    // child handed back everything it said, no files list.
    const { spaceId, parentId } = await boot({ script: midWork("answer"), timeouts });
    const began = Date.now();
    const result = await app.agentRuns.run({ sessionId: parentId, spaceId }, { goal: "change a.txt" });
    const took = Date.now() - began;
    const child = childOf(spaceId, parentId);
    expect(asksOf(child.id)).toHaveLength(1);
    expect(result.isError).toBe(true);
    const out = text(result);
    expect(out).toContain("It was asked for its report and wrote it before the grace period ended.");
    expect(out).toContain("REPORT: a.txt changed, the suite had not finished");
    for (const line of ["partial: editing a.txt", "partial: a.txt edited, running the suite"]) expect(out).not.toContain(line);
    expect(out).toContain(`Its full transcript is available through session_read (session ${child.id}): session_read {"sessionId":"${child.id}","sinceSeq":0}`);
    expect(out).toContain("Files changed (1, from its Edit, Write and apply_patch calls; changes made by shell commands are not listed):\n- a.txt");
    // Answered inside the grace, so it was not held for all of it.
    expect(took).toBeLessThan(timeouts.baseMs + timeouts.graceMs);
    expect(app.agentRuns.record(child.id)?.outcome).toBe("timeout");
  }, 20_000);

  it("interrupts a child that ignores the request once the grace is over, and hands back its last message, where to read the rest, and its files", async () => {
    // THE MUTANTS: every timeout treated as reported — the parent gets nothing of what it said; the
    // old everything-it-said default — every earlier message comes back too; no pointer to the rest.
    const { spaceId, parentId } = await boot({ script: midWork("ignore"), timeouts });
    const began = Date.now();
    const result = await app.agentRuns.run({ sessionId: parentId, spaceId }, { goal: "change a.txt" });
    const took = Date.now() - began;
    const child = childOf(spaceId, parentId);
    expect(asksOf(child.id)).toHaveLength(1);
    const out = text(result);
    expect(out).toContain("did not write one before the grace period ended, and was interrupted.");
    expect(out).toContain("DELEGATED AGENT'S LAST MESSAGE");
    expect(out).toContain("partial: a.txt edited, running the suite");
    expect(out).not.toContain("partial: editing a.txt");
    expect(out).toContain("That is only its last message. It said 2 messages (");
    expect(out).toContain(`session_read {"sessionId":"${child.id}","sinceSeq":0}`);
    expect(out).toContain("- a.txt");
    expect(took).toBeGreaterThanOrEqual(timeouts.baseMs + timeouts.graceMs);
    await waitFor(() => app.sessions.get(child.id).status === "idle");
  }, 20_000);

  it("gives agent_wait the same report: the child's report, where to read the rest, and the files", async () => {
    const { spaceId, parentId } = await boot({ script: midWork("answer"), timeouts });
    const ctx = { sessionId: parentId, spaceId };
    await app.agentRuns.start(ctx, { goal: "change a.txt" });
    const out = text(await app.agentRuns.wait(ctx, {}));
    expect(out).toContain("did NOT finish (timeout)");
    expect(out).toContain("It was asked for its report and wrote it before the grace period ended.");
    expect(out).toContain("REPORT: a.txt changed");
    expect(out).not.toContain("partial: editing a.txt");
    const child = childOf(spaceId, parentId);
    expect(out).toContain(`Its full transcript is available through session_read (session ${child.id}): session_read {"sessionId":"${child.id}","sinceSeq":0}`);
    expect(out).toContain("- a.txt");
  }, 20_000);

  it("with full: true, agent_run and agent_wait hand back everything a cut-short child said, as before", async () => {
    // THE MUTANT: drop `full` on the way to reportBody — the old output is no longer reachable.
    const { spaceId, parentId } = await boot({ script: midWork("ignore"), timeouts });
    const ctx = { sessionId: parentId, spaceId };
    const viaRun = text(await app.agentRuns.run(ctx, { goal: "change a.txt", full: true }));
    await app.agentRuns.start(ctx, { goal: "change a.txt" });
    const viaWait = text(await app.agentRuns.wait(ctx, { full: true }));
    for (const out of [viaRun, viaWait]) {
      expect(out).toContain("everything the DELEGATED AGENT said (2 messages, in order)");
      expect(out).toContain("partial: editing a.txt");
      expect(out).toContain("partial: a.txt edited, running the suite");
      expect(out).not.toContain("That is only its last message");
    }
  }, 30_000);

  it("cuts a cut-short child's huge last message to its end, and session_read still reads every word of it", async () => {
    // THE MUTANTS: the tail taken from the start (the end, where a run stops, is lost); no tail at all
    // (the whole message comes back); session_read unable to reach what the tail left out.
    const huge = `HUGE-START ${"y".repeat(20_000)} HUGE-END`;
    const { spaceId, parentId } = await boot({ timeouts, script: [
      { on: "You are a delegated agent.", emit: [
        { kind: "text", text: "partial: early note" },
        { kind: "text", text: huge },
        { kind: "tool", name: "Bash", input: { command: "pnpm vitest run" }, result: "passed", holdMs: 60_000 },
      ] },
      { on: REPORT_ASK, emit: [{ kind: "tool", name: "Bash", input: { command: "sleep" }, result: "ok", holdMs: 60_000 }] },
    ] });
    const ctx = { sessionId: parentId, spaceId };
    await app.agentRuns.start(ctx, { goal: "go" });
    const out = text(await app.agentRuns.wait(ctx, {}));
    const child = childOf(spaceId, parentId);
    expect(out).toContain("HUGE-END");
    expect(out).not.toContain("HUGE-START");
    expect(out).not.toContain("partial: early note");
    expect(out).toContain(`its last 4000 of ${huge.length} characters`);
    expect(out.length).toBeLessThan(8_000);

    const cfg = app.gateway.register(parentId, spaceId) as Extract<McpServerConfig, { url: string }>;
    const client = new Client({ name: "t", version: "1.0.0" }, { capabilities: {} });
    await client.connect(new StreamableHTTPClientTransport(new URL(cfg.url), { requestInit: { headers: cfg.headers } }));
    const read = async (args: Record<string, unknown>) => text((await client.callTool({ name: "realm-workspace__session_read", arguments: { sessionId: child.id, ...args } })) as CallToolResult);
    const page = await read({ sinceSeq: 0 });
    expect(page).toContain("partial: early note");
    const seq = Number(/HUGE-START[^\n]*session_read with entry (\d+)/.exec(page)?.[1]);
    let from = 1;
    while (from <= huge.length) {
      const part = await read({ entry: seq, from });
      const [start, end] = /characters (\d+)–(\d+) of/.exec(part)!.slice(1).map(Number) as [number, number];
      expect(part).toContain(huge.slice(start - 1, end));
      from = end + 1;
    }
    expect(from).toBe(huge.length + 1);
    await client.close();
  }, 30_000);

  it("lists a worktree's changes from git, including a file only a shell command made", async () => {
    // THE MUTANT: the tool calls read even where git can see more — the shell-made file is missing.
    // The budget has to outlast the worktree and the edit, or the shell step this waits for never comes.
    const { spaceId, parentId, folder } = await boot({ script: [{ on: "You are a delegated agent.", emit: [
      { kind: "tool", name: "Edit", input: { file_path: "a.txt", old_string: "one", new_string: "two" }, result: "ok", apply: true },
      { kind: "tool", name: "Bash", input: { command: "make gen" }, result: "ok", holdMs: 60_000 },
    ] }, { on: REPORT_ASK, emit: [{ kind: "text", text: "REPORT: done what I could" }] }], timeouts: { ...timeouts, baseMs: 3_000 } });
    initRepo(folder);
    const pending = app.agentRuns.run({ sessionId: parentId, spaceId }, { goal: "change a.txt", constraints: { newWorktree: true } });
    await waitFor(() => app.sessions.list(spaceId).length === 2);
    const child = childOf(spaceId, parentId);
    await waitFor(() => app.sessions.events(child.id, 0, 500).some((e) => e.event.type === "tool_call" && e.event.payload.name === "Bash"));
    writeFileSync(join(app.sessions.get(child.id).cwd!, "gen.txt"), "made by make\n");
    const out = text(await pending);
    expect(out).toContain("Files changed (2, from git status of its own worktree):\n- a.txt\n- gen.txt");
  }, 20_000);

  it("names the first 40 files a child wrote, and says how many more there are", async () => {
    // THE MUTANT: the list uncapped, or the count taken from the names shown.
    const { spaceId, parentId } = await boot({ script: [{ on: "You are a delegated agent.", emit: [
      ...Array.from({ length: 43 }, (_, i) => ({ kind: "tool" as const, name: "Write", input: { file_path: `f${i}.txt`, content: "x" }, result: "ok" })),
      { kind: "text", text: "FINAL: wrote them" },
    ] }] });
    const out = text(await app.agentRuns.run({ sessionId: parentId, spaceId }, { goal: "write files" }));
    expect(out).toContain("Files changed (43, from its Edit, Write");
    expect(out).toContain("- f39.txt\n- and 3 more; its transcript has every call");
    expect(out).not.toContain("- f40.txt");
  }, 20_000);

  it("reaches a child whose turn ended on a background job without a report", async () => {
    // The child is idle, not mid-turn: the request starts a turn of its own.
    const { spaceId, parentId } = await boot({ script: [{ on: "You are a delegated agent.", emit: [
      { kind: "background", description: "watch CI", runMs: 60_000 },
    ] }, { on: REPORT_ASK, emit: [{ kind: "text", text: "REPORT: CI was still running" }] }], timeouts });
    const result = await app.agentRuns.run({ sessionId: parentId, spaceId }, { goal: "watch CI" });
    expect(asksOf(childOf(spaceId, parentId).id)).toHaveLength(1);
    expect(text(result)).toContain("REPORT: CI was still running");
  }, 20_000);
});

describe("a turn that ends on background work is not the end of the run", () => {
  const REPORT_ASK = "Your time budget has run out";

  it("waits for the background agent to report back and hands back the turn that followed", async () => {
    // THE MUTANT: a turn's end taken as the run's end — the parent gets "waiting on CI".
    const { spaceId, parentId } = await boot({ script: [{ on: "You are a delegated agent.", emit: [
      { kind: "background", description: "watch CI", runMs: 600, after: [{ kind: "text", text: "FINAL: CI passed" }] },
      { kind: "text", text: "Started a CI watcher, waiting on it" },
    ] }] });
    const result = await app.agentRuns.run({ sessionId: parentId, spaceId }, { goal: "watch CI" });
    const out = text(result);
    expect(result.isError).toBe(false);
    expect(out).toContain("FINAL: CI passed");
    expect(out).not.toContain("waiting on it");
    expect(out).toContain("was waited for until that command reported back and its next turn finished.");
    expect(app.agentRuns.record(childOf(spaceId, parentId).id)?.outcome).toBe("done");
  }, 20_000);

  it("returns at the budget from a child holding a Monitor that never reports, and says it was still running", async () => {
    // THE MUTANT: the deadline skipped while background work runs — the wait never returns.
    const timeouts = { baseMs: 400, perTurnMs: 0, pollMs: 20, graceMs: 1_000 };
    const { spaceId, parentId } = await boot({ script: [
      { on: "You are a delegated agent.", emit: [
        { kind: "tool", name: "Monitor", input: { command: "tail -f build.log" }, result: "Monitor started" },
        { kind: "text", text: "Watching the build log" },
      ] },
      { on: REPORT_ASK, emit: [{ kind: "text", text: "REPORT: the build never finished" }] },
    ], timeouts });
    // The Monitor's command never exits, so its shell stays under the child's engine for good.
    (app.sessions as unknown as { d: { backgroundShells: () => Promise<ReadonlySet<string>> } }).d.backgroundShells =
      async () => new Set(app.sessions.list(spaceId).map((s) => s.id).filter((id) => id !== parentId));
    const ctx = { sessionId: parentId, spaceId };
    const began = Date.now();
    await app.agentRuns.start(ctx, { goal: "watch the build" });
    const out = text(await app.agentRuns.wait(ctx, {}));
    expect(Date.now() - began).toBeLessThan(timeouts.baseMs + timeouts.graceMs + 3_000);
    expect(out).toContain("did NOT finish (timeout)");
    expect(out).toContain("Its budget ran out with a background command it started still running.");
    expect(out).toContain("REPORT: the build never finished");
  }, 20_000);
});

describe("titles — the task's name, not the boilerplate", () => {
  it("takes the caller's title, and names the child by its task when there is none", async () => {
    // THE MUTANTS: the title argument ignored; the old "Agent: <first line>".
    const { spaceId, parentId } = await boot();
    const ctx = { sessionId: parentId, spaceId };
    const started = await app.agentRuns.start(ctx, { title: "Theme migration", goal: "You are implementing a feature. Write the migration." });
    expect(text(started)).toContain('("Theme migration")');
    await app.agentRuns.start(ctx, { goal: "Read-only research task. Repo: /Users/c/realm. Find every caller of setOptions." });
    const titles = app.sessions.list(spaceId).filter((x) => x.id !== parentId).map((x) => x.title).sort();
    expect(titles).toEqual(["Find every caller of setOptions", "Theme migration"]);
    await app.agentRuns.wait(ctx, {});
  });

  it("lets a title generator improve a name read out of the goal, and never one the caller gave", async () => {
    // THE MUTANT: suggestTitle called whatever the caller said — the lead's own name overwritten.
    const asked: string[] = [];
    const { spaceId, parentId } = await boot({ titleGenerator: async (t) => { asked.push(t); return "Setter audit"; } });
    const ctx = { sessionId: parentId, spaceId };
    await app.agentRuns.run(ctx, { title: "Kept as given", goal: "Look at the setters." });
    await app.agentRuns.run(ctx, { goal: "Read-only research task. Find every caller of setOptions." });
    await waitFor(() => app.sessions.list(spaceId).some((x) => x.title === "Setter audit"));
    expect(app.sessions.list(spaceId).filter((x) => x.id !== parentId).map((x) => x.title).sort()).toEqual(["Kept as given", "Setter audit"]);
    expect(asked).toEqual(["Read-only research task. Find every caller of setOptions."]);
  });

  it("renames, once, the children still wearing the old generated title — never one renamed by hand", async () => {
    // THE MUTANTS: matching on the prefix alone (a hand-renamed "Agent: mine" gets clobbered), and a
    // repair that is not idempotent.
    const { home, spaceId, parentId } = await boot();
    const ctx = { sessionId: parentId, spaceId };
    await app.agentRuns.run(ctx, { goal: "You are implementing a feature. Add the font-size picker." });
    await app.agentRuns.run(ctx, { goal: "Read-only research task. Find the callers." });
    const [a, b] = app.sessions.list(spaceId).filter((x) => x.id !== parentId);
    const items = new ItemsStore(app.db);
    const sessions = new SessionsStore(app.db);
    // Both as a build before this one left them: the old string on the session and on its item…
    for (const s of [a!, b!]) {
      const old = legacyTitle("Agent: ", app.agentRuns.record(s.id)!.goal);
      sessions.update({ id: s.id, title: old });
      items.update({ id: items.findByRefId(s.id)!.id, title: old });
    }
    // …and the second renamed by hand since, which touches the item alone.
    items.update({ id: items.findByRefId(b!.id)!.id, title: "Agent: my callers list" });
    const before = sessions.get(b!.id)!.title;
    await app.close();

    const reboot = async () => {
      app = await createApp({ home, port: 0, adapters: { fake: new CaptureFake({ script: CHILD_SCRIPT }) }, agentRun: { timeouts: { baseMs: 5000, perTurnMs: 0, pollMs: 20 } } });
    };
    await reboot();
    expect(app.sessions.get(a!.id).title).toBe("Add the font-size picker");
    expect(new ItemsStore(app.db).findByRefId(a!.id)!.title).toBe("Add the font-size picker");
    expect(app.sessions.get(b!.id).title).toBe(before);
    expect(new ItemsStore(app.db).findByRefId(b!.id)!.title).toBe("Agent: my callers list");
    expect(app.agentRuns.retitleLegacyChildren()).toBe(0);
  });
});

/** §2.1 of the coordination spec: a lead messages and stops its own sub-agents. */
describe("agent_send / agent_stop — a lead talks to its running sub-agents", () => {
  const FOLLOW_UP: FakeScript = [...longScript(60), { on: "also check the iOS folder", emit: [{ kind: "text", text: "FOLLOW-UP: checked the iOS folder" }] }];
  const fromLead = (childId: string, parentId: string, words: string) =>
    app.sessions.events(childId, 0, 2000).some((e) => e.event.type === "user_message" && e.event.payload.text.includes(words) && e.event.payload.from?.sessionId === parentId);

  it("steers a message into a running child's turn, marked as the lead's", async () => {
    const { spaceId, parentId } = await boot({ script: longScript(60), delayMs: 50 });
    const ctx = { sessionId: parentId, spaceId };
    const id = handleIn(text(await app.agentRuns.start(ctx, { goal: "go", title: "Survey" })));
    await waitFor(() => app.sessions.get(id).status === "running");
    const sent = await app.agentRuns.send(ctx, { handle: id, message: "also check the iOS folder" });
    expect(sent.isError).toBe(false);
    expect(text(sent)).toBe("Steered into Survey's running turn.");
    // In the transcript now, mid-turn. THE MUTANT: queue it, and it shows only once the turn ends.
    expect(fromLead(id, parentId, "also check the iOS folder")).toBe(true);
    expect(app.sessions.events(id, 0, 2000).some((e) => e.event.type === "assistant_text" && e.event.payload.text === "step 59")).toBe(false);
    await app.sessions.interrupt(parentId);
  });

  it("queues a message for the end of the turn when asked to", async () => {
    const { spaceId, parentId } = await boot({ script: longScript(60), delayMs: 50 });
    const ctx = { sessionId: parentId, spaceId };
    const id = handleIn(text(await app.agentRuns.start(ctx, { goal: "go", title: "Survey" })));
    await waitFor(() => app.sessions.get(id).status === "running");
    const sent = await app.agentRuns.send(ctx, { handle: id, message: "next, the tests", mode: "queue" });
    expect(text(sent)).toBe("Queued for Survey: it will read it when its turn ends.");
    await waitFor(() => app.sessions.queuedFor(id).some((w) => w.msg.text === "next, the tests" && w.msg.from?.sessionId === parentId));
    await app.sessions.interrupt(parentId);
  });

  it("starts a new turn in a finished child, keeps its session, and puts it back in the lead's agent_wait set", async () => {
    // THE MUTANT: send without reviving the run, and agent_wait calls the handle unknown — the
    // follow-up's answer never reaches the lead.
    const { spaceId, parentId } = await boot({ script: FOLLOW_UP, delayMs: 5 });
    const ctx = { sessionId: parentId, spaceId };
    const id = handleIn(text(await app.agentRuns.start(ctx, { goal: "go", title: "Survey", constraints: { maxTurns: 1 } })));
    expect(text(await app.agentRuns.wait(ctx, { handles: [id] }))).toContain("step 59");
    const sent = await app.agentRuns.send(ctx, { handle: id, message: "also check the iOS folder", timeoutMs: 60_000 });
    expect(sent.isError).toBe(false);
    expect(text(sent)).toBe(`Survey had finished; it is working on your message now, with a budget of 1:00. Collect it with ${AGENT_WAIT_TOOL_NAME} (handle: ${id}).`);
    expect(app.agentRuns.record(id)!.outcome).toBeUndefined();
    const collected = text(await app.agentRuns.wait(ctx, { handles: [id], timeoutMs: 20_000 }));
    expect(collected).toContain("FOLLOW-UP: checked the iOS folder");
    expect(collected).toContain("All 1 delegated agent finished.");
    expect(app.sessions.list(spaceId)).toHaveLength(2);
    expect(app.agentRuns.record(id)!.outcome).toBe("done");
    expect(app.agentRuns.record(id)!.budgetMs).toBe(60_000);
  });

  it("a revived child keeps its mode, held again to its lead's mode as it is now", async () => {
    // THE MUTANT: revive without re-capping, and a child born in Accept edits keeps writing after the
    // person put its lead in Plan.
    const { spaceId, parentId } = await boot({ script: FOLLOW_UP, parentKind: "claude", parentMode: "acceptEdits" });
    const ctx = { sessionId: parentId, spaceId };
    const id = handleIn(text(await app.agentRuns.start(ctx, { goal: "go", title: "Survey" })));
    await app.agentRuns.wait(ctx, { handles: [id] });
    expect(app.sessions.get(id).permissionMode).toBe("acceptEdits");
    await app.sessions.setOptions(parentId, { permissionMode: "plan" });
    await app.agentRuns.send(ctx, { handle: id, message: "also check the iOS folder" });
    expect(app.sessions.get(id).permissionMode).toBe("plan");
    await app.agentRuns.wait(ctx, { handles: [id], timeoutMs: 20_000 });
  });

  it("revives a finished child whose report was never collected, and says the old report is in its transcript", async () => {
    const { spaceId, parentId } = await boot({ script: FOLLOW_UP, delayMs: 5 });
    const ctx = { sessionId: parentId, spaceId };
    const id = handleIn(text(await app.agentRuns.start(ctx, { goal: "go", title: "Survey" })));
    await waitFor(() => app.agentRuns.record(id)?.outcome === "done");
    const sent = text(await app.agentRuns.send(ctx, { handle: id, message: "also check the iOS folder" }));
    expect(sent).toContain("Survey had finished; it is working on your message now");
    expect(sent).toContain("Its earlier report was not collected");
    const collected = text(await app.agentRuns.wait(ctx, { handles: [id], timeoutMs: 20_000 }));
    expect(collected).toContain("FOLLOW-UP: checked the iOS folder");
  });

  it("refuses a session that is not one of the caller's sub-agents, both a stranger's child and its own lead", async () => {
    // THE MUTANT: drop the ownership check, and any session can steer or stop any other's agents.
    const { spaceId, parentId } = await boot({ script: longScript(60), delayMs: 50 });
    const ctx = { sessionId: parentId, spaceId };
    const id = handleIn(text(await app.agentRuns.start(ctx, { goal: "go" })));
    const stranger = app.sessions.create({ spaceId, agentKind: "fake", projectId: null, model: null, effort: null, permissionMode: "default" }).session.id;
    for (const call of [
      app.agentRuns.send({ sessionId: stranger, spaceId }, { handle: id, message: "hi" }),
      app.agentRuns.stop({ sessionId: stranger, spaceId }, { handle: id }),
      app.agentRuns.send({ sessionId: id, spaceId }, { handle: parentId, message: "hi" }),
      app.agentRuns.stop({ sessionId: id, spaceId }, { handle: parentId }),
    ]) {
      const r = await call;
      expect(r.isError).toBe(true);
      expect(text(r)).toContain("is not one of your sub-agents");
    }
    expect(fromLead(id, stranger, "hi")).toBe(false);
    expect(app.sessions.get(id).status).not.toBe("idle");
    await app.sessions.interrupt(parentId);
  });

  it("stops a child through the session's own stop, and its report and card say the lead stopped it and why", async () => {
    const { spaceId, parentId } = await boot({ script: longScript(60), delayMs: 50 });
    const ctx = { sessionId: parentId, spaceId };
    const id = handleIn(text(await app.agentRuns.start(ctx, { goal: "go", title: "Survey" })));
    await waitFor(() => app.sessions.events(id, 0, 500).some((e) => e.event.type === "assistant_text"));
    const interrupt = vi.spyOn(app.sessions, "interrupt");
    const stopped = await app.agentRuns.stop(ctx, { handle: id, reason: "duplicate of Theme migration" });
    expect(stopped.isError).toBe(false);
    expect(text(stopped)).toBe("Stopped Survey.");
    // The Stop button's path, called with nothing but the child's id: no signal code of its own.
    expect(interrupt).toHaveBeenCalledWith(id);
    const collected = text(await app.agentRuns.wait(ctx, { handles: [id], timeoutMs: 10_000 }));
    expect(collected).toContain("did NOT finish (stopped)");
    expect(collected).toContain("Stopped by its lead: duplicate of Theme migration");
    expect(app.agentRuns.record(id)!.stopNote).toBe("Stopped by its lead: duplicate of Theme migration");
  });

  it("says a child that already finished had nothing to stop, and leaves it be", async () => {
    const { spaceId, parentId } = await boot();
    const ctx = { sessionId: parentId, spaceId };
    const id = handleIn(text(await app.agentRuns.start(ctx, { goal: "go", title: "Survey" })));
    await waitFor(() => app.agentRuns.record(id)?.outcome === "done");
    const interrupt = vi.spyOn(app.sessions, "interrupt");
    const r = await app.agentRuns.stop(ctx, { handle: id });
    expect(text(r)).toBe("Survey had already finished; there was nothing to stop.");
    expect(interrupt).not.toHaveBeenCalled();
    expect(app.agentRuns.record(id)!.stopNote).toBeUndefined();
  });

  it("warns, without refusing, when a lead sends one child more than 5 messages in 2 minutes", async () => {
    const { spaceId, parentId } = await boot({ script: longScript(200), delayMs: 50 });
    const ctx = { sessionId: parentId, spaceId };
    const id = handleIn(text(await app.agentRuns.start(ctx, { goal: "go", title: "Survey" })));
    await waitFor(() => app.sessions.get(id).status === "running");
    const results: string[] = [];
    for (let i = 0; i < 6; i++) results.push(text(await app.agentRuns.send(ctx, { handle: id, message: `note ${i}`, mode: "queue" })));
    for (const r of results.slice(0, 5)) expect(r).not.toContain("messages in 2 minutes");
    expect(results[5]).toContain("Queued for Survey");
    expect(results[5]).toContain("6 messages in 2 minutes");
    expect(text(app.agentRuns.status(ctx))).toContain(`${id}: running, 6 messages from you`);
    await app.sessions.interrupt(parentId);
  });

  it("the provider lists both tools to a lead and routes them", async () => {
    const { spaceId, parentId } = await boot({ script: longScript(60), delayMs: 50 });
    const provider = createRealmAgentProvider(app.browserAgents, { providerEnabled: () => true }, app.agentRuns);
    const names = (await provider.tools({ sessionId: parentId, spaceId })).map((t) => t.name);
    expect(names).toEqual(expect.arrayContaining([AGENT_SEND_TOOL_NAME, AGENT_STOP_TOOL_NAME]));
    expect(AGENT_RUN_FAMILY).toEqual(expect.arrayContaining([AGENT_SEND_TOOL_NAME, AGENT_STOP_TOOL_NAME]));
    const id = handleIn(text(await app.agentRuns.start({ sessionId: parentId, spaceId }, { goal: "go", title: "Survey" })));
    await waitFor(() => app.sessions.get(id).status === "running");
    expect(text(await provider.call({ sessionId: parentId, spaceId }, AGENT_STOP_TOOL_NAME, { handle: id }))).toBe("Stopped Survey.");
  });
});
