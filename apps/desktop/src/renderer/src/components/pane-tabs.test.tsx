import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, createEvent, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { TERMINALS_DOCK_KEY, findLeafOfItem, findSidePane, tabOwner, type Environment, type Layout } from "@realm/contracts";
import { PaneHost } from "./PaneHost";
import { PanelBar } from "./PanelBar";
import { StoreContext, createAppStore } from "../state/store";
import { fakeApi, item, session } from "../state/store.test-fakes";
import { setBrowserBridgesForTests } from "../panes/browser/browser-client";
import { fakeBrowserBridges } from "../panes/browser/browser-bridges.test-fakes";
import { drawnGlyph, glyphOf } from "./icon-glyph.test-fakes";
import { SETTLE_MS } from "./tab-strip";
import { forgetIncognitoForTests } from "../panes/browser/incognito";
import { ShellGlyph } from "./ShellGlyph";

/**
 * A side pane's tab strip, as the user meets it: the tabs in the bar where a title goes, a click to
 * bring one forward, a drag to reorder or pull one out, and a close that follows the bar's own rule.
 */

beforeEach(() => {
  vi.stubGlobal("ResizeObserver", class { observe() {} disconnect() {} unobserve() {} });
  setBrowserBridgesForTests(fakeBrowserBridges());
});
afterEach(() => { cleanup(); setBrowserBridgesForTests(null); vi.unstubAllGlobals(); vi.restoreAllMocks(); });

const ITEMS = [
  item("i-lead", "s1", { kind: "session", refId: "lead", title: "Lead" }),
  item("i-br", "s1", { kind: "browser", refId: "br", title: "Delta careers" }),
  item("i-kid", "s1", { kind: "session", refId: "kid", title: "Agent: apply" }),
];

/** The lead's checkout, loaded — what its Documents waits for. */
const ENV: Environment = { id: "env-lead", spaceId: "s1", path: "/tmp/lead", branch: "main", kind: "primary", portBlockStart: 41000, createdAt: 0, updatedAt: 0 };

/** The lead with a side pane holding a browser and a previewed child, the browser showing. */
async function mount(items = ITEMS, settings: Record<string, unknown> = {}) {
  const api = fakeApi({ items: { s1: [...items] }, sessions: [session("lead", "s1", { environmentId: ENV.id, cwd: ENV.path }), session("kid", "s1")],
    environments: { s1: [ENV] }, settings });
  const store = createAppStore(api);
  await store.getState().boot();
  await store.getState().openItem("i-lead");
  await store.getState().openInSidePane("lead", "i-br");
  await store.getState().openInSidePane("lead", "i-kid");
  await store.getState().openItem("i-br", findSidePane(store.getState().layout!, "i-lead")!.id);
  const host = (layout: Layout) => (
    <StoreContext.Provider value={store}>
      <PaneHost layout={layout} items={store.getState().items} focusedLeafId={store.getState().focusedLeafId}
        onFocus={() => {}} onClose={() => {}} onSplit={() => {}} />
    </StoreContext.Provider>
  );
  const r = render(host(store.getState().layout!));
  const rerender = () => r.rerender(host(store.getState().layout!));
  return { api, store, rerender };
}
const side = (store: Awaited<ReturnType<typeof mount>>["store"]) => findSidePane(store.getState().layout!, "i-lead")!;
const strip = () => within(screen.getByRole("tablist", { name: "Tabs" }));

/** A bridge every listener hears, as the preload's is: the strip and the sound store both listen. */
function broadcastingBridge() {
  const listeners = new Set<(s: BrowserViewState) => void>();
  const muted: [string, boolean][] = [];
  setBrowserBridgesForTests(fakeBrowserBridges({ host: {
    onState: (cb: (s: BrowserViewState) => void) => { listeners.add(cb); return () => { listeners.delete(cb); }; },
    setMuted: async (id: string, m: boolean) => { muted.push([id, m]); },
  } }));
  const push = (state: Partial<BrowserViewState>) => act(() => {
    for (const cb of listeners) cb({ id: "br", url: "https://example.com/", title: "Delta careers", loading: false, canGoBack: false, canGoForward: false, device: null, favicon: null, error: null, ready: true, audible: false, muted: false, ...state });
  });
  return { push, muted };
}


