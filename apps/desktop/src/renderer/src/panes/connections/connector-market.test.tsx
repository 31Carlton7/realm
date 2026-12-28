import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { CONNECTORS, PAGE_REF_IDS, connectorServerName } from "@realm/contracts";
import { ConnectionsPage, connectorState } from "./ConnectionsPage";
import { StoreContext, createAppStore } from "../../state/store";
import { fakeApi, item, mcpServer, type FakeData } from "../../state/store.test-fakes";

afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

const pageItem = (spaceId: string) => item(`pg-${spaceId}`, spaceId, { kind: "connections-page", title: "Connections", refId: PAGE_REF_IDS["connections-page"] });

async function mount(overrides: FakeData = {}) {
  const api = fakeApi(overrides);
  const store = createAppStore(api);
  await store.getState().boot();
  const opened: string[] = [];
  vi.stubGlobal("open", (url: string) => { opened.push(url); return null; });
  render(<StoreContext.Provider value={store}><ConnectionsPage item={pageItem("s1")} visible /></StoreContext.Provider>);
  return { store, api, opened };
}

const linear = CONNECTORS.find((c) => c.id === "linear")!;
const slack = CONNECTORS.find((c) => c.id === "slack")!;
const figma = CONNECTORS.find((c) => c.id === "figma")!;
const connectorRow = (c: typeof linear, extra: Parameters<typeof mcpServer>[1] = {}) =>
  mcpServer(`m-${c.id}`, { name: connectorServerName(c), transport: "http", url: c.url, scope: { kind: "space", spaceId: "s1" }, ...extra });

/** The add sheet, opened from the page's own button. */
const openAdd = () => { fireEvent.click(screen.getByRole("button", { name: "Add connection" })); return screen.getByRole("dialog", { name: "Add a connection" }); };
const tile = (name: string) => within(screen.getByRole("dialog", { name: "Add a connection" })).getByRole("button", { name });
const listed = (name: string) => screen.getAllByRole("button", { name }).find((b) => b.classList.contains("cxr"))!;

