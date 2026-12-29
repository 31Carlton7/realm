// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { connectorById, connectorServerName } from "@realm/contracts";
import { StoreContext, createAppStore } from "../../../state/store";
import { fakeApi, mcpServer, type FakeData } from "../../../state/store.test-fakes";
import { DesignConnections, DesignFiles } from "./DesignFiles";
import { designSources } from "./design-sources";
import { Inspector } from "./Inspector";

afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

/** The row Realm registers for a connector, as Connect leaves it. */
const row = (id: string, extra: Parameters<typeof mcpServer>[1] = {}) => {
  const c = connectorById(id)!;
  return mcpServer(`m-${id}`, { name: connectorServerName(c), transport: "http", url: c.url, enabled: true, status: "connected", ...extra });
};
const card = (name: string) => screen.getByRole("group", { name });
const noop = () => {};

describe("the Design tab's connections", () => {
  it("is the third segment of the inspector's head, and draws what it is given", () => {
    const onTab = vi.fn();
    const { rerender } = render(<Inspector element={null} onTab={onTab} />);
    fireEvent.click(screen.getByRole("radio", { name: "Design" }));
    expect(onTab).toHaveBeenCalledWith("design");
    rerender(<Inspector element={null} tab="design" design={<p>design files</p>} />);
    expect(screen.getByText("design files")).toBeTruthy();
    expect(screen.queryByText("Click to select")).toBeNull();
  });

  it("with nothing connected: the empty state asks for a connection, and each card offers Connect with what it needs", () => {
    render(<DesignFiles sources={designSources([], { agentKind: "codex" })} onConnect={noop} onRetry={noop} onMarket={noop} />);
    expect(screen.getByText("Compare with a design")).toBeTruthy();
    expect(screen.getByText("Connect Figma or Paper to bring a frame in.")).toBeTruthy();
    expect(within(card("Figma desktop")).getByText(connectorById("figma-desktop")!.needs!)).toBeTruthy();
    expect(within(card("Paper desktop")).getByText("Needs Paper Desktop open with a file.")).toBeTruthy();
    for (const name of ["Figma desktop", "Paper desktop"]) {
      expect(within(card(name)).getByRole("button", { name: "Connect" })).toBeTruthy();
      expect(within(card(name)).queryByRole("button", { name: "Try again" })).toBeNull();
    }
  });

  it("offline: the connector's offline line and Try again, never Connect", () => {
    const onRetry = vi.fn(), onConnect = vi.fn();
    render(<DesignFiles sources={designSources([row("paper-desktop", { status: "error" })], { agentKind: "codex" })} onConnect={onConnect} onRetry={onRetry} onMarket={noop} />);
    const paper = card("Paper desktop");
    expect(within(paper).getByText("Paper Desktop isn't open with a file.")).toBeTruthy();
    expect(within(paper).queryByRole("button", { name: "Connect" })).toBeNull();
    fireEvent.click(within(paper).getByRole("button", { name: "Try again" }));
    expect(onRetry).toHaveBeenCalledWith(expect.objectContaining({ vendor: "paper", state: "offline" }));
    expect(onConnect).not.toHaveBeenCalled();
  });

  it("ready: Ready and the tools count as the Connections page writes it, with no button, and the empty state's line moves on", () => {
    const tools = ["get_selection", "get_screenshot", "write_html"].map((name) => ({ name, description: "" }));
    render(<DesignFiles sources={designSources([row("paper-desktop", { tools })], { agentKind: "codex" })} onConnect={noop} onRetry={noop} onMarket={noop} />);
    const paper = card("Paper desktop");
    expect(within(paper).getByText("Ready · 3 tools")).toBeTruthy();
    expect(within(paper).queryByRole("button")).toBeNull();
    expect(screen.queryByText("Connect Figma or Paper to bring a frame in.")).toBeNull();
  });

  it("signed out: Connect on the remote server's card", () => {
    const onConnect = vi.fn();
    render(<DesignFiles sources={designSources([row("paper", { authKind: "oauth", oauthStatus: "reconnect_needed" })], { agentKind: "codex" })} onConnect={onConnect} onRetry={noop} onMarket={noop} />);
    const paper = card("Paper");
    expect(within(paper).getByText("Signed out")).toBeTruthy();
    fireEvent.click(within(paper).getByRole("button", { name: "Connect" }));
    expect(onConnect).toHaveBeenCalledWith(expect.objectContaining({ vendor: "paper", state: "signedOut" }));
  });

  it("a Claude session whose tools list claude.ai's Figma connector has Figma through it", () => {
    render(<DesignFiles sources={designSources([], { agentKind: "claude", agentTools: ["mcp__claude_ai_Figma__get_screenshot"] })} onConnect={noop} onRetry={noop} onMarket={noop} />);
    const figma = card("Figma");
    expect(within(figma).getByText("Connected through Claude")).toBeTruthy();
    expect(within(figma).queryByRole("button")).toBeNull();
    // Realm itself cannot bring a frame in through the agent's connector.
    expect(screen.getByText("Connect Figma or Paper to bring a frame in.")).toBeTruthy();
  });

  it("a Claude session Realm cannot vouch for never says Connected through Claude, and Connect's tooltip says what is true", () => {
    render(<DesignFiles sources={designSources([], { agentKind: "claude", agentTools: null })} onConnect={noop} onRetry={noop} onMarket={noop} />);
    expect(screen.queryByText("Connected through Claude")).toBeNull();
    const connect = within(card("Figma desktop")).getByRole("button", { name: "Connect" });
    expect(connect.getAttribute("title")).toContain(connectorById("figma-desktop")!.setup!);
    expect(connect.getAttribute("title")).toContain("A Claude session can also use claude.ai's Figma connector");
  });

  it("a card's lines are short enough for two lines beside its button", () => {
    // ~20 characters a line fit beside Connect or Try again in the 300px column; the live check measures the rendered lines.
    for (const id of ["figma-desktop", "paper-desktop"]) {
      const c = connectorById(id)!;
      for (const line of [c.needs!, c.offline!]) expect(line.length, line).toBeLessThanOrEqual(40);
    }
  });

  it("Connect and Try again are busy while they run", () => {
    render(<DesignFiles sources={designSources([row("figma-desktop", { status: "error" })], { agentKind: "codex" })} busy={{ "figma-desktop": true, "paper-desktop": true }} onConnect={noop} onRetry={noop} onMarket={noop} />);
    const retry = within(card("Figma desktop")).getByRole("button", { name: "Trying…" });
    const connect = within(card("Paper desktop")).getByRole("button", { name: "Connecting…" });
    for (const b of [retry, connect]) { expect((b as HTMLButtonElement).disabled).toBe(true); expect(b.getAttribute("aria-busy")).toBe("true"); }
  });
});

