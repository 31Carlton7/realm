import { useState, type ReactNode } from "react";
import type { DesignEdit, DesignElement } from "@realm/contracts";
import { Icon } from "@realm/ui";
import { formatDuration } from "../../session/tool-group";
import { SubagentModelMark } from "../../agents-tab/StateMark";
import type { RunningEdit } from "./use-design-runs";
import type { DesignChange } from "./use-design-mode";
import { borderLabel, elementName, firstFont, hexOf, paddingVH, px, radiusLabel, weightName, WEIGHTS } from "./read-styles";

type OnEdit = (key: string, change: DesignChange) => void;

/** One editable field in the mock's compact row: a leading key or glyph, and the value, applied as typed. */
function Field({ id, label, value, title, lead, mono, edited, onEdit, toEdits }: {
  id: string; label: string; value: string; title?: string; lead?: ReactNode; mono?: boolean; edited: boolean;
  onEdit: OnEdit; toEdits(value: string): DesignEdit[] | null;
}) {
  const [draft, setDraft] = useState(value);
  return <label className="dm-field" title={title} data-edited={edited || undefined}>
    {lead}
    <input className={mono ? "dm-v dm-input dm-mono" : "dm-v dm-input"} aria-label={label} value={draft} spellCheck={false}
      onChange={(event) => {
        const next = event.target.value;
        setDraft(next);
        const edits = toEdits(next.trim());
        if (edits) onEdit(id, { label, from: value, to: next.trim(), edits });
      }} />
  </label>;
}

