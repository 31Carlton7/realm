import { mkdirSync, readFileSync, readdirSync, realpathSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { beforeEach, describe, expect, it } from "vitest";
import { tempDir } from "@realm/test-utils";
import { LATEX_TEMPLATES } from "@realm/contracts";
import { folderName, newLatexDocument, nthName, texTitle } from "./new-document";
import { latexTemplate } from "./templates";

let root: string;
beforeEach(() => { root = realpathSync(tempDir("realm-latex-new-")); });

describe("newLatexDocument", () => {
  it("makes a folder with the template's files and answers with main.tex's path", async () => {
    expect(await newLatexDocument(root, "paper", "coffee-cooling")).toBe("coffee-cooling/main.tex");
    expect(readdirSync(join(root, "coffee-cooling")).sort()).toEqual(["main.tex", "refs.bib"]);
    expect(readFileSync(join(root, "coffee-cooling/main.tex"), "utf8")).toContain("\\title{Coffee cooling}");
  });

  it("never writes into a folder that is there, and counts on to a free name", async () => {
    mkdirSync(join(root, "problem-set-4"));
    writeFileSync(join(root, "problem-set-4", "main.tex"), "mine");
    mkdirSync(join(root, "Paper"));
    expect(await newLatexDocument(root, "homework", "problem-set-4")).toBe("problem-set-5/main.tex");
    // macOS folders match without case, so "paper" is taken by "Paper".
    const paper = await newLatexDocument(root, "blank", "paper");
    expect(paper === "paper-2/main.tex" || paper === "paper/main.tex").toBe(true);
    expect(readFileSync(join(root, "problem-set-4", "main.tex"), "utf8")).toBe("mine");
  });

  it("keeps a name to one folder at the top", async () => {
    expect(await newLatexDocument(root, "blank", "../../escape")).toBe("-..-escape/main.tex");
    expect(readdirSync(root)).toHaveLength(1);
    await expect(newLatexDocument(root, "blank", " .. ")).rejects.toMatchObject({ code: "BAD_NAME" });
  });
});

describe("names and titles", () => {
  it("cuts a name to one folder", () => {
    expect(folderName("a/b\\c:d")).toBe("a-b-c-d");
    expect(folderName(".hidden")).toBe("hidden");
    expect(folderName("tab\there")).toBe("tab-here");
  });
  it("counts a number on, or adds one", () => {
    expect(nthName("problem-set-4", 0)).toBe("problem-set-4");
    expect(nthName("problem-set-4", 2)).toBe("problem-set-6");
    expect(nthName("paper", 1)).toBe("paper-2");
  });
  it("writes TeX's special characters in a title as text", () => {
    expect(texTitle("50%_of {x} & $y#")).toBe("50\\% of \\{x\\} \\& \\$y\\#");
  });
});

describe("templates", () => {
  it("name nobody: every author, signature and recipient is a placeholder", () => {
    for (const t of LATEX_TEMPLATES) {
      const main = latexTemplate(t, "Title")["main.tex"]!;
      for (const m of main.matchAll(/\\(?:author|signature)\{([^}]*)\}/g)) expect(m[1]).toBe("Your name");
    }
    expect(latexTemplate("letter", "Title")["main.tex"]).toContain("\\begin{letter}{Their name");
  });
});
