import type { DelegatedRun, Item, Profile, Session, SessionListRow, SessionStatus, Space } from "@realm/contracts";
import { agentsAtWork, isChild, isLive, liveItems, listedIds, nestChildren, rootLeadOf, runUnread, sessionItems, sessionOf, spaceOfSession } from "@realm/view";
import { isUnread, STATUS_LABEL } from "../../state/attention";
import { spaceActivity } from "../../state/store";
import type { SessionSubagent } from "../../panes/session/session-subagents";
import { groupByDay, type DayGroup } from "./chat-feed";

/**
 * What the sidebar draws, as pure functions over slices of the store (Plan 27).
 *
 * The sidebar lists SESSIONS: Needs you across every space and profile, the space on screen's own
 * sessions, and every session of the profile by time under Recent. Nothing here reads the store or
 * the clock, so each decision — what counts as waiting, what a fan-out is, what a space's tile
 * counts — is testable without a DOM.
 */

/** The store slices every derivation below reads. */
export type SidebarState = {
  spaces: readonly Space[];
  profiles: readonly Profile[];
  /** The profile this window shows. Its own lists (`items`, `sessions`) carry every space of it. */
  activeProfileId: string | null;
  activeSpaceId: string | null;
  /** The spaces of the window's profile it has read, as this window holds them, archived rows included. */
  items: readonly Item[];
  /** Which spaces of the profile `items` holds; the others are drawn from `allItems`. Absent: all. */
  heldSpaces?: readonly string[];
  /** Every space's items, as `items.listAll` answers: archived rows are already left out. */
  allItems: readonly Item[];
  /** The active space's session rows (fresher than `allSessions` for that space). */
  sessions: Readonly<Record<string, Session>>;
  allSessions: Readonly<Record<string, SessionListRow>>;
  sessionStatus: Readonly<Record<string, SessionStatus>>;
  sessionSpace: Readonly<Record<string, string>>;
  /** When each session's status last moved: how long Needs you has waited. Never an order. */
  sessionUpdatedAt: Readonly<Record<string, number>>;
  /** When each session's conversation last moved (`AppState.sessionActivityAt`): the order. */
  sessionActivityAt: Readonly<Record<string, number>>;
  /** The runs in flight, by lead: one still in line for the Mac keeps its lead at work. */
  delegatedRuns?: Readonly<Record<string, readonly DelegatedRun[]>>;
  /** The quick chat's session, which belongs to no list. */
  quickChatId: string | null;
};

/** How many sessions a space's list shows before "Show all". */
export const SECTION_ROWS = 5;

/** How many sub-agents a session's row lists under it before "Show all". */
export const SUBAGENT_ROWS = 5;

/** How long a finished sub-agent stays under its session's row. */
export const SUBAGENT_RECENT_MS = 10 * 60_000;

/**
 * The sub-agents a session's row lists: every one running or waiting on you, then the ones in line for
 * the Mac in the order they will start, then the ones that finished within `SUBAGENT_RECENT_MS`, latest
 * first, cut at `SUBAGENT_ROWS`. The one open in the Agents tab (`keep`) is always listed, in the last
 * place when it would not have made the cut. `hidden` counts the rest, for "Show all".
 */
export function sidebarSubagents<A extends Pick<SessionSubagent, "id" | "state" | "place" | "startedAt" | "endedAt">>(
  agents: readonly A[], now: number, keep?: string,
): { shown: A[]; hidden: number } {
  const lastActive = (a: A) => a.endedAt ?? a.startedAt;
  const rank = (a: A) => (a.state === "held" ? 1 : isLive(a.state) ? 0 : 2);
  const ranked = agents
    .filter((a) => a.id === keep || isLive(a.state) || now - lastActive(a) <= SUBAGENT_RECENT_MS)
    .sort((a, b) => rank(a) - rank(b) || (a.place ?? 0) - (b.place ?? 0) || lastActive(b) - lastActive(a));
  let shown = ranked.slice(0, SUBAGENT_ROWS);
  const kept = ranked.find((a) => a.id === keep);
  if (kept && !shown.includes(kept)) shown = [...shown.slice(0, SUBAGENT_ROWS - 1), kept];
  return { shown, hidden: agents.length - shown.length };
}

