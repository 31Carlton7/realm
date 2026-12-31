import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { render, screen, fireEvent, createEvent, waitFor, act, within, cleanup } from "@testing-library/react";
import { AGENT_CLI_COMMANDS, AGENT_NOTES, BACKGROUND_SETTING, DIRECTORY_MIME, MODEL_DEFAULTS_KEY, MODEL_NOTES, canonicalModelKey, sessionEvent, type AgentSignIn, type CliStatus, type DiffFileStatus, type DiffSummary, type Environment } from "@realm/contracts";
import { StoreContext, createAppStore, type AgentProbe } from "../../state/store";
import { fakeApi, iconAsset, item, mcpServer, session, skillRow, externalSkillRow, space } from "../../state/store.test-fakes";
import { PanelBar } from "../../components/PanelBar";
import { TerminalHub, setTerminalHubForTests, type HubTransport, type TerminalLike } from "../terminal-hub";
import { SessionMeta, SessionPane } from "./SessionPane";
import { reduceAll } from "./transcript-model";
import { EGG_RUN_LABELS, runLabelFor } from "./run-label";
import { Markdown, renderMarkdown } from "./Markdown";
import { toolSummary } from "./tool-summary";
import { exited } from "../../components/popover-exit.test-fakes";

const seeded = () => reduceAll([
  sessionEvent("user_message", { text: "hi", attachments: [] }),
  sessionEvent("assistant_text", { messageId: "m", text: "**bold** hello" }),
  sessionEvent("tool_call", { toolUseId: "t1", name: "Bash", input: { command: "ls -la" }, parentToolUseId: null }),
  sessionEvent("permission_request", { requestId: "r1", toolName: "Bash", input: { command: "ls -la" }, title: "Run ls?", suggestions: [] }),
]);

async function mount(status: "idle" | "running" | "waiting_permission" = "waiting_permission", t = seeded()) {
  const api = fakeApi({ sessions: [session("se1", "s1", { status })] });
  const store = createAppStore(api); await store.getState().boot();
  store.setState({ sessionStatus: { se1: status }, transcripts: { se1: { lastSeq: 4, t } } });
  const r = render(<StoreContext.Provider value={store}><SessionPane item={item("i9", "s1", { kind: "session", refId: "se1", title: "Fake agent session" })} visible /></StoreContext.Provider>);
  return { api, store, ...r };
}

/** Mounts the pane for a session of a given agent kind — the composer's option set is per-kind. */
async function mountKind(agentKind: "codex" | "acp:cursor") {
  const api = fakeApi({ sessions: [session("se1", "s1", { status: "idle", agentKind })] });
  const store = createAppStore(api); await store.getState().boot();
  store.setState({ sessionStatus: { se1: "idle" }, transcripts: { se1: { lastSeq: 0, t: reduceAll([]) } } });
  return render(<StoreContext.Provider value={store}><SessionPane item={item("i9", "s1", { kind: "session", refId: "se1", title: "s" })} visible /></StoreContext.Provider>);
}

/** Opens the prompter's combined model picker (agent + model in one popover). */
const openPicker = () => fireEvent.click(screen.getByRole("button", { name: "Model" }));
/** A pointer that MOVES over a picker row: the model picker lights a row only on a real move. */
let px = 0;
const hoverRow = (el: Element) => {
  fireEvent.mouseMove(el, { screenX: ++px, screenY: 0 });
  fireEvent.mouseMove(el, { screenX: ++px, screenY: 0 });
};

describe("SessionPane", () => {
  it("renders transcript blocks, shows permission card, and sends composer text", async () => {
    const { api } = await mount();
    const sent: string[] = []; api.sendMessage = async (_id, text) => { sent.push(text); };
    const decided: string[] = []; api.respondPermission = async (_i, r, d) => { decided.push(`${r}:${d}`); };
    expect(screen.getByText("hi")).toBeInTheDocument();
    expect(screen.getByText("bold").tagName).toBe("STRONG");
    expect(screen.getByRole("button", { name: /Bash tool call/ })).toBeInTheDocument();
    expect(screen.getByRole("group", { name: /Permission request/ })).toHaveTextContent("Run ls?");
    fireEvent.click(screen.getByRole("button", { name: /^Allow$/ }));
    expect(decided).toEqual(["r1:allow"]);
    const box = screen.getByRole("textbox", { name: /message/i });
    fireEvent.change(box, { target: { value: "next" } });
    fireEvent.keyDown(box, { key: "Enter" }); // plain Enter sends by default (Settings ▸ General: "Enter")
    await waitFor(() => expect(sent).toEqual(["next"]));
    expect((box as HTMLTextAreaElement).value).toBe("");
    // A non-empty transcript is the DOCKED prompter: no greeting, no suggestion grid.
    expect(document.querySelector(".session-pane")).toHaveAttribute("data-composer", "docked");
    expect(document.querySelector(".hero-greeting")).toBeNull();
    expect(document.querySelector(".suggestions")).toBeNull();
  });

  it("⌘⇧↩ is NOT a send — the composer leaves the dispatch chord for the window binding (Plan 13 W2)", async () => {
    const { api } = await mount();
    const sent: string[] = []; api.sendMessage = async (_id, text) => { sent.push(text); };
    const box = screen.getByRole("textbox", { name: /message/i });
    fireEvent.change(box, { target: { value: "to dispatch" } });
    // fireEvent returns false when the handler preventDefault'ed — a consumed chord would send AND
    // stop the global dispatch binding from ever seeing it: the dispatch-degrades-to-send mutant.
    const notConsumed = fireEvent.keyDown(box, { key: "Enter", metaKey: true, shiftKey: true });
    expect(notConsumed).toBe(true);
    expect(sent).toEqual([]);
    expect((box as HTMLTextAreaElement).value).toBe("to dispatch"); // the draft is still the user's
  });

  it("Shift+Enter is left alone (a newline) even under the default Enter-sends setting", async () => {
    const { api } = await mount();
    const sent: string[] = []; api.sendMessage = async (_id, text) => { sent.push(text); };
    const box = screen.getByRole("textbox", { name: /message/i });
    fireEvent.change(box, { target: { value: "next" } });
    const notConsumed = fireEvent.keyDown(box, { key: "Enter", shiftKey: true });
    expect(notConsumed).toBe(true); // not preventDefault'ed — the textarea's own newline goes through
    expect(sent).toEqual([]);
  });

  it("Settings ▸ General can switch back to ⌘/Ctrl+Enter-to-send, where plain Enter is a newline again", async () => {
    const { api, store } = await mount();
    const sent: string[] = []; api.sendMessage = async (_id, text) => { sent.push(text); };
    store.setState({ submitKey: "cmdEnter" });
    const box = screen.getByRole("textbox", { name: /message/i });
    fireEvent.change(box, { target: { value: "next" } });
    fireEvent.keyDown(box, { key: "Enter" });
    expect(sent).toEqual([]);
    fireEvent.keyDown(box, { key: "Enter", metaKey: true });
    await waitFor(() => expect(sent).toEqual(["next"]));
  });

  it("Allow always / Deny map to decisions; tool card expands", async () => {
    // A card answers once and then leaves, so each answer is pressed on a card of its own.
    const decided: string[] = [];
    for (const name of [/Allow always/, /^Deny$/]) {
      cleanup();
      const { api } = await mount();
      api.respondPermission = async (_i, r, d) => { decided.push(`${r}:${d}`); };
      fireEvent.click(screen.getByRole("button", { name }));
    }
    expect(decided).toEqual(["r1:allow_always", "r1:deny"]);
    const tool = screen.getByRole("button", { name: /Bash tool call/ });
    expect(tool).toHaveAttribute("aria-expanded", "false");
    fireEvent.click(tool);
    // Plan 24 W1: a Bash card's input is DRAWN as the command it will run, not dumped as its JSON.
    const card = tool.closest(".tool-card") as HTMLElement;
    expect(card.querySelector(".tool-command-input code")).toHaveTextContent("ls -la");
    expect(screen.getAllByText(/"command": "ls -la"/).length).toBeGreaterThanOrEqual(1); // the permission card still shows the raw details
    // No result yet, and the agent is blocked on THIS call's permission: the row says so rather than
    // spinning like work in progress, and the decision stays in the card at the foot.
    expect(screen.getByLabelText("waiting for you")).toBeInTheDocument();
    expect(card.querySelector(".tool-meta")).toHaveTextContent("Waiting for you");
  });

  it("empty transcript is the HERO prompter: a greeting and the card, and nothing else", async () => {
    const { store } = await mount("idle", reduceAll([]));
    expect(document.querySelector(".session-pane")).toHaveAttribute("data-composer", "hero");
    const title = document.querySelector(".hero-greeting");
    // One line out of greeting.ts's pool, picked from the session id — never "what should we build",
    // since a space is as often a course as a repo.
    expect(title).toHaveTextContent("What's on your mind in Versed?");
    // The space's name is the line's link to the space's page now, not an emphasised word.
    expect(title?.querySelector("button.hero-greeting-place")).toHaveTextContent("Versed");
    // The name from `system.info` reaches the greeting: without one, the pool it draws from is the
    // smaller, name-less half, so the same session lands on a different line.
    act(() => store.setState({ userName: "" }));
    expect(document.querySelector(".hero-greeting")).toHaveTextContent("What are we working on in Versed?");
    act(() => store.setState({ userName: "Carlton" }));
    // The starter chips are gone: four stock sentences under a box whose own placeholder already
    // offers a session-specific one read as the app asking twice.
    expect(document.querySelector(".suggestions")).toBeNull();
    expect(document.querySelectorAll(".suggestion-chip")).toHaveLength(0);
    // And the placeholder no longer names the engine — what you can ask does not depend on it.
    expect(screen.getByRole("textbox", { name: /message/i })).toHaveAttribute("placeholder", "Ask anything, @ for files, / for skills");
    expect(screen.getByRole("button", { name: "Send" })).toHaveAttribute("data-state", "send"); // idle = send face up
  });

  it("hero → docked when the first block lands, and back only exists as hero for truly empty transcripts", async () => {
    const { store } = await mount("idle", reduceAll([]));
    expect(document.querySelector(".session-pane")).toHaveAttribute("data-composer", "hero");
    act(() => store.setState({ transcripts: { se1: { lastSeq: 1, t: reduceAll([sessionEvent("user_message", { text: "go", attachments: [] })]) } } }));
    expect(document.querySelector(".session-pane")).toHaveAttribute("data-composer", "docked");
    expect(document.querySelector(".hero-greeting")).toBeNull();
    expect(document.querySelector(".suggestions")).toBeNull();
  });

  it("keeps the background for the life of the chat: the first message settles it behind the transcript", async () => {
    const { store } = await mount("idle", reduceAll([]));
    const hero = document.querySelector(".session-pane > canvas.hero-backdrop");
    expect(hero).not.toHaveAttribute("data-phase");
    act(() => store.setState({ transcripts: { se1: { lastSeq: 1, t: reduceAll([sessionEvent("user_message", { text: "go", attachments: [] })]) } } }));
    const chat = document.querySelector(".session-pane > canvas.hero-backdrop[data-phase=chat]");
    expect(chat).toHaveAttribute("data-look", "wave");
    // It fades in over the empty session's picture, which holds still under it until then.
    expect(chat).toHaveAttribute("data-settle");
    expect(document.querySelector(".session-pane > canvas.hero-backdrop:not([data-phase])")).toBe(hero);
  });

  it("a chat opened with messages already in it shows its background at once, with no settle", async () => {
    await mount("idle");
    const chat = document.querySelector(".session-pane > canvas.hero-backdrop[data-phase=chat]");
    expect(chat).toHaveAttribute("data-look", "wave");
    expect(chat).not.toHaveAttribute("data-settle");
    expect(document.querySelectorAll(".session-pane > canvas.hero-backdrop")).toHaveLength(1);
  });

  it("shows no background at all when it is Off, empty or mid-chat", async () => {
    const api = fakeApi({ sessions: [session("se1", "s1", { status: "idle" })], settings: { [BACKGROUND_SETTING]: "off" } });
    const store = createAppStore(api); await store.getState().boot();
    store.setState({ sessionStatus: { se1: "idle" }, transcripts: { se1: { lastSeq: 0, t: reduceAll([]) } } });
    render(<StoreContext.Provider value={store}><SessionPane item={item("i9", "s1", { kind: "session", refId: "se1", title: "s" })} visible /></StoreContext.Provider>);
    expect(document.querySelector(".session-pane")).toHaveAttribute("data-composer", "hero");
    expect(document.querySelector(".hero-backdrop")).toBeNull();
    act(() => store.setState({ transcripts: { se1: { lastSeq: 1, t: reduceAll([sessionEvent("user_message", { text: "go", attachments: [] })]) } } }));
    expect(document.querySelector(".session-pane")).toHaveAttribute("data-composer", "docked");
    expect(document.querySelector(".hero-backdrop")).toBeNull();
  });

  it("permission chip carries data-warning only in bypassPermissions (reached via the confirm); menu selections call setSessionOptions with the right key", async () => {
    const { store } = await mount("idle", reduceAll([]));
    const chip = screen.getByRole("button", { name: "Permission mode" });
    expect(chip).not.toHaveAttribute("data-warning");
    expect(chip).toHaveTextContent("Ask");
    fireEvent.click(chip);
    fireEvent.click(screen.getByRole("menuitemcheckbox", { name: "Accept edits" }));
    await waitFor(() => expect(store.getState().sessions.se1?.permissionMode).toBe("acceptEdits"));
    expect(chip).toHaveTextContent("Accept edits");
    expect(chip).not.toHaveAttribute("data-warning");
    // Plan is no longer one of these: it is its own axis, on its own chip.
    expect(screen.queryByRole("menuitemcheckbox", { name: "Plan" })).toBeNull();
    await exited();
    fireEvent.click(chip);
    fireEvent.click(screen.getByRole("menuitemcheckbox", { name: "Full access" }));
    fireEvent.click(screen.getByRole("button", { name: "Allow everything? Confirm" }));
    await waitFor(() => expect(store.getState().sessions.se1?.permissionMode).toBe("bypassPermissions"));
    expect(chip).toHaveAttribute("data-warning");
    expect(chip).toHaveTextContent("Full access");
  });

  it("selecting bypassPermissions from the menu applies nothing until the inline confirm is clicked (U-M7)", async () => {
    const { api, store } = await mount("idle", reduceAll([]));
    const chip = screen.getByRole("button", { name: "Permission mode" });
    fireEvent.click(chip);
    fireEvent.click(screen.getByRole("menuitemcheckbox", { name: "Full access" }));
    // The chip stays on the current mode and no option was transmitted — the confirm is the only path.
    expect(chip).toHaveTextContent("Ask");
    expect(api.calls.filter((c) => c.startsWith("setSessionOptions"))).toHaveLength(0);
    fireEvent.click(screen.getByRole("button", { name: "Allow everything? Confirm" }));
    await waitFor(() => expect(store.getState().sessions.se1?.permissionMode).toBe("bypassPermissions"));
    expect(screen.queryByRole("button", { name: "Allow everything? Confirm" })).toBeNull();
  });

  it("the bypass confirm expires after 5s without applying anything", async () => {
    const { api } = await mount("idle", reduceAll([]));
    const chip = screen.getByRole("button", { name: "Permission mode" });
    vi.useFakeTimers();
    try {
      fireEvent.click(chip);
      fireEvent.click(screen.getByRole("menuitemcheckbox", { name: "Full access" }));
      expect(screen.getByRole("button", { name: "Allow everything? Confirm" })).toBeInTheDocument();
      act(() => { vi.advanceTimersByTime(5100); });
      expect(screen.queryByRole("button", { name: "Allow everything? Confirm" })).toBeNull();
      expect(chip).toHaveTextContent("Ask");
      expect(api.calls.filter((c) => c.startsWith("setSessionOptions"))).toHaveLength(0);
    } finally { vi.useRealTimers(); }
  });

  it("the permission control is a glyph and a word — each rung its own shield, worn by its menu row too, and no chevron", async () => {
    const { store } = await mount("idle", reduceAll([]));
    const chip = screen.getByRole("button", { name: "Permission mode" });
    const glyphPaths = (element: Element) => [...element.querySelectorAll("svg path")].map((path) => path.getAttribute("d")).join(" ");
    const glyph = () => glyphPaths(chip);
    // Codex's grammar: the mark and the label, nothing after them (the fill is styles.test.ts's half).
    expect(chip.querySelector(".chip-caret")).toBeNull();
    expect(chip.querySelectorAll("svg")).toHaveLength(1);
    fireEvent.click(chip);
    const rows = within(screen.getByRole("menu", { name: "Permission mode" })).getAllByRole("menuitemcheckbox");
    expect(rows.map((r) => r.textContent)).toEqual(["Ask each time", "Accept edits", "Full access"]);
    const marks = rows.map((row) => glyphPaths(row.querySelector(".menu-icon")!));
    // THE mutant: one shared shield for every rung. Three rungs read as three marks or not at all.
    expect(marks.every(Boolean)).toBe(true);
    expect(new Set(marks).size).toBe(3);
    // The control wears the checked row's mark — what you pick is what it then shows.
    expect(glyph()).toBe(marks[0]);
    fireEvent.click(rows[1]!);
    await waitFor(() => expect(store.getState().sessions.se1?.permissionMode).toBe("acceptEdits"));
    expect(glyph()).toBe(marks[1]);
    // Full access, reached through its confirm, wears the warning shield and the warning tone.
    await exited();
    fireEvent.click(chip);
    fireEvent.click(screen.getByRole("menuitemcheckbox", { name: "Full access" }));
    fireEvent.click(screen.getByRole("button", { name: "Allow everything? Confirm" }));
    await waitFor(() => expect(store.getState().sessions.se1?.permissionMode).toBe("bypassPermissions"));
    expect(glyph()).toBe(marks[2]);
    expect(chip).toHaveAttribute("data-warning");
  });

  it("send morphs to Stop while running (both icons stay in the DOM) and interrupts; chip menus call setSessionOptions; opens the session on mount", async () => {
    const { api, store } = await mount("running", reduceAll([sessionEvent("assistant_delta", { messageId: "m1", delta: "str" })]));
    expect(api.calls).toContain("sessionEvents:se1:4");
    expect(screen.getByText("str")).toBeInTheDocument();
    expect(document.querySelector(".md-caret")).toBeNull();
    // The morph: one button, stop face up, send face still mounted for the cross-fade (§6).
    const morph = screen.getByRole("button", { name: "Stop" });
    expect(morph).toHaveAttribute("data-state", "stop");
    expect(morph.querySelector(".send-icon")).not.toBeNull();
    expect(morph.querySelector(".stop-icon")).not.toBeNull();
    expect(screen.queryByRole("button", { name: "Send" })).toBeNull(); // it IS the same button, relabeled
    fireEvent.click(morph);
    await waitFor(() => expect(api.calls).toContain("interrupt:se1"));
    fireEvent.click(screen.getByRole("button", { name: "Permission mode" }));
    fireEvent.click(screen.getByRole("menuitemcheckbox", { name: "Accept edits" }));
    await waitFor(() => expect(store.getState().sessions.se1?.permissionMode).toBe("acceptEdits"));
    openPicker();
    fireEvent.click(screen.getByRole("option", { name: "Fake" }));
    await waitFor(() => expect(store.getState().sessions.se1?.model).toBe("fake"));
    expect(store.getState().sessions.se1?.effort).toBeNull(); // the picker set model, not effort
  });

  it("Send is disabled with an empty draft while idle; the picker's effort track sets the effort option", async () => {
    // Effort is edited on the track in the picker's foot and worn by the chip as a grey suffix: the
    // edit applies via setSessionOptions with the `effort` key and touches nothing else. Unset, the
    // chip wears the level the turn runs at anyway — the model's default. A Claude session, because
    // Claude's adapter hands the level on.
    const { store } = await mountFresh();
    const send = screen.getByRole("button", { name: "Send" });
    expect(send).toBeDisabled();
    expect(send).toHaveAttribute("data-state", "send");
    expect(screen.queryByRole("button", { name: "Effort" })).toBeNull(); // the chip is gone
    expect(document.querySelector(".model-chip .chip-effort")).toHaveTextContent("High"); // the default in force
    openPicker();
    const track = screen.getByRole("slider", { name: "Effort" });
    expect(track).toHaveAttribute("aria-valuetext", "High");
    expect(track).not.toHaveAttribute("data-effort"); // nothing chosen yet
    expect(screen.queryByRole("button", { name: "Reset effort" })).toBeNull(); // nothing to reset
    fireEvent.keyDown(track, { key: "ArrowLeft" });
    await waitFor(() => expect(store.getState().sessions.se1?.effort).toBe("medium"));
    expect(store.getState().sessions.se1?.model).toBeNull(); // the effort edit set effort, not model
    expect(store.getState().sessions.se1?.permissionMode).toBe("default"); // …and not permission either
    // A setting on the surface you are looking at: the track answers, and the picker stays open for
    // the model that may be next. Only picking a model closes it.
    await waitFor(() => expect(track).toHaveAttribute("aria-valuetext", "Medium"));
    expect(screen.getByRole("dialog", { name: "Model picker" })).toBeInTheDocument();
    expect(document.querySelector(".model-chip .chip-effort")).toHaveTextContent("Medium"); // the suffix wears it
    // The reset hands the level back to the model: no level of Realm's at all, not "high" by name.
    fireEvent.click(screen.getByRole("button", { name: "Reset effort" }));
    await waitFor(() => expect(store.getState().sessions.se1?.effort).toBeNull());
    await waitFor(() => expect(track).toHaveAttribute("aria-valuetext", "High"));
  });

  it("model chip says Default while session.model is null and nothing has named the default, and the chosen model after", async () => {
    const { store } = await mount("idle", reduceAll([]));
    const chip = screen.getByRole("button", { name: "Model" });
    expect(chip).toHaveTextContent("Default");
    // The chip wears the agent's mark again (prompter rework) — but `fake` has no vendor, so its
    // glyph is the generic Hugeicons bot, never a brand mark.
    expect(chip.querySelector("[data-brand]")).toBeNull();
    openPicker();
    fireEvent.click(screen.getByRole("option", { name: "Fake" }));
    await waitFor(() => expect(store.getState().sessions.se1?.model).toBe("fake"));
    expect(chip).toHaveTextContent("Fake"); // AGENT_MODELS label for the picked id
  });

  it("a kind with no enumerable models still gets a row naming its frontier default", async () => {
    // A provider Realm cannot enumerate is still a provider you can pick — the row stands for the
    // adapter's own default and selects the agent alone.
    await mountKind("codex");
    expect(screen.getByRole("button", { name: "Model" })).toHaveTextContent("GPT-5.6");
    openPicker();
    const row = screen.getByRole("option", { name: /GPT-5\.6/ });
    // The session's own agent leads under its own name, even with only its default to offer.
    expect(row.closest("[role=group]")).toHaveAttribute("aria-label", "Codex");
    expect(row).toHaveAttribute("aria-selected", "true");
  });

  it("attributes a question another session delivered, and never attributes the user's own words", async () => {
    await mount("idle", reduceAll([
      sessionEvent("user_message", { text: "I typed this", attachments: [] }),
      sessionEvent("user_message", { text: "an agent asked this", attachments: [], from: { sessionId: "s2", title: "Refactor the parser" } }),
    ]));
    const rows = [...document.querySelectorAll(".msg-user-row")];
    expect(rows).toHaveLength(2);
    // Kills rendering the attribution always (every user message credited to a session) or never
    // (another agent's words shown as the user's — a lie by omission the user would act on).
    expect(rows[0]!.hasAttribute("data-from")).toBe(false);
    expect(rows[0]!.querySelector(".msg-user-from")).toBeNull();
    expect(rows[1]!.hasAttribute("data-from")).toBe(true);
    expect(rows[1]!.querySelector(".msg-user-from")).toHaveTextContent("Asked by Refactor the parser");
    // The fenced text itself is shown exactly as the peer received it: the user should be able to see
    // what the agent was actually handed, not a cleaned-up version of it.
    expect(rows[1]!.querySelector(".msg-user")).toHaveTextContent("an agent asked this");
  });

  it("says what the team board or an fyi told the agent was not asked", async () => {
    await mount("idle", reduceAll([
      sessionEvent("user_message", { text: "Team board: #7 merged.", attachments: [], from: { sessionId: "se1", title: "Realm" }, board: true, fyi: true }),
      sessionEvent("user_message", { text: "the build is green", attachments: [], from: { sessionId: "s2", title: "Nightly build" }, fyi: true }),
    ]));
    const [board, fyi] = [...document.querySelectorAll(".msg-user-from")];
    expect(board).toHaveTextContent(/^From the team board$/);
    expect(board!.querySelector("[role=link]")).toBeNull(); // it would open this chat beside itself
    expect(fyi).toHaveTextContent(/^FYI from Nightly build$/);
  });

  it("says a teammate's fyi is one, by its handle", async () => {
    const from = { sessionId: "s2", title: "@design", teammateId: "t-design" };
    await mount("idle", reduceAll([
      sessionEvent("user_message", { text: "From @design: the icon is in", attachments: [], from, fyi: true }),
      sessionEvent("user_message", { text: "From @design: can you review it?", attachments: [], from }),
    ]));
    expect([...document.querySelectorAll(".msg-teammate-head")].map((e) => e.textContent)).toEqual(["FYI from @design", "@design"]);
  });

  it("says a message was spoken, above the person's own bubble, and says nothing over a typed one", async () => {
    await mount("idle", reduceAll([
      sessionEvent("user_message", { text: "What changed today?", attachments: [], spoken: true }),
      sessionEvent("user_message", { text: "And yesterday?", attachments: [] }),
    ]));
    const [spoken, typed] = [...document.querySelectorAll(".msg-user-row")];
    expect(spoken!.querySelector(".msg-user-from")).toHaveTextContent("Spoken");
    const bubble = spoken!.querySelector(".msg-user")!;
    expect(bubble.querySelector("p")!.textContent).toBe("What changed today?");
    expect(bubble.textContent!.trim()).toBe("What changed today?");
    expect(spoken!.hasAttribute("data-from")).toBe(false);
    expect(typed!.querySelector(".msg-user-from")).toBeNull();
  });

  it("names a scheduled run's task above its first message, and keeps the note Realm added for the agent out of the bubble", async () => {
    const note = "(Scheduled task \"Morning triage\". Nobody is watching this run: end with a short report.)";
    const goal = "Read the new issues and group them by area.";
    await mount("idle", reduceAll([
      sessionEvent("user_message", { text: `${goal}\n\n${note}`, attachments: [], scheduled: { task: "Morning triage", note } }),
      // A run that stopped to ask, answered: the reply after the note is the person's, and stays.
      sessionEvent("user_message", { text: `${goal}\n\n${note}\n\nThe person supervising this run replied:\n\nUse the backlog.`, attachments: [], scheduled: { task: "Morning triage", note } }),
    ]));
    const [first, resumed] = [...document.querySelectorAll(".msg-user-row")];
    // THE mutants: draw the event's text as it was handed to the agent (the bubble ends in "Nobody is
    // watching this run…"), or drop the line that says the clock sent it.
    expect(first!.querySelector(".msg-user")!.textContent!.trim()).toBe(goal);
    expect(first!.querySelector(".msg-user-from")).toHaveTextContent("Scheduled run · Morning triage");
    // The note is still the agent's to read, and the person's to find: under the pointer on that line.
    expect(first!.querySelector(".msg-user-from")).toHaveAttribute("title", note);
    // The person's own words: no "from another session" ring.
    expect(first!.hasAttribute("data-from")).toBe(false);
    expect([...resumed!.querySelectorAll(".msg-user p")].map((p) => p.textContent)).toEqual([goal, "The person supervising this run replied:", "Use the backlog."]);
  });

  it("the working pill hides while the agent is blocked on the user (waiting_permission is not streaming)", async () => {
    const { store } = await mount("waiting_permission");
    // Classic's pill: One row, under, the default, draws none at all (prompter-layout.test).
    act(() => store.setState({ prompterLayout: "classic" }));
    expect(document.querySelector(".composer-status")).toBeNull();
    act(() => store.getState().applySessionStatus("se1", "running"));
    expect(document.querySelector(".composer-status")).toHaveTextContent("Working");
  });

  it("Ctrl+Enter sends too — it is the only send gesture on Linux/Windows", async () => {
    const { api } = await mount("idle", reduceAll([]));
    const sent: string[] = []; api.sendMessage = async (_id, text) => { sent.push(text); };
    const box = screen.getByRole("textbox", { name: /message/i });
    fireEvent.change(box, { target: { value: "from linux" } });
    fireEvent.keyDown(box, { key: "Enter", ctrlKey: true });
    await waitFor(() => expect(sent).toEqual(["from linux"]));
    expect((box as HTMLTextAreaElement).value).toBe("");
  });

  it("a permission card arriving before the first block docks the prompter (blocks are empty but there IS something to read)", async () => {
    // Reachable on turn one: the agent asks permission before emitting any text. Hero would float the
    // prompter at 38% with the card stranded behind it.
    await mount("waiting_permission", reduceAll([
      sessionEvent("permission_request", { requestId: "r1", toolName: "Bash", input: { command: "ls" }, title: "Run ls?", suggestions: [] }),
    ]));
    expect(screen.getByRole("group", { name: /Permission request/ })).toBeInTheDocument();
    expect(document.querySelector(".session-pane")).toHaveAttribute("data-composer", "docked");
    expect(document.querySelector(".hero-greeting")).toBeNull();
  });

  it("a pending permission that is NOT being waited on leaves the prompter in hero (nothing is on screen)", async () => {
    // The mirror of the case above: the card is filtered out by status, so the pane really is empty.
    await mount("idle", reduceAll([
      sessionEvent("permission_request", { requestId: "r1", toolName: "Bash", input: { command: "ls" }, title: "Run ls?", suggestions: [] }),
    ]));
    expect(screen.queryByRole("group", { name: /Permission request/ })).toBeNull();
    expect(document.querySelector(".session-pane")).toHaveAttribute("data-composer", "hero");
  });

  it("a chip menu closes when its own chip is clicked a second time (I6)", async () => {
    await mount("idle", reduceAll([]));
    const chip = screen.getByRole("button", { name: "Permission mode" });
    fireEvent.pointerDown(chip); fireEvent.click(chip);
    expect(screen.getByRole("menu", { name: "Permission mode" })).toBeInTheDocument();
    await act(async () => { await new Promise((r) => setTimeout(r, 0)); }); // arm Menu's outside-pointerdown listener
    fireEvent.pointerDown(chip); fireEvent.click(chip);
    expect(screen.queryByRole("menu")).toBeNull();
    expect(chip).toHaveAttribute("aria-expanded", "false");
  });

  it("a pending permission is only shown while the session is waiting_permission (stale after crash/relaunch)", async () => {
    const { store } = await mount("idle");
    expect(screen.queryByRole("group", { name: /Permission request/ })).toBeNull();
    act(() => store.getState().applySessionStatus("se1", "waiting_permission"));
    expect(screen.getByRole("group", { name: /Permission request/ })).toBeInTheDocument();
    act(() => store.getState().applySessionStatus("se1", "running"));
    expect(screen.queryByRole("group", { name: /Permission request/ })).toBeNull();
  });

  it("renders one card per open permission request and answers the right one", async () => {
    const t = reduceAll([
      sessionEvent("permission_request", { requestId: "r1", toolName: "Bash", input: { command: "ls" }, title: "Run ls?", suggestions: [] }),
      sessionEvent("permission_request", { requestId: "r2", toolName: "Read", input: { file_path: "/x" }, title: "Read x?", suggestions: [] }),
    ]);
    const { api } = await mount("waiting_permission", t);
    const decided: string[] = []; api.respondPermission = async (_i, r, d) => { decided.push(`${r}:${d}`); };
    const cards = screen.getAllByRole("group", { name: /Permission request/ });
    expect(cards).toHaveLength(2);
    fireEvent.click(within(cards[1]!).getByRole("button", { name: /^Deny$/ }));
    fireEvent.click(within(cards[0]!).getByRole("button", { name: /^Allow$/ }));
    expect(decided).toEqual(["r2:deny", "r1:allow"]);
  });

  it("idle session with an unresolved tool shows no spinner; error blocks render", async () => {
    await mount("idle", reduceAll([
      sessionEvent("tool_call", { toolUseId: "t1", name: "Read", input: { file_path: "/a/b.ts" }, parentToolUseId: null }),
      sessionEvent("error", { message: "OAuth session expired" }),
    ]));
    expect(screen.queryByLabelText("running")).toBeNull();
    expect(screen.getByLabelText("stopped")).toBeInTheDocument();
    expect(document.querySelector(".tool-meta")).toHaveTextContent("Stopped");
    expect(screen.getByRole("alert")).toHaveTextContent("OAuth session expired");
    expect(screen.getByTitle("/a/b.ts")).toHaveTextContent("/a/b.ts");
  });

  it("puts the command that fixes an auth failure under the message that reports it", async () => {
    // The screenshot this came from: a red block saying the OAuth session expired, and nothing at
    // all to do about it. The command is offered to COPY and no more — "Check again" and "Open in
    // terminal" act on the session, and those live on the prompter.
    await mount("idle", reduceAll([
      sessionEvent("error", {
        message: "Claude could not authenticate. Claude reports that it is signed in.",
        failure: "auth",
        fix: { title: "Claude could not authenticate", hint: "…", command: "claude auth login" },
      }),
    ]));
    expect(screen.getByRole("alert")).toHaveTextContent("could not authenticate");
    expect(screen.getByText("claude auth login")).toBeInTheDocument();
    expect(screen.getByLabelText("Copy command")).toBeInTheDocument();
  });

  it("leaves an ordinary error exactly as bare as it was", async () => {
    // The mutant this catches: render the fix row unconditionally. Every error in the app grows an
    // empty command frame, and most errors have no fix to offer.
    await mount("idle", reduceAll([sessionEvent("error", { message: "TypeError: x is not a function" })]));
    expect(screen.getByRole("alert")).toHaveTextContent("TypeError");
    expect(screen.queryByLabelText("Copy command")).toBeNull();
  });

  it("says what a re-auth wait is waiting on, rather than just 'Retrying'", async () => {
    // Under a message that just said the session expired, a bare "Retrying…" reads as Realm having
    // ignored it. Realm re-read the agent's sign-in and found it sound; that is the fact that makes
    // another attempt sensible, so it is the one on screen.
    await mount("running", reduceAll([
      sessionEvent("error", { message: "OAuth session expired", failure: "auth" }),
      sessionEvent("retrying", { reason: "auth", attempt: 1, waitMs: 2000 }),
    ]));
    expect(screen.getByText(/Signed in — trying again/)).toBeInTheDocument();
  });

  it("carries the easter-egg switch to the two places in the pane that can wear it", async () => {
    // THE unwired-flag mutant: leave `easterEggs` on the store and never read it here. Every unit
    // below this passes — the label function takes the flag, the picker takes the prop — and the
    // switch in Settings does nothing at all.
    const started = 1_756_900_000_000; // a start time the second roll lands a friend's name on
    const { store } = await mount("running", reduceAll([]));
    await act(async () => {
      store.setState({ easterEggs: true, transcripts: { se1: { lastSeq: 0, t: { ...reduceAll([]), run: { startedAt: started, waitedMs: 0, waitingSince: null } } } } });
    });
    const named = runLabelFor(started, undefined, true);
    expect(EGG_RUN_LABELS).toContain(named);
    expect(document.querySelector(".msg-working")!.textContent).toBe(`${named.present}…`);
    // And the gradient's one attribute: every rule for it hangs off this, so its absence is the
    // whole feature's absence.
    openPicker();
    expect(document.querySelector(".model-picker")).toHaveAttribute("data-eggs");
  });

  it("says nothing unusual with the switch off, which is what everyone gets by default", async () => {
    const started = 1_756_900_000_000;
    const { store } = await mount("running", reduceAll([]));
    await act(async () => {
      store.setState({ transcripts: { se1: { lastSeq: 0, t: { ...reduceAll([]), run: { startedAt: started, waitedMs: 0, waitingSince: null } } } } });
    });
    expect(store.getState().easterEggs).toBe(false);
    expect(document.querySelector(".msg-working")!.textContent).toBe(`${runLabelFor(started).present}…`);
    openPicker();
    expect(document.querySelector(".model-picker")).not.toHaveAttribute("data-eggs");
  });

  it("offers the composer permission picker only for agents whose permission model Realm controls", async () => {
    const codex = await mountKind("codex");
    expect(screen.getByRole("button", { name: "Permission mode" })).toBeInTheDocument();
    codex.unmount();
    // AcpAdapter never transmits Realm's mode ids, so the picker would silently do nothing for an ACP agent.
    await mountKind("acp:cursor");
    expect(screen.queryByRole("button", { name: "Permission mode" })).toBeNull();
    // The model chip still opens the picker — with no effort track, because this Cursor offers no
    // thought_level option to hand a level to (it writes effort into its own model ids), and a control
    // wired to nothing is the thing the per-kind tables exist to prevent.
    openPicker();
    expect(screen.getByRole("dialog", { name: "Model picker" })).toBeInTheDocument();
    expect(screen.queryByRole("slider", { name: "Effort" })).toBeNull();
  });
});

