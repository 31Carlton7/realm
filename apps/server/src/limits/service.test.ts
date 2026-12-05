import { describe, expect, it, afterEach } from "vitest";
import WebSocket from "ws";
import { tempDir } from "@realm/test-utils";
import { FakeAdapter, codexRateLimitsReading } from "@realm/adapters";
import { createApp, type App } from "../app";
import { PLAN_LIMIT_REPORTING, type AgentKind, type PlanLimits, type SessionEventPayload } from "@realm/contracts";
import { PLAN_LIMITS_KEY, PlanLimitsService } from "./service";
import { camelSnapshot, latestCodexRateLimits } from "./codex-rollout";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { openDatabase } from "../db/database";
import { SettingsStore } from "../store/settings";
import { waitFor } from "../test-utils";

/** A reading as an adapter reports one. Defaults are the quiet case: quota known, nothing wrong. */
const reading = (over: Partial<SessionEventPayload<"rate_limit">> = {}): SessionEventPayload<"rate_limit"> => ({
  subscriptionType: "max", organization: null, windows: [], alert: "none", alertWindow: null,
  unavailable: null, detail: null, ...over,
});

const win = (id: string, utilization: number | null, resetsAt: number | null = null) =>
  ({ id, label: id, utilization, resetsAt });

function serviceWithBroadcasts() {
  const broadcasts: PlanLimits[][] = [];
  const rpc = { broadcast: (_m: string, p: { limits: PlanLimits[] }) => { broadcasts.push(p.limits); } };
  return { limits: new PlanLimitsService({ rpc: rpc as never }), broadcasts };
}

const rowFor = (rows: PlanLimits[], kind: AgentKind) => rows.find((r) => r.agentKind === kind)!;

