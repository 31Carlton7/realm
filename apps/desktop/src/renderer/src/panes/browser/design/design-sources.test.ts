import { describe, expect, it } from "vitest";
import { connectorById, connectorServerName } from "@realm/contracts";
import { mcpServer } from "../../../state/store.test-fakes";
import { designSources } from "./design-sources";

/** The row Realm registers for a connector, as Connect leaves it. */
const row = (id: string, extra: Parameters<typeof mcpServer>[1] = {}) => {
  const c = connectorById(id)!;
  return mcpServer(`m-${id}`, { name: connectorServerName(c), transport: "http", url: c.url, enabled: true, status: "connected", ...extra });
};
const codex = { agentKind: "codex" as const };
const figmaTools = ["Read", "mcp__claude_ai_Figma__get_screenshot", "mcp__claude_ai_Figma__get_design_context"];
const claude = { agentKind: "claude" as const, agentTools: figmaTools };
const pick = (sources: ReturnType<typeof designSources>, vendor: "figma" | "paper") => sources.find((s) => s.vendor === vendor)!;

describe("what design mode can see", () => {
  it("with nothing connected, both apps are offered through their desktop app's server", () => {
    const sources = designSources([], codex);
    expect(sources.map((s) => s.vendor)).toEqual(["figma", "paper"]);
    expect(pick(sources, "figma")).toMatchObject({ connector: { id: "figma-desktop" }, server: null, state: "none", via: "desktop", canWrite: false });
    expect(pick(sources, "paper")).toMatchObject({ connector: { id: "paper-desktop" }, server: null, state: "none", via: "desktop", canWrite: true });
  });

  it("Figma's desktop server reads and cannot write; Paper Desktop's can", () => {
    const sources = designSources([row("figma-desktop"), row("paper-desktop")], codex);
    expect(pick(sources, "figma")).toMatchObject({ server: { id: "m-figma-desktop" }, state: "ready", via: "desktop", canWrite: false });
    expect(pick(sources, "paper")).toMatchObject({ server: { id: "m-paper-desktop" }, state: "ready", via: "desktop", canWrite: true });
  });

  it("Figma's and Paper's remote servers both write", () => {
    const signedIn = { authKind: "oauth" as const, oauthStatus: "connected" as const };
    const sources = designSources([row("figma", signedIn), row("paper", signedIn)], codex);
    expect(pick(sources, "figma")).toMatchObject({ via: "remote", state: "ready", canWrite: true });
    expect(pick(sources, "paper")).toMatchObject({ via: "remote", state: "ready", canWrite: true });
  });

  it("says when the app is not running, and when its sign-in has lapsed", () => {
    expect(pick(designSources([row("paper-desktop", { status: "error" })], codex), "paper")).toMatchObject({ state: "offline", via: "desktop" });
    expect(pick(designSources([row("paper", { authKind: "oauth", oauthStatus: "reconnect_needed" })], codex), "paper")).toMatchObject({ state: "signedOut", via: "remote" });
  });

  it("reports the route that works over one that does not, and the desktop app's when both work alike", () => {
    const signedOut = row("paper", { authKind: "oauth", oauthStatus: "reconnect_needed" });
    expect(pick(designSources([signedOut, row("paper-desktop")], codex), "paper")).toMatchObject({ via: "desktop", state: "ready" });
    expect(pick(designSources([row("paper", { authKind: "oauth", oauthStatus: "connected" }), row("paper-desktop")], codex), "paper").via).toBe("desktop");
  });

  it("a server switched off in this space is not a source", () => {
    expect(pick(designSources([row("paper-desktop", { enabled: false })], codex), "paper")).toMatchObject({ state: "none", server: null });
  });

  it("a Claude session reaches Figma through claude.ai's connector, which writes, unless Realm's own Figma server works", () => {
    expect(pick(designSources([], claude), "figma")).toMatchObject({ connector: { id: "figma" }, server: null, state: "ready", via: "claudeAi", canWrite: true });
    expect(pick(designSources([row("figma-desktop", { status: "error" })], claude), "figma").via).toBe("claudeAi");
    expect(pick(designSources([row("figma-desktop")], claude), "figma")).toMatchObject({ via: "desktop", canWrite: false });
    // claude.ai carries no Paper connector, and other agents do not have claude.ai's.
    expect(pick(designSources([], claude), "paper").state).toBe("none");
    expect(pick(designSources([], codex), "figma").state).toBe("none");
  });

  it("says Connected through Claude only when the session's tools list claude.ai's Figma connector", () => {
    // Before its first start Realm has seen no tools; a session whose list lacks it has no such connector
    // signed in. Either way the card offers the desktop app and says only that a Claude session may use it.
    for (const agentTools of [null, ["Read", "mcp__claude_ai_Linear__save_issue"]]) {
      expect(pick(designSources([], { agentKind: "claude", agentTools }), "figma")).toMatchObject({ via: "desktop", state: "none", agentMay: true });
    }
    expect(pick(designSources([row("figma-desktop", { status: "error" })], { agentKind: "claude", agentTools: null }), "figma")).toMatchObject({ state: "offline", agentMay: true });
    expect(pick(designSources([], { agentKind: "codex", agentTools: figmaTools }), "figma").agentMay).toBeUndefined();
    expect(pick(designSources([], claude), "paper").agentMay).toBeUndefined();
  });

  it("ignores every other connection", () => {
    expect(designSources([row("linear"), mcpServer("m-x", { name: "paper-notes", transport: "http", url: "https://example.com/mcp", enabled: true })], codex)
      .every((s) => s.state === "none")).toBe(true);
  });
});
