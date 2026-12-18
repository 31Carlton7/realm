/**
 * A repeatable benchmark of the server's hot paths, run before and after a change to compare them.
 *
 * Everything happens in a scratch directory under the OS temp folder, which is removed at the end:
 * a fresh `realm.db` and a `createApp` home with its own `.claude`, `.codex` and user home. It never
 * opens the real `~/Realm`.
 *
 * What it measures:
 * - `latestPlanProgress` on a synthetic 20,000-event lead with no TodoWrite call (the worst case:
 *   the shape that froze the event loop for 280 ms on a real home).
 * - Event insert throughput: 2,000 appends, each in its own transaction as `SessionService.persist`
 *   writes them, on a file database.
 * - A 1,000-event page read (`listAfter`) from the middle of that log, and a `sessions.get`.
 * - The `session.event` frames a socket client receives while a 2,000-token reply streams, from a
 *   real `createApp` over a real WebSocket, and whether the joined deltas spell out the reply.
 *
 * Usage: `pnpm --filter @realm/server exec vitest run --config scripts/perf-bench.config.ts`
 * (`BENCH_LABEL=...` names the run in the table). It runs under vitest rather than tsx because
 * `createApp` reaches `@xterm/headless`, a CommonJS package whose named export tsx's ESM loader
 * cannot see; vitest's loader can.
 */
import { mkdirSync, rmSync, statSync } from "node:fs";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { performance } from "node:perf_hooks";
import { it } from "vitest";
import WebSocket from "ws";
import { FakeAdapter } from "@realm/adapters";
import { sessionEvent, type SessionEvent } from "@realm/contracts";
import { createApp } from "../src/app";
import { openDatabase } from "../src/db/database";
import { EnvironmentsStore } from "../src/store/environments";
import { ProfilesStore } from "../src/store/profiles";
import { SessionEventsStore, SessionsStore } from "../src/store/sessions";
import { SpacesStore } from "../src/store/spaces";

const LOG_EVENTS = 20_000;
const INSERTS = 2_000;
const PAGE = 1_000;
const TOKENS = 2_000;
const TOKEN_PACE_MS = 2;

/** A seeded PRNG, so every run builds the same log. */
function rng(seed: number): () => number {
  let s = seed >>> 0;
  return () => { s = (s * 1664525 + 1013904223) >>> 0; return s / 2 ** 32; };
}
const rand = rng(42);
const text = (n: number): string => {
  const words = ["const", "value", "return", "session", "event", "payload", "the", "await", "import", "string"];
  let out = "";
  while (out.length < n) out += `${words[Math.floor(rand() * words.length)]} `;
  return out.slice(0, n);
};

/** One turn of a working agent: a tool call and its result of mixed sizes, sometimes some prose. */
function turnEvents(i: number): SessionEvent[] {
  const id = `t${i}`;
  const out: SessionEvent[] = [
    sessionEvent("tool_call", { toolUseId: id, name: rand() < 0.5 ? "Bash" : "Read", input: { command: text(100 + Math.floor(rand() * 2900)) }, parentToolUseId: null }),
    sessionEvent("tool_result", { toolUseId: id, content: text(200 + Math.floor(rand() * 5800)), isError: false }),
  ];
  if (rand() < 0.2) out.push(sessionEvent("assistant_text", { messageId: `m${i}`, text: text(100 + Math.floor(rand() * 1500)) }));
  return out;
}

/** The median of `reps` timed runs after a warm-up: on a loaded machine a mean is mostly the runs
 *  the scheduler interrupted. */
const time = (reps: number, fn: () => void): number => {
  fn(); // warm
  const xs: number[] = [];
  for (let i = 0; i < reps; i++) { const t = performance.now(); fn(); xs.push(performance.now() - t); }
  return xs.sort((a, b) => a - b)[Math.floor(xs.length / 2)]!;
};

