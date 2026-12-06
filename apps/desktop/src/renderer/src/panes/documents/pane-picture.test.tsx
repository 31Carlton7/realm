import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import type { Environment, MediaFile } from "@realm/contracts";

vi.mock("../../rpc/client", () => ({ rpc: () => ({ on: () => () => {} }) }));

import { DocumentsPane } from "./DocumentsPane";
import { resetMediaCache } from "../session/media/use-media";
import { StoreContext, createAppStore } from "../../state/store";
import { fakeApi, item } from "../../state/store.test-fakes";

/* The owner, 12-05: a picture opened in the right pane gets the viewer a picture opened from the
   Library gets — the dotted canvas, the zoom, the pan and the tools — read-only or not. jsdom lays
   nothing out, so the stage is given a size: an 800×600 canvas holding a 1600×1200 picture, which fits
   at 50%. */

const ROOT = "/Users/ada/work/yooo";
const ENV: Environment = { id: "env-s1", spaceId: "s1", path: ROOT, branch: "main", kind: "primary", portBlockStart: null, createdAt: 0, updatedAt: 0 };
const paneItem = item("i1", "s1", { kind: "documents", title: "Documents", refId: "docs1" });
const OUTSIDE = "/Users/ada/Desktop/elsewhere/hero.png";
const STAGE = { w: 800, h: 600 };
const PICTURE = { w: 1600, h: 1200 };

const media = (path: string): MediaFile => ({ path, kind: "image", size: 2048, mime: "image/png" });
const sized = (el: HTMLElement) => el.classList.contains("media-viewer-canvas") || el.classList.contains("media-viewer-fit");

beforeEach(() => {
  resetMediaCache();
  vi.stubGlobal("realm", {
    media: { stat: vi.fn(async (c: readonly string[]) => c.map((p) => (p.endsWith(".png") ? media(p) : null))), poster: vi.fn(async () => null), reveal: vi.fn(), open: vi.fn() },
    files: { stat: vi.fn(async (path: string) => ({ path, size: 2048, mtimeMs: 1 })), preview: vi.fn(async () => null), reveal: vi.fn(async () => true), fileManagerIcon: vi.fn(async () => null) },
  });
  Object.defineProperty(HTMLElement.prototype, "clientWidth", { configurable: true, get(this: HTMLElement) { return sized(this) ? STAGE.w : 0; } });
  Object.defineProperty(HTMLElement.prototype, "clientHeight", { configurable: true, get(this: HTMLElement) { return sized(this) ? STAGE.h : 0; } });
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  delete (HTMLElement.prototype as { clientWidth?: number }).clientWidth;
  delete (HTMLElement.prototype as { clientHeight?: number }).clientHeight;
});

async function mount(path: string) {
  const store = createAppStore(fakeApi({
    environments: { s1: [ENV] },
    documentWorkspaces: { docs1: { id: "docs1", spaceId: "s1", environmentId: ENV.id, openPaths: [path], activePath: path, createdAt: 0, updatedAt: 0 } },
    documentFiles: { docs1: { [path]: "" } },
  }));
  await store.getState().boot();
  render(<StoreContext.Provider value={store}><DocumentsPane item={paneItem} visible /></StoreContext.Provider>);
  const img = await waitFor(() => { const el = document.querySelector<HTMLImageElement>("img.media-viewer-img"); if (!el) throw new Error("no picture"); return el; });
  Object.defineProperty(img, "naturalWidth", { value: PICTURE.w, configurable: true });
  Object.defineProperty(img, "naturalHeight", { value: PICTURE.h, configurable: true });
  fireEvent.load(img);
  return { store, img };
}

const canvas = () => document.querySelector<HTMLElement>(".documents-editor .media-viewer-canvas")!;
const frame = () => document.querySelector<HTMLElement>(".media-viewer-frame")!;
const zoomBar = () => within(screen.getByRole("group", { name: "Zoom" }));
const at = () => {
  const m = /translate\((-?[\d.]+)px, (-?[\d.]+)px\)/.exec(frame().style.transform);
  return m ? { x: Number(m[1]), y: Number(m[2]) } : null;
};
const pointer = (target: Element, type: string, button: number, x: number, y: number) =>
  fireEvent(target, new MouseEvent(type, { bubbles: true, cancelable: true, button, clientX: x, clientY: y }));

describe("a picture in the documents pane", () => {
  for (const [where, path] of [["inside the space", "shots/hero.png"], ["outside it, read-only", OUTSIDE]] as const) {
    it(`is the viewer's stage, ${where}: the canvas, the zoom and the tools, never Quick Look's picture`, async () => {
      // THE MUTANT: the picture branch taken out of the pane's editor sends it back to QuickLookView.
      const { img } = await mount(path);
      expect(img.src).toContain("hero.png");
      expect(canvas()).not.toBeNull();
      expect(document.querySelector(".ql-view")).toBeNull();
      expect(zoomBar().getByRole("button", { name: "50%" })).toBeInTheDocument();
      expect(zoomBar().getByRole("button", { name: "Mark up" })).toBeInTheDocument();
      fireEvent.click(zoomBar().getByRole("button", { name: "Zoom in" }));
      expect(zoomBar().getByRole("button", { name: "67%" })).toBeInTheDocument();
    });
  }

  it("pans with the middle button at fit, as the window viewer does", async () => {
    await mount("shots/hero.png");
    const before = at()!;
    pointer(frame(), "pointerdown", 1, 400, 300);
    pointer(frame(), "pointermove", 1, 460, 340);
    pointer(frame(), "pointerup", 1, 460, 340);
    expect(at()).toEqual({ x: before.x + 60, y: before.y + 40 });
  });

  it("keeps its marks itself, with no window viewer open to keep them", async () => {
    // THE MUTANT: marks read from and written to the store's viewer alone — with no viewer open the
    // write is dropped, and the pen draws nothing.
    const { store } = await mount("shots/hero.png");
    expect(store.getState().viewer).toBeNull();
    fireEvent.click(zoomBar().getByRole("button", { name: "Mark up" }));
    const markup = within(screen.getByRole("group", { name: "Markup" }));
    expect(markup.getByRole("button", { name: "Undo" })).toBeDisabled();
    pointer(frame(), "pointerdown", 0, 100, 100);
    pointer(frame(), "pointermove", 0, 140, 130);
    pointer(frame(), "pointerup", 0, 140, 130);
    expect(document.querySelectorAll(".media-viewer-marks polyline")).toHaveLength(1);
    expect(markup.getByRole("button", { name: "Undo" })).toBeEnabled();
    expect(store.getState().viewer).toBeNull();
  });

  it("answers its keys only while the keyboard is in it, so a key elsewhere in the window stays that control's", async () => {
    // THE MUTANT: the pane's guard on the window listener dropped — "+" typed with a button focused
    // anywhere zooms the picture, and Space is swallowed from every button in the window.
    await mount("shots/hero.png");
    fireEvent.keyDown(document.body, { key: "+" });
    expect(zoomBar().getByRole("button", { name: "50%" })).toBeInTheDocument();
    const space = new KeyboardEvent("keydown", { key: " ", bubbles: true, cancelable: true });
    document.body.dispatchEvent(space);
    expect(space.defaultPrevented).toBe(false);
    canvas().focus();
    fireEvent.keyDown(canvas(), { key: "+" });
    expect(zoomBar().getByRole("button", { name: "67%" })).toBeInTheDocument();
  });
});
