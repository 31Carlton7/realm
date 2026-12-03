import { useEffect, useState, type KeyboardEvent, type ReactNode } from "react";
import { Icon } from "@realm/ui";

/**
 * The paged product stages of a release's What's new (redesigns/56-whats-new.html, direction A): one
 * static scene of the product, a caption, and pager dots. A release opts in by having an entry in
 * STAGES; the scenes are drawn, not live, so a release's stages are plain data keyed by its version.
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

/** The deck's right column: the active stage and its caption, the pager, and whatever the sheet puts below. */
export function StageDeck({ stages, footer }: { stages: readonly Stage[]; footer: ReactNode }) {
  const [active, setActive] = useState(0);
  const [focusDot, setFocusDot] = useState<number | null>(null);
  const go = (index: number) => { if (index >= 0 && index < stages.length) setActive(index); };
  const stage = stages[active]!;
  useEffect(() => {
    if (focusDot !== null) document.querySelector<HTMLElement>(`.wn-dot[data-feature="${focusDot}"]`)?.focus({ preventScroll: true });
  }, [focusDot, active]);
  const key = (e: KeyboardEvent) => {
    if (e.key !== "ArrowLeft" && e.key !== "ArrowRight") return;
    e.preventDefault();
    const next = active + (e.key === "ArrowLeft" ? -1 : 1);
    if (next < 0 || next >= stages.length) return;
    go(next);
    setFocusDot(next);
  };
  return (
    <section className="wn-deck" onKeyDown={key}>
      <div className="wn-slide" aria-live="polite">
        <div key={stage.id} className={`wn-stage wn-stage-${stage.id}`} aria-label={`${stage.tab} preview`}><Scene id={stage.id} /></div>
        <div className="wn-caption"><h2>{stage.title}</h2><p>{stage.line}</p></div>
      </div>
      <nav className="wn-pager" aria-label="Features">
        <button type="button" className="wn-icon" data-action="previous" aria-label="Previous feature" disabled={active === 0} onClick={() => go(active - 1)}><I name="chevronLeft" size={18} /></button>
        <div className="wn-dots">
          {stages.map((s, i) => (
            <button key={s.id} type="button" className="wn-dot" data-feature={i} aria-label={s.tab} aria-current={i === active ? "step" : undefined} onClick={() => { go(i); setFocusDot(null); }}><i /></button>
          ))}
        </div>
        <button type="button" className="wn-icon" data-action="next" aria-label="Next feature" disabled={active === stages.length - 1} onClick={() => go(active + 1)}><I name="chevronRight" size={18} /></button>
      </nav>
      {footer}
    </section>
  );
}
