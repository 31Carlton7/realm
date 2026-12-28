import { COMPUTER_ACCESSIBILITY_CARD, type DelegatedProgress, type SessionListRow } from "@realm/contracts";
import { isChild, liveItems, sessionOf, spaceOfSession } from "@realm/view";
import { isUnread } from "../../state/attention";
import { needsYouOf } from "../sidebar/use-sidebar-model";
import type { SidebarState } from "../sidebar/model";
import { optionsFor } from "../../panes/session/PermissionCard";
import { isPlanDecision } from "../../panes/session/PlanCard";
import { askCardFor } from "../../panes/session/QuestionCard";
import type { PendingPermission } from "../../panes/session/transcript-model";

/**
 * The home under a fresh prompter (4.0): what waits on the person, what is working and what finished
 * that they have not opened, across every space of the profile on screen. Pure, over the sidebar's own
 * slices, so which session lands in which group is testable without a DOM.
 *
 * A sub-agent is its lead's business everywhere else, and here it is never a row at all: its request is
 * counted on its lead's row in the sidebar and answered in the lead's Agents tab.
 */

/** How many rows a group shows before "Show all". */
export const HOME_ROWS = 3;

export type HomeRow = {
  id: string;
  session: SessionListRow;
  title: string;
  spaceId: string;
  /** What the row's quiet line says about it. */
  state: "waiting" | "failed" | "running" | "unread";
  /** Running: when its turn began, if that was heard. Unread: when it last moved. */
  at: number | null;
};

export type HomeGroups = { needs: HomeRow[]; working: HomeRow[]; ready: HomeRow[] };

export function homeGroups(s: SidebarState, turnSince: Readonly<Record<string, number>>): HomeGroups {
  const mine = new Set(s.spaces.filter((sp) => sp.profileId === s.activeProfileId).map((sp) => sp.id));
  const titles = new Map<string, string>();
  for (const item of liveItems(s)) if (item.kind === "session") titles.set(item.refId, item.title);
  const own = (session: SessionListRow | undefined): session is SessionListRow =>
    !!session && session.id !== s.quickChatId && !isChild(session) && mine.has(spaceOfSession(s, session));

  const needs: HomeRow[] = needsYouOf(s).filter((r) => own(r.session)).map((r) => ({
    id: r.session.id, session: r.session, title: r.title, spaceId: r.spaceId,
    state: r.status === "waiting_permission" ? "waiting" : "failed", at: r.since,
  }));

  const working: HomeRow[] = [];
  const ready: HomeRow[] = [];
  for (const [id, title] of titles) {
    const session = sessionOf(s, id);
    if (!own(session)) continue;
    const status = s.sessionStatus[id] ?? session.status;
    const row = { id, session, title: title || session.title, spaceId: spaceOfSession(s, session) };
    if (status === "running") working.push({ ...row, state: "running", at: turnSince[id] ?? null });
    else if (status !== "waiting_permission" && status !== "error" && isUnread(session)) {
      ready.push({ ...row, state: "unread", at: s.sessionActivityAt[id] ?? session.activityAt });
    }
  }
  // Newest first in both: the latest start, the latest finish. A start that was not heard began before
  // the window read the list, so before any it heard.
  working.sort((a, b) => (b.at ?? 0) - (a.at ?? 0) || a.id.localeCompare(b.id));
  ready.sort((a, b) => (b.at ?? 0) - (a.at ?? 0) || a.id.localeCompare(b.id));
  return { needs, working, ready };
}

/** What a permission asks to touch, read from the request's own fields and never from its title: a
 *  Codex request is titled by the agent's reason, which is not what an Allow would let run. */
export type Subject = { kind: "command" | "file"; text: string };

const FILE_KEYS = ["file_path", "notebook_path", "path"] as const;

export function subjectOf(p: PendingPermission): Subject | null {
  const command = p.input.command;
  if (typeof command === "string" && command.trim()) return { kind: "command", text: command.trim() };
  for (const k of FILE_KEYS) {
    const v = p.input[k];
    if (typeof v === "string" && v.trim()) return { kind: "file", text: v.trim() };
  }
  return null;
}