/**
 * How close together a fan-out's sessions are made. A batch was made one session after another (a
 * worktree, then the session, then the brief), so siblings land seconds apart; a minute is generous
 * for twelve worktrees on a large repository and still far shorter than the gap between two
 * dispatches a person makes by hand.
 */
export const FAN_OUT_GAP_MS = 60_000;

/** One session drawn as a sidebar row. */
export type SessionRow = {
  kind: "session";
  /** The session's id. */
  id: string;
  item: Item;
  /** The session's row, when this window holds one. */
  session: SessionListRow | undefined;
  /** The item's title: what a rename in the sidebar or a pane bar changes. */
  title: string;
  spaceId: string;
  status: SessionStatus | undefined;
  unread: boolean;
  /** Started by a schedule (a durable run's session). */
  scheduled: boolean;
  /** When its conversation last moved — a prompt, a reply, a turn ending — live. What rows are
   *  ordered by; selecting or reading a session leaves it alone. */
  at: number;
  createdAt: number;
  /** How many of its sub-agents are waiting on a request, and the one that has waited longest — said
   *  on this row, and answered in its Agents tab, rather than as rows of their own in Needs you. */
  agentsWaiting: number;
  firstWaiting: string | null;
};

/** A fan-out's sessions, drawn as ONE row that unfolds to them. */
export type FanOutRow = {
  kind: "fan-out";
  id: string;
  /** The first session's title — the brief the batch was started on. */
  title: string;
  spaceId: string;
  /** Newest first. */
  sessions: SessionRow[];
  at: number;
  tally: Tally;
};

export type ListRow = SessionRow | FanOutRow;

/**
 * Whether two rows draw the same. The rows are rebuilt on every store write the sidebar reads — an
 * event in any one session moves `sessions` — so a row's object is new on every write while what it
 * says almost never is. A row's view compares with this instead of by identity, so a write redraws
 * the rows it changed and not the 170 beside them, which a list being scrolled while agents work
 * cannot afford.
 */
export function sameRow(a: ListRow, b: ListRow): boolean {
  if (a === b) return true;
  if (a.kind === "session" && b.kind === "session") {
    return a.id === b.id && a.item === b.item && a.session === b.session && a.title === b.title && a.spaceId === b.spaceId
      && a.status === b.status && a.unread === b.unread && a.scheduled === b.scheduled && a.at === b.at && a.createdAt === b.createdAt
      && a.agentsWaiting === b.agentsWaiting && a.firstWaiting === b.firstWaiting;
  }
  if (a.kind === "fan-out" && b.kind === "fan-out") {
    return a.id === b.id && a.title === b.title && a.spaceId === b.spaceId && a.at === b.at
      && a.tally.waiting === b.tally.waiting && a.tally.running === b.tally.running && a.tally.failed === b.tally.failed && a.tally.unread === b.tally.unread
      && a.sessions.length === b.sessions.length && a.sessions.every((s, i) => sameRow(s, b.sessions[i]!));
  }
  return false;
}

/** What is going on among some sessions, by state. */
export type Tally = { waiting: number; running: number; failed: number; unread: number };

/** The tally in words, most urgent first: "2 waiting on you", "1 failed", "3 running", "1 unread". */
export function tallyWords(t: Tally): string[] {
  return [
    t.waiting > 0 ? `${t.waiting} waiting on you` : "",
    t.failed > 0 ? `${t.failed} failed` : "",
    t.running > 0 ? `${t.running} running` : "",
    t.unread > 0 ? `${t.unread} unread` : "",
  ].filter(Boolean);
}

// Needs you and the helpers it reads moved to `@realm/view` (Plan 28), where realm-server runs the
// same rule for Realm Mobile. Re-exported, so this module still says everything the sidebar draws.
export {
  isChild, liveItems, needsYou, nestChildren, rootLeadOf, sessionOf, spaceOfSession,
  type NeedsYouRow, type NestableRow, type Nested,
} from "@realm/view";

/** The agent most of these sessions run on — the one a list of them need not keep naming. Ties go to
 *  the agent seen first. Null for no sessions. */
