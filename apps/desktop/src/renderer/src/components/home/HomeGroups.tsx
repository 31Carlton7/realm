import { AGENT_META, type SessionListRow } from "@realm/contracts";
import { Icon, TeammateIcon } from "@realm/ui";
import { useEffect, useMemo, useRef, useState } from "react";
import { useApp, type PermissionDecision } from "../../state/store";
import { useTranscriptHold } from "../../state/use-transcript-hold";
import { AnswerHere } from "../../panes/session/AnswerHere";
import type { PendingPermission } from "../../panes/session/transcript-model";
import { useDissolve } from "../ScrollFades";
import { SessionGlyph } from "../sidebar/SidebarGlyphs";
import { useNow, useSidebarState } from "../sidebar/use-sidebar-model";
import { PhoneCard, usePhoneCard } from "./PhoneCard";
import { HOME_ROWS, answersHere, finishedWords, homeGroups, progressWords, rowCanAllow, startedWords, summaryOf, subjectOf, waitingWords, type HomeRow, type Subject } from "./home-model";

const NO_IDS: readonly string[] = [];

/**
 * The home under a fresh prompter: Needs your OK, Working on it, Ready for you. Each group shows its
 * first three rows and "Show all N" for the rest, and a group with nothing in it is not drawn, so with
 * all three empty the landing is the greeting and the ask box alone. Off under Settings ▸ App ▸ Start
 * screen, which keeps that landing for good. Under the groups, once setup's first session has had an
 * answer, the iPhone card.
 */
export function HomeGroups() {
  const home = useApp((s) => s.home);
  const state = useSidebarState();
  const turnSince = useApp((s) => s.sessionTurnSince);
  const groups = useMemo(() => homeGroups(state, turnSince), [state, turnSince]);
  const scroller = useRef<HTMLDivElement>(null);
  useDissolve(scroller);
  const waiting = useMemo(() => groups.needs.filter((r) => r.state === "waiting").map((r) => r.id), [groups]);
  const pending = usePending(home === "plain" ? waiting : NO_IDS);
  const phone = usePhoneCard();
  if (home !== "plain" || (groups.needs.length + groups.working.length + groups.ready.length === 0 && !phone.shown)) return null;
  return (
    <div ref={scroller} className="home-groups" role="region" aria-label="What's waiting">
      <HomeGroup name="Needs your OK" rows={groups.needs} pending={pending} />
      <HomeGroup name="Working on it" rows={groups.working} pending={pending} />
      <HomeGroup name="Ready for you" rows={groups.ready} pending={pending} />
      {phone.shown && <PhoneCard pairing={phone.pairing} setPairing={phone.setPairing} />}
    </div>
  );
}

/** Each waiting session's pending requests, read from its transcript, which is opened for it when no
 *  pane has: the request is what the row's words and its Allow are about (`ApprovalStack`'s way). */
function usePending(ids: readonly string[]): Record<string, readonly PendingPermission[] | undefined> {
  const openSession = useApp((s) => s.openSession);
  const run = useApp((s) => s.run);
  // The same object until a request arrives or is answered: the transcripts change on every word.
  const last = useRef<Record<string, readonly PendingPermission[] | undefined>>({});
  const pending = useApp((s) => {
    const prev = last.current;
    let same = Object.keys(prev).length === ids.length;
    const next: Record<string, readonly PendingPermission[] | undefined> = {};
    for (const id of ids) {
      next[id] = s.transcripts[id]?.t.pendingPermissions;
      if (!(id in prev) || prev[id] !== next[id]) same = false;
    }
    if (same) return prev;
    last.current = next;
    return next;
  });
  useTranscriptHold(...ids);
  const asked = useRef(new Set<string>());
  useEffect(() => {
    for (const id of Object.keys(pending)) {
      if (pending[id] !== undefined || asked.current.has(id)) continue;
      asked.current.add(id);
      run(() => openSession(id));
    }
  }, [pending, openSession, run]);
  return pending;
}

function HomeGroup({ name, rows, pending }: { name: string; rows: readonly HomeRow[]; pending: Record<string, readonly PendingPermission[] | undefined> }) {
  const [open, setOpen] = useState(false);
  if (rows.length === 0) return null;
  const shown = open ? rows : rows.slice(0, HOME_ROWS);
  return (
    <section className="home-group" aria-label={name}>
      <h2 className="home-head" data-on-picture="">{name}</h2>
      <div className="home-well">
        {shown.map((r) => <HomeItem key={r.id} row={r} pending={pending[r.id]} />)}
        {rows.length > HOME_ROWS && (
          <button type="button" className="home-more" aria-expanded={open} onClick={() => setOpen((v) => !v)}>
            {open ? "Show fewer" : `Show all ${rows.length}`}
          </button>
        )}
      </div>
    </section>
  );
}

