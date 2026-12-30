import { describe, expect, it } from "vitest";
import type { DesignElement } from "@realm/contracts";
import { differences, frameValues } from "./differences";

const element: DesignElement = {
  selector: "#trial", text: "Start trial", url: "http://localhost:3000/", rect: { x: 0, y: 0, w: 120, h: 44 }, tag: "button",
  parents: [], source: null,
  styles: {
    type: { family: "Inter", size: "15px", weight: "600", leading: "20px", tracking: "normal" },
    colour: { ink: "rgb(255, 255, 255)", fill: "rgb(47, 107, 223)" },
    spacing: { padding: "12px 20px", margin: "0px" },
    shape: { radius: "6px", border: ["0px none", "0px none", "0px none", "0px none"] },
    layout: { display: "flex", direction: "row", wrap: "nowrap", gap: "8px", justify: "center", align: "center", width: "auto", height: "auto" },
  },
} as DesignElement;

const node = (classes: string, id = "12:408") => `export function Hero() { return <div className="flex" data-node-id="1:2"><button className="${classes}" data-node-id="${id}">Start trial</button></div>; }`;

describe("what Figma's code states about the frame's own node", () => {
  it("reads arbitrary lengths and hexes, a variable's fallback, and rounded-full", () => {
    expect(frameValues(node("rounded-full bg-[var(--brand\\/600,#3B5BDB)] text-[length:var(--size,16px)] text-[#fafafa] gap-[12px] leading-[22px] tracking-[-0.3px] px-[24px] py-[10px]"), "12:408")).toEqual({
      radius: "Full", fill: "3B5BDB", size: "16", ink: "FAFAFA", gap: "12", leading: "22", tracking: "-0.3", padH: "24", padV: "10",
    });
  });

  it("does not guess at a named step of a scale, or at another node's classes", () => {
    expect(frameValues(node("rounded-2xl px-5 text-lg bg-blue-600 opacity-80"), "12:408")).toEqual({});
    expect(frameValues(node("rounded-[8px]", "12:409"), "12:408")).toBeNull();
  });
});

describe("differences between the frame and the selected element", () => {
  it("lists only the values that differ, each as the Element tab's own edit", () => {
    const rows = differences(element, { nodeId: "12:408", context: node("rounded-full bg-[#2f6bdf] text-[15px] px-[24px] py-[12px] gap-[12px] text-[#FFFFFF]") })!;
    expect(rows.map((r) => [r.key, r.page, r.frame])).toEqual([["radius", "6", "Full"], ["gap", "8", "12"], ["padH", "20", "24"]]);
    expect(rows[0]!.change).toEqual({ label: "Radius", from: "6", to: "Full", edits: [{ prop: "border-radius", value: "9999px" }] });
    expect(rows[2]!.change.edits).toEqual([{ prop: "padding-left", value: "24px" }, { prop: "padding-right", value: "24px" }]);
  });

  it("can't compare a frame with no code, or code that does not mark the frame's node", () => {
    expect(differences(element, { nodeId: "12:408", context: null })).toBeNull();
    expect(differences(element, { nodeId: null, context: node("rounded-full") })).toBeNull();
    expect(differences(element, { nodeId: "99:1", context: node("rounded-full") })).toBeNull();
  });

  it("is empty when everything it can read agrees", () => {
    expect(differences(element, { nodeId: "12:408", context: node("rounded-[6px] bg-[#2F6BDF] tracking-[0px]") })).toEqual([]);
  });
});
