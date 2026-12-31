import { z } from "zod";
import type { DocumentKind } from "./entities";

/**
 * The largest Markdown, LaTeX or sheet the document pane will open (2 MiB). The editors hold the whole text
 * in memory in the renderer and re-serialize it on every save, so this is a responsiveness ceiling,
 * not a storage one. Files above it are listed by the picker but refuse to open, with the size shown:
 * silently opening a 40 MB CSV and freezing the window is the failure this prevents. Source code,
 * a notebook and an HTML page have higher ceilings of their own below.
 */
export const DOCUMENT_MAX_BYTES = 2 * 1024 * 1024;

/**
 * The largest source file, log or JSON the pane opens (10 MiB). The code editor draws only the lines on
 * screen, so it stays quick where the rich editor and the grid do not: in the built app a 10 MiB log, an
 * 11.4 MiB JSON file and a 10 MiB JSON file on one line each opened in under 530 ms and took 16 to
 * 38 ms a keystroke, where 5 MiB of Markdown held the window for 1.4 s and a 10 MiB CSV drew no grid
 * within a minute.
 */
export const CODE_MAX_BYTES = 10 * 1024 * 1024;

/**
 * The largest notebook Realm reads (64 MiB). A notebook carries its outputs inline, plots as base64,
 * so one with a few figures is routinely 5–30 MB while its cells are a few KB of text. The 2 MiB
 * ceiling above would refuse most real notebooks.
 */
export const NOTEBOOK_MAX_BYTES = 64 * 1024 * 1024;

/**
 * The largest guide, or any HTML page, Realm reads (16 MiB). A page is drawn by the browser in its own
 * frame rather than held in an editor, and carries its pictures inline as base64, so a guide with a few
 * dozen screenshots is past 2 MiB while it still opens and scrolls at once: in the built app, pages of
 * 12.2 and 16.1 MiB with 53 and 70 inline pictures painted in under 520 ms, twice each, with no long
 * task in the window or the frame. Its source is another matter, and past `DOCUMENT_MAX_BYTES` the pane
 * shows it read-only.
 */
export const GUIDE_MAX_BYTES = 16 * 1024 * 1024;

/** Extensions the sheet editor claims. Kept separate so `documents.list` can filter with the same set. */
const SHEET_EXT = new Set(["csv", "tsv"]);

/** The pictures among the previews. A picture has no text to select and no pages to run out of, so
 *  the note a document's preview carries about both would be wrong under one. */
const PICTURE_EXT = new Set(["png", "jpg", "jpeg", "gif", "webp", "heic", "tif", "tiff", "bmp"]);

/**
 * Files macOS can preview and Realm cannot edit — Word, Excel, PowerPoint, the iWork three, the
 * open-format and e-book equivalents, and pictures.
 *
 * These open READ-ONLY, as a picture of the document rendered by Quick Look: the same thing the
 * Finder's space bar shows, which is the one renderer on the machine that already knows all of these
 * formats. Realm bundles no converter for any of them, and a pane that offered an editor for a
 * `.docx` it could only mangle would be worse than one that shows the file and says so.
 *
 * The trade is stated where it is made (`quicklook.ts`): a preview is an image, so there is no text
 * to select and long documents may render as a first page. That is what makes this a `preview` kind
 * rather than a `doc`.
 */
const PREVIEW_EXT = new Set([
  "doc", "docx", "xls", "xlsx", "ppt", "pptx",
  "pages", "numbers", "key",
  "rtf", "odt", "ods", "odp", "epub",
  // Pictures, for the same reason and on the same path. A screenshot an agent saved, or one the user
  // dropped into the space, was `unsupported`: opening it put a tab on the strip that the pane would
  // not draw, and it said "Nothing open yet" over a file that was right there. Quick Look renders an
  // image at the preview's 1600px, which is the picture itself for anything screen-sized.
  ...PICTURE_EXT,
]);

/** Movies, which open in Realm's player (`VideoPlayer`) wherever a file opens: the documents pane,
 *  the viewer, the transcript. Every one of them is in the mime table as `video/*`, so the media
 *  scheme serves exactly these. */
const VIDEO_EXT = new Set(["mp4", "mov", "webm", "m4v", "mkv", "avi", "ogv"]);

/** Whether a path is a movie Realm's player takes. */
export const isVideoFile = (path: string): boolean => {
  const name = path.split("/").pop()?.toLowerCase() ?? "";
  return name.includes(".") && VIDEO_EXT.has(name.slice(name.lastIndexOf(".") + 1));
};

