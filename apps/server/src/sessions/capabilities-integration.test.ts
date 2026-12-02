import { describe, expect, it, afterEach, vi } from "vitest";
import WebSocket from "ws";
import { join } from "node:path";
import { tempDir } from "@realm/test-utils";
import { AsyncQueue, type AgentAdapter, type AgentHandle, type McpServerConfig, type StartOptions } from "@realm/adapters";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { sessionEvent, type AgentKind, type SessionEvent } from "@realm/contracts";
import { createApp, type App } from "../app";
import { waitFor } from "../test-utils";

/**
 * The capabilities preamble, end to end: a session started through the ordinary path (create, then
 * send) must arrive at its adapter already knowing what Realm's own tools are for, and must be told
 * about exactly the ones its space actually has.
 *
 * The unit-level rules live in `mcp/capabilities.test.ts` (which block appears for which provider)
 * and `mcp/gateway.test.ts` (which providers a session really sees). What is only provable here is
 * that the two are wired together and that the result reaches `StartOptions.systemContext` — the
 * seam where a preamble composed perfectly and then dropped looks identical to no preamble at all.
 */

let app: App;
afterEach(async () => { await app?.close(); vi.unstubAllEnvs(); });

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Any = any;

/** Records the StartOptions its sessions are started with — the one seam this file reads. */
class RecordingAdapter implements AgentAdapter {
  readonly starts: StartOptions[] = [];
  constructor(readonly kind: AgentKind) {}
  async probe() { return { kind: this.kind, available: true, version: "0", loggedIn: true, reason: null }; }
  start(opts: StartOptions): AgentHandle {
    this.starts.push(opts);
    const events = new AsyncQueue<SessionEvent>();
    events.push(sessionEvent("init", { providerSessionId: `prov_${this.starts.length}`, model: "m", tools: [], cwd: opts.cwd }));
    events.push(sessionEvent("status", { status: "idle" }));
    return {
      events,
      send: async () => { events.push(sessionEvent("status", { status: "idle" })); },
      respondPermission: () => {},
      interrupt: async () => {},
      setOptions: async () => {},
      dispose: async () => { events.close(); },
    };
  }
}

async function client(port: number) {
  const ws = await new Promise<WebSocket>((res, rej) => { const w = new WebSocket(`ws://127.0.0.1:${port}`); w.once("open", () => res(w)); w.once("error", rej); });
  const pending = new Map<string, (v: Any) => void>();
  ws.on("message", (d) => { const m = JSON.parse(d.toString()); if ("id" in m) pending.get(m.id)?.(m); });
  let n = 0;
  const call = (method: string, params: unknown) => new Promise<Any>((res, rej) => {
    const id = String(++n);
    const timer = setTimeout(() => { pending.delete(id); rej(new Error(`rpc ${method} timed out`)); }, 5000);
    pending.set(id, (v) => { clearTimeout(timer); res(v); });
    ws.send(JSON.stringify({ id, method, params }));
  });
  return { call, close: () => ws.close() };
}

/** Boots an app; `simulators` is what this "Mac" answers when asked whether it can run one — or
 *  nothing, for an app given no probe, which is what `createApp` is unless `main.ts` builds it. */
async function boot(simulators?: boolean) {
  const home = tempDir("realm-caps-int-");
  vi.stubEnv("REALM_BUNDLED_SKILLS", join(home, "no-bundle"));
  const claude = new RecordingAdapter("claude");
  const codex = new RecordingAdapter("codex");
  const cursor = new RecordingAdapter("acp:cursor");
  const gemini = new RecordingAdapter("acp:gemini");
  const fake = new RecordingAdapter("fake");
  app = await createApp({
    home, port: 0, adapters: { claude, codex, "acp:cursor": cursor, "acp:gemini": gemini, fake }, claudeDir: join(home, "claude-home"),
    ...(simulators === undefined ? {} : { simulatorToolchain: async () => simulators }),
  });
  const c = await client(app.port);
  const p = (await c.call("profiles.create", { name: "W" })).result;
  const space = (await c.call("spaces.create", { profileId: p.id, name: "A" })).result;
  return { c, space, claude, codex, cursor, gemini, fake };
}

/** What the session's `realm` gateway says about itself when its agent connects. */
async function gatewayInstructions(start: StartOptions): Promise<string | undefined> {
  const cfg = start.mcpServers![0] as Extract<McpServerConfig, { url: string }>;
  const client = new Client({ name: "t", version: "1.0.0" }, { capabilities: {} });
  await client.connect(new StreamableHTTPClientTransport(new URL(cfg.url), { requestInit: { headers: cfg.headers } }));
  const said = client.getInstructions();
  await client.close();
  return said;
}

/** Starts the session's adapter the way anything real does — on the first send. */
async function startSession(c: Any, spaceId: string, agentKind: string) {
  const { session } = (await c.call("sessions.create", { spaceId, agentKind })).result;
  await c.call("sessions.send", { id: session.id, text: "go" });
  return session;
}

