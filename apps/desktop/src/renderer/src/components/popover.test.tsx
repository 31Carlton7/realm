import { afterEach, describe, expect, it, vi } from "vitest";
import { act, fireEvent, render, screen } from "@testing-library/react";
import { useRef } from "react";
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
