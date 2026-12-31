import type { DelegationGroup, QueuedPrompt } from "@realm/contracts";
import { Icon } from "@realm/ui";
import { useEffect, useId, useLayoutEffect, useMemo, useRef, useState, type MouseEvent, type ReactNode } from "react";
import { useDissolve } from "../../components/ScrollFades";
import { Spinner } from "../../components/Spinner";
import { rollup } from "../agents-tab/subagent-state";
import { fromOthers, stackWhen } from "./ComposerQueue";
import { delegationGroupSize } from "./DelegationGroupCard";
import { memberState, SubagentList, waitMembers } from "./DelegationWaitTray";
import type { SessionSubagent } from "./session-subagents";
import { formatDuration } from "./tool-group";
import { useElapsed } from "./use-elapsed";

export type StackTab = "agents" | "queued";

/** A sub-agent that newly needs you opens the stack on its row. The captain's suggestion, not yet
 *  confirmed by the owner: false leaves the stack folded until it is opened by hand. */
export const AUTO_OPEN_ON_REQUEST = true;

/** The tab the stack opens on: the sub-agents while one needs you, else the tab last used in this
 *  session, else whichever has something in it. */
export function openingTab({ needsYou, last, agents, queued }: {
  needsYou: boolean; last: StackTab | undefined; agents: boolean; queued: boolean;
}): StackTab {
  if (needsYou && agents) return "agents";
  if (last === "queued" && queued) return "queued";
  if (last === "agents" && agents) return "agents";
  return agents ? "agents" : "queued";
}

/** The requests in `waiting` the stack has not seen yet. A sub-agent that asks again after its last
 *  answer is a new request: it left `waiting` in between. */
export function newRequests(seen: ReadonlySet<string>, waiting: readonly string[]): string[] {
  return waiting.filter((id) => !seen.has(id));
}

/** The tab each session was last left on, kept while the window is. */
const lastTab = new Map<string, StackTab>();

/** `--dur-exit`: how long the stack stays to sink behind the card once it has nothing left. */
const EXIT_MS = 140;

/** How far, in px, the pointer goes from the click that opened the stack before a press on a row counts.
 *  The stack grows up from the card, so that click's spot ends up on a row's Send now. */
const ROW_PRESS_SLOP = 4;


function Rollup({ text }: { text: string }) {
  return (
    <span className="prompter-stack-roll">
      {text.split(" · ").map((part, i) => (
        <span key={part} className={/ needs? you$/.test(part) ? "prompter-stack-you" : undefined}>
          {(i > 0) && <span className="prompter-stack-sep" aria-hidden="true">{" · "}</span>}{part}
        </span>
      ))}
    </span>
  );
}

/**
 * What stacks over the prompter: the messages queued for this turn's end and the sub-agents the
 * session waits on. Folded, one line counts both; opened, a sheet in the card's own colour with a tab
 * for each kind, or just the list when there is one kind.
 */
