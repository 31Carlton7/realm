import { describe, expect, it } from "vitest";
import { act, fireEvent, renderHook, waitFor } from "@testing-library/react";
import { DEFAULT_KEYBINDINGS, allItems, findSidePane, type Keybinding, type Layout } from "@realm/contracts";
import { useKeybindings } from "./use-keybindings";
import { createAppStore, neighborLeafId } from "../state/store";
import { fakeApi, item, session, space } from "../state/store.test-fakes";

/** The real store and the real hook, driven by window KeyboardEvents — what production runs. */
async function mount(rules?: readonly Keybinding[], over: Parameters<typeof fakeApi>[0] = {}) {
  const api = fakeApi(over);
  const store = createAppStore(api);
  await store.getState().boot();
  const view = renderHook(({ r }: { r?: readonly Keybinding[] }) => useKeybindings(store, r), { initialProps: { r: rules } });
  return { api, store, view };
}

const key = (init: KeyboardEventInit & { key: string }, target: Element | Window = window) => fireEvent.keyDown(target, init);
/** Let a promise chain a command kicked off settle, so "nothing happened" assertions are real. */
const tick = () => act(async () => { await Promise.resolve(); await Promise.resolve(); });

/** One session, focused, with a pane holding it — the state ⌘J / ⌘U / Esc are guarded on. */
const focusedSession = {
  sessions: [session("sess1", "s1", { status: "idle" })],
  items: { s1: [item("i1", "s1", { kind: "session" as const, refId: "sess1", title: "Agent" })] },
};
/** Whether the fake recorded a call of this kind; its log entries carry their arguments. */
const made = (api: { calls: string[] }, kind: string) => api.calls.some((c) => c.startsWith(kind));

const focusSessionPane = (store: Awaited<ReturnType<typeof mount>>["store"]) =>
  act(() => store.setState({ layout: { type: "leaf", id: "L1", itemId: "i1" }, focusedLeafId: "L1" }));

