import { readFile, stat } from "node:fs/promises";
import { basename } from "node:path";
import { ComputerSignInSchema, LOCAL_HOST, sessionEvent, type ComputerSignIn, type AskAnswers, type SessionHeld, type ComputerAgent, type DelegatedChild, type DelegatedRun, type HostProject, type Project, type RelayedSender, type Session, type SessionEvent, type StoredSessionEvent } from "@realm/contracts";
import { CtlError, type CtlClient } from "../ctl/client";
import { RpcError } from "../store/rows";
import type { Held, HostOutboxStore, OutboxMethod } from "../store/host-outbox";
import type { HostSession, HostSessionsStore } from "../store/host-sessions";
import type { SendMessage } from "../sessions/service";
import { signInCommand } from "../computers/clone";
import type { TerminalProcess } from "../terminals/manager";
import { relayTerminal } from "./relayed-terminal";

type Remote = StoredSessionEvent & { ephemeral: boolean };
type Delegation = { sessionId: string; running: DelegatedRun[]; childId?: string; placesOnly?: true };

const CATCH_UP_PAGE = 500;
const ACTIVE: ReadonlySet<Session["status"]> = new Set(["running", "waiting_permission"]);
/** The first protocol whose server keeps delivery ids (`host_deliveries`), so a held call can be sent
 *  again without acting twice. */
const DEDUPES_FROM = 2;
/** The first protocol whose server lists a session's sub-agents (`sessions.children`) and keeps the link
 *  while one runs or waits, so this Mac can show them and their cards. */
const ADOPTS_FROM = 3;
/** How long a held Stop waits before the transcript says the computer cannot be reached. */
const INTERRUPT_WAIT_MS = 60_000;
/** The largest file sent to a computer. It goes as base64 in one message, which has to stay under the
 *  100 MiB a WebSocket server takes by default. */
const MAX_FILE_BYTES = 50 * 1024 * 1024;
/** How long a link nothing needs stays open after its last use. A minute keeps a reply read and
 *  answered, or a run of permission answers, on one link, and is small next to the 15 minutes a
 *  computer can be set to stop after. */
const IDLE_LINK_MS = 60_000;
/** Drops of the link while a held message's files go, after which it goes without the ones left. */
const UPLOAD_TRIES = 3;
/** Failures after which the call may or may not have reached the host; any other is the host's answer. */
const LINK_FAILURES = new Set(["DISCONNECTED", "TIMEOUT", "NOT_CONNECTED", "HOST_ROUTER_CLOSED"]);
const linkFailure = (e: unknown): e is CtlError | RpcError => (e instanceof CtlError || e instanceof RpcError) && LINK_FAILURES.has(e.code);

type Options = { model?: string | null; effort?: string | null; permissionMode?: string; fastMode?: boolean };

export type HostRouterDeps = {
  store: HostSessionsStore;
  outbox: HostOutboxStore;
  /** A connection to the realm-server on a host. Throws when the host cannot be reached. */
  dial: (hostId: string) => Promise<CtlClient>;
  /** Whether this Mac has a record of the host at all. */
  knows: (hostId: string) => boolean;
  /** Whether the host's row is still on this Mac. False once it is removed; a computer on a
   *  disconnected account still exists. Taken as yes when not given. */
  exists?: (hostId: string) => boolean;
  /** Whether the host's provider says it is stopped, asked when it cannot be reached. Never starts it. */
  stopped?: (hostId: string) => Promise<boolean>;
  /** What a session holds for its computer changed (`heldOf`). */
  heldChanged?: (sessionId: string) => void;
  session: (id: string) => Session | null;
  /** The sessions `id` started, here. */
  children: (id: string) => Session[];
  /** Makes the local row for `there`, a session the hosted session `leadId` started on its computer. */
  adopt: (leadId: string, there: Session) => Session;
  /** Keeps what the computer says of the adopted sub-agent `sessionId`: its task, time and outcome. */
  relay: (sessionId: string, child: DelegatedChild) => void;
  /** Says here that the hosted session `leadId`'s sub-agents moved, as a local lead's engine does:
   *  `running` is its runs on the computer, under this Mac's ids. */
  delegationChanged: (leadId: string, running: DelegatedRun[], childId?: string) => void;
  spaceName: (spaceId: string) => string | null;
  /** The computer's name, as the transcript says it. */
  hostName?: (hostId: string) => string | null;
  /** Records one of the host's events on the local session: persisted, broadcast and acted on exactly
   *  as an event from a local agent would be. */
  emit: (sessionId: string, ev: SessionEvent) => void;
  /** Puts options back on the local session row, when the computer refused the change or may not have had it. */
  restoreOptions?: (sessionId: string, o: Options) => void;
  log?: (line: string) => void;
  retryMs?: number;
  interruptWaitMs?: number;
  maxFileBytes?: number;
  idleLinkMs?: number;
};

/**
 * How a message that is not the person's goes to the computer that runs its session: `relayed` on that
 * computer's `sessions.send`, which takes it off the person (no person turn there) and keeps the marks
 * the transcript draws who wrote it from. A message Realm wrote itself (a delegation brief, a teammate's
 * wake-up) carries no mark here either, so it goes as `{}`: not the person's, and drawn as at home.
 * `from.sessionId` is this Mac's id, which is where the mirrored transcript is read.
 */
export function relayedOf(msg: SendMessage): RelayedSender | undefined {
  if (msg.byPerson === true) return undefined;
  return {
    ...(msg.from ? { from: msg.from } : {}), ...(msg.goal ? { goal: msg.goal } : {}),
    ...(msg.scheduled ? { scheduled: msg.scheduled } : {}), ...(msg.windowDrive ? { windowDrive: true as const } : {}),
    ...(msg.awaited ? { awaited: true as const } : {}),
  };
}

/** The sender fields for a message `relayedOf` sent here: never the person's. */
export function relayedSender(r: RelayedSender): Pick<SendMessage, "from" | "goal" | "scheduled" | "windowDrive" | "awaited"> {
  return { ...(r.from ? { from: r.from } : {}), ...(r.goal ? { goal: r.goal } : {}),
    ...(r.scheduled ? { scheduled: r.scheduled } : {}), ...(r.windowDrive && r.from ? { windowDrive: true as const } : {}),
    ...(r.awaited && r.from ? { awaited: true as const } : {}) };
}

