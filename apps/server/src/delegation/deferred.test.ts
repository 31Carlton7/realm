import { readFileSync } from "node:fs";
import { join } from "node:path";
import { AsyncQueue, ClaudeAdapter, FakeAdapter, type FakeScript } from "@realm/adapters";
import { fenceAgentOutput, newId, type DelegationGroup, type DelegationReport, type QueuedPrompt, type SessionEvent } from "@realm/contracts";
import { tempDir } from "@realm/test-utils";
import { afterEach, expect, it, vi } from "vitest";
import { createApp, type App } from "../app";
import { CheckpointService } from "../checkpoints/service";
import { clip } from "../mcp/tool-result";
import { GoalsStore } from "../store/goals";
import { TabContextReader, type GatheredTabs } from "../sessions/tab-context";
import { waitFor } from "../test-utils";
import { DeferredDelegation } from "./deferred";

const pause = { kind: "tool", name: "Bash", input: { command: "check" }, needsPermission: true, result: "ok" } as const;
const children: FakeScript = [
  { on: "Accomplish this goal:\n\nAlpha brief", emit: [{ kind: "text", text: "Alpha partial" }, pause, { kind: "text", text: "Alpha result" }] },
  { on: "Accomplish this goal:\n\nBeta brief", emit: [{ kind: "text", text: "Beta partial" }, pause, { kind: "text", text: "Beta result" }] },
];
const reports = "[Realm] Your delegated agents have finished.";
let app: App | undefined;

afterEach(async () => {
  vi.restoreAllMocks();
  if (app) await app.close();
  app = undefined;
  // After the close: a timer the app set under `fakeSettleTimer` would never fire once it is undone.
  vi.useRealTimers();
  vi.unstubAllEnvs();
});

/** `lead` is the scripted adapter class the lead runs on, and `codex` runs it as a Codex session —
 *  an agent that steers into a running turn instead of interrupting it. Children always run on `fake`. */
type LeadOptions = { lead?: typeof FakeAdapter; codex?: boolean };

async function restart(home: string, script: FakeScript = children, claude?: ClaudeAdapter, opts: LeadOptions = {}) {
  if (app) {
    const previous = app;
    app = undefined;
    await previous.close();
  }
  const Lead = opts.lead ?? FakeAdapter;
  const fake = opts.codex ? new FakeAdapter({ script }) : new Lead({ script });
  const codex = opts.codex ? { codex: new Lead({ script }) } : {};
  if (claude) vi.stubEnv("CLAUDE_CONFIG_DIR", join(home, ".claude"));
  app = await createApp({ home, port: 0, adapters: { fake, ...codex, ...(claude ? { claude } : {}) }, agentRun: { fallbackKind: "fake", timeouts: { baseMs: 5000, perTurnMs: 0, pollMs: 15 } } });
  return app;
}

async function boot(script: FakeScript = children, claude?: ClaudeAdapter, opts: LeadOptions = {}) {
  const home = tempDir("realm-deferred-");
  const server = await restart(home, script, claude, opts);
  const profile = await server.rpc.call("profiles.create", { name: "Work" }) as { id: string };
  const space = await server.rpc.call("spaces.create", { profileId: profile.id, name: "Work" }) as { id: string };
  const agentKind = claude ? "claude" : opts.codex ? "codex" : "fake";
  const { session } = await server.rpc.call("sessions.create", { spaceId: space.id, agentKind }) as { session: { id: string } };
  return { server, home, ctx: { sessionId: session.id, spaceId: space.id }, lead: session.id };
}

const events = (server: App, id: string) => server.sessions.events(id, 0, 500).map((e) => e.event);
const prompts = (server: App, id: string) => events(server, id).flatMap((e) => e.type === "user_message" ? [e.payload] : []);
const completions = (server: App, id: string) => events(server, id).flatMap((e) => e.type === "delegation_completed" ? [e.payload] : []);
const lastCard = (server: App, id: string) => events(server, id).filter((e): e is Extract<SessionEvent, { type: "permission_request" }> =>
  e.type === "permission_request").at(-1)?.payload.requestId;
const permit = (server: App, id: string) => server.rpc.call("sessions.respondPermission", { id, requestId: lastCard(server, id), decision: "allow" });
const queued = async (server: App, id: string) => (await server.rpc.call("sessions.queued", { id }) as { queued: QueuedPrompt[] }).queued;
const groups = async (server: App, id: string) => (await server.rpc.call("delegation.running", { sessionId: id }) as { groups: DelegationGroup[] }).groups;

async function add(server: App, sessionId: string) {
  const made = await server.rpc.call("delegation.addTeammate", { sessionId, brief: "Alpha brief", agentKind: "fake" }) as { childId: string; groupId: string };
  await waitFor(() => server.sessions.get(made.childId).status === "waiting_permission");
  return made;
}

async function start(server: App, ctx: { sessionId: string; spaceId: string }, goal: string) {
  const result = await server.agentRuns.start(ctx, { goal });
  const text = result.content[0]?.type === "text" ? result.content[0].text : "";
  const handle = text.match(/Started delegated agent (\w+)/)?.[1];
  expect(handle).toBeTruthy();
  await waitFor(() => server.sessions.get(handle!).status === "waiting_permission");
  return handle!;
}

