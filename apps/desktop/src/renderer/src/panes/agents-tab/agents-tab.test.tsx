import { afterEach, describe, expect, it } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { findSidePane, sessionEvent, type DelegatedChild, type DelegationStrain, type Session, type SessionEvent } from "@realm/contracts";
import { StoreContext, createAppStore, type DelegableModels } from "../../state/store";
import { fakeApi, item, session, space } from "../../state/store.test-fakes";
import { reduceAll } from "../session/transcript-model";
import { SessionPane } from "../session/SessionPane";
import { AgentsTab } from "./AgentsTab";
import { delegationBrief } from "./brief";

const LEAD = session("se1", "s1", { title: "Parent", agentKind: "claude", model: "claude-opus-5-5" });
const LUNA = session("se2", "s1", { title: "Write the tests", agentKind: "codex", model: "gpt-6-luna", status: "running", dispatchedBy: { sessionId: "se1", kind: "agent_run" } });
const FABLE = session("se3", "s1", { title: "Write the migration", agentKind: "claude", model: "claude-fable-5-1", dispatchedBy: { sessionId: "se1", kind: "agent_run" } });
const TAB = item("i20", "s1", { kind: "agents", title: "Agents", refId: "se1" });
const ITEMS = { s1: [
  item("i9", "s1", { kind: "session", title: "Parent", refId: "se1" }),
  item("i8", "s1", { kind: "session", title: "Write the tests", refId: "se2" }),
  item("i7", "s1", { kind: "session", title: "Write the migration", refId: "se3" }),
  TAB,
] };
const NOW = Date.now();
const CHILDREN: DelegatedChild[] = [
  { session: LUNA, goal: "Write the tests", startedAt: NOW - 65_000, settledAt: null, outcome: null, report: null,
    activity: sessionEvent("tool_call", { toolUseId: "t1", name: "Edit", input: { file_path: "apps/desktop/src/Settings.tsx" }, parentToolUseId: null }) },
  { session: FABLE, goal: "Write the migration", startedAt: NOW - 300_000, settledAt: NOW - 120_000, outcome: "done", report: "## Done\n\nAdded the column. **All 12 pass.**", activity: null },
];
const CATALOG: DelegableModels = { own: { kind: "claude", label: "Claude Opus 5.5" }, models: [
  { key: "6-gpt-luna", label: "GPT-6 Luna", kind: "codex", id: "gpt-6-luna", ready: true },
  { key: "5.1-claude-fable", label: "Claude Fable 5.1", kind: "claude", id: "claude-fable-5-1", ready: true },
  { key: "5.5-claude-opus", label: "Claude Opus 5.5", kind: "claude", id: "claude-opus-5-5", ready: true },
  { key: "2-composer", label: "Composer 2", kind: "acp:cursor", id: "composer-2", ready: false },
  { key: "5.4-gpt-nano-openai", label: "openai/gpt-5.4-nano", kind: "acp:fx", id: "openai/gpt-5.4-nano", ready: true },
] };

async function mount(over: { lead?: typeof LEAD; children?: DelegatedChild[]; status?: Record<string, "idle" | "running" | "waiting_permission">; idle?: boolean;
  runs?: string[]; places?: Record<string, number>; transcripts?: Record<string, SessionEvent[]>; catalog?: DelegableModels; log?: SessionEvent[]; heldFrom?: number; visible?: boolean; delays?: Record<string, number>;
  strain?: DelegationStrain } = {}) {
  const lead = over.lead ?? LEAD;
  const api = fakeApi({ items: ITEMS, sessions: [lead, LUNA, FABLE, ...(over.children ?? []).map((c) => c.session).filter((x) => ![lead.id, "se2", "se3"].includes(x.id))],
    delegatedChildren: { se1: over.children ?? CHILDREN }, delegableModels: over.catalog ?? CATALOG,
    sessionEvents: over.log ? { se1: over.log.map((event, i) => ({ seq: i + 1, sessionId: "se1", event })) } : undefined,
    delegatedRuns: over.idle ? {} : { se1: (over.runs ?? ["se2"]).map((id) => ({ sessionId: id, startedAt: 0, detached: true, owned: true, place: over.places?.[id] })) },
    delegationStrain: over.strain ? { se1: over.strain } : undefined });
  Object.assign(api.delays, over.delays);
  const store = createAppStore(api); await store.getState().boot();
  store.setState({
    // `heldFrom`: the lead's transcript holds only its turns from that seq on, as a long lead's opens.
    transcripts: Object.fromEntries(Object.entries(over.transcripts ?? {}).map(([id, evs]) => [id,
      { lastSeq: over.log?.length ?? evs.length, t: over.heldFrom === undefined || id !== "se1" ? reduceAll(evs) : { ...reduceAll(evs), earlier: { from: over.heldFrom, settledAt: null } } }])),
    sessionStatus: { se2: "running", se3: "idle", ...over.status },
    agentProbe: [{ kind: "codex", available: true, version: "x", loggedIn: true, reason: null, models: [{ id: "gpt-6-luna", label: "GPT-6 Luna" }] }],
  });
  await store.getState().openItem("i9");
  const r = render(<StoreContext.Provider value={store}><AgentsTab item={TAB} visible={over.visible ?? true} /></StoreContext.Provider>);
  return { api, store, ...r };
}

const card = (name: RegExp) => screen.findByRole("button", { name });
const chip = (name: RegExp) => screen.findByRole("button", { name, pressed: false });
const send = () => screen.getByRole("button", { name: "Send to this session's agent" });

afterEach(() => cleanup());

