import { Suspense, lazy, useCallback, useEffect, useMemo, useRef, useState, type KeyboardEvent as ReactKeyboardEvent, type ReactNode } from "react";
import { PaneLoader } from "../../components/PaneLoader";
import { Icon } from "@realm/ui";
import {
  DOCUMENT_MAX_BYTES, chordFromEvent, documentExtension, documentKindFor, documentMaxBytes, documentStem, documentTemplate, freeFileName, isNotebookPath, isPictureFile, megabytes, ownerOfTab, refineDocumentKind,
  type DocumentEntry, type DocumentKind, type DocumentWorkspace,
} from "@realm/contracts";
import { rpc } from "../../rpc/client";
import { useApp, useAppStore } from "../../state/store";
import { Menu, type MenuItem } from "../../components/Menu";
import { FileInfo, getInfoItem } from "../../components/FileInfo";
import { downloadPdfItems, revealFile } from "../../components/file-menu";
import { tabsToClose, useActiveTabInView, usePinsCrowd, useStripOverflows, useTabPress, useWheelScrollsSideways } from "../../components/tab-strip";
import { ShowAllTabs } from "../../components/ShowAllTabs";
import { fileSize } from "../session/SessionFiles";
import { useDissolve } from "../../components/ScrollFades";
import { EmptyState } from "../../components/EmptyState";
import { FileMark } from "../../components/file-icon";
import type { PaneProps } from "../registry";
import { useScrollMemory } from "../scroll-memory";
import { capabilities } from "../../platform";
import {
  binaryChanged, canRecreate, canSave, edited, externalChange, isBinaryKind, keepMine, mayWrite, opened, takeTheirs,
  writeLanded, writeRejected, type Buffer,
} from "./buffers";
import { DocumentsHome, showLibrarySide } from "./DocumentsHome";
import { folderName, isOutsideTab, tildePath } from "./home-model";
import { NewMenu, iconFor } from "./NewMenu";
import { PreviewFrame } from "./PreviewFrame";
import { canOpenInPreview, canReveal, openInPreview, publishShownFile, revealPath, showInLabel } from "./shown-file";
import { setPdfMapOn, usePdfMapOn } from "./pdf-map-choice";
import { QuickLookView } from "./QuickLookView";
import { PaneStage } from "../../components/viewer/ViewerStage";
import { NotebookView, useShowsRunButtons } from "../../components/notebook/NotebookView";
import { forgetRunsBehindReload, useSaveRuns } from "../../components/notebook/save-runs";
import { VideoView } from "./VideoView";
import { recallDocumentsView, rememberDocumentsView } from "./view-memory";
import { forgetKeptTyping, holdOpenBuffers, keepTyping, keptTyping } from "./kept-typing";
import { FileManagerMark, fileManagerRowIcon } from "../../components/FileManagerMark";
import { isEditableTarget } from "../../keys/commands";
import { EMPTY_HISTORY, arrive, renameStops, stepTarget, type History, type Stop } from "./pane-history";
import { FolderCrumb } from "./FolderCrumb";
import { LatexPdf, type LatexPdfState } from "./latex/LatexPdf";
import { useEditedByAgent } from "./latex/AgentEdits";
import { latexExportItems, useFoldedExport } from "./latex/Export";
import { LatexFilesToggle } from "./latex/FilesColumn";
import { useLatexEngineState } from "./latex/engine";
import { setPlainLatex, usePlainLatex } from "./latex/plain-text";
import { useLatexView, type LatexView } from "./latex/view";
import { BoardView } from "../canvas/BoardView";
import { createBoard } from "../canvas/new-board";
import { clearPdfMarks } from "./pdf-agent";

/** How long the editor stays quiet before autosaving. Long enough not to write on every keystroke,
 *  short enough that an agent asked to read the file right after you stop typing sees your text. */
const AUTOSAVE_MS = 700;
/** A .tex file is saved sooner, since that save is what makes its PDF (LatexPdf). */
const LATEX_PAUSE_MS = 600;

/** How many guides stay alive behind the other tabs. Each is a page with scripts and timers of its
 *  own, so the few a reader moves between — a guide and the lecture beside it — and not every guide
 *  ever opened. */
const GUIDES_KEPT = 3;

const baseName = (p: string) => p.split("/").pop() ?? p;

/** Kinds whose source is read as prose — and so wraps — rather than as columns. */
const PROSE_KINDS: ReadonlySet<DocumentKind> = new Set<DocumentKind>(["doc", "slides", "latex"]);

/**
 * Why a file the pane was asked to open cannot be shown, in a sentence, from the read's refusal. Said
 * in the pane, where the file was asked for — an empty editor, or a grey stage, says nothing.
 */
export function unshownReason(path: string, error: unknown): { says: string; gone: boolean } {
  const name = baseName(path);
  const code = (error as { code?: unknown } | null)?.code;
  const message = error instanceof Error ? error.message : String(error);
  if (code === "NOT_FOUND" || /ENOENT|no such file/i.test(message)) return { says: `${name} is no longer on disk.`, gone: true };
  if (code === "TOO_LARGE") {
    const kind = documentKindFor(path);
    const what = kind === "notebook" ? "notebooks" : kind === "html" ? "HTML pages" : kind === "code" ? "code and text files" : "files";
    return { says: `${name} is too large to show here. The pane opens ${what} up to ${megabytes(documentMaxBytes(path))}.`, gone: false };
  }
  if (code === "BINARY") return { says: `${name} is not text, so the pane cannot show it.`, gone: false };
  if (code === "NOT_UTF8") return { says: `${name} is not UTF-8 text, so the pane cannot show it.`, gone: false };
  return { says: `${name} could not be read: ${message}`, gone: false };
}

/**
 * The rich editor is code-split (Plan 17's bundle-weight mitigation): TipTap and ProseMirror are a
 * substantial payload, and a workspace showing a `.csv` or a `.tex` must never pay for them. The
 * import fires the first time a document is opened in rich mode, not when the pane mounts.
 */
const RichTextEditor = lazy(() => import("./RichTextEditor").then((m) => ({ default: m.RichTextEditor })));
/** Same treatment for the sheet stack: the grid + formula engine load only when a sheet is opened. */
const SheetEditor = lazy(() => import("./SheetEditor").then((m) => ({ default: m.SheetEditor })));
/** Same treatment again: CodeMirror plus a grammar is a payload a workspace of Markdown must never
 *  pay for, and `code-modes.ts` splits the grammars one chunk further. */
const CodeEditor = lazy(() => import("./CodeEditor").then((m) => ({ default: m.CodeEditor })));
/** And pdf.js: a megabyte and a half a workspace with no PDF in it never loads. */
// An outside tab is its own absolute path; one inside the space is relative to the space's folder.
const onDisk = (path: string, root: string | null) => isOutsideTab(path) ? path : root ? `${root.replace(/\/$/, "")}/${path}` : null;

const PdfView = lazy(() => import("./PdfView").then((m) => ({ default: m.PdfView })));

/**
 * The document workspace pane (Plan 17 W1): a tab strip over open files, one editor per file type,
 * and the home in front of them (`DocumentsHome`) — the session's files, the Library's, a search over
 * both and the checkout, and New — whenever nothing is open, and one tab-click away when something is.
 *
 * Tabs live HERE rather than on the layout leaf. Plan 4 removed per-leaf tabs deliberately to make the
 * sidebar the single navigation surface, and layout tabs would stack *sessions* — a different concept
 * that happens to share the word. These stack files within one workspace, and the pane still splits
 * like any other item when two documents need to be read side by side.
 */
