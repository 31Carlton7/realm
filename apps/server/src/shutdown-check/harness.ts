/**
 * A server for the Linux shutdown check (`agents-end.real-linux.test.ts`), run under the server's own
 * SIGTERM handling (`exitOnSignals`), with the fake ACP agent as its only engine.
 *
 *   harness.ts quit <home> <obeys|ignores>  a session mid-turn with a message from another agent queued
 *                                           behind it; prints `ready` and waits for its SIGTERM
 *   harness.ts restart <home>               boots on the same home, waits for the queued message to go
 *                                           out, prints what the session's transcript holds, exits 0
 *
 * Bundled the way the shipped server is (tsup.shutdown-check.config.ts), and told where the fake agent
 * is by FAKE_ACP_AGENT. It starts real processes: nothing but that test, on a GitHub Linux runner, runs it.
 */
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { AcpAdapter } from "@realm/adapters";
import { createApp } from "../app";
import { exitOnSignals } from "../daemon/shutdown";

if (process.env.GITHUB_ACTIONS !== "true" || process.platform !== "linux") throw new Error("The shutdown harness runs only on a GitHub Linux runner.");

const FAKE_ACP = process.env.FAKE_ACP_AGENT!;
const [phase, home, mode] = process.argv.slice(2) as ["quit" | "restart", string, "obeys" | "ignores" | undefined];
const wire = join(home, "prompts.jsonl");
const say = (o: object) => { process.stdout.write(`${JSON.stringify(o)}\n`); };
const prompts = () => (existsSync(wire) ? readFileSync(wire, "utf8").split("\n").filter(Boolean) : []);

const gemini = new AcpAdapter({
  kind: "acp:gemini", bin: process.execPath, args: [FAKE_ACP], label: "Gemini", loginHint: "",
  env: { FAKE_ACP_PROMPT_LOG: wire, FAKE_ACP_PID_FILE: join(home, "agent.pids"), ...(mode === "ignores" ? { FAKE_ACP_IGNORE_TERM: "1", FAKE_ACP_IGNORE_EOF: "1" } : {}) },
});
const app = await createApp({ home, port: 0, adapters: { "acp:gemini": gemini }, claudeDir: join(home, "claude-home") });
exitOnSignals({ close: () => app.close() });

const waitFor = async (ok: () => boolean, what: string) => {
  const by = Date.now() + 20_000;
  while (!ok()) {
    if (Date.now() > by) throw new Error(`timed out waiting for ${what}`);
    await new Promise((r) => setTimeout(r, 25));
  }
};

if (phase === "quit") {
  const profile = await app.rpc.call("profiles.create", { name: "Work" }) as { id: string };
  const space = await app.rpc.call("spaces.create", { profileId: profile.id, name: "Work" }) as { id: string };
  const { session } = await app.rpc.call("sessions.create", { spaceId: space.id, agentKind: "acp:gemini" }) as { session: { id: string } };
  // HANG: a turn the fake agent never finishes by itself.
  await app.rpc.call("sessions.send", { id: session.id, text: "HANG on this" });
  await waitFor(() => app.sessions.get(session.id).status === "running" && prompts().length === 1, "the turn to start");
  await app.sessions.send(session.id, { text: "From @cto: the build is green", attachments: [], from: { sessionId: "s-cto", title: "@cto", teammateId: "t-cto" } }, "queue");
  say({ type: "ready", sessionId: session.id });
} else {
  const id = app.sessions.listAll()[0]!.id;
  await waitFor(() => prompts().length === 2 && app.sessions.get(id).status === "idle", "the queued message to go out");
  // Long enough for a second send of it, were there going to be one.
  await new Promise((r) => setTimeout(r, 1000));
  const events = app.sessions.events(id, 0, 1000).map(({ seq, event }) => ({ seq, type: event.type, ...(event.type === "user_message" ? { text: event.payload.text } : {}), ...(event.type === "status" ? { status: event.payload.status } : {}) }));
  const integrity = (app.db.prepare("PRAGMA integrity_check").get() as { integrity_check: string }).integrity_check;
  const queued = (app.db.prepare("SELECT count(*) AS n FROM queued_messages").get() as { n: number }).n;
  say({ type: "after", status: app.sessions.get(id).status, events, prompts: prompts(), integrity, queued });
  await app.close();
  process.exit(0);
}
