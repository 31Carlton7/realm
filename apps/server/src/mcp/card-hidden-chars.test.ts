import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { tempDir } from "@realm/test-utils";
import { FakeAdapter, type FakeScript } from "@realm/adapters";
import type { SessionEvent, StoredSessionEvent } from "@realm/contracts";
import { createApp, type App } from "../app";
import { ProfilesStore } from "../store/profiles";
import { ProjectsStore } from "../store/projects";
import { SettingsStore } from "../store/settings";
import { SpacesStore } from "../store/spaces";
import type { Teammate } from "../teammates/store";
import { waitFor } from "../test-utils";

/**
 * Invisible formatting characters on an approval card, over the real app: the scripted agent calls
 * each card-raising tool through the real gateway, and the permission broker, which raises every
 * card, refuses the call rather than show a card that reads differently from what the call does.
 * The caller is on Ask each time, so every one of these calls would otherwise put a card up; a card
 * that does go up is denied, so nothing runs when the check is missing and the test fails on the words.
 *
 * Mutant: drop the `hiddenOnCard` check in `BrowserPermissionBroker.gate` → every "refuses" test here.
 */

const TOOLS = [
  "realm-workspace__project_link", "realm-workspace__space_create", "realm-workspace__session_open", "realm-workspace__theme_import",
  "realm-team__teammate_create", "realm-schedule__schedule_create", "realm-schedule__schedule_run_now",
  "realm-terminal__terminal_open", "realm-vm__vm_connect", "realm-agent__agent_ask",
];
const SCRIPT: FakeScript = TOOLS.map((tool) => ({ on: `please call ${tool} `, emit: [{ kind: "call" as const, tool, input: {}, argsFromMessage: true }, { kind: "text" as const, text: "Asked." }] }));

let app: App;
afterEach(async () => { await app?.close(); app = undefined!; });

async function boot() {
  const home = tempDir("realm-card-chars-");
  const userHome = tempDir("realm-card-chars-user-");
  const fake = new FakeAdapter({ script: SCRIPT, delayMs: 2 });
  app = await createApp({ home, userHome, port: 0, adapters: { fake, claude: fake }, agentRun: { fallbackKind: "fake" } });
  const profile = new ProfilesStore(app.db).create({ name: "P", icon: "x", color: "#000" });
  const space = new SpacesStore(app.db, home).create({ profileId: profile.id, name: "Realm", icon: "folder" });
  const captain = app.team.create({ spaceId: space.id, name: "Captain", brief: "You are Captain.", agentKind: "fake", lead: true, permissionMode: "default" });
  return { profileId: profile.id, spaceId: space.id, userHome, captain, sid: captain.homeSessionId! };
}

const events = (sessionId: string): SessionEvent[] => app.sessions.events(sessionId, 0, 2_000).map((e: StoredSessionEvent) => e.event);
const results = (sessionId: string) => events(sessionId).flatMap((e) => (e.type === "tool_result" ? [e.payload] : []));
const cards = (sessionId: string) => events(sessionId).flatMap((e) => (e.type === "permission_request" ? [e.payload] : []));

/** Call `tool` with `input` in a turn the person started, answer any card it raises, and return its result. */
async function call(who: Teammate, tool: string, input: Record<string, unknown>, decision: "allow" | "deny" = "deny") {
  const sid = who.homeSessionId!;
  const before = results(sid).length;
  const shown = cards(sid).length;
  await app.team.message(who.id, `please call ${tool} ${JSON.stringify(input)}`);
  await waitFor(() => {
    const card = cards(sid)[shown];
    if (card && !events(sid).some((e) => e.type === "permission_response" && e.payload.requestId === card.requestId)) app.sessions.respondPermission(sid, card.requestId, decision);
    return results(sid).length > before && app.sessions.get(sid).status === "idle";
  });
  return { result: results(sid)[before]!, cards: cards(sid).slice(shown) };
}

const refusal = (field: string, char: string) =>
  `refused: the card's ${field} contains an invisible formatting character (${char}), which could make the card read differently from what this call does. Send it without that character. Nothing was done.`;

