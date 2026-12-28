import { AGENT_META, sessionModeOf, type AgentKind, type DelegatedChild, type Environment, type Session, type SessionStatus, type Teammate } from "@realm/contracts";
import { Icon, TeammateIcon } from "@realm/ui";
import { writtenGoal } from "@realm/view";
import { useCallback, useEffect, useMemo, useRef, useState, type KeyboardEvent, type ReactNode } from "react";
import { EmptyState } from "../../components/EmptyState";
import { Spinner } from "../../components/Spinner";
import { useDissolve } from "../../components/ScrollFades";
import { useScrollMemory } from "../scroll-memory";
import type { FileLinkContext } from "../session/file-links";
import { useApp, useAppStore } from "../../state/store";
import { useTranscriptHold } from "../../state/use-transcript-hold";
import { harnessState, labelOf, useOpenChild } from "../session/DelegatedRuns";
import { Markdown } from "../session/Markdown";
import { PendingRequest } from "../session/PendingRequest";
import { runLabelFor } from "../session/run-label";
import { SubagentToolLedger, ToolCard } from "../session/ToolCard";
import { Transcript } from "../session/Transcript";
import { findToolNode, flattenRun, formatDuration, summarizeToolRun, withEnter, type ToolBlock, type ToolNode } from "../session/tool-group";
import { emptyTranscript, waitingToolIds, type Block, type UserBlock } from "../session/transcript-model";
import { useElapsed } from "../session/use-elapsed";
import { ReportFold } from "./ReportFold";
import { SubagentAccessChip } from "./lead-access";
import { SubagentBrief } from "./SubagentBrief";
import { SubagentModelMark, SubagentStatusPill } from "./StateMark";
import { childTitle, isLive, isTicking, sessionModelLabel, subagentElapsed, subagentState, type SubagentState } from "./subagent-state";

/**
 * One sub-agent, opened in its lead's Agents tab: what it is, where it stands, what it is doing and
 * what it came back with — beside the lead's transcript rather than over it, so the lead stays
 * readable and its prompter stays live while the sub-agent is looked at.
 *
 * Both kinds draw the same frame. A delegated child is a whole session, so its body is its own
 * transcript, drawn by the transcript's renderer and streaming as it does in a pane, with its
 * requests answerable in place and a footer that can message it, stop it, or open it as a session.
 * A harness's own `Task`/`Agent` has no session: its body is the calls it made under its launching
 * call, which are the whole of its visible working life, and nothing can be sent to it or stop it
 * alone — so its footer is not drawn rather than drawn dead (design.md: offer a capability only
 * where its owner has said it exists).
 *
 * Escape goes back to the overview. A request card in the transcript takes Escape as Deny, and a
 * person leaving a view they only looked at must never send one, so the viewer catches it first.
 */
export function SubagentViewer({ leadId, shown }: { leadId: string; shown: ShownSubagent | "pending" | "gone" }) {
  const showSubagent = useApp((s) => s.showSubagent);
  const onKeyDownCapture = (e: KeyboardEvent<HTMLElement>) => {
    if (e.key !== "Escape" || e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement) return;
    e.preventDefault(); e.stopPropagation();
    showSubagent(leadId, null);
  };
  if (shown === "pending" || shown === "gone") return <Lookup leadId={leadId} gone={shown === "gone"} onKeyDownCapture={onKeyDownCapture} />;
  return shown.kind === "harness"
    ? <HarnessView leadId={leadId} agentId={shown.id} onKeyDownCapture={onKeyDownCapture} />
    : <ChildView tabLeadId={leadId} leadId={shown.leadId} child={shown.child} onKeyDownCapture={onKeyDownCapture} />;
}

/** What the tab has been asked to show, resolved: a harness agent of the lead's, or a delegated
 *  child at any depth (`leadId` is the session that started it, which is whose runs say it is live). */
export type ShownSubagent = { kind: "harness"; id: string } | { kind: "child"; child: DelegatedChild; leadId: string };