/** Whether Realm shows this file as a rendered preview rather than in an editor. Exported so the
 *  server's preview listener and the pane agree about which files take the Quick Look path. */
export const isPreviewKind = (path: string): boolean => documentKindFor(path) === "preview";

/** Whether a previewed file is a picture rather than a document drawn as one. */
export const isPictureFile = (path: string): boolean => {
  const name = path.split("/").pop()?.toLowerCase() ?? "";
  return name.includes(".") && PICTURE_EXT.has(name.slice(name.lastIndexOf(".") + 1));
};

/**
 * Source files, opened in the code editor.
 *
 * An ALLOWLIST, not a fallback, and that is the whole design. This function is content-blind by
 * contract — it runs on a directory listing where nothing has been read — so "anything I do not
 * recognise is probably code" would open a `.zip` in a text editor. An unknown extension therefore
 * stays `unsupported`, and the one place that CAN tell a text file from a binary draws that line
 * with the bytes in hand: `readDocument(abs, { refuseBinary: true })` on the server's read path,
 * which refuses a NUL byte as binary and refuses undecodable bytes as a file Realm would rewrite.
 *
 * `md`, `markdown`, `html`, `htm`, `tex`, `csv` and `tsv` are deliberately ABSENT. They are already
 * `doc`, `html`, `latex` and `sheet` — the rich editor, the guide preview, the LaTeX view and the
 * grid — and moving them here would turn every Markdown document in the app into a code buffer.
 * That is a regression wearing a feature's clothes, not a feature.
 */
const CODE_EXT = new Set([
  "js", "mjs", "cjs", "jsx", "ts", "mts", "cts", "tsx", "json", "jsonc", "json5", "webmanifest",
  "mdx", "css", "scss", "less", "sass", "vue", "svelte", "xml", "svg", "xsd", "xsl", "plist",
  "storyboard", "xib", "py", "pyi", "pyw", "sh", "bash", "zsh", "ksh", "fish", "command", "yaml",
  "yml", "toml", "rs", "go", "c", "h", "cc", "cpp", "cxx", "hpp", "hh", "hxx", "ino", "java", "kt",
  "kts", "scala", "sbt", "cs", "m", "mm", "dart", "swift", "rb", "rake", "gemspec", "php", "pl",
  "pm", "lua", "r", "hs", "sql", "dockerfile", "ini", "cfg", "conf", "properties", "env",
  "editorconfig", "gitconfig", "diff", "patch", "proto", "txt", "text", "log", "lock", "gitignore",
  "gitattributes", "npmrc", "nvmrc", "prettierignore", "eslintignore", "dockerignore",
]);

/**
 * Path → editor, by extension alone. Deliberately pure and content-blind so it can run on a directory
 * listing where nothing has been read yet.
 *
 * The one case extension cannot settle is **slides**: a Marp deck is a `.md` file, indistinguishable
 * from a document until you read its front-matter. This function therefore answers "doc" for every
 * plain `.md`, and `refineDocumentKind` promotes it once the text is in hand. The naming conventions
 * `*.slides.md` and `*.deck.md` are honoured here as an explicit opt-in that does not need a read —
 * which is what lets the picker show the right icon before opening anything.
 */
export function documentKindFor(path: string): DocumentKind {
  const name = path.split("/").pop()?.toLowerCase() ?? "";
  const ext = name.includes(".") ? name.slice(name.lastIndexOf(".") + 1) : "";
  if (ext === "tex") return "latex";
  if (ext === "html" || ext === "htm") return "html";
  if (ext === "pdf") return "pdf";
  if (PREVIEW_EXT.has(ext)) return "preview";
  if (VIDEO_EXT.has(ext)) return "video";
  if (SHEET_EXT.has(ext)) return "sheet";
  if (ext === "md" || ext === "markdown") {
    return /\.(slides|deck)\.(md|markdown)$/.test(name) ? "slides" : "doc";
  }
  /* Like the code branch below, this ADDS a case: `ipynb` is in no other set, so it was `unsupported`. */
  if (ext === "ipynb") return "notebook";
  /* A board is a folder (`canvas.ts`), named like a file so it can be told apart by its name alone. */
  if (ext === "board") return "board";
  /* Last, immediately before the fallback. Mechanically the position is free — CODE_EXT is disjoint
     from every set above — but last is the only position from which a reader can see at a glance
     that this branch ADDS a case and changes no existing answer. */
  if (CODE_EXT.has(ext)) return "code";
  return "unsupported";
}

export const isNotebookPath = (path: string): boolean => documentKindFor(path) === "notebook";

