import { describe, expect, it } from "vitest";
import { documentKindFor } from "@realm/contracts";
import { codeLanguageFor } from "./code-languages";
import {
  CODE_FILE_LANGUAGES, checkoutFileOf, homeFilesOf, identityOf, matchRun, meetingFileOf, paneTabOf, placeFile, planNewFile, sessionDetail,
  shapeFiles, tildePath, withExtension, withoutShown,
} from "./home-model";
import { DEFAULT_BROWSE, readHomeBrowse } from "./view-memory";

const ROOT = "/Users/ada/work/yooo";

describe("where a listed file sits, relative to the pane", () => {
  it("opens a file inside the checkout as a tab, and keeps one outside it to its absolute path", () => {
    expect(placeFile(`${ROOT}/notes/plan.md`, ROOT)).toEqual({ rel: "notes/plan.md", abs: `${ROOT}/notes/plan.md` });
    // THE MUTANT: a prefix test without the slash, and a sibling checkout named like this one opens
    // as one of its tabs — `yoooo/` is not inside `yooo`.
    expect(placeFile(`${ROOT}o/plan.md`, ROOT)).toEqual({ rel: null, abs: `${ROOT}o/plan.md` });
    expect(placeFile("/Users/ada/Downloads/brief.pdf", ROOT)).toEqual({ rel: null, abs: "/Users/ada/Downloads/brief.pdf" });
    // A root given with its trailing slash is the same root.
    expect(placeFile(`${ROOT}/a.ts`, `${ROOT}/`)).toEqual({ rel: "a.ts", abs: `${ROOT}/a.ts` });
  });

  it("reads a relative path as the agent's own working directory, which is the checkout", () => {
    expect(placeFile("src/greet.ts", ROOT)).toEqual({ rel: "src/greet.ts", abs: `${ROOT}/src/greet.ts` });
    expect(placeFile("./README.md", ROOT)).toEqual({ rel: "README.md", abs: `${ROOT}/README.md` });
    // Out of it, and a `~` only main can expand: neither is a tab the pane could open.
    expect(placeFile("../other/x.md", ROOT)).toEqual({ rel: null, abs: null });
    expect(placeFile("~/x.md", ROOT)).toEqual({ rel: null, abs: null });
    expect(placeFile("src/greet.ts", null)).toEqual({ rel: "src/greet.ts", abs: null });
  });

  it("says where a session's file is the way a person reads it", () => {
    const at = (path: string) => placeFile(path, ROOT);
    expect(sessionDetail({ kind: "output" }, at(`${ROOT}/notes/plan.md`), `${ROOT}/notes/plan.md`)).toBe("notes");
    // At the checkout's top the name is the whole path, so there is nothing to add.
    expect(sessionDetail({ kind: "output" }, at(`${ROOT}/README.md`), `${ROOT}/README.md`)).toBe("");
    expect(sessionDetail({ kind: "output" }, at("/Users/ada/Desktop/x.md"), "/Users/ada/Desktop/x.md")).toBe("~/Desktop");
    // Where a pasted picture was written is a fact about Realm, not about the file.
    expect(sessionDetail({ kind: "upload" }, at("/Users/ada/Realm/tmp/attachments/a1-shot.png"), "/x")).toBe("Attached");
    expect(tildePath("/Users/ada")).toBe("~");
  });
});

describe("which rows the pane opens, and by what tab", () => {
  it("opens a file inside the root by its relative path, and text from outside it by its absolute one", () => {
    expect(paneTabOf(placeFile(`${ROOT}/notes/plan.md`, ROOT))).toBe("notes/plan.md");
    expect(paneTabOf(placeFile(`${ROOT}/shots/hero.png`, ROOT))).toBe("shots/hero.png");
    // THE MUTANT: outside files back to the viewer — Quick Look's grey picture of a report's source.
    for (const p of ["/Users/ada/work/other/REPORT.md", "/Users/ada/work/other/live.mjs", "/Users/ada/work/other/a.test.ts", "/tmp/x/config.json", "/tmp/x/paper.tex"]) {
      expect(paneTabOf(placeFile(p, ROOT))).toBe(p);
    }
  });

  it("opens a picture from outside the root by its absolute path, on the viewer's stage", () => {
    // THE MUTANT: pictures back to OUTSIDE_KINDS alone — a Library picture leaves the pane for the window viewer.
    for (const p of ["/tmp/x/hero.png", "/Users/ada/Realm/library/shot.JPG", "/tmp/x/scan.heic"]) expect(paneTabOf(placeFile(p, ROOT))).toBe(p);
  });

  it("opens a PDF from outside the root by its absolute path, in the PDF reader (#1182)", () => {
    // THE MUTANT: "pdf" out of the outside kinds — a PDF added to the Library opens as a still of page 1.
    for (const p of ["/Users/ada/Downloads/brief.pdf", "/tmp/x/SCAN.PDF"]) expect(paneTabOf(placeFile(p, ROOT))).toBe(p);
  });

  it("leaves what it draws through the root's preview server, and what it has no editor for, to the viewer", () => {
    for (const p of ["/tmp/x/guide.html", "/tmp/x/deck.pptx", "/tmp/x/data.csv", "/tmp/x/a.zip"]) {
      expect(paneTabOf(placeFile(p, ROOT))).toBeNull();
    }
    expect(paneTabOf(placeFile("~/notes.md", ROOT))).toBeNull();
  });
});

