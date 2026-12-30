import { useEffect, useRef, useState, useSyncExternalStore, type RefObject } from "react";
import { Icon } from "@realm/ui";
import { summaryWords, type AgentEditSummary } from "./agent-change";
import { watchAgentWrites } from "./agent-writes";
import { useAppStoreMaybe } from "../../../state/store";

type AgentMarks = typeof import("./agent-marks");

/** Files whose last change on disk was an agent's and still shows as one, for the head's "Edited by the agent". */
const edited = new Set<string>();
const listeners = new Set<() => void>();
function setEdited(file: string, on: boolean): void {
  if (edited.has(file) === on) return;
  if (on) edited.add(file); else edited.delete(file);
  for (const l of listeners) l();
}

/** Whether the head should read "Edited by the agent" for the file at the absolute path `file`. */
export function useEditedByAgent(file: string | null): boolean {
  return useSyncExternalStore((l) => { listeners.add(l); return () => listeners.delete(l); }, () => file !== null && edited.has(file));
}

/**
 * The agent's edits to the open file: its lines marked in the source, the pill that counts them with
 * Undo, and the first of them ringed in the next PDF made. A reload from disk is the agent's only when
 * an agent asked to write this very file shortly before; any other reload takes the marks away.
 *
 * `ringLine` is called once the PDF made after the edit is on screen, with the first line the agent
 * wrote, and with null when the marks go.
 */
export function useAgentEdits({ side, file, version, pdfSeq, ringLine }: {
  side: RefObject<HTMLDivElement | null>;
  file: string;
  version: string | null;
  pdfSeq: number | null;
  ringLine: (line: number | null) => void;
}) {
  const mod = useRef<AgentMarks | null>(null);
  const [ready, setReady] = useState(false);
  useEffect(() => { void import("./agent-marks").then((m) => { mod.current = m; setReady(true); }); }, []);
  const [summary, setSummary] = useState<AgentEditSummary | null>(null);
  const [refused, setRefused] = useState(false);
  /** The first line the agent wrote, waiting for a PDF newer than `after`. */
  const toRing = useRef<{ line: number; after: number | null } | null>(null);
  const ringRef = useRef(ringLine);
  ringRef.current = ringLine;

  const store = useAppStoreMaybe();
  const writes = useRef<ReturnType<typeof watchAgentWrites> | null>(null);
  useEffect(() => {
    const w = watchAgentWrites(file, (id) => store?.getState().sessions[id]?.cwd);
    writes.current = w;
    return () => { w.stop(); setEdited(file, false); };
  }, [file, store]);

  const editor = () => mod.current?.editorIn(side.current) ?? null;

  // The marks have to be in the editor before the reload they read, so they go in as soon as it is drawn.
  useEffect(() => {
    const el = side.current;
    if (!ready || !el) return;
    const watch = () => {
      const v = editor();
      if (!v) return false;
      mod.current!.watchAgentEdits(v);
      return true;
    };
    if (watch()) return;
    const drawn = new MutationObserver(() => { if (watch()) drawn.disconnect(); });
    drawn.observe(el, { childList: true, subtree: true });
    return () => drawn.disconnect();
    // eslint-disable-next-line react-hooks/exhaustive-deps -- the editor is found in `side` each time
  }, [ready, file]);

  const lastVersion = useRef(version);
  const pdfSeqRef = useRef(pdfSeq);
  pdfSeqRef.current = pdfSeq;
  useEffect(() => {
    if (lastVersion.current === version) return;
    lastVersion.current = version;
    const v = editor();
    if (!v) return;
    const agent = writes.current?.wroteLately() ?? false;
    if (!mod.current!.claimReload(v, agent)) return;
    const now = mod.current!.agentSummary(v);
    setSummary(now);
    setRefused(false);
    setEdited(file, now !== null);
    const line = now ? mod.current!.firstAgentLine(v) : null;
    toRing.current = line === null ? null : { line, after: pdfSeqRef.current };
    if (!now) ringRef.current(null);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- a new disk version is the one trigger
  }, [version]);

  useEffect(() => {
    const want = toRing.current;
    if (!want || pdfSeq === null || pdfSeq === want.after) return;
    toRing.current = null;
    ringRef.current(want.line);
  }, [pdfSeq]);

  const undo = () => {
    const v = editor();
    if (!v) return;
    const done = mod.current!.undoAgentEdits(v);
    if (done === "typed-over") { setRefused(true); return; }
    setSummary(null);
    setEdited(file, false);
    toRing.current = null;
    ringRef.current(null);
  };

  const pill = summary ? (
    <div className="latex-agent-pill" role="status">
      <Icon name="edit" size={14} />
      <span>{refused ? "You've typed in the agent's lines, so Undo can't tell them apart" : summaryWords(summary)}</span>
      {refused ? null : (
        <button type="button" className="btn ghost latex-agent-undo" onClick={undo}>
          <Icon name="undo" size={14} />Undo
        </button>
      )}
    </div>
  ) : null;
  return { pill };
}
