import { afterEach, expect, it, vi } from "vitest";
import { act, cleanup, render } from "@testing-library/react";
import { ThemeBridge } from "./App";
import { TerminalHub, setTerminalHubForTests, type HubTransport, type TerminalLike } from "./panes/terminal-hub";
import { StoreContext, createAppStore } from "./state/store";
import { fakeApi } from "./state/store.test-fakes";

/* xterm takes its colours when a terminal is made, so a terminal already open would keep the face it
   was opened in: white ink, after a switch to the light face, on a ground that is now near-white.
   THE mutants are the push never happening, and it keying off the preference rather than the face. */
afterEach(() => {
  cleanup();
  setTerminalHubForTests(null);
  vi.unstubAllGlobals();
  document.documentElement.removeAttribute("data-mode");
});

/** A hub holding one open terminal, whose live options the bridge writes into. */
function openTerminal(): TerminalLike {
  const term: TerminalLike = {
    cols: 80, rows: 24, options: {}, open: () => {}, write: () => {}, dispose: () => {}, focus: () => {},
    onData: () => ({ dispose() {} }), onResize: () => ({ dispose() {} }),
  };
  const transport: HubTransport = { on: () => () => {}, call: async () => ({ ok: true }) };
  const hub = new TerminalHub(transport, () => ({ term, fit: { fit() {} } }));
  setTerminalHubForTests(hub);
  hub.acquire("t1");
  return term;
}

async function bridge(themePref: "light" | "dark" | "system") {
  const store = createAppStore(fakeApi());
  await store.getState().boot();
  store.setState({ themePref });
  render(<StoreContext.Provider value={store}><ThemeBridge /></StoreContext.Provider>);
  return store;
}

it("re-colours the terminals already open when the face changes", async () => {
  const term = openTerminal();
  const store = await bridge("dark");
  expect(term.options!.theme!.background).toBe("#1c1d1f00");
  act(() => store.setState({ themePref: "light" }));
  expect(term.options!.theme!.background).toBe("#ffffff00"); // the light default, Codex: its white canvas
  expect(term.options!.minimumContrastRatio).toBe(4.5);
});

it("passes the resolved palette accent to the native browser host when available", async () => {
  const setAccent = vi.fn();
  vi.stubGlobal("realm", { browser: { setAccent } });
  const store = await bridge("dark");
  act(() => store.setState({ themePref: "light" }));
  expect(setAccent).toHaveBeenLastCalledWith(document.documentElement.style.getPropertyValue("--accent"));
});

/* A window that has not booted holds the default theme, and the hidden quick-chat panel stays that
   way until it is shown. THE mutant is the push without the booted gate: main would draw in the
   default blue whenever such a window pushed last. */
it("pushes no accent until the store has booted, then the live one", async () => {
  const setAccent = vi.fn();
  vi.stubGlobal("realm", { browser: { setAccent } });
  const store = createAppStore(fakeApi());
  render(<StoreContext.Provider value={store}><ThemeBridge /></StoreContext.Provider>);
  expect(setAccent).not.toHaveBeenCalled();
  await act(async () => { await store.getState().boot(); });
  expect(setAccent).toHaveBeenLastCalledWith(document.documentElement.style.getPropertyValue("--accent"));
});

/* Before boot the store's preference is the default, "system", and main puts the window's material
   on the Mac's appearance for as long as that stands (main/appearance.ts). THE mutants are the push
   without the booted gate, and the gate kept but the preference dropped from the effect's inputs. */
it("tells main the appearance only once the store has booted, then on every change", async () => {
  const setAppearance = vi.fn();
  vi.stubGlobal("realm", { setAppearance });
  const store = createAppStore(fakeApi({ settings: { "ui.theme": "light" } }));
  render(<StoreContext.Provider value={store}><ThemeBridge /></StoreContext.Provider>);
  expect(setAppearance).not.toHaveBeenCalled();
  await act(async () => { await store.getState().boot(); });
  expect(setAppearance.mock.calls).toEqual([["light"]]);
  act(() => store.setState({ themePref: "dark" }));
  expect(setAppearance).toHaveBeenLastCalledWith("dark");
  expect(setAppearance).toHaveBeenCalledTimes(2);
});

it("follows the Mac's own switch under System, where the preference never changes", async () => {
  let flip: () => void = () => {};
  const query = { matches: true, addEventListener: (_: string, fn: () => void) => { flip = fn; }, removeEventListener: () => {} };
  vi.stubGlobal("matchMedia", () => query);
  const term = openTerminal();
  await bridge("system");
  expect(term.options!.theme!.background).toBe("#1c1d1f00");
  act(() => { query.matches = false; flip(); });
  expect(term.options!.theme!.background).toBe("#ffffff00"); // the light default, Codex: its white canvas
});

/* With the background Off the panes stand on a solid ground (other-02.css), keyed off this attribute.
   THE mutant is the attribute never written, which leaves the see-through sheet under every pane. */
it("marks the root while the background is Off, and clears it when a picture is chosen", async () => {
  const store = await bridge("dark");
  expect(document.documentElement.hasAttribute("data-background-off")).toBe(false);
  act(() => store.setState({ background: "off" }));
  expect(document.documentElement.hasAttribute("data-background-off")).toBe(true);
  act(() => store.setState({ background: "wave" }));
  expect(document.documentElement.hasAttribute("data-background-off")).toBe(false);
});
