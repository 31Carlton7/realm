import { Icon } from "@realm/ui";
import { Fragment, createContext, memo, useCallback, useContext, useEffect, useLayoutEffect, useRef, useState, type MouseEvent as ReactMouseEvent, type ReactNode, type RefObject } from "react";
import { defaultRangeExtractor, useVirtualizer, type Range } from "@tanstack/react-virtual";
import type { SessionStatus } from "@realm/contracts";
import { Spinner } from "../../components/Spinner";
import { useDissolve } from "../../components/ScrollFades";
import { clip, pastVerb, editStat, editTarget, failureReason, mcpParts, prettyJson, readTarget, resultEditStat, statedExit, toolGlyph, toolSummary, toolVerb } from "./tool-summary";
import { flattenRun, formatCallDuration, formatDuration, formatToolRun, isHarnessLaunch, isTeammateCall, sameSteps, summarizeToolRun, type ToolBlock, type ToolStep } from "./tool-group";
import { ErrorPanel, ToolInputBody, ToolPanelBody, ToolResultBody } from "./rich/ToolViews";
import { DRAW_LIMIT, mediaWorkFor, resultCount, toolInputView, toolMediaPath, toolPanel, toolResultView } from "./rich/tool-view";
import { GeneratingFrame, ToolMedia, genResolution } from "./media/MediaView";
import { ChildSessions, delegatedChildIds } from "./DelegatedRuns";
import { AgentLaunchLine, DelegationLine, DelegationWait, isDelegationLine, isDelegationWait } from "./DelegationLine";
import { TeammateCallLine } from "./TeammateCallLine";
import { useElapsed } from "./use-elapsed";
import { STEP_ESTIMATE, STEP_GAP, STEP_OVERSCAN, STEPS_WINDOW_MIN, offsetIn, scrollParent } from "./tool-steps-window";
import { Finding, Fold, useFold } from "../../find/fold";
import { AppView } from "../app-view/AppView";
import { prefersReducedMotion } from "../../reduced-motion";
import { ToolThumbOpen, ToolThumbs, useNearView } from "./ToolThumbs";
import { runThumbs, toolThumb, viewedOf } from "./tool-thumbs";

type ToolState = "running" | "waiting" | "ok" | "error" | "none";

/** What the lead slot tells a screen reader, per state. "none" is a call that never got a result —
 *  the session ended or was stopped first. */
const STATE_LABEL: Record<ToolState, string> = { running: "running", waiting: "waiting for you", ok: "done", error: "failed", none: "stopped" };

/** A running call says how long it has been at it once that is worth reading: under this, the number
 *  would flicker onto every quick read and off again. */
const ELAPSED_AFTER_MS = 3_000;

/** The calls the agent is blocked on for a permission, by id (`waitingToolIds`). Context rather than a
 *  prop so a sub-agent's cards, nested two components down, are told too; each card reduces it to
 *  one boolean before its memoized body, so a request opening re-renders the row it names and no
 *  other. */
export const ToolWaiting = createContext<ReadonlySet<string>>(new Set());

/** How long a generator's frame fills before the row hands over to its spinner: three fills of
 *  1.4s (`.gen-frame > i` in media.css). A row drawn again past this, scrolled back into view while
 *  the picture is still coming, starts with the spinner rather than filling three more times. */
const GEN_FILLS_MS = 4_200;

/** How long the copy button holds its ✓ before cross-fading back to the copy glyph (§6 icon swap). */
const COPIED_MS = 1400;

/** The session's directory, for saying an edited file's path from where the agent stands. Provided
 *  by the transcript; absent — a card drawn somewhere with no session — the path is said whole. */
export const ToolCwd = createContext<string | null>(null);
export const SubagentToolLedger = createContext(false);
/** Which cards of a long run the reader opened, kept by the run rather than by each card. A drawn
 *  window of a long run (ToolSteps) unmounts the rows scrolled out of it, and a card's own state would
 *  forget it was open; this outlives the card. `ids` is every call in the run, so ⌥-click can open or
 *  close the rows that are not drawn as well as the ones that are. */
export type ToolOpenMemory = { open: Map<string, boolean>; ids: () => readonly string[] };
export const ToolOpenMemoryContext = createContext<ToolOpenMemory | null>(null);

/** The tool rows a transcript has drawn, by step key. A row mounts again whenever it scrolls back into
 *  a long run's window, find draws the whole run, a run folds and opens, or a sub-agent's card comes
 *  back: each is a return, not an arrival, and plays no entrance. One set for the transcript, so it
 *  outlives every one of those remounts; a group rendered outside a transcript keeps its own. */
export const DrawnToolSteps = createContext<Set<string> | null>(null);

