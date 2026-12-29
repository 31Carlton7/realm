import { useEffect, useRef, useState } from "react";
import { EditorContent, useEditor } from "@tiptap/react";
import { Extension } from "@tiptap/core";
import StarterKit from "@tiptap/starter-kit";
import { Icon } from "@realm/ui";
import { documentImageSrc } from "@realm/contracts";
import { DocumentImage, RawBlock, TABLE_EXTENSIONS, parseMarkdown, serializeMarkdown } from "./markdown-model";
import { BareUrls } from "./bare-urls";
import { MathBlock, MathInline } from "./document-math";
import { TaskItems } from "./task-items";
import { UiCodeBlock } from "./UiBlockNode";
import { LinkPopover } from "./LinkPopover";
import { altFromFileName, relativePicturePath } from "./insert-markdown";
import { recallCaret, rememberCaret, useScrollMemory } from "../scroll-memory";
import { useTableTools } from "../../components/table-tools";
import { TableCard, TableWords } from "./table-card";

/** h1 to h3 carry .md-heading, so media.css can key the rule for what follows one on a class. Chrome
 *  runs a sibling rule it cannot key on every insertion anywhere in the window, and with a bare `*`
 *  after it that restyles the whole transcript column; a tag or an `:is()` does not key it. */
const HeadingClass = Extension.create({
  name: "headingClass",
  addGlobalAttributes: () => [{
    types: ["heading"],
    attributes: { mdHeading: { default: null, parseHTML: () => null, renderHTML: (attrs) => (attrs.level <= 3 ? { class: "md-heading" } : {}) } },
  }],
});

/**
 * The WYSIWYG half of the docs editor (Plan 17 W2). Markdown in, markdown out; the file on disk stays
 * the source of truth and this is a view over it.
 *
 * **Why the document is dispatched rather than `setContent`.** Round-trip fidelity rests on ProseMirror
 * node identity: `parseMarkdown` records each top-level block's original source in a WeakMap keyed by
 * the node object, and `serializeMarkdown` gives those bytes back for every block the user did not
 * touch. `setContent(json)` rebuilds every node from JSON, so all of that identity — and with it every
 * preserved byte — would be thrown away on load, and the first keystroke would rewrite the whole file
 * (measured at 72% of lines on this repo's own docs). Replacing the document with the parsed nodes
 * themselves keeps identity intact, so only edited blocks are ever re-serialized.
 */
