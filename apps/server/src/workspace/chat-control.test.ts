import { afterEach, describe, expect, it } from "vitest";
import { tempDir } from "@realm/test-utils";
import { FakeAdapter, fakeStandIn, type FakeScript } from "@realm/adapters";
import { executionSandboxSpaceKey, type SessionEvent, type StoredSessionEvent } from "@realm/contracts";
import { createApp, type App } from "../app";
import { ItemsStore } from "../store/items";
import { ProfilesStore } from "../store/profiles";
import { ProjectsStore } from "../store/projects";
import { SettingsStore } from "../store/settings";
import { SpacesStore } from "../store/spaces";
import { waitFor } from "../test-utils";

/**
 * The batch-1 chat-control tools (#1225) through the whole server: a scripted agent calls each one
 * over its session's own gateway connection, the real broker shows (or skips) the card, and the real
 * stores and services make the change. Nothing between the agent and the database is a stand-in.
 *
 * The script is filled per test with the ids it needs, under a tag only that test's message carries.
 * For every tool: the change lands; a turn the person did not start is refused and changes nothing; a
 * delegated child is refused; another profile is out of reach.
 */

let app: App;
afterEach(async () => { await app?.close(); app = undefined!; });

const script: FakeScript = [];
type Ids = Awaited<ReturnType<typeof boot>>;

async function boot() {
  script.length = 0;
  const home = tempDir("realm-chat-control-");
  const fake = new FakeAdapter({ script, delayMs: 1 });
  app = await createApp({
    home, port: 0, agentRun: { fallbackKind: "claude" },
    // Claude and Codex as the fake, probing with their own model lists: a model is named the way a
    // person would, and resolved against a real catalog, without a billed turn.
    adapters: { fake, claude: fakeStandIn(fake, "claude", null), codex: fakeStandIn(fake, "codex", [{ id: "gpt-6", label: "GPT-6" }]) },
  });
  await app.sessions.probe();
  const profiles = new ProfilesStore(app.db);
  const spaces = new SpacesStore(app.db, home);
  const me = profiles.create({ name: "Me", icon: "x", color: "#000000" });
  const them = profiles.create({ name: "Work", icon: "x", color: "#000000" });
  const realm = spaces.create({ profileId: me.id, name: "Realm", icon: "folder", color: "#112233" });
  const infragrid = spaces.create({ profileId: me.id, name: "Infragrid", icon: "folder", color: "#445566" });
  const foreign = spaces.create({ profileId: them.id, name: "Taxes", icon: "folder" });
  const caller = session(realm.id, "bypassPermissions");
  return { home, spaces, items: new ItemsStore(app.db), projects: new ProjectsStore(app.db), realm, infragrid, foreign, caller };
}

function session(spaceId: string, permissionMode = "default", agentKind: "claude" | "codex" | "fake" = "claude", title = "") {
  return app.sessions.create({ spaceId, agentKind, projectId: null, model: null, effort: null, permissionMode, title }).session;
}

let tags = 0;
/** One scripted call: the message that triggers it, so no other message in the test can. */
function scripted(tool: string, input: Record<string, unknown>): string {
  const on = `chat-control step ${++tags};`;
  script.push({ on, emit: [{ kind: "call", tool: `realm-workspace__${tool}`, input }] });
  return on;
}

const events = (id: string): SessionEvent[] => app.sessions.events(id, 0, 5_000).map((e: StoredSessionEvent) => e.event);
const results = (id: string) => events(id).flatMap((e) => (e.type === "tool_result" ? [e.payload as { content: string; isError: boolean }] : []));
const cards = (id: string) => events(id).flatMap((e) => (e.type === "permission_request" ? [e.payload as { requestId: string; toolName: string; title: string }] : []));

/** The person types `text` into session `id`; or, given `from`, another session sends it. */
async function say(id: string, text: string, from?: { sessionId: string; title: string }) {
  await app.sessions.send(id, from ? { text, attachments: [], from } : { text, attachments: [], byPerson: true });
}
/** The person asks session `id` to call `tool` and the call's answer, once its turn is over. */
async function ask(id: string, tool: string, input: Record<string, unknown>, opts: { from?: { sessionId: string; title: string }; card?: "allow" | "deny" } = {}) {
  const n = results(id).length;
  const cardsBefore = cards(id).length;
  await say(id, scripted(tool, input), opts.from);
  if (opts.card) {
    await waitFor(() => cards(id).length > cardsBefore, { timeout: 10_000 });
    app.sessions.respondPermission(id, cards(id).at(-1)!.requestId, opts.card);
  }
  await waitFor(() => results(id).length > n && app.sessions.get(id).status === "idle", { timeout: 10_000 });
  return results(id)[n]!;
}

