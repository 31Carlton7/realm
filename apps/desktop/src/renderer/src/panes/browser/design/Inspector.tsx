import { useId, useState, type ReactNode } from "react";
import type { DesignEdit, DesignElement } from "@realm/contracts";
import { Icon } from "@realm/ui";
import { formatDuration } from "../../session/tool-group";
import { SubagentModelMark } from "../../agents-tab/StateMark";
import type { RunningEdit } from "./use-design-runs";
import type { DesignChange } from "./use-design-mode";
import { alignCell, alignEdits, borderOf, borderWidthEdits, directionEdits, directionOf, DIRECTIONS, elementName, firstFont, hexOf, opacityEdits, opacityPercent,
  paddingVH, px, radiusLabel, sizeEdits, TEXT_ALIGNS, textAlignOf, trackingPx, weightName, WEIGHTS, type Direction, type Layout, type TextAlign } from "./read-styles";

type OnEdit = (key: string, change: DesignChange) => void;

/** One editable field in the mock's compact row: a leading key or glyph, and the value, applied as typed. */
function Field({ id, label, value, title, lead, trail, mono, edited, onEdit, toEdits }: {
  id: string; label: string; value: string; title?: string; lead?: ReactNode; trail?: string; mono?: boolean; edited: boolean;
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
    {trail && <span className="dm-v dm-quiet">{trail}</span>}
  </label>;
}

const pxOf = (prop: DesignEdit["prop"]) => (v: string) => (/^\d+(\.\d+)?$/.test(v) ? [{ prop, value: `${v}px` }] : null);
const hexTo = (prop: DesignEdit["prop"]) => (v: string) => (/^#?[0-9a-f]{6}$/i.test(v) ? [{ prop, value: `#${v.replace("#", "")}` }] : null);
const swatch = (hex: string | null) => <span className="dm-sw" data-none={hex === null || undefined} style={hex ? { background: `#${hex}` } : undefined} />;

const DIRECTION_NAMES: Record<Direction, string> = { none: "No layout", row: "Row", column: "Column", wrap: "Wrap" };
const DIRECTION_GLYPHS = { none: "minus", row: "arrowRight", column: "arrowDown", wrap: "grid" } as const;
const CELLS = ["Top left", "Top centre", "Top right", "Middle left", "Centre", "Middle right", "Bottom left", "Bottom centre", "Bottom right"];

/** Layout: the size on each axis, the flex direction and gap, the alignment grid, padding, and margin
 *  read-only under a fold. Gap and alignment are drawn only for a flex container. */
function LayoutSection({ layout, rect, spacing, edited, onEdit }: {
  layout: Layout; rect: DesignElement["rect"]; spacing: DesignElement["styles"]["spacing"]; edited: Set<string>; onEdit: OnEdit;
}) {
  const name = useId();
  const [direction, setDirection] = useState(directionOf(layout));
  const [cell, setCell] = useState(alignCell(layout, directionOf(layout)));
  const field = (id: string) => ({ id, edited: edited.has(id), onEdit });
  const pad = paddingVH(spacing.padding), mar = paddingVH(spacing.margin);
  const size = (value: string, measured: number) => (/^(Fill|Hug)$/.test(value) ? String(Math.round(measured)) : undefined);
  const align = (next: number, along: Direction) =>
    onEdit("align", { label: "Alignment", from: cell === null ? "None" : CELLS[cell]!, to: CELLS[next]!, edits: alignEdits(next, along) });
  const choose = (next: Direction) => {
    onEdit("direction", { label: "Direction", from: DIRECTION_NAMES[directionOf(layout)], to: DIRECTION_NAMES[next], edits: directionEdits(next, layout.display) });
    setDirection(next);
    if (next !== "none" && cell !== null && edited.has("align")) align(cell, next);
  };
  return <div className="dm-sec">
    <div className="dm-sec-t">Layout</div>
    <div className="dm-r2">
      <Field {...field("width")} label="Width" value={layout.width} lead={<span className="dm-k">W</span>} trail={size(layout.width, rect.w)} toEdits={(v) => sizeEdits("width", v)} />
      <Field {...field("height")} label="Height" value={layout.height} lead={<span className="dm-k">H</span>} trail={size(layout.height, rect.h)} toEdits={(v) => sizeEdits("height", v)} />
    </div>
    <div className="dm-r2">
      <fieldset className="seg dm-seg4">
        <legend className="visually-hidden">Direction</legend>
        {DIRECTIONS.map((d) => <label key={d} className="seg-opt" title={DIRECTION_NAMES[d]} data-selected={direction === d || undefined}>
          <input type="radio" name={name} value={d} aria-label={DIRECTION_NAMES[d]} checked={direction === d} onChange={() => choose(d)} />
          <Icon name={DIRECTION_GLYPHS[d]} size={14} />
        </label>)}
      </fieldset>
      {direction !== "none" && <Field {...field("gap")} label="Gap" title="Gap" value={px(layout.gap === "normal" ? "0px" : layout.gap)} lead={<Icon name="splitRight" size={14} />}
        toEdits={pxOf("gap")} />}
    </div>
    <div className="dm-r2">
      {direction !== "none" && <div className="dm-align" role="radiogroup" aria-label="Alignment">
        {CELLS.map((label, i) => <button key={label} type="button" role="radio" aria-label={label} title={label} aria-checked={cell === i}
          data-on={cell === i || undefined} onClick={() => { setCell(i); align(i, direction); }} />)}
      </div>}
      <div className="dm-col">
        <Field {...field("padV")} label="Padding, top and bottom" title="Padding, top and bottom" value={pad.v} lead={<span className="dm-k">V</span>}
          toEdits={(v) => pxOf("padding-top")(v) && [{ prop: "padding-top", value: `${v}px` }, { prop: "padding-bottom", value: `${v}px` }]} />
        <Field {...field("padH")} label="Padding, left and right" title="Padding, left and right" value={pad.h} lead={<span className="dm-k">H</span>}
          toEdits={(v) => pxOf("padding-left")(v) && [{ prop: "padding-left", value: `${v}px` }, { prop: "padding-right", value: `${v}px` }]} />
      </div>
    </div>
    <details className="dm-fold">
      <summary>Margin</summary>
      <div className="dm-r2">
        <div className="dm-field" title="Margin, top and bottom"><span className="dm-k">V</span><span className="dm-v dm-quiet">{mar.v}</span></div>
        <div className="dm-field" title="Margin, left and right"><span className="dm-k">H</span><span className="dm-v dm-quiet">{mar.h}</span></div>
      </div>
    </details>
  </div>;
}

const ALIGN_NAMES: Record<TextAlign, string> = { left: "Left", center: "Centre", right: "Right", justify: "Justify" };
const ALIGN_GLYPHS = { left: "alignLeft", center: "alignCenter", right: "alignRight", justify: "alignJustify" } as const;

function TextAlignControl({ align, onEdit }: { align: TextAlign; onEdit: OnEdit }) {
  const name = useId();
  const [chosen, setChosen] = useState(align);
  return <fieldset className="seg dm-seg4">
    <legend className="visually-hidden">Text alignment</legend>
    {TEXT_ALIGNS.map((a) => <label key={a} className="seg-opt" title={ALIGN_NAMES[a]} data-selected={chosen === a || undefined}>
      <input type="radio" name={name} value={a} aria-label={`Align ${ALIGN_NAMES[a].toLowerCase()}`} checked={chosen === a}
        onChange={() => { setChosen(a); onEdit("textAlign", { label: "Text alignment", from: ALIGN_NAMES[align], to: ALIGN_NAMES[a], edits: [{ prop: "text-align", value: a }] }); }} />
      <Icon name={ALIGN_GLYPHS[a]} size={14} />
    </label>)}
  </fieldset>;
}

/** The border's width and colour in one field. The colour is drawn once the element has a border, or one is typed. */
function BorderField({ border, edited, onEdit }: { border: ReturnType<typeof borderOf>; edited: Set<string>; onEdit: OnEdit }) {
  const [width, setWidth] = useState(border.width === "0" ? "" : border.width);
  const [colour, setColour] = useState(border.colour ?? "");
  const drawn = parseFloat(width) > 0;
  return <div className="dm-field" data-edited={edited.has("borderWidth") || edited.has("borderColour") || undefined}>
    <input className="dm-v dm-input dm-bw" aria-label="Border width" placeholder="No border" value={width} spellCheck={false}
      onChange={(event) => {
        const next = event.target.value.trim();
        setWidth(next);
        const edits = borderWidthEdits(next || "0", border.style);
        if (edits) onEdit("borderWidth", { label: "Border", from: border.width, to: next || "0", edits });
      }} />
    {drawn && <>
      {swatch(hexTo("border-color")(colour) ? colour.replace("#", "") : border.colour)}
      <input className="dm-v dm-input dm-mono" aria-label="Border colour" value={colour} spellCheck={false}
        onChange={(event) => {
          const next = event.target.value.trim();
          setColour(next);
          const edits = hexTo("border-color")(next);
          if (edits) onEdit("borderColour", { label: "Border colour", from: border.colour ?? "None", to: next, edits });
        }} />
    </>}
  </div>;
}

/** A shadow is a long string, so it is shown, not edited, and Copy takes it whole. */
function ShadowField({ shadow }: { shadow: string }) {
  if (!shadow || shadow === "none") return <div className="dm-field"><span className="dm-v dm-quiet">No shadow</span></div>;
  return <div className="dm-field" title={shadow}>
    <span className="dm-v dm-mono dm-clip">{shadow}</span>
    <button type="button" className="icon-btn ghost dm-copy" aria-label="Copy shadow" title="Copy shadow" onClick={() => void navigator.clipboard.writeText(shadow)}>
      <Icon name="copy" size={12} />
    </button>
  </div>;
}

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
  const { type, colour, spacing, shape, layout } = element.styles;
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
    {element.text && element.leaf && <div className="dm-sec">
      <div className="dm-sec-t">Text</div>
      <Field {...field("text")} label="Text" value={element.text} toEdits={(v) => [{ prop: "text", value: v }]} />
    </div>}
    {layout && <LayoutSection layout={layout} rect={element.rect} spacing={spacing} edited={edited} onEdit={onEdit} />}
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
      <div className="dm-r2">
        <Field {...field("tracking")} label="Letter spacing" title="Letter spacing" value={trackingPx(type.tracking)} lead={<Icon name="letterSpacing" size={14} />}
          toEdits={(v) => (/^-?\d+(\.\d+)?$/.test(v) ? [{ prop: "letter-spacing", value: `${v}px` }] : null)} />
        <TextAlignControl align={textAlignOf(type.align)} onEdit={onEdit} />
      </div>
    </div>
    <div className="dm-sec">
      <div className="dm-sec-t">Colour</div>
      <div className="dm-r2">
        <Field {...field("fill")} label="Fill" value={fill ?? "None"} mono lead={swatch(fill)} toEdits={hexTo("background-color")} />
        <Field {...field("ink")} label="Text colour" value={ink ?? "None"} mono lead={swatch(ink)} toEdits={hexTo("color")} />
      </div>
    </div>
    <div className="dm-sec">
      <div className="dm-sec-t">Shape</div>
      <div className="dm-r2">
        <Field {...field("radius")} label="Corner radius" value={radiusLabel(shape.radius, element.rect)} lead={<Icon name="squareRoundCorner" size={14} />}
          toEdits={(v) => (/^full$/i.test(v) ? [{ prop: "border-radius", value: "9999px" }] : pxOf("border-radius")(v))} />
        <Field {...field("opacity")} label="Opacity" title="Opacity" value={opacityPercent(shape.opacity)} lead={<span className="dm-k">%</span>} toEdits={opacityEdits} />
      </div>
      <div className="dm-r2">
        <BorderField border={borderOf(shape.border)} edited={edited} onEdit={onEdit} />
        <ShadowField shadow={shape.shadow ?? ""} />
      </div>
    </div>
    {versions}
    <Foot file={file} changes={changes} local={local} onSend={onSend} onCopy={onCopy} />
  </aside>;
}
