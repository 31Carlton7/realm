import { sessionEvent, type AskAnswers, type RelayedSender, type Session, type SessionEvent, type StoredSessionEvent } from "@realm/contracts";
import type { CtlClient } from "../ctl/client";
import { RpcError } from "../store/rows";
import type { HostSession, HostSessionsStore } from "../store/host-sessions";
import type { SendMessage } from "../sessions/service";

type Remote = StoredSessionEvent & { ephemeral: boolean };

const CATCH_UP_PAGE = 500;
const ACTIVE: ReadonlySet<Session["status"]> = new Set(["running", "waiting_permission"]);

export type HostRouterDeps = {
  store: HostSessionsStore;
  /** A connection to the realm-server on a host. Throws when the host cannot be reached. */
  dial: (hostId: string) => Promise<CtlClient>;
  /** Whether this Mac has a record of the host at all. */
  knows: (hostId: string) => boolean;
  session: (id: string) => Session | null;
  spaceName: (spaceId: string) => string | null;
  /** Records one of the host's events on the local session: persisted, broadcast and acted on exactly
   *  as an event from a local agent would be. */
  emit: (sessionId: string, ev: SessionEvent) => void;
  log?: (line: string) => void;
  retryMs?: number;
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
 */
export class HostRouter {
  private links = new Map<string, Promise<CtlClient>>();
  private open = new Map<string, CtlClient>();
  private attaching = new Map<string, Promise<HostSession>>();
  /** Live events held back, per local session, while its catch-up reads what came before them. */
  private held = new Map<string, Remote[]>();
  private retries = new Map<string, { timer: ReturnType<typeof setTimeout> | null; ms: number }>();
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
      const remoteSpaceId = this.d.store.remoteSpaceFor(s.host, s.spaceId) ?? await this.makeSpace(c, this.d.spaceName(s.spaceId) ?? "Realm");
      const { session: remote } = await c.call<{ session: Session }>("sessions.create", {
        spaceId: remoteSpaceId, agentKind: s.agentKind, model: s.model, effort: s.effort, permissionMode: s.permissionMode, title: s.title,
      });
      const row = this.d.store.insert({ sessionId, hostId: s.host, remoteSpaceId, remoteSessionId: remote.id });
      // Anything the host recorded before the row existed had no local session to land on.
      this.held.set(sessionId, []);
      await this.catchUp(c, row);
      return row;
    } catch (e) {
      this.d.emit(sessionId, sessionEvent("error", { message: `Could not start this session on its computer: ${e instanceof Error ? e.message : String(e)}` }));
      throw e;
    }
  }

  private async makeSpace(c: CtlClient, name: string): Promise<string> {
    const profiles = await c.call<{ id: string }[]>("profiles.list");
    const profileId = profiles[0]?.id ?? (await c.call<{ id: string }>("profiles.create", { name: "Realm" })).id;
    return (await c.call<{ id: string }>("spaces.create", { profileId, name })).id;
  }

  async send(sessionId: string, text: string, attachments: unknown[], delivery: "auto" | "queue" | "steer", relayed?: RelayedSender): Promise<void> {
    if (attachments.length > 0) throw new RpcError("HOST_ATTACHMENTS_UNSUPPORTED", "files cannot be sent to a session on another computer yet");
    await this.call(sessionId, "sessions.send", (id) => ({ id, text, delivery, ...(relayed !== undefined ? { relayed } : {}) }));
  }

  async interrupt(sessionId: string): Promise<void> {
    await this.call(sessionId, "sessions.interrupt", (id) => ({ id }));
  }

  async respondPermission(sessionId: string, requestId: string, decision: string, answers?: AskAnswers, scope?: string): Promise<void> {
    await this.call(sessionId, "sessions.respondPermission", (id) => ({ id, requestId, decision, answers, scope }));
  }

  async setOptions(sessionId: string, o: { model?: string | null; effort?: string | null; permissionMode?: string; fastMode?: boolean }): Promise<void> {
    await this.call(sessionId, "sessions.setOptions", (id) => ({ id, ...o, model: o.model ?? undefined }));
  }

  private async call(sessionId: string, method: string, params: (remoteId: string) => object): Promise<void> {
    const row = await this.ready(sessionId);
    const c = await this.link(row.hostId);
    await c.call(method, params(row.remoteSessionId));
  }

  /** Redials every host with a session the mirror last saw mid-turn: boot, after a quit or a crash. */
  resume(): void {
    for (const h of new Set(this.activeRows().map((r) => r.hostId))) this.link(h).catch(() => {});
  }

  close(): void {
    this.closed = true;
    for (const r of this.retries.values()) if (r.timer) clearTimeout(r.timer);
    this.retries.clear();
    for (const l of this.links.values()) l.then((c) => c.close(), () => {});
    this.links.clear();
    this.open.clear();
  }

  private link(hostId: string): Promise<CtlClient> {
    const open = this.links.get(hostId);
    if (open) return open;
    const l = this.connect(hostId);
    this.links.set(hostId, l);
    l.then((c) => { this.open.set(hostId, c); this.retries.delete(hostId); }, (e) => {
      if (this.links.get(hostId) === l) this.links.delete(hostId);
      this.d.log?.(`[host ${hostId}] could not connect: ${e instanceof Error ? e.message : String(e)}`);
      this.retryIfActive(hostId);
    });
    return l;
  }

  private async connect(hostId: string): Promise<CtlClient> {
    if (this.closed) throw new RpcError("HOST_ROUTER_CLOSED", "Realm is shutting down");
    const c = await this.d.dial(hostId);
    const rows = this.d.store.onHost(hostId);
    for (const r of rows) this.held.set(r.sessionId, []);
    c.onEvent((event, payload) => { if (event === "session.event") this.onRemote(hostId, payload as Remote); });
    c.onClose(() => this.dropped(hostId, c));
    try {
      for (const r of rows) await this.catchUp(c, r);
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

  private onRemote(hostId: string, e: Remote): void {
    const row = this.d.store.byRemote(hostId, e.sessionId);
    if (!row) return;
    const held = this.held.get(row.sessionId);
    if (held) held.push(e);
    else this.apply(row.sessionId, e, e.ephemeral);
  }

  private apply(sessionId: string, e: StoredSessionEvent, ephemeral: boolean): void {
    if (!ephemeral) {
      const at = this.d.store.get(sessionId)?.mirroredSeq;
      if (at === undefined || e.seq <= at) return;
    }
    // Recorded before the seq moves: a crash between the two mirrors the event twice rather than never.
    this.d.emit(sessionId, e.event);
    if (!ephemeral) this.d.store.setMirroredSeq(sessionId, e.seq);
  }

  private dropped(hostId: string, c: CtlClient): void {
    if (this.open.get(hostId) === c) { this.open.delete(hostId); this.links.delete(hostId); }
    this.d.log?.(`[host ${hostId}] connection dropped`);
    this.retryIfActive(hostId);
  }

  /** A host with nothing mid-turn is left alone until the next call needs it: an idle link would keep
   *  a host that pauses when nobody is connected (Blaxel) awake, and billing. */
  private retryIfActive(hostId: string): void {
    if (this.closed || this.retries.get(hostId)?.timer) return;
    if (!this.activeRows().some((r) => r.hostId === hostId)) return;
    const r = this.retries.get(hostId) ?? { timer: null, ms: this.d.retryMs ?? 2_000 };
    r.timer = setTimeout(() => {
      r.timer = null;
      r.ms = Math.min(r.ms * 2, 60_000);
      this.link(hostId).catch(() => {});
    }, r.ms);
    this.retries.set(hostId, r);
  }

  private activeRows(): HostSession[] {
    return this.d.store.all().filter((r) => ACTIVE.has(this.d.session(r.sessionId)?.status ?? "idle"));
  }
}