/** Find a delegated child by session id among a lead's children and theirs. */
export function findChild(children: readonly DelegatedChild[], id: string, leadId: string): { child: DelegatedChild; leadId: string } | null {
  for (const c of children) {
    if (c.session.id === id) return { child: c, leadId };
    const deeper = c.children ? findChild(c.children, id, c.session.id) : null;
    if (deeper) return deeper;
  }
  return null;
}

/**
 * A lead's sub-agent by session id, at any depth, from the pages held, and read alone when no page
 * held has it (`loadSubagent`) rather than by reading the list again. `known` once there is an
 * answer: it was found, every one is held, or the lead said it is not one of its own. The list itself
 * is the caller's to load.
 */
export function useSubagent(leadId: string | null, id: string | null): { found: { child: DelegatedChild; leadId: string } | null; known: boolean } {
  const children = useApp((s) => (leadId ? s.subagents[leadId] : undefined));
  const allHeld = useApp((s) => (leadId ? (s.subagentsBefore[leadId] ?? null) === null : false));
  const missed = useApp((s) => (leadId && id ? s.subagentMisses[leadId]?.includes(id) ?? false : false));
  const loadSubagent = useApp((s) => s.loadSubagent);
  const run = useApp((s) => s.run);
  const found = useMemo(() => (leadId && id && children ? findChild(children, id, leadId) : null), [leadId, id, children]);
  const loaded = children !== undefined;
  const known = found !== null || (loaded && (allHeld || missed));
  useEffect(() => { if (leadId && id && loaded && !known) run(() => loadSubagent(leadId, id)); }, [leadId, id, loaded, known, loadSubagent, run]);
  return { found, known };
}

/** How many of a lead's sub-agents no page held has yet: 0 once every one is, null when the server
 *  does not count them. */
export function useUnheldSubagents(leadId: string): number | null {
  return useApp((s) => {
    if ((s.subagentsBefore[leadId] ?? null) === null) return 0;
    const total = s.subagentsTotal[leadId];
    return total === undefined ? null : Math.max(0, total - (s.subagents[leadId]?.length ?? 0));
  });
}

/**
 * A sub-agent opened as a session, read as its viewer reads it: its first message as the brief its
 * lead wrote, and once it has ended, its last as the report its lead collected. Nothing for any other
 * session. The sub-agent is found by its record among the children of the session that started it,
 * which a window that has not read that list yet asks for, as a delegation line does.
 */
export function useAsSubagent(session: Session | undefined, blocks: readonly Block[], status: SessionStatus): {
  brief: { text: string; node: ReactNode } | null; report: { id: string; failed: boolean } | null;
} {
  const id = session?.id ?? "";
  const leadId = session?.dispatchedBy?.sessionId ?? null;
  const loaded = useApp((s) => (leadId ? s.subagents[leadId] !== undefined : false));
  const own = useApp((s) => (leadId ? s.delegatedRuns[leadId]?.find((r) => r.sessionId === id) : undefined));
  const loadSubagents = useApp((s) => s.loadSubagents);
  const run = useApp((s) => s.run);
  useEffect(() => { if (leadId && !loaded) run(() => loadSubagents(leadId)); }, [leadId, loaded, loadSubagents, run]);
  const child = useSubagent(leadId, session ? id : null).found?.child ?? null;
  const brief = useAskedFor(child?.goal ?? null, blocks, { beside: id, environmentId: session?.environmentId ?? "", cwd: session?.cwd ?? "" });
  const state = child ? subagentState(child, status, own) : null;
  const failed = state === "failed" || state === "timeout";
  const report = useMemo(() => (child?.report && state && !isLive(state) ? { id, failed } : null), [child, state, id, failed]);
  return { brief, report };
}

/**
 * A sub-agent's brief, drawn in place of the message that carried it: the first thing it was sent
 * holds the goal its lead wrote, inside Realm's two lines round it, and the goal is what a person
 * came to read. Only that message, and only when it really holds the goal — anything else stays the
 * bubble. Its files open beside `beside`, in the sub-agent's own checkout.
 */
