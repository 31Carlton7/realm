// @vitest-environment jsdom
import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import type { DesignElement } from "@realm/contracts";
import { Inspector } from "./Inspector";

const element: DesignElement = {
  selector: "main > div > a", url: "http://localhost:3000/", text: "Start free trial", rect: { x: 0, y: 0, w: 168, h: 44 }, parents: ["body"],
  source: { file: "src/Hero.tsx", line: 42, column: null },
  styles: {
    type: { family: '"Inter", sans-serif', size: "15px", weight: "600", leading: "20px", tracking: "0px" },
    colour: { ink: "rgb(255, 255, 255)", fill: "rgb(47, 107, 223)" },
    spacing: { padding: "12px 20px", margin: "0px 0px 8px" },
    layout: { display: "inline-flex", direction: "row", wrap: "nowrap", gap: "6px", justify: "center", align: "center", width: "Hug", height: "44" },
    shape: { radius: "10px", border: ["0px none", "0px none", "0px none", "0px none"] },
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
  it("sends a local page's edits to the prompter, and only copies another site's", () => {
    const change = { label: "Corner radius", from: "10", to: "Full", edits: [] };
    const onSend = vi.fn(), onCopy = vi.fn();
    const { rerender } = render(<Inspector element={element} changes={[change]} local onSend={onSend} onCopy={onCopy} />);
    fireEvent.click(screen.getByRole("button", { name: "Send to prompter" }));
    expect(onSend).toHaveBeenCalledTimes(1);
    rerender(<Inspector element={element} changes={[change]} local={false} onSend={onSend} onCopy={onCopy} />);
    expect(screen.queryByRole("button", { name: "Send to prompter" })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Copy changes" }));
    expect(onCopy).toHaveBeenCalledTimes(1);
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
    render(<Inspector element={element} edited={new Set(["width"])} />);
    expect(screen.getByLabelText("Width").closest(".dm-field")!.hasAttribute("data-edited")).toBe(true);
    expect(screen.getByLabelText("Height").closest(".dm-field")!.hasAttribute("data-edited")).toBe(false);
  });
});
