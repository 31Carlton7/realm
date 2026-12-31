import { Icon } from "@realm/ui";
import type { KernelState } from "@realm/contracts";
import { Fragment, Suspense, createContext, lazy, useCallback, useContext, useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore, type CSSProperties, type FocusEvent, type KeyboardEvent, type MouseEvent, type ReactNode } from "react";
import type { StoreApi } from "zustand";
import { EmptyState } from "../EmptyState";
import { Spinner } from "../Spinner";
import { useAppStoreMaybe, type AppState } from "../../state/store";
import type { CellRun, NotebookRun } from "../../state/notebooks-slice";
import { FileMark } from "../file-icon";
import { useDissolve } from "../ScrollFades";
import { useTableTools } from "../table-tools";
import { useScrollMemory } from "../../panes/scroll-memory";
import { terminalColors } from "../../panes/terminal-hub";
import { highlightToHtml } from "../../panes/session/rich/highlight";
import { useRichLibs } from "../../panes/session/rich/rich-libs";
import { ansiToSpans, type AnsiColor, type AnsiSpan } from "./ansi";
import { isNotebookProblem, parseNotebook, readOutputs, type NbCell, type NbOutput } from "./nbformat";
import { notebookHtml, notebookLatex, notebookMarkdown, svgDataUrl, type PictureRoot } from "./notebook-html";
import { editCells } from "./nbwrite";

/** The documents pane's code editor, loaded the first time a cell is edited: the viewer never edits. */
const CodeEditor = lazy(() => import("../../panes/documents/CodeEditor").then((m) => ({ default: m.CodeEditor })));

/** Past this many lines an output folds in place, under a "Show all". */
const FOLD_LINES = 40;
/** A JSON output folds sooner: it is a value to glance at, not a log to read. */
const FOLD_JSON_LINES = 20;
/** Past this many lines even an opened output keeps only its two ends: a floor for the page, not a taste. */
const HUGE_LINES = 5000;
const HUGE_KEEP = 200;
/** The cells drawn in full on the first frame, before the page has been laid out to say which are near. */
const FIRST_CELLS = 8;
/** How far ahead of the visible column a cell's markdown, highlighting and HTML are drawn. */
const NEAR_MARGIN = "1200px 0px";
/** How long the copy button holds its tick (the transcript's). */
const COPIED_MS = 1400;

/** A kernel's language, as the extension its file mark is found by. */
const LANGUAGE_EXT: Record<string, string> = {
  python: "py", julia: "jl", r: "r", javascript: "js", typescript: "ts", scala: "scala", rust: "rs", go: "go",
  ruby: "rb", "c++": "cpp", cpp: "cpp", c: "c", bash: "sh", sh: "sh", sql: "sql", kotlin: "kt", java: "java",
  haskell: "hs", ocaml: "ml", matlab: "m", octave: "m", lua: "lua", perl: "pl", php: "php", swift: "swift", csharp: "cs", "c#": "cs",
};

const count = (n: number, one: string, many = `${one}s`): string => `${n.toLocaleString("en-US")} ${n === 1 ? one : many}`;

/**
 * A Jupyter notebook read as a page: one column of cells, code in the document's fenced panel with its
 * run count beside it in the quiet ink, outputs as content under it. Shared by the viewer's stage and
 * the documents pane, which each read the file and hand its text here.
 *
 * A notebook can run to hundreds of cells and tens of megabytes of plots, so a cell lays itself out
 * only near the viewport (`content-visibility`, notebook.css) and draws its markdown, highlighting and
 * HTML only once it comes within a screen or so of it.
 *
 * `path` is the file, absolute when it is known: a markdown cell's relative pictures are drawn from its
 * folder and nowhere else. `onShowSource` is the way out of a notebook that does not parse.
 *
 * With `onChange`, a code cell's source edits where it is read: a click in it opens the documents
 * pane's code editor in its place, and each change comes back as the notebook's whole new text, with
 * only that cell's source rewritten (nbwrite.ts). Only nbformat 4 is written; an older notebook stays
 * read-only.
 */