function storeBench(dir: string): Record<string, string> {
  const path = join(dir, "bench.db");
  const db = openDatabase(path);
  const profile = new ProfilesStore(db).create({ name: "Bench", icon: "x", color: "#000" });
  const space = new SpacesStore(db, dir).create({ profileId: profile.id, name: "Bench", icon: "f" });
  const env = new EnvironmentsStore(db).ensurePrimary(space.id);
  const sessions = new SessionsStore(db);
  const events = new SessionEventsStore(db);
  const input = { spaceId: space.id, projectId: null, agentKind: "fake" as const, model: null, effort: null, permissionMode: "default", environmentId: env.id, title: "Lead" };
  const lead = sessions.create(input);

  // The log: a plan near the start, then turns with no TodoWrite.
  db.exec("BEGIN");
  events.append(lead.id, sessionEvent("plan", { planId: "p", steps: [{ text: "Read", status: "completed" }, { text: "Write", status: "in_progress" }] }));
  let n = 1; let turn = 0;
  while (n < LOG_EVENTS) for (const e of turnEvents(turn++)) { if (n++ < LOG_EVENTS) events.append(lead.id, e); }
  db.exec("COMMIT");

  const planMs = time(21, () => { events.latestPlanProgress([lead.id]); });
  const plan = events.latestPlanProgress([lead.id]).get(lead.id);

  // Insert throughput, one transaction per event as `persist` does.
  const writer = sessions.create({ ...input, title: "Writer" });
  const toWrite: SessionEvent[] = [];
  for (let i = 0; toWrite.length < INSERTS; i++) toWrite.push(...turnEvents(100_000 + i));
  const t0 = performance.now();
  for (const e of toWrite.slice(0, INSERTS)) {
    db.exec("BEGIN");
    const stored = events.append(writer.id, e);
    sessions.update({ id: writer.id, lastEventSeq: stored.seq });
    db.exec("COMMIT");
  }
  const insertMs = performance.now() - t0;

  const mid = Math.floor(LOG_EVENTS / 2);
  const pageMs = time(51, () => { events.listAfter(lead.id, mid, PAGE); });
  const getMs = time(2000, () => { sessions.get(lead.id); });
  const pragmas = ["synchronous", "busy_timeout", "journal_size_limit"].map((p) => `${p}=${Object.values(db.prepare(`PRAGMA ${p}`).get() as object)[0]}`).join(", ");
  const blobs = db.prepare("SELECT SUM(typeof(payload_json) = 'blob') AS b, COUNT(*) AS n FROM session_events").get() as { b: number; n: number };
  db.close();
  return {
    "latestPlanProgress, 20k-event lead (median of 21)": `${planMs.toFixed(2)} ms (found ${plan ? `seq ${plan.seq}, ${plan.done}/${plan.total}` : "nothing"})`,
    "insert 2,000 events, one transaction each": `${insertMs.toFixed(0)} ms (${Math.round(INSERTS / (insertMs / 1000)).toLocaleString("en-US")} events/s)`,
    "listAfter, 1,000-event page (median of 51)": `${pageMs.toFixed(2)} ms`,
    "sessions.get (median of 2,000)": `${(getMs * 1000).toFixed(1)} µs`,
    "compressed payloads": `${blobs.b.toLocaleString("en-US")} of ${blobs.n.toLocaleString("en-US")} rows`,
    "database file": `${(statSync(path).size / 1024 / 1024).toFixed(1)} MB`,
    "pragmas": pragmas,
  };
}

async function streamBench(dir: string): Promise<Record<string, string>> {
  const home = join(dir, "home"); const user = join(dir, "user");
  for (const d of [home, user, join(user, ".claude"), join(user, ".codex")]) mkdirSync(d, { recursive: true });
  const reply = Array.from({ length: TOKENS }, (_, i) => `w${i} `).join("");
  const fake = new FakeAdapter({ script: [{ on: "go", emit: [{ kind: "text", text: reply, paceMs: TOKEN_PACE_MS }] }] });
  const app = await createApp({ home, port: 0, adapters: { fake }, claudeDir: join(user, ".claude"), codexHome: join(user, ".codex"), userHome: user });
  try {
    const ws = await new Promise<WebSocket>((res, rej) => { const w = new WebSocket(`ws://127.0.0.1:${app.port}`); w.once("open", () => res(w)); w.once("error", rej); });
    type Frame = { id?: string; result?: unknown; event?: string; payload?: { sessionId?: string; event?: { type: string; payload: { delta?: string; at?: number } } } };
    const frames: Frame[] = []; const pending = new Map<string, (v: Frame) => void>(); let n = 0;
    ws.on("message", (d) => { const m = JSON.parse(d.toString()) as Frame; if (m.id) pending.get(m.id)?.(m); else frames.push(m); });
    const call = (method: string, params: unknown) => new Promise<Frame>((res) => { const id = String(++n); pending.set(id, res); ws.send(JSON.stringify({ id, method, params })); });
    const profile = (await call("profiles.create", { name: "Bench" })).result as { id: string };
    const space = (await call("spaces.create", { profileId: profile.id, name: "Bench" })).result as { id: string };
    const { session } = (await call("sessions.create", { spaceId: space.id, agentKind: "fake" })).result as { session: { id: string } };
    const t0 = performance.now();
    await call("sessions.send", { id: session.id, text: "go" });
    const mine = () => frames.filter((f) => f.event === "session.event" && f.payload?.sessionId === session.id);
    while (!mine().some((f) => f.payload?.event?.type === "assistant_text")) await new Promise((r) => setTimeout(r, 20));
    const streamMs = performance.now() - t0;
    const deltas = mine().filter((f) => f.payload?.event?.type === "assistant_delta").map((f) => f.payload!.event!.payload);
    let said = ""; let placed = true;
    for (const d of deltas) { if (d.at !== said.length) placed = false; said += d.delta ?? ""; }
    ws.close();
    return {
      "tokens streamed": `${TOKENS.toLocaleString("en-US")} (one every ${TOKEN_PACE_MS} ms, ${(streamMs / 1000).toFixed(1)} s end to end)`,
      "assistant_delta frames received": deltas.length.toLocaleString("en-US"),
      "all session.event frames for the turn": mine().length.toLocaleString("en-US"),
      "deltas spell the reply, each at its offset": String(said === reply && placed),
    };
  } finally {
    await app.close();
  }
}

it("measures the server's hot paths", async () => {
  const dir = mkdtempSync(join(tmpdir(), "realm-perf-bench-"));
  try {
    const rows = { ...storeBench(dir), ...(await streamBench(dir)) };
    const sha = process.env.BENCH_LABEL ?? "";
    process.stdout.write(`\n| ${sha ? `${sha} ` : ""}measure | value |\n|---|---|\n`);
    for (const [k, v] of Object.entries(rows)) process.stdout.write(`| ${k} | ${v} |\n`);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}, 600_000);
