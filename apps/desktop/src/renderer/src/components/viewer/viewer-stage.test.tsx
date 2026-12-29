import { readFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { StoreContext, createAppStore } from "../../state/store";
import { fakeApi } from "../../state/store.test-fakes";
import { ViewerStage } from "./ViewerStage";

beforeAll(async () => { await import("../../panes/documents/CodeEditor"); }, 60_000);
afterEach(() => { cleanup(); vi.unstubAllGlobals(); vi.restoreAllMocks(); });

const sales = readFileSync(join(__dirname, "..", "notebook", "fixtures", "sales.ipynb"), "utf8");

function stage(path: string, files: Record<string, string>, onBackdrop: () => void = () => {}, media?: { mime: string; kind: "video" | "audio" }) {
  const readText = vi.fn(async (p: string) => (p in files ? { ok: true, text: files[p]! } : { ok: false }));
  vi.stubGlobal("realm", {
    files: { readText, preview: vi.fn(async () => null), stat: vi.fn(async () => ({ path, size: 10, mtimeMs: 1 })) },
    media: { stat: vi.fn(async (c: readonly string[]) => c.map((p) => (media ? { path: p, size: 10, ...media } : null))), poster: vi.fn(async () => null) },
  });
  const store = createAppStore(fakeApi({}));
  const ui = render(
    <StoreContext.Provider value={store}>
      <ViewerStage file={{ path }} gone={false} version={1} onBackdrop={onBackdrop} />
    </StoreContext.Provider>,
  );
  return { ui, readText };
}

describe("the viewer's stage", () => {
  it("reads a notebook as a page of its cells", async () => {
    // THE MUTANT: the stage asks textViewFor first, and a notebook is Quick Look's picture of its JSON.
    const { ui, readText } = stage("/work/sales.ipynb", { "/work/sales.ipynb": sales });
    await waitFor(() => expect(ui.container.querySelector(".nb-stage .nb-page")).not.toBeNull());
    expect(readText).toHaveBeenCalledWith("/work/sales.ipynb");
    expect(ui.container.querySelector(".nb-kernel")!.textContent).toContain("Python 3 (ipykernel)");
    expect(ui.container.querySelector(".media-viewer-doc")).toBeNull();
  });

  it("still reads a Python file as highlighted source", async () => {
    const { ui } = stage("/work/clean.py", { "/work/clean.py": "import pandas as pd\n" });
    await waitFor(() => expect(ui.container.querySelector('.media-viewer-doc[data-view="code"] .cm-editor')).not.toBeNull(), { timeout: 4000 });
    expect(ui.container.querySelector(".nb-page")).toBeNull();
  });

  it("opens the code view of a notebook that is not JSON, from the status row", async () => {
    const { ui } = stage("/work/broken.ipynb", { "/work/broken.ipynb": '{"cells": [' });
    fireEvent.click(await screen.findByRole("button", { name: "Show source" }));
    await waitFor(() => expect(ui.container.querySelector('.media-viewer-doc[data-view="code"] .cm-editor')).not.toBeNull(), { timeout: 4000 });
    expect(ui.container.textContent).toContain('{"cells": [');
  });

  it.each([
    ["a video", "/work/clip.mp4", { mime: "video/mp4", kind: "video" as const }, "video"],
    ["a sound", "/work/tone.m4a", { mime: "audio/mp4", kind: "audio" as const }, "audio"],
  ])("closes on a click on the canvas round %s, not on the clip", async (_, path, media, tag) => {
    // THE MUTANT: the player div has no click handler, so the empty canvas inside it, which fills the stage, does nothing.
    vi.spyOn(HTMLMediaElement.prototype, "play").mockResolvedValue(undefined);
    const onBackdrop = vi.fn();
    const { ui } = stage(path, {}, onBackdrop, media);
    await waitFor(() => expect(ui.container.querySelector(".media-viewer-player")).not.toBeNull());
    fireEvent.click(ui.container.querySelector(`.media-viewer-player ${tag}`)!);
    expect(onBackdrop).not.toHaveBeenCalled();
    fireEvent.click(ui.container.querySelector(".media-viewer-player")!);
    expect(onBackdrop).toHaveBeenCalledTimes(1);
  });
});
