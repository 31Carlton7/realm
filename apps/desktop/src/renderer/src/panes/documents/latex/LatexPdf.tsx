import { Fragment, Suspense, lazy, useCallback, useEffect, useMemo, useRef, useState, type KeyboardEvent as ReactKeyboardEvent, type ReactNode, type RefObject } from "react";
import { PaneLoader } from "../../../components/PaneLoader";
import { Icon } from "@realm/ui";
import type { LatexCompileResult, LatexEngineStatus, LatexError } from "@realm/contracts";
import { rpc } from "../../../rpc/client";
import { useDissolve } from "../../../components/ScrollFades";
import { useApp } from "../../../state/store";
import { cancelLatexInstall, compileLatex, findLatexMain, installLatex, latexBuildPath, latexToPdf, latexToSource, onLatexReconnected, useLatexEngine } from "./engine";
import { mapLine } from "./jumps";
import { jumpMade, useJumpHint } from "./hints";
import type { PdfJumps } from "../PdfView";
import { askToFix, logRuns, texNear } from "./errors";
import type { LatexView } from "./view";
import { FilesColumn } from "./FilesColumn";
import { FILES_DOCKED_MIN, setFilesDocked, useFilesColumn } from "./files-open";
import { NewLatexDialog } from "./NewLatexDialog";
import { useAgentEdits } from "./AgentEdits";
import { LatexExport, type MadePdf, type PdfOffer } from "./Export";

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
 * so the reader keeps their page, scroll and zoom. A failure puts its first error in a row above, marks
 * its line in the source, and keeps TeX's log a click away; all three stay through the next compile,
 * which clears them when it works and replaces them when it fails.
 *
 * A section compiles as the paper it is part of (`latex.mainFile`), asked again each time the open file
 * changes on disk. Nothing compiles until the answer for the file as it is on disk is in, and until
 * then the last paper's PDF stays, so going between a paper's files keeps one viewer at its place.
 * Another of the paper's files changing in a tab that is open somewhere makes the PDF again too.
 */