it("registers a fixed batch through the gateway and delivers attributed results and separate follow-ups", async () => {
  const { server, ctx, lead } = await boot([
    ...children,
    { on: "Register this batch", emit: [
      { kind: "call", tool: "realm-agent__agent_wait", input: { deferred: true }, argsFromMessage: true },
      { kind: "text", text: "Registered and idle" },
    ] },
    { on: reports, emit: [pause, { kind: "text", text: "Results processed" }] },
    { on: "First follow-up", emit: [pause, { kind: "text", text: "First processed" }] },
    { on: "Continue working towards this objective", emit: [{ kind: "text", text: "GOAL COMPLETE: checked both results" }] },
  ]);
  const alpha = await start(server, ctx, "Alpha brief");
  const beta = await start(server, ctx, "Beta brief");
  expect((await server.agentRuns.wait(ctx, { handles: [newId()], deferred: true })).isError).toBe(true);
  expect((await server.agentRuns.wait(ctx, { handles: [alpha, beta], deferred: true, mode: "any" })).isError).toBe(true);
  await server.sessions.send(lead, { text: `Register this batch ${JSON.stringify({ handles: [alpha, beta] })}`, attachments: [] });
  await vi.waitFor(() => expect(events(server, lead)).toContainEqual(expect.objectContaining({
    type: "tool_result", payload: expect.objectContaining({ isError: false, content: expect.stringContaining("Deferred group") }),
  })));
  await waitFor(() => server.sessions.get(lead).status === "idle");
  const [group] = await groups(server, lead);
  expect(group).toMatchObject({ status: "waiting", completedAt: null, members: [{ sessionId: alpha }, { sessionId: beta }] });
  const groupId = group!.id;
  const repeated = await server.agentRuns.wait(ctx, { handles: [beta, alpha, beta], deferred: true });
  expect(repeated.structuredContent).toEqual({ groupId });
  expect(await groups(server, lead)).toHaveLength(1);

  const first = { id: lead, text: "First follow-up", afterGroupId: groupId, deliveryId: newId() };
  await server.rpc.call("sessions.send", first);
  await server.rpc.call("sessions.send", first);
  await server.rpc.call("sessions.send", { id: lead, text: "Second follow-up", afterGroupId: groupId });
  expect((await queued(server, lead)).map((q) => q.text)).toEqual(["First follow-up", "Second follow-up"]);
  await server.rpc.call("sessions.send", { id: lead, text: "Ordinary chat" });
  await waitFor(() => events(server, lead).some((e) => e.type === "assistant_text" && e.payload.text.includes("Ordinary chat")));
  await permit(server, alpha);
  await waitFor(async () => (await groups(server, lead))[0]?.members[0]?.outcome === "done");
  expect(completions(server, lead)).toEqual([]);
  expect(prompts(server, lead)).toHaveLength(2);

  await server.rpc.call("sessions.interrupt", { id: beta });
  await waitFor(() => server.sessions.get(lead).status === "waiting_permission");
  expect(completions(server, lead)).toEqual([expect.objectContaining({
    id: groupId, elapsedMs: expect.any(Number),
    members: [
      { sessionId: alpha, title: "Alpha brief", outcome: "done", summary: "Alpha result", takeaway: "Alpha result", files: [], elapsedMs: expect.any(Number) },
      { sessionId: beta, title: "Beta brief", outcome: "stopped", summary: "Beta partial", takeaway: "Beta partial", files: [], elapsedMs: expect.any(Number) },
    ],
  })]);
  const synthetic = prompts(server, lead).at(-1)!;
  expect(synthetic.delegation).toEqual({ groupId, deliveryId: groupId, kind: "reports" });
  expect(synthetic.text).toContain(`## Agent ${alpha} — finished`);
  expect(synthetic.text).toContain("DELEGATED AGENT'S REPORT");
  expect(synthetic.text).toContain(`## Agent ${beta} — did NOT finish (stopped)`);
  expect(synthetic.text).toContain("Beta partial");
  expect((await queued(server, lead)).map((q) => q.text)).toEqual(["First follow-up", "Second follow-up"]);

  new GoalsStore(server.db).start({ sessionId: lead, objective: "Check both results", tokenBudget: null });
  const reportCard = lastCard(server, lead);
  await permit(server, lead);
  await waitFor(() => lastCard(server, lead) !== reportCard);
  expect(prompts(server, lead).at(-1)).toMatchObject({ text: first.text, delegation: { groupId, deliveryId: first.deliveryId, kind: "follow-up" } });
  expect((await queued(server, lead)).map((q) => q.text)).toEqual(["Second follow-up"]);
  await permit(server, lead);
  await waitFor(() => prompts(server, lead).some((p) => p.goal === "continuation"));
  expect(prompts(server, lead).slice(-4).map((p) => p.delegation?.kind ?? p.goal)).toEqual([
    "reports", "follow-up", "follow-up", "continuation",
  ]);

  await server.rpc.call("sessions.send", first);
  expect(await queued(server, lead)).toEqual([]);
  expect(prompts(server, lead).filter((p) => p.text === first.text)).toHaveLength(1);
  expect(completions(server, lead)).toHaveLength(1);
});