export function spaceUsualAgent(rows: readonly { session: Pick<Session, "agentKind"> | undefined }[]): Session["agentKind"] | null {
  const counts = new Map<Session["agentKind"], number>();
  let best: Session["agentKind"] | null = null;
  for (const r of rows) {
    const kind = r.session?.agentKind;
    if (!kind) continue;
    const n = (counts.get(kind) ?? 0) + 1;
    counts.set(kind, n);
    if (best === null || n > counts.get(best)!) best = kind;
  }
  return best;
}

/**
 * Sub-agents waiting on a request, by the listed lead they roll up to: how many, and the one that has
 * waited longest. A sub-agent whose lead is not a row this window lists is not here — it keeps a
 * Needs you row of its own (`needsYou`), so no request is ever left with nowhere to be seen.
 */
export function agentsWaiting(s: SidebarState, listed: ReadonlySet<string> = listedIds(s)): Map<string, { count: number; first: string; since: number }> {
  const out = new Map<string, { count: number; first: string; since: number }>();
  for (const [id, status] of Object.entries(s.sessionStatus)) {
    if (status !== "waiting_permission") continue;
    const session = sessionOf(s, id);
    if (!session || !isChild(session)) continue;
    const lead = rootLeadOf(s, session);
    if (!lead || !listed.has(lead)) continue;
    const since = s.sessionUpdatedAt[id] ?? session.updatedAt;
    const held = out.get(lead);
    if (!held) out.set(lead, { count: 1, first: id, since });
    else out.set(lead, { count: held.count + 1, ...(since < held.since ? { first: id, since } : { first: held.first, since: held.since }) });
  }
  return out;
}

/**
 * Every session the sidebar lists as a row, in any space of any profile.
 *
 * A row is a live session ITEM: an archived session is put away (it is on its space's page), the
 * quick chat has no item at all, and a sub-agent is its lead's business (`nestChildren`) — unless its
 * lead is gone, when it is a row like any other. The item's title is the
 * row's, because a rename in the sidebar changes the item and not the session.
 */
export function listedSessions(s: SidebarState): SessionRow[] {
  // A teammate's chat and the sessions it started are listed under the teammate (TeamSection), once.
  return nestChildren(sessionRows(s)).map((n) => n.row).filter((r) => !r.item.archived && !r.session?.teammateId);
}

/** A session item as a row, with the live facts laid over it. `waiting` and `atWork` are
 *  `agentsWaiting`'s and `agentsAtWork`'s answers, for a caller building many rows at once. */
export function sessionRowOf(s: SidebarState, item: Item, waiting: ReturnType<typeof agentsWaiting> = agentsWaiting(s),
  atWork: ReadonlySet<string> = agentsAtWork(s)): SessionRow {
  const session = sessionOf(s, item.refId);
  const scheduled = session?.dispatchedBy?.kind === "run";
  return {
    kind: "session", id: item.refId, item, session,
    title: item.title || session?.title || "",
    spaceId: s.sessionSpace[item.refId] ?? item.spaceId,
    status: s.sessionStatus[item.refId] ?? session?.status,
    // A run nobody has opened is unread, as on the Scheduled page; a session somebody started is not.
    unread: session ? (scheduled ? runUnread(session) : isUnread(session)) && !atWork.has(item.refId) : false,
    scheduled,
    at: s.sessionActivityAt[item.refId] ?? session?.activityAt ?? item.createdAt,
    createdAt: session?.createdAt ?? item.createdAt,
    agentsWaiting: waiting.get(item.refId)?.count ?? 0,
    firstWaiting: waiting.get(item.refId)?.first ?? null,
  };
}

/**
 * Every session item the window holds, put away or not, each once — sub-agents included. Archived
 * rows are here so that an agent under an archived lead stays under it rather than surfacing as a
 * row of its own. The window's own list is trusted for its spaces, as in `liveItems`; the quick chat
 * has no item.
 */
export function sessionRows(s: SidebarState): SessionRow[] {
  const waiting = agentsWaiting(s);
  const atWork = agentsAtWork(s);
  return sessionItems(s).map((item) => sessionRowOf(s, item, waiting, atWork));
}

