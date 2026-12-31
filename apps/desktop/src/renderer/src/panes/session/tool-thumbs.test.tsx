import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { ReactNode } from "react";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { TOOL_THUMBNAILS_KEY, toolThumbnails } from "@realm/contracts";
import { Icon } from "@realm/ui";
import { ToolCard, ToolGroup } from "./ToolCard";
import { ThoughtBlock } from "./ThoughtBlock";
import { ToolThumbOpen } from "./ToolThumbs";
import { runThumbs, thumbKindOf, toolThumb, viewedOf } from "./tool-thumbs";
import type { ToolBlock } from "./tool-group";
import { resetThumbnailCache } from "../../components/use-thumbnail";
import { createAppStore } from "../../state/store";
import { fakeApi } from "../../state/store.test-fakes";

/* A PDF's first page is pdf.js's work, which jsdom cannot do; the page is stood in for here and the
   module's own suite covers drawing it. */
vi.mock("../documents/card-preview", () => ({
  useCardPreview: (path: string | null) => (path && !path.includes("gone") ? { kind: "picture", url: `data:image/png;base64,${path}` } : null),
}));

const tool = (id: string, name: string, input: Record<string, unknown>, result: { content: string; isError: boolean } | null = { content: "ok", isError: false }, extra: Partial<ToolBlock> = {}): ToolBlock =>
  ({ kind: "tool", toolUseId: id, name, input, result, ts: 0, ...extra });
const read = (id: string, path: string) => tool(id, "Read", { file_path: path });
const steps = (blocks: ToolBlock[]) => blocks.map((b) => ({ key: b.toolUseId, block: b, enter: false, nested: [] }));
const pictures = () => [...document.querySelectorAll<HTMLButtonElement>(".tool-thumbs .fc-pic")].map((b) => b.getAttribute("aria-label"));
const opened: string[] = [];
const withThumbs = (node: ReactNode) => <ToolThumbOpen.Provider value={(p) => opened.push(p)}>{node}</ToolThumbOpen.Provider>;