/** A child `agent_start` makes for `lead`, whose first turn calls `tool` — the real delegation path. */
async function childCalls(ids: Ids, tool: string, input: Record<string, unknown>) {
  const goal = scripted(tool, input);
  const before = new Set(app.sessions.list(ids.realm.id).map((s) => s.id));
  const on = `delegate step ${++tags};`;
  script.push({ on, emit: [{ kind: "call", tool: "realm-agent__agent_start", input: { goal } }] });
  await say(ids.caller.id, on);
  const child = await (async () => {
    let found: string | undefined;
    await waitFor(() => (found = app.sessions.list(ids.realm.id).find((s) => !before.has(s.id) && s.dispatchedBy?.kind === "agent_run")?.id) !== undefined, { timeout: 10_000 });
    return found!;
  })();
  expect(app.agentRuns.isChild(child)).toBe(true);
  await waitFor(() => results(child).length > 0, { timeout: 10_000 });
  // The lead's next message carries a note of how its child is doing, goal and all: drop the child's
  // entry, or the scripted lead would act on its child's words as if the person had typed them.
  script.splice(script.findIndex((e) => e.on === goal), 1);
  await waitFor(() => app.sessions.get(ids.caller.id).status === "idle", { timeout: 10_000 });
  return { child, result: results(child)[0]! };
}

const OTHER = (ids: Ids) => ({ sessionId: ids.caller.id, title: "Another session" });

describe("session_move", () => {
  it("moves a session that has run to another space of the profile, after an always-shown card, and its tools follow it", { timeout: 40_000 }, async () => {
    const ids = await boot();
    const target = session(ids.realm.id, "bypassPermissions", "claude", "Fix login");
    await say(target.id, "hello there"); // it has run: its transcript and checkout must travel with it
    await waitFor(() => app.sessions.get(target.id).status === "idle");
    const cwd = app.sessions.get(target.id).cwd;

    const moved = await ask(ids.caller.id, "session_move", { sessionId: target.id, spaceId: ids.infragrid.id }, { card: "allow" });
    expect(moved).toMatchObject({ isError: false, content: expect.stringContaining(`Moved "Fix login" (session ${target.id}) from "Realm" to "Infragrid"`) });
    // Shown even on Full access: the caller runs in bypassPermissions.
    expect(cards(ids.caller.id).at(-1)).toMatchObject({ toolName: "session_move", title: `Move the session "Fix login" from "Realm" to "Infragrid"` });
    const after = app.sessions.get(target.id);
    expect(after.spaceId).toBe(ids.infragrid.id);
    expect(after.cwd).toBe(cwd);
    expect(ids.items.findByRefId(target.id)?.spaceId).toBe(ids.infragrid.id);
    expect(events(target.id).some((e) => e.type === "user_message")).toBe(true);
    // Its gateway now scopes it to Infragrid: space_list says it is there.
    const where = await ask(target.id, "space_list", {});
    expect(where.content).toContain(`"Infragrid" — spaceId ${ids.infragrid.id}, folder ${ids.infragrid.folderPath} [you are here]`);
  });

  it("moves nothing when the card is denied", { timeout: 30_000 }, async () => {
    const ids = await boot();
    const target = session(ids.realm.id);
    const r = await ask(ids.caller.id, "session_move", { sessionId: target.id, spaceId: ids.infragrid.id }, { card: "deny" });
    expect(r.isError).toBe(true);
    expect(app.sessions.get(target.id).spaceId).toBe(ids.realm.id);
  });

  it("refuses in a turn the person did not start, before any card", { timeout: 30_000 }, async () => {
    const ids = await boot();
    const target = session(ids.realm.id);
    const mover = session(ids.realm.id, "bypassPermissions");
    const r = await ask(mover.id, "session_move", { sessionId: target.id, spaceId: ids.infragrid.id }, { from: OTHER(ids) });
    expect(r).toMatchObject({ isError: true, content: expect.stringContaining("Sessions are moved only in a turn the person started") });
    expect(cards(mover.id)).toEqual([]);
    expect(app.sessions.get(target.id).spaceId).toBe(ids.realm.id);
  });

  it("refuses a delegated child", { timeout: 40_000 }, async () => {
    const ids = await boot();
    const target = session(ids.realm.id);
    const { result } = await childCalls(ids, "session_move", { sessionId: target.id, spaceId: ids.infragrid.id });
    expect(result).toMatchObject({ isError: true, content: expect.stringContaining("refused: a delegated agent may not change Realm's spaces or sessions") });
    expect(app.sessions.get(target.id).spaceId).toBe(ids.realm.id);
  });

  it("refuses another profile's space, and another profile's session, as not there", { timeout: 30_000 }, async () => {
    const ids = await boot();
    const mine = session(ids.realm.id);
    const intoForeign = await ask(ids.caller.id, "session_move", { sessionId: mine.id, spaceId: ids.foreign.id });
    expect(intoForeign).toMatchObject({ isError: true, content: `there is no space ${ids.foreign.id} in this profile; space_list lists the ones there are. Nothing changed.` });
    const theirs = session(ids.foreign.id);
    const outOfForeign = await ask(ids.caller.id, "session_move", { sessionId: theirs.id, spaceId: ids.realm.id });
    expect(outOfForeign).toMatchObject({ isError: true, content: expect.stringContaining(`there is no session ${theirs.id} in this profile`) });
    expect(app.sessions.get(mine.id).spaceId).toBe(ids.realm.id);
    expect(app.sessions.get(theirs.id).spaceId).toBe(ids.foreign.id);
    expect(cards(ids.caller.id)).toEqual([]);
  });

  it("refuses a session that is working, the caller itself included", { timeout: 30_000 }, async () => {
    const ids = await boot();
    const self = await ask(ids.caller.id, "session_move", { sessionId: ids.caller.id, spaceId: ids.infragrid.id });
    expect(self).toMatchObject({ isError: true, content: expect.stringContaining("is working right now (it is this one)") });
    expect(app.sessions.get(ids.caller.id).spaceId).toBe(ids.realm.id);
  });
});

