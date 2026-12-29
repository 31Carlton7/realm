import { readFileSync } from "node:fs";
import { describe, expect, it, vi } from "vitest";
import { AGENT_VIEW_SANDBOX, AGENT_VIEW_SOURCE_MAX, AGENT_VIEW_STATE_MAX, AgentViewHeightSchema, AgentViewStateMessageSchema, agentViewId, agentViewStateJson, agentViewTextRefusal, agentViewTitleRefusal, agentViewTitle, isAgentViewFence, isAgentViewUrl, parseAgentView } from "./agent-views";
import { isAppViewUrl } from "./mcp-apps";

describe("agent views", () => {
  it("are sandboxed to scripts alone (DESIGN rule 1)", () => {
    // THE MUTANT: add allow-same-origin and the view shares an origin with its listener, gets storage,
    // and can lift its own sandbox from a child frame.
    expect(AGENT_VIEW_SANDBOX.split(/\s+/)).toEqual(["allow-scripts"]);
  });

  it("are fences titled in their info string, the title plain text and bounded", () => {
    expect(isAgentViewFence("realm-view title=\"Trip\"")).toBe(true);
    expect(isAgentViewFence("Realm-View")).toBe(true);
    expect(isAgentViewFence("realm-chart")).toBe(false);
    expect(agentViewTitle('realm-view title="Trip budget"')).toBe("Trip budget");
    expect(agentViewTitle("realm-view")).toBe("Untitled view");
    expect(agentViewTitle(`realm-view title="${"x".repeat(200)}"`)).toHaveLength(80);
  });

  it("stay code when empty or too long", () => {
    expect(parseAgentView("  \n")).toMatchObject({ ok: false });
    expect(parseAgentView("x".repeat(AGENT_VIEW_SOURCE_MAX + 1))).toMatchObject({ ok: false });
    expect(parseAgentView("<p>ok</p>")).toEqual({ ok: true, html: "<p>ok</p>" });
  });

  it("send Realm their height and nothing else (DESIGN rules 4, 5)", () => {
    expect(AgentViewHeightSchema.safeParse({ type: "realm-view:height", height: 120 }).success).toBe(true);
    expect(AgentViewHeightSchema.safeParse({ type: "realm-view:height", height: 120, loaded: true }).success).toBe(true);
    for (const m of [{ type: "realm-view:height", height: 120, extra: 1 }, { type: "realm-view:height", height: -1 }, { type: "realm-view:height", height: Infinity },
      { type: "realm-view:height", height: 120, loaded: false }, { type: "realm-view:height", height: 120, loaded: "yes" },
      { type: "ui/message", text: "hi" }, { jsonrpc: "2.0", method: "tools/call" }, "realm-view:height", null]) {
      expect(AgentViewHeightSchema.safeParse(m).success, JSON.stringify(m)).toBe(false);
    }
  });

  it("live on hosts of their own, which are not MCP views' hosts", () => {
    const url = "http://0123456789abcdef.agent-view.localhost:5000/v/t";
    expect(isAgentViewUrl(url)).toBe(true);
    expect(isAppViewUrl(url)).toBe(false);
    expect(isAgentViewUrl("http://agent-view.localhost:5000/")).toBe(false);
    expect(isAgentViewUrl("null")).toBe(false);
  });
});

describe("a view's kept state", () => {
  it("takes what Realm's script and realm.save send, and nothing more", () => {
    const ok = (state: unknown) => AgentViewStateMessageSchema.safeParse({ type: "realm-view:state", state }).success;
    expect(ok({ controls: { b: "12", c: true } })).toBe(true);
    expect(ok({ own: { a: [1, 2] } })).toBe(true);
    expect(ok({ own: "x".repeat(AGENT_VIEW_STATE_MAX - 20) })).toBe(true);
    expect(ok({ own: "x".repeat(AGENT_VIEW_STATE_MAX) })).toBe(false);
    expect(ok({ controls: { b: 1 } })).toBe(false);
    expect(ok({ own: 1, extra: 1 })).toBe(false);
    expect(AgentViewStateMessageSchema.safeParse({ type: "realm-view:state", state: {}, to: "agent" }).success).toBe(false);
    expect(ok({ own: 10n })).toBe(false);
  });

  it("is keyed so identical views differ by place", () => {
    const a = agentViewId("msg_1", 0, "<p>x</p>");
    expect(agentViewId("msg_1", 0, "<p>x</p>")).toBe(a);
    expect(agentViewId("msg_1", 1, "<p>x</p>")).not.toBe(a);
    expect(agentViewId("msg_1", 0, "<p>y</p>")).not.toBe(a);
  });
});

