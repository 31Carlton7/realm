import { describe, expect, it } from "vitest";
import { BoardOpSchema, BoardSchema, CardFieldsSchema, KnownCardSchema, Methods, Events } from "./index";

const card = { id: "c7f2a1", kind: "screen", file: "cards/c7f2a1.html", title: "A", x: 0, y: 0, w: 390, h: 844, z: 1, by: "agent", rev: 4 };

describe("board.json", () => {
  it("keeps fields a later version adds, at every level", () => {
    const later = {
      format: "realm-board/1", title: "T", grid: { snap: 8 },
      cards: [{ ...card, colour: "teal", uses: [{ component: "kit/Button", variant: { Size: "L" }, slot: "a" }] }],
      removed: [{ card: { ...card, id: "000001", pinned: true }, bin: ".bin/x.html", at: 1, why: "dup" }],
      variants: [{ id: "b", name: "B", branch: "realm/b", platform: "web", colour: "red" }],
      libraries: [{ id: "kit", name: "Kit", source: { kind: "realm", etag: "1" }, license: { id: "MIT", scope: "board", note: "n" }, extra: 1 }],
      fonts: [{ family: "Inter", how: "file", file: "assets/Inter.woff2", license: "OFL-1.1", axes: ["wght"] }],
    };
    const doc = BoardSchema.parse(later);
    expect(JSON.parse(JSON.stringify(doc))).toMatchObject(later);
  });

  it("reads a card of a kind it does not know, and adds only the kinds it does", () => {
    const doc = BoardSchema.parse({ format: "realm-board/1", cards: [{ ...card, kind: "table" }] });
    expect(doc.cards[0]!.kind).toBe("table");
    expect(KnownCardSchema.safeParse({ ...card, kind: "table" }).success).toBe(false);
    expect(KnownCardSchema.safeParse({ ...card, kind: "live", file: undefined, variant: "b", route: "/settings" }).success).toBe(true);
    expect(KnownCardSchema.safeParse({ ...card, kind: "sim", variant: "b", screen: "settings", device: "iPhone 17 Pro" }).success).toBe(true);
    expect(KnownCardSchema.safeParse({ ...card, kind: "note", file: undefined }).success).toBe(false);
  });

  it("refuses an id that could not be a file name", () => {
    expect(BoardSchema.safeParse({ format: "realm-board/1", cards: [{ ...card, id: "../x" }] }).success).toBe(false);
    expect(BoardOpSchema.safeParse({ op: "card.remove", ids: ["c7f2a1/.."] }).success).toBe(false);
    expect(BoardOpSchema.safeParse({ op: "comment.reply", thread: "../t", text: "hi" }).success).toBe(false);
  });

  it("reads only its own format", () => {
    expect(BoardSchema.safeParse({ format: "realm-board/2" }).success).toBe(false);
  });

  it("card.set changes fields only, never leaving one present as undefined", () => {
    expect(CardFieldsSchema.parse({ x: 4 })).toEqual({ x: 4 });
  });
});

describe("canvas calls", () => {
  it("are on the wire", () => {
    for (const m of ["canvas.read", "canvas.apply", "canvas.select", "canvas.restore"]) expect(Methods).toHaveProperty([m]);
    expect(Events).toHaveProperty(["canvas.changed"]);
    // An author sent with the op is dropped: the server signs what the window sends.
    expect(Methods["canvas.apply"].params.parse({ spaceId: "01ARZ3NDEKTSV4RRFFQ69G5FAV", board: "boards/a.board", by: "Claude", op: { op: "card.restore", ids: ["c7f2a1"] } })).not.toHaveProperty("by");
  });
});