/**
 * Sends a hosted session's engine calls to the computer it runs on, and mirrors that computer's
 * events for it into this Mac's database.
 *
 * The host's realm-server holds the real session; this Mac's row is a mirror of it, so Library,
 * search, summaries and the phone read it unchanged. A local turn never runs for a hosted session:
 * even the user's own message arrives here as an event mirrored from the host.
 *
 * Mirroring is idempotent by the host's seq: an event at or below `mirrored_seq` was already
 * recorded. A link that drops is redialled while any of its sessions is mid-turn, and every
 * (re)connect reads the host's events after `mirrored_seq` before applying live ones, holding live
 * events back until that catch-up is done so none is recorded out of order.
 *
 * Sends, permission answers, interrupts and option changes go into the session's outbox
 * (`host_outbox`) and return at once; the outbox drains in order whenever the link is up, after the
 * catch-up. Each carries a delivery id that a host at protocol 2 keeps (`HostDeliveries`), so a call
 * whose reply was lost is sent again and acts once. An older host keeps no ids, so a call that may
 * have reached it is never sent again: the transcript says it may not have gone.
 *
 * A session there that one of this Mac's started (a sub-agent, a review, a browser agent) is mirrored
 * too, as a hosted session of its own under the one that started it, so its cards reach the person
 * here and are answered on it. It is adopted the first time one of its events arrives, and on every
 * connect from the host's list (`sessions.children`), which catches one that started while the link
 * was down. Only a host at `ADOPTS_FROM` keeps the link while one runs; an older one gets a line on
 * the session that started it instead.
 *
 * A computer that cannot be reached is asked about at its provider. One that is stopped is not dialled
 * again, since a call never starts it: what is held waits, the prompter says so and offers Start, and
 * `started` dials it once Start is done. The provider is asked again on the retry timer, so one started
 * elsewhere is found too. Calls held for a computer that was removed are dropped with a note, never sent.
 *
 * A link is let go once nothing needs it for `IDLE_LINK_MS`: no session there mid-turn or waiting on
 * the person, nothing held for it or going out, no call such as `projects` in flight, and nothing
 * there that can start a turn by itself (`holding`). A computer that stops when no client is connected
 * (`IdleStop`) can then stop. An open session pane does not hold it; the next call dials again and
 * catches up first.
 */
export class HostRouter {
  private links = new Map<string, Promise<CtlClient>>();
  private open = new Map<string, CtlClient>();
  private attaching = new Map<string, Promise<HostSession>>();
  /** Live events held back, per local session, while its catch-up reads what came before them. */
  private held = new Map<string, Remote[]>();
  private retries = new Map<string, { timer: ReturnType<typeof setTimeout> | null; ms: number }>();
  /** Each host's `system.info.protocol`, read on every connect. */
  private protocols = new Map<string, number>();
  /** Each host's `system.info.features`, read with its protocol. */
  private features = new Map<string, ReadonlySet<string>>();
  /** Per `sessionId\nhostId`, told that its computer drops voice mode's mark (`unspokenNote`). */
  private toldUnspoken = new Set<string>();
  /** Per session, the drain running now; the next waits for it. */
  private draining = new Map<string, Promise<void>>();
  /** Per host, delivery ids whose replies this Mac has, for the host to forget. */
  private confirms = new Map<string, Set<string>>();
  private waits = new Set<ReturnType<typeof setTimeout>>();
  /** Per session, the host seq of the status event that started the turn running there, as mirrored. */
  private turnStarts = new Map<string, number>();
  /** Per held send, its files already on the host and the times the link dropped while they went. */
  private uploads = new Map<string, { put: Map<string, string>; drops: number }>();
  /** Held calls put on the wire at least once since Realm started, which may have reached the host. */
  private tried = new Set<string>();
  /** Per host, the timer that lets its link go once nothing needs it. */
  private idle = new Map<string, ReturnType<typeof setTimeout>>();
  /** Per host, calls such as `projects` waiting on its link. */
  private using = new Map<string, number>();
  /** Per `hostId\nremoteId`, a session there being looked at to adopt, and those found not this Mac's. */
  private adopting = new Map<string, Promise<void>>();
  private strangers = new Set<string>();
  /** Per hosted lead here, its sub-agents' runs on the computer, under this Mac's ids. */
  private runs = new Map<string, DelegatedRun[]>();
  /** Hosts their provider last said are stopped. */
  private stopped = new Set<string>();
  /** Sign-in terminals open on each host, whose link is kept while they run. */
  private signingIn = new Map<string, number>();
  /** Each host's name as last read, for the note on a call that was held for it when it is removed. */
  private names = new Map<string, string>();
  private readonly startedAt = Date.now();
  private closed = false;

  constructor(private d: HostRouterDeps) {}

  knows(hostId: string): boolean { return this.d.knows(hostId); }

  /** The host's session for `sessionId`, made there first if this is its first call. */
  ready(sessionId: string): Promise<HostSession> {
    const row = this.d.store.get(sessionId);
    if (row) return this.link(row.hostId).then(() => row);
    let pending = this.attaching.get(sessionId);
    if (!pending) {
      pending = this.attach(sessionId).finally(() => this.attaching.delete(sessionId));
      this.attaching.set(sessionId, pending);
    }
    return pending;
  }

  private async attach(sessionId: string): Promise<HostSession> {
    const s = this.d.session(sessionId);
    if (!s) throw new RpcError("NOT_FOUND", `session ${sessionId} not found`);
    try {
      const c = await this.link(s.host);
      const remoteSpaceId = this.d.store.remoteSpaceFor(s.host, s.spaceId) ?? await this.makeSpace(c, s.host, s.spaceId);
      // Each id is made from what the call is for, so a retry after a lost reply sends the same one
      // and the host hands back what it made the first time. A session moved to another project there
      // before its first message is another call.
      const project = s.hostProject ?? null;
      const { session: remote } = await c.call<{ session: Session }>("sessions.create", {
        spaceId: remoteSpaceId, agentKind: s.agentKind, model: s.model, effort: s.effort, permissionMode: s.permissionMode, title: s.title,
        projectId: project?.id ?? null, environmentId: project?.environmentId ?? null,
        deliveryId: project ? `session:${sessionId}:${project.id}:${project.environmentId ?? ""}` : `session:${sessionId}`,
      });
      const row = this.d.store.insert({ sessionId, hostId: s.host, remoteSpaceId, remoteSessionId: remote.id });
      // Anything the host recorded before the row existed had no local session to land on.
      this.held.set(sessionId, []);
      await this.catchUp(c, row);
      // Tells the host this Mac shows the session's sub-agents, before it can start one.
      if ((this.protocols.get(s.host) ?? 1) >= ADOPTS_FROM) await this.adoptChildren(c, s.host, [remote.id]);
      return row;
    } catch (e) {
      this.d.emit(sessionId, sessionEvent("error", { message: `Could not start this session on its computer: ${e instanceof Error ? e.message : String(e)}` }));
      throw e;
    }
  }

