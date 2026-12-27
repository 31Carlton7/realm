import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { cleanup, render, screen, fireEvent, waitFor, within, act } from "@testing-library/react";
import { PANE_DIVIDER, PANE_MIN, allItems, sessionEvent, type Item, type Layout } from "@realm/contracts";
import { PaneHost, zoneAt, type PaneHostProps } from "./PaneHost";
import { PanelBar } from "./PanelBar";
import { Main } from "../App";
import { StoreContext, createAppStore } from "../state/store";
import { fakeApi, item, session } from "../state/store.test-fakes";
import { setBrowserBridgesForTests } from "../panes/browser/browser-client";
import { fakeBrowserBridges } from "../panes/browser/browser-bridges.test-fakes";
import { reduceAll } from "../panes/session/transcript-model";
import { exited } from "./popover-exit.test-fakes";
import { drawnGlyph, glyphOf } from "./icon-glyph.test-fakes";

// Item "A" below is a browser item, and BrowserPane (registered since Plan 11 W1) needs its bridges
// and a ResizeObserver on mount. These tests are about the HOST — inert fakes are enough.
beforeEach(() => {
  vi.stubGlobal("ResizeObserver", class { observe() {} disconnect() {} unobserve() {} });
  setBrowserBridgesForTests(fakeBrowserBridges());
});
// Unmount before the fakes go: after-hooks run in reverse, so the setup file's own `cleanup` comes
// after this one, and a browser pane's effect still waiting to run would run then, against no bridges.
afterEach(() => { cleanup(); setBrowserBridgesForTests(null); vi.unstubAllGlobals(); });

const items: Item[] = [
  item("A", "s1", { kind: "browser", title: "Tab A", refId: "A" }),
  item("B", "s1", { kind: "artifact", title: "Tab B", refId: "B" }),
];

const split2: Layout = { type: "split", id: "root", dir: "row", sizes: [50, 50], children: [
  { type: "leaf", id: "L1", itemId: "A" },
  { type: "leaf", id: "L2", itemId: "B" },
] };

function renderHost(over: Partial<PaneHostProps> = {}) {
  const props: PaneHostProps = {
    layout: split2, items, focusedLeafId: "L1",
    onFocus: vi.fn(), onClose: vi.fn(), onSplit: vi.fn(), onDropItem: vi.fn(), onEqualize: vi.fn(),
    onCloseEmpty: vi.fn(),
    onNewSessionHere: vi.fn(),
    ...over,
  };
  // PanelBar reads the store (rename/delete, per-kind meta), so every host render needs a provider.
  const api = fakeApi({ items: { s1: [...items] } });
  const store = createAppStore(api);
  return { ...render(<StoreContext.Provider value={store}><PaneHost {...props} /></StoreContext.Provider>), props, api, store };
}

const REALM_TYPE = "application/x-realm-item";
const NEW_SESSION_TYPE = "application/x-realm-new-session";
/** DataTransfer stub — jsdom's DataTransfer isn't constructable, so tests build the plain object the
 *  handlers actually touch: `types` (for the custom-type filter) and `getData` (keyed, so a handler
 *  reading the wrong key gets an obviously-wrong sentinel instead of silently working). */
function dt(itemId: string, types: string[] = [REALM_TYPE]) {
  return {
    types,
    getData: (key: string) => (key === REALM_TYPE ? itemId : `wrong-key:${key}`),
    setData: () => {},
    effectAllowed: "",
    dropEffect: "",
  };
}

function newSessionDt() {
  return {
    types: [NEW_SESSION_TYPE],
    getData: (key: string) => (key === NEW_SESSION_TYPE ? "new-session" : ""),
    setData: () => {}, effectAllowed: "copy", dropEffect: "copy",
  };
}

/** jsdom's layout engine always reports zero-size rects; stub it so zoneAt has real numbers to chew on. */
function stubRect(el: Element, rect: { width: number; height: number; left?: number; top?: number }) {
  const left = rect.left ?? 0, top = rect.top ?? 0;
  vi.spyOn(el, "getBoundingClientRect").mockReturnValue({
    width: rect.width, height: rect.height, left, top,
    right: left + rect.width, bottom: top + rect.height,
    x: left, y: top, toJSON: () => {},
  } as DOMRect);
}

/** This jsdom build has no DragEvent constructor, so fireEvent.dragOver(el, {dataTransfer, clientX, ...})
 *  silently drops clientX/clientY (they fall back to a plain Event, which ignores unknown init keys — only
 *  `dataTransfer`/`clipboardData` get special-cased by testing-library). Build the event by hand instead:
 *  a plain bubbling Event with dataTransfer/clientX/clientY assigned as real own properties, which both
 *  native listeners and React's synthetic event layer read directly off the underlying event. */
function fireDrag(target: Element | Window, type: string, dataTransfer: unknown, coords: { clientX?: number; clientY?: number } = {}) {
  const e = new Event(type, { bubbles: true, cancelable: true });
  Object.defineProperty(e, "dataTransfer", { value: dataTransfer, configurable: true });
  Object.defineProperty(e, "clientX", { value: coords.clientX ?? 0, configurable: true });
  Object.defineProperty(e, "clientY", { value: coords.clientY ?? 0, configurable: true });
  fireEvent(target, e);
  return e;
}

const panel = (leafId: string) => {
  const el = document.querySelector<HTMLElement>(`.panel[data-leaf-id="${leafId}"]`);
  if (!el) throw new Error(`no panel for leaf ${leafId}`);
  return el;
};