/** A request a home row can answer in place, under it: a question, or a permission whose command or
 *  file the row shows. A plan, a grant made in Settings, the sign-ins offer, and a permission that
 *  names nothing it would allow open the session instead. */
export function answersHere(p: PendingPermission): boolean {
  if (askCardFor(p)) return true;
  if (isPlanDecision(p) || p.toolName === COMPUTER_ACCESSIBILITY_CARD) return false;
  if (optionsFor(p.toolName, p.input).some((o) => o.turnsOnSignins || o.opensSignins)) return false;
  return subjectOf(p) !== null;
}

/** The longest command or file a row shows whole beside its Allow and Deny. The home is drawn down to
 *  the narrowest pane a split allows (`PANE_MIN`, 280px wide; it is hidden only by height). There the
 *  card is 232px, and the well's padding and the strip's inset (the title's start, the chevron's end)
 *  leave the command 180px: 25 characters of the code face at the meta size, 7.2px each, with Deny and
 *  Allow gone under it. Two lines there is as far as a row may grow, so 50. At 1440 wide the same text
 *  takes one line beside the buttons. */
export const ROW_ALLOW_MAX = 50;

/** A permission the row itself may answer: a command that is a single line short enough to show
 *  whole, so the Allow beside it never stands next to a part of what it allows. A file change is not
 *  answered here, because its row shows the path and not the change; it opens the session. A request
 *  that also grants a folder to write in says so only on its card, so it answers there. */
export function rowCanAllow(p: PendingPermission): boolean {
  if (askCardFor(p) || p.writeRoot || !answersHere(p)) return false;
  const subject = subjectOf(p);
  return subject?.kind === "command" && !/[\r\n]/.test(subject.text) && subject.text.length <= ROW_ALLOW_MAX;
}

/** What a row's quiet line shows of a command or file: a request of several lines gives its first and
 *  " …", so "cd web" over "pnpm test" never reads as one command, "cd web pnpm test". One line is
 *  returned as it is; the row's own ellipsis cuts a long one. */
export function summaryOf(text: string): string {
  const lines = text.split(/\r?\n/).filter((l) => l.trim() !== "");
  return lines.length > 1 ? `${lines[0]!.trimEnd()} …` : text.trim();
}

/** "3 of 7 done" while a checklist is under way. Null with none, an empty one, or one finished, which
 *  may be an earlier ask's; the row then says when it started. */
export function progressWords(progress: DelegatedProgress | undefined): string | null {
  if (!progress || progress.total === 0 || progress.done >= progress.total) return null;
  return `${progress.done} of ${progress.total} done`;
}

/** What the agent is waiting on, in the words a person would use. Undefined while its requests are
 *  still being read. */
export function waitingWords(pending: readonly PendingPermission[] | undefined): string {
  const p = pending?.[0];
  if (!p) return "is waiting on you";
  if (askCardFor(p)) return "has a question";
  if (isPlanDecision(p)) return "has a plan for you to look at";
  const subject = subjectOf(p);
  if (subject?.kind === "command") return "wants to run a command";
  if (subject?.kind === "file") return "wants to change a file";
  return "wants your OK";
}

/** "just started", "started 4 min ago", "started 2 hr ago"; "working" when the start was not heard. */
export function startedWords(since: number | null, now: number): string {
  if (since === null) return "working";
  const mins = Math.floor(Math.max(0, now - since) / 60_000);
  if (mins < 1) return "just started";
  if (mins < 60) return `started ${mins} min ago`;
  return `started ${Math.floor(mins / 60)} hr ago`;
}

/** "finished at 9:12 AM" today; "finished Dec 26" before. */
export function finishedWords(at: number | null, now: number): string {
  if (at === null) return "finished";
  const when = new Date(at);
  if (when.toDateString() === new Date(now).toDateString()) {
    return `finished at ${when.toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" })}`;
  }
  return `finished ${when.toLocaleDateString(undefined, { month: "short", day: "numeric" })}`;
}
