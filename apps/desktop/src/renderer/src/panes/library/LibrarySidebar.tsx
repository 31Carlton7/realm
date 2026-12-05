import { useRef, type ReactNode } from "react";
import { Icon } from "@realm/ui";
import type { LibraryTab } from "../../state/store";
import { ScrollFades } from "../../components/ScrollFades";

/* Files leads. Skills and memory are what you INSTALL into a space and change rarely; files are
   what the work produced, and they are the reason someone opens a Library at all. Saved is what the
   reader KEPT of the work, so it follows the files and comes before the installed things. */
export const LIBRARY_TABS: readonly { id: LibraryTab; label: string; icon: string }[] = [
  { id: "files", label: "Files", icon: "artifact" }, { id: "saved", label: "Saved", icon: "saved" },
  { id: "skills", label: "Skills", icon: "sparkles" }, { id: "memory", label: "Memory", icon: "context" },
];

/**
 * The Library's column, the same on every section: its name, the sections pinned under it, and then
 * whatever the section shown narrows by (Files' filters, Memory's sources) under labels of their own.
 * The sections were once behind a ⋯ on Files, and Skills and Memory were three clicks away (the
 * owner, 12-04: "I shouldn't have to hit the three dots").
 *
 * The sections are radios: one is shown at a time. `lit` is the one drawn chosen, which is not always
 * the one checked: a section narrowed by a row beneath it (a memory source) leaves its own row unlit,
 * and a click on the checked radio still goes there, because a checked radio fires no change.
 */
export function LibrarySidebar({ name, shown, lit, onPick, children }: {
  name: string;
  shown: LibraryTab;
  lit: LibraryTab | null;
  onPick: (tab: LibraryTab) => void;
  children?: ReactNode;
}) {
  const list = useRef<HTMLDivElement>(null);
  return (
    <div className="library-sidebar">
      <header className="library-sidebar-head">
        {/* off-ladder: the Library book is 15px in the approved sidebar tile. */}
        <span className="lib-glyph"><Icon name="libraryBook" size={15} /></span>
        <h2>Library</h2>
      </header>
      <div ref={list} className="library-sidebar-filters">
        <fieldset className="library-sections">
          <legend className="visually-hidden">Library section</legend>
          {LIBRARY_TABS.map((t) => (
            <label key={t.id} className={`sb-row${lit === t.id ? " on" : ""}`}>
              <input type="radio" name={name} value={t.id} checked={shown === t.id}
                onChange={() => onPick(t.id)} onClick={() => { if (shown === t.id) onPick(t.id); }} />
              <Icon name={t.icon} size={16} />
              <span className="t">{t.label}</span>
            </label>
          ))}
        </fieldset>
        {children}
        <ScrollFades scroller={list} />
      </div>
    </div>
  );
}
