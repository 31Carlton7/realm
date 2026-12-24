import { afterEach, describe, expect, it } from "vitest";
import WebSocket from "ws";
import { tempDir } from "@realm/test-utils";
import { FakeAdapter, type McpServerConfig } from "@realm/adapters";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import type { CallToolResult } from "@modelcontextprotocol/sdk/types.js";
import type { SessionEvent } from "@realm/contracts";
import { createApp, type App } from "../app";
import { waitFor } from "../test-utils";

/**
 * An agent driving Realm's window (`app_act`) types into ANOTHER session's prompter and presses Enter.
 * The window sends that message over the same socket, and with the same method, as the person's own
 * send. It must arrive as the driving session's message (`from`), so the turn it starts is not the
 * person's and no person-turn gate passes in it.
 *
 * The boundary is real on the server's side: the tool goes through the MCP gateway as the driving
 * session, out over the host bridge to "main", and the window's `sessions.send` comes back in over
 * RPC. Main and the renderer are this test's socket, doing what they do: main answers `appAct`, and
 * the renderer's Enter turns into `sessions.send` while the act is in flight.
 */

type Any = any; // eslint-disable-line @typescript-eslint/no-explicit-any

let app: App | null = null;
afterEach(async () => { await app?.close(); app = null; });

async function socket(port: number, onEvent?: (event: string, payload: Any, call: (m: string, p: unknown) => Promise<Any>) => void) {
  const ws = await new Promise<WebSocket>((res, rej) => { const w = new WebSocket(`ws://127.0.0.1:${port}`); w.once("open", () => res(w)); w.once("error", rej); });
  const pending = new Map<string, (v: Any) => void>();
  let n = 0;
  const call = (method: string, params: unknown) => new Promise<Any>((res) => {
    const id = String(++n);
    pending.set(id, res);
    ws.send(JSON.stringify({ id, method, params }));
  });
  ws.on("message", (d) => {
    const m = JSON.parse(d.toString()) as Any;
    if ("id" in m) pending.get(m.id)?.(m);
    else onEvent?.(m.event, m.payload, call);
  });
  return { call, close: () => ws.close() };
}

/** How the window behaves when the act's Enter lands in the target prompter. */
type Renderer = "stamps" | "forgets";

async function boot(renderer: Renderer) {
  const home = tempDir("realm-agent-typed-");
  const fake = new FakeAdapter({ script: [{ on: "slow work", emit: [{ kind: "text", text: "one two three four five six seven eight nine ten", paceMs: 80 }] }], delayMs: 2 });
  app = await createApp({ home, port: 0, adapters: { fake, claude: fake }, agentRun: { fallbackKind: "fake" } });
  let target = "";
  // Main's half of the bridge, and the window it drives: pressing Enter in the target's prompter is
  // the window calling `sessions.send`, before main answers the act.
  const host = await socket(app.port, (event, payload, call) => {
    if (event !== "browserHost.op") return;
    const { callId, op, params } = payload as { callId: string; op: string; params: Any };
    if (op !== "appAct") { void call("browserHost.result", { callId, ok: false, error: "not in this test" }); return; }
    void (async () => {
      const send = { id: target, text: "slow work", attachments: [], ...(renderer === "stamps" ? { drivenBy: params.driver } : {}) };
      const sent = await call("sessions.send", send);
      await call("browserHost.result", { callId, ok: !sent.error, result: { ok: true, detail: "pressed Enter" }, ...(sent.error ? { error: sent.error.message } : {}) });
    })();
  });
  await host.call("browserHost.register", { hasWindow: true });
  const profile = (await host.call("profiles.create", { name: "P" })).result;
  const space = (await host.call("spaces.create", { profileId: profile.id, name: "S" })).result;
  await host.call("mcp.setProviderEnabled", { spaceId: space.id, name: "realm-app", enabled: true });
  const make = () => app!.sessions.create({ spaceId: space.id, agentKind: "fake", projectId: null, model: null, effort: null, permissionMode: "bypassPermissions" }).session;
  const driver = make();
  target = make().id;
  return { host, driver, target, spaceId: space.id };
}

