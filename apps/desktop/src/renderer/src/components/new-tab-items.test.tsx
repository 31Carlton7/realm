import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { StoreContext, createAppStore } from "../state/store";
import { fakeApi, item, session } from "../state/store.test-fakes";
import { setBrowserBridgesForTests } from "../panes/browser/browser-client";
import { fakeBrowserBridges } from "../panes/browser/browser-bridges.test-fakes";
import { forgetIncognitoForTests } from "../panes/browser/incognito";
import { useNewTabItems } from "./new-tab-items";

/** The side panel's "+" rows, as buttons in the order the menu draws them. */
function Rows() {
  const { items } = useNewTabItems();
  return <>{items.map((it, i) => (it.kind === undefined || it.kind === "item"
    ? <button key={i} type="button" onClick={it.onSelect}>{it.label}</button> : <hr key={i} />))}</>;
}

beforeEach(() => { setBrowserBridgesForTests(fakeBrowserBridges()); });
afterEach(() => { cleanup(); setBrowserBridgesForTests(null); forgetIncognitoForTests(); vi.restoreAllMocks(); });

async function mount() {
  const api = fakeApi({ items: { s1: [item("i-lead", "s1", { kind: "session", refId: "lead", title: "Lead" })] }, sessions: [session("lead", "s1")] });
  const store = createAppStore(api);
  await store.getState().boot();
  await store.getState().openItem("i-lead");
  render(<StoreContext.Provider value={store}><Rows /></StoreContext.Provider>);
  return { api, store };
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
});