it("keeps a completion from taking a turn an ordinary send reserved before reading its tab", async () => {
  const { server, lead } = await boot([...children, { on: "Ordinary message", emit: [pause] }]);
  const { childId, groupId } = await add(server, lead);
  let finishTabs!: (tabs: GatheredTabs) => void;
  const gather = vi.spyOn(TabContextReader.prototype, "gather").mockImplementationOnce(() =>
    new Promise((resolve) => { finishTabs = resolve; }));
  const sending = server.rpc.call("sessions.send", { id: lead, text: "Ordinary message", tabs: [
    { itemId: newId(), kind: "documents", title: "Log" },
  ] });
  try {
    await waitFor(() => gather.mock.calls.length === 1);
    await permit(server, childId);
    await waitFor(() => completions(server, lead).some((g) => g.id === groupId));
    expect(prompts(server, lead)).toEqual([]);
  } finally {
    finishTabs?.({ cards: [], images: [], context: "" });
    await sending;
  }
  await waitFor(() => server.sessions.get(lead).status === "waiting_permission");
  expect(prompts(server, lead).map((p) => p.text)).toEqual(["Ordinary message"]);
  await permit(server, lead);
  await waitFor(() => prompts(server, lead).at(-1)?.delegation?.kind === "reports");
  const rail = events(server, lead);
  const ask = rail.findIndex((e) => e.type === "permission_request");
  const settled = rail.findIndex((e, i) => i > ask && e.type === "status" && e.payload.status === "idle");
  const report = rail.findIndex((e) => e.type === "user_message" && e.payload.delegation?.kind === "reports");
  expect(settled).toBeGreaterThan(ask);
  expect(report).toBeGreaterThan(settled);
});

/* A steer that arrives while a report turn is being prepared waits for the report to reach the
 * agent, then takes the turn — it is never merged into the report's turn, and never parked behind it. */
it("sends a user steer after a report turn reserved before its checkpoint", async () => {
  const { server, lead } = await boot([...children, { on: reports, emit: [pause] }]);
  const { childId, groupId } = await add(server, lead);
  let finishCheckpoint!: (value: null) => void;
  const checkpoint = vi.spyOn(CheckpointService.prototype, "captureTurn").mockImplementationOnce(() =>
    new Promise((resolve) => { finishCheckpoint = resolve; }));
  await permit(server, childId);
  await waitFor(() => checkpoint.mock.calls.length === 1);
  const send = server.rpc.call("sessions.send", { id: lead, text: "User steer", delivery: "steer" });
  finishCheckpoint(null);
  await send;
  await waitFor(() => prompts(server, lead).at(-1)?.text === "User steer");
  expect(prompts(server, lead).map((p) => p.delegation?.kind ?? p.text)).toEqual(["reports", "User steer"]);
  expect(await queued(server, lead)).toEqual([]);
  // Stopped before the agent showed it had read them, the reports are offered again, as after a Stop.
  expect(new DeferredDelegation(server.db).get(lead, groupId)?.status).toBe("retry");
});

/* The reported bug: a lead reading its agents' reports for most of an hour, and Send now on a
 * queued message put it straight back in the queue. */
it("sends a queued message now during a report turn, and keeps the report delivered", async () => {
  const long = { kind: "tool", name: "Bash", input: { command: "sleep 3600" }, holdMs: 60_000, result: "ok" } as const;
  const { server, lead } = await boot([...children, { on: reports, emit: [long] }, { on: "Look at this first", emit: [{ kind: "text", text: "Looking" }] }]);
  const { childId, groupId } = await add(server, lead);
  await permit(server, childId);
  await waitFor(() => events(server, lead).some((e) => e.type === "tool_call" && e.payload.input && (e.payload.input as { command?: string }).command === "sleep 3600"));
  await server.rpc.call("sessions.send", { id: lead, text: "Look at this first" });
  const [waiting] = await queued(server, lead);
  expect(waiting?.text).toBe("Look at this first");

  await server.rpc.call("sessions.releaseQueued", { id: lead, queuedId: waiting!.id });

  await waitFor(() => prompts(server, lead).at(-1)?.text === "Look at this first");
  expect(await queued(server, lead)).toEqual([]);
  expect(new DeferredDelegation(server.db).get(lead, groupId)?.status).toBe("delivered");
  expect(prompts(server, lead).filter((p) => p.delegation?.kind === "reports")).toHaveLength(1);
});

const longReports = { kind: "tool", name: "Bash", input: { command: "sleep 3600" }, holdMs: 60_000, result: "ok" } as const;
const lookFirst = { on: "Look at this first", emit: [{ kind: "text", text: "Looking" }] } as FakeScript[number];
const readingReports = (server: App, lead: string) => waitFor(() => events(server, lead).some((e) =>
  e.type === "tool_call" && (e.payload.input as { command?: string }).command === "sleep 3600"));
async function sendNow(server: App, lead: string, text = "Look at this first") {
  await server.rpc.call("sessions.send", { id: lead, text });
  const [waiting] = await queued(server, lead);
  expect(waiting?.text).toBe(text);
  return server.rpc.call("sessions.releaseQueued", { id: lead, queuedId: waiting!.id });
}
/** Lets the server's interrupt-settle wait (`INTERRUPT_SETTLE_TIMEOUT_MS`, 10 s) run out at once. Left on
 *  for the rest of the test (time still passes): a timer set under it never fires once it is undone. */
const fakeSettleTimer = () => vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"], shouldAdvanceTime: true });

/* An ACP agent settles a cancelled turn on a bare `idle`, with no `interrupted` on it. A Send now
 * before the lead said or did anything about its reports must still offer them again. */