export function NotebookView({ text, path, onShowSource, scrollKey = null, onChange }: {
  text: string;
  path: string | null;
  onShowSource?: () => void;
  onChange?: (text: string) => void;
  /** Where the reader was, kept across a remount (`scroll-memory.ts`). */
  scrollKey?: string | null;
}) {
  const parsed = useMemo(() => parseNotebook(text), [text]);
  const folder: PictureRoot = path?.startsWith("/") ? path.slice(0, path.lastIndexOf("/")) || "/" : null;
  const scroll = useRef<HTMLDivElement>(null);
  useDissolve(scroll);
  const page = useRef<HTMLElement>(null);
  const tableTools = useTableTools(page);
  const showsPage = !isNotebookProblem(parsed) && parsed.cells.length > 0;
  const remember = useScrollMemory(scrollKey);
  useLayoutEffect(() => (showsPage ? remember(scroll.current) : undefined), [remember, showsPage]);
  const near = useNearWatch(scroll, showsPage);
  const vars = useTerminalVars();
  const runner = useRunner(path, isNotebookProblem(parsed) ? [] : parsed.cells);
  const editor = useCellEditor(text, !isNotebookProblem(parsed) && parsed.nbformat === 4 ? onChange : undefined,
    isNotebookProblem(parsed) ? null : parsed.language);

  if (isNotebookProblem(parsed)) {
    return (
      <div className="nb-problem">
        <div className="nb-status" role="status">
          <Icon name="alert" size={14} className="nb-status-glyph" />
          <span>{parsed.problem === "json" ? "This notebook isn't valid JSON." : "Saved by a very old Jupyter. Open it in Jupyter to upgrade."}</span>
          {onShowSource && <button type="button" className="btn-quiet" onClick={onShowSource}>Show source</button>}
        </div>
      </div>
    );
  }
  if (parsed.cells.length === 0) {
    // The Icon set has no Jupyter glyph; `code` stands in for the notebook's mark.
    return <EmptyState icon="code" title="Empty notebook">This notebook has no cells yet.</EmptyState>;
  }
  const ext = parsed.language ? LANGUAGE_EXT[parsed.language.toLowerCase()] : undefined;
  const kernel = parsed.kernelName ?? parsed.language;
  return (
    <div ref={scroll} className="nb-scroll">
      <article ref={page} className="nb-page" style={vars} data-selectable>
        <div className="nb-head">
          <p className="nb-kernel">
            <FileMark path={ext ? `kernel.${ext}` : "kernel.ipynb"} size={14} />
            {kernel && <span className="nb-kernel-name">{kernel}</span>}
            <span>{kernel ? " · " : ""}{count(parsed.cells.length, "cell")}</span>
          </p>
          {runner && <RunBar runner={runner} />}
        </div>
        {runner?.run.setup && <SetupCard runner={runner} />}
        {runner?.run.error && (
          <div className="nb-status nb-run-error" role="status">
            <Icon name="errorCircle" size={14} className="nb-error-glyph" />
            <span>{runner.run.error}</span>
          </div>
        )}
        <RunnerContext.Provider value={runner}>
          <EditorContext.Provider value={editor}>
            <NearContext.Provider value={near}>
              {parsed.cells.map((cell, i) => (
                <Cell key={cell.id} cell={cell} index={i} startsNear={i < FIRST_CELLS} language={parsed.language} folder={folder} />
              ))}
            </NearContext.Provider>
          </EditorContext.Provider>
        </RunnerContext.Provider>
      </article>
      {tableTools}
    </div>
  );
}

/* ── Running cells ──────────────────────────────────────────────────────── */

type Runner = {
  run: NotebookRun;
  /** The kernel's state, or null before one has started. */
  kernel: KernelState | null;
  runCells(cells: readonly NbCell[]): void;
  runAll(): void;
  interrupt(): void;
  restart(): void;
  installUv(): void;
  dismissSetup(): void;
};

const RunnerContext = createContext<Runner | null>(null);
const NO_RUN: NotebookRun = { kernel: null, starting: false, setup: null, waiting: [], error: null, cells: {} };
export const NO_STORE = { subscribe: () => () => {}, getState: () => null } as unknown as StoreApi<AppState>;

