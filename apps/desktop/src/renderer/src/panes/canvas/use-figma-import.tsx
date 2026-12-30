import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import type { FigmaImportResult, FigmaJob, LibraryListing } from "@realm/contracts";
import { rpc } from "../../rpc/client";
import { FigmaSheet, type FigmaApi, type PickDraft } from "./FigmaSheet";
import { libraryLink } from "./figma-sheet";

/** Each board's finished import whose Done was shown, and its Pick step, for this window only. */
const seenJobs = new Map<string, string>();
const drafts = new Map<string, PickDraft>();

const realApi = (spaceId: string, board: string): FigmaApi => ({
  status: () => rpc().call("canvas.figmaStatus", {}),
  connect: (token) => rpc().call("canvas.figmaConnect", { token }),
  disconnect: () => rpc().call("canvas.figmaDisconnect", {}),
  look: (link) => rpc().call("canvas.figmaLook", { link }),
  start: (p) => rpc().call("canvas.figmaImport", { spaceId, board, ...p }),
  cancel: (job) => rpc().call("canvas.figmaCancel", { job }),
});

/**
 * A board's Figma import: its latest job, read once and kept current by `canvas.figma.progress`, and
 * the sheet. `onLanded` hears a job this window watched finish, once, with the op that takes its
 * screens back; `onDone` hears the person close Done, to select the screens and bring them into view.
 * A job that finished before this window opened the board is old news and shows no Done.
 */
export function useFigmaImport({ spaceId, board, libraries, onLanded, onDone, api: given }: {
  spaceId: string; board: string;
  libraries: readonly LibraryListing[] | null;
  onLanded: (result: FigmaImportResult) => void;
  onDone: (cards: string[]) => void;
  api?: FigmaApi;
}): { job: FigmaJob | null; open: (link?: string) => void; sheet: ReactNode } {
  const api = useMemo(() => given ?? realApi(spaceId, board), [given, spaceId, board]);
  const key = `${spaceId}\n${board}`;
  const [job, setJob] = useState<FigmaJob | null>(null);
  const [shown, setShown] = useState(false);
  const [seen, setSeen] = useState<string | null>(() => seenJobs.get(key) ?? null);
  const [draft, setDraft] = useState<PickDraft>(() => drafts.get(key) ?? { link: "", look: null, ticked: new Set(), keep: "board" });
  const watched = useRef(new Set<string>());
  const told = useRef(new Set<string>());
  const latest = useRef({ onLanded, onDone });
  latest.current = { onLanded, onDone };

  useEffect(() => { drafts.set(key, draft); }, [key, draft]);
  useEffect(() => { if (seen) seenJobs.set(key, seen); }, [key, seen]);

  useEffect(() => {
    let live = true;
    const hear = (j: FigmaJob) => {
      if (j.spaceId !== spaceId || j.board !== board) return;
      if (j.state === "running" || j.state === "waiting") watched.current.add(j.job);
      setJob(j);
      if (j.state === "done" && j.result && watched.current.has(j.job) && !told.current.has(j.job)) {
        told.current.add(j.job);
        latest.current.onLanded(j.result);
      }
    };
    const off = rpc().on("canvas.figma.progress", (j) => { if (live) hear(j); });
    rpc().call("canvas.figmaJob", { spaceId, board }).then((j) => {
      if (!live || !j) return;
      if (j.state === "done" && !watched.current.has(j.job)) setSeen((s) => s ?? j.job);
      setJob((now) => now ?? j);
      if (j.state === "running" || j.state === "waiting") watched.current.add(j.job);
    }, () => {});
    return () => { live = false; off(); };
  }, [spaceId, board]);

  const open = (link?: string) => {
    if (link) setDraft((d) => (d.link === link && d.look ? d : { ...d, link, look: null, ticked: new Set() }));
    setShown(true);
  };
  const finish = (j: FigmaJob) => {
    setSeen(j.job);
    setShown(false);
    latest.current.onDone(j.result?.cards ?? []);
  };
  const takeFigmas = async (node: string) => {
    const link = job?.result ? libraryLink(libraries ?? [], job.result.library.id) ?? (draft.look ? draft.link : null) : null;
    if (!link || !job?.result) throw new Error("Realm could not tell which Figma file this came from. Bring it in again with its link.");
    // Done stays up until the new job's first step arrives, so the sheet goes straight to Working.
    await api.start({ link, nodes: [node], keep: job.result.library.keep, replace: [node] });
  };

  const sheet = shown
    ? <FigmaSheet api={api} job={job} seen={seen} draft={draft} onDraft={setDraft}
        onClose={() => setShown(false)} onDone={finish} onTakeFigmas={takeFigmas} />
    : null;
  return { job, open, sheet };
}
