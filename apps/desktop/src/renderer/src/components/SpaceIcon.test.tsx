import { existsSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { render } from "@testing-library/react";
import type { ReactElement } from "react";
import { Icon } from "@realm/ui";
import { SpaceIcon } from "./SpaceIcon";
import { ShellGlyph } from "./ShellGlyph";
import { StoreContext, createAppStore } from "../state/store";
import { fakeApi, iconAsset } from "../state/store.test-fakes";

const picture = iconAsset("pic", "p1", { kind: "image", mime: "image/png", dataText: "data:image/png;base64,iVBORw0KGgo=" });
const store = createAppStore(fakeApi());
store.setState({ iconAssets: { p1: [picture] } });

const draw = (el: ReactElement) => render(<StoreContext.Provider value={store}>{el}</StoreContext.Provider>).container;
/** A glyph by its parts: the path data, and whether it is filled or stroked. */
const drawn = (el: ReactElement) => [...draw(el).querySelectorAll("path, circle")]
  .map((p) => [p.getAttribute("d"), p.getAttribute("fill"), p.getAttribute("stroke")]);
/** Without the Pro token the solid map holds the outline glyphs, so "solid differs" is only checkable with it. */
const solidInstalled = existsSync(resolve(dirname(fileURLToPath(import.meta.url)), "../../../../../../packages/ui/node_modules/@hugeicons-pro/core-solid-standard/package.json"));

describe("SpaceIcon", () => {
  it("draws a tile's glyph from the solid map", () => {
    expect(drawn(<SpaceIcon icon="rocket" size={16} solid />)).toEqual(drawn(<Icon name="rocket" size={16} solid />));
    expect(drawn(<SpaceIcon icon="hugeicon:folder" size={16} solid />)).toEqual(drawn(<Icon name="folder" size={16} solid />));
    expect(drawn(<SpaceIcon icon="rocket" size={16} />)).toEqual(drawn(<Icon name="rocket" size={16} />));
  });

  it.skipIf(!solidInstalled)("fills the glyph where the Pro solid pack is installed", () => {
    const solid = drawn(<SpaceIcon icon="rocket" size={16} solid />);
    expect(solid).not.toEqual(drawn(<SpaceIcon icon="rocket" size={16} />));
    expect(solid.every(([, fill, stroke]) => fill === "currentColor" && stroke === null)).toBe(true);
  });

  it("draws an emoji and a picture the same with solid or without", () => {
    for (const icon of ["emoji:🚀", "asset:pic"]) {
      expect(draw(<SpaceIcon icon={icon} size={16} solid />).innerHTML).toBe(draw(<SpaceIcon icon={icon} size={16} />).innerHTML);
    }
    expect(draw(<SpaceIcon icon="asset:pic" size={16} solid />).querySelector("img")?.getAttribute("src")).toBe(picture.dataText);
  });

  it("stands a missing picture in with the folder, solid on a tile", () => {
    expect(drawn(<SpaceIcon icon="asset:gone" size={16} solid />)).toEqual(drawn(<Icon name="folder" size={16} solid />));
    expect(drawn(<SpaceIcon icon="asset:gone" size={16} />)).toEqual(drawn(<Icon name="folder" size={16} />));
  });

  it("draws the shell's pinned home without solid, and the solid home with it", () => {
    expect(drawn(<SpaceIcon icon="home-09" size={16} shell />)).toEqual(drawn(<ShellGlyph name="home-09" size={16} />));
    expect(drawn(<SpaceIcon icon="home-09" size={16} shell solid />)).toEqual(drawn(<Icon name="home-09" size={16} solid />));
  });
});
