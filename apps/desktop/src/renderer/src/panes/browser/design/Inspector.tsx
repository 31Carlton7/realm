import { useId, type ReactNode } from "react";
import type { DesignElement } from "@realm/contracts";
import { Icon } from "@realm/ui";
import { formatDuration } from "../../session/tool-group";
import { SubagentModelMark } from "../../agents-tab/StateMark";
import type { RunningEdit } from "./use-design-runs";
import type { DesignGroup } from "./use-design-mode";
import { ChangeList } from "./ChangeList";
import { changesCount, filesPhrase } from "./changes";
import { InspectorFields, type OnEdit, type Pending } from "./InspectorFields";
import { elementName } from "./read-styles";

/** Every agent editing a page at once, the selected element's own session first. */
function Running({ runs, sessionId, element }: { runs: RunningEdit[]; sessionId: string | null; element: DesignElement | null }) {
  if (runs.length === 0) return null;
  const ordered = [...runs].sort((a, b) => Number(b.sessionId === sessionId) - Number(a.sessionId === sessionId));
  return <div className="dm-running" role="status">
    <div className="dm-running-h">Currently running<span className="dm-running-c">{runs.length}</span></div>
    {ordered.map((run) => {
      const own = run.sessionId === sessionId && element ? elementName(element.selector, element.tag).name : null;
      const detail = [own, run.file].filter(Boolean).join(" · ");
      return <div key={run.sessionId} className="dm-ra" data-on={run.sessionId === sessionId || undefined}>
        <SubagentModelMark kind={run.kind} size={16} />
        <div className="dm-ra-b"><div className="dm-ra-n">{run.model}</div>{detail && <div className="dm-ra-t">{detail}</div>}</div>
        <span className="dm-ra-m">{formatDuration(run.elapsedMs)}</span>
      </div>;
    })}
  </div>;
}

/** The column's foot, the same on both tabs: where every pending edit and comment on the page goes. A
 *  local page's go to the session's agent in one ask (Apply), or into the main prompter as one change
 *  request; any other site's can only be copied, because nothing Realm edits there is saved. With
 *  nothing pending, where the selected element's would go. */
function Foot({ file, groups, local, model, onSend, onApply, onCopy }: {
  file: string | null; groups: DesignGroup[]; local: boolean; model: string | null; onSend(): void; onApply(): void; onCopy(): void;
}) {
  const edits = groups.reduce((n, g) => n + Object.keys(g.changes).length, 0);
  const comments = groups.reduce((n, g) => n + g.comments.length, 0);
  if (edits + comments === 0) return file ? <div className="dm-note"><Icon name="transcriptFileCode" size={12} />Edits save to <b>{file}</b></div> : null;
  if (local) {
    const files = filesPhrase(groups.map((g) => (g.element.source ? g.element.source.file.split("/").pop() ?? null : null)));
    return <div className="dm-foot">
      <span className="dm-foot-t"><b>{changesCount(edits, comments)}</b>{files && ` ${files}`}</span>
      <div className="dm-foot-btns">
        <button type="button" className="btn sm" onClick={onSend}><span>Send to prompter</span></button>
        <button type="button" className="btn sm primary" title={model ? `Apply with ${model}` : undefined} onClick={onApply}><span>{model ? `Apply with ${model}` : "Apply"}</span></button>
      </div>
    </div>;
  }
  return <div className="dm-foot" role="status">
    <span className="dm-foot-t">This isn’t a localhost site, so these edits can’t be saved. They stay until the page reloads.</span>
    <button type="button" className="btn sm secondary" onClick={onCopy}><Icon name="copy" size={14} />Copy changes</button>
  </div>;
}

/** The Design tab's foot while a frame is current: Match this frame with an element selected, Build it
 *  with none, either one ask to the session's agent; Send to prompter puts the same ask in the draft. */
function FrameFoot({ frame, element, model, onMatch, onSend }: { frame: string; element: string | null; model: string | null; onMatch(): void; onSend(): void }) {
  const tip = model ? `Ask ${model} to ${element ? "change the page to match the frame" : "build the frame in the checkout"}` : undefined;
  return <div className="dm-foot">
    <span className="dm-foot-t">{element ? <>Match <b>{element}</b> to <b>{frame}</b></> : <>Build <b>{frame}</b> as new UI</>}</span>
    <div className="dm-foot-btns">
      <button type="button" className="btn sm" onClick={onSend}><span>Send to prompter</span></button>
      <button type="button" className="btn sm primary" title={tip} onClick={onMatch}><span>{element ? "Match this frame" : "Build it"}</span></button>
    </div>
  </div>;
}

export type DesignTab = "element" | "changes" | "design";