describe("PaneHost", () => {
  it("renders a .panel per leaf whose PanelBar shows the item's title", () => {
    renderHost();
    expect(document.querySelectorAll(".panel")).toHaveLength(2);
    expect(within(panel("L1")).getByText("Tab A")).toHaveClass("panel-title");
    expect(within(panel("L2")).getByText("Tab B")).toHaveClass("panel-title");
    expect(panel("L1").querySelector(".panel-bar")).toBeInTheDocument();
  });

  /* An empty leaf gets the placeholder and a bar of its own — a title-less strip whose only control
     is the ×. It used to have no bar at all, which left ⌘W as the one way to be rid of the pane
     and nothing on screen to say so. It is NOT a full PanelBar: there is no item to name, rename,
     split from or navigate. */
  it("renders the placeholder and a close-only bar for an empty leaf", () => {
    renderHost({ layout: { type: "leaf", id: "L", itemId: null }, items: [], focusedLeafId: "L" });
    expect(screen.getByRole("button", { name: "New session" })).toBeInTheDocument();
    expect(screen.getByRole("heading", { name: "Nothing open in this pane" })).toBeInTheDocument();
    expect(screen.getByText("Start a session here, or drag one in from the sidebar.")).toBeInTheDocument();
    const bar = document.querySelector(".panel-bar");
    expect(bar).toHaveClass("panel-bar-empty");
    // The ×, not the trash: closing an empty pane deletes nothing.
    expect(drawnGlyph(within(bar as HTMLElement).getByRole("button", { name: "Close this empty pane" }))).toEqual(glyphOf("close"));
    // Nothing an empty pane cannot answer for: no title, no split, no pane menu.
    expect(bar!.querySelector(".panel-title")).toBeNull();
    expect(within(bar as HTMLElement).queryByRole("button", { name: /Split/ })).toBeNull();
    expect(within(bar as HTMLElement).queryByRole("button", { name: /Pane menu/ })).toBeNull();
  });

  // archive-pane-live.mjs decides a pane is empty by a selector of its own, which jsdom never runs.
  it("draws the empty state the archive live check looks for", () => {
    const script = readFileSync(join(__dirname, "../../../../scripts/archive-pane-live.mjs"), "utf8");
    const selector = script.match(/empty: !!p\.querySelector\('([^']+)'\)/)?.[1];
    expect(selector).toBeDefined();
    renderHost({ layout: { type: "leaf", id: "L", itemId: null }, items: [], focusedLeafId: "L" });
    expect(panel("L").querySelector(selector!)).not.toBeNull();
  });

  it("an empty pane with no way to make a session offers none and says to drag one in", () => {
    renderHost({ layout: { type: "leaf", id: "L", itemId: null }, items: [], focusedLeafId: "L", onNewSessionHere: undefined });
    expect(screen.getByRole("heading", { name: "Nothing open in this pane" })).toBeInTheDocument();
    expect(screen.getByText("Drag a session in from the sidebar.")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "New session" })).toBeNull();
  });

  it("an empty pane's New session is made in THAT pane, by leaf — not the focused one", () => {
    // THE MUTANT: a button that makes the session wherever the focus is.
    const withEmpty: Layout = { type: "split", id: "root", dir: "row", sizes: [50, 50], children: [
      { type: "leaf", id: "L1", itemId: "A" },
      { type: "leaf", id: "L9", itemId: null },
    ] };
    const { props } = renderHost({ layout: withEmpty, focusedLeafId: "L1" });
    fireEvent.click(screen.getByRole("button", { name: "New session" }));
    expect(props.onNewSessionHere).toHaveBeenCalledWith("L9");
  });

  it("the × drops THIS leaf, by id", () => {
    const withEmpty: Layout = { type: "split", id: "root", dir: "row", sizes: [50, 50], children: [
      { type: "leaf", id: "L1", itemId: "A" },
      { type: "leaf", id: "L9", itemId: null },
    ] };
    const { props } = renderHost({ layout: withEmpty, focusedLeafId: "L1" });
    fireEvent.click(screen.getByRole("button", { name: "Close this empty pane" }));
    expect(props.onCloseEmpty).toHaveBeenCalledWith("L9");
    // And it is not the item-keyed close: an empty pane has no item to pass to it.
    expect(props.onClose).not.toHaveBeenCalled();
  });

  it("marks empty leaves with data-empty so a focused empty leaf (which has no header to accent-underline) still gets a visual focus mark (W5 carry-item)", () => {
    const withEmpty: Layout = { type: "split", id: "root", dir: "row", sizes: [50, 50], children: [
      { type: "leaf", id: "L1", itemId: "A" },
      { type: "leaf", id: "L2", itemId: null },
    ] };
    renderHost({ layout: withEmpty, focusedLeafId: "L2" });
    // The CSS contract: .panel[data-focused][data-empty] draws the accent top rule.
    expect(panel("L2")).toHaveAttribute("data-empty");
    expect(panel("L2")).toHaveAttribute("data-focused");
    expect(panel("L1")).not.toHaveAttribute("data-empty");
  });

  it("marks only the focused leaf with data-focused; pointer-down on another panel calls onFocus(leafId)", () => {
    const { props } = renderHost({ focusedLeafId: "L1" });
    expect(panel("L1")).toHaveAttribute("data-focused");
    expect(panel("L2")).not.toHaveAttribute("data-focused");
    fireEvent.pointerDown(within(panel("L2")).getByText("Tab B"));
    expect(props.onFocus).toHaveBeenCalledWith("L2");
    expect(props.onFocus).not.toHaveBeenCalledWith("L1");
  });

  it("close button calls onClose(itemId); the bar carries only ⋯ + close (no split icon button)", () => {
    const { props } = renderHost();
    fireEvent.click(within(panel("L2")).getByRole("button", { name: "Close Tab B" }));
    expect(props.onClose).toHaveBeenCalledExactlyOnceWith("B");
    expect(within(panel("L2")).queryByRole("button", { name: "Split right" })).toBeNull();
    expect(panel("L2").querySelectorAll(".panel-actions .icon-btn")).toHaveLength(2); // ⋯ menu + ×
  });

  /**
   * A pane whose ONLY closing control lifts it out of the layout leaves its row behind in the
   * space, which is what a page, terminal, browser or documents pane must not do — you closed it
   * because you were done with it. Those bars end in the trash instead of the ×; a session or a
   * diff, whose object outlives every pane that shows it, still ends in the ×.
   */
  describe("closing by delete", () => {
    const kinds = [
      ["settings-page", "Settings"], ["library-page", "Library"], ["connections-page", "Connections"],
      ["code-review-page", "Code review"], ["schedules-page", "Scheduled tasks"],
      ["profile-page", "Profile"], ["space-page", "Overview"], ["terminal", "Shell"], ["documents", "Files"],
      ["browser", "Tab"],
    ] as const;

    /** The BAR alone — a terminal or documents body would go looking for a live RPC socket, and
     *  none of these assertions is about what the pane renders under it. */
    function renderBar(kind: Item["kind"], title: string, over: Partial<Parameters<typeof PanelBar>[0]> = {}) {
      const only = item("P", "s1", { kind, title, refId: "P" });
      const api = fakeApi({ items: { s1: [only] } });
      const store = createAppStore(api);
      const props = { item: only, leafId: "L1", onSplit: vi.fn(), onClose: vi.fn(), onZoom: vi.fn(), onUnzoom: vi.fn(), ...over };
      const r = render(<StoreContext.Provider value={store}><PanelBar {...props} /></StoreContext.Provider>);
      return { ...r, api, store, props };
    }

    it.each(kinds)("a %s pane's bar ends in a trash, never an ×", (kind, title) => {
      renderBar(kind, title);
      expect(screen.getByRole("button", { name: `Delete ${title}` })).toBeInTheDocument();
      expect(screen.queryByRole("button", { name: `Close ${title}` })).toBeNull();
    });

    it("a session pane has no close at all — none in its bar, none in its menu — and keeps Delete in the menu", async () => {
      // THE MUTANT: the × back on a session's bar, or Close back in its menu — the control the owner
      // asked to be rid of (10-05). A session is left from the sidebar, the way it was reached.
      const { unmount } = renderBar("session", "Chat");
      expect(screen.queryByRole("button", { name: "Close Chat" })).toBeNull();
      expect(screen.queryByRole("button", { name: "Delete Chat" })).toBeNull();
      fireEvent.click(screen.getByRole("button", { name: "Pane menu for Chat" }));
      const rows = screen.getAllByRole("menuitem").map((r) => r.querySelector(".menu-label")?.textContent);
      expect(rows.filter((r) => /Close|split/i.test(r ?? "") && r !== "Split right" && r !== "Split down")).toEqual([]);
      expect(rows).toContain("Delete");
      await exited();
      unmount();
    });

    it("a session sharing the window is taken out of the split from its menu, on ⌘W", async () => {
      const onUnsplit = vi.fn();
      const { unmount } = renderBar("session", "Chat", { onUnsplit, onSplit: undefined });
      fireEvent.click(screen.getByRole("button", { name: "Pane menu for Chat" }));
      const row = screen.getByRole("menuitem", { name: /Remove from split/ });
      expect(row.querySelector(".menu-kbd")?.textContent).toBe("⌘W");
      fireEvent.click(row);
      expect(onUnsplit).toHaveBeenCalledOnce();
      await exited();
      unmount();
    });

    it.each([true, false])("draws Remove from split as the × and Delete as the trash, in one menu (confirm %s)", async (confirmDelete) => {
      const { store, unmount } = renderBar("session", "Chat", { onUnsplit: vi.fn(), onSplit: undefined });
      act(() => store.setState({ confirmDelete }));
      fireEvent.click(screen.getByRole("button", { name: "Pane menu for Chat" }));
      // THE MUTANT: any of these rows drawn with the other's glyph, which made the two look alike.
      expect(drawnGlyph(screen.getByRole("menuitem", { name: /Remove from split/ }))).toEqual(glyphOf("close"));
      const remove = screen.getByRole("menuitem", { name: /^Delete/ });
      expect(drawnGlyph(remove)).toEqual(glyphOf("trash"));
      if (confirmDelete) {
        fireEvent.click(remove);
        expect(drawnGlyph(await screen.findByRole("menuitem", { name: /Really delete/ }))).toEqual(glyphOf("trash"));
      }
      await exited();
      unmount();
    });

    it("a page deletes on ONE click: there is no row behind it for a confirm to protect", async () => {
      const { api } = renderBar("settings-page", "Settings");
      fireEvent.click(screen.getByRole("button", { name: "Delete Settings" }));
      await waitFor(() => expect(api.calls).toContain("deleteItem:P"));
    });

    it("the ⋯ menu keeps the layout-only close, names it, and no longer repeats Delete", async () => {
      const { props, unmount } = renderBar("library-page", "Library");
      fireEvent.click(screen.getByRole("button", { name: "Pane menu for Library" }));
      expect(screen.queryByRole("menuitem", { name: "Delete" })).toBeNull();
      fireEvent.click(screen.getByRole("menuitem", { name: /Close pane \(keep in space\)/ }));
      expect(props.onClose).toHaveBeenCalledOnce();
      await exited();
      unmount();
    });
  });

  /** W2.3 (Plan 11): NOTHING may ever open "over" a browser pane from its own header — the native
   *  view paints over any dropdown. The ⋯ menu is gone for browser panes; its actions are inline. */
  it("browser pane header has NO dropdown: no ⋯, no aria-haspopup — inline split buttons instead", () => {
    const { props } = renderHost({ layout: { type: "leaf", id: "L1", itemId: "A" } });
    expect(within(panel("L1")).queryByRole("button", { name: "Pane menu for Tab A" })).toBeNull();
    expect(panel("L1").querySelector(".panel-bar [aria-haspopup]")).toBeNull();
    fireEvent.click(within(panel("L1")).getByRole("button", { name: "Split Tab A right" }));
    expect(props.onSplit).toHaveBeenCalledExactlyOnceWith("L1", "row");
    fireEvent.click(within(panel("L1")).getByRole("button", { name: "Split Tab A down" }));
    expect(props.onSplit).toHaveBeenLastCalledWith("L1", "col");
  });

  it("keeps its split buttons at any number of panes, unavailable with the reason once there is no room", () => {
    // THE MUTANTS: the old cap (no buttons at two), or a button that asks for a pane the room refuses.
    const why = "No room for another pane beside it: each needs to be 280 points wide. Widen the window or take a pane out of the split.";
    const { props } = renderHost({ splitRefusal: (_leaf, dir) => (dir === "row" ? why : null) });
    const right = within(panel("L1")).getByRole("button", { name: "Split Tab A right" });
    expect(right).toBeDisabled();
    expect(right).toHaveAttribute("title", why);
    const down = within(panel("L1")).getByRole("button", { name: "Split Tab A down" });
    expect(down).toBeEnabled();
    fireEvent.click(down);
    expect(props.onSplit).toHaveBeenCalledExactlyOnceWith("L1", "col");
    // The non-browser pane keeps its ⋯ menu — the rework is scoped to browser panes.
    expect(within(panel("L2")).getByRole("button", { name: "Pane menu for Tab B" })).toBeInTheDocument();
  });

  /* The focus glyph came OFF every other pane bar — the ⋯ row one click away said the same thing in
     words, with its shortcut printed beside it. The browser bar has no ⋯ to say it, so the glyph
     stays there and only there. THE mutant: drop it here too, and the one pane kind that cannot open
     a menu loses every route to focus except a shortcut nothing on screen mentions. */
  it("browser pane KEEPS the inline focus toggle — it is the one bar with no ⋯ row to replace it", () => {
    const onZoom = vi.fn();
    renderHost({ onZoom });
    fireEvent.click(within(panel("L1")).getByRole("button", { name: "Focus Tab A" }));
    expect(onZoom).toHaveBeenCalledExactlyOnceWith("L1");
    // ...and the pane that DOES have a menu carries no such button in its bar.
    expect(within(panel("L2")).queryByRole("button", { name: "Focus Tab B" })).toBeNull();
  });

  it("browser pane delete is two-step INLINE (U-H2), deleting through the store on the confirm", async () => {
    const { api } = renderHost();
    fireEvent.click(within(panel("L1")).getByRole("button", { name: "Delete Tab A" }));
    expect(api.calls).not.toContain("deleteItem:A"); // armed, not deleted
    const confirm = within(panel("L1")).getByRole("button", { name: "Really delete Tab A?" });
    fireEvent.click(confirm);
    await waitFor(() => expect(api.calls).toContain("deleteItem:A"));
  });

  it("the inline delete confirm disarms on blur instead of staying armed forever", () => {
    renderHost();
    fireEvent.click(within(panel("L1")).getByRole("button", { name: "Delete Tab A" }));
    fireEvent.blur(within(panel("L1")).getByRole("button", { name: "Really delete Tab A?" }));
    expect(within(panel("L1")).queryByRole("button", { name: "Really delete Tab A?" })).toBeNull();
    expect(within(panel("L1")).getByRole("button", { name: "Delete Tab A" })).toBeInTheDocument();
  });

  it("⋯ menu closes when the ⋯ button is pressed a second time", async () => {
    // Menu's outside-pointerdown handler fires on the trigger too (it lives outside the portal), so
    // without both halves of the fix — Menu ignoring its anchor, and the trigger toggling — the second
    // press closes and instantly reopens: flicker, and no way to dismiss from the control you opened.
    const { unmount } = renderHost();
    const dots = within(panel("L2")).getByRole("button", { name: "Pane menu for Tab B" });
    fireEvent.pointerDown(dots); fireEvent.click(dots);
    expect(screen.getByRole("menu")).toBeInTheDocument();
    await act(async () => { await new Promise((r) => setTimeout(r, 0)); }); // arm the outside-pointerdown listener
    fireEvent.pointerDown(dots); fireEvent.click(dots);
    expect(screen.queryByRole("menu")).toBeNull();
    expect(dots).toHaveAttribute("aria-expanded", "false");
    unmount();
  });

  it("⋯ menu Delete is two-step and deletes through the store on confirm", async () => {
    const { api, unmount } = renderHost({ layout: { type: "leaf", id: "L1", itemId: "B" } });
    fireEvent.click(within(panel("L1")).getByRole("button", { name: "Pane menu for Tab B" }));
    fireEvent.click(screen.getByRole("menuitem", { name: "Delete" }));
    expect(api.calls).not.toContain("deleteItem:B"); // armed, not deleted
    expect(screen.getByRole("menu")).toBeInTheDocument(); // menu stayed open for the confirm
    fireEvent.click(screen.getByRole("menuitem", { name: "Really delete?" }));
    await waitFor(() => expect(api.calls).toContain("deleteItem:B"));
    unmount();
  });

  it("title is click-to-rename inline for any item kind: Enter commits via updateItem, Escape cancels", async () => {
    const { store, unmount } = renderHost({ layout: { type: "leaf", id: "L1", itemId: "A" } });
    await store.getState().boot(); // items must be loaded for updateItem to merge
    fireEvent.click(within(panel("L1")).getByRole("button", { name: "Rename Tab A" }));
    const input = screen.getByRole("textbox", { name: "Rename Tab A" });
    fireEvent.change(input, { target: { value: "Renamed A" } });
    fireEvent.keyDown(input, { key: "Enter" });
    await waitFor(() => expect(store.getState().items.find((i) => i.id === "A")?.title).toBe("Renamed A"));
    // Escape cancels: no store write, title button returns.
    fireEvent.click(within(panel("L1")).getByRole("button", { name: /Rename/ }));
    const input2 = screen.getByRole("textbox", { name: /Rename/ });
    fireEvent.change(input2, { target: { value: "never" } });
    fireEvent.keyDown(input2, { key: "Escape" });
    expect(store.getState().items.find((i) => i.id === "A")?.title).toBe("Renamed A");
    expect(screen.queryByRole("textbox", { name: /Rename/ })).toBeNull();
    unmount();
  });

  it("a session item's PanelBar renders the paneMeta content (the status dot)", () => {
    const sessionItem = item("S", "s1", { kind: "session", title: "Agent", refId: "se1" });
    const api = fakeApi({ sessions: [session("se1", "s1", { model: "fake-xl", status: "running" })], items: { s1: [sessionItem] } });
    const store = createAppStore(api);
    store.setState({
      sessions: { se1: session("se1", "s1", { model: "fake-xl" }) }, sessionStatus: { se1: "running" },
      // The meta carries no text at all now: the model moved to the prompter's chip and the cost to
      // the summary button. What is left is the dot, which is the one thing a header can say at a glance.
      transcripts: { se1: { lastSeq: 1, t: reduceAll([sessionEvent("usage", { costUsd: 0.5, inputTokens: 1, outputTokens: 1, numTurns: 3 })]) } },
    });
    render(
      <StoreContext.Provider value={store}>
        <PaneHost layout={{ type: "leaf", id: "L", itemId: "S" }} items={[sessionItem]} focusedLeafId="L"
          onFocus={() => {}} onClose={() => {}} onSplit={() => {}} />
      </StoreContext.Provider>,
    );
    const meta = document.querySelector<HTMLElement>(".panel-bar .panel-meta");
    expect(meta).not.toBeNull();
    expect(within(meta!).queryByText("$0.50")).toBeNull();
    expect(meta!.querySelector('.status-dot[data-status="running"]')).toBeInTheDocument();
    // …and it is not on the summary button either. That control is a glyph in a four-button strip;
    // the cost lives INSIDE the panel, where a number has room to be labelled.
    expect(document.querySelector(".summary-btn-cost")).toBeNull();
  });

  it("remounts a leaf's pane when openItem swaps its itemId in place, so component-local state (composer draft) does not leak between sessions", () => {
    // The Arc-true nav model's primary gesture is openItem replacing a leaf's itemId in place (not opening
    // a new tab), so the same leaf keeps rendering the same React position across totally different sessions.
    // Two distinct Items (distinct item ids), each backing a different session — exactly what openItem
    // swaps between when it replaces a leaf's itemId in place.
    const itemSe1 = item("S1", "s1", { kind: "session", title: "Agent 1", refId: "se1" });
    const itemSe2 = item("S2", "s1", { kind: "session", title: "Agent 2", refId: "se2" });
    const api = fakeApi({ sessions: [session("se1", "s1"), session("se2", "s1")], items: { s1: [itemSe1, itemSe2] } });
    const store = createAppStore(api);
    store.setState({
      sessions: { se1: session("se1", "s1"), se2: session("se2", "s1") },
      sessionStatus: { se1: "idle", se2: "idle" },
      // No transcripts entries needed: SessionPane falls back to emptyTranscript() when one is missing.
    });
    const layout: Layout = { type: "leaf", id: "L", itemId: "S1" };
    const { rerender } = render(
      <StoreContext.Provider value={store}>
        <PaneHost layout={layout} items={[itemSe1, itemSe2]} focusedLeafId="L" onFocus={() => {}} onClose={() => {}} onSplit={() => {}} />
      </StoreContext.Provider>,
    );
    const box = screen.getByRole("textbox", { name: /message/i });
    fireEvent.change(box, { target: { value: "leftover draft for se1" } });
    expect((box as HTMLTextAreaElement).value).toBe("leftover draft for se1");

    // Same leaf id "L", but itemId now points at itemSe2 — exactly what openItem does in place.
    const layoutAfter: Layout = { type: "leaf", id: "L", itemId: "S2" };
    rerender(
      <StoreContext.Provider value={store}>
        <PaneHost layout={layoutAfter} items={[itemSe1, itemSe2]} focusedLeafId="L" onFocus={() => {}} onClose={() => {}} onSplit={() => {}} />
      </StoreContext.Provider>,
    );
    const box2 = screen.getByRole("textbox", { name: /message/i });
    expect((box2 as HTMLTextAreaElement).value).toBe(""); // fresh component instance, not the se1 instance carrying its draft over
  });
});