describe("reading a session by opening it", () => {
  /* The unread ring — and the session's row in every list of what needs you — stays until the session
     is read. Watching events arrive in the focused pane stamps them; this is the other half: what was
     already there when the pane got the keyboard. THE MUTANT is the old rule alone, where a session
     opened to read its news kept the ring until it said something new. */
  const mountAt = async (focused: boolean) => {
    const api = fakeApi({ sessions: [session("se1", "s1", { status: "idle", seenSeq: 2, lastEventSeq: 4 })] });
    const store = createAppStore(api); await store.getState().boot();
    store.setState({ sessions: { se1: { ...store.getState().sessions["se1"]!, seenSeq: 2, lastEventSeq: 4 } },
      sessionStatus: { se1: "idle" }, transcripts: { se1: { lastSeq: 4, t: seeded() } } });
    const pane = (f: boolean) => <StoreContext.Provider value={store}><SessionPane item={item("i9", "s1", { kind: "session", refId: "se1", title: "s" })} visible focused={f} /></StoreContext.Provider>;
    const r = render(pane(focused));
    return { api, store, rerender: (f: boolean) => r.rerender(pane(f)) };
  };

  it("the focused pane reads what it holds", async () => {
    const { api, store } = await mountAt(true);
    await waitFor(() => expect(api.calls).toContain("markSessionSeen:se1@4"));
    expect(store.getState().sessions["se1"]!.seenSeq).toBe(4);
  });

  it("a pane without the keyboard reads nothing — until it gets it", async () => {
    const { api, store, rerender } = await mountAt(false);
    await new Promise((r) => setTimeout(r, 30));
    expect(api.calls.some((c) => c.startsWith("markSessionSeen"))).toBe(false);
    expect(store.getState().sessions["se1"]!.seenSeq).toBe(2);
    rerender(true);
    await waitFor(() => expect(api.calls).toContain("markSessionSeen:se1@4"));
  });

  it("a focused pane in a window nobody is looking at reads nothing — until the window comes back", async () => {
    // THE MUTANTS: the effect without `windowActive` in its condition (it reads behind another app), or
    // without it in its dependencies (coming back never reads, and the dot stays on a session on screen).
    const { api, store, rerender } = await mountAt(false);
    act(() => store.getState().setWindowActive(false));
    rerender(true);
    await new Promise((r) => setTimeout(r, 30));
    expect(api.calls.some((c) => c.startsWith("markSessionSeen"))).toBe(false);
    act(() => store.getState().setWindowActive(true));
    await waitFor(() => expect(api.calls).toContain("markSessionSeen:se1@4"));
  });
});

describe("opened from a list, the session takes the keyboard", () => {
  /* A session opened from the Active rows, another room's list or a notification lands with the
     keyboard in it, so the hand that clicked can type. THE MUTANTS: never take it (the caret stays on
     a sidebar row, or on nothing once that row is gone), or take it over a permission card that has
     already claimed it for the answer it needs. */
  const mountWith = async (status: "idle" | "waiting_permission", focused = true) => {
    const api = fakeApi({ sessions: [session("se1", "s1", { status })] });
    const store = createAppStore(api); await store.getState().boot();
    store.setState({ sessionStatus: { se1: status }, transcripts: { se1: { lastSeq: 4, t: seeded() } } });
    render(<StoreContext.Provider value={store}><SessionPane item={item("i9", "s1", { kind: "session", refId: "se1", title: "s" })} visible focused={focused} /></StoreContext.Provider>);
    return { store, ask: () => act(() => store.setState({ keyboardFor: { sessionId: "se1", n: (store.getState().keyboardFor?.n ?? 0) + 1 } })) };
  };

  it("lands in the prompter", async () => {
    const { ask } = await mountWith("idle");
    expect(document.activeElement).toBe(document.body);
    ask();
    await waitFor(() => expect(document.activeElement).toHaveClass("composer-input"));
  });

  it("a permission card waiting for an answer keeps it", async () => {
    const { ask } = await mountWith("waiting_permission");
    await waitFor(() => expect(document.activeElement?.closest(".permission-card")).not.toBeNull());
    ask();
    await new Promise((r) => setTimeout(r, 30));
    expect(document.activeElement?.closest(".permission-card")).not.toBeNull();
  });

  it("takes the keyboard once: the request is spent, so a remount never pulls the caret back", async () => {
    const { store, ask } = await mountWith("idle");
    ask();
    await waitFor(() => expect(document.activeElement).toHaveClass("composer-input"));
    expect(store.getState().keyboardFor).toBeNull();
  });

  it("a pane without the keyboard takes nothing, and a request for another session is not this one's", async () => {
    const { store, ask } = await mountWith("idle", false);
    ask();
    act(() => store.setState({ keyboardFor: { sessionId: "other", n: 9 } }));
    await new Promise((r) => setTimeout(r, 30));
    expect(document.activeElement).toBe(document.body);
  });
});

describe("a new session opens ready to type", () => {
  /* A new session's greeting rises in as it opens (motion.css), and the prompter has the keyboard
     from the first frame, not when the rise ends: no timer runs and no animationend arrives before
     the keys go in. THE MUTANT: SessionPane.tsx's
     `if (!paneEl.contains(document.activeElement)) paneEl.querySelector<HTMLElement>(".composer-input")?.focus();`
     moved into an `animationend` handler or behind a timer; and the pane or the prompter made inert
     or disabled while it opens. */
  it("takes keys in the frame it opens on", async () => {
    const api = fakeApi({ sessions: [session("se1", "s1", { status: "idle" })] });
    const store = createAppStore(api); await store.getState().boot();
    store.setState({ sessionStatus: { se1: "idle" }, transcripts: { se1: { lastSeq: 0, t: reduceAll([]) } }, keyboardFor: { sessionId: "se1", n: 1 } });
    render(<StoreContext.Provider value={store}><SessionPane item={item("i9", "s1", { kind: "session", refId: "se1", title: "New session" })} visible focused /></StoreContext.Provider>);
    await act(async () => {});
    expect(document.querySelector(".session-pane")).toHaveAttribute("data-composer", "hero");
    const typed = document.activeElement as HTMLTextAreaElement;
    expect(typed).toHaveClass("composer-input");
    expect(typed.closest("[inert]")).toBeNull();
    expect(typed).not.toBeDisabled();
    fireEvent.change(typed, { target: { value: "typed as it opens" } });
    await waitFor(() => expect(store.getState().drafts.se1).toBe("typed as it opens"));
  });
});

describe("permission keyboard (U-H4)", () => {
  async function mountFocused(focused: boolean) {
    const api = fakeApi({ sessions: [session("se1", "s1", { status: "waiting_permission" })] });
    const store = createAppStore(api); await store.getState().boot();
    store.setState({ sessionStatus: { se1: "waiting_permission" }, transcripts: { se1: { lastSeq: 4, t: seeded() } } });
    const decided: string[] = []; api.respondPermission = async (_i, r, d) => { decided.push(`${r}:${d}`); };
    render(<StoreContext.Provider value={store}>
      <SessionPane item={item("i9", "s1", { kind: "session", refId: "se1", title: "s" })} visible focused={focused} />
    </StoreContext.Provider>);
    return { decided, card: screen.getByRole("group", { name: /Permission request/ }) };
  }

  it("autofocuses the Allow button on mount when the card is in the FOCUSED pane", async () => {
    const { } = await mountFocused(true);
    expect(screen.getByRole("button", { name: "Allow" })).toHaveFocus();
  });

  it("does NOT steal focus for an unfocused pane", async () => {
    await mountFocused(false);
    expect(screen.getByRole("button", { name: "Allow" })).not.toHaveFocus();
  });

  it("Enter=Allow, ⇧Enter=Always, ⌘⌫=Deny", async () => {
    // A card answers once and then leaves, so each key is pressed on a card of its own.
    const decided: string[] = [];
    for (const key of [{ key: "Enter" }, { key: "Enter", shiftKey: true }, { key: "Backspace", metaKey: true }]) {
      cleanup();
      const mounted = await mountFocused(true);
      fireEvent.keyDown(mounted.card, key);
      await waitFor(() => expect(mounted.decided).toHaveLength(1));
      decided.push(...mounted.decided);
    }
    expect(decided).toEqual(["r1:allow", "r1:allow_always", "r1:deny"]);
  });

  it("⇧Enter allows always from the row that has focus — the card opens with Allow focused, and the chord is drawn beside Allow always", async () => {
    const { decided } = await mountFocused(true);
    const focused = screen.getByRole("button", { name: "Allow" });
    expect(focused).toHaveFocus();
    fireEvent.keyDown(focused, { key: "Enter", shiftKey: true });
    await waitFor(() => expect(decided).toEqual(["r1:allow_always"]));
  });

  it("options are a numbered list (§5): a number chip and its shortcut on every row, hints in the footer", async () => {
    const { card } = await mountFocused(true);
    const rows = within(card).getAllByRole("button").filter((b) => b.classList.contains("permission-option"));
    expect(rows.map((r) => r.getAttribute("aria-label"))).toEqual(["Allow", "Allow always", "Deny"]);
    expect(rows.map((r) => r.querySelector(".permission-num")!.textContent)).toEqual(["1", "2", "3"]);
    // One Return glyph across the card: it drew ⏎ on the rows, ↵ in the legend and ↩ on Submit.
    expect(rows.map((r) => r.querySelector(".permission-option-kbd")!.textContent)).toEqual(["↵", "⇧↵", "⌘⌫"]);
    expect([...card.querySelectorAll(".permission-hints > span")].map((s) => s.textContent))
      .toEqual(["↑↓ Navigate", "↵ Select", "esc Deny"]);
    expect(within(card).getByRole("button", { name: "Submit" })).toHaveTextContent("↵");
    // Amber is a dot beside who is asking, not a wash over the head, and not a Waiting pill beside
    // the tool row's own "Waiting for you" (§5).
    expect(card.querySelector(".permission-dot")).not.toBeNull();
    expect(card.querySelector(".permission-from")).toHaveTextContent(/asks$/);
    expect(card.querySelector(".status-pill")).toBeNull();
  });

  it("the number keys decide outright — 1 allows, 2 allows always, 3 denies", async () => {
    const decided: string[] = [];
    for (const key of ["1", "2", "3"]) {
      cleanup();
      const mounted = await mountFocused(true);
      fireEvent.keyDown(mounted.card, { key });
      await waitFor(() => expect(mounted.decided).toHaveLength(1));
      decided.push(...mounted.decided);
    }
    expect(decided).toEqual(["r1:allow", "r1:allow_always", "r1:deny"]);
  });

  it("a modifier chord that merely contains a digit decides nothing — ⌘1 is switch-space, not Allow", async () => {
    const { decided, card } = await mountFocused(true);
    for (const mods of [{ metaKey: true }, { ctrlKey: true }, { altKey: true }])
      fireEvent.keyDown(card, { key: "1", ...mods });
    expect(decided).toEqual([]);
  });

  it("↑↓ move the selection, Submit sends whatever is selected, and focus follows the selection", async () => {
    const { decided, card } = await mountFocused(true);
    const selected = () => card.querySelector<HTMLElement>(".permission-option[data-selected]")!.getAttribute("aria-label");
    expect(selected()).toBe("Allow"); // Allow is the default, so a bare Enter still means Allow
    fireEvent.keyDown(card, { key: "ArrowDown" });
    fireEvent.keyDown(card, { key: "ArrowDown" });
    expect(selected()).toBe("Deny");
    expect(screen.getByRole("button", { name: "Deny" })).toHaveFocus();
    fireEvent.click(within(card).getByRole("button", { name: "Submit" }));
    await waitFor(() => expect(decided).toEqual(["r1:deny"]));
  });

  it("the selection wraps, and Enter on the card decides the SELECTED option, not a hardcoded Allow", async () => {
    const { decided, card } = await mountFocused(true);
    fireEvent.keyDown(card, { key: "ArrowUp" }); // wraps from Allow to Deny
    expect(card.querySelector(".permission-option[data-selected]")).toHaveAttribute("aria-label", "Deny");
    fireEvent.keyDown(card, { key: "Enter" }); // fired on the card, not on a button
    await waitFor(() => expect(decided).toEqual(["r1:deny"]));
  });

  it("Escape denies (§5's footer hint) and does not leak to the app's global Escape handling", async () => {
    const { decided, card } = await mountFocused(true);
    const bubbled = vi.fn();
    window.addEventListener("keydown", bubbled);
    try {
      fireEvent.keyDown(card, { key: "Escape" });
      await waitFor(() => expect(decided).toEqual(["r1:deny"]));
      expect(bubbled).not.toHaveBeenCalled();
    } finally { window.removeEventListener("keydown", bubbled); }
  });

  it("plain Backspace and bare letters decide nothing", async () => {
    const { decided, card } = await mountFocused(true);
    fireEvent.keyDown(card, { key: "Backspace" });
    fireEvent.keyDown(card, { key: "a" });
    expect(decided).toEqual([]);
  });

  it("Enter on a FOCUSED Deny button denies — never the card-level Allow (security inversion)", async () => {
    const { decided } = await mountFocused(true);
    const deny = screen.getByRole("button", { name: "Deny" });
    deny.focus();
    fireEvent.keyDown(deny, { key: "Enter" });
    await waitFor(() => expect(decided).toEqual(["r1:deny"]));
    expect(decided).not.toContain("r1:allow");
  });

  it("Enter on the details summary expands without deciding (native toggle keeps its default)", async () => {
    const { decided } = await mountFocused(true);
    // "Raw input" once a drawn preview sits above it (Plan 24 W1), plain "Input" without one.
    const summary = screen.getByText(/^(Raw )?input$/i);
    summary.focus();
    const notPrevented = fireEvent.keyDown(summary, { key: "Enter" }); // true = default NOT prevented
    expect(notPrevented).toBe(true); // native <summary> Enter-toggle stays in charge
    expect(decided).toEqual([]);
  });
});

describe("the prompter wears its mode", () => {
  const card = () => document.querySelector(".composer")!;

  it("is neutral in Build and tinted in the two read-only modes", async () => {
    // Ask and Plan both mean "the agent will not change anything on disk", which is the most
    // consequential fact about the next send. Build is the default; a colour that is always on says
    // nothing, so it stays exactly as it was.
    const { store } = await mountFresh();
    expect(card()).toHaveAttribute("data-mode", "build");
    act(() => store.setState({ sessions: { ...store.getState().sessions, se1: { ...store.getState().sessions.se1!, permissionMode: "plan" } } }));
    expect(card()).toHaveAttribute("data-mode", "plan");
  });

  it("says the mode in WORDS too — the colour is never the only telling", async () => {
    const { store } = await mountFresh();
    act(() => store.setState({ sessions: { ...store.getState().sessions, se1: { ...store.getState().sessions.se1!, permissionMode: "plan" } } }));
    // In the "+" menu, and on the row as a word beside the permission chip (mode-label.test.tsx).
    // The "+" menu is the only place Build, which has neither a tint nor a word, is spelled out.
    fireEvent.click(screen.getByRole("button", { name: "Add" }));
    const modes = within(screen.getByRole("menu", { name: "Add" })).getByRole("group", { name: "Mode" });
    expect(within(modes).getByRole("menuitemcheckbox", { checked: true })).toHaveAccessibleName("Plan");
  });
});

