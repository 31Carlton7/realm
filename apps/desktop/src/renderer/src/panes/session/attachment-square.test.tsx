import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render } from "@testing-library/react";
import { AttachmentTile, middleClip } from "./AttachmentTile";
import { resetMediaCache } from "./media/use-media";
import { resetThumbnailCache } from "../../components/use-thumbnail";
import { squirclePath } from "../machine/squircle-path";

let thumbnail: ReturnType<typeof vi.fn>;
beforeEach(() => {
  resetMediaCache();
  resetThumbnailCache();
  thumbnail = vi.fn(async () => null);
  vi.stubGlobal("realm", { attachmentThumbnail: thumbnail, media: { stat: vi.fn(async (c: readonly string[]) => c.map(() => null)) } });
});
afterEach(() => { vi.unstubAllGlobals(); });

const square = (path: string, mime: string, props: Partial<Parameters<typeof AttachmentTile>[0]> = {}) =>
  render(<AttachmentTile path={path} mime={mime} onRemove={() => {}} {...props} />).container.querySelector(".attach-tile")!;

describe("the attachment square", () => {
  it("is the same square for every kind of file: a picture, a PDF, code, a sheet and a folder", () => {
    for (const [path, mime] of [["/w/shot.png", "image/png"], ["/w/report.pdf", "application/pdf"], ["/w/server.ts", "text/plain"],
      ["/w/sales.csv", "text/csv"], ["/w/assets", "inode/directory"]] as const) {
      const tile = square(path, mime);
      // One shape: no layout of its own, and the face is the well every kind shares.
      expect(tile.hasAttribute("data-layout"), path).toBe(false);
      expect(tile.querySelector(":scope > .attach-open > .attach-art"), path).not.toBeNull();
    }
  });

  it("cuts its corner to the square's own size, not to the smaller one it arrives at", () => {
    vi.spyOn(HTMLElement.prototype, "offsetWidth", "get").mockReturnValue(64);
    vi.spyOn(HTMLElement.prototype, "offsetHeight", "get").mockReturnValue(64);
    vi.spyOn(Element.prototype, "getBoundingClientRect").mockReturnValue({ width: 51.2, height: 51.2 } as DOMRect);
    try {
      const art = square("/w/server.ts", "text/plain").querySelector<HTMLElement>(".attach-art")!;
      expect(art.style.getPropertyValue("--attach-clip")).toBe(`path("${squirclePath(64, 64, 0)}")`);
    } finally {
      vi.restoreAllMocks();
    }
  });

  it("draws code as its mark with its name under it, cut in the middle so the extension shows", () => {
    const tile = square("/w/src/server-configuration-loader.ts", "text/plain");
    expect(tile.querySelector(".attach-face .file-mark")!.getAttribute("data-mark")).toBe("typescript");
    const name = tile.querySelector(".attach-face .attach-name")!.textContent!;
    expect(name).toBe("server-co…oader.ts");
    expect(thumbnail).not.toHaveBeenCalled();
  });

  it("breaks a name after a hyphen, an underscore or a dot before it breaks between letters", () => {
    const tile = square("/w/sales-q4_v2.ts", "text/plain");
    const name = tile.querySelector(".attach-name")!;
    expect(name.textContent).toBe("sales-q4_v2.ts");
    expect(name.innerHTML).toBe("sales-<wbr>q4_<wbr>v2.<wbr>ts");
  });

  it("draws a folder as a folder, with its name", () => {
    const tile = square("/w/assets", "inode/directory");
    expect(tile.querySelector(".file-mark")!.getAttribute("data-mark")).toBe("folder");
    expect(tile.querySelector(".attach-name")!.textContent).toBe("assets");
    // It cannot open, so the square itself carries the name the hidden label does not.
    expect(tile.querySelector('.attach-open[role="img"]')!.getAttribute("aria-label")).toBe("assets");
    expect(thumbnail).not.toHaveBeenCalled();
  });

  it("fills with the picture once it comes, with no name and no type label over it", async () => {
    thumbnail.mockResolvedValue("data:image/png;base64,AA==");
    const tile = square("/w/shot.png", "image/png");
    await vi.waitFor(() => expect(tile.querySelector(".attach-thumb")).not.toBeNull());
    expect(tile.querySelector(".attach-name")).toBeNull();
    expect(tile.querySelector(".attach-ext")).toBeNull();
    expect(tile.querySelector(".attach-play")).toBeNull();
  });

  it("labels a PDF's first page with its type", async () => {
    thumbnail.mockResolvedValue("data:image/png;base64,AA==");
    const tile = square("/w/report.pdf", "application/pdf");
    await vi.waitFor(() => expect(tile.querySelector(".attach-thumb")).not.toBeNull());
    expect(tile.querySelector(".attach-ext")!.textContent).toBe("pdf");
  });

  it("marks a video as one that plays", async () => {
    thumbnail.mockResolvedValue("data:image/png;base64,AA==");
    const tile = square("/w/clip.mp4", "video/mp4");
    await vi.waitFor(() => expect(tile.querySelector(".attach-play")).not.toBeNull());
  });

  it("asks for no picture while it waits behind +N", async () => {
    square("/w/shot.png", "image/png", { preview: false });
    await new Promise((r) => setTimeout(r, 5));
    expect(thumbnail).not.toHaveBeenCalled();
  });

  it("names the file and its fate in the tooltip", () => {
    const tile = square("/w/shot.png", "image/png", { name: "shot.png", detail: "1 B · Claude reads it" });
    expect(tile.querySelector(".attach-open")!.getAttribute("title")).toBe("shot.png — 1 B · Claude reads it");
    expect(tile.querySelector(".attach-open")!.getAttribute("aria-description")).toBe("1 B · Claude reads it");
  });

  it("Remove is its own button beside the open control, reached by the keyboard", () => {
    const onRemove = vi.fn();
    const tile = square("/w/a.md", "text/markdown", { name: "a.md", onRemove });
    const remove = tile.querySelector<HTMLButtonElement>(".attach-remove")!;
    expect(remove.tagName).toBe("BUTTON");
    expect(remove.parentElement).toBe(tile);
    expect(remove.tabIndex).toBe(0);
    remove.focus();
    expect(document.activeElement).toBe(remove);
    fireEvent.click(remove);
    expect(onRemove).toHaveBeenCalledTimes(1);
  });
});

describe("middleClip", () => {
  it("leaves a name that fits alone", () => expect(middleClip("notes.md", 18)).toBe("notes.md"));
  it("keeps the extension of a long name", () => {
    const cut = middleClip("Screenshot 2026-12-21 at 14.31.07.png", 18);
    expect(cut).toHaveLength(18);
    expect(cut.endsWith(".png")).toBe(true);
    expect(cut).toContain("…");
  });
  it("is never longer than the name it was given, even for an extension longer than the cut", () => {
    const cut = middleClip("a.abcdefghijklmnopqrstuvwxyz", 18);
    expect(cut).toHaveLength(18);
    expect(cut).toContain("…");
  });
  it("keeps a long extension whole", () => expect(middleClip("a-very-long-name-of-a-file.typescript", 18).endsWith(".typescript")).toBe(true));
});
