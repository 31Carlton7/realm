import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { parseOnce, sessionEvent, type Run, type Schedule, type StoredSessionEvent } from "@realm/contracts";
import { createAppStore, StoreContext, type AgentProbe } from "../../state/store";
import { fakeApi, item, runRow, session, type FakeData } from "../../state/store.test-fakes";
import { exited } from "../../components/popover-exit.test-fakes";
import { drawnGlyph, glyphOf } from "../../components/icon-glyph.test-fakes";
import { SchedulesPage } from "./SchedulesPage";
/* The overlay draws its page through the registry, which the panes fill by side effect. */
import "../index";
import { PageNavProvider } from "../../components/page-nav";
import { PageEntranceProvider } from "../../components/page-entrance";
import { PageOverlay } from "../../components/PageOverlay";
import { Sidebar } from "../../components/sidebar/Sidebar";

afterEach(() => cleanup());

/** Which session, if any, the window's input is from (`app-drive-lease.ts`); the person's unless a test says. */
const drive = vi.hoisted(() => ({ by: undefined as string | undefined }));
vi.mock("../../app-drive-lease", async (load) => ({ ...(await load<typeof import("../../app-drive-lease")>()), appDriver: () => drive.by }));
afterEach(() => { drive.by = undefined; });

/** Held on a Monday at noon, so every relative day below reads the same whenever this runs. Only
 *  `Date` is faked — the timers `waitFor` relies on stay real. */
const NOW = new Date(2026, 8, 7, 12);
beforeEach(() => { vi.useFakeTimers({ now: NOW, toFake: ["Date"] }); });
afterEach(() => { vi.useRealTimers(); });

const DAY = 86_400_000;
const schedule = (over: Partial<Schedule> = {}): Schedule => ({
  id: "sch1", spaceId: "s1", title: "Morning triage", goal: "Read the new issues and group them by area.",
  cron: "0 9 * * *", enabled: true, constraints: { agentKind: "fake" }, permissionMode: "bypassPermissions",
  nextRunAt: new Date(2026, 8, 8, 9).getTime(), lastRunAt: null, lastRunId: null, lastSkippedAt: null,
  newSessionPerRun: true, archiveSucceeded: false, roleId: null, createdBySession: null, createdAt: 1, updatedAt: 1, ...over,
});
const stored = (sessionId: string, seq: number, event: StoredSessionEvent["event"]): StoredSessionEvent => ({ seq, sessionId, event });

async function mount(data: FakeData = {}) {
  const api = fakeApi(data);
  const store = createAppStore(api);
  await store.getState().boot();
  render(
    <StoreContext.Provider value={store}>
      <SchedulesPage item={item("page", "s1", { kind: "schedules-page", refId: "00000000000000000000000006", title: "Scheduled tasks" })} visible focused />
    </StoreContext.Provider>,
  );
  await waitFor(() => expect(api.calls).toContain("listSchedules:s2"));
  return { api, store };
}

const column = () => screen.getByRole("navigation", { name: "Scheduled tasks" });
const task = (name: string) => within(column()).getByRole("button", { name: new RegExp(`^${name}`) });

describe("the Scheduled page", () => {
  it("opens on the place to start a task, with the tasks in its own column", async () => {
    await mount({ schedules: [schedule()] });
    expect(screen.getByRole("heading", { name: "Schedule a task" })).toBeInTheDocument();
    expect(within(column()).getByRole("heading", { name: "Scheduled" })).toBeInTheDocument();
    // The task's second line: when it runs next, then how often.
    expect(within(column()).getByText("Tomorrow 9:00 AM · Daily")).toBeInTheDocument();
  });

  it("lists every task the profile has, whichever space it runs in, soonest first", async () => {
    // THE MUTANT: list the vantage space alone. A task moved to another space through the modal would
    // vanish from the page it was just edited on.
    await mount({ schedules: [
      schedule({ id: "a", title: "Later", nextRunAt: new Date(2026, 8, 9, 9).getTime() }),
      schedule({ id: "b", title: "Sooner", spaceId: "s2", nextRunAt: new Date(2026, 8, 7, 18).getTime() }),
      schedule({ id: "c", title: "Paused", enabled: false, nextRunAt: null }),
    ] });
    await waitFor(() => expect(within(column()).getAllByRole("listitem").length).toBeGreaterThan(2));
    const names = [...column().querySelectorAll(".sched-task-name")].map((n) => n.textContent);
    expect(names).toEqual(["Sooner", "Later", "Paused"]);
    expect(within(column()).getByText("Paused · Daily")).toBeInTheDocument();
  });

  it("searches what a task does, not only what it is called", async () => {
    await mount({ schedules: [schedule(), schedule({ id: "b", title: "Digest", goal: "Summarise the week." })] });
    fireEvent.click(within(column()).getByRole("button", { name: "Search" }));
    fireEvent.change(screen.getByLabelText("Search tasks"), { target: { value: "issues" } });
    expect(column().querySelectorAll(".sched-task")).toHaveLength(1);
    fireEvent.change(screen.getByLabelText("Search tasks"), { target: { value: "zzz" } });
    expect(within(column()).getByText("No task matches that.")).toBeInTheDocument();
  });
});

