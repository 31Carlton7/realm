import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { join } from "node:path";
import { tempDir } from "@realm/test-utils";
import type { SessionEvent, WorktreeAck } from "@realm/contracts";
import type { CallToolResult } from "@modelcontextprotocol/sdk/types.js";
import { openDatabase, type Db } from "../db/database";
import { BrowserPermissionBroker } from "../browsers/permissions";
import { ProfilesStore } from "../store/profiles";
import { SpacesStore } from "../store/spaces";
import { EnvironmentsStore } from "../store/environments";
import { SessionsStore } from "../store/sessions";
import { PortAllocator } from "../workspace/ports";
import type { WorktreeService } from "../workspace/worktrees";
import type { WorkspaceToolGroup } from "../workspace/agent-tools";
import { EnvironmentService } from "./service";
import { createEnvironmentTools } from "./agent-tools";

/**
 * `environment_list`, `worktree_create`, `worktree_status` and `worktree_remove` over the real stores,
 * the real `EnvironmentService` and the real permission broker. Git is a stand-in that records what it
 * was asked and touches no disk: nothing here creates or removes a real worktree.
 *
 * The named mutants:
 *
 *   - the space check dropped                    → "reads another space's worktree as one that does not exist"
 *   - the in-use check dropped before the card   → "refuses a worktree a session still runs in, before any card"
 *   - the uncommitted-work check dropped         → "refuses uncommitted work unless forced"
 *   - the person's-turn check dropped            → "refuses in a turn the person did not start"
 *   - the card dropped                           → "asks before removing, unless the session is on Full access"
 *   - the card skipped on Full access when forcing → "asks even on Full access when forcing loses work"
 */

let db: Db;
let spaceId: string;
let otherSpaceId: string;
let envs: EnvironmentsStore;
let sessions: SessionsStore;
let tools: WorkspaceToolGroup;
let personTurn: boolean;
let mode: string;
let answer: "allow" | "deny";
let cards: { toolName: string; title: string }[];
let broadcasts: { event: string; spaceId: unknown }[];
let hazard: { dirtyFiles: number; unpushedCommits: number };
let removed: { path: string; acknowledge: WorktreeAck | null; deleteBranch: boolean | undefined }[];
let made: number;

/** Git's side of a worktree, recorded and never run. */
function fakeWorktrees(root: string): WorktreeService {
  return {
    create: async (input: { spaceId: string; title?: string | null }) => {
      made += 1;
      const slug = (input.title ?? "worktree").toLowerCase().replace(/[^a-z0-9]+/g, "-");
      return { path: join(root, "worktrees", input.spaceId, slug), branch: `realm/${slug}` };
    },
    discard: async () => {},
    hazard: async (input: { path: string; branch: string | null }) => ({ path: input.path, branch: input.branch, present: true, ...hazard }),
    mainRepo: async () => null,
    remove: async (input: { path: string; branch: string | null; acknowledge: WorktreeAck | null; deleteBranch?: boolean }) => {
      removed.push({ path: input.path, acknowledge: input.acknowledge, deleteBranch: input.deleteBranch });
      return { path: input.path, branch: input.branch, present: true, ...hazard };
    },
  } as unknown as WorktreeService;
}

