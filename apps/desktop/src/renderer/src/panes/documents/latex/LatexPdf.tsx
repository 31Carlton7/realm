import { Suspense, lazy, useEffect, useRef, useState, type ReactNode } from "react";
import { Icon } from "@realm/ui";
import type { LatexCompileResult, LatexEngineStatus } from "@realm/contracts";
import { rpc } from "../../../rpc/client";
import { cancelLatexInstall, compileLatex, findLatexMain, installLatex, latexBuildPath, useLatexEngine } from "./engine";
import type { LatexView } from "./view";

const PdfView = lazy(() => import("../PdfView").then((m) => ({ default: m.PdfView })));

/** The preview server's owner segment for compiled PDFs (documents/preview.ts). */
const LATEX_OWNER = "_latex";

/**
 * A `.tex` file inside the space: its source and its PDF, shown as `view` says. Both sides stay
 * mounted whichever is shown, so a switch keeps the source's caret, undo history, scroll and unsaved
 * text, and the PDF viewer its page; the hidden side is laid out out of sight (latex.css).
 *
 * The PDF side is the offer to get the engine until it is on this machine, and nothing downloads until
 * the person presses the button. Once it is there, the file is compiled whenever the view has a PDF
 * side and the file on disk has changed since the last compile: the pane's save after a pause in
 * typing or on ⌘S, or a write by an agent or another app. The disk hash is the one trigger, so a save
 * and the file-changed event it causes are one compile, never one per keystroke.
 *
 * The last good PDF stays in the same viewer while the next one is made and after a compile fails,
 * so the reader keeps their page, scroll and zoom; a failure puts its first error in a row above.
 *
 * A section compiles as the paper it is part of (`latex.mainFile`), asked again each time the open file
 * changes on disk. Nothing compiles until the answer for the file as it is on disk is in, and until
 * then the last paper's PDF stays, so going between a paper's files keeps one viewer at its place.
 * Another of the paper's files changing in a tab that is open somewhere makes the PDF again too.
 */
