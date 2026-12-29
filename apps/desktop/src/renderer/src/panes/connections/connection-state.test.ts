import { describe, expect, it } from "vitest";
import { CONNECTORS, connectorServerName } from "@realm/contracts";
import { addressUrl, connectionEntries, connectionStatus, looksLikeAddress } from "./connection-state";
import { mcpServer } from "../../state/store.test-fakes";

const linear = CONNECTORS.find((c) => c.id === "linear")!;
const desktop = CONNECTORS.find((c) => c.id === "figma-desktop")!;
const remote = (extra: Parameters<typeof mcpServer>[1] = {}) => mcpServer("m1", { name: "acme", transport: "http", url: "https://mcp.acme.dev/x", enabled: true, ...extra });

describe("connectionStatus", () => {
  it("says a healthy connection's tools, and nothing needs the person", () => {
    expect(connectionStatus(remote({ status: "connected", tools: [{ name: "a", description: "" }, { name: "b", description: "" }] }), undefined))
      .toEqual({ needsYou: false, dot: "g", line: "2 tools" });
    expect(connectionStatus(remote(), undefined).line).toBe("Not checked yet");
    expect(connectionStatus(remote({ enabled: false, status: "connected" }), undefined).line).toBe("Off in this space · No tools");
  });

  it("asks for a sign-in with one action, in plain words", () => {
    expect(connectionStatus(remote({ authKind: "oauth", oauthStatus: "reconnect_needed" }), undefined)).toMatchObject({ needsYou: true, dot: "o", line: "Signed out", action: "signIn" });
    expect(connectionStatus(remote({ name: connectorServerName(linear) }), linear)).toMatchObject({ dot: "o", line: "Not signed in yet", action: "finish" });
  });

  it("names the host it cannot reach, with Try again, and says why for an app that has a reason", () => {
    expect(connectionStatus(remote({ status: "error" }), undefined)).toMatchObject({ dot: "r", line: "Can't reach mcp.acme.dev.", action: "retry" });
    expect(connectionStatus(remote({ status: "circuit_open" }), undefined).line).toContain("waiting before it tries again");
    expect(connectionStatus(remote({ name: connectorServerName(desktop), status: "error" }), desktop).line).toContain("The Figma app or its MCP server is off.");
  });

  it("a refusal is the problem, and the way through is a token", () => {
    expect(connectionStatus(remote({ name: connectorServerName(linear) }), linear, "Linear only lets listed apps in."))
      .toMatchObject({ dot: "r", line: "Linear only lets listed apps in.", action: "token" });
    // A connected app has outlived any refusal it once had.
    expect(connectionStatus(remote({ authKind: "oauth", oauthStatus: "connected", name: connectorServerName(linear) }), linear, "old").needsYou).toBe(false);
  });

  it("an app with no sign-in never asks for one", () => {
    expect(connectionStatus(remote({ name: connectorServerName(desktop) }), desktop).needsYou).toBe(false);
  });
});

describe("connectionEntries", () => {
  it("lists what needs you first, then by name, (Linear, never signed in, needs you too) and wears a connector's own name and mark", () => {
    const rows = [remote({ id: "m1", name: "zeta" }), remote({ id: "m2", name: connectorServerName(linear) }), remote({ id: "m3", name: "alpha", status: "error" })];
    const entries = connectionEntries(rows, {});
    expect(entries.map((e) => e.name)).toEqual(["alpha", "Linear", "zeta"]);
    expect(entries[1]).toMatchObject({ icon: "linear", status: { needsYou: true } });
    expect(entries[2]).toMatchObject({ icon: "plug" });
  });
});

describe("the search box as an address", () => {
  it("takes a URL or a bare host, and leaves a name alone", () => {
    expect(looksLikeAddress("https://mcp.example.com/mcp")).toBe(true);
    expect(looksLikeAddress("mcp.example.com")).toBe(true);
    expect(looksLikeAddress("linear")).toBe(false);
    expect(looksLikeAddress("two words.here")).toBe(false);
    expect(addressUrl("mcp.example.com/x")).toBe("https://mcp.example.com/x");
    expect(addressUrl("http://localhost:3000/mcp")).toBe("http://localhost:3000/mcp");
  });
});