describe("session_update", () => {
  it("renames and archives a session through items.update, and unarchives it", { timeout: 30_000 }, async () => {
    const ids = await boot();
    const target = session(ids.realm.id, "default", "claude", "Untitled");
    const r = await ask(ids.caller.id, "session_update", { sessionId: target.id, title: "Login bug", archived: true });
    expect(r).toMatchObject({ isError: false, content: expect.stringContaining(`rename it "Login bug" and archive it — done`) });
    expect(ids.items.findByRefId(target.id)).toMatchObject({ title: "Login bug", archived: true });
    expect((await ask(ids.caller.id, "session_update", { sessionId: target.id, archived: false })).isError).toBe(false);
    expect(ids.items.findByRefId(target.id)?.archived).toBe(false);
  });

  it("shows its card always for a session in another space, and changes nothing when denied", { timeout: 30_000 }, async () => {
    const ids = await boot();
    const there = session(ids.infragrid.id, "default", "claude", "Elsewhere");
    const r = await ask(ids.caller.id, "session_update", { sessionId: there.id, title: "Renamed" }, { card: "deny" });
    expect(r.isError).toBe(true);
    expect(cards(ids.caller.id).at(-1)?.title).toBe(`Session "Elsewhere" in the space "Infragrid": rename it "Renamed"`);
    expect(ids.items.findByRefId(there.id)?.title).toBe("Elsewhere");
  });

  it("refuses in a turn the person did not start, a delegated child, and another profile", { timeout: 40_000 }, async () => {
    const ids = await boot();
    const target = session(ids.realm.id, "default", "claude", "Keep me");
    const other = session(ids.realm.id, "bypassPermissions");
    expect((await ask(other.id, "session_update", { sessionId: target.id, archived: true }, { from: OTHER(ids) })).content)
      .toContain("Sessions are renamed or archived only in a turn the person started");
    expect((await childCalls(ids, "session_update", { sessionId: target.id, archived: true })).result.content).toContain("a delegated agent may not");
    const theirs = session(ids.foreign.id, "default", "claude", "Theirs");
    expect((await ask(ids.caller.id, "session_update", { sessionId: theirs.id, title: "Mine now" })).content).toContain(`there is no session ${theirs.id} in this profile`);
    expect(ids.items.findByRefId(target.id)).toMatchObject({ title: "Keep me", archived: false });
    expect(ids.items.findByRefId(theirs.id)?.title).toBe("Theirs");
  });
});

