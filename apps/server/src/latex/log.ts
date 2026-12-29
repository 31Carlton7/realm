// TeX's log → the errors the editor marks. TeX names no file beside an error: it prints "(name" when
// it opens a file and ")" when it closes one, so the file an error is in is the innermost one open.
import type { LatexError } from "@realm/contracts";

/** TeX wraps log lines at this many characters (max_print_line), splitting file names across lines. */
const LOG_WIDTH = 79;

/** A "(" that opens a file: a name with a letter or digit in it and a dot or a slash, such as
 *  "(main.tex", "(./sections/fit.tex" or "(sections/model" (Tectonic leaves the .tex off). */
const OPENS_FILE = /^\(([^\s()[\]{}]*[A-Za-z0-9][^\s()[\]{}]*)/;
const LOOKS_LIKE_FILE = /[./]/;

/**
 * `inProject` turns a name as TeX printed it into a path relative to the project folder, or null for a
 * file outside it. `main` is that relative path for the main file, which is where a document that
 * never reaches \end{document} is reported.
 */
export function parseTexLog(log: string, o: { main: string; inProject: (name: string) => string | null }): LatexError[] {
  const lines = unwrap(log.split(/\r?\n/));
  const files: (string | null)[] = [];
  const errors: LatexError[] = [];
  let runaway = false;
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]!;
    if (line === "Runaway argument?") {
      runaway = true;
      continue;
    }
    if (line.startsWith("! ")) {
      // Tectonic prints LaTeX's own errors as "! ! LaTeX Error: ... not found.." with the mark twice.
      const texMessage = line.replace(/^(! )+/, "").replace(/\.\.$/, ".").trim();
      const { line: at, context } = lineOf(lines, i + 1);
      errors.push({ file: files.at(-1) ?? null, line: at, plainMessage: runaway ? RUNAWAY : plainMessage(texMessage, context), texMessage });
      runaway = false;
      continue;
    }
    if (line.startsWith("*** (job aborted, no legal \\end found)")) {
      // TeX reports this as "! Emergency stop" first, with no file open and no line.
      if (errors.at(-1)?.texMessage === "Emergency stop") errors.pop();
      errors.push({ file: o.main, line: null, plainMessage: "The document never reaches \\end{document}.", texMessage: line.trim() });
      continue;
    }
    trackFiles(line, files, o.inProject);
  }
  return errors;
}

const RUNAWAY = "An argument never closes: a } is probably missing.";

/** Joins the lines TeX broke at LOG_WIDTH back together, so a long file name reads whole. */
function unwrap(lines: string[]): string[] {
  const out: string[] = [];
  let carry = "";
  for (const line of lines) {
    if (line.length === LOG_WIDTH && !line.startsWith("! ")) { carry += line; continue; }
    out.push(carry + line);
    carry = "";
  }
  if (carry) out.push(carry);
  return out;
}

/** Walks one line's parentheses, pushing each file TeX opens and popping each it closes. A "(" that
 *  is not a file still counts, so its ")" does not close a file. */
function trackFiles(line: string, files: (string | null)[], inProject: (name: string) => string | null): void {
  for (let i = 0; i < line.length; i++) {
    const c = line[i];
    if (c === "(") {
      const m = OPENS_FILE.exec(line.slice(i));
      if (m && LOOKS_LIKE_FILE.test(m[1]!)) {
        files.push(inProject(m[1]!));
        i += m[0].length - 1;
      } else {
        files.push(files.at(-1) ?? null);
      }
    } else if (c === ")") {
      files.pop();
    }
  }
}

/** The "l.12 ..." line after an error, within the few lines TeX prints for its context. */
function lineOf(lines: string[], from: number): { line: number | null; context: string } {
  for (let j = from; j < Math.min(lines.length, from + 12); j++) {
    const m = /^l\.(\d+) ?(.*)$/.exec(lines[j]!);
    if (m) return { line: Number(m[1]), context: m[2]! };
    if (lines[j]!.startsWith("! ")) break;
  }
  return { line: null, context: "" };
}

function plainMessage(tex: string, context: string): string {
  if (/^Missing delimiter|^Missing [{}] inserted|^Extra [{}]|^Too many }'s|^Extra \\right|^Missing \\right/.test(tex)) {
    return "A bracket or delimiter is missing or does not match.";
  }
  if (tex === "Undefined control sequence.") {
    const command = /(\\[A-Za-z@]+|\\.)\s*$/.exec(context)?.[1];
    return command ? `${command} is not a command LaTeX knows.` : "This uses a command LaTeX does not know.";
  }
  const notFound = /^LaTeX Error: File `([^']+)' not found\./.exec(tex);
  if (notFound) {
    const name = notFound[1]!;
    const pkg = /^(.+)\.(sty|cls)$/.exec(name);
    return pkg ? `The package ${pkg[1]} is not available.` : `The file ${name} cannot be found.`;
  }
  const endedBy = /^LaTeX Error: \\begin\{([^}]+)\} on input line (\d+) ended by \\end\{[^}]+\}\./.exec(tex);
  if (endedBy) return `\\begin{${endedBy[1]}} on line ${endedBy[2]} has no \\end{${endedBy[1]}}.`;
  return tex;
}