describe("adding an app", () => {
  it("offers every app as a tile with its mark, and Your own server beside them", async () => {
    await mount();
    const sheet = openAdd();
    for (const c of CONNECTORS) expect(within(sheet).getByRole("button", { name: c.name })).toBeInTheDocument();
    expect(tile("Linear").querySelector(".brand")).not.toBeNull();
    expect(within(sheet).getByText("Your own server")).toBeInTheDocument();
  });

  it("Connect creates the vendor's remote server row ONCE and opens its sign-in", async () => {
    /* The mutant: mint a new row per press. An abandoned OAuth tab and a second press would leave
       two "realm-linear" servers, and the tools policy would apply to whichever won. */
    const { api, opened, store } = await mount();
    openAdd();
    fireEvent.click(tile("Linear"));
    await waitFor(() => expect(opened).toHaveLength(1));
    expect(api.calls.filter((c) => c === "addMcpServer:realm-linear")).toHaveLength(1);
    const row = store.getState().mcpServers.find((s) => s.name === connectorServerName(linear))!;
    expect(row).toMatchObject({ transport: "http", url: linear.url });
    expect(api.calls).toContain(`startMcpOauth:${row.id}`);
    expect(opened[0]).toContain(row.id);
    // The sheet puts itself away, and the row waits on the page for the sign-in to finish.
    expect(screen.queryByRole("dialog")).toBeNull();
    // Second press, from the row: same server, no second one.
    fireEvent.click(within(listed("Linear")).getByRole("button", { name: "Finish signing in" }));
    await waitFor(() => expect(opened).toHaveLength(2));
    expect(api.calls.filter((c) => c.startsWith("addMcpServer:"))).toHaveLength(1);
  });

  it("a server whose registration refuses Realm says so in the sheet, not in a toast, until Connect is pressed again", async () => {
    /* The mutant: let the refusal reach `run`, which toasts the raw error and leaves a row on
       "Finish signing in" as if a sign-in were waiting. */
    const { store, opened, api } = await mount({ mcpOauthStart: { mcp101: "registration-refused" } });
    openAdd();
    fireEvent.click(tile("Figma"));
    const line = await screen.findByRole("status");
    expect(line).toHaveTextContent("Figma only accepts listed apps for sign-in, so Realm can't sign in to it this way yet (HTTP 403).");
    expect(store.getState().toasts).toHaveLength(0);
    expect(opened).toHaveLength(0);
    // The row left behind asks for a token, one action to the one problem, not a repeat of Connect.
    expect(within(listed("Figma")).getByRole("button", { name: "Use a token" })).toBeInTheDocument();
    expect(within(listed("Figma")).queryByRole("button", { name: "Finish signing in" })).toBeNull();
    fireEvent.click(tile("Figma"));
    await waitFor(() => expect(api.calls.filter((c) => c === "startMcpOauth:mcp101")).toHaveLength(2));
    expect(api.calls.filter((c) => c.startsWith("addMcpServer:"))).toHaveLength(1);
  });

  it("a refused Figma offers the desktop app's server, which one click adds with no sign-in", async () => {
    /* The mutants: no way through on the refusal, or the desktop server started on OAuth. */
    const { api, opened, store } = await mount({ mcpOauthStart: { mcp101: "registration-refused" } });
    openAdd();
    expect(screen.queryByRole("button", { name: "Use Figma desktop app" })).toBeNull();
    fireEvent.click(tile("Figma"));
    fireEvent.click(await screen.findByRole("button", { name: "Use Figma desktop app" }));
    await waitFor(() => expect(store.getState().mcpServers.some((s) => s.name === "realm-figma-desktop")).toBe(true));
    const row = store.getState().mcpServers.find((s) => s.name === "realm-figma-desktop")!;
    expect(row).toMatchObject({ transport: "http", url: "http://127.0.0.1:3845/mcp" });
    expect(api.calls).not.toContain(`startMcpOauth:${row.id}`);
    expect(opened).toHaveLength(0);
    // Added, it lists as connected with no sign-in to do.
    expect(within(listed("Figma (desktop app)")).queryByRole("button")).toBeNull();
  });

  it("shows Paper beside Figma in its own mark, and Paper desktop connects with one click and no sign-in", async () => {
    /* The mutants: Paper drawn on the plain plug tile, or its desktop server started on OAuth. */
    const { api, opened, store } = await mount();
    openAdd();
    for (const name of ["Paper", "Paper (desktop app)"]) {
      expect(tile(name).querySelector(".brand:not(.brand-plain)")).not.toBeNull();
    }
    expect(tile("Paper (desktop app)")).toHaveTextContent("Paper desktopDesktop app");
    fireEvent.click(tile("Paper (desktop app)"));
    await waitFor(() => expect(store.getState().mcpServers.some((s) => s.name === "realm-paper-desktop")).toBe(true));
    const row = store.getState().mcpServers.find((s) => s.name === "realm-paper-desktop")!;
    expect(row).toMatchObject({ transport: "http", url: "http://127.0.0.1:29979/mcp" });
    expect(api.calls).not.toContain(`startMcpOauth:${row.id}`);
    expect(opened).toHaveLength(0);
    expect(within(listed("Paper (desktop app)")).queryByRole("button")).toBeNull();
  });

  it("a refused Paper offers Paper Desktop's server", async () => {
    await mount({ mcpOauthStart: { mcp101: "registration-refused" } });
    openAdd();
    fireEvent.click(tile("Paper"));
    expect(await screen.findByRole("button", { name: "Use Paper desktop app" })).toBeInTheDocument();
    // claude.ai carries no Paper connector, so Claude sessions are not pointed at one.
    expect(screen.queryByText(/Claude sessions can use Paper/)).toBeNull();
  });

  it("points Claude sessions at claude.ai's connector only while Figma's sign-in is refused", async () => {
    /* Linear is refused too (mcp101), and claude.ai's connector is a claim made for Figma alone. */
    await mount({ mcpOauthStart: { mcp101: "registration-refused", mcp102: "registration-refused" } });
    const claudeLine = /Claude sessions can use .* through claude\.ai's own connector/;
    openAdd();
    fireEvent.click(tile("Linear"));
    await screen.findByRole("status");
    expect(screen.queryByText(claudeLine)).toBeNull();
    fireEvent.click(tile("Figma"));
    expect(await screen.findByText(claudeLine)).toHaveTextContent("Claude sessions can use Figma");
    expect(screen.getAllByText(claudeLine)).toHaveLength(1);
  });

  it("a vendor that issues no client asks for the user's own app first, then signs in through the relay", async () => {
    /* Slack: no dynamic registration, and no loopback redirect. The mutant: start OAuth straight
       away, which the server refuses with "no client registered". */
    const { api, opened } = await mount();
    openAdd();
    fireEvent.click(tile("Slack"));
    const sheet = screen.getByRole("dialog", { name: "Connect Slack" });
    expect(sheet).toHaveTextContent("https://realm.computer/oauth/callback"); // the one thing nobody guesses right
    expect(opened).toHaveLength(0);
    fireEvent.change(within(sheet).getByRole("textbox", { name: "Client ID" }), { target: { value: "123.456" } });
    fireEvent.change(within(sheet).getByLabelText("Client secret"), { target: { value: "shh" } });
    fireEvent.click(within(sheet).getByRole("button", { name: "Continue to Slack" }));
    await waitFor(() => expect(opened).toHaveLength(1));
    expect(api.calls.some((c) => /^setMcpOauthClient:mcp\d+:123\.456:relay$/.test(c))).toBe(true);
    expect(api.calls.indexOf(api.calls.find((c) => c.startsWith("setMcpOauthClient"))!)).toBeLessThan(api.calls.indexOf(api.calls.find((c) => c.startsWith("startMcpOauth"))!));
  });

  it("Add it to Every space moves a new connection to the profile once it is added", async () => {
    const { api } = await mount();
    const sheet = openAdd();
    fireEvent.click(within(sheet).getByRole("radio", { name: "Every space" }));
    fireEvent.click(tile("Linear"));
    await waitFor(() => expect(api.calls.some((c) => c.startsWith("promoteMcpServer:"))).toBe(true));
  });

  it("an address in the search opens the server form at that address", async () => {
    await mount();
    const sheet = openAdd();
    fireEvent.change(within(sheet).getByRole("textbox", { name: "Search apps, or paste a server address" }), { target: { value: "https://mcp.example.com/mcp" } });
    fireEvent.click(within(sheet).getAllByRole("button", { name: "Add" })[0]!);
    const form = await screen.findByRole("dialog", { name: "Add an MCP server" });
    expect(within(form).getByLabelText("Server URL")).toHaveValue("https://mcp.example.com/mcp");
    expect(within(form).getByLabelText("Transport")).toHaveValue("http");
  });

  it("an app already added shows a tick and opens its detail instead of connecting again", async () => {
    const { api } = await mount({ mcpServers: [connectorRow(linear, { authKind: "oauth", oauthStatus: "connected" })] });
    await screen.findByRole("button", { name: "Linear" });
    openAdd();
    fireEvent.click(tile("Linear, added"));
    expect(await screen.findByRole("heading", { name: "Linear" })).toBeInTheDocument();
    expect(api.calls.some((c) => c.startsWith("addMcpServer:"))).toBe(false);
  });
});

