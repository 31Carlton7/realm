import { beforeEach, describe, expect, it } from "vitest";
import type { BoardCard, CommentThread } from "@realm/contracts";
import { PIN, PIN_INSET, askDraft, commentPlace, elementBox, gather, isUnread, listOrder, pinBox, pinPlace, readSeen, writeSeen, type Pin } from "./board-comments";

const card = { x: 100, y: 200, w: 390, h: 844 };
const thread = (id: string, at: CommentThread["at"], messages: Partial<CommentThread["messages"][number]>[] = [{ by: "you", at: 1, text: "Hi" }]): CommentThread =>
  ({ id, card: "c7f2a1", at, resolved: false, messages: messages.map((m) => ({ by: "you", at: 1, text: "", ...m })) });

describe("a pin's place", () => {
  it("is its element's top right corner, from where the page says the element is", () => {
    const t = thread("t1", { selector: "main > h1", x: 10, y: 10 });
    expect(pinPlace(t, card, new Map([["main > h1", { x: 20, y: 40, w: 200, h: 30 }]]))).toEqual({ at: { x: 320, y: 240 }, gone: false });
  });

  it("is where the element was when the page has not said, and the card's corner once the page says it has gone", () => {
    const t = thread("t1", { selector: "main > h1", x: 220, y: 40 });
    expect(pinPlace(t, card, undefined)).toEqual({ at: { x: 320, y: 240 }, gone: false });
    expect(pinPlace(t, card, new Map([["main > h1", null]]))).toEqual({ at: { x: 490, y: 200 }, gone: true });
  });

  it("stays inside its card, so it never covers the card's name over it", () => {
    const box = pinBox({ x: 490, y: 200 }, card, { left: 0, top: 0, scale: 0.5 });
    expect(box.y).toBe(100 + PIN_INSET);
    expect(box.x + PIN).toBeLessThanOrEqual(245 - PIN_INSET);
    expect(pinPlace(thread("t1", { x: -50, y: -50 }), card, undefined).at).toEqual({ x: 100, y: 200 });
  });
});

describe("where a comment's box opens", () => {
  const ground = { w: 800, h: 600 }, size = { w: 300, h: 200 };
  const covers = (at: { x: number; y: number }, r: { x: number; y: number; w: number; h: number }) =>
    at.x < r.x + r.w && at.x + size.w > r.x && at.y < r.y + r.h && at.y + size.h > r.y;
  const at = (y: number, h = 40) => {
    const element = { x: 100, y, w: 240, h }, pin = { x: 328, y: y - PIN / 2, w: PIN, h: PIN };
    return { element, pin, box: commentPlace(pin, element, size, ground) };
  };

  it("is under the element it is on, or over it near the foot of the board, never on it or its pin", () => {
    for (const y of [80, 520]) {
      const { element, pin, box } = at(y);
      expect(covers(box, element) || covers(box, pin)).toBe(false);
      expect(box.y > y).toBe(y === 80);
    }
  });

  it("is beside its pin when the element fills the board's height, and on a point of a card", () => {
    const { element, pin, box } = at(60, 520);
    expect(box).toEqual(commentPlace(pin, null, size, ground));
    expect(covers(box, element) || covers(box, pin)).toBe(false);
  });

  it("knows an element of a card's page by where it is on the board", () => {
    expect(elementBox({ x: 20, y: 40, w: 200, h: 30 }, card, { left: 10, top: 5, scale: 0.5 })).toEqual({ x: 70, y: 125, w: 100, h: 15 });
  });
});

describe("gathering", () => {
  const pin = (id: string, x: number, y: number): Pin => ({ thread: thread(id, undefined), box: { x, y, w: PIN, h: PIN }, gone: false });
  it("draws pins closer than a pin's width as one, and leaves the others apart", () => {
    const groups = gather([pin("a", 0, 0), pin("b", 10, 6), pin("c", 60, 0)]);
    expect(groups.map((g) => g.pins.map((p) => p.thread.id))).toEqual([["a", "b"], ["c"]]);
  });
});

describe("what has been read", () => {
  beforeEach(() => localStorage.clear());

  it("is an answer from anyone but you newer than this Mac last read, kept per board on this Mac", () => {
    const t = thread("t1", undefined, [{ by: "you", at: 1 }, { by: "Claude", at: 5 }]);
    expect(isUnread(t, {})).toBe(true);
    writeSeen("/a.board", { t1: 5 });
    expect(isUnread(t, readSeen("/a.board"))).toBe(false);
    expect(readSeen("/b.board")).toEqual({});
    expect(isUnread(thread("t2", undefined, [{ by: "you", at: 9 }]), {})).toBe(false);
    expect(isUnread(thread("t3", undefined, [{ by: "you", at: 1 }, { by: "Claude", at: 7, retracted: true }]), {})).toBe(false);
  });

  it("lists unread first, then the newest", () => {
    const old = thread("old", undefined, [{ by: "Claude", at: 1 }]);
    const fresh = thread("fresh", undefined, [{ by: "you", at: 9 }]);
    const mid = thread("mid", undefined, [{ by: "you", at: 5 }]);
    expect(listOrder([fresh, mid, old], {}).map((t) => t.id)).toEqual(["old", "fresh", "mid"]);
    expect(listOrder([fresh, mid, old], { old: 1 }).map((t) => t.id)).toEqual(["fresh", "mid", "old"]);
  });
});

describe("the draft for the agent", () => {
  it("names the board, each thread's card and element, and who said what", () => {
    const cards = [{ id: "c7f2a1", kind: "screen", title: "Take 1", x: 0, y: 0, w: 1, h: 1 } as BoardCard];
    const draft = askDraft("boards/first.board", [thread("t1", { selector: "button.rec" }, [{ by: "you", text: "Say what it does" }, { by: "Claude", text: "Changed it" }])], cards);
    expect(draft).toBe([
      "Comments on the board boards/first.board:",
      "- On \"Take 1\" (card c7f2a1), at `button.rec`, thread t1:",
      "  you: Say what it does",
      "  Claude: Changed it",
      "Answer each on the board with comment_reply, and resolve the ones you have done.",
    ].join("\n"));
  });
});