describe("the list of a session's sub-agents", () => {
  it("says, per sub-agent, what model it is on, what it was asked, where it stands and what it is doing", async () => {
    await mount();
    const luna = await card(/^Write the tests\. GPT-6 Luna on Codex\. Working, 1m \d+s\. Open it$/);
    expect(luna).toHaveTextContent("apps/desktop/src/Settings.tsx");
  });

  it("a finished one says how it ended and what it reported, in plain prose", async () => {
    await mount();
    const fable = await card(/^Write the migration\. Fable 5\.1 on Claude\. Done, 3m 0s\. Open it$/);
    expect(fable).toHaveTextContent("Done Added the column. All 12 pass.");
  });

  it("one waiting its turn says so and its place in line, with no clock running", async () => {
    const { api, store } = await mount({ status: { se2: "idle" }, places: { se2: 2 } });
    const luna = await card(/^Write the tests\. GPT-6 Luna on Codex\. Waiting for the Mac, 2nd in line\. Open it$/);
    // THE MUTANT: the elapsed time kept, a clock counting work that has not begun.
    expect(luna.querySelector(".subagent-status-pill")).toHaveTextContent(/^Waiting for the Mac · 2nd in line$/);
    expect(screen.getByRole("heading", { name: "Sub-agents 1 waiting for the Mac · 1 done" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Stop all" })).toBeInTheDocument();

    const reads = () => api.calls.filter((c) => c.startsWith("listDelegatedChildren") || c.startsWith("getDelegatedChild")).length;
    const before = reads();
    store.getState().applyDelegationChanged({ sessionId: "se1", placesOnly: true, running: [{ sessionId: "se2", startedAt: 0, detached: true, owned: true, place: 1 }] });
    expect(await card(/^Write the tests\..* Waiting for the Mac, next in line\. Open it$/)).toBeInTheDocument();
    // THE MUTANT: read the list again each time the line moves, once per lead with something in it.
    expect(reads()).toBe(before);
  });

  it("a card opens its sub-agent in the tab's viewer, and Open as session opens it beside the lead", async () => {
    const { store } = await mount();
    fireEvent.click(await card(/^Write the tests\./));
    // Mutant: open the child's session instead — the viewer is how a sub-agent is looked at.
    expect(await screen.findByRole("region", { name: "Sub-agent: Write the tests" })).toBeInTheDocument();
    expect(store.getState().agentsShown["se1"]).toBe("se2");
    fireEvent.click(screen.getByRole("button", { name: "Open as session" }));
    // The running-agents control's preview route: beside the lead, never instead of it.
    await waitFor(() => expect(findSidePane(store.getState().layout!, "i9")?.tabs).toContain("i8"));
  });

  it("re-reads the list whenever the lead's delegation changes", async () => {
    const { api, store } = await mount();
    await card(/^Write the tests\./);
    const before = api.calls.filter((c) => c === "listDelegatedChildren:se1").length;
    store.getState().applyDelegationChanged({ sessionId: "se1", running: [] });
    // Mutant: refresh only on mount — a child that starts, settles or is collected later would never
    // show, and a list that only moves when you reopen it is a list you stop trusting.
    await waitFor(() => expect(api.calls.filter((c) => c === "listDelegatedChildren:se1").length).toBeGreaterThan(before));
  });

  it("re-reads after the socket comes back — what changed while it was down went unannounced", async () => {
    // A lead with nothing in flight and no transcript loaded: the delegated-runs refetch never names
    // it, so only the list's own refetch can. Mutant: drop it from the reconnect.
    const { api, store } = await mount({ idle: true });
    await card(/^Write the tests\./);
    const before = api.calls.filter((c) => c === "listDelegatedChildren:se1").length;
    store.getState().applyConnectionState("reconnecting");
    store.getState().applyConnectionState("connected");
    await waitFor(() => expect(api.calls.filter((c) => c === "listDelegatedChildren:se1").length).toBeGreaterThan(before));
  });

  it("a lead opened with its tab beside it reads its sub-agents once, and a change still reads again", async () => {
    const api = fakeApi({ items: ITEMS, sessions: [LEAD, LUNA, FABLE], delegatedChildren: { se1: CHILDREN },
      delegatedRuns: { se1: [{ sessionId: "se2", startedAt: 0, detached: true, owned: true }] } });
    const store = createAppStore(api); await store.getState().boot();
    store.setState({ transcripts: { se1: { lastSeq: 0, t: reduceAll([]) } }, sessionStatus: { se1: "idle", se2: "running", se3: "idle" } });
    const reads = () => api.calls.filter((c) => c === "listDelegatedChildren:se1").length;
    render(<StoreContext.Provider value={store}>
      <SessionPane item={item("i9", "s1", { kind: "session", refId: "se1", title: "Parent" })} visible />
      <AgentsTab item={TAB} visible />
    </StoreContext.Provider>);
    await card(/^Write the tests\./);
    await screen.findByRole("group", { name: "Agents in this session" });
    // Mutant: the tab's mount reads with `refreshSubagents` again, so one open reads twice.
    expect(reads()).toBe(1);
    store.getState().applyDelegationChanged({ sessionId: "se1", running: [] });
    // Mutant: a change joins the read in flight, or reads nothing once the list is held.
    await waitFor(() => expect(reads()).toBe(2));
  });

  it("a change that names one sub-agent reads that row alone and puts it in its place", async () => {
    const held = { se1: [...CHILDREN] };
    const api = fakeApi({ items: ITEMS, sessions: [LEAD, LUNA, FABLE], delegatedChildren: held });
    const store = createAppStore(api); await store.getState().boot();
    store.setState({ transcripts: { se1: { lastSeq: 0, t: reduceAll([]) } } });
    await store.getState().loadSubagents("se1");
    const reads = () => api.calls.filter((c) => c === "listDelegatedChildren:se1").length;
    expect(reads()).toBe(1);

    held.se1 = [{ ...CHILDREN[0]!, settledAt: NOW, outcome: "done", report: "All green" }, CHILDREN[1]!];
    store.getState().applyDelegationChanged({ sessionId: "se1", running: [], childId: "se2" });
    await waitFor(() => expect(store.getState().subagents.se1?.[0]?.outcome).toBe("done"));
    // Mutant: ignore `childId`, and a lead with 170 runs re-reads all of them on every begin and settle.
    expect(reads()).toBe(1);
    expect(api.calls).toContain("getDelegatedChild:se1:se2");
    // The rows that did not move are the same rows, so nothing else on screen draws again.
    expect(store.getState().subagents.se1?.[1]).toBe(CHILDREN[1]);
  });

  it("a sub-agent that just began joins the end of the list; a session that is not one leaves it alone", async () => {
    const NEW = session("se4", "s1", { title: "Write the docs", agentKind: "claude", status: "running", dispatchedBy: { sessionId: "se1", kind: "agent_run" } });
    const held = { se1: [...CHILDREN] };
    const api = fakeApi({ items: ITEMS, sessions: [LEAD, LUNA, FABLE, NEW], delegatedChildren: held });
    const store = createAppStore(api); await store.getState().boot();
    store.setState({ transcripts: { se1: { lastSeq: 0, t: reduceAll([]) } } });
    await store.getState().loadSubagents("se1");

    held.se1 = [...CHILDREN, { session: NEW, goal: "Write the docs", startedAt: NOW, settledAt: null, outcome: null, report: null, activity: null }];
    store.getState().applyDelegationChanged({ sessionId: "se1", running: [], childId: "se4" });
    await waitFor(() => expect(store.getState().subagents.se1?.map((c) => c.session.id)).toEqual(["se2", "se3", "se4"]));

    // A peer the lead asked a question is announced too, and is nobody's sub-agent.
    store.getState().applyDelegationChanged({ sessionId: "se1", running: [], childId: "01ARZ3NDEKTSV4RRFFQ69G5TMX" });
    await waitFor(() => expect(api.calls).toContain("getDelegatedChild:se1:01ARZ3NDEKTSV4RRFFQ69G5TMX"));
    expect(store.getState().subagents.se1?.map((c) => c.session.id)).toEqual(["se2", "se3", "se4"]);

    // One deleted under the lead is no longer its sub-agent, and leaves the list.
    held.se1 = [...CHILDREN];
    store.getState().applyDelegationChanged({ sessionId: "se1", running: [], childId: "se4" });
    await waitFor(() => expect(store.getState().subagents.se1?.map((c) => c.session.id)).toEqual(["se2", "se3"]));
  });

  it("a change naming one sub-agent while the list is being read reads the list again", async () => {
    const api = fakeApi({ items: ITEMS, sessions: [LEAD, LUNA, FABLE], delegatedChildren: { se1: CHILDREN } });
    const store = createAppStore(api); await store.getState().boot();
    store.setState({ transcripts: { se1: { lastSeq: 0, t: reduceAll([]) } } });
    await store.getState().loadSubagents("se1");
    const reads = () => api.calls.filter((c) => c === "listDelegatedChildren:se1").length;
    const reading = store.getState().refreshSubagents("se1");
    // Mutant: patch the row anyway, and the read in flight lands after it, from before the change.
    store.getState().applyDelegationChanged({ sessionId: "se1", running: [], childId: "se2" });
    expect(reads()).toBe(3);
    await reading;
  });

  it("a change while an open's read is in flight reads again, after the change", async () => {
    const api = fakeApi({ items: ITEMS, sessions: [LEAD, LUNA, FABLE], delegatedChildren: { se1: CHILDREN } });
    const store = createAppStore(api); await store.getState().boot();
    store.setState({ transcripts: { se1: { lastSeq: 0, t: reduceAll([]) } } });
    const reads = () => api.calls.filter((c) => c === "listDelegatedChildren:se1").length;
    const opening = store.getState().loadSubagents("se1");
    const joined = store.getState().loadSubagents("se1");
    expect(reads()).toBe(1);
    // Mutant: a change joins the open's read, which may have been answered before the change.
    store.getState().applyDelegationChanged({ sessionId: "se1", running: [] });
    expect(reads()).toBe(2);
    await Promise.all([opening, joined]);
  });

  it("says plainly when there are none yet, and where to start — one composition, not a header over nothing", async () => {
    await mount({ children: [] });
    expect(await screen.findByRole("heading", { name: "Hand work to sub-agents" })).toBeInTheDocument();
    expect(screen.getByText(/Pick models below and say what to build/)).toBeInTheDocument();
    // The list's own head is the populated state's; over an empty list it was the top-left label the
    // owner asked to have gone.
    expect(screen.queryByRole("heading", { name: /^Sub-agents/ })).toBeNull();
  });

  it("opens on the sub-agent a transcript line asked for, and back on all of them for the head's", async () => {
    const { store } = await mount();
    await card(/^Write the migration\./);
    await store.getState().openAgentsTab("se1", { childId: "se3" });
    expect(await screen.findByRole("region", { name: "Sub-agent: Write the migration" })).toBeInTheDocument();
    // Absent leaves it where it was — the side pane's "+" reopening the tab does not reset it.
    await store.getState().openAgentsTab("se1");
    expect(screen.getByRole("region", { name: "Sub-agent: Write the migration" })).toBeInTheDocument();
    await store.getState().openAgentsTab("se1", { childId: null });
    await waitFor(() => expect(screen.queryByRole("region", { name: /^Sub-agent:/ })).toBeNull());
    expect(await card(/^Write the migration\./)).toBeInTheDocument();
  });

  it("says when the lead stands on a wallpaper, so a sub-agent open in it takes the canvas the wall is laid on (12-18)", async () => {
    // THE MUTANT: the mark dropped, or set whatever the background, so the tab under an open sub-agent
    // shows the desktop beside a wall, or paints the canvas beside a see-through session.
    const { store, container } = await mount();
    const tab = container.querySelector(".subagents")!;
    store.setState({ background: "rain-boulevard" });
    await waitFor(() => expect(tab).toHaveAttribute("data-over-wall"));
    store.setState({ background: "off" });
    await waitFor(() => expect(tab).not.toHaveAttribute("data-over-wall"));
  });
});

describe("the lead's own harness sub-agents", () => {
  const background = (id: string, description: string, ts: number) => [
    sessionEvent("tool_call", { toolUseId: id, name: "Agent", input: { description, run_in_background: true }, parentToolUseId: null }, ts),
    sessionEvent("tool_result", { toolUseId: id, content: "Async agent launched successfully.", isError: false }, ts + 500),
    sessionEvent("background_task", { toolUseId: id, status: "running" }, ts + 600),
  ];
  const leadTranscript = [...background("a1", "Teams rule engine", NOW - 90_000), ...background("a2", "Realmite runner game", NOW - 30_000),
    sessionEvent("background_task", { toolUseId: "a2", status: "stopped" }, NOW - 10_000)];

  it("are cards beside the delegated ones, each with its state, counted in the head", async () => {
    await mount({ transcripts: { se1: leadTranscript }, status: { se1: "idle" } });
    // Mutant: list only `children` — the agents the chip counts are nowhere in the tab it opens.
    const engine = await card(/^Teams rule engine, inside Claude\b.*\. Working, 1m \d+s\. Open it$/);
    expect(engine.closest("li")).toHaveAttribute("data-state", "working");
    expect(await card(/^Realmite runner game, inside Claude\b.*\. Done, 20s\. Open it$/)).toBeInTheDocument();
    expect(screen.getByRole("heading", { name: /^Sub-agents/ })).toHaveTextContent("2 running · 2 done");
  });

  it("are listed with no delegated children at all, instead of the empty state", async () => {
    await mount({ children: [], idle: true, transcripts: { se1: leadTranscript }, status: { se1: "idle" } });
    expect(await card(/^Teams rule engine, inside/)).toBeInTheDocument();
    expect(screen.queryByRole("heading", { name: "Hand work to sub-agents" })).toBeNull();
  });

  it("open in the tab's viewer, from a card or from a transcript row", async () => {
    const { store } = await mount({ transcripts: { se1: leadTranscript }, status: { se1: "idle" } });
    fireEvent.click(await card(/^Teams rule engine, inside/));
    expect(await screen.findByRole("region", { name: "Sub-agent: Teams rule engine" })).toBeInTheDocument();
    // Mutant: resolve the ask against session ids only — a harness agent never opens.
    await store.getState().openAgentsTab("se1", { childId: "a2" });
    expect(await screen.findByRole("region", { name: "Sub-agent: Realmite runner game" })).toBeInTheDocument();
    // No session behind it: nothing to message, stop alone, or open as a session — so none is drawn.
    expect(screen.queryByRole("button", { name: "Open as session" })).toBeNull();
    expect(screen.queryByRole("textbox", { name: /^Message/ })).toBeNull();
  });

  describe("of a long lead, started before the turns its transcript holds", () => {
    const replies = Array.from({ length: 3 }, (_, i) => sessionEvent("user_message", { text: `later ${i}`, attachments: [] }, NOW - 5_000 + i));
    const log = [...background("a1", "Teams rule engine", NOW - 90_000), ...replies];
    const longLead = { children: [], idle: true, log, transcripts: { se1: replies }, heldFrom: 4, status: { se1: "idle" as const } };

    it("are listed, read without reading the lead's earlier turns", async () => {
      const { api } = await mount(longLead);
      // Mutant: list from the held tail alone — the agent the lead started first is missing from its tab.
      expect(await card(/^Teams rule engine, inside/)).toBeInTheDocument();
      expect(api.calls).toContain("sessionHarnessAgents:se1:4");
      // Mutant: read the whole log back instead — what a long lead's tab must not cost.
      expect(api.calls.filter((c) => c.startsWith("sessionEventsBefore:se1:4"))).toEqual([]);
    });

    it("are asked for again when the held turns move back before the first read answers", async () => {
      const longer = [...background("a1", "Teams rule engine", NOW - 90_000), ...replies, ...replies];
      const { api, store } = await mount({ ...longLead, log: longer, heldFrom: 7, delays: { "sessionHarnessAgents:se1": 250 } });
      await waitFor(() => expect(api.calls).toContain("sessionHarnessAgents:se1:7"));
      // What an open does once its first page is drawn: reads the rest of the tail in front of it.
      const cur = store.getState().transcripts.se1!;
      store.setState({ transcripts: { ...store.getState().transcripts, se1: { ...cur, t: { ...cur.t, earlier: { from: 4, settledAt: null } } } } });
      // Mutant: ask once per session — the first answer is for a stretch now held, dropped, never asked again.
      expect(await card(/^Teams rule engine, inside/)).toBeInTheDocument();
      expect(api.calls).toContain("sessionHarnessAgents:se1:4");
    });

    it("are not read while the tab is hidden", async () => {
      const { api } = await mount({ ...longLead, visible: false });
      await screen.findByRole("heading", { name: "Hand work to sub-agents" });
      // Mutant: read on mount — a tab restored behind another reads for a list nobody sees.
      expect(api.calls.filter((c) => c.startsWith("sessionHarnessAgents:"))).toEqual([]);
    });

    it("take the stop that lands after they were read", async () => {
      const { store } = await mount(longLead);
      await card(/^Teams rule engine, inside Claude\b.*\. Working,/);
      // Mutant: fold an outcome only onto a held block — the early agent works forever.
      store.getState().applySessionEvent({ seq: 7, sessionId: "se1", event: sessionEvent("background_task", { toolUseId: "a1", status: "stopped" }, NOW - 1_000), ephemeral: false });
      expect(await card(/^Teams rule engine, inside Claude\b.*\. Done, 1m \d+s\. Open it$/)).toBeInTheDocument();
    });

    it("say a blocking one cut off before those turns stopped, while the lead works on", async () => {
      const blocking = [sessionEvent("tool_call", { toolUseId: "b1", name: "Task", input: { description: "Dig" }, parentToolUseId: null }, NOW - 90_000), ...replies];
      await mount({ ...longLead, log: blocking, heldFrom: 2, status: { se1: "running" } });
      // Mutant: read them as live as the lead — a call from a turn long over ticks as working.
      expect(await card(/^Dig, inside Claude\. Stopped\. Open it$/)).toBeInTheDocument();
    });
  });
});

async function mountBuild(options?: Parameters<typeof mount>[0]) {
  const mounted = await mount(options);
  await mounted.store.getState().openAgentsTab("se1", { compose: true });
  return mounted;
}

describe("Build with", () => {
  it("sends the lead a brief naming the chosen model — and not the prompter's draft with it", async () => {
    const { api, store } = await mountBuild();
    // A half-written message in the lead's own prompter, with a file on it.
    store.setState({ pendingAttachments: { se1: [{ path: "/tmp/shot.png", mime: "image/png", name: "shot.png", size: 1 }] } });
    fireEvent.click(await chip(/GPT-6 Luna/));
    fireEvent.change(screen.getByRole("textbox", { name: "What to build" }), { target: { value: "Add the dark-mode toggle." } });
    fireEvent.click(send());
    await waitFor(() => expect(api.sent).toHaveLength(1));
    // Mutant: send through `sendMessage` — the prompter's attachment would ride along with a message
    // that never asked for it.
    expect(api.sent[0]).toEqual({ id: "se1", attachments: [], text: delegationBrief({
      work: "Add the dark-mode toggle.", split: false, picks: [{ label: "GPT-6 Luna", own: false, task: "" }] }) });
  });

  it("suggests the vendors' own models, never the first entry of a proxy's long catalog", async () => {
    await mountBuild();
    await chip(/GPT-6 Luna/);
    const chips = [...document.querySelectorAll(".subagents-pick .subagents-pick-label")].map((n) => n.textContent);
    // Mutant: suggest the first ready model of every harness — fx's first of 165 becomes a chip.
    expect(chips).toEqual(["Claude Opus 5.5", "Claude Fable 5.1", "GPT-6 Luna", "More models"]);
  });

  it("never offers the session's own default model a second time under its full name", async () => {
    // A lead on Claude's default is "Fable 5.1"; the catalog calls the same model "Claude Fable 5.1".
    // Mutant: compare the two names as written — the strip offers Fable twice.
    await mountBuild({ catalog: { ...CATALOG, own: { kind: "claude", label: "Fable 5.1" } } });
    await chip(/GPT-6 Luna/);
    const chips = [...document.querySelectorAll(".subagents-pick .subagents-pick-label")].map((n) => n.textContent);
    expect(chips).toEqual(["Fable 5.1", "Claude Opus 5.5", "GPT-6 Luna", "More models"]);
  });

  it("the session's own model is offered first, and picking it names no model", async () => {
    const { api } = await mountBuild();
    fireEvent.click(await chip(/Claude Opus 5\.5.*this session/));
    fireEvent.change(screen.getByRole("textbox", { name: "What to build" }), { target: { value: "Refactor it." } });
    fireEvent.click(send());
    await waitFor(() => expect(api.sent).toHaveLength(1));
    expect(api.sent[0]!.text).toContain("leave constraints.model out");
  });

  it("split by model gives each model its own part", async () => {
    const { api } = await mountBuild();
    fireEvent.click(await chip(/GPT-6 Luna/));
    fireEvent.click(await chip(/Claude Opus 5\.5.*this session/));
    fireEvent.click(screen.getByRole("button", { name: "Split by model" }));
    fireEvent.change(screen.getByRole("textbox", { name: "What GPT-6 Luna should do" }), { target: { value: "Write the toggle" } });
    fireEvent.change(screen.getByRole("textbox", { name: "What Claude Opus 5.5 should do" }), { target: { value: "Review it" } });
    fireEvent.click(send());
    await waitFor(() => expect(api.sent).toHaveLength(1));
    expect(api.sent[0]!.text.split("\n").filter((l) => l.startsWith("- "))).toEqual([
      "- GPT-6 Luna: Write the toggle",
      "- Your own model (Claude Opus 5.5), with constraints.model left out: Review it",
    ]);
  });

  it("More models lists every model by harness; one picked there joins the chips, one not ready cannot be picked", async () => {
    await mountBuild();
    fireEvent.click(await screen.findByRole("button", { name: "More models" }));
    const list = await screen.findByRole("listbox", { name: "Models" });
    expect(within(list).getAllByRole("group").map((g) => g.getAttribute("aria-label"))).toEqual(["This session", "Codex", "Claude", "Cursor", "fx"]);
    fireEvent.click(within(list).getByRole("option", { name: /Claude Fable 5\.1/ }));
    expect(within(list).getByRole("option", { name: /Claude Fable 5\.1/ })).toHaveAttribute("aria-selected", "true");
    // Mutant: let an unready harness's row toggle — a sub-agent the server would refuse to start.
    const composer = within(list).getByRole("option", { name: /Composer 2/ });
    expect(composer).toHaveAttribute("aria-disabled", "true");
    fireEvent.click(composer);
    expect(composer).toHaveAttribute("aria-selected", "false");
    expect(screen.getByRole("button", { name: /Claude Fable 5\.1/, pressed: true })).toBeInTheDocument();
  });

  it("the chooser's search narrows by model or by harness", async () => {
    await mountBuild();
    fireEvent.click(await screen.findByRole("button", { name: "More models" }));
    const search = await screen.findByRole("textbox", { name: "Search models" });
    fireEvent.change(search, { target: { value: "luna" } });
    expect(within(screen.getByRole("listbox", { name: "Models" })).getAllByRole("option").map((o) => o.textContent)).toEqual(["GPT-6 Luna"]);
    fireEvent.change(search, { target: { value: "claude" } });
    expect(within(screen.getByRole("listbox", { name: "Models" })).getAllByRole("option").map((o) => o.textContent))
      .toEqual(["Claude Opus 5.5Claude", "Claude Fable 5.1"]);
  });

  it("will not send without a model, or without anything to build", async () => {
    await mountBuild();
    fireEvent.change(await screen.findByRole("textbox", { name: "What to build" }), { target: { value: "Something" } });
    expect(send()).toBeDisabled();
    fireEvent.click(await chip(/GPT-6 Luna/));
    expect(send()).toBeEnabled();
    fireEvent.change(screen.getByRole("textbox", { name: "What to build" }), { target: { value: "" } });
    expect(send()).toBeDisabled();
  });

  it("Implement with… starts the composer from the plan, and calls it the plan", async () => {
    const { api, store } = await mount();
    await store.getState().openAgentsTab("se1", { plan: "1. Carry the plan.\n2. Draw it." });
    const field = await screen.findByRole("textbox", { name: "What to build" });
    await waitFor(() => expect(field).toHaveValue("1. Carry the plan.\n2. Draw it."));
    fireEvent.click(await chip(/GPT-6 Luna/));
    fireEvent.click(send());
    await waitFor(() => expect(api.sent).toHaveLength(1));
    expect(api.sent[0]!.text).toContain("The plan:\n\n1. Carry the plan.\n2. Draw it.");
  });

  it("a lead waiting on its plan: answered Keep planning, switched to Build, and only then sent the brief", async () => {
    const lead = session("se1", "s1", { title: "Parent", agentKind: "claude", model: "claude-opus-5-5", permissionMode: "plan", status: "waiting_permission" });
    const { api, store } = await mountBuild({ lead, status: { se1: "waiting_permission" } });
    store.setState({ transcripts: { se1: { lastSeq: 1, t: reduceAll([sessionEvent("permission_request", {
      requestId: "r1", toolName: "ExitPlanMode", input: { plan: "x" }, title: "Exit plan mode?", suggestions: [] })]) } } });
    expect(await screen.findByText("Sending answers the open plan with Keep planning and switches to Build.")).toBeInTheDocument();
    fireEvent.click(await chip(/GPT-6 Luna/));
    fireEvent.change(screen.getByRole("textbox", { name: "What to build" }), { target: { value: "Build it." } });
    fireEvent.click(send());
    await waitFor(() => expect(api.sent).toHaveLength(1));
    // Mutant: send first — a lead still in Plan can only start sub-agents that read.
    const deny = api.calls.indexOf("respondPermission:se1:r1:deny");
    const leave = api.calls.lastIndexOf("setSessionOptions:se1");
    const brief = api.calls.findIndex((c) => c.startsWith("sendMessage:se1="));
    expect(deny).toBeGreaterThan(-1);
    expect(leave).toBeGreaterThan(deny);
    expect(brief).toBeGreaterThan(leave);
    expect(store.getState().sessions["se1"]!.permissionMode).toBe("default");
  });

  it("reads a lead it holds only as a list row whole, and says what sending will do to its mode", async () => {
    // Another profile's lead: `sessions.listAll` gave this window its list row, which has no mode.
    const lead = session("se9", "s9", { title: "Thesis lead", agentKind: "claude", model: "claude-opus-5-5", permissionMode: "plan" });
    const tab = item("i29", "s9", { kind: "agents", title: "Agents", refId: "se9" });
    const api = fakeApi({ spaces: [space("s1", "p1", "Versed"), space("s9", "p2", "Thesis")], items: { s9: [item("i19", "s9", { kind: "session", title: "Thesis lead", refId: "se9" }), tab] },
      sessions: [lead], delegatedChildren: { se9: [] }, delegableModels: CATALOG });
    const store = createAppStore(api); await store.getState().boot();
    expect(store.getState().sessions.se9).toBeUndefined();
    render(<StoreContext.Provider value={store}><AgentsTab item={tab} visible /></StoreContext.Provider>);
    await store.getState().openAgentsTab("se9", { compose: true });
    expect(await screen.findByText("Sending switches this session from Plan to Build.")).toBeInTheDocument();
    expect(api.calls).toContain("getSession:se9");
  });
});

/** A sub-agent waiting on a Bash permission, as its own transcript holds it. */
const ASKING = session("se4", "s1", { title: "Dark-mode toggle", agentKind: "codex", model: "gpt-6-luna", status: "waiting_permission", permissionMode: "bypassPermissions",
  dispatchedBy: { sessionId: "se1", kind: "agent_run" } });
const ASK_EVENTS: SessionEvent[] = [sessionEvent("permission_request", { requestId: "r9", toolName: "Bash", input: { command: "pnpm vitest run settings" }, title: "Allow Bash?", suggestions: [] })];
const asking = (over: Partial<DelegatedChild> = {}): DelegatedChild => ({ session: ASKING, goal: "You are a builder.\nAdd the dark-mode toggle.", startedAt: NOW - 30_000,
  settledAt: null, outcome: null, report: null, activity: null, ...over });

describe("the orchestrator", () => {
  it("a waiting card carries its request, says who asks, and Allow answers the CHILD's request", async () => {
    // THE MUTANT: answer with the lead's id — the request sits on the child's session, not the lead's.
    const { api } = await mount({ children: [...CHILDREN, asking()], runs: ["se2", "se4"], status: { se4: "waiting_permission" }, transcripts: { se4: ASK_EVENTS } });
    await card(/^Dark-mode toggle\./);
    expect(screen.getByRole("group", { name: "Waiting in Dark-mode toggle" })).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Allow" }));
    await waitFor(() => expect(api.calls).toContain("respondPermission:se4:r9:allow"));
  });

  it("Escape on a waiting card leaves it for the card's own button, and answers nothing", async () => {
    // THE MUTANT: let the card take Escape as Deny, as it does in the transcript.
    const { api } = await mount({ children: [asking()], runs: ["se4"], status: { se4: "waiting_permission" }, transcripts: { se4: ASK_EVENTS } });
    const head = await card(/^Dark-mode toggle\./);
    fireEvent.keyDown(screen.getByRole("button", { name: "Allow" }), { key: "Escape" });
    await waitFor(() => expect(head).toHaveFocus());
    expect(api.calls.some((c) => c.startsWith("respondPermission:"))).toBe(false);
  });

  it("orders what needs you first, then what is working, then what has ended", async () => {
    // THE MUTANT: start order only — the waiting card, started last, sits at the bottom.
    await mount({ children: [...CHILDREN, asking()], runs: ["se2", "se4"], status: { se4: "waiting_permission" }, transcripts: { se4: ASK_EVENTS } });
    await card(/^Dark-mode toggle\./);
    const order = [...document.querySelectorAll(".subagents-list > li.subagent .subagent-task")].map((n) => n.textContent);
    expect(order).toEqual(["Dark-mode toggle", "Write the tests", "Write the migration"]);
    expect(screen.getByRole("heading", { name: /Sub-agents/ })).toHaveTextContent("1 needs you · 1 running · 1 done");
  });

  it("Stop interrupts the child, and is not offered once it has ended", async () => {
    // THE MUTANT: offer Stop on a settled child — a button whose only effect is nothing.
    const { api, store } = await mount();
    fireEvent.click(await card(/^Write the tests\./));
    // Stop is on the log's closing row, which moves into the transcript once the child's log is read.
    await waitFor(() => {
      fireEvent.click(screen.getByRole("button", { name: "Stop Write the tests" }));
      expect(api.calls).toContain("interrupt:se2");
    });
    await store.getState().openAgentsTab("se1", { childId: "se3" });
    await screen.findByRole("region", { name: "Sub-agent: Write the migration" });
    expect(screen.queryByRole("button", { name: "Stop Write the migration" })).toBeNull();
  });

  it("a message goes to the child; the field warns that the lead may not see it only once the run has ended", async () => {
    // THE MUTANTS: send to the lead; say the warning always, or never.
    const { api, store } = await mount();
    fireEvent.click(await card(/^Write the tests\./));
    const field = await screen.findByRole("textbox", { name: "Message Write the tests" });
    expect(field.getAttribute("title")).toBe("Goes to this agent only.");
    fireEvent.change(field, { target: { value: "Use the existing toggle." } });
    fireEvent.keyDown(field, { key: "Enter" });
    await waitFor(() => expect(api.sent).toContainEqual(expect.objectContaining({ id: "se2", text: "Use the existing toggle." })));
    await store.getState().openAgentsTab("se1", { childId: "se3" });
    expect((await screen.findByRole("textbox", { name: "Message Write the migration" })).getAttribute("title"))
      .toBe("Goes to this agent only. If its run was already collected, Parent will not see the reply.");
  });

  it("says the budget as working time spent of the whole, only where there is a budget", async () => {
    // THE MUTANT: "of —" on a child whose record kept no budget.
    const { container } = await mount({ children: [
      { ...CHILDREN[0]!, budgetMs: 660_000, working: { ms: 161_000, at: Date.now() } },
      CHILDREN[1]!,
    ] });
    await card(/^Write the tests\./);
    const budgets = [...container.querySelectorAll(".subagent-budget")].map((n) => n.textContent);
    expect(budgets).toHaveLength(1);
    expect(budgets[0]).toMatch(/^2m 4\ds of 11m 0s$/);
  });

  it("says where each child works and in which mode — an inherited Full access is visible", async () => {
    const { store, container } = await mount({ children: [asking()], runs: ["se4"], status: { se4: "waiting_permission" }, transcripts: { se4: ASK_EVENTS } });
    store.setState({ environments: { "01ARZ3NDEKTSV4RRFFQ69G5FAV": { id: "01ARZ3NDEKTSV4RRFFQ69G5FAV", spaceId: "s1", path: "/r/wt/dark", branch: "realm/dark-mode-toggle",
      kind: "worktree", portBlockStart: null, createdAt: 0, updatedAt: 0 } } });
    await card(/^Dark-mode toggle\./);
    await waitFor(() => expect(container.querySelector(".subagent-where")).toHaveTextContent("realm/dark-mode-toggle"));
    expect(container.querySelector(".subagent-mode")).toHaveTextContent("Full access");
  });

  it("nests the agents a child runs inside its harness under that child, not beside it", async () => {
    // THE MUTANT: list them at the top level, as if the lead had started them.
    const task = sessionEvent("tool_call", { toolUseId: "tk1", name: "Task", input: { description: "Survey fixtures" }, parentToolUseId: null });
    const { container } = await mount({ transcripts: { se2: [task] } });
    await card(/^Write the tests\./);
    const nested = await screen.findByRole("button", { name: "Watch Survey fixtures, in the agent" });
    expect(nested.closest("li.subagent")).toHaveAttribute("data-state", "working");
    expect(within(nested.closest("li.subagent") as HTMLElement).getByText("Write the tests")).toBeInTheDocument();
    expect(container.querySelectorAll(".subagents-list > li.subagent")).toHaveLength(2);
  });

  it("nests a sub-agent's own sub-agents under it, and theirs under them, each saying how far down it is", async () => {
    const grand = session("se5", "s1", { title: "Agent: Check the copy", dispatchedBy: { sessionId: "se3", kind: "agent_run" } });
    const great = session("se6", "s1", { title: "Read the style guide", dispatchedBy: { sessionId: "se5", kind: "agent_run" } });
    await mount({ children: [CHILDREN[0]!, { ...CHILDREN[1]!, children: [{ session: grand, goal: "Check the copy", startedAt: NOW - 200_000, settledAt: NOW - 150_000,
      outcome: "done", report: "Fine.", activity: null, children: [{ session: great, goal: "Read it", startedAt: NOW - 190_000, settledAt: NOW - 180_000,
        outcome: "done", report: "Read.", activity: null }] }] }] });
    const g = await card(/^Check the copy\./);
    expect(g.closest("li.subagent")).toHaveAttribute("data-nested");
    expect(g.closest("li.subagent")!.parentElement!.closest("li.subagent")).toHaveTextContent("Write the migration");
    expect(g).toHaveTextContent("2 levels down");
    const gg = await card(/^Read the style guide\./);
    expect(gg.closest("li.subagent")!.parentElement!.closest("li.subagent")).toHaveAttribute("data-child", "se5");
    expect(gg).toHaveTextContent("3 levels down");
    // A sub-agent of the lead itself is one level down, which every card in the tab is: it says nothing.
    expect(await card(/^Write the migration\./)).not.toHaveTextContent("levels down");
  });

  it("counts every sub-agent in the tree in its head, at any depth, the way the strain line counts them", async () => {
    const grand = session("se5", "s1", { title: "Check the copy", dispatchedBy: { sessionId: "se3", kind: "agent_run" } });
    const great = session("se6", "s1", { title: "Read the style guide", dispatchedBy: { sessionId: "se5", kind: "agent_run" } });
    const deep = { session: great, goal: "Read it", startedAt: NOW - 190_000, settledAt: null, outcome: null, report: null, activity: null };
    const mid = { session: grand, goal: "Check the copy", startedAt: NOW - 200_000, settledAt: null, outcome: null, report: null, activity: null, children: [deep] };
    await mount({ children: [CHILDREN[0]!, { ...CHILDREN[1]!, children: [mid] }], runs: ["se2", "se5", "se6"], status: { se5: "running", se6: "running" } });
    await card(/^Write the tests\./);
    // The lead holds one running card of its own; two more run beneath the finished one.
    expect(screen.getByRole("heading", { name: /^Sub-agents/ })).toHaveTextContent("3 running · 1 done");
  });

  it("titles a card by the child's session title, and not by an old 'Agent: …' clip of its goal", async () => {
    await mount({ children: [asking()], runs: ["se4"], status: { se4: "waiting_permission" }, transcripts: { se4: ASK_EVENTS } });
    // The goal opens with boilerplate; the session's own title is the task's name.
    expect(await card(/^Dark-mode toggle\./)).toBeInTheDocument();
  });

  it("says why Realm stopped a child itself", async () => {
    await mount({ children: [{ ...CHILDREN[1]!, outcome: "stopped", report: null,
      note: "Stopped when the session that started it went to Plan: Realm cannot hold Cursor to a read-only mode." }] });
    expect(await card(/^Write the migration\. .*Stopped/)).toHaveTextContent("Realm cannot hold Cursor to a read-only mode.");
  });
});

/** A lead with more sub-agents than one page holds: Task 01 the oldest, Task 25 the newest. */
const pad = (n: number) => String(n).padStart(2, "0");
const ended = (n: number, over: Partial<Session> = {}): DelegatedChild => ({
  session: session(`p${pad(n)}`, "s1", { title: `Task ${pad(n)}`, agentKind: "claude", createdAt: n * 1000, dispatchedBy: { sessionId: "se1", kind: "agent_run" }, ...over }),
  goal: `Task ${pad(n)}`, startedAt: NOW - (30 - n) * 60_000, settledAt: NOW - (30 - n) * 60_000 + 30_000, outcome: "done", report: "Done.", activity: null,
});
const MANY = Array.from({ length: 25 }, (_, i) => ended(i + 1));
const held = (store: ReturnType<typeof createAppStore>) => store.getState().subagents.se1?.map((c) => c.session.id);
const taskCards = () => screen.getAllByRole("button", { name: /^Task \d\d\./ }).map((b) => b.getAttribute("aria-label")!.slice(0, 7));

async function paged(children: DelegatedChild[] = MANY) {
  const data = { se1: [...children] };
  const api = fakeApi({ items: ITEMS, sessions: [LEAD, ...children.map((c) => c.session)], delegatedChildren: data });
  const store = createAppStore(api); await store.getState().boot();
  store.setState({ transcripts: { se1: { lastSeq: 0, t: reduceAll([]) } } });
  await store.getState().loadSubagents("se1");
  return { api, store, data };
}

describe("a lead with more sub-agents than a page", () => {
  it("opens on the newest page alone, and Show older brings the rest in, in the tab's order, until there are none", async () => {
    const { api } = await mount({ children: MANY, idle: true });
    await card(/^Task 25\./);
    // Mutant: read every one at the open, as the store did before paging.
    expect(taskCards()).toEqual(Array.from({ length: 20 }, (_, i) => `Task ${pad(i + 6)}`));
    expect(api.calls.filter((c) => c.startsWith("listDelegatedChildren:se1"))).toEqual(["listDelegatedChildren:se1"]);
    // The sidebar's Show all, whose ink styles.test.ts holds; never the chips' faint More models.
    expect(screen.getByRole("button", { name: "Show older" }).className).toBe("agents-more");

    fireEvent.click(screen.getByRole("button", { name: "Show older" }));
    await card(/^Task 01\./);
    // From the oldest it holds, and nothing read twice.
    expect(api.calls).toContain("listDelegatedChildren:se1:before:p06");
    expect(taskCards()).toEqual(Array.from({ length: 25 }, (_, i) => `Task ${pad(i + 1)}`));
    // Mutant: keep the row once the last page is in, which reads an empty page on every press.
    expect(screen.queryByRole("button", { name: "Show older" })).toBeNull();
  });

  it("counts the ones not held yet in the head, and Show older brings the first of them into view", async () => {
    const scrolled: string[] = [];
    const into = Element.prototype.scrollIntoView;
    Element.prototype.scrollIntoView = function (this: Element) { const id = (this as HTMLElement).dataset.child; if (id) scrolled.push(id); };
    try {
      await mount({ children: MANY, idle: true });
      await card(/^Task 25\./);
      const head = screen.getByRole("heading", { name: /^Sub-agents/ });
      // Mutant: the roll-up of the held rows alone, which says 20 of a lead with 25.
      expect(head).toHaveTextContent("20 done · 5 older");
      fireEvent.click(screen.getByRole("button", { name: "Show older" }));
      await card(/^Task 01\./);
      expect(head).toHaveTextContent("25 done");
      expect(head).not.toHaveTextContent("older");
      // The older page lands above the fold, at the top of the ended ones; its first card is brought
      // to view and takes the focus from the button, which has gone.
      // Mutant: no scroll, and the press looks like it did nothing.
      await waitFor(() => expect(scrolled).toEqual(["p01"]));
      expect(document.activeElement).toBe(screen.getByRole("button", { name: /^Task 01\./ }));
    } finally { Element.prototype.scrollIntoView = into; }
  });

  it("pages a lead it holds only as a list row, and the composer still waits for the whole row", async () => {
    const lead = session("se9", "s9", { title: "Thesis lead", agentKind: "claude", model: "claude-opus-5-5", permissionMode: "plan" });
    const kids = MANY.map((c) => ({ ...c, session: { ...c.session, spaceId: "s9", dispatchedBy: { sessionId: "se9", kind: "agent_run" as const } } }));
    const tab = item("i29", "s9", { kind: "agents", title: "Agents", refId: "se9" });
    const api = fakeApi({ spaces: [space("s1", "p1", "Versed"), space("s9", "p2", "Thesis")], items: { s9: [item("i19", "s9", { kind: "session", title: "Thesis lead", refId: "se9" }), tab] },
      sessions: [lead, ...kids.map((c) => c.session)], delegatedChildren: { se9: kids }, delegableModels: CATALOG });
    const store = createAppStore(api); await store.getState().boot();
    expect(store.getState().sessions.se9).toBeUndefined();
    render(<StoreContext.Provider value={store}><AgentsTab item={tab} visible /></StoreContext.Provider>);
    await store.getState().openAgentsTab("se9", { compose: true });
    expect(await screen.findByText("Sending switches this session from Plan to Build.")).toBeInTheDocument();
    expect(api.calls).toContain("getSession:se9");
    const head = screen.getByRole("heading", { name: /^Sub-agents/ });
    expect(head).toHaveTextContent("20 done · 5 older");
    fireEvent.click(screen.getByRole("button", { name: "Show older" }));
    await card(/^Task 01\./);
    expect(api.calls).toContain("listDelegatedChildren:se9:before:p06");
    expect(head).toHaveTextContent("25 done");
  });

  it("has no Show older when every one fits on the first page", async () => {
    await mount({ children: MANY.slice(0, 20), idle: true });
    await card(/^Task 20\./);
    expect(screen.queryByRole("button", { name: "Show older" })).toBeNull();
  });

  it("opens an older sub-agent's viewer by reading that one, not the list", async () => {
    const { api, store } = await mount({ children: MANY, idle: true });
    await card(/^Task 25\./);
    store.getState().showSubagent("se1", "p03");
    // Mutant: no read on a miss, and the tab falls back to the overview for a sub-agent that exists.
    expect(await screen.findByRole("region", { name: "Sub-agent: Task 03" })).toBeInTheDocument();
    expect(api.calls).toContain("getDelegatedChild:se1:p03");
    expect(api.calls.filter((c) => c.startsWith("listDelegatedChildren:se1"))).toEqual(["listDelegatedChildren:se1"]);
  });

  it("a viewer opened on a session that is not the lead's says it is gone after one read", async () => {
    const { api, store } = await mount({ children: MANY, idle: true, transcripts: { se1: [] } });
    await card(/^Task 25\./);
    store.getState().showSubagent("se1", "01ARZ3NDEKTSV4RRFFQ69G5TMX");
    await waitFor(() => expect(api.calls).toContain("getDelegatedChild:se1:01ARZ3NDEKTSV4RRFFQ69G5TMX"));
    expect(await screen.findByRole("heading", { name: "This sub-agent is gone" })).toBeInTheDocument();
    expect(api.calls.filter((c) => c === "getDelegatedChild:se1:01ARZ3NDEKTSV4RRFFQ69G5TMX")).toHaveLength(1);
  });

  it("reads a sub-agent's own sub-agent by reading the one that started it, when that one is not held", async () => {
    const grand = session("g1", "s1", { title: "Grand task", createdAt: 3500, dispatchedBy: { sessionId: "p03", kind: "agent_run" } });
    const withGrand = MANY.map((c) => (c.session.id === "p03" ? { ...c, children: [{ ...ended(3), session: grand, goal: "Grand task" }] } : c));
    const { api, store } = await paged(withGrand);
    store.setState({ allSessions: { ...store.getState().allSessions, g1: grand } });
    await store.getState().loadSubagent("se1", "g1");
    // Mutant: stop at the miss, and a viewer opened on it from an old transcript shows the overview.
    expect(api.calls).toContain("getDelegatedChild:se1:p03");
    expect(store.getState().subagents.se1?.find((c) => c.session.id === "p03")?.children?.[0]?.session.id).toBe("g1");
  });

  it("reads a sub-agent still running that is older than the page, so it is never missing from the working ones", async () => {
    const api = fakeApi({ items: ITEMS, sessions: [LEAD, ...MANY.map((c) => c.session)], delegatedChildren: { se1: MANY },
      delegatedRuns: { se1: [{ sessionId: "p02", startedAt: 0, detached: true, owned: true }] } });
    const store = createAppStore(api); await store.getState().boot();
    store.setState({ transcripts: { se1: { lastSeq: 0, t: reduceAll([]) } } });
    await store.getState().refreshDelegatedRuns("se1");
    await store.getState().loadSubagents("se1");
    // Mutant: no read for a live run the page left out.
    await waitFor(() => expect(held(store)?.[0]).toBe("p02"));
    expect(api.calls).toContain("getDelegatedChild:se1:p02");
  });
});

describe("a change to one sub-agent of a paged lead", () => {
  it("replaces a held row in place and keeps the others' identity", async () => {
    const { store, data } = await paged();
    const before = store.getState().subagents.se1!;
    data.se1[9] = { ...data.se1[9]!, report: "Changed." };
    store.getState().applyDelegationChanged({ sessionId: "se1", running: [], childId: "p10" });
    await waitFor(() => expect(store.getState().subagents.se1?.find((c) => c.session.id === "p10")?.report).toBe("Changed."));
    expect(held(store)).toEqual(before.map((c) => c.session.id));
    expect(store.getState().subagents.se1?.[0]).toBe(before[0]);
  });

  it("leaves out an ended one older than the oldest held, which its own page brings", async () => {
    const { api, store } = await paged();
    store.getState().applyDelegationChanged({ sessionId: "se1", running: [], childId: "p03" });
    await waitFor(() => expect(api.calls).toContain("getDelegatedChild:se1:p03"));
    await new Promise((r) => setTimeout(r, 0));
    // Mutant: add it anyway, and the list holds Task 03 with a gap of Task 04 and 05 under it.
    expect(held(store)).toEqual(MANY.slice(5).map((c) => c.session.id));
  });

  it("takes in an older one that is running again, in its place", async () => {
    const { store } = await paged();
    store.getState().applyDelegationChanged({ sessionId: "se1", running: [{ sessionId: "p03", startedAt: 0, detached: true, owned: true }], childId: "p03" });
    await waitFor(() => expect(held(store)?.[0]).toBe("p03"));
    expect(held(store)?.slice(1)).toEqual(MANY.slice(5).map((c) => c.session.id));
  });

  it("puts a new sub-agent where it started among the held rows: the newest at the end", async () => {
    const { store, data } = await paged();
    data.se1.push(ended(26));
    store.getState().applyDelegationChanged({ sessionId: "se1", running: [], childId: "p26" });
    await waitFor(() => expect(held(store)?.at(-1)).toBe("p26"));
    // Same moment as Task 15: the id breaks the tie, as the server's order does.
    const tie = ended(15, { id: "p15a", title: "Task 15a" });
    data.se1.splice(15, 0, tie);
    store.getState().applyDelegationChanged({ sessionId: "se1", running: [], childId: "p15a" });
    await waitFor(() => expect(held(store)).toContain("p15a"));
    const ids = held(store)!;
    // Mutant: append, as the store did when it held every one.
    expect(ids.indexOf("p15a")).toBe(ids.indexOf("p15") + 1);
    // The newest began after the count was read, so it counts one more; the tie was already counted.
    // Mutant: a patch moves no count, and the head says one fewer older than there are.
    expect(store.getState().subagentsTotal.se1).toBe(26);
  });

  it("adds an older page among the held rows in order, past an older one read alone", async () => {
    const { store } = await paged();
    await store.getState().loadSubagent("se1", "p03");
    expect(held(store)?.[0]).toBe("p03");
    await store.getState().loadOlderSubagents("se1");
    // Mutant: the page put before the held rows, which leaves Task 03 after Task 05.
    expect(held(store)).toEqual(MANY.map((c) => c.session.id));
  });

  it("starts the pages again under a re-read that more began since than a page holds, so none is out of reach", async () => {
    const fifty = Array.from({ length: 50 }, (_, i) => ended(i + 1));
    const { api, store, data } = await paged(fifty);
    store.setState({ delegatedRuns: { se1: [{ sessionId: "p02", startedAt: 0, detached: true, owned: true }] } });
    await store.getState().loadSubagent("se1", "p02");
    await store.getState().loadOlderSubagents("se1");
    expect(held(store)).toHaveLength(41);
    // 25 begin and settle with no patch reaching this window, then the list is read again.
    data.se1.push(...Array.from({ length: 25 }, (_, i) => ended(i + 51)));
    await store.getState().refreshSubagents("se1");
    // Mutant: keep the older pages and their cursor, and Task 51 to 55 can never be reached.
    expect(store.getState().subagentsBefore.se1?.id).toBe("p56");
    // The one still running stays while the pages start again. Mutant: drop it, and it is read again.
    expect(held(store)?.[0]).toBe("p02");
    await new Promise((r) => setTimeout(r, 0));
    expect(api.calls.filter((c) => c === "getDelegatedChild:se1:p02")).toHaveLength(1);
    for (let pages = 0; store.getState().subagentsBefore.se1 && pages < 10; pages++) await store.getState().loadOlderSubagents("se1");
    expect(store.getState().subagentsBefore.se1).toBeNull();
    expect(held(store)).toEqual(data.se1.map((c) => c.session.id));
  });

  it("keeps the older pages already shown when the list is read again", async () => {
    const { store } = await paged();
    await store.getState().loadOlderSubagents("se1");
    // Mutant: the older page under the newer one, which every insert by position then misplaces.
    expect(held(store)).toEqual(MANY.map((c) => c.session.id));
    expect(store.getState().subagentsBefore.se1).toBeNull();
    // Mutant: a re-read replaces the list with its first page, and Show older comes back.
    await store.getState().refreshSubagents("se1");
    expect(held(store)).toEqual(MANY.map((c) => c.session.id));
    expect(store.getState().subagentsBefore.se1).toBeNull();
  });
});

describe("a tree under strain", () => {
  const STRAIN: DelegationStrain = { treeRunning: 12, depth: 1, memory: "warn", plan: null, words: "Memory is tight (12 agents running). Start more only if they are needed." };

  it("says the warning at the top of the tab, with Stop all for the whole tree", async () => {
    const { api } = await mount({ strain: STRAIN });
    const line = await screen.findByRole("status");
    expect(line).toHaveTextContent(STRAIN.words!);
    fireEvent.click(within(line).getByRole("button", { name: "Stop all" }));
    // One call that walks the tree on the server, not one stop per card the tab happens to hold.
    await waitFor(() => expect(api.calls).toContain("stopSubagents:se1"));
    expect(api.calls.filter((c) => c.startsWith("interrupt:"))).toEqual([]);
  });

  it("follows the strain each change carries, and says nothing once there is none", async () => {
    const { store } = await mount();
    expect(screen.queryByRole("status")).toBeNull();
    const running = [{ sessionId: "se2", startedAt: 0, detached: true, owned: true }];
    store.getState().applyDelegationChanged({ sessionId: "se1", running, placesOnly: true, strain: STRAIN });
    expect(await screen.findByRole("status")).toHaveTextContent("Memory is tight");
    store.getState().applyDelegationChanged({ sessionId: "se1", running, placesOnly: true, strain: { ...STRAIN, words: null } });
    await waitFor(() => expect(screen.queryByRole("status")).toBeNull());
  });

  it("stops the tree from the head's Stop all too", async () => {
    const { api } = await mount();
    fireEvent.click(await screen.findByRole("button", { name: "Stop all" }));
    await waitFor(() => expect(api.calls).toContain("stopSubagents:se1"));
    expect(api.calls.filter((c) => c.startsWith("interrupt:"))).toEqual([]);
  });
});
