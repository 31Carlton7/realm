import { Icon } from "@realm/ui";
import { useMemo, useState, type MouseEvent } from "react";
import { SECTION_NAME_MAX } from "@realm/contracts";
import { sectionKey, useApp } from "../../state/store";
import { Menu } from "../Menu";
import { newestRows, SECTION_ROWS, type SessionRow } from "./model";
import { ListRowView } from "./SessionRows";

/**
 * A section the person filed sessions under: a caption the size of the Sessions heading over its rows.
 * It folds as a teammate group does, on a click and remembered, with the amber dot while folded and
 * something waits on you.
 * Its right-click renames the section or removes it, which sends its sessions back to the plain list.
 */
export function SessionSection({ spaceId, name, rows, asking, onChanged }: {
  spaceId: string; name: string; rows: SessionRow[]; asking: ReadonlySet<string>; onChanged: () => void;
}) {
  const folded = useApp((s) => s.sectionsFolded.includes(sectionKey(spaceId, name)));
  const setSectionFolded = useApp((s) => s.setSectionFolded);
  const renameSection = useApp((s) => s.renameSection);
  const run = useApp((s) => s.run);
  const [menuAt, setMenuAt] = useState<{ x: number; y: number } | null>(null);
  const [renaming, setRenaming] = useState(false);
  const [open, setOpen] = useState(false);
  // A fan-out stays one row, and a session Needs you lists is not listed again here.
  const all = useMemo(() => newestRows(rows, Infinity).filter((r) => r.kind === "fan-out" || !asking.has(r.id)), [rows, asking]);
  const shown = open ? all : all.slice(0, SECTION_ROWS);
  const waiting = rows.filter((r) => r.status === "waiting_permission" || r.agentsWaiting > 0).length;
  const fold = () => run(() => setSectionFolded(spaceId, name, !folded));
  const rename = (next: string) => {
    setRenaming(false);
    const to = next.trim();
    if (!to || to === name) return;
    run(async () => { await renameSection(spaceId, name, to); onChanged(); });
  };
  const said = `${name}, ${rows.length} session${rows.length === 1 ? "" : "s"}${waiting ? `, ${waiting} need${waiting === 1 ? "s" : ""} you` : ""}`;
  return (
    <div className="sb-sessions sb-session-section" role="group" aria-label={name}>
      <div className="item sb-row sb-team-group" data-actions="0"
        onContextMenu={(e: MouseEvent) => { e.preventDefault(); setMenuAt({ x: e.clientX, y: e.clientY }); }}>
        {renaming
          ? <SectionNameInput name={name} onDone={rename} />
          : (
            <button type="button" className="item-row sb-caption" aria-expanded={!folded} aria-label={said} data-tip="clipped" onClick={fold}>
              <span className="item-title" data-tip-text>{name}</span>
              <span className="sb-caret" data-open={!folded || undefined}><Icon name="chevronRight" size={12} /></span>
              {folded && waiting > 0 && <span className="item-trail"><span className="status-dot item-status" data-status="waiting_permission" /></span>}
            </button>
          )}
        {menuAt && <Menu at={menuAt} label={name} onClose={() => setMenuAt(null)} items={[
          { label: "Rename section…", icon: <Icon name="edit" size={16} />, onSelect: () => setRenaming(true) },
          { label: "Remove section", icon: <Icon name="minus" size={16} />,
            title: "Its sessions go back to the plain list; none is deleted",
            onSelect: () => run(async () => { await renameSection(spaceId, name, null); onChanged(); }) },
        ]} />}
      </div>
      {!folded && (
        <>
          <div className="item-list">
            {shown.map((r) => <ListRowView key={r.id} row={r} nestSubagents onChanged={onChanged} />)}
          </div>
          {all.length > SECTION_ROWS && (
            <button type="button" className="sb-more" aria-expanded={open} onClick={() => setOpen((o) => !o)}>
              {open ? "Show fewer" : `Show all ${all.length}`}
            </button>
          )}
        </>
      )}
    </div>
  );
}

function SectionNameInput({ name, onDone }: { name: string; onDone: (next: string) => void }) {
  const [value, setValue] = useState(name);
  return (
    <input className="rename" aria-label={`Rename the section ${name}`} autoFocus value={value} maxLength={SECTION_NAME_MAX}
      onChange={(e) => setValue(e.target.value)} onBlur={() => onDone(value)}
      onKeyDown={(e) => { if (e.key === "Enter") onDone(value); if (e.key === "Escape") { e.preventDefault(); onDone(name); } }} />
  );
}
