import { describe, expect, it } from "vitest";
import type { LibraryListing } from "@realm/contracts";
import { cellBackground, instanceAt, instanceTexts, searchLibraries } from "./library-panel";
import { dropOps } from "./library-drop";

const lib = (id: string, name: string, components: [string, Record<string, string[]>?][]): LibraryListing => ({
  id, name, place: "realm", source: { kind: "realm" }, license: { id: "MIT", scope: "any" },
  components: components.map(([n, properties = {}]) => ({ name: n, properties, texts: [] })),
});
const LIBS = [lib("iphone", "Realm iPhone", [["Button", { Style: ["Filled", "Plain"] }], ["List"], ["Tab Bar"]]), lib("web", "Realm web", [["Button"], ["Card"]])];

describe("search", () => {
  it("keeps each library with only the components every word matches, by name, library or axis value", () => {
    expect(searchLibraries(LIBS, "").map((g) => g.components.length)).toEqual([3, 2]);
    expect(searchLibraries(LIBS, "button").map((g) => [g.library.id, g.components.map((c) => c.name)])).toEqual([["iphone", ["Button"]], ["web", ["Button"]]]);
    expect(searchLibraries(LIBS, "iphone tab").map((g) => g.components.map((c) => c.name))).toEqual([["Tab Bar"]]);
    expect(searchLibraries(LIBS, "plain")[0]!.components.map((c) => c.name)).toEqual(["Button"]);
    expect(searchLibraries(LIBS, "slider")).toEqual([]);
  });

  it("lists the board's own libraries first, then the person's, then Realm's", () => {
    const mine = { ...lib("mine", "Mine", [["Row"]]), place: "imported" as const }, board = { ...lib("zzz", "Board kit", [["Row"]]), place: "board" as const };
    expect(searchLibraries([...LIBS, mine, board], "").map((g) => g.library.id)).toEqual(["zzz", "mine", "iphone", "web"]);
  });
});

describe("tiles", () => {
  it("crops each component's cell from its library's sheet", () => {
    expect(cellBackground(0, 4, 6)).toEqual({ size: "400% 200%", position: "0% 0%" });
    expect(cellBackground(5, 4, 6)).toEqual({ size: "400% 200%", position: "33.33333333333333% 100%" });
    expect(cellBackground(0, 4, 1)).toEqual({ size: "400% 100%", position: "0% 0%" });
  });
});

describe("where a press or a drop lands", () => {
  it("goes into the spot the page named, at the end of the screen without one, or onto a new screen on the ground", () => {
    const spot = { into: "main > section", at: 2, line: { x: 0, y: 0, w: 1, h: 2 } };
    expect(dropOps("iphone/Button", { card: "aaaaaa", spot })).toEqual([{ op: "card.component", id: "aaaaaa", insert: { component: "iphone/Button", into: "main > section", at: 2 } }]);
    expect(dropOps("iphone/Button", { card: "aaaaaa", spot: null })).toEqual([{ op: "card.component", id: "aaaaaa", insert: { component: "iphone/Button", into: null, at: null } }]);
    const [add] = dropOps("iphone/Tab Bar", { at: { x: 500, y: 400 } });
    expect(add).toMatchObject({ op: "card.add", cards: [{ card: { kind: "screen", title: "Tab Bar", x: 305, y: 250, w: 390, h: 300 }, body: `<div data-rc="iphone/Tab Bar"></div>\n` }] });
  });
});

describe("the chosen instance", () => {
  it("reads its component, axes and texts from the screen's file", () => {
    const html = `<main><div data-rc="iphone/Button" id="go" data-variant="Style=Plain, Size=Large" data-prop-label="Save"></div><p id="p">x</p></main>`;
    expect(instanceAt(html, "#go")).toEqual({ component: "iphone/Button", variant: { Style: "Plain", Size: "Large" }, props: { label: "Save" }, held: [] });
    expect(instanceAt(html, "#p")).toBeNull();
    expect(instanceAt(html, "#gone")).toBeNull();
  });

  it("reads the words the card gives a slot as a child, over the prop, and leaves out a slot that holds more than words", () => {
    const html = `<div data-rc="iphone/Row" id="r" data-prop-title="Prop"><span slot="title"> Walk </span><span slot="icon"><svg></svg></span><b slot="value">1</b><b slot="value">2</b><p>x</p></div>`;
    expect(instanceAt(html, "#r")).toEqual({ component: "iphone/Row", variant: {}, props: { title: "Walk" }, held: ["icon", "value"] });
  });

  it("offers the chosen variant's words, the first of each axis when none is named, then any others the card gives", () => {
    const listing = { name: "Segmented", properties: { Segments: ["2", "3"] },
      texts: [{ name: "first", words: "Day" }, { name: "third", words: "Month", when: [{ Segments: "3" }] }, { name: "icon", words: "x" }] };
    const instance = { component: "iphone/Segmented", variant: {}, props: { hint: "h" }, held: ["icon"] };
    expect(instanceTexts(instance, listing).map((t) => t.name)).toEqual(["first", "hint"]);
    expect(instanceTexts({ ...instance, variant: { Segments: "3" } }, listing)).toEqual([{ name: "first", words: "Day" }, { name: "third", words: "Month" }, { name: "hint", words: "" }]);
  });
});
