import { Icon } from "@realm/ui";
import { useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent, type RefObject } from "react";
import { documentKindFor, extOf, freeFileName, type DocumentKind } from "@realm/contracts";
import { Menu, type MenuItem } from "../../components/Menu";
import { useDissolve } from "../../components/ScrollFades";
import { ListRow } from "../../components/ListRow";
import { Popover, usePopover } from "../../components/Popover";
import { CODE_FILE_LANGUAGES, planNewFile, withExtension } from "./home-model";
import { NewLatexDialog } from "./latex/NewLatexDialog";

/**
 * What New offers. `menu` and `stem` are written out rather than derived from one another, because
 * the one case where a rule would have been tidy — lowercasing the menu word to build the stem — is
 * the case that gets it wrong: "LaTeX" is not "latex".
 */
export const NEW_KINDS: { kind: DocumentKind; menu: string; detail: string; stem: string; ext: string }[] = [
  { kind: "doc", menu: "Document", detail: "Markdown, written as rich text", stem: "Untitled document", ext: "md" },
  { kind: "sheet", menu: "Spreadsheet", detail: "A CSV in a grid, with formulas", stem: "Untitled spreadsheet", ext: "csv" },
  { kind: "slides", menu: "Presentation", detail: "Slides, written in Markdown", stem: "Untitled presentation", ext: "slides.md" },
  { kind: "latex", menu: "LaTeX", detail: "A paper, in source", stem: "Untitled LaTeX", ext: "tex" },
  // Plan 22: an interactive study guide — self-contained HTML the preview server renders.
  { kind: "html", menu: "Study guide", detail: "A page with quizzes and step-throughs", stem: "Untitled guide", ext: "html" },
];

type DocIcon = "artifact" | "documents" | "table" | "browser" | "layout" | "code" | "board";

export function iconForKind(k: DocumentKind): DocIcon {
  return k === "sheet" ? "table" : k === "html" ? "browser" : k === "slides" ? "layout"
    : k === "code" || k === "notebook" ? "code" : k === "board" ? "board"
    : k === "unsupported" || k === "pdf" ? "artifact" : "documents";
}
export const iconFor = (path: string): DocIcon => iconForKind(documentKindFor(path));

/** The extension "Code file…" starts on: the last one picked this run, so someone writing Python
 *  is not walked back to TypeScript every time. In memory only — a preference nobody set is not
 *  worth a row in the settings table. */
let lastCodeExt = "ts";

/**
 * New — one menu for every kind of file the pane writes, and "Open a file…" for one it already has.
 *
 * The rows say what each kind IS, and the one row that most needed saying was the code editor's. A code file was always a document the pane
 * could write — any name ending in `.ts` or `.py` — and nothing on screen said so, so nobody knew.
 * "Code file…" asks for its language or its name, because that is the one decision it needs made.
 */
export function NewMenu({ variant, folder, onNewKind, onNewFile, onNewBoard, onOpenExisting, taken, extra = [], latex }: {
  /** The strip's "+" or the home's More. Two openers for one menu must not share a name:
   *  the strip's is always there, the home's is the page's own. */
  variant: "strip" | "more";
  /** Rows after the menu's own, for what the page adds to its More. */
  extra?: MenuItem[];
  /** The checkout's folder name, for the open row's description. */
  folder: string | null;
  onNewKind: (kind: DocumentKind, ext: string, stem: string) => void;
  /** Make a file by its whole name — what the code prompt hands back. */
  onNewFile: (name: string) => void;
  /** Make a board and open it. A board is a folder, so it is not one of the kinds `onNewKind` writes. */
  onNewBoard?: () => void;
  onOpenExisting: () => void;
  /** The names already at the top of the folder, lowercased: the prompt numbers its default past
   *  them and refuses a typed one that is taken. Asked for when the prompt opens. */
  taken: () => Promise<ReadonlySet<string>>;
  /** Where "LaTeX" makes its paper: given, it asks for a template and a name first (NewLatexDialog). */
  latex?: { spaceId: string; documentsId: string };
}) {
  const [latexAsk, setLatexAsk] = useState(false);
  const ref = useRef<HTMLButtonElement>(null);
  const [open, setOpen] = useState(false);
  const [prompt, setPrompt] = useState<ReadonlySet<string> | null>(null);
  const items: MenuItem[] = [
    { kind: "header", label: "New" },
    ...NEW_KINDS.slice(0, 1).map(row),
    ...(onNewBoard ? [{ label: "Board", icon: <Icon name="board" size={16} />, detail: "Screens, notes and tables on one canvas", onSelect: onNewBoard }] : []),
    {
      label: "Code file…", icon: <Icon name="code" size={16} />,
      detail: "TypeScript, Python, Swift and more",
      onSelect: () => { void taken().catch(() => new Set<string>()).then(setPrompt); },
    },
    ...NEW_KINDS.slice(1).map(row),
    { kind: "header", label: "Open" },
    { label: "A file in this folder…", icon: <Icon name="folder" size={16} />, detail: folder ?? undefined, onSelect: onOpenExisting },
    ...(extra.length > 0 ? [{ kind: "separator" as const }, ...extra] : []),
  ];
  function row({ kind, menu, detail, stem, ext }: (typeof NEW_KINDS)[number]): MenuItem {
    const onSelect = kind === "latex" && latex ? () => setLatexAsk(true) : () => onNewKind(kind, ext, stem);
    return { label: menu, icon: <Icon name={iconForKind(kind)} size={16} />, detail, onSelect };
  }
  return (
    <>
      <button ref={ref} type="button" aria-haspopup="menu" aria-expanded={open}
        className={variant === "more" ? "icon-btn" : "icon-btn documents-new"}
        aria-label={variant === "more" ? "More" : "Add a document"}
        title={variant === "more" ? "More" : "Add a document"}
        onClick={() => setOpen((v) => !v)}>
        <Icon name={variant === "more" ? "more" : "add"} size={16} />
      </button>
      {open && <Menu items={items} anchorRef={ref} onClose={() => setOpen(false)} label="New" className="new-doc-menu"
        align={variant === "more" ? "right" : "left"} />}
      {prompt && (
        <CodeFilePrompt anchorRef={ref} taken={prompt} align={variant === "more" ? "right" : "left"}
          onCreate={(name) => { lastCodeExt = extOf(name) || lastCodeExt; setPrompt(null); onNewFile(name); }}
          onClose={() => setPrompt(null)} />
      )}
      {latexAsk && latex && <NewLatexDialog spaceId={latex.spaceId} documentsId={latex.documentsId} onClose={() => setLatexAsk(false)} />}
    </>
  );
}

