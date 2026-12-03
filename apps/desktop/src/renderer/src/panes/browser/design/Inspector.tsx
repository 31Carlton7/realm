import type { ReactNode } from "react";
import type { DesignElement } from "@realm/contracts";
import { Icon } from "@realm/ui";
import { formatDuration } from "../../session/tool-group";
import { SubagentModelMark } from "../../agents-tab/StateMark";
import type { RunningEdit } from "./use-design-runs";
import { borderLabel, elementName, firstFont, hexOf, paddingVH, px, radiusLabel, weightName } from "./read-styles";

function Field({ title, children }: { title?: string; children: ReactNode }) {
  return <div className="dm-field" title={title}>{children}</div>;
}

function Swatch({ css }: { css: string }) {
  const hex = hexOf(css);
  return <Field><span className="dm-sw" data-none={hex === null || undefined} style={hex ? { background: `#${hex}` } : undefined} /><span className="dm-v dm-mono">{hex ?? "None"}</span></Field>;
}

/** Every agent editing a page at once, the selected element's own session first. */
function Running({ runs, sessionId, element }: { runs: RunningEdit[]; sessionId: string | null; element: DesignElement | null }) {
  if (runs.length === 0) return null;
  const ordered = [...runs].sort((a, b) => Number(b.sessionId === sessionId) - Number(a.sessionId === sessionId));
  return <div className="dm-running" role="status">
    <div className="dm-running-h">Currently running<span className="dm-running-c">{runs.length}</span></div>
    {ordered.map((run) => <div key={run.sessionId} className="dm-ra" data-on={run.sessionId === sessionId || undefined}>
      <SubagentModelMark kind={run.kind} size={16} />
      <div className="dm-ra-b"><div className="dm-ra-n">{run.model}</div>{(() => {
        const own = run.sessionId === sessionId && element ? elementName(element.selector).name : null;
        const detail = [own, run.file].filter(Boolean).join(" · ");
        return detail && <div className="dm-ra-t">{detail}</div>;
      })()}</div>
      <span className="dm-ra-m">{formatDuration(run.elapsedMs)}</span>
    </div>)}
  </div>;
}

/**
 * Design mode's inspector column: what the picked element is, read off the page, in the mock's
 * compact rows. Display only: a change is asked for through the Ask strip, which edits the source.
 */
export function Inspector({ element, runs = [], sessionId = null }: { element: DesignElement | null; runs?: RunningEdit[]; sessionId?: string | null }) {
  if (!element) {
    return <aside className="dm-insp" aria-label="Inspector">
      <div className="dm-empty">
        <span className="dm-tile"><Icon name="designPick" size={20} /></span>
        <span className="dm-empty-title">Click to select</span>
        <span className="dm-empty-cap">Point at anything to see it. Click it to edit it or ask the agent.</span>
      </div>
      <Running runs={runs} sessionId={sessionId} element={element} />
    </aside>;
  }
  const { name, tag } = elementName(element.selector);
  const { type, colour, spacing, shape } = element.styles;
  const pad = paddingVH(spacing.padding);
  const file = element.source ? element.source.file.split("/").pop() : null;
  return <aside className="dm-insp" aria-label="Inspector">
    <div className="dm-head">
      <div className="dm-name">{name}<span className="dm-tagchip">{tag}</span></div>
      {element.source && <div className="dm-src"><Icon name="transcriptFileCode" size={12} />{file}:{element.source.line}<Icon name="external" size={12} /></div>}
    </div>
    <Running runs={runs} sessionId={sessionId} element={element} />
    {element.text && <div className="dm-sec">
      <div className="dm-sec-t">Text</div>
      <Field><span className="dm-v dm-clip">{element.text}</span></Field>
    </div>}
    <div className="dm-sec">
      <div className="dm-sec-t">Type</div>
      <div className="dm-r2"><Field><span className="dm-v dm-clip">{firstFont(type.family)}</span><Icon name="chevronDown" size={12} className="dm-chev" /></Field><Field><span className="dm-k">Aa</span><span className="dm-v">{px(type.size)}</span></Field></div>
      <div className="dm-r2"><Field><span className="dm-v">{weightName(type.weight)}</span><Icon name="chevronDown" size={12} className="dm-chev" /></Field><Field><span className="dm-k">↕</span><span className="dm-v">{px(type.leading)}</span></Field></div>
    </div>
    <div className="dm-sec">
      <div className="dm-sec-t">Colour</div>
      <div className="dm-r2"><Swatch css={colour.fill} /><Swatch css={colour.ink} /></div>
    </div>
    <div className="dm-sec">
      <div className="dm-sec-t">Spacing</div>
      <div className="dm-r2"><Field title="Padding, top and bottom"><span className="dm-k">V</span><span className="dm-v">{pad.v}</span></Field><Field title="Padding, left and right"><span className="dm-k">H</span><span className="dm-v">{pad.h}</span></Field></div>
    </div>
    <div className="dm-sec">
      <div className="dm-sec-t">Shape</div>
      <div className="dm-r2"><Field><Icon name="squareRoundCorner" size={14} /><span className="dm-v">{radiusLabel(shape.radius, element.rect)}</span></Field><Field><span className="dm-v dm-quiet">{borderLabel(shape.border)}</span></Field></div>
    </div>
    {file && <div className="dm-note"><Icon name="transcriptFileCode" size={12} />Edits save to <b>{file}</b></div>}
  </aside>;
}
