import { createRef } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { act, fireEvent, render, screen } from "@testing-library/react";
import { TextSelection } from "@tiptap/pm/state";
import { EditorView } from "@tiptap/pm/view";
import { ComposerRichInput, type ComposerRichHandle } from "./ComposerRichInput";
import type { DraftEdit } from "./draft-format";

/**
 * The rich prompter box on its own, held to what the prompter expects of the textarea it will
 * replace: markdown in and out with offsets into it, keys and pastes offered to the prompter first,
 * and formatting that never changes what the agent is sent.
 */
function box(value: string, more: Partial<{ onKeyDown: (e: React.KeyboardEvent<HTMLElement>) => void; onPaste: (e: React.ClipboardEvent<HTMLElement>) => void; onClick: () => void; heard: string | null }> = {}) {
  const ref = createRef<ComposerRichHandle>();
  const onChange = vi.fn<(value: string, sel: { start: number; end: number }) => void>();
  const onSelect = vi.fn();
  const onEdit = vi.fn<(edit: DraftEdit) => void>();
  const props = {
    onChange, onSelect, onEdit, heard: null as string | null, placeholder: ["Ask anything"], hint: null, chipSelected: false,
    onKeyDown: () => {}, onPaste: () => {}, onClick: () => {}, onMouseMove: () => {}, onMouseLeave: () => {}, onScroll: () => {},
    children: null, "aria-describedby": "hint-1", ...more,
  };
  const view = render(<ComposerRichInput ref={ref} value={value} {...props} />);
  const rerender = (next: string, heard: string | null = null) => view.rerender(<ComposerRichInput ref={ref} value={next} {...props} heard={heard} />);
  const focus = vi.spyOn(EditorView.prototype, "focus");
  act(() => ref.current!.focus());
  const pm = focus.mock.contexts[0] as EditorView;
  focus.mockRestore();
  /** The markdown as the box last reported it. */
  const md = () => onChange.mock.lastCall?.[0];
  return { ref, pm, onChange, onSelect, onEdit, rerender, md };
}

afterEach(() => vi.restoreAllMocks());

/** What PM does with a typed character: offer it to the rules, else insert it. */
function type(pm: EditorView, text: string) {
  for (const ch of text) {
    act(() => {
      const { from, to } = pm.state.selection;
      const deflt = () => pm.state.tr.insertText(ch, from, to);
      if (!pm.someProp("handleTextInput", (f) => f(pm, from, to, ch, deflt))) pm.dispatch(deflt());
    });
  }
}

const MOD = /Mac|iP(hone|[oa]d)/.test(navigator.platform) ? { metaKey: true } : { ctrlKey: true };
const key = (pm: EditorView, k: string, mods: object = {}) => act(() => { fireEvent.keyDown(pm.dom, { key: k, ...mods }); });
const caretToEnd = (pm: EditorView) => act(() => { pm.dispatch(pm.state.tr.setSelection(TextSelection.atEnd(pm.state.doc))); });

function paste(pm: EditorView, text: string) {
  const event = new Event("paste", { bubbles: true, cancelable: true }) as Event & { clipboardData: unknown };
  event.clipboardData = { getData: (t: string) => (t === "text/plain" ? text : ""), types: ["text/plain"], files: [], items: [] };
  act(() => { pm.dom.dispatchEvent(event); });
}

