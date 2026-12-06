import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { chatInks } from "./HeroBackdrop";

// jsdom draws no canvas, so every ink reads as black; what is counted here is which inks are held.
beforeEach(() => { vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue(null); });
afterEach(() => { document.body.innerHTML = ""; vi.restoreAllMocks(); });

it("holds the picture under Terminal view's quiet ink as well as its links, and Chat view's under its links alone", () => {
  // Terminal view prints whole lines in the quiet ink, and a star the hush did not hold for it read as
  // part of them. THE MUTANTS: the quiet ink left out in Terminal view, or held in Chat view too, which
  // would take a picture behind Chat view almost to the ground for its timestamps.
  const pane = document.body.appendChild(document.createElement("div"));
  expect(chatInks(pane).links).toHaveLength(1);
  pane.dataset.view = "terminal";
  expect(chatInks(pane).links).toHaveLength(2);
  expect(chatInks(pane).inks).toHaveLength(2);
});