export function LatexPdf({ spaceId, documentsId, sessionId, project, main, version, text, typed, headSlot, foldExport, save, onPlainText, onState, onGoTo, onShowPdf, source, view, sourceAsk }: {
  spaceId: string;
  documentsId: string;
  /** The session whose side panel this is, which "Ask the agent to fix it" writes to. */
  sessionId: string | null;
  /** The folder the open file sits in, absolute on the server. */
  project: string;
  /** The open file, relative to `project`. */
  main: string;
  /** The file's disk hash: a new one is a new compile. */
  version: string | null;
  /** The open file's text as typed, and whether some of it is not on disk yet. */
  text: string;
  typed: boolean;
  headSlot: HTMLElement | null;
  /** The head is too narrow for Export's button, so Export is a row of its More. */
  foldExport: boolean;
  /** Writes what was typed, so the compile reads what the person sees. Answers with the new disk hash, or null when nothing was written. */
  save: () => Promise<string | null>;
  onPlainText: () => void;
  /** Where the PDF stands, for the head beside Saved; null while no PDF side is showing. */
  onState: (state: LatexPdfState | null) => void;
  /** Opens the file at the absolute `path` with the caret on `line`, and the keyboard there. */
  onGoTo: (path: string, line: number) => void;
  /** Brings the PDF up beside the source, or in its place where the pane is too narrow for both. */
  onShowPdf: () => void;
  source: ReactNode;
  view: LatexView;
  /** Counts the times the switch was used to bring the source back. */
  sourceAsk: number;
}) {
  const status = useLatexEngine();
  const ready = status?.state === "ready";
  const [shown, setShown] = useState<Shown>({ state: "making", pdf: null, failure: null });
  const shownRef = useRef(shown);
  shownRef.current = shown;
  const [attempt, setAttempt] = useState(0);
  const file = `${project}/${main}`;
  const [paper, setPaper] = useState<Paper | null>(null);
  const asked = JSON.stringify([spaceId, file, version]);
  const paperKnown = paper?.asked === asked;
  const paperProject = paper?.project ?? project;
  const paperMain = paper?.main ?? main;
  const paperFolder = paper?.folder ?? project;
  const [touched, setTouched] = useState(0);
  // Another paper's PDF and errors are never this one's.
  const doc = `${paperProject}/${paperMain}`;
  const lastGood = shown.pdf?.doc === doc ? shown.pdf : null;
  const failure = ready && shown.failure?.doc === doc ? shown.failure : null;
  // Until the engine has answered, or while no compile has ever worked, there is nothing to put
  // beside the source.
  const unmade = !!failure && !lastGood;
  /** The keyboard was in the source when the error that brought it up went, or an error sent it there,
   *  so the source stays until they leave it. */
  const [mending, setMending] = useState(false);
  const sides = unmade || !status || (mending && view === "pdf") ? "source" : view;
  const pdfShown = sides !== "source";
  /** Exports waiting for the PDF of the text as it is. `from`: the open file's version when it was asked
   *  for; `saved`: the version its typing was written as, the same one when there was none. */
  const waiting = useRef<{ file: string; from: string | null; saved: string | null; done: (made: MadePdf) => void; drop: (e: Error) => void }[]>([]);
  const [exporting, setExporting] = useState(0);
  // Still wanted under a failed compile's error, so the file mended on disk makes the PDF again, and
  // wanted by an export from the source alone.
  const pdfWanted = view !== "source" || exporting > 0;
  const sourceShown = sides !== "pdf";

  // The pane hands a new `save` every render; the compile follows the file, not the closure.
  const saveRef = useRef(save);
  saveRef.current = save;
  const textRef = useRef(text);
  textRef.current = text;
  const typedRef = useRef(typed);
  typedRef.current = typed;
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
  const column = useFilesColumn();
  useEffect(() => {
    if (!((ready && pdfWanted) || column.open) || paperKnown) return;
    let live = true;
    void findLatexMain({ spaceId, path: file }).then(
      (found) => { if (live) setPaper(found ? { asked, lost: false, ...found, folder: folderHere(found, file) ?? found.project } : { asked, lost: false, project, main, files: [], folder: project }); },
      // The server could not be asked: a section of the last paper still compiles as that paper, and
      // the next connection asks again, rather than make the section alone and show its errors.
      () => {
        if (live) setPaper((prev) => prev && folderHere(prev, file) !== null ? { ...prev, asked, lost: true } : { asked, lost: true, project, main, files: [], folder: project });
      },
    );
    return () => { live = false; };
  }, [ready, pdfWanted, column.open, paperKnown, asked, spaceId, file, project, main]);

  const lost = paper?.lost ?? false;
  useEffect(() => {
    if (!lost) return;
    return onLatexReconnected(() => setPaper((p) => p && { ...p, asked: "" }));
  }, [lost]);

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
    const gone = new AbortController();
    if (unmadeRef.current && sourceSide.current?.contains(document.activeElement)) setMending(true);
    setShown((prev) => prev.state === "making" ? prev : { ...prev, state: "making" });
    void (async () => {
      const saved = await saveRef.current().catch(() => null);
      // The write made a new version, which comes back here as its own compile.
      if (!live || (saved !== null && saved !== version)) return;
      const sent = { file, text: textRef.current };
      const result = await compileLatex({ spaceId, project: paperProject, main: paperMain }, gone.signal).catch((e: unknown) => e instanceof Error ? e : new Error(String(e)));
      // A newer version of the file is on its way: this result is older than the newest edit.
      if (!live) return;
      const pdfPath = result instanceof Error ? null : result.pdfPath;
      const path = !(result instanceof Error) && result.state === "ok" && pdfPath ? latexBuildPath(pdfPath) : null;
      const prev = shownRef.current.pdf;
      const of = { doc: `${paperProject}/${paperMain}`, folder: paperFolder, sent };
      const next: Shown = path
        // The same path each time with a new `seq`: the open viewer reads the file again in place.
        ? { state: "ok", pdf: { doc: of.doc, path, file: pdfPath!, seq: (prev?.seq ?? -1) + 1, sent }, failure: null }
        : { state: "failed", pdf: prev, failure: result instanceof Error
          ? { ...of, error: { file: null, line: null, plainMessage: result.message, texMessage: "" }, result: null, last: prev?.doc === of.doc ? prev.file : null }
          : { ...of, error: result.errors[0] ?? null, result, last: pdfPath } };
      made.current = { key, shown: next };
      setShown(next);
    })();
    return () => { live = false; gone.abort(); };
  }, [ready, pdfWanted, paperKnown, compileKey, spaceId, paperProject, paperMain, paperFolder, file, version]);

  /* The failed compile's line, marked in the open file when the error is in it, once its editor is
     drawn. Only on the text that was compiled: in the file the compile was sent from, the text it sent;
     in another of the paper's files, one with nothing typed that is not on disk. Typing since then has
     its own save and compile on the way, which marks again, so an old line number never lands on a
     moved line. The mark stays while the next compile runs and follows the edits made meanwhile. */
  useEffect(() => {
    const side = sourceSide.current;
    const m = marks.current;
    if (!side || !m) return;
    const error = failure?.error;
    const at = failure?.result && error?.file && error.line && `${failure.folder}/${error.file}` === file
      ? { line: error.line, near: texNear(failure.result.log, error.line) } : null;
    const place = () => {
      const v = m.editorIn(side);
      if (!v) return false;
      const same = failure?.sent.file === file ? v.state.doc.toString() === failure.sent.text : !typedRef.current;
      m.markLatexError(v, same ? at : null);
      return true;
    };
    if (place()) return;
    const drawn = new MutationObserver(() => { if (place()) drawn.disconnect(); });
    drawn.observe(side, { childList: true, subtree: true });
    return () => drawn.disconnect();
  }, [failure, file, marksReady]);

  const [logOpen, setLogOpen] = useState(false);
  const failedLog = failure?.result?.log ?? "";
  useEffect(() => { if (!failedLog) setLogOpen(false); }, [failedLog]);
  const logButton = useRef<HTMLButtonElement>(null);
  const closeLog = () => { setLogOpen(false); logButton.current?.focus(); };
  const fillFromView = useApp((s) => s.fillFromView);
  const placeOf = (e: LatexError | null) => (failure && e?.file && e.line ? { path: `${failure.folder}/${e.file}`, line: e.line } : null);
  const goTo = (e: LatexError) => {
    const to = placeOf(e);
    if (!to) return;
    // In the PDF alone, the source comes up for the trip and stays while the keyboard is in it.
    if (view === "pdf") setMending(true);
    onGoTo(to.path, to.line);
  };

  /* Jumps between the source and the PDF on screen. Nothing is asked of the server until one is made.
     The PDF can be older than the text: typing since, or a failed compile under the last good PDF.
     The open file's lines are carried between the text the PDF was made from and the editor's
     (mapLine); a line inside what changed goes to the nearest one that was compiled. Another of the
     paper's files is taken as it is on disk. */
  const [ring, setRing] = useState<PdfJumps["ring"]>(null);
  const ringSeq = useRef(0);
  /** A line to show once the file it is in is open in the editor. */
  const [jumped, setJumped] = useState<{ path: string; line: number; seq: number } | null>(null);
  const madeFrom = lastGood?.sent ?? null;
  /* Only the latest jump asked acts on its answer, and only while the same paper and file are open
     and the same PDF is on screen: a later one, or a change under it, makes the answer out of date. */
  const askSeq = useRef(0);
  const nowRef = useRef("");
  nowRef.current = JSON.stringify([doc, file, lastGood?.seq]);
  const asking = () => {
    const mine = ++askSeq.current;
    const at = nowRef.current;
    return () => mine === askSeq.current && at === nowRef.current;
  };
  const toSource = async (at: { page: number; x: number; y: number }) => {
    const current = asking();
    const found = await latexToSource({ spaceId, project: paperProject, main: paperMain, ...at });
    if (!found || !lastGood || !current()) return;
    const path = `${paperFolder}/${found.file}`;
    const line = madeFrom?.file === path ? mapLine(madeFrom.text, textRef.current, found.line) : found.line;
    jumpMade("toSource");
    // In the PDF alone, the source comes up for the trip and stays while the keyboard is in it.
    if (view === "pdf") setMending(true);
    setJumped({ path, line, seq: (jumped?.seq ?? 0) + 1 });
    onGoTo(path, line);
  };
  useEffect(() => {
    const side = sourceSide.current;
    const m = marks.current;
    if (!jumped || jumped.path !== file || !side || !m) return;
    const show = () => {
      const v = m.editorIn(side);
      if (!v) return false;
      m.showJumpedLine(v, jumped.line, JUMPED_LINE_MS);
      return true;
    };
    if (show()) return;
    const drawn = new MutationObserver(() => { if (show()) drawn.disconnect(); });
    drawn.observe(side, { childList: true, subtree: true });
    return () => drawn.disconnect();
  }, [jumped, file, marksReady]);
  const toPdf = async () => {
    const v = marks.current?.editorIn(sourceSide.current);
    if (!v || !lastGood) return;
    const typedLine = v.state.doc.lineAt(v.state.selection.main.head).number;
    const line = madeFrom?.file === file ? mapLine(v.state.doc.toString(), madeFrom.text, typedLine) : typedLine;
    if (view === "source") onShowPdf();
    const current = asking();
    const place = await latexToPdf({ spaceId, project: paperProject, main: paperMain, file, line });
    if (!place || !current()) return;
    jumpMade("toPdf");
    setRing({ page: place.page, box: place, seq: ++ringSeq.current });
  };
  const { pill: agentPill } = useAgentEdits({
    side: sourceSide, file, version, pdfSeq: lastGood?.seq ?? null,
    ringLine: (line) => {
      if (line === null) { setRing((r) => (r?.tone ? null : r)); return; }
      const current = asking();
      void latexToPdf({ spaceId, project: paperProject, main: paperMain, file, line }).then((place) => {
        if (place && current()) setRing({ page: place.page, box: place, seq: ++ringSeq.current, tone: "added" });
      });
    },
  });
  /* ⌘J in the source. The window's keymap has ⌘J for the terminal (keybindings.ts), and the chord
     reaches it only when nothing nearer took it: here the source takes it, as the editor takes ⌘F. */
  const onSourceKey = (e: ReactKeyboardEvent) => {
    const mod = IS_MAC ? e.metaKey && !e.ctrlKey : e.ctrlKey && !e.metaKey;
    if (e.key.toLowerCase() !== "j" || !mod || e.shiftKey || e.altKey) return;
    // No PDF yet: nothing to show, so the chord goes on to the terminal as before.
    if (!lastGood || !(e.target instanceof Element) || !e.target.closest(".cm-content")) return;
    e.preventDefault();
    void toPdf();
  };
  /* Each jump's hint, until the person has made that jump once: "Show in PDF" by the caret while there
     is a PDF to show, and the double-click one over the PDF while it is on screen. */
  const showInPdfHint = useJumpHint("toPdf") && !!lastGood;
  const doubleClickHint = useJumpHint("toSource") && !!lastGood && pdfShown;
  useEffect(() => {
    const side = sourceSide.current;
    const m = marks.current;
    if (!side || !m) return;
    const show = () => {
      const v = m.editorIn(side);
      if (!v) return false;
      m.showPdfHint(v, showInPdfHint, IS_MAC ? "⌘J" : "Ctrl+J");
      return true;
    };
    if (show() || !showInPdfHint) return;
    const drawn = new MutationObserver(() => { if (show()) drawn.disconnect(); });
    drawn.observe(side, { childList: true, subtree: true });
    return () => drawn.disconnect();
  }, [showInPdfHint, file, marksReady]);
  const toSourceRef = useRef(toSource);
  toSourceRef.current = toSource;
  const jumps = useMemo<PdfJumps>(() => ({
    onDoubleClick: (at) => { void toSourceRef.current(at); },
    ring,
    // An agent's ring stays until its marks go; a jump's is spent once the view has moved to it.
    onRinged: (seq) => setRing((r) => r?.seq === seq && !r.tone ? null : r),
  }), [ring]);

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
  /* An export's PDF, once the pane has the version it saved, or a later one typed since, and that
     version's compile has landed. Another file opened meanwhile takes the pane, and the export ends. */
  useEffect(() => {
    if (!waiting.current.length) return;
    const gone = waiting.current.filter((w) => w.file !== file);
    const settled = paperKnown && !behind && shown.state !== "making";
    const due = settled ? waiting.current.filter((w) => w.file === file && (version !== w.from || w.saved === w.from)) : [];
    if (!gone.length && !due.length) return;
    waiting.current = waiting.current.filter((w) => !gone.includes(w) && !due.includes(w));
    setExporting((n) => n - gone.length - due.length);
    for (const w of gone) w.drop(new Error(`${w.file.slice(w.file.lastIndexOf("/") + 1)} was not exported, because another file was opened.`));
    const made: MadePdf = shown.state === "ok" && lastGood
      ? { fresh: true, pdf: lastGood.file }
      : { fresh: false, pdf: failure?.last ?? null, error: failure?.error?.plainMessage ?? "The PDF could not be made." };
    for (const w of due) w.done(made);
  });
  const makePdf = async (): Promise<MadePdf> => {
    const saved = await saveRef.current().catch(() => null);
    return new Promise<MadePdf>((done, drop) => {
      waiting.current.push({ file, from: version, saved: saved ?? version, done, drop });
      setExporting((n) => n + 1);
    });
  };
  const pdfOffer: PdfOffer = !ready ? { kind: "off", why: "Get the LaTeX engine first" }
    : failure && failure.last && !behind && !typed ? { kind: "last" } : { kind: "make" };

  const onStateRef = useRef(onState);
  onStateRef.current = onState;
  useEffect(() => { onStateRef.current(state); }, [state]);
  useEffect(() => () => onStateRef.current(null), []);

  const pdf = !status ? null
    : !ready ? <FirstUse status={status} onPlainText={onPlainText} />
    : lastGood ? (
      <Suspense fallback={<PaneLoader label="Loading preview" />}>
        <PdfView documentsId={LATEX_OWNER} path={lastGood.path} version={String(lastGood.seq)}
          scrollKey={`doc:${documentsId}:latex:${doc}`} head={pdfShown ? headSlot : null} filePath={null} jumps={jumps} />
      </Suspense>
    ) : shown.state === "making" ? (
      <Offer role="status" title="Making the PDF">
        <p className="latex-first-use-cap">The first time, Tectonic also fetches the packages this paper uses.</p>
      </Offer>
    ) : null;

  /* The files and outline column. It reads the open file's text only after a pause in typing, so a
     keystroke costs it one timer; another file comes in at once. */
  const [outlineText, setOutlineText] = useState({ file, text });
  useEffect(() => {
    if (!column.open) return;
    if (outlineText.file !== file) { setOutlineText({ file, text }); return; }
    if (outlineText.text === text) return;
    const t = setTimeout(() => setOutlineText({ file, text }), OUTLINE_PAUSE_MS);
    return () => clearTimeout(t);
  }, [column.open, file, text, outlineText]);
  const [viewEl, setViewEl] = useState<HTMLDivElement | null>(null);
  useEffect(() => {
    if (!viewEl || typeof ResizeObserver === "undefined") { setFilesDocked(false); return; }
    const observer = new ResizeObserver(() => setFilesDocked(viewEl.clientWidth >= FILES_DOCKED_MIN));
    observer.observe(viewEl);
    return () => observer.disconnect();
  }, [viewEl]);
  const caretAt = useCallback(() => {
    const v = marks.current?.editorIn(sourceSide.current);
    return v ? v.state.doc.lineAt(v.state.selection.main.head).number : null;
  }, []);
  const goToRef = useRef(onGoTo);
  goToRef.current = onGoTo;
  const viewRef = useRef(view);
  viewRef.current = view;
  const openFromColumn = useCallback((path: string, line: number) => {
    // In the PDF alone, the source comes up for the trip, as it does for an error's line.
    if (viewRef.current === "pdf") setMending(true);
    goToRef.current(path, line);
  }, []);
  const [making, setMaking] = useState(false);
  const openNew = useCallback(() => setMaking(true), []);

  const where = placeOf(failure?.error ?? null);
  return (
    <div className="latex-view" data-view={sides} ref={setViewEl}>
      {failure ? (
        <ErrorRow error={failure.error} place={where ? (where.path === file ? `Line ${where.line}` : `${failure.error!.file}, line ${where.line}`) : null}
          timedOut={failure.result?.state === "timeout"} hasLog={failedLog !== ""} logOpen={logOpen} logButton={logButton}
          onLog={() => setLogOpen((o) => !o)} onGo={goTo} onRetry={() => setAttempt((n) => n + 1)}
          onAsk={sessionId ? () => fillFromView(sessionId, askToFix(failure.error, paperMain)) : null} />
      ) : null}
      <div className="latex-split">
        {column.open ? (
          <FilesColumn spaceId={spaceId} project={paper ? paperProject : null} main={paper ? paperMain : null}
            folder={paperFolder} file={file} text={outlineText.file === file ? outlineText.text : text} version={version} touched={touched}
            caretAt={caretAt} onOpen={openFromColumn} onNew={openNew} />
        ) : null}
        {making ? <NewLatexDialog spaceId={spaceId} documentsId={documentsId} onClose={() => setMaking(false)} /> : null}
        <div className="latex-side" ref={sourceSide} data-hidden={!sourceShown || undefined} inert={!sourceShown || undefined} onKeyDown={onSourceKey}
          onBlur={(e) => { if (!e.currentTarget.contains(e.relatedTarget)) setMending(false); }}>{source}{agentPill}</div>
        <div className="latex-side latex-pdf-side" data-hidden={!pdfShown || undefined} inert={!pdfShown || undefined}>
          {pdf}
          {doubleClickHint ? <div className="latex-hint latex-pdf-hint" aria-hidden="true">Double-click any spot to find its line</div> : null}
        </div>
        <LatexExport head={headSlot} fold={foldExport} spaceId={spaceId} file={file} pdf={pdfOffer} makePdf={makePdf}
          paper={paperKnown ? { spaceId, project: paperProject, main: paperMain } : null} save={() => saveRef.current()} />
        {logOpen && failedLog ? <LogDrawer log={failedLog} name={`${paperMain.replace(/\.tex$/i, "")}.log`} onClose={closeLog} /> : null}
      </div>
    </div>
  );
}

