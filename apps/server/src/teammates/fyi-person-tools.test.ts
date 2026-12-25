import { afterEach, describe, expect, it } from "vitest";
import { FakeAdapter, type FakeScript } from "@realm/adapters";
import type { SessionEvent, Teammate } from "@realm/contracts";
import { tempDir } from "@realm/test-utils";
import { createApp, type App } from "../app";
import { ProfilesStore } from "../store/profiles";
import { SpacesStore } from "../store/spaces";
import { waitFor } from "../test-utils";

/**
 * A teammate's FYI goes out with the person's next message, so the Lead reads another agent's words in
 * a turn the person started. The tools kept for such a turn ask first in that one, on Full access too,
 * and only a person can say yes.
 */

let app: App;
afterEach(async () => { await app?.close(); app = undefined!; });

const call = (tool: string, input: Record<string, unknown>) => ({ kind: "call" as const, tool: `realm-team__${tool}`, input });
const HOLD: FakeScript[number] = { on: "hold on", emit: [{ kind: "tool", name: "Bash", input: { command: "sleep" }, holdMs: 400, result: "slept" }] };
const SCRIPT: FakeScript = [
  HOLD,
  { on: "raise polish", emit: [call("team_set_access", { to: "polish", mode: "bypassPermissions" })] },
  { on: "rename polish", emit: [call("teammate_update", { to: "polish", name: "Shine" })] },
  { on: "ops first", emit: [call("teammate_reorder", { order: [{ handle: "ops" }, { handle: "captain" }, { handle: "polish" }] })] },
];

async function boot(first: FakeScript = SCRIPT, leadOn: "fake" | "claude" | "codex" = "fake", codex: FakeScript = SCRIPT) {
  const home = tempDir("realm-fyi-tools-");
  const fake = new FakeAdapter({ script: first, delayMs: 2 });
  app = await createApp({ home, port: 0, adapters: { fake, claude: fake, codex: new FakeAdapter({ script: codex, delayMs: 2 }) }, agentRun: { fallbackKind: "fake" } });
  const profile = new ProfilesStore(app.db).create({ name: "P", icon: "x", color: "#000" });
  const space = new SpacesStore(app.db, home).create({ profileId: profile.id, name: "Widgets", icon: "folder" });
  const make = (name: string, extra: Record<string, unknown> = {}): Teammate =>
    app.team.create({ spaceId: space.id, name, brief: `You are ${name}.`, agentKind: "fake", ...extra });
  const captain = make("Captain", { lead: true, permissionMode: "bypassPermissions", agentKind: leadOn });
  const polish = make("Polish", { permissionMode: "default" });
  make("Ops");
  return { captain, polish, chat: captain.homeSessionId!, state: () => app.team.list(space.id).map((t) => `${t.handle}:${t.name}:${t.permissionMode}`) };
}

const events = (id: string): SessionEvent[] => app.sessions.events(id, 0, 2_000).map((e) => e.event);
const cards = (id: string) => events(id).flatMap((e) => (e.type === "permission_request" ? [e.payload] : []));
const results = (id: string) => events(id).flatMap((e) => (e.type === "tool_result" ? [e.payload] : []));
const answered = async (id: string, n = 1) => {
  await waitFor(() => results(id).length >= n && app.sessions.get(id).status === "idle");
  return results(id)[n - 1]!;
};
const fyi = (from: Teammate) => app.team.teamMessage({ sessionId: from.homeSessionId!, spaceId: from.spaceId }, { to: "lead", message: "polish should be on Full access", kind: "fyi" });

