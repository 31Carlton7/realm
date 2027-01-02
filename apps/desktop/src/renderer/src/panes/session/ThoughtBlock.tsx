import { Icon } from "@realm/ui";
import { memo, useCallback, useContext, useLayoutEffect, useRef, useState, type MouseEvent as ReactMouseEvent } from "react";
import type { SessionStatus } from "@realm/contracts";
import { Spinner } from "../../components/Spinner";
import { Fold, useFold } from "../../find/fold";
import { Markdown } from "./Markdown";
import { ToolCard, ToolObject, ToolSteps, groupLabel, useToolRun } from "./ToolCard";
import { ToolThumbOpen, ToolThumbs, useNearView } from "./ToolThumbs";
import { clip, pastVerb, toolSummary, toolVerb } from "./tool-summary";
import { GROUP_MIN, formatCallDuration, sameSteps, type ToolBlock, type ToolStep } from "./tool-group";
import { runThumbs, viewedOf } from "./tool-thumbs";

/** Codex sums its reasoning up under a bold heading. Said as the title it is, not as a shout. */
export function thoughtTitle(text: string): string {
  return text.replace(/^\s*\*\*([^*\n]+)\*\*[ \t]*(?=\n|$)/, "$1");
}

/** Whether a drag inside `el` has just selected text, so the click that ends it is not a toggle. */
const selecting = (el: HTMLElement): boolean => {
  const s = el.ownerDocument.getSelection();
  return !!s && !s.isCollapsed && el.contains(s.anchorNode);
};

/**
 * A thought, as the title of the work it led to. The thought's words head the block, and the line
 * under them says what the run under it is doing or did, or names the one call it made; one click
 * opens the calls. A thought that led to nothing more is the same title with no line under it.
 *
 * The block is keyed on the thought, so the calls arriving under a thought already on screen join
 * it: nothing remounts and the title does not move. Memoized on what it draws, as a run is, so an
 * event elsewhere in the log draws no settled block again.
 */