/**
 * What runs this notebook's cells, or null where nothing can: a page drawn with no store (a test), or a
 * notebook with no absolute path, or no space to start its kernel in.
 */
const runnableFile = (path: string | null): string | null => (path?.startsWith("/") && path.toLowerCase().endsWith(".ipynb") ? path : null);

/** Whether a page for this path shows Run buttons: the pane's bar says which of its cells are read-only. */
export function useShowsRunButtons(path: string | null): boolean {
  const store = useAppStoreMaybe();
  const spaceId = useSyncExternalStore((store ?? NO_STORE).subscribe, () => store?.getState().activeSpaceId ?? null);
  return !!store && !!spaceId && runnableFile(path) !== null;
}

function useRunner(path: string | null, cells: readonly NbCell[]): Runner | null {
  const store = useAppStoreMaybe();
  const source = store ?? NO_STORE;
  const file = runnableFile(path);
  const run = useSyncExternalStore(source.subscribe, () => (store && file ? store.getState().notebookRuns[file] ?? NO_RUN : NO_RUN));
  const kernelId = run.kernel?.kernelId;
  const kernel = useSyncExternalStore(source.subscribe, () => (store && kernelId ? store.getState().notebookKernelStates[kernelId] ?? null : null));
  const spaceId = useSyncExternalStore(source.subscribe, () => store?.getState().activeSpaceId ?? null);
  useEffect(() => { if (store && file) void store.getState().loadNotebookKernels().catch(() => {}); }, [store, file]);
  return useMemo(() => {
    if (!store || !file || !spaceId) return null;
    const st = () => store.getState();
    const runCells = (list: readonly NbCell[]) =>
      void st().runNotebookCells(spaceId, file, list.filter((c) => c.kind === "code").map((c) => ({ id: c.id, code: c.source })));
    return {
      run, kernel: run.starting && !kernel ? "starting" : kernel,
      runCells, runAll: () => runCells(cells),
      interrupt: () => void st().interruptNotebook(file),
      restart: () => void st().restartNotebook(file),
      installUv: () => void st().installUvForNotebook(spaceId, file),
      dismissSetup: () => st().dismissNotebookSetup(file),
    };
  }, [store, file, spaceId, run, kernel, cells]);
}

const KERNEL_WORD: Record<KernelState, string> = { starting: "Starting", idle: "Idle", busy: "Busy", restarting: "Restarting", dead: "Stopped" };

/** Beside the notebook's kernel line: the live kernel's state, and Run all, Interrupt and Restart. */
function RunBar({ runner }: { runner: Runner }) {
  const { kernel, run } = runner;
  const live = kernel !== null && kernel !== "dead" && run.kernel !== null;
  return (
    <div className="nb-runbar">
      {kernel && (
        <span className="nb-chip" data-state={kernel} title={run.kernel?.displayName}>
          <span className="nb-chip-dot" aria-hidden />{KERNEL_WORD[kernel]}
        </span>
      )}
      <button type="button" className="btn ghost sm nb-run-all" disabled={run.starting} onClick={runner.runAll}>
        <Icon name="play" size={14} className="nb-run-glyph" />Run all
      </button>
      {live && (
        <>
          <button type="button" className="btn ghost icon sm" aria-label="Interrupt" title="Interrupt the kernel" disabled={kernel !== "busy"} onClick={runner.interrupt}>
            <Icon name="stop" size={14} className="nb-run-glyph" />
          </button>
          <button type="button" className="btn ghost icon sm" aria-label="Restart" title="Restart the kernel" disabled={kernel === "restarting"} onClick={runner.restart}>
            <Icon name="reload" size={14} />
          </button>
        </>
      )}
    </div>
  );
}

/** When this Mac has no way to start Jupyter. Installing uv is the one action, and only this button
 *  takes it: nothing installs on its own. */
