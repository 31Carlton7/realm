import { describe, expect, it, beforeEach, vi, afterEach } from "vitest";
import { isUnread } from "./attention";
import { createAppStore, sessionCounts, hasLeafIn, patchKey, spaceIsPlainFolder, worktreeTitleFrom, BROWSER_ACTIONS_MAX, COMPUTER_ACCESS_POLL_MS, COMPUTER_ACCESS_WATCH_MS, PERSIST_DEBOUNCE_MS, SETTING_FILES_VIEW, type DropEdge } from "./store";
import { PANE_DIVIDER, PANE_MIN, allItems, findLeaf, findLeafOfItem, findSidePane, firstLeaf, itemIdOfLeaf, primaryLeaves, ElementChipSchema, MAX_ELEMENT_CHIPS, scanElementChips, sessionEvent, PAGE_REF_IDS, type BrowserPickedElement, type DevicePickedElement, type Environment, type Item, type Layout, type StoredSessionEvent } from "@realm/contracts";
import { fakeApi, iconAsset, item, mcpServer, profile, session, skillRow, space, type FakeApi } from "./store.test-fakes";
import { DEFAULT_GROUND_ALPHA } from "@realm/ui";

const leaf = (id: string, itemId: string | null): Layout => ({ type: "leaf", id, itemId });
const split = (id: string, dir: "row" | "col", children: Layout[]): Layout =>
  ({ type: "split", id, dir, sizes: children.map(() => 100 / children.length), children });

const tick = () => new Promise((r) => setTimeout(r, 0));