describe("PlanLimitsService", () => {
  it("answers for every agent kind, saying why the silent ones are silent", () => {
    const { limits } = serviceWithBroadcasts();
    const rows = limits.list();

    expect(rows).toHaveLength(Object.keys(PLAN_LIMIT_REPORTING).length);
    // The distinction the panel hangs on: a kind that CANNOT report reads differently from one that
    // simply has not run yet. Neither may read as "you have used nothing".
    expect(rowFor(rows, "acp:cursor").unavailable).toBe("unsupported");
    // Both providers that were captured off a live wire are waiting, not refusing.
    expect(rowFor(rows, "claude").unavailable).toBe("not-yet-known");
    expect(rowFor(rows, "codex").unavailable).toBe("not-yet-known");
    for (const row of rows) expect(row.windows).toEqual([]);
  });

  it("merges windows rather than replacing them, so one moving window does not blank the rest", () => {
    const { limits } = serviceWithBroadcasts();
    // The full control-request answer, then a stream event naming only the window that moved.
    limits.apply("claude", reading({ windows: [win("five_hour", 10), win("seven_day", 40), win("model:Fable", 12)] }));
    limits.apply("claude", reading({ windows: [win("seven_day", 91)], alert: "approaching", alertWindow: "seven_day" }));

    const row = rowFor(limits.list(), "claude");
    expect(row.windows).toEqual([win("five_hour", 10), win("seven_day", 91), win("model:Fable", 12)]);
    expect(row.alert).toBe("approaching");
    expect(row.alertWindow).toBe("seven_day");
  });

  it("appends a window it has never seen rather than dropping it", () => {
    const { limits } = serviceWithBroadcasts();
    limits.apply("claude", reading({ windows: [win("five_hour", 10)] }));
    limits.apply("claude", reading({ windows: [win("some_future_window", 70)] }));

    expect(rowFor(limits.list(), "claude").windows.map((w) => w.id)).toEqual(["five_hour", "some_future_window"]);
  });

  /* An alert has to be able to go DOWN. A provider that stops warning is the normal end of a warning,
   * and a rule that only ever accumulated would leave the chip up until the app restarted. */
  it("lets the alert clear when the provider stops warning", () => {
    const { limits } = serviceWithBroadcasts();
    limits.apply("claude", reading({ alert: "exceeded", alertWindow: "seven_day" }));
    limits.apply("claude", reading({ alert: "none", alertWindow: null }));

    expect(rowFor(limits.list(), "claude").alert).toBe("none");
  });

  it("keeps a plan tier a later reading did not restate", () => {
    const { limits } = serviceWithBroadcasts();
    limits.apply("claude", reading({ subscriptionType: "max" }));
    // A stream event carries status and one window; it never restates the tier.
    limits.apply("claude", reading({ subscriptionType: null, windows: [win("five_hour", 20)] }));

    expect(rowFor(limits.list(), "claude").subscriptionType).toBe("max");
  });

  it("records an account with no plan quota as exactly that, not as an empty one", () => {
    const { limits } = serviceWithBroadcasts();
    limits.apply("claude", reading({ subscriptionType: null, unavailable: "not-on-a-plan" }));

    const row = rowFor(limits.list(), "claude");
    expect(row.unavailable).toBe("not-on-a-plan");
    expect(row.windows).toEqual([]);
  });

  it("broadcasts the whole table on every reading", () => {
    const { limits, broadcasts } = serviceWithBroadcasts();
    limits.apply("claude", reading({ windows: [win("five_hour", 10)] }));

    expect(broadcasts).toHaveLength(1);
    expect(broadcasts[0]).toHaveLength(Object.keys(PLAN_LIMIT_REPORTING).length);
    expect(rowFor(broadcasts[0]!, "claude").windows).toEqual([win("five_hour", 10)]);
  });

  it("stamps when the reading was taken, so a stale panel can say how stale", () => {
    const { limits } = serviceWithBroadcasts();
    limits.apply("claude", reading(), { now: 1_700_000_000_000 });

    expect(rowFor(limits.list(), "claude").ts).toBe(1_700_000_000_000);
  });

  it("keeps the last reading across a restart, with the time it was taken", () => {
    // After every launch the page's one question — how much is left — had no answer until a session
    // happened to run. The reading survives, stamped, so the panel can say how old it is.
    const db = openDatabase(join(tempDir("realm-limits-"), "realm.db"));
    const settings = new SettingsStore(db);
    const rpc = { broadcast: () => {} } as never;
    new PlanLimitsService({ rpc, settings }).apply("claude", reading({ windows: [win("five_hour", 62, 1_700_000_900_000)] }), { now: 1_700_000_000_000 });
    const row = rowFor(new PlanLimitsService({ rpc, settings }).list(), "claude");
    expect(row.windows).toEqual([win("five_hour", 62, 1_700_000_900_000)]);
    expect(row.ts).toBe(1_700_000_000_000);
    expect(row.subscriptionType).toBe("max");
  });

  it("drops a stored row it cannot read rather than the whole table", () => {
    const db = openDatabase(join(tempDir("realm-limits-"), "realm.db"));
    const settings = new SettingsStore(db);
    settings.set(PLAN_LIMITS_KEY, [{ agentKind: "codex", nonsense: true }, { ...rowFor(serviceWithBroadcasts().limits.list(), "claude"), windows: [win("five_hour", 5)], unavailable: null, ts: 9 }]);
    const rows = new PlanLimitsService({ rpc: { broadcast: () => {} } as never, settings }).list();
    expect(rowFor(rows, "claude").windows).toEqual([win("five_hour", 5)]);
    expect(rowFor(rows, "codex").unavailable).toBe("not-yet-known");
  });
});

