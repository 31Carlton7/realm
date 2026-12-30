// @vitest-environment jsdom
import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import type { BrowserPickedElement, DesignElement } from "@realm/contracts";
import { Inspector } from "./Inspector";
import type { DesignGroup } from "./use-design-mode";

const element: DesignElement = {
  selector: "main > div > a", url: "http://localhost:3000/", text: "Start free trial", rect: { x: 0, y: 0, w: 168, h: 44 }, parents: ["body"],
  source: { file: "src/Hero.tsx", line: 42, column: null }, leaf: true,
  styles: {
    type: { family: '"Inter", sans-serif', size: "15px", weight: "600", leading: "20px", tracking: "0px", align: "start" },
    colour: { ink: "rgb(255, 255, 255)", fill: "rgb(47, 107, 223)" },
    spacing: { padding: "12px 20px", margin: "0px 0px 8px" },
    layout: { display: "inline-flex", direction: "row", wrap: "nowrap", gap: "6px", justify: "center", align: "center", width: "Hug", height: "44" },
    shape: { radius: "10px", border: Array(4).fill("0px none rgb(255, 255, 255)") as DesignElement["styles"]["shape"]["border"], opacity: "1", shadow: "none" },
  },
};

const value = (label: string) => (screen.getByLabelText(label) as HTMLInputElement).value;

