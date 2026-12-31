import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import type { DelegationGroup, QueuedPrompt } from "@realm/contracts";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { StoreContext, createAppStore } from "../../state/store";
import { fakeApi } from "../../state/store.test-fakes";
import type { SessionActivity } from "../../state/session-activity";
import type { SubagentState } from "../agents-tab/subagent-state";
import { ENDED_FOLD_AT, plainStep, settleMoves, stackOrder, stripSharedPrefix } from "./DelegationWaitTray";
import { AUTO_OPEN_ON_REQUEST, PrompterStack, newRequests, openingTab } from "./PrompterStack";
import type { SessionSubagent } from "./session-subagents";

/**
 * What stacks over the prompter, on its own: the folded line, the sheet and its two tabs, which tab
 * it opens on, and the one rule that opens it unasked. The queue's own row actions are proven where
 * the queue is mounted in a real pane (composer-queue.test.tsx), inside this stack.
 */
const queuedOne = (id: string): QueuedPrompt => ({ id, text: id, attachments: [], ts: 1, held: false });
const member = (sessionId: string, title = sessionId): DelegationGroup["members"][number] =>
  ({ sessionId, title, outcome: null, summary: null });
const group = (...members: DelegationGroup["members"]): DelegationGroup =>
  ({ id: "g", status: "waiting", startedAt: Date.now() - 65_000, completedAt: null, elapsedMs: 0, members });
const child = (id: string, state: SubagentState) => ({ id, state }) as unknown as SessionSubagent;

let sessionN = 0;
function mount(props: { queued?: QueuedPrompt[]; groups?: DelegationGroup[]; subagents?: SessionSubagent[]; onOpenSubagent?: (id: string) => void; onSend?: () => void }) {
  const store = createAppStore(fakeApi({}));
  const sessionId = `stack-${++sessionN}`;
  const tree = (p: typeof props) => (
    <StoreContext.Provider value={store}>
      <PrompterStack sessionId={sessionId} queued={p.queued ?? []} running groups={p.groups ?? []} subagents={p.subagents}
        onOpenSubagent={p.onOpenSubagent} queue={<ul className="the-queue"><li>queued rows<button type="button" onClick={p.onSend}>Send now</button></li></ul>} />
    </StoreContext.Provider>
  );
  const view = render(tree(props));
  return { rerender: (next: typeof props) => view.rerender(tree(next)) };
}
const stack = () => document.querySelector<HTMLElement>(".prompter-stack")!;
const pill = () => document.querySelector<HTMLButtonElement>(".prompter-stack-pill");
const line = () => document.querySelector<HTMLButtonElement>(".prompter-stack-line");
const isOpen = () => stack().hasAttribute("data-open");

afterEach(cleanup);