  /**
   * Takes out every call held for the session, so it can move to another computer with its sends
   * (`sessions.setHost`). Null, with nothing taken, while the session is being made on its computer or
   * when a held call may already be there: put on the wire, or held before Realm last started.
   */
  takeBack(sessionId: string): Held[] | null {
    if (this.attaching.has(sessionId)) return null;
    const held = this.d.outbox.all(sessionId);
    if (held.some((h) => this.tried.has(h.id) || h.createdAt < this.startedAt)) return null;
    for (const h of held) {
      this.d.outbox.remove(h.id);
      this.uploads.delete(h.id);
    }
    // A drain still dialing the old computer finds nothing to send, and the next one does not wait for it.
    this.draining.delete(sessionId);
    return held;
  }

  /** Lets go of the host session made for `sessionId`, which has not run yet, so its next call makes
   *  one where it is now (`sessions.setHost`). */
  forget(sessionId: string): void {
    this.d.store.delete(sessionId);
    this.held.delete(sessionId);
  }

  /** The projects Realm on a computer has, in every space there, one per folder. */
  projects(hostId: string): Promise<HostProject[]> {
    return this.use(hostId, async (c) => {
      const spaces = await c.call<{ id: string }[]>("spaces.list");
      const byPath = new Map<string, HostProject>();
      for (const space of spaces) {
        for (const p of await c.call<Project[]>("projects.list", { spaceId: space.id })) {
          if (!byPath.has(p.rootPath)) byPath.set(p.rootPath, { id: p.id, name: p.name, path: p.rootPath, environmentId: null });
        }
      }
      return [...byPath.values()];
    });
  }

  /** Clones `url` on the computer, in the space there that holds `localSpaceId`'s sessions, made now
   *  when none is. The host's refusal (GIT_AUTH, PATH_TAKEN, BRANCH_NOT_PUSHED) keeps its code. */
  clone(hostId: string, localSpaceId: string, url: string, branch?: string): Promise<HostProject> {
    return this.use(hostId, async (c) => {
      try {
        const spaceId = this.d.store.remoteSpaceFor(hostId, localSpaceId) ?? await this.makeSpace(c, hostId, localSpaceId);
        const p = await c.call<Project>("projects.clone", { spaceId, url, ...(branch ? { branch } : {}) });
        return { id: p.id, name: p.name, path: p.rootPath, environmentId: null };
      } catch (e) {
        throw e instanceof CtlError ? new RpcError(e.code, e.message) : e;
      }
    });
  }

  /** Claude and Codex on the computer, as Realm there probes them. */
  async agents(hostId: string): Promise<ComputerAgent[]> {
    const rows = await this.use(hostId, (c) => c.call<{ kind: string; available: boolean; loggedIn: boolean | null }[]>("agents.probe", {}));
    return (["claude", "codex"] as const).map((kind) => {
      const r = rows.find((row) => row.kind === kind);
      return { kind, available: r?.available ?? false, loggedIn: r?.loggedIn ?? null };
    });
  }

  /**
   * A terminal on the computer running one sign-in, relayed to a pane here. Only `what` crosses, and
   * the command is `signInCommand(what)`, so this is no way to run any other command there. The link
   * is kept while it runs: the person may be minutes in a browser, and a computer that pauses when
   * nobody is connected (Blaxel) would otherwise sleep under them.
   */
  async signIn(hostId: string, localSpaceId: string, what: ComputerSignIn, size: { cols: number; rows: number }): Promise<TerminalProcess> {
    const command = signInCommand(ComputerSignInSchema.parse(what));
    this.signingIn.set(hostId, (this.signingIn.get(hostId) ?? 0) + 1);
    let held = true;
    const release = () => {
      if (!held) return;
      held = false;
      const left = this.signingIn.get(hostId)! - 1;
      if (left > 0) this.signingIn.set(hostId, left);
      else this.signingIn.delete(hostId);
      this.letGoLater(hostId);
    };
    try {
      const c = await this.link(hostId);
      const spaceId = await this.makeSpace(c, hostId, localSpaceId);
      return await relayTerminal(c, { spaceId, command, ...size, name: this.d.hostName?.(hostId) ?? "The computer", onEnd: release });
    } catch (e) {
      release();
      throw e;
    }
  }

  /** `call` on the host's link, which is not let go while it runs. */
  private use<T>(hostId: string, call: (c: CtlClient) => Promise<T>): Promise<T> {
    return this.busy(hostId, async () => call(await this.link(hostId)));
  }

  /** `work` on the host's link, which is not let go while it runs. */
  private async busy<T>(hostId: string, work: () => Promise<T>): Promise<T> {
    this.using.set(hostId, (this.using.get(hostId) ?? 0) + 1);
    try {
      return await work();
    } finally {
      const left = this.using.get(hostId)! - 1;
      if (left > 0) this.using.set(hostId, left);
      else this.using.delete(hostId);
      this.letGoLater(hostId);
    }
  }

  private async makeSpace(c: CtlClient, hostId: string, localSpaceId: string): Promise<string> {
    const profiles = await c.call<{ id: string }[]>("profiles.list");
    // The host keeps ids per Mac already, so one per computer names this Mac's first profile there.
    const profileId = profiles[0]?.id ?? (await c.call<{ id: string }>("profiles.create", { name: "Realm", deliveryId: `profile:${hostId}` })).id;
    return (await c.call<{ id: string }>("spaces.create", { profileId, name: this.d.spaceName(localSpaceId) ?? "Realm", deliveryId: `space:${localSpaceId}` })).id;
  }

  async send(sessionId: string, text: string, attachments: { path: string; mime: string }[], delivery: "auto" | "queue" | "steer", relayed?: RelayedSender, spoken?: true): Promise<void> {
    this.hold(sessionId, "sessions.send", { text, ...(attachments.length > 0 ? { attachments } : {}), delivery, ...(relayed !== undefined ? { relayed } : {}), ...(spoken ? { spoken } : {}) });
  }