describe("useKeybindings", () => {
  it("runs the shipped default when nothing overrides it", async () => {
    const { api } = await mount();
    let terminals = 0;
    api.onCreateTerminal = () => { terminals++; };
    key({ key: "t", metaKey: true });
    await waitFor(() => expect(terminals).toBe(1));
  });

  it("lets a later user rule defeat the shipped default for the same key", async () => {
    /* The end-to-end shape of the whole feature: this is what a user writes at the bottom of their
       keybindings.json, and it must beat the default above it. THE MUTANT: resolve forwards. */
    const { api } = await mount([
      { key: "mod+t", command: "terminal.new" },
      { key: "⌘T", command: "session.new" },
    ]);
    let terminals = 0;
    api.onCreateTerminal = () => { terminals++; };
    key({ key: "t", metaKey: true });
    await waitFor(() => expect(made(api, "createSession")).toBe(true));
    expect(terminals).toBe(0);
  });

  it("stops consuming a key the user unbound", async () => {
    /* THE MUTANT: preventDefault before checking for a command. An unbound ⌘T would then be a dead
       key rather than a key given back to the OS and to the focused field. */
    const { api } = await mount([{ key: "mod+t", command: "terminal.new" }, { key: "mod+t", command: "" }]);
    let terminals = 0;
    api.onCreateTerminal = () => { terminals++; };
    const notPrevented = key({ key: "t", metaKey: true });
    await tick();
    expect(notPrevented).toBe(true);
    expect(terminals).toBe(0);
  });

  it("does not consume a chord bound to a command with no runner", async () => {
    // A `script.<id>.run` binding before project scripts are wired, or an id from a newer Realm.
    // The resolver takes any id; this is where Realm stops being able to keep that promise.
    const { api } = await mount([{ key: "mod+t", command: "script.build.run" }]);
    let terminals = 0;
    api.onCreateTerminal = () => { terminals++; };
    expect(key({ key: "t", metaKey: true })).toBe(true);
    await tick();
    expect(terminals).toBe(0);
  });

  it("keeps out of an editable target, the way the old guard did", async () => {
    const { api, store } = await mount();
    let terminals = 0;
    api.onCreateTerminal = () => { terminals++; };
    const collapsed = store.getState().sidebarCollapsed;
    const input = document.createElement("input");
    document.body.appendChild(input);
    key({ key: "b", metaKey: true }, input);   // ⌘B is bold in the composer
    key({ key: "t", metaKey: true }, input);
    await tick();
    expect(terminals).toBe(0);
    expect(store.getState().sidebarCollapsed).toBe(collapsed);
    input.remove();
  });

  it("still fires the bindings whose clause allows an editable target", async () => {
    /* ⌘J has to work FROM the composer — that is the only place the hand is in a session pane — and
       it types nothing there. In the old layer this was a per-binding `inInputs` flag; here it is
       just a `when` that does not mention inputFocus. */
    const { api, store } = await mount(undefined, focusedSession);
    focusSessionPane(store);
    const input = document.createElement("input");
    document.body.appendChild(input);
    key({ key: "j", metaKey: true }, input);
    await waitFor(() => expect(made(api, "createTerminal")).toBe(true));
    input.remove();
  });

  it("opens the focused session's terminal on ⌘J as a tab of its side pane — what the side pane's Terminal does", async () => {
    // THE MUTANT: the key still toggling the old dock while the "+" row opens a tab — two ways in, and
    // two different terminals behind them.
    const { api, store } = await mount(undefined, focusedSession);
    await act(async () => { await store.getState().openItem("i1"); });
    key({ key: "j", metaKey: true });
    await waitFor(() => expect(findSidePane(store.getState().layout!, "i1")?.tabs).toHaveLength(1));
    expect(api.calls).toContain("createTerminal:s1:/tmp");
    expect(store.getState().sessionDock.sess1).toBeUndefined();
  });

  it("lets an overlay own the keyboard, except for the toggles that open it", async () => {
    const { api, store } = await mount();
    let terminals = 0;
    api.onCreateTerminal = () => { terminals++; };
    act(() => store.getState().setPaletteOpen(true));
    key({ key: "t", metaKey: true });
    await tick();
    expect(terminals).toBe(0);
    // …and ⌘K still closes it, which is the case `!sheetOpen` (rather than `!overlayOpen`) exists for.
    key({ key: "k", metaKey: true });
    await waitFor(() => expect(store.getState().paletteOpen).toBe(false));
  });

  it("swallows ⌘W even when the guard refuses the action", async () => {
    /* THE MUTANT: preventDefault only on a match. With a sheet open, ⌘W would reach Electron's
       default File → Close Window and shut the window on a running agent. A dead key is recoverable;
       that is not. */
    const { store } = await mount();
    act(() => store.getState().openSheet({ kind: "new-space" }));
    expect(key({ key: "w", metaKey: true })).toBe(false);
    await tick();
    expect(store.getState().sheet).toEqual({ kind: "new-space" });
  });

  it("⌘W closes the tab the keyboard is in, and nothing at all on a session alone", async () => {
    // THE MUTANT: the old runner, `closeFromLayout` on whatever has focus. The lone session would leave
    // the view and a fresh one would be made to take its place — a close the session no longer has.
    const { api, store } = await mount(undefined, focusedSession);
    await act(async () => { await store.getState().openItem("i1"); });
    key({ key: "w", metaKey: true });
    await tick();
    expect(allItems(store.getState().layout!)).toEqual(["i1"]);
    expect(store.getState().keyboardFor?.sessionId).toBe("sess1");
    expect(made(api, "createSession")).toBe(false);
    // ⌘J puts the session's terminal in its side pane with the keyboard; ⌘W puts that tab away.
    key({ key: "j", metaKey: true });
    await waitFor(() => expect(findSidePane(store.getState().layout!, "i1")?.tabs).toHaveLength(1));
    key({ key: "w", metaKey: true });
    await waitFor(() => expect(findSidePane(store.getState().layout!, "i1")).toBeNull());
    expect(allItems(store.getState().layout!)).toEqual(["i1"]);
  });

  it("ignores an event something closer to the target already consumed", async () => {
    const { api } = await mount();
    let terminals = 0;
    api.onCreateTerminal = () => { terminals++; };
    const e = new KeyboardEvent("keydown", { key: "t", metaKey: true, bubbles: true, cancelable: true });
    e.preventDefault();
    act(() => { window.dispatchEvent(e); });
    await tick();
    expect(terminals).toBe(0);
  });

  it("reads the physical key, so ⌘⇧\\ splits down rather than doing nothing — with a new session in the new pane", async () => {
    // THE MUTANT: the command left on splitFocused, which leaves the new pane empty.
    const { api, store } = await mount();
    act(() => store.setState({ layout: { type: "leaf", id: "L1", itemId: "i1" }, focusedLeafId: "L1" }));
    // A US layout reports "|" here; the chord is decided by `code`, so the rule can say `mod+shift+\`.
    key({ key: "|", code: "Backslash", metaKey: true, shiftKey: true });
    await waitFor(() => { const l = store.getState().layout!; expect(l.type === "split" && l.dir).toBe("col"); });
    await waitFor(() => expect(allItems(store.getState().layout!)).toHaveLength(2));
    expect(made(api, "createSession")).toBe(true);
  });

  it("⌘W closes the side panel's tab from inside a text field — a document or an address bar holding the caret", async () => {
    // THE MUTANT: pane.close left on `!inputFocus`, which swallowed the key and closed nothing.
    const { store } = await mount();
    const layout: Layout = { type: "split", id: "root", dir: "row", sizes: [50, 50], children: [
      { type: "leaf", id: "L1", itemId: "A" }, { type: "leaf", id: "P", itemId: "D", tabs: ["D", "W"], owner: "A" }] };
    act(() => store.setState({ layout, focusedLeafId: "P", items: [item("A", "s1"), item("D", "s1", { kind: "documents", refId: "d", title: "Docs" }), item("W", "s1", { kind: "browser", refId: "w", title: "Page" })] }));
    const input = document.createElement("input");
    document.body.appendChild(input);
    input.focus();
    key({ key: "w", code: "KeyW", metaKey: true }, input);
    await waitFor(() => expect(JSON.stringify(store.getState().layout)).not.toContain('"D","W"'));
    input.remove();
  });

  it("⌘\\ and ⌘⇧\\ split from inside a text field — the caret a split leaves in a prompter", async () => {
    // THE MUTANT: the splits left on `!inputFocus`: the first split hands the new prompter the
    // keyboard, and the second keystroke would do nothing.
    const { api, store } = await mount();
    act(() => store.setState({ layout: { type: "leaf", id: "L1", itemId: "i1" }, focusedLeafId: "L1" }));
    const input = document.createElement("textarea");
    document.body.appendChild(input);
    input.focus();
    key({ key: "\\", code: "Backslash", metaKey: true }, input);
    await waitFor(() => expect(allItems(store.getState().layout!)).toHaveLength(2));
    key({ key: "|", code: "Backslash", metaKey: true, shiftKey: true }, input);
    await waitFor(() => expect(allItems(store.getState().layout!)).toHaveLength(3));
    expect(api.calls.filter((c) => c.startsWith("createSession"))).toHaveLength(2);
    input.remove();
  });

  it("⌘\\ splits right with a new session in the new pane, not an empty one", async () => {
    // THE MUTANT: the command left on splitFocused.
    const { api, store } = await mount();
    act(() => store.setState({ layout: { type: "leaf", id: "L1", itemId: "i1" }, focusedLeafId: "L1" }));
    key({ key: "\\", code: "Backslash", metaKey: true });
    await waitFor(() => { const l = store.getState().layout!; expect(l.type === "split" && l.dir).toBe("row"); });
    await waitFor(() => expect(allItems(store.getState().layout!)).toHaveLength(2));
    expect(made(api, "createSession")).toBe(true);
  });

  it("gates Escape on the session actually running", async () => {
    const { api, store } = await mount(undefined, focusedSession);
    focusSessionPane(store);
    key({ key: "Escape" });
    await tick();
    expect(made(api, "interrupt")).toBe(false);
    act(() => store.setState({ sessionStatus: { sess1: "running" } }));
    key({ key: "Escape" });
    await waitFor(() => expect(api.calls).toContain("interrupt:sess1"));
  });

  it("opens a quick chat on ⌥⌘N, which had no keyboard way in at all", async () => {
    const { api, store } = await mount();
    expect(store.getState().quickChat).toBe(null);
    key({ key: "˜", code: "KeyN", metaKey: true, altKey: true });
    await waitFor(() => expect(store.getState().quickChat).not.toBe(null));
    expect(made(api, "startQuickChat")).toBe(true);
  });

  it("leaves an open quick chat alone rather than toggling it shut, because closing one deletes it", async () => {
    // THE MUTANT: bind the chord to a toggle. The second press would delete the conversation the
    // first one started, which is not what a second press of an OPEN command should ever mean.
    const { api, store } = await mount();
    key({ key: "˜", code: "KeyN", metaKey: true, altKey: true });
    await waitFor(() => expect(store.getState().quickChat).not.toBe(null));
    const opened = store.getState().quickChat;
    key({ key: "˜", code: "KeyN", metaKey: true, altKey: true });
    await tick();
    expect(store.getState().quickChat).toEqual(opened);
    expect(made(api, "deleteSession")).toBe(false);
  });

  it("binds nothing to the retired split chords — the window shows one view, with no named splits", async () => {
    // THE MUTANT: leave ⌘⇧G, ⌘⇧[ or ⌘⇧] in the shipped table. A chord with nothing behind it is a
    // shortcut that does nothing, and one with something behind it is a second view.
    const { store } = await mount();
    const before = store.getState().layout;
    for (const k of [{ key: "G", code: "KeyG" }, { key: "{", code: "BracketLeft" }, { key: "}", code: "BracketRight" }]) {
      key({ ...k, metaKey: true, shiftKey: true });
    }
    await tick();
    expect(store.getState().layout).toBe(before);
    expect(DEFAULT_KEYBINDINGS.some((r) => r.command.startsWith("paneGroup."))).toBe(false);
  });

  it("opens a side pane tab beside the focused session on ⌘⇧B, and one in full view on ⌥⌘B", async () => {
    // THE MUTANT: drop either runner. The chord stays in the shipped table and the catalog, so a user
    // pressing it — or setting it in Settings — gets nothing at all.
    const { api, store } = await mount(undefined, focusedSession);
    // Through the store rather than `focusSessionPane`: the side pane is found through the view,
    // which a bare layout write leaves behind.
    await act(async () => { await store.getState().openItem("i1"); });
    key({ key: "B", code: "KeyB", metaKey: true, shiftKey: true });
    await waitFor(() => expect(findSidePane(store.getState().layout!, "i1")?.tabs).toHaveLength(1));
    expect(made(api, "createBrowser")).toBe(true);
    await act(async () => { await store.getState().openItem("i1"); });
    key({ key: "∫", code: "KeyB", metaKey: true, altKey: true });
    await waitFor(() => expect(store.getState().view!.zoomedLeafId).not.toBeNull());
  });

  it("picks up a new keymap without missing a keystroke", async () => {
    // Rules arrive from the server after boot and change again whenever the file does. THE MUTANT:
    // capture `rules` in the listener's closure — the first keymap would be the only one that ever ran.
    const { api, view } = await mount([{ key: "mod+t", command: "terminal.new" }]);
    let terminals = 0;
    api.onCreateTerminal = () => { terminals++; };
    view.rerender({ r: [{ key: "mod+t", command: "session.new" }] });
    key({ key: "t", metaKey: true });
    await waitFor(() => expect(made(api, "createSession")).toBe(true));
    expect(terminals).toBe(0);
  });

  it("numbers spaces within the active profile", async () => {
    const { store } = await mount(undefined, {
      spaces: [space("s1", "p1", "Versed"), space("s2", "p1", "Homework"), space("s3", "p2", "Thesis")],
      items: { s1: [], s2: [], s3: [] },
    });
    key({ key: "2", metaKey: true });
    await waitFor(() => expect(store.getState().activeSpaceId).toBe("s2"));
    key({ key: "3", metaKey: true }); // Work has no third space
    await tick();
    expect(store.getState().activeSpaceId).toBe("s2");
  });

  it("goes back to where you were on ⌃-, room and all, and forward again on ⌃⇧- — from the prompter too", async () => {
    /* `code` is what the hook reads, so the events carry it: ⌃⇧- arrives with `key` "_" on a US
       layout, and a binding read off `key` would never fire. */
    const { store } = await mount(undefined, {
      spaces: [space("s1", "p1", "Versed", { layout: { type: "leaf", id: "L1", itemId: "i1" } }), space("s2", "p1", "Homework")],
      items: { s1: [item("i1", "s1", { kind: "session", refId: "se1", title: "Mine" })], s2: [item("i2", "s2", { kind: "session", refId: "se2", title: "Theirs" })] },
      sessions: [session("se1", "s1"), session("se2", "s2", { status: "waiting_permission" })],
    });
    await act(async () => { await store.getState().revealSession("se2", "s2"); });
    const prompter = document.createElement("textarea");
    document.body.appendChild(prompter);
    key({ key: "-", code: "Minus", ctrlKey: true }, prompter);
    await waitFor(() => expect(store.getState().activeSpaceId).toBe("s1"));
    expect(store.getState().focusedLeafId).toBe("L1");
    key({ key: "_", code: "Minus", ctrlKey: true, shiftKey: true }, prompter);
    await waitFor(() => expect(store.getState().activeSpaceId).toBe("s2"));
    prompter.remove();
  });

  it("leaves ⌃- to a terminal, where readline reads it as undo", async () => {
    const { store } = await mount(undefined, {
      items: { s1: [item("i1", "s1", { title: "Terminal" })], s2: [] },
    });
    await act(async () => { await store.getState().selectSpace("s2"); });
    const xterm = document.createElement("div"); xterm.className = "xterm";
    const helper = document.createElement("textarea"); xterm.appendChild(helper);
    document.body.appendChild(xterm);
    const ev = fireEvent.keyDown(helper, { key: "-", code: "Minus", ctrlKey: true });
    await tick();
    expect(ev).toBe(true); // not consumed
    expect(store.getState().activeSpaceId).toBe("s2");
    xterm.remove();
  });
});