describe("the folded pill", () => {
  it("is where the stack starts, the sheet inert behind it", () => {
    // THE MUTANT: `useState(true)` — the sheet open over the transcript before anything asked for it.
    mount({ queued: [queuedOne("a")], groups: [group(member("x"))] });
    expect(isOpen()).toBe(false);
    expect(pill()).not.toBeNull();
    expect(pill()).toHaveClass("composer-status");
    expect(pill()).toHaveAttribute("aria-expanded", "false");
    expect(document.getElementById(pill()!.getAttribute("aria-controls")!)).toHaveClass("prompter-stack-sheet");
    expect(stack()).toHaveAttribute("inert");
    expect(stack().querySelector(".prompter-stack-sheet")).toHaveAttribute("inert");
  });

  it("counts only the queue when only messages wait", () => {
    mount({ queued: [queuedOne("a"), queuedOne("b")] });
    expect(pill()).toHaveAccessibleName("2 queued");
    expect(pill()!.querySelector(".prompter-stack-rule")).toBeNull();
  });

  it("counts the person's messages apart from other agents', including FYIs", () => {
    // THE MUTANT: count them together, "3 queued", and the person's one is lost.
    const from = { sessionId: "h", title: "@cto", teammateId: "t" };
    const theirs = [{ ...queuedOne("b"), from }, { ...queuedOne("c"), from }];
    const { rerender } = mount({ queued: [queuedOne("a"), ...theirs] });
    expect(pill()).toHaveAccessibleName("1 queued, 2 from teammates");
    rerender({ queued: theirs });
    expect(pill()).toHaveAccessibleName("2 from teammates");
    rerender({ queued: [{ ...queuedOne("f"), from, fyi: true as const }] });
    expect(pill()).toHaveAccessibleName("1 FYI");
  });

  it("does not promise that an fyi goes when this turn ends", () => {
    const from = { sessionId: "h", title: "@cto", teammateId: "t" };
    const when = () => stack().querySelector(".prompter-stack-meta")!.textContent;
    const fyi = { ...queuedOne("a"), from, fyi: true as const };
    const { rerender } = mount({ queued: [fyi] });
    expect(when()).toBe("read with the next turn");
    rerender({ queued: [fyi, { ...queuedOne("b"), from }] });
    expect(when()).toBe("sends when this turn ends");
  });

  it("counts only the sub-agents, with their states, when only they wait", () => {
    mount({ groups: [group(member("x"), member("y"), member("z"))], subagents: [child("x", "waiting"), child("y", "working"), child("z", "done")] });
    expect(pill()).toHaveAccessibleName(/^3 sub-agents · 1 needs you · 1 running · 1 done, 1m \d+s$/);
    // Needs you is the yellow part; the rest of the rollup is not.
    expect(pill()!.querySelector(".prompter-stack-you")).toHaveTextContent("1 needs you");
    // A space on both sides of every dot between the states, as the words are drawn.
    expect(pill()!.querySelector(".prompter-stack-roll")!.textContent).toBe("· 1 needs you · 1 running · 1 done");
  });

  it("says who is waiting for the Mac, and each one's place in the sheet, with no clock on it", () => {
    mount({ groups: [group(member("x"), member("y"))], subagents: [{ ...child("x", "held"), place: 3, startedAt: 0 }, child("y", "working")] });
    expect(pill()).toHaveAccessibleName(/^2 sub-agents · 1 running · 1 waiting for the Mac, 1m \d+s$/);
    fireEvent.click(pill()!);
    const row = stack().querySelector<HTMLElement>('[data-agent-id="x"]')!;
    expect(row.querySelector(".stack-agent-step")).toHaveTextContent("Waiting for the Mac · 3rd in line");
    // THE MUTANTS: a spinner on work that has not begun, and a clock counting it.
    expect(row.querySelector(".spinner")).toBeNull();
    expect(row.querySelector(".stack-agent-time")).toBeEmptyDOMElement();
  });

  it("puts both on one pill with a rule between them", () => {
    // THE MUTANT: the queue dropped from the pill once agents are there too.
    mount({ queued: [queuedOne("a"), queuedOne("b")], groups: [group(member("x"))] });
    expect(pill()).toHaveAccessibleName(/^2 queued, 1 sub-agent · 1 running, 1m \d+s$/);
    expect(pill()!.querySelector(".prompter-stack-rule")).not.toBeNull();
  });

  it("previews no message and draws no cluster of icons", () => {
    // THE MUTANTS: the queue's old "Next: …" back on the pill, or a glyph per agent.
    mount({ queued: [queuedOne("first message")], groups: [group(member("x"), member("y"))] });
    expect(pill()!.textContent).not.toMatch(/Next|first message/);
    expect(pill()!.querySelectorAll("svg").length).toBeLessThanOrEqual(3);
  });
});

describe("the agent word on a narrow pane", () => {
  // jsdom lays nothing out, so each test says where the word sits: on the count's row, or wrapped below it.
  let wordTop = 0;
  let resize: () => void = () => {};
  beforeEach(() => {
    wordTop = 0;
    vi.spyOn(HTMLElement.prototype, "offsetTop", "get").mockImplementation(function (this: HTMLElement) {
      return this.classList.contains("prompter-stack-agent-word") ? wordTop : 0;
    });
    vi.stubGlobal("ResizeObserver", class {
      constructor(private callback: () => void) {}
      observe(target: Element) { if (target.classList.contains("prompter-stack-pill")) resize = this.callback; }
      disconnect() {}
    });
  });
  afterEach(() => { vi.restoreAllMocks(); vi.unstubAllGlobals(); });
  const agentsPart = () => pill()!.querySelector(".prompter-stack-agents")!;

  it("stays while it fits on the count's row", () => {
    mount({ groups: [group(member("x"), member("y"))] });
    expect(agentsPart()).not.toHaveAttribute("data-word-hidden");
  });

  it("is taken out once it wraps, and comes back when the pane widens", () => {
    // THE MUTANT: `>` turned to `<`, so a wrapped word keeps its empty width between the count and the roll.
    wordTop = 18;
    mount({ groups: [group(member("x"), member("y"))] });
    expect(agentsPart()).toHaveAttribute("data-word-hidden");
    // THE MUTANT: the attribute never removed, so a widened pane still reads "2 · 1 running".
    wordTop = 0;
    act(() => resize());
    expect(agentsPart()).not.toHaveAttribute("data-word-hidden");
  });

  it("is measured again when the count changes", () => {
    const view = mount({ groups: [group(member("x"))] });
    expect(agentsPart()).not.toHaveAttribute("data-word-hidden");
    wordTop = 18;
    view.rerender({ groups: [group(member("x"), member("y"))] });
    expect(agentsPart()).toHaveAttribute("data-word-hidden");
  });
});

