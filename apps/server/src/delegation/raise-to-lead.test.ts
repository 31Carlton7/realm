import { afterEach, describe, expect, it } from "vitest";
import WebSocket from "ws";
import { tempDir } from "@realm/test-utils";
import { FakeAdapter, type FakeScript } from "@realm/adapters";
import { createApp, type App } from "../app";
import { ProfilesStore } from "../store/profiles";
import { SpacesStore } from "../store/spaces";
import { waitFor } from "../test-utils";

/**
 * A person gives a sub-agent its lead's access (`delegation.raiseToLead`), driven through the REAL
 * app (`createApp` + FakeAdapter) and its real socket, the way the window calls it. The mutants this
 * suite exists to kill:
 *
 *   - the raise not answering the card it was pressed on → the child stays blocked
 *   - an agent driving the window may raise its siblings  → "an agent-driven act is refused"
 *   - a child raised past its lead, by this or by the chip → "never above the lead"
 */

let app: App;
let ws: WebSocket | null = null;
afterEach(async () => { ws?.close(); ws = null; await app?.close(); });

/** A child that asks before each of two commands, then reports. */
const ASKING: FakeScript = [{ on: "You are a delegated agent.", emit: [
  { kind: "tool", name: "Bash", input: { command: "pnpm test" }, needsPermission: true, result: "ok" },
  { kind: "tool", name: "Bash", input: { command: "pnpm lint" }, needsPermission: true, result: "ok" },
  { kind: "text", text: "FINAL: checked" },
] }];

async function boot(leadMode: string) {
  const home = tempDir("realm-raise-");
  const fake = new FakeAdapter({ script: ASKING, delayMs: 5 });
  app = await createApp({
    home, port: 0, adapters: { fake, claude: fake },
    browserAgent: { fallbackKind: "fake", timeouts: { baseMs: 5000, perActMs: 0, pollMs: 20 } },
    agentRun: { timeouts: { baseMs: 30_000, perTurnMs: 0, pollMs: 20 } },
  });
  const profile = new ProfilesStore(app.db).create({ name: "P", icon: "x", color: "#000" });
  const space = new SpacesStore(app.db, home).create({ profileId: profile.id, name: "S", icon: "folder" });
  const lead = app.sessions.create({ spaceId: space.id, agentKind: "fake", projectId: null, model: null, effort: null, permissionMode: leadMode });
  return { spaceId: space.id, leadId: lead.session.id };
}

/** Start a child in Ask each time (the root cause in #1412: a lead passed `default`), waiting on its first card. */
async function askingChild(spaceId: string, leadId: string, goal: string): Promise<{ id: string; requestId: string }> {
  const before = new Set(app.sessions.list(spaceId).map((s) => s.id));
  await app.agentRuns.start({ sessionId: leadId, spaceId }, { goal, constraints: { permissionMode: "default" } });
  const child = app.sessions.list(spaceId).find((s) => !before.has(s.id))!;
  expect(child.permissionMode).toBe("default");
  await waitFor(() => app.sessions.get(child.id).status === "waiting_permission");
  const [requestId] = app.sessions.openPermissionRequestIds(child.id);
  return { id: child.id, requestId: requestId! };
}

type Reply = { ok: boolean; result?: { raised: { id: string; permissionMode: string }[] }; error?: { code: string; message: string } };
let n = 0;
/** One call as Realm's window makes it: over the socket, so the server sees a client. */
async function call(method: string, params: unknown): Promise<Reply> {
  ws ??= await new Promise<WebSocket>((res, rej) => { const w = new WebSocket(`ws://127.0.0.1:${app.port}`); w.once("open", () => res(w)); w.once("error", rej); });
  const socket = ws;
  const id = `c${++n}`;
  return new Promise((res) => {
    const on = (d: WebSocket.RawData) => {
      const m = JSON.parse(d.toString()) as { id?: string };
      if (m.id === id) { socket.off("message", on); res(m as Reply); }
    };
    socket.on("message", on);
    socket.send(JSON.stringify({ id, method, params }));
  });
}

