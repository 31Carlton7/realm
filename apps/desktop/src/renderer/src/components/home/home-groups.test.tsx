import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { sessionEvent, type Session } from "@realm/contracts";
import { HomeGroups } from "./HomeGroups";
import { StoreContext, createAppStore } from "../../state/store";
import { fakeApi, item, profile, session, space } from "../../state/store.test-fakes";

/**
 * The home under a fresh prompter (4.0): Needs your OK, Working on it, Ready for you, from every space
 * of the profile on screen. Every test names the one-line change that would make it fail.
 */

beforeEach(() => { vi.stubGlobal("ResizeObserver", class { observe() {} disconnect() {} unobserve() {} }); });
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

const permission = (sessionId: string, requestId: string, toolName: string, input: Record<string, unknown>, title: string) =>
  ({ seq: 1, sessionId, event: sessionEvent("permission_request", { requestId, toolName, input, title, suggestions: [] }) });

type Seed = { id: string; space: string; title?: string; session?: Partial<Session> };

/** Work (profile Me) holds Main and Side; Elsewhere is another profile's. */
async function mount(seeds: Seed[], over: { events?: Record<string, ReturnType<typeof permission>[]> } = {}) {
  const all: Seed[] = [{ id: "here", space: "s1", title: "Fresh" }, ...seeds];
  const items: Record<string, ReturnType<typeof item>[]> = { s1: [], s2: [], s3: [] };
  for (const s of all) items[s.space]!.push(item(`i-${s.id}`, s.space, { kind: "session", refId: s.id, title: s.title ?? s.id }));
  const api = fakeApi({
    profiles: [profile("p1", "Me"), profile("p2", "Other")],
    spaces: [space("s1", "p1", "Main"), space("s2", "p1", "Side"), space("s3", "p2", "Elsewhere")],
    items,
    sessions: all.map((s) => session(s.id, s.space, { title: s.title ?? s.id, ...s.session })),
    sessionEvents: over.events ?? {},
  });
  const store = createAppStore(api);
  await store.getState().boot();
  await store.getState().refreshAllItems();
  await store.getState().openItem("i-here");
  const view = render(<StoreContext.Provider value={store}><HomeGroups /></StoreContext.Provider>);
  return { api, store, view };
}

const group = (name: string) => screen.queryByRole("region", { name });
const rowNames = (name: string) => within(group(name)!).getAllByRole("button", { name: / — / }).map((b) => b.getAttribute("aria-label"));

const CODEX_RUN = permission("build", "r1", "exec_command", { command: "pnpm test", cwd: "/tmp" }, "I need to run the test suite to check the fix");
const CODEX_PATCH = permission("patch", "r2", "apply_patch", { itemId: "item-7", grantRoot: null }, "Apply these edits?");

const EVERY_STATE: Seed[] = [
  { id: "build", space: "s1", title: "Fix the login bug", session: { agentKind: "codex", status: "waiting_permission", updatedAt: 1 } },
  { id: "patch", space: "s2", title: "Tidy the README", session: { agentKind: "codex", status: "waiting_permission", updatedAt: 2 } },
  { id: "broke", space: "s1", title: "Deploy preview", session: { status: "error", lastEventSeq: 4, seenSeq: 0, updatedAt: 3 } },
  { id: "run", space: "s1", title: "Write the tests", session: { status: "running" } },
  { id: "done", space: "s2", title: "Draft the post", session: { status: "idle", lastEventSeq: 6, seenSeq: 2, activityAt: 50 } },
  { id: "read", space: "s1", title: "Already read", session: { status: "idle", lastEventSeq: 2, seenSeq: 2 } },
  { id: "kid-ask", space: "s1", title: "Child asking", session: { status: "waiting_permission", dispatchedBy: { kind: "agent_run", sessionId: "run" } } },
  { id: "kid-run", space: "s1", title: "Child working", session: { status: "running", dispatchedBy: { kind: "agent_run", sessionId: "run" } } },
  { id: "kid-done", space: "s1", title: "Child done", session: { status: "idle", lastEventSeq: 5, seenSeq: 1, dispatchedBy: { kind: "agent_run", sessionId: "run" } } },
  { id: "away", space: "s3", title: "Other profile", session: { status: "waiting_permission" } },
];
const EVENTS = { build: [CODEX_RUN], patch: [CODEX_PATCH], "kid-ask": [permission("kid-ask", "r3", "Bash", { command: "ls" }, "ls")] };