describe("the sheet", () => {
  it("has a tab for each kind, each with its count, when both wait", () => {
    mount({ queued: [queuedOne("a"), queuedOne("b")], groups: [group(member("x"))] });
    fireEvent.click(pill()!);
    const tabs = within(stack()).getAllByRole("tab");
    expect(tabs.map((tab) => tab.textContent)).toEqual(["Sub-agents1", "Queued2"]);
    expect(stack().querySelector(".seg.prompter-stack-seg")).not.toBeNull();
  });

  it("has no switch with one kind, only a plain head", () => {
    // THE MUTANT: a switch of one segment.
    mount({ queued: [queuedOne("a")] });
    fireEvent.click(pill()!);
    expect(within(stack()).queryByRole("tablist")).toBeNull();
    expect(stack().querySelector(".prompter-stack-title")).toHaveTextContent("1 queued");
  });

  it("switches lists and folds back to the compact pill without duplicating it while open", () => {
    mount({ queued: [queuedOne("a")], groups: [group(member("x"))] });
    fireEvent.click(pill()!);
    expect(pill()).toBeNull();
    fireEvent.click(within(stack()).getByRole("tab", { name: /Queued/ }));
    expect(stack().querySelector(".the-queue")!.closest(".prompter-stack-panel")).toHaveAttribute("data-shown");
    expect(stack().querySelector(".stack-agents")!.closest(".prompter-stack-panel")).not.toHaveAttribute("data-shown");
    fireEvent.click(line()!);
    expect(isOpen()).toBe(false);
    expect(pill()).not.toBeNull();
  });

  it("keeps both lists laid out on a switch, the one not shown out of reach", () => {
    // THE MUTANTS: the `hidden` swap back (the sheet takes the other list's height and the chat moves),
    // or the list not shown left reachable by the pointer, Tab and a screen reader.
    mount({ queued: [queuedOne("a")], groups: [group(member("x"))] });
    fireEvent.click(pill()!);
    const panels = [...stack().querySelectorAll<HTMLElement>(".prompter-stack-panel")];
    expect(panels).toHaveLength(2);
    const [agentsPanel, queuedPanel] = panels as [HTMLElement, HTMLElement];
    for (const pick of ["Queued", "Sub-agents", "Queued"]) {
      fireEvent.click(within(stack()).getByRole("tab", { name: new RegExp(pick) }));
      const [shown, other] = pick === "Queued" ? [queuedPanel, agentsPanel] : [agentsPanel, queuedPanel];
      for (const panel of panels) expect(panel).not.toHaveAttribute("hidden");
      expect(shown).toHaveAttribute("data-shown");
      expect(shown).not.toHaveAttribute("inert");
      expect(other).not.toHaveAttribute("data-shown");
      expect(other).toHaveAttribute("inert");
    }
  });

  it("keeps every row's element through a switch, so no row plays its entrance again", () => {
    // THE MUTANT: the inactive list unmounted, or keyed by tab, so a switch remounts its rows.
    mount({ queued: [queuedOne("a")], groups: [group(member("x"), member("y"))] });
    fireEvent.click(pill()!);
    const rows = () => [...stack().querySelectorAll(".stack-agent, .the-queue li")];
    const before = rows();
    expect(before).toHaveLength(3);
    for (const pick of ["Queued", "Sub-agents", "Queued", "Sub-agents"]) {
      fireEvent.click(within(stack()).getByRole("tab", { name: new RegExp(pick) }));
      rows().forEach((row, i) => expect(row).toBe(before[i]));
    }
  });

  it("scrolls each list in its own box, the dissolve on each", () => {
    // THE MUTANT: one scroller round both, where the short list scrolls into empty space and keeps the
    // other tab's offset.
    mount({ queued: [queuedOne("a")], groups: [group(member("x"))] });
    fireEvent.click(pill()!);
    for (const panel of stack().querySelectorAll(".prompter-stack-panel")) expect(panel).toHaveAttribute("data-dissolve");
    expect(stack().querySelector(".prompter-stack-body")).not.toHaveAttribute("data-dissolve");
  });

  it("keeps the sub-agents' list a moment after the last wait ends, so the sheet folds to the queue", async () => {
    // THE MUTANTS: the panel dropped in the render the waits end, and the sheet jumps to the queue's
    // height; or folded to nothing, which passes that height in the first few frames.
    const { rerender } = mount({ queued: [queuedOne("a")], groups: [group(member("x"))] });
    fireEvent.click(pill()!);
    fireEvent.click(within(stack()).getByRole("tab", { name: /Queued/ }));
    const list = stack().querySelector(".the-queue")!.closest(".prompter-stack-panel")!.firstElementChild!;
    vi.spyOn(list, "getBoundingClientRect").mockReturnValue({ height: 88 } as DOMRect);
    rerender({ queued: [queuedOne("a")], groups: [] });
    const leaving = stack().querySelector(".stack-agents")!.closest<HTMLElement>(".prompter-stack-panel")!;
    expect(leaving).toHaveAttribute("data-leaving");
    expect(leaving.style.getPropertyValue("--fold-to")).toBe("88px");
    expect(leaving).toHaveAttribute("inert");
    await act(async () => { await new Promise((res) => setTimeout(res, 250)); });
    expect(stack().querySelector(".stack-agents")).toBeNull();
    expect(stack().querySelectorAll(".prompter-stack-panel")).toHaveLength(1);
  });

  it("hands focus between the compact pill and the open head, supports Escape, and keeps aria-controls wired", () => {
    // THE MUTANTS: focus dropped when the pill unmounts, Escape ignored inside the panel,
    // a `title` back on the toggle, or aria-expanded stuck at false.
    mount({ queued: [queuedOne("a"), queuedOne("b")] });
    const closedPill = pill()!;
    closedPill.focus();
    fireEvent.click(closedPill);
    expect(isOpen()).toBe(true);
    expect(pill()).toBeNull();
    const headToggle = line()!;
    expect(document.activeElement).toBe(headToggle);
    expect(headToggle).toHaveAttribute("aria-expanded", "true");
    expect(headToggle).toHaveAccessibleName("2 queued");
    expect(headToggle).not.toHaveAttribute("title");
    expect(document.getElementById(headToggle.getAttribute("aria-controls")!)).toHaveClass("prompter-stack-sheet");
    expect(within(stack()).getAllByRole("button")[0]).toBe(headToggle);
    expect(stack().querySelector(".prompter-stack-head")).toHaveTextContent("2 queued");
    fireEvent.click(headToggle);
    expect(isOpen()).toBe(false);
    expect(pill()).not.toBeNull();
    expect(document.activeElement).toBe(pill());
    expect(pill()).toHaveAttribute("aria-expanded", "false");

    // Reopen and press Escape from inside the panel: closes and returns focus to the pill.
    fireEvent.click(pill()!);
    const sendNow = within(stack()).getByRole("button", { name: "Send now" });
    sendNow.focus();
    fireEvent.keyDown(sendNow, { key: "Escape" });
    expect(isOpen()).toBe(false);
    expect(document.activeElement).toBe(pill());
  });

  it("keeps the tabs out of the button, so a tab switches and does not fold, and nothing nests", () => {
    // THE MUTANT: the head's words moved inside the button, the tabs with them: buttons in a button.
    mount({ queued: [queuedOne("a")], groups: [group(member("x"))] });
    fireEvent.click(pill()!);
    const tabs = within(stack()).getAllByRole("tab");
    for (const tab of tabs) expect(line()!.contains(tab)).toBe(false);
    expect(stack().querySelector("button button")).toBeNull();
    fireEvent.click(tabs[1]!);
    expect(isOpen()).toBe(true);
    expect(tabs[1]).toHaveAttribute("aria-selected", "true");
  });

  it("opens a sub-agent from its row's arrow", () => {
    const onOpen = vi.fn();
    mount({ groups: [group(member("child-1", "Check the tests"))], onOpenSubagent: onOpen });
    fireEvent.click(pill()!);
    fireEvent.click(within(stack()).getByRole("button", { name: "Open Check the tests" }));
    expect(onOpen).toHaveBeenCalledWith("child-1");
  });

  it("puts the sub-agent that needs you first, then the running, then the ended", () => {
    mount({
      groups: [group(member("done"), member("run"), member("ask"), member("fail"))],
      subagents: [child("done", "done"), child("run", "working"), child("ask", "waiting"), child("fail", "failed")],
    });
    expect([...stack().querySelectorAll("[data-agent-id]")].map((row) => row.getAttribute("data-agent-id"))).toEqual(["ask", "run", "done", "fail"]);
  });

  it(`folds the ended behind "Show N ended" from ${ENDED_FOLD_AT} rows`, () => {
    // THE MUTANT: ended rows always shown — a long wait's finished agents push the live ones out of the cap.
    const ids = ["a", "b", "c", "d", "e", "f", "g", "h"];
    const ended = new Set(["f", "g", "h"]);
    mount({ groups: [group(...ids.map((id) => member(id)))], subagents: ids.map((id) => child(id, ended.has(id) ? "done" : "working")) });
    expect(stack().querySelectorAll("[data-agent-id]")).toHaveLength(5);
    fireEvent.click(within(stack()).getByRole("button", { name: "Show 3 ended" }));
    expect(stack().querySelectorAll("[data-agent-id]")).toHaveLength(8);
  });

  it(`folds at exactly ${ENDED_FOLD_AT} rows`, () => {
    const ids = Array.from({ length: ENDED_FOLD_AT }, (_, i) => `r${i}`);
    mount({ groups: [group(...ids.map((id) => member(id)))], subagents: ids.map((id, i) => child(id, i === 0 ? "done" : "working")) });
    expect(stack().querySelectorAll("[data-agent-id]")).toHaveLength(ENDED_FOLD_AT - 1);
    expect(within(stack()).getByRole("button", { name: "Show 1 ended" })).toBeInTheDocument();
  });

  it(`keeps every row up below ${ENDED_FOLD_AT}`, () => {
    mount({ groups: [group(member("a"), member("b"))], subagents: [child("a", "working"), child("b", "done")] });
    expect(stack().querySelectorAll("[data-agent-id]")).toHaveLength(2);
    expect(within(stack()).queryByRole("button", { name: /Show \d+ ended/ })).toBeNull();
  });
});