/**
 * Which session bars offer the way out of a split — the pane host's half of `closeIntent`: a session
 * that shares the window with something, never one alone, beside an empty box, or under pane focus.
 */
describe("PaneHost's Remove from split", () => {
  const SESSIONS = [
    item("SA", "s1", { kind: "session", refId: "sa", title: "Alpha" }),
    item("SB", "s1", { kind: "session", refId: "sb", title: "Bravo" }),
  ];
  function renderSessions(layout: Layout, over: Partial<PaneHostProps> = {}) {
    const api = fakeApi({ items: { s1: [...SESSIONS] }, sessions: [session("sa", "s1"), session("sb", "s1")] });
    const store = createAppStore(api);
    const onUnsplit = vi.fn();
    const r = render(
      <StoreContext.Provider value={store}>
        <PaneHost layout={layout} items={SESSIONS} focusedLeafId="L1" onFocus={() => {}} onClose={() => {}} onSplit={() => {}}
          onUnsplit={onUnsplit} {...over} />
      </StoreContext.Provider>,
    );
    return { ...r, onUnsplit };
  }
  const menuOf = async (title: string) => {
    fireEvent.click(screen.getByRole("button", { name: `Pane menu for ${title}` }));
    return within(await screen.findByRole("menu", { name: `Actions for ${title}` }));
  };
  const two = (b: string | null): Layout => ({ type: "split", id: "root", dir: "row", sizes: [50, 50], children: [
    { type: "leaf", id: "L1", itemId: "SA" }, { type: "leaf", id: "L2", itemId: b }] });

  it("takes THIS pane's session out, by its leaf", async () => {
    const { onUnsplit, unmount } = renderSessions(two("SB"));
    fireEvent.click((await menuOf("Bravo")).getByRole("menuitem", { name: /Remove from split/ }));
    expect(onUnsplit).toHaveBeenCalledExactlyOnceWith("L2");
    await exited();
    unmount();
  });

  it("is not offered to a session alone, nor beside an empty pane, whose own × is the way out", async () => {
    // THE MUTANT: offer it whenever there are two leaves. Beside an empty box it would take the
    // session out and leave the box, which the store then fills with a session nobody asked for.
    const alone = renderSessions({ type: "leaf", id: "L1", itemId: "SA" });
    expect((await menuOf("Alpha")).queryByRole("menuitem", { name: /Remove from split/ })).toBeNull();
    await exited();
    alone.unmount();
    const beside = renderSessions(two(null));
    expect((await menuOf("Alpha")).queryByRole("menuitem", { name: /Remove from split/ })).toBeNull();
    await exited();
    beside.unmount();
  });

  it("is not offered under pane focus, where the other pane is out of sight", async () => {
    const { unmount } = renderSessions(two("SB"), { zoomedLeafId: "L1", onUnzoom: () => {} });
    const menu = await menuOf("Alpha");
    expect(menu.queryByRole("menuitem", { name: /Remove from split/ })).toBeNull();
    expect(menu.getByRole("menuitem", { name: /Unfocus pane/ })).toBeInTheDocument();
    await exited();
    unmount();
  });
});

