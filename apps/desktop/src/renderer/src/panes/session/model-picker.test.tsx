import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, createEvent, fireEvent, render, screen, within } from "@testing-library/react";
import { AGENT_META, AGENT_NOTES, AGENT_SETUP, MODEL_NOTES, canonicalModelKey, type AgentKind, type ModelInfo } from "@realm/contracts";
import { exited } from "../../components/popover-exit.test-fakes";
import { liveFx } from "./effort-charge";
import { ModelPicker, type AccountControl, type OverflowGroup, type SwitchAgent } from "./ModelPicker";
import type { Account, AgentSignIn } from "@realm/contracts";
import { modelRows, type EffortControl, type FastMode, type ModelRow } from "./model-catalog";
import type { AgentProbe } from "../../state/store";

const probe = (kind: AgentProbe["kind"], models: AgentProbe["models"]): AgentProbe =>
  ({ kind, available: true, version: "1", loggedIn: true, reason: null, models });

/** Cursor's live catalog, raw ids for labels, proxying a Claude model — the one overlap that gives a
 *  row a second harness. */
const CURSOR_FABLE = "claude-fable-5-1[thinking=true,context=300k,effort=high,fast=false]";
const cursorCatalog = [{ id: "default[]", label: "Auto" }, { id: CURSOR_FABLE, label: "claude-fable-5-1" }, { id: "gpt-5.5", label: "GPT-5.5" }];

const rowsFor = (over: Partial<Parameters<typeof modelRows>[0]> = {}) =>
  modelRows({ kind: "claude", model: "claude-opus-5", canSwitchAgent: true, agentProbe: [probe("acp:cursor", cursorCatalog)], ...over });

/** Hermes installed, its ACP server exiting before it answers: the one route that needs setup. */
const hermesExited: AgentProbe = { ...probe("acp:hermes", null), loggedIn: null, acpExitCode: 1 };

let scrolled: string[];
beforeEach(() => {
  scrolled = [];
  // jsdom has no scrolling at all; the stub is also the record of what the highlight asked to see.
  Element.prototype.scrollIntoView = function (this: Element) { scrolled.push(this.id); };
});
afterEach(() => { cleanup(); vi.restoreAllMocks(); });

function mount({ rows = rowsFor(), kind = "claude" as AgentKind, model = "claude-opus-5" as string | null, effort,
  overflow, fast, info = {}, switchAgent, account }: { rows?: ModelRow[]; kind?: AgentKind; model?: string | null; effort?: EffortControl;
  overflow?: OverflowGroup[]; fast?: FastMode; info?: Record<string, ModelInfo>; switchAgent?: SwitchAgent; account?: AccountControl } = {}) {
  const picked: [AgentKind, string | null][] = [];
  const starred: string[] = [];
  render(<ModelPicker kind={kind} model={model} agentProbe={[]} effort={effort} rows={rows} info={info} switchAgent={switchAgent} account={account}
    onToggleFavorite={(k) => starred.push(k)} onPick={(k, m) => picked.push([k, m])} overflow={overflow} fast={fast} />);
  fireEvent.click(screen.getByRole("button", { name: "Model" }));
  return { picked, starred };
}

const dialog = () => screen.queryByRole("dialog", { name: "Model picker" });
const search = () => screen.getByRole("combobox", { name: "Search models" });
const option = (name: string | RegExp) => screen.getByRole("option", { name });
const active = () => document.querySelector(".mp-row[data-active]");
/** A pointer that MOVES over the row: the first move a picker sees only says where the pointer rests. */
let px = 0;
const hover = (el: Element) => {
  fireEvent.mouseMove(el, { screenX: ++px, screenY: 0 });
  fireEvent.mouseMove(el, { screenX: ++px, screenY: 0 });
};

describe("the current choice", () => {
  it("opens on it: ticked, highlighted, and described in its tooltip", () => {
    mount();
    const opus = option("Claude Opus 5");
    expect(opus).toHaveAttribute("aria-selected", "true");
    expect(opus).toHaveAttribute("data-active");
    expect(opus.querySelector(".mp-check")).not.toBeNull();
    // The vendor's word is the heading's and the mark's; the row says the model.
    expect(opus.querySelector(".mp-row-name")).toHaveTextContent(/^Opus 5$/);
    expect(opus.getAttribute("title")).toContain(MODEL_NOTES.get(canonicalModelKey("Claude Opus 5"))!);
    // The strip speaks only where a pick needs a setup step.
    expect(document.querySelector(".mp-about-note")).toBeNull();
  });

  it("ticks exactly one row", () => {
    mount();
    expect(document.querySelectorAll(".mp-check")).toHaveLength(1);
  });
});

describe("no current choice", () => {
  // Pinned to a model the list no longer carries: nothing is ticked.
  const unticked = () => mount({ rows: rowsFor({ model: "claude-retired-1", agentProbe: [] }), model: "claude-retired-1" });

  it("opens with the keyboard in the search, no row highlighted and no strip", () => {
    const { picked } = unticked();
    expect(document.querySelectorAll(".mp-check")).toHaveLength(0);
    expect(search()).toHaveFocus();
    expect(active()).toBeNull();
    expect(search()).not.toHaveAttribute("aria-activedescendant");
    expect(document.querySelector(".mp-about-note")).toBeNull();
    expect(picked).toEqual([]);
  });

  it("takes the keyboard only once it is shown, since a hidden search takes no focus", () => {
    // jsdom focuses a `visibility: hidden` input anyway; Chromium does not.
    const shownWhenFocused: string[] = [];
    const focus = HTMLInputElement.prototype.focus;
    vi.spyOn(HTMLInputElement.prototype, "focus").mockImplementation(function (this: HTMLInputElement, ...a) {
      shownWhenFocused.push(this.closest<HTMLElement>(".model-picker")?.style.visibility ?? "");
      focus.apply(this, a);
    });
    unticked();
    expect(shownWhenFocused).toEqual(["visible"]);
    expect(search()).toHaveFocus();
  });

  it("lights the first row and its strip on ↓, still picking nothing", () => {
    const { picked } = unticked();
    fireEvent.keyDown(search(), { key: "ArrowDown" });
    const first = screen.getAllByRole("option")[0]!;
    expect(active()).toBe(first);
    expect(search()).toHaveAttribute("aria-activedescendant", first.id);
    expect(picked).toEqual([]);
  });

  it("highlights the first match once a search is typed", () => {
    unticked();
    fireEvent.change(search(), { target: { value: "sonnet" } });
    expect(active()).toBe(screen.getAllByRole("option")[0]);
  });
});