  /** `subAgents: "only"` (Stop all) is for the sub-agents alone, and leaves the session's own turn be. */
  async interrupt(sessionId: string, subAgents?: "only"): Promise<void> {
    // A Stop pressed mid-turn is for that turn: one the mirror sees start after this seq is a later one.
    // When it is pressed, so a sub-agent started there after it is left be (`drainNow`).
    const running = subAgents !== "only" && ACTIVE.has(this.d.session(sessionId)?.status ?? "idle");
    const pressedAt = Date.now();
    const held = this.hold(sessionId, "sessions.interrupt", { local: running ? { turnAfter: this.d.store.get(sessionId)?.mirroredSeq ?? 0, pressedAt } : { pressedAt, ...(subAgents ? { subAgents } : {}) } });
    const wait = setTimeout(() => {
      this.waits.delete(wait);
      if (!this.d.outbox.has(held.id)) return;
      const name = this.nameOf(sessionId);
      this.note(sessionId, `Could not reach ${name} to stop ${running ? "the turn" : "its sub-agents"}. Realm will stop ${running ? "it" : "them"} when ${name} is back.`);
      // Kept with the held Stop, so its delivery is said even after Realm restarts.
      this.d.outbox.setParams(held.id, { ...held.params, local: { ...held.params.local as object, told: true } });
    }, this.d.interruptWaitMs ?? INTERRUPT_WAIT_MS);
    wait.unref?.();
    this.waits.add(wait);
  }

  async respondPermission(sessionId: string, requestId: string, decision: string, answers?: AskAnswers, scope?: string): Promise<void> {
    this.hold(sessionId, "sessions.respondPermission", { requestId, decision, ...(answers !== undefined ? { answers } : {}), ...(scope !== undefined ? { scope } : {}) });
  }

  /** Called before the local row takes `o`, so the held change keeps what the row had, to put back if
   *  the computer refuses it. */
  async setOptions(sessionId: string, o: Options): Promise<void> {
    const s = this.d.session(sessionId);
    const was = Object.fromEntries(Object.keys(o).map((k) => [k, s?.[k as keyof Options] ?? null]));
    this.hold(sessionId, "sessions.setOptions", { ...o, model: o.model ?? undefined, local: { was } });
  }

  private hold(sessionId: string, method: OutboxMethod, params: Record<string, unknown>): Held {
    const session = this.d.session(sessionId);
    if (!session) throw new RpcError("NOT_FOUND", `session ${sessionId} not found`);
    const held = this.d.outbox.add(sessionId, method, params);
    const name = this.d.hostName?.(session.host);
    if (name) this.names.set(session.host, name);
    this.d.heldChanged?.(sessionId);
    void this.drain(sessionId);
    return held;
  }

  /** Sends what the session's outbox holds, oldest first, one drain at a time per session. */
  private drain(sessionId: string): Promise<void> {
    const next = (this.draining.get(sessionId) ?? Promise.resolve()).then(() => this.drainNow(sessionId)).catch((e) => {
      this.d.log?.(`[host] could not send what session ${sessionId} holds: ${e instanceof Error ? e.message : String(e)}`);
    });
    this.draining.set(sessionId, next);
    void next.finally(() => {
      if (this.draining.get(sessionId) === next) this.draining.delete(sessionId);
      if (!this.closed) this.d.heldChanged?.(sessionId);
    });
    return next;
  }

  private async drainNow(sessionId: string): Promise<void> {
    let row: HostSession | null = null;
    let startedTurn = false;
    const hostId = this.d.session(sessionId)?.host;
    if (hostId && this.d.exists && !this.d.exists(hostId)) { this.dropRemoved(sessionId, hostId); return; }
    for (let held = this.d.outbox.first(sessionId); held && !this.closed; held = this.d.outbox.first(sessionId)) {
      // A link that is down redials while anything waits (`retryIfNeeded`), and drains on connecting.
      try { row = await this.ready(sessionId); } catch { return; }
      const c = this.open.get(row.hostId);
      if (!c || !this.d.outbox.has(held.id)) return;
      const stop = held.method === "sessions.interrupt" ? this.stopFor(sessionId, row.hostId, held, startedTurn) : null;
      if (stop === "none") {
        this.d.outbox.remove(held.id);
        continue;
      }
      const dedupes = (this.protocols.get(row.hostId) ?? 1) >= DEDUPES_FROM;
      const confirmed = dedupes ? [...this.confirms.get(row.hostId) ?? []] : [];
      const { local, ...wire } = held.params;
      if (stop === "too" || stop === "only") wire.subAgents = stop;
      if (wire.spoken && !this.features.get(row.hostId)?.has("spoken")) {
        delete wire.spoken;
        const key = `${sessionId}\n${row.hostId}`;
        if (!this.toldUnspoken.has(key)) { this.toldUnspoken.add(key); this.note(sessionId, this.unspokenNote(row.hostId)); }
      }
      // A Stop with no turn to stop is for the sub-agents at work when it was pressed. Sent as an age,
      // since the computer's clock is not this Mac's.
      const pressedAt = (local as { pressedAt?: number } | undefined)?.pressedAt;
      if (stop === "only" && pressedAt !== undefined) wire.subAgentsOlderThanMs = Math.max(0, Date.now() - pressedAt);
      let params: Record<string, unknown>;
      try {
        params = { id: row.remoteSessionId, ...wire, ...(held.method === "sessions.send" ? { attachments: await this.upload(c, row.hostId, held) } : {}),
          ...(dedupes ? { deliveryId: held.deliveryId, ...(confirmed.length > 0 ? { confirmedDeliveries: confirmed } : {}) } : {}) };
      } catch (e) {
        if (linkFailure(e) || !this.d.outbox.has(held.id)) return;
        this.settle(held);
        this.note(sessionId, this.refusal(held, row.hostId, e));
        continue;
      }
      // Taken back while its files went up: it goes from the computer the session moved to.
      if (!this.d.outbox.has(held.id)) return;
      // Taken out before it goes, so a call that may have reached an older host is never sent again.
      if (!dedupes) this.d.outbox.remove(held.id);
      this.tried.add(held.id);
      try {
        await c.call(held.method, params);
      } catch (e) {
        if (linkFailure(e)) {
          if (e.code === "NOT_CONNECTED") {
            this.tried.delete(held.id);
            if (!dedupes) this.d.outbox.put(held);
          } else if (!dedupes) {
            this.settle(held);
            this.note(sessionId, this.mayNotHaveGone(held, row.hostId));
          }
          return;
        }
        this.settle(held);
        this.note(sessionId, this.refusal(held, row.hostId, e));
        continue;
      }
      this.uploads.delete(held.id);
      this.tried.delete(held.id);
      if (held.method === "sessions.send") startedTurn = true;
      if ((local as { told?: true } | undefined)?.told) this.note(sessionId, `${this.nameOf(sessionId)} is back, and Realm stopped ${stop === "only" ? "its sub-agents" : "the turn"}.`);
      if (!dedupes) continue;
      this.d.outbox.remove(held.id);
      const pending = this.confirms.get(row.hostId) ?? new Set<string>();
      for (const id of confirmed) pending.delete(id);
      pending.add(held.deliveryId);
      this.confirms.set(row.hostId, pending);
    }
    if (row) await this.sendConfirmations(row.hostId);
  }

