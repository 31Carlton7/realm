import { useEffect, useRef, useState, type CSSProperties, type KeyboardEvent, type ReactNode } from "react";
import { Icon } from "@realm/ui";

/**
 * The product stages of a release's What's new (redesigns/56-whats-new.html): static scenes of the
 * product, each with a caption. Three ways to look at them, the mockup's directions: a deck paged by
 * dots (A), a gallery of tiles that open one by one (B), and the chaptered tour (C) that plays them
 * in turn. A release opts in by having an entry in STAGES; the scenes are drawn, not live, so a
 * release's stages are plain data keyed by its version, and its layout a `<!-- layout: -->` line.
 */
export type Stage = { id: StageId; tab: string; title: string; line: string };
type StageId = "results" | "tools" | "agents" | "ultra" | "files" | "library";

/** Releases that ship stages, by version. Every other release shows its changelog list. */
export const STAGES: Readonly<Record<string, readonly Stage[]>> = {
  "3.0.0": [
    { id: "results", tab: "New results", title: "Results come to you", line: "Finished work waits on Home until you open it." },
    { id: "tools", tab: "Tool calls", title: "Open any tool call", line: "Open a compact row to read the command output." },
    { id: "agents", tab: "Sub-agents", title: "See each sub-agent’s work", line: "Follow each sub-agent and open its transcript." },
    { id: "ultra", tab: "Claude Ultra", title: "Ultra effort for Claude", line: "Choose Ultra with Opus or Fable." },
    { id: "files", tab: "Attachment chips", title: "See what you attached", line: "Check your files before sending a prompt." },
    { id: "library", tab: "Document filters", title: "Find the right file", line: "Filter and sort documents for each space." },
  ],
};

/** The scenes' icons, by the mockup's Hugeicons names, at the size each slot draws. */
const I = ({ name, size = 16, className }: { name: string; size?: number; className?: string }) => <Icon name={name} size={size} className={className ? `hi ${className}` : "hi"} />;