/**
 * Project scripts are the open-ended half of the command namespace (`script.<id>.run`), so they take
 * a different path through the hook than every id in `appCommands`: the active space's own script
 * list decides, synchronously, whether the keystroke is swallowed at all.
 */
describe("useKeybindings — project scripts", () => {
  /* A real ULID: `parseScriptCommandId` validates the id against `IdSchema`, so a short
     placeholder would be rejected as malformed rather than as "not mine" — a different code path. */
  const SCRIPT_ID = "01J8ZQF9XK7M2NPR4TVWY3B5CD";
  const withScript = { scripts: { s1: [{ id: SCRIPT_ID, name: "Test", command: "pnpm test", cwd: null }] } };

  const pressShiftT = () => {
    const e = new KeyboardEvent("keydown", { key: "T", metaKey: true, shiftKey: true, cancelable: true });
    act(() => { window.dispatchEvent(e); });
    return e;
  };

  it("runs a bound script through the store, and swallows the key", async () => {
    const { api, store } = await mount([{ key: "mod+shift+t", command: `script.${SCRIPT_ID}.run` }], withScript);
    await act(async () => { await store.getState().refreshScripts("s1"); store.setState({ activeSpaceId: "s1" }); });
    const e = pressShiftT();
    expect(e.defaultPrevented).toBe(true);
    await waitFor(() => expect(made(api, `runScript:s1:script.${SCRIPT_ID}.run`)).toBe(true));
  });

  it("does NOT swallow the key when this space defines no such script", async () => {
    /* A binding left over from another space must reach the browser rather than becoming a dead key.
       THE MUTANT: ask the server instead — `preventDefault` after an await is a no-op, so the key
       would be swallowed first and the answer learned second, which is the bug this shape avoids. */
    const { api, store } = await mount([{ key: "mod+shift+t", command: "script.01J8ZQF9XK7M2NPR4TVWY3B5CE.run" }], withScript);
    await act(async () => { await store.getState().refreshScripts("s1"); store.setState({ activeSpaceId: "s1" }); });
    const e = pressShiftT();
    expect(e.defaultPrevented).toBe(false);
    await tick();
    expect(made(api, "runScript")).toBe(false);
  });

  it("ignores a command id that only looks like a script id", async () => {
    /* `parseScriptCommandId` is a parse, not a prefix match: `script.run` names no script and must
       never reach the server. THE MUTANT: startsWith("script."). */
    const { api, store } = await mount([{ key: "mod+shift+y", command: "script.run" }], withScript);
    await act(async () => { await store.getState().refreshScripts("s1"); store.setState({ activeSpaceId: "s1" }); });
    key({ key: "Y", metaKey: true, shiftKey: true });
    await tick();
    expect(made(api, "runScript")).toBe(false);
  });
});

