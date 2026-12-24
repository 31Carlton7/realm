import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { sessionEvent } from "@realm/contracts";
import { RunningTray } from "./RunningTray";
import { ApprovalStack } from "../ApprovalStack";
import { Toasts } from "../Toasts";
import { placeByKey, shownPlace, slideClear } from "./tray-model";
import { nextRunningTick, runningFor } from "../sidebar/model";
import { SETTING_RUNNING_TRAY, StoreContext, createAppStore } from "../../state/store";
import { fakeApi, item, profile, session, space } from "../../state/store.test-fakes";

/**
 * The Running tray: what is at work now, across the profile's spaces, through the real store and its
 * status broadcasts, and what it remembers through the real settings call. Where it stands on screen
 * and how it glides are measured in the live check (`running-sessions-live.mjs`), which has a layout
 * to measure. Each test names the one-line change that would make it fail.
 */

beforeEach(() => { vi.stubGlobal("ResizeObserver", class { observe() {} disconnect() {} unobserve() {} }); });
afterEach(() => { cleanup(); vi.unstubAllGlobals(); vi.restoreAllMocks(); });

/** Work (p1) holds Desk (on screen: "Here" working), Versed ("Build" working, "Lead" resting with a
 *  sub-agent "Probe" at work) and Homework ("Schema", "Docs" and "Lint" working, "Ask" waiting on a
 *  command). School (p2) holds Lectures, where "Notes" works. Every turn was under way when the window
 *  read the list, so the window heard none of them start. */
async function mount(settings: Record<string, unknown> = {}, { approvals = false, toasts = false } = {}) {
  const api = fakeApi({
    settings,
    profiles: [profile("p1", "Work"), profile("p2", "School")],
    spaces: [space("s0", "p1", "Desk"), space("s1", "p1", "Versed"), space("s2", "p1", "Homework"), space("s3", "p2", "Lectures")],
    items: {
      s0: [item("i-here", "s0", { kind: "session", refId: "here", title: "Here" })],
      s1: [item("i-lead", "s1", { kind: "session", refId: "lead", title: "Lead" }), item("i-build", "s1", { kind: "session", refId: "build", title: "Build" }),
        item("i-probe", "s1", { kind: "session", refId: "probe", title: "Probe" })],
      s2: [item("i-schema", "s2", { kind: "session", refId: "schema", title: "Schema" }), item("i-docs", "s2", { kind: "session", refId: "docs", title: "Docs" }),
        item("i-lint", "s2", { kind: "session", refId: "lint", title: "Lint" }), item("i-ask", "s2", { kind: "session", refId: "ask", title: "Ask" })],
      s3: [item("i-notes", "s3", { kind: "session", refId: "notes", title: "Notes" })],
    },
    sessions: [
      session("here", "s0", { title: "Here", status: "running", updatedAt: 100 }),
      session("ask", "s2", { title: "Ask", status: "waiting_permission", updatedAt: 50 }),
      session("lead", "s1", { title: "Lead" }),
      session("probe", "s1", { title: "Probe", status: "running", updatedAt: 1_000, dispatchedBy: { kind: "agent_run", sessionId: "lead" } }),
      session("build", "s1", { title: "Build", status: "running", updatedAt: 3_000 }),
      session("schema", "s2", { title: "Schema", status: "running", updatedAt: 2_000 }),
      session("docs", "s2", { title: "Docs", status: "running", updatedAt: 2_500 }),
      session("lint", "s2", { title: "Lint", status: "running", updatedAt: 2_600 }),
      session("notes", "s3", { title: "Notes", status: "running", updatedAt: 500 }),
    ],
    sessionEvents: { ask: [{ seq: 1, sessionId: "ask", event: sessionEvent("permission_request", {
      requestId: "r1", toolName: "Bash", input: { command: "pnpm test" }, title: "Allow Bash?", suggestions: [] }) }] },
  });
  const store = createAppStore(api);
  await store.getState().boot();
  await store.getState().refreshAllItems();
  await store.getState().openItem("i-here");
  render(<StoreContext.Provider value={store}><RunningTray />{approvals && <ApprovalStack />}{toasts && <Toasts />}</StoreContext.Provider>);
  await screen.findByRole("region", { name: "Running sessions" });
  return { api, store };
}
const tray = () => screen.getByRole("region", { name: "Running sessions" });
const head = () => within(tray()).getByRole("button", { name: /^Running \d+ sessions/ });
const openTray = () => { if (head().getAttribute("aria-expanded") !== "true") fireEvent.click(head()); };
const spacesShown = () => [...tray().querySelectorAll(".running-tray-space")].map((el) => el.getAttribute("aria-label"));
const titles = (name: string) => [...within(tray()).getByRole("group", { name }).querySelectorAll(".running-tray-title")].map((el) => el.textContent);
/** jsdom lays nothing out: the tray, the toasts and the cards are given boxes from the edges they are
 *  held by, and the heights a pill, a one-line toast and a card have. */
