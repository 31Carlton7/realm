import { describe, expect, it } from "vitest";
import { boardAskContext } from "./board-ask";
import { designContext, type DesignElement } from "./browser-design";

const card = { id: "e00001", kind: "screen", title: "Home", file: "cards/home.html" };

describe("boardAskContext", () => {
  it("names the board, the card and its file", () => {
    const note = boardAskContext("boards/b.board", card);
    expect(note).toContain('the screen card "Home" (id e00001) on the board "boards/b.board"');
    expect(note).toContain('Its file is "cards/home.html"');
  });

  it("attaches the element the way design mode does", () => {
    const element = { selector: "#go", tag: "button", url: "", text: "Save" } as unknown as DesignElement;
    expect(boardAskContext("boards/b.board", card, element).endsWith(designContext(element))).toBe(true);
  });
});
