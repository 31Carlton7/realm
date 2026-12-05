import { describe, expect, it } from "vitest";
import "../../panes";
import { loadLazyComponents } from "../../lazy-component";
import { PageNavProvider } from "../page-nav";
import { render, screen, fireEvent, waitFor, act, within } from "@testing-library/react";
import { AppShell } from "../../App";
import { StoreContext, createAppStore } from "../../state/store";
import { fakeApi } from "../../state/store.test-fakes";

/** The shell, not the Sidebar alone: the whole point of this control is that it survives its own
 *  container closing, which only the app shell can show. */
async function mountShell(api = fakeApi()) {
  const store = createAppStore(api);
  await store.getState().boot();
  const r = render(<StoreContext.Provider value={store}><PageNavProvider><AppShell /></PageNavProvider></StoreContext.Provider>);
  return { store, api, ...r };
}

const lead = () => document.querySelector<HTMLElement>(".window-lead")!;
const head = () => document.querySelector<HTMLElement>(".sb-header")!;
/** The toggle a person can reach: the head row's while the sidebar is there, the lead's once it is not. */
const reachable = () => (document.querySelector(".app[data-sidebar-collapsed]") ? within(lead()) : within(head()))
  .getByRole("button", { name: /(Hide|Show) sidebar/ });