const LAYOUT = { trayWidth: 300, tray: 36, toast: 42, cards: 120 };
function fakeLayout() {
  const px = (v: string) => (v ? parseFloat(v) : null);
  vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(function (this: HTMLElement) {
    const kind = this.matches(".running-tray") ? "tray" : this.matches("section.toasts") ? "toast" : this.matches("section.ap") ? "cards" : null;
    if (!kind) return new DOMRect(0, 0, 0, 0);
    const height = LAYOUT[kind];
    const width = kind === "tray" ? LAYOUT.trayWidth : px(this.style.width) ?? 0;
    const left = px(this.style.left), right = px(this.style.right), top = px(this.style.top), bottom = px(this.style.bottom);
    return new DOMRect(left ?? window.innerWidth - (right ?? 0) - width, top ?? window.innerHeight - (bottom ?? 0) - height, width, height);
  });
  vi.spyOn(HTMLElement.prototype, "offsetHeight", "get").mockImplementation(function (this: HTMLElement) {
    return this.matches(".ap") ? LAYOUT.cards : this.matches(".toast-body") ? LAYOUT.toast : 0;
  });
}
const overlap = (a: DOMRect, b: DOMRect) => a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height;
const stored = (api: { data: { settings: Record<string, unknown> } }) => api.data.settings[SETTING_RUNNING_TRAY] as Record<string, unknown>;