describe("the preload's part of this file", () => {
  it("imports zod alone: the preload imports this file and may require nothing but electron", () => {
    const source = readFileSync(new URL("./agent-views.ts", import.meta.url), "utf8");
    expect([...source.matchAll(/^import .* from "([^"]+)";$/gm)].map((m) => m[1])).toEqual(["zod"]);
  });
});

describe("the size of a state", () => {
  it("turns a huge state away without writing it out", () => {
    const stringify = vi.spyOn(JSON, "stringify");
    // THE MUTANT: write every state out to measure it, and 10 MB is copied twice a second.
    expect(agentViewStateJson({ own: "x".repeat(10_000_000) })).toBeNull();
    expect(stringify).not.toHaveBeenCalled();
    stringify.mockRestore();
  });

  it("still measures what is near the limit by its JSON", () => {
    expect(agentViewStateJson({ own: "x".repeat(AGENT_VIEW_STATE_MAX - 20) })).toBe(JSON.stringify({ own: "x".repeat(AGENT_VIEW_STATE_MAX - 20) }));
    expect(agentViewStateJson({ own: Array.from({ length: AGENT_VIEW_STATE_MAX }, () => 1) })).toBeNull();
    const loop: Record<string, unknown> = {};
    loop.self = loop;
    expect(agentViewStateJson({ own: loop })).toBeNull();
  });
});

describe("an array in a state", () => {
  it("is measured by its JSON, not by its indexes", () => {
    // THE MUTANT: count array indexes as keys, and 6,400 zeros (12,801 characters of JSON) are refused.
    expect(agentViewStateJson({ own: Array(6400).fill(0) })).not.toBeNull();
    expect(agentViewStateJson({ own: Array(9000).fill(0) })).toBeNull();
  });
});

describe("a view's text to fill or send", () => {
  it("takes plain text with lines and tabs, up to 4,000 characters", () => {
    expect(agentViewTextRefusal("Book the 9am\n\twith a window seat")).toBeNull();
    expect(agentViewTextRefusal("x".repeat(4000))).toBeNull();
    expect(agentViewTextRefusal("email me@x.com about it")).toBeNull();
  });

  it("refuses, whole, what is over, empty, hidden, or read as a command", () => {
    expect(agentViewTextRefusal("x".repeat(4001))).toMatch(/longer/);
    expect(agentViewTextRefusal("  \n")).toMatch(/empty/);
    for (const c of ["\u0000", "\u001B", "\r", "\u007F", "\u0085", "\u061C", "\u200B", "\u200D", "\u200E", "\u202A", "\u202E", "\u2060", "\u2066", "\u2069", "\uFEFF"]) {
      expect(agentViewTextRefusal(`a${c}b`)).toMatch(/would not show/);
    }
    for (const t of ["/compact", " /model opus", "!ls", "\n!rm -rf ~"]) expect(agentViewTextRefusal(t)).toMatch(/command/);
  });

  it("refuses every character the person could not see, tags and selectors used as data included", () => {
    const hidden = ["\u00AD", "\u034F", "\u115F", "\u1160", "\u17B4", "\u17B5", "\u180B", "\u180E", "\u180F", "\u2028", "\u2029", "\u3164", "\uFFA0", "\uFFF9", "\uFFFB",
      "\u{E0001}", "\u{E0041}", "\u{E007F}", "\u{E0100}", "\u{E01EF}", "\uFE00", "\uFE0E", "\uFE0F", "\u200D"];
    // THE MUTANT: the old list, which let every one of these through to the agent.
    for (const c of hidden) expect(agentViewTextRefusal(`pay ${c}rent`), c.codePointAt(0)!.toString(16)).toMatch(/would not show/);
    // Data hidden in a run of selectors after an emoji, or in joiners doubled between two.
    expect(agentViewTextRefusal("ok \u2764\uFE0F\uFE0F\uFE0E")).toMatch(/would not show/);
    expect(agentViewTextRefusal("\u{1F469}\u200D\u200D\u{1F4BB}")).toMatch(/would not show/);
    expect(agentViewTextRefusal("\u{1F469}\u200D")).toMatch(/would not show/);
  });

  it("takes emoji that need a joiner or a selector, one at a time", () => {
    // THE MUTANT: refuse U+200D and U+FE0F everywhere, and an ordinary family or heart is refused.
    for (const t of ["\u2764\uFE0F thanks", "\u{1F469}\u200D\u{1F4BB} at work", "\u{1F469}\u{1F3FD}\u200D\u{1F4BB}", "\u2764\uFE0F\u200D\u{1F525}", "\u{1F468}\u200D\u{1F469}\u200D\u{1F467}", "1\uFE0F\u20E3"]) {
      expect(agentViewTextRefusal(t), t).toBeNull();
    }
  });

  it("refuses an @[name] token, which the prompter would attach", () => {
    expect(agentViewTextRefusal("see @[notes.md] please")).toMatch(/attach/);
    expect(agentViewTextRefusal("email me@x.com, or @mac")).toBeNull();
  });
});

describe("a view's title on a message it sent", () => {
  it("is one line of visible characters", () => {
    expect(agentViewTitleRefusal("Trip budget")).toBeNull();
    expect(agentViewTitleRefusal("Say \"hi\" \u2764\uFE0F")).toBeNull();
    for (const t of ["Trip\nbudget", "Trip\rbudget", "Trip\u2028budget", "Trip\u{E0041}", "Trip\u202Ebudget", "", "x".repeat(81)]) expect(agentViewTitleRefusal(t), JSON.stringify(t)).not.toBeNull();
  });
});