/** The column's head: Realm's one segmented control, with the count of pending edits riding Changes. */
function Tabs({ tab, count, onTab }: { tab: DesignTab; count: number; onTab(tab: DesignTab): void }) {
  const name = useId();
  const option = (value: DesignTab, label: string, extra?: ReactNode) => <label className="seg-opt" data-selected={tab === value || undefined}>
    <input type="radio" name={name} value={value} checked={tab === value} onChange={() => onTab(value)} />{label}{extra}
  </label>;
  return <div className="dm-tabs">
    <fieldset className="seg dm-tabs-seg">
      <legend className="visually-hidden">Show</legend>
      {option("element", "Element")}
      {option("changes", "Changes", count > 0 && <span className="dm-tabs-n">{count}</span>)}
      {option("design", "Design")}
    </fieldset>
  </div>;
}

/**
 * Design mode's inspector column. Element is what the picked element is, read off the page, in the
 * mock's compact rows: each value can be changed in place, and the change shows on the page at once.
 * Changes is every pending edit on the page, with Versions under them. Design is the design files the
 * page is compared with and the two design connections. The foot says where the edits go.
 */
export function Inspector({ element, tab = "element", onTab = () => {}, runs = [], sessionId = null, pending = {}, groups = [], local = false, model = null,
  onEdit = () => {}, onDrop = () => {}, onDropComment = () => {}, onSend = () => {}, onApply = () => {}, onCopy = () => {}, onPin, versions, design,
  frame = null, onMatch = () => {}, onFrameSend = () => {} }: {
  element: DesignElement | null;
  tab?: DesignTab;
  onTab?(tab: DesignTab): void;
  runs?: RunningEdit[];
  sessionId?: string | null;
  /** The selected element's pending edits, by field. */
  pending?: Pending;
  /** Every element's pending edits on this page, newest first. */
  groups?: DesignGroup[];
  local?: boolean;
  /** The session's current model, as the prompter's chip names it, for Apply. */
  model?: string | null;
  onEdit?: OnEdit;
  onDrop?(selector: string, key: string): void;
  onDropComment?(selector: string, index: number): void;
  onSend?(): void;
  /** Sends every pending edit and comment to the session's agent in one ask. */
  onApply?(): void;
  onCopy?(): void;
  /** Pins several elements to send together instead (annotate), from the empty state. */
  onPin?(): void;
  versions?: ReactNode;
  /** The Design tab's body: the design files and the two design connections. */
  design?: ReactNode;
  /** The current design frame's name, when the Design tab has one. */
  frame?: string | null;
  /** Asks the session's agent to match the current frame, or to build it with nothing selected. */
  onMatch?(): void;
  /** Puts the same ask in the session's prompter. */
  onFrameSend?(): void;
}) {
  const count = groups.reduce((n, g) => n + Object.keys(g.changes).length, 0);
  const file = element?.source ? element.source.file.split("/").pop() ?? null : null;
  const foot = <Foot file={file} groups={groups} local={local} model={model} onSend={onSend} onApply={onApply} onCopy={onCopy} />;
  if (tab === "design") {
    return <aside className="dm-insp" aria-label="Inspector">
      <Tabs tab={tab} count={count} onTab={onTab} />
      {design}
      {frame ? <FrameFoot frame={frame} element={element ? elementName(element.selector, element.tag).name : null} model={model} onMatch={onMatch} onSend={onFrameSend} /> : foot}
    </aside>;
  }
  if (tab === "changes") {
    return <aside className="dm-insp" aria-label="Inspector">
      <Tabs tab={tab} count={count} onTab={onTab} />
      <ChangeList groups={groups} onDrop={onDrop} onDropComment={onDropComment} versions={versions} />
      {foot}
    </aside>;
  }
  if (!element) {
    return <aside className="dm-insp" aria-label="Inspector">
      <Tabs tab={tab} count={count} onTab={onTab} />
      <div className="dm-empty">
        <span className="dm-tile"><Icon name="designPick" size={20} /></span>
        <span className="dm-empty-title">Click to select</span>
        <span className="dm-empty-cap">Point at anything to see it. Click it to edit it or ask the agent. Hold ⌥ to use the page.</span>
        {onPin && <button type="button" className="btn sm secondary" onClick={onPin}><Icon name="pin" size={14} />Pin several to send together</button>}
      </div>
      <Running runs={runs} sessionId={sessionId} element={element} />
      {foot}
    </aside>;
  }
  const { name, tag } = elementName(element.selector, element.tag);
  return <aside className="dm-insp" aria-label="Inspector">
    <Tabs tab={tab} count={count} onTab={onTab} />
    <div className="dm-head">
      <div className="dm-name">{name}<span className="dm-tagchip">{tag}</span></div>
      {element.source && <div className="dm-src"><Icon name="transcriptFileCode" size={12} />{file}:{element.source.line}<Icon name="external" size={12} /></div>}
    </div>
    <Running runs={runs} sessionId={sessionId} element={element} />
    <InspectorFields element={element} pending={pending} onEdit={onEdit} />
    {foot}
  </aside>;
}