describe("app store", () => {
  let api: FakeApi;
  beforeEach(() => { api = fakeApi(); });
  afterEach(() => { vi.useRealTimers(); });

  it("asks for the settings boot reads last all at once, not one round trip after another", async () => {
    // THE MUTANT: awaiting each of those reads before asking for the next (fifteen in a row before the first paint).
    const asked: string[] = [];
    let release!: () => void;
    const held = new Promise<void>((r) => { release = r; });
    const store = createAppStore({ ...api, getSetting: async (k) => { asked.push(k); if (k === "terminals.history") await held; return null; } });
    const booting = store.getState().boot();
    await vi.waitFor(() => expect(asked).toContain("terminals.history"));
    await tick();
    expect(asked).toEqual(expect.arrayContaining(["storage.eventRetentionDays", "terminals.cursorBlink", "terminals.cursorStyle", "ui.caret",
      "terminals.colors", "terminals.dock", "power.preventSleep", "meetings.openWhenStarts", "meetings.startAssistantWithCall", "links.openIn", "files.openIn"]));
    expect(store.getState().booted).toBe(false);
    release();
    await booting;
    expect(store.getState().booted).toBe(true);
  });

  it("boot loads profiles and all spaces, selects the first space and loads its items", async () => {
    const store = createAppStore(api);
    await store.getState().boot();
    const s = store.getState();
    expect(s.profiles.map((p) => p.name)).toEqual(["Work", "School"]);
    expect(s.spaces.map((x) => x.name)).toEqual(["Versed", "Homework"]);
    expect(s.activeSpaceId).toBe("s1");
    expect(s.activeSpace()?.name).toBe("Versed"); expect(s.activeIndex()).toBe(0);
    expect(s.items.map((i) => i.id)).toEqual(["i1"]);
    expect(s.themePref).toBe("system");
    // a null layout materializes as a single empty leaf; items stay unopened (SPACE group)
    expect(s.layout?.type).toBe("leaf");
    expect(allItems(s.layout!)).toEqual([]);
  });

  it("boot selects the setting-persisted active space, else the first", async () => {
    const store = createAppStore({ ...api, getSetting: async (k) => (k === "ui.activeSpaceId" ? "s2" : null) });
    await store.getState().boot();
    expect(store.getState().activeSpaceId).toBe("s2");
    const store2 = createAppStore({ ...api, getSetting: async (k) => (k === "ui.activeSpaceId" ? "gone" : null) });
    await store2.getState().boot();
    expect(store2.getState().activeSpaceId).toBe("s1");
  });

  it("the eggs are off before boot has answered, and stay off unless the stored value is exactly true", async () => {
    // Two defaults, and both have to be off. The literal is what the first frame renders from, so a
    // `true` there flashes friend names and a gradient at someone who never asked — for as long as
    // the settings read takes. The parse is the other one: anything but `true` is off, because an
    // unreadable value is not consent.
    const store = createAppStore(api);
    expect(store.getState().easterEggs).toBe(false);
    expect(store.getState().konamiUnlocked).toBe(false);
    await store.getState().boot();
    expect(store.getState().easterEggs).toBe(false);
    for (const junk of ["true", 1, {}, null]) {
      const s = createAppStore({ ...api, getSetting: async (k) => (k === "ui.easterEggs" || k === "ui.konamiUnlocked" ? junk : null) });
      await s.getState().boot();
      expect(s.getState().easterEggs, String(junk)).toBe(false);
      expect(s.getState().konamiUnlocked, String(junk)).toBe(false);
    }
    const on = createAppStore({ ...api, getSetting: async (k) => (k === "ui.easterEggs" ? true : null) });
    await on.getState().boot();
    expect(on.getState().easterEggs).toBe(true);
  });

  it("boot loads the friend packs the server has open, without waiting for Settings", async () => {
    // THE MUTANT: fetch them only when Settings' eggs section mounts. The transcript's labels and
    // greetings read them too, so after a relaunch the eggs looked gone until Settings was opened.
    const pack = { id: "p1", group: "Pals", labels: [{ present: "Asking Pat", past: "Asked Pat" }], greetings: [] };
    const store = createAppStore(fakeApi({ eggPacks: [pack], eggsUnlocked: ["p1"] }));
    await store.getState().boot();
    await tick();
    expect(store.getState().eggPacks.map((p) => p.group)).toEqual(["Pals"]);
  });

  it("the file browser is cards only when the stored row says exactly that", async () => {
    // Rows are what the panel shipped as. An unset key, a failed parse, or a word a newer build wrote
    // that this one does not know must all land there — THE MUTANT: `filesView !== "list"`, which
    // turns every one of them into cards.
    for (const junk of [null, "cards", true, { view: "grid" }]) {
      const s = createAppStore({ ...api, getSetting: async (k) => (k === SETTING_FILES_VIEW ? junk : null) });
      await s.getState().boot();
      expect(s.getState().filesView, JSON.stringify(junk)).toBe("list");
    }
    const grid = createAppStore({ ...api, getSetting: async (k) => (k === SETTING_FILES_VIEW ? "grid" : null) });
    await grid.getState().boot();
    expect(grid.getState().filesView).toBe("grid");
  });

  it("boot reads the theme pref; garbage falls back to system", async () => {
    const a = createAppStore({ ...api, getSetting: async (k) => (k === "ui.theme" ? "dark" : null) });
    await a.getState().boot(); expect(a.getState().themePref).toBe("dark");
    const b = createAppStore({ ...api, getSetting: async (k) => (k === "ui.theme" ? { mode: "x" } : null) });
    await b.getState().boot(); expect(b.getState().themePref).toBe("system");
  });

  it("selectSpace opens a space the window has not been in on an empty pane, and its session left there after", async () => {
    const store = createAppStore(fakeApi({
      spaces: [space("s1", "p1", "Versed", { layout: leaf("L1", "a") }), space("s2", "p1", "Homework")],
      items: { s1: [item("a", "s1", { kind: "session", refId: "sa" })],
        s2: [item("old", "s2", { kind: "session", refId: "so" }), item("new", "s2", { kind: "session", refId: "sn" }), item("t", "s2")] },
      sessions: [session("sa", "s1", { activityAt: 5 }), session("so", "s2", { activityAt: 1, updatedAt: 99 }), session("sn", "s2", { activityAt: 9 })],
    }));
    await store.getState().boot();
    await store.getState().selectSpace("s2");
    // Not "new", the session that moved last: nobody chose it — and no page over it.
    expect(store.getState().pageOverlay).toBeNull();
    expect(allItems(store.getState().layout!)).toEqual([]);
    expect(store.getState().activeSpaceId).toBe("s2");
    await store.getState().openItem("old");
    // Going back is the same gesture, and the session left on screen comes back to it.
    await store.getState().selectSpace("s1");
    expect(allItems(store.getState().layout!)).toEqual(["a"]);
    await store.getState().selectSpace("s2");
    expect(allItems(store.getState().layout!)).toEqual(["old"]);
    expect(store.getState().pageOverlay).toBeNull();
  });

  it("selectSpace on a space with no session shows its own empty view, which makes it current", async () => {
    const store = createAppStore(api);
    await store.getState().boot();
    await store.getState().selectSpace("s2");
    expect(store.getState().pageOverlay).toBeNull();
    expect(store.getState().activeSpaceId).toBe("s2");
    // …and a new session made from there goes to it.
    await store.getState().newSessionInstant();
    expect(api.data.sessions.at(-1)!.spaceId).toBe("s2");
  });

  it("nextSpace/prevSpace cycle with clamping and persist the choice", async () => {
    const set: string[] = [];
    const store = createAppStore({ ...api, setSetting: async (k, v) => { set.push(`${k}=${v}`); } });
    await store.getState().boot();                 // s1 active (first)
    await store.getState().nextSpace(); expect(store.getState().activeSpaceId).toBe("s2");
    await store.getState().nextSpace(); expect(store.getState().activeSpaceId).toBe("s2"); // clamp
    await store.getState().prevSpace(); expect(store.getState().activeSpaceId).toBe("s1");
    await store.getState().prevSpace(); expect(store.getState().activeSpaceId).toBe("s1"); // clamp
    expect(set).toContain("ui.activeSpaceId=s2");
  });

  it("nextSpace/prevSpace stay inside the active PROFILE — they never step across the boundary", async () => {
    // s1, s2 in Work; s3 in School. The sidebar shows one profile, so stepping must too.
    const store = createAppStore(fakeApi({
      spaces: [space("s1", "p1", "Versed"), space("s2", "p1", "Homework"), space("s3", "p2", "Thesis")],
      items: { s1: [], s2: [], s3: [] },
    }));
    await store.getState().boot();                 // s1 active
    await store.getState().nextSpace(); expect(store.getState().activeSpaceId).toBe("s2");
    // The named mutant: stepping over `spaces`, which would walk on into School's s3.
    await store.getState().nextSpace(); expect(store.getState().activeSpaceId).toBe("s2");
    await store.getState().selectSpace("s3");
    expect(store.getState().profileSpaces().map((sp) => sp.id)).toEqual(["s3"]);
    await store.getState().prevSpace(); expect(store.getState().activeSpaceId).toBe("s3");
  });

  it("selectProfile switches the window: that profile's spaces load, this one's go, and it lands where it was left", async () => {
    const api = fakeApi({
      spaces: [space("s1", "p1", "Versed"), space("s2", "p1", "Homework"), space("s3", "p2", "Thesis")],
      items: { s1: [item("i1", "s1")], s2: [item("i2", "s2")], s3: [item("i3", "s3")] },
      profiles: [profile("p1", "Work"), profile("p2", "School"), profile("p3", "Personal")],
    });
    const store = createAppStore(api);
    await store.getState().boot();
    expect(store.getState().activeProfileId).toBe("p1");
    // ONE profile's work, a space at a time: the Work space it lands in, none of School's.
    expect(store.getState().items.map((i) => i.id)).toEqual(["i1"]);
    await store.getState().selectSpace("s2");      // Work's current space is now s2, not s1
    expect(store.getState().items.map((i) => i.id)).toEqual(["i1", "i2"]);
    await store.getState().selectProfile("p2");
    expect(store.getState().activeProfileId).toBe("p2");
    expect(store.getState().activeSpaceId).toBe("s3");
    expect(store.getState().items.map((i) => i.id)).toEqual(["i3"]);
    expect(api.calls).toContain("setSetting:ui.activeProfileId=p2");
    await store.getState().selectProfile("p1");
    expect(store.getState().activeSpaceId).toBe("s2"); // mutant: falling back to the profile's first
    // A profile with no spaces yet is somewhere to be (its first space comes next) — showing nothing
    // of the profile that was left.
    await store.getState().selectProfile("p3");
    expect(store.getState().activeProfileId).toBe("p3");
    expect(store.getState().activeSpaceId).toBeNull();
    expect(store.getState().items).toEqual([]);
    // Already there: no re-entry, so nothing is torn down and refetched.
    const reads = api.calls.length;
    await store.getState().selectProfile("p3");
    expect(api.calls.length).toBe(reads);
  });

  it("a window opens on the profile main bound it to, then on the one it was last on", async () => {
    const data = () => ({
      spaces: [space("s1", "p1", "Versed"), space("s3", "p2", "Thesis")],
      items: { s1: [item("i1", "s1")], s3: [item("i3", "s3")] },
      settings: { "ui.activeProfileId": "p1" } as Record<string, unknown>,
    });
    // THE MUTANT: read the saved profile first. A window opened for School would open on Work.
    const bound = createAppStore(fakeApi({ ...data(), boundProfileId: "p2" }));
    await bound.getState().boot();
    expect(bound.getState().activeProfileId).toBe("p2");
    expect(bound.getState().items.map((i) => i.id)).toEqual(["i3"]);
    const saved = createAppStore(fakeApi(data()));
    await saved.getState().boot();
    expect(saved.getState().activeProfileId).toBe("p1");
    // A bound profile that no longer exists is no binding at all.
    const stale = createAppStore(fakeApi({ ...data(), boundProfileId: "gone" }));
    await stale.getState().boot();
    expect(stale.getState().activeProfileId).toBe("p1");
    // A home last run with rooms has no saved profile: the profile of the space it was in.
    const upgraded = createAppStore(fakeApi({ ...data(), settings: { "ui.activeSpaceId": "s3" } }));
    await upgraded.getState().boot();
    expect(upgraded.getState().activeProfileId).toBe("p2");
  });

  it("createSpace appends and activates; updateSpace merges; deleteSpace moves to neighbor", async () => {
    const store = createAppStore(api); await store.getState().boot();
    await store.getState().createSpace({ name: "New", icon: "folder", profileId: "p1" });
    expect(store.getState().activeSpace()?.name).toBe("New");
    expect(store.getState().spaces.map((s) => s.name)).toEqual(["Versed", "Homework", "New"]);
    await store.getState().updateSpace({ id: store.getState().activeSpaceId!, color: "#ff0000" });
    expect(store.getState().activeSpace()?.color).toBe("#ff0000");
    await store.getState().deleteSpace(store.getState().activeSpaceId!);
    expect(store.getState().activeSpaceId).toBe("s2");
    expect(store.getState().spaces.map((s) => s.id)).toEqual(["s1", "s2"]);
  });

  it("createSpace lands IN the new space, on a new session holding the keyboard — never on its Overview", async () => {
    /* Someone who just named a space came to work in it. THE mutant is the old landing: `selectSpace`,
       which opens an empty space's Overview (its General settings) over the panes and starts nothing. */
    const store = createAppStore(api); await store.getState().boot();
    await store.getState().createSpace({ name: "New", icon: "rocket", profileId: "p1", color: "#ff6b8b" });
    const s = store.getState();
    const made = s.spaces.find((x) => x.name === "New")!;
    expect(made).toMatchObject({ icon: "rocket", color: "#ff6b8b" });
    const started = Object.values(s.sessions).filter((x) => x.spaceId === made.id);
    expect(started).toHaveLength(1);
    expect(s.pageOverlay).toBeNull();
    const focused = s.items.find((i) => i.id === itemIdOfLeaf(s.layout!, s.focusedLeafId!));
    expect(focused).toMatchObject({ kind: "session", refId: started[0]!.id, spaceId: made.id });
    expect(s.activeSpaceId).toBe(made.id);
    // The keyboard goes with it, the way an open from a list hands it over (SessionPane takes it).
    expect(s.keyboardFor?.sessionId).toBe(started[0]!.id);
    // On the agent last used — the one a new session gets anywhere else.
    expect(api.calls).toContain("createSession:claude");
  });

  it("createSpace's folder is the space's first project and where its session works; its memory is written before the session exists", async () => {
    const store = createAppStore(api); await store.getState().boot();
    await store.getState().createSpace({ name: "Versed 2", icon: "folder", profileId: "p1", folder: "/Users/me/code/versed", memory: "Use pnpm." });
    const made = store.getState().spaces.find((x) => x.name === "Versed 2")!;
    const project = api.data.projects[made.id]?.[0];
    expect(project).toMatchObject({ name: "versed", rootPath: "/Users/me/code/versed" });
    const started = Object.values(store.getState().sessions).find((x) => x.spaceId === made.id)!;
    expect(started.projectId).toBe(project!.id);
    // Before, so the session's first turn reads it: memory is injected when an agent starts.
    const order = api.calls.filter((c) => c.startsWith("setMemory:") || c.startsWith("createSession:"));
    expect(order).toEqual([`setMemory:${made.id}:${"Use pnpm.".length}`, "createSession:claude"]);
  });

  it("createSpace writes no memory document when none was given, or only whitespace", async () => {
    const store = createAppStore(api); await store.getState().boot();
    await store.getState().createSpace({ name: "Plain", icon: "folder", profileId: "p1", memory: "  \n" });
    expect(api.calls.some((c) => c.startsWith("setMemory:"))).toBe(false);
  });

  /* The regression: only the DIALOG path compressed, so a photo DROPPED on the picker went to the
     server at full size and came back refused by its 512KB cap. Compression belongs on the one path
     both entries share. */
  it("compresses an icon before uploading it, whichever way the file arrived", async () => {
    const api = fakeApi({ pickIconImage: { path: "/tmp/huge.png", mime: "image/png", name: "huge.png", size: 1_400_000 } });
    api.compressIconImage = async (path) => { api.calls.push("compressIconImage"); return { path: `${path}.small`, mime: "image/png", name: "huge.png", size: 4_000 }; };
    const store = createAppStore(api); await store.getState().boot();

    await store.getState().uploadIconFile("p1", { path: "/tmp/dropped.png" } as never);
    expect(api.calls).toContain("uploadIconAsset:p1:/tmp/dropped.png.small");

    await store.getState().uploadIconImage("p1");
    expect(api.calls).toContain("uploadIconAsset:p1:/tmp/huge.png.small");
  });

  it("uploads the original when compression fails — the server's cap stays the boundary", async () => {
    const api = fakeApi();
    api.compressIconImage = async () => { throw new Error("no decoder"); };
    const store = createAppStore(api); await store.getState().boot();
    await store.getState().uploadIconFile("p1", { path: "/tmp/dropped.png" } as never);
    expect(api.calls).toContain("uploadIconAsset:p1:/tmp/dropped.png");
  });

  it.each(["generated", "uploaded"] as const)("an in-flight icon refresh cannot erase a newly %s icon", async (kind) => {
    const api = fakeApi({ pickIconImage: { path: "/tmp/icon.png", mime: "image/png", name: "icon.png", size: 4 } });
    const store = createAppStore(api); await store.getState().boot();
    let release!: () => void;
    api.listIconAssets = async (profileId) => {
      api.calls.push(`listIconAssets:${profileId}`);
      const stale = [...(api.data.iconAssets[profileId] ?? [])];
      await new Promise<void>((resolve) => { release = resolve; });
      return stale;
    };

    const refreshing = store.getState().refreshIconAssets("p1");
    const asset = kind === "generated"
      ? await store.getState().generateIcon("p1", "a violet moon")
      : await store.getState().uploadIconImage("p1");
    release(); await refreshing;

    expect(asset).not.toBeNull();
    expect(store.getState().iconAssets.p1?.map((row) => row.id)).toContain(asset!.id);
  });

  it("an in-flight icon refresh cannot resurrect a deleted icon", async () => {
    const doomed = iconAsset("ia-doomed", "p1");
    const api = fakeApi({ iconAssets: { p1: [doomed] } });
    const store = createAppStore(api); await store.getState().boot();
    store.setState({ iconAssets: { p1: [doomed] } });
    let release!: () => void;
    api.listIconAssets = async (profileId) => {
      api.calls.push(`listIconAssets:${profileId}`);
      const stale = [...(api.data.iconAssets[profileId] ?? [])];
      await new Promise<void>((resolve) => { release = resolve; });
      return stale;
    };

    const refreshing = store.getState().refreshIconAssets("p1");
    await store.getState().deleteIconAsset("p1", doomed.id);
    release(); await refreshing;

    expect(store.getState().iconAssets.p1).toEqual([]);
  });

  it("deleteSpace of a space not current keeps the current one; deleting the last space leaves none", async () => {
    const store = createAppStore(api); await store.getState().boot();
    await store.getState().deleteSpace("s2");
    expect(store.getState().activeSpaceId).toBe("s1");
    await store.getState().deleteSpace("s1");
    expect(store.getState().activeSpaceId).toBeNull();
    expect(store.getState().items).toEqual([]);
    expect(allItems(store.getState().layout!)).toEqual([]);
  });

  it("deleteSpace takes what the window showed of it off the screen, and leaves the other space's panes alone", async () => {
    const store = createAppStore(fakeApi({
      spaces: [space("s1", "p1", "Versed", { layout: split("R", "row", [leaf("L1", "a"), leaf("L2", "b")]) }), space("s2", "p1", "Homework")],
      items: { s1: [item("a", "s1", { kind: "session", refId: "sa" })], s2: [item("b", "s2", { kind: "session", refId: "sb" })] },
      sessions: [session("sa", "s1"), session("sb", "s2")],
    }));
    await store.getState().boot();
    expect(allItems(store.getState().layout!)).toEqual(["a", "b"]);
    await store.getState().deleteSpace("s2");
    expect(allItems(store.getState().layout!)).toEqual(["a"]);
    expect(store.getState().items.map((i) => i.id)).toEqual(["a"]);
    expect(store.getState().activeSpaceId).toBe("s1");
  });

  it("reorderSpaces rolls back the optimistic order when the api rejects", async () => {
    const store = createAppStore({ ...api, reorderSpaces: async () => { throw new Error("nope"); } }); await store.getState().boot();
    await expect(store.getState().reorderSpaces(["s2", "s1"])).rejects.toThrow("nope");
    expect(store.getState().spaces.map((s) => s.id)).toEqual(["s1", "s2"]);
  });

  it("deleteSpace: a spaces.changed refresh landing mid-delete still ends on the neighbor", async () => {
    api.data.spaces.push(space("s3", "p1", "Third"));
    const store = createAppStore(api); await store.getState().boot();
    await store.getState().selectSpace("s3");
    // Server removes the row and broadcasts before the delete call resolves; the handler refreshes.
    const store2 = store;
    api.deleteSpace = async (id) => {
      api.data.spaces = api.data.spaces.filter((s) => s.id !== id);
      await store2.getState().refreshSpaces();
      await new Promise((r) => setTimeout(r, 10));
    };
    await store.getState().deleteSpace("s3");
    await new Promise((r) => setTimeout(r, 30));
    expect(store.getState().spaces.map((s) => s.id)).toEqual(["s1", "s2"]);
    // Nothing of it was on screen, so the window lands on its neighbour, as a click on it would.
    expect(store.getState().activeSpaceId).toBe("s2");
  });

  it("refreshSpaces drops a space deleted elsewhere — its items with it — and the current space falls back", async () => {
    api.data.items.s2 = [item("i2", "s2")];
    const store = createAppStore(api); await store.getState().boot();
    await store.getState().selectSpace("s2");
    expect(store.getState().items.map((i) => i.id)).toEqual(["i1", "i2"]);
    api.data.spaces = api.data.spaces.filter((s) => s.id !== "s2");
    await store.getState().refreshSpaces();
    expect(store.getState().activeSpaceId).toBe("s1");
    expect(store.getState().items.map((i) => i.id)).toEqual(["i1"]);
  });

  it("refreshSpaces loads a space that joined the profile, without reloading the rest", async () => {
    const store = createAppStore(api); await store.getState().boot();
    api.data.spaces.push(space("s3", "p1", "Thesis"));
    api.data.items.s3 = [item("i3", "s3")];
    api.calls.length = 0;
    await store.getState().refreshSpaces();
    expect(store.getState().items.map((i) => i.id)).toEqual(["i1", "i3"]);
    expect(api.calls.filter((c) => c.startsWith("listItems:"))).toEqual(["listItems:s3"]);
  });

  it("refreshSpaces hydrates a newly referenced custom icon before publishing the spaces", async () => {
    const api = fakeApi(); const store = createAppStore(api); await store.getState().boot();
    const asset = iconAsset("ia-from-peer", "p1");
    api.data.iconAssets.p1 = [asset];
    api.data.spaces[0] = { ...api.data.spaces[0]!, icon: `asset:${asset.id}` };

    await store.getState().refreshSpaces();

    expect(api.calls).toContain("listIconAssets:p1");
    expect(store.getState().spaces[0]?.icon).toBe(`asset:${asset.id}`);
    expect(store.getState().iconAssets.p1).toEqual([asset]);
  });

  it("each face's palette persists under its own key, leaving the other face and the mode alone", async () => {
    // THE compound-key mutant: fold the palette into ui.theme as "dark:monokai". It reads back fine
    // here and an older build finds a mode it cannot parse where it used to find "dark".
    // THE shared-slot mutant: write both faces on every set. Choosing Monokai for the night would
    // silently replace whatever the user had picked for the day, which is the one thing splitting
    // the selection exists to stop.
    const set: string[] = []; const store = createAppStore({ ...api, setSetting: async (k, v) => { set.push(`${k}=${v}`); } });
    await store.getState().boot();
    await store.getState().setThemeName("dark", "monokai");
    expect(store.getState().themeNames).toEqual({ light: "codex", dark: "monokai" });
    await store.getState().setThemeName("light", "solarized");
    expect(store.getState().themeNames).toEqual({ light: "solarized", dark: "monokai" });
    expect(store.getState().themePref).toBe("system");
    expect(set.filter((k) => k.startsWith("ui.theme"))).toEqual(["ui.themeName.dark=monokai", "ui.themeName.light=solarized"]);
  });

  it("an override is stored per palette and per face, and clearing a role removes it", async () => {
    const set: string[] = []; const store = createAppStore({ ...api, setSetting: async (k, v) => { set.push(`${k}=${JSON.stringify(v)}`); } });
    await store.getState().boot();
    await store.getState().setThemeOverride("one", "dark", { accent: "#f92672" });
    await store.getState().setThemeOverride("one", "dark", { bg: "#101014" });
    // THE clobbering-setter mutant: replace rather than merge. Setting the Background would silently
    // discard the Accent the user set a moment earlier, in a control with no undo.
    expect(store.getState().themeOverrides).toEqual({ "one:dark": { accent: "#f92672", bg: "#101014" } });
    // A different face of the same palette is a different edit.
    await store.getState().setThemeOverride("one", "light", { accent: "#4078f2" });
    expect(Object.keys(store.getState().themeOverrides).sort()).toEqual(["one:dark", "one:light"]);

    // THE undefined-as-a-value mutant: spread the clear in instead of deleting the key. It survives
    // JSON as a missing key on the way out and reads back as unedited — but until the next boot the
    // in-memory record still has the key, so "Reset" shows for an edit that is no longer there.
    await store.getState().setThemeOverride("one", "dark", { accent: undefined });
    expect(store.getState().themeOverrides["one:dark"]).toEqual({ bg: "#101014" });
    await store.getState().setThemeOverride("one", "dark", { bg: undefined });
    expect(store.getState().themeOverrides["one:dark"]).toBeUndefined();

    await store.getState().resetThemeOverride("one", "light");
    expect(store.getState().themeOverrides).toEqual({});
    expect(set.filter((k) => k.startsWith("ui.themeOverrides")).at(-1)).toBe("ui.themeOverrides={}");
  });

  it("boot drops an override that is not a colour rather than letting it reach the derivation", async () => {
    // THE trusted-row mutant: pass the stored object through. `hexToOklch` throws on "blue", inside
    // the layout effect that paints the first frame — a white window with no Settings left to fix it.
    const s = createAppStore({ ...api,
      getSetting: async (k) => (k === "ui.themeOverrides" ? { "one:dark": { accent: "blue", bg: "#101014" }, "cobalt:dark": { bg: "#000000" } } : null) });
    await s.getState().boot();
    expect(s.getState().themeOverrides).toEqual({ "one:dark": { bg: "#101014" } });
  });

  it("contrast persists once per gesture and is clamped on the way in and out", async () => {
    const set: string[] = []; const store = createAppStore({ ...api, setSetting: async (k, v) => { set.push(`${k}=${v}`); } });
    await store.getState().boot();
    expect(store.getState().contrast).toBe(60);
    for (const v of [55, 48, 40]) await store.getState().setContrast(v);
    expect(store.getState().contrast).toBe(40);
    await vi.waitFor(() => expect(set).toContain("ui.contrast=40"));
    expect(set.filter((k) => k.startsWith("ui.contrast="))).toEqual(["ui.contrast=40"]);

    // THE unclamped mutant: store what the caller passed. The slider's min/max is not the guard —
    // this is the store's API, and the derivation's own floors would silently absorb the excess so
    // nothing on screen would ever show that the stored number had stopped meaning anything.
    await store.getState().setContrast(400);
    expect(store.getState().contrast).toBe(100);

    const read = async (v: unknown) => {
      const s = createAppStore({ ...api, getSetting: async (k) => (k === "ui.contrast" ? v : null) });
      await s.getState().boot(); return s.getState().contrast;
    };
    expect(await read(20)).toBe(20);
    expect(await read(-5)).toBe(0);
    expect(await read("high")).toBe(60);
  });

  it("groundAlpha persists once per gesture, and boot clamps whatever it reads back", async () => {
    const set: string[] = []; const store = createAppStore({ ...api, setSetting: async (k, v) => { set.push(`${k}=${v}`); } });
    await store.getState().boot();
    expect(store.getState().groundAlpha).toBe(DEFAULT_GROUND_ALPHA);
    // A drag is many calls; the window follows each one and only the last is written.
    for (const v of [80, 74, 68, 62]) await store.getState().setGroundAlpha(v);
    expect(store.getState().groundAlpha).toBe(62);
    await vi.waitFor(() => expect(set).toContain("ui.groundAlpha=62"));
    expect(set.filter((k) => k.startsWith("ui.groundAlpha="))).toEqual(["ui.groundAlpha=62"]);

    // The range runs to 0 now (11-15), so a 5 is kept as asked. THE unclamped-setter mutant: store
    // whatever the caller passed, and a -20 or a 400 would reach the window as it is.
    await store.getState().setGroundAlpha(5);
    expect(store.getState().groundAlpha).toBe(5);
    await vi.waitFor(() => expect(set).toContain("ui.groundAlpha=5"));
    await store.getState().setGroundAlpha(-20);
    expect(store.getState().groundAlpha).toBe(0);

    const read = async (v: unknown) => {
      const s = createAppStore({ ...api, getSetting: async (k) => (k === "ui.groundAlpha" ? v : null) });
      await s.getState().boot(); return s.getState().groundAlpha;
    };
    expect(await read(64)).toBe(64);
    expect(await read(0)).toBe(0);
    expect(await read(-10)).toBe(0);   // clamped on the way in, not only on the way out
    expect(await read("very")).toBe(DEFAULT_GROUND_ALPHA);  // junk falls back to the default
  });

  it("boot reads a palette per face; garbage and an unknown name both fall back to realm", async () => {
    const stored = async (rows: Record<string, unknown>) => {
      const s = createAppStore({ ...api, getSetting: async (k) => rows[k] ?? null });
      await s.getState().boot(); return s.getState().themeNames;
    };
    expect(await stored({ "ui.themeName.light": "solarized", "ui.themeName.dark": "one" }))
      .toEqual({ light: "solarized", dark: "one" });
    // A home written by a build that shipped a theme this one does not have must not leave the app
    // with a palette it cannot derive.
    expect(await stored({ "ui.themeName.dark": "cobalt" })).toEqual({ light: "codex", dark: "realm" });
    expect(await stored({ "ui.themeName.light": { mode: "x" } })).toEqual({ light: "codex", dark: "realm" });
  });

  it("a home last opened by the single-selection build keeps its palette on the faces that have one", async () => {
    // THE dropped-migration mutant: read only the two new keys. Every user who had chosen a palette
    // is silently returned to Realm on the first launch of this build, with nothing to tell them why.
    const stored = async (legacy: unknown) => {
      const s = createAppStore({ ...api, getSetting: async (k) => (k === "ui.themeName" ? legacy : null) });
      await s.getState().boot(); return s.getState().themeNames;
    };
    expect(await stored("one")).toEqual({ light: "one", dark: "one" });
    // ...and only those faces. Monokai in the light slot is a slot the light window cannot read;
    // it has to become the palette that always has a light face, not a dark window at noon.
    expect(await stored("monokai")).toEqual({ light: "codex", dark: "monokai" });
    expect(await stored("cobalt")).toEqual({ light: "codex", dark: "realm" });
  });

  it("the per-face key wins over the legacy one, and the legacy key is never written again", async () => {
    const set: string[] = [];
    const s = createAppStore({ ...api,
      getSetting: async (k) => ({ "ui.themeName": "gruvbox", "ui.themeName.dark": "nord" })[k] ?? null,
      setSetting: async (k, v) => { set.push(`${k}=${v}`); } });
    await s.getState().boot();
    expect(s.getState().themeNames).toEqual({ light: "gruvbox", dark: "nord" });
    await s.getState().setThemeName("light", "one");
    expect(set.filter((k) => k.startsWith("ui.theme"))).toEqual(["ui.themeName.light=one"]);
  });

  it("newTerminal creates the item, opens it into the focused leaf, persists layout", async () => {
    const store = createAppStore(api);
    await store.getState().boot();
    await store.getState().newTerminal();
    const s = store.getState();
    expect(s.items).toHaveLength(2);
    expect(api.calls.some((c) => c.startsWith("setSetting:ui.view:p1"))).toBe(true);
    const created = s.items.find((i) => i.id !== "i1")!.id;
    expect(allItems(s.layout!)).toEqual([created]); // opened once; i1 stays unopened
    expect(s.focusedLeafId).toBe(findLeafOfItem(s.layout!, created)!.id);
  });

  it("newBrowser creates a browser item and opens it into the focused leaf", async () => {
    const store = createAppStore(api);
    await store.getState().boot();
    await store.getState().newBrowser();
    const s = store.getState();
    expect(api.calls).toContain("createBrowser:s1");
    const created = s.items.find((i) => i.id !== "i1")!;
    expect(created.kind).toBe("browser");
    expect(allItems(s.layout!)).toEqual([created.id]);
    expect(s.focusedLeafId).toBe(findLeafOfItem(s.layout!, created.id)!.id);
  });

  it("the view is saved per profile — never into a space's groups or layout — and a relaunch brings it back", async () => {
    const store = createAppStore(api);
    await store.getState().boot();
    await store.getState().newTerminal();
    await store.getState().splitFocused("row");
    const { layout, focusedLeafId } = store.getState();
    const saved = api.data.settings["ui.view:p1"] as { layout: Layout; focusedItemId: string | null };
    expect(saved.layout).toEqual(layout);
    expect(api.data.spaces.every((sp) => sp.groups === null && sp.layout === null)).toBe(true);
    const relaunched = createAppStore(api);
    await relaunched.getState().boot();
    expect(relaunched.getState().layout).toEqual(layout);
    expect(relaunched.getState().focusedLeafId).toBe(focusedLeafId);
  });

  it("a home upgraded from rooms opens on the active split of the space it was in, focus and all", async () => {
    // Two named splits in Homework, the second on screen with the terminal focused; Versed has its own.
    const groups = { activeGroupId: "01ARZ3NDEKTSV4RRFFQ69G5F02", groups: [
      { id: "01ARZ3NDEKTSV4RRFFQ69G5F01", name: "Main", layout: leaf("La", "a"), zoomedLeafId: null },
      { id: "01ARZ3NDEKTSV4RRFFQ69G5F02", name: "Split 2", layout: split("R", "row", [leaf("Lb", "b"), leaf("Lt", "t")]), zoomedLeafId: null },
    ] };
    const api = fakeApi({
      spaces: [space("s1", "p1", "Versed", { layout: leaf("Lv", "v") }), space("s2", "p1", "Homework", { groups, activeItemId: "t" })],
      items: { s1: [item("v", "s1", { kind: "session", refId: "sv" })],
        s2: [item("a", "s2", { kind: "session", refId: "sa" }), item("b", "s2", { kind: "session", refId: "sb" }), item("t", "s2")] },
      sessions: [session("sv", "s1"), session("sa", "s2"), session("sb", "s2")],
      settings: { "ui.activeSpaceId": "s2" },
    });
    const store = createAppStore(api);
    await store.getState().boot();
    expect(allItems(store.getState().layout!)).toEqual(["b", "t"]);
    expect(itemIdOfLeaf(store.getState().layout, store.getState().focusedLeafId)).toBe("t");
    expect(store.getState().activeSpaceId).toBe("s2");
    // The other split's pane is simply an item of its space again.
    expect(store.getState().items.map((i) => i.id)).toContain("a");
    // Written straight back, so the migration happens once — and the groups are only ever read.
    expect((api.data.settings["ui.view:p1"] as { layout: Layout }).layout).toEqual(store.getState().layout);
    expect(api.data.spaces[1]!.groups).toBe(groups);
  });

  it("deleteItem deletes the item (server closes the pty), removes it from the layout, disposes the local terminal", async () => {
    const store = createAppStore(api);
    await store.getState().boot();
    await store.getState().openItem("i1");
    await store.getState().splitFocused("row");
    await store.getState().newTerminal(); // a second pane, so this delete is not a close-to-empty
    const before = api.calls.filter((c) => c.startsWith("setSetting:ui.view:p1")).length;
    await store.getState().deleteItem("i1");
    expect(store.getState().items.map((i) => i.id)).not.toContain("i1");
    expect(allItems(store.getState().layout!)).not.toContain("i1");
    expect(api.calls).toContain("deleteItem:i1");
    expect(api.disposed).toEqual(["i1"]);
    // deleteItem delegates the layout write entirely to closeFromLayout — exactly one persist, not two.
    expect(api.calls.filter((c) => c.startsWith("setSetting:ui.view:p1")).length).toBe(before + 1);
  });

  it("closeFromLayout removes the item from the layout only — no server delete, no dispose, item kept", async () => {
    const store = createAppStore(api);
    await store.getState().boot();
    await store.getState().openItem("i1");
    await store.getState().splitFocused("row");
    await store.getState().newTerminal(); // a second pane, so this close is not a close-to-empty
    expect(allItems(store.getState().layout!)).toContain("i1");
    const persists = api.calls.filter((c) => c.startsWith("setSetting:ui.view:p1")).length;
    await store.getState().closeFromLayout("i1");
    expect(allItems(store.getState().layout!)).not.toContain("i1");
    expect(store.getState().items.map((i) => i.id)).toContain("i1"); // back in the SPACE group
    expect(api.calls.filter((c) => c.startsWith("deleteItem"))).toEqual([]);
    expect(api.disposed).toEqual([]);
    expect(api.calls.filter((c) => c.startsWith("setSetting:ui.view:p1")).length).toBe(persists + 1); // the close itself persisted
  });

  /**
   * Which of the two ways a browser pane can leave the screen ends its native view. Only one does:
   * the view is a whole renderer process holding a live page, and a space switch is not a close.
   */
  describe("a browser's native view outlives the space, not the close", () => {
    const openBrowser = async (store: ReturnType<typeof createAppStore>) => {
      api.data.items["s1"]!.push(item("i9", "s1", { kind: "browser", title: "web", refId: "b9" }));
      await store.getState().refreshItems();
      await store.getState().openItem("i9");
    };

    it("switching space leaves the view alone — the page keeps running off screen", async () => {
      const store = createAppStore(api);
      await store.getState().boot();
      await openBrowser(store);
      await store.getState().selectSpace("s2");
      expect(store.getState().activeSpaceId).toBe("s2");
      expect(api.destroyedBrowserViews).toEqual([]);
    });

    it("closing the pane destroys the view — the one act that means the user is done with it", async () => {
      const store = createAppStore(api);
      await store.getState().boot();
      await openBrowser(store);
      await store.getState().closeFromLayout("i9");
      expect(api.destroyedBrowserViews).toEqual(["b9"]);
    });

    it("deleting the item destroys the view too", async () => {
      const store = createAppStore(api);
      await store.getState().boot();
      await openBrowser(store);
      await store.getState().deleteItem("i9");
      expect(api.destroyedBrowserViews).toEqual(["b9"]);
    });

    it("a browser closed somewhere else has its view destroyed here too", async () => {
      // An agent or another window closing it never went through this window's close path, which was
      // the only thing that shut the page down.
      const store = createAppStore(api);
      await store.getState().boot();
      await openBrowser(store);
      store.getState().applyBrowserClosed("b9");
      expect(api.destroyedBrowserViews).toEqual(["b9"]);
    });

    it("the driving signal survives the switch too — the dot is there on the way back", async () => {
      const store = createAppStore(api);
      await store.getState().boot();
      await openBrowser(store);
      store.getState().applyBrowserDriving({ browserId: "b9", driving: true });
      await store.getState().selectSpace("s2");
      await store.getState().selectSpace("s1");
      expect(store.getState().browserDriving["b9"]).toBe(true);
    });

    it("closing a pane that is not a browser destroys no view", async () => {
      const store = createAppStore(api);
      await store.getState().boot();
      await store.getState().openItem("i1");
      await store.getState().closeFromLayout("i1");
      expect(api.destroyedBrowserViews).toEqual([]);
    });
  });

  describe("agent-opened panes arrive beside, never replacing (live-found deadlock)", () => {

    it("re-focuses an already-open item instead of splitting again", async () => {
      const store = createAppStore(api);
      await store.getState().boot();
      await store.getState().openItem("i1");
      await store.getState().openItemBeside("i1");
      expect(store.getState().layout!.type).toBe("leaf");
    });

    it("the documents button opens BESIDE the session, instead of taking its pane", async () => {
      /* The complaint: pressing Documents from a session replaced the session, leaving the back
         button as the only way home. It is pressed to read something ALONGSIDE the session — the
         browser button two along has opened beside since it existed, and this is the same gesture.
         The mutant: drop the flag at the call site and the session is evicted again. */
      const store = createAppStore(api);
      await store.getState().boot();
      await store.getState().openItem("i1");
      await store.getState().openDocuments(null, null, true);
      const open = allItems(store.getState().layout!);
      expect(open).toContain("i1");
      expect(open.length).toBe(2);
    });

  });

  describe("dispatch (Plan 13 W2)", () => {
    const wtEnv = { id: "envX", spaceId: "s1", path: "/wt", branch: "realm/wt", kind: "worktree" as const, portBlockStart: null, createdAt: 0, updatedAt: 0 };
    const seeded = () => fakeApi({
      items: { s1: [item("it1", "s1", { kind: "session", refId: "se1" })] },
      environments: { s1: [wtEnv] },
      sessions: [session("se1", "s1", { agentKind: "fake", model: "m1", effort: "high", permissionMode: "acceptEdits", environmentId: "envX", cwd: "/wt" })],
    });

    it("creates the session with the composer's setup verbatim (worktree env included), sends the draft, clears it, and never moves focus", async () => {
      const a = seeded();
      const store = createAppStore(a);
      await store.getState().boot();
      await store.getState().openItem("it1");
      const focusedBefore = store.getState().focusedLeafId;
      store.getState().setDraft("se1", "go fix the parser");
      store.setState({ pendingAttachments: { se1: [{ path: "/x/a.png", mime: "image/png", name: "a.png", size: 1 }] } });
      await store.getState().dispatchDraft("se1");
      const created = a.data.sessions.find((s) => s.dispatchedBy?.kind === "user-dispatch")!;
      expect(created).toBeDefined();
      expect(created.dispatchedBy).toEqual({ kind: "user-dispatch", sessionId: null });
      // Inheritance, verbatim: agent, model, effort, permission mode, and the under-strip's
      // environment — which is how "dispatch into the worktree the selector says" works.
      expect(created.agentKind).toBe("fake");
      expect(created.model).toBe("m1");
      expect(created.permissionMode).toBe("acceptEdits");
      expect(created.environmentId).toBe("envX");
      expect(created.cwd).toBe("/wt");
      // The draft went to the NEW session, attachments included.
      expect(a.sent).toEqual([{ id: created.id, text: "go fix the parser", attachments: [{ path: "/x/a.png", mime: "image/png" }] }]);
      // …and cleared exactly as a normal send (the double-send mutant).
      const st = store.getState();
      expect(st.drafts["se1"]).toBe("");
      expect(st.pendingAttachments["se1"]).toEqual([]);
      // The pane arrived BESIDE; focus never moved (the focus-steal mutant).
      expect(st.focusedLeafId).toBe(focusedBefore);
      const open = allItems(st.layout!);
      expect(open).toContain("it1");
      const newItem = st.items.find((i) => i.kind === "session" && i.refId === created.id)!;
      expect(open).toContain(newItem.id);
      // Dispatching again with the now-empty draft is a no-op: nothing new, nothing re-sent.
      await store.getState().dispatchDraft("se1");
      expect(a.sent).toHaveLength(1);
      expect(a.data.sessions.filter((s) => s.dispatchedBy !== null)).toHaveLength(1);
    });

    it("a rejected send leaves the draft in the composer — the user still has their words", async () => {
      const a = seeded();
      const store = createAppStore(a);
      await store.getState().boot();
      store.getState().setDraft("se1", "precious words");
      a.sendMessage = async () => { throw new Error("boom"); };
      await expect(store.getState().dispatchDraft("se1")).rejects.toThrow("boom");
      expect(store.getState().drafts["se1"]).toBe("precious words");
    });

    it("openItemBesideQuiet leaves an already-open item — and the focus — entirely alone", async () => {
      const store = createAppStore(api);
      await store.getState().boot();
      await store.getState().openItem("i1");
      const focused = store.getState().focusedLeafId;
      await store.getState().openItemBesideQuiet("i1");
      expect(store.getState().layout!.type).toBe("leaf"); // no gratuitous split
      expect(store.getState().focusedLeafId).toBe(focused);
    });
  });

  describe("review slice (Plan 13 W3)", () => {
    const verdict = { environmentId: "env1", sessionId: "01ARZ3NDEKTSV4RRFFQ69G5RV1", sessionTitle: "Review: fix-login",
      outcome: "done" as const, text: "Verdict: refuted — src/a.ts:3", createdAt: 1 };

    it("requestReview arms the in-flight flag; the verdict's broadcast lands it and disarms; dismiss clears", async () => {
      const store = createAppStore(api);
      await store.getState().boot();
      await store.getState().requestReview("env1");
      expect(api.calls).toContain("requestReview:env1");
      expect(store.getState().reviewing["env1"]).toBe(true);
      store.getState().applyReviewChanged({ environmentId: "env1", review: verdict });
      expect(store.getState().reviews["env1"]).toEqual(verdict);
      expect(store.getState().reviewing["env1"]).toBeUndefined();
      await store.getState().dismissReview("env1");
      expect(api.calls).toContain("dismissReview:env1");
      expect(store.getState().reviews["env1"]).toBeNull();
    });

    it("refreshReview reads the persisted verdict (the reload-keeps-it half); a refused request drops the flag", async () => {
      api.data.reviews["env1"] = verdict;
      const store = createAppStore(api);
      await store.getState().boot();
      await store.getState().refreshReview("env1");
      expect(store.getState().reviews["env1"]).toEqual(verdict);
      api.requestReview = async () => { throw new Error("a review of this checkout is already running"); };
      await expect(store.getState().requestReview("env2")).rejects.toThrow(/already running/);
      expect(store.getState().reviewing["env2"]).toBeUndefined();
    });
  });

  describe("closing the last pane", () => {
    it("opens a fresh session rather than leaving an empty layout", async () => {
      const store = createAppStore(api);
      await store.getState().boot();
      await store.getState().openItem("i1");
      await store.getState().closeFromLayout("i1");
      // The closed item is gone from the layout but a new session took its place.
      const open = allItems(store.getState().layout!);
      expect(open).toHaveLength(1);
      expect(open).not.toContain("i1");
      expect(api.calls.filter((c) => c.startsWith("createSession"))).toHaveLength(1);
      expect(store.getState().items.map((i) => i.id)).toContain("i1"); // close is not delete
    });

    it("uses the last-used agent, like every other create path", async () => {
      const store = createAppStore(api);
      await store.getState().boot();
      await store.getState().setDefaultAgent("codex");
      await store.getState().openItem("i1");
      await store.getState().closeFromLayout("i1");
      expect(api.calls).toContain("createSession:codex");
    });

    it("deleting the last item also lands in a fresh session", async () => {
      const store = createAppStore(api);
      await store.getState().boot();
      await store.getState().openItem("i1");
      await store.getState().deleteItem("i1");
      expect(allItems(store.getState().layout!)).toHaveLength(1);
      expect(api.calls.filter((c) => c.startsWith("createSession"))).toHaveLength(1);
    });

    it("closing a pane that is not the last one creates nothing", async () => {
      const store = createAppStore(api);
      await store.getState().boot();
      await store.getState().openItem("i1");
      await store.getState().splitFocused("row");
      await store.getState().newTerminal();
      await store.getState().closeFromLayout("i1");
      expect(api.calls.filter((c) => c.startsWith("createSession"))).toEqual([]);
    });

    it("a reconcile that empties the layout does not manufacture a session", async () => {
      // The guard that matters: reconcileLayout prunes items the server no longer reports, and a
      // hiccup there must not spawn sessions. Only the deliberate close path creates.
      const store = createAppStore(api);
      await store.getState().boot();
      await store.getState().openItem("i1");
      api.data.items["s1"] = [];               // the item vanished server-side
      await store.getState().refreshItems();
      expect(allItems(store.getState().layout!)).toEqual([]);
      expect(api.calls.filter((c) => c.startsWith("createSession"))).toEqual([]);
    });
  });

  it("the view splits for as long as there is room, and no further", async () => {
    const store = createAppStore(api);
    await store.getState().boot();
    // Two panes wide, one tall.
    store.setState({ viewRoom: { width: 2 * PANE_MIN.width + PANE_DIVIDER, height: PANE_MIN.height } });
    await store.getState().newTerminal();
    await store.getState().splitFocused("row");
    const two = store.getState().layout;
    const focus = store.getState().focusedLeafId;
    // THE MUTANT: let the split grow past the room — a third column squeezed below every pane's floor.
    await store.getState().splitFocused("row");
    await store.getState().splitFocused("col");
    expect(store.getState().layout).toBe(two);
    expect(store.getState().focusedLeafId).toBe(focus);
    // Room for more is room for more: a count was never the limit.
    store.setState({ viewRoom: { width: 4 * PANE_MIN.width + 3 * PANE_DIVIDER, height: 2 * PANE_MIN.height + PANE_DIVIDER } });
    await store.getState().splitFocused("row");
    await store.getState().splitFocused("row");
    await store.getState().splitFocused("col");
    expect(primaryLeaves(store.getState().layout!)).toHaveLength(5);
  });

  it("linkProject adds a project to the active space", async () => {
    const store = createAppStore(api);
    await store.getState().boot();
    await store.getState().linkProject("/tmp/versed");
    expect(store.getState().projects.map((p) => p.name)).toEqual(["versed"]);
  });

  it("pickAndLinkProject uses the picker; a cancelled picker links nothing", async () => {
    const store = createAppStore(api);
    await store.getState().boot();
    await store.getState().pickAndLinkProject();
    expect(store.getState().projects.map((p) => p.rootPath)).toEqual(["/tmp/picked-repo"]);
    api.pickFolder = async () => null;
    await store.getState().pickAndLinkProject();
    expect(store.getState().projects).toHaveLength(1);
  });

  describe("splitNewSession — Split right / down makes a session, not an empty pane", () => {
    const wide = { width: 8 * PANE_MIN.width + 7 * PANE_DIVIDER, height: 2 * PANE_MIN.height + PANE_DIVIDER };
    /** Session se1 (item i9, space s1) alone on screen and focused. */
    const oneSession = async () => {
      api = fakeApi({
        items: { s1: [item("i9", "s1", { kind: "session", title: "A", refId: "se1" }), item("i8", "s1", { kind: "session", title: "B", refId: "se2" })], s2: [item("w2", "s2", { kind: "terminal", title: "T" })] },
        sessions: [session("se1", "s1"), session("se2", "s1")],
      });
      const store = createAppStore(api);
      await store.getState().boot();
      await store.getState().openItem("i9");
      store.setState({ viewRoom: wide });
      return store;
    };
    const created = () => api.calls.filter((c) => c.startsWith("createSession"));
    /** The item of the session `createSession` made last. */
    const newItem = () => api.data.items.s1!.concat(api.data.items.s2 ?? []).find((i) => i.kind === "session" && i.id !== "i9" && i.id !== "i8")!;

    it("splits right of the focused session with a NEW session, and focuses it", async () => {
      // THE MUTANTS: calling splitFocused (an empty pane, no session), and opening without the edge
      // (the new session REPLACES the focused one instead of standing beside it).
      const store = await oneSession();
      await store.getState().splitNewSession("row");
      expect(created()).toEqual(["createSession:claude"]);
      const l = store.getState().layout!;
      expect(l.type === "split" && l.dir).toBe("row");
      expect(primaryLeaves(l).map((p) => p.itemId)).toEqual(["i9", newItem().id]);
      expect(store.getState().focusedLeafId).toBe(findLeafOfItem(l, newItem().id)!.id);
      // …with the keyboard in its prompter (THE MUTANT: a split that leaves the caret behind).
      expect(store.getState().keyboardFor?.sessionId).toBe(newItem().refId);
    });

    it("split down puts it below", async () => {
      // THE MUTANT: a hard-coded "right".
      const store = await oneSession();
      await store.getState().splitNewSession("col");
      const l = store.getState().layout!;
      expect(l.type === "split" && l.dir).toBe("col");
      expect(primaryLeaves(l).map((p) => p.itemId)).toEqual(["i9", newItem().id]);
    });

    it("a refused split says why and creates no session", async () => {
      // THE MUTANT: create first, ask for room after — a refused split leaves an orphan session.
      const store = await oneSession();
      store.setState({ viewRoom: { width: PANE_MIN.width, height: PANE_MIN.height } });
      const before = store.getState().layout;
      await store.getState().splitNewSession("row");
      expect(created()).toEqual([]);
      expect(store.getState().layout).toBe(before);
      expect(store.getState().toasts.map((t) => t.text)).toEqual([store.getState().splitRefusal("row")]);
    });

    it("is made in the anchor pane's space, not the window's current one", async () => {
      // THE MUTANT: no spaceId, which sends the session to whichever space is current. They differ
      // when nothing is focused: the anchor is the first pane, the current space the last one visited.
      const store = await oneSession();
      store.setState({ focusedLeafId: null, lastSpaceByProfile: { p1: "s2" } });
      expect(store.getState().activeSpaceId).toBe("s2");
      await store.getState().splitNewSession("row");
      expect(newItem().spaceId).toBe("s1");
      expect(primaryLeaves(store.getState().layout!).map((p) => p.itemId)).toEqual(["i9", newItem().id]);
    });

    it("from a side-panel tab, anchors on that tab's session", async () => {
      // THE MUTANT: anchoring on the panel leaf itself — the new session would land beside whatever
      // pane `openItemAt` reaches for, not beside the session the tab belongs to.
      const store = await oneSession();
      await store.getState().openItemAt("i8", findLeafOfItem(store.getState().layout!, "i9")!.id, "right"); // [se1 | se2]
      store.getState().focusLeaf(findLeafOfItem(store.getState().layout!, "i9")!.id);
      await store.getState().newTab(); // a tab in se1's panel, focused
      const panelLeaf = store.getState().focusedLeafId!;
      expect(findSidePane(store.getState().layout!, "i9")?.id).toBe(panelLeaf);
      await store.getState().splitNewSession("row");
      const l = store.getState().layout!;
      const order = primaryLeaves(l).map((p) => p.itemId);
      expect(order).toEqual(["i9", newItem().id, "i8"]);
      expect(findSidePane(l, "i9")).not.toBeNull();
    });

    it("⌘N and an empty pane's New session hand the new session's prompter the keyboard", async () => {
      // THE MUTANT: the handoff kept to the split — ⌘N and the button would leave the caret behind.
      const store = await oneSession();
      await store.getState().newSessionInstant();
      expect(store.getState().keyboardFor?.sessionId).toBe(newItem().refId);
      await store.getState().splitFocused("row");
      const empty = store.getState().focusedLeafId!;
      await store.getState().newSessionInstant(empty);
      const filled = findLeaf(store.getState().layout!, empty)!;
      const made = store.getState().items.find((i) => i.id === filled.itemId)!;
      expect(made.kind).toBe("session");
      expect(store.getState().keyboardFor?.sessionId).toBe(made.refId);
    });

    it("into an empty pane fills it rather than splitting it", async () => {
      const store = await oneSession();
      await store.getState().splitFocused("row"); // an empty pane, focused
      await store.getState().splitNewSession("row");
      expect(primaryLeaves(store.getState().layout!).map((p) => p.itemId)).toEqual(["i9", newItem().id]);
    });

    it("with no space to make a session in, still splits — an empty pane", async () => {
      // THE MUTANT: returning on no space — the key would do nothing at all.
      api = fakeApi({ spaces: [] });
      const store = createAppStore(api);
      await store.getState().boot();
      store.setState({ viewRoom: wide, layout: leaf("E", null), focusedLeafId: "E" });
      await store.getState().splitNewSession("row");
      expect(created()).toEqual([]);
      expect(primaryLeaves(store.getState().layout!)).toHaveLength(2);
    });
  });

  describe("create race: items.changed refresh lands before terminals.create resolves", () => {
    it("newTerminal after splitFocused lands the item exactly once, in the fresh leaf", async () => {
      const store = createAppStore(api);
      await store.getState().boot();
      await store.getState().openItem("i1");
      const originalLeaf = store.getState().focusedLeafId!;
      await store.getState().splitFocused("row");
      const freshLeaf = store.getState().focusedLeafId!;
      api.delays["createTerminal"] = 20;
      // The event handler refreshes items before create resolves; prune-only reconcile must not force-open.
      api.onCreateTerminal = () => { void store.getState().refreshItems(); };
      await store.getState().newTerminal();
      const l = store.getState().layout!;
      expect(l.type).toBe("split");
      const newId = store.getState().items.find((i) => i.id !== "i1")!.id;
      expect(allItems(l).filter((t) => t === newId)).toHaveLength(1);
      expect(findLeafOfItem(l, newId)!.id).toBe(freshLeaf);
      expect(findLeafOfItem(l, "i1")!.id).toBe(originalLeaf);
    });

    it("newTerminal into a target leaf still opens the item exactly once, there", async () => {
      const store = createAppStore(api);
      await store.getState().boot();
      await store.getState().newTerminal();
      await store.getState().splitFocused("row");
      const l0 = store.getState().layout!; if (l0.type !== "split") throw new Error();
      const secondLeaf = l0.children[1]!.id;
      api.delays["createTerminal"] = 20;
      api.onCreateTerminal = () => { void store.getState().refreshItems(); };
      await store.getState().newTerminal(secondLeaf);
      const l = store.getState().layout!;
      const newId = store.getState().items.at(-1)!.id;
      expect(allItems(l).filter((t) => t === newId)).toHaveLength(1);
      expect(findLeafOfItem(l, newId)!.id).toBe(secondLeaf);
      expect(store.getState().focusedLeafId).toBe(secondLeaf);
    });
  });

  describe("staleness guards", () => {
    /** The four lists a space is read with, as this space's calls name them. */
    const spaceReads = (sid: string) => api.calls.filter((c) => new RegExp(`^list(Items|Projects|Environments|Sessions):${sid}$`).test(c)).sort();
    const READ = (sid: string) => [`listEnvironments:${sid}`, `listItems:${sid}`, `listProjects:${sid}`, `listSessions:${sid}`];

    it("boot reads only the space the window lands in; another is read the first time it is switched to, and never again", async () => {
      api.data.items["s2"] = [item("i2", "s2")];
      const store = createAppStore(api);
      await store.getState().boot();
      // THE MUTANT: boot reads every space of the profile, as it did when all of them were held at once.
      expect(spaceReads("s1")).toEqual(READ("s1"));
      expect(spaceReads("s2")).toEqual([]);
      expect(store.getState().items.map((i) => i.id)).toEqual(["i1"]);
      await store.getState().selectSpace("s2");
      expect(spaceReads("s2")).toEqual(READ("s2"));
      expect(store.getState().items.map((i) => i.id)).toEqual(["i1", "i2"]);
      api.calls.length = 0;
      // THE MUTANT: a space read again on every switch, as a room switch did.
      await Promise.all([store.getState().selectSpace("s1"), store.getState().selectSpace("s2")]);
      expect(api.calls.filter((c) => /^list(Items|Projects|Environments|Sessions):/.test(c))).toEqual([]);
      expect(allItems(store.getState().layout!)).toEqual([]); // nothing force-opened
    });

    it("a refresh of every space reads the spaces the window holds, not the ones it has not opened", async () => {
      api.data.items["s2"] = [item("i2", "s2")];
      const store = createAppStore(api);
      await store.getState().boot();
      api.calls.length = 0;
      await Promise.all([store.getState().refreshItems(), store.getState().refreshSessions(), store.getState().refreshEnvironments(), store.getState().refreshProjects()]);
      expect(spaceReads("s1")).toEqual(READ("s1"));
      expect(spaceReads("s2")).toEqual([]);
    });

    it("a view left with a pane of another space reads that space at boot, so the pane comes back", async () => {
      api.data.items["s2"] = [item("i2", "s2")];
      api.data.settings["ui.view:p1"] = { v: 1, layout: { type: "split", id: "sp", dir: "row", sizes: [50, 50], children: [leaf("l1", "i1"), leaf("l2", "i2")] },
        zoomedLeafId: null, sidePanes: {}, focusedItemId: "i1" };
      const store = createAppStore(api);
      await store.getState().boot();
      // THE MUTANT: restore the view with only the landing space read, and the prune takes i2 off the screen.
      expect(allItems(store.getState().layout!)).toEqual(["i1", "i2"]);
      expect(spaceReads("s2")).toEqual(READ("s2"));
    });

    it("a remembered side pane of a session in a space not read yet is kept, and judged once it is read", async () => {
      api.data.spaces.push(space("s3", "p1", "Errands"));
      api.data.items["s2"] = [item("i2", "s2", { kind: "session", refId: "se2" }), item("w2", "s2", { kind: "browser" })];
      api.data.settings["ui.view:p1"] = { v: 1, layout: leaf("l1", "i1"), zoomedLeafId: null,
        sidePanes: { i2: { tabs: ["w2", "gone"], itemId: "w2" } }, focusedItemId: "i1" };
      const store = createAppStore(api);
      await store.getState().boot();
      await store.getState().refreshItems();
      // THE MUTANT: judge it against the landing space's rows alone, and the session's tabs are forgotten.
      expect(store.getState().view!.sidePanes).toEqual({ i2: { tabs: ["w2", "gone"], itemId: "w2" } });
      // Read, its session opens with the tab it kept, and the one that is gone is dropped.
      await store.getState().selectSpace("s2");
      await store.getState().openItem("i2");
      expect(allItems(store.getState().layout!).sort()).toEqual(["i2", "w2"]);
    });

    it("a page about a space not read yet reads it", async () => {
      api.data.items["s2"] = [item("i2", "s2")];
      const store = createAppStore(api);
      await store.getState().boot();
      // THE MUTANT: read a space only from selectSpace; its Overview then lists nothing it has.
      store.getState().openSpacePage("s2");
      await new Promise((r) => setTimeout(r, 20));
      expect(store.getState().heldSpaces).toEqual(["s1", "s2"]);
      expect(store.getState().items.map((i) => i.id)).toEqual(["i1", "i2"]);
    });

    it("a row of a space not read yet opens by reading that space alone, from any list", async () => {
      api.data.spaces.push(space("s3", "p1", "Errands"));
      api.data.items["s2"] = [item("i2", "s2", { kind: "session", refId: "se2" }), item("d2", "s2", { kind: "documents" })];
      api.data.sessions.push(session("se2", "s2"));
      const store = createAppStore(api);
      await store.getState().boot();
      await store.getState().refreshAllItems();
      // THE MUTANTS: open without reading its space (the pane has no row), or read every space for it.
      await store.getState().openItem("d2");
      expect(allItems(store.getState().layout!)).toContain("d2");
      expect(spaceReads("s2")).toEqual(READ("s2"));
      expect(spaceReads("s3")).toEqual([]);
    });

    it("a session or an item revealed in a space not read yet reads that space, and opens", async () => {
      api.data.spaces.push(space("s3", "p1", "Errands"));
      api.data.items["s2"] = [item("i2", "s2", { kind: "session", refId: "se2" })];
      api.data.items["s3"] = [item("d3", "s3", { kind: "documents" })];
      api.data.sessions.push(session("se2", "s2"));
      const store = createAppStore(api);
      await store.getState().boot();
      // THE MUTANT: look for its row before its space is read, and the jump lands nowhere.
      expect(await store.getState().revealSession("se2", "s2")).toBe(true);
      expect(allItems(store.getState().layout!)).toContain("i2");
      expect(spaceReads("s3")).toEqual([]);
      await store.getState().revealItem("d3", "s3");
      expect(allItems(store.getState().layout!)).toContain("d3");
    });

    it("a switch into a space not read yet reads the log of the session it comes back to alongside the space", async () => {
      api.data.items["s2"] = [item("i2", "s2", { kind: "session", refId: "se2" })];
      api.data.sessions.push(session("se2", "s2", { lastEventSeq: 1 }));
      api.data.settings["ui.spaceScreens:p1"] = { s2: { itemId: "i2", page: null } };
      const store = createAppStore(api);
      await store.getState().boot();
      await store.getState().refreshAllItems();
      api.delays["listItems:s2"] = 40;
      const going = store.getState().selectSpace("s2");
      await new Promise((r) => setTimeout(r, 10));
      // THE MUTANT: the log is read only once the space's lists are back, so the pane waits on both in turn.
      expect(store.getState().heldSpaces).not.toContain("s2");
      expect(api.calls).toContain("sessionTail:se2");
      await going;
      expect(allItems(store.getState().layout!)).toContain("i2");
      expect(api.calls.filter((c) => c === "sessionTail:se2")).toHaveLength(1);
    });

    it("an item of a space not read yet opens once its space is read", async () => {
      api.data.items["s2"] = [item("i2", "s2")];
      const store = createAppStore(api);
      await store.getState().boot();
      // THE MUTANT: open it without reading its space; the pane has no row and is pruned.
      await store.getState().openItem("i2");
      expect(allItems(store.getState().layout!)).toContain("i2");
      expect(store.getState().activeSpaceId).toBe("s2");
      expect(store.getState().heldSpaces).toEqual(["s1", "s2"]);
    });

    it("switching profile twice quickly ends on the second's work only: slow answers for the first are dropped", async () => {
      const api = fakeApi({
        profiles: [profile("p1", "A"), profile("p2", "B"), profile("p3", "C")],
        spaces: [space("s1", "p1", "A"), space("s2", "p2", "B"), space("s3", "p3", "C")],
        items: { s1: [item("i1", "s1")], s2: [item("i2", "s2")], s3: [item("i3", "s3")] },
        projects: { s2: [{ id: "pr2", spaceId: "s2", name: "b", rootPath: "/b", defaultBranch: "main", createdAt: 0, updatedAt: 0 }] },
      });
      const store = createAppStore(api);
      await store.getState().boot();
      api.delays["listItems:s2"] = 30; api.delays["listProjects:s2"] = 30;
      const a = store.getState().selectProfile("p2");
      const b = store.getState().selectProfile("p3");
      await Promise.all([a, b]);
      await new Promise((r) => setTimeout(r, 60));
      expect(store.getState().activeProfileId).toBe("p3");
      expect(store.getState().items.map((i) => i.id)).toEqual(["i3"]);
      expect(store.getState().projects).toEqual([]);
    });
  });

  describe("stale reconcile / spontaneous persist guards", () => {
    /** Replace listItems for one call with a promise that snapshots the space's items NOW (like a real
     *  server serializing at query time) but resolves only when released — an out-of-order response. */
    const gateNextListItems = () => {
      let release!: () => void;
      const gate = new Promise<void>((r) => { release = r; });
      const base = api.listItems;
      let first = true;
      api.listItems = async (sid) => {
        if (!first) return base(sid);
        first = false;
        const snap = [...(api.data.items[sid] ?? [])];
        await gate;
        return snap;
      };
      return release;
    };

    it("a stale listItems response resolving after newTerminal opened the item does not prune it", async () => {
      const store = createAppStore(api);
      await store.getState().boot();
      await store.getState().openItem("i1");
      await store.getState().splitFocused("row");
      // An items refresh is in flight (e.g. items.changed handler); its response predates the terminal
      // creation and — the Api makes no ordering promise — resolves after adoptItem opened the new item.
      const release = gateNextListItems();
      const stale = store.getState().refreshItems(); // snapshots [i1]
      await store.getState().newTerminal();          // creates + opens the new item via a fresh fetch
      const fresh = store.getState().items.map((i) => i.id);
      const newId = fresh.find((id) => id !== "i1")!;
      expect(allItems(store.getState().layout!)).toContain(newId);
      release(); await stale; await tick();
      // The stale response must be dropped: nothing pruned, items not rolled back.
      expect(allItems(store.getState().layout!)).toContain(newId);
      expect(allItems(store.getState().layout!)).toContain("i1");
      expect(store.getState().items.map((i) => i.id)).toEqual(fresh);
    });

    it("an older listItems response resolving after a newer one is dropped (newest fetch wins)", async () => {
      const store = createAppStore(api);
      await store.getState().boot();
      const release = gateNextListItems();
      const stale = store.getState().refreshItems(); // snapshots [i1]
      api.data.items.s1!.push(item("i2", "s1"));     // server-side change (items.changed follows)
      await store.getState().refreshItems();         // newer fetch applies [i1, i2]
      await store.getState().openItem("i2");
      release(); await stale; await tick();
      expect(store.getState().items.map((i) => i.id)).toEqual(["i1", "i2"]);
      expect(allItems(store.getState().layout!)).toEqual(["i2"]); // not pruned by the stale response
    });

    it("a refresh another overtook prunes with the list that won, not the one it was holding", async () => {
      // THE MUTANT: answer an overtaken fetch with nothing — its refresh then prunes with the list from
      // before both, and takes off the screen what was opened ahead of its row, the newer fetch's to bring.
      const store = createAppStore(api);
      await store.getState().boot();
      const releaseOld = gateNextListItems();
      const older = store.getState().refreshItems();  // snapshots [i1]
      api.data.items.s1!.push(item("i2", "s1"));      // created server-side…
      const releaseNew = gateNextListItems();
      const newer = store.getState().refreshItems();  // …and fetched again: snapshots [i1, i2], held
      await store.getState().openItem("i2");          // on screen ahead of its row, as an agent's pane is
      releaseOld(); await tick(); await tick();       // the older answer lands first
      expect(allItems(store.getState().layout!)).toContain("i2");
      releaseNew(); await Promise.all([older, newer]); await tick();
      expect(store.getState().items.map((i) => i.id)).toEqual(["i1", "i2"]);
      expect(allItems(store.getState().layout!)).toContain("i2");
    });

    it("nothing is written while the view is still loading — and a stored view is read, not rewritten", async () => {
      api.data.settings["ui.view:p1"] = { v: 1, layout: { type: "split", id: "sp", dir: "col", sizes: [40, 60], children: [leaf("l1", "i1"), leaf("l2", null)] },
        zoomedLeafId: null, sidePanes: {}, focusedItemId: "i1" };
      api.delays["listItems:s1"] = 30;
      const store = createAppStore(api);
      const booting = store.getState().boot();
      await tick();
      store.getState().resizeSplit("sp", [33.33, 66.67]); // an echo with nothing under it yet
      await booting;
      await new Promise((r) => setTimeout(r, PERSIST_DEBOUNCE_MS + 50));
      expect(api.calls.filter((c) => c.startsWith("setSetting:ui.view:"))).toEqual([]); // no action → no write
      const l = store.getState().layout!; if (l.type !== "split") throw new Error("expected split");
      expect(l.sizes).toEqual([40, 60]);
    });

  });

  describe("resizeSplit", () => {
    it("updates sizes functionally, ignores unchanged sizes, and persists once after the debounce", async () => {
      const store = createAppStore(api);
      await store.getState().boot();
      await store.getState().newTerminal();
      await store.getState().splitFocused("row");
      const splitId = store.getState().layout!.id;
      const before = api.calls.filter((c) => c.startsWith("setSetting:ui.view:")).length;
      vi.useFakeTimers();
      store.getState().resizeSplit(splitId, [50, 50]); // initial onLayout with unchanged sizes → no-op
      expect(api.calls.filter((c) => c.startsWith("setSetting:ui.view:")).length).toBe(before);
      store.getState().resizeSplit(splitId, [40, 60]);
      store.getState().resizeSplit(splitId, [30, 70]);
      store.getState().resizeSplit(splitId, [20, 80]);
      const l = store.getState().layout!; if (l.type !== "split") throw new Error();
      expect(l.sizes).toEqual([20, 80]);
      expect(api.calls.filter((c) => c.startsWith("setSetting:ui.view:")).length).toBe(before); // not yet
      await vi.advanceTimersByTimeAsync(PERSIST_DEBOUNCE_MS + 10);
      expect(api.calls.filter((c) => c.startsWith("setSetting:ui.view:")).length).toBe(before + 1);
    });

    it("a pending debounced persist is flushed into the profile it belongs to before switching profile", async () => {
      const store = createAppStore(api);
      await store.getState().boot();
      await store.getState().newTerminal();
      await store.getState().splitFocused("row");
      const splitId = store.getState().layout!.id;
      const before = api.calls.filter((c) => c.startsWith("setSetting:ui.view:p1")).length;
      store.getState().resizeSplit(splitId, [10, 90]);
      await store.getState().selectProfile("p2");
      expect(api.calls.filter((c) => c.startsWith("setSetting:ui.view:p1")).length).toBe(before + 1);
      expect((api.data.settings["ui.view:p1"] as { layout: { sizes: number[] } }).layout.sizes).toEqual([10, 90]);
    });

    it("flushPersist writes a pending debounced persist immediately (pagehide seam, A-M4) and no-ops when idle", async () => {
      const store = createAppStore(api);
      await store.getState().boot();
      await store.getState().newTerminal();
      await store.getState().splitFocused("row");
      const splitId = store.getState().layout!.id;
      const count = () => api.calls.filter((c) => c.startsWith("setSetting:ui.view:p1")).length;
      const before = count();
      await store.getState().flushPersist(); // nothing pending → no write
      expect(count()).toBe(before);
      store.getState().resizeSplit(splitId, [10, 90]); // debounce armed, not yet persisted
      expect(count()).toBe(before);
      await store.getState().flushPersist();
      expect(count()).toBe(before + 1);
      const saved = store.getState().layout!; if (saved.type !== "split") throw new Error();
      expect(saved.sizes).toEqual([10, 90]);
    });
  });

  describe("equalizeSplit (double-click a divider)", () => {
    const twoCol = async () => {
      const store = createAppStore(api);
      await store.getState().boot();
      await store.getState().newTerminal();
      await store.getState().splitFocused("row");
      return store;
    };

    it("puts a dragged split back on equal shares and persists", async () => {
      const store = await twoCol();
      const splitId = store.getState().layout!.id;
      store.getState().resizeSplit(splitId, [80, 20]);
      const before = api.calls.filter((c) => c.startsWith("setSetting:ui.view:p1")).length;
      store.getState().equalizeSplit(splitId);
      const l = store.getState().layout!; if (l.type !== "split") throw new Error();
      expect(l.sizes).toEqual([50, 50]);
      await store.getState().flushPersist();
      expect(api.calls.filter((c) => c.startsWith("setSetting:ui.view:p1")).length).toBe(before + 1);
    });

    it("is a genuine no-op on an unmodified split: same layout object, nothing persisted", async () => {
      const store = await twoCol();
      const splitId = store.getState().layout!.id;
      await store.getState().flushPersist();
      const before = store.getState().layout!;
      const writes = api.calls.filter((c) => c.startsWith("setSetting:ui.view:p1")).length;
      store.getState().equalizeSplit(splitId);
      expect(store.getState().layout).toBe(before); // byte-identical
      await store.getState().flushPersist();
      expect(api.calls.filter((c) => c.startsWith("setSetting:ui.view:p1")).length).toBe(writes);
    });

    it("an unknown split id changes nothing", async () => {
      const store = await twoCol();
      store.getState().resizeSplit(store.getState().layout!.id, [80, 20]);
      const before = store.getState().layout!;
      store.getState().equalizeSplit("no-such-split");
      expect(store.getState().layout).toBe(before);
    });
  });

  it("run() surfaces an action's failure as an error toast, and dismissing it takes it down", async () => {
    const store = createAppStore(api);
    const spy = vi.spyOn(console, "error").mockImplementation(() => {});
    store.getState().run(async () => { throw new Error("boom"); });
    await tick();
    const [toast] = store.getState().toasts;
    expect(toast).toMatchObject({ tone: "error", text: "boom" });
    expect(spy).toHaveBeenCalled();
    store.getState().dismissToast(toast!.id);
    expect(store.getState().toasts).toEqual([]);
    spy.mockRestore();
  });

  it("run() leaves a dropped socket to the connection banner rather than toasting each call it cut off", async () => {
    const store = createAppStore(api);
    const spy = vi.spyOn(console, "error").mockImplementation(() => {});
    store.getState().run(async () => { throw Object.assign(new Error("socket closed"), { code: "DISCONNECTED" }); });
    store.getState().run(async () => { throw Object.assign(new Error("socket is closed"), { code: "DISCONNECTED" }); });
    await tick();
    expect(store.getState().toasts).toEqual([]);
    spy.mockRestore();
  });

  it("a toast's id is the handle a caller takes its own down by — and only its own", async () => {
    const store = createAppStore(api);
    const a = store.getState().toast({ text: "Added button to Session." });
    const b = store.getState().toast({ tone: "error", text: "boom" });
    store.getState().dismissToast(a);
    expect(store.getState().toasts.map((t) => t.id)).toEqual([b]);
    store.getState().dismissToast("toast-nope");
    expect(store.getState().toasts.map((t) => t.id)).toEqual([b]);
  });

  describe("sessions", () => {
    const stored = (sessionId: string, seq: number, event: StoredSessionEvent["event"]): StoredSessionEvent => ({ seq, sessionId, event });
    const seed = () => fakeApi({
      items: { s1: [item("i1", "s1", { title: "Terminal" }), item("i2", "s1", { kind: "session", refId: "se1", title: "Fake agent session" })] },
      sessions: [session("se1", "s1", { status: "running" }), session("se9", "s2")],
      sessionEvents: { se1: [
        stored("se1", 1, sessionEvent("user_message", { text: "hi", attachments: [] })),
        stored("se1", 2, sessionEvent("assistant_text", { messageId: "m1", text: "hello" })),
      ] },
    });

    it("boot loads the landing space's sessions, another space's come with it, and leaving one unloads none", async () => {
      api = seed(); const store = createAppStore(api); await store.getState().boot();
      expect(Object.keys(store.getState().sessions).sort()).toEqual(["se1"]);
      expect(store.getState().sessionStatus.se1).toBe("running");
      await store.getState().selectSpace("s2");
      expect(Object.keys(store.getState().sessions).sort()).toEqual(["se1", "se9"]);
      expect(store.getState().sessionStatus.se1).toBe("running");
      // A session of any space of the profile opens without a second read of its row.
      await store.getState().openSession("se9");
      expect(api.calls).not.toContain("getSession:se9");
    });

    it("openSession fetches events after the known seq and reduces them; a second open only fetches the tail", async () => {
      api = seed(); const store = createAppStore(api); await store.getState().boot();
      await store.getState().openSession("se1");
      const e = store.getState().transcripts.se1!;
      expect(e.lastSeq).toBe(2);
      expect(e.t.blocks.map((b) => b.kind)).toEqual(["user", "assistant"]);
      // A first open reads from the end; this log is shorter than a page, so that is all of it.
      expect(api.calls).toContain("sessionTail:se1");
      expect(e.t.earlier).toBeUndefined();
      api.data.sessionEvents.se1!.push(stored("se1", 3, sessionEvent("error", { message: "x" })));
      await store.getState().openSession("se1");
      expect(api.calls).toContain("sessionEvents:se1:2");
      expect(store.getState().transcripts.se1!.t.blocks.map((b) => b.kind)).toEqual(["user", "assistant", "error"]);
      expect(api.calls.filter((c) => c.startsWith("getSession:"))).toEqual([]);
    });

    it("a catch-up pages forward through a long stretch until a short page arrives", async () => {
      api = seed();
      const store = createAppStore(api); await store.getState().boot();
      await store.getState().openSession("se1");
      api.data.sessionEvents.se1!.push(...Array.from({ length: 2500 }, (_, i) => stored("se1", i + 3, sessionEvent("assistant_text", { messageId: `m${i}`, text: String(i) }))));
      await store.getState().openSession("se1");
      const e = store.getState().transcripts.se1!;
      expect(e.lastSeq).toBe(2502);
      expect(api.calls.filter((c) => c.startsWith("sessionEvents:se1:"))).toEqual(["sessionEvents:se1:2", "sessionEvents:se1:1002", "sessionEvents:se1:2002"]);
    });

    it("a first open with no prompt to stop at reads back to the log's start", async () => {
      api = seed();
      api.data.sessionEvents.se1 = Array.from({ length: 2500 }, (_, i) => stored("se1", i + 1, sessionEvent("assistant_text", { messageId: `m${i}`, text: String(i) })));
      const store = createAppStore(api); await store.getState().boot();
      await store.getState().openSession("se1");
      const e = store.getState().transcripts.se1!;
      expect(e.lastSeq).toBe(2500);
      expect(e.t.blocks).toHaveLength(2500);
      expect(e.t.earlier).toBeUndefined();
      expect(api.calls.filter((c) => /^(sessionEventsBefore|sessionTail):se1(:[^:]*)?$/.test(c))).toEqual(["sessionTail:se1", "sessionEventsBefore:se1:2351", "sessionEventsBefore:se1:1351", "sessionEventsBefore:se1:351"]);
    });

    it("openSession lists the session's commands with its checkout, whose .claude/commands are the repo's", async () => {
      api = seed(); const store = createAppStore(api); await store.getState().boot();
      await store.getState().openSession("se1");
      const spaceId = store.getState().sessions.se1!.spaceId;
      await vi.waitFor(() => expect(api.calls).toContain(`listCommands:${spaceId}:/tmp`));
    });

    it("openSession for a session of another profile fetches the session too", async () => {
      api = fakeApi({ spaces: [space("s1", "p1", "Versed"), space("s3", "p2", "Thesis")], sessions: [session("se7", "s3")] });
      const store = createAppStore(api); await store.getState().boot();
      expect(store.getState().sessions.se7).toBeUndefined();
      await store.getState().openSession("se7");
      expect(api.calls).toContain("getSession:se7");
      expect(store.getState().sessions.se7?.id).toBe("se7");
      expect(store.getState().sessionStatus.se7).toBe("idle");
    });

    it("applySessionEvent appends persisted events once (by seq), applies ephemeral deltas, ignores unopened sessions", async () => {
      api = seed(); const store = createAppStore(api); await store.getState().boot();
      store.getState().applySessionEvent({ ...stored("se1", 5, sessionEvent("error", { message: "early" })), ephemeral: false });
      expect(store.getState().transcripts.se1).toBeUndefined();
      await store.getState().openSession("se1");
      store.getState().applySessionEvent({ ...stored("se1", 2, sessionEvent("assistant_text", { messageId: "m1", text: "dup" })), ephemeral: false });
      expect(store.getState().transcripts.se1!.t.blocks).toHaveLength(2);
      store.getState().applySessionEvent({ ...stored("se1", -1, sessionEvent("assistant_delta", { messageId: "m2", delta: "st" })), ephemeral: true });
      store.getState().applySessionEvent({ ...stored("se1", -1, sessionEvent("assistant_delta", { messageId: "m2", delta: "ream" })), ephemeral: true });
      store.getState().flushSessionDeltas();
      expect(store.getState().transcripts.se1!.t.blocks.at(-1)).toMatchObject({ kind: "assistant", text: "stream", streaming: true });
      expect(store.getState().transcripts.se1!.lastSeq).toBe(2);
      store.getState().applySessionEvent({ ...stored("se1", 3, sessionEvent("assistant_text", { messageId: "m2", text: "stream" })), ephemeral: false });
      expect(store.getState().transcripts.se1!.t.blocks.at(-1)).toMatchObject({ kind: "assistant", text: "stream", streaming: false });
      expect(store.getState().transcripts.se1!.lastSeq).toBe(3);
    });

    /* The app's largest power cost was applying every streaming delta the instant it landed: a store
       write, a render and a full markdown re-parse per token. Deltas now coalesce onto one painted
       frame, which is also what makes an agent streaming into a hidden window free — Chromium stops
       servicing rAF for a window nobody can see, so the callback these tests fire by hand is a
       callback that simply never runs. */
    describe("streaming deltas coalesce onto a frame", () => {
      /** Takes over the frame clock: `frames.pending` is what Chromium would decline to run while the
       *  window is not painting, and `frames.paint()` is the window coming back. */
      const takeFrameClock = () => {
        const pending: (() => void)[] = [];
        vi.stubGlobal("requestAnimationFrame", (fn: () => void) => { pending.push(fn); return pending.length; });
        return { get pending() { return pending.length; }, paint() { const due = pending.splice(0); for (const fn of due) fn(); } };
      };
      afterEach(() => { vi.unstubAllGlobals(); });

      it("holds deltas out of the store until the frame lands, then writes them once", async () => {
        const frames = takeFrameClock();
        api = seed(); const store = createAppStore(api); await store.getState().boot();
        await store.getState().openSession("se1");
        const before = store.getState().transcripts.se1!.t;
        let writes = 0; store.subscribe(() => writes++);

        for (const d of ["Hel", "lo ", "wor", "ld"])
          store.getState().applySessionEvent({ ...stored("se1", -1, sessionEvent("assistant_delta", { messageId: "m9", delta: d })), ephemeral: true });
        // The whole point: four deltas, no store write and not even a new transcript object yet.
        expect(writes).toBe(0);
        expect(store.getState().transcripts.se1!.t).toBe(before);
        expect(frames.pending).toBe(1); // one frame for the burst, not one per delta

        frames.paint();
        expect(writes).toBe(1);
        expect(store.getState().transcripts.se1!.t.blocks.at(-1)).toMatchObject({ kind: "assistant", text: "Hello world", streaming: true });
      });

      it("accumulates indefinitely while no frame paints, and lands the whole stream in one write", async () => {
        const frames = takeFrameClock();
        api = seed(); const store = createAppStore(api); await store.getState().boot();
        await store.getState().openSession("se1");
        let writes = 0; store.subscribe(() => writes++);

        // 500 deltas into a window Chromium is not painting: nothing runs, nothing renders.
        for (let i = 0; i < 500; i++)
          store.getState().applySessionEvent({ ...stored("se1", -1, sessionEvent("assistant_delta", { messageId: "m9", delta: "x" })), ephemeral: true });
        expect(writes).toBe(0);
        expect(frames.pending).toBe(1);

        frames.paint(); // the user comes back
        expect(writes).toBe(1);
        expect(store.getState().transcripts.se1!.t.blocks.at(-1)).toMatchObject({ kind: "assistant", text: "x".repeat(500) });
      });

      it("writes once for all streaming sessions, not once per session", async () => {
        const frames = takeFrameClock();
        api = seed(); const store = createAppStore(api); await store.getState().boot();
        await store.getState().openSession("se1"); await store.getState().openSession("se9");
        let writes = 0; store.subscribe(() => writes++);

        for (const id of ["se1", "se9", "se1", "se9"])
          store.getState().applySessionEvent({ ...stored(id, -1, sessionEvent("assistant_delta", { messageId: `m-${id}`, delta: "z" })), ephemeral: true });
        frames.paint();
        expect(writes).toBe(1);
        expect(store.getState().transcripts.se1!.t.blocks.at(-1)).toMatchObject({ text: "zz" });
        expect(store.getState().transcripts.se9!.t.blocks.at(-1)).toMatchObject({ text: "zz" });
      });

      it("keeps a run per message, so interleaved messages replay in the order they streamed", async () => {
        const frames = takeFrameClock();
        api = seed(); const store = createAppStore(api); await store.getState().boot();
        await store.getState().openSession("se1");
        for (const [messageId, delta] of [["a", "A1"], ["b", "B1"], ["a", "A2"]] as const)
          store.getState().applySessionEvent({ ...stored("se1", -1, sessionEvent("assistant_delta", { messageId, delta })), ephemeral: true });
        frames.paint();
        // Not ["A1A2", "B1"]: folding a message's deltas together across an intervening message would
        // reorder the transcript against what the reader watching an unbuffered stream would have seen.
        expect(store.getState().transcripts.se1!.t.blocks.slice(-3).map((b) => "text" in b ? b.text : b.kind)).toEqual(["A1", "B1", "A2"]);
      });

      it("a persisted event folds the waiting deltas into its own write, keeping their order", async () => {
        const frames = takeFrameClock();
        api = seed(); const store = createAppStore(api); await store.getState().boot();
        await store.getState().openSession("se1");
        let writes = 0; store.subscribe(() => writes++);

        store.getState().applySessionEvent({ ...stored("se1", -1, sessionEvent("assistant_delta", { messageId: "m5", delta: "thinking out" })), ephemeral: true });
        // A tool call lands before the frame does. It must sit AFTER the streamed text, not before it,
        // and it must not need a second write to get there.
        store.getState().applySessionEvent({ ...stored("se1", 3, sessionEvent("tool_call", { toolUseId: "t1", name: "Bash", input: {}, parentToolUseId: null })), ephemeral: false });
        expect(writes).toBe(1);
        expect(store.getState().transcripts.se1!.t.blocks.slice(-2).map((b) => b.kind)).toEqual(["assistant", "tool"]);
        expect(store.getState().transcripts.se1!.lastSeq).toBe(3);

        frames.paint(); // the already-drained frame has nothing left to write
        expect(writes).toBe(1);
      });

      it("drops the deltas of a session whose transcript closed before the frame", async () => {
        const frames = takeFrameClock();
        api = seed(); const store = createAppStore(api); await store.getState().boot();
        await store.getState().openSession("se1");
        store.getState().applySessionEvent({ ...stored("se1", -1, sessionEvent("assistant_delta", { messageId: "m5", delta: "gone" })), ephemeral: true });
        await store.getState().deleteItem("i2");
        let writes = 0; store.subscribe(() => writes++);
        frames.paint();
        expect(writes).toBe(0); // no transcript to write into, and no resurrected entry either
        expect(store.getState().transcripts.se1).toBeUndefined();
      });
    });

    it("a second open while a read is on its way returns at once, and one that joins it settles with it", async () => {
      api = seed(); api.delays["sessionEvents:se1"] = 20;
      const tail = api.sessionTail.bind(api);
      let fail = true;
      api.sessionTail = async (...args) => { const r = await tail(...args); if (fail) throw new Error("socket closed"); return r; };
      const store = createAppStore(api); await store.getState().boot();
      const first = store.getState().openSession("se1");
      // Every other caller keeps the old answer: nothing to wait for, nothing to fail.
      await expect(store.getState().openSession("se1")).resolves.toBeUndefined();
      // THE MUTANT: a join that returns at once, as the plain open does, and never hears the read fail.
      const joined = store.getState().openSession("se1", { join: true });
      await expect(first).rejects.toThrow("socket closed");
      await expect(joined).rejects.toThrow("socket closed");
      fail = false;
      const again = store.getState().openSession("se1");
      const joinedAgain = store.getState().openSession("se1", { join: true });
      await again; await joinedAgain;
      expect(store.getState().transcripts.se1).toBeDefined();
    });

    it("events arriving while openSession is fetching are applied after the fetched ones, in order", async () => {
      api = seed(); api.delays["sessionEvents:se1"] = 20;
      const store = createAppStore(api); await store.getState().boot();
      const p = store.getState().openSession("se1");
      store.getState().applySessionEvent({ ...stored("se1", 3, sessionEvent("error", { message: "live" })), ephemeral: false });
      // Past seq 3, which the streaming read (as of seq 2) never saw: a reply begun after it.
      store.getState().applySessionEvent({ ...stored("se1", -1, sessionEvent("assistant_delta", { messageId: "zz", delta: "after", at: 0 })), ephemeral: true });
      await p;
      const t = store.getState().transcripts.se1!;
      expect(t.lastSeq).toBe(3);
      expect(t.t.blocks.map((b) => b.kind)).toEqual(["user", "assistant", "error", "assistant"]);
    });

    /* #266: a window reloaded mid-turn read only the stored log, where a reply is nowhere until its
       `assistant_text` lands, and dropped the deltas that came during the read — so the reply began
       wherever the next delta happened to start. */
    it("a session opened mid-reply shows the reply from its first word, joined to the deltas around the read", async () => {
      api = fakeApi({
        items: { s1: [item("i2", "s1", { kind: "session", refId: "se1", title: "Fake agent session" })] },
        sessions: [session("se1", "s1", { status: "running" })],
        sessionEvents: { se1: [stored("se1", 1, sessionEvent("user_message", { text: "read the tests", attachments: [] }))] },
        streaming: { se1: { messageId: "m2", text: "Reading the fixtures", ts: 1 } },
      });
      api.delays["sessionStreaming:se1"] = 20;
      const store = createAppStore(api); await store.getState().boot();
      const delta = (delta: string, at: number) =>
        store.getState().applySessionEvent({ ...stored("se1", -1, sessionEvent("assistant_delta", { messageId: "m2", delta, at })), ephemeral: true });
      const p = store.getState().openSession("se1");
      delta("fixtures", 12); // already in the text the read returns
      delta(" and", 20); // sent after the read, before its answer
      await p;
      const reply = () => store.getState().transcripts.se1!.t.blocks.filter((b) => b.kind === "assistant");
      expect(reply()).toEqual([expect.objectContaining({ messageId: "m2", text: "Reading the fixtures and", streaming: true })]);
      delta(" the rest", 24);
      store.getState().flushSessionDeltas();
      expect(reply()).toEqual([expect.objectContaining({ text: "Reading the fixtures and the rest", streaming: true })]);
      store.getState().applySessionEvent({ ...stored("se1", 2, sessionEvent("assistant_text", { messageId: "m2", text: "Reading the fixtures and the rest" })), ephemeral: false });
      expect(reply()).toEqual([expect.objectContaining({ text: "Reading the fixtures and the rest", streaming: false })]);
    });

    it("a session at rest opens without asking what it is streaming, and still takes a reply that starts during the read", async () => {
      api = fakeApi({
        items: { s1: [item("i2", "s1", { kind: "session", refId: "se1", title: "Fake agent session" })] },
        sessions: [session("se1", "s1", { status: "idle" })],
        sessionEvents: { se1: [stored("se1", 1, sessionEvent("user_message", { text: "read the tests", attachments: [] }))] },
      });
      api.delays["sessionEvents:se1"] = 20;
      const store = createAppStore(api); await store.getState().boot();
      // THE MUTANT: ask `sessions.streaming` whatever the status, a second round trip on every open.
      const streaming = vi.spyOn(api, "sessionStreaming");
      const p = store.getState().openSession("se1");
      store.getState().applySessionEvent({ ...stored("se1", -1, sessionEvent("assistant_delta", { messageId: "m2", delta: "Starting", at: 5 })), ephemeral: true });
      await p;
      expect(streaming).not.toHaveBeenCalled();
      const reply = store.getState().transcripts.se1!.t.blocks.filter((b) => b.kind === "assistant");
      expect(reply).toEqual([expect.objectContaining({ messageId: "m2", text: "Starting", streaming: true })]);
    });

    it("applySessionStatus updates the status map and the cached session", async () => {
      api = seed(); const store = createAppStore(api); await store.getState().boot();
      store.getState().applySessionStatus("se1", "waiting_permission");
      expect(store.getState().sessionStatus.se1).toBe("waiting_permission");
      expect(store.getState().sessions.se1?.status).toBe("waiting_permission");
      store.getState().applySessionStatus("unknown", "idle");
      expect(store.getState().sessionStatus.unknown).toBe("idle");
    });

    it("applySessionStatus bumps sessionUpdatedAt on a CHANGE — a live status change IS activity, on the strip's own clock", async () => {
      /* `seed()` boots se1 as running, so the status applied here has to be a different one: the
         stamp is guarded on `prev !== status`, and a repeat is a broadcast rather than movement
         (`space-strip.test.tsx` owns that half). Applying "running" to a running session tested the
         clock and nothing else. */
      api = seed(); const store = createAppStore(api); await store.getState().boot();
      const before = store.getState().sessionUpdatedAt.se1 ?? 0;
      vi.setSystemTime(before + 1000);
      store.getState().applySessionStatus("se1", "idle");
      expect(store.getState().sessionUpdatedAt.se1).toBeGreaterThan(before);

      // THE MUTANT: drop the guard. The same status arriving again would move the space up the
      // strip, and a rebroadcast would reorder the sidebar under a reader who did nothing.
      const stamped = store.getState().sessionUpdatedAt.se1 ?? 0;
      vi.setSystemTime(stamped + 1000);
      store.getState().applySessionStatus("se1", "idle");
      expect(store.getState().sessionUpdatedAt.se1).toBe(stamped);
    });

    it("refreshAllSessions seeds sessionUpdatedAt from the server's own updatedAt", async () => {
      api = fakeApi({ items: { s1: [] }, sessions: [session("se1", "s1", { updatedAt: 555 })] });
      const store = createAppStore(api); await store.getState().boot(); // boot calls refreshAllSessions itself
      expect(store.getState().sessionUpdatedAt.se1).toBe(555);
    });

    it("newSession creates, opens the item into the focused leaf, persists, and opens the transcript", async () => {
      api = seed(); const store = createAppStore(api); await store.getState().boot();
      await store.getState().newSession({ agentKind: "fake", model: "fake" });
      const s = store.getState();
      expect(api.calls).toContain("createSession:fake");
      const created = s.sessions[api.data.sessions.at(-1)!.id]!;
      expect(created.model).toBe("fake");
      expect(created.spaceId).toBe("s1");
      expect(s.items.some((i) => i.kind === "session" && i.refId === created.id)).toBe(true);
      const createdItemId = s.items.find((i) => i.refId === created.id)!.id;
      expect(allItems(s.layout!)).toContain(createdItemId);
      expect(s.focusedLeafId).toBe(findLeafOfItem(s.layout!, createdItemId)!.id);
      expect(api.calls.some((c) => c.startsWith("setSetting:ui.view:p1"))).toBe(true);
      expect(s.transcripts[created.id]).toEqual({ lastSeq: 0, t: expect.objectContaining({ blocks: [] }) });
    });

    it("newSessionInstant asks nothing: last-used agent when there is one, Claude when there is not", async () => {
      api = seed(); const store = createAppStore(api); await store.getState().boot();
      await store.getState().newSessionInstant();
      expect(api.calls).toContain("createSession:claude"); // no memory yet → FALLBACK_AGENT
      expect(store.getState().sheet).toBeNull();
      // Creating remembers, and the memory — not the fallback — decides the next one.
      await store.getState().newSession({ agentKind: "codex" });
      expect(store.getState().lastAgentKind).toBe("codex");
      await store.getState().newSessionInstant();
      expect(api.calls.filter((c) => c === "createSession:codex")).toHaveLength(2);
      expect(api.calls.filter((c) => c === "createSession:claude")).toHaveLength(1);
      // Persisted, so it survives a relaunch rather than resetting to Claude every morning.
      expect(api.data.settings["ui.lastAgentKind"]).toBe("codex");
      const relaunched = createAppStore(api); await relaunched.getState().boot();
      expect(relaunched.getState().lastAgentKind).toBe("codex");
    });

    it("a junk ui.lastAgentKind setting degrades to the fallback instead of creating an unregistered kind", async () => {
      api = fakeApi({ settings: { "ui.lastAgentKind": "gpt-9" } });
      const store = createAppStore(api); await store.getState().boot();
      expect(store.getState().lastAgentKind).toBeNull();
      await store.getState().newSessionInstant();
      expect(api.calls).toContain("createSession:claude");
    });

    it("setSessionAgent merges the server's session back and becomes the new last-used agent", async () => {
      api = seed(); const store = createAppStore(api); await store.getState().boot();
      await store.getState().setSessionAgent("se1", "codex");
      expect(api.calls).toContain("setSessionAgent:se1=codex");
      expect(store.getState().sessions.se1?.agentKind).toBe("codex");
      expect(store.getState().lastAgentKind).toBe("codex");
      expect(api.data.settings["ui.lastAgentKind"]).toBe("codex");
    });

    describe("retryLastTurn", () => {
      /** A session whose transcript is loaded and whose turn has ended — the state Retry is offered in. */
      const idle = async (rows: StoredSessionEvent[]) => {
        api = fakeApi({
          items: { s1: [item("i2", "s1", { kind: "session", refId: "se1", title: "Fake agent session" })] },
          sessions: [session("se1", "s1", { status: "idle" })],
          sessionEvents: { se1: rows },
        });
        const store = createAppStore(api); await store.getState().boot();
        await store.getState().openSession("se1");
        return store;
      };

      it("sends the user's last words again, attachments included", async () => {
        const store = await idle([
          stored("se1", 1, sessionEvent("user_message", { text: "first", attachments: [] })),
          stored("se1", 2, sessionEvent("assistant_text", { messageId: "m1", text: "one" })),
          stored("se1", 3, sessionEvent("user_message", { text: "second", attachments: [{ path: "/tmp/a.png", mime: "image/png" }] })),
          stored("se1", 4, sessionEvent("assistant_text", { messageId: "m2", text: "two" })),
        ]);
        await store.getState().retryLastTurn("se1");
        expect(api.sent).toEqual([{ id: "se1", text: "second", attachments: [{ path: "/tmp/a.png", mime: "image/png" }] }]);
      });

      it("leaves the answer it is retrying exactly where it was", async () => {
        // The mutant: dropping the superseded assistant block to make room for the new one. No
        // adapter can rewind, so the agent still has that answer in context — a transcript that
        // hid it would disagree with what the agent remembers.
        const store = await idle([
          stored("se1", 1, sessionEvent("user_message", { text: "ask", attachments: [] })),
          stored("se1", 2, sessionEvent("assistant_text", { messageId: "m1", text: "a poor answer" })),
        ]);
        await store.getState().retryLastTurn("se1");
        const blocks = store.getState().transcripts.se1!.t.blocks;
        expect(blocks.map((b) => b.kind)).toEqual(["user", "assistant"]);
        expect(blocks[1]).toMatchObject({ text: "a poor answer" });
      });

      it("refuses while a turn is live, on both of the statuses that mean it", async () => {
        for (const status of ["running", "waiting_permission"] as const) {
          const store = await idle([stored("se1", 1, sessionEvent("user_message", { text: "ask", attachments: [] }))]);
          store.setState({ sessionStatus: { se1: status } });
          await store.getState().retryLastTurn("se1");
          expect(api.sent, status).toEqual([]);
        }
      });

      it("will not re-ask a question a peer session asked", async () => {
        // Plan 20's interjection: another agent's words in this transcript. Re-sending one would
        // put the user's hand on a question they never wrote.
        const store = await idle([
          stored("se1", 1, sessionEvent("user_message", { text: "mine", attachments: [] })),
          stored("se1", 2, sessionEvent("user_message", { text: "theirs", attachments: [], from: { sessionId: "se2", title: "Peer" } })),
        ]);
        await store.getState().retryLastTurn("se1");
        expect(api.sent).toEqual([{ id: "se1", text: "mine", attachments: [] }]);
      });

      it("does nothing at all when the user has not sent anything yet", async () => {
        const store = await idle([stored("se1", 1, sessionEvent("init", { providerSessionId: "p", model: "m", tools: [], cwd: "/tmp" }))]);
        await store.getState().retryLastTurn("se1");
        expect(api.sent).toEqual([]);
      });
    });

    describe("rateMessage", () => {
      const rated = async () => {
        api = fakeApi({
          items: { s1: [item("i2", "s1", { kind: "session", refId: "se1", title: "Fake agent session" })] },
          sessions: [session("se1", "s1", { status: "idle" })],
          sessionEvents: { se1: [stored("se1", 1, sessionEvent("assistant_text", { messageId: "m1", text: "hello" }))] },
        });
        const store = createAppStore(api); await store.getState().boot();
        await store.getState().openSession("se1");
        return store;
      };

      it("shows the verdict before the round trip finishes, then records it", async () => {
        const store = await rated();
        const pending = store.getState().rateMessage("se1", "m1", "up");
        expect(store.getState().transcripts.se1!.t.feedback).toEqual({ m1: "up" });
        await pending;
        expect(api.calls).toContain("recordFeedback:se1:m1=up");
      });

      it("takes a verdict back rather than storing a third one", async () => {
        const store = await rated();
        await store.getState().rateMessage("se1", "m1", "down");
        await store.getState().rateMessage("se1", "m1", null);
        expect(store.getState().transcripts.se1!.t.feedback).toEqual({});
        expect(api.calls).toContain("recordFeedback:se1:m1=none");
      });
    });

    /** A session parked in Plan with an open ExitPlanMode request — the state the plan card answers. */
    const inPlan = async () => {
      api = fakeApi({
        items: { s1: [item("i2", "s1", { kind: "session", refId: "se1", title: "Fake agent session" })] },
        sessions: [session("se1", "s1", { status: "waiting_permission", permissionMode: "plan" })],
        sessionEvents: { se1: [
          stored("se1", 1, sessionEvent("plan", { planId: "toolu_p", text: "# Ship it" })),
          stored("se1", 2, sessionEvent("permission_request", { requestId: "r1", toolName: "ExitPlanMode", input: { plan: "# Ship it" }, title: "Exit plan mode?", suggestions: [] })),
        ] },
      });
      const store = createAppStore(api); await store.getState().boot(); await store.getState().openSession("se1");
      store.setState({ planReturn: { se1: "acceptEdits" } });
      return store;
    };

    /** A Claude session on a chosen permission mode — the axis Plan and Ask have to preserve. */
    const onFullAccess = async () => {
      api = fakeApi({
        items: { s1: [item("i2", "s1", { kind: "session", refId: "se1", title: "s" })] },
        sessions: [session("se1", "s1", { agentKind: "claude", permissionMode: "bypassPermissions" })],
      });
      const store = createAppStore(api); await store.getState().boot();
      return store;
    };
    const modeOf = (store: Awaited<ReturnType<typeof onFullAccess>>) => store.getState().sessions.se1?.permissionMode;

    it("carries the chosen permission through a trip via Plan AND Ask, and back", async () => {
      // The mutant: parking on every entry rather than only on the way in from Build. Plan → Ask would
      // overwrite the parked "bypassPermissions" with "plan", and the user would come out of the round
      // trip silently demoted to "Ask each time" — the exact failure the park exists to prevent.
      const store = await onFullAccess();
      await store.getState().setSessionMode("se1", "plan");
      expect(modeOf(store)).toBe("plan");
      expect(store.getState().planReturn.se1).toBe("bypassPermissions");
      await store.getState().setSessionMode("se1", "ask");
      expect(modeOf(store)).toBe("ask");
      expect(store.getState().planReturn.se1).toBe("bypassPermissions");
      await store.getState().setSessionMode("se1", "build");
      expect(modeOf(store)).toBe("bypassPermissions");
      expect(store.getState().planReturn.se1).toBeUndefined();
    });

    it("goes straight from Ask to Plan without passing through Build", async () => {
      // The mutant: treating "not plan" as "leave", which would restore the permission mode on the way
      // to Ask and leave the session building under bypassPermissions.
      const store = await onFullAccess();
      await store.getState().setSessionMode("se1", "ask");
      await store.getState().setSessionMode("se1", "plan");
      expect(modeOf(store)).toBe("plan");
      expect(store.getState().planReturn.se1).toBe("bypassPermissions");
    });

    it("does nothing when the session is already in the mode asked for", async () => {
      const store = await onFullAccess();
      await store.getState().setSessionMode("se1", "ask");
      const before = api.calls.length;
      await store.getState().setSessionMode("se1", "ask");
      expect(api.calls.length).toBe(before);
      expect(store.getState().planReturn.se1).toBe("bypassPermissions");
    });

    it("approving the plan leaves Plan and restores the permission mode it was holding", async () => {
      // The mutant: dropping the setSessionMode call from respondPermission. The agent acts on the
      // approval at once and Realm never hears about it, so the chip goes on claiming Plan over a
      // session that is building — and the parked "Accept edits" is stranded forever.
      const store = await inPlan();
      await store.getState().respondPermission("se1", "r1", "allow");
      expect(api.calls).toContain("respondPermission:se1:r1:allow");
      expect(store.getState().sessions.se1?.permissionMode).toBe("acceptEdits");
      expect(store.getState().planReturn.se1).toBeUndefined();
    });

    it("keeps the session in Plan when the plan is rejected — `keep planning` changes nothing", async () => {
      const store = await inPlan();
      await store.getState().respondPermission("se1", "r1", "deny");
      expect(store.getState().sessions.se1?.permissionMode).toBe("plan");
      expect(store.getState().planReturn.se1).toBe("acceptEdits");
    });

    it("leaves the mode alone when the approved tool is anything else", async () => {
      const store = await inPlan();
      // Allowing a Read inside Plan is an ordinary permission; it is not the user choosing Build.
      store.setState({ transcripts: { ...store.getState().transcripts,
        se1: { ...store.getState().transcripts.se1!, t: { ...store.getState().transcripts.se1!.t,
          pendingPermissions: [{ requestId: "r2", toolName: "Read", input: {}, title: "Read?" }] } } } });
      await store.getState().respondPermission("se1", "r2", "allow");
      expect(store.getState().sessions.se1?.permissionMode).toBe("plan");
    });

    it("probeAgents stores the probe; deleteItem on a session drops its transcript, status and session", async () => {
      api = seed(); const store = createAppStore(api); await store.getState().boot();
      await store.getState().probeAgents();
      expect(store.getState().agentProbe).toEqual([expect.objectContaining({ kind: "fake", available: true })]);
      await store.getState().openSession("se1");
      await store.getState().openItem("i2");
      await store.getState().deleteItem("i2");
      expect(store.getState().transcripts.se1).toBeUndefined();
      expect(store.getState().sessionStatus.se1).toBeUndefined();
      expect(store.getState().sessions.se1).toBeUndefined();
      expect(allItems(store.getState().layout!)).not.toContain("i2"); // last pane closed → a fresh session took the leaf
      expect(api.calls).toContain("deleteItem:i2");
    });

    it("closeFromLayout on a session item keeps the item, its transcript, session and status", async () => {
      api = seed(); const store = createAppStore(api); await store.getState().boot();
      await store.getState().openItem("i2");
      await store.getState().openSession("se1");
      await store.getState().closeFromLayout("i2");
      expect(allItems(store.getState().layout!)).not.toContain("i2"); // last pane closed → a fresh session took the leaf
      expect(store.getState().items.some((i) => i.id === "i2")).toBe(true);
      expect(store.getState().transcripts.se1).toBeDefined();
      expect(store.getState().sessions.se1).toBeDefined();
      expect(store.getState().sessionStatus.se1).toBe("running");
      expect(api.calls.filter((c) => c.startsWith("deleteItem"))).toEqual([]);
    });

    it("deleting the item while openSession is fetching leaves no transcript behind", async () => {
      api = seed(); api.delays["sessionEvents:se1"] = 20;
      const store = createAppStore(api); await store.getState().boot();
      const p = store.getState().openSession("se1");
      await store.getState().deleteItem("i2");
      await p;
      expect(store.getState().transcripts.se1).toBeUndefined();
    });

    it("refreshSessions rebuilds statuses from the list (a deleted session's status disappears)", async () => {
      api = seed(); const store = createAppStore(api); await store.getState().boot();
      store.getState().applySessionStatus("se1", "running");
      api.data.sessions = api.data.sessions.filter((s) => s.id !== "se1");
      await store.getState().refreshSessions();
      expect(store.getState().sessionStatus.se1).toBeUndefined();
      expect(store.getState().sessions.se1).toBeUndefined();
    });
  });

  describe("drafts (A-M9)", () => {
    it("setDraft stores per session id — never under another id — and survives layout close/reopen", async () => {
      const store = createAppStore(api); await store.getState().boot();
      store.getState().setDraft("se1", "half-typed thought");
      store.getState().setDraft("se2", "other");
      expect(store.getState().drafts.se1).toBe("half-typed thought");
      expect(store.getState().drafts.se2).toBe("other"); // keyed by its own id, not overwriting se1's
      // Layout-only close + reopen never touches drafts (that is the whole point of store ownership).
      store.setState({ layout: leaf("L1", "i1"), focusedLeafId: "L1" });
      await store.getState().closeFromLayout("i1");
      await store.getState().openItem("i1");
      expect(store.getState().drafts.se1).toBe("half-typed thought");
    });

    it("deleteItem on a session drops its draft; other drafts stay", async () => {
      api = fakeApi({
        items: { s1: [item("i2", "s1", { kind: "session", refId: "se1", title: "Sess" })] },
        sessions: [session("se1", "s1")],
      });
      const store = createAppStore(api); await store.getState().boot();
      store.getState().setDraft("se1", "doomed");
      store.getState().setDraft("se9", "kept");
      await store.getState().deleteItem("i2");
      expect(store.getState().drafts.se1).toBeUndefined();
      expect(store.getState().drafts.se9).toBe("kept");
    });
  });

  describe("pending attachments", () => {
    const MB = 1024 * 1024;
    const picked = (path: string, over: Partial<{ mime: string; name: string; size: number }> = {}) =>
      ({ path, mime: over.mime ?? "image/png", name: over.name ?? path.split("/").pop()!, size: over.size ?? 10 });
    /** A drop hands over real Files whose path Electron can resolve; a paste hands over one that has none. */
    const dropped = (path: string, size = 10, type = "image/png") =>
      Object.assign(new File([new Uint8Array(size)], path.split("/").pop()!, { type }), { path }) as unknown as File;
    // jsdom's File has no arrayBuffer(); the store reads one to hand the bytes to the main process.
    const pasted = (name: string, size = 10, type = "image/png") =>
      Object.assign(new File([new Uint8Array(size)], name, { type }),
        { arrayBuffer: async () => new ArrayBuffer(size) }) as unknown as File;

    const withSess = () => fakeApi({
      items: { s1: [item("i2", "s1", { kind: "session", refId: "se1", title: "Sess" })] },
      sessions: [session("se1", "s1")],
    });

    it("the picker's files land on the session that asked, keyed like drafts", async () => {
      const a = withSess();
      a.data.pickFiles = [picked("/x/a.png"), picked("/x/b.pdf", { mime: "application/pdf" })];
      const store = createAppStore(a); await store.getState().boot();
      await store.getState().attachFromPicker("se1");
      expect(store.getState().pendingAttachments.se1!.map((x) => x.path)).toEqual(["/x/a.png", "/x/b.pdf"]);
      expect(store.getState().pendingAttachments.se2).toBeUndefined();
    });

    it("a dropped file is attached by its real path; a pasted one is written out first", async () => {
      const a = withSess();
      const store = createAppStore(a); await store.getState().boot();
      await store.getState().attachFiles("se1", [dropped("/Users/me/shot.png"), pasted("image.png", 4)]);
      const paths = store.getState().pendingAttachments.se1!.map((x) => x.path);
      expect(paths[0]).toBe("/Users/me/shot.png");
      expect(paths[1]).toBe("/realm-home/tmp/attachments/aa-image.png");
      // Only the pathless one costs a write — a drop must never copy the user's file.
      expect(a.calls.filter((c) => c.startsWith("saveTempAttachment"))).toEqual(["saveTempAttachment:image.png"]);
    });

    it("asks main what a dropped path IS, rather than guessing a mime off its name", async () => {
      // A folder and an extensionless binary look identical to the renderer, so the drop that
      // produced a folder-in-the-prompter-wearing-a-document-glyph could only be fixed on the side
      // that can stat. THE mutant: guess from the name here and the folder comes back octet-stream.
      const a = withSess();
      a.describePaths = async (paths: string[]) => {
        a.calls.push("describePaths");
        return paths.map((path) => ({ path, mime: "inode/directory", name: "Notes", size: 0 }));
      };
      const store = createAppStore(a); await store.getState().boot();
      await store.getState().attachFiles("se1", [dropped("/Users/me/Notes")]);
      expect(store.getState().pendingAttachments.se1!.map((x) => x.mime)).toEqual(["inode/directory"]);
      // One round trip for the whole drop, not one per file.
      expect(a.calls.filter((c) => c === "describePaths")).toHaveLength(1);
    });

    it("still attaches the drop when main cannot describe it", async () => {
      const a = withSess();
      a.describePaths = async () => { throw new Error("bridge gone"); };
      const store = createAppStore(a); await store.getState().boot();
      await store.getState().attachFiles("se1", [dropped("/Users/me/shot.png")]);
      // Degraded to the name-derived guess rather than dropping the file on the floor.
      expect(store.getState().pendingAttachments.se1!.map((x) => x.path)).toEqual(["/Users/me/shot.png"]);
    });

    it("refuses a file over MAX_ATTACHMENT_BYTES in the UI, naming the file and the limit", async () => {
      const a = withSess();
      a.data.pickFiles = [picked("/x/huge.png", { size: 21 * MB }), picked("/x/ok.png", { size: 3 })];
      const store = createAppStore(a); await store.getState().boot();
      await store.getState().attachFromPicker("se1");
      expect(store.getState().pendingAttachments.se1!.map((x) => x.path)).toEqual(["/x/ok.png"]);
      const [refusal] = store.getState().toasts;
      expect(refusal?.tone).toBe("warning");
      expect(refusal?.text).toContain("huge.png");
      expect(refusal?.text).toContain("20 MB");
      // …and it never reaches the adapter, which is where it would have thrown mid-turn.
      await store.getState().sendMessage("se1", "look");
      expect(a.sent[0]!.attachments.map((x) => x.path)).toEqual(["/x/ok.png"]);
    });

    it("accepts a file exactly at the cap — the ceiling is inclusive", async () => {
      const a = withSess();
      a.data.pickFiles = [picked("/x/edge.png", { size: 20 * MB })];
      const store = createAppStore(a); await store.getState().boot();
      await store.getState().attachFromPicker("se1");
      expect(store.getState().pendingAttachments.se1).toHaveLength(1);
      expect(store.getState().toasts).toEqual([]);
    });

    it("the same file attached twice is one attachment", async () => {
      const a = withSess();
      const store = createAppStore(a); await store.getState().boot();
      await store.getState().attachFiles("se1", [dropped("/x/a.png")]);
      await store.getState().attachFiles("se1", [dropped("/x/a.png"), dropped("/x/b.png")]);
      expect(store.getState().pendingAttachments.se1!.map((x) => x.path)).toEqual(["/x/a.png", "/x/b.png"]);
    });

    it("a removed attachment is not sent", async () => {
      const a = withSess();
      const store = createAppStore(a); await store.getState().boot();
      await store.getState().attachFiles("se1", [dropped("/x/keep.png"), dropped("/x/drop.png")]);
      store.getState().removeAttachment("se1", "/x/drop.png");
      expect(store.getState().pendingAttachments.se1!.map((x) => x.path)).toEqual(["/x/keep.png"]);
      await store.getState().sendMessage("se1", "hi");
      expect(a.sent[0]!.attachments).toEqual([{ path: "/x/keep.png", mime: "image/png" }]);
    });

    it("removeAttachment touches only the session it names", async () => {
      const a = withSess();
      const store = createAppStore(a); await store.getState().boot();
      await store.getState().attachFiles("se1", [dropped("/x/a.png")]);
      await store.getState().attachFiles("se2", [dropped("/x/a.png")]);
      store.getState().removeAttachment("se1", "/x/a.png");
      expect(store.getState().pendingAttachments.se1).toEqual([]);
      expect(store.getState().pendingAttachments.se2).toHaveLength(1);
    });

    it("sends path+mime only, and clears the row once the send lands", async () => {
      const a = withSess();
      a.data.pickFiles = [picked("/x/a.png"), picked("/x/b.pdf", { mime: "application/pdf" })];
      const store = createAppStore(a); await store.getState().boot();
      await store.getState().attachFromPicker("se1");
      await store.getState().sendMessage("se1", "review these");
      expect(a.sent[0]).toEqual({ id: "se1", text: "review these", attachments: [
        { path: "/x/a.png", mime: "image/png" }, { path: "/x/b.pdf", mime: "application/pdf" },
      ] });
      expect(store.getState().pendingAttachments.se1).toEqual([]);
      // The NEXT message must not re-send them.
      await store.getState().sendMessage("se1", "and now");
      expect(a.sent[1]!.attachments).toEqual([]);
    });

    it("keeps the row when the send fails — the user still needs to know what they attached", async () => {
      const a = withSess();
      const store = createAppStore(a); await store.getState().boot();
      await store.getState().attachFiles("se1", [dropped("/x/a.png")]);
      a.sendMessage = async () => { throw new Error("offline"); };
      await expect(store.getState().sendMessage("se1", "hi")).rejects.toThrow("offline");
      expect(store.getState().pendingAttachments.se1!.map((x) => x.path)).toEqual(["/x/a.png"]);
    });

    it("puts the typed message back in the prompter when the send fails", async () => {
      const a = withSess();
      const store = createAppStore(a); await store.getState().boot();
      a.sendMessage = async () => { throw new Error("offline"); };
      store.getState().setDraft("se1", "the paragraph I just wrote ");
      // The prompter's own order: hand the text over, then clear the box behind it.
      const sending = store.getState().sendMessage("se1", "the paragraph I just wrote");
      store.getState().setDraft("se1", "");
      await expect(sending).rejects.toThrow("offline");
      expect(store.getState().drafts.se1).toBe("the paragraph I just wrote ");
    });

    it("leaves a draft typed while a failed send was in flight alone", async () => {
      const a = withSess();
      const store = createAppStore(a); await store.getState().boot();
      let fail!: () => void;
      a.sendMessage = () => new Promise((_, reject) => { fail = () => reject(new Error("offline")); });
      store.getState().setDraft("se1", "first");
      const sending = store.getState().sendMessage("se1", "first");
      store.getState().setDraft("se1", "");
      store.getState().setDraft("se1", "second");
      fail();
      await expect(sending).rejects.toThrow("offline");
      expect(store.getState().drafts.se1).toBe("second");
    });

    it("a file attached while the send was in flight survives it", async () => {
      const a = withSess();
      const store = createAppStore(a); await store.getState().boot();
      await store.getState().attachFiles("se1", [dropped("/x/first.png")]);
      let release!: () => void;
      a.sendMessage = async (id, text, attachments) => {
        a.sent.push({ id, text, attachments });
        await new Promise<void>((r) => { release = r; });
      };
      const p = store.getState().sendMessage("se1", "hi");
      await tick();
      await store.getState().attachFiles("se1", [dropped("/x/late.png")]);
      release(); await p;
      expect(a.sent[0]!.attachments.map((x) => x.path)).toEqual(["/x/first.png"]);
      expect(store.getState().pendingAttachments.se1!.map((x) => x.path)).toEqual(["/x/late.png"]);
    });

    it("survives a layout close/reopen, exactly like the draft it is part of", async () => {
      const a = withSess();
      const store = createAppStore(a); await store.getState().boot();
      await store.getState().attachFiles("se1", [dropped("/x/a.png")]);
      store.setState({ layout: leaf("L1", "i2"), focusedLeafId: "L1" });
      await store.getState().closeFromLayout("i2");
      await store.getState().openItem("i2");
      expect(store.getState().pendingAttachments.se1!.map((x) => x.path)).toEqual(["/x/a.png"]);
    });

    it("deleteItem on a session drops its attachments; another session's stay", async () => {
      const a = withSess();
      const store = createAppStore(a); await store.getState().boot();
      await store.getState().attachFiles("se1", [dropped("/x/doomed.png")]);
      await store.getState().attachFiles("se9", [dropped("/x/kept.png")]);
      await store.getState().deleteItem("i2");
      expect(store.getState().pendingAttachments.se1).toBeUndefined();
      expect(store.getState().pendingAttachments.se9).toHaveLength(1);
    });
  });

  describe("git context (workspace.gitInfo)", () => {
    const gi = { branch: "main", additions: 2, deletions: 1, dirty: 3, ahead: 0, behind: 0 };
    const seedGit = () => fakeApi({
      items: { s1: [item("i2", "s1", { kind: "session", refId: "se1", title: "Sess" })] },
      sessions: [session("se1", "s1", { status: "running" })],
      gitInfo: { "/tmp": gi },
    });

    it("refreshGitInfo stores the result keyed by cwd; null for a non-repo", async () => {
      api = seedGit(); const store = createAppStore(api); await store.getState().boot();
      await store.getState().refreshGitInfo("/tmp");
      await store.getState().refreshGitInfo("/not-a-repo");
      expect(store.getState().gitInfo["/tmp"]).toEqual(gi);
      expect(store.getState().gitInfo["/not-a-repo"]).toBeNull();
    });

    it("a status transition to idle refreshes the session's cwd; running does not; a repeat of idle does not re-fire", async () => {
      api = seedGit(); const store = createAppStore(api); await store.getState().boot();
      const gitCalls = () => api.calls.filter((c) => c === "gitInfo:/tmp").length;
      const before = gitCalls();
      store.getState().applySessionStatus("se1", "running"); // running → running: not a finish
      await tick();
      expect(gitCalls()).toBe(before);
      store.getState().applySessionStatus("se1", "idle");
      await tick();
      expect(gitCalls()).toBe(before + 1);
      store.getState().applySessionStatus("se1", "idle"); // redundant event: no transition, no refresh
      await tick();
      expect(gitCalls()).toBe(before + 1);
      store.getState().applySessionStatus("se1", "running");
      store.getState().applySessionStatus("se1", "error"); // a crash also lands the working tree
      await tick();
      expect(gitCalls()).toBe(before + 2);
      expect(store.getState().gitInfo["/tmp"]).toEqual(gi);
    });

    it("a turn ending re-reads the checkout's changed files along with its summary — the pill is drawn from them", async () => {
      api = seedGit(); const store = createAppStore(api); await store.getState().boot();
      const listCalls = () => api.calls.filter((c) => c === "diff:/tmp").length;
      const before = listCalls();
      store.getState().applySessionStatus("se1", "idle");
      await tick();
      expect(listCalls()).toBe(before + 1);
      expect("/tmp" in store.getState().diffs).toBe(true);
      // One summary read, not two: the list does not bring a second `gitInfo` along with it.
      expect(api.calls.filter((c) => c === "gitInfo:/tmp").length).toBe(api.calls.filter((c) => c === "diff:/tmp").length);
    });

    it("openSession refreshes the session's cwd", async () => {
      api = seedGit(); const store = createAppStore(api); await store.getState().boot();
      const before = api.calls.filter((c) => c.startsWith("gitInfo:")).length;
      await store.getState().openSession("se1");
      await tick();
      expect(api.calls.filter((c) => c === "gitInfo:/tmp").length).toBe(before + 1);
    });

    it("space activation refreshes git for the focused leaf's session — and only for a session leaf", async () => {
      api = fakeApi({
        spaces: [
          space("s1", "p1", "Versed", { layout: leaf("L1", "i1") }),
          space("s2", "p2", "Homework", { layout: leaf("L2", "i2") }),
        ],
        items: {
          s1: [item("i1", "s1", { title: "Terminal" })],
          s2: [item("i2", "s2", { kind: "session", refId: "se2", title: "Sess" })],
        },
        sessions: [session("se2", "s2", { cwd: "/repo" })],
        gitInfo: { "/repo": gi },
      });
      const store = createAppStore(api); await store.getState().boot(); // boots into s1 (terminal focused)
      expect(api.calls.filter((c) => c.startsWith("gitInfo:"))).toEqual([]);
      await store.getState().selectSpace("s2");
      await tick();
      expect(api.calls.filter((c) => c.startsWith("gitInfo:"))).toEqual(["gitInfo:/repo"]);
      expect(store.getState().gitInfo["/repo"]).toEqual(gi);
    });
  });

  describe("single overlay slot (U-M4/V-F5)", () => {
    it("opening the palette closes any open sheet", async () => {
      const store = createAppStore(api); await store.getState().boot();
      store.getState().openSheet({ kind: "new-space" });
      expect(store.getState().sheet).toEqual({ kind: "new-space" });
      store.getState().setPaletteOpen(true);
      expect(store.getState().paletteOpen).toBe(true);
      expect(store.getState().sheet).toBeNull();
      // Closing the palette must not resurrect or re-close anything.
      store.getState().setPaletteOpen(false);
      expect(store.getState().paletteOpen).toBe(false);
      expect(store.getState().sheet).toBeNull();
    });

    it("opening a sheet closes the palette", async () => {
      const store = createAppStore(api); await store.getState().boot();
      store.getState().setPaletteOpen(true);
      expect(store.getState().paletteOpen).toBe(true);
      store.getState().openSheet({ kind: "new-space" });
      expect(store.getState().sheet).toEqual({ kind: "new-space" });
      expect(store.getState().paletteOpen).toBe(false);
    });
  });

  describe("connection state", () => {
    const stored = (sessionId: string, seq: number, event: StoredSessionEvent["event"]): StoredSessionEvent => ({ seq, sessionId, event });
    const seed = () => fakeApi({
      items: { s1: [item("i2", "s1", { kind: "session", refId: "se1", title: "Fake agent session" })] },
      sessions: [session("se1", "s1", { status: "running" })],
      sessionEvents: { se1: [stored("se1", 1, sessionEvent("user_message", { text: "hi", attachments: [] }))] },
    });

    it("starts connected; going down flips the flag without fetching anything", async () => {
      api = seed(); const store = createAppStore(api); await store.getState().boot();
      expect(store.getState().connectionState).toBe("connected");
      api.calls.length = 0;
      store.getState().applyConnectionState("reconnecting");
      expect(store.getState().connectionState).toBe("reconnecting");
      await tick();
      expect(api.calls).toEqual([]);
    });

    it("regaining the connection runs the boot-lite refresh and catches open transcripts up from lastSeq", async () => {
      api = seed(); const store = createAppStore(api); await store.getState().boot();
      await store.getState().openSession("se1");
      expect(store.getState().transcripts.se1!.lastSeq).toBe(1);
      // Events that arrived server-side while the socket was down.
      api.data.sessionEvents.se1!.push(stored("se1", 2, sessionEvent("assistant_text", { messageId: "m1", text: "welcome back" })));
      store.getState().applyConnectionState("reconnecting");
      api.calls.length = 0;
      store.getState().applyConnectionState("connected");
      expect(store.getState().connectionState).toBe("connected");
      await tick(); await tick();
      expect(api.calls).toContain("listSpaces");
      expect(api.calls).toContain("listItems:s1");
      expect(api.calls).toContain("listSessions:s1");
      expect(api.calls).toContain("sessionEvents:se1:1"); // catch-up from lastSeq, not a refetch from 0
      expect(store.getState().transcripts.se1!.lastSeq).toBe(2);
      expect(store.getState().transcripts.se1!.t.blocks.map((b) => b.kind)).toEqual(["user", "assistant"]);
    });

    it("coming back after giving up refreshes the same way — the server it reaches may be a new one", async () => {
      api = seed(); const store = createAppStore(api); await store.getState().boot();
      await store.getState().openSession("se1");
      api.data.sessionEvents.se1!.push(stored("se1", 2, sessionEvent("assistant_text", { messageId: "m1", text: "still here" })));
      store.getState().applyConnectionState("reconnecting");
      store.getState().applyConnectionState("offline");
      expect(store.getState().connectionState).toBe("offline");
      api.calls.length = 0;
      store.getState().applyConnectionState("connected");
      await tick(); await tick();
      expect(api.calls).toContain("listSpaces");
      expect(api.calls).toContain("sessionEvents:se1:1");
      expect(store.getState().transcripts.se1!.lastSeq).toBe(2);
    });

    it("a redundant connected notification does not refetch (refresh only fires on the reconnecting→connected edge)", async () => {
      api = seed(); const store = createAppStore(api); await store.getState().boot();
      api.calls.length = 0;
      store.getState().applyConnectionState("connected");
      await tick();
      expect(api.calls).toEqual([]);
    });
  });

  describe("arc-true layout slice", () => {
    const twoItems = () => { api.data.items.s1 = [item("i1", "s1"), item("i2", "s1")]; };

    it("reconcile prunes deleted items but never force-opens", async () => {
      twoItems();
      const store = createAppStore(api); await store.getState().boot();
      await store.getState().openItem("i1");
      await store.getState().refreshItems();
      expect(allItems(store.getState().layout!)).toEqual(["i1"]); // i2 stays unopened
      api.data.items.s1 = api.data.items.s1!.filter((i) => i.id !== "i1");
      await store.getState().refreshItems();
      expect(allItems(store.getState().layout!)).toEqual([]); // i1's leaf emptied
      expect(store.getState().items.map((i) => i.id)).toEqual(["i2"]); // i2 kept, still unopened
    });

    it("openItem replaces the focused leaf's item and focuses the leaf", async () => {
      twoItems();
      const store = createAppStore(api); await store.getState().boot();
      await store.getState().openItem("i1");
      const leafId = findLeafOfItem(store.getState().layout!, "i1")!.id;
      expect(store.getState().focusedLeafId).toBe(leafId);
      await store.getState().openItem("i2");
      expect(allItems(store.getState().layout!)).toEqual(["i2"]); // i1 displaced back to SPACE
      expect(findLeafOfItem(store.getState().layout!, "i2")!.id).toBe(leafId);
      expect(store.getState().focusedLeafId).toBe(leafId);
      expect(store.getState().items).toHaveLength(2);
    });

    it("splitFocused creates an empty sibling and focuses it; the next openItem fills it", async () => {
      twoItems();
      const store = createAppStore(api); await store.getState().boot();
      await store.getState().openItem("i1");
      const originalLeaf = store.getState().focusedLeafId!;
      await store.getState().splitFocused("row");
      const l = store.getState().layout!;
      expect(l.type).toBe("split"); if (l.type !== "split") throw new Error();
      expect(l.dir).toBe("row");
      const fresh = store.getState().focusedLeafId!;
      expect(fresh).not.toBe(originalLeaf);
      expect(l.children[1]).toEqual({ type: "leaf", id: fresh, itemId: null });
      expect(findLeafOfItem(l, "i1")!.id).toBe(originalLeaf);
      await store.getState().openItem("i2");
      expect(findLeafOfItem(store.getState().layout!, "i2")!.id).toBe(fresh);
      expect(allItems(store.getState().layout!)).toEqual(["i1", "i2"]);
      expect(api.calls.some((c) => c.startsWith("setSetting:ui.view:p1"))).toBe(true);
    });

    it("openItemAt center still moves an already-open item to the target leaf (drag keeps move semantics)", async () => {
      twoItems();
      const store = createAppStore(api); await store.getState().boot();
      await store.getState().openItem("i1");
      await store.getState().splitFocused("row");
      await store.getState().openItem("i2");
      const i2Leaf = findLeafOfItem(store.getState().layout!, "i2")!.id;
      await store.getState().openItemAt("i1", i2Leaf, "center");
      const l = store.getState().layout!;
      expect(allItems(l)).toEqual(["i1"]); // i1 moved onto i2's leaf (i2 displaced), old leaf pruned
      expect(findLeafOfItem(l, "i1")!.id).toBe(i2Leaf);
    });

    it("openItemAt center replaces the leaf's item in place", async () => {
      twoItems();
      const store = createAppStore(api); await store.getState().boot();
      await store.getState().openItem("i1");
      const leafId = store.getState().focusedLeafId!;
      await store.getState().openItemAt("i2", leafId, "center");
      const l = store.getState().layout!;
      expect(l.type).toBe("leaf");
      expect(allItems(l)).toEqual(["i2"]);
      expect(store.getState().focusedLeafId).toBe(leafId);
    });

    const edgeCases: { edge: DropEdge; dir: "row" | "col"; droppedFirst: boolean }[] = [
      { edge: "left", dir: "row", droppedFirst: true },
    ];
    for (const { edge, dir, droppedFirst } of edgeCases) {
      it(`openItemAt ${edge} splits ${dir} and puts the dropped item ${droppedFirst ? "first" : "second"}`, async () => {
        twoItems();
        const store = createAppStore(api); await store.getState().boot();
        await store.getState().openItem("i1");
        const leafId = store.getState().focusedLeafId!;
        await store.getState().openItemAt("i2", leafId, edge);
        const l = store.getState().layout!;
        expect(l.type).toBe("split"); if (l.type !== "split") throw new Error();
        expect(l.dir).toBe(dir);
        expect(l.children.map((c) => (c.type === "leaf" ? c.itemId : null)))
          .toEqual(droppedFirst ? ["i2", "i1"] : ["i1", "i2"]);
        expect(store.getState().focusedLeafId).toBe(findLeafOfItem(l, "i2")!.id);
        expect(api.calls.some((c) => c.startsWith("setSetting:ui.view:p1"))).toBe(true);
      });
    }

    it("a third dropped on an edge is a third pane, beside the one it was dropped on", async () => {
      api.data.items.s1 = [item("i1", "s1"), item("i2", "s1"), item("i3", "s1")];
      const store = createAppStore(api); await store.getState().boot();
      await store.getState().openItem("i1");
      await store.getState().openItemAt("i2", store.getState().focusedLeafId!, "right");
      const i1Leaf = findLeafOfItem(store.getState().layout!, "i1")!.id;
      await store.getState().openItemAt("i3", i1Leaf, "right");
      const l = store.getState().layout!; if (l.type !== "split") throw new Error();
      // One row of three equal columns, never a column nested in half of another.
      expect(l.children.map((c) => (c as { itemId: string | null }).itemId)).toEqual(["i1", "i3", "i2"]);
      expect(l.sizes.map(Math.round)).toEqual([33, 33, 33]);
      expect(store.getState().focusedLeafId).toBe(findLeafOfItem(l, "i3")!.id);
    });

    it("a dragged divider keeps its place when a pane in the split is swapped", async () => {
      api.data.items.s1 = [item("i1", "s1"), item("i2", "s1"), item("i3", "s1")];
      const store = createAppStore(api); await store.getState().boot();
      await store.getState().openItem("i1");
      await store.getState().openItemAt("i2", store.getState().focusedLeafId!, "right");
      store.getState().resizeSplit(store.getState().layout!.id, [70, 30]);
      await store.getState().openItem("i3"); // replaces i2, the focused pane
      const l = store.getState().layout!; if (l.type !== "split") throw new Error();
      expect(l.sizes).toEqual([70, 30]);
      expect(allItems(l)).toEqual(["i1", "i3"]);
    });

    it("focusedLeafId falls back to the first leaf when its leaf is closed away", async () => {
      twoItems();
      const store = createAppStore(api); await store.getState().boot();
      await store.getState().openItem("i1");
      await store.getState().splitFocused("row");
      await store.getState().openItem("i2"); // fills + focuses the fresh leaf
      const freshLeaf = store.getState().focusedLeafId!;
      expect(freshLeaf).not.toBe(findLeafOfItem(store.getState().layout!, "i1")!.id);
      await store.getState().closeFromLayout("i2"); // prunes the focused leaf
      const s = store.getState();
      expect(hasLeafIn(s.layout!, freshLeaf)).toBe(false);
      expect(s.focusedLeafId).toBe(firstLeaf(s.layout!).id);
    });

    it("focusedLeafId falls back to the first leaf when reconcile prunes its leaf", async () => {
      twoItems();
      const store = createAppStore(api); await store.getState().boot();
      await store.getState().openItem("i1");
      await store.getState().splitFocused("row");
      await store.getState().openItem("i2");
      const freshLeaf = store.getState().focusedLeafId!;
      api.data.items.s1 = api.data.items.s1!.filter((i) => i.id !== "i2"); // deleted server-side
      await store.getState().refreshItems();
      const s = store.getState();
      expect(hasLeafIn(s.layout!, freshLeaf)).toBe(false);
      expect(s.focusedLeafId).toBe(firstLeaf(s.layout!).id);
    });

    it("openItemAt is a no-op when the item already occupies the target leaf (self-drop)", async () => {
      twoItems();
      const store = createAppStore(api); await store.getState().boot();
      await store.getState().openItem("i1");
      await store.getState().openItemAt("i2", store.getState().focusedLeafId!, "right"); // row[i1, i2]
      const before = store.getState().layout!;
      const focusBefore = store.getState().focusedLeafId;
      const persists = api.calls.filter((c) => c.startsWith("setSetting:ui.view:p1")).length;
      const i1Leaf = findLeafOfItem(before, "i1")!.id;
      for (const edge of ["left", "center", "right", "top", "bottom"] as const) {
        await store.getState().openItemAt("i1", i1Leaf, edge);
      }
      expect(store.getState().layout).toBe(before); // byte-identical: the very same object, untouched
      expect(store.getState().focusedLeafId).toBe(focusBefore);
      expect(api.calls.filter((c) => c.startsWith("setSetting:ui.view:p1")).length).toBe(persists); // nothing persisted
    });

  });

  describe("the view a home upgraded from rooms opens on", () => {
    it("a legacy {tabs, activeTab} layout from the Space row is migrated (client-side skew defense)", async () => {
      const legacy = { type: "leaf", id: "L", tabs: ["L1", "L2"], activeTab: "L2" } as unknown as Layout;
      api.data.spaces.push(space("s3", "p1", "Legacy", { layout: legacy }));
      api.data.items.s3 = [item("L1", "s3"), item("L2", "s3")];
      api.data.settings["ui.activeSpaceId"] = "s3";
      const store = createAppStore(api); await store.getState().boot();
      expect(store.getState().layout).toEqual({ type: "leaf", id: "L", itemId: "L2" }); // collapsed to activeTab
      expect(store.getState().items.map((i) => i.id)).toEqual(["L1", "L2"]); // the space it lands in, L1 unopened
    });

    it("a corrupt layout migrates to an empty pane, items intact and unopened", async () => {
      api.data.spaces.push(space("s4", "p1", "Corrupt", { layout: { bogus: true } as unknown as Layout }));
      api.data.items.s4 = [item("C1", "s4")];
      api.data.settings["ui.activeSpaceId"] = "s4";
      const store = createAppStore(api); await store.getState().boot();
      expect(store.getState().layout).toMatchObject({ type: "leaf", itemId: null });
      expect(store.getState().items.map((i) => i.id)).toEqual(["C1"]);
    });
  });

  describe("layout helpers", () => {
    it("hasLeafIn finds leaves at any depth", () => {
      const l = split("s", "row", [leaf("a", "i1"), split("s2", "col", [leaf("b", null), leaf("c", "i2")])]);
      expect(hasLeafIn(l, "a")).toBe(true);
      expect(hasLeafIn(l, "c")).toBe(true);
      expect(hasLeafIn(l, "s2")).toBe(false); // splits are not leaves
      expect(hasLeafIn(l, "zz")).toBe(false);
      expect(hasLeafIn(leaf("only", null), "only")).toBe(true);
    });

  });
});

