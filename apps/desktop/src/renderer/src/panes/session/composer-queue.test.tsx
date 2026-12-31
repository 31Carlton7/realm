import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { render, screen, fireEvent, waitFor, act } from "@testing-library/react";
import type { AgentKind, MidTurnMode, PlanLimits, QueuedPrompt, Session } from "@realm/contracts";
import { StoreContext, createAppStore } from "../../state/store";
import { fakeApi, item, session } from "../../state/store.test-fakes";
import { resetThumbnailCache } from "../../components/use-thumbnail";
import { fromOthers, queueWhen } from "./ComposerQueue";
import { SessionPane } from "./SessionPane";
import { reduceAll } from "./transcript-model";
import { BOXES, typeAt } from "./prompter-box.test-helpers";

/**
 * The queue, on screen. The server decides WHETHER a message queues (`apps/server` queue suite); this
 * proves the prompter shows what is waiting, that each row's send-now and remove reach the right
 * session and message, and — the thing that would quietly rot — that the row names what steering
 * costs on the agent the session is actually running.
 */
const prompt = (id: string, text: string, extra: Partial<QueuedPrompt> = {}): QueuedPrompt =>
  ({ id, text, attachments: [], ts: 1, held: false, ...extra });

/** Which box the prompter draws, set per run of the suites below (Format as you type). */
let rich = false;

async function mount(queued: QueuedPrompt[], agentKind: AgentKind = "fake", midTurnMode: MidTurnMode = "queue", over: Partial<Session> = {}) {
  const it0 = item("i9", "s1", { kind: "session", refId: "se1", title: "s" });
  const api = fakeApi({
    sessions: [session("se1", "s1", { status: "running", agentKind, ...over })],
    items: { s1: [it0] },
  });
  // Seeded on the FAKE, not in the store: the pane reads the queue once when it mounts, so store
  // state set here would be overwritten by that read a tick later.
  api.queuedPrompts.push(...queued);
  const store = createAppStore(api);
  await store.getState().boot();
  store.setState({
    sessionStatus: { se1: "running" },
    transcripts: { se1: { lastSeq: 0, t: reduceAll([]) } },
    midTurnMode,
    formatAsYouType: rich,
  });
  render(
    <StoreContext.Provider value={store}>
      <SessionPane item={it0} visible />
    </StoreContext.Provider>,
  );
  await act(async () => { await new Promise((res) => setTimeout(res, 1)); });
  return { api, store };
}

/* jsdom lays nothing out, so a queued message's row of squares is given room for three 64px squares
   and its "+N": 300px. */
function layOutQueueRow() {
  vi.stubGlobal("ResizeObserver", class { observe() {} unobserve() {} disconnect() {} });
  vi.spyOn(HTMLElement.prototype, "clientWidth", "get").mockImplementation(function (this: HTMLElement) {
    return this.classList.contains("queue-files") ? 300 : 0;
  });
  vi.spyOn(Element.prototype, "getBoundingClientRect").mockImplementation(function (this: Element) {
    const width = this.parentElement?.classList.contains("queue-files") ? 64 : 0;
    return { width, height: width, left: 0, top: 0, right: width, bottom: width, x: 0, y: 0, toJSON: () => ({}) } as DOMRect;
  });
}
afterEach(() => { vi.restoreAllMocks(); vi.unstubAllGlobals(); });

/* A row that just left stays a moment to fold away, inert; it is not one of the queue's rows. */
const rows = () => Array.from(document.querySelectorAll(".composer-queue-item:not([data-leaving])"));
const list = () => document.querySelector(".composer-queue");

