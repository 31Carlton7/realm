import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import "../panes";
import { AppShell } from "../App";
import { StoreContext, createAppStore } from "../state/store";
import { PANE_MIN, findPanel } from "@realm/contracts";
import { fakeApi, item, session, type FakeData } from "../state/store.test-fakes";
import { setBrowserBridgesForTests } from "../panes/browser/browser-client";
import { fakeBrowserBridges } from "../panes/browser/browser-bridges.test-fakes";

beforeEach(() => {
  vi.stubGlobal("ResizeObserver", class { observe() {} disconnect() {} unobserve() {} });
  setBrowserBridgesForTests(fakeBrowserBridges());
});
afterEach(() => { cleanup(); setBrowserBridgesForTests(null); vi.unstubAllGlobals(); });

/** The shell with the lead on screen, and — unless told otherwise — a side pane holding a browser. */
async function mount(over: FakeData = {}, opts: { sidePane?: boolean; open?: string } = {}) {
  const api = fakeApi({
    items: { s1: [item("i-lead", "s1", { kind: "session", refId: "lead", title: "Lead" }), item("i-br", "s1", { kind: "browser", refId: "br", title: "Delta careers" })] },
    sessions: [session("lead", "s1")],
    ...over,
  });
  const store = createAppStore(api);
  await store.getState().boot();
  await store.getState().openItem(opts.open ?? "i-lead");
  if (opts.sidePane !== false) await store.getState().openInSidePane("lead", "i-br");
  render(<StoreContext.Provider value={store}><AppShell /></StoreContext.Provider>);
  return { api, store };
}

const toggle = () => screen.queryByRole("button", { name: /(Hide|Show) side panel/ });

