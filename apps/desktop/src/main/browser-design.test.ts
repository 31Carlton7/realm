// @vitest-environment jsdom
import { afterEach, describe, expect, it } from "vitest";
import { AXIS_SIZE_JS, describePick, type CdpSend } from "./browser-agent";
import { mapDesignSource, reactCreationFrame } from "./browser-design-source";

afterEach(() => document.body.replaceChildren());

async function pick(element: Element) {
  const send: CdpSend = async (method, params) => {
    if (method === "DOM.resolveNode") return { object: { objectId: "1" } };
    if (method === "DOM.describeNode") return { node: { nodeName: element.tagName } };
    if (method === "Runtime.callFunctionOn") {
      const fn = window.eval(`(${params?.functionDeclaration})`);
      return { result: { value: fn.call(element) } };
    }
    return {};
  };
  return describePick(send, 2);
}

describe("design inspection", () => {
  it("identifies the exact DOM node and reads its computed styles and source metadata", async () => {
    document.body.innerHTML = `<main id="hero"><button>Skip</button><button
      data-source="src/Hero.tsx:42:6" style="font: 600 15px/20px Inter; letter-spacing: 1px; color: white;
      background: blue; padding: 4px 8px; margin: 2px; border-radius: 8px; border: 1px solid red">Start</button></main>`;
    const button = document.querySelectorAll("button")[1]!;
    button.getBoundingClientRect = () => new DOMRect(8, 12, 84, 34);
    const result = await pick(button);
    expect(document.querySelector(result.selector)).toBe(button);
    expect(result).toMatchObject({
      rect: { x: 8, y: 12, w: 84, h: 34 }, text: "Start",
      inspection: {
        parents: ["body", "#hero"],
        source: { file: "src/Hero.tsx", line: 42, column: 6 },
        styles: {
          type: { family: "Inter", size: "15px", weight: "600", leading: "20px", tracking: "1px" },
          colour: { ink: "rgb(255, 255, 255)", fill: "rgb(0, 0, 255)" },
          spacing: { padding: "4px 8px", margin: "2px" },
          shape: { radius: "8px", border: Array(4).fill("1px solid red") },
        },
      },
    });
  });

  it("reads text alignment, opacity and the shadow, and says whether the element holds other elements", async () => {
    document.body.innerHTML = `<div class="ctas"><a style="text-align: center; opacity: 0.4;
      box-shadow: 0 1px 2px rgba(0, 0, 0, 0.2)">Start free trial</a><a>Watch the demo</a></div>`;
    const link = document.querySelector("a")!;
    const { inspection } = await pick(link);
    expect(inspection?.styles.type.align).toBe("center");
    expect(inspection?.styles.shape).toMatchObject({ opacity: "0.4", shadow: "0 1px 2px rgba(0, 0, 0, 0.2)" });
    expect(inspection?.leaf).toBe(true);
    const row = await pick(document.querySelector(".ctas")!);
    expect(row.inspection?.leaf).toBe(false);
  });

  it("names a size Fill when it spans the parent's content box, Hug when it fits its content, else pixels", () => {
    const axisSize = window.eval(`(${AXIS_SIZE_JS})`) as (axis: string, size: number, parent: number, fitted: number) => string;
    expect(axisSize("width", 600, 600, 240)).toBe("Fill");
    expect(axisSize("width", 600, 600, 600)).toBe("Fill");
    expect(axisSize("width", 141, 600, 141)).toBe("Hug");
    expect(axisSize("width", 320, 600, 141)).toBe("320");
    expect(axisSize("height", 40, 40, 40)).toBe("Hug");
    expect(axisSize("height", 64, 64, 40)).toBe("Fill");
    expect(axisSize("height", 52.25, 300, 40)).toBe("52.3");
    expect(axisSize("width", 0, 0, 0)).toBe("Hug");
  });

  it("reads a flex row's layout, and a block spanning its parent as Fill across and Hug down", async () => {
    document.body.innerHTML = `<section style="padding: 0 20px"><div id="row" style="display: flex; flex-direction: row; gap: 6px;
      justify-content: center; align-items: flex-end"><button>Start</button></div></section>`;
    const section = document.querySelector("section")!;
    const row = document.querySelector<HTMLElement>("#row")!;
    section.getBoundingClientRect = () => new DOMRect(0, 0, 640, 200);
    row.getBoundingClientRect = () => row.style.width === "max-content" ? new DOMRect(20, 0, 80, 40)
      : new DOMRect(20, 0, 600, 40);
    const before = row.getAttribute("style");
    const { inspection } = await pick(row);
    expect(inspection?.styles.layout).toMatchObject({
      display: "flex", direction: "row", justify: "center", align: "flex-end", width: "Fill", height: "Hug",
    });
    expect(row.getAttribute("style")).toBe(before);
    const button = row.querySelector("button")!;
    button.getBoundingClientRect = () => new DOMRect(20, 0, 80, 40);
    expect((await pick(button)).inspection?.styles.layout).toMatchObject({ width: "Hug", height: "Hug" });
    expect(button.hasAttribute("style")).toBe(false);
    // Text wrapped at a max-width is narrower than its one-line width, so it reads as its pixels.
    const p = document.createElement("p");
    p.style.maxWidth = "520px";
    section.append(p);
    p.getBoundingClientRect = () => new DOMRect(20, 60, p.style.width === "max-content" ? 900 : 520, 48);
    expect((await pick(p)).inspection?.styles.layout).toMatchObject({ width: "520", height: "Hug" });
    expect(p.getAttribute("style")).toBe("max-width: 520px;");
  });

  it("uses React's exact debug source and leaves other elements without a location", async () => {
    document.body.innerHTML = "<main><p>Intro</p><p>Other</p></main>";
    const [first, second] = [...document.querySelectorAll("p")];
    Object.assign(first!, { __reactFiber$dev: { _debugSource: { fileName: "/src/Intro.tsx", lineNumber: 14 } } });
    expect((await pick(first!)).inspection?.source).toEqual({ file: "/src/Intro.tsx", line: 14, column: null });
    expect((await pick(second!)).inspection?.source).toBeNull();
  });

  it("maps a React creation frame only when its generated location has a source mapping", async () => {
    const frame = reactCreationFrame("Error: react-stack-top-frame\n    at jsxDEV (http://localhost/jsx.js:12:4)\n    at Hero (http://localhost/hero.js:1:2)");
    expect(frame).toEqual({ url: "http://localhost/hero.js", line: 1, column: 2 });
    const mapping = `data:application/json,${encodeURIComponent(JSON.stringify({ version: 3, sources: ["src/Hero.tsx"], names: [], mappings: "AAUA" }))}`;
    const send: CdpSend = async () => { throw new Error("unexpected browser request"); };
    expect(await mapDesignSource(send, frame!, mapping)).toEqual({ file: "src/Hero.tsx", line: 11, column: 1 });
    expect(await mapDesignSource(send, { ...frame!, line: 2 }, mapping)).toBeNull();
    expect(reactCreationFrame("Error: unrelated\n    at Hero (http://localhost/hero.js:1:2)")).toBeNull();
  });
});
