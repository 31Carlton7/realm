import type { Environment, WorktreeAck, WorktreeStatus } from "@realm/contracts";
import type { EnvironmentsStore } from "../store/environments";
import type { SpacesStore } from "../store/spaces";
import { NotFoundError, RpcError } from "../store/rows";
import type { PortAllocator } from "../workspace/ports";
import type { WorktreeService, WorktreeStart } from "../workspace/worktrees";
import type { CheckpointService } from "../checkpoints/service";

/**
 * The environment lifecycle (Plan 7 W2): making a worktree, pricing its removal, and removing it.
 *
 * The one structural decision worth stating: there is no `environments.create`. A row that merely
 * *claims* `kind: "worktree"` while pointing at a directory Realm never made would make
 * `git worktree remove --force` reachable for the user's own repository — so the only path to a
 * `worktree` row is `createWorktree`, which does `git worktree add` and the insert together and
 * unwinds the directory if the insert fails. A half-made environment cannot exist.
 */
export class EnvironmentService {
  constructor(private d: { environments: EnvironmentsStore; spaces: SpacesStore; worktrees: WorktreeService; ports: PortAllocator; checkpoints?: CheckpointService;
    /** Plan 12 W5: the feed's worktree_hazard hook, called when a removal is REFUSED on a stale
     *  acknowledgement (the tree moved under an open confirmation). Optional — a harness without the
     *  notifications feed behaves exactly as before. */
    notifications?: { worktreeHazard(input: { spaceId: string | null; environmentId: string; title: string; body: string }): void };
  }) {}

  list(spaceId: string): Environment[] { return this.d.environments.list(spaceId); }
  get(id: string): Environment {
    const e = this.d.environments.get(id); if (!e) throw new NotFoundError("environment", id);
    return e;
  }

  /** The environment `createWorktree` branches off: the caller's, or the space's own checkout. */
  private source(spaceId: string, from: string | null): Environment {
    if (!from) return this.d.environments.ensurePrimary(spaceId);
    const env = this.get(from);
    if (env.spaceId !== spaceId) throw new RpcError("ENVIRONMENT_WRONG_SPACE", "that environment belongs to another space");
    return env;
  }

  /** The branches a new worktree in this space can start from — its primary checkout's, or `from`'s —
   *  most recently committed first, and the one checked out there. Null for a plain folder. */
  async branches(spaceId: string, from: string | null = null): Promise<{ branches: string[]; current: string | null } | null> {
    if (!this.d.spaces.get(spaceId)) throw new NotFoundError("space", spaceId);
    return this.d.worktrees.branches(this.source(spaceId, from).path);
  }

  /** Where a sub-agent's worktree in this space should start (`WorktreeService.startPoint`). A worktree
   *  a person makes starts where `createWorktree` is told to, or at the source's HEAD. */
  async startPoint(input: { spaceId: string; base: string | null }): Promise<WorktreeStart | null> {
    return this.d.worktrees.startPoint(this.source(input.spaceId, null).path, input.base);
  }

  async createWorktree(input: { spaceId: string; title: string | null; from: string | null; base?: string | null }): Promise<Environment> {
    if (!this.d.spaces.get(input.spaceId)) throw new NotFoundError("space", input.spaceId);
    const src = this.source(input.spaceId, input.from);
    const { path, branch } = await this.d.worktrees.create({ spaceId: input.spaceId, sourcePath: src.path, title: input.title, base: input.base ?? null });
    let env: Environment;
    try {
      env = this.d.environments.create({ spaceId: input.spaceId, path, kind: "worktree", branch });
    } catch (e) {
      // The directory exists and the row does not: leaving it would be an unreachable worktree that
      // only `git worktree list` remembers. Take it back off disk before reporting the failure.
      await this.d.worktrees.discard(src.path, path, branch);
      throw e;
    }
    // A worktree with no port block is the collision this workstream exists to prevent, so the block
    // is claimed at creation rather than at first spawn. Exhaustion leaves it null; see PortAllocator.
    await this.d.ports.ensureBlock(env.id);
    return this.get(env.id);
  }