describe("sidebar collapse toggle", () => {
  it("is in the sidebar's head row while there is a sidebar, and in the window's lead once it has folded", async () => {
    /* The owner, 10-04: the toggle goes in the top row with search and a new session, and — Codex's
       way — stays reachable beside the traffic lights, back and forward when the sidebar is away.
       THE MUTANTS: a lead with no toggle once folded (a collapse with no way back), or one beside the
       head row's while the sidebar is still there (two toggles at once). */
    const { store } = await mountShell();
    expect(within(head()).getByRole("button", { name: "Hide sidebar (⌘B)" })).toHaveAttribute("aria-expanded", "true");
    expect(within(lead()).queryByRole("button", { name: /sidebar/ })).toBeNull();
    fireEvent.click(reachable());
    await waitFor(() => expect(store.getState().sidebarCollapsed).toBe(true));
    /* The sidebar is still in the tree — it has to be, or there is nothing left to animate out —
       and `inert` is what makes that safe: no focus, no pointer, nothing in the a11y tree. Asserted
       as the two together, because a slide-away sidebar that is still tabbable is worse than one
       that blinks out. */
    const aside = document.querySelector(".sidebar");
    expect(aside).toHaveAttribute("data-collapsed");
    expect(aside).toHaveAttribute("inert");
    // jsdom runs no transition, so the column has folded at once and the lead holds the way back.
    expect(document.querySelector(".app")).toHaveAttribute("data-sidebar-folded");
    const back = within(lead()).getByRole("button", { name: "Show sidebar (⌘B)" });
    expect(back).toHaveAttribute("aria-expanded", "false");
    fireEvent.click(back);
    await waitFor(() => expect(store.getState().sidebarCollapsed).toBe(false));
    expect(document.querySelector(".sidebar")).not.toHaveAttribute("inert");
    expect(document.querySelector(".app")).not.toHaveAttribute("data-sidebar-folded");
    expect(within(lead()).queryByRole("button", { name: /sidebar/ })).toBeNull();
  });

  it("wears the window-with-its-left-panel glyph, not the sidebar-with-rows one", async () => {
    // The owner asked for the layout-left mark by name: the old glyph drew list rows in the panel.
    await mountShell();
    const glyph = reachable().querySelector("svg")!;
    expect(glyph.querySelectorAll("path")).toHaveLength(2);
  });

  it("keeps the window's back and forward beside the traffic lights in both states, and nowhere else", async () => {
    // THE MUTANT: a pair in the sidebar's head row again, or in the rail — a second pair a few inches
    // from the first, or a pair that moves when the sidebar does.
    const { store } = await mountShell();
    for (const collapsed of [false, true]) {
      if (collapsed) await act(async () => { await store.getState().toggleSidebar(); });
      expect(within(lead()).getByRole("button", { name: "Go back" })).toBeInTheDocument();
      expect(within(lead()).getByRole("button", { name: "Go forward" })).toBeInTheDocument();
      expect(screen.getAllByRole("button", { name: "Go back" })).toHaveLength(1);
    }
    // After the panes in the document, which is what keeps it clickable over the bars' drag regions.
    expect(document.querySelector(".main")!.compareDocumentPosition(lead()) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it("persists the collapsed state so a collapsed window reopens collapsed", async () => {
    const { store, api } = await mountShell();
    await act(async () => { await store.getState().toggleSidebar(); });
    expect(api.calls).toContain("setSetting:ui.sidebarCollapsed=true");
    // A fresh store reading the same settings must boot collapsed — kills a mutation that writes the
    // setting but never reads it back at boot.
    const restored = createAppStore(fakeApi({ settings: { "ui.sidebarCollapsed": true } }));
    await restored.getState().boot();
    expect(restored.getState().sidebarCollapsed).toBe(true);
  });

  it("defaults to expanded when the persisted value is missing or malformed", async () => {
    // The settings file is user-editable, so a non-boolean must not collapse the sidebar by
    // truthiness — kills a `!!raw` mutation in place of the `=== true` check.
    for (const bad of [undefined, null, "yes", 1, {}]) {
      const store = createAppStore(fakeApi({ settings: { "ui.sidebarCollapsed": bad } }));
      await store.getState().boot();
      expect(store.getState().sidebarCollapsed, `for ${JSON.stringify(bad)}`).toBe(false);
    }
  });
});

describe("a page over the panes", () => {
  const shown = () => !document.querySelector(".app")!.hasAttribute("data-sidebar-collapsed");

  it("leaves the sidebar where it is on every page — a page's sections take its column", async () => {
    /* The owner, 10-05: "The sidebar for scheduled tasks needs to be the same as the home sidebar and
       the library sidebar … Same for the code review part." Connections was the one page that took the
       column away and moved its crumb 172px; its sections are in the column now, as Settings' are.
       THE MUTANT: any page folding the column, or writing the person's own collapse setting. */
    const { store, api } = await mountShell();
    for (const kind of ["library-page", "connections-page", "settings-page", "you-page", "schedules-page", "code-review-page"] as const) {
      act(() => store.getState().openDestinationPage(kind));
      await waitFor(() => expect(store.getState().pageOverlay?.kind).toBe(kind));
      expect(shown(), kind).toBe(true);
    }
    expect(api.calls.some((c) => c.startsWith("setSetting:ui.sidebarCollapsed"))).toBe(false);
  });
});

describe("the toggle over a page with sections of its own", () => {
  it.each([
    ["schedules-page", ".sched-col"],
    ["connections-page", ".cx-side"],
    ["library-page", ".library-sidebar"],
  ] as const)("closes and reopens %s's own column, never drawing a second one in the page", async (kind, selector) => {
    /* The owner, 12-04: "it will open a new sidebar with the exact same sidebar after you close it …
       just close the sidebar". THE MUTANTS: the page redrawing its column once the sidebar closes, or
       the column rebuilt rather than reopened. */
    const { store } = await mountShell();
    act(() => store.getState().openDestinationPage(kind));
    await loadLazyComponents();
    const columns = () => document.querySelectorAll(selector);
    await waitFor(() => expect(columns()).toHaveLength(1));
    const own = columns()[0]!;
    for (const collapsed of [true, false]) {
      fireEvent.click(reachable());
      await waitFor(() => expect(store.getState().sidebarCollapsed).toBe(collapsed));
      expect(columns()).toHaveLength(1);
      expect(columns()[0]).toBe(own);
      expect(own.closest("#app-sidebar .sb-page-nav")).not.toBeNull();
    }
  });
});

describe("what moves the column", () => {
  const cut = () => document.querySelector(".app")!.hasAttribute("data-sidebar-cut");
  const shown = () => !document.querySelector(".app")!.hasAttribute("data-sidebar-collapsed");

  it("lands it with the page that changed it, and moves it only for the person's own toggle", async () => {
    /* The owner, 10-05, with a video: Home → Scheduled drew the page at once beside spaces still
       folding shut, then a stub of them, then the page jumped left; Scheduled → Library drew the page
       with no column and then unfolded the page's sections beside it. A change navigation makes lands
       in the page's own frame (`data-sidebar-cut`, which takes the column's motion off); only the
       toggle — its button, ⌘B — is drawn moving. THE MUTANTS: navigation that moves the column (the
       bug), or a toggle that has lost its motion. */
    const { store } = await mountShell();
    expect(cut(), "the window opens as it was left, not moving").toBe(true);
    fireEvent.click(reachable());
    await waitFor(() => expect(shown()).toBe(false));
    expect(cut(), "the head row's Hide").toBe(false);
    fireEvent.click(reachable());
    await waitFor(() => expect(shown()).toBe(true));
    expect(cut(), "the lead's Show").toBe(false);

    // A page opening or closing never moves it: its sections take the column it is already in.
    for (const kind of ["schedules-page", "connections-page", "library-page"] as const) {
      act(() => store.getState().openDestinationPage(kind));
      expect(shown(), kind).toBe(true);
    }
  });
});