describe("picking", () => {
  it("is one click on a row, and the picker stays open for how the model runs", async () => {
    /* The owner, 10-05: "if I change the model, the modal always closes … Only when clicking outside
       of the modal should it close." THE MUTANT: close on a pick, as it did. */
    const { picked } = mount();
    fireEvent.click(option("Claude Sonnet 5"));
    expect(picked).toEqual([["claude", "claude-sonnet-5"]]);
    await exited();
    expect(dialog()).toBeInTheDocument();
    expect(dialog()).not.toHaveClass("leave");
  });

  it("is Enter on the highlighted row, after walking to it, and stays open", async () => {
    const { picked } = mount();
    fireEvent.keyDown(search(), { key: "ArrowDown" });
    fireEvent.keyDown(search(), { key: "Enter" });
    expect(picked).toEqual([["claude", "claude-sonnet-5-6"]]); // the row after Opus 5
    await exited();
    expect(dialog()).not.toHaveClass("leave");
  });

  it("is a favourite's ⌘-digit, and stays open", async () => {
    const { picked } = mount({ rows: rowsFor({ favorites: [canonicalModelKey("Claude Haiku 4.5")] }) });
    fireEvent.keyDown(search(), { key: "1", metaKey: true });
    expect(picked).toEqual([["claude", "claude-haiku-4-5"]]);
    await exited();
    expect(dialog()).not.toHaveClass("leave");
  });

  it("is put away by a click outside it, by its chip, and by Escape", async () => {
    // The popover hook arms its listeners a tick after mount.
    const armed = () => act(async () => { await new Promise((r) => setTimeout(r, 1)); });
    mount();
    await armed();
    fireEvent.pointerDown(document.body);
    await exited();
    expect(dialog()).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Model" }));
    await armed();
    fireEvent.keyDown(search(), { key: "Escape" });
    await exited();
    expect(dialog()).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Model" }));
    fireEvent.click(screen.getByRole("button", { name: "Model" }));
    await exited();
    expect(dialog()).toBeNull();
  });

  it("leaves on the popover's exit when its chip is pressed again, as it does for a click outside", async () => {
    /* The owner, 12-04: the picker had no closing animation. The chip's own toggle unmounted it on the
       spot, the one dismissal that skipped the exit. THE MUTANT: the chip setting `open` false itself. */
    mount();
    fireEvent.click(screen.getByRole("button", { name: "Model" }));
    expect(dialog()).toHaveClass("leave");
    await exited();
    expect(dialog()).toBeNull();
    // Pressed again mid-exit, it ends the exit and opens a fresh picker.
    fireEvent.click(screen.getByRole("button", { name: "Model" }));
    await act(async () => { await new Promise((r) => setTimeout(r, 1)); }); // the hook arms a tick after mount
    fireEvent.click(screen.getByRole("button", { name: "Model" }));
    expect(dialog()).toHaveClass("leave");
    fireEvent.pointerDown(screen.getByRole("button", { name: "Model" }));
    fireEvent.click(screen.getByRole("button", { name: "Model" }));
    expect(dialog()).toBeInTheDocument();
    expect(dialog()).not.toHaveClass("leave");
  });

  it("keeps the keyboard in the search after a press, its words selected for the next search", () => {
    mount();
    fireEvent.change(search(), { target: { value: "sonnet" } });
    // A press on a row does not take the focus: the field keeps the keys the picker answers next.
    expect(fireEvent.mouseDown(option("Claude Sonnet 5"))).toBe(false);
    fireEvent.click(option("Claude Sonnet 5"));
    const field = search() as HTMLInputElement;
    expect(document.activeElement).toBe(field);
    expect([field.selectionStart, field.selectionEnd]).toEqual([0, "sonnet".length]);
    // …and the list is the one that was picked from, until the next keystroke.
    expect(screen.getAllByRole("option").map((o) => o.getAttribute("aria-label"))).toEqual(["Claude Sonnet 5.6", "Claude Sonnet 5.5", "Claude Sonnet 5"]);
  });

  it("holds the list still when a pick moves the session to another harness", () => {
    /* The session's own harness leads the list and takes every model it also offers, so a pick on
       Cursor re-sorted the rows under the pointer and Fable came back under Claude wearing Cursor's
       mark. THE MUTANT: read the live rows (`holdRows` skipped). */
    const picked: [AgentKind, string | null][] = [];
    const ui = (kind: AgentKind, model: string | null) => (
      <ModelPicker kind={kind} model={model} agentProbe={[]} rows={rowsFor({ kind, model })} info={{}}
        onToggleFavorite={() => {}} onPick={(k, m) => picked.push([k, m])} />
    );
    const { rerender } = render(ui("claude", "claude-opus-5"));
    fireEvent.click(screen.getByRole("button", { name: "Model" }));
    const groups = () => within(screen.getByRole("listbox", { name: "Models" })).getAllByRole("group").map((g) => g.getAttribute("aria-label"));
    const names = () => screen.getAllByRole("option").map((o) => o.getAttribute("aria-label"));
    const [before, order] = [groups(), names()];
    fireEvent.click(option("GPT-5.5"));
    expect(picked).toEqual([["acp:cursor", "gpt-5.5"]]);
    rerender(ui("acp:cursor", "gpt-5.5"));
    expect(groups()).toEqual(before);
    expect(names()).toEqual(order);
    expect(option("GPT-5.5")).toHaveAttribute("aria-selected", "true");
    expect(document.querySelectorAll(".mp-check")).toHaveLength(1);
    // Fable is still Claude's, and a click on it goes back through Claude, as the row says.
    expect(option("Claude Fable 5.1").querySelector(".mp-row-mark")).toHaveAttribute("data-brand", "claude");
    expect(option("Claude Fable 5.1").querySelector(".mp-row-mark path")).toHaveAttribute("fill", "var(--claude, #d97757)");
    fireEvent.click(option("Claude Fable 5.1"));
    expect(picked.at(-1)).toEqual(["claude", "claude-fable-5-1"]);
  });

  it("holds its height from a pick on, the list taking up a card of another size, and lets go for a search", () => {
    /* The popover hangs from its chip, so a card that changed height moved every row above it — the
       one just pressed too. jsdom lays nothing out, so the heights are staged: a list of 500 scrolled
       160 down in a box of 300, 40 short of its end, over a card of 111. THE MUTANTS: no hold, and no
       slack — a list near its end pulled back down when a smaller card gave it the difference. */
    const staged: [string, keyof HTMLElement, number][] = [["model-picker", "offsetHeight", 480], ["mp-list-wrap", "offsetHeight", 320],
      ["mp-foot", "offsetHeight", 111], ["mp-list", "scrollHeight", 500], ["mp-list", "clientHeight", 300]];
    // Shadowed on HTMLElement and taken off again after: jsdom keeps two of the three on Element.
    const own = new Map((["offsetHeight", "scrollHeight", "clientHeight"] as const).map((k) => [k, Object.getOwnPropertyDescriptor(HTMLElement.prototype, k)]));
    for (const [prop] of own) {
      Object.defineProperty(HTMLElement.prototype, prop, { configurable: true, get(this: HTMLElement) {
        return staged.find(([cls, p]) => p === prop && this.classList.contains(cls))?.[2] ?? 0;
      } });
    }
    try {
      mount({ fast: { on: false, state: null, reason: null, requested: null, onChange: () => {}, availability: { state: "unknown" }, tip: "Fast mode." } });
      expect(dialog()!.style.minHeight).toBe("");
      screen.getByRole("listbox", { name: "Models" }).scrollTop = 160;
      fireEvent.click(option("Claude Sonnet 5"));
      expect(dialog()!.style.minHeight).toBe("480px");
      expect(dialog()).toHaveAttribute("data-held");
      // At most three rows of the list are kept back from a card that grew; past that, the box grows.
      expect(dialog()!.style.getPropertyValue("--mp-floor")).toBe("118px");
      // The card could give back all 111 of its height, and the list has 40 to absorb it: 71 under it.
      expect(dialog()!.style.getPropertyValue("--mp-slack")).toBe("71px");
      fireEvent.change(search(), { target: { value: "op" } });
      expect(dialog()!.style.minHeight).toBe("");
      expect(dialog()).not.toHaveAttribute("data-held");
    } finally {
      for (const [prop, d] of own) {
        if (d) Object.defineProperty(HTMLElement.prototype, prop, d);
        else delete (HTMLElement.prototype as unknown as Record<string, unknown>)[prop];
      }
    }
  });

  /** The picker box's laid-out height, staged: jsdom lays nothing out. Undone by the returned function. */
  const stageBox = (box: { height: number }) => {
    const d = Object.getOwnPropertyDescriptor(HTMLElement.prototype, "offsetHeight");
    Object.defineProperty(HTMLElement.prototype, "offsetHeight", { configurable: true, get(this: HTMLElement) {
      return this.classList.contains("model-picker") ? box.height : 0;
    } });
    return () => {
      if (d) Object.defineProperty(HTMLElement.prototype, "offsetHeight", d);
      else delete (HTMLElement.prototype as unknown as Record<string, unknown>).offsetHeight;
    };
  };

  it("keeps the height a held box grew to, so the next smaller card leaves its top where it was", () => {
    /* A card with an effort track, or the account section's sign-in panel, grows a held box; the box
       hangs from its chip, so going back to the first-pick height drops its top edge, the search and
       every row, the one just clicked out from under the pointer. THE MUTANTS: no ratchet, a ratchet
       that lowers, and one that holds a box a search let go of. */
    const watching = new Set<ResizeObserverCallback>();
    vi.stubGlobal("ResizeObserver", class {
      cb: ResizeObserverCallback;
      constructor(cb: ResizeObserverCallback) { this.cb = cb; }
      observe() { watching.add(this.cb); }
      unobserve() { watching.delete(this.cb); }
      disconnect() { watching.delete(this.cb); }
    });
    const resized = () => act(() => { for (const cb of watching) cb([], {} as ResizeObserver); });
    const box = { height: 480 };
    const unstage = stageBox(box);
    try {
      mount();
      fireEvent.click(option("Claude Sonnet 5"));
      expect(dialog()!.style.minHeight).toBe("480px");
      box.height = 575;
      resized();
      expect(dialog()!.style.minHeight).toBe("575px");
      box.height = 520;
      resized();
      expect(dialog()!.style.minHeight).toBe("575px");
      fireEvent.change(search(), { target: { value: "op" } });
      box.height = 600;
      resized();
      expect(dialog()!.style.minHeight).toBe("");
      expect(dialog()).not.toHaveAttribute("data-held");
    } finally {
      unstage();
      vi.unstubAllGlobals();
    }
  });

  it("holds no more than its cap, so a short window keeps the card inside the box", () => {
    /* Held at 480 under a chip with 430 on its roomier side: a box made to keep 480 inside a cap of
       430 runs its foot, the sign-in panel included, past the bottom edge (#1105). */
    const real = HTMLElement.prototype.getBoundingClientRect;
    vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(function (this: HTMLElement) {
      return this.getAttribute("aria-label") === "Model" ? new DOMRect(900, 300, 140, 28) : real.call(this);
    });
    vi.spyOn(window, "innerHeight", "get").mockReturnValue(768);
    const unstage = stageBox({ height: 480 });
    try {
      mount();
      fireEvent.click(option("Claude Sonnet 5"));
      expect(dialog()!.style.maxHeight).toBe("430px");
      expect(dialog()!.style.minHeight).toBe("430px");
    } finally {
      unstage();
    }
  });

  it("walks a page at a time, and stops at the ends", () => {
    mount();
    fireEvent.keyDown(search(), { key: "PageUp" });
    expect(active()).toHaveAttribute("aria-label", "Claude Fable 5.2");
    fireEvent.keyDown(search(), { key: "ArrowUp" });
    expect(active()).toHaveAttribute("aria-label", "Claude Fable 5.2");
    fireEvent.keyDown(search(), { key: "PageDown" });
    expect(active()?.getAttribute("aria-label")).not.toBe("Claude Fable 5.2");
  });

  it("narrows as you type, and the first match is what Enter takes", () => {
    const { picked } = mount();
    fireEvent.change(search(), { target: { value: "haiku" } });
    expect(screen.getAllByRole("option").map((o) => o.getAttribute("aria-label"))).toEqual(["Claude Haiku 5.5", "Claude Haiku 4.5"]);
    fireEvent.keyDown(search(), { key: "Enter" });
    expect(picked).toEqual([["claude", "claude-haiku-5-5"]]);
  });
});