describe("the session's terminal (W4)", () => {
  afterEach(() => { vi.useRealTimers(); });
  const withSession = () => fakeApi({
    items: { s1: [item("i9", "s1", { kind: "session", title: "Fake agent session", refId: "se1" })] },
    sessions: [session("se1", "s1")],
  });

  it("is lazy: nothing reaches the server until the terminal is actually asked for", async () => {
    const a = withSession();
    const store = createAppStore(a);
    await store.getState().boot();
    await store.getState().openSession("se1");
    expect(a.calls.some((c) => c.startsWith("openSessionTerminal"))).toBe(false);
    expect(store.getState().sessionTerminals["se1"]).toBeUndefined();
  });

  it("two opens racing (StrictMode double-mount) still create exactly one terminal", async () => {
    const a = withSession();
    a.delays["openSessionTerminal:se1"] = 10;
    const store = createAppStore(a);
    await store.getState().boot();
    await Promise.all([store.getState().ensureSessionTerminal("se1"), store.getState().ensureSessionTerminal("se1")]);
    expect(a.calls.filter((c) => c === "openSessionTerminal:se1")).toHaveLength(1);
  });

  it("deleting the session disposes the renderer-side terminal", async () => {
    const a = withSession();
    const store = createAppStore(a);
    await store.getState().boot();
    await store.getState().ensureSessionTerminal("se1");
    await store.getState().deleteItem("i9");
    expect(a.disposed).toEqual(["term-se1"]); // the xterm + scrollback go with the session
    expect(store.getState().sessionTerminals["se1"]).toBeUndefined();
  });

  it("closing the session's pane from the layout keeps the terminal — that is what makes reopening a restore", async () => {
    const a = withSession();
    const store = createAppStore(a);
    await store.getState().boot();
    await store.getState().openItem("i9");
    await store.getState().ensureSessionTerminal("se1");
    await store.getState().closeFromLayout("i9");
    expect(a.disposed).toEqual([]);
    expect(store.getState().sessionTerminals["se1"]).toBe("term-se1");
  });
});

