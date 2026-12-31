import { describe, expect, it } from "vitest";
import { allItems, emptyLayout, type Item, type Layout, type WindowView } from "@realm/contracts";
import { panesElsewhere, sessionWindowView, withoutPanesElsewhere } from "./session-window";

const item = (id: string, kind: Item["kind"], refId = id): Item => ({ id, kind, refId, title: id } as Item);
const leaf = (itemId: string | null): Layout => ({ ...emptyLayout(), itemId });
const split = (...children: Layout[]): Layout => ({ type: "split", id: `split-${children.length}`, dir: "row", sizes: children.map(() => 100 / children.length), children } as unknown as Layout);

const a = item("iA", "session", "sA");
const b = item("iB", "session", "sB");
const term = item("iT", "terminal");
const view = (layout: Layout): WindowView => ({ layout, zoomedLeafId: null, sidePanes: {} });

describe("a session is in one place", () => {
  it("the space's window gives up the pane of a session open in its own window, and keeps the rest", () => {
    /* THE mutant: no prune, and the session is on screen twice, two prompters writing one draft. */
    const before = view(split(leaf("iA"), leaf("iB"), leaf("iT")));
    expect(panesElsewhere(before, [a, b, term], ["sA"])).toEqual(["iA"]);
    const after = withoutPanesElsewhere(before, [a, b, term], ["sA"]);
    expect(allItems(after.layout)).toEqual(["iB", "iT"]);
  });

  it("gives up nothing while no session is in a window of its own, nor for a session it does not show", () => {
    const before = view(split(leaf("iA"), leaf("iT")));
    expect(withoutPanesElsewhere(before, [a, term], [])).toBe(before);
    expect(withoutPanesElsewhere(before, [a, b, term], ["sB"])).toBe(before);
  });

  it("never takes a pane that is not a session's, even one whose id matches", () => {
    const before = view(split(leaf("iA"), leaf("iT")));
    expect(panesElsewhere(before, [a, term], ["iT"])).toEqual([]);
  });

  it("the session window shows the one session alone, with the side pane it kept and nothing else", () => {
    const kept: WindowView = { layout: split(leaf("iB"), leaf("iT")), zoomedLeafId: null, panelShare: 0.4,
      sidePanes: { iA: { tabs: ["iX"], itemId: "iX" }, iB: { tabs: ["iY"], itemId: "iY" } } };
    const shown = sessionWindowView(a, kept);
    expect(allItems(shown.layout)).toEqual(["iA"]);
    expect(shown.sidePanes).toEqual({ iA: { tabs: ["iX"], itemId: "iX" } });
    expect(shown.panelShare).toBe(0.4);
    expect(sessionWindowView(a, null)).toMatchObject({ zoomedLeafId: null, sidePanes: {} });
  });
});