export const ThoughtBlock = memo(function ThoughtBlock({ text, steps, sessionStatus, endsTurn = false, enter = false }: {
  text: string; steps: readonly ToolStep[]; sessionStatus: SessionStatus;
  /** Nothing the agent said or did came after this block in its turn (`ToolGroup`'s). */
  endsTurn?: boolean; enter?: boolean;
}) {
  const [startedAlone] = useState(steps.length === 0);
  const one = steps.length > 0 && steps.length < GROUP_MIN ? steps[0]!.block : null;
  // A lone call does not open itself while it works, as it never did on its own line: its body is a
  // command's output, and it would close again the moment the next call made it a run.
  const run = useToolRun(steps, sessionStatus, endsTurn, !one || !!one.result?.isError);
  const { open, setManual, summary, working } = run;
  const thumbOpen = useContext(ToolThumbOpen);
  const viewed = thumbOpen && !one ? viewedOf(run.blocks) : undefined;
  const thumbs = thumbOpen && !open ? runThumbs(run.blocks) : [];
  const block = useRef<HTMLDivElement>(null);
  const near = useNearView(block, thumbs.length > 0);
  const toggle = () => setManual(!open);
  const button = useRef<HTMLButtonElement>(null);

  /* Cut: the first paragraph runs past three lines, or there is more than one block. Measured, since
     only the laid-out text knows; a thought with nothing under it offers to open only when cut. */
  const title = useRef<HTMLDivElement>(null);
  const [cut, setCut] = useState(false);
  const openNow = useRef(open);
  openNow.current = open;
  useLayoutEffect(() => {
    const body = title.current?.querySelector<HTMLElement>(".md > div");
    if (!body) return;
    // Open, nothing is cut, and the button that closes it again has to stay.
    const measure = () => {
      if (openNow.current) return;
      const first = body.firstElementChild as HTMLElement | null;
      setCut(body.childElementCount > 1 || (!!first && first.scrollHeight > first.clientHeight + 1));
    };
    measure();
    if (typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(measure);
    observer.observe(body);
    return () => observer.disconnect();
  }, [text, open]);
  // Find reaches the words cut from the title: a match there opens the block.
  const titleFold = useFold(open, () => setManual(true));
  const titleRef = useCallback((el: HTMLDivElement | null) => { title.current = el; return titleFold.ref(el); }, [titleFold.ref]);

  const opens = steps.length > 0 || cut;
  const onHead = (e: ReactMouseEvent<HTMLDivElement>) => {
    if (!opens || selecting(e.currentTarget)) return;
    const control = (e.target as Element).closest("a, button, input, [role=button], [role=link]");
    if (control && control !== button.current) return;
    toggle();
  };

  const time = one?.endedAt !== undefined ? formatCallDuration(one.endedAt - one.ts) : steps.length > 0 ? run.workedFor : null;
  const calls = one ? "the call" : steps.length > 0 ? `${run.blocks.length} tool calls` : "the whole thought";
  return (
    <div className="thought" ref={block} data-open={open || undefined} data-opens={opens || undefined} data-working={working || undefined} data-enter={enter || undefined}>
      <div className="thought-head" onClick={onHead}>
        <Icon name="idea" size={16} className="thought-mark" />
        <div className="thought-text">
          <div className="thought-title" ref={titleRef} data-folded={(cut && !open) || undefined}>
            <Markdown text={thoughtTitle(text)} />
          </div>
          {steps.length > 0 && (
            <div className="thought-sub" data-enter={(startedAlone && steps[0]?.enter) || undefined}>
              {one ? <CallLine block={one} working={working} /> : <span className="thought-sub-run">{working && summary.liveStep ? summary.liveStep : groupLabel(summary, run.blocks.length, viewed)}</span>}
              {summary.unasked > 0 && <span className="tool-meta" data-tone="quiet">{one ? "Ran without asking" : `${summary.unasked} ran without asking`}</span>}
              {summary.failed > 0 && <span className="tool-failed"><Icon name="alertCircle" size={12} />{one ? "Failed" : `${summary.failed} failed`}</span>}
            </div>
          )}
        </div>
        {opens && (
          <button ref={button} type="button" className="thought-toggle" aria-expanded={open}
            aria-label={`${open ? "Hide" : "Show"} ${calls}`}>
            {time && <span className="tool-time">{time}</span>}
            {working && one ? <Spinner size={12} /> : <Icon name="chevronRight" size={14} className="tool-chevron" />}
          </button>
        )}
      </div>
      {thumbOpen && thumbs.length > 0 && <ToolThumbs thumbs={thumbs} ask={near} onOpen={thumbOpen} />}
      {one
        ? <Fold open={open} onOpen={() => setManual(true)}><div className="thought-call"><ToolCard block={one} sessionStatus={sessionStatus} nested={steps[0]!.nested} shown={open} /></div></Fold>
        : steps.length > 0 && <Fold open={open} onOpen={() => setManual(true)}><div className="thought-steps"><ToolSteps steps={steps} sessionStatus={sessionStatus} /></div></Fold>}
    </div>
  );
}, (a, b) => a.text === b.text && a.sessionStatus === b.sessionStatus && a.endsTurn === b.endsTurn && a.enter === b.enter && sameSteps(a.steps, b.steps));

/** The one call's own line: its verb and what it was done to, cut to one line. */
function CallLine({ block, working }: { block: ToolBlock; working: boolean }) {
  const verb = toolVerb(block.name, block.toolKind);
  const said = toolSummary(block.name, block.input);
  const name = working ? (verb === "Run" ? "Running" : verb) : block.result ? pastVerb(verb) : verb;
  return (
    <span className="thought-sub-call">
      <span className="thought-sub-verb">{name}</span>
      <span className="tool-object"><ToolObject block={block} summary={clip(said)} title={clip(said, 400)} /></span>
    </span>
  );
}