describe("a second press where the line was", () => {
  const SPOT = { clientX: 600, clientY: 400 };
  /** jsdom has no PointerEvent, and `fireEvent.pointerDown` without one drops where the pointer is. */
  const pointer = (type: "pointerdown" | "pointermove", el: HTMLElement | Window, at: typeof SPOT) =>
    fireEvent(el, new MouseEvent(type, { bubbles: true, cancelable: true, ...at }));
  /** A press as the pointer makes it. A click from a key is `fireEvent.click` alone, whose `detail` is 0. */
  const press = (el: HTMLElement, at = SPOT) => {
    pointer("pointerdown", el, at);
    const focuses = fireEvent.mouseDown(el, { ...at, detail: 1 });
    fireEvent.click(el, { ...at, detail: 1 });
    return focuses;
  };
  const sendNow = () => within(stack()).getByRole("button", { name: "Send now" });

  it("sends nothing and folds the stack", () => {
    // THE MUTANTS: the hold never armed, or the click let through to the button under it.
    const onSend = vi.fn();
    mount({ queued: [queuedOne("a")], onSend });
    press(pill()!);
    expect(isOpen()).toBe(true);
    expect(press(sendNow())).toBe(false);
    expect(onSend).not.toHaveBeenCalled();
    expect(isOpen()).toBe(false);
    expect(pill()).not.toBeNull();
  });

  it("does not open a sub-agent from its arrow", () => {
    const onOpen = vi.fn();
    mount({ groups: [group(member("child-1", "Check the tests"))], onOpenSubagent: onOpen });
    press(pill()!);
    press(within(stack()).getByRole("button", { name: "Open Check the tests" }));
    expect(onOpen).not.toHaveBeenCalled();
  });

  it("still holds after a move of 4px, and sends on the first press after 5px, even back at the spot", () => {
    // THE MUTANTS: any move at all lets go, or no move ever does.
    const onSend = vi.fn();
    mount({ queued: [queuedOne("a")], onSend });
    press(pill()!);
    pointer("pointermove", window, { clientX: 604, clientY: 400 });
    press(sendNow());
    expect(onSend).not.toHaveBeenCalled();
    press(pill()!);
    pointer("pointermove", window, { clientX: 605, clientY: 400 });
    expect(press(sendNow())).toBe(true);
    expect(onSend).toHaveBeenCalledTimes(1);
    expect(isOpen()).toBe(true);
  });

  it("holds a press that began at the spot and drifted before it was let go", () => {
    // THE MUTANT: the hold read at the click, which the drift has already lifted.
    const onSend = vi.fn();
    mount({ queued: [queuedOne("a")], onSend });
    press(pill()!);
    pointer("pointerdown", sendNow(), SPOT);
    pointer("pointermove", window, { clientX: 620, clientY: 400 });
    fireEvent.click(sendNow(), { clientX: 620, clientY: 400, detail: 1 });
    expect(onSend).not.toHaveBeenCalled();
  });

  it("takes a press elsewhere that no move comes before, as a finger's, and holds one at the spot", () => {
    // THE MUTANT: only pointermove lets go, so a finger's first tap on Send now folds the stack.
    const onSend = vi.fn();
    mount({ queued: [queuedOne("a")], onSend });
    press(pill()!);
    press(sendNow());
    expect(onSend).not.toHaveBeenCalled();
    press(pill()!);
    press(sendNow(), { clientX: 600, clientY: 360 });
    expect(onSend).toHaveBeenCalledTimes(1);
  });

  it("lets a key press Send now straight after a click opened it, even after a held press", () => {
    // THE MUTANT: `detail` not read, so Return on the button folds the stack.
    const onSend = vi.fn();
    mount({ queued: [queuedOne("a")], onSend });
    press(pill()!);
    pointer("pointerdown", sendNow(), SPOT);
    fireEvent.click(sendNow());
    expect(onSend).toHaveBeenCalledTimes(1);
    expect(isOpen()).toBe(true);
  });

  it("holds nothing when a key opened it", () => {
    // THE MUTANT: armed on every opening, the key's click counted as one at 0,0.
    const onSend = vi.fn();
    mount({ queued: [queuedOne("a")], onSend });
    fireEvent.click(pill()!);
    press(sendNow(), { clientX: 0, clientY: 0 });
    expect(onSend).toHaveBeenCalledTimes(1);
  });

  it("forgets the spot when it closes", () => {
    // THE MUTANT: the spot kept past the fold, so a stack a key opens next holds the pointer's press.
    const onSend = vi.fn();
    mount({ queued: [queuedOne("a")], onSend });
    press(pill()!);
    press(line()!);
    expect(isOpen()).toBe(false);
    fireEvent.click(pill()!);
    press(sendNow());
    expect(onSend).toHaveBeenCalledTimes(1);
  });
});

