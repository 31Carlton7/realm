// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { connectorById, connectorServerName } from "@realm/contracts";
import { StoreContext, createAppStore } from "../../../state/store";
import { fakeApi, mcpServer, type FakeData } from "../../../state/store.test-fakes";
import type { DesignFrame } from "@realm/contracts";

const rpcCalls = vi.hoisted(() => ({ list: [] as Array<[string, unknown]>, frame: null as null | ((params: unknown) => Promise<unknown>) }));
vi.mock("../../../rpc/client", () => ({
  rpc: () => ({
    on: () => () => {},
    call: async (method: string, params: unknown) => {
      rpcCalls.list.push([method, params]);
      if (method === "browsers.designFrame" && rpcCalls.frame) return rpcCalls.frame(params);
      return { ok: true };
    },
  }),
}));
import { DesignConnections, DesignFiles, type ComparePart } from "./DesignFiles";
import { designSources } from "./design-sources";
import { framesKey, framesOf, resetFrames } from "./design-frames";
import { Inspector } from "./Inspector";

afterEach(() => { cleanup(); vi.unstubAllGlobals(); resetFrames(); rpcCalls.list = []; rpcCalls.frame = null; });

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
    expect(within(card("Paper desktop")).getByText("Needs Paper open with a file.")).toBeTruthy();
    for (const name of ["Figma desktop", "Paper desktop"]) {
      expect(within(card(name)).getByRole("button", { name: "Connect" })).toBeTruthy();
      expect(within(card(name)).queryByRole("button", { name: "Try again" })).toBeNull();
    }
  });

  it("offline: the connector's offline line and Try again, never Connect", () => {
    const onRetry = vi.fn(), onConnect = vi.fn();
    render(<DesignFiles sources={designSources([row("paper-desktop", { status: "error" })], { agentKind: "codex" })} onConnect={onConnect} onRetry={onRetry} onMarket={noop} />);
    const paper = card("Paper desktop");
    expect(within(paper).getByText("Paper isn't open with a file.")).toBeTruthy();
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
    // About 134px beside Connect or Try again in the 300px column: 36 characters drew three lines there. The live check measures the rendered lines.
    for (const id of ["figma-desktop", "paper-desktop"]) {
      const c = connectorById(id)!;
      for (const line of [c.needs!, c.offline!]) expect(line.length, line).toBeLessThanOrEqual(30);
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
  async function mount(overrides: FakeData = {}, session: Parameters<typeof DesignConnections>[0]["session"] = { agentKind: "codex" }) {
    const api = fakeApi(overrides);
    const store = createAppStore(api);
    await store.getState().boot();
    const opened: string[] = [];
    vi.stubGlobal("open", (url: string) => { opened.push(url); return null; });
    render(<StoreContext.Provider value={store}><DesignConnections spaceId="s1" session={session} framesKey={PAGE} /></StoreContext.Provider>);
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

const PAGE = framesKey("session-1", "http://localhost:3000/");
const LINK = "https://www.figma.com/design/abc123/Fieldnote?node-id=12-408";
const HERO: DesignFrame = { link: LINK, name: "Hero / Desktop", file: "Fieldnote", nodeId: "12:408",
  image: { path: "/home/tmp/attachments/x-Hero.png", mime: "image/png" }, thumbnail: "data:image/png;base64,iVBORw0KGgo=", context: "<section />" };

describe("a Figma frame brought into the Design tab", () => {
  async function mount(servers = [row("figma-desktop", { tools: [{ name: "get_screenshot", description: "" }] })], session: Parameters<typeof DesignConnections>[0]["session"] = { agentKind: "codex" }) {
    const api = fakeApi({ mcpServers: servers });
    const store = createAppStore(api);
    await store.getState().boot();
    render(<StoreContext.Provider value={store}><DesignConnections spaceId="s1" session={session} framesKey={PAGE} /></StoreContext.Provider>);
    await waitFor(() => expect(api.calls).toContain("listMcpServers:s1"));
    return { api, store };
  }
  const paste = (text: string) => fireEvent.paste(screen.getByRole("textbox", { name: "Figma link" }), { clipboardData: { getData: () => text } });

  it("a pasted link is read through Figma desktop and lands as the current row, with its picture, file and node", async () => {
    rpcCalls.frame = async () => HERO;
    await mount();
    paste(LINK);
    await waitFor(() => expect(framesOf(PAGE).frames).toHaveLength(1));
    expect(rpcCalls.list).toContainEqual(["browsers.designFrame", { spaceId: "s1", link: LINK }]);
    const pick = screen.getByRole("button", { name: "Hero / Desktop" });
    expect(pick.getAttribute("aria-pressed")).toBe("true");
    expect(within(pick).getByText("Fieldnote · node 12:408")).toBeTruthy();
    expect(pick.querySelector("img")?.getAttribute("src")).toBe(HERO.thumbnail);
    expect(screen.queryByText("Compare with a design")).toBeNull();
  });

  it("Use selection asks for the Figma app's selection, and a failure is the sentence the server wrote", async () => {
    rpcCalls.frame = async () => { throw new Error("Nothing is selected in Figma. Select a frame and try again."); };
    await mount();
    fireEvent.click(screen.getByRole("button", { name: "Use selection" }));
    expect(await screen.findByRole("alert")).toHaveProperty("textContent", "Nothing is selected in Figma. Select a frame and try again.");
    expect(rpcCalls.list).toContainEqual(["browsers.designFrame", { spaceId: "s1", selection: true }]);
    expect(framesOf(PAGE).frames).toEqual([]);
  });

  it("several frames can be linked, one is current, and Remove in a row's ⋯ takes it off", async () => {
    rpcCalls.frame = async (p) => ((p as { link: string }).link === LINK ? HERO : { ...HERO, link: `${LINK}0`, name: "Pricing / Annual", nodeId: "14:22" });
    await mount();
    paste(LINK);
    await waitFor(() => expect(framesOf(PAGE).frames).toHaveLength(1));
    paste(`${LINK}0`);
    await waitFor(() => expect(framesOf(PAGE).frames).toHaveLength(2));
    const hero = screen.getByRole("button", { name: "Hero / Desktop" });
    expect(hero.getAttribute("aria-pressed")).toBe("false");
    fireEvent.click(hero);
    expect(hero.getAttribute("aria-pressed")).toBe("true");
    fireEvent.click(screen.getByRole("button", { name: "More for Hero / Desktop" }));
    fireEvent.click(screen.getByRole("menuitem", { name: /Remove/ }));
    expect(framesOf(PAGE)).toMatchObject({ frames: [{ name: "Pricing / Annual" }], current: "node:14:22" });
  });

  it("with only claude.ai's connector, a link makes a row Realm did not read: no call, no picture, Use selection not offered", async () => {
    await mount([], { agentKind: "claude", agentTools: ["mcp__claude_ai_Figma__get_screenshot"] });
    expect(screen.getByText("Paste a Figma link for the agent to read.")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Use selection" })).toBeNull();
    paste(LINK);
    await waitFor(() => expect(framesOf(PAGE).frames).toHaveLength(1));
    expect(framesOf(PAGE).frames[0]).toMatchObject({ link: LINK, name: "Fieldnote · 12:408", image: null, thumbnail: null, context: null });
    expect(rpcCalls.list.filter(([m]) => m === "browsers.designFrame")).toEqual([]);
  });

  it("with no route to Figma there is no field, only the empty state", async () => {
    await mount([]);
    expect(screen.queryByRole("textbox", { name: "Figma link" })).toBeNull();
    expect(screen.getByText("Connect Figma or Paper to bring a frame in.")).toBeTruthy();
  });
});

describe("the Design tab's foot with a frame", () => {
  it("is Build it with nothing selected, and Match this frame with an element, each beside Send to prompter", () => {
    const onMatch = vi.fn(), onFrameSend = vi.fn();
    const { rerender } = render(<Inspector element={null} tab="design" frame="Hero / Desktop" model="Opus 5.6" onMatch={onMatch} onFrameSend={onFrameSend} />);
    expect(screen.getByText("Hero / Desktop")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Build it" }));
    expect(onMatch).toHaveBeenCalledTimes(1);
    fireEvent.click(screen.getByRole("button", { name: "Send to prompter" }));
    expect(onFrameSend).toHaveBeenCalledTimes(1);
    rerender(<Inspector element={{ selector: "section#hero", tag: "section" } as never} tab="design" frame="Hero / Desktop" model="Opus 5.6" onMatch={onMatch} onFrameSend={onFrameSend} />);
    expect(screen.queryByRole("button", { name: "Build it" })).toBeNull();
    const match = screen.getByRole("button", { name: "Match this frame" });
    expect(match.className).toContain("primary");
    expect(match.getAttribute("title")).toBe("Ask Opus 5.6 to change the page to match the frame");
  });

  it("with no frame current, the foot is the change list's as before", () => {
    render(<Inspector element={null} tab="design" frame={null} />);
    expect(screen.queryByRole("button", { name: "Build it" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Match this frame" })).toBeNull();
  });
});

describe("Compare in the Design tab", () => {
  const frames = (compare: ComparePart | undefined) => ({
    page: { frames: [{ id: "node:12:408", link: null, name: "Hero / Desktop", file: "Fieldnote", nodeId: "12:408", image: null, thumbnail: "data:image/png;base64,iVBORw0KGgo=", context: null }], current: "node:12:408" },
    reading: null, error: null, readable: true, onLink: noop, onSelection: noop, onChoose: noop, onRemove: noop, compare,
  });

  it("offers the four ways by their words, Overlay's opacity only under Overlay, and Escape goes back to Off", () => {
    const onMode = vi.fn(), onOpacity = vi.fn();
    const { rerender } = render(<DesignFiles sources={designSources([], { agentKind: "codex" })} frames={frames({ mode: "off", opacity: 0.5, onMode, onOpacity })} onConnect={noop} onRetry={noop} onMarket={noop} />);
    const group = screen.getByRole("group", { name: "Compare" });
    expect(within(group).getAllByRole("radio").map((r) => r.getAttribute("aria-label"))).toEqual(["Off", "Overlay", "Swipe", "Side by side"]);
    expect(within(group).getByRole("radio", { name: "Off" })).toBeChecked();
    expect(screen.queryByRole("slider", { name: "Frame opacity" })).toBeNull();
    fireEvent.click(within(group).getByRole("radio", { name: "Swipe" }));
    expect(onMode).toHaveBeenLastCalledWith("swipe");

    rerender(<DesignFiles sources={designSources([], { agentKind: "codex" })} frames={frames({ mode: "overlay", opacity: 0.5, onMode, onOpacity })} onConnect={noop} onRetry={noop} onMarket={noop} />);
    const slider = screen.getByRole("slider", { name: "Frame opacity" });
    expect(slider).toHaveValue("50");
    fireEvent.change(slider, { target: { value: "80" } });
    expect(onOpacity).toHaveBeenLastCalledWith(0.8);
    fireEvent.keyDown(within(group).getByRole("radio", { name: "Overlay" }), { key: "Escape" });
    expect(onMode).toHaveBeenLastCalledWith("off");
  });

  it("is not drawn for a frame with nothing to compare", () => {
    render(<DesignFiles sources={designSources([], { agentKind: "codex" })} frames={frames(undefined)} onConnect={noop} onRetry={noop} onMarket={noop} />);
    expect(screen.queryByRole("group", { name: "Compare" })).toBeNull();
  });
});
