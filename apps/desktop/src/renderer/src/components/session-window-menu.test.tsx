import { afterEach, describe, expect, it } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { allItems } from "@realm/contracts";
import { Main } from "../App";
import { StoreContext, createAppStore, useApp } from "../state/store";
import { fakeApi, item, session, space } from "../state/store.test-fakes";
import { useItemContextMenu } from "./sidebar/ItemContextMenu";

/**
 * Open in new window: a session alone in a window of its own, and Move back to main window from
 * there. A session is in one place, so the space's window gives up its pane while that window is open.
 */

const data = (o: { sessionWindow?: { sessionId: string; spaceId: string | null }; sessionsInOwnWindows?: string[]; spacesInOtherWindows?: string[] } = {}) => fakeApi({
  spaces: [space("s1", "p1", "Homework")],
  items: { s1: [item("i-s", "s1", { kind: "session", refId: "se1", title: "Wants a yes" }), item("i-t", "s1", { title: "Terminal" })] },
  sessions: [session("se1", "s1", { title: "Wants a yes", lastEventSeq: 4 })],
  ...o,
});

async function mount(api = data()) {
  const store = createAppStore(api);
  await store.getState().boot();
  await store.getState().openItem("i-s", store.getState().focusedLeafId);
  render(<StoreContext.Provider value={store}><Main /><RowMenu /></StoreContext.Provider>);
  const title = await screen.findByRole("button", { name: "Session menu for Wants a yes" });
  return { api, store, title };
}

function RowMenu() {
  const it = useApp((s) => s.items.find((i) => i.id === "i-s"));
  const { onContextMenu, element } = useItemContextMenu(() => {});
  return it ? <><button type="button" onContextMenu={onContextMenu(it)}>{`${it.title} row`}</button>{element}</> : null;
}

const openMenu = async (title: HTMLElement) => {
  await waitFor(() => expect(screen.queryByRole("menu")).toBeNull());
  fireEvent.click(title);
  return screen.findByRole("menu", { name: "Actions for Wants a yes" });
};

afterEach(() => { cleanup(); localStorage.clear(); });