describe("the Running tray", () => {
  it("starts as a pill that counts the work in the profile's other spaces, and opens on a list grouped by space", async () => {
    // THE MUTANTS: the space on screen listed again (Desk, whose sessions the sidebar shows), every
    // profile counted (Notes in School), sub-agents counted as sessions, or the list drawn as a pill.
    await mount();
    expect(head()).toHaveAccessibleName("Running 5 sessions, 2 spaces");
    expect(head()).toHaveAttribute("aria-expanded", "false");
    expect(tray().querySelector(".running-tray-space")).toBeNull();
    openTray();
    expect(spacesShown()).toEqual(["Versed", "Homework"]);
    expect(titles("Versed")).toEqual(["Lead", "Build"]);
    expect(within(tray()).queryByText("Here")).toBeNull();
    expect(within(tray()).queryByText("Notes")).toBeNull();
  });

  it("leaves out the space on screen, and is gone when only that space is working", async () => {
    // THE MUTANT: runningRows' rows go to the tray unfiltered, so Versed is in the tray and the sidebar.
    const { store } = await mount();
    await act(async () => { await store.getState().selectSpace("s1"); });
    expect(head()).toHaveAccessibleName("Running 4 sessions, 2 spaces");
    openTray();
    expect(spacesShown()).toEqual(["Desk", "Homework"]);
    act(() => { for (const id of ["here", "schema", "docs", "lint"]) store.getState().applySessionStatus(id, "idle"); });
    expect(screen.queryByRole("region", { name: "Running sessions" })).toBeNull();
  });

  it("shows a clock only for a turn it heard start, and the longest of those alone", async () => {
    // THE MUTANT: a turn already under way when the list was read takes its row's updatedAt as its
    // start, and the head and the row say a time nobody measured.
    const { store } = await mount();
    openTray();
    expect(tray().querySelector(".running-tray-time")).toBeNull();
    expect(head()).not.toHaveTextContent("longest");
    expect(within(tray()).getByRole("button", { name: /^Schema in Homework/ })).toHaveAccessibleName("Schema in Homework, working");
    act(() => { store.getState().applySessionStatus("build", "idle"); store.getState().applySessionStatus("build", "running"); });
    expect(head()).toHaveAccessibleName("Running 5 sessions, 2 spaces, longest under a minute");
    expect([...tray().querySelectorAll(".running-tray-time")].map((t) => t.closest("li")?.getAttribute("data-session"))).toEqual(["build"]);
    expect(within(tray()).getByRole("button", { name: /^Build in Versed/ })).toHaveAccessibleName("Build in Versed, working for under a minute");
  });

  it("shows two sessions a space, and folds the rest into a row that opens the space", async () => {
    // THE MUTANT: the cap is dropped, or "+1 more" opens nothing.
    const { store } = await mount();
    openTray();
    expect(titles("Homework")).toEqual(["Schema", "Docs"]);
    fireEvent.click(within(tray()).getByRole("button", { name: "+1 more in Homework" }));
    await waitFor(() => expect(store.getState().activeSpaceId).toBe("s2"));
  });

  it("counts a working sub-agent on its lead's row, never as a row of its own", async () => {
    await mount();
    openTray();
    const lead = within(tray()).getByRole("button", { name: /^Lead in Versed/ });
    expect(lead).toHaveAccessibleName("Lead in Versed, 1 sub-agent working, waiting on its sub-agents");
    expect(lead).toHaveTextContent("1 sub-agent");
    expect(within(tray()).queryByText("Probe")).toBeNull();
  });

  it("leaves a lead waiting on you to Needs you, even while its sub-agent works", async () => {
    const { store } = await mount();
    openTray();
    act(() => { store.getState().applySessionStatus("lead", "waiting_permission"); });
    expect(titles("Versed")).toEqual(["Build"]);
  });

  it("takes a row as its turn starts and drops it as its turn ends, and is gone with nothing at work", async () => {
    // THE MUTANT: a finished session lingers, or the pill stays over nothing.
    const { store } = await mount();
    openTray();
    act(() => { store.getState().applySessionStatus("build", "idle"); });
    expect(titles("Versed")).toEqual(["Lead"]);
    act(() => { store.getState().applySessionStatus("build", "running"); });
    expect(titles("Versed")).toEqual(["Lead", "Build"]);
    act(() => { for (const id of ["build", "schema", "docs", "lint", "probe"]) store.getState().applySessionStatus(id, "idle"); });
    // Desk's "Here" works on, in the space on screen: the sidebar shows it, and the tray is gone.
    expect(screen.queryByRole("region", { name: "Running sessions" })).toBeNull();
  });

  it("keeps a turn's clock through a question it stopped on", async () => {
    // THE MUTANTS: the clock restarts when the question is answered; a session at rest keeps a turn.
    const { store } = await mount();
    act(() => { store.getState().applySessionStatus("build", "idle"); store.getState().applySessionStatus("build", "running"); });
    const started = store.getState().sessionTurnSince.build!;
    act(() => { store.getState().applySessionStatus("build", "waiting_permission"); });
    await new Promise((r) => setTimeout(r, 5));
    act(() => { store.getState().applySessionStatus("build", "running"); });
    expect(store.getState().sessionTurnSince.build).toBe(started);
    act(() => { store.getState().applySessionStatus("build", "idle"); });
    expect(store.getState().sessionTurnSince.build).toBeUndefined();
  });

  it("forgets the turns it heard start once the socket comes back, which may have ended and begun again", async () => {
    // THE MUTANT: a start held across a reconnect, so a turn begun while the socket was down wears the
    // last one's clock.
    const { store } = await mount();
    act(() => { store.getState().applySessionStatus("build", "idle"); store.getState().applySessionStatus("build", "running"); });
    expect(store.getState().sessionTurnSince.build).toBeDefined();
    act(() => { store.getState().applyConnectionState("reconnecting"); store.getState().applyConnectionState("connected"); });
    expect(store.getState().sessionTurnSince.build).toBeUndefined();
    await waitFor(() => expect(head()).toHaveAccessibleName("Running 5 sessions, 2 spaces"));
  });

  it("stops only its own row's turn, and opens a row's session in its space", async () => {
    // THE MUTANT: Stop interrupts the session on screen rather than the row's.
    const { api, store } = await mount();
    openTray();
    fireEvent.click(within(tray()).getByRole("button", { name: "Stop Schema" }));
    await waitFor(() => expect(api.calls).toContain("interrupt:schema"));
    expect(api.calls.filter((c) => c.startsWith("interrupt:"))).toEqual(["interrupt:schema"]);
    // A lead resting while its sub-agents work has no turn of its own to stop.
    expect(within(tray()).queryByRole("button", { name: "Stop Lead" })).toBeNull();
    fireEvent.click(within(tray()).getByRole("button", { name: /^Schema in Homework/ }));
    await waitFor(() => expect(store.getState().activeSpaceId).toBe("s2"));
  });

  it("reorders spaces from the keyboard, says where the space landed, and remembers the order", async () => {
    // THE MUTANTS: the order is not saved, or the live region stays silent.
    const { api } = await mount();
    openTray();
    fireEvent.keyDown(within(tray()).getByRole("button", { name: "Reorder Versed" }), { key: "ArrowDown" });
    expect(spacesShown()).toEqual(["Homework", "Versed"]);
    expect(within(tray()).getByText("Versed moved to 2 of 2")).toBeInTheDocument();
    await waitFor(() => expect(stored(api)?.order).toEqual(["s2", "s1"]));
  });

  it("folds a space to its head and count, and remembers it", async () => {
    const { api } = await mount();
    openTray();
    fireEvent.click(within(tray()).getByRole("button", { name: "Collapse Homework" }));
    expect(within(tray()).queryByText("Schema")).toBeNull();
    expect(within(tray()).getByRole("button", { name: "Expand Homework" })).toHaveAttribute("aria-expanded", "false");
    await waitFor(() => expect(stored(api)?.folded).toEqual(["s2"]));
  });

  it("moves between corners and into the sidebar from the head's arrow keys, and remembers where", async () => {
    // THE MUTANT: Left from bottom-left stays in the corner, or the place is not saved.
    const { api } = await mount();
    expect(tray()).toHaveAttribute("data-place", "br");
    fireEvent.keyDown(head(), { key: "ArrowLeft" });
    expect(tray()).toHaveAttribute("data-place", "bl");
    fireEvent.keyDown(head(), { key: "ArrowLeft" });
    expect(tray()).toHaveAttribute("data-place", "dock");
    await waitFor(() => expect(stored(api)?.place).toBe("dock"));
  });

  it("moves the approval cards clear of the tray when the tray moves into their corner", async () => {
    // THE MUTANT: the stack re-placed only when something resizes or arrives, so the tray moved by the
    // keyboard into the bottom-right sits under the card waiting there.
    fakeLayout();
    await mount({ [SETTING_RUNNING_TRAY]: { place: "tl" } }, { approvals: true });
    const cards = await screen.findByRole("region", { name: "Waiting on you" });
    await within(cards).findByRole("group", { name: /Run a command/ });
    expect(cards.style.bottom).toBe("16px");
    fireEvent.keyDown(head(), { key: "ArrowDown" });
    fireEvent.keyDown(head(), { key: "ArrowRight" });
    expect(tray()).toHaveAttribute("data-place", "br");
    await waitFor(() => expect(overlap(tray().getBoundingClientRect(), cards.getBoundingClientRect())).toBe(false));
    // Standing on the tray, not pushed anywhere else: its foot is the tray's top plus the margin.
    expect(cards.style.bottom).toBe(`${16 + LAYOUT.tray + 16}px`);
  });

  it("keeps the approval cards clear of the toasts the tray's move pushed up, and the toasts clear of it on a page", async () => {
    // THE MUTANTS: the cards measure the toasts before the toasts have moved over the tray, and land
    // on them; or a page drops the tray from what the toasts stand above, with the rest of the docks.
    fakeLayout();
    const { store } = await mount({ [SETTING_RUNNING_TRAY]: { place: "tl" } }, { approvals: true, toasts: true });
    const cards = await screen.findByRole("region", { name: "Waiting on you" });
    await within(cards).findByRole("group", { name: /Run a command/ });
    act(() => { store.getState().toast({ text: "Saved", life: 60_000 }); });
    const notices = await screen.findByRole("region", { name: "Notices" });
    fireEvent.keyDown(head(), { key: "ArrowDown" });
    fireEvent.keyDown(head(), { key: "ArrowRight" });
    await waitFor(() => expect(notices.style.bottom).toBe(`${16 + LAYOUT.tray + 16}px`));
    await waitFor(() => expect(overlap(notices.getBoundingClientRect(), cards.getBoundingClientRect())).toBe(false));
    expect(overlap(tray().getBoundingClientRect(), cards.getBoundingClientRect())).toBe(false);
    act(() => { store.setState({ pageOverlay: { kind: "settings", refId: "settings", spaceId: "s0" } as never }); });
    await waitFor(() => expect(overlap(tray().getBoundingClientRect(), notices.getBoundingClientRect())).toBe(false));
    expect(notices.style.bottom).toBe(`${16 + LAYOUT.tray + 16}px`);
  });

  it("stands in the bottom-left corner while the sidebar is folded, and keeps the dock to go back to", async () => {
    // THE MUTANT: docked with no column to dock in, or the fold overwrites the remembered dock.
    const { api, store } = await mount({ [SETTING_RUNNING_TRAY]: { place: "dock" } });
    expect(tray()).toHaveAttribute("data-place", "dock");
    await act(async () => { await store.getState().toggleSidebar(); });
    expect(tray()).toHaveAttribute("data-place", "bl");
    expect(stored(api).place).toBe("dock");
  });

  it("resizes from the grip's arrow keys, Shift for a bigger step, and remembers the size", async () => {
    // THE MUTANT: the grip's sense ignores the corner, so Left narrows a tray in the bottom-right.
    const { api } = await mount();
    openTray();
    const grip = within(tray()).getByRole("separator", { name: "Resize the running sessions tray" });
    fireEvent.keyDown(grip, { key: "ArrowLeft" });
    await waitFor(() => expect(stored(api)?.width).toBe(404));
    fireEvent.keyDown(grip, { key: "ArrowUp", shiftKey: true });
    await waitFor(() => expect(stored(api)?.height).toBe(404));
  });

  it("comes back as it was left: place, size, order and folded spaces", async () => {
    // THE MUTANT: the stored layout is read after the first draw, or not at all.
    await mount({ [SETTING_RUNNING_TRAY]: { place: "tl", width: 420, height: 200, order: ["s2", "s1"], folded: ["s1"] } });
    expect(tray()).toHaveAttribute("data-place", "tl");
    expect(tray().style.getPropertyValue("--tray-w")).toBe("420px");
    openTray();
    expect(spacesShown()).toEqual(["Homework", "Versed"]);
    expect(within(tray()).queryByText("Build")).toBeNull();
  });
});

