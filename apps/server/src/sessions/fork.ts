import { existsSync } from "node:fs";
import { PLAN_PERMISSION_MODE, carriedTranscript, fenceAgentOutput, type AgentKind, type Checkpoint, type Environment, type Session } from "@realm/contracts";
import type { AdapterRegistry } from "@realm/adapters";
import type { CheckpointsStore } from "../store/checkpoints";
import type { EnvironmentsStore } from "../store/environments";
import type { SessionsStore, SessionEventsStore } from "../store/sessions";
import type { SettingsStore } from "../store/settings";
import type { EnvironmentService } from "../environments/service";
import type { WorktreeService } from "../workspace/worktrees";
import type { CheckpointGit } from "../workspace/checkpoints";
import type { RpcServer } from "../rpc/server";
import type { CreateSessionInput, SendMessage } from "./service";
import { TITLE_MAX } from "./service";
import { NotFoundError, RpcError } from "../store/rows";

/**
 * The cap on ancestor transcript carried into a fork, in characters (~6k tokens). Truncation keeps
 * the TAIL — the turns nearest the checkpoint are the context the fork is forking from — and the
 * carried text SAYS it was truncated and to what, because a silently shortened memory is the failure
 * mode this whole feature exists to be honest about.
 */
export const FORK_CONTEXT_MAX = 24_000;

/** The settings key holding one forked session's carried context, read on every adapter start. */
export const forkContextKey = (sessionId: string): string => `fork.context:${sessionId}`;

/**
 * The fenced summary-of-ancestor a forked session starts with.
 *
 * Plain speech turns only (user/assistant text — tool chatter is bulk, not context), fenced with a
 * backtick run longer than any in the content so transcript text can never break out of the block.
 * The header states the one hard truth of this feature: the provider conversation is not rewound INTO
 * this new session, so it is a workspace fork with context carried as text — the same sentence the UI
 * shows.
 *
 * That sentence used to rest on `AGENT_CONVERSATION_REWIND` being false for every adapter, and that
 * footing is gone: Claude has a truncating resume now, and `checkpoints.restore` uses it. The sentence
 * survives because it was always about THIS operation. A truncating resume forks the chain of the
 * session it NAMES, and a fork makes a new Realm session with no provider session id at all — so
 * carrying the ancestor's conversation across would mean a second Realm session resuming the ancestor's
 * provider session, leaving two transcripts pointed at one chain lineage with no account of what either
 * of them subsequently means. That is a feature to design, not a line to change, and until it exists
 * "could not be rewound" is what is true of a fork.
 */
export function buildForkContext(input: {
  ancestorTitle: string; checkpointLabel: string;
  turns: { role: "user" | "assistant"; text: string }[];
  max?: number;
}): string {
  const max = input.max ?? FORK_CONTEXT_MAX;
  const { body, truncated, fence } = carriedTranscript(input.turns, max);
  const carried = input.turns.length === 0
    ? "The ancestor had no conversation before that checkpoint, so no transcript is carried."
    : `The ancestor transcript up to that checkpoint is carried below as plain text${truncated
      ? ` — truncated to its newest ${max.toLocaleString("en-US")} characters; earlier turns are omitted`
      : ""}.`;
  return [
    "# Forked session",
    `This session was forked from "${input.ancestorTitle}" at the checkpoint "${input.checkpointLabel}". ` +
    "The fork restored the WORKSPACE: this checkout is a new worktree matching that checkpoint's files. " +
    "The provider conversation could not be rewound, so this is a fresh conversation. " + carried,
    ...(input.turns.length === 0 ? [] : [`${fence}transcript\n${body}\n${fence}`]),
  ].join("\n\n");
}

/**
 * The context a side chat starts with: the source's conversation so far, fenced as in a fork. A side
 * chat shares the source's checkout, so unlike a fork's this says the files are the source's own,
 * live, and that it starts in Plan so as not to change them under the source.
 */
