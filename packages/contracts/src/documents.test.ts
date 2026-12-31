import { describe, expect, it } from "vitest";
import { CODE_MAX_BYTES, DOCUMENT_MAX_BYTES, GUIDE_MAX_BYTES, NOTEBOOK_MAX_BYTES, documentExtension, documentKindFor, documentMaxBytes, documentStem, documentTemplate, freeFileName, isPictureFile, megabytes, refineDocumentKind, shouldSurfaceWrite, writtenPathOf } from "./documents";

describe("documentKindFor", () => {
  it("routes each extension to its editor", () => {
    expect(documentKindFor("notes.md")).toBe("doc");
    expect(documentKindFor("notes.markdown")).toBe("doc");
    expect(documentKindFor("q3.csv")).toBe("sheet");
    expect(documentKindFor("q3.tsv")).toBe("sheet");
    expect(documentKindFor("paper.tex")).toBe("latex");
  });

  it("treats *.slides.md and *.deck.md as decks without reading them", () => {
    expect(documentKindFor("kickoff.slides.md")).toBe("slides");
    expect(documentKindFor("kickoff.deck.markdown")).toBe("slides");
    // The compound extension must not leak into the plain case.
    expect(documentKindFor("slides.md")).toBe("doc");
    expect(documentKindFor("my.deck.notes.md")).toBe("doc");
  });

  it("is case-insensitive and path-aware", () => {
    expect(documentKindFor("a/b/REPORT.MD")).toBe("doc");
    expect(documentKindFor("/abs/Deck.SLIDES.MD")).toBe("slides");
  });

  it("answers unsupported for binaries and extensionless files", () => {
    expect(documentKindFor("disk.dmg")).toBe("unsupported");
    // Extensionless, so nothing to match on. `Makefile` and `Dockerfile` are genuinely editable text
    // and this is the honest limit of an extension-only table, not a judgement that they are not code.
    expect(documentKindFor("Makefile")).toBe("unsupported");
    expect(documentKindFor("archive.zip")).toBe("unsupported");
  });

  it("answers code for source files, and leaves the rich-text kinds where they were", () => {
    expect(documentKindFor("src/app.tsx")).toBe("code");
    expect(documentKindFor("main.py")).toBe("code");
    expect(documentKindFor("Cargo.toml")).toBe("code");
    // A dotfile's name lands in the extension slot, which is how `.gitignore` finds an editor at all.
    expect(documentKindFor(".gitignore")).toBe("code");
    /* THE MUTANT: add `md`, `html` or `csv` to CODE_EXT. Each already has an editor a user relies on,
       and moving one here turns every Markdown document in the app into a code buffer — a regression
       wearing a feature's clothes. */
    expect(documentKindFor("notes.md")).toBe("doc");
    expect(documentKindFor("page.html")).toBe("html");
    expect(documentKindFor("rows.csv")).toBe("sheet");
    expect(documentKindFor("paper.tex")).toBe("latex");
  });

  it("answers preview for the formats macOS can render and Realm cannot edit", () => {
    // These used to be `unsupported`, which meant the picker listed them and refused to open them —
    // and the only way to look at one was to leave for the Finder. They open read-only now, as the
    // picture Quick Look renders.
    for (const name of ["report.docx", "Q3.xlsx", "deck.pptx", "notes.pages", "budget.numbers",
                        "talk.key", "memo.rtf", "book.epub", "sheet.ods"]) {
      expect(documentKindFor(name), name).toBe("preview");
    }
  });

  it("previews a picture rather than refusing it", () => {
    // THE MUTANT: leave images out of the set. Opening one then put a tab on the strip that the pane
    // would not draw, under "Nothing open yet" — and an agent's docs_open reported it opened.
    for (const name of ["after-on-hover.png", "Screenshot 2026-10-01.PNG", "photo.jpeg", "shot.jpg", "anim.gif", "img.webp", "IMG_0001.HEIC"]) {
      expect(documentKindFor(name), name).toBe("preview");
    }
  });

  it("tells a picture from a document drawn as one", () => {
    // The pane's note about unselectable text and first pages is for documents; a picture has
    // neither. Case-blind, by the last extension only, and a bare word is no picture.
    for (const name of ["shots/after-on-hover.png", "Screenshot 2026-10-01.PNG", "photo.jpeg", "IMG_0001.HEIC"]) {
      expect(isPictureFile(name), name).toBe(true);
    }
    for (const name of ["report.docx", "deck.key", "png", "notes.png.md", "archive/png"]) {
      expect(isPictureFile(name), name).toBe(false);
    }
  });

});