describe("agent probe + the install card's terminal prefill (W4)", () => {
  const withSession = () => fakeApi({
    items: { s1: [item("i9", "s1", { kind: "session", title: "Fake agent session", refId: "se1" })] },
    sessions: [session("se1", "s1")],
  });

  it("re-probes the agents when the server reports a verified auth failure", async () => {
    // The prompter is what makes an auth failure actionable: `agentAvailability` turns a probe that
    // says `loggedIn: false` into the card holding the login command. Without this the store's copy
    // of the probe still says the agent is fine, and the user gets a text box that will fail the
    // next message exactly the same way.
    const a = withSession();
    const store = createAppStore(a);
    await store.getState().boot();
    const before = a.calls.filter((c) => c === "probeAgents:true").length;
    const ev = { seq: 9, sessionId: "se1", event: sessionEvent("error", { message: "boom", failure: "auth" as const }) };
    store.getState().applySessionEvent({ ...ev, ephemeral: false });
    await vi.waitFor(() => expect(a.calls.filter((c) => c === "probeAgents:true")).toHaveLength(before + 1));
  });

  it("does not re-probe for an error that is not about credentials", async () => {
    // The mutant: re-probe on every error. Five child processes per failing turn, on the machine of
    // anyone whose tests fail — which is the ordinary case.
    const a = withSession();
    const store = createAppStore(a);
    await store.getState().boot();
    const before = a.calls.filter((c) => c === "probeAgents:true").length;
    store.getState().applySessionEvent({
      seq: 9, sessionId: "se1", ephemeral: false,
      event: sessionEvent("error", { message: "TypeError: x is not a function" }),
    });
    await new Promise((r) => setTimeout(r, 0));
    expect(a.calls.filter((c) => c === "probeAgents:true")).toHaveLength(before);
  });

  it("collapses a mount storm into one call, but never lets a cheap call satisfy a forced one", async () => {
    const a = withSession();
    a.delays["probeAgents"] = 10;
    const store = createAppStore(a);
    await store.getState().boot();
    await Promise.all([store.getState().probeAgents(), store.getState().probeAgents(), store.getState().probeAgents()]);
    expect(a.calls.filter((c) => c === "probeAgents:false")).toHaveLength(1);

    // A forced probe running alongside cheap ones is its own request — the cheap one in flight may have
    // asked the machine before the user finished installing.
    const both = Promise.all([store.getState().probeAgents(), store.getState().probeAgents(true)]);
    await both;
    expect(a.calls.filter((c) => c === "probeAgents:true")).toHaveLength(1);
    expect(a.calls.filter((c) => c === "probeAgents:false")).toHaveLength(2);
  });

  /* The dock is the bottom placement's (Settings ▸ General ▸ Terminals); the default — a tab of the
     side pane — is store-new-tab.test.ts's. */
  it("prefillTerminal, docked to the bottom, opens the dock and TYPES the command — with no trailing newline, so nothing runs", async () => {
    const a = withSession();
    const store = createAppStore(a);
    await store.getState().boot();
    store.setState({ terminalDock: "bottom" });
    await store.getState().prefillTerminal("se1", "npm install -g @anthropic-ai/claude-code");

    expect(store.getState().sessionDock["se1"]).toEqual({ kind: "terminal" });
    expect(a.calls).toContain("openSessionTerminal:se1");
    const write = a.calls.find((c) => c.startsWith("prefillTerminal:"))!;
    expect(write).toBe("prefillTerminal:term-se1=npm install -g @anthropic-ai/claude-code");
    // The mutant: a trailing "\n" (or "\r") is what EXECUTES the line. Realm offers; the user presses Return.
    const data = write.slice("prefillTerminal:term-se1=".length);
    expect(data).not.toMatch(/[\r\n]/);
  });

  it("prefillTerminal racing the dock's own restore effect still gets a terminal to write into", async () => {
    // Opening the dock makes TerminalDock mount and call ensureSessionTerminal itself. If the dedup
    // guard returned early instead of joining that call, prefillTerminal would resume with no terminal
    // id and silently write nothing — the "Open in terminal" button would do nothing at all.
    const a = withSession();
    a.delays["openSessionTerminal:se1"] = 10;
    const store = createAppStore(a);
    await store.getState().boot();
    store.setState({ terminalDock: "bottom" });
    const drawerEffect = store.getState().ensureSessionTerminal("se1"); // mounts first, in flight
    await store.getState().prefillTerminal("se1", "codex login");
    await drawerEffect;
    expect(a.calls.filter((c) => c === "openSessionTerminal:se1")).toHaveLength(1);
    expect(a.calls).toContain("prefillTerminal:term-se1=codex login");
  });

  it("booted only flips once boot has finished — onboarding must not flash on a populated home", async () => {
    const a = fakeApi();
    a.delays["listSpaces"] = 5;
    const store = createAppStore(a);
    expect(store.getState().booted).toBe(false);
    const p = store.getState().boot();
    expect(store.getState().booted).toBe(false); // spaces are still [] here — the flash window
    await p;
    expect(store.getState().booted).toBe(true);
    expect(store.getState().spaces).toHaveLength(2);
  });
});