//    root (row)
//   ┌─────┬─────┐
//   │ L1  │ col │      L2 above L3 in the right column.
//   │     ├─────┤
//   │     │ L3  │
const grid: Layout = { type: "split", id: "root", dir: "row", sizes: [50, 50], children: [
  { type: "leaf", id: "L1", itemId: "A" },
  { type: "split", id: "c1", dir: "col", sizes: [50, 50], children: [
    { type: "leaf", id: "L2", itemId: "B" },
    { type: "leaf", id: "L3", itemId: null },
  ] },
] };

describe("neighborLeafId (structural approximation)", () => {
  it("moves across a row split, descending to the near edge of the sibling subtree", () => {
    expect(neighborLeafId(grid, "L1", "right")).toBe("L2"); // cross-axis descent takes the first child
    expect(neighborLeafId(grid, "L2", "left")).toBe("L1");
    expect(neighborLeafId(grid, "L3", "left")).toBe("L1");
  });
  it("moves within a col split and no-ops at the edges", () => {
    expect(neighborLeafId(grid, "L2", "down")).toBe("L3");
    expect(neighborLeafId(grid, "L3", "up")).toBe("L2");
    expect(neighborLeafId(grid, "L1", "left")).toBeNull();
    expect(neighborLeafId(grid, "L1", "up")).toBeNull();
    expect(neighborLeafId(grid, "L1", "down")).toBeNull();
    expect(neighborLeafId(grid, "L2", "right")).toBeNull();
  });
  it("moving left into a subtree lands on its far-right leaf (near edge of travel)", () => {
    const l: Layout = { type: "split", id: "r", dir: "row", sizes: [50, 50], children: [
      { type: "split", id: "s", dir: "row", sizes: [50, 50], children: [
        { type: "leaf", id: "a", itemId: null }, { type: "leaf", id: "b", itemId: null },
      ] },
      { type: "leaf", id: "c", itemId: null },
    ] };
    expect(neighborLeafId(l, "c", "left")).toBe("b");
    expect(neighborLeafId(l, "a", "right")).toBe("b");
  });
});