export function useAskedFor(goal: string | null, blocks: readonly Block[] | undefined,
  at: { beside: string; environmentId: string; cwd: string }, from?: BriefSource): { text: string; node: ReactNode } | null {
  const files = useCheckoutFiles(at.beside, at.environmentId, at.cwd);
  const env = useApp((s) => s.environments[at.environmentId]);
  const first = useMemo(() => blocks?.find((b): b is UserBlock => b.kind === "user") ?? null, [blocks]);
  const want = goal ? writtenGoal(goal) : "";
  const kind = from?.kind;
  const model = from?.model;
  const title = from?.title;
  const teammate = from?.teammate;
  return useMemo(() => (want && first?.text.includes(want)
    ? { text: first.text, node: <AskedFor text={want} files={files} env={env ? { path: env.path, branch: env.branch } : null}
      from={kind && model ? { kind, model, title, teammate } : undefined} /> }
    : null), [want, first, files, env, kind, model, title, teammate]);
}

function Frame({ leadId, title, state, elapsed, place, context, actions, foot, arriving, onArrived, children, onKeyDownCapture }: {
  leadId: string; title: string; state: SubagentState; elapsed: number; place?: number; context: string; actions?: ReactNode; foot?: ReactNode;
  /** The log was waited for: it opens with the page's rise when it comes, once. `onArrived` when the
   *  rise is over, so a tab shown again (which restarts a CSS animation) does not play it again. */
  arriving?: boolean; onArrived?: () => void; children: ReactNode;
  onKeyDownCapture: (e: KeyboardEvent<HTMLElement>) => void;
}) {
  return (
    <section className="subagent-view" aria-label={`Sub-agent: ${title}`} onKeyDownCapture={onKeyDownCapture}>
      <header className="subagent-view-head">
        <BackCrumbs leadId={leadId}>
          <Icon name="chevronRight" size={14} />
          <h2 className="subagent-view-title" title={`${title} · ${context}`}>{title}</h2>
        </BackCrumbs>
        <SubagentStatusPill state={state} elapsed={elapsed} place={place} />
        <span className="visually-hidden">{context}</span>
        <span className="subagent-view-head-actions">{actions}</span>
      </header>
      <div className="subagent-view-body" data-arriving={arriving || undefined}
        onAnimationEnd={arriving ? (e) => { if ((e.target as Element).parentElement === e.currentTarget) onArrived?.(); } : undefined}><SubagentToolLedger.Provider value>{children}</SubagentToolLedger.Provider></div>
      {foot}
    </section>
  );
}

/** The way back to all of them: the chevron, and the "Sub-agents" crumb, which goes the same way. */
function BackCrumbs({ leadId, children }: { leadId: string; children?: ReactNode }) {
  const showSubagent = useApp((s) => s.showSubagent);
  const back = () => showSubagent(leadId, null);
  return (
    <>
      <button type="button" className="subagent-ghost subagent-ghost-icon" aria-label="Back to sub-agents"
        title="Back to sub-agents" onClick={back}>
        <Icon name="chevronLeft" size={16} />
      </button>
      <div className="subagent-view-crumbs">
        <button type="button" className="subagent-ghost subagent-view-parent" onClick={back}>Sub-agents</button>
        {children}
      </div>
    </>
  );
}

/**
 * A tab restored on a sub-agent the window has not found yet. Until the lead's list and transcript
 * have answered, the head's way back over the loader, as the log's read shows it; once both have
 * answered without it, a line saying it is gone, never a body that spins on.
 */
