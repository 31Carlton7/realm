import { useEffect, useRef } from "react";
import { defaultKeymap, history, historyKeymap, indentWithTab } from "@codemirror/commands";
import { bracketMatching, indentOnInput, indentUnit } from "@codemirror/language";
import { highlightSelectionMatches, search, searchKeymap } from "@codemirror/search";
import { Annotation, Compartment, EditorState, Transaction, type Extension, type StateEffect } from "@codemirror/state";
import {
  EditorView, drawSelection, dropCursor, highlightActiveLine, highlightActiveLineGutter,
  highlightSpecialChars, keymap, lineNumbers, rectangularSelection,
} from "@codemirror/view";
import { EDITOR_CURSOR_BLINK_RATE } from "@realm/contracts";
import { caretMoved, registerCaretSource } from "../../caret";
import type { CaretSpot } from "../../caret-geometry";
import { codeLanguageFor, type CodeLanguage } from "./code-languages";
import { loadCodeMode } from "./code-modes";
import { realmCodeTheme } from "./code-theme";
import { forgetScroll, markOf, recallCaret, recallScroll, rememberCaret, rememberScroll } from "../scroll-memory";

/**
 * Where CodeMirror's primary caret is: the head of the main selection, from CodeMirror's own layout,
 * on the side of a soft wrap CodeMirror itself draws it (the range's `assoc`), and the character after
 * it for a block to cover. Nothing while the selection is a range — the platform hides its caret then
 * too.
 */
function codeMirrorCaret(view: EditorView): CaretSpot | null {
  const sel = view.state.selection.main;
  if (!sel.empty) return null;
  const at = view.coordsAtPos(sel.head, sel.assoc || 1);
  if (!at) return null;
  const pair = view.state.sliceDoc(sel.head, sel.head + 2);
  const next = (pair.codePointAt(0) ?? 0) > 0xffff ? pair : pair.slice(0, 1);
  const glyph = next === "\n" ? "" : next;
  const end = glyph ? view.coordsAtPos(sel.head + glyph.length, -1) : null;
  const width = end && Math.abs(end.top - at.top) < 1 ? end.left - at.left : view.defaultCharacterWidth;
  return { x: at.left, top: at.top, height: at.bottom - at.top, glyph, glyphWidth: width };
}

/**
 * The source editor for a `code` document (CodeMirror 6).
 *
 * **What this component is and is not.** It is text in, text out — the same contract as
 * `RichTextEditor` and `SheetEditor`, and deliberately so. Dirty state, the autosave tick, the
 * `baseHash` write and the keep-mine / take-theirs bar all live in `DocumentsPane` and `buffers.ts`
 * already, and they are the same policy for a `.ts` file as for a `.md` one: an agent's write and
 * the user's unsaved paragraph must not destroy each other. A code editor with its own conflict
 * dialog would be a second answer to a question the pane has already answered, and the two would
 * drift the first time either was changed.
 *
 * **Why the textarea it replaces was not enough.** Not the colours. A `<textarea>` has no undo that
 * survives a programmatic value change, no find, no bracket matching, no indentation, and a fixed
 * tab that inserts a character instead of a level — which is why editing two wrong characters in a
 * source file meant leaving Realm for a real editor and coming back.
 */