export function LatexPdf({ spaceId, documentsId, project, main, version, headSlot, save, onPlainText, onState, source, view, sourceAsk }: {
  spaceId: string;
  documentsId: string;
  /** The folder the main file sits in, absolute on the server. */
  project: string;
  /** The main file, relative to `project`. */
  main: string;
  /** The file's disk hash: a new one is a new compile. */
  version: string | null;
  headSlot: HTMLElement | null;
  /** Writes what was typed, so the compile reads what the person sees. Answers with the new disk hash, or null when nothing was written. */
  save: () => Promise<string | null>;
  onPlainText: () => void;
  /** Where the PDF stands, for the head beside Saved; null while no PDF side is showing. */
  onState: (state: LatexPdfState | null) => void;
  source: ReactNode;
  view: LatexView;
  /** Counts the times the switch was used to bring the source back. */
  sourceAsk: number;
}) {
  const status = useLatexEngine();
  const ready = status?.state === "ready";
  const [shown, setShown] = useState<Shown>({ state: "making", pdf: null });
  const shownRef = useRef(shown);
  shownRef.current = shown;
  const [attempt, setAttempt] = useState(0);
  const failed = ready && shown.state === "failed";
  const file = `${project}/${main}`;
  const [paper, setPaper] = useState<{ asked: string; project: string; main: string; files: string[] } | null>(null);
  const asked = JSON.stringify([spaceId, file, version]);
  const paperKnown = paper?.asked === asked;
  const paperProject = paper?.project ?? project;
  const paperMain = paper?.main ?? main;
  const [touched, setTouched] = useState(0);
  // Another paper's PDF is never this one's last good PDF.
  const doc = `${paperProject}/${paperMain}`;
  const lastGood = shown.pdf?.doc === doc ? shown.pdf : null;
  // Until the engine has answered, or while no compile has ever worked, there is nothing to put
  // beside the source.
  const unmade = failed && !lastGood;
  /** The keyboard was in the source when the error that brought it up went, so it stays until they leave it. */
  const [mending, setMending] = useState(false);
  const sides = unmade || !status || (mending && view === "pdf") ? "source" : view;
  const pdfShown = sides !== "source";
  // Still wanted under a failed compile's error, so the file mended on disk makes the PDF again.
  const pdfWanted = view !== "source";
  const sourceShown = sides !== "pdf";

  // The pane hands a new `save` every render; the compile follows the file, not the closure.
  const saveRef = useRef(save);
  saveRef.current = save;
  /** What the PDF on screen was made from. Set only when a compile lands, so one left behind by a
   *  switch away runs again on the way back. */
  const made = useRef<{ key: string; shown: Shown } | null>(null);
  const sourceSide = useRef<HTMLDivElement>(null);
  const unmadeRef = useRef(unmade);
  unmadeRef.current = unmade;
  useEffect(() => {
    if (!ready || !pdfWanted || paperKnown) return;
    let live = true;
    void findLatexMain({ spaceId, path: file }).then((found) => {
      if (live) setPaper({ asked, ...(found ?? { project, main, files: [] }) });
    });
    return () => { live = false; };
  }, [ready, pdfWanted, paperKnown, asked, spaceId, file, project, main]);

  const files = paper?.files;
  useEffect(() => {
    if (!files || files.length < 2) return;
    return rpc().on("documents.fileChanged", ({ path }) => {
      // The open file's own writes come back as a new version.
      if (file.endsWith(`/${path}`)) return;
      if (files.some((f) => f.endsWith(`/${path}`))) setTouched((n) => n + 1);
    });
  }, [files, file]);

  const compileKey = JSON.stringify([spaceId, paperProject, paperMain, file, version, attempt, touched]);
  useEffect(() => {
    if (!ready || !pdfWanted || !paperKnown) return;
    const key = compileKey;
    // Already made from this file on disk: only what was typed since needs writing, and that write
    // brings a new version, which comes back here as a new compile.
    if (made.current?.key === key) {
      setShown(made.current.shown);
      void saveRef.current().catch(() => null);
      return;
    }
    let live = true;
    if (unmadeRef.current && sourceSide.current?.contains(document.activeElement)) setMending(true);
    setShown((prev) => prev.state === "making" ? prev : { state: "making", pdf: prev.pdf });
    void (async () => {
      const saved = await saveRef.current().catch(() => null);
      // The write made a new version, which comes back here as its own compile.
      if (!live || (saved !== null && saved !== version)) return;
      const result = await compileLatex({ spaceId, project: paperProject, main: paperMain }).catch((e: unknown) => e instanceof Error ? e : new Error(String(e)));
      // A newer version of the file is on its way: this result is older than the newest edit.
      if (!live) return;
      const path = !(result instanceof Error) && result.state === "ok" && result.pdfPath ? latexBuildPath(result.pdfPath) : null;
      const prev = shownRef.current.pdf;
      const next: Shown = path
        // The same path each time with a new `seq`: the open viewer reads the file again in place.
        ? { state: "ok", pdf: { doc: `${paperProject}/${paperMain}`, path, seq: (prev?.seq ?? -1) + 1 } }
        : { state: "failed", message: result instanceof Error ? result.message : firstMessage(result), pdf: prev };
      made.current = { key, shown: next };
      setShown(next);
    })();
    return () => { live = false; };
  }, [ready, pdfWanted, paperKnown, compileKey, spaceId, paperProject, paperMain, version]);

  /* Back to the source by the switch: the keyboard goes with it, to the caret it left. A failed compile,
     a wider pane or the switch in another pane shows the source too, and the person may be typing
     elsewhere, so those leave the keyboard where it is. */
  const answered = useRef(sourceAsk);
  useEffect(() => {
    if (answered.current === sourceAsk) return;
    answered.current = sourceAsk;
    sourceSide.current?.querySelector<HTMLElement>(".cm-content")?.focus();
  }, [sourceAsk]);

  // The file on disk changed and its compile has not answered yet (the effect above starts it).
  const behind = made.current?.key !== compileKey;
  const state: LatexPdfState | null = !ready || !pdfShown || !lastGood ? null
    : behind || shown.state === "making" ? "updating"
    : shown.state;
  const onStateRef = useRef(onState);
  onStateRef.current = onState;
  useEffect(() => { onStateRef.current(state); }, [state]);
  useEffect(() => () => onStateRef.current(null), []);

  const pdf = !status ? null
    : !ready ? <FirstUse status={status} onPlainText={onPlainText} />
    : lastGood ? (
      <Suspense fallback={<div className="pane-placeholder muted">Loading preview…</div>}>
        <PdfView documentsId={LATEX_OWNER} path={lastGood.path} version={String(lastGood.seq)}
          scrollKey={`doc:${documentsId}:latex:${doc}`} head={pdfShown ? headSlot : null} filePath={null} />
      </Suspense>
    ) : shown.state === "making" ? (
      <Offer role="status" title="Making the PDF">
        <p className="latex-first-use-cap">The first time, Tectonic also fetches the packages this paper uses.</p>
      </Offer>
    ) : null;

  return (
    <div className="latex-view" data-view={sides}>
      {ready && shown.state === "failed" ? (
        <div className="documents-bar warn" role="alert">
          <Icon name="alert" size={12} />
          <span>{shown.message}</span>
          <button type="button" className="btn-quiet" onClick={() => setAttempt((n) => n + 1)}>Try again</button>
        </div>
      ) : null}
      <div className="latex-split">
        <div className="latex-side" ref={sourceSide} data-hidden={!sourceShown || undefined} inert={!sourceShown || undefined}
          onBlur={(e) => { if (!e.currentTarget.contains(e.relatedTarget)) setMending(false); }}>{source}</div>
        <div className="latex-side latex-pdf-side" data-hidden={!pdfShown || undefined} inert={!pdfShown || undefined}>{pdf}</div>
      </div>
    </div>
  );
}