function Lookup({ leadId, gone, onKeyDownCapture }: { leadId: string; gone: boolean; onKeyDownCapture: (e: KeyboardEvent<HTMLElement>) => void }) {
  const showSubagent = useApp((s) => s.showSubagent);
  return (
    <section className="subagent-view" aria-label="Sub-agent" onKeyDownCapture={onKeyDownCapture}>
      <header className="subagent-view-head"><BackCrumbs leadId={leadId} /></header>
      <div className="subagent-view-body">
        {gone
          ? <EmptyState icon="team" title="This sub-agent is gone"
            actions={<button type="button" className="btn primary" onClick={() => showSubagent(leadId, null)}>Back to sub-agents</button>}>
            It isn't in its session anymore.
          </EmptyState>
          : <div className="subagent-view-loading" role="status" aria-label="Finding this sub-agent"><Spinner size={32} /></div>}
      </div>
    </section>
  );
}

/** The log's closing row: what the run is doing while it works, the way back to the lead, and Stop
 *  at its end — one quiet row, as a settled run's line is in the lead's transcript. */
function BackToLead({ leadId, working, stop }: { leadId: string; working?: string | null; stop?: ReactNode }) {
  const lead = useApp((s) => s.sessions[leadId] ?? s.allSessions[leadId]);
  const showSubagent = useApp((s) => s.showSubagent);
  return (
    <div className="subagent-view-return">
      {working && <span className="msg-working"><span className="shimmer-text">{working}…</span></span>}
      <button type="button" className="subagent-ghost" onClick={() => showSubagent(leadId, null)}>
        <Icon name="chevronLeft" size={14} />Back to {lead?.title ?? "the parent session"}
      </button>
      {stop}
    </div>
  );
}

/** The session prompter's stop, for a sub-agent that is working or waiting on you. */
function StopButton({ id, title }: { id: string; title: string }) {
  const interruptSession = useApp((s) => s.interruptSession);
  const run = useApp((s) => s.run);
  return (
    <button type="button" className="composer-send" data-state="stop" title={`Stop ${title}`} aria-label={`Stop ${title}`}
      onClick={() => run(() => interruptSession(id))}>
      <svg className="stop-icon" width={10} height={10} viewBox="0 0 10 10" fill="currentColor" aria-hidden="true">
        <rect width={10} height={10} rx={2} />
      </svg>
    </button>
  );
}

/** What the viewer keeps per sub-agent under: its draft among the composer drafts and its log's
 *  scroll mark. Apart from its own session's pane, so the viewer and an opened session never write
 *  one draft twice, and a column of another width never takes the other's offset. */
export const subagentKey = (id: string) => `subagent:${id}`;

function Result({ id, text, failed }: { id: string; text: string; failed: boolean }) {
  return (
    <ReportFold id={id} text={text} failed={failed} viewer>
      <div className="subagent-view-report-body"><Markdown text={text} className="subagent-view-prose" /></div>
    </ReportFold>
  );
}

/** Where a child works: its worktree's branch, or the checkout it shares. Nothing where this window
 *  holds no environment for it — a "—" would be a claim. */
export function whereLabel(env: Environment | undefined): { text: string; branch: boolean; path: string } | null {
  if (!env) return null;
  if (env.kind === "primary") return { text: "primary checkout", branch: false, path: env.path };
  const name = env.branch ?? env.path.split("/").filter(Boolean).pop() ?? "";
  return name ? { text: name, branch: env.branch !== null, path: env.path } : null;
}

const NO_BLOCKS: readonly Block[] = [];
const NO_REQUESTS = emptyTranscript().pendingPermissions;

