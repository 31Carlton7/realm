import { describe, expect, it } from "vitest";
import { act, render, screen, fireEvent, waitFor, within } from "@testing-library/react";
import { MCP_SECRET_STORAGE_NOTE } from "@realm/contracts";
import { SpacePage } from "../../panes/space/SpacePage";
import { MCP_STILL_STARTING_MS } from "./McpSection";
import { StoreContext, createAppStore } from "../../state/store";
import { fakeApi, item, mcpServer, mcpTool, session } from "../../state/store.test-fakes";

async function mount(overrides: Parameters<typeof fakeApi>[0] = {}) {
  const api = fakeApi(overrides);
  const store = createAppStore(api);
  await store.getState().boot();
  // Since Plan 12 W3 the settings home is the space PAGE; McpSection is its Connections tab, and it
  // does not mount (or fetch) until that tab is selected.
  render(<StoreContext.Provider value={store}><SpacePage item={item("pg1", "s1", { kind: "space-page", title: "Overview", refId: "s1" })} visible /></StoreContext.Provider>);
  fireEvent.click(screen.getByRole("radio", { name: "Connections" }));
  // McpSection fetches on mount — wait for that before asserting on its contents.
  await waitFor(() => expect(api.calls).toContain("listMcpServers:s1"));
  return { store, api };
}

/* The two per-space "enabled" toggles are SWITCHES, not checkboxes. A switch is a setting that takes
   effect the moment you flip it — which these do, straight down the rpc. A checkbox is a choice
   inside a set you are about to act on, which is what the tool allowlist below still is. */