describe("Open in new window", () => {
  it("is the title menu's W row, and opens the session in a window of its own with its draft handed over", async () => {
    const { api, store, title } = await mount();
    store.setState({ drafts: { se1: "half a thought" } });
    const menu = await openMenu(title);
    const row = within(menu).getByRole("menuitem", { name: /Open in new window/ });
    expect(row.textContent).toContain("W");
    fireEvent.click(row);
    await waitFor(() => expect(api.calls).toContain("openSessionWindow:se1:s1"));
    expect(localStorage.getItem("realm.sessionHandoff:se1")).toContain("half a thought");
  });

  it("is on the sidebar row's menu too", async () => {
    const { api } = await mount();
    fireEvent.contextMenu(screen.getByRole("button", { name: "Wants a yes row" }));
    const menu = await screen.findByRole("menu", { name: "Actions for Wants a yes" });
    fireEvent.click(within(menu).getByRole("menuitem", { name: /Open in new window/ }));
    await waitFor(() => expect(api.calls).toContain("openSessionWindow:se1:s1"));
  });

  it("the space's window gives up the session's pane once its window is open, and keeps the rest", async () => {
    const { store } = await mount();
    await store.getState().openItem("i-t", null);
    await store.getState().applySessionWindows(["se1"]);
    expect(allItems(store.getState().layout!)).not.toContain("i-s");
    expect(store.getState().sessionWindows).toEqual(["se1"]);
  });

  it("a click on the session brings its window forward rather than opening a second pane", async () => {
    const api = data({ sessionsInOwnWindows: ["se1"] });
    const store = createAppStore(api);
    await store.getState().boot();
    await store.getState().applySessionWindows(["se1"]);
    await store.getState().openItem("i-s");
    expect(api.calls).toContain("focusSessionWindow:se1");
    expect(allItems(store.getState().layout!)).not.toContain("i-s");
  });

  it("returns the latest detached draft even without pagehide and leaves removed chips behind", async () => {
    const main = createAppStore(data());
    await main.getState().boot();
    main.setState({ drafts: { se1: "original", se2: "other" }, draftLinks: { se1: [] } });
    await main.getState().openSessionInWindow("se1");
    await main.getState().applySessionWindows(["se1"]);
    const detached = createAppStore(data({ sessionWindow: { sessionId: "se1", spaceId: "s1" } }));
    await detached.getState().boot();
    expect(detached.getState().drafts.se1).toBe("original");
    detached.setState({ drafts: { se1: "original and more" }, draftLinks: {} });
    await main.getState().applySessionWindows([]);
    expect(main.getState().drafts).toMatchObject({ se1: "original and more", se2: "other" });
    expect(main.getState().draftLinks.se1).toBeUndefined();
    expect(localStorage.getItem("realm.sessionHandoff:se1")).toBeNull();
  });

  it("back from its own window, the session's draft comes with it", async () => {
    const { store } = await mount();
    await store.getState().applySessionWindows(["se1"]);
    localStorage.setItem("realm.sessionHandoff:se1", JSON.stringify({ draft: { drafts: "typed over there" }, scroll: null }));
    await store.getState().applySessionWindows([]);
    expect(store.getState().drafts.se1).toBe("typed over there");
  });

  it("a window that was not up when the session's own closed takes the draft once the session is opened", async () => {
    localStorage.setItem("realm.sessionHandoff:se1", JSON.stringify({ draft: { drafts: "typed over there" }, scroll: null }));
    const store = createAppStore(data());
    await store.getState().boot();
    expect(store.getState().drafts.se1).toBeUndefined();
    await store.getState().openItem("i-s", store.getState().focusedLeafId);
    expect(store.getState().drafts.se1).toBe("typed over there");
  });

  it("a window that boots with the session on screen takes the draft", async () => {
    const api = data();
    const before = createAppStore(api);
    await before.getState().boot();
    await before.getState().openItem("i-s", before.getState().focusedLeafId);
    localStorage.setItem("realm.sessionHandoff:se1", JSON.stringify({ draft: { drafts: "typed over there" }, scroll: null }));
    const store = createAppStore(api);
    await store.getState().boot();
    expect(allItems(store.getState().layout!)).toContain("i-s");
    expect(store.getState().drafts.se1).toBe("typed over there");
  });

  it("leaves the draft for the session's own window while that is where the session is", async () => {
    localStorage.setItem("realm.sessionHandoff:se1", JSON.stringify({ draft: { drafts: "typed over there" }, scroll: null }));
    const store = createAppStore(data({ sessionsInOwnWindows: ["se1"] }));
    await store.getState().boot();
    await store.getState().openItem("i-t", store.getState().focusedLeafId);
    expect(localStorage.getItem("realm.sessionHandoff:se1")).toContain("typed over there");
  });

  it("opened in a window again without being shown here, it goes with the draft its last window left", async () => {
    localStorage.setItem("realm.sessionHandoff:se1", JSON.stringify({ draft: { drafts: "typed over there" }, scroll: null }));
    const api = data();
    const store = createAppStore(api);
    await store.getState().boot();
    await store.getState().openSessionInWindow("se1");
    expect(localStorage.getItem("realm.sessionHandoff:se1")).toContain("typed over there");
    expect(api.calls.some((c) => c.startsWith("openSessionWindow:se1"))).toBe(true);
  });
});

describe("a session window", () => {
  it("shows its one session alone, takes the draft handed to it, and offers Move back to main window", async () => {
    localStorage.setItem("realm.sessionHandoff:se1", JSON.stringify({ draft: { drafts: "from the main window" }, scroll: null }));
    const api = data({ sessionWindow: { sessionId: "se1", spaceId: "s1" } });
    const store = createAppStore(api);
    await store.getState().boot();
    expect(allItems(store.getState().layout!)).toEqual(["i-s"]);
    expect(store.getState().drafts.se1).toBe("from the main window");
    // Its own session in its own window is never routed away from it.
    expect(store.getState().windowSession).toBe("se1");
    render(<StoreContext.Provider value={store}><Main /></StoreContext.Provider>);
    const menu = await openMenu(await screen.findByRole("button", { name: "Session menu for Wants a yes" }));
    expect(within(menu).queryByRole("menuitem", { name: /Open in new window/ })).toBeNull();
    // Listed in the sidebar, though this window draws none.
    expect(within(menu).getByRole("menuitem", { name: /^Move to section/ })).toBeInTheDocument();
    fireEvent.click(within(menu).getByRole("menuitem", { name: /Move back to main window/ }));
    await waitFor(() => expect(api.calls).toContain("returnSessionWindow:se1"));
  });

  it("never hands its space to the window showing it", async () => {
    const api = data({ sessionWindow: { sessionId: "se1", spaceId: "s1" }, spacesInOtherWindows: ["s1"] });
    const store = createAppStore(api);
    await store.getState().boot();
    expect(api.calls.some((c) => c.startsWith("focusSpaceWindow"))).toBe(false);
    expect(store.getState().activeSpaceId).toBe("s1");
  });
});
