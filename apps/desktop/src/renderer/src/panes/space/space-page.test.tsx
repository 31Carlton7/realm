import { describe, expect, it } from "vitest";
import { render, screen, act, fireEvent, waitFor, within } from "@testing-library/react";
import { SpacePage } from "./SpacePage";
import { StoreContext, createAppStore } from "../../state/store";
import { fakeApi, checkpoint, externalSkillRow, item, runAttempt, runRow, session, shipRow, skillRow, teammate, type FakeData } from "../../state/store.test-fakes";
import { DEFAULT_CLOUD_HOST_SPECS, type CloudStatus, type Environment } from "@realm/contracts";

/** The page pane as PaneHost mounts it: an item whose refId is the SPACE id (Plan 12 W3). */
const pageItem = (spaceId: string) => item(`pg-${spaceId}`, spaceId, { kind: "space-page", title: "Overview", refId: spaceId });

async function mount(overrides: FakeData = {}, spaceId = "s1") {
  const api = fakeApi(overrides); const store = createAppStore(api); await store.getState().boot();
  const r = render(<StoreContext.Provider value={store}><SpacePage item={pageItem(spaceId)} visible /></StoreContext.Provider>);
  return { store, api, ...r };
}

/* ——— Ported verbatim from the retired SpaceSettingsSheet suite: the General tab IS the old sheet. ——— */

