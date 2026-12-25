import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { describe, expect, it, vi } from "vitest";
import { findSidePane } from "@realm/contracts";
import { AGENT_PANE_EVENTS, subscribeAgentPanes, subscribeSpaceLists, subscribeTeamAccess } from "./App";
import { createAppStore } from "./state/store";
import { fakeApi, item, session, space } from "./state/store.test-fakes";

/** The lead session's pane open and focused, and every agent-open broadcast captured by name. */
async function lead() {
  const api = fakeApi({ items: { s1: [item("i-lead", "s1", { kind: "session", refId: "lead", title: "Lead" })] }, sessions: [session("lead", "s1")] });
  const store = createAppStore(api);
  await store.getState().boot();
  await store.getState().openItem("i-lead");
  const handlers = new Map<string, (p: unknown) => void>();
  const off = subscribeAgentPanes(store, (event, fn) => {
    handlers.set(event, fn as (p: unknown) => void);
    return () => { handlers.delete(event); };
  });
  return { api, store, handlers, off };
}

describe("panes an agent opens", () => {
  it("puts a terminal the agent opened in the side pane of the session that asked", async () => {
    // THE MUTANT: leave `terminal.agentOpened` unheard. The server says the shell exists and the app
    // only learns of it through `items.changed`, which makes a sidebar row and no pane.
    const { api, store, handlers } = await lead();
    api.data.items.s1!.push(item("i-term", "s1", { kind: "terminal", refId: "t9", title: "Terminal" }));
    handlers.get("terminal.agentOpened")!({ spaceId: "s1", terminalId: "t9", itemId: "i-term", openedBy: "lead" });
    await vi.waitFor(() => expect(findSidePane(store.getState().layout!, "i-lead")).toMatchObject({ itemId: "i-term", tabs: ["i-term"] }));
  });

  it("hears every kind of agent open, and lets go of all of them", async () => {
    const { handlers, off } = await lead();
    expect([...handlers.keys()].sort()).toEqual([...AGENT_PANE_EVENTS].sort());
    off();
    expect(handlers.size).toBe(0);
  });
});

