import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { sessionEvent, type DelegatedProgress, type Session } from "@realm/contracts";
import { HomeGroups } from "./HomeGroups";
import { StoreContext, createAppStore } from "../../state/store";
import { fakeApi, item, profile, session, space } from "../../state/store.test-fakes";
import type { PendingPermission } from "../../panes/session/transcript-model";
import { ROW_ALLOW_MAX, progressWords, rowCanAllow, summaryOf } from "./home-model";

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
async function mount(seeds: Seed[], over: {
  events?: Record<string, ReturnType<typeof permission>[]>;
  /** A checklist count on a session's list row, as the server sends it for a running session. */
  progress?: Record<string, DelegatedProgress>;
  respondFails?: boolean;
} = {}) {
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
  const list = api.listAllSessions;
  api.listAllSessions = async (profileId) => (await list(profileId)).map((r) => (over.progress?.[r.id] ? { ...r, progress: over.progress[r.id] } : r));
  if (over.respondFails) api.respondPermission = async () => { throw new Error("the session is gone"); };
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
    await mount([{ id: "run", space: "s1", session: { status: "running" } }]);
    expect(group("Working on it")).toBeTruthy();
    expect(group("Needs your OK")).toBeNull();
    expect(group("Ready for you")).toBeNull();
    cleanup();
    const { view } = await mount([{ id: "read", space: "s1", session: { status: "idle", lastEventSeq: 2, seenSeq: 2 } }]);
    expect(view.container.innerHTML).toBe("");
  });

  it("draws no group under Just the ask box", async () => {
    // THE MUTANT: the setting is ignored, and the old landing grows the groups anyway.
    const { store, view } = await mount(EVERY_STATE, { events: EVENTS });
    await waitFor(() => expect(group("Needs your OK")).toBeTruthy());
    await act(() => store.getState().setHome("greeting"));
    expect(view.container.innerHTML).toBe("");
  });

  it("draws no Allow and no progress under Just the ask box", async () => {
    // THE MUTANT: the setting is read by the groups but not by the row's answer or its words.
    const { store, view } = await mount(EVERY_STATE, { events: EVENTS, progress: { run: { seq: 9, done: 3, total: 7 } } });
    await waitFor(() => expect(screen.getByRole("button", { name: "Allow" })).toBeTruthy());
    await act(() => store.getState().setHome("greeting"));
    expect(screen.queryByRole("button", { name: "Allow" })).toBeNull();
    expect(view.container.textContent).not.toContain("3 of 7 done");
  });
});

const req = (toolName: string, input: Record<string, unknown>, extra: Partial<PendingPermission> = {}): PendingPermission =>
  ({ requestId: "r", toolName, input, title: toolName, ...extra });

describe("which rows answer themselves", () => {
  it("answers a short one-line command on the row, and nothing it cannot show whole", () => {
    // THE MUTANTS: the newline is ignored (a two-line command gets an Allow beside its first line);
    // the limit is dropped; a plan or a question gets a row Allow.
    expect(rowCanAllow(req("Bash", { command: "pnpm test" }))).toBe(true);
    expect(rowCanAllow(req("Bash", { command: "cd web\npnpm test" }))).toBe(false);
    expect(rowCanAllow(req("Bash", { command: "x".repeat(ROW_ALLOW_MAX) }))).toBe(true);
    expect(rowCanAllow(req("Bash", { command: "x".repeat(ROW_ALLOW_MAX + 1) }))).toBe(false);
    expect(rowCanAllow(req("Edit", { file_path: "/repo/src/app.ts", old_string: "a", new_string: "b" }))).toBe(false);
    expect(rowCanAllow(req("Write", { file_path: "/repo/src/app.ts", content: "a" }))).toBe(false);
    expect(rowCanAllow(req("Edit", { file_path: `/repo/${"deep/".repeat(12)}app.ts`, old_string: "a", new_string: "b" }))).toBe(false);
    expect(rowCanAllow(req("ExitPlanMode", { plan: "1. Do it" }))).toBe(false);
    expect(rowCanAllow(req("AskUserQuestion", { questions: [{ question: "Which?", header: "Pick", multiSelect: false, options: [{ label: "A" }, { label: "B" }] }] }))).toBe(false);
    expect(rowCanAllow(req("apply_patch", { itemId: "item-7", grantRoot: null }))).toBe(false);
  });

  it("leaves a request that also grants a folder to write in to its card, which says so", () => {
    expect(rowCanAllow(req("exec_command", { command: "pnpm test" }, { writeRoot: "/repo" }))).toBe(false);
  });
});

