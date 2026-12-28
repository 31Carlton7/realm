/**
 * A Jupyter notebook read into one model, whichever nbformat wrote it: 4.x as it is, 3 converted on
 * the way in. The page (`NotebookView`) draws only this model, so nothing past here knows that a
 * `source` can be an array of lines or that IPython 2 called an error `pyerr`.
 *
 * A notebook comes from anywhere, so a missing or wrongly typed field is read as absent, never thrown
 * on. The only refusals are a file that is not JSON and one too old to have cells.
 */

export type ParsedNotebook = { nbformat: number; language: string | null; kernelName: string | null; cells: NbCell[] };

export type NbCell =
  | { kind: "markdown"; id: string; source: string; attachments: Record<string, Record<string, string>> }
  | { kind: "code"; id: string; source: string; count: number | null; outputs: NbOutput[]; hideSource: boolean; hideOutputs: boolean }
  | { kind: "raw"; id: string; source: string };

export type NbOutput =
  /** Consecutive outputs of one stream joined into one, with each `\r` applied. */
  | { kind: "stream"; name: "stdout" | "stderr"; text: string }
  /** The richest MIME type the page draws. `interactive`: the output needs a live kernel to draw, and
   *  `data` is its text/plain instead. */
  | { kind: "rich"; mime: string; data: string; width?: number; height?: number; plain: string | null; interactive: boolean }
  | { kind: "error"; ename: string; evalue: string; traceback: string };

/** `json`: not JSON at all. `old`: JSON, but from before nbformat 3, or with no cells to read. */
export type NotebookProblem = { problem: "json" | "old" };

/** The types the page draws, richest first. */
const MIME_ORDER = [
  "image/png", "image/jpeg", "image/gif", "image/svg+xml",
  "text/html", "text/markdown", "text/latex", "application/json", "text/plain",
] as const;

const BASE64_MIMES = new Set(["image/png", "image/jpeg", "image/gif"]);
const IMAGE_MIMES = new Set([...BASE64_MIMES, "image/svg+xml"]);

/** Outputs drawn by scripts the page never runs. Their HTML is a loader for those scripts. */
const INTERACTIVE_MIMES = [
  "application/vnd.jupyter.widget-view+json", "application/vnd.plotly.v1+json", "application/javascript",
  "application/vnd.bokehjs_exec.v0+json", "application/vnd.bokehjs_load.v0+json",
];

/** IPython 2 wrote a pyout's types under short keys on the output itself. */
const V3_MIMES: Record<string, string> = {
  png: "image/png", jpeg: "image/jpeg", svg: "image/svg+xml", html: "text/html", markdown: "text/markdown",
  latex: "text/latex", json: "application/json", javascript: "application/javascript", text: "text/plain",
};

type Json = Record<string, unknown>;

const isObject = (v: unknown): v is Json => typeof v === "object" && v !== null && !Array.isArray(v);
const objectAt = (v: unknown): Json => (isObject(v) ? v : {});
const stringAt = (v: unknown): string | null => (typeof v === "string" ? v : null);

/** A multiline string as nbformat stores it: one string, or an array of lines that keep their `\n`. */
function joined(v: unknown): string {
  if (typeof v === "string") return v;
  if (Array.isArray(v)) return v.filter((line) => typeof line === "string").join("");
  return "";
}

/** A `\r` returns to the start of its line, and what follows overwrites it, as in a terminal. A tqdm
 *  bar writes one line hundreds of times this way, and only its last state is worth reading. */
export function applyCarriageReturns(text: string): string {
  if (!text.includes("\r")) return text;
  return text
    .replace(/\r\n/g, "\n")
    .split("\n")
    .map((line) => line.split("\r").reduce((shown, overwrite) => overwrite + shown.slice(overwrite.length)))
    .join("\n");
}

export function parseNotebook(text: string): ParsedNotebook | NotebookProblem {
  let nb: unknown;
  try { nb = JSON.parse(text); } catch { return { problem: "json" }; }
  if (!isObject(nb)) return { problem: "old" };
  const nbformat = typeof nb.nbformat === "number" ? nb.nbformat : null;
  if (nbformat !== null && nbformat < 3) return { problem: "old" };
  const metadata = objectAt(nb.metadata);
  const kernelspec = objectAt(metadata.kernelspec);
  const head = {
    language: stringAt(kernelspec.language) ?? stringAt(objectAt(metadata.language_info).name),
    kernelName: stringAt(kernelspec.display_name),
  };
  if (Array.isArray(nb.cells)) {
    return { nbformat: nbformat ?? 4, ...head, cells: nb.cells.map((cell, i) => cellOf(objectAt(cell), i)) };
  }
  if (Array.isArray(nb.worksheets)) {
    const cells = objectAt(nb.worksheets[0]).cells;
    return { nbformat: nbformat ?? 3, ...head, cells: Array.isArray(cells) ? cells.map((cell, i) => v3CellOf(objectAt(cell), i)) : [] };
  }
  return { problem: "old" };
}

