import { useCallback, useLayoutEffect, useRef } from "react";
import { AGENT_META, type AskAnswers, type Asker, type Session, type Teammate } from "@realm/contracts";
import type { PermissionDecision } from "../../state/store";
import { PermissionCard } from "./PermissionCard";
import { PlanDecision, isPlanDecision } from "./PlanCard";
import { QuestionCard, askCardFor } from "./QuestionCard";
import type { PendingPermission } from "./transcript-model";
import { useOnScreenMark } from "../../state/requests-on-screen";

/** Who a session's permission request comes from: the teammate whose session it is, else its agent. */
export function sessionAsker(session: Pick<Session, "agentKind" | "teammateId">, teammates: readonly Teammate[] = []): Asker {
  const teammate = session.teammateId ? teammates.find((t) => t.id === session.teammateId) : undefined;
  return { kind: "agent", name: teammate?.name ?? AGENT_META[session.agentKind].label, agent: session.agentKind };
}

/** A request drawn as a permission card, the one with Allow / Allow always / Deny: neither a question
 *  nor a plan's answer. */
export const isPermissionCard = (p: PendingPermission) => !askCardFor(p) && !isPlanDecision(p);

/**
 * One request an agent is blocked on, drawn as what it is.
 *
 * Everything arrives on the permission channel, and three different things travel on it: a question
 * (any agent's, or an MCP server's — its fields, and an answer of your own where one is offered), a
 * plan waiting to be approved (`ExitPlanMode`), and a permission proper (Allow / Allow always / Deny).
 * Which card a request gets is decided HERE, once, so every surface that answers in place — the
 * transcript, the sidebar's Needs you, Notifications — asks the same question in the same shape, with
 * the same keys.
 *
 * A question is told apart by its card (`askCardFor`), which Realm wrote, and never by the tool's
 * name alone or by the shape of its arguments: those are the agent's, and a permission that could be
 * made to look like a question would be one whose "answer" is an Allow.
 */
export function PendingRequest({ permission, asker, onDecide, autoFocus = false, enter = false, ownsEscape = true, leaving = false, chosen = false, onLeft }: {
  permission: PendingPermission;
  /** Who is asking a permission — the session's agent, or its teammate. A question carries its own. */
  asker?: Asker;
  /** `answers` only from a question: question id → what was chosen or typed. */
  onDecide: (d: PermissionDecision, answers?: AskAnswers) => void;
  autoFocus?: boolean;
  enter?: boolean;
  /** False on a surface whose Escape means "leave" — see the cards' own `ownsEscape`. */
  ownsEscape?: boolean;
  /** On its way out (`useLeavingRequests`): it takes no pointer, key or focus, and is read by nothing. */
  leaving?: boolean;
  /** Answered here, so its pressed option holds for a beat before it leaves. */
  chosen?: boolean;
  /** Its fold has ended, so it can go. */
  onLeft?: () => void;
}) {
  // Every card drawn here says when it is in view, so the approval popups leave out a request someone
  // can already see and answer (`ApprovalStack`).
  const onScreen = useOnScreenMark(permission.requestId);
  const wrap = useRef<HTMLDivElement | null>(null);
  const ref = useCallback((el: HTMLDivElement | null) => { wrap.current = el; onScreen(el); }, [onScreen]);
  // On its way out it folds from the height it stands at (`rl-request-fold`), and focus on it would
  // land on <body> when it goes, which nobody chose: it lets go now.
  useLayoutEffect(() => {
    const el = wrap.current;
    if (!leaving || !el) return;
    el.style.setProperty("--leave-h", `${el.offsetHeight}px`);
    if (el.contains(document.activeElement)) (document.activeElement as HTMLElement).blur();
  }, [leaving]);
  const card = askCardFor(permission);
  // A plan is not a permission. The plan itself is a block in the transcript already (mapped off the
  // same tool call), so this is only the answer to it.
  const drawn = card
    ? <QuestionCard card={card} autoFocus={autoFocus} enter={enter} ownsEscape={ownsEscape}
      onAnswer={(answers) => onDecide("allow", answers)} onSkip={() => onDecide("deny")} />
    : isPlanDecision(permission)
      ? <PlanDecision autoFocus={autoFocus} enter={enter} ownsEscape={ownsEscape} onDecide={(d) => onDecide(d)} />
      : <PermissionCard permission={permission} asker={asker} autoFocus={autoFocus} enter={enter} ownsEscape={ownsEscape} leaving={leaving} onDecide={(d) => onDecide(d)} />;
  // The wrapper is what the transcript column animates in (`.transcript-col > [data-enter]`) and out.
  return (
    <div ref={ref} className="pending-request" data-enter={enter || undefined}
      data-kind={isPermissionCard(permission) ? "permission" : undefined}
      data-leaving={leaving ? "" : undefined} data-chosen={leaving && chosen ? "" : undefined} inert={leaving} aria-hidden={leaving || undefined}
      onAnimationEnd={(e) => { if (leaving && e.target === e.currentTarget && e.animationName === "rl-request-fold") onLeft?.(); }}>
      {drawn}
    </div>
  );
}