describe("PaneHost's side panel", () => {
  const withPanel: Layout = { type: "split", id: "root", dir: "row", sizes: [60, 40], children: [
    { type: "leaf", id: "L1", itemId: "B" },
    { type: "leaf", id: "S1", itemId: "A", tabs: ["A"], owners: { A: "B" } },
  ] };

  it("is a column of its own beside the main panes, the full height, at its share before the host has measured", () => {
    const { container } = renderHost({ layout: withPanel, panelShare: 0.4 });
    const column = container.querySelector(".view-panel") as HTMLElement;
    expect(column.querySelector('[data-leaf-id="S1"]')).not.toBeNull();
    expect(column.style.width).toBe("40%");
    // Beside the main panes, never inside their tree, with its own edge between them.
    expect(container.querySelector(".view-main [data-leaf-id='S1']")).toBeNull();
    expect(container.querySelector(".panehost > .panel-edge")).not.toBeNull();
    expect(column.previousElementSibling).toHaveClass("panel-edge");
  });

  it("draws its measured width, and its edge is a separator with the room as its range", () => {
    const { container } = renderHost({ layout: withPanel, panelPlace: { kind: "beside", width: 640 } });
    expect((container.querySelector(".view-panel") as HTMLElement).style.width).toBe("640px");
    const edge = screen.getByRole("separator", { name: "Side panel width" });
    expect(edge).toHaveAttribute("aria-valuenow", "640");
  });

  it("ends the panes' rim at the panel from the width it is given, not one measured after layout", () => {
    // THE MUTANT: the rim's end measured off the laid-out panes again, after layout, which cost the
    // divider's drag a second layout pass on every move. jsdom lays nothing out, so a measure reads 0.
    const ground = document.body.appendChild(Object.assign(document.createElement("main"), { className: "main" }));
    const store = createAppStore(fakeApi({ items: { s1: [...items] } }));
    const host = (over: Partial<PaneHostProps>) => (
      <StoreContext.Provider value={store}>
        <PaneHost layout={withPanel} items={items} focusedLeafId="L1" onFocus={vi.fn()} onClose={vi.fn()} onSplit={vi.fn()} {...over} />
      </StoreContext.Provider>
    );
    const r = render(host({ panelPlace: { kind: "beside", width: 640 } }), { container: ground });
    expect(ground.style.getPropertyValue("--rim-end")).toBe("640px");
    expect(ground.style.getPropertyValue("--rim-edge")).toBe(`${PANE_DIVIDER}px`);
    expect(ground.dataset.rim).toBe("beside");
    r.rerender(host({ panelPlace: { kind: "beside", width: 0 }, panelShare: 0.4 }));
    expect(ground.style.getPropertyValue("--rim-end")).toBe("40%");
    // Put away the session leaves the panel the host and takes its edge with it. Changed in place: a
    // removal between would let a layout read snap the rim and restart its transition from 0.
    const changes: MutationRecord[] = [];
    const seen = new MutationObserver((records) => changes.push(...records));
    seen.observe(ground, { attributeFilter: ["data-rim"] });
    r.rerender(host({ panelPlace: { kind: "beside", width: 640 }, sessionHidden: true }));
    changes.push(...seen.takeRecords());
    seen.disconnect();
    expect(changes).toHaveLength(1);
    expect(ground.style.getPropertyValue("--rim-end")).toBe("100%");
    expect(ground.style.getPropertyValue("--rim-edge")).toBe("0px");
    expect(ground.dataset.rim).toBe("away");
    // No floating panel, no end of its own: the sheet runs to the window's gap.
    r.rerender(host({ panelPlace: { kind: "aside" } }));
    expect(ground.style.getPropertyValue("--rim-end")).toBe("");
    expect(ground.style.getPropertyValue("--rim-edge")).toBe("");
    expect(ground.dataset.rim).toBeUndefined();
    r.rerender(host({ panelPlace: { kind: "beside", width: 640 } }));
    r.unmount();
    expect(ground.style.getPropertyValue("--rim-end")).toBe("");
    expect(ground.dataset.rim).toBeUndefined();
    ground.remove();
  });

  it("put away, stays mounted and draws nothing of itself, edge included — the main panes take the width", () => {
    // THE MUTANT: unmount the panel to hide it — a browser's view, a terminal's scrollback and an
    // agent's hold on the page would go with it.
    const { container } = renderHost({ layout: withPanel, sidePanesHidden: true });
    const strip = container.querySelector('[data-leaf-id="S1"]')!;
    expect(strip).not.toBeNull();
    expect(strip.closest(".view-panel")).toHaveAttribute("hidden");
    expect(container.querySelector(".panel-edge")).toBeNull();
    expect(container.querySelector('[data-leaf-id="L1"]')!.closest(".view-main")).not.toHaveAttribute("hidden");
  });

  it("stepping aside for room is the same: mounted, not drawn", () => {
    const { container } = renderHost({ layout: withPanel, panelPlace: { kind: "aside" } });
    expect(container.querySelector(".view-panel")).toHaveAttribute("hidden");
    expect(container.querySelector(".panel-edge")).toBeNull();
  });

  it("in full view takes the main panes' place, which unmount", () => {
    const { container } = renderHost({ layout: withPanel, zoomedLeafId: "S1" });
    expect(container.querySelector(".view-main")).toBeNull();
    expect(container.querySelector(".view-panel")).toHaveAttribute("data-full");
    expect(container.querySelector('[data-leaf-id="S1"]')).toHaveAttribute("data-first-leaf");
  });

  it("stays beside a main pane under pane focus — the panel is the window's, not a pane of the split", () => {
    const three: Layout = { type: "split", id: "root", dir: "row", sizes: [50, 50], children: [
      { type: "split", id: "M", dir: "row", sizes: [50, 50], children: [{ type: "leaf", id: "L1", itemId: "B" }, { type: "leaf", id: "L2", itemId: null }] },
      { type: "leaf", id: "S1", itemId: "A", tabs: ["A"], owners: { A: "B" } },
    ] };
    const { container } = renderHost({ layout: three, zoomedLeafId: "L1" });
    expect(container.querySelector('[data-leaf-id="L2"]')).toBeNull();
    expect(container.querySelector(".view-panel")).not.toHaveAttribute("hidden");
  });

  it("a press in its bar leaves the keyboard where it is; a press in the tab itself moves it there", () => {
    // THE MUTANT: focus the panel on any press in it. Choosing a tab would take the keyboard from the
    // prompter being typed in.
    const { props } = renderHost({ layout: withPanel, focusedLeafId: "L1" });
    fireEvent.pointerDown(within(panel("S1")).getByRole("tab", { name: "Tab A" }));
    expect(props.onFocus).not.toHaveBeenCalled();
    fireEvent.pointerDown(panel("S1").querySelector(".panel-body")!);
    expect(props.onFocus).toHaveBeenCalledExactlyOnceWith("S1");
    // A main pane's bar still takes it: a pane is focused by pressing anywhere in it.
    fireEvent.pointerDown(panel("L1").querySelector(".panel-bar")!);
    expect(props.onFocus).toHaveBeenLastCalledWith("L1");
  });

  it("lights an edge a split has no room for as refused, says why across the pane, and takes no drop there", () => {
    // THE MUTANT: light the edge as an ordinary zone. The drop would land, and the toast would say no.
    const why = "No room for another pane beside it: each needs to be 280 points wide. Widen the window or take a pane out of the split.";
    const { props } = renderHost({ splitRefusal: (_leaf, dir) => (dir === "row" ? why : null) });
    fireDrag(window, "dragstart", dt("B"));
    const overlay = panel("L1").querySelector(".drop-overlay")!;
    stubRect(overlay, { width: 400, height: 300 });
    fireDrag(overlay, "dragover", dt("B"), { clientX: 390, clientY: 150 });
    expect(overlay.querySelector('.drop-zone[data-edge="right"]')).toHaveAttribute("data-refused");
    expect(within(overlay as HTMLElement).getByRole("status")).toHaveTextContent(why);
    fireDrag(overlay, "drop", dt("B"), { clientX: 390, clientY: 150 });
    expect(props.onDropItem).not.toHaveBeenCalled();
    // Down has room: lit as ever, and the drop lands. (A drop ends the drag, so the overlay is new.)
    fireDrag(window, "dragstart", dt("B"));
    const again = panel("L1").querySelector(".drop-overlay")!;
    stubRect(again, { width: 400, height: 300 });
    fireDrag(again, "dragover", dt("B"), { clientX: 200, clientY: 290 });
    expect(again.querySelector('.drop-zone[data-edge="bottom"]')).toHaveAttribute("data-hot");
    expect(again.querySelector('.drop-zone[data-edge="bottom"]')).not.toHaveAttribute("data-refused");
    expect(again.querySelector(".drop-zone-why")).toBeNull();
    fireDrag(again, "drop", dt("B"), { clientX: 200, clientY: 290 });
    expect(props.onDropItem).toHaveBeenCalledExactlyOnceWith("B", "L1", "bottom");
  });

  it("offers no split and no edge drops of its own — a drop on it is a tab", () => {
    renderHost({ layout: withPanel });
    fireDrag(window, "dragstart", dt("B"));
    const overlay = panel("S1").querySelector(".drop-overlay")!;
    expect([...overlay.querySelectorAll(".drop-zone")].map((z) => z.getAttribute("data-edge"))).toEqual(["center"]);
  });

  it("marks the bar at the window's top right — the panel's while it is out, the main panes' once it is away", () => {
    const shown = renderHost({ layout: withPanel });
    expect(shown.container.querySelector("[data-top-right]")).toHaveAttribute("data-leaf-id", "S1");
    shown.unmount();
    const hidden = renderHost({ layout: withPanel, sidePanesHidden: true });
    expect(hidden.container.querySelector("[data-top-right]")).toHaveAttribute("data-leaf-id", "L1");
    // A row's top right is its LAST child, a column's is in its FIRST.
    hidden.unmount();
    const stacked: Layout = { type: "split", id: "root", dir: "row", sizes: [50, 50], children: [
      { type: "split", id: "v", dir: "col", sizes: [50, 50], children: [{ type: "leaf", id: "L1", itemId: "B" }, { type: "leaf", id: "L9", itemId: null }] },
      { type: "leaf", id: "S1", itemId: "A", tabs: ["A"], owners: { A: "B" } },
    ] };
    const away = renderHost({ layout: stacked, sidePanesHidden: true });
    expect(away.container.querySelector("[data-top-right]")).toHaveAttribute("data-leaf-id", "L1");
  });
});

