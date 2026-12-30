import { z } from "zod";

/**
 * What a `.tex` file says about the paper it is part of: its headings, floats and bibliography in the
 * order they come, the files it pulls in, and the works it cites. Read by the server for every file of
 * a paper as it is on disk, and by the window for the open file as it is typed, so both agree.
 *
 * Line by line, with comments cut. A file is untrusted and may be one long line, so every pattern below
 * bounds what it repeats and the time stays in step with the file's length.
 */

/** A file another one pulls in, as `main-file.ts` resolves it: `\input`, `\include`, `\subfile`, and
 *  the import package's `\import{dir}{file}` (relative to the folder it names, or with `sub`, to the
 *  file that names it). */
export const TexRefSchema = z.union([
  z.object({ kind: z.enum(["input", "include", "subfile"]), name: z.string() }),
  z.object({ kind: z.literal("import"), dir: z.string(), name: z.string(), relative: z.boolean() }),
]);
export type TexRef = z.infer<typeof TexRefSchema>;

/** `section`: `level` is 0 for \part, 1 \chapter, 2 \section, 3 \subsection, 4 \subsubsection.
 *  `include`: `file` is filled in by the server, relative to the paper's folder, null when it found
 *  nothing it may read. */
export const TexOutlineItemSchema = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("section"), line: z.number().int().positive(), level: z.number().int().min(0).max(4), title: z.string(), numbered: z.boolean() }),
  z.object({ kind: z.literal("float"), line: z.number().int().positive(), float: z.enum(["figure", "table"]), title: z.string() }),
  z.object({ kind: z.literal("abstract"), line: z.number().int().positive() }),
  z.object({ kind: z.literal("references"), line: z.number().int().positive() }),
  z.object({ kind: z.literal("appendix"), line: z.number().int().positive() }),
  z.object({ kind: z.literal("include"), line: z.number().int().positive(), ref: TexRefSchema, file: z.string().nullable().optional() }),
]);
export type TexOutlineItem = z.infer<typeof TexOutlineItemSchema>;

export type TexFacts = {
  items: TexOutlineItem[];
  /** Distinct citation keys, first seen first. */
  cites: string[];
  /** `\includegraphics` names, as written. */
  graphics: { name: string; line: number }[];
  /** Bibliography files, as written (`refs` or `refs.bib`). */
  bibs: { name: string; line: number }[];
};

/** Past this many outline items a file's further ones are not listed. */
export const TEX_ITEMS_PER_FILE = 300;
const TITLE_CHARS = 160;
/** How far a title's braces are followed before it is cut. */
const TITLE_SOURCE_CHARS = 400;
const CITES_PER_FILE = 2000;
const NAMES_PER_FILE = 200;

/** A line with its comment cut off: TeX's comment starts at a `%` that is not escaped as `\%`. */
export function uncommented(line: string): string {
  for (let i = 0; i < line.length; i++) {
    if (line[i] === "\\") i++;
    else if (line[i] === "%") return line.slice(0, i);
  }
  return line;
}

/* Each pattern has one bounded way to match: a command name, optional spaces, then braces holding no
   brace. None can backtrack more than a line's length, whatever the file holds. */
const BRACED = /\\(input|include|subfile|import|subimport|inputfrom|includefrom|subinputfrom|subincludefrom)\*?[ \t]*\{([^{}]*)\}(?:[ \t]*\{([^{}]*)\})?/g;
const BARE = /\\input[ \t]+([^\s{}%\\]+)/g;

/** The files a line pulls in, in the order it names them. */
export function refsInLine(line: string): TexRef[] {
  const refs: TexRef[] = [];
  for (const m of line.matchAll(BRACED)) {
    const [, command, first, second] = m as unknown as [string, string, string, string | undefined];
    if (command === "input" || command === "include" || command === "subfile") {
      if (first.trim()) refs.push({ kind: command, name: first.trim() });
    } else if (second !== undefined && second.trim()) {
      refs.push({ kind: "import", dir: first.trim() || ".", name: second.trim(), relative: command.startsWith("sub") });
    }
  }
  for (const m of line.matchAll(BARE)) refs.push({ kind: "input", name: m[1]! });
  return refs;
}