describe("the side panel's toggle at the window's top right", () => {
  it("is lit while the side panel is out, puts it away on a click, and brings it back on the next", async () => {
    // THE MUTANT: a toggle that reads the layout alone and not `sidePanesHidden` — it would stay lit
    // over a side pane nobody can see.
    const { store } = await mount();
    expect(toggle()).toHaveAccessibleName("Hide side panel");
    expect(toggle()).toHaveAttribute("data-on");
    expect(toggle()!.closest(".window-trail")).not.toBeNull();
    fireEvent.click(toggle()!);
    await waitFor(() => expect(store.getState().sidePanesHidden).toBe(true));
    expect(toggle()).toHaveAccessibleName("Show side panel");
    expect(toggle()).not.toHaveAttribute("data-on");
    fireEvent.click(toggle()!);
    await waitFor(() => expect(store.getState().sidePanesHidden).toBe(false));
  });

  it("is offered beside a session with nothing in the panel yet, and not over a page or where no session is", async () => {
    await mount({}, { sidePane: false });
    expect(toggle()).toHaveAccessibleName("Show side panel");
    cleanup();
    const { store } = await mount();
    act(() => store.getState().openDestinationPage("library-page"));
    await waitFor(() => expect(toggle()).toBeNull());
    cleanup();
    await mount({ items: { s1: [item("i-f", "s1", { kind: "artifact", refId: "f1", title: "notes.md" })] }, sessions: [] }, { sidePane: false, open: "i-f" });
    expect(toggle()).toBeNull();
  });

  it("marks the session's corner beside the floating panel, and the shell while a page covers the split", async () => {
    // THE MUTANTS: the session's top right left unmarked beside the panel (its picture runs square past
    // the rim's corner), or marked once the panel is away; the shell unmarked under a page (the rim
    // stops at the chat and stands in the page as a stray line).
    const { store } = await mount();
    const lead = () => document.querySelector('.panel[data-item="i-lead"]')!;
    await waitFor(() => expect(lead()).toHaveAttribute("data-rim-right"));
    expect(document.querySelector('.panel[data-item="i-br"]')).not.toHaveAttribute("data-rim-right");
    const app = document.querySelector(".app")!;
    expect(app).not.toHaveAttribute("data-page-open");
    act(() => store.getState().openDestinationPage("library-page"));
    await waitFor(() => expect(app).toHaveAttribute("data-page-open"));
    act(() => store.getState().closePageOverlay());
    await waitFor(() => expect(app).not.toHaveAttribute("data-page-open"));
    fireEvent.click(toggle()!);
    await waitFor(() => expect(lead()).not.toHaveAttribute("data-rim-right"));
  });

  it("tells the shell how many buttons it shows, so the bar under it keeps room for both once the panel is away", async () => {
    // THE MUTANT: the shell's count read as "a trail is there" rather than how many buttons it holds, or
    // the session's toggle dropped from the count while the panel is away: the bar under it keeps room
    // for one and the chat's ⋯ sits under "Hide session" (theme/frame-corner.test.ts holds the room).
    const { store } = await mount();
    const app = document.querySelector(".app")!;
    const shown = () => document.querySelectorAll(".window-trail > button").length;
    expect(app).toHaveAttribute("data-trail", "2");
    fireEvent.click(toggle()!);
    await waitFor(() => expect(store.getState().sidePanesHidden).toBe(true));
    expect(screen.getByRole("button", { name: "Hide session" })).toBeInTheDocument();
    expect(app).toHaveAttribute("data-trail", String(shown()));
    expect(shown()).toBe(2);
    act(() => store.getState().openDestinationPage("library-page"));
    await waitFor(() => expect(app).not.toHaveAttribute("data-trail"));
    cleanup();
    await mount({}, { sidePane: false });
    expect(document.querySelector(".app")).toHaveAttribute("data-trail", "1");
    expect(shown()).toBe(1);
  });

  it("with no room beside the panes, shows the panel in their place, and lit there gives them back", async () => {
    // THE MUTANT: a toggle that only flips `sidePanesHidden`. With no room the panel stays aside, and
    // the click does nothing anyone can see.
    const { store } = await mount();
    act(() => store.setState({ viewRoom: { width: PANE_MIN.width, height: 900 } }));
    expect(toggle()).toHaveAccessibleName("Show side panel");
    expect(toggle()).toHaveAttribute("title", expect.stringMatching(/no room beside these panes/));
    fireEvent.click(toggle()!);
    await waitFor(() => expect(store.getState().view!.zoomedLeafId).toBe(findPanel(store.getState().layout!)!.id));
    expect(toggle()).toHaveAccessibleName("Hide side panel");
    fireEvent.click(toggle()!);
    await waitFor(() => expect(store.getState().view!.zoomedLeafId).toBeNull());
    expect(store.getState().sidePanesHidden).toBe(true);
  });
  it("hides the session on its own toggle, left of the panel's, and the pill brings it back", async () => {
    // THE MUTANT: a hide that leaves `sessionHidden` set once the panel is put away — a window with
    // neither the session nor the panel in it.
    const { store } = await mount();
    const session = () => screen.getByRole("button", { name: /(Hide|Show) session/ });
    expect(session()).toHaveAccessibleName("Hide session");
    expect(session().nextElementSibling).toBe(toggle());
    fireEvent.click(session());
    await waitFor(() => expect(store.getState().sessionHidden).toBe(true));
    expect(document.querySelector(".panehost")).toHaveAttribute("data-session-away");
    expect(session()).toHaveAttribute("data-on");
    fireEvent.click(screen.getByRole("button", { name: "Show" }));
    await waitFor(() => expect(store.getState().sessionHidden).toBe(false));
    // THE MUTANT: a reveal that lets go of the held width at once — the session reflows as it slides in.
    expect(document.querySelector(".panehost")).toHaveAttribute("data-session-back");
    fireEvent.click(session());
    await waitFor(() => expect(store.getState().sessionHidden).toBe(true));
    fireEvent.click(toggle()!);
    await waitFor(() => expect(store.getState().sidePanesHidden).toBe(true));
    expect(store.getState().sessionHidden).toBe(false);
  });
});
