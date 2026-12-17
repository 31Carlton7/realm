import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import type { MediaFile } from "@realm/contracts";
import { MediaStrip } from "../../panes/session/media/MediaView";
import { resetMediaCache } from "../../panes/session/media/use-media";
import { StoreContext, createAppStore } from "../../state/store";
import { fakeApi, item, session } from "../../state/store.test-fakes";
import type { MarkTool } from "../../state/viewer";
import { MediaViewer } from "./MediaViewer";
import { MediaSessionContext } from "./open";

/* The owner, 12-05: the middle button pans the picture at any zoom, over any tool, and the left button
   keeps doing what it did. jsdom lays nothing out, so the stage is given a size: an 800×600 canvas
   whose fit area is all of it, holding a 1600×1200 picture, which fits at 50% (800×600, nowhere to pan)
   and pans once zoomed in a step. */

const STAGE = { w: 800, h: 600 };
const PICTURE = { w: 1600, h: 1200 };

const media = (path: string): MediaFile => ({ path, kind: "image", size: 2048, mime: "image/png" });

function bridge() {
  vi.stubGlobal("realm", {
    media: { stat: vi.fn(async (c: readonly string[]) => c.map((p) => (p === "/work/hero.png" ? media(p) : null))), poster: vi.fn(async () => null), reveal: vi.fn(), open: vi.fn() },
    files: { stat: vi.fn(async (path: string) => ({ path, size: 2048, mtimeMs: 1 })), preview: vi.fn(async () => null), reveal: vi.fn(async () => true), fileManagerIcon: vi.fn(async () => null) },
    attachmentThumbnail: vi.fn(async () => null),
    openAttachment: vi.fn(async () => undefined),
  });
}

const sized = (el: HTMLElement) => el.classList.contains("media-viewer-canvas") || el.classList.contains("media-viewer-fit");
beforeEach(() => {
  resetMediaCache();
  bridge();
  Object.defineProperty(HTMLElement.prototype, "clientWidth", { configurable: true, get(this: HTMLElement) { return sized(this) ? STAGE.w : 0; } });
  Object.defineProperty(HTMLElement.prototype, "clientHeight", { configurable: true, get(this: HTMLElement) { return sized(this) ? STAGE.h : 0; } });
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  // jsdom's own getters are on Element; taking these off HTMLElement brings them back.
  delete (HTMLElement.prototype as { clientWidth?: number }).clientWidth;
  delete (HTMLElement.prototype as { clientHeight?: number }).clientHeight;
});

async function open() {
  const store = createAppStore(fakeApi({
    items: { s1: [item("i-lead", "s1", { kind: "session", refId: "lead", title: "Logo rework" })] },
    sessions: [session("lead", "s1", { title: "Logo rework", cwd: "/work" })],
  }));
  await store.getState().boot();
  render(
    <StoreContext.Provider value={store}>
      <MediaSessionContext.Provider value="lead"><MediaStrip files={[media("/work/hero.png")]} /></MediaSessionContext.Provider>
      <MediaViewer />
    </StoreContext.Provider>,
  );
  fireEvent.click(await screen.findByRole("button", { name: "Open hero.png larger" }));
  await waitFor(() => expect(img()).not.toBeNull());
  Object.defineProperty(img(), "naturalWidth", { value: PICTURE.w, configurable: true });
  Object.defineProperty(img(), "naturalHeight", { value: PICTURE.h, configurable: true });
  fireEvent.load(img()!);
  return store;
}

const viewer = () => screen.getByRole("dialog");
const img = () => screen.queryByRole("dialog")?.querySelector<HTMLImageElement>("img.media-viewer-img") ?? null;
const canvas = () => viewer().querySelector<HTMLElement>(".media-viewer-canvas")!;
const frame = () => viewer().querySelector<HTMLElement>(".media-viewer-frame")!;
const zoomBar = () => within(screen.getByRole("group", { name: "Zoom" }));
/** Where the picture's top left is, from the frame's translate. */
const at = () => {
  const m = /translate\((-?[\d.]+)px, (-?[\d.]+)px\)/.exec(frame().style.transform);
  return m ? { x: Number(m[1]), y: Number(m[2]) } : null;
};