it("offers the reports again when Send now cuts off a reports turn the agent had not answered, on a bare idle", async () => {
  class BareIdle extends FakeAdapter {
    override start(opts: Parameters<FakeAdapter["start"]>[0]) {
      const h = super.start(opts);
      const events = (async function* () {
        for await (const e of h.events) yield e.type === "status" ? { ...e, payload: { status: e.payload.status } } : e;
      })();
      return { ...h, events };
    }
  }
  const slow = { kind: "text", text: "Reading ".repeat(200), paceMs: 50 } as const;
  const { server, lead } = await boot([...children, { on: reports, emit: [slow] }, lookFirst], undefined, { lead: BareIdle });
  const { childId, groupId } = await add(server, lead);
  await permit(server, childId);
  await waitFor(() => prompts(server, lead).some((p) => p.delegation?.kind === "reports") && server.sessions.get(lead).status === "running");

  await sendNow(server, lead);

  await waitFor(() => prompts(server, lead).at(-1)?.text === "Look at this first");
  await waitFor(() => new DeferredDelegation(server.db).get(lead, groupId)?.status === "retry");
});

/* The interrupt settles after the server stopped waiting for it, so the steered message's own turn
 * has begun by the time the reports turn's late `idle` lands. A lead that had already acted on its
 * reports must not be handed them a second time. */
it("keeps an answered report delivered when the interrupt settles after the steered message went out", async () => {
  let stop: (() => void) | undefined;
  class SlowStop extends FakeAdapter {
    override start(opts: Parameters<FakeAdapter["start"]>[0]) {
      const h = super.start(opts);
      return { ...h, interrupt: async () => { stop = () => void h.interrupt(); } };
    }
  }
  const { server, lead } = await boot([...children, { on: reports, emit: [longReports] }, lookFirst], undefined, { lead: SlowStop });
  const { childId, groupId } = await add(server, lead);
  await permit(server, childId);
  await readingReports(server, lead);

  fakeSettleTimer();
  const released = sendNow(server, lead);
  await waitFor(() => stop !== undefined);
  await vi.advanceTimersByTimeAsync(10_000);
  await released;
  await waitFor(() => prompts(server, lead).at(-1)?.text === "Look at this first");
  stop!();

  await waitFor(() => events(server, lead).some((e) => e.type === "assistant_text" && e.payload.text === "Looking"));
  expect(new DeferredDelegation(server.db).get(lead, groupId)?.status).toBe("delivered");
  expect(prompts(server, lead).filter((p) => p.delegation?.kind === "reports")).toHaveLength(1);
});

/* Codex steers into the running turn without ending it, so the person's message rides in the reports
 * turn. A transient failure there must still be retried for them. */
it("keeps failover for a person's message steered into a Codex reports turn", { timeout: 20_000 }, async () => {
  const failing = [{ ...longReports, holdMs: 2000 }, { kind: "throw", message: "socket hang up" }] as const;
  const { server, lead, ctx } = await boot([...children, { on: reports, emit: [...failing] }, lookFirst], undefined, { codex: true });
  await server.rpc.call("failover.set", { spaceId: ctx.spaceId, policy: { retry: true, chain: [] } });
  const { childId, groupId } = await add(server, lead);
  await permit(server, childId);
  await readingReports(server, lead);

  await sendNow(server, lead);

  // The scripted agent answers the steered message in a turn of its own as well; a real Codex lost it
  // with the failed turn. What matters is that failover sent it again: a second answer.
  await waitFor(() => events(server, lead).filter((e) => e.type === "assistant_text" && e.payload.text === "Looking").length === 2, { timeout: 8000 });
  expect(await queued(server, lead)).toEqual([]);
  expect(new DeferredDelegation(server.db).get(lead, groupId)?.status).toBe("retry");
});

/* Send now on a message waiting for an agent group's results, while the lead is mid-turn: the same
 * rule as any Send now — the turn is cut short and the message is the next turn, ahead of another
 * group's report that became ready behind the same turn. */
it("sends an after-results message now during a running lead turn, ahead of a ready report", async () => {
  const { server, lead } = await boot([...children, { on: "Long lead turn", emit: [pause] }]);
  const { childId: alpha } = await add(server, lead);
  const beta = await server.rpc.call("delegation.addTeammate", { sessionId: lead, brief: "Beta brief", agentKind: "fake" }) as { childId: string; groupId: string };
  await waitFor(() => server.sessions.get(beta.childId).status === "waiting_permission");
  await server.rpc.call("sessions.send", { id: lead, text: "Long lead turn" });
  await waitFor(() => server.sessions.get(lead).status === "waiting_permission");
  await permit(server, alpha);
  await waitFor(async () => (await groups(server, lead)).some((g) => g.status === "ready"));
  await server.rpc.call("sessions.send", { id: lead, text: "After results", afterGroupId: beta.groupId });
  const row = (await queued(server, lead)).find((q) => q.text === "After results");

  await server.rpc.call("sessions.releaseQueued", { id: lead, queuedId: row!.id });

  // The ready report drains once the message's own turn ends, so wait for it and the lead to settle:
  // the whole sequence then shows the message came first and nothing else was delivered.
  await waitFor(() => prompts(server, lead).some((p) => p.delegation?.kind === "reports") && server.sessions.get(lead).status === "idle");
  expect(prompts(server, lead).map((p) => p.delegation?.kind === "reports" ? "reports" : p.text)).toEqual(["Long lead turn", "After results", "reports"]);
});

