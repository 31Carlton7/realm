import { afterEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { sessionEvent, type DelegatedChild, type SessionEvent } from "@realm/contracts";
import { StoreContext, createAppStore } from "../../state/store";
import { fakeApi, item, session, teammate } from "../../state/store.test-fakes";
import { forgetLookedFiles } from "../session/file-links";
import { forgetAllScroll } from "../scroll-memory";
import { reduceAll } from "../session/transcript-model";
import { SessionPane } from "../session/SessionPane";
import { SessionPlanSheet } from "../session/SessionSummary";
import { AgentsTab } from "./AgentsTab";
import { SubagentViewer } from "./SubagentViewer";

const NOW = Date.now();
const LEAD = session("se1", "s1", { title: "Parent", agentKind: "claude", model: "claude-opus-5-5" });
const LUNA = session("se2", "s1", { title: "Write the tests", agentKind: "codex", model: "gpt-6-luna", status: "running",
  environmentId: "env-wt", dispatchedBy: { sessionId: "se1", kind: "agent_run" } });
const FABLE = session("se3", "s1", { title: "Write the migration", agentKind: "claude", model: "claude-fable-5-1", dispatchedBy: { sessionId: "se1", kind: "agent_run" } });
const TAB = item("i20", "s1", { kind: "agents", title: "Agents", refId: "se1" });
const ITEMS = { s1: [item("i9", "s1", { kind: "session", title: "Parent", refId: "se1" }), TAB] };
const CHILDREN: DelegatedChild[] = [
  { session: LUNA, goal: "Write the tests", startedAt: NOW - 65_000, settledAt: null, outcome: null, report: null, activity: null },
  { session: FABLE, goal: "Write the migration", startedAt: NOW - 300_000, settledAt: NOW - 120_000, outcome: "done",
    report: "Added the column. **All 12 pass.**", activity: null },
];

const launch = (id: string, description: string, prompt = "", ts = NOW - 40_000) =>
  sessionEvent("tool_call", { toolUseId: id, name: "Task", input: { description, ...(prompt ? { prompt } : {}), subagent_type: "Explore" }, parentToolUseId: null }, ts);
const under = (parent: string, id: string, name: string, input: Record<string, unknown>) =>
  sessionEvent("tool_call", { toolUseId: id, name, input, parentToolUseId: parent });
const result = (id: string, content: string, isError = false) => sessionEvent("tool_result", { toolUseId: id, content, isError });

async function mount(over: { shown?: string; settings?: Record<string, unknown>; transcripts?: Record<string, SessionEvent[]>;
  status?: Record<string, "idle" | "running" | "waiting_permission">; children?: DelegatedChild[]; place?: number;
  /** Sessions whose transcript the window has not read yet, and a hook on the api before anything renders. */
  unread?: string[]; before?: (api: ReturnType<typeof fakeApi>, store: ReturnType<typeof createAppStore>) => void } = {}) {
  const api = fakeApi({ items: ITEMS, sessions: [LEAD, LUNA, FABLE], delegatedChildren: { se1: over.children ?? CHILDREN },
    delegatedRuns: { se1: [{ sessionId: "se2", startedAt: 0, detached: true, owned: true, place: over.place }] }, settings: over.settings });
  const store = createAppStore(api); await store.getState().boot();
  store.setState({
    transcripts: Object.fromEntries(Object.entries({ se1: [], se2: [], se3: [], ...over.transcripts }).filter(([id]) => !over.unread?.includes(id)).map(([id, evs]) => [id, { lastSeq: evs.length, t: reduceAll(evs) }])),
    sessionStatus: { se1: "idle", se2: "running", se3: "idle", ...over.status },
    environments: { "env-wt": { id: "env-wt", spaceId: "s1", path: "/r/wt/tests", branch: "realm/settings-tests", kind: "worktree", portBlockStart: null, createdAt: 0, updatedAt: 0 } },
  });
  await store.getState().openItem("i9");
  if (over.shown) await store.getState().openAgentsTab("se1", { childId: over.shown });
  over.before?.(api, store);
  const r = render(<StoreContext.Provider value={store}><AgentsTab item={TAB} visible /></StoreContext.Provider>);
  return { api, store, ...r };
}

const viewer = (name: string) => screen.findByRole("region", { name: `Sub-agent: ${name}` });

afterEach(() => cleanup());

describe("which sub-agent is showing", () => {
  it("remembers which one was showing, across a relaunch", async () => {
    const first = await mount({ shown: "se3" });
    await viewer("Write the migration");
    // Persisted on a debounce, as every other remembered piece of window state is.
    await waitFor(() => expect(first.api.calls.some((c) => c.startsWith("setSetting:ui.agentsShown"))).toBe(true), { timeout: 2000 });
    const stored = await first.api.getSetting("ui.agentsShown");
    expect(stored).toEqual({ se1: "se3" });
    cleanup();
    // Mutant: keep it in memory only — the restored tab opens on the overview.
    await mount({ settings: { "ui.agentsShown": stored } });
    expect(await viewer("Write the migration")).toBeInTheDocument();
  });

  it("an id that names nothing any more says it is gone, and its Back goes to all of them", async () => {
    const { store } = await mount({ settings: { "ui.agentsShown": { se1: "gone" } } });
    const view = await screen.findByRole("region", { name: "Sub-agent" });
    // THE MUTANT: the lookup left pending once both reads have answered, a loader that spins on.
    expect(await within(view).findByRole("heading", { name: "This sub-agent is gone" })).toBeInTheDocument();
    expect(view).toHaveTextContent("It isn't in its session anymore.");
    expect(within(view).queryByRole("status", { name: "Finding this sub-agent" })).toBeNull();
    fireEvent.click(within(view).getByText("Back to sub-agents", { selector: ".empty-state button" }));
    await waitFor(() => expect(store.getState().agentsShown.se1).toBeUndefined());
    expect(await screen.findByRole("heading", { name: /^Sub-agents/ })).toBeInTheDocument();
  });
});

describe("a sub-agent waiting its turn", () => {
  it("shows its brief and its place, can be stopped, and becomes its log when it begins", async () => {
    const { api, store } = await mount({ shown: "se2", status: { se2: "idle" }, place: 1 });
    const view = await viewer("Write the tests");
    expect(view.querySelector(".subagent-status-pill")).toHaveTextContent(/^Waiting for the Mac · next in line$/);
    // THE MUTANT: its empty log drawn, a blank page under a head that says it is waiting.
    expect(within(view).getByRole("region", { name: "What it was asked" })).toHaveTextContent("Write the tests");
    expect(view).toHaveTextContent("It starts by itself when its turn comes.");
    fireEvent.click(within(view).getByRole("button", { name: "Stop Write the tests" }));
    await waitFor(() => expect(api.calls).toContain("interrupt:se2"));

    act(() => store.setState({ sessionStatus: { ...store.getState().sessionStatus, se2: "running" }, delegatedRuns: { se1: [{ sessionId: "se2", startedAt: Date.now(), detached: true, owned: true }] } }));
    expect(view).not.toHaveTextContent("It starts by itself");
    expect(view.querySelector(".subagent-status-pill")).toHaveTextContent(/^Running/);
  });
});

describe("a tab restored on a sub-agent the window has not found yet", () => {
  /** The lead's transcript is read after the tab is drawn, and held in flight, as at launch. */
  const restore = (events: SessionEvent[]) => mount({ settings: { "ui.agentsShown": { se1: "t1" } }, unread: ["se1"], before: (api) => {
    api.data.sessionEvents.se1 = events.map((event, i) => ({ seq: i + 1, sessionId: "se1", event }));
    api.delays["sessionEvents:se1"] = 60;
  } });

  it("shows the log's loader in the body while it is looked up, then the sub-agent once it is found", async () => {
    await restore([launch("t1", "Audit the mapper")]);
    const view = await screen.findByRole("region", { name: "Sub-agent" });
    // THE MUTANT: render nothing while the lookup is pending, the blank body this replaces.
    const loading = within(view).getByRole("status", { name: "Finding this sub-agent" });
    expect(loading).toHaveClass("subagent-view-loading");
    expect(loading.closest(".subagent-view-body")).not.toBeNull();
    expect(loading.querySelector(".spinner")).toHaveAttribute("data-size", "32");
    expect(within(view).getByRole("button", { name: "Back to sub-agents" })).toBeInTheDocument();
    const found = await viewer("Audit the mapper");
    expect(within(found).getByText("What it has done")).toBeInTheDocument();
    expect(screen.queryByRole("status", { name: "Finding this sub-agent" })).toBeNull();
  });

  it("says it is gone when the lead's transcript answers without it, and the loader goes", async () => {
    await restore([]);
    const view = await screen.findByRole("region", { name: "Sub-agent" });
    expect(within(view).getByRole("status", { name: "Finding this sub-agent" })).toBeInTheDocument();
    // THE MUTANT: fall back to the overview, so a restored tab on a deleted agent silently lands elsewhere.
    expect(await within(view).findByRole("heading", { name: "This sub-agent is gone" })).toBeInTheDocument();
    expect(within(view).queryByRole("status", { name: "Finding this sub-agent" })).toBeNull();
  });
});

describe("the viewer's crumb", () => {
  it("is a button that goes back as the chevron does", async () => {
    const { store } = await mount({ shown: "se3" });
    const head = (await viewer("Write the migration")).querySelector(".subagent-view-head") as HTMLElement;
    const crumb = within(head).getByRole("button", { name: "Sub-agents" });
    // Enter and Space activate a native <button> in the browser; jsdom has no default actions, so
    // what is held here is that it IS one, in the tab order, wired to the chevron's way back.
    expect(crumb.tagName).toBe("BUTTON");
    expect(crumb).toHaveAttribute("type", "button");
    expect(crumb.tabIndex).toBe(0);
    expect(crumb).toHaveClass("subagent-ghost");
    // THE MUTANT: the crumb left a span, or a button with no handler, so only the chevron goes back.
    fireEvent.click(crumb);
    await waitFor(() => expect(store.getState().agentsShown.se1).toBeUndefined());
    expect(await screen.findByRole("heading", { name: /^Sub-agents/ })).toBeInTheDocument();
    // And the chevron still does.
    await store.getState().openAgentsTab("se1", { childId: "se3" });
    fireEvent.click(within(await viewer("Write the migration")).getByRole("button", { name: "Back to sub-agents" }));
    await waitFor(() => expect(store.getState().agentsShown.se1).toBeUndefined());
  });
});

describe("a delegated sub-agent's viewer", () => {
  it("heads it with its state in words, its clock, its model and harness, and its branch", async () => {
    await mount({ shown: "se2" });
    const head = (await viewer("Write the tests")).querySelector(".subagent-view-head");
    expect(head).toHaveTextContent(/Write the tests.*Running.*1m \d+s.*(GPT-6 Luna|gpt-6-luna) on Codex.*realm\/settings-tests/);
  });

  it("draws its own transcript, live — what it says lands as it says it", async () => {
    const { store } = await mount({ shown: "se2", transcripts: { se2: [sessionEvent("user_message", { text: "Write the tests", attachments: [] })] } });
    const view = await viewer("Write the tests");
    act(() => store.getState().applySessionEvent({ sessionId: "se2", seq: 2, ephemeral: false,
      event: sessionEvent("assistant_text", { messageId: "m1", text: "Reading the settings page first." }) }));
    // Mutant: read the child's transcript once — a viewer of a working agent that never moves.
    await waitFor(() => expect(within(view).getByText("Reading the settings page first.")).toBeInTheDocument());
  });

  it("answers its request on the CHILD's session, and Escape there leaves without denying", async () => {
    const ask = [sessionEvent("permission_request", { requestId: "r9", toolName: "Bash", input: { command: "pnpm vitest run settings" }, title: "Allow Bash?", suggestions: [] })];
    const { api, store } = await mount({ shown: "se2", transcripts: { se2: ask }, status: { se2: "waiting_permission" } });
    const view = await viewer("Write the tests");
    // THE MUTANT: let the card take Escape as Deny, as it does in a session's own pane.
    fireEvent.keyDown(within(view).getByRole("button", { name: "Allow" }), { key: "Escape" });
    await waitFor(() => expect(store.getState().agentsShown.se1).toBeUndefined());
    expect(api.calls.some((c) => c.startsWith("respondPermission:"))).toBe(false);
    await store.getState().openAgentsTab("se1", { childId: "se2" });
    fireEvent.click(within(await viewer("Write the tests")).getByRole("button", { name: "Allow" }));
    // And the answer goes to the child, which is the session blocked on it.
    await waitFor(() => expect(api.calls).toContain("respondPermission:se2:r9:allow"));
  });

  it("groups reads and searches while the command and following read stay available in the ledger", async () => {
    const call = (id: string, name: string, input: Record<string, unknown>) =>
      sessionEvent("tool_call", { toolUseId: id, name, input, parentToolUseId: null });
    await mount({ shown: "se3", transcripts: { se3: [
      call("r1", "Read", { file_path: "schema.ts" }), result("r1", "schema"),
      call("r2", "Grep", { pattern: "column" }), result("r2", "found"),
      call("r3", "Bash", { command: "pnpm test" }), result("r3", "\x1b[32mTests  12 passed\x1b[0m \x1b[90m(12)\x1b[0m\n\x1b[31m71.4\x1b[0m\n[exit 0]"),
      call("r4", "Read", { file_path: "migration.ts" }), result("r4", "migration"),
    ] } });
    const ledger = within(await viewer("Write the migration"));
    expect(ledger.getByRole("button", { name: "2 tool calls" })).toHaveTextContent("Read 1 file, searched 1 time");
    expect(ledger.getByRole("button", { name: "Read tool call" })).toHaveTextContent("migration.ts");
    const command = ledger.getByRole("button", { name: "Bash tool call" });
    expect(command).toHaveTextContent("12 passed");
    fireEvent.click(command);
    expect(ledger.getByRole("button", { name: "Copy command" })).toBeInTheDocument();
    expect(ledger.getByText(/^Tests\s+12 passed$/)).toHaveClass("ok");
    expect(ledger.getByText("(12)")).toHaveClass("dim");
    expect(ledger.getByText("71.4")).toHaveClass("bad");
    expect(ledger.getByText("Exit 0")).toBeInTheDocument();
  });

  it("shows the report after the transcript once it has ended and draws none while it works", async () => {
    const { store } = await mount({ shown: "se3" });
    const done = await viewer("Write the migration");
    expect(within(done).getByRole("region", { name: "What it reported" })).toHaveTextContent("Added the column. All 12 pass.");
    const report = within(done).getByRole("region", { name: "What it reported" });
    expect(within(done).getByRole("log")).toContainElement(report);
    expect(report.nextElementSibling).toHaveClass("subagent-view-return");
    await store.getState().openAgentsTab("se1", { childId: "se2" });
    const working = await viewer("Write the tests");
    expect(within(working).queryByRole("region", { name: "What it reported" })).toBeNull();
  });
});

describe("a sub-agent's plan in the viewer", () => {
  const plan = sessionEvent("plan", { planId: "p1", text: "# Review the spec\n\nThe verdict, then the findings." });

  it.each([["finished", "se3", "Write the migration"], ["live", "se2", "Write the tests"]] as const)(
    "a %s child's plan opens in full, read from the CHILD's transcript", async (_, id, name) => {
      const { store } = await mount({ shown: id, transcripts: { [id]: [plan] } });
      const shown = await viewer(name);
      fireEvent.click(within(shown).getByRole("button", { name: "Expand plan" }));
      // The child's id, not the lead's: the lead's transcript holds no such plan, and the sheet would draw nothing.
      expect(store.getState().sheet).toEqual({ kind: "session-plan", sessionId: id, planId: "p1" });
      render(<StoreContext.Provider value={store}><SessionPlanSheet sessionId={id} planId="p1" /></StoreContext.Provider>);
      expect(await screen.findByRole("dialog", { name: "Review the spec" })).toHaveTextContent("The verdict, then the findings.");
    });

  it("opens a finished child's plan read only, and a normal session's with Implement this plan", async () => {
    // THE MUTANT: no read-only branch. Implement on a Done child sends it a message, resuming it around its lead.
    const { store } = await mount({ shown: "se3", transcripts: { se3: [plan], se1: [plan] } });
    const wrap = (id: string) => <StoreContext.Provider value={store}><SessionPlanSheet sessionId={id} planId="p1" /></StoreContext.Provider>;
    const child = render(wrap("se3"));
    expect(await screen.findByRole("dialog", { name: "Review the spec" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Implement this plan" })).toBeNull();
    child.unmount();
    render(wrap("se1"));
    expect(await screen.findByRole("button", { name: "Implement this plan" })).toBeInTheDocument();
  });

  it("offers Implement this plan on a delegated child that is waiting on that plan's request", async () => {
    // THE MUTANT: `readOnly = delegated`, dropping the waiting exception; the request then has no way to be approved.
    const ask = sessionEvent("permission_request", { requestId: "exit", toolName: "ExitPlanMode", input: {}, title: "Ready to code?", suggestions: [] });
    const { store } = await mount({ shown: "se3", transcripts: { se3: [plan, ask] }, status: { se3: "waiting_permission" } });
    act(() => store.setState((s) => ({ sessions: { ...s.sessions, se3: { ...s.sessions["se3"]!, status: "waiting_permission" } } })));
    render(<StoreContext.Provider value={store}><SessionPlanSheet sessionId="se3" planId="p1" /></StoreContext.Provider>);
    const sheet = await screen.findByRole("dialog", { name: "Review the spec" });
    expect(within(sheet).getByRole("button", { name: "Implement this plan" })).toBeInTheDocument();
  });

  it("opens a review child's plan read only", async () => {
    // THE MUTANT: `review` dropped from CHILD_ORIGINS, so a reviewer's sheet offers to implement its plan.
    const { store } = await mount({ shown: "se3", transcripts: { se3: [plan] } });
    act(() => store.setState((s) => ({ sessions: { ...s.sessions, se3: { ...s.sessions["se3"]!, dispatchedBy: { sessionId: "se1", kind: "review" } } } })));
    render(<StoreContext.Provider value={store}><SessionPlanSheet sessionId="se3" planId="p1" /></StoreContext.Provider>);
    const sheet = await screen.findByRole("dialog", { name: "Review the spec" });
    expect(within(sheet).queryByRole("button", { name: "Implement this plan" })).toBeNull();
  });
});

describe("a delegated sub-agent's foot (#993)", () => {
  const field = (name: string) => screen.findByRole("textbox", { name: `Message ${name}` }) as Promise<HTMLInputElement>;

  it("keeps what was typed to each sub-agent, past switching to another and past the tab going", async () => {
    // THE MUTANT: the draft in the foot's own state — a sibling or a closed tab takes it with it.
    const { store, unmount } = await mount({ shown: "se2" });
    fireEvent.change(await field("Write the tests"), { target: { value: "Use the existing toggle" } });
    await store.getState().openAgentsTab("se1", { childId: "se3" });
    expect((await field("Write the migration")).value).toBe("");
    fireEvent.change(await field("Write the migration"), { target: { value: "Keep the old column" } });
    await store.getState().openAgentsTab("se1", { childId: "se2" });
    expect((await field("Write the tests")).value).toBe("Use the existing toggle");
    unmount();
    render(<StoreContext.Provider value={store}><AgentsTab item={TAB} visible /></StoreContext.Provider>);
    expect((await field("Write the tests")).value).toBe("Use the existing toggle");
    await store.getState().openAgentsTab("se1", { childId: "se3" });
    expect((await field("Write the migration")).value).toBe("Keep the old column");
  });

  it("sends the draft and clears it, for that sub-agent only", async () => {
    const { api, store } = await mount({ shown: "se2" });
    fireEvent.change(await field("Write the tests"), { target: { value: "Ship it" } });
    await store.getState().openAgentsTab("se1", { childId: "se3" });
    fireEvent.change(await field("Write the migration"), { target: { value: "Wait" } });
    await store.getState().openAgentsTab("se1", { childId: "se2" });
    fireEvent.keyDown(await field("Write the tests"), { key: "Enter" });
    await waitFor(() => expect(api.sent).toContainEqual(expect.objectContaining({ id: "se2", text: "Ship it" })));
    await waitFor(async () => expect((await field("Write the tests")).value).toBe(""));
    await store.getState().openAgentsTab("se1", { childId: "se3" });
    expect((await field("Write the migration")).value).toBe("Wait");
  });

  it("lays its state, Back and Stop on one row, Stop the prompter's own stop button", async () => {
    const { store } = await mount({ shown: "se2" });
    const view = await viewer("Write the tests");
    const row = view.querySelector(".subagent-view-return")!;
    // THE MUTANTS: the working line drawn on its own over Back, and Stop as a bare text control.
    expect(row).toHaveTextContent(/…\s*Back to Parent/);
    expect(view.querySelectorAll(".msg-working")).toHaveLength(1);
    expect(row.querySelector(".msg-working")).not.toBeNull();
    const stop = within(row as HTMLElement).getByRole("button", { name: "Stop Write the tests" });
    expect(stop).toHaveClass("composer-send");
    expect(stop).toHaveAttribute("data-state", "stop");
    expect(view.querySelector(".subagent-view-foot")!.textContent).not.toMatch(/Stop/);
    await store.getState().openAgentsTab("se1", { childId: "se3" });
    const done = await viewer("Write the migration");
    expect(done.querySelector(".subagent-view-return .msg-working")).toBeNull();
    expect(within(done).queryByRole("button", { name: /^Stop/ })).toBeNull();
  });

  it("shows the loader while its log is read, and no closing row until there is a log", async () => {
    const { store } = await mount({ shown: "se2", unread: ["se2"], before: (api) => { api.delays["sessionEvents:se2"] = 60; } });
    const view = await viewer("Write the tests");
    expect(within(view).getByRole("status", { name: "Reading its log" }).querySelector(".spinner")).not.toBeNull();
    // THE MUTANT: the closing row drawn bare in the body before the transcript that holds it.
    expect(view.querySelector(".subagent-view-return")).toBeNull();
    expect(view).not.toHaveTextContent(/Back to Parent/);
    // Stop stays in reach, in the head, while there is no row to carry it.
    const stop = within(view.querySelector(".subagent-view-head") as HTMLElement).getByRole("button", { name: "Stop Write the tests" });
    expect(stop).toHaveAttribute("data-state", "stop");
    await waitFor(() => expect(store.getState().transcripts.se2).toBeDefined());
    expect(await within(view).findByRole("log", { name: "Transcript" })).toBeInTheDocument();
    expect(within(view).queryByRole("status", { name: "Reading its log" })).toBeNull();
    expect(view.querySelector(".subagent-view-body")).toHaveAttribute("data-arriving");
    expect(view.querySelector(".subagent-view-return")).toHaveTextContent(/Back to Parent/);
    expect(within(view.querySelector(".subagent-view-head") as HTMLElement).queryByRole("button", { name: /^Stop/ })).toBeNull();
  });

  it("opens a log already read without the arrival's rise", async () => {
    await mount({ shown: "se2" });
    const view = await viewer("Write the tests");
    expect(view.querySelector(".subagent-view-body")).not.toHaveAttribute("data-arriving");
  });

  it("says a failed read with Try again, which reads it again", async () => {
    let fail = true;
    const quiet = vi.spyOn(console, "error").mockImplementation(() => {});
    const { api } = await mount({ shown: "se2", unread: ["se2"], before: (a) => {
      const tail = a.sessionTail.bind(a);
      a.sessionTail = async (...args) => { if (fail && args[0] === "se2") throw new Error("socket closed"); return tail(...args); };
    } });
    const view = await viewer("Write the tests");
    const again = await within(view).findByRole("button", { name: "Try again" });
    expect(view).toHaveTextContent("Couldn't read its log");
    expect(within(view).queryByRole("status", { name: "Reading its log" })).toBeNull();
    expect(view.querySelector(".subagent-view-return")).toBeNull();
    const reads = () => api.calls.filter((c) => c === "sessionTail:se2").length;
    const before = reads();
    fail = false;
    fireEvent.click(again);
    await waitFor(() => expect(reads()).toBe(before + 1));
    expect(await within(view).findByRole("log", { name: "Transcript" })).toBeInTheDocument();
    expect(within(view).queryByRole("button", { name: "Try again" })).toBeNull();
    quiet.mockRestore();
  });

  it("lets the rise play once: a tab shown again does not replay it", async () => {
    await mount({ shown: "se2", unread: ["se2"] });
    const view = await viewer("Write the tests");
    const body = view.querySelector(".subagent-view-body") as HTMLElement;
    const wrap = (await within(view).findByRole("log", { name: "Transcript" })).closest(".transcript-wrap") as HTMLElement;
    expect(body).toHaveAttribute("data-arriving");
    // A message's own entrance ending inside the log is not the log's.
    fireEvent.animationEnd(wrap.querySelector(".transcript-col") as HTMLElement);
    expect(body).toHaveAttribute("data-arriving");
    // THE MUTANT: data-arriving kept for the viewer's life, so every return to a hidden tab, which
    // restarts its CSS animation, raised the log again.
    fireEvent.animationEnd(wrap);
    expect(body).not.toHaveAttribute("data-arriving");
  });

  it("says a failed read when it joined one already on its way that fails", async () => {
    const quiet = vi.spyOn(console, "error").mockImplementation(() => {});
    let fail = true;
    let first: Promise<void> | null = null;
    // A waiting sub-agent's card (ApprovalStack) reads its log before the viewer opens it.
    await mount({ shown: "se2", unread: ["se2"], before: (a, store) => {
      const tail = a.sessionTail.bind(a);
      a.sessionTail = async (...args) => {
        await new Promise((r) => setTimeout(r, 40));
        if (fail && args[0] === "se2") throw new Error("socket closed");
        return tail(...args);
      };
      first = store.getState().openSession("se2").catch(() => {});
    } });
    const view = await viewer("Write the tests");
    expect(within(view).getByRole("status", { name: "Reading its log" })).toBeInTheDocument();
    // THE MUTANT: the viewer's open, deduped onto that read, returned at once and never heard it fail.
    expect(await within(view).findByRole("button", { name: "Try again" })).toBeInTheDocument();
    expect(within(view).queryByRole("status", { name: "Reading its log" })).toBeNull();
    await first;
    fail = false;
    fireEvent.click(within(view).getByRole("button", { name: "Try again" }));
    expect(await within(view).findByRole("log", { name: "Transcript" })).toBeInTheDocument();
    quiet.mockRestore();
  });

  it("joins a read already on its way that succeeds, with no failure on the way", async () => {
    await mount({ shown: "se2", unread: ["se2"], before: (a, store) => {
      a.delays["sessionEvents:se2"] = 800;
      void store.getState().openSession("se2");
    } });
    const view = await viewer("Write the tests");
    await act(() => new Promise((r) => setTimeout(r, 10)));
    // THE MUTANT: an open that comes back with no log yet taken as a failed one.
    expect(within(view).queryByRole("button", { name: "Try again" })).toBeNull();
    expect(within(view).getByRole("status", { name: "Reading its log" })).toBeInTheDocument();
    expect(await within(view).findByRole("log", { name: "Transcript" }, { timeout: 4_000 })).toBeInTheDocument();
    expect(within(view).queryByRole("button", { name: "Try again" })).toBeNull();
  });

  it("keeps a finished sub-agent's report under a failed read", async () => {
    const quiet = vi.spyOn(console, "error").mockImplementation(() => {});
    await mount({ shown: "se3", unread: ["se3"], before: (a) => {
      a.sessionTail = async () => { throw new Error("socket closed"); };
    } });
    const view = await viewer("Write the migration");
    await within(view).findByRole("button", { name: "Try again" });
    // THE MUTANT: the report, which came with its record and not its log, hidden behind the error.
    const report = within(view).getByRole("region", { name: "What it reported" });
    expect(report).toHaveTextContent("Added the column. All 12 pass.");
    expect(view.querySelector(".subagent-view-failed > .empty-state + .subagent-view-result")).toBe(report);
    expect(view.querySelector(".subagent-view-return")).toBeNull();
    quiet.mockRestore();
  });

  it("wears the session prompter's dock and card, not a full-width box of its own", async () => {
    // THE MUTANT: the old bare compose row, as wide as the pane.
    await mount({ shown: "se2" });
    const input = await field("Write the tests");
    const card = input.closest(".subagent-view-compose")!;
    expect(card).toHaveClass("composer");
    expect(card.parentElement).toHaveClass("composer-dock");
    expect(card.parentElement).toHaveAttribute("data-layout", "lifted");
  });
});

describe("a sub-agent's log position (#993)", () => {
  let top = 0;
  const mine = (el: unknown) => el instanceof HTMLElement && el.classList.contains("transcript");
  const stage = () => {
    top = 0;
    Object.defineProperty(HTMLElement.prototype, "scrollHeight", { configurable: true, get() { return mine(this) ? 2000 : 0; } });
    Object.defineProperty(HTMLElement.prototype, "clientHeight", { configurable: true, get() { return mine(this) ? 400 : 0; } });
    Object.defineProperty(HTMLElement.prototype, "scrollTop", { configurable: true,
      get() { return mine(this) ? top : 0; }, set(v: number) { if (mine(this)) top = v; } });
  };
  afterEach(() => {
    forgetAllScroll();
    for (const k of ["scrollHeight", "clientHeight", "scrollTop"]) delete (HTMLElement.prototype as unknown as Record<string, unknown>)[k];
  });
  const log = (n: number) => Array.from({ length: n }, (_, i) => sessionEvent("assistant_text", { messageId: `m${i}`, text: `Line ${i}` }));
  const scrollTo = (view: HTMLElement, v: number) => { top = v; fireEvent.scroll(view.querySelector(".transcript")!); };

  it("comes back where it was left, per sub-agent, past a sibling and past the tab going", async () => {
    // THE MUTANT: no scroll key on the viewer's transcript — every return lands at the newest line.
    stage();
    const { store, unmount } = await mount({ shown: "se3", transcripts: { se2: log(30), se3: log(30) } });
    scrollTo(await viewer("Write the migration"), 300);
    top = 0; // each mount is a new box, parked at its top until the viewer places it
    await store.getState().openAgentsTab("se1", { childId: "se2" });
    scrollTo(await viewer("Write the tests"), 700);
    top = 0;
    await store.getState().openAgentsTab("se1", { childId: "se3" });
    await viewer("Write the migration");
    await waitFor(() => expect(top).toBe(300));
    unmount();
    top = 0;
    render(<StoreContext.Provider value={store}><AgentsTab item={TAB} visible /></StoreContext.Provider>);
    await viewer("Write the migration");
    await waitFor(() => expect(top).toBe(300));
    top = 0;
    await store.getState().openAgentsTab("se1", { childId: "se2" });
    await viewer("Write the tests");
    await waitFor(() => expect(top).toBe(700));
  });
});

describe("a harness sub-agent's viewer", () => {
  it("shows the calls it made, and not a call the lead made itself", async () => {
    /* THE MUTANT: list every tool call in the transcript. The viewer would report the lead's own
       work as the agent's, which is the one thing it exists to tell apart. */
    await mount({ shown: "t1", status: { se1: "running" }, transcripts: { se1: [
      launch("t1", "Audit the mapper", "Audit every mapper and report anything that drops a field."),
      under("t1", "c1", "Read", { file_path: "/repo/mapper.ts" }),
      sessionEvent("tool_call", { toolUseId: "p1", name: "Read", input: { file_path: "/repo/parent-only.ts" }, parentToolUseId: null }),
    ] } });
    const view = await viewer("Audit the mapper");
    expect(within(view).getByTitle("/repo/mapper.ts")).toBeInTheDocument();
    expect(within(view).queryByTitle("/repo/parent-only.ts")).toBeNull();
    expect(within(view).getByText("1 call")).toBeInTheDocument();
    // The brief in full, which the line in the transcript could only name.
    expect(within(view).getByText(/drops a field/)).toBeInTheDocument();
    expect(view.querySelector(".subagent-view-head")).toHaveTextContent(/Running.*Explore inside Claude/);
  });

  it("pins a blocking call's result as its report, and a background agent's launch receipt as nothing", async () => {
    const bg = [sessionEvent("tool_call", { toolUseId: "b1", name: "Agent", input: { description: "Runner game", run_in_background: true }, parentToolUseId: null }, NOW - 30_000),
      result("b1", "Async agent launched successfully."), sessionEvent("background_task", { toolUseId: "b1", status: "running" }, NOW - 29_000),
      sessionEvent("background_task", { toolUseId: "b1", status: "stopped" }, NOW - 5_000)];
    const { store } = await mount({ shown: "t1", transcripts: { se1: [launch("t1", "Audit the mapper"), result("t1", "Two mappers drop `ts`."), ...bg] } });
    expect(within(await viewer("Audit the mapper")).getByRole("region", { name: "What it reported" })).toHaveTextContent("Two mappers drop ts.");
    await store.getState().openAgentsTab("se1", { childId: "b1" });
    // Mutant: pin any result — "Async agent launched successfully." would read as what it found.
    expect(within(await viewer("Runner game")).queryByRole("region", { name: "What it reported" })).toBeNull();
  });

  it("draws no report for a result that is only the CLI's tools-used line", async () => {
    await mount({ shown: "t1", transcripts: { se1: [launch("t1", "Audit the mapper"), result("t1", "  <tools-used-before-summary>Read, Bash</tools-used-before-summary>\n  \n  ")] } });
    // Mutant: pin any result that exists. The row would stand there with nothing in it.
    expect(within(await viewer("Audit the mapper")).queryByRole("region", { name: "What it reported" })).toBeNull();
  });

  it("answers a request one of its calls is waiting on, on the lead's session that holds it", async () => {
    const { api } = await mount({ shown: "t1", status: { se1: "waiting_permission" }, transcripts: { se1: [
      launch("t1", "Audit the mapper"),
      under("t1", "c1", "Bash", { command: "pnpm vitest run mapper" }),
      sessionEvent("permission_request", { requestId: "r1", toolName: "Bash", input: { command: "pnpm vitest run mapper" }, title: "Allow Bash?", suggestions: [] }),
    ] } });
    fireEvent.click(within(await viewer("Audit the mapper")).getByRole("button", { name: "Allow" }));
    await waitFor(() => expect(api.calls).toContain("respondPermission:se1:r1:allow"));
  });
});

describe("where the viewer has nothing to draw", () => {
  it("says so as an empty state whose Back goes to all of them", async () => {
    // A launching call this transcript no longer holds: the viewer outlived the compaction that dropped it.
    const { store } = await mount({ shown: "t1", transcripts: { se1: [launch("t1", "Audit the mapper")] } });
    cleanup();
    render(<StoreContext.Provider value={store}><SubagentViewer leadId="se1" shown={{ kind: "harness", id: "gone" }} /></StoreContext.Provider>);
    const view = await viewer("Sub-agent");
    expect(within(view).getByRole("heading", { name: "Nothing left to show" })).toBeInTheDocument();
    // Mutant: the bare line with no way out but the head's chevron.
    const back = within(view).getByText("Back to sub-agents", { selector: ".empty-state button" });
    // The owner, 12-05: the empty view's one action is the primary button other empty states use.
    expect(back).toHaveClass("btn", "primary");
    fireEvent.click(back);
    await waitFor(() => expect(store.getState().agentsShown.se1).toBeUndefined());
  });
});

describe("who a brief is from", () => {
  it("leads a teammate's name with its mark, starred when it is the Lead", async () => {
    const captain = teammate("tm1", "s1", { name: "Release Captain", lead: true });
    const { store } = await mount({ shown: "t1", transcripts: { se1: [launch("t1", "Audit the mapper", "Audit every mapper.")] } });
    act(() => store.setState({ teammates: { s1: [captain] }, sessions: { ...store.getState().sessions, se1: { ...LEAD, title: "Ship 3.0", teammateId: "tm1" } } }));
    const from = (await viewer("Audit the mapper")).querySelector(".subagent-view-brief-from")!;
    // Mutant: the lead session's title in words alone, which names a chat rather than who sent it.
    expect(from).toHaveTextContent(/from\s*Release Captain$/);
    const mark = from.querySelector('svg[data-shape]');
    expect(mark).not.toBeNull();
    expect(mark!.querySelector("mask")).not.toBeNull();
  });
});

describe("the report's disclosure", () => {
  const toggle = (view: HTMLElement, name = "What it reported") => within(view).getByRole("button", { name });

  it("starts open, and its head opens and closes it, saying which with aria-expanded", async () => {
    await mount({ shown: "se3" });
    const view = await viewer("Write the migration");
    const head = toggle(view);
    const body = document.getElementById(head.getAttribute("aria-controls")!)!;
    expect(head).toHaveAttribute("aria-expanded", "true");
    expect(body).toHaveTextContent("Added the column. All 12 pass.");
    expect(body.querySelector("[inert]")).toBeNull();
    fireEvent.click(head);
    expect(head).toHaveAttribute("aria-expanded", "false");
    // Closed, its words leave the reading order and the keyboard, and the head keeps their first line.
    expect(body.querySelector(".subagent-view-result-clip")).toHaveAttribute("inert");
    expect(head).toHaveTextContent("Report" + "Added the column. All 12 pass.");
    fireEvent.click(head);
    expect(head).toHaveAttribute("aria-expanded", "true");
    expect(body.querySelector("[inert]")).toBeNull();
  });

  it("is a real button in the tab order, so the keyboard opens and closes it as it does any button", async () => {
    await mount({ shown: "se3" });
    const head = toggle(await viewer("Write the migration"));
    // Enter and Space activate a native <button> in the browser; jsdom has no default actions, so
    // what is held here is that it IS one, reachable, inside the heading that names the card.
    expect(head.tagName).toBe("BUTTON");
    expect(head).toHaveAttribute("type", "button");
    expect(head.tabIndex).toBe(0);
    expect(head.closest("h3")).toHaveTextContent("Report");
    head.focus();
    expect(head).toHaveFocus();
  });

  it("is remembered per sub-agent, past the tab: closed, it is closed when the tab comes back", async () => {
    const { store, unmount } = await mount({ shown: "se3" });
    fireEvent.click(toggle(await viewer("Write the migration")));
    await store.getState().openAgentsTab("se1", { childId: "se2" });
    await viewer("Write the tests");
    await store.getState().openAgentsTab("se1", { childId: "se3" });
    // THE MUTANT: keep the choice in the viewer, which remounts for each sub-agent — it comes back open.
    expect(toggle(await viewer("Write the migration"))).toHaveAttribute("aria-expanded", "false");
    // …and in the tab, which a closed tab takes with it.
    unmount();
    render(<StoreContext.Provider value={store}><AgentsTab item={TAB} visible /></StoreContext.Provider>);
    expect(toggle(await viewer("Write the migration"))).toHaveAttribute("aria-expanded", "false");
  });

  it("starts a long report closed, its first line in its head, and a short one open", async () => {
    // The owner: the report "needs to be able to open and close"; a screenful of it standing open over
    // the log is the case that asked. THE MUTANT: every report starting open.
    const long = ["## Every surface that shows a report", "", ...Array.from({ length: 14 }, (_, i) => `- Surface ${i + 1}: folds under the same head.`)].join("\n");
    await mount({ shown: "se3", children: [CHILDREN[0]!, { ...CHILDREN[1]!, report: long }] });
    const head = toggle(await viewer("Write the migration"));
    expect(head).toHaveAttribute("aria-expanded", "false");
    expect(head).toHaveTextContent("Report" + "Every surface that shows a report");
    cleanup();
    await mount({ shown: "se3" });
    expect(toggle(await viewer("Write the migration"))).toHaveAttribute("aria-expanded", "true");
  });

  it("folds a failure's \"How it ended\" the same way", async () => {
    await mount({ shown: "se3", children: [CHILDREN[0]!, { ...CHILDREN[1]!, outcome: "failed", report: "The migration would drop a column." }] });
    const head = toggle(await viewer("Write the migration"), "How it ended");
    fireEvent.click(head);
    expect(head).toHaveAttribute("aria-expanded", "false");
  });
});

describe("what a delegated sub-agent was asked", () => {
  const GOAL = [
    "Where you work: `/r/wt/tests` (branch `realm/settings-tests`)",
    "",
    "Read first:",
    "- `src/settings.ts` — the page under test",
    "- `src/gone.ts`",
    "",
    "What to build:",
    "Write the tests for the **theme row**.",
  ].join("\n");
  const handed = `You are a delegated agent. Accomplish this goal:\n\n${GOAL}\n\nWhen done — or when you cannot proceed — reply with a concise final report.`;
  const stat = vi.fn(async (path: string) => (path === "/r/wt/tests/src/settings.ts" ? { path, size: 1, mtimeMs: 0 } : null));
  const asked = () => {
    forgetLookedFiles();
    (window as unknown as { realm: unknown }).realm = { files: { stat } };
    const child: DelegatedChild = { ...CHILDREN[1]!, goal: GOAL, session: { ...FABLE, environmentId: "env-wt", cwd: "/r/wt/tests" } };
    return mount({ shown: "se3", children: [CHILDREN[0]!, child], transcripts: { se3: [sessionEvent("user_message", { text: handed, attachments: [] })] } });
  };
  afterEach(() => { delete (window as unknown as { realm?: unknown }).realm; });

  it("draws the brief in its parts, each under its head, in place of the bubble that carried it", async () => {
    await asked();
    const brief = within(await viewer("Write the migration")).getByRole("region", { name: "What it was asked" });
    expect(within(brief).getAllByRole("heading", { level: 4 }).map((h) => h.textContent)).toEqual(["Where you work", "Read first", "What to build"]);
    // THE MUTANT: leave the message as it was sent — Realm's wrapper and the goal as one raw bubble.
    expect(document.querySelector(".subagent-view .msg-user")).toBeNull();
    expect(brief).not.toHaveTextContent("You are a delegated agent");
    // Rendered as Markdown, not shown as its markers.
    expect(within(brief).getByText("theme row").tagName).toBe("STRONG");
    expect(brief.querySelector(".subagent-brief")).not.toBeNull();
  });

  it("shows only the goal that was written, never the context Realm adds for a teammate", async () => {
    // THE MUTANT: the whole goal as stored, with "# Joining as a teammate" and the session's tail
    // under the line the person wrote.
    const written = "Tidy the Settings copy for the theme row";
    const goal = `${written}\n\n# Joining as a teammate\nThe person running the Realm session "Parent" added you to it.\n\nThe session has no conversation yet.`;
    const child: DelegatedChild = { ...CHILDREN[1]!, goal };
    await mount({ shown: "se3", children: [CHILDREN[0]!, child],
      transcripts: { se3: [sessionEvent("user_message", { text: `You are a delegated agent. Accomplish this goal:\n\n${goal}`, attachments: [] })] } });
    const brief = within(await viewer("Write the migration")).getByRole("region", { name: "What it was asked" });
    expect(brief).toHaveTextContent(written);
    expect(brief).not.toHaveTextContent(/Joining as a teammate|no conversation yet|added you to it/);
  });

  it("names the place as a chip with its branch, and drops the sentence the chip already says", async () => {
    await asked();
    const brief = within(await viewer("Write the migration")).getByRole("region", { name: "What it was asked" });
    const chip = brief.querySelector<HTMLElement>(".subagent-brief-place .subagent-brief-chip")!;
    expect(chip).toHaveTextContent("testsrealm/settings-tests");
    expect(chip).toHaveAttribute("title", "/r/wt/tests");
    expect(brief.querySelector('[data-kind="where"] .md')).toBeNull();
  });

  it("opens a file to read first the way a transcript's file opens — and only one the disk has", async () => {
    const { api } = await asked();
    const brief = within(await viewer("Write the migration")).getByRole("region", { name: "What it was asked" });
    const open = await within(brief).findByRole("button", { name: /settings\.ts/ });
    expect(open).toHaveAttribute("title", "Open /r/wt/tests/src/settings.ts");
    expect(within(brief).getByText("the page under test")).toBeInTheDocument();
    // A file that is not there is named, and is not a control that would open nothing.
    expect(within(brief).queryByRole("button", { name: /gone\.ts/ })).toBeNull();
    expect(within(brief).getByText("gone.ts")).toBeInTheDocument();
    fireEvent.click(open);
    await waitFor(() => expect(api.calls).toContain("openDocumentPath:s1:/r/wt/tests/src/settings.ts"));
  });

  it("reads the same opened as a session: the brief in its parts, and its report under the same head, closed where the viewer closed it", async () => {
    // The owner: the brief "looks extremely hard to read" — it was the raw bubble there, Realm's two
    // lines round the goal included. THE MUTANT: the session pane passing no `brief` and no `report`.
    const { store } = await asked();
    store.setState({ transcripts: { ...store.getState().transcripts, se3: { lastSeq: 3, t: reduceAll([
      sessionEvent("user_message", { text: handed, attachments: [] }),
      sessionEvent("tool_call", { toolUseId: "r1", name: "Read", input: { file_path: "/r/wt/tests/src/settings.ts" }, parentToolUseId: null }),
      sessionEvent("tool_result", { toolUseId: "r1", content: "…", isError: false }),
      sessionEvent("assistant_text", { messageId: "m1", text: "Added the column. **All 12 pass.**" }),
    ]) } } });
    fireEvent.click(within(await viewer("Write the migration")).getByRole("button", { name: "What it reported" }));
    cleanup();
    render(<StoreContext.Provider value={store}><SessionPane item={item("i3", "s1", { kind: "session", refId: "se3", title: "Write the migration" })} visible /></StoreContext.Provider>);
    const pane = document.querySelector<HTMLElement>(".session-pane")!;
    const brief = within(pane).getByRole("region", { name: "What it was asked" });
    expect(within(brief).getAllByRole("heading", { level: 4 }).map((h) => h.textContent)).toEqual(["Where you work", "Read first", "What to build"]);
    expect(pane.querySelector(".msg-user")).toBeNull();
    expect(pane).not.toHaveTextContent("You are a delegated agent");
    const report = within(pane).getByRole("button", { name: "What it reported" });
    expect(report).toHaveAttribute("aria-expanded", "false");
    expect(report).toHaveTextContent("Added the column. All 12 pass.");
    fireEvent.click(report);
    expect(report).toHaveAttribute("aria-expanded", "true");
    expect(store.getState().reportsOpen.se3).toBe(true);
  });

  it("keeps the bubble for a first message that is not its brief", async () => {
    await mount({ shown: "se3", transcripts: { se3: [sessionEvent("user_message", { text: "Something else entirely", attachments: [] })] } });
    const view = await viewer("Write the migration");
    expect(within(view).queryByRole("region", { name: "What it was asked" })).toBeNull();
    expect(view.querySelector(".msg-user")).toHaveTextContent("Something else entirely");
  });
});