describe("which tab the stack opens on", () => {
  it("opens on the sub-agents while one needs you, whatever was last used", () => {
    expect(openingTab({ needsYou: true, last: "queued", agents: true, queued: true })).toBe("agents");
  });

  it("else on the tab last used in this session", () => {
    // THE MUTANT: the remembered tab ignored, so every opening snaps back to the sub-agents.
    expect(openingTab({ needsYou: false, last: "queued", agents: true, queued: true })).toBe("queued");
    expect(openingTab({ needsYou: false, last: "agents", agents: true, queued: true })).toBe("agents");
  });

  it("else on whichever tab has something in it", () => {
    expect(openingTab({ needsYou: false, last: undefined, agents: false, queued: true })).toBe("queued");
    expect(openingTab({ needsYou: false, last: "agents", agents: false, queued: true })).toBe("queued");
    expect(openingTab({ needsYou: false, last: undefined, agents: true, queued: false })).toBe("agents");
    // Both have something and nothing was used yet: the sub-agents, the tab that comes first.
    expect(openingTab({ needsYou: false, last: undefined, agents: true, queued: true })).toBe("agents");
  });

  it("remembers the tab picked, for the next opening in the same session", () => {
    mount({ queued: [queuedOne("a")], groups: [group(member("x"))] });
    fireEvent.click(pill()!);
    fireEvent.click(within(stack()).getByRole("tab", { name: /Queued/ }));
    fireEvent.click(line()!);
    fireEvent.click(pill()!);
    expect(within(stack()).getByRole("tab", { name: /Queued/ })).toHaveAttribute("aria-selected", "true");
  });
});