describe("PaneHost's side panel sliding away and back", () => {
  const topRightLeaves = (root: HTMLElement) => [...root.querySelectorAll("[data-top-right]")].map((n) => n.getAttribute("data-leaf-id"));
  const withPanel: Layout = { type: "split", id: "root", dir: "row", sizes: [60, 40], children: [
    { type: "leaf", id: "L1", itemId: "B" },
    { type: "leaf", id: "S1", itemId: "A", tabs: ["A"], owners: { A: "B" } },
  ] };
  const beside = { kind: "beside", width: 480 } as const;
  const away = { kind: "away" } as const;
  // jsdom loads no stylesheet and lays nothing out: the column's transition is given here as main.css
  // gives it, and every box measures 480.
  let sheet: HTMLStyleElement;
  beforeEach(() => {
    sheet = document.head.appendChild(document.createElement("style"));
    sheet.textContent = ".view-panel { transition-duration: 0.32s; }";
    vi.spyOn(HTMLElement.prototype, "offsetWidth", "get").mockReturnValue(480);
  });
  afterEach(() => { sheet.remove(); vi.restoreAllMocks(); });

  function slide(over: Partial<PaneHostProps> = {}) {
    const store = createAppStore(fakeApi({ items: { s1: [...items] } }));
    const props = (more: Partial<PaneHostProps>): PaneHostProps => ({
      layout: withPanel, items, focusedLeafId: "L1", panelPlace: beside,
      onFocus: vi.fn(), onClose: vi.fn(), onSplit: vi.fn(), ...over, ...more,
    });
    const r = render(<StoreContext.Provider value={store}><PaneHost {...props({})} /></StoreContext.Provider>);
    const set = (more: Partial<PaneHostProps>) => r.rerender(<StoreContext.Provider value={store}><PaneHost {...props(more)} /></StoreContext.Provider>);
    const column = () => r.container.querySelector(".view-panel") as HTMLElement;
    const moving = () => r.container.querySelector(".panehost")!.getAttribute("data-panel-move");
    const ended = (propertyName = "width") => act(() => {
      column().dispatchEvent(Object.assign(new Event("transitionend", { bubbles: true }), { propertyName }));
    });
    return { ...r, set, column, moving, ended };
  }

  it("put away, stays drawn and narrows to nothing, its content held at its width, until its own width transition ends", () => {
    // THE MUTANT: hide the column in the commit that puts it away — display:none, and nothing slides.
    const s = slide();
    s.set({ panelPlace: away });
    expect(s.moving()).toBe("close");
    expect(s.column()).not.toHaveAttribute("hidden");
    expect(s.column().style.width).toBe("0px");
    expect(s.column().style.getPropertyValue("--panel-w")).toBe("480px");
    // Its tab is still on screen, and its edge still draws the line between it and the panes.
    expect(s.container.querySelector(".panel-edge")).not.toBeNull();
    s.ended("opacity");
    expect(s.moving()).toBe("close");
    s.ended();
    expect(s.moving()).toBeNull();
    expect(s.column()).toHaveAttribute("hidden");
    expect(s.container.querySelector(".panel-edge")).toBeNull();
  });

  it("brought back, is drawn at nothing first and then opens to its width", () => {
    const s = slide({ panelPlace: away });
    s.set({ panelPlace: beside });
    expect(s.moving()).toBe("open");
    expect(s.column()).not.toHaveAttribute("hidden");
    expect(s.column().style.width).toBe("480px");
    expect(s.column().style.getPropertyValue("--panel-w")).toBe("480px");
    s.ended();
    expect(s.moving()).toBeNull();
    expect(s.column().style.getPropertyValue("--panel-w")).toBe("");
  });

  it("reversed mid-flight, keeps the width its content was held at rather than measuring again", () => {
    // THE MUTANTS: measure again on the reversal — the moving column is part of the way, or the room
    // has changed under it — and the content reflows to that width in one frame.
    const s = slide();
    s.set({ panelPlace: away });
    vi.spyOn(HTMLElement.prototype, "offsetWidth", "get").mockReturnValue(130);
    s.set({ panelPlace: { kind: "beside", width: 600 } });
    expect(s.moving()).toBe("open");
    expect(s.column().style.getPropertyValue("--panel-w")).toBe("480px");
    expect(s.column().style.width).toBe("600px");
    s.set({ panelPlace: away });
    expect(s.moving()).toBe("close");
    expect(s.column().style.getPropertyValue("--panel-w")).toBe("480px");
  });

  it("is a cut with no transition to wait for, for another panel, and on the first render", () => {
    const s = slide({ panelPlace: away });
    expect(s.moving()).toBeNull();
    s.set({ panelPlace: beside });
    s.ended();
    // Motion reduced: the column has no duration, and the move ends before it is drawn.
    sheet.textContent = ".view-panel { transition-duration: 0s; }";
    s.set({ panelPlace: away });
    expect(s.moving()).toBeNull();
    expect(s.column()).toHaveAttribute("hidden");
    sheet.textContent = ".view-panel { transition-duration: 0.32s; }";
    // Another panel (a space switched, a leaf changed) is not this one coming back.
    const other: Layout = { type: "split", id: "root", dir: "row", sizes: [60, 40], children: [
      { type: "leaf", id: "L1", itemId: "B" },
      { type: "leaf", id: "S2", itemId: "A", tabs: ["A"], owners: { A: "B" } },
    ] };
    s.set({ layout: other, panelPlace: beside });
    expect(s.moving()).toBeNull();
    expect(s.column()).not.toHaveAttribute("hidden");
  });

  it("put away while the session is hidden, is a cut: the session's toggle owns that column", () => {
    // THE MUTANT: a slide from the host's full width, held at the panel's.
    const s = slide({ sessionHidden: true });
    expect(s.container.querySelector(".panehost")).toHaveAttribute("data-session-away");
    s.set({ panelPlace: away, sessionHidden: false });
    expect(s.moving()).toBeNull();
    expect(s.column()).toHaveAttribute("hidden");
  });

  it("drops the move in the render the session is put away, so the session's own slide takes the column", () => {
    // Hide session with the panel put away brings the panel back first, and hides the session a round
    // trip later. THE MUTANT: keep the open going. Its width beats the session's 100% until it ends,
    // and the content stays held at the panel's width inside a column filling the host.
    const s = slide({ panelPlace: away });
    s.set({ panelPlace: beside });
    expect(s.moving()).toBe("open");
    s.set({ panelPlace: beside, sessionHidden: true });
    expect(s.moving()).toBeNull();
    expect(s.container.querySelector(".panehost")).toHaveAttribute("data-session-away");
    expect(s.column().style.width).toBe("");
  });

  it("takes no press while it closes, and both bars hold the top right until it has gone", () => {
    // THE MUTANTS: a press in the closing panel focuses its leaf again, undoing the keyboard's way
    // back; and the main panes' bar making room only at the end, a jump of the toggle's width.
    const s = slide({ focusedLeafId: "S1" });
    s.set({ panelPlace: away });
    expect(s.column()).toHaveAttribute("inert");
    expect(topRightLeaves(s.container)).toEqual(["L1", "S1"]);
    s.ended();
    expect(s.column()).not.toHaveAttribute("inert");
    expect(topRightLeaves(s.container)).toEqual(["L1"]);
    // Opening, the panel's bar has it from the first frame.
    s.set({ panelPlace: beside });
    expect(s.moving()).toBe("open");
    expect(topRightLeaves(s.container)).toEqual(["S1"]);
  });
});