describe("Codex's plan reading from its own rollouts", () => {
  /** A rollout as codex-cli writes one: session_meta, then a token_count per round trip. */
  function rollout(home: string, day: string, name: string, lines: unknown[]) {
    const [y, m, d] = day.split("-");
    const dir = join(home, "sessions", y!, m!, d!);
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, name), lines.map((l) => JSON.stringify(l)).join("\n") + "\n");
  }
  const tokenCount = (timestamp: string, limits: Record<string, unknown>) => ({ timestamp, type: "event_msg", payload: { type: "token_count", info: null, rate_limits: limits } });
  const CAPTURED = { limit_id: "codex", primary: { used_percent: 17.0, window_minutes: 300, resets_at: 1788601591 }, secondary: { used_percent: 59.0, window_minutes: 10080, resets_at: 1788773217 }, plan_type: "plus", rate_limit_reached_type: null };

  it("reads the newest snapshot off the newest rollout, in the panel's units", async () => {
    const home = tempDir("realm-codex-");
    rollout(home, "2026-09-03", "rollout-2026-09-03T10-00-00-a.jsonl", [tokenCount("2026-09-03T10:00:00Z", { ...CAPTURED, primary: { used_percent: 2, window_minutes: 300, resets_at: 1 } })]);
    rollout(home, "2026-09-04", "rollout-2026-09-04T11-58-25-b.jsonl", [
      { timestamp: "2026-09-04T11:58:25Z", type: "session_meta", payload: { id: "b" } },
      tokenCount("2026-09-05T04:40:00Z", { ...CAPTURED, primary: { used_percent: 9, window_minutes: 300, resets_at: 1 } }),
      tokenCount("2026-09-05T04:48:59.217Z", CAPTURED),
    ]);
    const found = await latestCodexRateLimits(home);
    expect(found.map((r) => r.ts)).toEqual([Date.parse("2026-09-05T04:48:59.217Z")]);
    const svc = new PlanLimitsService({ rpc: { broadcast: () => {} } as never, codexHomes: () => [{ id: "default-codex", home }] });
    await svc.readLocal();
    const row = rowFor(svc.list(), "codex");
    expect(row.windows).toEqual([
      { id: "primary", label: "5-hour", utilization: 17, resetsAt: 1788601591 * 1000 },
      { id: "secondary", label: "Weekly", utilization: 59, resetsAt: 1788773217 * 1000 },
    ]);
    expect(row.subscriptionType).toBe("plus");
    expect(row.ts).toBe(Date.parse("2026-09-05T04:48:59.217Z"));
  });

  it("never rolls a fresher reading back to an older file's", async () => {
    const home = tempDir("realm-codex-");
    rollout(home, "2026-09-04", "rollout-2026-09-04T11-58-25-b.jsonl", [tokenCount("2026-09-05T04:48:59Z", CAPTURED)]);
    const svc = new PlanLimitsService({ rpc: { broadcast: () => {} } as never, codexHomes: () => [{ id: "default-codex", home }] });
    svc.apply("codex", reading({ subscriptionType: "plus", windows: [win("primary", 80)] }), { now: Date.parse("2026-09-06T00:00:00Z") });
    await svc.readLocal();
    expect(rowFor(svc.list(), "codex").windows[0]!.utilization).toBe(80);
  });

  it("takes each Codex snapshot whole, so a second account's plan and windows do not mix with the first's", () => {
    // Both captured from rollouts on 2026-12-01 and 12-04: a workspace account whose plan reads
    // "unknown", and a free account whose one allowance is monthly and sits in the same `primary` slot.
    const paid = { limit_id: "codex", primary: { used_percent: 10.0, window_minutes: 300, resets_at: 1796418327 }, secondary: { used_percent: 93.0, window_minutes: 10080, resets_at: 1796573275 }, credits: { has_credits: true, unlimited: false, balance: null }, plan_type: "unknown", rate_limit_reached_type: null };
    const free = { limit_id: "codex", primary: { used_percent: 11.0, window_minutes: 43200, resets_at: 1798781181 }, secondary: null, credits: { has_credits: false, unlimited: false, balance: null }, plan_type: "free", rate_limit_reached_type: null };
    const { limits } = serviceWithBroadcasts();
    const snapshot = (s: Record<string, unknown>) => codexRateLimitsReading(camelSnapshot(s))!;

    limits.apply("codex", snapshot(free));
    limits.apply("codex", snapshot(paid));
    const row = rowFor(limits.list(), "codex");
    expect(row.subscriptionType).toBeNull();
    expect(row.windows).toEqual([
      { id: "primary", label: "5-hour", utilization: 10, resetsAt: 1796418327 * 1000 },
      { id: "secondary", label: "Weekly", utilization: 93, resetsAt: 1796573275 * 1000 },
    ]);

    limits.apply("codex", snapshot(free));
    expect(rowFor(limits.list(), "codex").windows).toEqual([{ id: "primary", label: "30-day", utilization: 11, resetsAt: 1798781181 * 1000 }]);
  });

  /* Both snapshots captured from rollouts on 2026-12-01 and 12-04, under the account each rollout's
   * session_meta named: a workspace account whose plan reads "unknown", and a free personal account
   * whose one allowance is monthly and sits in the same `primary` slot. Ids and emails are stand-ins. */
  const PAID = { limit_id: "codex", limit_name: null, primary: { used_percent: 2.0, window_minutes: 300, resets_at: 1796470840 }, secondary: { used_percent: 94.0, window_minutes: 10080, resets_at: 1796573275 }, credits: { has_credits: true, unlimited: false, balance: null }, individual_limit: null, spend_control_reached: null, plan_type: "unknown", rate_limit_reached_type: null };
  const FREE = { limit_id: "codex", primary: { used_percent: 11.0, window_minutes: 43200, resets_at: 1798781181 }, secondary: null, credits: { has_credits: false, unlimited: false, balance: null }, plan_type: "free", rate_limit_reached_type: null };
  const WORK = "0cf99e5d-0000-4000-8000-00000000work";
  const HOME = "2e3cc2ec-0000-4000-8000-00000000home";
  const meta = (timestamp: string, account: string) => ({ timestamp, type: "session_meta", payload: { id: "t", account_scoped: true, creator_user_id: "user-x", creator_account_id: account, timestamp, cwd: "/w", originator: "realm", cli_version: "0.173.0", base_instructions: { text: "x".repeat(4000) } } });
  /** An `auth.json` as Codex's login writes one, with a stand-in ID token carrying the claims read. */
  const signIn = (home: string, account: string, email: string, plan: string) => {
    const claims = { email, "https://api.openai.com/auth": { chatgpt_account_id: account, chatgpt_plan_type: plan } };
    const token = ["e30", Buffer.from(JSON.stringify(claims)).toString("base64url"), "sig"].join(".");
    mkdirSync(home, { recursive: true });
    writeFileSync(join(home, "auth.json"), JSON.stringify({ auth_mode: "chatgpt", tokens: { id_token: token, account_id: account } }));
  };
  const codexRows = (svc: PlanLimitsService) => svc.list().filter((r) => r.agentKind === "codex");

  it("keeps a card per Codex account found in one folder's rollouts, freshest first", async () => {
    const home = tempDir("realm-codex-");
    signIn(home, WORK, "you@school.edu", "education");
    rollout(home, "2026-12-01", "rollout-2026-12-01T09-00-00-f.jsonl", [meta("2026-12-01T09:00:00Z", HOME), tokenCount("2026-12-01T09:05:00Z", FREE)]);
    rollout(home, "2026-12-04", "rollout-2026-12-04T22-40-35-p.jsonl", [meta("2026-12-04T22:40:35Z", WORK), tokenCount("2026-12-04T22:45:00Z", PAID)]);
    const svc = new PlanLimitsService({ rpc: { broadcast: () => {} } as never, codexHomes: () => [{ id: "default-codex", home }] });
    await svc.readLocal();

    const [work, personal] = codexRows(svc);
    expect(codexRows(svc)).toHaveLength(2);
    // The folder is signed in as the workspace account, so that card is named; the other account's
    // rollouts are still there from when it was signed in, and it keeps its own bars.
    expect(work!.account).toEqual({ id: WORK, email: "you@school.edu" });
    expect(work!.windows.map((w) => [w.label, w.utilization])).toEqual([["5-hour", 2], ["Weekly", 94]]);
    expect(personal!.account).toEqual({ id: HOME, email: null });
    expect(personal!.subscriptionType).toBe("free");
    expect(personal!.windows.map((w) => [w.label, w.utilization])).toEqual([["30-day", 11]]);
  });

  it("never files a rollout that names no account under the folder's login", async () => {
    const home = tempDir("realm-codex-");
    signIn(home, WORK, "you@school.edu", "education");
    // Spaced JSON names its account all the same; a rollout from before `creator_account_id` names none.
    const spaced = (o: unknown) => JSON.stringify(o, null, 1).replace(/\n\s*/g, " ");
    const dir = join(home, "sessions", "2026", "12", "04");
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, "rollout-2026-12-04T10-00-00-f.jsonl"), [spaced(meta("2026-12-04T10:00:00Z", HOME)), JSON.stringify(tokenCount("2026-12-04T10:05:00Z", FREE))].join("\n") + "\n");
    rollout(home, "2026-12-03", "rollout-2026-12-03T10-00-00-o.jsonl", [{ timestamp: "2026-12-03T10:00:00Z", type: "session_meta", payload: { id: "o" } }, tokenCount("2026-12-03T10:05:00Z", PAID)]);
    const svc = new PlanLimitsService({ rpc: { broadcast: () => {} } as never, codexHomes: () => [{ id: "default-codex", home }] });
    await svc.readLocal();

    expect(codexRows(svc).map((r) => [r.account, r.windows.map((w) => w.label), r.unavailable])).toEqual([
      [{ id: HOME, email: null }, ["30-day"], null],
      [null, ["5-hour", "Weekly"], null],
      // The folder's own login has no reading of its own, so it waits rather than borrowing one.
      [{ id: WORK, email: "you@school.edu" }, [], "not-yet-known"],
    ]);
  });

  it("files a session's reading under its folder's login, replacing only that account's", () => {
    const root = tempDir("realm-codex-");
    const own = join(root, "own"), added = join(root, "added");
    signIn(own, WORK, "you@school.edu", "education");
    signIn(added, HOME, "you@example.com", "free");
    const svc = new PlanLimitsService({ rpc: { broadcast: () => {} } as never, codexHomes: () => [{ id: "default-codex", home: own }, { id: "acct-2", home: added }] });
    const snapshot = (s: Record<string, unknown>) => codexRateLimitsReading(camelSnapshot(s))!;

    svc.apply("codex", snapshot(PAID), { now: 1, accountId: null });
    svc.apply("codex", snapshot(FREE), { now: 2, accountId: "acct-2" });
    svc.apply("codex", snapshot({ ...PAID, primary: { ...PAID.primary, used_percent: 40 } }), { now: 3, accountId: null });

    const byEmail = new Map(codexRows(svc).map((r) => [r.account?.email, r]));
    expect(byEmail.get("you@school.edu")!.windows[0]!.utilization).toBe(40);
    expect(byEmail.get("you@example.com")!.windows).toEqual([{ id: "primary", label: "30-day", utilization: 11, resetsAt: 1798781181 * 1000 }]);
    expect(byEmail.get("you@example.com")!.subscriptionType).toBe("free");
  });

  it("gives a signed-in account Codex has not reported on yet a waiting card of its own", () => {
    const root = tempDir("realm-codex-");
    signIn(join(root, "own"), WORK, "you@school.edu", "education");
    signIn(join(root, "added"), HOME, "you@example.com", "free");
    const svc = new PlanLimitsService({ rpc: { broadcast: () => {} } as never, codexHomes: () => [{ id: "default-codex", home: join(root, "own") }, { id: "acct-2", home: join(root, "added") }] });
    svc.apply("codex", codexRateLimitsReading(camelSnapshot(PAID))!, { now: 5, accountId: null });

    expect(codexRows(svc).map((r) => [r.account?.email, r.unavailable])).toEqual([["you@school.edu", null], ["you@example.com", "not-yet-known"]]);
  });

  it("keeps per-account readings across a restart, and drops a Codex row stored before readings named their account", () => {
    const settings = new SettingsStore(openDatabase(join(tempDir("realm-limits-"), "realm.db")));
    // As the previous build stored it: one Codex row for every account, its windows whichever account
    // reported last.
    settings.set(PLAN_LIMITS_KEY, [
      { agentKind: "codex", subscriptionType: "free", organization: null, windows: [{ id: "primary", label: "30-day", utilization: 2, resetsAt: 1798781181000 }], alert: "none", alertWindow: null, unavailable: null, detail: null, ts: 1796431708178 },
      { agentKind: "claude", subscriptionType: "max", organization: null, windows: [{ id: "seven_day", label: "Weekly", utilization: 32, resetsAt: null }], alert: "none", alertWindow: null, unavailable: null, detail: null, ts: 1796453683007 },
    ]);
    const rpc = { broadcast: () => {} } as never;
    const before = new PlanLimitsService({ rpc, settings });
    expect(codexRows(before)).toEqual([expect.objectContaining({ unavailable: "not-yet-known", windows: [] })]);
    expect(rowFor(before.list(), "claude").windows[0]!.utilization).toBe(32);

    before.apply("codex", codexRateLimitsReading(camelSnapshot(PAID))!, { now: 7, account: { id: WORK, email: "you@school.edu" } });
    before.apply("codex", codexRateLimitsReading(camelSnapshot(FREE))!, { now: 6, account: { id: HOME, email: null } });
    expect(codexRows(new PlanLimitsService({ rpc, settings })).map((r) => [r.account?.id, r.ts])).toEqual([[WORK, 7], [HOME, 6]]);
  });

  it("finds nothing, quietly, in a home with no rollouts", async () => {
    expect(await latestCodexRateLimits(tempDir("realm-codex-"))).toEqual([]);
  });
});

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Any = any;
let app: App;
afterEach(async () => { await app?.close(); });