describe("one file, listed once", () => {
  it("drops from a later list what an earlier one shows, by where the file IS", () => {
    const entry = (id: string, path: string) => ({ id, sessionId: "s", spaceId: "sp", kind: "output" as const, path, name: path.split("/").pop()!, ext: "md", ts: 1, sessionTitle: "T", agentKind: "fake" });
    // The same file, written by one session as a relative path and by another as an absolute one.
    const session = homeFilesOf([entry("a", "notes/plan.md")], ROOT, () => "");
    const library = homeFilesOf([entry("b", `${ROOT}/notes/plan.md`), entry("c", `${ROOT}/other.md`)], ROOT, (e) => e.sessionTitle ?? "");
    const shown = new Set(session.map(identityOf));
    expect(withoutShown(library, shown).map((f) => f.name)).toEqual(["other.md"]);
    expect(withoutShown([checkoutFileOf("notes/plan.md", ROOT)], shown)).toEqual([]);
  });

  it("places a meeting by the space's folder: a relative tab when the pane is rooted there, the absolute path when it is not", () => {
    const note = { path: "meetings/2026-11-20 1405 Launch sync.md", modifiedAt: 2_000 };
    const file = `${ROOT}/${note.path}`;
    expect(meetingFileOf(note, ROOT, ROOT)).toMatchObject({ rel: note.path, abs: file, name: "2026-11-20 1405 Launch sync.md", ts: 2_000 });
    const elsewhere = meetingFileOf(note, ROOT, "/Users/ada/work/worktrees/pricing");
    expect(elsewhere).toMatchObject({ rel: null, abs: file });
    expect(paneTabOf(elsewhere)).toBe(file);
    // A session in the worktree that wrote its own file of the same relative name wrote a different file.
    const own = homeFilesOf([{ id: "a", sessionId: "s", spaceId: "sp", kind: "output" as const, path: note.path, name: "x.md", ext: "md", ts: 1, sessionTitle: "T", agentKind: "fake" }], "/Users/ada/work/worktrees/pricing", () => "");
    expect(withoutShown([elsewhere], new Set(own.map(identityOf)))).toEqual([elsewhere]);
  });

  it("marks the run of the name a search matched, and nothing when the name does not hold it", () => {
    expect(matchRun("launch-plan.md", "PLAN")).toEqual({ before: "launch-", match: "plan", after: ".md" });
    expect(matchRun("launch-plan.md", "lpm")).toBeNull();
    expect(matchRun("launch-plan.md", "  ")).toBeNull();
  });
});