describe("the prompter's / commands", () => {
  const box = () => screen.getByRole("textbox", { name: /message/i });
  const type = (text: string) => fireEvent.change(box(), { target: { value: text, selectionStart: text.length, selectionEnd: text.length } });
  const rows = () => [...document.querySelectorAll(".slash-row .mention-row-id")].map((n) => n.textContent);
  /** Every row of the `/` list, by what it says. */
  const labels = () => [...document.querySelectorAll("#slash-list [role=option]")].map((n) => n.querySelector(".mention-row-id, .slash-row-label")?.textContent);
  /** A bare `/` is a menu; the commands are one level down, under "All commands". */
  const allCommands = () => { type("/"); fireEvent.click(document.getElementById("slash-view-commands")!); };

  it("opens on a slash at the start of a word, and never inside one", async () => {
    // A slash is a path separator, a division sign and half of every URL. The picker firing inside
    // `src/renderer` while someone described a file is the failure the start-of-word rule prevents.
    await mountFresh();
    type("/");
    expect(document.querySelector(".slash-picker")).not.toBeNull();
    for (const text of ["look in src/renderer", "apple/banana", "and/or", "1/2", "see https://x"]) {
      type(text);
      expect(document.querySelector(".slash-picker")).toBeNull();
    }
  });

  it("keeps every built-in's name and hint within the longest that fits the picker's width", async () => {
    // At --picker-w, "/plan Work out an approach without changing anything" is the longest row that
    // still ends in its last word; /share's "…that opens in any browser" ended in an ellipsis.
    await mountFresh();
    allCommands();
    const widths = [...document.querySelectorAll(".slash-row:not(.slash-back-row)")].map((r) =>
      [r.querySelector(".mention-row-id")!.textContent!, (r.querySelector(".mention-row-id")!.textContent! + r.querySelector(".mention-row-desc")!.textContent!).length] as const);
    const plan = widths.find(([id]) => id === "/plan")![1];
    expect(widths.filter(([, n]) => n > plan)).toEqual([]);
  });

  it("draws a command's mark at 14px in the @ row's mark box", async () => {
    // The glyphs were 12px beside 14px text, in a class of their own, so `/` rows sat off the `@` rows' grid.
    await mountFresh();
    allCommands();
    const marks = [...document.querySelectorAll(".slash-row:not(.slash-back-row) > .mention-row-mark > svg")];
    expect(marks).toHaveLength(rows().length);
    expect(new Set(marks.map((m) => m.getAttribute("height")))).toEqual(new Set(["14"]));
  });

  it("runs on Enter and takes its own token out of the draft", async () => {
    // The command RUNS; nothing about it is transmitted. That is the whole difference between this
    // picker and the @-mention beside it, so a send must not follow.
    const { api } = await mountFresh();
    const saveText = vi.fn().mockResolvedValue("/tmp/out.md");
    vi.stubGlobal("window", Object.assign(window, { realm: { ...(window as never as { realm?: object }).realm, saveText } }));
    try {
      type("/export");
      fireEvent.keyDown(box(), { key: "Enter" });
      await waitFor(() => expect(saveText).toHaveBeenCalledTimes(1));
      expect(saveText.mock.calls[0]![0].name).toMatch(/\.md$/);
      expect(api.sent).toEqual([]);
      expect(box()).toHaveValue("");
    } finally { vi.unstubAllGlobals(); }
  });

  it("Escape puts the picker away and leaves the draft alone", async () => {
    await mountFresh();
    type("/exp");
    // The popover hook arms its Escape listener on a deferred tick after IT mounts; settle that first.
    await act(async () => { await new Promise((res) => setTimeout(res, 1)); });
    fireEvent.keyDown(box(), { key: "Escape" });
    expect(document.querySelector(".slash-picker")).toBeNull();
    expect(box()).toHaveValue("/exp");
    // A fresh slash reopens it — the dismissal is about the token, not about the session.
    type("");
    type("/exp");
    expect(document.querySelector(".slash-picker")).not.toBeNull();
  });

  it("offers nothing it cannot do — /diff is absent while the session has no loaded checkout", async () => {
    // A command that could only no-op is worse in a picker than on a toolbar: the user typed its
    // name expecting it to work.
    await mountFresh();
    allCommands();
    expect(rows()).not.toContain("/diff");
  });

  async function mountSkills(skills: ReturnType<typeof skillRow>[]) {
    const api = fakeApi({ sessions: [session("se1", "s1", { status: "idle", agentKind: "claude" })], skills: { s1: skills } });
    const store = createAppStore(api); await store.getState().boot();
    store.setState({ sessionStatus: { se1: "idle" }, transcripts: { se1: { lastSeq: 0, t: reduceAll([]) } } });
    render(<StoreContext.Provider value={store}><SessionPane item={item("i9", "s1", { kind: "session", refId: "se1", title: "s" })} visible /></StoreContext.Provider>);
    await waitFor(() => expect(api.calls).toContain("listSkills:s1"));
    return { api, store };
  }
  const lit = () => box().getAttribute("aria-activedescendant");

  it("opens a bare / on a menu: a few skills, the session's settings, and the way to every command", async () => {
    // Claude Desktop's layout. With the ten commands first, a bare `/` in 3.0.8 showed no skill at all
    // inside the list's 290px, while the placeholder says "/ for skills".
    await mountSkills([skillRow("deploy"), skillRow("notes"), skillRow("lint"), skillRow("zebra", { enabled: false })]);
    type("/");
    expect(screen.getByRole("listbox", { name: "Skills, settings and commands" })).toBeInTheDocument();
    expect(labels()).toEqual(["deploy", "lint", "notes", "All skills", "Model", "Permission mode", "Workspace", "All commands"]);
    expect(within(screen.getByRole("group", { name: "Skills" })).getAllByRole("option")).toHaveLength(4);
    expect(lit()).toBe("slash-skill-deploy");
    // A setting says the value in force. A skill says what it does on its row's second line, never in a
    // tooltip, which hung under the row and hid the skill and "All skills" below it.
    expect(document.getElementById("slash-control-permission")).toHaveAccessibleName("Permission mode, Ask each time");
    const deploy = document.getElementById("slash-skill-deploy")!;
    expect(deploy).not.toHaveAttribute("title");
    expect(deploy).toHaveAttribute("data-lines", "many");
    expect(deploy.querySelector(".slash-skill-text .mention-row-desc")).toHaveTextContent("does deploy");
    fireEvent.keyDown(box(), { key: "ArrowDown" });
    fireEvent.keyDown(box(), { key: "Enter" });
    expect(box()).toHaveValue("@lint ");
  });

  it("draws a skill row one way in the bare menu and in a typed list", async () => {
    // The menu showed plain names and the typed list monospace ids with the line beside them.
    await mountSkills([skillRow("deploy"), skillRow("notes")]);
    const look = () => { const r = document.getElementById("slash-skill-deploy")!; return r.querySelector(".slash-skill-text")?.innerHTML ?? r.innerHTML; };
    type("/");
    const bare = look();
    type("/dep");
    expect(look()).toBe(bare);
    expect(bare).toContain("does deploy");
  });

  it("offers only skills to a / mid-sentence, and picks one over its own token, ready for the next", async () => {
    const { api } = await mountSkills([skillRow("design-review"), skillRow("polish"), skillRow("deslop", { enabled: false })]);
    type("fix this /");
    expect(screen.getByRole("listbox", { name: "Skills" })).toBeInTheDocument();
    // No settings and no commands: those act on the whole message, and only from its start.
    expect(labels()).toEqual(["design-review", "polish", "All skills"]);
    type("fix this /pol");
    expect(labels()).toEqual(["polish"]);
    expect(lit()).toBe("slash-skill-polish");
    fireEvent.keyDown(box(), { key: "Enter" });
    expect(box()).toHaveValue("fix this @polish ");
    // The space after it lets a second `/` open the list straight away.
    type("fix this @polish /desl");
    fireEvent.keyDown(box(), { key: "Enter" });
    expect(box()).toHaveValue("fix this @polish @deslop ");
    expect(api.calls).toContain("setSkillEnabled:s1:deslop=true");
    // A token in the middle of the text: only it is replaced, and what follows it stays.
    const mid = "/design then go";
    fireEvent.change(box(), { target: { value: `ok ${mid}`, selectionStart: 10, selectionEnd: 10 } });
    fireEvent.keyDown(box(), { key: "Enter" });
    expect(box()).toHaveValue("ok @design-review then go");
  });

  it("sends every skill picked in a row, each declared as a mention", async () => {
    const { api } = await mountSkills([skillRow("design-review"), skillRow("polish")]);
    type("/design");
    fireEvent.keyDown(box(), { key: "Enter" });
    type("@design-review /pol");
    fireEvent.keyDown(box(), { key: "Enter" });
    type("@design-review @polish make this nicer");
    fireEvent.keyDown(box(), { key: "Enter" });
    await waitFor(() => expect(api.sent).toHaveLength(1));
    expect(api.sent[0]).toMatchObject({ text: "@design-review @polish make this nicer", mentions: ["design-review", "polish"] });
  });

  it("closes on a mid-sentence / that names no skill, and never runs a command named there", async () => {
    const { api } = await mountSkills([skillRow("deploy")]);
    // A path that starts at a word: nothing matches, so nothing stands in the way and Enter sends.
    type("open /Users");
    expect(document.querySelector(".slash-picker")).toBeNull();
    // A command's name mid-sentence is text: it is not on the list, and Enter sends it to the agent.
    type("then /export");
    expect(document.querySelector(".slash-picker")).toBeNull();
    fireEvent.keyDown(box(), { key: "Enter" });
    await waitFor(() => expect(api.sent).toHaveLength(1));
    expect(api.sent[0]!.text).toBe("then /export");
  });

  it("dismisses one / with Escape and still opens the next", async () => {
    await mountSkills([skillRow("deploy")]);
    type("a /");
    expect(document.querySelector(".slash-picker")).not.toBeNull();
    await act(async () => { await new Promise((res) => setTimeout(res, 1)); });
    fireEvent.keyDown(box(), { key: "Escape" });
    expect(document.querySelector(".slash-picker")).toBeNull();
    type("a /dep");
    expect(document.querySelector(".slash-picker")).toBeNull();
    type("a /dep /");
    expect(document.querySelector(".slash-picker")).not.toBeNull();
    // A bare `/` mid-sentence opens unlit, so Enter still sends; an arrow chooses.
    expect(box()).not.toHaveAttribute("aria-activedescendant");
    fireEvent.keyDown(box(), { key: "ArrowDown" });
    expect(box()).toHaveAttribute("aria-activedescendant", "slash-skill-deploy");
  });

  it("lights a mid-sentence row only when what was typed starts a skill's name, and keeps the line break after a pick", async () => {
    const { api } = await mountSkills([skillRow("claude-api"), skillRow("polish")]);
    // `api` is inside `claude-api`, not at its start: listed, unlit, and Enter sends.
    type("fix the route /api");
    expect(labels()).toEqual(["claude-api"]);
    expect(box()).not.toHaveAttribute("aria-activedescendant");
    fireEvent.keyDown(box(), { key: "Enter" });
    await waitFor(() => expect(api.sent).toHaveLength(1));
    expect(api.sent[0]!.text).toBe("fix the route /api");
    fireEvent.change(box(), { target: { value: "- fix /pol\n- then ship", selectionStart: 10, selectionEnd: 10 } });
    expect(box()).toHaveAttribute("aria-activedescendant", "slash-skill-polish");
    fireEvent.keyDown(box(), { key: "Enter" });
    expect(box()).toHaveValue("- fix @polish \n- then ship");
  });

  it("leads with the skills last sent in this space", async () => {
    localStorage.setItem("realm.recentSkills:s1", JSON.stringify(["zebra", "gone"]));
    try {
      await mountSkills([skillRow("deploy"), skillRow("notes"), skillRow("zebra", { enabled: false })]);
      type("/");
      expect(labels().slice(0, 3)).toEqual(["zebra", "deploy", "notes"]);
    } finally { localStorage.removeItem("realm.recentSkills:s1"); }
  });

  it("remembers a skill sent with punctuation after it, as the agent receives it", async () => {
    // `@notes,` reaches the agent as the notes skill, so it is the skill used last.
    try {
      const { api } = await mountSkills([skillRow("deploy"), skillRow("notes")]);
      const sent: string[] = []; api.sendMessage = async (_id, text) => { sent.push(text); };
      type("use @notes, then stop");
      fireEvent.keyDown(box(), { key: "Enter" });
      await waitFor(() => expect(sent).toEqual(["use @notes, then stop"]));
      type("/");
      expect(labels().slice(0, 2)).toEqual(["notes", "deploy"]);
    } finally { localStorage.removeItem("realm.recentSkills:s1"); }
  });

  it("opens All skills, All commands and a setting's choices in place, and steps back with ← or Escape", async () => {
    await mountSkills([skillRow("deploy"), skillRow("zebra", { enabled: false })]);
    type("/");
    // → on "All skills" opens every skill the space can see, on or off.
    fireEvent.keyDown(box(), { key: "ArrowDown" });
    expect(lit()).toBe("slash-view-skills");
    fireEvent.keyDown(box(), { key: "ArrowRight" });
    expect(screen.getByRole("listbox", { name: "All skills" })).toBeInTheDocument();
    expect(labels()).toEqual(["All skills", "deploy", "zebra"]);
    expect(lit()).toBe("slash-skill-deploy");
    fireEvent.keyDown(box(), { key: "ArrowLeft" });
    expect(screen.getByRole("listbox", { name: "Skills, settings and commands" })).toBeInTheDocument();
    // Escape inside a level goes back to the menu rather than closing the list.
    fireEvent.click(document.getElementById("slash-view-commands")!);
    expect(screen.getByRole("listbox", { name: "All commands" })).toBeInTheDocument();
    await act(async () => { await new Promise((res) => setTimeout(res, 1)); });
    fireEvent.keyDown(box(), { key: "Escape" });
    expect(screen.getByRole("listbox", { name: "Skills, settings and commands" })).toBeInTheDocument();
    // The permission row opens the chip's own rungs, the one in force lit; a pick is the chip's pick.
    fireEvent.click(document.getElementById("slash-control-permission")!);
    expect(screen.getByRole("listbox", { name: "Permission mode" })).toBeInTheDocument();
    expect(screen.getByRole("option", { selected: true })).toHaveAccessibleName("Ask each time, in force");
    // A second way to the rungs is still no way round the chip's refusal of an agent's click.
    expect(screen.getByRole("option", { name: "Accept edits" })).toHaveAttribute("data-no-agent", "permission mode");
    // Typing inside a setting leaves its choices for the ranked list: a command named in full is lit.
    type("/plan");
    expect(lit()).toBe("slash-plan");
    // …and clearing what was typed returns to the level it left.
    type("/");
    expect(screen.getByRole("listbox", { name: "Permission mode" })).toBeInTheDocument();
    fireEvent.click(screen.getByRole("option", { name: "Accept edits" }));
    await waitFor(() => expect(screen.getByRole("button", { name: "Permission mode" })).toHaveAttribute("title", "Permission mode: Accept edits"));
    expect(box()).toHaveValue("");
  });

  it("opens the model picker on its chip from the Model row", async () => {
    await mountSkills([skillRow("deploy")]);
    type("/");
    fireEvent.click(document.getElementById("slash-control-model")!);
    await waitFor(() => expect(screen.getByRole("button", { name: "Model" })).toHaveAttribute("aria-expanded", "true"));
    expect(document.querySelector(".slash-picker")).toBeNull();
    expect(box()).toHaveValue("");
  });

  it("still runs a command its name is typed in full, past a skill that matches it too", async () => {
    const { api } = await mountSkills([skillRow("export-notes")]);
    const saveText = vi.fn().mockResolvedValue("/tmp/out.md");
    vi.stubGlobal("window", Object.assign(window, { realm: { ...(window as never as { realm?: object }).realm, saveText } }));
    try {
      type("/export");
      expect(rows()).toEqual(["export-notes", "/export"]);
      expect(lit()).toBe("slash-export");
      fireEvent.keyDown(box(), { key: "Enter" });
      await waitFor(() => expect(saveText).toHaveBeenCalledTimes(1));
      expect(api.sent).toEqual([]);
      expect(box()).toHaveValue("");
    } finally { vi.unstubAllGlobals(); }
  });

  it("keeps /share from agents on the row the prompter lights, where Return picks it with focus in the box", async () => {
    // THE MUTANT: the command row drawn without its mark. app_act follows the box's lit row, and finds nothing.
    await mountSkills([]);
    type("/share");
    expect(lit()).toBe("slash-share");
    const row = document.getElementById(box().getAttribute("aria-activedescendant")!)!;
    expect(row).toHaveAttribute("data-no-agent", "session share");
    type("/export");
    expect(document.getElementById(box().getAttribute("aria-activedescendant")!)!.closest("[data-no-agent]")).toBeNull();
  });

  it("ends the skills with the line about the rest, ahead of the commands", async () => {
    await mountSkills(Array.from({ length: 42 }, (_, i) => skillRow(`skill-${String(i).padStart(2, "0")}`)));
    type("/skill");
    expect(screen.getByRole("listbox", { name: /^Skills and commands, 2 more skills not shown/ })).toBeInTheDocument();
    const more = document.querySelector(".slash-skill-more")!;
    expect(more.previousElementSibling).toHaveClass("slash-skill-group");
    expect(more.nextElementSibling).toHaveAttribute("aria-label", "Commands");
  });
});

describe("what changed (the pill over the prompter)", () => {
  const gi = { branch: "feat/x", additions: 12, deletions: 3, dirty: 3, ahead: 2, behind: 0 };
  const changed = (files: [string, DiffFileStatus][]): DiffSummary => ({
    root: "/tmp", branch: "feat/x", totalFiles: files.length, truncated: false,
    files: files.map(([path, status]) => ({ path, oldPath: null, status, staged: false, unstaged: true, binary: false, additions: 1, deletions: 0 })),
  });

  const env: Environment = { id: "env1", spaceId: "s1", path: "/tmp", branch: "feat/x", kind: "primary", portBlockStart: 41010, createdAt: 0, updatedAt: 0 };

  async function mountWithChanges(diff: DiffSummary | null, git: typeof gi | null = gi) {
    const api = fakeApi({ sessions: [session("se1", "s1", { status: "idle", environmentId: "env1" })], environments: { s1: [env] },
      gitInfo: { "/tmp": git }, diffs: { "/tmp": diff } });
    const store = createAppStore(api); await store.getState().boot();
    store.setState({ sessionStatus: { se1: "idle" }, transcripts: { se1: { lastSeq: 0, t: reduceAll([]) } },
      gitInfo: { "/tmp": git }, diffs: { "/tmp": diff } }); // the fake session's cwd is /tmp
    const r = render(<StoreContext.Provider value={store}><SessionPane item={item("i9", "s1", { kind: "session", refId: "se1", title: "s" })} visible /></StoreContext.Provider>);
    return { store, api, ...r };
  }
  const pill = () => document.querySelector(".composer-overstrip .what-changed");

  it("says what changed in plain words, with a review action and nothing about the branch or the lines", async () => {
    await mountWithChanges(changed([["src/app.ts", "modified"], ["notes/plan.md", "untracked"], ["shots/hero.png", "modified"]]));
    expect(pill()).toHaveTextContent("Changed 3 files");
    expect(pill()).toHaveTextContent("Review");
    expect(pill()).toHaveAttribute("title", "Review what changed: 1 document, 1 image and 1 code file");
    // The strip held the branch and the +/− counts; both live inside the review now.
    const strip = document.querySelector(".composer-overstrip")!;
    expect(strip).not.toHaveTextContent("feat/x");
    expect(strip).not.toHaveTextContent("+12");
    expect(strip.querySelector(".git-branch, .diff-add, .diff-del")).toBeNull();
    // On a strip of its own above the card, never on the control row or the row under it.
    expect(document.querySelector(".composer-opts .what-changed, .composer-understrip .what-changed")).toBeNull();
  });

  it("names the kind when there is only one, and the verb when every file had the same done to it", async () => {
    await mountWithChanges(changed([["a.png", "untracked"], ["b.jpg", "untracked"]]));
    expect(pill()).toHaveTextContent("Added 2 images");
  });

  it("draws no strip at all when nothing changed, whatever branch the checkout is on", async () => {
    // A branch two commits ahead with a clean tree: the old chip still drew the branch here.
    await mountWithChanges(changed([]));
    expect(document.querySelector(".composer-overstrip")).toBeNull();
    expect(document.querySelector(".composer-opts")).not.toBeNull(); // the row itself still renders
  });

  it("draws no strip for a folder that is not a repository", async () => {
    await mountWithChanges(null, null);
    expect(document.querySelector(".composer-overstrip")).toBeNull();
  });

  it("opens the review of this session's checkout", async () => {
    const { api, store } = await mountWithChanges(changed([["notes.md", "modified"]]));
    fireEvent.click(screen.getByRole("button", { name: "Changed 1 document Review" }));
    await waitFor(() => expect(api.calls).toContain("createItem:s1|diff|env1"));
    expect(store.getState().items.find((i) => i.kind === "diff")).toMatchObject({ refId: "env1", title: "Changes" });
  });
});

describe("control-row rework (prompter rework atop Ara refresh §3)", () => {
  it("left group runs '+' · permission, in that DOM order and nothing else", async () => {
    // The user's row: attach leads, the permission chip sits against it. The branch group moved off
    // it, onto a strip of its own above the card; the cwd, environment and effort chips are gone
    // outright. An extra child here is a regression. Classic: One row, under moves the permission
    // chip to the row under the card.
    const api = fakeApi({ sessions: [session("se1", "s1", { status: "idle", agentKind: "claude" })], settings: { "ui.prompterLayout": "classic" } });
    const store = createAppStore(api); await store.getState().boot();
    store.setState({ sessionStatus: { se1: "idle" }, transcripts: { se1: { lastSeq: 0, t: reduceAll([]) } },
      gitInfo: { "/tmp": { branch: "main", additions: 0, deletions: 0, dirty: 0, ahead: 0, behind: 0 } } });
    render(<StoreContext.Provider value={store}><SessionPane item={item("i9", "s1", { kind: "session", refId: "se1", title: "s" })} visible /></StoreContext.Provider>);
    const opts = document.querySelector(".composer-opts")!;
    const children = Array.from(opts.children);
    expect(children[0]).toBe(screen.getByRole("button", { name: "Add" })); // the "+" — now a menu (Plan 12 W1)
    /* One chip, not a group. The session mode moved into the "+" menu, and with it the reason these
       two were drawn as a segmented control — so the permission chip is a direct child of the row
       wearing the same corner every other chip in it has. An extra child, or a re-introduced
       wrapper, is what this catches. */
    expect(children[1]).toBe(screen.getByRole("button", { name: "Permission mode" }));
    expect(children).toHaveLength(2);
    expect(children[1]).not.toHaveClass("chip-group");
    expect(document.querySelector(".chip-group")).toBeNull();
    expect(screen.queryByRole("button", { name: "Mode" })).toBeNull();
    for (const c of children) expect(c).toHaveAttribute("aria-haspopup", "menu");
    expect(screen.queryByRole("button", { name: "Effort" })).toBeNull();
    const actions = document.querySelector(".composer-actions")!;
    expect(actions.contains(screen.getByRole("button", { name: "Model" }))).toBe(true);
    expect(actions.lastElementChild).toBe(screen.getByRole("button", { name: "Send" }));
  });

  it("the model chip wears the SESSION's vendor mark in brand colour, and the picker rows wear the same marks", async () => {
    await mountFresh(); // claude
    const chip = screen.getByRole("button", { name: "Model" });
    const mark = chip.querySelector("[data-brand]")!;
    expect(mark).toHaveAttribute("data-brand", "claude"); // the session's agent, not a fixed vendor
    expect(mark.querySelector("path")).toHaveAttribute("fill", "var(--claude, #d97757)");
    expect(chip.querySelector(".chip-caret")).not.toBeNull(); // `⟡ Fable 5 ⌄`
    openPicker();
    const rowMark = document.querySelector(".mp-row .mp-row-mark")!;
    expect(rowMark).toHaveAttribute("data-brand", "claude");
    expect(rowMark.querySelector("path")).toHaveAttribute("fill", "var(--claude, #d97757)"); // the real logo in colour, not Hugeicons' stroke glyph
  });

  it("uses the Codex teal token for its model chip", async () => {
    await mountKindFresh("codex");
    const mark = screen.getByRole("button", { name: "Model" }).querySelector("[data-brand]")!;
    expect(mark).toHaveAttribute("data-brand", "openai");
    expect(mark.querySelector("path")).toHaveAttribute("fill", "var(--codex, #10a37f)");
  });

  it("wears no effort on the chip of a model its harness lists no levels for", async () => {
    // A Codex session can hold a level set under Claude before the switch. Codex is handed a level
    // only where its own catalog lists it for the model, so with no catalog a suffix would claim a
    // setting nothing is applying.
    await mountFresh({ agentKind: "codex", effort: "high" });
    const chip = screen.getByRole("button", { name: "Model" });
    expect(chip.querySelector(".chip-effort")).toBeNull();
    expect(chip.getAttribute("title")).not.toContain("effort");
    openPicker();
    expect(screen.queryByRole("slider", { name: "Effort" })).toBeNull();
  });

  it("gives a Codex model the levels its own catalog lists, from its own default", async () => {
    const probe: AgentProbe[] = [{ kind: "codex", available: true, version: "0.154.0", loggedIn: true, reason: null,
      models: [
        { id: "gpt-sol", label: "GPT-Sol", isDefault: true, efforts: ["low", "medium", "high", "xhigh"], defaultEffort: "medium" },
        { id: "gpt-terra", label: "GPT-Terra", efforts: ["low", "high"], defaultEffort: "high" },
      ] }];
    const { store } = await mountFresh({ agentKind: "codex" }, 0, probe);
    await waitFor(() => expect(document.querySelector(".model-chip .chip-effort")).toHaveTextContent("Medium"));
    openPicker();
    const track = screen.getByRole("slider", { name: "Effort" });
    expect(track).toHaveAttribute("aria-valuemax", "3"); // four levels, a dot each
    expect(track).toHaveAttribute("aria-valuetext", "Medium");
    fireEvent.keyDown(track, { key: "End" });
    await waitFor(() => expect(store.getState().sessions.se1?.effort).toBe("xhigh"));
    // Another model, its own levels: a level it does not list is shown as its default, not kept.
    await act(async () => { await store.getState().setSessionOptions("se1", { model: "gpt-terra" }); });
    await waitFor(() => expect(screen.getByRole("slider", { name: "Effort" })).toHaveAttribute("aria-valuemax", "1"));
    expect(screen.getByRole("slider", { name: "Effort" })).toHaveAttribute("aria-valuetext", "High");
  });

  it("the gray suffix shows the SESSION's effort, capitalised (`xhigh` → XHigh), and the model's default when unset", async () => {
    const a = await mountFresh({ effort: "xhigh" });
    expect(document.querySelector(".model-chip .chip-effort")).toHaveTextContent("XHigh");
    a.unmount();
    const b = await mountFresh({ effort: "max" }); // another level renders ITS word, not a fixed one
    expect(document.querySelector(".model-chip .chip-effort")).toHaveTextContent("Max");
    b.unmount();
    await mountFresh();
    expect(document.querySelector(".model-chip .chip-effort")).toHaveTextContent("High");
  });

  describe("overflow collapse", () => {
    /** jsdom has no layout, so the row's overflow is staged through the prototype getters the
     *  measurement reads: scrollWidth (what the chips need) vs clientWidth (what the row has). */
    function stageWidths(scroll: number, client: number) {
      Object.defineProperty(HTMLElement.prototype, "scrollWidth", { configurable: true, get() { return (this as HTMLElement).classList.contains("composer-opts") ? scroll : 0; } });
      Object.defineProperty(HTMLElement.prototype, "clientWidth", { configurable: true, get() { return (this as HTMLElement).classList.contains("composer-opts") ? client : 0; } });
    }
    afterEach(() => {
      delete (HTMLElement.prototype as { scrollWidth?: unknown }).scrollWidth;
      delete (HTMLElement.prototype as { clientWidth?: unknown }).clientWidth;
    });

    it("a row that runs short keeps the permission chip on it — the mode is never folded away", async () => {
      // THE mutant: the old fold, which took "Full access" off the row of every narrow pane and put it
      // one click deep in the model menu. The row now yields its model name instead (styles.css).
      stageWidths(700, 500);
      const { store } = await mountFresh({ permissionMode: "bypassPermissions" });
      const chip = screen.getByRole("button", { name: "Permission mode" });
      expect(chip).toHaveTextContent("Full access");
      expect(chip).toHaveAttribute("data-warning");
      expect(document.querySelector(".composer-opts")).not.toHaveAttribute("data-collapsed");
      openPicker();
      expect(screen.queryByRole("group", { name: "Permissions" })).toBeNull();
      expect(store.getState().sessions.se1?.permissionMode).toBe("bypassPermissions");
    });

    it("the chip carries a short word for a narrow pane beside its long one, and its tooltip names the mode whole", async () => {
      stageWidths(700, 500);
      await mountFresh({ permissionMode: "acceptEdits" });
      const chip = screen.getByRole("button", { name: "Permission mode" });
      expect(chip.querySelector(".perm-long")).toHaveTextContent("Accept edits");
      expect(chip.querySelector(".perm-short")).toHaveTextContent("Edits");
      expect(chip).toHaveAttribute("title", "Permission mode: Accept edits");
    });

    it("a row that fits keeps the permission chip; the menu carries only its permanent effort track", async () => {
      stageWidths(400, 500);
      await mountFresh();
      expect(screen.getByRole("button", { name: "Permission mode" })).toBeInTheDocument();
      openPicker();
      expect(screen.getByRole("slider", { name: "Effort" })).toBeInTheDocument(); // permanent, not overflow
      expect(screen.queryByRole("group", { name: "Permissions" })).toBeNull();
    });
  });
});