describe("a row's line for a request it cannot answer", () => {
  const ONE_ROW: Seed[] = [{ id: "build", space: "s1", title: "Check the web build", session: { status: "waiting_permission" } }];
  const line = () => group("Needs your OK")!.querySelector(".home-row-subject")?.textContent;

  it("cuts a command of several lines to its first, so it never reads as one command", async () => {
    // THE MUTANT: the lines are joined by the page's whitespace, "cd web pnpm test".
    await mount(ONE_ROW, { events: { build: [permission("build", "r1", "Bash", { command: "cd web\npnpm test" }, "Bash")] } });
    await waitFor(() => expect(line()).toBe("cd web …"));
    expect(group("Needs your OK")!.textContent).not.toContain("cd web pnpm test");
    expect(rowNames("Needs your OK")[0]).toContain("cd web …");
  });

  it("leaves a one-line command as it is", async () => {
    // THE MUTANT: every command gets the ellipsis.
    await mount(ONE_ROW, { events: { build: [permission("build", "r1", "Bash", { command: "pnpm test --filter web ".repeat(4).trim() }, "Bash")] } });
    await waitFor(() => expect(line()).toBe("pnpm test --filter web ".repeat(4).trim()));
  });

  it("does not count trailing blank lines", () => {
    expect(summaryOf("pnpm test\n\n")).toBe("pnpm test");
    expect(summaryOf("cd web\r\npnpm test\n")).toBe("cd web …");
    expect(summaryOf("pnpm test")).toBe("pnpm test");
  });
});