describe("a side pane's tab strip", () => {
  it("names every tab in the bar, the one showing selected", async () => {
    await mount();
    expect(strip().getAllByRole("tab").map((t) => t.textContent)).toEqual(["Delta careers", "Agent: apply"]);
    expect(strip().getByRole("tab", { name: "Delta careers" })).toHaveAttribute("aria-selected", "true");
    // The strip IS the title: no second title button naming the tab on screen beside it.
    expect(screen.queryByRole("button", { name: "Rename Delta careers" })).toBeNull();
  });

  it("keeps a tab's whole title in its name and its cut-short tooltip, however narrow the strip makes it", async () => {
    // A crowded strip shrinks a hidden tab to its glyph, so its words show nowhere on screen. THE
    // MUTANTS: the title taken out of the tab (no name for a screen reader), or the clipped tooltip
    // dropped from a one-session strip (nothing for the pointer).
    await mount();
    const tab = strip().getByRole("tab", { name: "Agent: apply" });
    expect(tab).toHaveAttribute("data-tip", "clipped");
    expect(tab.querySelector("[data-tip-text]")?.textContent).toBe("Agent: apply");
  });

  it("offers Show all tabs only once the tabs run past the strip, listing them in order and showing the one picked", async () => {
    // jsdom lays nothing out, so the strip is told how wide its tabs run. THE MUTANTS: the button
    // drawn while the tabs fit, a list in another order, or a row that shows nothing.
    const wide = { scroll: 400 };
    vi.spyOn(Element.prototype, "scrollWidth", "get").mockImplementation(function (this: Element) { return this.classList.contains("pane-tabs") ? wide.scroll : 0; });
    vi.spyOn(Element.prototype, "clientWidth", "get").mockImplementation(function (this: Element) { return this.classList.contains("pane-tabs") ? 400 : 0; });
    const { store, rerender } = await mount();
    expect(screen.queryByRole("button", { name: "Show all tabs" })).toBeNull();
    wide.scroll = 900;
    await store.getState().openPageTab("br", "https://example.com/pay", { background: true, focus: false });
    rerender();
    fireEvent.click(await screen.findByRole("button", { name: "Show all tabs" }));
    const list = within(screen.getByRole("listbox", { name: "Tabs" }));
    expect(list.getAllByRole("option").map((o) => o.querySelector(".tabs-list-title")?.textContent)).toEqual(["Delta careers", "Browser", "Agent: apply"]);
    fireEvent.click(list.getAllByRole("option")[2]!);
    await waitFor(() => expect(side(store).itemId).toBe("i-kid"));
  });

  it("brings a tab forward on click", async () => {
    const { store } = await mount();
    fireEvent.click(strip().getByRole("tab", { name: "Agent: apply" }));
    await waitFor(() => expect(side(store).itemId).toBe("i-kid"));
  });

  it("closes a session's tab out of the layout and keeps the session", async () => {
    const { store, api } = await mount();
    fireEvent.click(strip().getByRole("button", { name: "Close Agent: apply" }));
    await waitFor(() => expect(side(store).tabs).toEqual(["i-br"]));
    expect(api.calls.some((c) => c.startsWith("deleteItem"))).toBe(false);
  });

  it("deletes a browser's tab — two-step, since a live page is under it", async () => {
    const { api } = await mount();
    fireEvent.click(strip().getByRole("button", { name: "Delete Delta careers" }));
    // THE MUTANT: delete on the first click. A stray click on a tab costs the page an agent is driving.
    expect(api.calls.some((c) => c.startsWith("deleteItem"))).toBe(false);
    fireEvent.click(strip().getByRole("button", { name: "Really delete Delta careers?" }));
    await waitFor(() => expect(api.calls).toContain("deleteItem:i-br"));
  });

  it("brings forward the tab a page was opened from when that page's tab is deleted", async () => {
    // THE MUTANT: the opener only on a page's own close. The × hands the pane to the neighbour.
    const { store, rerender } = await mount();
    await store.getState().openPageTab("br", "https://example.com/pay", { background: false, focus: true });
    const d = side(store).itemId!;
    expect(side(store).tabs).toEqual(["i-br", d, "i-kid"]);
    rerender();
    fireEvent.click(strip().getByRole("button", { name: "Delete Browser" }));
    fireEvent.click(strip().getByRole("button", { name: "Really delete Browser?" }));
    await waitFor(() => expect(side(store).tabs).toEqual(["i-br", "i-kid"]));
    expect(side(store).itemId).toBe("i-br");
  });

  it("draws the × on every tab, and says in its name which close deletes", async () => {
    await mount();
    /* A browser's tabs close on an ×, and the trash on a tab read as a second kind of control (the
       owner, 12-04). THE MUTANTS: the trash back on a tab that deletes, or the two closes named alike. */
    const close = drawnGlyph(render(<ShellGlyph name="close" size={12} />).container);
    expect(drawnGlyph(strip().getByRole("button", { name: "Delete Delta careers" }))).toEqual(close);
    expect(drawnGlyph(strip().getByRole("button", { name: "Close Agent: apply" }))).toEqual(close);
  });

  it("reorders a tab dropped on another", async () => {
    const { store } = await mount();
    const target = strip().getByRole("tab", { name: "Delta careers" }).parentElement!;
    const dataTransfer = { types: ["application/x-realm-item"], getData: () => "i-kid", setData: () => {} };
    fireEvent.dragOver(target, { dataTransfer });
    fireEvent.drop(target, { dataTransfer });
    await waitFor(() => expect(side(store).tabs).toEqual(["i-kid", "i-br"]));
  });

  it("starts each tab's drag carrying its item, so a pane edge can take it out of the strip", async () => {
    await mount();
    const setData = vi.fn();
    fireEvent.dragStart(strip().getByRole("tab", { name: "Agent: apply" }), { dataTransfer: { types: [], setData, effectAllowed: "" } });
    expect(setData).toHaveBeenCalledWith("application/x-realm-item", "i-kid");
  });

  it("slides the tabs a dragged tab passes aside, and lands it where the strip stood when the drag began", async () => {
    const { store } = await mount();
    const tabs = [...document.querySelectorAll<HTMLElement>(".pane-tabs > .pane-tab")];
    // jsdom lays nothing out: each tab is given the box it would have, 100px wide with 0 gap.
    tabs.forEach((t, i) => { t.getBoundingClientRect = () => ({ left: i * 100, width: 100, right: i * 100 + 100, top: 0, bottom: 28, height: 28, x: i * 100, y: 0, toJSON() {} }); });
    const label = strip().getByRole("tab", { name: "Delta careers" });
    const dataTransfer = { types: ["application/x-realm-item"], setData: () => {}, getData: () => "i-br", effectAllowed: "" };
    fireEvent.dragStart(label, { dataTransfer });
    const list = screen.getByRole("tablist", { name: "Tabs" });
    // jsdom has no DragEvent, so the pointer's x is put on the event by hand.
    const at = (make: typeof createEvent.dragOver, x: number) => {
      const e = make(list, { dataTransfer });
      Object.defineProperty(e, "clientX", { value: x });
      return e;
    };
    // Over the far half of "Agent: apply": the browser's slot opens after it, and the session slides left.
    fireEvent(list, at(createEvent.dragOver, 170));
    /* THE MUTANTS: the accent bar back instead of the slide, or no slide at all. */
    expect(tabs[1]!.style.transform).toBe("translateX(-100px)");
    expect(tabs[0]!.style.transform).toBe("translateX(100px)");
    expect(tabs.some((t) => t.hasAttribute("data-over"))).toBe(false);
    fireEvent(list, at(createEvent.drop, 170));
    await waitFor(() => expect(side(store).tabs).toEqual(["i-kid", "i-br"]));
  });

  it("spins a browser tab's mark while its page loads, and gives the mark back after", async () => {
    const { push } = broadcastingBridge();
    await mount();
    push({ loading: true });
    // THE MUTANT: no loading state on the tab, so a typed address and a reload look like nothing happened.
    expect(strip().getByRole("tab", { name: "Delta careers" }).querySelector(".spinner")).not.toBeNull();
    push({ loading: false });
    expect(strip().getByRole("tab", { name: "Delta careers" }).querySelector(".spinner")).toBeNull();
  });

  it("wears a speaker left of a page's close while it plays, and mutes the tab on a click", async () => {
    // THE MUTANTS: no speaker on a playing tab, one drawn after the close, a click that mutes nothing,
    // or a muted tab that drops its speaker so nothing says why the page went quiet.
    const { push, muted } = broadcastingBridge();
    await mount();
    const tab = () => strip().getByRole("tab", { name: "Delta careers" }).closest(".pane-tab")!;
    expect(within(tab() as HTMLElement).queryByRole("button", { name: /^Mute|^Unmute/ })).toBeNull();
    push({ audible: true, muted: false });
    const speaker = within(tab() as HTMLElement).getByRole("button", { name: "Mute Delta careers" });
    const close = tab().querySelector(".pane-tab-close")!;
    expect(speaker.compareDocumentPosition(close) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    fireEvent.click(speaker);
    await waitFor(() => expect(muted).toEqual([["br", true]]));
    push({ audible: true, muted: true });
    fireEvent.click(within(tab() as HTMLElement).getByRole("button", { name: "Unmute Delta careers" }));
    await waitFor(() => expect(muted).toEqual([["br", true], ["br", false]]));
    push({ audible: false, muted: false });
    expect(within(tab() as HTMLElement).queryByRole("button", { name: /^Mute|^Unmute/ })).toBeNull();
  });

  it("keeps the speaker and the close beside the label, after it, so they stand above the label's layer over the tab (#1241)", async () => {
    // THE MUTANT: a control moved into the label, where the label's layer would take its click.
    const { push } = broadcastingBridge();
    await mount();
    push({ audible: true, muted: false });
    const tab = strip().getByRole("tab", { name: "Delta careers" }).closest(".pane-tab")!;
    const label = tab.querySelector(".pane-tab-label")!;
    for (const control of [tab.querySelector(".pane-tab-sound")!, tab.querySelector(".pane-tab-close")!]) {
      expect(control.parentElement).toBe(tab);
      expect(label.compareDocumentPosition(control) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    }
    // The label is still the tab's one control the keyboard lands on as the tab.
    expect(tab.querySelectorAll("[role=tab]")).toHaveLength(1);
  });

  it("hands the keyboard back past the tab when a menu the pointer opened is closed, so no ring lands on it", async () => {
    /* The owner's shot, 12-25: a blue ring round a tab. A right-click focuses the tab's label, and the
       menu gave the keyboard back to it on Escape, which the browser rings as keyboard focus. THE
       MUTANT: the tab's menu returning focus to what had it when the menu opened (the label). */
    await mount();
    const field = document.body.appendChild(document.createElement("textarea"));
    for (const from of [field, null]) {
      if (from) from.focus(); else (document.activeElement as HTMLElement | null)?.blur();
      const label = strip().getByRole("tab", { name: "Agent: apply" });
      fireEvent.pointerDown(label, { button: 2 });
      label.focus();
      fireEvent.contextMenu(label);
      expect(screen.getByRole("menu", { name: "Tab Agent: apply" })).toBeTruthy();
      fireEvent.keyDown(document.activeElement ?? document.body, { key: "Escape" });
      await waitFor(() => expect(screen.queryByRole("menu", { name: "Tab Agent: apply" })).toBeNull());
      expect(document.activeElement).not.toBe(label);
      if (from) expect(document.activeElement).toBe(field);
    }
    field.remove();
  });

  it("goes back to the tab when the keyboard opens its menu after a press that ended as a drag", async () => {
    /* A press that turns into a reorder drag never clicks. THE MUTANT: the label's dragend leaving the
       press's `from` set, so a later menu key (a contextmenu with no pointerdown) read the stale one
       and Escape sent the keyboard to the body rather than back to the tab. */
    await mount();
    const label = strip().getByRole("tab", { name: "Agent: apply" });
    fireEvent.pointerDown(label);
    fireEvent.dragStart(label, { dataTransfer: { types: [], setData: () => {}, effectAllowed: "" } });
    fireEvent.dragEnd(label);
    label.focus();
    fireEvent.contextMenu(label);
    expect(screen.getByRole("menu", { name: "Tab Agent: apply" })).toBeTruthy();
    fireEvent.keyDown(document.activeElement ?? document.body, { key: "Escape" });
    await waitFor(() => expect(screen.queryByRole("menu", { name: "Tab Agent: apply" })).toBeNull());
    expect(document.activeElement).toBe(label);
  });

  it("mutes and unmutes a page from its tab's menu", async () => {
    const { push, muted } = broadcastingBridge();
    await mount();
    push({});
    fireEvent.contextMenu(strip().getByRole("tab", { name: "Delta careers" }));
    fireEvent.click(within(screen.getByRole("menu", { name: "Tab Delta careers" })).getByRole("menuitem", { name: "Mute tab" }));
    await waitFor(() => expect(muted).toEqual([["br", true]]));
    push({ audible: false, muted: true });
    fireEvent.contextMenu(strip().getByRole("tab", { name: "Delta careers" }));
    fireEvent.click(within(screen.getByRole("menu", { name: "Tab Delta careers" })).getByRole("menuitem", { name: "Unmute tab" }));
    await waitFor(() => expect(muted).toEqual([["br", true], ["br", false]]));
  });

  it("settles in a tab that arrives after the strip is drawn, and not the ones that were there", async () => {
    const { store, rerender } = await mount();
    await store.getState().openPageTab("br", "https://example.com/pay", { background: false, focus: true });
    rerender();
    const marked = [...document.querySelectorAll(".pane-tabs > .pane-tab")].map((t) => t.hasAttribute("data-enter"));
    // THE MUTANTS: every tab replaying its entrance on each render, or the new one arriving with none.
    expect(marked).toEqual([false, true, false]);
  });

  it("opens the tab's menu on a right-click: Duplicate and Mute for a page, Pin, Close others, Close to the right and Close", async () => {
    const { push } = broadcastingBridge();
    const { store, api } = await mount();
    push({ url: "https://example.com/jobs" });
    fireEvent.contextMenu(strip().getByRole("tab", { name: "Delta careers" }));
    const menu = within(screen.getByRole("menu", { name: "Tab Delta careers" }));
    expect(menu.getAllByRole("menuitem").map((r) => r.textContent)).toEqual(["Duplicate", "Mute tab", "Pin", "Close others", "Close to the right", "Close"]);
    fireEvent.click(menu.getByRole("menuitem", { name: "Duplicate" }));
    await waitFor(() => expect(api.calls.some((c) => c.startsWith("createBrowser:") && c.endsWith(":https://example.com/jobs"))).toBe(true));
    // Close others ends the other session's tab only; the page whose menu it was stays.
    fireEvent.contextMenu(strip().getByRole("tab", { name: "Delta careers" }));
    fireEvent.click(within(screen.getByRole("menu", { name: "Tab Delta careers" })).getByRole("menuitem", { name: "Close others" }));
    await waitFor(() => expect(side(store).tabs).not.toContain("i-kid"));
    expect(side(store).tabs).toContain("i-br");
    // Close on a page asks first, as the tab's own × does. THE MUTANT: the menu deleting at once.
    fireEvent.contextMenu(strip().getByRole("tab", { name: "Delta careers" }));
    fireEvent.click(within(screen.getByRole("menu", { name: "Tab Delta careers" })).getByRole("menuitem", { name: "Close" }));
    expect(api.calls).not.toContain("deleteItem:i-br");
    fireEvent.click(within(screen.getByRole("menu", { name: "Tab Delta careers" })).getByRole("menuitem", { name: "Really delete Delta careers?" }));
    await waitFor(() => expect(api.calls).toContain("deleteItem:i-br"));
  });

  it("brings a tab behind another forward when its sidebar row is clicked", async () => {
    // THE MUTANT: "go there" focuses the side pane and leaves the browser showing — the click lands
    // and the thing asked for is not on screen.
    const { store } = await mount();
    await store.getState().openItem("i-kid");
    expect(side(store).itemId).toBe("i-kid");
    expect(store.getState().focusedLeafId).toBe(side(store).id);
  });
});

describe("pinned tabs", () => {
  const menuOf = (name: string) => {
    fireEvent.contextMenu(screen.getAllByRole("tab", { name })[0]!);
    return within(screen.getByRole("menu", { name: `Tab ${name}` }));
  };
  const rows = (menu: ReturnType<typeof menuOf>) => menu.getAllByRole("menuitem").map((r) => r.textContent);
  const pinned = () => screen.queryByRole("tablist", { name: "Pinned tabs" });

  it("gives each kind its own rows: a session has no Duplicate, a page does, and a pin offers Unpin", async () => {
    // THE MUTANTS: Duplicate offered on a session (a second pane of one conversation), or Pin on a pin.
    const { push } = broadcastingBridge();
    await mount();
    push({ url: "https://example.com/jobs" });
    expect(rows(menuOf("Agent: apply"))).toEqual(["Pin", "Close others", "Close"]);
    fireEvent.keyDown(document, { key: "Escape" });
    expect(rows(menuOf("Delta careers"))).toEqual(["Duplicate", "Mute tab", "Pin", "Close others", "Close to the right", "Close"]);
    fireEvent.click(screen.getByRole("menuitem", { name: "Pin" }));
    await waitFor(() => expect(pinned()).not.toBeNull());
    expect(rows(menuOf("Delta careers"))).toEqual(["Duplicate", "Mute tab", "Unpin", "Close others", "Close to the right", "Close"]);
  });

  it("stands a pinned tab before the divider, outside the scroller, and keeps it there after a relaunch", async () => {
    // THE MUTANTS: the pin drawn in the scroller (it scrolls and dissolves with the rest), or left out
    // of the saved view (gone after a relaunch).
    const { store, api } = await mount();
    fireEvent.click(menuOf("Agent: apply").getByRole("menuitem", { name: "Pin" }));
    await waitFor(() => expect(pinned()).not.toBeNull());
    const scroller = screen.getByRole("tablist", { name: "Tabs" });
    const pin = within(pinned()!).getByRole("tab", { name: "Agent: apply" });
    expect(scroller.contains(pin)).toBe(false);
    expect(within(scroller).getAllByRole("tab").map((t) => t.textContent)).toEqual(["Delta careers"]);
    const divider = document.querySelector(".pane-tabs-divider")!;
    expect(pinned()!.compareDocumentPosition(divider) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(divider.compareDocumentPosition(scroller) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(store.getState().view?.pinnedTabs).toEqual(["i-kid"]);

    const key = Object.keys(api.data.settings).find((k) => k.startsWith("ui.view:"))!;
    await waitFor(() => expect((api.data.settings[key] as { pinnedTabs?: string[] }).pinnedTabs).toEqual(["i-kid"]));
    cleanup();
    const again = createAppStore(fakeApi({ items: { s1: [...ITEMS] }, sessions: [session("lead", "s1", { environmentId: ENV.id, cwd: ENV.path }), session("kid", "s1")],
      environments: { s1: [ENV] }, settings: { ...api.data.settings } }));
    await again.getState().boot();
    expect(again.getState().view?.pinnedTabs).toEqual(["i-kid"]);
    render(
      <StoreContext.Provider value={again}>
        <PaneHost layout={again.getState().layout!} items={again.getState().items} focusedLeafId={again.getState().focusedLeafId}
          onFocus={() => {}} onClose={() => {}} onSplit={() => {}} />
      </StoreContext.Provider>,
    );
    expect(within(pinned()!).getByRole("tab", { name: "Agent: apply" })).toBeInTheDocument();
  });

  it("leaves pinned tabs alone on Close others and Close to the right", async () => {
    // THE MUTANT: either close taking every other tab, the pinned one with them.
    const { store } = await mount();
    await store.getState().pinTab("i-br", true);
    await waitFor(() => expect(pinned()).not.toBeNull());
    // The strip reads: Delta careers (pinned) | Agent: apply. Right of the pin there is only the session.
    fireEvent.click(menuOf("Delta careers").getByRole("menuitem", { name: "Close to the right" }));
    await waitFor(() => expect(side(store).tabs).toEqual(["i-br"]));
    await store.getState().openInSidePane("lead", "i-kid");
    await waitFor(() => expect(screen.getAllByRole("tab", { name: "Agent: apply" }).length).toBe(1));
    // From the session's tab, the only other tab is pinned: nothing to close, so no row.
    expect(menuOf("Agent: apply").queryByRole("menuitem", { name: "Close others" })).toBeNull();
    fireEvent.keyDown(document, { key: "Escape" });
    await store.getState().pinTab("i-br", false);
    await waitFor(() => expect(pinned()).toBeNull());
    fireEvent.click(menuOf("Agent: apply").getByRole("menuitem", { name: "Close others" }));
    fireEvent.click(screen.getByRole("menuitem", { name: "Really close the other tab?" }));
    await waitFor(() => expect(side(store).tabs).toEqual(["i-kid"]));
  });
  it("brings the right-clicked tab to the front when the one in front closes with the others", async () => {
    /* THE MUTANT: closing them one by one with nothing chosen first. Each closed tab in front hands
       the front to its neighbour, and the strip ended on the pin, not on the tab right-clicked. */
    const kids = ["k1", "k2", "k3", "k4"];
    const items = [ITEMS[0]!, ...kids.map((k) => item(`i-${k}`, "s1", { kind: "session", refId: k, title: `Agent ${k}` }))];
    const store = createAppStore(fakeApi({ items: { s1: items }, sessions: [session("lead", "s1"), ...kids.map((k) => session(k, "s1"))] }));
    await store.getState().boot();
    await store.getState().openItem("i-lead");
    for (const k of kids) await store.getState().openInSidePane("lead", `i-${k}`);
    await store.getState().pinTab("i-k4", true);
    await store.getState().openItem("i-k2", side(store).id);
    render(
      <StoreContext.Provider value={store}>
        <PaneHost layout={store.getState().layout!} items={store.getState().items} focusedLeafId={store.getState().focusedLeafId}
          onFocus={() => {}} onClose={() => {}} onSplit={() => {}} />
      </StoreContext.Provider>,
    );
    expect(side(store).tabs).toEqual(["i-k1", "i-k2", "i-k3", "i-k4"]);
    expect(side(store).itemId).toBe("i-k2");
    // The strip reads: k4 (pinned) | k1, k2, k3. Close others from k1 takes k2, in front, and k3.
    fireEvent.click(menuOf("Agent k1").getByRole("menuitem", { name: "Close others" }));
    await waitFor(() => expect(side(store).tabs).toEqual(["i-k1", "i-k4"]));
    expect(side(store).itemId).toBe("i-k1");
  });
});

describe("several sessions' tabs in one strip", () => {
  /** Lead with a browser and a previewed child, and Other beside it with a browser of its own. */
  async function two() {
    const items = [...ITEMS, item("i-other", "s1", { kind: "session", refId: "other", title: "Other" }),
      item("i-ob", "s1", { kind: "browser", refId: "ob", title: "Other docs" })];
    const api = fakeApi({ items: { s1: items }, sessions: [session("lead", "s1"), session("kid", "s1"), session("other", "s1")] });
    const store = createAppStore(api);
    await store.getState().boot();
    await store.getState().openItem("i-lead");
    await store.getState().openItemAt("i-other", findLeafOfItem(store.getState().layout!, "i-lead")!.id, "right");
    await store.getState().openInSidePane("lead", "i-br");
    await store.getState().openInSidePane("lead", "i-kid");
    await store.getState().openInSidePane("other", "i-ob");
    const host = () => (
      <StoreContext.Provider value={store}>
        <PaneHost layout={store.getState().layout!} items={store.getState().items} focusedLeafId={store.getState().focusedLeafId}
          onFocus={() => {}} onClose={() => {}} onSplit={() => {}} />
      </StoreContext.Provider>
    );
    const r = render(host());
    return { api, store, rerender: () => r.rerender(host()) };
  }
  const paneOf = (store: Awaited<ReturnType<typeof two>>["store"], itemId: string) =>
    document.querySelector(`.panel[data-leaf-id="${findLeafOfItem(store.getState().layout!, itemId)!.id}"]`)!;
  const carry = (id: string) => ({ types: ["application/x-realm-item"], getData: () => id, setData: () => {} });

  it("says whose each tab is, quietly: a hairline between runs, the session in the tooltip, its pane marked under the pointer", async () => {
    // THE MUTANTS: no cue at all (whose tab is this?), or a loud one — a label per run — that takes the
    // strip's width from the tabs.
    const { store } = await two();
    expect(strip().getAllByRole("tab").map((t) => t.textContent)).toEqual(["Delta careers", "Agent: apply", "Other docs"]);
    expect(document.querySelectorAll(".pane-tab-run")).toHaveLength(1);
    expect(document.querySelector(".pane-tab-run")!.nextElementSibling!.textContent).toContain("Other docs");
    expect(strip().getByRole("tab", { name: "Delta careers" })).toHaveAttribute("title", "Delta careers — Lead");
    expect(strip().getByRole("tab", { name: "Other docs" })).toHaveAttribute("title", "Other docs — Other");
    fireEvent.pointerEnter(strip().getByRole("tab", { name: "Other docs" }).parentElement!);
    expect(paneOf(store, "i-other")).toHaveAttribute("data-owner-hover");
    expect(paneOf(store, "i-lead")).not.toHaveAttribute("data-owner-hover");
    fireEvent.pointerEnter(strip().getByRole("tab", { name: "Delta careers" }).parentElement!);
    expect(paneOf(store, "i-lead")).toHaveAttribute("data-owner-hover");
    expect(paneOf(store, "i-other")).not.toHaveAttribute("data-owner-hover");
    fireEvent.pointerLeave(screen.getByRole("tablist", { name: "Tabs" }));
    expect(document.querySelectorAll("[data-owner-hover]")).toHaveLength(0);
  });

  it("marks the pane of the session whose tab the keyboard is in", async () => {
    const { store, rerender } = await two();
    await store.getState().openItem("i-ob");
    rerender();
    expect(paneOf(store, "i-other")).toHaveAttribute("data-owner-active");
    expect(paneOf(store, "i-lead")).not.toHaveAttribute("data-owner-active");
  });

  it("wears none of it while one session's tabs are the strip", async () => {
    await mount();
    expect(document.querySelectorAll(".pane-tab-run")).toHaveLength(0);
    // One session's tab says nothing its label does not: its tooltip is its name, and only while the
    // strip has cut the name short (RP-12).
    const tab = strip().getByRole("tab", { name: "Delta careers" });
    expect(tab).not.toHaveAttribute("title");
    expect(tab).toHaveAttribute("data-tip", "clipped");
    expect(tab.querySelector("[data-tip-text]")?.textContent).toBe("Delta careers");
  });

  it("a tab dropped on another session's tab joins that session's run, and leaves with it", async () => {
    const { store } = await two();
    const target = strip().getByRole("tab", { name: "Other docs" }).parentElement!;
    fireEvent.dragOver(target, { dataTransfer: carry("i-br") });
    fireEvent.drop(target, { dataTransfer: carry("i-br") });
    await waitFor(() => expect(side(store).tabs).toEqual(["i-kid", "i-br", "i-ob"]));
    expect(tabOwner(side(store), "i-br")).toBe("i-other");
    await store.getState().closeInPane(findLeafOfItem(store.getState().layout!, "i-other")!.id);
    expect(side(store).tabs).toEqual(["i-kid"]);
    expect(store.getState().view!.sidePanes["i-other"]?.tabs).toEqual(["i-br", "i-ob"]);
  });

  it("lands after a tab when the pointer is on its far half — the only way to the end of a run another follows", async () => {
    const { store } = await two();
    const target = strip().getByRole("tab", { name: "Agent: apply" }).parentElement!;
    vi.spyOn(target, "getBoundingClientRect").mockReturnValue({ left: 0, top: 0, right: 100, bottom: 28, width: 100, height: 28, x: 0, y: 0, toJSON: () => ({}) });
    // jsdom has no DragEvent, so the pointer's x is put on the event by hand.
    const at80 = (make: typeof createEvent.dragOver) => {
      const e = make(target, { dataTransfer: carry("i-br") });
      Object.defineProperty(e, "clientX", { value: 80 });
      return e;
    };
    fireEvent(target, at80(createEvent.dragOver));
    expect(target).toHaveAttribute("data-over", "after");
    fireEvent(target, at80(createEvent.drop));
    await waitFor(() => expect(side(store).tabs).toEqual(["i-kid", "i-br", "i-ob"]));
    expect(tabOwner(side(store), "i-br")).toBe("i-lead");
  });

  it("choosing a tab shows it and hands the caret back to the prompter that had it", async () => {
    // THE MUTANT: leave the keyboard on the tab. The person was typing; the next key would go nowhere.
    await two();
    const prompter = document.createElement("textarea");
    document.body.appendChild(prompter);
    prompter.focus();
    const tab = strip().getByRole("tab", { name: "Other docs" });
    fireEvent.pointerDown(tab);
    tab.focus();
    fireEvent.click(tab);
    expect(document.activeElement).toBe(prompter);
    prompter.remove();
  });
});

describe("a browser tab's mark", () => {
  /** A favicon as the item carries one: the picture itself, a 16px ICO's first bytes, in a data: URL. */
  const ICON = "data:image/x-icon;base64,AAABAAEAEBAAAAEAIABoBAAAFgAAACgAAAAQ";
  const withIcon = (favicon: string) => ITEMS.map((it) => (it.id === "i-br" ? { ...it, favicon } : it));
  const mark = (name: string) => strip().getByRole("tab", { name });

  it("is the page's own icon once the page has offered one, as a browser's tabs are", async () => {
    // THE mutant: the kind's glyph on every tab — the report this answers: a Google search drawn with
    // the globe instead of Google's G.
    await mount(withIcon(ICON));
    expect(mark("Delta careers").querySelector("img.page-icon")?.getAttribute("src")).toBe(ICON);
    expect(mark("Delta careers").querySelector("svg")).toBeNull();
    // The session beside it keeps its kind's glyph: only a browser has a page to take a mark from.
    expect(mark("Agent: apply").querySelector("img")).toBeNull();
  });

  it("is the browser's glyph until then, and for anything that is not a picture held in hand", async () => {
    await mount();
    expect(mark("Delta careers").querySelector("img")).toBeNull();
    expect(mark("Delta careers").querySelector("svg")).not.toBeNull();
    cleanup();
    // THE mutant: draw whatever the row holds. An address would have this window fetch it, past a CSP
    // that admits no remote image — a broken picture at best.
    await mount(withIcon("https://www.google.com/favicon.ico"));
    expect(mark("Delta careers").querySelector("img")).toBeNull();
  });

  it("goes back to the glyph when the picture will not draw — never a broken image", async () => {
    await mount(withIcon(ICON));
    const img = mark("Delta careers").querySelector("img.page-icon")!;
    fireEvent.error(img);
    expect(mark("Delta careers").querySelector("img")).toBeNull();
    expect(mark("Delta careers").querySelector("svg")).not.toBeNull();
  });

  it("heads a browser's own pane too, where a single pane's glyph goes", async () => {
    const api = fakeApi({ items: { s1: [item("i-br", "s1", { kind: "browser", refId: "br", title: "hi - Google Search", favicon: ICON })] } });
    const store = createAppStore(api);
    await store.getState().boot();
    await store.getState().openItem("i-br");
    render(
      <StoreContext.Provider value={store}>
        <PaneHost layout={store.getState().layout!} items={store.getState().items} focusedLeafId={store.getState().focusedLeafId}
          onFocus={() => {}} onClose={() => {}} onSplit={() => {}} />
      </StoreContext.Provider>,
    );
    // THE mutant: the bar's own glyph left as the kind's. The tab strip and the bar would disagree.
    expect(document.querySelector(".panel-icon img.page-icon")?.getAttribute("src")).toBe(ICON);
  });
});

describe("the strip's +", () => {
  it("offers a new tab and a new tab in full view, each with the chord the keymap gives it", async () => {
    // THE MUTANT: print the chord from a literal, or from the wrong command — a rebound user would
    // be shown a shortcut that no longer does this.
    const { store } = await mount();
    // The user moved New tab off ⌘⇧B: an unbind claims the old key, a later rule the new one.
    store.setState({ keybindings: [...store.getState().keybindings, { key: "mod+shift+b", command: "" }, { key: "mod+alt+n", command: "pane.newTab" }] });
    fireEvent.click(screen.getByRole("button", { name: "New tab" }));
    const menu = within(await screen.findByRole("menu", { name: "New tab" }));
    const rows = menu.getAllByRole("menuitem");
    expect(rows.slice(0, 3).map((r) => r.querySelector(".menu-label")!.textContent)).toEqual(["New tab", "New incognito tab", "New tab in full view"]);
    // New incognito tab has no chord until one is bound: Chrome's ⌘⇧N is Realm's New Window.
    expect(rows.slice(0, 3).map((r) => r.querySelector(".menu-kbd")?.textContent)).toEqual(["⌘⌥N", undefined, "⌘⌥B"]);
  });

  it("offers every tool of the session it serves, under the new tab — where the session's bar kept them", async () => {
    // THE MUTANT: drop the tools from the menu. Machine, Simulator and Agents would then have no way in
    // from the side pane at all, now that the session's bar carries none of them.
    const { store } = await mount();
    await waitFor(() => expect(store.getState().environments[ENV.id]).toBeDefined());
    // ⌘J moved, to check the row prints the chord the keymap gives the SESSION'S terminal.
    store.setState({ keybindings: [...store.getState().keybindings, { key: "mod+j", command: "" }, { key: "mod+alt+t", command: "terminal.toggle", when: "!overlayOpen && sessionFocus" }] });
    fireEvent.click(screen.getByRole("button", { name: "New tab" }));
    const rows = within(await screen.findByRole("menu", { name: "New tab" })).getAllByRole("menuitem");
    const named = rows.map((r) => [r.querySelector(".menu-label")!.textContent, r.querySelector(".menu-kbd")?.textContent ?? null]);
    expect(named.slice(3)).toEqual([["Documents", "⌘P"], ["Terminal", "⌘⌥T"], ["Agents", null], ["Simulator", null], ["Machine", null], ["App", null]]);
  });

  it.each([
    ["Simulator", "createSimulator:s1", "simulator"],
    ["Machine", "createMachine:s1", "machine"],
    ["Agents", "agentsTab:lead", "agents"],
    ["Terminal", "createTerminal:s1:/tmp/lead", "terminal"],
    ["Documents", "createDocuments:s1:env-lead", "documents"],
  ] as const)("opens %s as a tab of THIS strip, with the keyboard", async (row, call, kind) => {
    // THE MUTANT: open the tool with no session named. It lands wherever the keyboard is — replacing
    // the pane in focus, or in another session's side pane.
    const { api, store } = await mount();
    await waitFor(() => expect(store.getState().environments[ENV.id]).toBeDefined());
    // The keyboard in the session itself, so an open that named no session would land THERE.
    store.getState().focusLeaf(findLeafOfItem(store.getState().layout!, "i-lead")!.id);
    fireEvent.click(screen.getByRole("button", { name: "New tab" }));
    fireEvent.click(within(await screen.findByRole("menu", { name: "New tab" })).getByRole("menuitem", { name: new RegExp(`^${row}`) }));
    await waitFor(() => expect(api.calls).toContain(call));
    await waitFor(() => expect(store.getState().items.find((i) => i.id === side(store).itemId)?.kind).toBe(kind));
    expect(store.getState().focusedLeafId).toBe(side(store).id);
  });

  it("opens App as a tab of THIS strip, with the keyboard, on a pane of its own", async () => {
    const { api, store } = await mount();
    store.getState().focusLeaf(findLeafOfItem(store.getState().layout!, "i-lead")!.id);
    fireEvent.click(screen.getByRole("button", { name: "New tab" }));
    fireEvent.click(within(await screen.findByRole("menu", { name: "New tab" })).getByRole("menuitem", { name: /^App/ }));
    await waitFor(() => expect(api.calls.some((c) => c.startsWith("createItem:s1|viewer|"))).toBe(true));
    await waitFor(() => expect(store.getState().items.find((i) => i.id === side(store).itemId)?.kind).toBe("viewer"));
    expect(store.getState().focusedLeafId).toBe(side(store).id);
  });

  it("leaves the terminal out while Settings docks it to the session's foot — the session's bar has it then", async () => {
    await mount(ITEMS, { [TERMINALS_DOCK_KEY]: "bottom" });
    fireEvent.click(screen.getByRole("button", { name: "New tab" }));
    const menu = within(await screen.findByRole("menu", { name: "New tab" }));
    expect(menu.queryByRole("menuitem", { name: /^Terminal/ })).toBeNull();
    expect(menu.getByRole("menuitem", { name: /^Simulator/ })).toBeInTheDocument();
  });

  it("adds a blank tab for the session the keyboard is in, whichever session's tab is showing", async () => {
    // THE MUTANT: a + that adds to the session whose tab is showing. The keyboard is in ANOTHER session
    // here, and a new tab is the focused pane's session's.
    const { api, store, rerender } = await mount();
    api.data.items.s1!.push(item("i-other", "s1", { kind: "session", refId: "other", title: "Other" }));
    api.data.sessions.push(session("other", "s1"));
    await store.getState().refreshItems();
    await store.getState().openItemAt("i-other", findLeafOfItem(store.getState().layout!, "i-lead")!.id, "left");
    rerender();
    expect(store.getState().focusedLeafId).toBe(findLeafOfItem(store.getState().layout!, "i-other")!.id);
    fireEvent.click(screen.getByRole("button", { name: "New tab" }));
    fireEvent.click(within(await screen.findByRole("menu", { name: "New tab" })).getAllByRole("menuitem")[0]!);
    await waitFor(() => expect(side(store).tabs).toHaveLength(3));
    // On screen, in Other's run — ahead of Lead's, since Other's pane is read first.
    const fresh = side(store).itemId!;
    expect(side(store).tabs).toEqual([fresh, "i-br", "i-kid"]);
    expect(tabOwner(side(store), fresh)).toBe("i-other");
    expect(store.getState().items.find((i) => i.id === fresh)?.kind).toBe("browser");
  });

  it("with the keyboard in the panel, a new tab goes after the one showing, as a browser's does", async () => {
    const { store } = await mount();
    fireEvent.click(screen.getByRole("button", { name: "New tab" }));
    fireEvent.click(within(await screen.findByRole("menu", { name: "New tab" })).getAllByRole("menuitem")[0]!);
    await waitFor(() => expect(side(store).tabs).toHaveLength(3));
    const fresh = side(store).itemId!;
    expect(side(store).tabs).toEqual(["i-br", fresh, "i-kid"]);
  });

  it("fills the host with this pane on New tab in full view", async () => {
    const { store } = await mount();
    fireEvent.click(screen.getByRole("button", { name: "New tab" }));
    fireEvent.click(within(await screen.findByRole("menu", { name: "New tab" })).getByRole("menuitem", { name: /^New tab in full view/ }));
    await waitFor(() => expect(store.getState().view!.zoomedLeafId).toBe(side(store).id));
  });
});

describe("a strip with more tabs than room", () => {
  /** jsdom lays nothing out, so the strip's metrics are stated: the four numbers the dissolve reads. */
  const overflowing = (el: HTMLElement, scrollWidth: number, clientWidth: number) => {
    Object.defineProperty(el, "scrollWidth", { configurable: true, value: scrollWidth });
    Object.defineProperty(el, "clientWidth", { configurable: true, value: clientWidth });
  };
  const ends = (el: HTMLElement) => (el.dataset.dissolveX ?? "").split(" ").filter(Boolean);

  it("dissolves at the end that has more of it, and only there", async () => {
    // THE MUTANT: the strip as it was, a scroller nobody dissolves — a hard cut through a title.
    await mount();
    const tabs = screen.getByRole("tablist", { name: "Tabs" });
    act(() => { overflowing(tabs, 900, 300); tabs.dispatchEvent(new Event("scroll")); });
    expect(ends(tabs)).toEqual(["end"]);
    act(() => { tabs.scrollLeft = 300; tabs.dispatchEvent(new Event("scroll")); });
    expect(ends(tabs)).toEqual(["start", "end"]);
    act(() => { tabs.scrollLeft = 600; tabs.dispatchEvent(new Event("scroll")); });
    expect(ends(tabs)).toEqual(["start"]);
    // The + is beside the scroller, never in it, so the mask cannot reach it.
    expect(tabs.contains(screen.getByRole("button", { name: "New tab" }))).toBe(false);
  });

  it("turns a mouse wheel sideways, and leaves a trackpad's own swipe and a strip with no room alone", async () => {
    // THE MUTANT: no wheel handler. A wheel only says "down", which a sideways scroller ignores, so a
    // strip past its room could be reached by trackpad alone.
    await mount();
    const tabs = screen.getByRole("tablist", { name: "Tabs" });
    overflowing(tabs, 900, 300);
    const wheel = (init: WheelEventInit) => { const e = new WheelEvent("wheel", { cancelable: true, ...init }); tabs.dispatchEvent(e); return e; };
    expect(wheel({ deltaY: 120 }).defaultPrevented).toBe(true);
    expect(tabs.scrollLeft).toBe(120);
    expect(wheel({ deltaX: 30, deltaY: 4 }).defaultPrevented).toBe(false);
    expect(tabs.scrollLeft).toBe(120);
    tabs.scrollLeft = 600;
    expect(wheel({ deltaY: 120 }).defaultPrevented).toBe(false);
  });

  it("dissolves nowhere while every tab fits", async () => {
    await mount();
    const tabs = screen.getByRole("tablist", { name: "Tabs" });
    act(() => { overflowing(tabs, 300, 300); tabs.dispatchEvent(new Event("scroll")); });
    expect(ends(tabs)).toEqual([]);
  });

  /** The tab after the browser, "Agent: apply", stands 420px into the strip and is 160 wide; the rest
   *  stand at its start. jsdom lays nothing out, so the offsets the in-view check reads are stated. */
  const placeKid = () => {
    const kid = (el: HTMLElement) => el.classList.contains("pane-tab") && !!el.textContent?.includes("Agent: apply");
    vi.spyOn(HTMLElement.prototype, "offsetLeft", "get").mockImplementation(function (this: HTMLElement) { return kid(this) ? 420 : 0; });
    vi.spyOn(HTMLElement.prototype, "offsetWidth", "get").mockImplementation(function (this: HTMLElement) { return kid(this) ? 160 : 0; });
  };

  it("brings the tab showing clear of the dissolve when another is chosen", async () => {
    // THE MUTANT: leave the strip where it was. A tab chosen from the sidebar — or opened by an agent
    // past the end — would be the selected one, half under the fade or off the edge altogether.
    const { store, rerender } = await mount();
    const tabs = screen.getByRole("tablist", { name: "Tabs" });
    tabs.style.setProperty("--fade-w", "28px");
    overflowing(tabs, 900, 300);
    placeKid();
    await store.getState().openItem("i-kid", side(store).id);
    rerender();
    // Its right edge lands where the dissolve starts, not under it: 420 + 160 - (300 - 28).
    expect(tabs.scrollLeft).toBe(308);
  });

  it("keeps the tab showing in view as the strip starts to run over, and once a resize settles", async () => {
    /* The owner's sheets (12-25): narrowed past the minimum, the strip ran over with the shown tab off
       its end, because only a change of tab brought it back. THE MUTANTS: no check when the strip starts
       to run over; none after a resize; one on every frame of a resize rather than once it settles. */
    const observers: { run: () => void; targets: Element[] }[] = [];
    vi.stubGlobal("ResizeObserver", class {
      targets: Element[] = [];
      constructor(cb: () => void) { observers.push({ run: cb, targets: this.targets }); }
      observe(el: Element) { this.targets.push(el); }
      unobserve() {}
      disconnect() {}
    });
    const { store, rerender } = await mount();
    const tabs = screen.getByRole("tablist", { name: "Tabs" });
    tabs.style.setProperty("--fade-w", "28px");
    overflowing(tabs, 300, 300);
    placeKid();
    await store.getState().openItem("i-kid", side(store).id);
    rerender();
    expect(tabs.scrollLeft).toBe(0);
    const resize = () => act(() => { for (const o of observers) if (o.targets.includes(tabs)) o.run(); });
    overflowing(tabs, 900, 300);
    resize();
    expect(tabs.scrollLeft).toBe(308);
    // Scrolled off by hand, then resized: left alone through the resize, brought back once it settles.
    tabs.scrollLeft = 0;
    resize();
    resize();
    expect(tabs.scrollLeft).toBe(0);
    await act(() => new Promise((r) => setTimeout(r, SETTLE_MS + 20)));
    expect(tabs.scrollLeft).toBe(308);
  });

  it("stays where it was scrolled by hand when a tab opens or closes behind the one showing", async () => {
    // An observer reports each box once when it starts watching it. THE MUTANT: a new observer for each
    // new list of tabs, whose first report reads as a resize and pulls the strip back to the tab showing.
    vi.stubGlobal("ResizeObserver", class {
      constructor(private cb: () => void) {}
      observe(el: Element) { if (el.classList.contains("pane-tabs")) queueMicrotask(() => act(() => this.cb())); }
      unobserve() {}
      disconnect() {}
    });
    const settle = () => act(() => new Promise((r) => setTimeout(r, SETTLE_MS + 20)));
    // Running over from the start, so the tab that opens is not what begins it.
    vi.spyOn(Element.prototype, "scrollWidth", "get").mockReturnValue(900);
    vi.spyOn(Element.prototype, "clientWidth", "get").mockReturnValue(300);
    const { store, rerender } = await mount();
    const tabs = screen.getByRole("tablist", { name: "Tabs" });
    tabs.style.setProperty("--fade-w", "28px");
    placeKid();
    await store.getState().openItem("i-kid", side(store).id);
    rerender();
    await settle();
    expect(tabs.scrollLeft).toBe(308);
    tabs.scrollLeft = 0;
    await store.getState().openPageTab("br", "https://example.com/pay", { background: true, focus: false });
    rerender();
    expect(strip().getAllByRole("tab")).toHaveLength(3);
    await settle();
    expect(tabs.scrollLeft).toBe(0);
  });
});

describe("every tab's glyph", () => {
  it("is drawn at one size, whatever kind of thing the tab is", async () => {
    /* The owner's report: the documents and device tabs wore smaller marks than the session's. Every
       kind a side pane holds is a tab here, so a size picked per kind — or a glyph drawn by something
       other than the one size the strip asks for — fails by name. */
    const kinds = [
      item("i-term", "s1", { kind: "terminal", refId: "t1", title: "Terminal" }),
      item("i-docs", "s1", { kind: "documents", refId: "d1", title: "Documents · realm" }),
      item("i-sim", "s1", { kind: "simulator", refId: "m1", title: "iPhone 17 Pro" }),
      item("i-mac", "s1", { kind: "machine", refId: "v1", title: "Ubuntu" }),
      item("i-agents", "s1", { kind: "agents", refId: "lead", title: "Agents" }),
    ];
    const { store, rerender } = await mount([...ITEMS, ...kinds]);
    for (const k of kinds) await store.getState().openInSidePane("lead", k.id);
    // The browser in front again: only the tab showing mounts its pane, and this test is about the strip.
    await store.getState().openItem("i-br", side(store).id);
    rerender();
    const glyphs = strip().getAllByRole("tab").map((t) => {
      const g = t.firstElementChild as HTMLElement;
      // A terminal's glyph is its program's mark (ProgramMark): a square of the one size that holds
      // the shell's glyph and an agent's tile stacked, sized inline rather than by attribute.
      const kind = g.classList.contains("program-mark") ? "program-mark" : g.tagName.toLowerCase();
      const px = (attr: string | null, css: string) => attr ?? (css.endsWith("px") ? css.slice(0, -2) : null);
      return `${t.textContent}: ${kind} ${px(g.getAttribute("width"), g.style.width)}×${px(g.getAttribute("height"), g.style.height)}`;
    });
    expect(glyphs).toHaveLength(2 + kinds.length);
    // The glyph is the label's first child, which is what the stylesheet's `> svg` holds to its width.
    for (const line of glyphs) expect(line, line).toMatch(/: (svg|program-mark) 14×14$/);
  });
});

describe("what a side pane keeps mounted", () => {
  it("every browser tab, hidden behind the one showing — a browser with no pane is a page no agent can drive", async () => {
    const { store, rerender } = await mount();
    await store.getState().openItem("i-kid", side(store).id);
    rerender();
    // THE MUTANT: mount only the tab showing. The browser behind the preview loses its pane, main
    // retains it (and evicts the fourth such view), and an agent's next call on it is refused.
    const slots = [...document.querySelectorAll<HTMLElement>(`[data-leaf-id="${side(store).id}"] .pane-slot`)];
    expect(slots).toHaveLength(2);
    expect(slots.filter((s) => s.hidden)).toHaveLength(1);
    expect(slots.find((s) => s.hidden)!.textContent).toContain("Delta careers");
    expect(slots.find((s) => !s.hidden)!.textContent).toContain("Agent: apply");
  });
});

describe("who yields in a side pane's bar", () => {
  it("a session tab's own actions go to the ⋯ menu, so the tabs keep their names", async () => {
    // THE MUTANT: the bar's ordinary budget. A session's six actions take the bar and every tab
    // shrinks to an ellipsis ("Age…", "Jo…") — measured in the live check before this.
    const { store, rerender } = await mount();
    await store.getState().openItem("i-kid", side(store).id);
    rerender();
    const bar = document.querySelector<HTMLElement>(`[data-leaf-id="${side(store).id}"] .panel-bar`)!;
    expect(within(bar).queryByRole("button", { name: "Summary and files for Agent: apply" })).toBeNull();
    fireEvent.click(within(bar).getByRole("button", { name: "Pane menu for Agent: apply" }));
    expect(await screen.findByRole("menuitemcheckbox", { name: /Summary and files/ })).toBeInTheDocument();
  });

  it("names the tab's close as a tab's, on ⌘W — a session in a strip is a tab, not a pane to unsplit", async () => {
    const { store, rerender } = await mount();
    await store.getState().openItem("i-kid", side(store).id);
    rerender();
    const bar = document.querySelector<HTMLElement>(`[data-leaf-id="${side(store).id}"] .panel-bar`)!;
    fireEvent.click(within(bar).getByRole("button", { name: "Pane menu for Agent: apply" }));
    const row = await screen.findByRole("menuitem", { name: /^Close tab/ });
    expect(row.querySelector(".menu-kbd")?.textContent).toBe("⌘W");
    expect(screen.queryByRole("menuitem", { name: /Remove from split/ })).toBeNull();
  });
});

describe("an incognito tab", () => {
  // The browser ids the other tests used are already known, as ordinary ones.
  beforeEach(() => { forgetIncognitoForTests(); });

  it("wears the incognito glyph, never its page's icon, and its page's live title, never a saved one", async () => {
    const listeners = new Set<(s: BrowserViewState) => void>();
    setBrowserBridgesForTests(fakeBrowserBridges({
      host: { onState: (cb: (s: BrowserViewState) => void) => { listeners.add(cb); return () => { listeners.delete(cb); }; } },
      server: { get: async (id: string) => ({ id, spaceId: "s1", url: "", title: "Incognito", favicon: "", incognito: id === "br", createdAt: 0, updatedAt: 0 }) },
    }));
    // A row that somehow held an icon still draws the glyph: the mutant is the favicon on this tab.
    const icon = "data:image/x-icon;base64,AAABAAEAEBAAAAEAIABoBAAAFgAAACgAAAAQ";
    const { store } = await mount(ITEMS.map((it) => (it.id === "i-br" ? { ...it, title: "Incognito", favicon: icon } : it)));
    const tab = await waitFor(() => strip().getByRole("tab", { name: "Incognito" }));
    await waitFor(() => expect(drawnGlyph(tab)).toEqual(glyphOf("incognito")));
    expect(tab.querySelector("img")).toBeNull();
    expect(tab).toHaveAttribute("title", "Incognito tab · Incognito");

    act(() => {
      for (const cb of listeners) cb({ id: "br", url: "https://mail.example/", title: "Inbox (3)", loading: false, canGoBack: false, canGoForward: false, device: null, favicon: icon, error: null, ready: true, audible: false, muted: false });
    });
    const live = strip().getByRole("tab", { name: "Inbox (3)" });
    expect(live).toHaveAttribute("title", "Incognito tab · Inbox (3)");
    expect(live.querySelector("img")).toBeNull();
    // The live title is drawn, not kept: the item is still called what the server named it.
    expect(store.getState().items.find((i) => i.id === "i-br")?.title).toBe("Incognito");
    // The session's tab beside it is untouched.
    expect(strip().getByRole("tab", { name: "Agent: apply" })).not.toHaveAttribute("title");
  });
});

describe("the Sub-agents tab's bar", () => {
  /** The bar as the host draws it when the panel's pane can be focused, which `mount`'s host never offers. */
  async function showAgents() {
    const agents = item("i-agents", "s1", { kind: "agents", refId: "lead", title: "Agents" });
    const m = await mount([...ITEMS, agents]);
    const tabs = [agents, ...ITEMS.filter((i) => i.id === "i-br")];
    const view = render(
      <StoreContext.Provider value={m.store}>
        <PanelBar item={agents} leafId={side(m.store).id} tabs={tabs} onClose={() => {}} onZoom={() => {}} onUnzoom={() => {}} />
      </StoreContext.Provider>,
    );
    return within(view.container);
  }

  it("has no Close side panel: the window's panel button already hides it, and an X reads as closing the tab", async () => {
    // THE MUTANT: put the X back (a second toggleSidePanes button in the Sub-agents branch).
    const bar = await showAgents();
    expect(bar.queryByRole("button", { name: "Close side panel" })).toBeNull();
    expect(bar.getByRole("button", { name: "Focus Agents" })).toBeInTheDocument();
    expect(bar.queryByRole("button", { name: /^Pane menu/ })).toBeNull();
  });

  it("opens the bar's menu from a right-click", async () => {
    const bar = await showAgents();
    fireEvent.contextMenu(bar.getByRole("button", { name: "Focus Agents" }));
    expect(await screen.findByRole("menu", { name: "Actions for Agents" })).toBeInTheDocument();
  });
});