function SetupCard({ runner }: { runner: Runner }) {
  const setup = runner.run.setup!;
  const offers = setup.canInstallUv || setup.installing;
  return (
    <div className="card nb-setup" role="group" aria-labelledby="nb-setup-title">
      <p id="nb-setup-title" className="nb-setup-title">Running cells needs Python with Jupyter</p>
      <p className="nb-setup-line">
        {offers ? "Realm can install uv and start Jupyter through it. Nothing is installed into this project." : "Install Jupyter or uv, then run the cell again."}
      </p>
      {setup.installError && (
        <div className="nb-status" role="status">
          <Icon name="errorCircle" size={14} className="nb-error-glyph" />
          <span>{setup.installError}</span>
        </div>
      )}
      <div className="nb-setup-actions">
        <button type="button" className="btn ghost sm" disabled={setup.installing} onClick={runner.dismissSetup}>{offers ? "Not now" : "Close"}</button>
        {offers && (
          <button type="button" className="btn primary sm" disabled={setup.installing} aria-busy={setup.installing || undefined} onClick={runner.installUv}>
            {setup.installing ? <><Spinner size={12} />Installing uv…</> : setup.installError ? "Try again" : "Install uv"}
          </button>
        )}
      </div>
    </div>
  );
}

/* ── Editing a cell ──────────────────────────────────────────────────────── */

type CellEditor = {
  /** The cell whose code editor is open, one at a time, as in Jupyter's edit mode. */
  editing: { id: string; at: number | "end" } | null;
  edit(id: string, at: number | "end"): void;
  stop(): void;
  setSource(id: string, source: string): void;
  /** The extension the cells' language is highlighted by. */
  ext: string;
};

const EditorContext = createContext<CellEditor | null>(null);

function useCellEditor(text: string, onChange: ((text: string) => void) | undefined, language: string | null): CellEditor | null {
  const [editing, setEditing] = useState<CellEditor["editing"]>(null);
  const latest = useRef({ text, onChange });
  latest.current = { text, onChange };
  const setSource = useCallback((id: string, source: string) => {
    const { text: now, onChange: emit } = latest.current;
    const next = editCells(now, new Map([[id, { source }]]));
    if (next !== null && next !== now) emit?.(next);
  }, []);
  const ext = (language && LANGUAGE_EXT[language.toLowerCase()]) ?? "txt";
  return useMemo(() => (onChange ? {
    editing, setSource, ext,
    edit: (id: string, at: number | "end") => setEditing({ id, at }),
    stop: () => setEditing(null),
  } : null), [onChange, editing, setSource, ext]);
}

/* ── Near the viewport ──────────────────────────────────────────────────── */

type Watch = (el: Element, onNear: () => void) => () => void;
/** With no observer (a test's DOM), every cell is near. */
const NEAR_NOW: Watch = (_el, onNear) => { onNear(); return () => {}; };
/** Until the page's observer is up: a cell's own effect runs before the page's, and must not count as near. */
const NOT_YET: Watch = () => () => {};
const NearContext = createContext<Watch>(NEAR_NOW);

/** One observer per page, on its own scroller: a margin on the window would never reach past the
 *  scroller's clip. A cell, once near, stays drawn. */
function useNearWatch(scroll: React.RefObject<HTMLElement | null>, shown: boolean): Watch {
  const [watch, setWatch] = useState<Watch>(() => (typeof IntersectionObserver === "undefined" ? NEAR_NOW : NOT_YET));
  useEffect(() => {
    const root = scroll.current;
    if (!root || typeof IntersectionObserver === "undefined") return;
    const waiting = new Map<Element, () => void>();
    const io = new IntersectionObserver((entries) => {
      for (const e of entries) {
        if (!e.isIntersecting) continue;
        const onNear = waiting.get(e.target);
        waiting.delete(e.target);
        io.unobserve(e.target);
        onNear?.();
      }
    }, { root, rootMargin: NEAR_MARGIN });
    setWatch(() => (el: Element, onNear: () => void) => {
      waiting.set(el, onNear);
      io.observe(el);
      return () => { waiting.delete(el); io.unobserve(el); };
    });
    return () => io.disconnect();
  }, [scroll, shown]);
  return watch;
}

function useNear(ref: React.RefObject<Element | null>, startsNear: boolean): boolean {
  const watch = useContext(NearContext);
  const [near, setNear] = useState(startsNear);
  useEffect(() => {
    if (near || !ref.current) return;
    return watch(ref.current, () => setNear(true));
  }, [near, watch, ref]);
  return near;
}