/** The ceiling a read of this file is held to: its kind's, or every other document's. */
export const documentMaxBytes = (path: string): number => {
  const kind = documentKindFor(path);
  return kind === "code" ? CODE_MAX_BYTES : kind === "notebook" ? NOTEBOOK_MAX_BYTES : kind === "html" ? GUIDE_MAX_BYTES : DOCUMENT_MAX_BYTES;
};

/** One of these ceilings as a person reads it: "16 MB". */
export const megabytes = (bytes: number): string => `${bytes / (1024 * 1024)} MB`;

/** The kinds Download as PDF prints: the text the documents pane draws, as prose, a table or code. A
 *  guide (`html`) is left out because it is drawn by its own scripts, and the print window runs none. */
const PDF_KINDS: ReadonlySet<DocumentKind> = new Set<DocumentKind>(["doc", "slides", "latex", "sheet", "code"]);
export const printsAsPdf = (path: string): boolean => PDF_KINDS.has(documentKindFor(path));

/**
 * Second pass, once the text exists: a `.md` whose YAML front-matter sets `marp: true` is a deck, not
 * a document. Only ever promotes `doc` → `slides`; every other kind is returned untouched, so this is
 * safe to call unconditionally after a read.
 *
 * The front-matter must be the very first thing in the file (Marp's own rule), so the scan is bounded
 * to the leading block rather than searching the whole document — a `marp: true` line quoted inside a
 * code fence halfway down a report must not silently turn it into a presentation.
 */
export function refineDocumentKind(kind: DocumentKind, text: string): DocumentKind {
  if (kind !== "doc") return kind;
  const m = /^---\r?\n([\s\S]*?)\r?\n---(\r?\n|$)/.exec(text);
  const frontMatter = m?.[1];
  if (frontMatter === undefined) return kind;
  return /^\s*marp\s*:\s*true\s*$/m.test(frontMatter) ? "slides" : kind;
}

/**
 * The extension a rename has to preserve: `md`, `csv`, and — because `documentKindFor` reads them as
 * one unit — `slides.md` and `deck.md` whole.
 *
 * Splitting on the last dot alone would turn `Q3.slides.md` into `Q3.slides` plus `md`, and renaming
 * it would quietly demote a deck to a document. Everything else keeps the last-dot rule, so
 * `Q3.review.md` renames its stem (`Q3.review`) and not just its first segment.
 */
export function documentExtension(path: string): string {
  const name = path.split("/").pop() ?? path;
  const compound = /\.((?:slides|deck)\.(?:md|markdown))$/i.exec(name);
  if (compound) return compound[1]!.toLowerCase();
  const dot = name.lastIndexOf(".");
  return dot > 0 ? name.slice(dot + 1) : "";
}

/** The name without the extension `documentExtension` would keep — what a rename actually edits. */
export function documentStem(path: string): string {
  const name = path.split("/").pop() ?? path;
  const ext = documentExtension(path);
  return ext ? name.slice(0, name.length - ext.length - 1) : name;
}

/**
 * The first free `<base>.<ext>`, `<base> 2.<ext>`, `<base> 3.<ext>` … given what is already there.
 *
 * This exists so a new document can be CREATED before it is named. Asking for a name up front makes
 * the first thing a user does in a document app a form field for a file that does not exist yet, and
 * it is the wrong question at the wrong time: the name is obvious afterwards and rarely obvious
 * before. Realm hands out "Untitled document" and lets the name be edited in place, which needs this
 * to answer "what is free" without a round trip per guess.
 */
export function freeFileName(base: string, ext: string, taken: Iterable<string>): string {
  // Case-insensitively, because macOS filesystems are: "Untitled document.md" and "untitled
  // document.md" are the same file, and offering the second as free would fail the create.
  const used = new Set([...taken].map((n) => n.toLowerCase()));
  const nth = (i: number) => `${i === 1 ? base : `${base} ${i}`}.${ext}`;
  for (let i = 1; ; i++) if (!used.has(nth(i).toLowerCase())) return nth(i);
}

/** The starting content for each kind, used by `documents.createFile`. */
export function documentTemplate(kind: DocumentKind, title: string): string {
  switch (kind) {
    case "doc": return `# ${title}\n\n`;
    case "sheet": return "A,B,C\n,,\n";
    case "slides": return `---\nmarp: true\n---\n\n# ${title}\n\n---\n\n## Next slide\n`;
    case "latex": return `\\documentclass{article}\n\n\\title{${title}}\n\\author{}\n\n\\begin{document}\n\\maketitle\n\n\\end{document}\n`;
    case "html": return guideTemplate(title);
    default: return "";
  }
}