beforeEach(() => {
  resetThumbnailCache();
  opened.length = 0;
  // Every line is on screen: jsdom lays nothing out, and the stand-in observer never answers.
  vi.stubGlobal("IntersectionObserver", class {
    fire: IntersectionObserverCallback;
    constructor(fire: IntersectionObserverCallback) { this.fire = fire; }
    observe(el: Element) { this.fire([{ isIntersecting: true, target: el } as unknown as IntersectionObserverEntry], this as unknown as IntersectionObserver); }
    disconnect() {}
    unobserve() {}
  });
  (window as unknown as { realm: unknown }).realm = {
    attachmentThumbnail: vi.fn(async (path: string, size?: string) => (path.includes("gone") ? null : `data:image/png;base64,${size}:${path}`)),
    files: { stat: vi.fn(async () => null) },
  };
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

describe("which reads show a thumbnail", () => {
  it("pictures, videos, PDFs and Office files, never code or text", () => {
    expect(thumbKindOf("/w/shot.png")).toBe("image");
    expect(thumbKindOf("/w/clip.mp4")).toBe("video");
    expect(thumbKindOf("/w/brief.PDF")).toBe("pdf");
    expect(thumbKindOf("/w/deck.key")).toBe("office");
    expect(thumbKindOf("/w/plan.docx")).toBe("office");
    for (const path of ["/w/index.ts", "/w/README.md", "/w/notes.txt", "/w/package.json", "/w/song.mp3"]) expect(thumbKindOf(path)).toBeNull();
  });

  it("by every agent's read tool, and no other tool", () => {
    expect(toolThumb(read("a", "/w/shot.png"))).toEqual({ path: "/w/shot.png", kind: "image" });
    expect(toolThumb(tool("b", "read_file", { path: "/w/brief.pdf" }))).toEqual({ path: "/w/brief.pdf", kind: "pdf" });
    expect(toolThumb(tool("c", "view_image", { path: "/w/frame.jpg" }))).toEqual({ path: "/w/frame.jpg", kind: "image" });
    // An ACP agent's read names its file in the call's locations.
    expect(toolThumb(tool("d", "Read shot.png", {}, undefined, { toolKind: "read", paths: ["/w/shot.png"] }))).toEqual({ path: "/w/shot.png", kind: "image" });
    expect(toolThumb(tool("e", "Write", { file_path: "/w/out.png" }))).toBeNull();
    expect(toolThumb(tool("f", "Bash", { command: "open /w/shot.png", file_path: "/w/shot.png" }))).toBeNull();
    expect(toolThumb(read("g", "/w/index.ts"))).toBeNull();
  });

  it("only once a read has succeeded, and only for a path this Mac can find", () => {
    expect(toolThumb(tool("a", "Read", { file_path: "/w/shot.png" }, { content: "File does not exist.", isError: true }))).toBeNull();
    expect(toolThumb(tool("b", "Read", { file_path: "/w/shot.png" }, null))).toBeNull();
    expect(toolThumb(read("c", "shots/shot.png"))).toBeNull();
  });

  it("a run lists its files in the order they were read, a repeated one once", () => {
    const run = [read("a", "/w/b.png"), read("b", "/w/a.png"), read("c", "/w/b.png"), read("d", "/w/x.ts"), read("e", "/w/r.pdf")];
    expect(runThumbs(run).map((t) => t.path)).toEqual(["/w/b.png", "/w/a.png", "/w/r.pdf"]);
    expect(viewedOf(run)).toEqual({ images: 2, videos: 0, calls: 3 });
  });
});

describe("a call's thumbnail", () => {
  it("shows under its row, and opens and names its file", async () => {
    render(withThumbs(<ToolCard block={read("a", "/w/shot.png")} sessionStatus="idle" />));
    await waitFor(() => expect(pictures()).toEqual(["shot.png"]));
    const pic = screen.getByRole("button", { name: "shot.png" });
    expect(pic.title).toBe("shot.png");
    fireEvent.click(pic);
    expect(opened).toEqual(["/w/shot.png"]);
    expect(window.realm!.attachmentThumbnail).toHaveBeenCalledWith("/w/shot.png", "shelf");
  });

  it("gives way to the large picture while the card is open, and comes back when it closes", async () => {
    render(withThumbs(<ToolCard block={read("a", "/w/shot.png")} sessionStatus="idle" />));
    await waitFor(() => expect(pictures()).toHaveLength(1));
    fireEvent.click(screen.getByRole("button", { name: "Read tool call" }));
    expect(document.querySelector(".tool-thumbs")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Read tool call" }));
    await waitFor(() => expect(pictures()).toHaveLength(1));
  });

  it("draws a PDF's first page", async () => {
    render(withThumbs(<ToolCard block={read("a", "/w/brief.pdf")} sessionStatus="idle" />));
    await waitFor(() => expect(pictures()).toEqual(["brief.pdf"]));
  });

  it("a failed read shows nothing at all", () => {
    render(withThumbs(<ToolCard block={tool("a", "Read", { file_path: "/w/shot.png" }, { content: "File does not exist.", isError: true })} sessionStatus="idle" />));
    expect(document.querySelector(".tool-thumbs")).toBeNull();
  });

  it("a file with no picture takes no room: no frame and no gap", async () => {
    render(withThumbs(<ToolCard block={read("a", "/w/gone.png")} sessionStatus="idle" />));
    await waitFor(() => expect(window.realm!.attachmentThumbnail).toHaveBeenCalled());
    const strip = document.querySelector<HTMLElement>(".tool-thumbs")!;
    expect(strip.hidden).toBe(true);
    expect(strip.querySelector(".fc-pic")).toBeNull();
  });

  it("asks for nothing until its row has been near the view", async () => {
    vi.stubGlobal("IntersectionObserver", class { observe() {} disconnect() {} unobserve() {} });
    render(withThumbs(<ToolCard block={read("a", "/w/shot.png")} sessionStatus="idle" />));
    await new Promise((r) => setTimeout(r, 0));
    expect(window.realm!.attachmentThumbnail).not.toHaveBeenCalled();
    expect(document.querySelector<HTMLElement>(".tool-thumbs")!.hidden).toBe(true);
  });
});

describe("a folded run's thumbnails", () => {
  const run = [
    read("a", "/w/one.png"), read("b", "/w/two.png"), read("c", "/w/one.png"),
    read("d", "/w/a.ts"), read("e", "/w/b.ts"), read("f", "/w/brief.pdf"),
    tool("g", "Bash", { command: "ls" }), tool("h", "Bash", { command: "pwd" }),
  ];

  it("counts its pictures as their own part, and its PDF still as a file read", () => {
    render(withThumbs(<ToolGroup steps={steps(run)} sessionStatus="idle" />));
    expect(screen.getByRole("button", { name: "8 tool calls" })).toHaveTextContent("Viewed 2 images, read 3 files, ran 2 commands");
  });

  it("says one picture in the singular", () => {
    render(withThumbs(<ToolGroup steps={steps([read("a", "/w/one.png"), read("b", "/w/a.ts"), tool("c", "Bash", { command: "ls" })])} sessionStatus="idle" />));
    expect(screen.getByRole("button", { name: "3 tool calls" })).toHaveTextContent("Viewed 1 image, read 1 file, ran 1 command");
  });

  it("wears the picture mark when pictures are all it read, and the ledger's mark otherwise", () => {
    const markOf = (blocks: ToolBlock[]) => {
      const { container } = render(withThumbs(<ToolGroup steps={steps(blocks)} sessionStatus="idle" />));
      return container.querySelector(".tool-ledger-mark")!.innerHTML;
    };
    const picture = render(<Icon name="image" />).container.querySelector("svg")!.innerHTML;
    const pair = [read("a", "/w/one.png"), read("b", "/w/two.png")];
    expect(markOf(pair)).toBe(picture);
    expect(markOf([...pair, read("c", "/w/a.ts")])).not.toBe(picture);
    expect(markOf([...pair, read("c", "/w/clip.mp4")])).not.toBe(picture);
  });

  it("closed, shows the whole run's in one strip under its line, in order and each once", async () => {
    render(withThumbs(<ToolGroup steps={steps(run)} sessionStatus="idle" />));
    await waitFor(() => expect(pictures()).toEqual(["one.png", "two.png", "brief.pdf"]));
    expect(document.querySelectorAll(".tool-thumbs")).toHaveLength(1);
    expect(document.querySelector(".tool-group > .tool-thumbs")).not.toBeNull();
  });

  it("opened, the strip goes and each call shows its own, never both", async () => {
    render(withThumbs(<ToolGroup steps={steps(run)} sessionStatus="idle" />));
    await waitFor(() => expect(pictures()).toHaveLength(3));
    fireEvent.click(screen.getByRole("button", { name: "8 tool calls" }));
    expect(document.querySelector(".tool-group > .tool-thumbs")).toBeNull();
    await waitFor(() => expect(pictures()).toEqual(["one.png", "two.png", "one.png", "brief.pdf"]));
    expect([...document.querySelectorAll(".tool-thumbs")].every((s) => s.parentElement?.classList.contains("tool-card"))).toBe(true);
  });

  it("keeps the run's summary and thumbnails under its thought while folded", async () => {
    const { container } = render(withThumbs(<ThoughtBlock text="Check the artwork." steps={steps(run)} sessionStatus="idle" />));
    expect(container.querySelector(".thought-sub-run")).toHaveTextContent("Viewed 2 images, read 3 files, ran 2 commands");
    await waitFor(() => expect(pictures()).toEqual(["one.png", "two.png", "brief.pdf"]));
    expect(container.querySelector(".thought > .tool-thumbs")).not.toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Show 8 tool calls" }));
    expect(container.querySelector(".thought > .tool-thumbs")).toBeNull();
    await waitFor(() => expect(pictures()).toEqual(["one.png", "two.png", "one.png", "brief.pdf"]));
  });
});

describe("the switch", () => {
  const run = [read("a", "/w/one.png"), read("b", "/w/a.ts"), tool("c", "Bash", { command: "ls" })];

  it("off is today's plain ledger, word for word and element for element", () => {
    const plain = render(<ToolGroup steps={steps(run)} sessionStatus="idle" />).container.innerHTML;
    cleanup();
    const off = render(<ToolThumbOpen.Provider value={null}><ToolGroup steps={steps(run)} sessionStatus="idle" /></ToolThumbOpen.Provider>).container.innerHTML;
    expect(off).toBe(plain);
    expect(screen.getByRole("button", { name: "3 tool calls" })).toHaveTextContent("Read 2 files, ran 1 command");
    expect(document.querySelector(".tool-thumbs")).toBeNull();
  });

  it("is on until a home stores it off", async () => {
    expect(toolThumbnails(undefined)).toBe(true);
    expect(toolThumbnails("bogus")).toBe(true);
    const fresh = createAppStore(fakeApi({}));
    await fresh.getState().boot();
    expect(fresh.getState().toolThumbnails).toBe(true);
    const api = fakeApi({ settings: { [TOOL_THUMBNAILS_KEY]: false } });
    const store = createAppStore(api);
    await store.getState().boot();
    expect(store.getState().toolThumbnails).toBe(false);
    await store.getState().setToolThumbnails(true);
    expect(api.calls).toContain(`setSetting:${TOOL_THUMBNAILS_KEY}=true`);
  });
});