describe("the tray's places", () => {
  it("steps between neighbouring corners, docks only from bottom-left with a sidebar to dock in", () => {
    expect(placeByKey("br", "ArrowUp", true)).toBe("tr");
    expect(placeByKey("tr", "ArrowLeft", true)).toBe("tl");
    expect(placeByKey("bl", "ArrowLeft", false)).toBe("bl");
    expect(placeByKey("dock", "ArrowRight", true)).toBe("bl");
    expect(placeByKey("dock", "ArrowUp", true)).toBe("tl");
  });

  it("steps off a browser view along its edge, and stands in at the dock where no stretch is clear", () => {
    // THE MUTANTS: a view outside the tray's band still pushes it; the right side takes the left-most
    // stretch; a covered corner with a sidebar stays put under the view.
    const view = { x: 700, y: 40, width: 580, height: 760 };
    const band = { top: 600, bottom: 644 };
    expect(slideClear("r", 66, 1264, 340, band, [view], 16)).toBe(344);
    expect(slideClear("r", 66, 1264, 340, { top: 0, bottom: 30 }, [view], 16)).toBe(924);
    expect(slideClear("l", 66, 1264, 340, band, [view], 16)).toBe(66);
    expect(slideClear("r", 66, 1264, 340, band, [{ ...view, x: 300, width: 980 }], 16)).toBeNull();
    expect(shownPlace("br", true, true)).toBe("dock");
    expect(shownPlace("tl", false, true)).toBe("bl");
    expect(shownPlace("dock", true, true)).toBe("dock");
  });
});

describe("the Running clock", () => {
  it("reads seconds, then minutes, then hours, and moves only when its label would change", () => {
    expect([runningFor(12_400), runningFor(4 * 60_000 + 59_000), runningFor(63 * 60_000)]).toEqual(["12s", "4m", "1h 3m"]);
    expect(nextRunningTick([0], 12_400)).toBe(600);
    expect(nextRunningTick([0, -50_000], 4 * 60_000 + 10_000)).toBe(50_000);
  });
});
