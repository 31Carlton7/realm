import { Icon } from "@realm/ui";
import { Spinner } from "../Spinner";
import { useThumbnail } from "../use-thumbnail";
import { cardKindOf, CARD_GLYPH, kindLabel, opensIn, sizeLabel, splitName, type CardKind } from "./file-card-model";

/** What a space looks like on a card's meta line (and the turn row's head). */
export type CardSpace = { name: string; color: string; icon: string };

export type CardState = "ready" | "missing" | "writing";

/**
 * One file in a reply, as the compact row (option A of 58-file-cards.html). The look lives in
 * `styles/file-cards.css` under `.fc`; B (wide thumbnail) and C (poster) are variants of that one
 * block, so swapping the recommendation is a class and not a second component.
 *
 * Ready and opens: a button that opens the file in the right pane. Missing and writing: a plain row
 * without the pane affordance, and without a size, since there is nothing yet to measure.
 */
export function DeliverableCard({ path, size, state = "ready", open = false, inRow = false, space, kind, poster, onOpen }: {
  path: string; size?: number; state?: CardState; open?: boolean; inRow?: boolean;
  space?: CardSpace | null; kind?: CardKind; poster?: string | null; onOpen?: (path: string) => void;
}) {
  const name = path.split("/").pop() ?? path;
  const k = kind ?? cardKindOf(path);
  const [stem, ext] = splitName(name);
  const unavailable = state !== "ready";
  const picked = useThumbnail(!unavailable && !poster && (k === "vid" || k === "img") ? path : null, "tile");
  const meta = size === undefined || unavailable ? kindLabel(path, k) : `${kindLabel(path, k)} · ${sizeLabel(size)}`;
  const mark = state === "writing" ? <Spinner size={16} />
    : <Icon name={state === "missing" ? "unlink" : CARD_GLYPH[k]} size={20} />;
  const shown = poster ?? picked;
  const picture = shown && !unavailable
    ? <span className="ft thumb" style={{ backgroundImage: `url(${shown})` }} aria-hidden="true" />
    : <span className="ft" data-kind={k} aria-hidden="true">{mark}</span>;
  const contents = <>
    {picture}
    <span className="txt">
      <span className="nm" title={path}><span className="stem">{stem}</span><span>{ext}</span></span>
      <span className="meta">
        <span>{meta}</span>
        {unavailable && <span className="meta-group file-state"><span aria-hidden="true">·</span>{state === "missing" ? "Moved or deleted" : "Writing…"}</span>}
        {space && !inRow && <span className="meta-group"><span aria-hidden="true">·</span><SpaceLabel space={space} /></span>}
      </span>
    </span>
    {!unavailable && !inRow && <span className="end" aria-hidden="true">{open && <span className="open-label">Open</span>}<Icon name="panelRight" size={16} /></span>}
  </>;
  const classes = `fc${open ? " open" : ""}${state === "missing" ? " missing" : ""}${state === "writing" ? " writing" : ""}`;
  if (unavailable || !onOpen) return <div className={classes}>{contents}</div>;
  return <button type="button" className={classes} title={opensIn(k)} aria-label={`Open ${name} in the right pane`}
    aria-description={space ? `${meta} · ${space.name}` : meta} onClick={() => onOpen(path)}>{contents}</button>;
}

export function SpaceLabel({ space }: { space: CardSpace }) {
  return <span className="spc"><span className="space-tile" style={{ backgroundColor: space.color }} aria-hidden="true">
    {/* off-ladder: the cube is sized by its 14px tile, as the approval card's and the composer's are. */}
    <Icon name="cube" size={9} solid />
  </span>{space.name}</span>;
}