function Scene({ id }: { id: StageId }): ReactNode {
  switch (id) {
    case "results":
      return (
        <div className="wn-window wn-result-window">
          <div className="wn-product-bar"><I name="home-09" /><b>Home</b><span className="wn-end"><I name="more" /></span></div>
          <div className="wn-product-body">
            <div className="wn-section-label"><b>New results</b><span className="wn-count">2</span></div>
            <div className="wn-result wn-highlight"><span className="wn-space purple"><I name="cube" size={17} /></span><span><b>Review the auth PR</b><small>Acme API · Finished 2m ago</small></span><i className="wn-unread" /><I name="chevronRight" size={15} /></div>
            <div className="wn-result"><span className="wn-space teal"><I name="cube" size={17} /></span><span><b>Compare settings layouts</b><small>Mobile app · Finished 8m ago</small></span><i className="wn-unread" /><I name="chevronRight" size={15} /></div>
          </div>
        </div>
      );
    case "tools":
      return (
        <div className="wn-window">
          <div className="wn-product-bar"><I name="chat" /><b>Fix logouts on refresh</b></div>
          <div className="wn-product-body wn-tool-demo">
            <div className="wn-small-row"><I name="toolLayers" size={14} /><b>Read 6 files, ran 2 commands</b><I name="chevronRight" size={14} /></div>
            <div className="wn-tool">
              <div className="wn-small-row"><I name="terminal" /><b>Ran</b><code>pnpm test src/auth</code><I name="chevronDown" size={14} /></div>
              <div className="wn-output"><code><span><I name="check02" size={13} /> Tests 48 passed</span><small>Exit 0 · 3.2s</small></code></div>
            </div>
          </div>
        </div>
      );
    case "agents":
      return (
        <div className="wn-window">
          <div className="wn-product-bar"><I name="team" /><b>Sub-agents</b><span className="wn-end"><I name="panelRight" /></span></div>
          <div className="wn-product-body">
            <div className="wn-agent"><span className="wn-engine claude"><I name="claudeStroke" size={18} /></span><span><b>Security review</b><small>Reading src/auth/reset.ts</small></span><span className="wn-state">Running</span></div>
            <div className="wn-agent wn-highlight"><span className="wn-engine codex"><I name="chatGpt" size={18} /></span><span><b>Test coverage</b><small>48 tests pass</small></span><span className="wn-state done"><I name="check02" size={13} /> Done</span><I name="chevronRight" size={14} /></div>
            <div className="wn-agent-report"><b>Report</b><small>Refresh rotation still needs a test.</small></div>
          </div>
        </div>
      );
    case "ultra":
      return (
        <div className="wn-window wn-effort-window">
          <div className="wn-product-bar"><span className="wn-engine claude"><I name="claudeStroke" size={17} /></span><b>Opus 5.5</b><span className="wn-end"><I name="chevronDown" size={14} /></span></div>
          <div className="wn-product-body">
            <div className="wn-section-label"><b>Effort</b><span className="wn-ultra-label">Ultra</span></div>
            <div className="wn-spectrum"><div className="wn-effort-stops">{Array.from({ length: 6 }, (_, i) => <i key={i} />)}</div><i className="wn-effort-knob" /></div>
            <div className="wn-scale"><span>None</span><span>Ultra</span></div>
          </div>
        </div>
      );
    case "files":
      return (
        <div className="wn-window wn-file-window">
          <div className="wn-product-body">
            <div className="wn-attachments">
              <div className="wn-file"><span className="wn-file-icon wn-file-thumb" /><span><b>settings-theme.png</b><small>Image · 2.4 MB</small></span><I name="close" size={14} /></div>
              <div className="wn-file"><span className="wn-file-icon"><I name="transcriptFileCode" size={18} /></span><span><b>theme.ts</b><small>TypeScript · 8 KB</small></span><I name="close" size={14} /></div>
            </div>
            <div className="wn-prompt-line">Match the theme in this screenshot.</div>
            <div className="wn-small-row"><I name="add" size={17} /><span className="wn-end" /><I name="mic" /><span className="wn-send"><I name="arrowUp" size={18} /></span></div>
          </div>
        </div>
      );
    case "library":
      return (
        <div className="wn-window">
          <div className="wn-product-bar"><I name="libraryBook" /><b>Library</b><span className="wn-end" /><span className="wn-library-action"><I name="filter" size={15} /><span>Filter</span><b>1</b></span><span className="wn-library-action"><I name="arrowUpDown" size={15} /><span>Sort</span></span></div>
          <div className="wn-product-body">
            <div className="wn-section-label"><span className="wn-filter-chip">PDF <I name="close" size={12} /></span><small>2 of 34</small></div>
            <div className="wn-result"><span className="wn-file-icon"><I name="documents" size={17} /></span><span><b>Release brief.pdf</b><small>Modified today</small></span><I name="chevronRight" size={14} /></div>
            <div className="wn-result"><span className="wn-file-icon"><I name="documents" size={17} /></span><span><b>API migration.pdf</b><small>Modified yesterday</small></span><I name="chevronRight" size={14} /></div>
          </div>
        </div>
      );
  }
}

export type StageLayout = "deck" | "gallery" | "film";
export const stageLayout = (named: string | undefined): StageLayout => (named === "gallery" || named === "film" ? named : "deck");

/** The tour gives every stage the same time, as the mockup does. */
export const CHAPTER_SECONDS = 7;
const clock = (seconds: number) => `${Math.floor(seconds / 60)}:${String(Math.floor(seconds % 60)).padStart(2, "0")}`;
export const tourLength = (stages: readonly Stage[]) => clock(stages.length * CHAPTER_SECONDS);

/**
 * Where the sheet is in its stages: the stage shown, the gallery's open tile, and the tour with its
 * clock. The mockup redraws the sheet on every change and puts the keyboard back where it was; here the
 * focus is asked for by selector and given after the change has drawn.
 */