  /**
   * What a held Stop stops. One pressed mid-turn is for the turn running then, and one pressed while
   * nothing ran is for the turn a message held before it has just started in this drain; each also
   * stops the sub-agents under the session there. Stop all is for no turn. With no such turn, a host
   * at `ADOPTS_FROM` still stops those sub-agents, adopted here or not, and an older one is sent nothing.
   */
  private stopFor(sessionId: string, hostId: string, held: Held, startedTurn: boolean): "too" | "only" | "plain" | "none" {
    const adopts = (this.protocols.get(hostId) ?? 1) >= ADOPTS_FROM;
    const local = held.params.local as { turnAfter?: number; subAgents?: "only" } | undefined;
    const turnAfter = local?.turnAfter;
    const forTurn = local?.subAgents !== "only" && (turnAfter === undefined ? startedTurn
      : ACTIVE.has(this.d.session(sessionId)?.status ?? "idle") && (this.turnStarts.get(sessionId) ?? 0) <= turnAfter);
    if (forTurn) return adopts ? "too" : "plain";
    return adopts ? "only" : "none";
  }

  /**
   * The send's files, put on the host first, as the paths it names them by there. A file that cannot
   * be read on this Mac, is too large, or whose link dropped `UPLOAD_TRIES` times is left off with a
   * note, and the message goes without it.
   */
  private async upload(c: CtlClient, hostId: string, held: Held): Promise<{ path: string; mime: string }[]> {
    const files = (held.params.attachments ?? []) as { path: string; mime: string }[];
    if (files.length === 0) return [];
    const name = this.d.hostName?.(hostId) ?? "that computer";
    if ((this.protocols.get(hostId) ?? 1) < DEDUPES_FROM) throw new RpcError("HOST_ATTACHMENTS_UNSUPPORTED", `Update Realm on ${name} to send files to it`);
    const upload = this.uploads.get(held.id) ?? { put: new Map<string, string>(), drops: 0 };
    this.uploads.set(held.id, upload);
    const put: { path: string; mime: string }[] = [];
    const left: { file: string; why: string }[] = [];
    try {
      for (const f of files) {
        const there = upload.put.get(f.path);
        if (there) { put.push({ path: there, mime: f.mime }); continue; }
        const read = await this.read(f.path, name);
        if ("why" in read) { left.push({ file: f.path, why: read.why }); continue; }
        try {
          const { path } = await c.call<{ path: string }>("files.put", { name: basename(f.path), mime: f.mime, data: read.data });
          upload.put.set(f.path, path);
          put.push({ path, mime: f.mime });
        } catch (e) {
          if (!linkFailure(e) || ++upload.drops < UPLOAD_TRIES) throw e;
          left.push({ file: f.path, why: `the link to ${name} dropped ${UPLOAD_TRIES} times while it went` });
        }
      }
    } finally {
      // Taken off the held message for good, so a resend neither tries them again nor says so twice.
      if (left.length > 0) {
        const gone = new Set(left.map((l) => l.file));
        this.d.outbox.setParams(held.id, { ...held.params, attachments: files.filter((f) => !gone.has(f.path)) });
        for (const l of left) this.note(held.sessionId, `Sent without ${basename(l.file)}: ${l.why}.`);
      }
    }
    return put;
  }

  /** A file to send, as base64, or why it cannot go: both are about this Mac, not the computer. */
  private async read(path: string, hostName: string): Promise<{ data: string } | { why: string }> {
    const max = this.d.maxFileBytes ?? MAX_FILE_BYTES;
    try {
      const info = await stat(path);
      if (info.isDirectory()) return { why: "it is a folder on this Mac, and only files can be sent" };
      if (info.size > max) return { why: `it is larger than the ${Math.ceil(max / 1024 / 1024)} MB Realm sends to ${hostName} in one file` };
      return { data: (await readFile(path)).toString("base64") };
    } catch (e) {
      return { why: `Realm could not read it on this Mac (${(e as NodeJS.ErrnoException).code ?? String(e)})` };
    }
  }

  /** Ends a held call that will not go: out of the outbox, and an option change taken back off the local row. */
  private settle(held: Held): void {
    this.d.outbox.remove(held.id);
    this.uploads.delete(held.id);
    this.tried.delete(held.id);
    if (held.method !== "sessions.setOptions") return;
    const was = (held.params.local as { was?: Options } | undefined)?.was ?? {};
    const now = this.d.session(held.sessionId);
    // Only what still shows this change: a later one the person made since is theirs to keep.
    const back = Object.entries(was).filter(([k]) => (now?.[k as keyof Options] ?? null) === ((held.params as Options)[k as keyof Options] ?? null));
    if (back.length > 0) this.d.restoreOptions?.(held.sessionId, Object.fromEntries(back) as Options);
  }

  /** Tells the host which replies this Mac has, when no held call was there to carry them. */
  private async sendConfirmations(hostId: string): Promise<void> {
    const pending = this.confirms.get(hostId);
    const c = this.open.get(hostId);
    if (!pending?.size || !c) return;
    const ids = [...pending];
    try { await c.call("deliveries.confirm", { ids }); } catch { return; }
    for (const id of ids) pending.delete(id);
  }

  private mayNotHaveGone(held: Held, hostId: string): string {
    const name = this.d.hostName?.(hostId) ?? "the computer";
    const what = held.method === "sessions.send" ? `"${String(held.params.text ?? "").slice(0, 80)}"`
      : held.method === "sessions.respondPermission" ? "your answer" : held.method === "sessions.interrupt" ? "Stop" : "the change to this session's options";
    return `May not have sent ${what}: the link to ${name} dropped as it went, and Realm on ${name} is too old to send it again safely. Send it again if it did not arrive, and update Realm on it.`;
  }

