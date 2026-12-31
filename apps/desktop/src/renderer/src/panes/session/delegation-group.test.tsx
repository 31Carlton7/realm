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

it("loads the live group into the stack over the prompter, updates member state, and keeps ordinary send available", async () => {
  const { api, store } = await mount({ groups: [waiting], events: [prompt("Review the change")] });
  const stack = await screen.findByRole("region", { name: "Sub-agents" });
  // Folded to a compact pill in the over-strip by default, the sheet out of reach.
  expect(stack).not.toHaveAttribute("data-open");
  expect(document.querySelector(".composer-overstrip .prompter-stack-pill")).toHaveAccessibleName(/^2 sub-agents · 1 running · 1 done, 1m \d+s$/);
  const transcript = screen.getByRole("log", { name: "Transcript" });
  expect(transcript).not.toContainElement(stack);
  expect(stack.parentElement).toHaveAttribute("data-layout", "lifted");
  expect(stack.nextElementSibling).toHaveClass("composer");

  // Classic's Working pill stands beside the tray pill in the over-strip; One row, under, draws none.
  act(() => store.setState({ prompterLayout: "classic", sessionStatus: { [lead.id]: "running", [child.id]: "running" } }));
  expect(stack.previousElementSibling).toHaveClass("composer-overstrip");
  expect(stack.previousElementSibling).toHaveTextContent("Working");

  fireEvent.click(screen.getByRole("button", { name: /2 sub-agents/ }));
  expect(stack).toHaveAttribute("data-open");
  expect(document.querySelector(".prompter-stack-pill")).toBeNull();
  expect(within(stack).getAllByRole("listitem")).toHaveLength(2);
  expect(within(stack).getByText("Examples are up to date.")).toBeVisible();
  fireEvent.click(within(stack).getByRole("button", { name: /2 sub-agents/ }));
  expect(stack).not.toHaveAttribute("data-open");
  expect(document.querySelector(".composer-overstrip .prompter-stack-pill")).not.toBeNull();

  // A sub-agent asking for him opens the stack on its own, its row on top.
  act(() => store.setState({ sessionStatus: { [lead.id]: "idle", [child.id]: "waiting_permission" } }));
  expect(stack).toHaveAttribute("data-open");
  expect(within(stack).getAllByRole("listitem")[0]).toHaveTextContent("Needs you");

  fireEvent.change(screen.getByRole("textbox", { name: "Message" }), { target: { value: "What else did you find?" } });
  fireEvent.click(screen.getByRole("button", { name: "Send" }));
  expect(api.sent).toContainEqual({ id: lead.id, text: "What else did you find?", attachments: [] });
  expect(api.calls.some((call) => call.startsWith("sendAfterGroup:"))).toBe(false);

  act(() => store.getState().applyDelegationChanged({
    sessionId: lead.id, running: [], group: { ...waiting, members: completed.members },
  }));
  expect(within(stack).getByText("The test runner could not start.")).toBeVisible();
});