describe("durable drafts (A-M9)", () => {
  it("a typed draft survives unmounting and remounting the pane, and is keyed to its own session", async () => {
    const api = fakeApi({ sessions: [session("se1", "s1", { status: "idle" }), session("se2", "s1", { status: "idle" })] });
    const store = createAppStore(api); await store.getState().boot();
    store.setState({ transcripts: { se1: { lastSeq: 0, t: reduceAll([]) }, se2: { lastSeq: 0, t: reduceAll([]) } } });
    const pane = (ref: string) => (
      <StoreContext.Provider value={store}><SessionPane item={item(`i-${ref}`, "s1", { kind: "session", refId: ref, title: "s" })} visible /></StoreContext.Provider>
    );
    const r = render(pane("se1"));
    fireEvent.change(screen.getByRole("textbox", { name: /message/i }), { target: { value: "keep me" } });
    expect(store.getState().drafts.se1).toBe("keep me");
    r.unmount();
    // Remount the same session: the draft is back.
    const r2 = render(pane("se1"));
    expect((screen.getByRole("textbox", { name: /message/i }) as HTMLTextAreaElement).value).toBe("keep me");
    r2.unmount();
    // A different session never sees it (keyed by session id, not by pane position).
    render(pane("se2"));
    expect((screen.getByRole("textbox", { name: /message/i }) as HTMLTextAreaElement).value).toBe("");
  });

});

describe("SessionMeta", () => {
  function mountMeta(over: { model?: string | null; costUsd?: number; numTurns?: number; status?: "idle" | "waiting_permission" } = {}) {
    const store = createAppStore(fakeApi());
    store.setState({
      sessions: { se1: session("se1", "s1", { model: over.model ?? null }) },
      sessionStatus: { se1: over.status ?? "idle" },
      transcripts: { se1: { lastSeq: 1, t: reduceAll([
        sessionEvent("usage", { costUsd: over.costUsd ?? 0, inputTokens: 1, outputTokens: 1, numTurns: over.numTurns ?? 0 }),
      ]) } },
    });
    return render(<StoreContext.Provider value={store}><SessionMeta item={item("i9", "s1", { kind: "session", refId: "se1", title: "Sess" })} /></StoreContext.Provider>);
  }

  it("shows the status dot, and nothing else", () => {
    /* The meta slot has been emptied down to the dot in three passes now, and this is the last one:
       the model went (the prompter's chip names it properly, where this printed whatever raw id the
       harness pinned), the turn count went (never a question a header answers), and the cost has
       moved onto the summary button — which is where the rest of what a session produced already
       lives, and one fewer number competing with the title. */
    mountMeta({ model: "claude-fable-5-1[thinking=true,context=300k,effort=high]", status: "waiting_permission", costUsd: 0.5, numTurns: 3 });
    expect(screen.getByLabelText("Status: Needs permission")).toHaveAttribute("data-status", "waiting_permission");
    expect(screen.queryByText(/claude-fable/)).toBeNull();
    expect(screen.queryByText(/turn/)).toBeNull();
    expect(screen.queryByText("$0.50")).toBeNull();
  });

  it("draws no status for a session that has not started", () => {
    // TN-01. THE MUTANT: "Status: Idle" on the bar of a prompter nothing has been sent from.
    const store = createAppStore(fakeApi());
    store.setState({ sessions: { se1: session("se1", "s1", { lastEventSeq: 0 }) }, sessionStatus: { se1: "idle" } });
    const view = () => <StoreContext.Provider value={store}><SessionMeta item={item("i9", "s1", { kind: "session", refId: "se1", title: "New session" })} /></StoreContext.Provider>;
    const { rerender } = render(view());
    expect(document.querySelector(".status-dot")).toBeNull();
    // Its first send is a state worth drawing, before the event that says so lands.
    act(() => store.setState({ sessionStatus: { se1: "running" } }));
    rerender(view());
    expect(screen.getByLabelText("Status: Running")).toBeInTheDocument();
  });

});

describe("markdown + summaries", () => {
  it("sanitizes scripts and opens links externally", () => {
    const html = renderMarkdown('hello <script>alert(1)</script> [x](https://example.com) <img src=x onerror="alert(1)">');
    expect(html).not.toContain("<script"); expect(html).not.toContain("onerror");
    expect(html).toContain('target="_blank"'); expect(html).toContain('rel="noopener noreferrer"');
  });
  it("wraps tables in an .md-scroll container so a wide table scrolls itself, not the transcript (A-M1)", () => {
    const html = renderMarkdown("| a | b |\n| --- | --- |\n| 1 | 2 |");
    expect(html).toMatch(/<div class="md-table-frame"><div class="md-table-tools"[^>]*>.*<\/div><div class="md-table"><div class="md-scroll"><table>/);
    expect(html.match(/<table>/g)).toHaveLength(1); // wrapped in place, not duplicated
    expect(renderMarkdown("no tables here")).not.toContain("md-scroll");
  });
  it("summarizes tool inputs", () => {
    expect(toolSummary("Bash", { command: "ls" })).toBe("ls");
    expect(toolSummary("Edit", { file_path: "/x", old_string: "a" })).toBe("/x");
    expect(toolSummary("Grep", { pattern: "foo", path: "/" })).toBe("foo");
    expect(toolSummary("Whatever", { n: 1, s: "first" })).toBe("first");
    expect(toolSummary("Whatever", {})).toBe("");
  });
  it("summarizes Codex-style tool inputs; unknown/ACP tool names fall back to the first string field", () => {
    expect(toolSummary("exec_command", { command: "npm test", cwd: "/repo" })).toBe("npm test");
    expect(toolSummary("apply_patch", { changes: [{ path: "/src/a.ts" }, { path: "/src/b.ts" }] })).toBe("/src/a.ts");
    expect(toolSummary("mcp__acp__some_tool", { foo: 1, note: "do the thing" })).toBe("do the thing");
  });
  it("shows a simulator step by what it is for, prefixed in the transcript and bare on a permission card", () => {
    // The agent's arguments arrive in its own order, and the first string of a tap is the device's id.
    // THE MUTANT: fall through to the first string field, and every step reads as a ULID.
    const tap = { simulatorId: "01JSIMULATOR", element: "0.3", intent: "open the Wi-Fi settings" };
    expect(toolSummary("mcp__realm__realm-simulator__simulator_tap", tap)).toBe("open the Wi-Fi settings");
    expect(toolSummary("simulator_tap", tap)).toBe("open the Wi-Fi settings");
    expect(toolSummary("simulator_type", { simulatorId: "01JSIMULATOR", text: "hello", intent: "search for Wallpaper" })).toBe("search for Wallpaper");
    // The other simulator tools name what they act with, and never the id either.
    expect(toolSummary("simulator_launch", { simulatorId: "01JSIMULATOR", bundleId: "com.acme" })).toBe("com.acme");
  });
});

describe("fenced code (Plan 9 W2 — BUI CodeBlock)", () => {
  it("wraps a fence in an editor panel: a header naming the language beside a copy control, the <pre> as the body", () => {
    const html = renderMarkdown("```ts\nconst a = 1;\n```");
    expect(html).toContain('<div class="md-code">');
    const code = new DOMParser().parseFromString(html, "text/html");
    const language = code.querySelector(".md-code-lang");
    expect(language?.textContent).toBe("TypeScript");
    expect(html).toMatch(/<button[^>]*aria-label="Copy code"/);
    expect(html.match(/<pre>/g)).toHaveLength(1); // wrapped in place, not duplicated
    expect(renderMarkdown("no code here")).not.toContain("md-code");
  });

  it("draws no logo and no label for a fence with no language, and keeps the copy control", () => {
    const code = new DOMParser().parseFromString(renderMarkdown("```\nplain\n```"), "text/html");
    expect(code.querySelector(".md-code-lang")).toBeNull();
    expect(code.querySelector(".md-code-mark")).toBeNull();
    expect(code.querySelector(".md-code-bar .md-copy")).not.toBeNull();
  });

  it("leads the head with the language's logo, by its name or its extension, and </> where there is none", () => {
    // THE mutant: the mark read off the fence's own word as a file name, so ```python finds nothing.
    const head = (fence: string) => new DOMParser().parseFromString(renderMarkdown(`\`\`\`${fence}\nx\n\`\`\``), "text/html").querySelector(".md-code-bar")!;
    for (const [fence, id] of [["python", "python"], ["py", "python"], ["json", "json"], ["ts", "typescript"], ["shell", "console"]] as const) {
      const bar = head(fence);
      const mark = bar.firstElementChild!;
      expect(mark.matches(".file-mark.md-code-mark"), fence).toBe(true);
      expect(mark.getAttribute("data-mark"), fence).toBe(id);
      expect(mark.querySelector("img")?.getAttribute("alt"), fence).toBe("");
      expect(mark.nextElementSibling?.className, fence).toBe("md-code-lang");
    }
    const unknown = head("mermaidish").firstElementChild!;
    expect(unknown.matches("svg.md-code-mark")).toBe(true);
    expect(unknown.nextElementSibling?.textContent).toBe("mermaidish");
  });

  it("Copy code puts the fence's exact text on the clipboard and holds the ✓ for a beat (§6 icon swap)", async () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, "clipboard", { value: { writeText }, configurable: true });
    vi.useFakeTimers();
    try {
      render(<Markdown text={"```ts\nconst a = 1;\nconst b = 2;\n```"} />);
      const copy = screen.getByRole("button", { name: "Copy code" });
      // Both glyphs stay mounted (the .tool-copy cross-fade rule serves this button too).
      expect(copy.querySelector(".copy-icon")).not.toBeNull();
      expect(copy.querySelector(".copied-icon")).not.toBeNull();
      // It says what it does in a word, which is its tooltip too, so it has no title.
      expect([...copy.querySelectorAll(".md-copy-word")].map((w) => w.textContent)).toEqual(["Copy", "Copied"]);
      expect(copy).not.toHaveAttribute("title");
      fireEvent.click(copy);
      expect(writeText).toHaveBeenCalledWith("const a = 1;\nconst b = 2;\n");
      expect(copy).toHaveAttribute("data-copied");
      expect(copy).toHaveAccessibleName("Copy code");
      act(() => { vi.advanceTimersByTime(2_000); });
      expect(copy).not.toHaveAttribute("data-copied");
    } finally { vi.useRealTimers(); }
  });

  it("a markdown block updates immediately, with no synthetic caret", () => {
    // The mutant this kills: a BUI-style char-reveal interval, which would re-play settled text on
    // every re-render (the transcript-enter regression named in Plan 9 W2).
    const { rerender, container } = render(<Markdown text="alpha beta" />);
    expect(container.textContent).toContain("alpha beta");
    expect(container.querySelector(".md-caret")).toBeNull();
    rerender(<Markdown text="alpha beta gamma" />);
    expect(container.textContent).toContain("alpha beta gamma");
    rerender(<Markdown text="alpha beta gamma" />);
    expect(container.querySelector(".md-caret")).toBeNull();
  });
});

/** Mounts the prompter for a session that has not run yet (no events anywhere), plus overrides. */
async function mountFresh(extra: Partial<Parameters<typeof session>[2]> = {}, lastSeq = 0, agentProbe?: AgentProbe[]) {
  const api = fakeApi({ sessions: [session("se1", "s1", { status: "idle", agentKind: "claude", ...extra })], ...(agentProbe ? { agentProbe } : {}) });
  const store = createAppStore(api); await store.getState().boot();
  store.setState({ sessionStatus: { se1: "idle" }, transcripts: { se1: { lastSeq, t: reduceAll([]) } } });
  const r = render(<StoreContext.Provider value={store}><SessionPane item={item("i9", "s1", { kind: "session", refId: "se1", title: "Claude session" })} visible /></StoreContext.Provider>);
  return { api, store, ...r };
}

/** `mountFresh` for a non-Claude kind — the picker's contents are relative to the session's agent. */
async function mountKindFresh(agentKind: "codex" | "acp:cursor") {
  return mountFresh({ agentKind });
}

/* The mode lives in the "+" menu's Mode section, as rows to pick. The mode's SEMANTICS are untouched —
   parking the permission on the way into Plan, restoring it on the way out, the per-agent gating —
   which is why these tests were redirected rather than rewritten. */
const plusButton = () => screen.getByRole("button", { name: "Add" });
/**
 * The menu's Mode section, with the menu left OPEN — for asserting what it says.
 *
 * The open is conditional and the find is async because of §6's exit window: a dismissed popover
 * stays mounted for `EXIT_MS` and the button stays `aria-expanded` through it (popover-exit's own
 * note), so an unconditional click lands as a CLOSE on anything that read the section a moment earlier.
 */
const openModes = async () => {
  const btn = plusButton();
  if (btn.getAttribute("aria-expanded") !== "true") fireEvent.click(btn);
  return within(await screen.findByRole("menu", { name: "Add" })).getByRole("group", { name: "Mode" });
};
/** The section's rows, as their names read. */
const modeNames = (group: HTMLElement) => within(group).getAllByRole("menuitemcheckbox").map((r) => r.querySelector(".menu-label")!.textContent);
/** The checked row's name, and the menu closed again — waiting out the exit so a following
 *  interaction starts from a shut menu. */
const readMode = async () => {
  const group = await openModes();
  const text = within(group).getByRole("menuitemcheckbox", { checked: true }).querySelector(".menu-label")!.textContent ?? "";
  // The popover hook arms its Escape listener a tick after mount.
  await act(async () => { await new Promise((r) => setTimeout(r, 1)); });
  fireEvent.keyDown(window, { key: "Escape" });
  await exited();
  return text;
};

describe("prompter mode, in the \"+\" menu (Build / Plan)", () => {
  const permissionChip = () => screen.queryByRole("button", { name: "Permission mode" });
  const setMode = async (label: "Build" | "Plan") => {
    fireEvent.click(within(await openModes()).getByRole("menuitemcheckbox", { name: label }));
    await exited();
  };

  it("returning to Build restores the permission the user was on, not `default`", async () => {
    // The whole reason the store parks a value: Plan travels as `permissionMode`, so the round trip
    // would otherwise silently demote Full access to Ask.
    const { store } = await mountFresh({ permissionMode: "bypassPermissions" });
    expect(permissionChip()).toHaveTextContent("Full access");
    await setMode("Plan");
    await waitFor(() => expect(store.getState().sessions.se1?.permissionMode).toBe("plan"));
    await setMode("Build");
    await waitFor(() => expect(store.getState().sessions.se1?.permissionMode).toBe("bypassPermissions"));
    expect(permissionChip()).toHaveTextContent("Full access");
    expect(store.getState().planReturn.se1).toBeUndefined(); // the park is spent, not left behind
  });

  it("survives a pane remount — the parked mode lives in the store, not the component", async () => {
    const { store, unmount } = await mountFresh({ permissionMode: "acceptEdits" });
    await setMode("Plan");
    await waitFor(() => expect(store.getState().sessions.se1?.permissionMode).toBe("plan"));
    unmount();
    render(<StoreContext.Provider value={store}><SessionPane item={item("i9", "s1", { kind: "session", refId: "se1", title: "Claude session" })} visible /></StoreContext.Provider>);
    await setMode("Build");
    await waitFor(() => expect(store.getState().sessions.se1?.permissionMode).toBe("acceptEdits"));
  });

  it("names what Build will restore while in Plan, and lets you change it there", async () => {
    const { store } = await mountFresh({ permissionMode: "acceptEdits" });
    await setMode("Plan");
    await waitFor(() => expect(store.getState().sessions.se1?.permissionMode).toBe("plan"));
    // Still names the parked value — "what happens when I go back?" is the question this chip
    // answers in Plan, and it was answering it before the answer became settable.
    const chip = permissionChip()!;
    expect(chip).toHaveTextContent("Accept edits");

    /* And it is a real picker now. Choosing here writes the PARK, never the live permission: the
       session has to stay on the wire value that keeps it read-only, or picking "Ask each time"
       would quietly drop it out of Plan halfway through a plan. That split is the whole control. */
    fireEvent.click(chip);
    fireEvent.click(await screen.findByRole("menuitemcheckbox", { name: "Ask each time" }));
    await waitFor(() => expect(store.getState().planReturn.se1).toBe("default"));
    expect(store.getState().sessions.se1?.permissionMode).toBe("plan");

    // …and Build restores what was chosen IN Plan, not what was parked on the way in.
    await setMode("Build");
    await waitFor(() => expect(store.getState().sessions.se1?.permissionMode).toBe("default"));
  });

  it("is hidden for an agent with no plan mode, and shown for the ones that have it", async () => {
    // Cursor: ACP mode ids are agent-defined and Realm's are never transmitted, so a Plan chip there
    // would be a button that changes nothing.
    /* The section is always there — it is where the mode is READ, and a session always has one.
       What the agent's capability decides is whether Plan is among what there is to PICK: a fresh
       Cursor session has named no modes, so it has Build and Realm's own Goal. */
    const cursor = await mountKindFresh("acp:cursor");
    expect(modeNames(await openModes())).toEqual(["Build", "Goal"]);
    cursor.unmount();
    // Codex: codexPolicyFor("plan") really does start the thread read-only under untrusted approvals.
    await mountKindFresh("codex");
    const rows = within(await openModes()).getAllByRole("menuitemcheckbox");
    expect(modeNames(await openModes())).toContain("Plan");
    expect(rows.every((r) => !(r as HTMLButtonElement).disabled)).toBe(true);
  });
});

describe("attachment-only send (Plan 14 W5)", () => {
  const png = { path: "/tmp/a.png", mime: "image/png", name: "a.png", size: 10 };
  const pdf = { path: "/tmp/notes.pdf", mime: "application/pdf", name: "notes.pdf", size: 10 };

  it("a deliverable attachment unlocks Send with an empty draft, and the send carries empty text", async () => {
    const { api, store } = await mountFresh(); // claude: images are delivered inline
    act(() => store.setState({ pendingAttachments: { se1: [png] } }));
    const btn = screen.getByRole("button", { name: "Send" });
    expect(btn).not.toBeDisabled();
    expect(btn.title).toBe("Send (⌘↵)");
    fireEvent.click(btn);
    await waitFor(() => expect(api.sent).toEqual([{ id: "se1", text: "", attachments: [{ path: "/tmp/a.png", mime: "image/png" }] }]));
  });

  it("a PDF alone now unlocks Send — Claude is handed its path rather than dropping it", async () => {
    // The reverse of what this used to assert. Claude's non-image disposition is `path`: the adapter
    // names the file in the message text (claude-adapter.ts `fileListFor`), so a PDF-only send really
    // does deliver something and the gate has no reason to refuse it.
    const { api, store } = await mountFresh();
    act(() => store.setState({ pendingAttachments: { se1: [pdf] } }));
    const btn = screen.getByRole("button", { name: "Send" });
    expect(btn).not.toBeDisabled();
    expect(btn.title).toBe("Send (⌘↵)");
    void api;
  });

  it("…but an agent that genuinely reads none of them still refuses, and says why", async () => {
    // The gate itself is unchanged, and `fake` is what still exercises it: its adapter never looks at
    // `attachments`, so an attachment-only send there would deliver literally nothing.
    const { api, store } = await mountFresh({ agentKind: "fake" });
    act(() => store.setState({ pendingAttachments: { se1: [pdf] } }));
    const btn = screen.getByRole("button", { name: "Send" });
    expect(btn).toBeDisabled();
    expect(btn.title).toBe("Fake agent ignores these attachments — add a message to send");
    fireEvent.click(btn);
    expect(api.sent).toEqual([]);
  });

  it("an empty draft with no attachments still sends nothing", async () => {
    const { api } = await mountFresh();
    const btn = screen.getByRole("button", { name: "Send" });
    expect(btn).toBeDisabled();
    fireEvent.keyDown(screen.getByRole("textbox", { name: /message/i }), { key: "Enter", metaKey: true });
    expect(api.sent).toEqual([]);
  });
});

describe("ACP mode chip — per-session modes (Plan 14 W3)", () => {
  // The real cursor-agent 2026.07.25 triple, as the adapter's init event carries it.
  const CURSOR_MODES = [
    { id: "agent", name: "Agent", description: "Full agent capabilities with tool access" },
    { id: "plan", name: "Plan", description: "Read-only mode for planning and designing before implementation" },
    { id: "ask", name: "Ask", description: "Q&A mode - no edits or command execution" },
  ];
  const initEvent = (availableModes?: typeof CURSOR_MODES) =>
    sessionEvent("init", { providerSessionId: "sess_0", model: "composer", tools: [], cwd: "/w", ...(availableModes ? { availableModes } : {}) });

  /** A cursor session whose transcript already holds `events` (lastSeq > 0 ⇒ the session has started). */
  async function mountCursor(events: ReturnType<typeof sessionEvent>[], extra: Partial<Parameters<typeof session>[2]> = {}) {
    const api = fakeApi({ sessions: [session("se1", "s1", { status: "idle", agentKind: "acp:cursor", lastEventSeq: events.length, ...extra })] });
    const store = createAppStore(api); await store.getState().boot();
    store.setState({ sessionStatus: { se1: "idle" }, transcripts: { se1: { lastSeq: events.length, t: reduceAll(events) } } });
    const r = render(<StoreContext.Provider value={store}><SessionPane item={item("i9", "s1", { kind: "session", refId: "se1", title: "s" })} visible /></StoreContext.Provider>);
    return { api, store, ...r };
  }

  it("renders a DISABLED row while a started session's handshake is still pending", async () => {
    // The materialize-honestly window: events exist, no init yet. A static value, not a submenu —
    // offering Plan before the agent has named its modes would be a guess.
    await mountCursor([sessionEvent("user_message", { text: "go", attachments: [] })]);
    const rows = within(await openModes()).getAllByRole("menuitemcheckbox");
    expect(rows).toHaveLength(1);
    const row = rows[0]!;
    expect(row).toBeDisabled();
    expect(row.title).toBe("Waiting for the agent's modes");
    expect(row).toHaveAccessibleName("Build");
    expect(row).toHaveAccessibleDescription("Waiting for the agent's modes");
  });

  it("enables the chip once the init event carries a plan-equivalent, described in the agent's own words", async () => {
    await mountCursor([sessionEvent("user_message", { text: "go", attachments: [] }), initEvent(CURSOR_MODES)]);
    const group = await openModes();
    expect(modeNames(group)).toEqual(["Build", "Plan", "Ask", "Goal"]);
    const plan = within(group).getByRole("menuitemcheckbox", { name: "Plan" });
    expect(plan).not.toBeDisabled();
    expect(plan.title).toContain("Cursor's own Plan mode");
    expect(plan.title).toContain("Read-only mode for planning and designing before implementation");
    // Cursor advertises `ask` in the same handshake, so that row describes itself the same way —
    // each title is what the user reads before choosing it.
    expect(within(group).getByRole("menuitemcheckbox", { name: "Ask" }).title).toContain("Cursor's own Ask mode");
    expect(document.querySelector('.ghost-chip[data-static][title="Waiting for the agent\'s modes"]')).toBeNull();
  });

  it("offers Ask alone when the agent advertises `ask` but no plan-equivalent", async () => {
    await mountCursor([sessionEvent("user_message", { text: "go", attachments: [] }),
      initEvent([{ id: "agent", name: "Agent", description: "d" }, { id: "ask", name: "Ask", description: "Q&A mode - no edits or command execution" }])]);
    const group = await openModes();
    // The mutant: gating the section's choices on `canPlan`. An agent that offers only Ask would be
    // left with a static value, and its one read-only mode would be unreachable.
    // …and the section offers exactly Build and Ask: Plan has nothing to map onto here.
    expect(modeNames(group)).toEqual(["Build", "Ask", "Goal"]);
    const ask = within(group).getByRole("menuitemcheckbox", { name: "Ask" });
    expect(ask).not.toBeDisabled();
    expect(ask.title).toContain("Cursor's own Ask mode");
    expect(ask.title).toContain("no edits or command execution");
  });

  it("enters and leaves Plan WITHOUT the Claude-shaped permission park", async () => {
    // Cursor's Plan is its own mode: there is no chosen permission to preserve, so nothing is parked
    // and Build returns the row to its resting default.
    const { store } = await mountCursor([sessionEvent("user_message", { text: "go", attachments: [] }), initEvent(CURSOR_MODES)]);
    fireEvent.click(within(await openModes()).getByRole("menuitemcheckbox", { name: "Plan" }));
    await waitFor(() => expect(store.getState().sessions.se1?.permissionMode).toBe("plan"));
    expect(store.getState().planReturn.se1).toBeUndefined(); // no park for an agent with no permission axis
    await exited();
    expect(await readMode()).toBe("Plan");
    fireEvent.click(within(await openModes()).getByRole("menuitemcheckbox", { name: "Build" }));
    await waitFor(() => expect(store.getState().sessions.se1?.permissionMode).toBe("default"));
  });
});