/** Plan 7 W3: the diff pane's own item, and the refreshes that keep it honest. */
describe("diff panes", () => {
  const env: Environment = { id: "env1", spaceId: "s1", path: "/tmp/wt", branch: "realm/x", kind: "worktree", portBlockStart: 41010, createdAt: 0, updatedAt: 0 };
  const withEnv = () => fakeApi({ environments: { s1: [env] }, diffs: { "/tmp/wt": { root: "/tmp/wt", branch: "realm/x", files: [], totalFiles: 0, truncated: false } } });

  it("keeps the newer of two overlapping refreshes, whichever answers last", async () => {
    // A Stage click refreshes twice — its own, and the `workspace.changed` broadcast — and git can
    // answer them in either order. The older answer landing last showed a staged file as unstaged.
    const a = withEnv();
    const store = createAppStore(a);
    await store.getState().boot();
    const older = { root: "/tmp/wt", branch: "realm/x", files: [{ path: "a.txt", oldPath: null, status: "modified", staged: false, additions: 1, deletions: 0 }], totalFiles: 1, truncated: false };
    const newer = { ...older, files: [{ ...older.files[0]!, staged: true }] };
    let answerOlder!: () => void;
    a.diff = (async () => {
      a.diff = async () => newer as never;
      await new Promise<void>((r) => { answerOlder = r; });
      return older as never;
    }) as typeof a.diff;
    const first = store.getState().refreshDiff("/tmp/wt");
    await store.getState().refreshDiff("/tmp/wt");
    answerOlder();
    await first;
    expect(store.getState().diffs["/tmp/wt"]).toEqual(newer);
  });

  it("makes one diff item per environment and goes back to it the second time", async () => {
    const a = withEnv();
    const store = createAppStore(a);
    await store.getState().boot();
    await store.getState().openDiff("env1");
    const created = a.calls.filter((c) => c.startsWith("createItem:"));
    expect(created).toEqual(["createItem:s1|diff|env1"]);
    const itemId = store.getState().items.find((i) => i.kind === "diff")!.id;
    await store.getState().openDiff("env1");
    // A second "show changes" focuses the pane that exists; it does not accumulate panes.
    expect(a.calls.filter((c) => c.startsWith("createItem:"))).toEqual(created);
    expect(store.getState().items.filter((i) => i.kind === "diff").map((i) => i.id)).toEqual([itemId]);
  });

  it("names the item \"Changes\", and renames one still named for its branch", async () => {
    // The branch moved inside the view; the tab says what it shows.
    const a = withEnv();
    const store = createAppStore(a);
    await store.getState().boot();
    await store.getState().openDiff("env1");
    expect(store.getState().items.find((i) => i.kind === "diff")?.title).toBe("Changes");

    const old = fakeApi({ environments: { s1: [env] }, items: { s1: [item("i-d", "s1", { kind: "diff", refId: "env1", title: "Changes · realm/x" })] } });
    const again = createAppStore(old);
    await again.getState().boot();
    await again.getState().openDiff("env1");
    expect(again.getState().items.find((i) => i.id === "i-d")?.title).toBe("Changes");
    expect(old.calls.some((c) => c.startsWith("createItem:"))).toBe(false);
  });

  it("opens as a tab of the focused pane's side pane — the pane keeps what it shows, and no column of its own", async () => {
    const a = withEnv();
    const store = createAppStore(a);
    await store.getState().boot();
    await store.getState().openItem("i1"); // the terminal occupies the only leaf, focused
    await store.getState().openDiff("env1");
    const diff = store.getState().items.find((i) => i.kind === "diff")!.id;
    // THE MUTANTS: the old split beside it, or an open in its place that evicts what was there.
    expect(findSidePane(store.getState().layout!, "i1")?.tabs).toEqual([diff]);
    expect(primaryLeaves(store.getState().layout!).map((l) => l.itemId)).toEqual(["i1"]);
    expect(store.getState().focusedLeafId).toBe(findLeafOfItem(store.getState().layout!, diff)!.id);
  });

  it("joins the side pane of the session working in that checkout — beside its browser, not a third column", async () => {
    // The owner's report (10-04): Changes opened as its own column beside a session and its browser.
    const a = fakeApi({
      environments: { s1: [env] },
      diffs: { "/tmp/wt": { root: "/tmp/wt", branch: "realm/x", files: [], totalFiles: 0, truncated: false } },
      sessions: [session("se1", "s1", { environmentId: "env1" })],
      items: { s1: [item("i-se1", "s1", { kind: "session", refId: "se1", title: "Lead" }), item("i-br", "s1", { kind: "browser", refId: "br", title: "Browser" })] },
    });
    const store = createAppStore(a);
    await store.getState().boot();
    await store.getState().openItem("i-se1");
    await store.getState().openInSidePane("se1", "i-br");
    store.getState().focusLeaf(findLeafOfItem(store.getState().layout!, "i-br")!.id);
    await store.getState().openDiff("env1");
    const diff = store.getState().items.find((i) => i.kind === "diff")!.id;
    expect(findSidePane(store.getState().layout!, "i-se1")?.tabs).toEqual(["i-br", diff]);
    expect(primaryLeaves(store.getState().layout!)).toHaveLength(1);
    // A second open goes to that tab rather than making another.
    await store.getState().openItem("i-br");
    await store.getState().openDiff("env1");
    expect(findSidePane(store.getState().layout!, "i-se1")).toMatchObject({ itemId: diff, tabs: ["i-br", diff] });
  });

  it("refreshes gitInfo alongside the diff, so the prompter's chips cannot disagree with the pane", async () => {
    const a = withEnv();
    const store = createAppStore(a);
    await store.getState().boot();
    await store.getState().refreshDiff("/tmp/wt");
    expect(a.calls).toContain("diff:/tmp/wt");
    expect(a.calls).toContain("gitInfo:/tmp/wt");
  });

  it("re-reads every held diff on a workspace change, not only the one that was written", async () => {
    const a = fakeApi({ diffs: {
      "/tmp/one": { root: "/tmp/one", branch: "a", files: [], totalFiles: 0, truncated: false },
      "/tmp/two": { root: "/tmp/two", branch: "b", files: [], totalFiles: 0, truncated: false },
    } });
    const store = createAppStore(a);
    await store.getState().boot();
    await Promise.all([store.getState().refreshDiff("/tmp/one"), store.getState().refreshDiff("/tmp/two")]);
    a.calls.length = 0;
    await store.getState().refreshAllDiffs();
    // Two panes may be looking at ONE repository through two cwds; only the server knows they match.
    expect(a.calls.filter((c) => c.startsWith("diff:")).sort()).toEqual(["diff:/tmp/one", "diff:/tmp/two"]);
  });

  it("drops a patch for a file that is no longer changed", async () => {
    const a = withEnv();
    const store = createAppStore(a);
    await store.getState().boot();
    store.setState({ patches: { [patchKey("/tmp/wt", "gone.ts", false)]: {
      path: "gone.ts", oldPath: null, staged: false, binary: false, hunks: [], truncated: false, truncatedReason: null, additions: 0, deletions: 0,
    } } });
    await store.getState().refreshDiff("/tmp/wt"); // the fake's summary has no files
    expect(store.getState().patches).toEqual({});
  });

  it("keeps diffs as the focus moves between spaces, and clears them when the profile changes", async () => {
    const a = withEnv();
    const store = createAppStore(a);
    await store.getState().boot();
    await store.getState().refreshDiff("/tmp/wt");
    expect(store.getState().diffs["/tmp/wt"]).not.toBeUndefined();
    // Every pane that could show one is still loaded: nothing to throw away.
    await store.getState().selectSpace("s2");
    expect(store.getState().diffs["/tmp/wt"]).not.toBeUndefined();
    await store.getState().selectProfile("p2");
    expect(store.getState().diffs).toEqual({});
    expect(store.getState().patches).toEqual({});
  });
});