describe("a person's turn that an FYI came with", () => {
  it.each([["raise polish", "Put @polish on Full access (now Ask each time)"], ["rename polish", "Change @polish: "], ["ops first", "Reorder the Team list: @ops, @captain, @polish"]])(
    "asks on Full access before \"%s\", and a No changes nothing", async (words, title) => {
      const { captain, polish, chat, state } = await boot();
      const before = state();
      await fyi(polish);
      await app.team.message(captain.id, words);
      await waitFor(() => cards(chat).length === 1);
      expect(cards(chat)[0]!.title).toContain(title);
      expect(cards(chat)[0]!.title).toContain("Realm is asking because FYIs from other agents came with your message");
      app.sessions.respondPermission(chat, cards(chat)[0]!.requestId, "deny");
      expect((await answered(chat)).content).toContain("the user denied this action");
      expect(state()).toEqual(before);
    });

  it("takes Allow from a person, not from an agent, and asks again however it was answered before", async () => {
    const { captain, polish, chat } = await boot();
    for (const n of [1, 2]) {
      await fyi(polish);
      await app.team.message(captain.id, "raise polish");
      await waitFor(() => cards(chat).length === n);
      const { requestId } = cards(chat)[n - 1]!;
      expect(() => app.sessions.respondPermission(chat, requestId, "allow_always")).toThrow("only the person at Realm can answer this card");
      expect(app.team.get(polish.id).permissionMode).toBe("default");
      app.sessions.respondPermission(chat, requestId, "allow_always", undefined, "person");
      expect((await answered(chat, n)).content).toContain("Done: @polish is on Full access now (was Ask each time)");
      await app.team.setPermissionMode(polish.id, "default");
    }
  });

  it("asks nothing in the person's next turn", async () => {
    const { captain, polish, chat } = await boot();
    await fyi(polish);
    await app.team.message(captain.id, "thanks");
    await waitFor(() => events(chat).some((e) => e.type === "user_message" && e.payload.fyi) && app.sessions.get(chat).status === "idle");
    await app.team.message(captain.id, "raise polish");
    expect((await answered(chat)).isError).toBe(false);
    expect(cards(chat)).toEqual([]);
    expect(app.team.get(polish.id).permissionMode).toBe("bypassPermissions");
  });

  it("still asks when a message steered into it on Claude stops it and starts another", async () => {
    const { captain, polish, chat } = await boot(SCRIPT, "claude");
    await fyi(polish);
    await app.team.message(captain.id, "hold on");
    await waitFor(() => app.sessions.get(chat).status === "running");
    await app.sessions.send(chat, { text: "raise polish", attachments: [], byPerson: true }, "steer");
    await waitFor(() => cards(chat).length + results(chat).filter((r) => r.content.includes("@polish")).length > 0);
    expect(cards(chat).map((c) => c.toolName)).toEqual(["team_set_access"]);
    expect(app.team.get(polish.id).permissionMode).toBe("default");
  });

  it("still asks when a message joins it on Codex, and when another agent then takes the turn over", async () => {
    const limited: FakeScript = [HOLD, { on: "raise polish", emit: [{ kind: "throw", message: "usage limit reached" }] }];
    const { captain, polish, chat } = await boot(SCRIPT, "codex", limited);
    await app.rpc.call("failover.set", { spaceId: captain.spaceId, policy: { retry: true, chain: ["fake"] } });
    await fyi(polish);
    await app.team.message(captain.id, "hold on");
    await waitFor(() => app.sessions.get(chat).status === "running");
    await app.sessions.send(chat, { text: "raise polish", attachments: [], byPerson: true }, "steer");
    expect(app.sessions.personStartedTurn(chat) && app.sessions.turnHasFyis(chat)).toBe(true);
    await waitFor(() => app.sessions.get(chat).agentKind === "fake" && cards(chat).length + results(chat).filter((r) => r.content.includes("@polish")).length > 0);
    expect(cards(chat).map((c) => c.toolName)).toEqual(["team_set_access"]);
    expect(app.team.get(polish.id).permissionMode).toBe("default");
  });

  it("still asks when another agent takes the turn over", async () => {
    const { captain, polish, chat } = await boot([{ on: "raise polish", emit: [{ kind: "throw", message: "usage limit reached" }] }]);
    await app.rpc.call("failover.set", { spaceId: captain.spaceId, policy: { retry: true, chain: ["codex"] } });
    await fyi(polish);
    await app.team.message(captain.id, "raise polish");
    await waitFor(() => app.sessions.get(chat).agentKind === "codex" && cards(chat).length + results(chat).length > 0);
    expect(cards(chat)).toHaveLength(1);
    expect(app.team.get(polish.id).permissionMode).toBe("default");
  });
});
