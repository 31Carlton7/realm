import type { CallToolResult, Tool } from "@modelcontextprotocol/sdk/types.js";
import { GUIDES_DIR, LECTURES_DIR, isSecretPath, isVideoFile, newId, progressSidecarPath, weakTopics, type DocumentEntry, type FindRun, type GuideProgress, type PdfShow } from "@realm/contracts";
import type { ProviderCallContext, RealmToolProvider } from "../mcp/gateway";
import { clip, err, head, ok } from "../mcp/tool-result";
import type { McpService } from "../mcp/service";
import { searchDocs, SEARCH_MAX_LIMIT } from "./docs-search";
import { namedFile } from "./paths";
import type { PaperCompile } from "../latex/compile-record";
import { quoteOnPage, type TextExtractor } from "./text-extract";

export const DOCS_PROVIDER_NAME = "realm-docs";

/** A page of `docs_read`, in lines and in characters — the second so a file of very long lines (a
 *  minified page, one PDF paragraph per line) still answers in a page an agent can hold. */
const READ_LINES = 200;
const READ_LINES_MAX = 1_000;
const READ_CHARS_MAX = 40_000;
/** How much of one line a page shows; the rest is read with `column`, a page's worth at a time. */
const LINE_MAX = 2_000;

/**
 * The `realm-docs` gateway provider (Plan 22 W2): the agent tool surface over a space's documents.
 *
 * Small on purpose, following Plan 17 W6's rule — anything a file edit can do is NOT a tool here.
 * An agent writes a guide or extends lecture notes with its own Write/Edit tools and the pane shows
 * the result live. What files cannot express is the three things below:
 *
 *   - `docs_search`   — what the course folder says about something: every lecture, guide, deck
 *                       (PDF text included) that mentions the query, ranked, with snippets. This is
 *                       what lets a session in EE 457 cite lecture 4 instead of guessing.
 *   - `docs_open`     — put a file on the user's screen ("look at this guide", "here is the render").
 *                       Surfaces the documents pane and opens the tab — any file the agent can name,
 *                       inside the space's folder or not, a video in Realm's player — and touches
 *                       nothing on disk. Given a page, a PDF opens there, or an open one moves there.
 *   - `docs_mark`:    mark a page of a PDF for now: a quote highlighted, a note, a box. Held by the
 *                       viewer only, never written anywhere.
 *   - `docs_reveal`   — select a file in the Finder, for the "where did it put it" an agent was
 *                       answering with "I can't open Finder for you".
 *   - `docs_progress` — a guide's quiz history from its sidecar, so "make me a review guide for
 *                       what I keep getting wrong" has data behind it.
 *
 * Plus `docs_list`, because a search needs a folder name to scope to and "what lectures exist" is
 * a question every wrap-up pass asks first; `docs_read`, a bounded read of one file by line — a
 * deck's text included, which no shell tool gives an agent — so a search hit can be read past its
 * snippet; and `docs_state`, which files the user has open in the Documents pane and which one they
 * are looking at, which agents were reading out of Realm's database by hand. All are read-only
 * except `docs_open` and `docs_reveal`, which change only what is on screen — none prompts for
 * permission.
 */