export function PrompterStack({ sessionId, queued, running, queue, groups, subagents, onOpenSubagent, status, beforeTray }: {
  sessionId: string;
  queued: readonly QueuedPrompt[];
  running: boolean;
  /** The Queued tab's list (`ComposerQueue` in its stack variant). */
  queue: ReactNode;
  /** The waits open on this session; none while the Agents tab beside it shows them. */
  groups: readonly DelegationGroup[];
  subagents?: readonly SessionSubagent[];
  onOpenSubagent?: (childId: string) => void;
  status?: ReactNode;
  beforeTray?: ReactNode;
}) {
  const members = useMemo(() => waitMembers(groups), [groups]);
  const states = members.map((member) => memberState(member, subagents?.find((agent) => agent.id === member.sessionId)));
  const waitingKey = members.filter((_, i) => states[i] === "waiting").map((member) => member.sessionId).join(" ");
  const agents = members.length > 0;
  const hasQueued = queued.length > 0;
  const [open, setOpen] = useState(false);
  const pill = useRef<HTMLButtonElement>(null);
  const fold = () => {
    setOpen(false);
    pill.current?.focus({ preventScroll: true });
  };
  const [tab, setTab] = useState<StackTab>("agents");
  const shownTab: StackTab = tab === "agents" && !agents ? "queued" : tab === "queued" && !hasQueued ? "agents" : tab;
  const pick = (next: StackTab) => { lastTab.set(sessionId, next); setTab(next); };
  const unfold = () => {
    setTab(openingTab({ needsYou: waitingKey !== "", last: lastTab.get(sessionId), agents, queued: hasQueued }));
    setOpen(true);
  };

  // What was already waiting when the stack mounted is not news; only a request after that opens it.
  const seen = useRef<Set<string> | null>(null);
  useEffect(() => {
    const waiting = waitingKey === "" ? [] : waitingKey.split(" ");
    const fresh = seen.current ? newRequests(seen.current, waiting) : [];
    seen.current = new Set(waiting);
    if (AUTO_OPEN_ON_REQUEST && fresh.length > 0) {
      setTab("agents");
      setOpen(true);
    }
  }, [waitingKey]);

  const startedAt = agents ? Math.min(...groups.map((group) => group.startedAt)) : 0;
  const elapsed = useElapsed(startedAt, agents);
  const time = agents ? formatDuration(elapsed) : null;
  const roll = rollup(states);
  const others = queued.filter((q) => q.from);
  const own = queued.length - others.length;
  // The person's own messages, or other agents' where only those wait. With both, the line counts each.
  const queuedWords = own > 0 ? `${own} queued` : others.length > 0 ? fromOthers(others) : "";
  const othersWords = own > 0 && others.length > 0 ? fromOthers(others) : null;
  const agentWords = delegationGroupSize(members.length);
  const when = stackWhen(queued, running);

  // The last line drawn, kept so an emptied stack can sink behind the card rather than vanish.
  const empty = !agents && !hasQueued;
  // Set in the render that empties it, so the queue inside is still mounted to see its last row go.
  const [leaving, setLeaving] = useState(false);
  const [wasEmpty, setWasEmpty] = useState(empty);
  if (wasEmpty !== empty) {
    setWasEmpty(empty);
    setLeaving(empty);
  }
  const last = useRef({ queuedWords, othersWords, agentWords, roll, time, agents, hasQueued });
  if (!empty) last.current = { queuedWords, othersWords, agentWords, roll, time, agents, hasQueued };
  useEffect(() => {
    if (!leaving) return;
    const t = setTimeout(() => setLeaving(false), EXIT_MS);
    return () => clearTimeout(t);
  }, [leaving]);
  useEffect(() => { if (empty) setOpen(false); }, [empty]);

  // Where the pointer opened the stack, until it leaves that spot. Null when a key or a request opened it.
  const openedAt = useRef<{ x: number; y: number } | null>(null);
  useEffect(() => {
    if (!open) {
      openedAt.current = null;
      return;
    }
    const leave = (e: PointerEvent) => {
      const from = openedAt.current;
      if (from && Math.hypot(e.clientX - from.x, e.clientY - from.y) > ROW_PRESS_SLOP) openedAt.current = null;
    };
    // A finger lands somewhere else with no move before it, so where a press starts counts too.
    window.addEventListener("pointermove", leave, true);
    window.addEventListener("pointerdown", leave, true);
    return () => {
      window.removeEventListener("pointermove", leave, true);
      window.removeEventListener("pointerdown", leave, true);
    };
  }, [open]);
  // Settled where the press starts: a hand that drifts before letting go has still pressed the old spot.
  const heldPress = useRef(false);
  // A key's click has `detail` 0 and is never held. A held one folds the stack, as a second press on the
  // line would have.
  const holdClick = (e: MouseEvent) => {
    if (e.detail === 0 || !heldPress.current) return;
    e.preventDefault();
    e.stopPropagation();
    fold();
  };

  const agentsId = useId();
  const queuedId = useId();
  const sheetId = useId();
  const ids = { agents: agentsId, queued: queuedId };
  const seg = useRef<HTMLDivElement>(null);
  const [thumb, setThumb] = useState<{ x: number; w: number } | null>(null);
  useLayoutEffect(() => {
    const chosen = seg.current?.querySelector<HTMLElement>('[aria-selected="true"]');
    setThumb(chosen ? { x: chosen.offsetLeft, w: chosen.offsetWidth } : null);
  }, [shownTab, open, members.length, queued.length]);
  const body = useRef<HTMLDivElement>(null);
  useDissolve(body);

  const line = empty ? last.current : { queuedWords, othersWords, agentWords, roll, time, agents, hasQueued };
  const both = line.agents && line.hasQueued;
  const one: StackTab = line.agents ? "agents" : "queued";
  const head = both ? (
    <div ref={seg} className="seg prompter-stack-seg" role="tablist" aria-label="What is waiting">
      {thumb && <span className="prompter-stack-thumb" aria-hidden="true" style={{ translate: `${thumb.x}px 0`, width: thumb.w }} />}
      {(["agents", "queued"] as const).map((kind) => (
        <button key={kind} type="button" role="tab" className="seg-opt" aria-selected={shownTab === kind}
          aria-controls={ids[kind]} data-selected={shownTab === kind || undefined} onClick={() => pick(kind)}>
          {kind === "agents" ? "Sub-agents" : "Queued"}
          <span className="prompter-stack-n">{kind === "agents" ? members.length : own || others.length}</span>
        </button>
      ))}
    </div>
  ) : (
    <span className="prompter-stack-title">
      {one === "agents" ? <Spinner size={14} /> : <Icon name="clock" size={14} />}
      <b>{one === "agents" ? line.agentWords : line.queuedWords}</b>
    </span>
  );
  const tabShown = both ? shownTab : one;
  const shown = open && !empty;

  const label = [line.hasQueued && line.queuedWords, line.othersWords, line.agents && `${line.agentWords} · ${line.roll}`, line.time].filter(Boolean).join(", ");
  const needsYou = waitingKey ? `${waitingKey.split(" ").length} needs you` : "";

  return (
    <>
      {(status || !empty) && (
        <div className="composer-overstrip">
          {status}
          {!empty && (
            <button ref={pill} type="button" className="composer-status prompter-queue-pill" aria-expanded={shown}
              aria-controls={sheetId} aria-label={label}
              onClick={(e) => {
                if (shown) return fold();
                if (e.detail > 0) openedAt.current = { x: e.clientX, y: e.clientY };
                unfold();
              }}>
              <Icon name={hasQueued ? "clock" : "team"} size={14} />
              <span className="composer-status-label">{hasQueued ? queuedWords : agentWords}</span>
              {both && <span className="prompter-queue-agents">{agentWords}</span>}
              {needsYou && <span className="prompter-stack-you">{needsYou}</span>}
              <Icon name={shown ? "chevronDown" : "chevronUp"} size={14} />
            </button>
          )}
        </div>
      )}
      {beforeTray}
      {(!empty || leaving) && (
        <section id={sheetId} className="prompter-stack" aria-label={both ? "Sub-agents and queued messages" : one === "agents" ? "Sub-agents" : "Queued"}
          data-open={shown || undefined} data-leaving={empty || undefined} data-tab={tabShown} inert={!shown || undefined}>
          <div className="prompter-stack-top">
            <button type="button" className="prompter-stack-line" aria-label="Close waiting tray" onClick={fold}>
              <span className="prompter-stack-end"><Icon name="chevronDown" size={16} /></span>
            </button>
            <div className="prompter-stack-head" hidden={!shown}>
              {head}
              <span className="prompter-stack-meta">
                {tabShown === "agents" ? <Rollup text={line.roll} /> : when}
              </span>
              {tabShown === "agents" && line.time && <span className="prompter-stack-time" aria-live="off">{line.time}</span>}
            </div>
          </div>
          <div className="prompter-stack-sheet" inert={!shown || undefined}
            onPointerDownCapture={() => { heldPress.current = openedAt.current !== null; }}
            // Keeps focus on the line, which the held press is about to fold.
            onMouseDownCapture={(e) => { if (heldPress.current) e.preventDefault(); }}
            onClickCapture={holdClick}>
            <div className="prompter-stack-sheet-in">
              <div ref={body} className="prompter-stack-body">
                {agents && (
                  <div id={ids.agents} role={both ? "tabpanel" : undefined} className="prompter-stack-panel" hidden={tabShown !== "agents"}>
                    <SubagentList leadId={sessionId} members={members} subagents={subagents} now={startedAt + elapsed} onOpen={onOpenSubagent} />
                  </div>
                )}
                <div id={ids.queued} role={both ? "tabpanel" : undefined} className="prompter-stack-panel" hidden={tabShown !== "queued"}>
                  {queue}
                </div>
              </div>
            </div>
          </div>
        </section>
      )}
    </>
  );
}