/* ── Colour ─────────────────────────────────────────────────────────────── */

/** The terminal pane's sixteen for the theme and face on screen, as `--term-ansi-0…15`, re-read when
 *  either changes. */
function useTerminalVars(): CSSProperties {
  const [vars, setVars] = useState(() => terminalColors(document).vars);
  useEffect(() => {
    const root = document.documentElement;
    const mo = new MutationObserver(() => setVars(terminalColors(document).vars));
    mo.observe(root, { attributes: true, attributeFilter: ["data-theme", "data-mode", "style"] });
    return () => mo.disconnect();
  }, []);
  return vars as CSSProperties;
}

const colour = (c: AnsiColor | undefined): string | undefined =>
  c === undefined ? undefined : typeof c === "number" ? `var(--term-ansi-${c})` : c;

function spanStyle(span: AnsiSpan): CSSProperties | undefined {
  if (span.fg === undefined && span.bg === undefined && !span.bold) return undefined;
  return { color: colour(span.fg), backgroundColor: colour(span.bg), fontWeight: span.bold ? "var(--t-weight-medium)" : undefined };
}

/** An output's text as lines of styled runs. Text with no escapes stays one run a line. */
function linesOf(text: string): AnsiSpan[][] {
  const body = text.endsWith("\n") ? text.slice(0, -1) : text;
  if (!body.includes("\x1b")) return body.split("\n").map((line) => [{ text: line }]);
  const lines: AnsiSpan[][] = [[]];
  for (const span of ansiToSpans(body)) {
    const parts = span.text.split("\n");
    parts.forEach((part, i) => {
      if (i > 0) lines.push([]);
      if (part) lines.at(-1)!.push({ ...span, text: part });
    });
  }
  return lines;
}

function Lines({ lines }: { lines: AnsiSpan[][] }) {
  return (
    <>
      {lines.map((line, i) => (
        <Fragment key={i}>
          {line.map((span, j) => {
            const style = spanStyle(span);
            return style ? <span key={j} style={style}>{span.text}</span> : span.text;
          })}
          {"\n"}
        </Fragment>
      ))}
    </>
  );
}

/* ── Cells ──────────────────────────────────────────────────────────────── */

function Cell({ cell, index, startsNear, language, folder }: {
  cell: NbCell; index: number; startsNear: boolean; language: string | null; folder: PictureRoot;
}) {
  const first = index === 0;
  const box = useRef<HTMLElement>(null);
  const near = useNear(box, startsNear);
  /* The first cell's paint, for the page's load to be measured by (notebook-viewer-live.mjs). Element
     Timing reports text against the element holding it, so the mark goes on the cell's first words, again
     after every render: a markdown cell's HTML is replaced when the highlighter and KaTeX arrive. */
  useLayoutEffect(() => {
    if (!first || !box.current) return;
    const words = document.createTreeWalker(box.current, NodeFilter.SHOW_TEXT, { acceptNode: (n) => (n.nodeValue?.trim() ? NodeFilter.FILTER_ACCEPT : NodeFilter.FILTER_SKIP) }).nextNode();
    words?.parentElement?.setAttribute("elementtiming", "notebook-first-cell");
  });
  const runner = useContext(RunnerContext);
  const runs = runner !== null && cell.kind === "code";
  const live = runs ? runner.run.cells[cell.id] : undefined;
  const editor = useContext(EditorContext);
  const edits = editor !== null && cell.kind === "code";
  const editing = edits && editor.editing?.id === cell.id;
  /* Taken on the way down, before the cell's code editor sees it: ⇧↵ runs the cell rather than
     breaking its line, and goes on to the next code cell, as in Jupyter. Escape leaves the editor for
     the cell, and ↵ on the cell opens it. */
  const onKeyDownCapture = (e: KeyboardEvent<HTMLElement>) => {
    if (e.metaKey || e.ctrlKey || e.altKey) return;
    if (runs && e.key === "Enter" && e.shiftKey) {
      e.preventDefault();
      e.stopPropagation();
      runner.runCells([cell]);
      const cells = [...(box.current?.parentElement?.querySelectorAll<HTMLElement>(".nb-cell[data-kind=\"code\"]") ?? [])];
      cells[cells.indexOf(box.current!) + 1]?.focus();
    } else if (editing && e.key === "Escape") {
      e.preventDefault();
      e.stopPropagation();
      editor.stop();
      box.current?.focus();
    } else if (edits && !editing && e.key === "Enter" && !e.shiftKey && e.target === box.current) {
      e.preventDefault();
      editor.edit(cell.id, "end");
    }
  };
  /* Leaving the cell leaves its editor: what was typed is already in the notebook's text. */
  const onBlur = (e: FocusEvent<HTMLElement>) => {
    if (editing && !box.current?.contains(e.relatedTarget as Node | null)) editor.stop();
  };
  return (
    <section ref={box} className="nb-cell" data-kind={cell.kind} data-cell={cell.id}
      tabIndex={runs || edits ? -1 : undefined} onKeyDownCapture={runs || edits ? onKeyDownCapture : undefined} onBlur={editing ? onBlur : undefined}>
      <div className="nb-gutter">
        <span className="nb-count" aria-hidden={cell.kind !== "code" || undefined}>
          {cell.kind === "code" ? `[${countOf(cell.count, live)}]` : ""}
        </span>
        {runs && (
          <button type="button" className="btn ghost icon sm nb-run" aria-label="Run cell" title="Run cell (⇧↵)" onClick={() => runner.runCells([cell])}>
            <Icon name="play" size={14} className="nb-run-glyph" />
          </button>
        )}
      </div>
      <div className="nb-body">
        {cell.kind === "markdown" ? <MarkdownBody source={cell.source} attachments={cell.attachments} folder={folder} near={near} />
          : cell.kind === "raw" ? <pre className="nb-raw">{cell.source}</pre>
          : <CodeBody cell={cell} index={index} live={live} language={language} near={near} />}
      </div>
    </section>
  );
}