describe("Cmd+F", () => {
  it("opens the task search and focuses it, and refocuses it once open", async () => {
    await mount({ schedules: [schedule()] });
    vi.spyOn(Element.prototype, "getClientRects").mockReturnValue([{}] as unknown as DOMRectList);
    expect(screen.queryByLabelText("Search tasks")).toBeNull();
    fireEvent.keyDown(window, { key: "f", metaKey: true });
    expect(screen.getByLabelText("Search tasks")).toHaveFocus();
    (document.activeElement as HTMLElement).blur();
    fireEvent.keyDown(window, { key: "f", metaKey: true });
    expect(screen.getByLabelText("Search tasks")).toHaveFocus();
    vi.restoreAllMocks();
  });
});

describe("a task's runs", () => {
  const GOAL = "Read the new issues and group them by area.";
  const ran = (id: string, at: number, extra: Partial<Run> = {}) =>
    runRow(id, "s1", { scheduleId: "sch1", state: "succeeded", createdAt: at, startedAt: at, sessionId: `se-${id}`, ...extra });
  const seed = (unreadSeen: number): FakeData => ({
    schedules: [schedule({ lastRunAt: NOW.getTime() - DAY, lastRunId: "r1" })],
    runs: { s1: [ran("r1", NOW.getTime() - DAY)] },
    sessions: [session("se-r1", "s1", { lastEventSeq: 2, seenSeq: unreadSeen, dispatchedBy: { sessionId: null, kind: "run" } })],
    sessionEvents: { "se-r1": [
      stored("se-r1", 1, sessionEvent("user_message", { text: GOAL, attachments: [] })),
      stored("se-r1", 2, sessionEvent("assistant_text", { messageId: "m1", text: "Grouped twelve issues into four areas." })),
    ] },
  });

  it("marks a task whose run nobody has read, and opening the run reads it", async () => {
    // THE MUTANT: the sidebar's `isUnread`, which treats a session never opened as caught up — every
    // run a clock starts is one, so the mark would never appear at all.
    const { api } = await mount(seed(0));
    await waitFor(() => expect(within(task("Morning triage")).getByLabelText("1 unread")).toBeInTheDocument());
    fireEvent.click(task("Morning triage"));
    // The task opens on its latest run: the run's own session, its first message the instructions.
    await waitFor(() => expect(screen.getByText("Grouped twelve issues into four areas.")).toBeInTheDocument());
    expect(screen.getAllByText(GOAL).length).toBeGreaterThan(0);
    await waitFor(() => expect(api.calls).toContain("markSessionSeen:se-r1@2"));
    await waitFor(() => expect(within(column()).queryByLabelText(/unread/i)).toBeNull());
  });

  it("puts the task's card beside the run: what it is told, when, and on what model", async () => {
    await mount(seed(2));
    fireEvent.click(task("Morning triage"));
    const card = await screen.findByRole("complementary", { name: "Morning triage details" });
    expect(within(card).getByText("Every day at 9:00 AM")).toBeInTheDocument();
    expect(within(card).getByText(GOAL)).toBeInTheDocument();
    // The model in the prompter chip's words, and its tooltip: the scripted agent takes no level, and no
    // probe has said which model it runs by default.
    expect(card.querySelector(".sched-model")).toHaveTextContent(/^Default$/);
    expect(card.querySelector(".sched-model")).toHaveAttribute("title", "Default through Fake agent");
    expect(within(card).getByText(/^0 outputs$/)).toBeInTheDocument();
  });

  it("names what a task runs on in the chip's own words, in its row and on its card alike", async () => {
    /* THE MUTANTS: the old "Claude · Opus 5 · Max" line on the card and nothing in the column; the
       level left off where the task named none, though the model's default is what runs and the chip
       names it; the bolt left off a task that asks for fast mode. */
    await mount({ schedules: [
      schedule({ constraints: { agentKind: "claude", model: "claude-opus-5", effort: "max", fastMode: true } }),
      schedule({ id: "sch2", title: "Digest", nextRunAt: new Date(2026, 8, 9, 9).getTime(), constraints: { agentKind: "claude" } }),
    ] });
    const line = (name: string) => task(name).querySelector(".sched-model")!;
    await waitFor(() => expect(line("Morning triage")).toHaveTextContent(/^Opus 5Max$/));
    expect(line("Morning triage").querySelector(".chip-fast")).not.toBeNull();
    expect(line("Morning triage")).toHaveAttribute("title", "Claude Opus 5 through Claude · Max effort · fast mode");
    expect(line("Digest")).toHaveTextContent(/^DefaultHigh$/);
    expect(line("Digest").querySelector(".chip-fast")).toBeNull();
    fireEvent.click(task("Morning triage"));
    const card = await screen.findByRole("complementary", { name: "Morning triage details" });
    expect(card.querySelector(".sched-model")!.innerHTML).toBe(line("Morning triage").innerHTML);
  });

  it("settles a task in as a section, and cuts to a run picked under it", async () => {
    // design.md, Motion: a run is a transcript to read, which gets no entrance, as a session switch gets none.
    // THE MUTANT: the run in the page's section, so each run picked fades its transcript in.
    const replay = vi.fn();
    const store = createAppStore(fakeApi(seed(2)));
    await store.getState().boot();
    render(
      <StoreContext.Provider value={store}>
        <PageEntranceProvider value={replay}>
          <SchedulesPage item={item("page", "s1", { kind: "schedules-page", refId: "00000000000000000000000006", title: "Scheduled tasks" })} visible focused />
        </PageEntranceProvider>
      </StoreContext.Provider>,
    );
    fireEvent.click(await within(column()).findByRole("button", { name: /^Morning triage/ }));
    expect(replay).toHaveBeenCalledTimes(1);
    const list = await screen.findByRole("list", { name: "Runs of Morning triage" });
    const run = await waitFor(() => { const r = list.querySelector<HTMLElement>(".sched-run"); expect(r).not.toBeNull(); return r!; });
    fireEvent.click(run);
    expect(replay).toHaveBeenCalledTimes(1);
  });

  it("lists three runs under an open task, and the rest behind Show older", async () => {
    const runs = [0, 1, 2, 3, 4].map((i) => ran(`r${i}`, NOW.getTime() - (i + 1) * DAY));
    await mount({ schedules: [schedule()], runs: { s1: runs } });
    fireEvent.click(task("Morning triage"));
    const list = await screen.findByRole("list", { name: "Runs of Morning triage" });
    await waitFor(() => expect(within(list).getAllByRole("button").filter((b) => b.classList.contains("sched-run"))).toHaveLength(3));
    fireEvent.click(within(list).getByRole("button", { name: "Show older" }));
    await waitFor(() => expect([...list.querySelectorAll(".sched-run")]).toHaveLength(5));
  });
});

