import { afterEach, describe, expect, it, vi } from "vitest";
import { act, fireEvent, renderHook } from "@testing-library/react";
import { useKeybindings } from "../keys/use-keybindings";
import { createAppStore } from "../state/store";
import { fakeApi, item, session } from "../state/store.test-fakes";
import { registerFinder, type Finder } from "./finders";

/** The real store and the real keybinding hook, with a session and a simulator in a split. */
async function mount() {
  const api = fakeApi({
    sessions: [session("sess1", "s1", { status: "idle" })],
    items: { s1: [
      item("i1", "s1", { kind: "session" as const, refId: "sess1", title: "Agent" }),
      item("i2", "s1", { kind: "simulator" as const, refId: "sim1", title: "iPhone" }),
    ] },
  });
  const store = createAppStore(api);
  await store.getState().boot();
  act(() => store.setState({
    layout: { type: "split", id: "S", dir: "row", sizes: [50, 50], children: [{ type: "leaf", id: "L1", itemId: "i1" }, { type: "leaf", id: "L2", itemId: "i2" }] },
    focusedLeafId: "L1",
  }));
  renderHook(() => useKeybindings(store));
  return store;
}

const finder = (): Finder & { open: ReturnType<typeof vi.fn>; step: ReturnType<typeof vi.fn> } => ({ open: vi.fn(), step: vi.fn() });
const unregister: (() => void)[] = [];
afterEach(() => { unregister.splice(0).forEach((u) => u()); window.getSelection()?.removeAllRanges(); });

describe("⌘F", () => {
  it("opens the find bar of the pane the keyboard is in, and of no other", async () => {
    // THE MUTANT: routing to the session's finder whatever is focused.
    const store = await mount();
    const sessionFind = finder();
    unregister.push(registerFinder("i1", sessionFind));
    expect(fireEvent.keyDown(window, { key: "f", metaKey: true })).toBe(false);
    expect(sessionFind.open).toHaveBeenCalledTimes(1);

    // The simulator has no find bar: the key is not consumed and nothing opens.
    act(() => store.setState({ focusedLeafId: "L2" }));
    expect(fireEvent.keyDown(window, { key: "f", metaKey: true })).toBe(true);
    expect(sessionFind.open).toHaveBeenCalledTimes(1);
  });

  it("leaves the key to a page over the panes, which has its own search", async () => {
    const store = await mount();
    const sessionFind = finder();
    unregister.push(registerFinder("i1", sessionFind));
    act(() => store.setState({ pageOverlay: { kind: "library-page", refId: "x", spaceId: "s1" } as never }));
    expect(fireEvent.keyDown(window, { key: "f", metaKey: true })).toBe(true);
    expect(sessionFind.open).not.toHaveBeenCalled();
  });

  it("opens from the prompter, and steps on ⌘G and ⇧⌘G", async () => {
    await mount();
    const sessionFind = finder();
    unregister.push(registerFinder("i1", sessionFind));
    const field = document.createElement("textarea");
    document.body.appendChild(field);
    fireEvent.keyDown(field, { key: "f", metaKey: true });
    fireEvent.keyDown(field, { key: "g", metaKey: true });
    fireEvent.keyDown(field, { key: "g", metaKey: true, shiftKey: true });
    field.remove();
    expect(sessionFind.open).toHaveBeenCalledTimes(1);
    expect(sessionFind.step.mock.calls).toEqual([["next"], ["previous"]]);
  });

  it("finds the selection on ⌘E, and does nothing with no selection", async () => {
    await mount();
    const sessionFind = finder();
    unregister.push(registerFinder("i1", sessionFind));
    fireEvent.keyDown(window, { key: "e", metaKey: true });
    expect(sessionFind.open).not.toHaveBeenCalled();

    const p = document.createElement("p");
    p.textContent = "the retry budget";
    document.body.appendChild(p);
    const range = document.createRange();
    range.setStart(p.firstChild!, 4);
    range.setEnd(p.firstChild!, 9);
    window.getSelection()!.addRange(range);
    fireEvent.keyDown(window, { key: "e", metaKey: true });
    p.remove();
    expect(sessionFind.open).toHaveBeenCalledWith({ query: "retry", scope: "session" });
  });
});