const SECTION = /\\(part|chapter|section|subsection|subsubsection)(\*?)[ \t]{0,20}(?:\[([^\]]{0,1000})\])?[ \t]{0,20}\{/g;
const LEVELS: Record<string, number> = { part: 0, chapter: 1, section: 2, subsection: 3, subsubsection: 4 };
const BEGIN = /\\(begin|end)[ \t]*\{(figure\*?|table\*?|abstract|thebibliography)\}/g;
const CAPTION = /\\caption[ \t]{0,20}(?:\[([^\]]{0,1000})\])?[ \t]{0,20}\{/g;
const LABEL = /\\label[ \t]*\{([^{}]*)\}/g;
const CITE = /\\[a-zA-Z]{0,20}cite[a-zA-Z]{0,20}\*?(?:[ \t]{0,20}\[[^\]]{0,1000}\]){0,2}[ \t]{0,20}\{([^{}]*)\}/g;
const GRAPHICS = /\\includegraphics\*?[ \t]{0,20}(?:\[[^\]]{0,1000}\])?[ \t]{0,20}\{([^{}]*)\}/g;
const BIBLIOGRAPHY = /\\(bibliography|addbibresource|addglobalbib)[ \t]{0,20}(?:\[[^\]]{0,1000}\])?[ \t]{0,20}\{([^{}]*)\}/g;

export function texFacts(text: string): TexFacts {
  const items: TexOutlineItem[] = [];
  const cites = new Set<string>();
  const graphics: TexFacts["graphics"] = [];
  const bibs: TexFacts["bibs"] = [];
  let float: { line: number; float: "figure" | "table"; caption: string | null; label: string | null } | null = null;
  const push = (item: TexOutlineItem) => { if (items.length < TEX_ITEMS_PER_FILE) items.push(item); };

  const lines = text.split("\n");
  for (let i = 0; i < lines.length; i++) {
    const line = uncommented(lines[i]!);
    if (!line.includes("\\")) continue;
    const n = i + 1;

    // Everything a line holds, ordered by where it starts on the line.
    const found: { at: number; item?: TexOutlineItem; run?: () => void }[] = [];
    for (const m of line.matchAll(SECTION)) {
      const [, command, star, short] = m as unknown as [string, string, string, string | undefined];
      const title = short ?? braced(line, m.index + m[0].length);
      found.push({ at: m.index, item: { kind: "section", line: n, level: LEVELS[command]!, title: plain(title), numbered: star !== "*" } });
    }
    for (const m of line.matchAll(BEGIN)) {
      const [, which, env] = m as unknown as [string, string, string];
      const kind = env.replace("*", "");
      if (which === "begin" && (kind === "figure" || kind === "table")) {
        found.push({ at: m.index, run: () => { float = { line: n, float: kind, caption: null, label: null }; } });
      } else if (which === "end" && (kind === "figure" || kind === "table")) {
        found.push({ at: m.index, run: () => {
          const f = float;
          float = null;
          if (f) push({ kind: "float", line: f.line, float: f.float, title: f.label ? labelWords(f.label) : f.caption ?? "" });
        } });
      } else if (which === "begin" && kind === "abstract") found.push({ at: m.index, item: { kind: "abstract", line: n } });
      else if (which === "begin" && kind === "thebibliography") found.push({ at: m.index, item: { kind: "references", line: n } });
    }
    for (const m of line.matchAll(CAPTION)) {
      const caption = plain(m[1] ?? braced(line, m.index + m[0].length));
      found.push({ at: m.index, run: () => { if (float && float.caption === null) float.caption = caption; } });
    }
    for (const m of line.matchAll(LABEL)) {
      const label = m[1]!.trim();
      found.push({ at: m.index, run: () => { if (float && float.label === null && label) float.label = label; } });
    }
    for (const m of line.matchAll(BIBLIOGRAPHY)) {
      const [, command, names] = m as unknown as [string, string, string];
      for (const name of names.split(",").map((s) => s.trim()).filter(Boolean)) if (bibs.length < NAMES_PER_FILE) bibs.push({ name, line: n });
      if (command === "bibliography") found.push({ at: m.index, item: { kind: "references", line: n } });
    }
    const printed = /\\printbibliography(?![A-Za-z])/.exec(line);
    if (printed) found.push({ at: printed.index, item: { kind: "references", line: n } });
    const appendix = /\\appendix(?![A-Za-z])/.exec(line);
    if (appendix) found.push({ at: appendix.index, item: { kind: "appendix", line: n } });
    if (line.includes("\\input") || line.includes("\\include") || line.includes("import") || line.includes("\\subfile")) {
      // refsInLine reports braced matches before bare ones; where each starts on the line is found again.
      let from = 0;
      for (const ref of refsInLine(line)) {
        const at = line.indexOf(ref.name, from);
        from = at < 0 ? from : at;
        found.push({ at: from, item: { kind: "include", line: n, ref } });
      }
    }
    for (const m of line.matchAll(CITE)) {
      for (const key of m[1]!.split(",").map((s) => s.trim())) if (key && key !== "*" && cites.size < CITES_PER_FILE) cites.add(key);
    }
    for (const m of line.matchAll(GRAPHICS)) {
      const name = m[1]!.trim();
      if (name && graphics.length < NAMES_PER_FILE) graphics.push({ name, line: n });
    }

    found.sort((a, b) => a.at - b.at);
    for (const f of found) {
      if (f.item) push(f.item);
      else f.run?.();
    }
  }
  return { items, cites: [...cites], graphics, bibs };
}