/** `updating`: a compile is running and the last good PDF is on screen. `ok`: the PDF is made from
 *  the file on disk. `failed`: the last compile stopped on an error, and the last good PDF shows. */
export type LatexPdfState = "updating" | "ok" | "failed";

/** The compile in hand, and the last good PDF, which every state keeps. `seq` counts the good PDFs. */
type Made = { doc: string; path: string; seq: number };
type Shown =
  | { state: "making" | "ok"; pdf: Made | null }
  | { state: "failed"; message: string; pdf: Made | null };

/** The first plain line of what went wrong, with its place in the source when TeX gave one. */
function firstMessage(result: LatexCompileResult): string {
  const error = result.errors[0];
  if (!error) return "The PDF could not be made.";
  const where = error.file && error.line ? `${error.file}, line ${error.line}: ` : error.line ? `Line ${error.line}: ` : "";
  return `${where}${error.plainMessage}`;
}

/** 21,704,674 bytes as "21.7" so far, or as the "22" the offer quoted for the whole. */
const mb = (bytes: number) => (bytes / 1_000_000).toFixed(1);
const wholeMb = (bytes: number | null) => Math.round((bytes ?? 0) / 1_000_000);

function FirstUse({ status, onPlainText }: { status: LatexEngineStatus; onPlainText: () => void }) {
  const [asked, setAsked] = useState(false);
  const plain = <button type="button" className="btn ghost sm" onClick={onPlainText}>Keep editing as plain text</button>;
  if (status.state === "installing") {
    const total = status.totalBytes ?? 0;
    const percent = total ? Math.min(100, (status.receivedBytes / total) * 100) : 0;
    return (
      <Offer title="Getting the LaTeX engine">
        <div className="latex-track" role="progressbar" aria-label="Downloaded" aria-valuemin={0} aria-valuemax={total} aria-valuenow={status.receivedBytes}>
          <i style={{ width: `${percent}%` }} />
        </div>
        <p className="latex-first-use-cap latex-bytes">{mb(status.receivedBytes)} of {wholeMb(total)} MB. Packages come next.</p>
        <div className="latex-first-use-acts">
          <button type="button" className="btn ghost sm" onClick={() => { void cancelLatexInstall().catch(() => {}); }}>Cancel</button>
        </div>
      </Offer>
    );
  }
  const download = (label: string) => (
    <button type="button" className="btn primary" disabled={asked} aria-busy={asked || undefined}
      onClick={() => { setAsked(true); void installLatex().catch(() => {}).finally(() => setAsked(false)); }}>{label}</button>
  );
  if (status.state === "failed") {
    return (
      <Offer title="The engine did not download">
        <p className="latex-first-use-cap">{status.error}</p>
        <div className="latex-first-use-acts">{download("Try again")}{plain}</div>
      </Offer>
    );
  }
  return (
    <Offer title="Get the LaTeX engine">
      <p className="latex-first-use-cap">Realm downloads Tectonic, about {wholeMb(status.totalBytes)} MB, then the packages this paper needs. After that it works offline.</p>
      <div className="latex-first-use-acts">{download("Download and make the PDF")}{plain}</div>
    </Offer>
  );
}

function Offer({ title, role, children }: { title: string; role?: "status"; children: ReactNode }) {
  return (
    <div className="latex-first-use" role={role}>
      <div className="latex-first-use-in">
        {/* off-ladder: the mockup draws this glyph at 32, alone in the quiet ink. */}
        <span className="latex-first-use-glyph"><Icon name="filePdf" size={32} /></span>
        <h2 className="latex-first-use-title">{title}</h2>
        {children}
      </div>
    </div>
  );
}
