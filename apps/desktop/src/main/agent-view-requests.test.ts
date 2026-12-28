import { describe, expect, it, vi } from "vitest";
import { agentViewRequestAllowed, guardAgentViewRequests } from "./agent-view-requests";

const PAGE = { url: "file:///app/index.html", parent: null };
const AGENT = "http://0123456789abcdef.agent-view.localhost:51234/v/tok";
const MCP = "http://3f9a1c2b4d5e6f70.mcp-view.localhost:51234/v/tok";

describe("requests from a view the agent wrote (DESIGN rule 11)", () => {
  it("lets Realm's page load the view's own document", () => {
    expect(agentViewRequestAllowed({ url: AGENT, resourceType: "subFrame", frame: { url: "about:blank", parent: PAGE } })).toBe(true);
  });

  it("cancels every navigation of the view's own frame, which main does not cancel", () => {
    // THE MUTANT: let a view frame's sub frame load through and `location = "http://…"` reaches the
    // network, since will-frame-navigate leaves the view's frame alone (app-views.ts).
    const view = { url: AGENT, parent: PAGE };
    for (const url of ["http://127.0.0.1:9/location", AGENT, "http://other.agent-view.localhost:51234/v/x", MCP]) {
      expect(agentViewRequestAllowed({ url, resourceType: "subFrame", frame: view }), url).toBe(false);
    }
  });

  it("cancels everything the view or a frame inside it asks for", () => {
    // THE MUTANT: return true here and a script-inserted <link rel=prefetch>, an image or a child
    // frame reaches the network whenever the policy misses it.
    const view = { url: AGENT, parent: PAGE };
    const child = { url: "about:blank", parent: view };
    for (const [url, resourceType, frame] of [
      ["http://127.0.0.1:9/x", "xhr", view], ["http://probe.example/", "image", view], ["http://127.0.0.1:9/", "prefetch", view],
      [AGENT, "subFrame", child], ["http://127.0.0.1:9/", "subFrame", child], ["ws://127.0.0.1:9/", "webSocket", child],
      [`${AGENT}?again`, "mainFrame", view], ["http://127.0.0.1:9/", "other", { url: "about:srcdoc", parent: child }],
    ] as const) {
      expect(agentViewRequestAllowed({ url, resourceType, frame }), `${resourceType} ${url}`).toBe(false);
    }
  });

  it("leaves Realm's page, MCP views and requests with no frame alone", () => {
    expect(agentViewRequestAllowed({ url: "http://127.0.0.1:8788/x", resourceType: "xhr", frame: PAGE })).toBe(true);
    expect(agentViewRequestAllowed({ url: "http://127.0.0.1:9/x", resourceType: "image", frame: { url: MCP, parent: PAGE } })).toBe(true);
    expect(agentViewRequestAllowed({ url: "https://x.example/", resourceType: "other", frame: null })).toBe(true);
  });

  it("answers through the session's one listener, and survives a frame that is gone", () => {
    let listener: ((d: { url: string; resourceType: string; frame?: unknown }, a: (r: { cancel: boolean }) => void) => void) | null = null;
    guardAgentViewRequests({ webRequest: { onBeforeRequest: (l) => { listener = l as typeof listener; } } });
    const answer = vi.fn();
    listener!({ url: "http://x/", resourceType: "image", frame: { url: AGENT, parent: PAGE } }, answer);
    const gone = { url: "http://x/", resourceType: "image", get frame(): never { throw new Error("Render frame was disposed"); } };
    listener!(gone, answer);
    expect(answer.mock.calls).toEqual([[{ cancel: true }], [{ cancel: false }]]);
  });
});
