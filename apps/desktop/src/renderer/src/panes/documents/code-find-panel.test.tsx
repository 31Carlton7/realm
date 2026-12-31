import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, fireEvent, render, waitFor } from "@testing-library/react";
import { SearchQuery } from "@codemirror/search";
import { EditorView } from "@codemirror/view";

vi.mock("./code-modes", () => ({ loadCodeMode: () => Promise.resolve(null) }));

import { CodeEditor } from "./CodeEditor";

/** jsdom's Ctrl is CodeMirror's `Mod` (see code-editor.test.tsx). */
const MOD = { ctrlKey: true } as const;
const viewOf = (c: HTMLElement) => EditorView.findFromDOM(c.querySelector<HTMLElement>(".cm-editor")!)!;
const field = (c: HTMLElement) => c.querySelector<HTMLInputElement>('input[aria-label="Find"]')!;
const count = (c: HTMLElement) => c.querySelector(".find-count")?.textContent;
const button = (c: HTMLElement, label: string) => c.querySelector<HTMLButtonElement>(`button[aria-label="${label}"]`)!;

/** Opens the bar with the editor's own key and types a query into its field. */
async function find(c: HTMLElement, query: string) {
  fireEvent.keyDown(viewOf(c).contentDOM, { key: "f", ...MOD });
  await waitFor(() => expect(field(c)).not.toBeNull());
  fireEvent.change(field(c), { target: { value: query } });
}

beforeEach(() => { vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue(null); });
afterEach(() => vi.restoreAllMocks());