/** `updating`: a compile is running and the last good PDF is on screen. `ok`: the PDF is made from
 *  the file on disk. `failed`: the last compile stopped on an error, and the last good PDF shows. */
export type LatexPdfState = "updating" | "ok" | "failed";

/** The paper the open file is part of, for the file as it was on disk when `asked`. `lost`: the server
 *  could not be asked, so this is the last answer or the file alone. The server names real paths, with
 *  symlinks followed; `folder` is the paper's folder as the pane names it, which the errors' places
 *  are read against. */
type Paper = { asked: string; lost: boolean; project: string; main: string; files: string[]; folder: string };

/** The paper's folder as the pane names it: the open file's path less its place in the paper. */
function folderHere(paper: { project: string; files: string[] }, file: string): string | null {
  const inPaper = paper.files.filter((f) => f.startsWith(`${paper.project}/`)).map((f) => f.slice(paper.project.length))
    .filter((rel) => file.endsWith(rel)).sort((a, b) => b.length - a.length)[0];
  return inPaper ? file.slice(0, -inPaper.length) : null;
}

/** The last good PDF, which every state keeps; `seq` counts the good PDFs. The last failure stays
 *  through the next compile: its first error, the whole result (null when the call itself failed), the
 *  paper it was for, and the open file's text as it was sent, to know whether the error's line numbers
 *  still hold. */