async function client(port: number) {
  const ws = await new Promise<WebSocket>((res, rej) => { const w = new WebSocket(`ws://127.0.0.1:${port}`); w.once("open", () => res(w)); w.once("error", rej); });
  const pending = new Map<string, (v: Any) => void>(); const events: Any[] = [];
  ws.on("message", (d) => { const m = JSON.parse(d.toString()); if ("id" in m) pending.get(m.id)?.(m); else events.push(m); });
  let n = 0;
  const call = (method: string, params: unknown) => new Promise<Any>((res, rej) => {
    const id = String(++n);
    const timer = setTimeout(() => { pending.delete(id); rej(new Error(`rpc ${method} timed out`)); }, 5000);
    pending.set(id, (v) => { clearTimeout(timer); res(v); });
    ws.send(JSON.stringify({ id, method, params }));
  });
  return { call, events, close: () => ws.close() };
}

describe("plan limits over rpc", () => {
  it("folds an adapter's reading into per-kind state and broadcasts it, without touching the transcript", async () => {
    const fake = new FakeAdapter({
      script: [{ on: "go", emit: [
        { kind: "rateLimit", payload: reading({ subscriptionType: "max", windows: [win("seven_day", 88, 1_700_000_000_000)], alert: "approaching", alertWindow: "seven_day" }) },
        { kind: "text", text: "ok" },
      ] }],
    });
    const home = tempDir("realm-");
    app = await createApp({ home, port: 0, adapters: { fake } });
    const c = await client(app.port);
    const p = (await c.call("profiles.create", { name: "W" })).result;
    const sp = (await c.call("spaces.create", { profileId: p.id, name: "S" })).result;
    const { session } = (await c.call("sessions.create", { spaceId: sp.id, agentKind: "fake" })).result;

    await c.call("sessions.send", { id: session.id, text: "go" });
    await waitFor(() => c.events.some((e) => e.event === "limits.changed"));

    const rows: PlanLimits[] = (await c.call("limits.get", {})).result.limits;
    const row = rowFor(rows, "fake");
    expect(row.subscriptionType).toBe("max");
    expect(row.alert).toBe("approaching");
    expect(row.windows).toEqual([win("seven_day", 88, 1_700_000_000_000)]);

    // The reading is not conversation. A persisted `rate_limit` row would put a number nobody said
    // into the middle of the transcript, and it would still be there — wrong — a week later.
    const stored: Any[] = (await c.call("sessions.events", { id: session.id, afterSeq: 0, limit: 100 })).result;
    expect(stored.length).toBeGreaterThan(0);
    expect(stored.some((row) => row.event.type === "rate_limit")).toBe(false);
  });
});
