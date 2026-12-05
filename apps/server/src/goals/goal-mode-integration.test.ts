import { afterEach, describe, expect, it } from "vitest";
import WebSocket from "ws";
import { tempDir } from "@realm/test-utils";
import { FakeAdapter } from "@realm/adapters";
import { createApp, type App } from "../app";

/* Goal against the server's own Plan and Ask, through the RPC a desktop or a phone calls: the modes
   are one at a time whichever client moved them. */

let app: App;
afterEach(async () => { await app?.close(); });

async function boot() {
  const home = tempDir("realm-");
  // The goal's first turn waits on a card, so no continuation races the assertions.
  const fake = new FakeAdapter({ script: [{ on: "ship it", emit: [{ kind: "tool", name: "Bash", input: { command: "ls" }, needsPermission: true, result: "x" }] }] });
  app = await createApp({ home, port: 0, adapters: { fake } });
  const ws = await new Promise<WebSocket>((res, rej) => { const w = new WebSocket(`ws://127.0.0.1:${app.port}`); w.once("open", () => res(w)); w.once("error", rej); });
  const pending = new Map<string, (v: { result?: unknown; error?: { message: string } }) => void>();
  ws.on("message", (d) => { const m = JSON.parse(d.toString()); if ("id" in m) pending.get(m.id)?.(m); });
  let n = 0;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const call = (method: string, params: unknown) => new Promise<any>((res, rej) => {
    const id = String(++n);
    pending.set(id, (v) => (v.error ? rej(new Error(v.error.message)) : res(v.result)));
    ws.send(JSON.stringify({ id, method, params }));
  });
  const p = await call("profiles.create", { name: "W" });
  const sp = await call("spaces.create", { profileId: p.id, name: "S" });
  const { session } = await call("sessions.create", { spaceId: sp.id, agentKind: "fake" });
  return { call, id: session.id as string, close: () => ws.close() };
}

describe("Goal as one of the modes", () => {
  it("takes a session out of Plan when a goal starts", async () => {
    const { call, id, close } = await boot();
    await call("sessions.setOptions", { id, permissionMode: "plan" });
    await call("goals.start", { sessionId: id, objective: "ship it", tokenBudget: null });
    expect((await call("sessions.get", { id })).permissionMode).toBe("default");
    close();
  });

  it("drops an unfinished goal when Ask takes the session, and leaves it on a permission change", async () => {
    const { call, id, close } = await boot();
    await call("goals.start", { sessionId: id, objective: "ship it", tokenBudget: null });
    await call("sessions.setOptions", { id, permissionMode: "acceptEdits" });
    expect((await call("goals.get", { sessionId: id })).goal).toMatchObject({ status: "active" });
    await call("sessions.setOptions", { id, permissionMode: "ask" });
    expect((await call("goals.get", { sessionId: id })).goal).toBeNull();
    close();
  });
});