export type DocsAgentToolsDeps = {
  mcp: Pick<McpService, "providerEnabled">;
  extractor: TextExtractor;
  /** The space's primary checkout — where lectures/ and guides/ live. Null when the space is gone. */
  rootForSpace(spaceId: string): string | null;
  /** `DocumentService.list` over the space's primary workspace (creating the workspace if needed). */
  listForSpace(spaceId: string, dir: string): Promise<DocumentEntry[]>;
  /** `DocumentService.openPath` — the same call the store makes. */
  openPath(p: { spaceId: string; environmentId?: string; path: string; base?: string; openedBy?: string; pdf?: PdfShow }): Promise<{ documentsId: string; itemId: string; environmentId: string; path: string }>;
  /** `DocumentService.clearPdfMarks`: a session's marks off a PDF wherever it is open, opening nothing. */
  clearPdfMarks(spaceId: string, abs: string, by: string): void;
  /** Where the calling session stands: its checkout and its working directory, which a relative path
   *  it writes is relative to. Null for a session Realm no longer has. */
  placeOf(sessionId: string): { environmentId: string; cwd: string } | null;
  /** Select a file in the Finder (main's `open -R` on a Mac). */
  reveal(abs: string): Promise<void>;
  /** A guide's sidecar (empty when none). */
  progressForSpace(spaceId: string, path: string): Promise<GuideProgress>;
  /** One file of the space as text — a PDF's text layer for a PDF — by a path relative to the space's
   *  folder or absolute inside it. `text` is null for a file this cannot read as text (an image, one
   *  past the size ceiling). Throws for a path outside the folder or a file that is not there. */
  readForSpace(spaceId: string, path: string): Promise<{ path: string; text: string | null }>;
  /** The space's Documents panes: their folder, the files open as tabs, and the one showing. */
  panesForSpace(spaceId: string): { title: string; root: string | null; openPaths: string[]; activePath: string | null }[];
  /** The last compile of each LaTeX paper in the space (`LatexService.compilesForSpace`). */
  latexForSpace?(spaceId: string): PaperCompile[];
  /** A PDF's page count and the runs of text on one page (from 1); null runs past the end. */
  pdfPage(abs: string, page: number): Promise<{ pages: number; runs: FindRun[] | null }>;
};

export function createDocsAgentProvider(d: DocsAgentToolsDeps): RealmToolProvider {
  return {
    name: DOCS_PROVIDER_NAME,
    async tools(ctx: ProviderCallContext): Promise<Tool[]> {
      if (!d.mcp.providerEnabled(ctx.spaceId, DOCS_PROVIDER_NAME)) return [];
      return TOOLS;
    },
    async call(ctx: ProviderCallContext, tool: string, args: unknown): Promise<CallToolResult> {
      if (!d.mcp.providerEnabled(ctx.spaceId, DOCS_PROVIDER_NAME))
        return err(`the ${DOCS_PROVIDER_NAME} tools are disabled for this space — mcp.setProviderEnabled turns them back on.`);
      const handler = HANDLERS[tool];
      if (!handler) return err(`unknown tool "${tool}" — this provider has: ${TOOLS.map((t) => t.name).join(", ")}`);
      try {
        return await handler(d, ctx, (args ?? {}) as Record<string, unknown>);
      } catch (e) {
        return err(e instanceof Error ? e.message : String(e));
      }
    },
  };
}

