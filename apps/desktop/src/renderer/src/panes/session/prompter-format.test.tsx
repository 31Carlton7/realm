import { describe, expect, it } from "vitest";
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { SETTING_FORMAT_AS_YOU_TYPE } from "@realm/contracts";
import { StoreContext, createAppStore } from "../../state/store";
import { fakeApi, item, session, skillRow } from "../../state/store.test-fakes";
import { GeneralTab } from "../settings/GeneralTab";
import { formatCommandFor } from "./draft-keys";
import { box, boxValue, clickAt, selectIn, selection, typeAt } from "./prompter-box.test-helpers";
import { SessionPane } from "./SessionPane";
import { reduceAll } from "./transcript-model";

/**
 * Format as you type: the rich box in the prompter's place, behind a setting that is off unless the
 * person turns it on. These hold the setting, the keys the prompter gives the rich box (Enter in a
 * code block, the three formatting keys), and the swap with a draft open.
 */
/** `rich` sets the setting over what boot read; null leaves boot's answer. */
async function mount({ rich = true as boolean | null, submitKey = "enter" as "enter" | "cmdEnter", settings = {} as Record<string, unknown> } = {}) {
  const api = fakeApi({
    sessions: [session("se1", "s1", { status: "idle", agentKind: "claude" })],
    items: { s1: [item("i9", "s1", { kind: "session", refId: "se1", title: "s" })] },
    skills: { s1: [skillRow("mac")] },
    settings,
  });
  const store = createAppStore(api);
  await store.getState().boot();
  store.setState({ sessionStatus: { se1: "idle" }, transcripts: { se1: { lastSeq: 0, t: reduceAll([]) } }, submitKey, ...(rich === null ? {} : { formatAsYouType: rich }) });
  render(
    <StoreContext.Provider value={store}>
      <SessionPane item={item("i9", "s1", { kind: "session", refId: "se1", title: "s" })} visible />
    </StoreContext.Provider>,
  );
  await waitFor(() => expect(store.getState().spaceSkills.s1).toBeTruthy());
  await act(async () => { await new Promise((res) => setTimeout(res, 1)); });
  return { api, store };
}

const MOD = /Mac/.test(navigator.platform) ? { metaKey: true } : { ctrlKey: true };
const isRich = () => box().getAttribute("contenteditable") === "true";

describe("the Format as you type setting", () => {
  it("is off unless it was turned on, and off the prompter is the textarea", async () => {
    const { store } = await mount({ rich: null });
    expect(store.getState().formatAsYouType).toBe(false);
    expect(box()).toBeInstanceOf(HTMLTextAreaElement);
    expect(document.querySelector(".composer-highlight")).not.toBeNull();
  });

  it("is read back as stored, and on the prompter is the rich box", async () => {
    const { store } = await mount({ rich: null, settings: { [SETTING_FORMAT_AS_YOU_TYPE]: true } });
    expect(store.getState().formatAsYouType).toBe(true);
    expect(isRich()).toBe(true);
    expect(document.querySelector(".composer-highlight")).toBeNull();
  });

  it("is a switch beside the send key that stores what it is set to", async () => {
    const api = fakeApi({});
    const store = createAppStore(api);
    await store.getState().boot();
    render(<StoreContext.Provider value={store}><GeneralTab /></StoreContext.Provider>);
    const toggle = screen.getByRole("switch", { name: "Format as you type" });
    expect(toggle).not.toBeChecked();
    fireEvent.click(toggle);
    await waitFor(() => expect(api.calls).toContain(`setSetting:${SETTING_FORMAT_AS_YOU_TYPE}=true`));
    expect(store.getState().formatAsYouType).toBe(true);
  });

  it("follows an agent's settings_set like the send key does", async () => {
    const { store } = await mount({ rich: false });
    act(() => store.getState().applySettingChanged({ key: SETTING_FORMAT_AS_YOU_TYPE, value: true }));
    expect(isRich()).toBe(true);
  });

  it("keeps the draft, the caret and the keyboard when it changes with a draft open", async () => {
    const { store } = await mount({ rich: false });
    typeAt("> quoted\nmine", 3);
    box().focus();
    act(() => store.setState({ formatAsYouType: true }));
    expect(isRich()).toBe(true);
    expect(boxValue()).toBe("> quoted\nmine");
    expect(selection()).toEqual([3, 3]);
    expect(box().contains(document.activeElement)).toBe(true);
    selectIn(10);
    act(() => store.setState({ formatAsYouType: false }));
    expect(box()).toBeInstanceOf(HTMLTextAreaElement);
    expect(boxValue()).toBe("> quoted\nmine");
    expect(selection()).toEqual([10, 10]);
    expect(document.activeElement).toBe(box());
    expect(store.getState().drafts.se1).toBe("> quoted\nmine");
  });
});