describe("the rich box", () => {
  it("is a multiline textbox named Message, with the prompter's aria props on it and its clicks reported", () => {
    const onClick = vi.fn();
    box("draft", { onClick });
    const el = screen.getByRole("textbox", { name: "Message" });
    fireEvent.click(el);
    expect(onClick).toHaveBeenCalledTimes(1);
    expect(el.getAttribute("aria-multiline")).toBe("true");
    expect(el.getAttribute("aria-describedby")).toBe("hint-1");
    expect(el.getAttribute("aria-placeholder")).toBe("Ask anything");
    expect(el.classList.contains("composer-input")).toBe(true);
  });

  it("draws the value's quote and code block, and leaves lists and headings as typed", () => {
    const { pm } = box("> said\n```typescript\nconst a = 1;\n```\n- item\n# head");
    expect(pm.dom.querySelector(".cr-quote")?.textContent).toBe("said");
    expect(pm.dom.querySelector(".md-code-lang")?.textContent).toBe("TypeScript");
    expect(pm.dom.querySelector(".cr-code-body")?.textContent).toBe("const a = 1;");
    expect(pm.dom.textContent).toContain("- item");
    expect(pm.dom.textContent).toContain("# head");
  });

  it("heads a code block with its language's logo, and draws no head for a fence with no language", () => {
    const { pm } = box("```py\nx\n```\n```\ny\n```");
    const [python, bare] = [...pm.dom.querySelectorAll<HTMLElement>(".cr-code-head")];
    expect(python!.querySelector(".md-code-mark")?.getAttribute("data-mark")).toBe("python");
    expect(python!.hidden).toBe(false);
    expect(bare!.hidden).toBe(true);
  });

  it("reports the markdown and the caret as offsets into it", () => {
    const { pm, onChange } = box("> **hi**");
    caretToEnd(pm);
    type(pm, "!");
    expect(onChange).toHaveBeenLastCalledWith("> **hi**!", { start: 9, end: 9 });
  });
});

describe("rules as typed", () => {
  it("turns backticks into inline code, and the next Backspace gives the backticks back", () => {
    const { pm, md } = box("");
    type(pm, "say `hi`");
    expect(md()).toBe("say `hi`");
    expect(pm.dom.querySelector(".cr-inline-code")?.textContent).toBe("hi");
    key(pm, "Backspace");
    expect(pm.dom.querySelector(".cr-inline-code")).toBeNull();
    expect(md()).toBe("say `hi`");
    type(pm, "!");
    expect(md()).toBe("say `hi`!");
    expect(pm.dom.querySelector(".cr-inline-code")).toBeNull();
  });

  it("gives the characters back on the very next ⌘Z too, and only then", () => {
    const { pm, md } = box("");
    type(pm, "a **b**");
    expect(pm.dom.querySelector("strong")?.textContent).toBe("b");
    key(pm, "z", MOD);
    expect(pm.dom.querySelector("strong")).toBeNull();
    expect(md()).toBe("a **b**");
    type(pm, " *c*");
    expect(pm.dom.querySelector("em")?.textContent).toBe("c");
    // Something typed after the rule: Backspace is the browser's again, and the rule stays.
    type(pm, " d");
    key(pm, "Backspace");
    expect(pm.dom.querySelector("em")?.textContent).toBe("c");
  });

  it("makes a quote of \"> \" at a line's start, and Backspace at the quote's start lifts the line out", () => {
    const { pm, md } = box("");
    type(pm, "> note");
    expect(pm.dom.querySelector(".cr-quote")?.textContent).toBe("note");
    expect(md()).toBe("> note");
    act(() => { pm.dispatch(pm.state.tr.setSelection(TextSelection.create(pm.state.doc, 2))); });
    key(pm, "Backspace");
    expect(pm.dom.querySelector(".cr-quote")).toBeNull();
    expect(md()).toBe("note");
  });

  it("makes a code block of a fence and Enter, or a fence and Space, and Backspace gives either back", () => {
    const enter = box("");
    type(enter.pm, "```ts");
    key(enter.pm, "Enter");
    expect(enter.pm.dom.querySelector(".md-code-lang")?.textContent).toBe("TypeScript");
    expect(enter.md()).toBe("```ts\n\n```");
    key(enter.pm, "Backspace");
    expect(enter.pm.dom.querySelector(".cr-code")).toBeNull();
    expect(enter.md()).toBe("```ts\n");

    const space = box("");
    type(space.pm, "``` ");
    expect(space.md()).toBe("```\n\n```");
    key(space.pm, "z", MOD);
    expect(space.md()).toBe("``` ");
    expect(space.pm.dom.querySelector(".cr-code")).toBeNull();
    type(space.pm, "x");
    expect(space.md()).toBe("``` x");
  });

  it("ends a code block at the closing fence typed on its last line, and Backspace gives the backticks back", () => {
    const { ref, pm, md } = box("");
    type(pm, "```ts");
    key(pm, "Enter");
    type(pm, "a");
    key(pm, "Enter");
    type(pm, "``");
    expect(ref.current!.inCodeBlock()).toBe(true);
    type(pm, "`");
    expect(ref.current!.inCodeBlock()).toBe(false);
    expect(md()).toBe("```ts\na\n```\n");
    key(pm, "Backspace");
    expect(ref.current!.inCodeBlock()).toBe(true);
    expect(pm.dom.querySelector(".cr-code-body")?.textContent).toBe("a\n```");

    const longer = box("````\nx\n````");
    caretToEnd(longer.pm);
    key(longer.pm, "Enter");
    type(longer.pm, "```");
    expect(longer.ref.current!.inCodeBlock()).toBe(true);
    type(longer.pm, "`");
    expect(longer.md()).toBe("````\nx\n````\n");
  });

  it("leaves code alone: no rule runs inside a code block or inline code", () => {
    const { pm, md } = box("```\nx\n```");
    act(() => { pm.dispatch(pm.state.tr.setSelection(TextSelection.create(pm.state.doc, 2))); });
    type(pm, " `a` **b** ");
    expect(md()).toBe("```\nx `a` **b** \n```");
    expect(pm.dom.querySelector(".cr-inline-code, strong")).toBeNull();
  });
});