/** jsdom implements no PointerEvent; a MouseEvent under its name carries the fields React reads. */
const pointer = (target: Element, type: string, button: number, x: number, y: number) =>
  fireEvent(target, new MouseEvent(type, { bubbles: true, cancelable: true, button, clientX: x, clientY: y }));
function dragWith(button: number, from: [number, number], by: [number, number], target = frame()) {
  pointer(target, "pointerdown", button, ...from);
  pointer(target, "pointermove", button, from[0] + by[0] / 2, from[1] + by[1] / 2);
  pointer(target, "pointermove", button, from[0] + by[0], from[1] + by[1]);
  pointer(target, "pointerup", button, from[0] + by[0], from[1] + by[1]);
  if (button === 0) fireEvent.click(target, { button: 0, clientX: from[0] + by[0], clientY: from[1] + by[1] });
}

function takeTool(tool: MarkTool | null) {
  if (!tool) return;
  fireEvent.click(zoomBar().getByRole("button", { name: "Mark up" }));
  const label = { pen: "Pen", highlighter: "Highlighter", arrow: "Arrow", box: "Box", text: "Text" }[tool];
  fireEvent.click(within(screen.getByRole("group", { name: "Markup" })).getByRole("button", { name: label }));
}

const TOOLS: (MarkTool | null)[] = [null, "pen", "highlighter", "arrow", "box", "text"];

describe("the middle button pans the picture", () => {
  for (const tool of TOOLS) {
    for (const zoomed of [false, true]) {
      it(`${zoomed ? "zoomed in" : "at fit"}, with ${tool ?? "no tool"} out`, async () => {
        const store = await open();
        if (zoomed) fireEvent.click(zoomBar().getByRole("button", { name: "Zoom in" }));
        expect(zoomBar().getByRole("button", { name: zoomed ? "67%" : "50%" })).toBeInTheDocument();
        takeTool(tool);
        const before = at()!;
        dragWith(1, [400, 300], [60, 40]);
        // THE MUTANT: `if (!pans && !d.middle) return` back to `if (!pans) return` leaves the fit cases still.
        expect(at()).toEqual({ x: before.x + 60, y: before.y + 40 });
        // Nothing drawn and no text field opened: the press was the hand's, not the tool's.
        expect(store.getState().viewer?.marking?.marks ?? []).toEqual([]);
        expect(within(viewer()).queryByRole("textbox", { name: "Text on the picture" })).toBeNull();
        // And the viewer is still open: a middle drag is never a click on the ground.
        expect(screen.queryByRole("dialog")).not.toBeNull();
      });
    }
  }

  it("wears the closed hand while it pans, over a tool's crosshair, and lets go of it on release", async () => {
    await open();
    takeTool("pen");
    expect(canvas()).toHaveAttribute("data-drawing");
    pointer(frame(), "pointerdown", 1, 400, 300);
    expect(canvas()).toHaveAttribute("data-panning");
    expect(canvas()).not.toHaveAttribute("data-drawing");
    pointer(frame(), "pointerup", 1, 400, 300);
    // THE MUTANT: dropping setPanning(false) from endMiddle leaves the hand on after the drag.
    expect(canvas()).not.toHaveAttribute("data-panning");
    expect(canvas()).toHaveAttribute("data-drawing");
  });

  it("holds the pointer at fit, lets go when the capture is lost, and a move after that pans nothing", async () => {
    await open();
    const capture = vi.fn();
    canvas().setPointerCapture = capture;
    pointer(frame(), "pointerdown", 1, 400, 300);
    // THE MUTANT: capturing only `if (pans)` loses the drag at fit the moment the pointer leaves the canvas.
    expect(capture).toHaveBeenCalledTimes(1);
    pointer(frame(), "pointermove", 1, 420, 310);
    const held = at();
    fireEvent(canvas(), new MouseEvent("lostpointercapture", { bubbles: true }));
    expect(canvas()).not.toHaveAttribute("data-panning");
    pointer(frame(), "pointermove", 1, 500, 400);
    expect(at()).toEqual(held);
  });

  it("refuses the middle button's own mouse default, so Chromium's autoscroll never starts", async () => {
    await open();
    const down = new MouseEvent("mousedown", { bubbles: true, cancelable: true, button: 1 });
    canvas().dispatchEvent(down);
    expect(down.defaultPrevented).toBe(true);
    const aux = new MouseEvent("auxclick", { bubbles: true, cancelable: true, button: 1 });
    canvas().dispatchEvent(aux);
    expect(aux.defaultPrevented).toBe(true);
    // The left button's press keeps its default with no tool out, so focus and selection behave.
    const left = new MouseEvent("mousedown", { bubbles: true, cancelable: true, button: 0 });
    canvas().dispatchEvent(left);
    expect(left.defaultPrevented).toBe(false);
  });
});