describe("@-mentions in the draft (Plan 8 W4)", () => {
  const withSkills = (agentKind: "claude" | "acp:cursor" = "claude") => fakeApi({
    items: { s1: [item("i2", "s1", { kind: "session", refId: "se1", title: "Sess" })] },
    sessions: [session("se1", "s1", { agentKind })],
    skills: { s1: [skillRow("mac"), skillRow("notes"), skillRow("web", { enabled: false }), skillRow("broken", { valid: false, reason: "no `name`" })] },
  });
  const ready = async (agentKind: "claude" | "acp:cursor" = "claude") => {
    const a = withSkills(agentKind);
    const store = createAppStore(a);
    await store.getState().boot();
    await store.getState().openSession("se1"); // the real path that loads the library
    return { a, store };
  };

  it("opening a skills-capable session fetches the space's library; setDraft recognises an exact enabled @id and NOTHING else", async () => {
    const { a, store } = await ready();
    expect(a.calls).toContain("listSkills:s1");
    store.getState().setDraft("se1", "use @mac now");
    expect(store.getState().draftMentions.se1).toEqual(["mac"]);
    // Disabled and invalid skills are not mentionable; neither is an email or a prefix.
    store.getState().setDraft("se1", "@web and @broken and carlton@mac and @mac-extras");
    expect(store.getState().draftMentions.se1).toEqual([]);
  });

  it("sendMessage declares the recognised mentions on the wire, from the FINAL text", async () => {
    const { a, store } = await ready();
    store.getState().setDraft("se1", "use @mac now");
    await store.getState().sendMessage("se1", "use @mac now");
    expect(a.sent[0]).toEqual({ id: "se1", text: "use @mac now", attachments: [], mentions: ["mac"] });
  });

  it("a mention-free message declares nothing — the wire shape older tests assert on is untouched", async () => {
    const { a, store } = await ready();
    await store.getState().sendMessage("se1", "plain");
    expect(a.sent[0]).toEqual({ id: "se1", text: "plain", attachments: [] });
  });

  it("a recognised mention SURVIVES the skill disappearing from the library — degradation is the server's job, not amnesia here", async () => {
    const { a, store } = await ready();
    store.getState().setDraft("se1", "@mac go");
    a.data.skills.s1 = [];
    await store.getState().refreshSkills("s1");
    // Still recognised (its token is still in the text), still declared at send: the server strips
    // the @ and does not resolve, instead of the wire carrying a literal @mac.
    store.getState().setDraft("se1", "@mac go please");
    expect(store.getState().draftMentions.se1).toEqual(["mac"]);
    await store.getState().sendMessage("se1", "@mac go please");
    expect(a.sent[0]!.mentions).toEqual(["mac"]);
  });

  it("editing the token away drops the recognition", async () => {
    const { store } = await ready();
    store.getState().setDraft("se1", "@mac go");
    store.getState().setDraft("se1", "go");
    expect(store.getState().draftMentions.se1).toEqual([]);
  });

  it("recognises no skill for an agent Realm cannot inject skills into — a Cursor draft's @notes is just text", async () => {
    const { a, store } = await ready("acp:cursor");
    // The library IS fetched: @Mac reaches every agent, so the @ list has to know whether the space has it.
    expect(a.calls).toContain("listSkills:s1");
    await store.getState().refreshSkills("s1");
    store.getState().setDraft("se1", "use @notes now");
    expect(store.getState().draftMentions.se1).toEqual([]);
    await store.getState().sendMessage("se1", "use @notes now");
    expect(a.sent[0]).toEqual({ id: "se1", text: "use @notes now", attachments: [] });
  });

  it("…but recognises @mac there, which the server hands over by its instructions", async () => {
    const { a, store } = await ready("acp:cursor");
    await store.getState().refreshSkills("s1");
    store.getState().setDraft("se1", "use @mac now");
    expect(store.getState().draftMentions.se1).toEqual(["mac"]);
    await store.getState().sendMessage("se1", "use @mac now");
    expect(a.sent[0]!.mentions).toEqual(["mac"]);
  });

  it("a named file or app rides beside the text, kept exactly while its chip is — and the send carries it", async () => {
    const { a, store } = await ready();
    const label = store.getState().addMentionRef("se1", { kind: "file", path: "/repo/src/auth.ts" }, ["auth.ts", "src/auth.ts"]);
    expect(label).toBe("auth.ts");
    // A second file of the same name is told apart by its folder; the same file twice is one entry.
    expect(store.getState().addMentionRef("se1", { kind: "file", path: "/repo/test/auth.ts" }, ["auth.ts", "test/auth.ts"])).toBe("test/auth.ts");
    expect(store.getState().addMentionRef("se1", { kind: "file", path: "/repo/src/auth.ts" }, ["auth.ts"])).toBe("auth.ts");
    store.getState().setDraft("se1", "compare @[auth.ts] with @[test/auth.ts] ");
    expect(store.getState().draftRefs.se1!.map((r) => r.label)).toEqual(["auth.ts", "test/auth.ts"]);
    store.getState().setDraft("se1", "compare @[auth.ts] ");
    expect(store.getState().draftRefs.se1!.map((r) => r.label)).toEqual(["auth.ts"]);
    await store.getState().sendMessage("se1", "compare @[auth.ts]");
    expect(a.sent[0]).toEqual({ id: "se1", text: "compare @[auth.ts]", attachments: [], mentionRefs: [{ kind: "file", label: "auth.ts", path: "/repo/src/auth.ts" }] });
  });

  it("deleting the session's item drops its draft mentions with the draft", async () => {
    const { store } = await ready();
    store.getState().setDraft("se1", "@mac go");
    expect(store.getState().draftMentions.se1).toEqual(["mac"]);
    await store.getState().deleteItem("i2");
    expect(store.getState().draftMentions.se1).toBeUndefined();
  });
});

/**
 * Element chips in the draft. The sidecar is `draftMentions`' twin and follows the same one rule — an
 * entry lives exactly as long as its token does — but it answers a different question at send: what
 * the agent is told ABOUT the thing the user pointed at.
 */
describe("element chips in the draft", () => {
  const PICKED: BrowserPickedElement = {
    ref: 42, url: "https://example.com/login", title: "Sign in",
    rect: { x: 4, y: 8, w: 90, h: 32 },
    selector: "#submit", tag: "button", role: "button", name: "Sign in",
    text: "Sign in", html: '<button id="submit">Sign in</button>',
  };
  const ready = async () => {
    const a = fakeApi({
      items: { s1: [item("i2", "s1", { kind: "session", refId: "se1", title: "Sess" })] },
      sessions: [session("se1", "s1", { agentKind: "claude" })],
      // A live `mac` in the library, so the label-sanitising test below is testing something.
      skills: { s1: [skillRow("mac")] },
    });
    const store = createAppStore(a);
    await store.getState().boot();
    await store.getState().openSession("se1");
    return { a, store };
  };

  it("appends a chip token to the draft and keeps the element beside it", () => {
    const store = createAppStore(fakeApi());
    expect(store.getState().addElementChip("se1", PICKED)).toBe('button "Sign in"');
    expect(store.getState().drafts.se1).toBe('@[button "Sign in"] ');
    expect(store.getState().draftElements.se1).toEqual([{ label: 'button "Sign in"', element: PICKED }]);
  });

  it("lands after what the user has already typed, without gluing itself to the last word", () => {
    const store = createAppStore(fakeApi());
    store.getState().setDraft("se1", "make this blue:");
    store.getState().addElementChip("se1", PICKED);
    expect(store.getState().drafts.se1).toBe('make this blue: @[button "Sign in"] ');
  });

  it("forgets an element the moment its token leaves the text", () => {
    const store = createAppStore(fakeApi());
    store.getState().addElementChip("se1", PICKED);
    store.getState().setDraft("se1", "make this blue");
    expect(store.getState().draftElements.se1).toEqual([]);
  });

  it("sends the picked elements alongside the raw text the transcript will keep", async () => {
    const { a, store } = await ready();
    store.getState().addElementChip("se1", PICKED);
    const text = store.getState().drafts.se1!.trim();
    await store.getState().sendMessage("se1", text);
    expect(a.sent[0]).toEqual({
      id: "se1", text: '@[button "Sign in"]', attachments: [],
      elements: [{ label: 'button "Sign in"', element: PICKED }],
    });
  });

  it("an element whose chip was deleted before send does not go — the final text decides, not the sidecar", async () => {
    const { a, store } = await ready();
    store.getState().addElementChip("se1", PICKED);
    await store.getState().sendMessage("se1", "never mind");
    expect(a.sent[0]).toEqual({ id: "se1", text: "never mind", attachments: [] });
  });

  it("⌘⇧↩ carries the picked elements into the dispatched session, and leaves none behind", async () => {
    const { a, store } = await ready();
    store.getState().addElementChip("se1", PICKED);
    await store.getState().dispatchDraft("se1");
    expect(a.sent[0]).toMatchObject({ text: '@[button "Sign in"]', elements: [{ label: 'button "Sign in"', element: PICKED }] });
    expect(a.sent[0]!.id).not.toBe("se1"); // the dispatch went to the NEW session
    expect(store.getState().draftElements.se1).toEqual([]);
  });

  it("does not let a page's own name for a button declare a skill mention the user never typed", async () => {
    const { a, store } = await ready();
    // A page can call its button whatever it likes. `hi @mac` in a label would otherwise be scanned
    // as a live mention at send, resolved by the server, and prepended to the turn as /realm:mac.
    store.getState().addElementChip("se1", { ...PICKED, name: "hi @mac" });
    const text = store.getState().drafts.se1!.trim();
    expect(text).toBe('@[button "hi mac"]');
    await store.getState().sendMessage("se1", text);
    expect(a.sent[0]!.mentions).toBeUndefined();
  });

  it("refuses the chip that would make the message unsendable, rather than letting the wire refuse it", () => {
    const store = createAppStore(fakeApi());
    for (let i = 0; i < MAX_ELEMENT_CHIPS; i++) expect(store.getState().addElementChip("se1", PICKED)).not.toBeNull();
    expect(store.getState().addElementChip("se1", PICKED)).toBeNull();
    expect(store.getState().draftElements.se1).toHaveLength(MAX_ELEMENT_CHIPS);
    // …and the refused pick left no half-chip behind in the text.
    expect(scanElementChips(store.getState().drafts.se1!)).toHaveLength(MAX_ELEMENT_CHIPS);
  });

  it("sends a pick off a device as the same chip, its picture riding as the message's attachment", async () => {
    // THE MUTANT: a device element the chip machinery reads as a page's — no label it could be named
    // by, and an element the wire would refuse. The simulator pane's picks go out through this path.
    const { a, store } = await ready();
    const shot = "/realm/tmp/attachments/f00d-iphone-general-button.png";
    const DEVICE: DevicePickedElement = {
      role: "Button", label: "General", value: "", id: null, enabled: true,
      frame: { x: 16, y: 300, width: 370, height: 44 }, screen: { width: 402, height: 874 }, units: "points",
      simulator: { id: "01JD2ZQ5Y3W8ZGZ1X6M2R7S9TA", kind: "iPhone", platform: "ios", physical: false, app: "Settings", shot },
    };
    expect(store.getState().addElementChip("se1", DEVICE)).toBe("iPhone · General button");
    store.getState().attachPicked("se1", [{ path: shot, mime: "image/png", name: "f00d-iphone-general-button.png", size: 2048 }]);
    await store.getState().sendMessage("se1", store.getState().drafts.se1!.trim());
    expect(a.sent[0]).toMatchObject({
      text: "@[iPhone · General button]", attachments: [{ path: shot, mime: "image/png" }],
      elements: [{ label: "iPhone · General button", element: DEVICE }],
    });
    expect(ElementChipSchema.parse(a.sent[0]!.elements![0])).toEqual({ label: "iPhone · General button", element: DEVICE });
  });

  it("deleting the session's item drops its picked elements with the draft", async () => {
    const { store } = await ready();
    store.getState().addElementChip("se1", PICKED);
    await store.getState().deleteItem("i2");
    expect(store.getState().draftElements.se1).toBeUndefined();
  });
});

