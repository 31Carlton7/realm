import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { parseTexLog } from "./log";

// Real logs from Tectonic 0.17.0, one per common error. missing-delimiter.log is the err/ project
// the editor's mockups were drawn from.
const fixture = (name: string) => readFileSync(join(__dirname, "fixtures", name), "utf8");

/** The project's own files, as TeX names them; anything else is a package outside the project. */
const project = (...files: string[]) => (name: string) => {
  const clean = name.replace(/^\.\//, "");
  return files.find((f) => f === clean || f === `${clean}.tex`) ?? null;
};

describe("parseTexLog", () => {
  it("places the err project's missing delimiter in sections/model.tex on line 3", () => {
    const errors = parseTexLog(fixture("missing-delimiter.log"), { main: "main.tex", inProject: project("main.tex", "sections/model.tex", "sections/fit.tex") });
    expect(errors).toEqual([{ file: "sections/model.tex", line: 3, plainMessage: "A bracket or delimiter is missing or does not match.", texMessage: "Missing delimiter (. inserted)." }]);
  });

  it("names the undefined command", () => {
    const errors = parseTexLog(fixture("undefined-command.log"), { main: "main.tex", inProject: project("main.tex") });
    expect(errors).toEqual([{ file: "main.tex", line: 3, plainMessage: "\\foobar is not a command LaTeX knows.", texMessage: "Undefined control sequence." }]);
  });

  it("tells a missing file from a missing package, through Tectonic's doubled mark", () => {
    const file = parseTexLog(fixture("missing-file.log"), { main: "main.tex", inProject: project("main.tex") });
    expect(file[0]).toMatchObject({ file: "main.tex", line: 3, plainMessage: "The file chapters/nope.tex cannot be found.", texMessage: "LaTeX Error: File `chapters/nope.tex' not found." });
    const pkg = parseTexLog(fixture("missing-package.log"), { main: "main.tex", inProject: project("main.tex") });
    expect(pkg[0]).toMatchObject({ file: "main.tex", line: 3, plainMessage: "The package notarealpackagexyz is not available." });
  });

  it("says which environment is missing its \\end", () => {
    const errors = parseTexLog(fixture("missing-end.log"), { main: "main.tex", inProject: project("main.tex") });
    expect(errors[0]).toMatchObject({ file: "main.tex", line: 5, plainMessage: "\\begin{itemize} on line 3 has no \\end{itemize}." });
  });

  it("reports a document with no \\end{document} once, against the main file", () => {
    const errors = parseTexLog(fixture("no-end-document.log"), { main: "paper.tex", inProject: project("paper.tex") });
    expect(errors).toEqual([{ file: "paper.tex", line: null, plainMessage: "The document never reaches \\end{document}.", texMessage: "*** (job aborted, no legal \\end found)" }]);
  });

  it("explains a runaway argument instead of TeX's paragraph message", () => {
    const errors = parseTexLog(fixture("runaway-argument.log"), { main: "main.tex", inProject: project("main.tex") });
    expect(errors).toEqual([{ file: "main.tex", line: 5, plainMessage: "An argument never closes: a } is probably missing.", texMessage: "Paragraph ended before \\text@command was complete." }]);
  });

  it("falls back to TeX's own line for anything else", () => {
    const log = "(main.tex\n! Missing $ inserted.\n<inserted text> \n                $\nl.7 a_b\n";
    expect(parseTexLog(log, { main: "main.tex", inProject: project("main.tex") })).toEqual([{ file: "main.tex", line: 7, plainMessage: "Missing $ inserted.", texMessage: "Missing $ inserted." }]);
  });

  it("gives no file for an error inside a package, and reads a name TeX wrapped at 79 characters", () => {
    const longName = `./chapters/${"a".repeat(80)}.tex`;
    const wrapped = `(${longName}`;
    const log = [wrapped.slice(0, 79), wrapped.slice(79), "(amsmath.sty", "! Undefined control sequence.", "l.2 \\x", ")", "! Undefined control sequence.", "l.9 \\y", ")"].join("\n");
    const errors = parseTexLog(log, { main: "main.tex", inProject: project(longName.slice(2)) });
    expect(errors.map((e) => [e.file, e.line])).toEqual([[null, 2], [longName.slice(2), 9]]);
  });

  it("does not take a parenthesis in prose for a file", () => {
    const log = "(main.tex (see the note) (./a.tex)\n! Undefined control sequence.\nl.4 \\z\n";
    expect(parseTexLog(log, { main: "main.tex", inProject: project("main.tex", "a.tex") })[0]!.file).toBe("main.tex");
  });
});