  /** Why removal is refused, or null when it is allowed. Shared by `worktreeStatus` (which reports
   *  it) and `removeWorktree` (which throws it) so the two can never disagree. */
  blocker(env: Environment): RpcError | null {
    if (env.kind === "primary") return new RpcError("ENVIRONMENT_PRIMARY", "a space's primary checkout cannot be removed");
    if (env.kind !== "worktree") return new RpcError("ENVIRONMENT_NOT_WORKTREE", "Realm did not create this checkout, so it will not remove it");
    const n = this.d.environments.sessionCount(env.id);
    if (n > 0) return new RpcError("ENVIRONMENT_IN_USE", n === 1 ? "1 session still runs here" : `${n} sessions still run here`);
    return null;
  }

  async worktreeStatus(id: string): Promise<WorktreeStatus> {
    const env = this.get(id);
    const blocked = this.blocker(env);
    // Only ask git about worktrees. A `primary`/`checkout` row is someone else's working copy and a
    // dirty-file count for it would read as an invitation to clear it.
    const hazard = env.kind === "worktree"
      ? await this.d.worktrees.hazard({ path: env.path, branch: env.branch, fallbackRepo: this.fallbackRepo(env) })
      : { present: true, dirtyFiles: 0, unpushedCommits: 0 };
    return {
      environmentId: env.id, path: env.path, branch: env.branch,
      present: hazard.present, dirtyFiles: hazard.dirtyFiles, unpushedCommits: hazard.unpushedCommits,
      removable: blocked === null, blockedBy: blocked?.code ?? null,
    };
  }

  /** `deleteBranch: false` takes the directory and keeps the branch, with every commit on it. */
  async removeWorktree(id: string, acknowledge: WorktreeAck | null, opts: { deleteBranch?: boolean } = {}): Promise<void> {
    const env = this.get(id);
    const blocked = this.blocker(env);
    if (blocked) throw blocked;
    const fallbackRepo = this.fallbackRepo(env);
    // Resolved while the directory still exists. Once it is gone only the space's primary is left to
    // ask, and a worktree made `from` another checkout keeps its checkpoint refs in that checkout.
    const repo = await this.d.worktrees.mainRepo(env.path, fallbackRepo) ?? fallbackRepo;
    try {
      await this.d.worktrees.remove({ path: env.path, branch: env.branch, fallbackRepo, acknowledge, deleteBranch: opts.deleteBranch ?? true });
    } catch (e) {
      // Only a PRESENT-but-stale acknowledgement is a hazard event: the user said yes to numbers the
      // tree has since moved past. A null acknowledge on a risky tree is the normal ask-first flow.
      if (acknowledge && e instanceof RpcError && e.code === "WORKTREE_UNSAFE") {
        this.d.notifications?.worktreeHazard({ spaceId: env.spaceId, environmentId: env.id,
          title: "Worktree removal refused", body: e.message });
      }
      throw e;
    }
    // Checkpoint refs live in the owning repository's ref store (refs under `refs/` are shared across a
    // repository's worktrees), so removing the worktree does not remove them. Left behind they would
    // pin every object this environment ever captured, in the user's own repository, forever. They go
    // only once git has removed the worktree — a refused removal keeps the worktree, so it keeps its
    // checkpoints too.
    await this.d.checkpoints?.forgetEnvironment(id, repo);
    // Only after git succeeded: a row deleted first would strand the directory with nothing pointing
    // at it. `delete` re-checks primary/in-use, which is fine — it has been true throughout.
    this.d.environments.delete(id);
  }

  /** Where to run git when the worktree's own directory is gone: the space's primary checkout, which
   *  is what it was branched from and where its branch ref still lives. */
  private fallbackRepo(env: Environment): string {
    return this.d.environments.ensurePrimary(env.spaceId).path;
  }
}
