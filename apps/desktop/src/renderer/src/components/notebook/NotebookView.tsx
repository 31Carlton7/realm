import { Icon } from "@realm/ui";
import { Fragment, createContext, useContext, useEffect, useLayoutEffect, useMemo, useRef, useState, type CSSProperties, type ReactNode } from "react";
import { EmptyState } from "../EmptyState";
import { FileMark } from "../file-icon";
import { useDissolve } from "../ScrollFades";
import { useTableTools } from "../table-tools";
import { useScrollMemory } from "../../panes/scroll-memory";
import { terminalColors } from "../../panes/terminal-hub";
import { highlightToHtml } from "../../panes/session/rich/highlight";
import { useRichLibs } from "../../panes/session/rich/rich-libs";
import { ansiToSpans, type AnsiColor, type AnsiSpan } from "./ansi";
import { isNotebookProblem, parseNotebook, type NbCell, type NbOutput } from "./nbformat";
import { notebookHtml, notebookLatex, notebookMarkdown, svgDataUrl, type PictureRoot } from "./notebook-html";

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
 */
export function NotebookView({ text, path, onShowSource, scrollKey = null }: {
  text: string;
  path: string | null;
  onShowSource?: () => void;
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
        <p className="nb-kernel">
          <FileMark path={ext ? `kernel.${ext}` : "kernel.ipynb"} size={14} />
          {kernel && <span className="nb-kernel-name">{kernel}</span>}
          <span>{kernel ? " · " : ""}{count(parsed.cells.length, "cell")}</span>
        </p>
        <NearContext.Provider value={near}>
          {parsed.cells.map((cell, i) => (
            <Cell key={cell.id} cell={cell} first={i === 0} startsNear={i < FIRST_CELLS} language={parsed.language} folder={folder} />
          ))}
        </NearContext.Provider>
      </article>
      {tableTools}
    </div>
  );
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

function Cell({ cell, first, startsNear, language, folder }: {
  cell: NbCell; first: boolean; startsNear: boolean; language: string | null; folder: PictureRoot;
}) {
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
  return (
    <section ref={box} className="nb-cell" data-kind={cell.kind} data-cell={cell.id}>
      <span className="nb-count" aria-hidden={cell.kind !== "code" || undefined}>
        {cell.kind === "code" ? `[${cell.count ?? " "}]` : ""}
      </span>
      <div className="nb-body">
        {cell.kind === "markdown" ? <MarkdownBody source={cell.source} attachments={cell.attachments} folder={folder} near={near} />
          : cell.kind === "raw" ? <pre className="nb-raw">{cell.source}</pre>
          : <CodeBody cell={cell} language={language} near={near} />}
      </div>
    </section>
  );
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

function CodeBody({ cell, language, near }: { cell: Extract<NbCell, { kind: "code" }>; language: string | null; near: boolean }) {
  const source = <Source code={cell.source} language={language} near={near} />;
  const outputs = cell.outputs.length > 0 && (
    <div className="nb-outputs">
      {cell.outputs.map((output, i) => <Output key={i} output={output} near={near} />)}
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
function Source({ code, language, near }: { code: string; language: string | null; near: boolean }) {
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
        <pre>{html === null
          ? <code className="hljs">{code}</code>
          : <code className={language ? `hljs language-${language.toLowerCase().replace(/[^\w+-]/g, "")}` : "hljs"} dangerouslySetInnerHTML={{ __html: html }} />}
        </pre>
      </div>
    </div>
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