export function RichTextEditor({ text, onChange, scrollKey = null, readOnly = false, root = null, path = "", outside = null, toolbar = "bar" }: {
  text: string; onChange: (markdown: string) => void;
  /** The pane's formatting bar over the page, or a small bar floating over selected text for a page
   *  that is read first and edited second (the media viewer's Markdown). */
  toolbar?: "bar" | "floating";
  /** The space folder and the document's path under it, which a relative picture is drawn from. */
  root?: string | null; path?: string;
  /** For a file outside the space, the preview listener's address its pictures are asked of
   *  (`documentImageSrc`). */
  outside?: string | null;
  /** Drawn the same, taking no edits and offering no toolbar: a file outside the space. */
  readOnly?: boolean;
  /** What this column is, for the scroll memory that survives a space switch (scroll-memory.ts).
   *  Null opts out — the read-only mounts have no reader to put back. */
  scrollKey?: string | null;
}) {
  const scroll = useScrollMemory(scrollKey);
  /** Set while this component is writing the document, so programmatic changes are not read as edits. */
  const applying = useRef(false);
  /** The last markdown this editor produced, to recognise its own value coming back down as a prop. */
  const lastEmitted = useRef<string | null>(null);
  /** The caret is put back once, when the document first arrives; afterwards it is the reader's. */
  const caretBack = useRef(false);
  const host = useRef<HTMLDivElement>(null);
  const tableTools = useTableTools(host);

  const editor = useEditor({
    editable: !readOnly,
    // The same code block the schema has (`docSchema`), with a view that draws the block fences an
    // agent writes — a chart, a diagram, a comparison — rather than showing their source. Tables are
    // drawn as the transcript's (`TableCard`).
    extensions: [StarterKit.configure({ codeBlock: false }), HeadingClass, UiCodeBlock, DocumentImage.configure({ inline: true, resolveSrc: (src) => documentImageSrc(src, path, root, outside) }), TABLE_EXTENSIONS[0].configure({ View: TableCard }), ...TABLE_EXTENSIONS.slice(1), TableWords, RawBlock, MathInline, MathBlock, BareUrls, TaskItems],
    editorProps: {
      attributes: { class: "documents-rich-surface", "aria-label": "Rich text editor" },
      handleDOMEvents: {
        // A middle-click opens a link with `window.open` from the click, which main routes as a
        // middle-click (main/link-open.ts): where "Links open in" says, behind the tab showing. TipTap's
        // link handler only hears button 0.
        auxclick: (view, event) => {
          if (event.button !== 1) return false;
          const link = event.target instanceof Element ? event.target.closest("a") : null;
          if (!link?.href || !view.dom.contains(link)) return false;
          event.preventDefault();
          window.open(link.href, link.target || "_blank");
          return true;
        },
      },
    },
    onSelectionUpdate: ({ editor: ed }) => {
      if (scrollKey && !applying.current) rememberCaret(scrollKey, { anchor: ed.state.selection.anchor, head: ed.state.selection.head });
    },
    onUpdate: ({ editor: ed }) => {
      if (applying.current) return;
      const md = serializeMarkdown(ed.state.doc);
      lastEmitted.current = md;
      onChange(md);
    },
  });

  useEffect(() => {
    // `isDestroyed` is load-bearing, not defensive: under React 19, TipTap's useEditor destroys and
    // recreates the editor across a commit, and this effect still fires once against the STALE
    // instance — whose `schema` getter returns null after destroy. Parsing against that crashed the
    // whole pane in the built app (found by the live check; jsdom's lifecycle never hit it). The
    // recreated editor changes the `editor` dep, so the effect re-runs against the live one.
    if (!editor || editor.isDestroyed) return;
    // Our own emission echoing back through the buffer: re-parsing it would replace every node object
    // and destroy the identity the preserved source is keyed on, for no visible change.
    if (text === lastEmitted.current) return;
    // From here the editor holds this text, so a later return to what the reader last typed — an agent
    // reverting its own edit — is a change to draw, not an echo to skip.
    lastEmitted.current = text;
    // Parsed against the EDITOR's schema: TipTap builds its own Schema instance, and ProseMirror
    // will not accept a node created against another one — it drops it, leaving a blank document.
    const doc = parseMarkdown(text, editor.schema);
    applying.current = true;
    try {
      const { state, view } = editor;
      // `replaceWith` inserts these exact node objects, which is what carries the WeakMap entries into
      // the live document.
      view.dispatch(state.tr.replaceWith(0, state.doc.content.size, doc.content).setMeta("addToHistory", false));
    } finally {
      applying.current = false;
    }
    // Where the caret was when the reader left this document (scroll-memory.ts). Without focus, and
    // clamped by the command to the document it lands in.
    const kept = scrollKey && !caretBack.current ? recallCaret(scrollKey) : null;
    caretBack.current = true;
    if (kept) editor.commands.setTextSelection({ from: kept.anchor, to: kept.head });
  }, [editor, text, scrollKey]);

  if (!editor) return <div className="documents-rich" ref={host} />;
  return (
    <div className="documents-rich" ref={host}>
      {!readOnly && toolbar === "bar" && <RichToolbar editor={editor} root={root} path={path} />}
      {!readOnly && toolbar === "floating" && <FloatingToolbar editor={editor} />}
      {/* The class is load-bearing, not decorative. `EditorContent` renders a plain wrapper div
          between this flex column and the ProseMirror element that actually scrolls, and a wrapper
          with no `flex`/`min-height` sizes to its CONTENT — so the scroller inside it was never
          bounded and a long document grew the pane instead of scrolling (measured: a 4148px surface
          in an 860px pane). The scroll lives on the wrapper rather than on ProseMirror so that the
          editor's own selection and caret handling never fight a scroll container it does not know
          about. */}
      {/* The ref is the scroll memory's, and it lands on the same wrapper for the same reason the
          class does: that div is what scrolls. It attaches while the div is still EMPTY — ProseMirror
          appends into it a beat later — which is exactly the case the hook's settle loop exists for. */}
      <EditorContent editor={editor} className="documents-rich-scroll" ref={scroll} />
      {tableTools}
    </div>
  );
}