const pxOf = (prop: DesignEdit["prop"]) => (v: string) => (/^\d+(\.\d+)?$/.test(v) ? [{ prop, value: `${v}px` }] : null);
const hexTo = (prop: DesignEdit["prop"]) => (v: string) => (/^#?[0-9a-f]{6}$/i.test(v) ? [{ prop, value: `#${v.replace("#", "")}` }] : null);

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

/** The inspector's foot: where the edits go. A local page's turn into a change request in the main
 *  prompter; any other site's can only be copied, because nothing Realm edits there is saved. */
function Foot({ file, changes, local, onSend, onCopy }: { file: string | null; changes: DesignChange[]; local: boolean; onSend(): void; onCopy(): void }) {
  if (changes.length === 0) return file ? <div className="dm-note"><Icon name="transcriptFileCode" size={12} />Edits save to <b>{file}</b></div> : null;
  const count = `${changes.length} ${changes.length === 1 ? "edit" : "edits"}`;
  if (local) {
    return <div className="dm-foot">
      <span className="dm-foot-t">{count}{file && <> to <b>{file}</b></>}</span>
      <button type="button" className="btn sm primary" onClick={onSend}>Send to prompter</button>
    </div>;
  }
  return <div className="dm-foot" role="status">
    <span className="dm-foot-t">This isn’t a localhost site, so these edits can’t be saved. They stay until the page reloads.</span>
    <button type="button" className="btn sm secondary" onClick={onCopy}><Icon name="copy" size={14} />Copy changes</button>
  </div>;
}

/**
 * Design mode's inspector column: what the picked element is, read off the page, in the mock's
 * compact rows. Each value can be changed in place, and the change shows on the page at once; the
 * foot says where the edits go, and Versions moves between what the agent has applied.
 */
export function Inspector({ element, runs = [], sessionId = null, changes = [], edited = new Set(), local = false, onEdit = () => {}, onSend = () => {}, onCopy = () => {}, onPin, versions }: {
  element: DesignElement | null;
  runs?: RunningEdit[];
  sessionId?: string | null;
  changes?: DesignChange[];
  edited?: Set<string>;
  local?: boolean;
  onEdit?: OnEdit;
  onSend?(): void;
  onCopy?(): void;
  /** Pins several elements to send together instead (annotate), from the empty state. */
  onPin?(): void;
  versions?: ReactNode;
}) {
  if (!element) {
    return <aside className="dm-insp" aria-label="Inspector">
      <div className="dm-empty">
        <span className="dm-tile"><Icon name="designPick" size={20} /></span>
        <span className="dm-empty-title">Click to select</span>
        <span className="dm-empty-cap">Point at anything to see it. Click it to edit it or ask the agent. Hold ⌥ to use the page.</span>
        {onPin && <button type="button" className="btn sm secondary" onClick={onPin}><Icon name="pin" size={14} />Pin several to send together</button>}
      </div>
      <Running runs={runs} sessionId={sessionId} element={element} />
    </aside>;
  }
  const { name, tag } = elementName(element.selector, element.tag);
  const { type, colour, spacing, shape } = element.styles;
  const pad = paddingVH(spacing.padding);
  const file = element.source ? element.source.file.split("/").pop() ?? null : null;
  const field = (id: string) => ({ id, edited: edited.has(id), onEdit });
  const fill = hexOf(colour.fill), ink = hexOf(colour.ink);
  const weights = Object.entries(WEIGHTS);
  return <aside className="dm-insp" aria-label="Inspector">
    <div className="dm-head">
      <div className="dm-name">{name}<span className="dm-tagchip">{tag}</span></div>
      {element.source && <div className="dm-src"><Icon name="transcriptFileCode" size={12} />{file}:{element.source.line}<Icon name="external" size={12} /></div>}
    </div>
    <Running runs={runs} sessionId={sessionId} element={element} />
    {element.text && <div className="dm-sec">
      <div className="dm-sec-t">Text</div>
      <Field {...field("text")} label="Text" value={element.text} toEdits={(v) => [{ prop: "text", value: v }]} />
    </div>}
    <div className="dm-sec">
      <div className="dm-sec-t">Type</div>
      <div className="dm-r2">
        <Field {...field("family")} label="Font" value={firstFont(type.family)} toEdits={(v) => (v ? [{ prop: "font-family", value: v }] : null)} />
        <Field {...field("size")} label="Font size" value={px(type.size)} lead={<span className="dm-k">Aa</span>} toEdits={pxOf("font-size")} />
      </div>
      <div className="dm-r2">
        <label className="dm-field" data-edited={edited.has("weight") || undefined}>
          <select className="dm-v dm-input dm-select" aria-label="Weight" defaultValue={type.weight}
            onChange={(event) => onEdit("weight", { label: "Weight", from: weightName(type.weight), to: weightName(event.target.value), edits: [{ prop: "font-weight", value: event.target.value }] })}>
            {!WEIGHTS[type.weight] && <option value={type.weight}>{type.weight}</option>}
            {weights.map(([value, label]) => <option key={value} value={value}>{label}</option>)}
          </select>
          <Icon name="chevronDown" size={12} className="dm-chev" />
        </label>
        <Field {...field("leading")} label="Line height" value={px(type.leading)} lead={<span className="dm-k">↕</span>} toEdits={pxOf("line-height")} />
      </div>
    </div>
    <div className="dm-sec">
      <div className="dm-sec-t">Colour</div>
      <div className="dm-r2">
        <Field {...field("fill")} label="Fill" value={fill ?? "None"} mono lead={<span className="dm-sw" data-none={fill === null || undefined} style={fill ? { background: `#${fill}` } : undefined} />} toEdits={hexTo("background-color")} />
        <Field {...field("ink")} label="Text colour" value={ink ?? "None"} mono lead={<span className="dm-sw" data-none={ink === null || undefined} style={ink ? { background: `#${ink}` } : undefined} />} toEdits={hexTo("color")} />
      </div>
    </div>
    <div className="dm-sec">
      <div className="dm-sec-t">Spacing</div>
      <div className="dm-r2">
        <Field {...field("padV")} label="Padding, top and bottom" title="Padding, top and bottom" value={pad.v} lead={<span className="dm-k">V</span>}
          toEdits={(v) => pxOf("padding-top")(v) && [{ prop: "padding-top", value: `${v}px` }, { prop: "padding-bottom", value: `${v}px` }]} />
        <Field {...field("padH")} label="Padding, left and right" title="Padding, left and right" value={pad.h} lead={<span className="dm-k">H</span>}
          toEdits={(v) => pxOf("padding-left")(v) && [{ prop: "padding-left", value: `${v}px` }, { prop: "padding-right", value: `${v}px` }]} />
      </div>
    </div>
    <div className="dm-sec">
      <div className="dm-sec-t">Shape</div>
      <div className="dm-r2">
        <Field {...field("radius")} label="Corner radius" value={radiusLabel(shape.radius, element.rect)} lead={<Icon name="squareRoundCorner" size={14} />}
          toEdits={(v) => (/^full$/i.test(v) ? [{ prop: "border-radius", value: "9999px" }] : pxOf("border-radius")(v))} />
        <div className="dm-field"><span className="dm-v dm-quiet">{borderLabel(shape.border)}</span></div>
      </div>
    </div>
    {versions}
    <Foot file={file} changes={changes} local={local} onSend={onSend} onCopy={onCopy} />
  </aside>;
}