describe("the capabilities preamble reaches an ordinary session", () => {
  it("names the delegation, browser and document tools the space has — before the agent has asked", async () => {
    const { c, space, claude } = await boot();
    await startSession(c, space.id, "claude");
    await waitFor(() => claude.starts.length === 1);
    const ctx = claude.starts[0]!.systemContext!;
    // THE MUTANT: drop the capabilitiesContext call from ensureLive. Everything still passes except
    // this: the agent goes back to discovering these tools only if it reads the tool list closely.
    expect(ctx).toContain("agent_run");
    expect(ctx).toContain("browser_open");
    expect(ctx).toContain("docs_search");
    // …and what Realm draws in its replies, which no switch turns off.
    expect(ctx).toContain("```realm-chart");
    // The Mac-app provider is opt-in and this space never opted in, so it must stay unmentioned.
    expect(ctx).not.toContain("computer_act");
    c.close();
  });

  it("stops naming the browser once the space switches that provider off", async () => {
    const { c, space, claude } = await boot();
    await c.call("mcp.setProviderEnabled", { spaceId: space.id, name: "realm-browser", enabled: false });
    await startSession(c, space.id, "claude");
    await waitFor(() => claude.starts.length === 1);
    const ctx = claude.starts[0]!.systemContext!;
    expect(ctx).not.toContain("browser_open");
    // Still the same session's preamble, not an empty one — the switch is per provider, not a mute.
    expect(ctx).toContain("agent_run");
    c.close();
  });

  it("tells a session on a Mac with simulators to use the pane — and not serve-sim in a browser", async () => {
    const { c, space, claude } = await boot(true);
    await startSession(c, space.id, "claude");
    await waitFor(() => claude.starts.length === 1);
    const ctx = claude.starts[0]!.systemContext!;
    expect(ctx).toContain("simulator_open");
    expect(ctx).toContain("simulator_tap");
    expect(ctx).toContain("Do not start a serve-sim stream yourself, do not open one in a browser pane");
    // …nor reach past the tools for serve-sim's CLI or adb: input sent that way skips the card, the
    // intent, and the look at the live screen the tools take before every step.
    expect(ctx).toContain("do not drive a device through serve-sim's CLI or `adb shell input`");
    c.close();
  });

  it("says nothing about simulators on a Mac that has none, whatever the space's switch says", async () => {
    // THE MUTANT: `realmProvidersFor` ignoring `offered`. The switch is on by default, so without
    // the toolchain's answer every session on a Mac with no Xcode is told how to boot a simulator.
    const { c, space, claude } = await boot(false);
    await startSession(c, space.id, "claude");
    await waitFor(() => claude.starts.length === 1);
    const ctx = claude.starts[0]!.systemContext!;
    expect(ctx).not.toContain("simulator_open");
    expect(ctx).toContain("agent_run");
    c.close();
  });

  it("says nothing about simulators when nobody has asked the Mac — not knowing is not a yes", async () => {
    // An app built with no probe: the answer is "not known", and the paragraph waits for a yes.
    const { c, space, claude } = await boot();
    await startSession(c, space.id, "claude");
    await waitFor(() => claude.starts.length === 1);
    expect(claude.starts[0]!.systemContext!).not.toContain("simulator_open");
    c.close();
  });

  it("gives Cursor the preamble in its context, which rides at the top of its first prompt, even with no memory", async () => {
    const { c, space, cursor } = await boot();
    await startSession(c, space.id, "acp:cursor");
    await waitFor(() => cursor.starts.length === 1);
    // THE MUTANT: route the ACP agents through the gateway's instructions again. Whether those reach the
    // model is the MCP client's choice; the first prompt is read by every one of them.
    expect(cursor.starts[0]!.systemContext).toContain("This session runs in Realm");
    expect(cursor.starts[0]!.systemContext).toContain("browser_open");
    c.close();
  });

  it("reaches every kind of agent exactly once: each with a channel in its context, the one with none through the gateway", async () => {
    const { c, space, claude, codex, cursor, gemini, fake } = await boot();
    // Memory on, so the order of the two in the context can be read.
    await c.call("memory.set", { spaceId: space.id, doc: "SPACE_DOC_2291" });
    for (const kind of ["claude", "codex", "acp:cursor", "acp:gemini", "fake"]) await startSession(c, space.id, kind);
    await waitFor(() => [claude, codex, cursor, gemini, fake].every((a) => a.starts.length === 1));
    for (const a of [claude, codex, cursor, gemini]) {
      const ctx = a.starts[0]!.systemContext!;
      expect(ctx, a.kind).toContain("This session runs in Realm");
      expect(ctx.match(/realm-file/g), a.kind).toHaveLength(1);
      // The same order for every engine: what Realm's tools are for, then the user's memory, which
      // can overrule it.
      expect(ctx.indexOf("This session runs in Realm"), a.kind).toBeLessThan(ctx.indexOf("SPACE_DOC_2291"));
      // Never twice: Claude Code reads a server's instructions too, and an ACP client may.
      // THE MUTANT: keep registering the ACP sessions with the preamble as the gateway's instructions.
      expect(await gatewayInstructions(a.starts[0]!), a.kind).toBeUndefined();
    }
    // An agent with no channel at all learns it from the one thing it connects to.
    // THE MUTANT: pass no instructions to `register` — that agent knows Realm's tools only as a list.
    expect(fake.starts[0]!.systemContext ?? "").not.toContain("This session runs in Realm");
    const said = await gatewayInstructions(fake.starts[0]!);
    expect(said).toContain("This session runs in Realm");
    expect(said).toContain("browser_open");
    expect(said).toContain("## Finishing without the user");
    expect(said?.match(/realm-file/g)).toHaveLength(1);
    c.close();
  });
});
