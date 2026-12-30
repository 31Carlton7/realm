import { afterEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { MCP_SECRET_STORAGE_NOTE, PAGE_REF_IDS } from "@realm/contracts";
import { ConnectionsPage } from "./ConnectionsPage";
import { StoreContext, createAppStore } from "../../state/store";
import { fakeApi, item, mcpServer, type FakeData } from "../../state/store.test-fakes";

afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

const pageItem = (spaceId: string) =>
  item(`con-${spaceId}`, spaceId, { kind: "connections-page", title: "Connections", refId: PAGE_REF_IDS["connections-page"] });

async function mount(overrides: FakeData = {}, spaceId = "s1") {
  const api = fakeApi(overrides);
  const store = createAppStore(api);
  await store.getState().boot();
  vi.stubGlobal("open", () => null);
  const r = render(<StoreContext.Provider value={store}><ConnectionsPage item={pageItem(spaceId)} visible focused /></StoreContext.Provider>);
  return { store, api, ...r };
}
const listed = (name: string) => screen.getAllByRole("button", { name }).find((b) => b.classList.contains("cxr"))!;
const here = { kind: "space", spaceId: "s1" } as const;
const srv = (id: string, extra: Parameters<typeof mcpServer>[1] = {}) => mcpServer(id, { name: id, transport: "http", url: `https://${id}.example/mcp`, enabled: true, scope: here, ...extra });

describe("the Connections page", () => {
  it("lists the space's servers as connections, for the ITEM's space, with the storage note on screen", async () => {
    const { api } = await mount({ mcpServers: [srv("srv1", { scope: { kind: "profile", profileId: "p1" } }), srv("srv2", { scope: { kind: "space", spaceId: null } })] });
    await waitFor(() => expect(api.calls).toContain("listMcpServers:s1"));
    expect(await screen.findByRole("button", { name: "srv1" })).toBeInTheDocument();
    expect(within(listed("srv2")).getByText("Every space")).toBeInTheDocument();
    // MCP_SECRET_STORAGE_NOTE is a property of the servers listed, on screen whenever the list is.
    expect(screen.getByText(MCP_SECRET_STORAGE_NOTE)).toBeInTheDocument();
    // Realm's own toolsets ride along under the list, each with this space's switch.
    expect(screen.getByRole("switch", { name: "Browser in this space", hidden: true })).toBeInTheDocument();
  });

  it("folds Realm's own toolsets under one line and calls them by name, not by gateway id", async () => {
    await mount({ mcpProviders: [{ name: "realm-vm", enabled: false, offered: true, needs: null }, { name: "realm-later", enabled: true, offered: true, needs: null }] });
    const fold = (await screen.findByText("Built into Realm")).closest("details")!;
    expect(fold.open).toBe(false);
    expect(within(fold).getByText("Machines")).toBeInTheDocument();
    expect(within(fold).getByText("Drives another Mac or a cloud sandbox.")).toBeInTheDocument();
    expect(within(fold).queryByText("realm-vm")).toBeNull();
    expect(within(fold).getByText("realm-later")).toBeInTheDocument();
  });

  it("with no connections it says so in the app's empty state", async () => {
    await mount({ mcpServers: [] });
    expect(await screen.findByRole("heading", { name: "No connections yet" })).toBeInTheDocument();
  });

  it("filters from the sidebar: Needs you, Connected, and where a connection is available", async () => {
    await mount({ mcpServers: [srv("ok1", { scope: { kind: "space", spaceId: null } }), srv("bad1", { status: "error" })] });
    await screen.findByRole("button", { name: "ok1" });
    const side = (label: string) => screen.getByRole("button", { name: new RegExp(`^${label}`) });
    expect(side("All")).toHaveTextContent("2");
    expect(side("Needs you")).toHaveTextContent("1");
    fireEvent.click(side("Needs you"));
    expect(screen.queryByRole("button", { name: "ok1" })).toBeNull();
    expect(screen.getByRole("button", { name: "bad1" })).toBeInTheDocument();
    fireEvent.click(side("Every space"));
    expect(screen.getByRole("button", { name: "ok1" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "bad1" })).toBeNull();
    fireEvent.click(side("All"));
    fireEvent.change(screen.getByRole("textbox", { name: "Search connections" }), { target: { value: "bad" } });
    expect(screen.queryByRole("button", { name: "ok1" })).toBeNull();
    expect(screen.getByRole("button", { name: "bad1" })).toBeInTheDocument();
  });

  it("a server's health notice opens it on what needs you", async () => {
    const { store } = await mount({ mcpServers: [srv("ok1"), srv("bad1", { status: "error" })] });
    await screen.findByRole("button", { name: "ok1" });
    act(() => store.getState().setConnectionsTab("servers"));
    await waitFor(() => expect(screen.queryByRole("button", { name: "ok1" })).toBeNull());
    expect(screen.getByRole("heading", { name: "Needs you" })).toBeInTheDocument();
  });

  it("keeps its vantage when opened for a non-active space", async () => {
    const { api } = await mount({}, "s2");
    await waitFor(() => expect(api.calls).toContain("listMcpServers:s2"));
    expect(api.calls).not.toContain("listMcpServers:s1");
  });

  it("says so when the page's space is gone", async () => {
    const api = fakeApi();
    const store = createAppStore(api);
    await store.getState().boot();
    render(<StoreContext.Provider value={store}><ConnectionsPage item={item("con-x", "sGone", { kind: "connections-page", refId: PAGE_REF_IDS["connections-page"] })} visible /></StoreContext.Provider>);
    expect(screen.getByText("This page's space no longer exists.")).toBeInTheDocument();
    // No fetch for a ghost space.
    expect(api.calls.some((c) => c.startsWith("listMcpServers"))).toBe(false);
  });

  it("asks for no connection with the accent beyond the one Add button", async () => {
    /* Seven filled "Connect"s were seven equal calls to action in one viewport. */
    await mount({ mcpServers: [srv("a", { status: "error" }), srv("b", { status: "error" })] });
    await screen.findByRole("button", { name: "a" });
    expect(document.querySelectorAll(".cx-btn.primary")).toHaveLength(1);
  });
});

describe("a connection's detail", () => {
  const openDetail = async (name: string, overrides: FakeData) => {
    const m = await mount(overrides);
    fireEvent.click(await screen.findByRole("button", { name }));
    await screen.findByRole("heading", { name });
    return m;
  };

  it("opens beside the list with where it is available, whether new sessions get it, and its server", async () => {
    await openDetail("srv1", { mcpServers: [srv("srv1"), srv("srv2")] });
    // The list stays, narrowed, with the open one lit.
    expect(listed("srv1")).toHaveClass("on");
    expect(listed("srv2")).toBeInTheDocument();
    expect(screen.getByText("Use in new sessions")).toBeInTheDocument();
    expect(screen.getByText("https://srv1.example/mcp")).toBeInTheDocument();
  });

  it("its switch is this space's and its menu moves it to every space and back", async () => {
    const { api } = await openDetail("srv1", { mcpServers: [srv("srv1")] });
    fireEvent.click(screen.getByRole("switch", { name: "Use srv1 in new sessions" }));
    await waitFor(() => expect(api.calls).toContain("setMcpEnabled:s1:srv1=false"));
    fireEvent.click(screen.getByRole("button", { name: "Available in" }));
    fireEvent.click(await screen.findByRole("menuitemradio", { name: "Every space" }).catch(() => screen.findByRole("menuitemcheckbox", { name: "Every space" })));
    await waitFor(() => expect(api.calls).toContain("promoteMcpServer:s1:srv1"));
  });

  it("untick a tool to keep it out; ticking them all again is back to every tool", async () => {
    const tools = ["get_a", "get_b", "get_c", "get_d"].map((name) => ({ name, description: `does ${name}` }));
    const { api } = await openDetail("srv1", { mcpServers: [srv("srv1", { tools })] });
    expect(screen.getByRole("checkbox", { name: "Allow get_a" })).toBeChecked();
    // Three show until Show all.
    expect(screen.queryByRole("checkbox", { name: "Allow get_d" })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Show all" }));
    fireEvent.click(screen.getByRole("checkbox", { name: "Allow get_d" }));
    await waitFor(() => expect(api.calls).toContain("setMcpAllowedTools:s1:srv1=get_a,get_b,get_c"));
    fireEvent.click(screen.getByRole("checkbox", { name: "Allow get_d" }));
    await waitFor(() => expect(api.calls.some((c) => c === "setMcpAllowedTools:s1:srv1=null")).toBe(true));
  });

  it("Remove asks twice, and takes the connection out of the list", async () => {
    const { api } = await openDetail("srv1", { mcpServers: [srv("srv1"), srv("srv2")] });
    fireEvent.click(screen.getByRole("button", { name: "Remove" }));
    expect(api.calls).not.toContain("removeMcpServer:srv1");
    fireEvent.click(screen.getByRole("button", { name: "Remove for good" }));
    await waitFor(() => expect(api.calls).toContain("removeMcpServer:srv1"));
    await waitFor(() => expect(screen.queryByRole("heading", { name: "srv1" })).toBeNull());
  });

  it("a connected OAuth app says where its token came from and can sign out", async () => {
    const { api } = await openDetail("srv1", { mcpServers: [srv("srv1", { authKind: "oauth", oauthStatus: "connected", oauthVia: "cli" })] });
    expect(screen.getByText("Connected with the GitHub CLI's sign-in")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "More for srv1" }));
    fireEvent.click(await screen.findByRole("menuitem", { name: "Sign out" }));
    await waitFor(() => expect(api.calls).toContain("disconnectMcpOauth:srv1"));
  });

  it("Reconnect on an OAuth server starts its sign-in", async () => {
    const { api } = await openDetail("srv1", { mcpServers: [srv("srv1", { authKind: "oauth", oauthStatus: "reconnect_needed" })] });
    fireEvent.click(screen.getByRole("button", { name: "Reconnect" }));
    await waitFor(() => expect(api.calls).toContain("startMcpOauth:srv1"));
  });

  it("Test dials the server and says what came back", async () => {
    const { api } = await openDetail("srv1", { mcpServers: [srv("srv1", { authKind: "secrets" })] });
    fireEvent.click(screen.getByRole("button", { name: "Test" }));
    await waitFor(() => expect(api.calls).toContain("testMcpServer:srv1"));
  });

  it("Edit opens the server form", async () => {
    await openDetail("srv1", { mcpServers: [srv("srv1")] });
    fireEvent.click(screen.getByRole("button", { name: "More for srv1" }));
    fireEvent.click(await screen.findByRole("menuitem", { name: "Edit server…" }));
    expect(await screen.findByRole("dialog", { name: "Edit srv1" })).toBeInTheDocument();
  });
});

describe("Cmd+F on the Connections page", () => {
  it("focuses the search field", async () => {
    await mount({ mcpServers: [srv("srv1")] });
    vi.spyOn(Element.prototype, "getClientRects").mockReturnValue([{}] as unknown as DOMRectList);
    fireEvent.keyDown(window, { key: "f", metaKey: true });
    expect(screen.getByRole("textbox", { name: "Search connections" })).toHaveFocus();
    vi.restoreAllMocks();
  });
});
