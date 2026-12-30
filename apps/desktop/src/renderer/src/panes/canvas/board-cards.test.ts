import { describe, expect, it } from "vitest";
import { BoardCardSchema } from "@realm/contracts";
import { cardLabel, noteKind } from "./board-cards";

const TABLE = "| Task | Owner |\n| --- | --- |\n| Launch post | Maya |\n| Press list | Jon |";
const MERMAID = "```mermaid\nflowchart LR\n  A --> B\n```";
const CHART = "```realm-chart\n{\"kind\":\"bar\",\"data\":[]}\n```";

describe("a note's label names what it holds", () => {
  it("is Table, Diagram or Chart when that is all the note is", () => {
    expect(noteKind(TABLE)).toBe("Table");
    expect(noteKind(`\n${MERMAID}\n\n`)).toBe("Diagram");
    expect(noteKind(CHART)).toBe("Chart");
  });

  it("is Note for prose, for a drawing with words round it, and for two drawings", () => {
    expect(noteKind("# Open questions\n\n- Who answers the press?")).toBe("Note");
    expect(noteKind(`Where the emails go:\n\n${MERMAID}`)).toBe("Note");
    expect(noteKind(`${MERMAID}\n\n${MERMAID}`)).toBe("Note");
    expect(noteKind(`${TABLE}\n\nDue in November.`)).toBe("Note");
    expect(noteKind("```ts\nconst a = 1;\n```")).toBe("Note");
  });

  it("never splices the fence's language into the label", () => {
    const note = BoardCardSchema.parse({ id: "aaaaaa", kind: "note", file: "cards/aaaaaa.md", x: 0, y: 0, w: 300, h: 200 });
    for (const text of [MERMAID, CHART, TABLE, "words"]) {
      const { kind, aside } = cardLabel(note, text);
      expect(["Note", "Table", "Diagram", "Chart"]).toContain(kind);
      expect(aside).toBe("");
    }
  });
});

describe("the other labels", () => {
  const card = (o: Record<string, unknown>) => BoardCardSchema.parse({ id: "bbbbbb", x: 0, y: 0, w: 390, h: 844, ...o });

  it("names a picture by its file, and a screen by its title and width", () => {
    expect(cardLabel(card({ kind: "image", file: "assets/app-store-1.png" }), undefined)).toEqual({ kind: "Image", aside: "app-store-1.png" });
    expect(cardLabel(card({ kind: "screen", file: "cards/bbbbbb.html", title: "Take 1" }), undefined)).toEqual({ kind: "Take 1", aside: "390" });
  });

  it("keeps a kind this version does not know, by its own name", () => {
    expect(cardLabel(card({ kind: "sticker" }), undefined)).toEqual({ kind: "Card", aside: "sticker" });
  });
});