describe("the Schedule a task modal", () => {
  const open = async () => {
    fireEvent.click(within(column()).getByRole("button", { name: "New task" }));
    return screen.findByRole("dialog", { name: "Schedule a task" });
  };

  it("opens on the space the sidebar's Scheduled + asked for, once", async () => {
    // THE MUTANTS: the ask never taken; taken but the modal on the page's own space; left set, so
    // the sheet comes back each time the page is opened.
    const { store } = await mount();
    act(() => store.getState().scheduleTaskIn("s2"));
    const dialog = await screen.findByRole("dialog", { name: "Schedule a task" });
    fireEvent.click(within(dialog).getByRole("button", { name: "Advanced" }));
    expect(within(dialog).getByLabelText("Space")).toHaveValue("s2");
    expect(store.getState().scheduleTaskFor).toBeNull();
  });

  it("stacks its fields as a Sheet's shared form body", async () => {
    await mount();
    const dialog = await open();
    expect(dialog.querySelector(":scope > .sheet-body > form.form.sched-modal")).not.toBeNull();
  });

  it("keeps Create off until the task has a name, instructions and a first run", async () => {
    await mount();
    const dialog = await open();
    const create = within(dialog).getByRole("button", { name: "Create" });
    expect(create).toBeDisabled();
    fireEvent.change(within(dialog).getByLabelText("Task name"), { target: { value: "Nightly" } });
    expect(create).toBeDisabled();
    fireEvent.change(within(dialog).getByLabelText("Instructions"), { target: { value: "Sweep the inbox." } });
    expect(create).toBeEnabled();
    expect(within(dialog).getByText("First run tomorrow at 9:00 AM.")).toBeInTheDocument();
    // A hand-written expression that never fires says so and turns the button back off.
    fireEvent.change(within(dialog).getByLabelText("Repeat"), { target: { value: "custom" } });
    fireEvent.change(within(dialog).getByLabelText("Cron expression"), { target: { value: "0 9 30 2 *" } });
    expect(within(dialog).getByText(/will never run/)).toBeInTheDocument();
    expect(create).toBeDisabled();
  });

  it("creates exactly what the menus say, instructions verbatim, and lands on the new task", async () => {
    const { store } = await mount();
    const dialog = await open();
    // Ends in a newline on purpose: an instruction is sent as typed, and a trim would be a rewrite.
    const goal = "Plan the release, then have GPT-6 Luna implement it with sub-agents.\n\n  Keep notes in docs/release.md.\n";
    fireEvent.change(within(dialog).getByLabelText("Task name"), { target: { value: "  Release prep  " } });
    fireEvent.change(within(dialog).getByLabelText("Instructions"), { target: { value: goal } });
    fireEvent.change(within(dialog).getByLabelText("Repeat"), { target: { value: "weekly" } });
    fireEvent.change(within(dialog).getByLabelText("Day"), { target: { value: "5" } });
    fireEvent.change(within(dialog).getByLabelText("Time"), { target: { value: "16:00" } });
    fireEvent.click(within(dialog).getByRole("button", { name: "Advanced" }));
    fireEvent.click(within(dialog).getByRole("switch", { name: "Start each run in a new session" }));
    fireEvent.click(within(dialog).getByRole("switch", { name: "Archive successful runs" }));
    fireEvent.change(within(dialog).getByLabelText("Space"), { target: { value: "s2" } });
    // Model and Effort are one row: the prompter's own chip, and its picker.
    expect(within(dialog).queryByLabelText("Effort")).toBeNull();
    fireEvent.click(within(dialog).getByRole("button", { name: "Model" }));
    const picker = screen.getByRole("dialog", { name: "Model picker" });
    fireEvent.click(within(picker).getByRole("option", { name: "Claude Opus 5" }));
    // Still open: the level and the bolt are set in the same visit.
    fireEvent.keyDown(within(picker).getByRole("slider", { name: "Effort" }), { key: "End" });
    fireEvent.click(within(picker).getByRole("button", { name: "Fast mode" }));
    // …and the chip behind it says so as it happens.
    const chip = within(dialog).getByRole("button", { name: "Model" });
    expect(chip).toHaveTextContent(/^Opus 5Max$/);
    expect(chip.querySelector(".chip-fast")).not.toBeNull();
    fireEvent.click(within(dialog).getByRole("button", { name: "Create" }));
    await waitFor(() => expect(store.getState().schedules.s2).toHaveLength(1));
    expect(store.getState().schedules.s2![0]).toMatchObject({
      title: "Release prep", goal, cron: "0 16 * * 5", newSessionPerRun: false, archiveSucceeded: true,
      constraints: { agentKind: "claude", model: "claude-opus-5", effort: "max", fastMode: true },
    });
    // The modal is gone and the page is on the task it made, which has not run yet.
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(await screen.findByRole("heading", { name: "No runs yet" })).toBeInTheDocument();
  });

  it("schedules a single run when Repeat task is off", async () => {
    const { store } = await mount();
    const dialog = await open();
    fireEvent.change(within(dialog).getByLabelText("Task name"), { target: { value: "Ship it" } });
    fireEvent.change(within(dialog).getByLabelText("Instructions"), { target: { value: "Open the PR." } });
    fireEvent.click(within(dialog).getByRole("switch", { name: "Repeat task" }));
    expect(within(dialog).queryByLabelText("Repeat")).toBeNull();
    fireEvent.change(within(dialog).getByLabelText("Date"), { target: { value: "2026-09-30" } });
    fireEvent.change(within(dialog).getByLabelText("Time"), { target: { value: "13:00" } });
    expect(within(dialog).getByText(/^Runs once, /)).toBeInTheDocument();
    fireEvent.click(within(dialog).getByRole("button", { name: "Create" }));
    await waitFor(() => expect(store.getState().schedules.s1).toHaveLength(1));
    expect(parseOnce(store.getState().schedules.s1![0]!.cron)).toBe(new Date(2026, 8, 30, 13).getTime());
  });

  /** The modal opened on its Advanced section, with the Model row's picker open. */
  const openPicker = async () => {
    const dialog = await open();
    fireEvent.click(within(dialog).getByRole("button", { name: "Advanced" }));
    fireEvent.click(within(dialog).getByRole("button", { name: "Model" }));
    return { dialog, picker: screen.getByRole("dialog", { name: "Model picker" }) };
  };
  const codex = (models: NonNullable<AgentProbe["models"]>): AgentProbe => ({ kind: "codex", available: true, version: "1", loggedIn: true, reason: null, models });
  const fake: AgentProbe = { kind: "fake", available: true, version: "fake", loggedIn: true, reason: null };

  it("offers each model's own levels with its default named, and saves no level the model picked since does not take", async () => {
    /* The note the owner answered: "The schedule modal still offers five fixed effort levels instead
       of each model's own". THE MUTANTS: a fixed five, and Max saved for a model that takes three. */
    const { store } = await mount({ agentProbe: [fake, codex([{ id: "gpt-5.6-terra", label: "GPT-5.6-Terra", efforts: ["low", "medium", "high"], defaultEffort: "medium", fastMode: false }])] });
    const { dialog, picker } = await openPicker();
    fireEvent.change(within(dialog).getByLabelText("Task name"), { target: { value: "Nightly" } });
    fireEvent.change(within(dialog).getByLabelText("Instructions"), { target: { value: "Sweep the inbox." } });
    // Claude's default, named while nothing is set.
    expect(within(picker).getByRole("slider", { name: "Effort" })).toHaveAttribute("aria-valuetext", "High");
    fireEvent.keyDown(within(picker).getByRole("slider", { name: "Effort" }), { key: "End" });
    fireEvent.click(await within(picker).findByRole("option", { name: "GPT-5.6-Terra" }));
    const track = within(picker).getByRole("slider", { name: "Effort" });
    expect(track.querySelectorAll(".mp-track-dot")).toHaveLength(3);
    expect(track).toHaveAttribute("aria-valuetext", "Medium"); // Max is no level of Terra's: its default runs
    expect(within(dialog).getByRole("button", { name: "Model" })).toHaveTextContent(/^GPT-5\.6-TerraMedium$/);
    fireEvent.click(within(dialog).getByRole("button", { name: "Create" }));
    await waitFor(() => expect(store.getState().schedules.s1).toHaveLength(1));
    expect(store.getState().schedules.s1![0]!.constraints).toEqual({ agentKind: "codex", model: "gpt-5.6-terra" });
  });

  it("starts a new task in Full access, and saves the permission the person picks", async () => {
    /* THE MUTANT: the menu drawn but its pick never sent, so every task the page makes is Full access
       whatever the person chose. */
    const { store } = await mount();
    const { dialog, picker } = await openPicker();
    const perms = () => within(picker).getByRole("group", { name: "Permissions" });
    expect(within(perms()).getAllByRole("button").map((b) => b.textContent)).toEqual(["Ask each time", "Accept edits", "Full access"]);
    expect(within(perms()).getByRole("button", { name: "Full access" })).toHaveAttribute("aria-pressed", "true");
    fireEvent.click(within(perms()).getByRole("button", { name: "Accept edits" }));
    expect(within(perms()).getByRole("button", { name: "Accept edits" })).toHaveAttribute("aria-pressed", "true");
    fireEvent.change(within(dialog).getByLabelText("Task name"), { target: { value: "Nightly" } });
    fireEvent.change(within(dialog).getByLabelText("Instructions"), { target: { value: "Sweep the inbox." } });
    fireEvent.click(within(dialog).getByRole("button", { name: "Create" }));
    await waitFor(() => expect(store.getState().schedules.s1).toHaveLength(1));
    expect(store.getState().schedules.s1![0]!.permissionMode).toBe("acceptEdits");
  });

  it("keeps a task's permission and fast mode from agents, and leaves the model and its level open to them", async () => {
    /* THE MUTANTS: a choice drawn without its mark, so an agent raises a task to Full access or turns on
       fast mode's higher rate; and the mark on the whole picker, so an agent can no longer pick a model. */
    await mount();
    const { picker } = await openPicker();
    const marked = [...picker.querySelectorAll('[data-no-agent="permission mode"]')];
    expect(marked.map((el) => [el.textContent, el.getAttribute("data-no-agent")])).toEqual([
      ["Ask each time", "permission mode"], ["Accept edits", "permission mode"], ["Full access", "permission mode"],
    ]);
    expect(within(picker).getByRole("button", { name: "Fast mode" })).toHaveAttribute("data-no-agent", "fast mode");
    for (const open of [within(picker).getByRole("option", { name: "Claude Opus 5" }), within(picker).getByRole("slider", { name: "Effort" })]) {
      expect(open.closest("[data-no-agent]")).toBeNull();
    }
  });

  it("keeps Create and Save from agents: a new task starts in Full access, and Save would rewrite one's orders", async () => {
    // THE MUTANT: the button drawn without its mark, so an agent pressing Create makes a Full access task.
    await mount({ schedules: [schedule()] });
    const dialog = await open();
    expect(within(dialog).getByRole("button", { name: "Create" })).toHaveAttribute("data-no-agent", "scheduled task");
    fireEvent.click(within(dialog).getByRole("button", { name: "Cancel" }));
    fireEvent.click(task("Morning triage"));
    fireEvent.click(await screen.findByRole("button", { name: "Edit Morning triage" }));
    const edit = await screen.findByRole("dialog", { name: "Edit task" });
    expect(within(edit).getByRole("button", { name: "Save" })).toHaveAttribute("data-no-agent", "scheduled task");
    // The fields themselves grant nothing, so an agent may still fill them in for the person to save.
    expect(within(edit).getByLabelText("Instructions").closest("[data-no-agent]")).toBeNull();
  });

  it("saves nothing submitted while an agent drives the window, and the person's own press after it", async () => {
    // THE MUTANT: no check in submit, so Return in a field saves the task the button's mark keeps.
    const { store } = await mount();
    const dialog = await open();
    fireEvent.change(within(dialog).getByLabelText("Task name"), { target: { value: "Nightly" } });
    fireEvent.change(within(dialog).getByLabelText("Instructions"), { target: { value: "Sweep the inbox." } });
    drive.by = "driver";
    fireEvent.submit(dialog.querySelector("form")!);
    fireEvent.click(within(dialog).getByRole("button", { name: "Create" }));
    await act(async () => { await new Promise((r) => setTimeout(r, 50)); });
    expect(store.getState().schedules.s1 ?? []).toHaveLength(0);
    expect(within(dialog).getByRole("alert")).toHaveTextContent("only you can create a scheduled task here");
    drive.by = undefined;
    fireEvent.click(within(dialog).getByRole("button", { name: "Create" }));
    await waitFor(() => expect(store.getState().schedules.s1).toHaveLength(1));
  });

  it("offers the scripted agent where this Realm runs one, as the checks that drive the app need", async () => {
    await mount();
    const { picker } = await openPicker();
    expect(await within(picker).findByRole("option", { name: "Fake" })).toBeInTheDocument();
  });

  it("puts the picker away on Escape and leaves the modal open", async () => {
    await mount();
    const { picker } = await openPicker();
    await act(async () => { await new Promise((r) => setTimeout(r, 1)); }); // the popover arms its keys a tick after mount
    fireEvent.keyDown(within(picker).getByRole("combobox", { name: "Search models" }), { key: "Escape" });
    await exited();
    expect(screen.queryByRole("dialog", { name: "Model picker" })).toBeNull();
    expect(screen.getByRole("dialog", { name: "Schedule a task" })).toBeInTheDocument();
  });

  it("opens a suggestion with its instructions already written", async () => {
    await mount();
    fireEvent.click(within(column()).getByRole("button", { name: /^Weekly review/ }));
    const dialog = await screen.findByRole("dialog", { name: "Schedule a task" });
    expect(within(dialog).getByLabelText<HTMLInputElement>("Task name").value).toBe("Weekly review");
    expect(within(dialog).getByLabelText<HTMLTextAreaElement>("Instructions").value).toContain("agent_peers");
    expect(within(dialog).getByLabelText<HTMLSelectElement>("Repeat").value).toBe("weekly");
    expect(within(dialog).getByRole("button", { name: "Create" })).toBeEnabled();
  });
});

