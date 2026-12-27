import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { createRef } from "react";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { PANEL_MIN_WIDTH, PANE_DIVIDER } from "@realm/contracts";
import { PanelEdge } from "./PanelEdge";

/**
 * The side panel's left edge: a separator whose range is the room — the panel's floor at one end, the
 * main panes at theirs at the other — and whose value is remembered as a share of the main area.
 */
function edge(over: Partial<Parameters<typeof PanelEdge>[0]> = {}) {
  const onResize = vi.fn();
  const column = createRef<HTMLDivElement>();
  const r = render(<PanelEdge width={600} roomWidth={1200} need={281} column={column} onResize={onResize} {...over} />);
  return { onResize, unmount: r.unmount, sep: screen.getByRole("separator", { name: "Side panel width" }) };
}

/** jsdom has no PointerEvent: a MouseEvent with the pointer event's name is what React's listener
 *  is keyed on, and it carries the button and the x the handler reads. */
const pointer = (el: Element, type: string, clientX = 0) =>
  fireEvent(el, new MouseEvent(type, { bubbles: true, cancelable: true, clientX, button: 0 }));

/** Every attribute on the document's root and body, to see that a drag leaves them alone. */
const documentAttributes = () => [document.documentElement, document.body]
  .map((el) => [...el.attributes].map((a) => `${a.name}=${a.value}`).join(" "));

beforeEach(() => {
  // jsdom implements no pointer capture; the drag depends on it, so it is stubbed.
  Element.prototype.setPointerCapture = () => {};
  Element.prototype.releasePointerCapture = () => {};
  Element.prototype.hasPointerCapture = () => true;
});
afterEach(cleanup);

describe("the side panel's edge", () => {
  it("is a separator with the panel's width as its value and the room as its range", () => {
    const { sep } = edge();
    expect(sep).toHaveAttribute("aria-valuenow", "600");
    expect(sep).toHaveAttribute("aria-valuemin", String(PANEL_MIN_WIDTH));
    expect(sep).toHaveAttribute("aria-valuemax", String(1200 - 281 - PANE_DIVIDER));
    expect(sep).toHaveAttribute("aria-orientation", "vertical");
  });

  it("moves with the arrows — left widens, since it is the panel's left edge — and commits a share", () => {
    const { sep, onResize } = edge();
    fireEvent.keyDown(sep, { key: "ArrowLeft" });
    expect(onResize).toHaveBeenLastCalledWith(616 / 1200, { commit: true });
    fireEvent.keyDown(sep, { key: "ArrowRight", shiftKey: true });
    expect(onResize).toHaveBeenLastCalledWith(599 / 1200, { commit: true });
  });

  it("stops at both ends of the room: the panel's floor, and the main panes at theirs", () => {
    // THE MUTANT: no clamp. Home would take the panes below their floor; End the panel below its own.
    const { sep, onResize } = edge();
    fireEvent.keyDown(sep, { key: "Home" });
    expect(onResize).toHaveBeenLastCalledWith((1200 - 281 - PANE_DIVIDER) / 1200, { commit: true });
    fireEvent.keyDown(sep, { key: "End" });
    expect(onResize).toHaveBeenLastCalledWith(PANEL_MIN_WIDTH / 1200, { commit: true });
  });

  it("an arrow at the panes' end stays there", () => {
    const max = 1200 - 281 - PANE_DIVIDER;
    const wide = edge({ width: max });
    fireEvent.keyDown(wide.sep, { key: "ArrowLeft" });
    expect(wide.onResize).toHaveBeenLastCalledWith(max / 1200, { commit: true });
  });

  it("an arrow at the panel's floor stays at the floor", () => {
    const narrow = edge({ width: PANEL_MIN_WIDTH });
    fireEvent.keyDown(narrow.sep, { key: "ArrowRight" });
    expect(narrow.onResize).toHaveBeenLastCalledWith(PANEL_MIN_WIDTH / 1200, { commit: true });
  });

  it("goes back to half on a double-click", () => {
    const { sep, onResize } = edge();
    fireEvent.doubleClick(sep);
    expect(onResize).toHaveBeenLastCalledWith(0.5, { commit: true });
  });

  describe("while dragged", () => {
    it("sets nothing on the document, so a drag never restyles the page around it", () => {
      // The cursor holds through pointer capture. An attribute on the root, with a rule under it that
      // reaches every element, restyled about 100,000 elements of a long chat at press and at release.
      const { sep } = edge();
      const before = documentAttributes();
      pointer(sep, "pointerdown", 500);
      pointer(sep, "pointermove", 450);
      expect(documentAttributes()).toEqual(before);
      expect(sep).toHaveAttribute("data-resizing");
    });

    it("has no style rule left that reaches every element under the root", () => {
      const dir = join(__dirname, "../styles");
      const sheets = readdirSync(dir).filter((f) => f.endsWith(".css"))
        .map((f) => readFileSync(join(dir, f), "utf8").replace(/\/\*[\s\S]*?\*\//g, "")).join("\n");
      expect(sheets).not.toMatch(/\[data-panel-resizing\][^{]*\*/);
    });

    it("cancels the press, so it starts no text selection", () => {
      const { sep } = edge();
      expect(pointer(sep, "pointerdown", 500)).toBe(false);
    });

    it.each(["pointerup", "pointercancel", "lostpointercapture"])("lets go on %s and keeps the width it reached", (type) => {
      const column = createRef<HTMLDivElement>();
      render(<div ref={column} />);
      const { sep, onResize } = edge({ column });
      pointer(sep, "pointerdown", 500);
      pointer(sep, "pointermove", 450);
      pointer(sep, type, 450);
      expect(sep).not.toHaveAttribute("data-resizing");
      expect(onResize).toHaveBeenCalledOnce();
      expect(onResize).toHaveBeenLastCalledWith(650 / 1200, { commit: true });
      // Let go: a later move is not a drag.
      pointer(sep, "pointermove", 300);
      expect(column.current!.style.width).toBe("650px");
    });

    it("moves the panes' rim with the panel on the same move, from the width it set rather than a measure", () => {
      // THE MUTANT: the rim's end left to a measure after layout (a ResizeObserver on the panes), which
      // cost every move of the drag a second layout pass; here the rim would stay where it was.
      const column = createRef<HTMLDivElement>();
      const { container } = render(<main className="main"><div ref={column} /></main>);
      const { sep } = edge({ column });
      pointer(sep, "pointerdown", 500);
      pointer(sep, "pointermove", 450);
      expect(column.current!.style.width).toBe("650px");
      expect((container.querySelector(".main") as HTMLElement).style.getPropertyValue("--rim-end")).toBe("650px");
    });

    it("commits once when the capture is lost after the release", () => {
      // Chromium sends lostpointercapture after every pointerup, so `end` runs twice per drag.
      const { sep, onResize } = edge();
      pointer(sep, "pointerdown", 500);
      pointer(sep, "pointermove", 450);
      pointer(sep, "pointerup", 450);
      pointer(sep, "lostpointercapture", 450);
      expect(onResize).toHaveBeenCalledOnce();
    });

    it("leaves nothing behind when the panel closes mid-drag", () => {
      const { sep, unmount } = edge();
      const before = documentAttributes();
      pointer(sep, "pointerdown", 500);
      unmount();
      expect(documentAttributes()).toEqual(before);
    });
  });
});
