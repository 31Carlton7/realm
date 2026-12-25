import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { cleanup, render, waitFor } from "@testing-library/react";
import type { Editor } from "@tiptap/core";
import { ViewerMarkdown, frontMatterLine } from "./ViewerMarkdown";
import { nextHeadingLevel } from "../../panes/documents/RichTextEditor";

type Call = { method: string; params: Record<string, unknown> };
const calls: Call[] = [];
let answer: (method: string, params: Record<string, unknown>) => unknown = () => { throw new Error("no server"); };
vi.mock("../../rpc/client", () => ({
  rpc: () => ({
    call: async (method: string, params: Record<string, unknown>) => {
      calls.push({ method, params });
      return answer(method, params);
    },
  }),
}));

afterEach(() => { cleanup(); calls.length = 0; vi.unstubAllGlobals(); });
beforeAll(async () => { await import("../../panes/documents/RichTextEditor"); }, 60_000);

const DOC = [
  "---",
  "course: csci-360",
  "synced: 2026-12-04T07:40:00-08:00",
  "tags:",
  "  - exams",
  "---",
  "# Upcoming",
  "",
  "A line.",
  "",
  "| Item | Due |",
  "| --- | --- |",
  "| MT2 | Sat |",
  "",
].join("\n");

/** TipTap hangs the editor on its own element. */
const editorIn = (root: HTMLElement): Editor => (root.querySelector(".ProseMirror") as HTMLElement & { editor: Editor }).editor;

describe("frontMatterLine", () => {
  it("keeps each top-level field in order, a block's key alone, and drops the fences and nesting", () => {
    expect(frontMatterLine("---\ntitle: \"Notes\"\ncount: 3\ntags:\n  - a\n---")).toEqual([
      { key: "title", value: "Notes" }, { key: "count", value: "3" }, { key: "tags", value: "" },
    ]);
  });
});

describe("nextHeadingLevel", () => {
  it("walks a block from text through H1, H2 and H3 and back", () => {
    expect([null, 1, 2, 3].map(nextHeadingLevel)).toEqual([1, 2, 3, null]);
  });
});

describe("ViewerMarkdown", () => {
  it("reads as a page: front-matter folded into one line over the title, and the table drawn", async () => {
    answer = () => { throw new Error("outside"); };
    vi.stubGlobal("realm", { files: { readText: vi.fn(async () => ({ ok: true, text: DOC })) } });
    const { container } = render(<ViewerMarkdown path="/x/deadlines.md" version={1} spaceId="sp" fallback={<p>picture</p>} />);
    await waitFor(() => expect(container.querySelector(".viewer-md .documents-rich-surface h1.md-heading")?.textContent).toBe("Upcoming"), { timeout: 4000 });
    const meta = container.querySelector(".viewer-md-meta")!;
    expect([...meta.querySelectorAll(".viewer-md-field")].map((f) => f.textContent)).toEqual(["course csci-360", "synced 2026-12-04T07:40:00-08:00", "tags"]);
    expect(container.querySelector(".documents-rich-surface")!.textContent).not.toContain("course:");
    expect(container.querySelector(".documents-rich-surface table")).not.toBeNull();
    // Outside the space's folder: the same page, taking no edits and offering no bar.
    expect(container.querySelector('.ProseMirror[contenteditable="true"]')).toBeNull();
    expect(container.querySelector(".documents-float-toolbar")).toBeNull();
  });

  it("edits a file in the space's folder in place and writes it back whole, front-matter and all", async () => {
    let disk = DOC;
    answer = (method, p) => {
      if (method === "documents.readInSpace") return { text: disk, hash: "h1" };
      if (method === "documents.writeInSpace") { disk = p.text as string; return { ok: true, hash: "h2" }; }
      throw new Error(method);
    };
    const { container } = render(<ViewerMarkdown path="/space/deadlines.md" version={1} spaceId="sp" fallback={<p>picture</p>} />);
    await waitFor(() => expect(container.querySelector('.ProseMirror[contenteditable="true"]')).not.toBeNull(), { timeout: 4000 });
    expect(container.querySelector(".documents-float-toolbar")).not.toBeNull();
    const editor = editorIn(container);
    const at = editor.state.doc.textContent.indexOf("A line.");
    expect(at).toBeGreaterThan(-1);
    editor.commands.setTextSelection({ from: 1, to: 1 + "Upcoming".length });
    editor.commands.toggleItalic();
    await waitFor(() => expect(calls.some((c) => c.method === "documents.writeInSpace")).toBe(true), { timeout: 3000 });
    const write = calls.find((c) => c.method === "documents.writeInSpace")!;
    expect(write.params).toMatchObject({ spaceId: "sp", path: "/space/deadlines.md", baseHash: "h1" });
    expect(disk).toBe(DOC.replace("# Upcoming", "# *Upcoming*"));
  });

  it("gives an edit the disk refused back to the disk's text rather than overwriting it", async () => {
    answer = (method) => {
      if (method === "documents.readInSpace") return { text: "# Mine\n", hash: "h1" };
      if (method === "documents.writeInSpace") return { ok: false, currentText: "# The agent's\n", currentHash: "h9" };
      throw new Error(method);
    };
    const { container } = render(<ViewerMarkdown path="/space/a.md" version={1} spaceId="sp" fallback={<p>picture</p>} />);
    await waitFor(() => expect(container.querySelector('.ProseMirror[contenteditable="true"]')).not.toBeNull(), { timeout: 4000 });
    const editor = editorIn(container);
    editor.commands.setTextSelection({ from: 1, to: 5 });
    editor.commands.toggleBold();
    await waitFor(() => expect(container.querySelector(".documents-rich-surface h1")?.textContent).toBe("The agent's"), { timeout: 3000 });
  });
});
