import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { EditorView } from "@tiptap/pm/view";
import { RichTextEditor } from "./RichTextEditor";
import { parseMarkdown, serializeMarkdown } from "./markdown-model";

afterEach(() => { cleanup(); vi.restoreAllMocks(); });

const FIXTURE = [
  "# Docs at https://example.com/docs",
  "",
  "See https://example.com for details.",
  "",
  "Wrapped (https://example.com/a_b), and https://example.com/x?q=1&r=2#frag, then https://example.com/end.",
  "",
  "- https://example.com/one",
  "- item with https://example.com/two; more",
  "",
  "1. https://example.com/three",
  "",
  "> quoted https://example.com/quote",
  "",
  "A [named link](https://example.com/named) beside https://example.com/bare and <https://example.com/auto>.",
  "",
  "Inline `https://example.com/code` stays code.",
  "",
  "```",
  "curl https://example.com/fenced",
  "```",
  "",
  "**bold https://example.com/bold** and a trailing paren (see https://en.wikipedia.org/wiki/Foo_(bar)).",
  "",
].join("\n");

describe("bare URLs in the Markdown model", () => {
  it("round-trips byte-for-byte", () => {
    expect(serializeMarkdown(parseMarkdown(FIXTURE))).toBe(FIXTURE);
  });

  it("does not turn a bare URL into a link mark", () => {
    const doc = parseMarkdown("See https://example.com for details.\n");
    let marks = 0;
    doc.descendants((node) => { if (node.isText) marks += node.marks.length; });
    expect(marks).toBe(0);
  });
});

async function mount(text: string) {
  render(<RichTextEditor text={text} onChange={() => {}} />);
  return screen.findByLabelText("Rich text editor", {}, { timeout: 4000 });
}

describe("a bare URL in the Markdown editor", () => {
  it("renders as a link, without the sentence's punctuation", async () => {
    const surface = await mount("See https://example.com/page, then (https://example.com/p_q) and `https://example.com/code`.\n");
    const hrefs = [...surface.querySelectorAll("a")].map((a) => a.getAttribute("href"));
    expect(hrefs).toEqual(["https://example.com/page", "https://example.com/p_q"]);
  });

  it("leaves code blocks and markdown links alone", async () => {
    const surface = await mount("```\nhttps://example.com/fenced\n```\n\n[t](https://example.com/m)\n");
    expect([...surface.querySelectorAll("a")].map((a) => a.getAttribute("href"))).toEqual(["https://example.com/m"]);
  });

  it("opens on a click through the handler a markdown link uses", async () => {
    // jsdom has no layout, so ProseMirror's own mouse tracking cannot be driven; the click handlers the
    // editor registered are asked directly, as it asks them on a mouseup.
    const open = vi.spyOn(window, "open").mockReturnValue(null);
    const surface = await mount("See https://example.com/page for details.\n");
    const link = await screen.findByRole("link", { name: "https://example.com/page" });
    const { view } = (surface as unknown as { editor: { view: EditorView } }).editor;
    const click = new MouseEvent("click", { button: 0, metaKey: true, bubbles: true });
    Object.defineProperty(click, "target", { value: link });
    expect(view.someProp("handleClick", (handle) => handle(view, 1, click) || undefined)).toBe(true);
    expect(open).toHaveBeenCalledWith("https://example.com/page", "_blank");
  });

  it("opens on a middle-click", async () => {
    const open = vi.spyOn(window, "open").mockReturnValue(null);
    await mount("See https://example.com/page for details.\n");
    const link = await screen.findByRole("link", { name: "https://example.com/page" });
    fireEvent(link, new MouseEvent("auxclick", { bubbles: true, cancelable: true, button: 1 }));
    expect(open).toHaveBeenCalledWith("https://example.com/page", "_blank");
  });
});
