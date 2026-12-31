import { useEffect, useRef, useSyncExternalStore } from "react";
import type { StoreApi } from "zustand";
import type { Buffer } from "../../panes/documents/buffers";
import { useAppStoreMaybe, type AppState } from "../../state/store";
import type { CellRun } from "../../state/notebooks-slice";
import { editCells, type CellEdit } from "./nbwrite";
import { NO_STORE } from "./NotebookView";

const NO_CELLS: Record<string, CellRun> = {};
const finished = (cell: CellRun) => cell.state === "done" || cell.state === "failed" || cell.state === "aborted";

/**
 * A notebook open in the documents pane keeps its runs: each cell's finished run goes into the
 * buffer's text, which the pane's autosave writes through its lost-update guard, and once the file on
 * disk holds it the run is forgotten and the page draws the file again.
 *
 * `file` is the notebook's absolute path, the key its runs are kept under, or null where nothing here
 * writes it. A buffer in conflict, or deleted on disk, is left for the reader: the run stays on the
 * page until they decide.
 */
export function useSaveRuns(file: string | null, buffer: Buffer, onChange: (text: string) => void): void {
  const store = useAppStoreMaybe();
  const cells = useSyncExternalStore((store ?? NO_STORE).subscribe, () => (store && file ? store.getState().notebookRuns[file]?.cells ?? NO_CELLS : NO_CELLS));
  const change = useRef(onChange);
  change.current = onChange;
  const { text, dirty, conflict, missing } = buffer;
  useEffect(() => {
    if (!store || !file || conflict !== null || missing) return;
    const done = Object.entries(cells).filter(([, cell]) => finished(cell));
    if (done.length === 0) return;
    const edits = new Map<string, CellEdit>(done.map(([id, cell]) => [id, { run: { count: cell.count, outputs: cell.outputs.map((o) => o.output) } }]));
    const next = editCells(text, edits);
    if (next === null) return;
    if (next !== text) change.current(next);
    else if (!dirty) for (const [id, cell] of done) store.getState().forgetNotebookCellRun(file, id, cell);
  }, [store, file, cells, text, dirty, conflict, missing]);
}

/** The file was rewritten from outside under a buffer with nothing unsaved, and the buffer took the new
 *  text. A finished run held for it was made against the text it had before, so it goes rather than
 *  being written over whatever outputs the new file holds. */
export function forgetRunsBehindReload(store: StoreApi<AppState>, file: string): void {
  const cells = store.getState().notebookRuns[file]?.cells ?? NO_CELLS;
  for (const [id, cell] of Object.entries(cells)) if (finished(cell)) store.getState().forgetNotebookCellRun(file, id, cell);
}