it("reports a child that was waiting at a plan when Realm restarted as finished, with the plan", async () => {
  const plan = `# Plan\n\n${"A step the lead needs. ".repeat(100)}`;
  const planning: FakeScript = [{ on: "Accomplish this goal:\n\nAlpha brief", emit: [
    { kind: "plan", planId: "toolu_plan", text: plan },
    { kind: "tool", name: "ExitPlanMode", input: { plan }, needsPermission: true, result: "approved" },
  ] }];
  // The build before this one put every plan to the person, and the child sat at that card.
  class EarlierBuild extends FakeAdapter {
    override start(...[o, ultracode]: Parameters<FakeAdapter["start"]>) { return super.start({ ...o, handsBackPlan: undefined }, ultracode); }
  }
  const home = tempDir("realm-deferred-");
  app = await createApp({ home, port: 0, adapters: { fake: new EarlierBuild({ script: planning }) }, agentRun: { fallbackKind: "fake", timeouts: { baseMs: 5000, perTurnMs: 0, pollMs: 15 } } });
  const profile = await app.rpc.call("profiles.create", { name: "Work" }) as { id: string };
  const space = await app.rpc.call("spaces.create", { profileId: profile.id, name: "Work" }) as { id: string };
  const { session } = await app.rpc.call("sessions.create", { spaceId: space.id, agentKind: "fake" }) as { session: { id: string } };
  const lead = session.id;
  const { childId, groupId } = await add(app, lead);
  expect(lastCard(app, childId)).toBeTruthy();

  const reboot = await restart(home, [{ on: reports, emit: [pause] }]);
  await waitFor(() => reboot.sessions.get(lead).status === "waiting_permission");
  expect(completions(reboot, lead)).toMatchObject([{ id: groupId, members: [{ sessionId: childId, outcome: "done" }] }]);
  expect(prompts(reboot, lead)[0]?.text).toContain(plan);
  expect(prompts(reboot, lead)[0]?.text).not.toContain("Realm restarted while it was working");
  expect(reboot.sessions.get(childId).status).toBe("idle");
});

it("restores partial reports and the whole deferred prompt and keeps ambiguous sends for explicit retry", async () => {
  const { server, lead, home } = await boot();
  const { childId, groupId } = await add(server, lead);
  const deliveryId = newId();
  await server.rpc.call("sessions.send", { id: lead, text: "Carry over", afterGroupId: groupId, deliveryId,
    attachments: [{ path: "/tmp/report.txt", mime: "text/plain" }] });
  const reboot = await restart(home, [{ on: reports, emit: [pause] }]);
  await waitFor(() => reboot.sessions.get(lead).status === "waiting_permission");
  expect(completions(reboot, lead)).toMatchObject([{ id: groupId, members: [{ sessionId: childId, outcome: "stopped", summary: "Alpha partial" }] }]);
  expect(prompts(reboot, lead)[0]?.text).toContain("Realm restarted while it was working");
  expect(prompts(reboot, lead)[0]?.text).toContain("Alpha partial");

  const again = await restart(home);
  expect(await groups(again, lead)).toMatchObject([{ id: groupId, status: "retry" }]);
  expect(await queued(again, lead)).toMatchObject([{ id: deliveryId, text: "Carry over", attachments: [{ path: "/tmp/report.txt" }] }]);
  expect(prompts(again, lead)).toHaveLength(1);
  await again.rpc.call("delegation.retry", { sessionId: lead, groupId });
  await waitFor(() => prompts(again, lead).some((p) => p.delegation?.deliveryId === deliveryId));
  expect(completions(again, lead)).toHaveLength(1);
  expect(prompts(again, lead).filter((p) => p.delegation?.kind === "reports")).toHaveLength(2);
});

it("edits, cancels and sends now without releasing other group prompts", async () => {
  const { server, lead, ctx } = await boot();
  const { childId, groupId } = await add(server, lead);
  const other = (await server.rpc.call("sessions.create", { spaceId: ctx.spaceId, agentKind: "fake" }) as { session: { id: string } }).session.id;
  await expect(server.rpc.call("sessions.send", { id: other, text: "Foreign", afterGroupId: groupId })).rejects.toMatchObject({ code: "NOT_FOUND" });
  const send = (text: string) => server.rpc.call("sessions.send", { id: lead, text, afterGroupId: groupId });
  await send("Edit me");
  await send("Cancel me");
  await send("Keep waiting");
  const [one, two] = await queued(server, lead);
  await server.rpc.call("sessions.holdQueued", { id: lead, queuedId: one!.id, held: true });
  await server.rpc.call("sessions.editQueued", { id: lead, queuedId: one!.id, text: "Edited" });
  await server.rpc.call("sessions.dequeue", { id: lead, queuedId: two!.id });
  await server.rpc.call("sessions.releaseQueued", { id: lead, queuedId: one!.id });
  await waitFor(() => prompts(server, lead).some((p) => p.text === "Edited"));
  expect((await queued(server, lead)).map((p) => p.text)).toEqual(["Keep waiting"]);
  expect(completions(server, lead)).toEqual([]);
  await permit(server, childId);
  await waitFor(() => prompts(server, lead).at(-1)?.text === "Keep waiting");
  await send("Queued after completion");
  await waitFor(() => prompts(server, lead).at(-1)?.text === "Queued after completion");
  expect(prompts(server, lead).filter((p) => p.delegation?.kind === "reports")).toHaveLength(1);
});

