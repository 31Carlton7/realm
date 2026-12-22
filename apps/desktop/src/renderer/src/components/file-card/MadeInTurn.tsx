import { useEffect, useRef, useState, type CSSProperties } from "react";
import type { TurnDeliverables } from "@realm/contracts";
import { DeliverableCard, SpaceLabel, type CardSpace } from "./DeliverableCard";
import { noteOpened, useCardStates, useOpenedFiles } from "./use-file-card";
import { cardKindOf, madeRowOrder, shelfCols, shelfShown } from "./file-card-model";

/**
 * The turn's important outputs, gathered under it as a shelf of icons: as many as fit one row at the
 * column's width, then `+N` that opens the rest in place. The server's ranking (`rankDeliverables`)
 * decides the order, so a 40-file build shows its video first and folds the support files.
 */
export function MadeInTurn({ deliverables, space, onOpen }: {
  deliverables: TurnDeliverables; space?: CardSpace | null; onOpen: (path: string) => void;
}) {
  const [expanded, setExpanded] = useState(false);
  const rowRef = useRef<HTMLDivElement>(null);
  // The column count, not the width: a resize re-renders the shelf only when a cell comes or goes.
  const [cols, setCols] = useState(() => shelfCols(0));
  const files = madeRowOrder(deliverables.files);
  const empty = files.length === 0;
  useEffect(() => {
    const el = rowRef.current;
    if (!el) return;
    const ro = new ResizeObserver(([entry]) => setCols(shelfCols(entry?.contentRect.width ?? 0)));
    ro.observe(el);
    return () => ro.disconnect();
  }, [empty]);
  const shown = shelfShown(cols, files.length);
  const opened = useOpenedFiles();
  const { state } = useCardStates(files.slice(0, expanded ? files.length : shown).map((f) => f.path), false);
  const open = (path: string) => { noteOpened(path); onOpen(path); };
  if (empty) return null;
  const total = Math.max(deliverables.totalFiles, files.length);
  const rest = files.slice(shown);
  const card = (f: TurnDeliverables["files"][number]) =>
    <DeliverableCard key={f.path} layout="icon" path={f.path} size={f.size} kind={cardKindOf(f.path, f.kind)} state={state(f.path)} open={opened.has(f.path)} onOpen={open} />;
  return (
    <section className="made" aria-label="Made in this turn" style={{ "--made-cols": cols } as CSSProperties}>
      <div className="made-h"><h2>Made in this turn</h2><span className="cnt">{total} {total === 1 ? "file" : "files"}</span>{space && <SpaceLabel space={space} />}</div>
      <div className="made-row" ref={rowRef}>
        {files.slice(0, shown).map(card)}
        {rest.length > 0 && <button type="button" className="fc-more" aria-expanded={expanded} aria-controls="made-more"
          aria-label={expanded ? "Show fewer files" : `Show ${rest.length} more files`} onClick={() => setExpanded(!expanded)}>
          <span className="sq">{expanded ? "Show less" : `+${rest.length}`}</span></button>}
      </div>
      {rest.length > 0 && <div className="made-row extra" id="made-more" hidden={!expanded}>{rest.map(card)}</div>}
    </section>
  );
}