/** A delegated child: its own session's transcript, live, with its requests and a foot to act on it. */
function ChildView({ tabLeadId, leadId, child, onKeyDownCapture }: { tabLeadId: string; leadId: string; child: DelegatedChild; onKeyDownCapture: (e: KeyboardEvent<HTMLElement>) => void }) {
  const id = child.session.id;
  const live = useApp((s) => s.sessionStatus[id]);
  const own = useApp((s) => s.delegatedRuns[leadId]?.find((r) => r.sessionId === id));
  const transcript = useApp((s) => s.transcripts[id]?.t);
  const lead = useApp((s) => s.sessions[leadId] ?? s.allSessions[leadId]);
  const env = useApp((s) => s.environments[child.session.environmentId]);
  const probe = useApp((s) => s.agentProbe);
  const openSession = useApp((s) => s.openSession);
  const respondPermission = useApp((s) => s.respondPermission);
  const openSheet = useApp((s) => s.openSheet);
  const run = useApp((s) => s.run);
  // A child nobody has opened has no transcript in this window yet; the viewer is what reads it, and
  // from then on its events stream into it as they would into a pane. A read that fails says so in
  // the body, with Try again, rather than leaving the loader up. It joins a read already on its way
  // (a waiting sub-agent's card reads it too), and one that ends with no log, its tab closed under
  // it, is a failed read as well.
  const store = useAppStore();
  const loaded = transcript !== undefined;
  const [arriving, setArriving] = useState(!loaded);
  const [readFailed, setReadFailed] = useState(false);
  const [reads, setReads] = useState(0);
  useEffect(() => {
    if (loaded) return;
    let live = true;
    setReadFailed(false);
    openSession(id, { join: true }).then(
      () => { if (live && !store.getState().transcripts[id]) setReadFailed(true); },
      (e: unknown) => { console.error(e); if (live) setReadFailed(true); });
    return () => { live = false; };
  }, [loaded, id, openSession, store, reads]);
  useTranscriptHold(id);
  const state = subagentState(child, live, own);
  const ticking = isTicking(state);
  const runningFor = useElapsed(child.startedAt, ticking);
  const elapsed = ticking ? runningFor : subagentElapsed(child, state, Date.now());
  const kind = child.session.agentKind;
  const title = childTitle(child);
  const status = live ?? child.session.status;
  const teammate = useTeammateOf(leadId);
  const from = { kind, model: sessionModelLabel(kind, child.session.model, probe), title: lead?.title, teammate };
  const brief = useAskedFor(child.goal, transcript?.blocks, { beside: leadId, environmentId: child.session.environmentId, cwd: child.session.cwd }, from);
  const report = !isLive(state) ? child.report : null;
  const mode = sessionModeOf(child.session.permissionMode);
  const working = status === "running" ? runLabelFor(transcript?.run?.startedAt ?? 0, mode, false, undefined, transcript?.run?.runLabelPool).present : null;
  const stoppable = state === "held" || state === "working" || state === "waiting";
  // Stop sits at the end of the log's closing row; until there is a log, in the head beside Open.
  const stop = stoppable ? <StopButton id={id} title={title} /> : null;
  const result = report ? <Result id={id} text={report} failed={state === "failed" || state === "timeout"} /> : null;
  const afterMessages = <>
    {result}
    <BackToLead leadId={tabLeadId} working={working} stop={stop} />
  </>;
  const openChild = useOpenChild();
  return (
    <Frame leadId={tabLeadId} title={title} state={state} elapsed={elapsed} place={own?.place} onKeyDownCapture={onKeyDownCapture}
      arriving={arriving} onArrived={() => setArriving(false)}
      context={[`${from.model} on ${AGENT_META[kind].label}`, whereLabel(env)?.text].filter(Boolean).join(" · ")}
      actions={<>{!transcript && state !== "held" && stop}<button type="button" className="subagent-ghost subagent-ghost-icon subagent-view-open"
        aria-label="Open as session" title="Open as its own session" onClick={() => openChild(id)}>
        <Icon name="external" size={16} />
      </button></>}
      foot={<ChildFoot leadId={leadId} child={child} title={title} />}>
      {state === "held" ? <HeldLog goal={child.goal} from={from}>{afterMessages}</HeldLog>
        : transcript
        ? <Transcript transcript={transcript} sessionStatus={status} visible focused={false} cwd={child.session.cwd || null}
          mode={mode} requestsOwnEscape={false} brief={brief} scrollKey={subagentKey(id)}
          afterMessages={afterMessages} workingLine={false} collectedReport={report}
          onExpandPlan={(planId) => openSheet({ kind: "session-plan", sessionId: id, planId })}
          onDecide={(requestId, d, answers) => run(() => respondPermission(id, requestId, d, answers))} />
        : readFailed
          ? <FailedRead onRetry={() => setReads((n) => n + 1)}>{result}</FailedRead>
          : <div className="subagent-view-loading" role="status" aria-label="Reading its log"><Spinner size={32} /></div>}
    </Frame>
  );
}