describe("a new file, by its name", () => {
  it("lets the extension choose the editor", () => {
    expect(planNewFile("server.go")).toEqual({ ok: true, name: "server.go", kind: "code", says: "Opens in the code editor as Go" });
    expect(planNewFile("notes.md")).toMatchObject({ ok: true, kind: "doc", says: "Opens as a document" });
    expect(planNewFile("q3.csv")).toMatchObject({ ok: true, kind: "sheet" });
    expect(planNewFile(".gitignore")).toMatchObject({ ok: true, kind: "code" });
    // An extension the short list does not name still opens in the editor when the editor claims it;
    // one it has never heard of is refused rather than opened as a text file it might not be.
    expect(planNewFile("Cargo.lock")).toMatchObject({ ok: true, kind: "code", says: "Opens in the code editor" });
    expect(planNewFile("main.zig")).toMatchObject({ ok: false, says: "Realm has no editor for .zig files." });
  });

  it("waits on a name with no extension, and refuses what it cannot make here", () => {
    // 3.1 reads notebooks and writes none.
    expect(planNewFile("model.ipynb")).toEqual({ ok: false, says: "A .ipynb file opens here, but is not written here." });
    expect(planNewFile("server")).toBeNull();
    expect(planNewFile("   ")).toBeNull();
    expect(planNewFile("src/server.go")).toMatchObject({ ok: false });
    expect(planNewFile("archive.zip")).toMatchObject({ ok: false, says: "Realm has no editor for .zip files." });
    // A PDF or a picture is shown here and never written: it is not text.
    expect(planNewFile("shot.png")).toMatchObject({ ok: false });
    expect(planNewFile("brief.pdf")).toMatchObject({ ok: false });
    // THE MUTANT: check the name against the folder case-sensitively, on a filesystem that is not.
    expect(planNewFile("README.md", new Set(["readme.md"]))).toMatchObject({ ok: false, says: "README.md is already in this folder." });
  });

  it("swaps the extension and keeps the name — the language list's one move", () => {
    expect(withExtension("server.ts", "py")).toBe("server.py");
    expect(withExtension("deck.slides.md", "ts")).toBe("deck.ts");
    expect(withExtension("server", "go")).toBe("server.go");
    expect(withExtension("", "rs")).toBe("untitled.rs");
  });

  it("offers only languages the code editor claims and colours", () => {
    /* THE MUTANT: a language whose extension another editor claims (`.html` is the guide preview,
       `.md` the rich editor) or that has no grammar — the row would make a file that opens somewhere
       else, or opens grey. Plain text is the one row that is honestly grammar-less. */
    for (const { label, ext } of CODE_FILE_LANGUAGES) {
      expect(documentKindFor(`a.${ext}`), label).toBe("code");
      if (ext !== "txt") expect(codeLanguageFor(`a.${ext}`), label).not.toBe("text");
    }
    expect(new Set(CODE_FILE_LANGUAGES.map((l) => l.ext)).size).toBe(CODE_FILE_LANGUAGES.length);
  });
});

describe("Filter and Sort", () => {
  const now = new Date(2026, 11, 3, 15, 0).getTime();
  const day = 86_400_000;
  const file = (name: string, ts: number, extra: Partial<ReturnType<typeof homeFilesOf>[number]> = {}) => ({
    key: name, path: name, name, rel: name, abs: null, type: "doc", detail: "", ts, from: { sessionId: "s", spaceId: "sp", sessionTitle: "T", kind: "output" }, ...extra,
  }) as ReturnType<typeof homeFilesOf>[number];
  const files = [
    file("a.md", now - 1000, { facts: { starred: true, created: now - 9 * day, details: { size: 50, detail: null, progress: null } } }),
    file("b.pdf", now - 3 * day, { from: { sessionId: null, spaceId: null, sessionTitle: null, kind: "added" }, facts: { starred: false, created: now - 3 * day, details: { size: 900, detail: null, progress: null } } }),
    file("c.png", now - 20 * day, { facts: { starred: true, created: now - 20 * day, details: { size: 300, detail: null, progress: null } } }),
  ];
  const names = (b: Partial<typeof DEFAULT_BROWSE>) => shapeFiles(files, { ...DEFAULT_BROWSE, ...b }, now).map((f) => f.name);

  it("keeps the files that pass every filter, by day for the date choices", () => {
    expect(names({ date: "today" })).toEqual(["a.md"]);
    expect(names({ date: "week" })).toEqual(["a.md", "b.pdf"]);
    expect(names({ date: "month" })).toEqual(["a.md", "b.pdf", "c.png"]);
    expect(names({ starred: true })).toEqual(["a.md", "c.png"]);
    expect(names({ origin: "you" })).toEqual(["b.pdf"]);
    expect(names({ origin: "session", starred: true, date: "week" })).toEqual(["a.md"]);
  });

  it("orders by each sort's own first order, and turns it over when reversed", () => {
    expect(names({ sort: "size" })).toEqual(["b.pdf", "c.png", "a.md"]);
    expect(names({ sort: "size", reversed: true })).toEqual(["a.md", "c.png", "b.pdf"]);
    expect(names({ sort: "created" })).toEqual(["b.pdf", "a.md", "c.png"]);
    expect(names({ sort: "name", reversed: true })).toEqual(["c.png", "b.pdf", "a.md"]);
    expect(names({ sort: "kind" })).toEqual(["a.md", "c.png", "b.pdf"]);
  });

  it("reads a stored choice back, field by field, falling to the default for what is not one", () => {
    expect(readHomeBrowse({ sort: "size", date: "week", starred: true, kind: "pdf", origin: "you", reversed: true, foldersOnTop: false }))
      .toEqual({ sort: "size", date: "week", starred: true, kind: "pdf", origin: "you", reversed: true, foldersOnTop: false });
    expect(readHomeBrowse({ sort: "bogus", date: 3, starred: "yes" })).toEqual(DEFAULT_BROWSE);
    expect(readHomeBrowse(null)).toEqual(DEFAULT_BROWSE);
  });
});