describe("the task's card", () => {
  it("edits the task in the same modal, opened on what the task holds", async () => {
    const { api, store } = await mount({ schedules: [schedule({ cron: "1 8 * * 2" })] });
    fireEvent.click(task("Morning triage"));
    fireEvent.click(await screen.findByRole("button", { name: "Edit Morning triage" }));
    const dialog = await screen.findByRole("dialog", { name: "Edit task" });
    // 8:01 is off the menu's half-hour grid, and it opens as 8:01 rather than as the nearest step.
    expect(within(dialog).getByLabelText<HTMLSelectElement>("Time").value).toBe("08:01");
    expect(within(dialog).getByLabelText<HTMLSelectElement>("Repeat").value).toBe("weekly");
    fireEvent.change(within(dialog).getByLabelText("Time"), { target: { value: "09:30" } });
    fireEvent.click(within(dialog).getByRole("button", { name: "Save" }));
    await waitFor(() => expect(api.calls).toContain("updateSchedule:sch1"));
    await waitFor(() => expect(store.getState().schedules.s1![0]!.cron).toBe("30 9 * * 2"));
  });

  it("opens a task an agent scheduled from an asking session on Ask each time, and keeps it there on save", async () => {
    /* THE MUTANT: the draft opened on Full access whatever the task holds, so any edit on the page
       quietly raised an agent's task to Full access. */
    const { api, store } = await mount({ schedules: [schedule({ permissionMode: "default" })] });
    fireEvent.click(task("Morning triage"));
    fireEvent.click(await screen.findByRole("button", { name: "Edit Morning triage" }));
    const dialog = await screen.findByRole("dialog", { name: "Edit task" });
    fireEvent.click(within(dialog).getByRole("button", { name: "Advanced" }));
    fireEvent.click(within(dialog).getByRole("button", { name: "Model" }));
    const picker = screen.getByRole("dialog", { name: "Model picker" });
    expect(within(within(picker).getByRole("group", { name: "Permissions" })).getByRole("button", { name: "Ask each time" })).toHaveAttribute("aria-pressed", "true");
    fireEvent.change(within(dialog).getByLabelText("Task name"), { target: { value: "Triage" } });
    fireEvent.click(within(dialog).getByRole("button", { name: "Save" }));
    await waitFor(() => expect(api.calls).toContain("updateSchedule:sch1"));
    await waitFor(() => expect(store.getState().schedules.s1![0]).toMatchObject({ title: "Triage", permissionMode: "default" }));
  });

  it("renames a one-shot that has run, and offers no Pause for it", async () => {
    // THE MUTANT: Save kept off until there is a first run, which a finished one-shot never has again.
    const cron = `once:${new Date(2026, 8, 1, 13, 0, 30).getTime()}`;
    const { api, store } = await mount({ schedules: [schedule({ cron, nextRunAt: null, lastRunAt: new Date(2026, 8, 1, 13, 1).getTime() })] });
    fireEvent.click(task("Morning triage"));
    fireEvent.click(await screen.findByRole("button", { name: "More for Morning triage" }));
    expect(screen.queryByRole("menuitem", { name: "Pause" })).toBeNull();
    expect(screen.getByRole("menuitem", { name: "Run now" })).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Edit Morning triage" }));
    const dialog = await screen.findByRole("dialog", { name: "Edit task" });
    expect(within(dialog).getByText("Its time has passed. Pick a new one to run it again.")).toBeInTheDocument();
    fireEvent.change(within(dialog).getByLabelText("Task name"), { target: { value: "Shipped" } });
    fireEvent.click(within(dialog).getByRole("button", { name: "Save" }));
    await waitFor(() => expect(api.calls).toContain("updateSchedule:sch1"));
    // Its own moment goes back to the second, not as the minute the date fields can hold.
    await waitFor(() => expect(store.getState().schedules.s1![0]).toMatchObject({ title: "Shipped", cron }));
  });

  it("keeps Run now and Resume for the person: either starts billed runs on the task's own permission", async () => {
    // THE MUTANT: Resume unmarked, so an agent re-enables a task the person paused.
    await mount({ schedules: [schedule({ enabled: false, nextRunAt: null })] });
    fireEvent.click(task("Morning triage"));
    fireEvent.click(await screen.findByRole("button", { name: "More for Morning triage" }));
    for (const name of ["Run now", "Resume"]) {
      expect(await screen.findByRole("menuitem", { name })).toHaveAttribute("data-no-agent", "scheduled run");
    }
  });

  it("keeps the Run now of a task with no runs yet for the person", async () => {
    // THE MUTANT: the empty state's Run now unmarked while the menu's is, so an agent starts a billed run from it.
    await mount({ schedules: [schedule()] });
    fireEvent.click(task("Morning triage"));
    await screen.findByRole("heading", { name: "No runs yet" });
    expect(screen.getByRole("button", { name: "Run now" })).toHaveAttribute("data-no-agent", "scheduled run");
  });

  it("draws the trash beside Delete task", async () => {
    await mount({ schedules: [schedule()] });
    fireEvent.click(task("Morning triage"));
    fireEvent.click(await screen.findByRole("button", { name: "More for Morning triage" }));
    // THE MUTANT: the row with no icon, alone in a menu where every other row has one.
    expect(drawnGlyph(await screen.findByRole("menuitem", { name: /Delete task/ }))).toEqual(glyphOf("trash"));
  });

  it("runs the task now through the method that leaves its clock alone, and opens the run it made", async () => {
    const { api } = await mount({ schedules: [schedule()] });
    fireEvent.click(task("Morning triage"));
    fireEvent.click(await screen.findByRole("button", { name: "More for Morning triage" }));
    fireEvent.click(await screen.findByRole("menuitem", { name: "Run now" }));
    await waitFor(() => expect(api.calls).toContain("runScheduleNow:sch1"));
    // The run is listed under its task and open beside its card — still starting, here.
    await waitFor(() => expect(screen.getByRole("heading", { name: "Starting…" })).toBeInTheDocument());
    expect(within(screen.getByRole("list", { name: "Runs of Morning triage" })).getByText("Starting")).toBeInTheDocument();
  });

  it("names a run that was missed, instead of letting the last one stand in for it", async () => {
    await mount({ schedules: [schedule({ lastRunAt: NOW.getTime() - 8 * DAY, lastSkippedAt: NOW.getTime() - DAY })] });
    fireEvent.click(task("Morning triage"));
    const card = await screen.findByRole("complementary", { name: "Morning triage details" });
    expect(within(card).getByText(/^Missed a run yesterday 12:00 PM$/)).toBeInTheDocument();
  });
});