/**
 * The file a call read or changed, named the way the turn's edit card and the prose name it: the
 * directory dimmed and the name bright. One shape for Claude's `Edit`, Codex's `apply_patch` and an
 * ACP agent's edit, because to the reader they are the same act — and a mono chip of the raw path
 * said less, at more width, than the parts of it a reader looks for. The file's mark is the row's
 * lead glyph, so it is not drawn twice.
 */
function ToolFile({ path, more }: { path: string; more: number }) {
  const cwd = useContext(ToolCwd)?.replace(/\/+$/, "") ?? null;
  const shown = cwd && path.startsWith(`${cwd}/`) ? path.slice(cwd.length + 1) : path;
  const cut = shown.lastIndexOf("/");
  return (
    <span className="tool-file" title={path}>
      <span className="tool-file-path">
        {cut >= 0 && <span className="tool-file-dir">{shown.slice(0, cut + 1)}</span>}
        <span className="tool-file-name">{shown.slice(cut + 1)}</span>
      </span>
      {more > 0 && <span className="tool-file-more">and {more} more</span>}
    </span>
  );
}

/** Giant tool results are clamped to this many chars behind a "Show all" expander (A-M2) — an agent
 *  cat-ing a bundle must not wedge the transcript. Copy always takes the full text.
 *  It is the same number `tool-view.ts` stops DRAWING a result at, and deliberately one constant:
 *  two thresholds would leave a band where a result is neither drawn nor clamped. */
export const RESULT_CLAMP = DRAW_LIMIT;

/** One labelled section of the card body (Input / Result / Error): a copy button (A-M3) over either
 *  a recessed well of raw text or, when `rich` is given, a DRAWN view of the same payload — a
 *  diff, a plan, a terminal, a file preview (rich/ToolViews.tsx).
 *
 *  Copy always takes `text`, the raw payload, whichever is drawn. What a reader pastes into a shell
 *  or a bug report has to be the thing the tool was actually handed, not a transcription of the
 *  picture Realm drew of it. `label` doubles as the button's accessible object ("Copy result"). */
function Well({ label, text, error = false, rich = null }: { label: string; text: string; error?: boolean; rich?: ReactNode }) {
  const [showAll, setShowAll] = useState(false);
  const well = useRef<HTMLPreElement>(null);
  useDissolve(well);
  const [copied, setCopied] = useState(false);
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  useEffect(() => () => clearTimeout(timer.current), []);
  const clamped = text.length > RESULT_CLAMP && !showAll;
  const copy = () => {
    void navigator.clipboard.writeText(text);
    setCopied(true);
    clearTimeout(timer.current);
    timer.current = setTimeout(() => setCopied(false), COPIED_MS);
  };
  return (
    <div className="tool-section">
      <div className="tool-label">
        <span>{label}</span>
        {/* §6 icon swap: both glyphs stay in the DOM and cross-fade (opacity + scale + blur, 160ms);
            the label never changes, so the button keeps one accessible name throughout. */}
        <button className="tool-copy" aria-label={`Copy ${label.toLowerCase()}`} title="Copy"
          data-copied={copied || undefined} onClick={copy}>
          <Icon name="copy" size={14} className="copy-icon" />
          <Icon name="check" size={14} className="copied-icon" />
        </button>
      </div>
      {rich ?? <pre className="tool-well" ref={well} data-error={error || undefined}>{clamped ? text.slice(0, RESULT_CLAMP) : text}</pre>}
      {!rich && clamped && (
        <button className="tool-expand" onClick={() => setShowAll(true)}>
          Show all ({Math.ceil(text.length / 1024)} KB)
        </button>
      )}
    </div>
  );
}

/** The exact payloads, one quiet control under the panel: what the tool was handed and what it
 *  answered, as they came, with their copy buttons. Kept available without competing with the panel,
 *  and built only once asked for. */
function RawWells({ block }: { block: ToolBlock }) {
  const [shown, setShown] = useState(false);
  return (
    <div className="tool-raw">
      <button type="button" className="tool-raw-toggle" aria-expanded={shown} onClick={() => setShown(!shown)}>
        {shown ? "Hide raw" : "Show raw"}
      </button>
      <Fold open={shown} onOpen={() => setShown(true)}>
        <Well label="Input" text={prettyJson(block.input)} />
        {block.result && <Well label={block.result.isError ? "Error" : "Result"} text={block.result.content || "(empty)"} error={block.result.isError} />}
      </Fold>
    </div>
  );
}