describe("annotation chips (Plan 26 W7d)", () => {
  const pin = (n: number): BrowserPickedElement => ({
    ref: 40 + n, url: "https://example.com/list", title: "List", rect: { x: 0, y: 0, w: 1, h: 1 },
    selector: `li:nth-of-type(${n})`, tag: "li", role: "listitem", name: `Item ${n}`, text: `Item ${n}`, html: "<li></li>",
  });
  const ready = async () => {
    const a = fakeApi({
      items: { s1: [item("i2", "s1", { kind: "session", refId: "se1", title: "Sess" })] },
      sessions: [session("se1", "s1", { agentKind: "claude" })],
    });
    const store = createAppStore(a);
    await store.getState().boot();
    await store.getState().openSession("se1");
    return { a, store };
  };

  it("several pins go into the draft as ONE token, and every pin rides the wire with its number", async () => {
    const { a, store } = await ready();
    expect(store.getState().addAnnotationChip("se1", [pin(1), pin(2)], "shot.png")).toBe("2 annotations");
    const text = store.getState().drafts.se1!;
    expect(text).toBe("@[2 annotations] ");
    await store.getState().sendMessage("se1", `look ${text}`);
    expect(a.sent[0]!.elements).toEqual([
      { label: "2 annotations", element: pin(1), pin: 1, shot: "shot.png" },
      { label: "2 annotations", element: pin(2), pin: 2, shot: "shot.png" },
    ]);
  });

  it("deleting the token forgets every pin it stood for", async () => {
    const { store } = await ready();
    store.getState().addAnnotationChip("se1", [pin(1), pin(2), pin(3)], null);
    store.getState().setDraft("se1", "never mind");
    expect(store.getState().draftElements.se1).toEqual([]);
  });

  it("a second annotation is its own chip, not a second name for the first", async () => {
    const { store } = await ready();
    store.getState().addAnnotationChip("se1", [pin(1), pin(2)], null);
    expect(store.getState().addAnnotationChip("se1", [pin(3), pin(4)], null)).toBe("2 annotations 2");
    expect(store.getState().drafts.se1).toBe("@[2 annotations] @[2 annotations 2] ");
  });

  it("counts every pin against what one message carries, and refuses rather than build a draft that bounces", async () => {
    /* THE mutant: count the token, not its pins. Two annotations of five would look fine in the
       composer and then fail the wire's own limit on send, with the user holding a message they cannot post. */
    const { store } = await ready();
    store.getState().addAnnotationChip("se1", [1, 2, 3, 4, 5].map(pin), null);
    expect(store.getState().addAnnotationChip("se1", [6, 7, 8, 9].map(pin), null)).toBeNull();
    expect(store.getState().draftElements.se1).toHaveLength(5);
    expect(store.getState().addAnnotationChip("se1", [6, 7, 8].map(pin), null)).toBe("3 annotations");
    expect(store.getState().addAnnotationChip("se1", [], null)).toBeNull();
  });
});

describe("browser watching state (Plan 11 W4)", () => {
  it("applyBrowserAction appends per browser and caps the ring at BROWSER_ACTIONS_MAX", () => {
    const store = createAppStore(fakeApi());
    for (let i = 0; i < BROWSER_ACTIONS_MAX + 3; i++) {
      store.getState().applyBrowserAction({ browserId: "b1", text: `Action ${i}`, ok: true, ts: i });
    }
    store.getState().applyBrowserAction({ browserId: "b2", text: "Other pane", ok: false, ts: 99 });
    const b1 = store.getState().browserActions.b1!;
    expect(b1).toHaveLength(BROWSER_ACTIONS_MAX);
    expect(b1.at(-1)!.text).toBe(`Action ${BROWSER_ACTIONS_MAX + 2}`); // newest kept
    expect(b1[0]!.text).toBe("Action 3"); // oldest dropped
    expect(store.getState().browserActions.b2).toEqual([{ text: "Other pane", ok: false, ts: 99 }]);
  });

  it("applyBrowserDriving sets on true and REMOVES on false — a settle can never leave the flag around", () => {
    const store = createAppStore(fakeApi());
    store.getState().applyBrowserDriving({ browserId: "b1", driving: true });
    expect(store.getState().browserDriving).toEqual({ b1: true });
    store.getState().applyBrowserDriving({ browserId: "b1", driving: false });
    expect(store.getState().browserDriving).toEqual({});
    // Clearing what was never set is a no-op, not an entry.
    store.getState().applyBrowserDriving({ browserId: "bX", driving: false });
    expect(store.getState().browserDriving).toEqual({});
  });

  it("applyTerminalDriving keeps the browser's contract: set on true, REMOVE on false", () => {
    const store = createAppStore(fakeApi());
    store.getState().applyTerminalDriving({ terminalId: "t1", driving: true });
    expect(store.getState().terminalDriving).toEqual({ t1: true });
    store.getState().applyTerminalDriving({ terminalId: "t1", driving: false });
    expect(store.getState().terminalDriving).toEqual({});
    store.getState().applyTerminalDriving({ terminalId: "tX", driving: false });
    expect(store.getState().terminalDriving).toEqual({});
  });

  it("deleting a terminal item drops its driving flag, so a reused id starts blank", async () => {
    const store = createAppStore(fakeApi({ items: { s1: [item("i1", "s1", { kind: "terminal", refId: "t1", title: "work" })] } }));
    await store.getState().boot();
    store.getState().applyTerminalDriving({ terminalId: "t1", driving: true });
    await store.getState().deleteItem("i1");
    expect(store.getState().terminalDriving.t1).toBeUndefined();
  });

  it("deleting a browser item drops its ticker ring and driving flag", async () => {
    const store = createAppStore(fakeApi({ items: { s1: [item("i1", "s1", { kind: "browser", refId: "b1", title: "Browser" })] } }));
    await store.getState().boot();
    store.getState().applyBrowserAction({ browserId: "b1", text: "Clicked", ok: true, ts: 1 });
    store.getState().applyBrowserDriving({ browserId: "b1", driving: true });
    await store.getState().deleteItem("i1");
    expect(store.getState().browserActions.b1).toBeUndefined();
    expect(store.getState().browserDriving.b1).toBeUndefined();
  });
});

describe("under-strip: environment rebinding + the '+' menu's connectors cache (Plan 12 W1)", () => {
  const env = (id: string, spaceId: string, extra: Partial<Environment> = {}): Environment =>
    ({ id, spaceId, path: `/tmp/${id}`, branch: null, kind: "checkout", portBlockStart: null, createdAt: 0, updatedAt: 0, ...extra });
  const seed = () => fakeApi({
    items: { s1: [item("i2", "s1", { kind: "session", refId: "se1", title: "Fake agent session" })] },
    sessions: [session("se1", "s1", { environmentId: "envA", cwd: "/tmp/envA" })],
    environments: { s1: [env("envA", "s1", { kind: "primary" }), env("envB", "s1")] },
    // The primary is a repository: worktrees branch from it.
    gitInfo: { "/tmp/envA": { branch: "main", additions: 0, deletions: 0, dirty: 0, ahead: 0, behind: 0 } },
  });

  it("setSessionEnvironment sends EXACTLY the picked id and renders the server's answer (cwd follows)", async () => {
    const a = seed(); const store = createAppStore(a); await store.getState().boot();
    await store.getState().setSessionEnvironment("se1", "envB");
    expect(a.calls).toContain("setSessionEnvironment:se1=envB");
    expect(store.getState().sessions.se1).toMatchObject({ environmentId: "envB", cwd: "/tmp/envB" });
    // The chips must describe the NEW tree: a git refresh was kicked for the new cwd.
    await tick();
    expect(a.calls).toContain("gitInfo:/tmp/envB");
  });

  it("a session with events is refused by the (fake) server and the store keeps the truth", async () => {
    const a = seed();
    a.data.sessions[0] = session("se1", "s1", { environmentId: "envA", cwd: "/tmp/envA", lastEventSeq: 3 });
    const store = createAppStore(a); await store.getState().boot();
    await expect(store.getState().setSessionEnvironment("se1", "envB")).rejects.toThrow(/already run/);
    expect(store.getState().sessions.se1?.environmentId).toBe("envA");
  });

  it("moveSessionToNewWorktree creates AND selects — the worktree is titled from the draft's first words", async () => {
    const a = seed(); const store = createAppStore(a); await store.getState().boot();
    store.getState().setDraft("se1", "Fix the flaky checkpoint test before it bites again");
    await store.getState().moveSessionToNewWorktree("se1");
    expect(a.calls).toContain("createWorktree:s1");
    const made = a.data.environments.s1!.at(-1)!;
    expect(made.branch).toBe("realm/fix-the-flaky-checkpoint"); // first 4 words, slugged by the (fake) server
    // Creating without selecting is the named mutant: the session must now BE in the new worktree.
    expect(a.calls).toContain(`setSessionEnvironment:se1=${made.id}`);
    expect(store.getState().sessions.se1?.environmentId).toBe(made.id);
    expect(store.getState().environments[made.id]).toEqual(made); // the selector can render it at once
  });

  it("moveSessionToNewWorktree with an empty draft lets the server name it 'session'", async () => {
    const a = seed(); const store = createAppStore(a); await store.getState().boot();
    await store.getState().moveSessionToNewWorktree("se1");
    expect(a.data.environments.s1!.at(-1)!.branch).toBe("realm/session");
  });

  /* A space made from nothing is a plain folder (`~/Realm/<profile>/<space>`), and a plain folder has
     no worktrees. THE mutant for both: drop the check, and the server's refusal — "…is not a git
     repository, so it has no worktrees" — is what such a space shows the moment anyone asks. */
  it("in a plain folder there is no worktree to move into: the session stays where it is, and nothing is raised", async () => {
    const a = seed(); a.data.gitInfo = {};
    const store = createAppStore(a); await store.getState().boot();
    await store.getState().moveSessionToNewWorktree("se1");
    expect(a.calls.filter((c) => c.startsWith("createWorktree:"))).toEqual([]);
    expect(store.getState().sessions.se1?.environmentId).toBe("envA");
    expect(store.getState().toasts).toEqual([]);
    // …and the answer is kept where the prompter reads it, so it stops offering one.
    expect(spaceIsPlainFolder(store.getState(), "s1")).toBe(true);
  });

  it("'New session in a worktree' in a plain folder opens the session in the folder, and says nothing", async () => {
    const a = seed(); a.data.gitInfo = {};
    const store = createAppStore(a); await store.getState().boot();
    await store.getState().newSessionInWorktree(null, "s1");
    expect(a.calls.filter((c) => c.startsWith("createWorktree:"))).toEqual([]);
    expect(a.calls.filter((c) => c.startsWith("createSession:"))).toHaveLength(1);
    expect(store.getState().toasts).toEqual([]);
  });

  it("a folder nobody has asked git about is not called plain — only an answer is", async () => {
    const a = seed(); const store = createAppStore(a); await store.getState().boot();
    expect(spaceIsPlainFolder(store.getState(), "s1")).toBe(false);
    await store.getState().refreshGitInfo("/tmp/envA");
    expect(spaceIsPlainFolder(store.getState(), "s1")).toBe(false); // a repository
    a.data.gitInfo = {};
    await store.getState().refreshGitInfo("/tmp/envA");
    expect(spaceIsPlainFolder(store.getState(), "s1")).toBe(true);
  });

  it("moveSessionToSpace re-homes the session and its item, and leaves it on screen", async () => {
    const a = seed(); const store = createAppStore(a); await store.getState().boot();
    await store.getState().openItem("i2");
    await store.getState().moveSessionToSpace("se1", "s2");
    expect(a.calls).toContain("moveSessionToSpace:se1=s2");
    // Both spaces are this window's: the row is the same item, now in the other space's list.
    expect(store.getState().items.find((i) => i.id === "i2")?.spaceId).toBe("s2");
    expect(allItems(store.getState().layout!)).toEqual(["i2"]);
    expect(store.getState().sessions.se1?.spaceId).toBe("s2");
    expect(store.getState().sessionSpace.se1).toBe("s2");
    // …and the space it works in is now the current one.
    expect(store.getState().activeSpaceId).toBe("s2");
  });

  it("moveSessionToSpace into another profile's space takes it out of this window", async () => {
    const a = seed();
    a.data.spaces.push(space("s3", "p2", "Thesis"));
    const store = createAppStore(a); await store.getState().boot();
    await store.getState().openItem("i2");
    await store.getState().moveSessionToSpace("se1", "s3");
    expect(store.getState().items.map((i) => i.id)).not.toContain("i2");
    expect(allItems(store.getState().layout!)).not.toContain("i2");
  });

  it("moveSessionToSpace disposes the renderer's terminal for an UNSTARTED session — the server tore its pty down", async () => {
    const a = seed();
    a.data.sessionTerminals.se1 = { terminalId: "term-se1", itemId: "titem-se1" };
    a.data.sessions[0] = session("se1", "s1", { terminalItemId: "titem-se1" });
    const store = createAppStore(a); await store.getState().boot();
    store.setState({ sessionTerminals: { se1: "term-se1" } });
    await store.getState().moveSessionToSpace("se1", "s2");
    expect(a.disposed).toContain("term-se1");
    expect(store.getState().sessionTerminals.se1).toBeUndefined();
  });

  it("moveSessionToSpace KEEPS the terminal for a session that has run — its checkout came along, so the pty is still valid", async () => {
    const a = seed();
    a.data.sessionTerminals.se1 = { terminalId: "term-se1", itemId: "titem-se1" };
    a.data.sessions[0] = session("se1", "s1", { environmentId: "envA", cwd: "/tmp/envA", lastEventSeq: 3, terminalItemId: "titem-se1" });
    const store = createAppStore(a); await store.getState().boot();
    store.setState({ sessionTerminals: { se1: "term-se1" } });
    await store.getState().moveSessionToSpace("se1", "s2");
    expect(a.disposed).not.toContain("term-se1");
    expect(store.getState().sessionTerminals.se1).toBe("term-se1");
  });

  it("worktreeTitleFrom: first four words, clipped; whitespace-only is null", () => {
    expect(worktreeTitleFrom("Fix the flaky checkpoint test tomorrow")).toBe("Fix the flaky checkpoint");
    expect(worktreeTitleFrom("  one\n two  ")).toBe("one two");
    expect(worktreeTitleFrom("   \n ")).toBeNull();
    expect(worktreeTitleFrom("")).toBeNull();
    expect(worktreeTitleFrom("x".repeat(90))!.length).toBeLessThanOrEqual(40);
  });

  it("boot fetches the user's name; a failure degrades to '' instead of failing boot", async () => {
    const a = seed(); const store = createAppStore(a); await store.getState().boot();
    expect(store.getState().userName).toBe("Carlton");
    const b = seed();
    b.systemInfo = async () => { throw new Error("no scutil"); };
    const store2 = createAppStore(b); await store2.getState().boot();
    expect(store2.getState().booted).toBe(true);
    expect(store2.getState().userName).toBe("");
  });

  it("refreshConnectors caches per space, and mcp.serverStatus broadcasts patch the cache live", async () => {
    const a = seed();
    a.data.mcpServers = [mcpServer("m1", { name: "linear", enabled: true, status: "idle" })];
    const store = createAppStore(a); await store.getState().boot();
    await store.getState().refreshConnectors("s1");
    expect(store.getState().connectors.s1).toMatchObject([{ id: "m1", status: "idle" }]);
    // The live push is the ONLY thing that turns the dot — never a fixed status (named mutant).
    store.getState().applyMcpServerStatus({ id: "m1", status: "connected", oauthStatus: "unconfigured" });
    expect(store.getState().connectors.s1).toMatchObject([{ id: "m1", status: "connected" }]);
    store.getState().applyMcpServerStatus({ id: "m1", status: "circuit_open", oauthStatus: "reconnect_needed" });
    expect(store.getState().connectors.s1).toMatchObject([{ id: "m1", status: "circuit_open", oauthStatus: "reconnect_needed" }]);
  });
});

/** Plan 12 W3: the space page — a `space-page` item whose refId is the SPACE id (diff-pane precedent). */
describe("openSpacePage", () => {
  it("shows the space's Overview over the workspace, taking no item and no pane", async () => {
    const api = fakeApi();
    const store = createAppStore(api);
    await store.getState().boot();
    const layout = allItems(store.getState().layout!);
    store.getState().openSpacePage("s1");
    expect(store.getState().pageOverlay).toEqual({ kind: "space-page", refId: "s1", spaceId: "s1" });
    // THE MUTANT, and the one that shipped: create an item and adopt it into the layout.
    expect(api.calls.some((c) => c.startsWith("createItem:") && c.includes("space-page"))).toBe(false);
    expect(allItems(store.getState().layout!)).toEqual(layout);
    // A second open — with a tab this time — still lands the tab.
    store.getState().openSpacePage("s1", "connections");
    expect(store.getState().spacePageTab.s1).toBe("connections");
  });

  it("shows any space of the window's profile, and never another profile's", async () => {
    const api = fakeApi({ spaces: [space("s1", "p1", "Versed"), space("s2", "p1", "Homework"), space("s3", "p2", "Thesis")] });
    const store = createAppStore(api);
    await store.getState().boot(); // current: s1
    store.getState().openSpacePage("s2", "skills");
    expect(store.getState().pageOverlay).toEqual({ kind: "space-page", refId: "s2", spaceId: "s2" });
    // While it is up, that space is the current one.
    expect(store.getState().activeSpaceId).toBe("s2");
    store.getState().closePageOverlay();
    store.getState().openSpacePage("s3", "skills");
    expect(store.getState().pageOverlay).toBeNull();
    expect(api.calls.some((c) => c.startsWith("createItem:"))).toBe(false);
    // The tab preference still lands, so opening s3's page later starts where the caller asked.
    expect(store.getState().spacePageTab.s3).toBe("skills");
  });

  it("the tab selection is per space — one space's rail never leaks onto another's page", async () => {
    const store = createAppStore(fakeApi());
    await store.getState().boot();
    store.getState().setSpacePageTab("s1", "history");
    store.getState().setSpacePageTab("s2", "memory");
    expect(store.getState().spacePageTab).toEqual({ s1: "history", s2: "memory" });
  });
});

/** Plan 12 W4: the sidebar destinations — `library-page`/`connections-page` items whose refId is the
 *  kind's well-known sentinel (PAGE_REF_IDS) and whose spaceId is the vantage the page reads from. */
describe("app-level pages are an OVERLAY, not a pane", () => {
  /* The complaint this answers, in the user's own words: opening Agents, Library, Connections,
     Notifications, Scheduled tasks or Settings "shouldn't add to the sidebar at all" and shouldn't
     "interrupt the user's actual session split panes". They used to be layout items with sentinel
     refIds — each one split a pane, zoomed it, and left a row in the Open list, so unzooming
     afterwards left four pages sitting beside the session you were working in. */

  it("takes no item, no layout leaf and no sidebar row", async () => {
    const store = createAppStore(fakeApi());
    await store.getState().boot();
    const itemsBefore = store.getState().items.length;
    const layoutBefore = allItems(store.getState().layout!);

    store.getState().openDestinationPage("library-page");

    expect(store.getState().pageOverlay).toEqual({
      kind: "library-page", refId: PAGE_REF_IDS["library-page"], spaceId: store.getState().activeSpaceId,
    });
    // THE MUTANT, and the one that shipped: create an item and adopt it.
    expect(store.getState().items).toHaveLength(itemsBefore);
    expect(allItems(store.getState().layout!)).toEqual(layoutBefore);
  });

  it("leaves the workspace exactly as it was, however many pages are opened", async () => {
    const store = createAppStore(fakeApi());
    await store.getState().boot();
    await store.getState().splitFocused("row");
    const layout = allItems(store.getState().layout!);
    const focused = store.getState().focusedLeafId;

    for (const kind of ["library-page", "connections-page", "code-review-page", "schedules-page", "settings-page", "you-page"] as const) {
      store.getState().openDestinationPage(kind);
    }
    expect(allItems(store.getState().layout!)).toEqual(layout);
    expect(store.getState().focusedLeafId).toBe(focused);
    expect(store.getState().items.some((i) => i.kind.endsWith("-page"))).toBe(false);
  });

  it("prunes the page rows a home kept from when pages were items, a page since removed among them", async () => {
    /* THE MUTANT: prune by the pages this build has. A row for a page that is gone names a kind no
       list here holds, and it would stay in its space as an item nothing can draw. */
    const api = fakeApi({ items: { s1: [
      item("i-lib", "s1", { kind: "library-page", refId: PAGE_REF_IDS["library-page"], title: "Library" }),
      item("i-gone", "s1", { kind: "board-page" as Item["kind"], refId: "00000000000000000000000007", title: "Board" }),
      item("i-term", "s1", { title: "Terminal" }),
    ] } });
    const store = createAppStore(api);
    await store.getState().boot();
    expect(api.calls).toEqual(expect.arrayContaining(["deleteItem:i-lib", "deleteItem:i-gone"]));
    expect(api.calls).not.toContain("deleteItem:i-term");
    expect(store.getState().items.filter((i) => i.spaceId === "s1").map((i) => i.id)).toEqual(["i-term"]);
  });

  it("does nothing at all before a space is active", async () => {
    // The page reads FROM a space — its scope groups are computed from one — so there is nothing to
    // show yet, and a page over an empty workspace would have no vantage to render.
    const store = createAppStore(fakeApi({ spaces: [] }));
    await store.getState().boot();
    store.getState().openDestinationPage("library-page");
    expect(store.getState().pageOverlay).toBeNull();
  });

  it("a space's Overview and a profile ride the same slot", async () => {
    // One overlay, whatever kind of page is in it: two slots would be two pages able to cover each
    // other, which is the pane problem again in a smaller box.
    const store = createAppStore(fakeApi());
    await store.getState().boot();
    const spaceId = store.getState().activeSpaceId!;
    store.getState().openSpacePage(spaceId);
    expect(store.getState().pageOverlay).toEqual({ kind: "space-page", refId: spaceId, spaceId });
    store.getState().openProfilePage();
    expect(store.getState().pageOverlay!.kind).toBe("profile-page");
    expect(store.getState().items.some((i) => i.kind === "space-page")).toBe(false);
  });

  it("an opener still carries its tab, whether or not the page is already up", async () => {
    const store = createAppStore(fakeApi());
    await store.getState().boot();
    const spaceId = store.getState().activeSpaceId!;
    store.getState().openSpacePage(spaceId, "memory");
    expect(store.getState().spacePageTab[spaceId]).toBe("memory");
    store.getState().openSpacePage(spaceId, "connections");
    expect(store.getState().spacePageTab[spaceId]).toBe("connections");
  });
});

describe("openProfilePage (Plan 14 W2)", () => {
  it("shows the profile over the active space, taking no item and no pane", async () => {
    const api = fakeApi();
    const store = createAppStore(api);
    await store.getState().boot(); // active: s1 (profile p1)
    store.getState().openProfilePage();
    expect(store.getState().pageOverlay).toEqual({
      kind: "profile-page", refId: PAGE_REF_IDS["profile-page"], spaceId: "s1",
    });
    expect(api.calls.some((c) => c.startsWith("createItem:") && c.includes("profile-page"))).toBe(false);
    expect(store.getState().items.some((i) => i.kind === "profile-page")).toBe(false);
  });

  it("lands on the asked-for section, keyed by the ACTIVE space's profile", async () => {
    const store = createAppStore(fakeApi());
    await store.getState().boot(); // s1 → p1
    store.getState().openProfilePage("memory");
    expect(store.getState().profilePageTab.p1).toBe("memory");
    expect(store.getState().profilePageTab.p2).toBeUndefined();
  });

  it("a row opened in the workspace takes the page off it — otherwise the click changes nothing on screen", async () => {
    /* The page covers the pane host, so before this the sidebar row moved the layout and the focus
       underneath an opaque cover: nothing changed on screen and the keyboard ended up in a pane
       nobody could see. THE MUTANT: drop the reveal from `openItem` and this session is focused
       behind Settings. */
    const store = createAppStore(fakeApi());
    await store.getState().boot();
    const item = store.getState().items[0]!; // the fake space's one row
    store.getState().openDestinationPage("settings-page");
    expect(store.getState().pageOverlay!.kind).toBe("settings-page");
    await store.getState().openItem(item.id);
    expect(store.getState().pageOverlay).toBeNull();
  });

  it("…but a quiet open does not: a pane arriving beside you is no reason to close what you are reading", async () => {
    /* `openItemBesideQuiet` is the agent's own path — a document written beside you, a pane that
       must not steal the caret. It moves no focus, so there is nothing behind the page to reveal. */
    const store = createAppStore(fakeApi());
    await store.getState().boot();
    const item = store.getState().items[0]!;
    store.getState().openDestinationPage("settings-page");
    await store.getState().openItemBesideQuiet(item.id);
    expect(store.getState().pageOverlay!.kind).toBe("settings-page");
  });

  it("with no active space (mid-boot) it is a no-op rather than a page with no vantage", async () => {
    const api = fakeApi({ spaces: [] });
    const store = createAppStore(api);
    await store.getState().boot();
    store.getState().openProfilePage();
    expect(store.getState().pageOverlay).toBeNull();
    expect(api.calls.some((c) => c.startsWith("createItem:"))).toBe(false);
  });
});

