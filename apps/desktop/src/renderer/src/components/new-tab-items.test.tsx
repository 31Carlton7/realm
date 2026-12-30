import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { chordsForCommand } from "@realm/contracts";
import { StoreContext, createAppStore } from "../state/store";
import { fakeApi, item, session } from "../state/store.test-fakes";
import { setBrowserBridgesForTests } from "../panes/browser/browser-client";
import { fakeBrowserBridges } from "../panes/browser/browser-bridges.test-fakes";
import { forgetIncognitoForTests } from "../panes/browser/incognito";
import { useNewTabItems } from "./new-tab-items";

vi.mock("@realm/contracts", async (real) => {
  const contracts = await real<typeof import("@realm/contracts")>();
  return { ...contracts, chordsForCommand: vi.fn(contracts.chordsForCommand) };
});

/** The side panel's "+" rows, as buttons in the order the menu draws them. */
function Rows() {
  const { items } = useNewTabItems();
  return <>{items.map((it, i) => (it.kind === undefined || it.kind === "item"
    ? <button key={i} type="button" onClick={it.onSelect} data-kbd={it.kbd}>{it.label}</button> : <hr key={i} />))}</>;
}

beforeEach(() => { setBrowserBridgesForTests(fakeBrowserBridges()); });
afterEach(() => { cleanup(); setBrowserBridgesForTests(null); forgetIncognitoForTests(); vi.restoreAllMocks(); });

async function mount() {
  const api = fakeApi({ items: { s1: [item("i-lead", "s1", { kind: "session", refId: "lead", title: "Lead" })] }, sessions: [session("lead", "s1")] });
  const store = createAppStore(api);
  await store.getState().boot();
  await store.getState().openItem("i-lead");
  const tree = () => <StoreContext.Provider value={store}><Rows /></StoreContext.Provider>;
  const { rerender } = render(tree());
  return { api, store, redraw: () => rerender(tree()) };
}

describe("the side panel's new-tab rows", () => {
  it("offer a new incognito tab directly under New tab", async () => {
    await mount();
    const labels = screen.getAllByRole("button").map((b) => b.textContent);
    expect(labels.slice(0, 2)).toEqual(["New tab", "New incognito tab"]);
  });

  it("make an incognito browser, as a tab of the session's panel", async () => {
    // THE MUTANT: the flag dropped on the way to `browsers.create`. The tab opens in the kept jar.
    const { api, store } = await mount();
    fireEvent.click(screen.getByRole("button", { name: "New incognito tab" }));
    await waitFor(() => expect(api.calls).toContain("createBrowser:s1:incognito"));
    const browser = await waitFor(() => { const b = store.getState().items.find((i) => i.kind === "browser"); expect(b).toBeDefined(); return b; });
    expect(store.getState().layout && JSON.stringify(store.getState().layout)).toContain(browser!.id);
  });

  it("New tab stays an ordinary one", async () => {
    const { api } = await mount();
    fireEvent.click(screen.getByRole("button", { name: "New tab" }));
    await waitFor(() => expect(api.calls).toContain("createBrowser:s1"));
    expect(api.calls).not.toContain("createBrowser:s1:incognito");
  });

  it("work their shortcuts out once, not again on a redraw with the same keymap", async () => {
    /* The strip draws on every frame of a divider drag. THE MUTANT: the chords worked out in the
       render, so each redraw resolves every rule against every rule again. */
    const { redraw } = await mount();
    const calls = vi.mocked(chordsForCommand).mock.calls.length;
    expect(calls).toBeGreaterThan(0);
    for (let i = 0; i < 5; i++) redraw();
    expect(vi.mocked(chordsForCommand).mock.calls.length).toBe(calls);
  });

  it("show a rebound shortcut at once", async () => {
    // THE MUTANT: the chords kept across a keymap change, so the row still shows the old key.
    const { store } = await mount();
    const newTab = () => screen.getByRole("button", { name: "New tab" }).dataset.kbd;
    const before = newTab();
    expect(before).toBeTruthy();
    const rules = store.getState().keybindings.map((r) => r.command === "pane.newTab" ? { ...r, key: "mod+shift+y" } : r);
    act(() => store.getState().setKeybindings(rules));
    expect(newTab()).toBe("⌘⇧Y");
    act(() => store.getState().setKeybindings([...rules, { key: "mod+shift+y", command: "" }]));
    expect(newTab()).toBeUndefined();
  });
});