describe("the list", () => {
  it("a row left behind by a Connect that failed for want of a client still asks for the app", async () => {
    /* The mutant: gate the form on `state === "none"`. The user pressed Connect once, the server
       refused ("no client registered"), and the row exists without a client: a second press must
       open the form, not fail the same way again. */
    const { opened } = await mount({ mcpServers: [connectorRow(slack, { authKind: "none" })] });
    await waitFor(() => expect(within(listed("Slack")).getByRole("button", { name: "Finish signing in" })).toBeInTheDocument());
    fireEvent.click(within(listed("Slack")).getByRole("button", { name: "Finish signing in" }));
    expect(screen.getByRole("dialog", { name: "Connect Slack" })).toBeInTheDocument();
    expect(opened).toHaveLength(0);
  });

  it("reads each app's state off the server row it registered", () => {
    expect(connectorState(linear, [connectorRow(linear, { authKind: "oauth", oauthStatus: "connected" })])).toBe("connected");
    expect(connectorState(linear, [connectorRow(linear, { authKind: "oauth", oauthStatus: "reconnect_needed" })])).toBe("reconnect");
    expect(connectorState(linear, [connectorRow(linear)])).toBe("pending");
    expect(connectorState(linear, [])).toBe("none");
  });

  it("puts what needs you first, one action to each, and a connected app under Connected with none", async () => {
    await mount({ mcpServers: [
      connectorRow(linear, { authKind: "oauth", oauthStatus: "connected", enabled: true, tools: [{ name: "a", description: "d" }] }),
      connectorRow(slack, { authKind: "oauth", oauthStatus: "reconnect_needed" }),
      mcpServer("m-bad", { name: "mobbin", transport: "http", url: "https://mobbin.com/mcp", status: "error", scope: { kind: "space", spaceId: "s1" } }),
    ] });
    await waitFor(() => expect(screen.getByRole("button", { name: "Slack" })).toBeInTheDocument());
    expect(within(listed("Slack")).getByRole("button", { name: "Sign in" })).toBeInTheDocument();
    expect(within(listed("mobbin")).getByText("Can't reach mobbin.com.")).toBeInTheDocument();
    expect(within(listed("mobbin")).getByRole("button", { name: "Try again" })).toBeInTheDocument();
    expect(within(listed("Linear")).getByText("1 tool")).toBeInTheDocument();
    expect(within(listed("Linear")).queryByRole("button", { name: /Sign in|Try again|Finish/ })).toBeNull();
    const order = screen.getAllByRole("button").map((b) => b.getAttribute("aria-label")).filter((n) => ["Slack", "mobbin", "Linear"].includes(n ?? ""));
    expect(order).toEqual(["Slack", "mobbin", "Linear"].sort((a, b) => (a === "Linear" ? 1 : b === "Linear" ? -1 : a.localeCompare(b))));
  });

  it("Try again on a server that cannot be reached retries it", async () => {
    const { api } = await mount({ mcpServers: [mcpServer("m-bad", { name: "mobbin", transport: "http", url: "https://mobbin.com/mcp", status: "circuit_open", scope: { kind: "space", spaceId: "s1" } })] });
    fireEvent.click(await within(await screen.findByRole("button", { name: "mobbin" })).findByRole("button", { name: "Try again" }));
    await waitFor(() => expect(api.calls).toContain("retryMcpServer:m-bad"));
  });

  it("Sign in on an OAuth server somebody added opens its sign-in", async () => {
    const { api, opened } = await mount({ mcpServers: [mcpServer("m1", { name: "acme", transport: "http", url: "https://mcp.acme.dev/", authKind: "oauth", oauthStatus: "reconnect_needed", scope: { kind: "space", spaceId: "s1" } })] });
    fireEvent.click(await within(await screen.findByRole("button", { name: "acme" })).findByRole("button", { name: "Sign in" }));
    await waitFor(() => expect(opened).toHaveLength(1));
    expect(api.calls).toContain("startMcpOauth:m1");
  });
});