describe("Enter, Down and Backspace", () => {
  it("never sends: the prompter's onKeyDown runs first, and a key it takes is not handled here", () => {
    const seen: string[] = [];
    const { pm, md } = box("one", { onKeyDown: (e) => { seen.push(e.key); if (e.key === "Enter") e.preventDefault(); } });
    caretToEnd(pm);
    key(pm, "Enter");
    expect(seen).toEqual(["Enter"]);
    expect(pm.state.doc.childCount).toBe(1);
    expect(md()).toBeUndefined();
  });

  it("says when the caret is in a code block, where Enter is a new line; an empty last line leaves", () => {
    const { ref, pm, md } = box("a\n```\nx\n```");
    expect(ref.current!.inCodeBlock()).toBe(false);
    act(() => { pm.dispatch(pm.state.tr.setSelection(TextSelection.create(pm.state.doc, 5))); });
    expect(ref.current!.inCodeBlock()).toBe(true);
    key(pm, "Enter");
    expect(md()).toBe("a\n```\nx\n\n```");
    key(pm, "Enter");
    expect(md()).toBe("a\n```\nx\n```\n");
    expect(ref.current!.inCodeBlock()).toBe(false);
  });

  it("leaves a code block on Down from its last line when nothing is under it", () => {
    const { ref, pm, md } = box("```\nx\n```");
    act(() => { pm.dispatch(pm.state.tr.setSelection(TextSelection.create(pm.state.doc, 2))); });
    key(pm, "ArrowDown");
    expect(ref.current!.inCodeBlock()).toBe(false);
    type(pm, "y");
    expect(md()).toBe("```\nx\n```\ny");
  });
});

describe("paste", () => {
  it("offers the paste to the prompter first, and does nothing with one it took", () => {
    const onPaste = vi.fn((e: React.ClipboardEvent<HTMLElement>) => e.preventDefault());
    const { pm, md } = box("", { onPaste });
    paste(pm, "> quoted");
    expect(onPaste).toHaveBeenCalledTimes(1);
    expect(md()).toBeUndefined();
  });

  it("formats pasted markdown, and one ⌘Z takes the whole paste back", () => {
    const { pm, md } = box("");
    type(pm, "x ");
    paste(pm, "**bold** and\n> a quote\r\n```js\nlet a\n```");
    expect(md()).toBe("x **bold** and\n> a quote\n```js\nlet a\n```");
    expect(pm.dom.querySelector("strong")?.textContent).toBe("bold");
    expect(pm.dom.querySelector(".cr-quote")?.textContent).toBe("a quote");
    expect(pm.dom.querySelector(".md-code-lang")?.textContent).toBe("JavaScript");
    key(pm, "z", MOD);
    expect(md()).toBe("x ");
  });

  it("keeps a paste inside a code block literal", () => {
    const { pm, md } = box("```\n\n```");
    act(() => { pm.dispatch(pm.state.tr.setSelection(TextSelection.create(pm.state.doc, 1))); });
    paste(pm, "> not a quote **here**");
    expect(md()).toBe("```\n> not a quote **here**\n```");
  });

  it("lengthens a block's fences when code pasted into it holds a fence of its own", () => {
    const { pm, md } = box("```md\n\n```");
    act(() => { pm.dispatch(pm.state.tr.setSelection(TextSelection.create(pm.state.doc, 1))); });
    paste(pm, "```js\nx\n```\nafter");
    expect(md()).toBe("````md\n```js\nx\n```\nafter\n````");
  });
});