export function useStageTour(stages: readonly Stage[], start: StageLayout) {
  const direction = start;
  const total = stages.length * CHAPTER_SECONDS;
  const [active, setActive] = useState(0);
  const [expanded, setExpanded] = useState(false);
  const [inTour, setInTour] = useState(direction === "film");
  const [started, setStarted] = useState(false);
  const [playing, setPlaying] = useState(false);
  const [elapsed, setElapsed] = useState(0);
  const before = useRef(0);
  const [focus, setFocus] = useState<{ selector: string } | null>(null);
  useEffect(() => {
    if (focus) document.querySelector<HTMLElement>(focus.selector)?.focus({ preventScroll: true });
  }, [focus]);

  useEffect(() => {
    if (!playing) return;
    let previous = performance.now();
    const timer = setInterval(() => {
      const now = performance.now();
      const step = (now - previous) / 1000;
      previous = now;
      setElapsed((e) => Math.min(total, e + step));
    }, 100);
    return () => clearInterval(timer);
  }, [playing, total]);
  useEffect(() => {
    if (!playing) return;
    if (elapsed >= total) { setActive(stages.length - 1); setPlaying(false); return; }
    const chapter = Math.floor(elapsed / CHAPTER_SECONDS);
    if (chapter !== active) setActive(chapter);
  }, [playing, elapsed, total, active, stages.length]);

  const select = (index: number, selector?: string) => {
    if (index < 0 || index >= stages.length) return;
    setActive(index);
    if (inTour) setElapsed(index * CHAPTER_SECONDS);
    if (!inTour && direction === "gallery") { setExpanded(true); selector = '[data-action="grid"]'; }
    if (selector) setFocus({ selector });
  };
  const play = () => {
    if (elapsed === total) { setActive(0); setElapsed(0); }
    setStarted(true);
    setPlaying(true);
  };
  const watch = () => {
    before.current = active;
    setActive(0);
    setElapsed(0);
    setInTour(true);
    play();
    setFocus({ selector: '[data-action="play"]' });
  };
  const back = () => {
    setInTour(false);
    setStarted(false);
    setPlaying(false);
    setActive(before.current);
    setFocus({ selector: '[data-action="watch"]' });
  };
  const toggle = () => { if (playing) setPlaying(false); else play(); };
  const grid = () => { setExpanded(false); setFocus({ selector: `[data-feature="${active}"]` }); };
  const layout: StageLayout = inTour ? "film" : direction === "gallery" ? "gallery" : "deck";
  return { layout, direction, active, expanded, started, playing, elapsed, total, select, watch, back, toggle, grid };
}
export type StageTour = ReturnType<typeof useStageTour>;

/** `again` remounts the scene when it changes, so its arrival plays again as the mockup's redraw does. */
const stageOf = (stage: Stage, again = "") => (
  <div key={`${stage.id}:${again}`} className={`wn-stage wn-stage-${stage.id}`} aria-label={`${stage.tab} preview`}><Scene id={stage.id} /></div>
);
const Caption = ({ stage }: { stage: Stage }) => <div className="wn-caption"><h2>{stage.title}</h2><p>{stage.line}</p></div>;

/** The deck's right column: the active stage and its caption, the pager, and whatever the sheet puts below. */
export function StageDeck({ stages, tour, footer }: { stages: readonly Stage[]; tour: StageTour; footer: ReactNode }) {
  const { active, select } = tour;
  const stage = stages[active]!;
  const key = (e: KeyboardEvent) => {
    if (e.key !== "ArrowLeft" && e.key !== "ArrowRight") return;
    e.preventDefault();
    const next = active + (e.key === "ArrowLeft" ? -1 : 1);
    select(next, `.wn-dot[data-feature="${next}"]`);
  };
  /* A step that lands on an end disables its own button, so the keyboard moves to that end's dot. */
  const step = (by: number, action: string) => {
    const next = active + by;
    select(next, next === 0 || next === stages.length - 1 ? `.wn-dot[data-feature="${next}"]` : `[data-action="${action}"]`);
  };
  return (
    <section className="wn-deck" onKeyDown={key}>
      <div className="wn-slide" aria-live="polite">
        {stageOf(stage)}
        <Caption stage={stage} />
      </div>
      <nav className="wn-pager" aria-label="Features">
        <button type="button" className="wn-icon" data-action="previous" aria-label="Previous feature" disabled={active === 0} onClick={() => step(-1, "previous")}><I name="chevronLeft" size={18} /></button>
        <div className="wn-dots">
          {stages.map((s, i) => (
            <button key={s.id} type="button" className="wn-dot" data-feature={i} aria-label={s.tab} aria-current={i === active ? "step" : undefined} onClick={() => select(i)}><i /></button>
          ))}
        </div>
        <button type="button" className="wn-icon" data-action="next" aria-label="Next feature" disabled={active === stages.length - 1} onClick={() => step(1, "next")}><I name="chevronRight" size={18} /></button>
      </nav>
      {footer}
    </section>
  );
}