it("wakes a ready report after Stop while leaving the ordinary queue parked", async () => {
  const { server, lead } = await boot([...children, { on: "Long lead turn", emit: [pause] }, { on: reports, emit: [pause] }]);
  const { childId } = await add(server, lead);
  await server.rpc.call("sessions.send", { id: lead, text: "Long lead turn" });
  await waitFor(() => server.sessions.get(lead).status === "waiting_permission");
  await server.rpc.call("sessions.send", { id: lead, text: "An ordinary queued draft", delivery: "queue" });
  await permit(server, childId);
  await waitFor(() => completions(server, lead).length === 1);
  expect(prompts(server, lead)).toHaveLength(1);
  await server.rpc.call("sessions.interrupt", { id: lead });
  await waitFor(() => prompts(server, lead).at(-1)?.delegation?.kind === "reports");
  expect((await queued(server, lead)).map((p) => p.text)).toEqual(["An ordinary queued draft"]);
});

it("gives each member a takeaway, its named files, its pull request and its time, and its full report on request", async () => {
  const { server, ctx, lead } = await boot();
  const child = async () => (await server.rpc.call("sessions.create", { spaceId: ctx.spaceId, agentKind: "fake" }) as { session: { id: string; createdAt: number } }).session;
  const [fresh, old] = [await child(), await child()];
  const freshText = [
    "**2 to fix**",
    "The parser fails two fixtures, both date edge cases.",
    "",
    "x".repeat(1_300),
    "",
    "Opened https://github.com/acme/widgets/pull/42 for review.",
    "",
    "```realm-file",
    "out/notes.md",
    "```",
  ].join("\n");
  const oldText = "## Summary\n\nI looked at the parser and changed nothing. It already handles dates.";
  const deferred = new DeferredDelegation(server.db);
  const groupId = deferred.register(lead, [fresh, old].map((s) => ({ childId: s.id, title: s.id, startedAt: s.createdAt })), false);
  for (const [s, text] of [[fresh, freshText], [old, oldText]] as const) {
    deferred.recordReport(groupId, s.id, "done", s.createdAt + 65_000, clip(text, 1_200),
      `## Agent ${s.id} — finished\n\n${fenceAgentOutput(text, "the DELEGATED AGENT'S REPORT")}\n\nFiles changed: none.`);
  }
  const cwd = server.sessions.get(fresh.id).cwd;

  const [group] = await groups(server, lead);
  expect(group!.members).toEqual([
    { sessionId: fresh.id, title: fresh.id, outcome: "done", summary: clip(freshText, 1_200), elapsedMs: 65_000,
      takeaway: "The parser fails two fixtures, both date edge cases.", files: [join(cwd, "out/notes.md")], pr: { owner: "acme", repo: "widgets", number: 42 } },
    { sessionId: old.id, title: old.id, outcome: "done", summary: oldText, elapsedMs: 65_000,
      takeaway: "I looked at the parser and changed nothing.", files: [] },
  ]);

  const report = async (childId: string, sessionId = lead) =>
    (await server.rpc.call("delegation.report", { sessionId, groupId, childId }) as { report: DelegationReport | null }).report;
  expect(await report(fresh.id)).toEqual({ text: freshText, takeaway: group!.members[0]!.takeaway, files: group!.members[0]!.files, pr: group!.members[0]!.pr });
  expect((await report(old.id))?.text).toBe(oldText);
  expect(await report(fresh.id, old.id)).toBeNull();
});

it("retries preparation on boot when Realm had not reached the adapter", async () => {
  const { server, lead, home } = await boot([...children, { on: "Lead is busy", emit: [pause] }]);
  const { childId, groupId } = await add(server, lead);
  await server.rpc.call("sessions.send", { id: lead, text: "Lead is busy" });
  await waitFor(() => server.sessions.get(lead).status === "waiting_permission");
  await permit(server, childId);
  await waitFor(() => completions(server, lead).length === 1);

  const deferred = new DeferredDelegation(server.db);
  const preparing = deferred.next(lead);
  expect(preparing?.kind).toBe("reports");
  expect(deferred.start(preparing!)).toBe(true);
  const reboot = await restart(home);

  await waitFor(() => prompts(reboot, lead).at(-1)?.delegation?.groupId === groupId);
  expect(completions(reboot, lead)).toHaveLength(1);
  expect(prompts(reboot, lead).filter((p) => p.delegation?.kind === "reports")).toHaveLength(1);
});

type ClaudeFrame = {
  type: string; subtype?: string; session_id: string; run_id?: string; tool_use_id?: string; status?: string;
};
type ClaudeInput = {
  message: { content: { type: string; text: string }[] };
  isSynthetic?: boolean;
  origin?: { kind: string };
  priority?: string;
  client_composed?: boolean;
};
const claudeFixture = (name: string) => JSON.parse(readFileSync(new URL(
  `../../../../packages/adapters/src/claude/fixtures/${name}.json`, import.meta.url,
), "utf8")) as ClaudeFrame[];
const [claudeInit, ...claudeTurn] = claudeFixture("turn");
const claudeResult = claudeTurn.at(-1)!;
const taskFrames = claudeFixture("background-tasks");
const taskStart = taskFrames.find((frame) => frame.subtype === "task_started")!;
const [nestedStop, taskStop] = taskFrames.filter((frame) => frame.subtype === "task_notification");