describe("giving a sub-agent its lead's access", () => {
  it("raises a child in Ask each time to its Full access lead's mode, and the card it was pressed on is answered", async () => {
    const { spaceId, leadId } = await boot("bypassPermissions");
    const child = await askingChild(spaceId, leadId, "check the repo");

    const reply = await call("delegation.raiseToLead", { ids: [child.id], to: "bypassPermissions", allow: { sessionId: child.id, requestId: child.requestId } });
    expect(reply.error).toBeUndefined();
    expect(reply.result!.raised).toEqual([{ id: child.id, permissionMode: "bypassPermissions" }]);
    expect(app.sessions.get(child.id).permissionMode).toBe("bypassPermissions");

    // The card resolves, and the next command is never asked: the child runs to its report.
    const answer = app.sessions.events(child.id, 0, 500).map((e) => e.event)
      .find((e) => e.type === "permission_response" && e.payload.requestId === child.requestId);
    expect(answer?.type === "permission_response" && answer.payload.decision).toBe("allow");
    await waitFor(() => app.sessions.events(child.id, 0, 500).some((e) => e.event.type === "assistant_text" && JSON.stringify(e.event.payload).includes("FINAL: checked")), { timeout: 10_000 });
    expect(app.sessions.openPermissionRequestIds(child.id)).toEqual([]);
    const asked = app.sessions.events(child.id, 0, 500).filter((e) => e.event.type === "permission_request");
    expect(asked).toHaveLength(1);
  }, 20_000);

  it("raises every sub-agent of the lead at once, answering each one's open card Full access would not have asked", async () => {
    const { spaceId, leadId } = await boot("bypassPermissions");
    const a = await askingChild(spaceId, leadId, "first look");
    const b = await askingChild(spaceId, leadId, "second look");

    const reply = await call("delegation.raiseToLead", { ids: [a.id, b.id], to: "bypassPermissions", allow: { sessionId: a.id, requestId: a.requestId } });
    expect(reply.result!.raised.map((r) => r.id).sort()).toEqual([a.id, b.id].sort());
    for (const c of [a, b]) {
      expect(app.sessions.get(c.id).permissionMode).toBe("bypassPermissions");
      await waitFor(() => app.sessions.openPermissionRequestIds(c.id).length === 0 && app.sessions.get(c.id).status !== "waiting_permission", { timeout: 10_000 });
    }
  }, 20_000);

  it("refuses an agent driving the window, and changes nothing", async () => {
    const { spaceId, leadId } = await boot("bypassPermissions");
    const child = await askingChild(spaceId, leadId, "check the repo");
    // `drivenBy` is what the window's lease stamps on a call an agent's act made (`appDriver`).
    const reply = await call("delegation.raiseToLead", { ids: [child.id], to: "bypassPermissions", allow: { sessionId: child.id, requestId: child.requestId }, drivenBy: leadId });
    expect(reply.error?.code).toBe("FORBIDDEN");
    expect(app.sessions.get(child.id).permissionMode).toBe("default");
    expect(app.sessions.openPermissionRequestIds(child.id)).toEqual([child.requestId]);
    await app.sessions.interrupt(leadId);
  }, 20_000);

  it("never raises a child above its lead: the raise stops at the lead's mode, and a chip asking for more is refused", async () => {
    const { spaceId, leadId } = await boot("acceptEdits");
    const child = await askingChild(spaceId, leadId, "check the repo");

    const above = await call("sessions.setOptions", { id: child.id, permissionMode: "bypassPermissions" });
    expect(above.error?.code).toBe("FORBIDDEN");
    expect(app.sessions.get(child.id).permissionMode).toBe("default");

    // A window still showing an older, higher lead mode grants nothing: the click said Full access.
    const stale = await call("delegation.raiseToLead", { ids: [child.id], to: "bypassPermissions" });
    expect(stale.error?.code).toBe("CONFLICT");
    expect(app.sessions.get(child.id).permissionMode).toBe("default");

    const reply = await call("delegation.raiseToLead", { ids: [child.id], to: "acceptEdits" });
    expect(reply.result!.raised).toEqual([{ id: child.id, permissionMode: "acceptEdits" }]);
    expect(app.sessions.get(child.id).permissionMode).toBe("acceptEdits");
    // Edits mode asks before a command, so nobody pressed Allow and the card stays up for the person.
    expect(app.sessions.openPermissionRequestIds(child.id)).toEqual([child.requestId]);

    // Up to the lead is the person's to give; the chip may set it, and lower it again.
    expect((await call("sessions.setOptions", { id: child.id, permissionMode: "default" })).error).toBeUndefined();
    expect((await call("sessions.setOptions", { id: child.id, permissionMode: "acceptEdits" })).error).toBeUndefined();
    await app.sessions.interrupt(leadId);
  }, 20_000);

  it("answers the card it was pressed on even where the lead's mode would still have asked it", async () => {
    // Under an Edits lead nothing sweeps the open cards, so only the press itself can answer this one.
    const { spaceId, leadId } = await boot("acceptEdits");
    const child = await askingChild(spaceId, leadId, "check the repo");
    const reply = await call("delegation.raiseToLead", { ids: [child.id], to: "acceptEdits", allow: { sessionId: child.id, requestId: child.requestId } });
    expect(reply.result!.raised).toEqual([{ id: child.id, permissionMode: "acceptEdits" }]);
    await waitFor(() => !app.sessions.openPermissionRequestIds(child.id).includes(child.requestId));
    await app.sessions.interrupt(leadId);
  }, 20_000);

  it("refuses a session nobody delegated, and raises none of the others named with it", async () => {
    const { spaceId, leadId } = await boot("bypassPermissions");
    const child = await askingChild(spaceId, leadId, "check the repo");
    const reply = await call("delegation.raiseToLead", { ids: [child.id, leadId], to: "bypassPermissions" });
    expect(reply.error?.code).toBe("NOT_A_SUBAGENT");
    expect(app.sessions.get(child.id).permissionMode).toBe("default");
    expect(app.sessions.openPermissionRequestIds(child.id)).toEqual([child.requestId]);
    await app.sessions.interrupt(leadId);
  }, 20_000);
});
