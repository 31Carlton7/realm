import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { sessionEvent, type DelegatedProgress, type DelegationGroup, type SessionEvent } from "@realm/contracts";
import { afterEach, expect, it } from "vitest";
import { StoreContext, createAppStore } from "../../state/store";
import { fakeApi, item, session } from "../../state/store.test-fakes";
import { delegationRoleIcon } from "./DelegationRoleGlyph";
import { SessionPane } from "./SessionPane";
import { lastUserMessage, reduceAll } from "./transcript-model";

const lead = session("lead", "s1");
const child = session("child", "s1", { title: "Check the tests", status: "running" });
const pane = item("i9", "s1", { kind: "session", title: "Review", refId: lead.id });
const waiting: DelegationGroup = {
  id: "group", status: "waiting", startedAt: Date.now() - 60_000, completedAt: null, elapsedMs: 60_000,
  members: [
    { sessionId: child.id, title: child.title, outcome: null, summary: null },
    { sessionId: "docs", title: "Review the docs", outcome: "done", summary: "**Examples** are up to date." },
  ],
};
const completed: DelegationGroup = {
  ...waiting, status: "ready", completedAt: waiting.startedAt + 67_000, elapsedMs: 67_000,
  members: [{ ...waiting.members[0]!, outcome: "failed", summary: "The test runner could not start." }, waiting.members[1]!],
};
const prompt = (text: string, kind?: "reports" | "follow-up") => sessionEvent("user_message", {
  text, attachments: [], ...(kind ? { delegation: { kind, groupId: waiting.id, deliveryId: kind } } : {}),
});
const finish = sessionEvent("delegation_completed", completed);

async function mount({ groups = [], events = [], progress }: {
  groups?: DelegationGroup[]; events?: SessionEvent[]; progress?: DelegatedProgress;
} = {}) {
  const api = fakeApi({
    sessions: [lead, child], items: { s1: [pane] },
    delegationGroups: { [lead.id]: groups },
    delegatedRuns: { [lead.id]: [{ sessionId: child.id, startedAt: waiting.startedAt, detached: true, owned: true }] },
    delegatedChildren: { [lead.id]: [{ session: child, goal: child.title, startedAt: waiting.startedAt,
      settledAt: null, outcome: null, report: null, activity: null, progress }] },
  });
  const store = createAppStore(api);
  await store.getState().boot();
  await store.getState().openItem(pane.id);
  store.setState({ transcripts: { [lead.id]: { lastSeq: events.length, t: reduceAll(events) } } });
  render(<StoreContext.Provider value={store}><SessionPane item={pane} visible /></StoreContext.Provider>);
  await waitFor(() => expect(api.calls).toContain(`listDelegatedRuns:${lead.id}`));
  return { api, store };
}

afterEach(cleanup);

it("loads the live group, updates member state, and keeps ordinary send available", async () => {
  const { api, store } = await mount({ groups: [waiting], events: [prompt("Review the change")] });
  const tray = await screen.findByRole("region", { name: "Waiting on 2 sub-agents" });
  expect(within(tray).getByText("1 of 2 done")).toBeVisible();
  expect(within(tray).getAllByRole("listitem")).toHaveLength(2);
  expect(within(tray).getByText("Working")).toBeVisible();
  expect(within(tray).getByText("Examples are up to date.")).toBeVisible();
  const transcript = screen.getByRole("log", { name: "Transcript" });
  expect(transcript).not.toContainElement(tray);
  const wait = tray.closest(".composer-wait");
  expect(wait?.parentElement).toHaveAttribute("data-layout", "lifted");
  expect(wait?.nextElementSibling).toHaveClass("composer");

  act(() => store.setState({ sessionStatus: { [lead.id]: "running", [child.id]: "running" } }));
  expect(wait?.previousElementSibling).toHaveClass("composer-overstrip");
  expect(wait?.previousElementSibling).toHaveTextContent("Working");

  fireEvent.click(within(tray).getByRole("button", { name: "Collapse to a pill" }));
  expect(within(tray).queryByRole("list")).toBeNull();
  fireEvent.click(within(tray).getByRole("button", { name: "Expand sub-agents" }));
  expect(within(tray).getByRole("list")).toBeVisible();

  act(() => store.setState({ sessionStatus: { [lead.id]: "idle", [child.id]: "waiting_permission" } }));
  expect(within(tray).getByText("Needs you")).toBeVisible();

  fireEvent.change(screen.getByRole("textbox", { name: "Message" }), { target: { value: "What else did you find?" } });
  fireEvent.click(screen.getByRole("button", { name: "Send" }));
  expect(api.sent).toContainEqual({ id: lead.id, text: "What else did you find?", attachments: [] });
  expect(api.calls.some((call) => call.startsWith("sendAfterGroup:"))).toBe(false);

  act(() => store.getState().applyDelegationChanged({
    sessionId: lead.id, running: [], group: { ...waiting, members: completed.members },
  }));
  expect(within(tray).getByText("The test runner could not start.")).toBeVisible();
});

