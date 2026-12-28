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

/** A strip and its list, holding its tabs and the one showing. It runs over past `room` tabs. */
function Strip({ shown = true, room = 0, onShow = () => {} }: { shown?: boolean; room?: number; onShow?: (id: string) => void }) {
  const [tabs, setTabs] = useState(TABS);
  const [active, setActive] = useState("a");
  return (
    <>
      {tabs.map((t) => <button key={t.id} data-testid={`tab-${t.id}`}>{t.title}</button>)}
      <ShowAllTabs shown={shown && tabs.length > room} tabs={tabs} activeId={active}
        labelOf={(id) => screen.queryByTestId(`tab-${id}`)}
        onShow={(id) => { onShow(id); setActive(id); }}
        onClose={(id) => setTabs((ts) => ts.filter((t) => t.id !== id))} />
    </>
  );
}
const open = () => fireEvent.click(screen.getByRole("button", { name: "Show all tabs" }));
const list = () => screen.getByRole("listbox", { name: "Tabs" });
const rows = () => within(list()).getAllByRole("option");
const titles = () => rows().map((r) => r.querySelector(".tabs-list-title")?.textContent);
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

  it("says it opens a dialog, which is what the list stands in", () => {
    // THE MUTANT: "listbox", which has a screen reader promise a list where a dialog opens.
    render(<Strip />);
    open();
    expect(screen.getByRole("button", { name: "Show all tabs" })).toHaveAttribute("aria-haspopup", "dialog");
    expect(screen.getByRole("dialog", { name: "All tabs" })).toContainElement(list());
  });

  it("closes the lit row on Delete or Backspace, and keeps the keyboard in the list", () => {
    const onShow = vi.fn();
    render(<Strip onShow={onShow} />);
    open();
    fireEvent.keyDown(list(), { key: "Delete" });
    expect(titles()).toEqual(["Pinned notes", "Bravo", "Charlie"]);
    fireEvent.keyDown(list(), { key: "ArrowUp" });
    fireEvent.keyDown(list(), { key: "Backspace" });
    expect(titles()).toEqual(["Bravo", "Charlie"]);
    expect(list()).toHaveFocus();
    expect(onShow).not.toHaveBeenCalled();
  });

  it("asks before Delete deletes, and a held key never answers for the person", () => {
    // THE MUTANT: a key's repeats taken as presses, so holding Delete arms a page and deletes it.
    render(<Strip />);
    open();
    fireEvent.keyDown(list(), { key: "ArrowDown" });
    fireEvent.keyDown(list(), { key: "Delete" });
    fireEvent.keyDown(list(), { key: "Delete", repeat: true });
    expect(rows()).toHaveLength(4);
    expect(within(rows()[2]!).getByRole("button", { name: "Really delete Bravo?" })).toBeTruthy();
    fireEvent.keyDown(list(), { key: "Delete" });
    expect(titles()).toEqual(["Pinned notes", "Alpha", "Charlie"]);
  });

  it("lets a held Return neither answer a × that asks nor show a tab", () => {
    // THE MUTANT: a button's repeats left to the browser, so one long press arms a page and deletes it.
    const onShow = vi.fn();
    render(<Strip onShow={onShow} />);
    open();
    fireEvent.keyDown(list(), { key: "ArrowDown" });
    fireEvent.click(within(rows()[2]!).getByRole("button", { name: "Delete Bravo" }));
    const confirm = within(rows()[2]!).getByRole("button", { name: "Really delete Bravo?" });
    confirm.focus();
    // jsdom presses no button on Return: the key cancelled is what stops the browser doing it.
    expect(fireEvent.keyDown(confirm, { key: "Enter", repeat: true })).toBe(false);
    expect(fireEvent.keyDown(confirm, { key: "Enter" })).toBe(true);
    list().focus();
    fireEvent.keyDown(list(), { key: "Enter", repeat: true });
    expect(onShow).not.toHaveBeenCalled();
    expect(titles()).toEqual(["Pinned notes", "Alpha", "Bravo", "Charlie"]);
  });

  it("has Tab reach the lit row's × and no other, and Return there press it rather than show the tab", () => {
    // THE MUTANTS: every × out of the Tab order, or the list's own Return taking the key from the button.
    const onShow = vi.fn();
    render(<Strip onShow={onShow} />);
    open();
    fireEvent.keyDown(list(), { key: "ArrowDown" });
    expect(within(list()).getAllByRole("button").filter((b) => b.tabIndex === 0).map((b) => b.getAttribute("aria-label"))).toEqual(["Delete Bravo"]);
    const close = within(rows()[2]!).getByRole("button");
    close.focus();
    // jsdom presses no button on Return: the key left alone is what lets the browser do it.
    expect(fireEvent.keyDown(close, { key: "Enter" })).toBe(true);
    expect(fireEvent.keyDown(close, { key: " " })).toBe(true);
    expect(onShow).not.toHaveBeenCalled();
    fireEvent.click(close);
    // Asked in place, with the keyboard still on the button that asks.
    expect(within(rows()[2]!).getByRole("button", { name: "Really delete Bravo?" })).toHaveFocus();
    fireEvent.click(document.activeElement!);
    expect(titles()).toEqual(["Pinned notes", "Alpha", "Charlie"]);
    expect(list()).toHaveFocus();
  });

  it("takes the keyboard back to the list when the arrows leave a row's ×", () => {
    // THE MUTANT: the keyboard left on one row's × while another row is lit.
    render(<Strip />);
    open();
    const close = within(rows()[1]!).getByRole("button", { name: "Close Alpha" });
    close.focus();
    fireEvent.keyDown(close, { key: "ArrowDown" });
    expect(lit()).toContain("Bravo");
    expect(list()).toHaveFocus();
  });

  it("goes back to its button, or to the tab showing once closing tabs has taken the button away", () => {
    // THE MUTANT: the keyboard given to a button that goes with the list, and so to nothing.
    render(<Strip room={3} />);
    open();
    fireEvent.keyDown(list(), { key: "Escape" });
    expect(screen.getByRole("button", { name: "Show all tabs" })).toHaveFocus();
    open();
    fireEvent.keyDown(list(), { key: "End" });
    fireEvent.keyDown(list(), { key: "Delete" });
    fireEvent.keyDown(list(), { key: "Escape" });
    expect(screen.queryByRole("button", { name: "Show all tabs" })).toBeNull();
    expect(screen.getByTestId("tab-a")).toHaveFocus();
  });

  it("goes to the tab picked, not the one that was showing, when the button has gone", () => {
    render(<Strip room={3} />);
    open();
    fireEvent.keyDown(list(), { key: "End" });
    fireEvent.keyDown(list(), { key: "Delete" });
    fireEvent.keyDown(list(), { key: "Home" });
    fireEvent.keyDown(list(), { key: "Enter" });
    expect(screen.getByTestId("tab-pin")).toHaveFocus();
  });

  it("gives the keyboard back to the field that had it when the button was pressed", () => {
    // THE MUTANT: the field forgotten before the list hands the keyboard back.
    render(<><textarea aria-label="Prompt" /><Strip /></>);
    const field = screen.getByRole("textbox", { name: "Prompt" });
    const button = screen.getByRole("button", { name: "Show all tabs" });
    field.focus();
    fireEvent.pointerDown(button);
    button.focus();
    fireEvent.click(button);
    fireEvent.keyDown(list(), { key: "Escape" });
    expect(field).toHaveFocus();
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