/** Direction B: every stage a tile, and one tile opened to the stage and its caption. */
export function StageGallery({ stages, tour, footer }: { stages: readonly Stage[]; tour: StageTour; footer: ReactNode }) {
  const { active, expanded, select, grid } = tour;
  const stage = stages[active]!;
  return (
    <section className="wn-gallery-body">
      {expanded ? (
        <div className="wn-expanded">
          <button type="button" className="wn-back" data-action="grid" onClick={grid}><I name="chevronLeft" />All highlights</button>
          {stageOf(stage)}
          <Caption stage={stage} />
        </div>
      ) : (
        <div className="wn-gallery">
          {stages.map((s, i) => (
            <article key={s.id} className="wn-tile">
              {stageOf(s)}
              <button type="button" className="wn-tile-label" data-feature={i} onClick={() => select(i)}><b>{s.title}</b><I name="expand" size={14} /></button>
            </article>
          ))}
        </div>
      )}
      {footer}
    </section>
  );
}

/** Direction C: the tour. It plays the stages one chapter after another on a clock, with the chapters beside it to jump to. */
export function StageFilm({ stages, tour, title, mark, footer }: { stages: readonly Stage[]; tour: StageTour; title: string; mark: string; footer: ReactNode }) {
  const { active, direction, started, playing, elapsed, total, select, toggle, back } = tour;
  const stage = stages[active]!;
  const label = playing ? "Pause the tour" : elapsed === total ? "Replay the tour" : started ? "Resume the tour" : "Watch the tour";
  return (
    <>
      <header className="wn-film-head"><h1>{title}</h1></header>
      <div className="wn-theater">
        <section className="wn-movie" aria-label="Feature tour">
          <div className="wn-screen">{stageOf(stage, String(playing))}<img className="wn-mark" src={mark} alt="" draggable={false} /></div>
          <div className="wn-playbar">
            <div className="wn-progress" aria-hidden="true">
              {stages.map((s, i) => (
                <i key={s.id} data-segment={i}><b style={{ "--progress": Math.max(0, Math.min(1, (elapsed - i * CHAPTER_SECONDS) / CHAPTER_SECONDS)) } as CSSProperties} /></i>
              ))}
            </div>
            <div className="wn-transport">
              <button type="button" className="wn-watch" data-action="play" onClick={toggle}><I name={playing ? "pause" : "play"} className="wn-play-icon" /><span>{label}</span></button>
              <time><span>{clock(elapsed)}</span> / {clock(total)}</time>
            </div>
          </div>
          <div aria-live="polite" className="wn-film-caption"><Caption stage={stage} /></div>
        </section>
        <nav className="wn-chapters" aria-label="Tour chapters">
          {stages.map((s, i) => (
            <button key={s.id} type="button" className="wn-chapter" data-feature={i} aria-current={i === active ? "step" : undefined} onClick={() => select(i)}>
              <time>{clock(i * CHAPTER_SECONDS)}</time><b>{s.tab}</b><I name="chevronRight" size={14} />
            </button>
          ))}
        </nav>
      </div>
      {direction !== "film" && <button type="button" className="wn-back wn-tour-back" data-action="back" onClick={back}><I name="chevronLeft" />Back to highlights</button>}
      {footer}
    </>
  );
}