beforeEach(() => {
  const home = tempDir("realm-env-tools-");
  db = openDatabase(join(home, "realm.db"));
  const profiles = new ProfilesStore(db);
  const spaces = new SpacesStore(db, home);
  const me = profiles.create({ name: "P", icon: "x", color: "#000" }).id;
  spaceId = spaces.create({ profileId: me, name: "Stora", icon: "folder" }).id;
  otherSpaceId = spaces.create({ profileId: me, name: "Versed", icon: "folder" }).id;
  envs = new EnvironmentsStore(db);
  sessions = new SessionsStore(db);
  personTurn = true;
  mode = "default";
  answer = "allow";
  cards = [];
  broadcasts = [];
  hazard = { dirtyFiles: 0, unpushedCommits: 0 };
  removed = [];
  made = 0;
  const broker: BrowserPermissionBroker = new BrowserPermissionBroker({
    permissionMode: () => mode,
    emit: (_id: string, ev: SessionEvent) => {
      if (ev.type !== "permission_request") return;
      const p = ev.payload as { requestId: string; toolName: string; title: string };
      cards.push({ toolName: p.toolName, title: p.title });
      queueMicrotask(() => broker.resolve(p.requestId, answer));
    },
  });
  const environments = new EnvironmentService({
    environments: envs, spaces, worktrees: fakeWorktrees(home), ports: new PortAllocator(db, { probe: async () => true }),
  });
  tools = createEnvironmentTools({
    environments, broker,
    rpc: { broadcast: (event: string, payload: unknown) => { broadcasts.push({ event, spaceId: (payload as { spaceId?: unknown }).spaceId }); } },
    sessions: { personStartedTurn: () => personTurn, turnHasFyis: () => false },
    turnOrigin: () => "a message from @polish",
  });
});

afterEach(() => { db.close(); });

const call = (tool: string, args: unknown, space = spaceId) => tools.handlers[tool]!({ sessionId: "sess-1", spaceId: space }, args);
const text = (r: CallToolResult) => (r.content[0] as { text: string }).text;
const worktree = async () => {
  await call("worktree_create", { title: "fix login" });
  return envs.list(spaceId).find((e) => e.kind === "worktree")!;
};

describe("environment_list and worktree_create", () => {
  it("makes a worktree in this space, says so, and lists it beside the primary checkout", async () => {
    const res = await call("worktree_create", { title: "fix login" });
    expect(res.isError).toBe(false);
    const env = envs.list(spaceId).find((e) => e.kind === "worktree")!;
    expect(env.branch).toBe("realm/fix-login");
    expect(text(res)).toContain(`environmentId ${env.id}`);
    expect(broadcasts).toEqual([{ event: "environments.changed", spaceId }]);
    const listed = text(await call("environment_list", {}));
    expect(listed).toContain(`worktree — environmentId ${env.id}, branch realm/fix-login, ${env.path}`);
    expect(listed).toContain("primary");
  });

  it("never branches off another space's checkout", async () => {
    const theirs = envs.ensurePrimary(otherSpaceId);
    const res = await call("worktree_create", { title: "x", from: theirs.id });
    expect(res.isError).toBe(true);
    expect(made).toBe(0);
    expect(envs.list(spaceId).some((e) => e.kind === "worktree")).toBe(false);
  });
});