export function buildSideChatContext(input: {
  sourceTitle: string; turns: { role: "user" | "assistant"; text: string }[]; max?: number;
}): string {
  const max = input.max ?? FORK_CONTEXT_MAX;
  const { body, truncated, fence } = carriedTranscript(input.turns, max);
  const carried = input.turns.length === 0
    ? "That session has no conversation yet, so no transcript is carried."
    : `Its transcript so far is carried below as plain text${truncated
      ? ` — truncated to its newest ${max.toLocaleString("en-US")} characters; earlier turns are omitted`
      : ""}.`;
  return [
    "# Side chat",
    `This is a side chat beside the session "${input.sourceTitle}". It works in that session's own checkout, ` +
    "which that session may be changing as you read, and starts in Plan so it does not change those files itself. " +
    "It is a fresh conversation, not that session's. " + carried,
    ...(input.turns.length === 0 ? [] : [`${fence}transcript\n${body}\n${fence}`]),
  ].join("\n\n");
}

/** `Fork: <ancestor title>`, clipped to the same TITLE_MAX every other title obeys. */
export const forkTitle = (ancestorTitle: string): string => clipTitle(`Fork: ${ancestorTitle}`);
/** `Side chat: <source title>`, clipped the same way. */
export const sideChatTitle = (sourceTitle: string): string => clipTitle(`Side chat: ${sourceTitle}`);
const clipTitle = (t: string): string => (t.length > TITLE_MAX ? `${t.slice(0, TITLE_MAX - 1).trimEnd()}…` : t);

/** How a fork made of a session as it stands may differ from its source. */
export type ForkNowOptions = {
  title?: string;
  /** The fork's first message. Omitted, nothing runs until someone writes to it. */
  prompt?: string;
  /** Who the prompt is from: the person, or the agent that asked for the fork (`SendMessage.from`). */
  sender?: Pick<SendMessage, "from" | "byPerson" | "windowDrive">;
  agentKind?: AgentKind;
  /** Wins over the source's model; for another kind, the model of that kind. */
  model?: string | null;
  /** Wins over the source's mode (an agent's fork is capped at its own). */
  permissionMode?: string | null;
};

export type ForkDeps = {
  /** The one registry sessions are started from — so a fork can refuse a kind this build cannot run
   *  BEFORE it makes a worktree for it. */
  adapters: AdapterRegistry;
  checkpoints: CheckpointsStore;
  environments: EnvironmentsStore;
  envService: EnvironmentService;
  worktrees: WorktreeService;
  sessionsStore: SessionsStore;
  events: SessionEventsStore;
  settings: SettingsStore;
  git: CheckpointGit;
  rpc: RpcServer;
  /** SessionService.create, injected as a seam (the service depends back on this one for the fork
   *  context, the late-bound-closure knot app.ts ties everywhere). */
  createSession: (input: CreateSessionInput) => { session: Session; itemId: string };
  /** CheckpointService.capture, for a fork of the session as it stands. */
  capture: (input: { environmentId: string; sessionId: string; kind: "manual"; label: string }) => Promise<Checkpoint | null>;
  /** SessionService.send: a fork's first message, and a merge back. */
  send: (id: string, msg: SendMessage, delivery?: "auto" | "queue" | "steer") => Promise<void>;
};

/**
 * "Fork from here" (Plan 16 W3).
 *
 * The cardinal rule, stated where it is enforced: **the ancestor is never touched.** The restore
 * machinery runs against a worktree this service just created (`CheckpointGit.extract`), never
 * against the checkpoint's own environment — the ancestor's worktree, session row, events and
 * checkpoint refs are all left byte-identical. What the fork produces is additive only: one
 * worktree, one environment row, one session (+item), one settings row carrying the context.
 */
export class ForkService {
  constructor(private d: ForkDeps) {}

  /** The carried context for a forked session, re-injected on every adapter start of that session
   *  (the same standing-context posture memory docs have). Undefined for every other session. */
  extraSystemContext(sessionId: string): string | undefined {
    const v = this.d.settings.get(forkContextKey(sessionId));
    return typeof v === "string" && v.length > 0 ? v : undefined;
  }

  /** Forget a deleted session's carried context — wired into the session-release fan-out. */
  release(sessionId: string): void {
    this.d.settings.set(forkContextKey(sessionId), null);
  }

