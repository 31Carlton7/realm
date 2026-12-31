import { afterEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import type { Session, TeammateTaskSession } from "@realm/contracts";
import { StoreContext, createAppStore } from "../../state/store";
import { fakeApi, item, profile, session, space, teammate, type FakeData } from "../../state/store.test-fakes";
import { exited } from "../popover-exit.test-fakes";
import { Sidebar } from "./Sidebar";

/**
 * The space's team in the column (direction A): one flat list under the pinned row, the person's
 * groups the only nesting, and no disclosure on a teammate — its sessions are on its page.
 */

afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

const task = (id: string, extra: Partial<TeammateTaskSession> = {}): TeammateTaskSession =>
  ({ id, title: id, teammateId: "cto", parentId: null, state: "idle", updatedAt: 0, unread: false, ...extra });
const sessionItem = (id: string, title: string, extra = {}) => item(`i-${id}`, "s1", { kind: "session", refId: id, title, ...extra });

/** Versed holds a Lead, cto (working, with a task and a hand-off under it) and research in Strat, plus
 *  one session of the person's own. */
const team = (over: FakeData = {}): FakeData => ({
  profiles: [profile("p1", "Work")],
  spaces: [space("s1", "p1", "Versed")],
  items: { s1: [sessionItem("mine", "Alpha"), sessionItem("home-cto", "cto"), sessionItem("t1", "cto - sqlite search"), sessionItem("home-lead", "Lead")] },
  sessions: [
    session("mine", "s1", { title: "Alpha" }),
    session("home-cto", "s1", { title: "cto", teammateId: "cto", teammateHome: true }),
    session("t1", "s1", { title: "cto - sqlite search", teammateId: "cto", status: "running" }),
    session("home-lead", "s1", { title: "Lead", teammateId: "lead", teammateHome: true }),
  ],
  teammates: [
    teammate("cto", "s1", { name: "cto", brief: "You own the architecture.", state: "working", homeSessionId: "home-cto", sortOrder: 0,
      icon: { shape: "hexagon", color: "blue" }, liveTask: "cto - sqlite search",
      taskSessions: [task("t1", { title: "cto - sqlite search", state: "working", updatedAt: 20 }), task("t2", { title: "design - icon", teammateId: "design", parentId: "t1", updatedAt: 10 })] }),
    teammate("lead", "s1", { name: "Lead", lead: true, sortOrder: 5, homeSessionId: "home-lead" }),
    teammate("research", "s1", { name: "research", group: "Strat", state: "needs-you", sortOrder: 2 }),
  ],
  ...over,
});

async function mount(over: FakeData = {}) {
  const api = fakeApi(team(over));
  const store = createAppStore(api); await store.getState().boot();
  await act(() => store.getState().refreshTeammates());
  const r = render(<StoreContext.Provider value={store}><Sidebar /></StoreContext.Provider>);
  await waitFor(() => expect(api.calls).toContain("listAllItems"));
  return { api, store, ...r };
}

const teamList = () => screen.getByRole("group", { name: "Team" });
const titles = () => [...teamList().querySelectorAll(".item-title")].map((t) => t.textContent);

describe("the space's team", () => {
  it("puts the Lead first and opens Team settings from the header", async () => {
    const { store } = await mount();
    await waitFor(() => expect(titles()).toEqual(["Lead", "cto", "Strat", "research"]));
    expect(within(teamList()).queryByRole("button", { name: "Team access" })).toBeNull();
    fireEvent.click(within(teamList()).getByRole("button", { name: "Team" }));
    expect(store.getState().pageOverlay).toMatchObject({ kind: "space-page", refId: "s1" });
    expect(store.getState().spacePageTab.s1).toBe("team");
  });

  it("draws a circle Lead as its own icon with the star on the corner, not a star in a dot", async () => {
    const { container } = await mount();
    await waitFor(() => expect(titles()[0]).toBe("Lead"));
    const lead = container.querySelector(".sb-teammate")!;
    const icon = lead.querySelector('svg[data-shape="circle"]')!;
    expect(icon).not.toBeNull();
    expect(icon.querySelectorAll("mask")).toHaveLength(1);
    expect(lead.textContent).not.toContain("★");
  });

  it("draws no disclosure on a teammate, and none of its sessions in the column", async () => {
    // THE MUTANT: the per-teammate chevron and the nested session tree back in the sidebar.
    const { container } = await mount();
    await screen.findByRole("button", { name: /^cto/ });
    for (const row of container.querySelectorAll(".sb-teammate")) {
      expect(row.querySelector(".sb-caret, [aria-expanded]:not(.item-act)"), row.textContent ?? "").toBeNull();
      // The row button and its ⋯, nothing else.
      expect([...row.querySelectorAll("button")].map((b) => b.className)).toEqual(["item-row", "item-act"]);
    }
    expect(screen.queryByRole("button", { name: /sessions$/ })).toBeNull();
    // A teammate's task sessions are in neither the team nor the Sessions list.
    expect(screen.queryByText("cto - sqlite search")).toBeNull();
    expect(screen.queryByText("design - icon")).toBeNull();
    const sessions = screen.getByRole("group", { name: "Sessions" });
    expect([...sessions.querySelectorAll(".item-title")].map((t) => t.textContent)).toEqual(["Alpha"]);
  });

  it("says each teammate's state in words on its accessible name, and never in a tooltip", async () => {
    // THE mutant: the sentence back as the row's title, so hovering a name already on screen covers
    // the row under it with "cto — working".
    await mount();
    const cto = await screen.findByRole("button", { name: "cto — working — on cto - sqlite search" });
    expect(cto).not.toHaveAttribute("title");
    expect(cto).toHaveAttribute("data-tip", "clipped");
    expect(cto.querySelector("[data-tip-text]")!.textContent).toBe("cto");
    expect(screen.getByRole("button", { name: "research — needs you" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Lead, the Lead" })).toBeInTheDocument();
  });

  it("wears its state in the age's slot: a spinner while it works, the amber dot while it needs you, else its age", async () => {
    const now = Date.now();
    await mount({ sessions: [...team().sessions!, session("home-lead", "s1", { title: "Lead", teammateId: "lead", teammateHome: true, activityAt: now - 3 * 3_600_000 })] });
    const trail = async (name: RegExp) => (await screen.findByRole("button", { name })).querySelector(".item-trail")!;
    expect((await trail(/^cto/)).querySelector(".spinner")).not.toBeNull();
    expect((await trail(/^cto/)).querySelector(".status-dot")).toBeNull();
    expect((await trail(/^research/)).querySelector(".status-dot")).toHaveAttribute("data-status", "waiting_permission");
    expect((await trail(/^research/)).querySelector(".spinner")).toBeNull();
    await waitFor(async () => expect((await trail(/^Lead/)).textContent).toBe("3h"));
  });

  it("bolds a teammate with something unread, and no other", async () => {
    await mount({ teammates: [teammate("lead", "s1", { name: "Lead", lead: true, unread: true }), teammate("cto", "s1", { name: "cto" })] });
    const row = async (name: RegExp) => (await screen.findByRole("button", { name })).closest(".sb-row")!;
    expect(await row(/^Lead/)).toHaveAttribute("data-unread");
    expect(await row(/^cto/)).not.toHaveAttribute("data-unread");
    expect(screen.getByRole("button", { name: /^Lead/ })).toHaveAccessibleName("Lead, the Lead — unread");
  });

  it("folds a group the person made, and remembers it", async () => {
    const { store, api } = await mount();
    fireEvent.click(await screen.findByRole("button", { name: /^Strat, 1 teammate, 1 needs you/ }));
    await waitFor(() => expect(titles()).toEqual(["Lead", "cto", "Strat"]));
    expect(store.getState().teamGroupsFolded).toEqual(["s1/Strat"]);
    expect(api.calls).toContain("setSetting:ui.sidebarTeamGroupsFolded=s1/Strat");
  });

  it("renames a group from its caption's menu, moving every teammate in it", async () => {
    // THE MUTANT: a rename that moves only the first member, splitting the group in two.
    const { api } = await mount({ teammates: [...team().teammates!, teammate("ops", "s1", { name: "ops", group: "Strat", sortOrder: 3 })] });
    fireEvent.contextMenu(await screen.findByRole("button", { name: /^Strat,/ }), { clientX: 40, clientY: 200 });
    fireEvent.click(within(await screen.findByRole("menu", { name: "Strat" })).getByRole("menuitem", { name: "Rename group…" }));
    const input = await screen.findByRole("textbox", { name: "Rename the group Strat" });
    fireEvent.change(input, { target: { value: "Ship" } });
    fireEvent.keyDown(input, { key: "Enter" });
    await waitFor(() => expect(api.calls.some((c) => c.startsWith("teammatesReorder:"))).toBe(true));
    const order = JSON.parse(api.calls.find((c) => c.startsWith("teammatesReorder:"))!.slice("teammatesReorder:".length));
    expect(order.filter((o: { group: string | null }) => o.group === "Ship").map((o: { id: string }) => o.id).sort()).toEqual(["ops", "research"]);
    expect(order.some((o: { group: string | null }) => o.group === "Strat")).toBe(false);
  });

  it("makes a group from a teammate's own menu: Edit… opens its sheet, where Group names one", async () => {
    // The sheet's Group field is where a group is made; the row's menu has to reach it.
    const { store } = await mount();
    fireEvent.contextMenu(await screen.findByRole("button", { name: /^cto — working/ }), { clientX: 40, clientY: 200 });
    fireEvent.click(within(await screen.findByRole("menu", { name: "cto" })).getByRole("menuitem", { name: "Edit…" }));
    await waitFor(() => expect(store.getState().sheet).toEqual({ kind: "teammate", spaceId: "s1", id: "cto" }));
  });

  it("opens a teammate onto its chat, with its computer beside it the first time", async () => {
    const { store, api } = await mount();
    fireEvent.click(await screen.findByRole("button", { name: /^cto — working/ }));
    await waitFor(() => expect(api.calls).toContain("createItem:s1|computer|cto"));
    expect(store.getState().layout && JSON.stringify(store.getState().layout)).toContain("i-home-cto");
  });

  it("moves a teammate dragged onto a group's head into that group, keeping everyone else's order", async () => {
    const { api } = await mount();
    const row = (await screen.findByRole("button", { name: /^cto — working/ })).closest(".sb-teammate")!;
    const group = screen.getByRole("button", { name: /^Strat,/ }).closest(".sb-team-group")!;
    const dataTransfer = { setData: () => {}, effectAllowed: "" };
    fireEvent.dragStart(row, { dataTransfer });
    fireEvent.dragOver(group, { dataTransfer });
    fireEvent.drop(group, { dataTransfer });
    await waitFor(() => expect(api.calls.some((c) => c.startsWith("teammatesReorder:"))).toBe(true));
    const order = JSON.parse(api.calls.find((c) => c.startsWith("teammatesReorder:"))!.slice("teammatesReorder:".length));
    expect(order).toEqual([{ id: "lead", group: null }, { id: "research", group: "Strat" }, { id: "cto", group: "Strat" }]);
  });

  const moveMenu = async (name: string) => {
    const row = (await screen.findByRole("button", { name: new RegExp(`^${name}`) })).closest(".sb-teammate") as HTMLElement;
    fireEvent.click(within(row).getByRole("button", { name: `More for ${name}` }));
    fireEvent.click(within(await screen.findByRole("menu", { name })).getByRole("menuitem", { name: "Move to group" }));
    return await screen.findByRole("menu", { name: "Move to group" });
  };
  const rows = (menu: HTMLElement) => [...menu.querySelectorAll<HTMLElement>('[role^="menuitem"]')];

  it("moves a teammate into a group from Move to group, last in it, in one write", async () => {
    // THE MUTANT: the pick written as the drag's before-a-row order, or not at all.
    const { api } = await mount();
    fireEvent.click(within(await moveMenu("cto")).getByRole("menuitemcheckbox", { name: "Design" }));
    await waitFor(() => expect(api.calls.filter((c) => c.startsWith("teammatesReorder:"))).toHaveLength(1));
    const order = JSON.parse(api.calls.find((c) => c.startsWith("teammatesReorder:"))!.slice("teammatesReorder:".length));
    expect(order).toEqual([{ id: "lead", group: null }, { id: "research", group: "Strat" }, { id: "cto", group: "Design" }]);
  });

  it("offers No group, the team's groups with the current one ticked, then the starters not yet used", async () => {
    // THE MUTANTS: a starter listed twice beside the group already named for it; the tick on the wrong row.
    await mount({ teammates: [...team().teammates!.filter((t) => t.id !== "research"), teammate("research", "s1", { name: "research", group: "Engineering", sortOrder: 2 })] });
    const menu = await moveMenu("research");
    expect(rows(menu).map((r) => r.textContent)).toEqual(["No group", "Engineering", "Design", "Product", "Business", "Marketing"]);
    expect(rows(menu).filter((r) => r.getAttribute("aria-checked") === "true").map((r) => r.textContent)).toEqual(["Engineering"]);
  });

  it("keeps a Lead that has a group first, with the ungrouped, above the groups", async () => {
    // THE MUTANT: the Lead drawn inside its group, under the line.
    const { container } = await mount({ teammates: team().teammates!.map((t) => (t.id === "lead" ? { ...t, group: "Strat" } : t)) });
    await waitFor(() => expect(titles()).toEqual(["Lead", "cto", "Strat", "research"]));
    expect([...container.querySelectorAll(".sb-team-top .item-title")].map((t) => t.textContent)).toEqual(["Lead", "cto"]);
  });

  it("offers the first teammate from an empty space, beside a new session", async () => {
    const { store } = await mount({ items: { s1: [] }, sessions: [], teammates: [] });
    fireEvent.click(await screen.findByRole("button", { name: "Team options" }));
    const menu = within(await screen.findByRole("menu", { name: "Team" }));
    expect(menu.getByRole("menuitem", { name: "Edit teammate" })).toBeDisabled();
    fireEvent.click(menu.getByRole("menuitem", { name: "Add a teammate" }));
    expect(store.getState().sheet).toEqual({ kind: "teammate", spaceId: "s1" });
  });
});

describe("the Team header's ··· and a teammate's own ···", () => {
  const openHead = async () => {
    const r = await mount();
    await waitFor(() => expect(titles()).toEqual(["Lead", "cto", "Strat", "research"]));
    fireEvent.click(within(teamList()).getByRole("button", { name: "Team options" }));
    return { ...r, menu: within(await screen.findByRole("menu", { name: "Team" })) };
  };
  const labels = (menu: ReturnType<typeof within>) => menu.getAllByRole("menuitem").map((r: HTMLElement) => r.textContent);

  it("opens a menu of Add a teammate, Edit teammate and Team settings, where the + was", async () => {
    // THE MUTANT: the header button adding a teammate straight away, as the + did.
    const { menu, store } = await openHead();
    expect(labels(menu)).toEqual(["Add a teammate", "Edit teammate", "Team settings"]);
    expect(within(teamList()).queryByRole("button", { name: "Add a teammate" })).toBeNull();
    fireEvent.click(menu.getByRole("menuitem", { name: "Add a teammate" }));
    expect(store.getState().sheet).toEqual({ kind: "teammate", spaceId: "s1" });
  });

  it("lists every teammate under Edit teammate, and opens the one chosen in its edit sheet", async () => {
    // THE MUTANTS: the list leaving out a group's members; a pick opening the first teammate's sheet.
    const { menu, store } = await openHead();
    fireEvent.click(menu.getByRole("menuitem", { name: "Edit teammate" }));
    const sub = within(await screen.findByRole("menu", { name: "Edit teammate" }));
    expect(labels(sub)).toEqual(["Lead", "cto", "research"]);
    fireEvent.click(sub.getByRole("menuitem", { name: "research" }));
    expect(store.getState().sheet).toEqual({ kind: "teammate", spaceId: "s1", id: "research" });
  });

  it("opens Team settings from the menu", async () => {
    // THE MUTANT: the row opening the space's General tab instead of the team's.
    const { menu, store } = await openHead();
    fireEvent.click(menu.getByRole("menuitem", { name: "Team settings" }));
    expect(store.getState().pageOverlay).toMatchObject({ kind: "space-page", refId: "s1" });
    expect(store.getState().spacePageTab.s1).toBe("team");
  });

  it("turns the group lines on from a ticked Show dividers row, and writes the choice", async () => {
    // THE MUTANTS: the lines always on; the row not reflecting the setting; the choice never written.
    const { menu, api } = await openHead();
    expect(teamList()).not.toHaveAttribute("data-dividers");
    const row = menu.getByRole("menuitemcheckbox", { name: "Show dividers" });
    expect(row).toHaveAttribute("aria-checked", "false");
    fireEvent.click(row);
    await waitFor(() => expect(teamList()).toHaveAttribute("data-dividers"));
    expect(api.calls).toContain("setSetting:ui.sidebarTeamDividers=true");
    await exited();
    fireEvent.click(within(teamList()).getByRole("button", { name: "Team options" }));
    expect(within(await screen.findByRole("menu", { name: "Team" })).getByRole("menuitemcheckbox", { name: "Show dividers" })).toHaveAttribute("aria-checked", "true");
  });

  it("gives a row the same menu from its ··· as from its right-click, in the same order", async () => {
    // THE MUTANT: the ··· menu built apart from the right-click's, dropping the Pin row or reordering.
    await mount();
    const row = (await screen.findByRole("button", { name: /^cto — working/ })).closest(".sb-teammate") as HTMLElement;
    fireEvent.contextMenu(row.querySelector(".item-row")!, { clientX: 40, clientY: 200 });
    const byClick = labels(within(await screen.findByRole("menu", { name: "cto" })));
    expect(byClick.length).toBeGreaterThan(3);
    fireEvent.keyDown(document, { key: "Escape" });
    await exited();
    fireEvent.click(within(row).getByRole("button", { name: "More for cto" }));
    expect(labels(within(await screen.findByRole("menu", { name: "cto" })))).toEqual(byClick);
  });

  it("opens the chat on a click of the row, and not on a click of its ···", async () => {
    // THE MUTANTS: the ··· inside the row's button, so it opens the chat too; the row's click lost.
    const { api } = await mount();
    const row = (await screen.findByRole("button", { name: /^cto — working/ })).closest(".sb-teammate") as HTMLElement;
    fireEvent.click(within(row).getByRole("button", { name: "More for cto" }));
    await screen.findByRole("menu", { name: "cto" });
    expect(api.calls).not.toContain("createItem:s1|computer|cto");
    fireEvent.keyDown(document, { key: "Escape" });
    await exited();
    fireEvent.click(await screen.findByRole("button", { name: /^cto — working/ }));
    await waitFor(() => expect(api.calls).toContain("createItem:s1|computer|cto"));
  });
});

describe("a teammate's sub-agents", () => {
  const child = (id: string, title: string, status: Session["status"]) =>
    session(id, "s1", { title, status, dispatchedBy: { kind: "agent_run", sessionId: "home-lead" } });
  const security = child("security", "Security review", "running");
  const coverage = child("coverage", "Test coverage", "running");
  const changelog = child("changelog", "Changelog", "idle");
  /** The Lead's chat has three sub-agents: two still running, one done. cto has none. */
  async function mountLead(running = [security, coverage]) {
    const t = Date.now() - 60_000;
    const r = await mount({
      sessions: [...team().sessions!, security, coverage, changelog],
      delegatedRuns: { "home-lead": running.map((c, i) => ({ sessionId: c.id, startedAt: t + i, detached: true, owned: true })) },
      delegatedChildren: { "home-lead": [
        { session: security, goal: security.title, startedAt: t, settledAt: null, outcome: null, report: null, activity: null },
        { session: coverage, goal: coverage.title, startedAt: t + 1, settledAt: null, outcome: null, report: null, activity: null },
        { session: changelog, goal: changelog.title, startedAt: t + 2, settledAt: t + 10, outcome: "done", report: "Written.", activity: null },
      ] },
    });
    await act(async () => { await r.store.getState().refreshDelegatedRuns("home-lead"); });
    return r;
  }
  const count = (row: HTMLElement) => row.querySelector(".sb-subagent-count");

  it("counts the running ones at the row's end while it is not selected, in the age's place", async () => {
    // THE MUTANTS: the count left out, the finished one counted, the age kept beside the count, the
    // sub-rows drawn under a teammate nobody selected.
    const { container } = await mountLead();
    const lead = await screen.findByRole("button", { name: "Lead, the Lead, 2 sub-agents running" });
    expect(count(lead)?.textContent).toBe("2");
    expect(count(lead)?.querySelector("svg")).not.toBeNull();
    expect(lead.querySelector(".item-age")).toBeNull();
    expect(container.querySelector(".sb-subagent-row")).toBeNull();
  });

  it("shows nothing when none is running", async () => {
    // THE MUTANT: a "0" with the team glyph on every teammate.
    await mountLead([]);
    const lead = await screen.findByRole("button", { name: "Lead, the Lead" });
    expect(count(lead)).toBeNull();
    expect(count(screen.getByRole("button", { name: /^cto/ }))).toBeNull();
  });

  it("lists them under the row once it is selected, each opening in the Lead's Agents tab", async () => {
    // THE MUTANTS: the rows somewhere other than straight under the teammate; the count kept beside
    // rows that already say it; a click that only opens the Lead's chat.
    const { store } = await mountLead();
    fireEvent.click(await screen.findByRole("button", { name: /^Lead, the Lead/ }));
    // Opening a teammate puts its computer beside its chat the first time; let that land first.
    await waitFor(() => expect(store.getState().layout?.type).toBe("split"));
    // The latest started comes first.
    const working = await within(teamList()).findByRole("button", { name: "Test coverage — Working" });
    const lead = screen.getByRole("button", { name: /^Lead, the Lead/ });
    expect(lead).toHaveAccessibleName("Lead, the Lead");
    expect(count(lead)).toBeNull();
    expect(lead.closest(".sb-teammate")?.nextElementSibling).toBe(working);
    expect(within(teamList()).getByRole("button", { name: "Security review — Working" })).toBeInTheDocument();
    const done = within(teamList()).getByRole("button", { name: "Changelog — Done" });
    fireEvent.click(done);
    await waitFor(() => expect(store.getState().agentsShown["home-lead"]).toBe("changelog"));
    await waitFor(() => expect(within(teamList()).getByRole("button", { name: "Changelog — Done" })).toHaveAttribute("aria-current", "true"));
  });
});

describe("pinned teammates", () => {
  const pinnedTeam = (over: FakeData = {}) => team({
    items: { s1: [sessionItem("mine", "Alpha"), sessionItem("home-cto", "cto", { pinned: true }), sessionItem("home-lead", "Lead", { pinned: true })] },
    ...over,
  });

  it("stand as a row of icons over the list, the Lead first, and leave the team list", async () => {
    // THE MUTANTS: pinned teammates as full rows; the Lead in pin order; a pinned teammate listed twice.
    const { container } = await mount(pinnedTeam());
    const pinned = await screen.findByRole("region", { name: "Pinned" });
    await waitFor(() => expect([...pinned.querySelectorAll(".sb-mate-name")].map((n) => n.textContent)).toEqual(["Lead", "cto"]));
    expect(titles()).toEqual(["Strat", "research"]);
    expect(container.querySelector(".sb-pinned .sb-row")).toBeNull();
    // Its state rides the tile, said in words.
    const cto = within(pinned).getByRole("button", { name: "cto — working" });
    expect(cto.querySelector(".spinner")).not.toBeNull();
    // …and not in a tooltip, which the tile has only while its name is cut short.
    expect(cto).not.toHaveAttribute("title");
    expect(cto).toHaveAttribute("data-tip", "clipped");
    expect(cto.querySelector("[data-tip-text]")!.textContent).toBe("cto");
  });

  it("still lists a pinned teammate under Edit teammate in the Team header's menu", async () => {
    // THE MUTANT: Edit teammate built from the unpinned list, so pinning a teammate hides it from editing.
    const { store } = await mount(pinnedTeam());
    await waitFor(() => expect(titles()).toEqual(["Strat", "research"]));
    fireEvent.click(within(teamList()).getByRole("button", { name: "Team options" }));
    fireEvent.click(within(await screen.findByRole("menu", { name: "Team" })).getByRole("menuitem", { name: "Edit teammate" }));
    const sub = within(await screen.findByRole("menu", { name: "Edit teammate" }));
    expect(sub.getAllByRole("menuitem").map((r) => r.textContent)).toEqual(["Lead", "cto", "research"]);
    fireEvent.click(sub.getByRole("menuitem", { name: "cto" }));
    expect(store.getState().sheet).toEqual({ kind: "teammate", spaceId: "s1", id: "cto" });
  });

  it("pins and unpins from a teammate's own menu", async () => {
    const { api } = await mount();
    fireEvent.contextMenu(await screen.findByRole("button", { name: /^cto — working/ }), { clientX: 40, clientY: 200 });
    fireEvent.click(within(await screen.findByRole("menu", { name: "cto" })).getByRole("menuitem", { name: "Pin" }));
    await waitFor(() => expect(api.data.items.s1!.find((i) => i.id === "i-home-cto")!.pinned).toBe(true));
    const pinned = await screen.findByRole("region", { name: "Pinned" });
    await exited();
    fireEvent.contextMenu(await within(pinned).findByRole("button", { name: "cto — working" }), { clientX: 40, clientY: 100 });
    fireEvent.click(within(await screen.findByRole("menu", { name: "cto" })).getByRole("menuitem", { name: "Unpin" }));
    await waitFor(() => expect(api.data.items.s1!.find((i) => i.id === "i-home-cto")!.pinned).toBe(false));
  });
});

describe("Group sessions by", () => {
  const group = (name: string) => screen.getByRole("group", { name });
  const titles = (el: HTMLElement) => [...el.querySelectorAll(".item-title")].map((t) => t.textContent);

  it("keeps the column as it was until a grouping is picked: the team, then one list of your sessions", async () => {
    // THE MUTANT: a default other than Project, which moves the column under him before he picks.
    const { store } = await mount();
    expect(store.getState().sessionGrouping).toBe("project");
    expect(titles(group("Sessions"))).toEqual(["Alpha"]);
    expect(screen.queryByRole("group", { name: "cto's sessions" })).toBeNull();
  });

  it("by teammate, lists each teammate's sessions under its row, then yours", async () => {
    // THE MUTANTS: the team after the person's own; a teammate's chat listed again under its own row;
    // the person's sessions still captioned as though they were everything.
    const { store } = await mount();
    await act(() => store.getState().setSessionGrouping("teammate"));
    expect(titles(group("cto's sessions"))).toEqual(["cto - sqlite search"]);
    expect(titles(group("Your sessions"))).toEqual(["Alpha"]);
    expect(screen.queryByRole("group", { name: "Sessions" })).toBeNull();
    // A teammate with nothing started has no empty group under it.
    expect(screen.queryByRole("group", { name: "Lead's sessions" })).toBeNull();
    const team = group("Team");
    expect(team.compareDocumentPosition(group("Your sessions")) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(team.contains(group("cto's sessions"))).toBe(true);
  });

  it("by where it runs, heads every session with this Mac until sessions carry a host", async () => {
    // THE MUTANT: the host group dropped when the space has nothing in it, which takes its + with it.
    const { store } = await mount();
    await act(() => store.getState().setSessionGrouping("host"));
    expect(titles(group("This Mac"))).toEqual(["Alpha"]);
    expect(screen.queryByRole("group", { name: "Sessions" })).toBeNull();
    cleanup();
    const empty = await mount({ items: { s1: [] }, sessions: [] });
    await act(() => empty.store.getState().setSessionGrouping("host"));
    expect(within(group("This Mac")).getByRole("button", { name: "New session in this space" })).toBeInTheDocument();
  });

  it("is picked from the title's ···, which names the choice in force and remembers the new one", async () => {
    // THE MUTANTS: the row offered as "Sort by"; the current choice unnamed; the pick not written.
    const { api } = await mount();
    fireEvent.click(screen.getByRole("button", { name: "More for Versed" }));
    const menu = within(await screen.findByRole("menu", { name: "Versed" }));
    const row = menu.getByRole("menuitem", { name: /^Group sessions by/ });
    expect(row).toHaveTextContent("Group sessions byProject");
    expect(menu.queryByText(/Sort by/)).toBeNull();
    fireEvent.click(row);
    const sub = within(await screen.findByRole("menu", { name: "Group sessions by" }));
    expect(sub.getAllByRole("menuitemcheckbox").map((r) => [r.textContent, r.getAttribute("aria-checked")]))
      .toEqual([["Project", "true"], ["Where it runs", "false"], ["Teammate", "false"]]);
    fireEvent.click(sub.getByRole("menuitemcheckbox", { name: "Where it runs" }));
    await waitFor(() => expect(api.calls).toContain("setSetting:ui.sidebarGroupBy=host"));
    expect(await screen.findByRole("group", { name: "This Mac" })).toBeInTheDocument();
    await exited();
    expect(screen.queryByRole("menu")).toBeNull();
  });
});