describe("prompter model picker", () => {
  const rowNames = () => screen.getAllByRole("option").map((n) => n.querySelector(".mp-row-name")!.textContent);

  it("one pick sets BOTH the agent and the model, in that order", async () => {
    // The whole point of merging the two chips. setAgent clears `model` server-side, so a pick that
    // sent them the other way round — or sent only one — would land on the wrong model or the wrong
    // agent. Assert the ordered pair, not just that something happened.
    const { api, store } = await mountKindFresh("codex");
    openPicker();
    fireEvent.click(screen.getByRole("option", { name: /Claude Opus 5(?!\.)/ }));
    await waitFor(() => expect(store.getState().sessions.se1?.model).toBe("claude-opus-5"));
    expect(store.getState().sessions.se1?.agentKind).toBe("claude");
    const picks = api.calls.filter((c) => c.startsWith("setSessionAgent") || c.startsWith("setSessionOptions"));
    expect(picks).toEqual(["setSessionAgent:se1=claude", "setSessionOptions:se1"]);
  });

  it("picking a model inside the current agent leaves the agent alone", async () => {
    const { api, store } = await mountFresh({ model: "claude-opus-5" });
    // The vendor's word is the mark's job on the chip; the tooltip says the whole name.
    expect(screen.getByRole("button", { name: "Model" })).toHaveTextContent("Opus 5");
    openPicker();
    fireEvent.click(screen.getByRole("option", { name: /Claude Haiku 4\.5/ }));
    await waitFor(() => expect(store.getState().sessions.se1?.model).toBe("claude-haiku-4-5"));
    expect(api.calls.filter((c) => c.startsWith("setSessionAgent"))).toHaveLength(0);
  });

  it("picking the agent's own default row, after a turn on a pinned model, unpins it and moves the tick (#1170)", async () => {
    // A catalog that marks no default earns a row with no id. On the session's own agent that row
    // means "back to the CLI's default": a pick that sent nothing left the old model pinned and ticked.
    const probe: AgentProbe[] = [{ kind: "acp:cursor", available: true, version: "2026.09", loggedIn: null, reason: null,
      models: [{ id: "gpt-5.5", label: "GPT-5.5" }] }];
    const { api, store } = await mountFresh({ agentKind: "acp:cursor", model: "gpt-5.5" }, 3, probe);
    await waitFor(() => expect(store.getState().agentProbe).toHaveLength(1));
    openPicker();
    fireEvent.click(screen.getByRole("option", { name: /^Composer/ }));
    await waitFor(() => expect(store.getState().sessions.se1?.model).toBeNull());
    expect(api.calls.filter((c) => c.startsWith("setSessionAgent"))).toHaveLength(0);
    expect(screen.getByRole("option", { name: /^Composer/ })).toHaveAttribute("aria-selected", "true");
    expect(screen.getByRole("option", { name: /GPT-5\.5/ })).toHaveAttribute("aria-selected", "false");
  });

  it("picking an agent with no enumerable models switches the agent and sets no model", async () => {
    const { api, store } = await mountFresh({ model: "claude-opus-5" });
    openPicker();
    fireEvent.click(screen.getByRole("option", { name: /GPT-5\.6/ }));
    await waitFor(() => expect(store.getState().sessions.se1?.agentKind).toBe("codex"));
    // A claude model id means nothing to Codex, and there is no Codex id to send in its place.
    expect(store.getState().sessions.se1?.model).toBeNull();
    expect(api.calls.filter((c) => c.startsWith("setSessionOptions"))).toHaveLength(0);
    expect(screen.getByRole("button", { name: "Model" })).toHaveTextContent("GPT-5.6");
  });

  it("lists the current agent's models first, then each agent with a list, then every other agent by name", async () => {
    await mountKindFresh("codex");
    openPicker();
    expect(rowNames()).toEqual(["GPT-5.6", "Fable 5.2", "Fable 5.1", "Fable 5", "Opus 5.6", "Opus 5.5", "Opus 5", "Sonnet 5.6", "Sonnet 5.5", "Sonnet 5", "Haiku 5.5", "Haiku 4.5",
      // DeepSeek's ACP server is booted with one model and enumerates nothing, so its two are curated
      // and keep their group. Every agent with nothing but its own default is one row, by name.
      "DeepSeek V4 Pro", "DeepSeek V4 Flash",
      "Cursor", "Antigravity", "Gemini", "OpenCode", "GitHub Copilot", "goose", "Qwen Code", "Grok", "fx", "OpenHands", "Hermes"]);
    const marks = screen.getAllByRole("option").map((n) => n.querySelector("[data-brand]")?.getAttribute("data-brand"));
    // Hermes' row is the one with no `data-brand`: Nous Research publishes no vector mark, so it
    // wears Realm's own caduceus from the Hugeicons set instead of a vendored brand path.
    expect(marks).toEqual(["openai", "claude", "claude", "claude", "claude", "claude", "claude", "claude", "claude", "claude", "claude", "claude", "deepseek", "deepseek",
      "cursor", "antigravity", "gemini", "opencode", "githubCopilot", "goose", "qwen", "grok", "fx", "openhands", undefined]);
    expect(document.querySelector("[data-brand='qwen']")).toHaveAttribute("viewBox", "0 0 141.38 140");
    expect(document.querySelector("[data-brand='githubCopilot']")?.querySelectorAll("path")).toHaveLength(3);
  });

  it("tells the agents Realm cannot ask for a model apart by name, not eight rows reading Default", async () => {
    // The named mutant: labelling an Other agents row by its model. DEFAULT_MODEL_LABEL gives eight
    // ACP agents the same "Default", and the picker becomes eight identical options.
    await mountKindFresh("codex");
    openPicker();
    const others = within(screen.getByRole("group", { name: "Other agents" })).getAllByRole("option");
    expect(others.map((n) => n.querySelector(".mp-row-name")!.textContent)).not.toContain("Default");
    const names = others.map((n) => n.getAttribute("aria-label"));
    expect(new Set(names).size).toBe(names.length);
    expect(names).toEqual(expect.arrayContaining(["OpenCode", "Qwen Code", "OpenHands", "Hermes", "Cursor, Composer"]));
  });

  it("never hides a session's own kind, even one that is not offered fresh", async () => {
    // `fake` is the dev adapter and absent from SELECTABLE_AGENT_KINDS; a fake session that could not
    // see itself would have no row to pick its own model from.
    await mountFresh({ agentKind: "fake" });
    openPicker();
    expect(rowNames()).toEqual(["Fake", "Fable 5.2", "Fable 5.1", "Fable 5", "Opus 5.6", "Opus 5.5", "Opus 5", "Sonnet 5.6", "Sonnet 5.5", "Sonnet 5", "Haiku 5.5", "Haiku 4.5",
      "DeepSeek V4 Pro", "DeepSeek V4 Flash",
      "Codex", "Cursor", "Antigravity", "Gemini", "OpenCode", "GitHub Copilot", "goose", "Qwen Code", "Grok", "fx", "OpenHands", "Hermes"]);
    // Pinned to nothing: what runs is the agent's own default, and its row says so.
    expect(screen.getByRole("option", { name: "Fake" })).toHaveAttribute("aria-selected", "true");
  });

  it("marks an unavailable CLI but keeps it pickable — the install card is where picking it leads", async () => {
    const { store } = await mountFresh({}, 0, [{ kind: "codex", available: false, version: null, loggedIn: null, reason: "not on PATH" }]);
    // The probe is fired from an effect on mount; the note cannot render before it lands.
    await waitFor(() => expect(store.getState().agentProbe).toHaveLength(1));
    openPicker();
    const row = screen.getByRole("option", { name: /GPT-5\.6/ });
    expect(row).toHaveTextContent("not installed");
    expect(row).not.toHaveAttribute("aria-disabled");
    hoverRow(row);
    expect(row).toHaveAttribute("data-active");
    // The row's note says it; the strip is kept for a setup step the row cannot show.
    expect(document.querySelector(".mp-about")).toBeNull();
    fireEvent.click(row);
    // Picking it switches the agent; SessionPane then swaps the prompter for the install card.
    await waitFor(() => expect(screen.getByText(AGENT_CLI_COMMANDS.codex.install!)).toBeInTheDocument());
  });

  describe("once the session has run", () => {
    it("still offers other agents' models, and asks before moving the session to one", async () => {
      const { api, store } = await mountFresh({}, 1);
      openPicker();
      expect(document.querySelector(".mp-locked")).toBeNull();
      fireEvent.click(screen.getByRole("option", { name: /GPT-5\.6/ }));
      const ask = screen.getByRole("group", { name: "Switch to Codex" });
      expect(ask).toHaveTextContent("Switch to Codex?It starts fresh with a summary of this conversation.");
      // Nothing has moved on the pick alone.
      expect(store.getState().sessions.se1?.agentKind).toBe("claude");
      fireEvent.click(within(ask).getByRole("button", { name: "Switch" }));
      await waitFor(() => expect(store.getState().sessions.se1?.agentKind).toBe("codex"));
      expect(api.calls.filter((c) => c.startsWith("switchSessionAgent"))).toHaveLength(1);
      // Never the before-the-first-message route, which the server refuses once a session has run.
      expect(api.calls.filter((c) => c.startsWith("setSessionAgent"))).toHaveLength(0);
    });

    it("keeps models within the current agent selectable", async () => {
      const { store } = await mountFresh({}, 1);
      openPicker();
      const opus = screen.getByRole("option", { name: /Claude Opus 5(?!\.)/ });
      expect(opus).not.toHaveAttribute("aria-disabled");
      fireEvent.click(opus);
      await waitFor(() => expect(store.getState().sessions.se1?.model).toBe("claude-opus-5"));
    });

    it("asks first once a live event arrives into an open prompter, and on a row that already carries events", async () => {
      const { api, store } = await mountFresh({}, 0);
      openPicker();
      act(() => store.getState().applySessionEvent({ seq: 7, sessionId: "se1", ephemeral: false, event: sessionEvent("user_message", { text: "hi", attachments: [] }) }));
      fireEvent.click(screen.getByRole("option", { name: /GPT-5\.6/ }));
      expect(screen.getByRole("group", { name: "Switch to Codex" })).toBeInTheDocument();
      expect(api.calls.filter((c) => c.startsWith("setSessionAgent"))).toHaveLength(0);

      // lastEventSeq comes back with sessions.list; the transcript is fetched afterwards. Trusting
      // only the transcript would offer a free agent switch on every revisit of a long session.
      const api2 = fakeApi({ sessions: [session("se2", "s1", { status: "idle", agentKind: "claude", lastEventSeq: 12 })] });
      const st = createAppStore(api2); await st.getState().boot();
      st.setState({ sessionStatus: { se2: "idle" } });
      render(<StoreContext.Provider value={st}><SessionPane item={item("i8", "s1", { kind: "session", refId: "se2", title: "Claude session" })} visible /></StoreContext.Provider>);
      const chips = await screen.findAllByRole("button", { name: "Model" });
      fireEvent.click(chips[1]!);
      const second = screen.getAllByRole("dialog", { name: "Model picker" }).at(-1)!;
      fireEvent.click(within(second).getByRole("option", { name: /GPT-5\.6/ }));
      expect(within(second).getByRole("group", { name: "Switch to Codex" })).toBeInTheDocument();
      expect(api2.calls.filter((c) => c.startsWith("setSessionAgent"))).toHaveLength(0);
    });
  });

  describe("search", () => {
    it("matches the model name and the agent name, and nothing else", async () => {
      await mountFresh();
      openPicker();
      const search = screen.getByRole("combobox", { name: "Search models" });
      fireEvent.change(search, { target: { value: "opus" } }); // model name only
      expect(rowNames()).toEqual(["Opus 5.6", "Opus 5.5", "Opus 5"]);
      fireEvent.change(search, { target: { value: "cursor" } }); // agent name only
      expect(rowNames()).toEqual(["Composer"]);
      // Model *ids* are deliberately not searched: `claude-haiku-4-5` would make this match.
      fireEvent.change(search, { target: { value: "haiku-4-5" } });
      expect(screen.queryAllByRole("option")).toHaveLength(0);
      expect(screen.getByText(/No models match/)).toBeInTheDocument();
    });

    it("groups by harness when idle and drops the headings while searching", async () => {
      // The list teaches which CLI runs what — but a filtered list is already an answer, and a
      // heading per result would push the third match below the fold to repeat the row's own mark.
      await mountFresh();
      openPicker();
      const headings = () => [...document.querySelectorAll(".mp-group-label")].map((n) => n.textContent);
      expect(headings()).toEqual(["Claude", "DeepSeek", "Other agents"]);
      fireEvent.change(screen.getByRole("combobox", { name: "Search models" }), { target: { value: "opus" } });
      expect(headings()).toEqual([]);
    });

    it("Enter picks the highlighted row after arrowing down", async () => {
      // Nothing is ticked, so nothing is highlighted: the first step lights Fable 5.2, the second Fable 5.1.
      const { store } = await mountFresh();
      openPicker();
      const search = screen.getByRole("combobox", { name: "Search models" });
      fireEvent.keyDown(search, { key: "ArrowDown" });
      fireEvent.keyDown(search, { key: "ArrowDown" });
      fireEvent.keyDown(search, { key: "Enter" });
      await waitFor(() => expect(store.getState().sessions.se1?.model).toBe("claude-fable-5-1"));
    });
  });

  describe("with a live probe catalog", () => {
    // The shape cursor-agent reported live: parameterized ids, `default[]` for Auto.
    const catalog = [
      { id: "default[]", label: "Auto" },
      { id: "composer-2.5[fast=true]", label: "composer-2.5" },
      { id: "gpt-5.3-codex[reasoning=medium,fast=false]", label: "gpt-5.3-codex" },
    ];
    const cursorProbe = (models: AgentProbe["models"]): AgentProbe[] =>
      [{ kind: "acp:cursor", available: true, version: "2026.09", loggedIn: null, reason: null, models }];

    it("picking a catalog row transmits its id verbatim — Auto's real id included", async () => {
      const { store } = await mountFresh({ agentKind: "acp:cursor" }, 0, cursorProbe(catalog));
      await waitFor(() => expect(store.getState().agentProbe).toHaveLength(1));
      openPicker();
      fireEvent.click(screen.getByRole("option", { name: /gpt-5.3-codex/ }));
      await waitFor(() => expect(store.getState().sessions.se1?.model).toBe("gpt-5.3-codex[reasoning=medium,fast=false]"));
      // Still open after the pick: the next one is made in the same visit.
      // "Auto" is a REAL id in Cursor's catalog (set_model accepts `default[]`, rejects `auto`):
      // picking it transmits that id — it is never rewritten to null or to a literal "auto".
      fireEvent.click(screen.getAllByRole("option", { name: /Auto/ })[0]!);
      await waitFor(() => expect(store.getState().sessions.se1?.model).toBe("default[]"));
    });
  });

  describe("favourites", () => {
    const OPUS = canonicalModelKey("Claude Opus 5");
    const HAIKU = canonicalModelKey("Claude Haiku 4.5");
    const searchBox = () => screen.getByRole("combobox", { name: "Search models" });
    /** A row's star, which is drawn on the row under the pointer (and on a starred one) — so the
     *  pointer goes there first, as a person's would. */
    const starOn = (label: string | RegExp) => {
      const row = screen.getByRole("option", { name: label });
      hoverRow(row);
      return within(row).getByRole("button", { name: /Favourite|Unfavourite/ });
    };
    /** Preloads starred keys the way a previous session would have left them in `settings`. */
    const withFavorites = async (keys: string[]) => {
      const r = await mountFresh();
      await act(async () => { r.store.setState({ modelFavorites: keys }); });
      return r;
    };

    it("leads the list with a Favourites group once something is starred", async () => {
      await withFavorites([OPUS]);
      openPicker();
      expect([...document.querySelectorAll(".mp-group-label")][0]).toHaveTextContent("Favourites");
    });

    it("starring a row persists a canonical KEY, not a model id", async () => {
      // A key is what survives the model being reached through a different harness later.
      const { api, store } = await mountFresh();
      openPicker();
      fireEvent.click(starOn(/Claude Opus 5(?!\.)/));
      await waitFor(() => expect(store.getState().modelFavorites).toEqual([OPUS]));
      expect(api.calls.some((c) => c.startsWith("setSetting:models.favorites"))).toBe(true);
      expect(OPUS).not.toBe("claude-opus-5"); // the id would have been the lazy thing to store
    });

    it("starring a row does not also pick it", async () => {
      // The star lives inside the row; without stopPropagation it would switch the session's model
      // as a side effect of bookmarking it.
      const { store } = await mountFresh({ model: "claude-fable-5-1" });
      openPicker();
      fireEvent.click(starOn(/Claude Opus 5(?!\.)/));
      await waitFor(() => expect(store.getState().modelFavorites).toEqual([OPUS]));
      expect(store.getState().sessions.se1?.model).toBe("claude-fable-5-1");
      expect(screen.getByRole("dialog", { name: "Model picker" })).toBeInTheDocument(); // and stays open
    });

    it("un-starring removes only that key", async () => {
      const { store } = await withFavorites([OPUS, HAIKU]);
      openPicker();
      // aria-pressed is not decoration here: it is the hook the filled-star CSS keys on, so a
      // starred row that failed to set it would look unstarred with no test noticing.
      expect(starOn(/Claude Opus 5(?!\.)/)).toHaveAttribute("aria-pressed", "true");
      expect(starOn(/Claude Sonnet 5(?!\.)/)).toHaveAttribute("aria-pressed", "false");
      fireEvent.click(starOn(/Claude Opus 5(?!\.)/));
      await waitFor(() => expect(store.getState().modelFavorites).toEqual([HAIKU]));
    });

    it("floats favourites to the top and numbers them down the page", async () => {
      await withFavorites([HAIKU, OPUS]); // starred in this order; the badges must not follow it
      openPicker();
      expect(rowNames().slice(0, 2)).toEqual(["Opus 5", "Haiku 4.5"]); // list order, not starring order
      const badges = screen.getAllByRole("option").map((n) => n.querySelector(".mp-kbd")?.textContent ?? null);
      expect(badges.slice(0, 2)).toEqual(["⌘1", "⌘2"]);
      expect(badges.slice(2).every((b) => b === null)).toBe(true); // only favourites are numbered
    });

    it("numbers only the favourites still on screen, so ⌘1 is always the first visible one", async () => {
      // Numbering off the unfiltered list would leave ⌘1 pointing at a favourite the search has
      // hidden — pressing it would swap the model to something not on screen.
      const { store } = await withFavorites([OPUS, HAIKU]);
      openPicker();
      fireEvent.change(searchBox(), { target: { value: "haiku" } });
      expect(rowNames()).toEqual(["Haiku 5.5", "Haiku 4.5"]);
      expect(screen.getByRole("option", { name: /Haiku 4\.5/ }).querySelector(".mp-kbd")).toHaveTextContent("⌘1");
      expect(screen.getByRole("option", { name: /Haiku 5\.5/ }).querySelector(".mp-kbd")).toBeNull();
      fireEvent.keyDown(searchBox(), { key: "1", metaKey: true });
      await waitFor(() => expect(store.getState().sessions.se1?.model).toBe("claude-haiku-4-5"));
    });

    it("⌘<n> picks the nth favourite", async () => {
      const { store } = await withFavorites([HAIKU, OPUS]);
      openPicker();
      fireEvent.keyDown(searchBox(), { key: "2", metaKey: true });
      await waitFor(() => expect(store.getState().sessions.se1?.model).toBe("claude-haiku-4-5")); // ⌘2 = second ROW
    });

    it("a bare digit still types into the search box", async () => {
      // The reason the badge is ⌘-prefixed at all: "5" is something people search for. Asserted via
      // the popover staying open, which `pick` closes SYNCHRONOUSLY — checking the session's model
      // instead would race the RPC and pass against a picker that had already hijacked the key.
      const { api } = await withFavorites([OPUS]);
      openPicker();
      fireEvent.keyDown(searchBox(), { key: "1" });
      expect(screen.getByRole("dialog", { name: "Model picker" })).toBeInTheDocument();
      await act(async () => {});
      expect(api.calls.some((c) => c.startsWith("setSessionOptions"))).toBe(false);
    });

    it("⌘<n> past the last favourite does nothing", async () => {
      const { store } = await withFavorites([OPUS]);
      openPicker();
      fireEvent.keyDown(searchBox(), { key: "4", metaKey: true });
      expect(store.getState().sessions.se1?.model).toBeNull();
      expect(screen.getByRole("dialog", { name: "Model picker" })).toBeInTheDocument();
    });

    it("⌥↩ stars the highlighted row, which is the only keyboard path to the star", async () => {
      const { store } = await mountFresh();
      openPicker();
      fireEvent.keyDown(searchBox(), { key: "ArrowDown" });
      fireEvent.keyDown(searchBox(), { key: "ArrowDown" });
      fireEvent.keyDown(searchBox(), { key: "ArrowDown" });
      fireEvent.keyDown(searchBox(), { key: "ArrowDown" });
      fireEvent.keyDown(searchBox(), { key: "ArrowDown" });
      fireEvent.keyDown(searchBox(), { key: "ArrowDown" }); // Claude Opus 5, the sixth row
      fireEvent.keyDown(searchBox(), { key: "Enter", altKey: true });
      await waitFor(() => expect(store.getState().modelFavorites).toEqual([canonicalModelKey("Claude Opus 5")]));
      expect(store.getState().sessions.se1?.model).toBeNull(); // ⌥↩ stars; it does not pick
    });

    it("keeps the highlight on the row ⌥↩ just starred, after it sorts to the top", async () => {
      // Starring re-sorts the list under the highlight. Anchored to an index, the highlight would
      // stay in slot 4 while the starred row moved to slot 0 — so the very next Enter would pick
      // whichever model slid into that slot, not the one the user was looking at.
      const { store } = await mountFresh();
      openPicker();
      fireEvent.keyDown(searchBox(), { key: "ArrowDown" });
      fireEvent.keyDown(searchBox(), { key: "ArrowDown" });
      fireEvent.keyDown(searchBox(), { key: "ArrowDown" });
      fireEvent.keyDown(searchBox(), { key: "ArrowDown" });
      fireEvent.keyDown(searchBox(), { key: "ArrowDown" });
      fireEvent.keyDown(searchBox(), { key: "ArrowDown" }); // Claude Opus 5
      fireEvent.keyDown(searchBox(), { key: "Enter", altKey: true });
      await waitFor(() => expect(store.getState().modelFavorites).toEqual([OPUS]));
      expect(rowNames()[0]).toBe("Opus 5"); // it moved
      const active = document.querySelector(".mp-row[data-active] .mp-row-name")?.textContent;
      expect(active).toBe("Opus 5"); // and the highlight moved with it
      fireEvent.keyDown(searchBox(), { key: "Enter" });
      await waitFor(() => expect(store.getState().sessions.se1?.model).toBe("claude-opus-5"));
    });
  });

  describe("a model's other harness, on its own row", () => {
    /** Cursor proxying a model the Claude CLI also runs — the overlap a route switch has to carry. */
    const proxyProbe: AgentProbe[] = [
      { kind: "acp:cursor", available: true, version: "2026.09", loggedIn: null, reason: null,
        models: [{ id: "claude-fable-5.1", label: "Claude Fable 5.1" }, { id: "gpt-5.5", label: "GPT-5.5" }] },
    ];
    const picker = () => screen.getByRole("dialog", { name: "Model picker" });

    it("the prompter has ONE chip, and it names the harness as well as the model", async () => {
      // The harness menu is gone: a harness is only ever chosen FOR a model, so it moved inside the
      // picker. The chip still has to say which CLI is running the session, or that fact has no home.
      await mountFresh({ model: "claude-opus-5" });
      expect(screen.queryByRole("button", { name: "Harness" })).toBeNull();
      const chip = screen.getByRole("button", { name: "Model" });
      expect(chip).toHaveTextContent("Opus 5");
      // …and the level the turn runs at, the model's default while the session has chosen none.
      expect(chip.getAttribute("title")).toBe("Claude Opus 5 through Claude · High effort");
      expect(chip.querySelector("[data-brand]")).toHaveAttribute("data-brand", "claude"); // the HARNESS's mark
    });

    it("lists the model ONCE, and offers its harnesses on its row, the session's own lit", async () => {
      /* The old list drew Fable under Claude and again under Cursor, with a detail pane of route pills
         beside it — the same model read as two, and the harness was chosen in a second place. */
      const { store } = await mountFresh({ model: "claude-fable-5-1" }, 0, proxyProbe);
      await waitFor(() => expect(store.getState().agentProbe).toHaveLength(1));
      openPicker();
      const fable = screen.getAllByRole("option", { name: /Claude Fable 5\.1/ });
      expect(fable).toHaveLength(1);
      hoverRow(fable[0]!);
      const ways = within(fable[0]!).getAllByRole("button", { name: /^Run Claude Fable 5\.1 through/ });
      expect(ways.map((b) => b.getAttribute("aria-label"))).toEqual(["Run Claude Fable 5.1 through Claude", "Run Claude Fable 5.1 through Cursor"]);
      expect(ways[0]).toHaveAttribute("aria-pressed", "true"); // the session's own harness wins the tie
    });

    it("one click on the other harness re-maps the id for the harness that will run it", async () => {
      // The point of keeping the axes distinct: changing WHAT RUNS must not silently change WHAT IT
      // RUNS. Cursor names this model by a different id, so the switch re-maps rather than re-sends.
      const { api, store } = await mountFresh({ model: "claude-fable-5-1" }, 0, proxyProbe);
      await waitFor(() => expect(store.getState().agentProbe).toHaveLength(1));
      openPicker();
      const fable = screen.getByRole("option", { name: /Claude Fable 5\.1/ });
      hoverRow(fable);
      fireEvent.click(within(fable).getByRole("button", { name: "Run Claude Fable 5.1 through Cursor" }));
      await waitFor(() => expect(store.getState().sessions.se1?.agentKind).toBe("acp:cursor"));
      expect(store.getState().sessions.se1?.model).toBe("claude-fable-5.1"); // Cursor's id, not Claude's
      expect(api.calls.filter((c) => c.startsWith("setSessionAgent") || c.startsWith("setSessionOptions")))
        .toEqual(["setSessionAgent:se1=acp:cursor", "setSessionOptions:se1"]); // setAgent clears model, so order matters
    });

    it("←/→ walk the routes without leaving the search field", async () => {
      const { store } = await mountFresh({ model: "claude-fable-5-1" }, 0, proxyProbe);
      await waitFor(() => expect(store.getState().agentProbe).toHaveLength(1));
      openPicker();
      const search = screen.getByRole("combobox", { name: "Search models" });
      fireEvent.change(search, { target: { value: "fable 5.1" } });
      fireEvent.keyDown(search, { key: "ArrowRight" });
      expect(within(picker()).getByRole("button", { name: /through Cursor/ })).toHaveAttribute("aria-pressed", "true");
      fireEvent.keyDown(search, { key: "Enter" });
      await waitFor(() => expect(store.getState().sessions.se1?.agentKind).toBe("acp:cursor"));
      expect(store.getState().sessions.se1?.model).toBe("claude-fable-5.1");
    });

    it("a route the user chose applies to that model only, not to the next one they pick", async () => {
      // A route is part of the choice being made, not a mode the picker is in — otherwise glancing
      // at one model would re-route the next.
      const { api, store } = await mountFresh({ model: "claude-fable-5-1" }, 0, proxyProbe);
      await waitFor(() => expect(store.getState().agentProbe).toHaveLength(1));
      openPicker();
      const search = screen.getByRole("combobox", { name: "Search models" });
      hoverRow(screen.getByRole("option", { name: /Claude Fable 5\.1/ }));
      fireEvent.keyDown(search, { key: "ArrowRight" }); // Fable now lit through Cursor
      hoverRow(screen.getByRole("option", { name: /Claude Sonnet 5(?!\.)/ }));
      fireEvent.keyDown(search, { key: "Enter" });
      await waitFor(() => expect(store.getState().sessions.se1?.model).toBe("claude-sonnet-5"));
      expect(api.calls.filter((c) => c.startsWith("setSessionAgent"))).toHaveLength(0);
    });

    it("describes the highlighted model in a line: what it is for, its context and its API price", async () => {
      // The specs are secondary — a line under the list, not a column — and the price is the
      // catalog's API list price: who actually bills for the harness is on the line's hover.
      const { store } = await mountFresh();
      await act(async () => {
        store.setState({ modelInfo: { [canonicalModelKey("Claude Fable 5.1")]: {
          key: canonicalModelKey("Claude Fable 5.1"), label: "Claude Fable 5.1", vendor: "Anthropic",
          priceIn: 10, priceOut: 50, context: 1_000_000, efforts: ["max", "low"], blurb: "Vendor prose." } } });
      });
      openPicker();
      const tip = screen.getByRole("option", { name: /Claude Fable 5\.1/ }).getAttribute("title")!;
      expect(tip).toContain("1M context · $10 in · $50 out per Mtok");
      expect(tip).toContain(AGENT_NOTES.claude.billing.replace(/`/g, ""));
      // Realm's own sentence beats the catalog's marketing first line.
      expect(tip).toContain(MODEL_NOTES.get(canonicalModelKey("Claude Fable 5.1"))!);
      expect(tip).not.toContain("Vendor prose.");
    });

    it("renders a model the catalog has never heard of without inventing a price", async () => {
      // Composer and every "Default" row have no catalog entry at all. A picker that hid them, or
      // guessed, would be worse than one that says who bills and stops.
      await mountFresh();
      openPicker();
      const tip = screen.getByRole("option", { name: /Composer/ }).getAttribute("title")!;
      expect(tip).not.toContain("per Mtok");
      expect(tip).toContain(AGENT_NOTES["acp:cursor"].billing.replace(/`/g, ""));
    });

    it("warns about a harness that cannot do what its neighbours can", async () => {
      // DeepSeek's ACP server is automation-only. Offering the kind silently would be the dishonest
      // half of shipping it; this line is the other half.
      await mountFresh();
      openPicker();
      const tip = screen.getByRole("option", { name: /DeepSeek V4 Pro/ }).getAttribute("title")!;
      expect(tip).toContain(AGENT_NOTES["acp:deepseek"].limits!.replace(/`/g, ""));
      expect(tip).toContain(AGENT_NOTES["acp:deepseek"].billing.replace(/`/g, ""));
    });

    it("offers a model's other harness once the session has run, and asks before taking it", async () => {
      const { store } = await mountFresh({ model: "claude-fable-5-1", lastEventSeq: 3 }, 3, proxyProbe);
      await waitFor(() => expect(store.getState().agentProbe).toHaveLength(1));
      openPicker();
      hoverRow(screen.getByRole("option", { name: /Claude Fable 5\.1/ }));
      fireEvent.click(screen.getByRole("button", { name: "Run Claude Fable 5.1 through Cursor" }));
      expect(screen.getByRole("group", { name: "Switch to Cursor" })).toBeInTheDocument();
      expect(store.getState().sessions.se1?.agentKind).toBe("claude");
    });
  });
});