describe("a value from outside", () => {
  it("replaces the document without a step ⌘Z would undo, and keeps the caret where it can", () => {
    const { pm, rerender, onChange, md } = box("");
    type(pm, "hello");
    rerender("hello\n> restored `draft`");
    expect(pm.dom.querySelector(".cr-quote")?.textContent).toBe("restored draft");
    expect(pm.state.selection.from).toBe(6);
    const reported = onChange.mock.calls.length;
    key(pm, "z", MOD);
    // The undo takes back the typing only; the restored quote stays.
    expect(md()).toBe("\n> restored `draft`");
    expect(onChange.mock.calls.length).toBe(reported + 1);
  });

  it("shows words being dictated read-only, and takes the draft back when they land", () => {
    const { pm, rerender } = box("draft");
    rerender("draft", "draft and more");
    expect(pm.dom.textContent).toBe("draft and more");
    expect(pm.editable).toBe(false);
    rerender("draft and more");
    expect(pm.editable).toBe(true);
  });

  it("parses and rewrites nothing while an input method is composing", () => {
    const { pm, rerender, md } = box("");
    act(() => { fireEvent.compositionStart(pm.dom); });
    expect(pm.composing).toBe(true);
    type(pm, "`a`");
    expect(pm.dom.querySelector(".cr-inline-code")).toBeNull();
    expect(md()).toBe("`a`");
    rerender("from outside");
    expect(pm.dom.textContent).toBe("`a`");
  });
});

describe("the prompter's seam", () => {
  it("selects by markdown offsets and gives them back, past hidden markers", () => {
    const { ref, onSelect } = box("> **bold** text");
    act(() => ref.current!.select(10, 15));
    expect(ref.current!.selection()).toEqual({ start: 10, end: 15 });
    expect(onSelect).toHaveBeenLastCalledWith({ start: 10, end: 15 });
    act(() => ref.current!.select(5, 5));
    expect(ref.current!.selection()).toEqual({ start: 5, end: 5 });
  });

  it("inserts over the range it is given through the prompter's edit, as the textarea does", () => {
    const { ref, onEdit } = box("hello **world**");
    act(() => ref.current!.insert("@mac ", { start: 6, end: 6 }));
    expect(onEdit).toHaveBeenCalledWith({ text: "hello @mac **world**", start: 11, end: 11 });
  });

  it("runs the inline code, code block and quote commands on the selection", () => {
    const { ref, pm, md } = box("one two");
    act(() => ref.current!.select(4, 7));
    act(() => { ref.current!.run("inlineCode"); });
    expect(md()).toBe("one `two`");
    act(() => { ref.current!.run("quote"); });
    expect(md()).toBe("> one `two`");
    act(() => { ref.current!.run("quote"); });
    act(() => { ref.current!.run("codeBlock"); });
    expect(md()).toBe("```\none `two`\n```");
    expect(pm.dom.querySelector(".cr-code-body")?.textContent).toBe("one `two`");
  });

  it("types a letter in a 5,000-character draft without rebuilding the document", () => {
    const draft = Array.from({ length: 100 }, (_, i) => (i % 10 === 0 ? `> quoted line ${i} with \`code\`` : `line ${i} with **bold** words and more`)).join("\n").padEnd(5000, "x");
    const { pm, onChange } = box(draft);
    caretToEnd(pm);
    const before = pm.state.doc;
    const times: number[] = [];
    for (let i = 0; i < 20; i++) {
      const t = performance.now();
      type(pm, "a");
      times.push(performance.now() - t);
    }
    expect(onChange.mock.lastCall![0]).toBe(`${draft}${"a".repeat(20)}`);
    for (let i = 0; i < before.childCount - 1; i++) expect(pm.state.doc.child(i)).toBe(before.child(i));
    times.sort((a, b) => a - b);
    expect(times[10]).toBeLessThan(16);
  });
});
