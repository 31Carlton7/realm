import { describe, expect, it } from "vitest";
import { allItems, findSidePane } from "@realm/contracts";
import { createAppStore } from "./store";
import { fakeApi, item, session } from "./store.test-fakes";

/**
 * A pull request's own tab (`openPullRequest`): one item per request in a space, beside the session
 * that asked, and the open one shown again rather than a second made.
 */

const ref = { owner: "acme", repo: "demo", number: 1072 };

async function mount() {
  const api = fakeApi({
    items: { s1: [item("i-lead", "s1", { kind: "session", refId: "lead", title: "Lead" })] },
    sessions: [session("lead", "s1")],
  });
  const store = createAppStore(api);
  await store.getState().boot();
  await store.getState().openItem("i-lead");
  return { api, store };
}

type Store = Awaited<ReturnType<typeof mount>>["store"];
const prTabs = (store: Store) => store.getState().items.filter((i) => i.kind === "pull-request");

describe("openPullRequest", () => {
  it("makes the request's tab in the session's side panel, named by the request", async () => {
    const { api, store } = await mount();
    await store.getState().openPullRequest(ref, { sessionId: "lead" });
    const [tab] = prTabs(store);
    expect(tab).toMatchObject({ kind: "pull-request", title: "acme/demo#1072", spaceId: "s1" });
    expect(api.calls.filter((c) => c.startsWith("createItem:s1|pull-request|"))).toHaveLength(1);
    expect(findSidePane(store.getState().layout!, "i-lead")).toMatchObject({ itemId: tab!.id });
    expect(allItems(store.getState().layout!)).toContain("i-lead");
  });

  it("shows the tab already open for the request rather than making a second", async () => {
    // THE MUTANT: create on every call, and a second click on the row stacks a second tab.
    const { api, store } = await mount();
    await store.getState().openPullRequest(ref, { sessionId: "lead" });
    await store.getState().openItem("i-lead");
    await store.getState().openPullRequest({ ...ref, owner: "ACME" }, { sessionId: "lead" });
    expect(prTabs(store)).toHaveLength(1);
    expect(api.calls.filter((c) => c.startsWith("createItem:s1|pull-request|"))).toHaveLength(1);
    expect(store.getState().focusedLeafId).toBe(findSidePane(store.getState().layout!, "i-lead")!.id);
  });

  it("brings back a closed tab's item for the request, and makes one per request", async () => {
    const { store } = await mount();
    await store.getState().openPullRequest(ref, { sessionId: "lead" });
    const id = prTabs(store)[0]!.id;
    await store.getState().closeFromLayout(id);
    expect(allItems(store.getState().layout!)).not.toContain(id);
    await store.getState().openPullRequest(ref, { sessionId: "lead" });
    expect(prTabs(store).map((i) => i.id)).toEqual([id]);
    expect(allItems(store.getState().layout!)).toContain(id);
    await store.getState().openPullRequest({ ...ref, number: 1073 }, { sessionId: "lead" });
    expect(prTabs(store).map((i) => i.title)).toEqual(["acme/demo#1072", "acme/demo#1073"]);
  });

  it("makes one tab when asked twice at once", async () => {
    const { store } = await mount();
    await Promise.all([store.getState().openPullRequest(ref, { sessionId: "lead" }), store.getState().openPullRequest(ref, { sessionId: "lead" })]);
    expect(prTabs(store)).toHaveLength(1);
  });
});