/** A hub over a no-op transport and a stub xterm — the drawer only has to mount, not render a shell. */
function fakeHub() {
  const transport: HubTransport = { on: () => () => {}, call: async () => ({ ok: true }) };
  const term: TerminalLike = {
    cols: 80, rows: 24, open: () => {}, write: () => {}, dispose: () => {}, focus: () => {},
    onData: () => ({ dispose() {} }), onResize: () => ({ dispose() {} }),
  };
  return new TerminalHub(transport, () => ({ term, fit: { fit() {} } }));
}

describe("the picker for a session that pinned no model", () => {
  const box = () => screen.getByRole("textbox", { name: /message/i });
  const ticked = () => screen.getAllByRole("option").filter((o) => o.getAttribute("aria-selected") === "true").map((o) => o.querySelector(".mp-row-name")?.textContent);
  // Fable 5.1 heads the curated list and takes two levels here, so a track built from its row says so.
  const info = (key: string, efforts: string[]) => ({ [canonicalModelKey(key)]: { key: canonicalModelKey(key), label: key, vendor: "", priceIn: null, priceOut: null, context: null, efforts, blurb: null } });
  const modelInfo = { ...info("Claude Fable 5.1", ["low", "medium"]), ...info("Claude Opus 5.5", ["low", "medium", "high", "xhigh"]) };

  async function mountUnpinned(events: ReturnType<typeof sessionEvent>[], settings: Record<string, unknown> = {}) {
    const api = fakeApi({ settings, sessions: [session("se1", "s1", { status: "idle", agentKind: "claude", model: null, lastEventSeq: events.length })] });
    const store = createAppStore(api); await store.getState().boot();
    store.setState({ modelInfo, sessionStatus: { se1: "idle" }, transcripts: { se1: { lastSeq: events.length, t: reduceAll(events) } } });
    render(<StoreContext.Provider value={store}><SessionPane item={item("i9", "s1", { kind: "session", refId: "se1", title: "s" })} visible /></StoreContext.Provider>);
    return { api, store };
  }

  it("ticks Default before anything has answered, and the effort track offers Claude Code's levels at its default", async () => {
    await mountUnpinned([]);
    expect(screen.getByRole("button", { name: "Model" })).toHaveTextContent("DefaultHigh");
    openPicker();
    expect(ticked()).toEqual(["Default"]);
    const track = screen.getByRole("slider", { name: "Effort" });
    expect(track).toHaveAttribute("aria-valuetext", "High");
    expect(track).toHaveAttribute("aria-valuemax", "4"); // low, medium, high, xhigh, max
  });

  it("ticks the model its handshake reported, and reads the effort track off that row", async () => {
    await mountUnpinned([sessionEvent("init", { providerSessionId: "p", model: "claude-opus-5-5[1m]", tools: [], cwd: "/w" })]);
    expect(screen.getByRole("button", { name: "Model" })).toHaveTextContent("Opus 5.5High");
    openPicker();
    expect(ticked()).toEqual(["Opus 5.5"]);
    expect(screen.getByRole("slider", { name: "Effort" })).toHaveAttribute("aria-valuemax", "3"); // low, medium, high, xhigh
  });

  it("ticks what the CLI last ran un-pinned before this session's own handshake, and sends no model (PR-05)", async () => {
    // THE MUTANT: the filed default never reaches the picker, so a fresh session ticks Default while
    // the CLI is known to run Opus 5.5.
    const { api, store } = await mountUnpinned([], { [MODEL_DEFAULTS_KEY]: { "claude:": "claude-opus-5-5" } });
    await waitFor(() => expect(screen.getByRole("button", { name: "Model" })).toHaveTextContent("Opus 5.5High"));
    openPicker();
    expect(ticked()).toEqual(["Opus 5.5"]);
    fireEvent.keyDown(document, { key: "Escape" });
    fireEvent.change(box(), { target: { value: "go", selectionStart: 2, selectionEnd: 2 } });
    fireEvent.click(screen.getByRole("button", { name: "Send" }));
    await waitFor(() => expect(api.sent).toEqual([{ id: "se1", text: "go", attachments: [] }]));
    expect(api.calls.filter((c) => c.startsWith("setSessionOptions") || c.startsWith("setSessionAgent"))).toEqual([]);
    expect(store.getState().sessions.se1?.model).toBeNull();
  });

  it("lets the session's own handshake win over the filed default, which is another account's or older", async () => {
    await mountUnpinned([sessionEvent("init", { providerSessionId: "p", model: "claude-sonnet-5-5", tools: [], cwd: "/w" })], { [MODEL_DEFAULTS_KEY]: { "claude:": "claude-opus-5-5", "claude:acct-2": "claude-haiku-5-5" } });
    await waitFor(() => expect(screen.getByRole("button", { name: "Model" })).toHaveTextContent("Sonnet 5.5"));
    openPicker();
    expect(ticked()).toEqual(["Sonnet 5.5"]);
  });

  it("still sends no model: the tick is what ran, not a pick", async () => {
    const { api, store } = await mountUnpinned([sessionEvent("init", { providerSessionId: "p", model: "claude-opus-5-5", tools: [], cwd: "/w" })]);
    openPicker();
    fireEvent.keyDown(document, { key: "Escape" });
    fireEvent.change(box(), { target: { value: "go", selectionStart: 2, selectionEnd: 2 } });
    fireEvent.click(screen.getByRole("button", { name: "Send" }));
    await waitFor(() => expect(api.sent).toEqual([{ id: "se1", text: "go", attachments: [] }]));
    expect(api.calls.filter((c) => c.startsWith("setSessionOptions") || c.startsWith("setSessionAgent"))).toEqual([]);
    expect(store.getState().sessions.se1?.model).toBeNull();
  });
});

describe("the session's terminal (W4)", () => {
  beforeEach(() => { vi.stubGlobal("ResizeObserver", class { observe() {} disconnect() {} unobserve() {} }); });
  afterEach(() => { setTerminalHubForTests(null); vi.unstubAllGlobals(); });

  const sessionItem = item("i9", "s1", { kind: "session", refId: "se1", title: "Fake agent session" });

  /** The pane AND its header, which is where the button lives (PanelBar renders per-kind actions).
   *  The dock is the BOTTOM placement's, so every test of it docks the terminal there. */
  async function mountPane(open = false, terminalDock: "right" | "bottom" = "bottom") {
    setTerminalHubForTests(fakeHub());
    const api = fakeApi({ sessions: [session("se1", "s1", { status: "idle" })] });
    const store = createAppStore(api); await store.getState().boot();
    store.setState({ sessionStatus: { se1: "idle" }, transcripts: { se1: { lastSeq: 0, t: reduceAll([]) } }, terminalDock,
      ...(open ? { sessionDock: { se1: { kind: "terminal" as const } } } : {}) });
    const r = render(
      <StoreContext.Provider value={store}>
        <PanelBar item={sessionItem} leafId="l1" onSplit={() => {}} onClose={() => {}} />
        <SessionPane item={sessionItem} visible />
      </StoreContext.Provider>,
    );
    return { api, store, ...r };
  }

  const toggle = () => screen.getByRole("button", { name: /(Show|Hide) terminal for Fake agent session/ });

  /* The bar carries what is about the session — the dock of what it made, and the terminal only where
     Settings docks it to this pane's foot. Everything it opens BESIDE itself is the side pane's to
     launch (side-tools.ts; pane-tabs.test.tsx holds the "+"). */
  const barButtons = () => [...document.querySelectorAll(".panel-actions button")].map((b) => b.getAttribute("aria-label"));

  it("carries none of the tools a session opens beside itself — those are the side pane's", async () => {
    // THE MUTANT: any of the seven glyphs back in the bar — the row of buttons the owner asked to lose.
    await mountPane(false, "right");
    expect(barButtons()).toEqual(["Summary and files for Fake agent session", "Pane menu for Fake agent session"]);
  });

  it("in its default place, has no terminal control and spawns nothing on mount — ⌘J and the side pane open it", async () => {
    const { api } = await mountPane(false, "right");
    expect(api.calls.some((c) => c.startsWith("createTerminal") || c.startsWith("openSessionTerminal"))).toBe(false);
    expect(screen.queryByRole("button", { name: /terminal for Fake agent session/ })).toBeNull();
  });

  it("docked to the foot, the toggle is the bar's one other control", async () => {
    await mountPane();
    expect(barButtons()).toEqual(["Summary and files for Fake agent session", "Show terminal for Fake agent session", "Pane menu for Fake agent session"]);
  });

  it("docked to the bottom, is absent until the header toggle is pressed — mounting a session never spawns a shell", async () => {
    const { api, store } = await mountPane();
    expect(document.querySelector(".terminal-pane")).toBeNull();
    expect(toggle()).toHaveAttribute("aria-pressed", "false");
    expect(api.calls.some((c) => c.startsWith("openSessionTerminal"))).toBe(false);

    fireEvent.click(toggle());
    await waitFor(() => expect(document.querySelector(".terminal-pane")).not.toBeNull());
    expect(api.calls).toContain("openSessionTerminal:se1");
    expect(toggle()).toHaveAttribute("aria-pressed", "true");
    expect(store.getState().sessionDock["se1"]).toEqual({ kind: "terminal" });
    // It opens along the pane's foot as a dialog — the transcript is above it, not cut in half by a
    // divider, which is what the split did and what this replaced.
    expect(screen.getByRole("dialog", { name: /Terminal for/ })).toBeInTheDocument();
    expect(document.querySelector(".session-split")).toBeNull();
  });

  it("a terminal item's header has no such toggle — only sessions own one", () => {
    const api = fakeApi();
    const store = createAppStore(api);
    render(<StoreContext.Provider value={store}><PanelBar item={item("i1", "s1", { kind: "terminal", title: "zsh" })} leafId="l1" onSplit={() => {}} onClose={() => {}} /></StoreContext.Provider>);
    expect(screen.queryByRole("button", { name: /terminal for zsh/ })).toBeNull();
  });
});

