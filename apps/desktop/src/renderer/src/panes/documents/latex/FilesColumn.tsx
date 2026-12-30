import { memo, useEffect, useMemo, useRef, useState, type KeyboardEvent as ReactKeyboardEvent } from "react";
import { Icon } from "@realm/ui";
import { texFacts, type LatexPaperFiles } from "@realm/contracts";
import { FileMark } from "../../../components/file-icon";
import { useDissolve } from "../../../components/ScrollFades";
import { latexPaperFiles } from "./engine";
import { closeFloatingFiles, toggleFilesColumn, useFilesColumn } from "./files-open";
import { caretHeading, fileRows, paperOutline } from "./outline";

/** The open file is read for its outline up to here; past it, its later headings are not listed. */
const OPEN_FILE_CHARS = 2 * 1024 * 1024;
/** How long the caret stays put before its heading is marked. */
const CARET_PAUSE_MS = 150;

/** The last caret line in each file the column has seen open, for going back to it from the list. */
const caretLines = new Map<string, number>();

/** The server's last answer for each paper, newest last, so the column opened again draws the whole list
 *  at once while it asks again. Only the last few papers are kept. */
const lastPapers = new Map<string, LatexPaperFiles>();
const KEPT_PAPERS = 8;
function keepPaper(key: string, paper: LatexPaperFiles) {
  lastPapers.delete(key);
  lastPapers.set(key, paper);
  if (lastPapers.size > KEPT_PAPERS) lastPapers.delete(lastPapers.keys().next().value!);
}

/**
 * The paper's files and its outline, beside the source (mockup 5a). The files are the main file, what
 * it pulls in and the pictures and bibliographies they name, as the server finds them on disk; it is
 * asked again when the open file is saved or another of the paper's files changes, never per keystroke.
 * The outline is the server's reading of the other files with the open file's own, read from `text`,
 * which the view hands over only after a pause in typing. The heading the caret is under is marked.
 */
