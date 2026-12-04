import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen } from "@testing-library/react";
import { ViewerGuide, isGuidePath } from "./ViewerGuide";

let url: string | null = null;
const asked: string[] = [];
vi.mock("../../rpc/client", () => ({
  rpc: () => ({
    call: async (method: string, params: { path: string }) => {
      asked.push(`${method}:${params.path}`);
      return { url };
    },
  }),
}));

afterEach(() => { cleanup(); asked.length = 0; });

describe("a study guide in the viewer", () => {
  it("is framed whole from the preview server, versioned by its modification time", async () => {
    // THE MUTANT: send an HTML file down the QuickLook path again — a picture of a guide, at 49%.
    url = "http://127.0.0.1:9/p/t/_viewer//g/ch3.html";
    const { container } = render(<ViewerGuide path="/g/ch3.html" version={7} fallback={<p>picture</p>} />);
    const frame = await screen.findByTitle("ch3.html");
    expect(frame.getAttribute("src")).toBe(`${url}?v=7`);
    expect(frame.getAttribute("sandbox")).not.toContain("allow-same-origin");
    expect(container.querySelector(".media-viewer-guide")).not.toBeNull();
    expect(asked).toEqual(["documents.viewUrl:/g/ch3.html"]);
  });

  it("falls back to the picture when the server may not frame it", async () => {
    url = null;
    render(<ViewerGuide path="/elsewhere/page.html" version={1} fallback={<p>picture</p>} />);
    expect(await screen.findByText("picture")).toBeTruthy();
  });

  it("is any .html or .htm file", () => {
    expect(isGuidePath("/a/Guide.HTML")).toBe(true);
    expect(isGuidePath("/a/g.htm")).toBe(true);
    expect(isGuidePath("/a/g.md")).toBe(false);
  });
});
