import { describe, expect, it } from "vitest";
import { badCardPath, parseBoard } from "./board-files";

describe("badCardPath", () => {
  const none = new Set<string>();
  it("takes a plain name inside the board", () => {
    expect(badCardPath("cards/c7f2a1.html", none)).toBeNull();
    expect(badCardPath("assets/hero.jpg", none)).toBeNull();
    expect(badCardPath("libraries/kit/c/button.html", none)).toBeNull();
  });

  it("refuses every name that could reach outside the board or a file it must not touch", () => {
    for (const bad of ["", "../x.md", "cards/../../x.md", "/etc/passwd", "C:/x", "cards\\x.md", "cards//x.md", "./cards/x.md",
      "a\0b", ".bin/old.md", "board.json", "Board.JSON", "comments.json", ".env", "cards/id_rsa", "cards/.ssh/config"]) {
      expect(badCardPath(bad, none), JSON.stringify(bad)).not.toBeNull();
    }
  });

  it("refuses a file of a library licensed for this Mac only", () => {
    expect(badCardPath("libraries/ios27/c/button.html", new Set(["ios27"]))).toMatch(/this Mac only/);
    expect(badCardPath("Libraries/iOS27/c/button.html", new Set(["ios27"]))).toMatch(/this Mac only/);
  });
});

describe("parseBoard", () => {
  it("names the line where board.json stops parsing", () => {
    const out = parseBoard('{\n  "format": "realm-board/1",\n  "cards": [\n    { "id" 1 }\n');
    expect("broken" in out && out.broken.line).toBe(4);
    const short = parseBoard('{\n  "format": "realm-board/1",\n  "cards": [\n');
    expect("broken" in short && short.broken.line).toBe(3);
  });

  it("calls a board of another format broken rather than reading it as this one", () => {
    const out = parseBoard('{ "format": "realm-board/2", "cards": [] }');
    expect("broken" in out && out.broken.message).toMatch(/^format/);
  });
});