/** A child in line for the Mac has no log yet: what it will be asked, and that nothing more is needed. */
function HeldLog({ goal, from, children }: { goal: string | null; from: BriefSource; children: ReactNode }) {
  const scroller = useRef<HTMLDivElement>(null);
  useDissolve(scroller);
  return (
    <div className="subagent-view-log" ref={scroller}>
      {goal && <AskedFor text={writtenGoal(goal)} from={from} />}
      <p className="subagent-view-empty">It starts by itself when its turn comes.</p>
      {children}
    </div>
  );
}

/** A read of a child's log that failed, with Try again, over the report its record carries. */
function FailedRead({ onRetry, children }: { onRetry: () => void; children: ReactNode }) {
  const scroller = useRef<HTMLDivElement>(null);
  useDissolve(scroller);
  return (
    <div className="subagent-view-failed" ref={scroller}>
      <EmptyState icon="alert" title="Couldn't read its log"
        actions={<button type="button" className="btn" onClick={onRetry}>Try again</button>}>
        Nothing it did is lost. Try again asks for it again.
      </EmptyState>
      {children}
    </div>
  );
}

/**
 * A line to the child, on the session prompter's dock and card. The draft is the store's, per
 * sub-agent, so it outlives a sibling being shown and the tab going. The field says, once its run has
 * ended, that the lead may never read the reply. Stop is on the log's closing row, or in the head
 * until the log is read; it asks nothing first — a stopped sub-agent keeps its transcript and its
 * lead is told a person stopped it.
 */
function ChildFoot({ leadId, child, title }: { leadId: string; child: DelegatedChild; title: string }) {
  const sendMessage = useApp((s) => s.sendMessage);
  const lead = useApp((s) => s.sessions[leadId] ?? s.allSessions[leadId]);
  const run = useApp((s) => s.run);
  const id = child.session.id;
  const slot = subagentKey(id);
  const text = useApp((s) => s.drafts[slot] ?? "");
  const setDraft = useApp((s) => s.setDraft);
  const consequence = child.outcome !== null ? ` If its run was already collected, ${lead?.title ?? "its lead"} will not see the reply.` : "";
  const send = () => {
    const t = text.trim();
    if (!t) return;
    run(async () => { await sendMessage(id, t); setDraft(slot, ""); });
  };
  return (
    <footer className="subagent-view-foot">
      <div className="composer-dock" data-layout="lifted">
        {/* data-no-agent: words sent in the user's name to an agent — an agent driving the window must
            not be able to instruct its sibling through here. */}
        <div className="composer subagent-view-compose" data-no-agent="message to a sub-agent">
          <input value={text} aria-label={`Message ${title}`} placeholder="Message this sub-agent" title={`Goes to this agent only.${consequence}`}
            onChange={(e) => setDraft(slot, e.target.value)}
            onKeyDown={(e) => { if (e.key === "Enter" && !e.nativeEvent.isComposing) { e.preventDefault(); send(); } }} />
          <SubagentAccessChip childId={id} />
          <button type="button" className="composer-send subagent-view-send" disabled={!text.trim()}
            aria-label={`Send to ${title}`} title="Send to this sub-agent only (↩)" onClick={send}>
            <Icon name="arrowUp" size={16} />
          </button>
        </div>
      </div>
    </footer>
  );
}

/** One of the lead's own harness agents: the brief it was handed, the calls it has made under its
 *  launching call, the requests among them waiting on you, and its report once it has one. */
