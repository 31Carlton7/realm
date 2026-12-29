import { Suspense, lazy, useEffect, useRef, useState, type ReactNode } from "react";
import { Icon } from "@realm/ui";
import type { LatexCompileResult, LatexEngineStatus } from "@realm/contracts";
import { cancelLatexInstall, compileLatex, installLatex, latexBuildPath, useLatexEngine } from "./engine";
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
 * the person presses the button. Once it is there, the file is saved and compiled whenever the view
 * has a PDF side and the file on disk has changed since the last compile, never per keystroke. A
 * compile that fails puts its first error over the source, which stays editable under it.
 */
export function LatexPdf({ spaceId, documentsId, project, main, version, headSlot, save, onPlainText, source, view, sourceAsk }: {
  spaceId: string;
  documentsId: string;
  /** The folder the main file sits in, absolute on the server. */
  project: string;
  /** The main file, relative to `project`. */
  main: string;
  /** The file's disk hash: a new one is a new compile. */
  version: string | null;
  headSlot: HTMLElement | null;
  /** Writes what was typed, so the compile reads what the person sees. */
  save: () => Promise<boolean>;
  onPlainText: () => void;
  source: ReactNode;
  view: LatexView;
  /** Counts the times the switch was used to bring the source back. */
  sourceAsk: number;
}) {
  const status = useLatexEngine();
  const ready = status?.state === "ready";
  const [shown, setShown] = useState<Shown>({ state: "making" });
  const [attempt, setAttempt] = useState(0);
  const failed = ready && shown.state === "failed";
  // Until the engine has answered there is nothing to put beside the source.
  const sides = failed || !status ? "source" : view;
  const pdfShown = sides !== "source";
  // Still wanted under a failed compile's error, so the file mended on disk makes the PDF again.
  const pdfWanted = view !== "source";
  const sourceShown = sides !== "pdf";

  // The pane hands a new `save` every render; the compile follows the file, not the closure.
  const saveRef = useRef(save);
  saveRef.current = save;
  /** What the PDF on screen was made from. Set only when a compile lands, so one left behind by a
   *  switch away runs again on the way back. */
  const made = useRef<string | null>(null);
  useEffect(() => {
    if (!ready || !pdfWanted) return;
    const key = JSON.stringify([spaceId, project, main, version, attempt]);
    // Already made from this file on disk: only what was typed since needs writing, and that write
    // brings a new version, which comes back here as a new compile.
    if (made.current === key) { void saveRef.current().catch(() => false); return; }
    let live = true;
    void (async () => {
      await saveRef.current().catch(() => false);
      const result = await compileLatex({ spaceId, project, main }).catch((e: unknown) => e instanceof Error ? e : new Error(String(e)));
      if (!live) return;
      if (!(result instanceof Error) && result.state === "superseded") return;
      made.current = key;
      if (result instanceof Error) { setShown({ state: "failed", message: result.message }); return; }
      const path = result.state === "ok" && result.pdfPath ? latexBuildPath(result.pdfPath) : null;
      if (path) setShown((prev) => ({ state: "pdf", path, seq: prev.state === "pdf" ? prev.seq + 1 : 0 }));
      else setShown({ state: "failed", message: firstMessage(result) });
    })();
    return () => { live = false; };
  }, [ready, pdfWanted, spaceId, project, main, version, attempt]);

  /* Back to the source by the switch: the keyboard goes with it, to the caret it left. A failed compile,
     a wider pane or the switch in another pane shows the source too, and the person may be typing
     elsewhere, so those leave the keyboard where it is. */
  const sourceSide = useRef<HTMLDivElement>(null);
  const answered = useRef(sourceAsk);
  useEffect(() => {
    if (answered.current === sourceAsk) return;
    answered.current = sourceAsk;
    sourceSide.current?.querySelector<HTMLElement>(".cm-content")?.focus();
  }, [sourceAsk]);

  const pdf = !status ? null
    : !ready ? <FirstUse status={status} onPlainText={onPlainText} />
    : shown.state === "pdf" ? (
      <Suspense fallback={<div className="pane-placeholder muted">Loading preview…</div>}>
        <PdfView documentsId={LATEX_OWNER} path={shown.path} version={String(shown.seq)}
          scrollKey={`doc:${documentsId}:latex:${project}/${main}`} head={pdfShown ? headSlot : null} filePath={null} />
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
          <button type="button" className="btn-quiet" onClick={() => { setShown({ state: "making" }); setAttempt((n) => n + 1); }}>Try again</button>
        </div>
      ) : null}
      <div className="latex-split">
        <div className="latex-side" ref={sourceSide} data-hidden={!sourceShown || undefined} inert={!sourceShown || undefined}>{source}</div>
        <div className="latex-side latex-pdf-side" data-hidden={!pdfShown || undefined} inert={!pdfShown || undefined}>{pdf}</div>
      </div>
    </div>
  );
}

type Shown =
  | { state: "making" }
  | { state: "pdf"; path: string; seq: number }
  | { state: "failed"; message: string };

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