describe("the harness, only where there is a choice", () => {
  it("shows a model's other harness on its row, and one click there runs it through that one", () => {
    const { picked } = mount();
    hover(option("Claude Fable 5.1"));
    const ways = within(option("Claude Fable 5.1")).getByRole("group", { name: "Run Claude Fable 5.1 through" });
    const buttons = within(ways).getAllByRole("button");
    expect(buttons.map((b) => b.getAttribute("aria-label"))).toEqual(["Run Claude Fable 5.1 through Claude", "Run Claude Fable 5.1 through Cursor"]);
    expect(buttons[0]).toHaveAttribute("aria-pressed", "true"); // where a click on the row goes
    fireEvent.click(buttons[1]!);
    // Cursor's own id for the model, never Claude's re-sent to a harness that would reject it.
    expect(picked).toEqual([["acp:cursor", CURSOR_FABLE]]);
  });

  it("draws nothing about routes on a model with one way to run, or on a row not under the pointer", () => {
    mount();
    hover(option("Claude Sonnet 5"));
    expect(document.querySelector(".mp-ways")).toBeNull();
  });

  it("walks the highlighted model's harnesses with ←/→, and Enter takes the lit one", () => {
    const { picked } = mount();
    fireEvent.change(search(), { target: { value: "fable 5.1" } });
    fireEvent.keyDown(search(), { key: "ArrowRight" });
    expect(within(option("Claude Fable 5.1")).getByRole("button", { name: /through Cursor/ })).toHaveAttribute("aria-pressed", "true");
    fireEvent.keyDown(search(), { key: "Enter" });
    expect(picked).toEqual([["acp:cursor", CURSOR_FABLE]]);
  });

  it("leaves ←/→ to the search field's caret on a row with one harness", () => {
    mount();
    // `fireEvent` answers false when a handler called preventDefault — the caret would not move.
    expect(fireEvent.keyDown(search(), { key: "ArrowRight" })).toBe(true);
  });

  it("wears the mark of the route that is lit, as the arrows and the marks change it", () => {
    mount();
    const mark = () => option("Claude Fable 5.1").querySelector(".mp-row-mark");
    fireEvent.change(search(), { target: { value: "fable 5.1" } });
    expect(mark()).toHaveAttribute("data-brand", AGENT_META.claude.icon);
    fireEvent.keyDown(search(), { key: "ArrowRight" });
    expect(mark()).toHaveAttribute("data-brand", AGENT_META["acp:cursor"].icon);
    fireEvent.keyDown(search(), { key: "ArrowLeft" });
    expect(mark()).toHaveAttribute("data-brand", AGENT_META.claude.icon);
  });

  it("keeps the picked route's mark, lit way and tick together once the session has moved to it", () => {
    /* The release captain's Haiku 5.5 on Hermes: Claude picked through its mark, the session on
       Claude, the row still held through Hermes and wearing Hermes's mark beside a lit Claude.
       Here Fable on Claude is moved to Cursor the same way. */
    const picked: [AgentKind, string | null][] = [];
    const ui = (kind: AgentKind, model: string | null) => (
      <ModelPicker kind={kind} model={model} agentProbe={[]} rows={rowsFor({ kind, model })} info={{}}
        onToggleFavorite={() => {}} onPick={(k, m) => picked.push([k, m])} />
    );
    const { rerender } = render(ui("claude", "claude-opus-5"));
    fireEvent.click(screen.getByRole("button", { name: "Model" }));
    hover(option("Claude Fable 5.1"));
    fireEvent.click(within(option("Claude Fable 5.1")).getByRole("button", { name: /through Cursor/ }));
    expect(picked).toEqual([["acp:cursor", CURSOR_FABLE]]);
    rerender(ui("acp:cursor", CURSOR_FABLE));
    const fable = option("Claude Fable 5.1");
    expect(fable).toHaveAttribute("aria-selected", "true");
    expect(fable.querySelector(".mp-row-mark")).toHaveAttribute("data-brand", AGENT_META["acp:cursor"].icon);
    expect(within(fable).getByRole("button", { name: /through Cursor/ })).toHaveAttribute("aria-pressed", "true");
  });

  it("re-routes the model it was changed on, not the next one looked at", () => {
    mount();
    hover(option("Claude Fable 5.1"));
    fireEvent.keyDown(search(), { key: "ArrowRight" });
    fireEvent.keyDown(search(), { key: "ArrowDown" });
    fireEvent.keyDown(search(), { key: "ArrowUp" });
    expect(within(option("Claude Fable 5.1")).getByRole("button", { name: /through Cursor/ })).toHaveAttribute("aria-pressed", "true");
  });
});