describe("openSettingsPage (Plan 26 W7b)", () => {
  it("opens Settings over the workspace on the tab its opener names", async () => {
    /* The browser pane's "Browser settings" lands on Sign-ins. THE mutant: open the page and drop the
       tab, and the row opens Settings on whatever it last showed — Engines, the first time. */
    const store = createAppStore(fakeApi());
    await store.getState().boot();
    expect(store.getState().settingsPageTab).toBe("general");
    store.getState().openSettingsPage("signins");
    expect(store.getState().pageOverlay?.kind).toBe("settings-page");
    expect(store.getState().settingsPageTab).toBe("signins");
  });

  it("with no tab, keeps the one the page last showed", async () => {
    const store = createAppStore(fakeApi());
    await store.getState().boot();
    store.getState().setSettingsPageTab("keys");
    store.getState().openSettingsPage();
    expect(store.getState().settingsPageTab).toBe("keys");
  });
});

describe("attachPicked — a file main already wrote (Plan 26 W7b)", () => {
  const shot = (path: string, size = 2048) => ({ path, mime: "image/png", name: path.split("/").pop()!, size });

  it("lands on the session it names, through the same path as a drop: one entry per file", async () => {
    const store = createAppStore(fakeApi());
    await store.getState().boot();
    store.getState().attachPicked("se1", [shot("/tmp/space/screenshots/a.png")]);
    store.getState().attachPicked("se1", [shot("/tmp/space/screenshots/a.png"), shot("/tmp/space/screenshots/b.png")]);
    expect(store.getState().pendingAttachments.se1!.map((x) => x.path)).toEqual(["/tmp/space/screenshots/a.png", "/tmp/space/screenshots/b.png"]);
    expect(store.getState().pendingAttachments.se2).toBeUndefined();
  });

  it("is held to the same cap as everything else attached", async () => {
    const store = createAppStore(fakeApi());
    await store.getState().boot();
    store.getState().attachPicked("se1", [shot("/tmp/huge.png", 21 * 1024 * 1024)]);
    expect(store.getState().pendingAttachments.se1).toEqual([]);
    expect(store.getState().toasts.at(-1)?.text).toContain("huge.png");
  });
});

/** The `mcpServers` guard moved off the retired sheet (Plan 12 W3): `mcpPanelSpaceId` — set by the
 *  Connections panel's mount/unmount — decides whether a `mcp.list` response may land. */
describe("refreshMcpServers guard (space page era)", () => {
  it("applies the list only while THAT space's panel is mounted; late or foreign responses are dropped", async () => {
    const api = fakeApi({ mcpServers: [mcpServer("m1")] });
    const store = createAppStore(api);
    await store.getState().boot();
    // No panel mounted: the response must be dropped, not shown to whoever mounts next.
    await store.getState().refreshMcpServers("s1");
    expect(store.getState().mcpServers).toEqual([]);
    // s1's panel mounted: applies.
    store.getState().clearMcpServers("s1");
    await store.getState().refreshMcpServers("s1");
    expect(store.getState().mcpServers).toHaveLength(1);
    // Panel re-mounted for s2 (space switched under a slow s1 response): s1's response is stale.
    store.getState().clearMcpServers("s2");
    await store.getState().refreshMcpServers("s1");
    expect(store.getState().mcpServers).toEqual([]);
    // Unmount clears the record entirely.
    store.getState().clearMcpServers(null);
    expect(store.getState().mcpPanelSpaceId).toBeNull();
  });
});

/**
 * Computer control's two grants. The behaviour worth pinning is that ASKING IS NOT GRANTING: macOS's
 * Accessibility dialog only deep-links to System Settings, so the row must stay as it was unless the
 * user actually went and flipped the switch. A store that optimistically marked it granted would show
 * a green check over a capability that still refuses every call.
 */
describe("computer access", () => {
  let api: FakeApi;
  beforeEach(() => { api = fakeApi(); });

  it("asking leaves the row exactly as it was", async () => {
    const store = createAppStore(api);
    await store.getState().refreshComputerAccess();
    await store.getState().requestComputerAccess("accessibility");
    expect(store.getState().computerAccess?.rows.find((r) => r.id === "accessibility")?.state).toBe("denied");
    expect(api.calls).toContain("computerAccessRequest:accessibility");
  });

  it("reflects the grant once the user has flipped the switch", async () => {
    api = fakeApi({ computerGrantAnswers: { accessibility: "granted" } });
    const store = createAppStore(api);
    await store.getState().refreshComputerAccess();
    await store.getState().requestComputerAccess("accessibility");
    const row = store.getState().computerAccess?.rows.find((r) => r.id === "accessibility");
    expect(row).toMatchObject({ state: "granted", canPrompt: false });
  });

  it("never asks for a grant already held", async () => {
    const store = createAppStore(api);
    await store.getState().refreshComputerAccess();
    // Screen Recording is already granted in the fixture, so there is nothing to ask for.
    await store.getState().requestComputerAccess("screenRecording");
    expect(api.calls).not.toContain("computerAccessRequest:screenRecording");
  });

  /** Under fake timers the fake api's own zero-delay wait is a timer too: advance while it settles. */
  const settle = async (p: Promise<unknown>) => { await vi.advanceTimersByTimeAsync(0); await p; };

  it("watches a row sent to System Settings until the user switches it on, then stops", async () => {
    vi.useFakeTimers();
    try {
      const store = createAppStore(api);
      await settle(store.getState().refreshComputerAccess());
      await settle(store.getState().requestComputerAccess("accessibility"));
      expect(store.getState().computerAwaiting).toBe("accessibility");
      const reads = () => api.calls.filter((c) => c === "computerAccessStatus").length;
      const before = reads();
      await vi.advanceTimersByTimeAsync(COMPUTER_ACCESS_POLL_MS);
      expect(reads()).toBe(before + 1);
      // The user flips the switch in System Settings: the next read sees it, and the row flips by itself.
      api.data.computerAccess = { ...api.data.computerAccess, rows: api.data.computerAccess.rows.map((r) => (r.id === "accessibility" ? { ...r, state: "granted" as const } : r)) };
      await vi.advanceTimersByTimeAsync(COMPUTER_ACCESS_POLL_MS);
      expect(store.getState().computerAccess?.rows.find((r) => r.id === "accessibility")?.state).toBe("granted");
      expect(store.getState().computerAwaiting).toBeNull();
      // And no more reads once it is granted.
      const settled = reads();
      await vi.advanceTimersByTimeAsync(COMPUTER_ACCESS_POLL_MS * 3);
      expect(reads()).toBe(settled);
    } finally { vi.useRealTimers(); }
  });

  it("gives the watch up after a few minutes rather than polling forever", async () => {
    vi.useFakeTimers();
    try {
      const store = createAppStore(api);
      await settle(store.getState().refreshComputerAccess());
      await settle(store.getState().requestComputerAccess("accessibility"));
      await vi.advanceTimersByTimeAsync(COMPUTER_ACCESS_WATCH_MS + COMPUTER_ACCESS_POLL_MS);
      expect(store.getState().computerAwaiting).toBeNull();
      const reads = api.calls.filter((c) => c === "computerAccessStatus").length;
      await vi.advanceTimersByTimeAsync(COMPUTER_ACCESS_POLL_MS * 3);
      expect(api.calls.filter((c) => c === "computerAccessStatus").length).toBe(reads);
    } finally { vi.useRealTimers(); }
  });

  it("repairs only a row that offers it, and watches it afterwards", async () => {
    vi.useFakeTimers();
    try {
      const store = createAppStore(api);
      await settle(store.getState().refreshComputerAccess());
      // Screen Recording works in the fixture: a reset there would only take away a working grant.
      await settle(store.getState().repairComputerAccess("screenRecording"));
      expect(api.calls).not.toContain("computerAccessRepair:screenRecording");
      await settle(store.getState().repairComputerAccess("accessibility"));
      expect(api.calls).toContain("computerAccessRepair:accessibility");
      expect(store.getState().computerAwaiting).toBe("accessibility");
    } finally { vi.useRealTimers(); }
  });

  it("does not put up a second dialog while one is still open", async () => {
    const store = createAppStore(api);
    await store.getState().refreshComputerAccess();
    // macOS shows one consent dialog at a time; a second request in flight loses an answer.
    api.delays["computerAccessRequest:accessibility"] = 20;
    const first = store.getState().requestComputerAccess("accessibility");
    expect(store.getState().computerRequesting).toBe("accessibility");
    await store.getState().requestComputerAccess("accessibility");
    await first;
    expect(api.calls.filter((c) => c === "computerAccessRequest:accessibility")).toHaveLength(1);
    expect(store.getState().computerRequesting).toBeNull();
  });
});

describe("the computer-use allowed-apps list", () => {
  let api: FakeApi;
  beforeEach(() => { api = fakeApi({ computerAllowedApps: { s1: ["com.apple.TextEdit"] } }); });

  it("fetches a space's list, keyed by space", async () => {
    const store = createAppStore(api);
    await store.getState().refreshComputerAllowedApps("s1");
    expect(store.getState().computerAllowedApps.s1).toEqual(["com.apple.TextEdit"]);
    // Absent, not empty: a space that was never fetched must render as loading rather than as
    // "nothing is allowed here", which is a different and reassuring-looking claim.
    expect(store.getState().computerAllowedApps.s2).toBeUndefined();
  });

  it("keeps what the server stored, not what was sent", async () => {
    // The server drops an app that can never be driven. Storing the argument would leave the list
    // showing an entry that is not in effect, and the user believing they had granted something.
    const store = createAppStore(api);
    await store.getState().setComputerAllowedApps("s1", ["com.apple.Terminal", "com.apple.TextEdit"]);
    expect(store.getState().computerAllowedApps.s1).toEqual(["com.apple.TextEdit"]);
  });

  it("drops an entry the user removed", async () => {
    const store = createAppStore(api);
    await store.getState().refreshComputerAllowedApps("s1");
    await store.getState().setComputerAllowedApps("s1", []);
    expect(store.getState().computerAllowedApps.s1).toEqual([]);
  });
});

describe("what changed while you were away", () => {
  /** A session with `total` persisted events, `seen` of which this user has read. */
  const seeded = (total: number, seen: number) => {
    const api = fakeApi();
    const sess = session("sx", "s1", { lastEventSeq: total, seenSeq: seen });
    api.data.sessions = [sess];
    api.data.items.s1 = [item("ix", "s1", { kind: "session", refId: "sx", title: "Fix login" })];
    api.data.sessionEvents = { sx: Array.from({ length: total }, (_, i) => ({
      seq: i + 1, sessionId: "sx", event: { type: "assistant_text", ts: 1000 + i, payload: { messageId: `m${i}`, text: `line ${i}` } },
    })) as never };
    return api;
  };

  it("draws the rule once, at the first thing you have not read", async () => {
    const store = createAppStore(seeded(5, 3));
    await store.getState().boot();
    await store.getState().openSession("sx");
    const blocks = store.getState().transcripts.sx!.t.blocks;
    const at = blocks.findIndex((b) => b.kind === "unseen-mark");
    // MUTANT: mark every event past the seq and the transcript grows a rule per message.
    expect(blocks.filter((b) => b.kind === "unseen-mark")).toHaveLength(1);
    // Three read, so the rule sits above the fourth.
    expect(at).toBe(3);
  });

  it("draws nothing when there is nothing on one side of it", async () => {
    // Never opened: `seenSeq` 0 is a claim about the future, not "you have read none of this".
    const fresh = createAppStore(seeded(5, 0));
    await fresh.getState().boot();
    await fresh.getState().openSession("sx");
    expect(fresh.getState().transcripts.sx!.t.blocks.some((b) => b.kind === "unseen-mark")).toBe(false);

    // Caught up: nothing below the line.
    const caught = createAppStore(seeded(5, 5));
    await caught.getState().boot();
    await caught.getState().openSession("sx");
    expect(caught.getState().transcripts.sx!.t.blocks.some((b) => b.kind === "unseen-mark")).toBe(false);
  });

  it("moves the read mark with the log of the session on screen, in one write that leaves its rows alone", async () => {
    /* THE MUTANT: the read mark as a write of its own after the event's. The session on screen then
       went unread and read again on every event, and the rows the sidebar derives from were rewritten
       twice per event of the very session being watched. */
    const api = seeded(3, 3);
    const store = createAppStore(api);
    await store.getState().boot();
    await store.getState().openItem("ix");
    await store.getState().openSession("sx");
    const { sessions, allSessions } = store.getState();
    api.calls.length = 0;
    for (let seq = 4; seq <= 20; seq++) {
      store.getState().applySessionEvent({ seq, sessionId: "sx", ephemeral: false,
        event: { type: "assistant_text", ts: 1000 + seq, payload: { messageId: `n${seq}`, text: "more" } } } as never);
      expect(store.getState().sessions).toBe(sessions);
      expect(store.getState().allSessions).toBe(allSessions);
    }
    // The server still hears the mark at the end of the log.
    await vi.waitFor(() => expect(api.calls).toContain("markSessionSeen:sx@20"));
    // Seventeen events in a burst are one mark: each told the server, and every window heard it back.
    expect(api.calls.filter((c) => c.startsWith("markSessionSeen"))).toEqual(["markSessionSeen:sx@20"]);
  });

  it("sends the mark at once on a send or a status, when every window re-reads the team", async () => {
    /* THE MUTANT: these events waiting their turn too. The server announces the team on them, every
       window re-reads it before the mark lands, and the teammate on screen shows unread at the start
       and end of every turn. */
    const api = seeded(3, 3);
    const store = createAppStore(api);
    await store.getState().boot();
    await store.getState().openItem("ix");
    await store.getState().openSession("sx");
    api.calls.length = 0;
    const marks = () => api.calls.filter((c) => c.startsWith("markSessionSeen"));
    store.getState().applySessionEvent({ seq: 4, sessionId: "sx", ephemeral: false,
      event: { type: "assistant_text", ts: 1004, payload: { messageId: "n4", text: "more" } } } as never);
    store.getState().applySessionEvent({ seq: 5, sessionId: "sx", ephemeral: false, event: sessionEvent("status", { status: "idle" }) } as never);
    await new Promise((r) => setTimeout(r, 20));
    expect(marks()).toEqual(["markSessionSeen:sx@5"]);
    store.getState().applySessionEvent({ seq: 6, sessionId: "sx", ephemeral: false,
      event: sessionEvent("user_message", { text: "again", attachments: [] }) } as never);
    await new Promise((r) => setTimeout(r, 20));
    expect(marks()).toEqual(["markSessionSeen:sx@5", "markSessionSeen:sx@6"]);
    // The streamed event's own wait was dropped with it: no older mark lands after the newer one.
    await new Promise((r) => setTimeout(r, 300));
    expect(marks()).toEqual(["markSessionSeen:sx@5", "markSessionSeen:sx@6"]);
  });

  it("sends the waiting marks around a read of the team, which counts unread from them", async () => {
    /* THE MUTANT: the read going out with a mark still waiting. The team list then shows the chat on
       screen as unread until the mark lands, a quarter second later. */
    const api = seeded(3, 3);
    const store = createAppStore(api);
    await store.getState().boot();
    await store.getState().openItem("ix");
    await store.getState().openSession("sx");
    api.calls.length = 0;
    const streamed = (seq: number) => store.getState().applySessionEvent({ seq, sessionId: "sx", ephemeral: false,
      event: { type: "assistant_text", ts: 1000 + seq, payload: { messageId: `n${seq}`, text: "more" } } } as never);
    streamed(4);
    const read = api.teammates;
    // An event that comes in while the read is out.
    api.teammates = async (spaceId) => { const list = await read(spaceId); streamed(5); return list; };
    await store.getState().refreshTeammates("s1");
    const sent = () => api.calls.filter((c) => c.startsWith("markSessionSeen") || c.startsWith("teammates:"));
    expect(sent()).toEqual(["markSessionSeen:sx@4", "teammates:s1", "markSessionSeen:sx@5"]);
    // Nothing is left waiting, and the next event waits its turn again.
    streamed(6);
    await new Promise((r) => setTimeout(r, 300));
    expect(sent()).toEqual(["markSessionSeen:sx@4", "teammates:s1", "markSessionSeen:sx@5", "markSessionSeen:sx@6"]);
  });

  it("stamps the mark only for the session with the keyboard", async () => {
    const api = seeded(3, 1);
    const store = createAppStore(api);
    await store.getState().boot();
    await store.getState().openItem("ix");
    await store.getState().openSession("sx");
    api.calls.length = 0;

    // An event on the focused pane: watching a transcript move IS reading it.
    store.getState().applySessionEvent({ seq: 4, sessionId: "sx", ephemeral: false,
      event: { type: "assistant_text", ts: 2000, payload: { messageId: "m9", text: "new" } } } as never);
    await vi.waitFor(() => expect(api.calls.some((c) => c.startsWith("markSessionSeen:sx"))).toBe(true));

    // …and one on a session that is not the focused pane keeps its dot.
    api.calls.length = 0;
    store.getState().applySessionEvent({ seq: 5, sessionId: "other", ephemeral: false,
      event: { type: "assistant_text", ts: 2001, payload: { messageId: "m10", text: "x" } } } as never);
    expect(api.calls.some((c) => c.startsWith("markSessionSeen:other"))).toBe(false);
  });

  it("an event in the focused pane of a window nobody is looking at is not read", async () => {
    // THE MUTANT: `isFocusedSession` without the window — a turn that finished while Realm sat behind
    // another app was marked read, and its dot never drew.
    const api = seeded(3, 1);
    const store = createAppStore(api);
    await store.getState().boot();
    await store.getState().openItem("ix");
    await store.getState().openSession("sx");
    store.getState().setWindowActive(false);
    api.calls.length = 0;
    store.getState().applySessionEvent({ seq: 4, sessionId: "sx", ephemeral: false,
      event: { type: "assistant_text", ts: 2000, payload: { messageId: "m9", text: "new" } } } as never);
    await new Promise((r) => setTimeout(r, 20));
    expect(api.calls.some((c) => c.startsWith("markSessionSeen"))).toBe(false);
  });

  describe("marked unread while on screen", () => {
    const open = async (last = 3, seen = 3) => {
      const api = seeded(last, seen);
      const store = createAppStore(api);
      await store.getState().boot();
      await store.getState().openItem("ix");
      await store.getState().openSession("sx");
      api.calls.length = 0;
      return { api, store };
    };
    const said = (store: ReturnType<typeof createAppStore>, seq: number, type = "assistant_text") => store.getState().applySessionEvent({ seq, sessionId: "sx", ephemeral: false,
      event: { type, ts: 2000 + seq, payload: { messageId: `m${seq}`, text: "more", attachments: [] } } } as never);

    it("shows the dot at once, one event behind, and tells the server", async () => {
      const { api, store } = await open();
      const marked = store.getState().markSessionUnread("sx");
      expect(isUnread(store.getState().sessions["sx"]!)).toBe(true);
      expect(sessionCounts(store.getState(), "sx")).toEqual({ last: 3, seen: 2 });
      await marked;
      expect(api.calls).toContain("markSessionUnread:sx");
    });

    it("stays unread while agent output arrives and the pane reads again, until the session is left", async () => {
      // THE MUTANTS: no hold (the next event, or the pane's own read, puts the dot out at once), or a hold
      // nothing ever releases (coming back would never read it).
      const { api, store } = await open();
      await store.getState().markSessionUnread("sx");
      said(store, 4);
      await store.getState().markSessionSeen("sx");
      await new Promise((r) => setTimeout(r, 300));
      expect(api.calls.some((c) => c.startsWith("markSessionSeen"))).toBe(false);
      expect(sessionCounts(store.getState(), "sx").seen).toBe(2);
      store.getState().releaseUnreadHold("sx");
      await store.getState().markSessionSeen("sx");
      expect(api.calls).toContain("markSessionSeen:sx@4");
      expect(isUnread(store.getState().sessions["sx"]!)).toBe(false);
    });

    it("is read again by a message the person sends in it, and not by one that arrives from elsewhere", async () => {
      // THE MUTANT: release on any user_message event, which a phone or a teammate also writes.
      const { api, store } = await open();
      await store.getState().markSessionUnread("sx");
      await store.getState().sendMessage("sx", "carry on");
      said(store, 4, "user_message");
      await vi.waitFor(() => expect(api.calls).toContain("markSessionSeen:sx@4"));
    });

    it("stays unread through a user message that arrives from another client", async () => {
      const { api, store } = await open();
      await store.getState().markSessionUnread("sx");
      said(store, 4, "user_message");
      await new Promise((r) => setTimeout(r, 300));
      expect(api.calls.some((c) => c.startsWith("markSessionSeen"))).toBe(false);
      expect(isUnread(store.getState().sessions["sx"]!)).toBe(true);
    });

    it("goes back when the server refuses", async () => {
      const { api, store } = await open();
      api.markSessionUnread = async () => { throw new Error("no"); };
      await expect(store.getState().markSessionUnread("sx")).rejects.toThrow("no");
      expect(sessionCounts(store.getState(), "sx")).toEqual({ last: 3, seen: 3 });
      expect(isUnread(store.getState().sessions["sx"]!)).toBe(false);
    });

    it("leaves a session with one event alone", async () => {
      const { api, store } = await open(1, 1);
      await store.getState().markSessionUnread("sx");
      expect(api.calls).not.toContain("markSessionUnread:sx");
      expect(sessionCounts(store.getState(), "sx")).toEqual({ last: 1, seen: 1 });
    });

    it("follows another window's mark down, where a read it merely hears of only moves it on", async () => {
      const { store } = await open();
      store.getState().applySessionSeen({ sessionId: "sx", seenSeq: 2 });
      expect(sessionCounts(store.getState(), "sx").seen).toBe(3);
      store.getState().applySessionSeen({ sessionId: "sx", seenSeq: 2, unread: true });
      expect(sessionCounts(store.getState(), "sx").seen).toBe(2);
    });

    it("is not marked unread again by the echo of its own mark, arriving after the person came back and read", async () => {
      // THE MUTANT: apply every unread echo, which puts the dot back on a session already read.
      const { api, store } = await open();
      let answer = () => {};
      api.markSessionUnread = () => new Promise<void>((resolve) => { answer = resolve; });
      const marked = store.getState().markSessionUnread("sx");
      store.getState().releaseUnreadHold("sx");
      await store.getState().markSessionRead("sx");
      store.getState().applySessionSeen({ sessionId: "sx", seenSeq: 2, unread: true });
      expect(sessionCounts(store.getState(), "sx").seen).toBe(3);
      answer();
      await marked;
    });

    it("follows another window's mark after one of its own that the server had nothing to do for", async () => {
      // THE MUTANT: wait for an echo that never comes, and take the other window's mark for it.
      const { store } = await open();
      await store.getState().markSessionUnread("sx");
      store.getState().releaseUnreadHold("sx");
      await store.getState().markSessionRead("sx");
      store.getState().applySessionSeen({ sessionId: "sx", seenSeq: 2, unread: true });
      expect(sessionCounts(store.getState(), "sx").seen).toBe(2);
    });

    it("marks a row read through the newest event, held transcript or not", async () => {
      const { api, store } = await open(5, 2);
      await store.getState().markSessionRead("sx");
      expect(api.calls).toContain("markSessionSeen:sx@5");
      expect(isUnread(store.getState().sessions["sx"]!)).toBe(false);
    });
  });
});

describe("what the app does when nobody is looking", () => {
  it("remembers Low power across launches — it is a standing choice, not a mood", async () => {
    const api = fakeApi();
    const store = createAppStore(api);
    await store.getState().boot();
    expect(store.getState().lowPower).toBe(false); // the motion is part of how the app reads
    await store.getState().setLowPower(true);
    expect(api.calls).toContain("setSetting:ui.lowPower=true");

    const again = createAppStore(fakeApi({ settings: { "ui.lowPower": true } }));
    await again.getState().boot();
    expect(again.getState().lowPower).toBe(true);
  });

  it("remembers Sort by activity the same way, off by default", async () => {
    const api = fakeApi();
    const store = createAppStore(api);
    await store.getState().boot();
    expect(store.getState().sidebarActivityOrder).toBe(false);
    await store.getState().setSidebarActivityOrder(true);
    expect(api.calls).toContain("setSetting:ui.sidebarActivityOrder=true");

    const again = createAppStore(fakeApi({ settings: { "ui.sidebarActivityOrder": true } }));
    await again.getState().boot();
    expect(again.getState().sidebarActivityOrder).toBe(true);
  });

  it("the window's focus is a state change only when it CHANGES", async () => {
    /* `focus` and `blur` both fire more than once for one switch — the window, then the page — and a
       write per event is a re-render of the whole app per event, which is the opposite of the point. */
    const store = createAppStore(fakeApi());
    await store.getState().boot();
    expect(store.getState().windowActive).toBe(true);
    let renders = 0;
    const stop = store.subscribe(() => { renders++; });
    store.getState().setWindowActive(true);
    store.getState().setWindowActive(true);
    expect(renders).toBe(0);
    store.getState().setWindowActive(false);
    expect(renders).toBe(1);
    expect(store.getState().windowActive).toBe(false);
    stop();
  });
});

describe("pointing a draft at another session", () => {
  const ref = (id: string, title = "The other one") => ({ sessionId: id, title, agent: "claude" });

  it("holds the reference beside the draft, never in it", async () => {
    /* The whole reason this is not a chip: an icon inside a painted run moves every glyph after it
       (`draft-format.ts`). So the draft text must be untouched by adding one. */
    const store = createAppStore(fakeApi()); await store.getState().boot();
    store.getState().setDraft("se1", "look at this");
    expect(store.getState().addSessionRef("se1", ref("se2"))).toBe("ok");
    expect(store.getState().drafts.se1).toBe("look at this");
    expect(store.getState().draftSessionRefs.se1).toEqual([ref("se2")]);
  });

  it("refuses to point a session at itself", async () => {
    // `agent_ask` on your own id blocks on yourself, and the agent already has this transcript.
    const store = createAppStore(fakeApi()); await store.getState().boot();
    expect(store.getState().addSessionRef("se1", ref("se1"))).toBe("self");
    expect(store.getState().draftSessionRefs.se1 ?? []).toEqual([]);
  });

  it("refuses a duplicate rather than listing one session twice", async () => {
    const store = createAppStore(fakeApi()); await store.getState().boot();
    store.getState().addSessionRef("se1", ref("se2"));
    expect(store.getState().addSessionRef("se1", ref("se2", "renamed since"))).toBe("duplicate");
    expect(store.getState().draftSessionRefs.se1).toHaveLength(1);
  });

  it("refuses the ninth HERE, not at the wire", async () => {
    /* The schema caps at the same number. Refusing only there leaves a composer that looked fine and
       a message that bounces on send, with the user holding something they cannot post. */
    const store = createAppStore(fakeApi()); await store.getState().boot();
    for (let i = 0; i < 8; i++) expect(store.getState().addSessionRef("se1", ref(`s${i}`))).toBe("ok");
    expect(store.getState().addSessionRef("se1", ref("s9"))).toBe("full");
  });

  it("removes one by id", async () => {
    const store = createAppStore(fakeApi()); await store.getState().boot();
    store.getState().addSessionRef("se1", ref("se2"));
    store.getState().addSessionRef("se1", ref("se3"));
    store.getState().removeSessionRef("se1", "se2");
    expect(store.getState().draftSessionRefs.se1!.map((r) => r.sessionId)).toEqual(["se3"]);
  });

  it("sends them with the message and then clears them", async () => {
    // The sidecar's whole point. The mutant: sending the text and leaving the references behind, so
    // the next message silently points at the same sessions again.
    const api = fakeApi();
    const st = createAppStore(api); await st.getState().boot();
    st.getState().addSessionRef("se1", ref("se2"));
    await st.getState().sendMessage("se1", "compare notes");
    // It REACHED the wire — the id is the whole payload, and without this the pill is decoration.
    expect(api.sent.at(-1)!).toMatchObject({ text: "compare notes", sessionRefs: [ref("se2")] });
    expect(st.getState().draftSessionRefs.se1).toEqual([]);
  });
});