describe("the left button keeps its old behaviour", () => {
  for (const tool of ["pen", "highlighter", "arrow", "box"] as const) {
    it(`a left drag with the ${tool} draws and does not pan, zoomed in`, async () => {
      const store = await open();
      fireEvent.click(zoomBar().getByRole("button", { name: "Zoom in" }));
      takeTool(tool);
      const before = at();
      dragWith(0, [400, 300], [60, 40]);
      expect(store.getState().viewer!.marking!.marks.map((m) => m.tool)).toEqual([tool]);
      expect(at()).toEqual(before);
    });
  }

  it("a left press with the text tool opens the text field and does not pan", async () => {
    await open();
    takeTool("text");
    const before = at();
    pointer(frame(), "pointerdown", 0, 400, 300);
    expect(within(viewer()).getByRole("textbox", { name: "Text on the picture" })).toBeInTheDocument();
    expect(at()).toEqual(before);
  });

  it("a left drag with no tool still sits still at fit and pans once zoomed", async () => {
    await open();
    const fit = at();
    dragWith(0, [400, 300], [60, 40], canvas());
    expect(at()).toEqual(fit);
    fireEvent.click(zoomBar().getByRole("button", { name: "Zoom in" }));
    const zoomed = at()!;
    dragWith(0, [400, 300], [60, 40], canvas());
    expect(at()).toEqual({ x: zoomed.x + 60, y: zoomed.y + 40 });
  });
});

/* #1132: a pinch re-laid the picture out at every wheel event, and each new size is a new raster of
   the whole picture — for a big one, a fresh decode of it, half a second with the window stopped.
   Through a pinch the picture keeps the size it had and the frame scales it; it is laid out at the
   new size once the wheel has been still a moment. */
describe("a pinch scales the picture it has, and lays it out once the pinch is over", () => {
  const pinch = (deltaY: number) => fireEvent.wheel(canvas(), { deltaY, ctrlKey: true, clientX: 400, clientY: 300 });
  const scaleOf = () => Number(/scale\(([\d.]+)/.exec(frame().style.transform)?.[1] ?? 1);

  it("holds the picture's size through the pinch, and lays it out at the new scale when the wheel is still", async () => {
    await open();
    expect(img()!.style.width).toBe("800px");
    for (let i = 0; i < 3; i++) pinch(-10);
    // THE MUTANT: laying the picture out per wheel event, as before, makes its width 1080px here.
    expect(img()!.style.width).toBe("800px");
    // The frame scales the held picture to the size the zoom came to: 1080 of the 800 it is laid out at.
    expect(scaleOf()).toBeCloseTo(1080 / 800, 4);
    expect(zoomBar().getByRole("button", { name: /%$/ })).toHaveTextContent("67%");
    await waitFor(() => expect(img()!.style.width).toBe("1080px"));
    expect(scaleOf()).toBe(1);
  });

  it("a button's zoom lays the picture out at once", async () => {
    await open();
    fireEvent.click(zoomBar().getByRole("button", { name: "Zoom in" }));
    expect(img()!.style.width).toBe(`${Math.round(PICTURE.w * 0.67)}px`);
    expect(scaleOf()).toBe(1);
  });
});