describe("the design inspector", () => {
  it("asks for a click before anything is selected", () => {
    render(<Inspector element={null} />);
    expect(screen.getByText("Click to select")).toBeTruthy();
  });
  it("offers pinning several elements from the empty state, and only when the pane can", () => {
    const onPin = vi.fn();
    const { rerender } = render(<Inspector element={null} onPin={onPin} />);
    fireEvent.click(screen.getByRole("button", { name: "Pin several to send together" }));
    expect(onPin).toHaveBeenCalledOnce();
    rerender(<Inspector element={null} />);
    expect(screen.queryByRole("button", { name: "Pin several to send together" })).toBeNull();
  });
  it("reads the picked element into Text, Layout, Type, Colour and Shape", () => {
    const { container } = render(<Inspector element={element} />);
    const titles = [...container.querySelectorAll(".dm-sec-t")].map((t) => t.textContent);
    expect(titles).toEqual(["Text", "Layout", "Type", "Colour", "Shape"]);
    expect(screen.getByText("Link")).toBeTruthy();
    expect(value("Text")).toBe("Start free trial");
    expect(value("Font")).toBe("Inter");
    expect(value("Weight")).toBe("600");
    expect(screen.getByRole("option", { name: "Semibold" })).toBeTruthy();
    expect(value("Fill")).toBe("2F6BDF");
    expect(value("Text colour")).toBe("FFFFFF");
    expect(value("Padding, top and bottom")).toBe("12");
    expect(value("Padding, left and right")).toBe("20");
    expect(value("Corner radius")).toBe("10");
    expect(container.textContent).toContain("Hero.tsx:42");
    expect(container.textContent).toContain("Edits save to Hero.tsx");
  });
  it("turns what is typed into the edits the page applies, and ignores what is not a value yet", () => {
    const onEdit = vi.fn();
    render(<Inspector element={element} onEdit={onEdit} />);
    fireEvent.change(screen.getByLabelText("Padding, left and right"), { target: { value: "22" } });
    expect(onEdit).toHaveBeenLastCalledWith("padH", { label: "Padding, left and right", from: "20", to: "22", edits: [{ prop: "padding-left", value: "22px" }, { prop: "padding-right", value: "22px" }] });
    fireEvent.change(screen.getByLabelText("Fill"), { target: { value: "2F6B" } });
    expect(onEdit).toHaveBeenCalledTimes(1);
    fireEvent.change(screen.getByLabelText("Fill"), { target: { value: "1D4ED8" } });
    expect(onEdit).toHaveBeenLastCalledWith("fill", expect.objectContaining({ edits: [{ prop: "background-color", value: "#1D4ED8" }] }));
  });
  it("shows a colour in its swatch as soon as the typed value is one", () => {
    render(<Inspector element={element} onEdit={vi.fn()} />);
    const fill = screen.getByLabelText("Fill");
    const swatch = () => (fill.closest(".dm-field")!.querySelector(".dm-sw") as HTMLElement).style.background;
    expect(swatch()).toBe("rgb(47, 107, 223)");
    fireEvent.change(fill, { target: { value: "FF3B" } });
    expect(swatch()).toBe("rgb(47, 107, 223)");
    fireEvent.change(fill, { target: { value: "#FF3B30" } });
    expect(swatch()).toBe("rgb(255, 59, 48)");
  });
  it("sends a local page's edits to the prompter, and only copies another site's", () => {
    const groups = [{ element, picked: {} as BrowserPickedElement, changes: { radius: { label: "Corner radius", from: "10", to: "Full", edits: [] } }, comments: [] }];
    const onSend = vi.fn(), onCopy = vi.fn();
    const { rerender } = render(<Inspector element={element} groups={groups} local onSend={onSend} onCopy={onCopy} />);
    expect(screen.getByText("1 edit").parentElement!.textContent).toBe("1 edit to Hero.tsx");
    fireEvent.click(screen.getByRole("button", { name: "Send to prompter" }));
    expect(onSend).toHaveBeenCalledTimes(1);
    rerender(<Inspector element={element} groups={groups} local={false} onSend={onSend} onCopy={onCopy} />);
    expect(screen.queryByRole("button", { name: "Send to prompter" })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Copy changes" }));
    expect(onCopy).toHaveBeenCalledTimes(1);
  });
  it("applies a local page's edits and comments with the session's model, beside a plain Send to prompter", () => {
    const groups: DesignGroup[] = [{ element, picked: {} as BrowserPickedElement, changes: { radius: { label: "Radius", from: "10", to: "Full", edits: [] } }, comments: ["Too loud"] }];
    const onApply = vi.fn();
    render(<Inspector element={element} groups={groups} local model="Opus 5.6" onApply={onApply} />);
    expect(screen.getByText("1 edit and 1 comment").parentElement!.textContent).toBe("1 edit and 1 comment to Hero.tsx");
    const buttons = [...document.querySelectorAll(".dm-foot-btns .btn")];
    expect(buttons.map((b) => [b.textContent, b.classList.contains("primary")])).toEqual([["Send to prompter", false], ["Apply with Opus 5.6", true]]);
    fireEvent.click(screen.getByRole("button", { name: "Apply with Opus 5.6" }));
    expect(onApply).toHaveBeenCalledTimes(1);
  });
  it("names size, tracking and radius edits the short way in Changes", () => {
    const onEdit = vi.fn();
    render(<Inspector element={element} onEdit={onEdit} />);
    fireEvent.change(screen.getByLabelText("Font size"), { target: { value: "18" } });
    expect(onEdit).toHaveBeenLastCalledWith("size", expect.objectContaining({ label: "Size" }));
    fireEvent.change(screen.getByLabelText("Corner radius"), { target: { value: "4" } });
    expect(onEdit).toHaveBeenLastCalledWith("radius", expect.objectContaining({ label: "Radius" }));
  });
  it("reads the layout: size, direction, gap, the chosen alignment dot, and margin under a fold", () => {
    const { container } = render(<Inspector element={element} />);
    expect(value("Width")).toBe("Hug");
    expect(screen.getByLabelText("Width").closest(".dm-field")!.textContent).toContain("168");
    expect(value("Height")).toBe("44");
    expect((screen.getByRole("radio", { name: "Row" }) as HTMLInputElement).checked).toBe(true);
    expect(value("Gap")).toBe("6");
    expect(screen.getByRole("radio", { name: "Centre" }).getAttribute("aria-checked")).toBe("true");
    expect(container.querySelector(".dm-fold summary")!.textContent).toBe("Margin");
    expect(container.querySelector(".dm-fold")!.textContent).toContain("0 8");
  });
  it("draws gap and alignment only for a flex container, and choosing a direction makes one", () => {
    const onEdit = vi.fn();
    const block = { ...element, styles: { ...element.styles, layout: { ...element.styles.layout!, display: "block", width: "Fill" } } };
    render(<Inspector element={block} onEdit={onEdit} />);
    expect(screen.queryByLabelText("Gap")).toBeNull();
    expect(screen.queryByRole("radiogroup", { name: "Alignment" })).toBeNull();
    fireEvent.change(screen.getByLabelText("Padding, top and bottom"), { target: { value: "16" } });
    fireEvent.click(screen.getByRole("radio", { name: "Column" }));
    expect(onEdit).toHaveBeenLastCalledWith("direction", { label: "Direction", from: "No layout", to: "Column", edits: [
      { prop: "display", value: "flex" }, { prop: "flex-direction", value: "column" }, { prop: "flex-wrap", value: "nowrap" }] });
    expect(screen.getByLabelText("Gap")).toBeTruthy();
    expect(value("Padding, top and bottom")).toBe("16");
    fireEvent.click(screen.getByRole("radio", { name: "No layout" }));
    expect(onEdit).toHaveBeenLastCalledWith("direction", expect.objectContaining({ edits: [{ prop: "display", value: "block" }] }));
    expect(screen.queryByLabelText("Gap")).toBeNull();
  });
  it("turns a typed size, a gap and an alignment dot into the page's edits", () => {
    const onEdit = vi.fn();
    render(<Inspector element={element} onEdit={onEdit} />);
    fireEvent.change(screen.getByLabelText("Width"), { target: { value: "fill" } });
    expect(onEdit).toHaveBeenLastCalledWith("width", { label: "Width", from: "Hug", to: "fill", edits: [{ prop: "width", value: "100%" }] });
    fireEvent.change(screen.getByLabelText("Height"), { target: { value: "hug" } });
    expect(onEdit).toHaveBeenLastCalledWith("height", expect.objectContaining({ edits: [{ prop: "height", value: "fit-content" }] }));
    fireEvent.change(screen.getByLabelText("Gap"), { target: { value: "12" } });
    expect(onEdit).toHaveBeenLastCalledWith("gap", expect.objectContaining({ edits: [{ prop: "gap", value: "12px" }] }));
    fireEvent.click(screen.getByRole("radio", { name: "Top right" }));
    expect(onEdit).toHaveBeenLastCalledWith("align", { label: "Alignment", from: "Centre", to: "Top right", edits: [
      { prop: "justify-content", value: "flex-end" }, { prop: "align-items", value: "flex-start" }] });
    expect(screen.getByRole("radio", { name: "Top right" }).getAttribute("aria-checked")).toBe("true");
  });
  it("shows an edited layout field in the accent ink", () => {
    render(<Inspector element={element} pending={{ width: { label: "Width", from: "Hug", to: "200", edits: [] } }} />);
    expect(screen.getByLabelText("Width").closest(".dm-field")!.hasAttribute("data-edited")).toBe(true);
    expect(screen.getByLabelText("Height").closest(".dm-field")!.hasAttribute("data-edited")).toBe(false);
  });
  it("draws Text only for an element with no element children, since the page writes text to no other", () => {
    const { container, rerender } = render(<Inspector element={element} />);
    expect(screen.getByLabelText("Text")).toBeTruthy();
    rerender(<Inspector element={{ ...element, text: "Start trial Watch the demo", leaf: false }} />);
    expect(screen.queryByLabelText("Text")).toBeNull();
    expect([...container.querySelectorAll(".dm-sec-t")].map((t) => t.textContent)).toEqual(["Layout", "Type", "Colour", "Shape"]);
  });
  it("reads letter spacing and text alignment, and turns them into the page's edits", () => {
    const onEdit = vi.fn();
    render(<Inspector element={element} onEdit={onEdit} />);
    expect(value("Letter spacing")).toBe("0");
    expect((screen.getByRole("radio", { name: "Align left" }) as HTMLInputElement).checked).toBe(true);
    fireEvent.change(screen.getByLabelText("Letter spacing"), { target: { value: "-0.5" } });
    expect(onEdit).toHaveBeenLastCalledWith("tracking", { label: "Tracking", from: "0", to: "-0.5", edits: [{ prop: "letter-spacing", value: "-0.5px" }] });
    fireEvent.click(screen.getByRole("radio", { name: "Align centre" }));
    expect(onEdit).toHaveBeenLastCalledWith("textAlign", { label: "Text alignment", from: "Left", to: "Centre", edits: [{ prop: "text-align", value: "center" }] });
    expect((screen.getByRole("radio", { name: "Align centre" }) as HTMLInputElement).checked).toBe(true);
  });
  it("reads opacity as a percentage and takes a typed one", () => {
    const onEdit = vi.fn();
    render(<Inspector element={element} onEdit={onEdit} />);
    expect(value("Opacity")).toBe("100");
    fireEvent.change(screen.getByLabelText("Opacity"), { target: { value: "60" } });
    expect(onEdit).toHaveBeenLastCalledWith("opacity", { label: "Opacity", from: "100", to: "60", edits: [{ prop: "opacity", value: "0.6" }] });
  });
  it("sets a border on a borderless element solid, so the width shows, then offers its colour", () => {
    const onEdit = vi.fn();
    render(<Inspector element={element} onEdit={onEdit} />);
    expect((screen.getByLabelText("Border width") as HTMLInputElement).placeholder).toBe("No border");
    expect(screen.queryByLabelText("Border colour")).toBeNull();
    fireEvent.change(screen.getByLabelText("Border width"), { target: { value: "2" } });
    expect(onEdit).toHaveBeenLastCalledWith("borderWidth", { label: "Border", from: "0", to: "2", edits: [
      { prop: "border-width", value: "2px" }, { prop: "border-style", value: "solid" }] });
    expect(value("Border colour")).toBe("FFFFFF");
    fireEvent.change(screen.getByLabelText("Border colour"), { target: { value: "1D4ED8" } });
    expect(onEdit).toHaveBeenLastCalledWith("borderColour", expect.objectContaining({ edits: [{ prop: "border-color", value: "#1D4ED8" }] }));
  });
  it("shows the shadow read-only with Copy, or No shadow", async () => {
    const writeText = vi.fn(async () => {});
    Object.assign(navigator, { clipboard: { writeText } });
    const shadow = "rgba(0, 0, 0, 0.1) 0px 1px 2px 0px";
    const { container, rerender } = render(<Inspector element={element} />);
    expect(container.textContent).toContain("No shadow");
    expect(screen.queryByRole("button", { name: "Copy shadow" })).toBeNull();
    rerender(<Inspector element={{ ...element, styles: { ...element.styles, shape: { ...element.styles.shape, shadow } } }} />);
    expect(container.textContent).toContain(shadow);
    fireEvent.click(screen.getByRole("button", { name: "Copy shadow" }));
    expect(writeText).toHaveBeenCalledWith(shadow);
  });
  it("shows a re-picked element's edited values, and keeps what it was before as the edit's from", () => {
    const onEdit = vi.fn();
    render(<Inspector element={{ ...element, styles: { ...element.styles, shape: { ...element.styles.shape, radius: "9999px" } } }} onEdit={onEdit}
      pending={{ radius: { label: "Corner radius", from: "10", to: "Full", edits: [{ prop: "border-radius", value: "9999px" }] } }} />);
    expect(value("Corner radius")).toBe("Full");
    expect(screen.getByLabelText("Corner radius").closest(".dm-field")!.hasAttribute("data-edited")).toBe(true);
    fireEvent.change(screen.getByLabelText("Corner radius"), { target: { value: "16" } });
    expect(onEdit).toHaveBeenLastCalledWith("radius", expect.objectContaining({ from: "10", to: "16" }));
  });
  it("heads the column with Element and Changes, the count of pending edits riding Changes", () => {
    const onTab = vi.fn();
    const groups = [{ element, picked: {} as BrowserPickedElement, changes: { radius: { label: "Corner radius", from: "10", to: "Full", edits: [] }, size: { label: "Font size", from: "15", to: "18", edits: [] } }, comments: [] }];
    render(<Inspector element={element} groups={groups} onTab={onTab} />);
    expect(screen.getByRole("radio", { name: "Element" })).toBeChecked();
    expect(screen.getByRole("radio", { name: "Changes 2" })).not.toBeChecked();
    fireEvent.click(screen.getByRole("radio", { name: "Changes 2" }));
    expect(onTab).toHaveBeenCalledWith("changes");
  });
  it("lists every element's edits on Changes, newest first, and drops one with its ×", () => {
    const onDrop = vi.fn();
    const heading: DesignElement = { ...element, selector: "main > h1", tag: "h1", source: { file: "src/Hero.tsx", line: 38, column: null } };
    const groups: DesignGroup[] = [
      { element: heading, picked: {} as BrowserPickedElement, changes: { size: { label: "Font size", from: "40", to: "44", edits: [] } }, comments: [] },
      { element, picked: {} as BrowserPickedElement, changes: { radius: { label: "Corner radius", from: "10", to: "Full", edits: [] } }, comments: [] },
    ];
    const { container } = render(<Inspector element={element} tab="changes" groups={groups} onDrop={onDrop} local versions={<div className="dm-sec">Versions</div>} />);
    expect([...container.querySelectorAll(".dm-group-h")].map((h) => h.textContent)).toEqual(["Headingh1Hero.tsx:38", "LinkaHero.tsx:42"]);
    expect([...container.querySelectorAll(".dm-change")].map((r) => r.textContent)).toEqual(["Font size4044", "Corner radius10Full"]);
    expect(container.querySelector(".dm-change .was")!.textContent).toBe("40");
    expect(container.querySelector(".dm-scroll > .dm-group:last-of-type + .dm-sec")!.textContent).toBe("Versions");
    expect(screen.getByText("2 edits").parentElement!.textContent).toBe("2 edits to Hero.tsx");
    fireEvent.click(screen.getByRole("button", { name: "Drop the corner radius edit" }));
    expect(onDrop).toHaveBeenCalledWith("main > div > a", "radius");
  });
  it("lists a comment under its element's edits, with the pin glyph, and drops it with its ×", () => {
    const onDropComment = vi.fn();
    const groups: DesignGroup[] = [{ element, picked: {} as BrowserPickedElement, changes: { size: { label: "Size", from: "40", to: "44", edits: [] } }, comments: ["Feels heavy next to the lede. Try semibold."] }];
    const { container } = render(<Inspector element={element} tab="changes" groups={groups} onDropComment={onDropComment} local />);
    expect([...container.querySelectorAll(".dm-change")].map((r) => r.textContent)).toEqual(["Size4044", "Feels heavy next to the lede. Try semibold."]);
    expect(screen.getByRole("radio", { name: "Changes 1" })).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Drop this comment" }));
    expect(onDropComment).toHaveBeenCalledWith("main > div > a", 0);
  });
});
