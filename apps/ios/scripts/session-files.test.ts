import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

/** What a session's agent made and changed is one screen, reached from the session itself: its More
 *  menu and its info sheet's Files both open it, and each card previews the file from what the Mac sends. */
const read = (path: string) => readFileSync(new URL(`../Realm/${path}`, import.meta.url), "utf8");

describe("a session's files", () => {
  it("open from the session's More menu and its info sheet", () => {
    expect(read("Views/SessionActions.swift")).toMatch(/Button\("Files", hugeicon: "documents"\) \{ model\.path\.append\(\.sessionFiles\(row\.id\)\) \}/);
    expect(read("Views/SessionInfoView.swift")).toMatch(/model\.path\.append\(\.sessionFiles\(sessionId\)\)/);
    expect(read("Views/RootView.swift")).toMatch(/case \.sessionFiles\(let id\): SessionFilesView\(sessionId: id\)/);
    expect(read("Views/RootView.swift")).toMatch(/case \.turnDiff\(let ref\):\s+DiffView\(file: ref\.file, checkpointId: ref\.checkpointId/);
  });

  it("list what was made apart from what was changed", () => {
    const view = read("Views/SessionFilesView.swift");
    expect(view).toMatch(/section\("Made", glyph: "add", files: made/);
    expect(view).toMatch(/section\("Changed", glyph: "edit", files: changed/);
  });

  it("preview a picture, a PDF's first page and a text's head", () => {
    const view = read("Views/SessionFilesView.swift");
    expect(view).toMatch(/model\.loadThumbnail\(path, in: sessionId/);
    expect(view).toMatch(/PDFDocument\(url: url\)\?\.page\(at: 0\)\?\.thumbnail/);
    expect(view).toMatch(/AgentFileHead\.lines\(words/);
  });
});