  private refusal(held: Held, hostId: string, e: unknown): string {
    const why = e instanceof Error ? e.message : String(e);
    if (held.method === "sessions.respondPermission") return `Your answer was not used: that card was already closed on ${this.d.hostName?.(hostId) ?? "the computer"} (${why}).`;
    if (held.method === "sessions.setOptions") return `${this.d.hostName?.(hostId) ?? "The computer"} refused the change to this session's options, so it keeps the ones it had: ${why}`;
    return `${this.d.hostName?.(hostId) ?? "The computer"} refused it: ${why}`;
  }

  /** Said once per session and computer: a Realm from before `spoken` sends the words on unmarked. */
  private unspokenNote(hostId: string): string {
    const name = this.d.hostName?.(hostId) ?? this.names.get(hostId) ?? "the computer";
    return `Realm on ${name} is older, so its agent is not told you spoke or that its reply is read aloud. Update Realm on ${name} to fix that.`;
  }

  private note(sessionId: string, message: string): void {
    this.d.emit(sessionId, sessionEvent("error", { message }));
  }

  private nameOf(sessionId: string): string {
    const host = this.d.session(sessionId)?.host;
    return (host && (this.d.hostName?.(host) ?? this.names.get(host))) || "its computer";
  }

  /** What the session holds for its computer, for the prompter. Null for a session on this Mac. */
  heldOf(sessionId: string): SessionHeld | null {
    const hostId = this.d.session(sessionId)?.host;
    if (!hostId || hostId === LOCAL_HOST) return null;
    const held = this.d.outbox.all(sessionId);
    const down = !this.open.has(hostId);
    return {
      hostId,
      stopped: held.length > 0 && this.stopped.has(hostId),
      sends: down ? held.filter((h) => h.method === "sessions.send").map((h) => ({ id: h.id, text: String(h.params.text ?? ""), createdAt: h.createdAt, ...(h.params.spoken ? { spoken: true as const } : {}) })) : [],
    };
  }

  /** Start on the host is done: it is dialled now rather than at the next retry, and what is held for
   *  it goes once the link is up. */
  started(hostId: string): void {
    if (this.closed) return;
    const retry = this.retries.get(hostId);
    if (retry?.timer) clearTimeout(retry.timer);
    this.retries.delete(hostId);
    if (this.stopped.delete(hostId)) this.changed(hostId);
    for (const w of this.d.outbox.waiting()) if (w.hostId === hostId) void this.drain(w.sessionId);
  }

  /** The host was removed: what is held for it is dropped. */
  removed(hostId: string): void {
    this.stopped.delete(hostId);
    for (const w of this.d.outbox.waiting()) if (w.hostId === hostId) void this.drain(w.sessionId);
  }

  /** Drops every call held for a session whose computer was removed. A message says it was not sent;
   *  it is never sent anywhere else. */
  private dropRemoved(sessionId: string, hostId: string): void {
    const name = this.d.hostName?.(hostId) ?? this.names.get(hostId) ?? "Its computer";
    for (const h of this.d.outbox.all(sessionId)) {
      this.settle(h);
      if (h.method !== "sessions.send") continue;
      const text = String(h.params.text ?? "");
      this.note(sessionId, `Not sent: ${name} was removed. "${text.length > 80 ? `${text.slice(0, 80)}…` : text}"`);
    }
  }

  /** Tells each session with something held for the host that it changed. */
  private changed(hostId: string): void {
    if (this.closed) return;
    for (const w of this.d.outbox.waiting()) if (w.hostId === hostId) this.d.heldChanged?.(w.sessionId);
  }

  /** Asks the host's provider whether it is stopped, and says so when that changed. */
  private async lookStopped(hostId: string): Promise<void> {
    if (!this.d.stopped) return;
    const stopped = await this.d.stopped(hostId).catch(() => false);
    if (this.closed || stopped === this.stopped.has(hostId)) return;
    if (stopped) this.stopped.add(hostId);
    else this.stopped.delete(hostId);
    this.changed(hostId);
  }

  /** Redials every host with a session the mirror last saw mid-turn, or with a call still held for it:
   *  boot, after a quit or a crash. */
  resume(): void {
    for (const w of this.d.outbox.waiting()) if (this.d.exists && !this.d.exists(w.hostId)) void this.drain(w.sessionId);
    for (const h of this.needed()) this.link(h).catch(() => {});
  }

  close(): void {
    this.closed = true;
    for (const w of this.waits) clearTimeout(w);
    this.waits.clear();
    for (const r of this.retries.values()) if (r.timer) clearTimeout(r.timer);
    this.retries.clear();
    for (const t of this.idle.values()) clearTimeout(t);
    this.idle.clear();
    for (const l of this.links.values()) l.then((c) => c.close(), () => {});
    this.links.clear();
    this.open.clear();
  }

  private link(hostId: string): Promise<CtlClient> {
    this.letGoLater(hostId);
    const open = this.links.get(hostId);
    if (open) return open;
    if (this.stopped.has(hostId)) {
      this.retryIfNeeded(hostId);
      return Promise.reject(new RpcError("HOST_STOPPED", `${this.d.hostName?.(hostId) ?? "The computer"} is stopped`));
    }
    const l = this.connect(hostId);
    this.links.set(hostId, l);
    l.then((c) => {
      this.open.set(hostId, c);
      this.retries.delete(hostId);
      this.letGoLater(hostId);
      for (const w of this.d.outbox.waiting()) if (w.hostId === hostId) void this.drain(w.sessionId);
    }, (e) => {
      if (this.links.get(hostId) === l) this.links.delete(hostId);
      this.d.log?.(`[host ${hostId}] could not connect: ${e instanceof Error ? e.message : String(e)}`);
      if (!this.closed && this.needed().has(hostId)) void this.lookStopped(hostId).finally(() => this.retryIfNeeded(hostId));
    });
    return l;
  }