describe("notebooks", () => {
  it("reads .ipynb as a notebook, which was the one extension it changes", () => {
    expect(documentKindFor("analysis.ipynb")).toBe("notebook");
    expect(documentKindFor("/w/Runs/A.IPYNB")).toBe("notebook");
    // Its neighbours keep their answers: JSON is still code, and a near-miss is still unknown.
    expect(documentKindFor("analysis.json")).toBe("code");
    expect(documentKindFor("analysis.py")).toBe("code");
    expect(documentKindFor("analysis.ipynb.bak")).toBe("unsupported");
    expect(documentKindFor("ipynb")).toBe("unsupported");
  });

  it("reads a .board folder as a board, and changes no other answer", () => {
    expect(documentKindFor("boards/settings.board")).toBe("board");
    expect(documentKindFor("boards/settings.board/board.json")).toBe("code");
    expect(documentKindFor("settings.board.bak")).toBe("unsupported");
    expect(documentTemplate("board", "Settings")).toBe("");
  });

  it("holds source, a notebook and an HTML page to their own ceilings and the editors' kinds to theirs", () => {
    expect(documentMaxBytes("/w/a.ipynb")).toBe(NOTEBOOK_MAX_BYTES);
    expect(documentMaxBytes("/w/a.html")).toBe(GUIDE_MAX_BYTES);
    expect(documentMaxBytes("/w/A.HTM")).toBe(GUIDE_MAX_BYTES);
    expect(documentMaxBytes("/w/a.json")).toBe(CODE_MAX_BYTES);
    expect(documentMaxBytes("/w/run.log")).toBe(CODE_MAX_BYTES);
    expect(documentMaxBytes("/w/a.ts")).toBe(CODE_MAX_BYTES);
    expect(documentMaxBytes("/w/a.md")).toBe(DOCUMENT_MAX_BYTES);
    expect(documentMaxBytes("/w/a.deck.md")).toBe(DOCUMENT_MAX_BYTES);
    expect(documentMaxBytes("/w/a.csv")).toBe(DOCUMENT_MAX_BYTES);
    expect(documentMaxBytes("/w/a.tex")).toBe(DOCUMENT_MAX_BYTES);
  });

  it("reads the ceilings in whole megabytes, as the pane says them", () => {
    // The sizes are the measured ones, so a change to any of them is a change to what the pane promises.
    expect(megabytes(DOCUMENT_MAX_BYTES)).toBe("2 MB");
    expect(megabytes(CODE_MAX_BYTES)).toBe("10 MB");
    expect(megabytes(GUIDE_MAX_BYTES)).toBe("16 MB");
    expect(megabytes(NOTEBOOK_MAX_BYTES)).toBe("64 MB");
  });
});

describe("refineDocumentKind", () => {
  it("promotes a doc whose leading front-matter declares marp", () => {
    expect(refineDocumentKind("doc", "---\nmarp: true\n---\n\n# Hi\n")).toBe("slides");
    expect(refineDocumentKind("doc", "---\ntheme: gaia\nmarp: true\n---\n# Hi")).toBe("slides");
  });

  it("leaves an ordinary document alone", () => {
    expect(refineDocumentKind("doc", "# Just a report\n\nmarp: true is discussed here.\n")).toBe("doc");
    expect(refineDocumentKind("doc", "---\ntitle: Report\n---\n\n# Hi\n")).toBe("doc");
  });

  /** The mutant: scanning the whole file instead of the leading block. A report *about* Marp, with the
   *  directive quoted in a fence, would open as a slide deck — losing the user's document view. */
  it("ignores marp: true that is not in the leading front-matter", () => {
    expect(refineDocumentKind("doc", "# Guide\n\n```yaml\nmarp: true\n```\n")).toBe("doc");
    expect(refineDocumentKind("doc", "Intro\n\n---\nmarp: true\n---\n")).toBe("doc");
  });

  it("never changes a kind that extension already settled", () => {
    for (const k of ["sheet", "latex", "slides", "unsupported"] as const) {
      expect(refineDocumentKind(k, "---\nmarp: true\n---\n")).toBe(k);
    }
  });
});

describe("documentTemplate", () => {
  it("produces content its own classifier round-trips", () => {
    expect(refineDocumentKind(documentKindFor("d.md"), documentTemplate("slides", "Deck"))).toBe("slides");
    expect(documentTemplate("doc", "Report")).toContain("# Report");
    expect(documentTemplate("latex", "Paper")).toContain("\\documentclass{article}");
    expect(documentTemplate("latex", "Paper")).toContain("\\title{Paper}");
  });

  it("gives an unsupported file no content to write", () => {
    expect(documentTemplate("unsupported", "x")).toBe("");
  });
});

