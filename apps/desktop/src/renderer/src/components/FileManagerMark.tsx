import { Icon } from "@realm/ui";
import { useSyncExternalStore, type ReactNode } from "react";

/* The file manager's own icon (main/file-actions.ts), read once for the window. */
let url: string | null = null;
let asked = false;
const listeners = new Set<() => void>();

export function loadFileManagerIcon(): void {
  const read = window.realm?.files?.fileManagerIcon;
  if (asked || !read) return;
  asked = true;
  void read().then((got) => { url = got; for (const l of listeners) l(); }, () => {});
}

/** Test seam: the next ask goes to the bridge again. */
export function resetFileManagerIcon(): void { url = null; asked = false; }

const subscribe = (l: () => void) => { listeners.add(l); loadFileManagerIcon(); return () => { listeners.delete(l); }; };

/**
 * The mark on anything that shows a file in the Finder: its own icon, as an image. Until it is read,
 * and where there is none (Linux), `fallback` — Realm's folder, or null on a control that is words.
 */
export function FileManagerMark({ size = 16, fallback = <Icon name="folder" size={size} /> }: { size?: number; fallback?: ReactNode }) {
  const src = useSyncExternalStore(subscribe, () => url);
  return src ? <img className="fm-mark" data-app-icon="" src={src} width={size} height={size} alt="" draggable={false} /> : fallback;
}

/** The icon of a menu row in a menu whose other rows have none: only once there is a picture, so no
 *  menu holds an empty icon column open. Read when the rows are built; `loadFileManagerIcon` at boot
 *  is what has it there by the first menu. */
export function fileManagerRowIcon(): { icon?: ReactNode } {
  return url ? { icon: <FileManagerMark fallback={null} /> } : {};
}
