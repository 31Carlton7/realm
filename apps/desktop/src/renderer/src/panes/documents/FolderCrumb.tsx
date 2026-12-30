import { useRef, useState } from "react";
import { Icon } from "@realm/ui";
import { Menu } from "../../components/Menu";
import { folderCrumbs, type Crumb } from "./pane-history";

/**
 * Where a place stands, as the Finder's path bar says it: the Library, then each folder down to
 * `folder`, each opening that folder in the home. Past two folders the ones between fold into "…", a
 * menu of them. The home's crumb is `here`: its deepest folder is the place on screen. The open file's
 * crumb is not, and ends in a chevron toward the file's name. Short of room the folders between give
 * way first and the deepest last; "Library" and "…" never do. `folded`, for a bar with no room for
 * names: the whole path is the "…" and its menu.
 */
export function FolderCrumb({ folder, here, folded = false, onFolder, className, label = "Folder" }: {
  folder: string; here: boolean; folded?: boolean; onFolder: (folder: string) => void; className?: string; label?: string;
}) {
  const path = folderCrumbs(folder, folded ? Infinity : undefined);
  const [top, ...below] = folded ? [] : path.shown;
  const hidden = folded ? path.shown : path.hidden;
  const deepest = below.at(-1);
  const fold = useRef<HTMLButtonElement>(null);
  const [open, setOpen] = useState(false);
  const seg = (c: Crumb) => here && c.folder === folder
    ? <span className="seg" aria-current="page" title={c.name}>{c.name}</span>
    : <button type="button" className="seg" title={c.name} onClick={() => onFolder(c.folder)}>{c.name}</button>;
  return (<>
    <nav className={className ? `lib-crumb ${className}` : "lib-crumb"} aria-label={label} data-folded={folded || undefined}>
      {top && seg(top)}
      {hidden.length > 0 && (
        <span className="step lib-crumb-fold">
          {top && <Icon name="chevronRight" size={12} />}
          <button ref={fold} type="button" className="seg" aria-label={folded ? "Folders" : `${hidden.length} more folders`} title={hidden.map((c) => c.name).join(" › ")}
            aria-haspopup="menu" aria-expanded={open} onClick={() => setOpen(true)}>…</button>
        </span>
      )}
      {below.map((c) => <span key={c.folder} className={c === deepest ? "step deepest" : "step"}><Icon name="chevronRight" size={12} />{seg(c)}</span>)}
      {!here && <Icon name="chevronRight" size={12} />}
    </nav>
    {open && <Menu anchorRef={fold} label="Folders" items={hidden.map((c) => ({ label: c.name, onSelect: () => onFolder(c.folder) }))} onClose={() => setOpen(false)} />}
  </>);
}
