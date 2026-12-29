import { Fragment, Suspense, lazy, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { Icon } from "@realm/ui";
import type { Text } from "@codemirror/state";
import type { LatexCompileResult, LatexEngineStatus, LatexError } from "@realm/contracts";
import { useApp } from "../../../state/store";
import { cancelLatexInstall, compileLatex, installLatex, latexBuildPath, useLatexEngine } from "./engine";
import { askToFix, logRuns, texNear } from "./errors";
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
 * so the reader keeps their page, scroll and zoom; a failure puts its first error in a row above, marks
 * its line in the source, and keeps TeX's log a click away.
 */
export function LatexPdf({ spaceId, documentsId, sessionId, project, main, version, headSlot, save, onPlainText, onState, onGoTo, source, view, sourceAsk }: {
  spaceId: string;
  documentsId: string;
  /** The session whose side panel this is, which "Ask the agent to fix it" writes to. */
  sessionId: string | null;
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
  /** Opens `file` (relative to `project`) with the caret on `line`, and the keyboard there. */
  onGoTo: (file: string, line: number) => void;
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
  // Another file's PDF is never this one's last good PDF.
  const doc = `${project}/${main}`;
  const lastGood = shown.pdf?.doc === doc ? shown.pdf : null;
  // Until the engine has answered, or while no compile has ever worked, there is nothing to put
  // beside the source.
  const unmade = failed && !lastGood;
  /** The keyboard was in the source when the error that brought it up went, or an error sent it there,
   *  so the source stays until they leave it. */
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
  /** The editor's half of the marks, loaded with the editor's own chunk rather than with the pane. */
  const marks = useRef<typeof import("./marks") | null>(null);
  const [marksReady, setMarksReady] = useState(false);
  useEffect(() => {
    void import("./marks").then((m) => { marks.current = m; setMarksReady(true); });
  }, []);
  const unmadeRef = useRef(unmade);
  unmadeRef.current = unmade;
  useEffect(() => {
    if (!ready || !pdfWanted) return;
    const key = JSON.stringify([spaceId, project, main, version, attempt]);
    // Already made from this file on disk: only what was typed since needs writing, and that write
    // brings a new version, which comes back here as a new compile.
    if (made.current?.key === key) {
      setShown(made.current.shown);
      void saveRef.current().catch(() => null);
      return;
    }
    let live = true;
    const gone = new AbortController();
    if (unmadeRef.current && sourceSide.current?.contains(document.activeElement)) setMending(true);
    setShown((prev) => prev.state === "making" ? prev : { state: "making", pdf: prev.pdf });
    void (async () => {
      const saved = await saveRef.current().catch(() => null);
      // The write made a new version, which comes back here as its own compile.
      if (!live || (saved !== null && saved !== version)) return;
      const compiledDoc = marks.current?.editorIn(sourceSide.current)?.state.doc ?? null;
      const result = await compileLatex({ spaceId, project, main }, gone.signal).catch((e: unknown) => e instanceof Error ? e : new Error(String(e)));
      // A newer version of the file is on its way: this result is older than the newest edit.
      if (!live) return;
      const path = !(result instanceof Error) && result.state === "ok" && result.pdfPath ? latexBuildPath(result.pdfPath) : null;
      const prev = shownRef.current.pdf;
      const next: Shown = path
        // The same path each time with a new `seq`: the open viewer reads the file again in place.
        ? { state: "ok", pdf: { doc: `${project}/${main}`, path, seq: (prev?.seq ?? -1) + 1 } }
        : result instanceof Error ? { state: "failed", error: { file: null, line: null, plainMessage: result.message, texMessage: "" }, result: null, compiledDoc, pdf: prev }
        : { state: "failed", error: result.errors[0] ?? null, result, compiledDoc, pdf: prev };
      made.current = { key, shown: next };
      setShown(next);
    })();
    return () => { live = false; gone.abort(); };
  }, [ready, pdfWanted, spaceId, project, main, version, attempt]);

  /* The failed compile's line, marked in the source. Only when the error is in this file, and only when
     the source is still the text that was compiled: typing since then has its own save and compile on
     the way, which marks again, so an old line number never lands on a moved line. A compile that
     worked clears the mark. */
  const error = shown.state === "failed" ? shown.error : null;
  useEffect(() => {
    const v = marks.current?.editorIn(sourceSide.current);
    if (!v) return;
    if (shown.state !== "failed") { marks.current!.markLatexError(v, null); return; }
    const at = error?.line && error.file === main && shown.result ? { line: error.line, near: texNear(shown.result.log, error.line) } : null;
    if (at && shown.compiledDoc && !v.state.doc.eq(shown.compiledDoc)) return;
    marks.current!.markLatexError(v, at);
  }, [shown, error, main, marksReady]);

  const [logOpen, setLogOpen] = useState(false);
  const failedLog = shown.state === "failed" ? shown.result?.log ?? "" : "";
  useEffect(() => { if (!failedLog) setLogOpen(false); }, [failedLog]);
  const fillFromView = useApp((s) => s.fillFromView);
  const goTo = (e: LatexError) => {
    if (!e.file || !e.line) return;
    // In the PDF alone, the source comes up for the trip and stays while the keyboard is in it.
    if (e.file === main && view === "pdf") setMending(true);
    onGoTo(e.file, e.line);
  };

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
  const behind = made.current?.key !== JSON.stringify([spaceId, project, main, version, attempt]);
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
        <ErrorRow error={shown.error} main={main} timedOut={shown.result?.state === "timeout"} hasLog={failedLog !== ""}
          logOpen={logOpen} onLog={() => setLogOpen((o) => !o)} onGo={goTo} onRetry={() => setAttempt((n) => n + 1)}
          onAsk={sessionId ? () => fillFromView(sessionId, askToFix(shown.error, main)) : null} />
      ) : null}
      <div className="latex-split">
        <div className="latex-side" ref={sourceSide} data-hidden={!sourceShown || undefined} inert={!sourceShown || undefined}
          onBlur={(e) => { if (!e.currentTarget.contains(e.relatedTarget)) setMending(false); }}>{source}</div>
        <div className="latex-side latex-pdf-side" data-hidden={!pdfShown || undefined} inert={!pdfShown || undefined}>{pdf}</div>
        {logOpen && failedLog ? <LogDrawer log={failedLog} name={`${main.replace(/\.tex$/i, "")}.log`} onClose={() => setLogOpen(false)} /> : null}
      </div>
    </div>
  );
}