// ---- Plan 22: preview kinds, guide template, progress sidecar -----------------------------------
import {
  documentKindFor as kindFor22, documentTemplate as template22, emptyGuideProgress, guideTemplate, progressSidecarPath,
  recordGuideAttempt, slugify, weakTopics, GUIDE_PROGRESS_MAX_ATTEMPTS, GuideProgressSchema,
} from "./documents";

describe("Plan 22 — html and pdf kinds", () => {
  it("classifies .html/.htm as html and .pdf as pdf, case-insensitively", () => {
    expect(kindFor22("guides/cache.html")).toBe("html");
    expect(kindFor22("GUIDE.HTM")).toBe("html");
    expect(kindFor22("slides/lecture4.PDF")).toBe("pdf");
    expect(kindFor22("archive.zip")).toBe("unsupported");
  });
  it("starts a guide with the runtime's markup and the KaTeX opt-in, escaped", () => {
    const t = template22("html", 'Caches & "coherence"');
    expect(t).toContain('<meta name="realm-helpers" content="katex">');
    expect(t).toContain("<title>Caches &amp; &quot;coherence&quot;</title>");
    expect(t).toContain('class="rg-quiz" data-topic="caches-coherence"');
    expect(t).toContain('class="rg-check"');
    expect(t).not.toContain("guide.js"); // the server injects the runtime; the file stays portable
    expect(guideTemplate("!!!")).toContain('data-topic="topic"');
  });
});

describe("slugify", () => {
  it("lowercases, strips diacritics, collapses runs, trims hyphens, caps length", () => {
    expect(slugify("Pipelining & Hazards")).toBe("pipelining-hazards");
    expect(slugify("  Émile's   café ")).toBe("emile-s-cafe");
    expect(slugify("---")).toBe("");
    expect(slugify("a".repeat(100))).toHaveLength(64);
  });
});

describe("guide progress", () => {
  it("hides the sidecar beside the guide", () => {
    expect(progressSidecarPath("guides/cache.html")).toBe("guides/.cache.html.progress.json");
    expect(progressSidecarPath("cache.html")).toBe(".cache.html.progress.json");
  });
  it("folds attempts, deriving best and last", () => {
    let p = emptyGuideProgress();
    p = recordGuideAttempt(p, "caches", { at: 1, correct: 2, total: 4 });
    p = recordGuideAttempt(p, "caches", { at: 2, correct: 4, total: 4 });
    p = recordGuideAttempt(p, "caches", { at: 3, correct: 3, total: 4 });
    expect(p.topics.caches).toMatchObject({ best: 1, last: 0.75 });
    expect(p.topics.caches!.attempts).toHaveLength(3);
    expect(GuideProgressSchema.safeParse(p).success).toBe(true);
  });
  it("carries the guide's own storage through an attempt, and parses a sidecar that has one", () => {
    const p = recordGuideAttempt({ ...emptyGuideProgress(), storage: { course: "{\"done\":3}" } }, "t", { at: 1, correct: 1, total: 1 });
    expect(p.storage).toEqual({ course: "{\"done\":3}" });
    expect(GuideProgressSchema.parse(JSON.parse(JSON.stringify(p))).storage).toEqual({ course: "{\"done\":3}" });
    expect(GuideProgressSchema.safeParse({ ...p, storage: { big: "x".repeat(1_000_001) } }).success).toBe(false);
  });
  it("is pure — the input is not mutated", () => {
    const p = emptyGuideProgress();
    recordGuideAttempt(p, "t", { at: 1, correct: 1, total: 1 });
    expect(p.topics).toEqual({});
  });
  it("caps the history so a semester of retakes cannot grow the sidecar unbounded", () => {
    let p = emptyGuideProgress();
    for (let i = 0; i < GUIDE_PROGRESS_MAX_ATTEMPTS + 10; i++) p = recordGuideAttempt(p, "t", { at: i, correct: 1, total: 2 });
    expect(p.topics.t!.attempts).toHaveLength(GUIDE_PROGRESS_MAX_ATTEMPTS);
    expect(p.topics.t!.attempts[0]!.at).toBe(10); // oldest dropped, not newest
  });
  it("names weak topics by the LAST attempt, sorted", () => {
    let p = emptyGuideProgress();
    p = recordGuideAttempt(p, "z", { at: 1, correct: 1, total: 4 });
    p = recordGuideAttempt(p, "a", { at: 1, correct: 4, total: 4 });
    p = recordGuideAttempt(p, "a", { at: 2, correct: 1, total: 4 }); // best is 100%, last is 25%
    p = recordGuideAttempt(p, "m", { at: 1, correct: 4, total: 5 });
    expect(weakTopics(p)).toEqual(["a", "z"]);
  });
});