describe("opening on its own when a sub-agent asks", () => {
  it("is one switch", () => {
    expect(AUTO_OPEN_ON_REQUEST).toBe(true);
  });

  it("names only the requests not seen before", () => {
    expect(newRequests(new Set(["a"]), ["a", "b"])).toEqual(["b"]);
    expect(newRequests(new Set(["a", "b"]), ["a"])).toEqual([]);
  });

  it("opens on a new request, on the sub-agents, hides the compact pill, and does not steal focus", () => {
    // THE MUTANT: the request seeded as unseen — every pane switch to a waiting session pops the sheet,
    // or auto-open steals keyboard focus from the composer.
    const external = document.createElement("input");
    document.body.append(external);
    external.focus();
    try {
      const queued = [queuedOne("q")];
      const groups = [group(member("x"), member("y"))];
      const { rerender } = mount({ queued, groups, subagents: [child("x", "waiting"), child("y", "working")] });
      expect(isOpen()).toBe(false);
      expect(pill()).not.toBeNull();
      rerender({ queued, groups, subagents: [child("x", "waiting"), child("y", "waiting")] });
      expect(isOpen()).toBe(true);
      expect(pill()).toBeNull();
      expect(document.activeElement).toBe(external);
      expect(within(stack()).getByRole("tab", { name: /Sub-agents/ })).toHaveAttribute("aria-selected", "true");
    } finally {
      external.remove();
    }
  });

  it("stays folded after a manual fold until the next new request", () => {
    // THE MUTANT: auto-open keyed on "anything waiting" — the sheet reopens on every render after a fold.
    const groups = [group(member("x"), member("y"), member("z"))];
    const { rerender } = mount({ groups, subagents: [child("x", "working"), child("y", "working"), child("z", "working")] });
    rerender({ groups, subagents: [child("x", "waiting"), child("y", "working"), child("z", "working")] });
    expect(isOpen()).toBe(true);
    fireEvent.click(line()!);
    rerender({ groups, subagents: [child("x", "waiting"), child("y", "done"), child("z", "working")] });
    expect(isOpen()).toBe(false);
    rerender({ groups, subagents: [child("x", "waiting"), child("y", "done"), child("z", "waiting")] });
    expect(isOpen()).toBe(true);
  });
});