/** The text of the braced argument that opens at `from`, braces inside it kept balanced. Only what is on
 *  this line: a title broken over lines is cut where the line ends. */
function braced(line: string, from: number): string {
  let depth = 1;
  const end = Math.min(line.length, from + TITLE_SOURCE_CHARS);
  for (let i = from; i < end; i++) {
    const c = line[i];
    if (c === "\\") i++;
    else if (c === "{") depth++;
    else if (c === "}" && --depth === 0) return line.slice(from, i);
  }
  return line.slice(from, end);
}

/** A title as words: commands and their braces dropped, math kept as its letters (`$\\Delta T$` as "Delta T"). */
function plain(tex: string): string {
  return tex
    .replace(/\$([^$]*)\$/g, (_, math: string) => math.replace(/\\([a-zA-Z]+)/g, "$1"))
    .replace(/\\[a-zA-Z]+\*?/g, " ")
    .replace(/\\(.)/g, "$1")
    .replace(/[{}$]/g, "")
    .replace(/~/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, TITLE_CHARS);
}

/** `fig:cooling-curve` as "cooling curve": a label is the short name its author gave the float. */
function labelWords(label: string): string {
  return plain(label.slice(label.indexOf(":") + 1).replace(/[-_.]+/g, " "));
}

/** The paper a main file heads, as the files and outline column shows it. */
export const LatexPaperFilesParamsSchema = z.object({
  spaceId: z.string().min(1),
  /** The paper's folder and main file, as `latex.compile` takes them. */
  project: z.string().min(1),
  main: z.string().min(1),
});
export type LatexPaperFilesParams = z.infer<typeof LatexPaperFilesParamsSchema>;

/** Paths are relative to `project`, `/`-separated, in the order the paper first names them. `outline`
 *  and `cites` are per `.tex` file, as on disk. `more`: a cap was reached and some files are left out. */
export const LatexPaperFilesSchema = z.object({
  project: z.string(),
  main: z.string(),
  files: z.array(z.object({ path: z.string(), kind: z.enum(["tex", "bib", "image"]) })),
  outline: z.record(z.string(), z.array(TexOutlineItemSchema)),
  cites: z.record(z.string(), z.array(z.string())),
  more: z.boolean(),
});
export type LatexPaperFiles = z.infer<typeof LatexPaperFilesSchema>;

export const LATEX_TEMPLATES = ["blank", "homework", "paper", "lab", "letter", "slides"] as const;
export const LatexTemplateSchema = z.enum(LATEX_TEMPLATES);
export type LatexTemplate = z.infer<typeof LatexTemplateSchema>;

/** A new paper from a template: a folder named `name` (or the first free name after it) at the top of
 *  the workspace's folder, holding main.tex and whatever else the template has. Never overwrites. */
export const LatexNewDocumentParamsSchema = z.object({
  documentsId: z.string().min(1),
  template: LatexTemplateSchema,
  name: z.string().trim().min(1).max(120),
});
export type LatexNewDocumentParams = z.infer<typeof LatexNewDocumentParamsSchema>;
