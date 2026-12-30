import { describe, expect, it, beforeEach } from "vitest";
import { join } from "node:path";
import { newId, type Environment, type WorktreeAck } from "@realm/contracts";
import { tempDir } from "@realm/test-utils";
import { openDatabase } from "../db/database";
import { ProfilesStore } from "../store/profiles";
import { SpacesStore } from "../store/spaces";
import { EnvironmentsStore } from "../store/environments";
import { SessionsStore } from "../store/sessions";
import { CheckpointsStore } from "../store/checkpoints";
import { RpcError } from "../store/rows";
import { PortAllocator } from "../workspace/ports";
import { checkpointRef, type CheckpointGit } from "../workspace/checkpoints";
import type { WorktreeService } from "../workspace/worktrees";
import { CheckpointService } from "../checkpoints/service";
import { EnvironmentService } from "./service";

/**
 * A refused worktree removal keeps the worktree, so it must keep the worktree's checkpoints too.
 *
 * No real git here: removal is a fake that refuses or succeeds on demand, and checkpoint refs live in
 * a Set that only the primary checkout can reach, the way a shared ref store does.
 */

let envs: EnvironmentsStore; let sessions: SessionsStore; let checkpoints: CheckpointsStore;
let svc: EnvironmentService; let spaceId: string; let primaryPath: string;
let refs: Set<string>; let removeError: Error | null; let hazards: string[];

const standInGit = {
  async listRefs(cwd: string, environmentId: string) {
    return cwd === primaryPath ? [...refs].filter((r) => r.includes(`/${environmentId}/`)) : [];
  },
  async deleteRefs(cwd: string, doomed: string[]) {
    if (cwd === primaryPath) for (const r of doomed) refs.delete(r);
  },
} as unknown as CheckpointGit;

const fakeWorktrees = {
  async remove() {
    if (removeError) throw removeError;
    return { present: false, dirtyFiles: 0, unpushedCommits: 0 };
  },
} as unknown as WorktreeService;

beforeEach(() => {
  const home = tempDir("realm-rmckpt-");
  const db = openDatabase(join(home, "realm.db"));
  const p = new ProfilesStore(db).create({ name: "P", icon: "x", color: "#000" });
  const spaces = new SpacesStore(db, home);
  envs = new EnvironmentsStore(db);
  sessions = new SessionsStore(db);
  checkpoints = new CheckpointsStore(db);
  const space = spaces.create({ profileId: p.id, name: "Work", icon: "folder" });
  spaceId = space.id; primaryPath = envs.ensurePrimary(spaceId).path;
  refs = new Set(); removeError = null; hazards = [];
  svc = new EnvironmentService({
    environments: envs, spaces, worktrees: fakeWorktrees,
    ports: new PortAllocator(db, { probe: async () => true }),
    checkpoints: new CheckpointService({ checkpoints, environments: envs, sessions, git: standInGit }),
    notifications: { worktreeHazard: (n) => hazards.push(n.environmentId) },
  });
});

/** A worktree row with two checkpoints, each with its ref in the shared store. Its directory is never
 *  made: the stand-in git answers only for the primary checkout either way. */
function worktreeWithCheckpoints(name = "wt"): { env: Environment; taken: string[] } {
  const env = envs.create({ spaceId, path: join(primaryPath, "..", name), kind: "worktree", branch: `realm/${name}` });
  const taken = [0, 1].map(() => {
    const id = newId(); const ref = checkpointRef(env.id, id);
    refs.add(ref);
    checkpoints.create({ id, environmentId: env.id, sessionId: null, kind: "turn", label: "t", ref,
      state: { commitSha: "c", worktreeTree: "w", indexTree: "i", headSha: null, headRef: null } });
    return ref;
  });
  return { env, taken };
}

function expectKept(env: Environment, taken: string[]) {
  expect([...refs].sort()).toEqual([...taken].sort());
  expect(checkpoints.refs(env.id).sort()).toEqual([...taken].sort());
  expect(envs.get(env.id)).not.toBeNull();
}

const ack: WorktreeAck = { dirtyFiles: 1, unpushedCommits: 0 };

describe("removeWorktree keeps checkpoints when the removal is refused", () => {
  it("unsafe tree with no acknowledgement", async () => {
    const { env, taken } = worktreeWithCheckpoints();
    removeError = new RpcError("WORKTREE_UNSAFE", "1 uncommitted file");
    await expect(svc.removeWorktree(env.id, null)).rejects.toMatchObject({ code: "WORKTREE_UNSAFE" });
    expectKept(env, taken);
    expect(hazards).toEqual([]);
  });

  it("unsafe tree with a stale acknowledgement", async () => {
    const { env, taken } = worktreeWithCheckpoints();
    removeError = new RpcError("WORKTREE_UNSAFE", "3 uncommitted files");
    await expect(svc.removeWorktree(env.id, ack)).rejects.toMatchObject({ code: "WORKTREE_UNSAFE" });
    expectKept(env, taken);
    expect(hazards).toEqual([env.id]);
  });

  it("git fails to remove it", async () => {
    const { env, taken } = worktreeWithCheckpoints();
    removeError = new RpcError("WORKTREE_REMOVE_FAILED", "fatal: cannot remove");
    await expect(svc.removeWorktree(env.id, ack)).rejects.toMatchObject({ code: "WORKTREE_REMOVE_FAILED" });
    expectKept(env, taken);
  });

  it("a session still runs in it", async () => {
    const { env, taken } = worktreeWithCheckpoints();
    sessions.create({ spaceId, projectId: null, agentKind: "claude", model: null, effort: null, permissionMode: "default", environmentId: env.id, title: "s" });
    await expect(svc.removeWorktree(env.id, null)).rejects.toMatchObject({ code: "ENVIRONMENT_IN_USE" });
    expectKept(env, taken);
  });
});

describe("removeWorktree forgets checkpoints once the worktree is gone", () => {
  it("deletes the refs from the primary checkout's store and drops the rows", async () => {
    const { env } = worktreeWithCheckpoints();
    const other = worktreeWithCheckpoints("other");
    await svc.removeWorktree(env.id, null);
    expect([...refs].sort()).toEqual([...other.taken].sort());
    expect(checkpoints.refs(env.id)).toEqual([]);
    expect(envs.get(env.id)).toBeNull();
  });
});