describe("the long list", () => {
  it("folds the agents with nothing but a default into one group, each named by the agent", () => {
    mount({ rows: rowsFor({ agentProbe: [] }) });
    const others = screen.getByRole("group", { name: "Other agents" });
    const names = within(others).getAllByRole("option").map((o) => o.getAttribute("aria-label"));
    // Codex and Cursor say which model their default is; the rest have no name to say.
    expect(names).toEqual(expect.arrayContaining(["Codex, GPT-5.6", "Cursor, Composer", "OpenCode", "Hermes"]));
    expect(new Set(names).size).toBe(names.length);
    expect(within(others).queryAllByText("Default")).toEqual([]);
  });

  it("keeps the session's own agent leading under its own name when it lists nothing", () => {
    const rows = modelRows({ kind: "acp:openhands", model: null, canSwitchAgent: true, agentProbe: [] });
    mount({ rows, kind: "acp:openhands", model: null });
    const groups = within(screen.getByRole("listbox", { name: "Models" })).getAllByRole("group");
    expect(groups[0]).toHaveAttribute("aria-label", "OpenHands");
    expect(within(groups[0]!).getByRole("option", { name: "Default" })).toHaveAttribute("aria-selected", "true");
  });

  it("puts a star on the row under the pointer, not a column of them down the list", () => {
    const { starred } = mount();
    expect(document.querySelectorAll(".mp-star")).toHaveLength(1); // the highlighted current row's
    hover(option("Claude Sonnet 5"));
    expect(document.querySelectorAll(".mp-star")).toHaveLength(1);
    fireEvent.click(within(option("Claude Sonnet 5")).getByRole("button", { name: "Favourite Claude Sonnet 5" }));
    // Starring a model is not choosing it.
    expect(starred).toEqual([canonicalModelKey("Claude Sonnet 5")]);
    expect(dialog()).toBeInTheDocument();
  });

  it("dissolves at its ends with the app's own primitive", () => {
    mount();
    expect(screen.getByRole("listbox", { name: "Models" })).toHaveAttribute("data-dissolve");
  });
});

describe("a session that has already run", () => {
  const locked = () => rowsFor({ canSwitchAgent: false });

  it("lists only what it can still run, and says why in one line", () => {
    mount({ rows: locked() });
    const groups = within(screen.getByRole("listbox", { name: "Models" })).getAllByRole("group").map((g) => g.getAttribute("aria-label"));
    expect(groups).toEqual(["Claude"]);
    expect(document.querySelector(".mp-locked")).toHaveTextContent("This session has already run on Claude, so other agents’ models are not offered.");
    expect(document.querySelector(".mp-ways")).toBeNull();
  });

  it("explains an empty search that matched only models it can no longer reach", () => {
    mount({ rows: locked() });
    fireEvent.change(search(), { target: { value: "gpt" } });
    expect(screen.queryAllByRole("option")).toEqual([]);
    expect(document.querySelector(".mp-empty")).toHaveTextContent(/No Claude model matches “gpt” — this session has already run/);
  });
});

describe("a session that has run and can hand over", () => {
  const handing = () => rowsFor({ canSwitchAgent: false, handoff: true });
  const switching = (busy = false, fail?: string) => {
    const switched: [AgentKind, string | null][] = [];
    const switchAgent: SwitchAgent = { busy, onSwitch: async (k, m) => { if (fail) throw new Error(fail); switched.push([k, m]); } };
    return { switched, switchAgent };
  };

  it("offers every agent's models again, and says nothing is locked", () => {
    const { switchAgent } = switching();
    mount({ rows: handing(), switchAgent });
    const groups = within(screen.getByRole("listbox", { name: "Models" })).getAllByRole("group").map((g) => g.getAttribute("aria-label"));
    expect(groups).toContain("Cursor");
    expect(document.querySelector(".mp-locked")).toBeNull();
  });

  it("asks before a pick moves it to another agent, and switches only on yes", async () => {
    const { switched, switchAgent } = switching();
    const { picked } = mount({ rows: handing(), switchAgent });
    fireEvent.click(option(/^GPT-5\.5/));
    // Nothing has moved yet: the card asks, in place of the model's own.
    expect(picked).toEqual([]);
    expect(switched).toEqual([]);
    const ask = screen.getByRole("group", { name: "Switch to Cursor" });
    expect(ask).toHaveTextContent("Switch to Cursor?");
    expect(ask).toHaveTextContent("It starts fresh with a summary of this conversation.");
    expect(document.querySelector(".mp-about")).toBeNull();
    await act(async () => { fireEvent.click(within(ask).getByRole("button", { name: "Switch" })); });
    expect(switched).toEqual([["acp:cursor", "gpt-5.5"]]);
    expect(picked).toEqual([]);
    // Done: the card asks nothing more, and the picker stays open for how the new model runs.
    expect(screen.queryByRole("group", { name: "Switch to Cursor" })).toBeNull();
    expect(dialog()).toBeInTheDocument();
  });

  it("takes a model on its own agent at once, with no question", () => {
    const { switched, switchAgent } = switching();
    const { picked } = mount({ rows: handing(), switchAgent });
    fireEvent.click(option("Claude Sonnet 5"));
    expect(picked).toEqual([["claude", "claude-sonnet-5"]]);
    expect(switched).toEqual([]);
    expect(screen.queryByRole("group", { name: /^Switch to/ })).toBeNull();
  });

  it("puts the question away on a pick on its own agent, so Return no longer switches", async () => {
    const { switched, switchAgent } = switching();
    const { picked } = mount({ rows: handing(), switchAgent });
    fireEvent.click(option(/^GPT-5\.5/));
    expect(screen.getByRole("group", { name: "Switch to Cursor" })).toBeInTheDocument();
    fireEvent.click(option("Claude Sonnet 5"));
    expect(screen.queryByRole("group", { name: "Switch to Cursor" })).toBeNull();
    await act(async () => { fireEvent.keyDown(search(), { key: "Enter" }); });
    expect(switched).toEqual([]);
    expect(picked[0]).toEqual(["claude", "claude-sonnet-5"]);
  });

  it("puts a failed switch's answer away with the question on a pick on its own agent", async () => {
    let asked = 0;
    const switchAgent: SwitchAgent = { busy: false, onSwitch: async () => { asked++; throw new Error("Codex is not signed in"); } };
    mount({ rows: handing(), switchAgent });
    fireEvent.click(option(/^GPT-5\.5/));
    await act(async () => { fireEvent.click(screen.getByRole("button", { name: "Switch" })); });
    expect(screen.getByRole("group", { name: "Switch to Cursor" })).toHaveTextContent("Codex is not signed in");
    fireEvent.click(option("Claude Sonnet 5"));
    expect(screen.queryByRole("group", { name: "Switch to Cursor" })).toBeNull();
    expect(dialog()).not.toHaveTextContent("Codex is not signed in");
    await act(async () => { fireEvent.keyDown(search(), { key: "Enter" }); });
    expect(asked).toBe(1);
  });

  it("is Return twice from the keyboard, and Cancel puts the model's card back", async () => {
    const { switched, switchAgent } = switching();
    mount({ rows: handing(), switchAgent });
    fireEvent.click(option(/^GPT-5\.5/));
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    expect(screen.queryByRole("group", { name: "Switch to Cursor" })).toBeNull();
    fireEvent.keyDown(search(), { key: "Enter" });
    expect(screen.getByRole("group", { name: "Switch to Cursor" })).toBeInTheDocument();
    await act(async () => { fireEvent.keyDown(search(), { key: "Enter" }); });
    expect(switched).toEqual([["acp:cursor", "gpt-5.5"]]);
  });

  it("says what a switch is waiting on while a turn runs, and offers none", () => {
    const { switchAgent } = switching(true);
    mount({ rows: handing(), switchAgent });
    fireEvent.click(option(/^GPT-5\.5/));
    const ask = screen.getByRole("group", { name: "Switch to Cursor" });
    expect(ask).toHaveTextContent("Claude is still working. Stop the turn or let it finish, then switch.");
    expect(within(ask).getByRole("button", { name: "Switch" })).toBeDisabled();
  });

  it("keeps the question open with the server's answer when the switch fails", async () => {
    const { switchAgent } = switching(false, "Codex is not signed in");
    mount({ rows: handing(), switchAgent });
    fireEvent.click(option(/^GPT-5\.5/));
    await act(async () => { fireEvent.click(screen.getByRole("button", { name: "Switch" })); });
    expect(screen.getByRole("group", { name: "Switch to Cursor" })).toHaveTextContent("Codex is not signed in");
  });
});

