import { describe, expect, it } from "vitest";
import { findLeafOfItem, findSidePane, primaryLeaves } from "@realm/contracts";
import { createAppStore } from "./store";
import { fakeApi, item, session } from "./store.test-fakes";

/**
 * Archiving the session a pane shows: the pane stays where it is, empty, and no session is
 * made to fill it. Closing the same session with its × still lands in a fresh prompter.
 */

type Store = ReturnType<typeof createAppStore>;
type Api = ReturnType<typeof fakeApi>;
const mains = (store: Store) => primaryLeaves(store.getState().layout!).map((l) => l.itemId);
const leafOf = (store: Store, itemId: string) => findLeafOfItem(store.getState().layout!, itemId)!.id;
const sessionsMade = (api: Api) => api.calls.filter((c) => c.startsWith("createSession")).length;
const liveSessions = (store: Store) => store.getState().items.filter((i) => i.kind === "session" && !i.archived).length;

async function mount() {
  const api = fakeApi({
    items: { s1: [
      item("i-a", "s1", { kind: "session", refId: "sa", title: "Alpha" }),
      item("i-b", "s1", { kind: "session", refId: "sb", title: "Bravo" }),
      item("i-term", "s1", { kind: "terminal", refId: "term", title: "Shell" }),
    ] },
    sessions: [session("sa", "s1"), session("sb", "s1")],
  });
  const store = createAppStore(api);
  await store.getState().boot();
  await store.getState().openItem("i-a");
  return { api, store };
}

describe("archiving a session on screen", () => {
  it("leaves a lone pane empty and makes no session", async () => {
    const { api, store } = await mount();
    const leaf = leafOf(store, "i-a");
    const made = sessionsMade(api);
    await store.getState().archiveItem("i-a", true);
    expect(store.getState().layout).toMatchObject({ type: "leaf", id: leaf, itemId: null });
    expect(sessionsMade(api)).toBe(made);
    expect(liveSessions(store)).toBe(1);
  });

  it("leaves the right pane of a split empty, and the left one as it was", async () => {
    const { api, store } = await mount();
    await store.getState().openItemAt("i-b", leafOf(store, "i-a"), "right");
    expect(mains(store)).toEqual(["i-a", "i-b"]);
    const right = leafOf(store, "i-b");
    const made = sessionsMade(api);
    await store.getState().archiveItem("i-b", true);
    expect(mains(store)).toEqual(["i-a", null]);
    expect(primaryLeaves(store.getState().layout!)[1]!.id).toBe(right);
    expect(sessionsMade(api)).toBe(made);
    expect(liveSessions(store)).toBe(1);
  });

  it("takes the archived session's side pane with it", async () => {
    const { store } = await mount();
    await store.getState().openInSidePane("sa", "i-term");
    expect(findSidePane(store.getState().layout!, "i-a")).not.toBeNull();
    await store.getState().archiveItem("i-a", true);
    expect(findSidePane(store.getState().layout!, "i-a")).toBeNull();
    expect(mains(store)).toEqual([null]);
  });

  it("touches nothing on screen when the session is not open", async () => {
    const { api, store } = await mount();
    const before = store.getState().layout;
    const made = sessionsMade(api);
    await store.getState().archiveItem("i-b", true);
    expect(store.getState().layout).toBe(before);
    expect(sessionsMade(api)).toBe(made);
  });

  it("still lands a closed last session in a fresh prompter", async () => {
    const { api, store } = await mount();
    const made = sessionsMade(api);
    await store.getState().closeFromLayout("i-a");
    expect(sessionsMade(api)).toBe(made + 1);
  });
});
