import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import type { FigmaImportResult, FigmaJob, LibraryListing } from "@realm/contracts";
import { RpcError, rpc } from "../../rpc/client";
import { FigmaSheet, type FigmaApi, type Latest, type PickDraft } from "./FigmaSheet";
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
  refresh: (target) => rpc().call("canvas.figmaRefresh", { spaceId, board, ...target }),
});

/** What Get the latest is asked for: a library from Figma on the board, or one screen card from Figma. */
export type RefreshTarget = { library: string } | { card: string };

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
}): { job: FigmaJob | null; open: (link?: string) => void; refresh: (target: RefreshTarget) => void; sheet: ReactNode } {
  const api = useMemo(() => given ?? realApi(spaceId, board), [given, spaceId, board]);
  const key = `${spaceId}\n${board}`;
  const [job, setJob] = useState<FigmaJob | null>(null);
  const [shown, setShown] = useState(false);
  const [seen, setSeen] = useState<string | null>(() => seenJobs.get(key) ?? null);
  const [draft, setDraft] = useState<PickDraft>(() => drafts.get(key) ?? { link: "", look: null, ticked: new Set(), keep: "board" });
  /** Get the latest under way before its job: asking Figma, waiting on Connect, the file unchanged, or refused. */
  const [latest, setLatest] = useState<(Latest & { target: RefreshTarget }) | null>(null);
  /** The job Get the latest started, so the sheet keeps its title through Working and Done. */
  const [latestJob, setLatestJob] = useState<string | null>(null);
  const watched = useRef(new Set<string>());
  const told = useRef(new Set<string>());
  /** Which Get the latest the sheet is on: an answer to an earlier one, or to one closed, changes nothing. */
  const asked = useRef(0);
  const handlers = useRef({ onLanded, onDone });
  handlers.current = { onLanded, onDone };

  useEffect(() => { drafts.set(key, draft); }, [key, draft]);
  useEffect(() => { if (seen) seenJobs.set(key, seen); }, [key, seen]);

  useEffect(() => {
    let live = true;
    const hear = (j: FigmaJob) => {
      if (j.spaceId !== spaceId || j.board !== board) return;
      if (j.state === "running" || j.state === "waiting") {
        watched.current.add(j.job);
        // Get the latest's job has started: the sheet goes to Working.
        setLatest((l) => (l?.state === "asking" ? null : l));
      }
      setJob(j);
      if (j.state === "done" && j.result && watched.current.has(j.job) && !told.current.has(j.job)) {
        told.current.add(j.job);
        handlers.current.onLanded(j.result);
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

  const settle = () => { asked.current++; setLatest(null); setLatestJob(null); };
  const open = (link?: string) => {
    if (link) setDraft((d) => (d.link === link && d.look ? d : { ...d, link, look: null, ticked: new Set() }));
    settle();
    setShown(true);
  };
  /**
   * Get the latest from Figma: the sheet opens on Figma being asked for the file's version, and goes to
   * Working when it has moved on, or says when it last changed. Signed out, it shows Connect and goes on
   * once Figma is connected.
   */
  const refresh = (target: RefreshTarget) => {
    const ask = ++asked.current;
    setLatest({ state: "asking", target });
    setShown(true);
    api.refresh(target).then(({ job: started, since }) => {
      if (started) watched.current.add(started);
      if (ask !== asked.current) return;
      if (started) setLatestJob(started);
      else setLatest({ state: "same", since, target });
    }, (e: unknown) => {
      if (ask !== asked.current) return;
      if (e instanceof RpcError && e.code === "FIGMA_NOT_CONNECTED") setLatest({ state: "connect", target });
      else setLatest({ state: "refused", why: e instanceof Error ? e.message : String(e), target });
    });
  };
  const close = () => { setShown(false); settle(); };
  const finish = (j: FigmaJob) => {
    setSeen(j.job);
    close();
    handlers.current.onDone(j.result?.cards ?? []);
  };
  const takeFigmas = async (node: string) => {
    const link = job?.result ? libraryLink(libraries ?? [], job.result.library.id) ?? (draft.look ? draft.link : null) : null;
    if (!link || !job?.result) throw new Error("Realm could not tell which Figma file this came from. Bring it in again with its link.");
    // Done stays up until the new job's first step arrives, so the sheet goes straight to Working.
    await api.start({ link, nodes: [node], keep: job.result.library.keep, replace: [node] });
  };

  const sheet = shown
    ? <FigmaSheet api={api} job={job} seen={seen} draft={draft} onDraft={setDraft} latest={latest} refreshing={latestJob !== null && job?.job === latestJob}
        onConnected={() => { if (latest?.state === "connect") refresh(latest.target); }}
        onClose={close} onDone={finish} onTakeFigmas={takeFigmas} />
    : null;
  return { job, open, refresh, sheet };
}
