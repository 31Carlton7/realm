import { beforeEach, describe, expect, it, vi } from "vitest";
import { act, renderHook, waitFor } from "@testing-library/react";
import { BoardSchema, type BoardState } from "@realm/contracts";

const reads: { board: string; bodies: string[] }[] = [];
const listeners = new Map<string, (p: any) => void>();
let texts: Record<string, string> = {};
vi.mock("../../rpc/client", () => ({
  rpc: () => ({
    on: (event: string, fn: (p: any) => void) => { listeners.set(event, fn); return () => listeners.delete(event); },
    call: async (method: string, params: any) => {
      if (method !== "canvas.read") throw new Error(`unexpected ${method}`);
      reads.push({ board: params.board, bodies: params.bodies });
      return state(params.bodies);
    },
  }),
}));

import { useBoard } from "./use-board";

const note = (id: string) => ({ id, kind: "note", file: `cards/${id}.md`, x: 0, y: 0, w: 300, h: 200 });
function state(bodies: string[]): BoardState {
  return {
    board: "boards/launch.board", rev: 1, comments: { threads: [], removed: [] }, tokens: null, broken: null, notices: [], selection: [],
    doc: BoardSchema.parse({ format: "realm-board/1", cards: [note("aaaaaa"), note("bbbbbb"), note("cccccc")] }),
    bodies: bodies.map((id) => ({ id, text: texts[id] ?? "", hash: `h-${texts[id]}` })),
  };
}
const changed = (p: { spaceId?: string; board?: string; cards: string[] }) =>
  act(() => listeners.get("canvas.changed")!({ spaceId: "s1", board: "boards/launch.board", rev: 2, broken: null, ...p }));

beforeEach(() => { reads.length = 0; listeners.clear(); texts = { aaaaaa: "one", bbbbbb: "two", cccccc: "three" }; });

describe("useBoard", () => {
  it("reads the board with no text, then only the text asked for", async () => {
    const { result } = renderHook(() => useBoard("s1", "/space/boards/launch.board"));
    await waitFor(() => expect(result.current.state).not.toBeNull());
    expect(reads).toEqual([{ board: "/space/boards/launch.board", bodies: [] }]);
    act(() => result.current.want(["aaaaaa", "bbbbbb"]));
    await waitFor(() => expect(result.current.bodies.bbbbbb?.text).toBe("two"));
    act(() => result.current.want(["aaaaaa", "bbbbbb"]));
    expect(reads.map((r) => r.bodies)).toEqual([[], ["aaaaaa", "bbbbbb"]]);
  });

  it("re-reads only the cards an event names, and of those only the ones whose text it holds", async () => {
    const { result } = renderHook(() => useBoard("s1", "/space/boards/launch.board"));
    await waitFor(() => expect(result.current.state).not.toBeNull());
    act(() => result.current.want(["aaaaaa", "bbbbbb"]));
    await waitFor(() => expect(result.current.bodies.aaaaaa?.text).toBe("one"));
    reads.length = 0;
    texts.aaaaaa = "one, edited";
    changed({ cards: ["aaaaaa", "cccccc"] });
    await waitFor(() => expect(result.current.bodies.aaaaaa?.text).toBe("one, edited"));
    expect(reads.map((r) => r.bodies)).toEqual([["aaaaaa"]]);
    expect(result.current.bodies.cccccc).toBeUndefined();
    expect(result.current.versions).toEqual({ aaaaaa: 1, cccccc: 1 });
  });

  it("hears no other board's changes", async () => {
    const { result } = renderHook(() => useBoard("s1", "/space/boards/launch.board"));
    await waitFor(() => expect(result.current.state).not.toBeNull());
    reads.length = 0;
    changed({ board: "boards/other.board", cards: ["aaaaaa"] });
    changed({ spaceId: "s2", cards: ["aaaaaa"] });
    await new Promise((r) => setTimeout(r, 20));
    expect(reads).toEqual([]);
    expect(result.current.versions).toEqual({});
  });
});