describe("the CLI-missing install card (W4)", () => {
  beforeEach(() => { vi.stubGlobal("ResizeObserver", class { observe() {} disconnect() {} unobserve() {} }); });
  afterEach(() => { setTerminalHubForTests(null); vi.unstubAllGlobals(); });

  const sessionItem = item("i9", "s1", { kind: "session", refId: "se1", title: "Claude session" });
  const ready: AgentProbe = { kind: "claude", available: true, version: "2.0.1", loggedIn: true, reason: null };
  const missing: AgentProbe = { kind: "claude", available: false, version: null, loggedIn: null, reason: "spawn claude ENOENT" };
  const signedOut: AgentProbe = { kind: "claude", available: true, version: "2.0.1", loggedIn: false, reason: "not logged in — run `claude auth login`" };

  async function mountAgent(agentProbe: AgentProbe[], status: "idle" | "running" = "idle", cliStatus: CliStatus[] = []) {
    setTerminalHubForTests(fakeHub());
    const api = fakeApi({ sessions: [session("se1", "s1", { status, agentKind: "claude" })], agentProbe, cliStatus });
    const store = createAppStore(api); await store.getState().boot();
    store.setState({ sessionStatus: { se1: status }, transcripts: { se1: { lastSeq: 0, t: reduceAll([]) } } });
    const r = render(
      <StoreContext.Provider value={store}>
        <PanelBar item={sessionItem} leafId="l1" onSplit={() => {}} onClose={() => {}} />
        <SessionPane item={sessionItem} visible />
      </StoreContext.Provider>,
    );
    return { api, store, ...r };
  }

  const prompter = () => screen.queryByRole("textbox", { name: /message/i });

  it("an AVAILABLE agent keeps the prompter and shows no card", async () => {
    const { api } = await mountAgent([ready]);
    await waitFor(() => expect(api.calls).toContain("probeAgents:false"));
    expect(prompter()).toBeInTheDocument();
    expect(document.querySelector(".install-card")).toBeNull();
  });

  it("an un-probed agent keeps the prompter — the card never appears on a guess", async () => {
    const { store } = await mountAgent([{ ...ready, kind: "codex" }]);
    await waitFor(() => expect(store.getState().agentProbe).toHaveLength(1));
    expect(prompter()).toBeInTheDocument();
    expect(document.querySelector(".install-card")).toBeNull();
  });

  it("a MISSING CLI replaces the prompter with the probe's reason and the INSTALL command", async () => {
    await mountAgent([missing]);
    await waitFor(() => expect(document.querySelector(".install-card")).not.toBeNull());
    expect(prompter()).toBeNull(); // replaced, not merely disabled
    expect(screen.getByRole("group", { name: /isn’t installed/ })).toBeInTheDocument();
    expect(screen.getByText("Realm found no claude command on this Mac.")).toBeInTheDocument();
    expect(screen.queryByText(/ENOENT/)).toBeNull();
    expect(screen.getByText(AGENT_CLI_COMMANDS.claude.install)).toBeInTheDocument();
    expect(screen.queryByText(AGENT_CLI_COMMANDS.claude.login)).toBeNull();
  });

  it("a SIGNED-OUT lead agent is a different card: one line on what the click does, and no command", async () => {
    await mountAgent([signedOut]);
    await waitFor(() => expect(document.querySelector(".install-card")).not.toBeNull());
    expect(screen.getByRole("group", { name: /isn’t signed in/ })).toBeInTheDocument();
    expect(document.querySelector(".install-reason")).toHaveTextContent("Opens the Claude sign-in page in your browser.");
    expect(document.querySelector(".install-cmd")).toBeNull();
    expect(screen.queryByText(AGENT_CLI_COMMANDS.claude.install)).toBeNull();
    expect(screen.queryByRole("button", { name: "Open in terminal" })).toBeNull();
    // It stands where the prompter stands, on the prompter's own dock.
    expect(document.querySelector(".composer-dock[data-layout='lifted'] > .install-card")).not.toBeNull();
  });

  it("Sign in with Claude starts the terminal-free sign-in for THAT agent", async () => {
    const { api } = await mountAgent([signedOut]);
    await waitFor(() => expect(document.querySelector(".install-card")).not.toBeNull());
    await act(async () => { fireEvent.click(screen.getByRole("button", { name: "Sign in with Claude" })); });
    expect(api.calls).toContain("agentSignInStart:claude");
    expect(api.calls.some((c) => c.startsWith("startSignIn:"))).toBe(false);
  });

  /** A sign-in under way, as the server broadcasts it. */
  const step = (store: ReturnType<typeof createAppStore>, state: AgentSignIn["state"], detail: string | null = null) =>
    act(() => { store.getState().applyAgentSignIn({ id: "si-claude", kind: "claude", state, url: state === "starting" ? null : "https://example.com/oauth", detail }); });

  it("starting: the card says it is opening the page, under 'Signing in to Claude', with no glyph", async () => {
    const { store } = await mountAgent([signedOut]);
    await waitFor(() => expect(document.querySelector(".install-card")).not.toBeNull());
    step(store, "starting");
    expect(screen.getByRole("heading", { name: "Signing in to Claude" })).toBeInTheDocument();
    expect(screen.getByText("Opening the sign-in page for Claude…")).toBeInTheDocument();
    expect(document.querySelector(".install-glyph")).toBeNull();
    expect(screen.queryByRole("button", { name: "Sign in with Claude" })).toBeNull();
  });

  it("browser: the card sends you to the browser and offers the page again and Cancel", async () => {
    const { store } = await mountAgent([signedOut]);
    await waitFor(() => expect(document.querySelector(".install-card")).not.toBeNull());
    step(store, "browser");
    expect(screen.getByText("Finish signing in to Claude in your browser.")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Open again" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Cancel" })).toBeInTheDocument();
    expect(document.querySelector(".account-signin-code")).toBeNull();
  });

  it("code: the field takes the page's code and Continue hands it to the CLI", async () => {
    const { api, store } = await mountAgent([signedOut]);
    await waitFor(() => expect(document.querySelector(".install-card")).not.toBeNull());
    step(store, "code");
    fireEvent.change(screen.getByRole("textbox", { name: "Code from the sign-in page" }), { target: { value: "ABC-123" } });
    await act(async () => { fireEvent.click(screen.getByRole("button", { name: "Continue" })); });
    expect(api.calls).toContain("agentSignInCode:si-claude:7");
  });

  it("cancelled: back to the idle card", async () => {
    const { store } = await mountAgent([signedOut]);
    await waitFor(() => expect(document.querySelector(".install-card")).not.toBeNull());
    step(store, "code");
    step(store, "cancelled");
    expect(screen.getByRole("heading", { name: "Claude isn’t signed in" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Sign in with Claude" })).toBeInTheDocument();
  });

  it("failed: a status row with the CLI's words as its tooltip, Try again, and Use a terminal as the way round", async () => {
    const { api, store } = await mountAgent([signedOut]);
    await waitFor(() => expect(document.querySelector(".install-card")).not.toBeNull());
    step(store, "failed", "Invalid code");
    const why = screen.getByText("The sign-in didn’t finish.");
    expect(why).toHaveAttribute("title", "Invalid code");
    expect(document.querySelector(".install-glyph")).toBeNull(); // the status row carries the one glyph
    await act(async () => { fireEvent.click(screen.getByRole("button", { name: "Try again" })); });
    expect(api.calls).toContain("agentSignInStart:claude");
    step(store, "failed", "Invalid code");
    await act(async () => { fireEvent.click(screen.getByRole("button", { name: "Use a terminal" })); });
    // The old route, unchanged: the session id puts the terminal and the consent page in this
    // session's side pane.
    expect(api.calls).toContain("startSignIn:s1:claude:se1");
  });

  it("done: Checking… while this agent is probed, then the prompter comes back in the card's place", async () => {
    const { api, store } = await mountAgent([signedOut]);
    await waitFor(() => expect(document.querySelector(".install-card")).not.toBeNull());
    api.delays.probeAgent = 50;
    api.data.agentProbe = [ready];
    step(store, "done");
    expect(screen.getByRole("button", { name: "Checking…" })).toBeDisabled();
    await waitFor(() => expect(prompter()).toBeInTheDocument());
    expect(document.querySelector(".install-card")).toBeNull();
    expect(api.calls).toContain("probeAgent:claude");
  });

  it("done, but the probe still says signed out: back to the idle card", async () => {
    const { api, store } = await mountAgent([signedOut]);
    await waitFor(() => expect(document.querySelector(".install-card")).not.toBeNull());
    step(store, "done");
    await waitFor(() => expect(screen.getByRole("button", { name: "Sign in with Claude" })).toBeInTheDocument());
    expect(screen.queryByRole("button", { name: "Checking…" })).toBeNull();
    expect(api.calls).toContain("probeAgent:claude");
  });

  it("on first run's Ready screen it is the sign-in alone: no card, no head, no command, no terminal", async () => {
    const { store } = await mountAgent([signedOut]);
    act(() => { store.setState({ onboardingSessionId: "se1" }); });
    await waitFor(() => expect(document.querySelector(".onboarding-signin")).not.toBeNull());
    expect(document.querySelector(".onboarding-ready .onboarding-signin")).not.toBeNull();
    expect(document.querySelector(".install-card")).toBeNull();
    expect(document.querySelectorAll(".composer-dock .composer-dock")).toHaveLength(0);
    expect(document.querySelector(".onboarding-signin h3, .onboarding-signin .install-cmd")).toBeNull();
    expect(screen.getByRole("button", { name: "Sign in with Claude" })).toBeInTheDocument();
    step(store, "failed", "Invalid code");
    expect(screen.getByRole("button", { name: "Try again" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Use a terminal" })).toBeNull();
  });

  /**
   * THE MUTANT: offer it on the missing card too. There is nothing to sign into before the CLI is
   * there — the flow would spawn a terminal to run a command that does not exist, and the user would
   * read the resulting "command not found" as the sign-in failing.
   */
  it("does not offer Sign in when the CLI is not installed", async () => {
    await mountAgent([missing]);
    await waitFor(() => expect(document.querySelector(".install-card")).not.toBeNull());
    expect(screen.queryByRole("button", { name: /^Sign in/ })).toBeNull();
  });

  it("carries no fine print: what a click does is its button's tooltip", async () => {
    await mountAgent([missing], "idle", offersInstall);
    await waitFor(() => expect(document.querySelector(".install-card")).not.toBeNull());
    expect(document.querySelector(".install-note")).toBeNull();
    expect(screen.getByRole("button", { name: "Install" })).toHaveAttribute("title", "Runs the command above and shows what it says.");
  });

  it("never takes the prompter away mid-turn — Stop must survive a probe that goes sour", async () => {
    const { api } = await mountAgent([missing], "running");
    await waitFor(() => expect(api.calls).toContain("probeAgents:false"));
    expect(document.querySelector(".install-card")).toBeNull();
    expect(screen.getByRole("button", { name: "Stop" })).toBeInTheDocument();
  });

  it("'Open in terminal' opens the session's terminal with the command TYPED, never run", async () => {
    const { api, store } = await mountAgent([missing]);
    await waitFor(() => expect(document.querySelector(".install-card")).not.toBeNull());
    fireEvent.click(screen.getByRole("button", { name: "Open in terminal" }));
    await waitFor(() => expect(api.calls.some((c) => c.startsWith("prefillTerminal:"))).toBe(true));
    // Into the terminal the bar's button opens: a tab of the side pane, in the session's checkout.
    expect(api.calls).toContain("createTerminal:s1:/tmp");
    const term = store.getState().items.filter((i) => i.kind === "terminal").at(-1)!;
    expect(api.calls).toContain(`prefillTerminal:${term.refId}=${AGENT_CLI_COMMANDS.claude.install}`);
    expect(api.calls.find((c) => c.startsWith("prefillTerminal:"))).not.toMatch(/[\r\n]$/);
  });

  it("'Open in terminal' with the terminal docked to the bottom types into the dock's shell", async () => {
    const { api, store } = await mountAgent([missing]);
    store.setState({ terminalDock: "bottom" });
    await waitFor(() => expect(document.querySelector(".install-card")).not.toBeNull());
    fireEvent.click(screen.getByRole("button", { name: "Open in terminal" }));
    await waitFor(() => expect(api.calls.some((c) => c.startsWith("prefillTerminal:"))).toBe(true));
    expect(api.calls).toContain("openSessionTerminal:se1");
    expect(api.calls).toContain(`prefillTerminal:term-se1=${AGENT_CLI_COMMANDS.claude.install}`);
    await waitFor(() => expect(document.querySelector(".terminal-pane")).not.toBeNull());
  });

  /** claude missing, with the server offering to install it — the only shape that grows a button. */
  const offersInstall: CliStatus[] = [{
    kind: "claude", installed: false, version: null, binPath: null, provenance: "unknown", latest: null,
    updateAvailable: false, action: "install",
    command: AGENT_CLI_COMMANDS.claude.install, refusal: null,
  }];

  it("grows an Install button only when the server is offering one", async () => {
    // The named mutant: a button rendered from the card's own idea of "missing". The offer is the
    // server's, so a CLI it will not install shows the command to copy and nothing to press.
    await mountAgent([missing]);
    await waitFor(() => expect(document.querySelector(".install-card")).not.toBeNull());
    expect(screen.queryByRole("button", { name: "Install" })).toBeNull();

    cleanup();
    await mountAgent([missing], "idle", offersInstall);
    await waitFor(() => expect(screen.getByRole("button", { name: "Install" })).toBeInTheDocument());
    // The command is still readable above the button that runs it.
    expect(screen.getByText(AGENT_CLI_COMMANDS.claude.install)).toBeInTheDocument();
  });

  it("Install runs the command and streams what it says, without leaving the pane", async () => {
    const { api, store } = await mountAgent([missing], "idle", offersInstall);
    await waitFor(() => screen.getByRole("button", { name: "Install" }));
    expect(api.calls.some((c) => c.startsWith("runCli:"))).toBe(false);
    fireEvent.click(screen.getByRole("button", { name: "Install" }));
    await waitFor(() => expect(api.calls).toContain("runCli:claude:install"));

    const id = store.getState().cliJobs.claude!.id;
    store.getState().applyCliOutput({ id, kind: "claude", chunk: "added 128 packages\n" });
    await waitFor(() => expect(screen.getByText(/added 128 packages/)).toBeInTheDocument());
    // Nothing else may be pressed while a package manager is writing to the machine.
    expect(screen.getByRole("button", { name: "Installing…" })).toBeDisabled();
    expect(screen.getByRole("button", { name: "Check again" })).toBeDisabled();
  });

  it("a SIGNED-OUT card never grows an Install button — logging in is not a command Realm can run", async () => {
    await mountAgent([signedOut], "idle", offersInstall);
    await waitFor(() => expect(screen.getByRole("group", { name: /isn’t signed in/ })).toBeInTheDocument());
    expect(screen.queryByRole("button", { name: "Install" })).toBeNull();
    expect(document.querySelector(".install-cmd")).toBeNull();
  });

  it("'Check again' re-probes THIS agent past the cache, shows that it is checking, and the prompter comes back", async () => {
    const { api } = await mountAgent([missing]);
    await waitFor(() => expect(document.querySelector(".install-card")).not.toBeNull());
    api.data.agentProbe = [ready]; // the user installed it in another window
    api.delays.probeAgent = 50;
    const before = api.calls.length;
    fireEvent.click(screen.getByRole("button", { name: "Check again" }));
    const checking = await screen.findByRole("button", { name: "Checking…" });
    expect(checking).toBeDisabled();
    expect(checking.querySelector(".spinner")).not.toBeNull();
    await waitFor(() => expect(prompter()).toBeInTheDocument());
    expect(document.querySelector(".install-card")).toBeNull();
    const clicked = api.calls.slice(before);
    expect(clicked).toContain("probeAgent:claude");
    expect(clicked).toContain("cliStatus:true");
    // One agent, not every adapter waiting on the slowest.
    expect(clicked).not.toContain("probeAgents:true");
  });

  it("window focus re-checks this agent too, quietly — the fix happens in another app", async () => {
    const { api } = await mountAgent([missing]);
    await waitFor(() => expect(document.querySelector(".install-card")).not.toBeNull());
    api.data.agentProbe = [ready];
    fireEvent.focus(window);
    expect(screen.queryByRole("button", { name: "Checking…" })).toBeNull();
    await waitFor(() => expect(prompter()).toBeInTheDocument());
    expect(api.calls).toContain("probeAgent:claude");
  });

  it("window focus leaves the agent alone while its sign-in is under way", async () => {
    const { api, store } = await mountAgent([signedOut]);
    await waitFor(() => expect(document.querySelector(".install-card")).not.toBeNull());
    step(store, "browser");
    const before = api.calls.filter((c) => c === "probeAgent:claude").length;
    fireEvent.focus(window);
    await act(async () => { await new Promise((r) => setTimeout(r, 20)); });
    expect(api.calls.filter((c) => c === "probeAgent:claude")).toHaveLength(before);
  });

  it("the model picker labels unavailable agents but still lets you pick one — the pick leads to the card", async () => {
    // The W3 regression this restores: the picker offered every agent unconditionally, so an
    // uninstalled pick failed at the first message instead of at pick time.
    const { api, store } = await mountAgent([
      { ...missing, kind: "codex" },
      { ...missing, kind: "claude" },
    ]);
    await waitFor(() => expect(document.querySelector(".install-card")).not.toBeNull());
    // Switch the session to the working agent from the card-less state: flip claude to ready first.
    api.data.agentProbe = [ready, { ...missing, kind: "codex" }];
    fireEvent.click(screen.getByRole("button", { name: "Check again" }));
    await waitFor(() => expect(prompter()).toBeInTheDocument());
    openPicker();
    const codex = screen.getByRole("option", { name: /GPT-5\.6/ });
    expect(codex).toHaveTextContent("not installed");
    expect(screen.getByRole("option", { name: /Claude Fable 5\.1/ })).not.toHaveTextContent("not installed");
    // Pickable, not disabled: choosing it is how the user reaches the install command.
    expect(codex).not.toHaveAttribute("aria-disabled");
    fireEvent.click(codex);
    await waitFor(() => expect(store.getState().sessions.se1!.agentKind).toBe("codex"));
    await waitFor(() => expect(document.querySelector(".install-card")).not.toBeNull());
    expect(prompter()).toBeNull();
  });
});

/**
 * Attachments in the prompter.
 *
 * The backend has taken `attachments` all along; what was missing was any way to put one there — and,
 * more importantly, any warning that the three adapters do three different things with the same file.
 * These lean hardest on that last part: the note must name the session's OWN agent and its OWN fate
 * for the file, because a note that is merely plausible is worse than none.
 */
describe("prompter attachments", () => {
  beforeEach(() => { vi.stubGlobal("ResizeObserver", class { observe() {} disconnect() {} unobserve() {} }); });
  afterEach(() => { vi.unstubAllGlobals(); });

  const picked = (path: string, mime: string, size = 10) =>
    ({ path, mime, name: path.split("/").pop()!, size });

  /** A dropped File carries its real path (Electron resolves it); a pasted one does not. */
  const dropped = (path: string, type: string, size = 10) =>
    Object.assign(new File([new Uint8Array(size)], path.split("/").pop()!, { type }), { path }) as unknown as File;
  const pastedImage = (name = "image.png") =>
    Object.assign(new File([new Uint8Array(4)], name, { type: "image/png" }),
      { arrayBuffer: async () => new ArrayBuffer(4) }) as unknown as File;

  /** Mount a fresh (hero) prompter for a given agent kind. */
  async function mountFor(agentKind: "claude" | "codex" | "acp:cursor" | "fake", pickFiles: ReturnType<typeof picked>[] = []) {
    const api = fakeApi({
      sessions: [session("se1", "s1", { status: "idle", agentKind })],
      agentProbe: [{ kind: agentKind, available: true, version: "1", loggedIn: true, reason: null }],
      pickFiles,
    });
    const store = createAppStore(api); await store.getState().boot();
    store.setState({ sessionStatus: { se1: "idle" }, transcripts: { se1: { lastSeq: 0, t: reduceAll([]) } } });
    const r = render(<StoreContext.Provider value={store}><SessionPane item={item("i9", "s1", { kind: "session", refId: "se1", title: "s" })} visible /></StoreContext.Provider>);
    return { api, store, ...r };
  }

  /** The "+" menu's Files… row: the plus opens a menu, and the row reaches the SAME store action the
   *  bare attach button used to call — every assertion below is unchanged. */
  const attach = () => {
    fireEvent.click(screen.getByRole("button", { name: "Add" }));
    fireEvent.click(screen.getByRole("menuitem", { name: /^Files…/ })); // kbd hint ⌘U rides the accessible name
  };
  const chips = () => Array.from(document.querySelectorAll(".composer-attach-item > .attach-tile")).map((c) => c.textContent ?? "");
  const notes = () => Array.from(document.querySelectorAll(".composer-attach-note")).map((n) => n.textContent ?? "");
  const composer = () => document.querySelector(".composer") as HTMLElement;
  const dt = (files: File[]) => ({ dataTransfer: { files, items: files.map(() => ({ kind: "file" })), types: ["Files"] } });

  it("the attach button opens the native picker and its files become chips", async () => {
    const { api } = await mountFor("claude", [picked("/x/shot.png", "image/png")]);
    attach();
    await waitFor(() => expect(chips()).toHaveLength(1));
    expect(chips()[0]).toContain("shot.png");
    expect(api.calls).toContain("pickFiles");
  });

  it("says NOTHING under the chips for Claude — a PDF is a path it will open, not a file it loses", async () => {
    await mountFor("claude", [picked("/x/shot.png", "image/png"), picked("/x/report.pdf", "application/pdf")]);
    attach();
    await waitFor(() => expect(chips()).toHaveLength(2));
    // Both files reach the agent: the image inline, the PDF as a path in the message text. Neither
    // outcome is one the user could not otherwise learn, so neither earns a row. The mutant this
    // kills is the old `other: "ignored"` in DISPOSITIONS, which brings the warning back — along
    // with the dropped file behind it.
    expect(notes()).toHaveLength(0);
    expect(document.querySelectorAll(".attach-tile[data-disposition='ignored']")).toHaveLength(0);
  });

  it("still warns for an agent that really does drop the file, and the sentence leads INTO the names", async () => {
    await mountFor("fake", [picked("/x/report.pdf", "application/pdf"), picked("/x/shot.png", "image/png")]);
    attach();
    await waitFor(() => expect(chips()).toHaveLength(2));
    const warn = notes().find((t) => /won't see/.test(t))!;
    // The reported bug: the sentence stopped dead in front of the list it was introducing, so the row
    // read "…will never see them.report.pdf". A colon is what makes the names finish the sentence.
    expect(warn).toBe("Fake agent won't see these 2 attachments: report.pdf, shot.png");
  });

  it("says NOTHING under the chips for Codex — the same PDF is a path it will open, which is not a warning", async () => {
    await mountFor("codex", [picked("/x/report.pdf", "application/pdf")]);
    attach();
    await waitFor(() => expect(chips()).toHaveLength(1));
    // The named mutant: a note row for the "path" disposition. Every Codex message with a file then
    // carries a sentence of narration about a handoff Codex completes on its own.
    expect(notes()).toEqual([]);
    expect(document.querySelectorAll(".attach-tile[data-disposition='ignored']")).toHaveLength(0);
    // The fate is still one hover away, on the tile.
    expect(document.querySelector(".attach-open")!.getAttribute("title")).toContain("Codex gets the file path");
  });

  it("and nothing for Cursor either — a link is the same kind of ordinary handoff", async () => {
    await mountFor("acp:cursor", [picked("/x/report.pdf", "application/pdf")]);
    attach();
    await waitFor(() => expect(chips()).toHaveLength(1));
    expect(notes()).toEqual([]);
    expect(document.querySelector(".attach-open")!.getAttribute("title")).toContain("Cursor gets a link");
  });

  it("never names an agent other than the session's own", async () => {
    await mountFor("codex", [picked("/x/report.pdf", "application/pdf")]);
    attach();
    await waitFor(() => expect(chips()).toHaveLength(1));
    const text = notes().join(" ") + (document.querySelector(".attach-tile")!.textContent ?? "");
    for (const other of ["Claude", "Cursor", "Gemini"]) expect(text, other).not.toContain(other);
  });

  it("the tile's tip carries the name, the size and the same verdict — and not the path", async () => {
    await mountFor("claude", [picked("/very/long/path/report.pdf", "application/pdf", 2048)]);
    attach();
    await waitFor(() => expect(chips()).toHaveLength(1));
    const tip = document.querySelector(".attach-open")!.getAttribute("title")!;
    expect(tip).toContain("report.pdf");
    expect(tip).toContain("2.0 KB");
    expect(tip).toContain("Claude gets the file path in your message and opens it itself.");
    expect(tip).not.toContain("/very/long/path");
  });

  it("names picture attachments on screen and exposes separate open and remove actions", async () => {
    await mountFor("codex", [picked("/x/shot.png", "image/png")]);
    attach();
    expect(await screen.findByText("shot.png", { selector: ".attach-name" })).toBeVisible();
    expect(screen.getByRole("button", { name: "Open shot.png" })).toBeVisible();
    expect(screen.getByRole("button", { name: "Remove shot.png" })).toBeVisible();
    expect(document.querySelector(".attach-ext")).toBeNull();
  });

  it("names a non-picture attachment beside its file glyph", async () => {
    await mountFor("codex", [picked("/x/report.pdf", "application/pdf")]);
    attach();
    const name = await screen.findByText("report.pdf", { selector: ".attach-name" });
    expect(name).toBeVisible();
    expect(name.previousElementSibling).toHaveAttribute("data-mark", "pdf");
    expect(document.querySelector(".attach-card-text")).toBeNull();
  });

  it("a removed chip is gone from the row AND never reaches the wire", async () => {
    const { api } = await mountFor("codex", [picked("/x/a.png", "image/png"), picked("/x/b.png", "image/png")]);
    attach();
    await waitFor(() => expect(chips()).toHaveLength(2));
    fireEvent.click(screen.getByRole("button", { name: "Remove b.png" }));
    await waitFor(() => expect(chips()).toHaveLength(1));
    const box = screen.getByRole("textbox", { name: /message/i });
    fireEvent.change(box, { target: { value: "look" } });
    fireEvent.keyDown(box, { key: "Enter", metaKey: true });
    await waitFor(() => expect(api.sent).toHaveLength(1));
    expect(api.sent[0]!.attachments).toEqual([{ path: "/x/a.png", mime: "image/png" }]);
  });

  it("sending clears the row — the next message must not carry them again", async () => {
    const { api } = await mountFor("codex", [picked("/x/a.png", "image/png")]);
    attach();
    await waitFor(() => expect(chips()).toHaveLength(1));
    const box = screen.getByRole("textbox", { name: /message/i });
    fireEvent.change(box, { target: { value: "one" } });
    fireEvent.keyDown(box, { key: "Enter", metaKey: true });
    await waitFor(() => expect(chips()).toHaveLength(0));
    expect(document.querySelectorAll(".composer-attach-note")).toHaveLength(0);
    fireEvent.change(box, { target: { value: "two" } });
    fireEvent.keyDown(box, { key: "Enter", metaKey: true });
    await waitFor(() => expect(api.sent).toHaveLength(2));
    expect(api.sent[1]!.attachments).toEqual([]);
  });

  it("refuses a file over the 20 MB cap in the UI, with the reason", async () => {
    const { store } = await mountFor("claude", [picked("/x/huge.png", "image/png", 21 * 1024 * 1024)]);
    attach();
    await waitFor(() => expect(store.getState().toasts).toHaveLength(1));
    expect(chips()).toHaveLength(0);
    expect(store.getState().toasts[0]!.text).toContain("huge.png");
    expect(store.getState().toasts[0]!.text).toContain("20 MB");
  });

  it("dropping files on the card attaches them and marks the card while the drag is over it", async () => {
    const { api } = await mountFor("codex");
    const files = [dropped("/Users/me/a.png", "image/png"), dropped("/Users/me/b.pdf", "application/pdf")];
    fireEvent.dragEnter(composer(), dt(files));
    expect(composer()).toHaveAttribute("data-dropping");
    expect(screen.getByText("Drop to attach")).toBeInTheDocument();
    fireEvent.drop(composer(), dt(files));
    await waitFor(() => expect(chips()).toHaveLength(2));
    expect(composer()).not.toHaveAttribute("data-dropping");
    // A drop is not a copy: the files are attached at the paths they already have.
    expect(api.calls.filter((c) => c.startsWith("saveTempAttachment"))).toHaveLength(0);
  });

  it("lights for one of Realm's OWN items too, which now means something else entirely", async () => {
    /* Changed deliberately. This used to assert the prompter ignored an item drag, on the grounds
       that Realm drags its own sidebar rows onto panes and those had to pass through. The prompter
       now claims them, because dropping a session here points the draft at it.

       The cost is real and is the thing to weigh if this is ever revisited: a session dropped on the
       PROMPTER no longer reaches the pane behind it, so moving a session into a group by dropping it
       on that strip of the pane does not work any more. Everywhere else in the pane still does. */
    await mountFor("codex");
    fireEvent.dragEnter(composer(), { dataTransfer: { files: [], items: [], types: ["application/x-realm-item"] } });
    expect(composer()).toHaveAttribute("data-dropping");
  });

  it("a drag that is neither files nor one of Realm's items is still left alone", async () => {
    // Text dragged from another app, say. Neither hook owns it and the card must not light.
    await mountFor("codex");
    fireEvent.dragEnter(composer(), { dataTransfer: { files: [], items: [], types: ["text/plain"] } });
    expect(composer()).not.toHaveAttribute("data-dropping");
  });

  it("nested dragenter/dragleave does not flicker the drop target off", async () => {
    await mountFor("codex");
    const files = [dropped("/x/a.png", "image/png")];
    fireEvent.dragEnter(composer(), dt(files));
    fireEvent.dragEnter(screen.getByRole("textbox", { name: /message/i }), dt(files)); // crossing into a child
    fireEvent.dragLeave(composer(), dt(files));                                        // …and out of the parent
    expect(composer()).toHaveAttribute("data-dropping");
    fireEvent.dragLeave(composer(), dt(files));
    await waitFor(() => expect(composer()).not.toHaveAttribute("data-dropping"));
  });

  /* The whole pane takes a file, not just the card. With a transcript on screen the prompter is a
     strip at the bottom, and aiming at it with a file in hand was the chore this removes. */
  const pane = () => document.querySelector(".session-pane") as HTMLElement;
  const glow = () => document.querySelector(".session-drop");

  it("dropping on the transcript — nowhere near the prompter — attaches the file to THIS session", async () => {
    const { store } = await mountFor("codex");
    const files = [dropped("/Users/me/far.png", "image/png")];
    fireEvent.dragEnter(document.querySelector(".transcript")!, dt(files));
    expect(pane()).toHaveAttribute("data-dropping");
    fireEvent.drop(document.querySelector(".transcript")!, dt(files));
    await waitFor(() => expect(chips()).toHaveLength(1));
    // Attached to the session this pane is showing, not to whichever one was last focused.
    expect(store.getState().pendingAttachments["se1"]?.map((a) => a.path)).toEqual(["/Users/me/far.png"]);
    expect(pane()).not.toHaveAttribute("data-dropping");
  });

  it("the highlight is the pane's, and it is the only one lit while the drag is out on the transcript", async () => {
    await mountFor("codex");
    const files = [dropped("/x/a.png", "image/png")];
    expect(glow()).toBeNull();
    fireEvent.dragEnter(document.querySelector(".transcript")!, dt(files));
    expect(glow()).not.toBeNull();
    // Decorative, and it must never eat the drop it is advertising.
    expect(glow()).toHaveAttribute("aria-hidden", "true");
    expect(composer()).not.toHaveAttribute("data-dropping");
  });

  it("over the prompter it is the CARD that lights up, and the pane stands down", async () => {
    await mountFor("codex");
    const files = [dropped("/x/a.png", "image/png")];
    fireEvent.dragEnter(document.querySelector(".transcript")!, dt(files));
    expect(pane()).toHaveAttribute("data-dropping");
    // Into the card: the browser fires enter on the new target, then leave on the old one.
    fireEvent.dragEnter(composer(), dt(files));
    fireEvent.dragLeave(document.querySelector(".transcript")!, dt(files));
    expect(composer()).toHaveAttribute("data-dropping");
    // Two lit targets would say the file is about to land in two places.
    expect(pane()).not.toHaveAttribute("data-dropping");
    expect(glow()).toBeNull();
  });

  it("a drop on the prompter is handled ONCE — the card claims it from the pane", async () => {
    await mountFor("codex");
    const files = [dropped("/x/once.png", "image/png")];
    fireEvent.drop(composer(), dt(files));
    // The named mutant: drop `claim` on the composer's target and the same file is attached twice.
    await waitFor(() => expect(chips()).toHaveLength(1));
  });

  it("a Realm pane drag over the transcript lights nothing — a session dragged between groups is not a file", async () => {
    await mountFor("codex");
    const itemDrag = { dataTransfer: { files: [], items: [], types: ["application/x-realm-item"] } };
    fireEvent.dragEnter(document.querySelector(".transcript")!, itemDrag);
    expect(pane()).not.toHaveAttribute("data-dropping");
    expect(glow()).toBeNull();
    // Not consumed either: PaneHost's own drop-edge handling is above this and has to still see it.
    expect(fireEvent.dragOver(document.querySelector(".transcript")!, itemDrag)).toBe(true);
  });

  it("pasting an image attaches it — it has no path, so it is written out first", async () => {
    const { api } = await mountFor("claude");
    const box = screen.getByRole("textbox", { name: /message/i });
    fireEvent.paste(box, { clipboardData: { files: [pastedImage()], items: [{ kind: "file" }], getData: () => "" } });
    await waitFor(() => expect(chips()).toHaveLength(1));
    expect(api.calls).toContain("saveTempAttachment:image.png");
    expect(chips()[0]).toContain("image.png");
  });

  it("pasting plain text is still just a paste", async () => {
    await mountFor("claude");
    const box = screen.getByRole("textbox", { name: /message/i });
    const e = createEvent.paste(box, { clipboardData: { files: [], items: [], getData: () => "hello" } });
    fireEvent(box, e);
    expect(e.defaultPrevented).toBe(false);
    expect(chips()).toHaveLength(0);
  });

  it("attachments survive a pane remount, exactly like the draft they belong to", async () => {
    const { store, unmount } = await mountFor("codex", [picked("/x/a.png", "image/png")]);
    attach();
    await waitFor(() => expect(chips()).toHaveLength(1));
    unmount();
    render(<StoreContext.Provider value={store}><SessionPane item={item("i9", "s1", { kind: "session", refId: "se1", title: "s" })} visible /></StoreContext.Provider>);
    await waitFor(() => expect(chips()).toHaveLength(1));
    expect(chips()[0]).toContain("a.png");
  });

  it("with a deliverable attachment and no text the send button is LIVE — attachments carry the message (Plan 14 W5)", async () => {
    // Until Plan 14 W5 this asserted the opposite (`sessions.send` required non-empty text). The
    // relaxation is the plan's own: a Codex image rides as a localImage item with no text at all.
    await mountFor("codex", [picked("/x/a.png", "image/png")]);
    attach();
    await waitFor(() => expect(chips()).toHaveLength(1));
    const send = screen.getByRole("button", { name: "Send" });
    expect(send).not.toBeDisabled();
    expect(send).toHaveAttribute("title", "Send (⌘↵)");
  });

  it("shows no chip row and no notes with nothing attached", async () => {
    await mountFor("claude");
    expect(document.querySelector(".composer-attachments")).toBeNull();
    expect(notes()).toHaveLength(0);
  });
});

/**
 * The prompter's under-strip (Plan 12 W1): machine label + workspace selector hanging below the card.
 *
 * The named mutants these exist to kill: the selector sending the WRONG environment id; the selector
 * staying interactive after the session's first event; "New worktree…" creating without selecting.
 */
describe("under-strip (Plan 12 W1)", () => {
  const env = (id: string, extra: Partial<Environment> = {}): Environment =>
    ({ id, spaceId: "s1", path: `/tmp/${id}`, branch: null, kind: "checkout", portBlockStart: null, createdAt: 0, updatedAt: 0, ...extra });
  const twoEnvs = () => ({
    envA: env("envA", { kind: "primary", path: "/tmp" }),
    envB: env("envB", { kind: "worktree", branch: "realm/fix-tests", path: "/tmp/wt" }),
  });
  async function mountStrip(extra: { lastEventSeq?: number; lastSeq?: number; spaces?: ReturnType<typeof space>[]; plainFolder?: boolean; onlyPrimary?: boolean; gitDelayMs?: number } = {}) {
    const { envA, envB } = twoEnvs();
    const api = fakeApi({
      sessions: [session("se1", "s1", { status: "idle", environmentId: "envA", cwd: "/tmp", lastEventSeq: extra.lastEventSeq ?? 0 })],
      environments: { s1: extra.onlyPrimary ? [envA] : [envA, envB] },
      // Classic's strip, which keeps the workspace selector after the first message.
      settings: { "ui.prompterLayout": "classic" },
      ...(extra.spaces ? { spaces: extra.spaces } : {}),
      // The space's folder is a repository unless the test says it is a plain one.
      ...(extra.plainFolder ? {} : { gitInfo: { "/tmp": { branch: "main", additions: 0, deletions: 0, dirty: 0, ahead: 0, behind: 0 } } }),
    });
    if (extra.gitDelayMs) api.delays["gitInfo:/tmp"] = extra.gitDelayMs;
    const store = createAppStore(api); await store.getState().boot();
    store.setState({ sessionStatus: { se1: "idle" }, transcripts: { se1: { lastSeq: extra.lastSeq ?? 0, t: reduceAll([]) } } });
    const r = render(<StoreContext.Provider value={store}><SessionPane item={item("i9", "s1", { kind: "session", refId: "se1", title: "s" })} visible /></StoreContext.Provider>);
    return { api, store, ...r };
  }

  it("names the computer the session runs on, on a chip that opens the computer menu", async () => {
    await mountStrip();
    const strip = document.querySelector(".composer-understrip") as HTMLElement;
    const chip = await within(strip).findByRole("button", { name: "Computer: This Mac" });
    expect(chip).toHaveTextContent("This Mac");
    expect(chip).toHaveAttribute("aria-haspopup", "menu");
  });

  it("fills the workspace tile with the space's colour", async () => {
    await mountStrip();
    const tile = screen.getByRole("button", { name: "Workspace" }).querySelector<HTMLElement>(".space-tile-mark")!;
    expect(tile.style.backgroundColor).toBe("rgb(124, 108, 255)");
    expect(tile.querySelector("svg")).not.toBeNull();
  });

  it("is a picture space's picture, edge to edge, with no colour under it", async () => {
    // THE MUTANT: the picture drawn small inside the colour tile, which a white space reads as a ring (the owner, 12-20).
    const { store } = await mountStrip({ spaces: [space("s1", "p1", "Versed", { color: "#ffffff", icon: "asset:pic" }), space("s2", "p1", "Homework")] });
    act(() => store.setState({ iconAssets: { p1: [iconAsset("pic", "p1", { kind: "image", mime: "image/png", dataText: "data:image/png;base64,ZmFrZQ==" })] } }));
    const tile = screen.getByRole("button", { name: "Workspace" }).querySelector<HTMLElement>(".space-tile-mark")!;
    expect(tile.children).toHaveLength(1);
    expect(tile.firstElementChild).toHaveClass("space-picture");
    expect(tile.firstElementChild).toHaveAttribute("src", "data:image/png;base64,ZmFrZQ==");
    expect(tile.style.backgroundColor).toBe("");
  });

  it("uses the space's icon for its workspace and a branch mark for a worktree", async () => {
    const { store } = await mountStrip({ spaces: [space("s1", "p1", "Versed", { icon: "emoji:🧪" }), space("s2", "p1", "Homework")] });
    const chip = screen.getByRole("button", { name: "Workspace" });
    expect(chip.querySelector(".space-tile-mark")).toHaveTextContent("🧪");
    act(() => store.setState({ sessions: { se1: { ...store.getState().sessions.se1!, environmentId: "envB", cwd: "/tmp/wt" } } }));
    expect(chip.querySelector(".space-tile-mark")).toBeNull();
    expect(chip.querySelector("svg.chip-brand")).not.toBeNull();
  });

  it("says the branch the space's folder is on in the workspace chip's tooltip", async () => {
    await mountStrip();
    await waitFor(() => expect(screen.getByRole("button", { name: "Workspace" })).toHaveAttribute("title", "Workspace: Versed on main"));
  });

  it("labels the workspace chip: space name for the primary, branch for a worktree", async () => {
    const { store } = await mountStrip();
    expect(screen.getByRole("button", { name: "Workspace" })).toHaveTextContent("Versed"); // primary = the space's name
    act(() => store.setState({ sessions: { se1: { ...store.getState().sessions.se1!, environmentId: "envB", cwd: "/tmp/wt" } } }));
    expect(screen.getByRole("button", { name: "Workspace" })).toHaveTextContent("realm/fix-tests");
  });

  it("selecting an environment sends EXACTLY that id and the chip re-labels from the server's answer", async () => {
    const { api } = await mountStrip();
    const chip = screen.getByRole("button", { name: "Workspace" });
    const caret = chip.querySelector("svg.chip-caret");
    expect(caret).toHaveAttribute("width", "12");
    expect(caret).toHaveAttribute("height", "12");
    expect(caret?.querySelector("path")).not.toBeNull();
    fireEvent.click(chip);
    const menu = screen.getByRole("menu", { name: "Workspace" });
    // Both environments listed, the current one checked.
    expect(within(menu).getByRole("menuitemcheckbox", { name: "Versed" })).toHaveAttribute("aria-checked", "true");
    fireEvent.click(within(menu).getByRole("menuitemcheckbox", { name: "realm/fix-tests" }));
    await waitFor(() => expect(api.calls).toContain("setSessionEnvironment:se1=envB"));
    await waitFor(() => expect(screen.getByRole("button", { name: "Workspace" })).toHaveTextContent("realm/fix-tests"));
  });

  it("'New worktree…' creates AND selects — the session lands in the worktree it just made", async () => {
    const { api, store } = await mountStrip();
    store.getState().setDraft("se1", "polish the under strip");
    await waitFor(() => expect(store.getState().gitInfo["/tmp"]).toBeTruthy()); // the row waits on git's answer
    fireEvent.click(screen.getByRole("button", { name: "Workspace" }));
    fireEvent.click(screen.getByRole("menuitem", { name: "New worktree…" }));
    await waitFor(() => expect(api.calls).toContain("createWorktree:s1"));
    const made = api.data.environments.s1!.at(-1)!;
    expect(made.branch).toBe("realm/polish-the-under-strip"); // titled from the draft's first words
    await waitFor(() => expect(store.getState().sessions.se1?.environmentId).toBe(made.id));
    expect(api.calls).toContain(`setSessionEnvironment:se1=${made.id}`);
    await waitFor(() => expect(screen.getByRole("button", { name: "Workspace" })).toHaveTextContent(made.branch!));
  });

  /* A space made from nothing is a plain folder, and a plain folder has no worktrees. THE mutant: offer
     "New worktree…" anyway — the one thing it can do there is put "…is not a git repository, so it has
     no worktrees" on screen, which is how a space someone had just made came up under a red bar. */
  it("a plain folder offers no worktree — the checkout it has is the only one there is", async () => {
    const { api } = await mountStrip({ plainFolder: true });
    await waitFor(() => expect(api.calls).toContain("gitInfo:/tmp"));
    fireEvent.click(screen.getByRole("button", { name: "Workspace" }));
    const menu = screen.getByRole("menu", { name: "Workspace" });
    expect(within(menu).queryByRole("menuitem", { name: "New worktree…" })).toBeNull();
    expect(within(menu).getByRole("menuitem", { name: "Move to Homework" })).toBeInTheDocument();
  });

  it("…and with nowhere else to move, its chip is the folder's name rather than a menu of one row", async () => {
    await mountStrip({ plainFolder: true, onlyPrimary: true, spaces: [space("s1", "p1", "Versed")] });
    await waitFor(() => expect(screen.queryByRole("button", { name: "Workspace" })).toBeNull());
    expect(document.querySelector(".composer-understrip .ghost-chip[data-static][title^='Workspace']")).toHaveTextContent("Versed");
  });

  /* Git answers after the first paint. THE MUTANTS: read "not asked yet" as a repository (the chip drew
     a caret, then lost it a moment later, or kept it in a capture taken before git answered), or show
     the caret-less label while waiting (a repository's chip then grows one). Every shape the chip
     takes on screen is recorded, so a caret that came and went fails here. */
  const watchChip = () => {
    const seen: string[] = [];
    const look = () => {
      const chip = document.querySelector<HTMLElement>(".composer-understrip [aria-label='Workspace'], .composer-understrip .ghost-chip[title^='Workspace']");
      const shape = !chip ? "absent" : chip.hasAttribute("data-pending") ? "held" : chip.querySelector(".chip-caret") ? "caret" : "label";
      if (seen.at(-1) !== shape) seen.push(shape);
    };
    look();
    const mo = new MutationObserver(look);
    mo.observe(document.body, { subtree: true, childList: true, attributes: true });
    return { seen, stop: () => mo.disconnect() };
  };

  it("a plain folder's chip is held until git answers, then a label: never a caret it takes back", async () => {
    const watch = watchChip();
    const { api } = await mountStrip({ plainFolder: true, onlyPrimary: true, spaces: [space("s1", "p1", "Versed")], gitDelayMs: 50 });
    expect(api.calls).toContain("gitInfo:/tmp");
    await waitFor(() => expect(watch.seen.at(-1)).toBe("label"));
    watch.stop();
    expect(watch.seen.filter((x) => x !== "absent")).toEqual(["held", "label"]);
  });

  it("a repository's chip is held until git answers, then a caret: never a label that grows one", async () => {
    const watch = watchChip();
    await mountStrip({ onlyPrimary: true, spaces: [space("s1", "p1", "Versed")], gitDelayMs: 50 });
    await waitFor(() => expect(watch.seen.at(-1)).toBe("caret"));
    watch.stop();
    expect(watch.seen.filter((x) => x !== "absent")).toEqual(["held", "caret"]);
    fireEvent.click(screen.getByRole("button", { name: "Workspace" }));
    expect(within(screen.getByRole("menu", { name: "Workspace" })).getByRole("menuitem", { name: "New worktree…" })).toBeInTheDocument();
  });

  it("moves a session that has not started to another space of its profile, from the same chip (Plan 27)", async () => {
    // THE MUTANTS: leave the move off the chip, send the wrong space, offer the space it is already in,
    // or offer another profile's — which would take the session out of this window from a composer.
    const { api } = await mountStrip({ spaces: [space("s1", "p1", "Versed"), space("s2", "p1", "Homework"), space("s4", "p1", "Lectures"), space("s3", "p2", "Thesis")] });
    fireEvent.click(screen.getByRole("button", { name: "Workspace" }));
    const menu = screen.getByRole("menu", { name: "Workspace" });
    expect(within(menu).queryByRole("menuitem", { name: "Move to Versed" })).toBeNull();
    expect(within(menu).queryByRole("menuitem", { name: "Move to Thesis" })).toBeNull();
    expect(within(menu).getByRole("menuitem", { name: "Move to Homework" })).toBeInTheDocument();
    // The second of two, so a row that sent the first space's id whichever was picked would fail here.
    fireEvent.click(within(menu).getByRole("menuitem", { name: "Move to Lectures" }));
    await waitFor(() => expect(api.calls).toContain("moveSessionToSpace:se1=s4"));
  });

  it("after the first event a pick asks to MOVE the session rather than switching it (named mutant)", async () => {
    // THE MUTANT: a started session's pick still calls setSessionEnvironment, which the server refuses.
    const { api, store } = await mountStrip({ lastEventSeq: 3 });
    fireEvent.click(screen.getByRole("button", { name: "Workspace" }));
    fireEvent.click(within(screen.getByRole("menu", { name: "Workspace" })).getByRole("menuitemcheckbox", { name: "realm/fix-tests" }));
    expect(store.getState().sheet).toEqual({ kind: "move-session", sessionId: "se1", to: { kind: "environment", environmentId: "envB" } });
    expect(api.calls.some((c) => c.startsWith("setSessionEnvironment"))).toBe(false);
  });

  it("events known only to the transcript count as started too — the row's seq is not the only witness", async () => {
    const { api, store } = await mountStrip({ lastSeq: 2 });
    fireEvent.click(screen.getByRole("button", { name: "Workspace" }));
    fireEvent.click(within(screen.getByRole("menu", { name: "Workspace" })).getByRole("menuitemcheckbox", { name: "realm/fix-tests" }));
    expect(store.getState().sheet?.kind).toBe("move-session");
    expect(api.calls.some((c) => c.startsWith("setSessionEnvironment"))).toBe(false);
  });

  it("a started session with nowhere to move to keeps a label", async () => {
    const { api } = await mountStrip({ lastEventSeq: 3, plainFolder: true, onlyPrimary: true });
    await waitFor(() => expect(api.calls).toContain("gitInfo:/tmp"));
    await waitFor(() => expect(screen.queryByRole("button", { name: "Workspace" })).toBeNull());
    const strip = document.querySelector(".composer-understrip")!;
    expect(strip).toHaveTextContent("Versed"); // still names where the session runs
    const chip = within(strip as HTMLElement).getByTitle(/can only change before its first message/);
    expect(chip).toHaveAttribute("data-static");
    expect(chip.querySelector(".chip-caret")).toBeNull();
  });

  it("the strip lives INSIDE the dock, so the hero→docked transform moves it with the card", async () => {
    await mountStrip();
    expect(document.querySelector(".composer-dock .composer-understrip")).not.toBeNull();
  });

  it("keeps machine and workspace in place when the working pill appears above the editor", async () => {
    const { store } = await mountStrip();
    const strip = document.querySelector(".composer-understrip")!;
    act(() => store.getState().applySessionStatus("se1", "running"));
    expect(document.querySelector(".composer-understrip")).toBe(strip);
    expect(document.querySelector(".composer-overstrip .composer-status")).toHaveTextContent("Working");
    expect(strip).not.toHaveTextContent("Working");
    expect((await screen.findByRole("button", { name: "Computer: This Mac" })).closest(".composer-understrip")).toBe(strip);
    expect(screen.getByRole("button", { name: "Workspace" }).closest(".composer-understrip")).toBe(strip);
  });
});

/**
 * The "+" menu: Add (files, a folder, skills, a goal), Mode and Connectors, drawn in the app as one
 * sectioned list. The attach suite above already proves Files… reaches the same store action the bare
 * button used to call; these cover the rest.
 */
describe("the '+' menu (Plan 12 W1)", () => {
  async function mountPlus(over: Parameters<typeof fakeApi>[0] = {}, agentKind: "fake" | "claude" = "claude") {
    const api = fakeApi({ sessions: [session("se1", "s1", { status: "idle", agentKind })],
      skills: { s1: [skillRow("mac"), skillRow("web")] }, ...over });
    const store = createAppStore(api); await store.getState().boot();
    store.setState({ sessionStatus: { se1: "idle" }, transcripts: { se1: { lastSeq: 0, t: reduceAll([]) } } });
    const r = render(<StoreContext.Provider value={store}><SessionPane item={item("i9", "s1", { kind: "session", refId: "se1", title: "s" })} visible /></StoreContext.Provider>);
    // The library only loads for an agent skills can be injected into — the fake never fetches it.
    if (agentKind !== "fake") await waitFor(() => expect(api.calls).toContain("listSkills:s1"));
    return { api, store, ...r };
  }
  const openPlus = () => fireEvent.click(screen.getByRole("button", { name: "Add" }));

  it("Enter/Space open it too — it is a real button with menu semantics", async () => {
    await mountPlus();
    const btn = screen.getByRole("button", { name: "Add" });
    expect(btn).toHaveAttribute("aria-haspopup", "menu");
    expect(btn).toHaveAttribute("aria-expanded", "false");
    openPlus();
    expect(btn).toHaveAttribute("aria-expanded", "true");
    expect(screen.getByRole("menu", { name: "Add" })).toBeInTheDocument();
  });

  it("is three named sections — Add, Mode, Connectors — each row a name and a line saying what it does", async () => {
    await mountPlus();
    openPlus();
    const menu = screen.getByRole("menu", { name: "Add" });
    // Drawn in the app, not handed to the OS: an OS menu row has no second line to carry the detail.
    expect(menu).toHaveClass("plus-menu");
    expect(within(menu).getAllByRole("group").map((g) => g.getAttribute("aria-label"))).toEqual(["Add", "Mode", "Connectors"]);
    const names = (group: string) => [...within(menu).getByRole("group", { name: group }).querySelectorAll('[role^="menuitem"]')]
      .map((b) => b.querySelector(".menu-label")!.textContent);
    expect(names("Add")).toEqual(["Files…", "Folder…", "Select in Realm", "Skills", "Add sub-agent…"]);
    expect(names("Mode")).toEqual(["Build", "Plan", "Ask", "Goal"]);
    expect(names("Connectors")).toEqual(["Manage connections…"]);
    // The shortcut rides the name; the line is the row's DESCRIPTION, so a row is still found by
    // what it is called. THE mutant: the detail inside the label, which renames every row.
    const files = within(menu).getByRole("menuitem", { name: /^Files…/ });
    expect(files).toHaveAccessibleName(/^Files…\s*⌘U$/);
    expect(files).toHaveAccessibleDescription("Attach to this message");
    expect(within(menu).getByRole("menuitem", { name: "Folder…" })).toHaveAccessibleDescription("Attach to this message");
    // Select in Realm says the person's own chord for it, and is not an agent's to press (app_act
    // refuses anything inside `data-no-agent`): a pick is the person pointing.
    const select = within(menu).getByRole("menuitem", { name: /^Select in Realm/ });
    expect(select).toHaveAccessibleName(/^Select in Realm\s*⌘⇧C$/);
    expect(select).toHaveAccessibleDescription("Point at a part of the app");
    expect(select).toHaveAttribute("data-no-agent", "element picker");
    // Every row wears a glyph, in one slot, so the names stand on one edge.
    expect([...menu.querySelectorAll('[role^="menuitem"]')].every((b) => b.querySelector(".menu-icon > *"))).toBe(true);
    // No Plugins section: Realm has no plugin system, and parity is not a reason to invent one.
    expect(within(menu).queryByText(/plugin/i)).toBeNull();
  });

  it("the arrows walk every section as one list, and Escape hands focus back to the +", async () => {
    await mountPlus();
    const btn = screen.getByRole("button", { name: "Add" });
    btn.focus();
    openPlus();
    const menu = screen.getByRole("menu", { name: "Add" });
    expect(document.activeElement).toBe(within(menu).getByRole("menuitem", { name: /^Files…/ }));
    // From the last row of Add straight into Mode — the heads are not stops.
    for (let i = 0; i < 5; i++) fireEvent.keyDown(document.activeElement!, { key: "ArrowDown" });
    expect(document.activeElement).toBe(within(menu).getByRole("menuitemcheckbox", { name: "Build" }));
    fireEvent.keyDown(document.activeElement!, { key: "End" });
    expect(document.activeElement).toBe(within(menu).getByRole("menuitem", { name: "Manage connections…" }));
    // The pointer moves the same highlight the keys do, so there is only ever one lit row.
    fireEvent.pointerMove(within(menu).getByRole("menuitem", { name: "Folder…" }));
    expect(document.activeElement).toBe(within(menu).getByRole("menuitem", { name: "Folder…" }));
    // The popover hook arms its Escape listener a tick after mount.
    await act(async () => { await new Promise((r) => setTimeout(r, 1)); });
    fireEvent.keyDown(window, { key: "Escape" });
    await exited();
    expect(screen.queryByRole("menu", { name: "Add" })).toBeNull();
    expect(document.activeElement).toBe(btn);
  });

  it("Select in Realm puts the in-app picker up for THIS prompter, whichever session the window would pick", async () => {
    const { store } = await mountPlus();
    openPlus();
    fireEvent.click(within(screen.getByRole("menu", { name: "Add" })).getByRole("menuitem", { name: /^Select in Realm/ }));
    expect(store.getState().appPick).toEqual({ sessionId: "se1" });
  });

  /* The bug: Folder… linked the folder to the space as a project, which nothing in the prompter draws,
     so a chosen folder appeared nowhere. It is an attachment, the same chip a folder dragged in from
     Finder already becomes, and it reaches the agent as its path. THE mutant: the row going back to
     `pickAndLinkProject`. */
  const folder = (path: string) => ({ path, mime: DIRECTORY_MIME, name: path.split("/").pop()!, size: 0 });

  it("Folder… puts each chosen folder in the prompter as a chip, and sends it as a path", async () => {
    const { api } = await mountPlus({ pickFolders: [folder("/tmp/src"), folder("/Users/me/elsewhere")] });
    openPlus();
    const row = screen.getByRole("menuitem", { name: "Folder…" });
    expect(row).toHaveAccessibleDescription("Attach to this message");
    fireEvent.click(row);
    await waitFor(() => expect(document.querySelectorAll(".composer-attach-item > .attach-tile")).toHaveLength(2));
    expect(api.calls).toContain("pickFolders");
    expect(api.data.projects.s1 ?? []).toEqual([]);
    // A folder's chip wears the folder glyph and is named and removable like any other.
    const tile = document.querySelector(".attach-tile")!;
    expect(tile.querySelector(".attach-face .file-mark")).not.toBeNull();
    // Its tip says what it is, not the "0 B" a folder's stat size would read as.
    expect(tile.querySelector(".attach-open")!.getAttribute("title")).toBe("src — Folder · Claude gets the folder path in your message and opens it itself.");
    fireEvent.click(screen.getByRole("button", { name: "Remove elsewhere" }));
    await waitFor(() => expect(document.querySelectorAll(".composer-attach-item > .attach-tile")).toHaveLength(1));
    const box = screen.getByRole("textbox", { name: /message/i });
    fireEvent.change(box, { target: { value: "look here" } });
    fireEvent.keyDown(box, { key: "Enter", metaKey: true });
    await waitFor(() => expect(api.sent).toHaveLength(1));
    expect(api.sent[0]!.attachments).toEqual([{ path: "/tmp/src", mime: DIRECTORY_MIME }]);
  });

  it("Folder… adds to the files already in the row rather than replacing them", async () => {
    const { api } = await mountPlus({
      pickFiles: [{ path: "/x/notes.md", mime: "text/markdown", name: "notes.md", size: 10 }],
      pickFolders: [folder("/tmp/src")],
    });
    openPlus();
    fireEvent.click(screen.getByRole("menuitem", { name: /^Files…/ }));
    await waitFor(() => expect(document.querySelectorAll(".composer-attach-item > .attach-tile")).toHaveLength(1));
    await waitFor(() => expect(screen.queryByRole("menu", { name: "Add" })).toBeNull());
    openPlus();
    fireEvent.click(screen.getByRole("menuitem", { name: "Folder…" }));
    await waitFor(() => expect(document.querySelectorAll(".composer-attach-item > .attach-tile")).toHaveLength(2));
    const box = screen.getByRole("textbox", { name: /message/i });
    fireEvent.change(box, { target: { value: "both" } });
    fireEvent.keyDown(box, { key: "Enter", metaKey: true });
    await waitFor(() => expect(api.sent).toHaveLength(1));
    expect(api.sent[0]!.attachments).toEqual([{ path: "/x/notes.md", mime: "text/markdown" }, { path: "/tmp/src", mime: DIRECTORY_MIME }]);
  });

  it("Skills opens the picker, which lists skills this space has NOT enabled — the whole point of it", async () => {
    // The old behaviour primed the @-mention popover, which can only ever offer what is already ON.
    // A machine with a hundred installed skills and two enabled would show two; the named mutant is
    // reverting to a source that filters by `enabled`.
    await mountPlus({ skills: { s1: [skillRow("mac"), externalSkillRow("agents.apple-design")] } });
    openPlus();
    fireEvent.click(screen.getByRole("menuitem", { name: "Skills" }));
    const picker = await screen.findByRole("dialog", { name: "Skills" });
    expect(within(picker).getAllByRole("option").map((o) => o.textContent)).toEqual([
      expect.stringContaining("mac"), expect.stringContaining("agents.apple-design"),
    ]);
    // Grouped by where each came from, so "why is this here" is answered on the row.
    expect(within(picker).getByText("Realm library")).toBeInTheDocument();
    expect(within(picker).getByText("~/.agents/skills")).toBeInTheDocument();
  });

  it("the picker's search filters across id, name and description", async () => {
    await mountPlus({ skills: { s1: [skillRow("mac"), externalSkillRow("agents.apple-design")] } });
    openPlus();
    fireEvent.click(screen.getByRole("menuitem", { name: "Skills" }));
    const picker = await screen.findByRole("dialog", { name: "Skills" });
    fireEvent.change(within(picker).getByRole("combobox", { name: "Search skills" }), { target: { value: "apple" } });
    expect(within(picker).getAllByRole("option").map((o) => o.textContent)).toEqual([expect.stringContaining("agents.apple-design")]);
  });

  it("the picker's list dissolves into the search field and the footer instead of being cut by them", async () => {
    /* 15-skills-popover-cutoff.png: the last row sliced in half by "Manage skills & folders…". The
       dissolve is a mask on the LIST, so the field above and the footer below never go soft. THE
       mutant: drop the hook, and the list is a plain box with a hard edge at both ends again. */
    await mountPlus({ skills: { s1: Array.from({ length: 14 }, (_, i) => skillRow(`skill-${String(i).padStart(2, "0")}`)) } });
    const scrolled: string[] = [];
    Element.prototype.scrollIntoView = function (this: Element) { scrolled.push(this.textContent ?? ""); };
    try {
      openPlus();
      fireEvent.click(screen.getByRole("menuitem", { name: "Skills" }));
      const picker = await screen.findByRole("dialog", { name: "Skills" });
      const list = picker.querySelector<HTMLElement>(".skill-picker-list")!;
      act(() => {
        Object.defineProperty(list, "scrollHeight", { configurable: true, value: 700 });
        Object.defineProperty(list, "clientHeight", { configurable: true, value: 300 });
        list.dispatchEvent(new Event("scroll"));
      });
      expect(list.dataset.dissolve).toBe("end");
      expect(picker.hasAttribute("data-dissolve")).toBe(false);
      expect(picker.querySelector(".skill-picker-search")!.hasAttribute("data-dissolve")).toBe(false);
      // Arrowing past the fold brings the highlight along — clear of the band, by the list's own
      // scroll-padding — where a pointer passing over a row leaves the list where it is.
      fireEvent.keyDown(within(picker).getByRole("combobox", { name: "Search skills" }), { key: "ArrowDown" });
      expect(scrolled.at(-1)).toContain("skill-01");
      const before = scrolled.length;
      fireEvent.mouseEnter(within(picker).getByRole("option", { name: /skill-09/ }));
      expect(scrolled.length).toBe(before);
    } finally { delete (Element.prototype as { scrollIntoView?: unknown }).scrollIntoView; }
  });

  it("picking a skill that is OFF turns it on for the space, then mentions it — a mention of a disabled skill resolves to nothing", async () => {
    const { api, store } = await mountPlus({ skills: { s1: [externalSkillRow("agents.apple-design")] } });
    openPlus();
    fireEvent.click(screen.getByRole("menuitem", { name: "Skills" }));
    const picker = await screen.findByRole("dialog", { name: "Skills" });
    fireEvent.click(within(picker).getByRole("option", { name: /apple-design/ }));
    await waitFor(() => expect(api.calls).toContain("setSkillEnabled:s1:agents.apple-design=true"));
    expect(store.getState().drafts.se1).toBe("@agents.apple-design ");
  });

  it("the mention it inserts leads with a space on a word — @ glued to text is an email, not a mention", async () => {
    const { store } = await mountPlus();
    const box = screen.getByRole("textbox", { name: /message/i });
    fireEvent.change(box, { target: { value: "use" } });
    openPlus();
    fireEvent.click(screen.getByRole("menuitem", { name: "Skills" }));
    const picker = await screen.findByRole("dialog", { name: "Skills" });
    fireEvent.click(within(picker).getByRole("option", { name: /mac/ }));
    expect(store.getState().drafts.se1).toBe("use @mac ");
  });

  it("hides Skills for an agent Realm cannot inject skills into — no affordance that silently does nothing", async () => {
    await mountPlus({}, "fake");
    openPlus();
    const menu = screen.getByRole("menu", { name: "Add" });
    expect(within(menu).queryByRole("menuitem", { name: "Skills" })).toBeNull();
    expect(within(menu).getByRole("menuitem", { name: /^Files…/ })).toBeInTheDocument(); // the rest stays
  });
});

/**
 * The "+" menu's Connectors section (Plan 12 W1): the space's ENABLED MCP servers with a health dot
 * from the hub's LAST KNOWN status — pushed via mcp.serverStatus, cached in the store. Named mutant:
 * a dot showing a fixed status. Honesty rule: opening the menu reads rows, it never probes a server.
 */
describe("the '+' menu — Connectors (Plan 12 W1)", () => {
  async function mountConn(servers: Parameters<typeof mcpServer>[1][] = []) {
    const api = fakeApi({ sessions: [session("se1", "s1", { status: "idle", agentKind: "claude" })],
      mcpServers: servers.map((extra, i) => mcpServer(`m${i + 1}`, extra)) });
    const store = createAppStore(api); await store.getState().boot();
    store.setState({ sessionStatus: { se1: "idle" }, transcripts: { se1: { lastSeq: 0, t: reduceAll([]) } } });
    const r = render(<StoreContext.Provider value={store}><SessionPane item={item("i9", "s1", { kind: "session", refId: "se1", title: "s" })} visible /></StoreContext.Provider>);
    return { api, store, ...r };
  }
  /** The section, in the menu the "+" opens — it is a part of that menu now, not a view swapped in. */
  const openConnectors = async () => {
    fireEvent.click(screen.getByRole("button", { name: "Add" }));
    return within(await screen.findByRole("menu", { name: "Add" })).getByRole("group", { name: "Connectors" });
  };

  it("opening the + menu refreshes the cache with a ROW read — no probe, no test, ever", async () => {
    const { api } = await mountConn([{ name: "linear", enabled: true }]);
    fireEvent.click(screen.getByRole("button", { name: "Add" }));
    await waitFor(() => expect(api.calls).toContain("listMcpServers:s1"));
    expect(api.calls.some((c) => c.startsWith("testMcpServer"))).toBe(false); // the named honesty rule
  });

  it("lists only ENABLED servers, dot + honest note per the hub's pushed status", async () => {
    await mountConn([
      { name: "linear", enabled: true, status: "connected" },
      { name: "posthog", enabled: true, status: "idle" },
      { name: "broken", enabled: true, status: "circuit_open" },
      { name: "disabled-one", enabled: false, status: "connected" },
    ]);
    const menu = await openConnectors();
    await waitFor(() => expect(within(menu).queryByText("linear")).not.toBeNull());
    expect(within(menu).queryByText("disabled-one")).toBeNull(); // not enabled here → not offered
    const row = (name: string) => within(menu).getByText(name).closest("[role=menuitem]") as HTMLElement;
    expect(row("linear").querySelector(".connector-dot")).toHaveAttribute("data-tone", "ok");
    // idle = the hub has never connected: say "not checked", never a green dot nobody earned.
    expect(row("posthog").querySelector(".connector-dot")).toHaveAttribute("data-tone", "muted");
    expect(row("posthog")).toHaveTextContent("not checked");
    expect(row("broken").querySelector(".connector-dot")).toHaveAttribute("data-tone", "warning");
    expect(row("broken")).toHaveTextContent("unavailable");
  });

  it("a live mcp.serverStatus push turns the dot while the menu is open — never a fixed status", async () => {
    const { store } = await mountConn([{ name: "linear", enabled: true, status: "idle" }]);
    const menu = await openConnectors();
    await waitFor(() => expect(within(menu).queryByText("linear")).not.toBeNull());
    const dot = () => (within(screen.getByRole("group", { name: "Connectors" })).getByText("linear").closest("[role=menuitem]") as HTMLElement).querySelector(".connector-dot");
    expect(dot()).toHaveAttribute("data-tone", "muted");
    act(() => store.getState().applyMcpServerStatus({ id: "m1", status: "connected", oauthStatus: "unconfigured" }));
    expect(dot()).toHaveAttribute("data-tone", "ok");
    act(() => store.getState().applyMcpServerStatus({ id: "m1", status: "error", oauthStatus: "unconfigured" }));
    expect(dot()).toHaveAttribute("data-tone", "warning");
  });

  it("an empty space says so, and Manage connections… opens the space settings' Connections tab", async () => {
    const { store } = await mountConn([]);
    const menu = await openConnectors();
    await waitFor(() => expect(within(menu).getByRole("menuitem", { name: "Manage connections…" })).toHaveAccessibleDescription("None enabled in this space"));
    fireEvent.click(within(menu).getByRole("menuitem", { name: "Manage connections…" }));
    await waitFor(() => expect(store.getState().pageOverlay?.kind).toBe("space-page"));
    expect(store.getState().spacePageTab.s1).toBe("connections");
  });

  it("a server's row leads to the space's Connections page, where acting on it lives", async () => {
    const { store } = await mountConn([{ name: "linear", enabled: true, status: "connected" }]);
    const menu = await openConnectors();
    await waitFor(() => expect(within(menu).queryByText("linear")).not.toBeNull());
    const row = within(menu).getByText("linear").closest("[role=menuitem]") as HTMLElement;
    expect(row).toHaveAccessibleDescription("connected");
    fireEvent.click(row);
    await waitFor(() => expect(store.getState().pageOverlay?.kind).toBe("space-page"));
    expect(store.getState().spacePageTab.s1).toBe("connections");
  });
});

/**
 * While the sign-in card holds the prompter's place, an auth error above it does not offer the login
 * command as well: the card is how this session signs in, and the pane shows one way.
 */
describe("an auth error under the sign-in card", () => {
  beforeEach(() => { vi.stubGlobal("ResizeObserver", class { observe() {} disconnect() {} unobserve() {} }); });
  afterEach(() => { setTerminalHubForTests(null); vi.unstubAllGlobals(); });

  const authError = sessionEvent("error", {
    message: "Claude isn’t signed in. Sign in from Settings › Engines › Claude, or run `claude auth login` in a terminal.",
    failure: "auth", fix: { title: "Claude isn’t signed in", hint: "…", command: "claude auth login" },
  });
  async function mountWith(loggedIn: boolean) {
    setTerminalHubForTests(fakeHub());
    const sessionItem = item("i9", "s1", { kind: "session", refId: "se1", title: "Claude session" });
    const api = fakeApi({ sessions: [session("se1", "s1", { status: "idle", agentKind: "claude" })],
      agentProbe: [{ kind: "claude", available: true, version: "2.0.1", loggedIn, reason: null }] });
    const store = createAppStore(api); await store.getState().boot();
    store.setState({ sessionStatus: { se1: "idle" }, transcripts: { se1: { lastSeq: 1, t: reduceAll([authError]) } } });
    render(<StoreContext.Provider value={store}><SessionPane item={sessionItem} visible /></StoreContext.Provider>);
    await waitFor(() => expect(screen.getByRole("alert")).toBeInTheDocument());
  }

  it("hides the error's command while the card is up, and keeps the sentence", async () => {
    await mountWith(false);
    await waitFor(() => expect(document.querySelector(".install-card")).not.toBeNull());
    expect(screen.getByRole("alert")).toHaveTextContent("Claude isn’t signed in.");
    expect(within(screen.getByRole("alert")).queryByLabelText("Copy command")).toBeNull();
  });

  it("offers it again once the card is gone", async () => {
    await mountWith(true);
    expect(document.querySelector(".install-card")).toBeNull();
    expect(within(screen.getByRole("alert")).getByLabelText("Copy command")).toBeInTheDocument();
  });
});