describe("the home's groups", () => {
  it("fills each group from the sessions in that state, across the profile's spaces and no other", async () => {
    // THE MUTANTS: Needs your OK also takes running sessions; Ready takes a session already read; the
    // other profile's waiting session joins.
    await mount(EVERY_STATE, { events: EVENTS });
    await waitFor(() => expect(rowNames("Needs your OK")).toEqual([
      "Fix the login bug in Main — Codex wants to run pnpm test",
      "Tidy the README in Side — Codex wants your OK",
      "Deploy preview in Main — Fake agent stopped, something went wrong",
    ]));
    expect(rowNames("Working on it")).toEqual(["Write the tests in Main — Fake agent working"]);
    expect(rowNames("Ready for you")).toEqual([expect.stringMatching(/^Draft the post in Side — Fake agent finished/)]);
  });

  it("never gives a sub-agent a row of its own", async () => {
    // THE MUTANT: children are not excluded, and "Child asking" / "Child working" / "Child done" appear.
    await mount(EVERY_STATE, { events: EVENTS });
    const region = screen.getByRole("region", { name: "What's waiting" });
    await waitFor(() => expect(within(region).getAllByRole("button", { name: / — / })).toHaveLength(5));
    expect(region.textContent).not.toMatch(/Child/);
  });

  it("shows the command a Codex Allow would run, not the agent's reason, and offers no Allow where the request names nothing", async () => {
    // THE MUTANTS: the row prints the request's title ("I need to run the test suite…"), or the
    // apply_patch row, whose request carries no file, still offers to answer in place.
    await mount(EVERY_STATE, { events: EVENTS });
    const needs = () => group("Needs your OK")!;
    await waitFor(() => expect(within(needs()).getByText("pnpm test").tagName).toBe("CODE"));
    expect(needs().textContent).not.toContain("I need to run the test suite");
    expect(within(needs()).getByRole("button", { name: "Answer Fix the login bug here" })).toBeTruthy();
    expect(within(needs()).queryByRole("button", { name: "Answer Tidy the README here" })).toBeNull();
  });

  it("opens a row's session in its own space", async () => {
    // THE MUTANT: a row that opens nothing, or opens it in the space on screen.
    const { store } = await mount(EVERY_STATE, { events: EVENTS });
    await waitFor(() => expect(group("Needs your OK")).toBeTruthy());
    fireEvent.click(within(group("Needs your OK")!).getByRole("button", { name: /^Tidy the README in Side/ }));
    await waitFor(() => expect(store.getState().activeSpaceId).toBe("s2"));
  });

  it("shows three rows, then Show all with the whole group's count, opening the rest in place", async () => {
    // THE MUTANTS: "Show all" counts only the hidden rows ("Show all 2"), or opens nothing.
    const runners = ["a", "b", "c", "d", "e"].map((id): Seed => ({ id, space: "s1", title: `Job ${id}`, session: { status: "running" } }));
    await mount(runners);
    const working = () => group("Working on it")!;
    expect(within(working()).getAllByRole("button", { name: / — / })).toHaveLength(3);
    fireEvent.click(within(working()).getByRole("button", { name: "Show all 5" }));
    expect(within(working()).getAllByRole("button", { name: / — / })).toHaveLength(5);
    expect(within(working()).getByRole("button", { name: "Show fewer" })).toBeTruthy();
  });

  it("draws no group that is empty, and nothing at all when every group is", async () => {
    // THE MUTANTS: a heading over an empty group; an empty region under the landing.
    const { view } = await mount([{ id: "run", space: "s1", session: { status: "running" } }]);
    expect(group("Working on it")).toBeTruthy();
    expect(group("Needs your OK")).toBeNull();
    expect(group("Ready for you")).toBeNull();
    cleanup();
    const quiet = await mount([{ id: "read", space: "s1", session: { status: "idle", lastEventSeq: 2, seenSeq: 2 } }]);
    expect(quiet.view.container.innerHTML).toBe("");
    void view;
  });

  it("draws no group under Just the ask box", async () => {
    // THE MUTANT: the setting is ignored, and the old landing grows the groups anyway.
    const { store, view } = await mount(EVERY_STATE, { events: EVENTS });
    await waitFor(() => expect(group("Needs your OK")).toBeTruthy());
    await act(() => store.getState().setHome("greeting"));
    expect(view.container.innerHTML).toBe("");
  });
});
