import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { RichTextEditor } from "./RichTextEditor";

afterEach(cleanup);

async function surfaceFor(text: string, props: { readOnly?: boolean; onChange?: (md: string) => void } = {}) {
  render(<RichTextEditor text={text} onChange={props.onChange ?? (() => {})} readOnly={props.readOnly} />);
  return screen.findByLabelText("Rich text editor", {}, { timeout: 4000 });
}

describe("reading a document in the rich view", () => {
  it("draws front-matter as its properties, not as source in a scrolling box", async () => {
    // THE MUTANT: RawBlock rendering every block as a <pre>, front-matter included.
    const surface = await surfaceFor("---\nname: notes\nmetadata:\n  type: reference\n---\n\n# Notes\n");
    const group = await screen.findByRole("group", { name: "Properties" });
    expect([...group.querySelectorAll("dt")].map((dt) => dt.textContent)).toEqual(["name", "metadata", "type"]);
    expect(group.querySelector("dd")!.textContent).toBe("notes");
    expect(surface.querySelector("pre.documents-raw")).toBeNull();
  });

  it("draws each value as what it is: a date, a link, a list's items, an id, a yes or no", async () => {
    // THE MUTANT: every value written out as the raw text after its colon.
    await surfaceFor([
      "---", "modified: 2026-12-05", "source: https://example.com/notes", "tags: [docs, notes]",
      "id: f1542ba6-6e1a-41e8-8736-726173cb93c6", "draft: true", "---", "", "# Notes", "",
    ].join("\n"));
    const group = await screen.findByRole("group", { name: "Properties" });
    expect(group.querySelector("time")!.getAttribute("datetime")).toBe("2026-12-05");
    expect(group.querySelector("time")!.textContent).not.toBe("2026-12-05");
    expect(group.querySelector("a")!.getAttribute("href")).toBe("https://example.com/notes");
    expect([...group.querySelectorAll(".documents-prop-item")].map((i) => i.textContent)).toEqual(["docs", "notes"]);
    expect(group.querySelector("code")!.textContent).toBe("f1542ba6-6e1a-41e8-8736-726173cb93c6");
    expect(screen.getByRole("checkbox", { name: "draft" }).getAttribute("aria-checked")).toBe("true");
  });

  it("keeps front-matter it cannot read as the source it is", async () => {
    const surface = await surfaceFor("---\nsteps:\n  - run: build\n---\n\nBody\n");
    await waitFor(() => expect(surface.querySelector("pre.documents-raw")?.textContent).toContain("run: build"));
    expect(screen.queryByRole("group", { name: "Properties" })).toBeNull();
  });

  it("draws a task item as a checkbox and ticks it by changing the one character in the brackets", async () => {
    // THE MUTANTS: no checkbox (the brackets read as text), or a tick that rewrites more than the mark.
    let saved = "";
    await surfaceFor("- [ ] write it\n- [x] ship it\n", { onChange: (md) => { saved = md; } });
    const boxes = await screen.findAllByRole("checkbox");
    expect(boxes.map((b) => [b.getAttribute("aria-label"), b.getAttribute("aria-checked")])).toEqual([["write it", "false"], ["ship it", "true"]]);
    fireEvent.mouseDown(boxes[0]!);
    expect(saved).toBe("- [x] write it\n- [x] ship it\n");
  });

  it("does not tick a task in a read-only document", async () => {
    let changed = false;
    await surfaceFor("- [ ] write it\n", { readOnly: true, onChange: () => { changed = true; } });
    const box = await screen.findByRole("checkbox");
    expect(box.getAttribute("aria-disabled")).toBe("true");
    fireEvent.mouseDown(box);
    expect(changed).toBe(false);
  });
});
