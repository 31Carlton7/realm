import { useLayoutEffect } from "react";
import { useApp } from "./store";

/**
 * Keep these sessions' transcripts in the window while the component that shows them is mounted
 * (`holdTranscripts`). A layout effect, so the hold is in place before the open a pane asks for in its
 * own layout effect has read anything: a read that lands with nothing holding it starts its grace.
 */
export function useTranscriptHold(...ids: readonly (string | null | undefined)[]): void {
  const holdTranscripts = useApp((s) => s.holdTranscripts);
  const key = ids.filter((id): id is string => !!id).join("\n");
  useLayoutEffect(() => (key ? holdTranscripts(key.split("\n")) : undefined), [key, holdTranscripts]);
}