describe("the account the agent runs on", () => {
  const acct = (id: string, label: string, email: string | null, signedIn: boolean | null = true): Account =>
    ({ id, kind: "claude", label, configDir: id === "default-claude" ? null : `/realm/accounts/claude/${id}`, signedIn, email, plan: null, createdAt: 0 });
  const control = (over: Partial<AccountControl> = {}) => {
    const picked: string[] = [];
    const signIns: Record<string, AgentSignIn> = {};
    const c: AccountControl = {
      accounts: [acct("default-claude", "Default", "me@example.com"), acct("work", "Work", "work@example.com")],
      current: "default-claude",
      onPick: async (id) => { picked.push(id); },
      onAdd: async () => { signIns.new = { id: "si", kind: "claude", accountId: "new", state: "browser", url: "https://example.com/oauth", detail: null }; return "new"; },
      signInOf: (id) => signIns[id], onCode: () => {}, onCancel: () => {}, onOpen: () => {},
      ...over,
    };
    return { c, picked };
  };

  const accountRow = () => screen.getByRole("group", { name: "Account" });
  const openAccounts = () => fireEvent.click(within(accountRow()).getByRole("button", { expanded: false }));

  it("is one row in the foot naming the account in force once", () => {
    const { c } = control({ current: "work" });
    mount({ account: c });
    const head = within(accountRow()).getByRole("button", { expanded: false });
    expect(head).toHaveTextContent("AccountWork");
    expect(accountRow()).toHaveTextContent(/^AccountWork$/);
    expect(accountRow().querySelector(".mp-account-well")).toHaveTextContent(/^AccountWork$/);
    expect(screen.queryByRole("listbox", { name: "Accounts" })).toBeNull();
  });

  it("marks its well open while the list is up, which is what grows it out of its row", () => {
    const { c } = control();
    mount({ account: c });
    const well = () => accountRow().querySelector(".mp-account-well")!;
    expect(well().hasAttribute("data-open")).toBe(false);
    openAccounts();
    expect(well().hasAttribute("data-open")).toBe(true);
    fireEvent.click(within(screen.getByRole("listbox", { name: "Accounts" })).getAllByRole("option")[0]!);
    expect(well().hasAttribute("data-open")).toBe(false);
  });

  it("opens in its own place to the agent's accounts, each once, the current one ticked and Add account last", () => {
    const { c } = control({ current: "work" });
    mount({ account: c });
    openAccounts();
    const list = screen.getByRole("listbox", { name: "Accounts" });
    const rows = within(list).getAllByRole("option");
    expect(rows.map((r) => r.textContent)).toEqual(["Defaultme@example.com", "Workwork@example.com"]);
    expect(rows.map((r) => r.getAttribute("aria-selected"))).toEqual(["false", "true"]);
    expect(rows.map((r) => !!r.querySelector(".mp-check"))).toEqual([false, true]);
    expect(rows.every((r) => r.className === "mp-account-row" && r.querySelector(".mp-account-name") && r.querySelector(".mp-account-email"))).toBe(true);
    expect(accountRow().querySelector(".mp-seg-label")).toBeNull();
    // The trigger gives its place to the list, so the account in force is not named a second time.
    expect(within(accountRow()).queryByRole("button", { expanded: false })).toBeNull();
    expect(accountRow().textContent!.match(/work@example\.com/g)).toHaveLength(1);
    const buttons = within(list).getAllByRole("button");
    expect(buttons[buttons.length - 1]).toHaveTextContent("Add account…");
  });

  it("gives the CLI's own account the email its CLI is signed in as", () => {
    const { c } = control({ current: "work", accounts: [acct("default-claude", "Default", "carlton@example.com"), acct("work", "Work", "work@example.com")] });
    mount({ account: c });
    openAccounts();
    const rows = within(screen.getByRole("listbox", { name: "Accounts" })).getAllByRole("option");
    expect(rows.map((r) => r.querySelector(".mp-account-email")?.textContent)).toEqual(["carlton@example.com", "work@example.com"]);
    expect(rows[0]).toHaveTextContent(/^Defaultcarlton@example\.com$/);
  });

  it("says the CLI's own account is the CLI's sign-in while it has no email, on the same row as the rest", () => {
    const { c } = control({ current: "work", accounts: [acct("default-claude", "Default", null), acct("work", "Work", "work@example.com")] });
    mount({ account: c });
    openAccounts();
    const rows = within(screen.getByRole("listbox", { name: "Accounts" })).getAllByRole("option");
    expect(rows.map((r) => r.textContent)).toEqual(["DefaultCLI sign-in", "Workwork@example.com"]);
    expect(rows.map((r) => r.querySelector(".mp-account-email")?.textContent)).toEqual(["CLI sign-in", "work@example.com"]);
    expect(rows.map((r) => !!r.querySelector(".mp-check"))).toEqual([false, true]);
  });

  it("puts the list away on a press elsewhere in the picker", () => {
    const { c } = control();
    mount({ account: c });
    openAccounts();
    fireEvent.pointerDown(screen.getByPlaceholderText("Search models"));
    expect(screen.queryByRole("listbox", { name: "Accounts" })).toBeNull();
    expect(within(accountRow()).getByRole("button", { expanded: false })).toHaveTextContent("Default");
  });

  it("moves the session to the account picked, and says a signed-out one is", async () => {
    const { c, picked } = control({ accounts: [acct("default-claude", "Default", null), acct("work", "Work", null, false)] });
    mount({ account: c });
    openAccounts();
    const work = screen.getByRole("option", { name: /Work/ });
    expect(work).toHaveTextContent("Signed out");
    await act(async () => { fireEvent.click(work); });
    expect(picked).toEqual(["work"]);
    expect(screen.queryByRole("listbox", { name: "Accounts" })).toBeNull();
  });

  it("starts an account's sign-in on the spot, and follows it in one panel in the account's place", async () => {
    const { c } = control();
    mount({ account: c });
    openAccounts();
    await act(async () => { fireEvent.click(screen.getByRole("button", { name: "Add account…" })); });
    const panel = accountRow().querySelector(".account-signin")!;
    expect(panel).toHaveTextContent("Finish signing in to the new account in your browser.");
    expect(panel.querySelector(".shimmer-text")).toHaveTextContent("Finish signing in");
    expect(panel.querySelector(".spinner")).toBeNull();
    expect(within(accountRow()).queryByRole("button", { expanded: false })).toBeNull();
    expect(within(panel as HTMLElement).getAllByRole("button").map((b) => b.textContent)).toEqual(["Open again", "Cancel"]);
  });

  it("asks for the page's code in the panel, Continue beside Cancel, and sends it", async () => {
    const codes: string[] = [];
    const signIns: Record<string, AgentSignIn> = {};
    const { c } = control({
      onAdd: async () => { signIns.new = { id: "si", kind: "claude", accountId: "new", state: "code", url: "https://example.com/oauth", detail: null }; return "new"; },
      signInOf: (id) => signIns[id], onCode: (_id, code) => { codes.push(code); },
    });
    mount({ account: c });
    openAccounts();
    await act(async () => { fireEvent.click(screen.getByRole("button", { name: "Add account…" })); });
    const panel = accountRow().querySelector<HTMLElement>(".account-signin")!;
    expect(within(panel).getAllByRole("button").map((b) => b.textContent)).toEqual(["Open again", "Cancel", "Continue"]);
    expect(within(panel).getByRole("button", { name: "Continue" })).toBeDisabled();
    fireEvent.change(within(panel).getByRole("textbox", { name: "Code from the sign-in page" }), { target: { value: " abc#123 " } });
    fireEvent.click(within(panel).getByRole("button", { name: "Continue" }));
    expect(codes).toEqual(["abc#123"]);
  });

  it("keeps a refusal on the row it answers", async () => {
    const { c } = control({ onPick: async () => { throw new Error("Claude is still working on this turn. Stop it or let it finish, then switch accounts."); } });
    mount({ account: c });
    openAccounts();
    await act(async () => { fireEvent.click(screen.getByRole("option", { name: /Work/ })); });
    expect(document.querySelector(".mp-account-note")).toHaveTextContent(/still working/);
  });
});