/** The tally of some rows: their live states, and the read mark where nothing louder is showing. */
export function tallyOf(rows: readonly SessionRow[]): Tally {
  const t: Tally = { waiting: 0, running: 0, failed: 0, unread: 0 };
  for (const r of rows) {
    if (r.status === "waiting_permission" || r.agentsWaiting > 0) t.waiting++;
    else if (r.status === "running") t.running++;
    else if (r.status === "error") t.failed++;
    else if (r.unread) t.unread++;
  }
  return t;
}

/** A fan-out's sibling: a session the user dispatched with no agent behind it. */
const fanOutCandidate = (r: SessionRow): boolean =>
  r.session?.dispatchedBy?.kind === "user-dispatch" && r.session.dispatchedBy.sessionId === null;

/**
 * How much a row asks for a look: waiting on you or failed, then working, then the rest. A list in
 * this order shows what needs you before what is merely recent — a session working for an hour last
 * moved when it started, and ordering by that alone would bury it.
 *
 * Unread is NOT a rank. Opening a session reads it, and a rank that reading changes is a row that
 * jumps away from under the click that selected it; the ring on the row says it is unread.
 */
export function attentionRank(r: ListRow): number {
  if (r.kind === "fan-out") {
    const t = r.tally;
    return t.waiting + t.failed > 0 ? 0 : t.running > 0 ? 1 : 2;
  }
  // A lead whose sub-agents wait is waiting on you too: the request is answered from it.
  if (r.status === "waiting_permission" || r.status === "error" || r.agentsWaiting > 0) return 0;
  return r.status === "running" ? 1 : 2;
}

/**
 * One space's rows — what needs you first, then by when each last moved (`attentionRank`) — with a
 * fan-out folded into one row.
 *
 * There is no fan-out record: a batch is several sessions made in a row, each dispatched by the user
 * (`dispatchedBy: user-dispatch`), one agent kind, seconds apart. Those are what fold together — two
 * or more siblings each made within `FAN_OUT_GAP_MS` of the last. A single dispatched session stays a
 * row of its own.
 */
export function spaceRows(rows: readonly SessionRow[]): ListRow[] {
  const byCreation = rows.filter(fanOutCandidate).sort((a, b) => a.createdAt - b.createdAt);
  const clusters: SessionRow[][] = [];
  for (const r of byCreation) {
    const run = clusters[clusters.length - 1];
    const prev = run?.[run.length - 1];
    if (run && prev && prev.spaceId === r.spaceId && prev.session?.agentKind === r.session?.agentKind
      && r.createdAt - prev.createdAt <= FAN_OUT_GAP_MS) run.push(r);
    else clusters.push([r]);
  }
  const folded = new Set<string>();
  const out: ListRow[] = [];
  for (const run of clusters) {
    if (run.length < 2) continue;
    for (const r of run) folded.add(r.id);
    const sessions = [...run].sort((a, b) => b.at - a.at);
    out.push({ kind: "fan-out", id: `fan-out:${run[0]!.id}`, title: run[0]!.title, spaceId: run[0]!.spaceId,
      sessions, at: sessions[0]!.at, tally: tallyOf(sessions) });
  }
  for (const r of rows) if (!folded.has(r.id)) out.push(r);
  return out.sort((a, b) => attentionRank(a) - attentionRank(b) || b.at - a.at);
}

/** Rows by space, each space's folded and ordered by `spaceRows`. */
export function rowsBySpace(rows: readonly SessionRow[]): Map<string, ListRow[]> {
  const grouped = new Map<string, SessionRow[]>();
  for (const r of rows) {
    const held = grouped.get(r.spaceId);
    if (held) held.push(r); else grouped.set(r.spaceId, [r]);
  }
  return new Map([...grouped].map(([id, list]) => [id, spaceRows(list)]));
}

/** The rows a space's Sessions list shows: the ones that moved last, a fan-out folded into one. */
export function newestRows(rows: readonly SessionRow[], limit = SECTION_ROWS): ListRow[] {
  return spaceRows(rows).sort((a, b) => b.at - a.at).slice(0, limit);
}