export function CodeEditor({ path, text, onChange, onSave, reveal = null, scrollKey = null, blinkCaret = true, readOnly = false }: {
  /** The document's path. Decides the grammar, and names the editor for a screen reader. */
  path: string;
  text: string;
  onChange: (text: string) => void;
  /** ⌘S. Optional: the pane autosaves anyway, and this only makes "save now" explicit. The binding
   *  is claimed either way, so the key never reaches the browser's own save. */
  onSave?: () => void;
  /** A 1-based line to put the cursor on — what a `project.grep` row or a `file.ts:42` link means by
   *  "this line". Null for an ordinary open, which resumes wherever the reader left off. An object so
   *  that each ask is its own: the same line asked for twice is two trips to it, after a scroll away. */
  reveal?: { line: number } | null;
  /** Where the reader was in this file, across the unmount a space switch causes (scroll-memory.ts). */
  scrollKey?: string | null;
  /** Whether the cursors CodeMirror still draws itself — a second selection's — blink. The primary
   *  caret is the app's, and moves as Settings ▸ Appearance ▸ Cursor says. */
  blinkCaret?: boolean;
  /** Highlighted the same, taking no edits: a file outside the space. Fixed for the editor's life —
   *  the pane keys it by path, and a path is inside the space or outside it for good. */
  readOnly?: boolean;
}) {
  const host = useRef<HTMLDivElement | null>(null);
  const view = useRef<EditorView | null>(null);
  /** Everything about the file that changes when the file changes: grammar, wrapping, accessible
   *  name. One compartment rather than three, because they are reconfigured by one event. */
  const perFile = useRef(new Compartment());
  /* The caret's own compartment. `drawSelection` takes its rate at construction, so a preference
     that only reached the NEXT file opened is one somebody flips, sees nothing, and gives up on —
     the same argument the terminal hub makes for pushing the blink into live terminals. */
  const caret = useRef(new Compartment());
  /** The handlers, read through a ref so a new `onChange` identity never rebuilds the editor —
   *  rebuilding would throw away the undo history and the cursor on every keystroke. */
  const handlers = useRef({ onChange, onSave });
  handlers.current = { onChange, onSave };
  /** The line asked for as the view is BUILT: a remembered scroll position must not be restored over
   *  it, so the mark is forgotten before it is read. */
  const revealAtBuild = useRef(reveal);
  revealAtBuild.current = reveal;
  /** The last document this editor produced, to recognise its own value arriving back as a prop. */
  const lastEmitted = useRef<string | null>(null);
  /** What the pane currently holds. Read when a view is BUILT — which is usually mount, but is also
   *  any later rebuild, and a rebuild that seeded itself from the first render's text would quietly
   *  revert the file. */
  const currentText = useRef(text);
  currentText.current = text;
  /** The grammar and wrapping this file resolved to. Held outside the view so a rebuilt view is not
   *  left with no grammar until the path happens to change again. */
  const perFileConfig = useRef<Extension>([]);
  const readOnlyAtBuild = useRef(readOnly);

  useEffect(() => {
    const parent = host.current;
    if (!parent) return;
    // Where the caret was when the reader left this file — unless they were sent to a line, which is
    // where it goes instead. Clamped: the file may be shorter now.
    const kept = scrollKey && revealAtBuild.current === null ? recallCaret(scrollKey) : null;
    const end = currentText.current.length;
    const v = new EditorView({
      parent,
      state: EditorState.create({
        doc: currentText.current,
        ...(kept ? { selection: { anchor: Math.min(kept.anchor, end), head: Math.min(kept.head, end) } } : {}),
        extensions: [
          lineNumbers(),
          highlightActiveLineGutter(),
          highlightActiveLine(),
          highlightSpecialChars(),
          history(),
          caret.current.of(drawSelection({ cursorBlinkRate: blinkCaret ? EDITOR_CURSOR_BLINK_RATE : 0 })),
          dropCursor(),
          rectangularSelection(),
          EditorState.allowMultipleSelections.of(true),
          indentOnInput(),
          bracketMatching(),
          // Two spaces, because the alternative is guessing. Reading the file's own indentation would
          // be right more often and wrong invisibly — a file whose first indented line is inside a
          // string literal teaches the editor a width nobody can see, and every subsequent line
          // disagrees with the rest of the repo.
          indentUnit.of("  "),
          highlightSelectionMatches(),
          // Above the code rather than below it. The panel is chrome for the file, and the thing a
          // person looks at while typing a query is the first match — which is at the top far more
          // often than it is at the bottom.
          search({ top: true }),
          /* Order is precedence. Save first so nothing can claim ⌘S; then find, then history, then
             Tab, then the defaults — `defaultKeymap` is last because it is the broadest and would
             otherwise shadow the specific bindings above it. */
          keymap.of([
            {
              key: "Mod-s",
              preventDefault: true,
              // Handled even with no `onSave`, on purpose: an unclaimed ⌘S in a packaged Electron app
              // is the browser's own save-page, which is never what a person meant here.
              run: () => { handlers.current.onSave?.(); return true; },
            },
            ...searchKeymap,
            ...historyKeymap,
            /* Tab indents. CodeMirror leaves this unbound by default because it takes Tab away from
               keyboard traversal, and that trade is made knowingly here: a code editor whose Tab key
               moves focus is not a code editor, and every other way out of this pane — ⌘K, the tab
               strip, ⌘⌥arrows, ⌘W — is reachable without it. */
            indentWithTab,
            ...defaultKeymap,
          ]),
          perFile.current.of(perFileConfig.current),
          ...(readOnlyAtBuild.current ? [EditorState.readOnly.of(true), EditorView.editable.of(false)] : []),
          realmCodeTheme(),
          // The app's caret stands where CodeMirror says its own is, so it is told whenever that moves.
          EditorView.updateListener.of((u) => { if (u.selectionSet || u.docChanged || u.geometryChanged) caretMoved(); }),
          EditorView.updateListener.of((u) => {
            if (!scrollKey || !(u.selectionSet || u.docChanged)) return;
            const { anchor, head } = u.state.selection.main;
            rememberCaret(scrollKey, { anchor, head });
          }),
          EditorView.updateListener.of((u) => {
            // The disk's text arriving is not the reader typing: emitted, a CRLF file's LF copy read
            // as an edit, and autosave wrote it over the agent's file.
            if (!u.docChanged || u.transactions.some((t) => t.annotation(fromDisk))) return;
            const next = u.state.doc.toString();
            lastEmitted.current = next;
            handlers.current.onChange(next);
          }),
        ],
      }),
    });
    view.current = v;
    /* CodeMirror lays out its own lines, so it says where its caret is rather than being mirrored, and
       its own primary cursor steps aside while the app's is drawn there (`.cm-editor[data-rl-caret]`). */
    const offCaret = registerCaretSource(v.contentDOM, { host: v.dom, measure: () => codeMirrorCaret(v) });
    /* Where the reader was in this file (scroll-memory.ts), kept as CodeMirror's own snapshot of the
       place rather than through the hook's offset. Until CodeMirror has measured its lines it guesses
       14px a line where Realm's are about 21, so an offset written at mount lands in the guess and the
       real heights carry the reader down the file — 1200px came back as 1770 in the live check. Its
       snapshot is a line and the distance from it, put back after it measures. A file that has changed
       since falls back to the offset, written once the lines are measured. A line asked for wins. */
    if (revealAtBuild.current !== null && scrollKey) forgetScroll(scrollKey);
    const mark = scrollKey ? recallScroll(scrollKey) : null;
    const snap = mark?.snapshot;
    if (snap && snap.length === v.state.doc.length) {
      // Written down across a window's unload: the same place, asked of CodeMirror as a scroll to it.
      v.dispatch({ effects: "effect" in snap ? snap.effect as StateEffect<unknown> : EditorView.scrollIntoView(snap.at, { y: "start", yMargin: snap.margin }) });
    } else if (mark && mark.top > 0) v.requestMeasure({ read: () => null, write: () => { v.scrollDOM.scrollTop = mark.top; } });
    const onScroll = () => {
      if (!scrollKey) return;
      rememberScroll(scrollKey, { ...markOf(v.scrollDOM), snapshot: { effect: v.scrollSnapshot(), length: v.state.doc.length } });
    };
    v.scrollDOM.addEventListener("scroll", onScroll, { passive: true });
    return () => {
      v.scrollDOM.removeEventListener("scroll", onScroll);
      offCaret();
      v.destroy();
      view.current = null;
      lastEmitted.current = null;
    };
  }, [scrollKey]);

  // ---- the grammar, fetched for this file only -----------------------------------------------------
  useEffect(() => {
    let cancelled = false;
    const language = codeLanguageFor(path);
    void loadCodeMode(language)
      .then((mode) => {
        if (cancelled) return;
        perFileConfig.current = [
          ...(mode ? [mode] : []),
          /* Prose wraps; code does not. A wrapped line of source destroys the column structure that
             makes it readable, and an unwrapped paragraph of Markdown runs off the screen — so this
             follows the grammar rather than being a setting nobody would find. */
          ...(WRAPS.has(language) ? [EditorView.lineWrapping] : []),
          // The editing surface is a `contenteditable`, so its accessible name has to be set on it
          // rather than on the box around it, and it names the FILE — "Edit" alone is every tab.
          EditorView.contentAttributes.of({ "aria-label": `Edit ${path.split("/").pop() ?? path}` }),
        ];
        view.current?.dispatch({ effects: perFile.current.reconfigure(perFileConfig.current) });
      })
      // A grammar chunk that fails to load (an interrupted update, an offline first run) leaves an
      // editor with no colours, which is the same outcome as a file we have no grammar for.
      .catch(() => {});
    return () => { cancelled = true; };
  }, [path]);

  // ---- the caret's blink, into the editor that is already open ------------------------------------
  useEffect(() => {
    view.current?.dispatch({
      effects: caret.current.reconfigure(drawSelection({ cursorBlinkRate: blinkCaret ? EDITOR_CURSOR_BLINK_RATE : 0 })),
    });
  }, [blinkCaret]);

  // ---- land on the line a search sent us to --------------------------------------------------------
  useEffect(() => {
    const v = view.current;
    if (!v || reveal === null) return;
    // Clamped rather than ignored when out of range: the file may have been edited between the search
    // and the open, and the top of the right file beats an error about the wrong line.
    const line = v.state.doc.line(Math.min(Math.max(1, reveal.line), v.state.doc.lines));
    v.dispatch({
      selection: { anchor: line.from },
      // `center`, not `nearest`: a match scrolled to the last visible row is a match with no context
      // under it, which is most of what a person reads a search result for.
      effects: EditorView.scrollIntoView(line.from, { y: "center" }),
    });
    v.focus();
  }, [reveal, path]);

  // ---- disk moved under us ------------------------------------------------------------------------
  useEffect(() => {
    const v = view.current;
    if (!v) return;
    // Our own emission echoing back through the buffer. Replacing the document with itself would
    // collapse the selection and put an identical change on the undo stack, once per keystroke.
    if (text === lastEmitted.current) return;
    const current = v.state.doc.toString();
    /* Compared and diffed as the editor holds it: CodeMirror keeps "\n" whatever the file's line
       endings, so a CRLF file never equals its document, and a span cut through a "\r\n" pair came
       back as an extra blank line. */
    const next = text.replace(/\r\n?/g, "\n");
    // From here the editor is at this text: a later return to what the reader last typed is a change.
    lastEmitted.current = text;
    if (next === current) return;
    const span = changedSpan(current, next);
    // The line at the top of the view, before the change. Inside the replaced span (an edit at both
    // ends of the file) it would map to the span's start, so then the same line NUMBER is put back at
    // the top instead.
    const topLine = v.lineBlockAtHeight(v.scrollDOM.scrollTop).from;
    const topNumber = v.state.doc.lineAt(topLine).number;
    v.dispatch({
      /* Only the span that differs is replaced. Replacing the whole document mapped the scroll anchor
         and the selection to its start, so every agent edit threw the reader back to line 1. Mapped
         through the narrower change, both stay where the reader was. */
      changes: span,
      /* Not undoable. ⌘Z after an outside reload would otherwise restore a version of the file that
         no longer exists on disk, and the next save would write it back over the agent's work —
         which is the exact failure `baseHash` exists to prevent, reintroduced through the keyboard.
         Taking or discarding an outside change is what the pane's conflict bar is for. */
      annotations: [Transaction.addToHistory.of(false), fromDisk.of(true)],
    });
    if (topLine > span.from && topLine < span.to) {
      const line = v.state.doc.line(Math.min(topNumber, v.state.doc.lines));
      v.dispatch({ effects: EditorView.scrollIntoView(line.from, { y: "start" }) });
    }
  }, [text]);

  return <div className="documents-code" ref={host} />;
}

/** Marks the transaction that puts the disk's text into the editor. */
const fromDisk = Annotation.define<boolean>();

/** The one replacement that turns `a` into `b`: everything between their common start and end. */
export function changedSpan(a: string, b: string): { from: number; to: number; insert: string } {
  const max = Math.min(a.length, b.length);
  let from = 0;
  while (from < max && a.charCodeAt(from) === b.charCodeAt(from)) from++;
  let endA = a.length, endB = b.length;
  while (endA > from && endB > from && a.charCodeAt(endA - 1) === b.charCodeAt(endB - 1)) { endA--; endB--; }
  return { from, to: endA, insert: b.slice(from, endB) };
}

/** Grammars whose files are read as prose rather than as columns. Not `text`: what reaches the code
 *  editor with no grammar is a log, a lockfile, a `.txt` of output — columns, which a soft wrap folds
 *  into a ragged block a person cannot scan down (the owner asked for them to scroll sideways). */
const WRAPS: ReadonlySet<CodeLanguage> = new Set<CodeLanguage>(["markdown"]);
