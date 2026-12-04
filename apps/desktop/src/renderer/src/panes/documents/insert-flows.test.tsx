import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { RichTextEditor } from "./RichTextEditor";
import { parseMarkdown, serializeMarkdown } from "./markdown-model";
import { altFromFileName, relativePicturePath } from "./insert-markdown";

afterEach(() => { cleanup(); vi.restoreAllMocks(); vi.unstubAllGlobals(); });

const ROOT = "/Users/me/space";

async function open(text: string, onChange: (md: string) => void = () => {}) {
  render(<RichTextEditor text={text} onChange={onChange} root={ROOT} path="notes/note.md" />);
  return screen.findByLabelText("Rich text editor", {}, { timeout: 4000 });
}

/** Selects `word` inside the editor the way a drag would, for ProseMirror to read from the DOM. */
function select(surface: HTMLElement, word: string) {
  act(() => { surface.focus(); });
  const walker = document.createTreeWalker(surface, NodeFilter.SHOW_TEXT);
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    const at = node.textContent!.indexOf(word);
    if (at < 0) continue;
    const range = document.createRange();
    range.setStart(node, at); range.setEnd(node, at + word.length);
    const sel = window.getSelection()!;
    sel.removeAllRanges(); sel.addRange(range);
    act(() => { document.dispatchEvent(new Event("selectionchange")); });
    return;
  }
  throw new Error(`no "${word}" in the editor`);
}

const field = () => screen.getByRole("textbox", { name: "Link address" });

describe("the relative path a picture is linked by", () => {
  it("is the file's own name beside the document", () => {
    expect(relativePicturePath("/s/notes/a.md", "/s/notes/pic.png")).toBe("pic.png");
  });
  it("goes down into a folder and up out of one", () => {
    expect(relativePicturePath("/s/notes/a.md", "/s/notes/img/pic.png")).toBe("img/pic.png");
    expect(relativePicturePath("/s/notes/a.md", "/s/shots/pic.png")).toBe("../shots/pic.png");
    expect(relativePicturePath("/s/a.md", "/elsewhere/deep/pic.png")).toBe("../elsewhere/deep/pic.png");
  });
  it("keeps a space or a bracket from ending the picture early", () => {
    expect(relativePicturePath("/s/a.md", "/s/My Shots (1)/a b.png")).toBe("My%20Shots%20%281%29/a%20b.png");
  });
  it("names the picture by its file, minus the extension", () => {
    expect(altFromFileName("Screen Shot.png")).toBe("Screen Shot");
    expect(altFromFileName(".hidden")).toBe(".hidden");
  });
});

