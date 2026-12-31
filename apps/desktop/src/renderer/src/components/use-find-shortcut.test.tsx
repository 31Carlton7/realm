import { useRef } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { useFindShortcut } from "./use-find-shortcut";

function Page({ name, focused }: { name: string; focused: boolean }) {
  const field = useRef<HTMLInputElement>(null);
  useFindShortcut(field, focused);
  return <input aria-label={name} ref={field} />;
}

const drawn = () => vi.spyOn(Element.prototype, "getClientRects").mockReturnValue([{}] as unknown as DOMRectList);
const cmdF = () => fireEvent.keyDown(window, { key: "f", metaKey: true });

afterEach(() => { cleanup(); vi.restoreAllMocks(); });

describe("useFindShortcut", () => {
  it("focuses the field of the focused page", () => {
    drawn();
    render(<Page name="Search" focused />);
    cmdF();
    expect(screen.getByLabelText("Search")).toHaveFocus();
  });

  it("leaves the chord alone on a page that is not the focused pane", () => {
    drawn();
    render(<><input aria-label="Terminal" /><Page name="Search" focused={false} /></>);
    screen.getByLabelText("Terminal").focus();
    cmdF();
    expect(screen.getByLabelText("Terminal")).toHaveFocus();
  });

  it.each([["first", true], ["last", false]])("lets only the focused page take the chord when it mounted %s", (_, focusedFirst) => {
    drawn();
    const focusedPage = <Page key="f" name="Focused" focused />;
    const otherPage = <Page key="o" name="Other" focused={false} />;
    render(<>{focusedFirst ? [focusedPage, otherPage] : [otherPage, focusedPage]}</>);
    cmdF();
    expect(screen.getByLabelText("Focused")).toHaveFocus();
    expect(screen.getByLabelText("Other")).not.toHaveFocus();
  });

  it("follows focus when it moves to another page", () => {
    drawn();
    const { rerender } = render(<><Page name="A" focused /><Page name="B" focused={false} /></>);
    rerender(<><Page name="A" focused={false} /><Page name="B" focused /></>);
    cmdF();
    expect(screen.getByLabelText("B")).toHaveFocus();
  });

  it("yields to a handler that already took the key", () => {
    drawn();
    render(<Page name="Search" focused />);
    const taken = new KeyboardEvent("keydown", { key: "f", metaKey: true, cancelable: true });
    taken.preventDefault();
    window.dispatchEvent(taken);
    expect(screen.getByLabelText("Search")).not.toHaveFocus();
  });

  it("leaves the chord alone on a pane that is mounted but hidden", () => {
    render(<Page name="Search" focused />);
    cmdF();
    expect(screen.getByLabelText("Search")).not.toHaveFocus();
  });
});
