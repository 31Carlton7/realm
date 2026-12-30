import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { StoreContext, createAppStore } from "../state/store";
import { fakeApi } from "../state/store.test-fakes";
import { OPENING_LINE, OpeningSheet } from "./OpeningSheet";
import type { OpeningBridge } from "./types";

vi.mock("./opening-wall", () => ({ drawOpeningWall: async () => {} }));

let hand: (h: { skipped: boolean }) => void;
const api = () => ({
  drawn: vi.fn(), shown: vi.fn(), done: vi.fn(),
  onHanded: (cb: typeof hand) => { hand = cb; return () => {}; },
}) as unknown as OpeningBridge;

const mount = (bridge: OpeningBridge, replay: boolean, onClose = () => {}) => {
  const store = createAppStore(fakeApi());
  store.setState({ booted: true });
  const view = render(<StoreContext.Provider value={store}><OpeningSheet api={bridge} replay={replay} onClose={onClose} /></StoreContext.Provider>);
  return { ...view, store };
};

beforeEach(() => sessionStorage.clear());
afterEach(cleanup);

it("puts the keyboard on Get started, and shows its ring only once a key is pressed", async () => {
  const bridge = api(), onClose = vi.fn();
  const { container } = mount(bridge, false, onClose);
  const sheet = container.querySelector(".opening-sheet")!;
  await act(async () => hand({ skipped: true }));
  const start = screen.getByRole("button", { name: "Get started" });
  expect(document.activeElement).toBe(start);
  expect(sheet.hasAttribute("data-keys")).toBe(false);
  fireEvent.keyDown(start, { key: "Tab" });
  expect(sheet.hasAttribute("data-keys")).toBe(true);
  fireEvent.click(start);
  expect(bridge.done).toHaveBeenCalled();
  expect(onClose).toHaveBeenCalled();
});

it("draws a replay unseen until the layer hands over", async () => {
  const { container } = mount(api(), true);
  const sheet = container.querySelector(".opening-sheet")!;
  expect(sheet.hasAttribute("data-held")).toBe(true);
  await act(async () => hand({ skipped: false }));
  expect(sheet.hasAttribute("data-held")).toBe(false);
  expect(screen.getByText(OPENING_LINE)).toBeTruthy();
});

it("keeps the keyboard to itself, and hands it back to what had it", async () => {
  const under = document.body.appendChild(document.createElement("button"));
  under.focus();
  const { unmount } = mount(api(), false);
  await act(async () => hand({ skipped: true }));
  const start = screen.getByRole("button", { name: "Get started" });
  // fireEvent answers false once a handler has prevented the default, which is what moves the focus.
  expect(fireEvent.keyDown(start, { key: "Tab" })).toBe(false);
  expect(fireEvent.mouseDown(screen.getByText(OPENING_LINE))).toBe(false);
  expect(document.activeElement).toBe(start);
  unmount();
  expect(document.activeElement).toBe(under);
  under.remove();
});

it("holds a modal layer, so a browser page cannot paint over a replay", async () => {
  const { store, unmount } = mount(api(), true);
  expect(store.getState().modalLayers).toBe(1);
  unmount();
  expect(store.getState().modalLayers).toBe(0);
});