const TOOLS: Tool[] = [
  {
    name: "docs_search",
    description: `Search this space's folder — lecture notes, study guides, slide decks and problem sets (PDF text included) — for files mentioning every word of the query. Returns ranked paths with snippets. Use it before answering a question about the course so the answer cites what the course actually said. Read-only.`,
    inputSchema: {
      type: "object",
      properties: {
        query: { type: "string", description: "words to find; every word must appear" },
        dir: { type: "string", description: `folder to scope to, e.g. "${LECTURES_DIR}" or "${GUIDES_DIR}" (default: whole space)` },
        limit: { type: "number", description: `max hits (default 10, max ${SEARCH_MAX_LIMIT})` },
      },
      required: ["query"], additionalProperties: false,
    },
  },
  {
    name: "docs_list",
    description: `List a folder of this space (default: the root). Lectures live in "${LECTURES_DIR}/", guides in "${GUIDES_DIR}/". Read-only.`,
    inputSchema: { type: "object", properties: { dir: { type: "string" } }, additionalProperties: false },
  },
  {
    name: "docs_open",
    description: "Show a file in the user's Documents pane, beside your session — a guide you just wrote, a report, a render or a recording you made. Any file you can name opens, inside the space folder or not (/tmp, ~/Downloads, another checkout): documents in their editor, PDFs and pictures as previews, and videos (.mp4, .mov, .webm, .m4v, .mkv, .avi) in Realm's own video player, which is where videos open in Realm. Use it instead of `open` or QuickTime, and instead of telling the user you cannot show them a file. Path: absolute, ~/…, a file:// URL, or relative to your working directory. Opens a tab; changes nothing on disk. For a PDF, `page` shows that page, and moves a PDF that is already open there without reopening it.",
    inputSchema: {
      type: "object",
      properties: { path: { type: "string" }, page: { type: "number", description: "PDF only: the page to show, from 1" } },
      required: ["path"], additionalProperties: false,
    },
  },
  {
    name: "docs_mark",
    description: "Mark a page of a PDF for the user while you talk about it, and show that page: `quote` highlights a passage of the page's text, `note` puts a short plain-text note beside it, `box` draws round an area (a figure, a scan) in fractions of the page from its top-left. Marks are temporary: never written to the file or saved, gone when the file closes or Realm restarts, and the user can clear them. `clear: true` alone removes the marks you made on this file.",
    inputSchema: {
      type: "object",
      properties: {
        path: { type: "string" },
        page: { type: "number", description: "the page, from 1" },
        quote: { type: "string", description: "text on that page to highlight, as it reads" },
        note: { type: "string", description: "a short note shown beside the mark" },
        box: {
          type: "object", description: "an area, in fractions of the page: x and y its top-left, w and h its size, each 0 to 1",
          properties: { x: { type: "number" }, y: { type: "number" }, w: { type: "number" }, h: { type: "number" } },
          required: ["x", "y", "w", "h"], additionalProperties: false,
        },
        clear: { type: "boolean", description: "remove your marks on this file instead" },
      },
      required: ["path"], additionalProperties: false,
    },
  },
  {
    name: "docs_reveal",
    description: "Select a file or folder in the Finder, so the user sees where it is — anything you can name, inside the space folder or not. Path: absolute, ~/…, a file:// URL, or relative to your working directory. Use it instead of telling the user you cannot open the Finder. Changes nothing on disk.",
    inputSchema: { type: "object", properties: { path: { type: "string" } }, required: ["path"], additionalProperties: false },
  },
  {
    name: "docs_read",
    description: `Read one file of this space's folder as text, a page of lines at a time, numbered — notes, a guide's source, a CSV, and a PDF's text (slides, problem sets), which your own file tools cannot read. Path is relative to the space folder, or absolute inside it. Read-only.`,
    inputSchema: {
      type: "object",
      properties: {
        path: { type: "string", description: "the file, e.g. \"lectures/04.md\" or a path docs_search returned" },
        offset: { type: "number", description: "the first line to read, from 1 (default 1)" },
        limit: { type: "number", description: `how many lines (default ${READ_LINES}, max ${READ_LINES_MAX})` },
        column: { type: "number", description: `where to start in the first line, from 1 (default 1) — for the rest of a line longer than ${LINE_MAX} characters` },
      },
      required: ["path"], additionalProperties: false,
    },
  },
  {
    name: "docs_state",
    description: "What the user has open in this space's Documents pane: the files open as tabs and the one they are looking at, and how each LaTeX paper's last compile went, with its errors by file and line. Use it to know which file \"this\" is, and whether a paper compiles. Read-only.",
    inputSchema: { type: "object", properties: {}, additionalProperties: false },
  },
  {
    name: "docs_progress",
    description: "A study guide's quiz history (best and last score per topic, attempts) from its progress sidecar, plus which topics are weak. Use it to target a review guide. Read-only.",
    inputSchema: { type: "object", properties: { path: { type: "string", description: "the guide's .html path" } }, required: ["path"], additionalProperties: false },
  },
];

type Handler = (d: DocsAgentToolsDeps, ctx: ProviderCallContext, a: Record<string, unknown>) => Promise<CallToolResult>;

const str = (v: unknown): string => (typeof v === "string" ? v : "");
const isPdf = (path: string): boolean => /\.pdf$/i.test(path);

/** The file `docs_open` would open, read as it reads it: from where the session stands, and a rooted
 *  path that names nothing tried once more as the space's own. */