type Ed = NonNullable<ReturnType<typeof useEditor>>;

/** Wraps the selection in the link, edits the one under the caret, or writes the address as its own link. An empty address removes a link. */
function applyLink(editor: Ed, href: string): boolean {
  const chain = editor.chain().focus();
  if (href === "") return chain.extendMarkRange("link").unsetLink().run();
  if (editor.isActive("link")) return chain.extendMarkRange("link").setLink({ href }).run();
  if (!editor.state.selection.empty) return chain.setLink({ href }).run();
  return chain.insertContent({ type: "text", text: href, marks: [{ type: "link", attrs: { href } }] }).run();
}

function RichToolbar({ editor, root, path }: { editor: Ed; root: string | null; path: string }) {
  const linkButton = useRef<HTMLButtonElement>(null);
  /** The address the link field opens on: the link under the caret, or empty. Null while it is closed. */
  const [linking, setLinking] = useState<string | null>(null);
  const btn = (label: string, icon: Parameters<typeof Icon>[0]["name"], active: boolean, run: () => void) => (
    <button className="icon-btn" aria-label={label} aria-pressed={active} title={label}
      onClick={() => { run(); editor.commands.focus(); }}>
      <Icon name={icon} size={16} />
    </button>
  );
  /** The picture is linked where it is, relative to this document; nothing is copied into the space. */
  const insertPicture = async () => {
    const picked = (await window.realm.pickFiles()).find((f) => f.mime.startsWith("image/"));
    if (!picked || !root) return;
    editor.chain().focus().setImage({ src: relativePicturePath(`${root}/${path}`, picked.path), alt: altFromFileName(picked.name) }).run();
  };
  return (
    <div className="documents-rich-toolbar">
      {btn("Bold", "bold", editor.isActive("bold"), () => editor.chain().toggleBold().run())}
      {btn("Italic", "italic", editor.isActive("italic"), () => editor.chain().toggleItalic().run())}
      {btn("Inline code", "sourceCode", editor.isActive("code"), () => editor.chain().toggleCode().run())}
      <span className="documents-rich-sep" />
      {[1, 2, 3].map((level) => (
        <button key={level} className="icon-btn documents-h" aria-label={`Heading ${level}`}
          aria-pressed={editor.isActive("heading", { level })}
          onClick={() => { editor.chain().toggleHeading({ level: level as 1 | 2 | 3 }).run(); editor.commands.focus(); }}>
          H{level}
        </button>
      ))}
      <span className="documents-rich-sep" />
      {btn("Bulleted list", "list", editor.isActive("bulletList"), () => editor.chain().toggleBulletList().run())}
      {btn("Quote", "quoteDown", editor.isActive("blockquote"), () => editor.chain().toggleBlockquote().run())}
      <button ref={linkButton} className="icon-btn" aria-label="Link" aria-pressed={editor.isActive("link")} title="Link"
        onClick={() => setLinking((editor.getAttributes("link").href as string | undefined) ?? "")}>
        <Icon name="link" size={16} />
      </button>
      <button className="icon-btn" aria-label="Image" title="Image" onClick={() => { void insertPicture(); }}>
        <Icon name="image" size={16} />
      </button>
      {btn("Code block", "terminal", editor.isActive("codeBlock"), () => editor.chain().toggleCodeBlock().run())}
      {linking !== null && <LinkPopover anchorRef={linkButton} initial={linking} onApply={(href) => applyLink(editor, href)} onClose={() => setLinking(null)} />}
    </div>
  );
}

/** The heading the floating bar's H button moves the block to next: none, then 1, 2, 3, and back. */
export function nextHeadingLevel(current: number | null): 1 | 2 | 3 | null {
  if (current === null) return 1;
  return current >= 3 ? null : (current + 1) as 2 | 3;
}

/**
 * A small bar over selected text: bold, italic, heading, list, link and code, edited where the words
 * are. It shows while there is a selection in the focused editor (or its link field is open), and sits
 * above the selection's first line, inside the editor's own box, so it moves with the page.
 * Its buttons take the press without taking focus, so the selection they act on is still there.
 */