/** `*` while a run is queued or under way; then the run's own count, else the file's. */
function countOf(saved: number | null, live: CellRun | undefined): string {
  if (!live) return saved === null ? " " : String(saved);
  if (live.state === "queued" || live.state === "running") return "*";
  return live.count === null ? " " : String(live.count);
}

function MarkdownBody({ source, attachments = {}, folder, near }: {
  source: string; attachments?: Record<string, Record<string, string>>; folder: PictureRoot; near: boolean;
}) {
  const libs = useRichLibs();
  const html = useMemo(() => (near ? notebookMarkdown(source, attachments, folder) : null), [near, source, attachments, folder, libs]);
  if (html === null) return <div className="md nb-md nb-pending">{source}</div>;
  return <div className="md nb-md" dangerouslySetInnerHTML={{ __html: html }} />;
}

/** A quiet fold for what the notebook's author hid: "Code hidden · Show". */
function HiddenFold({ what, children }: { what: string; children: ReactNode }) {
  const [open, setOpen] = useState(false);
  if (open) return <>{children}</>;
  return (
    <button type="button" className="nb-hidden" aria-expanded={false} onClick={() => setOpen(true)}>
      {what} hidden<span className="nb-hidden-show"> · Show</span>
    </button>
  );
}

function CodeBody({ cell, index, live, language, near }: {
  cell: Extract<NbCell, { kind: "code" }>; index: number; live: CellRun | undefined; language: string | null; near: boolean;
}) {
  const editor = useContext(EditorContext);
  const at = editor?.editing?.id === cell.id ? editor.editing.at : null;
  const source = editor && at
    ? <SourceEditor code={cell.source} language={language} near={near} editor={editor} id={cell.id} index={index} at={at} />
    : <Source code={cell.source} language={language} near={near}
        onEdit={editor ? (point) => editor.edit(cell.id, point) : undefined} />;
  // Once the cell has run here, what the kernel sent replaces what the file holds.
  const shown = useMemo(() => (live ? readOutputs(live.outputs.map((o) => o.output)) : cell.outputs), [live, cell.outputs]);
  const outputs = shown.length > 0 && (
    <div className="nb-outputs">
      {shown.map((output, i) => <Output key={i} output={output} near={near} />)}
    </div>
  );
  return (
    <>
      {cell.hideSource ? <HiddenFold what="Code">{source}</HiddenFold> : source}
      {outputs && (cell.hideOutputs ? <HiddenFold what="Output">{outputs}</HiddenFold> : outputs)}
    </>
  );
}