describe("PaneHost dividers under the frame's strip", () => {
  /* The window's top row is one strip of chrome, and a divider between panes side by side there
     starts at its rim (`.resize-handle[data-top]`, styles.css). Only those: a divider lower down, or
     one ruled across a column, is not under the strip, and clipping it would cut 40px out of a line
     between sheets. THE MUTANTS: every handle marked, none marked, or a column's second child taken
     for the top. */
  const tops = () => [...document.querySelectorAll(".resize-handle")].map((h) => h.hasAttribute("data-top"));

  it("marks the dividers of rows that start at the window's top, through a column's first child", () => {
    const layout: Layout = { type: "split", id: "outer", dir: "row", sizes: [50, 50], children: [
      { type: "split", id: "v", dir: "col", sizes: [50, 50], children: [
        { type: "split", id: "r", dir: "row", sizes: [50, 50], children: [{ type: "leaf", id: "L1", itemId: "A" }, { type: "leaf", id: "L2", itemId: "B" }] },
        { type: "leaf", id: "L3", itemId: null },
      ] },
      { type: "leaf", id: "L4", itemId: null },
    ] };
    renderHost({ layout });
    // Document order: the inner row's, the column's, the outer row's.
    expect(tops()).toEqual([true, false, true]);
  });

  it("leaves a row lower in a column unmarked", () => {
    const layout: Layout = { type: "split", id: "v", dir: "col", sizes: [50, 50], children: [
      { type: "leaf", id: "L1", itemId: "A" },
      { type: "split", id: "r", dir: "row", sizes: [50, 50], children: [{ type: "leaf", id: "L2", itemId: "B" }, { type: "leaf", id: "L3", itemId: null }] },
    ] };
    renderHost({ layout });
    expect(tops()).toEqual([false, false]);
  });
});