describe("Enter in the rich box", () => {
  const fence = "```ts\nconst a = 1;\n```";

  it("makes a new line inside a code block, where plain Enter would send", async () => {
    const { api, store } = await mount();
    typeAt(fence, 18);
    expect(fireEvent.keyDown(box(), { key: "Enter" })).toBe(false);
    expect(store.getState().drafts.se1).toBe("```ts\nconst a = 1;\n\n```");
    expect(api.sent).toEqual([]);
  });

  it("still sends on ⌘↵ from inside a code block, the whole fence as typed", async () => {
    const { api } = await mount();
    typeAt(fence, 18);
    fireEvent.keyDown(box(), { key: "Enter", ...MOD });
    await waitFor(() => expect(api.sent).toHaveLength(1));
    expect(api.sent[0]!.text).toBe(fence);
  });

  it("opens the block on Enter after a fence, rather than sending the fence", async () => {
    const { api, store } = await mount();
    typeAt("```ts");
    expect(fireEvent.keyDown(box(), { key: "Enter" })).toBe(false);
    expect(document.querySelector(".composer-rich .cr-code")).not.toBeNull();
    expect(api.sent).toEqual([]);
    expect(store.getState().drafts.se1).toMatch(/^```ts\n/);
  });

  it("sends on plain Enter outside a code block", async () => {
    const { api } = await mount();
    typeAt(`${fence}\nafter`);
    fireEvent.keyDown(box(), { key: "Enter" });
    await waitFor(() => expect(api.sent).toHaveLength(1));
    expect(api.sent[0]!.text).toBe(`${fence}\nafter`);
  });

  it.each(["enter", "cmdEnter"] as const)("makes a line on Shift+Enter in a code block when %s sends", async (submitKey) => {
    const { api, store } = await mount({ submitKey });
    typeAt(fence, 18);
    fireEvent.keyDown(box(), { key: "Enter", shiftKey: true });
    expect(store.getState().drafts.se1).toBe("```ts\nconst a = 1;\n\n```");
    expect(api.sent).toEqual([]);
  });

  it("leaves a list inside a code block to the code: no bullet carried on, no indent on Tab", async () => {
    const { store } = await mount({ submitKey: "cmdEnter" });
    const listed = "```\n- one\n```";
    typeAt(listed, 9);
    fireEvent.keyDown(box(), { key: "Enter" });
    expect(store.getState().drafts.se1).toBe("```\n- one\n\n```");
    typeAt(listed, 9);
    fireEvent.keyDown(box(), { key: "Tab" });
    expect(store.getState().drafts.se1).toBe(listed);
    // Out of the block, the same list keys still act.
    typeAt("- one");
    fireEvent.keyDown(box(), { key: "Enter" });
    expect(store.getState().drafts.se1).toBe("- one\n- ");
  });
});

describe("the formatting keys", () => {
  it("reads ⌘ on the Mac and Ctrl elsewhere, off the physical key", () => {
    const e = (code: string, mods: Partial<KeyboardEvent>) => ({ code, metaKey: false, ctrlKey: false, altKey: false, shiftKey: false, ...mods });
    expect(formatCommandFor(e("KeyE", { metaKey: true }), true)).toBe("inlineCode");
    expect(formatCommandFor(e("KeyC", { metaKey: true, altKey: true }), true)).toBe("codeBlock");
    expect(formatCommandFor(e("KeyB", { metaKey: true, shiftKey: true }), true)).toBe("quote");
    expect(formatCommandFor(e("KeyE", { ctrlKey: true }), true)).toBeNull();
    expect(formatCommandFor(e("KeyE", { ctrlKey: true }), false)).toBe("inlineCode");
    expect(formatCommandFor(e("KeyE", { metaKey: true }), false)).toBeNull();
    expect(formatCommandFor(e("KeyE", { metaKey: true, shiftKey: true }), true)).toBeNull();
    expect(formatCommandFor(e("KeyC", { metaKey: true }), true)).toBeNull();
  });

  it("make inline code, a code block and a quote of the selection, each sent as markdown", async () => {
    const { store } = await mount();
    typeAt("make this code");
    selectIn(5, 9);
    expect(fireEvent.keyDown(box(), { key: "e", code: "KeyE", ...MOD })).toBe(false);
    expect(store.getState().drafts.se1).toBe("make `this` code");

    typeAt("const a = 1;", 3);
    fireEvent.keyDown(box(), { key: "ç", code: "KeyC", altKey: true, ...MOD });
    expect(store.getState().drafts.se1).toBe("```\nconst a = 1;\n```");

    typeAt("said so", 2);
    fireEvent.keyDown(box(), { key: "B", code: "KeyB", shiftKey: true, ...MOD });
    expect(store.getState().drafts.se1).toBe("> said so");
  });

  it("are not taken from the textarea, so ⌘E stays find's there", async () => {
    const { store } = await mount({ rich: false });
    typeAt("make this code");
    selectIn(5, 9);
    expect(fireEvent.keyDown(box(), { key: "e", code: "KeyE", ...MOD })).toBe(true);
    expect(store.getState().drafts.se1).toBe("make this code");
  });
});

describe("what the rich box paints", () => {
  /** Each painted chip as [its offset, the characters it covers], read off the box. */
  const chipRuns = () => {
    const runs = new Map<string, string>();
    for (const el of box().querySelectorAll<HTMLElement>("[data-chip]")) runs.set(el.dataset.chip!, (runs.get(el.dataset.chip!) ?? "") + el.textContent);
    return [...runs];
  };

  it("paints each chip over exactly its own characters, at its own offset in the draft", async () => {
    await mount();
    typeAt('> see @mac and make @[button "Sign in"] blue\nthen /goal');
    // The quote's marker is hidden, but the offsets are the markdown's: what a click, ⌫ and the × act on.
    expect(chipRuns()).toEqual([["6", "@mac"], ["20", '@[button "Sign in"]']]);
    expect(box().querySelector('[data-chip="20"]')).toHaveClass("ch-element");
    expect(box().querySelector('[data-chip-mark="6"] > .chip-mark')).toHaveAttribute("data-brand", "apple");
    expect(box().querySelector('[data-chip-mark="20"] > .chip-mark')).not.toBeNull();
  });

  it("paints nothing inside inline code or a code block: `@name` there is code", async () => {
    await mount();
    typeAt("run `@mac` here\n```\n@mac https://example.com\n```\n@mac");
    expect(chipRuns()).toEqual([["49", "@mac"]]);
    expect(box().querySelector(".cr-code .ch-link, .cr-inline-code .ch-mention")).toBeNull();
  });

  it("paints a link in a line as the textarea's mirror does", async () => {
    await mount();
    typeAt("read https://example.com/a now");
    expect(box().querySelector(".ch-link")?.textContent).toBe("https://example.com/a");
  });

  it("selects the chip a click lands in, and lights it", async () => {
    await mount();
    typeAt('make @[button "Sign in"] blue');
    clickAt(12);
    expect(selection()).toEqual([5, 24]);
    expect(box().querySelector('[data-chip="5"]')).toHaveAttribute("data-selected");
    expect(box()).toHaveAttribute("data-chip-selected");
  });
});

describe("chips in the rich box", () => {
  it("makes a pick from the @ list one chip, and ⌘Z gives back what was typed", async () => {
    await mount();
    typeAt("ask @ma");
    await waitFor(() => expect(document.getElementById("mention-list")).not.toBeNull());
    fireEvent.keyDown(box(), { key: "Enter" });
    expect(boxValue()).toBe("ask @mac ");
    const chip = box().querySelector<HTMLElement>(".cr-chip")!;
    expect(chip.dataset.chip).toBe("4");
    expect(selection()).toEqual([9, 9]);
    fireEvent.keyDown(box(), { key: "z", ...MOD });
    expect(boxValue()).toBe("ask @ma");
    expect(box().querySelector(".cr-chip")).toBeNull();
  });

  it("is a line on Enter in a code block, even with the @ list open over it", async () => {
    await mount();
    typeAt("```\n@ma");
    await waitFor(() => expect(document.getElementById("mention-list")).not.toBeNull());
    fireEvent.keyDown(box(), { key: "Enter" });
    expect(boxValue()).toBe("```\n@ma\n");
    expect(box().querySelector(".cr-chip")).toBeNull();
  });

  it("brings a restored draft back with its chips, and never one in code", async () => {
    const { store } = await mount();
    act(() => store.setState({ drafts: { ...store.getState().drafts, se1: "ask @mac about `@mac` and https://example.com/x" } }));
    expect([...box().querySelectorAll<HTMLElement>(".cr-chip")].map((c) => c.dataset.chip)).toEqual(["4", "26"]);
  });

  it("sends the markdown as typed, byte for byte, whatever chips it holds", async () => {
    const { api } = await mount();
    const text = "> quoted, *with* marks\n- ask @mac about https://github.com/acme/realm/pull/42 and @[notes.md]\n`@mac`";
    typeAt(text, 0);
    expect([...box().querySelectorAll<HTMLElement>(".cr-chip")].map((c) => c.className)).toEqual(["ch-mention cr-chip", "ch-link cr-chip", "ch-element cr-chip"]);
    fireEvent.keyDown(box(), { key: "Enter", ...MOD });
    await waitFor(() => expect(api.sent).toHaveLength(1));
    expect(api.sent[0]!.text).toBe(text);
  });

  it("says a chip's name to a screen reader, not its token", async () => {
    await mount();
    typeAt("see https://github.com/acme/realm/pull/42 now", 0);
    const chip = box().querySelector<HTMLElement>(".cr-chip")!;
    expect(chip.textContent).toBe("acme/realm#42");
    expect(chip.getAttribute("contenteditable")).toBe("false");
  });
});