describe("freeFileName", () => {
  it("hands out the bare name when nothing is in the way", () => {
    expect(freeFileName("Untitled document", "md", [])).toBe("Untitled document.md");
  });
  it("counts from 2, so the first two documents read as a pair rather than as 1 and 2", () => {
    expect(freeFileName("Untitled document", "md", ["Untitled document.md"])).toBe("Untitled document 2.md");
    expect(freeFileName("Untitled document", "md", ["Untitled document.md", "Untitled document 2.md"]))
      .toBe("Untitled document 3.md");
  });
  it("fills a gap rather than always appending", () => {
    expect(freeFileName("Untitled document", "md", ["Untitled document.md", "Untitled document 3.md"]))
      .toBe("Untitled document 2.md");
  });
  it("is case-insensitive — the create would fail on a macOS filesystem otherwise", () => {
    expect(freeFileName("Untitled document", "md", ["untitled DOCUMENT.md"])).toBe("Untitled document 2.md");
  });
  it("only collides within its own extension: a sheet and a doc may share a stem", () => {
    expect(freeFileName("Untitled document", "csv", ["Untitled document.md"])).toBe("Untitled document.csv");
  });
  it("honours a multi-part extension whole", () => {
    expect(freeFileName("Untitled presentation", "slides.md", ["Untitled presentation.slides.md"]))
      .toBe("Untitled presentation 2.slides.md");
  });
});

describe("documentExtension / documentStem", () => {
  it("splits an ordinary name on its last dot", () => {
    expect(documentExtension("notes/Q3 review.md")).toBe("md");
    expect(documentStem("notes/Q3 review.md")).toBe("Q3 review");
  });
  it("keeps a deck's compound extension whole — splitting it would demote the deck to a document", () => {
    expect(documentExtension("Q3.slides.md")).toBe("slides.md");
    expect(documentStem("Q3.slides.md")).toBe("Q3");
    expect(documentKindFor(`${documentStem("Q3.slides.md")} renamed.${documentExtension("Q3.slides.md")}`)).toBe("slides");
    expect(documentExtension("plan.deck.markdown")).toBe("deck.markdown");
  });
  it("only the LAST dot is the extension elsewhere — a dotted stem stays part of the name", () => {
    expect(documentStem("Q3.review.md")).toBe("Q3.review");
  });
  it("answers empty for a name with no extension, and leaves the whole name as the stem", () => {
    expect(documentExtension("README")).toBe("");
    expect(documentStem("README")).toBe("README");
    expect(documentExtension(".gitignore")).toBe(""); // a leading dot is not an extension
  });
});

describe("surfacing a document an agent wrote", () => {
  it("opens a document it CREATED", () => {
    expect(shouldSurfaceWrite("Write", { file_path: "/w/notes.md" })).toBe("/w/notes.md");
    expect(shouldSurfaceWrite("Write", { file_path: "/w/budget.csv" })).toBe("/w/budget.csv");
  });

  it("ignores source code and anything the pane cannot render", () => {
    /* A `.zip` opens nothing at all. A `.ts` now HAS an editor — and is still not surfaced, because
       an agent writing source files is the ordinary business of a coding tool and a tab per file
       would bury the session under its own output. See `shouldSurfaceWrite`. */
    expect(shouldSurfaceWrite("Write", { file_path: "/w/index.ts" })).toBeNull();
    expect(shouldSurfaceWrite("Write", { file_path: "/w/bundle.zip" })).toBeNull();
  });

  it("ignores an EDIT — a refactor across twenty files must not open twenty tabs", () => {
    /* The distinction that makes this bearable: a file the agent created is the case where someone
       asked for a document and would like to see it. A file it changed is work in progress. */
    expect(shouldSurfaceWrite("Edit", { file_path: "/w/notes.md" })).toBeNull();
    expect(shouldSurfaceWrite("MultiEdit", { file_path: "/w/notes.md" })).toBeNull();
  });

  it("takes the path under whatever name the harness gives it", () => {
    expect(writtenPathOf({ path: "/w/a.md" })).toBe("/w/a.md");
    expect(writtenPathOf({ filePath: "/w/b.md" })).toBe("/w/b.md");
    expect(writtenPathOf({ notebook_path: "/w/c.ipynb" })).toBe("/w/c.ipynb");
    // Most tools name no file, which is why this returns rather than throws.
    expect(writtenPathOf({ command: "ls" })).toBeNull();
    expect(writtenPathOf({ file_path: "   " })).toBeNull();
  });
});
