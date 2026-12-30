import { afterEach, describe, expect, it } from "vitest";
import type { DesignFrame } from "@realm/contracts";
import { chooseFrame, frameRef, framesKey, framesOf, linkFrame, linkOnlyFrame, resetFrames, unlinkFrame } from "./design-frames";

afterEach(resetFrames);

const frame = (nodeId: string, name: string): DesignFrame => ({ link: `https://www.figma.com/design/abc/Fieldnote?node-id=${nodeId.replace(":", "-")}`, name, file: "Fieldnote", nodeId,
  image: { path: `/home/tmp/attachments/${nodeId}.png`, mime: "image/png" }, thumbnail: "data:image/png;base64,AAAA", context: "<section />" });

describe("a page's linked frames", () => {
  const page = framesKey("session-1", "http://localhost:3000/");

  it("are kept per page URL in the session, the one linked last current", () => {
    linkFrame(page, frame("12:408", "Hero / Desktop"));
    linkFrame(page, frame("14:22", "Pricing / Annual"));
    expect(framesOf(page).frames.map((f) => f.name)).toEqual(["Hero / Desktop", "Pricing / Annual"]);
    expect(framesOf(page).current).toBe("node:14:22");
    expect(framesOf(framesKey("session-1", "http://localhost:3000/pricing")).frames).toEqual([]);
    expect(framesOf(framesKey("session-2", "http://localhost:3000/")).frames).toEqual([]);
  });

  it("one is current at a time; the same node linked again replaces its row", () => {
    linkFrame(page, frame("12:408", "Hero / Desktop"));
    linkFrame(page, frame("14:22", "Pricing / Annual"));
    chooseFrame(page, "node:12:408");
    expect(framesOf(page).current).toBe("node:12:408");
    linkFrame(page, frame("14:22", "Pricing / Annual v2"));
    expect(framesOf(page).frames.map((f) => f.name)).toEqual(["Hero / Desktop", "Pricing / Annual v2"]);
    expect(framesOf(page).current).toBe("node:14:22");
  });

  it("Remove takes a row off, and the current one hands its place to the frame linked last", () => {
    linkFrame(page, frame("12:408", "Hero / Desktop"));
    linkFrame(page, frame("14:22", "Pricing / Annual"));
    unlinkFrame(page, "node:14:22");
    expect(framesOf(page)).toMatchObject({ frames: [{ name: "Hero / Desktop" }], current: "node:12:408" });
    unlinkFrame(page, "node:12:408");
    expect(framesOf(page)).toEqual({ frames: [], current: null });
  });

  it("a link Realm cannot read is a row named from the link, with no picture, that hands the agent the link", () => {
    const only = linkOnlyFrame("https://www.figma.com/design/abc/Fieldnote?node-id=12-408")!;
    expect(only).toMatchObject({ name: "Fieldnote · 12:408", nodeId: "12:408", image: null, thumbnail: null, context: null });
    expect(linkOnlyFrame("https://example.com")).toBeNull();
    // What an ask carries leaves the thumbnail behind.
    expect(frameRef(linkFrame(page, frame("12:408", "Hero / Desktop")))).not.toHaveProperty("thumbnail");
  });
});