/** The document's fenced panel: the code highlighted by the notebook's language once it is near, the
 *  copy control in its head under the pointer, no line numbers and no wrap. */
function Source({ code, language, near, onEdit }: {
  code: string; language: string | null; near: boolean;
  /** A click in the code opens its editor there; a drag that selects some of it does not. */
  onEdit?: (at: number | "end") => void;
}) {
  const libs = useRichLibs();
  const html = useMemo(() => (near ? highlightToHtml(code, language) : null), [near, code, language, libs]);
  const [copied, setCopied] = useState(false);
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  useEffect(() => () => clearTimeout(timer.current), []);
  const copy = () => {
    void navigator.clipboard?.writeText(code);
    setCopied(true);
    clearTimeout(timer.current);
    timer.current = setTimeout(() => setCopied(false), COPIED_MS);
  };
  return (
    <div className="md">
      <div className="md-code nb-source">
        <div className="md-code-head">
          <div className="md-code-bar">
            <button type="button" className="md-copy tool-copy" aria-label="Copy code" data-copied={copied || undefined} onClick={copy}>
              <Icon name="copy" size={14} className="copy-icon" /><Icon name="check" size={14} className="copied-icon" />
              <span className="md-copy-word copy-word">Copy</span><span className="md-copy-word copied-word">Copied</span>
            </button>
          </div>
        </div>
        <pre onClick={onEdit ? (e: MouseEvent) => { if (window.getSelection()?.isCollapsed !== false) onEdit(offsetAt(e.currentTarget, e.clientX, e.clientY)); } : undefined}
          data-editable={onEdit ? true : undefined}>{html === null
          ? <code className="hljs">{code}</code>
          : <code className={language ? `hljs language-${language.toLowerCase().replace(/[^\w+-]/g, "")}` : "hljs"} dangerouslySetInnerHTML={{ __html: html }} />}
        </pre>
      </div>
    </div>
  );
}

/** How far into the code a click fell, as the character the caret goes before: read off the code as
 *  drawn, which is already laid out, where the editor that replaces it is not. */
function offsetAt(pre: Element, x: number, y: number): number | "end" {
  const at = document.caretPositionFromPoint?.(x, y);
  if (!at || !pre.contains(at.offsetNode)) return "end";
  const before = document.createRange();
  before.setStart(pre, 0);
  before.setEnd(at.offsetNode, at.offset);
  return before.toString().length;
}

/** A cell's source in the documents pane's code editor, in the same fenced panel: no line numbers, the
 *  notebook's language, the caret where the click was. Until the editor has loaded, the code as read. */
function SourceEditor({ code, language, near, editor, id, index, at }: {
  code: string; language: string | null; near: boolean; editor: CellEditor; id: string; index: number; at: number | "end";
}) {
  return (
    <Suspense fallback={<Source code={code} language={language} near={near} />}>
      <div className="md">
        <div className="md-code nb-source" data-editing>
          <CodeEditor path={`cell.${editor.ext}`} label={`Edit cell ${index + 1}`} text={code} lineNumbers={false} focusAt={at}
            onChange={(source) => editor.setSource(id, source)} />
        </div>
      </div>
    </Suspense>
  );
}

/* ── Outputs ────────────────────────────────────────────────────────────── */

function Output({ output, near }: { output: NbOutput; near: boolean }) {
  if (output.kind === "stream") return <LongText text={output.text} tone={output.name === "stderr" ? "quiet" : undefined} />;
  if (output.kind === "error") return <ErrorRow output={output} />;
  if (output.interactive) {
    return (
      <div className="nb-interactive">
        <p className="nb-note">Interactive output, shown as text. It needs a live kernel.</p>
        {output.data && <LongText text={output.data} />}
      </div>
    );
  }
  const { mime, data } = output;
  if (mime === "image/png" || mime === "image/jpeg" || mime === "image/gif" || mime === "image/svg+xml") {
    const src = mime === "image/svg+xml" ? svgDataUrl(data) : `data:${mime};base64,${data}`;
    return <img className="nb-img" src={src} alt="" width={output.width} loading="lazy" decoding="async" />;
  }
  if (mime === "text/html") return near ? <Html html={data} /> : <LongText text={output.plain ?? ""} />;
  if (mime === "text/markdown") return <MarkdownBody source={data} folder={null} near={near} />;
  if (mime === "text/latex") return <Latex tex={data} />;
  return <LongText text={data} fold={mime === "application/json" ? FOLD_JSON_LINES : FOLD_LINES} />;
}