describe("a space's lists changing", () => {
  /** Two spaces of the window's profile and one of another's, every broadcast captured by name. */
  async function listening() {
    const api = fakeApi({
      spaces: [space("s1", "p1", "Versed"), space("s2", "p1", "Homework"), space("s9", "p2", "Elsewhere")],
      items: { s1: [item("i1", "s1")], s2: [], s9: [] },
    });
    const store = createAppStore(api);
    await store.getState().boot();
    const handlers = new Map<string, (p: unknown) => void>();
    const off = subscribeSpaceLists(store, (event, fn) => {
      handlers.set(event, fn as (p: unknown) => void);
      return () => { handlers.delete(event); };
    });
    return { api, store, handlers, off };
  }

  it("is heard for every space of the profile, not just the current one", async () => {
    // THE MUTANT: the old `spaceId === activeSpaceId` gate. An agent's new session in a space you are
    // not looking at would never reach its list, and the sidebar would miss it until a relaunch.
    const { api, store, handlers } = await listening();
    expect(store.getState().activeSpaceId).toBe("s1");
    api.data.items.s2!.push(item("i-new", "s2", { kind: "session", refId: "new" }));
    api.data.sessions.push(session("new", "s2"));
    handlers.get("items.changed")!({ spaceId: "s2" });
    await vi.waitFor(() => expect(store.getState().items.map((i) => i.id)).toEqual(["i1", "i-new"]));
    await vi.waitFor(() => expect(store.getState().sessions["new"]).toBeDefined());
  });

  it("reads checkouts and scripts of a space that is not current too", async () => {
    const { api, store, handlers } = await listening();
    api.data.environments.s2 = [{ id: "env2", spaceId: "s2", path: "/w/two", branch: "main", kind: "primary", portBlockStart: null, createdAt: 0, updatedAt: 0 }];
    handlers.get("environments.changed")!({ spaceId: "s2" });
    await vi.waitFor(() => expect(store.getState().environments["env2"]).toBeDefined());
    api.calls.length = 0;
    handlers.get("scripts.changed")!({ spaceId: "s2" });
    await vi.waitFor(() => expect(api.calls).toContain("listScripts:s2"));
  });

  it("puts in the rows a change carries, and reads neither list again", async () => {
    // THE MUTANT: the listener that reads both lists whatever the event says. One page title in a
    // space of a few hundred sessions was megabytes, to every window.
    const { api, store, handlers } = await listening();
    // Only a space whose list this window has read since the socket came up can take a row in place
    // of a read; the first change in one it never read still reads it.
    await store.getState().refreshItems("s2");
    api.calls.length = 0;
    const made = item("i-new", "s2", { kind: "session", refId: "new" });
    handlers.get("items.changed")!({ spaceId: "s2", item: made, session: session("new", "s2", { title: "Made elsewhere" }) });
    handlers.get("items.changed")!({ spaceId: "s1", item: { ...item("i1", "s1"), title: "Renamed" } });
    expect(store.getState().items.map((i) => [i.id, i.title])).toEqual([["i1", "Renamed"], ["i-new", made.title]]);
    expect(store.getState().sessions["new"]?.title).toBe("Made elsewhere");
    expect(store.getState().sessionSpace["new"]).toBe("s2");
    await new Promise((r) => setTimeout(r, 0));
    expect(api.calls.filter((c) => c.startsWith("listItems") || c.startsWith("listSessions"))).toEqual([]);
  });

  it("reads the space again when a row lands while its list is already being read", async () => {
    // THE MUTANT: putting the row in regardless. The read out was answered before the row was
    // written and lands after it, so the window is left showing the title from before.
    const { api, store, handlers } = await listening();
    const renamed = { ...item("i1", "s1"), title: "Renamed", updatedAt: 5 };
    let reads = 0;
    api.listItems = async () => {
      if (reads++ > 0) return [renamed];
      await new Promise((r) => setTimeout(r, 20));
      return [item("i1", "s1")];
    };
    const slow = store.getState().refreshItems("s1");
    handlers.get("items.changed")!({ spaceId: "s1", item: renamed });
    await slow;
    await vi.waitFor(() => expect(store.getState().items.find((i) => i.id === "i1")?.title).toBe("Renamed"));
    expect(reads).toBe(2);
  });

  it("reads the space for a row that moved, was archived or was reordered", async () => {
    // THE MUTANT: a row put in wherever it says it is. Taking an archived or deleted item off the
    // screen is the read's job (`refreshItems` prunes), so these still go through it.
    const { api, handlers } = await listening();
    api.calls.length = 0;
    handlers.get("items.changed")!({ spaceId: "s1", item: { ...item("i1", "s1"), archived: true } });
    await vi.waitFor(() => expect(api.calls).toContain("listItems:s1"));
    expect(api.calls).toContain("listSessions:s1");
  });

  it("ignores another profile's spaces — this window does not hold them", async () => {
    const { api, handlers, off } = await listening();
    api.calls.length = 0;
    handlers.get("items.changed")!({ spaceId: "s9" });
    handlers.get("environments.changed")!({ spaceId: "s9" });
    handlers.get("scripts.changed")!({ spaceId: "s9" });
    await new Promise((r) => setTimeout(r, 0));
    expect(api.calls).toEqual([]);
    off();
    expect(handlers.size).toBe(0);
  });
});

describe("a space's Team access changing", () => {
  it("reads the held access again when teams.access.changed names its space", async () => {
    // THE MUTANT: the handler that never calls teamAccessChanged, so another window's pick stays unseen.
    const api = fakeApi({ spaces: [space("s1", "p1", "Versed")] });
    const store = createAppStore(api);
    await store.getState().boot();
    await store.getState().loadTeamAccess("s1");
    const handlers = new Map<string, (p: unknown) => void>();
    const off = subscribeTeamAccess(store, (event, fn) => {
      handlers.set(event, fn as (p: unknown) => void);
      return () => { handlers.delete(event); };
    });
    api.calls.length = 0;
    handlers.get("teams.access.changed")!({ spaceId: "s1" });
    await vi.waitFor(() => expect(api.calls).toContain("teamAccess:s1"));
    off();
    expect(handlers.size).toBe(0);
  });

  it("is subscribed by the window", () => {
    // THE MUTANT: App never calling subscribeTeamAccess. App cannot mount here, so its source is read.
    const app = readFileSync(join(dirname(new URL(import.meta.url).pathname), "App.tsx"), "utf8");
    expect(app).toMatch(/= subscribeTeamAccess\(store, \(event, fn\) => rpc\(\)\.on\(event, fn\)\);/);
    expect(app).toMatch(/offTeamAccess\(\);/);
  });
});