describe("worktree_status and worktree_remove", () => {
  it("reads another space's worktree as one that does not exist", async () => {
    const env = await worktree();
    for (const [tool, args] of [["worktree_status", { environmentId: env.id }], ["worktree_remove", { environmentId: env.id, force: true }]] as const) {
      const res = await call(tool, args, otherSpaceId);
      expect(res.isError).toBe(true);
      expect(text(res)).toContain(`no environment ${env.id} in this space`);
    }
    expect(text(await call("environment_list", {}, otherSpaceId))).not.toContain(env.id);
    expect(cards).toEqual([]);
    expect(removed).toEqual([]);
    expect(envs.get(env.id)).not.toBeNull();
  });

  it("says what removing would lose", async () => {
    const env = await worktree();
    hazard = { dirtyFiles: 3, unpushedCommits: 2 };
    const res = await call("worktree_status", { environmentId: env.id });
    expect(res.isError).toBe(false);
    expect(text(res)).toContain("3 uncommitted files and 2 unpushed commits");
    expect(text(res)).toContain("removable");
  });

  it("removes a clean worktree after the card, with the plain refusing forms", async () => {
    const env = await worktree();
    const res = await call("worktree_remove", { environmentId: env.id });
    expect(res.isError).toBe(false);
    expect(cards).toEqual([{ toolName: "worktree_remove", title: `Remove the worktree realm/fix-login (${env.path})` }]);
    expect(removed).toEqual([{ path: env.path, acknowledge: null, deleteBranch: true }]);
    expect(envs.get(env.id)).toBeNull();
    expect(broadcasts.at(-1)).toEqual({ event: "environments.changed", spaceId });
  });

  it("refuses a worktree a session still runs in, before any card", async () => {
    const env = await worktree();
    sessions.create({ spaceId, projectId: null, agentKind: "fake", model: null, effort: null, permissionMode: "default", environmentId: env.id, title: "t" });
    const res = await call("worktree_remove", { environmentId: env.id, force: true });
    expect(res.isError).toBe(true);
    expect(text(res)).toContain("1 session still runs here");
    expect(cards).toEqual([]);
    expect(removed).toEqual([]);
    expect(envs.get(env.id)).not.toBeNull();
  });

  it("refuses the primary checkout and a folder Realm did not make", async () => {
    const primary = envs.ensurePrimary(spaceId);
    const checkout = envs.create({ spaceId, path: "/somewhere/else", kind: "checkout" });
    for (const env of [primary, checkout]) {
      const res = await call("worktree_remove", { environmentId: env.id, force: true });
      expect(res.isError).toBe(true);
      expect(envs.get(env.id)).not.toBeNull();
    }
    expect(cards).toEqual([]);
    expect(removed).toEqual([]);
  });

  it("refuses uncommitted work unless forced, and then acknowledges exactly what git reported", async () => {
    const env = await worktree();
    hazard = { dirtyFiles: 2, unpushedCommits: 1 };
    const refused = await call("worktree_remove", { environmentId: env.id });
    expect(refused.isError).toBe(true);
    expect(text(refused)).toContain("2 uncommitted files and 1 unpushed commit");
    expect(text(refused)).toContain("force");
    expect(cards).toEqual([]);
    expect(removed).toEqual([]);

    const forced = await call("worktree_remove", { environmentId: env.id, force: true });
    expect(forced.isError).toBe(false);
    expect(removed).toEqual([{ path: env.path, acknowledge: { dirtyFiles: 2, unpushedCommits: 1 }, deleteBranch: true }]);
  });

  it("keeps the branch when asked, so unpushed commits alone need no force", async () => {
    const env = await worktree();
    hazard = { dirtyFiles: 0, unpushedCommits: 4 };
    const res = await call("worktree_remove", { environmentId: env.id, deleteBranch: false });
    expect(res.isError).toBe(false);
    expect(removed).toEqual([{ path: env.path, acknowledge: null, deleteBranch: false }]);
  });

  it("refuses in a turn the person did not start, before any card", async () => {
    const env = await worktree();
    personTurn = false;
    const res = await call("worktree_remove", { environmentId: env.id });
    expect(res.isError).toBe(true);
    expect(text(res)).toContain("this turn was started by a message from @polish");
    expect(cards).toEqual([]);
    expect(removed).toEqual([]);
  });

  it("asks before removing, unless the session is on Full access, and removes nothing when told no", async () => {
    const env = await worktree();
    answer = "deny";
    const denied = await call("worktree_remove", { environmentId: env.id });
    expect(denied.isError).toBe(true);
    expect(text(denied)).toContain("the user denied this action");
    expect(removed).toEqual([]);
    expect(envs.get(env.id)).not.toBeNull();
    mode = "bypassPermissions";
    expect((await call("worktree_remove", { environmentId: env.id })).isError).toBe(false);
    expect(cards).toHaveLength(1);
    expect(removed).toHaveLength(1);
  });

  it("asks even on Full access when forcing loses work", async () => {
    const env = await worktree();
    hazard = { dirtyFiles: 1, unpushedCommits: 0 };
    mode = "bypassPermissions";
    answer = "deny";
    const res = await call("worktree_remove", { environmentId: env.id, force: true });
    expect(res.isError).toBe(true);
    expect(cards).toEqual([{ toolName: "worktree_remove", title: `Remove the worktree realm/fix-login (${env.path}), discarding 1 uncommitted file` }]);
    expect(removed).toEqual([]);
  });
});