it("shows a finished row's takeaway in the tray, without a Done. the label already says", async () => {
  // THE MUTANT: the row keeps reading the summary, or keeps the report's leading "Done." beside the Done label.
  const done: DelegationGroup = { ...waiting, members: [waiting.members[0]!, { sessionId: "docs", title: "Review the docs", outcome: "done",
    summary: "Done. The guard passes, and here is a long preamble.", takeaway: "Done. The guard passes." }] };
  await mount({ groups: [done], events: [prompt("Review the change")] });
  const stack = await screen.findByRole("region", { name: "Sub-agents" });
  fireEvent.click(screen.getByRole("button", { name: /2 sub-agents/ }));
  const row = stack.querySelector('[data-agent-id="docs"] .stack-agent-step')!;
  expect(row.textContent).toBe("Done · The guard passes.");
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

it("says what a running sub-agent is doing from its latest tool call, by the call's own description first", async () => {
  // THE MUTANT: the description ignored, so the row reads the raw command where the agent said why.
  const { store } = await mount({ groups: [waiting] });
  const row = (await screen.findByRole("region", { name: "Sub-agents" })).querySelector(`[data-agent-id="${child.id}"]`)!;
  const step = () => row.querySelector(".stack-agent-step")?.textContent ?? "";
  act(() => store.getState().applySessionEvent({ sessionId: child.id, seq: 1, ephemeral: false,
    event: sessionEvent("tool_call", { toolUseId: "read", name: "Read", input: { file_path: "tests.ts" }, parentToolUseId: null }, 1) }));
  expect(step()).toContain("tests.ts");
  act(() => store.getState().applySessionEvent({ sessionId: child.id, seq: 2, ephemeral: false,
    event: sessionEvent("tool_call", { toolUseId: "run", name: "Bash", input: { command: "pnpm vitest run", description: "Run the unit tests" }, parentToolUseId: null }, 2) }));
  expect(step()).toBe("Run the unit tests");
});

it("queues a composer draft against its group and gives it a Queued row with the queue's own actions", async () => {
  const { api, store } = await mount({ groups: [waiting], events: [prompt("Review the change")] });
  await screen.findByRole("region", { name: "Sub-agents" });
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
  const stack = screen.getByRole("region", { name: "Sub-agents and queued messages" });
  fireEvent.click(document.querySelector(".prompter-stack-pill")!);
  fireEvent.click(within(stack).getByRole("tab", { name: /Queued/ }));
  const queue = within(stack).getByRole("region", { name: "Queued messages" });
  expect(within(queue).getByText("Runs when results land")).toBeVisible();
  expect(within(queue).queryByText(/when the next turn ends/)).toBeNull();
  fireEvent.click(within(queue).getByRole("button", { name: "Edit queued message: Write the findings down" }));
  const edit = await screen.findByRole("textbox", { name: "Edit queued message 1" });
  fireEvent.change(edit, { target: { value: "Summarize the findings" } });
  fireEvent.keyDown(edit, { key: "Enter" });
  expect(api.calls).toContain(`editQueued:${lead.id}:follow-up=Summarize the findings`);
  fireEvent.click(within(queue).getByRole("button", { name: "Send now" }));
  fireEvent.click(within(queue).getByRole("button", { name: /Remove queued message/ }));
  expect(api.calls).toContain(`releaseQueued:${lead.id}:follow-up`);
  expect(api.calls).toContain(`dequeue:${lead.id}:follow-up`);
  act(() => store.getState().applySessionQueue(lead.id, []));
  await waitFor(() => expect(screen.queryByRole("region", { name: "Queued messages" })).toBeNull());
});

it("shows completed reports with their outcome words on replay and opens a report in the lead's Agents tab", async () => {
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
  expect(within(tray).getByText(/The test runner could not start\./)).toBeVisible();
  expect(within(tray).getByText("Failed")).toHaveAttribute("data-state", "failed");
  expect(within(tray).getByText("1 to fix")).toHaveAttribute("data-state", "warning");
  // An old group has no takeaway: the card falls back to the summary's first sentence, as plain text.
  expect(within(tray).getByText("Examples are up to date.")).toBeVisible();
  expect(within(tray).getByText("One missing check.", { exact: false })).not.toHaveTextContent("The rest passed");
  const focused = store.getState().focusedLeafId;
  fireEvent.click(within(tray).getByRole("button", { name: "Open Check the tests on the right" }));
  await waitFor(() => expect(store.getState().agentsShown[lead.id]).toBe(child.id));
  expect(store.getState().focusedLeafId).toBe(focused);
});

it("adds Retry's line under the lead's typed draft rather than replacing it", async () => {
  // THE MUTANT: Retry setting the draft to its own line alone, so what the person had typed is lost.
  const { store } = await mount({ events: [prompt("Review the change"), finish] });
  act(() => store.getState().setDraft(lead.id, "Also check the docs.  "));
  fireEvent.click(within(screen.getByRole("region", { name: "Sub-agent reports" })).getByRole("button", { name: "Retry" }));
  expect(store.getState().drafts[lead.id]).toBe('Also check the docs.\n\nStart "Check the tests" again: it failed before it reported.');
});

it("shows a server takeaway's markup as plain text on the card and in the tray, opening on a capital", async () => {
  // THE MUTANT: memberTakeaway returning the server's takeaway raw, so backticks and asterisks show.
  const marked: DelegationGroup = { ...waiting, members: [waiting.members[0]!, { sessionId: "docs", title: "Review the docs", outcome: "done",
    summary: "Long report.", takeaway: "renamed the flag in `config.ts`, **all** tests pass." }] };
  await mount({ groups: [marked], events: [prompt("Review the change"), sessionEvent("delegation_completed", { ...marked, status: "ready", completedAt: 1 })] });
  const card = screen.getByRole("region", { name: "Sub-agent reports" });
  expect(card.querySelector('[data-state="done"] .delegation-group-takeaway')?.textContent).toBe("Renamed the flag in config.ts, all tests pass.");
  const stack = await screen.findByRole("region", { name: "Sub-agents" });
  fireEvent.click(screen.getByRole("button", { name: /2 sub-agents/ }));
  expect(stack.querySelector('[data-agent-id="docs"] .stack-agent-step')?.textContent).toBe("Done · Renamed the flag in config.ts, all tests pass.");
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
