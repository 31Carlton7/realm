import { afterEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import type { Item } from "@realm/contracts";
import { Main } from "../../App";
import { StoreContext, createAppStore } from "../../state/store";
import { fakeApi, item, profile, session, space, type FakeData } from "../../state/store.test-fakes";
import { exited } from "../popover-exit.test-fakes";
import { sectionNames, splitBySection } from "./model";
import { Sidebar } from "./Sidebar";

/**
 * Sessions filed under sections (the owner, 12-29: Move to section in the title menu): a caption over
 * its sessions above the plain list, folded and remembered as a teammate group is, and picked from the
 * title menu or the row's right-click. Every test names the one-line change that would make it fail.
 */

afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

const sessionItem = (id: string, title: string, extra: Partial<Item> = {}) => item(`i-${id}`, "s1", { kind: "session", refId: id, title, ...extra });

/** Versed holds Alpha and Bravo in Reviews, Charlie in Shipping and Delta in none. */
const home = (over: FakeData = {}): FakeData => ({
  profiles: [profile("p1", "Work")],
  spaces: [space("s1", "p1", "Versed"), space("s2", "p1", "Errands")],
  items: { s1: [
    sessionItem("a", "Alpha", { section: "Reviews" }), sessionItem("b", "Bravo", { section: "Reviews" }),
    sessionItem("c", "Charlie", { section: "Shipping" }), sessionItem("d", "Delta"),
  ] },
  sessions: [session("a", "s1", { title: "Alpha" }), session("b", "s1", { title: "Bravo" }), session("c", "s1", { title: "Charlie" }), session("d", "s1", { title: "Delta" })],
  ...over,
});

async function mount(over: FakeData = {}, settings: Record<string, unknown> = {}) {
  const api = fakeApi(home(over));
  Object.assign(api.data.settings, settings);
  const store = createAppStore(api); await store.getState().boot();
  const r = render(<StoreContext.Provider value={store}><Sidebar /></StoreContext.Provider>);
  await waitFor(() => expect(api.calls).toContain("listAllItems"));
  return { api, store, ...r };
}

const group = (name: string) => screen.getByRole("group", { name });
const titles = (el: HTMLElement) => [...el.querySelectorAll(".sb-row:not(.sb-team-group) .item-title")].map((t) => t.textContent);
const captions = (container: HTMLElement) => [...container.querySelectorAll(".sb-session-section .sb-caption .item-title")].map((t) => t.textContent);

describe("splitBySection", () => {
  const row = (id: string, section?: string) => ({ id, item: section ? { section } : {} });
  it("files each row under its section by name and leaves the rest for the plain list", () => {
    // THE MUTANTS: sections in the order met rather than by name; a row in a section also in the rest.
    const { sections, rest } = splitBySection([row("1", "Shipping"), row("2"), row("3", "Reviews"), row("4", "Shipping")]);
    expect(sections.map(([name, rows]) => [name, rows.map((r) => r.id)])).toEqual([["Reviews", ["3"]], ["Shipping", ["1", "4"]]]);
    expect(rest.map((r) => r.id)).toEqual(["2"]);
  });

  it("names a space's sections from its live sessions only", () => {
    // THE MUTANT: an archived session keeping a section on screen that the sidebar does not draw.
    const items = [
      item("1", "s1", { kind: "session", section: "Reviews" }), item("2", "s1", { kind: "session", section: "Old", archived: true }),
      item("3", "s2", { kind: "session", section: "Elsewhere" }), item("4", "s1", { kind: "session", section: "Reviews" }),
    ];
    expect(sectionNames(items, "s1")).toEqual(["Reviews"]);
  });
});

describe("the sidebar's sections", () => {
  it("adds nothing to a space with no sections", async () => {
    // THE MUTANT: a wrapper or an empty caption drawn for a space that has none.
    const { container } = await mount({ items: { s1: [sessionItem("d", "Delta")] }, sessions: [session("d", "s1", { title: "Delta" })] });
    expect(container.querySelector(".sb-session-section")).toBeNull();
    const body = container.querySelector(".sb-section")!;
    expect([...body.children].map((c) => c.className)).toEqual(["sb-team", "sb-sessions"]);
    expect(titles(group("Sessions"))).toEqual(["Delta"]);
  });

  it("lists each section above the plain list, and a session in one only there", async () => {
    // THE MUTANTS: a filed session listed again under Sessions; sections after the plain list.
    const { container } = await mount();
    expect(captions(container)).toEqual(["Reviews", "Shipping"]);
    expect(titles(group("Reviews")).sort()).toEqual(["Alpha", "Bravo"]);
    expect(titles(group("Shipping"))).toEqual(["Charlie"]);
    expect(titles(group("Sessions"))).toEqual(["Delta"]);
    expect(group("Reviews").compareDocumentPosition(group("Sessions")) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it("stands above the cut in every grouping", async () => {
    // THE MUTANT: sections drawn only under Project, so Where it runs or Teammate lists filed sessions loose.
    const { store, container } = await mount();
    await act(() => store.getState().setSessionGrouping("host"));
    expect(captions(container)).toEqual(["Reviews", "Shipping"]);
    expect(titles(group("This Mac"))).toEqual(["Delta"]);
    await act(() => store.getState().setSessionGrouping("teammate"));
    expect(captions(container)).toEqual(["Reviews", "Shipping"]);
    expect(titles(group("Your sessions"))).toEqual(["Delta"]);
  });

  it("keeps a pinned session in its section, and drops a section whose sessions are all archived", async () => {
    // THE MUTANTS: a pin taking the row out of its section; an archived row keeping an empty caption.
    const { container } = await mount({ items: { s1: [
      sessionItem("a", "Alpha", { section: "Reviews", pinned: true }), sessionItem("c", "Charlie", { section: "Shipping", archived: true }),
      sessionItem("d", "Delta"),
    ] } });
    expect(captions(container)).toEqual(["Reviews"]);
    expect(titles(group("Reviews"))).toEqual(["Alpha"]);
    expect(within(screen.getByRole("region", { name: "Pinned" })).getByRole("button", { name: "Alpha in Versed" })).toBeInTheDocument();
  });

  it("folds on its caption, writes the fold down, and comes back folded", async () => {
    // THE MUTANTS: a fold kept only in the component; a fold read back under the wrong key.
    const { api } = await mount();
    const caption = within(group("Reviews")).getByRole("button", { name: /^Reviews, 2 sessions/ });
    fireEvent.click(caption);
    await waitFor(() => expect(api.calls).toContain("setSetting:ui.sidebarSectionsFolded=s1/Reviews"));
    expect(caption).toHaveAttribute("aria-expanded", "false");
    expect(titles(group("Reviews"))).toEqual([]);
    cleanup();

    await mount({}, { "ui.sidebarSectionsFolded": ["s1/Reviews"] });
    await waitFor(() => expect(within(group("Reviews")).getByRole("button", { name: /^Reviews/ })).toHaveAttribute("aria-expanded", "false"));
    expect(titles(group("Shipping"))).toEqual(["Charlie"]);
  });

  it("renames from its caption's menu, across the space", async () => {
    // THE MUTANT: a rename that moves only the row it was opened from.
    const { api, container } = await mount();
    fireEvent.contextMenu(within(group("Reviews")).getByRole("button", { name: /^Reviews/ }), { clientX: 10, clientY: 10 });
    fireEvent.click(await screen.findByRole("menuitem", { name: "Rename section…" }));
    const input = screen.getByRole("textbox", { name: "Rename the section Reviews" });
    fireEvent.change(input, { target: { value: "Waiting on review" } });
    fireEvent.keyDown(input, { key: "Enter" });
    await waitFor(() => expect(api.calls).toContain("renameItemSection:s1:Reviews=Waiting on review"));
    await waitFor(() => expect(captions(container)).toEqual(["Shipping", "Waiting on review"]));
    expect(titles(group("Waiting on review")).sort()).toEqual(["Alpha", "Bravo"]);
  });

  it("removes from its caption's menu, sending its sessions back to the plain list", async () => {
    // THE MUTANTS: Remove deleting the sessions; the caption staying with nothing under it.
    const { api, container } = await mount();
    fireEvent.contextMenu(within(group("Reviews")).getByRole("button", { name: /^Reviews/ }), { clientX: 10, clientY: 10 });
    fireEvent.click(await screen.findByRole("menuitem", { name: "Remove section" }));
    await waitFor(() => expect(api.calls).toContain("renameItemSection:s1:Reviews=null"));
    await waitFor(() => expect(captions(container)).toEqual(["Shipping"]));
    expect(titles(group("Sessions")).sort()).toEqual(["Alpha", "Bravo", "Delta"]);
    expect(api.calls.some((c) => c.startsWith("deleteItem:"))).toBe(false);
  });
});

describe("Move to section, from the row's right-click", () => {
  const openSubmenu = async (row: RegExp) => {
    fireEvent.contextMenu(screen.getByRole("button", { name: row }), { clientX: 10, clientY: 10 });
    fireEvent.click(await screen.findByRole("menuitem", { name: /^Move to section/ }));
    return screen.findByRole("menu", { name: "Move to section" });
  };
  const names = (menu: HTMLElement) => within(menu).queryAllByRole((role) => role.startsWith("menuitem")).map((r) => r.textContent);

  it("ticks the section it is in, and offers No section only while it is in one", async () => {
    // THE MUTANTS: no tick; No section offered to a session already in the plain list.
    await mount();
    let sub = await openSubmenu(/^Alpha/);
    expect(names(sub)).toEqual(["Reviews", "Shipping", "New section…", "No section"]);
    expect(within(sub).getByRole("menuitemcheckbox", { name: "Reviews" })).toHaveAttribute("aria-checked", "true");
    expect(within(sub).getAllByRole("separator")).toHaveLength(1);
    fireEvent.keyDown(document.activeElement ?? document.body, { key: "Escape" });
    fireEvent.keyDown(document.activeElement ?? document.body, { key: "Escape" });
    await exited();

    sub = await openSubmenu(/^Delta/);
    expect(names(sub)).toEqual(["Reviews", "Shipping", "New section…"]);
  });

  it("moves into a section the space has, and back out with No section", async () => {
    // THE MUTANT: the pick written to the wrong item, or not at all.
    const { api } = await mount();
    fireEvent.click(within(await openSubmenu(/^Delta/)).getByRole("menuitemcheckbox", { name: "Shipping" }));
    await waitFor(() => expect(api.calls).toContain("setItemSection:i-d=Shipping"));
    await waitFor(() => expect(titles(group("Shipping")).sort()).toEqual(["Charlie", "Delta"]));
    await exited();

    fireEvent.click(within(await openSubmenu(/^Charlie/)).getByRole("menuitem", { name: "No section" }));
    await waitFor(() => expect(api.calls).toContain("setItemSection:i-c=null"));
    await waitFor(() => expect(titles(group("Sessions"))).toEqual(["Charlie"]));
    expect(screen.queryByRole("group", { name: "Shipping" }) && titles(group("Shipping"))).toEqual(["Delta"]);
  });

  it("names a new section in place: Return makes it, Escape gives the row back", async () => {
    // THE MUTANTS: Escape closing the whole menu; an empty name made into a section; the name untrimmed.
    const { api } = await mount();
    let sub = await openSubmenu(/^Delta/);
    fireEvent.click(within(sub).getByRole("menuitem", { name: "New section…" }));
    let field = await within(sub).findByRole("textbox", { name: "New section name" });
    expect(field).toHaveAttribute("maxLength", "60");
    fireEvent.keyDown(field, { key: "Escape" });
    expect(await within(sub).findByRole("menuitem", { name: "New section…" })).toBeInTheDocument();
    expect(screen.getByRole("menu", { name: "Move to section" })).toBeInTheDocument();

    sub = screen.getByRole("menu", { name: "Move to section" });
    fireEvent.click(within(sub).getByRole("menuitem", { name: "New section…" }));
    field = await within(sub).findByRole("textbox", { name: "New section name" });
    fireEvent.keyDown(field, { key: "Enter" });
    expect(api.calls.some((c) => c.startsWith("setItemSection:"))).toBe(false);
    fireEvent.change(field, { target: { value: "  Later  " } });
    fireEvent.keyDown(field, { key: "Enter" });
    await waitFor(() => expect(api.calls).toContain("setItemSection:i-d=Later"));
    await waitFor(() => expect(titles(group("Later"))).toEqual(["Delta"]));
    await exited();
    expect(screen.queryByRole("menu")).toBeNull();
  });
});

describe("Move to section, from the session's title", () => {
  it("stands after Move to project and files the session", async () => {
    // THE MUTANT: the row left out of the title menu, which shares its rows with the sidebar.
    const api = fakeApi(home());
    const store = createAppStore(api);
    await store.getState().boot();
    await store.getState().openItem("i-d", store.getState().focusedLeafId);
    render(<StoreContext.Provider value={store}><Main /></StoreContext.Provider>);
    fireEvent.click(await screen.findByRole("button", { name: "Session menu for Delta" }));
    const menu = await screen.findByRole("menu", { name: "Actions for Delta" });
    const rows = within(menu).queryAllByRole((role) => role.startsWith("menuitem")).map((r) => r.querySelector(".menu-label")?.textContent);
    expect(rows.indexOf("Move to section")).toBe(rows.indexOf("Move to project") + 1);
    fireEvent.click(within(menu).getByRole("menuitem", { name: /^Move to section/ }));
    const sub = await screen.findByRole("menu", { name: "Move to section" });
    fireEvent.click(within(sub).getByRole("menuitemcheckbox", { name: "Reviews" }));
    await waitFor(() => expect(api.calls).toContain("setItemSection:i-d=Reviews"));
  });
});