/** `updating`: a compile is running and the last good PDF is on screen. `ok`: the PDF is made from
 *  the file on disk. `failed`: the last compile stopped on an error, and the last good PDF shows. */
export type LatexPdfState = "updating" | "ok" | "failed";

/** The compile in hand, and the last good PDF, which every state keeps. `seq` counts the good PDFs.
 *  A failure keeps its first error, the whole result (null when the call itself failed), and the
 *  source as it was sent, to know whether the error's line numbers still hold. */
type Made = { doc: string; path: string; seq: number };
type Shown =
  | { state: "making" | "ok"; pdf: Made | null }
  | { state: "failed"; error: LatexError | null; result: LatexCompileResult | null; compiledDoc: Text | null; pdf: Made | null };

/** "Line 3: …" for this file, "sections/model.tex, line 3: …" for another, the message alone without a
 *  line. The place is the way to it when there is one. */
function ErrorRow({ error, main, timedOut, hasLog, logOpen, onLog, onGo, onRetry, onAsk }: {
  error: LatexError | null;
  main: string;
  timedOut: boolean;
  hasLog: boolean;
  logOpen: boolean;
  onLog: () => void;
  onGo: (e: LatexError) => void;
  onRetry: () => void;
  onAsk: (() => void) | null;
}) {
  const message = error?.plainMessage ?? "The PDF could not be made.";
  const where = error?.line ? (error.file && error.file !== main ? `${error.file}, line ${error.line}` : `Line ${error.line}`) : null;
  return (
    <div className="latex-error" role="alert">
      <Icon name="alertCircle" size={16} />
      {where && error?.file ? (
        <button type="button" className="latex-error-text" title={`Go to ${error.file}, line ${error.line}`} onClick={() => onGo(error)}>
          <b>{where}</b>: {message}
        </button>
      ) : <span className="latex-error-text">{where ? <><b>{where}</b>: </> : null}{message}</span>}
      {timedOut ? <button type="button" className="btn ghost sm" onClick={onRetry}>Try again</button> : null}
      {hasLog ? <button type="button" className="btn ghost sm" aria-pressed={logOpen} onClick={onLog}>Log</button> : null}
      {onAsk ? <button type="button" className="btn sm" onClick={onAsk}><Icon name="edit" size={14} />Ask the agent to fix it</button> : null}
    </div>
  );
}

/** TeX's log, as text: it is the compile's output and the document's author wrote part of it, so it is
 *  never read as markup. Opens at the first error, and Escape closes it. */
function LogDrawer({ log, name, onClose }: { log: string; name: string; onClose: () => void }) {
  const body = useRef<HTMLPreElement>(null);
  const runs = useMemo(() => logRuns(log), [log]);
  const first = runs.findIndex((r) => r.kind === "error");
  const [copied, setCopied] = useState(false);
  useEffect(() => {
    const pre = body.current;
    if (!pre) return;
    const at = pre.querySelector<HTMLElement>("[data-first]");
    if (at) pre.scrollTop = at.offsetTop - pre.offsetTop - 8;
    pre.focus({ preventScroll: true });
  }, [log]);
  return (
    <section className="latex-log" aria-label={`Log, ${name}`}
      onKeyDown={(e) => { if (e.key === "Escape") { e.stopPropagation(); onClose(); } }}>
      <div className="latex-log-head">
        <b>Log</b><span className="latex-log-name">{name}</span>
        <button type="button" className="btn ghost sm" onClick={() => { void navigator.clipboard.writeText(log).then(() => setCopied(true), () => {}); }}>
          <Icon name="copy" size={14} />{copied ? "Copied" : "Copy"}
        </button>
        <button type="button" className="icon-btn" aria-label="Close the log" onClick={onClose}><Icon name="close" size={16} /></button>
      </div>
      <pre className="latex-log-body" ref={body} tabIndex={0}>
        {runs.map((r, i) => r.kind === "plain" ? r.text : (
          <Fragment key={i}>
            <span className={r.kind === "error" ? "latex-log-error" : "latex-log-at"} data-first={i === first || undefined}>{r.text.slice(0, -1)}</span>{"\n"}
          </Fragment>
        ))}
      </pre>
    </section>
  );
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
