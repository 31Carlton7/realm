import { useEffect, useLayoutEffect } from "react";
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

/**
 * The same, for a surface that shows a transcript something else read: the quick chat, the viewer's
 * exchange, a lead's Agents tab. It was read once and kept for the life of the window; now one left
 * unshown is dropped, so the surface reads it again when it comes back to find it gone.
 */
export function useOpenTranscript(id: string | null | undefined): void {
  useTranscriptHold(id);
  const read = useApp((s) => (id ? s.transcripts[id] !== undefined : true));
  const openSession = useApp((s) => s.openSession);
  const run = useApp((s) => s.run);
  useEffect(() => { if (id && !read) run(() => openSession(id)); }, [id, read, openSession, run]);
}