function HarnessView({ leadId, agentId, onKeyDownCapture }: { leadId: string; agentId: string; onKeyDownCapture: (e: KeyboardEvent<HTMLElement>) => void }) {
  const blocks = useApp((s) => s.transcripts[leadId]?.t.blocks ?? NO_BLOCKS);
  const kind = useApp((s) => (s.sessions[leadId] ?? s.allSessions[leadId])?.agentKind ?? "claude");
  const leadStatus = useApp((s) => s.sessionStatus[leadId] ?? "idle");
  const node = useMemo(() => findToolNode(blocks, agentId), [blocks, agentId]);
  const live = leadStatus === "running" || leadStatus === "waiting_permission";
  const block = node?.block as ToolBlock | undefined;
  const state = block ? harnessState(block, live) : "stopped";
  const ticking = state === "working";
  const runningFor = useElapsed(block?.ts ?? 0, ticking);
  const elapsed = ticking ? runningFor : block?.endedAt !== undefined ? Math.max(0, block.endedAt - block.ts) : 0;
  const title = block ? labelOf(block.input).slice(0, 80) : "Sub-agent";
  const type = typeof block?.input.subagent_type === "string" && block.input.subagent_type.trim() ? block.input.subagent_type.trim() : "Sub-agent";
  // A background agent's call result is its launch receipt, not a report: only a blocking call's
  // result is what the agent came back with.
  const report = block && block.background === undefined && block.result?.content.trim() ? block.result : null;
  const showSubagent = useApp((s) => s.showSubagent);
  const teammate = useTeammateOf(leadId);
  return (
    <Frame leadId={leadId} title={title} state={state} elapsed={elapsed} onKeyDownCapture={onKeyDownCapture}
      context={`${type} inside ${AGENT_META[kind].label}`}>
      {node === null
        // The one honest failure: a call this transcript does not hold — the viewer outlived a
        // compaction that dropped the launching call.
        ? <EmptyState icon="team" title="Nothing left to show"
          actions={<button type="button" className="btn primary" onClick={() => showSubagent(leadId, null)}>Back to sub-agents</button>}>
          The lead's transcript no longer holds this agent's call.
        </EmptyState>
        : <HarnessLog leadId={leadId} node={node} working={ticking} from={{ kind, model: AGENT_META[kind].label, teammate }}>
          {report && !ticking && <Result id={agentId} text={report.content} failed={report.isError} />}
          <BackToLead leadId={leadId} />
        </HarnessLog>}
    </Frame>
  );
}

function HarnessLog({ leadId, node, working, from, children }: {
  leadId: string; node: ToolNode; working: boolean; from: BriefSource; children: ReactNode;
}) {
  const blocks = useApp((s) => s.transcripts[leadId]?.t.blocks ?? NO_BLOCKS);
  const pending = useApp((s) => (s.sessionStatus[leadId] === "waiting_permission" ? s.transcripts[leadId]?.t.pendingPermissions ?? NO_REQUESTS : NO_REQUESTS));
  const sessionStatus = useApp((s) => s.sessionStatus[leadId] ?? "idle");
  const respondPermission = useApp((s) => s.respondPermission);
  const run = useApp((s) => s.run);
  // The lead's checkout, which only its full row carries: the Agents tab around this reads that row.
  const lead = useApp((s) => s.sessions[leadId]);
  const files = useCheckoutFiles(leadId, lead?.environmentId ?? null, lead?.cwd ?? "");
  const scroller = useRef<HTMLDivElement>(null);
  useDissolve(scroller);
  const block = node.block as ToolBlock;
  const remember = useScrollMemory(subagentKey(`${leadId}:${block.toolUseId}`));
  useEffect(() => remember(scroller.current), [remember]);
  const brief = typeof block.input.prompt === "string" ? block.input.prompt : "";
  // Nothing entering: these cards are being read, not streamed into view at the transcript's edge.
  const steps = useMemo(() => withEnter(node.nested, () => false), [node.nested]);
  const calls = useMemo(() => flattenRun(node.nested), [node.nested]);
  const count = summarizeToolRun(calls).tools;
  /* The lead's requests that are THIS agent's: the ones whose call hangs under its launching call.
     The lead answers for its harness, so the answer goes to the lead's session. */
  const mine = useMemo(() => {
    const under = new Set(calls.map((c) => c.toolUseId));
    return pending.filter((p) => waitingToolIds(blocks, [p]).some((id) => under.has(id)));
  }, [pending, blocks, calls]);
  return (
    <div className="subagent-view-log" ref={scroller}>
      {brief && <AskedFor text={brief} files={files} from={{ ...from, title: lead?.title }} />}
      <section className="subagent-view-work" aria-label="What it has done">
        <h3 className="subagent-view-section">
          What it has done
          {count > 0 && <span className="subagent-view-count">{`${count} ${count === 1 ? "call" : "calls"}`}</span>}
        </h3>
        {steps.length === 0
          ? <p className="subagent-view-empty">{working ? "Nothing yet — it is still working out what to do." : "It finished without calling any tools."}</p>
          : <div className="subagent-view-steps">
              {steps.map((s) => <ToolCard key={s.key} block={s.block} sessionStatus={sessionStatus} nested={s.nested} />)}
            </div>}
      </section>
      {mine.map((p) => (
        <PendingRequest key={p.requestId} permission={p} ownsEscape={false}
          onDecide={(...decision) => run(() => respondPermission(leadId, p.requestId, ...decision))} />
      ))}
      {children}
    </div>
  );
}

