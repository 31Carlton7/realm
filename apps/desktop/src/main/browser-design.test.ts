// @vitest-environment jsdom
import { afterEach, describe, expect, it } from "vitest";
import { describePick, type CdpSend } from "./browser-agent";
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