describe("the Design tab, wired to the market", () => {
  async function mount(overrides: FakeData = {}) {
    const api = fakeApi(overrides);
    const store = createAppStore(api);
    await store.getState().boot();
    const opened: string[] = [];
    vi.stubGlobal("open", (url: string) => { opened.push(url); return null; });
    render(<StoreContext.Provider value={store}><DesignConnections spaceId="s1" session={{ agentKind: "codex" }} /></StoreContext.Provider>);
    await waitFor(() => expect(api.calls).toContain("listMcpServers:s1"));
    return { api, store, opened };
  }

  it("Connect adds the card's own connector through the market's connect path, once", async () => {
    const { api } = await mount();
    fireEvent.click(within(await screen.findByRole("group", { name: "Paper desktop" })).getByRole("button", { name: "Connect" }));
    await waitFor(() => expect(api.calls).toContain(`addMcpServer:${connectorServerName(connectorById("paper-desktop")!)}`));
    expect(api.calls.filter((c) => c.startsWith("addMcpServer:"))).toEqual([`addMcpServer:${connectorServerName(connectorById("paper-desktop")!)}`]);
    // Added with no sign-in, the card now reads the new row rather than offering Connect again.
    await waitFor(() => expect(within(card("Paper desktop")).queryByRole("button", { name: "Connect" })).toBeNull());
    // The hub connects when asked for the new row's tools, after the row exists, so the card settles.
    const added = api.calls.findIndex((c) => c.startsWith("addMcpServer:"));
    const listed = api.calls.findIndex((c) => c.startsWith("mcpToolsList:"));
    expect(listed).toBeGreaterThan(added);
  });

  it("Connect on a server switched off in this space switches it on, rather than doing nothing", async () => {
    const { api } = await mount({ mcpServers: [row("paper-desktop", { enabled: false })] });
    fireEvent.click(within(await screen.findByRole("group", { name: "Paper desktop" })).getByRole("button", { name: "Connect" }));
    await waitFor(() => expect(api.calls).toContain("setMcpEnabled:s1:m-paper-desktop=true"));
    expect(api.calls.filter((c) => c.startsWith("addMcpServer:"))).toHaveLength(0);
    await waitFor(() => expect(within(card("Paper desktop")).queryByRole("button", { name: "Connect" })).toBeNull());
    expect(within(card("Paper desktop")).getByText(/^Ready/)).toBeTruthy();
  });

  it("says why when the server cannot be switched on", async () => {
    const { api } = await mount({ mcpServers: [row("paper-desktop", { enabled: false })] });
    api.setMcpEnabled = async () => { throw new Error("The server is gone."); };
    fireEvent.click(within(await screen.findByRole("group", { name: "Paper desktop" })).getByRole("button", { name: "Connect" }));
    expect(await within(card("Paper desktop")).findByText("Realm couldn't turn Paper (desktop app) on in this space: The server is gone.")).toBeTruthy();
  });

  it("never takes a row from another space's Connections page for this space's", async () => {
    const { api, store } = await mount();
    // The Connections page last showed space s2, whose list holds a Paper Desktop row of its own.
    store.setState({ mcpPanelSpaceId: "s2", mcpServers: [row("paper-desktop", { id: "m-other" } as never)] });
    fireEvent.click(within(screen.getByRole("group", { name: "Paper desktop" })).getByRole("button", { name: "Connect" }));
    await waitFor(() => expect(api.calls).toContain(`addMcpServer:${connectorServerName(connectorById("paper-desktop")!)}`));
    expect(api.calls.some((c) => c.includes("m-other"))).toBe(false);
  });

  it("Connect on a signed-out card signs that row in again rather than adding a twin", async () => {
    const { api, opened } = await mount({ mcpServers: [row("paper", { authKind: "oauth", oauthStatus: "reconnect_needed" })] });
    fireEvent.click(within(await screen.findByRole("group", { name: "Paper" })).getByRole("button", { name: "Connect" }));
    await waitFor(() => expect(api.calls).toContain("startMcpOauth:m-paper"));
    expect(api.calls.filter((c) => c.startsWith("addMcpServer:"))).toHaveLength(0);
    expect(opened).toHaveLength(1);
  });

  it("Try again retries the offline card's own server", async () => {
    const { api } = await mount({ mcpServers: [row("paper-desktop", { status: "error" })] });
    fireEvent.click(within(await screen.findByRole("group", { name: "Paper desktop" })).getByRole("button", { name: "Try again" }));
    await waitFor(() => expect(api.calls).toContain("retryMcpServer:m-paper-desktop"));
    // The hub connects when asked for tools, so the card settles rather than reading not checked yet.
    await waitFor(() => expect(api.calls).toContain("mcpToolsList:m-paper-desktop"));
  });

  it("Open the connector market opens the Add a connection sheet", async () => {
    await mount();
    expect(screen.queryByRole("dialog", { name: "Add a connection" })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Open the connector market" }));
    const sheet = screen.getByRole("dialog", { name: "Add a connection" });
    expect(within(sheet).getByRole("button", { name: "Linear" })).toBeTruthy();
  });
});
