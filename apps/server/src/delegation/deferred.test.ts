import { FakeAdapter, type FakeScript } from "@realm/adapters";
import { newId, type DelegationGroup, type QueuedPrompt, type SessionEvent } from "@realm/contracts";
import { tempDir } from "@realm/test-utils";
import { afterEach, expect, it, vi } from "vitest";
import { createApp, type App } from "../app";
import { CheckpointService } from "../checkpoints/service";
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
});

async function restart(home: string, script: FakeScript = children) {
  if (app) {
    const previous = app;
    app = undefined;
    await previous.close();
  }
  const fake = new FakeAdapter({ script });
  app = await createApp({ home, port: 0, adapters: { fake }, agentRun: { fallbackKind: "fake", timeouts: { baseMs: 5000, perTurnMs: 0, pollMs: 15 } } });
  return app;
}

async function boot(script: FakeScript = children) {
  const home = tempDir("realm-deferred-");
  const server = await restart(home, script);
  const profile = await server.rpc.call("profiles.create", { name: "Work" }) as { id: string };
  const space = await server.rpc.call("spaces.create", { profileId: profile.id, name: "Work" }) as { id: string };
  const { session } = await server.rpc.call("sessions.create", { spaceId: space.id, agentKind: "fake" }) as { session: { id: string } };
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
  const made = await server.rpc.call("delegation.addTeammate", { sessionId, brief: "Alpha brief" }) as { childId: string; groupId: string };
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
      { sessionId: alpha, title: "Alpha brief", outcome: "done", summary: "Alpha result" },
      { sessionId: beta, title: "Beta brief", outcome: "stopped", summary: "Beta partial" },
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

it("keeps a user steer out of a report turn reserved before its checkpoint", async () => {
  const { server, lead } = await boot([...children, { on: reports, emit: [pause] }]);
  const { childId } = await add(server, lead);
  let finishCheckpoint!: (value: null) => void;
  const checkpoint = vi.spyOn(CheckpointService.prototype, "captureTurn").mockImplementationOnce(() =>
    new Promise((resolve) => { finishCheckpoint = resolve; }));
  await permit(server, childId);
  await waitFor(() => checkpoint.mock.calls.length === 1);
  const send = server.rpc.call("sessions.send", { id: lead, text: "User steer", delivery: "steer" });
  finishCheckpoint(null);
  await send;
  await waitFor(() => server.sessions.get(lead).status === "waiting_permission");
  expect(prompts(server, lead).map((p) => p.delegation?.kind)).toEqual(["reports"]);
  expect((await queued(server, lead)).map((q) => q.text)).toEqual(["User steer"]);
  await permit(server, lead);
  await waitFor(() => prompts(server, lead).at(-1)?.text === "User steer");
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