export const isNotebookProblem = (v: ParsedNotebook | NotebookProblem): v is NotebookProblem => "problem" in v;

const idOf = (cell: Json, index: number): string => stringAt(cell.id) || `cell-${index}`;

function cellOf(cell: Json, index: number): NbCell {
  const id = idOf(cell, index);
  const source = joined(cell.source);
  if (cell.cell_type === "markdown") return { kind: "markdown", id, source, attachments: attachmentsOf(cell.attachments) };
  if (cell.cell_type === "code") {
    const jupyter = objectAt(objectAt(cell.metadata).jupyter);
    return {
      kind: "code", id, source, count: countOf(cell.execution_count),
      outputs: outputsOf(cell.outputs, (output) => output),
      hideSource: jupyter.source_hidden === true, hideOutputs: jupyter.outputs_hidden === true,
    };
  }
  return { kind: "raw", id, source };
}

/** nbformat 3: `input` for a code cell's source, `prompt_number` for its count, and a `heading` cell
 *  that 4 folded into markdown. */
function v3CellOf(cell: Json, index: number): NbCell {
  const id = idOf(cell, index);
  if (cell.cell_type === "code") {
    return {
      kind: "code", id, source: joined(cell.input), count: countOf(cell.prompt_number),
      outputs: outputsOf(cell.outputs, v3OutputToV4), hideSource: false, hideOutputs: false,
    };
  }
  if (cell.cell_type === "heading") {
    const level = typeof cell.level === "number" ? Math.min(Math.max(Math.round(cell.level), 1), 6) : 1;
    return { kind: "markdown", id, source: `${"#".repeat(level)} ${joined(cell.source)}`, attachments: {} };
  }
  return cellOf(cell, index);
}

const countOf = (v: unknown): number | null => (Number.isInteger(v) ? (v as number) : null);

function attachmentsOf(v: unknown): Record<string, Record<string, string>> {
  const out: Record<string, Record<string, string>> = {};
  for (const [name, bundle] of Object.entries(objectAt(v))) {
    if (!isObject(bundle)) continue;
    out[name] = Object.fromEntries(Object.entries(bundle).map(([mime, data]) => [mime, joined(data)]));
  }
  return out;
}

function v3OutputToV4(output: Json): Json {
  if (output.output_type === "pyerr") return { ...output, output_type: "error" };
  if (output.output_type === "stream") return { ...output, name: output.stream };
  if (output.output_type !== "pyout" && output.output_type !== "display_data") return output;
  const data: Json = {};
  for (const [key, mime] of Object.entries(V3_MIMES)) if (key in output) data[mime] = output[key];
  return { output_type: output.output_type === "pyout" ? "execute_result" : "display_data", data, metadata: output.metadata };
}

/** Outputs as nbformat 4 stores them, read into the page's model: a running kernel's go through here too. */
export const readOutputs = (outputs: readonly unknown[]): NbOutput[] => outputsOf(outputs, (output) => output);

function outputsOf(v: unknown, toV4: (output: Json) => Json): NbOutput[] {
  if (!Array.isArray(v)) return [];
  const outputs: NbOutput[] = [];
  for (const raw of v) {
    const output = toV4(objectAt(raw));
    if (output.output_type === "stream") {
      const name = output.name === "stderr" ? "stderr" : "stdout";
      const last = outputs.at(-1);
      if (last?.kind === "stream" && last.name === name) last.text += joined(output.text);
      else outputs.push({ kind: "stream", name, text: joined(output.text) });
    } else if (output.output_type === "error") {
      outputs.push({
        kind: "error", ename: stringAt(output.ename) ?? "", evalue: stringAt(output.evalue) ?? "",
        traceback: Array.isArray(output.traceback) ? output.traceback.filter((line) => typeof line === "string").join("\n") : "",
      });
    } else if (output.output_type === "execute_result" || output.output_type === "display_data") {
      const rich = richOf(objectAt(output.data), objectAt(output.metadata));
      if (rich) outputs.push(rich);
    }
  }
  for (const output of outputs) if (output.kind === "stream") output.text = applyCarriageReturns(output.text);
  return outputs;
}