/**
 * The starting content for a study guide (Plan 22 W1): a self-contained page that already uses the
 * guide runtime's markup (`rg-quiz`, `rg-steps`, `rg-reveal`), so the first thing an author sees is
 * a working quiz rather than an empty body. The runtime and stylesheet are NOT linked here — the
 * preview server injects them when it serves the file, so the file stays portable: opened in any
 * browser it is a plain, readable page, just without the interactive parts.
 */
export function guideTemplate(title: string): string {
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="realm-helpers" content="katex">
<title>${escapeHtml(title)}</title>
</head>
<body>
<main class="rg-guide">
<h1>${escapeHtml(title)}</h1>
<p class="rg-lede">One-paragraph orientation: what this guide covers and what you should be able to do afterwards.</p>

<section class="rg-quiz" data-topic="${slugify(title) || "topic"}">
<h2>Check yourself</h2>
<div class="rg-question" data-answer="b">
<p>Replace this with a question.</p>
<ol class="rg-options">
<li>A wrong option</li>
<li>The right option</li>
<li>Another wrong option</li>
</ol>
<div class="rg-explain">Why the right option is right.</div>
</div>
<button class="rg-check">Check answers</button>
</section>

<footer class="rg-sources">
<h2>Sources</h2>
<ul><li>Which lecture, slide deck or notes this guide was built from.</li></ul>
</footer>
</main>
</body>
</html>
`;
}

function escapeHtml(s: string): string {
  return s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);
}

/** A filesystem- and id-safe lowercase slug: letters, digits and single hyphens. Empty for input
 *  with no word characters, so callers must supply their own fallback. */
export function slugify(s: string): string {
  return s.toLowerCase().normalize("NFKD").replace(/[\u0300-\u036f]/g, "")
    .replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 64);
}

// ---------------------------------------------------------------------------------------------------
// Guide progress (Plan 22 W1)
//
// A guide's quiz results live in a SIDECAR next to the guide — `.<name>.progress.json` — the same
// ignorable-sidecar convention Plan 17 chose for sheet metadata: the guide itself stays a clean,
// portable HTML file, and a consumer that ignores the sidecar still has a correct document. The
// sandboxed frame has no storage of its own (an opaque origin has no localStorage), so the runtime
// reports through postMessage and the pane writes the sidecar over RPC.

export const GUIDE_PROGRESS_MAX_ATTEMPTS = 50;

export const GuideAttemptSchema = z.object({ at: z.number().int(), correct: z.number().int().nonnegative(), total: z.number().int().positive() });
export type GuideAttempt = z.infer<typeof GuideAttemptSchema>;

/** Per-topic history, newest last. `best` is derived on write so a reader never has to fold. */
export const GuideTopicProgressSchema = z.object({
  attempts: z.array(GuideAttemptSchema),
  best: z.number().min(0).max(1),
  last: z.number().min(0).max(1),
});
export type GuideTopicProgress = z.infer<typeof GuideTopicProgressSchema>;

/** How much a guide may keep in its `localStorage` (and, separately, its `sessionStorage`), counted in
 *  characters of keys and values. A browser gives an origin about five million; a guide is one page,
 *  and what it keeps is written into a sidecar beside it, so a fifth of that. */
export const GUIDE_STORAGE_MAX_CHARS = 1_000_000;

/** A guide's own `localStorage`, as it last left it. */
export const GuideStorageSchema = z.record(z.string(), z.string())
  .refine((s) => Object.entries(s).reduce((n, [k, v]) => n + k.length + v.length, 0) <= GUIDE_STORAGE_MAX_CHARS, "a guide's storage is limited to a million characters");

export const GuideProgressSchema = z.object({
  version: z.literal(1),
  topics: z.record(z.string(), GuideTopicProgressSchema),
  /** What the guide kept in `localStorage` — the frame's origin is opaque and has none of its own, so
   *  the runtime stands one in and the pane writes it here, where it outlives the app as a browser's
   *  would. Absent until a guide keeps something. */
  storage: GuideStorageSchema.optional(),
});
export type GuideProgress = z.infer<typeof GuideProgressSchema>;

export const emptyGuideProgress = (): GuideProgress => ({ version: 1, topics: {} });

/**
 * What a guide was in the middle of, as its runtime reports it (`guide-runtime.ts`): the answers
 * picked and typed, quizzes checked, step-throughs, flipped cards and open sections (`widgets`, each
 * keyed by a signature of the markup it was taken from, so a rewritten widget is never restored
 * onto), the guide's own route (`hash`) and reading position (`top`), and the storage the runtime
 * stands in for the one the opaque frame lacks. The pane keeps it per guide and hands it back.
 */
export type GuideState = {
  v: 1;
  hash?: string;
  top?: number;
  local?: Record<string, string>;
  session?: Record<string, string>;
  widgets?: Record<string, unknown>;
};

/** The tag on the envelope a guide's frame is created with (its `name`), so the runtime knows the
 *  window name it reads is Realm's hand-off and not a name the guide gave itself. */
export const GUIDE_STATE_MARK = "realm-guide-state";

/** The most a guide's whole state may come to, serialized: both storages at their limit, and room for
 *  the widgets. Anything larger is not a state Realm will hold for it. */
export const GUIDE_STATE_MAX_CHARS = 2 * GUIDE_STORAGE_MAX_CHARS + 200_000;

/** `guides/cache.html` → `guides/.cache.html.progress.json`. Hidden (dot-prefixed) so the file
 *  picker never lists it and a directory of guides reads as a directory of guides. */
export function progressSidecarPath(guidePath: string): string {
  const i = guidePath.lastIndexOf("/");
  const dir = i >= 0 ? guidePath.slice(0, i + 1) : "";
  const name = guidePath.slice(i + 1);
  return `${dir}.${name}.progress.json`;
}

/** Fold one attempt in. Pure, returns a new object; the history is capped so a sidecar cannot grow
 *  without bound under a guide someone retakes every day for a semester. */
export function recordGuideAttempt(p: GuideProgress, topic: string, attempt: GuideAttempt): GuideProgress {
  const prev = p.topics[topic] ?? { attempts: [], best: 0, last: 0 };
  const attempts = [...prev.attempts, attempt].slice(-GUIDE_PROGRESS_MAX_ATTEMPTS);
  const score = attempt.correct / attempt.total;
  // Spread, so what else the sidecar holds — the guide's own storage — rides through an attempt.
  return { ...p, version: 1, topics: { ...p.topics, [topic]: { attempts, best: Math.max(prev.best, score), last: score } } };
}

/** Topics whose LAST attempt scored under `threshold` — what "review what you got wrong" reads. */
export function weakTopics(p: GuideProgress, threshold = 0.8): string[] {
  return Object.entries(p.topics).filter(([, t]) => t.last < threshold).map(([k]) => k).sort();
}

/**
 * Tools whose input names a file the agent WROTE.
 *
 * Shared rather than re-listed, because two places now branch on it and they must not drift: the
 * transcript's own summary (what a session produced) and the server's document surfacing (what to
 * show the user). A tool missing from one list and present in the other would mean a file that
 * appears in the summary but never opens, or the reverse.
 */
export const WRITE_TOOL_NAMES: ReadonlySet<string> = new Set([
  "Write", "Edit", "MultiEdit", "NotebookEdit", "apply_patch", "create_file", "str_replace_editor",
  // Codex's built-in image tool, as the adapter names it: its input carries the PNG's saved path.
  "image_generation",
]);

/** The `file_path` / `path` an input carries, whatever the harness calls it. Null when the tool did
 *  not name one — which is most tools, and is why this returns rather than throws. */
export function writtenPathOf(input: Record<string, unknown>): string | null {
  for (const key of ["file_path", "filePath", "path", "notebook_path"]) {
    const v = input[key];
    if (typeof v === "string" && v.trim() !== "") return v;
  }
  return null;
}

/**
 * Should Realm open this written file in the documents pane?
 *
 * Only a kind the pane can actually render, which is the whole point — opening a `.ts` in a
 * documents pane would put source code behind a rich-text editor, and opening a `.zip` would open
 * nothing. A `WRITE` (a file that did not exist) rather than an `Edit`, because an agent editing
 * twenty files during a refactor must not open twenty tabs; a document it CREATED is the case where
 * the user asked for a document and would like to see it.
 */
export function shouldSurfaceWrite(toolName: string, input: Record<string, unknown>): string | null {
  if (toolName !== "Write" && toolName !== "create_file") return null;
  const path = writtenPathOf(input);
  if (path === null) return null;
  const kind = documentKindFor(path);
  /* `code` is excluded alongside `unsupported`, and deliberately so even though Realm now HAS a code
     editor to open it in. Surfacing is for the case where someone asked for a document and would
     like to see it; an agent writing source files is the ordinary business of a coding tool, and a
     tab per file would bury the session it came from under its own output. Opening one is a ⌘P away
     when the user actually wants it — which is the difference between a document and a side effect. */
  return kind === "unsupported" || kind === "code" ? null : path;
}