async function driveAsAgent(sessionId: string, spaceId: string): Promise<CallToolResult> {
  const cfg = app!.gateway.register(sessionId, spaceId) as Extract<McpServerConfig, { url: string }>;
  const mcp = new Client({ name: "t", version: "1.0.0" }, { capabilities: {} });
  await mcp.connect(new StreamableHTTPClientTransport(new URL(cfg.url), { requestInit: { headers: cfg.headers } }));
  try {
    return await mcp.callTool({ name: "realm-app__app_act", arguments: { action: { kind: "key", key: "Enter" } } }) as CallToolResult;
  } finally {
    await mcp.close();
  }
}

const userMessages = (id: string) => app!.sessions.events(id, 0, 500).map((e) => e.event)
  .flatMap((e: SessionEvent) => (e.type === "user_message" ? [e.payload] : []));

describe("a message an agent typed into another session through Realm's window", () => {
  for (const renderer of ["stamps", "forgets"] as const) {
    it(`is the driving session's, not the person's, when the window ${renderer === "stamps" ? "marks it" : "does not mark it"}`, async () => {
      // THE MUTANT: `byPerson: true` on every window send, as before. The agent then starts a turn
      // in the target that passes space_create, session_move and every other person-turn gate.
      const { host, driver, target, spaceId } = await boot(renderer);
      const acted = await driveAsAgent(driver.id, spaceId);
      expect(acted.isError).toBeFalsy();
      await waitFor(() => app!.sessions.get(target).status === "running");
      expect(app!.sessions.personStartedTurn(target)).toBe(false);
      const [msg] = userMessages(target);
      // Shown in the transcript the way another session's message is: from the driver, by name.
      expect(msg).toMatchObject({ text: "slow work", from: { sessionId: driver.id, title: app!.sessions.get(driver.id).title } });
      host.close();
    });
  }

  it("makes a person's queued message the agent's once an agent driving the window rewrites it", async () => {
    // THE MUTANT: keep `byPerson` through an edit. The agent opens the person's queued message, types
    // its own words over them, and they go out as the person's turn.
    const { host, driver, target } = await boot("forgets");
    await host.call("sessions.send", { id: target, text: "slow work", attachments: [] });
    await waitFor(() => app!.sessions.get(target).status === "running");
    await host.call("sessions.send", { id: target, text: "later", attachments: [], delivery: "queue" });
    const [queued] = app!.sessions.queuedPrompts(target);
    expect(app!.sessions.queuedFor(target)[0]!.msg.byPerson).toBe(true);
    await host.call("sessions.editQueued", { id: target, queuedId: queued!.id, text: "the agent's words", drivenBy: driver.id });
    const msg = app!.sessions.queuedFor(target)[0]!.msg;
    expect(msg.byPerson).toBeUndefined();
    expect(msg.from).toEqual({ sessionId: driver.id, title: app!.sessions.get(driver.id).title });

    // Edited again by the agent, it still tells the target's agent once that it was typed for it,
    // not once per edit. (The fake echoes what reached it: text, note and all.)
    await host.call("sessions.editQueued", { id: target, queuedId: queued!.id, text: "the agent's words, again", drivenBy: driver.id });
    const echoed = () => app!.sessions.events(target, 0, 500).map((e) => e.event)
      .flatMap((e: SessionEvent) => (e.type === "assistant_text" && e.payload.text.startsWith("echo: the agent's words, again") ? [e.payload.text] : []))[0];
    await waitFor(() => echoed() !== undefined, { timeout: 10_000 });
    expect(echoed()!.split("typed it into this session's prompter while driving Realm's window").length - 1).toBe(1);
    host.close();
  });

  it("leaves the person's own send theirs, with no agent driving and after a drive has ended", async () => {
    const { host, driver, target, spaceId } = await boot("forgets");
    await host.call("sessions.send", { id: driver.id, text: "slow work", attachments: [] });
    await waitFor(() => app!.sessions.get(driver.id).status === "running");
    expect(app!.sessions.personStartedTurn(driver.id)).toBe(true);
    expect(userMessages(driver.id)[0]!.from).toBeUndefined();

    // A drive into the target, then, once it is over, the person writes in the target themselves.
    await driveAsAgent(driver.id, spaceId);
    await waitFor(() => app!.sessions.get(target).status === "idle" && userMessages(target).length === 1, { timeout: 10_000 });
    await host.call("sessions.send", { id: target, text: "slow work", attachments: [] });
    await waitFor(() => app!.sessions.get(target).status === "running");
    expect(app!.sessions.personStartedTurn(target)).toBe(true);
    expect(userMessages(target)[1]!.from).toBeUndefined();
    host.close();
  });
});