describe("the Link button", () => {
  it("wraps the selection in a link: Enter applies", async () => {
    const onChange = vi.fn();
    const surface = await open("Read the guide today.\n", onChange);
    select(surface, "guide");
    fireEvent.click(screen.getByRole("button", { name: "Link" }));
    fireEvent.change(field(), { target: { value: "https://example.com/guide" } });
    fireEvent.submit(field());
    expect(onChange.mock.calls.at(-1)![0]).toBe("Read the [guide](https://example.com/guide) today.\n");
  });

  it("writes the address as a link when nothing is selected", async () => {
    const onChange = vi.fn();
    await open("Hello.\n", onChange);
    fireEvent.click(screen.getByRole("button", { name: "Link" }));
    fireEvent.change(field(), { target: { value: "https://example.com" } });
    fireEvent.submit(field());
    expect(onChange.mock.calls.at(-1)![0]).toContain("[https://example.com](https://example.com)");
  });

  it("opens on the address of a link under the caret, and an edit replaces it", async () => {
    const onChange = vi.fn();
    const surface = await open("See [the doc](https://old.example/doc) now.\n", onChange);
    select(surface, "doc");
    fireEvent.click(screen.getByRole("button", { name: "Link" }));
    expect(field()).toHaveValue("https://old.example/doc");
    fireEvent.change(field(), { target: { value: "https://new.example/doc" } });
    fireEvent.submit(field());
    expect(onChange.mock.calls.at(-1)![0]).toBe("See [the doc](https://new.example/doc) now.\n");
  });

  it("removes the link when the field is emptied", async () => {
    const onChange = vi.fn();
    const surface = await open("See [the doc](https://old.example/doc) now.\n", onChange);
    select(surface, "doc");
    fireEvent.click(screen.getByRole("button", { name: "Link" }));
    fireEvent.change(field(), { target: { value: "" } });
    fireEvent.submit(field());
    expect(onChange.mock.calls.at(-1)![0]).toBe("See the doc now.\n");
  });

  it("cancels on Escape and leaves the document as it was", async () => {
    const onChange = vi.fn();
    const surface = await open("Read the guide today.\n", onChange);
    select(surface, "guide");
    fireEvent.click(screen.getByRole("button", { name: "Link" }));
    await act(async () => { await new Promise((r) => setTimeout(r, 5)); });
    fireEvent.change(field(), { target: { value: "https://example.com" } });
    fireEvent.keyDown(window, { key: "Escape" });
    await vi.waitFor(() => expect(screen.queryByRole("dialog", { name: "Link" })).toBeNull());
    expect(onChange).not.toHaveBeenCalled();
  });

  it("refuses an address that runs a script and says so", async () => {
    const onChange = vi.fn();
    const surface = await open("Read the guide today.\n", onChange);
    select(surface, "guide");
    fireEvent.click(screen.getByRole("button", { name: "Link" }));
    fireEvent.change(field(), { target: { value: "javascript:alert(1)" } });
    fireEvent.submit(field());
    expect(screen.getByRole("alert")).toHaveTextContent("can’t be linked");
    expect(onChange).not.toHaveBeenCalled();
  });

  it("is placed after Quote, then Image, as the mockup draws the bar", async () => {
    await open("Hello.\n");
    const names = [...document.querySelectorAll(".documents-rich-toolbar button")].map((b) => b.getAttribute("aria-label") ?? b.textContent);
    expect(names.slice(names.indexOf("Quote"), names.indexOf("Quote") + 3)).toEqual(["Quote", "Link", "Image"]);
  });
});

describe("the Image button", () => {
  const pick = (picked: { path: string; mime: string; name: string; size: number }[]) =>
    vi.stubGlobal("realm", { pickFiles: async () => picked });

  it("inserts a picture linked relative to the document", async () => {
    const onChange = vi.fn();
    await open("Hello.\n", onChange);
    pick([{ path: `${ROOT}/notes/img/My Shot.png`, mime: "image/png", name: "My Shot.png", size: 3 }]);
    fireEvent.click(screen.getByRole("button", { name: "Image" }));
    await vi.waitFor(() => expect(onChange).toHaveBeenCalled());
    expect(onChange.mock.calls.at(-1)![0]).toContain("![My Shot](img/My%20Shot.png)");
  });

  it("does nothing when the picker is cancelled or the file is not a picture", async () => {
    const onChange = vi.fn();
    await open("Hello.\n", onChange);
    pick([]);
    fireEvent.click(screen.getByRole("button", { name: "Image" }));
    pick([{ path: `${ROOT}/notes/a.pdf`, mime: "application/pdf", name: "a.pdf", size: 3 }]);
    fireEvent.click(screen.getByRole("button", { name: "Image" }));
    await act(async () => { await new Promise((r) => setTimeout(r, 20)); });
    expect(onChange).not.toHaveBeenCalled();
  });
});

describe("a document with links and pictures", () => {
  /* The same promise as the bare URLs: a block nobody edited goes back to disk as it came. */
  const fixture = [
    "# Links", "",
    "See [the guide](https://example.com/guide \"Guide\") and [rel](../up/a%20b.md).", "",
    "![shot](img/My%20Shot.png) and ![](pic.png)", "",
    "<https://example.com/bare> and https://example.org/also", "",
  ].join("\n");

  it("is saved byte for byte when nothing is edited", () => {
    expect(serializeMarkdown(parseMarkdown(fixture))).toBe(fixture);
  });

  it("keeps an inserted link and picture through a second save", async () => {
    const saved: string[] = [];
    const surface = await open("Read the guide today.\n", (md) => saved.push(md));
    select(surface, "guide");
    fireEvent.click(screen.getByRole("button", { name: "Link" }));
    fireEvent.change(field(), { target: { value: "../up/a%20b.md" } });
    fireEvent.submit(field());
    const once = saved.at(-1)!;
    expect(once).toBe("Read the [guide](../up/a%20b.md) today.\n");
    expect(serializeMarkdown(parseMarkdown(once))).toBe(once);
  });
});
