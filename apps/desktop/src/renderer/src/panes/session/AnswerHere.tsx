import { useEffect, type KeyboardEvent } from "react";
import type { SessionListRow } from "@realm/contracts";
import { useApp } from "../../state/store";
import { useTranscriptHold } from "../../state/use-transcript-hold";
import { PendingRequest, sessionAsker } from "./PendingRequest";
import { emptyTranscript } from "./transcript-model";
import { askCardFor } from "./QuestionCard";
import { isPlanDecision } from "./PlanCard";
import { RaiseToLead } from "../agents-tab/lead-access";

const NO_REQUESTS = emptyTranscript().pendingPermissions;

/**
 * The request cards a session is blocked on, answered away from its transcript — under its row in
 * Needs you, or on its card in its lead's Agents tab. The transcript is loaded here when no
 * pane ever opened it, which is the board's own way of drawing a pending request.
 *
 * Escape folds the card and answers nothing: in the transcript a card takes Escape as Deny, and a
 * person leaving a list they only looked at must never send one. A field being typed in keeps its
 * own Escape.
 */
export function AnswerHere({ id, session, asker, onLeave }: {
  id: string; session: SessionListRow;
  /** Who is asking, for the group's accessible name — where the session's own title is not the name
   *  the surface shows it by (a sub-agent's card is titled by its task). */
  asker?: string;
  onLeave: () => void;
}) {
  const loaded = useApp((s) => s.transcripts[session.id] !== undefined);
  const pending = useApp((s) => s.transcripts[session.id]?.t.pendingPermissions ?? NO_REQUESTS);
  const openSession = useApp((s) => s.openSession);
  const respondPermission = useApp((s) => s.respondPermission);
  const run = useApp((s) => s.run);
  const teammates = useApp((s) => s.teammates[session.spaceId]);
  useEffect(() => { if (!loaded) run(() => openSession(session.id)); }, [loaded, session.id, openSession, run]);
  useTranscriptHold(session.id);
  const onKeyDownCapture = (e: KeyboardEvent<HTMLDivElement>) => {
    if (e.key !== "Escape" || e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement) return;
    e.preventDefault(); e.stopPropagation();
    onLeave();
  };
  if (pending.length === 0) return null;
  // A sub-agent asking about each command can be given its lead's access from here, which answers
  // its first plain request too. A question or a plan is not a matter of access, so it never offers.
  const plain = pending.find((p) => !askCardFor(p) && !isPlanDecision(p));
  return (
    <div className="sb-need-answer" id={id} role="group" aria-label={`Waiting in ${asker ?? session.title}`} onKeyDownCapture={onKeyDownCapture}>
      {pending.map((p) => (
        <PendingRequest key={p.requestId} permission={p} asker={sessionAsker(session, teammates)} ownsEscape={false}
          onDecide={(...decision) => run(() => respondPermission(session.id, p.requestId, ...decision))} />
      ))}
      {plain && <RaiseToLead childId={session.id} requestId={plain.requestId} />}
    </div>
  );
}
