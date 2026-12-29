import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { join } from "node:path";
import { tempDir } from "@realm/test-utils";
import { isRunTerminal, type SessionEvent } from "@realm/contracts";
import { createScheduleAgentProvider, type ScheduleAgentToolsDeps } from "./agent-tools";
import type { RealmToolProvider } from "../mcp/gateway";
import { openDatabase, type Db } from "../db/database";
import { BrowserPermissionBroker } from "../browsers/permissions";
import { ProfilesStore } from "../store/profiles";
import { SpacesStore } from "../store/spaces";
import { RunsStore } from "../store/runs";
import { RpcError } from "../store/rows";

/**
 * `run_list`, `run_cancel` and `run_retry` over real run rows and the real permission broker. The runs
 * service is a stand-in that writes the row and records the call: cancelling a real run interrupts its
 * session, and nothing here may reach a process.
 *
 * The named mutants:
 *
 *   - the space check dropped from get, cancel or retry → "never reads, cancels or retries another space's run"
 *   - list not scoped to the calling space          → "lists only this space's runs"
 *   - the card dropped                              → "asks the user first unless the session is on Full access"
 *   - the person's-turn check dropped               → "refuses in a turn the person did not start"
 *   - a session cancelling its own run              → "refuses to cancel the run this session is working"
 */

const ME = "sess-me";

let db: Db;
let store: RunsStore;
let spaceId: string;
let otherSpaceId: string;
let provider: RealmToolProvider;
let personTurn: boolean;
let mode: string;
let answer: "allow" | "deny";
let cards: { toolName: string; title: string }[];
let cancelled: string[];
let retried: string[];
let linked: boolean;

/** Writes what the real service writes and records the call; it never interrupts a session. */
const fakeRuns = (): NonNullable<ScheduleAgentToolsDeps["runs"]> => ({
  list: (p) => store.list(p),
  get: (id) => { const run = store.get(id); return run ? { run, attempts: store.attempts(id) } : null; },
  cancel: (id) => {
    const run = store.get(id)!;
    if (isRunTerminal(run.state)) return run;
    cancelled.push(id);
    return store.update(id, { state: "cancelled", error: "cancelled" })!;
  },
  retry: (id) => {
    const run = store.get(id)!;
    if (!isRunTerminal(run.state)) throw new RpcError("RUN_LIVE", "that run is still live; cancel it before retrying");
    retried.push(id);
    return store.update(id, { state: "queued", error: null })!;
  },
});

beforeEach(() => {
  const home = tempDir("realm-sched-runs-");
  db = openDatabase(join(home, "realm.db"));
  store = new RunsStore(db);
  const profileId = new ProfilesStore(db).create({ name: "P", icon: "x", color: "#000" }).id;
  const spaces = new SpacesStore(db, home);
  spaceId = spaces.create({ profileId, name: "Alpha", icon: "folder" }).id;
  otherSpaceId = spaces.create({ profileId, name: "Beta", icon: "folder" }).id;
  personTurn = true;
  mode = "default";
  answer = "allow";
  cards = [];
  cancelled = [];
  retried = [];
  linked = false;
  const broker: BrowserPermissionBroker = new BrowserPermissionBroker({
    permissionMode: () => mode,
    emit: (_id: string, ev: SessionEvent) => {
      if (ev.type !== "permission_request") return;
      const p = ev.payload as { requestId: string; toolName: string; title: string };
      cards.push({ toolName: p.toolName, title: p.title });
      queueMicrotask(() => broker.resolve(p.requestId, answer, undefined, undefined, "person"));
    },
  });
  provider = createScheduleAgentProvider({
    schedules: { list: () => [], clocks: () => [] } as never,
    runs: fakeRuns(),
    mcp: { providerEnabled: () => true }, broker,
    sessions: { get: () => ({ agentKind: "fake", model: "fake", effort: null, fastMode: false, permissionMode: mode }), personStartedTurn: () => personTurn, turnHasFyis: () => false, madeThroughLink: () => linked },
    turnOrigin: () => "a schedule (\"Nightly\")",
  });
});

afterEach(() => { db.close(); });

const text = (r: { content: unknown[] }) => (r.content[0] as { text: string }).text;
const call = (tool: string, args: unknown) => provider.call({ sessionId: ME, spaceId }, tool, args);

function addRun(over: { space?: string; title?: string; state?: "queued" | "running" | "failed" | "succeeded"; scheduleId?: string; sessionId?: string; error?: string } = {}): string {
  const run = store.create({
    spaceId: over.space ?? spaceId, title: over.title ?? "Sweep the inbox", goal: "Sweep the inbox and file what is new.", agentKind: "fake",
    environmentId: null, constraints: null, dedupeKey: null, maxAttempts: 1, deadlineAt: null,
    scheduleId: over.scheduleId ?? null, sessionId: over.sessionId ?? null,
  })!;
  if (over.state && over.state !== "queued") store.update(run.id, { state: over.state, error: over.error ?? null, settledAt: isRunTerminal(over.state) ? Date.now() : null });
  return run.id;
}