it("moves the wait tray into the transcript while the Agents pane is open", async () => {
  const { store } = await mount({ groups: [waiting], events: [prompt("Review the change")] });
  const transcript = screen.getByRole("log", { name: "Transcript" });
  expect(await screen.findByRole("region", { name: "Waiting on 2 sub-agents" })).toBeVisible();

  await act(() => store.getState().openAgentsTab(lead.id));
  expect(screen.queryByRole("region", { name: "Waiting on 2 sub-agents" })).toBeNull();
  const note = within(transcript).getByText(/Waiting on 1 sub-agent/);
  expect(note.closest("details")).not.toHaveAttribute("open");
  fireEvent.click(note);
  expect(await within(transcript).findByText("Examples are up to date.")).toBeVisible();
});

it.each([
  ["Security review", "delegationSecurity"], ["Audit dependency usage", "delegationSecurity"], ["Check AUTH", "delegationSecurity"],
  ["Review test coverage", "testTube"], ["Spec check", "testTube"],
  ["Review the docs", "library-page"], ["Update the README", "library-page"], ["Changelog", "library-page"],
  ["Explore the checkout", "search"], ["Fix the bug", "bug"], ["Implement the picker", "tool"],
  ["Prepare a handoff", "plan"],
])("assigns %s its role glyph", (title, icon) => {
  expect(delegationRoleIcon(title)).toBe(icon);
});

it("shows reported progress and updates it from the unopened child's plan", async () => {
  const { store } = await mount({ groups: [waiting], progress: { seq: 1, done: 1, total: 4 } });
  const bar = await screen.findByRole("progressbar", { name: child.title });
  expect(bar.firstElementChild).toHaveStyle({ width: "25%" });
  expect(bar).toHaveAttribute("aria-valuenow", "1");
  expect(bar).toHaveAttribute("aria-valuemax", "4");

  const events = [
    sessionEvent("plan", { planId: "child-plan", steps: [
      { text: "Find the tests", status: "completed" },
      { text: "Run the tests", status: "completed" },
      { text: "Summarize gaps", status: "in_progress" },
      { text: "Send the report", status: "pending" },
    ] }, 1),
    sessionEvent("tool_call", { toolUseId: "read", name: "Read", input: { file_path: "tests.ts" }, parentToolUseId: null }, 3),
  ];
  act(() => events.forEach((event, i) => {
    store.getState().applySessionEvent({ sessionId: child.id, seq: i + 2, ephemeral: false, event });
  }));
  expect(bar.firstElementChild).toHaveStyle({ width: "50%" });
  expect(bar).toHaveAttribute("aria-valuenow", "2");

  act(() => store.getState().applySessionEvent({ sessionId: child.id, seq: 4, ephemeral: false,
    event: sessionEvent("tool_call", { toolUseId: "clear", name: "TodoWrite", input: { todos: [] }, parentToolUseId: null }, 4),
  }));
  expect(bar).not.toHaveAttribute("aria-valuenow");
  expect(bar.firstElementChild).toHaveClass("delegation-wait-indeterminate");
});

it("paints a running track without reporting a percentage when the child has no checklist", async () => {
  await mount({ groups: [waiting] });
  const bar = await screen.findByRole("progressbar", { name: child.title });
  expect(bar).not.toHaveAttribute("aria-valuenow");
  expect(bar).not.toHaveAttribute("aria-valuemax");
  expect(bar.firstElementChild).toHaveClass("delegation-wait-indeterminate");
  const finished = screen.getByText("Examples are up to date.").closest("li")!;
  expect(finished.querySelector('.delegation-wait-track > i')).toBeInTheDocument();
});

it("queues a composer draft against its group and gives the queued row the deferred actions", async () => {
  const { api, store } = await mount({ groups: [waiting], events: [prompt("Review the change")] });
  await screen.findByRole("region", { name: "Waiting on 2 sub-agents" });
  const draft = screen.getByRole("textbox", { name: "Message" });
  act(() => store.setState({ pendingAttachments: { [lead.id]: [{ path: "/report.txt", mime: "text/plain", name: "report.txt", size: 128 }] } }));
  fireEvent.change(draft, { target: { value: "Write the findings down" } });
  fireEvent.click(screen.getByRole("button", { name: "Add" }));
  fireEvent.click(screen.getByRole("menuitem", { name: "When results land" }));
  await waitFor(() => expect(draft).toHaveValue(""));
  expect(api.calls).toContain(`sendAfterGroup:${lead.id}:${waiting.id}`);
  expect(api.sent).toContainEqual({ id: lead.id, text: "Write the findings down", attachments: [{ path: "/report.txt", mime: "text/plain" }] });

  api.queuedPrompts.push({
    id: "follow-up", text: "Write the findings down", attachments: [], ts: 1, held: false, afterGroupId: waiting.id, deferredStatus: "waiting",
  });
  act(() => store.getState().applySessionQueue(lead.id, [...api.queuedPrompts]));
  const queue = screen.getByRole("region", { name: "Queued messages" });
  expect(queue.closest(".composer-wait")).toBeInTheDocument();
  expect(within(queue).getByText("Runs when results land")).toBeVisible();
  expect(within(queue).queryByText(/when the next turn ends/)).toBeNull();
  fireEvent.click(within(queue).getByRole("button", { name: /Queued message:/ }));
  fireEvent.click(screen.getByRole("menuitem", { name: "Edit" }));
  const edit = await screen.findByRole("textbox", { name: "Edit queued message 1" });
  fireEvent.change(edit, { target: { value: "Summarize the findings" } });
  fireEvent.keyDown(edit, { key: "Enter" });
  expect(api.calls).toContain(`editQueued:${lead.id}:follow-up=Summarize the findings`);
  const pill = screen.getByRole("region", { name: "Queued messages" });
  fireEvent.click(within(pill).getByRole("button", { name: /Queued message:/ }));
  fireEvent.click(screen.getByRole("menuitem", { name: "Send now" }));
  fireEvent.click(within(pill).getByRole("button", { name: /Remove queued message/ }));
  expect(api.calls).toContain(`releaseQueued:${lead.id}:follow-up`);
  expect(api.calls).toContain(`dequeue:${lead.id}:follow-up`);
  act(() => store.getState().applySessionQueue(lead.id, []));
  expect(screen.queryByRole("region", { name: "Queued messages" })).toBeNull();
});