describe("SpacePage · General", () => {
  it("renames on blur, picks icon/color/profile, custom hex only when valid", async () => {
    const { store } = await mount();
    const name = screen.getByRole("textbox", { name: "Space name" });
    fireEvent.change(name, { target: { value: "Versed 2" } }); fireEvent.blur(name);
    await waitFor(() => expect(store.getState().activeSpace()?.name).toBe("Versed 2"));
    fireEvent.click(screen.getByRole("button", { name: "Change icon…" }));
    fireEvent.click(screen.getByRole("radio", { name: "Icon cap" }));
    await waitFor(() => expect(store.getState().activeSpace()?.icon).toBe("cap"));
    fireEvent.click(screen.getByRole("radio", { name: "Colour #3ddc97" }));
    await waitFor(() => expect(store.getState().activeSpace()?.color).toBe("#3ddc97"));
    // A typed hex is saved once it is whole and Return is pressed, from the custom colour's picker.
    fireEvent.click(screen.getByRole("button", { name: "Custom colour…" }));
    const hex = screen.getByRole("textbox", { name: "Hex colour" });
    fireEvent.change(hex, { target: { value: "#12" } });
    fireEvent.keyDown(hex, { key: "Enter" });
    expect(store.getState().activeSpace()?.color).toBe("#3ddc97");
    fireEvent.change(hex, { target: { value: "#123ABC" } });
    fireEvent.keyDown(hex, { key: "Enter" });
    await waitFor(() => expect(store.getState().activeSpace()?.color).toBe("#123abc"));
    // The custom dot then names the colour in force, and no preset is checked.
    expect(screen.getByRole("button", { name: "Custom colour #123abc" })).toBeInTheDocument();
    expect(within(screen.getByRole("radiogroup", { name: "Colour" })).queryByRole("radio", { checked: true })).toBeNull();
    fireEvent.change(screen.getByRole("combobox", { name: "Profile" }), { target: { value: "p2" } });
    await waitFor(() => expect(store.getState().spaces.find((sp) => sp.id === "s1")?.profileId).toBe("p2"));
    // A space moved to another profile leaves this window's list with it.
    await waitFor(() => expect(store.getState().profileSpaces().map((sp) => sp.id)).not.toContain("s1"));
  });

  describe("an image dropped on the icon control", () => {
    /** A Finder drag: Chromium sets the `Files` type, and Electron pins the real path on the File. */
    const finderDrop = (files: (File & { path?: string })[]) => ({
      dataTransfer: { types: ["Files"], files, dropEffect: "none" },
    });
    const png = (name: string, path: string) => Object.assign(new File(["x"], name, { type: "image/png" }), { path });

    it("uploads it and makes it the space's icon in one move", async () => {
      const { store, api } = await mount();
      const trigger = screen.getByRole("button", { name: "Change icon…" });
      fireEvent.dragEnter(trigger, finderDrop([png("logo.png", "/tmp/logo.png")]));
      expect(trigger).toHaveTextContent("Drop to use as icon");
      fireEvent.drop(trigger, finderDrop([png("logo.png", "/tmp/logo.png")]));
      await waitFor(() => expect(store.getState().activeSpace()?.icon).toMatch(/^asset:/));
      expect(api.calls).toContain("uploadIconAsset:p1:/tmp/logo.png");
      // No dialog: the file was already in hand.
      expect(api.calls).not.toContain("pickIconImage");
    });

    it("refuses a file that is not an image, in words, without uploading it", async () => {
      const { api } = await mount();
      const trigger = screen.getByRole("button", { name: "Change icon…" });
      fireEvent.drop(trigger, finderDrop([Object.assign(new File(["x"], "notes.txt", { type: "text/plain" }), { path: "/tmp/notes.txt" })]));
      expect(await screen.findByRole("alert")).toHaveTextContent("notes.txt is not an image");
      expect(api.calls.some((c) => c.startsWith("uploadIconAsset"))).toBe(false);
    });

    it("takes a drop on the open picker too, whichever tab is showing", async () => {
      const { store, api } = await mount();
      fireEvent.click(screen.getByRole("button", { name: "Change icon…" }));
      const dialog = screen.getByRole("dialog", { name: "Choose an icon" });
      fireEvent.drop(dialog, finderDrop([png("mark.png", "/tmp/mark.png")]));
      await waitFor(() => expect(store.getState().activeSpace()?.icon).toMatch(/^asset:/));
      expect(api.calls).toContain("uploadIconAsset:p1:/tmp/mark.png");
    });

    it("says so when the picture has no file behind it — a drag out of a browser", async () => {
      const { api } = await mount();
      const trigger = screen.getByRole("button", { name: "Change icon…" });
      fireEvent.drop(trigger, finderDrop([new File(["x"], "web.png", { type: "image/png" })]));
      expect(await screen.findByRole("alert")).toHaveTextContent(/no file on disk/);
      expect(api.calls.some((c) => c.startsWith("uploadIconAsset"))).toBe(false);
    });
  });

  it("delete requires confirmation, then removes the space; the page says the space is gone", async () => {
    const { store, api } = await mount();
    fireEvent.click(screen.getByRole("button", { name: /Delete space/ }));
    expect(api.calls.some((c) => c.startsWith("deleteSpace"))).toBe(false);
    fireEvent.click(screen.getByRole("button", { name: "Delete" }));
    await waitFor(() => expect(store.getState().spaces.map((s) => s.id)).toEqual(["s2"]));
    expect(store.getState().activeSpaceId).toBe("s2");
    // No sheet to close any more: the pane outlives the click only long enough to say why it is empty.
    expect(screen.getByText("This space no longer exists.")).toBeInTheDocument();
  });

  it("the rail moves between its pages: General, Memory, Skills, Connections, Sessions, Tasks", async () => {
    await mount();
    // General is the default, so every sheet-era flow above lands where it always did.
    expect(screen.getByRole("textbox", { name: "Space name" })).toBeInTheDocument();
    fireEvent.click(screen.getByRole("radio", { name: "Skills" }));
    expect(await screen.findByText(/isolates this space's Claude sessions/)).toBeInTheDocument();
    expect(screen.queryByRole("textbox", { name: "Space name" })).toBeNull();
    fireEvent.click(screen.getByRole("radio", { name: "Connections" }));
    expect(await screen.findByText(/stored in plain text in Realm's database/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole("radio", { name: "Memory" }));
    expect(await screen.findByRole("button", { name: "Write a standing instruction" })).toBeInTheDocument();
    fireEvent.click(screen.getByRole("radio", { name: "Sessions" }));
    expect(screen.getByText("No sessions in Versed yet.")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("radio", { name: "Tasks" }));
    expect(screen.getByText(/Nothing has been dispatched here yet/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole("radio", { name: "General" }));
    expect(screen.getByRole("textbox", { name: "Space name" })).toBeInTheDocument();
  });
});

/** W1 split the checkout out of the session and W2 made worktrees; this list is where that split is
 *  finally visible, and the only route to removing a worktree after its session is gone (W3). */
describe("the space's checkouts", () => {
  const HOUR = 3_600_000;
  const envs: Environment[] = [
    { id: "envP", spaceId: "s1", path: "/tmp/versed", branch: null, kind: "primary", portBlockStart: 41000, createdAt: 0, updatedAt: 0 },
    { id: "envW", spaceId: "s1", path: "/tmp/worktrees/s1/fix-login", branch: "realm/fix-login", kind: "worktree", portBlockStart: 41020, createdAt: 0, updatedAt: 0 },
    { id: "envQ", spaceId: "s1", path: "/tmp/worktrees/s1/quiet", branch: "realm/quiet", kind: "worktree", portBlockStart: 41030, createdAt: Date.now() - 50 * HOUR, updatedAt: 0 },
  ];

  async function openWorktrees(extra: FakeData = {}) {
    const r = await mount({
      environments: { s1: envs },
      sessions: [
        session("se1", "s1", { environmentId: "envW", activityAt: Date.now() - 3 * HOUR }),
        session("se2", "s1", { environmentId: "envW", activityAt: Date.now() - 5 * HOUR }),
      ],
      worktreeStatus: { envW: { environmentId: "envW", path: "/tmp/worktrees/s1/fix-login", branch: "realm/fix-login", present: true, dirtyFiles: 0, unpushedCommits: 0, removable: true, blockedBy: null } },
      gitInfo: {
        "/tmp/versed": { branch: "develop", additions: 0, deletions: 0, dirty: 0, ahead: 0, behind: 0 },
        "/tmp/worktrees/s1/fix-login": { branch: "realm/fix-login", additions: 4, deletions: 1, dirty: 3, ahead: 2, behind: 1 },
      },
      ...extra,
    });
    act(() => r.store.getState().setSpacePageTab("s1", "worktrees"));
    return r;
  }
  const card = (name: string) => screen.getByText(name, { selector: ".env-name" }).closest(".env-row") as HTMLElement;

  it("is a section of the Sessions page, and General no longer carries the list", async () => {
    await mount({ environments: { s1: envs } });
    expect(document.querySelector(".env-list")).toBeNull();
    fireEvent.click(screen.getByRole("radio", { name: "Sessions" }));
    expect(screen.getByRole("heading", { level: 2, name: "Sessions" })).toBeInTheDocument();
    expect(within(screen.getByRole("region", { name: "Worktrees" })).getByRole("heading", { name: "Worktrees" })).toBeInTheDocument();
    expect(document.querySelector(".env-list")).not.toBeNull();
  });

  it("names each checkout, its kind, its reserved port range and who is in it", async () => {
    await openWorktrees();
    const worktree = card("realm/fix-login");
    expect(within(worktree).getByText("Worktree")).toBeInTheDocument();
    expect(within(worktree).getByText("/tmp/worktrees/s1/fix-login")).toBeInTheDocument();
    // A RANGE Realm holds — never a claim about what is listening on it.
    expect(within(worktree).getByText("ports 41020–41029 reserved")).toBeInTheDocument();
    expect(within(worktree).getByText("2 sessions")).toBeInTheDocument();
    const primary = card("Versed");
    expect(within(primary).getByText("Space folder")).toBeInTheDocument();
    expect(within(primary).getByText("no sessions")).toBeInTheDocument();
  });

  it("says the branch git reports now, and the changed, ahead and behind counts that are not zero", async () => {
    // THE MUTANTS: the row's own branch column (null for the space folder, so no branch at all), or
    // every count drawn at zero too.
    const { api } = await openWorktrees();
    await waitFor(() => expect(api.calls).toContain("gitInfo:/tmp/worktrees/s1/fix-login"));
    const primary = card("Versed");
    await waitFor(() => expect(within(primary).getByText("develop")).toBeInTheDocument());
    expect(primary.querySelector(".env-dirty, .env-sync")).toBeNull();
    // A worktree is named by its branch, so the branch is not said twice.
    const worktree = card("realm/fix-login");
    expect(worktree.querySelector(".env-branch")).toBeNull();
    expect(within(worktree).getByText("3 changed")).toBeInTheDocument();
    expect(within(worktree).getByText("↑2")).toBeInTheDocument();
    expect(within(worktree).getByText("↓1")).toBeInTheDocument();
  });

  it("says when each was last active, and lists the space folder first, then the most recent", async () => {
    await openWorktrees();
    // The most recent of its two sessions, not the older one.
    expect(within(card("realm/fix-login")).getByText("Active 3h ago")).toBeInTheDocument();
    // No session yet: when it was made.
    expect(within(card("realm/quiet")).getByText("Made 2d ago")).toBeInTheDocument();
    expect([...document.querySelectorAll(".env-name")].map((n) => n.textContent)).toEqual(["Versed", "realm/fix-login", "realm/quiet"]);
  });

  it("offers removal only for the worktree, never for the space's own folder", async () => {
    const { api, store } = await openWorktrees();
    expect(within(card("Versed")).queryByRole("button", { name: "Remove…" })).toBeNull();
    fireEvent.click(within(card("realm/fix-login")).getByRole("button", { name: "Remove…" }));
    // The button opens the confirm (App renders it), having first read what removal would cost.
    await waitFor(() => expect(store.getState().sheet).toEqual({ kind: "remove-worktree", environmentId: "envW" }));
    expect(api.calls).toContain("worktreeStatus:envW");
  });

  it("makes a new worktree from the head of the list, after reading the branches it can start from", async () => {
    const { api, store } = await openWorktrees({ branches: { s1: { branches: ["develop", "main"], current: "develop" } } });
    fireEvent.click(screen.getByRole("button", { name: "New worktree…" }));
    await waitFor(() => expect(store.getState().sheet).toEqual({ kind: "new-worktree", spaceId: "s1" }));
    expect(api.calls).toContain("listBranches:s1");
    expect(store.getState().worktreeBranches.s1).toEqual({ branches: ["develop", "main"], current: "develop" });
  });

  it("shows three checkouts and folds the rest behind Show all, which opens them in place", async () => {
    // THE MUTANTS: every checkout drawn at once; the rest opened somewhere else; the count naming
    // only the folded ones.
    const more: Environment[] = ["a", "b", "c"].map((n, i) => ({ id: `env-${n}`, spaceId: "s1", path: `/tmp/worktrees/s1/${n}`, branch: `realm/${n}`,
      kind: "worktree", portBlockStart: 41100 + i * 10, createdAt: Date.now() - (60 + i) * HOUR, updatedAt: 0 }));
    await openWorktrees({ environments: { s1: [...envs, ...more] } });
    const shown = () => [...document.querySelectorAll(".fold-group > .env-list > .env-row .env-name")].map((n) => n.textContent);
    expect(shown()).toEqual(["Versed", "realm/fix-login", "realm/quiet"]);
    const toggle = screen.getByRole("button", { name: "Show all 6" });
    expect(toggle).toHaveAttribute("aria-expanded", "false");
    expect(document.querySelector(".fold-rest")).toHaveAttribute("inert");
    fireEvent.click(toggle);
    expect(screen.getByRole("button", { name: "Show fewer" })).toHaveAttribute("aria-expanded", "true");
    expect(document.querySelector(".fold-rest")).not.toHaveAttribute("inert");
    expect(within(card("realm/c")).getByRole("button", { name: "Remove…" })).toBeInTheDocument();
  });

  it("offers no new worktree where the space is a plain folder", async () => {
    await openWorktrees({ gitInfo: {} });
    await waitFor(() => expect(screen.queryByRole("button", { name: "New worktree…" })).toBeNull());
  });

  it("says a brand-new space has no checkout on record rather than rendering an empty list", async () => {
    // environments.list is empty until a space actually runs something — the primary row is lazy.
    await openWorktrees({ environments: {} });
    expect(screen.getByText(/has not run anything yet/)).toBeInTheDocument();
  });
});

/* ——— New in Plan 12 W3: the page's header and its Sessions / History / Memory tabs. ——— */

describe("the page header", () => {
  it("is headed by the space, its icon and its name, with the section it shows under it, and carries no session action", async () => {
    // THE MUTANTS: the h1 back to the section's name; the section line left on General on every tab;
    // the icon dropped from the head, or drawn off the space's colour. General and Team are mockup 20's
    // hero: the tile in the space's colour, its folder under the name, and no section line.
    const { store } = await mount({ sessions: [session("se1", "s1"), session("se2", "s1")] });
    expect(screen.getByRole("heading", { level: 1, name: "Versed" })).toBeInTheDocument();
    expect(screen.queryByRole("heading", { level: 2 })).toBeNull();
    const hero = document.querySelector(".page-head .space-tile-mark") as HTMLElement;
    expect(hero.querySelector("svg")).not.toBeNull();
    expect(hero.style.backgroundColor).not.toBe("");
    // A settings page no longer carries a session call to action in its head.
    expect(document.querySelector(".page-head .btn")).toBeNull();
    // Another tab keeps the sheet-era head: the space's icon, its name, and the section under it.
    act(() => store.getState().setSpacePageTab("s1", "memory"));
    expect(screen.getByRole("heading", { level: 2, name: "Memory" })).toBeInTheDocument();
    const icon = document.querySelector(".page-head .space-page-icon") as HTMLElement;
    expect(icon).toHaveAttribute("aria-hidden", "true");
    expect(icon.querySelector("svg")).not.toBeNull();
    // The tile's tint is the space's colour, named on the tile for the painter (tokens.css).
    expect(icon.style.color).not.toBe("");
    expect(icon.style.getPropertyValue("--space-tint")).toMatch(/^#[0-9a-f]{6}$/i);
    act(() => store.getState().setSpacePageTab("s1", "sessions"));
    expect(screen.getByRole("heading", { level: 1, name: "Versed" })).toBeInTheDocument();
    expect(screen.getByRole("heading", { level: 2, name: "Sessions" })).toBeInTheDocument();
    // A rename moves the head with it.
    act(() => store.getState().setSpacePageTab("s1", "general"));
    const name = screen.getByRole("textbox", { name: "Space name" });
    fireEvent.change(name, { target: { value: "Versed app" } }); fireEvent.blur(name);
    await waitFor(() => expect(screen.getByRole("heading", { level: 1, name: "Versed app" })).toBeInTheDocument());
  });

  it("starts a session in THIS space from the Sessions toolbar", async () => {
    const { store, api } = await mount({
      items: { s1: [item("it1", "s1", { kind: "session", title: "One", refId: "se1" })] },
      sessions: [session("se1", "s1", { title: "One" })],
    });
    act(() => store.getState().setSpacePageTab("s1", "sessions"));
    fireEvent.click(screen.getByRole("button", { name: /^New session/ }));
    await waitFor(() => expect(api.calls.some((c) => c.startsWith("createSession:"))).toBe(true));
    expect(Object.values(store.getState().sessions).filter((s) => s.spaceId === "s1")).toHaveLength(2);
  });
});

describe("the Sessions tab", () => {
  const data: FakeData = {
    items: { s1: [
      item("it1", "s1", { kind: "session", title: "Fix login", refId: "se1" }),
      item("it2", "s1", { kind: "session", title: "Write docs", refId: "se2" }),
    ] },
    sessions: [
      session("se1", "s1", { title: "Fix login", status: "running", createdAt: 2000, lastEventSeq: 2, seenSeq: 2 }),
      session("se2", "s1", { title: "Write docs", status: "idle", createdAt: 1000, lastEventSeq: 2, seenSeq: 2 }),
    ],
  };

  it("lists only THIS space's sessions, live ones first, marking only what is live", async () => {
    const { store } = await mount(data);
    // A foreign session in the map (the transient state around a space switch) must never render
    // on this space's page — the named cross-space mutant. Injected, with an item of its own in the
    // other space, because the store normally scopes `sessions` to the active space.
    act(() => store.setState({
      sessions: { ...store.getState().sessions, se9: session("se9", "s2", { title: "Someone else's homework", createdAt: 3000 }) },
      items: [...store.getState().items, item("it9", "s2", { kind: "session", title: "Someone else's homework", refId: "se9" })],
    }));
    fireEvent.click(screen.getByRole("radio", { name: "Sessions" }));
    const rows = screen.getAllByRole("button", { name: /^(Fix login|Write docs|Someone)/ });
    expect(rows.map((r) => r.getAttribute("aria-label"))).toEqual(["Fix login, running", "Write docs"]);
    expect(rows[0]!.closest(".space-sessions-row")!.querySelector(".status-dot")).toHaveAttribute("data-status", "running");
    expect(rows[1]!.closest(".space-sessions-row")!.querySelector(".status-dot")).toBeNull();
  });

  it("a row opens THAT session's pane — the item matched by refId, never by position", async () => {
    const { store } = await mount(data);
    fireEvent.click(screen.getByRole("radio", { name: "Sessions" }));
    // Click the SECOND row: an off-by-one (or an open of whatever is first) fails the leaf check.
    fireEvent.click(screen.getByRole("button", { name: "Write docs" }));
    await waitFor(() => expect(JSON.stringify(store.getState().layout)).toContain('"it2"'));
    expect(store.getState().focusedLeafId).not.toBeNull();
    expect(JSON.stringify(store.getState().layout)).not.toContain('"it1"');
  });
});

/** Plan 13 W2: a lens over dispatched-origin sessions — no new runtime, and hard space scoping. */
describe("the Tasks tab", () => {
  const wtEnv: Environment = { id: "envW", spaceId: "s1", path: "/wt", branch: "realm/wt", kind: "worktree", portBlockStart: null, createdAt: 0, updatedAt: 0 };
  const data: FakeData = {
    items: { s1: [
      item("it1", "s1", { kind: "session", title: "Fix login", refId: "se1" }),
      item("it2", "s1", { kind: "session", title: "Agent: parse", refId: "se2" }),
      item("it3", "s1", { kind: "session", title: "Dispatched task", refId: "se3" }),
    ] },
    environments: { s1: [wtEnv] },
    sessions: [
      session("se1", "s1", { title: "Fix login", status: "running", createdAt: 3000 }), // NOT dispatched — a lens, not a session list
      session("se2", "s1", { title: "Agent: parse", status: "running", createdAt: 2000, environmentId: "envW", cwd: "/wt",
        dispatchedBy: { sessionId: "se1", kind: "agent_run" } }),
      session("se3", "s1", { title: "Dispatched task", status: "idle", createdAt: 1000, updatedAt: 5000,
        dispatchedBy: { sessionId: null, kind: "user-dispatch" } }),
    ],
  };

  it("lists ONLY dispatched-origin sessions of THIS space — a foreign space's dispatched session never renders", async () => {
    const { store } = await mount(data);
    // The named mutant: the lens listing another space's sessions. Injected past the store's own
    // active-space scoping, exactly like the Sessions tab's cross-space test.
    act(() => store.setState({ sessions: { ...store.getState().sessions,
      se9: session("se9", "s2", { title: "Foreign dispatch", createdAt: 9000, dispatchedBy: { sessionId: null, kind: "user-dispatch" } }) } }));
    fireEvent.click(screen.getByRole("radio", { name: "Tasks" }));
    expect(screen.getByText("Agent: parse")).toBeInTheDocument();
    expect(screen.getByText("Dispatched task")).toBeInTheDocument();
    expect(screen.queryByText("Fix login")).toBeNull();        // undelegated sessions stay on Sessions
    expect(screen.queryByText("Foreign dispatch")).toBeNull(); // the cross-space mutant
  });

  it("rows carry origin, environment, started/settled and the status dot — settled only once settled", async () => {
    await mount(data);
    fireEvent.click(screen.getByRole("radio", { name: "Tasks" }));
    const agentRow = screen.getByText("Agent: parse").closest("button")!;
    expect(agentRow.getAttribute("aria-label")).toContain("Delegated via agent_run");
    expect(agentRow.textContent).toContain("realm/wt"); // the worktree it runs in
    expect(agentRow.textContent).toContain("started");
    expect(agentRow.textContent).not.toContain("settled"); // still running — no settle time invented
    expect(agentRow.querySelector(".status-dot")).toHaveAttribute("data-status", "running");
    const userRow = screen.getByText("Dispatched task").closest("button")!;
    expect(userRow.getAttribute("aria-label")).toContain("Dispatched");
    expect(userRow.textContent).toContain("settled");
    expect(userRow.querySelector(".status-dot")).toHaveAttribute("data-status", "idle");
  });

  it("the agent origin links its parent; the row itself jumps to the dispatched session", async () => {
    const { store } = await mount(data);
    fireEvent.click(screen.getByRole("radio", { name: "Tasks" }));
    fireEvent.click(screen.getByText("from Fix login"));
    await waitFor(() => expect(JSON.stringify(store.getState().layout)).toContain('"it1"')); // the PARENT's item
    fireEvent.click(screen.getByText("Dispatched task"));
    await waitFor(() => expect(JSON.stringify(store.getState().layout)).toContain('"it3"'));
  });
});

/**
 * Durable runs in the Tasks lens. The named mutants this block exists to kill:
 *
 *   - a run's own session ALSO listed as a dispatched session  → the same task twice
 *   - another space's runs rendering                           → the lens's oldest invariant
 *   - a blocked run with no way to answer it                   → the panel's whole reason to exist
 *   - approve/cancel/retry offered in states the server refuses → a button that always errors
 *   - the note surviving a switch to another run               → answering the wrong question
 */
describe("the Tasks tab · durable runs", () => {
  const runs: FakeData = {
    items: { s1: [
      item("itR", "s1", { kind: "session", title: "Essay run", refId: "seR" }),
      item("it3", "s1", { kind: "session", title: "Dispatched task", refId: "se3" }),
    ] },
    sessions: [
      // A run's worker session: it carries a `run` origin, so the lens must NOT list it again.
      session("seR", "s1", { title: "Essay run", status: "idle", createdAt: 2000, dispatchedBy: { sessionId: null, kind: "run" } }),
      session("se3", "s1", { title: "Dispatched task", status: "idle", createdAt: 1000, dispatchedBy: { sessionId: null, kind: "user-dispatch" } }),
    ],
    runs: {
      s1: [
        runRow("r1", "s1", { title: "Week 3 essay", goal: "Draft the week 3 essay", state: "succeeded",
          result: "FINAL: drafted the essay", sessionId: "seR", attempt: 1, createdAt: 3000, settledAt: 4000 }),
        runRow("r2", "s1", { title: "Week 4 reading", goal: "Summarise chapter 4", state: "blocked",
          result: "NEEDS-HUMAN: which citation style should I use?", attempt: 1, createdAt: 2000 }),
      ],
      s2: [runRow("r9", "s2", { title: "Foreign run", createdAt: 9000 })],
    },
    runAttempts: {
      r1: [runAttempt("a1", "r1", 1, { outcome: "succeeded", sessionId: "seR" })],
      r2: [runAttempt("a2", "r2", 1, { outcome: "blocked", detail: "which citation style should I use?" })],
    },
  };

  const openTasks = () => fireEvent.click(screen.getByRole("radio", { name: "Tasks" }));

  it("lists this space's runs as their own rows, and never another space's", async () => {
    await mount(runs);
    openTasks();
    await waitFor(() => expect(screen.getByText("Week 3 essay")).toBeInTheDocument());
    expect(screen.getByText("Week 4 reading")).toBeInTheDocument();
    expect(screen.queryByText("Foreign run")).toBeNull();
  });

  it("does NOT also list a run's own worker session — one task, one row", async () => {
    await mount(runs);
    openTasks();
    await waitFor(() => expect(screen.getByText("Week 3 essay")).toBeInTheDocument());
    // "Essay run" is seR's title: it is the RUN's session, already on screen as its run.
    expect(screen.queryByText("Essay run")).toBeNull();
    // A session dispatched some other way is still listed — the exclusion is by origin, not blanket.
    expect(screen.getByText("Dispatched task")).toBeInTheDocument();
  });

  it("a row carries its state, and a blocked run says it needs you", async () => {
    await mount(runs);
    openTasks();
    await waitFor(() => expect(screen.getByText("Week 3 essay")).toBeInTheDocument());
    expect(screen.getByRole("button", { name: /Week 3 essay — run — Finished/ })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /Week 4 reading — run — Needs you/ })).toBeInTheDocument();
  });

  it("selecting a run opens the detail panel with its goal, result and attempt log", async () => {
    await mount(runs);
    openTasks();
    await waitFor(() => expect(screen.getByText("Week 3 essay")).toBeInTheDocument());
    fireEvent.click(screen.getByRole("button", { name: /Week 3 essay/ }));
    const panel = await screen.findByRole("complementary", { name: "Run: Week 3 essay" });
    expect(within(panel).getByText("Draft the week 3 essay")).toBeInTheDocument();
    expect(within(panel).getByText("FINAL: drafted the essay")).toBeInTheDocument();
    expect(within(panel).getByText("#1")).toBeInTheDocument();
    expect(within(panel).getByText("finished")).toBeInTheDocument();
  });

  it("a blocked run's panel offers Approve and Decline; approving sends the typed note", async () => {
    const { api, store } = await mount(runs);
    openTasks();
    await waitFor(() => expect(screen.getByText("Week 4 reading")).toBeInTheDocument());
    fireEvent.click(screen.getByRole("button", { name: /Week 4 reading/ }));
    const panel = await screen.findByRole("complementary", { name: "Run: Week 4 reading" });
    // The ask is shown verbatim in the ask block — paraphrasing the question is how you answer the
    // wrong one. (The attempt log repeats it as that attempt's detail, hence the scoped read.)
    expect(panel.querySelector(".task-detail-result")?.textContent).toContain("which citation style");
    fireEvent.change(within(panel).getByRole("textbox"), { target: { value: "Use MLA." } });
    fireEvent.click(within(panel).getByRole("button", { name: /Approve/ }));
    await waitFor(() => expect(api.calls).toContain("approveRun:r2|true|Use MLA."));
    await waitFor(() => expect(store.getState().runs.s1?.find((r) => r.id === "r2")?.state).toBe("queued"));
  });

  it("declining cancels the run", async () => {
    const { api } = await mount(runs);
    openTasks();
    await waitFor(() => expect(screen.getByText("Week 4 reading")).toBeInTheDocument());
    fireEvent.click(screen.getByRole("button", { name: /Week 4 reading/ }));
    const panel = await screen.findByRole("complementary", { name: "Run: Week 4 reading" });
    fireEvent.click(within(panel).getByRole("button", { name: "Decline" }));
    await waitFor(() => expect(api.calls.some((c) => c.startsWith("approveRun:r2|false"))).toBe(true));
  });

  it("offers only the actions the server would accept: Retry when terminal, Cancel while live", async () => {
    const live: FakeData = { ...runs, runs: { s1: [
      runRow("rL", "s1", { title: "Still going", state: "running", attempt: 1, createdAt: 5000 }),
      ...runs.runs!.s1!,
    ] } };
    await mount(live);
    openTasks();
    await waitFor(() => expect(screen.getByText("Still going")).toBeInTheDocument());

    fireEvent.click(screen.getByRole("button", { name: /Still going/ }));
    const running = await screen.findByRole("complementary", { name: "Run: Still going" });
    expect(within(running).getByRole("button", { name: "Cancel" })).toBeInTheDocument();
    expect(within(running).queryByRole("button", { name: "Retry" })).toBeNull();

    fireEvent.click(screen.getByRole("button", { name: /Week 3 essay/ }));
    const done = await screen.findByRole("complementary", { name: "Run: Week 3 essay" });
    expect(within(done).getByRole("button", { name: "Retry" })).toBeInTheDocument();
    expect(within(done).queryByRole("button", { name: "Cancel" })).toBeNull();

    // A blocked run is answered, not cancelled outright — Decline is the exit, and Cancel would be a
    // second door to a state the server only leaves through `approve`.
    fireEvent.click(screen.getByRole("button", { name: /Week 4 reading/ }));
    const blocked = await screen.findByRole("complementary", { name: "Run: Week 4 reading" });
    expect(within(blocked).queryByRole("button", { name: "Cancel" })).toBeNull();
  });

  it("cancelling a live run goes through the server and lands in the row", async () => {
    const live: FakeData = { ...runs, runs: { s1: [runRow("rL", "s1", { title: "Still going", state: "running", attempt: 1, createdAt: 5000 })] } };
    const { api, store } = await mount(live);
    openTasks();
    await waitFor(() => expect(screen.getByText("Still going")).toBeInTheDocument());
    fireEvent.click(screen.getByRole("button", { name: /Still going/ }));
    fireEvent.click(await screen.findByRole("button", { name: "Cancel" }));
    await waitFor(() => expect(api.calls).toContain("cancelRun:rL"));
    await waitFor(() => expect(store.getState().runs.s1?.[0]?.state).toBe("cancelled"));
  });

  it("Open session appears only when the run's session item still exists", async () => {
    const { store } = await mount(runs);
    openTasks();
    await waitFor(() => expect(screen.getByText("Week 3 essay")).toBeInTheDocument());
    fireEvent.click(screen.getByRole("button", { name: /Week 3 essay/ }));
    const panel = await screen.findByRole("complementary", { name: "Run: Week 3 essay" });
    fireEvent.click(within(panel).getByRole("button", { name: "Open session" }));
    await waitFor(() => expect(JSON.stringify(store.getState().layout)).toContain('"itR"'));

    // r2 has no session at all: no dead link is offered.
    fireEvent.click(screen.getByRole("button", { name: /Week 4 reading/ }));
    const blocked = await screen.findByRole("complementary", { name: "Run: Week 4 reading" });
    expect(within(blocked).queryByRole("button", { name: "Open session" })).toBeNull();
  });

  it("clears a half-typed reply when the selection moves to another run", async () => {
    await mount(runs);
    openTasks();
    await waitFor(() => expect(screen.getByText("Week 4 reading")).toBeInTheDocument());
    fireEvent.click(screen.getByRole("button", { name: /Week 4 reading/ }));
    const panel = await screen.findByRole("complementary", { name: "Run: Week 4 reading" });
    fireEvent.change(within(panel).getByRole("textbox"), { target: { value: "half an answer" } });
    fireEvent.click(screen.getByRole("button", { name: /Week 3 essay/ }));
    await screen.findByRole("complementary", { name: "Run: Week 3 essay" });
    fireEvent.click(screen.getByRole("button", { name: /Week 4 reading/ }));
    const again = await screen.findByRole("complementary", { name: "Run: Week 4 reading" });
    expect((within(again).getByRole("textbox") as HTMLTextAreaElement).value).toBe("");
  });

  it("applies a runs.changed broadcast into a held space in place, and a new run onto the top", async () => {
    const { store } = await mount(runs);
    openTasks();
    await waitFor(() => expect(screen.getByText("Week 3 essay")).toBeInTheDocument());

    act(() => store.getState().applyRunsChanged({ spaceId: "s1", run: runRow("r2", "s1", { title: "Week 4 reading", state: "succeeded", createdAt: 2000 }) }));
    await waitFor(() => expect(screen.getByRole("button", { name: /Week 4 reading — run — Finished/ })).toBeInTheDocument());
    expect(store.getState().runs.s1).toHaveLength(2); // folded in place, not appended

    act(() => store.getState().applyRunsChanged({ spaceId: "s1", run: runRow("r3", "s1", { title: "Brand new", createdAt: 9000 }) }));
    await waitFor(() => expect(screen.getByText("Brand new")).toBeInTheDocument());
    expect(store.getState().runs.s1?.[0]?.id).toBe("r3");
  });

  it("ignores a broadcast for a space whose runs nobody has asked for", async () => {
    const { store } = await mount(runs);
    // s2's runs were never fetched — no Tasks tab has been opened on it.
    act(() => store.getState().applyRunsChanged({ spaceId: "s2", run: runRow("r9", "s2", { state: "succeeded" }) }));
    expect(store.getState().runs.s2).toBeUndefined();
  });

  it("says so when nothing has been dispatched at all — but still offers a way to start one", async () => {
    await mount({ sessions: [], runs: {} });
    openTasks();
    await waitFor(() => expect(screen.getByText(/Nothing has been dispatched here yet/)).toBeInTheDocument());
    // A lens over a thing nothing can create is a lens over an empty room.
    expect(screen.getByRole("button", { name: /New run/ })).toBeInTheDocument();
  });

  it("starts a run from a typed goal and lands the selection on it", async () => {
    const { api, store } = await mount({ sessions: [], runs: {} });
    openTasks();
    await waitFor(() => expect(screen.getByRole("button", { name: /New run/ })).toBeInTheDocument());
    fireEvent.click(screen.getByRole("button", { name: /New run/ }));
    fireEvent.change(screen.getByRole("textbox", { name: "Run goal" }), { target: { value: "Draft the week 5 essay" } });
    fireEvent.click(screen.getByRole("button", { name: "Start run" }));
    await waitFor(() => expect(api.calls).toContain("createRun:s1|Draft the week 5 essay"));
    // The new run is in the list AND selected — the lens lands on the thing just made.
    await waitFor(() => expect(store.getState().runs.s1).toHaveLength(1));
    const made = store.getState().runs.s1![0]!;
    expect(store.getState().selectedRunId.s1).toBe(made.id);
    expect(await screen.findByRole("complementary", { name: `Run: ${made.title}` })).toBeInTheDocument();
  });

  it("will not start a run with an empty goal", async () => {
    const { api } = await mount({ sessions: [], runs: {} });
    openTasks();
    await waitFor(() => expect(screen.getByRole("button", { name: /New run/ })).toBeInTheDocument());
    fireEvent.click(screen.getByRole("button", { name: /New run/ }));
    fireEvent.change(screen.getByRole("textbox", { name: "Run goal" }), { target: { value: "   " } });
    expect(screen.getByRole("button", { name: "Start run" })).toBeDisabled();
    expect(api.calls.some((c) => c.startsWith("createRun"))).toBe(false);
  });
});

describe("the History tab", () => {
  const envs: Environment[] = [
    { id: "envA", spaceId: "s1", path: "/tmp/versed", branch: "main", kind: "primary", portBlockStart: null, createdAt: 0, updatedAt: 0 },
    { id: "envB", spaceId: "s1", path: "/tmp/wt", branch: "realm/fix", kind: "worktree", portBlockStart: null, createdAt: 0, updatedAt: 0 },
    { id: "envX", spaceId: "s2", path: "/tmp/other", branch: "other", kind: "primary", portBlockStart: null, createdAt: 0, updatedAt: 0 },
  ];

  it("unions checkpoints across the space's environments, newest first — never another space's", async () => {
    const { store, api } = await mount({
      environments: { s1: [envs[0]!, envs[1]!], s2: [envs[2]!] },
      checkpoints: {
        envA: [checkpoint("cpA", "envA", { label: "older turn", createdAt: 1000 })],
        envB: [checkpoint("cpB", "envB", { label: "newer turn", createdAt: 2000 })],
        envX: [checkpoint("cpX", "envX", { label: "foreign turn", createdAt: 3000 })],
      },
    });
    // A foreign environment in the map (the transient state around a space switch): asking for — or
    // rendering — ITS checkpoints is the named cross-space mutant. Injected because the store
    // normally scopes `environments` to the active space.
    act(() => store.setState({
      environments: { ...store.getState().environments, envX: envs[2]! },
      checkpoints: { ...store.getState().checkpoints, envX: [checkpoint("cpX", "envX", { label: "foreign turn", createdAt: 3000 })] },
    }));
    fireEvent.click(screen.getByRole("radio", { name: "Sessions" }));
    await screen.findByText("newer turn");
    const labels = screen.getAllByText(/turn$/).map((el) => el.textContent);
    expect(labels).toEqual(["newer turn", "older turn"]);
    // Only this space's environments were asked, ever.
    expect(api.calls.filter((c) => c.startsWith("listCheckpoints"))).toEqual(
      expect.arrayContaining(["listCheckpoints:envA|*", "listCheckpoints:envB|*"]));
    expect(api.calls.some((c) => c.startsWith("listCheckpoints:envX"))).toBe(false);
  });

  it("a row opens the checkpoints sheet for that row's OWN environment", async () => {
    const { store } = await mount({
      environments: { s1: [envs[0]!, envs[1]!] },
      checkpoints: { envA: [checkpoint("cpA", "envA", { label: "a turn", createdAt: 1000 })], envB: [] },
    });
    fireEvent.click(screen.getByRole("radio", { name: "Sessions" }));
    fireEvent.click(await screen.findByRole("button", { name: /a turn — open checkpoints/ }));
    await waitFor(() => expect(store.getState().sheet).toEqual({ kind: "checkpoints", environmentId: "envA", sessionId: null }));
  });

  it("the empty state names both sources — and the old not-recorded-durably apology is gone (W1)", async () => {
    await mount({ environments: { s1: [envs[0]!] }, checkpoints: { envA: [] } });
    fireEvent.click(screen.getByRole("radio", { name: "Sessions" }));
    expect(await screen.findByText(/records every commit shipped/)).toBeInTheDocument();
    expect(screen.queryByText(/not recorded durably/)).toBeNull();
  });

  /* ——— Plan 14 W1: ships interleave with checkpoints. ——— */

  it("interleaves ships with checkpoints by time — dropping either source is the named mutant", async () => {
    await mount({
      environments: { s1: [envs[0]!] },
      checkpoints: { envA: [
        checkpoint("cpA", "envA", { label: "older turn", createdAt: 1000 }),
        checkpoint("cpB", "envA", { label: "newest turn", createdAt: 3000 }),
      ] },
      ships: { s1: [shipRow("sh1", "s1", { subject: "the middle ship", createdAt: 2000 })] },
    });
    fireEvent.click(screen.getByRole("radio", { name: "Sessions" }));
    await screen.findByText("the middle ship");
    const titles = [...document.querySelectorAll(".history-title")].map((el) => el.textContent);
    expect(titles).toEqual(["newest turn", "the middle ship", "older turn"]);
  });

  it("a ship row shows sha, branch, its ACTUAL push state and links the PR when there is one", async () => {
    await mount({
      environments: { s1: [envs[0]!] }, checkpoints: { envA: [] },
      ships: { s1: [
        shipRow("sh1", "s1", { subject: "landed", sha: "abcdef1234", branch: "main", pushState: "pushed", prUrl: "https://github.com/acme/w/pull/9", createdAt: 2000 }),
        shipRow("sh2", "s1", { subject: "stuck", sha: "1234abcdef", branch: "realm/fix", pushState: "rejected", prUrl: null, createdAt: 1000 }),
      ] },
    });
    fireEvent.click(screen.getByRole("radio", { name: "Sessions" }));
    const landed = (await screen.findByText("landed")).closest(".ship-row") as HTMLElement;
    expect(within(landed).getByText("abcdef1")).toBeInTheDocument();
    expect(within(landed).getByText(/main/)).toBeInTheDocument();
    expect(within(landed).getByText("pushed")).toBeInTheDocument();
    expect(within(landed).getByRole("link", { name: /PR/ })).toHaveAttribute("href", "https://github.com/acme/w/pull/9");
    // A rejected push says so — a ship row may never claim more than the push actually did.
    const stuck = screen.getByText("stuck").closest(".ship-row") as HTMLElement;
    expect(within(stuck).getByText("push rejected")).toBeInTheDocument();
    expect(within(stuck).queryByText(/^pushed$/)).toBeNull();
    expect(within(stuck).queryByRole("link")).toBeNull();
  });

  it("lists only THIS space's ships and asks only for them", async () => {
    const { api } = await mount({
      environments: { s1: [envs[0]!] }, checkpoints: { envA: [] },
      ships: { s1: [shipRow("sh1", "s1", { subject: "ours" })], s2: [shipRow("sh2", "s2", { subject: "theirs" })] },
    });
    fireEvent.click(screen.getByRole("radio", { name: "Sessions" }));
    await screen.findByText("ours");
    expect(screen.queryByText("theirs")).toBeNull();
    expect(api.calls.filter((c) => c.startsWith("listShips"))).toEqual(["listShips:s1"]);
  });
});

describe("the Memory tab (standing-instruction framing)", () => {
  it("frames the doc with the reads-before-it-starts copy and no fake agent-learned section", async () => {
    await mount({ memoryDocs: { s1: "use pnpm, never npm" } });
    fireEvent.click(screen.getByRole("radio", { name: "Memory" }));
    expect(await screen.findByText(/Every session in this space reads this before it starts/)).toBeInTheDocument();
    expect(screen.getByRole("textbox", { name: "Space memory document" })).toHaveValue("use pnpm, never npm");
    // A non-empty doc gets no empty-state CTA.
    expect(screen.queryByRole("button", { name: "Write a standing instruction" })).toBeNull();
  });

  it("an empty doc offers 'Write a standing instruction', which focuses the editor — and saving writes THIS space's doc", async () => {
    const { api } = await mount({ memoryDocs: { s1: "", s2: "another space's memory" } });
    fireEvent.click(screen.getByRole("radio", { name: "Memory" }));
    const cta = await screen.findByRole("button", { name: "Write a standing instruction" });
    fireEvent.click(cta);
    const doc = screen.getByRole("textbox", { name: "Space memory document" });
    expect(doc).toHaveFocus();
    fireEvent.change(doc, { target: { value: "always run the linter" } });
    // The page keeps itself: leaving the field writes it.
    fireEvent.blur(doc);
    // The named mutant: the CTA/save path writing to the wrong space's document.
    await waitFor(() => expect(api.data.memoryDocs.s1).toBe("always run the linter"));
    expect(api.data.memoryDocs.s2).toBe("another space's memory");
  });
});

describe("SpacePage · Skills", () => {
  const skills = { s1: [
    skillRow("ours", { scope: { kind: "space", spaceId: "s1" } }),
    skillRow("shared"),
    externalSkillRow("found"),
  ] };

  it("groups the skills in cards by where they are defined, this space first, then each installed folder", async () => {
    await mount({ skills });
    fireEvent.click(screen.getByRole("radio", { name: "Skills" }));
    await screen.findByRole("button", { name: "ours" });
    const groups = [...document.querySelectorAll(".space-skills section")].map((g) => g.getAttribute("aria-label"));
    expect(groups).toEqual(["This space", "Everywhere", "~/.agents/skills"]);
    expect(within(screen.getByRole("region", { name: "This space" })).getByRole("button", { name: "ours" })).toBeInTheDocument();
    expect(within(screen.getByRole("region", { name: "~/.agents/skills" })).getByRole("switch", { name: "Skill found in this space" })).not.toBeChecked();
  });

  it("flips THIS space's switch, and its name opens the Library's skill viewer", async () => {
    const { api, store } = await mount({ skills });
    fireEvent.click(screen.getByRole("radio", { name: "Skills" }));
    fireEvent.click(await screen.findByRole("switch", { name: "Skill shared in this space" }));
    await waitFor(() => expect(api.calls).toContain("setSkillEnabled:s1:shared=false"));
    fireEvent.click(screen.getByRole("button", { name: "shared" }));
    await waitFor(() => expect(store.getState().librarySkill.s1).toBe("shared"));
  });

  it("narrows to what the search names", async () => {
    await mount({ skills });
    fireEvent.click(screen.getByRole("radio", { name: "Skills" }));
    fireEvent.change(await screen.findByRole("searchbox", { name: "Search skills" }), { target: { value: "our" } });
    expect(screen.getByRole("button", { name: "ours" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "shared" })).toBeNull();
  });
});

describe("SpacePage · Delete leaves its computers", () => {
  const vm = (id: string, name: string, spaceId: string | null): CloudStatus["hosts"][number] => ({
    id, provider: "gcp", spaceId, name, region: "us-central1", spec: DEFAULT_CLOUD_HOST_SPECS.gcp, providerRef: `gcp-${id}`, endpoint: null,
    realmVersion: null, lastState: "running", lastStateAt: 1, createdAt: 1, updatedAt: 1, account: null, accountId: null,
  });

  it("says its computers keep running and billing, and names them", async () => {
    const cloud = { ...fakeApi().data.cloud, hosts: [vm("h1", "build-box", "s1"), vm("h2", "sandbox-ui", "s1"), vm("h3", "elsewhere", "s2")] };
    await mount({ cloud });
    fireEvent.click(screen.getByRole("button", { name: "Delete space…" }));
    expect(await screen.findByText("Its computers keep running and billing: build-box, sandbox-ui. Remove them from Settings ▸ Devices.")).toBeInTheDocument();
  });

  it("says nothing about computers when the space has none", async () => {
    const { api } = await mount({ cloud: { ...fakeApi().data.cloud, hosts: [vm("h3", "elsewhere", "s2")] } });
    fireEvent.click(screen.getByRole("button", { name: "Delete space…" }));
    await waitFor(() => expect(api.calls).toContain("cloudStatus"));
    expect(screen.getByText(/and its items\?/)).toBeInTheDocument();
    expect(screen.queryByText(/keep running and billing/)).toBeNull();
  });
});

describe("per-space tab isolation", () => {
  it("two spaces' pages never share a tab selection — a space switch cannot carry one space's tab over", async () => {
    const { store } = await mount();
    fireEvent.click(screen.getByRole("radio", { name: "Skills" }));
    expect(store.getState().spacePageTab.s1).toBe("skills");
    // The OTHER space's page state is untouched: its page would open on General.
    expect(store.getState().spacePageTab.s2 ?? "general").toBe("general");
  });
});

describe("SpacePage · Team is its own page", () => {
  const team = { teammates: [teammate("t1", "s1", { name: "Reviewer", brief: "Reads every diff before it ships" })] };

  it("General carries the space's identity and the delete, and no team", async () => {
    // THE MUTANT (ask 81): General and Team rendering the same content.
    const { store } = await mount(team);
    await act(() => store.getState().refreshTeammates());
    expect(screen.getByRole("textbox", { name: "Space name" })).toBeInTheDocument();
    expect(screen.getByRole("combobox", { name: "Profile" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Delete space…" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Open Reviewer" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Add teammate" })).toBeNull();
  });

  it("Team lists access and the teammates, with Add teammate, and none of General's fields", async () => {
    const { store } = await mount(team);
    await act(() => store.getState().refreshTeammates());
    fireEvent.click(screen.getByRole("radio", { name: "Team" }));
    const row = await screen.findByRole("button", { name: "Open Reviewer" });
    expect(row).toHaveTextContent("Reads every diff before it ships");
    expect(screen.getByRole("heading", { level: 2, name: "Team" })).toBeInTheDocument();
    expect(screen.getByText("Team access")).toBeInTheDocument();
    expect(screen.queryByRole("textbox", { name: "Space name" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Delete space…" })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Add teammate" }));
    expect(store.getState().sheet).toEqual({ kind: "teammate", spaceId: "s1" });
  });

  it("draws each teammate with the shared mark, and only the Lead's carries the star", async () => {
    // THE MUTANT: the row back on a coloured disc holding a letter or a ★, not the sidebar's mark.
    const { store } = await mount({ teammates: [
      teammate("t1", "s1", { name: "Reviewer", icon: { shape: "circle", color: "green" } }),
      teammate("t2", "s1", { name: "Planner", lead: true, icon: { shape: "circle", color: "orange" } }),
    ] });
    await act(() => store.getState().refreshTeammates());
    fireEvent.click(screen.getByRole("radio", { name: "Team" }));
    const reviewer = await screen.findByRole("button", { name: "Open Reviewer" });
    const planner = screen.getByRole("button", { name: "Open Planner" });
    expect(reviewer.querySelector("svg[data-shape='circle'][data-color='green']")).not.toBeNull();
    expect(planner.querySelector("svg[data-shape='circle'][data-color='orange']")).not.toBeNull();
    expect(reviewer.querySelector("mask")).toBeNull();
    expect(planner.querySelector("mask")).not.toBeNull();
    expect(reviewer.textContent).toMatch(/^Reviewer/);
    expect(planner.textContent).not.toContain("★");
  });
});

describe("SpacePage · the nav", () => {
  it("lists the pages, with Sessions and Tasks under Work, and no page per merged section", async () => {
    await mount();
    const rail = screen.getByRole("group", { name: "Space page section" });
    expect(within(rail).getAllByRole("radio").map((r) => r.closest("label")!.textContent))
      .toEqual(["General", "Team", "Memory", "Skills", "Connections", "Environment", "Sessions", "Tasks"]);
    expect(within(rail).getByText("Work")).toBeInTheDocument();
  });

  it("an opener that names a merged section lights its page and shows that section", async () => {
    // THE MUTANTS: an old tab id (worktrees, sandbox) lighting nothing, or rendering an empty page.
    const { store } = await mount();
    act(() => store.getState().setSpacePageTab("s1", "worktrees"));
    expect(screen.getByRole("radio", { name: "Sessions" })).toBeChecked();
    expect(screen.getByRole("region", { name: "Worktrees" })).toBeInTheDocument();
    expect(screen.getByRole("region", { name: "History" })).toBeInTheDocument();
    act(() => store.getState().setSpacePageTab("s1", "sandbox"));
    expect(screen.getByRole("radio", { name: "Environment" })).toBeChecked();
    expect(screen.getByRole("heading", { level: 2, name: "Environment" })).toBeInTheDocument();
    expect(screen.getByRole("region", { name: "Scripts" })).toBeInTheDocument();
    expect(screen.getByRole("region", { name: "Sandbox" })).toBeInTheDocument();
  });
});