describe("PaneHost divider double-click", () => {
  const threeCol: Layout = { type: "split", id: "root", dir: "row", sizes: [60, 25, 15], children: [
    { type: "leaf", id: "L1", itemId: "A" },
    { type: "leaf", id: "L2", itemId: "B" },
    { type: "leaf", id: "L3", itemId: null },
  ] };

  it("double-clicking any divider asks the owning split — not the pair — to equalize", () => {
    const { props } = renderHost({ layout: threeCol });
    const handles = document.querySelectorAll(".resize-handle");
    fireEvent.doubleClick(handles[1]!); // the divider between L2 and L3
    expect(props.onEqualize).toHaveBeenCalledExactlyOnceWith("root");
  });

  it("each divider names its OWN split, so a nested group equalizes independently", () => {
    const nested: Layout = { type: "split", id: "outer", dir: "row", sizes: [50, 50], children: [
      { type: "leaf", id: "L1", itemId: "A" },
      { type: "split", id: "inner", dir: "col", sizes: [70, 30], children: [
        { type: "leaf", id: "L2", itemId: "B" },
        { type: "leaf", id: "L3", itemId: null },
      ] },
    ] };
    const { props } = renderHost({ layout: nested });
    const handles = [...document.querySelectorAll(".resize-handle")];
    expect(handles).toHaveLength(2);
    const innerHandle = handles.find((h) => h.closest("[data-panel-group-id='inner']"))!;
    fireEvent.doubleClick(innerHandle);
    expect(props.onEqualize).toHaveBeenCalledExactlyOnceWith("inner");
  });

  it("a single ordinary click is not the gesture — dragging a divider must not reset it", () => {
    const { props } = renderHost({ layout: threeCol });
    fireEvent.click(document.querySelector(".resize-handle")!);
    expect(props.onEqualize).not.toHaveBeenCalled();
  });
});

describe("PaneHost drag-to-split overlay", () => {

  it("a realm-item drag shows a .drop-overlay with five .drop-zones in every panel", () => {
    renderHost();
    fireDrag(window, "dragstart", dt("A"));
    const overlays = document.querySelectorAll(".drop-overlay");
    expect(overlays).toHaveLength(2);
    overlays.forEach((ov) => {
      const edges = Array.from(ov.querySelectorAll(".drop-zone")).map((z) => z.getAttribute("data-edge")).sort();
      expect(edges).toEqual(["bottom", "center", "left", "right", "top"]);
    });
  });

  it("a new-session drag shows the same pane drop overlays", () => {
    renderHost();
    fireDrag(window, "dragstart", newSessionDt());
    expect(document.querySelectorAll(".drop-overlay")).toHaveLength(2);
  });

  it("ignores an OS file drag — no application/x-realm-item type means no overlay", () => {
    renderHost();
    fireDrag(window, "dragstart", dt("ignored", ["Files"]));
    expect(document.querySelector(".drop-overlay")).toBeNull();
  });

  it("dragend clears the drag state and removes the overlay", () => {
    renderHost();
    fireDrag(window, "dragstart", dt("A"));
    expect(document.querySelector(".drop-overlay")).not.toBeNull();
    fireDrag(window, "dragend", dt("A"));
    expect(document.querySelector(".drop-overlay")).toBeNull();
  });

  it("dragover lights up data-hot on the zone under the pointer, per leaf (not shared across panels)", () => {
    renderHost();
    fireDrag(window, "dragstart", dt("A"));
    const ov1 = panel("L1").querySelector(".drop-overlay")!;
    const ov2 = panel("L2").querySelector(".drop-overlay")!;
    stubRect(ov1, { width: 400, height: 300 });
    fireDrag(ov1, "dragover", dt("A"), { clientX: 390, clientY: 150 }); // near right edge
    expect(ov1.querySelector('.drop-zone[data-edge="right"]')).toHaveAttribute("data-hot");
    expect(ov1.querySelector('.drop-zone[data-edge="left"]')).not.toHaveAttribute("data-hot");
    expect(ov2.querySelector("[data-hot]")).toBeNull(); // the other panel never lights up
  });

  it("dragover on a non-realm drag over an already-open overlay does not set data-hot and does not preventDefault", () => {
    renderHost();
    fireDrag(window, "dragstart", dt("A")); // a real realm drag is in progress
    const ov1 = panel("L1").querySelector(".drop-overlay")!;
    stubRect(ov1, { width: 400, height: 300 });
    const e = fireDrag(ov1, "dragover", dt("ignored", ["Files"]), { clientX: 390, clientY: 150 });
    expect(ov1.querySelector("[data-hot]")).toBeNull();
    // Undone preventDefault here is what tells the browser "not a valid drop target" — an OS file drag
    // must be free to fall through to whatever else wants it (e.g. the OS itself).
    expect(e.defaultPrevented).toBe(false);
  });

  it("a realm dragover calls preventDefault — the one line that makes the drop legal at all", () => {
    renderHost();
    fireDrag(window, "dragstart", dt("A"));
    const overlay = panel("L1").querySelector(".drop-overlay")!;
    stubRect(overlay, { width: 400, height: 300 });
    const e = fireDrag(overlay, "dragover", dt("A"), { clientX: 200, clientY: 150 });
    expect(e.defaultPrevented).toBe(true);
  });

  it("drop on [data-edge=right] calls onDropItem(itemId, leafId, 'right')", () => {
    const { props } = renderHost();
    fireDrag(window, "dragstart", dt("A"));
    const overlay = panel("L2").querySelector(".drop-overlay")!;
    stubRect(overlay, { width: 400, height: 300 });
    const zone = overlay.querySelector('.drop-zone[data-edge="right"]')!;
    fireDrag(zone, "drop", dt("A"), { clientX: 390, clientY: 150 });
    expect(props.onDropItem).toHaveBeenCalledExactlyOnceWith("A", "L2", "right");
  });

  it("a new-session drop calls onDropNewSession without calling the item callback", () => {
    const onDropNewSession = vi.fn();
    const { props } = renderHost({ onDropNewSession });
    fireDrag(window, "dragstart", newSessionDt());
    const overlay = panel("L2").querySelector(".drop-overlay")!;
    stubRect(overlay, { width: 400, height: 300 });
    fireDrag(overlay, "drop", newSessionDt(), { clientX: 390, clientY: 150 });
    expect(onDropNewSession).toHaveBeenCalledExactlyOnceWith("L2", "right");
    expect(props.onDropItem).not.toHaveBeenCalled();
  });

  it("a completed drop also clears the drag state (overlay disappears)", () => {
    const { props } = renderHost();
    fireDrag(window, "dragstart", dt("A"));
    const overlay = panel("L1").querySelector(".drop-overlay")!;
    stubRect(overlay, { width: 400, height: 300 });
    fireDrag(overlay, "drop", dt("A"), { clientX: 200, clientY: 150 }); // center
    expect(props.onDropItem).toHaveBeenCalledExactlyOnceWith("A", "L1", "center");
    expect(document.querySelector(".drop-overlay")).toBeNull();
  });

  it("drop computes the edge fresh at drop time, not from the last dragover's hot state", () => {
    const { props } = renderHost();
    fireDrag(window, "dragstart", dt("A"));
    const overlay = panel("L1").querySelector(".drop-overlay")!;
    stubRect(overlay, { width: 400, height: 300 });
    fireDrag(overlay, "dragover", dt("A"), { clientX: 390, clientY: 150 }); // hot = "right"
    expect(overlay.querySelector('[data-edge="right"]')).toHaveAttribute("data-hot");
    fireDrag(overlay, "drop", dt("A"), { clientX: 200, clientY: 150 }); // pointer now at center
    expect(props.onDropItem).toHaveBeenCalledExactlyOnceWith("A", "L1", "center");
  });

  it("drop with no realm-item id (bad key or empty) does not call onDropItem", () => {
    const { props } = renderHost();
    fireDrag(window, "dragstart", dt("A"));
    const overlay = panel("L1").querySelector(".drop-overlay")!;
    stubRect(overlay, { width: 400, height: 300 });
    fireDrag(overlay, "drop", dt(""), { clientX: 200, clientY: 150 });
    expect(props.onDropItem).not.toHaveBeenCalled();
  });
});