/**
 * A space's rows cut by the sections the person filed them under: each section by name with its rows,
 * then the rows in none, for the plain list. A section holding no row is not a section any more, so
 * it is never returned empty.
 */
export function splitBySection<R extends { item: Pick<Item, "section"> }>(rows: readonly R[]): { sections: [string, R[]][]; rest: R[] } {
  const sections = new Map<string, R[]>();
  const rest: R[] = [];
  for (const r of rows) {
    const name = r.item.section;
    if (!name) rest.push(r);
    else if (sections.has(name)) sections.get(name)!.push(r);
    else sections.set(name, [r]);
  }
  return { sections: [...sections].sort(([a], [b]) => a.localeCompare(b)), rest };
}

/** The sections of a space that the sidebar shows, by name: the ones a live session's row is in. */
export function sectionNames(items: readonly Pick<Item, "spaceId" | "kind" | "archived" | "section">[], spaceId: string): string[] {
  const names = new Set<string>();
  for (const i of items) if (i.spaceId === spaceId && i.kind === "session" && !i.archived && i.section) names.add(i.section);
  return [...names].sort((a, b) => a.localeCompare(b));
}

/** The two sides of a space's Sessions | Scheduled switch. */
export type SessionSide = "sessions" | "scheduled";

/** A space's rows by side: the runs a schedule started on Scheduled, everything else (a fan-out
 *  included, which no schedule starts) on Sessions. Each keeps the order it was given. */
export function splitBySide(rows: readonly ListRow[]): Record<SessionSide, ListRow[]> {
  const out: Record<SessionSide, ListRow[]> = { sessions: [], scheduled: [] };
  for (const r of rows) out[r.kind === "session" && r.scheduled ? "scheduled" : "sessions"].push(r);
  return out;
}

/** Whether a side not showing has something new on it: a row unread and resting, that Needs you
 *  (`asking`) is not already listing. For a run, unread counts one never opened (`sessionRowOf`). */
export function newRunsOn(rows: readonly ListRow[], asking: ReadonlySet<string>): boolean {
  const fresh = (r: SessionRow) => r.unread && r.status !== "running" && r.status !== "waiting_permission" && !asking.has(r.id);
  return rows.some((r) => (r.kind === "session" ? fresh(r) : r.sessions.some(fresh)));
}

/**
 * The Recent lens: the profile's rows across all its spaces, by last activity, cut into days. A
 * session still at work — or stopped on a question — is active now, whenever its status last moved.
 */
export function recentDays(rows: readonly SessionRow[], now: number): DayGroup<ListRow>[] {
  const folded = [...rowsBySpace(rows).values()].flat();
  const live = (r: ListRow) => (r.kind === "fan-out" ? r.tally.running + r.tally.waiting > 0 : r.status === "running" || r.status === "waiting_permission");
  return groupByDay(folded, (r) => (live(r) ? Math.max(r.at, now) : r.at), now);
}

/** A row Running lists: a session of the profile at work now. */
export type RunningRow = {
  session: SessionListRow;
  title: string;
  spaceId: string;
  /** When the work the row stands for began: its own turn, or, for a lead resting while its
   *  sub-agents work, the earliest of theirs. Null when that start was not heard (a turn already under
   *  way when the window read the list): no clock is better than a guessed one. */
  since: number | null;
  /** Its own turn is under way. False for a lead listed only for its sub-agents' work. */
  working: boolean;
  /** How many of its sub-agents are at work — said on this row, never as rows of their own. */
  agentsWorking: number;
};

/**
 * Running: every session of the window's profile at work right now, in any of its spaces — the one
 * thing Needs you leaves out. The rail marks every space from these; the tray lists only the spaces
 * the sidebar is not already showing. The longest-running first, so a row that joins lands at the foot and
 * the rows above it hold still.
 *
 * Only `running`: a session stopped on a question is waiting on you and is in Needs you instead, so
 * the two lists never hold one session at once. The profile on screen only: unlike a question, work
 * in another profile asks nothing of you, and that profile's own window says it.
 *
 * A sub-agent at work is its lead's business, as its request is: it is a count on the lead's row, and
 * the lead is listed for it even while the lead itself rests (`working: false`). A sub-agent whose
 * lead the window does not hold is a row of its own. A row needs a live item to open: a session put
 * away, or the quick chat, has none. `turnSince` is `AppState.sessionTurnSince`.
 */
