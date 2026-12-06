import { Icon } from "@realm/ui";
import { useEffect, useState } from "react";
import type { MemoryLibraryEntry } from "@realm/contracts";
import { useApp } from "../../state/store";
import { MEMORY_CHIPS, memoriesOf, memoryCounts, memoryIcon, shortAge, visibleMemories } from "./memories-model";

/**
 * A memory repo's memories, as rows: what the profile's (or, given its source, a space's) repo holds, filtered by type and by a search.
 * The header's count and every chip's count come from the array the rows are drawn from. A row opens
 * that memory in the Library's Memory section, where it is read, edited and removed, and "Write memory" opens
 * the same place to write one.
 */
export function MemoriesList({ profileId, sourceId = `realm-repo-profile-${profileId}` }: { profileId: string; sourceId?: string }) {
  const listMemories = useApp((s) => s.memoryLibraryList);
  const openMemoryLibrary = useApp((s) => s.openMemoryLibrary);
  const rev = useApp((s) => s.memoryLibraryRev);
  const run = useApp((s) => s.run);
  const [entries, setEntries] = useState<MemoryLibraryEntry[] | null>(null);
  const [chip, setChip] = useState<(typeof MEMORY_CHIPS)[number]["id"]>("all");
  const [query, setQuery] = useState("");
  useEffect(() => {
    let live = true;
    run(async () => { const list = await listMemories(profileId, { sourceId }); if (live) setEntries(list); });
    return () => { live = false; };
  }, [profileId, sourceId, rev, listMemories, run]);

  const memories = memoriesOf(entries ?? []);
  const counts = memoryCounts(memories);
  const rows = visibleMemories(memories, chip, query);
  const now = Date.now();
  const open = (id?: string) => run(() => openMemoryLibrary(id));

  return (
    <>
      <div className="sp-sec">
        <span className="t">Memories</span><span className="n">{counts.all}</span>
        <span className="end">
          <label className="sp-field sm">
            <Icon name="search" size={16} className="sp-glyph" />
            <input value={query} placeholder="Search memories" aria-label="Search memories" onChange={(e) => setQuery(e.target.value)} />
          </label>
          <button type="button" className="sp-btn secondary" onClick={() => open()}><Icon name="add" size={16} className="sp-glyph" />Write memory</button>
        </span>
      </div>
      <div className="sp-chips" role="group" aria-label="Memory type">
        {MEMORY_CHIPS.map((c) => (
          <button key={c.id} type="button" className={`sp-chip${c.id === chip ? " on" : ""}`} aria-pressed={c.id === chip} onClick={() => setChip(c.id)}>
            {c.label} <span className="n">{counts[c.id]}</span>
          </button>
        ))}
      </div>
      <div className="sp-card group sp-mems">
        {rows.length === 0 ? (
          <div className="sp-row sp-set">
            <span className="sp-tile32"><Icon name="note02" size={16} /></span>
            <div className="txt">
              <div className="lbl">{entries === null ? "Reading memories…" : memories.length === 0 ? "No memories yet" : "No memory matches"}</div>
              <div className="cap">{entries === null ? "" : memories.length === 0 ? "Agents save what they learn here, or write one yourself" : "Try another type or search"}</div>
            </div>
          </div>
        ) : rows.map((m) => (
          <button key={m.id} type="button" className="sp-row sp-set sp-mem" aria-label={`Open ${m.title} in the Library`} onClick={() => open(m.id)}>
            <span className="sp-tile32"><Icon name={memoryIcon(m.type)} size={16} /></span>
            <div className="txt"><div className="lbl"><b>{m.title}</b></div><div className="cap">{m.description ?? ""}</div></div>
            <span className="age">{shortAge(m.updatedAt, now)}</span>
            <Icon name="chevronRight" size={16} className="go" />
          </button>
        ))}
      </div>
    </>
  );
}