function claudeReplay() {
  const queries: { frames: AsyncQueue<ClaudeFrame>; sent: ClaudeInput[]; resume?: string }[] = [];
  const interrupt = vi.fn(async () => undefined);
  const adapter = new ClaudeAdapter({ query: (({ prompt, options }: {
    prompt: AsyncIterable<ClaudeInput>; options: { resume?: string; abortController: AbortController };
  }) => {
    const frames = new AsyncQueue<ClaudeFrame>();
    const sent: ClaudeInput[] = [];
    queries.push({ frames, sent, resume: options.resume });
    options.abortController.signal.addEventListener("abort", () => frames.close(), { once: true });
    void (async () => { for await (const message of prompt) sent.push(message); })();
    return Object.assign(frames, { interrupt });
  }) as never });
  return { adapter, queries, interrupt };
}

const wireText = (message: ClaudeInput) => message.message.content.map((block) => block.text).join("");

it("lets a recorded Claude task wake settle before the reserved report and its follow-up", async () => {
  const { adapter, queries, interrupt } = claudeReplay();
  const { server, lead } = await boot(children, adapter);
  await server.sessions.send(lead, { text: "Launch", attachments: [] });
  await waitFor(() => queries[0]?.sent.length === 1);
  const { frames, sent } = queries[0]!;
  frames.push(claudeInit!);
  frames.push({ ...taskStart, run_id: "current" });
  frames.push({ ...taskStart, tool_use_id: "stopped-call" });
  frames.push(claudeResult);
  await waitFor(() => server.sessions.get(lead).status === "idle");

  const { childId, groupId } = await add(server, lead);
  await server.sessions.sendAfterGroup(lead, groupId, { text: "After the report", attachments: [] });
  await server.sessions.send(lead, { text: "Ordinary chat", attachments: [] });
  await waitFor(() => server.sessions.get(lead).status === "running");

  let finishCheckpoint!: (value: null) => void;
  const checkpoint = vi.spyOn(CheckpointService.prototype, "captureTurn").mockImplementationOnce(() =>
    new Promise((resolve) => { finishCheckpoint = resolve; }));
  try {
    await permit(server, childId);
    await waitFor(() => completions(server, lead).some((group) => group.id === groupId));
    expect(checkpoint).not.toHaveBeenCalled();
    expect(sent.map(wireText)).toEqual(["Launch", expect.stringMatching(/^Ordinary chat/)]);
    frames.push(claudeResult);
    await waitFor(() => checkpoint.mock.calls.length === 1);

    frames.push({ ...taskStop!, run_id: "stale" });
    frames.push({ ...taskStop!, tool_use_id: "stopped-call", status: "stopped" });
    frames.push(nestedStop!);
    await waitFor(() => events(server, lead).some((e) => e.type === "background_task" && e.payload.taskId === "b38tzm45f"));
    expect(server.sessions.get(lead).status).toBe("idle");
    expect(events(server, lead).some((e) => e.type === "background_task" && e.payload.runId === "stale")).toBe(false);
    expect(events(server, lead).some((e) => e.type === "background_task" && e.payload.toolUseId === "stopped-call" && e.payload.outcome === "stopped")).toBe(true);
    frames.push({ ...taskStop!, run_id: "current" });
    await waitFor(() => server.sessions.get(lead).status === "running");
    const inits = events(server, lead).filter((e) => e.type === "init").length;
    frames.push(claudeInit!);
    await waitFor(() => events(server, lead).filter((e) => e.type === "init").length > inits);
    expect(server.sessions.get(lead).status).toBe("running");
  } finally {
    finishCheckpoint?.(null);
  }
  // The person's steer stops Claude's own wake, as it stops any turn, rather than waiting it out.
  const steering = server.sessions.send(lead, { text: "User message during native wake", attachments: [], byPerson: true }, "steer");
  await waitFor(() => interrupt.mock.calls.length === 1);
  expect(sent.map(wireText)).toEqual(["Launch", expect.stringMatching(/^Ordinary chat/)]);
  expect(events(server, lead)).toContainEqual(expect.objectContaining({ type: "background_task", payload: expect.objectContaining({
    taskId: "afdbbdc3dc8394a04", outcome: "completed", outputFile: expect.stringMatching(/afdbbdc3dc8394a04\.output$/),
  }) }));
  frames.push(claudeResult);
  await steering;
  await waitFor(() => sent.length === 3);
  expect(wireText(sent[2]!)).toMatch(/^User message during native wake/);
  expect(sent[2]?.origin).toBeUndefined();
  expect((await groups(server, lead))[0]?.status).toBe("ready");
  expect((await queued(server, lead)).map((q) => q.text)).toEqual(["After the report"]);

  frames.push(claudeResult);
  await waitFor(() => sent.length === 4);
  expect(sent[3]).toMatchObject({
    isSynthetic: true, origin: { kind: "task-notification" }, priority: "later", client_composed: true,
  });
  expect(wireText(sent[3]!)).toContain("Alpha result");
  expect((await groups(server, lead))[0]?.status).toBe("delivering");

  frames.push(claudeResult);
  await waitFor(() => sent.length === 5);
  expect(wireText(sent[4]!)).toBe("After the report");
  expect(sent[4]?.origin).toBeUndefined();
  expect(prompts(server, lead).filter((p) => p.delegation?.kind === "reports")).toHaveLength(1);
});

