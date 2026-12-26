import { describe, expect, it, vi } from "vitest";

/** Records every rpc().call so the wire params of the thin Api adapter can be asserted. */
const calls: { method: string; params: unknown }[] = [];
/** What a method answers, where a test needs more than `{}`. */
const replies: Record<string, unknown> = {};
vi.mock("../rpc/client", () => ({
  rpc: () => ({ call: (method: string, params: unknown) => { calls.push({ method, params }); return Promise.resolve(replies[method] ?? {}); } }),
}));
vi.mock("../panes/terminal-hub", () => ({ getTerminalHub: () => ({ dispose: () => {} }) }));

const { liveApi } = await import("./live-api");

/**
 * `live-api.ts` is one line per method, which is exactly why it is worth pinning the few that carry a
 * decision: a dropped `force` makes "Check again" silently useless, a mangled `terminals.write` payload
 * is the auto-run hazard, and `sessions.send` decides whether a chip-free message still looks like one.
 * All three are invisible to every store-level test, which sees only the fake.
 */
describe("liveApi wire params", () => {
  it("reads a lead's newest page of sub-agents, or the one before a cursor, and hands them over oldest first", async () => {
    calls.length = 0;
    replies["delegation.children"] = { children: [{ session: { id: "newest" } }, { session: { id: "oldest" } }], dismissed: ["d"], nextBefore: { createdAt: 1, id: "oldest" }, total: 123 };
    const got = await liveApi().listDelegatedChildren("se1");
    await liveApi().listDelegatedChildren("se1", { createdAt: 1, id: "oldest" });
    // Mutant: `limit: null`, which reads all 123 of Release Captain's at every open.
    expect(calls).toEqual([
      { method: "delegation.children", params: { sessionId: "se1" } },
      { method: "delegation.children", params: { sessionId: "se1", before: { createdAt: 1, id: "oldest" } } },
    ]);
    expect(got).toEqual({ children: [{ session: { id: "oldest" } }, { session: { id: "newest" } }], dismissed: ["d"], nextBefore: { createdAt: 1, id: "oldest" }, total: 123 });
  });

  it("reads every sub-agent for a share, oldest first", async () => {
    calls.length = 0;
    replies["delegation.children"] = { children: [{ session: { id: "newest" } }, { session: { id: "oldest" } }], dismissed: [], nextBefore: null };
    expect(await liveApi().listAllDelegatedChildren("se1")).toEqual([{ session: { id: "oldest" } }, { session: { id: "newest" } }]);
    expect(calls).toEqual([{ method: "delegation.children", params: { sessionId: "se1", limit: null } }]);
  });

  it("asks a computer's provider nothing when Remove's confirm reads it", async () => {
    calls.length = 0;
    await liveApi().computerState("h1", false);
    await liveApi().computerState("h1", true);
    await liveApi().computerState("h1");
    expect(calls).toEqual([
      { method: "computers.state", params: { id: "h1", ask: false } },
      { method: "computers.state", params: { id: "h1" } },
      { method: "computers.state", params: { id: "h1" } },
    ]);
  });

  it("forwards agents.probe's force flag in both directions", async () => {
    calls.length = 0;
    await liveApi().probeAgents(true);
    await liveApi().probeAgents(false);
    expect(calls).toEqual([
      { method: "agents.probe", params: { force: true } },
      { method: "agents.probe", params: { force: false } },
    ]);
  });

  it("omits `elements` entirely when a draft has no chips — the send is byte-identical to before chips existed", async () => {
    calls.length = 0;
    await liveApi().sendMessage("se1", "plain", [], []);
    await liveApi().sendMessage("se1", "plain", [], [], []);
    // Key ABSENT, not present-and-empty: an `elements: []` on every send would change what every
    // message on this wire looks like, for the benefit of the messages that have none.
    expect(calls.map((c) => Object.keys(c.params as object))).toEqual([
      ["id", "text", "attachments", "mentions"],
      ["id", "text", "attachments", "mentions"],
    ]);
  });

  it("sends the whole draft to the group it should wait for", async () => {
    calls.length = 0;
    const attachments = [{ path: "/notes.txt", mime: "text/plain" }];
    await liveApi().sendMessage("se1", "write it up", attachments, [], undefined, undefined, undefined, undefined, undefined, "group1");
    expect(calls).toEqual([
      { method: "sessions.send", params: { id: "se1", text: "write it up", attachments, mentions: [], afterGroupId: "group1" } },
    ]);
  });

  it("carries the picked elements when the draft has some", async () => {
    calls.length = 0;
    const chip = {
      label: "button", element: {
        ref: 1, url: "https://example.com", title: "t", rect: { x: 0, y: 0, w: 1, h: 1 },
        selector: "#a", tag: "button", role: "button", name: "Go", text: "Go", html: "<button>Go</button>",
      },
    };
    await liveApi().sendMessage("se1", "this @[button]", [], [], [chip]);
    expect(calls).toEqual([
      { method: "sessions.send", params: { id: "se1", text: "this @[button]", attachments: [], mentions: [], elements: [chip] } },
    ]);
  });

  it("carries the named files and apps only when the draft has some", async () => {
    calls.length = 0;
    const ref = { kind: "file" as const, label: "auth.ts", path: "/repo/src/auth.ts" };
    await liveApi().sendMessage("se1", "see @[auth.ts]", [], [], [], undefined, [], [ref]);
    await liveApi().sendMessage("se1", "plain", [], [], [], undefined, [], []);
    expect(calls).toEqual([
      { method: "sessions.send", params: { id: "se1", text: "see @[auth.ts]", attachments: [], mentions: [], mentionRefs: [ref] } },
      { method: "sessions.send", params: { id: "se1", text: "plain", attachments: [], mentions: [] } },
    ]);
  });
});