async function fileOf(d: DocsAgentToolsDeps, ctx: ProviderCallContext, path: string): Promise<string | null> {
  const base = d.placeOf(ctx.sessionId)?.cwd ?? d.rootForSpace(ctx.spaceId);
  if (!base) return null;
  const found = await namedFile(path, base) ?? (path.startsWith("/") ? await namedFile(path.replace(/^\/+/, ""), d.rootForSpace(ctx.spaceId) ?? base) : null);
  return found?.isFile ? found.abs : null;
}

/** The page an agent named (from 1), checked against the PDF: its runs of text, or an error naming the count. */
async function pageOf(d: DocsAgentToolsDeps, abs: string, path: string, page: unknown): Promise<{ runs: FindRun[] } | { error: string }> {
  if (typeof page !== "number" || !Number.isInteger(page)) return { error: "page must be a whole number, from 1" };
  if (isSecretPath(abs)) return { error: `${path} is in a place that holds secrets, so Realm does not read it` };
  const r = await d.pdfPage(abs, page);
  if (r.runs === null) return { error: `${path} has ${r.pages} page${r.pages === 1 ? "" : "s"}, so there is no page ${page}. Nothing was changed.` };
  return { runs: r.runs };
}
const SNIPPET_MAX = 240;

const HANDLERS: Record<string, Handler> = {
  async docs_search(d, ctx, a) {
    const query = str(a.query).trim();
    if (!query) return err("query is required");
    const root = d.rootForSpace(ctx.spaceId);
    if (!root) return err("this space has no folder");
    const limit = typeof a.limit === "number" && Number.isFinite(a.limit) ? a.limit : undefined;
    const dir = str(a.dir).replace(/^\/+|\/+$/g, "");
    const res = await searchDocs(root, query, d.extractor, { dir: dir || undefined, limit });
    if (res.hits.length === 0) {
      return ok(`No file under ${dir || "the space folder"} mentions all of: ${query}. (${res.scanned} files scanned${res.truncated ? ", scan truncated" : ""}.)`);
    }
    const lines = res.hits.map((h, i) => {
      const snip = h.snippet.map((s) => (s.match ? `[${s.text}]` : s.text)).join("").replace(/\s+/g, " ");
      return `${i + 1}. ${h.path}${h.kind === "pdf" ? " (pdf)" : ""}\n   ${clip(snip, SNIPPET_MAX)}`;
    });
    const note = res.truncated ? `\n(scan truncated at the file cap; narrow with dir)` : "";
    return ok(`${res.hits.length} hit${res.hits.length === 1 ? "" : "s"} for "${query}" (${res.scanned} files scanned):\n${lines.join("\n")}${note}`);
  },
  async docs_list(d, ctx, a) {
    const dir = str(a.dir).replace(/^\/+|\/+$/g, "");
    const entries = await d.listForSpace(ctx.spaceId, dir);
    if (entries.length === 0) return ok(`${dir || "/"} is empty`);
    return ok(entries.map((e) => (e.isDir ? `${e.path}/` : `${e.path} (${e.size} bytes)`)).join("\n"));
  },
  async docs_open(d, ctx, a) {
    const path = str(a.path).trim();
    if (!path) return err("path is required");
    let pdf: PdfShow | undefined;
    if (a.page !== undefined) {
      if (!isPdf(path)) return err("page is for a PDF; this file is not one");
      const abs = await fileOf(d, ctx, path);
      if (abs) {
        const p = await pageOf(d, abs, path, a.page);
        if ("error" in p) return err(p.error);
        pdf = { page: (a.page as number) - 1 };
      }
    }
    // From where the session stands, in its own checkout: a worktree's file is that worktree's tab.
    const place = d.placeOf(ctx.sessionId);
    const open = (p: string) => d.openPath({ spaceId: ctx.spaceId, ...(place ? { environmentId: place.environmentId, base: place.cwd } : {}), path: p, openedBy: ctx.sessionId, ...(pdf ? { pdf } : {}) });
    let r;
    try { r = await open(path); } catch (e) {
      // This tool once took paths "relative to the space folder", and agents wrote them `/lectures/…`:
      // a rooted path that names nothing on disk is tried once more as the space's own.
      if (!path.startsWith("/") || (e as { code?: unknown }).code !== "NOT_FOUND") throw e;
      r = await open(path.replace(/^\/+/, ""));
    }
    const shown = isVideoFile(r.path) ? "in Realm's video player, in the Documents pane" : "in the Documents pane";
    const at = pdf?.page !== undefined ? ` at page ${pdf.page + 1}` : "";
    return ok(`Opened ${r.path}${at} ${shown} beside your session (workspace ${r.documentsId}).`);
  },
  async docs_mark(d, ctx, a) {
    const path = str(a.path).trim();
    if (!path) return err("path is required");
    if (!isPdf(path)) return err("docs_mark marks PDFs; this file is not one");
    const abs = await fileOf(d, ctx, path);
    if (!abs) return err(`nothing is at ${path}`);
    if (a.clear === true) {
      d.clearPdfMarks(ctx.spaceId, abs, ctx.sessionId);
      return ok(`Your marks on ${path} are cleared.`);
    }
    const p = await pageOf(d, abs, path, a.page);
    if ("error" in p) return err(p.error);
    const quote = str(a.quote).trim(), note = str(a.note).trim();
    const box = a.box as { x?: unknown; y?: unknown; w?: unknown; h?: unknown } | undefined;
    if (!quote && !note && !box) return err("give a quote, a note or a box to mark (or clear: true)");
    if (box) {
      const [x, y, w, h] = [box.x, box.y, box.w, box.h].map((v) => (typeof v === "number" ? v : NaN));
      if (![x, y, w, h].every((v) => v! >= 0 && v! <= 1) || w! <= 0 || h! <= 0 || x! + w! > 1.001 || y! + h! > 1.001)
        return err("box takes fractions of the page: x, y, w and h from 0 to 1, with w and h above 0 and the box inside the page");
    }
    if (quote && !quoteOnPage(p.runs, quote)) {
      const hint = p.runs.some((r) => r.str.trim()) ? "Quote the words as they read there, or mark a box instead." : "That page has no text (a scan?): mark a box instead.";
      return err(`"${quote}" is not on page ${a.page} of ${path}. Nothing was marked. ${hint}`);
    }
    const page = (a.page as number) - 1;
    const mark = {
      id: newId(), by: ctx.sessionId, page,
      ...(quote ? { quote } : {}), ...(note ? { note } : {}),
      ...(box ? { box: { x: box.x as number, y: box.y as number, w: box.w as number, h: box.h as number } } : {}),
    };
    const place = d.placeOf(ctx.sessionId);
    await d.openPath({ spaceId: ctx.spaceId, ...(place ? { environmentId: place.environmentId, base: place.cwd } : {}), path: abs, openedBy: ctx.sessionId, pdf: { page, mark } });
    const what = [quote && "the quote highlighted", box && "a box", note && "your note"].filter(Boolean).join(", ");
    return ok(`Marked page ${a.page} of ${path} with ${what}, in the Documents pane beside your session (shown when your session is). The mark is temporary; docs_mark with clear: true removes yours.`);
  },
  async docs_reveal(d, ctx, a) {
    const path = str(a.path).trim();
    if (!path) return err("path is required");
    const base = d.placeOf(ctx.sessionId)?.cwd ?? d.rootForSpace(ctx.spaceId);
    if (!base) return err("this space has no folder");
    const found = await namedFile(path, base);
    if (!found) return err(`nothing is at ${path} (read from ${base}).`);
    await d.reveal(found.abs);
    return ok(`${found.abs} is selected in a Finder window.`);
  },
  async docs_read(d, ctx, a) {
    const path = str(a.path);
    if (!path) return err("path is required");
    const whole = (n: unknown, fallback: number) => (typeof n === "number" && Number.isFinite(n) ? Math.floor(n) : fallback);
    const offset = Math.max(1, whole(a.offset, 1));
    const limit = Math.min(READ_LINES_MAX, Math.max(1, whole(a.limit, READ_LINES)));
    const column = Math.max(1, whole(a.column, 1));
    let file;
    try { file = await d.readForSpace(ctx.spaceId, path); } catch (e) { return err(`${e instanceof Error ? e.message : String(e)} — docs_list shows the files in this space's folder.`); }
    if (file.text === null) return err(`${file.path} cannot be read as text — it is an image or another binary file, or too large. docs_open shows it to the user in the Documents pane.`);
    const lines = file.text.split(/\r?\n/);
    if (lines.length > 1 && lines.at(-1) === "") lines.pop();
    if (offset > lines.length) return ok(`${file.path} has ${lines.length} line${lines.length === 1 ? "" : "s"}, so there is nothing from line ${offset}.`);
    const out: string[] = [];
    let used = 0, last = offset - 1;
    for (let i = offset - 1; i < Math.min(lines.length, offset - 1 + limit); i++) {
      // Read on from `column`: that first line then has a whole page to itself.
      const from = i === offset - 1 ? column - 1 : 0;
      const rest = lines[i]!.slice(from);
      const shown = head(rest, from > 0 ? READ_CHARS_MAX : LINE_MAX);
      const goesOn = shown.length < rest.length ? ` … line ${i + 1} goes on: docs_read with offset ${i + 1}, column ${from + shown.length + 1}.` : "";
      const line = `${String(i + 1).padStart(5)}| ${shown}${goesOn}`;
      if (used + line.length > READ_CHARS_MAX && out.length > 0) break;
      out.push(line); used += line.length + 1; last = i + 1;
    }
    const more = last < lines.length ? `\nMore: docs_read with offset ${last + 1}.` : "";
    return ok(`${file.path} — lines ${offset}–${last} of ${lines.length}:\n${out.join("\n")}${more}`);
  },
  async docs_state(d, ctx) {
    const panes = d.panesForSpace(ctx.spaceId);
    if (panes.length === 0) return ok("This space has no Documents pane yet. docs_open opens a file in one.");
    const blocks = panes.map((p) => {
      const tabs = p.openPaths.length === 0 ? "  no files open" : p.openPaths.map((t) => `  - ${t}${t === p.activePath ? " (showing)" : ""}`).join("\n");
      return `Documents pane "${p.title}"${p.root ? ` over ${p.root}` : ""}:\n${tabs}`;
    });
    const papers = d.latexForSpace?.(ctx.spaceId) ?? [];
    if (papers.length > 0) blocks.push(`LaTeX papers, as last compiled:\n${papers.map(paperLines).join("\n")}`);
    return ok(`${blocks.join("\n")}\nWhether a pane is on screen: workspace_state.`);
  },
  async docs_progress(d, ctx, a) {
    const path = str(a.path).replace(/^\/+/, "");
    if (!path) return err("path is required");
    const p = await d.progressForSpace(ctx.spaceId, path);
    const topics = Object.entries(p.topics);
    if (topics.length === 0) return ok(`No attempts recorded for ${path} yet (sidecar: ${progressSidecarPath(path)}).`);
    const pct = (x: number) => `${Math.round(x * 100)}%`;
    const lines = topics.map(([t, v]) => `- ${t}: best ${pct(v.best)}, last ${pct(v.last)}, ${v.attempts.length} attempt${v.attempts.length === 1 ? "" : "s"}`);
    const weak = weakTopics(p);
    return ok(`${path}\n${lines.join("\n")}\nWeak topics (last < 80%): ${weak.length ? weak.join(", ") : "none"}`);
  },
};

const PAPER_ERRORS_SHOWN = 10;
const COMPILE_WORDS: Record<PaperCompile["state"], string> = { ok: "compiles", failed: "fails", timeout: "ran out of time", superseded: "was stopped for a newer compile" };

function paperLines(p: PaperCompile): string {
  const title = `  - ${p.main}: ${COMPILE_WORDS[p.state]}`;
  const errors = p.errors.slice(0, PAPER_ERRORS_SHOWN).map((e) => `    ${e.file ?? p.main}${e.line ? `:${e.line}` : ""}: ${e.plainMessage}`);
  const more = p.errors.length > PAPER_ERRORS_SHOWN ? [`    and ${p.errors.length - PAPER_ERRORS_SHOWN} more`] : [];
  return [title, ...errors, ...more].join("\n");
}