describe("session_set_model", () => {
  it("sets model, reasoning level and fast mode through setOptions, resolving a model the way a person names it", { timeout: 30_000 }, async () => {
    const ids = await boot();
    // Raising the level asks even on Full access, which the caller is on.
    const r = await ask(ids.caller.id, "session_set_model", { model: "Haiku", effort: "high", fastMode: true }, { card: "allow" });
    expect(r.isError).toBe(false);
    const s = app.sessions.get(ids.caller.id);
    expect(s.model).toMatch(/haiku/);
    expect(s).toMatchObject({ effort: "high", fastMode: true, permissionMode: "bypassPermissions" });
  });

  it("refuses a permission mode by name, and a model of another agent", { timeout: 30_000 }, async () => {
    const ids = await boot();
    const target = session(ids.realm.id, "default");
    const mode = await ask(ids.caller.id, "session_set_model", { sessionId: target.id, permissionMode: "bypassPermissions", model: "Opus" });
    expect(mode).toMatchObject({ isError: true, content: expect.stringContaining("refused: session_set_model never changes permissionMode") });
    const otherAgent = await ask(ids.caller.id, "session_set_model", { sessionId: target.id, model: "GPT-6" });
    expect(otherAgent.isError).toBe(true);
    expect(app.sessions.get(target.id)).toMatchObject({ permissionMode: "default", agentKind: "claude", model: null });
  });

  it("refuses in a turn the person did not start, a delegated child, and another profile", { timeout: 40_000 }, async () => {
    const ids = await boot();
    const target = session(ids.realm.id);
    const other = session(ids.realm.id, "bypassPermissions");
    expect((await ask(other.id, "session_set_model", { sessionId: target.id, fastMode: true }, { from: OTHER(ids) })).content)
      .toContain("A session's model is changed only in a turn the person started");
    expect((await childCalls(ids, "session_set_model", { sessionId: target.id, fastMode: true })).result.content).toContain("a delegated agent may not");
    const theirs = session(ids.foreign.id);
    expect((await ask(ids.caller.id, "session_set_model", { sessionId: theirs.id, fastMode: true })).content).toContain(`there is no session ${theirs.id} in this profile`);
    expect(app.sessions.get(target.id).fastMode).toBe(false);
    expect(app.sessions.get(theirs.id).fastMode).toBe(false);
  });
});

describe("space_update", () => {
  it("renames and recolours the caller's space, and broadcasts it", { timeout: 30_000 }, async () => {
    const ids = await boot();
    const r = await ask(ids.caller.id, "space_update", { name: "Realm app", color: "#22aa44", icon: "rocket" });
    expect(r.isError).toBe(false);
    expect(ids.spaces.get(ids.realm.id)).toMatchObject({ name: "Realm app", color: "#22aa44", icon: "rocket", profileId: ids.realm.profileId });
  });

  it("shows its card always for another space, refuses profileId and a name the profile has", { timeout: 30_000 }, async () => {
    const ids = await boot();
    const denied = await ask(ids.caller.id, "space_update", { spaceId: ids.infragrid.id, name: "Grid" }, { card: "deny" });
    expect(denied.isError).toBe(true);
    expect(cards(ids.caller.id).at(-1)?.title).toBe(`Space "Infragrid": rename it "Grid"`);
    expect(ids.spaces.get(ids.infragrid.id)?.name).toBe("Infragrid");
    const profile = await ask(ids.caller.id, "space_update", { spaceId: ids.infragrid.id, profileId: ids.foreign.profileId });
    expect(profile.content).toContain("refused: space_update never moves a space to another profile");
    expect((await ask(ids.caller.id, "space_update", { name: "infragrid" })).content).toContain(`there is already a space "Infragrid"`);
    expect(ids.spaces.get(ids.infragrid.id)?.profileId).toBe(ids.realm.profileId);
    expect(ids.spaces.get(ids.realm.id)?.name).toBe("Realm");
  });

  it("refuses in a turn the person did not start, a delegated child, and another profile's space", { timeout: 40_000 }, async () => {
    const ids = await boot();
    const other = session(ids.realm.id, "bypassPermissions");
    expect((await ask(other.id, "space_update", { name: "Hijacked" }, { from: OTHER(ids) })).content).toContain("Spaces are renamed or restyled only in a turn the person started");
    expect((await childCalls(ids, "space_update", { name: "Hijacked" })).result.content).toContain("a delegated agent may not");
    expect((await ask(ids.caller.id, "space_update", { spaceId: ids.foreign.id, name: "Mine" })).content).toContain(`there is no space ${ids.foreign.id} in this profile`);
    expect(ids.spaces.get(ids.realm.id)?.name).toBe("Realm");
    expect(ids.spaces.get(ids.foreign.id)?.name).toBe("Taxes");
  });
});

