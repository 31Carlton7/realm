import { describe, expect, it, vi } from "vitest";

type Size = { width: number; height: number };

/** A stand-in for nativeImage that keeps the arithmetic: `crop` keeps the area, `resize` given one
 *  side keeps the aspect, and `toDataURL` records what would have been sent. */
let source: Size = { width: 0, height: 0 };
const sent: { size: Size; crops: { x: number; y: number; width: number; height: number }[]; resized: boolean }[] = [];
function picture(size: Size, crops: { x: number; y: number; width: number; height: number }[], resized: boolean): unknown {
  return {
    isEmpty: () => false,
    getSize: () => size,
    crop: (area: { x: number; y: number; width: number; height: number }) =>
      picture({ width: area.width, height: area.height }, [...crops, area], resized),
    resize: (to: { width?: number; height?: number }) => picture(to.width !== undefined
      ? { width: to.width, height: Math.round((size.height * to.width) / size.width) }
      : { width: Math.round((size.width * to.height!) / size.height), height: to.height! }, crops, true),
    toDataURL: () => { sent.push({ size, crops, resized }); return "data:image/png;base64,"; },
  };
}
vi.mock("electron", () => ({ nativeImage: { createFromPath: () => picture(source, [], false) } }));

const { fileThumbnail, thumbnailCut, thumbnailSize } = await import("./attachments");

/** What the renderer gets for a picture of `size` asked for at a named size. */
async function mint(size: Size, named: string) {
  source = size;
  const { px, crop } = thumbnailSize(named);
  expect(await fileThumbnail(null, "/w/screen.png", px, crop)).toBe("data:image/png;base64,");
  return sent.at(-1)!;
}

const NAMED = ["tile", "shelf", "card", "card-top"] as const;

describe("fileThumbnail", () => {
  it("covers the shelf's square with a phone screenshot's short side, not its height", async () => {
    const out = await mint({ width: 1206, height: 2622 }, "shelf");
    expect(Math.min(out.size.width, out.size.height)).toBeGreaterThanOrEqual(144);
  });

  it("cuts a full-page capture to 2:1 at every size, so its long side stays bounded", async () => {
    for (const named of NAMED) {
      const { px } = thumbnailSize(named);
      const out = await mint({ width: 1440, height: 20000 }, named);
      expect(out.size).toEqual({ width: px, height: px * 2 });
    }
  });

  it("cuts a full-page capture from its middle, or from its top for a top-anchored tile", async () => {
    expect((await mint({ width: 1440, height: 20000 }, "card")).crops).toEqual([{ x: 0, y: 8560, width: 1440, height: 2880 }]);
    expect((await mint({ width: 1440, height: 20000 }, "card-top")).crops).toEqual([{ x: 0, y: 0, width: 1440, height: 2880 }]);
  });

  it("never scales a small picture up", async () => {
    for (const named of NAMED) {
      const out = await mint({ width: 40, height: 80 }, named);
      expect(out).toEqual({ size: { width: 40, height: 80 }, crops: [], resized: false });
    }
  });

  it("scales a landscape or square picture by its height, uncut", () => {
    expect(thumbnailCut({ width: 1600, height: 900 }, 144, "centre")).toEqual({ area: null, resize: { height: 144 } });
    expect(thumbnailCut({ width: 800, height: 800 }, 400, "top")).toEqual({ area: null, resize: { height: 400 } });
  });

  it("cuts a panorama to 2:1 from its centre", () => {
    expect(thumbnailCut({ width: 3000, height: 500 }, 96, "centre")).toEqual({
      area: { x: 1000, y: 0, width: 1000, height: 500 },
      resize: { height: 96 },
    });
  });

  it("sends a panorama out 2:1 at its cell's short side", async () => {
    const out = await mint({ width: 3000, height: 500 }, "tile");
    expect(out.size).toEqual({ width: 256, height: 128 });
    expect(out.crops).toEqual([{ x: 1000, y: 0, width: 1000, height: 500 }]);
  });

  it("scales a picture by its short side only when that side is past the cell", async () => {
    expect(await mint({ width: 500, height: 300 }, "card")).toEqual({ size: { width: 500, height: 300 }, crops: [], resized: false });
    expect(await mint({ width: 500, height: 300 }, "tile")).toEqual({ size: { width: 213, height: 128 }, crops: [], resized: true });
  });

  it("keeps a preview whole and scales it by its height", async () => {
    source = { width: 1440, height: 20000 };
    await fileThumbnail(null, "/w/page.png", 1600);
    expect(sent.at(-1)).toEqual({ size: { width: 115, height: 1600 }, crops: [], resized: true });
  });
});

describe("thumbnailSize", () => {
  it("gives each named size its own pixels and crop", () => {
    expect(thumbnailSize("tile")).toEqual({ px: 128, crop: "centre" });
    expect(thumbnailSize(undefined)).toEqual({ px: 128, crop: "centre" });
    expect(thumbnailSize("shelf")).toEqual({ px: 144, crop: "centre" });
    expect(thumbnailSize("card")).toEqual({ px: 400, crop: "centre" });
    expect(thumbnailSize("card-top")).toEqual({ px: 400, crop: "top" });
  });
});