describe("McpSection", () => {

  it("adding a server makes it appear, enabled for this space", async () => {
    const { store } = await mount();
    fireEvent.click(screen.getByRole("button", { name: "Add server" }));
    fireEvent.change(screen.getByRole("textbox", { name: "Server name" }), { target: { value: "Everything" } });
    fireEvent.change(screen.getByRole("textbox", { name: "Command" }), { target: { value: "npx" } });
    fireEvent.click(screen.getByRole("button", { name: "Add" }));
    await waitFor(() => expect(screen.getByText("Everything")).toBeInTheDocument());
    const row = screen.getByText("Everything").closest(".mcp-row") as HTMLElement;
    expect(within(row).getByRole("switch", { name: "Everything in this space" })).toBeChecked();
    expect(store.getState().mcpServers.some((s) => s.name === "Everything" && s.enabled)).toBe(true);
  });

  it("the Enabled toggle is wired to THIS space — the per-space opt-in, not a global flag", async () => {
    const srv = mcpServer("m1", { name: "srv1", enabled: true, tools: [] });
    const { api } = await mount({ mcpServers: [srv] });
    const row = (await screen.findByText("srv1")).closest(".mcp-row") as HTMLElement;
    fireEvent.click(within(row).getByRole("switch", { name: "srv1 in this space" }));
    // The named mutant (Plan 12 W3): the panel, re-mounted inside the space page, sending the
    // toggle for some other space than the one whose page this is.
    await waitFor(() => expect(api.calls).toContain("setMcpEnabled:s1:m1=false"));
  });

  it("says when a server ships views, and its Show views switch is on until turned off — for the server, in every space", async () => {
    // THE MUTANT: no switch, or one wired per space. A person who wants Figma's views gone wants
    // them gone everywhere they use Figma, and can only say so where the row is.
    const viewing = mcpServer("m1", { name: "charts", enabled: true, tools: [{ name: "show_chart", description: "", view: "ui://charts/bar.html" }, { name: "refresh_chart", description: "", view: "ui://charts/bar.html", appOnly: true }] });
    const plain = mcpServer("m2", { name: "plain", enabled: true, tools: [mcpTool("echo")] });
    const { api } = await mount({ mcpServers: [viewing, plain] });
    const row = (await screen.findByText("charts")).closest(".mcp-row") as HTMLElement;
    expect(within(row).getByText("Views")).toBeInTheDocument();
    const show = within(row).getByRole("switch", { name: "Show charts's views" });
    expect(show).toBeChecked();
    // A tool only the view may call says so in the tools list, where its allowlist box is.
    expect(within(row).getByRole("checkbox", { name: /refresh_chart/ }).closest("label")?.textContent).toContain("For its view");
    fireEvent.click(show);
    await waitFor(() => expect(api.calls).toContain("setMcpShowViews:m1=false"));
    await waitFor(() => expect(within(row).getByRole("switch", { name: "Show charts's views" })).not.toBeChecked());
    // A server that ships none says nothing about them, and offers no switch for what it does not have.
    const other = screen.getByText("plain").closest(".mcp-row") as HTMLElement;
    expect(within(other).queryByText("Views")).toBeNull();
    expect(within(other).queryByRole("switch", { name: /views/ })).toBeNull();
  });

  it("offers a stdio server's Stop when idle as the server's own switch, and none for a remote one", async () => {
    const browser = mcpServer("m1", { name: "playwright", enabled: true, tools: [mcpTool("browser_navigate")], stopWhenIdle: false });
    const remote = mcpServer("m2", { name: "vercel", transport: "http", command: "", url: "https://mcp.vercel.com", enabled: true, tools: [mcpTool("deploy")] });
    const { api } = await mount({ mcpServers: [browser, remote] });
    const row = (await screen.findByText("playwright")).closest(".mcp-row") as HTMLElement;
    const stop = within(row).getByRole("switch", { name: "Stop playwright when idle" });
    // Off as the server reported it: it holds a browser session.
    expect(stop).not.toBeChecked();
    fireEvent.click(stop);
    await waitFor(() => expect(api.calls).toContain("setMcpStopWhenIdle:m1=true"));
    await waitFor(() => expect(within(row).getByRole("switch", { name: "Stop playwright when idle" })).toBeChecked());
    const other = screen.getByText("vercel").closest(".mcp-row") as HTMLElement;
    expect(within(other).queryByRole("switch", { name: /when idle/ })).toBeNull();
  });

  it("toggling a tool checkbox sends the explicit allowlist; re-checking everything restores null", async () => {
    const srv = mcpServer("m1", { name: "srv1", enabled: true, tools: [mcpTool("a"), mcpTool("b")] });
    const { api } = await mount({ mcpServers: [srv] });
    const row = (await screen.findByText("srv1")).closest(".mcp-row") as HTMLElement;
    fireEvent.click(within(row).getByRole("checkbox", { name: "a" }));
    await waitFor(() => expect(api.calls).toContain("setMcpAllowedTools:s1:m1=b"));
    fireEvent.click(within(row).getByRole("checkbox", { name: "a" }));
    await waitFor(() => expect(api.calls.at(-1)).toBe("setMcpAllowedTools:s1:m1=null"));
  });

  it("an oauth-authKind server with no connection yet shows Connect, never the key form", async () => {
    const srv = mcpServer("m2", { name: "srv2", transport: "http", url: "https://mcp.example/", authKind: "oauth", oauthStatus: "unconfigured", enabled: true });
    await mount({ mcpServers: [srv] });
    const row = (await screen.findByText("srv2")).closest(".mcp-row") as HTMLElement;
    fireEvent.click(within(row).getByRole("button", { name: "Edit" }));
    expect(within(row).getByRole("button", { name: "Connect" })).toBeInTheDocument();
    expect(within(row).queryByRole("textbox", { name: "Headers key" })).toBeNull();
  });

  it("reconnect_needed shows Reconnect and a warning, never the key form", async () => {
    const srv = mcpServer("m3", { name: "srv3", transport: "http", url: "https://mcp.example/", authKind: "oauth", oauthStatus: "reconnect_needed", enabled: true });
    await mount({ mcpServers: [srv] });
    const row = (await screen.findByText("srv3")).closest(".mcp-row") as HTMLElement;
    fireEvent.click(within(row).getByRole("button", { name: "Edit" }));
    expect(within(row).getByRole("button", { name: "Reconnect" })).toBeInTheDocument();
    expect(within(row).getByText(/needs to be reauthorized/)).toBeInTheDocument();
    expect(within(row).queryByRole("textbox", { name: "Headers key" })).toBeNull();
  });

  it("mcp.serverStatus patches the state word idempotently", async () => {
    const srv = mcpServer("m4", { name: "srv4", status: "idle" });
    const { store } = await mount({ mcpServers: [srv] });
    await screen.findByText("srv4");
    const payload = { id: "m4", status: "connected" as const, oauthStatus: "unconfigured" as const };
    store.getState().applyMcpServerStatus(payload);
    const once = store.getState().mcpServers.find((s) => s.id === "m4");
    store.getState().applyMcpServerStatus(payload);
    const twice = store.getState().mcpServers.find((s) => s.id === "m4");
    expect(once).toEqual(twice);
    await waitFor(() => expect(screen.getByText("Connected")).toBeInTheDocument());
  });

  it("a connect nobody clicked for lists the row's tools as it turns Connected", async () => {
    // THE MUTANT: the tools broadcast is dropped (or patches nothing). The row reads Connected over
    // "Not connected yet — Refresh tools to connect" — what a circuit closing after its cool-off did.
    const srv = mcpServer("m8", { name: "srv8", status: "circuit_open", enabled: true, tools: [] });
    const { store, api } = await mount({ mcpServers: [srv], mcpToolsError: { m8: "connection refused" } });
    const row = (await screen.findByText("srv8")).closest(".mcp-row") as HTMLElement;
    expect(within(row).getByText(/Not connected yet/)).toBeInTheDocument();
    act(() => {
      store.getState().applyMcpServerStatus({ id: "m8", status: "connected", oauthStatus: "unconfigured" });
      store.getState().applyMcpServerTools({ id: "m8", tools: [mcpTool("echo"), mcpTool("boom")] });
    });
    expect(within(row).getByText("Connected")).toBeInTheDocument();
    expect(within(row).getByRole("checkbox", { name: /echo/ })).toBeChecked();
    expect(within(row).getByRole("checkbox", { name: /boom/ })).toBeChecked();
    expect(within(row).queryByText(/Not connected yet/)).toBeNull();
    expect(within(row).queryByText("connection refused")).toBeNull();
    expect(api.calls.some((c) => c.startsWith("mcpToolsList"))).toBe(false);
  });

  it("shows the secret storage note on the key form", async () => {
    await mount();
    fireEvent.click(screen.getByRole("button", { name: "Add server" }));
    // Scoped to the FORM: the tab carries the same note at panel level (W5's always-on disclosure), so
    // an unscoped query would pass on that one and stop proving the field itself is covered.
    const form = document.querySelector(".mcp-form") as HTMLElement;
    expect(within(form).getByText(MCP_SECRET_STORAGE_NOTE)).toBeInTheDocument();
  });

  it("editing the URL of an oauth-connected server warns before saving", async () => {
    const srv = mcpServer("m5", { name: "srv5", transport: "http", url: "https://old.example/", authKind: "oauth", oauthStatus: "connected", enabled: true });
    await mount({ mcpServers: [srv] });
    const row = (await screen.findByText("srv5")).closest(".mcp-row") as HTMLElement;
    fireEvent.click(within(row).getByRole("button", { name: "Edit" }));
    const urlInput = within(row).getByRole("textbox", { name: "Server URL" });
    fireEvent.change(urlInput, { target: { value: "https://new.example/" } });
    expect(within(row).getByText(/disconnects this server's OAuth connection/)).toBeInTheDocument();
  });

  it("an OAuth registration refusal shows its sentence under Connect, never as the app's error toast", async () => {
    const srv = mcpServer("m9", { name: "figma", transport: "http", url: "https://mcp.example/", enabled: true });
    const { store } = await mount({ mcpServers: [srv], mcpOauthStart: { m9: "registration-refused" } });
    const row = (await screen.findByText("figma")).closest(".mcp-row") as HTMLElement;
    fireEvent.click(within(row).getByRole("button", { name: "Edit" }));
    fireEvent.click(within(row).getByRole("button", { name: "Connect via OAuth instead" }));
    expect(await within(row).findByRole("status")).toHaveTextContent("only accepts listed apps for sign-in");
    expect(store.getState().toasts).toEqual([]);
  });

  it("a refusal mentions a client ID of the user's own only on a row that offers one", async () => {
    /* "Use a token instead" (the sheet with the client ID form) is drawn only while the row is not on
       OAuth. The mutant: mention it on a token-connected row needing Reconnect, which has no such button. */
    const fresh = mcpServer("m10", { name: "figma", transport: "http", url: "https://mcp.example/", enabled: true });
    const onOauth = mcpServer("m11", { name: "figma2", transport: "http", url: "https://mcp2.example/", enabled: true, authKind: "oauth", oauthStatus: "reconnect_needed" });
    await mount({ mcpServers: [fresh, onOauth], mcpOauthStart: { m10: "registration-refused", m11: "registration-refused" } });
    const mention = /client ID of your own for it, add it under Use a token instead/;

    const row = (await screen.findByText("figma")).closest(".mcp-row") as HTMLElement;
    fireEvent.click(within(row).getByRole("button", { name: "Edit" }));
    expect(within(row).queryByText(mention)).toBeNull();
    fireEvent.click(within(row).getByRole("button", { name: "Connect via OAuth instead" }));
    expect(await within(row).findByText(mention)).toBeInTheDocument();
    expect(within(row).getByRole("button", { name: "Use a token instead" })).toBeInTheDocument();

    const row2 = screen.getByText("figma2").closest(".mcp-row") as HTMLElement;
    fireEvent.click(within(row2).getByRole("button", { name: "Edit" }));
    fireEvent.click(within(row2).getByRole("button", { name: "Reconnect" }));
    await within(row2).findByRole("status");
    expect(within(row2).queryByText(mention)).toBeNull();
  });

  it("a refresh-tools failure renders inline as a result, never as the app's error toast", async () => {
    const srv = mcpServer("m6", { name: "srv6", enabled: true, tools: [] });
    const { store } = await mount({ mcpServers: [srv], mcpToolsError: { m6: "connection refused: ECONNREFUSED" } });
    const row = (await screen.findByText("srv6")).closest(".mcp-row") as HTMLElement;
    expect(within(row).getByText(/Not connected yet — Refresh tools to connect\./)).toBeInTheDocument();
    fireEvent.click(within(row).getByRole("button", { name: "Refresh tools" }));
    await waitFor(() => expect(within(row).getByText("connection refused: ECONNREFUSED")).toBeInTheDocument());
    expect(store.getState().toasts).toEqual([]);
  });

  it("circuit_open shows Retry with the reconnect-and-refresh copy", async () => {
    const srv = mcpServer("m7", { name: "srv7", status: "circuit_open", enabled: true });
    const { api } = await mount({ mcpServers: [srv] });
    const row = (await screen.findByText("srv7")).closest(".mcp-row") as HTMLElement;
    expect(within(row).getByText(/tries it again on its own after a short wait; Retry tries now and refreshes the connection\./)).toBeInTheDocument();
    fireEvent.click(within(row).getByRole("button", { name: "Retry" }));
    await waitFor(() => expect(api.calls).toContain("retryMcpServer:m7"));
  });

  it("names the space's agents and flags the ACP no-http-MCP caveat", async () => {
    await mount({ sessions: [session("se1", "s1", { agentKind: "acp:cursor" })] });
    await screen.findByText(/No MCP servers yet/);
    expect(screen.getByText(/Cursor reaches this space's enabled servers through Realm's gateway/)).toBeInTheDocument();
    expect(screen.getByText(/A build without http MCP support gets no tools\./)).toBeInTheDocument();
  });

  // Spec-review defects (fix commit): the oauth warning/controls used to live inside the non-stdio
  // branch, so switching an oauth row's Transport select to stdio silently hid them AND rendered the
  // forbidden env-var key form for an authKind==="oauth" row.
  it("switching an oauth row's transport in the edit form still warns and never shows the key form", async () => {
    const srv = mcpServer("m8", { name: "srv8", transport: "http", url: "https://mcp.example/", authKind: "oauth", oauthStatus: "connected", enabled: true });
    await mount({ mcpServers: [srv] });
    const row = (await screen.findByText("srv8")).closest(".mcp-row") as HTMLElement;
    fireEvent.click(within(row).getByRole("button", { name: "Edit" }));
    fireEvent.change(within(row).getByRole("combobox", { name: "Transport" }), { target: { value: "stdio" } });
    expect(within(row).getByText(/disconnects this server's OAuth connection/)).toBeInTheDocument();
    expect(within(row).getByRole("button", { name: "Disconnect" })).toBeInTheDocument();
    expect(within(row).queryByRole("textbox", { name: "Environment variables key" })).toBeNull();
  });

  // The preserve-vs-replace gate used to be `secretRows.length > 0`, so an empty "+ Add key" row (key
  // and value both blank) built `secrets: {}`, which `mcp.update` treats as REPLACE-WITH-NOTHING —
  // silently deleting every stored key on Save.
  it("clicking + Add key without typing anything, then Save, preserves existing keys", async () => {
    const srv = mcpServer("m9", { name: "srv9", enabled: true, envKeys: ["API_KEY"] });
    const { api, store } = await mount({ mcpServers: [srv] });
    const row = (await screen.findByText("srv9")).closest(".mcp-row") as HTMLElement;
    fireEvent.click(within(row).getByRole("button", { name: "Edit" }));
    fireEvent.click(within(row).getByRole("button", { name: "+ Add key" }));
    fireEvent.click(within(row).getByRole("button", { name: "Save" }));
    await waitFor(() => expect(api.calls).toContain("updateMcpServer:m9"));
    expect(store.getState().mcpServers.find((s) => s.id === "m9")?.envKeys).toEqual(["API_KEY"]);
  });

  it("shows the secret storage note on the edit form too, not just add", async () => {
    const srv = mcpServer("m10", { name: "srv10", enabled: true });
    await mount({ mcpServers: [srv] });
    const row = (await screen.findByText("srv10")).closest(".mcp-row") as HTMLElement;
    fireEvent.click(within(row).getByRole("button", { name: "Edit" }));
    expect(within(row).getByText(MCP_SECRET_STORAGE_NOTE)).toBeInTheDocument();
  });

  // ── folded in from W5's connections panel at the merge, against the surviving surface ──

  it("Test reports the live check's outcome, reached or failed", async () => {
    const srv = mcpServer("m20", { name: "srv20", enabled: true });
    const { api } = await mount({ mcpServers: [srv], mcpTest: { m20: { reached: false, detail: "could not start: spawn nope ENOENT" } } });
    const row = (await screen.findByText("srv20")).closest(".mcp-row") as HTMLElement;
    fireEvent.click(within(row).getByRole("button", { name: "Test" }));
    expect(await within(row).findByText("could not start: spawn nope ENOENT")).toBeInTheDocument();
    expect(api.calls).toContain("testMcpServer:m20");
  });

  it("says a server is still starting after a few seconds, and lets the test be cancelled", async () => {
    // A first `npx -y` run downloads the server before it answers; "Testing…" forever read as broken.
    const srv = mcpServer("m21", { name: "srv21", enabled: true });
    const { api } = await mount({ mcpServers: [srv] });
    api.delays["testMcpServer:m21"] = 60_000;
    const row = (await screen.findByText("srv21")).closest(".mcp-row") as HTMLElement;
    fireEvent.click(within(row).getByRole("button", { name: "Test" }));
    expect(within(row).getByText("Testing…")).toBeInTheDocument();
    expect(await within(row).findByText(/^Still starting/, {}, { timeout: MCP_STILL_STARTING_MS + 2_000 })).toBeInTheDocument();
    fireEvent.click(within(row).getByRole("button", { name: "Cancel" }));
    await waitFor(() => expect(api.calls).toContain("cancelMcpTest:m21"));
  }, MCP_STILL_STARTING_MS + 5_000);

  it("refuses a name the wire would reject, naming the rule rather than failing on save", async () => {
    const { api } = await mount();
    // "Add server" opens the sheet; "Add" inside it submits. Two names, because a submit that
    // repeats its own dialog's title reads as the same control twice.
    fireEvent.click(screen.getByRole("button", { name: "Add server" }));
    fireEvent.change(screen.getByRole("textbox", { name: "Server name" }), { target: { value: "my server!" } });
    fireEvent.change(screen.getByRole("textbox", { name: "Command" }), { target: { value: "npx" } });
    expect(screen.getByText("Letters, digits, underscore or hyphen only.")).toBeInTheDocument();
    const save = screen.getByRole("button", { name: "Add" });
    expect(save).toBeDisabled();
    fireEvent.click(save);
    expect(api.calls.some((c) => c.startsWith("addMcpServer:"))).toBe(false);
  });

  it("Disconnect calls mcp.oauth.disconnect", async () => {
    const srv = mcpServer("m11", { name: "srv11", transport: "http", url: "https://mcp.example/", authKind: "oauth", oauthStatus: "connected", enabled: true });
    const { api } = await mount({ mcpServers: [srv] });
    const row = (await screen.findByText("srv11")).closest(".mcp-row") as HTMLElement;
    fireEvent.click(within(row).getByRole("button", { name: "Edit" }));
    fireEvent.click(within(row).getByRole("button", { name: "Disconnect" }));
    await waitFor(() => expect(api.calls).toContain("disconnectMcpOauth:m11"));
  });

  it("a reconnect_needed server shows a reauth badge in the LIST, before Edit is ever opened", async () => {
    const srv = mcpServer("m12", { name: "srv12", transport: "http", url: "https://mcp.example/", authKind: "oauth", oauthStatus: "reconnect_needed", enabled: true });
    await mount({ mcpServers: [srv] });
    const row = (await screen.findByText("srv12")).closest(".mcp-row") as HTMLElement;
    expect(within(row).getByText("Needs reauth")).toBeInTheDocument();
    expect(within(row).queryByRole("button", { name: "Reconnect" })).toBeNull();
  });
});

/* ——— Plan 12 W4: scope groups, inherited-row discipline, scope movement, providers, honest dots.
   Mounted through the SPACE PAGE's Connections tab on purpose — proving the space-page panel carries
   the same grouped sections as the Connections page (which renders this very component). ——— */

describe("scoped server groups (W4)", () => {
  const scopedServers = () => [
    mcpServer("m-mine", { name: "mine", scope: { kind: "space", spaceId: "s1" } }),
    mcpServer("m-shared", { name: "shared", enabled: true, scope: { kind: "profile", profileId: "p1" } }),
    mcpServer("m-legacy", { name: "legacy" }), // pre-scoping → Everywhere
  ];

  it("groups rows This space / From Work / Everywhere", async () => {
    await mount({ mcpServers: scopedServers() });
    await screen.findByText("mine");
    expect(within(screen.getByRole("region", { name: "This space" })).getByText("mine")).toBeInTheDocument();
    expect(within(screen.getByRole("region", { name: "From Work" })).getByText("shared")).toBeInTheDocument();
    expect(within(screen.getByRole("region", { name: "Everywhere" })).getByText("legacy")).toBeInTheDocument();
  });

  it("an inherited server is NEVER editable in place: no bare Edit — the banner form survives behind 'Edit here…' (named mutant)", async () => {
    await mount({ mcpServers: scopedServers() });
    const row = (await screen.findByText("shared")).closest(".mcp-row") as HTMLElement;
    expect(within(row).queryByRole("button", { name: "Edit" })).toBeNull();
    fireEvent.click(within(row).getByRole("button", { name: "Edit here…" }));
    expect(within(row).getByText("Defined in Work. Changes here apply to every space of Work.")).toBeInTheDocument();
    // Still the one shared form — same fields, same component.
    expect(within(row).getByRole("textbox", { name: "Server name" })).toBeInTheDocument();
    // A this-space row keeps its plain in-place Edit, without the banner.
    const mine = screen.getByText("mine").closest(".mcp-row") as HTMLElement;
    fireEvent.click(within(mine).getByRole("button", { name: "Edit" }));
    expect(within(mine).queryByText(/Changes here apply to every space/)).toBeNull();
  });

  it("'Edit in profile' is the PRIMARY affordance and jumps to the profile page's Connections tab (Plan 14 W2)", async () => {
    const { store } = await mount({ mcpServers: scopedServers() });
    const row = (await screen.findByText("shared")).closest(".mcp-row") as HTMLElement;
    fireEvent.click(within(row).getByRole("button", { name: "Edit in profile" }));
    await waitFor(() => expect((store.getState().pageOverlay?.kind === "profile-page")).toBe(true));
    expect(store.getState().profilePageTab.p1).toBe("connections");
    // A jump, not the inline editor: no form opened in the row.
    expect(within(row).queryByRole("textbox", { name: "Server name" })).toBeNull();
    // A this-space row offers no jump — it is already at its defining scope.
    const mine = screen.getByText("mine").closest(".mcp-row") as HTMLElement;
    expect(within(mine).queryByRole("button", { name: "Edit in profile" })).toBeNull();
  });

  it("the inherited row's Enabled toggle rides the per-space wire with the vantage space id (named mutant: writing the defining scope)", async () => {
    const { api } = await mount({ mcpServers: scopedServers() });
    const row = (await screen.findByText("shared")).closest(".mcp-row") as HTMLElement;
    fireEvent.click(within(row).getByRole("switch", { name: "shared in this space" }));
    await waitFor(() => expect(api.calls).toContain("setMcpEnabled:s1:m-shared=false"));
    expect(api.calls.some((c) => c.startsWith("promoteMcpServer") || c.startsWith("demoteMcpServer"))).toBe(false);
  });

  it("Move to profile: confirm copy states the reach; Cancel fires nothing; confirm fires mcp.promote with the vantage space id and SERVER id (named mutant: wrong RPC / wrong scope id)", async () => {
    const { api } = await mount({ mcpServers: scopedServers() });
    const row = (await screen.findByText("mine")).closest(".mcp-row") as HTMLElement;
    fireEvent.click(within(row).getByRole("button", { name: "Move to profile…" }));
    expect(within(row).getByText("Move “mine” to Work? Other spaces in Work will see it; spaces that had it stay as they are.")).toBeInTheDocument();
    fireEvent.click(within(row).getByRole("button", { name: "Cancel" }));
    expect(api.calls.some((c) => c.startsWith("promoteMcpServer"))).toBe(false);
    fireEvent.click(within(row).getByRole("button", { name: "Move to profile…" }));
    fireEvent.click(within(row).getByRole("button", { name: "Move to profile" }));
    await waitFor(() => expect(api.calls).toContain("promoteMcpServer:s1:m-mine"));
    expect(api.calls.some((c) => c.startsWith("demoteMcpServer"))).toBe(false);
    // The re-read regroups the row under the profile.
    await waitFor(() => expect(within(screen.getByRole("region", { name: "From Work" })).getByText("mine")).toBeInTheDocument());
  });

  it("the symmetric demote from an inherited row fires mcp.demote with the same ids", async () => {
    const { api } = await mount({ mcpServers: scopedServers() });
    const row = (await screen.findByText("shared")).closest(".mcp-row") as HTMLElement;
    fireEvent.click(within(row).getByRole("button", { name: "Move to this space…" }));
    fireEvent.click(within(row).getByRole("button", { name: "Move to this space" }));
    await waitFor(() => expect(api.calls).toContain("demoteMcpServer:s1:m-shared"));
    expect(api.calls.some((c) => c.startsWith("promoteMcpServer"))).toBe(false);
    await waitFor(() => expect(within(screen.getByRole("region", { name: "This space" })).getByText("shared")).toBeInTheDocument());
  });

  it("removing an inherited server names its reach before the destructive click", async () => {
    await mount({ mcpServers: scopedServers() });
    const row = (await screen.findByText("shared")).closest(".mcp-row") as HTMLElement;
    fireEvent.click(within(row).getByRole("button", { name: "Remove…" }));
    expect(within(row).getByText("Removes it for every space of Work.")).toBeInTheDocument();
  });

  it("Realm's own tools render as provider rows whose switch rides mcp.setProviderEnabled for THIS space", async () => {
    const { api } = await mount();
    const toggle = await screen.findByRole("switch", { name: "Provider realm-browser in this space" });
    expect(toggle).toBeChecked(); // default ON — Realm's own code
    fireEvent.click(toggle);
    await waitFor(() => expect(api.calls).toContain("setMcpProviderEnabled:s1:realm-browser=false"));
    await waitFor(() => expect(screen.getByRole("switch", { name: "Provider realm-browser in this space" })).not.toBeChecked());
  });

  it("a provider this Mac cannot run says what it needs, where a switch would claim it was enabled", async () => {
    await mount({ mcpProviders: [
      { name: "realm-browser", enabled: true, offered: true, needs: null },
      { name: "realm-simulator", enabled: true, offered: false, needs: "Xcode or Android Studio" },
    ] });
    const row = (await screen.findByText("realm-simulator")).closest(".mcp-row") as HTMLElement;
    expect(within(row).getByText("Needs Xcode or Android Studio")).toBeInTheDocument();
    // THE MUTANT: draw the switch whatever `offered` says. The space's switch is on, so the row would
    // read "Enabled" over tools that are doing nothing on this Mac — the request shown as the outcome.
    expect(within(row).queryByRole("switch")).toBeNull();
    expect(within(row).queryByText("Enabled")).toBeNull();
    // A provider that runs here is untouched by its neighbour's state.
    expect(screen.getByRole("switch", { name: "Provider realm-browser in this space" })).toBeChecked();
  });

  it("a provider whose answer has not come in says Checking…, not Enabled and not a missing install", async () => {
    await mount({ mcpProviders: [{ name: "realm-simulator", enabled: true, offered: null, needs: "Xcode or Android Studio" }] });
    const row = (await screen.findByText("realm-simulator")).closest(".mcp-row") as HTMLElement;
    expect(within(row).getByText("Checking…")).toBeInTheDocument();
    // THE MUTANT: `offered !== false`. Not knowing reads as a yes, and the switch says "Enabled".
    expect(within(row).queryByRole("switch")).toBeNull();
    // …and the other way to be wrong: telling a Mac that has Xcode that it needs Xcode, a second
    // before the probe answers.
    expect(within(row).queryByText(/Needs/)).toBeNull();
  });

  it("a provider row has no status dot — in-process, there is no connection to have checked", async () => {
    await mount();
    const row = (await screen.findByText("realm-browser")).closest(".mcp-row") as HTMLElement;
    expect(row.querySelector(".status-dot")).toBeNull();
  });

  it("an idle server says 'Not checked yet' — the honest state, never an implied health check", async () => {
    await mount({ mcpServers: [mcpServer("m1", { name: "srv1", status: "idle" })] });
    await screen.findByText("srv1");
    expect(screen.getByText("Not checked yet")).toBeInTheDocument();
    expect(screen.queryByText("Idle")).toBeNull();
  });

  it("says a server's state in words, with no dot of its own (the one signal)", async () => {
    await mount({ mcpServers: [mcpServer("m1", { name: "srv1", status: "connected" }), mcpServer("m2", { name: "srv2", status: "circuit_open" })] });
    const row = (await screen.findByText("srv1")).closest(".mcp-row") as HTMLElement;
    expect(row.querySelector(".status-dot")).toBeNull();
    expect(within(row).getByText("Connected")).toHaveAttribute("data-state", "connected");
    const failing = screen.getByText("srv2").closest(".mcp-row") as HTMLElement;
    expect(within(failing).getByText("Circuit open")).toHaveAttribute("data-state", "circuit_open");
  });

});

/**
 * The per-space switch for whether Realm may press Approve on a sign-in it started. Its default is
 * the load-bearing part: the server reads an unset key as OFF (`SignInTickets.enabled`), and a
 * switch that rendered ON against that would be wrong about a permission in the direction that
 * matters.
 */
describe("approving agent CLI logins", () => {
  const SWITCH = "Approve agent CLI logins in this space";

  it("is off in a space that has never been asked", async () => {
    await mount();
    await waitFor(() => expect(screen.getByRole("switch", { name: SWITCH })).toBeInTheDocument());
    expect(screen.getByRole("switch", { name: SWITCH })).not.toBeChecked();
  });

  it("reads the space's own key, so one space's answer is not another's", async () => {
    const { api } = await mount({ settings: { "browsers.agentSignIn:s1": true } });
    await waitFor(() => expect(screen.getByRole("switch", { name: SWITCH })).toBeChecked());
    expect(api.calls).toContain("getSetting:browsers.agentSignIn:s1");
  });

  it("writes the space's key when flipped", async () => {
    const { api } = await mount();
    await waitFor(() => expect(screen.getByRole("switch", { name: SWITCH })).toBeInTheDocument());
    fireEvent.click(screen.getByRole("switch", { name: SWITCH }));
    await waitFor(() => expect(api.calls).toContain("setSetting:browsers.agentSignIn:s1=true"));
  });

  it("says what happens with it OFF, not only what happens with it on", async () => {
    // A label that described only the on state would leave a reader unsure the feature works at all
    // without it. It does — the terminal and the consent page arrive either way.
    await mount();
    await waitFor(() => expect(screen.getByRole("switch", { name: SWITCH })).toBeInTheDocument());
    expect(screen.getByText(/approving the sign-in is yours/)).toBeInTheDocument();
  });
});
