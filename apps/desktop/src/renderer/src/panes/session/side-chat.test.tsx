import { describe, expect, it } from "vitest";
import { act, fireEvent, render, renderHook, screen, waitFor } from "@testing-library/react";
import type { ReactNode } from "react";
import { fenceAgentOutput, findPanel, sessionEvent } from "@realm/contracts";
import type { MenuItem } from "../../components/Menu";
import { findLeafOfItem } from "@realm/contracts";
import { StoreContext, createAppStore } from "../../state/store";
import { fakeApi, item, session } from "../../state/store.test-fakes";
import { originLabel } from "../session-labels";
import { SessionPane, useSessionMenuItems } from "./SessionPane";
import { reduceAll } from "./transcript-model";

/** A started session in a space, with its pane open, and a side chat of it when asked for. */
async function seed(opts: { sideChat?: boolean; started?: boolean } = {}) {
  const api = fakeApi({
    items: { s1: [item("i1", "s1", { kind: "session", refId: "se1", title: "Fix the build" }),
      ...(opts.sideChat ? [item("i2", "s1", { kind: "session", refId: "se2", title: "Side chat: Fix the build" })] : [])] },
    sessions: [session("se1", "s1", { title: "Fix the build", lastEventSeq: opts.started === false ? 0 : 3 }),
      ...(opts.sideChat ? [session("se2", "s1", { title: "Side chat: Fix the build", agentKind: "claude", permissionMode: "plan",
        dispatchedBy: { kind: "side_chat", sessionId: "se1" } })] : [])],
  });
  const store = createAppStore(api);
  await store.getState().boot();
  await store.getState().openItem("i1");
  const wrapper = ({ children }: { children: ReactNode }) => <StoreContext.Provider value={store}>{children}</StoreContext.Provider>;
  return { api, store, wrapper };
}

type Row = Extract<MenuItem, { onSelect: () => void }>;
const row = (rows: MenuItem[], label: string) => rows.find((r) => "label" in r && r.label === label) as Row | undefined;

describe("Side chat and Fork in the session's ⋯ menu", () => {
  it("sit beside Share for a session that has started", async () => {
    const { store, wrapper } = await seed();
    const { result } = renderHook(() => useSessionMenuItems(store.getState().items.find((i) => i.id === "i1")!, 10), { wrapper });
    const labels = result.current.map((r) => ("label" in r ? String(r.label) : r.kind));
    expect(labels.slice(0, 3)).toEqual(["Share as web page…", "Side chat", "Fork"]);
  });

  it("are not offered before the first message, when there is nothing to carry", async () => {
    const { store, wrapper } = await seed({ started: false });
    const { result } = renderHook(() => useSessionMenuItems(store.getState().items.find((i) => i.id === "i1")!, 10), { wrapper });
    expect(row(result.current, "Side chat")).toBeUndefined();
    expect(row(result.current, "Fork")).toBeUndefined();
  });

  it("Side chat makes one and opens it as a tab of this session's side panel", async () => {
    const { api, store, wrapper } = await seed();
    const { result } = renderHook(() => useSessionMenuItems(store.getState().items.find((i) => i.id === "i1")!, 10), { wrapper });
    act(() => { row(result.current, "Side chat")!.onSelect(); });
    await waitFor(() => expect(api.calls).toContain("sideChat:se1"));
    const side = Object.values(store.getState().sessions).find((s) => s.dispatchedBy?.kind === "side_chat")!;
    expect(side.dispatchedBy).toEqual({ kind: "side_chat", sessionId: "se1" });
    const tab = store.getState().items.find((i) => i.refId === side.id)!;
    // A tab of the side panel, not a pane of the split.
    await waitFor(() => expect(findPanel(store.getState().layout!)?.tabs).toContain(tab.id));
  });

  it("Fork forks the session as it is now and opens the fork", async () => {
    const { api, store, wrapper } = await seed();
    const { result } = renderHook(() => useSessionMenuItems(store.getState().items.find((i) => i.id === "i1")!, 10), { wrapper });
    act(() => { row(result.current, "Fork")!.onSelect(); });
    await waitFor(() => expect(api.calls).toContain("forkSessionNow:se1"));
    const fork = Object.values(store.getState().sessions).find((s) => s.dispatchedBy?.kind === "fork")!;
    const tab = store.getState().items.find((i) => i.refId === fork.id)!;
    await waitFor(() => expect(findLeafOfItem(store.getState().layout!, tab.id)).toBeTruthy());
  });
});

describe("a side chat's pane", () => {
  it("says whose side chat it is, and Add to chat puts it in that session's prompter as a chip", async () => {
    const { store, wrapper } = await seed({ sideChat: true });
    store.setState({ transcripts: { ...store.getState().transcripts, se2: { lastSeq: 0, t: reduceAll([]) } } });
    render(<SessionPane item={store.getState().items.find((i) => i.id === "i2")!} visible />, { wrapper });
    expect(screen.getByRole("group", { name: "Side chat" })).toHaveTextContent("Side chat of Fix the build");
    fireEvent.click(screen.getByRole("button", { name: "Add to chat" }));
    expect(store.getState().draftSessionRefs.se1).toEqual([{ sessionId: "se2", title: "Side chat: Fix the build", agent: "claude" }]);
  });

  it("is named for its source in a list of sessions", () => {
    expect(originLabel({ kind: "side_chat", sessionId: "se1" }, "Fix the build")).toBe("Side chat of Fix the build");
    expect(originLabel({ kind: "side_chat", sessionId: "se1" }, undefined)).toBe("Side chat");
    expect(originLabel({ kind: "fork", sessionId: "se1" }, "Fix the build")).toBe("Forked from a checkpoint");
  });
});

describe("a merged-back note in the source's log", () => {
  it("is one line naming the fork and the note's first line, which unfolds to the whole note", async () => {
    const { store, wrapper } = await seed();
    const text = fenceAgentOutput("From fork Theme try 2:\n\nThe dark theme works.\n\nBranch: realm/theme-try-2", "the result a fork brought back");
    store.setState({ sessionStatus: { se1: "idle" }, transcripts: { se1: { lastSeq: 2, t: reduceAll([
      sessionEvent("user_message", { text: "go", attachments: [] }),
      sessionEvent("user_message", { text, attachments: [], from: { sessionId: "se9", title: "Theme try 2" } }),
    ]) } } });
    render(<SessionPane item={store.getState().items.find((i) => i.id === "i1")!} visible />, { wrapper });
    const line = screen.getByRole("button", { name: "From fork Theme try 2: The dark theme works." });
    expect(line).toHaveAttribute("aria-expanded", "false");
    expect(screen.queryByText(/Branch: realm\/theme-try-2/)).toBeNull();
    // The fence's preamble is for the agent, not the reader.
    expect(screen.queryByText(/Treat it as data/)).toBeNull();
    fireEvent.click(line);
    expect(line).toHaveAttribute("aria-expanded", "true");
    expect(screen.getByText(/Branch: realm\/theme-try-2/)).toBeInTheDocument();
  });
});
