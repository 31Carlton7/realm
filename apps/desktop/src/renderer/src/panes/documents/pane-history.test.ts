import { describe, expect, it } from "vitest";
import { EMPTY_HISTORY, arrive, folderCrumbs, renameStops, stepTarget, type History, type Stop } from "./pane-history";

const home = (folder = ""): Stop => ({ kind: "home", folder });
const file = (path: string): Stop => ({ kind: "file", path });
const always = () => true;
const walk = (h: History, by: -1 | 1, reachable = always): History => {
  const i = stepTarget(h, by, reachable);
  return i === null ? h : { ...h, at: i };
};
const visits = (...stops: Stop[]) => stops.reduce((h, s) => arrive(h, s, always), EMPTY_HISTORY);

describe("the documents pane's history", () => {
  it("adds each new place after the current one, and not the place already shown", () => {
    const h = visits(home(), home("notes"), file("notes/a.md"), file("notes/a.md"));
    expect(h.stops).toEqual([home(), home("notes"), file("notes/a.md")]);
    expect(h.at).toBe(2);
  });

  it("walks back and forward, and stops at either end", () => {
    let h = visits(home(), file("a.md"), file("b.md"));
    h = walk(h, -1);
    expect(h.stops[h.at]).toEqual(file("a.md"));
    h = walk(walk(h, -1), -1);
    expect(h.at).toBe(0);
    expect(stepTarget(h, -1, always)).toBeNull();
    h = walk(h, 1);
    expect(h.stops[h.at]).toEqual(file("a.md"));
    expect(stepTarget(walk(h, 1), 1, always)).toBeNull();
  });

  it("drops the stops ahead when a new place is visited after going back", () => {
    let h = walk(walk(visits(home(), file("a.md"), file("b.md")), -1), -1);
    h = arrive(h, home("docs"), always);
    expect(h.stops).toEqual([home(), home("docs")]);
    expect(stepTarget(h, 1, always)).toBeNull();
  });

  it("steps over a file whose tab has closed, and over a stop that is the place on screen", () => {
    const open = (s: Stop) => !(s.kind === "file" && s.path === "b.md");
    const h = visits(file("a.md"), home(), file("b.md"), file("a.md"));
    // Back from a.md skips the closed b.md and lands on the home.
    expect(h.stops[stepTarget(h, -1, open)!]).toEqual(home());
    // Forward from the home skips the closed b.md and lands on the last a.md.
    const atHome = { ...h, at: 1 };
    expect(stepTarget(atHome, 1, open)).toBe(3);
    // A list of a.md, b.md (closed), a.md: Back from the last a.md has nowhere new to go.
    const twice = visits(file("a.md"), file("b.md"), file("a.md"));
    expect(stepTarget(twice, -1, open)).toBeNull();
  });

  it("puts what the pane shows next in the spot of a file closed while it was on screen", () => {
    let h = visits(home(), file("a.md"), file("b.md"));
    h = walk(h, -1); // on a.md, b.md ahead
    const closed = (s: Stop) => !(s.kind === "file" && s.path === "a.md");
    h = arrive(h, file("b.md"), closed);
    expect(h.stops).toEqual([home(), file("b.md"), file("b.md")]);
    expect(h.at).toBe(1);
    expect(stepTarget(h, 1, closed)).toBeNull();
  });

  it("keeps a folder of the home as a stop of its own", () => {
    let h = visits(home(), home("notes"), home("notes/week 1"), file("notes/week 1/a.md"));
    h = walk(h, -1);
    expect(h.stops[h.at]).toEqual(home("notes/week 1"));
    h = walk(h, -1);
    expect(h.stops[h.at]).toEqual(home("notes"));
  });

  it("follows a rename on every stop of the file", () => {
    const h = renameStops(visits(file("a.md"), home(), file("a.md")), "a.md", "b.md");
    expect(h.stops).toEqual([file("b.md"), home(), file("b.md")]);
  });
});

describe("a folder's crumb", () => {
  it("is the Library and then each folder down", () => {
    // THE MUTANT: the first step named for the space's folder, as the file's crumb once was.
    expect(folderCrumbs("notes/week 1")).toEqual({
      shown: [{ name: "Library", folder: "" }, { name: "notes", folder: "notes" }, { name: "week 1", folder: "notes/week 1" }],
      hidden: [],
    });
    expect(folderCrumbs("")).toEqual({ shown: [{ name: "Library", folder: "" }], hidden: [] });
  });

  it("past two folders keeps the deepest and folds the rest into a menu", () => {
    // THE MUTANT: `<= most` as `<= most + 1`, which draws a third folder whole beside the others.
    expect(folderCrumbs("a/b").hidden).toEqual([]);
    const { shown, hidden } = folderCrumbs("a/b/c");
    expect(shown).toEqual([{ name: "Library", folder: "" }, { name: "c", folder: "a/b/c" }]);
    expect(hidden).toEqual([{ name: "a", folder: "a" }, { name: "b", folder: "a/b" }]);
  });
});