it("shows completed reports with outcome pills on replay and opens a report in the lead's Agents tab", async () => {
  const { store } = await mount({ events: [
    prompt("Review the change"),
    sessionEvent("delegation_completed", { ...completed, members: [
      ...completed.members,
      { sessionId: "security", title: "Security review", outcome: "done",
        summary: "**1 to fix**\n\n**One missing check.** The rest passed." },
    ] }),
    prompt("Private instructions for the report turn", "reports"),
    sessionEvent("assistant_text", { messageId: "answer", text: "I reviewed their findings." }),
    prompt("Write the findings down", "follow-up"),
  ] });
  const title = screen.getByText("3 sub-agents finished");
  const tray = screen.getByRole("region", { name: "Sub-agent reports" });
  expect(tray).toContainElement(title);
  expect(screen.queryByText("Private instructions for the report turn")).toBeNull();
  expect(screen.getByText("Sent during the wait, ran when the results landed")).toBeVisible();
  expect(within(tray).getByText("The test runner could not start.")).toBeVisible();
  expect(within(tray).getByText("Failed")).toHaveAttribute("data-state", "failed");
  expect(within(tray).getByText("Done")).toHaveAttribute("data-state", "done");
  expect(within(tray).getByText("1 to fix")).toHaveAttribute("data-state", "warning");
  expect(within(tray).getByText("Examples", { selector: "strong" })).toBeVisible();
  const focused = store.getState().focusedLeafId;
  fireEvent.click(within(tray).getByRole("button", { name: "Open Check the tests" }));
  await waitFor(() => expect(store.getState().agentsShown[lead.id]).toBe(child.id));
  expect(store.getState().focusedLeafId).toBe(focused);
});

it("groups consecutive successful launches while keeping their tool rows and deferred wait reachable", async () => {
  const calls = ["Security review", "Test coverage", "Docs check", "Refused start"].flatMap((goal, i) => [
    sessionEvent("tool_call", { toolUseId: `start-${i}`, name: "agent_start", parentToolUseId: null, input: { goal } }),
    sessionEvent("tool_result", { toolUseId: `start-${i}`, content: i === 3 ? "Refused" : "Started", isError: i === 3 }),
  ]);
  const wait = [
    sessionEvent("tool_call", { toolUseId: "wait", name: "agent_wait", parentToolUseId: null, input: { deferred: true } }),
    sessionEvent("tool_result", { toolUseId: "wait", content: "Deferred", isError: false }),
  ];
  await mount({ events: [prompt("Review the change"), ...calls.slice(0, 6), ...wait, ...calls.slice(6)] });
  const start = screen.getByText("Started 3 sub-agents");
  const group = start.closest("details")!;
  expect(group).not.toHaveAttribute("open");
  expect(within(group).getByText("Wait deferred")).not.toBeVisible();
  expect(document.querySelector("[data-tool-use-id=start-3]")).toBeVisible();
  fireEvent.click(start);
  expect(within(group).getByText("Security review")).toBeVisible();
  expect(within(group).getByText("Test coverage")).toBeVisible();
  expect(within(group).getByText("Docs check")).toBeVisible();
  expect(within(group).getByText("Wait deferred")).toBeVisible();
});

it("keeps a concurrent answer in one block and never offers to resend a report turn as a user prompt", () => {
  const transcript = reduceAll([
    prompt("Any news?"),
    sessionEvent("assistant_delta", { messageId: "answer", delta: "First", at: 0 }),
    finish,
    sessionEvent("assistant_delta", { messageId: "answer", delta: " second", at: 5 }),
    prompt("Report body", "reports"),
  ]);
  expect(transcript.blocks.filter((block) => block.kind === "assistant")).toMatchObject([{ text: "First second" }]);
  expect(transcript.blocks.at(-1)?.kind).toBe("delegation_report");
  expect(lastUserMessage(transcript)).toBeNull();
});