export function DocumentsPane({ item }: PaneProps) {
  const documentsId = item.refId;
  const run = useApp((s) => s.run);
  const getDocuments = useApp((s) => s.getDocuments);
  const setDocumentTabs = useApp((s) => s.setDocumentTabs);
  const detachDocuments = useApp((s) => s.detachDocuments);
  const readDocument = useApp((s) => s.readDocument);
  const writeDocument = useApp((s) => s.writeDocument);
  const createDocumentFile = useApp((s) => s.createDocumentFile);
  const renameDocumentFile = useApp((s) => s.renameDocumentFile);
  const listDocumentEntries = useApp((s) => s.listDocumentEntries);

  const [ws, setWs] = useState<DocumentWorkspace | null>(null);
  const [buffers, setBuffers] = useState<Record<string, Buffer>>({});
  const [active, setActive] = useState<string | null>(null);
  const [picking, setPicking] = useState(false);
  /** The head bar's name field is open. Set by a click on the name, and by creating a document —
   *  which is the whole point: the file exists first, and naming it is the next optional keystroke. */
  const [renaming, setRenaming] = useState(false);
  const [error, setError] = useState<string | null>(null);
  /** Tabs whose file was asked for and could not be read — too large, not text, gone — with why. The
   *  tab stays, saying so in the pane, rather than an error far from it and nothing where it was. */
  const [unshown, setUnshown] = useState<Record<string, { says: string; gone: boolean }>>({});
  // "rich" for prose, "source" for the markdown behind it. Per-pane, not per-file: switching
  // documents keeps the mode the user chose.
  const [mode, setMode] = useState<"rich" | "source">(() => recallDocumentsView(documentsId)?.mode ?? "rich");
  /** The home is showing while files are open — its tab was picked, or ⌘P asked for its search. With
   *  nothing open there is nothing else to show, so the home needs no flag for that. In the pane and
   *  not on the strip's row: the server keeps an open file active, and the home is a view of the pane,
   *  not a tab that outlives it. */
  const [home, setHome] = useState(() => recallDocumentsView(documentsId)?.home ?? false);
  /** The home's folder, "" for its own lists: a stop of the pane's history like a file is. */
  const [folder, setFolder] = useState(() => recallDocumentsView(documentsId)?.folder ?? "");
  /** Every place the pane has shown, the home's folders and the open files, for Back and Forward. */
  const [history, setHistory] = useState<History>(() => recallDocumentsView(documentsId)?.history ?? EMPTY_HISTORY);
  // Kept as it changes, for the pane that comes back after a switch away (view-memory.ts).
  useEffect(() => { rememberDocumentsView(documentsId, { mode, home, folder, history }); }, [documentsId, mode, home, folder, history]);
  /** Bumped by ⌘P for the home to take the keyboard into its search. */
  const [searchAsk, setSearchAsk] = useState(0);
  /** A line asked for from outside (`openDocumentPath(…, { line })`), for the code editor to go to. */
  const [reveal, setReveal] = useState<{ path: string; line: number } | null>(null);
  /** The head row's slot for a viewer's own controls (a PDF's page and zoom), filled through a portal. */
  const [headSlot, setHeadSlot] = useState<HTMLElement | null>(null);
  /** The open PDF's page count, told by its viewer, and its size on disk, listed from its folder: the head's meta line. */
  const [pdfPages, setPdfPages] = useState<{ path: string; pages: number } | null>(null);
  const [pdfSize, setPdfSize] = useState<{ path: string; bytes: number } | null>(null);
  /** The guides whose frames stay mounted behind the other tabs, in the order they were first shown.
   *  Never reordered: React moves a keyed node to reorder it, and moving a frame reloads its page. */
  const [keptGuides, setKeptGuides] = useState<string[]>([]);
  /** When each kept guide was last on screen, to know which one to let go. */
  const guideSeen = useRef(new Map<string, number>());
  /* The session this pane serves: the one whose tab of the side panel it is. A documents pane of its
     own serves nobody — its home lists no session and offers nothing to add a file to. */
  const sessionId = useApp((s) => {
    const owner = s.layout ? ownerOfTab(s.layout, item.id) : null;
    const it = owner ? s.items.find((i) => i.id === owner) : undefined;
    return it?.kind === "session" ? it.refId : null;
  });
  const root = useApp((s) => (ws ? s.environments[ws.environmentId]?.path ?? null : null));
  const rootRef = useRef(root);
  rootRef.current = root;
  const store = useAppStore();
  const ask = useApp((s) => (s.documentsAsk?.documentsId === documentsId ? s.documentsAsk : null));
  const takeDocumentsAsk = useApp((s) => s.takeDocumentsAsk);

  // Buffers are read inside callbacks that must not re-subscribe on every keystroke (the file-change
  // listener especially — re-registering it per edit would drop events fired mid-render).
  const buffersRef = useRef(buffers);
  buffersRef.current = buffers;
  // What this pane holds that is not on disk keeps its window loaded (unload-guard.ts).
  useEffect(() => holdOpenBuffers(documentsId, () => Object.values(buffersRef.current)), [documentsId]);
  const activeRef = useRef(active);
  activeRef.current = active;

  const setBuffer = useCallback((path: string, fn: (b: Buffer) => Buffer) => {
    setBuffers((prev) => {
      const cur = prev[path];
      return cur ? { ...prev, [path]: fn(cur) } : prev;
    });
  }, []);

  // ---- load the workspace and reopen its persisted tabs -----------------------------------------
  useEffect(() => {
    let cancelled = false;
    void (async () => {
      try {
        const row = await getDocuments(documentsId);
        if (cancelled) return;
        setWs(row);
        setActive(row.activePath);
        /* What the reader typed and the pane had not got onto disk when it last went (kept-typing.ts)
           comes back over what disk holds now, reconciled as any change on disk is — no event reached a
           pane that was not there. A file kept that is no longer on the strip comes back as a tab: it is
           the reader's typing, and nothing else would show it to them. */
        const held = keptTyping(documentsId);
        const paths = [...row.openPaths, ...[...held.keys()].filter((p) => !row.openPaths.includes(p))];
        /* The strip keeps `paths` order however the reads finish; a tab the reader opened meanwhile
           stays after them. */
        const place = (path: string, b: Buffer) => setBuffers((prev) => {
          const next = { ...prev, [path]: b };
          const order = [...paths.filter((p) => p in next), ...Object.keys(next).filter((p) => !paths.includes(p))];
          return Object.fromEntries(order.map((p) => [p, next[p]!]));
        });
        const reopen = async (path: string) => {
          const mine = held.get(path);
          try {
            if (isBinaryKind(path)) { place(path, opened(path, "", "")); return; }
            const { text, hash } = await readDocument(documentsId, path);
            if (cancelled) return;
            place(path, mine ? externalChange(mine, text, hash) : opened(path, text, hash));
          } catch {
            // A tab whose file has since been deleted or grown too large: drop it rather than
            // failing the whole pane. The next setTabs prunes it from the strip for good — unless the
            // reader typed into it, and then it stays, as a file deleted under their typing.
            if (cancelled) return;
            if (mine) place(path, externalChange(mine, null, null));
            else setActive((cur) => (cur === path ? null : cur)); // nothing to show: the home, not a blank pane
          }
        };
        /* The file on screen is read first and the rest together: a file just opened from a session
           joins the end of the strip, and must not wait behind every tab before it (#1058). */
        if (row.activePath && paths.includes(row.activePath)) await reopen(row.activePath);
        if (cancelled) return;
        await Promise.all(paths.filter((p) => p !== row.activePath).map(reopen));
      } catch (e) { if (!cancelled) setError(String(e)); }
    })();
    return () => { cancelled = true; };
  }, [getDocuments, readDocument, documentsId]);

  // ---- release watches when the pane unmounts ---------------------------------------------------
  // Closing a pane is layout-only (Plan 4), so the tab strip must survive it — `detach` drops the
  // server's filesystem watches without touching the persisted tabs.
  useEffect(() => () => { void detachDocuments(documentsId).catch(() => {}); }, [detachDocuments, documentsId]);

  // ---- live reload -------------------------------------------------------------------------------
  useEffect(() => {
    if (!ws) return;
    const off = rpc().on("documents.fileChanged", ({ environmentId, path, hash }) => {
      if (environmentId !== ws.environmentId) return;
      if (!buffersRef.current[path]) return; // a file this pane does not have open
      if (hash === null) { setBuffer(path, (b) => externalChange(b, null, null)); return; }
      /* A file the pane never read has nothing to re-read: its "text" is the empty string and always
         was. Adopting the event's hash directly is what makes the preview LIVE — the frame and the
         image below are keyed on `baseHash`, so an agent rewriting a PDF or a `.docx` in place
         re-renders it. Before this, a binary's hash stayed "" for the life of the tab and the view
         kept showing whatever it first loaded. */
      if (isBinaryKind(path)) { setBuffer(path, (b) => binaryChanged(b, hash)); return; }
      // The event carries only a hash; the text is fetched so a clean buffer can adopt it and a
      // dirty one can show a real diff rather than "something changed".
      void readDocument(documentsId, path)
        .then(({ text, hash: h }: { text: string; hash: string }) => {
          const cur = buffersRef.current[path];
          const file = onDisk(path, rootRef.current);
          if (file && cur && !cur.dirty && h !== cur.baseHash && text !== cur.text) forgetRunsBehindReload(store, file);
          setBuffer(path, (b) => externalChange(b, text, h));
        })
        .catch(() => {});
    });
    return off;
  }, [readDocument, documentsId, ws, setBuffer, store]);

  // ---- persist the tab strip ---------------------------------------------------------------------
  const persistTabs = useCallback((paths: string[], activePath: string | null) => {
    run(async () => { const row = await setDocumentTabs(documentsId, paths, activePath); setWs(row); });
  }, [setDocumentTabs, documentsId, run]);

  /* The home stays up until the file has been read, so what is on screen goes from the home to the file
     and never by way of the file that was open before. */
  const openPath = useCallback(async (path: string) => {
    setPicking(false);
    if (!buffersRef.current[path]) {
      if (isBinaryKind(path)) {
        setBuffers((prev) => ({ ...prev, [path]: opened(path, "", "") }));
      } else {
        try {
          const { text, hash } = await readDocument(documentsId, path);
          setBuffers((prev) => ({ ...prev, [path]: opened(path, text, hash) }));
          setUnshown((prev) => { const { [path]: _was, ...rest } = prev; return rest; });
        } catch (e) {
          setBuffers((prev) => ({ ...prev, [path]: opened(path, "", "") }));
          setUnshown((prev) => ({ ...prev, [path]: unshownReason(path, e) }));
        }
      }
    }
    setHome(false);
    setActive(path);
    const paths = [...new Set([...Object.keys(buffersRef.current), path])];
    persistTabs(paths, path);
  }, [readDocument, documentsId, persistTabs]);

  // ---- open requests (Plan 22) -------------------------------------------------------------------
  // `documents.openPath` ran for this workspace — the user's "open this lecture", or an agent's
  // `docs_open`. The server already put the path on the persisted strip; a MOUNTED pane has to
  // open the tab itself, since it only reads the strip at mount.
  useEffect(() => {
    const off = rpc().on("documents.openRequested", ({ documentsId: id, path }) => {
      if (id !== documentsId) return;
      run(() => openPath(path));
    });
    return off;
  }, [documentsId, openPath, run]);

  // ---- asks from outside the pane: ⌘P's search, a line to show ---------------------------------
  // Taken once the workspace has loaded, and only then: a line in a file the pane has not read yet is
  // a line in nothing, and the strip it would join is not on screen.
  useEffect(() => {
    if (!ask || !ws) return;
    takeDocumentsAsk(ask.seq);
    if ("search" in ask) { setHome(true); setSearchAsk((n) => n + 1); return; }
    const { path, line } = ask;
    run(async () => { await openPath(path); setReveal({ path, line }); });
  }, [ask, ws, takeDocumentsAsk, openPath, run]);

  /** Tabs leave the strip, in one write of it. `front`, when given, is the tab to show next; else the
   *  one showing stays, or the first left if it goes. */
  const dropTabs = useCallback((paths: string[], front?: string) => {
    const going = new Set(paths);
    const drop = <T,>(prev: Record<string, T>) => Object.fromEntries(Object.entries(prev).filter(([p]) => !going.has(p)));
    // Closing the tab is the reader letting its typing go, if any was kept from a switch.
    for (const path of paths) { forgetKeptTyping(documentsId, path); clearPdfMarks(documentsId, path); }
    setKeptGuides((prev) => prev.filter((p) => !going.has(p)));
    setBuffers(drop);
    setUnshown(drop);
    const remaining = Object.keys(buffersRef.current).filter((p) => !going.has(p));
    const nextActive = front ?? (activeRef.current !== null && going.has(activeRef.current) ? (remaining[0] ?? null) : activeRef.current);
    setActive(nextActive);
    persistTabs(remaining, nextActive);
  }, [persistTabs, documentsId]);
  const closeTab = useCallback((path: string) => dropTabs([path]), [dropTabs]);

  // ---- autosave ----------------------------------------------------------------------------------
  /** Write what the reader typed. `recreate` is their Keep mine on a file that was deleted under it;
   *  nothing else puts a deleted file back (`mayWrite`). Answers with the file's new hash once disk
   *  holds what was typed, and null when it does not. */
  const save = useCallback(async (path: string, recreate = false): Promise<string | null> => {
    const b = buffersRef.current[path];
    // A file outside the space is read-only: nothing here writes it, whatever its buffer says. Nor a
    // PDF, a Quick Look render or a video — their buffer is empty — nor a deleted file not asked for.
    if (!b || isOutsideTab(path) || !mayWrite(b, recreate)) return null;
    const res = await writeDocument(documentsId, path, b.text, b.baseHash);
    if (res.ok) setBuffer(path, (cur) => writeLanded(cur, b.text, res.hash));
    else setBuffer(path, (cur) => writeRejected(cur, res.currentText, res.currentHash));
    // Disk holds what was typed: written now, or by the same words landing first (`writeRejected`).
    if (res.ok) return res.hash;
    return res.currentText === b.text ? res.currentHash : null;
  }, [writeDocument, documentsId, setBuffer]);

  /* The tab menu's Close others and Close to the right, from the tab right-clicked, which comes to the
     front if the one in front goes. Unlike one tab's Close, the reader is not looking at most of what
     goes, so none of it takes typing with it: typing waiting on its autosave is written first, by
     `save`'s rule, and its tab goes once the write lands; a tab whose typing nothing may write (a
     conflict, a file deleted under it, a refused write) stays open for the reader's decision. */
  const closeTabs = useCallback((paths: string[], from: string) => {
    const typed = paths.filter((p) => buffersRef.current[p]?.dirty);
    const inFront = activeRef.current !== null && paths.includes(activeRef.current);
    dropTabs(paths.filter((p) => !typed.includes(p)), inFront ? from : undefined);
    for (const path of typed) {
      const text = buffersRef.current[path]!.text;
      void save(path).then((landed) => {
        if (landed && buffersRef.current[path]?.text === text) dropTabs([path]);
      }, () => {});
    }
  }, [dropTabs, save]);

  const buf = active ? buffers[active] : undefined;
  const dirtyKey = buf && canSave(buf) ? `${buf.path}:${buf.text.length}:${buf.text}` : null;
  useEffect(() => {
    if (!active || dirtyKey === null) return;
    const t = setTimeout(() => { void save(active); }, documentKindFor(active) === "latex" ? LATEX_PAUSE_MS : AUTOSAVE_MS);
    return () => clearTimeout(t);
  }, [active, dirtyKey, save]);

  const kind = useMemo(() => {
    if (!buf) return "unsupported" as DocumentKind;
    return refineDocumentKind(documentKindFor(buf.path), buf.text);
  }, [buf]);

  /* A .tex file inside the space gets a PDF side once the server can make one, unless the person chose
     to keep editing it as plain text. Without either it is the plain text it always was. */
  const latexState = useLatexEngineState(kind === "latex");
  const plainLatex = usePlainLatex();
  const toast = useApp((s) => s.toast);
  const latexHere = buf && kind === "latex" && !readsOnly(buf.path) && root !== null && latexState !== null && latexState !== "unsupported";
  const [body, setBody] = useState<HTMLDivElement | null>(null);
  const latexView = useLatexView(body);
  const [latexPdfState, setLatexPdfState] = useState<LatexPdfState | null>(null);
  const [sourceAsk, setSourceAsk] = useState(0);
  const chooseLatexView = (v: LatexView) => {
    if (latexView.view === "pdf" && v !== "pdf") setSourceAsk((n) => n + 1);
    latexView.choose(v);
  };
  const latex = latexHere ? { pdf: !plainLatex, makePdf: plainLatex ? () => setPlainLatex(false) : null, pdfState: latexPdfState, ...latexView, choose: chooseLatexView } : null;
  /* Drawn as source and PDF from the first frame, before the engine has said whether it is there, so
     the editor is not mounted again when it answers. */
  const latexSides = buf && kind === "latex" && !readsOnly(buf.path) && latexState !== "unsupported" && !plainLatex;

  const tabs = Object.keys(buffers);
  const pinned = (ws?.pinnedPaths ?? []).filter((p) => tabs.includes(p));
  const pin = (path: string, on: boolean) => run(async () => {
    const row = await setDocumentTabs(documentsId, tabs, activeRef.current, on ? [...pinned, path] : pinned.filter((p) => p !== path));
    setWs(row);
  });

  const pdfPath = buf && kind === "pdf" && !isOutsideTab(buf.path) ? buf.path : null;
  useEffect(() => {
    if (!pdfPath) return;
    let live = true;
    const slash = pdfPath.lastIndexOf("/");
    listDocumentEntries(documentsId, slash < 0 ? "" : pdfPath.slice(0, slash)).then((entries) => {
      const entry = entries.find((e) => e.path === pdfPath);
      if (live && entry) setPdfSize({ path: pdfPath, bytes: entry.size });
    }, () => {});
    return () => { live = false; };
  }, [pdfPath, buf?.baseHash, documentsId, listDocumentEntries]);
  const pdfMeta = pdfPath && pdfPages?.path === pdfPath && pdfSize?.path === pdfPath
    ? `${pdfPages.pages} ${pdfPages.pages === 1 ? "page" : "pages"} · ${fileSize(pdfSize.bytes)}` : "";

  // ---- create ------------------------------------------------------------------------------------
  // Named AFTERWARDS, not before. The old flow made the first thing you did in a new document a form
  // field for a file that did not exist yet — and the name is the one thing you rarely know at that
  // moment. So the file is created under "Untitled <kind>", opened, and its title left focused and
  // selected in the head bar: type over it, or ignore it and start writing.
  const createNew = useCallback((kind: DocumentKind, ext: string, stem: string) => run(async () => {
    const entries = await listDocumentEntries(documentsId, "").catch(() => [] as DocumentEntry[]);
    const path = freeFileName(stem, ext, entries.filter((e) => !e.isDir).map((e) => e.name));
    await createDocumentFile(documentsId, path, kind, documentStem(path));
    await openPath(path);
    setRenaming(true);
  }), [run, listDocumentEntries, createDocumentFile, documentsId, openPath]);

  /* A file by the whole name someone typed — the code prompt's, or the home's "Create notes.md". Its
     extension already chose the editor, so the kind is read off the name rather than asked again, and
     the name field opens only for a name still called "untitled", which is a name nobody chose. */
  const createNamed = useCallback((name: string) => run(async () => {
    await createDocumentFile(documentsId, name, documentKindFor(name), documentStem(name));
    await openPath(name);
    setRenaming(/^untitled( \d+)?$/i.test(documentStem(name)));
  }), [run, createDocumentFile, documentsId, openPath]);

  const createDocumentFolder = useApp((s) => s.createDocumentFolder);
  const newBoard = useCallback(() => run(async () => {
    if (!root) return;
    const path = await createBoard(item.spaceId, root, {
      list: (dir) => listDocumentEntries(documentsId, dir), createFolder: (p) => createDocumentFolder(documentsId, p),
    });
    await openPath(path);
  }), [run, root, item.spaceId, listDocumentEntries, createDocumentFolder, documentsId, openPath]);

  /** The names already at the top of the folder, lowercased — what a new file's name is checked against. */
  const takenNames = useCallback(async (): Promise<ReadonlySet<string>> => {
    const entries = await listDocumentEntries(documentsId, "").catch(() => [] as DocumentEntry[]);
    return new Set(entries.map((e) => e.name.toLowerCase()));
  }, [listDocumentEntries, documentsId]);
  const rootName = root ? folderName(root) : null;

  // ---- rename ------------------------------------------------------------------------------------
  // The extension is never the user's to type: they edit a NAME, and the kind is already decided.
  // Keeping it out of the field is also what stops a rename from silently changing a document into a
  // spreadsheet by way of a typo.
  const renameActive = useCallback((from: string, stem: string) => run(async () => {
    const dir = from.includes("/") ? from.slice(0, from.lastIndexOf("/") + 1) : "";
    const ext = documentExtension(from);
    const to = `${dir}${stem.trim()}${ext ? `.${ext}` : ""}`;
    if (!stem.trim() || to === from) return;
    const { path } = await renameDocumentFile(documentsId, from, to);
    // The server has already moved the persisted tab; this moves the pane's live buffer to match, so
    // the open editor keeps its text and its baseHash rather than reloading from disk.
    setBuffers((prev) => {
      const b = prev[from];
      if (!b) return prev;
      const { [from]: _gone, ...rest } = prev;
      // A document holding nothing but the title it was made with is still being named: typing over
      // "Untitled document" names the document, so the heading it was made with follows the name.
      const kind = documentKindFor(from);
      const untouched = b.text.trimEnd() === documentTemplate(kind, documentStem(from)).trimEnd();
      return { ...rest, [path]: untouched ? edited({ ...b, path }, documentTemplate(kind, stem.trim())) : { ...b, path } };
    });
    setActive((cur) => (cur === from ? path : cur));
    setHistory((h) => renameStops(h, from, path));
  }), [run, renameDocumentFile, documentsId]);

  // The file on screen still being read is not a reason to show the home in its place (#1058).
  const loadingActive = active !== null && !buf && !!ws?.openPaths.includes(active);
  const showingHome = home || (!buf && !loadingActive);

  /* A file left with typing not yet written is written as it is left for another tab or the home. The
     autosave's timer belonged to the file on screen and went with it, and the text waited in a buffer
     for the file's next turn on screen. Typing only, by `save`'s own rule (`mayWrite`). */
  const saveRef = useRef(save);
  saveRef.current = save;
  const onScreen = showingHome ? null : active;
  const leftBehind = useRef<string | null>(onScreen);
  useEffect(() => {
    const was = leftBehind.current;
    leftBehind.current = onScreen;
    if (was && was !== onScreen) void saveRef.current(was);
  }, [onScreen]);
  /* The pane going — a session or space switch unmounts it — takes its buffers with it, so what the
     reader typed that is not on disk is kept for the run first (kept-typing.ts). A conflict, or a file
     deleted under the typing, waits there for their decision and is never written from here; other
     typing is written as the pane goes, by the same rule as every save, and its copy is forgotten once
     the write lands. A refused write leaves the copy kept, and the pane's return finds the conflict
     against what disk holds. Every open tab passes through here, so a file deleted or rebuilt behind one
     is exactly what this must leave alone. */
  useEffect(() => () => {
    for (const b of Object.values(buffersRef.current)) {
      keepTyping(documentsId, b);
      if (isOutsideTab(b.path) || !mayWrite(b)) continue;
      void writeDocument(documentsId, b.path, b.text, b.baseHash)
        .then((res) => { if (res.ok) forgetKeptTyping(documentsId, b.path, b); }, () => {});
    }
  }, [documentsId, writeDocument]);

  /* A guide stays alive behind the other tabs, so going to the lecture beside it and back is a glance,
     not a reload — and keeps what no snapshot can see, like a course's typed answer or a timer still
     running. The snapshot (guide-state.ts) is still what brings one back after the pane itself goes. */
  const shownGuide = buf && !showingHome && !unshown[buf.path] && kind === "html" && mode === "rich" ? buf.path : null;
  const seen = useRef(0);
  useEffect(() => {
    if (!shownGuide) return;
    guideSeen.current.set(shownGuide, ++seen.current);
    setKeptGuides((prev) => {
      if (prev.includes(shownGuide)) return prev;
      let next = [...prev, shownGuide];
      while (next.length > GUIDES_KEPT) {
        const last = (p: string) => guideSeen.current.get(p) ?? 0;
        const oldest = next.filter((p) => p !== shownGuide).sort((a, b) => last(a) - last(b))[0]!;
        next = next.filter((p) => p !== oldest);
      }
      return next;
    });
  }, [shownGuide]);
  const guides = keptGuides.filter((p) => buffers[p] && !unshown[p]);
  if (shownGuide && !guides.includes(shownGuide)) guides.push(shownGuide);
  /* The file on screen, for the head's Show in Finder and the pane's menu (Reveal in Finder, and a
     PDF's Open in Preview and Share) — which is drawn by the pane's bar, outside this component. */
  const shownPath = buf && !showingHome ? onDisk(buf.path, root) : null;

  /* One history for the pane, as a Finder window has one. Whatever the pane comes to show — a file
     opened from anywhere, another tab, the home or one of its folders — is a stop, recorded here rather
     than at each of the many ways in; Back and Forward set the place they land on as current first, so
     arriving there adds nothing. A file still being read is not yet a place. */
  const reachable = useCallback((stop: Stop) => stop.kind === "home" || stop.path in buffersRef.current, []);
  const place: Stop | null = !ws || loadingActive ? null
    : showingHome ? { kind: "home", folder } : buf ? { kind: "file", path: buf.path } : null;
  const placeKey = place && (place.kind === "home" ? `home:${place.folder}` : `file:${place.path}`);
  const placeRef = useRef(place);
  placeRef.current = place;
  useEffect(() => {
    const here = placeRef.current;
    if (here) setHistory((h) => arrive(h, here, reachable));
  }, [placeKey, reachable]);
  const historyRef = useRef(history);
  historyRef.current = history;
  const walk = useCallback((by: -1 | 1) => {
    const h = historyRef.current;
    const i = stepTarget(h, by, reachable);
    if (i === null) return;
    const stop = h.stops[i]!;
    setHistory({ ...h, at: i });
    setPicking(false);
    setRenaming(false);
    if (stop.kind === "home") { setHome(true); setFolder(stop.folder); return; }
    setHome(false);
    setActive(stop.path);
    persistTabs(Object.keys(buffersRef.current), stop.path);
  }, [persistTabs, reachable]);
  const canBack = stepTarget(history, -1, reachable) !== null;
  const canForward = stepTarget(history, 1, reachable) !== null;
  const openFolder = (path: string) => { setPicking(false); setRenaming(false); setFolder(path); setHome(true); };
  /* ⌘[ and ⌘], as in the Finder, from anywhere in the pane but text: the code editor keeps them for
     indenting and a field for its own, so they never reach the window's "Back in this pane" either. */
  const onKeyDown = (e: ReactKeyboardEvent) => {
    if (e.defaultPrevented || isEditableTarget(e.target)) return;
    const chord = chordFromEvent(e.nativeEvent, window.realm?.platform);
    if (chord !== "mod+[" && chord !== "mod+]") return;
    const by = chord === "mod+[" ? -1 : 1;
    // With nowhere to go the chord is left alone, so the window's own Back and Forward still see it.
    if (stepTarget(historyRef.current, by, reachable) === null) return;
    e.preventDefault();
    walk(by);
  };
  useEffect(() => publishShownFile(item.id, shownPath ? { path: shownPath, kind } : null), [item.id, shownPath, kind]);
  useEffect(() => () => publishShownFile(item.id, null), [item.id]);
  /* The open files are a second row of tabs under the panel's strip, as a page's toolbar sits under
     its tab (the owner, 12-05): the Documents tab names the pane, and this row is what is in it. */
  const strip = (
    <TabStrip
      tabs={tabs} active={showingHome ? null : active} buffers={buffers} home={showingHome}
      onHome={() => openFolder("")}
      onSelect={(p) => { setRenaming(false); setHome(false); setActive(p); persistTabs(tabs, p); }}
      onClose={closeTab} onCloseMany={closeTabs} pinned={pinned} onPin={pin} onDisk={(path) => onDisk(path, root)}
      menu={<NewMenu variant="strip" folder={rootName} onNewKind={createNew} onNewFile={createNamed} onNewBoard={newBoard}
        onOpenExisting={() => setPicking(true)} taken={takenNames} latex={{ spaceId: item.spaceId, documentsId }} />}
      nav={<>
        <button type="button" className="icon-btn" aria-label="Back" title="Back (⌘[)" disabled={!canBack} onClick={() => walk(-1)}>
          <Icon name="chevronLeft" size={16} />
        </button>
        <button type="button" className="icon-btn" aria-label="Forward" title="Forward (⌘])" disabled={!canForward} onClick={() => walk(1)}>
          <Icon name="chevronRight" size={16} />
        </button>
      </>}
    />
  );
  const editor = (shown: "rich" | "source") => buf && (
    <Editor
      buffer={buf} kind={kind} mode={shown} documentsId={documentsId}
      reveal={reveal?.path === buf.path ? reveal : null} headSlot={headSlot} filePath={shownPath} onPages={setPdfPages}
      onShowSource={() => setMode("source")}
      readOnly={readsOnly(buf.path)} root={root}
      onChange={(text) => setBuffer(buf.path, (b) => edited(b, text))}
      onSave={() => { void save(buf.path); }}
    />
  );
  return (
    <div className="documents-pane" tabIndex={-1} onKeyDown={onKeyDown}
      onMouseUp={(e) => { if (e.button === 3 || e.button === 4) { e.preventDefault(); walk(e.button === 3 ? -1 : 1); } }}>
      {/* The picker hangs off the strip rather than off the pane, so "just below the tabs" is a
          layout fact rather than a pixel constant that drifts the moment a tab gets taller. With
          nothing open there is no strip at all: the home's own head carries search and New, and a
          row of one tab would only say "Files" over the page that already is. */}
      <div className="documents-topbar">
        {strip}
        {picking && (
          <FilePicker
            documentsId={documentsId}
            onOpen={(p) => run(() => openPath(p))}
            onDismiss={() => setPicking(false)}
          />
        )}
      </div>

      {buf && !showingHome && kind !== "board" && (
        <DocumentHead
          buffer={buf} kind={unshown[buf.path] ? "unsupported" : kind} mode={mode} onSetMode={setMode}
          renaming={renaming} onRenaming={setRenaming} filePath={shownPath}
          onRename={(stem) => renameActive(buf.path, stem)} onToolsSlot={setHeadSlot} meta={pdfMeta} latex={latex}
          exportItems={kind === "latex" && !latexSides && !readsOnly(buf.path) && shownPath ? latexExportItems({ spaceId: item.spaceId, file: shownPath, save: () => save(buf.path), say: toast }) : []}
          onFolder={(f) => { if (f === "") showLibrarySide(documentsId, sessionId); openFolder(f); }}
        />
      )}

      {/* The page under the two strips. The strips stand on the panes' own ground, as a session does,
          and the page is the canvas whatever the pane slider says. */}
      <div className="documents-body" ref={setBody}>
        {error && <div className="documents-error">{error}</div>}

        {!error && (!ws || (loadingActive && !showingHome)) && <PaneLoader label="Loading documents" />}
        {showingHome && ws && (
          <DocumentsHome spaceId={item.spaceId} documentsId={documentsId} root={root} sessionId={sessionId} searchAsk={searchAsk}
            folder={folder} onFolder={openFolder}
            onOpen={(p) => run(() => openPath(p))} onNewKind={createNew} onNewFile={createNamed} onNewBoard={newBoard}
            onBrowse={() => setPicking(true)} taken={takenNames} />
        )}

        {buf && !showingHome && (
          <>
            {buf.conflict && (
              <ConflictBar
                onKeepMine={() => { setBuffer(buf.path, keepMine); void save(buf.path); }}
                onTakeTheirs={() => setBuffer(buf.path, takeTheirs)}
              />
            )}
            {buf.missing && !buf.conflict && (
              // `alert`, not `status`: the head bar already carries the save state as this pane's one
              // polite status, and a file vanishing under an open editor is not a polite update. A file
              // nobody typed into stays deleted; one with typing in it is the reader's to put back, as a
              // conflict is theirs to settle — the pane never does either on its own.
              <div className="documents-bar warn" role="alert">
                <Icon name="alert" size={12} />
                {canRecreate(buf) && !isOutsideTab(buf.path) ? (
                  <>
                    <span>This file was deleted on disk while you were editing.</span>
                    <button type="button" className="btn-quiet" onClick={() => { void save(buf.path, true); }}>Keep mine</button>
                  </>
                ) : <span>This file was deleted on disk.</span>}
              </div>
            )}
            {unshown[buf.path] ? <Unshown path={buf.path} reason={unshown[buf.path]!} /> : kind === "board" ? (
              onDisk(buf.path, root) && <BoardView key={buf.path} spaceId={item.spaceId} documentsId={documentsId} board={onDisk(buf.path, root)!} path={buf.path} />
            ) : shownGuide ? null : latexSides && root ? (
              <div className="documents-editor" data-kind={kind}>
                <div className="documents-surface">
                  <LatexPdf spaceId={item.spaceId} documentsId={documentsId} sessionId={sessionId}
                    project={`${root.replace(/\/$/, "")}/${buf.path}`.replace(/\/[^/]*$/, "")} main={baseName(buf.path)}
                    version={buf.baseHash} text={buf.text} typed={buf.dirty} headSlot={headSlot} foldExport={!latexView.views.includes("both")} save={() => save(buf.path)}
                    onPlainText={() => setPlainLatex(true)} onState={setLatexPdfState}
                    onGoTo={(abs, line) => {
                      const top = `${root.replace(/\/$/, "")}/`;
                      if (!abs.startsWith(top)) return;
                      const path = abs.slice(top.length);
                      run(async () => { await openPath(path); setReveal({ path, line }); });
                    }}
                    onShowPdf={() => chooseLatexView(latexView.views.includes("both") ? "both" : "pdf")}
                    source={editor("source")} view={latexView.view} sourceAsk={sourceAsk} />
                </div>
              </div>
            ) : editor(mode)}
          </>
        )}

        {/* The guides, in a layer of their own rather than in the editor: the editor is not drawn while
            the home is up, and a frame that went with it would reload. The one shown takes the editor's
            place; the rest stay laid out, out of sight and out of the keyboard's way. Each frame reloads
            on its DISK hash: while the user edits the source, the preview keeps showing the last saved
            version, and the autosave tick (or an agent's write) refreshes it. */}
        {guides.length > 0 && (
          <div className="documents-guides" data-shown={shownGuide ? true : undefined}>
            {guides.map((p) => (
              <div key={p} className="documents-guide" data-shown={p === shownGuide || undefined}
                inert={p !== shownGuide || undefined} aria-hidden={p !== shownGuide || undefined}>
                <PreviewFrame documentsId={documentsId} path={p} version={buffers[p]?.baseHash ?? null}
                  scrollKey={`doc:${documentsId}:preview:${p}`} />
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}

/**
 * The open files, after the home's own tab — the way back to this session's files, the Library and
 * the search once something is open — and before New. The home's tab is a glyph in every state, never a
 * word: it is the pane's own page, always first, and a word there would be read as a file called that.
 * Chosen, it takes the same flat fill as a chosen file.
 *
 * The home and the pinned files stand before a hairline, outside the scroller, so they stay put while
 * the rest scroll; New stays put at the end. The files share the row evenly down to the tabs' minimum,
 * past which they scroll and Show all tabs lists them, as the panel's own strip does. A pinned file
 * keeps its mark and the start of its name, because a strip of Markdown files would be a row of one
 * mark. A right-click is the file's menu: Pin or Unpin, the three closes, Show in Finder and Copy path.
 * No Duplicate: one file is open once.
 */
function TabStrip({ tabs, active, buffers, home, onHome, onSelect, onClose, onCloseMany, pinned, onPin, onDisk, menu, nav }: {
  tabs: string[]; active: string | null; buffers: Record<string, Buffer>;
  home: boolean; onHome: () => void;
  onSelect: (p: string) => void; onClose: (p: string) => void; onCloseMany: (paths: string[], from: string) => void;
  pinned: string[]; onPin: (p: string, pinned: boolean) => void;
  /** The file's absolute path, for Show in Finder and Copy path; null until the space's folder is known. */
  onDisk: (p: string) => string | null;
  menu: ReactNode;
  /** Back and Forward, at the row's start as the Finder has them at its toolbar's. */
  nav: ReactNode;
}) {
  const strip = useRef<HTMLDivElement>(null);
  useDissolve(strip, "x");
  const bringStrip = useActiveTabInView(strip, active, ".documents-tab[data-active]");
  useWheelScrollsSideways(strip);
  const [menuAt, setMenuAt] = useState<{ path: string; x: number; y: number } | null>(null);
  const press = useTabPress();
  // The pinned files as the panel's own strip's pins (PaneTabs): their share of the row, then they scroll.
  const row = useRef<HTMLDivElement>(null);
  const pinGroup = useRef<HTMLDivElement>(null);
  const pinsCrowd = usePinsCrowd(row, pinned.length);
  useDissolve(pinGroup, "x");
  const bringPins = useActiveTabInView(pinGroup, active, ".documents-tab[data-active]");
  useWheelScrollsSideways(pinGroup, pinned.length > 0);
  const loose = tabs.filter((p) => !pinned.includes(p));
  const shown = [...pinned, ...loose];
  // Past their minimum width the files scroll, and Show all tabs comes in after New. The file showing
  // stays in view as the row starts to run over and once a resize settles.
  const overflowing = useStripOverflows([pinGroup, strip], `${pinned.join()}|${loose.join()}`, pinned.length > 0, () => { bringStrip(); bringPins(); });
  /* A code file is told apart by its extension — greet.ts and greet.tsx are two files, and the
     extension is what chose the editor — so its tab keeps it. A document's is its name. */
  const nameOf = (path: string) => documentKindFor(path) === "code" || isNotebookPath(path) ? baseName(path) : documentStem(path);
  const tab = (path: string, pin: boolean) => {
    const b = buffers[path];
    return (
      <div key={path} className="documents-tab" role="tab" data-path={path} aria-selected={path === active}
        data-active={path === active || undefined} data-pinned={pin || undefined}
        onPointerDown={press.down}
        onContextMenu={(e) => { e.preventDefault(); press.menuOpened(); setMenuAt({ path, x: e.clientX, y: e.clientY }); }}>
        <button className="documents-tab-label" onClick={() => { press.take(); onSelect(path); }} title={path}>
          <FileMark path={path} size={14} />
          <span>{nameOf(path)}</span>
          {/* One dot for "not yet on disk", so the tab strip answers "is my work saved?" at a
              glance. A conflicted tab is marked differently — it needs a decision, not a wait — and
              so is one whose file was deleted under the reader's typing, which nothing will save. */}
          {b?.conflict || (b && canRecreate(b)) ? <span className="documents-dot conflict" aria-label="Needs attention" />
            : b?.dirty && !isOutsideTab(path) ? <span className="documents-dot" aria-label="Unsaved" /> : null}
        </button>
        <button className="documents-tab-close icon-btn" aria-label={`Close ${baseName(path)}`}
          onClick={() => onClose(path)}><Icon name="close" size={12} /></button>
      </div>
    );
  };
  const menuItems = (path: string): MenuItem[] => {
    const isPinned = pinned.includes(path);
    const abs = onDisk(path);
    const others = tabsToClose(shown, path, "others", (p) => pinned.includes(p));
    const right = tabsToClose(shown, path, "right", (p) => pinned.includes(p));
    return [
      isPinned
        ? { label: "Unpin", icon: <Icon name="unpin" size={14} />, onSelect: () => onPin(path, false) }
        : { label: "Pin", icon: <Icon name="pin" size={14} />, onSelect: () => onPin(path, true) },
      { kind: "separator" },
      // The panel's own strip's order (PaneTabs): the closes of many, then this one's.
      ...(others.length > 0 ? [{ label: "Close others", icon: <Icon name="close" size={14} />, onSelect: () => onCloseMany(others, path) }] : []),
      ...(right.length > 0 ? [{ label: "Close to the right", icon: <Icon name="close" size={14} />, onSelect: () => onCloseMany(right, path) }] : []),
      { label: "Close", icon: <Icon name="close" size={14} />, onSelect: () => onClose(path) },
      ...(abs ? [
        { kind: "separator" } as MenuItem,
        ...(canReveal() ? [{ label: showInLabel(), ...fileManagerRowIcon(), onSelect: () => revealFile(abs) }] : []),
        { label: "Copy path", icon: <Icon name="copy" size={14} />, onSelect: () => { void navigator.clipboard?.writeText?.(abs); } },
      ] : []),
    ];
  };
  return (
    <div className="documents-tabs" ref={row} data-pins-crowd={pinsCrowd || undefined}>
      <div className="documents-nav">{nav}</div>
      <div className="documents-tabs-anchored" role="tablist" aria-label="Library and pinned documents">
        {/* The Library: the book alone, whether it or a file is in front. */}
        <div className="documents-tab documents-home-tab" role="tab" aria-selected={home} data-active={home || undefined}>
          <button className="documents-tab-label" onClick={onHome} aria-label="Files" title="This session's files, the Library and search (⌘P)">
            <Icon name="libraryBook" size={16} />
          </button>
        </div>
        {pinned.length > 0 && <div className="documents-tabs-pinned" ref={pinGroup}>{pinned.map((p) => tab(p, true))}</div>}
      </div>
      <span className="documents-tabs-divider" aria-hidden="true" />
      <div className="documents-tabs-scroll" ref={strip} role="tablist" aria-label="Open documents">
        {loose.map((p) => tab(p, false))}
      </div>
      {menu}
      <ShowAllTabs shown={overflowing} activeId={home ? null : active}
        labelOf={(path) => [...row.current?.querySelectorAll<HTMLElement>(".documents-tab") ?? []].find((el) => path === null ? el.matches(".documents-home-tab") : el.dataset.path === path)?.querySelector<HTMLElement>(".documents-tab-label") ?? null}
        tabs={shown.map((p) => ({ id: p, title: nameOf(p), icon: <FileMark path={p} size={14} />, closeLabel: `Close ${baseName(p)}` }))}
        onShow={onSelect} onClose={onClose} />
      {menuAt && tabs.includes(menuAt.path) && (
        <Menu at={{ x: menuAt.x, y: menuAt.y }} label={`Tab ${baseName(menuAt.path)}`} returnFocusRef={press.menuBack} onClose={() => setMenuAt(null)} items={menuItems(menuAt.path)} />
      )}
    </div>
  );
}

/**
 * The document's own bar: its NAME, editable in place, plus the view toggle and whether it is saved.
 *
 * This replaces a toolbar that said "doc" and a status strip that repeated the full path and the kind
 * a third time. What a person actually wants from a document's chrome is the name (and the ability to
 * change it) and the answer to "is my work safe" — so that is what is here, and nothing else.
 */
function DocumentHead({ buffer, kind, mode, onSetMode, renaming, onRenaming, onRename, onToolsSlot, filePath, meta, onFolder, latex, exportItems }: {
  buffer: Buffer; kind: DocumentKind; mode: "rich" | "source"; onSetMode: (m: "rich" | "source") => void;
  renaming: boolean; onRenaming: (v: boolean) => void; onRename: (stem: string) => void;
  onToolsSlot: (el: HTMLElement | null) => void;
  /** A PDF's "12 pages · 2.4 MB", shown where a document says Saved; empty until both are known. */
  meta: string;
  /** The file on disk, absolute, for Show in Finder; null until the space's folder has loaded. */
  filePath: string | null;
  /** Open one of the file's folders in the home. */
  onFolder: (folder: string) => void;
  /** A .tex file's PDF side: shown with the Source, Both and PDF switch, or turned down for plain
   *  text with the way back in More. Null where there is no PDF to make. */
  latex: { pdf: boolean; makePdf: (() => void) | null; pdfState: LatexPdfState | null; view: LatexView; views: readonly LatexView[]; choose: (v: LatexView) => void } | null;
  /** A .tex with no PDF side (kept as plain text): its export rows, for More. */
  exportItems: MenuItem[];
}) {
  const structured = structuredViewFor(kind);
  /* Realm never writes a PDF, and outside the space nothing is saved, so "Saved" beside either would
     claim a write nobody did. It still says when the file is gone or needs a decision. */
  const readOnly = readsOnly(buffer.path);
  const outside = isOutsideTab(buffer.path);
  const tooLong = tooLongToType(buffer, kind);
  const state = buffer.missing ? "missing" : readOnly || tooLong ? "read-only" : buffer.conflict ? "conflict" : buffer.dirty ? "dirty" : "clean";
  // With Run buttons on the page it is the cells that are read-only, not what the cell runs do.
  const runsCells = useShowsRunButtons(kind === "notebook" && mode === "rich" ? filePath : null);
  const pdfState = latex?.pdf ? latex.pdfState : null;
  /* A failed compile says only that, since the PDF beside the source is older than the file. A pane too
     narrow for Both has no room for "Saved" or whose edit it was as well: a PDF that is up to date was made
     from the saved file, and the agent's lines and their Undo say theirs below. */
  const narrow = !latex?.views.includes("both");
  const pdfAlone = pdfState === "failed" || narrow;
  const byAgent = useEditedByAgent(latex?.pdf && !narrow ? filePath : null);
  const saved = !pdfState ? "Saved" : byAgent ? `Edited by the agent · ${LATEX_PDF_LABELS[pdfState]}` : pdfAlone ? LATEX_PDF_LABELS[pdfState] : `Saved · ${LATEX_PDF_LABELS[pdfState]}`;
  const stateLabel = { conflict: "Needs a decision", missing: "Deleted on disk", dirty: "Saving…", clean: kind === "pdf" ? meta : kind === "video" ? "" : saved, "read-only": runsCells ? "Cells are read-only" : "Read-only" }[state];
  return (
    <div className="documents-head">
      <Icon name={iconFor(buffer.path)} size={14} className="documents-head-glyph" />
      {!outside && <FolderCrumb className="documents-crumb library-items" label="Path" folder={buffer.path.split("/").slice(0, -1).join("/")} here={false} folded={!!latex?.pdf && narrow} onFolder={onFolder} />}
      {readOnly
        ? <span className="documents-name" title={buffer.path}>
            {documentStem(buffer.path)}
            {(kind === "code" || kind === "notebook") && documentExtension(buffer.path) && <span className="documents-name-ext">.{documentExtension(buffer.path)}</span>}
          </span>
        : renaming
        // Keyed by PATH. The field seeds its value once, on mount, and the active document can change
        // underneath an open field — creating a second document does exactly that. Unkeyed, the field
        // kept the previous document's name, and the next blur committed it onto the new one: a
        // spreadsheet created straight after a document was silently renamed to the document's name.
        ? <DocumentNameInput key={buffer.path} stem={documentStem(buffer.path)}
            onCommit={(s) => { onRename(s); onRenaming(false); }}
            onCancel={() => onRenaming(false)} />
        : <button type="button" className="documents-name" title={`${buffer.path} — click to rename`}
            onClick={() => onRenaming(true)}>
            {documentStem(buffer.path)}
            {/* Shown, never edited: the rename field takes the name, and the extension stays the file's. */}
            {(kind === "code" || kind === "notebook") && documentExtension(buffer.path) && <span className="documents-name-ext">.{documentExtension(buffer.path)}</span>}
          </button>}
      <span className="documents-state t-xs muted" data-state={state} data-pdf={latex?.pdf || undefined} role="status"
        title={tooLong ? `The pane edits a page's source up to ${megabytes(DOCUMENT_MAX_BYTES)}. Open this one in another editor to change it.`
          : state === "clean" && pdfState === "failed" ? "The PDF shown is the last one that worked." : undefined}>
        {state === "read-only" && <Icon name="padlock" size={12} />}{stateLabel}
      </span>
      {/* Where an outside file lives: the unbounded part of the row, so it yields first. The way to
          it is the bar's own Show in Finder. */}
      {outside && (
        <span className="documents-where" title={`Outside this space, so this pane reads it and never writes it.\n${buffer.path}`}>
          {tildePath(buffer.path.slice(0, buffer.path.lastIndexOf("/")) || "/")}
        </span>
      )}
      {/* Last in the row, after the view's own controls: leaving the pane for the file's folder, then the rest. */}
      <span className="documents-end">
        {/* A PDF's pages toggle and search sit here; its page and zoom float over the pages (PdfView.tsx portals both).
            A .tex's Export sits here in every view, beside the PDF's tools when the PDF shows. */}
        {(structured === "pdf" || latex?.pdf) && <span className="documents-head-tools" ref={onToolsSlot} />}
        {latex?.pdf && (
          <>
            <span className="documents-modes" role="group" aria-label="View">
              {latex.views.map((v) => (
                <button key={v} type="button" aria-pressed={latex.view === v} onClick={() => latex.choose(v)}>{LATEX_VIEW_LABELS[v]}</button>
              ))}
            </span>
            <span className="documents-vr" />
            <LatexFilesToggle />
          </>
        )}
        {structured && structured !== "pdf" && structured !== "render" && (
          <>
            <span className="documents-modes" role="group" aria-label="Editor mode">
              <button type="button" aria-pressed={mode === "rich"} onClick={() => onSetMode("rich")}>{structuredLabel(structured)}</button>
              <button type="button" aria-pressed={mode === "source"} onClick={() => onSetMode("source")}>Source</button>
            </span>
            <span className="documents-vr" />
          </>
        )}
        {/* A narrow paper's head keeps this in More alone, so the PDF's state fits beside the pages toggle. */}
        {filePath && canReveal() && !(latex?.pdf && narrow) && (
          <button type="button" className="icon-btn documents-reveal" aria-label={`Show ${baseName(buffer.path)} in ${capabilities().fileManager}`}
            title={showInLabel()} onClick={() => revealPath(filePath)}>
            <FileManagerMark />
          </button>
        )}
        <DocumentMore kind={kind} filePath={filePath} readOnly={readOnly} onRename={() => onRenaming(true)} onMakePdf={latex?.makePdf ?? null} exportItems={exportItems} />
      </span>
    </div>
  );
}

/** The bar's More: the actions the pane already has for this file, in one place. Get info, Reveal,
 *  Open with the default app, Copy path, a PDF's Preview and Share, Rename (inside the space only),
 *  Save as PDF, and for a PDF whether its page map is out. */
function DocumentMore({ kind, filePath, readOnly, onRename, onMakePdf, exportItems }: {
  kind: DocumentKind; filePath: string | null; readOnly: boolean; onRename: () => void; exportItems: MenuItem[];
  /** A .tex file kept as plain text: the way back to its PDF. */
  onMakePdf: (() => void) | null;
}) {
  const anchor = useRef<HTMLButtonElement>(null);
  const [open, setOpen] = useState(false);
  const [info, setInfo] = useState(false);
  const mapOn = usePdfMapOn();
  const foldedExport = useFoldedExport(filePath);
  const items: MenuItem[] = [
    ...(foldedExport ? [{ label: foldedExport.busy ?? "Export…", disabled: foldedExport.busy !== null, onSelect: () => { if (anchor.current) foldedExport.open(anchor.current); } }] : []),
    ...(onMakePdf ? [{ label: "Make the PDF", onSelect: onMakePdf }] : []),
    ...(filePath ? [getInfoItem(() => setInfo(true))] : []),
    ...(!readOnly ? [{ label: "Rename", onSelect: onRename }] : []),
    ...(filePath && canReveal() ? [{ label: showInLabel(), ...fileManagerRowIcon(), onSelect: () => revealPath(filePath) }] : []),
    ...(filePath ? [{ label: "Open with the default app", onSelect: () => { void window.realm?.openAttachment?.(filePath); } }] : []),
    ...(filePath && kind === "pdf" && canOpenInPreview() ? [{ label: "Open in Preview", onSelect: () => openInPreview(filePath) }] : []),
    ...(filePath ? [{ label: "Copy path", onSelect: () => { void navigator.clipboard.writeText(filePath); } }] : []),
    ...(filePath && kind !== "pdf" ? downloadPdfItems(filePath) : []),
    ...exportItems,
    ...(kind === "pdf" ? [{ kind: "separator" } as const, { label: "Page map", checked: mapOn, onSelect: () => setPdfMapOn(!mapOn) }] : []),
  ];
  if (items.length === 0) return null;
  return (
    <>
      <button ref={anchor} type="button" className="icon-btn documents-more" aria-label="More" aria-haspopup="menu" aria-expanded={open || info} title="More"
        onClick={() => { setInfo(false); setOpen(true); }}><Icon name="more" size={16} /></button>
      {open && <Menu anchorRef={anchor} align="right" label="More" items={items} onClose={() => setOpen(false)} />}
      {info && filePath && <FileInfo key={filePath} path={filePath} anchorRef={anchor} onClose={() => setInfo(false)} />}
    </>
  );
}

/** Commits on Enter or blur, abandons on Escape — the same contract as the sidebar's RenameInput,
 *  which this cannot reuse because a document is a FILE, not an Item with a title column. */
function DocumentNameInput({ stem, onCommit, onCancel }: { stem: string; onCommit: (s: string) => void; onCancel: () => void }) {
  const [value, setValue] = useState(stem);
  return (
    <input className="documents-name-input" aria-label="Document name" autoFocus value={value}
      // Selected on focus, because a new document arrives here already called "Untitled document":
      // the useful first keystroke replaces that, it does not append to it.
      onFocus={(e) => e.currentTarget.select()}
      onChange={(e) => setValue(e.target.value)}
      onBlur={() => onCommit(value)}
      // preventDefault marks Escape consumed so the global binding (interrupt) never sees it.
      onKeyDown={(e) => {
        if (e.key === "Enter") { e.preventDefault(); onCommit(value); }
        if (e.key === "Escape") { e.preventDefault(); onCancel(); }
      }} />
  );
}

/** A file outside the space: nothing here writes it. */
const readsOnly = (path: string): boolean => isOutsideTab(path);

/** An HTML page past the ceiling the plain source view is typed into. Its source is shown and not
 *  typed into, because a textarea holding 10 MB took about 3 s to answer each keystroke. */
const tooLongToType = (b: Buffer, kind: DocumentKind): boolean => kind === "html" && b.text.length > DOCUMENT_MAX_BYTES;

/** Which kinds have a view other than their source, and what that view is. A PDF is the odd one: it
 *  has no text to show, so it is preview-only and gets no toggle.
 *
 *  `preview` is the GUIDE preview (an html file rendered as itself); `render` is a Quick Look
 *  picture of a file Realm has no editor for. Two different surfaces with one English word between
 *  them, so the names are kept apart here rather than in each reader's head. */
type StructuredView = "rich" | "grid" | "preview" | "pdf" | "render" | "notebook";
function structuredViewFor(kind: DocumentKind): StructuredView | null {
  return kind === "doc" || kind === "slides" ? "rich"
    : kind === "sheet" ? "grid" : kind === "html" ? "preview"
    : kind === "pdf" ? "pdf" : kind === "preview" ? "render" : kind === "notebook" ? "notebook" : null;
}
const LATEX_VIEW_LABELS: Record<LatexView, string> = { source: "Source", both: "Both", pdf: "PDF" };
const LATEX_PDF_LABELS: Record<LatexPdfState, string> = { updating: "Updating the PDF…", ok: "PDF up to date", failed: "Showing the last good PDF" };
const structuredLabel = (v: StructuredView): string =>
  v === "grid" ? "Grid" : v === "preview" ? "Preview" : v === "pdf" ? "PDF" : v === "render" ? "Preview" : v === "notebook" ? "Notebook" : "Rich";

/** A file the pane was asked for and cannot show — too large, not text, gone — said where it was
 *  asked for, with the ways out the Finder still has. */
function Unshown({ path, reason }: { path: string; reason: { says: string; gone: boolean } }) {
  return (
    <EmptyState icon="documents" role="status" actions={!reason.gone && <>
      <button type="button" className="btn" onClick={() => revealPath(path)}><FileManagerMark fallback={null} />{showInLabel()}</button>
      <button type="button" className="btn" onClick={() => { void window.realm?.openAttachment?.(path); }}>Open with the default app</button>
    </>}>
      {reason.says}
    </EmptyState>
  );
}

function ConflictBar({ onKeepMine, onTakeTheirs }: { onKeepMine: () => void; onTakeTheirs: () => void }) {
  return (
    <div className="documents-bar conflict" role="alert">
      <Icon name="alert" size={12} />
      <span>This file changed on disk while you were editing.</span>
      <button type="button" className="btn-quiet" onClick={onKeepMine}>Keep mine</button>
      <button type="button" className="btn-quiet" onClick={onTakeTheirs}>Take theirs</button>
    </div>
  );
}

/**
 * Where a Markdown file outside the space draws its relative pictures from: the preview listener's
 * address for this workspace, which serves a picture only from the folder of a file open on its tab
 * strip (#1621). Undefined while it is asked for — the editor reads it once, as it mounts — and null
 * for a file inside the space, or when there is no listener to ask.
 */
function useOutsidePictures(documentsId: string, wanted: boolean): string | null | undefined {
  const previewInfo = useApp((s) => s.previewInfo);
  const [base, setBase] = useState<string | null | undefined>(undefined);
  useEffect(() => {
    if (!wanted) return;
    let live = true;
    previewInfo().then(
      (i) => { if (live) setBase(`http://127.0.0.1:${i.port}/p/${i.token}/${encodeURIComponent(documentsId)}/`); },
      () => { if (live) setBase(null); },
    );
    return () => { live = false; };
  }, [previewInfo, documentsId, wanted]);
  return wanted ? base : null;
}

/**
 * The editor host. W2 adds the rich Markdown editor for `doc` and `slides`; the source view remains for
 * every kind and is the only view for `sheet` and `latex` until W3 and W5 replace it.
 */
function Editor({ buffer, kind, mode, documentsId, reveal, headSlot, filePath, onPages, onShowSource, readOnly, root, onChange, onSave }: {
  buffer: Buffer; kind: DocumentKind; mode: "rich" | "source"; documentsId: string;
  /** A notebook that does not parse asks for its source view. */
  onShowSource: () => void;
  /** Where a PDF's controls go, and the file on disk for its Open in Preview. */
  headSlot: HTMLElement | null; filePath: string | null;
  /** Told the open PDF's page count. */
  onPages: (v: { path: string; pages: number } | null) => void;
  /** A file outside the space: drawn by the same editor, which takes no edits. */
  readOnly: boolean;
  /** The space's folder, which a document's relative pictures are drawn from. */
  root: string | null;
  /** A line asked for from outside the pane. The code editor goes to it; the rich views have no lines
   *  to go to, and open where the reader left off. */
  reveal: { line: number } | null;
  onChange: (text: string) => void; onSave: () => void;
}) {
  // The toggle itself lives in the head bar beside the name — the editor only has to know which view
  // it is drawing. A PDF has no source to show, so it is the viewer regardless of the mode (Plan 22).
  const structured = structuredViewFor(kind);
  /* Where the reader was in this file, kept across the unmount a space switch causes
     (scroll-memory.ts). Per VIEW as well as per file: the rich column and the source text are two
     different heights of the same document, and an offset taken in one is meaningless in the other. */
  const sourceScroll = useScrollMemory(`doc:${documentsId}:source:${buffer.path}`);
  const blinkCaret = useApp((s) => s.caret.animation !== "solid");
  // A PDF and a Quick Look render have no text at all, so neither has a source view to toggle to.
  const showStructured = structured !== null && (mode === "rich" || structured === "pdf" || structured === "render");
  const sourceReadOnly = readOnly || tooLongToType(buffer, kind);
  const outside = useOutsidePictures(documentsId, showStructured && structured === "rich" && isOutsideTab(buffer.path));
  // Whichever view is up, a notebook's finished runs go into its text and out to disk.
  useSaveRuns(kind === "notebook" && !readOnly ? filePath : null, buffer, onChange);
  return (
    <div className="documents-editor" data-kind={kind}>
      <div className="documents-surface">
        {kind === "video" ? (
          filePath ? <VideoView key={filePath} path={filePath} version={buffer.baseHash} /> : null
        ) : showStructured && structured === "render" && isPictureFile(buffer.path) ? (
          // A picture gets the window viewer's stage, whichever list opened it (design.md: one viewer).
          filePath ? <PaneStage key={filePath} path={filePath} version={buffer.baseHash} /> : null
        ) : showStructured && structured === "render" ? (
          <QuickLookView key={buffer.path} documentsId={documentsId} path={buffer.path} version={buffer.baseHash}
            scrollKey={`doc:${documentsId}:render:${buffer.path}`} />
        ) : showStructured && structured === "pdf" ? (
          // Read again on the DISK hash, as the guide's frame is: an agent's rewrite lands on the page
          // the reader was on.
          <Suspense fallback={<PaneLoader label="Loading preview" />}>
            <PdfView key={buffer.path} documentsId={documentsId} path={buffer.path} version={buffer.baseHash}
              scrollKey={`doc:${documentsId}:pdf:${buffer.path}`} head={headSlot} filePath={filePath} onPages={(pages) => onPages({ path: buffer.path, pages })} />
          </Suspense>
        ) : showStructured && structured === "notebook" ? (
          // The page of cells, drawn from the buffer, and re-drawn when the disk's text replaces it (an
          // agent re-ran the notebook). Its cells' code edits in place.
          <NotebookView key={buffer.path} text={buffer.text} path={filePath} onShowSource={onShowSource}
            onChange={readOnly ? undefined : onChange} scrollKey={`doc:${documentsId}:notebook:${buffer.path}`} />
        ) : showStructured && structured === "preview" ? (
          // Drawn by the pane's guide layer instead (DocumentsPane), so the frame outlives this editor.
          null
        ) : showStructured ? (
          <Suspense fallback={<PaneLoader label="Loading editor" />}>
            {/* Keyed by path so switching documents remounts the editor rather than diffing one
                document's editor state onto another's. */}
            {structured === "grid"
              ? <SheetEditor key={buffer.path} path={buffer.path} text={buffer.text} onChange={onChange}
                  scrollKey={`doc:${documentsId}:grid:${buffer.path}`} />
              : outside === undefined ? <PaneLoader label="Loading editor" />
              : <RichTextEditor key={buffer.path} text={buffer.text} onChange={onChange} readOnly={readOnly}
                  root={root} path={buffer.path} outside={outside}
                  scrollKey={`doc:${documentsId}:rich:${buffer.path}`} />}
          </Suspense>
        ) : kind === "code" || kind === "notebook" || kind === "latex" ? (
          <Suspense fallback={<PaneLoader label="Loading editor" />}>
            {/* Keyed by path for the same reason the rich editor is: a new file gets a new editor
                rather than one document's undo history diffed onto another's. */}
            <CodeEditor key={buffer.path} path={buffer.path} text={buffer.text}
              onChange={onChange} onSave={onSave} blinkCaret={blinkCaret} reveal={reveal}
              // A notebook's JSON is read here, and written a cell at a time from its page.
              readOnly={readOnly || kind === "notebook"}
              scrollKey={`doc:${documentsId}:code:${buffer.path}`} />
          </Suspense>
        ) : (
          // Prose wraps and source does not, as in the code editor: a row of a CSV or a line of HTML
          // folded onto three lines is no longer a row or a line, so those scroll sideways instead.
          <textarea className="documents-source" ref={sourceScroll} value={buffer.text} spellCheck={false} readOnly={sourceReadOnly}
            wrap={PROSE_KINDS.has(kind) ? "soft" : "off"}
            aria-label={`${sourceReadOnly ? "Read" : "Edit"} ${baseName(buffer.path)}`} onChange={(e) => onChange(e.target.value)} />
        )}
      </div>
    </div>
  );
}

/** Open an existing file. A flat directory browser, not a tree: the pane opens documents, it is not a
 *  file manager. Creating one is no longer this panel's job — that moved to New, which is why the
 *  disabled-buttons-behind-a-name-field row is gone. */
function FilePicker({ documentsId, onOpen, onDismiss }: {
  documentsId: string;
  onOpen: (path: string) => void;
  onDismiss: () => void;
}) {
  const listDocumentEntries = useApp((s) => s.listDocumentEntries);
  const list = useRef<HTMLUListElement>(null);
  useDissolve(list);
  const [dir, setDir] = useState("");
  const [entries, setEntries] = useState<DocumentEntry[]>([]);

  useEffect(() => {
    let cancelled = false;
    void listDocumentEntries(documentsId, dir)
      .then((e: DocumentEntry[]) => { if (!cancelled) setEntries(e); })
      .catch(() => { if (!cancelled) setEntries([]); });
    return () => { cancelled = true; };
  }, [listDocumentEntries, documentsId, dir]);

  const parent = dir ? dir.split("/").slice(0, -1).join("/") : null;
  return (
    <div className="documents-picker">
      <div className="documents-picker-head">
        <span className="t-xs muted">{dir || "/"}</span>
        <button type="button" className="icon-btn" aria-label="Close picker" onClick={onDismiss}><Icon name="close" size={12} /></button>
      </div>

      <ul className="documents-picker-list" ref={list}>
        {parent !== null && (
          <li><button onClick={() => setDir(parent)}>../</button></li>
        )}
        {entries.map((e) => (
          <li key={e.path}>
            <button
              // An unsupported file is listed but not openable — the picker tells the truth about
              // what is there rather than hiding it and leaving the user wondering.
              disabled={!e.isDir && documentKindFor(e.path) === "unsupported"}
              onClick={() => (e.isDir ? setDir(e.path) : onOpen(e.path))}>
              <FileMark path={e.path} folder={e.isDir} size={12} />
              {e.name}{e.isDir ? "/" : ""}
            </button>
          </li>
        ))}
      </ul>
    </div>
  );
}