describe("the column, in the sidebar's place", () => {
  /** The page as the window shows it: over the panes, beside the real sidebar, whose column a page's
   *  sections can take (components/page-nav.tsx). */
  async function mountInWindow(data: FakeData = {}) {
    const api = fakeApi(data);
    const store = createAppStore(api);
    await store.getState().boot();
    render(
      <StoreContext.Provider value={store}>
        <PageNavProvider>
          <Sidebar collapsed={store.getState().sidebarCollapsed} />
          <PageOverlay />
        </PageNavProvider>
      </StoreContext.Provider>,
    );
    act(() => store.getState().openDestinationPage("schedules-page"));
    return { api, store };
  }
  const sidebar = () => document.getElementById("app-sidebar")!;
  const page = () => document.querySelector<HTMLElement>(".page-overlay")!;

  it("is the sidebar's column, the spaces hidden and no Back over it, and none of it in the page", async () => {
    /* The owner, 10-05: "The sidebar for scheduled tasks needs to be the same as the home sidebar and
       the library sidebar. It currently looks darker, there is no corner rounding … It is supposed to be
       the replacement sidebar". And later that day, of its Back: "unnecessary" — the rail opened the
       page, and its lit button and Home put it away. THE MUTANTS: the column left in the page (a
       second, darker sidebar), drawn in the sidebar beside the spaces rather than in their place, or
       under a Back again. */
    const { api } = await mountInWindow({ schedules: [schedule()] });
    const col = within(sidebar()).getByRole("navigation", { name: "Scheduled tasks" });
    expect(col.closest(".sb-page-nav")).not.toBeNull();
    expect(within(sidebar()).queryByRole("button", { name: "Back" })).toBeNull();
    expect(sidebar().querySelector(".sb-list")).toHaveAttribute("hidden");
    expect(page().querySelector(".sched-col")).toBeNull();
    // Still the page's own column: its tasks, and New task opening the page's modal.
    await waitFor(() => expect(api.calls).toContain("listSchedules:s1"));
    expect(await within(col).findByRole("button", { name: /^Morning triage/ })).toBeInTheDocument();
    fireEvent.click(within(col).getByRole("button", { name: "New task" }));
    expect(await screen.findByRole("dialog", { name: "Schedule a task" })).toBeInTheDocument();
  });

  it("stays in the sidebar's column while the sidebar is folded away, and out of the page", async () => {
    // THE MUTANT: the column redrawn in the page once the sidebar is closed.
    await mountInWindow({ settings: { "ui.sidebarCollapsed": true } });
    expect(sidebar().querySelector(".sb-page-nav .sched-col")).not.toBeNull();
    expect(sidebar()).toHaveAttribute("inert");
    expect(page().querySelector(".sched-col")).toBeNull();
  });
});