export const FilesColumn = memo(function FilesColumn({ spaceId, project, main, folder, file, text, version, touched, caretAt, onOpen, onNew }: {
  spaceId: string;
  /** The paper's folder and main file as the server named them, or null until it has. */
  project: string | null;
  main: string | null;
  /** The paper's folder as the pane names it, which the rows' paths are read against. */
  folder: string;
  /** The open file, as the pane names it. */
  file: string;
  /** The open file's text as of the last pause in typing. */
  text: string;
  version: string | null;
  /** Counts changes on disk to the paper's other files. */
  touched: number;
  /** The caret's line in the open file, or null when its editor is not drawn. */
  caretAt: () => number | null;
  /** Opens the file at the absolute `path`, at `line` when it is given. */
  onOpen: (path: string, line: number) => void;
  onNew: () => void;
}) {
  const { docked } = useFilesColumn();
  const paperKey = project && main ? JSON.stringify([spaceId, project, main]) : null;
  const [answer, setAnswer] = useState<{ key: string; paper: LatexPaperFiles } | null>(null);
  useEffect(() => {
    if (!project || !main) return;
    const key = JSON.stringify([spaceId, project, main]);
    let live = true;
    void latexPaperFiles({ spaceId, project, main }).then((found) => {
      if (!found) return;
      keepPaper(key, found);
      if (live) setAnswer({ key, paper: found });
    });
    return () => { live = false; };
  }, [spaceId, project, main, version, touched]);
  // Another paper's list is never this one's.
  const paper = !paperKey ? null : answer?.key === paperKey ? answer.paper : lastPapers.get(paperKey) ?? null;

  const rel = file.startsWith(`${folder}/`) ? file.slice(folder.length + 1) : null;
  const facts = useMemo(() => texFacts(text.slice(0, OPEN_FILE_CHARS)), [text]);
  const outline = useMemo(() => (paper ? paperOutline(paper, rel ? { file: rel, facts } : null) : null), [paper, rel, facts]);

  const [caret, setCaret] = useState<number | null>(null);
  const caretRef = useRef(caretAt);
  caretRef.current = caretAt;
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const read = () => {
      const line = caretRef.current();
      setCaret(line);
      if (line !== null) caretLines.set(file, line);
    };
    const later = () => { clearTimeout(timer); timer = setTimeout(read, CARET_PAUSE_MS); };
    read();
    document.addEventListener("selectionchange", later);
    return () => { clearTimeout(timer); document.removeEventListener("selectionchange", later); };
  }, [file]);
  const here = outline && caret !== null ? caretHeading(outline, caret) : null;

  const [closed, setClosed] = useState<ReadonlySet<string>>(new Set());
  const rows = useMemo(() => (paper ? fileRows(paper, closed) : []), [paper, closed]);
  const fold = (path: string) => setClosed((prev) => {
    const next = new Set(prev);
    if (!next.delete(path)) next.add(path);
    return next;
  });
  const go = (path: string, line: number) => {
    onOpen(`${folder}/${path}`, line);
    closeFloatingFiles();
  };

  const list = useRef<HTMLElement>(null);
  useDissolve(list);
  // The marked heading comes into view when it changes, not as the column scrolls.
  useEffect(() => {
    if (here) list.current?.querySelector<HTMLElement>(`[data-key="${CSS.escape(here)}"]`)?.scrollIntoView?.({ block: "nearest" });
  }, [here]);

  /* Up and Down walk the rows, as in a list; Tab leaves the column. Escape shuts it where it floats. */
  const onKey = (e: ReactKeyboardEvent) => {
    if (e.key === "Escape" && !docked) {
      e.stopPropagation();
      toggleFilesColumn();
      return;
    }
    if (e.key !== "ArrowDown" && e.key !== "ArrowUp") return;
    const all = [...(list.current?.querySelectorAll<HTMLElement>(".latex-files-row") ?? [])];
    const at = all.indexOf(document.activeElement as HTMLElement);
    if (at < 0) return;
    e.preventDefault();
    all[Math.max(0, Math.min(all.length - 1, at + (e.key === "ArrowDown" ? 1 : -1)))]?.focus();
  };

  const shownFiles = rows.length > 0 ? rows : rel ? [{ kind: "file" as const, path: rel, name: rel.split("/").pop()!, depth: 0, type: "tex" as const, main: false }] : [];
  return (
    <nav className="latex-files" ref={list} aria-label="Files and outline" data-floating={!docked || undefined} onKeyDown={onKey}>
      <div className="latex-files-cap">
        <h3 id="latex-files-files">Files</h3>
        <span className="latex-files-end">
          <button type="button" className="icon-btn latex-files-add" aria-label="New LaTeX document" title="New LaTeX document" onClick={onNew}>
            <Icon name="add" size={14} />
          </button>
        </span>
      </div>
      <ul className="latex-files-list" aria-labelledby="latex-files-files">
        {shownFiles.map((r) => (
          <li key={r.path}>
            {r.kind === "folder" ? (
              <button type="button" className="latex-files-row" style={{ paddingLeft: indent(r.depth) }} aria-expanded={!closed.has(r.path)} onClick={() => fold(r.path)}>
                <span className="latex-files-chev" data-closed={closed.has(r.path) || undefined}><Icon name="chevronDown" size={12} /></span>
                <FileMark path={r.path} folder size={16} className="latex-files-mark" />
                <span className="latex-files-name">{r.name}</span>
              </button>
            ) : (
              <button type="button" className="latex-files-row" style={{ paddingLeft: indent(r.depth) }}
                data-on={r.path === rel || undefined} aria-current={r.path === rel ? "page" : undefined}
                onClick={() => go(r.path, caretLines.get(`${folder}/${r.path}`) ?? 1)}>
                {r.type === "bib" ? <Icon name="note" size={16} className="latex-files-glyph" /> : <FileMark path={r.path} size={16} className="latex-files-mark" />}
                <span className="latex-files-name">{r.name}</span>
                {r.main ? <span className="latex-files-main">Main</span> : null}
              </button>
            )}
          </li>
        ))}
        {paper?.more ? <li className="latex-files-more">Some of the paper's files are not listed.</li> : null}
      </ul>
      {outline && outline.rows.length > 0 ? (
        <>
          <div className="latex-files-cap latex-files-cap-outline"><h3 id="latex-files-outline">Outline</h3></div>
          <ul className="latex-files-list" aria-labelledby="latex-files-outline">
            {outline.rows.map((r) => (
              <li key={r.key}>
                <button type="button" className="latex-files-row latex-files-sec" data-key={r.key} data-depth={r.depth || undefined}
                  data-on={r.key === here || undefined} aria-current={r.key === here ? "location" : undefined}
                  onClick={() => go(r.file, r.line)}>
                  {r.number ? <span className="latex-files-num">{r.number}</span> : null}
                  <span className="latex-files-name">{r.title}</span>
                  {r.count !== undefined ? <span className="latex-files-count" aria-label={`${r.count} cited`}>{r.count}</span> : null}
                </button>
              </li>
            ))}
            {outline.more > 0 ? <li className="latex-files-more">{outline.more} more in the paper</li> : null}
          </ul>
        </>
      ) : null}
    </nav>
  );
});

/** 8 at the top, as the mockup's rows; a folder's files 26, and each folder further 18 more. */
const indent = (depth: number) => (depth === 0 ? 8 : 26 + (depth - 1) * 18);

/** The head's switch for the column (mockup 5a: after the view switch, lit while the column is out). */
export function LatexFilesToggle() {
  const { open } = useFilesColumn();
  return (
    <button type="button" className="icon-btn latex-files-toggle" aria-pressed={open} aria-label="Files and outline" title="Files and outline"
      onClick={toggleFilesColumn}>
      <Icon name="sidebar" size={16} />
    </button>
  );
}