describe("run_list", () => {
  it("is listed with the schedule tools", async () => {
    const names = (await provider.tools({ sessionId: ME, spaceId })).map((t) => t.name);
    expect(names).toEqual(expect.arrayContaining(["run_list", "run_cancel", "run_retry"]));
  });

  it("lists only this space's runs, with each one's id and state", async () => {
    const mine = addRun({ title: "Mine", state: "failed", error: "the build broke" });
    addRun({ space: otherSpaceId, title: "Theirs" });
    const listed = text(await call("run_list", {}));
    expect(listed).toContain(`Mine [id ${mine}]`);
    expect(listed).toContain("failed");
    expect(listed).toContain("the build broke");
    expect(listed).not.toContain("Theirs");
  });

  it("narrows to one schedule's runs and to the states asked for", async () => {
    addRun({ title: "Nightly one", scheduleId: "sch-1", state: "failed" });
    addRun({ title: "Nightly two", scheduleId: "sch-1", state: "succeeded" });
    addRun({ title: "Weekly", scheduleId: "sch-2", state: "failed" });
    const listed = text(await call("run_list", { scheduleId: "sch-1", states: ["failed"] }));
    expect(listed).toContain("Nightly one");
    expect(listed).not.toContain("Nightly two");
    expect(listed).not.toContain("Weekly");
  });

  it("reads one run in full by its id, goal and attempts included", async () => {
    const id = addRun({ title: "Mine", state: "failed", error: "the build broke" });
    store.openAttempt({ runId: id, n: 1, sessionId: "sess-worker" });
    store.closeAttempt(id, "failed", "the build broke");
    const got = text(await call("run_list", { id }));
    expect(got).toContain(`Mine [id ${id}]`);
    expect(got).toContain("Sweep the inbox and file what is new.");
    expect(got).toMatch(/attempt 1: failed/);
  });

  it("says so when the space has no runs", async () => {
    addRun({ space: otherSpaceId });
    expect(text(await call("run_list", {}))).toBe("This space has no runs.");
  });
});

describe("the space check", () => {
  it("never reads, cancels or retries another space's run", async () => {
    const live = addRun({ space: otherSpaceId, title: "Theirs", state: "running" });
    const failed = addRun({ space: otherSpaceId, title: "Theirs failed", state: "failed" });
    for (const [tool, id] of [["run_list", live], ["run_cancel", live], ["run_retry", failed]] as const) {
      const res = await call(tool, { id });
      expect(res.isError, tool).toBe(true);
      expect(text(res), tool).toContain(`no run with id ${id} in this space`);
      expect(text(res), tool).not.toContain("Theirs");
    }
    expect(cancelled).toEqual([]);
    expect(retried).toEqual([]);
    expect(cards).toEqual([]);
    expect(store.get(live)!.state).toBe("running");
    expect(store.get(failed)!.state).toBe("failed");
  });
});

describe("run_cancel", () => {
  it("asks the user first, and cancels only when they allow it", async () => {
    const id = addRun({ title: "Sweep", state: "running" });
    answer = "deny";
    expect((await call("run_cancel", { id })).isError).toBe(true);
    expect(cancelled).toEqual([]);
    answer = "allow";
    const res = await call("run_cancel", { id });
    expect(res.isError).toBe(false);
    expect(cards.map((c) => c.toolName)).toEqual(["run_cancel", "run_cancel"]);
    expect(cards[0]!.title).toContain("Sweep");
    expect(cancelled).toEqual([id]);
  });

  it("goes without a card on Full access", async () => {
    mode = "bypassPermissions";
    const id = addRun({ state: "running" });
    expect((await call("run_cancel", { id })).isError).toBe(false);
    expect(cards).toEqual([]);
    expect(cancelled).toEqual([id]);
  });

  it("refuses to cancel the run this session is working", async () => {
    const id = addRun({ state: "running", sessionId: ME });
    const res = await call("run_cancel", { id });
    expect(res.isError).toBe(true);
    expect(text(res)).toContain("this session is that run's worker");
    expect(cancelled).toEqual([]);
    expect(cards).toEqual([]);
  });

  it("says a run that already ended was not cancelled", async () => {
    const id = addRun({ state: "succeeded" });
    const res = await call("run_cancel", { id });
    expect(res.isError).toBe(false);
    expect(text(res)).toContain("already succeeded");
    expect(cancelled).toEqual([]);
    expect(cards).toEqual([]);
  });
});

describe("run_retry", () => {
  it("asks the user first, then puts the run back on the queue", async () => {
    const id = addRun({ title: "Sweep", state: "failed" });
    const res = await call("run_retry", { id });
    expect(res.isError).toBe(false);
    expect(cards.map((c) => c.toolName)).toEqual(["run_retry"]);
    expect(retried).toEqual([id]);
    expect(store.get(id)!.state).toBe("queued");
  });

  it("refuses a run that is still live, without a card", async () => {
    const id = addRun({ state: "running" });
    const res = await call("run_retry", { id });
    expect(res.isError).toBe(true);
    expect(text(res)).toContain("still live");
    expect(retried).toEqual([]);
    expect(cards).toEqual([]);
  });

  it("refuses where a Mac made the session, since the work would start on that computer", async () => {
    linked = true;
    const id = addRun({ state: "failed" });
    const res = await call("run_retry", { id });
    expect(res.isError).toBe(true);
    expect(text(res)).toContain("runs on a computer your Mac connects to");
    expect(retried).toEqual([]);
  });
});

describe("in a turn the person did not start", () => {
  it("refuses cancel and retry, and still lists", async () => {
    personTurn = false;
    const live = addRun({ state: "running" });
    const failed = addRun({ state: "failed" });
    for (const [tool, id] of [["run_cancel", live], ["run_retry", failed]] as const) {
      const res = await call(tool, { id });
      expect(res.isError, tool).toBe(true);
      expect(text(res), tool).toContain("not by the person");
    }
    expect(cancelled).toEqual([]);
    expect(retried).toEqual([]);
    expect(cards).toEqual([]);
    expect((await call("run_list", {})).isError).toBe(false);
  });
});
