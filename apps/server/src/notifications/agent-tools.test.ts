import { beforeEach, describe, expect, it } from "vitest";
import { join } from "node:path";
import { tempDir } from "@realm/test-utils";
import { NOTIFICATIONS_DESKTOP_KEY, NOTIFICATIONS_DISABLED_KEY, type Notification, type Session } from "@realm/contracts";
import type { CallToolResult } from "@modelcontextprotocol/sdk/types.js";
import { openDatabase } from "../db/database";
import { NotificationsStore } from "../store/notifications";
import { SettingsStore } from "../store/settings";
import type { RpcServer } from "../rpc/server";
import type { WorkspaceToolGroup } from "../workspace/agent-tools";
import { NotificationsService } from "./service";
import { NOTIFY_LIMIT, NOTIFY_WINDOW_MS, createNotifyTools } from "./agent-tools";

/**
 * `notify_user` over the real `NotificationsService`, store and settings. The RPC server is a stand-in
 * that records broadcasts: the desktop posts a Mac notification only when its renderer hears one, so
 * nothing here can put a banner on a screen.
 *
 * The named mutants:
 *
 *   - the rate check dropped, or `>=` made `>`      → "refuses the sixth note in an hour, and sends again once the hour has passed"
 *   - the limit kept for every session together     → "limits each session on its own"
 *   - the category check dropped from `agentNote`   → "writes nothing when agent notes are off, and says so"
 *   - a note that was not shown counted anyway      → "writes nothing when agent notes are off, and says so"
 *   - the desktop switch not consulted              → "says no banner showed when notifications outside Realm are off"
 */

let store: NotificationsStore;
let settings: SettingsStore;
let broadcasts: { notification: Notification | null }[];
let tools: WorkspaceToolGroup;
let now: number;

const session = (extra: Partial<Session> = {}): Session => ({
  id: "01ARZ3NDEKTSV4RRFFQ69G5FAV", spaceId: "01BX5ZZKBKACTAV9WEVGEMMVRZ", projectId: null, agentKind: "fake",
  model: null, effort: null, fastMode: false, permissionMode: "default", environmentId: "01ARZ3NDEKTSV4RRFFQ69G5FA0", cwd: "/tmp",
  status: "running", providerSessionId: null, title: "Fix the login flow", lastEventSeq: 0, seenSeq: 0, terminalItemId: null,
  dispatchedBy: null, teammateId: null, teammateHome: false, activityAt: 0, host: "local", createdAt: 0, updatedAt: 0, ...extra,
});
const first = session();
const second = session({ id: "01ARZ3NDEKTSV4RRFFQ69G5FA2", title: "Release notes" });
const lead = session({ id: "01ARZ3NDEKTSV4RRFFQ69G5FA1", title: "Dark mode" });
const child = session({ id: "01ARZ3NDEKTSV4RRFFQ69G5FA3", title: "Toggle", dispatchedBy: { kind: "agent_run", sessionId: lead.id } });
const known = new Map([first, second, lead, child].map((s) => [s.id, s]));

const feed = () => store.list({ cursor: null, limit: 100 }).notifications;
const text = (r: CallToolResult) => (r.content[0] as { text: string }).text;
const send = (s: Session, message: string) => tools.handlers.notify_user!({ sessionId: s.id, spaceId: s.spaceId }, { message });

beforeEach(() => {
  const db = openDatabase(join(tempDir("realm-notify-tool-"), "realm.db"));
  store = new NotificationsStore(db);
  settings = new SettingsStore(db);
  broadcasts = [];
  const rpc = { broadcast: (_event: string, payload: unknown) => broadcasts.push(payload as { notification: Notification | null }) } as unknown as RpcServer;
  const sessions = { get: (id: string) => known.get(id) ?? null, listDispatchedBy: () => [] };
  const notifications = new NotificationsService({ store, settings, rpc, sessions });
  now = 1_000_000;
  tools = createNotifyTools({ notifications, sessions, settings, now: () => now });
});

describe("notify_user", () => {
  it("raises a notification from the calling session, which a click opens", async () => {
    const r = await send(first, "The build passed; the release is ready to check.");
    expect(r.isError).toBe(false);
    expect(text(r)).toMatch(/clicking it opens this session/);
    expect(feed()).toEqual([expect.objectContaining({
      category: "agent_note", sessionId: first.id, spaceId: first.spaceId,
      title: "Fix the login flow", body: "The build passed; the release is ready to check.",
    })]);
    // Surfaced, so the desktop gets it: a broadcast without the row posts nothing.
    expect(broadcasts.at(-1)?.notification?.category).toBe("agent_note");
  });

  it("names a sub-agent's note by its lead and then it", async () => {
    await send(child, "Done.");
    expect(feed()[0]!.title).toBe("Dark mode › Toggle");
  });

  it("refuses the sixth note in an hour, and sends again once the hour has passed", async () => {
    for (let i = 0; i < NOTIFY_LIMIT; i++) {
      expect((await send(first, `note ${i}`)).isError).toBe(false);
      now += 60_000;
    }
    const refused = await send(first, "one too many");
    expect(refused.isError).toBe(true);
    expect(text(refused)).toMatch(/5 notifications in the last hour/);
    expect(feed()).toHaveLength(NOTIFY_LIMIT);
    // The first note leaves the window an hour after it was sent.
    now = 1_000_000 + NOTIFY_WINDOW_MS;
    expect((await send(first, "later")).isError).toBe(false);
    expect(feed()).toHaveLength(NOTIFY_LIMIT + 1);
  });

  it("limits each session on its own", async () => {
    for (let i = 0; i < NOTIFY_LIMIT; i++) await send(first, `note ${i}`);
    expect((await send(second, "mine")).isError).toBe(false);
    expect(feed().filter((n) => n.sessionId === second.id).map((n) => n.body)).toEqual(["mine"]);
  });

  it("writes nothing when agent notes are off, and says so", async () => {
    settings.set(NOTIFICATIONS_DISABLED_KEY, ["agent_note"]);
    const r = await send(first, "hello");
    expect(text(r)).toMatch(/turned off/);
    expect(feed()).toEqual([]);
    expect(broadcasts).toEqual([]);
    // A note nobody saw does not count against the hour.
    settings.set(NOTIFICATIONS_DISABLED_KEY, []);
    for (let i = 0; i < NOTIFY_LIMIT; i++) expect((await send(first, `note ${i}`)).isError).toBe(false);
  });

  it("says no banner showed when notifications outside Realm are off", async () => {
    settings.set(NOTIFICATIONS_DESKTOP_KEY, false);
    const r = await send(first, "hello");
    expect(r.isError).toBe(false);
    expect(text(r)).toMatch(/no Mac notification showed/);
    expect(feed()).toHaveLength(1);
  });

  it("refuses an empty message", async () => {
    expect((await send(first, "  ")).isError).toBe(true);
    expect(feed()).toEqual([]);
  });
});