describe("zoneAt (pure pointer -> edge mapping)", () => {
  const rect = { width: 400, height: 200 };

  it("returns left/right within 32% of the respective edge, else center (threshold boundary)", () => {
    expect(zoneAt(10, 100, rect)).toBe("left");
    expect(zoneAt(127, 100, rect)).toBe("left"); // 127/400 = 31.75% <= 32%
    expect(zoneAt(129, 100, rect)).toBe("center"); // 129/400 = 32.25% > 32%
    expect(zoneAt(390, 100, rect)).toBe("right");
  });

  it("the 32% boundary itself is inclusive (exactly at the threshold still counts as the edge)", () => {
    expect(zoneAt(0.32 * rect.width, 100, rect)).toBe("left"); // frac === 0.32 exactly
  });

  it("does not clamp an overshot pointer outside the rect — the overshot edge just keeps winning", () => {
    expect(zoneAt(-10, 100, rect)).toBe("left");
  });

  it("returns top/bottom within 32% of the respective edge", () => {
    expect(zoneAt(200, 10, rect)).toBe("top");
    expect(zoneAt(200, 190, rect)).toBe("bottom");
    expect(zoneAt(200, 65, rect)).toBe("center"); // 65/200 = 32.5% > 32%
  });

  it("at a corner, the axis with deeper penetration (smaller fraction) wins", () => {
    expect(zoneAt(5, 60, rect)).toBe("left"); // left 1.25% vs top 30%
    expect(zoneAt(100, 5, rect)).toBe("top"); // left 25% vs top 2.5%
  });

  it("on an exact tie between axes, horizontal wins over vertical (documented, arbitrary tie-break)", () => {
    const sq = { width: 200, height: 200 };
    expect(zoneAt(20, 20, sq)).toBe("left"); // left frac 10% == top frac 10%
  });

  it("degenerates to center for a zero-size rect", () => {
    expect(zoneAt(10, 10, { width: 0, height: 0 })).toBe("center");
  });
});

/** App-shell wiring: Main renders the full-bleed PaneHost against the real store. */
async function mountMain(focusedLeafId: string) {
  const api = fakeApi({ items: { s1: [...items] } });
  const store = createAppStore(api);
  await store.getState().boot();
  act(() => store.setState({ layout: split2, focusedLeafId }));
  const r = render(<StoreContext.Provider value={store}><Main /></StoreContext.Provider>);
  return { store, api, ...r };
}

describe("App shell", () => {
  it("dropping New session on a pane's edge opens it beside that pane — a third pane, on the side it was dropped", async () => {
    const { store, api } = await mountMain("L1");
    fireDrag(window, "dragstart", newSessionDt());
    const overlay = panel("L2").querySelector(".drop-overlay")!;
    stubRect(overlay, { width: 400, height: 300 });
    fireDrag(overlay, "drop", newSessionDt(), { clientX: 390, clientY: 150 });

    await waitFor(() => expect(api.calls).toContain("createSession:claude"));
    const created = await waitFor(() => {
      const it = store.getState().items.find((i) => i.kind === "session");
      if (!it || !allItems(store.getState().layout!).includes(it.id)) throw new Error("not on screen yet");
      return it;
    });
    const layout = store.getState().layout!;
    expect(layout.type).toBe("split"); if (layout.type !== "split") throw new Error();
    // B was dropped on, and the new session is beside it, to its right as the edge said: three panes.
    expect(layout.children.map((c) => c.type === "leaf" ? c.itemId : null)).toEqual(["A", "B", created.id]);
    expect(store.getState().focusedLeafId).toBe(layout.children[2]!.id);
  });

  it("a pane bar's Split is unavailable, saying why, only while there is no room for another pane", async () => {
    // THE MUTANT: offer the row where the room refuses the split — a control whose only outcome is
    // nothing happening — or take it away without saying what would bring it back.
    const { store } = await mountMain("L1");
    act(() => store.setState({ viewRoom: { width: 2 * PANE_MIN.width + PANE_DIVIDER, height: PANE_MIN.height } }));
    fireEvent.click(within(panel("L2")).getByRole("button", { name: "Pane menu for Tab B" }));
    const refused = screen.getByRole("menuitem", { name: /Split right/ });
    expect(refused).toBeDisabled();
    expect(refused).toHaveAttribute("title", expect.stringMatching(/No room for another pane beside it/));
    fireEvent.keyDown(document.activeElement ?? document.body, { key: "Escape" });
    await act(async () => { await store.getState().closeFromLayout("A"); });
    const solo = store.getState().layout!;
    fireEvent.click(within(panel(solo.id)).getByRole("button", { name: "Pane menu for Tab B" }));
    fireEvent.click(screen.getByRole("menuitem", { name: /Split right/ }));
    // With room, the split is a new session beside it, focused — not an empty pane to fill.
    const made = await waitFor(() => {
      const it = store.getState().items.find((i) => i.kind === "session");
      if (!it || !allItems(store.getState().layout!).includes(it.id)) throw new Error("not on screen yet");
      return it;
    });
    const l = store.getState().layout!; if (l.type !== "split") throw new Error();
    expect(l.children).toHaveLength(2);
    expect(l.children[1]).toMatchObject({ type: "leaf", itemId: made.id });
    expect(store.getState().focusedLeafId).toBe(l.children[1]!.id);
  });

});
