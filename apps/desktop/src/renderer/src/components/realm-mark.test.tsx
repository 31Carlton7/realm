import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { render } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { BrowserErrorPage } from "../panes/browser/BrowserErrorPage";
import { REALM_MARK_PATH, REALM_MARK_VIEWBOX } from "./RealmMark";

const here = dirname(fileURLToPath(import.meta.url));
const flatSvg = readFileSync(join(here, "../../../../../../resources/icon-src/mark-flat.svg"), "utf8");
/** The spiral the browser pane used to wear: Realm's old hexagon wound in on itself. */
const OLD_SPIRAL = "M18.99 20.48";
/** An error page while its Reload is on its way: the mark busy. */
const BusyErrorPage = () => <BrowserErrorPage error={{ code: -102, name: "ERR_CONNECTION_REFUSED", url: "http://localhost:3000/" }} busy onReload={() => {}} />;

describe("Realm's flat mark in the window", () => {
  /* A copy, because a glyph inside a component cannot fetch its geometry — and a copy that drifts from
     resources/icon-src/mark.mjs is a second logo. */
  it("is resources/icon-src/mark-flat.svg's path, cropped to the silhouette", () => {
    expect(flatSvg).toContain(`d="${REALM_MARK_PATH}"`);
    expect(flatSvg).toContain('fill-rule="evenodd"');
    expect(REALM_MARK_VIEWBOX).toBe("0 6.6795 40 34.641");
  });

  it("is what a page that did not load wears, in place of the spiral", () => {
    const { container } = render(
      <BrowserErrorPage error={{ code: -102, name: "ERR_CONNECTION_REFUSED", url: "http://localhost:3000/" }} busy={false} onReload={() => {}} />,
    );
    const mark = container.querySelector("svg.reach-mark")!;
    expect(mark.getAttribute("viewBox")).toBe(REALM_MARK_VIEWBOX);
    expect(mark.querySelector("path.reach-mark-shape")?.getAttribute("d")).toBe(REALM_MARK_PATH);
    expect(mark.querySelector("path.reach-mark-shape")?.getAttribute("fill-rule")).toBe("evenodd");
    expect(mark).not.toHaveAttribute("data-busy");
    expect(container.innerHTML).not.toContain(OLD_SPIRAL);
  });

  it("uses one solid path while the browser reloads", () => {
    const { container } = render(<BusyErrorPage />);
    const mark = container.querySelector("svg.reach-mark")!;
    expect(mark).toHaveAttribute("data-busy");
    expect(mark.children).toHaveLength(1);
    expect(mark.querySelector("path")).toHaveAttribute("d", REALM_MARK_PATH);
    expect(mark.querySelector("path")).toHaveAttribute("fill-rule", "evenodd");
  });
});
