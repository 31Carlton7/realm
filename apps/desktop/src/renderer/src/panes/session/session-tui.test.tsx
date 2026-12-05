import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, renderHook, screen, waitFor, within } from "@testing-library/react";
import type { ReactNode } from "react";
import { PAGE_REF_IDS, SESSION_VIEW_KEY, SESSION_VIEW_OVERRIDES_KEY, TERMINAL_PROMPTER_KEY } from "@realm/contracts";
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

type Row = { label: string; checked?: boolean; onSelect: () => void; kind?: string };
const row = (rows: unknown[], label: string) => rows.find((r) => (r as Row).label === label) as Row;
const ticked = (rows: unknown[]) => (rows as Row[]).filter((r) => r.checked).map((r) => r.label);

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

describe("Session view", () => {
  it("is three rows of the session's ••• menu that act as one choice, fenced off, and only leaving Native terminal ends the TUI", async () => {
    const { api, store, wrapper } = await seed();
    const { result } = renderHook(() => useSessionMenuItems(store.getState().items.find((i) => i.refId === "se1")!, 10), { wrapper });
    const labels = (result.current as Row[]).map((r) => r.label ?? r.kind);
    expect(labels).toEqual(["Share as web page…", "separator", "Chat view", "Terminal view", "Native terminal"]);
    expect(ticked(result.current)).toEqual(["Chat view"]);

    await act(async () => { row(result.current, "Terminal view").onSelect(); });
    expect(store.getState().sessionViewOverrides).toEqual({ se1: "terminal" });
    expect(await api.getSetting(SESSION_VIEW_OVERRIDES_KEY)).toEqual({ se1: "terminal" });
    expect(ticked(result.current)).toEqual(["Terminal view"]);

    await act(async () => { row(result.current, "Native terminal").onSelect(); });
    expect(store.getState().sessionViewOverrides).toEqual({ se1: "native" });
    expect(ticked(result.current)).toEqual(["Native terminal"]);
    expect(api.calls).not.toContain("closeSessionTui:se1");

    await act(async () => { row(result.current, "Terminal view").onSelect(); });
    expect(store.getState().sessionViewOverrides).toEqual({ se1: "terminal" });
    expect(api.calls).toContain("closeSessionTui:se1");
  });

  it("follows the Appearance default until the session says otherwise", async () => {
    const { store } = await seed({ settings: { [SESSION_VIEW_KEY]: "native", [SESSION_VIEW_OVERRIDES_KEY]: { other: "terminal", junk: "tui" } } });
    expect(store.getState().sessionViewDefault).toBe("native");
    expect(store.getState().sessionViewOverrides).toEqual({ other: "terminal" });
  });

  it("is chosen in Settings ▸ Appearance, which previews Terminal view while it is chosen", async () => {
    const { api, store, wrapper } = await seed();
    const page = item("set-s1", "s1", { kind: "settings-page", title: "Settings", refId: PAGE_REF_IDS["settings-page"] });
    const { container } = render(<SettingsPage item={page} visible />, { wrapper });
    fireEvent.click(screen.getByRole("radio", { name: "Appearance" }));
    const group = within(screen.getByRole("group", { name: "Session view" }));
    expect(group.getAllByRole("radio").map((r) => r.parentElement!.textContent)).toEqual(["Chat", "Terminal", "Native terminal"]);
    expect(group.getByRole("radio", { name: "Chat" })).toBeChecked();
    expect(container.querySelector(".t-preview")).toBeNull();
    fireEvent.click(group.getByRole("radio", { name: "Terminal" }));
    await waitFor(() => expect(store.getState().sessionViewDefault).toBe("terminal"));
    expect(api.calls).toContain(`setSetting:${SESSION_VIEW_KEY}=terminal`);
    expect(container.querySelector(".t-preview")?.textContent).toContain("Read 84 lines");
    fireEvent.click(group.getByRole("radio", { name: "Native terminal" }));
    await waitFor(() => expect(store.getState().sessionViewDefault).toBe("native"));
  });

  it("gives Terminal view the Compact prompter until Raised is stored, whatever an older or odd home holds", async () => {
    expect((await seed()).store.getState().terminalPrompter).toBe("compact");
    for (const stored of [null, "tall", 1, { style: "raised" }]) {
      expect((await seed({ settings: { [TERMINAL_PROMPTER_KEY]: stored } })).store.getState().terminalPrompter).toBe("compact");
    }
    expect((await seed({ settings: { [TERMINAL_PROMPTER_KEY]: "raised" } })).store.getState().terminalPrompter).toBe("raised");
  });

  it("chooses Terminal view's prompter in Settings ▸ Appearance and keeps the choice", async () => {
    const { api, store, wrapper } = await seed();
    const page = item("set-s1", "s1", { kind: "settings-page", title: "Settings", refId: PAGE_REF_IDS["settings-page"] });
    render(<SettingsPage item={page} visible />, { wrapper });
    fireEvent.click(screen.getByRole("radio", { name: "Appearance" }));
    const group = within(screen.getByRole("group", { name: "Terminal view prompter" }));
    expect(group.getAllByRole("radio").map((r) => r.parentElement!.textContent)).toEqual(["Compact", "Raised"]);
    expect(group.getByRole("radio", { name: "Compact" })).toBeChecked();
    fireEvent.click(group.getByRole("radio", { name: "Raised" }));
    await waitFor(() => expect(store.getState().terminalPrompter).toBe("raised"));
    expect(await api.getSetting(TERMINAL_PROMPTER_KEY)).toBe("raised");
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