  /**
   * `agentKind` forks onto a DIFFERENT agent; omitted keeps the ancestor's.
   *
   * This is the manual twin of failover's handoff, and it is coherent for the same reason: the
   * provider conversation is not moved — no adapter Realm ships can import another vendor's thread —
   * it is carried across as the written summary this method already builds. What changes when the
   * kind changes is that the ancestor's `model`, `effort` and `permissionMode` are dropped: model
   * ids are per-kind, and a `claude-opus-5` on a Codex session is a lie.
   */
  async fork(checkpointId: string, agentKind?: AgentKind, opts: Omit<ForkNowOptions, "agentKind" | "prompt" | "sender"> = {}): Promise<{ session: Session; itemId: string; environment: Environment }> {
    const cp = this.d.checkpoints.require(checkpointId);
    if (!cp.sessionId) {
      throw new RpcError("FORK_NO_SESSION", "this checkpoint was not taken by a session's turn, so there is no session to fork");
    }
    const ancestor = this.d.sessionsStore.get(cp.sessionId);
    if (!ancestor) {
      throw new RpcError("FORK_SESSION_GONE", "the session this checkpoint belongs to has been deleted; there is nothing to fork");
    }
    const kind = agentKind ?? ancestor.agentKind;
    // Refused here rather than at `createSession`, so the worktree is never made for a fork that
    // cannot be started. `createSession` checks too — this is the earlier of two, not the only one.
    if (!this.d.adapters[kind]) throw new RpcError("AGENT_UNAVAILABLE", `${kind} is not registered`);
    const env = this.d.environments.get(cp.environmentId);
    if (!env) throw new NotFoundError("environment", cp.environmentId);
    if (!existsSync(env.path) || !await this.d.git.isRepository(env.path)) {
      throw new RpcError("NOT_A_REPOSITORY", `${env.path} is not a git repository any more; the checkpoint cannot be forked`);
    }
    if (!await this.d.git.refIntact(env.path, cp.ref, cp.commitSha)) {
      throw new RpcError("CHECKPOINT_GONE", "this checkpoint's git objects are no longer in the repository");
    }

    // The carried context is built BEFORE anything is created: it reads only the ancestor's rows, and
    // a failure here (there isn't one to have, but discipline) must not leave a half-made fork.
    const context = buildForkContext({
      ancestorTitle: ancestor.title, checkpointLabel: cp.label,
      turns: this.d.events.transcript(ancestor.id, cp.createdAt),
    });

    // A NEW worktree, branched from the ancestor environment's HEAD (Plan 7's seam — the same repo,
    // whose shared ref store is what lets `extract` resolve the checkpoint's trees from inside it)…
    const title = opts.title ?? forkTitle(ancestor.title);
    const forked = await this.d.envService.createWorktree({
      spaceId: env.spaceId, title, from: env.id,
    });
    let session: Session, itemId: string;
    try {
      // …restored to the checkpoint's captured state. `extract`, NEVER `restore`: restore's cwd
      // would be the ancestor's checkout, and rewriting that in place is the one thing a fork must
      // be incapable of.
      await this.d.git.extract({ cwd: forked.path, state: cp.state });

      // Per-kind settings survive only a same-kind fork. `permissionMode` goes too: the modes each
      // harness names are its own, and `createSession` resolves the new kind's default from null.
      const sameKind = kind === ancestor.agentKind;
      ({ session, itemId } = this.d.createSession({
        spaceId: env.spaceId, projectId: null, agentKind: kind,
        model: opts.model !== undefined ? opts.model : sameKind ? ancestor.model : null,
        effort: sameKind ? ancestor.effort : null,
        permissionMode: opts.permissionMode !== undefined ? opts.permissionMode : sameKind ? ancestor.permissionMode : null,
        environmentId: forked.id, title,
        dispatchedBy: { kind: "fork", sessionId: ancestor.id },
      }));
    } catch (e) {
      // Unwind the fresh worktree (made moments ago, handed to nobody) rather than strand it. The
      // ancestor needs no unwinding — nothing above wrote to it.
      await this.d.worktrees.discard(env.path, forked.path, forked.branch ?? "").catch(() => {});
      try { this.d.environments.delete(forked.id); } catch { /* the original error is the one to report */ }
      throw e;
    }
    this.d.settings.set(forkContextKey(session.id), context);
    this.d.rpc.broadcast("environments.changed", { spaceId: env.spaceId });
    return { session, itemId, environment: this.d.environments.get(forked.id) ?? forked };
  }

