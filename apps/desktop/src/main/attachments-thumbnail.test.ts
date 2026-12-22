import { describe, expect, it, vi } from "vitest";

const resized: { width?: number; height?: number }[] = [];
vi.mock("electron", () => ({
  nativeImage: {
    createFromPath: () => ({
      isEmpty: () => false,
      getSize: () => ({ width: 1206, height: 2622 }),
      resize: (to: { width?: number; height?: number }) => { resized.push(to); return { toDataURL: () => "data:image/png;base64," }; },
    }),
  },
}));

const { coverResize, fileThumbnail } = await import("./attachments");

/** What `resize` makes of a source when it is given one side: the other keeps the aspect. */
const scaled = (src: { width: number; height: number }, to: { width?: number; height?: number }) =>
  to.width !== undefined ? { width: to.width, height: Math.round((src.height * to.width) / src.width) }
    : { width: Math.round((src.width * to.height!) / src.height), height: to.height! };

describe("fileThumbnail", () => {
  it("covers the shelf's square with a phone screenshot's short side, not its height", async () => {
    const phone = { width: 1206, height: 2622 };
    expect(await fileThumbnail(null, "/w/screen.png", 144)).toBe("data:image/png;base64,");
    const out = scaled(phone, resized.at(-1)!);
    expect(Math.min(out.width, out.height)).toBeGreaterThanOrEqual(144);
  });
  it("scales a landscape picture by its height", () => {
    expect(coverResize({ width: 1600, height: 600 }, 144)).toEqual({ height: 144 });
  });
});