describe("useKeybindings on panes", () => {
  it("⌘⌥arrows move pane focus directionally; wrong direction stays put", async () => {
    const { store } = await mount();
    act(() => store.setState({ layout: grid, focusedLeafId: "L1" }));
    key({ key: "ArrowRight", code: "ArrowRight", metaKey: true, altKey: true });
    expect(store.getState().focusedLeafId).toBe("L2");
    key({ key: "ArrowDown", code: "ArrowDown", metaKey: true, altKey: true });
    expect(store.getState().focusedLeafId).toBe("L3");
    key({ key: "ArrowUp", code: "ArrowUp", metaKey: true, altKey: true });
    expect(store.getState().focusedLeafId).toBe("L2");
    key({ key: "ArrowLeft", code: "ArrowLeft", metaKey: true, altKey: true });
    expect(store.getState().focusedLeafId).toBe("L1");
    key({ key: "ArrowLeft", code: "ArrowLeft", metaKey: true, altKey: true }); // edge: no neighbor
    expect(store.getState().focusedLeafId).toBe("L1");
  });

  it("a focused terminal (xterm helper textarea) does NOT swallow global bindings: ⌘W closes, ⌘\\ splits", async () => {
    const { api, store } = await mount();
    const two: Layout = { type: "split", id: "root", dir: "row", sizes: [50, 50], children: [
      { type: "leaf", id: "L1", itemId: "A" }, { type: "leaf", id: "L2", itemId: "B" }] };
    act(() => store.setState({ layout: two, focusedLeafId: "L1", items: [item("A", "s1"), item("B", "s1")] }));
    // xterm's real focus target: a helper <textarea> nested inside the .xterm root element.
    const host = document.createElement("div"); host.className = "xterm";
    const ta = document.createElement("textarea"); ta.className = "xterm-helper-textarea";
    host.appendChild(ta); document.body.appendChild(host); ta.focus();
    key({ key: "w", code: "KeyW", metaKey: true }, ta);
    await waitFor(() => expect(store.getState().layout).toEqual({ type: "leaf", id: "L2", itemId: "B" })); // pane closed
    key({ key: "\\", code: "Backslash", metaKey: true }, ta);
    await waitFor(() => {
      const l = store.getState().layout!;
      expect(l.type === "split" && l.dir === "row" && l.children.length).toBe(2); // split fired
    });
    // …with a new session in the new pane (THE MUTANT: the binding left on splitFocused, an empty pane).
    await waitFor(() => expect(allItems(store.getState().layout!)).toHaveLength(2));
    expect(api.calls).toContain("createSession:claude");
    host.remove();
  });

  it("⌘⇧Space opens the space overview over the palette — one overlay at a time", async () => {
    const { store } = await mount();
    act(() => store.getState().setPaletteOpen(true));
    key({ code: "Space", key: " ", metaKey: true, shiftKey: true });
    await waitFor(() => expect(store.getState().spacesOpen).toBe(true));
    expect(store.getState().paletteOpen).toBe(false);
  });
});

describe("⌘⇧N", () => {
  /* Quick Chat moved off ⌘⇧N to make room for New Window. THE mutant is both defaults left on one
     chord: the later rule would win and the other command would silently lose its key. */
  it("opens a new window, and no longer opens a quick chat", async () => {
    const { api, store } = await mount();
    key({ key: "N", code: "KeyN", metaKey: true, shiftKey: true });
    await waitFor(() => expect(api.calls).toContain("newWindow"));
    expect(store.getState().quickChat).toBe(null);
  });
});
