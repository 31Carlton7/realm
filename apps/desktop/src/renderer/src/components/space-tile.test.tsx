import { afterEach, describe, expect, it } from "vitest";
import { act, cleanup, render } from "@testing-library/react";
import type { ReactElement } from "react";
import type { IconAsset } from "@realm/contracts";
import { Icon } from "@realm/ui";
import { SpaceTile } from "./SpaceIcon";
import { StoreContext, createAppStore } from "../state/store";
import { fakeApi, iconAsset } from "../state/store.test-fakes";

/** A space's tile wherever the space is named (design.md, Icons): its picture edge to edge with no
 *  colour under it, or its own glyph, solid, on its colour. */
const picture = iconAsset("pic", "p1", { kind: "image", mime: "image/png", dataText: "data:image/png;base64,iVBORw0KGgo=" });
const generated = iconAsset("gen", "p1", { kind: "generated", mime: "image/svg+xml", dataText: '<svg viewBox="0 0 24 24"><circle cx="12" cy="12" r="9"/></svg>' });

afterEach(cleanup);

function draw(el: ReactElement, assets: Record<string, IconAsset[]> = { p1: [picture, generated] }) {
  const store = createAppStore(fakeApi());
  store.setState({ iconAssets: assets });
  const { container } = render(<StoreContext.Provider value={store}>{el}</StoreContext.Provider>);
  return { store, tile: () => container.querySelector<HTMLElement>(".space-tile-mark")! };
}
const paths = (root: Element) => [...root.querySelectorAll("path, circle")].map((p) => [p.getAttribute("d"), p.getAttribute("fill")]);

describe("SpaceTile", () => {
  it("draws a picture space as the picture, edge to edge, with no colour under it", () => {
    // THE MUTANT: the picture shrunk onto the colour tile, the colour a ring round it (the owner, 12-04).
    const { tile } = draw(<SpaceTile icon="asset:pic" color="#ffffff" size={14} glyph={9} />);
    const img = tile().querySelector("img")!;
    expect(img).toHaveClass("space-picture");
    expect(img).toHaveAttribute("src", picture.dataText);
    expect(img.hasAttribute("width")).toBe(false);
    expect(tile().style.backgroundColor).toBe("");
    expect(tile()).toHaveAttribute("data-picture");
    expect(tile().children).toHaveLength(1);
  });

  it("draws a glyph space as its own glyph, solid, on its colour", () => {
    // THE MUTANT: a cube for every space, which the file card drew.
    const { tile } = draw(<SpaceTile icon="rocket" color="#4cc9f0" size={14} glyph={9} />);
    expect(tile().style.backgroundColor).toBe("rgb(76, 201, 240)");
    expect(tile().hasAttribute("data-picture")).toBe(false);
    const svg = tile().querySelector("svg")!;
    expect(svg.getAttribute("width")).toBe("9");
    const { container } = render(<Icon name="rocket" size={9} solid />);
    expect(paths(svg)).toEqual(paths(container));
    expect(paths(svg)).not.toEqual(paths(render(<Icon name="cube" size={9} solid />).container));
  });

  it("keeps the colour tile under a generated icon, which is a glyph and not a picture", () => {
    const { tile } = draw(<SpaceTile icon="asset:gen" color="#7c6cff" size={14} glyph={9} />);
    expect(tile().style.backgroundColor).toBe("rgb(124, 108, 255)");
    expect(tile().querySelector("img")).toBeNull();
    expect(tile().querySelector("circle")).not.toBeNull();
  });

  it("stands the folder in on the colour until its picture is loaded, then is the picture", () => {
    const { store, tile } = draw(<SpaceTile icon="asset:pic" color="#38bdf8" size={14} glyph={9} />, {});
    expect(tile().querySelector("img")).toBeNull();
    expect(tile().style.backgroundColor).toBe("rgb(56, 189, 248)");
    act(() => store.setState({ iconAssets: { p2: [picture] } }));
    expect(tile().querySelector("img.space-picture")).toHaveAttribute("src", picture.dataText);
    expect(tile().style.backgroundColor).toBe("");
  });

  it("takes its size from its surface, on the corner the code gives a tile that size", () => {
    const rung = (size: number) => draw(<SpaceTile icon="rocket" color="#4cc9f0" size={size} glyph={9} />).tile();
    expect(rung(14).style.getPropertyValue("--space-tile-size")).toBe("14px");
    expect([14, 16, 18, 24, 28, 48].map((size) => rung(size).dataset.rung)).toEqual(["xs", "xs", "sm", "sm", "sm", "md"]);
  });
});
