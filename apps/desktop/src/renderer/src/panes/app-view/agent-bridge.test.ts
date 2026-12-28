import { describe, expect, it, vi } from "vitest";
import { agentViewReceiver } from "./agent-bridge";

describe("the agent view's bridge (DESIGN rule 4)", () => {
  const frame = {} as Window;
  const other = {} as Window;

  it("hears its own frame's height", () => {
    const onHeight = vi.fn();
    const receive = agentViewReceiver({ target: () => frame, onHeight });
    expect(receive({ source: frame, data: { type: "realm-view:height", height: 240 } })).toBe(true);
    expect(onHeight).toHaveBeenCalledWith(240, false);
    receive({ source: frame, data: { type: "realm-view:height", height: 240, loaded: true } });
    expect(onHeight).toHaveBeenLastCalledWith(240, true);
  });

  it("takes nothing from another window, however it is dressed", () => {
    // THE MUTANT: accept any source (or trust the "null" origin every sandboxed frame posts as), and
    // one view sizes, or later speaks for, another.
    const onHeight = vi.fn();
    const receive = agentViewReceiver({ target: () => frame, onHeight });
    expect(receive({ source: other, data: { type: "realm-view:height", height: 9999 } })).toBe(false);
    expect(receive({ source: null, data: { type: "realm-view:height", height: 9999 } })).toBe(false);
    expect(onHeight).not.toHaveBeenCalled();
  });

  it("takes nothing before the frame exists", () => {
    const onHeight = vi.fn();
    const receive = agentViewReceiver({ target: () => null, onHeight });
    expect(receive({ source: null, data: { type: "realm-view:height", height: 10 } })).toBe(false);
    expect(onHeight).not.toHaveBeenCalled();
  });

  it("drops what is not a height (DESIGN rule 5)", () => {
    const onHeight = vi.fn();
    const receive = agentViewReceiver({ target: () => frame, onHeight });
    for (const data of [{ type: "realm-view:height", height: "10" }, { jsonrpc: "2.0", method: "ui/message", params: {} }, { type: "realm-view:height", height: 10, send: "x" }, { type: "realm-view:height", height: 10, loaded: "yes" }]) {
      receive({ source: frame, data });
    }
    expect(onHeight).not.toHaveBeenCalled();
  });
});
