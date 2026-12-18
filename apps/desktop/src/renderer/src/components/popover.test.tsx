import { afterEach, describe, expect, it, vi } from "vitest";
import { act, fireEvent, render, screen } from "@testing-library/react";
import { useRef, useState } from "react";
import { ListRow } from "./ListRow";
import { POPOVER_EXIT_MS, Popover, usePopover } from "./Popover";

function Harness({ onClose, enter }: { onClose: () => void; enter?: boolean }) {
  const anchor = useRef<HTMLButtonElement>(null);
  const state = usePopover({ anchorRef: anchor, onClose, exit: true });
  return (
    <>
      <button ref={anchor} type="button">Open</button>
      <Popover state={state} enter={enter} role="dialog" aria-label="Pop">
        <button type="button" onClick={state.close}>Done</button>
      </Popover>
    </>
  );
}

describe("Popover", () => {
  afterEach(() => vi.useRealTimers());

  it("grows out of its anchor, or opens whole when it is a menu", () => {
    const { unmount } = render(<Harness onClose={() => {}} />);
    expect(screen.getByRole("dialog")).toHaveClass("popover", "enter");
    unmount();
    render(<Harness onClose={() => {}} enter={false} />);
    expect(screen.getByRole("dialog")).toHaveClass("popover");
    expect(screen.getByRole("dialog")).not.toHaveClass("enter");
  });

  it("holds a dismissed popover for the 70 ms fade, inert, then tells its parent", () => {
    vi.useFakeTimers();
    const onClose = vi.fn();
    render(<Harness onClose={onClose} />);
    fireEvent.click(screen.getByText("Done"));
    const pop = document.querySelector(".popover")!;
    expect(pop).toHaveClass("leave");
    expect(pop).not.toHaveClass("enter");
    expect(pop).toHaveAttribute("inert");
    act(() => { vi.advanceTimersByTime(POPOVER_EXIT_MS - 1); });
    expect(onClose).not.toHaveBeenCalled();
    act(() => { vi.advanceTimersByTime(1); });
    expect(onClose).toHaveBeenCalledOnce();
  });
});

/** A prompter's list: opened upward from its anchor, telling its parent which side it took, as the
 *  Composer's `/` and `@` lists tell it for the greeting. */
function UpList({ anchor }: { anchor: HTMLElement }) {
  const [above, setAbove] = useState<boolean | null>(null);
  const state = usePopover({ anchorRef: { current: anchor }, placement: "up", onClose: () => {}, onPlace: setAbove });
  return (
    <>
      <p data-testid="side">{String(above)}</p>
      <Popover state={state} enter={false} role="listbox" aria-label="List" />
    </>
  );
}

describe("a popover whose content changes size", () => {
  afterEach(() => { vi.restoreAllMocks(); vi.unstubAllGlobals(); });

  it("is in its new place, and has told its parent the side, when the observer returns", () => {
    // The browser calls a ResizeObserver after layout and paints straight after it returns. A state
    // update made there that React renders in a later task is painted a frame late: the `/` list was
    // drawn once below the prompter as it opened, and once at a taller list's top as it narrowed.
    let listH = 400;
    const fire: (() => void)[] = [];
    vi.stubGlobal("ResizeObserver", class {
      constructor(cb: () => void) { fire.push(cb); }
      observe() {} unobserve() {} disconnect() {}
    });
    const orig = Element.prototype.getBoundingClientRect;
    vi.spyOn(Element.prototype, "getBoundingClientRect").mockImplementation(function (this: Element) {
      return this.classList.contains("popover") ? new DOMRect(0, 0, 420, listH) : orig.call(this);
    });
    const anchor = document.createElement("textarea");
    anchor.getBoundingClientRect = () => new DOMRect(100, 300, 600, 20);
    document.body.appendChild(anchor);
    render(<UpList anchor={anchor} />);
    // 400px does not fit above a text box at 300, so it opens below it.
    expect(screen.getByRole("listbox").style.top).toBe("324px");
    expect(screen.getByTestId("side")).toHaveTextContent("false");

    // Outside act, as the browser runs it: nothing may be left for a later task to render.
    const actEnv = (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT;
    (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = false;
    try {
      listH = 200;
      for (const cb of fire) cb();
      expect(screen.getByRole("listbox").style.top).toBe("96px"); // 300 - 200 - 4: above, on the text box
      expect(screen.getByTestId("side")).toHaveTextContent("true");
    } finally {
      (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = actEnv;
      anchor.remove();
    }
  });
});

describe("ListRow", () => {
  it("is a list row that marks the active one and draws its key in the menus' chip", () => {
    render(<ListRow role="option" aria-selected active keycap="⌘1" className="mp-row">Opus</ListRow>);
    const row = screen.getByRole("option");
    expect(row).toHaveClass("list-row", "mp-row");
    expect(row).toHaveAttribute("data-active");
    expect(row.querySelector("kbd.menu-kbd")).toHaveTextContent("⌘1");
    expect(row).not.toHaveAttribute("data-lines");
  });

  it("renders as a button when the row takes focus itself, and grows for a second line", () => {
    render(<ListRow as="button" type="button" multiline>Rename</ListRow>);
    const row = screen.getByRole("button", { name: "Rename" });
    expect(row).toHaveAttribute("data-lines", "many");
    expect(row).not.toHaveAttribute("data-active");
    expect(row.querySelector("kbd")).toBeNull();
  });
});