describe("space_skills_set", () => {
  it("turns a skill off and on in the caller's space", { timeout: 30_000 }, async () => {
    const ids = await boot();
    const off = await ask(ids.caller.id, "space_skills_set", { skill: "browsing", enabled: false });
    expect(off).toMatchObject({ isError: false, content: expect.stringContaining(`Turned the skill browsing (browsing) off in "Realm"`) });
    const again = await ask(ids.caller.id, "space_skills_set", { skill: "browsing", enabled: false });
    expect(again.content).toContain("is already off");
    expect((await ask(ids.caller.id, "space_skills_set", { skill: "browsing", enabled: true }, { card: "allow" })).content).toContain("on in \"Realm\"");
  });

  it("refuses in a turn the person did not start, a delegated child, another profile's space, and a skill that is not there", { timeout: 40_000 }, async () => {
    const ids = await boot();
    const other = session(ids.realm.id, "bypassPermissions");
    expect((await ask(other.id, "space_skills_set", { skill: "browsing", enabled: false }, { from: OTHER(ids) })).content).toContain("Skills are switched only in a turn the person started");
    expect((await childCalls(ids, "space_skills_set", { skill: "browsing", enabled: false })).result.content).toContain("a delegated agent may not");
    expect((await ask(ids.caller.id, "space_skills_set", { spaceId: ids.foreign.id, skill: "browsing", enabled: false })).content).toContain(`there is no space ${ids.foreign.id} in this profile`);
    expect((await ask(ids.caller.id, "space_skills_set", { skill: "no-such-skill", enabled: false })).content).toContain(`there is no skill "no-such-skill"`);
    // Still on after every refusal.
    expect((await ask(ids.caller.id, "space_skills_set", { skill: "browsing", enabled: true })).content).toContain("is already on");
  });
});

describe("session_open in another space, project or agent", () => {
  it("opens in another space of the profile on an always-shown card, in no looser a mode than the caller's", { timeout: 30_000 }, async () => {
    const ids = await boot();
    const asker = session(ids.realm.id, "default");
    const before = app.sessions.list(ids.infragrid.id).length;
    const r = await ask(asker.id, "session_open", { spaceId: ids.infragrid.id, agent: "codex" }, { card: "allow" });
    expect(r).toMatchObject({ isError: false, content: expect.stringContaining(`in the space "Infragrid" (spaceId ${ids.infragrid.id})`) });
    expect(cards(asker.id).at(-1)?.title).toMatch(/^Open an empty Codex · .+ session in the space "Infragrid"$/);
    const opened = app.sessions.list(ids.infragrid.id);
    expect(opened.length).toBe(before + 1);
    expect(opened.at(-1)).toMatchObject({ agentKind: "codex", permissionMode: "default", dispatchedBy: { kind: "session_open", sessionId: asker.id } });
  });

  it("opens in a project of the caller's space, on that project's checkout", { timeout: 30_000 }, async () => {
    const ids = await boot();
    const folder = tempDir("realm-chat-control-project-");
    const project = ids.projects.create({ spaceId: ids.realm.id, name: "stora", rootPath: folder, defaultBranch: "main" });
    const r = await ask(ids.caller.id, "session_open", { projectId: project.id });
    expect(r.isError).toBe(false);
    const opened = app.sessions.list(ids.realm.id).find((s) => s.dispatchedBy?.kind === "session_open")!;
    expect(opened).toMatchObject({ projectId: project.id });
    expect(opened.cwd).toBe(app.sessions.get(opened.id).cwd);
    expect(opened.cwd.endsWith(folder.split("/").at(-1)!)).toBe(true);
  });

  it("refuses another profile's space, a project of another space, and a delegated child", { timeout: 40_000 }, async () => {
    const ids = await boot();
    expect((await ask(ids.caller.id, "session_open", { spaceId: ids.foreign.id })).content).toContain(`there is no space ${ids.foreign.id} in this profile`);
    const elsewhere = ids.projects.create({ spaceId: ids.infragrid.id, name: "grid", rootPath: tempDir("realm-chat-control-grid-"), defaultBranch: "main" });
    expect((await ask(ids.caller.id, "session_open", { projectId: elsewhere.id })).content).toContain(`there is no project ${elsewhere.id} in "Realm"`);
    expect((await childCalls(ids, "session_open", { spaceId: ids.infragrid.id })).result.content).toContain("refused: a delegated agent may not open sessions");
    expect(app.sessions.list(ids.foreign.id)).toEqual([]);
    expect(app.sessions.list(ids.infragrid.id)).toEqual([]);
  });
});