  private async connect(hostId: string): Promise<CtlClient> {
    if (this.closed) throw new RpcError("HOST_ROUTER_CLOSED", "Realm is shutting down");
    const c = await this.d.dial(hostId);
    // A dial that answers after close() would mirror into a database that is closing.
    if (this.closed) { c.close(); throw new RpcError("HOST_ROUTER_CLOSED", "Realm is shutting down"); }
    const rows = this.d.store.onHost(hostId);
    for (const r of rows) this.held.set(r.sessionId, []);
    c.onEvent((event, payload) => {
      if (event === "session.event") this.onRemote(hostId, c, payload as Remote);
      // Read on the link it came on, which is kept until the read is done: the turn that settled the
      // sub-agent has ended by now, so nothing else may be holding it.
      else if (event === "delegation.changed") void this.busy(hostId, () => this.onDelegation(hostId, c, payload as Delegation)).catch((e) => this.d.log?.(`[host ${hostId}] could not read a sub-agent: ${e instanceof Error ? e.message : String(e)}`));
    });
    c.onClose(() => this.dropped(hostId, c));
    try {
      const info = await c.call<{ protocol?: unknown; features?: unknown }>("system.info");
      this.protocols.set(hostId, typeof info?.protocol === "number" ? info.protocol : 1);
      this.features.set(hostId, new Set(Array.isArray(info?.features) ? info.features.filter((f): f is string => typeof f === "string") : []));
      // Before the catch-up, so a card a sub-agent raised while the link was down shows now.
      const adopts = rows.length > 0 && this.protocols.get(hostId)! >= ADOPTS_FROM;
      if (adopts) await this.adoptChildren(c, hostId, rows.map((r) => r.remoteSessionId));
      for (const r of rows) await this.catchUp(c, r);
      // A sub-agent that moved while the link was down: where each stands there now.
      if (adopts) await this.refreshLeads(c, hostId, rows);
    } catch (e) {
      for (const r of rows) this.held.delete(r.sessionId);
      c.close();
      throw e;
    }
    return c;
  }

  private async catchUp(c: CtlClient, row: HostSession): Promise<void> {
    for (;;) {
      const page = await c.call<StoredSessionEvent[]>("sessions.events", { id: row.remoteSessionId, afterSeq: this.d.store.get(row.sessionId)?.mirroredSeq ?? 0, limit: CATCH_UP_PAGE });
      for (const e of page) this.apply(row.sessionId, e, false);
      if (page.length < CATCH_UP_PAGE) break;
    }
    const held = this.held.get(row.sessionId) ?? [];
    this.held.delete(row.sessionId);
    for (const e of held) this.apply(row.sessionId, e, e.ephemeral);
  }

  private onRemote(hostId: string, c: CtlClient, e: Remote): void {
    // close() lets go of its links without waiting, so an event can still arrive on one.
    if (this.closed) return;
    const row = this.d.store.byRemote(hostId, e.sessionId);
    if (!row) { this.claim(hostId, c, e.sessionId); return; }
    const held = this.held.get(row.sessionId);
    if (held) held.push(e);
    else this.apply(row.sessionId, e, e.ephemeral);
  }

  /** Adopts the sessions `ids` started there that this Mac has no row for yet, and tells the host this
   *  Mac shows them. */
  private async adoptChildren(c: CtlClient, hostId: string, ids: string[]): Promise<void> {
    const { sessions } = await c.call<{ sessions: Session[] }>("sessions.children", { ids });
    // One that has ended has nothing left to show. One that starts later is adopted by its first event.
    for (const there of sessions) if (ACTIVE.has(there.status)) await this.claim(hostId, c, there.id, there);
  }

  /**
   * Looks once at a session there this Mac has no row for, and adopts it when a session of this Mac's
   * started it: a sub-agent, a review or a browser agent. Any other session there, another Mac's or
   * the computer's own, stays there. A host too old to keep the link for it gets a line on the session
   * that started it instead, since its cards could never reach this Mac.
   */
  private claim(hostId: string, c: CtlClient, remoteId: string, there?: Session): Promise<void> {
    const key = `${hostId}\n${remoteId}`;
    if (this.strangers.has(key)) return Promise.resolve();
    let run = this.adopting.get(key);
    if (run) return run;
    run = (there ? Promise.resolve(there) : c.call<Session>("sessions.get", { id: remoteId }))
      .then((s) => this.adopt(c, hostId, key, s))
      .catch((e) => this.d.log?.(`[host ${hostId}] could not look at session ${remoteId}: ${e instanceof Error ? e.message : String(e)}`))
      .finally(() => this.adopting.delete(key));
    this.adopting.set(key, run);
    return run;
  }

  private async adopt(c: CtlClient, hostId: string, key: string, there: Session): Promise<void> {
    if (this.closed || this.d.store.byRemote(hostId, there.id)) return;
    const lead = there.dispatchedBy?.sessionId ? this.d.store.byRemote(hostId, there.dispatchedBy.sessionId) : null;
    if (!lead || !this.d.session(lead.sessionId)) { this.strangers.add(key); return; }
    if ((this.protocols.get(hostId) ?? 1) < ADOPTS_FROM) {
      this.strangers.add(key);
      const name = this.d.hostName?.(hostId) ?? "its computer";
      this.note(lead.sessionId, `Sub-agent "${there.title}" is running on ${name}, which needs a Realm update before its sub-agents can ask you anything. Update Realm on ${name}.`);
      return;
    }
    const local = this.d.adopt(lead.sessionId, there);
    const row = this.d.store.insert({ sessionId: local.id, hostId, remoteSpaceId: lead.remoteSpaceId, remoteSessionId: there.id });
    this.held.set(row.sessionId, []);
    await this.catchUp(c, row);
  }

  /** The runs of a hosted lead's sub-agents, as its computer last said them. */
  delegatedRuns(leadId: string): DelegatedRun[] {
    return this.runs.get(leadId) ?? [];
  }

  /**
   * The computer said a session there began, settled or let go of a sub-agent. When the session is
   * one of this Mac's, the sub-agent is adopted if it is new, what it was asked and how it ended are
   * read again, and the change is said here under this Mac's ids, as a local sub-agent's is: the
   * lead's Agents tab and row read it then.
   */
  private async onDelegation(hostId: string, c: CtlClient, p: Delegation): Promise<void> {
    if (this.closed || (this.protocols.get(hostId) ?? 1) < ADOPTS_FROM) return;
    const lead = this.d.store.byRemote(hostId, p.sessionId);
    if (!lead) return;
    if (p.childId) await this.claim(hostId, c, p.childId);
    this.runs.set(lead.sessionId, this.localRuns(hostId, p.running));
    const child = p.childId ? this.d.store.byRemote(hostId, p.childId) : null;
    if (!p.placesOnly) {
      for (const row of child ? [child] : this.adoptedUnder(hostId, lead.sessionId)) await this.relay(c, lead, row);
    }
    this.d.delegationChanged(lead.sessionId, this.runs.get(lead.sessionId)!, child?.sessionId);
  }

