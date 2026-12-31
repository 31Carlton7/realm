import { createRef } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { StoreContext, createAppStore } from "../../state/store";
import { fakeApi, item, session, skillRow } from "../../state/store.test-fakes";
import { ComposerTextarea, type ComposerInput } from "./ComposerInput";
import type { DraftEdit } from "./draft-format";
import { SessionPane } from "./SessionPane";
import { reduceAll } from "./transcript-model";

/**
 * The seam between the prompter and the box its draft is typed into. The prompter reaches the box
 * only through `ComposerInput`, so these hold the textarea's side of it to what the prompter expects.
 */
function field(value: string, onEdit: (edit: DraftEdit) => void = () => {}) {
  const ref = createRef<ComposerInput>();
  const onChange = vi.fn();
  const onSelect = vi.fn();
  const props = {
    onChange, onSelect, onEdit, heard: null, placeholder: ["Ask anything"], hint: null, chipSelected: false,
    onKeyDown: () => {}, onPaste: () => {}, onClick: () => {}, onMouseMove: () => {}, onMouseLeave: () => {}, onScroll: () => {},
  };
  const view = render(<ComposerTextarea ref={ref} value={value} {...props}>{value}</ComposerTextarea>);
  const rerender = (next: string) => view.rerender(<ComposerTextarea ref={ref} value={next} {...props}>{next}</ComposerTextarea>);
  return { ref, onChange, onSelect, rerender, box: () => screen.getByRole("textbox", { name: "Message" }) as HTMLTextAreaElement };
}

describe("the prompter's input", () => {
  it("inserts over the range it is given and leaves the caret after the text", () => {
    const onEdit = vi.fn();
    const { ref } = field("hello world", onEdit);
    act(() => ref.current!.insert(" big", { start: 5, end: 5 }));
    expect(onEdit).toHaveBeenCalledWith({ text: "hello big world", start: 9, end: 9 });
    act(() => ref.current!.insert("@mac ", { start: 6, end: 11 }));
    expect(onEdit).toHaveBeenLastCalledWith({ text: "hello @mac ", start: 11, end: 11 });
  });

  it("shows the value it is handed, and reports what is typed with where the caret landed", () => {
    const { box, rerender, onChange } = field("draft");
    expect(box().value).toBe("draft");
    rerender("another draft");
    expect(box().value).toBe("another draft");
    expect(document.querySelector(".composer-highlight")!.textContent).toBe("another draft");
    fireEvent.change(box(), { target: { value: "typed", selectionStart: 3, selectionEnd: 3 } });
    expect(onChange).toHaveBeenCalledWith("typed", { start: 3, end: 3 });
  });

  it("gives back the selection it was set to, and reports one the person makes", () => {
    const { ref, box, onSelect } = field("one two three");
    act(() => ref.current!.select(4, 7));
    expect(ref.current!.selection()).toEqual({ start: 4, end: 7 });
    expect([box().selectionStart, box().selectionEnd]).toEqual([4, 7]);
    box().setSelectionRange(1, 2);
    fireEvent.select(box());
    expect(onSelect).toHaveBeenLastCalledWith({ start: 1, end: 2 });
    expect(ref.current!.selection()).toEqual({ start: 1, end: 2 });
  });

  it("is the textarea, which takes the keyboard when asked", () => {
    const { ref, box } = field("");
    expect(ref.current!.element).toBe(box());
    act(() => ref.current!.focus());
    expect(document.activeElement).toBe(box());
  });
});

describe("the session prompter", () => {
  afterEach(() => vi.restoreAllMocks());

  async function mountSession() {
    const api = fakeApi({
      sessions: [session("se1", "s1", { status: "idle", agentKind: "claude" })],
      items: { s1: [item("i9", "s1", { kind: "session", refId: "se1", title: "s" })] },
      skills: { s1: [skillRow("mac")] },
    });
    const store = createAppStore(api);
    await store.getState().boot();
    store.setState({ sessionStatus: { se1: "idle" }, transcripts: { se1: { lastSeq: 0, t: reduceAll([]) } } });
    render(
      <StoreContext.Provider value={store}>
        <SessionPane item={item("i9", "s1", { kind: "session", refId: "se1", title: "s" })} visible />
      </StoreContext.Provider>,
    );
    await waitFor(() => expect(store.getState().spaceSkills.s1).toBeTruthy());
    await act(async () => { await new Promise((res) => setTimeout(res, 1)); });
    return store;
  }

  it("takes focus at the end of the draft when an agent view fills it", async () => {
    const store = await mountSession();
    const box = screen.getByRole("textbox", { name: "Message" }) as HTMLTextAreaElement;
    box.blur();
    act(() => store.getState().fillFromView("se1", "Find the morning train"));
    expect(box).toHaveFocus();
    expect(box.value).toBe("Find the morning train");
    expect([box.selectionStart, box.selectionEnd]).toEqual([box.value.length, box.value.length]);
  });

  it("places the @ list against the box the input names", async () => {
    await mountSession();
    // The textarea alone stands somewhere; everything round it reads as nowhere (jsdom's zero box).
    vi.spyOn(HTMLTextAreaElement.prototype, "getBoundingClientRect").mockReturnValue(
      { x: 120, y: 400, left: 120, top: 400, right: 520, bottom: 440, width: 400, height: 40, toJSON: () => ({}) } as DOMRect);
    const box = screen.getByRole("textbox", { name: /message/i }) as HTMLTextAreaElement;
    fireEvent.change(box, { target: { value: "@ma" } });
    box.setSelectionRange(3, 3);
    fireEvent.select(box);
    const list = await waitFor(() => { const el = document.getElementById("mention-list"); expect(el).toBeTruthy(); return el!; });
    await waitFor(() => expect(list.style.left).toBe("120px"));
  });
});