describe("the code editor's find bar", () => {
  it("counts the matches and lands on the first from the caret", async () => {
    const { container } = render(<CodeEditor path="a.ts" text={"alpha beta\nalpha\nAlpha"} onChange={() => {}} />);
    await find(container, "alpha");
    await waitFor(() => expect(count(container)).toBe("1 of 3"));
    expect(viewOf(container).state.selection.main).toMatchObject({ from: 0, to: 5 });
  });

  it("steps with Enter and Shift-Enter, wrapping at both ends", async () => {
    const { container } = render(<CodeEditor path="a.ts" text={"alpha\nalpha\nalpha"} onChange={() => {}} />);
    await find(container, "alpha");
    await waitFor(() => expect(count(container)).toBe("1 of 3"));
    fireEvent.keyDown(field(container), { key: "Enter" });
    await waitFor(() => expect(count(container)).toBe("2 of 3"));
    fireEvent.keyDown(field(container), { key: "Enter", shiftKey: true });
    fireEvent.keyDown(field(container), { key: "Enter", shiftKey: true });
    await waitFor(() => expect(count(container)).toBe("3 of 3"));
    fireEvent.keyDown(field(container), { key: "Enter" });
    await waitFor(() => expect(count(container)).toBe("1 of 3"));
  });

  it("steps with the Next and Previous buttons and with Cmd-G", async () => {
    const { container } = render(<CodeEditor path="a.ts" text={"alpha\nalpha\nalpha"} onChange={() => {}} />);
    await find(container, "alpha");
    await waitFor(() => expect(count(container)).toBe("1 of 3"));
    fireEvent.click(button(container, "Next match"));
    await waitFor(() => expect(count(container)).toBe("2 of 3"));
    fireEvent.click(button(container, "Previous match"));
    await waitFor(() => expect(count(container)).toBe("1 of 3"));
    fireEvent.keyDown(field(container), { key: "g", ...MOD });
    await waitFor(() => expect(count(container)).toBe("2 of 3"));
    fireEvent.keyDown(field(container), { key: "G", keyCode: 71, shiftKey: true, ...MOD });
    await waitFor(() => expect(count(container)).toBe("1 of 3"));
  });

  it("narrows the matches with the case and whole-word toggles", async () => {
    const { container } = render(<CodeEditor path="a.ts" text="cat Cat concat" onChange={() => {}} />);
    await find(container, "cat");
    await waitFor(() => expect(count(container)).toBe("1 of 3"));
    fireEvent.click(button(container, "Match case"));
    await waitFor(() => expect(count(container)).toBe("1 of 2"));
    fireEvent.click(button(container, "Whole word"));
    await waitFor(() => expect(count(container)).toBe("1 of 1"));
    expect(button(container, "Whole word").getAttribute("aria-pressed")).toBe("true");
  });

  it.each([
    ["^", "ab\ncd", "// ", 2, "// ab\n// cd"],
    ["x*", "axb", "y", 3, "yayby"],
  ] as const)("counts the same %s matches that Replace all changes", async (pattern, text, replacement, total, expected) => {
    const { container } = render(<CodeEditor path="a.ts" text={text} onChange={() => {}} />);
    await find(container, pattern);
    fireEvent.click(button(container, "Regular expression"));
    fireEvent.click(button(container, "Replace"));
    fireEvent.change(container.querySelector('input[aria-label="Replace with"]')!, { target: { value: replacement } });
    expect(count(container)).toBe(`1 of ${total}`);
    fireEvent.click([...container.querySelectorAll("button")].find((b) => b.textContent === "Replace all")!);
    expect(viewOf(container).state.doc.toString()).toBe(expected);
  });

  it("scans once per query and refreshes on edits, not caret moves", async () => {
    const { container } = render(<CodeEditor path="a.ts" text="alpha alpha" onChange={() => {}} />);
    const cursor = vi.spyOn(SearchQuery.prototype, "getCursor");
    await find(container, "alpha");
    const view = viewOf(container);
    act(() => view.dispatch({ selection: { anchor: 2 } }));
    expect(cursor).toHaveBeenCalledTimes(1);
    act(() => view.dispatch({ changes: { from: 0, to: 5 } }));
    expect(count(container)).toBe("1 match");
    expect(cursor).toHaveBeenCalledTimes(2);
  });

  it("clears the old match when a query stops matching", async () => {
    const { container } = render(<CodeEditor path="a.ts" text="alpha alpha" onChange={() => {}} />);
    await find(container, "alpha");
    fireEvent.change(field(container), { target: { value: "alphaz" } });
    expect(viewOf(container).state.selection.main.empty).toBe(true);
  });

  it("says so for no matches and for a pattern that is not valid", async () => {
    const { container } = render(<CodeEditor path="a.ts" text="alpha" onChange={() => {}} />);
    await find(container, "zeta");
    await waitFor(() => expect(count(container)).toBe("No matches"));
    fireEvent.click(button(container, "Regular expression"));
    fireEvent.change(field(container), { target: { value: "(" } });
    await waitFor(() => expect(count(container)).toBe("Invalid pattern"));
  });

  it("closes on Escape and on its button, and gives the keyboard back to the editor", async () => {
    const { container } = render(<CodeEditor path="a.ts" text="alpha" onChange={() => {}} />);
    await find(container, "alpha");
    fireEvent.keyDown(field(container), { key: "Escape" });
    await waitFor(() => expect(container.querySelector(".code-find")).toBeNull());
    expect(viewOf(container).hasFocus).toBe(true);
    await find(container, "alpha");
    fireEvent.click(button(container, "Close find"));
    await waitFor(() => expect(container.querySelector(".code-find")).toBeNull());
  });

  it("replaces one match, then the rest, in a file that can be edited", async () => {
    const { container } = render(<CodeEditor path="a.ts" text="aa bb aa bb" onChange={() => {}} />);
    await find(container, "aa");
    expect(container.querySelector('input[aria-label="Replace with"]')).toBeNull();
    fireEvent.click(button(container, "Replace"));
    const replacement = await waitFor(() => {
      const el = container.querySelector<HTMLInputElement>('input[aria-label="Replace with"]');
      expect(el).not.toBeNull();
      return el!;
    });
    fireEvent.change(replacement, { target: { value: "cc" } });
    await waitFor(() => expect(count(container)).toBe("1 of 2"));
    act(() => { [...container.querySelectorAll("button")].find((b) => b.textContent === "Replace")!.click(); });
    expect(viewOf(container).state.doc.toString()).toBe("cc bb aa bb");
    act(() => { [...container.querySelectorAll("button")].find((b) => b.textContent === "Replace all")!.click(); });
    expect(viewOf(container).state.doc.toString()).toBe("cc bb cc bb");
  });

  it("offers no replace in a file that cannot be edited", async () => {
    const { container } = render(<CodeEditor path="a.ts" text="alpha" onChange={() => {}} readOnly />);
    await find(container, "alpha");
    expect(container.querySelector('button[aria-label="Replace"]')).toBeNull();
    expect(container.querySelector('input[aria-label="Replace with"]')).toBeNull();
  });
});