  /**
   * A fork of the session as its files stand now: a checkpoint taken for it this moment, then `fork`
   * from it. Records `forkedFrom` at the source's last seq, and sends `prompt` when there is one.
   */
  async forkNow(sessionId: string, opts: ForkNowOptions = {}): Promise<{ session: Session; itemId: string; environment: Environment }> {
    const source = this.source(sessionId);
    const cp = await this.d.capture({ environmentId: source.environmentId, sessionId: source.id, kind: "manual", label: "Fork" });
    if (!cp) throw new RpcError("NOT_A_REPOSITORY", `${source.cwd} is not a git repository, so the session cannot be forked`);
    this.d.rpc.broadcast("checkpoints.changed", { environmentId: source.environmentId });
    const made = await this.fork(cp.id, opts.agentKind, { title: opts.title, model: opts.model, permissionMode: opts.permissionMode });
    this.d.sessionsStore.markForkedFrom(made.session.id, source.lastEventSeq);
    const session = this.d.sessionsStore.get(made.session.id) ?? made.session;
    if (opts.prompt) await this.d.send(session.id, { text: opts.prompt, attachments: [], ...opts.sender });
    return { ...made, session };
  }

  /**
   * A side chat: a session in the source's own environment (no checkpoint, no worktree), in Plan so it
   * cannot change the checkout under the source, carrying the source's conversation so far.
   */
  sideChat(sessionId: string): { session: Session; itemId: string } {
    const source = this.source(sessionId);
    const context = buildSideChatContext({
      sourceTitle: source.title, turns: this.d.events.transcript(source.id, Number.MAX_SAFE_INTEGER),
    });
    const made = this.d.createSession({
      spaceId: source.spaceId, projectId: source.projectId, agentKind: source.agentKind,
      model: source.model, effort: source.effort, permissionMode: PLAN_PERMISSION_MODE,
      environmentId: source.environmentId, title: sideChatTitle(source.title),
      dispatchedBy: { kind: "side_chat", sessionId: source.id },
    });
    this.d.settings.set(forkContextKey(made.session.id), context);
    this.d.sessionsStore.markForkedFrom(made.session.id, source.lastEventSeq);
    return { session: this.d.sessionsStore.get(made.session.id) ?? made.session, itemId: made.itemId };
  }

  /**
   * A fork's or side chat's result, queued into the session it came from as the fork's own words,
   * fenced. Code is not merged: the summary names the branch. It goes only to the session the fork
   * names as its source, so merging back can never loop.
   */
  async mergeBack(forkId: string, summary: string): Promise<{ sessionId: string }> {
    const fork = this.d.sessionsStore.get(forkId);
    if (!fork) throw new NotFoundError("session", forkId);
    const by = fork.dispatchedBy;
    if (!by?.sessionId || (by.kind !== "fork" && by.kind !== "side_chat")) {
      throw new RpcError("NOT_A_FORK", `"${fork.title}" is not a fork or side chat, so there is no session to merge it back to`);
    }
    const source = this.d.sessionsStore.get(by.sessionId);
    if (!source) {
      throw new RpcError("FORK_SESSION_GONE", `the session "${fork.title}" was forked from (${by.sessionId}) has been deleted; there is nothing to merge back to`);
    }
    const what = by.kind === "side_chat" ? "side chat" : "fork";
    // The title is inside the fence: an agent may have named the fork, and the subject stays fixed.
    const text = fenceAgentOutput(`From ${what} ${fork.title}:\n\n${summary}`, `the result a ${what} brought back`);
    await this.d.send(source.id, { text, attachments: [], from: { sessionId: fork.id, title: fork.title } }, "queue");
    return { sessionId: source.id };
  }

  private source(sessionId: string): Session {
    const s = this.d.sessionsStore.get(sessionId);
    if (!s) throw new RpcError("FORK_SESSION_GONE", `there is no session ${sessionId} to fork`);
    return s;
  }
}