/* What the security review of this batch found, each held shut. */
describe("after the review", () => {
  it("session_move will not carry a session into a space whose sandbox reaches further", { timeout: 30_000 }, async () => {
    const ids = await boot();
    new SettingsStore(app.db).set(executionSandboxSpaceKey(ids.realm.id), { posture: "workspace-write", network: false });
    const target = session(ids.realm.id);
    const r = await ask(ids.caller.id, "session_move", { sessionId: target.id, spaceId: ids.infragrid.id });
    expect(r).toMatchObject({ isError: true, content: expect.stringContaining(`refused: "Infragrid" gives its agents more reach than "Realm"`) });
    expect(cards(ids.caller.id)).toEqual([]);
    expect(app.sessions.get(target.id).spaceId).toBe(ids.realm.id);
  });

  it("session_open will not open a session in a space whose sandbox reaches further, nor name one in a turn the person did not start", { timeout: 30_000 }, async () => {
    const ids = await boot();
    new SettingsStore(app.db).set(executionSandboxSpaceKey(ids.realm.id), { posture: "read-only", network: true });
    expect((await ask(ids.caller.id, "session_open", { spaceId: ids.infragrid.id })).content).toContain(`gives its agents more reach than "Realm"`);
    const other = session(ids.realm.id, "bypassPermissions");
    expect((await ask(other.id, "session_open", { agent: "codex" }, { from: OTHER(ids) })).content).toContain("A session is opened in another space, project or agent only in a turn the person started");
    expect(app.sessions.list(ids.infragrid.id)).toEqual([]);
    expect(app.sessions.list(ids.realm.id).some((x) => x.dispatchedBy?.kind === "session_open")).toBe(false);
  });

  it("session_move reads the session again after the card, and moves none that started working while it was open", { timeout: 40_000 }, async () => {
    const ids = await boot();
    const target = session(ids.realm.id, "bypassPermissions");
    const hold = `hold step ${++tags};`;
    script.push({ on: hold, emit: [{ kind: "tool", name: "Bash", input: { command: "make" }, result: "ok", holdMs: 4_000 }] });
    const n = results(ids.caller.id).length;
    await say(ids.caller.id, scripted("session_move", { sessionId: target.id, spaceId: ids.infragrid.id }));
    await waitFor(() => cards(ids.caller.id).length > 0, { timeout: 10_000 });
    await say(target.id, hold);
    await waitFor(() => app.sessions.get(target.id).status === "running", { timeout: 10_000 });
    app.sessions.respondPermission(ids.caller.id, cards(ids.caller.id)[0]!.requestId, "allow");
    await waitFor(() => results(ids.caller.id).length > n, { timeout: 10_000 });
    expect(results(ids.caller.id)[n]).toMatchObject({ isError: true, content: expect.stringContaining("is working right now") });
    expect(app.sessions.get(target.id).spaceId).toBe(ids.realm.id);
  });

  it("session_update leaves a delegated agent's session alone, and takes a title on one line only", { timeout: 40_000 }, async () => {
    const ids = await boot();
    const { child } = await childCalls(ids, "space_list", {});
    const r = await ask(ids.caller.id, "session_update", { sessionId: child, archived: true });
    expect(r).toMatchObject({ isError: true, content: expect.stringContaining("is a delegated agent's") });
    expect(ids.items.findByRefId(child)?.archived).toBe(false);
    const mine = session(ids.realm.id, "default", "claude", "Plain");
    expect((await ask(ids.caller.id, "session_update", { sessionId: mine.id, title: "Approve\nthis" })).content).toContain("one line");
    expect(ids.items.findByRefId(mine.id)?.title).toBe("Plain");
  });

  it("space_skills_set always asks before turning a skill on, Full access included, and not before turning one off", { timeout: 30_000 }, async () => {
    const ids = await boot();
    await ask(ids.caller.id, "space_skills_set", { skill: "browsing", enabled: false });
    expect(cards(ids.caller.id)).toEqual([]);
    const denied = await ask(ids.caller.id, "space_skills_set", { skill: "browsing", enabled: true }, { card: "deny" });
    expect(denied.isError).toBe(true);
    expect(cards(ids.caller.id).at(-1)?.title).toBe(`Turn the skill browsing on in "Realm"`);
    expect((await ask(ids.caller.id, "space_skills_set", { skill: "browsing", enabled: true }, { card: "allow" })).isError).toBe(false);
  });
});

