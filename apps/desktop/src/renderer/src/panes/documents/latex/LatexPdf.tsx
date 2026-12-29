import { Suspense, lazy, useEffect, useRef, useState, type ReactNode } from "react";
import { Icon } from "@realm/ui";
import type { LatexCompileResult, LatexEngineStatus } from "@realm/contracts";
import { cancelLatexInstall, compileLatex, installLatex, latexBuildPath, useLatexEngine } from "./engine";

const PdfView = lazy(() => import("../PdfView").then((m) => ({ default: m.PdfView })));

/** The preview server's owner segment for compiled PDFs (documents/preview.ts). */
const LATEX_OWNER = "_latex";

/**
 * A `.tex` file's PDF side. Until the engine is on this machine it is the offer to get it, and nothing
 * downloads until the person presses the button. Once it is there, the file is saved and compiled,
 * and the PDF is drawn by the documents pane's own viewer.
 *
 * Compiles run when this view opens and when the file on disk changes under it, never per keystroke:
 * typing happens in the source view.
 */
export function LatexPdf({ spaceId, documentsId, project, main, version, headSlot, save, onPlainText, source }: {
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
  /** The source editor, kept editable under a compile's error. */
  source: ReactNode;
}) {
  const status = useLatexEngine();
  if (!status) return null;
  if (status.state !== "ready") return <FirstUse status={status} onPlainText={onPlainText} />;
  return <Compiled spaceId={spaceId} documentsId={documentsId} project={project} main={main} version={version}
    headSlot={headSlot} save={save} source={source} />;
}

type Shown =
  | { state: "making" }
  | { state: "pdf"; path: string; seq: number }
  | { state: "failed"; message: string };

function Compiled({ spaceId, documentsId, project, main, version, headSlot, save, source }: {
  spaceId: string; documentsId: string; project: string; main: string; version: string | null;
  headSlot: HTMLElement | null; save: () => Promise<boolean>; source: ReactNode;
}) {
  const [shown, setShown] = useState<Shown>({ state: "making" });
  const [attempt, setAttempt] = useState(0);
  // The pane hands a new `save` every render; the compile follows the file, not the closure.
  const saveRef = useRef(save);
  saveRef.current = save;
  useEffect(() => {
    let live = true;
    void (async () => {
      await saveRef.current().catch(() => false);
      const result = await compileLatex({ spaceId, project, main }).catch((e: unknown) => e instanceof Error ? e : new Error(String(e)));
      if (!live) return;
      if (result instanceof Error) { setShown({ state: "failed", message: result.message }); return; }
      if (result.state === "superseded") return;
      const path = result.state === "ok" && result.pdfPath ? latexBuildPath(result.pdfPath) : null;
      if (path) setShown((prev) => ({ state: "pdf", path, seq: prev.state === "pdf" ? prev.seq + 1 : 0 }));
      else setShown({ state: "failed", message: firstMessage(result) });
    })();
    return () => { live = false; };
  }, [spaceId, project, main, version, attempt]);

  if (shown.state === "failed") {
    return (
      <div className="latex-failed">
        <div className="documents-bar warn" role="alert">
          <Icon name="alert" size={12} />
          <span>{shown.message}</span>
          <button type="button" className="btn-quiet" onClick={() => { setShown({ state: "making" }); setAttempt((n) => n + 1); }}>Try again</button>
        </div>
        {source}
      </div>
    );
  }
  if (shown.state === "making") {
    return (
      <Offer role="status" title="Making the PDF">
        <p className="latex-first-use-cap">The first time, Tectonic also fetches the packages this paper uses.</p>
      </Offer>
    );
  }
  return (
    <Suspense fallback={<div className="pane-placeholder muted">Loading preview…</div>}>
      <PdfView documentsId={LATEX_OWNER} path={shown.path} version={String(shown.seq)}
        scrollKey={`doc:${documentsId}:latex:${project}/${main}`} head={headSlot} filePath={null} />
    </Suspense>
  );
}

/** The first plain line of what went wrong, with its place in the source when TeX gave one. */
export function firstMessage(result: LatexCompileResult): string {
  const error = result.errors[0];
  if (!error) return "The PDF could not be made.";
  const where = error.file && error.line ? `${error.file}, line ${error.line}: ` : error.line ? `Line ${error.line}: ` : "";
  return `${where}${error.plainMessage}`;
}

/** 21,704,674 bytes as "21.7"; a total as the whole number the offer quoted. */
const mb = (bytes: number) => (bytes / 1_000_000).toFixed(1);
const aboutMb = (bytes: number | null) => (bytes ? `about ${Math.round(bytes / 1_000_000)} MB` : "a small download");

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
        <p className="latex-first-use-cap latex-bytes">{mb(status.receivedBytes)} of {Math.round(total / 1_000_000)} MB. Packages come next.</p>
        <div className="latex-first-use-acts">
          <button type="button" className="btn ghost sm" onClick={() => { void cancelLatexInstall(); }}>Cancel</button>
        </div>
      </Offer>
    );
  }
  const download = (label: string) => (
    <button type="button" className="btn primary" disabled={asked} aria-busy={asked || undefined}
      onClick={() => { setAsked(true); void installLatex().finally(() => setAsked(false)); }}>{label}</button>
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
      <p className="latex-first-use-cap">Realm downloads Tectonic, {aboutMb(status.totalBytes)}, then the packages this paper needs. After that it works offline.</p>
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