describe("leaving", () => {
  it("keeps a manually closed sheet inert during exit and cancels the exit when reopened", () => {
    mount({ queued: [queuedOne("a")] });
    fireEvent.click(pill()!);
    fireEvent.click(line()!);
    expect(stack()).toHaveAttribute("data-leaving");
    expect(stack()).toHaveAttribute("inert");
    expect(line()).not.toHaveAttribute("hidden");
    expect(document.activeElement).toBe(pill());

    fireEvent.click(pill()!);
    expect(stack()).toHaveAttribute("data-open");
    expect(stack()).not.toHaveAttribute("data-leaving");
    expect(stack()).not.toHaveAttribute("inert");
  });

  it("clears a manually closed sheet after its exit", async () => {
    mount({ queued: [queuedOne("a")] });
    fireEvent.click(pill()!);
    fireEvent.keyDown(line()!, { key: "Escape" });
    expect(stack()).toHaveAttribute("data-leaving");
    await act(async () => { await new Promise((res) => setTimeout(res, 200)); });
    expect(stack()).not.toHaveAttribute("data-leaving");
    expect(line()).toHaveAttribute("hidden");
    expect(document.activeElement).toBe(pill());
  });

  it("fades the compact pill away when emptied while closed, without flashing the open sheet", async () => {
    const { rerender } = mount({ queued: [queuedOne("a")] });
    rerender({ queued: [] });
    expect(pill()).toHaveAttribute("data-leaving");
    expect(stack()).not.toHaveAttribute("data-leaving");
    await act(async () => { await new Promise((res) => setTimeout(res, 200)); });
    expect(document.querySelector(".prompter-stack-pill")).toBeNull();
    expect(document.querySelector(".prompter-stack")).toBeNull();
  });

  it("sinks the open sheet away when emptied while open, without flashing the compact pill", async () => {
    const { rerender } = mount({ queued: [queuedOne("a")] });
    fireEvent.click(pill()!);
    expect(isOpen()).toBe(true);
    rerender({ queued: [] });
    expect(pill()).toBeNull();
    expect(stack()).toHaveAttribute("data-leaving");
    await act(async () => { await new Promise((res) => setTimeout(res, 200)); });
    expect(document.querySelector(".prompter-stack")).toBeNull();
  });
});

describe("a row's name and step", () => {
  it("drops the handle every title shares, and keeps one only some carry", () => {
    // THE MUTANT: the prefix stripped from the rows that share it while one row does not.
    expect(stripSharedPrefix(["ops - Check the tests", "ops - Review the docs"])).toEqual(["Check the tests", "Review the docs"]);
    expect(stripSharedPrefix(["ops - Check the tests", "Review the docs"])).toEqual(["ops - Check the tests", "Review the docs"]);
    expect(stripSharedPrefix(["ops - Check", "dev - Review"])).toEqual(["ops - Check", "dev - Review"]);
  });

  const act0 = (over: Partial<SessionActivity>): SessionActivity => ({ icon: "terminal", text: "pnpm vitest run", ...over }) as SessionActivity;

  it("says the plan item under way before anything else", () => {
    expect(plainStep("Running the tests", act0({ description: "Run the unit tests" }), "Looking now")).toEqual({ text: "Running the tests" });
  });

  it("else the call's own description", () => {
    expect(plainStep(null, act0({ description: "Run the unit tests" }), "Looking now")).toEqual({ text: "Run the unit tests" });
  });

  it("else the last thing the agent said", () => {
    expect(plainStep(null, act0({}), "Looking now")).toEqual({ text: "Looking now" });
    expect(plainStep(null, act0({ icon: "bot", text: "Reading the spec" }), null)).toEqual({ text: "Reading the spec" });
  });

  it("and only then the command, in mono", () => {
    // THE MUTANT: the command shown in the row's own face, reading as prose.
    expect(plainStep(null, act0({}), null)).toEqual({ text: "pnpm vitest run", mono: true });
    expect(plainStep(null, null, null)).toBeNull();
  });
});