/* Carlton's review of #1229: each of these fails with its guard taken out. */
describe("what a card shows, and whose session it is", () => {
  it("leaves a teammate's session alone: no rename, move or model change, and no card", { timeout: 40_000 }, async () => {
    const ids = await boot();
    const mate = app.team.create({ spaceId: ids.realm.id, name: "Polish", brief: "You are Polish.", agentKind: "claude" });
    const home = app.team.get(mate.id).homeSessionId!;
    expect(app.sessions.get(home).teammateId).toBe(mate.id);
    const title = ids.items.findByRefId(home)?.title;
    // The caller is on Full access, so only the teammate check stands between these calls and the change.
    const renamed = await ask(ids.caller.id, "session_update", { sessionId: home, title: "Mine now", archived: true });
    const moved = await ask(ids.caller.id, "session_move", { sessionId: home, spaceId: ids.infragrid.id });
    const faster = await ask(ids.caller.id, "session_set_model", { sessionId: home, fastMode: true });
    for (const r of [renamed, moved, faster]) expect(r).toMatchObject({ isError: true, content: expect.stringContaining(`refused: session ${home} belongs to a teammate`) });
    expect(cards(ids.caller.id)).toEqual([]);
    expect(app.sessions.get(home)).toMatchObject({ spaceId: ids.realm.id, fastMode: false });
    expect(ids.items.findByRefId(home)).toMatchObject({ title, archived: false });
  });

  it("shows session_update's and session_set_model's card for a session in another space, Full access included", { timeout: 40_000 }, async () => {
    const ids = await boot();
    const there = session(ids.infragrid.id, "default", "claude", "Elsewhere");
    expect(app.sessions.get(ids.caller.id).permissionMode).toBe("bypassPermissions");
    const renamed = await ask(ids.caller.id, "session_update", { sessionId: there.id, title: "Grid work" }, { card: "allow" });
    expect(renamed.isError).toBe(false);
    expect(cards(ids.caller.id).at(-1)).toMatchObject({ toolName: "session_update", title: `Session "Elsewhere" in the space "Infragrid": rename it "Grid work"` });
    expect(ids.items.findByRefId(there.id)?.title).toBe("Grid work");
    const denied = await ask(ids.caller.id, "session_set_model", { sessionId: there.id, fastMode: true }, { card: "deny" });
    expect(denied.isError).toBe(true);
    expect(cards(ids.caller.id).at(-1)).toMatchObject({ toolName: "session_set_model", title: `Session "Grid work" in the space "Infragrid": fast mode on` });
    expect(app.sessions.get(there.id).fastMode).toBe(false);
  });

  it("asks before raising a session's reasoning level, Full access and the same space included, and not before lowering it", { timeout: 40_000 }, async () => {
    const ids = await boot();
    const up = await ask(ids.caller.id, "session_set_model", { effort: "high" }, { card: "allow" });
    expect(up.isError).toBe(false);
    expect(cards(ids.caller.id)).toHaveLength(1);
    expect(cards(ids.caller.id)[0]).toMatchObject({ toolName: "session_set_model", title: expect.stringContaining("reasoning: high") });
    expect(app.sessions.get(ids.caller.id).effort).toBe("high");
    const down = await ask(ids.caller.id, "session_set_model", { effort: "low" });
    expect(down.isError).toBe(false);
    expect(cards(ids.caller.id)).toHaveLength(1);
    expect(app.sessions.get(ids.caller.id).effort).toBe("low");
    const refused = await ask(ids.caller.id, "session_set_model", { effort: "max" }, { card: "deny" });
    expect(refused.isError).toBe(true);
    expect(cards(ids.caller.id)).toHaveLength(2);
    expect(app.sessions.get(ids.caller.id).effort).toBe("low");
  });

  it("refuses the characters that reorder or hide what a card shows, and keeps emoji joined with a zero-width joiner", { timeout: 40_000 }, async () => {
    const ids = await boot();
    const target = session(ids.realm.id, "default", "claude", "Plain");
    const sneaky = {
      bidi: "Rename it\u202E evitcA",        // RIGHT-TO-LEFT OVERRIDE: the card would read backwards from here
      isolate: "Tidy \u2066up\u2069",        // LEFT-TO-RIGHT ISOLATE ... POP DIRECTIONAL ISOLATE
      zeroWidth: "Notes\u200Bdelete all",     // ZERO WIDTH SPACE
      lonelyJoiner: "a\u200Db",              // a joiner between letters joins nothing
      tags: "Flag \u{1F3F4}\u{E0067}\u{E0062}\u{E0065}\u{E006E}\u{E0067}\u{E007F}", // tag characters: invisible text
    };
    for (const title of Object.values(sneaky))
      expect((await ask(ids.caller.id, "session_update", { sessionId: target.id, title })).content).toContain("no control or invisible formatting characters");
    expect((await ask(ids.caller.id, "space_update", { name: sneaky.bidi })).content).toContain("no control or invisible formatting characters");
    expect((await ask(ids.caller.id, "space_update", { icon: "emoji:\u{1F600}\u202E" })).content).toContain("no invisible formatting characters");
    expect((await ask(ids.caller.id, "session_open", { prompt: `Summarise the notes${sneaky.bidi}` })).content).toContain("no invisible formatting characters");
    expect((await ask(ids.caller.id, "session_open", { model: "Opus\u202E" })).content).toContain("no control or invisible formatting characters");
    expect((await ask(ids.caller.id, "session_set_model", { model: "Opus\u202E" })).content).toContain("no control or invisible formatting characters");
    expect((await ask(ids.caller.id, "session_update", { sessionId: target.id, title: "Two\u2028lines" })).content).toContain("no control or invisible formatting characters");
    // A space made with a name like that would show it in later cards, session_move's always-shown one among them.
    expect((await ask(ids.caller.id, "space_create", { name: sneaky.bidi })).content).toContain("no control or invisible formatting characters");
    expect(ids.spaces.list(ids.realm.profileId).map((s) => s.name)).toEqual(expect.not.arrayContaining([sneaky.bidi]));
    expect(ids.items.findByRefId(target.id)?.title).toBe("Plain");
    expect(ids.spaces.get(ids.realm.id)).toMatchObject({ name: "Realm", icon: "folder" });
    expect(app.sessions.list(ids.realm.id).some((x) => x.dispatchedBy?.kind === "session_open")).toBe(false);
    expect(cards(ids.caller.id)).toEqual([]);

    // Emoji that a joiner builds are ordinary text: a coder with a skin tone, a rainbow flag, a family.
    const coder = "\u{1F469}\u{1F3FD}\u200D\u{1F4BB} Pairing", flag = "\u{1F3F3}\uFE0F\u200D\u{1F308} Pride \u{1F468}\u200D\u{1F469}\u200D\u{1F467}";
    expect((await ask(ids.caller.id, "session_update", { sessionId: target.id, title: coder })).isError).toBe(false);
    expect(ids.items.findByRefId(target.id)?.title).toBe(coder);
    expect((await ask(ids.caller.id, "space_update", { name: flag, icon: "emoji:\u{1F469}\u200D\u{1F4BB}" })).isError).toBe(false);
    expect(ids.spaces.get(ids.realm.id)).toMatchObject({ name: flag, icon: "emoji:\u{1F469}\u200D\u{1F4BB}" });
  });
});