describe("a row's Allow and Deny", () => {
  const ONE: Seed[] = [{ id: "build", space: "s1", title: "Fix the login bug", session: { agentKind: "codex", status: "waiting_permission" } }];
  const answer = () => screen.getByRole("group", { name: "Answer Fix the login bug" });

  it("shows the whole command the Codex request would run, never the agent's reason", async () => {
    // THE MUTANT: the row prints the request's title where the command goes.
    await mount(ONE, { events: { build: [CODEX_RUN] } });
    await waitFor(() => expect(within(answer()).getByText("pnpm test").tagName).toBe("CODE"));
    expect(group("Needs your OK")!.textContent).not.toContain("I need to run the test suite");
    // Every other answer stays on the card the chevron still opens.
    expect(within(answer()).queryByRole("button", { name: /always/i })).toBeNull();
    expect(screen.getByRole("button", { name: "Answer Fix the login bug here" })).toBeTruthy();
  });

  it("sends allow once for that request on Allow", async () => {
    // THE MUTANT: Allow sends Allow always, the card's next option.
    const { api } = await mount(ONE, { events: { build: [CODEX_RUN] } });
    await waitFor(() => expect(answer()).toBeTruthy());
    fireEvent.click(within(answer()).getByRole("button", { name: "Allow" }));
    await waitFor(() => expect(api.calls).toContain("respondPermission:build:r1:allow"));
    expect(api.calls.filter((c) => c.startsWith("respondPermission"))).toEqual(["respondPermission:build:r1:allow"]);
  });

  it("sends deny on Deny", async () => {
    const { api } = await mount(ONE, { events: { build: [CODEX_RUN] } });
    await waitFor(() => expect(answer()).toBeTruthy());
    fireEvent.click(within(answer()).getByRole("button", { name: "Deny" }));
    await waitFor(() => expect(api.calls).toContain("respondPermission:build:r1:deny"));
  });

  it("says so in plain words when the answer could not be sent, and keeps its buttons", async () => {
    // THE MUTANT: a failed send is swallowed, or leaves the buttons dead.
    await mount(ONE, { events: { build: [CODEX_RUN] }, respondFails: true });
    await waitFor(() => expect(answer()).toBeTruthy());
    fireEvent.click(within(answer()).getByRole("button", { name: "Allow" }));
    await waitFor(() => expect(within(answer()).getByRole("alert").textContent).toBe("Realm couldn't send your answer. Try again."));
    expect((within(answer()).getByRole("button", { name: "Allow" }) as HTMLButtonElement).disabled).toBe(false);
  });

  it("answers on the row only when one request is waiting", async () => {
    // THE MUTANT: the one-request check is dropped, and Allow on the row answers only the first of two.
    await mount(ONE, { events: { build: [permission("build", "r1", "Bash", { command: "pnpm test" }, "Bash"), { ...permission("build", "r2", "Bash", { command: "pnpm build" }, "Bash"), seq: 2 }] } });
    await waitFor(() => expect(screen.getByRole("button", { name: "Answer Fix the login bug here" })).toBeTruthy());
    expect(screen.queryByRole("group", { name: "Answer Fix the login bug" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Allow" })).toBeNull();
    cleanup();
    await mount(ONE, { events: { build: [permission("build", "r1", "Bash", { command: "pnpm test" }, "Bash")] } });
    await waitFor(() => expect(screen.getByRole("group", { name: "Answer Fix the login bug" })).toBeTruthy());
  });

  it("keeps a long command on the card the chevron opens", async () => {
    const long = permission("build", "r1", "Bash", { command: `pnpm vitest run ${"apps/desktop/src/".repeat(4)}home.test.tsx` }, "Run the tests");
    await mount(ONE, { events: { build: [long] } });
    await waitFor(() => expect(screen.getByRole("button", { name: "Answer Fix the login bug here" })).toBeTruthy());
    expect(screen.queryByRole("group", { name: "Answer Fix the login bug" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Allow" })).toBeNull();
  });
});

describe("how far a running row has got", () => {
  const RUN: Seed[] = [{ id: "run", space: "s1", title: "Write the tests", session: { status: "running" } }];
  const line = () => rowNames("Working on it")[0];
  const todo = (seq: number, statuses: string[], parentToolUseId: string | null = null) => ({
    seq, sessionId: "run", ephemeral: false,
    event: sessionEvent("tool_call", { toolUseId: `t${seq}`, name: "TodoWrite", parentToolUseId,
      input: { todos: statuses.map((status, i) => ({ content: `Step ${i}`, status, activeForm: `Doing step ${i}` })) } }),
  });

  it("reads a checklist written before this window opened from the session list", async () => {
    // THE MUTANT: the list's count is not seeded into the window, and a reload drops it.
    await mount(RUN, { progress: { run: { seq: 4, done: 3, total: 7 } } });
    expect(line()).toBe("Write the tests in Main — Fake agent 3 of 7 done");
  });

  it("keeps when it started with no checklist, an empty one, or one finished", async () => {
    await mount(RUN);
    expect(line()).toBe("Write the tests in Main — Fake agent working");
    cleanup();
    await mount(RUN, { progress: { run: { seq: 4, done: 0, total: 0 } } });
    expect(line()).toBe("Write the tests in Main — Fake agent working");
    expect([progressWords({ seq: 1, done: 0, total: 0 }), progressWords({ seq: 1, done: 7, total: 7 }), progressWords(undefined)]).toEqual([null, null, null]);
  });

  it("counts only the steps completed, from the agent's own list and never a sub-agent's", async () => {
    // THE MUTANTS: a step in progress counts as done; a sub-agent's list is read as the lead's.
    const { store } = await mount(RUN);
    act(() => store.getState().applySessionEvent(todo(5, ["completed", "in_progress", "pending"])));
    expect(line()).toBe("Write the tests in Main — Fake agent 1 of 3 done");
    act(() => store.getState().applySessionEvent(todo(6, ["completed", "completed", "completed", "completed", "pending"], "sub-1")));
    expect(line()).toBe("Write the tests in Main — Fake agent 1 of 3 done");
  });
});