export function runningRows(s: SidebarState, turnSince: Readonly<Record<string, number>>): RunningRow[] {
  const mine = new Set(s.spaces.filter((sp) => sp.profileId === s.activeProfileId).map((sp) => sp.id));
  const titles = new Map<string, string>();
  for (const item of liveItems(s)) if (item.kind === "session") titles.set(item.refId, item.title);
  const rows = new Map<string, RunningRow>();
  /** When each row's sessions last moved: the order among rows whose turns began unheard, never a clock. */
  const moved = new Map<string, number>();
  for (const [id, status] of Object.entries(s.sessionStatus)) {
    if (status !== "running" || id === s.quickChatId) continue;
    const session = sessionOf(s, id);
    if (!session) continue;
    const since = turnSince[id] ?? null;
    const lead = isChild(session) ? rootLeadOf(s, session) : null;
    const asAgent = lead !== null && titles.has(lead);
    // A lead stopped on a question, or failed, is Needs you's row; its sub-agent's work is not a reason
    // to list it here a second time.
    if (asAgent && (s.sessionStatus[lead] === "waiting_permission" || s.sessionStatus[lead] === "error")) continue;
    const rowId = asAgent ? lead : id;
    const rowSession = asAgent ? sessionOf(s, lead) : session;
    if (!rowSession || !titles.has(rowId) || rowId === s.quickChatId) continue;
    const spaceId = spaceOfSession(s, rowSession);
    if (!mine.has(spaceId)) continue;
    const row: RunningRow = rows.get(rowId) ?? { session: rowSession, title: titles.get(rowId) || rowSession.title, spaceId,
      since: Infinity, working: false, agentsWorking: 0 };
    if (asAgent) {
      row.agentsWorking++;
      // The earliest of its sub-agents' turns; one whose start is unknown makes the earliest unknown.
      if (!row.working) row.since = row.since === null || since === null ? null : Math.min(row.since, since);
    } else {
      row.working = true;
      row.since = since;
    }
    rows.set(rowId, row);
    moved.set(rowId, Math.min(moved.get(rowId) ?? Infinity, s.sessionUpdatedAt[id] ?? session.updatedAt));
  }
  // A turn whose start was not heard began before the window read the list, so before any it heard.
  const unheard = (r: RunningRow) => (r.since === null ? 0 : 1);
  const at = (r: RunningRow) => r.since ?? moved.get(r.session.id) ?? 0;
  return [...rows.values()].sort((a, b) => unheard(a) - unheard(b) || at(a) - at(b) || a.session.id.localeCompare(b.session.id));
}

/** How long a row has been at work, for its far end: seconds while that is all it is, then minutes,
 *  then hours and minutes — "12s", "4m", "1h 3m". Past the first minute it changes once a minute, so a
 *  list of them costs a repaint a minute rather than one a second. */
export function runningFor(ms: number): string {
  const secs = Math.max(0, Math.floor(ms / 1000));
  if (secs < 60) return `${secs}s`;
  const mins = Math.floor(secs / 60);
  if (mins < 60) return `${mins}m`;
  return `${Math.floor(mins / 60)}h ${mins % 60}m`;
}

/** How long until `runningFor` reads differently for any of these start times: the next whole second
 *  while one is under a minute, else the next whole minute of whichever turns over first. */
export function nextRunningTick(sinces: readonly number[], now: number): number {
  let next = Infinity;
  for (const since of sinces) {
    const ms = Math.max(0, now - since);
    const step = ms < 60_000 ? 1000 : 60_000;
    next = Math.min(next, step - (ms % step));
  }
  return next;
}

/** The words Needs you reads a row's state out in. */
export const NEEDS_YOU_LABEL = { waiting_permission: "waiting on you", error: STATUS_LABEL.error } as const;