type BriefSource = { kind: AgentKind; model: string; title?: string | null; teammate?: Teammate | null };

/** The teammate a session belongs to, when it is one of a teammate's: its brief says who sent it. */
function useTeammateOf(sessionId: string): Teammate | null {
  return useApp((s) => {
    const session = s.sessions[sessionId] ?? s.allSessions[sessionId];
    return session?.teammateId ? s.teammates[session.spaceId]?.find((t) => t.id === session.teammateId) ?? null : null;
  });
}

/** What it was asked: its brief under the head every part of the viewer's log wears. */
function AskedFor({ text, files, env, from }: {
  text: string; files?: FileLinkContext; env?: { path: string; branch: string | null } | null; from?: BriefSource;
}) {
  return (
    <section className="subagent-view-brief" aria-label="What it was asked">
      {from ? <h3 className="subagent-view-brief-head">
        <Icon name="team" size={12} />Brief
        <span className="subagent-view-brief-from"><SubagentModelMark kind={from.kind} />
          {from.teammate
            ? <>{`${from.model} · from`}<TeammateIcon icon={from.teammate.icon} size={16} lead={from.teammate.lead} />{from.teammate.name}</>
            : <>{from.model}{from.title && ` · from ${from.title}`}</>}
        </span>
      </h3> : <h3 className="subagent-view-section">What it was asked</h3>}
      <SubagentBrief text={text} files={files} env={env} />
    </section>
  );
}

const NO_FILES: ReadonlySet<string> = new Set();

/**
 * The checkout a brief's paths are read in, and how one of its files opens: in the documents pane
 * beside the lead, in the sub-agent's checkout — the way a file named in a transcript opens — so the
 * viewer stays where it is. Nothing where the window holds no checkout for it.
 */
function useCheckoutFiles(leadId: string, environmentId: string | null, cwd: string): FileLinkContext | undefined {
  const root = useApp((s) => (environmentId ? s.environments[environmentId]?.path : undefined) ?? (cwd || null));
  const openDocumentPath = useApp((s) => s.openDocumentPath);
  const run = useApp((s) => s.run);
  const onOpen = useCallback((path: string, line: number | null) => {
    run(() => openDocumentPath(path, environmentId, null, { line: line ?? undefined, beside: { sessionId: leadId } }));
  }, [run, openDocumentPath, environmentId, leadId]);
  return useMemo(() => (root ? { cwd: cwd || root, root, known: NO_FILES, onOpen } : undefined), [root, cwd, onOpen]);
}