describe("the tooltip on a row", () => {
  it("names the context and API price, with who bills for the harness", () => {
    const key = canonicalModelKey("Claude Opus 5");
    mount({ info: { [key]: { key, label: "Claude Opus 5", vendor: "Anthropic", priceIn: 5, priceOut: 25, context: 200_000, efforts: [], blurb: null } } });
    const opus = option("Claude Opus 5");
    expect(opus.getAttribute("title")).toContain("200K context · $5 in · $25 out per Mtok");
    expect(opus.getAttribute("title")).toMatch(/Claude subscription/);
    // The context is also the row's own word, at its end.
    expect(opus.querySelector(".meta")).toHaveTextContent("200K");
  });

  it("is plain text: a harness's commands are not marked up in it", () => {
    const rows = modelRows({ kind: "acp:openhands", model: null, canSwitchAgent: true, agentProbe: [] });
    mount({ rows, kind: "acp:openhands", model: null });
    const row = screen.getAllByRole("option")[0]!;
    expect(row.getAttribute("title")).toContain("openhands");
    expect(row.getAttribute("title")).not.toContain("`");
  });
});

describe("a harness's setup step", () => {
  const needing = () => rowsFor({ agentProbe: [probe("acp:cursor", cursorCatalog), hermesExited] });
  const hermes = () => mount({ rows: modelRows({ kind: "acp:hermes", model: null, canSwitchAgent: true, agentProbe: [hermesExited] }), kind: "acp:hermes", model: null });
  const setup = AGENT_SETUP["acp:hermes"]!;

  it("says the step in words and puts the command under it to copy", () => {
    const writeText = vi.fn(async () => {});
    Object.defineProperty(navigator, "clipboard", { value: { writeText }, configurable: true });
    hermes();
    const about = document.querySelector<HTMLElement>(".mp-about")!;
    const note = about.querySelector(".mp-about-note")!;
    expect(note).toHaveTextContent(setup.note.replace(/`/g, ""));
    expect(note).not.toHaveTextContent(AGENT_NOTES["acp:hermes"].limits);
    expect(within(about).getByText(setup.command).tagName).toBe("CODE");
    fireEvent.click(within(about).getByRole("button", { name: "Copy command" }));
    expect(writeText).toHaveBeenCalledWith(setup.command);
    // The row's tooltip says the step and the standing limit both.
    const row = option(/^Default/);
    expect(row.getAttribute("title")).toContain(setup.note.replace(/`/g, ""));
    expect(row.getAttribute("title")).toContain(AGENT_NOTES["acp:hermes"].limits);
  });

  it("puts the command's copy on the highlighted row, and a click there picks nothing", () => {
    const writeText = vi.fn(async () => {});
    Object.defineProperty(navigator, "clipboard", { value: { writeText }, configurable: true });
    const { picked } = mount({ rows: needing() });
    expect(document.querySelector(".mp-copy")).toBeNull();
    hover(option(/^Hermes/));
    const copy = within(option(/^Hermes/)).getByRole("button", { name: "Copy setup command" });
    expect(copy).toHaveAttribute("title", `Copy ${setup.command}`);
    fireEvent.click(copy);
    expect(writeText).toHaveBeenCalledWith(setup.command);
    expect(picked).toEqual([]);
    expect(search()).toHaveFocus();
    hover(option("Claude Opus 5"));
    expect(document.querySelector(".mp-copy")).toBeNull();
  });

  it("keeps one strip, empty, for every highlight while a listed row needs setup", () => {
    mount({ rows: needing() });
    // Opened on the current model, which needs none, with a Hermes listed that does.
    const strip = document.querySelector(".mp-about")!;
    expect(strip).toBeEmptyDOMElement();
    hover(option(/^Hermes/));
    expect(document.querySelector(".mp-about")).toBe(strip);
    expect(strip.querySelector(".mp-about-note")).not.toBeNull();
    hover(option("Claude Opus 5"));
    expect(document.querySelector(".mp-about")).toBe(strip);
    expect(strip).toBeEmptyDOMElement();
  });

  it("draws no strip where no listed row needs setup", () => {
    mount({ rows: needing() });
    expect(document.querySelector(".mp-about")).not.toBeNull();
    fireEvent.change(search(), { target: { value: "Opus 5" } });
    expect(document.querySelector(".mp-about")).toBeNull();
  });

  it("reserves nothing for a Hermes that is unprobed, set up, timed out or not installed", () => {
    const probes: AgentProbe[][] = [
      [],
      [probe("acp:hermes", [{ id: "auto:x", label: "Hermes X" }])],
      [{ ...probe("acp:hermes", null), loggedIn: null }],
      [{ ...probe("acp:hermes", null), available: false, loggedIn: null, reason: "not on PATH" }],
    ];
    for (const p of probes) {
      mount({ rows: rowsFor({ agentProbe: [probe("acp:cursor", cursorCatalog), ...p] }) });
      expect(document.querySelector(".mp-about")).toBeNull();
      cleanup();
    }
  });

  it("decides the strip's room once per visit, so a probe that lands while it is open moves nothing", async () => {
    const ui = (rows: ModelRow[]) => <ModelPicker kind="claude" model="claude-opus-5" agentProbe={[]} rows={rows} info={{}} onToggleFavorite={() => {}} onPick={() => {}} />;
    const { rerender } = render(ui(rowsFor()));
    fireEvent.click(screen.getByRole("button", { name: "Model" }));
    rerender(ui(needing()));
    expect(document.querySelector(".mp-about")).toBeNull();
    hover(option(/^Hermes/));
    expect(document.querySelector(".mp-about")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Model" }));
    await exited();
    fireEvent.click(screen.getByRole("button", { name: "Model" }));
    expect(document.querySelector(".mp-about")).not.toBeNull();
  });

  it("gives the keyboard back to the search when the strip's Copy it was on goes", () => {
    mount({ rows: needing() });
    hover(option(/^Hermes/));
    within(document.querySelector<HTMLElement>(".mp-about")!).getByRole("button", { name: "Copy command" }).focus();
    hover(option("Claude Opus 5"));
    expect(search()).toHaveFocus();
  });
});

describe("the pointer", () => {
  it("takes the highlight only once it moves, and never scrolls a row it lit", () => {
    mount();
    const sonnet = option("Claude Sonnet 5");
    fireEvent.mouseMove(sonnet, { screenX: 10, screenY: 10 });
    expect(active()).toBe(option("Claude Opus 5"));
    fireEvent.mouseMove(sonnet, { screenX: 12, screenY: 10 });
    expect(active()).toBe(sonnet);
    expect(scrolled).not.toContain(sonnet.id);
  });

  it("ignores a pointer that only rests, however many events it sends", () => {
    mount();
    const sonnet = option("Claude Sonnet 5");
    fireEvent.mouseMove(sonnet, { screenX: 10, screenY: 10 });
    fireEvent.mouseMove(sonnet, { screenX: 10, screenY: 10 });
    expect(active()).toBe(option("Claude Opus 5"));
  });

  it("hands the highlight back to the keyboard, which scrolls it into view", () => {
    mount();
    const sonnet = option("Claude Sonnet 5");
    hover(sonnet);
    fireEvent.keyDown(search(), { key: "ArrowDown" });
    const next = active()!;
    expect(next).not.toBe(sonnet);
    expect(scrolled.at(-1)).toBe(next.id);
    fireEvent.keyDown(search(), { key: "ArrowUp" });
    expect(active()).toBe(sonnet);
    expect(scrolled.at(-1)).toBe(sonnet.id);
  });
});

describe("where it opens", () => {
  it("is never taller than the roomier side of its chip, so it opens whole beside it", () => {
    /* A brand-new session's prompter sits mid-window. With 300px above the chip and 440px below,
       neither held the whole list, and the picker landed on its own chip or ran off the window. */
    const real = HTMLElement.prototype.getBoundingClientRect;
    vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(function (this: HTMLElement) {
      return this.getAttribute("aria-label") === "Model" ? new DOMRect(900, 300, 140, 28) : real.call(this);
    });
    vi.spyOn(window, "innerHeight", "get").mockReturnValue(768);
    mount();
    expect(dialog()!.style.maxHeight).toBe(`${768 - 328 - 10}px`);
  });
});

describe("how it runs", () => {
  const LEVELS = [{ id: "low", label: "Low" }, { id: "medium", label: "Medium" }, { id: "high", label: "High" }];
  /** An effort control over three levels, recording what it is asked to become. */
  const control = (value: string | null, defaultId: string | null = "medium") => {
    const asked: (string | null)[] = [];
    return { asked, effort: { levels: LEVELS, value, defaultId, onChange: (id: string | null) => asked.push(id) } as EffortControl };
  };
  const track = () => screen.getByRole("slider", { name: "Effort" });
  const fastMode = (over: Partial<FastMode> = {}): FastMode => ({ on: false, state: null, reason: null, requested: null, onChange: () => {},
    availability: { state: "unknown" }, tip: "Fast mode: faster responses, at a higher cost.", ...over });

  it("scales every effect by one energy level: still to Medium, High glows, Extra high sparks, Max, Ultra", () => {
    /* THE MUTANTS: a level that does not set its class (the CSS half never answers it), or one whose
       energy is off by a step (the canvas sparks at the wrong level). Energy is what effort-charge.ts
       eases toward, so it is read here off the track. */
    const ALL = ["low", "medium", "high", "xhigh", "max", "ultra"].map((id) => ({ id, label: id }));
    const expected: Record<string, [string, string]> = {
      low: ["lv-calm", "0"], medium: ["lv-calm", "0"], high: ["lv-high", "1"], xhigh: ["lv-xhigh", "1.4"], max: ["lv-max", "2"], ultra: ["lv-ultra", "3"],
    };
    for (const [id, [cls, energy]] of Object.entries(expected)) {
      mount({ effort: { levels: ALL, value: id, defaultId: "medium", onChange: () => {} } });
      expect(track()).toHaveClass(cls);
      expect(track()).toHaveAttribute("data-energy", energy);
      expect(track()).toHaveAttribute("data-effort", id);
      // The energy canvas is mounted only where it throws something off (Extra high and up), and the
      // spectrum only at Ultra.
      expect(track().querySelectorAll('canvas[data-fx="energy"]')).toHaveLength(["xhigh", "max", "ultra"].includes(id) ? 1 : 0);
      expect(track().querySelectorAll('canvas[data-fx="spectrum"]')).toHaveLength(id === "ultra" ? 1 : 0);
      // Inside the effort section, which clips the sparks at the card's edge (styles.test.ts).
      expect(track().closest(".eff")).not.toBeNull();
      cleanup();
    }
  });

  it("lights only the level's word on the chip: no fill, glow, ring or sparks at any level", () => {
    const LV = ["high", "xhigh", "max", "ultra"].map((id) => ({ id, label: id === "xhigh" ? "Extra high" : id[0]!.toUpperCase() + id.slice(1) }));
    const chipAt = (value: string, on = false) => (
      <ModelPicker kind="claude" model="claude-opus-5" agentProbe={[]} effort={{ levels: LV, value, defaultId: "high", onChange: () => {} }} rows={rowsFor()} info={{}}
        onToggleFavorite={() => {}} onPick={() => {}} fast={fastMode({ on })} />
    );
    const chip = () => screen.getByRole("button", { name: "Model" });
    const effects = "canvas, .rim, .rglow, .scan, .clip";
    const { rerender } = render(chipAt("high"));
    for (const [value, on] of [["xhigh", false], ["max", false], ["ultra", true]] as const) {
      rerender(chipAt(value, on));
      // THE MUTANTS: the chip given its level or fast class back (each drew a fill or a glow), or any effect layer.
      expect(chip().className, value).toBe("chip-base ghost-chip model-chip");
      expect(chip().querySelector(effects), value).toBeNull();
    }
    // Max's light and Ultra's spectrum are on the word inside the suffix, never on the suffix, whose dot stays plain.
    rerender(chipAt("max"));
    expect(chip().querySelector(".chip-effort")).not.toHaveClass("shimmer");
    expect(chip().querySelector(".chip-effort > .shimmer")).toHaveTextContent("Max");
    rerender(chipAt("ultra", true));
    expect(chip().querySelector(".chip-effort")).not.toHaveClass("rainbow-text");
    expect(chip().querySelector(".chip-effort > .rainbow-text")).toHaveTextContent("Ultra");
    expect(chip().querySelector(".chip-fast")).toHaveClass("rb");
    rerender(chipAt("high"));
    expect(chip().querySelector(".chip-effort")!.children).toHaveLength(0);
  });

  it("leaves nothing drawing when the level drops from Max to Medium", () => {
    /* The owner, 12-04: switched from Max down to Medium, the wind and the particles kept going. THE
       MUTANTS: a canvas taken out without leaving the shared loop, the track keeping its energy canvas
       below Extra high, or the loop's booked frame left running once nothing is on it. */
    const ctx: unknown = new Proxy(function () {}, { get: () => ctx, apply: () => ctx, set: () => true });
    vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue(ctx as CanvasRenderingContext2D);
    let booked = 0;
    vi.spyOn(window, "requestAnimationFrame").mockImplementation(() => ++booked);
    const cancel = vi.spyOn(window, "cancelAnimationFrame").mockImplementation(() => {});
    const LV = ["medium", "high", "xhigh", "max"].map((id) => ({ id, label: id }));
    const ui = (value: string) => <ModelPicker kind="claude" model="claude-opus-5" agentProbe={[]} effort={{ levels: LV, value, defaultId: "medium", onChange: () => {} }}
      rows={rowsFor()} info={{}} onToggleFavorite={() => {}} onPick={() => {}} />;
    const { rerender } = render(ui("max"));
    fireEvent.click(screen.getByRole("button", { name: "Model" }));
    // The track's energy, under one booked frame; the chip draws nothing of its own.
    expect(liveFx()).toEqual({ canvases: 1, looping: true });
    rerender(ui("medium"));
    expect(document.querySelectorAll("canvas")).toHaveLength(0);
    expect(liveFx()).toEqual({ canvases: 0, looping: false });
    expect(cancel).toHaveBeenCalledWith(booked);
  });

  it("charges the bolt and runs a glint along the track when fast mode goes on, and is quiet when it goes off", () => {
    const LEVELS3 = LEVELS;
    const effort = { levels: LEVELS3, value: "medium", defaultId: "medium", onChange: () => {} } as EffortControl;
    const ui = (on: boolean) => <ModelPicker kind="claude" model="claude-opus-5" agentProbe={[]} effort={effort} rows={rowsFor()} info={{}}
      onToggleFavorite={() => {}} onPick={() => {}} fast={fastMode({ on })} />;
    const { rerender } = render(ui(false));
    fireEvent.click(screen.getByRole("button", { name: "Model" }));
    const bolt = document.querySelector(".mp-bolt")!;
    expect(bolt).not.toHaveAttribute("data-charge");
    expect(document.querySelector(".mp-track-glint")).toBeNull();
    rerender(ui(true));
    expect(bolt).toHaveAttribute("data-charge");
    expect(document.querySelectorAll(".mp-track-glint")).toHaveLength(1);
    const end = new Event("animationend", { bubbles: true });
    Object.defineProperty(end, "animationName", { value: "rl-bolt-charge" });
    bolt.dispatchEvent(end);
    expect(bolt).not.toHaveAttribute("data-charge");
    // Off is quiet: no charge, and no second pass mounted.
    rerender(ui(false));
    expect(bolt).not.toHaveAttribute("data-charge");
    const pass = document.querySelector(".mp-track-glint");
    rerender(ui(true));
    // On again is a fresh pass — keyed by the count, so the finished one is not merely replayed.
    expect(document.querySelector(".mp-track-glint")).not.toBe(pass);
  });

  it("names the level in force over the model it is for, and puts a dot for every level on the track", () => {
    mount({ effort: control(null).effort });
    expect(document.querySelector(".mp-run-level")).toHaveTextContent(/^Medium$/); // the model's default, by name
    expect(track()).toHaveAttribute("aria-valuenow", "1");
    expect(track()).toHaveAttribute("aria-valuetext", "Medium");
    expect(track().querySelectorAll(".mp-track-dot")).toHaveLength(3);
    expect(track().querySelector(".mp-track-knob")).not.toBeNull();
    // …and the chip names the same level.
    expect(screen.getByRole("button", { name: "Model" }).querySelector(".chip-effort")).toHaveTextContent("Medium");
  });

  it("steps a level with ←/→ and goes to the ends with Home and End, in place", async () => {
    const { asked, effort } = control("medium");
    mount({ effort });
    fireEvent.keyDown(track(), { key: "ArrowRight" });
    fireEvent.keyDown(track(), { key: "ArrowLeft" });
    fireEvent.keyDown(track(), { key: "End" });
    fireEvent.keyDown(track(), { key: "Home" });
    expect(asked).toEqual(["high", "low", "high", "low"]);
    // Past the exit window, not just the key: a closing popover is still in the DOM for its fade.
    await exited();
    expect(dialog()).toBeInTheDocument();
    expect(dialog()).not.toHaveClass("leave");
  });

  it("lands a press on the nearest dot", () => {
    const { asked, effort } = control("low");
    mount({ effort });
    const real = HTMLElement.prototype.getBoundingClientRect;
    vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(function (this: HTMLElement) {
      return this.classList.contains("mp-track") ? new DOMRect(100, 0, 200, 22) : real.call(this);
    });
    // The run is inset by half the track's height: 111 to 289, so 270 is nearest the last dot. jsdom
    // has no PointerEvent, so the coordinate is set on the event it does build.
    const press = createEvent.pointerDown(track(), { pointerId: 1 });
    Object.defineProperty(press, "clientX", { value: 270 });
    fireEvent(track(), press);
    expect(asked).toEqual(["high"]);
  });

  it("offers the way back to the model's default only once the level has been moved off it", () => {
    const moved = control("high");
    mount({ effort: moved.effort });
    const reset = screen.getByRole("button", { name: "Reset effort" });
    expect(reset.getAttribute("title")).toBe("Back to Opus 5’s default, Medium");
    fireEvent.click(reset);
    expect(moved.asked).toEqual([null]);
    cleanup();
    mount({ effort: control(null).effort });
    expect(screen.queryByRole("button", { name: "Reset effort" })).toBeNull();
    cleanup();
    mount({ effort: control("medium").effort }); // asked for, but it IS the default
    expect(screen.queryByRole("button", { name: "Reset effort" })).toBeNull();
  });

  it("puts no knob on a level nobody chose and the harness never named", () => {
    const { asked, effort } = control(null, null);
    mount({ effort });
    expect(document.querySelector(".mp-run-level")).toHaveTextContent(/^Default$/);
    expect(track().querySelector(".mp-track-knob")).toBeNull();
    fireEvent.keyDown(track(), { key: "ArrowRight" });
    expect(asked).toEqual(["low"]);
  });

  it("shows the level a session asked for under another model as what actually runs here", () => {
    // `max`, set under a Claude model, is no level of this one's: the default runs, so that is shown.
    mount({ effort: control("max").effort });
    expect(track()).toHaveAttribute("aria-valuetext", "Medium");
  });

  it("draws no track where the harness takes no level", () => {
    mount({ fast: fastMode() });
    expect(screen.queryByRole("slider", { name: "Effort" })).toBeNull();
    expect(document.querySelector(".mp-run-level")).toBeNull();
    expect(screen.getByRole("button", { name: "Fast mode" })).toBeInTheDocument();
  });

  it("draws no foot at all where the harness takes neither", () => {
    mount();
    expect(document.querySelector(".mp-foot")).toBeNull();
  });

  it("keeps the picker open on a folded chip's choice, a setting on the card like the rest", async () => {
    const chosen: string[] = [];
    mount({ overflow: [{ label: "Permissions", items: [{ label: "Accept edits", onSelect: () => chosen.push("acceptEdits") }] }] });
    fireEvent.click(within(screen.getByRole("group", { name: "Permissions" })).getByRole("button", { name: "Accept edits" }));
    expect(chosen).toEqual(["acceptEdits"]);
    await exited();
    expect(dialog()).not.toHaveClass("leave");
  });

  it("steps the level of a model just picked with ←/→ in the search, until the highlight moves on", () => {
    /* After Enter the keyboard is still in the search field; the level is the next thing it sets.
       THE MUTANTS: ←/→ left to the caret after a pick, or still stepping once ↓ is walking the list. */
    const { asked, effort } = control("medium");
    mount({ effort });
    fireEvent.keyDown(search(), { key: "ArrowRight" });
    expect(asked).toEqual([]); // before a pick they are the caret's, as they always were
    fireEvent.keyDown(search(), { key: "ArrowDown" });
    fireEvent.keyDown(search(), { key: "Enter" });
    expect(fireEvent.keyDown(search(), { key: "ArrowRight" })).toBe(false);
    fireEvent.keyDown(search(), { key: "ArrowLeft" });
    expect(asked).toEqual(["high", "low"]);
    fireEvent.keyDown(search(), { key: "ArrowDown" });
    expect(fireEvent.keyDown(search(), { key: "ArrowRight" })).toBe(true);
    expect(asked).toEqual(["high", "low"]);
  });

  it("walks the harnesses again, not the level, once the search changes after a pick", () => {
    const { asked, effort } = control("medium");
    mount({ effort });
    fireEvent.click(option("Claude Sonnet 5"));
    fireEvent.change(search(), { target: { value: "fable 5.1" } });
    fireEvent.keyDown(search(), { key: "ArrowRight" });
    expect(asked).toEqual([]);
    expect(within(option("Claude Fable 5.1")).getByRole("button", { name: /through Cursor/ })).toHaveAttribute("aria-pressed", "true");
  });

  it("puts fast mode beside the level as a bolt, with what it buys as its tooltip, and keeps the picker open", async () => {
    const flips: boolean[] = [];
    mount({ effort: control(null).effort, fast: fastMode({ availability: { state: "offered", source: "catalog" }, onChange: (on) => flips.push(on) }) });
    const bolt = screen.getByRole("button", { name: "Fast mode" });
    expect(bolt).toHaveAttribute("aria-pressed", "false");
    expect(bolt.getAttribute("title")).toBe("Fast mode: faster responses, at a higher cost.");
    fireEvent.click(bolt);
    expect(flips).toEqual([true]);
    await exited();
    expect(dialog()).toBeInTheDocument();
    expect(dialog()).not.toHaveClass("leave");
  });

  it("does not press a bolt on a model that cannot run it", () => {
    const flips: boolean[] = [];
    mount({ fast: fastMode({ on: true, availability: { state: "unavailable", source: "catalog", alternatives: ["Opus 5.5"] }, onChange: (on) => flips.push(on) }) });
    const bolt = screen.getByRole("button", { name: "Fast mode" });
    expect(bolt).toHaveAttribute("aria-disabled", "true");
    expect(bolt).toHaveAttribute("aria-pressed", "false");
    fireEvent.click(bolt);
    expect(flips).toEqual([]);
    // Asked for on a model that cannot: the line says so, and which can.
    expect(document.querySelector(".mp-fast-note")).toHaveTextContent("Fast mode isn’t offered on Opus 5 — Opus 5.5 offers it.");
  });
});