function Html({ html }: { html: string }) {
  const clean = useMemo(() => notebookHtml(html), [html]);
  return <div className="md nb-html" dangerouslySetInnerHTML={{ __html: clean }} />;
}

function Latex({ tex }: { tex: string }) {
  const libs = useRichLibs();
  const html = useMemo(() => notebookLatex(tex), [tex, libs]);
  if (!html) return <LongText text={tex} />;
  return <div className="md nb-latex" dangerouslySetInnerHTML={{ __html: html }} />;
}

/**
 * Captured text — a stream, a value's repr, a traceback — in mono with its ANSI colour. Past `fold`
 * lines it folds in place with "Show all N lines" at its foot; past `HUGE_LINES`, opening it keeps the
 * first and last 200 lines and says how many are between them.
 */
function LongText({ text, tone, fold = FOLD_LINES, className }: { text: string; tone?: "quiet"; fold?: number; className?: string }) {
  const lines = useMemo(() => linesOf(text), [text]);
  const [open, setOpen] = useState(false);
  const [whole, setWhole] = useState(false);
  const cls = ["nb-text", className].filter(Boolean).join(" ");
  if (lines.length <= fold) return <pre className={cls} data-tone={tone}><Lines lines={lines} /></pre>;
  const huge = lines.length > HUGE_LINES && !whole;
  const rest = huge ? lines.slice(fold, HUGE_KEEP) : lines.slice(fold);
  return (
    <div className="nb-long">
      <pre className={cls} data-tone={tone}><Lines lines={lines.slice(0, fold)} /></pre>
      <div className="fold-rest" data-open={open || undefined} inert={!open}>
        <div className="fold-clip">
          {open && (
            <>
              <pre className={cls} data-tone={tone}><Lines lines={rest} /></pre>
              {huge && (
                <>
                  <button type="button" className="nb-hidden" onClick={() => setWhole(true)}>
                    {count(lines.length - 2 * HUGE_KEEP, "line")} not shown<span className="nb-hidden-show"> · Show</span>
                  </button>
                  <pre className={cls} data-tone={tone}><Lines lines={lines.slice(-HUGE_KEEP)} /></pre>
                </>
              )}
            </>
          )}
        </div>
      </div>
      <button type="button" className="btn-quiet nb-more" aria-expanded={open} onClick={() => setOpen((o) => !o)}>
        {open ? "Show fewer" : `Show all ${count(lines.length, "line")}`}
      </button>
    </div>
  );
}

/** An error is a status row — the glyph, `ename: evalue`, one action — with its traceback folded under it. */
function ErrorRow({ output }: { output: Extract<NbOutput, { kind: "error" }> }) {
  const [open, setOpen] = useState(false);
  const [seen, setSeen] = useState(false);
  const toggle = () => { setSeen(true); setOpen((o) => !o); };
  return (
    <div className="nb-error">
      <div className="nb-status">
        <Icon name="errorCircle" size={14} className="nb-error-glyph" />
        <span className="nb-error-text">{output.ename}{output.evalue && `: ${output.evalue}`}</span>
        {output.traceback && (
          <button type="button" className="btn-quiet" aria-expanded={open} onClick={toggle}>{open ? "Hide traceback" : "Show traceback"}</button>
        )}
      </div>
      {output.traceback && (
        <div className="fold-rest" data-open={open || undefined} inert={!open}>
          <div className="fold-clip">{seen && <LongText text={output.traceback} className="nb-trace" fold={HUGE_LINES} />}</div>
        </div>
      )}
    </div>
  );
}
