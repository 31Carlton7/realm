import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, renderHook, screen, waitFor, within } from "@testing-library/react";
import type { ReactNode } from "react";
import { PAGE_REF_IDS, SESSION_VIEW_KEY, SESSION_VIEW_OVERRIDES_KEY } from "@realm/contracts";
import { StoreContext, createAppStore } from "../../state/store";
import { fakeApi, item, session, type FakeData } from "../../state/store.test-fakes";
import { SettingsPage } from "../settings/SettingsPage";
import { TerminalHub, setTerminalHubForTests, type TerminalLike } from "../terminal-hub";
import { useSessionMenuItems } from "./SessionPane";
import { SessionTui } from "./SessionTui";

async function seed(data: FakeData = {}) {
  const api = fakeApi({
    items: { s1: [item("i1", "s1", { kind: "session", refId: "se1", title: "Fix the build" })] },
    sessions: [session("se1", "s1", { cwd: "/Users/bob/w", agentKind: "claude" })],
    ...data,
  });
  const store = createAppStore(api);
  await store.getState().boot();
  const wrapper = ({ children }: { children: ReactNode }) => <StoreContext.Provider value={store}>{children}</StoreContext.Provider>;
  return { api, store, wrapper };
}

type Row = { label: string; checked?: boolean; onSelect: () => void };
const viewRow = (rows: unknown[]) => rows.find((r) => (r as Row).label === "Terminal view") as Row;

/* The TUI's pane draws a real terminal. The app's hub builds it from the xterm chunk over the live
   RPC client, and jsdom has neither a preload for the one nor a ResizeObserver for the other. */
beforeEach(() => {
  vi.stubGlobal("ResizeObserver", class { observe() {} disconnect() {} unobserve() {} });
  const term: TerminalLike = {
    cols: 80, rows: 24, open: () => {}, write: () => {}, dispose: () => {}, focus: () => {},
    onData: () => ({ dispose() {} }), onResize: () => ({ dispose() {} }),
  };
  setTerminalHubForTests(new TerminalHub(
    { on: () => () => {}, call: async (method) => (method === "terminals.read" ? { runId: "r1", seq: 0, live: "", truncated: false, running: true, history: null } : { ok: true }) },
    () => ({ term, fit: { fit() {} } }),
  ));
});
afterEach(() => { cleanup(); setTerminalHubForTests(null); vi.unstubAllGlobals(); });

describe("Terminal view", () => {
  it("is a ticked row of the session's ••• menu that saves this session's choice, and back to chat ends the TUI", async () => {
    const { api, store, wrapper } = await seed();
    const { result } = renderHook(() => useSessionMenuItems(store.getState().items.find((i) => i.refId === "se1")!, 10), { wrapper });
    expect(viewRow(result.current).checked).toBe(false);

    await act(async () => { viewRow(result.current).onSelect(); });
    expect(store.getState().sessionViewOverrides).toEqual({ se1: "terminal" });
    expect(await api.getSetting(SESSION_VIEW_OVERRIDES_KEY)).toEqual({ se1: "terminal" });
    expect(viewRow(result.current).checked).toBe(true);
    expect(api.calls).not.toContain("closeSessionTui:se1");

    await act(async () => { viewRow(result.current).onSelect(); });
    expect(store.getState().sessionViewOverrides).toEqual({ se1: "chat" });
    expect(api.calls).toContain("closeSessionTui:se1");
  });

  it("follows the Appearance default until the session says otherwise", async () => {
    const { store } = await seed({ settings: { [SESSION_VIEW_KEY]: "terminal", [SESSION_VIEW_OVERRIDES_KEY]: { other: "chat", junk: "tui" } } });
    expect(store.getState().sessionViewDefault).toBe("terminal");
    expect(store.getState().sessionViewOverrides).toEqual({ other: "chat" });
  });

  it("is chosen in Settings ▸ Appearance", async () => {
    const { api, store, wrapper } = await seed();
    const page = item("set-s1", "s1", { kind: "settings-page", title: "Settings", refId: PAGE_REF_IDS["settings-page"] });
    render(<SettingsPage item={page} visible />, { wrapper });
    fireEvent.click(screen.getByRole("radio", { name: "Appearance" }));
    const group = within(screen.getByRole("group", { name: "Session view" }));
    expect(group.getByRole("radio", { name: "Chat view" })).toBeChecked();
    fireEvent.click(group.getByRole("radio", { name: "Terminal view" }));
    await waitFor(() => expect(store.getState().sessionViewDefault).toBe("terminal"));
    expect(api.calls).toContain(`setSetting:${SESSION_VIEW_KEY}=terminal`);
  });

  it("starts the TUI when the pane shows it, and says why when it cannot", async () => {
    const { api, store, wrapper } = await seed();
    render(<SessionTui sessionId="se1" agentKind="claude" title="w" visible />, { wrapper });
    await waitFor(() => expect(store.getState().sessionTui.se1).toEqual({ terminalId: "tui-se1" }));
    expect(api.calls.filter((c) => c === "openSessionTui:se1")).toHaveLength(1);

    const refused = await seed();
    refused.api.openSessionTui = async () => { throw new Error("Wait for this turn to finish."); };
    render(<SessionTui sessionId="se1" agentKind="claude" title="w" visible />, { wrapper: refused.wrapper });
    expect(await screen.findByText("Wait for this turn to finish.")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Back to Chat view" }));
    await waitFor(() => expect(refused.store.getState().sessionViewOverrides).toEqual({ se1: "chat" }));
  });
});
