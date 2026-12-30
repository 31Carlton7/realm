import type { KeyboardEvent as ReactKeyboardEvent } from "react";
import { documentKindFor, printsAsPdf } from "@realm/contracts";
import type { MenuItem } from "./Menu";
import { canQuickLook, canShare, quickLook, shareFile } from "./file-actions";
import { capabilities } from "../platform";
import { fileManagerRowIcon } from "./FileManagerMark";

/** The remove row's tooltip: what goes, and what never does. */
export const REMOVE_FROM_LIBRARY_TITLE = "Deletes Realm's own copy. The file you added it from stays where it is.";

/**
 * A file's menu, wherever a list shows one — a Library tile or row, a row of the documents pane's home:
 * what a click does, then what a Mac does with a file it is showing you, and, for a file the person
 * added, the way back out of the Library, at the foot and set apart as a destructive row is. One list,
 * so the same file offers the same things from every list that shows it, and the viewer's own menu
 * ends the same way.
 */
export function fileMenuItems({ path, onOpen, shareFrom, onRemove, onMissing, missing = false }: {
  path: string;
  onOpen: () => void;
  /** Where Share's own menu comes up: the control the menu came from, or the point it was opened at. */
  shareFrom: () => HTMLElement | { x: number; y: number } | null;
  /** Takes the file out of the Library. Only a file the person added has one; without it, no row. */
  onRemove?: () => void;
  /** Told when the reveal found nothing at the path, so the list can say so rather than do nothing. */
  onMissing?: () => void;
  /** The file is known to be gone: only what still means something for a path, Reveal and Copy path. */
  missing?: boolean;
}): MenuItem[] {
  const reveal: MenuItem = { label: `Reveal in ${capabilities().fileManager}`, ...fileManagerRowIcon(), onSelect: () => revealFile(path, onMissing) };
  const copy: MenuItem = { label: "Copy path", onSelect: () => { void navigator.clipboard?.writeText?.(path); } };
  if (missing) return [reveal, copy];
  return [
    { label: "Open", onSelect: onOpen },
    ...(canQuickLook() ? [{ label: "Quick Look", kbd: "Space", onSelect: () => quickLook(path) } as MenuItem] : []),
    ...(canShare() ? [{ label: "Share…", noAgent: "share", onSelect: () => shareFile(path, shareFrom()) } as MenuItem] : []),
    reveal,
    ...downloadPdfItems(path),
    copy,
    ...(onRemove ? [{ kind: "separator" } as MenuItem, removeFromLibraryItem(onRemove)] : []),
  ];
}

/** Shows the file in the file manager. `onMissing` hears when main found nothing there. */
export function revealFile(path: string, onMissing?: () => void): void {
  void window.realm?.files?.reveal?.(path)?.then((found) => { if (found === false) onMissing?.(); });
}

/** Download as PDF, for a file the documents pane draws as text (main/print-pdf.ts). Only where the
 *  bridge has it. A `.tex` prints its source, never the paper, and its label says so: the paper's PDF
 *  is the LaTeX editor's Export. */
export function downloadPdfItems(path: string): MenuItem[] {
  const savePdf = window.realm?.files?.savePdf;
  if (typeof savePdf !== "function" || !printsAsPdf(path)) return [];
  const label = documentKindFor(path) === "latex" ? "Download the source as PDF…" : "Download as PDF…";
  return [{ label, onSelect: () => { void savePdf(path); } }];
}

export const removeFromLibraryItem = (onSelect: () => void): MenuItem =>
  ({ label: "Remove from Library", kbd: "⌫", danger: true, title: REMOVE_FROM_LIBRARY_TITLE, onSelect });

/**
 * Delete on a file in focus takes it out of the Library, as it takes a message out of Mail: ⌫, the
 * forward Delete, or the Finder's ⌘⌫. No question first — the toast it ends in carries the Undo. A key
 * held down repeats nothing, and a file that is not the person's own is left to the key's other uses.
 */
export function removeOnDelete(onRemove: (() => void) | null) {
  return (e: ReactKeyboardEvent): boolean => {
    if (!onRemove || (e.key !== "Backspace" && e.key !== "Delete") || e.repeat || e.altKey || e.ctrlKey || e.shiftKey) return false;
    e.preventDefault();
    onRemove();
    return true;
  };
}

/** Shift-F10 or the menu key on a file in focus: its menu, as a right-click would open it. */
export const isMenuKey = (e: ReactKeyboardEvent): boolean => e.key === "ContextMenu" || (e.key === "F10" && e.shiftKey);