function HomeItem({ row, pending }: { row: HomeRow; pending: readonly PendingPermission[] | undefined }) {
  const spaces = useApp((s) => s.spaces);
  const activeSpaceId = useApp((s) => s.activeSpaceId);
  const teammates = useApp((s) => s.teammates[row.spaceId]);
  const progress = useApp((s) => (row.state === "running" ? s.sessionPlanProgress[row.id] : undefined));
  const revealSession = useApp((s) => s.revealSession);
  const run = useApp((s) => s.run);
  const now = useNow();
  const [answering, setAnswering] = useState(false);
  const disclose = useRef<HTMLButtonElement>(null);
  const teammate = row.session.teammateId ? teammates?.find((t) => t.id === row.session.teammateId) : undefined;
  const who = teammate?.name ?? AGENT_META[row.session.agentKind].label;
  const space = spaces.find((sp) => sp.id === row.spaceId);
  const where = space && space.id !== activeSpaceId ? space.name : "";
  // A row that answers in place shows what its Allow would let happen, from the request's own fields.
  const answerable = row.state === "waiting" && !!pending?.length && pending.every(answersHere);
  const subject = answerable && pending?.[0] ? subjectOf(pending[0]) : null;
  const request = answerable && pending?.length === 1 && rowCanAllow(pending[0]!) ? pending[0]! : null;
  const words = row.state === "failed" ? "stopped, something went wrong"
    : row.state === "running" ? (progressWords(progress) ?? startedWords(row.at, now))
      : row.state === "unread" ? finishedWords(row.at, now)
        : subject ? (subject.kind === "command" ? "wants to run" : "wants to change") : waitingWords(pending);
  const said = `${who} ${words}${subject ? ` ${summaryOf(subject.text)}` : ""}`;
  const answerId = `home-answer-${row.id}`;
  return (
    <>
      <div className="home-item" data-state={row.state}>
        <button type="button" className="home-row" aria-label={`${row.title}${space ? ` in ${space.name}` : ""} — ${said}`}
          onClick={() => run(() => revealSession(row.id, row.spaceId))}>
          {teammate ? <TeammateIcon icon={teammate.icon} size={16} lead={teammate.lead} />
            : row.session.dispatchedBy?.kind === "run" ? <Icon name="clock" size={16} /> : <SessionGlyph />}
          <span className="home-row-text">
            <span className="home-row-title">{row.title}</span>
            <span className="home-row-line">
              {who} · {words}{subject && !request && <> <code className="home-row-subject">{summaryOf(subject.text)}</code></>}
            </span>
          </span>
          {where && <span className="home-row-where">{where}</span>}
        </button>
        {answerable && (
          <button ref={disclose} type="button" className="home-row-answer" aria-expanded={answering} aria-controls={answering ? answerId : undefined}
            aria-label={`Answer ${row.title} here`} title={answering ? "Hide the question" : "Answer here"}
            onClick={() => setAnswering((v) => !v)}>
            <Icon name="chevronRight" size={12} />
          </button>
        )}
        {request && subject && <RowAnswer session={row.session} title={row.title} request={request} subject={subject} />}
      </div>
      {answerable && answering && (
        <AnswerHere id={answerId} session={row.session} onLeave={() => { setAnswering(false); disclose.current?.focus(); }} />
      )}
    </>
  );
}

/** The whole command or file under the row, and the card's own Allow (once) and Deny beside it, sent
 *  through the same respond call. Always allow and every other answer stay on the card the chevron
 *  opens. A send that fails says so and keeps the buttons. */
function RowAnswer({ session, title, request, subject }: { session: SessionListRow; title: string; request: PendingPermission; subject: Subject }) {
  const respondPermission = useApp((s) => s.respondPermission);
  const [sending, setSending] = useState(false);
  const [failed, setFailed] = useState(false);
  const decide = (decision: PermissionDecision) => {
    setSending(true);
    setFailed(false);
    // Left disabled once sent: the row goes when the session moves on, as it does after the sidebar's answer.
    respondPermission(session.id, request.requestId, decision).catch(() => { setFailed(true); setSending(false); });
  };
  /* data-no-agent for the reason PermissionCard carries it: an agent able to press Allow here could
     approve the very request it is blocked on. */
  return (
    <div className="home-row-allow" role="group" aria-label={`Answer ${title}`} data-no-agent="home row answer">
      <code className="home-row-subject">{subject.text}</code>
      <span className="home-row-decide">
        <button type="button" className="btn sm ghost" disabled={sending} onClick={() => decide("deny")}>Deny</button>
        <button type="button" className="btn sm" disabled={sending} onClick={() => decide("allow")}>Allow</button>
      </span>
      {failed && <p className="home-row-failed" role="alert">Realm couldn't send your answer. Try again.</p>}
    </div>
  );
}