/**
 * A code file, asked for by language or by name: one field holding the whole name, and the languages
 * under it. Picking a language rewrites the extension; typing one picks the language — the name is the
 * one source of truth, because it is what decides the editor once the file exists.
 *
 * A panel rather than a menu, because it holds a field. It opens on `untitled.<last language>` with
 * the stem selected, so the first keystroke names the file and Return makes it.
 */
export function CodeFilePrompt({ anchorRef, taken, align = "left", onCreate, onClose }: {
  anchorRef: RefObject<HTMLElement | null>;
  taken: ReadonlySet<string>;
  align?: "left" | "right";
  onCreate: (name: string) => void;
  onClose: () => void;
}) {
  const field = useRef<HTMLInputElement>(null);
  const list = useRef<HTMLDivElement>(null);
  const popover = usePopover({ anchorRef, align, onClose, returnFocusRef: anchorRef, exit: true });
  const { pos, close } = popover;
  // The languages scroll inside the panel and run out into its edges, as a menu's rows do.
  useDissolve(list);
  const [name, setName] = useState(() => freeFileName("untitled", lastCodeExt, taken));
  const plan = useMemo(() => planNewFile(name, taken), [name, taken]);
  const at = CODE_FILE_LANGUAGES.findIndex((l) => l.ext === extOf(name.trim()));

  // The stem selected once the panel is placed — a field is not focusable while it is hidden.
  const selected = useRef(false);
  useLayoutEffect(() => {
    const el = field.current;
    if (!pos || !el || selected.current) return;
    selected.current = true;
    el.focus();
    el.setSelectionRange(0, Math.max(0, name.lastIndexOf(".")));
  }, [pos, name]);
  useLayoutEffect(() => {
    if (at >= 0) list.current?.querySelector(`[data-index="${at}"]`)?.scrollIntoView?.({ block: "nearest" });
  }, [at]);

  const pick = (i: number) => {
    const lang = CODE_FILE_LANGUAGES[(i + CODE_FILE_LANGUAGES.length) % CODE_FILE_LANGUAGES.length]!;
    setName((n) => withExtension(n, lang.ext));
  };
  const create = () => { if (plan?.ok) onCreate(plan.name); };
  const onKey = (e: KeyboardEvent) => {
    if (e.key === "ArrowDown") { e.preventDefault(); pick(at + 1); }
    else if (e.key === "ArrowUp") { e.preventDefault(); pick(at < 0 ? -1 : at - 1); }
    else if (e.key === "Enter") { e.preventDefault(); create(); }
    // Stopped here: the pane's own Escape (and the session's interrupt behind it) must not hear it.
    else if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); close(); }
  };
  return (
    <Popover state={popover} role="dialog" aria-label="New code file" className="menu code-file-prompt" onKeyDown={onKey}>
      <label className="code-file-name">
        <span className="code-file-head">New code file</span>
        <input ref={field} className="search-field" value={name} spellCheck={false} aria-label="File name"
          aria-controls="code-file-languages" aria-describedby="code-file-says"
          onChange={(e) => setName(e.target.value)} />
      </label>
      <div ref={list} id="code-file-languages" className="code-file-languages" role="listbox" aria-label="Language">
        {CODE_FILE_LANGUAGES.map((l, i) => (
          <ListRow key={l.ext} role="option" aria-selected={i === at} data-index={i} className="code-file-language"
            onMouseDown={(e) => e.preventDefault()} onClick={() => pick(i)}>
            <span className="code-file-language-name">{l.label}</span>
            <span className="code-file-language-ext">.{l.ext}</span>
          </ListRow>
        ))}
      </div>
      <div className="code-file-foot">
        <p id="code-file-says" className="code-file-says" data-tone={plan && !plan.ok ? "warning" : undefined}>
          {plan ? plan.says : "End the name with an extension, or pick a language."}
        </p>
        <button type="button" className="btn primary" disabled={!plan?.ok} onClick={create}>Create</button>
      </div>
    </Popover>
  );
}