describe.each(BOXES)("in $name", (b) => {
beforeEach(() => { rich = b.rich; });
afterEach(() => { rich = false; });

describe("the prompter's queue", () => {
  it("draws nothing at all when nothing is waiting", async () => {
    await mount([]);
    expect(list()).toBeNull();
  });

  it("lists what is waiting, oldest first, each named by its place for a reader who cannot see the order", async () => {
    await mount([prompt("q1", "first"), prompt("q2", "second")]);
    // In the stack over the prompter, as its Queued list.
    const editor = screen.getByRole("textbox", { name: "Message" }).closest(".composer");
    expect(editor?.previousElementSibling?.classList.contains("prompter-stack")).toBe(true);
    expect(editor?.previousElementSibling?.contains(list())).toBe(true);
    expect(rows().map((r) => r.querySelector(".queue-text")?.textContent)).toEqual(["first", "second"]);
    expect(screen.getByRole("button", { name: "Queued message 2 of 2: second" })).toBeTruthy();
  });

  it("sends one now by id, leaving the others alone", async () => {
    const { api } = await mount([prompt("q1", "first"), prompt("q2", "second")]);
    fireEvent.click(rows()[1]!.querySelector(".queue-send")!);
    await waitFor(() => expect(api.calls).toContain("releaseQueued:se1:q2"));
    expect(api.calls.filter((c) => c.startsWith("releaseQueued"))).toEqual(["releaseQueued:se1:q2"]);
  });

  it("removes one by id", async () => {
    const { api } = await mount([prompt("q1", "first"), prompt("q2", "second")]);
    fireEvent.click(rows()[0]!.querySelector(".queue-drop")!);
    await waitFor(() => expect(api.calls).toContain("dequeue:se1:q1"));
  });

  /* The one thing that differs per agent, and the reason `steerNote` exists rather than one sentence:
   * on an interrupt kind the send-now ends the running turn, and a tooltip that did not say so would
   * be selling a free action. `fake` is an interrupt kind (AGENT_MIDTURN_DELIVERY). */
  it("names the interrupt on an agent whose turn steering would stop", async () => {
    await mount([prompt("q1", "first")]);
    expect(rows()[0]!.querySelector(".queue-send")?.getAttribute("title")).toContain("stops the running turn");
  });

  it("promises no interruption on Codex, which takes the message mid-turn", async () => {
    await mount([prompt("q1", "first")], "codex");
    const title = rows()[0]!.querySelector(".queue-send")?.getAttribute("title") ?? "";
    expect(title).toContain("Nothing is interrupted");
    expect(title).not.toContain("stops the running turn");
  });

  it("shows a queued message's files inside its row as the prompter's squares, rather than a count", async () => {
    // THE MUTANT: the queue back on another shape than the prompter's square.
    await mount([prompt("q1", "look", { attachments: [{ path: "/tmp/a.png", mime: "image/png" }, { path: "/tmp/notes.pdf", mime: "application/pdf" }, { path: "/tmp/main.ts", mime: "text/plain" }] })]);
    const files = Array.from(rows()[0]!.querySelectorAll(".queue-main > .queue-files > .queue-file"));
    expect(files.map((f) => f.querySelector(".attach-tile")?.getAttribute("data-path"))).toEqual(["/tmp/a.png", "/tmp/notes.pdf", "/tmp/main.ts"]);
    // A file with no picture says which it is: its mark and its name, in the square.
    expect(files[2]!.querySelector(".attach-name")?.textContent).toBe("main.ts");
    // Between the words and the actions line, so the files read as part of the message.
    const main = rows()[0]!.querySelector(".queue-main")!;
    expect(Array.from(main.children).map((c) => c.className)).toEqual(["queue-text", "queue-files", "queue-foot"]);
    expect(screen.getByRole("button", { name: "Open a.png" })).toBeTruthy();
    // They go as they are: nothing in the row removes one.
    expect(rows()[0]!.querySelector(".attach-remove")).toBeNull();
  });

  it("ends a queued message's row of squares in \"+N\", which opens the rest in place", async () => {
    // THE MUTANT: the queue's row drawing every square at once, however many there are.
    const attachments = Array.from({ length: 6 }, (_, i) => ({ path: `/tmp/f${i}.ts`, mime: "text/plain" }));
    layOutQueueRow();
    await mount([prompt("q1", "look", { attachments })]);
    const row = rows()[0]!.querySelector(".queue-files")!;
    const behind = () => row.querySelectorAll(".queue-file[data-overflow]").length;
    expect(behind()).toBe(3);
    const more = screen.getByRole("button", { name: "Show 3 more attachments" });
    expect(more.textContent).toBe("+3");
    fireEvent.click(more);
    expect(behind()).toBe(0);
    expect(row.hasAttribute("data-expanded")).toBe(true);
    expect(screen.getByRole("button", { name: "Show fewer attachments" }).textContent).toBe("Show less");
  });

  it("asks for no picture of a queued file behind \"+N\" until the row opens", async () => {
    // THE MUTANT: every square asking for its thumbnail, the ones behind "+N" included.
    resetThumbnailCache();
    const thumbnail = vi.fn(async (_path: string) => null);
    vi.stubGlobal("realm", { attachmentThumbnail: thumbnail });
    const attachments = Array.from({ length: 6 }, (_, i) => ({ path: `/tmp/shot-${i}.png`, mime: "image/png" }));
    layOutQueueRow();
    await mount([prompt("q1", "look", { attachments })]);
    await screen.findByRole("button", { name: "Show 3 more attachments" });
    await waitFor(() => expect(thumbnail.mock.calls.map((c) => c[0]).sort()).toEqual(["/tmp/shot-0.png", "/tmp/shot-1.png", "/tmp/shot-2.png"]));
    fireEvent.click(screen.getByRole("button", { name: "Show 3 more attachments" }));
    await waitFor(() => expect(thumbnail).toHaveBeenCalledTimes(6));
  });

  it("says so rather than showing an empty row for an attachment-only message", async () => {
    await mount([prompt("q1", "", { attachments: [{ path: "/tmp/a.png", mime: "image/png" }] })]);
    expect(rows()[0]!.querySelector(".queue-text")?.textContent).toBe("Attachments only");
  });

  it("names the message it would remove, for a reader who cannot see the row", async () => {
    await mount([prompt("q1", "also fix the test")]);
    expect(screen.getByLabelText("Remove queued message: also fix the test")).toBeTruthy();
  });

  /* An empty queue holds no key at all rather than an empty array — the prompter asks "is anything
   * waiting", and one shape for "no" is fewer than two. */
  it("drops the session's key when its queue empties", async () => {
    const { store } = await mount([prompt("q1", "first")]);
    await waitFor(() => expect(store.getState().sessionQueues.se1).toHaveLength(1));
    act(() => { store.getState().applySessionQueue("se1", []); });
    expect("se1" in store.getState().sessionQueues).toBe(false);
  });
});

/**
 * The corner button is Stop while a turn runs, so a message typed into the box has no button of its
 * own — the keyboard is its only route, and this tooltip is the only place that is said. It also has
 * to say WHICH of the two things the send does, because that is a setting: a tooltip naming the
 * wrong one would be worse than the silence it replaced.
 */
describe("what the Stop button says a typed message will do", () => {
  const stop = () => screen.getByRole("button", { name: "Stop" });
  const type = (value: string) => typeAt(value);

  it("says nothing extra with an empty box — there is no message to explain", async () => {
    await mount([]);
    expect(stop().getAttribute("title")).toBe("Stop (interrupt)");
  });

  it("names the queue once there is something to queue", async () => {
    await mount([]);
    type("also fix the test");
    expect(stop().getAttribute("title")).toContain("⌘↵ queues your message for when this turn ends");
  });

  it("names the send, and its cost, when the setting says send now", async () => {
    await mount([], "fake", "steer");
    type("actually do this instead");
    const title = stop().getAttribute("title") ?? "";
    expect(title).toContain("⌘↵ sends your message instead");
    expect(title).toContain("which also stops this turn");
  });

  it("promises no interruption on Codex, which has a mid-turn route", async () => {
    await mount([], "codex", "steer");
    type("actually do this instead");
    const title = stop().getAttribute("title") ?? "";
    expect(title).toContain("into the turn Codex is running");
    expect(title).not.toContain("stops this turn");
  });
});

/**
 * The provider's limit warning, in the prompter.
 *
 * The whole design rests on one property: the row appears because the PROVIDER said so, not because
 * a percentage crossed a line Realm picked. So the tests drive `alert` directly and check that a high
 * utilization with no alert stays silent — that is the mutant worth catching, because a threshold
 * quietly reintroduced here would look right on every screenshot.
 */
describe("the prompter's limit warning", () => {
  const limits = (over: Partial<PlanLimits> = {}): PlanLimits => ({
    agentKind: "fake", subscriptionType: "max", organization: null, windows: [], alert: "none",
    alertWindow: null, unavailable: null, detail: null, ts: 1, ...over,
  });
  const w = (id: string, label: string, utilization: number | null, resetsAt: number | null = null) =>
    ({ id, label, utilization, resetsAt });
  const warning = () => document.querySelector(".composer-limit");

  async function withLimits(row: PlanLimits) {
    const it0 = item("i9", "s1", { kind: "session", refId: "se1", title: "s" });
    const api = fakeApi({ sessions: [session("se1", "s1", { status: "idle", agentKind: "fake" })], items: { s1: [it0] } });
    const store = createAppStore(api);
    await store.getState().boot();
    store.setState({ sessionStatus: { se1: "idle" }, transcripts: { se1: { lastSeq: 0, t: reduceAll([]) } }, planLimits: [row] });
    render(<StoreContext.Provider value={store}><SessionPane item={it0} visible /></StoreContext.Provider>);
    await act(async () => { await new Promise((res) => setTimeout(res, 1)); });
    return { store };
  }

  it("stays silent when the provider is not warning, however full the window is", async () => {
    await withLimits(limits({ alert: "none", windows: [w("seven_day", "Weekly", 97)] }));
    expect(warning()).toBeNull();
  });

  it("names the window and its level when the provider warns", async () => {
    await withLimits(limits({ alert: "approaching", alertWindow: "seven_day", windows: [w("seven_day", "Weekly", 92)] }));
    expect(warning()?.textContent).toContain("Weekly limit at 92%");
  });

  it("says the limit is reached rather than quoting a percentage once it is", async () => {
    await withLimits(limits({ alert: "exceeded", alertWindow: "five_hour", windows: [w("five_hour", "5-hour", 100)] }));
    expect(warning()?.textContent).toContain("5-hour limit reached");
    expect(warning()?.getAttribute("data-alert")).toBe("exceeded");
  });

  it("adds when the window resets, which is the actionable half", async () => {
    const soon = Date.now() + 3 * 60 * 60 * 1000;
    await withLimits(limits({ alert: "approaching", alertWindow: "five_hour", windows: [w("five_hour", "5-hour", 90, soon)] }));
    expect(warning()?.textContent).toMatch(/Resets /);
  });

  /* A provider may warn without naming which window. The account is still near a limit, and the
   * fullest window it did report is the best available answer. */
  it("falls back to the fullest window when the warning names none", async () => {
    await withLimits(limits({ alert: "approaching", alertWindow: null, windows: [w("five_hour", "5-hour", 20), w("seven_day", "Weekly", 88)] }));
    expect(warning()?.textContent).toContain("Weekly limit at 88%");
  });

  it("still warns when it has no window to name at all", async () => {
    await withLimits(limits({ alert: "exceeded", alertWindow: null, windows: [] }));
    expect(warning()?.textContent).toContain("Plan limit reached");
  });

  /* The last reading is kept across launches, so a warning can outlive its window: "5-hour limit
   * reached" the morning after, on a window that reset at midnight, would hold back a message that
   * would go through. */
  it("drops a warning whose window has reset since the reading", async () => {
    const past = Date.now() - 60 * 60 * 1000;
    await withLimits(limits({ alert: "exceeded", alertWindow: "five_hour", windows: [w("five_hour", "5-hour", 100, past)] }));
    expect(warning()).toBeNull();
  });

  /* A Claude warning means nothing in a Cursor pane: the row is picked by the session's own kind. */
  it("ignores a warning belonging to another provider", async () => {
    await withLimits(limits({ agentKind: "claude", alert: "exceeded", alertWindow: "seven_day", windows: [w("seven_day", "Weekly", 100)] }));
    expect(warning()).toBeNull();
  });
});

describe("editing a queued message", () => {
  const field = () => document.querySelector<HTMLTextAreaElement>(".composer-queue-item .queue-edit");
  const edit = async (row: number) => {
    fireEvent.click(rows()[row]!.querySelector(".queue-edit-btn")!);
    await waitFor(() => expect(field()).not.toBeNull());
  };

  it("opens a field holding the text, and holds the message on the server", async () => {
    // THE MUTANT: an editor that opens without the hold — the turn settles mid-edit and the old text goes.
    const { api } = await mount([prompt("q1", "first"), prompt("q2", "second")]);
    await edit(1);
    expect(api.calls).toContain("holdQueued:se1:q2=true");
    expect(field()!.value).toBe("second");
    expect(rows()[1]!.querySelector(".queue-held")?.textContent).toContain("Held while you edit");
    expect(rows()[1]!.querySelector(".queue-held")?.textContent).toContain("↵ saves · esc cancels");
  });

  it("saves with Enter, in place", async () => {
    const { api } = await mount([prompt("q1", "first")]);
    await edit(0);
    fireEvent.change(field()!, { target: { value: "first, edited" } });
    fireEvent.keyDown(field()!, { key: "Enter" });
    await waitFor(() => expect(api.calls).toContain("editQueued:se1:q1=first, edited"));
    expect(field()).toBeNull();
    // One close, not a save and then a second one from the blur that follows.
    expect(api.calls.filter((c) => c.startsWith("editQueued") || c.startsWith("holdQueued:se1:q1=false"))).toHaveLength(1);
  });

  it("keeps Shift+Enter a newline, and under ⌘↩ sending keeps plain Enter one too", async () => {
    const { api, store } = await mount([prompt("q1", "first")]);
    act(() => store.setState({ submitKey: "cmdEnter" }));
    await edit(0);
    fireEvent.keyDown(field()!, { key: "Enter", shiftKey: true });
    fireEvent.keyDown(field()!, { key: "Enter" });
    expect(field()).not.toBeNull();
    fireEvent.change(field()!, { target: { value: "first\nmore" } });
    fireEvent.keyDown(field()!, { key: "Enter", metaKey: true });
    await waitFor(() => expect(api.calls).toContain("editQueued:se1:q1=first\nmore"));
  });

  it("lets go with Esc, sending nothing and keeping the row as it was", async () => {
    // THE MUTANT: Esc closing the field but leaving the hold — the queue stuck until the hold expires.
    const { api } = await mount([prompt("q1", "first")]);
    await edit(0);
    fireEvent.change(field()!, { target: { value: "never mind" } });
    fireEvent.keyDown(field()!, { key: "Escape" });
    await waitFor(() => expect(api.calls).toContain("holdQueued:se1:q1=false"));
    expect(api.calls.some((c) => c.startsWith("editQueued"))).toBe(false);
    expect(rows()[0]!.querySelector(".queue-text")?.textContent).toBe("first");
  });

  it("turns Send now off while the message is held, here or in another window", async () => {
    // THE MUTANT: Send now left live on a held row — the half-typed edit's old text sent on a click.
    await mount([prompt("q1", "first"), prompt("q2", "second", { held: true })]);
    expect(rows()[1]!.querySelector<HTMLButtonElement>(".queue-send")!.disabled).toBe(true);
    expect(rows()[1]!.querySelector<HTMLButtonElement>(".queue-edit-btn")!.disabled).toBe(true);
    expect(rows()[1]!.querySelector(".queue-held")?.textContent).toBe("Being edited in another window");
    expect(rows()[0]!.querySelector<HTMLButtonElement>(".queue-send")!.disabled).toBe(false);
    await edit(0);
    expect(rows()[0]!.querySelector<HTMLButtonElement>(".queue-send")!.disabled).toBe(true);
  });

  it("Send now keeps its name when a narrow pane draws it as the send arrow", async () => {
    // The words hide in a narrow pane (styles.css); the arrow beside them is what stays, and the
    // button is still "Send now" to a screen reader.
    await mount([prompt("q1", "first")]);
    const send = rows()[0]!.querySelector<HTMLButtonElement>(".queue-send")!;
    expect(send).toHaveAccessibleName("Send now");
    expect(send.querySelector(".queue-send-glyph")).not.toBeNull();
    expect(send.querySelector(".queue-send-label")).toHaveTextContent("Send now");
  });

  it("does not open a field on a message that already went out", async () => {
    const { api } = await mount([prompt("q1", "first")]);
    api.queuedPrompts.length = 0; // drained on the server, not yet broadcast
    fireEvent.click(rows()[0]!.querySelector(".queue-edit-btn")!);
    await waitFor(() => expect(api.calls).toContain("holdQueued:se1:q1=true"));
    expect(field()).toBeNull();
  });

  it("puts an edit the drain beat into the draft, with a toast", async () => {
    // THE MUTANT: a save answered `edited: false` and dropped — the user's correction gone.
    const { api, store } = await mount([prompt("q1", "first")]);
    act(() => store.getState().setDraft("se1", "half a thought"));
    await edit(0);
    fireEvent.change(field()!, { target: { value: "first, fixed" } });
    api.queuedPrompts.length = 0;
    fireEvent.keyDown(field()!, { key: "Enter" });
    await waitFor(() => expect(store.getState().drafts["se1"]).toBe("half a thought\n\nfirst, fixed"));
    expect(store.getState().toasts.some((t) => t.text.includes("already gone out"))).toBe(true);
  });

  it("keeps what was typed when the message leaves while its field is open", async () => {
    // THE MUTANT: the row unmounting with its field — a hold that expired takes the edit with it.
    const { api, store } = await mount([prompt("q1", "first")]);
    await edit(0);
    fireEvent.change(field()!, { target: { value: "first, rewritten" } });
    api.queuedPrompts.length = 0;
    act(() => store.getState().applySessionQueue("se1", []));
    await waitFor(() => expect(store.getState().drafts["se1"]).toBe("first, rewritten"));
  });
});

describe("what the queue says it is", () => {
  const head = () => document.querySelector(".prompter-stack-head")?.textContent ?? "";

  const when = () => rows()[0]?.querySelector(".queue-foot .queue-when")?.textContent ?? "";

  it("one message: says when it goes on its own last line, with no head above it", async () => {
    // THE MUTANT: the "Queued" head back over a single message, a second line saying what the clock says.
    await mount([prompt("q1", "first")]);
    expect(document.querySelector(".composer-queue .queue-head")).toBeNull();
    expect(when()).toBe("Sends when this turn ends");
    // Its actions on that same line, in the card's order: Edit, Remove, Send now.
    expect(Array.from(rows()[0]!.querySelectorAll(".queue-foot .queue-actions > button")).map((b) => b.getAttribute("aria-label") ?? ""))
      .toEqual(["Edit queued message: first", "Remove queued message: first", "Send now"]);
    // Nothing to order, so nothing to order it with.
    expect(document.querySelector(".queue-grip")).toBeNull();
    expect(document.querySelector(".queue-up")).toBeNull();
  });

  it("says the next turn, not this one, when no turn is running", async () => {
    // THE MUTANT: the head ignoring the session's state — "after this turn" with no turn to be after.
    const { store } = await mount([prompt("q1", "first")]);
    act(() => store.setState({ sessionStatus: { se1: "idle" } }));
    expect(when()).toBe("Sends when the next turn ends");
  });

  it("two messages: counts them and says they go in order", async () => {
    await mount([prompt("q1", "first"), prompt("q2", "second")]);
    expect(head()).toContain("2 queued");
    expect(head()).toContain("in order");
    expect(rows()).toHaveLength(2);
    // The head says when for the list; each row says only its place.
    expect(document.querySelector(".queue-when")).toBeNull();
    expect(rows().map((r) => r.querySelector(".queue-status")?.textContent)).toEqual(["Next", "2nd"]);
  });

  it("shows two lines of a message, and the rest of it on a click", async () => {
    // THE MUTANT: a text that does not open — a long message stays cut off at its second line.
    await mount([prompt("q1", "a long message\nthat runs on\nand on")]);
    const text = rows()[0]!.querySelector<HTMLButtonElement>(".queue-text")!;
    expect(text.getAttribute("aria-expanded")).toBe("false");
    fireEvent.click(text);
    expect(text.getAttribute("aria-expanded")).toBe("true");
    expect(text.hasAttribute("data-long")).toBe(true);
    fireEvent.click(text);
    expect(text.hasAttribute("data-long")).toBe(false);
  });
});

describe("a queue of three or more", () => {
  const three = [prompt("q1", "first"), prompt("q2", "second"), prompt("q3", "third")];

  it("keeps every row in the stack, the stack folding them all to its one line", async () => {
    // THE MUTANT: the queue's own fold back inside the stack, a second line saying what goes next.
    await mount(three);
    expect(rows().map((r) => r.querySelector(".queue-text")?.textContent)).toEqual(["first", "second", "third"]);
    expect(document.querySelector(".prompter-stack-pill")!.textContent).toContain("3 queued");
    expect(document.body.textContent).not.toContain("Next: first");
    expect(screen.queryByRole("button", { name: /Show (all|less)/ })).toBeNull();
  });

  it("does not fold away a field that is open when a third message arrives", async () => {
    // THE MUTANT: the fold ignoring the edit — the field the user is typing in vanishes under them.
    const { store } = await mount([prompt("q1", "first"), prompt("q2", "second")]);
    fireEvent.click(rows()[1]!.querySelector(".queue-edit-btn")!);
    await waitFor(() => expect(document.querySelector(".queue-edit")).not.toBeNull());
    act(() => { store.getState().applySessionQueue("se1", [prompt("q1", "first"), prompt("q2", "second", { held: true }), prompt("q3", "third")]); });
    expect(document.querySelector(".queue-edit")).not.toBeNull();
    expect(rows()).toHaveLength(3);
  });
});

describe("reordering the queue", () => {
  const order = () => rows().map((r) => r.querySelector(".queue-text")?.textContent);

  it("moves a message up and down one place with its buttons, by id", async () => {
    // THE MUTANT: Move down anchored one row short — the message lands where it already was.
    const { api } = await mount([prompt("q1", "first"), prompt("q2", "second")]);
    expect(rows()[0]!.querySelector<HTMLButtonElement>(".queue-up")!.disabled).toBe(true);
    expect(rows()[1]!.querySelector<HTMLButtonElement>(".queue-down")!.disabled).toBe(true);
    fireEvent.click(rows()[0]!.querySelector(".queue-down")!);
    await waitFor(() => expect(api.calls).toContain("moveQueued:se1:q1>end"));
  });

  it("shows the new order at once, before the server's broadcast", async () => {
    // THE MUTANT: a move that waits on the round trip — the row snaps back, then jumps.
    await mount([prompt("q1", "first"), prompt("q2", "second"), prompt("q3", "third")]);
    fireEvent.click(rows()[2]!.querySelector(".queue-up")!);
    expect(order()).toEqual(["first", "third", "second"]);
  });

  it("moves with ⌥↑ and ⌥↓ from anywhere in the row", async () => {
    // THE MUTANT: the keys not wired — reorder only for a pointer that can drag.
    const { api } = await mount([prompt("q1", "first"), prompt("q2", "second")]);
    fireEvent.keyDown(rows()[1]!.querySelector(".queue-text")!, { key: "ArrowUp", altKey: true });
    await waitFor(() => expect(api.calls).toContain("moveQueued:se1:q2>q1"));
    // Without ⌥ the arrow is the arrow's, and moves nothing.
    fireEvent.keyDown(rows()[0]!.querySelector(".queue-text")!, { key: "ArrowDown" });
    expect(api.calls.filter((c) => c.startsWith("moveQueued"))).toHaveLength(1);
  });

  it("moves a message dragged by its handle to where it is dropped", async () => {
    // THE MUTANT: the drop's side swapped — a message dropped on a row's top half lands under it.
    const { api } = await mount([prompt("q1", "first"), prompt("q2", "second"), prompt("q3", "third")]);
    const types: string[] = [];
    const dataTransfer = { types, setData: (t: string) => { types.push(t); }, setDragImage: () => {}, effectAllowed: "", dropEffect: "" };
    fireEvent.dragStart(rows()[0]!.querySelector(".queue-grip")!, { dataTransfer });
    // jsdom lays nothing out, so every point is a row's top half: a drop on the third row lands in front of it.
    fireEvent.dragOver(rows()[2]!, { dataTransfer });
    expect(rows()[2]!.getAttribute("data-drop")).toBe("before");
    fireEvent.drop(rows()[2]!, { dataTransfer });
    await waitFor(() => expect(api.calls).toContain("moveQueued:se1:q1>q3"));
    expect(order()).toEqual(["second", "first", "third"]);
  });

  it("does not offer to move the message being edited", async () => {
    await mount([prompt("q1", "first"), prompt("q2", "second")]);
    fireEvent.click(rows()[1]!.querySelector(".queue-edit-btn")!);
    await waitFor(() => expect(document.querySelector(".queue-edit")).not.toBeNull());
    expect(rows()[1]!.querySelector<HTMLButtonElement>(".queue-up")!.disabled).toBe(true);
    expect(rows()[1]!.querySelector(".queue-grip")!.getAttribute("draggable")).toBe("false");
  });
});

describe("a message leaving the queue", () => {
  it("folds away rather than vanishing, inert while it does", async () => {
    // THE MUTANT: no leaving phase — Send now makes the row blink out.
    const { store } = await mount([prompt("q1", "first"), prompt("q2", "second")]);
    await waitFor(() => expect(rows()).toHaveLength(2));
    act(() => { store.getState().applySessionQueue("se1", [prompt("q2", "second")]); });
    const ghost = document.querySelector(".composer-queue-item[data-leaving]");
    expect(ghost?.textContent).toContain("first");
    expect(ghost?.hasAttribute("inert")).toBe(true);
    expect(rows()).toHaveLength(1);
    await waitFor(() => expect(document.querySelector(".composer-queue-item[data-leaving]")).toBeNull());
  });

  it("goes at once under Reduce motion", async () => {
    // THE MUTANT: the fold kept under Reduce motion — a ghost that holds still for its duration.
    const was = window.matchMedia;
    window.matchMedia = ((q: string) => ({ matches: q.includes("reduce"), media: q, addEventListener: () => {}, removeEventListener: () => {} })) as unknown as typeof window.matchMedia;
    try {
      const { store } = await mount([prompt("q1", "first"), prompt("q2", "second")]);
      await waitFor(() => expect(rows()).toHaveLength(2));
      act(() => { store.getState().applySessionQueue("se1", [prompt("q2", "second")]); });
      expect(document.querySelector(".composer-queue-item[data-leaving]")).toBeNull();
    } finally { window.matchMedia = was; }
  });
});

/**
 * What a queued message runs on, where the session has moved off it since. The server keeps the
 * options per message and puts them back as its turn goes out (`apps/server` queue suite); the row's
 * job is to say so, and to say nothing on a row that runs on what the picker already shows.
 */
describe("what a queued message runs on", () => {
  const now = { model: "claude-sonnet-5-5", effort: "medium", fastMode: false };
  const queuedOn = (id: string, o: Partial<QueuedPrompt>) => prompt(id, id, { ...now, ...o });
  const runs = () => rows().map((r) => r.querySelector(".queue-runs")?.textContent ?? null);

  it("names only the part that differs from the session, and nothing on a row that matches", async () => {
    // THE MUTANTS: a label on every row, or one naming the whole set where only the level moved.
    await mount([
      queuedOn("model", { model: "claude-opus-5-5" }),
      queuedOn("effort", { effort: "high" }),
      queuedOn("both", { model: "claude-opus-5-5", effort: "xhigh" }),
      queuedOn("same", {}),
    ], "claude", "queue", { ...now });
    expect(runs()).toEqual(["Opus 5.5", "High effort", "Opus 5.5 · XHigh", null]);
  });

  /* The case the owner asked about: a turn running on Opus, the picker moved to Sonnet, a message
   * queued. It was queued on what the picker says, and it still runs on something other than what is
   * running now, so it is named. */
  it("names a message queued after the picker moved, against the turn that is running", async () => {
    // THE MUTANT: rows read against the picker alone, which leaves exactly this row blank.
    const queued = [queuedOn("after", {}), queuedOn("before", { model: "claude-opus-5-5", effort: "high" })];
    const { store } = await mount(queued, "claude", "queue", { ...now });
    act(() => { store.getState().applySessionQueue("se1", queued, null, { model: "claude-opus-5-5", effort: "high", fastMode: false }); });
    expect(runs()).toEqual(["Sonnet 5.5 · Medium", "Opus 5.5 · High"]);
  });

  it("leaves a row blank that matches both the picker and the running turn", async () => {
    // THE MUTANT: a part named when it differs from the turn alone, ignoring that it matches both.
    const queued = [queuedOn("same", {})];
    const { store } = await mount(queued, "claude", "queue", { ...now });
    act(() => { store.getState().applySessionQueue("se1", queued, null, { ...now }); });
    expect(runs()).toEqual([null]);
  });

  it("keeps the running turn through a reorder shown before the server answers", async () => {
    // THE MUTANT: a local reorder that forgets the turn, and blanks the row until the next broadcast.
    const queued = [queuedOn("a", {}), queuedOn("b", {})];
    const { store } = await mount(queued, "claude", "queue", { ...now });
    act(() => { store.getState().applySessionQueue("se1", queued, null, { model: "claude-opus-5-5", effort: "medium", fastMode: false }); });
    act(() => { store.getState().applySessionQueue("se1", [queued[1]!, queued[0]!]); });
    expect(runs()).toEqual(["Sonnet 5.5", "Sonnet 5.5"]);
    act(() => { store.getState().applySessionQueue("se1", []); });
    expect("se1" in store.getState().queueTurns).toBe(false);
  });

  it("says the default rather than a blank where the message asked for none", async () => {
    await mount([queuedOn("q1", { model: null, effort: null })], "claude", "queue", { ...now });
    expect(runs()[0]).toMatch(/ · Default effort$/);
  });

  it("names fast mode when that is what moved", async () => {
    await mount([queuedOn("on", { fastMode: true })], "claude", "queue", { ...now });
    expect(runs()).toEqual(["Fast"]);
  });

  it("says nothing for a message from a server that kept no options", async () => {
    // THE MUTANT: an absent field read as "the default", which would label every row.
    await mount([prompt("q1", "first")], "claude", "queue", { ...now });
    expect(document.querySelector(".queue-runs")).toBeNull();
  });

  it("keeps the label while the message is being edited, and the edit sends only the text", async () => {
    // THE MUTANT: a field that replaces the row's lines, so the model it will run on goes missing
    // exactly while the message is being changed.
    const { api } = await mount([queuedOn("q1", { model: "claude-opus-5-5" })], "claude", "queue", { ...now });
    fireEvent.click(rows()[0]!.querySelector(".queue-edit-btn")!);
    await waitFor(() => expect(document.querySelector(".queue-edit")).not.toBeNull());
    expect(runs()).toEqual(["Opus 5.5"]);
    fireEvent.change(document.querySelector(".queue-edit")!, { target: { value: "q1, edited" } });
    fireEvent.keyDown(document.querySelector(".queue-edit")!, { key: "Enter" });
    await waitFor(() => expect(api.calls).toContain("editQueued:se1:q1=q1, edited"));
  });
});

describe("messages from other agents", () => {
  const cto = { sessionId: "h1", title: "@cto", teammateId: "t1" };
  const design = { sessionId: "h2", title: "@design", teammateId: "t2" };
  const theirs = (id: string, from: typeof cto, words: string) => prompt(id, `From ${from.title}: ${words}`, { from });
  const mixed = () => [prompt("m1", "mine"), prompt("m2", "mine too"), theirs("a1", cto, "the build is green"), theirs("a2", design, "the icon is ready"), theirs("a3", cto, "ship it")];
  const fold = () => screen.getByRole("button", { name: /^3 from teammates/ });
  const ids = () => rows().map((r) => r.getAttribute("data-queued-id"));

  it("fold into one row under the person's own, which opens to who sent each", async () => {
    // THE MUTANT: draw them all, and the person's two are lost among them.
    await mount(mixed());
    expect(ids()).toEqual(["m1", "m2"]);
    expect(rows().map((r) => r.querySelector(".queue-place")?.textContent)).toEqual(["Next", "2nd"]);
    expect(fold()).toHaveAttribute("aria-expanded", "false");
    expect(fold()).toHaveTextContent("@cto, @design");
    fireEvent.click(fold());
    expect(ids()).toEqual(["m1", "m2", "a1", "a2", "a3"]);
    expect(rows().slice(2).map((r) => [r.querySelector(".queue-text")?.textContent, r.querySelector(".queue-from")?.textContent]))
      .toEqual([["the build is green", "@cto"], ["the icon is ready", "@design"], ["ship it", "@cto"]]);
  });

  it("show without a fold when nothing of the person's waits", async () => {
    await mount([theirs("a1", cto, "one"), theirs("a2", design, "two")]);
    expect(ids()).toEqual(["a1", "a2"]);
    expect(screen.queryByRole("button", { name: /from teammates@/ })).toBeNull();
  });

  it("say other agents when one of them is not a teammate", () => {
    const session = prompt("s", "hi", { from: { sessionId: "x", title: 'the session "Docs"' } });
    expect(fromOthers([session])).toBe("1 from another agent");
    expect(fromOthers([session, theirs("a", cto, "x")])).toBe("2 from other agents");
    expect(fromOthers([theirs("a", cto, "x")])).toBe("1 from a teammate");
  });

  it("are sent, removed and edited from their rows, the edit on the whole message", async () => {
    const { api } = await mount(mixed());
    fireEvent.click(fold());
    const rowOf = (id: string) => rows().find((r) => r.getAttribute("data-queued-id") === id)!;
    fireEvent.click(rowOf("a3").querySelector(".queue-edit-btn")!);
    const field = await screen.findByRole("textbox", { name: "Edit queued message from @cto 3" });
    expect(field).toHaveValue("From @cto: ship it");
    expect(fold()).toBeDisabled();
    fireEvent.keyDown(field, { key: "Escape" });
    fireEvent.click(rowOf("a2").querySelector(".queue-send")!);
    await waitFor(() => expect(api.calls).toContain("releaseQueued:se1:a2"));
    fireEvent.click(rowOf("a1").querySelector(".queue-drop")!);
    await waitFor(() => expect(api.calls).toContain("dequeue:se1:a1"));
  });

  it("are reordered among themselves, and the person's stay in front of them", async () => {
    // THE MUTANT: the person's last row moves to the end of the whole queue, behind the agents'.
    const { api } = await mount(mixed());
    fireEvent.click(rows()[0]!.querySelector(".queue-down")!);
    await waitFor(() => expect(api.calls).toContain("moveQueued:se1:m1>a1"));
    expect(rows()[1]!.querySelector(".queue-down")).toBeDisabled();
    fireEvent.click(fold());
    expect(rows()[2]!.querySelector(".queue-up")).toBeDisabled();
    fireEvent.click(rows()[3]!.querySelector(".queue-down")!);
    await waitFor(() => expect(api.calls).toContain("moveQueued:se1:a2>end"));
  });
});

describe("a message from before a restart", () => {
  it("says so, has no place in the order, and is sent or removed by hand", async () => {
    // THE MUTANT: count it with the rest, "Next", when it goes only by hand.
    const { api } = await mount([prompt("r1", "from yesterday", { restored: true }), prompt("q1", "first"), prompt("q2", "second")]);
    expect(rows().map((r) => r.querySelector(".queue-status")?.textContent)).toEqual(["From before the restart", "Next", "2nd"]);
    expect(rows()[0]!.querySelector(".queue-grip")).toBeNull();
    expect(rows()[1]!.querySelector(".queue-up")).toBeDisabled();
    fireEvent.click(rows()[0]!.querySelector(".queue-send")!);
    await waitFor(() => expect(api.calls).toContain("releaseQueued:se1:r1"));
  });

  it("alone, the head does not promise a turn's end", () => {
    expect(queueWhen([prompt("r1", "x", { restored: true })], false)).toBe("from before the restart");
    expect(queueWhen([prompt("r1", "x", { restored: true }), prompt("q1", "y")], true)).toBe("sends when this turn ends");
  });
});

it("an fyi names its sender and what it waits for, and has no place in the order", async () => {
  const from = { sessionId: "s-cto", title: "@cto", teammateId: "t-cto" };
  const { api } = await mount([prompt("f1", "From @cto: #12 merged", { from, fyi: true })]);
  expect(rows()[0]!.querySelector(".queue-status")?.textContent).toBe("@cto");
  expect(rows()[0]!.querySelector(".queue-grip")).toBeNull();
  fireEvent.click(rows()[0]!.querySelector(".queue-send")!);
  await waitFor(() => expect(api.calls).toContain("releaseQueued:se1:f1"));
});

it("fyis are counted only where nothing goes by itself, and are named as such beside what does", async () => {
  const from = { sessionId: "s-cto", title: "@cto", teammateId: "t-cto" };
  const fyi = (id: string) => prompt(id, "merged", { from, fyi: true });
  expect(fromOthers([fyi("f1")])).toBe("1 FYI");
  expect(fromOthers([fyi("f1"), fyi("f2"), fyi("f3")])).toBe("3 FYIs");
  expect(fromOthers([fyi("f1"), prompt("q1", "review it", { from }), fyi("f2")])).toBe("1 from a teammate");
  await mount([prompt("q1", "review it", { from }), fyi("f1")]);
  expect(rows().map((r) => r.querySelector(".queue-status")?.textContent)).toEqual(["@cto", "@cto · FYI"]);
});
});