function richOf(data: Json, metadata: Json): NbOutput | null {
  const plain = "text/plain" in data ? joined(data["text/plain"]) : null;
  const interactive = INTERACTIVE_MIMES.some((mime) => mime in data);
  const mime = MIME_ORDER.find((m) => m in data && (!interactive || IMAGE_MIMES.has(m)));
  if (interactive && !mime) return { kind: "rich", mime: "text/plain", data: plain ?? "", plain, interactive: true };
  if (!mime) return null;
  const value = data[mime];
  const size = objectAt(metadata[mime]);
  return {
    kind: "rich", mime,
    data: mime === "application/json" && typeof value !== "string" ? JSON.stringify(value, null, 2)
      // Jupyter ends a picture's base64 with a newline, which a data: URL has no use for.
      : BASE64_MIMES.has(mime) ? joined(value).replace(/\s+/g, "") : joined(value),
    ...(typeof size.width === "number" ? { width: size.width } : {}),
    ...(typeof size.height === "number" ? { height: size.height } : {}),
    plain, interactive: false,
  };
}

/**
 * What a card shows of a notebook, from the head of the file alone: the first heading of the first
 * markdown cell, else the source of the first code cell. The head stops anywhere, mid-string or
 * mid-cell, so it is never handed to `JSON.parse` whole. It is walked token by token instead, and the
 * walk keeps where it is, so a `"source"` inside an output is not mistaken for a cell's.
 */
/** The notebook's own `cells`, at the top or in the first worksheet, and not a key of that name
 *  somewhere in its metadata. */
const isCellList = (stack: { open: "{" | "["; key: string | null }[]): boolean =>
  stack.at(-1)?.open === "[" && stack.at(-2)?.key === "cells"
  && (stack.length === 2 || (stack.length === 4 && stack[0]!.key === "worksheets"));

export function notebookHeadOf(head: string): { heading: string } | { code: string } | null {
  /* One frame per open container. `key` is the key whose value is being read, in an object. */
  const stack: { open: "{" | "["; key: string | null }[] = [];
  let readingKey = false;
  let cellDepth = -1;
  let cell = { type: null as unknown, source: "" };
  let firstCode: string | null = null;
  let firstMarkdown: string | null = null;

  const isSource = (key: string | null | undefined) => key === "source" || key === "input";
  const onString = (value: string) => {
    if (cellDepth === -1) return;
    const top = stack.at(-1)!;
    if (stack.length === cellDepth && top.key === "cell_type") cell.type = value;
    else if (stack.length === cellDepth && isSource(top.key)) cell.source += value;
    else if (stack.length === cellDepth + 1 && top.open === "[" && isSource(stack[cellDepth - 1]!.key)) cell.source += value;
  };
  const answer = (): { heading: string } | { code: string } | null => {
    const heading = firstMarkdown === null ? null : /^#{1,6}[ \t]+\S.*$/m.exec(firstMarkdown)?.[0].trim();
    if (heading) return { heading };
    return firstCode ? { code: firstCode } : null;
  };
  const endCell = () => {
    if (cell.type === "markdown" || cell.type === "heading") firstMarkdown ??= cell.type === "heading" ? `# ${cell.source}` : cell.source;
    if (cell.type === "code") firstCode ??= cell.source;
    cellDepth = -1;
  };

  for (let i = 0; i < head.length; i++) {
    const c = head[i];
    if (c === '"') {
      let end = i + 1;
      while (end < head.length && head[end] !== '"') end += head[end] === "\\" ? 2 : 1;
      if (end >= head.length) break;
      let value: string;
      try { value = JSON.parse(head.slice(i, end + 1)) as string; } catch { break; }
      i = end;
      const top = stack.at(-1);
      if (top?.open === "{" && readingKey) { top.key = value; readingKey = false; } else onString(value);
    } else if (c === "{") {
      if (cellDepth === -1 && isCellList(stack)) {
        cellDepth = stack.length + 1;
        cell = { type: null, source: "" };
      }
      stack.push({ open: "{", key: null });
      readingKey = true;
    } else if (c === "[") {
      stack.push({ open: "[", key: null });
    } else if (c === "}" || c === "]") {
      if (stack.length === cellDepth) endCell();
      stack.pop();
      if (firstMarkdown !== null && firstCode !== null) break;
    } else if (c === ",") {
      readingKey = stack.at(-1)?.open === "{";
    }
  }
  if (cellDepth !== -1) endCell();
  return answer();
}