type Made = { doc: string; path: string; file: string; seq: number; sent: { file: string; text: string } };

const IS_MAC = /Mac/.test(globalThis.navigator?.platform ?? "");

/** How long typing pauses before the outline reads the open file again. */
const OUTLINE_PAUSE_MS = 400;

/** How long the line a jump from the PDF landed on is shown. */
const JUMPED_LINE_MS = 1600;
/** `last`: the paper's last good PDF on the server, absolute, which an export can still save. */
type Failure = { doc: string; folder: string; sent: { file: string; text: string }; error: LatexError | null; result: LatexCompileResult | null; last: string | null };
type Shown = { state: "making" | "ok" | "failed"; pdf: Made | null; failure: Failure | null };

/** "Line 3: …" for the open file, "sections/model.tex, line 3: …" for another, the message alone
 *  without a line. The place is the way to it when there is one. */
function ErrorRow({ error, place, timedOut, hasLog, logOpen, logButton, onLog, onGo, onRetry, onAsk }: {
  error: LatexError | null;
  place: string | null;
  timedOut: boolean;
  hasLog: boolean;
  logOpen: boolean;
  logButton: RefObject<HTMLButtonElement | null>;
  onLog: () => void;
  onGo: (e: LatexError) => void;
  onRetry: () => void;
  onAsk: (() => void) | null;
}) {
  const message = error?.plainMessage ?? "The PDF could not be made.";
  return (
    <div className="latex-error" role="alert">
      <Icon name="alertCircle" size={16} />
      {place && error ? (
        <button type="button" className="latex-error-text" title={`Go to ${error.file}, line ${error.line}`} onClick={() => onGo(error)}>
          <b>{place}</b>: {message}
        </button>
      ) : <span className="latex-error-text">{message}</span>}
      {timedOut ? <button type="button" className="btn ghost sm" onClick={onRetry}>Try again</button> : null}
      {hasLog ? <button type="button" ref={logButton} className="btn ghost sm" aria-pressed={logOpen} onClick={onLog}>Log</button> : null}
      {onAsk ? <button type="button" className="btn sm" onClick={onAsk}><Icon name="edit" size={14} />Ask the agent to fix it</button> : null}
    </div>
  );
}

/** TeX's log, as text: it is the compile's output and the document's author wrote part of it, so it is
 *  never read as markup. Opens at the first error, and Escape closes it. */
function LogDrawer({ log, name, onClose }: { log: string; name: string; onClose: () => void }) {
  const body = useRef<HTMLPreElement>(null);
  useDissolve(body);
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
