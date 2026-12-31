import { Spinner } from "./Spinner";

/**
 * A pane waiting on its first answer: the grid loader centred in whatever it fills, in the quiet ink.
 * The loader holds itself back for the wait token, so an answer that comes quickly shows nothing.
 * Realm's mark is for the window starting up (index.html), not for a pane loading inside it.
 */
export function PaneLoader({ label }: { label: string }) {
  return (
    <div className="pane-loader" role="status" aria-label={label}>
      <Spinner size={32} />
    </div>
  );
}