/**
 * Opening a card with ⌥ held opens every card in the same transcript — Finder's gesture on a
 * disclosure triangle, and the modifier this app already spells "the other way to do this" on a
 * sidebar row. Nothing advertises it; a plain click is untouched.
 *
 * The siblings are driven through their OWN rows rather than by lifting `open` into shared state: a
 * long transcript holds hundreds of cards, and a subscription each would be a standing cost paid by
 * every reader who never finds this. A synthetic click carries no `altKey`, so one press cannot
 * cascade. Only rows that DISAGREE with the target are pressed, so they end up matching the card you
 * opened instead of each flipping to its own opposite.
 *
 * Returns `next` so the caller's own state moves whether or not the modifier was held.
 */
function expand(e: ReactMouseEvent<HTMLButtonElement>, next: boolean, memory: ToolOpenMemory | null): boolean {
  if (!e.altKey) return next;
  // The rows of a long run that are not drawn take the choice too, when they are drawn again.
  if (memory) for (const id of memory.ids()) memory.open.set(id, next);
  const self = e.currentTarget;
  for (const row of self.closest(".transcript-col")?.querySelectorAll<HTMLButtonElement>(".tool-row") ?? [])
    if (row !== self && (row.getAttribute("aria-expanded") === "true") !== next) row.click();
  return next;
}

type ToolCardProps = {
  block: ToolBlock; sessionStatus: SessionStatus; enter?: boolean;
  /** The calls a sub-agent made under this one (`groupTranscript`). Empty for every card but a
   *  Task/Agent one whose child did some work — and empty via `withEnter`'s shared array, which is
   *  what keeps the memo above holding for the other 299 cards. */
  nested?: readonly ToolStep[];
  /** The call's body alone, open or shut by its owner: a thought that led to this one call is its
   *  row, so the card draws no row of its own. */
  shown?: boolean;
};

/** A tool call the agent made, as one line of the ledger: what kind of act, the verb, what it was done
 *  to, and at the end what it came to and how long it took. A click opens its body.
 *
 *  Memoized because a streaming answer re-renders the whole transcript around it. The reducer rebuilds
 *  the block ARRAY on each update but keeps every settled block's object, so a card whose call has
 *  landed compares equal on all four props and is skipped — a 300-call transcript stops re-deriving
 *  300 summaries and edit stats behind an assistant message that is still typing. `enter` is stable
 *  for a key's whole life (transcript-enter.ts), so memoizing cannot strand a card mid-animation.
 *
 *  A call that starts a Realm sub-agent is drawn as its line instead (DelegationLine) — a different
 *  component rather than a branch inside this one, because a call can turn from one into the other
 *  when a refusal lands, and the two hold different hooks. */
export const ToolCard = memo(function ToolCard(props: ToolCardProps) {
  const waiting = useContext(ToolWaiting).has(props.block.toolUseId);
  if (isDelegationLine(props.block)) return <DelegationLine block={props.block} sessionStatus={props.sessionStatus} enter={props.enter} />;
  if (isDelegationWait(props.block)) return <DelegationWait block={props.block} sessionStatus={props.sessionStatus} enter={props.enter} />;
  if (isTeammateCall(props.block)) return <TeammateCallLine block={props.block} enter={props.enter} />;
  if (isHarnessLaunch(props.block)) {
    return (
      <AgentLaunchLine block={props.block} sessionStatus={props.sessionStatus} enter={props.enter}>
        {props.nested && props.nested.length > 0 && <ToolGroup steps={props.nested} sessionStatus={props.sessionStatus} subagent />}
      </AgentLaunchLine>
    );
  }
  return <ToolCardBody {...props} waiting={waiting} />;
});

/** How much of a call's object its tooltip says. The row clips it to what a line can hold; the tooltip
 *  is where the rest of a long command is read, up to about a dozen of its lines. */
const TITLE_CHARS = 400;

/** The row's object: what the act was done TO. A path is the file's three parts; a command is code;
 *  a query or a description is prose, a query in quotes. An MCP call names its server first, the
 *  way a question names who is asking. None of it wears a chip: thirty rows each carrying a ringed
 *  field read as a column of outlines rather than as a ledger. */
