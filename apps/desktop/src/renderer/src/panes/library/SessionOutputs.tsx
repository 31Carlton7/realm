import { useApp } from "../../state/store";
import type { PaneProps } from "../registry";
import { LibraryFiles } from "./LibraryFiles";

/**
 * A session's outputs as a tab of its side pane: the session summary's See all. It is the Library's
 * Files section started on that session's filter (`item.refId` is the session), with no column of
 * the profile's other filters, so the rest of a long list reads in the same grid the Library uses.
 */
export function SessionOutputs({ item, visible }: PaneProps) {
  const closeViewer = useApp((s) => s.closeViewer);
  return (
    <div className="page library-page-pane">
      <LibraryFiles spaceId={item.spaceId} visible={visible} rail={() => null} onFilter={closeViewer}
        initialFilter={{ by: "session", sessionId: item.refId }} />
    </div>
  );
}