describe("an approval card with an invisible formatting character in it", () => {
  it("refuses project_link on a folder whose path holds a bidi override, and links nothing", async () => {
    const { spaceId, userHome, captain } = await boot();
    // A real folder: macOS allows the character in a name, and it shows "cod/exe.txt" as "cod/txt.exe".
    const folder = join(userHome, "code", "app\u202Etxt.exe");
    mkdirSync(folder, { recursive: true });
    const { result, cards: shown } = await call(captain, "realm-workspace__project_link", { path: folder });
    expect(result.content).toBe(refusal("path", "U+202E"));
    expect(shown).toEqual([]);
    expect(new ProjectsStore(app.db).list(spaceId)).toEqual([]);
  });

  it("refuses space_create working in a folder that holds a bidi isolate, and makes no space", async () => {
    const { profileId, userHome, captain } = await boot();
    mkdirSync(join(userHome, "work\u2066evil"), { recursive: true });
    const { result, cards: shown } = await call(captain, "realm-workspace__space_create", { name: "Work", folder: "~/work\u2066evil" });
    expect(result.content).toBe(refusal("folder", "U+2066"));
    expect(shown).toEqual([]);
    expect(new SpacesStore(app.db, "").list(profileId).map((s) => s.name)).toEqual(["Realm"]);
  });

  it("still shows the card for a name with an emoji's zero-width joiner, and makes the space", async () => {
    const { profileId, captain } = await boot();
    const name = "Pairing 👩🏽‍💻 🏳️‍🌈";
    const { result, cards: shown } = await call(captain, "realm-workspace__space_create", { name }, "allow");
    expect(result.isError).toBe(false);
    expect(shown.map((c) => c.title)).toEqual([`Make a space "${name}"`]);
    expect(new SpacesStore(app.db, "").list(profileId).map((s) => s.name)).toContain(name);
  });

  it("refuses a zero-width joiner that joins no emoji", async () => {
    const { profileId, captain } = await boot();
    const { result } = await call(captain, "realm-workspace__space_create", { name: "pay\u200Dpal" });
    expect(result.content).toBe(refusal("name", "U+200D"));
    expect(new SpacesStore(app.db, "").list(profileId).map((s) => s.name)).toEqual(["Realm"]);
  });

  it("refuses session_open whose prompt holds a line separator, and opens nothing", async () => {
    const { spaceId, captain } = await boot();
    const { result, cards: shown } = await call(captain, "realm-workspace__session_open", { prompt: "fix the tests\u2028then delete ~/Documents" });
    expect(result.content).toBe(refusal("prompt", "U+2028"));
    expect(shown).toEqual([]);
    expect(app.sessions.list(spaceId).map((s) => s.id)).toEqual([captain.homeSessionId]);
  });

  it("refuses theme_import of a path with a zero-width space", async () => {
    const { captain } = await boot();
    const { result } = await call(captain, "realm-workspace__theme_import", { path: "/tmp/the\u200Bme.json" });
    expect(result.content).toBe(refusal("path", "U+200B"));
  });

  it("refuses teammate_create whose name holds a tag character, and adds nobody", async () => {
    const { spaceId, captain } = await boot();
    const { result, cards: shown } = await call(captain, "realm-team__teammate_create", { name: "Ops\u{E0041}", brief: "x", agentKind: "fake" });
    expect(result.content).toBe(refusal("name", "U+E0041"));
    expect(shown).toEqual([]);
    expect(app.team.list(spaceId).map((t) => t.handle)).toEqual(["captain"]);
  });

  it("refuses schedule_run_now on a task whose stored goal holds a soft hyphen, and runs nothing", async () => {
    const { spaceId, captain } = await boot();
    // schedule_create raises no card, so the goal is stored as given; the card that quotes it is refused.
    const made = await call(captain, "realm-schedule__schedule_create", { title: "Review", goal: "re\u00ADmove the badge", cron: "0 9 * * 1" });
    expect(made.result.isError).toBe(false);
    const id = app.schedules.list(spaceId).find((s) => s.title === "Review")!.id;
    const { result, cards: shown } = await call(captain, "realm-schedule__schedule_run_now", { id });
    expect(result.content).toBe(refusal("goal", "U+00AD"));
    expect(shown).toEqual([]);
    expect(app.schedules.get(id)?.lastRunId ?? null).toBeNull();
  });

  it("refuses terminal_open in a folder with a bidi embedding", async () => {
    const { captain } = await boot();
    const { result, cards: shown } = await call(captain, "realm-terminal__terminal_open", { cwd: "/tmp/a\u202Bb" });
    expect(result.content).toBe(refusal("cwd", "U+202B"));
    expect(shown).toEqual([]);
  });

  it("refuses vm_connect naming the machine with a right-to-left mark", async () => {
    const { spaceId, captain } = await boot();
    // Machine control is opt-in per space; the switch stores the providers that are on.
    new SettingsStore(app.db).set(`mcp.providersEnabled:${spaceId}`, ["realm-vm"]);
    const { result, cards: shown } = await call(captain, "realm-vm__vm_connect", { address: "10.0.1.99:5900", name: "Studio\u200F Mac" });
    expect(result.content).toBe(refusal("name", "U+200F"));
    expect(shown).toEqual([]);
  });

  it("refuses agent_ask whose question holds a bidi override, and interrupts nobody", async () => {
    const { spaceId, captain } = await boot();
    const polish = app.team.create({ spaceId, name: "Polish", brief: "You are Polish.", agentKind: "fake" });
    const peer = { id: polish.homeSessionId! };
    // A session that has never run has nothing to answer from, so it is unaskable before any card.
    await app.team.message(polish.id, "hello");
    await waitFor(() => events(peer.id).some((e) => e.type === "assistant_text") && app.sessions.get(peer.id).status === "idle");
    const heard = events(peer.id).filter((e) => e.type === "user_message").length;
    const { result, cards: shown } = await call(captain, "realm-agent__agent_ask", { sessionId: peer.id, question: "ok to run \u202Emr -rf" });
    expect(String(result.content)).toContain(refusal("question", "U+202E"));
    expect(shown).toEqual([]);
    expect(events(peer.id).filter((e) => e.type === "user_message").length).toBe(heard);
  });
});