export function ToolObject({ block, summary, title }: { block: ToolBlock; summary: string; title: string }) {
  const edit = editTarget(block);
  if (edit) return <ToolFile path={edit.path} more={edit.more} />;
  const read = readTarget(block);
  if (read) return <ToolFile path={read} more={0} />;
  const verb = toolVerb(block.name, block.toolKind);
  const mcp = mcpParts(block.name);
  const code = verb === "Run" || verb === "Search" || verb === "Find files";
  const quoted = verb === "Search web";
  const text = verb === "Fetch" ? summary.replace(/^https?:\/\//, "") : summary;
  return (
    <>
      {mcp && <span className="tool-server">{mcp.server}</span>}
      {text && (
        <span className="tool-summary" data-form={code ? "code" : "prose"} title={title}>
          {quoted ? `“${text}”` : text}
        </span>
      )}
    </>
  );
}

const ToolCardBody = memo(function ToolCardBody({ block, sessionStatus, enter = false, nested, waiting, shown }: ToolCardProps & { waiting: boolean }) {
  const memory = useContext(ToolOpenMemoryContext);
  const [openState, setOpenState] = useState(() => memory?.open.get(block.toolUseId) ?? false);
  const open = shown ?? openState;
  const setOpen = (next: boolean) => { memory?.open.set(block.toolUseId, next); setOpenState(next); };
  const everOpened = useRef(false);
  everOpened.current ||= open;
  const fold = useFold(open, () => setOpen(true));
  /* Find draws a shut card's body too, hidden, to search it. */
  const built = everOpened.current || fold.drawn;
  const live = sessionStatus === "running" || sessionStatus === "waiting_permission";
  const state: ToolState = block.result ? (block.result.isError ? "error" : "ok") : !live ? "none" : waiting ? "waiting" : "running";
  const said = toolSummary(block.name, block.input);
  const summary = clip(said);
  const verb = toolVerb(block.name, block.toolKind);
  /* An edit names its counts, from the call's own two sides where it carries them, or from the diff
     an ACP agent's result carries (map-acp.ts). */
  const glyph = editTarget(block) ? "edit" : toolGlyph(block.name, block.toolKind);
  const duration = block.endedAt === undefined ? null : formatCallDuration(block.endedAt - block.ts);
  const outcome = verb === "Run" && state === "ok"
    ? block.result?.content.match(/(?:^|\n)(?:\x1b\[[\d;]*m)*Tests\s+(?:\x1b\[[\d;]*m)*(\d+ passed)\b/)?.[1]
    : resultCount(block);
  const stat = resultEditStat(block) ?? editStat(block.name, block.input);
  const elapsed = useElapsed(block.ts, state === "running");
  const exit = block.result?.isError ? statedExit(block.result.content) : null;
  const reason = state === "error" ? failureReason(block.result!.content) : "";
  /* The panel for this call's kind (rich/tool-view.ts), or — where Realm has none — the drawn forms of
     its two payloads for the wells. Computed only once the body has been built: a transcript of 300
     collapsed cards must not diff 300 payloads to render a row nobody opened. */
  const panel = built ? toolPanel(block) : null;
  const inputView = built && !panel ? toolInputView(block.name, block.input) : null;
  const resultView = built && !panel && block.result ? toolResultView(block.name, block.input, block.result.content, block.result.isError) : null;
  const cwd = useContext(ToolCwd);
  /* A generator tool says what it is making in its own row: a frame the shape of the picture or video
     for its lead glyph, "Generating image" for its name and the prompt as its object. The frame
     fills three times and then stands empty beside the spinner every other running row has, because
     a frame left full reads as done. Bound to the call's real state, so a failure is a failed row. */
  const work = mediaWorkFor(block.name, block.input);
  const making = work !== null && (state === "running" || state === "waiting");
  const [filled, setFilled] = useState(() => prefersReducedMotion() || Date.now() - block.ts >= GEN_FILLS_MS);
  const name = work && state === "running" ? work.label
    : work && state === "ok" ? `Generated ${work.kind}`
    : state === "running" && verb === "Run" ? "Running" : state === "ok" || state === "error" ? pastVerb(verb) : verb;
  const size = work && genResolution(work.aspect);
  /* Every other call answers with an empty list on the name alone, before the result is read. */
  const children = delegatedChildIds(block);
  /* A read of a picture, a video or a PDF shows it small under the row. Open, the large picture the
     body draws replaces it; a file the body has no picture of keeps its small one. */
  const thumbOpen = useContext(ToolThumbOpen);
  const thumb = thumbOpen ? toolThumb(block) : null;
  const cardRef = useRef<HTMLDivElement>(null);
  const near = useNearView(cardRef, thumb !== null);
  const thumbGiven = open && toolMediaPath(block.name, block.input) !== null;
  return (
    /* The id on the element, so anything that needs to point AT a specific call can find it. */
    <div className="tool-card" ref={cardRef} data-tool-use-id={block.toolUseId}
      data-state={state} data-gen={making ? (filled ? "held" : "filling") : undefined} data-open={open || undefined} data-enter={enter || undefined}>
      {shown === undefined && <button className="tool-row" aria-expanded={open} aria-label={`${block.name} tool call`} title={block.name}
        onClick={(e) => setOpen(expand(e, !open, memory))}>
        {/* The lead slot: what KIND of act this was, in the ink of a quiet line; red once it failed. A
            settled call wears no tick: thirty identical ticks carry nothing. Running is the Orbit at
            the row's end, and only a call waiting on the person trades its glyph for the question. */}
        <span className="tool-status icon-swap" data-on={state === "waiting" || undefined} role="img" aria-label={STATE_LABEL[state]}>
          <span className="swap-off" data-glyph={glyph}>
            {making && work ? <GeneratingFrame kind={work.kind} onCycled={() => setFilled(true)} /> : <Icon name={work?.kind ?? glyph} size={16} />}
          </span>
          <span className="swap-on">{state === "waiting" && <Icon name="shieldQuestion" size={14} />}</span>
        </span>
        <span className="tool-name">{name}</span>
        <span className="tool-object">
          {work?.detail
            ? <span className="tool-summary" data-form="prose" title={clip(work.detail, TITLE_CHARS)}>{clip(work.detail)}</span>
            : <ToolObject block={block} summary={summary} title={clip(said, TITLE_CHARS)} />}
        </span>
        <span className="tool-row-meta">
          {stat && (
            /* A zero side is dropped rather than printed: "−0" on a pure addition is a count of
               nothing, and it reads as a deletion until the eye gets to the digit. The signs stay, so
               colour is never the only thing saying which is which. */
            <span className="tool-stat">
              {stat.add > 0 && <span className="tool-stat-add">+{stat.add}</span>}
              {stat.del > 0 && <span className="tool-stat-del">−{stat.del}</span>}
            </span>
          )}
          {/* The state in a word, so it is never colour or a glyph alone. */}
          {state === "error" && <span className="tool-failed"><Icon name="alertCircle" size={12} />{exit ? `Failed, exit ${exit.code}` : "Failed"}</span>}
          {state === "waiting" && <span className="tool-meta" data-tone="warning">Waiting for you</span>}
          {state === "none" && <span className="tool-meta" data-tone="quiet">Stopped</span>}
          {block.answeredByLead && (
            <span className="tool-meta" data-tone="quiet" title={`${block.answeredByLead.title} ${block.answeredByLead.decision === "deny" ? "denied" : "allowed"} it${block.answeredByLead.note ? `: ${block.answeredByLead.note}` : ""}`}>
              {block.answeredByLead.decision === "deny" ? "Denied by its lead" : "Allowed by its lead"}
            </span>
          )}
          {block.ranUnasked && state !== "error" && (
            <span className="tool-meta" data-tone="quiet" title="The agent's CLI asked about this call, and Full access allowed it without asking you.">Ran without asking</span>
          )}
          {outcome && <span className="tool-result-count">{outcome}</span>}
          {size && <span className="gen-res">{size}</span>}
          {state === "running" && elapsed >= ELAPSED_AFTER_MS && <span className="tool-time">{formatDuration(elapsed)}</span>}
          {state !== "running" && duration && <span className="tool-time">{duration}</span>}
          {state === "running" ? ((!making || filled) && <Spinner size={12} />) : <Icon name="chevronRight" size={14} className="tool-chevron" />}
        </span>
      </button>}
      {/* Why it failed, without opening it; open, the body says it in full. */}
      {reason && !open && shown === undefined && <div className="tool-reason" title={block.result!.content}>{reason}</div>}
      {thumb && thumbOpen && !thumbGiven && <ToolThumbs thumbs={[thumb]} ask={near} onOpen={thumbOpen} />}
      {/* The view the server drew for this call, outside the expander: it is what the call was for,
          and a reader should not have to open a card to find it. */}
      {block.view && <AppView viewId={block.view.viewId} viewRef={block.view} mode="inline" />}
      {/* The sessions a delegation call started or collected, outside the expander for the ledger's
          reason below: a finished child's pane may already be gone from the layout, and this is the
          way back to it from the report it produced. */}
      {children.length > 0 && <ChildSessions ids={children} />}
      {/* The sub-agent's own ledger, hanging off the call that spawned it and ABOVE the expander:
          what the child is doing is the thing worth seeing, and burying it under the raw input and
          result wells would make it something the reader has to go looking for. */}
      {nested && nested.length > 0 && <ToolGroup steps={nested} sessionStatus={sessionStatus} subagent />}
      {/* §6 expands the row by transitioning grid-template-rows 0fr→1fr, which only animates if the
          content is in the DOM on both sides of the flip. So the body is built on first open and
          stays built: collapsing animates too, and re-opening is instant. `inert` keeps the hidden
          copy buttons and expanders out of the tab order and the accessibility tree. */}
      <div className="tool-body-wrap">
        <div className="tool-body-clip" ref={fold.ref} inert={!open || undefined}>
          {built && (
            <div className="tool-body">
              {panel ? (
                <>
                  {panel.kind === "media"
                    ? <>{panel.paths.map((p) => <ToolMedia key={p} path={p} />)}{panel.error && <ErrorPanel text={panel.error} />}</>
                    : <ToolPanelBody panel={panel} cwd={cwd} ledger={{ duration }} />}
                  <RawWells block={block} />
                </>
              ) : (
                /* No panel for this kind: the payload itself, labelled for what it is, drawn where a
                   view exists for it and raw where none does. */
                <>
                  <Well label="Arguments" text={prettyJson(block.input)} rich={inputView && <ToolInputBody view={inputView} />} />
                  {block.result && (
                    <Well label={block.result.isError ? "Error" : "Result"} text={block.result.content || "(empty)"} error={block.result.isError}
                      rich={resultView && <ToolResultBody view={resultView} />} />
                  )}
                </>
              )}
            </div>
          )}
        </div>
      </div>
    </div>
  );
});

/** What a folded run did, in the ledger's own sentence: "Read 6 files, ran 2 commands". A run of calls
 *  none of those words cover ("Used 3 tools") still says how many. */
export function groupLabel(s: ReturnType<typeof summarizeToolRun>, calls: number, viewed: ReturnType<typeof viewedOf> = NOTHING_VIEWED): string {
  /* The pictures and videos it read are their own part, said first, and are not files read too. */
  const reads = s.reads - viewed.calls;
  const files = s.edits === 0 && s.files > 0 ? Math.max(1, s.files - viewed.images - viewed.videos) : reads;
  const seen = [
    viewed.images > 0 && `${viewed.images} ${viewed.images === 1 ? "image" : "images"}`,
    viewed.videos > 0 && `${viewed.videos} ${viewed.videos === 1 ? "video" : "videos"}`,
  ].filter((part): part is string => !!part).join(" and ");
  const parts = [
    seen && `viewed ${seen}`,
    reads > 0 && `read ${files} ${files === 1 ? "file" : "files"}`,
    s.edits > 0 && `made ${s.edits} ${s.edits === 1 ? "edit" : "edits"}`,
    s.searches > 0 && `searched ${s.searches} ${s.searches === 1 ? "time" : "times"}`,
    s.commands > 0 && `ran ${s.commands} ${s.commands === 1 ? "command" : "commands"}`,
  ].filter((part): part is string => !!part);
  const sentence = parts.length > 0 ? parts.join(", ") : `used ${calls} ${calls === 1 ? "tool" : "tools"}`;
  return sentence[0]!.toUpperCase() + sentence.slice(1);
}

const NOTHING_VIEWED: ReturnType<typeof viewedOf> = { images: 0, videos: 0, calls: 0 };

/** A folded run's time: ticking from its first call while it works, then the settled span. */
function useWorkedFor(working: boolean, firstTs: number, settledMs: number): string {
  const elapsed = useElapsed(firstTs, working);
  return formatDuration(working ? elapsed : settledMs);
}

/** What a run says about itself, shared by its own line and by a thought that leads it: whether it is
 *  working, its counts and its clock, and whether it is open. It opens itself while it works and when
 *  the turn stopped on its failure, unless `follow` is off, and a manual toggle then wins for good. */
export function useToolRun(steps: readonly ToolStep[], sessionStatus: SessionStatus, endsTurn: boolean, follow = true) {
  const [manual, setManual] = useState<boolean | null>(null);
  const live = sessionStatus === "running" || sessionStatus === "waiting_permission";
  // The whole subtree, not the top level: a run whose only unfinished work is inside a sub-agent is
  // still working, and a ledger that counted only the parent's own calls would under-report the run
  // AND end its clock at the moment the Task was CALLED — the row would shrink from 5m to <1s on
  // settle, having just spent five minutes ticking upward.
  const blocks = flattenRun(steps);
  const working = live && blocks.some((b) => !b.result);
  const last = steps[steps.length - 1]?.block;
  const stoppedOnFailure = endsTurn && !live && last?.result?.isError === true;
  const open = manual ?? (follow && (working || stoppedOnFailure));
  const summary = summarizeToolRun(blocks);
  // The run's first call really is its earliest: blocks arrive in order, and a sub-agent's calls
  // postdate the one that spawned them. Only the END of the span needs looking for (summarizeToolRun).
  const workedFor = useWorkedFor(working, blocks[0]?.ts ?? 0, summary.durationMs);
  return { blocks, working, open, setManual, summary, workedFor };
}

/** A run of consecutive tool calls folded behind one line saying what it did, and while it works the
 *  call in flight. It opens itself while live, since collapsing live activity out of sight is the one
 *  thing this must not do, and a manual toggle then wins for good. Memoized on what its steps say, so
 *  an event elsewhere in the log draws and measures no settled run again. */
export const ToolGroup = memo(function ToolGroup({ steps, sessionStatus, subagent = false, endsTurn = false }: {
  steps: readonly ToolStep[]; sessionStatus: SessionStatus;
  /** These steps are a sub-agent's, not a run of the agent's own calls. Sitting directly under a
   *  Task row, an unqualified "Worked for 42s" would read as that Task's own elapsed time. */
  subagent?: boolean;
  /** Nothing the agent said or did came after this run in its turn. A run that ENDS a turn on a
   *  failure opens itself, as it does while live: the agent stopped there, and the failure is why. */
  endsTurn?: boolean;
}) {
  const { blocks, working, open, setManual, summary, workedFor } = useToolRun(steps, sessionStatus, endsTurn);
  /* Closed, a run shows what it read as one strip under its line, in order and each file once; open,
     each call shows its own. */
  const thumbOpen = useContext(ToolThumbOpen);
  const viewed = thumbOpen ? viewedOf(blocks) : NOTHING_VIEWED;
  const label = working && summary.liveStep ? summary.liveStep : groupLabel(summary, blocks.length, viewed);
  const onlyPictures = viewed.images > 0 && viewed.videos === 0 && viewed.calls === blocks.length;
  const thumbs = thumbOpen && !open ? runThumbs(blocks) : [];
  const groupRef = useRef<HTMLDivElement>(null);
  const near = useNearView(groupRef, thumbs.length > 0);
  return (
    <div className="tool-group" ref={groupRef} data-subagent={subagent || undefined} data-open={open || undefined} data-working={working || undefined}>
      <button className="tool-group-row" aria-expanded={open} aria-label={`${blocks.length} ${subagent ? "sub-agent " : ""}tool calls`}
        title={formatToolRun(summary)} onClick={() => setManual(!open)}>
        <Icon name={onlyPictures ? "image" : "toolLayers"} size={16} className="tool-ledger-mark" />
        <span className="tool-group-label">{label}</span>
        <span className="tool-row-meta">
          {summary.unasked > 0 && <span className="tool-meta" data-tone="quiet">{summary.unasked} ran without asking</span>}
          {summary.failed > 0 && <span className="tool-failed"><Icon name="alertCircle" size={12} />{summary.failed} failed</span>}
          <span className="tool-time">{workedFor}</span>
          <Icon name="chevronRight" size={14} className="tool-chevron" />
        </span>
      </button>
      {thumbOpen && thumbs.length > 0 && <ToolThumbs thumbs={thumbs} ask={near} onOpen={thumbOpen} />}
      <Fold open={open} onOpen={() => setManual(true)}><ToolSteps steps={steps} sessionStatus={sessionStatus} /></Fold>
    </div>
  );
}, (a, b) => a.sessionStatus === b.sessionStatus && a.subagent === b.subagent && a.endsTurn === b.endsTurn && sameSteps(a.steps, b.steps));

/** One call of a run. It plays its entrance only when this run has never drawn it before: a long run
 *  mounts a row again each time it scrolls back into the window, or when find draws the whole run, and
 *  that is a return. Decided once per mount, so `enter` never changes under the memoized card while it
 *  animates. */
function StepCard({ step, sessionStatus, drawn, quiet = false }: { step: ToolStep; sessionStatus: SessionStatus; drawn: Set<string>; quiet?: boolean }) {
  // `quiet`: find drew the whole run at once to search it, so a row it brings is a return too.
  const [enter] = useState(() => step.enter && !quiet && !drawn.has(step.key));
  useEffect(() => { drawn.add(step.key); }, [drawn, step.key]);
  return <ToolCard block={step.block} sessionStatus={sessionStatus} enter={enter && step.enter} nested={step.nested} />;
}

/** A run's calls, under its summary line. A long run (STEPS_WINDOW_MIN) draws only the rows near the
 *  view; the rest stand as padding of their measured or estimated height, so the scrollbar, the
 *  follow-the-bottom and the scroll position all see the whole run. */
export function ToolSteps({ steps, sessionStatus }: { steps: readonly ToolStep[]; sessionStatus: SessionStatus }) {
  const listRef = useRef<HTMLDivElement>(null);
  const stepsRef = useRef(steps);
  stepsRef.current = steps;
  const memory = useRef<ToolOpenMemory | null>(null);
  memory.current ??= { open: new Map(), ids: () => stepsRef.current.map((s) => s.block.toolUseId) };
  const shared = useContext(DrawnToolSteps);
  const own = useRef<Set<string> | null>(null);
  const drawn = useRef<Set<string> | null>(null);
  drawn.current = shared ?? (own.current ??= new Set());
  const long = steps.length >= STEPS_WINDOW_MIN;
  const finding = useContext(Finding) && long;
  return (
    <ToolOpenMemoryContext.Provider value={memory.current}>
      {long && !finding
        ? <StepWindow steps={steps} sessionStatus={sessionStatus} listRef={listRef} drawn={drawn.current} />
        : (
          <div className="tool-group-steps" ref={listRef}>
            {steps.map((s) => <StepCard key={s.key} step={s} sessionStatus={sessionStatus} drawn={drawn.current!} quiet={finding} />)}
          </div>
        )}
    </ToolOpenMemoryContext.Provider>
  );
}

/** The drawn window of a long run. Each row is wrapped so it can be measured (a card grows when it
 *  opens) and so it can say where it stands in the run, since a reader of the list hears only the
 *  rows that are drawn. */
function StepWindow({ steps, sessionStatus, listRef, drawn: arrived }: { steps: readonly ToolStep[]; sessionStatus: SessionStatus; listRef: RefObject<HTMLDivElement | null>; drawn: Set<string> }) {
  /* `undefined` until looked for; `null` when nothing above scrolls, and then every row is drawn. */
  const [scroller, setScroller] = useState<HTMLElement | null | undefined>(undefined);
  const [margin, setMargin] = useState(0);
  const measureMargin = useCallback(() => {
    const list = listRef.current;
    if (!list || !scroller) return;
    const next = offsetIn(list, scroller);
    setMargin((was) => (Math.abs(was - next) < 1 ? was : next));
  }, [listRef, scroller]);
  useLayoutEffect(() => { if (listRef.current) setScroller(scrollParent(listRef.current)); }, [listRef]);
  // What is above the run moves it: every render here, and any resize of what the scroller holds.
  useLayoutEffect(measureMargin);
  useEffect(() => {
    const content = scroller?.firstElementChild;
    if (!content) return;
    const observer = new ResizeObserver(measureMargin);
    observer.observe(content);
    return () => observer.disconnect();
  }, [scroller, measureMargin]);
  /* The focused row stays drawn wherever the reader scrolls, so focus is never dropped to the page. */
  const focused = useRef<number | null>(null);
  const rangeExtractor = useCallback((range: Range) => {
    const drawn = defaultRangeExtractor(range);
    const f = focused.current;
    if (f === null || f >= range.count || drawn.includes(f)) return drawn;
    return [...drawn, f].sort((a, b) => a - b);
  }, []);
  const getItemKey = useCallback((index: number) => steps[index]?.key ?? index, [steps]);
  const virtual = useVirtualizer({
    count: steps.length, getScrollElement: () => scroller ?? null, estimateSize: () => STEP_ESTIMATE,
    overscan: STEP_OVERSCAN, gap: STEP_GAP, scrollMargin: margin, getItemKey, rangeExtractor,
  });
  const rows = scroller === null ? null : virtual.getVirtualItems();
  const first = rows?.[0], last = rows?.[rows.length - 1];
  const padTop = first ? first.start - margin : 0;
  const padBottom = last ? Math.max(0, virtual.getTotalSize() - (last.end - margin)) : 0;
  const drawn = rows ?? steps.map((_, index) => ({ index }));
  return (
    <div className="tool-group-steps" ref={listRef} role="list" style={{ paddingTop: padTop, paddingBottom: padBottom }}
      onFocus={(e) => { const at = (e.target as HTMLElement).closest<HTMLElement>("[data-index]"); focused.current = at ? Number(at.dataset.index) : null; }}
      onBlur={(e) => { if (!e.currentTarget.contains(e.relatedTarget as Node | null)) focused.current = null; }}>
      {drawn.map((row, k) => {
        const s = steps[row.index]!;
        const index = row.index;
        /* The focused row held far from the window: the rows between stand as a spacer, less the two
           gaps the column puts around it. */
        const prev = rows && k > 0 ? rows[k - 1]! : null;
        const skipped = prev && rows ? rows[k]!.start - prev.end - 2 * STEP_GAP : 0;
        return (
          <Fragment key={s.key}>
          {skipped > 0 && <div className="tool-step-gap" aria-hidden style={{ height: skipped }} />}
          <div className="tool-step" role="listitem" aria-setsize={steps.length} aria-posinset={index + 1}
            data-index={index} ref={rows ? virtual.measureElement : undefined}>
            <StepCard step={s} sessionStatus={sessionStatus} drawn={arrived} />
          </div>
          </Fragment>
        );
      })}
    </div>
  );
}
