import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { Running } from "./Running";
import { nextRunningTick, runningFor } from "./model";
import { StoreContext, createAppStore } from "../../state/store";
import { fakeApi, item, profile, session, space } from "../../state/store.test-fakes";

/**
 * Running: what is at work now, across the profile's spaces, through the real store and its status
 * broadcasts. Each test names the one-line change that would make it fail.
 */

beforeEach(() => { vi.stubGlobal("ResizeObserver", class { observe() {} disconnect() {} unobserve() {} }); });
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

/** Work (p1) holds Versed (on screen: "Build" working, "Lead" resting with a sub-agent "Probe" at work)
 *  and Homework ("Schema" working). School (p2) holds Lectures, where "Notes" works too. */
async function mount() {
  const api = fakeApi({
    profiles: [profile("p1", "Work"), profile("p2", "School")],
    spaces: [space("s1", "p1", "Versed"), space("s2", "p1", "Homework"), space("s3", "p2", "Lectures")],
    items: {
      s1: [item("i-lead", "s1", { kind: "session", refId: "lead", title: "Lead" }), item("i-build", "s1", { kind: "session", refId: "build", title: "Build" }),
        item("i-probe", "s1", { kind: "session", refId: "probe", title: "Probe" })],
      s2: [item("i-schema", "s2", { kind: "session", refId: "schema", title: "Schema" })],
      s3: [item("i-notes", "s3", { kind: "session", refId: "notes", title: "Notes" })],
    },
    sessions: [
      session("lead", "s1", { title: "Lead" }),
      session("probe", "s1", { title: "Probe", status: "running", updatedAt: 1_000, dispatchedBy: { kind: "agent_run", sessionId: "lead" } }),
      session("build", "s1", { title: "Build", status: "running", updatedAt: 3_000 }),
      session("schema", "s2", { title: "Schema", status: "running", updatedAt: 2_000 }),
      session("notes", "s3", { title: "Notes", status: "running", updatedAt: 500 }),
    ],
  });
  const store = createAppStore(api);
  await store.getState().boot();
  await store.getState().refreshAllItems();
  await store.getState().openItem("i-build");
  render(<StoreContext.Provider value={store}><Running /></StoreContext.Provider>);
  return { api, store };
}
const section = () => screen.getByRole("region", { name: "Running" });
const titles = () => [...section().querySelectorAll(".item-title")].map((el) => el.textContent);

describe("Running", () => {
  it("lists the profile's working sessions, longest-running first, and no other profile's", async () => {
    // THE MUTANTS: every profile (Notes in School shows), or newest first (rows jump as one joins).
    await mount();
    expect(titles()).toEqual(["Lead", "Schema", "Build"]);
    expect(within(section()).queryByText("Notes")).toBeNull();
  });

  it("counts a working sub-agent on its lead's row, never as a row of its own", async () => {
    // THE MUTANT: Probe gets its own row, or its lead is left out because the lead itself rests.
    await mount();
    const lead = within(section()).getByRole("button", { name: /^Lead in Versed/ });
    expect(lead).toHaveAccessibleName(/1 sub-agent working, waiting on its sub-agents for/);
    expect(lead.querySelector(".item-count")).toHaveTextContent("1");
    expect(within(section()).queryByText("Probe")).toBeNull();
  });

  it("leaves a lead waiting on you to Needs you, even while its sub-agent works", async () => {
    // THE MUTANT: the lead is rolled up for Probe's work and listed here as well as in Needs you.
    const { store } = await mount();
    act(() => { store.getState().applySessionStatus("lead", "waiting_permission"); });
    expect(titles()).toEqual(["Schema", "Build"]);
  });

  it("names the space only off the space on screen", async () => {
    // THE MUTANT: Build, in Versed on screen, spends its width saying "Versed".
    await mount();
    const where = [...section().querySelectorAll(".sb-running-space-name")].map((el) => el.textContent);
    expect(where).toEqual(["Homework"]);
  });

  it("takes a row as its turn starts and drops it as its turn ends, and is gone with nothing at work", async () => {
    // THE MUTANT: a finished session lingers, or the head stays over an empty list.
    const { store } = await mount();
    act(() => { store.getState().applySessionStatus("build", "idle"); });
    expect(titles()).toEqual(["Lead", "Schema"]);
    act(() => { store.getState().applySessionStatus("build", "running"); });
    expect(titles()).toEqual(["Lead", "Schema", "Build"]);
    act(() => { for (const id of ["build", "schema", "probe"]) store.getState().applySessionStatus(id, "idle"); });
    expect(screen.queryByRole("region", { name: "Running" })).toBeNull();
  });

  it("hands a session waiting on you to Needs you, and keeps its turn's clock through the answer", async () => {
    // THE MUTANTS: a waiting session listed in both lists; the clock restarting when the question is
    // answered; a session at rest keeping a turn the clock could run on.
    const { store } = await mount();
    act(() => { store.getState().applySessionStatus("build", "idle"); store.getState().applySessionStatus("build", "running"); });
    const started = store.getState().sessionTurnSince.build!;
    act(() => { store.getState().applySessionStatus("build", "waiting_permission"); });
    expect(within(section()).queryByText("Build")).toBeNull();
    await new Promise((r) => setTimeout(r, 5));
    act(() => { store.getState().applySessionStatus("build", "running"); });
    expect(store.getState().sessionTurnSince.build).toBe(started);
    act(() => { store.getState().applySessionStatus("build", "idle"); });
    expect(store.getState().sessionTurnSince.build).toBeUndefined();
  });

  it("opens a row's session in its space, and stops that session's turn from its Stop", async () => {
    // THE MUTANT: Stop interrupts the session on screen rather than the row's.
    const { api, store } = await mount();
    fireEvent.click(within(section()).getByRole("button", { name: "Stop Schema" }));
    await waitFor(() => expect(api.calls).toContain("interrupt:schema"));
    // A lead resting while its sub-agents work has no turn of its own to stop.
    expect(within(section()).queryByRole("button", { name: "Stop Lead" })).toBeNull();
    fireEvent.click(within(section()).getByRole("button", { name: /^Schema in Homework/ }));
    await waitFor(() => expect(store.getState().activeSpaceId).toBe("s2"));
  });
});

describe("the Running clock", () => {
  it("reads seconds, then minutes, then hours, and moves only when its label would change", () => {
    expect([runningFor(12_400), runningFor(4 * 60_000 + 59_000), runningFor(63 * 60_000)]).toEqual(["12s", "4m", "1h 3m"]);
    // Under a minute: the next second. Past it: the next minute of whichever turns over first.
    expect(nextRunningTick([0], 12_400)).toBe(600);
    expect(nextRunningTick([0, -50_000], 4 * 60_000 + 10_000)).toBe(50_000);
  });
});