function FloatingToolbar({ editor }: { editor: Ed }) {
  const bar = useRef<HTMLDivElement>(null);
  const linkButton = useRef<HTMLButtonElement>(null);
  const [linking, setLinking] = useState<string | null>(null);
  const [at, setAt] = useState<{ left: number; top: number } | null>(null);
  /** Where the bar last stood: the link field takes focus from the editor, and the bar stays put under it. */
  const lastAt = useRef<{ left: number; top: number } | null>(null);
  if (at) lastAt.current = at;
  // Re-rendered on every transaction, so the pressed state follows the caret.
  const [, setTick] = useState(0);

  useEffect(() => {
    // Against the editor TipTap destroys across a commit (see the load effect above), nothing here.
    if (editor.isDestroyed) return;
    const place = () => {
      setTick((n) => n + 1);
      const { selection } = editor.state;
      const host = bar.current?.parentElement;
      // The selection is read first: the view exists once there is one to read, not before.
      if (!host || selection.empty || !editor.isFocused) { setAt(null); return; }
      const start = editor.view.coordsAtPos(selection.from);
      const end = editor.view.coordsAtPos(selection.to);
      const box = host.getBoundingClientRect();
      const width = bar.current?.offsetWidth ?? 0;
      const mid = start.top === end.top ? (start.left + end.right) / 2 : start.left + width / 2;
      const left = Math.min(Math.max(mid - box.left - width / 2, 8), box.width - width - 8);
      setAt({ left, top: start.top - box.top - (bar.current?.offsetHeight ?? 0) - 8 });
    };
    editor.on("transaction", place);
    editor.on("focus", place);
    editor.on("blur", place);
    // Whatever scrolls the page under the bar — the editor's own scroller or one around it.
    window.addEventListener("scroll", place, { capture: true, passive: true });
    return () => {
      editor.off("transaction", place);
      editor.off("focus", place);
      editor.off("blur", place);
      window.removeEventListener("scroll", place, { capture: true });
    };
  }, [editor]);

  const heading = ([1, 2, 3] as const).find((level) => editor.isActive("heading", { level })) ?? null;
  const btn = (label: string, icon: Parameters<typeof Icon>[0]["name"], active: boolean, run: () => void) => (
    <button type="button" className="icon-btn" aria-label={label} aria-pressed={active} title={label}
      onMouseDown={(e) => e.preventDefault()} onClick={run}>
      <Icon name={icon} size={16} />
    </button>
  );
  const place = at ?? (linking !== null ? lastAt.current : null);
  return (
    <div ref={bar} className="documents-float-toolbar" role="toolbar" aria-label="Formatting" aria-hidden={!place}
      data-shown={place ? true : undefined} style={place ? { left: place.left, top: place.top } : undefined}>
      {btn("Bold", "bold", editor.isActive("bold"), () => editor.chain().focus().toggleBold().run())}
      {btn("Italic", "italic", editor.isActive("italic"), () => editor.chain().focus().toggleItalic().run())}
      <button type="button" className="icon-btn documents-h" aria-label="Heading" aria-pressed={heading !== null} title="Heading"
        onMouseDown={(e) => e.preventDefault()}
        onClick={() => {
          const next = nextHeadingLevel(heading);
          if (next === null) editor.chain().focus().setParagraph().run();
          else editor.chain().focus().setHeading({ level: next }).run();
        }}>
        {heading === null ? "H" : `H${heading}`}
      </button>
      {btn("Bulleted list", "list", editor.isActive("bulletList"), () => editor.chain().focus().toggleBulletList().run())}
      <button ref={linkButton} type="button" className="icon-btn" aria-label="Link" aria-pressed={editor.isActive("link")} title="Link"
        onMouseDown={(e) => e.preventDefault()}
        onClick={() => setLinking((editor.getAttributes("link").href as string | undefined) ?? "")}>
        <Icon name="link" size={16} />
      </button>
      {btn("Code", "sourceCode", editor.isActive("code"), () => editor.chain().focus().toggleCode().run())}
      {linking !== null && <LinkPopover anchorRef={linkButton} initial={linking} onApply={(href) => applyLink(editor, href)} onClose={() => setLinking(null)} />}
    </div>
  );
}
