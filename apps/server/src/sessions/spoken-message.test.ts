import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { tempDir } from "@realm/test-utils";
import { FakeAdapter } from "@realm/adapters";
import { MID_TURN_MODE_KEY, type SessionEventPayload } from "@realm/contracts";
import { createApp, type App } from "../app";
import { connect } from "../ctl/client";
import { waitFor } from "../test-utils";
import { SPOKEN_NOTE } from "./service";

/** A message said in voice mode, over RPC. The scripted agent echoes what it was handed. */

let app: App | null = null;
afterEach(async () => { await app?.close(); app = null; });

async function boot() {
  const home = tempDir("realm-spoken-");
  const agent = new FakeAdapter({ script: [{ on: "hold", emit: [{ kind: "tool", name: "Bash", input: { command: "ls" }, needsPermission: true, result: "x" }] }] });
  const server = app = await createApp({ home, port: 0, token: "app-token", adapters: { fake: agent } });
  writeFileSync(join(home, "daemon.json"), JSON.stringify({ port: server.port, token: "app-token" }));
  const c = await connect({ kind: "home", home });
  const profile = await c.call<{ id: string }>("profiles.create", { name: "W" });
  const space = await c.call<{ id: string }>("spaces.create", { profileId: profile.id, name: "S" });
  const { session } = await c.call<{ session: { id: string } }>("sessions.create", { spaceId: space.id, agentKind: "fake" });
  const events = () => server.sessions.events(session.id, 0, 1000).map((e) => e.event);
  const said = () => events().flatMap((e) => (e.type === "user_message" ? [e.payload as SessionEventPayload<"user_message">] : []));
  const heardByAgent = () => events().flatMap((e) => (e.type === "assistant_text" ? [e.payload.text] : []));
  return { c, id: session.id, events, said, heardByAgent };
}

/** Starts a turn that waits on its permission card, and returns what answers it. */
async function holdTurn({ c, id, events }: Awaited<ReturnType<typeof boot>>) {
  await c.call("settings.set", { key: MID_TURN_MODE_KEY, value: "queue" });
  await c.call("sessions.send", { id, text: "hold" });
  await waitFor(() => events().some((e) => e.type === "permission_request"));
  const { requestId } = events().find((e) => e.type === "permission_request")!.payload as { requestId: string };
  return () => c.call("sessions.respondPermission", { id, requestId, decision: "allow" });
}

describe("a spoken message", () => {
  it("is marked in the transcript, and the agent alone is told its reply will be heard", async () => {
    const { c, id, said, heardByAgent } = await boot();
    await c.call("sessions.send", { id, text: "what changed today", spoken: true });
    await waitFor(() => heardByAgent().length === 1);
    expect(heardByAgent()[0]).toBe(`echo: what changed today${SPOKEN_NOTE}`);
    expect(said()).toEqual([expect.objectContaining({ text: "what changed today", spoken: true })]);
    c.close();
  });

  it("leaves a typed message exactly as it was", async () => {
    const { c, id, said, heardByAgent } = await boot();
    await c.call("sessions.send", { id, text: "typed" });
    await waitFor(() => heardByAgent().length === 1);
    expect(heardByAgent()[0]).toBe("echo: typed");
    expect(said()[0]).not.toHaveProperty("spoken");
    c.close();
  });

  it("keeps its mark when it waits behind a running turn", async () => {
    const held = await boot();
    const release = await holdTurn(held);
    await held.c.call("sessions.send", { id: held.id, text: "and then this", spoken: true });
    await release();
    await waitFor(() => held.heardByAgent().includes(`echo: and then this${SPOKEN_NOTE}`));
    expect(held.said().at(-1)).toMatchObject({ text: "and then this", spoken: true });
    held.c.close();
  });

  it("stops being one when it is edited in the queue, since the words are typed then", async () => {
    const held = await boot();
    const release = await holdTurn(held);
    await held.c.call("sessions.send", { id: held.id, text: "ship the bill", spoken: true });
    const { queued } = await held.c.call<{ queued: { id: string }[] }>("sessions.queued", { id: held.id });
    await held.c.call("sessions.editQueued", { id: held.id, queuedId: queued[0]!.id, text: "ship the build" });
    await release();
    await waitFor(() => held.heardByAgent().includes("echo: ship the build"));
    expect(held.said().at(-1)).not.toHaveProperty("spoken");
    held.c.close();
  });
});