describe("the row order and the settle", () => {
  it("ranks needs-you, then running, then in line, then ended, keeping start order within each", () => {
    const states: Record<string, SubagentState> = { a: "done", b: "working", c: "waiting", h: "held", d: "queued", e: "stopped" };
    expect(stackOrder(Object.keys(states), (id) => states[id]!)).toEqual(["c", "b", "d", "h", "a", "e"]);
  });

  const placed = (...rows: [string, number, string][]) => new Map(rows.map(([id, top, state]) => [id, { top, state }]));

  it("glides every row the stop pushed up and fades the stopped one in at the foot", () => {
    // THE MUTANT: only the row whose state changed moves, so the rows it displaced snap up a slot and
    // it travels down across them.
    const before = placed(["a", 0, "working"], ["b", 40, "working"], ["c", 80, "working"], ["d", 120, "working"]);
    const after = placed(["b", 0, "working"], ["c", 40, "working"], ["d", 80, "working"], ["a", 120, "stopped"]);
    expect(settleMoves(before, after, false)).toEqual([
      { id: "b", glide: 40 }, { id: "c", glide: 40 }, { id: "d", glide: 40 }, { id: "a", fade: true },
    ]);
    expect(settleMoves(before, after, true)).toEqual([]);
  });

  it("glides each row by its own distance when two stop at once, and leaves a row that stays put", () => {
    const before = placed(["a", 0, "working"], ["b", 40, "working"], ["c", 80, "working"], ["d", 120, "working"]);
    const after = placed(["c", 0, "working"], ["d", 40, "working"], ["a", 80, "stopped"], ["b", 120, "done"]);
    expect(settleMoves(before, after, false)).toEqual([
      { id: "c", glide: 80 }, { id: "d", glide: 80 }, { id: "a", fade: true }, { id: "b", fade: true },
    ]);
    const bottom = placed(["a", 0, "working"], ["b", 40, "working"], ["c", 80, "working"], ["d", 120, "done"]);
    expect(settleMoves(before, bottom, false)).toEqual([]);
  });

  it("fades a new row in where it lands while the rows it pushed down glide, and moves nothing on the first rows", () => {
    // THE MUTANT: a row with no place before gets no move, so it is drawn at once in the slot the ended
    // row is still gliding out of, text on text.
    const before = placed(["a", 0, "working"], ["c", 40, "working"], ["b", 80, "stopped"]);
    const after = placed(["a", 0, "working"], ["c", 40, "working"], ["e", 80, "working"], ["b", 120, "stopped"]);
    expect(settleMoves(before, after, false)).toEqual([{ id: "e", fade: true }, { id: "b", glide: -40 }]);
    expect(settleMoves(new Map(), after, false)).toEqual([]);
  });

  it("fades a row that arrives at the top needing you and glides every row under it down", () => {
    const before = placed(["a", 0, "working"], ["b", 40, "working"], ["c", 80, "stopped"]);
    const after = placed(["w", 0, "waiting"], ["a", 40, "working"], ["b", 80, "working"], ["c", 120, "stopped"]);
    expect(settleMoves(before, after, false)).toEqual([
      { id: "w", fade: true }, { id: "a", glide: -40 }, { id: "b", glide: -40 }, { id: "c", glide: -40 },
    ]);
  });

  it("plays the glide, then the fade once the glide is over, in milliseconds when the built stylesheet writes the tokens in seconds", () => {
    // THE MUTANT: the tokens read with a bare parseFloat, so .18s plays as 0.18ms; or the fade starts at
    // once, over the row still gliding out of its slot; or the stylesheet's enter fade is left to show
    // the row before the glide is over.
    document.documentElement.style.setProperty("--dur-pop", ".18s");
    document.documentElement.style.setProperty("--dur-menu", ".09s");
    const played = new Map<Element, Animation[]>();
    const animate = vi.fn(function (this: Element, _frames: Keyframe[], options: KeyframeAnimationOptions) {
      const end = Number(options.duration) + Number(options.delay ?? 0);
      const animation = { id: options.id ?? "", currentTime: 0, cancel: vi.fn(), effect: { getComputedTiming: () => ({ endTime: end }) } } as unknown as Animation;
      played.set(this, [...(played.get(this) ?? []), animation]);
      return animation;
    });
    Element.prototype.animate = animate as unknown as Element["animate"];
    Element.prototype.getAnimations = function (this: Element) { return played.get(this) ?? []; };
    const top = vi.spyOn(HTMLElement.prototype, "offsetTop", "get").mockImplementation(function (this: HTMLElement) {
      return [...this.parentElement!.children].indexOf(this) * 40;
    });
    try {
      const members = group(member("a"), member("b"));
      const view = mount({ groups: [members], subagents: [child("a", "working"), child("b", "working")] });
      fireEvent.click(pill()!);
      expect(animate).not.toHaveBeenCalled();
      // The stylesheet's own enter fade, restarted when the row moved; the settle's fade replaces it.
      const enter = { id: "", animationName: "rl-fade-in", cancel: vi.fn() } as unknown as Animation;
      played.set(document.querySelector('[data-agent-id="a"]')!, [enter]);
      view.rerender({ groups: [members], subagents: [child("a", "done"), child("b", "working")] });
      expect(enter.cancel).toHaveBeenCalled();
      expect(animate).toHaveBeenCalledTimes(2);
      const [glide, fade] = animate.mock.calls.map((call, i) => ({ row: (animate.mock.contexts[i] as HTMLElement).dataset.agentId, frames: call[0], options: call[1] }));
      expect(glide).toMatchObject({ row: "b", frames: [{ translate: "0 40px" }, { translate: "0 0" }], options: { duration: 180 } });
      expect(fade).toMatchObject({ row: "a", frames: [{ opacity: 0 }, { opacity: 1 }], options: { duration: 90, delay: 180, fill: "backwards" } });
    } finally {
      top.mockRestore();
      delete (Element.prototype as Partial<Element>).animate;
      delete (Element.prototype as Partial<Element>).getAnimations;
      document.documentElement.style.removeProperty("--dur-pop");
      document.documentElement.style.removeProperty("--dur-menu");
    }
  });
});