  /** On a connect: every lead with sub-agents here, read again from the computer. */
  private async refreshLeads(c: CtlClient, hostId: string, rows: HostSession[]): Promise<void> {
    for (const lead of rows) {
      const kids = this.adoptedUnder(hostId, lead.sessionId);
      if (kids.length === 0) continue;
      const { running } = await c.call<{ running: DelegatedRun[] }>("delegation.running", { sessionId: lead.remoteSessionId });
      this.runs.set(lead.sessionId, this.localRuns(hostId, running));
      for (const row of kids) await this.relay(c, lead, row);
      this.d.delegationChanged(lead.sessionId, this.runs.get(lead.sessionId)!);
    }
  }

  private async relay(c: CtlClient, lead: HostSession, row: HostSession): Promise<void> {
    const { child } = await c.call<{ child: DelegatedChild | null }>("delegation.child", { sessionId: lead.remoteSessionId, childId: row.remoteSessionId });
    if (child) this.d.relay(row.sessionId, child);
  }

  /** The hosted sessions here `leadId` started on `hostId`. */
  private adoptedUnder(hostId: string, leadId: string): HostSession[] {
    return this.d.children(leadId).flatMap((s) => {
      const row = this.d.store.get(s.id);
      return row?.hostId === hostId ? [row] : [];
    });
  }

  /** `running` under this Mac's ids. A peer the lead only asked is a session there this Mac does not
   *  mirror, and is left out. */
  private localRuns(hostId: string, running: DelegatedRun[]): DelegatedRun[] {
    return running.flatMap((r) => {
      const row = this.d.store.byRemote(hostId, r.sessionId);
      return row ? [{ ...r, sessionId: row.sessionId }] : [];
    });
  }

  private apply(sessionId: string, e: StoredSessionEvent, ephemeral: boolean): void {
    if (!ephemeral) {
      const at = this.d.store.get(sessionId)?.mirroredSeq;
      if (at === undefined || e.seq <= at) return;
    }
    if (!ephemeral && e.event.type === "status" && e.event.payload.status === "running" && !ACTIVE.has(this.d.session(sessionId)?.status ?? "idle")) {
      this.turnStarts.set(sessionId, e.seq);
    }
    // Recorded before the seq moves: a crash between the two mirrors the event twice rather than never.
    this.d.emit(sessionId, e.event);
    if (!ephemeral) this.d.store.setMirroredSeq(sessionId, e.seq);
  }

  /** Starts the wait after which the host's link is let go, again from now. */
  private letGoLater(hostId: string): void {
    if (this.closed) return;
    clearTimeout(this.idle.get(hostId));
    const t = setTimeout(() => this.letGo(hostId), this.d.idleLinkMs ?? IDLE_LINK_MS);
    t.unref?.();
    this.idle.set(hostId, t);
  }

  /** Closes the host's link when nothing needs it, and looks again later when something does: a turn
   *  that ends is noticed within one more wait. */
  private letGo(hostId: string): void {
    this.idle.delete(hostId);
    const c = this.open.get(hostId);
    if (this.closed || !c) return;
    if (this.inUse(hostId)) { this.letGoLater(hostId); return; }
    void this.holding(hostId, c).then((holding) => {
      // A use of the link while the host answered started its own wait, which decides instead.
      if (this.closed || this.open.get(hostId) !== c || this.idle.has(hostId)) return;
      if (holding || this.inUse(hostId)) { this.letGoLater(hostId); return; }
      this.open.delete(hostId);
      this.links.delete(hostId);
      this.d.log?.(`[host ${hostId}] link closed: nothing needed it`);
      c.close();
    });
  }

  /** Whether Realm there says a session of this Mac's can start a turn by itself: one whose agent left a
   *  background job or a schedule running, or that is mid-turn by now. Only a connected client sees
   *  that turn, and its permission cards. A host from before `sessions.holding`, or one that did not
   *  answer, is taken to say yes, and keeps the link as it always did. */
  private async holding(hostId: string, c: CtlClient): Promise<boolean> {
    const ids = this.d.store.all().filter((r) => r.hostId === hostId).map((r) => r.remoteSessionId);
    if (ids.length === 0) return false;
    try {
      return (await c.call<{ ids: string[] }>("sessions.holding", { ids })).ids.length > 0;
    } catch {
      return true;
    }
  }

  /** Whether a session there is mid-turn, a call waits to go to it or is going, a call is on its link,
   *  or a sign-in runs there. */
  private inUse(hostId: string): boolean {
    const on = (sessionId: string) => (this.d.store.get(sessionId)?.hostId ?? this.d.session(sessionId)?.host) === hostId;
    return this.needed().has(hostId) || this.using.has(hostId) || this.signingIn.has(hostId) || [...this.draining.keys(), ...this.attaching.keys()].some(on);
  }

  private dropped(hostId: string, c: CtlClient): void {
    if (this.open.get(hostId) === c) { this.open.delete(hostId); this.links.delete(hostId); }
    // close() lets go of its links without waiting, so a socket's close can land after the database is shut.
    if (this.closed) return;
    this.d.log?.(`[host ${hostId}] connection dropped`);
    this.changed(hostId);
    this.retryIfNeeded(hostId);
  }

  /** A host with nothing mid-turn and nothing held for it is left alone until the next call needs it:
   *  an idle link would keep a host that pauses when nobody is connected (Blaxel) awake, and billing. */
  private retryIfNeeded(hostId: string): void {
    if (this.closed || this.retries.get(hostId)?.timer) return;
    if (!this.needed().has(hostId)) return;
    const r = this.retries.get(hostId) ?? { timer: null, ms: this.d.retryMs ?? 2_000 };
    r.timer = setTimeout(() => {
      r.timer = null;
      r.ms = Math.min(r.ms * 2, 60_000);
      if (!this.stopped.has(hostId)) { this.link(hostId).catch(() => {}); return; }
      // A stopped host is not dialled: its provider is asked again, in case it was started elsewhere.
      void this.lookStopped(hostId).then(() => this.stopped.has(hostId) ? this.retryIfNeeded(hostId) : this.started(hostId));
    }, r.ms);
    this.retries.set(hostId, r);
  }

  /** The hosts with a session mid-turn, or a call waiting to go to them. */
  private needed(): Set<string> {
    const active = this.d.store.all().filter((r) => ACTIVE.has(this.d.session(r.sessionId)?.status ?? "idle")).map((r) => r.hostId);
    return new Set([...active, ...this.d.outbox.waiting().map((w) => w.hostId)]);
  }
}
