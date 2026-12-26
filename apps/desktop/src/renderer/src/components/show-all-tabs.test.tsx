import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { useState } from "react";
import { ShowAllTabs, stepRow, type ListedTab } from "./ShowAllTabs";

/**
 * Show all tabs, as a person meets it at the end of a strip that scrolls: the list of every tab, a row
 * to show one, its × to close one, and the keys a menu answers to.
 */

beforeEach(() => { vi.stubGlobal("ResizeObserver", class { observe() {} disconnect() {} unobserve() {} }); });
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

const TABS: ListedTab[] = [
  { id: "pin", title: "Pinned notes", icon: null, closeLabel: "Close Pinned notes" },
  { id: "a", title: "Alpha", icon: null, closeLabel: "Close Alpha" },
  { id: "b", title: "Bravo", icon: null, closeLabel: "Delete Bravo", asks: true, sound: { audible: true, muted: false } },
  { id: "c", title: "Charlie", icon: null, closeLabel: "Close Charlie", sound: { audible: false, muted: true } },
];

/** A strip's list, holding its tabs and the one showing as the strip would. */
function Strip({ shown = true, onShow = () => {} }: { shown?: boolean; onShow?: (id: string) => void }) {
  const [tabs, setTabs] = useState(TABS);
  const [active, setActive] = useState("a");
  return (
    <ShowAllTabs shown={shown} tabs={tabs} activeId={active}
      onShow={(id) => { onShow(id); setActive(id); }}
      onClose={(id) => setTabs((ts) => ts.filter((t) => t.id !== id))} />
  );
}
const open = () => fireEvent.click(screen.getByRole("button", { name: "Show all tabs" }));
const list = () => screen.getByRole("listbox", { name: "Tabs" });
const rows = () => within(list()).getAllByRole("option");
const lit = () => rows().find((r) => r.hasAttribute("data-active"))?.textContent;

describe("Show all tabs", () => {
  it("is drawn only once the strip runs past its room", () => {
    // THE MUTANT: the button always there, taking the tabs' width for nothing.
    const { rerender } = render(<Strip shown={false} />);
    expect(screen.queryByRole("button", { name: "Show all tabs" })).toBeNull();
    rerender(<Strip shown />);
    expect(screen.getByRole("button", { name: "Show all tabs" })).toBeTruthy();
  });

  it("lists every tab in the strip's order, the one showing chosen, with its speaker or muted mark", () => {
    render(<Strip />);
    open();
    expect(rows().map((r) => r.querySelector(".tabs-list-title")?.textContent))
      .toEqual(["Pinned notes", "Alpha", "Bravo", "Charlie"]);
    expect(rows().map((r) => r.getAttribute("aria-selected"))).toEqual(["false", "true", "false", "false"]);
    // THE MUTANTS: no mark on a playing tab, or a muted one drawn as playing.
    expect(within(rows()[2]!).getByRole("img", { name: "Playing sound" })).toBeTruthy();
    expect(within(rows()[3]!).getByRole("img", { name: "Muted" })).toBeTruthy();
    expect(within(rows()[1]!).queryByRole("img")).toBeNull();
  });

  it("opens on the tab showing; the arrows move and wrap, Return shows that tab and puts the list away", () => {
    const onShow = vi.fn();
    render(<Strip onShow={onShow} />);
    open();
    expect(lit()).toContain("Alpha");
    fireEvent.keyDown(list(), { key: "ArrowDown" });
    expect(lit()).toContain("Bravo");
    fireEvent.keyDown(list(), { key: "ArrowDown" });
    fireEvent.keyDown(list(), { key: "ArrowDown" });
    // THE MUTANT: the arrows stopping at the last row, or running off it.
    expect(lit()).toContain("Pinned notes");
    fireEvent.keyDown(list(), { key: "ArrowUp" });
    expect(lit()).toContain("Charlie");
    fireEvent.keyDown(list(), { key: "Enter" });
    expect(onShow).toHaveBeenCalledWith("c");
    expect(screen.queryByRole("listbox")).toBeNull();
  });

  it("shows a tab on a row's click, and closes one on its × with the list left up", () => {
    const onShow = vi.fn();
    render(<Strip onShow={onShow} />);
    open();
    fireEvent.click(within(rows()[3]!).getByRole("button", { name: "Close Charlie" }));
    // THE MUTANTS: the × also showing the tab, or putting the list away.
    expect(onShow).not.toHaveBeenCalled();
    expect(rows()).toHaveLength(3);
    fireEvent.click(rows()[0]!);
    expect(onShow).toHaveBeenCalledWith("pin");
    expect(screen.queryByRole("listbox")).toBeNull();
  });

  it("asks before a close that deletes, as the tab's own × does", () => {
    // THE MUTANT: a page deleted on the list's first click, where the strip asks twice.
    render(<Strip />);
    open();
    fireEvent.click(within(rows()[2]!).getByRole("button", { name: "Delete Bravo" }));
    expect(rows()).toHaveLength(4);
    fireEvent.click(within(rows()[2]!).getByRole("button", { name: "Really delete Bravo?" }));
    expect(rows().map((r) => r.querySelector(".tabs-list-title")?.textContent)).toEqual(["Pinned notes", "Alpha", "Charlie"]);
  });

  it("puts the list away on Escape", () => {
    render(<Strip />);
    open();
    fireEvent.keyDown(list(), { key: "Escape" });
    expect(screen.queryByRole("listbox")).toBeNull();
  });

  it("stays while its list is up, though the strip has stopped running over", () => {
    // Closing tabs from the list until the rest fit must not pull the list out from under the pointer.
    const { rerender } = render(<Strip shown />);
    open();
    rerender(<Strip shown={false} />);
    expect(list()).toBeTruthy();
  });
});

describe("a step through the list", () => {
  it("wraps at both ends, and has nowhere to go in an empty list", () => {
    expect(stepRow(0, 1, 3)).toBe(1);
    expect(stepRow(2, 1, 3)).toBe(0);
    expect(stepRow(0, -1, 3)).toBe(2);
    expect(stepRow(0, 1, 0)).toBe(-1);
  });
});