/** How many sessions in a profile's spaces are waiting on a permission or a question. */
export function profileWaiting(s: SidebarState, profileId: string): number {
  const mine = new Set(s.spaces.filter((sp) => sp.profileId === profileId).map((sp) => sp.id));
  let n = 0;
  for (const [id, st] of Object.entries(s.sessionStatus)) {
    if (st === "waiting_permission" && id !== s.quickChatId && mine.has(s.sessionSpace[id] ?? "")) n++;
  }
  return n;
}

/** The profile's pinned items across its spaces, in the order of the spaces and then their own. */
export function pinnedItems(s: SidebarState, spaces: readonly Space[]): Item[] {
  const order = new Map(spaces.map((sp, i) => [sp.id, i]));
  return liveItems(s)
    .filter((i) => i.pinned && order.has(i.spaceId))
    .sort((a, b) => order.get(a.spaceId)! - order.get(b.spaceId)! || a.sortOrder - b.sortOrder);
}

/**
 * The profile's spaces in rail order: the order they were arranged in by hand, or — with
 * Settings ▸ General ▸ Sidebar's "Sort spaces by activity" on — a space with something waiting
 * first, then whichever moved most recently (`spaceActivity`). A sorted copy: turning the setting
 * off lands on the hand-made order, untouched.
 */
export function orderSpaces(spaces: readonly Space[], byActivity: boolean, s: Pick<SidebarState, "sessionStatus" | "sessionSpace" | "sessionActivityAt">): Space[] {
  if (!byActivity) return [...spaces];
  const score = (id: string) => spaceActivity(s.sessionStatus as Record<string, SessionStatus>, s.sessionSpace as Record<string, string>,
    s.sessionActivityAt as Record<string, number>, id);
  return [...spaces].sort((a, b) => score(b.id) - score(a.id));
}

/**
 * The whole home's order after dropping `from` onto `to`'s place, both in the same profile.
 *
 * `reorderSpaces` takes every space's order, and a tile drag only ever moves one profile's: this
 * rewrites that profile's slots in place, so a drag in one profile never resequences another.
 */
export function reorderWithin(all: readonly Space[], within: readonly Space[], from: string, to: string): string[] | null {
  const ids = within.map((sp) => sp.id);
  const fromIdx = ids.indexOf(from), toIdx = ids.indexOf(to);
  if (fromIdx < 0 || toIdx < 0 || from === to) return null;
  ids.splice(fromIdx, 1); ids.splice(toIdx, 0, from);
  const scoped = new Set(ids);
  let n = 0;
  return all.map((sp) => (scoped.has(sp.id) ? ids[n++]! : sp.id));
}

/** A computer a session runs on, as "Where it runs" heads its group. */
export type SessionHost = { id: string; label: string };

export const LOCAL_HOST: SessionHost = { id: "local", label: "This Mac" };

/**
 * Where a session runs. Sessions carry no host yet, so every one runs on this Mac; when they do, this
 * is the one function that reads it.
 */
export function hostOf(_row: SessionRow): SessionHost {
  return LOCAL_HOST;
}

/** A space's rows by the computer each runs on, this Mac first and the rest in the order first seen. */
export function rowsByHost(rows: readonly SessionRow[]): { host: SessionHost; rows: SessionRow[] }[] {
  const groups = new Map<string, { host: SessionHost; rows: SessionRow[] }>();
  for (const r of rows) {
    const host = hostOf(r);
    const held = groups.get(host.id);
    if (held) held.rows.push(r); else groups.set(host.id, { host, rows: [r] });
  }
  return [...groups.values()].sort((a, b) => Number(b.host.id === LOCAL_HOST.id) - Number(a.host.id === LOCAL_HOST.id));
}

/**
 * The sessions a teammate started in its space, put away ones left out: what "Group sessions by ›
 * Teammate" lists under its row. Its chat is the row itself, and a sub-agent stays under its lead.
 */
export function teammateSessionRows(s: SidebarState, teammateId: string): SessionRow[] {
  // Nested among its own sessions only: one started from its chat is a row here, not the chat's child.
  const own = sessionRows(s).filter((r) => r.session?.teammateId === teammateId && !r.session.teammateHome);
  return nestChildren(own).map((n) => n.row).filter((r) => !r.item.archived);
}