it("keeps the head of the ordinary queue when a recorded wake arrives during its checkpoint", async () => {
  const { adapter, queries } = claudeReplay();
  const { server, lead } = await boot(children, adapter);
  await server.sessions.send(lead, { text: "Launch", attachments: [] });
  await waitFor(() => queries[0]?.sent.length === 1 && server.sessions.get(lead).status === "running");
  const { frames, sent } = queries[0]!;
  frames.push(claudeInit!);
  frames.push(taskStart);
  await server.sessions.send(lead, { text: "First", attachments: [] }, "queue");
  await server.sessions.send(lead, { text: "Second", attachments: [] }, "queue");
  const originalIds = (await queued(server, lead)).map((prompt) => prompt.id);

  let finishCheckpoint!: (value: null) => void;
  const checkpoint = vi.spyOn(CheckpointService.prototype, "captureTurn").mockImplementationOnce(() =>
    new Promise((resolve) => { finishCheckpoint = resolve; }));
  try {
    frames.push(claudeResult);
    await waitFor(() => checkpoint.mock.calls.length === 1);
    frames.push(taskStop!);
    await waitFor(() => server.sessions.get(lead).status === "running");
  } finally {
    finishCheckpoint?.(null);
  }
  await waitFor(async () => (await queued(server, lead)).length === 2);
  expect((await queued(server, lead)).map((prompt) => prompt.id)).toEqual(originalIds);
  expect(sent.map(wireText)).toEqual(["Launch"]);

  frames.push(claudeResult);
  await waitFor(() => sent.length === 2);
  expect(wireText(sent[1]!)).toBe("First");
  frames.push(claudeResult);
  await waitFor(() => sent.length === 3);
  expect(wireText(sent[2]!)).toBe("Second");
});

it("resumes the lead's provider conversation for a recovered report", async () => {
  const { adapter, queries } = claudeReplay();
  const { server, home, lead } = await boot(children, adapter);
  await server.sessions.send(lead, { text: "Before restart", attachments: [] });
  await waitFor(() => queries[0]?.sent.length === 1);
  queries[0]!.frames.push(claudeInit!);
  queries[0]!.frames.push(claudeResult);
  await waitFor(() => server.sessions.get(lead).status === "idle");
  const providerId = server.sessions.get(lead).providerSessionId;
  expect(providerId).toBe(claudeInit!.session_id);

  const { groupId } = await add(server, lead);
  await server.sessions.sendAfterGroup(lead, groupId, { text: "After restart", attachments: [] });
  const rebooted = await restart(home, children, adapter);
  await waitFor(() => queries[1]?.sent.length === 1);
  const resumed = queries[1]!;
  expect(resumed.resume).toBe(providerId);
  expect(resumed.sent[0]?.origin).toEqual({ kind: "task-notification" });
  expect(wireText(resumed.sent[0]!)).toContain("Realm restarted while it was working");
  expect(wireText(resumed.sent[0]!)).toContain("Alpha partial");
  resumed.frames.push(claudeInit!);
  resumed.frames.push(claudeResult);
  await waitFor(() => resumed.sent.length === 2);
  expect(wireText(resumed.sent[1]!)).toBe("After restart");
  expect(new DeferredDelegation(rebooted.db).get(lead, groupId)?.status).toBe("delivered");
});

/* Claude's own task wake whose interrupt settles after the server stopped waiting for it. The Send
 * now must not go back to the queue, where the wake's interrupted settle would leave it for good —
 * nor when the person opens its row to edit while the interrupt settles. */
for (const held of [false, true]) it(`sends a Send now through a Claude task wake whose interrupt settles late${held ? ", once its row is let go" : ""}`, async () => {
  const { adapter, queries, interrupt } = claudeReplay();
  const { server, lead } = await boot(children, adapter);
  await server.sessions.send(lead, { text: "Launch", attachments: [] });
  await waitFor(() => queries[0]?.sent.length === 1 && server.sessions.get(lead).status === "running");
  const { frames, sent } = queries[0]!;
  frames.push(claudeInit!);
  frames.push(taskStart);
  frames.push(claudeResult);
  await waitFor(() => server.sessions.get(lead).status === "idle");
  frames.push(taskStop!);
  await waitFor(() => server.sessions.get(lead).status === "running");
  await server.sessions.send(lead, { text: "Look at this first", attachments: [] }, "queue");
  const [waiting] = await queued(server, lead);

  fakeSettleTimer();
  const released = server.rpc.call("sessions.releaseQueued", { id: lead, queuedId: waiting!.id });
  await waitFor(() => interrupt.mock.calls.length === 1);
  await vi.advanceTimersByTimeAsync(10_000);
  await released;
  const [parked] = await queued(server, lead);
  expect(parked?.text).toBe("Look at this first");
  if (held) await server.rpc.call("sessions.holdQueued", { id: lead, queuedId: parked!.id, held: true });
  frames.push(claudeResult);
  if (held) {
    await waitFor(() => server.sessions.get(lead).status === "idle");
    expect(sent).toHaveLength(1);
    await server.rpc.call("sessions.holdQueued", { id: lead, queuedId: parked!.id, held: false });
  }

  await waitFor(() => sent.length === 2);
  expect(wireText(sent[1]!)).toMatch(/^Look at this first/);
  expect(await queued(server, lead)).toEqual([]);
});
